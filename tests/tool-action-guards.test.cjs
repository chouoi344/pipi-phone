// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),J=require('../lib/engine/scheduler.cjs');
const E=require('../lib/engine/execution.cjs'),Schedule=R.get('schedule'),Providers=require('../lib/providers.cjs');
const {normalize}=require('../lib/provider-tool-calls.cjs'),{chat}=require('./reply-chat-fixture.cjs');
const at=Date.parse('2032-03-15T12:00:00Z'),image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const photo=(args,id='photo')=>call(id,'send_photo',{mode:'scene',description:'湖边的树',...args});
function fixture(t,respond){
  const {s,role,opts,run,requests}=chat(t,respond);
  s.settings.timezone='UTC';
  s.settings.ai.sources.push({id:'camera',name:'本机模拟',kind:'image',key:'fixture',baseUrl:'https://isolated.invalid/v1'});
  s.settings.ai.models.push({id:'camera',sourceId:'camera',kind:'image',model:'camera'});
  s.settings.ai.assign.image='camera';
  const generate=t.mock.method(Providers,'generateImage',async(_s,_p,options)=>{options.beforeRequest();return image;});
  const ctx={...opts,kind:'chat',executionId:'turn'};
  E.start(s,{id:ctx.executionId,roleId:role.id});
  function user(content,meta){
    const m=S.message(s,role,'user',content,'text',{status:'pending',meta});
    ctx.targetId=m.id;ctx.liveRequestIds=new Set([m.id]);
    return m;
  }
  const execute=(name,args,extra)=>R.executeTool(name,args,{...ctx,...extra});
  const write=tool=>E.execute(tool.function.name,JSON.parse(tool.function.arguments),{...ctx,callId:tool.id},R.executeTool);
  function adjust(proposal){
    Schedule.saveForRole(s,role.id,{slots:[{start:'00:00',end:'23:59',activity:'看书',phone:'free'}]},at);
    return Schedule.applyScheduleChange({...opts,reason:'调整',now:()=>at,modelApi:{call:async()=>({message:JSON.stringify(proposal)})}});
  }
  return {s,id:role.id,ctx,generate,user,execute,write,adjust,requests,run};
}
const medication={note:'准时吃药',userRequested:true,schedule:{type:'daily',time:'12:30'}};
test('第 9 站：私聊里按自然说法直接删除选定提醒，后台任务不能删除用户指定提醒且续答收到失败原因',async t=>{
  const f=fixture(t,(body,n)=>{
    if(n===1)return {message:{tool_calls:[call('list','future_task',{action:'list'})]}};
    if(n===2){
      const id=JSON.parse(body.messages.findLast(m=>m.role==='tool').content).tasks[0].id;
      return {message:{tool_calls:[call('delete','future_task',{action:'delete',id})]}};
    }
    return {message:{content:'看到了。'}};
  });
  const job=J.add(f.s,f.id,medication);
  f.user('删掉吃药提醒',{forwardedFromRole:'other'});
  await f.run({...f.ctx,tools:R.tools(f.s,f.s.roles[0]),executeTool:R.executeTool});
  assert.deepEqual(J.list(f.s,f.id),[job]);
  const receipt=JSON.parse(f.requests.at(-1).messages.findLast(m=>m.role==='tool').content);
  assert.equal(receipt.ok,false);assert.match(receipt.error,/确认/);
  f.user('刚吃过药了，那个不用提醒了');
  assert.deepEqual(await f.execute('future_task',{action:'delete',id:job.id}),{deleted:true});
  assert.equal(J.list(f.s,f.id).length,0);
});
test('第 9 站：删除用户提醒按消息来源护栏拦截（转发/撤回/后台/跨好友），私聊自然说法与同名按 ID 均可用',async t=>{
  const f=fixture(t),job=J.add(f.s,f.id,medication);
  const second=J.add(f.s,f.id,{...medication,schedule:{type:'daily',time:'21:00'}});
  const remove=(id=job.id,extra)=>f.execute('future_task',{action:'delete',id},extra);
  f.user('把吃药那个提醒删了',{forwardedFromRole:'other'});
  await assert.rejects(remove(),/确认/);
  f.user('把吃药那个提醒删了',{kind:'recalled'});
  await assert.rejects(remove(),/确认/);
  await assert.rejects(remove(job.id,{kind:'reminder',targetId:undefined,liveRequestIds:new Set()}),/确认/);
  S.apply(f.s,'role.save',{name:'其他好友'});
  const foreign=J.add(f.s,f.s.roles[1].id,medication);
  f.user('把晚上九点那个吃药提醒删掉，谢谢！');
  await assert.rejects(remove(foreign.id),/不存在/);
  await remove(second.id);
  assert.deepEqual(J.list(f.s,f.id).map(j=>j.id),[job.id]);
});
test('第 9 站：删除只作用于指定 ID，角色自建提醒可在非用户轮次自行删除',async t=>{
  const f=fixture(t),job=J.add(f.s,f.id,medication);
  const selfTask=J.add(f.s,f.id,{...medication,note:'喝水',userRequested:false});
  await f.execute('future_task',{action:'delete',id:selfTask.id},{kind:'reminder',targetId:undefined,liveRequestIds:new Set()});
  assert.deepEqual(J.list(f.s,f.id),[job]);
  f.user('删掉第一个吧');
  await f.execute('future_task',{action:'delete',id:job.id});
  assert.deepEqual(J.list(f.s,f.id),[]);
});
for(const first of ['提醒','约定'])test('先建'+first+'再合并，角色取消约定后用户仍准时收到一次原话',async t=>{
  const f=fixture(t);
  const add=()=>J.add(f.s,f.id,{note:'喝水',userRequested:true,schedule:{type:'once',at}},at-60000);
  const promise=()=>Schedule.addPromise(f.s,f.id,{type:'tell',content:'提醒我喝水。',dueAt:at},at-60000);
  const [job,p]=first==='提醒'?[add(),promise()]:[promise(),add()].reverse();
  assert.deepEqual(job.promiseIds,[p.id]);assert.equal(f.s.engine.jobs.length,1);
  await f.adjust({promiseUpdates:[{id:p.id,status:'cancelled',note:'调整计划'}]});
  assert.equal(p.status,'cancelled');
  J.recover(f.s);
  const fire=()=>R.get('scheduler').jobs[0].run({...f.ctx,now:at,isBusy:()=>false,initiate:()=>assert.fail('用户指定提醒无需模型')});
  fire();fire();
  assert.deepEqual(f.s.messages.map(m=>m.content),['喝水']);
  assert.equal(job.promiseIds,undefined);assert.equal(p.status,'cancelled');
});
test('解除一个约定不改变同一提醒上的其他约定，重启后仍只发一次',t=>{
  const f=fixture(t),add=content=>Schedule.addPromise(f.s,f.id,{type:'tell',content,dueAt:at},at-60000);
  const a=add('喝水'),b=add('提醒我喝水。');
  const job=J.add(f.s,f.id,{note:'喝水',userRequested:true,schedule:{type:'once',at}},at-60000);
  Schedule.markPromiseStatus(f.s,f.id,a.id,'missed','计划变动',at-1000);
  assert.deepEqual(job.promiseIds,[b.id]);assert.equal(b.status,'pending');
  J.recover(f.s);
  R.get('scheduler').jobs[0].run({...f.ctx,now:at});
  assert.deepEqual(f.s.messages.map(m=>m.content),['喝水']);
  assert.equal(a.status,'missed');assert.equal(b.status,'done');
});
test('第 9 站：合影按有效用户图与来源护栏在排队前拦截，自然说法均可把用户图交给生成器',async t=>{
  const f=fixture(t),args={mode:'selfie',description:'请用我的照片一起拍合影',withUserImage:true};
  const startPhoto=t.mock.fn(()=>({pending:true}));
  const send=(userText,meta,reqExtra,extra)=>{
    const m=f.user(userText,meta);
    return f.execute('send_photo',args,{imageRequest:{userText,userImage:image,sourceMessageId:m.id,...reqExtra},...extra});
  };
  await assert.rejects(send('一起拍合照',undefined,{userImage:'',sourceMessageId:''},{startPhoto}),/图片/);
  await assert.rejects(send('一起拍合照',{expired:{kind:'image'}},{userImage:'',imageExpired:true},{startPhoto}),{code:'MEDIA_EXPIRED'});
  await assert.rejects(send('一起拍合照',{image,forwardedFromRole:'other'},{forwarded:true},{startPhoto}),/转发|表情包/);
  await assert.rejects(send('一起拍合照',{image,stickerId:'stk-1'},{sticker:true},{startPhoto}),/转发|表情包/);
  await assert.rejects(send('一起拍合照',{kind:'recalled'},undefined,{startPhoto}),/撤回|过期/);
  await assert.rejects(send('一起拍合照',{image},undefined,{startPhoto,outreach:{id:'o1'}}),/主动/);
  assert.equal(startPhoto.mock.callCount(),0);assert.equal(f.generate.mock.callCount(),0);
  const requests=['用我这张图一起拍合照','能不能用这张和我拍张合影呀？','好久没合照了，用这张拍一张呗','用我这张照片拍张我们在海边看日落的合影吧','这张不错，拿来跟你在咖啡馆合个影','好呀！'];
  for(const text of requests){
    await send(text,{image});
    assert.ok(f.generate.mock.calls.at(-1).arguments[2].references.includes(image));
  }
  assert.equal(f.generate.mock.callCount(),requests.length);
});
for(const name of ['recall_message','reply_quote'])test(name+' 不直接选中相反意思的近似句，精确原话可用',async t=>{
  const f=fixture(t),sender=name==='recall_message'?'assistant':'user';
  const original=S.message(f.s,f.s.roles[0],sender,'我不要吃苹果');
  const act=targetSnippet=>f.execute(name,{targetSnippet,...(sender==='user'&&{text:'收到'})});
  const result=await act('我要吃苹果');
  assert.equal(original.content,'我不要吃苹果');assert.equal(f.s.messages.length,1);
  assert.equal(result.candidates[0].messageId,original.id);
  const exact=await act('我不要吃苹果');
  if(sender==='assistant')assert.equal(original.meta.kind,'recalled');
  else assert.equal(f.s.messages.find(m=>m.id===exact.messageId).meta.quote.messageId,original.id);
});
test('同批拍一拍与查记忆撞号时两个工具都执行，续答收到各自编号的回执',async t=>{
  const tools=[call('call_0','pat_user',{}),call('call_0','recall_memory',{query:'湖边'})];
  const f=fixture(t,(_body,n)=>({message:n===1?{tool_calls:tools}:{content:'好。'}}));
  f.user('拍我一下，再回想一下湖边的事。');
  await f.run({...f.ctx,tools:R.tools(f.s,f.s.roles[0]),executeTool:R.executeTool});
  const messages=f.requests[1].messages,calls=messages.findLast(m=>m.tool_calls)?.tool_calls;
  assert.deepEqual(calls.map(c=>c.function.name),['pat_user','recall_memory']);
  assert.equal(calls[0].id,'call_0');assert.ok(calls[1].id&&calls[1].id!==calls[0].id);
  const receipts=messages.filter(m=>m.role==='tool');
  assert.deepEqual(receipts.map(m=>m.tool_call_id),calls.map(c=>c.id));
  assert.equal(f.s.messages.filter(m=>m.meta?.kind==='pat').length,1);
  assert.deepEqual(JSON.parse(receipts[1].content),{count:0,memories:[]});
});
test('同批照片撞号且描述不同时分别生成两张，执行记录使用不同编号',async t=>{
  const f=fixture(t),batch=normalize([photo({},'call_0'),photo({description:'海边的树'},'call_0')]);
  for(const tool of batch)await f.write(tool);
  const actions=E.data(f.s).actions;
  assert.equal(actions.length,2);assert.equal(actions[0].callId,'call_0');
  assert.ok(actions[1].callId&&actions[1].callId!==actions[0].callId);
  assert.equal(f.generate.mock.callCount(),2);
  assert.deepEqual(f.s.engine.data.selfie.photos[f.id].map(p=>p.brief),['湖边的树','海边的树']);
  assert.equal(f.s.messages.filter(m=>m.type==='image').length,2);
});
test('同批同编号同场景只多无效来源字段时只执行一次生图',async t=>{
  const f=fixture(t),batch=normalize([photo({},'call_0'),photo({sourceMediaId:'unused'},'call_0')]);
  for(const tool of batch)await f.write(tool);
  assert.deepEqual(batch.map(tool=>tool.id),['call_0']);
  assert.equal(f.generate.mock.callCount(),1);
  assert.equal(f.s.messages.filter(m=>m.type==='image').length,1);
});
test('同编号的非支付动作保留模式、编辑原图和正文的区别，重放各自只留一次',()=>{
  for(const pair of [[photo({}),photo({mode:'selfie'})],
    [photo({mode:'edit',messageId:'a'}),photo({mode:'edit',messageId:'b'})],
    [call('x','post_moment',{text:'甲'}),call('x','post_moment',{text:'乙'})]]){
    const batch=normalize([...pair,...pair]);
    assert.deepEqual(batch.map(tool=>tool.function),pair.map(tool=>tool.function));
    assert.notEqual(batch[0].id,batch[1].id);
  }
});
test('跨步重复照片按实际参数去重，原编号和重放编号均可用于其他画面',async t=>{
  const f=fixture(t);
  await f.write(photo({}));await f.write(photo({sourceMediaId:'unused'},'replay'));
  assert.equal(f.generate.mock.callCount(),1);
  assert.equal(E.data(f.s).actions[0].replayCallIds,undefined);
  await f.write(photo({description:'海边的树'}));
  await f.write(photo({description:'山顶的云'},'replay'));
  assert.equal(f.generate.mock.callCount(),3);
});
test('相同时间和内容只建一项，首次按工具来源保存，重复请求不降级用户提醒',async t=>{
  const f=fixture(t);
  const cases=[['随便聊聊',true,false],['提醒我喝水',false,true],['提醒我喝水',true,true],['提醒我喝水',false,false]];
  for(const [i,[request,first,second]] of cases.entries()){
    f.user(request);
    const args={action:'create',note:'喝水',schedule:{type:'once',at:at+i*60000}};
    const create=(flag,id)=>f.write(call(id,'future_task',{...args,userRequested:flag}));
    const a=await create(first,'a'+i);
    assert.equal(f.s.engine.jobs[i].userRequested,first);
    const b=await create(second,'b'+i);
    assert.equal(a.id,b.id);assert.equal(J.list(f.s,f.id).length,i+1);
    assert.equal(f.s.engine.jobs[i].userRequested,first||second);
  }
});
test('重复提醒比较完整规则，星期顺序无关，间隔起点不同则保留',t=>{
  const f=fixture(t),add=(schedule,now=at)=>J.add(f.s,f.id,{note:'喝水',userRequested:true,schedule},now);
  const weekly={type:'weekly',time:'14:00',weekdays:[2,1]};
  const first=add(weekly);
  assert.equal(add({...weekly,weekdays:[1,2]}).id,first.id);
  assert.notEqual(add({...weekly,weekdays:[1]}).id,first.id);
  const interval={type:'interval',intervalMs:3600000};
  assert.notEqual(add(interval).id,add(interval,at+900000).id);
});
test('两天同名开会、同日不同时间的约定都保留，完全重复的提议不再新增',async t=>{
  const f=fixture(t),a={content:'开会',date:'2032-03-15',dueHm:'14:00',type:'tell'};
  const promises=[a,{...a,date:'2032-03-16'},{...a,dueHm:'16:00'}];
  const proposal={promises,userEvents:promises.map(({content,date,dueHm})=>({content,date,eventHm:dueHm}))};
  await f.adjust(proposal);await f.adjust(proposal);
  for(const key of ['promises','userEvents']){
    assert.deepEqual(f.s.engine.data.schedule[key][f.id].map(x=>[x.date,x.time]),promises.map(x=>[x.date,x.dueHm]));
  }
  assert.equal(J.list(f.s,f.id).length,3);
});
