// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),M=require('../lib/engine/models.cjs'),Runtime=require('../lib/engine/runtime.cjs'),E=require('../lib/engine/execution.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
async function until(check,label){const end=Date.now()+6000;while(Date.now()<end){if(check())return;await delay(5);}throw Error('Timed out: '+label);}
async function fixture(t,{count=1,partial=false,segmentsEnabled=false,content='这段话会先到。',waitText='我去拍一张。',reminder=false,followUp=false,holdFollowUp=false,twoRounds=false,feedback,seed}={}){
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';let state=S.initial(),runtime,chatCalls=0,imageCalls=0,releaseFollowUp;const pending=[],events=[],feedbackRequests=[],ordinaryRequests=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(req.url==='/v1/images/generations'){
      imageCalls++;const finish=failed=>{
        if(res.destroyed)return;
        res.setHeader('Content-Type','application/json');
        if(failed==='wrapped')return res.end(JSON.stringify({error:{type:'new_api_error',message:'上游余额已用完'}}));
        if(failed){res.statusCode=400;res.end('{"error":{"message":"isolated image failure"}}');}
        else res.end(JSON.stringify({data:[{b64_json:png}]}));
      };
      if(partial&&imageCalls===1)finish(false);else pending.push(finish);return;
    }
    assert.equal(req.url,'/v1/chat/completions');
    if(body.messages.at(-1)?.content?.startsWith?.('[发送结果]')){
      feedbackRequests.push(body);
      const message=feedback?await feedback(body):{content:body.messages.at(-1).content.includes('实际发出0张')?'这次没拍成。':'给你看看。'};
      if(res.destroyed)return;
      res.setHeader('Content-Type','application/json');
      if(message?.error){res.statusCode=message.error;res.end(JSON.stringify({error:{message:'simulated unavailable'}}));}
      else res.end(JSON.stringify({choices:[{message}]}));
      return;
    }
    ordinaryRequests.push(body);chatCalls++;if(followUp&&chatCalls>1){if(holdFollowUp)await new Promise(resolve=>{releaseFollowUp=resolve;});res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'这句先回复。'}}]}));return;}assert.ok(chatCalls<=(twoRounds?2:1),'A pending photo must not trigger an extra LLM request');
    assert(body.tools.some(tool=>tool.function.name==='send_photo'));assert(!body.tools.some(tool=>['send_selfie','generate_image','send_image'].includes(tool.function.name)));
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content,tool_calls:[{id:'async-photo',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'本机合成的小方块',waitText,count})}}]}}],usage:{prompt_tokens:10,completion_tokens:10}}));
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-send-photo-async-'));
  R.ensure(state);for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))state.settings.modules[module.id]={...R.values(state,module.id),enabled:false};
  state.settings.modules.actions={...R.values(state,'actions'),enabled:true};state.settings.modules.waiting={...R.values(state,'waiting'),enabled:false};state.settings.modules.segments={...R.values(state,'segments'),enabled:segmentsEnabled,minSeconds:0,maxSeconds:0};
  S.apply(state,'role.save',{name:'异步照片隔离角色',voiceMode:'off'});const roleId=state.roles[0].id,baseUrl='http://127.0.0.1:'+server.address().port+'/v1',ai=M.sanitize(state.settings.ai);
  const model=(id,kind)=>({id,sourceId:kind,model:id,kind,capabilities:kind==='chat'?['text','tool_use']:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}});
  M.save(state,{sources:[...ai.sources,...['chat','image'].map(kind=>({id:kind,kind,name:'Loopback fixture',baseUrl,key:'NOT_A_REAL_KEY',builtin:false}))],models:[model('chat','chat'),model('image','image')],assign:{...ai.assign,chat:'chat',image:'image'}});
  seed?.(state,S.role(state,roleId));
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  const start=()=>runtime=Runtime.create({getState,mutate,dataDir,publish:(event,payload)=>events.push({event,payload,lastMessage:state.messages.at(-1)?.content})});start();
  t.after(async()=>{releaseFollowUp?.();await runtime.close();for(const finish of pending)finish(false);server.closeAllConnections();await new Promise(resolve=>server.close(resolve));require('../lib/engine/memory-store.cjs').close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  if(reminder){
    const job=mutate(s=>{
      const job=require('../lib/engine/scheduler.cjs').add(s,roleId,{note:'提醒我做记录',userRequested:true,schedule:{type:'once',at:Date.now()+60000}});
      job.status='running';return job;
    }).value;
    runtime.initiate(roleId,{instruction:job.note,jobId:job.id});
  }else{
    const message=mutate(s=>S.message(s,S.role(s,roleId),'user','拍给我看','text',{status:'pending'})).value;runtime.enqueue(roleId,message.id);
  }
  await until(()=>pending.length,'held image request');
  if(!reminder)await until(()=>!runtime.isBusy(roleId),'text round finishes independently');
  return {roleId,getState,mutate,pending,events,ordinaryRequests,feedbackRequests,releaseFollowUp:()=>releaseFollowUp?.(),get chatCalls(){return chatCalls;},get runtime(){return runtime;},get imageCalls(){return imageCalls;},get photoBusy(){return Object.values(E.data(state).runs).some(run=>run.photoJobs?.some(job=>job.status==='pending'));},get replies(){return state.messages.filter(m=>m.roleId===roleId&&(m.sender==='assistant'||m.sender==='system'&&/图片生成失败/.test(m.content)));},async restart(snapshot){await runtime.close();state=snapshot;E.recover(state);E.validateRestore(state);start();}};
}

async function secondPhoto(f,sameRole=false){
  const next=f.mutate(s=>{
    if(!sameRole)S.apply(s,'role.save',{name:'并发拍照角色',voiceMode:'off'});
    const r=sameRole?S.role(s,f.roleId):s.roles.find(r=>r.id!==f.roleId);
    return S.message(s,r,'user','再拍一张','text',{status:'pending'});
  }).value;
  f.runtime.enqueue(next.roleId,next.id);
  await until(()=>f.pending.length===2&&!f.runtime.isBusy(next.roleId),'second photo request');
  return next.roleId;
}

test('两位好友使用相同工具调用编号，照片乱序返回时各自收图且私聊图均不能公开',async t=>{
  const f=await fixture(t,{twoRounds:true}),other=await secondPhoto(f);
  const images=id=>f.getState().messages.filter(m=>m.roleId===id&&m.type==='image');
  f.pending[1](false);
  await until(()=>images(other).length===1,'second role gets image');
  assert.equal(images(f.roleId).length,0);
  const media=f.getState().engine.data.actions.roleMedia.find(m=>m.roleId===other);
  const post=roleId=>require('../lib/engine/actions.cjs').execute('post_moment',{text:'看云',images:[media.id]},{
    roleId,getState:f.getState,mutate:f.mutate,settings:R.values(f.getState(),'actions')
  });
  await assert.rejects(post(f.roleId),/不能使用其他好友的图片媒体/);
  await assert.rejects(post(other),{code:'MOMENT_PRIVATE_IMAGE'});
  f.pending[0](false);await until(()=>!f.photoBusy,'both images complete');
  const s=f.getState();assert.equal(images(other).length,1);assert.equal(images(f.roleId).length,1);
  assert.equal(s.moments.length,0);
  assert.equal(f.imageCalls,2);assert.equal(f.chatCalls,2);
});

test('同一好友连续两次拍照使用相同调用编号，第二张先到，第一张失败仅补一条提示',async t=>{
  const f=await fixture(t,{twoRounds:true});await secondPhoto(f,true);
  f.pending[1](false);await until(()=>f.replies.some(m=>m.type==='image'),'second image arrives first');
  f.pending[0](true);await until(()=>idle(f),'first image fails');
  assert.equal(f.replies.filter(m=>m.type==='image').length,1);
  assert.equal(f.replies.filter(m=>m.content==='这次没拍成。'&&m.sender==='assistant').length,1);
  assert.equal(f.feedbackRequests.length,2);
  const old=f.feedbackRequests.find(req=>req.messages.at(-1).content.includes('实际发出0张'));
  const latest=f.feedbackRequests.find(req=>req.messages.at(-1).content.includes('实际发出1张'));
  assert.match(old.messages.at(-1).content,/对应的消息是「拍给我看」/);
  assert.doesNotMatch(latest.messages.at(-1).content,/对应的消息是「拍给我看」/);
  assert.equal(f.chatCalls,2);assert.equal(f.imageCalls,2);
});

test('两位好友都在拍照时删除一位，另一位正常收图',async t=>{
  const f=await fixture(t,{twoRounds:true}),other=await secondPhoto(f);
  f.runtime.cancel(f.roleId);f.mutate(s=>S.apply(s,'role.delete',{id:f.roleId}));
  f.pending[0](false);f.pending[1](false);await until(()=>!f.photoBusy,'remaining image completes');
  const s=f.getState();assert(!s.roles.some(r=>r.id===f.roleId));
  assert.deepEqual(s.messages.filter(m=>m.type==='image').map(m=>m.roleId),[other]);
  assert.deepEqual(s.engine.data.actions.roleMedia.map(m=>m.roleId),[other]);
});

for(const type of ['message.recall','message.delete','message.deleteMany'])test(type+' 仅停止对应请求的拍照，另一条独立拍照正常完成',async t=>{
  const f=await fixture(t,{twoRounds:true}),first=f.getState().messages.find(m=>m.sender==='user');
  await secondPhoto(f,true);
  const routes=require('../lib/routes/state.cjs').create({
    runtime:f.runtime,read:f.getState,mutate:f.mutate,json:(_res,status)=>status,stateResponse:()=>({}),
    messageStore:{byId:id=>f.getState().messages.find(m=>m.id===id)}
  });
  const payload=type==='message.deleteMany'?{ids:[first.id],roleId:first.roleId}:{id:first.id};
  assert.equal(await routes.postAction({headers:{}},{},{type,payload}),200);
  f.pending[0](false);f.pending[1](false);await until(()=>!f.photoBusy,'remaining image complete');
  const s=f.getState(),runs=Object.values(E.data(s).runs);
  assert.equal(runs.find(run=>run.targetId===first.id).photoJobs[0].status,'interrupted');
  assert.equal(runs.find(run=>run.targetId!==first.id).photoJobs[0].status,'completed');
  assert.equal(f.replies.filter(m=>m.type==='image').length,1);
  assert.equal(s.engine.data.actions.roleMedia.length,1);
  assert(!f.replies.some(m=>/图片生成失败/.test(m.content)));
});

test('held real HTTP photo needs just one foreground response before delivery',async t=>{
  const f=await fixture(t);assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.runtime.isBusy(f.roleId),false);
  assert.deepEqual(f.replies.filter(m=>m.type==='text').map(m=>m.content),['这段话会先到。','我去拍一张。']);assert.equal(f.replies.filter(m=>m.type==='image').length,0);
  f.pending[0](false);await until(()=>idle(f),'photo completes');assert.equal(f.chatCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,1);
  assert.equal(f.replies.at(-2).type,'image');assert.equal(f.replies.at(-1).content,'给你看看。');
});

test('held photo failure produces a single in-character response without a fake image',async t=>{
  const f=await fixture(t);f.pending[0](true);await until(()=>idle(f),'photo fails');assert.equal(f.chatCalls,1);assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,0);assert.equal(f.replies.at(-1).content,'这次没拍成。');
});

test('聊天拍照的包装错误只在日志和任务保留具体原因，角色只回应一次',async t=>{
  const f=await fixture(t);f.pending[0]('wrapped');
  await until(()=>idle(f),'wrapped photo rejection');
  assert.doesNotMatch(JSON.stringify(f.feedbackRequests),/余额|HTTP 200/);
  const state=f.getState(),execution=E.data(state),run=Object.values(execution.runs)[0];
  const reason='上游余额不足，请联系服务商（HTTP 200）';
  assert.equal(run.photoJobs[0].error,reason);
  assert.equal(execution.actions.find(a=>a.result?.photoJobId===run.photoJobs[0].id).error,reason);
  assert.equal(require('../lib/engine/usage.cjs').report(state).logs.items.find(row=>row.purpose==='image').error,reason);
  assert.deepEqual(f.replies.map(m=>m.content),['这段话会先到。','我去拍一张。','这次没拍成。']);
  assert.equal(f.imageCalls,1);
});
for(const [word,count,fail] of [['蓝信封',1,false],['绿风筝',1,true],['秋桂',2,true]]){
  test('拍照接话按当前好友的前文和实际张数回答 '+word,async t=>{
    const f=await fixture(t,{count,partial:count===2,seed(s,r){
      S.apply(s,'role.save',{name:'隔壁的好友',voiceMode:'off'});
      S.message(s,s.roles.find(x=>x.id!==r.id),'user','另一段聊天的暗号是石榴灯塔。');
      S.message(s,r,'user','我们约好用「'+word+'」作暗号。');
      S.message(s,r,'assistant','那我就在花店等你。');
    },feedback(body){
      const match=body.messages.find(m=>m.role==='user'&&m.content.includes('我们约好'))?.content.match(/「(.+?)」/u);
      return {content:match?'还记得'+match[1]+'呀。':'你再提醒我一下？'};
    }});
    f.pending[0](fail);await until(()=>idle(f),'context after photo');
    const req=f.feedbackRequests[0],rows=req.messages,wire=JSON.stringify(req);
    assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,count);assert.equal(f.chatCalls,1);
    assert.equal(f.replies.at(-1).content,'还记得'+word+'呀。');
    assert.equal(rows.filter(m=>m.role==='assistant'&&m.content.includes('在花店等你')).length,1);
    for(const line of ['拍给我看','这段话会先到。','我去拍一张。'])assert.equal(wire.split(line).length,2);
    assert.ok(rows.at(-1).content.includes('实际发出'+(count-Number(fail))+'张'));
    assert.equal(req.tools,undefined);
    assert.doesNotMatch(wire,/石榴灯塔|本机合成的小方块|isolated image failure|data:image|tool_calls|tool_call_id/);
  });
}
test('接话时重新读原聊天，撤回的前文、已删除的等候语和超出聊天窗口的旧内容不再传出',async t=>{
  let withdrawn;
  const f=await fixture(t,{seed(s,r){
    R.apply(s,'compression',{strategy:'truncate',maxTurns:2});
    // A recalled user row becomes a system notice and no longer starts a turn.
    for(const phrase of ['窗外旧话','撤回前的口令','最近的约定']){
      const m=S.message(s,r,'user',phrase);
      if(phrase==='撤回前的口令')withdrawn=m.id;
      S.message(s,r,'assistant','知道了。');
    }
  }});
  f.mutate(s=>{
    S.apply(s,'message.recall',{id:withdrawn});
    S.apply(s,'message.delete',{id:s.messages.find(m=>m.content==='我去拍一张。').id});
  });
  f.pending[0](false);await until(()=>idle(f),'reloaded conversation');
  const wire=JSON.stringify(f.feedbackRequests[0].messages);
  assert.match(wire,/最近的约定/);assert.doesNotMatch(wire,/窗外旧话|撤回前的口令|我去拍一张/);
  assert.equal(f.imageCalls,1);
});
test('照片已经发出，接话等待期间撤回前文，不发出引用旧话的迟到回答',async t=>{
  let old;const gate=Promise.withResolvers();t.after(()=>gate.resolve());
  const f=await fixture(t,{seed(s,r){old=S.message(s,r,'user','茶色明信片').id;S.message(s,r,'assistant','那就说好了。');},
    feedback:async()=>{await gate.promise;return {content:'茶色明信片我记得。'};}});
  f.pending[0](false);
  try{
    await until(()=>f.feedbackRequests.length,'started before recall');
    f.mutate(s=>S.apply(s,'message.recall',{id:old}));
  }finally{gate.resolve();}
  await until(()=>idle(f),'stale context dropped');
  assert.equal(f.replies.filter(m=>m.type==='image').length,1);assert.equal(f.imageCalls,1);
  assert.equal(f.feedbackRequests.length,1);assert.ok(!f.replies.some(m=>m.content.includes('茶色明信片')));
});
test('发图接话按同一聊天的实际先后看到画图期间已经聊完的新约定，不重发图片或复答新消息',async t=>{
  const f=await fixture(t,{followUp:true,seed(s,r){
    S.message(s,r,'user','原先约在红砖楼。');S.message(s,r,'assistant','那就在那里见。');
  }});
  const changed=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','改到白塔下见吧。','text',{status:'pending'})).value;
  f.runtime.enqueue(f.roleId,changed.id);
  await until(()=>!f.runtime.isBusy(f.roleId)&&f.replies.some(m=>m.content==='这句先回复。'),'later chat answered');
  f.pending[0](false);await until(()=>idle(f),'photo returns after the new exchange');
  assert.deepEqual(f.feedbackRequests[0].messages.slice(1,-1).map(m=>[m.role,m.content]),[
    ['user','原先约在红砖楼。'],['assistant','那就在那里见。'],['user','拍给我看'],
    ['assistant','这段话会先到。\n我去拍一张。'],['user','改到白塔下见吧。'],['assistant','这句先回复。']
  ]);
  assert.equal(f.replies.filter(m=>m.content==='这句先回复。').length,1);
  assert.equal(f.imageCalls,1);assert.equal(f.chatCalls,2);assert.equal(f.feedbackRequests.length,1);
});
test('照片接话沿用本好友有效的整理记录，不重取已覆盖原文或已遗忘的约定',async t=>{
  const f=await fixture(t,{seed(s,r){
    S.message(s,r,'user','早先未整理的原文。');
    const end=S.message(s,r,'assistant','已经整理的旧回复。');
    s.engine.summaries[r.id]={text:'我们说好在玉兰树下等。',coveredMessageId:end.id,coveredUntil:end.createdAt,updatedAt:Date.now()};
    S.message(s,r,'user','暗号是「蜂蜜罐」。');
    S.message(s,r,'assistant','好呀。');
    s.engine.data.memory.forgetMarkers={[r.id]:{one:{active:true,content:'暗号是「蜂蜜罐」。'}}};
  }});
  f.pending[0](false);await until(()=>idle(f),'summary context');
  const wire=JSON.stringify(f.feedbackRequests[0].messages);
  assert.match(wire,/玉兰树下/);assert.doesNotMatch(wire,/蜂蜜罐|早先未整理|已经整理的旧回复/);
  assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
});
test('照片接话容量不足只舍弃最旧的整轮，保留最近一轮、当前请求和真实结果',async t=>{
  const f=await fixture(t,{seed(s,r){
    R.apply(s,'compression',{strategy:'truncate',maxTurns:12,triggerRatio:1});
    for(let i=0;i<6;i++){
      S.message(s,r,'user','旧提问'+i+'。'+'旧内容'.repeat(450));
      S.message(s,r,'assistant','旧答复'+i+'。');
    }
    S.message(s,r,'user','最后一次约在石桥下。');S.message(s,r,'assistant','那我带把伞。');
    s.settings.ai.models.find(m=>m.id==='chat').maxContextTokens=4096;
  }});
  f.pending[0](false);await until(()=>idle(f),'budgeted feedback');
  const req=f.feedbackRequests[0],wire=JSON.stringify(req.messages);
  assert.doesNotMatch(wire,/旧提问0|旧答复0/);
  assert.match(wire,/石桥下/);assert.match(wire,/带把伞/);assert.match(wire,/拍给我看/);assert.match(wire,/实际发出1张/);
  const initial=JSON.stringify(f.ordinaryRequests[0].messages);
  for(let i=0;i<6;i++){
    assert.equal(wire.includes('旧提问'+i),wire.includes('旧答复'+i));
    if(wire.includes('旧提问'+i))assert.ok(initial.includes('旧提问'+i),'不能借工具空出的容量带回更早的原话');
  }
  assert.ok(require('../lib/engine/pipeline.cjs').estimate(req)<4096);
  assert.equal(f.chatCalls,1);assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
});
test('第 3 站：两张只发出一张时不再替AI删改接话，工具历史保留真实张数且绝不补拍',async t=>{
  const f=await fixture(t,{count:2,partial:true,feedback:()=>({content:'发了两张，你看看。'}),followUp:true});
  f.pending[0](true);await until(()=>idle(f),'partial receipt');
  assert.equal(f.replies.at(-1).sender,'assistant');assert.equal(f.replies.at(-1).content,'发了两张，你看看。');
  const state=f.getState(),user=state.messages.find(m=>m.sender==='user');
  const replay=require('../lib/engine/tool-history.cjs').messages(state,user);
  assert.match(JSON.stringify(replay),/只发出1张/);
  assert.equal(f.imageCalls,2);assert.equal(f.feedbackRequests.length,1);
});
test('A8 反馈只准说话，模型越权要求再拍照时不执行，也不把失败说成成功',async t=>{
  const f=await fixture(t,{feedback:()=>({content:'发了。',tool_calls:[{id:'another',type:'function',
    function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'不应执行'})}}]})});
  f.pending[0](true);await until(()=>idle(f),'feedback rejected');
  assert.equal(f.imageCalls,1);assert.equal(f.feedbackRequests.length,1);
  assert.equal(f.replies.at(-1).content,'图片生成失败');assert.ok(!f.replies.some(m=>m.content==='发了。'));
});
test('A8 有下一条聊天在等时将结果带进去，不另调反馈，且不重拍',async t=>{
  const f=await fixture(t,{followUp:true});
  f.mutate(s=>R.apply(s,'waiting',{enabled:true,idleSeconds:1,maxWaitSeconds:2}));
  const msg=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','今天在做什么？','text',{status:'pending'})).value;
  f.runtime.enqueue(f.roleId,msg.id);
  f.pending[0](false);
  await until(()=>f.replies.some(m=>m.content==='这句先回复。')&&idle(f),'merged reply');
  assert.equal(f.feedbackRequests.length,0);assert.equal(f.chatCalls,2);assert.equal(f.imageCalls,1);
  assert.match(JSON.stringify(f.ordinaryRequests[1].messages),/实际发出1张/);
});
test('A8 正在写反馈时更换人设，旧角色不得继续说话',async t=>{
  const gate=Promise.withResolvers();
  const f=await fixture(t,{feedback:async()=>{await gate.promise;return {content:'只属于旧角色的回答。'};}});
  f.pending[0](false);try{
    await until(()=>f.feedbackRequests.length===1,'feedback in flight');
    f.mutate(s=>{const r=S.role(s,f.roleId);r.personaRevision=(r.personaRevision||0)+1;});
    f.runtime.checkChatPersonas(f.getState());
  }finally{gate.resolve();}
  await until(()=>idle(f),'persona change');assert.ok(!f.replies.some(m=>m.content.includes('只属于旧角色')));
  assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
});
const idle=f=>!f.photoBusy&&!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy;
for(const [count,fail,notice]of [[1,false,''],[1,true,'图片生成失败'],[2,true,'部分图片生成失败']]){
  test('照片接话由角色决定，正常留空不重试 '+(notice||'全部发出'),async t=>{
    const f=await fixture(t,{count,partial:count===2,content:'',waitText:'',feedback:()=>({content:''})});
    f.pending[0](fail);await until(()=>idle(f),'silent photo feedback');
    assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,count);assert.equal(f.feedbackRequests.length,1);
    const req=f.feedbackRequests[0],note=req.messages.at(-1).content;
    assert.match(note,new RegExp('计划'+count+'张，实际发出'+(count-Number(fail))+'张'));
    assert.match(note,/人设.*是否接话.*留空/);assert.doesNotMatch(note,/一句短话|必须回复/);
    assert.equal(req.tools,undefined);
    const rows=f.getState().engine.usage.filter(row=>row.phase==='continuation');
    assert.deepEqual(rows.map(row=>row.success),[true]);
    assert.deepEqual(f.replies.map(m=>m.type==='image'?'照片':m.content),[
      ...Array(count-Number(fail)).fill('照片'),...(notice?[notice]:[])
    ]);
    assert.equal(f.replies.filter(m=>m.sender==='system').length,Number(Boolean(notice)));
    assert.ok(Object.values(E.data(f.getState()).runs).some(run=>run.feedbackFinished));
  });
}
test('照片接话由角色决定，保留超过五百字的完整台词',async t=>{
  const story=Array.from({length:26},(_,i)=>'第'+(i+1)+'天，我给窗台的花记了一笔，枝叶又长高了一点。').join('');
  assert.ok(story.length>500);
  const f=await fixture(t,{content:'',waitText:'',feedback:()=>({content:story})});
  f.pending[0](false);await until(()=>idle(f),'long photo feedback');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'照片':m.content),['照片',story]);
  assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
});
test('生图前后共用聊天分段，图片只发一次，补充回复不重拍也不追加请求',async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'',waitText:'刚换完常服。这就给你拍。',
    feedback:()=>({content:'发过去了。给我的自拍打个分呗？'})});
  f.mutate(s=>R.apply(s,'segments',{minSeconds:.08,maxSeconds:.08}));
  f.pending[0](false);await until(()=>idle(f),'segmented photo result');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'照片':m.content),['刚换完常服。','这就给你拍。','照片','发过去了。','给我的自拍打个分呗？']);
  assert.ok(f.replies.at(-1).createdAt-f.replies.at(-2).createdAt>=65);
  assert.equal(new Set(f.replies.map(m=>m.id)).size,5);
  assert.equal(f.chatCalls,1);assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
});
for(const [label,settings,expected] of [
  ['关闭',{enabled:false},['这次没拍成。先陪我聊会儿吧？']],
  ['断句',{},['这次没拍成。','先陪我聊会儿吧？']],
  ['分段词',{splitMode:'words',splitWords:'。'},['这次没拍成','先陪我聊会儿吧？']],
  ['内容清理',{cleanupPattern:'。？'},['这次没拍成','先陪我聊会儿吧']],
  ['字数上限',{noSplitAbove:8},['这次没拍成。先陪我聊会儿吧？']],
  ['条数上限',{maxSegments:1},['这次没拍成。先陪我聊会儿吧？']]
])test('生图失败后的角色回复尊重分段设置 '+label,async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'',waitText:'',feedback:()=>({content:'这次没拍成。先陪我聊会儿吧？'})});
  f.mutate(s=>R.apply(s,'segments',settings));
  f.pending[0](true);await until(()=>idle(f),'failed photo reply');
  assert.deepEqual(f.replies.map(m=>m.content),expected);
  assert.ok(f.replies.every(m=>m.sender==='assistant'&&m.type==='text'));
  assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.feedbackRequests.length,1);
});
test('两张只成功一张时反馈分段，不重拍或捏造第二张',async t=>{
  const f=await fixture(t,{count:2,partial:true,segmentsEnabled:true,content:'',waitText:'',
    feedback:()=>({content:'只发出一张。你最喜欢什么风格？'})});
  f.pending[0](true);await until(()=>idle(f),'partial photo reply');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'照片':m.content),['照片','只发出一张。','你最喜欢什么风格？']);
  assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,2);assert.equal(f.feedbackRequests.length,1);
});
for(const action of ['插话','撤回','更换人设'])test('图片反馈分段期间'+action+'，不再插入旧的后半句',async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'',waitText:'',followUp:true,
    feedback:()=>({content:'发过去了。旧的后半句。'})});
  f.mutate(s=>R.apply(s,'segments',{minSeconds:.18,maxSeconds:.18}));
  f.pending[0](false);await until(()=>f.replies.some(m=>m.content==='发过去了。'),'first photo result');
  assert.equal(f.runtime.isBusy(f.roleId),false);
  if(action==='插话'){
    const m=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','换个话题','text',{status:'pending'})).value;
    f.runtime.enqueue(f.roleId,m.id);
    await until(()=>f.replies.some(m=>m.content==='这句先回复。'),'new chat');
    assert.doesNotMatch(JSON.stringify(f.ordinaryRequests[1].messages),/之前的发送结果/);
  }else if(action==='撤回'){
    f.mutate(s=>S.apply(s,'message.recall',{id:s.messages.find(m=>m.sender==='user').id}));
  }else f.mutate(s=>{const role=S.role(s,f.roleId);role.personaRevision=(role.personaRevision||0)+1;});
  await until(()=>idle(f),'interrupt feedback');
  assert.ok(!f.replies.some(m=>m.content==='旧的后半句。'));
  assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
});
for(const fail of [false,true])test('第 3 站：拍照前后的确认台词均原样送达不删改 '+(fail?'失败':'成功'),async t=>{
  const claim='照片发过去了，收到没？',wait='拍好了，发给你啦，喜欢吗？';
  const f=await fixture(t,{content:claim,waitText:wait,feedback:()=>({content:claim})});
  assert.deepEqual(f.replies.map(m=>m.content),[claim,wait]);assert.equal(f.feedbackRequests.length,0);
  f.pending[0](fail);await until(()=>idle(f),'photo receipt');
  assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.feedbackRequests.length,1);
  const sent=f.replies.filter(m=>m.sender==='assistant');
  assert.deepEqual(sent.map(m=>m.type),fail?['text','text','text']:['text','text','image','text']);
  assert.equal(sent.at(-1).content,claim);
});
for(const [count,fail,reply]of [[1,false,'这张喜欢吗？'],[1,true,'这回没拍成。'],[2,true,'只发出一张呢。'],[2,false,'两张都发了。']]){
  test('A8 同一批照片只按实际结果反馈一次 '+reply,async t=>{
    const f=await fixture(t,{count,partial:count===2,feedback:()=>({content:reply})});
    assert.equal(f.feedbackRequests.length,0);f.pending[0](fail);await until(()=>idle(f),'feedback');
    assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,count);assert.equal(f.chatCalls,1);
    const req=f.feedbackRequests[0];assert.equal(req.tools,undefined);
    assert.match(req.messages.at(-1).content,new RegExp('计划'+count+'张，实际发出'+(count-Number(fail))+'张'));
    assert.doesNotMatch(JSON.stringify(req),/isolated image failure|data:image|NOT_A_REAL_KEY/);
    assert.equal(f.replies.at(-1).sender,'assistant');assert.equal(f.replies.at(-1).content,reply);
    assert.equal(f.replies.filter(m=>m.sender==='system').length,0);
    assert.equal(f.replies.filter(m=>m.type==='image').length,count-Number(fail));
  });
}
test('A8 后台反馈慢也不占用用户聊天，新消息优先，迟到的反馈不再插话',async t=>{
  const gate=Promise.withResolvers();t.after(()=>gate.resolve());
  const f=await fixture(t,{followUp:true,feedback:async()=>{await gate.promise;return {content:'旧反馈'};}});
  f.pending[0](false);
  try{
    await until(()=>f.feedbackRequests.length===1,'feedback started');
    assert.equal(f.runtime.isBusy(f.roleId),false);assert.equal(f.runtime.active,0);
    const msg=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','新问题','text',{status:'pending'})).value;
    f.runtime.enqueue(f.roleId,msg.id);
    await until(()=>f.replies.some(m=>m.content==='这句先回复。'),'new message');
    assert.match(JSON.stringify(f.ordinaryRequests[1].messages),/实际发出1张/);
  }finally{gate.resolve();}
  await until(()=>idle(f),'idle');assert.equal(f.feedbackRequests.length,1);
  assert.equal(f.chatCalls,2);assert.ok(!f.replies.some(m=>m.content==='旧反馈'));
});
test('A8 反馈服务失败不重试，不编造角色台词',async t=>{
  const f=await fixture(t,{feedback:()=>({error:503})});f.pending[0](true);
  await until(()=>idle(f),'unavailable');assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,1);
  assert.equal(f.replies.at(-1).sender,'system');assert.equal(f.replies.at(-1).content,'图片生成失败');
});

test('定时提醒只有拍照等待和失败提示时，不记为实质交付',async t=>{
  const f=await fixture(t,{reminder:true,content:''});
  f.pending[0](true);
  await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'failed photo reminder settles');
  const state=f.getState(),run=Object.values(E.data(state).runs)[0];
  assert.deepEqual(f.replies.map(m=>m.content),['我去拍一张。','图片生成失败']);
  assert.equal(run.delivered,0);assert.equal(run.deliveryDelivered||0,0);
  assert.equal(run.status,'failed');assert.equal(state.engine.jobs[0].status,'failed');
  assert.match(run.error,/isolated image failure/);
  assert.equal(state.engine.jobs[0].lastError,run.photoJobs[0].error);
  assert.equal(state.roles[0].unread,1);
});

test('multi-photo partial failure keeps the first completed image and reports the remaining failure without retrying',async t=>{
  const f=await fixture(t,{count:2,partial:true,feedback:()=>({content:'只拍成一张。'})});assert.equal(f.imageCalls,2);assert.equal(f.replies.filter(m=>m.type==='image').length,1);
  f.pending[0](true);await until(()=>idle(f),'partial photo fails');assert.equal(f.chatCalls,1);assert.equal(f.feedbackRequests.length,1);assert.equal(f.imageCalls,2);assert.equal(f.replies.filter(m=>m.type==='image').length,1);assert.equal(f.replies.at(-1).content,'只拍成一张。');
});

test('cancellation of a held photo prevents any late image or failure-message delivery',async t=>{
  const f=await fixture(t);f.runtime.cancel(f.roleId);f.pending[0](false);await until(()=>f.runtime.active===0,'cancelled photo settles');assert.equal(f.chatCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,0);assert(!f.replies.some(m=>/图片生成失败/.test(m.content)));
});

test('crash checkpoint marks a pending photo interrupted and its action unknown; restart never generates or delivers it automatically',async t=>{
  const f=await fixture(t),snapshot=f.getState();assert(Object.values(snapshot.engine.data.execution.runs).some(run=>run.photoJobs?.some(job=>job.status==='pending')));
  await f.restart(snapshot);f.pending[0](false);await delay(30);const runs=Object.values(f.getState().engine.data.execution.runs);
  assert(runs.some(run=>run.photoJobs?.some(job=>job.status==='interrupted')));assert(f.getState().engine.data.execution.actions.some(action=>action.name==='send_photo'&&action.status==='unknown'));
  assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,0);assert.equal(f.runtime.isBusy(f.roleId),false);
});

test('audit59 photo-only reply keeps image progress and sends one image without an invented or empty bubble',async t=>{
  const f=await fixture(t,{content:'',waitText:''});
  assert.deepEqual(f.replies,[]);
  assert.equal(f.runtime.chatProgress(f.roleId).operation,'image');
  f.pending[0](false);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'silent photo completes');
  assert.deepEqual(f.replies.map(item=>item.type),['image']);
  assert.equal(f.getState().messages.find(m=>m.sender==='user').status,'sent');
  assert.deepEqual([f.chatCalls,f.imageCalls],[1,1]);
});
test('multi-sentence photo waitText splits into separate bubbles before the image when segments are enabled',async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'',waitText:'要求还挺多。等着。'});
  assert.deepEqual(f.replies.filter(m=>m.type==='text').map(m=>m.content),['要求还挺多。','等着。']);
  assert.equal(f.replies.filter(m=>m.type==='image').length,0);
  f.pending[0](false);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'segmented photo completes');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'image':m.content),['要求还挺多。','等着。','image']);
});

test('第 3 站：同轮正文与拍照等待语重合时原样保留，均在照片到达前分段送达',async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'要求还挺多。等着。',waitText:'要求还挺多。等着。'});
  assert.deepEqual(f.replies.filter(m=>m.type==='text').map(m=>m.content),['要求还挺多。','等着。','要求还挺多。','等着。']);
  f.pending[0](false);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'photo completes');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'image':m.content),['要求还挺多。','等着。','要求还挺多。','等着。','image']);
});

test('拍照期间新消息先收到文字，照片最后到且只到一次',async t=>{
  const f=await fixture(t,{followUp:true});
  const msg=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','先回我这句话','text',{status:'pending'})).value;
  f.runtime.enqueue(f.roleId,msg.id);
  await until(()=>f.replies.some(m=>m.content==='这句先回复。'),'new text before photo');
  assert.equal(f.replies.filter(m=>m.type==='image').length,0);
  assert.equal(f.imageCalls,1);
  f.pending[0](false);
  await until(()=>f.replies.some(m=>m.type==='image'),'single late photo');
  assert.equal(f.replies.at(-1).type,'image');
  assert.equal(f.replies.filter(m=>m.type==='image').length,1);
});

test('两次重启后重试旧目标，未知照片不会重新生成',async t=>{
  const f=await fixture(t,{followUp:true}),first=f.getState();
  await f.restart(first);
  await f.restart(f.getState());
  const target=Object.values(E.data(f.getState()).runs)[0].targetId;
  f.mutate(s=>{const m=s.messages.find(m=>m.id===target);m.status='pending';});
  f.runtime.enqueue(f.roleId,target);
  await until(()=>!f.runtime.isBusy(f.roleId),'recovered reply');
  assert.equal(f.imageCalls,1);
  assert.equal(f.replies.filter(m=>m.type==='image').length,0);
});

test('a detached photo remains visible through the progress API and typing feed for three seconds, then clears after delivery',async t=>{
 const f=await fixture(t);
 const response=[];
 const route=require('../lib/routes/engine.cjs').create({readMeta:f.getState,runtime:f.runtime,json:(_res,code,body)=>{response.push({code,body});return body;}});
 const status=await route.getEngineChatProgress({},new URL('https://pipi.test/api/engine/chat-progress?roleId='+f.roleId));
 assert.equal(response[0].code,200);assert.equal(status.phase,'media');assert.equal(status.operation,'image');assert.equal(status.typing,false);assert.equal(status.slow,false);assert.ok(Number.isFinite(status.startedAt));
 assert(f.runtime.typingState().some(row=>row.roleId===f.roleId&&row.phase==='media'&&row.operation==='image'&&row.typing===false));
 assert(f.events.some(row=>row.event==='typing'&&row.payload.roleId===f.roleId&&row.payload.phase==='media'&&row.payload.operation==='image'));
 await delay(3050);const again=f.runtime.chatProgress(f.roleId);assert.equal(again.startedAt,status.startedAt);assert.equal(again.phase,'media');
 f.pending[0](false);await until(()=>!f.photoBusy&&f.runtime.chatProgress(f.roleId).phase===null,'photo progress clears after delivery');
 assert.equal(f.replies.filter(row=>row.type==='image').length,1);assert.equal(f.events.at(-1).payload.phase,null);
 assert.equal(f.events.at(-1).lastMessage,f.replies.at(-1).content);
});
test('photo failure clears progress immediately and the response arrives in the background',async t=>{
 const f=await fixture(t);assert.equal(f.runtime.chatProgress(f.roleId).phase,'media');f.pending[0](true);
 await until(()=>!f.photoBusy&&f.runtime.chatProgress(f.roleId).phase===null,'failed photo clears progress');
 assert.equal(f.events.at(-1).payload.phase,null);
 await until(()=>idle(f),'standalone feedback');assert.equal(f.replies.at(-1).content,'这次没拍成。');
});
test('a new chat reply takes progress priority while a detached photo continues and resumes photo progress afterwards',async t=>{
 const f=await fixture(t,{followUp:true,holdFollowUp:true});const photoStartedAt=f.runtime.chatProgress(f.roleId).startedAt;
 const message=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','先回我这句话','text',{status:'pending'})).value;f.runtime.enqueue(f.roleId,message.id);
 await until(()=>f.chatCalls===2&&f.runtime.chatProgress(f.roleId).phase==='model','new reply owns progress');
 assert.equal(f.runtime.chatProgress(f.roleId).typing,false);assert.equal(f.imageCalls,1);assert.equal(f.photoBusy,true);
 f.releaseFollowUp();await until(()=>f.replies.some(row=>row.content==='这句先回复。')&&!f.runtime.isBusy(f.roleId),'new reply delivered');
 assert.equal(f.runtime.chatProgress(f.roleId).phase,'media');assert.equal(f.runtime.chatProgress(f.roleId).startedAt,photoStartedAt);
 f.pending[0](false);await until(()=>!f.photoBusy&&f.runtime.chatProgress(f.roleId).phase===null,'late photo delivered');
 assert.equal(f.replies.filter(row=>row.type==='image').length,1);
});
test('canceling a detached photo immediately clears its feed state and prevents a late image',async t=>{
 const f=await fixture(t);assert.equal(f.runtime.chatProgress(f.roleId).phase,'media');f.runtime.cancel(f.roleId);
 assert.equal(f.runtime.chatProgress(f.roleId).phase,null);assert.equal(f.events.at(-1).payload.phase,null);
 f.pending[0](false);await until(()=>!f.photoBusy||f.runtime.typingState().length===0,'cancelled photo settles');
 assert.equal(f.replies.filter(row=>row.type==='image').length,0);
});
test('closing the server clears an outstanding detached photo progress snapshot',async t=>{
 const f=await fixture(t);assert.equal(f.runtime.chatProgress(f.roleId).phase,'media');
 await f.restart(f.getState());assert.equal(f.runtime.chatProgress(f.roleId).phase,null);assert.equal(f.runtime.typingState().length,0);
});

test('取消独立照片后再重启，不回填失败提示，也不把正常用户消息标为待重试',async t=>{
  const f=await fixture(t);
  f.runtime.cancel(f.roleId);
  const snapshot=f.getState();
  await f.restart(snapshot);
  const state=f.getState(),run=Object.values(E.data(state).runs)[0];
  assert.equal(state.messages.find(m=>m.sender==='user').status,'sent');
  assert.equal(run.resumeDelivery,undefined);
  assert(!E.pendingDelivery(run));
  assert.equal(Object.values(E.data(snapshot).runs)[0].photoJobs[0].status,'interrupted');
  assert.equal(E.data(snapshot).actions.find(a=>a.name==='send_photo').status,'unknown');
  assert.equal(f.imageCalls,1);
});

test('换绑人设时停止对应的独立照片，不让旧请求继续占用后台和进度',async t=>{
  const f=await fixture(t);
  f.mutate(s=>{
    const friend=S.role(s,f.roleId);
    S.apply(s,'rolePersona.save',{name:'新的角色',prompt:'新身份'});
    S.apply(s,'rolePersona.bind',{id:s.rolePersonas.at(-1).id,changes:[{roleId:friend.id,expectedPersonaId:friend.rolePersonaId,selected:true}]});
  });
  f.runtime.checkChatPersonas(f.getState());
  assert.equal(f.runtime.chatProgress(f.roleId).phase,null);
  assert.equal(f.photoBusy,false);
  f.pending[0](false);
  await until(()=>!f.runtime.backgroundBusy,'old image aborted');
  assert.deepEqual(f.replies.map(m=>m.type),['text','text']);
});

test('同一好友删除正在生成的提醒，不取消上一轮独立聊天照片',async t=>{
  const f=await fixture(t,{followUp:true,holdFollowUp:true});
  const scheduler=require('../lib/engine/scheduler.cjs');
  const job=f.mutate(s=>{
    R.apply(s,'outreach',{quietHoursEnabled:false});
    const row=scheduler.add(s,f.roleId,{note:'提醒回顾记录',userRequested:false,schedule:{type:'once',at:Date.now()+60000}});
    row.status='running';
    return row;
  }).value;
  assert(f.runtime.initiate(f.roleId,{instruction:job.note,kind:'reminder',jobId:job.id}));
  await until(()=>f.chatCalls===2,'reminder waiting');
  f.mutate(s=>scheduler.remove(s,f.roleId,job.id));
  f.runtime.cancelJob(job.id);
  f.releaseFollowUp();
  assert.equal(f.runtime.chatProgress(f.roleId).operation,'image');
  f.pending[0](false);
  await until(()=>!f.photoBusy,'original photo completes');
  assert.equal(f.replies.filter(m=>m.type==='image').length,1);
  assert(!f.replies.some(m=>m.content==='这句先回复。'));
  assert.equal(f.imageCalls,1);
});
test('新来信中断提醒自己的拍摄时及时结束旧照片，后续重启不补发旧失败通知',async t=>{
  const f=await fixture(t,{reminder:true,followUp:true});
  const user=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','继续聊天','text',{status:'pending'})).value;
  f.runtime.enqueue(f.roleId,user.id);
  await until(()=>!f.runtime.isBusy(f.roleId),'new reply completed');
  assert.equal(f.photoBusy,false);
  const state=f.getState();
  assert.equal(E.data(state).actions.find(a=>a.name==='send_photo').status,'unknown');
  assert.equal(state.messages.find(m=>m.id===user.id).status,'sent');
  await f.restart(state);
  assert(!Object.values(E.data(f.getState()).runs).some(run=>run.deliveryItems?.some(item=>item.source==='photo-error')));
  assert.equal(f.imageCalls,1);
});
