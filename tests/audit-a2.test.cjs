// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),J=require('../lib/engine/scheduler.cjs'),R=require('../lib/engine/registry.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),scheduler=require('../lib/engine/modules/scheduler.cjs').jobs[0];
const Runtime=require('../lib/engine/runtime.cjs'),A=require('../lib/engine/actions.cjs');
const MIN=60000,at=Date.parse('2032-03-15T12:00:00Z');
function fixture(maxJobs=20){
  const s=S.initial();s.settings.timezone='UTC';
  S.apply(s,'role.save',{name:'约定测试',outreachEnabled:true,momentsAutoEnabled:false});
  const r=s.roles[0],id=r.id;
  R.apply(s,'scheduler',{maxJobs});
  const mutate=fn=>({value:fn(s),state:s});
  return {s,r,id,roleId:id,getState:()=>s,mutate,isBusy:()=>false,initiate:()=>false};
}
function day(f){
  Schedule.saveForRole(f.s,f.id,{slots:[{start:'00:00',end:'23:59',activity:'阅读',phone:'free'}]},at);
}
const add=(f,content='喝水',dueAt=at)=>Schedule.addPromise(f.s,f.id,{content,type:'tell',dueAt},at-MIN);
const once=(f,note='喝水',when=at,userRequested=true)=>J.add(f.s,f.id,{note,userRequested,schedule:{type:'once',at:when}},at-MIN);
const backup=s=>({format:'pipi-phone',version:1,state:JSON.parse(JSON.stringify(S.backupState(s)))});
const restore=s=>S.validateBackup(backup(s),S.initial(),{restore:true});
const promises=f=>f.s.engine.data.schedule.promises[f.id];
const adjust=(f,changes,inspect)=>Schedule.applyScheduleChange({...f,reason:'调整',now:()=>at,
  modelApi:{async call(_,options){inspect?.(options.messages[1].content);return {message:{content:JSON.stringify(changes)}};}}});

test('F-01 empty, missing and mixed adjustments never truncate persisted reminders or visits',async()=>{
  const f=fixture(30);day(f);
  for(let i=1;i<=21;i++){
    add(f,'约定编号'+i+'号',at+i*MIN);
    Schedule.addUserEvent(f.s,f.id,{content:'回访编号'+i+'号',dueAt:at+i*MIN},at);
  }
  const check=(n)=>{
    const d=f.s.engine.data.schedule,items=d.promises[f.id];
    assert.equal(items.length,n);assert.equal(d.userEvents[f.id].length,n);
    assert.equal(f.s.engine.jobs.length,n);
    assert.deepEqual(f.s.engine.jobs.flatMap(x=>x.promiseIds).sort(),items.map(x=>x.id).sort());
    assert.equal(items[0].content,'约定编号1号');assert.equal(d.userEvents[f.id][0].content,'回访编号1号');
  };
  for(const input of [{promises:[],userEvents:[]},{}]){
    let prompt;await adjust(f,input,text=>{prompt=text;});check(21);
    const promisesSection=prompt.split('待履约约定：')[1]?.split('用户提及事项：')[0]||'';
    assert.equal((promisesSection.match(/约定编号/g)||[]).length,20);
    assert.equal((prompt.match(/回访编号/g)||[]).length,20);
  }
  await adjust(f,{promises:[{type:'tell',content:'新约定',date:'2032-03-15',dueHm:'14:00'}],userEvents:[{content:'新事项'}]});check(22);
  const first=promises(f)[0].id;
  const visible=promises(f).at(-1).id;
  await adjust(f,{promiseUpdates:[first,visible].map(id=>({id,status:'cancelled',note:'取消'}))});
  f.s=restore(f.s);check(22);
  assert.equal(promises(f)[0].status,'pending');
  assert.equal(f.s.engine.jobs.find(x=>x.promiseIds.includes(first)).status,'pending');
  assert.equal(promises(f).at(-1).status,'cancelled');
  assert.equal(f.s.engine.jobs.find(x=>x.promiseIds.includes(visible)).status,'cancelled');
  Schedule.removePromise(f.s,f.id,first);J.recover(f.s);
  assert.equal(f.s.engine.jobs.length,21);assert.equal(promises(f).length,21);
  assert.ok(f.s.engine.jobs.every(x=>!x.promiseIds.includes(first)));
});
function retry(){
  const f=fixture();add(f);
  // Imported pending retries exist in pre-migration backups only.
  const [job]=f.s.engine.jobs;
  Object.assign(job,{promiseAttempts:1,lastRunAt:at,nextAt:at+5*MIN,lastStatus:'failed',lastFinishedAt:at,lastError:'第一次失败'});
  f.job=f.s.engine.jobs[0];return f;
}
test('F-07 a retry remains single across editing, restore, dispatch and cancellation',()=>{
  for(const change of [{note:'新内容'},{schedule:{type:'once',at:at+8*MIN}},{schedule:{type:'daily',time:'13:00'}}]){
    const f=retry();J.edit(f.s,f.id,f.job.id,change,at+1);
    assert.equal(f.job.promiseAttempts,undefined);assert.equal(f.job.promiseGenerated,undefined);
    const s=restore(f.s);J.recover(s);assert.equal(s.engine.jobs.length,1);
    const [job]=s.engine.jobs;
    assert.equal(job.nextAt,f.job.nextAt);assert.equal(job.note,f.job.note);
    assert.equal(J.due(s,job.nextAt).length,1);assert.equal(J.due(s,job.nextAt).length,0);
    J.finish(s,job.id,{now:job.nextAt,deliveredText:true});
    assert.equal(restore(s).engine.jobs.length,1);
  }
  const f=retry(),s=restore(f.s),[job]=s.engine.jobs;
  assert.equal(job.promiseAttempts,1);assert.equal(J.due(s,at+5*MIN).length,1);
  J.finish(s,job.id,{now:at+5*MIN,error:'第二次失败'});
  assert.equal(job.promiseAttempts,2);assert.equal(restore(s).engine.jobs[0].status,'failed');
  J.remove(f.s,f.id,f.job.id);assert.equal(restore(f.s).engine.jobs.length,0);
  assert.equal(promises(f)[0].status,'cancelled');
});
test('F-07 migrate only identifiable old edited retries; malformed retries and forged links are rejected',()=>{
  for(const repeat of [false,true]){
    const f=retry();J.edit(f.s,f.id,f.job.id,repeat?{schedule:{type:'daily',time:'13:00'}}:{note:'已改'},at+1);
    f.job.promiseAttempts=1;
    if(!repeat)f.job.schedule.at=at; // historical note-only edit left the original deadline on the plan
    const old=backup(f.s);
    const original=(old.state.pipiCompatibility?.promiseJobs||old.state.engine.jobs)[0];
    original.promiseAttempts=1;
    if(!repeat)original.schedule.at=at;
    const imported=S.validateBackup(old,S.initial());
    assert.equal(imported.engine.jobs.length,1);
    assert.equal(imported.engine.jobs[0].promiseAttempts,undefined);
    assert.equal(imported.engine.jobs[0].nextAt,f.job.nextAt);
    assert.equal(restore(imported).engine.jobs.length,1);
    S.defaults(f.s);assert.equal(f.job.promiseAttempts,undefined);assert.equal(f.s.engine.jobs.length,1);
    for(const bad of [{promiseAttempts:2},{promiseAttempts:'1'},{updatedAt:undefined},{id:'not-generated'}]){
      const corrupt=structuredClone(old.state),row=(corrupt.pipiCompatibility?.promiseJobs||corrupt.engine.jobs)[0];
      Object.assign(row,bad);assert.throws(()=>S.validateBackup({...old,state:corrupt},S.initial()),/约定提醒尝试记录无效/);
    }
  }
  const f=fixture();once(f).promiseAttempts=1;assert.throws(()=>restore(f.s),/约定提醒尝试记录无效/);
  for(const links of [['unknown'],[]]){
    const old=backup(retry().s);old.state.pipiCompatibility.promiseJobs[0].promiseIds=links;
    assert.throws(()=>S.validateBackup(old,S.initial()),/关联无效|来源无效/);
  }
});
test('F-07 old note-only export may contain the stale timer and a rebuilt link with the same ID',()=>{
  const f=retry(),job=f.job;
  J.edit(f.s,f.id,job.id,{note:'补发事项'},at+1);
  const old=backup(f.s),jobs=old.state.pipiCompatibility.promiseJobs,[stale]=jobs;
  const {id,roleId,note,nextAt,createdAt,promiseIds}=stale;
  delete stale.promiseIds;stale.schedule.at=at;stale.promiseAttempts=1;
  jobs.push({id,roleId,note,nextAt,createdAt,promiseIds,userRequested:false,promiseGenerated:true,status:'pending',schedule:{type:'once',at:nextAt}});
  const unchanged=structuredClone(old),s=S.validateBackup(old,S.initial());
  assert.deepEqual(old,unchanged);assert.equal(s.engine.jobs.length,1);
  assert.equal(s.engine.jobs[0].promiseAttempts,undefined);assert.equal(s.engine.jobs[0].promiseGenerated,undefined);
  assert.equal(J.due(s,nextAt).length,1);assert.equal(J.due(s,nextAt).length,0);
  f.s.engine.jobs=structuredClone(jobs);S.defaults(f.s);assert.equal(f.s.engine.jobs.length,1);
  jobs[1].note='不同事项';assert.throws(()=>S.validateBackup(old,S.initial()));
});
test('F-08 quota charges only a net new job, validates before detaching and never leaves an orphan',()=>{
  const f=fixture(1),one=add(f);
  assert.throws(()=>add(f,'买花'),/上限/);assert.equal(promises(f).length,1);
  const two=add(f,'提醒我喝水。');
  assert.equal(f.s.engine.jobs.length,1);assert.deepEqual(f.s.engine.jobs[0].promiseIds,[one.id,two.id]);
  const before=structuredClone(f.s.engine);
  assert.throws(()=>Schedule.savePromise(f.s,f.id,{id:one.id,content:'独立事项'},at),/上限/);
  assert.deepEqual(f.s.engine,before);
  Schedule.removePromise(f.s,f.id,two.id);assert.deepEqual(f.s.engine.jobs[0].promiseIds,[one.id]);
  Schedule.savePromise(f.s,f.id,{id:one.id,content:'新事项'},at);
  assert.equal(f.s.engine.jobs.length,1);assert.equal(f.s.engine.jobs[0].note,'新事项');
  once(f,'新事项');assert.equal(f.s.engine.jobs.length,1);assert.equal(f.s.engine.jobs[0].userRequested,true);
  const g=fixture(1);once(g);add(g);assert.equal(g.s.engine.jobs.length,1);
  assert.throws(()=>add(g,'额外事项'),/上限/);assert.equal(promises(g).length,1);
});
test('F-08 historical 201 exact jobs restore without redispatch; lower preferences prevent growth, invalid ordinary overflow still fails',()=>{
  const f=fixture(200);
  for(let i=0;i<200;i++)add(f,'事项'+i,at+i*MIN);
  assert.throws(()=>add(f,'事项200',at+200*MIN),/上限/);assert.equal(promises(f).length,200);
  R.apply(f.s,'scheduler',{maxJobs:1});assert.equal(restore(f.s).engine.jobs.length,200);
  assert.throws(()=>add(f,'受限'),/上限/);
  const list=promises(f);list.push({...list[0],id:'legacy-201',content:'旧超额',dueAt:at+200*MIN});
  J.syncPromises(f.s);assert.equal(f.s.engine.jobs.length,201);
  const old=restore(f.s);J.recover(old);J.recover(old);
  assert.equal(old.engine.jobs.length,201);assert.equal(new Set(old.engine.jobs.map(x=>x.id)).size,201);
  assert.throws(()=>Schedule.addPromise(old,f.id,{content:'仍受限',type:'tell',dueAt:at+300*MIN},at),/上限/);
  assert.equal(J.due(old,at).length,1);assert.equal(J.due(old,at).length,0);
  J.finish(old,old.engine.jobs[0].id,{now:at,deliveredText:true});
  assert.equal(restore(old).engine.jobs.length,201);assert.equal(J.list(old,f.id).length,200);
  J.remove(old,f.id,old.engine.jobs.at(-1).id);assert.equal(restore(old).engine.jobs.length,200);
  const bad=fixture();const model=once(bad);
  bad.s.engine.jobs=Array.from({length:201},(_,i)=>({...model,id:'forged-'+i}));
  assert.throws(()=>restore(bad.s),/上限/);
});
test('F-08 splitting or merging shared reminders never duplicates a job ID or loses a sibling',()=>{
  const f=fixture(2),p=add(f),q=add(f,'提醒我喝水。');
  Schedule.savePromise(f.s,f.id,{id:p.id,content:'浇花'},at);
  assert.equal(new Set(f.s.engine.jobs.map(x=>x.id)).size,2);
  assert.deepEqual(f.s.engine.jobs.find(x=>x.note==='喝水').promiseIds,[q.id]);
  assert.equal(restore(f.s).engine.jobs.length,2);
  Schedule.savePromise(f.s,f.id,{id:p.id,content:'喝水'},at);
  assert.equal(f.s.engine.jobs.length,1);assert.equal(f.s.engine.jobs[0].promiseIds.length,2);
  for(let i=0;i<199;i++)add(f);
  const s=restore(f.s);assert.equal(s.engine.jobs.length,1);assert.equal(s.engine.jobs[0].promiseIds.length,201);
});
test('F-08 editing the last legacy overflow tell does not make its next export unrestorable',()=>{
  const f=fixture(200);
  for(let i=0;i<200;i++)once(f,'普通'+i,at+(i+1)*MIN);
  const d=require('../lib/engine/schedule-data.cjs').data(f.s);
  d.promises[f.id]=[{id:'old-201',content:'旧约定',type:'tell',status:'pending',createdAt:at,dueAt:at+201*MIN}];
  J.syncPromises(f.s);const restored=restore(f.s),job=restored.engine.jobs.at(-1);
  J.edit(restored,f.id,job.id,{note:'改后的旧约定'},at+1);
  const next=restore(restored);assert.equal(next.engine.jobs.length,201);
  J.edit(next,f.id,job.id,{schedule:{type:'daily',time:'14:00'}},at+2);
  assert.equal(restore(next).engine.jobs.length,201);
  assert.throws(()=>J.add(next,f.id,{note:'不允许新建',userRequested:true,schedule:{type:'daily',time:'17:00'}},at),/上限/);
});
test('F-08 and F-33 the promise form can edit a full quota without changing who chose the time',()=>{
  const f=fixture(1),input={type:'tell',date:'2032-03-16',time:'02:00',content:'买花'};
  const p=Schedule.savePromise(f.s,f.id,input,at);
  Schedule.savePromise(f.s,f.id,{...input,id:p.id,content:'买花和蛋糕'},at+1);
  assert.equal(f.s.engine.jobs.length,1);assert.equal(f.s.engine.jobs[0].userRequested,true);
  assert.equal(restore(f.s).engine.jobs[0].note,'买花和蛋糕');
  const g=fixture(1),automatic=Schedule.addPromise(g.s,g.id,input,at);
  Schedule.savePromise(g.s,g.id,{...input,id:automatic.id,content:'买花和蛋糕'},at+1);
  const [job]=g.s.engine.jobs;
  assert.equal(job.userRequested,false);
  assert.equal(J.planDue(g.s,job.nextAt).find(([id])=>id===job.id)[1].status,'running');
  Schedule.savePromise(g.s,g.id,{...input,id:automatic.id,time:'02:10'},at+2);
  assert.equal(g.s.engine.jobs.length,1);assert.equal(g.s.engine.jobs[0].userRequested,true);
});
test('F-31 grace zero distinguishes online poll jitter, a suspended clock, and a fresh process',async()=>{
  for(const [name,delay,deliver] of [['exact',0,true],['one ms',1,true],['normal jitter',950,true],['sleep',90000,false],['restart',1,false]]){
    const f=fixture();R.apply(f.s,'scheduler',{lateGraceHours:0});
    const job=once(f);let clock=name==='restart'?at+delay:at-6000,rev=1;
    const rt=Runtime.create({...f,companion:true,getRevision:()=>rev,now:()=>clock,mutate:fn=>{rev++;return f.mutate(fn);}});
    try{
      for(;clock<at;clock+=1000)await rt.tick();
      clock=at+delay;await Promise.all(Array.from({length:32},()=>rt.tick()));await rt.wake({force:true});
      assert.equal(job.status,deliver?'completed':'expired',name);assert.equal(f.s.messages.length,Number(deliver),name);
      assert.equal(restore(f.s).messages.length,Number(deliver),name);
    }finally{await rt.close();}
  }
});
test('F-31 stale competing claims, edits, cancellations, and recurring deadlines are idempotent',()=>{
  const f=fixture(200);
  for(let i=0;i<100;i++)once(f,'测试'+i);
  const plans=Array.from({length:8},()=>J.planDue(f.s,at));
  const claimed=plans.flatMap(changes=>J.claimDue(f.s,changes));
  assert.equal(claimed.length,100);assert.equal(new Set(claimed.map(x=>x.id)).size,100);
  for(const job of claimed)J.finish(f.s,job.id,{now:at});
  assert.equal(J.claimDue(f.s,plans[0]).length,0);
  const g=fixture(),job=once(g),plan=J.planDue(g.s,at);
  J.edit(g.s,g.id,job.id,{schedule:{type:'once',at:at+MIN}},at-1);
  assert.equal(J.claimDue(g.s,plan).length,0);
  const h=fixture(),p=add(h);const [pending]=J.due(h.s,at);
  Schedule.markPromiseStatus(h.s,h.id,p.id,'cancelled','',at+1);
  J.finish(h.s,pending.id,{now:at+2,error:'旧请求返回'});
  assert.equal(h.s.engine.jobs[0].status,'cancelled');assert.equal(J.due(h.s,at+6*MIN).length,0);
  const k=fixture(),repeat=J.add(k.s,k.id,{note:'重复任务',userRequested:true,schedule:{type:'interval',intervalMs:60*MIN}},at-60*MIN);
  const first=J.planDue(k.s,at);J.claimDue(k.s,first);J.finish(k.s,repeat.id,{now:at});
  assert.equal(J.claimDue(k.s,first).length,0);assert.equal(repeat.nextAt,at+60*MIN);
});
test('F-32 reminder source determines delivery, never a quiet-hours delay',async()=>{
  const due=Date.UTC(new Date().getUTCFullYear()+2,3,8,2);
  for(const request of [
    '明天凌晨两点提醒我喝水，可以吗？','明天凌晨两点提醒我喝水？',
    '不要忘了明天凌晨两点提醒我喝水','别忘了提醒我喝水',
    '麻烦你明天凌晨两点提醒我“喝水”。','今天天气怎么样？明天提醒我喝水，好吗？',
    '今天不用上班。明天凌晨两点提醒我喝水，可以吗？',
    '明天凌晨两点不要提醒我喝水','明天不要再提醒我喝水了',
    '明天提醒我喝水，不用了。','明天提醒我喝水。别再提醒了。',
    '明天提醒我喝水。算了，取消吧','明天提醒我喝水，可以取消吗？',
    '她说“明天凌晨两点提醒我喝水，可以吗？”','“明天提醒我喝水”是什么意思？',
    '‘明天提醒我喝水’',"'明天提醒我喝水'",'明天提醒我‘喝水’，好吗？',
    '他让我转述：明天提醒我喝水。','朋友说，明天提醒我喝水',
    '如果明天提醒我喝水可以吗？','假如我说，提醒我喝水，你会怎么做？',
    '你为什么要提醒我喝水？','你有提醒我喝水吗？','刚刚喝水了。明天提醒我开会，可以吗？',
    '“提醒我喝水”是我说的话吗？','不要忘了，不要提醒我喝水。'
  ])for(const expected of [true,false]){
    const f=fixture(),target=S.message(f.s,f.r,'user',request,'text',{status:'pending',createdAt:due-5*60*MIN});
    const job=await A.execute('future_task',{action:'create',note:'喝水',userRequested:expected,schedule:{type:'once',at:due}},
      {...f,kind:'chat',targetId:target.id,settings:R.values(f.s,'actions'),scheduler:J});
    assert.equal(job.userRequested,expected,request);
    const started=[],ctx={...f,now:due,initiate:(_,task)=>{started.push(task.jobId);return true;}};
    scheduler.run(ctx);scheduler.run(ctx);
    assert.equal(f.s.messages.filter(m=>m.sender==='assistant'&&m.content==='喝水').length,Number(expected),request);
    assert.deepEqual(started,expected?[]:[job.id],request);
    assert.equal(job.deferredUntil,undefined,request);
  }
});
test('background negation does not delay an explicit reminder, including a burst or a voice transcript',async()=>{
  const morning=Date.UTC(new Date().getUTCFullYear()+1,3,8),ask='早上六点提醒我跑步';
  for(const [lines,hour=6,voice=false] of [
    [['明天不用上班，'+ask]], [['明天不用上班,'+ask]], [['明天不用上班。'+ask]],
    [['明天不用上班',ask]], [['明天不用上班，'+ask],6,true],
    [['明天不需要加班，'+ask+'，可以吗？']], [[ask+'，明天不用上班。']],
    [['我明天不用再去公司，别忘了'+ask]], [['明天不用上班，'+ask+'，好吗？']],
    [['明天不用上班，早上八点提醒我跑步'],8]
  ]){
    const f=fixture(),due=morning+hour*60*MIN;
    const ids=lines.map(text=>S.message(f.s,f.r,'user',voice?'':text,voice?'voice':'text',
      {status:'pending',...(voice?{meta:{transcript:text}}:{})}).id);
    await A.execute('future_task',{action:'create',note:'跑步',userRequested:true,schedule:{type:'once',at:due}},
      {...f,kind:'chat',targetId:ids.at(-1),liveRequestIds:new Set(ids),settings:R.values(f.s,'actions'),scheduler:J});
    const job=f.s.engine.jobs[0];
    assert.equal(job.userRequested,true,lines.join(' / '));
    const tick=now=>scheduler.run({...f,now,initiate:()=>assert.fail('explicit reminders never call a model')});
    tick(due-1);tick(due);tick(due);tick(due+60*MIN);
    assert.deepEqual(f.s.messages.filter(m=>m.sender==='assistant').map(m=>[m.content,m.createdAt]),[['跑步',due]]);
    assert.equal(job.status,'completed');
  }
});
test('automatic tasks remain automatic across messages, punctuation and different topics',async()=>{
  const due=Date.UTC(new Date().getUTCFullYear()+1,3,8,6),request='早上六点提醒我跑步';
  for(const [lines,note='跑步'] of [
    [['明天不用上班，早上六点不用提醒我跑步']], [[request+'，不用了，谢谢。']],
    [['明天不用上班，'+request,'算了不用了']], [['不用你，'+request]],
    [[request+'，这事不用了谢谢']], [[request,'不用了我自己记得']],
    [[request+'，不用麻烦你了']], [[request+'，别了我自己来']], [[request+'，不用管了']],
    [[request+'，明天不用跑步了']], [['不用你明天六点，提醒我跑步']],
    [['如果明天不用上班，'+request]], [['她说，明天不用上班，'+request]],
    [['明天不用上班，“'+request+'”']], [['明天不用上班，'+request],'上班']
  ]){
    const f=fixture(),ids=lines.map(text=>S.message(f.s,f.r,'user',text,'text',{status:'pending'}).id);
    const job=await A.execute('future_task',{action:'create',note,userRequested:false,schedule:{type:'once',at:due}},
      {...f,kind:'chat',targetId:ids.at(-1),liveRequestIds:new Set(ids),settings:R.values(f.s,'actions'),scheduler:J});
    assert.equal(job.userRequested,false,lines.join(' / '));
    const queued=[];
    scheduler.run({...f,now:due,initiate:(_,task)=>{queued.push(task.jobId);return true;}});
    assert.deepEqual(queued,[job.id]);
    assert.ok(!f.s.messages.some(m=>m.sender==='assistant'));
  }
});
test('F-33 a model edit without a source keeps automatic delivery and fires on time',async()=>{
  const f=fixture(),job=once(f,'喝水',at,false),due=Date.UTC(new Date().getUTCFullYear()+2,3,8,2);
  await A.execute('future_task',{action:'edit',id:job.id,schedule:{type:'once',at:due}},
    {...f,kind:'chat',settings:R.values(f.s,'actions'),scheduler:J});
  assert.equal(job.userRequested,false);assert.equal(job.nextAt,due);
  const [ready]=J.due(f.s,due);
  assert.equal(ready.id,job.id);assert.equal(ready.userRequested,false);assert.equal(ready.lastRunAt,due);
});
test('F-33 quiet hours leave scheduled deliveries on time without bypassing promise permissions',()=>{
  const due=Date.parse('2032-03-15T23:00:00Z'),wake=Date.parse('2032-03-16T07:00:00Z');
  for(const enabled of [true,false]){
    const f=fixture();f.r.outreachEnabled=enabled;
    R.apply(f.s,'outreach',{quietHoursEnabled:true,quietStart:'22:00',quietEnd:'07:00'});
    const manual=once(f,'用户指定',due),auto=once(f,'自动安排',due,false);add(f,'约定告知',due);
    const started=[],ctx={...f,initiate:(_,job)=>{started.push(job.jobId);return true;}};
    scheduler.run({...ctx,now:due});scheduler.run({...ctx,now:due});
    assert.equal(manual.status,'completed');assert.equal(auto.status,'running');
    assert.equal(f.s.messages.length,1);assert.equal(auto.lastRunAt,due);
    const promise=f.s.engine.jobs.find(x=>x.promiseGenerated);
    assert.equal(promise.deferredUntil,undefined);assert.equal(promise.promiseAttempts,undefined);
    assert.deepEqual(started,enabled?[auto.id,promise.id]:[auto.id]);
    J.finish(f.s,auto.id,{now:due,deliveredText:true});
    if(enabled){
      J.finish(f.s,promise.id,{now:due,error:'首轮失败'});
      const s=restore(f.s);J.recover(s);
      assert.equal(J.due(s,due+5*MIN).length,0);
      assert.equal(s.engine.data.schedule.promises[f.id][0].status,'missed');
    }else{
      assert.equal(promise.status,'pending');scheduler.run({...ctx,now:due+30*MIN});
      assert.equal(promise.status,'expired');
    }
    scheduler.run({...ctx,now:wake-1});scheduler.run({...ctx,now:wake});
    assert.deepEqual(started,enabled?[auto.id,promise.id]:[auto.id]);
  }
});
test('F-33 user-specified dates in the promise and reminder editors fire on time even with contact disabled',()=>{
  const due=Date.parse('2032-03-16T02:00:00Z'),f=fixture();
  f.r.outreachEnabled=false;
  const p=Schedule.savePromise(f.s,f.id,{type:'tell',content:'我指定的约定',date:'2032-03-16',time:'02:00'},at);
  Schedule.savePromise(f.s,f.id,{id:p.id,content:'手动指定',date:'2032-03-16',time:'02:00'},at+1);
  const job=once(f,'用户改时间',at+MIN,false);
  J.edit(f.s,f.id,job.id,{schedule:{type:'once',at:due}},at);
  const auto=add(f,'角色安排',due);
  scheduler.run({...f,now:due});scheduler.run({...f,now:due});
  assert.deepEqual(f.s.messages.map(x=>x.content).sort(),['手动指定','用户改时间'].sort());
  assert.equal(promises(f).find(x=>x.id===p.id).status,'done');assert.equal(auto.status,'pending');
  assert.equal(restore(f.s).engine.jobs.length,3);
});
test('F-33 a legacy postponed tell runs on restore exactly once unless cancelled',()=>{
  const f=fixture(),due=Date.parse('2032-03-16T02:00:00Z'),wake=due+5*60*MIN;
  const p=add(f,'取消约定',due);add(f,'正常约定',due);
  for(const job of f.s.engine.jobs)Object.assign(job,{deferredUntil:wake,deferredByGlobalQuiet:true});
  const s=restore(f.s);Schedule.markPromiseStatus(s,f.id,p.id,'cancelled','',due+MIN);
  const [job]=J.due(s,due+60*MIN);
  assert.equal(job.note,'正常约定');assert.equal(job.promiseWindowAt,due+60*MIN);
  assert.equal(J.promiseDeadline(job),due+90*MIN);assert.equal(job.deferredUntil,undefined);
  J.finish(s,job.id,{now:due+60*MIN,deliveredText:true});
  assert.deepEqual(J.due(s,wake),[]);
  assert.deepEqual(promises({...f,s}).map(p=>p.status).sort(),['cancelled','done']);
  R.apply(f.s,'outreach',{quietHoursEnabled:false});
  assert.equal(J.due(f.s,due+60*MIN).length,2);
});
test('F-33 care visits respect the same cross-midnight quiet period even if it exceeds twelve hours',()=>{
  const f=fixture(),due=Date.parse('2032-03-15T18:00:00Z'),wake=Date.parse('2032-03-16T08:00:00Z');
  const O=require('../lib/engine/modules/outreach.cjs');
  R.apply(f.s,'outreach',{mode:'custom',quietHoursEnabled:true,quietStart:'17:00',quietEnd:'08:00'});
  O.saveRoleSettings(f.s,f.id,{enabled:true,mode:'custom'},at);
  const care=Schedule.addUserEvent(f.s,f.id,{content:'回访问候',dueAt:due-2*60*MIN,followUpHours:2},at);
  const rec={day:'2032-03-16',count:0,unanswered:0,nextDueAt:wake+MIN,firedKeys:[]};
  const pick=time=>O.pickTrigger(f.s,f.r,O.effectiveSettings(f.s,f.id,null),null,rec,rec.day,time);
  assert.equal(pick(due),null);assert.equal(pick(wake-1),null);
  assert.equal(Schedule.dueUserEvents(f.s,f.id,due).length,0);
  assert.equal(pick(wake)?.refId,care.id);assert.equal(Schedule.dueUserEvents(f.s,f.id,wake).length,1);
  assert.equal(Schedule.dueUserEvents(f.s,f.id,wake+12*60*MIN).length,0);
});
test('F-41 mixed adjustments retain valid records and report only bounded diagnostic counts',async t=>{
  const f=fixture(1);day(f);
  const Data=require('../lib/engine/schedule-data.cjs'),original=Data.addRecord,errors=[],warnings=[];
  t.mock.method(console,'warn',line=>warnings.push(line));t.mock.method(console,'error',line=>errors.push(line));
  t.mock.method(Data,'addRecord',function(...args){
    if(args[2].content==='私密内容故障')throw new Error('不可包含聊天内容和身份 '+f.id);
    return original(...args);
  });
  await adjust(f,{promises:[{type:'tell',content:'约定成功',date:'2032-03-15',dueHm:'15:00'},
    {content:'私密内容日期',date:'2032-02-30'},{type:'tell',content:'额度不足',date:'2032-03-15',dueHm:'16:00'}],
    userEvents:[{content:'时间无效',date:'2032-03-15',eventHm:'26:77'},{content:'私密内容故障'},{content:'回访成功'}],
    scheduleChanges:[{start:'26:02',end:'27:01',activity:'私密内容'}]});
  assert.deepEqual(promises(f).map(x=>x.content),['约定成功']);
  assert.deepEqual(f.s.engine.data.schedule.userEvents[f.id].map(x=>x.content),['回访成功']);
  assert.equal(f.s.engine.jobs.length,1);
  assert.equal(warnings.length,1);assert.equal(errors.length,1);
  assert.deepEqual(JSON.parse(warnings[0]).fields,{scheduleChanges:1,promises:2,userEvents:1});
  assert.deepEqual(JSON.parse(errors[0]).fields,{userEvents:1});
  const diagnostics=[...warnings,...errors].join('');
  assert.doesNotMatch(diagnostics,/私密内容|聊天内容|时间无效|额度不足|约定成功|回访成功|2032-02-30|26:77/);
  assert.ok(!diagnostics.includes(f.id));
});
