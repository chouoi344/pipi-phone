'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs'),Life=require('../lib/engine/modules/life-moments.cjs');
const secret='我把蓝色方块藏在橡树下面了';
function fixture(){
 const s=S.initial();S.apply(s,'role.save',{name:'甲'});R.ensure(s);s.settings.timezone='UTC';const roleId=s.roles[0].id;
 Life.saveRoleSettings(s,roleId,{enabled:true});
 const at=Date.UTC(2026,10,20,10),ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,settings:R.values(s,'actions'),now:at,clock:()=>at,signal:new AbortController().signal,
 scheduleSnapshot:()=>({day:'2026-11-20',version:'v',phone:'free',mood:'平静',currentSlot:{activity:'阅读',startAt:at-60000,endAt:at+3600000}})};
 return {s,ctx,roleId};
}
module.exports={fixture};
const greetingPost='早安，今天去公园跑了一圈。';
function draft(ctx,text=greetingPost){
 let calls=0;
 ctx.modelApi={call:async()=>{calls++;return {message:{content:JSON.stringify({skip:false,text})}};}};
 return ()=>calls;
}
test('普通短词、引用、问候和日常约定均按角色原文发布，每个机会只决定一次',async()=>{
 for(const [chat,text] of [['火锅','今天下班去吃了火锅。'],['松果','松果，今天去公园跑了一圈。'],['早安','早安！'],
   ['早安','我还记得你说的早安。'],['早安','早安，这是你刚刚对我说的。'],['早安','早安，你今早给我发的第一句话。'],
   ['早安','早安小乖，今天去公园了。'],['早安','早安，想起你说的早安了。'],['哈哈','哈哈，今天吃得很饱。'],
   ['早安','“早安”，今天去公园跑了一圈。'],['“早安”',greetingPost],['早安呀','早安呀，今天去公园了。'],
   ['白色公园西门','早安，约在白色公园西门见面。'],[secret,'早安，我把蓝色方块藏在橡树下面了。'],['去公园',greetingPost],
   ['Cookie 配方','配方'],['Secret Garden','Garden'],['特别公开的一场演出','特别公开的一场演出'],
   ['这段不用保密，周末一起去看电影','周末一起去看电影'],['带上相机','2026.12.28 10.20 天气晴']]){
  const {s,ctx}=fixture();S.message(s,s.roles[0],'user',chat);
  const history=structuredClone(s.messages),calls=draft(ctx,text);
  assert.equal((await Life.runNow(ctx)).status,'published',text);
  await Life.runNow(ctx);
  assert.deepEqual(s.moments.map(m=>m.content),[text]);assert.equal(calls(),1);
  assert.deepEqual(s.messages,history);
 }
});
for(const useChat of [false,true])for(const useMemory of [false,true]){
 test('主动发圈参考开关只影响给角色的材料，不限制普通原句 '+JSON.stringify({useChat,useMemory}),async()=>{
  const {s,ctx,roleId}=fixture(),role=s.roles[0],store=require('../lib/engine/memory-store.cjs');
  const chat='周末去看一场电影。',memory='今年想去海边看日落。';
  const m=S.message(s,role,'user',chat);
  store.upsertCard(null,s,roleId,{id:'ordinary',content:memory,origin:'auto',sourceMessageIds:[m.id]});
  const hidden=S.message(s,role,'user','我的暗号是海边落日。');
  S.message(s,role,'assistant','只告诉你，蓝色的纸飞机。');
  S.message(s,role,'user','电话 139 0000 0000');
  store.upsertCard(null,s,roleId,{id:'protected',content:'密码是RoseLamp@7',origin:'auto',sourceMessageIds:[hidden.id]});
  Life.saveRoleSettings(s,roleId,{useChat,useMemory});
  const before=structuredClone([s.messages,s.memories]);
  let calls=0;
  ctx.modelApi={call:async(_s,{messages})=>{
   calls++;
   const {optional}=JSON.parse(messages[1].content);
   assert.deepEqual(optional.chat,useChat?[{speaker:'user',text:chat}]:undefined);
   assert.deepEqual(optional.memory,useMemory?[memory]:undefined);
   assert.doesNotMatch(JSON.stringify(messages),/海边落日|蓝色的纸飞机|139 0000|RoseLamp/);
   return {parsed:{skip:false,text:chat+memory}};
  }};
  assert.equal((await Life.runNow(ctx)).status,'published');
  await Life.runNow(ctx);
  assert.deepEqual(s.moments.map(p=>p.content),[chat+memory]);
  assert.equal(calls,1);
  assert.deepEqual([s.messages,s.memories],before);
 });
}
test('敏感值去掉标签仍受保护，同条消息里的普通部分照常分享',()=>{
 for(const [label,value] of [['密码是','RoseLamp@7'],['密码为：','RoseLamp@7'],['验证码：','3812'],['验证码 ','3812'],['api-key: ','cloud-sk7'],['暗号是','松果'],['这句请保密，','星河']]){
  const {s,roleId}=fixture(),ordinary='周末一起去海边看日落吧';
  S.message(s,s.roles[0],'user',ordinary+'，'+label+value+'。');
  assert.throws(()=>Life.assertNoPrivateQuote(s,roleId,'我记得'+value+'。'),{code:'MOMENT_PRIVATE_QUOTE'},label);
  if(!label.includes('保密'))assert.doesNotThrow(()=>Life.assertNoPrivateQuote(s,roleId,ordinary),label);
 }
 const {s,roleId}=fixture();S.message(s,s.roles[0],'user','密码是RoseLamp@7');
 assert.doesNotThrow(()=>Life.assertNoPrivateQuote(s,roleId,'Rose'));
});
test('所有公开入口都保护仅存于记忆卡且省去标签的密码，不影响同一张卡上的日常内容',async()=>{
 const store=require('../lib/engine/memory-store.cjs'),jobs=require('../lib/engine/chat-moment-jobs.cjs');
 for(const route of ['自动','邀请','聊天','评论','配图','回复评论'])for(const sensitive of [false,true]){
  const {s,ctx,roleId}=fixture(),ordinary='今天下班吃了火锅',password='RoseLamp@7',body=sensitive?'想起了'+password:ordinary;
  store.upsertCard(null,s,roleId,{id:'manual',content:'密码是'+password+'，'+ordinary,origin:'manual'});
  const before=structuredClone(s.memories),calls=draft(ctx,body);
  ctx.complete=()=>{};
  const post={id:'moment',authorId:roleId,visibility:'all',content:'昨天',comments:[{id:'question',authorId:'me',content:'最近好吗？'}],likes:[],mentions:[],createdAt:ctx.now};
  if(route.endsWith('评论'))s.moments.push(post);
  const run=async()=>({
   '自动':()=>Life.runNow(ctx),'邀请':()=>Life.publishManualMoment(ctx),
   '聊天':()=>A.execute('post_moment',{text:body},ctx),
   '评论':()=>A.execute('comment_moment',{momentId:post.id,text:body},ctx),
   '配图':()=>jobs.checkText(s,ctx,'窗边',body),'回复评论':()=>Life.respondComments(ctx)
  })[route]();
  if(sensitive)await assert.rejects(run(),{code:'MOMENT_PRIVATE_QUOTE'},route);
  else await run();
  assert.equal(JSON.stringify(s.moments).includes(password),false,route);
  assert.equal(JSON.stringify(s.moments).includes(ordinary),!sensitive&&route!=='配图',route);
  assert.equal(calls(),Number(['自动','邀请','回复评论'].includes(route)),route);
  assert.deepEqual(s.memories,before,route);
 }
});
test('主动回复评论也允许普通原句，带私人号码时不写入、不再调用模型',async()=>{
 for(const sensitive of [false,true]){
  const {s,ctx,roleId}=fixture(),ordinary='今天下班吃了火锅。';
  S.message(s,s.roles[0],'user',ordinary);
  const post={id:'moment',authorId:roleId,visibility:'all',content:'我的周末',comments:[{id:'question',authorId:'me',content:'昨天吃了什么？'}],likes:[],mentions:[],createdAt:ctx.now};
  s.moments.push(post);
  const calls=draft(ctx,sensitive?'电话 139 0000 0000':ordinary);
  if(sensitive)await assert.rejects(Life.respondComments(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  else await Life.respondComments(ctx);
  await Life.respondComments(ctx);
  assert.deepEqual(post.comments.slice(1).map(c=>c.content),sensitive?[]:[ordinary]);
  assert.equal(calls(),1);
 }
});
test('一次保密内容被拦后不重试，不占发布名额，也不影响下一次正常发圈或私聊原文',async()=>{
 const {s,ctx,roleId}=fixture(),role=s.roles[0];
 Life.saveRoleSettings(s,roleId,{enabled:true,dailyMax:1});
 S.message(s,role,'user','早安');S.message(s,role,'user','请保密，约在白色公园西门');
 const history=structuredClone(s.messages);
 const blocked=draft(ctx,'早安，我们约在白色公园西门见。');
 await assert.rejects(Life.runNow(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
 await Life.runNow(ctx);
 assert.equal(blocked(),1);assert.equal(s.moments.length,0);
 const now=ctx.now+3600000,activity='散步',next={...ctx,now,clock:()=>now,
  scheduleSnapshot:()=>({...ctx.scheduleSnapshot(),currentSlot:{activity,startAt:now,endAt:now+3600000}})};
 const text='早安，昨晚朋友说今天要下雨。',normal=draft(next,text);
 assert.equal((await Life.runNow(next)).status,'published');assert.equal(normal(),1);
 assert.deepEqual(s.moments.map(m=>m.content),[text]);assert.deepEqual(s.messages,history);
});
test('普通称呼、语音、引用、转发和记忆不限制角色，撤回后仍受保护',async()=>{
 for(const kind of ['本人昵称','角色名','备注','人设','短记忆','长记忆','语音','撤回','引用','转发']){
  const {s,ctx,roleId}=fixture(),role=s.roles[0];
  if(kind==='本人昵称')s.profile.name='早安';
  if(kind==='角色名')role.name='早安';
  if(kind==='备注')role.remark='早安';
  if(kind==='人设')role.prompt='我的专属称呼是早安。';
  if(kind.endsWith('记忆'))require('../lib/engine/memory-store.cjs').upsertCard(null,s,roleId,
    {id:'private',origin:'manual',content:kind==='短记忆'?'早安':greetingPost});
  const m=kind==='语音'?S.message(s,role,'user','','voice',{meta:{transcript:'早安'}}):S.message(s,role,'user','早安');
  if(kind==='撤回')S.apply(s,'message.recall',{id:m.id});
  if(kind==='引用')m.meta={quote:{messageId:'quoted'}};
  if(kind==='转发')m.meta={forwardedFromRole:'other'};
  const calls=draft(ctx);
  if(kind==='撤回')await assert.rejects(Life.runNow(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  else assert.equal((await Life.runNow(ctx)).status,'published',kind);
  assert.equal(s.moments.length,Number(kind!=='撤回'));assert.equal(calls(),1);
 }
});
test('其他好友的信息不干扰正常发圈，写入前新增的保密要求仍然有效',async()=>{
 for(const changed of [false,true]){
  const {s,ctx,roleId}=fixture();
  S.apply(s,'role.save',{name:'另一位'});
  S.message(s,s.roles.find(role=>role.id!==roleId),'user','请保密，今天去公园跑了一圈');
  const source=S.message(s,S.role(s,roleId),'user','早安');
  const rows=[...s.messages];ctx.readPrivateMessages=()=>rows;
  const calls=draft(ctx);
  ctx.executeAction=(name,args,atomic)=>A.execute(name,args,{...atomic,mutate:fn=>{
   if(changed)rows.unshift({roleId,sender:'user',type:'text',content:'请保密，今天去公园跑了一圈'});
   return atomic.mutate(fn);
  }});
  const result=await Life.runNow(ctx);
  assert.equal(result.status,changed?'cancelled':'published');
  assert.equal(s.moments.length,changed?0:1);assert.equal(calls(),1);assert.equal(source.content,'早安');
 }
});
test('聊天发圈、手动邀请和评论都可提及普通聊天，无法核对保护来源时不发布',async()=>{
 const {s,ctx,roleId}=fixture();S.message(s,s.roles[0],'user','早安');
 const post={id:'sample',authorId:roleId,content:'日常',visibility:'all',comments:[],likes:[],mentions:[],createdAt:ctx.now};
 s.moments.push(post);
 const calls=draft(ctx);
 await Life.publishManualMoment({...ctx,complete:()=>{}});
 await R.executeTool('post_moment',{text:'我收到了一声早安。'},{...ctx,opportunityKey:'untrusted'});
 await A.execute('comment_moment',{momentId:post.id,text:greetingPost},ctx);
 assert.deepEqual(s.moments.map(m=>m.content),['日常',greetingPost,'我收到了一声早安。']);
 assert.deepEqual(post.comments.map(c=>c.content),[greetingPost]);
 Life.saveRoleSettings(s,roleId,{dailyMax:4});
 await assert.rejects(Life.runNow({...ctx,readPrivateMessages:()=>undefined}),{code:'MOMENT_HISTORY_UNAVAILABLE'});
 assert.equal(calls(),2);assert.equal(s.moments.length,3);assert.equal(post.comments.length,1);
});
test('手写和导入卡不作为发圈素材，普通正文与它们重合也不误拦',async()=>{
 const {s,ctx,roleId}=fixture(),store=require('../lib/engine/memory-store.cjs');
 const imported='紫色笔记本放在壁橱底下';
 store.upsertCard(null,s,roleId,{id:'handwritten',content:secret,origin:'manual'});
 store.upsertCard(null,s,roleId,{id:'imported',content:imported,origin:'livingmemory_import'});
 Life.saveRoleSettings(s,roleId,{useMemory:true});
 ctx.modelApi={call:async(_s,{messages})=>{
  const payload=JSON.parse(messages[1].content);
  assert.deepEqual(payload.optional.memory,[]);
  assert.ok(!JSON.stringify(messages).includes(secret));
  assert.ok(!JSON.stringify(messages).includes(imported));
  return {message:{content:JSON.stringify({skip:false,text:'公开朋友圈：'+secret})}};
 }};
 assert.equal((await Life.runNow(ctx)).status,'published');
 assert.deepEqual(s.moments.map(m=>m.content),['公开朋友圈：'+secret]);
 assert.ok(!JSON.stringify(s.engine.data.lifeMoments).includes(imported));
});
for(const marked of [false,true])test('写入前新增记忆，只保护要求保密的内容 '+marked,async()=>{
 const {s,ctx,roleId}=fixture(),store=require('../lib/engine/memory-store.cjs');
 ctx.modelApi={call:async()=>({message:{content:JSON.stringify({skip:false,text:secret})}})};
 ctx.executeAction=(name,args,atomic)=>{
  store.upsertCard(null,s,roleId,{id:'new-private-note',content:marked?'请保密，'+secret:secret});
  return A.execute(name,args,atomic);
 };
 assert.equal((await Life.runNow(ctx)).status,marked?'cancelled':'published');
 assert.equal(s.moments.length,Number(!marked));
 assert.equal(JSON.stringify(s.engine.data.lifeMoments).includes(secret),!marked);
});
for(const recalled of [false,true,'legacy'])test('公开动作支持普通原话，撤回和旧版撤回记录在稀疏写入时仍受保护 '+recalled,async()=>{
 const {s,ctx,roleId}=fixture();
 const source=S.message(s,s.roles[0],'user',secret);
 if(recalled){
  S.apply(s,'message.recall',{id:source.id});
  assert.equal(source.sender,'system');assert.equal(source.meta.kind,'recalled');
  assert.equal(source.meta.recalledBy,undefined);assert.equal(source.meta.recalledText,secret);
  if(recalled==='legacy')source.meta.recalledBy='user';
 }
 s.moments.push({id:'moment',authorId:roleId,content:'动态',visibility:'all',comments:[],likes:[],mentions:[],createdAt:ctx.now});
 const sparse={...ctx,mutate:fn=>{const d={...s,messages:[]};return {value:fn(d),state:d};}};
 for(const [name,args]of [['post_moment',{text:secret}],['comment_moment',{text:secret,momentId:'moment'}]]){
   if(recalled)await assert.rejects(A.execute(name,args,sparse),{code:'MOMENT_PRIVATE_QUOTE'});
   else await A.execute(name,args,sparse);
 }
 assert.equal(s.moments.length,recalled?1:2);assert.equal(s.moments[0].comments.length,Number(!recalled));
});
test('自动分享不保存含有保密内容的决定，同一机会不再投递',async()=>{
 const {s,ctx,roleId}=fixture();S.message(s,s.roles[0],'user','请保密，'+secret);
 let calls=0;ctx.modelApi={call:async()=>({message:{content:JSON.stringify({skip:false,text:++calls===1?secret:'今天在户外散步，心情很好。'})}})};
 await assert.rejects(Life.runNow(ctx),{code:'MOMENT_PRIVATE_QUOTE'});
 const record=Object.values(s.engine.data.lifeMoments.records[roleId])[0];
 assert.equal(record.status,'failed');assert.equal(record.decision,undefined);assert.equal(s.moments.length,0);
 record.retryAt=0;await Life.runNow(ctx);assert.equal(s.moments.length,0);assert.equal(calls,1);
});
test('自动分享只保存净化后的发布字段，丢弃嵌套推理内容',async()=>{
 const {s,ctx}=fixture();
 const text='分析用户输入：内部草稿 最终回复：我在读书。';
 ctx.modelApi={call:async()=>({message:{content:JSON.stringify({skip:false,text,reasoning_details:[{text:'内部草稿'}]})}})};
 await Life.runNow(ctx);
 assert.equal(s.moments[0].content,'我在读书。');
 assert.ok(!JSON.stringify(s.engine.data.lifeMoments).includes('内部草稿'));
});
test('标点和语音标签不绕过保密检查，只有五字相同可以发',()=>{
 const {s,roleId}=fixture();S.message(s,s.roles[0],'user','请保密，'+secret);
 assert.throws(()=>Life.assertNoPrivateQuote(s,roleId,'[轻笑]我 把，蓝色方块藏在橡树下面了。'),{code:'MOMENT_PRIVATE_QUOTE'});
 assert.doesNotThrow(()=>Life.assertNoPrivateQuote(s,roleId,'蓝色方块藏，今天换个地方吧。'));
});

for(const mode of ['自动','手动','评论'])for(const action of ['保留','撤回','单删','清空']){
 test(mode+'异步候选在模型返回时重新核对来源 '+action,async()=>{
  const {s,ctx,roleId}=fixture(),source=S.message(s,s.roles[0],'user',secret);
  const started=Promise.withResolvers(),gate=Promise.withResolvers();
  const post={id:'moment',authorId:roleId,content:'今天看书',visibility:'all',comments:[{id:'question',authorId:'me',content:'好看吗？'}],likes:[],mentions:[],createdAt:ctx.now};
  if(mode==='评论')s.moments.push(post);
  ctx.complete=()=>{};
  ctx.modelApi={call:async(_s,req)=>{
   started.resolve(req);await gate.promise;
   return {message:{content:JSON.stringify({skip:false,text:'午后读书，窗外绿意正浓。'})}};
  }};
  const pending=(mode==='自动'?Life.runNow:mode==='手动'?Life.publishManualMoment:Life.respondComments)(ctx);
  const req=await started.promise;
  if(mode==='自动')assert.ok(JSON.stringify(req.messages).includes(secret));
  if(action==='撤回')S.apply(s,'message.recall',{id:source.id});
  if(action==='单删')S.apply(s,'message.delete',{id:source.id});
  if(action==='清空')S.apply(s,'conversation.clear',{roleId});
  gate.resolve();
  const result=await pending.catch(error=>{if(!['MOMENT_HISTORY_CHANGED','MOMENT_MEMORY_CHANGED','MOMENT_STALE'].includes(error.code))throw error;return {status:'cancelled'};});
  const published=mode==='评论'?post.comments.length-1:s.moments.length;
  assert.equal(published,action==='保留'?1:0);
  if(mode==='自动'&&action!=='保留'){
   assert.equal(result.status,'cancelled');
   const record=Object.values(s.engine.data.lifeMoments.records[roleId])[0];
   assert.equal(record.decision,undefined);assert.ok(!JSON.stringify(record).includes(secret));
  }
 });
}
test('最后一次稀疏写入前新增的敏感来源也能拦截动态和评论',async()=>{
 for(const name of ['post_moment','comment_moment']){
  const {s,roleId,ctx}=fixture();
  const post={id:'moment',authorId:roleId,content:'动态',visibility:'all',comments:[],likes:[],mentions:[],createdAt:ctx.now};
  s.moments.push(post);ctx.readPrivateMessages=()=>s.messages;
  ctx.mutate=fn=>{S.message(s,s.roles[0],'user','请保密，'+secret);return {value:fn({...s,messages:[]})};};
  await assert.rejects(A.execute(name,{text:secret,...(name==='comment_moment'?{momentId:post.id}:{})},ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  assert.equal(s.moments.length,1);assert.equal(post.comments.length,0);
 }
});

for(const [input,expected] of [
 ['**分析用户输入**：内心草稿\n**最终回复**：午后晴朗','午后晴朗'],
 ['**Analyzing the Input**\n内心草稿\n**Final Answer**\n午后晴朗','午后晴朗'],
 ['英文里 [analysis] 表示分析。','英文里 [analysis] 表示分析。']
])test('复审7 自动朋友圈正文 '+input.slice(0,18),async()=>{
 const {s,ctx}=fixture();
 ctx.modelApi={call:async()=>({message:{content:JSON.stringify({skip:false,text:input})}})};
 await Life.runNow(ctx);assert.equal(s.moments[0].content,expected);
});
for(const route of ['展示','聊天','自动发圈','评论'])test('复审10 旧朋友圈净化且用户原话不变 '+route,async()=>{
 const {s,ctx,roleId}=fixture(),raw='[analysis]旧隐藏文本[/analysis]',user='[analysis]保留我的原话[/analysis]';
 const post={id:'p',authorId:roleId,content:raw+'看见彩虹',comments:[{id:'c1',authorId:roleId,content:raw+'好漂亮',replyToAuthorId:'me'},{id:'c2',authorId:'me',content:user}],likes:[],mentions:['me'],visibility:'all',createdAt:ctx.now};
 s.moments.push(post,{...post,id:'u',authorId:'me',content:user,comments:[]});
 const requests=[];
 ctx.modelApi={call:async(_s,{messages})=>{requests.push(messages);return {message:{content:'{"skip":true}'}};}};
 let copy;
 if(route==='展示'){const view=S.publicState(s);copy=[view.moments,view.momentNotifications];}
 else if(route==='聊天'){
  ctx.modelApi.resolve=()=>({id:'chat',model:'local',capabilities:['text'],maxContextTokens:128000});
  ctx.modelApi.call=async(_s,{messages,prepareMessages})=>{
   const model=ctx.modelApi.resolve();requests.push(await prepareMessages(model,messages));
   return {message:{content:'收到啦'},model};
  };
  const target=S.message(s,s.roles[0],'user','刚才的朋友圈发了啥');
  await require('../lib/engine/pipeline.cjs').run({...ctx,now:ctx.clock,targetId:target.id,tools:[]});
  copy=requests;
 }else{await (route==='评论'?Life.respondComments:Life.runNow)(ctx);copy=requests[0];}
 const json=JSON.stringify(copy);
 assert.ok(json.includes('看见彩虹'));assert.ok(!json.includes('旧隐藏文本'));
 if(route!=='自动发圈')assert.ok(json.includes(user));
 if(route==='展示'||route==='聊天')assert.ok(json.includes('好漂亮'));
 assert.equal(post.content,raw+'看见彩虹');
});

for(const op of ['message.delete','message.deleteMany'])for(const received of [false,true])test('复审4 主动消息删除不进前情衔接或发圈 '+op+' 收到回复='+received,async()=>{
 const {s,roleId,ctx}=fixture(),role=s.roles[0],O=R.get('outreach'),MS=require('../lib/engine/memory-store.cjs');
 S.apply(s,'role.save',{name:'另一好友'});
 const other=s.roles.find(r=>r.id!==roleId),a=S.message(s,role,'assistant',secret),b=S.message(s,role,'assistant','只保留这句话');
 const ticket={id:'ticket',counted:true,kind:'timed',key:'key'};
 s.engine.data.outreach.records={[roleId]:{pending:{...ticket}},[other.id]:{unansweredMsgs:[{messageId:'friend',text:secret}]}};
 MS.upsertCard(null,s,roleId,{id:'manual',content:'独立手写'});
 const messages=[a,b];
 O.commit(s,roleId,ticket,{now:ctx.now,text:messages.map(m=>m.content).join('\n'),messages,delivered:true});
 const receive=()=>{S.message(s,role,'user','我回来了','text',{status:'pending'});O.hooks.afterReceive(ctx);};
 if(received)receive();
 S.apply(s,op,{id:a.id,ids:[a.id],roleId});
 const d=s.engine.data.outreach;
 assert.ok(!JSON.stringify([d.records[roleId],d.replyFacts?.[roleId]]).includes(secret));
 if(!received)receive();
 const turnNotes=[];O.hooks.afterAssemble({...ctx,role,kind:'chat',turnNotes});
 assert.deepEqual(d.replyFacts[roleId],[{ticketId:ticket.id,messageId:b.id,text:b.content}]);
 assert.match(turnNotes.join(''),/前情衔接/);assert.ok(!turnNotes.join('').includes(b.content));assert.ok(!turnNotes.join('').includes(secret));
 assert.equal(d.records[other.id].unansweredMsgs[0].text,secret);
 assert.ok(MS.getCard(null,s,roleId,'manual'));
 let payload;
 ctx.modelApi={call:async(_s,{messages})=>{payload=messages;return {message:{content:'{"skip":true}'}};}};
 await Life.runNow(ctx);assert.ok(!JSON.stringify(payload).includes(secret));
});
test('复审4 删除同文主动消息只解绑命中 ID，旧无 ID 记录也能清掉',()=>{
 const {s,ctx,roleId}=fixture(),role=s.roles[0],O=R.get('outreach');
 const a=S.message(s,role,'assistant',secret),b=S.message(s,role,'assistant',secret);
 const rec={unanswered:3,unansweredMsgs:[{ticketId:'1',messageId:a.id,text:secret},{ticketId:'2',messageId:b.id,text:secret},{ticketId:'old',text:secret}]};
 s.engine.data.outreach.records={[roleId]:rec};
 S.apply(s,'message.delete',{id:a.id});
 assert.deepEqual(rec.unansweredMsgs.map(m=>m.messageId),[b.id]);
});
for(const mode of ['自动','手动'])for(const when of ['在场','已撤回','请求前新增','生成中新添','生成中撤回','有效'])test('复审5 '+mode+'配图逐阶段私聊校验 '+when,async t=>{
 const {s,ctx,roleId}=fixture(),role=s.roles[0],requests=[];
 R.apply(s,'selfie',{enabled:true,autoMomentsPhoto:true});
 s.settings.ai.sources.push({id:'mock',baseUrl:'https://isolated.invalid',key:'fixture'});
 s.settings.ai.models.push({id:'camera',sourceId:'mock',kind:'image',model:'camera'});
 s.settings.ai.assign.image='camera';
 assert.equal(Life.canAttachPhoto(s,roleId),true);
 const protectedText='请保密，'+secret;
 const source=S.message(s,role,'user',when==='在场'?protectedText:when==='已撤回'?secret:'窗外下雨了');
 if(when==='已撤回')S.apply(s,'message.recall',{id:source.id});
 const imagePrompt=when==='有效'||when==='生成中撤回'?'窗外雨后的天空':'便签上逐字写着'+secret;
 const started=Promise.withResolvers(),resume=Promise.withResolvers();
 const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR5kAAAAASUVORK5CYII=';
 t.mock.method(require('../lib/providers.cjs'),'generateImage',async(_s,prompt,opts)=>{
  if(when==='请求前新增')S.message(s,role,'user',protectedText);
  opts.beforeRequest();requests.push(prompt);started.resolve();await resume.promise;return png;
 });
 ctx.complete=()=>{};
 ctx.modelApi={call:async()=>({message:{content:JSON.stringify({skip:false,text:'今天雨停了。',imagePrompt,kind:'scene'})}})};
 const pending=(mode==='自动'?Life.runNow:Life.publishManualMoment)(ctx).catch(e=>{
  if(!['MOMENT_PRIVATE_QUOTE','MOMENT_HISTORY_CHANGED','MOMENT_MEMORY_CHANGED'].includes(e.code))throw e;
 });
 if(when.startsWith('生成中')){
  await Promise.race([started.promise,pending]);assert.equal(requests.length,1);
  if(when==='生成中撤回')S.apply(s,'message.recall',{id:source.id});
  else S.message(s,role,'user',protectedText);
 }
 resume.resolve();await pending;
 const good=when==='有效';
 assert.equal(requests.length,good||when.startsWith('生成中')?1:0);
 if(good){assert.ok(requests[0].includes(imagePrompt));assert.equal(s.moments[0].image,png);}
 else{
  assert.equal(s.moments.length,0);
  assert.ok(!JSON.stringify([s.engine.data.lifeMoments,s.engine.data.selfie,s.engine.data.actions]).includes(secret));
  assert.equal(s.engine.data.actions.roleMedia?.length||0,0);
 }
});
