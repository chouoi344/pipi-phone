'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const M=require('../lib/engine/modules/life-moments.cjs'),S=require('../lib/state.cjs');
const MemoryStore=require('../lib/engine/memory-store.cjs');
function setup(){const s=S.initial();s.roles=[{id:'r',name:'测试',prompt:'独立生活',permissions:{},stickers:[]}];s.moments=[];s.messages=[];require('../lib/engine/registry.cjs').defaults(s);const at=Date.now();const cur={day:'2026-11-17',version:'v1',phone:'free',currentSlot:{startAt:at-60000,endAt:at+3600000,activity:'散步',scene:'公园',restType:'none'},mood:'平静'};const ctx={getState:()=>s,mutate:fn=>({value:fn(s)}),roleId:'r',now:at,clock:()=>at,scheduleSnapshot:()=>cur,modelApi:{call:async()=>({message:JSON.stringify({skip:false,text:'出来走走。'})})}};return {s,ctx,cur};}
test('独立开关默认开启，保存关闭后不发布，并校验每日上限',async()=>{
 const {s,ctx}=setup();
 assert.deepEqual(M.view(s,'r').settings,{enabled:true,mode:'schedule',dailyMax:2,useChat:true,useMemory:true});
 assert.throws(()=>M.saveRoleSettings(s,'r',{dailyMax:-1}));
 M.saveRoleSettings(s,'r',{enabled:false});
 assert.equal((await M.runNow(ctx)).status,'disabled');
 assert.equal(M.view(s,'r').settings.enabled,false);
 assert.equal(s.moments.length,0);
});
test('一次机会只发布一次，聊天和记忆默认参考且可以分别关掉',async()=>{
 for(const [useChat,useMemory] of [[true,true],[true,false],[false,true],[false,false]]){
  const {s,ctx}=setup();
  const source=S.message(s,s.roles[0],'user','CHAT_MARKER','text');
  MemoryStore.upsertCard(null,s,'r',{id:'sample',content:'MEMORY_MARKER',origin:'auto',sourceMessageIds:[source.id]});
  if(!useChat||!useMemory)M.saveRoleSettings(s,'r',{useChat,useMemory});
  ctx.modelApi.call=async(_s,req)=>{
   const text=JSON.stringify(req.messages);
   assert.equal(text.includes('CHAT_MARKER'),useChat);
   assert.equal(text.includes('MEMORY_MARKER'),useMemory);
   const {optional}=JSON.parse(req.messages[1].content);
   assert.deepEqual(optional.chat,useChat?[{speaker:'user',text:'CHAT_MARKER'}]:undefined);
   assert.deepEqual(optional.memory,useMemory?['MEMORY_MARKER']:undefined);
   return {message:'{"skip":false,"text":"出来走走。"}'};
  };
  assert.equal((await M.runNow(ctx)).status,'published');
  await M.runNow(ctx);
  assert.equal(s.moments.length,1);
  assert.equal(Object.values(s.engine.data.lifeMoments.records.r)[0].momentId,s.moments[0].id);
 }
});
test('自动发圈开启记忆时只参考有聊天来源的自动记忆，排除手写、导入和无来源记忆',async()=>{
 for(const origin of [undefined,'manual','livingmemory_import','auto']){
  const {s,ctx}=setup();
  M.saveRoleSettings(s,'r',{useChat:false,useMemory:true});
  const source=S.message(s,s.roles[0],'user','公园的玉兰开了','text');
  const privateCard={id:'private',roleId:'r',content:'PRIVATE_MARKER',createdAt:ctx.now};
  if(!origin)s.memories.push(privateCard);
  else MemoryStore.upsertCard(null,s,'r',{...privateCard,origin,sourceMessageIds:origin==='manual'?[source.id]:[]});
  MemoryStore.upsertCard(null,s,'r',{id:'linked',content:'公园玉兰花开',origin:'auto',sourceMessageIds:[source.id]});
  ctx.modelApi.call=async(_s,{messages})=>{
   assert.deepEqual(JSON.parse(messages[1].content).optional,{memory:['公园玉兰花开']},origin||'legacy');
   assert.doesNotMatch(JSON.stringify(messages),/PRIVATE_MARKER/);
   return {message:'{"skip":false,"text":"出来走走。"}'};
  };
  assert.equal((await M.runNow(ctx)).status,'published');
 }
});
test('模型可跳过，日程版本变更阻止发布',async()=>{const a=setup();a.ctx.modelApi.call=async()=>({message:'{"skip":true}'});assert.equal((await M.runNow(a.ctx)).status,'skipped');assert.equal(a.s.moments.length,0);const b=setup();b.ctx.modelApi.call=async()=>{b.cur.version='v2';return {message:'{"skip":false,"text":"散步"}'};};await assert.rejects(M.runNow(b.ctx),/失效/);assert.equal(b.s.moments.length,0);});
test('生图失败终止本次机会不重复提交，且配置识图模型时不再额外转述改写',async()=>{
  const models=require('../lib/engine/models.cjs');
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWOo3N0EAANnAbeYQuZCAAAAAElFTkSuQmCC';
  const configure=s=>{
    const ai=models.sanitize(s.settings.ai);
    models.save(s,{
      sources:[...ai.sources,{id:'fixture-image',name:'模拟生图',kind:'image',baseUrl:'https://image.invalid/v1',key:'ISOLATED_IMAGE_TEST_KEY'},{id:'fixture-caption',name:'模拟图片转述',baseUrl:'https://isolated.invalid/v1',key:'ISOLATED_CAPTION_TEST_KEY'}],
      models:[
        {id:'fixture-caption',sourceId:'fixture-caption',kind:'chat',model:'fixture-caption',capabilities:['text','image']},
        {id:'fixture-image',sourceId:'fixture-image',kind:'image',model:'fixture-image',capabilities:[]}
      ],
      assign:{...ai.assign,chat:'fixture-caption',caption:'fixture-caption',image:'fixture-image'}
    });
    assert.equal(M.hasReadyImageModel(s),true);
  };
  {
    const {s,ctx}=setup();
    configure(s);
    const calls=[];
    ctx.clock=()=>ctx.now;
    ctx.generateRolePhoto=async(_s,_role,options)=>{
      calls.push('image');
      assert.equal(options.prompt,'公园树木');
      throw Error('生图失败');
    };
    ctx.modelApi.call=async(state,req)=>{
      calls.push(req.purpose);
      assert.equal(models.resolve(state,req.purpose,req).id,'fixture-caption');
      return {message:'{"skip":false,"text":"散步","imagePrompt":"公园树木"}'};
    };
    await assert.rejects(M.runNow(ctx),/生图失败/);
    assert.deepEqual(calls,['chat','image']);
    assert.equal(s.moments.length,0);
    assert.equal(s.engine.data.selfie?.photos?.r?.length||0,0);
    const [draft]=Object.values(s.engine.data.lifeMoments.records.r);
    assert.equal(draft.retryAt,undefined);
    ctx.now+=600000;
    assert.equal((await M.runNow(ctx)).status,'failed');
    assert.deepEqual(calls,['chat','image']);
    assert.equal(s.moments.length,0);
    assert.equal(s.messages.length,0);
  }
  {
    const {s,ctx}=setup();
    configure(s);
    const calls=[];
    ctx.clock=()=>ctx.now;
    ctx.generateRolePhoto=async(_s,_role,options)=>{
      calls.push('image');
      assert.equal(options.prompt,'公园树木');
      return [{image}];
    };
    ctx.modelApi.call=async(state,req)=>{
      calls.push(req.purpose);
      assert.equal(req.purpose,'chat');
      assert.equal(models.resolve(state,req.purpose,req).id,'fixture-caption');
      return {message:'{"skip":false,"text":"散步","imagePrompt":"公园树木"}'};
    };
    assert.equal((await M.runNow(ctx)).status,'published');
    assert.deepEqual(calls,['chat','image']);
    assert.equal(s.moments.length,1);
    assert.equal(s.moments[0].content,'散步');
    assert.deepEqual(s.moments[0].images,[image]);
  }
});
test('同一次分享机会终止后重启不重复，下一机会独立',async()=>{
  const {s,ctx}=setup();
  ctx.clock=()=>ctx.now;
  ctx.modelApi.call=async()=>{throw Error('模拟聊天失败');};
  await assert.rejects(M.runNow(ctx),/模拟聊天失败/);
  ctx.now+=300001;
  s.engine.data=JSON.parse(JSON.stringify(s.engine.data));
  assert.equal((await M.runNow(ctx)).status,'failed');
  assert.equal(Object.values(s.engine.data.lifeMoments.records.r)[0].attempts,1);
  ctx.scheduleSnapshot().currentSlot.activity='画画';
  ctx.modelApi.call=async()=>({message:'{"skip":false,"text":"画了棵树。"}'});
  assert.equal((await M.runNow(ctx)).status,'published');
});
test('发布前好友权限变更阻止发出',async()=>{const {s,ctx}=setup();ctx.modelApi.call=async()=>{s.roles[0].permissions.onlyChat=true;return {message:'{"skip":false,"text":"散步"}'};};await assert.rejects(M.runNow(ctx),/仅聊天/);assert.equal(s.moments.length,0);});
test('禁用生图时只发表文字，隐藏好友动态时不调用模型',async()=>{
 const a=setup();a.s.settings.modules.actions={allowImages:false};
 a.ctx.modelApi.call=async()=>({message:'{"skip":false,"text":"散步","imagePrompt":"树木"}'});
 let images=0;a.ctx.generateRolePhoto=async()=>{images++;return [];};
 assert.equal((await M.runNow(a.ctx)).status,'published');
 assert.equal(images,0);
 assert.deepEqual(a.s.moments.map(m=>[m.content,m.images]),[['散步',[]]]);
 const b=setup();b.s.roles[0].permissions.hideTheirMoments=true;
 b.ctx.modelApi.call=async()=>assert.fail('不应调用模型');
 await assert.rejects(M.runNow(b.ctx),/不可发布/);
});
test('用户评论按ID去重，每空闲段最多两次自主回应',async()=>{const {s,ctx}=setup();s.moments=[{id:'m',authorId:'r',content:'散步',visibility:'all',createdAt:ctx.now,images:[],likes:[],mentions:[],comments:[1,2,3].map(i=>({id:'c'+i,authorId:'me',content:'真好'+i}))}];ctx.modelApi.call=async()=>({message:'{"skip":false,"text":"嗯，今天很舒服。"}'});await M.respondComments(ctx);await M.respondComments(ctx);await M.respondComments(ctx);assert.equal(s.moments[0].comments.filter(x=>x.authorId==='r').length,2);assert.equal(Object.keys(s.engine.data.lifeMoments.comments.r).length,2);});

test('绑定人设用于分享和评论，人设切换与私聊选材关闭取消旧机会',async()=>{const a=setup();a.s.rolePersonas=[{id:'persona',prompt:'BOUND_PERSONA'}];a.s.roles[0].rolePersonaId='persona';a.s.roles[0].prompt='OBSOLETE_PERSONA';a.ctx.modelApi.call=async(_s,req)=>{const text=JSON.stringify(req.messages);assert.ok(text.includes('BOUND_PERSONA'));assert.ok(!text.includes('OBSOLETE_PERSONA'));assert.equal(req.purpose,'chat');return {message:'{"skip":false,"text":"散步。"}'};};await M.runNow(a.ctx);a.s.moments[0].comments.push({id:'c',authorId:'me',content:'好天气'});await M.respondComments(a.ctx);assert.equal(a.s.moments[0].comments.length,2);const b=setup();b.ctx.modelApi.call=async()=>{b.s.roles[0].prompt='新的人设';return {message:'{"skip":false,"text":"散步。"}'};};await assert.rejects(M.runNow(b.ctx),/失效/);const c=setup();M.saveRoleSettings(c.s,'r',{useChat:true});c.ctx.modelApi.call=async()=>{M.saveRoleSettings(c.s,'r',{useChat:false});return {message:'{"skip":false,"text":"散步。"}'};};await assert.rejects(M.runNow(c.ctx),/失效/);});
test('分享及评论实际走全局主模型及fallback，忽略好友旧modelId',async t=>{const http=require('node:http'),Models=require('../lib/engine/models.cjs'),{s,ctx}=setup(),requests=[];const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';t.after(()=>{if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;});const server=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));requests.push(body.model);res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:body.model==='main'?'invalid JSON':'{"skip":false,"text":"天气不错。"}'}}]}));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));Models.migrate(s);Models.save(s,{sources:[...Models.sanitize(s.settings.ai).sources,{id:'isolated',name:'隔离',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'ISOLATED_TEST_ONLY',builtin:false}],models:['main','backup'].map(id=>({id,sourceId:'isolated',model:id,kind:'chat',capabilities:['text'],maxContextTokens:32000,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{}})),assign:{chat:'main',chatFallbacks:['backup']}});s.roles[0].modelId='OBSOLETE_MODEL';delete ctx.modelApi;const usages=[];ctx.onUsage=u=>usages.push(u);assert.equal((await M.runNow(ctx)).status,'published');s.moments[0].comments.push({id:'comment',authorId:'me',content:'看起来真好'});await M.respondComments(ctx);assert.deepEqual(requests,['main','backup','main','backup']);assert.equal(s.moments[0].comments.length,2);assert.equal(usages.length,4);});
