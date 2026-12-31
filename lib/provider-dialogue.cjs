// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {preview}=require('../public/model-protocols.js');
const {randomUUID}=require('node:crypto');
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
function invalid(message='模型协议响应无效'){
  throw Object.assign(new Error(message),{code:'PROVIDER_RESPONSE',status:502,manualRetry:true});
}
function args(value){
  if(typeof value==='string')try{value=JSON.parse(value);}catch{invalid('模型工具参数 JSON 不完整');}
  if(!object(value))invalid('模型工具参数必须是对象');
  return value;
}
const parts=m=>Array.isArray(m.content)?m.content:m.content?[{type:'text',text:m.content}]:[];
function inline(part){
  const match=/^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/=\s]+)$/i.exec(part.image_url?.url);
  if(!match)invalid('原生视觉协议需要本地图片数据');
  return {mimeType:match[1],data:match[2]};
}
function nativeRequest(protocol,body){
  const {messages,tools,tool_choice,model,stream,stream_options,max_tokens,max_completion_tokens,parallel_tool_calls,temperature,...extra}=body;
  const limit=max_completion_tokens??max_tokens;
  const claude=protocol==='anthropic-native',responses=protocol==='openai-responses';
  const list=[],system=[],functions=tools?.map(({function:fn})=>{
    const strict=responses||fn.strict===true;
    const mode=strict?'strict':claude?'optional':'gemini';
    return {...fn,...(strict&&{strict:true}),parameters:require('./engine/tool-input.cjs').project(fn.parameters||{},mode)};
  }),pending=new Map();
  const named=tool_choice?.function?.name;
  function append(role,blocks){
    if(!blocks.length)return;
    if(list.at(-1)?.role===role)list.at(-1)[claude?'content':'parts'].push(...blocks);
    else list.push(claude?{role,content:blocks}:{role,parts:blocks});
  }
  for(const m of messages){
    if(m.role==='tool'){
      const id=m.tool_call_id,call=pending.get(id);
      if(!call)invalid('未找到工具回执对应的调用');
      pending.delete(id);
      const output=typeof m.content==='string'?m.content:JSON.stringify(m.content);
      if(responses)list.push({type:'function_call_output',call_id:id,output});
      else if(claude)append('user',[{type:'tool_result',tool_use_id:id,content:output}]);
      else append('user',[{functionResponse:{name:call.function.name,...(!call.generatedId&&{id}),response:{result:output}}}]);
      continue;
    }
    if(!responses&&['system','developer'].includes(m.role)){
      for(const p of parts(m))if(typeof p.text==='string')system.push({text:p.text});
      continue;
    }
    const calls=m.tool_calls||[];
    for(const call of calls){
      if(!call.id||pending.has(call.id))invalid('无效的工具编号');
      pending.set(call.id,call);
    }
    const raw=m.nativeContinuation;
    // Opaque blocks belong only to this live model step. Pipeline projections
    // to a different model use transcript-only history.
    if(raw?.protocol===protocol&&calls.length&&raw.ids.length===calls.length&&calls.every((c,i)=>c.id===raw.ids[i]&&c.function.arguments===raw.arguments[i])){
      if(responses)list.push(...raw.blocks);
      else append(claude?'assistant':'model',[...raw.blocks]);
      continue;
    }
    const blocks=parts(m).flatMap(p=>{
      if(p.type==='image_url'){
        if(responses)return [{type:'input_image',image_url:p.image_url.url}];
        const data=inline(p);
        return [claude?{type:'image',source:{type:'base64',media_type:data.mimeType,data:data.data}}:{inlineData:data}];
      }
      if(typeof p.text!=='string'||require('./engine/response.cjs').isThoughtPart(p))return [];
      return [responses?{type:m.role==='assistant'?'output_text':'input_text',text:p.text}:claude?{type:'text',text:p.text}:{text:p.text}];
    });
    if(responses){
      if(blocks.length)list.push({role:m.role,content:blocks});
      for(const c of calls)list.push({type:'function_call',call_id:c.id,name:c.function.name,arguments:c.function.arguments});
    }else{
      for(const [ci,c] of calls.entries())blocks.push(claude?{type:'tool_use',id:c.id,name:c.function.name,input:args(c.function.arguments)}:
        {functionCall:{name:c.function.name,args:args(c.function.arguments),...(!c.generatedId&&{id:c.id})},...(ci===0&&{thoughtSignature:'skip_thought_signature_validator'})});
      append(m.role==='assistant'?(claude?'assistant':'model'):'user',blocks);
    }
  }
  if(pending.size)invalid('工具回执不完整');
  if(!responses&&list.length&&list[0].role!=='user'){
    list.unshift(claude?{role:'user',content:[{type:'text',text:'（继续）'}]}:{role:'user',parts:[{text:'（继续）'}]});
  }
  if(claude){
    const thinkingOn=extra.thinking?.type==='enabled';
    const budget=thinkingOn?Number(extra.thinking.budget_tokens)||0:0;
    const maxTokens=thinkingOn?Math.max(limit??4096,budget+1024):(limit??4096);
    const keepTemp=temperature!=null&&(!thinkingOn||temperature===1);
    return {...extra,model,stream,...(keepTemp&&{temperature}),max_tokens:maxTokens,
      ...(system.length&&{system:system.map(p=>({type:'text',...p}))}),messages:list,
      ...(functions&&{tools:functions.map(({name,description,parameters,strict})=>({name,description,input_schema:parameters,...(strict&&{strict})})),
        tool_choice:{type:named?'tool':tool_choice==='required'?'any':'auto',...(named&&{name:named}),...(parallel_tool_calls===false&&{disable_parallel_tool_use:true})}})};
  }
  if(responses)return {store:false,...extra,model,stream,input:list,...(temperature!=null&&{temperature}),
    ...(limit!=null&&{max_output_tokens:limit}),...(stream&&stream_options&&{stream_options}),
    ...(functions&&{tools:functions.map(fn=>({type:'function',...fn})),tool_choice:named?{type:'function',name:named}:tool_choice,parallel_tool_calls})};
  return {...extra,...(system.length&&{systemInstruction:{parts:system}}),contents:list,
    generationConfig:{...extra.generationConfig,...(temperature!=null&&{temperature}),...(limit!=null&&{maxOutputTokens:limit})},
    ...(functions&&{tools:[{functionDeclarations:functions.map(({name,description,parameters})=>({name,description,parameters}))}],
      toolConfig:{functionCallingConfig:{mode:named||tool_choice==='required'?'ANY':'AUTO',...(named&&{allowedFunctionNames:[named]})}}})};
}

function refuse(){
  // Do not echo provider text, which can contain parts of the user's prompt.
  throw Object.assign(new Error('模型因内容政策拒绝了本次请求。'),{status:502,code:'PROVIDER_ERROR',policyRefusal:true,manualRetry:true});
}
function normalize(protocol,data){
  const calls=[],texts=[],unique=new Map();
  let blocks,finish,thought=false,replays;
  function add(index,id,name,value,generatedId=false){
    if(typeof id!=='string'||!id.trim()||typeof name!=='string'||!name.trim())invalid('模型工具编号或名称无效');
    const fn={name,arguments:JSON.stringify(args(value))},first=unique.get(id);
    if(first){
      const signature=blocks[index].thoughtSignature;
      if(name!=='pat_user'||first.fn.name!==name||first.fn.arguments!==fn.arguments||
        signature!=null&&signature!==blocks[first.index].thoughtSignature)invalid('模型工具编号或名称无效');
      (replays??=new Set()).add(index);
    }else unique.set(id,{fn,index});
    // Keep the full batch for the shared call limit and deduplication.
    calls.push({id,type:'function',function:fn,...(generatedId&&{generatedId})});
  }
  if(protocol==='anthropic-native'){
    blocks=data?.content;
    finish=data?.stop_reason;
    if(!Array.isArray(blocks)||!['end_turn','stop_sequence','tool_use','max_tokens'].includes(finish))invalid('Claude 未正常结束');
    for(const [index,b] of blocks.entries()){
      if(b.type==='text')texts.push(b.text);
      if(b.type==='thinking'||b.type==='redacted_thinking')thought=true;
      if(b.type==='tool_use'&&finish!=='max_tokens'){
        if(finish!=='tool_use')invalid();
        add(index,b.id,b.name,b.input);
      }
    }
  }else if(protocol==='gemini-native'){
    const choice=data?.candidates?.[0];
    blocks=choice?.content?.parts;
    finish=choice?.finishReason;
    if(!Array.isArray(blocks)||!['STOP','MAX_TOKENS'].includes(finish))invalid('Gemini 未正常结束');
    for(const [index,p] of blocks.entries()){
      if(p.thought)thought=true;
      else if(p.text)texts.push(p.text);
      const fn=p.functionCall;
      if(fn&&finish==='STOP'){
        if(fn.willContinue||fn.partialArgs)invalid('Gemini 工具参数未完成');
        add(index,fn.id??'gemini_'+randomUUID(),fn.name,fn.args??{},fn.id==null);
      }
    }
  }else{
    blocks=data?.output;
    finish=data?.status==='incomplete'?data.incomplete_details?.reason:data?.status;
    if(!Array.isArray(blocks)||!['completed','max_output_tokens'].includes(finish))invalid('Responses 未正常结束');
    for(const [index,item] of blocks.entries()){
      if(item.type==='reasoning')thought=true;
      if(item.type==='message')for(const p of item.content||[]){
        if(p.type==='refusal')refuse();
        if(p.type==='output_text')texts.push(p.text);
      }
      if(item.type==='function_call'&&finish==='completed'){
        if(item.status&&item.status!=='completed')invalid();
        add(index,item.call_id,item.name,item.arguments);
      }
    }
  }
  if(texts.some(x=>typeof x!=='string'))invalid();
  const truncated=/^max_(?:output_)?tokens$/i.test(finish);
  const message={role:'assistant',content:texts.join('')||null,...(thought&&{reasoning_content:'[thinking]'})};
  if(calls.length){
    message.tool_calls=calls;
    // The next native request must pair each result with exactly one original block.
    if(replays)blocks=blocks.filter((_,i)=>!replays.has(i));
    message.nativeContinuation={protocol,blocks,ids:[...unique.keys()],arguments:Array.from(unique.values(),c=>c.fn.arguments)};
  }
  return {choices:[{message,finish_reason:truncated?'length':calls.length?'tool_calls':'stop'}],usage:data.usage,usageMetadata:data.usageMetadata};
}

function compatibleTools(tools){
  return tools.map(tool=>{
    const fn=tool.function;
    if(!fn?.parameters)return tool;
    const mode=fn.strict===true?'strict':'optional';
    return {...tool,function:{...fn,parameters:require('./engine/tool-input.cjs').project(fn.parameters,mode)}};
  });
}
async function send(config,body,signal,onStreamEvent){
  const protocol=config.sourceProtocol||'openai-compatible',native=protocol!=='openai-compatible';
  const {path}=preview({baseUrl:config.baseUrl,protocol,model:config.model,stream:body.stream});
  const providers=require('./providers.cjs');
  const wire=native?nativeRequest(protocol,body):body.tools?.length?{...body,tools:compatibleTools(body.tools)}:body;
  const data=await providers.request(native?{...config,authProtocol:protocol}:config,path,{body:wire,signal,onStreamEvent,chatStream:body.stream,nativeStream:native?protocol:undefined});
  if(!native)return data;
  providers.checkResponse(data,config.key);
  try{return normalize(protocol,data);}
  catch(error){
    if(!error.policyRefusal)error.resultUnknown=true;
    throw error;
  }
}

// The common SSE reader owns framing, byte limits, cancellation and timeouts.
// Each native protocol has a different final event and indexing scheme.
function stream(protocol){
  const items=new Map(),open=new Set(),fragments=new Map(),parts=[];
  let done=false,finish,usage={},result;
  function order(){return [...items.keys()].sort((a,b)=>a-b).map(i=>items.get(i));}
  function event(e,eventType){
    if(!object(e)||done)invalid();
    const type=e.type||eventType;
    if(protocol==='gemini-native'){
      const c=e.candidates?.[0];
      if(c?.content?.parts)for(const part of c.content.parts)parts.push(part);
      if(c?.finishReason)finish=c.finishReason;
      if(e.usageMetadata)Object.assign(usage,e.usageMetadata);
      if(e.promptFeedback?.blockReason)invalid('Gemini 拒绝本次内容');
      return;
    }
    if(protocol==='anthropic-native'){
      const i=e.index,delta=e.delta;
      if(type==='message_start')Object.assign(usage,e.message?.usage);
      if(type==='content_block_start'){
        if(!Number.isSafeInteger(i)||i<0||items.has(i)||!object(e.content_block))invalid();
        open.add(i);items.set(i,e.content_block);
      }
      if(type==='content_block_delta'){
        if(!open.has(i)||!object(delta))invalid();
        const b=items.get(i);
        if(delta.type==='input_json_delta'){
          if(b.type!=='tool_use'||typeof delta.partial_json!=='string')invalid();
          fragments.set(i,(fragments.get(i)||'')+delta.partial_json);
        }else if(delta.type==='text_delta')b.text=(b.text||'')+delta.text;
        else if(delta.type==='thinking_delta')b.thinking=(b.thinking||'')+delta.thinking;
        else if(delta.type==='signature_delta')b.signature=(b.signature||'')+delta.signature;
      }
      if(type==='content_block_stop'&&!open.delete(i))invalid();
      if(type==='message_delta'){finish=delta?.stop_reason??finish;Object.assign(usage,e.usage);}
      if(type==='message_stop'){
        if(open.size||!finish)invalid('Claude 内容块未结束');
        if(finish==='tool_use')for(const [i,text]of fragments)items.get(i).input=args(text);
        done=true;result={content:order(),stop_reason:finish,usage};
      }
      return;
    }
    if(type==='response.refusal.delta'||type==='response.refusal.done'||e.part?.type==='refusal'||
       e.item?.content?.some?.(p=>p?.type==='refusal'))refuse();
    const i=e.output_index??[...items.keys()].find(k=>e.item_id&&items.get(k).id===e.item_id);
    if(type==='response.output_item.added'||type==='response.output_item.done'){
      if(!Number.isSafeInteger(i)||i<0||!object(e.item))invalid();
      const previous=items.get(i);
      if(previous&&(previous.id!==e.item.id||previous.call_id!==e.item.call_id||type.endsWith('.added')))invalid();
      items.set(i,{...previous,...e.item});
    }
    if(type==='response.function_call_arguments.delta'||type==='response.function_call_arguments.done'){
      const item=items.get(i);
      if(item?.type!=='function_call'||e.item_id&&item.id!==e.item_id)invalid();
      if(type.endsWith('.done'))item.arguments=e.arguments;
      else if(typeof e.delta==='string')item.arguments=(item.arguments||'')+e.delta;
      else invalid();
    }
    if(type==='response.output_text.delta'){
      const key=i??0,item=items.get(key)||{type:'message',role:'assistant',content:[]};
      if(item.type!=='message'||typeof e.delta!=='string')invalid();
      const j=e.content_index??0;
      if(!Number.isSafeInteger(j)||j<0||j>1000)invalid();
      item.content[j]={type:'output_text',text:(item.content[j]?.text||'')+e.delta};
      items.set(key,item);
    }
    if(type==='response.failed'||type==='error')invalid('Responses 请求失败');
    if(type==='response.completed'||type==='response.incomplete'){
      done=true;
      const r=e.response||{},status=type.slice(9);
      if(r.status&&r.status!==status||r.error)invalid();
      result={...r,status,output:r.output?.length?r.output:order()};
    }
  }
  return {event,get done(){return done;},finish(){
    if(protocol==='gemini-native'&&finish)return {candidates:[{content:{parts},finishReason:finish}],usageMetadata:usage};
    if(!done)invalid('原生模型流缺少结束事件');
    return result;
  }};
}
module.exports={send,stream,compatibleTools};
