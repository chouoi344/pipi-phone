// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),Engine=require('../lib/routes/engine.cjs');
const Outreach=require('../lib/engine/modules/outreach.cjs'),Scheduler=require('../lib/engine/modules/scheduler.cjs');
const START=Date.parse('2026-12-12T10:00:00Z'),MIN=60000;

function receive(text,holdMinutes=60){
 const s=S.initial();s.settings.timezone='UTC';
 S.apply(s,'role.save',{name:'测试好友',outreachEnabled:true});
 s.settings.modules.outreach={mode:'custom',quietHoursEnabled:false,holdMinutes,minIdleMinutes:5,maxIdleMinutes:5};
 const role=s.roles[0],id=role.id;
 const ctx={roleId:id,getState:()=>s,mutate:fn=>({value:fn(s)}),now:START,isBusy:()=>false};
 S.message(s,role,'user',text,'text',{status:'pending',createdAt:START});
 Outreach.hooks.afterReceive(ctx);
 s.messages.at(-1).status='sent';
 async function tick(now){
  let ticket;
  await Outreach.jobs[0].run({...ctx,now,initiate:(_,entry)=>{ticket=entry.outreach;return true;}});
  return ticket;
 }
 return {s,id,ctx,tick,hold:s.engine.data.outreach.holds[id]};
}

test('明确时长按原话计算，未指定时长才跟随好友配置，后一句可以取消或改期',()=>{
 for(const [text,minutes] of [
  ['等我两小时，我忙完再找你',120],['等我两小时后再聊',120],['等我 2 小时后再聊',120],['等我半小时后再聊呀',30],
  ['等我一小时后再聊',60],['等我三小时后再聊',180],['等我15分钟后再聊',15],
  ['等我十五分钟',15],['等我二十五分钟后再聊',25],['等我一个半小时',90],
  ['等我半个小时',30],['两个小时后再聊',120],['等我一小时三十分钟后再聊',90],
  ['等我一百二十分钟，再聊',120],['等我1.5小时再聊',90],['等我2小时',120],
  ['等我两个钟头以后再聊',120],['等我一刻钟后再聊',15],['等我一小时零五分钟后再聊',65],
  ['等我忙完',75],['等我一会儿再聊',75],['等我一小时，不过等我十分钟后再聊',10]
 ]){
  const {hold}=receive(text,75);
  assert.equal(hold?.dueAt,START+minutes*MIN,text);
 }
 for(const text of ['“等我两小时后再聊”','他说：等我两小时后再聊','等我两小时。不过我回来了','上课两小时','15分钟']){
  assert.equal(receive(text).hold,undefined,text);
 }
});

test('调整默认等待时间和模式不缩短用户明确指定的等待期',async()=>{
 const {s,id,hold,tick}=receive('等我3小时后再聊');
 Outreach.saveRoleSettings(s,id,{mode:'schedule',holdMinutes:30},START+MIN);
 assert.equal(hold.dueAt,START+180*MIN);
 assert.equal(await tick(hold.dueAt-1),undefined);
 assert.equal((await tick(hold.dueAt)).kind,'hold');
});

test('等待期间挡住到点的普通关心，TA 的提醒准点直发且只发一次，等待结束后恢复关心',async t=>{
 t.mock.timers.enable({apis:['Date'],now:START});
 const {s,id,ctx,tick,hold}=receive('等我一小时后再聊');
 const at=START+30*MIN,due=START+60*MIN;
 require('../lib/engine/modules/schedule.cjs').addUserEvent(s,id,{content:'考试',dueAt:START-45*MIN,followUpHours:1},START);
 const routes=Engine.create({...require('./fixtures/action-drafts.cjs').receiptStore(t),mutate:ctx.mutate,stateResponse:(_req,_state,extra)=>extra,json:(_res,_code,body)=>body});
 const {job}=await routes.postEngineJobsSave(null,null,{requestId:crypto.randomUUID(),roleId:id,note:'该出发了',schedule:{type:'once',at}});
 assert.equal(job.userRequested,true);
 const alarm=now=>Scheduler.jobs[0].run({...ctx,now,initiate:()=>assert.fail('明确提醒不调用模型')});
 alarm(at-1);assert.equal(job.status,'pending');
 assert.equal(await tick(at),undefined);
 alarm(at);alarm(at);
 assert.equal(job.status,'completed');
 assert.deepEqual(s.messages.filter(m=>m.sender==='assistant').map(m=>[m.content,m.createdAt]),[['该出发了',at]]);
 assert.equal(await tick(at+1),undefined);
 assert.equal(await tick(due-1),undefined);
 assert.equal(Outreach.allowsAutomatic(s,id,due-1),false);
 assert.equal(Outreach.allowsAutomatic(s,id,due),true);
 const ticket=await tick(due);
 assert.equal(ticket.kind,'care');
 hold.dueAt=due+1;
 assert.equal(Outreach.validate(s,id,ticket,due),false);
 hold.dueAt=due;
 assert.equal(Outreach.validate(s,id,ticket,due),true);
 assert.equal(Outreach.commit(s,id,ticket,{now:due,text:'考试顺利吗？'}),true);
 assert.equal(s.engine.data.schedule.userEvents[id][0].status,'done');
});
