// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{setTimeout:wait}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const E=require('../lib/engine/execution.cjs'),Schedule=R.get('schedule'),Outreach=R.get('outreach');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC';
const calls=(...items)=>items.map(([name,args],i)=>({id:'tool'+i,type:'function',function:{name,arguments:JSON.stringify(args)}}));
async function until(done){
  const end=Date.now()+8000;
  while(!done()){if(Date.now()>end)assert.fail('等待聊天任务超时');await wait(10);}
}
function fixture(t,...steps){return chatFixture(t,undefined,...steps);}
function mediaFixture(t,...steps){
  const fs=require('node:fs'),dataDir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'sticker-chat-'));
  const f=chatFixture(t,dataDir,...steps);
  t.after(()=>{require('../lib/engine/memory-store.cjs').close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});});
  return Object.assign(f,{dataDir});
}
function chatFixture(t,dataDir,...steps){
  let s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'林晴'});
  const roleId=s.roles[0].id,ai=s.settings.ai,requests=[];
  const config={id:'chat',kind:'chat',sourceId:'chat',model:'fixture',maxContextTokens:128000,capabilities:['text','tool_use']};
  ai.sources=['chat','image'].map(kind=>({id:kind,kind,name:'fixture',baseUrl:'http://127.0.0.1:1/v1',key:'TEST_ONLY',builtin:false}));
  ai.models=[config,{id:'image',sourceId:'image',kind:'image',model:'fixture',capabilities:[]}];
  Object.assign(ai.assign,{chat:'chat',image:'image'});
  for(const [id,options] of Object.entries({waiting:{enabled:false},segments:{enabled:false},memory:{autoExtract:false},schedule:{chatChangeEnabled:false,autoGenerate:false},outreach:{quietHoursEnabled:false}}))
    s.settings.modules[id]={...R.values(s,id),...options};
  require('../lib/engine/actions.cjs').initializeWallet(s,100000);
  const getState=()=>structuredClone(s),mutate=fn=>{const next=getState(),value=fn(next);s=next;return {state:getState(),value};};
  const modelApi={resolve:()=>config,call:async(_state,req)=>{
    const messages=req.prepareMessages?await req.prepareMessages(config,req.messages):req.messages;
    req.beforeRequest?.();
    requests.push({purpose:req.usagePurpose||req.purpose,messages:structuredClone(messages)});
    const step=req.usagePurpose==='schedule'?{content:'{}'}:steps.shift()||{content:'收到。'};
    if(step instanceof Error)throw step;
    return {model:config,modelId:config.id,message:{role:'assistant',...step}};
  }};
  const rt=Runtime.create({getState,mutate,modelApi,dataDir});
  t.after(()=>rt.close());
  const user=(text,props={},type='text')=>S.message(s,S.role(s,roleId),'user',text,type,{status:'pending',...props});
  return {get state(){return s;},roleId,user,rt,requests,mutate,getState,
    run:async(...rows)=>{for(const row of rows)rt.enqueue(roleId,row.id);await until(()=>!rt.isBusy(roleId));},
    tool:(name,args,now=Date.now)=>R.executeTool(name,args,{roleId,getState,mutate,now,kind:'chat',targetId:s.messages.at(-1)?.id})};
}

for(const delivered of [false,true])test('照片整组入队后重启，已交付='+delivered+'，只收到一张照片和零条报错',async t=>{
  const f=fixture(t),s=f.state,target=f.user('给我拍一张。',{status:'sent'});
  const run=E.start(s,{id:'photo',roleId:f.roleId});
  Object.assign(run,{targetId:target.id,memoryRead:null,deliveryVersion:1,photoJobs:[{id:'job',reserved:1,queued:1,status:'pending'}]});
  E.data(s).actions.push({id:'action',name:'send_photo',roleId:f.roleId,runId:run.id,status:'completed',result:{photoJobId:'job',pending:true}});
  const photo={id:'photo-1',roleId:f.roleId,sender:'assistant',type:'image',content:image,status:'sent',createdAt:Date.now()};
  E.enqueue(s,run.id,photo);
  if(delivered){s.messages.push(photo);run.deliveryCursor=1;}
  E.recover(s);E.validateRestore(s);E.recover(s);
  if(run.resumeDelivery){target.status='pending';f.rt.enqueue(f.roleId,target.id,{retryContext:'original'});await until(()=>!f.rt.isBusy(f.roleId));}
  assert.deepEqual(f.state.messages.filter(m=>m.sender==='assistant').map(m=>m.type),['image']);
  assert.equal(f.requests.length,0);
  assert.equal(run.photoJobs[0].status,'completed');
  assert.equal(E.data(s).actions[0].result.count,1);
});

test('部分照片已入队，重启仅提示剩余照片失败',t=>{
  const f=fixture(t),s=f.state,target=f.user('两张');
  const run=E.start(s,{id:'group',roleId:f.roleId});
  Object.assign(run,{targetId:target.id,photoJobs:[{id:'job',reserved:2,queued:1,status:'pending'}]});
  E.enqueue(s,run.id,{id:'1',roleId:f.roleId,sender:'assistant',type:'image',content:image,status:'sent',createdAt:Date.now()});
  E.recover(s);
  assert.deepEqual([run.deliveryItems.at(-1).message.sender,run.deliveryItems.at(-1).message.content],['system','部分图片生成失败']);
});

test('后台照片已入队时服务启动自行交付，不要求用户重试或再次生成',async t=>{
  const f=fixture(t),s=f.state,target=f.user('给我拍一张。',{status:'sent'});
  const run=E.start(s,{id:'ready',roleId:f.roleId});
  Object.assign(run,{targetId:target.id,status:'completed',deliveryVersion:1,finalQueued:true,memoryRead:null,
    photoJobs:[{id:'job',reserved:1,queued:1,status:'pending',result:{messageId:'ready-image',count:1}}]});
  E.enqueue(s,run.id,{id:'ready-image',roleId:f.roleId,sender:'assistant',type:'image',content:image,status:'sent',createdAt:Date.now()});
  E.recover(s);
  await f.rt.tick();await f.rt.tick();
  assert.deepEqual(f.state.messages.filter(m=>m.sender==='assistant').map(m=>m.id),['ready-image']);
  assert.equal(f.state.messages.find(m=>m.id===target.id).status,'sent');
  assert.equal(f.requests.length,0);
});

test('同批有效转账照常扣款，只有数字描述的照片返回参数错误',async t=>{
  const f=fixture(t,{tool_calls:calls(['send_transfer',{amountYuan:3,note:'饭钱'}],['send_photo',{mode:'scene',description:5}])});
  await f.run(f.user('转给我三元，再拍张照片。'));
  assert.equal(f.state.wallet.roleBalances[f.roleId],99700);
  assert.equal(f.state.messages.filter(m=>m.type==='transfer').length,1);
  assert.equal(f.state.messages.find(m=>m.sender==='user').status,'sent');
  const results=f.requests[1].messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  assert.deepEqual(results.map(x=>x.ok),[true,false]);
  assert.match(JSON.stringify(results[1]),/参数|description/);
});

test('回忆按搜索内容筛选，锁定的草莓也不匹配土星轨道',async t=>{
  const f=fixture(t);f.user('记住，我喜欢草莓');
  await f.tool('memorize_memory',{content:'用户喜欢草莓',locked:true});
  assert.equal((await f.tool('recall_memory',{query:'草莓'})).count,1);
  assert.deepEqual(await f.tool('recall_memory',{query:'土星轨道的周期'}),{count:0,memories:[]});
  assert.deepEqual(await f.tool('recall_memory',{query:'草原气候'}),{count:0,memories:[]});
  assert.equal((await f.tool('recall_memory',{query:'莓'})).count,1);
});

test('21 日查询 22 日的自习和前一天结束的事件，阶段按目标日计算',async t=>{
  const f=fixture(t),now=()=>Date.parse('2026-05-21T08:00:00Z');
  f.state.settings.timezone='Asia/Shanghai';
  for(const [content,day] of [['自习','2026-05-22'],['复习','2026-05-21']])
    Schedule.saveEvent(f.state,f.roleId,{content,startDate:day,endDate:day},now());
  const phases=async day=>Object.fromEntries((await f.tool('query_life_schedule',{day,section:'events'},now)).events.map(e=>[e.content,e.phase]));
  assert.deepEqual(await phases('2026-05-22'),{自习:'ongoing',复习:'ended'});
  assert.deepEqual(await phases('2026-05-21'),{自习:'upcoming',复习:'ongoing'});
  const query=await f.tool('query_life_schedule',{day:'2026-05-22'},now);
  assert.equal(query.events.find(e=>e.content==='自习').currentPhase,'upcoming');
});

for(const bad of [true,false])test('改资料必须等执行结果再说成功，头像无效='+bad,async t=>{
  const f=fixture(t,{content:'签名已换成海风啦。',tool_calls:calls(['update_own_profile',{signature:'海风',...bad&&{avatar:'missing'}}])},{content:bad?'没有换成。':'好啦。'});
  await f.run(f.user('帮我改一下签名和头像。'));
  const replies=f.state.messages.filter(m=>m.sender==='assistant').map(m=>m.content);
  assert.equal(replies.includes('签名已换成海风啦。'),!bad);
  if(bad){assert.deepEqual(replies,['没有换成。']);assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/签名已换成海风啦/);}
});

test('主动消息参考 0 条，延迟日程判定也不能看到旧聊天',async t=>{
  const f=fixture(t,{content:'说好明天上午十点一起看书。'}),s=f.state,at=Date.now(),id=f.roleId;
  s.settings.modules.schedule.chatChangeEnabled=true;s.settings.modules.memory.enabled=false;
  Schedule.saveForRole(s,id,{slots:[{startAt:at-3600000,endAt:at+7200000,activity:'看书',phone:'free',restType:'none'}]},at);
  Outreach.saveRoleSettings(s,id,{mode:'custom',enabled:true,historyCount:0,minIdleMinutes:10,maxIdleMinutes:10},at-6000000);
  R.get('life-moments').saveRoleSettings(s,id,{enabled:false,useChat:false,useMemory:false});
  f.user('对话原文标记LARCH78',{createdAt:at-5400000,status:'sent'});
  s.engine.data.outreach.records[id]={day:require('../lib/engine/time.cjs').dayKey(at,s.settings.timezone),count:0,photos:0,unanswered:0,firedKeys:[],nextDueAt:at-1};
  await Outreach.jobs[0].run({getState:f.getState,mutate:f.mutate,now:at,isBusy:f.rt.isBusy,initiate:f.rt.initiate});
  await until(()=>f.requests.some(r=>r.purpose==='schedule'));
  assert.equal(f.requests[0].purpose,'chat');
  for(const request of f.requests)assert.doesNotMatch(JSON.stringify(request.messages),/LARCH78/,request.purpose);
});

test('纯文字模型收到未标注表情与同轮文字，不强制特定回复',async t=>{
  const f=fixture(t);
  S.apply(f.state,'sticker.add',{image});
  const sticker=f.user(image,{meta:{stickerId:f.state.stickers[0].id}},'image');
  await f.run(sticker,f.user('这句也要收到。'));
  assert.deepEqual(f.state.messages.filter(m=>m.sender==='user').map(m=>m.status),['sent','sent']);
  assert.equal(f.state.messages.at(-1).content,'收到。');
  const prompt=JSON.stringify(f.requests.at(-1).messages);
  assert.match(prompt,/表情.*未标注.*内容不可见/);assert.doesNotMatch(prompt,/只能表示收到/);assert.match(prompt,/这句也要收到/);assert.doesNotMatch(prompt,/data:image/);
});

for(const vision of [true,false])test('表情包的手写注释优先，不传图也不额外调用识图，主模型识图='+vision,async t=>{
  const f=fixture(t),ai=f.state.settings.ai;
  if(vision)ai.models[0].capabilities.push('image');
  ai.models.push({...ai.models[0],id:'caption',capabilities:['text','image']});
  ai.assign.caption='caption';
  S.apply(f.state,'sticker.add',{image});
  const id=f.state.stickers[0].id;
  S.apply(f.state,'sticker.semantic.save',{id,meaning:'小猫说晚安',tags:['困了'],usage:'准备睡觉'});
  await f.run(f.user(image,{meta:{stickerId:id}},'image'));
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  const prompt=JSON.stringify(f.requests[0].messages);
  assert.match(prompt,/（表情包）小猫说晚安/);
  assert.doesNotMatch(prompt,/标签：|场景：|data:image|未标注/);
});

for(const direct of [true,false])test('从媒体库读取无注释表情，识图端收到的是原图，主模型识图='+direct,async t=>{
  const f=mediaFixture(t,...(direct?[]:[{content:'小猫歪着头'}])),{dataDir}=f,ai=f.state.settings.ai;
  if(direct)ai.models[0].capabilities.push('image');
  else{ai.models.push({...ai.models[0],id:'caption',capabilities:['text','image']});ai.assign.caption='caption';}
  const url=require('../lib/media-store.cjs').saveImage(dataDir,image);
  S.apply(f.state,'sticker.add',{image:url});
  const meta={stickerId:f.state.stickers[0].id};
  await f.run(f.user(url,{meta},'image'));
  assert.deepEqual(f.requests.map(r=>r.purpose),direct?['chat']:['caption','chat']);
  assert.ok(JSON.stringify(f.requests[0].messages).includes(image));
  if(!direct){
    await f.run(f.user(url,{meta},'image'));
    assert.deepEqual(f.requests.map(r=>r.purpose),['caption','chat','chat']);
    assert.match(JSON.stringify(f.requests[2].messages),/小猫歪着头/);
  }
});

test('未标注表情原文件不可用时不强迫角色说收到，也不阻断文字聊天',async t=>{
  const f=mediaFixture(t);
  f.state.settings.ai.models[0].capabilities.push('image');
  const url='/api/media/'+'d'.repeat(64)+'.png';
  S.apply(f.state,'sticker.add',{image:url});
  await f.run(f.user(url,{meta:{stickerId:f.state.stickers[0].id}},'image'),f.user('继续聊吧'));
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  const prompt=JSON.stringify(f.requests[0].messages);
  assert.match(prompt,/未标注.*内容不可见/);assert.match(prompt,/继续聊吧/);
  assert.doesNotMatch(prompt,/只能表示收到|data:image/);
});

test('主模型能看图时直接把未标注表情交给它',async t=>{
  const f=fixture(t);
  f.state.settings.ai.models[0].capabilities.push('image');
  S.apply(f.state,'sticker.add',{image});
  await f.run(f.user(image,{meta:{stickerId:f.state.stickers[0].id}},'image'));
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  assert.ok(JSON.stringify(f.requests[0].messages).includes(image));
});

for(const caption of ['成功','失败','空白'])test('单独发送未标注的表情，图片转述'+caption,async t=>{
  const f=fixture(t,caption==='失败'?Object.assign(Error('模拟转述失败'),{code:'PROVIDER_RESPONSE'}):{content:caption==='成功'?'白猫在看书':''});
  const ai=f.state.settings.ai;
  ai.models.push({...ai.models[0],id:'caption',capabilities:['text','image']});
  ai.assign.caption='caption';
  S.apply(f.state,'sticker.add',{image});
  const sticker=f.user(image,{meta:{stickerId:f.state.stickers[0].id}},'image');
  await f.run(sticker);
  assert.deepEqual(f.requests.map(r=>r.purpose),['caption','chat']);
  assert.ok(JSON.stringify(f.requests[0].messages).includes(image));
  assert.equal(f.state.messages.find(m=>m.id===sticker.id).status,'sent');
  const prompt=JSON.stringify(f.requests[1].messages);
  if(caption==='成功'){assert.match(prompt,/白猫在看书/);assert.doesNotMatch(prompt,/不能猜测内容/);}
  else assert.match(prompt,/表情.*未标注.*内容不可见/);assert.doesNotMatch(prompt,/只能表示收到/);
});

test('普通照片缺少识图能力仍给出原有的明确错误',async t=>{
  const f=fixture(t),photo=f.user(image,{},'image');
  await f.run(photo);
  assert.match(f.state.messages.find(m=>m.id===photo.id).error,/当前模型无法读取这张图片/);
});
