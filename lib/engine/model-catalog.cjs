// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Discovery=require('./model-discovery.cjs');
const {BASE_URL,CHAT_PRESETS}=require('./builtin-source.cjs');
// Official model specifications, checked 2026-11-15. These are hints, not a model list.
const catalog={
  'gpt-4.1':{maxOutputTokens:32768,maxContextTokens:1047576,capabilities:['text','image','tool_use']},
  'gpt-4.1-mini':{maxOutputTokens:32768,maxContextTokens:1047576,capabilities:['text','image','tool_use']},
  'gpt-4o':{maxOutputTokens:16384,maxContextTokens:128000,capabilities:['text','image','tool_use']},
  'gpt-4o-mini':{maxOutputTokens:16384,maxContextTokens:128000,capabilities:['text','image','tool_use']},
  'gemini-2.5-pro':{maxOutputTokens:65536,maxContextTokens:1048576,capabilities:['text','image','audio','tool_use']},
  'gemini-2.5-flash':{maxOutputTokens:65536,maxContextTokens:1048576,capabilities:['text','image','audio','tool_use']},
  'claude-fable-5-2':{maxContextTokens:1000000,capabilities:['text','image','tool_use']},
  'claude-opus-5-5':{maxContextTokens:1000000,capabilities:['text','image','tool_use']},
  'claude-sonnet-5-5':{maxContextTokens:1000000,capabilities:['text','image','tool_use']},
  'claude-haiku-5-5':{maxContextTokens:1000000,capabilities:['text','image','tool_use']},
  'deepseek-flash':{maxContextTokens:1000000,capabilities:['text','image','tool_use']},
  'deepseek-v4-pro':{maxContextTokens:1000000,capabilities:['text','tool_use']}
};
const NON_CHAT_RE=/(?:^|[-_./\s\\:：|@【】\[\]（）()])(?:tts|asr|audio-preview|transcribe|whisper|embeddings?|embed|rerank|reranker|moderation|guard|dall-e|imagen|flux|sora|veo\d*|wanx|cosyvoice|paraformer|sensevoice|realtime)(?:$|[-_./\s\\:：|@【】\[\]（）()\d])/i;
const builtinRules=[
  [/^gemini-(?:2(?:\.[05])?|3(?:\.[01])?)-(?:pro|flash(?:-lite)?)(?:-00\d|-thinking)?$/,{maxContextTokens:1048576,capabilities:['text','image','audio','tool_use']}],
  [/^gpt-4\.1(?:-(?:mini|nano))?$/,{maxContextTokens:1047576,capabilities:['text','image','tool_use']}],
  [/^gpt-4o(?:-mini)?$/,{maxContextTokens:128000,capabilities:['text','image','tool_use']}],
  [/^gpt-5(?:\.\d+)?-chat$/,{maxContextTokens:128000,capabilities:['text','image']}],
  [/^gpt-5(?:\.\d+)?(?:-(?:mini|nano|pro|codex))?$/,{maxContextTokens:400000,capabilities:['text','image','tool_use']}],
  [/^o1-(?:preview|mini)$/,{maxContextTokens:128000,capabilities:['text']}],
  [/^(?:o1(?:-pro)?|o3(?:-pro)?|o4-mini)$/,{maxContextTokens:200000,capabilities:['text','image','tool_use']}],
  [/^o3-mini$/,{maxContextTokens:200000,capabilities:['text','tool_use']}],
  [/^claude-(?:3(?:[.-][57])?-(?:sonnet|haiku|opus)|(?:sonnet|opus|haiku)-4(?:[.-][0156])?|4(?:[.-][0156])?-(?:sonnet|opus|haiku))(?:-thinking)?$/,{maxContextTokens:200000,capabilities:['text','image','tool_use']}],
  [/^deepseek-(?:chat|reasoner|v3(?:\.\d+)?|r1(?:-(?:0528|distill)(?:-[a-z0-9.-]+)?)?)$/,{maxContextTokens:128000,capabilities:['text','tool_use']}],
  [/^qwen-long$/,{maxContextTokens:1000000,capabilities:['text','tool_use']}],
  [/^qwen(?:2\.5|3)?-omni(?:-(?:turbo|flash|plus|\d+(?:\.\d+)?b)(?:-[a-z0-9.]+)?)?$/,{maxContextTokens:131072,capabilities:['text','image','audio','tool_use']}],
  [/^qwen(?:2\.5|3)?-vl(?:-(?:max|plus|flash|turbo|\d+(?:\.\d+)?b)(?:-(?:instruct|thinking))?)?$/,{maxContextTokens:131072,capabilities:['text','image','tool_use']}],
  [/^qwen(?:-(?:max|plus|turbo|flash|coder(?:-(?:plus|turbo))?)|(?:2\.5|3)-(?:max|plus|flash|turbo|coder|math|\d+(?:\.\d+)?b)(?:-(?:instruct|thinking|a\d+b)(?:-(?:instruct|thinking))?)?)$/,{maxContextTokens:131072,capabilities:['text','tool_use']}],
  [/^glm-4-long$/,{maxContextTokens:1000000,capabilities:['text','tool_use']}],
  [/^glm-4(?:\.\d+)?(?:v|-v|-vision)(?:-(?:plus|flash|air|thinking))?$/,{maxContextTokens:128000,capabilities:['text','image','tool_use']}],
  [/^glm-4(?:\.\d+)?(?:-(?:plus|air|airx|flash|flashx|0520|alltools|thinking))?$/,{maxContextTokens:128000,capabilities:['text','tool_use']}],
  [/^(?:kimi-k2(?:-(?:instruct|thinking|turbo))?|moonshot-v1-128k)$/,{maxContextTokens:128000,capabilities:['text','tool_use']}],
  [/^grok-3(?:-(?:mini|fast|mini-fast|beta|mini-beta))?$/,{maxContextTokens:131072,capabilities:['text','tool_use']}],
  [/^grok-4(?:-(?:fast|heavy|reasoning|fast-reasoning|fast-non-reasoning))?$/,{maxContextTokens:256000,capabilities:['text','image','tool_use']}]
];
// Channel labels may be arbitrary. Only accept complete model names at word
// boundaries, and never discard a variant, another model or a size/version.
const familyStart=/(?:^|[\s/\\:：|@【】\[\]（）()_-])((?:gemini|gpt|claude|deepseek|qwen|glm|grok|kimi|moonshot|minimax|o[134])(?=[-_\s\d.]))/i;
const variant=/^(?:mini|nano|lite|pro|plus|light|flash|air|turbo|max|fast|small|large|chat|coder|codex|spark|code|instruct|preview|latest|exp|experimental|stable|beta|alpha|thinking|nothink|non|no|reasoning|reasoner|distill|vision|vl|omni|audio|voice|image|video|live|realtime|search|online|tools?|base|it|long|short|v?\d.*|q\d.*|fp\d.*|int\d.*)$/i;
function channelLabel(tail,id){
  const words=tail.split(/[\s/\\:：|@【】\[\]（）()_-]+/).filter(Boolean);
  if(!words.length)return true;
  if(words.some(w=>variant.test(w)||/预览|轻量|推理|思考|图像|生图|音频|语音|视觉|代码|长文本|上下文|精简|增强/.test(w)))return false;
  if(NON_CHAT_RE.test(tail)||familyStart.test(tail))return false;
  return words.every(w=>/^(?:as|api|vip|free|[a-z]+[\u4e00-\u9fff]+|[\u4e00-\u9fff]+\d*)$/i.test(w)||
    familyStart.test(id)&&/^[a-z]{2,24}$/i.test(w));
}
function normalizeLocalName(name){
  let s=String(name||'').trim().toLowerCase();
  // Check the full route before dropping a prefix such as "embedding/".
  if(NON_CHAT_RE.test(s))return '';
  // Remove only routing labels at token boundaries, never change the wire ID.
  s=s.replace(/^(?:[【\[(（](?:官方|按次|渠道\d*|高速|稳定|低价|直连|中转)[】\])）]\s*)+/,'');
  s=s.replace(/^(?:google|openai|anthropic|deepseek|qwen|alibaba|aliyun|x-ai|xai|z-ai|zhipu|moonshot|moonshotai|meta-llama|models|vertex|azure)\//,'');
  const start=familyStart.exec(s);
  if(start)s=s.slice(start.index+start[0].length-start[1].length);
  // A bracketed or delimited label like 【AS】, -大杯 or -relay may
  // follow an exact variant. Stop at its first real version token.
  for(const token of s.matchAll(/[\s/\\:：|@【】\[\]（）()_-]+/g)){
    const id=s.slice(0,token.index);
    if(/\d/.test(id)&&channelLabel(s.slice(token.index),id)){s=id;break;}
  }
  s=s.replace(/(?:[-_\s]*(?:按次|官方|渠道\d*|高速|稳定|低价)|[（(][^）)]*按次[^）)]*[）)])+$/g,'');
  s=s.trim().replace(/[\s_]+/g,'-');
  // Preserve distinct previews and numbered variants. Only established dated
  // aliases are covered by the built-in family rules.
  if(/^(?:gpt-|claude-|o1-)/.test(s))s=s.replace(/-(?:20\d{2}-\d{2}-\d{2}|20\d{6})$/,'');
  if(/^gemini-/.test(s))s=s.replace(/-preview-\d{2}-\d{2}$/,'');
  s=s.replace(/^(deepseek-(?:r1|v3(?:\.\d+)?))-\d{4}$/,'$1');
  return s.replace(/-latest$/,'');
}
function matchExactCatalog(name){
  if(Object.hasOwn(catalog,name))return {entry:structuredClone(catalog[name]),matchedModel:name};
  const normalized=normalizeLocalName(name);
  if(normalized&&Object.hasOwn(catalog,normalized))return {entry:structuredClone(catalog[normalized]),matchedModel:normalized};
  return null;
}
function matchBuiltinRule(name){
  const normalized=normalizeLocalName(name);
  if(!normalized||NON_CHAT_RE.test(normalized))return null;
  for(const [pattern,spec] of builtinRules){
    if(pattern.test(normalized))return {entry:structuredClone(spec),matchedModel:normalized};
  }
  return null;
}
function matchBuiltinModel(name){
  return matchExactCatalog(name)||matchBuiltinRule(name);
}
function lookup(name,baseUrl=''){
  const matched=matchBuiltinModel(name);
  if(baseUrl.replace(/\/+$/,'')===BASE_URL&&Object.hasOwn(CHAT_PRESETS,name)){
    return {maxContextTokens:matched?.entry.maxContextTokens||0,capabilities:[...CHAT_PRESETS[name]]};
  }
  return matched?matched.entry:{maxContextTokens:0,capabilities:['text']};
}
function initialDiscovery(name,baseUrl){
  const hints=lookup(name,baseUrl);
  const relay=baseUrl?.replace(/\/+$/,'')===BASE_URL&&Object.hasOwn(CHAT_PRESETS,name);
  return Discovery.combine(name,{baseUrl},{...hints,known:relay||!!hints.maxContextTokens,source:relay?'verified-relay':hints.maxContextTokens?'local-catalog':'unknown',nonChat:NON_CHAT_RE.test(name)});
}
function capacity(model,baseUrl){
  const hint=Discovery.clean(model.discovery,model.model,baseUrl);
  return model.maxContextTokens||hint?.maxContextTokens||hint?.maxInputTokens||lookup(model.model).maxContextTokens||128000;
}
const metadataUrls=['https://models.dev/api.json','https://models.opencode.ai/api.json'];
const SUCCESS_TTL_MS=24*60*60*1000,FAILURE_TTL_MS=6*60*60*1000,FETCH_TIMEOUT_MS=3000;
let publicCache=null,expiresAt=0,inFlight=null,cacheGeneration=0;
function readPublicCatalog(data){
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('模型能力目录格式无效');
  const models=new Map(),authoritative=new Set();
  for(const [providerId,provider] of Object.entries(data).sort(([a],[b])=>a.localeCompare(b))){
    for(const model of Object.values(provider?.models||{})){
      if(typeof model?.id!=='string'||!model.id)continue;
      const inputs=Array.isArray(model.modalities?.input)?model.modalities.input:[];
      const capabilities=['text',...['image','audio'].filter(kind=>inputs.includes(kind)),...(model.tool_call===true?['tool_use']:[])];
      const limits=Discovery.limits({maxContextTokens:model.limit?.context,maxInputTokens:model.limit?.input,maxOutputTokens:model.limit?.output});
      const owner=/^gemini/i.test(model.id)?'google':/^(?:gpt-|chatgpt-|o\d)/i.test(model.id)?'openai':/^claude/i.test(model.id)?'anthropic':/^deepseek/i.test(model.id)?'deepseek':'';
      const next={known:true,capabilities,maxContextTokens:0,...limits,...(typeof model.tool_call!=='boolean'&&{toolsUnknown:true}),source:'public-catalog'};
      const previous=models.get(model.id);
      if(!previous||providerId===owner&&!authoritative.has(model.id)){
        models.set(model.id,next);
        if(providerId===owner)authoritative.add(model.id);
      }else if(!authoritative.has(model.id)||providerId===owner){
        // Two third-party records can disagree. Never silently pick a limit
        // by the alphabetical order in which providers were loaded.
        const conflict=['maxContextTokens','maxInputTokens'].some(key=>previous[key]&&next[key]&&previous[key]!==next[key]);
        if(conflict||previous.capacityConflict){
          previous.maxContextTokens=0;delete previous.maxInputTokens;previous.capacityConflict=true;
        }else for(const key of ['maxContextTokens','maxInputTokens'])if(!previous[key]&&next[key])previous[key]=next[key];
        if(previous.maxOutputTokens&&next.maxOutputTokens&&previous.maxOutputTokens!==next.maxOutputTokens)delete previous.maxOutputTokens;
        if(previous.capabilities.includes('tool_use')!==next.capabilities.includes('tool_use'))previous.toolsUnknown=true;
        previous.capabilities=previous.capabilities.filter(cap=>next.capabilities.includes(cap));
      }
    }
  }
  if(!models.size)throw new Error('模型能力目录为空');
  return models;
}
const compact=name=>name.toLowerCase().replace(/[\s_()\[\]{}（）【】\-]+/g,'').replace(/(?<!\d)\.|\.(?!\d)/g,'');
function matchPublicModel(models,name,compactIndex,minLength=0){
  if(models.has(name))return {model:models.get(name),matchedModel:name};
  if(NON_CHAT_RE.test(name))return {};
  const query=compact(name),matches=[];
  const starts=new Set([0]),ends=new Map([[query.length,'']]);
  for(const delimiter of name.matchAll(/[\s/\\:：|@【】\[\]（）()_-]+/g)){
    ends.set(compact(name.slice(0,delimiter.index)).length,name.slice(delimiter.index));
    starts.add(compact(name.slice(0,delimiter.index+delimiter[0].length)).length);
  }
  for(const [id,model] of models){
    const normalized=compactIndex?compactIndex.get(id):compact(id),at=query.indexOf(normalized);
    const tail=ends.get(at+normalized.length);
    if(normalized.length>minLength&&starts.has(at)&&tail!==undefined&&channelLabel(tail,id))matches.push({id,model,length:normalized.length});
  }
  if(matches.length){
    const length=Math.max(...matches.map(match=>match.length)),best=matches.filter(match=>match.length===length);
    if(best.length===1)return {model:best[0].model,matchedModel:best[0].id};
    return {needsChoice:true,candidates:best.map(match=>match.id)};
  }
  if(minLength)return {};
  const family=query.match(/(?:gemini|gpt|claude|deepseek)\d+(?:\.\d+)?/);
  const candidates=family?[...models.keys()].filter(id=>(compactIndex?compactIndex.get(id):compact(id)).startsWith(family[0])):[];
  return candidates.length>1?{needsChoice:true,candidates}:{};
}
async function loadPublicCatalog(fetchImpl){
  if(publicCache&&Date.now()<expiresAt)return publicCache;
  if(inFlight)return inFlight;
  const generation=cacheGeneration;
  const task=(async()=>{
    for(const url of metadataUrls){
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(new Error('CATALOG_TIMEOUT')),FETCH_TIMEOUT_MS);
      timer.unref?.();
      try{
        const response=await fetchImpl(url,{signal:controller.signal});
        if(!response.ok)throw new Error('模型能力目录请求失败');
        const models=readPublicCatalog(await response.json());
        const compactIndex=new Map([...models.keys()].map(id=>[id,compact(id)]));
        const fresh={models,compactIndex};
        if(generation===cacheGeneration){publicCache=fresh;expiresAt=Date.now()+SUCCESS_TTL_MS;}
        return fresh;
      }catch{
        // The second public endpoint is the recovery path; model listing stays usable.
      }finally{
        clearTimeout(timer);
      }
    }
    const previous=generation===cacheGeneration&&publicCache?.models?.size?publicCache:null;
    const fallback={models:previous?previous.models:new Map(),compactIndex:previous?previous.compactIndex:new Map(),warning:'暂时无法读取公开模型能力目录，未识别的型号可手动调整参数'};
    if(generation===cacheGeneration){publicCache=fallback;expiresAt=Date.now()+FAILURE_TTL_MS;}
    return fallback;
  })();
  inFlight=task;
  try{return await task;}finally{if(inFlight===task)inFlight=null;}
}
function warmPublicCatalog(fetchImpl=globalThis.fetch){
  if(typeof fetchImpl!=='function')return Promise.resolve(publicCache||{models:new Map(),compactIndex:new Map()});
  const task=loadPublicCatalog(fetchImpl);
  task.catch(()=>{});
  return task;
}
function resetCache(){
  cacheGeneration++;publicCache=null;expiresAt=0;inFlight=null;
}
async function catalogInfo(name,{baseUrl='',fetchImpl=globalThis.fetch,waitForRemote=false}={}){
  const relay=baseUrl.replace(/\/+$/,'')===BASE_URL&&Object.hasOwn(CHAT_PRESETS,name)?CHAT_PRESETS[name]:null;
  const local=matchBuiltinModel(name);
  const cacheWarm=Boolean(publicCache&&Date.now()<expiresAt);
  let info=local&&{known:true,...local.entry,source:'local-catalog',matchedModel:local.matchedModel};
  // Exact built-in specifications are authoritative. A family rule or an
  // alias can have truncated a real variant mistaken for a channel label.
  if(!Object.hasOwn(catalog,name)){
    let result=publicCache;
    if(!cacheWarm&&waitForRemote)result=await loadPublicCatalog(fetchImpl);
    const alias=local&&local.matchedModel!==name;
    const {model,...match}=result?.models?.size&&(!local||alias||result.models.has(name))
      ?matchPublicModel(result.models,name,result.compactIndex,local?compact(local.matchedModel).length:0):{};
    if(!local||model||match.needsChoice){
      info={...(model?structuredClone(model):{known:false,capabilities:['text'],maxContextTokens:0,source:'unknown'}),...match};
      if(waitForRemote&&result?.warning)info.warning=result.warning;
    }
    if(!cacheWarm&&!waitForRemote&&(!local||model||match.needsChoice||alias&&inFlight)){
      warmPublicCatalog(fetchImpl);
      info.catalogPending=true;
    }
  }
  if(relay){
    if(info.maxContextTokens||info.maxInputTokens)info.contextSource=info.source;
    info={...info,known:true,capabilities:[...relay],source:'verified-relay'};
    delete info.toolsUnknown;
  }
  return info;
}
async function metadata(name,options={}){
  const {entry,maxContextTokens}=options;
  const base=entry?.base_model??entry?.canonical_slug??entry?.baseModelId;
  let info=await catalogInfo(name,options);
  if(!info.known&&!NON_CHAT_RE.test(name)&&typeof base==='string'&&base.length<=200&&base!==name){
    const underlying=await catalogInfo(base,options);
    if(underlying.known)info=underlying;
  }
  if(entry!==undefined||options.discovery!==undefined){
    if(!info.known&&NON_CHAT_RE.test(name))info.nonChat=true;
    return Discovery.combine(name,options,info);
  }
  return {...info,capacity:Discovery.capacity(maxContextTokens,info)};
}
async function resolveCapacity(model,{baseUrl='',fetchImpl=globalThis.fetch,waitForRemote=false}={}){
  const saved=Discovery.clean(model.discovery,model.model,baseUrl);
  if(model.maxContextTokens>0)return Discovery.capacity(model.maxContextTokens,saved||lookup(model.model));
  return (await metadata(model.model,{baseUrl,discovery:saved,fetchImpl,waitForRemote})).capacity;
}
module.exports={catalog,lookup,initialDiscovery,capacity,metadata,resolveCapacity,warmPublicCatalog,resetCache};
