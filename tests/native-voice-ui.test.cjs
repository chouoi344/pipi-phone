// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const {appSource,appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8'),turn=()=>new Promise(resolve=>setImmediate(resolve));
const voice=appSource('voice-session');
const first='/api/media/'+'a'.repeat(64)+'.wav',second='/api/media/'+'b'.repeat(64)+'.mp3';
function fixture({native=true,accept=async()=>true}={}){
  const calls=[],listeners=new Map(),audios=[],notices=[];
  class Audio{constructor(data){this.src=data;this.paused=true;this.isConnected=false;audios.push(this);}async play(){this.paused=false;this.onplaying?.();}pause(){this.paused=true;}remove(){this.isConnected=false;}}
  const host={capabilities:{audioRoute:native},on:(name,listener)=>listeners.set(name,listener),playVoice:async(path,id)=>{calls.push(['play',path,id]);return accept();},pauseVoice:async id=>{calls.push(['pause',id]);return true;},resumeVoice:async id=>{calls.push(['resume',id]);return true;},stopVoice:async id=>{calls.push(['stop',id]);return true;}};
  const env={authEpoch:1,api:async()=>({ok:true}),view:{querySelector:()=>null},CSS:{escape:id=>id},window:{PipiNativeHost:host},Audio,crypto:require('node:crypto').webcrypto,URL,toast:value=>notices.push(value),paintSpeech(){},document:{body:{append:audio=>audio.isConnected=true}},displayMessages:rows=>rows,state:{messages:[{id:'first',roleId:'friend',type:'voice',meta:{audio:first}},{id:'next',roleId:'friend',sender:'assistant',type:'voice',meta:{audio:second}}]},route:{name:'chat',arg:'friend'},speechSession:null};
  linkAppDependencies(vm.createContext(env));
  const listener=voice.slice(voice.indexOf("  window.PipiNativeHost?.on?.('voice-playback'"),voice.indexOf('  function syncDictationState('));
  vm.runInContext(source.match(/^  const safeAudio.*$/m)[0]+['stopSpeech','markHeard','startSpeechAudio','finishSpeechAudio','playAudio'].map(name=>appFunction(name,'voice-session')).join('\n')+listener,env);
  return {env,calls,audios,notices,event:value=>listeners.get('voice-playback')(value)};
}
function readAloud(){
  const f=fixture({native:false}),e=f.env;
  e.state.messages[0].type='text';
  e.sessionWritable=()=>true;e.setState=state=>{e.state=state;};
  e.window.PipiEngine={serviceReady:()=>true};
  vm.runInContext(appFunction('speakMessage','voice-session'),e);
  return f;
}
test('取消朗读仍接收同步结果，二次点播只播放本地消息音频',async()=>{
  const {env:e,audios}=readAloud(),pending=Promise.withResolvers();
  let calls=0;
  e.state.messages[0].meta={};
  e.api=()=>{calls++;return pending.promise;};
  const start=e.speakMessage('first');
  await e.speakMessage('first');
  pending.resolve({audio:first,state:{messages:[{id:'first',type:'text',meta:{audio:first}}]}});
  await start;
  assert.equal(e.speechSession,null);
  assert.equal(audios.length,0);
  await e.speakMessage('first');
  assert.equal(calls,1);assert.equal(audios[0].src,first);
  e.stopSpeech();assert.ok(!audios[0].isConnected);
});
test('仅已存文本朗读的丢失或坏文件允许一次校验，断网、权限失败、普通语音不重合成',async()=>{
  for(const status of [404,200,403,503,0]){
    const {env:e,audios}=readAloud(),requests=[];
    e.api=async(route,body)=>{requests.push([route,body.messageId,body.repairAudio]);return {audio:second};};
    e.window.PipiNetwork={request:async()=>{if(!status)throw Error('offline');return {status,ok:status===200,blob:async()=>new Blob(['broken'])};}};
    await e.speakMessage('first');assert.equal(requests.length,0);
    audios[0].play=async()=>{throw Object.assign(Error(),{name:'NotSupportedError'});};
    await Promise.all([audios[0].onerror(),audios[0].onerror()]);
    if(status===404||status===200){
      assert.equal(audios[1].src,second);assert.ok(!audios[0].isConnected);
      await audios[1].onerror();
      assert.deepEqual(requests,[['/api/voice/speak','first',first]]);
    }else assert.deepEqual(requests,[]);
    e.stopSpeech();
    const before=requests.length;
    await e.playAudio(second,'next');await audios.at(-1).onerror();e.stopSpeech();
    assert.equal(requests.length,before);
  }
});
test('authenticated native playback handles play, pause, resume and stop without creating a browser audio element',async()=>{
 const f=fixture();await f.env.playAudio(first,'first');assert.deepEqual(f.calls,[['play',first,'first']]);assert.equal(f.audios.length,0);f.event({id:'first',phase:'playing'});assert.equal(f.env.speechSession.phase,'playing');f.env.playAudio(first,'first');assert.equal(f.env.speechSession.phase,'paused');assert.equal(f.calls.at(-1)[0],'pause');await f.env.playAudio(first,'first');assert.equal(f.calls.at(-1)[0],'resume');f.env.stopSpeech();assert.deepEqual(f.calls.at(-1),['stop','first']);assert.equal(f.env.speechSession,null);
});
test('a native ended event advances exactly once and ignores stale peer messages',async()=>{
 const f=fixture();f.env.state.messages[0].sender='assistant';for(const m of f.env.state.messages)m.meta.voiceUnread=true;await f.env.playAudio(first,'first');f.event({id:'first',phase:'ended'});await turn();assert.deepEqual(f.calls.at(-1),['play',second,'next']);assert.equal(f.env.speechSession.id,'next');const count=f.calls.length;f.event({id:'first',phase:'ended'});f.event({id:'first',phase:'error'});assert.equal(f.calls.length,count);assert.equal(f.audios.length,0);
});
test('old hosts, data audio and a denied native receipt keep the existing Web Audio playback',async()=>{
 for(const [native,data,accept]of [[false,first,async()=>true],[true,'data:audio/wav;base64,UklGRg==',async()=>true],[true,first,async()=>false]]){const f=fixture({native,accept});await f.env.playAudio(data,'first');assert.equal(f.audios.length,1);assert.equal(f.audios[0].paused,false);assert.equal(f.env.speechSession.phase,'playing');f.env.stopSpeech();assert.equal(f.audios[0].paused,true);}
});
test('a real native decode/network failure falls back once and cannot re-enter native for that clip',async()=>{
 const f=fixture();await f.env.playAudio(first,'first');f.event({id:'first',phase:'error'});await turn();assert.equal(f.audios.length,1);assert.equal(f.audios[0].paused,false);assert.equal(f.env.speechSession.nativeAudio,false);f.env.playAudio(first,'first');await f.env.playAudio(first,'first');assert.equal(f.calls.filter(call=>call[0]==='play').length,1);f.env.stopSpeech();
});
test('a late native receipt after stopping cannot revive the previous voice',async()=>{
 let release;const f=fixture({accept:()=>new Promise(resolve=>release=resolve)}),pending=f.env.playAudio(first,'first');f.env.stopSpeech();release(true);await pending;assert.equal(f.env.speechSession,null);assert.equal(f.audios.length,0);assert.equal(f.calls.at(-1)[0],'stop');
});
test('a lost native capability resumes through Web Audio and keeps subsequent pause local',async()=>{
 const f=fixture();await f.env.playAudio(first,'first');f.env.playAudio(first,'first');f.env.window.PipiNativeHost.capabilities.audioRoute=false;await f.env.playAudio(first,'first');assert.equal(f.env.speechSession.nativeAudio,false);assert.equal(f.audios.length,1);const count=f.calls.length;f.env.playAudio(first,'first');assert.equal(f.calls.length,count);assert.equal(f.audios[0].paused,true);f.env.stopSpeech();
});

test('连播跳过本人、旧消息、已听、过期、无效音频及其他好友，只标记下一条未听',async()=>{
  const f=fixture(),e=f.env,received=e.state.messages[1],heard=[];
  e.api=async(path,body)=>heard.push([path,body.messageId]);
  Object.assign(e.state.messages[0],{sender:'assistant'});e.state.messages[0].meta.voiceUnread=true;
  const make=(id,extra={},meta={})=>({...received,id,...extra,meta:{audio:second,voiceUnread:true,...meta}});
  e.state.messages.push(make('mine',{sender:'user'}),make('other',{roleId:'other'}),
    make('text',{type:'text'}),make('bad',{}, {audio:'invalid'}),make('expired',{},{expired:{kind:'voice'}}),
    make('heard',{},{voiceUnread:false}),make('fresh'));
  await e.playAudio(first,'first');f.event({id:'first',phase:'ended'});await turn();
  f.event({id:'fresh',phase:'playing'});
  assert.equal(e.speechSession.id,'fresh');assert.deepEqual(heard,[['/api/voice/heard','fresh']]);
  assert.equal(e.state.messages.at(-1).meta.voiceUnread,undefined);
  await e.playAudio(first,'first');f.event({id:'first',phase:'ended'});await turn();
  assert.equal(e.speechSession,null);assert.equal(heard.length,1);
  const incoming=make('click');e.state.messages.push(incoming);
  await e.playAudio(second,'click');f.event({id:'click',phase:'playing'});assert.equal(incoming.meta.voiceUnread,undefined);assert.equal(heard.length,2);
});

test('重听已听语音或自己的语音时不带出后面的未听消息',async()=>{
  for(const sender of ['assistant','user']){
    const f=fixture(),e=f.env;
    e.state.messages[0].sender=sender;e.state.messages[1].meta.voiceUnread=true;
    await e.playAudio(first,'first');f.event({id:'first',phase:'playing'});f.event({id:'first',phase:'ended'});await turn();
    assert.equal(e.speechSession,null);assert.equal(e.state.messages[1].meta.voiceUnread,true);
  }
});

test('起播失败不写已听，原生桥接受命令后也要等 playing，重复事件只写一次',async()=>{
  const f=fixture(),e=f.env,heard=[],m=e.state.messages[1];
  e.api=async(path,body)=>heard.push([path,body.messageId]);
  m.meta.voiceUnread=true;
  await e.playAudio(second,m.id);
  assert.equal(heard.length,0);assert.equal(m.meta.voiceUnread,true);
  f.event({id:m.id,phase:'playing'});f.event({id:m.id,phase:'playing'});
  assert.deepEqual(heard,[['/api/voice/heard',m.id]]);assert.equal(m.meta.voiceUnread,undefined);
});
for(const native of [true,false])test('解码失败且回退 404，保留未听 native='+native,async()=>{
  const f=fixture({native}),e=f.env,m=e.state.messages[1],heard=[],loads=[];
  m.meta.voiceUnread=true;
  e.api=async path=>heard.push(path);
  e.Audio.prototype.play=async()=>{throw Object.assign(Error(),{name:'NotSupportedError'});};
  e.window.PipiNetwork={request:async data=>{loads.push(data);return {ok:false,status:404};}};
  await e.playAudio(second,m.id);
  if(native)f.event({id:m.id,phase:'error'});
  await turn();assert.deepEqual(loads,[second]);assert.equal(e.speechSession,null);
  assert.equal(m.meta.voiceUnread,true);assert.deepEqual(heard,[]);
});
