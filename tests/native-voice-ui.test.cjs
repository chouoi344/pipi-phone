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
  const env={window:{PipiNativeHost:host},Audio,crypto:require('node:crypto').webcrypto,URL,toast:value=>notices.push(value),paintSpeech(){},document:{body:{append:audio=>audio.isConnected=true}},displayMessages:rows=>rows,state:{messages:[{id:'first',roleId:'friend',type:'voice',meta:{audio:first}},{id:'next',roleId:'friend',type:'voice',meta:{audio:second}}]},route:{name:'chat',arg:'friend'},speechSession:null};
  linkAppDependencies(vm.createContext(env));
  const listener=voice.slice(voice.indexOf("  window.PipiNativeHost?.on?.('voice-playback'"),voice.indexOf('  function syncDictationState('));
  vm.runInContext(source.match(/^  const safeAudio.*$/m)[0]+['stopSpeech','startSpeechAudio','finishSpeechAudio','playAudio'].map(name=>appFunction(name,'voice-session')).join('\n')+listener,env);
  return {env,calls,audios,notices,event:value=>listeners.get('voice-playback')(value)};
}
test('authenticated native playback handles play, pause, resume and stop without creating a browser audio element',async()=>{
 const f=fixture();await f.env.playAudio(first,'first');assert.deepEqual(f.calls,[['play',first,'first']]);assert.equal(f.audios.length,0);f.event({id:'first',phase:'playing'});assert.equal(f.env.speechSession.phase,'playing');f.env.playAudio(first,'first');assert.equal(f.env.speechSession.phase,'paused');assert.equal(f.calls.at(-1)[0],'pause');await f.env.playAudio(first,'first');assert.equal(f.calls.at(-1)[0],'resume');f.env.stopSpeech();assert.deepEqual(f.calls.at(-1),['stop','first']);assert.equal(f.env.speechSession,null);
});
test('a native ended event advances exactly once and ignores stale peer messages',async()=>{
 const f=fixture();await f.env.playAudio(first,'first');f.event({id:'first',phase:'ended'});await turn();assert.deepEqual(f.calls.at(-1),['play',second,'next']);assert.equal(f.env.speechSession.id,'next');const count=f.calls.length;f.event({id:'first',phase:'ended'});f.event({id:'first',phase:'error'});assert.equal(f.calls.length,count);assert.equal(f.audios.length,0);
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
