// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),J=require('../lib/engine/scheduler.cjs'),R=require('../lib/engine/registry.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs');
const hour=3600000,year=new Date().getUTCFullYear()+2,day=Date.UTC(year,4,18)-8*hour;
const once=(h,m=0)=>({type:'once',at:day+h*hour+m*60000});
function fixture(lines,{voice=false}={}){
  const s=S.initial();s.settings.timezone='Asia/Shanghai';
  S.apply(s,'role.save',{name:'隔离测试',outreachEnabled:true});
  const role=s.roles[0],roleId=role.id;
  R.apply(s,'outreach',{quietHoursEnabled:true,quietStart:'22:00',quietEnd:'07:00'});
  const ids=[lines].flat().map(text=>S.message(s,role,'user',voice?'':text,voice?'voice':'text',
    {status:'pending',createdAt:day-3*hour,...(voice&&{meta:{transcript:text}})}).id);
  const ctx={kind:'chat',targetId:ids.at(-1),liveRequestIds:new Set(ids),roleId,getState:()=>s,
    mutate:fn=>({value:fn(s),state:s}),isBusy:()=>false};
  const act=args=>R.executeTool('future_task',args,ctx);
  const create=(note,schedule=once(6),userRequested=true)=>act({action:'create',note,schedule,userRequested});
  const queue=[],tick=h=>R.get('scheduler').jobs[0].run({...ctx,now:day+h*hour,
    initiate:(id,e)=>{queue.push([id,e.kind,e.jobId]);return true;}});
  return {s,roleId,ctx,act,create,queue,tick};
}
test('同一句话无论出现什么词，都按本次工具调用的来源创建，已有提醒不受影响',async()=>{
  for(const text of ['明天六点提醒我跑步，算了不用了。','明天早上六点不要提醒我跑步。',
    ['明天六点提醒我跑步。','咖啡就算了，我喝白水。'],
    ['明天六点提醒我跑步','算了，不用了。'],['六点提醒我跑步','不用跑步了'],
    '明天六点别再提醒我跑步了','明天早上六点不要再提醒我跑步了','明天早上六点请别再提醒我跑步了',
    '不用提醒我跑步，明天休息','取消跑步提醒']){
    for(const declared of [true,false]){
      const f=fixture(text,{voice:Array.isArray(text)});
      const old=J.add(f.s,f.roleId,{note:'跑步',schedule:once(16),userRequested:true});
      const before=structuredClone(old);
      const job=await f.create('该去跑步啦',once(6),declared);
      assert.equal(job.userRequested,declared,String(text));
      assert.equal(job.nextAt,once(6).at);
      assert.equal(f.s.engine.jobs.length,2);assert.deepEqual(f.s.engine.jobs[0],before);
    }
  }
});
test('按工具给出的有效时刻安排，保留时区、时分和重复计划',async()=>{
  for(const [text,...plans] of [
    ['上午十点提醒我开会',once(10),once(6)],
    ['下午三点提醒我开会',once(15),once(3)],
    ['每周一，三点提醒我开会',{type:'weekly',weekdays:[1],time:'15:00'},{type:'weekly',weekdays:[1,3],time:'15:00'}],
    ['明天上午十点，提醒我开会',once(10),once(6)],
    ['明天六点提醒我开会，改成上午十点',once(10),once(6)],
    ['明天早上六点半提醒我开会',once(6,30),once(6)],
    ['明天下午两点十五分提醒我开会',once(14,15),once(2,15)],
    ['明天晚上八点提醒我开会',{type:'once',at:year+'-05-18T12:00:00Z'},once(8)],
    ['明早０６：３０提醒我开会',{type:'once',at:year+'-05-18T06:30:00'},once(18,30)],
    ['每周一六点提醒我开会',{type:'weekly',weekdays:[1],time:'06:00'},{type:'weekly',weekdays:[1],time:'16:00'}],
    ['每天早上六点提醒我开会',{type:'daily',time:'06:00'},{type:'daily',time:'06:30'}],
    ['每周一下午３点提醒我开会',{type:'weekly',weekdays:[1],time:'15:00'},{type:'weekly',weekdays:[1],time:'13:00'}],
    ['上午九点提醒我十点开会',once(9),once(10)]
  ]){
    for(const plan of plans){
      const job=await fixture(text).create('开会',plan);
      const expected=typeof plan.at==='string'?(plan.at.endsWith('Z')?once(20):once(6,30)):plan;
      assert.deepEqual(job.schedule,expected,text);
    }
  }
  for(const h of [6,18])assert.equal((await fixture('六点提醒我开会').create('开会',once(h))).userRequested,true);
  for(const [text,note] of [['提醒我喝一点水','喝水'],['明天加班取消了，早上六点提醒我跑步','跑步'],
    ['明天六点提醒我，记得带伞','记得带伞'],['明天早上六点提醒我给妈妈打电话','给妈妈打个电话吧']]){
    assert.equal((await fixture(text).create(note)).userRequested,true,text);
  }
});
test('提醒事项由工具给出，只安排实际调用的事项',async()=>{
  for(const [text,...notes] of [['早上六点提醒我去上班','去上课','记得去上班哦'],
    ['六点提醒我去拿快递','去拿外卖','该拿快递啦'],['六点提醒我准备开会','准备跑步','开会']]){
    for(const note of notes)assert.equal((await fixture(text).create(note)).note,note);
  }
  const f=fixture('早上六点别提醒我跑步，早上七点提醒我喝水，上午十点提醒我开会');
  for(const [note,h] of [['喝水',7],['开会',10]])assert.equal((await f.create(note,once(h))).userRequested,true);
  for(const h of [6,7,10])f.tick(h);
  assert.deepEqual(f.s.messages.filter(m=>m.sender==='assistant').map(m=>m.content),['喝水','开会']);
  assert.deepEqual(f.queue,[]);
});
test('对相同的文字或语音，模型可分别选择一次、每天或每周的有效计划',async()=>{
  const daily={type:'daily',time:'08:00'},weekly=days=>({type:'weekly',weekdays:days,time:'08:00'});
  for(const [text,...plans] of [
    ['明早八点提醒我开会',once(8),once(32)],
    ['明天上午八点，提醒我开会',once(8),daily],
    ['后天早上八点提醒我开会',once(32),once(8)],
    ['明天提醒我开会',once(9),once(33)],
    ['明早提醒我开会',once(9),once(33)],
    ['明早提醒我后天十点开会',once(8),once(34)],
    ['明天，早上八点提醒我开会',once(8),once(32)],
    ['明天的早上八点提醒我开会',once(8),daily],
    ['明天晚上十二点提醒我开会',once(24),once(0)],
    ['每天八点提醒我开会',daily,once(8)],
    ['每晚八点提醒我开会',{...daily,time:'20:00'},daily],
    ['每早八点提醒我开会',daily,once(8)],
    ['每天早上八点提醒我开会，周末不用',weekly([1,2,3,4,5]),daily],
    ['每天早上八点提醒我开会，周六周日不用',weekly([1,2,3,4,5]),daily],
    ['每周一到周五早上八点提醒我开会',weekly([1,2,3,4,5]),weekly([5])],
    ['每星期五至星期日的早上八点提醒我开会',weekly([5,6,0]),daily],
    ['每周一、三、五的早上八点提醒我开会',weekly([1,3,5]),daily],
    ['每周一，三，五早上八点提醒我开会',weekly([1,3,5]),weekly([5])],
    ['每周一早上八点提醒我开会，每周三早上八点提醒我喝水',weekly([1]),weekly([1,3])],
    ['每周一和每周三早上八点提醒我开会',weekly([1,3]),weekly([3])],
    ['每周一、三、五早上八点提醒我开会',weekly([1,3,5]),weekly([1,5])],
    ['每周日晚上十二点提醒我开会',{...weekly([1]),time:'00:00'},{...weekly([0]),time:'00:00'}],
    ['每周一早上八点提醒我开会',weekly([1]),weekly([2])],
    ['每周日八点提醒我开会',weekly([0]),weekly([0,1])],
    ['每星期二八点提醒我开会',weekly([2]),daily],
    [['明早八点提醒我开会','改到后天八点'],once(32),once(8)],
    [['明早六点提醒我开会','改到上午八点'],once(8),once(32)]
  ]){
    for(const voice of [false,true])for(const plan of plans){
      const job=await fixture(text,{voice}).create('开会',plan);
      const expected=plan.weekdays?{...plan,weekdays:[...plan.weekdays].sort()}:plan;
      assert.deepEqual(job.schedule,expected,String(text));
    }
  }
});
test('不存在的日期、已过去的时刻和无效重复规则仍不能创建任务',async()=>{
  const f=fixture(['明天六点提醒我跑步。','咖啡就算了，我喝白水。']);
  for(const plan of [
    {type:'once',at:year+'-02-30T06:00:00'},{type:'once',at:Date.now()-hour},
    {type:'daily',time:'24:60'},{type:'weekly',weekdays:[],time:'06:00'}
  ]){
    await assert.rejects(f.create('跑步',plan),/时间|日期|星期/);
    assert.deepEqual(f.s.engine.jobs,[]);
  }
});
test('跨年连发按两个工具调用给出的时刻各执行一次',async()=>{
  const f=fixture(['明早八点提醒我开会','明早八点提醒我跑步']);
  const base=Date.UTC(year,11,31,16); // 元旦零点（上海）
  f.s.messages[0].createdAt=base-2000;f.s.messages[1].createdAt=base+2000;
  const first={type:'once',at:base+8*hour},second={type:'once',at:base+32*hour};
  await f.create('开会',first);await f.create('跑步',second);
  for(const now of [first.at,first.at,second.at,second.at])R.get('scheduler').jobs[0].run({...f.ctx,now,initiate:()=>assert.fail('不应唤醒模型')});
  assert.deepEqual(f.s.messages.filter(m=>m.sender==='assistant').map(m=>[m.content,m.createdAt]),[['开会',first.at],['跑步',second.at]]);
});
test('修改时只验证提交的日期是否有效，保留旧任务直到修改成功',async()=>{
  const f=fixture(['把开会提醒改到后天八点','咖啡就算了，我喝白水。']);
  const old=J.add(f.s,f.roleId,{note:'开会',schedule:once(10),userRequested:true}),before=structuredClone(old);
  const edit=schedule=>f.act({action:'edit',id:old.id,schedule});
  await assert.rejects(edit({type:'once',at:year+'-02-30T08:00:00'}),/日期/);
  assert.deepEqual(f.s.engine.jobs,[before]);await edit(once(32));
  assert.equal(old.nextAt,once(32).at);
  assert.equal((await fixture('明早八点提醒我后天十点开会').create('开会',once(8))).userRequested,true);
  assert.equal((await fixture('明早八点提醒我开会').create('问问开会顺不顺利',once(33),false)).userRequested,false);
});
test('修改先检查完整计划，失败不动旧提醒及关联约定，成功保留原 ID',async()=>{
  const f=fixture('把跑步提醒改到明天早上六点');
  const old=J.add(f.s,f.roleId,{note:'跑步',schedule:once(8),userRequested:true});
  Schedule.addPromise(f.s,f.roleId,{content:'跑步',type:'tell',dueAt:once(8).at},day-hour);
  assert.ok(old.promiseIds?.length);
  const original=structuredClone(f.s.engine.jobs),promises=structuredClone(f.s.engine.data.schedule.promises);
  const edit=patch=>f.act({action:'edit',id:old.id,...patch});
  for(const patch of [{schedule:{type:'once',at:0}},{note:'散步',schedule:{type:'daily',time:'25:00'}},
    {note:' '},{schedule:{type:'weekly',weekdays:[],time:'09:00'},userRequested:false}]){
    await assert.rejects(edit(patch),/提醒|空|时间|星期/);
    assert.deepEqual(f.s.engine.jobs,original);assert.deepEqual(f.s.engine.data.schedule.promises,promises);
  }
  const edited=await edit({schedule:once(6)});
  assert.equal(edited.id,old.id);assert.equal(edited.nextAt,once(6).at);assert.equal(edited.userRequested,true);
  assert.equal(f.s.engine.jobs.length,1);
  assert.equal(f.s.engine.data.schedule.promises[f.roleId][0].dueAt,once(6).at);
});
test('修改按所选任务 ID 生效，不能跨好友或改动其它任务',async()=>{
  const f=fixture(['把跑步提醒从早上六点改到上午八点','咖啡就算了，喝白水']);
  S.apply(f.s,'role.save',{name:'其他好友'});
  const other=f.s.roles.find(r=>r.id!==f.roleId);
  const add=(note,roleId=f.roleId)=>J.add(f.s,roleId,{note,schedule:once(6),userRequested:true});
  const run=add('跑步'),water=add('喝水'),foreign=add('跑步',other.id),before=structuredClone(f.s.engine.jobs);
  const edit=id=>f.act({action:'edit',id,note:'出门慢跑',schedule:once(8)});
  await assert.rejects(edit('missing'),/不存在/);
  await assert.rejects(edit(foreign.id),/不存在/);
  assert.deepEqual(f.s.engine.jobs,before);
  await edit(run.id);
  assert.equal(run.nextAt,once(8).at);assert.equal(run.note,'出门慢跑');
  assert.deepEqual(water,before[1]);assert.deepEqual(foreign,before[2]);
});
test('同一工具创建的 AI 关心任务按时发起，免打扰结束时不再发起',async()=>{
  for(const lines of ['今天有点累','明天六点不要提醒我跑步',['六点提醒我跑步','算了不用了'],'明天上午十点提醒我开会']){
    const f=fixture(lines);
    const proactive=await f.create('问问昨天休息得怎么样',once(6),false);
    assert.equal(proactive.userRequested,false);
    f.tick(6);assert.deepEqual(f.queue,[[f.roleId,'reminder',proactive.id]]);
    f.tick(7);f.tick(7);assert.deepEqual(f.queue,[[f.roleId,'reminder',proactive.id]]);
  }
});
test('模型只安排独立关心时，程序不额外建立跑步提醒',async()=>{
  for(const lines of [['六点提醒我跑步','算了不用了'],'明天早上六点别提醒我跑步','明天早上六点提醒我跑步']){
    const f=fixture(lines);
    const care=await f.create('问问跑步后膝盖还疼吗',once(11),false);
    assert.equal(care.userRequested,false);
    for(const h of [6,7,11,11])f.tick(h);
    assert.deepEqual(f.queue,[[f.roleId,'reminder',care.id]]);
  }
});
test('只看当前好友本轮原话，忽略转发、撤回、历史、别的好友和本轮之后的消息',async()=>{
  const f=fixture(['取消跑步提醒','别提醒我跑步','不要提醒我跑步','早上六点提醒我跑步']);
  const [old,forwarded,recalled]=f.s.messages;
  f.ctx.liveRequestIds.delete(old.id);
  forwarded.meta={forwardedFromRole:'other'};recalled.meta={kind:'recalled'};
  S.apply(f.s,'role.save',{name:'另一位'});
  const other=f.s.roles.find(r=>r.id!==f.roleId);
  const foreign=S.message(f.s,other,'user','不用了','text',{status:'pending'});
  f.s.messages.splice(-2,0,f.s.messages.pop());
  f.ctx.liveRequestIds.add(foreign.id);
  const newer=S.message(f.s,S.role(f.s,f.roleId),'user','算了不用了','text',{status:'pending'});
  f.ctx.liveRequestIds.add(newer.id);
  const job=await f.create('跑步');
  assert.equal(job.userRequested,true);
  assert.equal(job.roleId,f.roleId);
});
test('缺少本轮直接用户消息时，后台任务不能取得用户提醒权限或修改用户提醒',async()=>{
  for(const source of ['forwarded','recalled','past','background']){
    const f=fixture('明早六点提醒我跑步'),msg=f.s.messages[0];
    if(source==='forwarded')msg.meta={forwardedFromRole:'other'};
    if(source==='recalled')msg.meta={kind:'recalled'};
    if(source==='past')f.ctx.liveRequestIds.clear();
    if(source==='background')f.ctx.kind='outreach';
    const old=J.add(f.s,f.roleId,{note:'开会',schedule:once(16),userRequested:true});
    const before=structuredClone(old);
    assert.equal((await f.create('跑步')).userRequested,false,source);
    await assert.rejects(f.act({action:'edit',id:old.id,schedule:once(8)}),/确认/,source);
    assert.deepEqual(old,before);
  }
});
test('关掉提醒工具就不能写入任务',async()=>{
  const f=fixture('明早六点提醒我跑步');
  R.apply(f.s,'actions',{allowReminders:false});
  await assert.rejects(f.create('跑步'),/不可用|未启用|没有|未开放/);
  assert.deepEqual(f.s.engine.jobs,[]);
});
