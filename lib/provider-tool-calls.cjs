// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {randomUUID}=require('node:crypto');
const MAX_TOOL_CALLS=8;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const response=require('./engine/response.cjs');

// Only model-authored prose. In particular, never rewrite payment values,
// identifiers, exact target snippets, search terms or arbitrary plugin payloads.
const textFields=new Map([
  ['post_moment',['text']],['comment_moment',['text']],['reply_quote',['text']],['send_voice',['text']],
  ['send_photo',['description','waitText','mood']],['send_selfie',['description','waitText','mood']],
  ['generate_image',['prompt']],['future_task',['note']],['memorize_memory',['content']],
  ['send_redpacket',['note']],['send_transfer',['note']],['update_own_profile',['name','signature','patText']]
]);
function cleanArguments(name,raw){
  const fields=textFields.get(name);
  if(!fields||typeof raw!=='string')return raw;
  let args;
  try{args=JSON.parse(raw);}catch{return raw;}
  if(!object(args))return raw;
  let changed=false;
  for(const key of fields){
    const value=args[key];
    if(typeof value!=='string'||!response.hasThoughtOutput({content:value}))continue;
    const clean=response.withoutThoughtTags(value);
    if(clean!==value){args[key]=clean;changed=true;}
  }
  return changed?JSON.stringify(args):raw;
}

function validArguments(value){
  if(typeof value!=='string')return false;
  try{JSON.parse(value);return true;}catch{return false;}
}
function normalize(calls){
  if(calls.length>MAX_TOOL_CALLS)
    throw Object.assign(new Error('单轮角色动作超过8次上限'),{status:502,code:'TOOL_LIMIT'});
  const ids=new Set(),effects=new Set(),payments=new Set();
  return calls.flatMap(call=>{
    if(!object(call)||!object(call.function)||typeof call.function.name!=='string'||!call.function.name.trim())return [];
    const type=call.type||'function',args=call.function.arguments;
    let id=call.id||'';
    if(typeof id!=='string'||type!=='function')
      throw Object.assign(new Error('模型服务返回动作格式无效'),{status:502,code:'PROVIDER_RESPONSE'});
    const text=object(args)?JSON.stringify(args):args===undefined||args===null||args===''?'{}':args;
    if(!validArguments(text))return [];
    const cleaned=cleanArguments(call.function.name,text);
    // A duplicated protocol event is not a second payment. Distinct IDs
    // remain intentional, and collisions between unrelated tools are renamed.
    if(id){
      const E=require('./engine/execution.cjs'),args=JSON.parse(cleaned),name=call.function.name;
      const signature=E.canonical([id,name,object(args)?E.receiptArgs(name,args):args]);
      if(effects.has(signature))return [];
      if(['send_transfer','send_redpacket','handle_payment'].includes(name)){
        if(payments.has(id))throw Object.assign(new Error('同一个支付动作编号包含不同指令，本批未执行。'),{status:502,code:'TOOL_CONFLICT'});
        payments.add(id);
      }
      effects.add(signature);
    }
    if(!id||ids.has(id))id='call_'+randomUUID();
    ids.add(id);
    return [{...call,id,type,function:{...call.function,arguments:cleaned}}];
  });
}
module.exports={normalize,validArguments,cleanArguments,MAX_TOOL_CALLS};
