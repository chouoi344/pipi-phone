// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {createHash}=require('node:crypto');
const endpoint=url=>createHash('sha256').update((url||'').replace(/\/+$/,'')).digest('hex');
const sources=['provider','local-catalog','public-catalog','verified-relay','unknown'];
const number=(value,max)=>{
  if(typeof value==='string'){
    // Match the units used by context-budget. Never parse a partial value,
    // such as "128KB", "128K/8K" or an unrelated provider description.
    const match=/^(\d{1,9}(?:\.\d{1,3})?)\s*(ki|mi|k|m)?$/i.exec(value.trim());
    if(!match||!match[2]&&match[1].includes('.'))return;
    value=Number(match[1])*({k:1000,m:1000000,ki:1024,mi:1048576}[match[2]?.toLowerCase()]||1);
  }
  return Number.isSafeInteger(value)&&value>0&&value<=max?value:undefined;
};
const first=(max,...values)=>values.map(value=>number(value,max)).find(Boolean);
const flag=(...values)=>values.find(value=>typeof value==='boolean');
const names=list=>Array.isArray(list)?list.filter(v=>typeof v==='string').map(v=>v.toLowerCase()):undefined;
const listed=(list,...ids)=>list?.some(value=>ids.includes(value));
const fields=['image','audio','tools'];
const capName=field=>field==='tools'?'tool_use':field;
const providerFields=[...fields,'chatText','maxContextTokens','maxInputTokens','maxOutputTokens'];
function limits({maxContextTokens,maxInputTokens,maxOutputTokens}){
  const context=number(maxContextTokens,100000000),input=number(maxInputTokens,100000000),output=number(maxOutputTokens,10000000);
  return {...(context&&{maxContextTokens:context}),...(input&&{maxInputTokens:input}),...(output&&{maxOutputTokens:output})};
}
// Only import fields that have unambiguous semantics. "max_tokens" can be a default.
// OpenRouter architecture describes input and output separately, as does models.dev.
// Gemini's inputTokenLimit is an input allowance, vLLM's max_model_len is shared.
function outputs(entry){
  return names(entry?.architecture?.output_modalities)??names(entry?.output_modalities)??names(entry?.outputModalities)??
    names(entry?.modalities?.output)??names(entry?.capabilities?.output);
}
function declaresTextChat(entry){
  return outputs(entry)?.includes('text')===true&&(entry.supports_chat===true||entry.supportsChat===true||
    entry.kind==='chat'||entry.type==='chat'||entry.capabilities?.chat===true);
}
function providerHints(entry){
  if(!entry||typeof entry!=='object'||Array.isArray(entry))return {};
  const c=entry.capabilities||{},limit=entry.limit||entry.limits||{},top=entry.top_provider||{},details=entry.model_info||{};
  const modalities=names(entry.architecture?.input_modalities)??names(entry.input_modalities)??names(entry.inputModalities)??names(entry.modalities?.input)??names(c.input);
  const supported=names(entry.supported_parameters)??names(entry.supportedParameters),caps=names(c);
  const image=flag(entry.supports_vision,entry.supportsVision,entry.supports_image_input,entry.supportsImageInput,c.vision,c.image,c.supports_vision,details.supports_vision,
    listed(modalities,'image','image_url'),listed(caps,'image','vision','image_url'));
  const audio=flag(entry.supports_audio_input,c.audio_input,c.audio,c.supports_audio_input,details.supports_audio_input,
    listed(modalities,'audio','input_audio'),listed(caps,'audio','input_audio'));
  const tools=flag(entry.supports_tools,entry.supportsTools,entry.supports_tool_calls,entry.supports_tool_calling,entry.supportsToolCalling,entry.supports_function_calling,entry.tool_call,
    c.tools,c.tool_use,c.tool_call,c.function_calling,c.supports_tools,c.supports_function_calling,details.supports_function_calling,
    listed(supported,'tools','tool_choice','functions'),listed(caps,'tools','tool_use','tool_call','tool_calling','function_calling'));
  const context=first(100000000,entry.context_length,entry.contextLength,entry.context_window,entry.contextWindow,entry.max_context_tokens,entry.maxContextTokens,entry.max_model_len,entry.max_context_length,entry.maxContextLength,limit.context,details.context_window,details.context_length);
  const providerContext=first(100000000,top.context_length,top.contextLength,top.context_window,top.contextWindow);
  return {...limits({
    maxContextTokens:context&&providerContext?Math.min(context,providerContext):providerContext||context,
    maxInputTokens:first(100000000,entry.inputTokenLimit,entry.input_token_limit,entry.max_input_tokens,entry.maxInputTokens,limit.input,details.max_input_tokens),
    maxOutputTokens:first(10000000,top.max_completion_tokens,entry.max_completion_tokens,entry.outputTokenLimit,entry.output_token_limit,entry.max_output_tokens,entry.maxOutputTokens,limit.output,details.max_output_tokens)
  }),...(declaresTextChat(entry)&&{chatText:true}),...(image!==undefined&&{image}),...(audio!==undefined&&{audio}),...(tools!==undefined&&{tools})};
}
// A discovery belongs to one endpoint and model, even for identical IDs on two relays.
// Never pass through an arbitrary provider response or an unchecked browser object.
function clean(raw,model,baseUrl,capabilities){
  if(!raw||raw.model!==model||raw.endpoint!==endpoint(baseUrl)||!sources.includes(raw.source))return;
  const data={model,endpoint:raw.endpoint,source:raw.source,...limits(raw)};
  for(const field of fields)if(typeof raw[field]==='boolean')data[field]=raw[field];
  if(raw.source==='provider'&&raw.chatText===true)data.chatText=true;
  if(sources.includes(raw.contextSource))data.contextSource=raw.contextSource;
  if(raw.source==='provider'&&Array.isArray(raw.providerFields))data.providerFields=providerFields.filter(k=>raw.providerFields.includes(k)&&data[k]!==undefined);
  // Old builds stored one manual flag. Preserve those selections as a group;
  // new builds pin only the individual checkboxes the user actually edited.
  const pins={},legacy=raw.manualCapabilities===true&&!raw.capabilityOverrides;
  for(const field of fields){
    const cap=capName(field),pin=raw.capabilityOverrides?.[cap];
    const selected=capabilities?.includes(cap);
    const automatic=data[field]===true||field==='tools'&&data.tools===undefined&&raw.toolMode==='auto';
    if(typeof pin==='boolean')pins[cap]=selected??pin;
    else if(capabilities&&(selected!==automatic||legacy&&!(field==='tools'&&raw.toolMode==='auto')))pins[cap]=selected;
  }
  if(Object.keys(pins).length){data.manualCapabilities=true;data.capabilityOverrides=pins;}
  if(raw.toolMode==='auto'&&data.tools===undefined&&pins.tool_use===undefined)data.toolMode='auto';
  return data;
}
function capacity(manual,data={}){
  const {maxContextTokens:context,maxInputTokens:input,maxOutputTokens:output}=data;
  const value=manual||context||input||128000;
  return {value,source:manual?'manual':context||input?'metadata':'fallback',recognized:!manual&&!!(context||input),
    ...(!manual&&input&&{maxInputTokens:input,...(!context&&{inputOnly:true})}),...(output&&{maxOutputTokens:output})};
}
function retainedHints(saved,info){
  if(!saved)return {};
  if(!info.known&&!info.needsChoice&&!info.capacityConflict)return saved;
  const cached={};
  // A verified relay may know only capabilities before the public catalog
  // arrives. A previously verified limit still belongs to this exact ID.
  if(!info.needsChoice&&!info.capacityConflict&&!info.maxContextTokens&&!info.maxInputTokens)
    Object.assign(cached,limits(saved),{contextSource:saved.contextSource});
  if(saved.source==='provider'){
    for(const field of saved.providerFields||providerFields)if(saved[field]!==undefined)cached[field]=saved[field];
  }
  return cached;
}
function combine(name,{baseUrl,maxContextTokens,entry,discovery},info){
  const saved=clean(discovery,name,baseUrl);
  const reported=providerHints(entry);
  const fromProvider=Object.keys(reported).length>0||saved?.source==='provider';
  const source=fromProvider?'provider':info.known?info.source:info.needsChoice||info.capacityConflict?'unknown':saved?.source||'unknown';
  // A saved directory match is useful offline. Fresh directory entries may replace
  // it, but may not erase a provider's explicit false flags or tighter limits.
  const cached=retainedHints(saved,info);
  const useReportedLimit=reported.maxContextTokens||reported.maxInputTokens||cached.maxContextTokens||cached.maxInputTokens;
  const data={model:name,endpoint:endpoint(baseUrl),source,...limits(info),...limits(cached),...limits(reported)};
  if(reported.chatText||cached.chatText)data.chatText=true;
  if(fromProvider)data.providerFields=providerFields.filter(k=>reported[k]!==undefined||saved?.source==='provider'&&(saved.providerFields?saved.providerFields.includes(k):saved[k]!==undefined));
  if(saved?.capabilityOverrides){data.manualCapabilities=true;data.capabilityOverrides=saved.capabilityOverrides;}
  if(useReportedLimit){
    for(const field of ['maxContextTokens','maxInputTokens'])if(!reported[field]&&!cached[field])delete data[field];
  }
  if(data.maxContextTokens||data.maxInputTokens){
    data.contextSource=data.providerFields?.some(k=>k==='maxContextTokens'||k==='maxInputTokens')?'provider':cached.contextSource||info.contextSource||info.source;
  }
  const capabilities=['text'];
  for(const field of fields){
    const cap=capName(field);
    const value=reported[field]??cached[field]??(info.known&&!(field==='tools'&&info.toolsUnknown)?info.capabilities.includes(cap):undefined);
    if(value!==undefined)data[field]=value;
    if(data.capabilityOverrides?.[cap]??value)capabilities.push(cap);
  }
  if(data.tools===undefined&&data.capabilityOverrides?.tool_use===undefined&&!info.nonChat&&!info.needsChoice&&!info.capacityConflict){
    // This is a compatibility attempt on a normal chat, never a separate probe.
    data.toolMode='auto';capabilities.push('tool_use');
  }
  const known=source!=='unknown';
  return {...info,source,known,capabilities,maxContextTokens:data.maxContextTokens||0,...limits(data),
    discovery:data,capacity:capacity(maxContextTokens,data)};
}
module.exports={outputs,declaresTextChat,combine,clean,capacity,limits};
