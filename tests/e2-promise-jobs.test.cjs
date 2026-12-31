// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),J=require('../lib/engine/scheduler.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),Jobs=require('../lib/engine/modules/scheduler.cjs'),O=require('../lib/engine/modules/outreach.cjs');
const NOW=Date.parse('2026-11-20T10:00:00Z'),MIN=60000;
function fixture(){const s=S.initial();s.settings.timezone='UTC';S.apply(s,'role.save',{name:'约定好友',outreachEnabled:true,voiceMode:'off'});const r=s.roles[0];r.personaRevision=0;Schedule.saveForRole(s,r.id,{slots:[{start:'00:00',end:'08:00',activity:'夜间熟睡',restType:'night_sleep'},{start:'08:00',end:'23:59',activity:'自由阅读',phone:'free',restType:'none'}]},NOW);return {s,r};}
const wrap=s=>({format:'pipi-phone',version:1,state:S.backupState(s)});
test('old precise tells migrate into one job; non-triggering promises and user events keep their original data',()=>{
  const {s,r}=fixture(),list=[{id:'legacy-tell',type:'tell',content:'把结果告诉我',dueAt:NOW+MIN,status:'pending',createdAt:NOW},{id:'legacy-do',type:'do',content:'做拉伸',dueAt:NOW+MIN,status:'pending',createdAt:NOW},{id:'legacy-avoid',type:'avoid',content:'不要熬夜',dueAt:NOW+MIN,status:'pending',createdAt:NOW},{id:'undated',type:'tell',content:'有结果再说',dueAt:null,status:'pending',createdAt:NOW}];
  s.engine.data.schedule.promises[r.id]=list;Schedule.addUserEvent(s,r.id,{content:'考试',dueAt:NOW,followUpHours:2},NOW);const events=structuredClone(s.engine.data.schedule.userEvents);
  S.defaults(s);const id=s.engine.jobs[0].id;for(let i=0;i<3;i++)J.recover(s);
  assert.equal(s.engine.jobs.length,1);assert.equal(s.engine.jobs[0].id,id);assert.deepEqual(s.engine.jobs[0].promiseIds,['legacy-tell']);assert.equal(s.engine.jobs[0].promiseGenerated,true);assert.deepEqual(s.engine.data.schedule.promises[r.id],list);assert.deepEqual(s.engine.data.schedule.userEvents,events);
});
test('merged jobs deduplicate in either order and removing a promise preserves the explicit timer',()=>{
  for(const promiseFirst of [true,false]){
    const {s,r}=fixture(),input={type:'tell',content:'提醒我喝水',dueAt:NOW+MIN};let promise,job;
    if(promiseFirst){promise=Schedule.addPromise(s,r.id,input,NOW);job=J.add(s,r.id,{note:'喝水',userRequested:true,schedule:{type:'once',at:NOW+MIN}},NOW);}
    else{job=J.add(s,r.id,{note:'喝水',userRequested:true,schedule:{type:'once',at:NOW+MIN}},NOW);promise=Schedule.addPromise(s,r.id,input,NOW);}
    assert.equal(s.engine.jobs.length,1);assert.deepEqual(job.promiseIds,[promise.id]);assert.equal(job.userRequested,true);
    if(promiseFirst)J.remove(s,r.id,job.id);else Schedule.removePromise(s,r.id,promise.id);
    J.syncPromises(s);J.recover(s);
    if(promiseFirst){assert.equal(s.engine.jobs.length,0);assert.equal(promise.status,'cancelled');}
    else{
      assert.equal(s.engine.data.schedule.promises[r.id].length,0);
      assert.deepEqual(s.engine.jobs,[job]);assert.equal(job.promiseIds,undefined);
      assert.equal(J.due(s,NOW+MIN)[0].id,job.id);
    }
  }
});
test('both editors update the same exact reminder and completion/cancellation propagate to the original schedule view',()=>{
  const {s,r}=fixture(),p=Schedule.addPromise(s,r.id,{type:'tell',content:'最初约定',date:'2026-11-20',time:'10:01'},NOW);
  Schedule.savePromise(s,r.id,{id:p.id,content:'改后的约定',date:'2026-11-20',time:'10:05'},NOW);assert.equal(s.engine.jobs.length,1);let job=s.engine.jobs[0];assert.equal(job.note,'改后的约定');assert.equal(job.nextAt,NOW+5*MIN);
  J.edit(s,r.id,job.id,{note:'从提醒页改内容',schedule:{type:'once',at:NOW+10*MIN}},NOW);assert.equal(Schedule.view(s,r.id,NOW).promises[0].content,'从提醒页改内容');assert.equal(Schedule.view(s,r.id,NOW).promises[0].time,'10:10');
  assert.equal(J.due(s,NOW+10*MIN).length,1);J.finish(s,job.id,{now:NOW+10*MIN,deliveredText:true});assert.equal(Schedule.view(s,r.id,NOW).promises[0].status,'done');assert.equal(J.due(s,NOW+11*MIN).length,0);J.recover(s);assert.equal(s.engine.jobs.length,1);assert.equal(s.engine.jobs[0].status,'completed');
  const cancel=Schedule.addPromise(s,r.id,{type:'tell',content:'取消这条',dueAt:NOW+12*MIN},NOW);Schedule.markPromiseStatus(s,r.id,cancel.id,'cancelled','我取消了',NOW);assert.equal(s.engine.jobs.find(row=>row.promiseIds?.includes(cancel.id)).status,'cancelled');assert.equal(J.due(s,NOW+12*MIN).length,0);
});
test('an explicit future task takes over the same promise job with its exact seconds and original wording',()=>{
  const {s,r}=fixture(),p=Schedule.addPromise(s,r.id,{type:'tell',content:'提醒我喝水。',dueAt:NOW+MIN},NOW),id=s.engine.jobs[0].id;
  const job=J.add(s,r.id,{note:'喝水',userRequested:true,schedule:{type:'once',at:NOW+MIN+45000}},NOW);
  assert.equal(job.id,id);assert.equal(s.engine.jobs.length,1);assert.equal(job.nextAt,NOW+MIN+45000);assert.equal(job.schedule.at,NOW+MIN+45000);assert.equal(job.note,'喝水');assert.equal(p.dueAt,job.nextAt);assert.equal(p.content,'喝水');assert.equal(p.time,'10:01');
  assert.equal(J.due(s,NOW+MIN).length,0);assert.equal(J.due(s,NOW+MIN+45000)[0].id,id);
});
test('an explicit reminder bound to a promise keeps its one-hour grace through the old schedule refresh',()=>{
  for(const [lateMs,expected]of [[31*MIN,'running'],[60*MIN,'running'],[60*MIN+1,'expired']]){
    const {s,r}=fixture(),p=Schedule.addPromise(s,r.id,{type:'tell',content:'提醒我喝水',dueAt:NOW},NOW-MIN),job=J.add(s,r.id,{note:'喝水',userRequested:true,schedule:{type:'once',at:NOW}},NOW-MIN);
    Schedule.hooks.afterAssemble({getState:()=>s,roleId:r.id,kind:'chat',turnNow:NOW+lateMs,turnNotes:[]});S.defaults(s);
    assert.equal(p.status,'pending');assert.equal(job.status,'pending');const due=J.due(s,NOW+lateMs);
    assert.equal(job.status,expected);assert.equal(due.length,expected==='running'?1:0);assert.equal(p.status,expected==='running'?'pending':'expired');
  }
});
test('timed tells ignore quiet hours, keep awake and outreach gates, and expire after thirty minutes',()=>{
  const {s,r}=fixture();s.settings.modules.outreach={quietHoursEnabled:true,quietStart:'09:00',quietEnd:'11:00'};s.engine.data.outreach.records={[r.id]:{count:999,unanswered:999}};
  const p=Schedule.addPromise(s,r.id,{type:'tell',content:'到点告知',dueAt:NOW},NOW),job=s.engine.jobs[0];
  assert.equal(O.allowsPromise(s,r.id,NOW),true);assert.equal(O.allowsAutomatic(s,r.id,NOW),false);
  assert.deepEqual(Schedule.duePromises(s,r.id,NOW).map(row=>row.id),[p.id]);
  r.outreachEnabled=false;assert.equal(J.due(s,NOW).length,0);r.outreachEnabled=true;
  const plan=s.engine.data.schedule.days[r.id],slot=plan.slots.find(row=>row.startAt<=NOW&&NOW<row.endAt);
  slot.restType='night_sleep';assert.equal(J.due(s,NOW).length,0);slot.restType='none';
  assert.equal(J.due(s,NOW).length,1);assert.equal(p.status,'pending');
  assert.equal(job.deferredUntil,undefined);assert.equal(J.promiseDeadline(job),NOW+30*MIN);
  J.finish(s,job.id,{now:NOW,deliveredText:true});
  assert.equal(p.status,'done');assert.equal(s.engine.data.outreach.records[r.id].count,999);
  const late=Schedule.addPromise(s,r.id,{type:'tell',content:'错过窗口',dueAt:NOW},NOW);
  assert.equal(Schedule.duePromises(s,r.id,NOW+30*MIN).length,0);
  assert.equal(J.due(s,NOW+30*MIN).length,0);assert.equal(late.status,'expired');
});
test('empty/photo-only or failed tell is terminal for this occurrence even after recovery',()=>{
  const {s,r}=fixture(),p=Schedule.addPromise(s,r.id,{type:'tell',content:'等待真实结果',dueAt:NOW},NOW),job=s.engine.jobs[0];
  J.due(s,NOW);J.finish(s,job.id,{now:NOW,deliveredText:false});
  assert.equal(job.nextAt,NOW);assert.equal(job.status,'failed');assert.equal(p.status,'missed');
  J.recover(s);assert.equal(J.due(s,NOW+5*MIN).length,0);
  const end=Schedule.addPromise(s,r.id,{type:'tell',content:'临近窗口',dueAt:NOW},NOW);J.due(s,NOW+26*MIN);J.finish(s,s.engine.jobs.find(row=>row.promiseIds?.includes(end.id)).id,{now:NOW+26*MIN,deliveredText:false});assert.equal(end.status,'missed');
});
test('outreach has no exact-tell trigger while its independent twelve-hour care visit remains unchanged',()=>{
  const {s,r}=fixture(),promise=Schedule.addPromise(s,r.id,{type:'tell',content:'到点告诉我',dueAt:NOW},NOW),care=Schedule.addUserEvent(s,r.id,{content:'我的考试',dueAt:NOW-2*3600000,followUpHours:2},NOW);
  const cur=Schedule.currentState(s,r.id,NOW),settings=O.effectiveSettings(s,r.id,cur),rec={day:'2026-11-20',count:0,unanswered:0,nextDueAt:NOW+3600000,firedKeys:[]};
  assert.equal(O.pickTrigger(s,r,settings,cur,rec,'2026-11-20',NOW).kind,'care');assert.equal(O.pickTrigger(s,r,settings,cur,rec,'2026-11-20',NOW).refId,care.id);assert.equal(promise.status,'pending');
  care.status='done';assert.equal(O.pickTrigger(s,r,settings,cur,rec,'2026-11-20',NOW),null);care.status='pending';assert.equal(Schedule.dueUserEvents(s,r.id,NOW+12*3600000-1).length,1);assert.equal(Schedule.dueUserEvents(s,r.id,NOW+12*3600000).length,0);
  s.engine.data.outreach.records={[r.id]:{pending:{kind:'promise',id:'old-ticket'}}};J.recover(s);assert.equal(s.engine.data.outreach.records[r.id].pending,undefined);
});
test('scheduler is the sole initiation route; claiming and declined initiation remain idempotent',()=>{
  const {s,r}=fixture(),p=Schedule.addPromise(s,r.id,{type:'tell',content:'真实到点调度',dueAt:NOW},NOW);let calls=0;
  const context={getState:()=>s,mutate:fn=>({value:fn(s)}),isBusy:()=>false,now:NOW,initiate:(id,entry)=>{calls++;assert.equal(id,r.id);assert.equal(entry.jobId,s.engine.jobs[0].id);assert.equal(entry.allowNoAction,true);assert.match(entry.instruction,/按你的人设自然告知对方/);assert.match(entry.instruction,/\[NO_ACTION\]/);assert.doesNotMatch(entry.instruction,/不发泛泛问候|不要假装已经完成/);return true;}};
  Jobs.jobs[0].run(context);Jobs.jobs[0].run(context);assert.equal(calls,1);assert.equal(p.status,'pending');J.finish(s,s.engine.jobs[0].id,{now:NOW,deliveredText:true});assert.equal(p.status,'done');
});
test('new backups retain exact jobs in a compatibility appendix; old-format import reconstructs once and rejects forged links',()=>{
  const {s,r}=fixture();Schedule.addPromise(s,r.id,{type:'tell',content:'备份约定',date:'2026-11-20',time:'10:05'},NOW);Schedule.addUserEvent(s,r.id,{content:'备份事项',dueAt:NOW,followUpHours:2},NOW);
  const backup=wrap(s),before=JSON.stringify(backup);assert.equal(backup.state.engine.jobs.length,0);assert.equal(backup.state.pipiCompatibility.promiseJobs.length,1);
  const restored=S.validateBackup(backup,s);assert.deepEqual(S.backupState(restored),{...backup.state,engine:{...backup.state.engine,usageDaily:{},usageProcessed:[]}});assert.equal(JSON.stringify(backup),before);assert.deepEqual(restored.engine.data.schedule.userEvents,s.engine.data.schedule.userEvents);
  const old=structuredClone(backup);delete old.state.pipiCompatibility;const reimport=S.validateBackup(old,s);assert.equal(reimport.engine.jobs.length,1);J.recover(reimport);assert.equal(reimport.engine.jobs.length,1);
  const forged=structuredClone(backup);forged.state.pipiCompatibility.promiseJobs[0].promiseIds=['missing-promise'];assert.throws(()=>S.validateBackup(forged,s),/关联无效/);
  const duplicate=structuredClone(backup),another=structuredClone(duplicate.state.pipiCompatibility.promiseJobs[0]);another.id='second-forged-job';duplicate.state.pipiCompatibility.promiseJobs.push(another);assert.throws(()=>S.validateBackup(duplicate,s),/多个提醒/);
  Schedule.removePromise(s,r.id,s.engine.data.schedule.promises[r.id][0].id);const removed=S.validateBackup(wrap(s),s);J.recover(removed);assert.equal(removed.engine.jobs.length,0);
});
