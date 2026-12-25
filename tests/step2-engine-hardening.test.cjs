// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const {checkAbort}=require('../public/network-request.js');
const test=require('node:test'),assert=require('node:assert/strict');
const {setTimeout:wait,setImmediate:turn}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const AI=require('../lib/providers.cjs'),Pipeline=require('../lib/engine/pipeline.cjs'),Memory=require('../lib/engine/modules/memory.cjs'),Store=require('../lib/engine/memory-store.cjs'),Voice=require('../lib/engine/modules/voice.cjs');
const deferred=()=>{let resolve;const promise=new Promise(ok=>{resolve=ok;});return {promise,resolve};};
async function until(check){for(let i=0;i<400;i++){if(check())return;await wait(5);}throw Error('isolated engine work did not settle');}
function fixture(t){
  const state=S.initial();R.ensure(state);S.apply(state,'role.save',{name:'隔离加固好友',voiceMode:'off'});
  for(const module of R.list())if(module.settings.some(field=>field.key==='enabled'))R.apply(state,module.id,{enabled:false});
  const roleId=state.roles[0].id;let clock=100;
  R.apply(state,'waiting',{enabled:true,idleSeconds:0,maxWaitSeconds:1,cancelOnNewMessage:true});
  const runtime=Runtime.create({getState:()=>structuredClone(state),mutate:fn=>({value:fn(state),state}),now:()=>clock++});
  t.after(()=>runtime.close());
  return {state,roleId,runtime,add:(type,content)=>S.message(state,S.role(state,roleId),'user',content,type,{status:'pending',meta:type==='voice'?{audio:'data:audio/wav;base64,UklGRg=='}:undefined})};
}

test('voice batch runs concurrently, preserves an individual 403, and retargets to the last valid message',async t=>{
  const gate=deferred(),seen=[],requests=[];
  t.after(()=>gate.resolve()); // Release before fixture teardown waits for transcription.
  const f=fixture(t);
  const text=f.add('text','文字仍然有效'),good=f.add('voice',''),bad=f.add('voice','');
  good.meta.audio+='GOOD';bad.meta.audio+='BAD';
  t.mock.method(AI,'understandVoice',async(_state,audio)=>{seen.push(audio);await gate.promise;if(audio.endsWith('BAD'))throw Object.assign(Error('denied'),{upstreamStatus:403,rawBody:'{"error":{"message":"key has no permission for this model"}}'});return {text:'识别成功',contentEmotion:'开心',voiceEmotion:'温柔'};});
  t.mock.method(Pipeline,'run',async request=>{requests.push(request);return '收到你的文字和语音。';});
  for(const m of [text,good,bad])f.runtime.enqueue(f.roleId,m.id);await until(()=>seen.length===2);assert.equal(requests.length,0);
  gate.resolve();await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(text.status,'sent');assert.equal(good.status,'sent');assert.equal(good.meta.transcript,'识别成功');assert.equal(bad.status,'error');assert.match(bad.error,/权限|无权/);
  assert.equal(requests.length,1);assert.equal(requests[0].targetId,good.id);
  const run=Object.values(f.state.engine.data.execution.runs)[0];assert.equal(run.targetId,good.id);assert.equal(run.status,'completed');
  assert.ok(run.acceptedAt<=run.modelCompletedAt&&run.modelCompletedAt<=run.deliveredAt);
  assert.equal(f.state.engine.roundTimings.length,1);
});

test('all failed voices end the round without a chat model call or generic overwrite',async t=>{
  const f=fixture(t),a=f.add('voice',''),b=f.add('voice','');let calls=0;
  t.mock.method(AI,'understandVoice',async()=>{throw Object.assign(Error('denied'),{upstreamStatus:403,rawBody:'<html>Cloudflare WAF Access Denied</html>'});});
  t.mock.method(Pipeline,'run',async()=>{calls++;return 'must not run';});
  f.runtime.enqueue(f.roleId,a.id);f.runtime.enqueue(f.roleId,b.id);await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(calls,0);assert.equal(a.status,'error');assert.equal(b.status,'error');assert.match(a.error,/防火墙/);assert.equal(a.error,b.error);
  assert.equal(Object.keys(f.state.engine.data.execution.runs).length,0);assert.equal(f.runtime.active,0);
});

test('a later chat model failure cannot overwrite the precise error of an excluded voice',async t=>{
  const f=fixture(t),text=f.add('text','仍需回复'),voice=f.add('voice','');
  t.mock.method(AI,'understandVoice',async()=>{throw Object.assign(Error('denied'),{upstreamStatus:403,rawBody:'{"error":{"message":"permission denied"}}'});});
  t.mock.method(Pipeline,'run',async()=>{throw Object.assign(Error('overloaded'),{upstreamStatus:503});});
  f.runtime.enqueue(f.roleId,text.id);f.runtime.enqueue(f.roleId,voice.id);await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(text.status,'error');assert.equal(voice.status,'error');assert.match(voice.error,/权限|无权/);assert.match(text.error,/503/);assert.notEqual(text.error,voice.error);
});

test('aborting concurrent voice understanding leaves pending messages available for the replacement round',async t=>{
  const f=fixture(t),a=f.add('voice',''),b=f.add('voice','');let entered=0,calls=0;
  t.mock.method(AI,'understandVoice',async(_state,_audio,{signal})=>{entered++;await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));});
  t.mock.method(Pipeline,'run',async()=>{calls++;return 'must not run';});
  f.runtime.enqueue(f.roleId,a.id);f.runtime.enqueue(f.roleId,b.id);await until(()=>entered===2);f.runtime.cancel(f.roleId,{keepPending:true});await until(()=>f.runtime.active===0);
  assert.equal(a.status,'pending');assert.equal(b.status,'pending');assert.equal(a.error,undefined);assert.equal(calls,0);
});

test('runtime queues new background work until foreground delivery releases its active slot',async t=>{
  const gate=deferred();let entered=false,backgroundCalls=0;
  t.after(()=>gate.resolve());
  const f=fixture(t);
  t.mock.method(Pipeline,'run',async()=>{entered=true;await gate.promise;return '回复完成。';});
  const message=f.add('text','先回复我');f.runtime.enqueue(f.roleId,message.id);await until(()=>entered);
  const background=f.runtime.runBackground(()=>{backgroundCalls++;});
  await turn();assert.equal(backgroundCalls,0);assert.equal(f.runtime.backgroundQueued,1);
  gate.resolve();await background;assert.equal(backgroundCalls,1);assert.equal(f.runtime.active,0);
});

test('resuming delivery keeps the original acceptance and model completion timestamps',async t=>{
  const f=fixture(t),message=f.add('text','继续接收');let calls=0;
  const E=require('../lib/engine/execution.cjs');
  Object.assign(E.start(f.state,{id:'isolated-resume',roleId:f.roleId}),{targetId:message.id,answer:'已保存的回复。',segments:['已保存的回复。'],memoryRead:null,resumeDelivery:true,status:'interrupted',acceptedAt:1,modelCompletedAt:2});
  t.mock.method(Pipeline,'run',async()=>{calls++;return 'must not run';});
  f.runtime.enqueue(f.roleId,message.id);await until(()=>!f.runtime.isBusy(f.roleId));
  const run=f.state.engine.data.execution.runs['isolated-resume'];assert.equal(calls,0);assert.equal(run.acceptedAt,1);assert.equal(run.modelCompletedAt,2);assert.ok(run.deliveredAt>2);
});

function recallFixture(){
  const state=S.initial();R.ensure(state);S.apply(state,'role.save',{name:'隔离记忆好友'});const roleId=state.roles[0].id;
  R.apply(state,'memory',{enabled:true,maxInjectCount:1,useEmbedding:true});
  for(let i=0;i<6;i++)Store.upsertCard(null,state,roleId,{id:'card-'+i,content:i===5?'喜欢金桔':'日常记录 '+i,createdAt:i+1});
  state.settings.ai.assign.embedding='isolated';state.settings.ai.assign.rerank='isolated';
  return {state,roleId};
}
function simulateTimeout(t,expected){
  const timeouts=[];t.mock.method(AbortSignal,'timeout',milliseconds=>{timeouts.push(milliseconds);const controller=new AbortController();setImmediate(()=>controller.abort(new DOMException('isolated timeout','TimeoutError')));return controller.signal;});
  t.after(()=>assert.deepEqual(timeouts,expected));
}
const aborting=signal=>new Promise((_,reject)=>{checkAbort(signal);signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});

test('an embedding timeout uses the whole 3.5s recall budget and skips reranking',async t=>{
  const f=recallFixture();simulateTimeout(t,[3500]);
  const result=await Memory.recallForPrompt(f.state,f.roleId,'金桔',{modelApi:{embed:async(_s,_q,{signal})=>aborting(signal),rerank:async()=>assert.fail('recall deadline already elapsed')}});
  assert.equal(result.cards[0].content,'喜欢金桔');
});

test('reranking shares the embedding deadline and its timeout keeps lexical recall',async t=>{
  const f=recallFixture();simulateTimeout(t,[3500]);let embeddingSignal,ranked=false;
  const result=await Memory.recallForPrompt(f.state,f.roleId,'金桔',{modelApi:{
    embed:async(_s,_q,{signal})=>{embeddingSignal=signal;return [1,0];},
    rerank:async(_s,_q,_c,{signal})=>{assert.equal(signal,embeddingSignal);ranked=true;return aborting(signal);}
  }});
  assert.equal(ranked,true);
  assert.equal(result.cards[0].content,'喜欢金桔');
});

test('outer cancellation is rethrown from embedding instead of continuing the recall',async t=>{
  const f=recallFixture(),controller=new AbortController();let ranked=false;
  const task=Memory.recallForPrompt(f.state,f.roleId,'金桔',{signal:controller.signal,modelApi:{embed:async(_s,_q,{signal})=>{controller.abort();return aborting(signal);},rerank:async()=>{ranked=true;return [];}}});
  await assert.rejects(task,{name:'AbortError'});assert.equal(ranked,false);
});

function voiceState(){
  const state=S.initial();R.ensure(state);S.apply(state,'role.save',{name:'隔离语音好友',voiceMode:'emotional'});
  state.settings.ai.sources.push({id:'local',baseUrl:'https://isolated.invalid',key:'ISOLATED'});
  state.settings.ai.models.push({id:'tts',sourceId:'local',model:'tts-1',kind:'tts',capabilities:[],voice:'alloy'});state.settings.ai.assign.tts='tts';return state;
}
test('emotional voice has a 12s local timeout and returns text fallback without an outer signal',async t=>{
  const state=voiceState();simulateTimeout(t,[12000]);t.mock.method(AI,'speak',async(_s,_t,{signal})=>aborting(signal));
  const result=await sendVoice(state,state.roles[0],{text:'别怕，我在这里。',userText:'我害怕',mutate:fn=>fn(state)});
  assert.equal(result.type,'text');assert.equal(result.content,'别怕，我在这里。');assert.match(state.engine.data.voice.lastError.message,/timeout/);
});

test('emotional voice rethrows the caller cancellation instead of recording a local failure',async t=>{
  const state=voiceState(),controller=new AbortController();t.mock.method(AI,'speak',async(_s,_t,{signal})=>{controller.abort();return aborting(signal);});
  await assert.rejects(sendVoice(state,state.roles[0],{text:'别怕，我在这里。',signal:controller.signal,mutate:fn=>fn(state)}),{name:'AbortError'});
  assert.equal(state.engine.data.voice.lastError,undefined);
});
