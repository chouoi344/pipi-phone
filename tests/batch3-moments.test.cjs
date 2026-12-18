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
