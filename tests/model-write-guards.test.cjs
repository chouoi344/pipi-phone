// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const test=require('node:test'),assert=require('node:assert/strict'),wait=require('node:timers/promises').setTimeout;
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),M=R.get('memory'),D=R.get('schedule');
const MS=require('../lib/engine/memory-store.cjs'),Data=require('../lib/engine/schedule-data.cjs'),J=require('../lib/engine/scheduler.cjs');
const RT=require('../lib/engine/runtime.cjs'),Models=require('../lib/engine/models.cjs'),P=require('../lib/providers.cjs');
const transport=require('../lib/provider-dialogue.cjs'),stored=require('./fixtures/stored-state.cjs'),{createApp}=require('../server.cjs');
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-guard-'));
 const app=createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,initialState:()=>{
  const x=S.initial();R.ensure(x);x.settings.timezone='UTC';S.apply(x,'role.save',{name:'测试甲',prompt:'书店店员'});
  const id=x.roles[0].id;
  R.apply(x,'memory',{enabled:true,autoExtract:true,useEmbedding:true,maxInjectCount:1});R.apply(x,'outreach',{quietHoursEnabled:false});
  R.get('outreach').saveRoleSettings(x,id,{enabled:true,mode:'custom'});
  D.saveSettings(x,id,{enabled:true,autoGenerate:false,weatherEnabled:false,chatChangeEnabled:true});
  D.saveForRole(x,id,{slots:[{start:'00:00',end:'23:59',activity:'整理书架',phone:'free'}]});
  return x;
 }});
 t.after(async()=>{await app.close();MS.close(dir);fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})});
 const getState=()=>stored.readState(app.db),mutate=fn=>{const state=getState(),value=fn(state);stored.writeState(app.db,state);return {state,value}};
 const roleId=getState().roles[0].id;
 const user=txt=>mutate(s=>S.message(s,s.roles[0],'user',txt)).value;
 return {roleId,dataDir:dir,getState,mutate,user};
}
const fake=(reply,inspect=()=>{})=>({call:async(s,o)=>{await o.beforeRequest?.();await inspect(o,s);const message={role:'assistant',content:JSON.stringify(reply)};return {message,parsed:o.validateResponse?.(message)}}});
test('schedule judgement masks forgotten text and voice transcripts before sending',async t=>{
 const f=fixture(t),{roleId:id,dataDir:dir,getState,mutate}=f,secret='我喜欢蓝莓燕麦饼';
 f.user(secret);
 mutate(s=>S.message(s,s.roles[0],'user','语音','voice',{meta:{transcript:secret}}));f.user('说好了明天十点一起看书');
 mutate(s=>MS.mergeMarker(dir,s,id,{content:secret,active:true,version:1}));
 const masked=M.maskedView(getState(),id,secret,dir,'user');
 t.mock.method(Models,'hasReadyChatModel',()=>true);
 let seen;
 D.hooks.afterDeliver({...f,kind:'chat',text:'说好明天上午十点一起看书。',modelApi:fake({},o=>{seen=JSON.stringify(o.messages).includes(secret);})});
 await wait(5500);await D.close(getState);
 assert.notEqual(masked,secret);
 assert.equal(seen,false);
});
test('disabled schedule discards stale task and mood changes',async t=>{
 const f=fixture(t),{roleId:id,mutate,getState}=f;
 const row=mutate(s=>Data.addRecord(s,id,{content:'去上课'},'userEvents')).value;
 const res={userEventDoneIds:[row.id],moodUpdate:'旧判断',promises:[{type:'tell',content:'旧日程',dueAt:Date.now()+7200000}]};
 await D.applyScheduleChange({...f,fromChat:true,reason:'测试修改',modelApi:fake(res,()=>mutate(s=>{
   D.saveUserEvent(s,id,{id:row.id,content:'去看书'});
   D.saveSettings(s,id,{enabled:false});
 }))});
 const x=getState().engine.data.schedule;
 assert.equal(x.userEvents[id][0].content,'去看书');
 assert.equal(x.userEvents[id][0].status,'pending');
 assert.notEqual(x.days[id].mood,'旧判断');
 assert.equal(x.promises[id]?.length||0,0);
});
test('regenerating the day reuses only matching active model events',async t=>{
 const f=fixture(t),{roleId:id,mutate,getState}=f;
 mutate(s=>{D.saveSettings(s,id,{longEventProbability:1});D.saveProfile(s,id,Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,'已填写'])));});
 const today=D.view(getState(),id).today,slots=Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'整理书本'}));
 const reply={slots,longEvents:[{startDate:today,endDate:today,content:'筹备读书会'}]};
 for(let i=0;i<2;i++)await D.generateForRole(getState(),{...f,force:true,modelApi:fake(reply)});
 const first=getState().engine.data.schedule.events[id];
 assert.equal(first.length,1);
 const day=require('../lib/engine/time.cjs').addDays(today,1);
 mutate(s=>D.saveEvent(s,id,reply.longEvents[0]));
 reply.longEvents[0]={startDate:day,endDate:day,content:'筹备读书会'};
 await D.generateForRole(getState(),{...f,force:true,modelApi:fake(reply)});
 const events=getState().engine.data.schedule.events[id];
 assert.equal(events.length,3);
 assert.equal(events[0].id,first[0].id);
 assert.equal(events[1].source,'manual');
 assert.equal(events[2].startDate,day);
});
const occupation={section:'basic',field:'职业',op:'set',value:'海洋研究员'};
test('profile extraction rejects explicit invalid citations even when other messages exist',async t=>{
 const f=fixture(t);
 f.user('你好呀');
 const edit={...occupation,sourceMessageIds:['not-in-batch']};
 await M.extractForRole({...f,manual:true,modelApi:fake({memories:[],profileUpdates:[edit]})});
 assert.equal(MS.getProfile(f.dataDir,f.getState(),f.roleId).basic.职业,undefined);
});
test('removing an old occupation cannot clear the current automatic value',async t=>{
 const f=fixture(t);
 const old=f.user('我的职业是海洋研究员');
 f.mutate(s=>MS.applyProfileUpdates(f.dataDir,s,f.roleId,[{...occupation,messageIds:[old.id]}]));
 const msg=f.user('我不是花艺师');
 const edit={...occupation,op:'remove',value:'花艺师',sourceMessageIds:[msg.id]};
 await M.extractForRole({...f,manual:true,modelApi:fake({memories:[],profileUpdates:[edit]})});
 assert.equal(MS.getProfile(f.dataDir,f.getState(),f.roleId).basic.职业,'海洋研究员');
});
test('queued indexing sends only unchanged active cards',async t=>{
 const f=fixture(t),{roleId:id,dataDir:dir,mutate,getState}=f;
 const secret='我喜欢蓝莓燕麦饼';
 const card=mutate(s=>{s.settings.ai.assign.embedding='stub';return MS.upsertCard(dir,s,id,{content:secret,importance:0.8})}).value;
 let payloads=[];
 const archived=mutate(s=>MS.upsertCard(dir,s,id,{content:'我喜欢橘子'})).value;
 const valid=mutate(s=>MS.upsertCard(dir,s,id,{content:'我喜欢桃子'})).value;
 const pool=require('../lib/engine/background-pool.cjs').create();
 const cited=f.user('我喜欢柿子');
 mutate(s=>MS.upsertCard(dir,s,id,{content:'用户喜欢柿子',origin:'auto',sourceMessageIds:[cited.id]}));
 const gate=Promise.withResolvers();pool.run(()=>gate.promise,{roleId:id});
 const rebuild=M.rebuildVectors({...f,runBackground:(job,opts)=>pool.run(signal=>job({mutate,signal}),opts),modelApi:{embed:async(s,rows)=>{payloads.push(rows);return rows.map(()=>[1,0]);}}});
 assert.equal(pool.queued,1);
 mutate(s=>{s.messages=s.messages.filter(m=>m.id!==cited.id);MS.upsertCard(dir,s,id,{...card,content:'我喜欢牛奶',summary:'我喜欢牛奶'});MS.setCardStatus(dir,s,id,archived.id,{status:'archived'});});
 gate.resolve();await rebuild;await pool.close();
 assert.deepEqual(payloads,[[valid.content]]);
});
for(const scenario of ['unbind','disable-worldbook','edit-entry','retry-unbind','remove-fallback','remove-source','change-url','change-version','change-model','tool-retry','tool-unbind','stable']){
test('chat rechecks context and provider before fallback: '+scenario,async t=>{
 const f=fixture(t),{roleId:id,getState,mutate}=f;
 const marker='银杏林中有一间蓝色工作室';
 const bookId=mutate(s=>{
  for(const mod of ['waiting','memory'])s.settings.modules[mod]={...R.values(s,mod),enabled:false};
  R.apply(s,'actions',{allowMoments:false});
  const models=['primary','backup'].map(key=>({id:key,model:key,sourceId:key,kind:'chat',capabilities:['text','tool_use'],timeoutSeconds:3,maxContextTokens:64000,extraBody:{}}));
  const sources=models.map(x=>({id:x.id,name:'测试'+x.id,key:'TEST_ONLY',baseUrl:'https://'+x.id+'.invalid/v1',builtin:false}));
  Models.save(s,{sources:[...Models.sanitize(s.settings.ai).sources,...sources],models,assign:{chat:'primary',chatFallbacks:['backup']}});
  S.apply(s,'worldbook.save',{name:'山林',scope:'roles',roleIds:[id]});
  const book=s.worldbooks.at(-1);S.apply(s,'worldbook.entry.save',{bookId:book.id,title:'工作室',content:marker,constant:true,position:'before_char'});
  return book.id;
 }).value;
 const requests=[];
 t.mock.method(transport,'send',async(c,body)=>{
  requests.push({model:c.model,contains:JSON.stringify(body).includes(marker)});
  if(scenario.startsWith('tool-')){
    if([1,3].includes(requests.length))return {choices:[{message:{role:'assistant',content:null,
      tool_calls:[tool('send_transfer',{amountYuan:1,note:'午饭'})]}}]};
    assert.ok(body.messages.some(m=>m.role==='tool'));
    if(requests.length===4)return {choices:[{message:{role:'assistant',content:'给你转好了。'}}]};
    if(scenario==='tool-retry')mutate(s=>Models.saveAssignments(s,{chatFallbacks:[]}));
    else mutate(s=>S.apply(s,'worldbook.bind',{id:bookId,scope:'roles',roleIds:[]}));
  }
  if(requests.length===1){
    if(scenario==='disable-worldbook')mutate(s=>{s.settings.worldbook={...s.settings.worldbook,enabled:false};});
    if(scenario==='edit-entry')mutate(s=>{s.worldbooks.at(-1).entries[0].content='新工作室';});
    if(scenario==='retry-unbind'){
      mutate(s=>S.apply(s,'worldbook.bind',{id:bookId,scope:'roles',roleIds:[]}));
      throw Object.assign(Error('synthetic network interruption'),{code:'PROVIDER_NETWORK'});
    }
    if(scenario==='change-url')mutate(s=>{s.settings.ai.sources.find(x=>x.id==='backup').baseUrl='https://changed.invalid';});
    if(scenario==='change-version')mutate(s=>{s.settings.ai.sources.find(x=>x.id==='backup').keyRevision='rotated';});
    if(scenario==='change-model')mutate(s=>{s.settings.ai.models.find(x=>x.id==='backup').model='changed';});
    if(scenario==='unbind')mutate(s=>S.apply(s,'worldbook.bind',{id:bookId,scope:'roles',roleIds:[]}));
    if(scenario==='remove-fallback')mutate(s=>Models.saveAssignments(s,{chatFallbacks:[]}));
    if(scenario==='remove-source')mutate(s=>Models.removeSource(s,'backup',{expectedKeyRevisions:{backup:Models.sanitize(s.settings.ai).sources.find(x=>x.id==='backup').keyRevision}}));
  }
  if(c.model==='primary'&&scenario!=='retry-unbind')throw Object.assign(Error('synthetic provider rejection'),{code:'PROVIDER_RESPONSE',status:502});
  return {choices:[{message:{role:'assistant',content:'今天阳光很好。'}}]};
 });
 const rt=RT.create({...f,mutate:fn=>mutate(s=>{s.engine.usageProcessed??=[];s.engine.usage??=[];return fn(s)})});rt.deferTick(60000);
 try{
   const m=mutate(s=>S.message(s,s.roles[0],'user','上午好呀','text',{status:'pending'})).value;rt.enqueue(id,m.id);
   const limit=Date.now()+9000;while(rt.isBusy(id)&&Date.now()<limit)await wait(20);
   const last=getState().messages.at(-1);
   assert.deepEqual(requests[0],{model:'primary',contains:true});
   if(scenario.startsWith('tool-')){
     assert.deepEqual(requests.map(r=>r.model),['primary','primary']);
     const state=getState(),target=state.messages.find(row=>row.id===m.id);
     assert.equal(target.error,scenario==='tool-retry'?'模型设置已变更，请重新发送':'世界书已变更，请重新发送');
     assert.equal(state.wallet.transactions.length,1);
     mutate(s=>{s.messages.find(row=>row.id===m.id).status='pending';});
     rt.enqueue(id,m.id);
     const deadline=Date.now()+5000;
     while(rt.isBusy(id)&&Date.now()<deadline)await wait(20);
     assert.equal(requests.length,4);
     assert.equal(getState().wallet.transactions.length,1);
     assert.equal(getState().messages.at(-1).content,'给你转好了。');
   }else if(scenario.startsWith('remove')||scenario.startsWith('change')){
     assert.deepEqual(requests.map(r=>r.model),['primary']);
     assert.equal(last.status,'error');
     assert.equal(last.error,'模型设置已变更，请重新发送');
   }else{
     assert.deepEqual(requests.at(-1),{model:scenario==='retry-unbind'?'primary':'backup',contains:scenario==='stable'});
     assert.equal(last.status,'sent');
   }
 }finally{await rt.close();}
});
}
const cfg={id:'chat',model:'fixture',kind:'chat',sourceId:'chat',maxContextTokens:128000,capabilities:['text','tool_use']};
const tool=(name,obj)=>({id:'test-'+name,type:'function',function:{name,arguments:JSON.stringify(obj)}});
const audio='data:audio/wav;base64,'+fs.readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');
function setup(f){
 const {roleId:id,mutate}=f;
 mutate(s=>{
  const ai=s.settings.ai;
  ai.sources=['chat','tts'].map(kind=>({id:kind,kind,name:'isolated-'+kind,baseUrl:'https://offline.invalid/v1',key:'TEST_ONLY',builtin:false}));
  ai.models=[cfg,{id:'tts',sourceId:'tts',kind:'tts',model:'fixture',capabilities:[],voice:'test'}];
  Object.assign(ai.assign,{chat:'chat',tts:'tts'});
  s.roles[0].voiceMode='only_tool';s.settings.modules.voice={enabled:true};
  R.apply(s,'memory',{enabled:false});R.apply(s,'actions',{allowReminders:false,allowMoments:false});
  R.apply(s,'segments',{intervalMode:'random',minSeconds:.01,maxSeconds:.01});
  S.message(s,s.roles[0],'user','周末好呀');
  D.addPromise(s,id,{type:'tell',content:'把阅读结果告诉我',dueAt:Date.now()-1000},Date.now()-5000);
 });
}
async function exercise(f,answer,opts={}){
 const {roleId:id,getState}=f;setup(f);
 let capture=undefined,seen=[],n=0;
 const mutate=fn=>{const out=f.mutate(fn),s=out.state;
 if(!capture&&s.engine.jobs[0].status==='running'&&s.messages.some(m=>m.sender==='assistant'))capture=structuredClone(s);
 return out;};
 const modelApi={resolve:()=>cfg,call:async(s,r)=>{
  if(r.usagePurpose==='schedule'){
    seen.push('schedule');
    return {message:{content:JSON.stringify({promises:[{type:'tell',content:'提醒看树',date:new Date(Date.now()+86400000).toISOString().slice(0,10),dueHm:'10:00'}]})}};
  }
  await r.prepareMessages?.(cfg,r.messages);r.beforeRequest?.();seen.push(r.tools?.map(x=>x.function.name));
  return {model:cfg,modelId:'chat',message:{role:'assistant',...(n++?{content:''}:answer)}};
 }};
 const runtime=RT.create({...f,mutate,modelApi,...opts});
 try{
 R.get('scheduler').jobs[0].run({getState,mutate,isBusy:runtime.isBusy,initiate:runtime.initiate,now:Date.now(),onlineSince:Date.now()-3000});
 const limit=Date.now()+5000;
 while(runtime.isBusy(id)&&Date.now()<limit)await wait(10);
 if(opts.observe)await wait(5800);
 const final=getState();
 return {capture,final,seen};
 }finally{await runtime.close();}
}
test('delivered tool voice fulfills a promise on restart and restore',async t=>{
 t.mock.method(P,'speak',async()=>audio);
 const f=fixture(t);
 const {capture,final}=await exercise(f,{content:null,tool_calls:[tool('send_voice',{text:'我读完了，主要讲的是大海。',emotion:'calm'})]});
 assert.ok(capture);
 const run=Object.values(capture.engine.data.execution.runs)[0];
 assert.equal(run.deliveryCursor,1);
 assert.equal(run.delivered,0);
 for(const change of [r=>{r.deliveryCursor=0;},r=>{r.deliveryItems[0].suppressed=true;},
    r=>{r.deliveryItems[0].message.type='image';},r=>{r.deliveryItems[0].source='photo-wait';},
    r=>{r.deliveryItems[0].source='photo-error';},r=>{r.deliveryItems[0].deliveryStatus='rejected';}]){
   const negative=structuredClone(capture);change(Object.values(negative.engine.data.execution.runs)[0]);
   J.recover(negative);
   assert.equal(negative.engine.jobs[0].status,'failed');
 }
 const copy=structuredClone(capture);J.recover(copy);
 const backup={format:'pipi-phone',version:1,state:S.backupState(capture)};
 const restored=S.validateBackup(JSON.parse(JSON.stringify(backup)),final,{restore:true});
 for(const state of [final,copy,restored]){
   assert.equal(state.engine.jobs[0].status,'completed');
   assert.equal(state.engine.data.schedule.promises[f.roleId][0].status,'done');
 }
});
test('automatic reminder cannot schedule another timed tell from its own reply',async t=>{
 const f=fixture(t);
 const {final,seen}=await exercise(f,{content:'说好明天上午十点一起看书。'},{observe:true});
 assert.equal(seen[0].includes('future_task'),false);
 assert.ok(seen.includes('schedule'));
 assert.equal(final.engine.jobs[0].status,'completed');
 assert.equal(final.engine.jobs.length,1);
});

for(const phase of ['request','commit'])for(const key of ['historyRevisions','forgetRevisions']){
 test('stale schedule blocked at '+phase+' after '+key,async t=>{
   const f=fixture(t);
   const judge=D.applyScheduleChange({...f,fromChat:true,reason:'旧内容',modelApi:{async call(s,opts){
     if(phase==='commit')opts.beforeRequest();
     f.mutate(st=>{
       const revisions=st.engine.data.memory[key]??={};
       revisions[f.roleId]=(revisions[f.roleId]||0)+1;
     });
     if(phase==='request')opts.beforeRequest();
     return {message:{content:JSON.stringify({moodUpdate:'旧判断',promises:[{type:'tell',content:'旧约定'}]})}};
   }}});
   if(phase==='request')await assert.rejects(judge,{code:key==='historyRevisions'?'CHAT_HISTORY_CHANGED':'MEMORY_CHANGED'});
   else await judge;
   const d=f.getState().engine.data.schedule;
   assert.notEqual(d.days[f.roleId].mood,'旧判断');
   assert.equal(d.promises[f.roleId]?.length||0,0);
 });
}
test('unchanged visible tasks can still complete while edited and hidden tasks stay pending',async t=>{
 const f=fixture(t),id=f.roleId;
 const rows=f.mutate(s=>Array.from({length:21},(_,i)=>D.addUserEvent(s,id,{content:'计划'+i}))).value;
 const reply={userEventDoneIds:rows.slice(0,4).map(r=>r.id),userEventUpdates:[{id:rows[2].id,status:'cancelled',note:'取消'}]};
 await D.applyScheduleChange({...f,reason:'调整',modelApi:fake(reply,()=>f.mutate(s=>{
   for(const row of rows.slice(1,3))D.saveUserEvent(s,id,{id:row.id,content:'已修改'});
 }))});
 const events=f.getState().engine.data.schedule.userEvents[id];
 assert.deepEqual(events.slice(0,4).map(e=>e.status),['pending','pending','pending','done']);
});
test('replacing the plan makes all adjustments obsolete',async t=>{
 const f=fixture(t);
 await D.applyScheduleChange({...f,reason:'旧判断',modelApi:fake({moodUpdate:'过时',userEvents:[{content:'旧事项'}]},()=>f.mutate(s=>{
   D.saveForRole(s,f.roleId,{slots:[{start:'00:00',end:'23:59',activity:'游泳',phone:'free'}],mood:'平静'});
 }))});
 const d=f.getState().engine.data.schedule;
 assert.equal(d.days[f.roleId].mood,'平静');
 assert.equal(d.userEvents[f.roleId]?.length||0,0);
});
test('precise tells require a declared date and time, arbitrary timestamps cannot schedule a job',async t=>{
 const f=fixture(t),dueAt=Date.now()+7200000;
 await D.applyScheduleChange({...f,reason:'聊天',fromChat:true,modelApi:fake({
   promises:[{type:'tell',content:'见面时间',dueAt}],userEvents:[{content:'吃饭',dueAt}]
 })});
 const s=f.getState();
 assert.equal(s.engine.jobs.length,0);
 assert.equal(s.engine.data.schedule.userEvents[f.roleId][0].followUpAt,null);
});
test('legacy profile updates need matching evidence, explicit wrong citations never fall back',async t=>{
 const f=fixture(t),msg=f.user('我的职业是海洋研究员');
 const profileUpdates=[occupation,{...occupation,field:'爱好',value:'钓鱼'},
   ...[[],[msg.id,'fake'],null,'bad'].map((sourceMessageIds,i)=>({...occupation,field:'无效'+i,sourceMessageIds}))];
 await M.extractForRole({...f,manual:true,modelApi:fake({memories:[],profileUpdates})});
 const p=MS.getProfile(f.dataDir,f.getState(),f.roleId);
 assert.deepEqual(p.basic,{职业:occupation.value});
 assert.deepEqual(p.sources[0].messageIds,[msg.id]);
});
for(const scenario of ['valid','stale','missing','manual'])test('automatic profile removal checks ownership, evidence and version: '+scenario,async t=>{
 const f=fixture(t),id=f.roleId,dir=f.dataDir;
 const old=f.user('我的职业是海洋研究员');
 const save=s=>MS.applyProfileUpdates(dir,s,id,[{...occupation,messageIds:[old.id]}]);
 if(scenario==='manual')f.mutate(s=>MS.saveProfile(dir,s,id,{basic:{职业:occupation.value}},Date.now(),true));
 else f.mutate(save);
 const row=f.user('我已经不是海洋研究员了');
 const edit={...occupation,op:'remove',sourceMessageIds:[scenario==='missing'?'absent':row.id]};
 await M.extractForRole({...f,manual:true,modelApi:fake({memories:[],profileUpdates:[edit]},()=>{
   if(scenario==='stale')f.mutate(save);
 })});
 assert.equal(MS.getProfile(dir,f.getState(),id).basic.职业,scenario==='valid'?undefined:occupation.value);
});
