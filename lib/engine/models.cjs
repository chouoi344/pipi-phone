// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {builtinSources,builtinModels}=require('./builtin-source.cjs');
const {lookup,capacity}=require('./model-catalog.cjs');
const Discovery=require('./model-discovery.cjs');
const Routes=require('../../public/model-protocols.js');
const Address=require('../local-provider-address-context.cjs');
const Chat=require('../../public/chat-readiness.js');
const Budget=require('./context-budget.cjs');
const purposes=['chat','compress','caption','stt','voiceUnderstanding','tts','image','embedding','decision','rerank'];
const kinds=['chat','stt','tts','image','embedding','decision','rerank'];
// Legacy backups allowed 100 providers, each spanning up to seven purposes.
// A built-in may have a second key for a runtime URL override.
const MAX_SOURCES=100*kinds.length,MAX_MODELS=1000,MAX_KEYS=MAX_SOURCES+builtinSources().length;
function checkModelCounts(ai){
  if(!Array.isArray(ai?.sources)||ai.sources.length>MAX_SOURCES||!Array.isArray(ai.models)||ai.models.length>MAX_MODELS)fail('模型配置格式无效');
}
const protocols={stt:Routes.sttProtocols,tts:Routes.ttsProtocols,decision:['auto','chat','system-one']};
const capabilities=['text','image','audio','tool_use'];
const fail=(message,status=400,code='VALIDATION')=>{throw Object.assign(new Error(message),{status,code});};
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const timeoutByKind={chat:120,stt:45,tts:20,image:120,embedding:20,decision:5,rerank:20};
const {ttsTemplate}=Routes;
function defaultTimeoutSeconds(model,source={}){
  if(!kinds.includes(model.kind))fail('模型类型无效');
  if(!(protocols[model.kind]||['auto']).includes(model.protocol??'auto'))fail('模型调用方式无效');
  if(model.kind==='stt'){
    const protocol=require('../provider-audio.cjs').speechProtocol({...model,sourceTemplate:source.template});
    if(protocol==='mimo-asr')return 20;
    if(protocol==='transcription')return 600; // Whisper delegates to the OpenAI SDK.
  }
  if(model.kind==='tts'){
    const template=ttsTemplate(model,source);
    if(template==='minimax')return 60; // AstrBot's active adapter uses 60 seconds.
    if(template==='breezeblue')return 45;
  }
  return timeoutByKind[model.kind];
}
function string(value,max,label,{empty=true}={}){
  if(typeof value!=='string'||value.length>max||!empty&&!value.trim())fail(label+'无效');
  return value;
}
function identifier(value){
  if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(value))fail('配置编号无效');
  return value;
}
function baseUrl(value){
  string(value,2048,'服务地址');
  if(!value)return '';
  let url;
  try{url=new URL(value);}catch{fail('服务地址无效');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||/[?#\\\s]/.test(value))fail('服务地址须为无凭据的 HTTP(S) 地址');
  return value.replace(/\/+$/,'');
}
function key(value){
  string(value,4096,'密钥');
  // Pasted keys often carry spaces, a line break or invisible characters at the ends; none belong to a real key.
  const clean=value.replace(/[\u200B-\u200D\u2060\uFEFF]/g,'').trim();
  if(/[\r\n]/.test(clean))fail('密钥格式无效');
  return clean;
}
// Older stored sources start at the same baseline until their first credential change.
const keyRevision=source=>source.keyRevision??'initial';
function checkKeyRevisions(sources,expected){
  const conflicts=sources.filter(source=>keyRevision(source)!==expected?.[source.id]);
  if(conflicts.length)throw Object.assign(new Error('服务商密钥已变更，请重新确认后再保存'),{
    status:409,code:'PROVIDER_KEY_CHANGED',keyRevisions:Object.fromEntries(conflicts.map(source=>[source.id,keyRevision(source)]))
  });
}
function retainKeyRevisions(previous,sources){
  const originals=new Map(previous.map(source=>[source.id,source]));
  for(const source of sources){
    const old=originals.get(source.id);
    if(!old||baseUrl(old.baseUrl)!==baseUrl(source.baseUrl)||(old.key||'')!==(source.key||'')||!isDeepStrictEqual(old.overrideKey,source.overrideKey))source.keyRevision=randomUUID();
    else if(old.keyRevision)source.keyRevision=old.keyRevision;
  }
}
function emptyAssign(){return {chat:'',chatFallbacks:[],compress:'',caption:'',stt:'',voiceUnderstanding:'',tts:'',image:'',embedding:'',decision:'',rerank:'',chatSelections:[]};}
// Legacy snapshots used kinds[] or omitted the purpose altogether. Only
// existing models need a separate channel, never every advertised capability.
const splitParent=new WeakMap();
function singleKind(source,models){
  if(kinds.includes(source.kind))return source.kind;
  const legacy=Array.isArray(source.kinds)?source.kinds.filter(kind=>kinds.includes(kind)):[];
  const used=models.find(m=>m?.sourceId===source.id&&kinds.includes(m.kind)&&(!legacy.length||legacy.includes(m.kind)));
  return used?.kind||legacy[0]||'chat';
}
function normalizeStoredModels(ai){
  if(Array.isArray(ai.models)){
    for(let i=0;i<ai.models.length;i++){
      const model=ai.models[i];
      if(model?.kind==='image')model.imageProtocol??='auto';
      if(model?.kind===undefined||model.capabilities===undefined)ai.models[i]=Chat.withDefaults(model);
    }
  }
  if(object(ai.assign)&&ai.assign.chatFallbacks===undefined)ai.assign.chatFallbacks=[];
  if(!Array.isArray(ai.sources))return;
  const models=Array.isArray(ai.models)?ai.models:[],invalid=new Set();
  const groups=new Map();
  for(const model of models){
    if(!model)continue;
    if(!groups.has(model.sourceId))groups.set(model.sourceId,[]);
    groups.get(model.sourceId).push(model);
  }
  for(const source of ai.sources.slice()){
    if(!object(source))continue;
    source.protocol??='openai-compatible';
    delete source.noKeyReady;
    if(source.builtin)continue;
    const legacy=Array.isArray(source.kinds)?source.kinds:null;
    const declared=kinds.includes(source.kind);
    const linked=groups.get(source.id)||[];
    source.kind=singleKind(source,linked);
    delete source.kinds;
    const copies=new Map();
    for(const model of linked){
      if(model.sourceId!==source.id||model.kind===source.kind||!kinds.includes(model.kind))continue;
      let copy=copies.get(model.kind);
      if(!copy){
        // Only declared legacy uses may inherit credentials, including on restore.
        // Quarantine mismatches without copying keys or local access approvals.
        if(declared||legacy?.length&&!legacy.includes(model.kind)){
          const {name,baseUrl,protocol,template}=source;
          copy={id:randomUUID(),kind:model.kind,name,baseUrl,protocol,template,builtin:false,key:''};
        }else{
          copy={...source,id:randomUUID(),kind:model.kind};
          splitParent.set(copy,source.id);
        }
        copies.set(model.kind,copy);
        ai.sources.push(copy);
      }
      model.sourceId=copy.id;
      if(!splitParent.has(copy)){model.enabled=false;invalid.add(model.id);}
    }
  }
  // Keep mislabeled old entries editable but never offer them to the
  // persona picker, a primary selection or a retry. No automatic promotion.
  const byId=new Map(ai.sources.map(source=>[source?.id,source])),otherKinds=new Set();
  for(const model of models){
    if(!model)continue;
    if(model.kind!=='chat'){otherKinds.add(model.id);continue;}
    if(Chat.nonChat(model.model,model.discovery)||!Chat.supportsKind(byId.get(model.sourceId),'chat')){
      model.enabled=false;
      invalid.add(model.id);
    }
  }
  if(!object(ai.assign))return invalid;
  if(invalid.size)ai.assign=pruneReferences(ai.assign,invalid);
  if(otherKinds.has(ai.assign.chat))ai.assign.chat='';
  for(const slot of ['chatSelections','chatFallbacks']){
    const list=ai.assign[slot];
    if(Array.isArray(list)&&list.some(id=>otherKinds.has(id)))ai.assign[slot]=list.filter(id=>!otherKinds.has(id));
  }
  return invalid;
}
function migrate(s){
  const existing=s.settings.ai;
  const builtins=builtinSources(existing?.sources,{runtime:false}).map(source=>{
    const old=existing?.sources.find(x=>x.id===source.id);
    return {...old,...source,baseUrl:baseUrl(source.baseUrl),key:old?.key||''};
  });
  if(existing){
    const invalid=normalizeStoredModels(existing);
    if(invalid?.size)clearRemovedModelReferences(s,invalid);
    if(existing.imageTimeoutDefault===undefined){
      // Older releases stored the 45-second default as an explicit value.
      for(const model of existing.models)if(model.kind==='image'&&model.timeoutSeconds===45)model.timeoutSeconds=null;
      existing.imageTimeoutDefault=timeoutByKind.image;
    }
    existing.sources=[builtins[0],...existing.sources.filter(x=>!builtins.some(b=>b.id===x.id)),...builtins.slice(1)];
    existing.assign.chatSelections??=existing.assign.chat?[existing.assign.chat]:[];
    existing.assign.voiceUnderstanding??='';
    return existing;
  }
  const ai={sources:builtins,models:[],assign:emptyAssign(),imageTimeoutDefault:timeoutByKind.image},preset=s.settings.preset||{};
  const legacy=Object.entries(s.settings.providers||{});
  for(const [cap,p]of legacy){
    const url=p.mode==='preset'?preset.baseUrl||'':p.baseUrl||'';
    const model=p.mode==='preset'?p.model||preset.model||'':p.model||'';
    if(!url&&!p.key&&!model)continue;
    const kind=cap==='vision'?'chat':cap;
    let source=ai.sources.find(x=>!x.builtin&&x.kind===kind&&x.baseUrl===url&&x.key===(p.key||''));
    if(!source){
      source={id:'legacy-'+cap,kind,name:p.mode==='preset'?preset.label||'原模型服务商':'原'+({chat:'聊天',vision:'识图',tts:'朗读',stt:'转写'}[cap]||cap)+'服务',baseUrl:url,key:p.key||'',builtin:false};
      ai.sources.push(source);
    }
    if(!model)continue;
    const hints=lookup(model,url);
    const maxContextTokens=Number.isSafeInteger(p.maxContextTokens)&&p.maxContextTokens>0&&p.maxContextTokens<=100000000?p.maxContextTokens:0;
    const entry={id:'legacy-'+cap,sourceId:source.id,model,kind,capabilities:kind==='chat'?[...new Set([...hints.capabilities,...(cap==='vision'?['image']:[])])]:[],maxContextTokens,temperature:null,maxTokens:cap==='chat'?1500:null,timeoutSeconds:kind==='image'?null:45,extraBody:{},voice:p.voice||'alloy'};
    if(cap==='chat'){
      const fallback=require('./model-catalog.cjs').initialDiscovery(model,url);
      entry.capabilities=fallback.capabilities;
      entry.discovery=fallback.discovery;
    }
    ai.models.push(entry);
    ai.assign[cap==='vision'?'caption':cap]=entry.id;
  }
  ai.assign.chatSelections=ai.assign.chat?[ai.assign.chat]:[];
  const invalid=normalizeStoredModels(ai);
  s.settings.ai=ai;
  if(invalid?.size)clearRemovedModelReferences(s,invalid);
  return ai;
}
const destination=url=>createHash('sha256').update(url).digest('hex');
function effectiveSources(ai){
  const list=Array.isArray(ai?.sources)?ai.sources:[];
  const builtins=builtinSources(list);
  return list.map(source=>{
    const active=builtins.find(item=>item.id===source.id);
    if(!active){
      const {noKeyReady,...stored}=source;
      return Address.noKeyReady(source)?{...stored,noKeyReady:true}:stored;
    }
    const {overrideKey,...stored}=source;
    const url=baseUrl(active.baseUrl);
    if(url===stored.baseUrl)return stored;
    // Keep each credential bound to the address it was entered for.
    return {...stored,baseUrl:url,key:overrideKey?.destination===destination(url)?overrideKey.key:''};
  });
}
function sanitize(ai,{runtime=true}={}){
  const out=structuredClone(ai);
  normalizeStoredModels(out);
  out.assign.chatSelections??=out.assign.chat?[out.assign.chat]:[];
  out.assign.voiceUnderstanding??='';
  delete out.assign.background;
  for(const model of out.models)if(model.enabled===undefined)model.enabled=true;
  out.sources=(runtime?effectiveSources(out):out.sources).map(source=>{
    const {key:secret,overrideKey,noKeyReady,...rest}=source;
    return {...rest,keyRevision:keyRevision(source),keySet:Chat.validKey(secret),...(runtime&&noKeyReady?{noKeyReady:true}:{})};
  });
  return out;
}
function backupKeys(ai){
  const active=new Map(effectiveSources(ai).map(source=>[source.id,source]));
  const entries=[];
  for(const source of ai.sources){
    const sourceId=source.id,url=baseUrl(source.baseUrl),runtime=active.get(sourceId),runtimeUrl=baseUrl(runtime.baseUrl);
    if(url&&source.key)entries.push({sourceId,baseUrl:url,key:source.key});
    if(runtimeUrl&&runtimeUrl!==url&&runtime.key)entries.push({sourceId,baseUrl:runtimeUrl,key:runtime.key});
  }
  return entries;
}
function restoreBackupKeys(ai,input){
  let restoredModelKeys=0,skippedModelKeys=0;
  if(input===undefined)input=[];
  if(!Array.isArray(input)||input.length>MAX_KEYS)fail('模型密钥备份格式无效');
  const seen=new Set();
  const entries=input.map(entry=>{
    if(!object(entry))fail('模型密钥备份格式无效');
    const sourceId=identifier(entry.sourceId),url=baseUrl(entry.baseUrl),secret=key(entry.key);
    const pair=sourceId+'\n'+url;
    if(!url||!secret||seen.has(pair))fail('模型密钥备份格式无效或有重复记录');
    seen.add(pair);
    return {sourceId,url,secret};
  });
  const sources=new Map(ai.sources.map(source=>[source.id,source]));
  const active=new Map(effectiveSources(ai).map(source=>[source.id,source]));
  for(const {sourceId,url,secret} of entries){
    const source=sources.get(sourceId);
    if(source&&baseUrl(source.baseUrl)===url){
      source.key=secret;
      // This relationship is server-only, limited to the current restore.
      // Never match unrelated channels merely because the address is shared.
      for(const copy of ai.sources)if(splitParent.get(copy)===sourceId&&baseUrl(copy.baseUrl)===url)copy.key=secret;
    }
    else if(source?.builtin&&active.get(sourceId).baseUrl===url)source.overrideKey={destination:destination(url),key:secret};
    else {skippedModelKeys++;continue;}
    restoredModelKeys++;
  }
  // An imported snapshot must never revalidate a draft from before the restore.
  for(const source of ai.sources){splitParent.delete(source);source.keyRevision=randomUUID();}
  return {restoredModelKeys,skippedModelKeys};
}
function optionalNumber(value,min,max,label,{integer=false}={}){
  if(value===undefined||value===null||value==='')return null;
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||integer&&!Number.isSafeInteger(value))fail(label+'超出允许范围');
  return value;
}
function save(s,input,{autoAssignTo=()=>true,checkSubmittedKeys=false,removed,restoring=false}={}){
  checkModelCounts(input);
  if(!object(input)||!object(input.assign))fail('模型配置格式无效');
  const previous=restoring?{sources:s.settings.ai?.sources||[]}:s.settings.ai||{sources:[]},builtins=builtinSources(previous.sources,{runtime:false});
  const previousModels=new Map((previous.models||[]).map(model=>[model.id,model]));
  const activeBuiltins=builtinSources(previous.sources),sourceIds=new Set(),modelIds=new Set();
  if(!input.sources.some(x=>x?.id==='pipi'))fail('内置服务商不能删除');
  const sources=input.sources.map(raw=>{
    if(!object(raw))fail('服务商格式无效');
    const id=identifier(raw.id);
    if(sourceIds.has(id))fail('服务商编号重复');
    sourceIds.add(id);
    const old=previous.sources.find(x=>x.id===id),builtin=builtins.find(x=>x.id===id),isBuiltin=Boolean(builtin);
    const url=isBuiltin?baseUrl(builtin.baseUrl):baseUrl(raw.baseUrl);
    const activeUrl=isBuiltin?baseUrl(activeBuiltins.find(source=>source.id===id).baseUrl):url;
    if(isBuiltin&&(raw.builtin!==true||raw.baseUrl!==activeUrl||raw.name!==builtin.name)||!isBuiltin&&raw.builtin)fail('内置服务商不能修改');
    let secret=old&&baseUrl(old.baseUrl)===url?old.key||'':'',overrideKey=isBuiltin?old?.overrideKey:undefined;
    if(raw.clearKey!==undefined&&typeof raw.clearKey!=='boolean')fail('清除密钥选项无效');
    const supplied=raw.key===undefined?'':key(raw.key);
    if(checkSubmittedKeys&&old&&(supplied||raw.clearKey||url!==baseUrl(old.baseUrl)))checkKeyRevisions([old],{[id]:raw.keyRevision});
    if(activeUrl===url){
      if(raw.clearKey||supplied)secret=supplied;
    }else{
      const target=destination(activeUrl);
      if(supplied)overrideKey={destination:target,key:supplied};
      else if(raw.clearKey&&overrideKey?.destination===target)overrideKey=undefined;
    }
    const template=string(raw.template??(restoring?'':old?.template)??'',100,'服务商类型');
    const protocol=isBuiltin?builtin.protocol:raw.protocol??(!restoring&&old?.protocol||'openai-compatible');
    if(!Routes.protocols.includes(protocol))fail('渠道协议无效');
    if(raw.allowNoKey!==undefined&&typeof raw.allowNoKey!=='boolean')fail('免密钥选项无效');
    const allowNoKey=!isBuiltin&&(raw.allowNoKey??(!restoring&&old?.allowNoKey===true));
    const trustedHere=old&&!old.localAccessPending&&baseUrl(old.baseUrl)===url&&(!allowNoKey||old.allowNoKey===true);
    const localAccessPending=!isBuiltin&&(restoring?!trustedHere:
      old?.localAccessPending===true&&!(Address.isLocalMode()&&raw.confirmLocalAccess===true));
    const kind=isBuiltin?undefined:(!restoring&&old?.kind)||singleKind(raw,input.models);
    if(!isBuiltin&&raw.kind!==undefined&&raw.kind!==kind)fail('渠道分类无效或已变更');
    const saved={id,name:isBuiltin?builtin.name:string(raw.name,100,'服务商名称',{empty:false}),baseUrl:url,key:secret,builtin:isBuiltin,protocol,...(allowNoKey?{allowNoKey:true}:{}),
      ...(localAccessPending?{localAccessPending:true}:{}),
      ...(!restoring&&!raw.clearKey&&!supplied&&old?.chatKeyUnverified?{chatKeyUnverified:true}:{}),
      ...(!restoring&&!raw.clearKey&&!supplied&&old?.unlistedChatModels?{unlistedChatModels:old.unlistedChatModels}:{}),
      ...(overrideKey?{overrideKey}:{}),...(template?{template}:{}),...(isBuiltin?{kinds:builtin.kinds}:{kind})};
    if(restoring&&splitParent.has(raw))splitParent.set(saved,splitParent.get(raw));
    return saved;
  }).sort((a,b)=>Number(b.builtin)-Number(a.builtin));
  if(checkSubmittedKeys&&previous.sources.some(source=>!source.builtin&&source.key&&!sourceIds.has(source.id)))fail('服务商列表已变更，请刷新后在服务商菜单删除',409,'PROVIDER_CONFIG_CHANGED');
  for(const builtin of builtins)if(!sourceIds.has(builtin.id)){
    const old=previous.sources.find(x=>x.id===builtin.id);
    sources.push({...old,...builtin,baseUrl:baseUrl(builtin.baseUrl),key:old?.key||''});sourceIds.add(builtin.id);
  }
  if(sources.length>MAX_SOURCES)fail('模型配置格式无效');
  const bySourceId=new Map(sources.map(source=>[source.id,source]));
  const endpoints=new Map(effectiveSources({sources}).map(source=>[source.id,source.baseUrl]));
  const models=input.models.map(raw=>{
    if(!object(raw))fail('模型格式无效');
    const id=identifier(raw.id),sourceId=identifier(raw.sourceId);
    if(modelIds.has(id))fail('模型编号重复');
    modelIds.add(id);
    if(!sourceIds.has(sourceId)||!kinds.includes(raw.kind)||raw.type!==undefined&&raw.type!==raw.kind)fail('模型来源或类型无效');
    const model=string(raw.model,200,'模型名称',{empty:false});
    if(raw.enabled!==undefined&&typeof raw.enabled!=='boolean')fail('模型启用状态无效');
    const enabled=raw.enabled??previousModels.get(id)?.enabled??true;
    if(!Array.isArray(raw.capabilities)||raw.capabilities.some(x=>!capabilities.includes(x)))fail('模型能力无效');
    const caps=raw.kind==='chat'?[...new Set(raw.capabilities)]:[];
    if(raw.kind==='chat'&&!caps.includes('text'))fail('聊天模型需要文本能力');
    const maxContextTokens=optionalNumber(raw.maxContextTokens??0,0,100000000,'对话容量',{integer:true});
    const temperature=optionalNumber(raw.temperature,0,2,'温度'),maxTokens=optionalNumber(raw.maxTokens,1,10000000,'最大回复长度',{integer:true});
    let extraBody=raw.extraBody??{};
    if(typeof extraBody==='string'){try{extraBody=JSON.parse(string(extraBody,32768,'额外参数'));}catch{fail('额外参数须为 JSON 对象');}}
    if(!object(extraBody)||JSON.stringify(extraBody).length>32768)fail('额外参数须为 JSON 对象');
    const prior=!restoring&&previousModels.get(id);
    const protocol=raw.protocol??(prior&&prior.kind===raw.kind?prior.protocol:null)??'auto';
    const source=bySourceId.get(sourceId);
    if(raw.kind==='tts'&&ttsTemplate({protocol,model},source)==='custom-http'){
      try{Routes.audioPath({kind:'tts',voiceProtocol:'custom-http',extraBody});}catch(error){fail(error.message);}
    }
    if(!source.builtin&&source.kind!==raw.kind)fail('模型与当前渠道分类不匹配');
    const dimensions=raw.kind==='embedding'?optionalNumber(raw.dimensions===undefined?prior?.dimensions:raw.dimensions,1,10000000,'向量维度',{integer:true}):null;
    const imageProtocol=raw.imageProtocol??(prior?.imageProtocol||'auto');
    const editFormat=raw.editFormat??(prior?.editFormat||'multipart');
    if(raw.kind==='image'&&(!Routes.imageProtocols.includes(imageProtocol)||!['multipart','single','json'].includes(editFormat)))fail('生图协议或参考图格式无效');
    const savedTimeout=raw.timeoutSeconds===undefined?previousModels.get(id)?.timeoutSeconds:raw.timeoutSeconds;
    const defaultTimeout=defaultTimeoutSeconds({kind:raw.kind,model,protocol},source);
    // Keep an empty image timeout tied to the default across future upgrades.
    const timeoutSeconds=optionalNumber(savedTimeout,1,600,'超时')??(raw.kind==='image'?null:defaultTimeout);
    let discovery=raw.kind==='chat'&&Discovery.clean(raw.discovery,model,endpoints.get(sourceId),caps);
    // Editing a provider URL can save the card without opening its model editor.
    // Never turn stale capabilities for the old address into manual selections.
    const previousModel=previousModels.get(id);
    if(raw.kind==='chat'&&raw.discovery&&(!discovery||previousModel&&previousModel.sourceId!==sourceId)){
      const fresh=require('./model-catalog.cjs').initialDiscovery(model,endpoints.get(sourceId));
      discovery=fresh.discovery;
      caps.splice(0,caps.length,...fresh.capabilities);
    }
    if(raw.kind==='chat'){
      const quarantined=!enabled&&Chat.nonChat(model,discovery)&&(restoring||prior?.kind==='chat'&&prior.model===model);
      if(!quarantined&&!Chat.isChatModel({kind:raw.kind,model,discovery},source))fail('该型号不能用于对话，请检查模型名称和渠道分类');
    }
    return {id,sourceId,model,kind:raw.kind,enabled,protocol,...(dimensions&&{dimensions}),...(raw.kind==='image'?{imageProtocol,...(editFormat!=='multipart'&&{editFormat})}:{}),capabilities:caps,...(discovery&&{discovery}),maxContextTokens,temperature,maxTokens,timeoutSeconds,extraBody:structuredClone(extraBody),voice:string(raw.voice??(prior?.kind===raw.kind?prior.voice:null)??'',200,'声音').trim()};
  });
  const assign=emptyAssign();
  function reference(value,purpose){
    if(value===undefined||value==='')return '';
    identifier(value);
    const model=models.find(x=>x.id===value),kind=['compress','caption'].includes(purpose)?'chat':purpose==='voiceUnderstanding'?'stt':purpose;
    // Disabling vision retires this existing assignment only. A newly assigned
    // model must still pass the same validation as before.
    if(purpose==='caption'&&value===previous.assign?.caption&&previousModels.get(value)?.capabilities?.includes('image')&&model?.kind==='chat'&&!model.capabilities.includes('image'))return '';
    if(!model||model.kind!==kind||kind==='chat'&&!Chat.isChatModel(model,bySourceId.get(model.sourceId))||
       purpose==='caption'&&!model.capabilities.includes('image'))fail('用途指定的模型不存在或能力不符');
    return value;
  }
  for(const purpose of purposes)assign[purpose]=reference(input.assign[purpose]??previous.assign?.[purpose],purpose);
  // A preview backup can retain this retired ID without making it an active assignment.
  const legacyBackground=Object.hasOwn(input.assign,'background')?input.assign.background:previous.assign?.background;
  if(typeof legacyBackground==='string')assign.background=legacyBackground;
  // Repository cards and old clients omit these flags. Only a restore may
  // replace the current user's explicit choices with a different snapshot.
  const explicit=Object.fromEntries(['stt','voiceUnderstanding','compress']
    .filter(p=>input.explicitPurposes?.[p]===true||!restoring&&previous.explicitPurposes?.[p]===true)
    .map(p=>[p,true]));
  if(explicit.compress)delete assign.background;
  const audio=require('../provider-audio.cjs'),purposeFor=model=>model.kind==='stt'?audio.defaultPurpose(model):model.kind;
  const readyIds=ai=>new Set(effectiveSources(ai).filter(source=>source.baseUrl&&(source.key||source.noKeyReady)).map(source=>source.id));
  const readySources=readyIds({sources}),previousReadySources=readyIds(previous);
  // A station key alone verifies no purpose. configureStation assigns exact
  // directory matches above the generic fallback, just like manual choices.
  for(const source of builtins)readySources.delete(source.id);
  for(const model of models){
    const purpose=purposeFor(model);
    if(explicit[purpose]||!model.enabled||!['stt','voiceUnderstanding','tts','image','embedding','rerank'].includes(purpose)||assign[purpose]||!readySources.has(model.sourceId)||!autoAssignTo(model))continue;
    const before=previousModels.get(model.id);
    if(before&&previousReadySources.has(before.sourceId)&&purposeFor(before)===purpose)continue;
    assign[purpose]=model.id;
  }
  const explicitSelections=input.assign.chatSelections!==undefined;
  let selections=input.assign.chatSelections??previous.assign?.chatSelections??(assign.chat?[assign.chat]:[]);
  if(!Array.isArray(selections)||selections.length>4)fail('聊天模型最多选择4个');
  selections=selections.map(x=>reference(x,'chat'));
  if(selections.some(x=>!x)||new Set(selections).size!==selections.length)fail('聊天模型不能重复或留空');
  if(assign.chat&&!selections.includes(assign.chat)){
    if(explicitSelections&&selections.length>0)fail('主聊天模型必须在已选择模型中');
    selections=[assign.chat,...selections.filter(x=>x!==previous.assign?.chat)].slice(0,4);
  }
  assign.chatSelections=selections;
  if(!Array.isArray(input.assign.chatFallbacks)||input.assign.chatFallbacks.length>20)fail('备用模型列表无效');
  assign.chatFallbacks=input.assign.chatFallbacks.map(x=>reference(x,'chat'));
  if(assign.chatFallbacks.some(x=>!x)||new Set(assign.chatFallbacks).size!==assign.chatFallbacks.length)fail('备用模型不能重复或留空');
  const next={sources,models,assign,imageTimeoutDefault:timeoutByKind.image,...(Object.keys(explicit).length?{explicitPurposes:explicit}:{})};
  retainKeyRevisions(previous.sources,sources);
  s.settings.ai=next;
  clearRemovedModelReferences(s,removed);
  return next;
}
function clearRemovedModelReferences(s,removed){
  const chatIds=new Set(s.settings.ai.models.filter(model=>isPersonaChatModel(model,s.settings.ai,{allowDisabled:true})).map(model=>model.id));
  for(const list of [s.roles,s.rolePersonas]){
    if(!Array.isArray(list))continue;
    for(const entry of list){
      if(!entry?.modelId)continue;
      // Full saves preserve archival friend IDs. Only a card/source deletion
      // explicitly removes those IDs as well as active preset references.
      const personal=list===s.rolePersonas||entry.personaModel===true;
      if(removed?.has(entry.modelId)||personal&&!chatIds.has(entry.modelId)){
        entry.modelId='';delete entry.personaModel;
      }
    }
  }
  const memory=s.settings.modules?.memory;
  if(removed?.has(memory?.summaryModelId))memory.summaryModelId='';
}
function pruneReferences(assign,removed){
  return Object.fromEntries(Object.entries(assign).map(([purpose,value])=>[purpose,Array.isArray(value)?value.filter(id=>!removed.has(id)):removed.has(value)?'':value]));
}
// Older repository pages may include stale assign/expectedChat fields. Only
// the model configuration endpoint can manually change assignments.
function saveCard(s,{source,kind,updates,expectedExisting,expectedBaseUrl,expectedKeyRevision,expectedModels}){
  if(!object(source)||!kinds.includes(kind)||!Array.isArray(updates)||updates.length>MAX_MODELS||typeof expectedExisting!=='boolean')fail('服务商面板配置无效');
  const sourceId=identifier(source.id),ai=sanitize(s.settings.ai),sources=new Map(ai.sources.map(item=>[item.id,item])),models=new Map(ai.models.map(item=>[item.id,item]));
  const currentSource=sources.get(sourceId);
  if(expectedExisting!==Boolean(currentSource))fail('服务商已在其他页面变更，请刷新后再保存',409,'PROVIDER_CONFIG_CHANGED');
  if(currentSource&&['baseUrl','key','clearKey'].some(field=>Object.hasOwn(source,field))){
    if(expectedBaseUrl===undefined)fail('缺少原接口地址，请刷新后再保存',409,'PROVIDER_CONFIG_CHANGED');
    if(baseUrl(currentSource.baseUrl)!==baseUrl(expectedBaseUrl))fail('接口地址已在其他页面更改，请刷新后重新填写密钥',409,'PROVIDER_CONFIG_CHANGED');
    if(source.key||source.clearKey||(source.baseUrl!==undefined&&baseUrl(source.baseUrl)!==baseUrl(currentSource.baseUrl)))checkKeyRevisions([currentSource],{[sourceId]:expectedKeyRevision});
  }
  if(currentSource){
    if(!Chat.supportsKind(currentSource,kind))fail('模型与当前渠道分类不匹配');
    const fields=Object.fromEntries(Object.entries(source).filter(([field])=>['name','baseUrl','key','clearKey','protocol','allowNoKey','confirmLocalAccess'].includes(field)));
    sources.set(sourceId,{...currentSource,...fields});
  }else{
    if(!source.baseUrl||source.builtin)fail('请填写服务商接口地址');
    sources.set(sourceId,{...source,builtin:false,kind});
  }
  const currentModels=new Map(models),changes=new Map(),removed=new Set(),scoped=model=>model.sourceId===sourceId&&model.kind===kind;
  for(const entry of updates){
    if(!Array.isArray(entry)||entry.length!==2)fail('模型修改格式无效');
    const [id,model]=entry;
    identifier(id);
    if(changes.has(id))fail('模型编号重复');
    const current=currentModels.get(id);
    if(current&&!scoped(current)||model!==null&&(!object(model)||id!==model.id||!scoped(model)))fail('模型与当前服务商或分类不匹配');
    changes.set(id,model);
    if(model)models.set(id,model);
    else{models.delete(id);removed.add(id);}
  }
  if(expectedModels!==undefined){
    if(!Array.isArray(expectedModels)||expectedModels.length!==changes.size)fail('模型修改版本格式无效');
    const seen=new Set();
    for(const entry of expectedModels){
      if(!Array.isArray(entry)||entry.length!==2||!changes.has(entry[0])||seen.has(entry[0]))fail('模型修改版本格式无效');
      const [id,expected]=entry;
      seen.add(id);
      if(!isDeepStrictEqual(currentModels.get(id)??null,expected))fail('模型已在其他页面变更，请刷新后再保存',409,'PROVIDER_CONFIG_CHANGED');
    }
  }
  const nextModels=[...models.values()];
  for(const [id,model] of changes){
    if(model&&model.model!==currentModels.get(id)?.model&&nextModels.some(other=>other.id!==id&&scoped(other)&&other.model===model.model))fail('这个型号已经添加');
  }
  const selection=pruneReferences(ai.assign,removed);
  const cleared=new Set(Object.keys(ai.assign).filter(purpose=>removed.has(ai.assign[purpose])));
  return save(s,{sources:[...sources.values()],models:nextModels,assign:selection},{
    removed,autoAssignTo:model=>scoped(model)&&!cleared.has(model.kind==='stt'?require('../provider-audio.cjs').defaultPurpose(model):model.kind)
  });
}
function saveAssignments(s,assign){
  const selectable=['stt','voiceUnderstanding','tts','image','embedding','rerank'];
  if(!object(assign)||Object.keys(assign).some(purpose=>!['chat','background','caption','compress','chatFallbacks',...selectable].includes(purpose)))fail('用途配置格式无效');
  const ai=sanitize(s.settings.ai);
  for(const purpose of selectable)if(ai.models.find(model=>model.id===assign[purpose])?.enabled===false)fail('所选模型已停用，请启用或更换模型');
  for(const key of ['stt','voiceUnderstanding','compress']){
    if(!Object.hasOwn(assign,key))continue;
    if(typeof assign[key]!=='string')fail('用途配置格式无效');
    (ai.explicitPurposes??={})[key]=true;
    if(key==='compress'&&assign[key]&&!Chat.status({...ai,assign:{chat:assign[key]}}).ready)fail('请选择可用的文字聊天模型');
  }
  const {background:retired,...active}=assign;
  Object.assign(ai.assign,active);
  if(assign.chat&&!ai.assign.chatSelections.includes(assign.chat))ai.assign.chatSelections=[assign.chat,...ai.assign.chatSelections].slice(0,4);
  const result=save(s,ai,{autoAssignTo:()=>false});
  if(Object.hasOwn(assign,'compress')&&s.settings.modules?.memory)delete s.settings.modules.memory.summaryModelId;
  return result;
}
// A group-level success is not evidence that any particular model is available.
function stationAvailable(item){
  return item?.disabled!==true&&item?.enabled!==false&&item?.available!==false&&!/^(disabled|offline|unavailable|deprecated)$/i.test(item?.status);
}
function stationPurposes(source,entries=[]){
  const names=new Set(entries.filter(stationAvailable).map(directoryId));
  const group=builtinSources().find(item=>item.id===source.id);
  const presets=builtinModels([group]);
  const options={
    tts:['breeze-tts-2','speech-2.8-hd'],image:['gpt-image-2.5-sunburst','gpt-image-2','chatgpt-image-latest'],
    stt:['mimo-v2.5-asr'],voiceUnderstanding:['qwen3.8-omni-flash'],
    embedding:['Qwen/Qwen3-VL-Embedding-8B'],rerank:['Qwen/Qwen3-VL-Reranker-8B']
  };
  return Object.entries(options).flatMap(([purpose,candidates])=>{
    const kind=purpose==='voiceUnderstanding'?'stt':purpose;
    if(!group.kinds.includes(kind))return [];
    const model=[presets[purpose],...candidates].find(id=>id&&names.has(id))||'';
    return [{purpose,kind,model,status:model?'verified':'missing'}];
  });
}
function configureStation(s,keys,{unconfiguredGroups=[],expectedKeyRevisions,lists={},purposeResults=[]}={}){
  if(!object(keys))fail('请填写站点分组的 API Key');
  const input=sanitize(s.settings.ai),stations=input.sources.filter(source=>source.builtin);
  const updated=[];
  for(const [id,value] of Object.entries(keys)){
    const source=stations.find(item=>item.id===id);
    if(!source)fail('未知的站点分组');
    if(typeof value!=='string')fail('密钥格式无效');
    const secret=key(value);
    if(!secret)continue;
    source.key=secret;
    updated.push(source);
  }
  if(!updated.length){
    if(!stations.some(source=>source.keySet))fail('请至少填写一组 API Key');
    return s.settings.ai;
  }
  if(expectedKeyRevisions!==undefined)checkKeyRevisions(updated,expectedKeyRevisions);
  for(const source of updated){
    if(source.id==='pipi')continue;
    const rows=stationPurposes(source,lists[source.id]);
    for(const row of rows){
      const {purpose,kind,model:name}=row;
      const selected=input.assign[purpose];
      let model=input.models.find(item=>item.sourceId===source.id&&item.kind===kind&&item.model===name);
      if(selected||input.explicitPurposes?.[purpose]||model?.enabled===false){
        row.candidate=name;
        row.model=input.models.find(item=>item.id===selected)?.model||'';
        row.status='preserved';row.modelId=selected||'';
      }else if(name){
        if(!model){
          model={id:randomUUID(),sourceId:source.id,model:name,kind,capabilities:[],
            ...(kind==='tts'&&name==='speech-2.8-hd'&&{protocol:'minimax'})};
          input.models.push(model);
        }
        row.modelId=input.assign[purpose]=model.id;
      }
      purposeResults.push({sourceId:source.id,...row});
    }
    if(rows.some(row=>row.status==='missing'))unconfiguredGroups.push(source.id);
  }
  return save(s,input,{autoAssignTo:()=>false});
}
// Apply a verified list to the latest state inside the save transaction. A
// manual choice, even if paused or owned by a different source, always wins.
function selectStationChat(s,choices,{hadPrimary=false,unverified=false}={}){
  const ai=s.settings.ai,source=ai.sources.find(item=>item.id==='pipi');
  if(unverified){source.chatKeyUnverified=true;return '';}
  if(!choices?.length)return '';
  delete source.chatKeyUnverified;
  const existing=ai.models.filter(model=>model.sourceId==='pipi'&&model.kind==='chat');
  // Keep manual entries intact, but don't promise access when this key's list omits them.
  const names=new Set(choices.map(item=>item.model));
  const unlisted=existing.map(item=>item.model).filter(name=>!names.has(name));
  if(unlisted.length)source.unlistedChatModels=unlisted;
  else delete source.unlistedChatModels;
  if(hadPrimary||ai.assign.chat)return '';
  for(const choice of choices){
    if(!Chat.isChatModel({kind:'chat',...choice},source))continue;
    let model=existing.find(item=>item.model===choice.model);
    if(model&&(model.enabled===false||ai.assign.chatFallbacks.includes(model.id)))continue;
    if(!model){
      if(ai.models.length>=MAX_MODELS)continue;
      model={id:randomUUID(),sourceId:'pipi',model:choice.model,kind:'chat',capabilities:choice.capabilities,discovery:choice.discovery};
    }
    const input=sanitize(ai);
    if(!input.models.some(item=>item.id===model.id))input.models.push(model);
    input.assign.chat=model.id;
    input.assign.chatSelections=[model.id,...input.assign.chatSelections.filter(id=>id!==model.id)].slice(0,4);
    save(s,input,{autoAssignTo:()=>false});
    return model.id;
  }
  return '';
}
function removeSource(s,sourceId,{expectedKeyRevisions}={}){
  const id=identifier(sourceId),ai=s.settings.ai;
  const source=ai.sources.find(item=>item.id===id);
  if(!source)fail('找不到服务商',404,'NOT_FOUND');
  if(expectedKeyRevisions!==undefined)checkKeyRevisions([source],expectedKeyRevisions);
  const removed=new Set(ai.models.filter(model=>model.sourceId===id).map(model=>model.id));
  if(source.builtin){
    if(source.key||source.overrideKey)source.keyRevision=randomUUID();
    source.key='';
    delete source.overrideKey;
  }else ai.sources=ai.sources.filter(item=>item.id!==id);
  ai.models=ai.models.filter(model=>model.sourceId!==id);
  ai.assign=pruneReferences(ai.assign,removed);
  clearRemovedModelReferences(s,removed);
}
function hasReadyImageModel(s){
  const ai=s?.settings?.ai;
  if(!ai?.assign?.image||!Array.isArray(ai.sources)||!ai.models?.some(model=>model.id===ai.assign.image&&model.kind==='image'&&model.enabled!==false))return false;
  try{return Boolean(resolve(s,'image'));}
  catch(error){
    if(error.code==='PROVIDER_UNCONFIGURED'||error.code==='PROVIDER_PROTOCOL_UNSUPPORTED')return false;
    throw error;
  }
}
// A paused model can remain bound, but cannot be newly selected or used for a request.
function isPersonaChatModel(model,ai,{allowDisabled=false}={}){
  return (allowDisabled||model.enabled!==false)&&Chat.isChatModel(model,ai.sources.find(source=>source.id===model.sourceId));
}
// Historical role.modelId values are archival. An active override must also
// pass the same readiness check as the global chat model.
function personaModelId(ai,purpose,role){
  if(!ai||purpose!=='chat'||role?.personaModel!==true||!role.rolePersonaId||!role.modelId)return '';
  const selection={models:ai.models,sources:effectiveSources(ai),assign:{chat:role.modelId}};
  return Chat.status(selection,{server:true}).ready?role.modelId:'';
}
function resolve(s,purpose='chat',{role,modelId}={}){
  if(purpose==='vision')purpose='caption';
  if(!purposes.includes(purpose))fail('模型用途无效');
  const ai=migrate(s),chosen=candidateIds(s,purpose,modelId||personaModelId(ai,purpose,role))[0];
  const model=ai.models.find(x=>x.id===chosen);
  if(!model)fail('请先配置'+({chat:'聊天',compress:'聊天或长对话整理',caption:'图片转述',stt:'输入框转文字',voiceUnderstanding:'语音条理解',tts:'语音朗读',image:'图片生成',decision:'判断',embedding:'嵌入',rerank:'重排序'}[purpose]||purpose)+'模型',422,'PROVIDER_UNCONFIGURED');
  if(model.enabled===false)fail('所选模型已停用，请启用或更换模型',422,'PROVIDER_UNCONFIGURED');
  if(purpose==='caption'&&(model.kind!=='chat'||!model.capabilities.includes('image')))fail('图片转述模型需要图片能力',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
  const source=effectiveSources(ai).find(x=>x.id===model.sourceId);
  if(!source?.baseUrl||!source.key&&!source.noKeyReady||!model.model)fail('请先配置模型服务地址、密钥与模型',422,'PROVIDER_UNCONFIGURED');
  if(!source.builtin&&source.kind!==model.kind)fail('模型与当前渠道分类不匹配',422,'PROVIDER_UNCONFIGURED');
  if((model.kind==='rerank'&&purpose!=='rerank')||source.template==='minimax'&&!['chat','tts'].includes(model.kind)&&!Chat.supportsKind(source,model.kind)||source.template==='breezeblue'&&model.kind!=='tts')fail('此模型类型尚无应用调用入口，可保存配置',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
  if(purpose==='chat'||purpose==='compress'){
    const status=Chat.status({models:[model],sources:[source],assign:{chat:chosen}},{server:true});
    if(!status.ready)fail(status.hint,422,'PROVIDER_UNCONFIGURED');
  }
  const sourceTemplate=model.kind==='tts'?ttsTemplate(model,source):source.template;
  return {...model,sourceKeyRevision:keyRevision(source),sourceProtocol:source.protocol,localAccessPending:source.localAccessPending===true,allowNoKey:source.allowNoKey===true,timeoutSeconds:model.timeoutSeconds??defaultTimeoutSeconds(model,source),baseUrl:source.baseUrl,key:source.key,sourceName:source.name,sourceTemplate,rawSourceTemplate:source.template||'',sourceKinds:source.builtin?source.kinds:[source.kind],maxContextTokens:capacity(model,source.baseUrl)};
}
function resolveVoiceModel(s){
  const ai=migrate(s);
  const modelId=Chat.voiceModelId({...ai,sources:effectiveSources(ai)},{server:true});
  if(!modelId)fail('请先配置语音转文字模型',422,'PROVIDER_UNCONFIGURED');
  return resolve(s,'voiceUnderstanding',{modelId});
}
function resolveCaptionOrImageChat(s,{optional=false}={}){
  const ai=s.settings?.ai;
  try{
    if(!ai?.assign?.caption&&ai?.assign?.chat&&ai.models.find(m=>m.id===ai.assign.chat&&m.enabled!==false)?.capabilities?.includes('image')){
      const model=resolve(s,'chat');return {model,modelId:model.id};
    }
    return {model:resolve(s,'caption'),modelId:undefined};
  }catch(error){if(optional&&error.code==='PROVIDER_UNCONFIGURED')return null;throw error;}
}
function readyChatModel(s,{skipMock=false,role}={}){
  const ai=s?.settings?.ai;
  if(!ai||!Array.isArray(ai.sources)||!Array.isArray(ai.models))return null;
  const personal=personaModelId(ai,'chat',role);
  const {model}=Chat.status({models:ai.models,sources:effectiveSources(ai),assign:personal?{chat:personal}:ai.assign},{server:true,skipMock});
  return model||null;
}
// Readiness and configured tool capabilities are scoped to each model/endpoint.
// Keep credentials out of the public projection, including on a key change.
function chatToolSupport(ai){
  const sources=new Map(effectiveSources(ai).map(source=>[source.id,source])),support=new Map();
  for(const item of ai.models){
    if(item.kind!=='chat')continue;
    const source=sources.get(item.sourceId);
    if(!source)continue;
    const {model}=Chat.status({models:[item],sources:[source],assign:{chat:item.id}},{server:true});
    if(!model)continue;
    const {baseUrl,key}=source;
    support.set(model.id,model.capabilities.includes('tool_use')&&Budget.observed({...model,baseUrl,key}).capabilities.includes('tool_use'));
  }
  return support;
}
function hasReadyChatModel(s,options){
  return Boolean(readyChatModel(s,options));
}
function candidateIds(s,purpose,modelId){
  if(modelId)return [modelId];
  const ai=migrate(s);
  if(purpose==='voiceUnderstanding')return [Chat.voiceModelId({...ai,sources:effectiveSources(ai)},{server:true})].filter(Boolean);
  if(purpose==='compress'){
    const sources=effectiveSources(ai);
    const legacy=ai.explicitPurposes?.compress?'':s.settings.modules?.memory?.summaryModelId;
    const id=[ai.assign.compress,legacy,ai.assign.chat].find(chat=>chat&&Chat.status({...ai,sources,assign:{chat}},{server:true}).ready);
    return id?[id]:[];
  }
  if(purpose==='chat'&&!ai.assign.chat)return [];
  return [...new Set([ai.assign[purpose],...(purpose==='chat'?ai.assign.chatFallbacks||[]:[])])].filter(Boolean);
}
const {isReasoningModel,isThinkingModel}=Budget;
const graphemeSegmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
function visionIds(ai){
  const model=ai.models.find(model=>model.id===ai.assign.caption&&model.enabled!==false&&model.kind==='chat'&&model.capabilities?.includes('image'));
  return model&&effectiveSources(ai).some(source=>source.id===model.sourceId&&source.baseUrl&&(source.key||source.noKeyReady))?[model.id]:[];
}
function nativeProtocol(source,kind){
  const systemOneTemplates=['system-one','typesafe-system-one','vercel-system-one'];
  return source.template==='breezeblue'||source.template==='minimax'&&kind==='tts'||source.template==='qwen'&&['tts','stt'].includes(kind)||systemOneTemplates.includes(source.template)&&kind==='decision';
}
async function resolveChat(s,purpose='chat',options={}){
  const personal=personaModelId(s.settings.ai,purpose,options.role);
  if(personal&&!options.modelId)options={...options,modelId:personal};
  if(purpose==='chat'&&options.primaryOnly&&!personal){
    const model=readyChatModel(s);
    if(!model)fail('请先配好聊天主模型',422,'PROVIDER_UNCONFIGURED');
    options={...options,modelId:model.id};
  }
  const config=resolve(s,purpose,options);
  if(config.kind!=='chat')return config;
  const model=s.settings.ai.models.find(model=>model.id===config.id);
  const catalog=require('./model-catalog.cjs'),baseUrl=config.baseUrl;
  const discovery=Discovery.clean(model.discovery,model.model,baseUrl,model.capabilities);
  let capacity;
  if(discovery){
    // A directory download can finish after the user has selected a model. Resolve
    // capabilities and limits together, without rewriting their saved settings.
    const info=await catalog.metadata(model.model,{baseUrl,discovery,maxContextTokens:model.maxContextTokens});
    config.capabilities=info.capabilities;
    config.discovery=info.discovery;
    capacity=info.capacity;
  }else capacity=await catalog.resolveCapacity(model,{baseUrl});
  const resolved={...config,maxContextTokens:capacity.value,capacity};
  const current=options.probe?resolved:Budget.observed(resolved);
  if(purpose==='caption'&&!current.capabilities.includes('image'))fail('图片转述模型不支持图片输入，请选择其他识图模型。',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
  return current;
}
async function list(s,input,allowedUrls){
  if(!object(input))fail('服务商配置格式无效');
  const ai=s.settings.ai,source=ai&&effectiveSources(ai).find(x=>x.id===(input.sourceId||input.id));
  const builtin=builtinSources(ai?.sources).find(x=>x.id===(input.sourceId||input.id));
  const url=baseUrl(builtin?builtin.baseUrl:input.baseUrl??source?.baseUrl??'');
  if(url&&allowedUrls&&!allowedUrls.has(url))fail('本地测试只允许指定模拟服务',422,'PROVIDER_LOCAL_ONLY');
  const template=input.template??source?.template??'',kind=input.kind??source?.kind??source?.kinds?.[0]??'chat';
  if(!kinds.includes(kind))fail('模型类型无效');
  if(source&&!Chat.supportsKind(source,kind))fail('渠道分类不匹配');
  if(template==='breezeblue'&&kind!=='tts')fail('BreezeBlue 仅支持语音合成模型',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
  if(template!=='breezeblue'&&nativeProtocol({template},kind))fail('此原生接口暂不支持获取模型列表，请手动填写模型名',422,'PROVIDER_MODELS_UNAVAILABLE');
  const supplied=key(input.key??'');
  if(input.clearKey!==undefined&&typeof input.clearKey!=='boolean')fail('清除密钥选项无效');
  const secret=supplied||(!input.clearKey&&source&&baseUrl(source.baseUrl)===url?source.key:'');
  const protocol=builtin?.protocol??input.protocol??source?.protocol??'openai-compatible';
  if(!Routes.protocols.includes(protocol))fail('渠道协议无效');
  const config={baseUrl:url,key:secret,localAccessPending:source?.localAccessPending===true,allowNoKey:!builtin&&(input.allowNoKey??source?.allowNoKey)===true,timeoutSeconds:optionalNumber(input.timeoutSeconds,1,600,'超时')??Routes.listTimeout(ai?.models,source?.id),sourceTemplate:template,authProtocol:protocol};
  if(!url||!secret&&!Address.noKeyReady(config))fail('请先填写服务地址和密钥',422,'PROVIDER_UNCONFIGURED');
  // Overlap the public directory download with /models. Never make listing wait for it.
  if(kind==='chat')require('./model-catalog.cjs').warmPublicCatalog();
  const entries=await directory(config,input.signal);
  return describeList(entries,{kind,template,url,builtin,sourceId:source?.id||input.sourceId||input.id});
}
async function directory(config,signal,{request,maxBytes=10*1024*1024}={}){
  const provider=require('../providers.cjs');
  const path=Routes.preview({baseUrl:config.baseUrl,kind:'models',protocol:config.authProtocol}).path;
  const entries=[],seen=new Set();
  let received=0;
  let query='';
  for(let page=0;page<64;page++){
    checkAbort(signal);
    let data;
    try{
      data=await (request||provider.request)(config,path+query,{method:'GET',signal,timeoutSeconds:config.timeoutSeconds,maxBytes});
      provider.checkResponse(data,config.key);
    }catch(error){
      checkAbort(signal);
      if(page)fail('第 '+(page+1)+' 页读取失败，模型列表不完整，请重试',502,'PROVIDER_MODELS_INCOMPLETE');
      if(!request&&[404,405,501].includes(error.upstreamStatus))fail(provider.friendlyUpstreamReason(error,config.key)+'，可手动填写模型名',422,'PROVIDER_MODELS_UNAVAILABLE');
      throw error;
    }
    received+=Buffer.byteLength(JSON.stringify(data??null));
    if(received>32*1024*1024)fail('服务商模型目录过大',502,'PROVIDER_MODELS_INCOMPLETE');
    const rows=Array.isArray(data)?data:config.sourceTemplate==='breezeblue'?data?.models:data?.data??data?.models;
    if(!Array.isArray(rows)&&page)fail('第 '+(page+1)+' 页格式无效，模型列表不完整，请重试',502,'PROVIDER_MODELS_INCOMPLETE');
    if(!Array.isArray(rows))fail('这个服务商没有提供模型列表，请手动填写模型名',422,'PROVIDER_MODELS_UNAVAILABLE');
    if(entries.length+rows.length>50000)fail('服务商模型数量超过上限',502,'PROVIDER_MODELS_INCOMPLETE');
    for(const row of rows)entries.push(row);
    const token=data.next_page_token||data.nextPageToken;
    if(!token&&!data.has_more)return entries;
    const cursor=token||data.last_id;
    if(typeof cursor!=='string'||!cursor||cursor.length>2048||seen.has(cursor))break;
    seen.add(cursor);
    const param=data.next_page_token?'page_token':token?'pageToken':config.authProtocol==='anthropic-native'?'after_id':'after';
    query='?'+new URLSearchParams({[param]:cursor});
  }
  fail('模型列表翻页游标重复、无效或超过 64 页',502,'PROVIDER_MODELS_INCOMPLETE');
}
function directoryId(entry){
  return typeof entry==='string'?entry:entry?.id||entry?.model||entry?.model_id||(typeof entry?.name==='string'&&entry.name.startsWith('models/')?entry.name.slice(7):null);
}
function usableChatEntry(entry,id,station){
  const declared=Discovery.declaresTextChat(entry);
  if(!Chat.validName(id)||Chat.nonChat(id,null,declared)||!stationAvailable(entry)||entry?.supports_chat===false||entry?.supportsChat===false)return false;
  if(station&&/^(?:jev-latest|qwen3\.8-omni-flash)$/i.test(id))return false;
  const base=entry?.base_model??entry?.canonical_slug??entry?.baseModelId;
  if(typeof base==='string'&&Chat.nonChat(base,null,declared))return false;
  if([entry?.kind,entry?.type,entry?.model_type,entry?.task].some(type=>
    /^audio$/i.test(type)?!declared&&!Chat.audioChat.test(id):
    /^(?:images?|video|asr|tts|stt|embeddings?|rerank(?:er)?|moderation|speech|decision|image[-_]generation|text[-_]to[-_](?:image|speech))$/i.test(type)))return false;
  const outputs=Discovery.outputs(entry);
  if(Array.isArray(outputs)&&!outputs.includes('text'))return false;
  const methods=entry?.supportedGenerationMethods;
  return !Array.isArray(methods)||methods.includes('generateContent');
}
async function describeList(entries,{kind,template,url,builtin,fetchImpl,sourceId}){
  if(!entries.length)return [];
  const station=builtin?.id==='pipi'&&kind==='chat',cards=new Map();
  for(const entry of entries){
    const id=template==='breezeblue'&&entry?.model_id||directoryId(entry);
    if(typeof id!=='string'||!id.trim()||id.length>200||/[\x00-\x1f\x7f]/.test(id))continue;
    if(kind==='chat'&&!usableChatEntry(entry,id.trim(),station))continue;
    if(!cards.has(id.trim()))cards.set(id.trim(),entry);
  }
  if(!cards.size&&kind==='chat')return [];
  if(!cards.size)fail('这个服务商没有提供模型列表，请手动填写模型名',422,'PROVIDER_MODELS_UNAVAILABLE');
  const recommended=builtin?builtinModels([builtin])[kind]:'';
  const names=[...cards.keys()].sort((a,b)=>Number(b===recommended)-Number(a===recommended));
  return Promise.all(names.map(async model=>{
    const info=kind==='chat'?await require('./model-catalog.cjs').metadata(model,{baseUrl:url,entry:cards.get(model),fetchImpl}):{capabilities:[],maxContextTokens:0};
    return {id:model,model,kind,...(sourceId&&{sourceId}),...info,recommended:model===recommended};
  }));
}
function estimate(value){
  if(Array.isArray(value))return value.reduce((sum,x)=>sum+estimate(x),0);
  if(object(value)){
    if(value.type==='image_url')return 765;
    if(value.type==='input_audio')return 500;
    return Object.entries(value).reduce((sum,[k,x])=>sum+(['content','text','arguments','tool_calls','function'].includes(k)?estimate(x):0),0);
  }
  if(typeof value!=='string')return 0;
  let total=0;
  // Only emoji clusters have a weight that differs from the sum of their code points.
  if(!/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(value)){
    for(const char of value)total+=char.charCodeAt(0)>=128&&/\p{Script=Han}/u.test(char)?0.6:0.3;
    return total;
  }
  for(const {segment}of graphemeSegmenter.segment(value)){
    if(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(segment))total+=2;
    else for(const char of segment)total+=/\p{Script=Han}/u.test(char)?.6:.3;
  }
  return total;
}
function reasoningTokens(response){
  const usage=response?.usage;
  // A relay can omit the thought text but report its cost. This breakdown
  // is not another output charge or permission to retry.
  return [usage?.completion_tokens_details?.reasoning_tokens,usage?.output_tokens_details?.reasoning_tokens,
    usage?.billing_usage?.openai_usage?.completion_tokens_details?.reasoning_tokens,usage?.reasoning_tokens,
    response?.usageMetadata?.thoughtsTokenCount].find(n=>Number.isSafeInteger(n)&&n>=0);
}
// Count the tools on this attempt, not the full registry. A request to use a
// tool says nothing about whether the action later ran or succeeded.
function describeTools(config,body,{toolChoice,error,truncated,message}){
  const sent=body.tools?.length||0;
  if(sent){
    if(error?.refusal?.type==='tools')return {sent,reason:'rejected'};
    if(error||truncated||message?.function_call)return {sent};
    return {sent,requested:message?.tool_calls?.length||0};
  }
  if(toolChoice==='none')return {sent,reason:'finish'};
  return {sent,reason:config.capabilities.includes('tool_use')?'empty':'disabled'};
}
function usageRecord(c,purpose,messages,response,{success=true,inputEstimate,outputEstimate,durationMs=null,error,toolEcho=false,phase,continuation,requestBody,toolOffer}={}){
  const usage=response?.usage||response?.usageMetadata;
  const billed=usage?.billing_usage?.openai_usage;
  const rawInput=usage?.prompt_tokens??usage?.input_tokens??usage?.promptTokenCount??billed?.prompt_tokens??response?.meta?.tokens?.input_tokens??usage?.meta?.tokens?.input_tokens;
  const rawOutput=usage?.completion_tokens??usage?.output_tokens??usage?.candidatesTokenCount??billed?.completion_tokens;
  const count=v=>Number.isSafeInteger(v)&&v>=0;
  const reasoning=reasoningTokens(response);
  const limit=requestBody?.max_completion_tokens??requestBody?.max_tokens;
  const inputOnly=purpose==='embedding'||purpose==='rerank';
  const hasInput=count(rawInput),hasOutput=count(rawOutput);
  const read=usage?.prompt_tokens_details?.cached_tokens??usage?.input_tokens_details?.cached_tokens??usage?.cache_read_input_tokens??usage?.cachedContentTokenCount??usage?.prompt_cache_hit_tokens;
  const write=usage?.cache_creation_input_tokens??usage?.prompt_tokens_details?.cache_creation_tokens;
  // Do not infer that cache counters are additive. Some services include them
  // in prompt_tokens, others report them separately. Missing is not zero.
  const missing=!success&&!hasInput&&!hasOutput;
  return {eventId:randomUUID(),at:Date.now(),modelId:c.id||'',model:c.model,sourceName:c.sourceName||'',purpose,durationMs,
    ...(error?.code==='PROVIDER_THINKING_LIMIT'?{errorCode:error.code}:{}),
    error:toolEcho&&error?.code!=='PROVIDER_THINKING_LIMIT'?require('./usage.cjs').toolEchoNotice:success?'':require('./usage.cjs').safeError(error,c.key,purpose),
    inputTokens:hasInput?rawInput:success?Math.ceil(inputEstimate??estimate(messages)):0,
    outputTokens:hasOutput?rawOutput:success?Math.ceil(outputEstimate??estimate(response?.choices?.[0]?.message||response?.text||'')):0,
    inputEstimated:success&&!hasInput,outputEstimated:success&&!hasOutput&&!(inputOnly&&hasInput),estimated:success&&(!hasInput||(!hasOutput&&!inputOnly)),success,
    ...(phase?{phase}:{}),...(continuation?{continuation:true}:{}),...(missing?{usageMissing:true}:{}),
    ...(toolOffer?{toolOffer}:{}),
    ...(reasoning!==undefined?{reasoningTokens:reasoning}:{}),
    ...(count(limit)&&limit>0?{replyLimit:limit}:requestBody&&limit==null?{replyDefault:true}:{}),
    ...(count(read)?{cacheReadTokens:read}:{}),...(count(write)?{cacheWriteTokens:write}:{})};
}
async function report(onUsage,c,purpose,messages,response,options){
  const usage=usageRecord(c,purpose,messages,response,options);
  if(onUsage)await onUsage(usage);
  return usage;
}
function retryable(error){
  return !require('../providers.cjs').noReplay(error)&&([408,409,429].includes(error.upstreamStatus)||error.upstreamStatus>=500&&error.upstreamStatus<=599||['PROVIDER_NETWORK','PROVIDER_TIMEOUT','PROVIDER_EMPTY'].includes(error.code));
}
function checkChatAccess(data,secret){
  const error=require('../providers.cjs').wrappedError(data,secret);
  if(!error)return;
  if(error.partialStream)throw error;
  const refusal=Budget.classify(data);
  if(refusal)throw Budget.refusal(refusal);
  throw error;
}
// All candidates and parameter corrections share one extra attempt per step.
const REQUEST_ATTEMPTS=2;
function completeSentences(text){
  let end=0,fence='',sentence=false;
  const pairs={'（':'）','(':')','“':'”','‘':'’','「':'」','『':'』','"':'"'},stack=[];
  for(const m of text.matchAll(/^[ \t]*(`{3,}|~{3,})[^\n]*|[（(“‘「『"”’」』)）]|[。！？…]|[.!?](?=[\s”’」』"')）]|$)|\r?\n[ \t]*\r?\n|[^\s。！？…（(“‘「『"”’」』)）.!?]+/gmu)){
    if(m[1]){if(!fence)fence=m[1];else if(m[0].trim()===m[1]&&m[1].startsWith(fence))fence='';}
    else if(!fence){
      const token=m[0];
      if(token===stack.at(-1))stack.pop();
      else if(Object.hasOwn(pairs,token)){stack.push(pairs[token]);sentence=false;}
      else sentence=/^[。！？….!?\r\n]/.test(token);
      if(!stack.length&&sentence)end=m.index+token.length;
    }
  }
  return text.slice(0,end).trim();
}
function manualReplyError(message,code='PROVIDER_RESPONSE'){
  return Object.assign(new Error(message),{code,status:502,manualRetry:true});
}
function requestRoute(s,{purpose,role,globalChatOnly,modelId,retry}){
  const ai=migrate(s);
  const selected=globalChatOnly?ai.assign.chat:modelId||personaModelId(ai,purpose,role);
  const first=candidateIds(s,purpose,selected)[0];
  // Schedule retries must not route user events to the friend's dedicated
  // provider, even if a different model on that provider is a fallback.
  const excludedSource=globalChatOnly&&role?.personaModel&&ai.models.find(m=>m.id===role.modelId)?.sourceId;
  const fallbacks=retry&&['chat','compress'].includes(purpose)?ai.assign.chatFallbacks||[]:[];
  const ids=[...new Set([first,...fallbacks.filter(id=>!excludedSource||ai.models.find(m=>m.id===id)?.sourceId!==excludedSource)])];
  return {ai,selected,first,ids};
}
// Bind a request chain to its original assignment and configured destinations.
// Never keep keys in the comparison value or in diagnostics.
function routeGuard(state,{purpose='chat',role,globalChatOnly=false,modelId,retry=true}={}){
  function version(s){
    const live=role?.id?s.roles?.find(r=>r.id===role.id):role;
    const {ai,ids}=requestRoute(s,{purpose,role:live,globalChatOnly,modelId,retry});
    const sources=effectiveSources(ai);
    const targets=ids.map(id=>{
      const model=ai.models.find(m=>m.id===id),source=sources.find(row=>row.id===model?.sourceId);
      return [id,model,source?.id,source?.baseUrl,source?.kind,source?.kinds,source?.protocol,source?.template,
        source?.localAccessPending,source?.allowNoKey,source&&keyRevision(source),Boolean(source?.key||source?.noKeyReady)];
    });
    const imageChat=purpose==='caption'&&!ai.assign.caption&&ai.assign.chat;
    return createHash('sha256').update(JSON.stringify([purpose,ai.assign[purpose],imageChat,targets])).digest('hex');
  }
  const initial=version(state);
  return latest=>{
    if(version(latest)!==initial)fail('模型设置已变更，请重新发送',409,'MODEL_SETTINGS_CHANGED');
  };
}
async function call(s,{getState=()=>s,checkRoute,needsRebuild,purpose='chat',usagePurpose=purpose,role,modelId,globalChatOnly=false,messages,tools,toolChoice,stream,signal,onUsage,onRetry,onStreamEvent,beforeRequest,prepareMessages,validateResponse,allowEmptyResponse=false,completeChatReply=false,stopOnDraft=globalChatOnly||purpose==='caption'&&Boolean(validateResponse),retry=true,singleAttempt=false,probe=false}={}){
  if(singleAttempt)retry=false;
  const options={purpose,role,globalChatOnly,modelId,retry};
  const route=checkRoute||(!probe?routeGuard(s,options):null);
  checkAbort(signal);
  if(checkRoute)checkRoute(s);
  const {first,ids,selected}=requestRoute(s,options);
  modelId=selected;
  if(purpose==='chat'&&!readyChatModel(s,{role:globalChatOnly?undefined:role}))fail('请先配好聊天主模型',422,'PROVIDER_UNCONFIGURED');
  if(!first){
    const usage={chat:'对话',caption:'图片转述'}[purpose];
    fail(usage?`请先选择${usage}模型`:'请先配置模型',422,'PROVIDER_UNCONFIGURED');
  }
  // A follow-up to a successful tool call must not reinterpret a later
  // capacity/parameter rejection as permission to erase its receipt.
  const hasReceipts=messages?.at(-1)?.role==='tool';
  let last,requireReceipts=false,requireToolUse=false,corrected=false;
  for(const id of ids){
    checkAbort(signal);
    if(route&&id!==first)route(getState());
    let c,body,prepared,inputEstimate;
    async function buildBody(config){
      const projection=prepareMessages?await prepareMessages(config,messages):messages;
      await require('./model-images.cjs').prepareMessageParts(projection,{signal});
      checkAbort(signal);
      const body={...config.extraBody,model:config.model,messages:projection,stream:stream??(config.extraBody?.stream!==false)};
      if(!body.stream)delete body.stream_options;
      const reasoning=isReasoningModel(config.model);
      if(config.temperature!=null&&(!reasoning||config.temperature===1))body.temperature=config.temperature;
      if(body.max_completion_tokens!==undefined)delete body.max_tokens;
      if(toolChoice!=='none'&&tools?.length&&config.capabilities.includes('tool_use')){body.tools=tools;if(toolChoice!==undefined)body.tool_choice=toolChoice;}
      else{delete body.tools;delete body.tool_choice;delete body.parallel_tool_calls;}
      inputEstimate=require('./pipeline.cjs').estimate(body);
      Budget.applyReplyLimit(config,body,inputEstimate,reasoning);
      return body;
    }
    try{
      c=await resolveChat(s,purpose,{modelId:id,probe});
      checkAbort(signal);
      if((requireReceipts||requireToolUse)&&!c.capabilities.includes('tool_use'))continue;
      body=await buildBody(c);
      prepared=body.messages;
    }catch(error){
      checkAbort(signal);
      if(require('../providers.cjs').noReplay(error)||id===first&&error.code!=='CONTEXT_LIMIT')throw error;
      if(!['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED','CONTEXT_LIMIT'].includes(error.code))throw error;
      if(hasReceipts&&error.code==='CONTEXT_LIMIT')requireReceipts=true;
      if(error.toolBudget)requireToolUse=true;
      if(id===first||!last||!['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED'].includes(error.code))last=error;
      continue;
    }
    let attempts=retry&&id===first?REQUEST_ATTEMPTS:1;
    let correction=false,plain=false;
    for(let attempt=0;attempt<attempts;attempt++){
      checkAbort(signal);
      if(id!==first&&attempt===0)onRetry?.('fallback');
      if(needsRebuild?.()){
        body=await buildBody(c);
        if(plain){body.stream=false;delete body.stream_options;}
        prepared=body.messages;
      }
      if(route)route(getState());
      beforeRequest?.();
      const started=Date.now();
      let data,error,parsed,confirmedText,ignoredStop=false,toolEcho=false,invalidContent=false,draftOnly=false,truncated=false,outputEstimate;
      const requestBody=body;
      try{
        const providers=require('../providers.cjs');
        onStreamEvent?.reset?.();
        data=await require('../provider-dialogue.cjs').send(c,requestBody,signal,onStreamEvent);
        checkChatAccess(data,c.key);
        const choice=data?.choices?.[0],message=choice?.message;
        if(require('../provider-chat-stream.cjs').hasIncompleteTools(message)||
           Array.isArray(message?.tool_calls)&&message.tool_calls.some(require('../provider-tool-calls.cjs').brokenArguments))
          throw Object.assign(manualReplyError('工具参数不完整'),{incompleteStream:true});
        const responseMod=require('./response.cjs');
        if(Array.isArray(message?.content))message.content=message.content.map(part=>
          part?.type===undefined&&typeof part?.text==='string'?{...part,type:'text'}:part);
        const projection={truncated:['length','max_tokens'].includes(choice?.finish_reason),request:purpose==='chat'&&!validateResponse?responseMod.lastUserText(prepared):''};
        const wrapped=object(message?.content)?responseMod.envelope(message.content):undefined;
        if(wrapped!==undefined&&JSON.stringify(message.content).length<=262144){
          outputEstimate=estimate(message);
          message.content=wrapped;
        }
        const dialogue=purpose==='chat'&&!validateResponse?responseMod.filterDialogue(message,{...projection,providerCheck:true}):null;
        toolEcho=Boolean(dialogue?.toolEcho);
        let visible=dialogue?responseMod.projectVisible(dialogue.text):responseMod.visibleText(message);
        if(object(message)){
          if(message.content!==null&&message.content!==undefined&&(typeof message.content!=='string'&&!Array.isArray(message.content)||visible.length>60000||JSON.stringify(message.content).length>262144))fail('模型服务返回文本格式无效',502,'PROVIDER_RESPONSE');
          const rawToolCalls=message.tool_calls;
          if(rawToolCalls!==undefined&&rawToolCalls!==null&&(!Array.isArray(rawToolCalls)||rawToolCalls.length>100))fail('模型服务返回动作格式无效',502,'PROVIDER_RESPONSE');
          // Complete JSON from legacy relays can omit finish_reason. An
          // explicit unfinished, filtered or unknown outcome cannot run tools.
          if(rawToolCalls?.length&&!projection.truncated&&Object.hasOwn(choice,'finish_reason')&&!['stop','tool_calls','function_call'].includes(choice.finish_reason))
            throw Object.assign(manualReplyError('模型未正常结束，未执行动作。'),{resultUnknown:true});
        }
        const hadThought=wrapped!==undefined||responseMod.hasThoughtOutput(message)||reasoningTokens(data)>0;
        let normalizedTools,droppedTools=false;
        // Only an empty turn is safe to retry. Check before filtering tools
        // and drafts, which can themselves leave an empty-looking message.
        const emptyTurn=object(message)&&!hasReceipts&&!hadThought&&!message.tool_calls?.length&&
          !message.function_call&&!message.refusal&&(!choice.finish_reason||choice.finish_reason==='stop')&&
          (message.content==null||typeof message.content==='string'&&!message.content.trim()||
            Array.isArray(message.content)&&message.content.every(part=>part?.type==='text'&&typeof part.text==='string'&&!part.text.trim()));
        const trimTurn=projection.truncated&&completeChatReply&&purpose==='chat'&&!validateResponse;
        const deliverable=trimTurn?completeSentences(visible):visible.trim();
        if(projection.truncated&&hadThought&&!deliverable){
          const protocol=require('../provider-tool-calls.cjs');
          normalizedTools=protocol.normalize(message?.tool_calls||[]);
          if(!normalizedTools.some(call=>!protocol.isDraftTool(call)))
            throw manualReplyError('模型思考耗尽了最大回复长度','PROVIDER_THINKING_LIMIT');
        }
        if(stopOnDraft&&projection.truncated&&(!completeChatReply||validateResponse))
          throw manualReplyError('模型回复未写完，本次未采用，请手动重试。');
        if(stopOnDraft&&!projection.truncated&&purpose==='chat'&&message?.tool_calls?.length){
          const tools=require('../provider-tool-calls.cjs');
          normalizedTools=tools.normalize(message.tool_calls);
          droppedTools=tools.hasDroppedCalls(normalizedTools);
          if(normalizedTools.some(tools.isDraftTool)){
            // A discarded action leaves the entire preamble unconfirmed, even
            // when another call in this step can still produce a real receipt.
            outputEstimate=estimate(message);
            message.content=null;visible='';
            normalizedTools=normalizedTools.filter(call=>!tools.isDraftTool(call));
            if(!normalizedTools.length&&!allowEmptyResponse){
              draftOnly=true;
              throw manualReplyError('模型返回为空，没有可用正文，请手动重试。','PROVIDER_EMPTY');
            }
          }
        }
        if(trimTurn&&object(message)&&(visible.trim()||message.tool_calls?.length||object(message.function_call))){
          outputEstimate=estimate(message);
          truncated=true;delete message.tool_calls;delete message.function_call;
          message.content=visible=deliverable;
        }
        if(projection.truncated&&message){
          delete message.tool_calls;
          delete message.function_call;
          if(!validateResponse&&visible.trim())truncated=true;
        }
        const rawToolCalls=message?.tool_calls;
        if(rawToolCalls!==undefined&&rawToolCalls!==null){
          const protocol=require('../provider-tool-calls.cjs');
          message.tool_calls=normalizedTools||protocol.normalize(rawToolCalls);
          // A discarded malformed action cannot justify the accompanying
          // preamble, whereas deduplicating an identical protocol event keeps valid prose.
          if(droppedTools||protocol.hasDroppedCalls(message.tool_calls)){
            if(visible.trim()){outputEstimate??=estimate(message);message.content=null;visible='';}
            if(!message.tool_calls.length)throw Object.assign(manualReplyError('模型返回的动作参数不完整'),{resultUnknown:true});
          }
        }
        const hasTools=Boolean(message?.tool_calls?.length);
        if(purpose==='chat'&&hasReceipts&&toolChoice==='none'&&(hasTools||message?.function_call)){
          ignoredStop=true;
          fail('模型未停止工具调用，额外动作未执行',502,'PROVIDER_RESPONSE');
        }
        if(!object(message)||!truncated&&!allowEmptyResponse&&!visible.trim()&&!hasTools){
          draftOnly=stopOnDraft&&!emptyTurn;
          if(draftOnly)throw manualReplyError(projection.truncated?
            '模型回复未写完，本次未采用，请手动重试。':
            '模型返回为空，没有可用正文，请手动重试。',projection.truncated?'PROVIDER_RESPONSE':'PROVIDER_EMPTY');
          fail('模型服务没有返回文本内容',502,'PROVIDER_EMPTY');
        }
        if(dialogue)confirmedText=visible;
        if(dialogue&&(typeof message.content==='string'||Array.isArray(message.content))){
          // Reuse the same public projection used for validation. Do not try
          // to infer an author's intent again from an already filtered reply.
          const parts=Array.isArray(message.content);
          const authored=responseMod.projectVisible(dialogue.authored);
          const wire=parts?authored:message.content;
          const reply=trimTurn||/<character_life\b/i.test(wire)?visible:authored;
          if(reply!==wire)outputEstimate??=estimate(message);
          confirmedText=reply;
          if(!parts)message.content=reply;
          else if(reply!==wire)message.content=require('./delivery-text.cjs').replaceText(message.content,reply);
        }
        // A protocol continuation may require the provider's signatures.
        // No auxiliary validator or standalone reply needs those raw fields.
        if(!hasTools||validateResponse||purpose!=='chat'){
          outputEstimate??=estimate(message);
          const content=dialogue?confirmedText:responseMod.auxiliaryText(message,{rejectDraft:usagePurpose==='memory'});
          choice.message={role:'assistant',content};
        }
        if(validateResponse){
          try{parsed=await validateResponse(choice.message,c);}
          catch(e){
            invalidContent=e.code==='PROVIDER_RESPONSE';
            // A thought block can swallow the closing JSON delimiter. Such
            // a draft is not a schema failure to retry on another provider.
            if(invalidContent&&stopOnDraft&&responseMod.hasThoughtOutput({content:message.content}))
              throw manualReplyError('模型回复含有未完成的草稿，本次未采用，请手动重试。');
            throw e;
          }
        }
      }catch(e){
        const provider=require('../providers.cjs');
        if(provider.noReplay(e)){
          error=e;
          if(e.resultUnknown||e.partialStream||e.incompleteStream){
            error.manualRetry=true;
            error.message=provider.friendlyUpstreamReason(e,c.key);
          }
        }else if(provider.explicitEmptyResponse(e)){
          error=e;
          error.manualRetry=true;
          error.message=provider.friendlyUpstreamReason(error,c.key);
        }else error=Budget.providerError(e);
      }
      const phase=attempt?(correction?'correction':'retry'):id!==first?'fallback':hasReceipts?'continuation':usagePurpose==='chat'?'initial':'background';
      const toolOffer=purpose==='chat'&&!probe&&Array.isArray(tools)
        ?describeTools(c,requestBody,{toolChoice,error,truncated,message:data?.choices?.[0]?.message}):undefined;
      const usage=await report(onUsage,c,usagePurpose,requestBody.messages,data,{success:!error,error,toolEcho,phase,continuation:hasReceipts,inputEstimate,outputEstimate,requestBody,toolOffer,durationMs:Date.now()-started});
      if(!error)return {message:data.choices[0].message,...(confirmedText!==undefined&&{confirmedText}),...(truncated?{truncated:true}:{}),usage,modelId:c.id,model:c,...(validateResponse?{parsed}:{})};
      checkAbort(signal);
      const provider=require('../providers.cjs');
      if(singleAttempt||provider.noReplay(error)||draftOnly||error.manualRetry||ignoredStop||provider.permanentFailure(error))throw error;
      if(!probe&&!plain&&body.stream&&provider.rejectsStream(error)){
        plain=true;
        body={...body,stream:false};delete body.stream_options;
        attempts=attempt+2;
        correction=true;
        continue;
      }
      if(error.refusal){
        last=error;
        const details=error.refusal;
        if(hasReceipts){
          requireReceipts=true;
          if(details.type==='tools'){
            error.message='服务商拒绝接收本轮工具回执，请换用支持工具调用的模型。';
            break;
          }
          if(details.type==='context')error.message='本轮工具回执连同消息超出服务商的对话容量，请换用容量更大的模型。';
        }
        if(details.type==='tools'){
          if(probe)throw error;
          requireToolUse=true;
          break;
        }
        const carriesImage=b=>b.messages.some(m=>Array.isArray(m.content)&&m.content.some(part=>part?.type==='image_url'));
        if(details.type==='image'&&(hasReceipts||!prepareMessages||!carriesImage(body)))break;
        if(probe)throw error;
        const revised={...Budget.observed(c,details)};
        if(plain||corrected||!retry||purpose!=='chat')break;
        // Rebuild this one rejected request from the same frozen turn,
        // including current receipts. Never re-enter the action loop.
        const measure=require('./pipeline.cjs').estimate,previous=measure(body);
        if(details.type==='context')revised.retryInputTarget=Math.max(1,Math.floor(previous*.6));
        let next;
        try{next=await buildBody(revised);}
        catch(e){
          checkAbort(signal);
          if(e.code==='CONTEXT_LIMIT'){
            if(e.toolBudget)requireToolUse=true;
            if(!hasReceipts)last=e;
            break;
          }
          if(details.type==='image'&&e.code==='PROVIDER_PROTOCOL_UNSUPPORTED')break;
          throw e;
        }
        const output=b=>b.max_completion_tokens??b.max_tokens??Infinity;
        if(details.type==='image'?carriesImage(next):measure(next)>=previous&&output(next)>=output(body))break;
        corrected=correction=true;c=revised;body=next;prepared=body.messages;
        if(plain)body.stream=false;
        if(details.type==='context')attempts=attempt+2;
        onRetry?.('retry');continue;
      }
      if(invalidContent){last=error;break;}
      if(purpose==='caption'&&!modelId&&[400,404,422].includes(error.upstreamStatus)){last=error;break;}
      if(ids.length>1&&error.code==='PROVIDER_RESPONSE'&&!retryable(error)){last=error;break;}
      if(!retryable(error))throw error;
      last=error;
      if(attempt+1<attempts){
        correction=false;
        onRetry?.('retry');
        const jitter=error.code==='PROVIDER_EMPTY'?0:Math.floor(Math.random()*250);
        await require('node:timers/promises').setTimeout(require('../providers.cjs').retryDelay(error,1000+jitter),undefined,{signal});
      }
    }
  }
  throw last;
}
async function embed(s,input,{signal,onUsage}={}){
  const texts=Array.isArray(input)?input:[input];
  if(!texts.length)return [];
  const c=resolve(s,'embedding');
  const started=Date.now();
  let data,error,vectors;
  try{
    data=await require('../providers.cjs').request(c,Routes.preview({baseUrl:c.baseUrl,kind:'embedding'}).path,{body:{...c.extraBody,...(c.dimensions&&{dimensions:c.dimensions}),model:c.model,input:texts},signal});
    const items=data?.data;
    if(!items?.length){
      const error=require('../providers.cjs').wrappedError(data,c.key);
      if(error)throw error;
    }
    if(!Array.isArray(items)||items.length!==texts.length)fail('嵌入模型返回向量数量不符',502,'PROVIDER_RESPONSE');
    const indexed=items.some(item=>item&&Object.hasOwn(item,'index')),size=items[0]?.embedding?.length;
    const expected=c.dimensions??c.extraBody?.dimensions;
    if(expected!=null&&size!==expected)fail('嵌入向量维度不一致，期望 '+expected+' 维，实际返回 '+(size||0)+' 维',502,'PROVIDER_RESPONSE');
    vectors=new Array(items.length);
    for(const [position,item] of items.entries()){
      const index=indexed?item?.index:position,vector=item?.embedding;
      if(!Number.isInteger(index)||index<0||index>=items.length||vectors[index])fail('嵌入模型返回向量编号无效',502,'PROVIDER_RESPONSE');
      if(!Array.isArray(vector)||!size||vector.length!==size||!vector.every(Number.isFinite))fail('嵌入模型返回向量格式无效',502,'PROVIDER_RESPONSE');
      vectors[index]=vector;
    }
  }catch(e){error=e;}
  await report(onUsage,c,'embedding',texts,data,{success:!error,error,durationMs:Date.now()-started,outputEstimate:0});
  if(error)throw error;
  return Array.isArray(input)?vectors:vectors[0];
}
async function rerank(s,query,documents,{topN=12,signal,onUsage}={}){
  if(!Array.isArray(documents)||!documents.length)return [];
  const c=resolve(s,'rerank');
  const started=Date.now();
  let data,error,ranked;
  try{
    data=await require('../providers.cjs').request(c,Routes.preview({baseUrl:c.baseUrl,kind:'rerank'}).path,{body:{return_documents:false,...c.extraBody,model:c.model,query:String(query||''),documents,top_n:Math.min(topN,documents.length)},signal});
    const list=data?.results??data?.output?.results??data?.data;
    if(!list?.length){
      const error=require('../providers.cjs').wrappedError(data,c.key);
      if(error)throw error;
    }
    if(!Array.isArray(list)||!list.length)fail('重排序模型没有返回有效顺序',502,'PROVIDER_RESPONSE');
    const seen=new Set();
    ranked=list.map(item=>{
      const index=item?.index,score=item?.relevance_score??item?.score;
      if(!Number.isInteger(index)||index<0||index>=documents.length||seen.has(index)||!Number.isFinite(score))
        fail('重排序模型返回编号或分数无效',502,'PROVIDER_RESPONSE');
      seen.add(index);
      return {index,score};
    });
  }catch(e){error=e;}
  await report(onUsage,c,'rerank',[query,...documents],data,{success:!error,error,durationMs:Date.now()-started,outputEstimate:0});
  if(error)throw error;
  return ranked;
}
module.exports={routeGuard,checkModelCounts,stationPurposes,directory,directoryId,preview:Routes.preview,templates:Routes.templates,migrate,normalizeStoredModels,effectiveSources,sanitize,backupKeys,restoreBackupKeys,retainKeyRevisions,save,saveCard,saveAssignments,configureStation,selectStationChat,describeList,removeSource,hasReadyImageModel,personaModelId,isPersonaChatModel,resolve,resolveVoiceModel,resolveCaptionOrImageChat,resolveChat,visionIds,readyChatModel,hasReadyChatModel,chatToolSupport,isReasoningModel,isThinkingModel,list,call,embed,rerank,lookup,capacity,estimate,usageRecord,report,defaultTimeoutSeconds,providerBaseUrl:baseUrl};
