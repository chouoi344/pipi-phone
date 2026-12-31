// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {randomUUID}=require('node:crypto');
const MAX_TOOL_CALLS=8;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const response=require('./engine/response.cjs');
// Preserve the reason for an empty required field through SSE and chat parsing
// without adding any marker to a provider request or a saved transcript.
const requiredProse=new Map([['send_voice','text'],['reply_quote','text'],['post_moment','text'],['memorize_memory','content']]);
const draftTools=new WeakSet(),droppedBatches=new WeakSet();
function isDraftTool(call){return draftTools.has(call);}
function hasDroppedCalls(calls){return droppedBatches.has(calls);}

// Only model-authored prose. In particular, never rewrite payment values,
// identifiers, exact target snippets, search terms or arbitrary plugin payloads.
const textFields=new Map([
  ['post_moment',['text','imagePrompt']],['comment_moment',['text']],['reply_quote',['text']],['send_voice',['text','emotion']],
  ['send_photo',['description','waitText','mood']],['send_selfie',['description','waitText','mood']],
  ['generate_image',['prompt']],['future_task',['note']],['memorize_memory',['content']],['pause_outreach',['reason']],
  ['send_redpacket',['note']],['send_transfer',['note']],['update_own_profile',['name','signature','patText']]
]);
function cleanArguments(name,raw){
  if(typeof raw!=='string')return raw;
  let args;
  try{args=JSON.parse(raw);}catch{return raw;}
  if(!object(args))return raw;
  const fields=textFields.get(require('./engine/registry.cjs').toolEffect(name,args).operation);
  if(!fields)return raw;
  let changed=false;
  for(const key of fields){
    const value=args[key];
    if(typeof value!=='string')continue;
    const protocol=/<(?:character_life|turn_context|system_reminder|tool_call|function_call|tool_result|invoke)\b|[\[【]工具执行记录[\]】]/i.test(value);
    const material=name==='memorize_memory'&&response.suspectDraft(response.withoutThoughtTags(value));
    const clean=material?'':protocol?response.dialogueText({content:value}):response.visibleText({content:value});
    if(clean!==value.trim()){args[key]=clean;changed=true;}
  }
  return changed?JSON.stringify(args):raw;
}

// Only the transcript is projected. The action validator must see the
// original argument keys, including any that should cause a rejection.
let schemas;
function compact(value){
  if(typeof value!=='string')return value;
  const clean=value.replace(/data:[\w.+/-]+(?:;[\w-]+=[\w.-]+)*;base64,[a-z0-9+/=\r\n]+/gi,'[媒体已省略]');
  return clean.length>1024?clean.slice(0,256)+'…[长内容已省略]':clean;
}
function transcriptArguments(name,raw){
  if(!schemas){
    const modules=require('./engine/registry.cjs').modules;
    const specs=modules.flatMap(m=>m.tools.flatMap(group=>group.definitions?group.definitions(null,null,null,true):[group]));
    schemas=new Map(specs.map(({function:fn})=>[fn.name,fn.parameters||{properties:{}}]));
  }
  const cleaned=cleanArguments(name,raw),data=JSON.parse(cleaned);
  const op=require('./engine/registry.cjs').toolEffect(name,data).operation;
  if(name==='post_moment'){
    const {text,photo,visibility}=data;
    const normalizedPhoto=typeof photo==='string'?photo.replace(/_required$/u,''):photo;
    return JSON.stringify({...(typeof text==='string'&&{text:compact(text)}),
      ...(schemas.get(name)?.properties.photo?.enum?.includes(normalizedPhoto)&&{photo:normalizedPhoto}),...(visibility==='all'&&{visibility})});
  }
  if(['generate_image','send_image','send_photo','send_selfie','send_sticker','update_own_profile'].includes(op)){
    for(const key of ['mediaId','photoId','sourcePhotoId','sourceMediaId','groupId','photoIndex','stickerId','avatar','cover','prompt','description','targetSnippet'])delete data[key];
  }
  const schema=schemas.get(name);
  if(!schema){
    // Unoffered names (including old tool families) have no schema. Keep
    // their ordinary arguments but never forward nested reasoning metadata.
    const legacy=JSON.parse(JSON.stringify(data),(key,value)=>{
      if(op==='post_moment'&&(/^(?:images?|.*(?:media|photo|group)Id|imagePrompt|url|source|prompt|description)$/i.test(key)||
        typeof value==='string'&&/https?:\/\//i.test(value)))return undefined;
      if(!/^(?:reasoning(?:_?content|_?details|_?summary)?|thinking(?:_?blocks)?|thought(?:_?signature)?|analysis)$/i.test(key))return value;
      return undefined;
    });
    return JSON.stringify(legacy,(_,item)=>compact(item));
  }
  function project(value,spec){
    if(spec.properties){
      if(!object(value))return {};
      return Object.fromEntries(Object.entries(value).filter(([key])=>Object.hasOwn(spec.properties,key))
        .map(([key,item])=>[key,project(item,spec.properties[key])]));
    }
    if(spec.items&&Array.isArray(value))return value.map(item=>project(item,spec.items));
    return value&&typeof value==='object'?undefined:value;
  }
  return JSON.stringify(project(data,schema),(_,item)=>compact(item));
}
function validArguments(value){
  if(typeof value!=='string')return false;
  try{return object(JSON.parse(value));}catch{return false;}
}
function brokenArguments(call){
  const value=call?.function?.arguments;
  return value!=null&&value!==''&&!object(value)&&!validArguments(value);
}
function normalize(calls){
  if(calls.length>MAX_TOOL_CALLS)
    throw Object.assign(new Error('单轮角色动作超过8次上限'),{status:502,code:'TOOL_LIMIT'});
  const ids=new Set(),effects=new Set(),payments=new Set();
  let dropped=droppedBatches.has(calls);
  const result=calls.flatMap(call=>{
    if(!object(call)||!object(call.function)||typeof call.function.name!=='string'||!call.function.name.trim()){dropped=true;return [];}
    const type=call.type||'function',args=call.function.arguments;
    let id=call.id||'';
    if(typeof id!=='string'||type!=='function')
      throw Object.assign(new Error('模型服务返回动作格式无效'),{status:502,code:'PROVIDER_RESPONSE'});
    const text=object(args)?JSON.stringify(args):args===undefined||args===null||args===''?'{}':args;
    if(!validArguments(text)){dropped=true;return [];}
    const cleaned=cleanArguments(call.function.name,text);
    // A duplicated protocol event is not a second payment. Distinct IDs
    // remain intentional, and collisions between unrelated tools are renamed.
    if(id){
      const E=require('./engine/execution.cjs'),args=JSON.parse(cleaned),name=call.function.name;
      // Do not fold invalid legacy post fields into a valid call before validation.
      const signature=E.canonical([id,name,object(args)&&name!=='post_moment'?E.receiptArgs(name,args):args]);
      if(effects.has(signature))return [];
      if(['send_transfer','send_redpacket','handle_payment'].includes(name)){
        if(payments.has(id))throw Object.assign(new Error('同一个支付动作编号包含不同指令，本批未执行。'),{status:502,code:'TOOL_CONFLICT'});
        payments.add(id);
      }
      effects.add(signature);
    }
    if(!id||ids.has(id))id='call_'+randomUUID();
    ids.add(id);
    const normalized={...call,id,type,function:{...call.function,arguments:cleaned}};
    const field=requiredProse.get(call.function.name);
    if(isDraftTool(call)||field&&cleaned!==text&&!JSON.parse(cleaned)[field]?.trim?.()&&
      (response.hasThoughtOutput({content:JSON.parse(text)[field]})||response.suspectDraft(JSON.parse(text)[field])))draftTools.add(normalized);
    return [normalized];
  });
  if(dropped)droppedBatches.add(result);
  return result;
}
module.exports={compact,normalize,brokenArguments,validArguments,cleanArguments,transcriptArguments,isDraftTool,hasDroppedCalls,MAX_TOOL_CALLS};
