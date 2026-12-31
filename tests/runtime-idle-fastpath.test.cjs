// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs'),J=require('../lib/engine/scheduler.cjs'),T=require('../lib/engine/time.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){for(let i=0;i<400;i++){if(check())return;await wait(5);}throw Error('Isolated runtime did not finish');}
function fixture(t,{at=Date.parse('2026-11-28T12:00:00Z'),read=state=>structuredClone(state)}={}){
  let state=sampleState(),revision=0,external=0,reads=0,ready=true;
  state.messages=[];state.roles=state.roles.slice(0,1);state.settings.timezone='UTC';
  state.roles[0].outreachEnabled=false;state.roles[0].momentsAutoEnabled=false;
  R.apply(state,'schedule',{enabled:false});R.apply(state,'memory',{enabled:false});
  const writes=[],roleId=state.roles[0].id;
  const getState=()=>{reads++;return read(state);};
  const mutate=(fn,options)=>{
    const before=structuredClone(state),next=structuredClone(state),value=fn(next);
    state=next;revision++;writes.push({before,after:structuredClone(state),options});
    return {value,state:structuredClone(state)};
  };
  const config={id:'isolated',capabilities:['text'],maxContextTokens:128000};
  const api={resolve:()=>config,call:async()=>({message:{content:'第一句。第二句。'},model:config,modelId:config.id})};
  const runtime=Runtime.create({getState,getRevision:()=>revision+':'+external,mutate,isInitialized:()=>ready,now:()=>at,modelApi:api,demoModel:true});
  t.after(()=>runtime.close());
  return {runtime,roleId,getState,mutate,writes,api,config,state:()=>state,reads:()=>reads,clock:()=>at,setClock:value=>{at=value;},setReady:value=>{ready=value;},externalChange:fn=>{fn(state);external++;}};
}
test('59 unchanged idle ticks make no state reads or background scans; minute maintenance still runs',async t=>{
  const f=fixture(t);let jobs=0;t.mock.method(R,'runJobs',async()=>{jobs++;});
  await f.runtime.tick();assert.equal(f.reads(),1);
  const at=f.clock();
  for(let second=1;second<60;second++){f.setClock(at+second*1000);await f.runtime.tick();}
  assert.equal(f.reads(),1);assert.equal(jobs,1);
  f.setClock(at+60000);await f.runtime.tick();assert.equal(f.reads(),2);assert.equal(jobs,2);
});
test('an external database stamp invalidates the idle result immediately',async t=>{
  const f=fixture(t),seen=[];t.mock.method(R,'runJobs',async ctx=>seen.push(ctx.getState().profile.name));
  await f.runtime.tick();f.externalChange(s=>{s.profile.name='外部连接刚保存';});
  f.setClock(f.clock()+1);await f.runtime.tick();
  assert.equal(f.reads(),2);assert.equal(seen.at(-1),'外部连接刚保存');
});
test('a reminder wakes at its exact deadline without an intervening write and delivers once',async t=>{
  const f=fixture(t),at=f.clock();t.mock.method(R,'runJobs',async()=>{});
  J.add(f.state(),f.roleId,{note:'精确到期的隔离提醒',userRequested:true,schedule:{type:'once',at:at+2500}},at);
  await f.runtime.tick();f.setClock(at+2499);await f.runtime.tick();assert.equal(f.reads(),1);assert.equal(f.state().messages.length,0);
  f.setClock(at+2500);await f.runtime.tick();assert.equal(f.state().messages.at(-1).content,'精确到期的隔离提醒');
  await f.runtime.tick();assert.equal(f.state().messages.length,1);
});
test('an AI reminder wakes the idle app on schedule inside quiet hours without extra polling',async t=>{
  const f=fixture(t,{at:Date.parse('2032-03-16T05:59:57.500Z')}),at=f.clock(),calls=[];
  t.mock.method(R,'runJobs',async()=>{});
  R.apply(f.state(),'outreach',{quietHoursEnabled:true,quietStart:'22:00',quietEnd:'07:00'});
  R.apply(f.state(),'segments',{enabled:false});
  f.api.call=async()=>{calls.push(f.clock());return {message:{content:'赶上车了吗？'},model:f.config,modelId:f.config.id};};
  const job=J.add(f.state(),f.roleId,{note:'问问早班车',userRequested:false,schedule:{type:'once',at:at+2500}},at);
  await f.runtime.tick();const reads=f.reads();
  for(const delta of [1000,2000,2499]){f.setClock(at+delta);await f.runtime.tick();}
  assert.equal(f.reads(),reads);assert.equal(calls.length,0);
  f.setClock(at+2500);await f.runtime.tick();await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(calls,[at+2500]);assert.equal(f.state().messages.at(-1).content,'赶上车了吗？');
  assert.equal(f.state().engine.jobs.find(j=>j.id===job.id).status,'completed');
  f.setClock(at+2500+3600000);await f.runtime.tick();assert.deepEqual(calls,[at+2500]);
});
test('pending payments still refund at their deadline while the revision is unchanged',async t=>{
  const f=fixture(t),at=f.clock();R.apply(f.state(),'actions',{refundHours:1});
  S.apply(f.state(),'wallet.transfer',{roleId:f.roleId,amountCents:100,type:'transfer',requestId:'idle-refund'});
  const payment=f.state().wallet.transactions.at(-1);payment.createdAt=at-3600000+2500;
  await f.runtime.tick();const reads=f.reads();f.setClock(at+2499);await f.runtime.tick();assert.equal(f.reads(),reads);assert.equal(f.state().wallet.transactions.at(-1).status,'pending');
  f.setClock(at+2500);await f.runtime.tick();assert.equal(f.state().wallet.transactions.at(-1).status,'returned');
});
test('status expiry forces a fresh read even though storage did not change',async t=>{
  let at=Date.parse('2026-11-28T12:00:00Z');t.mock.method(Date,'now',()=>at);
  const f=fixture(t,{at,read:state=>S.defaults(structuredClone(state))}),seen=[];
  f.state().profile.status={preset:'busy',description:'隔离状态',startedAt:at-1000,expiresAt:at+2500};
  t.mock.method(R,'runJobs',async ctx=>seen.push(ctx.getState().profile.status));
  await f.runtime.tick();at+=2500;f.setClock(at);await f.runtime.tick();
  assert.equal(f.reads(),2);assert.equal(seen.at(-1),null);
});
test('local midnight wakes daily jobs before the minute maintenance interval',async t=>{
  const f=fixture(t,{at:Date.parse('2026-11-28T23:59:58Z')}),days=[];
  t.mock.method(R,'runJobs',async ctx=>days.push(T.dayKey(ctx.now,'UTC')));
  await f.runtime.tick();f.setClock(f.clock()+2000);await f.runtime.tick();
  assert.deepEqual(days,['2026-11-28','2026-11-29']);assert.equal(f.reads(),2);
});
test('a suspended runtime rechecks immediately on resume; a backward clock also rechecks',async t=>{
  const f=fixture(t);let jobs=0;t.mock.method(R,'runJobs',async()=>{jobs++;});
  await f.runtime.tick();f.setReady(false);await f.runtime.tick();assert.equal(f.reads(),1);
  f.setReady(true);await f.runtime.tick();assert.equal(f.reads(),2);
  f.setClock(f.clock()-1000);await f.runtime.tick();assert.equal(f.reads(),3);assert.equal(jobs,3);
});
test('a slow background pass rechecks the current time on the next second',async t=>{
  const f=fixture(t);let jobs=0;
  t.mock.method(R,'runJobs',async()=>{if(++jobs===1)f.setClock(f.clock()+5000);});
  await f.runtime.tick();f.setClock(f.clock()+1000);await f.runtime.tick();
  assert.equal(jobs,2);assert.equal(f.reads(),2);
});
test('a schedule slot boundary wakes before minute maintenance',async t=>{
  const f=fixture(t),at=f.clock(),seen=[];
  f.state().engine.data.schedule.days={[f.roleId]:{day:'2026-11-28',timelineVersion:2,endAt:at+3600000,slots:[{startAt:at-1000,endAt:at+2500},{startAt:at+2500,endAt:at+3600000}]}};
  t.mock.method(R,'runJobs',async ctx=>seen.push(ctx.now));
  await f.runtime.tick();f.setClock(at+2499);await f.runtime.tick();assert.equal(f.reads(),1);
  f.setClock(at+2500);await f.runtime.tick();assert.deepEqual(seen,[at,at+2500]);
});
test('main-chat moments comments wake in one second without reading chat history',async t=>{
  const Models=require('../lib/engine/models.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),s=S.initial();let at=Date.parse('2026-11-29T12:00:00Z'),reads=0,jobs=0;
  S.apply(s,'role.save',{name:'后台模型专用好友',outreachEnabled:false,momentsAutoEnabled:true});const roleId=s.roles[0].id;
  Models.save(s,{...s.settings.ai,sources:[...s.settings.ai.sources,{id:'helper',name:'Synthetic main',baseUrl:'http://127.0.0.1:1/v1',key:'SYNTHETIC'}],models:[{id:'helper',sourceId:'helper',model:'synthetic-main',kind:'chat',capabilities:['text']}],assign:{...s.settings.ai.assign,chat:'helper',background:'retired'}});
  Schedule.saveSettings(s,roleId,{enabled:true,autoGenerate:false,weatherEnabled:false});Schedule.saveForRole(s,roleId,{slots:[{start:'00:00',end:'23:59',activity:'阅读',phone:'free',restType:'none'}]},at);
  s.moments.push({id:'own-post',authorId:roleId,content:'看书',visibility:'all',comments:[{id:'user-comment',authorId:'me',content:'好看吗'}]});
  t.mock.method(R,'runJobs',async()=>{jobs++;});
  const runtime=Runtime.create({getState:()=>{throw Error('background deadline must not read chat history');},getMetadata:()=>{reads++;return structuredClone({...s,messages:[]});},getRevision:()=>0,getLastUserMessage:()=>null,mutate:fn=>({value:fn(s),state:s}),now:()=>at});t.after(()=>runtime.close());
  await runtime.tick();assert.equal(jobs,1);at+=999;await runtime.tick();assert.equal(reads,1);at++;await runtime.tick();assert.equal(jobs,2);assert.equal(reads,2);
});
test('reply recovery data and the processed user statuses commit atomically; bubble writes append only',async t=>{
  const f=fixture(t);R.apply(f.state(),'waiting',{idleSeconds:.01,maxWaitSeconds:1});R.apply(f.state(),'segments',{intervalMode:'random',minSeconds:.01,maxSeconds:.01});
  const user=S.message(f.state(),S.role(f.state(),f.roleId),'user','隔离回复测试','text',{status:'pending'});
  f.runtime.enqueue(f.roleId,user.id);await until(()=>!f.runtime.isBusy(f.roleId));
  const saved=f.writes.filter(row=>Object.values(row.after.engine.data.execution.runs).some(run=>run.answer)&&!Object.values(row.before.engine.data.execution.runs).some(run=>run.answer));
  assert.equal(saved.length,1);assert.equal(S.find(saved[0].after.messages,user.id).status,'sent');
  assert.deepEqual(saved[0].options,{messages:{roleId:f.roleId,ids:[user.id]}});
  const bubbles=f.writes.filter(row=>row.after.messages.length>row.before.messages.length);
  assert.equal(bubbles.length,2);assert.ok(bubbles.every(row=>row.options.messages.roleId===f.roleId&&row.options.messages.append===true));
  assert.deepEqual(f.state().messages.filter(message=>message.sender==='assistant').map(message=>message.content),['第一句。','第二句。']);
});
test('the first real background pass and its wake calculation never request cold chat history',async t=>{
  let state=S.initial(),revision=0,fullReads=0,metadataReads=0,activeQueries=0;
  S.apply(state,'role.save',{name:'空闲资料检查'});
  state.roles[0].outreachEnabled=true;
  const getMetadata=()=>{metadataReads++;return structuredClone({...state,messages:[]});};
  const runtime=Runtime.create({
    getState:()=>{fullReads++;throw Error('Idle jobs must not load the chat message table');},getMetadata,getRevision:()=>revision,
    getActiveChatRoles:()=>{activeQueries++;return [];},getLastUserMessage:()=>null,
    mutate:(fn,options)=>{assert.deepEqual(options,{messages:false});const next=structuredClone(state),value=fn(next);state=next;revision++;return {state,value};},
    now:()=>Date.parse('2026-11-28T12:00:00Z')
  });
  t.after(()=>runtime.close());
  await runtime.tick();const checked=metadataReads;await runtime.tick();
  assert.equal(fullReads,0);assert.equal(activeQueries,0);assert.equal(metadataReads,checked);
  assert.ok(state.engine.data.outreach.records[state.roles[0].id].nextDueAt);
  assert.ok(Object.values(state.engine.data).every(bucket=>!bucket.lastError));
});
test('a real moment draft retains useChat context after its cheap metadata gate',async()=>{
  const Moments=require('../lib/engine/modules/life-moments.cjs'),at=Date.parse('2026-11-28T12:00:00Z');
  let state=sampleState();state.messages=[];state.moments=[];state.settings.timezone='UTC';
  const roleId=state.roles[0].id,marker='刚在公园看见一只松鼠';state.roles[0].imageMode='off';
  S.message(state,S.role(state,roleId),'user',marker);
  Moments.saveRoleSettings(state,roleId,{useChat:true,useMemory:false});
  let requests=0,fullReads=0;
  const result=await Moments.runNow({roleId,preview:true,now:at,clock:()=>at,
    getMetadata:()=>structuredClone({...state,messages:[]}),getState:()=>{fullReads++;return state;},
    mutate:fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state,value};},
    scheduleSnapshot:()=>({day:'2026-11-28',version:'stable',phone:'free',currentSlot:{startAt:at-60000,endAt:at+3600000,activity:'公园散步',restType:'none'}}),
    modelApi:{call:async(_state,request)=>{requests++;assert.match(JSON.stringify(request.messages),new RegExp(marker));return {message:{content:'{"skip":true}'}};}}
  });
  assert.equal(result.status,'skipped');assert.equal(requests,1);assert.ok(fullReads>0);
});
test('automatic schedules query active-role ids only when generation is needed, without reading messages',async t=>{
  let state=sampleState(),at=Date.now(),revision=0,queries=0,fullReads=0;
  state.messages=[];state.roles=state.roles.slice(0,1);state.roles[0].outreachEnabled=false;state.roles[0].momentsAutoEnabled=false;
  R.apply(state,'schedule',{enabled:true,autoGenerate:true});R.apply(state,'memory',{enabled:false});
  t.mock.method(require('../lib/engine/models.cjs'),'hasReadyChatModel',()=>true);
  const runtime=Runtime.create({now:()=>at,getRevision:()=>revision,getMetadata:()=>structuredClone({...state,messages:[]}),
    getState:()=>{fullReads++;throw Error('No active friend needs full history');},getActiveChatRoles:()=>{queries++;return [];},getLastUserMessage:()=>null,
    mutate:(fn,options)=>{assert.deepEqual(options,{messages:false});const value=fn(state);revision++;return {state,value};}
  });
  t.after(()=>runtime.close());
  await runtime.tick();assert.equal(queries,1);assert.equal(fullReads,0);
  R.apply(state,'schedule',{autoGenerate:false});revision++;at+=60000;
  await runtime.tick();assert.equal(queries,1);assert.equal(fullReads,0);
});
test('a proactive bubble and its contact quota commit in the same transaction',async t=>{
  const f=fixture(t),at=f.clock();f.state().roles[0].outreachEnabled=true;
  R.apply(f.state(),'outreach',{mode:'custom',quietHoursEnabled:false,minIdleMinutes:1,maxIdleMinutes:1});
  R.apply(f.state(),'segments',{intervalMode:'random',minSeconds:.01,maxSeconds:.01});
  f.state().engine.data.outreach.records={[f.roleId]:{day:T.dayKey(at,'UTC'),count:0,photos:0,unanswered:0,firedKeys:[],nextDueAt:at-1,timingMode:'custom'}};
  await f.runtime.tick();await until(()=>!f.runtime.isBusy(f.roleId));
  const counted=f.writes.filter(row=>(row.after.engine.data.outreach.records[f.roleId]?.count||0)>(row.before.engine.data.outreach.records[f.roleId]?.count||0));
  assert.equal(counted.length,1);assert.equal(counted[0].after.messages.length,counted[0].before.messages.length+1);
  assert.deepEqual(counted[0].options,{messages:{roleId:f.roleId,append:true}});
  assert.equal(f.state().engine.data.outreach.records[f.roleId].count,1);
  assert.deepEqual(f.state().messages.filter(message=>message.sender==='assistant').map(message=>message.content),['第一句。','第二句。']);
});
