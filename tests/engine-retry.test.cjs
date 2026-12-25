const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../lib/engine/models.cjs'),P=require('../lib/providers.cjs'),C=require('../lib/engine/model-catalog.cjs'),timers=require('node:timers/promises');
function state(){return {settings:{ai:{sources:[{id:'isolated',name:'隔离',baseUrl:'https://isolated.invalid',key:'ISOLATED'}],models:['main','backup','third'].map(id=>({id,sourceId:'isolated',model:id,kind:'chat',capabilities:['text'],maxContextTokens:10000,extraBody:{}})),assign:{chat:'main',chatFallbacks:['backup','third']}}}};}
const answer=()=>({choices:[{message:{role:'assistant',content:'好'}}]});
const failure=(code,upstreamStatus)=>Object.assign(new Error(code),{code,upstreamStatus});
function setup(t,request){t.mock.method(C,'resolveCapacity',async()=>({value:10000}));t.mock.method(P,'request',request);const waits=[];t.mock.method(timers,'setTimeout',async ms=>{waits.push(ms);});return waits;}
test('bounded retry recovers on same model with at most one automatic retry and unchanged configuration',async t=>{
 const calls=[],waits=setup(t,async c=>{calls.push(c.id);if(calls.length<2)throw failure('PROVIDER_NETWORK');return answer();}),s=state(),before=JSON.stringify(s.settings.ai.models);s.settings.ai.assign.chatFallbacks=[];
 assert.equal((await M.call(s,{messages:[]})).modelId,'main');assert.deepEqual(calls,['main','main']);assert.equal(waits.length,1);assert.ok(waits[0]>=1000&&waits[0]<1250);assert.equal(JSON.stringify(s.settings.ai.models),before);
 t.mock.restoreAll();

 const failCalls=[],failWaits=setup(t,async c=>{failCalls.push(c.id);throw failure('PROVIDER_NETWORK');});
 await assert.rejects(M.call(s,{messages:[]}),{code:'PROVIDER_NETWORK'});
 assert.deepEqual(failCalls,['main','main']);assert.equal(failWaits.length,1);assert.ok(failWaits[0]>=1000&&failWaits[0]<1250);
 t.mock.restoreAll();

 const emptyCalls=[];setup(t,async c=>{emptyCalls.push(c.id);return {choices:[{message:{content:''}}]};});
 await assert.rejects(M.call(s,{messages:[]}),{code:'PROVIDER_EMPTY'});
 assert.deepEqual(emptyCalls,['main','main']);
});
test('network timeout 429 5xx and empty responses exhaust each configured candidate in order',async t=>{
 const calls=[];setup(t,async c=>{calls.push(c.id);const n=calls.length;if(n<=2)throw failure(n%2?'PROVIDER_TIMEOUT':'PROVIDER_ERROR',n%2?undefined:429);if(n<=3)return {choices:[{message:{content:''}}]};return answer();});
 assert.equal((await M.call(state(),{messages:[]})).modelId,'third');assert.deepEqual(calls,['main','main','backup','third']);
});
test('all exhausted returns final upstream error, not an invented success',async t=>{
 const last=failure('PROVIDER_ERROR',503);let calls=0;setup(t,async()=>{calls++;throw last;});await assert.rejects(M.call(state(),{messages:[]}),e=>e===last);assert.equal(calls,4);
});
test('auth and parameter failures stop after one attempt',async t=>{
 for(const status of [400,401,403,422]){let calls=0;setup(t,async()=>{calls++;throw failure('PROVIDER_ERROR',status);});await assert.rejects(M.call(state(),{messages:[]}),e=>e.upstreamStatus===status);assert.equal(calls,1);t.mock.restoreAll();}
});
test('cancellation during retry delay stops without backup and clears real delay',async t=>{
 const controller=new AbortController();let calls=0;setup(t,async()=>{calls++;throw failure('PROVIDER_NETWORK');});t.mock.restoreAll();t.mock.method(C,'resolveCapacity',async()=>({value:10000}));t.mock.method(P,'request',async()=>{calls++;throw failure('PROVIDER_NETWORK');});
 const pending=M.call(state(),{messages:[],signal:controller.signal});setImmediate(()=>controller.abort());await assert.rejects(pending,{name:'AbortError'});assert.equal(calls,1);
});
test('usage storage failure never repeats a successful or failed model request',async t=>{
 for(const succeeds of [true,false]){let calls=0;setup(t,async()=>{calls++;if(!succeeds)throw failure('PROVIDER_NETWORK');return answer();});const storage=new Error('usage write failed');await assert.rejects(M.call(state(),{messages:[],onUsage:()=>{throw storage;}}),e=>e===storage);assert.equal(calls,1);t.mock.restoreAll();}
});
test('invalid primaries are rejected before fallback; unknown preparation errors remain visible',async t=>{
 const calls=[];setup(t,async c=>{calls.push(c.id);return answer();});const s=state();s.settings.ai.models[0].sourceId='missing';const prepared=[];
 await assert.rejects(M.call(s,{messages:[],prepareMessages:c=>prepared.push(c.id)}),{code:'PROVIDER_UNCONFIGURED'});
 assert.deepEqual(calls,[]);assert.deepEqual(prepared,[]);
 await assert.rejects(M.call(state(),{messages:[],prepareMessages:()=>{throw new TypeError('bug');}}),{name:'TypeError',message:'bug'});assert.deepEqual(calls,[]);
});
test('cancellation before preparation never starts an upstream request',async t=>{let calls=0;setup(t,async()=>{calls++;return answer();});const controller=new AbortController();controller.abort();await assert.rejects(M.call(state(),{messages:[],signal:controller.signal}),{name:'AbortError'});assert.equal(calls,0);});
test('initial chat configuration rejects unavailable primary but explicit selection still reports it',async t=>{
 setup(t,async()=>answer());const s=state();s.settings.ai.models[0].sourceId='missing';await assert.rejects(M.resolveChat(s),{code:'PROVIDER_UNCONFIGURED'});await assert.rejects(M.resolveChat(s,'chat',{modelId:'main'}),{code:'PROVIDER_UNCONFIGURED'});
 s.settings.ai.models=s.settings.ai.models.slice(0,1);await assert.rejects(M.resolveChat(s),{code:'PROVIDER_UNCONFIGURED'});
});

test('mixed transient and empty errors switch to the configured fallback after two requests',async t=>{
 const calls=[];setup(t,async c=>{calls.push(c.id);if(c.id!=='main')return answer();if(calls.length%2)throw failure('PROVIDER_NETWORK');return {choices:[{message:{content:''}}]};});
 assert.equal((await M.call(state(),{messages:[]})).modelId,'backup');assert.deepEqual(calls,['main','main','backup']);
});

test('missing primary reports configuration without using configured fallback models',async t=>{
 const calls=[];setup(t,async c=>{calls.push(c.id);throw failure('PROVIDER_NETWORK');});const s=state();s.settings.ai.assign.chat='';
 await assert.rejects(M.call(s,{messages:[]}),{code:'PROVIDER_UNCONFIGURED'});assert.deepEqual(calls,[]);
 s.settings.ai.assign.chat='main';s.settings.ai.models[0].sourceId='missing';
 await assert.rejects(M.call(s,{messages:[]}),{code:'PROVIDER_UNCONFIGURED'});assert.deepEqual(calls,[]);
 s.settings.ai.assign.chatFallbacks=[];await assert.rejects(M.call(s,{messages:[]}),{code:'PROVIDER_UNCONFIGURED'});assert.equal(calls.length,0);
});

test('summary failure uses a single retry and ordered chat fallbacks',async t=>{
 const calls=[],waits=setup(t,async c=>{calls.push(c.id);throw failure('PROVIDER_NETWORK');}),s=state();s.settings.ai.assign.compress='main';
 await assert.rejects(M.call(s,{purpose:'compress',messages:[]}),{code:'PROVIDER_NETWORK'});assert.deepEqual(calls,['main','main','backup','third']);assert.equal(waits.length,1);
});

test('respect Retry-After, explicit quota and interrupted response across all candidates',async t=>{
 for(const hint of ['4',new Date(Date.now()+6000).toUTCString()]){
  let count=0;const waits=setup(t,async()=>{if(++count===1)throw Object.assign(failure('PROVIDER_ERROR',429),{resHeaders:{'retry-after':hint}});return answer();});
  const usage=[];await M.call(state(),{messages:[],onUsage:x=>usage.push(x)});
  assert.equal(count,2);assert.equal(waits.length,1);assert.ok(waits[0]>=4000);
  assert.deepEqual(usage.map(x=>x.phase),['initial','retry']);assert.equal(usage[0].usageMissing,true);assert.equal(usage[0].inputTokens,0);t.mock.restoreAll();
 }
 for(const fault of [Object.assign(failure('PROVIDER_ERROR',429),{rawBody:'{"error":{"code":"insufficient_quota"}}'}),
  Object.assign(failure('PROVIDER_ERROR',429),{resHeaders:{'retry-after':'600'}}),Object.assign(failure('PROVIDER_NETWORK'),{resultUnknown:true})]){
  let count=0;const delays=setup(t,async()=>{count++;throw fault;});
  await assert.rejects(M.call(state(),{messages:[]}),e=>e===fault);assert.equal(count,1);assert.equal(delays.length,0);t.mock.restoreAll();
 }
});

test('explicit billing and credentials failures never rotate candidates or retry a 429 rate limit',async t=>{
 for(const message of ['余额已耗尽','You exceeded your current quota, please check your plan and billing details.','Credits exhausted','API Key invalid','Unauthorized','billing_hard_limit_reached']){
  const error=Object.assign(failure('PROVIDER_ERROR',429),{rawBody:JSON.stringify({error:{message}})});
  let count=0;setup(t,async()=>{count++;throw error;});
  await assert.rejects(M.call(state(),{messages:[]}),e=>e===error);assert.equal(count,1);assert.match(P.friendlyUpstreamReason(error),/令牌无效|余额或额度不足/);t.mock.restoreAll();
 }
 assert.equal(P.permanentFailure({upstreamStatus:429,rawBody:'TPM quota exceeded per minute'}),false);
});

const S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),Memory=require('../lib/engine/modules/memory.cjs');
const Life=require('../lib/engine/modules/life-moments.cjs'),Pipeline=require('../lib/engine/pipeline.cjs');
const empty=()=>({choices:[{message:{role:'assistant',content:''},finish_reason:'stop'}]});
function actualTurn(t,successful=false){
 let s=S.initial();
 S.apply(s,'role.save',{name:'隔离测试',prompt:'常去图书馆',momentsAutoEnabled:true});
 Registry.ensure(s);s.settings.ai=state().settings.ai;s.settings.ai.assign={chat:'main',compress:'main',chatFallbacks:['backup']};
 s.settings.ai.sources[0].baseUrl='https://retry.invalid';
 const roleId=s.roles[0].id,at=Date.now(),calls=[];
 const last=S.message(s,s.roles[0],'user','我喜欢蓝色');
 setup(t,async c=>{calls.push(c.id);return successful&&c.id==='backup'?answer():empty();});
 const ctx={roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),clock:()=>at,now:at,isBusy:()=>false,signal:new AbortController().signal};
 async function reload(){
  const fs=require('node:fs'),path=require('node:path'),stored=require('./fixtures/stored-state.cjs');
  const dataDir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pipi-retry-restart-'));
  const start=()=>require('../server.cjs').createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false});
  try{
   const first=start();
   try{stored.writeState(first.db,s);}finally{await first.close();}
   const reopened=start();
   try{s=stored.readState(reopened.db);}finally{await reopened.close();}
   return s;
  }finally{fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});}
 }
 return {s,roleId,ctx,last,calls,reload};
}
test('正式聊天纯空 stop 重试主模型一次后由备用交付',async t=>{
 const {ctx,calls}=actualTurn(t,true);
 assert.equal(await Pipeline.run({...ctx,now:ctx.clock}),'好');assert.deepEqual(calls,['main','main','backup']);
});
test('正式日程全空耗尽候选后当天终止，重载不复投',async t=>{
 const {ctx,s,roleId,calls,reload}=actualTurn(t);
 Schedule.saveSettings(s,roleId,{autoGenerate:true,weatherEnabled:false});
 s.engine.data.schedule.profiles={[roleId]:{identity:'学生'}};
 const tick=()=>Schedule.jobs[0].run({...ctx,backgroundRoleId:roleId,getActiveChatRoles:()=>[roleId]});
 await tick();assert.deepEqual(calls,['main','main','backup']);
 const row=(await reload()).engine.data.schedule.generation[roleId];
 assert.equal(row.status,'failed');assert.equal(row.terminal,true);
 await tick();assert.equal(calls.length,3);
});
test('自动提炼空回复只发一次，持久化失败范围，10 分钟和再过 60 分钟各补一次',async t=>{
 const {ctx,s,roleId,last,calls,reload}=actualTurn(t);
 Registry.apply(s,'memory',{enabled:true,autoExtract:true});
 s.engine.data.memory={cursors:{[roleId]:{roundsSinceExtract:1,lastTurnAt:ctx.now-7200000}}};
 const tick=ms=>Memory.jobs[0].run({...ctx,now:ctx.now+ms,clock:()=>ctx.now+ms});
 await tick(0);assert.deepEqual(calls,['main']);
 assert.equal((await reload()).engine.data.memory.cursors[roleId].failedRanges[0].through,last.id);
 await tick(600000-1);assert.equal(calls.length,1);
 for(let i=1;i<=3;i++){
   if(i===2){await tick(4200000-1);assert.equal(calls.length,2);}
   await tick([0,600000,4200000,86400000][i]);
   const cursor=(await reload()).engine.data.memory.cursors[roleId];
   assert.equal(cursor.failedRanges[0].retries,Math.min(i,2));
   assert.equal(cursor.failedRanges[0].paused,i>=2);
   assert.equal(cursor.messageId,undefined);
   assert.deepEqual(calls,Array(1+Math.min(i,2)).fill('main'));
 }
});
test('正式动态全空耗尽候选后该次机会终止，重载不复投',async t=>{
 const {ctx,s,roleId,calls,reload}=actualTurn(t);
 Life.saveRoleSettings(s,roleId,{enabled:true,dailyMax:1,useChat:false,useMemory:false});
 ctx.scheduleSnapshot=()=>({day:'2026-12-17',version:'v',phone:'free',currentSlot:{startAt:ctx.now,endAt:ctx.now+600000,activity:'散步'}});
 await assert.rejects(Life.runNow(ctx),{code:'PROVIDER_EMPTY'});assert.deepEqual(calls,['main','main','backup']);
 await reload();assert.equal((await Life.runNow(ctx)).status,'failed');assert.equal(calls.length,3);
});
for(const kind of ['reasoning','length','receipt'])test('防重复保护保留 '+kind,async t=>{
 const calls=[];setup(t,async c=>{
  calls.push(c.id);const data=empty();
  if(kind==='reasoning')data.choices[0].message.reasoning_content='草稿';
  if(kind==='length')data.choices[0].finish_reason='length';
  return data;
 });
 const messages=kind==='receipt'?[{role:'tool',tool_call_id:'done',content:'已兑现'}]:[];
 await assert.rejects(M.call(state(),{messages,stopOnDraft:true,completeChatReply:true}),{manualRetry:true});
 assert.deepEqual(calls,['main']);
});
