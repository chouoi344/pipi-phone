'use strict';
const S=require('../state.cjs');
const PresetActivation=require('../preset-market-activation.cjs');
const Builtin=require('../builtin-presets/index.cjs');

const META_KEY='presetMarketCodes';
const CACHE_TTL_MS=60*1000;

function normalizeCatalogItem(raw){
  if(!raw||typeof raw!=='object')return null;
  const id=PresetActivation.normalizePresetId(raw.id);
  const name=typeof raw.name==='string'?raw.name.trim().slice(0,80):'';
  if(!id||!name)return null;
  const category=typeof raw.category==='string'&&raw.category.trim()?raw.category.trim().slice(0,24):'推荐';
  const badge=typeof raw.badge==='string'?raw.badge.trim().slice(0,16):'';
  const tagline=typeof raw.tagline==='string'?raw.tagline.trim().slice(0,160):'';
  const tags=Array.isArray(raw.tags)?raw.tags.map(t=>typeof t==='string'?t.trim().slice(0,16):'').filter(Boolean).slice(0,6):[];
  const accent=typeof raw.accent==='string'&&/^#[0-9a-fA-F]{3,8}$/.test(raw.accent.trim())?raw.accent.trim():'';
  const prompt=typeof raw.prompt==='string'?raw.prompt:'';
  return {id,name,category,badge,tagline,tags,accent,prompt};
}

function normalizeCatalogPayload(data){
  const list=Array.isArray(data)?data:(data&&Array.isArray(data.items)?data.items:[]);
  const seen=new Set(),items=[];
  for(const raw of list){
    const item=normalizeCatalogItem(raw);
    if(!item||seen.has(item.id))continue;
    seen.add(item.id);
    items.push(item);
  }
  return items;
}

function create(services){
  const {
    authorized,assertWritable,body,getMeta,setMeta,installationId,json,mutate,options,
    presetMarketPublicKey,presetMarketUrl,read,readMeta,stateResponse,dataDir,
  }=services;
  const customFetch=options?.presetMarketFetch||globalThis.fetch;
  let cache={fetchedAt:0,items:null};

  function readActivatedMap(){
    let parsed={};
    try{
      const raw=getMeta(META_KEY);
      if(raw)parsed=JSON.parse(raw);
    }catch{parsed={};}
    const verified={};
    if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
      for(const [presetId,code] of Object.entries(parsed)){
        const pid=PresetActivation.normalizePresetId(presetId);
        if(pid&&PresetActivation.verifyCode(installationId,pid,code,presetMarketPublicKey)){
          verified[pid]=code;
        }
      }
    }
    return verified;
  }

  async function loadCatalog(forceRefresh=false){
    const override=options?.presetMarketCatalog;
    if(override!==undefined){
      const raw=typeof override==='function'?await override({forceRefresh}):override;
      return {configured:true,items:normalizeCatalogPayload(raw)};
    }
    const url=typeof presetMarketUrl==='string'?presetMarketUrl.trim():'';
    if(!url)return {configured:false,items:[]};
    const now=Date.now();
    if(!forceRefresh&&cache.items&&now-cache.fetchedAt<CACHE_TTL_MS){
      return {configured:true,items:cache.items};
    }
    if(typeof customFetch!=='function')throw new Error('当前环境不支持拉取远端设定市场');
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),8000);
    try{
      const response=await customFetch(url,{headers:{accept:'application/json'},signal:controller.signal});
      if(!response.ok)throw new Error('设定市场响应异常（HTTP '+response.status+'）');
      const data=await response.json();
      const items=normalizeCatalogPayload(data);
      cache={fetchedAt:Date.now(),items};
      return {configured:true,items};
    }finally{
      clearTimeout(timer);
    }
  }

  function publicItem(item,activatedMap){
    return {
      id:item.id,
      name:item.name,
      category:item.category,
      badge:item.badge,
      tagline:item.tagline,
      tags:item.tags,
      accent:item.accent,
      activated:Boolean(activatedMap[item.id]),
    };
  }

  async function getPresetMarket(req,res,u){
    const state=readMeta();
    const builtins=Builtin.catalog.map(item=>Builtin.describe(state,item,getMeta));
    // This first paint must never wait for a remote catalog or an activation check.
    if(u?.searchParams?.get('scope')==='builtin'){
      return json(res,200,{builtins,configured:options?.presetMarketCatalog!==undefined||Boolean(presetMarketUrl)});
    }
    const activatedMap=readActivatedMap();
    const activatedIds=Object.keys(activatedMap);
    const forceRefresh=u?.searchParams?.get('refresh')==='1';
    try{
      const {configured,items}=await loadCatalog(forceRefresh);
      const visible=items.map(item=>publicItem(item,activatedMap));
      const categories=[];
      for(const item of visible){
        if(item.category&&!categories.includes(item.category))categories.push(item.category);
      }
      return json(res,200,{installationId,configured,items:visible,categories,activatedIds,builtins});
    }catch(error){
      return json(res,200,{
        installationId,builtins,
        configured:true,
        items:[],
        categories:[],
        activatedIds,
        error:error?.name==='AbortError'?'连接设定市场超时，请稍后重试':(error?.message||'设定市场暂时无法连接，请稍后重试'),
      });
    }
  }

  async function getBuiltinPreset(res,suffix){
    const parts=suffix.split('/'),item=Builtin.find(parts[0]);
    if(parts.length===1)return json(res,200,Builtin.describe(readMeta(),item,getMeta,true));
    if(parts.length!==2)S.fail('未找到设定图片',404,'NOT_FOUND');
    const file=parts[1],bytes=await Builtin.asset(item,file);
    res.writeHead(200,{'Content-Type':file.endsWith('.png')?'image/png':'image/jpeg',
      'Content-Length':bytes.length,'Cache-Control':'private, max-age=86400','Vary':'Cookie'});
    res.end(bytes);
  }

  async function postBuiltinImport(req,res){
    const input=await body(req,1024);
    const item=Builtin.find(input?.presetId),key=Builtin.linkKey(item);
    const linked=getMeta(key),current=Builtin.existing(readMeta(),item,linked);
    const images=current?null:await Builtin.prepare(item);
    authorized(req,true);
    assertWritable();
    if(current?.id&&current.id===linked){
      return json(res,200,stateResponse(req,read,{personaId:linked,created:false}));
    }
    const result=mutate(s=>{
      // A concurrent import may have completed while the images were read.
      const prior=Builtin.existing(s,item,getMeta(key));
      const persona=prior||Builtin.insert(s,item,images,dataDir);
      setMeta(key,persona.id);
      return {personaId:persona.id,created:!prior};
    },{messages:false});
    return json(res,200,stateResponse(req,read,result.value));
  }

  async function postPresetMarketActivate(req,res){
    const input=await body(req,8192);
    authorized(req,true);
    assertWritable();
    const presetId=PresetActivation.normalizePresetId(input?.presetId);
    if(!presetId)S.fail('请选择要激活的设定',400,'PRESET_ID_REQUIRED');
    if(typeof input?.code!=='string'||!input.code.trim())S.fail('请填写设定激活码',400,'PRESET_CODE_REQUIRED');
    const code=input.code.trim();
    if(!/^PIPI-P1-[A-Za-z0-9_-]{86}$/.test(code))S.fail('激活码格式无效，请检查是否完整复制',400,'PRESET_CODE_INVALID');
    if(!PresetActivation.verifyCode(installationId,presetId,code,presetMarketPublicKey)){
      S.fail('激活码与当前设备或该设定不匹配，请核对本机设备码',400,'PRESET_CODE_MISMATCH');
    }
    let catalog=await loadCatalog(false);
    let target=catalog.items.find(item=>item.id===presetId);
    if(!target&&catalog.configured){
      catalog=await loadCatalog(true);
      target=catalog.items.find(item=>item.id===presetId);
    }
    if(!target||!target.prompt||!target.prompt.trim()){
      S.fail('未在设定市场找到该设定的完整内容，请刷新后重试',404,'PRESET_NOT_FOUND');
    }
    const result=mutate(s=>{
      let persona=s.rolePersonas.find(p=>p.name===target.name&&p.prompt===target.prompt);
      if(!persona){
        S.apply(s,'rolePersona.save',{name:target.name,prompt:target.prompt,folderId:''});
        persona=s.rolePersonas.at(-1);
      }
      // The persona and its activation are persisted by the same SQLite transaction.
      const activatedMap=readActivatedMap();
      activatedMap[presetId]=code;
      setMeta(META_KEY,JSON.stringify(activatedMap));
      return {persona,activatedIds:Object.keys(activatedMap)};
    },{messages:false});
    if(services.runtime?.checkChatPersonas)services.runtime.checkChatPersonas(result.state);
    return json(res,200,stateResponse(req,read,{
      installationId,
      presetId,
      activated:true,
      activatedIds:result.value.activatedIds,
      persona:result.value.persona,
    }));
  }

  return {getPresetMarket,getBuiltinPreset,postBuiltinImport,postPresetMarketActivate};
}

module.exports={create,normalizeCatalogPayload};
