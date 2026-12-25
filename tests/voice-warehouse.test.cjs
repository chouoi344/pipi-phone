// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {randomUUID,randomBytes}=require('node:crypto');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Models=require('../lib/engine/models.cjs');
const Voice=require('../lib/engine/modules/voice.cjs'),Warehouse=require('../lib/engine/voice-warehouse.cjs');
const {readState}=require('./fixtures/stored-state.cjs'),restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const endpoint='/api/engine/voice-warehouse',speech='/api/engine/voices';
const wav=fs.readFileSync(path.resolve(__dirname,'../lib/engine/assets/model-test.wav'));
const secret='synthetic-'+randomUUID(),hex=()=>randomBytes(32).toString('hex');
function seed(base){
  const s=S.initial(),ai=Models.sanitize(s.settings.ai);
  for(const id of ['a','b','off','empty','no-key','chat']){
    ai.sources.push({id,kind:id==='chat'?'chat':'tts',name:'渠道'+id,baseUrl:base+'/'+id+'/v1',key:id==='no-key'?'':secret,template:'openai'});
  }
  for(const [id,sourceId,enabled] of [['a1','a',true],['a2','a',true],['b0','b',false],['b1','b',true],['b2','b',true],['off1','off',false],['none','no-key',true]]){
    ai.models.push({id,sourceId,kind:'tts',model:'speech-'+id,voice:'default-'+id,enabled,capabilities:[]});
  }
  ai.assign.tts='a2';
  Models.save(s,ai);
  S.apply(s,'role.save',{name:'已有好友',voiceMode:'on',outreachEnabled:false,momentsAutoEnabled:false});
  for(const text of ['早上好。','下午好。','晚安。'])S.message(s,s.roles[0],'assistant',text,'text',{status:'sent'});
  return s;
}
async function fixture(t,{fill,local=false}={}){
  const calls=[],provider=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    calls.push({url:req.url,...JSON.parse(raw)});
    res.writeHead(200,{'Content-Type':'audio/wav'}).end(wav);
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  const host='127.0.0.1:'+provider.address().port,base='http://'+host;
  const old=process.env.PIPI_PROVIDER_HOSTS;
  process.env.PIPI_PROVIDER_HOSTS=host;
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-warehouse-')),dataDir=path.join(root,'data');
  const password=randomUUID(),gate=local?hex():undefined;
  const providerUrlAllowlist=['a','b','off','empty','no-key','chat'].map(id=>base+'/'+id+'/v1');
  let app,origin,headers;
  t.after(async()=>{
    await app?.close();
    provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));
    if(old===undefined)delete process.env.PIPI_PROVIDER_HOSTS;else process.env.PIPI_PROVIDER_HOSTS=old;
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.match(path.basename(root),/^pipi-warehouse-\w{6}$/);
    fs.rmSync(root,{recursive:true,maxRetries:3});
  });
  async function request(route,body,status=200,method=body===undefined?'GET':'POST',extra={}){
    async function send(){
      const raw=Buffer.isBuffer(body);
      const res=await fetch(origin+route,{method,headers:{...headers,...extra,...(raw?{'content-type':'application/x-tar'}:{})},
        body:raw?body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
      const value=route.startsWith('/api/backup/download')?Buffer.from(await res.arrayBuffer()):await res.json();
      if(res.headers.has('set-cookie'))headers.cookie=res.headers.get('set-cookie').split(';')[0];
      if(value.csrfToken)headers['x-csrf-token']=value.csrfToken;
      return {value,status:res.status};
    }
    const result=route.startsWith('/api/restore')?await restoreWhenIdle(send):await send();
    if(status!==null)assert.equal(result.status,status,route+' '+(result.value.error||''));
    if(route.startsWith(endpoint))assert.ok(!JSON.stringify(result.value).includes(secret));
    return result.value;
  }
  const assets=path.join(root,'phone');
  if(local)await require('../scripts/build-assets.cjs').writeRelease(assets);
  async function start(first=false){
    await app?.close();
    app=createApp({host:'127.0.0.1',port:0,dataDir,mediaTimers:false,localMode:local,localGateSecret:gate,
      publicDir:local?assets:undefined,providerUrlAllowlist,
      initialState:()=>{const s=seed(base);fill?.(s);return s;}});
    origin='http://127.0.0.1:'+(await app.listen()).port;
    headers={origin,'content-type':'application/json',...(gate?{'x-pipi-local-gate':gate}:{})};
    await request(first?'/api/setup':'/api/login',{password});
  }
  await start(true);
  return {request,calls,dataDir,restart:()=>start(),stored:()=>readState(app.db),
    action:(type,payload)=>request('/api/action',{type,payload}),
    paired:async()=>{
      const status=await request('/api/status');
      const phoneProfile={origin,cookie:headers.cookie,key:hex(),localToken:hex(),session:status.appSessionScope,
        dataVersion:status.phoneDataVersion,installationId:status.appearance.installationId};
      await require('../scripts/build-assets.cjs').writeRelease(assets);
      const localGateSecret=hex(),phone=createApp({host:'127.0.0.1',port:0,localMode:true,phoneLoopbackTest:true,
        dataDir:path.join(root,'paired'),publicDir:assets,providerUrlAllowlist,localGateSecret,phoneProfile,mediaTimers:false});
      try{
        const {port}=await phone.listen();
        const res=await fetch('http://127.0.0.1:'+port+endpoint,{headers:{cookie:'pipi_session='+phoneProfile.localToken,'x-pipi-local-gate':localGateSecret}});
        assert.equal(res.status,200);
        const view=await res.json();
        assert.ok(!JSON.stringify(view).includes(secret));
        return {view,state:readState(phone.db)};
      }finally{await phone.close();}
    }};
}
test('音色仓库按渠道去重、脱敏、排序与原子编辑，鉴权和 CSRF 保护写入',async t=>{
  const {request,stored}=await fixture(t);
  const start=await request(endpoint);
  assert.deepEqual(start.voices,[]);
  assert.deepEqual(start.activeTts,{modelId:'a2',modelName:'speech-a2',sourceId:'a',sourceName:'渠道a',ready:true});
  assert.deepEqual(start.ttsSources.map(row=>[row.id,row.enabledModelCount,row.hasKey,row.previewReady]),
    [['a',2,true,true],['b',2,true,true],['off',0,true,false],['empty',0,true,false],['no-key',1,false,false],['pipi-voice',0,false,false]]);
  assert.deepEqual(Object.keys(start.ttsSources[0]).sort(),['enabledModelCount','hasKey','id','name','previewReady','protocol','template']);
  await request(endpoint,undefined,401,'GET',{cookie:''});
  const row={sourceId:' a ',voiceId:' same ',key:secret,audio:'ignored'};
  await request(endpoint,row,403,'POST',{'x-csrf-token':'wrong'});
  for(const invalid of [{sourceId:'chat'},{sourceId:'missing'},{sourceId:''},{voiceId:''},{voiceId:'  '},{voiceId:'a\nb'},{voiceId:'\x7f'},{voiceId:'x'.repeat(201)},{name:'x'.repeat(81)},{favorite:1}]){
    await request(endpoint,{...row,...invalid},400);
  }
  const pair=await Promise.all([request(endpoint,row,null),request(endpoint,row,null)]);
  const {voice:first}=pair.find(result=>result.ok);
  assert.equal(pair.find(result=>!result.ok).error,'该渠道下已保存相同的音色 ID');
  await request(endpoint,row,409);
  assert.equal(first.name,'same');assert.equal(first.favorite,false);assert.equal(first.matchesActiveTts,true);
  assert.equal(new Date(first.createdAt).toISOString(),first.createdAt);
  assert.deepEqual(Object.keys(stored().voiceWarehouse[0]).sort(),['createdAt','favorite','id','name','sourceId','sourceName','updatedAt','voiceId']);
  const {voice:second,voices}=await request(endpoint,{sourceId:'b',voiceId:'same'});
  assert.notEqual(second.id,first.id);assert.equal(second.matchesActiveTts,false);
  assert.equal(voices[0].id,second.id);
  const url=endpoint+'/'+first.id;
  await request(url,{name:'未授权'},403,'PATCH',{'x-csrf-token':''});
  await request(url,undefined,403,'DELETE',{'x-csrf-token':''});
  await request(url,{sourceId:'b',name:'不能提交'},409,'PATCH');
  await request(url,{sourceId:'chat'},400,'PATCH');
  await request(url,{voiceId:' '},400,'PATCH');
  assert.deepEqual((await request(endpoint)).voices,voices);
  const changed=await request(url,{favorite:true,name:'  轻声  '},200,'PATCH');
  assert.deepEqual(changed.voices[0],changed.voice);
  assert.equal(changed.voice.favorite,true);assert.equal(changed.voice.name,'轻声');assert.equal(changed.voice.createdAt,first.createdAt);
  const moved=await request(url,{sourceId:'b',voiceId:' new ',name:''},200,'PATCH');
  assert.equal(moved.voice.name,'new');assert.equal(moved.voice.sourceName,'渠道b');
  assert.deepEqual(await request(url,undefined,200,'DELETE'),{ok:true,voices:[second]});
  await request(url,{},404,'PATCH');await request(url,undefined,404,'DELETE');
});
test('本地模式复用仓库路由，200 条封顶时只拒绝新增',async t=>{
  const {request}=await fixture(t,{local:true,fill:s=>{for(let i=0;i<199;i++)Warehouse.save(s,{sourceId:'a',voiceId:'v'+i});}});
  const {voice,voices}=await request(endpoint,{sourceId:'b',voiceId:'x'.repeat(200)});
  assert.equal(voices.length,200);assert.equal(voice.name.length,80);
  assert.match((await request(endpoint,{sourceId:'a',voiceId:'overflow'},400)).error,/200/);
  await request(endpoint+'/'+voice.id,{favorite:true},200,'PATCH');
  assert.equal((await request(endpoint)).voices[0].id,voice.id);
  assert.equal((await request(endpoint+'/'+voice.id,undefined,200,'DELETE')).voices.length,199);
});
test('按渠道和仓库记录试听使用正确的模型、短句和用量，不改变全局配置或保存媒体',async t=>{
  const {request,calls,dataDir}=await fixture(t);
  const {voice}=await request(endpoint,{sourceId:'b',voiceId:'saved'});
  const demo=body=>request(speech,{preview:true,...body});
  const before=await request('/api/engine/config');
  const list=await request(speech,{voiceType:'all'});
  assert.equal(list.modelId,'a2');assert.ok(list.voices.some(v=>v.voice_id==='default-a2'));
  for(const body of [{modelId:'a2',voiceId:'old'},{sourceId:'a',voiceId:'current'},{sourceId:'b',voiceId:'other'},{warehouseVoiceId:voice.id}]){
    assert.equal((await demo(body)).audio,'data:audio/wav;base64,'+wav.toString('base64'));
  }
  assert.deepEqual(calls.map(c=>[c.url,c.model,c.voice]),[
    ['/a/v1/audio/speech','speech-a2','old'],['/a/v1/audio/speech','speech-a2','current'],
    ['/b/v1/audio/speech','speech-b1','other'],['/b/v1/audio/speech','speech-b1','saved']]);
  assert.ok(calls.every(c=>c.input==='你好，很高兴认识你。'));
  for(const body of [{modelId:'a1'},{modelId:'b1',sourceId:'b'},{modelId:'a2',sourceId:'b'},{}]){
    assert.equal((await request(speech,{preview:true,voiceId:'id',...body},409)).code,'VOICE_MODEL_CHANGED');
  }
  for(const sourceId of ['off','empty','no-key','unknown']){
    const error=await request(speech,{preview:true,voiceId:'id',sourceId},422);
    assert.equal(error.error,'请先在「模型仓库 → 发语音」为该渠道启用并配置至少一个语音模型后再试听');
  }
  await request(speech,{preview:true,warehouseVoiceId:'gone'},404);
  await request(speech,{preview:true,sourceId:'b',voiceId:''},400);
  assert.equal(calls.length,4);
  assert.deepEqual((await request('/api/engine/config')).ai,before.ai);
  assert.equal((await request('/api/engine/usage')).logs.total,4);
  assert.ok(!fs.readdirSync(dataDir,{recursive:true}).some(f=>/\.(wav|mp3|ogg)$/i.test(f)));
});
test('渠道改名实时显示、移除后取保存时快照，可收藏但不再试听',async t=>{
  const {request}=await fixture(t);
  const {voice}=await request(endpoint,{sourceId:'b',voiceId:'kept'});
  const {ai}=await request('/api/engine/config'),source=ai.sources.find(s=>s.id==='b');
  source.name='新名称';
  await request('/api/engine/models',{ai});
  assert.equal((await request(endpoint)).voices[0].sourceName,'新名称');
  await request('/api/engine/models/source/delete',{sourceId:'b',expectedKeyRevision:source.keyRevision});
  const orphan=(await request(endpoint)).voices[0];
  assert.deepEqual(orphan,{...voice,sourceExists:false,previewReady:false});
  await request(speech,{preview:true,warehouseVoiceId:voice.id},422);
  await request(endpoint+'/'+voice.id,{voiceId:'unavailable'},400,'PATCH');
  await request(endpoint+'/'+voice.id,{favorite:true},200,'PATCH');
  const backup=await request('/api/backup');
  assert.equal(S.validateBackup(backup,S.initial()).voiceWarehouse[0].sourceName,'渠道b');
});
test('重启、完整备份、首次配对快照和旧版数据均保留原有资料，非法备份不覆盖',async t=>{
  const {request,restart,action,paired,stored}=await fixture(t);
  const {voice}=await request(endpoint,{sourceId:'a',voiceId:'saved',favorite:true,name:'自定义'});
  const {createdId}=await action('rolePersona.save',{name:'好友人设',prompt:'耐心',voiceId:voice.voiceId,voiceSourceId:voice.sourceId,voiceName:voice.name});
  await action('role.save',{name:'新朋友',rolePersonaId:createdId,requestId:randomUUID()});
  const snapshot=await request(endpoint);
  await restart();
  assert.deepEqual(await request(endpoint),snapshot);
  const backup=await request('/api/backup',{includeModelKeys:true});
  assert.deepEqual(backup.state.voiceWarehouse,stored().voiceWarehouse);
  const {view,state:restored}=await paired();
  assert.deepEqual(view,snapshot);
  assert.deepEqual(restored.voiceWarehouse,backup.state.voiceWarehouse);
  assert.equal(restored.roles.at(-1).voiceSourceId,'a');
  assert.equal(restored.rolePersonas[0].voiceSourceId,'a');
  await request(endpoint+'/'+voice.id,undefined,200,'DELETE');
  await request('/api/restore',{backup,confirm:true});
  assert.deepEqual(await request(endpoint),snapshot);
  const {token}=await request('/api/backup/prepare',{includeKeys:true,includeMedia:true});
  const archive=await request('/api/backup/download?token='+token);
  await request(endpoint+'/'+voice.id,undefined,200,'DELETE');
  await request('/api/restore/tar',archive);
  assert.deepEqual(await request(endpoint),snapshot);
  const bad=structuredClone(backup);
  bad.state.voiceWarehouse.push({...bad.state.voiceWarehouse[0],id:randomUUID()});
  await request('/api/restore',{backup:bad,confirm:true},400);
  assert.deepEqual(await request(endpoint),snapshot);
  delete backup.state.voiceWarehouse;
  for(const row of [...backup.state.roles,...backup.state.rolePersonas])delete row.voiceSourceId;
  const {state}=await request('/api/restore',{backup,confirm:true});
  assert.deepEqual(state.voiceWarehouse,[]);
  assert.deepEqual(state.messages,backup.state.messages);
  for(const row of [state.roles.at(-1),state.rolePersonas[0]]){
    assert.equal(row.voiceId,'saved');assert.equal(row.voiceSourceId,'');
  }
});
test('选仓库音色后创建和绑定好友，删仓库记录仍能朗读，切换渠道回退，手填及默认同步',async t=>{
  const {request,action,calls}=await fixture(t);
  const {voice}=await request(endpoint,{sourceId:'a',voiceId:'only-a',name:'温柔'});
  await request(endpoint,{sourceId:'b',voiceId:'only-a'});
  const {createdId:id}=await action('rolePersona.save',{name:'云',prompt:'早安',voiceId:voice.voiceId,voiceName:voice.name,voiceSourceId:' a '});
  const {roles,messages}=await request('/api/state');
  const {state}=await action('rolePersona.bind',{id,changes:[{roleId:roles[0].id,selected:true,expectedPersonaId:''}]});
  await request('/api/action',{type:'role.save',payload:{name:'新朋友',rolePersonaId:id,requestId:randomUUID()}},409);
  for(const r of state.roles){assert.equal(r.voiceId,'only-a');assert.equal(r.voiceSourceId,'a');}
  const {voices}=await request(endpoint),bound=voices.find(v=>v.id===voice.id);
  assert.deepEqual(bound.boundPersonaIds,[id]);assert.deepEqual(bound.boundPersonaNames,['云']);
  assert.deepEqual(voices.find(v=>v.sourceId==='b').boundPersonaIds,[]);
  await request(endpoint+'/'+voice.id,undefined,200,'DELETE');
  const read=i=>request('/api/voice/speak',{messageId:messages[i].id,roleId:roles[0].id});
  await read(0);
  await request('/api/engine/models/assign',{assign:{tts:'b1'}});
  await read(1);
  assert.ok(require('../lib/log.cjs').recent().some(r=>r.message==='voice_source_mismatch_fallback'));
  const manual=await action('rolePersona.save',{id,voiceId:'hand'});
  for(const r of manual.state.roles){assert.equal(r.voiceId,'hand');assert.equal(r.voiceSourceId,'');}
  await read(2);
  assert.deepEqual(calls.map(row=>[row.model,row.voice]),[['speech-a2','only-a'],['speech-b1','default-b1'],['speech-b1','hand']]);
  await action('rolePersona.save',{id,voiceId:'saved',voiceSourceId:'b',voiceName:'备注'});
  const cleared=await action('rolePersona.save',{id,voiceId:''});
  assert.equal(cleared.state.rolePersonas[0].voiceName,'');
  for(const row of [...cleared.state.roles,...cleared.state.rolePersonas]){
    assert.equal(row.voiceId,'');assert.equal(row.voiceSourceId,'');
  }
});
test('主动语音和情绪语音共用跨渠道兜底，无默认音色的兼容模型使用 alloy，旧好友不受影响',async t=>{
  const {calls,stored}=await fixture(t);
  const s=stored(),role=s.roles[0];
  Object.assign(role,{voiceId:'wrong',voiceSourceId:'b'});
  const ctx={roleId:role.id,getState:()=>s,mutate:fn=>({value:fn(s)})};
  const result=await require('../lib/engine/actions.cjs').execute('send_voice',{text:'你好。'},ctx);
  assert.equal(result.delivered,'voice');
  s.settings.ai.models.find(m=>m.id==='a2').voice='';
  role.voiceMode='emotional';
  assert.equal((await sendVoice(s,role,{text:'哈哈，太好了！'})).type,'voice');
  delete role.voiceSourceId;
  await Voice.previewVoice(s,role,{text:'晚安。'});
  assert.deepEqual(calls.map(c=>c.voice),['default-a2','alloy','wrong']);
});
test('没有全局指定时仍能按渠道试听，部分保存不丢渠道，纯文字人设保留好友原配置',async t=>{
  const {request,calls,action}=await fixture(t);
  await request('/api/engine/models/assign',{assign:{tts:''}});
  assert.deepEqual((await request(endpoint)).activeTts,{modelId:'',modelName:'',sourceId:'',sourceName:'',ready:false});
  await request(speech,{preview:true,sourceId:'a',voiceId:'demo'});
  assert.equal(calls[0].model,'speech-a1');
  const {roles}=await request('/api/state'),id=roles[0].id;
  await action('role.save',{id,voiceId:'one',voiceSourceId:' a '});
  const {createdId:rolePersonaId}=await action('rolePersona.save',{name:'文字',prompt:'内容'});
  const {state}=await action('role.save',{id,rolePersonaId});
  assert.equal(state.roles[0].voiceSourceId,'');
  assert.equal(state.roles[0].voiceId,'');
  await action('rolePersona.save',{id:rolePersonaId,voiceId:'two',voiceSourceId:'b',voiceName:'备注'});
  const edited=await action('rolePersona.save',{id:rolePersonaId,prompt:'修改正文'});
  assert.equal(edited.state.roles[0].voiceSourceId,'b');
  assert.equal(edited.state.rolePersonas[0].voiceName,'备注');
  await request('/api/action',{type:'rolePersona.save',payload:{id:rolePersonaId,voiceSourceId:'x'.repeat(121)}},400);
  assert.equal((await request('/api/state')).rolePersonas[0].voiceSourceId,'b');
});

test('人设音色整体校验，拒绝旧端的单字段、部分命中和混写，不影响无关正文及同值重试',async t=>{
  const {request,action,stored}=await fixture(t);
  const first={voiceId:'first',voiceName:'同名',voiceSourceId:'a'};
  const second={...first,voiceId:'second'},other={...first,voiceSourceId:'b'};
  const {createdId:id}=await action('rolePersona.save',{name:'云',prompt:'正文',...first});
  await action('role.save',{name:'云',rolePersonaId:id,requestId:randomUUID()});
  const save=(body,status=200)=>request('/api/action',{type:'rolePersona.save',payload:{id,...body}},status);
  function verify(voice){
    const s=stored(),p=s.rolePersonas[0],r=s.roles.at(-1);
    for(const row of [p,r]){
      assert.equal(row.voiceSourceId,voice.voiceSourceId);
      assert.equal(row.voiceId,voice.voiceId);
    }
    assert.equal(p.voiceName,voice.voiceName);
  }
  await save({...second,expectedFields:first});
  verify(second);
  const changed=stored();
  for(const body of [
    {voiceSourceId:'b',expectedFields:{voiceSourceId:'a'}},
    {voiceId:'third',expectedFields:{voiceId:'second'}},
    {voiceName:'新名',expectedFields:{voiceName:'同名'}},
    {voiceSourceId:'b'},
    {...other,expectedFields:first},
    // Current A/second matches the base's source and the target's ID, but neither complete tuple.
    {...other,voiceId:'second',expectedFields:first},
    {...other,expectedFields:{voiceSourceId:'a'}},
    {prompt:'不能写入',expectedFields:{prompt:'正文',...first}}
  ]){
    assert.equal((await save(body,409)).code,'EDIT_CONFLICT');
    verify(second);
    assert.equal(stored().revision,changed.revision);
  }
  await save({...second,expectedFields:first});
  await save({prompt:'仅正文',expectedFields:{prompt:'正文'}});
  assert.equal(stored().rolePersonas[0].prompt,'仅正文');
  verify(second);
  const manual={...second,voiceSourceId:''};
  await save({...manual,expectedFields:second});
  verify(manual);
  const empty={voiceId:'',voiceSourceId:'',voiceName:''};
  await save({...empty,expectedFields:manual});
  verify(empty);
  // A legacy unguarded change with an explicit ID and source cannot inherit
  // a previous label just because both channels happen to use the same ID.
  await save(first);
  await save({voiceId:first.voiceId,voiceSourceId:other.voiceSourceId});
  verify({...other,voiceName:''});
});
test('旧人设缺来源仍能整组选择，同渠道仅换 ID 后主动语音按当前模型回退',async t=>{
  const {action,stored,calls}=await fixture(t,{fill:s=>{
    S.apply(s,'rolePersona.save',{name:'云',prompt:'旧设定',voiceId:'legacy'});
    S.apply(s,'role.save',{id:s.roles[0].id,rolePersonaId:s.rolePersonas[0].id});
    delete s.rolePersonas[0].voiceSourceId;
    delete s.roles[0].voiceSourceId;
  }});
  const id=stored().rolePersonas[0].id;
  const first={voiceId:'mm-first',voiceSourceId:'a',voiceName:'同名'};
  const second={...first,voiceId:'mm-second'};
  await action('rolePersona.save',{id,...first,expectedFields:{voiceId:'legacy',voiceName:'',voiceSourceId:''}});
  await action('rolePersona.save',{id,...second,expectedFields:first});
  const s=stored();
  for(const row of [s.rolePersonas[0],s.roles[0]]){
    assert.equal(row.voiceId,second.voiceId);
    assert.equal(row.voiceSourceId,second.voiceSourceId);
  }
  Models.saveAssignments(s,{tts:'b1'});
  const result=await require('../lib/engine/actions.cjs').execute('send_voice',{text:'你好。'},{
    roleId:s.roles[0].id,getState:()=>s,mutate:fn=>({value:fn(s)})
  });
  assert.equal(result.delivered,'voice');
  assert.deepEqual(calls.map(row=>[row.model,row.voice]),[['speech-b1','default-b1']]);
});
