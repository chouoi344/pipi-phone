// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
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
const Providers=require('../lib/providers.cjs');
const Catalog=require('../lib/engine/model-catalog.cjs');
const {readState,writeState}=require('./fixtures/stored-state.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');

const manual='你是青石巷的旧书店店员。',preset='你是码头旁的钟表匠。';
const history=['借的诗集还在我这里。','周六还回来就行。'];
const legacy=[{user:'旧示例问题甲',assistant:'旧示例回复甲'},{user:'旧示例问题乙',assistant:'旧示例回复乙'}];

function legacyBackup(){
  const state=S.initial();
  for(const mod of R.list()){
    if(mod.settings.some(s=>s.key==='enabled'))R.apply(state,mod.id,{enabled:false});
  }
  R.apply(state,'waiting',{idleSeconds:0.05,maxWaitSeconds:1});
  S.apply(state,'role.save',{name:'阿宁',prompt:manual,relationship:'老朋友'});
  S.apply(state,'role.save',{name:'小禾',prompt:'另一位好友的独立设定'});
  S.apply(state,'rolePersona.save',{name:'钟表店',prompt:preset});
  for(const role of state.roles)R.get('schedule').saveSettings(state,role.id,{autoGenerate:false,weatherEnabled:false});
  S.message(state,state.roles[0],'user',history[0]);
  S.message(state,state.roles[0],'assistant',history[1]);
  const backup={format:'pipi-phone',version:1,state:S.backupState(state)};
  // An old export has this field even when current saves no longer produce it.
  backup.state.roles[0].sampleDialogs=structuredClone(legacy);
  return backup;
}

test('导入含旧说话示例的备份后，主聊天只使用当前人设和真实对话，切换仓库和重启均不复活示例',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-role-examples-'));
  const relay='https://relay.invalid/v1',password=randomUUID(),requests=[];
  let app,origin,cookie='',csrf='';
  t.after(async()=>{
    await app?.close();
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dir),/^pipi-role-examples-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  t.mock.method(Catalog,'resolveCapacity',async()=>({value:32000}));
  t.mock.method(Providers,'request',async(config,url,{body})=>{
    requests.push({base:config.baseUrl,url,messages:structuredClone(body.messages)});
    return {choices:[{message:{role:'assistant',content:'收到第'+requests.length+'条消息。'}}]};
  });
  async function start(){
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,providerUrlAllowlist:[relay]});
    const {port}=await app.listen();
    origin='http://127.0.0.1:'+port;
    cookie=csrf='';
  }
  async function api(route,body){
    async function call(){
      const response=await fetch(origin+route,{
        method:body===undefined?'GET':'POST',
        headers:{Cookie:cookie,...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf})},
        body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)
      });
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      return {status:response.status,value:await response.json()};
    }
    const {status,value}=route==='/api/restore'?await restoreWhenIdle(call):await call();
    assert.equal(status,200,route+' '+(value.error||''));
    if(value.csrfToken)csrf=value.csrfToken;
    return value;
  }
  const backup=legacyBackup();
  const [role,other]=backup.state.roles,roleId=role.id,presetId=backup.state.rolePersonas[0].id;
  const save=fields=>api('/api/action',{type:'role.save',payload:{id:roleId,...fields}});
  async function checkTurn(binding,handwritten){
    const state=await api('/api/state'),current=state.roles.find(r=>r.id===roleId);
    assert.doesNotMatch(JSON.stringify(state),/旧示例问题|旧示例回复|sampleDialogs|retiredDialogs/);
    assert.equal(current.prompt,handwritten);
    assert.equal(current.rolePersonaId,binding);
    assert.equal(current.relationship,role.relationship);
    assert.equal(state.roles.find(r=>r.id===other.id).prompt,other.prompt);
    assert.deepEqual(state.messages.filter(m=>m.roleId===roleId).slice(0,2).map(m=>[m.sender,m.content]),
      [['user',history[0]],['assistant',history[1]]]);
    const n=requests.length+1,text='第'+n+'次来访。',answer='收到第'+n+'条消息。';
    const receipt=await api('/api/chat',{roleId,text,requestId:randomUUID()});
    assert.equal(receipt.accepted,true);
    const replied=()=>readState(app.db).messages.some(m=>m.roleId===roleId&&m.sender==='assistant'&&m.content===answer);
    const deadline=Date.now()+8000;
    while(!replied()&&Date.now()<deadline)await pause(30);
    assert.ok(replied(),'the main chat reply must be committed');
    assert.equal(requests.length,n);
    const {base,url,messages}=requests.at(-1);
    assert.equal(base,relay);
    assert.equal(url,'/chat/completions');
    assert.equal(messages[0].role,'system');
    assert.ok(messages[0].content.includes(binding?preset:handwritten));
    assert.ok(!messages[0].content.includes(binding?handwritten:preset));
    const sent=JSON.stringify(messages);
    for(const line of [...history,text])assert.ok(sent.includes(line),'missing real message: '+line);
    for(const line of [...legacy.flatMap(pair=>[pair.user,pair.assistant]),other.prompt]){
      assert.ok(!sent.includes(line),'unexpected model input: '+line);
    }
  }

  await start();
  await api('/api/setup',{displayName:'隔离验收',password});
  await api('/api/restore',{backup,confirm:true});
  const {settings:{ai}}=await api('/api/state');
  ai.sources.push({id:'qa-relay',name:'模拟中转站',baseUrl:relay,key:'QA-MOCK-ONLY',builtin:false});
  ai.models.push({id:'qa-chat',sourceId:'qa-relay',model:'qa',kind:'chat',capabilities:['text'],maxContextTokens:32000});
  ai.assign.chat='qa-chat';
  await api('/api/engine/models',{ai});
  await checkTurn('',manual);
  await save({rolePersonaId:presetId});
  await checkTurn(presetId,manual);
  // Upgrading an existing installation bypasses the backup importer.
  const saved=readState(app.db);
  saved.roles.find(r=>r.id===roleId).sampleDialogs=structuredClone(legacy);
  writeState(app.db,saved);
  await app.close();
  await start();
  await api('/api/login',{password});
  await checkTurn(presetId,manual);
  await save({rolePersonaId:''});
  await checkTurn('',manual);
  const edited='你在榕树下的花店工作。';
  await save({rolePersonaId:'',prompt:edited});
  await checkTurn('',edited);
});
