// SPDX-License-Identifier: MIT
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const {requestSignal}=require('./request-signal.cjs');
const AI=require('../providers.cjs');
const Jobs=require('../engine/scheduler.cjs');
const Models=require('../engine/models.cjs');
const Warehouse=require('../engine/voice-warehouse.cjs');
const Catalog=require('../engine/model-catalog.cjs');
const Registry=require('../engine/registry.cjs');
const Runtime=require('../engine/runtime.cjs');
const S=require('../state.cjs');
const Time=require('../engine/time.cjs');
const LocalModePolicy=require('../local-mode-policy.cjs');
const Receipts=require('./draft-receipts.cjs');
const fs=require('node:fs'),path=require('node:path');
const {voicePreviewFilename}=require('../media-retention.cjs');
function create(services){
  const {
    assertWritable,authorized,checkProviderUrls,dataDir,getRoleMessage,getMessageRole,getMessageSource,json,mutate,options,providerUrls,
    rate,rawBody,read,readMemoryContext,readMeta=read,stateResponse,
  }=services;
  const closeCatalog=dataDir?Catalog.openCache(dataDir):undefined;
  async function getEngineChatProgress(res,u){
    const role=S.role(readMeta(),S.text(u.searchParams.get('roleId'),100));
    const progress=services.runtime.chatProgress(role.id);
    if(progress.run_id)progress.snapshot=services.generations.get(progress.run_id);
    return json(res,200,progress);
  }
  async function getEngineLife(res,u){
    const s=options.lifePreview?read():readMeta(),roleId=S.text(u.searchParams.get('roleId'),100);
    if(services.localMode&&roleId&&s.roles.some(item=>item.id===roleId))services.runtime.ensureLocalSchedule(roleId);
    return json(res,200,require('../engine/life-panel.cjs').view(s,roleId,{preview:options.lifePreview}));
  }
  async function getEngineLifeAlbum(res,u,p){
    if(p.endsWith('/moments'))LocalModePolicy.assertRoute(services.localMode,'GET','/api/engine/life/moments');
    const roleId=S.text(u.searchParams.get('roleId'),100),month=u.searchParams.get('month')||'',day=u.searchParams.get('day')||'';
    const page=S.integer(Number(u.searchParams.get('page')??1),1,Number.MAX_SAFE_INTEGER);
    if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))S.fail('日期无效');
    if(day)S.date(day);
    const panel=require('../engine/life-panel.cjs'),s=readMeta();
    return json(res,200,p.endsWith('/album')?panel.album(s,roleId,{month,day,page}):panel.momentPage(s,roleId,{month,page}));
  }
  async function getEngineUsage(res,u){
    return json(res,200,require('../engine/usage.cjs').report(readMeta(),{range:u.searchParams.get('range')||'all',
      offset:S.integer(Number(u.searchParams.get('offset')??0),0,20000),limit:S.integer(Number(u.searchParams.get('limit')??500),0,500)}));
  }
  async function postEngineWorldbookPreview(res,b){
    const roleId=S.text(b.roleId,100),text=S.text(b.text,8000);
    const state=roleId?services.readChatContext(roleId):readMeta();
    const preview=await require('../engine/pipeline.cjs').previewWorldbook(state,roleId,text,dataDir);
    if(b.includeRecent===true){
      const {details}=require('../engine/usage.cjs'),recent=[],cutoff=Date.now()-90*86400000;
      for(const row of require('../engine/usage.cjs').logPage(state).rows){
        if(row.at<cutoff||!row.worldbook||roleId&&roleId!==row.worldbook.roleId)continue;
        const {worldbook}=details(row);
        if(worldbook)recent.push({at:row.at,model:row.model,success:row.success,worldbook});
        if(recent.length===10)break;
      }
      preview.recent=recent;
    }
    return json(res,200,preview);
  }
  async function getEngineSchedule(res,u){
    const s=readMeta(),roleId=S.role(s,S.text(u.searchParams.get('roleId'),100)).id;
    const day=u.searchParams.get('day')||'';
    if(day&&!/^\d{4}-\d{2}-\d{2}$/.test(day))S.fail('查看日期无效');
    const schedule=require('../engine/modules/schedule.cjs'),view=schedule.view(s,roleId,Date.now(),{day});
    if(services.localMode&&(!day||day===view.today))services.runtime.ensureLocalSchedule(roleId);
    return json(res,200,{view});
  }
  async function getEngineConfig(res){
    const s=readMeta(),ai=Models.sanitize(s.settings.ai);return json(res,200,{ai,builtinModels:require('../engine/builtin-source.cjs').builtinModels(ai.sources),catalog:require('../engine/model-catalog.cjs').catalog,modules:Registry.list(),settings:Object.fromEntries(Registry.modules.map(m=>[m.id,Registry.values(s,m.id)])),moduleErrors:Object.fromEntries(Registry.modules.map(m=>[m.id,s.engine.data[m.data]?.lastError||null])),schedule:s.engine.data.schedule||{days:{}},timezone:s.settings.timezone,usage:Runtime.usage(s)});
  }
  async function getEngineJobs(res,u){
    LocalModePolicy.assertRoute(services.localMode,'GET','/api/engine/jobs');
    const s=readMeta(),roleId=S.role(s,S.text(u.searchParams.get('roleId'),100)).id;
    return json(res,200,{jobs:Jobs.list(s,roleId,{includeHistory:u.searchParams.get('includeHistory')==='1'})});
  }
  async function getEngineJobsOverview(res){
    LocalModePolicy.assertRoute(services.localMode,'GET','/api/engine/jobs/overview');
    return json(res,200,{friends:Jobs.overview(readMeta())});
  }
  async function getEngineMemoryState(res,u){
    if(u.searchParams.get('scope')==='visible'){
      const query=S.text(u.searchParams.get('q')||'',200);
      const limit=S.integer(Number(u.searchParams.get('limit')??40),1,100);
      const offset=S.integer(Number(u.searchParams.get('offset')??0),0,Number.MAX_SAFE_INTEGER);
      return json(res,200,require('../engine/memory-store.cjs').searchVisible(dataDir,readMeta(),query,{limit,offset}));
    }
    const s=readMeta(),roleId=S.role(s,S.text(u.searchParams.get('roleId'),100)).id;
    const MS=require('../engine/memory-store.cjs');
    const status=S.enumOf(u.searchParams.get('status')||'active',['active','archived','all']);
    const query=S.text(u.searchParams.get('q')||'',200);
    const grouped=u.searchParams.has('group')&&S.enumOf(u.searchParams.get('group'),['month'])==='month';
    const requestedMonth=grouped?S.text(u.searchParams.get('month')||'',7):'';
    const limit=u.searchParams.has('limit')?S.integer(Number(u.searchParams.get('limit')),1,100):null;
    const offset=u.searchParams.has('offset')?S.integer(Number(u.searchParams.get('offset')),0,Number.MAX_SAFE_INTEGER):0;
    const page=MS.pageCards(dataDir,s,roleId,{status,query,grouped,requestedMonth,limit,offset});
    const profile=MS.getProfile(dataDir,s,roleId);
    if(!grouped&&limit===null)return json(res,200,{cards:page.cards,profile});
    return json(res,200,{...page,profile});
  }
  async function getEngineMemoryExport(res,u){
    const s=readMeta(),r=S.role(s,S.text(u.searchParams.get('roleId'),100));
    const payload=require('../engine/memory-store.cjs').exportLivingMemoryJson(dataDir,s,r.id,r.name);
    res.setHeader('X-Pipi-Memory-Count',String(payload.memory_count));
    res.setHeader('Content-Disposition',`attachment; filename="memory-${r.id.slice(0,8)}-${new Date().toISOString().slice(0,10)}.json"`);
    return json(res,200,payload);
  }
  async function postEngineMemoryImport(req,res,clientAddress,u){
    rate('api:'+clientAddress,30,60000);
    const MS=require('../engine/memory-store.cjs');
    const rawScopes=u.searchParams.get('scopes')||'';
    const masked=rawScopes==='mask',maxFile=128*1024*1024;
    const raw=await rawBody(req,maxFile+(masked?MS.MAX_IMPORT_ENTRIES+1:0));
    authorized(req,true);assertWritable();
    const mode=S.enumOf(u.searchParams.get('mode')||'preview',['preview','execute']);
    const format=S.enumOf(u.searchParams.get('format')||'json',['json','csv']);
    // A partial selection adds one 0/1 per preview group, then LF and the original file.
    const start=masked?raw.indexOf(10)+1:0;
    if(masked&&(!start||mode!=='execute'))S.fail('分组选择无效，请重新选择文件');
    if(raw.length-start>maxFile)S.fail('上传文件过大（上限 128 MB）',413);
    const rawText=raw.toString('utf8',start);
    if(mode==='preview'){
      return json(res,200,{preview:MS.previewImport(rawText,format)});
    }
    const roleId=S.role(readMeta(),S.text(u.searchParams.get('roleId'),100)).id;
    const includeArchived=u.searchParams.get('includeArchived')==='1';
    const duplicateStrategy=S.enumOf(u.searchParams.get('duplicateStrategy')||'skip',['skip','keep']);
    let selectedScopes=null,scopeMask;
    if(masked)scopeMask=raw.toString('latin1',0,start-1);
    else if(rawScopes.trim()){
      try{selectedScopes=JSON.parse(rawScopes);}catch{selectedScopes=rawScopes.split(',').map(x=>decodeURIComponent(x)).filter(Boolean);}
      if(!Array.isArray(selectedScopes))S.fail('分组选择无效，请重新选择文件');
    }
    const resImport=mutate(s=>MS.executeImport(dataDir,s,{roleId,rawInput:rawText,format,selectedScopes,scopeMask,includeArchived,duplicateStrategy}),{messages:false});
    return json(res,200,stateResponse(req,resImport.state,{result:resImport.value}));
  }
  async function postEngineModels(req,res,b){
    if(req.headers['sec-fetch-site']&&req.headers['x-pipi-model-page']!=='card-save')S.fail('模型页面已更新，请刷新页面后再保存',409,'PROVIDER_CONFIG_CHANGED');
    const result=mutate(s=>Models.save(s,b.ai,{checkSubmittedKeys:true}),{messages:false});return json(res,200,stateResponse(req,result.state));
  }
  async function postEngineModelsCard(req,res,b,clientAddress){
    const save=s=>Models.saveCard(s,b);
    if(b.source?.id==='pipi'&&b.kind==='chat'&&typeof b.source.key==='string'&&b.source.key.trim())
      return saveStation(req,res,clientAddress,{pipi:b.source.key},save,{allowUnverified:b.allowUnverified===true});
    const result=mutate(save,{messages:false});return json(res,200,stateResponse(req,result.state));
  }
  async function postEngineModelsAssign(req,res,b){
    const result=mutate(s=>Models.saveAssignments(s,b.assign),{messages:false});return json(res,200,stateResponse(req,result.state));
  }
  async function postEngineModelsStation(req,res,clientAddress,b){
    const unconfiguredGroups=[],purposeResults=[],lists={},expectedKeyRevisions=b.expectedKeyRevisions??{};
    const save=(s,preview=false)=>Models.configureStation(s,b.keys,{unconfiguredGroups:preview?[]:unconfiguredGroups,purposeResults:preview?[]:purposeResults,lists,expectedKeyRevisions});
    if(b.probe===true)return saveStation(req,res,clientAddress,b.keys,save,{unconfiguredGroups,purposeResults,lists,allowUnverified:b.allowUnverified===true});
    const result=mutate(s=>save(s),{messages:false});
    return json(res,200,stateResponse(req,result.state,{unconfiguredGroups,purposeResults}));
  }
  async function saveStation(req,res,clientAddress,keys,save,{unconfiguredGroups=[],purposeResults=[],lists={},allowUnverified=false}){
    const signal=requestSignal(req,res);
    rate('ai:'+clientAddress,40);
    const candidate=readMeta(),hadPrimary=Boolean(candidate.settings.ai.assign.chat);
    save(candidate,true);
    checkProviderUrls(candidate);
    const sources=Models.effectiveSources(candidate.settings.ai).filter(source=>source.builtin&&keys[source.id]?.trim());
    let chatChoices;
    const probeResults=await require('../engine/station-probe.cjs').probeStation(sources,{
      signal,request:options.stationProbeRequest,onList:(id,list)=>{lists[id]=list;},onChatList:list=>{chatChoices=list;}
    });
    checkAbort(signal);
    authorized(req,true);assertWritable();
    if(probeResults.some(item=>item.status==='error'))return json(res,422,{code:'STATION_PROBE_FAILED',error:'请检查标红的分组密钥',probeResults});
    if(!allowUnverified&&probeResults.some(item=>item.status==='warning'))return json(res,409,{code:'STATION_PROBE_WARNING',error:'有分组暂时无法验证',probeResults});
    const unverified=probeResults.some(item=>item.id==='pipi'&&item.status==='warning');
    const result=mutate(s=>{
      save(s);
      return Models.selectStationChat(s,chatChoices,{hadPrimary,unverified});
    },{messages:false});
    for(const group of probeResults){
      if(group.id==='pipi'){
        const id=result.state.settings.ai.assign.chat;
        const selected=result.state.settings.ai.models.find(m=>m.id===id);
        purposeResults.push({sourceId:group.id,purpose:'chat',kind:'chat',modelId:id,
          model:selected?.sourceId===group.id&&chatChoices?.some(item=>item.model===selected.model)?selected.model:'',
          status:result.value?'verified':id?'preserved':'missing'});
      }
      group.purposes=purposeResults.filter(row=>row.sourceId===group.id);
    }
    return json(res,200,stateResponse(req,result.state,{unconfiguredGroups,probeResults,purposeResults,
      ...(chatChoices&&{chatChoices,autoChatId:result.value})}));
  }
  async function postEngineModelsSourceDelete(req,res,b){
    const result=mutate(s=>Models.removeSource(s,b.sourceId,{expectedKeyRevisions:{[b.sourceId]:b.expectedKeyRevision}}),{messages:false});return json(res,200,stateResponse(req,result.state));
  }
  async function postEngineModelsList(res,clientAddress,b,req=res?.req){
    rate('ai:'+clientAddress,40);
    return json(res,200,{models:await Models.list(readMeta(),{...b,signal:requestSignal(req,res)},providerUrls)});
  }
  async function postEngineModelsMetadata(res,b){
    const sourceId=S.text(b.sourceId,100),source=Models.effectiveSources(readMeta().settings.ai).find(source=>source.id===sourceId);
    if(!source&&b.baseUrl===undefined)S.fail('找不到服务商',404,'NOT_FOUND');
    const baseUrl=source?.builtin||b.baseUrl===undefined?source.baseUrl:Models.providerBaseUrl(b.baseUrl);
    const kind=b.kind??'chat';
    const template=source?.builtin?source.template:b.template??source?.template;
    async function describe(item){
      if(!S.obj(item))S.fail('模型参数无效');
      const name=S.text(item.model,200);
      const timeoutSeconds=Models.defaultTimeoutSeconds({kind,model:name,protocol:item.protocol},{template});
      if(kind!=='chat'||!name.trim())return {timeoutSeconds};
      const maxContextTokens=item.maxContextTokens??0;
      if(!Number.isSafeInteger(maxContextTokens)||maxContextTokens<0||maxContextTokens>100000000)S.fail('对话容量超出允许范围');
      const info=await Catalog.metadata(name,{baseUrl,maxContextTokens,...(b.waitForCatalog===true&&{waitForRemote:true}),...(item.discovery!==undefined&&{discovery:item.discovery})});
      return {...info,timeoutSeconds};
    }
    // Two visible pages of twenty rows share one directory lookup. No provider request.
    if(b.models!==undefined){
      if(kind!=='chat'||!Array.isArray(b.models)||b.models.length>40)S.fail('一次最多读取 40 个对话模型');
      return json(res,200,{models:await Promise.all(b.models.map(describe))});
    }
    return json(res,200,await describe(b));
  }
  const activeTests=new Set();
  async function postEngineModelsTest(res,clientAddress,b,req=res?.req){
    rate('ai:'+clientAddress,40);
    const draft=readMeta();
    if(b.source!==undefined||b.model!==undefined){
      const {source,model}=b;
      if(!S.obj(source)||!S.obj(model)||model.sourceId!==source.id||model.id!==b.modelId)S.fail('待测试的模型和服务商不匹配');
      const ai=Models.sanitize(draft.settings.ai);
      const sources=[...ai.sources.filter(item=>item.id!==source.id),source];
      const models=[...ai.models.filter(item=>item.id!==model.id),model];
      Models.save(draft,{...ai,sources,models});
      checkProviderUrls(draft);
    }
    const receipt=Receipts.claim(services,'models.test',b,'test:');
    if(receipt.replayed){
      if(receipt.result?.ok)return json(res,200,{...receipt.result,replayed:true});
      if(receipt.result)S.fail('上次测试未成功，没有重复调用。请核对用量后再发起新测试。',409,'MODEL_TEST_FAILED');
      if(activeTests.has(b.requestId))S.fail('这次测试仍在进行，请稍候',409,'MODEL_TEST_BUSY');
      S.fail('上次测试结果未知，没有重复调用。请先核对用量。',409,'MODEL_TEST_UNKNOWN');
    }
    activeTests.add(b.requestId);
    let result;
    try{
      result=await require('../engine/model-test.cjs').testConnection(draft,b.modelId,{
        testMode:b.testMode,confirmPaidTest:b.confirmPaidTest,signal:requestSignal(req,res),onUsage:services.runtime.onUsage,
      });
    }catch(error){
      // The confirmation prompt is a local validation error, before any
      // provider call. Never release an accepted or ambiguous request.
      if(error.code==='PAID_TEST_CONFIRMATION_REQUIRED'&&b.confirmPaidTest!==true)receipt.rejectUnconfirmed();
      else receipt.finish({ok:false});
      throw error;
    }finally{activeTests.delete(b.requestId);}
    // Keep the outcome, never test media, model output or credentials.
    const {kind,modelId,testMode,width,height,listed,ready,dimensions}=result;
    receipt.finish({ok:true,kind,modelId,testMode,width,height,listed,ready,dimensions});
    return json(res,200,result);
  }
  function assertScheduleWritable(){
    if(options.phoneProfile)S.fail('配对日程仅可在服务器修改',403,'PHONE_PAIRED');
  }
  async function postEngineModules(req,res,b){
    const id=S.text(b.id,100);
    if(id==='schedule')assertScheduleWritable();
    LocalModePolicy.assertModuleUpdate(options?.phoneProfile,id);
    const result=mutate(s=>{
      Registry.apply(s,id,b.values);
    },{messages:false});
    return json(res,200,stateResponse(req,result.state));
  }
  function getVoiceWarehouse(res){
    return json(res,200,Warehouse.list(readMeta()));
  }
  function writeVoiceWarehouse(res,method,body,id){
    const result=mutate(s=>method==='DELETE'?Warehouse.remove(s,id):Warehouse.save(s,body,id),{messages:false});
    const {voices}=Warehouse.list(result.state);
    const voice=voices.find(row=>row.id===result.value);
    return json(res,200,{ok:true,voice,voices});
  }
  // Voice previews are short, fixed clips: synthesize once, then keep the clip on disk so
  // every later 试听 plays the saved clip without another paid synthesis. A changed
  // channel/model/voice/key produces a different key and therefore a fresh clip.
  const voicePreviews=new Map(),voicePreviewText='你好，很高兴认识你。';
  const voicePreviewDir=dataDir?path.join(dataDir,'voice-previews'):'';
  let voicePreviewGeneration=0;
  function clearVoicePreviews(olderThan=Infinity){
    const removed={count:0,bytes:0};
    if(olderThan===Infinity){voicePreviewGeneration++;voicePreviews.clear();}
    if(!voicePreviewDir||!fs.lstatSync(voicePreviewDir,{throwIfNoEntry:false})?.isDirectory())return removed;
    const cachedKeys=new Map([...voicePreviews.keys()].map(key=>[voicePreviewFile(key),key]));
    for(const entry of fs.readdirSync(voicePreviewDir,{withFileTypes:true})){
      if(!entry.isFile()||!voicePreviewFilename.test(entry.name))continue;
      const file=path.join(voicePreviewDir,entry.name),info=fs.lstatSync(file,{throwIfNoEntry:false});
      if(!info?.isFile()||info.mtimeMs>olderThan)continue;
      try{fs.unlinkSync(file);voicePreviews.delete(cachedKeys.get(file));removed.count++;removed.bytes+=info.size;}
      catch(error){services.logger?.warn('清理音色试听缓存失败',error.code);}
    }
    if(removed.count)services.invalidateStorageUsage?.();
    return removed;
  }
  function voicePreviewKey(state,voiceId){
    const ai=state.settings.ai||{},model=(ai.models||[]).find(m=>m.id===ai.assign?.tts);
    const source=(ai.sources||[]).find(s=>s.id===model?.sourceId);
    const keyHash=source?.key?require('node:crypto').createHash('sha256').update(String(source.key)).digest('hex').slice(0,16):'';
    return [model?.id||'',model?.model||'',source?.id||'',source?.baseUrl||'',source?.keyRevision||'',keyHash,
      source?.template||'',source?.protocol||'',model?.voice||'',JSON.stringify(model?.extraBody||null),voiceId].join('|');
  }
  function voicePreviewFile(key){
    return voicePreviewDir?path.join(voicePreviewDir,require('node:crypto').createHash('sha256').update(key).digest('hex')+'.json'):'';
  }
  function readStoredPreview(key){
    const file=voicePreviewFile(key);if(!file)return '';
    try{const data=JSON.parse(fs.readFileSync(file,'utf8'));return data&&data.key===key&&typeof data.audio==='string'?data.audio:'';}catch{return '';}
  }
  function storePreview(key,audio){
    const file=voicePreviewFile(key);if(!file)return;
    try{
      fs.mkdirSync(voicePreviewDir,{recursive:true});
      fs.writeFileSync(file,JSON.stringify({key,audio,at:Date.now()}));
      services.invalidateStorageUsage?.();
      const files=fs.readdirSync(voicePreviewDir,{withFileTypes:true}).filter(entry=>entry.isFile()&&voicePreviewFilename.test(entry.name)).map(entry=>entry.name);
      if(files.length>200)files.map(name=>({name,at:fs.statSync(path.join(voicePreviewDir,name)).mtimeMs})).sort((a,b)=>a.at-b.at).slice(0,files.length-200).forEach(({name})=>{try{fs.unlinkSync(path.join(voicePreviewDir,name));}catch{}});
    }catch{}
  }
  function voicePreviewAudio(state,voiceId){
    const key=voicePreviewKey(state,voiceId),hit=voicePreviews.get(key);
    if(hit)return hit;
    if(voicePreviews.size>=16)voicePreviews.delete(voicePreviews.keys().next().value);
    const stored=readStoredPreview(key);
    if(stored){const cached=Promise.resolve(stored);voicePreviews.set(key,cached);return cached;}
    const Voice=require('../engine/modules/voice.cjs');
    const generation=voicePreviewGeneration;
    const promise=Voice.previewVoice(state,{voiceId},{text:voicePreviewText,onUsage:services.runtime.onUsage})
      .then(preview=>{if(generation===voicePreviewGeneration)storePreview(key,preview.audio);return preview.audio;});
    voicePreviews.set(key,promise);
    promise.catch(()=>{if(voicePreviews.get(key)===promise)voicePreviews.delete(key);});
    return promise;
  }
  async function postEngineVoices(res,clientAddress,b){
    rate('ai:'+clientAddress,40);
    if(b.preview===true){
      let state=readMeta(),voiceId;
      if(b.warehouseVoiceId!==undefined||b.sourceId!==undefined){
        ({state,voiceId}=Warehouse.preview(state,b));
      }else{
        voiceId=S.text(b.voiceId,200);
        if(!b.modelId||b.modelId!==state.settings.ai?.assign?.tts)S.fail('语音模型已变化，请重新选择音色',409,'VOICE_MODEL_CHANGED');
      }
      const Voice=require('../engine/modules/voice.cjs');
      if(!Voice.availability(state).modelReady)S.fail('请先配置发语音模型',422,'PROVIDER_UNCONFIGURED');
      return json(res,200,{audio:await voicePreviewAudio(state,voiceId)});
    }
    const voiceType=S.enumOf(b.voiceType||'all',['all','personal','default']);
    const search=S.text(b.search||'',100);
    const sourceId=b.sourceId===undefined?'':S.text(b.sourceId,120);
    return json(res,200,await AI.listSpeechVoices(readMeta(),{voiceType,search,sourceId}));
  }
  async function postEngineLife(res,clientAddress,b){
    if(b.action==='saveConfiguration'&&['schedule','profile'].some(key=>Object.hasOwn(b.sections||{},key)))assertScheduleWritable();
    LocalModePolicy.assertLifeAction(services.localMode,b.action);
    LocalModePolicy.assertLifeConfiguration(options?.phoneProfile,b);
    const panel=require('../engine/life-panel.cjs'),ctx={getState:read,mutate,runtime:services.runtime,dataDir,preview:options.lifePreview};
    if(!options.lifePreview||['saveInteraction','saveMoments'].includes(b.action))return json(res,200,await panel.act(b,ctx));
    rate('ai:'+clientAddress,40);
    const background=b.action==='evaluateMoments';
    if(!background&&services.inFlight-services.backgroundInFlight+services.runtime.active>=8)S.fail('模型服务正忙，请稍后再试',429,'PROVIDER_BUSY');
    services.inFlight++;if(background)services.backgroundInFlight++;
    try{return json(res,200,await panel.act(b,ctx));}
    finally{services.inFlight--;if(background)services.backgroundInFlight--;}
  }
  async function postEngineSchedule(req,res,clientAddress,b){
    const roleId=S.role(readMeta(),S.text(b.roleId,100)).id;
    const action=S.enumOf(b.action||'generate',['generate','generateProfile','describeOutfit','identifyWardrobe','refreshWeather','save','saveProfile','restoreProfileBackup','saveSettings','addWardrobe','updateWardrobe','importWardrobe','removeWardrobe','collectOutfit','savePromise','completePromise','cancelPromise','saveUserEvent','completeUserEvent','removeUserEvent','saveEvent','completeEvent','cancelEvent']);
    const sched=require('../engine/modules/schedule.cjs');
    if(!['describeOutfit','identifyWardrobe','addWardrobe','updateWardrobe','importWardrobe','removeWardrobe','collectOutfit'].includes(action))assertScheduleWritable();
    if(!['generate','generateProfile','describeOutfit','identifyWardrobe','refreshWeather'].includes(action)){
      let deletion;
      const result=mutate(s=>{
        S.role(s,roleId);
        const data=s.engine.data.schedule;
        function saveRecord(key,input,save){
          if(!S.obj(input))S.fail('日程记录格式无效');
          const draft=!input.id?Receipts.draft(services,action,b.requestId,input,roleId):null;
          if(draft?.replayed){
            if(!draft.prior)return null;
            const {id}=draft.prior;
            return data[key]?.[roleId]?.find(row=>row.id===id)??{id,deleted:true};
          }
          const record=save(s,roleId,input);
          draft?.save({id:record.id});
          return record;
        }
        function removeRecord(key,id,label,remove){
          const lists=data[key]||{},receipt=Receipts.removal(services,key,id);
          const owner=Object.keys(lists).find(rid=>lists[rid].some(item=>item.id===id));
          Receipts.checkOwner(owner??receipt.prior?.roleId,roleId,label);
          if(!owner){
            deletion={deleted:true,alreadyDeleted:true};
            return lists[roleId]||[];
          }
          const remaining=remove(s,roleId,id);
          if(!receipt.replayed)receipt.save({roleId});
          deletion={deleted:true};
          return remaining;
        }
        switch(action){
          case 'save':{
            if(!Array.isArray(b.slots)||!b.slots.every(S.obj))S.fail('日程时段列表无效');
            const slots=b.slots.map(({startAt,endAt,outfitSnapshot,outfitId,...slot})=>slot);
            return sched.saveEditedPlan(s,roleId,{outfit:b.outfit,mood:b.mood,slots});
          }
          case 'saveProfile':return sched.saveProfile(s,roleId,b.profile);
          case 'restoreProfileBackup':return sched.restoreProfileBackup(s,roleId,S.integer(b.index,0,10000));
          case 'saveSettings':{
            if(!S.obj(b.settings))S.fail('日程设置格式无效');
            if(b.settings.city!==undefined&&S.role(s,roleId).rolePersonaId&&b.settings.city!==S.role(s,roleId).city)
              S.fail('请在设定仓库编辑当前人设卡的地区。',409,'PERSONA_MANAGED');
            return sched.saveSettings(s,roleId,b.settings);
          }
          case 'addWardrobe':case 'updateWardrobe':{
            if(!S.obj(b.item))S.fail('穿搭资料格式无效');
            const id=action==='updateWardrobe'?S.text(b.itemId,100).trim():undefined;
            if(action==='updateWardrobe'&&!id)S.fail('请指定要修改的穿搭');
            return sched.addWardrobeItem(s,roleId,{...b.item,id},{dataDir});
          }
          case 'importWardrobe':return sched.importWardrobe(s,roleId,b.items,{dataDir});
          case 'removeWardrobe':return removeRecord('wardrobes',S.text(b.itemId,100),'穿搭',sched.removeWardrobeItem);
          case 'collectOutfit':return sched.collectTodayOutfit(s,roleId,S.enumOf(b.kind||'outdoor',['outdoor','home','sleepwear','sports']));
          case 'savePromise':return saveRecord('promises',b.promise,()=>sched.savePromise(s,roleId,b.promise,Date.now(),{localMode:services.localMode}));
          case 'completePromise':case 'cancelPromise':return sched.markPromiseStatus(s,roleId,S.text(b.id,100),action==='completePromise'?'done':'cancelled','',Date.now(),{localMode:services.localMode});
          case 'saveUserEvent':return saveRecord('userEvents',b.event,sched.saveUserEvent);
          case 'completeUserEvent':return sched.markUserEventStatus(s,roleId,S.text(b.id,100),'done');
          case 'removeUserEvent':return removeRecord('userEvents',S.text(b.id,100),'事项',sched.removeUserEvent);
          case 'saveEvent':return saveRecord('events',b.event,sched.saveEvent);
          case 'completeEvent':case 'cancelEvent':{
            const event=s.engine.data.schedule.events?.[roleId]?.find(x=>x.id===S.text(b.id,100));
            if(!event)S.fail('事件不存在',404,'NOT_FOUND');
            return sched.saveEvent(s,roleId,{...event,status:action==='completeEvent'?'done':'cancelled'});
          }
        }
      },{messages:false});
      return json(res,200,stateResponse(req,result.state,{...deletion,result:result.value,view:sched.view(result.state,roleId)}));
    }
    rate('ai:'+clientAddress,40);S.chatAllowed(S.role(readMeta(),roleId));
    const background=['generate','generateProfile','refreshWeather'].includes(action);
    if(!background&&services.inFlight-services.backgroundInFlight+services.runtime.active>=8)S.fail('模型服务正忙，请稍后再试',429,'PROVIDER_BUSY');
    services.inFlight++;if(background)services.backgroundInFlight++;
    try{
      const schedReader=action==='generate'&&services.readChatContext?()=>services.readChatContext(roleId):readMeta;
      const opts={mutate,getState:schedReader,roleId,onUsage:services.runtime.onUsage,scope:dataDir,dataDir,getMessageSource};
      let value;
      if(background){
        const request=action==='generate'?{force:b.fillMissing!==true,fillMissing:b.fillMissing===true,extra:S.text(b.extra||'',2000),outfitId:S.text(b.outfitId||'',100)}:{};
        value=await services.runtime.runBackground(child=>{
          const current=schedReader(),options={...opts,...request,...child};
          if(action==='generate')return sched.generateForRole(current,options);
          if(action==='generateProfile')return sched.generateProfile(current,options);
          return sched.refreshWeather(current,options);
        },{key:'manual-schedule:'+JSON.stringify([roleId,action,request]),roleId,requireRole:true});
      }
      if(action==='describeOutfit')value=await require('../engine/schedule-wardrobe.cjs').identifyImage(readMeta(),{...opts,dataUri:b.image,dataDir});
      if(action==='identifyWardrobe')value=await require('../engine/schedule-wardrobe.cjs').identifyImage(readMeta(),{...opts,dataUri:b.image,dataDir,persistImage:false});
      const current=readMeta();
      return json(res,200,stateResponse(req,read,{[['describeOutfit','identifyWardrobe'].includes(action)?'item':'result']:value,view:sched.view(current,roleId)}));
    }finally{services.inFlight--;if(background)services.backgroundInFlight--;}
  }
  async function postEngineMemory(req,res,b){
    const roleId=S.role(readMeta(),S.text(b.roleId,100)).id;
    const action=S.enumOf(b.action||'recall',['add','update','toggleLock','restore','delete','saveProfile','recall','consolidate']);
    const MS=require('../engine/memory-store.cjs'),Mem=require('../engine/modules/memory.cjs');
    if(action==='add'){
      const content=S.text(b.content,2000).trim();if(!content)S.fail('记忆内容不能为空');
      let created=false;
      const result=mutate(s=>{
        const draft=Receipts.manualMemory(services,b);
        if(draft?.replayed){
          if(!draft.prior)return {card:null};
          const {createdId}=draft.prior;
          return {createdId,card:MS.getCard(dataDir,s,roleId,createdId)};
        }
        const card=MS.upsertCard(dataDir,s,roleId,{content,memoryType:S.text(b.memoryType||'FACT',40),importance:MS.clampImportance(b.importance,0.7),locked:Boolean(b.locked),lockSource:'manual',origin:'manual'});
        draft?.save({createdId:card.id});
        created=true;
        return {card,createdId:card.id};
      },{messages:false});
      if(created)void Mem.reindexEdit(services,result.value.card).catch(()=>{});
      return json(res,200,stateResponse(req,result.state,result.value));
    }
    if(action==='update'){
      const id=S.text(b.id,100),content=S.text(b.content,2000).trim();if(!content)S.fail('记忆内容不能为空');
      let changed=false;
      const result=mutate(s=>{
        const card=MS.getCard(dataDir,s,roleId,id);if(!card)S.fail('记忆不存在',404,'NOT_FOUND');
        changed=card.content!==content;
        return MS.upsertCard(dataDir,s,roleId,{...card,content,summary:content,memoryType:b.memoryType??card.memoryType,updatedAt:Date.now()});
      },{messages:false});
      if(changed)void Mem.reindexEdit(services,result.value).catch(()=>{}); // optional, retain text search on failure
      return json(res,200,stateResponse(req,result.state,{card:result.value}));
    }
    if(action==='restore'){
      const id=S.text(b.id,100);
      const result=mutate(s=>{const card=MS.setCardStatus(dataDir,s,roleId,id,{status:'active'});if(!card)S.fail('记忆不存在',404,'NOT_FOUND');return card;},{messages:false});
      return json(res,200,stateResponse(req,result.state,{card:result.value}));
    }
    if(action==='toggleLock'){
      const id=S.text(b.id,100);
      const result=mutate(s=>{
        const card=MS.getCard(dataDir,s,roleId,id);
        if(!card)Receipts.checkOwner(MS.cardOwner(dataDir,s,id),roleId,'记忆');
        if(card.locked===b.locked)return card;
        if(typeof b.locked!=='boolean'||b.expectedUpdatedAt!==card.updatedAt)
          S.fail('记忆已变化，请刷新后再锁定或解锁',409,'EDIT_CONFLICT');
        return MS.setCardStatus(dataDir,s,roleId,id,{locked:b.locked});
      },{messages:false});
      return json(res,200,stateResponse(req,result.state,{card:result.value}));
    }
    if(action==='delete'){
      const id=S.text(b.id,100);
      const result=mutate(s=>{
        if(!b.archive)return Receipts.deleteMemory(services,s,roleId,id);
        Receipts.checkOwner(MS.cardOwner(dataDir,s,id),roleId,'记忆');
        return {deleted:MS.setCardStatus(dataDir,s,roleId,id,{status:'archived'})};
      },{messages:false});
      return json(res,200,stateResponse(req,result.state,result.value));
    }
    if(action==='saveProfile'){
      const result=mutate(s=>MS.saveProfile(dataDir,s,roleId,b.profile,Date.now(),true),{messages:false});
      return json(res,200,stateResponse(req,result.state,{profile:result.value}));
    }
    if(action==='recall'){
      const out=await Mem.recallForPrompt(readMeta(),roleId,S.text(b.query||'',300),{dataDir,getState:readMeta,getRoleMessage,getMessageRole,getMessageSource,onUsage:services.runtime.onUsage});
      return json(res,200,{cards:out.cards,profile:out.profile});
    }
    if(action==='consolidate'){
      const result=mutate(s=>Mem.consolidateAndDecay(s,roleId,{dataDir}),{messages:false});
      return json(res,200,stateResponse(req,result.state,{archivedCount:result.value}));
    }
  }
  async function postEngineMemoryExtract(req,res,clientAddress,b){
    rate('ai:'+clientAddress,40);
    const roleId=S.text(b.roleId,100);S.chatAllowed(S.role(readMeta(),roleId));
    services.inFlight++;services.backgroundInFlight++;
    try{
      const added=await services.runtime.runBackground(child=>require('../engine/modules/memory.cjs').extractForRole({getState:readMeta,initialState:readMemoryContext(roleId),getRoleMessage,roleId,dataDir,onUsage:services.runtime.onUsage,manual:true,...child}),{key:'manual-memory:'+roleId,roleId,requireRole:true,maintenance:true});
      return json(res,200,stateResponse(req,read,{added}));
    }finally{services.inFlight--;services.backgroundInFlight--;}
  }
  async function postEngineTimezone(req,res,b){
    const timezone=Time.validateTimezone(b.timezone),result=mutate(s=>{s.settings.timezone=timezone;Jobs.rescheduleTimezone(s);},{messages:false});
    return json(res,200,stateResponse(req,result.state));
  }
  async function postEngineJobsSave(req,res,b){
    LocalModePolicy.assertRoute(services.localMode,'POST','/api/engine/jobs/save');
    const roleId=S.text(b.roleId,100),id=b.id===undefined?null:S.text(b.id,100);
    const result=mutate(s=>{
      S.chatAllowed(S.role(s,roleId));
      const reminder={note:b.note,schedule:b.schedule};
      if(id!==null)return Jobs.edit(s,roleId,id,reminder);
      const receipt=Receipts.claim(services,'jobs.save',b,'job:');
      if(receipt.replayed)return s.engine.jobs.find(j=>j.id===receipt.result?.id)??null;
      const job=Jobs.add(s,roleId,{...reminder,userRequested:true,requestId:b.requestId});
      receipt.finish({id:job.id,createdAt:job.createdAt,nextAt:job.nextAt});
      return job;
    },{messages:false});
    return json(res,200,stateResponse(req,result.state,{job:result.value}));
  }
  async function postEngineJobsDelete(req,res,b){
    LocalModePolicy.assertRoute(services.localMode,'POST','/api/engine/jobs/delete');
    const roleId=S.text(b.roleId,100),id=S.text(b.id,100),result=mutate(s=>Jobs.remove(s,roleId,id),{messages:false});services.runtime.cancelJob(id);
    return json(res,200,stateResponse(req,read));
  }
  async function postEngineTyping(res,b){
    const r=S.role(readMeta(),S.text(b.roleId,100));S.chatAllowed(r);
    if(b.active===false)services.runtime.userStoppedTyping(r.id,b);else services.runtime.userTyping(r.id,b);
    return json(res,200,{ok:true});
  }
  async function postEngineChatCancel(req,res,b){
    const role=S.role(readMeta(),S.text(b.roleId,100));
    const cancelled=services.runtime.cancelSlowChat(role.id,b.startedAt);
    return json(res,200,stateResponse(req,read,{cancelled}));
  }
  async function postProvidersTest(res,clientAddress,b){
    rate('ai:'+clientAddress,40);
          return json(res,200,await AI.test(readMeta(),b.capability,{onUsage:services.runtime.onUsage}));
  }
  async function postProvidersModels(res,clientAddress,b){
    rate('ai:'+clientAddress,40);
          return json(res,200,{
            models:await AI.models(readMeta(),b.capability)
          });
  }
  async function postLedgerRecognize(res,clientAddress,b){
    rate('ai:'+clientAddress,40);
          return json(res,200,{
            drafts:await AI.recognize(readMeta(),S.image(b.image,false),{getState:readMeta,onUsage:services.runtime.onUsage,dataDir})
          });
  }
  return {
    closeCatalog,clearVoicePreviews,
    getEngineChatProgress,getEngineLife,getEngineLifeAlbum,getEngineUsage,getEngineSchedule,postEngineWorldbookPreview,
    getEngineConfig,getEngineJobs,getEngineJobsOverview,getEngineMemoryState,getEngineMemoryExport,
    postEngineMemoryImport,postEngineModels,postEngineModelsCard,postEngineModelsAssign,
    postEngineModelsStation,postEngineModelsSourceDelete,postEngineModelsList,postEngineModelsMetadata,
    postEngineModelsTest,postEngineModules,postEngineVoices,getVoiceWarehouse,writeVoiceWarehouse,postEngineLife,postEngineSchedule,
    postEngineMemory,postEngineMemoryExtract,postEngineTimezone,postEngineJobsSave,postEngineJobsDelete,
    postEngineTyping,postEngineChatCancel,postProvidersTest,postProvidersModels,postLedgerRecognize,
  };
}
module.exports={create};
