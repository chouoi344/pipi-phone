// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const AI=require('../lib/providers.cjs'),Media=require('../lib/media-store.cjs'),S=require('../lib/state.cjs');
const {create}=require('../lib/routes/chat.cjs');
const wav=fs.readFileSync(path.join(__dirname,'../lib/engine/assets/model-test.wav'));
function isolated(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-speak-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),os.tmpdir());
    assert.match(path.basename(dir),/^pipi-speak-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true});
    assert.ok(!fs.existsSync(dir));
  });
  return dir;
}
function fixture(t,disk=true){
  const dataDir=disk?isolated(t):undefined,role={id:'friend',voiceId:'first'};
  const m={id:'msg',roleId:role.id,sender:'assistant',type:'text',content:'天晴了',meta:{}};
  const state={roles:[role],messages:[m]},counts={rate:0,writes:0,calls:0};
  const services={dataDir,options:{},runtime:{active:0},backgroundInFlight:0,inFlight:0,
    readMeta:()=>state,read:()=>state,messageStore:{byId:id=>structuredClone(state.messages.find(item=>item.id===id))},
    rate(){counts.rate++;},mutate(fn){fn(state);counts.writes++;return {state};},
    stateResponse:(req,read,extra)=>({state:typeof read==='function'?read():read,cursor:req.cursor,...extra}),
    json:(_,status,result)=>{assert.equal(status,200);return result;}
  };
  const {postVoiceSpeak}=create(services),speak=(cursor=0,repairAudio)=>postVoiceSpeak({cursor},{},'local',{messageId:m.id,repairAudio});
  const api={m,role,state,counts,dataDir,services,speak};
  t.mock.method(AI,'speak',async(_s,_text,opts)=>{
    counts.calls++;
    await api.onSpeak?.(opts);
    return Media.saveAudio(dataDir,wav);
  });
  return api;
}
test('已存磁盘与内联朗读均直接复用，换音色、服务忙及另一台设备仍返回各自同步状态',async t=>{
  for(const disk of [true,false]){
    const f=fixture(t,disk);
    f.onSpeak=opts=>assert.equal(opts.voice,'first');
    const {audio}=await f.speak();
    f.role.voiceId='second';
    f.services.runtime.active=8;
    for(const cursor of [1,2]){
      const result=await f.speak(cursor);
      assert.equal(result.audio,audio);
      assert.equal(result.state.messages[0].meta.audio,audio);
      assert.equal(result.cursor,cursor);
    }
    f.m.meta.audio=Media.saveAudio(undefined,wav);
    assert.equal((await f.speak()).audio,f.m.meta.audio);
    assert.deepEqual(f.counts,{calls:1,writes:1,rate:1});
    assert.equal(f.services.inFlight,0);
  }
});
test('三个朗读请求共用最后一个可用名额，只计费、限流、写入各一次',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.services.runtime.active=7;f.onSpeak=()=>gate.promise;
  const pending=Promise.all([f.speak(1),f.speak(2),f.speak(3)]);
  assert.equal(f.services.inFlight,1);
  gate.resolve();
  const results=await pending;
  assert.deepEqual(results.map(x=>x.cursor),[1,2,3]);
  assert.ok(results.every(x=>x.audio===f.m.meta.audio));
  assert.deepEqual(f.counts,{calls:1,writes:1,rate:1});
  assert.equal(f.services.inFlight,0);
});
test('过期优先于文件缺失和限流，系统、非文本、空内容也不能合成或复播',async t=>{
  const f=fixture(t);
  f.m.meta={audio:'/api/media/'+'d'.repeat(64)+'.wav',expired:{kind:'voice'}};
  f.services.runtime.active=8;
  await assert.rejects(f.speak(),{status:409,code:'MEDIA_EXPIRED'});
  f.m.meta={audio:Media.saveAudio(f.dataDir,wav)};
  for(const patch of [{sender:'system'},{type:'image'},{content:'  '}]){
    Object.assign(f.m,{sender:'assistant',type:'text',content:'消息'},patch);
    await assert.rejects(f.speak(),{status:400});
  }
  assert.deepEqual(f.counts,{calls:0,writes:0,rate:0});
  assert.equal(f.services.inFlight,0);
});
test('未过期的缺失、空文件、伪音频均可重合成，包括同一音频哈希的修复',async t=>{
  const f=fixture(t),audio=Media.saveAudio(f.dataDir,wav);
  const file=path.join(f.dataDir,'media',path.basename(audio));
  for(const bytes of [null,Buffer.alloc(0),Buffer.from('not an audio file')]){
    if(bytes===null)fs.unlinkSync(file);else fs.writeFileSync(file,bytes);
    f.m.meta.audio=audio;
    const before=f.counts.calls;
    assert.equal((await f.speak()).audio,audio);
    assert.equal(f.m.meta.audio,audio);
    assert.deepEqual(fs.readFileSync(file),wav);
    await f.speak();
    assert.equal(f.counts.calls,before+1);
    assert.equal(f.services.inFlight,0);
  }
  f.m.meta.audio='/api/media/'+'b'.repeat(64)+'.wav';
  assert.equal((await f.speak()).audio,audio);
  assert.equal(f.m.meta.audio,audio);
  assert.equal(f.counts.calls,4);
});
test('非音频、失效的修复请求及不可读取的路径不触发付费',async t=>{
  const f=fixture(t),ref='/api/media/'+'a'.repeat(64)+'.wav';
  f.m.meta.audio='data:audio/wav;base64,QUJDRA==';
  await assert.rejects(f.speak(),{code:'VALIDATION'});
  f.m.meta.audio=ref;
  fs.mkdirSync(path.join(f.dataDir,'media',path.basename(ref)),{recursive:true});
  await assert.rejects(f.speak(),{status:409});
  f.m.meta.audio='/api/media/'+'c'.repeat(64)+'.wav';
  const oversized=path.join(f.dataDir,'media',path.basename(f.m.meta.audio));
  fs.writeFileSync(oversized,wav);
  fs.truncateSync(oversized,Media.MAX_AUDIO_BYTES+1);
  await assert.rejects(f.speak(),{status:409});
  delete f.m.meta.audio;
  await assert.rejects(f.speak(0,ref),{code:'CONFLICT'});
  assert.deepEqual(f.counts,{calls:0,writes:0,rate:0});
  assert.equal(f.services.inFlight,0);
});
test('上游失败释放共享任务和名额，允许下次重试',async t=>{
  const f=fixture(t);
  f.onSpeak=()=>{throw Error('synthetic failure');};
  const results=await Promise.allSettled([f.speak(),f.speak()]);
  assert.ok(results.every(x=>x.reason?.message==='synthetic failure'));
  assert.equal(f.services.inFlight,0);
  assert.equal(f.counts.calls,1);
  delete f.onSpeak;
  await f.speak();
  assert.deepEqual(f.counts,{calls:2,writes:1,rate:2});
  assert.equal(f.services.inFlight,0);
});
test('删除、撤回、更新或过期均阻止写回并解锁',async t=>{
  const f=fixture(t),initial=structuredClone(f.m);
  for(const change of [()=>f.state.messages.pop(),()=>{f.m.sender='system';},()=>{f.m.meta.kind='recalled';},
    ()=>{f.m.content='改过了';},()=>{f.m.meta.audio='another';},()=>{f.m.meta.expired={kind:'voice'};}]){
    f.onSpeak=change;
    await assert.rejects(f.speak(),{status:409,code:f.m.meta.expired?'MEDIA_EXPIRED':'CONFLICT'});
    assert.equal(f.services.inFlight,0);
    assert.equal(f.counts.writes,0);
    Object.assign(f.m,structuredClone(initial));f.state.messages=[f.m];
  }
  delete f.onSpeak;
  assert.ok((await f.speak()).audio);
  assert.equal(f.counts.calls,7);
});
test('实际 HTTP 首请求中断后继续写盘，重新请求复用并带回消息状态',{timeout:15000},async t=>{
  const dir=isolated(t),started=Promise.withResolvers(),gate=Promise.withResolvers(),closed=Promise.withResolvers();
  let calls=0;
  t.mock.method(AI,'speak',async(_s,_text,{dataDir})=>{calls++;started.resolve();await gate.promise;return Media.saveAudio(dataDir,wav);});
  const seed=S.initial();
  S.apply(seed,'role.save',{name:'模拟好友'});
  const m=S.message(seed,seed.roles[0],'assistant','今天晴天','text',{status:'sent'});
  const app=require('../server.cjs').createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>seed,mediaTimers:false,
    demoModel:true,resetPassword:false,providerUrlAllowlist:[],fcm:{credentialFile:''},updates:{updateDir:''}});
  try{
    const origin='http://127.0.0.1:'+(await app.listen()).port,headers={'content-type':'application/json',origin};
    const setup=await fetch(origin+'/api/setup',{method:'POST',headers,body:JSON.stringify({password:crypto.randomUUID()})});
    assert.equal(setup.status,200);
    headers.cookie=setup.headers.get('set-cookie').split(';')[0];
    headers['x-csrf-token']=(await setup.json()).csrfToken;
    const route='/api/voice/speak',controller=new AbortController();
    app.server.on('request',(req,res)=>{if(req.url===route)res.once('close',()=>closed.resolve());});
    const send=signal=>fetch(origin+route,{method:'POST',signal,headers,body:JSON.stringify({messageId:m.id})});
    const first=send(controller.signal);
    await started.promise;
    controller.abort();
    await assert.rejects(first,{name:'AbortError'});
    await closed.promise;gate.resolve();
    let saved;
    for(let i=0;i<100&&!saved;i++){
      const state=await (await fetch(origin+'/api/state',{headers})).json();
      saved=state.messages.find(x=>x.id===m.id)?.meta?.audio;
      if(!saved)await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.ok(saved);
    assert.deepEqual(Media.resolveAudioBytes(dir,saved).buffer,wav);
    const replay=await (await send()).json();
    assert.equal(replay.audio,saved);
    assert.equal(replay.state.messages.find(x=>x.id===m.id).meta.audio,saved);
    assert.equal(calls,1);
  }finally{gate.resolve();await app.close();}
});
