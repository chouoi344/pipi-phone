// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const test=require('node:test'),assert=require('node:assert/strict');
const {setImmediate:turn,setTimeout:wait}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),Memory=require('../lib/engine/modules/memory.cjs'),Moments=require('../lib/engine/modules/life-moments.cjs');
const Models=require('../lib/engine/models.cjs'),Data=require('../lib/engine/schedule-data.cjs');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function until(check){for(let i=0;i<500;i++){if(check())return;await wait(5);}throw Error('isolated background work did not settle');}
const at=Date.parse('2026-11-29T12:00:00Z');
function fixture(t,count=4){
  let state=S.initial(),revision=0;
  for(const mod of R.modules)if(mod.settings.some(field=>field.key==='enabled'))R.apply(state,mod.id,{enabled:false});
  for(let i=0;i<count;i++)S.apply(state,'role.save',{name:'Synthetic '+i,prompt:'Isolated synthetic role '+i,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const ids=state.roles.map(role=>role.id);
  Models.save(state,{...state.settings.ai,sources:[...state.settings.ai.sources,{id:'local',name:'Synthetic only',baseUrl:'http://127.0.0.1:1/v1',key:'SYNTHETIC',builtin:false}],models:[{id:'local',sourceId:'local',model:'local',kind:'chat',capabilities:['text'],maxContextTokens:128000}],assign:{...state.settings.ai.assign,chat:'local',background:''}});
  const getState=()=>structuredClone(state),mutate=(fn,options)=>{const next=structuredClone(state),value=fn(next);state=next;revision++;return {value,state:getState()};};
  const api={resolve:()=>({id:'local',capabilities:['text'],maxContextTokens:128000}),call:async()=>({message:{content:'Synthetic reply'},model:{id:'local'}})};
  const runtime=Runtime.create({getState,getMetadata:getState,getRevision:()=>revision,getActiveChatRoles:()=>ids,mutate,now:()=>at,modelApi:api});
  t.after(()=>runtime.close());
  return {ids,runtime,getState,mutate,api,scope:'background-fixture:'+ids[0]};
}

test('runtime pools real schedule, memory and life jobs, rechecks queued work and never queues idle work',{timeout:7000},async t=>{
  const f=fixture(t,4),hold=deferred(),calls=[],tasks=[];
  t.after(()=>hold.resolve());
  const [a,b,m,l]=f.ids;
  f.mutate(s=>{
    R.apply(s,'schedule',{enabled:true,autoGenerate:false,surpriseProbability:0});R.apply(s,'memory',{enabled:true,autoExtract:true,useEmbedding:false,extractEveryRounds:1,enableDecay:false});
    for(const id of [a,b])Schedule.saveSettings(s,id,{enabled:true,autoGenerate:true,weatherEnabled:false});
    for(const id of [m,l])Schedule.saveSettings(s,id,{enabled:false});
    S.message(s,S.role(s,m),'user','I prefer tea','text',{status:'sent',createdAt:at-7200000});
    S.message(s,S.role(s,m),'assistant','I will remember','text',{status:'sent',createdAt:at-7199000});
    s.engine.data.memory.cursors??={};s.engine.data.memory.cursors[m]={lastTurnAt:at-7200000,roundsSinceExtract:1};
    Moments.saveRoleSettings(s,l,{enabled:true,useChat:false,useMemory:false});
  });
  f.api.call=async(_s,request)=>{
    calls.push({roleId:request.role.id,prompt:request.messages[0].content});
    if([a,b].includes(request.role.id)){
      await hold.promise;checkAbort(request.signal);
      if(request.messages[0].content.includes('独立生活档案'))return {message:{content:JSON.stringify(Object.fromEntries(Data.PROFILE_FIELDS.map(key=>[key,'synthetic '+key])))}};
      const slots=Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'阅读 '+i,phone:'free',restType:'none'}));
      return {message:{content:JSON.stringify({outfit:'日常便服',mood:'平静',daySummary:'普通一天',slots})}};
    }
    if(request.role.id===m)return {message:{content:'{"memories":["喜欢喝茶"],"profileUpdates":[]}'}};
    assert.equal(request.role.id,l);return {message:{content:'{"skip":true}'}};
  };
  const runBackground=(fn,options)=>{const task=f.runtime.runBackground(fn,options);tasks.push(task);return task;};
  const ctx={getState:f.getState,getMetadata:f.getState,mutate:f.mutate,isBusy:()=>false,getActiveChatRoles:()=>f.ids,now:at,clock:()=>at,dataDir:undefined,modelApi:f.api,runBackground};
  await Schedule.jobs[0].run({...ctx,dataDir:f.scope});
  await until(()=>calls.length===2);assert.equal(f.runtime.backgroundActive,2);
  await Memory.jobs[0].run(ctx);
  const momentCtx={...ctx,scheduleSnapshot:(_s,id)=>id===l?{day:'2026-11-29',version:'stable',phone:'free',currentSlot:{startAt:at-60000,endAt:at+3600000,activity:'阅读',restType:'none'}}:null};
  await Moments.jobs[0].run(momentCtx);
  assert.equal(f.runtime.backgroundQueued,2);assert.equal(calls.length,2);
  // Same jobs dispatched by another tick still share the queued/running work.
  await Memory.jobs[0].run(ctx);await Moments.jobs[0].run(momentCtx);assert.equal(f.runtime.backgroundQueued,2);
  hold.resolve();await Promise.all(tasks);await until(()=>!f.runtime.backgroundBusy);
  assert.equal(calls.filter(row=>row.roleId===a).length,2);assert.equal(calls.filter(row=>row.roleId===b).length,2);
  assert.equal(calls.filter(row=>row.roleId===m).length,1);assert.equal(calls.filter(row=>row.roleId===l).length,1);
  const saved=f.getState();assert(saved.engine.data.schedule.days[a],JSON.stringify(saved.engine.data.schedule.generation[a]));assert(saved.engine.data.schedule.days[b],JSON.stringify(saved.engine.data.schedule.generation[b]));
  assert.equal(saved.memories.filter(card=>card.roleId===m).length,1);assert.equal(saved.memories.filter(card=>card.roleId!==m).length,0);
  const before=calls.length;
  await Memory.jobs[0].run(ctx);await Moments.jobs[0].run(momentCtx);await turn();
  assert.equal(f.runtime.backgroundQueued,0);assert.equal(f.runtime.backgroundActive,0);assert.equal(calls.length,before);
});

test('background writes reject changed or deleted friends and shutdown blocks delayed commits',{timeout:4000},async t=>{
  const f=fixture(t);
  for(const [index,change] of [[0,s=>{const role=S.role(s,f.ids[0]);role.personaRevision=(role.personaRevision||0)+1;}],[1,s=>{s.roles=s.roles.filter(role=>role.id!==f.ids[1]);}]]){
    const started=deferred(),release=deferred();let writeAttempted=false;t.after(()=>release.resolve());
    const job=f.runtime.runBackground(async child=>{started.resolve();await release.promise;writeAttempted=true;child.mutate(s=>{S.role(s,f.ids[index]).bio='stale result';});},{roleId:f.ids[index]});
    const rejected=assert.rejects(job,{name:'AbortError'});await started.promise;f.mutate(change);release.resolve();await rejected;
    assert.equal(writeAttempted,true);assert.notEqual(f.getState().roles.find(role=>role.id===f.ids[index])?.bio,'stale result');
  }
  const held=deferred(),entered=deferred();t.after(()=>held.resolve());let settled=false;
  const running=f.runtime.runBackground(async child=>{entered.resolve();await held.promise;child.mutate(s=>{s.profile.bio='post-close';});});
  const stopped=assert.rejects(running,{name:'AbortError'});await entered.promise;
  const closing=f.runtime.close().then(()=>{settled=true;});await turn();assert.equal(settled,false);
  held.resolve();await Promise.all([closing,stopped]);assert.notEqual(f.getState().profile.bio,'post-close');
});

test('interrupted daily generation resumes once in a new runtime and does not repeat a saved day',{timeout:5000},async t=>{
  const f=fixture(t,1),id=f.ids[0],tasks=[];let calls=0;
  f.mutate(s=>{R.apply(s,'schedule',{enabled:true,autoGenerate:true,surpriseProbability:0});Schedule.saveSettings(s,id,{weatherEnabled:false});Schedule.saveProfile(s,id,Object.fromEntries(Data.PROFILE_FIELDS.map(key=>[key,'Synthetic'])));});
  f.api.call=async(_s,request)=>{calls++;await new Promise((resolve,reject)=>{request.signal.addEventListener('abort',()=>reject(request.signal.reason),{once:true});});};
  const ctx={getState:f.getState,getMetadata:f.getState,mutate:f.mutate,isBusy:()=>false,getActiveChatRoles:()=>f.ids,now:at,clock:()=>at,dataDir:f.scope,modelApi:f.api};
  await Schedule.jobs[0].run({...ctx,runBackground:(fn,opts)=>{const promise=f.runtime.runBackground(fn,opts);tasks.push(promise);return promise;}});
  await until(()=>calls===1);assert.equal(f.getState().engine.data.schedule.generation[id].status,'running');
  await f.runtime.close();await Promise.allSettled(tasks);assert.equal(f.getState().engine.data.schedule.days[id],undefined);
  let resumed=0;const after=at+60000;
  const api={...f.api,call:async()=>{resumed++;const slots=Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'阅读 '+i,phone:'free',restType:'none'}));return {message:{content:JSON.stringify({mood:'平静',slots})}};}};
  const runtime=Runtime.create({getState:f.getState,getMetadata:f.getState,mutate:f.mutate,now:()=>after,modelApi:api});t.after(()=>runtime.close());
  await Schedule.jobs[0].run({...ctx,now:after,clock:()=>after,modelApi:api,runBackground:runtime.runBackground});
  await until(()=>!runtime.backgroundBusy);assert.equal(resumed,1);assert.equal(f.getState().engine.data.schedule.generation[id].status,'ready');assert(f.getState().engine.data.schedule.days[id]);
  await Schedule.jobs[0].run({...ctx,now:after+60000,clock:()=>after+60000,modelApi:api,runBackground:runtime.runBackground});await turn();assert.equal(resumed,1);
});

test('queued daily work rechecks current settings and never calls a model after being disabled',{timeout:4000},async t=>{
  const f=fixture(t),hold=deferred(),started=deferred();let calls=0;
  t.after(()=>hold.resolve());
  const blockers=[f.runtime.runBackground(()=>{started.resolve();return hold.promise;}),f.runtime.runBackground(()=>hold.promise)];
  await started.promise;
  f.mutate(s=>{R.apply(s,'schedule',{enabled:true,autoGenerate:false});Schedule.saveSettings(s,f.ids[0],{enabled:true,autoGenerate:true,weatherEnabled:false});});
  f.api.call=async()=>{calls++;throw Error('disabled job reached model');};
  const tasks=[];await Schedule.jobs[0].run({getState:f.getState,getMetadata:f.getState,mutate:f.mutate,isBusy:()=>false,getActiveChatRoles:()=>f.ids,now:at,clock:()=>at,dataDir:f.scope,modelApi:f.api,runBackground:(fn,opts)=>{const promise=f.runtime.runBackground(fn,opts);tasks.push(promise);return promise;}});
  assert.equal(f.runtime.backgroundQueued,1);f.mutate(s=>Schedule.saveSettings(s,f.ids[0],{enabled:false}));hold.resolve();await Promise.all([...blockers,...tasks]);assert.equal(calls,0);
});

test('a cancelled queued manual moment never starts and a later retry publishes once',{timeout:4000},async t=>{
  const f=fixture(t),hold=deferred();t.after(()=>hold.resolve());let calls=0;
  const blockers=[f.runtime.runBackground(()=>hold.promise),f.runtime.runBackground(()=>hold.promise)];
  f.api.call=async()=>{calls++;return {message:{content:'今天读了一本书。'},model:{id:'local'}};};
  const id=f.ids[0];assert.equal(f.runtime.initiate(id,{kind:'moment',instruction:'分享此刻生活'}),true);
  await until(()=>f.runtime.backgroundQueued===1);assert.equal(f.runtime.active,0);
  f.runtime.cancel(id);hold.resolve();await Promise.all(blockers);await until(()=>!f.runtime.backgroundBusy);assert.equal(calls,0);
  assert.equal(f.runtime.initiate(id,{kind:'moment',instruction:'分享此刻生活'}),true);
  assert.equal(f.runtime.initiate(id,{kind:'moment',instruction:'不要重复'}),false);
  await until(()=>!f.runtime.isBusy(id));assert.equal(calls,1);assert.equal(f.getState().moments.filter(post=>post.authorId===id).length,1);assert.equal(f.runtime.active,0);
});
