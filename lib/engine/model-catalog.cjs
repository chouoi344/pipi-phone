// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const Discovery=require('./model-discovery.cjs');
const fs=require('node:fs');
const path=require('node:path');
const {BASE_URL,CHAT_PRESETS}=require('./builtin-source.cjs');
// Offline reference checked on 2026-12-13 against the first-party entries in
// models.dev/api.json and api-docs.deepseek.com/api/list-models/. Never rewrite
// the ID sent to a relay, even when the upstream API also accepts an old ID.
const recentModels={
  'deepseek-flash':{maxContextTokens:1048576,maxOutputTokens:393216,capabilities:['text','image','tool_use']},
  'deepseek-v4.1-flash':{maxContextTokens:1048576,maxOutputTokens:393216,capabilities:['text','image','tool_use']},
  'deepseek-v4-flash':{maxContextTokens:1048576,maxOutputTokens:393216,capabilities:['text','image','tool_use']},
  'deepseek-v4-pro':{maxContextTokens:1048576,maxOutputTokens:393216,capabilities:['text','tool_use']},
  'glm-5.4':{maxContextTokens:1000000,maxOutputTokens:131072,capabilities:['text','image','tool_use']},
  'glm-5.3':{maxContextTokens:1000000,maxOutputTokens:131072,capabilities:['text','tool_use']},
  'glm-5.3-flash':{maxContextTokens:1000000,maxOutputTokens:131072,capabilities:['text','image','tool_use']},
  'kimi-k3':{maxContextTokens:1048576,maxOutputTokens:1048576,capabilities:['text','image','tool_use']},
  'kimi-k3.1-pro':{maxContextTokens:1048576,maxOutputTokens:1048576,capabilities:['text','image','tool_use']},
  'minimax-m4':{maxContextTokens:1000000,maxOutputTokens:262144,capabilities:['text','image','tool_use']}
};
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
  ...recentModels
};
const {NON_CHAT_RE,nonChat}=require('../../public/chat-readiness.js');
const builtinRules=[
  [/^gemini-(?:2(?:\.[05])?|3(?:\.[0158])?|4)-(?:pro|flash(?:-lite)?|hydrogen|carbon|neon|helium)(?:-00\d|-thinking|-preview-\d{2}-\d{2})?$/,{maxContextTokens:1048576,capabilities:['text','image','audio','tool_use']}],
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
  [/^qwen(?:2\.5|3(?:\.\d+)?)?-omni(?:-(?:turbo|flash|plus|\d+(?:\.\d+)?b)(?:-[a-z0-9.]+)?)?$/,{maxContextTokens:131072,capabilities:['text','image','audio','tool_use']}],
  [/^qwen(?:2\.5|3)?-vl(?:-(?:max|plus|flash|turbo|\d+(?:\.\d+)?b)(?:-(?:instruct|thinking))?)?$/,{maxContextTokens:131072,capabilities:['text','image','tool_use']}],
  [/^qwen(?:-(?:max|plus|turbo|flash|coder(?:-(?:plus|turbo))?)|(?:2\.5|3)-(?:max|plus|flash|turbo|coder|math|\d+(?:\.\d+)?b)(?:-(?:instruct|thinking|a\d+b)(?:-(?:instruct|thinking))?)?)$/,{maxContextTokens:131072,capabilities:['text','tool_use']}],
  [/^glm-4-long$/,{maxContextTokens:1000000,capabilities:['text','tool_use']}],
  [/^glm-4(?:\.\d+)?(?:v|-v|-vision)(?:-(?:plus|flash|air|thinking))?$/,{maxContextTokens:128000,capabilities:['text','image','tool_use']}],
  [/^glm-4(?:\.\d+)?(?:-(?:plus|air|airx|flash|flashx|0520|alltools|thinking))?$/,{maxContextTokens:128000,capabilities:['text','tool_use']}],
  [/^(?:kimi-k2(?:-(?:instruct|thinking|turbo))?|moonshot-v1-128k)$/,{maxContextTokens:128000,capabilities:['text','tool_use']}],
  [/^grok-3(?:-(?:mini|fast|mini-fast|beta|mini-beta))?$/,{maxContextTokens:131072,capabilities:['text','tool_use']}],
  [/^grok-4(?:-(?:fast|heavy|reasoning|fast-reasoning|fast-non-reasoning))?$/,{maxContextTokens:256000,capabilities:['text','image','tool_use']}]
];
// Only strip evidenced routing/billing decorations. Scanning forward to the
// first family name or deleting an arbitrary suffix turns real variants into
// unrelated models. The original spelling stays on the request and discovery.
const routePrefix=/^(?:(?:google|openai|anthropic|deepseek|deepseek-ai|qwen|alibaba|aliyun|x-ai|xai|z-ai|zai|zhipu|zhipuai|moonshot|moonshotai(?:-cn)?|minimax(?:-cn)?|meta-llama|models|vertex|azure|river)\/|(?:as|vip|api|xxx|自营|渠道\d*)[\s/\\:：|@_-]+|[【\[(（](?:as|vip|官方|按次|自有|自营|渠道\d*|高速|稳定|低价|直连|中转)[】\])）]\s*)/;
const routeSuffix=/(?:[\s/\\:：|@_-]+(?:as|api|vip|free|premium|relay|大杯|按次|官方|渠道\d*|高速|稳定|低价|直连|中转)|[\s_-]*[【\[(（](?:as|vip|free|官方|按次|自有|自营|渠道\d*|高速|稳定|低价|直连|中转)[】\])）]|-20\d{2}-?(?:0[1-9]|1[0-2])-?(?:0[1-9]|[12]\d|3[01]))$/;
function normalizeLocalName(name){
  let s=String(name||'').trim().toLowerCase();
  if(NON_CHAT_RE.test(s))return '';
  let previous;
  do{
    previous=s;
    s=s.replace(routePrefix,'').replace(routeSuffix,'').trim();
  }while(previous!==s);
  s=s.replace(/[\s_]+/g,'-');
  // Established provider aliases only. Preserve all unrecognised version tokens.
  return s.replace(/^deepseek-v3-0324$/,'deepseek-v3').replace(/^(gpt-5-chat|qwen-plus)-latest$/,'$1');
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
const SUCCESS_TTL_MS=24*60*60*1000,FAILURE_TTL_MS=6*60*60*1000,FETCH_TIMEOUT_MS=8000;
let publicCache=null,expiresAt=0,inFlight=null,cacheGeneration=0,cacheFile,cacheDirectory,activeRequest;
const cacheOwners=new Set();
const owners=[
  [/^gemini/i,['google']],
  [/^(?:gpt-|chatgpt-|o\d)/i,['openai']],
  [/^claude/i,['anthropic']],
  [/^deepseek-/i,['deepseek']],
  [/^glm-/i,['zai','zhipuai']],
  [/^(?:kimi-|moonshot-)/i,['moonshotai','moonshotai-cn']],
  [/^minimax-/i,['minimax','minimax-cn']],
  [/^(?:qwen|qwq|qvq)/i,['qwen','alibaba','alibaba-cn','dashscope']]
];
const compact=name=>name.toLowerCase().replace(/[\s_()\[\]{}（）【】\-]+/g,'').replace(/(?<!\d)\.|\.(?!\d)/g,'');
function indexCatalog(rows){
  const models=new Map(),compactIndex=new Map(),authoritative=new Map();
  for(const {id,owner,info} of rows){
    models.set(id,info);
    if(owner)authoritative.set(id.toLowerCase(),id);
    const key=compact(id);
    if(!compactIndex.has(key))compactIndex.set(key,[]);
    compactIndex.get(key).push(id);
  }
  return {models,compactIndex,authoritative};
}
function readPublicCatalog(data){
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('模型能力目录格式无效');
  const rows=new Map();
  for(const [providerId,provider] of Object.entries(data)){
    for(const model of Object.values(provider?.models||{})){
      const id=model?.id;
      if(typeof id!=='string'||!id||id.length>200)continue;
      const key=id.toLowerCase(),prior=rows.get(key);
      const owner=owners.some(([family,providers])=>family.test(id)&&providers.includes(providerId.toLowerCase()));
      if(prior?.owner&&!owner)continue;
      const inputs=Array.isArray(model.modalities?.input)?model.modalities.input:[];
      const capabilities=['text',...['image','audio'].filter(kind=>inputs.includes(kind)),...(model.tool_call===true?['tool_use']:[])];
      const limits=Discovery.limits({maxContextTokens:model.limit?.context,maxInputTokens:model.limit?.input,maxOutputTokens:model.limit?.output});
      const next={known:true,capabilities,maxContextTokens:0,...limits,...(typeof model.tool_call!=='boolean'&&{toolsUnknown:true}),source:'public-catalog'};
      if(!prior||owner&&!prior.owner){
        rows.set(key,{id,owner,info:next});
        continue;
      }
      // Never mix a manufacturer's record with relay guesses, in either order.
      // Ties within a tier must not grant capabilities by taking a union.
      const previous=prior.info;
      const conflict=['maxContextTokens','maxInputTokens'].some(k=>previous[k]&&next[k]&&previous[k]!==next[k]);
      if(conflict||previous.capacityConflict||!owner&&prior.id!==id){
        const collision=previous.needsChoice||!owner&&prior.id!==id;
        prior.info={known:false,source:'unknown',capacityConflict:true,capabilities:['text'],maxContextTokens:0,...(collision&&{needsChoice:true})};
        continue;
      }
      for(const k of ['maxContextTokens','maxInputTokens'])if(!previous[k]&&next[k])previous[k]=next[k];
      if(previous.maxOutputTokens!==next.maxOutputTokens)delete previous.maxOutputTokens;
      previous.capabilities=previous.capabilities.filter(cap=>next.capabilities.includes(cap));
      if(!next.toolsUnknown)delete previous.toolsUnknown;
    }
  }
  if(!rows.size)throw new Error('模型能力目录为空');
  return indexCatalog(rows.values());
}
function matchPublicModel({models,compactIndex,authoritative},name){
  if(NON_CHAT_RE.test(name))return {};
  const normalized=normalizeLocalName(name);
  const direct=id=>({model:models.get(id),matchedModel:id});
  // DeepSeek's public model list calls V4.1 Flash "deepseek-flash".
  // V4 Flash has its own record and is never an alias here.
  const official=authoritative.get(name.toLowerCase())||authoritative.get(normalized)||
    (/^deepseek-v4\.1-flash(?:-1017)?$/.test(normalized)&&authoritative.get('deepseek-flash'));
  if(official)return direct(official);
  if(models.has(name))return direct(name);
  // A literal manufacturer ID is stronger than a fuzzy match. For example
  // the directory also contains relay-only "glm5.3" next to "glm-5.3".
  const query=compact(normalized);
  const matches=compactIndex.get(query)||[];
  if(matches.length>1)return {needsChoice:true,candidates:matches.slice(0,20)};
  if(matches.length===1)return direct(matches[0]);
  if(!/^(?:gemini|gpt|claude|deepseek)\d+(?:\.\d+)?$/.test(query))return {};
  const candidates=[...models.keys()].filter(id=>compact(id).startsWith(query)).slice(0,20);
  return candidates.length>1?{needsChoice:true,candidates}:{};
}
// Persist only the public fields produced above. No relay requests, model
// selections, private addresses, credentials or user data enter this file.
function directoryId(dir){
  try{
    const stat=fs.statSync(dir,{bigint:true});
    if(stat.isDirectory())return [stat.dev,stat.ino,stat.birthtimeNs].join(':');
  }catch{/* Persistence is optional. Never recreate a removed data directory. */}
}
function configureCache(dataDir){
  if(!dataDir)return;
  const file=path.resolve(dataDir,'model-catalog-v1.json'),directory=directoryId(dataDir);
  if(file===cacheFile&&directory===cacheDirectory)return;
  invalidateCache();
  cacheFile=file;
  cacheDirectory=directory;
  if(!directory)return;
  try{
    if(fs.statSync(file).size>16*1024*1024)return;
    const {savedAt,rows}=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!Number.isSafeInteger(savedAt)||savedAt>Date.now()||!Array.isArray(rows)||!rows.length)return;
    const checked=rows.map(({id,owner,info})=>{
      if(typeof id!=='string'||!id||id.length>200||!Array.isArray(info.capabilities))throw Error('catalog');
      const conflict=info.capacityConflict===true;
      return {id,owner:owner===true,info:conflict?
        {known:false,source:'unknown',capacityConflict:true,capabilities:['text'],maxContextTokens:0,...(info.needsChoice===true&&{needsChoice:true})}:
        {known:true,source:'public-catalog',maxContextTokens:0,...Discovery.limits(info),
         capabilities:['text',...['image','audio','tool_use'].filter(k=>info.capabilities.includes(k))],
         ...(info.toolsUnknown===true&&{toolsUnknown:true})}};
    });
    publicCache=indexCatalog(checked);
    expiresAt=savedAt+SUCCESS_TTL_MS;
  }catch{/* Missing or corrupt cache: use local references until a download succeeds. */}
}
// The public catalog is process-wide. Only the active server owns its disk
// target. Closing an older server must not abort a newer server's refresh.
function openCache(dataDir){
  const owner={dir:path.resolve(dataDir)};
  cacheOwners.add(owner);
  configureCache(owner.dir);
  return ()=>{
    if(!cacheOwners.delete(owner)||path.dirname(cacheFile)!==owner.dir)return;
    const previous=Array.from(cacheOwners).at(-1);
    if(previous)configureCache(previous.dir);
    else invalidateCache();
  };
}
function persistCatalog({models,authoritative}){
  if(!cacheDirectory||directoryId(path.dirname(cacheFile))!==cacheDirectory)return;
  const temp=cacheFile+'.'+process.pid+'.tmp';
  try{
    const rows=Array.from(models,([id,info])=>({id,info,owner:authoritative.has(id.toLowerCase())}));
    fs.writeFileSync(temp,JSON.stringify({savedAt:Date.now(),rows}),{mode:0o600});
    fs.renameSync(temp,cacheFile);
  }catch{
    try{fs.unlinkSync(temp);}catch{}
  }
}
async function publicDirectory(url,{signal}){
  const value=await require('../providers.cjs').request({baseUrl:url},'',{method:'GET',signal,anonymous:true,maxBytes:32*1024*1024});
  return {ok:true,json:async()=>value};
}
async function loadPublicCatalog(fetchImpl){
  if(publicCache&&Date.now()<expiresAt)return publicCache;
  if(inFlight)return inFlight;
  const generation=cacheGeneration;
  const task=(async()=>{
    for(const url of metadataUrls){
      if(generation!==cacheGeneration)break;
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(new Error('CATALOG_TIMEOUT')),FETCH_TIMEOUT_MS);
      timer.unref?.();
      activeRequest={controller,timer};
      try{
        const response=await fetchImpl(url,{signal:controller.signal});
        if(generation!==cacheGeneration)break;
        if(!response.ok)throw new Error('模型能力目录请求失败');
        const body=await response.json();
        if(generation!==cacheGeneration)break;
        checkAbort(controller.signal);
        const fresh=readPublicCatalog(body);
        publicCache=fresh;expiresAt=Date.now()+SUCCESS_TTL_MS;
        persistCatalog(fresh);
        return fresh;
      }catch{
        // The second public endpoint is the recovery path; model listing stays usable.
      }finally{
        clearTimeout(timer);
        if(activeRequest?.controller===controller)activeRequest=undefined;
      }
    }
    const previous=generation===cacheGeneration&&publicCache?.models?.size?publicCache:null;
    const fallback={...(previous||indexCatalog([])),warning:'暂时无法读取公开模型能力目录，未识别的型号可手动调整参数'};
    if(generation===cacheGeneration){publicCache=fallback;expiresAt=Date.now()+FAILURE_TTL_MS;}
    return fallback;
  })();
  inFlight=task;
  try{return await task;}finally{if(inFlight===task)inFlight=null;}
}
function warmPublicCatalog(fetchImpl=module.exports.publicDirectory){
  if(typeof fetchImpl!=='function')return Promise.resolve(publicCache||indexCatalog([]));
  const task=loadPublicCatalog(fetchImpl);
  task.catch(()=>{});
  return task;
}
function invalidateCache(){
  cacheGeneration++;publicCache=null;expiresAt=0;inFlight=null;cacheFile=cacheDirectory=undefined;
  const request=activeRequest;
  activeRequest=undefined;
  if(request){
    clearTimeout(request.timer);
    request.controller.abort();
  }
}
function resetCache(){
  cacheOwners.clear();
  invalidateCache();
}
async function catalogInfo(name,{baseUrl='',fetchImpl=module.exports.publicDirectory,waitForRemote=false}={}){
  const relay=baseUrl.replace(/\/+$/,'')===BASE_URL&&Object.hasOwn(CHAT_PRESETS,name)?CHAT_PRESETS[name]:null;
  const local=matchBuiltinModel(name);
  const cacheWarm=Boolean(publicCache&&Date.now()<expiresAt);
  let info=local&&{known:true,...local.entry,source:'local-catalog',matchedModel:local.matchedModel};
  // Keep exact offline defaults available immediately, then use fresh
  // manufacturer data for models whose specifications are still evolving.
  const recent=local&&Object.hasOwn(recentModels,local.matchedModel);
  if(recent||!Object.hasOwn(catalog,name)){
    let result=publicCache;
    if(!cacheWarm&&waitForRemote)result=await loadPublicCatalog(fetchImpl);
    const {model,...match}=result?.models?.size?matchPublicModel(result,name):{};
    const official=model&&result.authoritative.has(match.matchedModel.toLowerCase());
    // Relays disagreeing with each other say nothing about a model we know.
    if(local&&(match.needsChoice||model?.capacityConflict||recent&&model&&!official)){
      // An incomplete mirror should not remove verified features or erase an
      // official window on a relay disagreement. An unambiguous, tighter
      // published limit may still bound this particular alias conservatively.
      if(recent&&model?.maxContextTokens&&model.maxContextTokens<info.maxContextTokens)info.maxContextTokens=model.maxContextTokens;
    }else if(!local||model){
      info={...(model?structuredClone(model):{known:false,capabilities:['text'],maxContextTokens:0,source:'unknown'}),...match};
      // Another relay's missing tool support is not a statement by the maker.
      // Try tools on a normal chat; a provider that rejects them still falls back.
      if(local?.entry.capabilities.includes('tool_use')&&!official&&!info.capabilities.includes('tool_use'))info.toolsUnknown=true;
      if(waitForRemote&&result?.warning)info.warning=result.warning;
    }
    if(!cacheWarm&&!waitForRemote&&(recent||!local||model||match.needsChoice||inFlight)){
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
  const generation=cacheGeneration;
  const {entry,maxContextTokens}=options;
  if(nonChat(name,Discovery.clean(options.discovery,name,options.baseUrl),Discovery.declaresTextChat(entry))){
    const info={known:false,capabilities:[],maxContextTokens:0,source:'unknown',nonChat:true};
    return {...info,capacity:Discovery.capacity(maxContextTokens,info)};
  }
  const base=entry?.base_model??entry?.canonical_slug??entry?.baseModelId;
  let info=await catalogInfo(name,options);
  if(generation===cacheGeneration&&!info.known&&typeof base==='string'&&base.length<=200&&base!==name){
    const underlying=await catalogInfo(base,options);
    if(underlying.known)info=underlying;
  }
  if(entry!==undefined||options.discovery!==undefined){
    return Discovery.combine(name,options,info);
  }
  return {...info,capacity:Discovery.capacity(maxContextTokens,info)};
}
async function resolveCapacity(model,{baseUrl='',fetchImpl=module.exports.publicDirectory,waitForRemote=false}={}){
  const saved=Discovery.clean(model.discovery,model.model,baseUrl);
  if(model.maxContextTokens>0)return Discovery.capacity(model.maxContextTokens,saved||lookup(model.model));
  return (await metadata(model.model,{baseUrl,discovery:saved,fetchImpl,waitForRemote})).capacity;
}
module.exports={publicDirectory,catalog,lookup,initialDiscovery,capacity,metadata,resolveCapacity,warmPublicCatalog,resetCache,configureCache,openCache};
