// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const O=require('../lib/engine/modules/outreach.cjs'),Life=require('../lib/engine/modules/life-moments.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs');
const minute=60000,midnight=Date.parse('2026-12-12T00:00:00+08:00');
function friend({bedtime=false}={}){
  const s=S.initial();R.ensure(s);s.settings.timezone='Asia/Shanghai';
  S.apply(s,'role.save',{name:'测试好友',outreachEnabled:true,momentsAutoEnabled:true,imageMode:'off',momentsPhotoMode:'off'});
  const id=s.roles[0].id;
  R.apply(s,'outreach',{mode:'schedule',quietHoursEnabled:false,minIdleMinutes:1,maxIdleMinutes:90});
  const slot=(min,end,activity,restType='none')=>({startAt:midnight+min*minute,endAt:midnight+end*minute,activity,phone:restType==='none'?'free':'offline',restType});
  Schedule.saveForRole(s,id,{slots:[
    slot(-90,-10,'在露台看星星'),slot(-10,bedtime?10:70,'整理摄影包'),slot(bedtime?10:70,420,'夜间熟睡','night_sleep')
  ]},midnight-90*minute);
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:id,isBusy:()=>false};
  return {s,id,ctx};
}
test('上一项活动结束与即将睡觉重叠时，主动联系不会在发起时就过期',async()=>{
  const {s,id,ctx}=friend({bedtime:true}),now=midnight-5*minute;
  let ticket;
  await O.jobs[0].run({...ctx,now,initiate:(_,opts)=>{ticket=opts.outreach;return true;}});
  assert.equal(ticket.kind,'miss_you');
  assert.ok(ticket.expiresAt>now,'主动联系创建时已经过期');
  assert.ok(O.validate(s,id,ticket,now));assert.equal(O.validate(s,id,ticket,midnight+10*minute),false);
});
test('同一个生活场景横跨零点，只处理一次，普通次日联系仍会到期',async()=>{
  const {s,id,ctx}=friend(),seen=[];
  async function run(now){
    await O.jobs[0].run({...ctx,now,initiate:(_,opts)=>{
      const t=opts.outreach;
      assert.ok(O.validate(s,id,t,now));seen.push(t.kind);
      O.commit(s,id,t,{now,text:'刚从露台回来。'});O.errorRelease(s,id,t,{now});return true;
    }});
  }
  await run(midnight-5*minute);assert.deepEqual(seen,['miss_you']);
  s.engine.data.outreach.records[id].nextDueAt=midnight+25*minute;
  await run(midnight+minute);assert.deepEqual(seen,['miss_you']);
  assert.equal(O.view(s,id,midnight+minute).count,0);
  await run(midnight+25*minute);assert.deepEqual(seen,['miss_you','timed']);
  assert.equal(O.view(s,id,midnight+25*minute).count,1);
});
test('上一活动结束恰满十五分钟时只选仍然有效的朋友圈机会',()=>{
  const prev={activity:'阅读',startAt:midnight-60*minute,endAt:midnight},slot={activity:'打扫房间',startAt:midnight,endAt:midnight+60*minute};
  const now=midnight+15*minute,op=Life.pickOpportunity({previousSlot:prev,currentSlot:slot,phone:'free'},now);
  assert.ok(op.expiresAt>now);assert.equal(op.slot,slot);
});
test('自动发圈跨越零点时记录实际落帖时刻，当日限额和帖子记录一致',async t=>{
  t.mock.timers.enable({apis:['Date'],now:midnight-minute});
  const {s,id,ctx}=friend();Life.saveRoleSettings(s,id,{enabled:true,dailyMax:1,useChat:false,useMemory:false});
  let calls=0;
  const run=()=>Life.runNow({...ctx,now:Date.now(),clock:Date.now,modelApi:{call:async()=>{
    calls++;t.mock.timers.tick(2*minute);
    return {message:{content:'{"skip":false,"text":"今夜的星星真亮。"}'}};
  }}});
  assert.equal((await run()).status,'published');
  const v=Life.view(s,id);assert.equal(v.todayCount,1);
  assert.equal(v.records[0].publishedAt,s.moments[0].createdAt);
  assert.equal((await run()).status,'daily-limit');assert.equal(calls,1);
});
