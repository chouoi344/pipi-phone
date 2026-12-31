// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),Engine=require('../lib/routes/engine.cjs');
const R=require('../lib/engine/registry.cjs');
const Outreach=require('../lib/engine/modules/outreach.cjs'),Scheduler=require('../lib/engine/modules/scheduler.cjs');
const START=Date.parse('2026-12-12T10:00:00Z'),MIN=60000;

async function receive(text,{holdMinutes=60,pause=null}={}){
 const s=S.initial();R.ensure(s);s.settings.timezone='UTC';
 S.apply(s,'role.save',{name:'测试好友',outreachEnabled:true});
 s.settings.modules.outreach={...R.values(s,'outreach'),enabled:true,mode:'custom',quietHoursEnabled:false,holdMinutes,minIdleMinutes:5,maxIdleMinutes:5};
 const role=s.roles[0],id=role.id;
 const ctx={roleId:id,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),now:START,isBusy:()=>false,liveChat:true};
 S.message(s,role,'user',text,'text',{status:'pending',createdAt:START});
 Outreach.hooks.afterReceive(ctx);
 s.messages.at(-1).status='sent';
 if(pause)await R.executeTool('pause_outreach',pause,{...ctx,now:()=>START});
 async function tick(now){
  let ticket;
  await Outreach.jobs[0].run({...ctx,now,initiate:(_,entry)=>{ticket=entry.outreach;return true;}});
  return ticket;
 }
 return {s,id,ctx,tick,hold:s.engine.data.outreach.holds[id]};
}

test('明确时长由 pause_outreach 设定，未指定时长才跟随好友配置，新消息自动解除等待',async()=>{
 for(const [minutes,reason] of [[120,'开会两小时'],[30,'半小时后再聊'],[15,'去拿个快递'],[90,'一个半小时']]){
  const {hold}=await receive('先去忙一下',{holdMinutes:75,pause:{minutes,reason}});
  assert.equal(hold?.dueAt,START+minutes*MIN,reason);
  assert.equal(hold?.durationMinutes,minutes);
 }
 const def=await receive('等我忙完',{holdMinutes:75,pause:{reason:'去忙一会儿'}});
 assert.equal(def.hold?.dueAt,START+75*MIN);
 assert.equal(def.hold?.durationMinutes,undefined);
 S.message(def.s,def.s.roles[0],'user','忙完回来啦','text',{status:'pending',createdAt:START+5*MIN});
 Outreach.hooks.afterReceive({...def.ctx,now:START+5*MIN});
 assert.equal(def.s.engine.data.outreach.holds[def.id],undefined);
 for(const text of ['刚才跟同事约好，两小时后再聊，你不用等，随时找我。','老板说，两小时后再聊','等我忙完，但我有空了。']){
  assert.equal((await receive(text)).hold,undefined,text);
 }
});

test('调整默认等待时间和模式不缩短明确指定的等待期',async()=>{
 const {s,id,hold,tick}=await receive('等我3小时后再聊',{pause:{minutes:180,reason:'开会三小时'}});
 Outreach.saveRoleSettings(s,id,{mode:'schedule',holdMinutes:30},START+MIN);
 assert.equal(hold.dueAt,START+180*MIN);
 assert.equal(await tick(hold.dueAt-1),undefined);
 assert.equal((await tick(hold.dueAt)).kind,'hold');
});

test('等待期间挡住到点的普通关心，TA 的提醒准点直发且只发一次，等待结束后恢复关心',async t=>{
 t.mock.timers.enable({apis:['Date'],now:START});
 const {s,id,ctx,tick,hold}=await receive('等我一小时后再聊',{pause:{minutes:60,reason:'开会一小时'}});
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
