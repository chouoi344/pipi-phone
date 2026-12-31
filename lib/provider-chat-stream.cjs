// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {TextDecoder}=require('node:util');
const {isThoughtPart,flaggedThought}=require('./engine/response.cjs');
// Keep malformed tool frames distinguishable from a genuine empty stop
// without exposing discarded fragments in the public response.
const incompleteTools=new WeakSet();
const invalid=message=>Object.assign(new Error(message),{status:502,code:'PROVIDER_RESPONSE'});
function usageProgress(usage){
  const metrics={};
  for(const key of ['prompt_tokens','completion_tokens','total_tokens','input_tokens','output_tokens'])if(typeof usage?.[key]==='number'&&Number.isFinite(usage[key])&&usage[key]>=0)metrics[key]=usage[key];
  for(const key of ['prompt_tokens_details','completion_tokens_details','input_tokens_details','output_tokens_details'])for(const name of ['cached_tokens','audio_tokens','reasoning_tokens','accepted_prediction_tokens','rejected_prediction_tokens'])if(typeof usage?.[key]?.[name]==='number'&&Number.isFinite(usage[key][name])&&usage[key][name]>=0)metrics[key+'.'+name]=usage[key][name];
  return JSON.stringify(metrics);
}
function merge(target,source){
  let changed=false;
  for(const [key,value]of Object.entries(source)){
    const previous=Object.hasOwn(target,key)?target[key]:undefined;
    let next;
    if(value&&typeof value==='object'&&!Array.isArray(value)){
      next=previous&&typeof previous==='object'&&!Array.isArray(previous)?previous:{};
      changed=merge(next,value)||changed;
    }else if((key==='thought_signature'||key==='thoughtSignature')&&typeof value==='string'&&typeof previous==='string')next=previous+value;
    else next=structuredClone(value);
    if(next!==previous)changed=true;
    Object.defineProperty(target,key,{value:next,writable:true,enumerable:true,configurable:true});
  }
  return changed;
}
// Translate relay controls only for the phase observer. Keep the original
// content, typed parts and signatures intact for projection and continuation.
const phaseMarkers=new Map([
  ['&lt;','<'],['&gt;','>'],
  ['<unused94>thought','<thinking>'],['<|channel>thought','<thinking>'],
  ['<unused95>','</thinking>'],['<channel|>','</thinking>'],
  ['<|start|>assistant',''],['<|channel|>analysis','<analysis>'],
  ['<|message|>',''],['<|channel|>final','</analysis>'],['<|end|>','</analysis>'],['<|return|>',''],
  ['<|begin_of_solution|>',''],['<|end_of_solution|>',''],
  ['<|begin_of_box|>',''],['<|end_of_box|>',''],
  ['◁think▷','<think>'],['◁/think▷','</think>'],['◁thinking▷','<think>'],['◁/thinking▷','</think>']
]);
for(const word of ['thinking','thought']){
  phaseMarkers.set('<|begin_of_'+word+'|>','<think>');
  phaseMarkers.set('<|end_of_'+word+'|>','</think>');
}
for(const word of ['think','thinking','thought','thoughts']){
  phaseMarkers.set('<|'+word+'|>','<think>');
  phaseMarkers.set('<|/'+word+'|>','</think>');
}
const markers=[...phaseMarkers.keys()],maxPrefix=Math.max(...markers.map(key=>key.length));
function phaseObserver(report){
  let pending='';
  return (index,type,text)=>{
    if(!report||index!==0||!text)return;
    if(type!=='text'){report({type,text});return;}
    const body=(pending+text).replace(/(<unused94>|<\|channel>)\s+(?=t|$)/gi,'$1');
    pending='';
    const starts=/[<&◁]/g;
    let pos=0,translated='',match;
    while((match=starts.exec(body))){
      const at=match.index;
      const prefix=body.slice(at,at+maxPrefix).toLowerCase().replaceAll('｜','|').replaceAll('▁','_');
      const key=markers.find(key=>prefix.startsWith(key));
      if(key){
        translated+=body.slice(pos,at)+phaseMarkers.get(key);
        pos=starts.lastIndex=at+key.length;
      }else if(prefix.length<maxPrefix&&markers.some(key=>key.startsWith(prefix))){
        pending=body.slice(at);
        break;
      }
    }
    translated+=body.slice(pos,body.length-pending.length);
    if(translated)report({type,text:translated});
  };
}
function create({onStreamEvent,onActivity=()=>{},secret,nativeStream}={}){
  const native=nativeStream&&require('./provider-dialogue.cjs').stream(nativeStream);
  const decoder=new TextDecoder('utf-8',{fatal:true}),choices=new Map(),top={};
  let nativeOutput=false,line='',data=[],eventType='',afterCR=false,first=true,done=false,bad=false,usage;
  const notify=phaseObserver(onStreamEvent);
  function choiceFor(index){
    if(!Number.isSafeInteger(index)||index<0||index>=100)throw invalid('模型流式响应的候选编号无效');
    if(!choices.has(index))choices.set(index,{index,message:{role:'assistant',content:null},tools:new Map(),finished:false});
    return choices.get(index);
  }
  function extractReasoningText(value){
    if(typeof value==='string')return value;
    if(Array.isArray(value)){
      let out='';
      for(const item of value){
        if(typeof item==='string')out+=item;
        else if(item&&typeof item==='object'){
          const part=typeof item.text==='string'?item.text:typeof item.thinking==='string'?item.thinking:typeof item.summary==='string'?item.summary:'';
          out+=part;
        }
      }
      return out;
    }
    if(value&&typeof value==='object'){
      const part=typeof value.text==='string'?value.text:typeof value.thinking==='string'?value.thinking:typeof value.summary==='string'?value.summary:'';
      return part;
    }
    return null;
  }
  function appendReasoning(target,key,text){
    // An alias can mirror the preceding tokens or carry the next delta.
    // Never de-duplicate repeated tokens within the same delta field.
    const prior=target.text||'';
    if(target.key!==key&&prior){
      if(prior.endsWith(text))return '';
      if(text.startsWith(prior))text=text.slice(prior.length);
    }
    target.key=key;
    target.text=prior+text;
    return text;
  }
  function addReasoning(row,key,text){
    if(key==='reasoning'){
      row.message.reasoning=(row.message.reasoning||'')+text;
      notify(row.index,'reasoning',text);
      return;
    }
    // Native details carry their own signatures and can include a separate
    // summary. Track their fallback separately, even if the explicit field
    // arrives last, so switching to it cannot erase earlier thinking deltas.
    let added;
    if(key==='reasoning_details'){
      if(row.explicitReasoning)return;
      row.withDetails??={...row.reasoningText};
    }else{
      if(key==='reasoning_content'){
        row.explicitReasoning=true;
        delete row.withDetails;
      }
      added=appendReasoning(row.reasoningText??={},key,text);
    }
    if(row.withDetails)added=appendReasoning(row.withDetails,key,text);
    row.message.reasoning_content=(row.withDetails||row.reasoningText).text;
    notify(row.index,'reasoning',added);
  }
  function addContent(row,part,hidden=false){
    if(part===undefined||part===null)return false;
    const message=row.message;
    if(typeof part==='string'){
      if(!part)return false;
      if(Array.isArray(message.content))message.content.push({type:'text',text:part});
      else message.content=(message.content||'')+part;
      notify(row.index,'text',part);return true;
    }
    if(!Array.isArray(part))throw invalid('模型流式响应的正文格式无效');
    let changed=false;
    for(let item of part){
      if(!item||typeof item!=='object'||Array.isArray(item))throw invalid('模型流式响应的正文格式无效');
      if(hidden||isThoughtPart(item)){
        const rtext=extractReasoningText(item);
        if(rtext){addReasoning(row,'thought',rtext);changed=true;}
        if(item.signature||item.thoughtSignature||item.thought_signature||item.type==='redacted_thinking'){
          if(!Array.isArray(message.content))message.content=message.content?[{type:'text',text:message.content}]:[];
          message.content.push(structuredClone(hidden?{...item,thought:true}:item));changed=true;
        }
        continue;
      }
      if(item.type===undefined&&typeof item.text==='string')item={...item,type:'text'};
      if(typeof item.type!=='string')throw invalid('模型流式响应的正文格式无效');
      if(!Array.isArray(message.content))message.content=message.content?[{type:'text',text:message.content}]:[];
      message.content.push(structuredClone(item));
      if(typeof item.text==='string'&&item.text){notify(row.index,'text',item.text);changed=true;}
      if(typeof item.image_url?.url==='string'&&item.image_url.url)changed=true;
    }
    return changed;
  }
  function addTools(row,parts){
    if(!Array.isArray(parts)||parts.length>100)throw invalid('模型流式响应的工具格式无效');
    let changed=false;
    for(let position=0;position<parts.length;position++){
      const part=parts[position];
      if(!part||typeof part!=='object'||Array.isArray(part))throw invalid('模型流式响应的工具格式无效');
      let index=part.index??(part.id?[...row.tools].find(([,tool])=>tool.id===part.id)?.[0]:undefined);
      if(index===undefined){
        index=position;
        if(part.id&&row.tools.has(index)&&row.tools.get(index).id&&row.tools.get(index).id!==part.id){
          while(row.tools.has(index))index++;
        }
      }
      if(!Number.isSafeInteger(index)||index<0||index>=100)throw invalid('模型流式响应的工具编号无效');
      if(!row.tools.has(index))row.tools.set(index,{type:'function',function:{name:'',arguments:''}});
      const tool=row.tools.get(index);
      for(const key of ['id','type'])if(part[key]!==undefined){
        if(typeof part[key]!=='string')throw invalid('模型流式响应的工具字段无效');
        if(key==='id'&&tool.id&&tool.id!==part.id){tool.id+=part.id;changed=true;}
        else if(tool[key]!==part[key]){tool[key]=part[key];changed=true;}
      }
      if(part.function!==undefined){
        if(!part.function||typeof part.function!=='object'||Array.isArray(part.function))throw invalid('模型流式响应的工具函数无效');
        const {name,arguments:args,...extra}=part.function;
        if(name!==undefined){
          if(typeof name!=='string')throw invalid('模型流式响应的工具名称无效');
          if(name){tool.function.name+=name;changed=true;}
        }
        if(args!==undefined){
          const text=typeof args==='string'?args:args&&typeof args==='object'?JSON.stringify(args):null;
          if(text===null)throw invalid('模型流式响应的工具参数无效');
          if(text){tool.function.arguments+=text;changed=true;}
        }
        changed=merge(tool.function,extra)||changed;
      }
      const {index:ignored,id,type,function:fn,...extra}=part;
      changed=merge(tool,extra)||changed;
    }
    return changed;
  }
  function event(){
    const type=eventType;eventType='';
    const failed=type.toLowerCase()==='error';
    if(failed&&!data.length)throw invalid('模型流式响应返回错误');
    if(!data.length)return;
    const text=data.join('\n').trim();data=[];
    if(!text)return;
    if(text==='[DONE]'&&!failed){done=true;return;}
    let value;try{value=JSON.parse(text);}catch{if(!failed){bad=true;return;}value=text;}
    const rejection=require('./providers.cjs').streamError(value,failed,secret);
    if(rejection){
      // Only a definitive rejection before any output can change a request.
      const partial=Boolean(rejection.partialStream||choices.size||bad||nativeOutput||usage?.completion_tokens);
      throw Object.assign(rejection,{partialStream:partial,resultUnknown:partial});
    }
    if(failed)throw invalid('模型流式响应返回错误');
    if(!value||typeof value!=='object'||Array.isArray(value))return;
    if(native){
      native.event(value,type);
      nativeOutput=true;
      done=native.done;
      onActivity();
      return;
    }
    const hasChoices=Array.isArray(value.choices),hasUsage=value.usage&&typeof value.usage==='object'&&!Array.isArray(value.usage);
    if(!hasChoices&&!hasUsage)return;
    if(done){bad=true;return;}
    let changed=false;
    if(hasUsage){
      const before=usageProgress(usage);usage??={};merge(usage,value.usage);changed=before!==usageProgress(usage);
    }
    for(const part of value.choices||[]){
      if(!part||typeof part!=='object')throw invalid('模型流式响应的候选格式无效');
      const row=choiceFor(part.index??0),delta=part.delta&&Object.keys(part.delta).length?part.delta:part.message??part.delta??{};
      if(!delta||typeof delta!=='object'||Array.isArray(delta))throw invalid('模型流式响应的增量格式无效');
      // A flag on the frame describes its text, never the tool calls beside it.
      const hidden=flaggedThought(delta);
      if(row.finished&&(delta.content||delta.tool_calls?.length||delta.reasoning_content||delta.reasoning||delta.thinking||delta.thought||delta.reasoning_details))throw invalid('模型流式响应在结束后仍有正文');
      if(hidden&&typeof delta.content==='string'){
        if(delta.content){addReasoning(row,'thought',delta.content);changed=true;}
      }else changed=addContent(row,delta.content,hidden)||changed;
      for(const key of ['reasoning_content','reasoning','thinking','thought','reasoning_details'])if(delta[key]!==undefined&&delta[key]!==null&&typeof delta[key]!=='boolean'){
        const field=delta[key];
        if(key==='thought'&&(field===1||field===0||field==='true'||field==='false'))continue;
        if(key!=='reasoning_content'&&key!=='reasoning'){
          if(Array.isArray(field)){
            if(!Array.isArray(row.message[key]))row.message[key]=[];
            row.message[key].push(...structuredClone(field));
          }else if(field&&typeof field==='object')merge(row.message,{[key]:field});
          else if(typeof field==='string')row.message[key]=(row.message[key]||'')+field;
        }
        const rtext=extractReasoningText(field);
        if(rtext===null)throw invalid('模型流式响应的推理格式无效');
        if(rtext){addReasoning(row,key,rtext);changed=true;}
      }
      if(delta.tool_calls!==undefined)changed=addTools(row,delta.tool_calls)||changed;
      const {role,content,reasoning,reasoning_content,thinking,thought,is_thought,is_reasoning,reasoning_details,tool_calls,...extra}=delta;
      if(hidden&&extra.extra_content){
        // Signatures belong to the whole message. The thought flag does not.
        const {thought:ignoredFlag,google,...rest}=extra.extra_content,{thought:ignoredGoogleFlag,...native}=google||{};
        extra.extra_content={...rest,...(Object.keys(native).length&&{google:native})};
        if(!Object.keys(extra.extra_content).length)delete extra.extra_content;
      }
      merge(row.message,extra);
      if(role!==undefined&&role!=='assistant')throw invalid('模型流式响应的角色无效');
      if(part.finish_reason!==undefined&&part.finish_reason!==null){
        if(typeof part.finish_reason!=='string'||!part.finish_reason)throw invalid('模型流式响应的结束原因无效');
        changed=!row.finished||changed;row.finished=true;row.finish_reason=part.finish_reason;
      }
      if(part.logprobs!==undefined)row.logprobs=structuredClone(part.logprobs);
    }
    const {choices:ignored,usage:ignoredUsage,object,...metadata}=value;merge(top,metadata);
    if(changed)onActivity();
  }
  function acceptLine(value){
    if(!value){event();return;}
    if(value.startsWith(':'))return;
    const colon=value.indexOf(':'),field=colon<0?value:value.slice(0,colon);
    let content=colon<0?'':value.slice(colon+1);if(content.startsWith(' '))content=content.slice(1);
    if(field==='data')data.push(content);
    else if(field==='event')eventType=content;
  }
  function consume(text){
    for(const character of text){
      if(done)return;
      if(first){first=false;if(character==='\uFEFF')continue;}
      if(afterCR){afterCR=false;if(character==='\n')continue;}
      if(character==='\r'||character==='\n'){acceptLine(line);line='';afterCR=character==='\r';}
      else line+=character;
    }
  }
  return {
    get complete(){return done;},
    feed(chunk){try{consume(decoder.decode(chunk,{stream:true}));}catch(error){if(error.code==='ERR_ENCODING_INVALID_ENCODED_DATA')throw invalid('模型流式响应不是完整 UTF-8');throw error;}},
    finish(){
      try{if(!done)consume(decoder.decode());}catch(error){if(error.code==='ERR_ENCODING_INVALID_ENCODED_DATA')throw invalid('模型流式响应不是完整 UTF-8');throw error;}
      if(line)acceptLine(line);event();
      if(native&&!bad)return native.finish();
      if(bad||!choices.has(0))throw invalid('模型流式响应格式无效');
      if(!done&&[...choices.values()].some(row=>!row.finished))throw Object.assign(invalid('模型流式响应没有完整结束，请重试'),{incompleteStream:true});
      const output=[];
      for(const row of [...choices.values()].sort((a,b)=>a.index-b.index)){
        if(row.tools.size&&!['length','max_tokens'].includes(row.finish_reason)){
          if(!['tool_calls','function_call','stop'].includes(row.finish_reason))throw invalid('模型流式工具调用未正常结束');
          const calls=[...row.tools].sort(([a],[b])=>a-b).map(([,tool])=>tool);
          const toolCalls=require('./provider-tool-calls.cjs');
          row.message.tool_calls=toolCalls.normalize(calls);
          if(!row.message.tool_calls.length||calls.some(toolCalls.brokenArguments))incompleteTools.add(row.message);
          if(toolCalls.hasDroppedCalls(row.message.tool_calls))row.message.content=null;
        }
        output.push({index:row.index,message:row.message,...(row.finish_reason?{finish_reason:row.finish_reason}:{}),...(row.logprobs!==undefined?{logprobs:row.logprobs}:{})});
      }
      return {...top,object:'chat.completion',choices:output,...(usage?{usage}:{})};
    }
  };
}
module.exports={create,hasIncompleteTools:message=>incompleteTools.has(message)};
