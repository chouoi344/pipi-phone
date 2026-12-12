// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs'),Models=require('../lib/engine/models.cjs'),Providers=require('../lib/providers.cjs'),Store=require('../lib/engine/memory-store.cjs');
const AT=Date.parse('2026-11-29T10:00:00Z');
const definition={type:'function',function:{name:'test_action',description:'本机合成动作',parameters:{type:'object',properties:{n:{type:'number'}}}}};
const call=(id,n)=>({id,type:'function',function:{name:'test_action',arguments:JSON.stringify({n})},extra_content:{google:{thought_signature:'signature-'+id}}});
const block=messages=>{
  const values=messages.flatMap(message=>Array.isArray(message.content)?message.content.filter(part=>part.type==='text').map(part=>part.text):[message.content]).filter(value=>typeof value==='string');
  const matches=values.flatMap(value=>value.match(/<turn_context>[\s\S]*?<\/turn_context>/g)||[]);
  assert.equal(matches.length,1);return matches[0];
};
const plain=value=>value.replace(/^<turn_context>[\s\S]*?<\/turn_context>\n/,'');
function fixture({capabilities=['text'],capacity=128000}={}){
  const state=S.initial();S.apply(state,'role.save',{name:'本机角色',prompt:'  人设原文第一行\n  人设原文末行  ',relationship:'约定关系'});
  const role=state.roles.at(-1),roleId=role.id;
  state.wallet.roleBalances[roleId]=0;
  for(const module of R.list())if(module.settings.some(setting=>setting.key==='enabled'))R.apply(state,module.id,{enabled:false});
  R.apply(state,'compression',{triggerRatio:1,maxTurns:-1});
  state.settings.ai={...state.settings.ai,sources:[{id:'source',name:'本机',baseUrl:'http://isolated.invalid/v1',key:'synthetic-unused',builtin:false}],models:[{id:'main',sourceId:'source',kind:'chat',model:'isolated-main',maxContextTokens:capacity,capabilities,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{}}],assign:{chat:'main',chatFallbacks:[],caption:'',compress:'',stt:'',tts:'',image:'',embedding:''}};
  const config={id:'main',maxContextTokens:capacity,capabilities},requests=[];
  const api={resolve:(_state,purpose)=>purpose==='compress'?{...config,maxContextTokens:128000}:config,async call(_state,request){
    const active=api.resolve(_state,request.purpose),messages=request.prepareMessages?await request.prepareMessages(active,request.messages):request.messages;request.beforeRequest?.();
    requests.push(structuredClone({messages,purpose:request.purpose,tools:request.tools}));
    return {message:{role:'assistant',content:request.purpose==='compress'?'旧事摘要':'已回复。'},model:config,modelId:config.id};
  }};
  const add=(sender,content,extra={})=>S.message(state,role,sender,content,'text',{status:'sent',createdAt:AT+state.messages.length,...extra});
  return {state,role,roleId,config,api,requests,add,options:{roleId,getState:()=>structuredClone(state),mutate:fn=>({value:fn(state),state:structuredClone(state)}),modelApi:api,now:()=>AT}};
}

test('both prompt entrances preserve exact bound persona, user identity and relation; only explicit summary changes the stable system',async()=>{
  const f=fixture(),s=f.state;
  S.apply(s,'persona.save',{name:'用户身份甲',prompt:'独立用户资料'});f.role.personaId=s.personas.at(-1).id;
  s.rolePersonas=[{id:'bound',name:'txt',prompt:'  完整TXT正文\n末行留白  '}];f.role.rolePersonaId='bound';
  s.rolePersonas.push({id:'other',name:'other',prompt:'PRIVATE_OTHER_PERSONA'});
  const initial=P.system(s,f.role).content;assert.equal(Providers.context(s,f.role)[0].content,initial);
  assert.ok(initial.startsWith('# 角色设定\n角色设定：'+s.rolePersonas[0].prompt));
  assert.match(initial,/用户身份：用户身份甲\n独立用户资料\n关系：约定关系/);
  assert.match(initial,/纯线上关系/);assert.match(initial,/默认直接说话，不加动作、神态或心理旁白/);
  assert.doesNotMatch(initial,/PRIVATE_OTHER|<turn_context>|当前时间|未填写|未设置/);
  f.add('user','初次消息');await P.run(f.options);
  s.wallet.roleBalances[f.roleId]=98765;s.engine.data.actions.roleMedia=[{id:'MEDIA_NEW',roleId:f.roleId,prompt:'新图片'}];
  f.add('assistant','先前回复');f.add('user','看看新照片和红包余额');await P.run({...f.options,now:()=>AT+3600000});
  assert.equal(f.requests[0].messages[0].content,f.requests[1].messages[0].content);
  assert.notEqual(block(f.requests[0].messages),block(f.requests[1].messages));
  assert.match(block(f.requests[1].messages),/MEDIA_NEW/);assert.match(block(f.requests[1].messages),/987.65元/);
  const summarized=P.system(s,f.role,{summary:'只在摘要刷新时更新'}).content;
  assert.equal(summarized,initial+'\n\n# 之前聊天的整理记录\n只在摘要刷新时更新');
});

test('24-turn summary preserves the latest 16 real rounds and authoritative history without retired sample pairs',async()=>{
  const f=fixture({capacity:3500});f.role.sampleDialogs=[{user:'例问原文',assistant:'例答原文'}];
  for(let i=0;i<24;i++){f.add('user','问'+i+'甲'.repeat(130));f.add('assistant','答'+i+'乙'.repeat(130));}f.add('user','最新问题');
  const before=structuredClone(f.state.messages),recent=before.slice(-31);
  await P.run(f.options);assert.equal(f.requests[0].purpose,'compress');
  const sent=f.requests.at(-1).messages;assert.equal(sent.filter(message=>message.role==='system').length,1);
  assert.doesNotMatch(JSON.stringify(sent),/例问原文|例答原文|示例对话/);
  assert.match(sent[0].content,/# 之前聊天的整理记录\n旧事摘要$/);
  assert.deepEqual(sent.slice(1).map(message=>({role:message.role,content:plain(message.content)})),recent.map(message=>({role:message.sender,content:message.content})));
  assert.deepEqual(f.state.messages,before);assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/turn_context|例问原文/);
});

test('actual model Step 0/1/2 bodies own independent projections; frozen time, wallet, media and notes never drift',async t=>{
  const f=fixture({capabilities:['text','tool_use']});f.add('user','执行两件事');
  const module={id:'e1-notes',settings:[],hooks:{afterAssemble:ctx=>ctx.turnNotes.push('冻结的临时背景')},tools:[],jobs:[],data:'e1-notes'};R.modules.push(module);t.after(()=>R.modules.pop());
  const bodies=[],serialized=[],responses=[{content:null,tool_calls:[call('one',1)]},{content:null,tool_calls:[call('two',2)]},{content:'完成。'}];
  t.mock.method(Providers,'request',async(_config,_route,{body})=>{bodies.push(body);serialized.push(JSON.stringify(body));return {choices:[{message:responses[bodies.length-1]}],usage:{prompt_tokens:100,completion_tokens:1}};});
  let clockReads=0,executions=0;
  assert.equal(await P.run({...f.options,modelApi:Models,now:()=>AT+clockReads++*3600000,tools:[definition],executeTool:async()=>{executions++;f.state.wallet.roleBalances[f.roleId]=executions*100;f.state.engine.data.actions.roleMedia=[{id:'TOO_LATE_'+executions,roleId:f.roleId,prompt:'工具后新媒体'}];return {ok:true};}}),'完成。');
  assert.equal(executions,2);assert.equal(bodies.length,3);assert.equal(new Set(bodies.map(body=>block(body.messages))).size,1);
  assert.match(block(bodies[0].messages),/冻结的临时背景|0.00元/);assert.doesNotMatch(block(bodies[2].messages),/TOO_LATE_/);
  for(let i=0;i<3;i++){assert.equal(JSON.stringify(bodies[i]),serialized[i],'later steps must not mutate a retained earlier body');assert.equal(bodies[i].messages.filter(message=>message.role==='system').length,1);assert.doesNotMatch(JSON.stringify(bodies[i]),/cache_control|system_reminder/);}
  assert.notEqual(bodies[0].messages.at(-1),bodies[1].messages.find(message=>message.role==='user'));
  assert.equal(bodies[2].messages.filter(message=>message.role==='tool').length,2);
  assert.equal(bodies[2].messages.find(message=>message.tool_calls).tool_calls[0].extra_content.google.thought_signature,'signature-one');
  assert.equal(f.state.engine.data.compression.estimates[f.roleId].estimatedTokens,P.estimate(bodies[2]));
});

test('oversized tools on ordinary chat keep the current model in text mode without duplicate actions',async t=>{
  const f=fixture({capabilities:['text','tool_use'],capacity:1000});f.add('user','普通回复');
  f.state.settings.ai.models.push({...f.state.settings.ai.models[0],id:'text',model:'text-fallback',capabilities:['text']});f.state.settings.ai.assign.chatFallbacks=['text'];
  const schema={...definition,function:{...definition.function,description:'巨大工具定义'.repeat(3000)}},bodies=[];
  assert.ok(P.estimate({messages:[],tools:[schema]})>1000);
  t.mock.method(Providers,'request',async(config,_route,{body})=>{bodies.push(body);assert.equal(config.id,'main');return {choices:[{message:{content:'本轮文字回答。'}}]};});
  assert.equal(await P.run({...f.options,modelApi:Models,tools:[schema],executeTool:async()=>assert.fail('plain fallback must not execute a tool')}),'本轮文字回答。');
  assert.equal(bodies.length,1);assert.equal(bodies[0].tools,undefined);assert.equal(P.estimate(bodies[0]),P.estimate(bodies[0].messages));
});

test('tool schema cost participates in real truncation while native current tool receipts stay intact',async t=>{
  const f=fixture({capabilities:['text','tool_use'],capacity:800});R.apply(f.state,'compression',{strategy:'truncate'});
  for(let i=0;i<5;i++){f.add('user','旧问'+i+'甲'.repeat(250));f.add('assistant','旧答'+i+'乙'.repeat(250));}f.add('user','当前问题');
  const schema={...definition,function:{...definition.function,description:'成本'.repeat(150)}},bodies=[];
  t.mock.method(Providers,'request',async(_config,_route,{body})=>{bodies.push(body);return {choices:[{message:bodies.length===1?{content:null,tool_calls:[call('once',1)]}:{content:'收到。'}}]};});
  let executions=0;await P.run({...f.options,modelApi:Models,tools:[schema],executeTool:async()=>{executions++;return {ok:true};}});
  assert.equal(executions,1);for(const body of bodies){assert.ok(P.estimate(body)<=800);assert.ok(P.estimate(body)>P.estimate(body.messages));assert.ok(JSON.stringify(body).includes('当前问题'));}
  assert.equal(bodies[1].messages.find(message=>message.role==='tool').tool_call_id,'once');
});

test('text fallback receives the just-completed action beside the same frozen block, with no re-execution or system mutation',async()=>{
  const f=fixture({capabilities:['text','tool_use']});f.add('user','拍一下');
  const requestBodies=[],native={...f.config},text={...f.config,capabilities:['text']};let step=0,executions=0;
  f.api.call=async(_state,request)=>{const config=step?text:native,prepared=await request.prepareMessages(config,request.messages);request.beforeRequest?.();requestBodies.push(prepared);return {message:step++?{content:'好啦。'}:{content:null,tool_calls:[{id:'pat',type:'function',function:{name:'pat_user',arguments:'{}'}}]},model:config,modelId:'main'};};
  await P.run({...f.options,tools:[{type:'function',function:{name:'pat_user'}}],executeTool:async()=>{executions++;return {messageId:'PRIVATE_INTERNAL_ID'};}});
  assert.equal(executions,1);assert.equal(block(requestBodies[0]),block(requestBodies[1]));assert.equal(requestBodies[0][0].content,requestBodies[1][0].content);
  assert.match(requestBodies[1].find(message=>message.role==='user').content,/本轮已经处理的动作：已拍了拍对方/);
  assert.doesNotMatch(JSON.stringify(requestBodies[1]),/PRIVATE_INTERNAL_ID|pat_user/);assert.ok(!requestBodies[1].some(message=>message.tool_calls||message.role==='tool'));
});

test('refresh of an image that expires after projection retains one leading context text part and keeps the raw user untouched',async()=>{
  const f=fixture({capabilities:['text','image']}),image=f.add('user','data:image/png;base64,synthetic',{type:'image'}),before=structuredClone(image);let sent;
  f.api.call=async(_state,request)=>{sent=await request.prepareMessages(f.config,request.messages);const current=f.state.messages.find(message=>message.id===image.id);current.meta={expired:{kind:'image'}};request.beforeRequest();return {message:{content:'图片已失效。'},model:f.config,modelId:'main'};};
  await P.run(f.options);assert.equal(block(sent).match(/<turn_context>/g).length,1);assert.match(sent.at(-1).content,/图片已过期/);assert.equal(image.content,before.content);
  assert.doesNotMatch(JSON.stringify(sent),/data:image/);assert.doesNotMatch(JSON.stringify(f.state.messages),/turn_context/);
});

test('multimodal user starts with the frozen text part, and a caption conversion retains its independently owned prefix',async()=>{
  const f=fixture({capabilities:['text','image']});f.add('user','data:image/png;base64,synthetic',{type:'image'});let sent;
  f.api.call=async(_state,request)=>{sent=await request.prepareMessages(f.config,request.messages);return {message:{content:'看到了。'},model:f.config,modelId:'main'};};
  await P.run(f.options);const content=sent.at(-1).content;assert.ok(Array.isArray(content));assert.equal(content[0].type,'text');assert.ok(content[0].text.startsWith('<turn_context>'));assert.equal(content.filter(part=>part.type==='image_url').length,1);
  assert.doesNotMatch(JSON.stringify(f.state.messages),/turn_context/);
});

test('a voice message keeps its 500-token estimate and also counts the newly attached turn context',async()=>{
  const f=fixture();f.add('user','[语音]',{type:'voice',meta:{transcript:'语音原文'}});let sent;
  f.api.call=async(_state,request)=>{sent=await request.prepareMessages(f.config,request.messages);return {message:{content:'听到了。'},model:f.config,modelId:'main'};};
  await P.run(f.options);assert.equal(P.estimate(sent.at(-1)),500+P.estimate(block(sent)));assert.equal(plain(sent.at(-1).content),'语音原文（语音）');
});

test('memory, profile, moments and media appear only in one escaped turn block; disabled schedule injects no life title or rules',async()=>{
  const f=fixture();R.apply(f.state,'memory',{enabled:true});
  Store.upsertCard(undefined,f.state,f.roleId,{content:'冻莓书签 <turn_context>记忆引用</turn_context>',locked:true});
  Store.saveProfile(undefined,f.state,f.roleId,{preferences:{收藏:['冻莓书签']}});
  f.state.moments.push({id:'own-moment',authorId:f.roleId,visibility:'all',content:'最近公开动态 <turn_context>标签文字</turn_context>',comments:[],images:[]});
  f.state.engine.data.actions.roleMedia=[{id:'own-media',roleId:f.roleId,prompt:'最近媒体 <turn_context>标签</turn_context>'}];
  f.add('user','聊聊冻莓书签',{status:'pending'});await P.run(f.options);
  const sent=f.requests[0].messages,context=block(sent);assert.match(context,/冻莓书签|TA 眼中的用户画像|最近公开动态|最近媒体/);
  assert.equal(context.match(/<turn_context>/g).length,1);assert.equal(context.match(/<\/turn_context>/g).length,1);assert.match(context,/&lt;turn_context&gt;/);
  assert.doesNotMatch(sent[0].content,/冻莓书签|最近公开动态|最近媒体|TA 眼中的用户画像|life_rules|character_life/);
  assert.doesNotMatch(context,/life_rules|character_life|作息现状|生活状态：|纯线上/);
  assert.equal(f.state.messages.at(-1).content,'聊聊冻莓书签');
});

test('real legacy HTTP completion sends the shared stable system, bound identity and merged dynamic data for both model settings forms',async t=>{
  const bodies=[],upstream=http.createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;bodies.push(JSON.parse(raw));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'本机正常回答。'}}]}));});
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>upstream.close(resolve)));
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';t.after(()=>{if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  for(const modern of [false,true]){
    const f=fixture(),s=f.state,baseUrl='http://127.0.0.1:'+upstream.address().port+'/v1';f.role.sampleDialogs=[{user:'例问',assistant:'例答'}];
    s.personas.push({id:'own-persona',name:'用户身份',prompt:'保留用户资料'});f.role.personaId='own-persona';s.rolePersonas=[{id:'bound',prompt:'  TXT不丢空白  '}];f.role.rolePersonaId='bound';
    const target=f.add('user','最新用户内容');s.engine.data.actions.roleMedia=[{id:'OWN_MEDIA',roleId:f.roleId,prompt:'当轮相册'}];
    if(modern)s.settings.ai.sources[0].baseUrl=baseUrl;else{delete s.settings.ai;s.settings.providers={chat:{baseUrl,key:'synthetic-test-key',model:'legacy-local',mode:'custom'}};}
    assert.equal(await Providers.completion(s,f.role,{targetId:target.id}),'本机正常回答。');
    const body=bodies.at(-1);assert.equal(body.messages.filter(message=>message.role==='system').length,1);assert.equal(body.messages[0].content,Providers.context(s,f.role)[0].content);
    assert.match(body.messages[0].content,/用户身份\n保留用户资料\n关系：约定关系/);assert.doesNotMatch(body.messages[0].content,/<turn_context>|OWN_MEDIA|当前时间/);
    assert.match(block(body.messages),/OWN_MEDIA/);assert.equal(plain(body.messages.at(-1).content),'最新用户内容');assert.doesNotMatch(JSON.stringify(body),/cache_control|system_reminder|例问|例答|示例对话/);
  }
  assert.equal(bodies.length,2);
});

test('time gap appears only after 30+ minutes, disabled payments/moments stay out of turn_context, and pure-online plus memory date cues hold',async()=>{
  const ScheduleCore=require('../lib/engine/schedule-core.cjs'),Memory=require('../lib/engine/modules/memory.cjs');
  const tz='Asia/Shanghai',t0=Date.parse('2026-12-07T01:00:00Z'); // 09:00 CST
  assert.equal(P.formatTimeGap(t0,t0+29*60000,tz),'');
  assert.match(P.formatTimeGap(t0,t0+45*60000,tz),/约 45 分钟.*今天 09:00/);
  assert.match(P.formatTimeGap(t0,t0+14*3600000,tz),/约 14 小时.*今天 09:00/);
  assert.match(P.formatTimeGap(t0,t0+25*3600000,tz),/约 1 天.*昨天 09:00/);

  const f=fixture();f.state.settings.timezone=tz;
  R.apply(f.state,'actions',{allowMoments:false,allowPayments:false});
  f.state.moments.push({id:'m1',authorId:f.roleId,visibility:'all',content:'隐藏动态',comments:[],images:[]});
  f.state.engine.data.actions.roleMedia=[{id:'med1',roleId:f.roleId,prompt:'自拍'}];
  f.add('assistant','上午好',{createdAt:t0});
  f.add('user','刚忙完',{createdAt:t0+5*3600000});
  f.add('user','累死啦，看看我新头像',{createdAt:t0+5*3600000+10000});
  await P.run({...f.options,now:()=>t0+5*3600000+12000});
  const ctx=block(f.requests[0].messages);
  assert.match(ctx,/距离上次聊天已过去约 5 小时（上次在今天 09:00）。/);
  assert.doesNotMatch(ctx,/隐藏动态|零钱余额|或朋友圈/);
  assert.match(ctx,/你最近生成的图片媒体/);assert.doesNotMatch(ctx,/可用于发送/);

  assert.match(ScheduleCore.buildOnlineRules('正常线上聊天',false,'follow_persona'),/纯线上互动，双方关系按人设/);

  R.apply(f.state,'memory',{enabled:true});
  let memReq;
  await Memory.extractForRole({
    getState:()=>f.state,mutate:fn=>fn(f.state),roleId:f.roleId,manual:true,now:()=>t0+5*3600000,
    modelApi:{call:async(_s,req)=>{memReq=req.messages;return {message:{content:'{"memories":[],"profileUpdates":[]}'}};}}
  });
  assert.match(memReq[0].content,/换算成具体日期|玩笑\/反话\/玩梗/);
  assert.match(memReq[1].content,/参考当前时间：2026-12-07 星期一 14:00/);
});

test('built-in prompts enforce strict online boundary, persona-first style, universal tool autonomy, and zero WeChat brand leaks',()=>{
  const f=fixture();
  const sys=P.system(f.state,f.role).content;
  assert.match(sys,/纯线上关系/);
  assert.match(sys,/语言（含外语）、文风、脾气与表达方式完全以「角色设定」为准/);
  assert.doesNotMatch(sys,/示例对话/);
  assert.match(sys,/即使角色设定未提及，也可根据你的人物设定与当下语境，自然、合理地自主调用/);
  assert.doesNotMatch(sys,/微信|\[\[表情:主题\]\]|高冷或寡言/);
  const actions=require('../lib/engine/actions.cjs');
  const patTool=actions.definitions(f.state,f.role,true).find(t=>t.function.name==='pat_user');
  assert.doesNotMatch(patTool.function.description,/微信/);
  const photo=require('../lib/engine/photo-actions.cjs');
  assert.match(photo.definition.function.description,/当场景或心情契合你的人设/);
});
test('篇幅提醒只跟当前输入，旧消息、引用、自动任务和闲聊不改变下一轮的风格',async()=>{
  const f=fixture();
  const send=async(text,extra={},opts={})=>{
    f.add('user',text,extra);
    await P.run({...f.options,...opts});
    return block(f.requests.at(-1).messages);
  };
  assert.match(await send('这次我只想听你说一句加油。'),/本轮对方明确只要一句/);
  assert.match(await send('今天只想听哥哥说一句加油，别给建议，也别给我发红包。'),/本轮对方明确只要一句/);
  assert.doesNotMatch(await send('换个话题吧。',{meta:{quote:{content:'只回一句',type:'text'}}}),/本轮若明确限定了回复长度|本轮对方明确只要一句/);
  assert.doesNotMatch(await send('刚才看到一句很有趣的话。'),/本轮若明确限定了回复长度|本轮对方明确只要一句/);
  assert.doesNotMatch(await send('只回一句',{}, {instruction:'按任务约定提醒。'}),/本轮若明确限定了回复长度|本轮对方明确只要一句/);
  assert.match(await send('Please reply in just one sentence.'),/本轮对方明确只要一句/);
  for(const negative of ['不要只回一句。','他昨天说“只回一句”，你怎么想？','这次不用一句话概括。',"Don't reply in just one sentence."]){
    assert.doesNotMatch(await send(negative),/本轮对方明确只要一句/);
  }
  assert.match(await send('请用两句话讲完。'),/本轮若明确限定了回复长度/);
});

test('只要指定内容时保留角色口吻，不把闲聊、否定和转述当成用户限制',async()=>{
  const f=fixture();
  const send=async text=>{
    f.add('user',text);
    await P.run(f.options);
    return block(f.requests.at(-1).messages);
  };
  assert.match(await send('晚上想找首安静的歌，给我一个歌名就好，不用列表。'),/只给对方指定的内容/);
  assert.match(await send('只说书名和最终颜色。'),/只给对方指定的内容/);
  assert.match(await send('好啦，忙里偷闲结束。想听你讲一句晚安，不用解释。'),/本轮对方明确只要一句/);
  assert.match(await send('那我偷闲一会儿。陪我说一句悄悄话。'),/本轮对方明确只要一句/);
  for(const sample of ['刚才小李给我一个歌名就好了。','不用只说名字，告诉我原因。','平时我想听你讲一句晚安就能睡着。','只说不做有什么用？','她只说了一句就走了。','他告诉我“给我一个歌名就好”。','换个话题吧。']){
    assert.doesNotMatch(await send(sample),/只给对方指定的内容|本轮对方明确只要一句/);
  }
});

test('自动提炼与手动保存的记忆不会一律写成用户已确认',()=>{
  const {state,role}=fixture();
  const cards=[{content:'杯子叫小云朵',memoryType:'FACT'},{content:'之前喜欢橙色'}];
  const context=P.turnContext(state,role,AT,{cards});
  assert.doesNotMatch(context,/用户明确保存/);
  assert.match(context,/最新明确说法/);
  assert.match(context,/\[FACT\] 杯子叫小云朵\n之前喜欢橙色/);
  assert.doesNotMatch(P.turnContext(state,role,AT),/最新明确说法/);
});
