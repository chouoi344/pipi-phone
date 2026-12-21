'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{setTimeout:wait}=require('node:timers/promises');
const R=require('../lib/engine/registry.cjs'),S=require('../lib/state.cjs'),D=R.get('schedule');
const Runtime=require('../lib/engine/runtime.cjs'),Data=require('../lib/engine/schedule-data.cjs');
const day='2028-02-28',start=Date.parse(day+'T10:25:00Z');
const invite='别加班了现在出门散步吧',cancel='算了别去散步了';
const walking={scheduleChanges:[{start:'10:00',end:'12:00',activity:'在湖边散步'}],promises:[{type:'do',content:'一起散步',date:day,dueHm:'11:00'}]};
async function until(ok){
 const deadline=Date.now()+8500;
 while(!ok()){if(Date.now()>deadline)throw Error('等待聊天或日程调整超时');await wait(5);}
}
function setup(t,{existing=false,missed=false,respond,judge}){
 let state=require('../scripts/sample-data.cjs').sampleState(),clock=start;
 state.settings.timezone='UTC';state.messages=[];
 const id=state.roles[0].id,model={id:'chat',sourceId:'local',model:'chat',kind:'chat',capabilities:['text'],maxContextTokens:64000};
 state.settings.ai.sources=[{id:'local',baseUrl:'https://fixture.invalid',key:'fixture',name:'isolated',builtin:false}];
 state.settings.ai.models=[model];state.settings.ai.assign={chat:'chat',chatFallbacks:[]};
 R.apply(state,'memory',{enabled:false});R.apply(state,'waiting',{enabled:false,cancelOnNewMessage:true});
 R.apply(state,'segments',{enabled:true,minSeconds:.5,maxSeconds:.5});
 D.saveSettings(state,id,{enabled:true,chatChangeEnabled:true,autoGenerate:false,weatherEnabled:false});
 D.saveForRole(state,id,{slots:[{start:'07:00',end:'12:00',activity:existing?'一起散步':'加班'},{start:'12:00',end:'23:59',activity:'休息'}]},clock-3600000);
 const old=existing&&D.addPromise(state,id,{content:'一起散步',date:day,time:'11:00',type:'do'},clock);
 const other=missed&&D.addPromise(state,id,{content:'昨天回电话',type:'do'},clock);
 if(other)other.status='missed';
 const chats=[],checks=[],getState=()=>structuredClone(state);
 const mutate=fn=>{const next=getState(),value=fn(next);state=next;return {state:getState(),value};};
 const api={resolve:()=>model,async call(_,o){
   if(o.usagePurpose==='schedule'){
     o.beforeRequest?.();
     checks.push(o.messages[1].content);
     const result=await judge({text:checks.at(-1),old,other,n:checks.length,records:records()});
     return {message:{content:JSON.stringify(result)},model,modelId:model.id};
   }
   const msgs=await o.prepareMessages(model,o.messages);
   o.beforeRequest?.();chats.push(JSON.stringify(msgs));
   return {message:{content:await respond(chats.length)},model,modelId:model.id};
 }};
 const rt=Runtime.create({getState,mutate,modelApi:api,now:()=>clock});
 t.after(()=>rt.close());
 function send(text,voice=false,recording=false){
   const m=mutate(s=>S.message(s,s.roles[0],'user',recording?'':voice?'语音':text,voice?'voice':'text',{status:'pending',createdAt:clock,...(voice?{meta:recording?{audio:'data:audio/webm;base64,QUJD'}:{transcript:text}}:{})})).value;
   rt.enqueue(id,m.id);
 }
 const records=()=>Data.data(state).promises[id]||[],plan=()=>Data.data(state).days[id];
 const stats=()=>[records().filter(x=>x.status==='pending').length,plan().slots.filter(x=>x.endAt>clock&&x.activity.includes('散步')).length];
 return {send,checks,chats,records,plan,stats,advance:seconds=>{clock=start+seconds*1000;},idle:()=>!rt.isBusy(id),shown:()=>state.messages.filter(m=>m.sender==='assistant').map(m=>m.content)};
}
const undo=old=>({promiseUpdates:[{id:old.id,status:'cancelled',note:'本轮取消'}]});
for(const existing of [true,false])test('03 真实分泡间插话仍只结算已交付的'+(existing?'取消':'邀约'),async t=>{
 const first=existing?'好，不去了。':'好，去散步吧。';
 const f=setup(t,{existing,respond:n=>n===1?first+'还没发出的第二泡。':'哈哈。',judge:({old})=>existing?undo(old):walking});
 f.send(existing?cancel:invite);
 await until(()=>f.shown().length===1);f.send('哈哈');await until(f.idle);await wait(5100);
 assert.deepEqual(f.shown(),[first,'哈哈。']);assert.equal(f.checks.length,1);
 assert(f.checks[0].includes(first));assert(!f.checks[0].includes('还没发出的第二泡'));
 assert.deepEqual(f.stats(),existing?[0,0]:[1,1]);
});
for(const recorded of [false,true])test('04 取消已入队而回复尚未完成，旧调整不能留下活动、待约、变更或历史片段 '+(recorded?'录音转写':'文字'),async t=>{
 const asr=t.mock.method(require('../lib/providers.cjs'),'understandVoice',async()=>({text:cancel}));
 const oldReply=Promise.withResolvers(),nextChat=Promise.withResolvers();
 const f=setup(t,{respond:async n=>{if(n===2)await nextChat.promise;return n===1?'那就去吧。':'好，不去了。';},
   judge:async({n,records})=>{if(n===1){await oldReply.promise;return walking;}return records.length?undo(records[0]):{};}});
 try{
  f.send(invite,true);await until(()=>f.checks.length===1);
  assert(f.checks[0].includes(invite));const before=structuredClone(f.plan());
  f.advance(6);f.send(cancel,recorded,recorded);await until(()=>f.chats.length===2);
  assert.equal(asr.mock.callCount(),Number(recorded));assert(f.chats[1].includes(cancel));
  f.advance(7);oldReply.resolve();await wait(130);
  assert.deepEqual([...f.stats(),f.plan().changes.length,f.plan().actualSlots.filter(x=>x.activity.includes('散步')).length],[0,0,0,0]);
  f.advance(9);nextChat.resolve();await until(()=>f.checks.length===2);await wait(100);
  assert.deepEqual(f.plan(),before);assert.equal(f.records().length,0);
 }finally{oldReply.resolve();nextChat.resolve();}
});
for(const separator of ['\n','',' ','，'])test('06 合轮取消上午散步后仍记次日十五点看展 '+JSON.stringify(separator),async t=>{
 const f=setup(t,{existing:true,respond:()=> '好。',judge:({old})=>({...undo(old),[separator==='，'?'newPromises':'promises']:[{type:'do',date:'2028-02-29',dueHm:'15:00',content:'一起看展'},{type:'do',date:day,dueHm:'11:00',content:'在湖边散步'}]})});
 if(separator==='\n'){f.send(cancel);f.send('明天一起看展');}
 else f.send(cancel+separator+'明天一起看展',separator===' ');
 await until(f.idle);await wait(5100);
 assert.equal(f.checks.length,1);assert(f.checks[0].includes(cancel)&&f.checks[0].includes('明天一起看展'));
 assert.equal(f.records()[0].status,'cancelled');assert.deepEqual(f.stats(),[1,0]);
 assert.equal(f.records()[1].content,'一起看展');assert.equal(f.records()[1].time,'15:00');
});
for(const mode of ['和取消','仅解释','先闲聊后解释'])test('07 闲聊不替代待判断的解释'+mode,async t=>{
 const existing=mode==='和取消',reverse=mode==='先闲聊后解释';
 const line='昨天临时开会。';
 const f=setup(t,{existing,missed:true,respond:n=>n===(reverse?2:1)?(existing?'不去了。':'')+line:'好。',judge:({old,other,text})=>{
   if(!text.split('实际回复：').at(-1).includes(line))return {};
   return {promiseUpdates:[...(existing?undo(old).promiseUpdates:[]),{id:other.id,status:'explained',note:line}]};
 }});
 f.send(reverse?'哈哈':existing?cancel:'昨天怎么没来');await until(f.idle);await wait(1000);
 f.send(reverse?'昨天怎么回事':'哈哈');await until(f.idle);await wait(5200);f.send('早安');await until(f.idle);
 assert.equal(f.checks.length,1);assert.equal(f.checks.filter(x=>x.split('实际回复：').at(-1).includes(line)).length,1);
 assert.doesNotMatch(f.chats.at(-1),/已失约需自然解释/);assert.deepEqual(f.stats(),[0,0]);
 assert(f.records().some(p=>p.status==='missed'&&p.note==='已解释：'+line));
});
