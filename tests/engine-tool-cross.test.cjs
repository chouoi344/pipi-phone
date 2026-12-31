// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),{setTimeout:delay}=require('node:timers/promises');
const app=name=>require('../lib/'+name+'.cjs');
const S=app('state'),Providers=app('providers'),Runtime=app('engine/runtime'),R=app('engine/registry'),E=app('engine/execution');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
const call=(name,args)=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}});
function fixture(t){
  let state=S.initial();
  S.apply(state,'role.save',{name:'本地例一',voiceMode:'off'});S.apply(state,'role.save',{name:'本地例二',voiceMode:'off'});
  const roleId=state.roles[0].id;
  R.ensure(state);
  for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))state.settings.modules[m.id]={...R.values(state,m.id),enabled:false};
  state.settings.modules.actions={...R.values(state,'actions'),enabled:true,allowImages:true,allowMoments:true,allowPat:true,allowPayments:false};
  state.settings.ai.sources.push({id:'isolated',name:'隔离图源',baseUrl:'https://isolated.invalid/v1',key:'SYNTHETIC',builtin:false});
  state.settings.ai.models.push({id:'fixed',sourceId:'isolated',kind:'image',model:'fixed'});
  state.settings.ai.assign.image='fixed';
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  const config={id:'synthetic',model:'synthetic',sourceId:'isolated',maxContextTokens:128000,capabilities:['text','tool_use']};
  t.mock.method(Providers,'generateImage',async(_s,_p,options)=>{options.beforeRequest?.();await delay(40);return image;});
  t.mock.method(Providers,'request',async()=>{throw new Error('No outbound requests allowed');});
  return {getState,mutate,roleId,config};
}
async function run(t,{request,first,next,expectRejected=false,configure}){
  const f=fixture(t),{roleId,getState,mutate,config}=f;
  if(configure)mutate(s=>configure(s,roleId));
  const requests=[];
  const modelApi={resolve:()=>config,call:async(_state,r)=>{
    const messages=await r.prepareMessages(config,r.messages);r.beforeRequest?.();
    requests.push({feedback:messages.at(-1)?.content?.startsWith?.('[发送结果]')?messages.at(-1).content:null,tools:r.tools.map(d=>d.function.name),choice:r.toolChoice,allowEmpty:r.allowEmptyResponse,
      receipts:messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content)),
      toolText:messages.filter(m=>m.tool_calls).map(m=>m.content)});
    const message=requests.length===1?first:typeof next==='string'?{content:next}:next;
    return {model:config,modelId:config.id,message:{role:'assistant',...message}};
  }};
  const runtime=Runtime.create({getState,mutate,modelApi});t.after(()=>runtime.close());
  const target=mutate(s=>S.message(s,S.role(s,roleId),'user',request,'text',{status:'pending'})).value;
  runtime.enqueue(roleId,target.id);
  const end=Date.now()+6000;
  while(runtime.isBusy(roleId)||runtime.backgroundBusy||Object.values(E.data(getState()).runs).some(run=>run.photoJobs?.some(j=>j.status==='pending'))){
    if(Date.now()>end)throw Error('synthetic run timeout');await delay(5);
  }
  const s=getState(),assistant=s.messages.filter(m=>m.sender==='assistant').map(m=>m.type==='text'?m.content:m.type);
  const task=Object.values(E.data(s).runs).find(r=>r.targetId===target.id);
  if(expectRejected)assert.equal(task.status,'failed');
  else{
    assert.equal(task.status,'completed',task.error);
    assert.equal(s.messages.find(m=>m.id===target.id).status,'sent');
  }
  return {s,assistant,requests,history:E.data(s).history[target.id]};
}
const payments=(s,id,balance=0)=>{
  s.settings.modules.actions.allowPayments=true;
  s.wallet.roleBalances[id]=balance;
};
for(const [name,args,failure] of [
  ['send_redpacket',{amountYuan:1,note:'测试'},/余额不足/],
  ['send_transfer',{amountYuan:0.123,note:'测试'},/金额|小数/],
  ['post_moment',{text:'这段话代表我不希望公开的私人记录'},/私聊/],
  ['future_task',{action:'create',note:'看书'},/时间|提醒|频率|计划|日程|调度/]
])test('开放动作失败不会发出、保存或回传未经核实的确认 '+name,async t=>{
  const claim='这件事已经办妥啦。',correction='刚才没办成。';
  const result=await run(t,{request:'这段话代表我不希望公开的私人记录',configure:payments,
    first:{content:claim,tool_calls:[call(name,args)]},next:correction});
  assert.ok(result.requests[0].tools.includes(name));
  assert.match(result.requests[1].receipts[0].error,failure);
  assert.equal(result.s.wallet.transactions.length,0);assert.equal(result.s.moments.length,0);assert.equal(result.s.engine.jobs.length,0);
  assert.deepEqual(result.assistant,[correction]);
  assert.ok(!result.requests[1].toolText.includes(claim));
  assert.ok(!JSON.stringify(result.history).includes(claim));
});
test('成功的红包与转账保持模型正文与两张卡片的交付顺序',async t=>{
  const result=await run(t,{request:'给我一点零钱。',configure:(s,id)=>payments(s,id,300),
    first:{content:'给你两个。',tool_calls:[call('send_redpacket',{amountYuan:1,note:'测试'}),call('send_transfer',{amountYuan:2,note:'测试'})]}});
  assert.deepEqual(result.assistant,['给你两个。','redpacket','transfer']);
  assert.equal(result.s.wallet.transactions.length,2);
  assert.equal(result.history.blocks[0].assistant.content,'给你两个。');
});
test('同一步一个写入失败，仍交付另一个成功的红包，避免提前说两笔都发了',async t=>{
  const result=await run(t,{request:'给我一点零钱。',configure:(s,id)=>payments(s,id,100),
    first:{content:'两笔都发好了。',tool_calls:[call('send_redpacket',{amountYuan:1,note:'测试'}),call('send_transfer',{amountYuan:2,note:'测试'})]},next:'只够发红包。'});
  assert.deepEqual(result.assistant,['redpacket','只够发红包。']);
  assert.equal(result.s.wallet.transactions.length,1);
  assert.ok(!JSON.stringify(result.history).includes('两笔都发好了。'));
});
test('首个写入完成、第二个尚未执行时的恢复快照保留卡片，不能恢复未确认的前置文案',async t=>{
  const execute=R.executeTool,claim='两笔都发好了。';
  let snapshot;
  t.mock.method(R,'executeTool',async(name,args,ctx)=>{
    if(name==='send_transfer')snapshot=structuredClone(ctx.getState());
    return execute(name,args,ctx);
  });
  await run(t,{request:'给我一点零钱。',configure:(s,id)=>payments(s,id,100),
    first:{content:claim,tool_calls:[call('send_redpacket',{amountYuan:1,note:'测试'}),call('send_transfer',{amountYuan:2,note:'测试'})]},next:'只够发红包。'});
  assert.ok(snapshot);E.recover(snapshot);E.validateRestore(snapshot);
  assert.equal(snapshot.wallet.transactions.length,1);
  assert.ok(!JSON.stringify(snapshot.engine.data.execution).includes(claim));
  assert.deepEqual(Object.values(E.data(snapshot).runs)[0].deliveryItems.map(item=>item.message.type),['redpacket']);
});
test('写入与语音、引用共存时正文先到，卡片和其他回复按顺序出现',async t=>{
  t.mock.method(Providers,'speak',async()=>'data:audio/wav;base64,UklGRg==');
  const result=await run(t,{request:'给我一点零钱。',configure:(s,id)=>{
    payments(s,id,100);S.role(s,id).voiceMode='on';s.settings.modules.voice={...R.values(s,'voice'),enabled:true};
    s.settings.ai.models.push({id:'tts',model:'synthetic',kind:'tts',sourceId:'isolated'});s.settings.ai.assign.tts='tts';
  },first:{content:'我发好啦。',tool_calls:[call('send_redpacket',{amountYuan:1,note:'测试'}),call('send_voice',{text:'吃饭去吧。'}),call('reply_quote',{target:'latest',text:'记得查收。'})]},next:'够吗？'});
  assert.equal(result.requests[1].receipts[2].ok,true,JSON.stringify(result.requests[1].receipts[2]));
  assert.deepEqual(result.assistant,['我发好啦。','redpacket','voice','记得查收。','够吗？']);
  assert.equal(result.s.messages.find(m=>m.content==='记得查收。').meta.quote.messageId,result.s.messages[0].id);
});
test('照片先启动，发动态后成功，原有正文和等待语按顺序到达',async t=>{
  const result=await run(t,{request:'看看照片，顺便发条动态。',first:{content:'动态发好啦。',tool_calls:[
    call('send_photo',{mode:'scene',description:'本地图片',waitText:'稍等。'}),call('post_moment',{text:'晴天。'})
  ]}});
  assert.equal(result.requests.length,2);assert.equal(result.s.moments.length,1);
  assert.match(result.requests[1].feedback,/实际发出1张/);assert.deepEqual(result.requests[1].tools,[]);
  assert.deepEqual(result.assistant,['动态发好啦。','稍等。','image']);
});
for(const next of ['这张给你，动态没发出去。','']){
  test('发图成功、发动态失败，角色拿到两项结果后可以'+(next?'接话':'留空'),async t=>{
    const result=await run(t,{request:'帮我画一张山水，私聊给我，也发一条带图的动态。',
      first:{content:'图和动态都发好啦。',tool_calls:[call('send_photo',{mode:'scene',description:'本地图片',waitText:'稍等。'}),call('post_moment',{text:'山里春光明媚。',images:['not-yet-generated']})]},next});
    assert.ok(result.requests[0].tools.includes('send_photo'));assert.ok(result.requests[0].tools.includes('post_moment'));
    assert.equal(result.s.moments.length,0);assert.equal(result.assistant.filter(v=>v==='image').length,1);
    assert.equal(result.requests.length,2);
    const follow=result.requests[1];assert.equal(follow.choice,'none');assert.equal(follow.allowEmpty,true);
    assert.deepEqual(follow.tools,[]);
    assert.match(follow.feedback,/实际发出1张/);assert.match(follow.feedback,/发表朋友圈尚未确认成功/);
    assert.match(follow.feedback,/是否接话.*留空/);
    assert.deepEqual(result.assistant,['稍等。','image',...(next?[next]:[])]);
    assert.ok(!result.assistant.includes('图和动态都发好啦。'));
  });
}
test('红包已关闭，模型仍请求红包并提前写成功，用户不应看见互相矛盾的两句话',async t=>{
  const claim='已经把红包给你了。',corrected='我这边发不了红包。';
  const result=await run(t,{request:'想要一个红包。',first:{content:claim,tool_calls:[call('send_redpacket',{amountYuan:1,note:'测试'})]},next:corrected});
  assert.ok(!result.requests[0].tools.includes('send_redpacket'));assert.equal(result.s.wallet.transactions.length,0);
  assert.ok(result.assistant.includes(corrected));
  assert.ok(!result.assistant.includes(claim),'关闭的动作应先拦下未经验证的成功文案');
  assert.ok(!result.requests[1].toolText.includes(claim));
  assert.ok(!JSON.stringify(result.history).includes(claim));
});
test('关闭的红包不影响同轮合法照片，错误回执在前也能正确收尾',async t=>{
  const result=await run(t,{request:'给我红包和照片。',first:{content:'红包发出了。',tool_calls:[
    call('send_redpacket',{amountYuan:1,note:'隔离'}),call('send_photo',{mode:'scene',description:'本地图片',waitText:'稍等。'})
  ]},next:'只能给你照片啦。'});
  assert.ok(!result.assistant.includes('红包发出了。'));assert.ok(result.assistant.includes('只能给你照片啦。'));
  assert.equal(result.s.wallet.transactions.length,0);
  assert.equal(result.assistant.filter(v=>v==='image').length,1);
  assert.equal(result.requests.length,2);assert.equal(result.requests[1].choice,'none');
  assert.match(result.requests[1].feedback,/发红包尚未确认成功/);
});
test('混合动作失败后模型仍要求重新生图，不会产生第二次生成',async t=>{
  const photo=call('send_photo',{mode:'scene',description:'本地图片',waitText:'稍等。'});
  const result=await run(t,{request:'给我红包和照片。',first:{content:'',tool_calls:[
    photo,call('send_redpacket',{amountYuan:1,note:'隔离'})
  ]},next:{content:'',tool_calls:[{...photo,id:'second-attempt'}]}});
  assert.equal(result.requests.length,2);assert.equal(result.requests[1].choice,'none');
  assert.equal(Providers.generateImage.mock.callCount(),1);
  assert.equal(result.s.wallet.transactions.length,0);
});
test('正常混合动作保留原有顺序，后台反馈不重复发动态',async t=>{
  const result=await run(t,{request:'想看照片，另发一条天气动态。',first:{content:'',tool_calls:[
    call('post_moment',{text:'晴天。'}),call('send_photo',{mode:'scene',description:'本地图片',waitText:'稍等。'})
  ]}});
  assert.equal(result.s.moments.length,1);assert.equal(result.s.moments[0].content,'晴天。');
  assert.equal(result.requests.length,2);assert.deepEqual(result.assistant,['稍等。','image']);
  assert.deepEqual(result.requests[1].tools,[]);assert.match(result.requests[1].feedback,/实际发出1张/);
});
test('同角色私聊新图不可用于动态，其他角色媒体号、纯聊天图片消息号不可用',async t=>{
  const f=fixture(t),{roleId,getState,mutate}=f;
  const generated=await R.executeTool('send_photo',{mode:'scene',description:'隔离图'},{...f});
  const post=images=>R.executeTool('post_moment',{text:'春日记录',images},{...f});
  const ids=mutate(s=>{s.engine.data.actions.roleMedia.push({id:'cross',roleId:s.roles[1].id,image,prompt:'隔离图二'});return {user:S.message(s,S.role(s,roleId),'user',image,'image').id};}).value;
  for(const id of ['cross',ids.user,generated.mediaId])await assert.rejects(post([id]),/旧图不可用.*未发布/);
  assert.equal(getState().moments.length,0);
});

