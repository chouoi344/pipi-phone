// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),J=require('../lib/engine/scheduler.cjs'),T=require('../lib/engine/time.cjs'),R=require('../lib/engine/registry.cjs');
const stamp=s=>Date.parse(s);
function state(tz='Asia/Shanghai'){const s={settings:{timezone:tz,modules:{}},roles:[{id:'r',permissions:{},quietStart:'22:00',quietEnd:'08:00'}]};R.ensure(s);return s;}
const once=(at,userRequested=true)=>({note:'记得喝水',userRequested,schedule:{type:'once',at}});
test('统一时区决定日期、星期、当前时间及免打扰',()=>{
  const at=stamp('2026-11-15T16:30:00Z');assert.equal(T.dayKey(at,'Asia/Shanghai'),'2026-11-16');assert.ok(T.format(at,'Asia/Shanghai').includes('星期一 00:30'));assert.equal(T.dayKey(at,'America/Los_Angeles'),'2026-11-15');
  assert.equal(T.quiet(state().roles[0],at,'Asia/Shanghai'),true);assert.equal(T.quietEnd(state().roles[0],at,'Asia/Shanghai'),stamp('2026-11-16T00:00:00Z'));assert.throws(()=>T.validateTimezone('Not/AZone'));
});
test('本地时间转换处理夏令时跳时与重叠',()=>{
  assert.equal(T.resolveLocal('2026-03-08','02:30','America/Los_Angeles'),stamp('2026-03-08T10:30:00Z'));
  assert.equal(T.resolveLocal('2026-11-01','01:30','America/Los_Angeles'),stamp('2026-11-01T08:30:00Z'));
  assert.equal(T.resolveLocal('2026-11-15','10:00','Asia/Shanghai'),stamp('2026-11-15T02:00:00Z'));
});
test('一次性提醒用好友时区解析空格、T 和可选秒数',()=>{
  for(const sep of [' ','T'])for(const suffix of ['',':37']){
    assert.equal(J.schedule({type:'once',at:'2026-11-29'+sep+'11:30'+suffix},{},'Asia/Shanghai').at,
      stamp('2026-11-29T03:30'+(suffix||':00')+'Z'));
  }
  assert.throws(()=>J.schedule({type:'once',at:'2026-11-29 11:30:60'},{},'Asia/Shanghai'));
});
test('一次性提醒持久保存、到期只领取一次、完成后不再触发',()=>{
  const s=state(),now=stamp('2026-11-15T01:00:00Z'),job=J.add(s,'r',once(now+1000),now),restored=JSON.parse(JSON.stringify(s));
  assert.equal(J.due(restored,now).length,0);assert.equal(J.due(restored,now+1000)[0].id,job.id);assert.equal(J.due(restored,now+1000).length,0);J.finish(restored,job.id,{now:now+2000});assert.equal(J.list(restored,'r').length,0);assert.equal(J.due(restored,now+3000).length,0);
});
test('每天与每周按本地时钟顺延，跨DST不漂移',()=>{
  const s=state('America/Los_Angeles'),now=stamp('2026-03-07T18:00:00Z');
  const daily=J.add(s,'r',{note:'早上好',userRequested:true,schedule:{type:'daily',time:'09:00'}},now);assert.equal(daily.nextAt,stamp('2026-03-08T16:00:00Z'));
  const weekly=J.add(s,'r',{note:'周一见',userRequested:true,schedule:{type:'weekly',time:'09:00',weekdays:[1]}},now);assert.equal(weekly.nextAt,stamp('2026-03-09T16:00:00Z'));
});
test('每好友数量上限、重复最短一小时和输入校验',()=>{
  const s=state(),now=stamp('2026-11-15T01:00:00Z');for(let i=0;i<20;i++)J.add(s,'r',once(now+1000+i),now);assert.throws(()=>J.add(s,'r',once(now+5000),now),/上限/);
  assert.throws(()=>J.add(state(),'r',{note:'过密',userRequested:true,schedule:{type:'interval',intervalMs:3599999}},now),/过短/);assert.throws(()=>J.add(state(),'r',once(now-1),now),/将来/);assert.throws(()=>J.add(state(),'r',{note:'',userRequested:true,schedule:{type:'once',at:now+1}},now));
});
test('一次性提醒接受ISO和统一时区的本地时间，拒绝不存在的日期',()=>{
  const s=state(),now=stamp('2026-11-15T01:00:00Z');
  assert.equal(J.add(s,'r',once('2026-11-15T10:00'),now).nextAt,stamp('2026-11-15T02:00:00Z'));
  assert.equal(J.add(s,'r',once('2026-11-15T10:00:00+08:00'),now).nextAt,stamp('2026-11-15T02:00:00Z'));
  assert.throws(()=>J.add(s,'r',once('2026-02-30T10:00:00+08:00'),now),/日期无效/);
  assert.throws(()=>J.add(s,'r',once('2026-13-30T10:00'),now),/日期无效/);
});
test('免打扰开始时，用户和 AI 定时任务都按原定时间执行一次',()=>{
  const s=state(),now=stamp('2026-11-15T13:59:59Z'),at=now+1000;
  R.apply(s,'outreach',{quietHoursEnabled:true,quietStart:'22:00',quietEnd:'08:00'});
  const asked=J.add(s,'r',once(at,true),now),self=J.add(s,'r',{...once(at,false),note:'准备晚饭'},now);
  assert.deepEqual(J.due(s,at-1),[]);
  assert.deepEqual(J.due(s,at).map(j=>j.id),[asked.id,self.id]);
  for(const job of [asked,self]){
    assert.equal(job.lastRunAt,at);assert.equal(job.deferredUntil,undefined);
    J.finish(s,job.id,{now:at});
  }
  assert.deepEqual(J.due(s,stamp('2026-11-16T00:00:00Z')),[]);
});
test('重复任务跨午夜照常触发，修改免打扰不改变下次执行时间',()=>{
  const at=stamp('2032-03-16T06:00:00Z'),day=86400000,hour=3600000;
  for(const userRequested of [false,true])for(const [schedule,interval] of [
    [{type:'daily',time:'06:00'},day],
    [{type:'weekly',time:'06:00',weekdays:[new Date(at).getUTCDay()]},7*day],
    [{type:'interval',intervalMs:2*hour},2*hour]
  ]){
    const s=state('UTC');
    R.apply(s,'outreach',{quietHoursEnabled:true,quietStart:'22:00',quietEnd:'07:00'});
    const job=J.add(s,'r',{note:'读书',userRequested,schedule},at-2*hour);
    for(const time of [at,at+interval]){
      assert.equal(job.nextAt,time);
      assert.equal(J.due(s,time-1).length,0);
      assert.deepEqual(J.due(s,time).map(row=>row.id),[job.id]);
      assert.deepEqual(J.due(s,time),[]);
      J.finish(s,job.id,{now:time});
      assert.equal(job.nextAt,time+interval);
      R.apply(s,'outreach',{quietStart:'20:00',quietEnd:'10:00'});
      assert.deepEqual(J.due(s,time+hour),[]);
    }
  }
});
test('旧版已推迟的提醒立即放行，列表、总览和下次执行均按原时间',()=>{
  const s=state('UTC'),at=stamp('2032-03-16T02:00:00Z'),hour=3600000;
  R.apply(s,'outreach',{quietHoursEnabled:true,quietStart:'01:00',quietEnd:'07:00'});
  const manual=J.add(s,'r',once(at+6*hour),at-1);
  const legacy=J.add(s,'r',once(at,false),at-1);
  Object.assign(legacy,{deferredUntil:at+5*hour,deferredByGlobalQuiet:true});
  J.recover(s);
  assert.deepEqual(J.list(s,'r').map(j=>j.id),[legacy.id,manual.id]);
  assert.equal(J.overview(s)[0].next.at,at);
  const resumed=at+2*hour;
  assert.equal(J.due(s,resumed)[0].id,legacy.id);
  assert.equal(legacy.deferredUntil,undefined);assert.equal(legacy.deferredByGlobalQuiet,undefined);
  J.finish(s,legacy.id,{now:resumed});
  assert.deepEqual(J.due(s,at+5*hour),[]);
});
test('旧版延后记录不覆盖停机补发上限，不再因好友或全局时段变动延后',()=>{
  const at=stamp('2032-03-16T02:00:00Z'),hour=3600000;
  for(const [global,elapsed,expected] of [[false,0,'running'],[false,2,'expired'],[true,6,'running'],[true,7,'expired']]){
    const s=state('UTC'),job=J.add(s,'r',once(at,false),at-1);
    job.deferredUntil=at+5*hour;
    if(global)job.deferredByGlobalQuiet=true;
    R.apply(s,'outreach',{quietStart:'00:01',quietEnd:'10:00'});
    J.due(s,at+elapsed*hour);
    assert.equal(job.status,expected);assert.equal(job.deferredUntil,undefined);
  }
});
test('停机迟到一小时内补发，超过作废，重复提醒顺延',()=>{
  const now=stamp('2026-11-15T01:00:00Z'),s=state(),j1=J.add(s,'r',once(now+1000),now),j2=J.add(s,'r',once(now+2000),now),repeat=J.add(s,'r',{note:'每小时',userRequested:true,schedule:{type:'interval',intervalMs:3600000}},now);
  assert.equal(J.due(s,now+3601000).find(j=>j.id===j1.id).id,j1.id);J.finish(s,j1.id,{now:now+3601000});J.finish(s,j2.id,{now:now+3601000});J.finish(s,repeat.id,{now:now+3601000});
  const s2=state(),expired=J.add(s2,'r',once(now+1000),now),r=J.add(s2,'r',{note:'重复',userRequested:true,schedule:{type:'interval',intervalMs:3600000}},now);assert.equal(J.due(s2,now+3*3600000+1).length,0);assert.equal(expired.status,'expired');assert.equal(r.nextAt,now+4*3600000);
});
test('修改和删除提醒、重启恢复、换时区重算',()=>{
  const now=stamp('2026-11-15T01:00:00Z'),s=state(),job=J.add(s,'r',once(now+1000),now);J.edit(s,'r',job.id,{note:'新备注',schedule:{type:'daily',time:'10:00'}},now);assert.equal(job.note,'新备注');assert.equal(job.nextAt,stamp('2026-11-15T02:00:00Z'));
  s.settings.timezone='America/Los_Angeles';J.rescheduleTimezone(s,now);assert.equal(job.nextAt,stamp('2026-11-15T18:00:00Z'));J.due(s,job.nextAt);assert.equal(job.status,'running');J.recover(s);assert.equal(job.status,'pending');J.remove(s,'r',job.id);assert.equal(J.list(s,'r').length,0);
});
