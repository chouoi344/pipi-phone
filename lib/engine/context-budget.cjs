// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {createHash}=require('node:crypto');
const {NON_CHAT_RE}=require('../../public/chat-readiness.js');
const positive=n=>Number.isSafeInteger(n)&&n>0?n:Infinity;
const thinkingMinimum=4096;

function isReasoningModel(name){
  const tail=String(name||'').split('/').at(-1).trim().replace(/^(?:[\[【（(][^\]】）)]{1,32}[\]】）)]\s*)+/,'');
  return /^(?:o1|o3|o4|gpt-5)(?:[-.]|$)/i.test(tail)||/(?:^|[-_\s])gpt-5(?:[-.]|$)/i.test(tail);
}
// Budget heuristics, not a claim about the provider's capabilities. Explicit
// parameters take precedence, and names never turn thinking on upstream.
function hasThinkingDefault(name){
  const model=String(name||'').trim(),tail=model.split('/').at(-1).toLowerCase();
  const excluded=NON_CHAT_RE.test(model)||/no-think|nothink|non-thinking|non-reasoning|instruct/.test(tail);
  const family=/(?:^|[\]】）)\/_\s-])(?:deepseek-r1|deepseek-v4|deepseek-flash|qwq|gemini-2\.5-(?:pro|flash)|gemini-[34]|qwen3(?:\.\d+)?(?![-_](?:coder|omni|asr|tts|mt))(?=[-_]|$)|glm-4[.-][567]|glm-5|glm-z1|minimax-m[124]|doubao-seed-(?:1[.-][68]|2[.-]0)|kimi-k2[.-]5|kimi-k3|gpt-oss|grok-3-mini|grok-4|claude-sonnet-5)(?=[._\s-]|$)/;
  return !excluded&&(isReasoningModel(model)||/thinking|reasoner|reasoning/.test(tail)||family.test(tail));
}
function isThinkingModel(name,body={}){
  const flags=[body.enable_thinking,body.chat_template_kwargs?.enable_thinking,body.reasoning?.enabled];
  const efforts=[body.reasoning_effort,body.reasoning?.effort],type=body.thinking?.type;
  const budgets=[body.reasoning?.max_tokens,body.thinking?.budget_tokens,body.thinking_budget,body.google?.thinking_config?.thinking_budget];
  if(flags.includes(false)||type==='disabled'||efforts.includes('none')||budgets.includes(0))return false;
  if(flags.includes(true)||['enabled','adaptive'].includes(type)||efforts.some(x=>['minimal','low','medium','high','xhigh','max'].includes(x))||budgets.some(x=>typeof x==='number'&&x>0))return true;
  return hasThinkingDefault(name);
}

// Estimates govern optional history only. A previous request may have had
// different media, cache accounting or hidden provider instructions.
function adjustment(config,sample){
  if(!sample||sample.modelId!==config.id||sample.model!==config.model||sample.sourceId!==config.sourceId)return 1;
  return Number.isFinite(sample.ratio)&&sample.ratio>=.5&&sample.ratio<=2?sample.ratio:1;
}
function plan(config,triggerRatio=1,sample){
  const cap=config.capacity||{},window=positive(config.maxContextTokens);
  const shared=cap.inputOnly||cap.source==='fallback'?Infinity:window;
  const input=Math.min(positive(cap.maxInputTokens),cap.inputOnly?window:Infinity);
  const maxOutput=positive(cap.maxOutputTokens);
  const body=config.extraBody||{},thinking=isThinkingModel(config.model,body);
  let requested=positive(config.maxTokens??body.max_completion_tokens??body.max_tokens);
  if(thinking&&requested<thinkingMinimum)requested=thinkingMinimum;
  const reply=Math.min(requested,maxOutput);
  // Keep room for a reply without letting a large *maximum* erase the
  // conversation. Separate input-only limits never pay for output twice.
  const defaultReply=thinking?thinkingMinimum:2048;
  const reserve=requested===Infinity?Math.min(reply,defaultReply,Math.floor(shared*.2)):Math.min(reply,Math.floor(shared*.5));
  const target=Math.min(input,shared-reserve,positive(config.retryInputTarget));
  const hard=Math.min(input,shared-1);
  const trigger=Math.min(target,Math.min(window,input)*triggerRatio)/adjustment(config,sample);
  return {hard,target,trigger,shared,reply,requested,thinking};
}
// Project complete rounds against the same body used at dispatch.
// The last round belongs to fixed; the zero in costs keeps indexes aligned.
function historyStart(fixed,costs,compression,{target,trigger}){
  let total=fixed+costs.reduce((sum,n)=>sum+n,0),start=0;
  const summarize=compression.strategy==='summary',protect=summarize?16:1;
  if(summarize&&total>trigger){
    const budget=total*compression.keepRecentRatio;
    let used=0,first=costs.length-1;
    while(first>0&&used+costs[first-1]<=budget)used+=costs[--first];
    const until=Math.min(first,costs.length-protect);
    while(start<until)total-=costs[start++];
  }
  while(total>trigger&&start<costs.length-protect){
    const end=Math.min(costs.length-protect,start+(summarize?1:compression.dropTurns));
    while(start<end)total-=costs[start++];
  }
  while(total>target&&start<costs.length-1)total-=costs[start++];
  return start;
}
function applyReplyLimit(config,body,inputTokens,reasoning){
  const {shared,reply,requested,thinking}=plan(config);
  const field=reasoning||body.max_completion_tokens!==undefined?'max_completion_tokens':'max_tokens';
  const remaining=shared-Math.ceil(inputTokens);
  const limit=Math.min(reply,remaining);
  // Keep the default unless this endpoint explicitly rejected that default.
  if(limit===Infinity||requested===Infinity&&!config.capacity?.outputRejected&&limit>=(thinking?thinkingMinimum:2048))return;
  if(limit<1)throw Object.assign(new Error('当前模型没有剩余的回复空间，请缩短本轮消息或换用更大容量的模型。'),{status:422,code:'CONTEXT_LIMIT'});
  body[field]=limit;
  if(field==='max_completion_tokens')delete body.max_tokens;
}
function toolsTooLarge(){
  throw Object.assign(new Error('本轮内容加上工具说明超过模型的对话容量，请减少启用的工具或更换模型。'),{status:422,code:'CONTEXT_LIMIT',toolBudget:true});
}

// Only explicit refusals can change a retry. Never infer support or a window
// size from generic parameter failures, quotas, timeouts, 413s or user text.
function numberIn(text,pattern){
  const prefix=pattern.exec(text);
  if(!prefix)return;
  // Parse the entire token count. Never store the leading digits of a
  // malformed number or an unrelated unit (e.g. a request size in KiB).
  const rest=text.slice(prefix.index+prefix[0].length);
  const match=/^((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s*([km]))?(?=\s*(?:$|(?:(?:input|output|completion) )?tokens?\b|个?(?:令牌|词元)|[)）\]。;:，]|[.,](?!\d)))/i.exec(rest);
  if(!match||!match[2]&&match[1].includes('.'))return;
  const multiplier={k:1000,m:1000000}[match[2]?.toLowerCase()]||1;
  const n=Number(match[1].replaceAll(',',''))*multiplier;
  return n>=1&&n<=100000000&&Number.isSafeInteger(n)?n:undefined;
}
function classify(data){
  if(data?.choices?.length)return;
  const info=data?.error??data;
  const fields=[info?.status,info?.status_code,info?.code,info?.type];
  if(fields.some(v=>/^(?:401|402|403|404|408|413|429|5\d\d|permission_denied|unauthorized|authentication_error|invalid_api_key|invalid_token|rate_limit_exceeded|insufficient_quota)$/i.test(String(v))))return;
  const text=[...fields,info?.message,info?.detail,typeof info==='string'?info:''].filter(x=>typeof x==='string').join(' ').slice(0,8192).trim();
  if(/rate[_ ]limit|quota|unauthorized|insufficient[_ ]balance|tokens per minute|限流|余额不足|无权限/i.test(text))return;
  if(/max_(?:completion_)?tokens.{0,24}(?:must be (?:greater than|positive|at least)|must be >)/i.test(text))return;
  const output=numberIn(text,/(?:max_(?:completion_)?tokens.{0,160}?(?:at most|maximum(?: is)?|must be (?:less than or equal to|<=))\s*[:：]?\s*|max_(?:completion_)?tokens.{0,80}?\[\s*1\s*,\s*)/i);
  if(output&&/completion tokens|output tokens|must be|range|\[\s*1\s*,/i.test(text))return {type:'output',output};
  if(/context[_ ](?:length|window)[_ ]exceeded|(?:maximum|max) context length|context (?:length|window).{0,40}(?:exceed|too (?:large|long))|(?:exceeds?|exceeded).{0,48}context (?:window|length)|(?:input|prompt)[_ ](?:is[_ ])?too[_ ](?:long|large)|input (?:token count|length|tokens?).{0,64}(?:exceeds?|exceeded|must be (?:less|in))|(?:上下文|输入文本|输入长度|输入令牌|输入\s*token).{0,30}(?:过长|超出|超过|超限)/i.test(text)){
    const context=numberIn(text,/(?:max(?:imum)? context (?:length|window)(?: is| of)?|上下文(?:长度|窗口)?上限(?:为)?)\s*[:：=]?\s*/i);
    const input=numberIn(text,/(?:maximum (?:number of )?input tokens?(?: allowed)?(?: is| of)?|maximum (?:number of )?tokens allowed\s*\(?|prompt is too long.{0,50}?>|输入(?:长度|令牌|token)上限(?:为)?)\s*[:：=]?\s*/i);
    return {type:'context',context,input};
  }
  if(/timeout|timed out|temporary failure|temporarily unavailable|超时|临时故障/i.test(text))return;
  // Unsupported image input is distinct from a malformed URL, format or size.
  if(!/mime|file type|format|image size|payload|base64|invalid url|格式|大小|尺寸/i.test(text)&&
    /(?:model|endpoint|provider|this api)\b.{0,40}(?:does not|doesn't|cannot|can't) (?:support|accept|process) (?:the )?(?:image(?:s| input|_url)?|vision|multimodal input)\b|(?:image input|vision|image_url|images) (?:is |are )?not supported (?:by|for|with) (?:this |the )?model|image_url is only supported by certain models|(?:模型|接口).{0,18}不支持(?:图片|图像|识图|视觉|多模态输入)/i.test(text))return {type:'image'};
  // A schema error can name tools[0].function.strict or tools.0.… while
  // the model fully supports tools. Only infer a top-level refusal.
  if(info?.param&&info.param!=='tools'||/\btools?\s*(?:\[|[./]\w)|\b(?:schema|strict|parameters\.properties|additionalProperties)\b|工具(?:定义|参数|格式)/i.test(text))return;
  const unsupported=/(?:does(?:n't| not)|do not|cannot) support (?:the |using )?(?:tools\b|tool[_ ](?:use|calling|calls)\b|function[_ ]call(?:ing|s)?\b)|\b(?:tools|tool[_ ](?:use|calling|calls)|function[_ ]call(?:ing|s)?)(?: parameter)? (?:is |are )?(?:unsupported|not supported|not available)|(?:不支持|暂不支持)\s*(?:工具调用|函数调用|tools\b|function[_ ]call)/i;
  const parameter=/(?:unknown|unsupported|unrecognized|unexpected) (?:request )?(?:field|parameter|argument)(?: supplied)?[: ]+['"\x60]?tools['"\x60]?(?=$|[.。,:，；;]\s|[.。]$|\s+(?:is|for|in|on)\b)/i;
  if(unsupported.test(text)||parameter.test(text)||info?.param==='tools'&&/unsupported_parameter|not supported|不支持/i.test(text))return {type:'tools'};
}
const reasons={
  image:'当前模型不支持图片输入，请选择识图模型或配置图片转述。',
  context:'模型服务商拒绝了超出对话容量的请求，请减少本轮内容或切换到容量更大的模型。',
  output:'服务商不支持当前最大回复长度，请调小最大回复长度或留空。',
  tools:'服务商不支持这个模型调用工具，请检查模型的工具调用设置。'
};
function refusal(details){
  const error=Object.assign(new Error(reasons[details.type]),{status:422,code:details.type==='context'?'CONTEXT_LIMIT':'PROVIDER_UNSUPPORTED_PARAMETER'});
  Object.defineProperty(error,'refusal',{value:details});
  return error;
}
function providerError(error){
  // Only the SSE parser can attest that the rejection preceded all output.
  // A generic malformed or interrupted stream still has an unknown result.
  const initial=error.code==='PROVIDER_RESPONSE'&&error.streamRejection&&error.partialStream===false;
  if((!initial&&error.code!=='PROVIDER_ERROR')||error.partialStream||typeof error.rawBody!=='string')return error;
  if(![400,422].includes(error.upstreamStatus)&&!(initial&&error.wrapped&&error.upstreamStatus===200))return error;
  let data=error.rawBody;try{data=JSON.parse(data);}catch{}
  const details=classify(data);
  return details?Object.assign(refusal(details),{upstreamStatus:error.upstreamStatus}):error;
}

// Process-local, short-lived observations. No credentials, raw response text
// or guessed budgets are stored. Switching endpoints or keys starts fresh.
const observations=new Map();
function scope(config){
  return createHash('sha256').update(JSON.stringify([config.sourceId,config.id,config.model,config.baseUrl,config.key])).digest('hex');
}
function observed(config,details){
  if(!details&&!observations.size)return config;
  const key=scope(config),previous=observations.get(key);
  if(previous&&previous.expires<=Date.now())observations.delete(key);
  let entry=observations.get(key);
  if(details&&(details.context||details.input||details.output||details.type==='tools'||details.type==='image')){
    entry={...entry,expires:Date.now()+30*60*1000};
    if(details.type==='tools')entry.noTools=true;
    if(details.type==='image')entry.noImage=true;
    for(const k of ['context','input','output'])if(details[k])entry[k]=details[k];
    observations.set(key,entry);
    if(observations.size>512)observations.delete(observations.keys().next().value);
  }
  if(!entry)return config;
  const capacity={...config.capacity},next={...config,capacity};
  if(entry.noTools||entry.noImage)next.capabilities=config.capabilities.filter(x=>!(entry.noTools&&x==='tool_use'||entry.noImage&&x==='image'));
  if(entry.input)capacity.maxInputTokens=Math.min(positive(capacity.maxInputTokens),entry.input);
  if(entry.output){
    capacity.maxOutputTokens=Math.min(positive(capacity.maxOutputTokens),entry.output);
    capacity.outputRejected=true;
  }
  if(entry.context){
    if(capacity.inputOnly)capacity.maxInputTokens=Math.min(positive(capacity.maxInputTokens),positive(config.maxContextTokens));
    capacity.inputOnly=false;
    capacity.value=next.maxContextTokens=capacity.source==='manual'?Math.min(entry.context,config.maxContextTokens):entry.context;
    if(capacity.source!=='manual')capacity.source='observed';
  }
  return next;
}
module.exports={plan,historyStart,applyReplyLimit,toolsTooLarge,observed,classify,providerError,refusal,reasons,isReasoningModel,isThinkingModel};
