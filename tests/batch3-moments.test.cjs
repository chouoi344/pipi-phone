// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Life=require('../lib/engine/modules/life-moments.cjs'),T=require('../lib/engine/time.cjs');
const minute=60000,midnight=Date.parse('2026-12-12T00:00:00+08:00');

function fixture(t,{dailyMax=1,image='none'}={}){
 t.mock.timers.enable({apis:['Date'],now:midnight-30*minute});
 const s=S.initial();R.ensure(s);s.settings.timezone='Asia/Shanghai';
 S.apply(s,'role.save',{name:'测试好友',momentsAutoEnabled:true});
 const roleId=s.roles[0].id,ai=s.settings.ai;
 Life.saveRoleSettings(s,roleId,{enabled:true,dailyMax,useChat:false,useMemory:false});
 ai.sources.push({id:'local',name:'本地替身',baseUrl:'https://isolated.invalid',key:'fixture'});
 ai.models.push({id:'chat',kind:'chat',sourceId:'local',model:'chat',capabilities:['text']});
 ai.assign.chat='chat';
 if(image!=='none'){
  ai.assign.image='camera';
  ai.models.push({id:'camera',kind:'image',sourceId:image==='missing-source'?'missing':'local',model:'camera',enabled:image!=='disabled'});
 }
 const prompts=[],photos=[];
 const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,clock:Date.now,signal:new AbortController().signal,
  generateRolePhoto:async()=>{photos.push('image');throw Object.assign(Error('未配置图片服务'),{code:'PROVIDER_UNCONFIGURED'});},
  modelApi:{call:async()=>assert.fail('没有日程时不能请求模型')}
 };
 function opportunity(activity,decision={skip:false,text:'今天看到了彩虹。'}){
  const now=Date.now(),day=T.dayKey(now,s.settings.timezone);
  const scheduleSnapshot=()=>({day,version:'v',phone:'free',currentSlot:{startAt:now,endAt:now+10*minute,activity}});
  return {...ctx,now,scheduleSnapshot,modelApi:{call:async(_s,req)=>{
   req.beforeRequest?.();
   const prompt=req.messages[0].content;
   prompts.push(prompt);
   const response=prompt.includes('是否回复用户')?{skip:false,text:'是啊，一起去吧。'}:decision;
   const message={content:JSON.stringify(response)};
   req.validateResponse(message);
   return {message};
  }}};
 }
 const run=(activity,decision)=>Life.runNow(opportunity(activity,decision));
 return {s,roleId,ctx,prompts,photos,run,opportunity};
}

for(const image of ['none','disabled','missing-source','ready'])test('自动发圈缺图仍发文字并在同轮回评，重复检查不重试 '+image,async t=>{
 const {s,roleId,prompts,photos,run}=fixture(t,{image});
 const post={id:'last',authorId:roleId,createdAt:Date.now()-86400000,visibility:'all',content:'出发啦',likes:[],mentions:[],
  comments:[{id:'comment',authorId:'me',content:'要去郊游吗？'}]};
 s.moments.push(post);
 assert.equal(Life.canAttachPhoto(s,roleId),true);
 const decision={skip:false,text:'今天看到了彩虹。',imagePrompt:image==='disabled'?null:'雨后的天空'};
 assert.equal((await run('散步',decision)).status,'published');
 assert.equal(post.comments.length,2);assert.equal(post.comments[1].replyTo,'comment');
 await run('散步',decision);
 assert.equal(prompts[0].includes('imagePrompt'),image==='ready');
 assert.equal(photos.length,image==='ready'?1:0);
 assert.equal(prompts.length,2);
 assert.equal(s.moments.length,2);assert.equal(s.moments[1].content,decision.text);assert.deepEqual(s.moments[1].images,[]);
 assert.equal(post.comments.length,2);
 assert.equal(Life.view(s,roleId).records[0].status,'published');
});

test('同一活动跳过只决策一次，换活动仍能发，到顶停止，按本地零点恢复',async t=>{
 const {s,roleId,prompts,run}=fixture(t);
 assert.equal((await run('读书',{skip:true})).status,'skipped');
 assert.equal(Life.view(s,roleId).todayCount,0);
 assert.equal((await run('读书')).status,'skipped');
 assert.equal(prompts.length,1);
 assert.equal((await run('散步')).status,'published');
 assert.equal(Life.view(s,roleId).todayCount,1);
 assert.equal((await run('晚餐')).status,'daily-limit');assert.equal(prompts.length,2);
 t.mock.timers.tick(30*minute);
 assert.equal(Life.view(s,roleId).todayCount,0);
 assert.equal((await run('夜读')).status,'published');assert.equal(prompts.length,3);
});

test('每日决策上限计入单次失败和跳过，挡住后台排队，跨日恢复',async t=>{
 const {s,roleId,prompts,run,opportunity}=fixture(t);
 await assert.rejects(run('读书',{text:'坏结果'}),{code:'PROVIDER_RESPONSE'});
 // The same opportunity is terminal even five minutes later.
 const first=opportunity('读书',{skip:true});
 t.mock.timers.tick(5*minute);
 first.now=Date.now();
 assert.equal((await Life.runNow(first)).status,'failed');assert.equal(prompts.length,1);
  assert.equal((await run('拍照',{skip:true})).status,'skipped');
 assert.equal((await run('散步',{skip:true})).status,'skipped');
 assert.equal((await run('做饭')).status,'decision-limit');
 let queued=0;
 await Life.jobs[0].run({...opportunity('做饭'),runBackground:()=>{queued++;}});
 assert.equal(queued,0);assert.equal(prompts.length,3);assert.equal(Life.view(s,roleId).todayCount,0);
 t.mock.timers.tick(25*minute);
 assert.equal((await run('夜读')).status,'published');assert.equal(prompts.length,4);
});

test('没有当天日程不发圈，也不请求模型',async t=>{
 const {ctx,prompts}=fixture(t);
 assert.equal((await Life.runNow({...ctx,now:Date.now()})).status,'no-opportunity');
 assert.deepEqual(prompts,[]);
});

test('调高发圈条数后，每位好友每天仍只判断 60 次',async t=>{
 const {s,roleId,prompts,run}=fixture(t,{dailyMax:100});
 const day=T.dayKey(Date.now(),s.settings.timezone);
 s.engine.data.lifeMoments.decisions={[roleId]:{day,count:59}};
 assert.equal((await run('阅读',{skip:true})).status,'skipped');
 assert.equal((await run('浇花')).status,'decision-limit');
 assert.equal(prompts.length,1);assert.equal(Life.view(s,roleId).todayCount,0);
});

for(const [phase,exhausted] of [['submitting'],['download'],['poll'],['saved'],['download',true]])test('自动发圈重启仅续取，不重新生成 '+phase+(exhausted?' 连续 503 后清理回执':''),async t=>{
 const fs=require('node:fs'),path=require('node:path');
 const dataDir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'life-receipts-'));
 t.after(()=>{require('../lib/engine/memory-store.cjs').close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});});
 const {s,roleId,opportunity}=fixture(t,{image:'ready'});
 const ctx=opportunity('散步',{skip:false,text:'天空放晴啦。',imagePrompt:'雨后的天空',kind:'scene'});
 const camera=s.settings.ai.models.find(m=>m.id==='camera');
 camera.imageProtocol=phase==='poll'?'async-task':'openai-images';
 const url='https://cdn.invalid/image?signature=HIDDEN-URL';
 const buffer=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC','base64');
 let state=s,snapshot,restored=false;
 const requests=[],saved=()=>state.engine.data.lifeMoments?.records?.[roleId];
 const current=()=>Object.values(saved()||{})[0];
 Object.assign(ctx,{dataDir,getState:()=>state,generateRolePhoto:undefined,mutate:fn=>{
  // Simulated process death prevents a later terminal write from committing.
  if(snapshot&&!restored)throw Error('crash');
  const value=fn(state);
  if(!restored&&current()?.imageReceipt?.phase===phase&&!snapshot){
   snapshot=JSON.stringify(state);
   if(phase==='saved')throw Error('crash');
  }
  return {value,state};
 }});
 t.mock.method(require('../lib/providers.cjs'),'request',async(_c,p,opts)=>{
  const method=opts.method||'POST';requests.push(method+' '+p);
  if(method==='POST'){
   if(phase==='submitting')throw Error('crash');
   return phase==='poll'?{taskId:'private-task'}:{data:[{url}]};
  }
  if(!restored&&phase!=='saved')throw Error('crash');
  if(exhausted)throw Object.assign(Error('unavailable'),{code:'PROVIDER_ERROR',upstreamStatus:503});
  return p?{status:'completed',images:[{url}]}:{contentType:'image/png',buffer};
 });
 await assert.rejects(Life.jobs[0].run(ctx));
 assert.equal(requests.filter(x=>x.startsWith('POST')).length,1);
 assert.ok(snapshot,'先持久化对应阶段');
 assert.doesNotMatch(snapshot,/HIDDEN-URL|private-task/);
 const imported=JSON.parse(snapshot);
 Life.recover(imported,{imported:true});
 const draft=Object.values(imported.engine.data.lifeMoments.records[roleId])[0];
 assert.equal(draft.imageReceipt,undefined);assert.equal(draft.status,'failed');
 // Reload the last persisted state and private receipt through real SQLite startup.
 const create=()=>require('../server.cjs').createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>JSON.parse(snapshot)});
 const first=create();await first.close();
 const restarted=create();
 try{state=JSON.parse(restarted.db.prepare('SELECT json FROM app WHERE id=1').get().json);}
 finally{await restarted.close();}
 state.messages??=[];restored=true;requests.length=0;
 if(phase==='submitting')assert.equal(current().status,'failed');
 if(exhausted){
  const spool=path.join(dataDir,'.image-receipts');
  assert.equal(fs.readdirSync(spool).length,1);
  await assert.rejects(Life.jobs[0].run(ctx),{upstreamStatus:503});
  assert.equal(current().status,'failed');assert.equal(current().imageReceipt,undefined);
  assert.deepEqual(fs.readdirSync(spool),[]);
  await Life.jobs[0].run(ctx);
  assert.deepEqual(requests,['GET ','GET ']);assert.equal(state.moments.length,0);
  return;
 }
 await Life.jobs[0].run(ctx);
 await Life.jobs[0].run(ctx);
 assert.deepEqual(requests,phase==='poll'?['GET /tasks/private-task','GET ']:phase==='download'?['GET ']:[]);
 if(phase==='submitting'){
  assert.equal(current().status,'failed');assert.match(current().error,/结果未知/);assert.equal(state.moments.length,0);
 }else{
  assert.equal(current().status,'published');assert.equal(state.moments.length,1);
  assert.equal(state.moments[0].images.length,1);assert.equal(current().imageReceipt,undefined);
  assert.equal(state.engine.data.selfie.photos[roleId].length,1);
 }
});
