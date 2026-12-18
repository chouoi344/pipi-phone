'use strict';
// Exercise the Android local runtime through HTTP. This does not emulate
// Android process scheduling, automatic provisioning, or the system UI.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {setTimeout:pause}=require('node:timers/promises');
const {createApp}=require('../server.cjs');
const S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs');
const Memory=require('../lib/engine/memory-store.cjs');
const Providers=require('../lib/providers.cjs');
const Catalog=require('../lib/engine/model-catalog.cjs');
const stored=require('./fixtures/stored-state.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');

const relay='https://relay.invalid/v1';
const history='上周五我们去过蓝桥书店。';
const memory='我的咖啡偏好是燕麦奶加一份桂花糖浆。';
const question='明天再去那家书店，我的咖啡偏好你还记得吗？';
const answer='记得，燕麦奶加桂花糖浆。';
const persona='你是书店店员阿宁。';
function initialState(){
  const state=S.initial();
  R.ensure(state);
  for(const mod of R.list()){
    if(mod.id!=='memory'&&mod.settings.some(s=>s.key==='enabled'))R.apply(state,mod.id,{enabled:false});
  }
  R.apply(state,'memory',{enabled:true});
  R.apply(state,'waiting',{idleSeconds:0.05,maxWaitSeconds:1});
  S.apply(state,'role.save',{name:'阿宁',prompt:persona});
  const role=state.roles[0];
  R.get('schedule').saveSettings(state,role.id,{autoGenerate:false,weatherEnabled:false});
  S.message(state,role,'assistant',history);
  return state;
}

test('已预置的安卓本机引擎在原服务器关闭、重新启动后能带着旧对话和记忆回复，通知可定位到该会话',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-continuity-'));
  const apps=new Set();
  t.after(async()=>{
    for(const app of apps)await app.close();
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));
    assert.match(path.basename(root),/^pipi-continuity-[a-zA-Z0-9]{6}$/);
    await fs.rm(root,{recursive:true,force:true,maxRetries:3});
  });
  // Only the model boundary is synthetic. None of these keys belongs to a user.
  const requests=[];
  t.mock.method(Catalog,'resolveCapacity',async()=>({value:32000}));
  t.mock.method(Providers,'request',async(config,url,{body})=>{
    requests.push({base:config.baseUrl,url,messages:body.messages});
    return {choices:[{message:{role:'assistant',content:answer}}]};
  });
  const password=randomUUID();
  const phoneAssets=path.join(root,'phone-assets');
  await require('../scripts/build-assets.cjs').writeRelease(phoneAssets);
  async function start(name,session){
    const dataDir=path.join(root,name),localMode=name==='phone';
    const gate=localMode?randomUUID():undefined;
    const app=createApp({host:'127.0.0.1',port:0,localMode,localGateSecret:gate,dataDir,
      initialState:localMode?S.initial:initialState,publicDir:localMode?phoneAssets:undefined,
      mediaTimers:false,providerUrlAllowlist:[relay]});
    apps.add(app);
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    let cookie=session||'',csrf='';
    async function api(route,body){
      const call=async()=>{
        const response=await fetch(origin+route,{
          method:body===undefined?'GET':'POST',
          headers:{Cookie:cookie,Connection:'close',...(gate?{'X-Pipi-Local-Gate':gate}:{}),
            ...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf})},
          body:body===undefined?undefined:JSON.stringify(body)
        });
        if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
        return {status:response.status,value:await response.json()};
      };
      const {status,value}=route==='/api/restore'?await restoreWhenIdle(call):await call();
      assert.equal(status,200,route+' '+(value.error||''));
      if(value.csrfToken)csrf=value.csrfToken;
      return value;
    }
    if(session){
      const status=await api('/api/status');
      assert.equal(status.localMode,true);
      assert.ok(csrf,'local session should survive a restart');
    }else await api('/api/setup',{password,displayName:name});
    return {api,app,dataDir,session:()=>cookie,stop:async()=>{await app.close();apps.delete(app);}};
  }
  // Provision on the previous calendar day. Restore the real clock before
  // restarting so normal timers run and a full day has elapsed on disk.
  const day=24*60*60*1000;
  t.mock.timers.enable({apis:['Date'],now:Date.now()-day});
  const server=await start('server');
  const state=stored.readState(server.app.db),roleId=state.roles[0].id;
  const legacyPair={user:'旧版示例提问',assistant:'旧版示例答复'};
  state.roles[0].sampleDialogs=[legacyPair];
  Memory.upsertCard(server.dataDir,state,roleId,{content:memory,locked:true,importance:1});
  stored.writeState(server.app.db,state);
  // An empty, separate store only. Restore replaces a database and is never
  // suitable for merging reconnects or overwriting an existing local profile.
  const backup=await server.api('/api/backup',{includeModelKeys:false});
  assert.deepEqual(backup.state.pipiCompatibility.retiredDialogs[roleId],[legacyPair]);
  assert.ok(!('sampleDialogs' in backup.state.roles[0]));
  const phone=await start('phone');
  await phone.api('/api/restore',{backup,confirm:true});
  const {settings:{ai}}=await phone.api('/api/state');
  ai.sources.push({id:'qa-relay',name:'模拟中转站',baseUrl:relay,key:'QA-MOCK-ONLY',builtin:false});
  ai.models.push({id:'qa-chat',sourceId:'qa-relay',model:'qa',kind:'chat',capabilities:['text'],maxContextTokens:32000});
  ai.assign.chat='qa-chat';
  await phone.api('/api/engine/models',{ai});
  await server.stop();
  await phone.stop();
  assert.equal(server.app.server.listening,false);
  t.mock.timers.reset();

  const local=await start('phone',phone.session());
  const snapshot=await local.api('/api/state');
  assert.doesNotMatch(JSON.stringify(snapshot),/旧版示例|sampleDialogs|retiredDialogs/);
  const oldMessage=snapshot.messages.find(m=>m.roleId===roleId&&m.content===history);
  assert.ok(oldMessage&&Date.now()-oldMessage.createdAt>=day);
  assert.ok(Memory.listCards(local.dataDir,snapshot,roleId).some(m=>m.content===memory));
  const notices='/api/android/notifications?name=0&preview=0';
  const {cursor}=await local.api(notices);
  const send={roleId,text:question,requestId:randomUUID()};
  const receipt=await local.api('/api/chat',send);
  assert.equal(receipt.accepted,true);
  const deadline=Date.now()+8000;
  const findReply=()=>stored.readState(local.app.db).messages.find(m=>m.roleId===roleId&&m.sender==='assistant'&&m.content===answer);
  while(!findReply()&&Date.now()<deadline)await pause(30);
  const reply=findReply();
  assert.ok(reply,'the local runtime must commit a reply without a connected chat window');
  assert.equal(requests.length,1);
  assert.equal(requests[0].base,relay);
  assert.equal(requests[0].url,'/chat/completions');
  const sent=JSON.stringify(requests[0].messages);
  assert.doesNotMatch(sent,/旧版示例|示例对话/);
  for(const marker of [persona,history,memory,question])assert.ok(sent.includes(marker),'missing context: '+marker);
  const alerts=await local.api(notices+'&cursor='+cursor);
  assert.deepEqual(alerts.messages.map(m=>[m.roleId,m.id]),[[roleId,reply.id]]);
  assert.equal(alerts.messages[0].preview,undefined);
  assert.equal(alerts.conversations.find(r=>r.id===roleId).name,undefined);
  assert.deepEqual((await local.api(notices+'&cursor='+alerts.cursor)).messages,[]);
  const status=await local.api('/api/status');
  const epoch=local.app.db.prepare("SELECT value FROM meta WHERE key='chatEpoch'").get().value;
  const namespace=JSON.stringify(['local',status.appearance.installationId,'',status.appSessionScope,epoch]);
  const id='p2_'+epoch+'_'+randomUUID(),stamp=randomUUID();
  const outbox='/api/chat/local-outbox';
  const row={roleId,requestId:id,stamp,text:'中断后保留',audio:'data:audio/wav;base64,UklG',durationMs:900,phase:'sending'};
  assert.equal((await local.api(outbox,{op:'put',roleId,namespace,id,row:{...row,cookie:'secret',apiKey:'secret'}})).result,true);
  assert.equal((await local.api(outbox,{op:'put',roleId,namespace,id,row})).result,false);
  await local.stop();

  const reopened=await start('phone',local.session());
  assert.deepEqual((await reopened.api(outbox,{op:'list',namespace})).result,[row]);
  assert.equal((await reopened.api(outbox,{op:'remove',namespace,roleId,id})).result,true);
  assert.deepEqual((await reopened.api(outbox,{op:'list',namespace})).result,[]);
  // Replayed requests return current state without a new acceptance receipt.
  const replay=await reopened.api('/api/chat',send);
  assert.notEqual(replay.accepted,true);
  const saved=await reopened.api('/api/state');
  assert.deepEqual(saved.messages.filter(m=>m.content===question).map(m=>m.id),[receipt.messageId]);
  assert.deepEqual(saved.messages.filter(m=>m.roleId===roleId).map(m=>m.content),[history,question,answer]);
  assert.equal(requests.length,1);
});
