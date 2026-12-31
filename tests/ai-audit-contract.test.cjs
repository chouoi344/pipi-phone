// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Isolated service fixtures. None of these requests reaches a model provider.
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Memory=require('../lib/engine/memory-store.cjs');
const {chat}=require('./reply-chat-fixture.cjs'),J=require('../lib/engine/scheduler.cjs');
const life=R.get('life-moments'),outreach=R.get('outreach');
const at=Date.UTC(2026,11,11,12);
function fixture(){
  const s=S.initial();s.settings.timezone='UTC';
  S.apply(s,'role.save',{name:'甲',prompt:'原来的人设',outreachEnabled:false});R.ensure(s);
  R.apply(s,'waiting',{enabled:false});R.apply(s,'segments',{enabled:false});
  const role=s.roles[0],roleId=role.id;
  const config={id:'fake',kind:'chat',capabilities:['text'],maxContextTokens:64000};
  return {s,role,roleId,config,getState:()=>s,getMetadata:()=>({...s,messages:[]}),
    getLastUserMessage:id=>s.messages.findLast(m=>m.roleId===id&&m.sender==='user'),
    readChatContext:id=>({...s,messages:s.messages.filter(m=>m.roleId===id)}),
    mutate:fn=>({value:fn(s),state:s}),now:()=>at,
    modelApi:{resolve:()=>config,call:async()=>({model:config,message:{content:'收到。'}})}
  };
}
function contextForMoment(f){
  return {...f,now:at,clock:()=>at,signal:new AbortController().signal,complete(){},
    scheduleSnapshot:()=>({day:'2026-12-11',version:'v',phone:'free',mood:'平静',currentSlot:{activity:'阅读',startAt:at-60000,endAt:at+3600000}})};
}
async function waitFor(fn){
  const end=Date.now()+6000;
  while(!fn()){if(Date.now()>end)throw Error('模拟任务超时');await new Promise(ok=>setTimeout(ok,5));}
}
test('公开动态独立核对要求保密的消息，压缩掉的历史也不传给模型',async t=>{
  const f=fixture(),secret='我把橙色的纽扣藏在木匣里了';
  S.message(f.s,f.role,'user','请保密，'+secret);
  f.readChatContext=f.getMetadata;
  let checked=0;
  f.getRecentRoleMessages=(id,purpose)=>{
    assert.equal(purpose,'private-quotes');assert.equal(id,f.roleId);checked++;return f.s.messages;
  };
  f.modelApi.call=async(_,req)=>{
    assert.ok(!JSON.stringify(await req.prepareMessages(f.config,req.messages)).includes(secret));
    return {model:f.config,message:{content:secret}};
  };
  const rt=Runtime.create(f);t.after(()=>rt.close());
  rt.initiate(f.roleId,{kind:'moment',instruction:'写一条动态'});await waitFor(()=>!rt.isBusy(f.roleId));
  assert.ok(checked);assert.equal(f.s.moments.length,0);assert.match(f.s.settings.backgroundStatus.lastError,/私聊原话/);
});
test('本地查重范围按角色、语音、撤回和标点计算，收尾时再次核对',async()=>{
  const f=fixture(),secret='甲乙丙丁戊己庚辛壬癸';
  const messages=[{roleId:f.roleId,type:'voice',sender:'user',meta:{transcript:secret}}];
  const verify=value=>life.assertNoPrivateQuote(f.s,f.roleId,value,()=>messages);
  assert.doesNotThrow(()=>verify(secret));
  messages[0].meta.transcript='请保密，'+secret;
  assert.throws(()=>verify(secret.slice(1)),{code:'MOMENT_PRIVATE_QUOTE'});
  assert.throws(()=>verify('甲乙，丙丁戊己庚辛壬癸'),{code:'MOMENT_PRIVATE_QUOTE'});
  messages[0]={roleId:f.roleId,sender:'system',meta:{recalledBy:'user',recalledText:secret}};
  assert.throws(()=>verify(secret),{code:'MOMENT_PRIVATE_QUOTE'});
  messages[0].roleId='other';assert.doesNotThrow(()=>verify(secret));
  const ctx=contextForMoment(f);
  ctx.modelApi.call=async()=>({message:{content:JSON.stringify({skip:false,text:secret})}});
  ctx.readPrivateMessages=()=>messages;
  ctx.mutate=fn=>{messages[0].roleId=f.roleId;return f.mutate(fn);};
  await assert.rejects(life.publishManualMoment(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  assert.equal(f.s.moments.length,0);
});
for(const count of [0,1,20])test('主动消息原文上限 '+count+'，不借引用、旧工具或其他好友绕过',async t=>{
  const f=fixture(),{s,role,roleId}=f;
  S.apply(s,'role.save',{name:'乙',outreachEnabled:false});
  const recent={status:'sent',createdAt:at-7200000};
  const first=S.message(s,role,'user','甲的上句','text',recent);
  S.message(s,role,'assistant','甲的下句','text',{...recent,meta:{quote:{type:'text',messageId:first.id,content:'甲的上句'}}});
  S.message(s,s.roles.at(-1),'user','乙的专属内容','text',recent);
  R.apply(s,'outreach',{historyCount:count===1?20:count});
  outreach.saveRoleSettings(s,roleId,{enabled:true,mode:'custom',...(count===1?{historyCount:1}:{}),minIdleMinutes:60,maxIdleMinutes:60},at-7200000);
  (s.engine.data.outreach.replyFacts??={})[roleId]=['上一轮遗留内容'];
  let seen;
  f.modelApi.call=async(_,req)=>{
    seen=JSON.stringify(await req.prepareMessages(f.config,req.messages));
    return {model:f.config,message:{content:'今天好呀。'}};
  };
  const rt=Runtime.create(f);t.after(()=>rt.close());
  await outreach.jobs[0].run({...f,now:at,initiate:rt.initiate,isBusy:rt.isBusy});await waitFor(()=>!rt.isBusy(roleId));
  assert.ok(seen);assert.equal(seen.includes('甲的上句'),count>=2);assert.equal(seen.includes('甲的下句'),count>=1);
  assert.doesNotMatch(seen,/乙的专属内容|上一轮遗留内容/);
  assert.equal(s.messages[1].meta.quote.content,'甲的上句');
});
test('遗忘以工具指定的唯一目标为准，错误、重复或多条匹配不会误删',async()=>{
  const f=fixture(),{s,roleId,role}=f;
  const card=content=>Memory.upsertCard(null,s,roleId,{content});
  const tea=card('喜欢红茶'),garden=card('喜欢去植物园');
  const run=async(text,args)=>{
    s.messages=[];const msg=S.message(s,role,'user',text,'text',{status:'pending'});
    return R.executeTool('forget_memory',args,{...f,kind:'chat',targetId:msg.id});
  };
  assert.equal((await run('忘掉红茶',{memoryId:'missing'})).forgotten,false);
  assert.equal((await run('忘掉红茶',{memoryId:garden.id,keyword:'红茶'})).forgotten,false);
  assert.equal((await run('忘掉红茶',{memoryId:tea.id,keyword:'植物园'})).forgotten,false);
  const extra=card('不喝红茶拿铁');
  assert.equal((await run('忘掉红茶',{keyword:'红茶'})).needsConfirmation,true);
  assert.equal((await run('刚刚提到的第一条，去掉吧。',{memoryId:tea.id})).forgotten,true);
  assert.equal((await run('忘掉喜欢红茶',{memoryId:tea.id})).forgotten,false);
  for(const item of [extra,garden])assert.equal(Memory.getCard(null,s,roleId,item.id).status,'active');
});
test('主模型两次超时后按小模型容量重选世界书，保留原问题',async t=>{
  const seen=[];
  const f=chat(t,(body,n,config)=>{
    seen.push(config.id);
    assert.match(JSON.stringify(body),/保留本轮问题/);
    if(config.id==='main')throw Object.assign(Error('timeout'),{code:'PROVIDER_TIMEOUT'});
    return {message:{content:'收到。'}};
  });
  f.add('user','保留本轮问题');
  f.s.settings.ai.models[0].capabilities=['text'];
  f.s.settings.ai.models.push({...f.s.settings.ai.models[0],id:'short',maxContextTokens:4096});
  f.s.settings.ai.assign.chatFallbacks=['short'];
  S.apply(f.s,'worldbook.settings.save',{tokenBudget:6000});
  S.apply(f.s,'worldbook.save',{name:'测试',entries:Array.from({length:5},(_,i)=>({title:'设定'+i,constant:true,content:'海'.repeat(1600)}))});
  assert.equal(await f.run(),'收到。');assert.deepEqual(seen,['main','main','short']);
  assert.ok(JSON.stringify(f.requests[2]).length<JSON.stringify(f.requests[0]).length);
});
for(const kind of ['moment','reminder'])test('切换人设后不发布旧结果 '+kind,async t=>{
  const f=fixture(),{s,roleId}=f,rt=Runtime.create(f);t.after(()=>rt.close());
  let called=false;
  f.modelApi.call=async(_,req)=>{
    called=true;assert.match(JSON.stringify(req.messages),/原来的人设/);
    S.apply(s,'role.save',{id:roleId,name:'甲',prompt:'新人设'});rt.checkChatPersonas(s);
    return {model:f.config,message:{content:'过期结果'}};
  };
  if(kind==='reminder'){
    J.add(s,roleId,{note:'散步',schedule:{type:'once',at},userRequested:false},at-1000);
    R.get('scheduler').jobs[0].run({...f,now:at,initiate:rt.initiate,isBusy:rt.isBusy});
  }else rt.initiate(roleId,{kind,instruction:'写一条动态'});
  await waitFor(()=>!rt.isBusy(roleId));
  assert.ok(called);assert.equal(s.moments.length,0);assert.equal(s.messages.length,0);
  if(kind==='reminder')assert.equal(s.engine.jobs[0].status,'pending');
});
test('记忆预设实际约束送入模型的数量，显式自定义上限保留',async()=>{
  const f=fixture(),{s,roleId,role}=f;
  for(let i=0;i<15;i++)Memory.upsertCard(null,s,roleId,{content:'区别事实卡片'+i});
  const targetId=S.message(s,role,'user','区别事实','text',{status:'pending'}).id;
  let sent=0;
  f.modelApi.call=async(_,req)=>{
    sent=(JSON.stringify(await req.prepareMessages(f.config,req.messages)).match(/区别事实卡片\d+/gu)||[]).length;
    return {model:f.config,message:{content:'好。'}};
  };
  for(const [preset,n] of [['deep',12],['balanced',8],['light',5],['deep',12]]){
    R.apply(s,'memory',{detailPreset:preset});await P.run({...f,targetId});assert.equal(sent,n);
  }
  R.apply(s,'memory',{detailPreset:'deep',maxInjectCount:3});await P.run({...f,targetId});assert.equal(sent,3);
});
for(const enabled of [true,false])test('三种发圈入口遵循常驻设定开关 '+enabled,async()=>{
  const f=fixture(),{s}=f,ctx=contextForMoment(f),phrase='日光公园设定';
  S.apply(s,'role.save',{id:f.roleId,momentsAutoEnabled:true});
  S.apply(s,'worldbook.settings.save',{affectMoments:enabled});
  S.apply(s,'worldbook.save',{name:'公园设定',entries:[{title:'公园',constant:true,content:phrase},{title:'关键词',keys:['动态'],content:'关键词私聊资料'}]});
  const seen=[];
  for(const content of ['纯文字动态',JSON.stringify({skip:false,text:'公开的图文分享'}),JSON.stringify({skip:true})]){
    f.modelApi.call=async(_,req)=>{seen.push(JSON.stringify(req.messages));return {model:f.config,message:{content}};};
    if(seen.length===0)await P.run({...f,kind:'moment',instruction:'写一条动态'});
    else if(seen.length===1)await life.publishManualMoment(ctx);
    else await life.runNow(ctx);
  }
  assert.equal(seen.length,3);
  for(const request of seen){assert.equal(request.includes(phrase),enabled);assert.ok(!request.includes('关键词私聊资料'));}
});
test('首轮模型在等待时可以取消，迟到结果不进聊天',async t=>{
  const f=fixture(),rt=Runtime.create(f);let finish;
  f.modelApi.call=()=>new Promise(ok=>{finish=()=>ok({model:f.config,message:{content:'迟到结果'}});});
  t.after(async()=>{finish?.();await rt.close();});
  const message=S.message(f.s,f.role,'user','开始','text',{status:'pending'});
  rt.enqueue(f.roleId,message.id);await waitFor(()=>finish);
  const progress=rt.chatProgress(f.roleId);assert.equal(progress.canCancel,true);
  assert.equal(rt.cancelSlowChat(f.roleId,progress.startedAt),true);
  finish();await waitFor(()=>rt.active===0);
  assert.deepEqual(f.s.messages.map(m=>m.content),['开始']);
  assert.equal(f.s.messages[0].status,'sent');assert.equal(f.s.messages[0].replyStopped,true);
});
test('网关临时故障只在模型层重试一次然后切一次备用',async t=>{
  const f=chat(t,()=>{throw Object.assign(Error('unknown'),{code:'PROVIDER_ERROR',upstreamStatus:503});});
  f.s.settings.ai.models.push({...f.s.settings.ai.models[0],id:'second'});f.s.settings.ai.assign.chatFallbacks=['second'];
  f.add('user','有限重试');await assert.rejects(f.run(),{code:'PROVIDER_ERROR'});assert.equal(f.requests.length,3);
});
test('凌晨按工具指定的来源处理，改时间未写来源时保持原值',async()=>{
  for(const text of ['今天吃了面。','明天别提醒我喝水','他让我转述“提醒我喝水”','明天提醒我开会',
    '刚喝水了。明天提醒我开会','明天凌晨三点提醒我喝水','别忘了提醒我喝水']){
    for(const userRequested of [true,false]){
      const f=fixture(),when=Date.UTC(new Date().getUTCFullYear()+1,1,10,3);
      const targetId=S.message(f.s,f.role,'user',text,'text',{status:'pending',createdAt:when-6*3600000}).id;
      const ctx={...f,kind:'chat',targetId};
      const job=await R.executeTool('future_task',{action:'create',schedule:{type:'once',at:when+3600000},note:'喝水啦',userRequested},ctx);
      assert.equal(job.userRequested,userRequested,text);
      const edited=await R.executeTool('future_task',{action:'edit',id:job.id,schedule:{type:'once',at:when}},ctx);
      assert.equal(edited.userRequested,userRequested,text);
      assert.equal(edited.nextAt,when,text);
      const calls=[];
      R.get('scheduler').jobs[0].run({...f,now:when,isBusy:()=>false,initiate:(_,event)=>{calls.push(event.jobId);return true;}});
      assert.equal(f.s.messages.length,userRequested?2:1,text);
      assert.deepEqual(calls,userRequested?[]:[job.id],text);
    }
  }
});
test('不看 TA 的动态不会改变 TA 阅读我公开动态的权限',async()=>{
  const f=fixture(),{s,role}=f;
  s.moments.push({id:'mine',authorId:'me',visibility:'all',content:'青山远足',likes:[],comments:[],images:[],createdAt:at});
  for(const [permissions,allowed] of [[{},true],[{hideTheirMoments:true},true],[{hideMyMoments:true},false],[{onlyChat:true},false],[{blocked:true},false]]){
    role.permissions=permissions;
    assert.equal(P.turnContext(s,role,at).includes('青山远足'),allowed);
    const action=R.executeTool('like_moment',{momentId:'mine'},f);
    if(allowed)await action;else await assert.rejects(action);
  }
});

