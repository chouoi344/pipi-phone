// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const O=R.get('outreach'),Schedule=R.get('schedule'),Jobs=require('../lib/engine/scheduler.cjs');
const Store=require('../lib/engine/memory-store.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Engine=require('../lib/routes/engine.cjs');
const MIN=60000,at=Date.parse('2026-11-17T10:00:00Z'),day='2026-11-17';

function fixture(n=1){
 const s=S.initial();s.settings.timezone='UTC';
 for(let i=0;i<n;i++)S.apply(s,'role.save',{name:'好友'+i,prompt:'书店店员'});
 const records={};
 for(const r of s.roles)records[r.id]={day,count:0,unanswered:0,missYou:0,firedKeys:[],nextDueAt:at};
 s.engine.data.outreach={records};
 const id=s.roles[0].id;
 return {s,id,rec:records[id]};
}
function context(s,now){
 return {now,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),isBusy:()=>false};
}
async function tick(s,now=at,extra={}){
 let entry;
 await O.jobs[0].run({...context(s,now),initiate:(_,e)=>{entry=e;return true;},...extra});
 return entry;
}
function send(s,entry,now=at){
 const ticket=entry.outreach,id=ticket.roleId;
 assert.ok(O.validate(s,id,ticket,now));
 assert.ok(O.commit(s,id,ticket,{now,text:'今天读到一本书'}));
 O.errorRelease(s,id,ticket,{now});
}
function due(s,id,content){
 return Schedule.addUserEvent(s,id,{content,dueAt:at-2*60*MIN,followUpHours:1},at);
}
function plan(s,id){
 Schedule.saveForRole(s,id,{slots:[
  {start:'00:00',end:'08:00',activity:'夜间熟睡',restType:'night_sleep'},
  {start:'08:00',end:'10:00',activity:'逛花市',scene:'南门花街',mood:'雀跃',outfitType:'outdoor',phone:'free'},
  {start:'10:00',end:'22:00',activity:'读诗集',scene:'阁楼',mood:'放松',outfitType:'home',phone:'free'},
  {start:'22:00',end:'23:59',activity:'夜间熟睡',restType:'night_sleep'}
 ],outfits:{outdoor:{description:'蓝格风衣'},home:{description:'白色家居服'}}},at);
}
async function runModel(t,s,now,reply='[NO_ACTION]'){
 const model={id:'mock',capabilities:['text'],maxContextTokens:128000},calls=[];
 const runtime=Runtime.create({...context(s,now),now:()=>now,demoModel:true,modelApi:{resolve:()=>model,call:async(_,q)=>{
  const messages=await q.prepareMessages(model,q.messages);q.beforeRequest?.();
  calls.push(JSON.stringify(messages));return {message:{content:reply},model,modelId:model.id};
 }}});
 t.after(()=>runtime.close());
 await tick(s,now,{initiate:runtime.initiate,isBusy:runtime.isBusy});
 const timeout=Date.now()+3000;
 while(runtime.isBusy(s.roles[0].id)){
  assert.ok(Date.now()<timeout,'主动联系没有结束');
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 return calls;
}

test('P1-1 五人同时到点，十分钟内分开，慢请求防并发，跨重载不重排，明确提醒仍准点',async()=>{
 const {s,id}=fixture(5),first=await tick(s);
 assert.equal(await tick(s,at+1000),undefined);
 send(s,first);
 const copy=structuredClone(s);
 const waiting=copy.engine.data.outreach.records;
 const times=Object.values(waiting).filter(r=>r.stagger).map(r=>r.stagger.at).sort((a,b)=>a-b);
 assert.equal(new Set(times).size,4);
 assert.ok(times[0]>=at+MIN&&times[3]<=at+10*MIN);
 assert.ok(await tick(fixture().s),'其他账号独立');
 const alarm=at+MIN;
 Jobs.add(copy,id,{note:'出门了',userRequested:true,schedule:{type:'once',at:alarm}},at);
 R.get('scheduler').jobs[0].run({...context(copy,alarm),initiate:()=>assert.fail('提醒不调用模型')});
 assert.deepEqual(copy.messages.map(m=>[m.content,m.createdAt]),[['出门了',alarm]]);
 const sent=new Set([id]);
 for(const when of times){
  assert.equal(await tick(copy,when-1),undefined);
  const entry=await tick(copy,when);
  assert.ok(entry.allowNoAction);
  sent.add(entry.outreach.roleId);send(copy,entry,when);
 }
 assert.equal(sent.size,5);
 assert.equal(await tick(copy,at+11*MIN),undefined);
});

test('F5 单人无需错峰，多人等待期间的新来信和免打扰即时生效',async()=>{
 const single=fixture();single.s.engine.data.outreach.lastSentAt=at-1;
 assert.ok(await tick(single.s));
 const {s}=fixture(3),first=await tick(s);send(s,first);
 const [a,b]=s.roles.filter(r=>r.id!==first.outreach.roleId);
 S.message(s,a,'user','我先来啦','text',{status:'pending',createdAt:at+1000});
 O.hooks.afterReceive({...context(s,at+1000),roleId:a.id});
 const records=s.engine.data.outreach.records;
 assert.equal(records[a.id].stagger,undefined);
 s.settings.modules.outreach={quietHoursEnabled:true,quietStart:'00:00',quietEnd:'23:59'};
 assert.equal(await tick(s,at+10*MIN),undefined);
 assert.equal(records[b.id].count,0);
 s.settings.modules.outreach.quietHoursEnabled=false;
 assert.equal((await tick(s,at+10*MIN)).outreach.roleId,b.id);
});

test('F5 自定义按原间隔，未回不放慢、同一时刻也不参加日常错峰，保留上限',async()=>{
 for(const minutes of [5,30]){
  const {s,id,rec}=fixture(3);
  O.saveRoleSettings(s,id,{mode:'custom',minIdleMinutes:minutes,maxIdleMinutes:minutes,maxUnanswered:3},at-minutes*MIN);
  for(let i=0;i<3;i++){
   const now=at+i*minutes*MIN,entry=await tick(s,now);
   assert.equal(entry.outreach.roleId,id);assert.equal(entry.allowNoAction,false);
   send(s,entry,now);
   S.message(s,s.roles[0],'assistant','一条主动消息','text',{status:'sent',createdAt:now});
   assert.equal(rec.nextDueAt,now+minutes*MIN);
  }
  assert.notEqual((await tick(s,at+3*minutes*MIN))?.outreach.roleId,id);
 }
});
test('F5 旧版已延长的自定义等待按原起点恢复',async()=>{
 const {s,rec}=fixture();
 s.settings.modules.outreach={mode:'custom',minIdleMinutes:30,maxIdleMinutes:30};
 Object.assign(rec,{timingMode:'custom',waitStartedAt:at,nextDueAt:at+54*MIN,lastAt:at,unanswered:1});
 assert.equal(await tick(s,at+30*MIN-1),undefined);
 assert.equal(rec.nextDueAt,at+30*MIN);
 assert.ok(await tick(s,at+30*MIN));
});

// Drive the real delivery queue with a virtual clock between successful bubbles.
async function segmented(t,answer,afterBubble){
 const {s,id,rec}=fixture(2),other=s.roles[1].id,calls=[];
 R.apply(s,'segments',{enabled:true,minSeconds:0,maxSeconds:0});
 let now=at;
 const model={id:'mock',capabilities:['text'],maxContextTokens:128000};
 const runtime=Runtime.create({...context(s,at),now:()=>now,demoModel:true,modelApi:{
  resolve:()=>model,call:async(_,q)=>{
   calls.push(q.role.id);
   return {model,modelId:model.id,message:{content:q.role.id===id?answer:'今天路过了书店。'}};
  }
 }});
 t.after(()=>runtime.close());
 const start=async time=>{
  now=time;
  await tick(s,now,{initiate:runtime.initiate,isBusy:runtime.isBusy});
  const deadline=Date.now()+3000;
  while(runtime.active){
   assert.ok(Date.now()<deadline,'主动分段发送超时');
   await new Promise(resolve=>setTimeout(resolve,5));
  }
 };
 const hooks=R.hooks;
 let delivered=0;
 t.mock.method(R,'hooks',async(name,ctx)=>{
  await hooks(name,ctx);
  if(name==='afterDeliver'&&ctx.roleId===id&&ctx.delivered?.length){
   await afterBubble({s,id,other,runtime,index:++delivered,advance:ms=>now+=ms});
  }
 });
 await start(at);
 assert.equal(rec.pending,undefined);
 assert.equal(rec.count,1);
 return {s,id,other,calls,start};
}

test('P1-1 A 首段后暂停满十分钟仍保留占位，直到末段实际发出',async t=>{
 const attempts=[];
 const {s,id,calls}=await segmented(t,'刚到家。窗外下雪了。',async({s,index,advance,runtime})=>{
  if(index===1){
   const now=advance(600000);
   await tick(s,now,{isBusy:runtime.isBusy,initiate:role=>{attempts.push(role);return false;}});
  }
 });
 assert.deepEqual(attempts,[]);
 assert.deepEqual(calls,[id]);
 assert.deepEqual(s.messages.map(m=>m.createdAt),[at,at+600000]);
 assert.equal(s.engine.data.outreach.lastSentAt,at+600000);
});

for(const interrupt of [false,true])test(interrupt?
 'P1-1 C 用户在第二段后打断，仍沿用原错峰时间，明确提醒仍准点':
 'P1-1 B 两段相隔 2500ms，末段不推迟乙的联系时间，乙只发一轮',async t=>{
 const last=at+2500;
 const {s,id,other,calls,start}=await segmented(t,interrupt?'刚到家。窗外下雪了。给你看雪景。':'刚到家。窗外下雪了。',
  ({s,id,index,advance,runtime})=>{
   if(index===1)advance(2500);
   if(interrupt&&index===2){
    const message=S.message(s,s.roles[0],'user','先不聊了','text',{status:'pending',createdAt:advance(800)});
    runtime.enqueue(id,message.id);
    runtime.cancel(id,{keepPending:true});
   }
  });
 assert.deepEqual(s.messages.filter(m=>m.sender==='assistant').map(m=>m.createdAt),[at,last]);
 assert.equal(s.engine.data.outreach.lastSentAt,last);
 if(interrupt){
  const alarm=last+MIN;
  Jobs.add(s,id,{note:'出门了',userRequested:true,schedule:{type:'once',at:alarm}},last+800);
  R.get('scheduler').jobs[0].run({...context(s,alarm),initiate:()=>assert.fail('明确提醒不调用模型')});
  assert.deepEqual([s.messages.at(-1).content,s.messages.at(-1).createdAt],['出门了',alarm]);
  assert.equal(s.engine.data.outreach.lastSentAt,last);
 }
 const when=s.engine.data.outreach.records[other].stagger.at;
 assert.ok(when>=last+MIN&&when<=at+10*MIN);
 await start(when-1);assert.deepEqual(calls,[id]);
 await start(when);assert.deepEqual(calls,[id,other]);
 assert.equal(s.messages.at(-1).roleId,other);
 assert.deepEqual([id,other].map(key=>O.view(s,key,last+600000).count),[1,1]);
});

test('P1-1 已拒绝的分段不刷新时间，成功附件刷新时间且不重复扣轮次',async t=>{
 const {s,id}=await segmented(t,'刚到家。窗外下雪了。',({s,index,advance})=>{
  if(index===1){
   const run=Object.values(s.engine.data.execution.runs)[0];
   run.deliveryItems[run.deliveryCursor].suppressed=true;
   advance(2500);
  }
 });
 assert.equal(s.messages.length,1);
 assert.equal(s.engine.data.outreach.lastSentAt,at);
 const copy=fixture(),ticket=(await tick(copy.s)).outreach;
 O.commit(copy.s,copy.id,ticket,{now:at,text:'给你看'});
 O.commit(copy.s,copy.id,ticket,{now:at+3000,delivered:true,photoCount:1});
 assert.equal(copy.s.engine.data.outreach.lastSentAt,at+3000);
 assert.deepEqual([copy.rec.count,copy.rec.photos],[1,1]);
 assert.equal(O.view(s,id,at).count,1);
});

test('P1-2 遗忘的事项不触发模型，不屏蔽同词异主、否定、其他好友或未遗忘的卡',async t=>{
 const {s,id,rec}=fixture();rec.nextDueAt=at+60*MIN;
 const forgotten=due(s,id,'去买海盐榛果糖');
 const marker={active:true,content:'用户喜欢海盐榛果糖',term:'海盐榛果糖'};
 const original=structuredClone(s);
 const card=Store.upsertCard(null,s,id,{content:marker.content});
 Store.setCardStatus(null,s,id,card.id,{status:'forgotten',term:marker.term});
 assert.deepEqual(await runModel(t,s,at),[]);
 assert.equal(rec.count,0);assert.equal(forgotten.status,'pending');
 for(const text of ['妹妹喜欢海盐榛果糖','用户不喜欢海盐榛果糖','用户喜欢柠檬茶']){
  const copy=structuredClone(s),next=due(copy,id,text);
  assert.equal((await tick(copy)).outreach.refId,next.id);
 }
 for(const locked of [false,true]){
  const copy=structuredClone(original);
  copy.engine.data.memory.forgetMarkers={other:{one:marker}};
  const active=Store.upsertCard(null,copy,id,{content:marker.content,locked});
  assert.equal(Store.getCard(null,copy,id,active.id).locked,locked);
  assert.equal((await tick(copy)).outreach.refId,forgotten.id);
 }
 const e=await tick(original);original.engine.data.memory.forgetMarkers={[id]:{one:marker}};
 assert.equal(O.validate(original,id,e.outreach,at),false);
});

test('P1-3 等忙完按生效的历史条数决定是否引用原话，最终请求遵守遗忘',async t=>{
 for(const [historyCount,forget] of [[0,false],[10,false],[10,true]]){
  const {s,id}=fixture();
  O.saveRoleSettings(s,id,{mode:'custom',historyCount},at);
  S.message(s,s.roles[0],'user','去买海盐榛果糖，等我忙完','text',{status:'pending',createdAt:at});
  O.hooks.afterReceive({...context(s,at),roleId:id});s.messages.at(-1).status='sent';
  await R.executeTool('pause_outreach',{reason:'去买海盐榛果糖，等我忙完'},{...context(s,at),roleId:id,now:()=>at,liveChat:true});
  if(forget)s.engine.data.memory.forgetMarkers={[id]:{a:{active:true,term:'海盐榛果糖',content:'用户喜欢海盐榛果糖'}}};
  const calls=await runModel(t,s,at+60*MIN);
  assert.equal(calls.length,1);assert.equal(calls[0].includes('海盐榛果糖'),!!historyCount&&!forget);
  if(!historyCount){assert.match(calls[0],/等待.*60.*分钟/);assert.doesNotMatch(calls[0],/对方说过/);}
 }
});

test('P1-4 无计划或关闭日程均继承全局间隔和额度，恢复自定义仍保留原值',async()=>{
 for(const disabled of [false,true]){
  const {s,id,rec}=fixture();
  if(disabled){plan(s,id);Schedule.saveSettings(s,id,{enabled:false});}
  O.saveRoleSettings(s,id,{mode:'schedule',minIdleMinutes:1,maxIdleMinutes:1,dailyMaxPerRole:0},at);
  rec.timingMode='custom';rec.nextDueAt=at+MIN;rec.waitStartedAt=at;
  const settings=O.effectiveSettings(s,id,Schedule.currentState(s,id,at));
  assert.deepEqual([settings.minIdleMinutes,settings.maxIdleMinutes,settings.dailyMaxPerRole],[60,90,5]);
  assert.equal(await tick(s,at+MIN),undefined);
  assert.ok(rec.nextDueAt>=at+60*MIN&&rec.nextDueAt<=at+90*MIN);
  assert.equal((await tick(s,at+90*MIN)).outreach.kind,'timed');
  O.saveRoleSettings(s,id,{mode:'custom'},at);
  assert.equal(O.effectiveSettings(s,id,null).dailyMaxPerRole,0);
  assert.equal(rec.nextDueAt,at+MIN);
 }
});

test('P1-5 配对拒绝全局、单人和旧写入口，独立本地可写，衣柜不受影响',async()=>{
 const {s,id}=fixture(),before=structuredClone(s);let writes=0,calls=0;
 const services={options:{phoneProfile:{}},localMode:true,read:()=>s,readMeta:()=>s,
  mutate:fn=>{writes++;return {value:fn(s),state:s};},runtime:{runBackground(){calls++;}},
  json:(_,code)=>code,stateResponse:()=>({})};
 const routes=Engine.create(services),stateRoutes=require('../lib/routes/state.cjs').create(services);
 const global=()=>routes.postEngineModules(null,null,{id:'outreach',values:{maxUnanswered:2}});
 const life=b=>routes.postEngineLife(null,'local',{roleId:id,...b});
 const save=()=>life({action:'saveConfiguration',sections:{interaction:{enabled:false}}});
 for(const run of [global,save,()=>life({action:'saveInteraction',values:{enabled:false}}),
  ()=>life({action:'saveConfiguration',sections:{outreach:{enabled:false}}}),
  ()=>stateRoutes.postAction({},null,{type:'role.save',payload:{id,outreachEnabled:false}})]){
  await assert.rejects(run,{status:403,code:'PHONE_PAIRED'});
 }
 assert.equal(writes,0);assert.equal(calls,0);assert.deepEqual(s,before);
 assert.equal(await routes.postEngineSchedule(null,null,'local',{roleId:id,action:'addWardrobe',item:{category:'外出',description:'蓝色外套'}}),200);
 assert.equal(s.engine.data.schedule.wardrobes[id].length,1);
 delete services.options.phoneProfile;
 assert.equal(await global(),200);assert.equal(await save(),200);
 assert.equal(s.settings.modules.outreach.maxUnanswered,2);assert.equal(O.enabled(s,id),false);
});

test('P2-6 未回按 1.8、2.5 倍退避，最多一天，回复后恢复，提示只说明未回复',async()=>{
 const {s,id,rec}=fixture();
 s.settings.modules.outreach={minIdleMinutes:60,maxIdleMinutes:60,quietHoursEnabled:false};
 send(s,await tick(s));assert.equal(rec.nextDueAt,at+108*MIN);
 assert.equal(await tick(s,at+108*MIN-1),undefined);
 const next=await tick(s,at+108*MIN);assert.match(next.instruction,/对方还没有回复/);assert.doesNotMatch(next.instruction,/催促|轻松|没有压力|没空/);
 send(s,next,at+108*MIN);assert.equal(rec.nextDueAt,at+258*MIN);
 O.saveGlobalSettings(s,{...s.settings.modules.outreach,minIdleMinutes:900,maxIdleMinutes:900},at+110*MIN);
 assert.equal(rec.nextDueAt,at+(108+1440)*MIN);
 S.message(s,s.roles[0],'user','我回来啦','text',{status:'pending',createdAt:at+120*MIN});
 O.hooks.afterReceive({...context(s,at+120*MIN),roleId:id});
 assert.equal(rec.nextDueAt,at+1020*MIN);
});

test('P2-6 最近用户或助手发言不足十五分钟不回访，元数据模式同样生效',async()=>{
 for(const sender of ['user','assistant']){
  const {s,id}=fixture();due(s,id,'考试');
  const last={sender,status:'sent',roleId:id,createdAt:at};
  const extra={getMetadata:()=>({...s,messages:[]}),getLastMessage:()=>last,getLastUserMessage:()=>sender==='user'?last:null};
  assert.equal(await tick(s,at+15*MIN-1,extra),undefined);
  assert.equal((await tick(s,at+15*MIN,extra)).outreach.kind,'care');
 }
});

test('P2-7 刚结束和当前穿搭分开，关闭日程感知后最终模型请求无细节，睡眠仍拦截',async t=>{
 for(const injectIntoChat of [true,false]){
  const {s,id,rec}=fixture();plan(s,id);Schedule.saveSettings(s,id,{injectIntoChat});
  const calls=await runModel(t,s,at);
  assert.equal(calls.length,1);
  for(const word of ['逛花市','南门花街','雀跃','蓝格风衣','outdoor','读诗集','阁楼','放松','白色家居服']){
   assert.equal(calls[0].includes(word),injectIntoChat,word);
  }
  if(injectIntoChat){
   assert.match(calls[0],/当前穿着：白色家居服/);
   assert.match(calls[0],/刚结束的活动.*蓝格风衣/);
  }
  rec.nextDueAt=at;assert.equal(await tick(s,at+12*60*MIN),undefined);
 }
});

test('P2-7 主动配图采用结束段的快照，关闭感知后不拼入两段信息',async t=>{
 const photo=R.get('selfie'),build=photo.buildPhotoPlan,plans=[];
 t.mock.method(photo,'buildPhotoPlan',(...args)=>{
  const result=build(...args);plans.push(result);return result;
 });
 for(const injectIntoChat of [true,false]){
  const {s,id}=fixture();plan(s,id);Schedule.saveSettings(s,id,{injectIntoChat});
  R.apply(s,'selfie',{enabled:true,useScheduleOutfit:true});
  s.settings.ai.sources.push({id:'fake',baseUrl:'https://isolated.invalid/v1',key:'fixture'});
  s.settings.ai.models.push({id:'camera',sourceId:'fake',model:'camera',kind:'image'});s.settings.ai.assign.image='camera';
  const entry=await tick(s);
  s.engine.data.schedule.days[id].slots.find(x=>x.activity==='逛花市').scene='新地点';
  await require('../lib/engine/photo-actions.cjs').execute({mode:'selfie',description:'自拍'},{
   getState:()=>s,roleId:id,now:at,outreachTicket:entry.outreach,startPhoto:()=>({pending:true})
  });
  const prompt=plans.at(-1).prompt;
  assert.doesNotMatch(prompt,/白色家居服|阁楼|新地点/);
  assert.equal(prompt.includes('蓝格风衣'),injectIntoChat);
  assert.equal(prompt.includes('南门花街'),injectIntoChat);
 }
});

test('P2-8 主动跳过不扣日限、分享、未回或账号冷却，短冷却后睡前仍能分享',async t=>{
 const {s,id,rec}=fixture();plan(s,id);rec.nextDueAt=at+24*60*MIN;
 assert.equal((await runModel(t,s,at)).length,1);
 assert.deepEqual([rec.count,rec.missYou,rec.unanswered,rec.lastAt],[0,0,0,undefined]);
 assert.equal(await tick(s,at+29*MIN),undefined);
 const bedtime=await tick(s,at+11.5*60*MIN);assert.equal(bedtime.outreach.kind,'miss_you');
 send(s,bedtime,at+11.5*60*MIN);assert.equal(rec.missYou,1);assert.equal(rec.count,1);
});

test('F5 自定义间隔内模型决定不发，既不立即重试也不延长下次等待',async t=>{
 const {s,rec}=fixture();s.settings.modules.outreach={mode:'custom',minIdleMinutes:30,maxIdleMinutes:30};
 for(let i=0;i<3;i++){
  const now=at+i*30*MIN;
  assert.equal((await runModel(t,s,now)).length,1);
  assert.equal(rec.nextDueAt,now+30*MIN);
  assert.equal(await tick(s,now+30*MIN-1),undefined);
 }
 assert.deepEqual([rec.count,rec.unanswered,s.messages.length],[0,0,0]);
});
test('P2-8 跟随日程时返回 NO_ACTION 不报错，按联系间隔逐次拉长，到时的回访不受影响，收到来信后恢复',async t=>{
 const {s,rec}=fixture();s.settings.modules.outreach={mode:'schedule'};
 assert.equal((await runModel(t,s,at)).length,1);
 assert.equal(rec.lastError,undefined);assert.equal(rec.count,0);assert.equal(s.messages.length,0);
 s.settings.modules.outreach.quietHoursEnabled=false;
 const id=s.roles[0].id,base=O.settingsFor(s,id).minIdleMinutes;let from=at;
 const skip=(entry,now)=>assert.equal(O.commit(s,id,entry.outreach,{now,skipped:true}),true);
 for(const times of [1,2,4]){
  const wait=base*times;
  assert.equal(rec.silentUntil,from+wait*MIN);assert.equal(await tick(s,from+(wait-1)*MIN),undefined);
  from+=wait*MIN;skip(await tick(s,from),from);
 }
 assert.equal(rec.silentUntil,from+8*60*MIN);
 (s.engine.data.schedule.userEvents??={})[id]=[{id:'tooth',content:'拔智齿',followUpAt:from,status:'pending',createdAt:at}];
 assert.equal(await tick(s,from+29*MIN),undefined);
 const care=await tick(s,from+30*MIN);assert.equal(care.outreach.kind,'care');skip(care,from+30*MIN);
 assert.equal(await tick(s,from+61*MIN),undefined);
 S.message(s,s.roles[0],'user','在吗','text',{status:'pending',createdAt:from+62*MIN});
 O.hooks.afterReceive({...context(s,from+62*MIN),roleId:id});
 assert.deepEqual([rec.silences,rec.silentUntil,rec.declined],[undefined,undefined,undefined]);
});
