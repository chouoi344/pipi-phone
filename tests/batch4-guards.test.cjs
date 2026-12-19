// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),Models=require('../lib/engine/models.cjs');
const {RECOMMENDED_CHAT_MODEL:recommended}=require('../lib/engine/builtin-source.cjs');
const Routes=require('../lib/routes/engine.cjs'),Panel=require('../lib/engine/life-panel.cjs');
const Chat=require('../public/chat-readiness.js'),Cache=require('../public/local-cache.js');
const model=(id,sourceId='pipi',name=id)=>({id,sourceId,model:name,kind:'chat',enabled:true,capabilities:['text'],maxContextTokens:0});
const source=()=>({id:'other',baseUrl:'https://other.invalid/v1',key:'FAKE-OTHER',name:'其他站',kinds:['chat']});
const chatList=[{id:'gpt-4o-mini'},{id:recommended,context_length:65536,supports_vision:true,private:'NOT_FOR_UI'}];
function fixture(answer=()=>({data:chatList})){
  let state=S.initial();const calls=[];
  const routes=Routes.create({
    options:{stationProbeRequest:async(config,path,options)=>{
      calls.push([config.id,path,options.method,options.body]);return answer(config);
    }},authorized(){},assertWritable(){},checkProviderUrls(){},rate(){},readMeta:()=>structuredClone(state),
    mutate:fn=>{const draft=structuredClone(state),value=fn(draft);state=draft;return {state,value};},
    json:(_,status,body)=>({status,body}),stateResponse:(_,state,extra)=>({ai:Models.sanitize(state.settings.ai),...extra})
  });
  function request(extra={}){
    const revision=Models.sanitize(state.settings.ai).sources.find(item=>item.id==='pipi').keyRevision;
    return routes.postEngineModelsStation({},null,'local',{keys:{pipi:'FAKE-CHAT'},expectedKeyRevisions:{pipi:revision},probe:true,...extra});
  }
  return {get s(){return state;},calls,request,routes};
}
test.beforeEach(t=>{
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  t.mock.method(require('../lib/providers.cjs'),'request',async()=>assert.fail('禁止真实请求'));
  for(const key of ['PIPI_CHAT_MODEL','PIPI_SOURCE_URL'])assert.ok(!process.env[key]);
});
test('新建及老资料缺字段默认双开，编辑保留明确关闭，仓库切换保留手写内容',()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'小夏',prompt:'住在海边',bio:'作家',wechatId:'summer',patText:'肩膀'});
  const r=s.roles[0],panel=()=>Panel.view(s,r.id);
  assert.deepEqual([r.outreachEnabled,r.momentsAutoEnabled,panel().interaction.settings.enabled,panel().moments.settings.enabled],[true,true,true,true]);
  assert.equal(panel().role.prompt,'住在海边');
  S.apply(s,'rolePersona.save',{name:'南方',prompt:'生活在南方'});
  S.apply(s,'role.save',{id:r.id,rolePersonaId:s.rolePersonas[0].id,outreachEnabled:true,momentsAutoEnabled:false});
  assert.equal(panel().role.rolePersonaId,s.rolePersonas[0].id);assert.equal(panel().role.prompt,'住在海边');
  S.apply(s,'role.save',{id:r.id,rolePersonaId:'',name:'改名'});
  assert.deepEqual([s.roles[0].outreachEnabled,s.roles[0].momentsAutoEnabled,panel().role.prompt],[true,false,'住在海边']);
  delete s.roles[0].outreachEnabled;delete s.roles[0].momentsAutoEnabled;S.apply(s,'role.save',{id:r.id,bio:'更新'});
  assert.deepEqual([s.roles[0].outreachEnabled,s.roles[0].momentsAutoEnabled],[true,true]);
});
test('仅一次 GET 复用推荐、识图和容量，真实保存，列表不透传上游额外字段',async()=>{
  const f=fixture(),{status,body}=await f.request();
  assert.equal(status,200);assert.deepEqual(f.calls,[['pipi','/models','GET',undefined]]);
  assert.deepEqual(body.chatChoices.map(m=>m.model),[recommended,'gpt-4o-mini']);
  assert.doesNotMatch(JSON.stringify(body),/NOT_FOR_UI|FAKE-CHAT/);
  const saved=Models.resolve(f.s);
  assert.equal(saved.id,body.autoChatId);assert.equal(saved.model,recommended);assert.equal(saved.maxContextTokens,65536);
  assert.ok(saved.capabilities.includes('image'));assert.equal(saved.key,'FAKE-CHAT');
  assert.deepEqual(body.ai.assign.chatSelections,[saved.id]);assert.deepEqual(body.ai.assign.chatFallbacks,[]);
  const before=structuredClone(f.s.settings.ai);
  assert.equal((await f.request()).body.autoChatId,'');assert.deepEqual(f.s.settings.ai,before);
});
test('无推荐时保留列表次序，过滤停用、非对话、不可用、错误分组和无效 ID',async()=>{
  const f=fixture(()=>({data:[{id:'gpt-image-2.5-sunburst'},'tts-1','breeze-tts-2',{id:'embedding-x',kind:'embedding'},'mimo-v2.5-asr','jev-latest',
    {id:'unknown',kind:'rerank'},{id:'gemini-wrong',output_modalities:['image']},{id:'gemini-old',enabled:false},{id:'gemini-hidden',available:false},
    {id:'a'.repeat(201)},'','  ','first-chat','first-chat','second-chat']}));
  const {body}=await f.request();
  assert.deepEqual(body.chatChoices.map(m=>m.model),['first-chat','second-chat']);assert.equal(Models.resolve(f.s).model,'first-chat');
});
test('沿用已经手填的同名型号与参数，不重复建模或调整备用顺序',async()=>{
  const f=fixture(),ai=f.s.settings.ai;
  ai.models.push({...model('manual','pipi',recommended),maxContextTokens:4123,temperature:0.35},model('backup'));
  ai.assign.chatFallbacks=['backup'];
  await f.request();
  assert.equal(Models.resolve(f.s).id,'manual');assert.equal(Models.resolve(f.s).maxContextTokens,4123);
  assert.equal(f.s.settings.ai.models.length,2);assert.equal(f.s.settings.ai.models[0].temperature,0.35);
  assert.deepEqual(f.s.settings.ai.assign.chatFallbacks,['backup']);
});
test('只有停用型号或备用型号可选时不擅自改为主模型',async()=>{
  const f=fixture(),ai=f.s.settings.ai;
  ai.models.push({...model('off','pipi',recommended),enabled:false},model('backup','pipi','gpt-4o-mini'));
  ai.assign.chatFallbacks=['backup'];const {body}=await f.request();
  assert.equal(body.autoChatId,'');assert.equal(body.ai.assign.chat,'');assert.equal(body.ai.models[0].enabled,false);
  assert.deepEqual(body.ai.assign.chatFallbacks,['backup']);assert.equal(Models.hasReadyChatModel(f.s),false);
  await assert.rejects(Models.resolveChat(f.s),{code:'PROVIDER_UNCONFIGURED'});
});
for(const [name,site,enabled] of [['其他站','other',true],['手填','pipi',true],['停用','pipi',false]]){
  test(name+'的已有主模型不被内置站覆盖',async()=>{
    const f=fixture(),ai=f.s.settings.ai;ai.sources.push(source());
    ai.models.push({...model('existing',site),enabled},model('backup','other'));
    Object.assign(ai.assign,{chat:'existing',chatSelections:['existing'],chatFallbacks:['backup']});
    const {body}=await f.request();
    assert.equal(body.autoChatId,'');assert.deepEqual(body.ai.assign,ai.assign);assert.equal(body.ai.models.length,2);
    assert.equal(body.ai.models[0].enabled,enabled);assert.equal(Models.hasReadyChatModel(f.s),enabled&&site==='other');
    if(site==='pipi'&&enabled){
      assert.equal(Chat.status(body.ai).reason,'unlisted');
      Models.saveAssignments(f.s,{chat:'existing'});assert.equal(Models.hasReadyChatModel(f.s),false);
      await f.routes.postEngineModelsAssign({},null,{assign:{chat:'existing'}});
      assert.equal(f.s.settings.ai.assign.chat,'existing');
    }
  });
}
test('主模型不在密钥的可用列表中时保留选择，只在同型号重新可用后恢复就绪',async()=>{
  let available=false;const f=fixture(()=>({data:available?[...chatList,'custom']:chatList})),ai=f.s.settings.ai;
  ai.models.push(model('custom'));ai.assign.chat='custom';
  assert.equal(Chat.status((await f.request()).body.ai).reason,'unlisted');
  available=true;assert.equal(Chat.status((await f.request()).body.ai).ready,true);
  assert.equal(f.s.settings.ai.assign.chat,'custom');
});
test('列表在途时另一个页面选主，返回后仍保留后来选择。过期切换不能覆盖新选择',async()=>{
  const deferred=Promise.withResolvers(),f=fixture(()=>deferred.promise),ai=f.s.settings.ai;
  ai.sources.push(source());ai.models.push(model('custom','other'));
  const request=f.request();assert.equal(f.calls.length,1);
  Models.saveAssignments(f.s,{chat:'custom'});deferred.resolve({data:chatList});
  const {body}=await request;assert.equal(body.autoChatId,'');assert.equal(body.ai.assign.chat,'custom');
  Models.saveCard(f.s,{source:{id:'pipi'},kind:'chat',expectedExisting:true,expectedChat:'',
    assign:{chat:'new'},updates:[['new',model('new')]]});
  assert.equal(f.s.settings.ai.assign.chat,'custom');
});
test('卡片更新同样验证，旧密钥的列表返回时不写入新密钥或模型',async()=>{
  const f=fixture(),source=Models.sanitize(f.s.settings.ai).sources[0];
  const card={source:{id:'pipi',key:'FAKE-CHAT'},kind:'chat',expectedExisting:true,expectedBaseUrl:source.baseUrl,
    expectedKeyRevision:source.keyRevision,assign:{},updates:[]};
  const result=await f.routes.postEngineModelsCard({},null,card,'local');
  assert.equal(result.status,200);assert.equal(Models.resolve(f.s).model,recommended);
  assert.equal(result.body.autoChatId,result.body.ai.assign.chat);
  const deferred=Promise.withResolvers(),race=fixture(()=>deferred.promise),request=race.request();
  Models.configureStation(race.s,{pipi:'FAKE-OTHER'});deferred.resolve({data:chatList});
  await assert.rejects(request,{code:'PROVIDER_KEY_CHANGED'});
  assert.equal(race.s.settings.ai.sources[0].key,'FAKE-OTHER');assert.equal(race.s.settings.ai.assign.chat,'');
});
for(const [name,answer,code] of [
  ['空列表',()=>({data:[]}),'EMPTY_LIST'],['非聊天',()=>({data:['breeze-tts-2','gpt-image-2']}),'WRONG_GROUP'],
  ['密钥失效',()=>{throw Object.assign(Error(),{upstreamStatus:401});},'INVALID_KEY'],
  ['无权限',()=>({error:{code:403}}),'GROUP_FORBIDDEN'],
  ['网络错误',()=>{throw Error('模拟断网');},'UNVERIFIED'],['列表缺失',()=>({}),'UNVERIFIED']
])test(name+'不会误报成功、保存或丢失已有配置',async()=>{
  const f=fixture(answer),before=structuredClone(f.s),result=await f.request();
  assert.equal(result.status,code==='UNVERIFIED'?409:422);assert.equal(result.body.probeResults[0].code,code);
  assert.match(result.body.probeResults[0].message,/重试|密钥|分组/);assert.deepEqual(f.s,before);assert.ok(!result.body.autoChatId);
});
test('用户明确选择仍保存时，不把未验证的对话密钥当作已就绪，重试通过后恢复',async()=>{
  let failed=true;const f=fixture(()=>{if(failed)throw Error();return {data:chatList};});
  const ai=f.s.settings.ai;ai.models.push(model('manual','pipi',recommended));ai.assign.chat='manual';
  const result=await f.request({allowUnverified:true});assert.equal(result.status,200);
  assert.equal(Chat.status(result.body.ai).reason,'unverified');assert.equal(Models.hasReadyChatModel(f.s),false);
  Models.saveAssignments(f.s,{chat:'manual'});assert.equal(Models.hasReadyChatModel(f.s),false);
  failed=false;await f.request();assert.equal(Models.hasReadyChatModel(f.s),true);
});
test('实际运行、设置、发现页缓存和收款只接受对应密钥与启用的有效聊天主模型',()=>{
  const s=S.initial(),ai=s.settings.ai;ai.sources.push(source());
  ai.models.push(model('main'),model('helper','other'));ai.assign.chat='main';ai.assign.chatFallbacks=['helper'];
  const check=(ready,reason)=>{
    const clean=Models.sanitize(ai),st=Chat.status(clean);
    assert.equal(st.ready,ready);assert.equal(st.reason,reason);
    assert.equal(Models.hasReadyChatModel(s),ready);assert.equal(S.publicState(s).paymentAvailability.modelReady,ready);
    assert.equal(Cache.displayState(S.publicState(s),[]).settings.ai.cachedChatReady,ready);
    if(!ready)assert.ok(st.hint);
  };
  check(false,'key');ai.sources[0].key='   ';check(false,'key');
  ai.sources[0].key='FAKE';check(true);
  ai.assign.chat='';check(false,'missing');ai.assign.chat='main';
  ai.models[0].enabled=false;check(false,'disabled');ai.models[0].enabled=true;
  ai.models[0]={...model('main'),model:'whisper-1'};check(false,'missing');assert.equal(Chat.status(ai,{server:true}).ready,false);
  for(const field of [{kind:'tts'},{model:''},{capabilities:['image']},{protocol:'openai-speech'}]){
    ai.models[0]={...model('main'),...field};check(false,field.kind==='tts'?'missing':'invalid');
  }
  ai.models[0]=model('main');ai.assign.chat='nonexistent';check(false,'invalid');
});
