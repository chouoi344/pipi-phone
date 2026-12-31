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

for(const image of ['none','disabled','missing-source','ready'])test('自动发圈无可用生图模型时只发文字并在同轮回评，已配好模型但生图失败时如实报错不静默发纯文字 '+image,async t=>{
 const {s,roleId,prompts,photos,run}=fixture(t,{image});
 const post={id:'last',authorId:roleId,createdAt:Date.now()-86400000,visibility:'all',content:'出发啦',likes:[],mentions:[],
  comments:[{id:'comment',authorId:'me',content:'要去郊游吗？'}]};
 s.moments.push(post);
 assert.equal(Life.canAttachPhoto(s,roleId),true);
 const decision={skip:false,text:'今天看到了彩虹。',imagePrompt:image==='disabled'?null:'雨后的天空'};
 if(image==='ready'){
  await assert.rejects(run('散步',decision),{code:'PROVIDER_UNCONFIGURED'});
  assert.equal((await run('散步',decision)).status,'failed');
  assert.equal(prompts[0].includes('imagePrompt'),true);
  assert.equal(photos.length,1);
  assert.equal(s.moments.length,1);
  assert.equal(Life.view(s,roleId).records[0].status,'failed');
 }else{
  assert.equal((await run('散步',decision)).status,'published');
  assert.equal(post.comments.length,2);assert.equal(post.comments[1].replyTo,'comment');
  await run('散步',decision);
  assert.equal(prompts[0].includes('imagePrompt'),false);
  assert.equal(photos.length,0);
  assert.equal(prompts.length,2);
  assert.equal(s.moments.length,2);assert.equal(s.moments[1].content,decision.text);assert.deepEqual(s.moments[1].images,[]);
  assert.equal(post.comments.length,2);
  assert.equal(Life.view(s,roleId).records[0].status,'published');
 }
});

const photoUrl='/api/media/'+'a'.repeat(64)+'.png';
for(const mode of ['正常','提示词含普通原话','提示词含敏感信息','正文含敏感信息'])test('主动发圈和配图可以提及日常，不暗中重写正文，敏感内容在对应阶段停止 '+mode,async t=>{
 const f=fixture(t,{image:'ready'}),{s,roleId}=f;
 const post='早安，今天去公园跑了一圈。',phrase='白色公园西门见',sensitive='手机号 139 0000 0000';
 S.message(s,s.roles[0],'user',post);S.message(s,s.roles[0],'user',phrase);
 s.settings.ai.models.find(m=>m.id==='chat').capabilities.push('image');
 s.settings.ai.assign.caption='chat';
 const body=mode==='正文含敏感信息'?sensitive:post;
 const imagePrompt=mode==='提示词含敏感信息'?sensitive:mode==='提示词含普通原话'?post:'树影落在跑道上。';
 const ctx=f.opportunity('公园散步',{skip:false,text:body,imagePrompt});
 const ask=ctx.modelApi.call,events=[];
 ctx.modelApi.call=async(state,req)=>{
  events.push(req.purpose);
  return ask(state,req);
 };
 ctx.generateRolePhoto=async()=>{
  events.push('image');
  return [{image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII='}];
 };
 const allowed=!mode.includes('敏感信息');
 if(!allowed){
  await assert.rejects(Life.runNow(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  assert.deepEqual(events,['chat']);
 }else{
  assert.equal((await Life.runNow(ctx)).status,'published');
  assert.deepEqual(events,['chat','image']);
 }
 assert.equal(s.moments.length,Number(allowed));
 if(allowed)assert.equal(s.moments[0].content,body);
 else assert.equal(s.engine.data.selfie?.photos?.[roleId]?.length||0,0);
 assert.ok(!JSON.stringify(s.engine.data.lifeMoments).includes(sensitive));
});
test('主动朋友圈选择穿搭类型时，用角色主脸和两张侧面图生成全身照，只请求一次',async t=>{
 const f=fixture(t,{image:'ready'}),calls=[];
 const refs=['b','c','d'].map(key=>'/api/media/'+key.repeat(64)+'.png');
 f.s.roles[0].faceReferences=refs;
 const ctx=f.opportunity('窗边休息',{skip:false,text:'早晨的咖啡。',kind:'outfit',imagePrompt:'我端着咖啡靠在窗边，正面全身照。'});
 delete ctx.generateRolePhoto;
 t.mock.method(require('../lib/providers.cjs'),'generateImage',async(_state,prompt,options)=>{
  options.beforeRequest?.();
  calls.push({prompt,refs:options.references});
  return photoUrl;
 });
 assert.equal((await Life.runNow(ctx)).status,'published');
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].refs,refs);
 assert.match(calls[0].prompt,/严格保持参考图1对应人物的长相/);
 assert.match(calls[0].prompt,/参考图2、3只补.*不能把几张脸合成一个新长相/);
 assert.deepEqual(f.s.moments.at(-1).images,[photoUrl]);
});

function withPhoto(f,activity='散步'){
 const ctx=f.opportunity(activity,{skip:false,text:'雨停了。',imagePrompt:'雨后的树影'});
 ctx.generateRolePhoto=async()=>{f.photos.push('image');return [{image:photoUrl}];};
 return ctx;
}
for(const source of ['自动','邀请'])test(source+'发圈的同图在聊天中改文案或换媒体编号不能重发',async t=>{
 const f=fixture(t,{dailyMax:2,image:'ready'}),{s,roleId}=f,ctx=withPhoto(f);
 if(source==='自动')await Life.runNow(ctx);
 else{
  t.mock.method(require('../lib/engine/modules/selfie.cjs'),'generateRolePhoto',ctx.generateRolePhoto);
  await Life.publishManualMoment({...ctx,complete(){}});
 }
 const media=s.engine.data.actions.roleMedia;
 assert.equal(media.length,1);
 media.push({...media[0],id:'alias'});
 for(const [id,text] of [[media[0].id,'雨停了。'],['alias','天晴了。']]){
  await require('../lib/engine/actions.cjs').execute('post_moment',{text,images:[id]},ctx);
 }
 assert.deepEqual(s.moments.map(m=>m.images),[[photoUrl]]);
 assert.equal(f.photos.length,1);
});

test('自动分享后邀请和非聊天的后台动作不会重复刚发布的同一篇纯文字',async t=>{
 const f=fixture(t,{dailyMax:2}),ctx=f.opportunity('散步');
 await Life.runNow(ctx);
 const post=f.s.moments[0];
 await Life.publishManualMoment({...ctx,complete(){}});
 await require('../lib/engine/actions.cjs').execute('post_moment',{text:post.content},ctx);
 assert.deepEqual(f.s.moments,[post]);
});

test('自动分享后只调整午餐时间，截短或切分散步都不再询问模型，午餐仍可发',async t=>{
 const f=fixture(t,{dailyMax:2}),{s,roleId,prompts}=f,Schedule=R.get('schedule');
 const noon=midnight+12*60*minute;
 t.mock.timers.setTime(noon);
 const walk={start:'11:50',end:'13:00',startAt:noon-10*minute,endAt:noon+60*minute,activity:'公园散步',scene:'公园',phone:'free',restType:'none'};
 s.engine.data.schedule.days={[roleId]:{day:'2026-12-12',timelineVersion:2,boundary:'07:00',mood:'平静',slots:[walk]}};
 const tick=async(text,options={})=>{
  const ctx=f.opportunity('',{skip:false,text});
  delete ctx.scheduleSnapshot;
  await Life.jobs[0].run({...ctx,...options});
 };
 await tick('树叶好绿。');
 t.mock.timers.tick(minute);
 await Schedule.applyScheduleChange({...f.ctx,now:Date.now,reason:'调整午餐',modelApi:{call:async()=>({message:JSON.stringify({
  scheduleChanges:[{start:'12:30',end:'13:00',activity:'买午餐',scene:'餐厅',phone:'free'}]
 })})}});
 const current=()=>Schedule.currentState(s,roleId,Date.now()).currentSlot;
 assert.equal(current().endAt,noon+30*minute);
 await tick('还在散步。',{runBackground:()=>assert.fail('不应重复排队')});
 await tick('还在散步。');
 const slots=s.engine.data.schedule.days[roleId].slots;
 slots.splice(0,1,{...slots[0],endAt:Date.now()},{...slots[0],startAt:Date.now()});
 Life.recover(s);
 await tick('散步真好。');
 assert.equal(prompts.length,1);
 t.mock.timers.tick(29*minute);
 assert.equal(current().activity,'买午餐');
 await tick('午餐吃面。');
 assert.deepEqual(s.moments.map(m=>m.content),['树叶好绿。','午餐吃面。']);
});

for(const image of ['none','ready'])test('换活动后自动发圈重复内容不占第二条额度 '+image,async t=>{
 const f=fixture(t,{dailyMax:2,image});
 for(const activity of ['散步','购物']){
  await Life.runNow(image==='ready'?withPhoto(f,activity):f.opportunity(activity));
  t.mock.timers.tick(minute);
 }
 assert.equal(f.prompts.length,2);
 assert.equal(f.s.moments.length,1);
 if(image==='ready'){
  assert.equal(f.s.engine.data.selfie.photos[f.roleId].length,1);
  assert.equal(f.s.engine.data.actions.roleMedia.length,1);
 }
 await f.run('午餐',{skip:false,text:'新店真好吃。'});
 assert.equal(f.s.moments.length,2);
 assert.equal((await f.run('午休')).status,'daily-limit');
});

for(const [mode,first,second] of [
 ['换图','a','b'],['文字改带图','','b'],['带图改文字','a',''],['空格标点','',''],['跨午夜','','']
])test('自动分享按角色在滚动时间内查正文，不多画图、不多占额度 '+mode,async t=>{
 const f=fixture(t,{dailyMax:2,image:'ready'});
 for(const [i,picture] of [first,second].entries()){
  if(i)t.mock.timers.tick((mode==='跨午夜'?32:2)*minute);
  const ctx=f.opportunity(i?'去买花':'散步',{skip:false,text:i&&mode==='空格标点'?' 雨 停了！':'雨停了。',...(picture&&{imagePrompt:'公园'})});
  ctx.generateRolePhoto=async()=>{f.photos.push(picture);return [{image:'/api/media/'+picture.repeat(64)+'.png'}];};
  const result=await Life.runNow(ctx);
  assert.equal(result.status,i?'skipped':'published');
 }
 assert.equal(f.s.moments.length,1);
 assert.deepEqual(f.photos,first?[first]:[]);
 assert.equal(f.prompts.length,2);
 assert.equal((await f.run('回家',{skip:false,text:'花瓶有点小了。'})).status,'published');
 assert.equal(f.s.moments.length,2);
});
test('角色在原有决策里参考自己最近的动态，选择不发时不画图也不占发布名额',async t=>{
 const f=fixture(t,{dailyMax:1,image:'ready'}),{s,roleId}=f;
 const previous=Array.from({length:8},(_,i)=>({id:'old'+i,authorId:roleId,content:'散步路过第'+i+'家花店',createdAt:Date.now()-86400000+i}));
 s.moments.push(...previous,{...previous[0],id:'other',authorId:'other',content:'另一个人的花店'});
 const ctx=f.opportunity('散步',{skip:true}),model=ctx.modelApi.call;
 ctx.modelApi.call=async(state,req)=>{
  assert.equal(req.purpose,'chat');
  assert.deepEqual(JSON.parse(req.messages[1].content).recentOwn,previous.slice(-6).map(m=>m.content));
  assert.match(req.messages[0].content,/最近.*重复.*skip/);
  return model(state,req);
 };
 assert.equal((await Life.runNow(ctx)).status,'skipped');
 await Life.runNow(ctx);
 assert.equal(f.prompts.length,1);assert.equal(f.photos.length,0);
 t.mock.timers.tick(minute);
 assert.equal((await f.run('回家',{skip:false,text:'把选好的花插进了花瓶。'})).status,'published');
 assert.equal(f.prompts.length,2);
});

test('主动分享只比较完整正文末尾的装饰表情，不合并不同心情、事实、短句或纯表情',t=>{
 const f=fixture(t),at=Date.now();
 for(const [a,b,duplicate] of [
  ['早晨的咖啡刚刚好。','早晨的咖啡刚刚好 ☕',true],
  ['早晨的咖啡刚刚好☕️！','早晨的咖啡刚刚好',true],
  ['终于下班了。','终于下班了 🌟✨',true],
  ['刚从公园跑回来。','刚从公园跑回来 🏃🏽‍♀️',true],
  ['新的一天。','新的一天 👨‍👩‍👧‍👦',true],
  ['今天的心情 😊','今天的心情 😭',false],
  ['今天喝的是☕','今天喝的是🍵',false],
  ['到了','到了🏠',false],['好','好😠',false],['☕','☀️',false],['☕','☕',true],
  ['100','100🎉',false],['我今天排第','我今天排第1️⃣',false],
  ['刚刚抵达','刚刚抵达🇨🇳',false],['天气☀️好极了','天气好极了',false],
  ['今天气温是-3度','今天气温是+3度',false],
  ['今天沿着河边跑了3公里。','今天沿着河边跑了5公里。',false],
  ['我今天真的很想去海边吹吹风。','我今天真的很不想去海边吹吹风。',false],
  ['早晨的咖啡刚刚好。','早上这杯咖啡刚刚好。',false]
 ]){
  f.s.moments=[];
  const post=(text,when)=>Life.publishPost(f.s,f.roleId,text,[],when,'opportunity-'+when);
  post(a,at);
  const result=post(b,at+60000);
  assert.equal(Boolean(result.duplicate),duplicate,a+' → '+b);
  assert.deepEqual(f.s.moments.map(m=>m.content),duplicate?[a]:[a,b]);
 }
});

test('只增加尾部表情的重复动态在拍摄前核对，不浪费生图也不调配文模型，跳过后仍可正常分享',async t=>{
 const f=fixture(t,{image:'ready',dailyMax:2}),{s,roleId}=f;
 const original='早晨的咖啡刚刚好。',duplicate='早晨的咖啡刚刚好 ☕';
 assert.equal((await f.run('早餐',{skip:false,text:original})).status,'published');
 t.mock.timers.tick(minute);
 s.settings.ai.models.push({id:'caption',sourceId:'local',model:'caption',kind:'chat',capabilities:['text','image']});
 s.settings.ai.assign.caption='caption';
 const ctx=f.opportunity('看书',{skip:false,text:duplicate,imagePrompt:'桌上的咖啡杯'});
 let captions=0;
 const model=ctx.modelApi.call;
 ctx.modelApi.call=async(state,req)=>{
  if(req.purpose==='caption'){captions++;return {parsed:{skip:false,text:duplicate}};}
  return model(state,req);
 };
 ctx.generateRolePhoto=async()=>{f.photos.push('coffee');return [{image:'data:image/png;base64,aW1hZ2U=',id:'coffee'}];};
 assert.equal((await Life.runNow(ctx)).status,'skipped');
 await Life.runNow(ctx);
 assert.equal(f.prompts.length,2);assert.equal(f.photos.length,0);assert.equal(captions,0);
 assert.equal(s.engine.data.selfie.photos?.[roleId]?.length||0,0);assert.equal(s.engine.data.actions.roleMedia?.length||0,0);
 assert.deepEqual(s.moments.map(m=>m.content),[original]);
 t.mock.timers.tick(minute);
 assert.equal((await f.run('散步',{skip:false,text:'今天在路边发现了新的咖啡馆。'})).status,'published');
 assert.equal(f.prompts.length,3);
});

test('主动发圈只比较同一个角色的近24小时，保留图片查重和数字含义',t=>{
 const {s,roleId}=fixture(t),now=Date.now();
 const post=(id,text,images,at)=>Life.publishPost(s,id,text,images,at,'occasion');
 post(roleId,'今天 3.14 公里。',[],now);
 assert.equal(post(roleId,'今天314公里！',[],now).duplicate,undefined);
 assert.equal(post(roleId,'今天3.14公里',[],now+86400000-1).duplicate,true);
 assert.equal(post('另一个角色','今天3.14公里',[],now+1).duplicate,undefined);
 assert.equal(post(roleId,'今天3.14公里',[],now+86400000).duplicate,undefined);
 post(roleId,'晚霞真好看。',[],now);
 assert.equal(post('另一个角色','晚霞真好看 ✨',[],now+1).duplicate,undefined);
 assert.equal(post(roleId,'晚霞真好看 ✨',[],now+86400000-1).duplicate,true);
 assert.equal(post(roleId,'晚霞真好看 ✨',[],now+86400000).duplicate,undefined);
 post(roleId,'太阳出来了。',[photoUrl],now);
 assert.equal(post(roleId,'新文案。',[photoUrl],now+86400000).duplicate,true);
});
test('拍照期间另一条动态先发出同文，最终写入时仍查重并清退暂存图',async t=>{
 const f=fixture(t,{dailyMax:3,image:'ready'}),ctx=withPhoto(f);
 ctx.generateRolePhoto=async()=>{
  Life.publishPost(f.s,f.roleId,'雨停了！',[],Date.now());
  return [{image:photoUrl}];
 };
 assert.equal((await Life.runNow(ctx)).status,'skipped');
 assert.equal(f.s.moments.length,1);
 assert.equal(f.s.engine.data.actions.roleMedia?.length||0,0);
 assert.equal(f.s.engine.data.selfie?.photos?.[f.roleId]?.length||0,0);
});

test('同一机会的慢任务晚于另一实例发布，不重复写帖、相册和媒体',async t=>{
 const f=fixture(t,{dailyMax:2,image:'ready'}),{s,roleId}=f,ctx=withPhoto(f);
 let done;
 ctx.executeAction=async(name,args,atomic)=>{
  const A=require('../lib/engine/actions.cjs');
  done=await A.execute(name,args,atomic);
  return A.execute(name,args,atomic);
 };
 const result=await Life.runNow(ctx);
 assert.deepEqual(s.moments.map(m=>m.id),[done.momentId]);
 assert.equal(result.momentId,done.momentId);
 assert.equal(s.engine.data.selfie.photos[roleId].length,1);
 assert.equal(s.engine.data.actions.roleMedia.length,1);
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
 assert.equal((await run('夜读',{skip:false,text:'这一章读完了。'})).status,'published');assert.equal(prompts.length,3);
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
