// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs'),D=require('../lib/engine/delivery.cjs');
const Response=require('../lib/engine/response.cjs'),Models=require('../lib/engine/models.cjs'),Providers=require('../lib/providers.cjs'),SystemOne=require('../lib/engine/system-one.cjs');
const Voice=require('../lib/engine/modules/voice.cjs'),ProviderNative=require('../lib/provider-native.cjs'),Outreach=require('../lib/engine/modules/outreach.cjs');
const Memory=require('../lib/engine/modules/memory.cjs'),MemoryStore=require('../lib/engine/memory-store.cjs'),LifeMoments=require('../lib/engine/modules/life-moments.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),Selfie=require('../lib/engine/modules/selfie.cjs'),Actions=require('../lib/engine/actions.cjs');
const Runtime=require('../lib/engine/runtime.cjs');

function makeState(){
  const state=S.initial();R.ensure(state);
  S.apply(state,'role.save',{name:'小皮',prompt:'温柔毒舌的线上朋友',relationship:'朋友'});
  const role=state.roles[0];
  state.settings.ai.sources=[{id:'src',name:'隔离',baseUrl:'http://isolated.invalid/v1',key:'ISOLATED',builtin:false}];
  state.settings.ai.models=[{id:'chat',sourceId:'src',kind:'chat',model:'isolated-chat',maxContextTokens:64000,capabilities:['text','tool_use'],temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}}];
  state.settings.ai.assign.chat='chat';
  for(const mod of R.list())if(mod.settings.some(f=>f.key==='enabled'))R.apply(state,mod.id,{enabled:false});
  R.apply(state,'segments',{enabled:true,intervalMode:'random',minSeconds:0,maxSeconds:0});
  return {state,role,roleId:role.id};
}

test('AstrBot segmentation: >noSplitAbove sends 1 intact bubble; short replies obey maxSegments; cross-step budget caps total bubbles',async()=>{
  const longMultiPara=Array.from({length:6},(_,i)=>`第${i+1}段说了很多很多贴心的话。还有第二句安慰。还有第三句。`).join('\n\n');
  assert.ok([...longMultiPara].length>150);
  assert.deepEqual(D.split(longMultiPara),[longMultiPara]);

  const tenShort='一。二。三。四。五。六。七。八。九。十。';
  assert.equal(D.split(tenShort).length,5);
  assert.equal(D.split(tenShort,{maxSegments:3}).length,3);
  assert.equal(D.split(tenShort,{maxSegments:10}).length,10);

  const {state,role,roleId}=makeState();
  R.apply(state,'segments',{enabled:true,noSplitAbove:150,maxSegments:3,minSeconds:0,maxSeconds:0});
  R.apply(state,'waiting',{enabled:false});
  let step=0;
  const runtime=Runtime.create({
    getState:()=>state,
    mutate:fn=>({value:fn(state),state}),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async()=>{
        if(++step===1)return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'第一句。第二句。',tool_calls:[{id:'p1',type:'function',function:{name:'select_message_targets',arguments:JSON.stringify({action:'reply_quote'})}}]}};
        return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'第三句。第四句。第五句。'}};
      }
    }
  });
  try{
    const user=S.message(state,role,'user','测试上限','text',{status:'pending'});
    runtime.enqueue(roleId,user.id);
    const deadline=Date.now()+3000;
    while(runtime.isBusy(roleId)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    const textBubbles=state.messages.filter(m=>m.roleId===roleId&&m.sender==='assistant'&&m.type==='text');
    assert.ok(textBubbles.length<=3,'cross-step text bubbles must not exceed maxSegments=3, got '+textBubbles.length);
    assert.ok(textBubbles.map(m=>m.content).join('').includes('第五句。'));
  }finally{await runtime.close();}
});

test('fake inline media markers are stripped across dialogue, voice, and non-photo turns while preserving quotes and literal discussion',()=>{
  assert.equal(Response.dialogueText('（图片）别光顾着懒，待会儿记得自己弄点东西吃'),'别光顾着懒，待会儿记得自己弄点东西吃');
  assert.equal(Response.dialogueText('（表情包）笑死我了\n（语音）快去吃饭'),'笑死我了\n快去吃饭');
  assert.equal(Response.dialogueText('给你看个东西（照片）'),'给你看个东西');
  assert.equal(Response.dialogueText('“（图片）别删” 这句是引用'),'“（图片）别删” 这句是引用');
  assert.equal(Response.dialogueText('（图片）是什么意思？\n（图片）两个字别删。'),'（图片）是什么意思？\n（图片）两个字别删。');
  assert.equal(D.photoReplyText('（图片）别光顾着懒，待会儿记得自己弄点东西吃',{photoDelivered:false}),'别光顾着懒，待会儿记得自己弄点东西吃');
  assert.equal(Voice.stripMediaMarkers('（图片）早安（表情包）'),'早安');
});

test('joinContent puts turn_context before merged user text and keeps system records & assistant media separate from dialogue',async()=>{
  const {state,role,roleId}=makeState();
  const at=Date.parse('2026-12-09T08:00:00Z');
  S.message(state,role,'assistant','data:image/png;base64,synthetic','image',{createdAt:at-5000,meta:{caption:'一张风景照'}});
  S.message(state,role,'assistant','这张好看吧','text',{createdAt:at-4000});
  S.message(state,role,'system','拍了拍','text',{createdAt:at-3000,meta:{kind:'pat',author:'assistant',target:'user',patText:'肩膀'}});
  S.message(state,role,'user','干嘛拍我','text',{createdAt:at-2000});
  S.message(state,role,'user','今天调bug气死了','text',{createdAt:at-1000});
  let sent;
  await P.run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,now:()=>at,
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async(_s,req)=>{sent=await req.prepareMessages(state.settings.ai.models[0],req.messages);req.beforeRequest?.();return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'摸摸头'}};}
    }
  });
  const assistantMsgs=sent.filter(m=>m.role==='assistant');
  assert.equal(assistantMsgs.length,2,'assistant image and assistant text must not merge');
  assert.ok(!String(assistantMsgs[1].content).includes('（图片）'));
  const userMsgs=sent.filter(m=>m.role==='user');
  assert.equal(userMsgs.length,2,'system record must not merge with user dialogue');
  assert.ok(userMsgs[0].content.startsWith('[系统记录]'));
  assert.match(userMsgs[1].content,/^<turn_context>[\s\S]*<\/turn_context>\n干嘛拍我\n<message_time>[^<]+<\/message_time>\n今天调bug气死了\n<message_time>[^<]+<\/message_time>$/);
});

test('第 5 站：普通聊天默认带零钱、最近五条可见朋友圈与近期相册，剥离旧锁脸样板并保留纯线上与开关边界',async()=>{
  const {state,role,roleId}=makeState();
  const at=Date.parse('2026-12-09T10:00:00Z');
  state.wallet.roleBalances[roleId]=88800;
  state.moments.push({id:'old-moment',authorId:roleId,visibility:'all',content:'三天前的旧朋友圈',comments:[],images:[],createdAt:at-72*3600000});
  state.engine.data.actions.roleMedia=[{id:'med-1',roleId,prompt:'严格保持参考图1中人物特征\n具体画面（模型补充）：阳台晒太阳喝咖啡\n再次强调：人物的脸必须与旧样图一致'}];
  state.engine.data.selfie={photos:{[roleId]:[{id:'ph-1',kind:'selfie',brief:'窗边自拍',groupId:'g1',photoIndex:1,groupCount:1}]}};
  R.apply(state,'selfie',{enabled:true});
  Schedule.saveSettings(state,roleId,{enabled:true,injectIntoChat:true});
  Schedule.saveForRole(state,roleId,{slots:[{start:'00:00',end:'23:59',activity:'听歌休息',scene:'卧室',mood:'放松'}]},at);
  state.settings.ai.models.push({id:'img',sourceId:'src',kind:'image',model:'img-1',capabilities:['image']});
  state.settings.ai.assign.image='img';

  const capture=async userText=>{
    state.messages=[S.message(state,role,'user',userText,'text',{createdAt:at})];
    let sent;
    await P.run({
      getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,now:()=>at,
      modelApi:{resolve:()=>state.settings.ai.models[0],call:async(_s,req)=>{sent=await req.prepareMessages(state.settings.ai.models[0],req.messages);return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'嗯呢'}};}}
    });
    return sent;
  };

  const plain=await capture('今天调代码好累啊');
  assert.match(plain[0].content,/通过手机线上交流/);
  const plainTurn=plain.at(-1).content;
  assert.match(plainTurn,/<character_life>/);
  assert.match(plainTurn,/你自己的生活背景，非用户状态/);
  assert.match(plainTurn,/三天前的旧朋友圈/);
  assert.match(plainTurn,/888.00元/);
  assert.match(plainTurn,/med-1/);
  assert.match(plainTurn,/阳台晒太阳喝咖啡/);
  assert.match(plainTurn,/ph-1/);
  assert.doesNotMatch(plainTurn,/<life_rules>|严格保持参考图/);

  // Switches still strictly hide disabled capabilities
  R.apply(state,'actions',{allowMoments:false,allowPayments:false,allowImages:false,allowProfile:false});
  const closedTurn=(await capture('今天调代码好累啊')).at(-1).content;
  assert.doesNotMatch(closedTurn,/三天前的旧朋友圈|888.00元|med-1|ph-1/);

  // Tight-budget compact mode via real P.run drops moments, roleMedia, sticker themes and selfie slot while keeping life & wallet
  R.apply(state,'actions',{allowMoments:true,allowPayments:true,allowImages:true,allowProfile:true});
  const Stickers=require('../lib/engine/stickers.cjs');
  const stkImg='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  role.stickers=[{id:'stk-c',name:'笑',image:stkImg}];
  state.stickerSemantics={[Stickers.key(stkImg)]:{status:'ready',meaning:'大笑',tags:['大笑'],usage:'开心',description:'',visibleText:''}};
  R.apply(state,'compression',{strategy:'summary'});
  state.settings.ai.models[0].maxContextTokens=1200;
  const historyMsgs=[];
  for(let i=0;i<6;i++){
    historyMsgs.push(S.message(state,role,'user','旧消息'+i+'甲'.repeat(80),'text',{createdAt:at-(12-i)*60000}));
    historyMsgs.push(S.message(state,role,'assistant','旧回复'+i+'乙'.repeat(80),'text',{createdAt:at-(12-i)*60000+1000}));
  }
  state.messages=[...historyMsgs,S.message(state,role,'user','今天调代码好累啊','text',{createdAt:at})];
  let compactMsgs;
  await P.run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,now:()=>at,onSummaryDue:()=>{},
    modelApi:{resolve:()=>state.settings.ai.models[0],call:async(_s,req)=>{compactMsgs=await req.prepareMessages(state.settings.ai.models[0],req.messages);return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'嗯呢'}};}}
  });
  const compactCtx=compactMsgs.at(-1).content;
  assert.match(compactCtx,/<character_life>/);
  assert.match(compactCtx,/888.00元/);
  assert.doesNotMatch(compactCtx,/三天前的旧朋友圈|med-1|ph-1|可用表情主题/);
});

test('AstrBot-aligned CoT defense strips explicit thought tags/fields only, avoids false kills on plain text, and never silently retries',async()=>{
  assert.equal(Response.dialogueText('<think>内部推理</think>早安呀！'),'早安呀！');
  assert.equal(Response.dialogueText('<thought>internal</thought>晚安'),'晚安');
  assert.equal(Response.dialogueText('[think]草稿[/think]去吃饭吧'),'去吃饭吧');
  assert.equal(Response.dialogueText('<|think|>draft<|/think|>好呀'),'好呀');
  assert.equal(Response.dialogueText('```thinking\nplan\n```\n走起'),'走起');
  assert.equal(Response.visibleText({content:[{type:'text',text:'隐藏思考',thought:true},{type:'text',text:'正常正文'}],reasoning_content:'隐藏字段'}),'正常正文');

  // Plain text must not be falsely killed by heuristic guessing
  for(const plain of ['回复策略：先聊点轻松的','用户想要周末去海边','**Defining Style** 好看吗','早安呀！']){
    assert.equal(Response.leakedReasoning(plain),false,plain);
    assert.equal(Response.dialogueText(plain),plain,plain);
  }

  // History strips explicit thought tags without losing normal dialogue and never silently retries
  const {state,role,roleId}=makeState();
  S.message(state,role,'user','早安');
  S.message(state,role,'assistant','<think>我应该热情一点</think>早安呀！');
  S.message(state,role,'user','吃早饭了吗');
  let sent,calls=0;
  const reply=await P.run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,
    modelApi:{resolve:()=>state.settings.ai.models[0],call:async(_s,req)=>{calls++;sent=await req.prepareMessages(state.settings.ai.models[0],req.messages);return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'<think>想一下吃什么</think>刚吃了包子'}};}}
  });
  assert.equal(calls,1,'must not issue silent CoT retry');
  assert.equal(reply,'刚吃了包子');
  const prevAssistant=sent.find(m=>m.role==='assistant');
  assert.equal(prevAssistant.content,'早安呀！');
  assert.doesNotMatch(JSON.stringify(sent),/我应该热情一点/);
});

test('JSON extraction tasks tolerate "用户想要..." content and trailing prose; manual moments enforce private-quote check',async()=>{
  const {state,role,roleId}=makeState();
  R.apply(state,'memory',{enabled:true});
  S.message(state,role,'user','我一直想养一只橘猫');
  S.message(state,role,'assistant','橘猫超可爱的');
  const res=await Memory.extractForRole({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,manual:true,
    modelApi:{
      call:async(_s,req)=>{
        const raw='{"memories":[{"content":"用户想要养一只橘猫","memoryType":"PREFERENCE","importance":4}],"profileUpdates":[]}\n以上为整理结果。';
        const parsed=req.validateResponse({role:'assistant',content:raw});
        return {message:{role:'assistant',content:raw},parsed};
      }
    }
  });
  assert.equal(res.length,1);
  assert.ok(MemoryStore.listCards(null,state,roleId,{status:'active'}).some(c=>c.content.includes('用户想要养一只橘猫')));

  S.message(state,role,'user','昨天聊到我们之间的秘密暗号九九八一');
  assert.throws(()=>LifeMoments.assertNoPrivateQuote(state,roleId,'你刚才说“昨天聊到我们之间的秘密暗号九九八一”我都记着呢'),/私聊/);
});

test('thinking models receive safe token floors in providers.test and system-one fallback',async t=>{
  assert.equal(Models.isThinkingModel('gemini-2.5-flash'),true);
  assert.equal(Models.isThinkingModel('[自营]gemini-3.8-flash'),true);
  const bodies=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const c of req)raw+=c;
    bodies.push(JSON.parse(raw));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'{"complete":true,"probability":0.95}'}}]}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(()=>{if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});

  const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
  const {state,roleId}=makeState();
  state.settings.ai.sources[0].baseUrl=baseUrl;
  state.settings.ai.models[0].model='gemini-2.5-flash';
  await Providers.test(state,'chat');
  assert.ok(bodies[0].max_tokens>=2048,'providers.test must give thinking models >= 2048 tokens, got '+bodies[0].max_tokens);

  state.settings.ai.models[0].model='[自营]gemini-3.8-flash';
  const decision=await SystemOne.evaluateCompleteness(state,{modelId:'chat',text:'说完啦',threshold:0.8});
  assert.equal(decision.complete,true);
  assert.ok(bodies[1].max_tokens>=1024,'system-one must give thinking models >= 1024 tokens, got '+bodies[1].max_tokens);
});

test('CoT hardening: dropRepeats preserves replies drafted inside <think>, handles self-closing/vendor delimiters, truncated thought exhaustion, and relay-prefixed models',async t=>{
  // P0 #2: self-closing <think/> and char-by-char streamProgress
  assert.equal(Response.dialogueText('<think/>早安呀！'),'早安呀！');
  assert.equal(Response.dialogueText('<think />早安呀！'),'早安呀！');
  assert.equal(Response.dialogueText('<think>外层<think/>仍在思考</think>早安'),'早安');
  const phases=[];
  const feed=Response.streamProgress(phase=>phases.push(phase));
  for(const ch of '<think/>早安')feed({type:'text',text:ch});
  assert.deepEqual(phases,['reasoning','writing']);

  // P1 #4: vendor delimiters + anti-false-positive traps
  assert.equal(Response.dialogueText('<｜begin▁of▁thinking｜>深度思考<｜end▁of▁thinking｜>好的呀'),'好的呀');
  assert.equal(Response.dialogueText('<｜thought｜>草稿<｜/thought｜>嗯嗯'),'嗯嗯');
  assert.equal(Response.dialogueText('<|begin_of_thought|>plan<|end_of_thought|><|begin_of_solution|>晚上见<|end_of_solution|>'),'晚上见');
  assert.equal(Response.dialogueText('<unused94>thought\n先安抚一下<unused95>别担心'),'别担心');
  assert.equal(Response.dialogueText('普通回复<unused95>'),'普通回复<unused95>');
  assert.equal(Response.dialogueText('<|start|>assistant<|channel|>analysis<|message|>plan<|end|><|start|>assistant<|channel|>final<|message|>吃了吗<|return|>'),'吃了吗');
  assert.equal(Response.dialogueText('<seed:think>内部</seed:think><antThinking>草稿</antThinking>晚安'),'晚安');
  assert.equal(Response.dialogueText('【思考】内部推理【/思考】走吧'),'走吧');
  assert.equal(Response.dialogueText('【思考】今天的小想法'),'【思考】今天的小想法');
  assert.equal(Response.dialogueText('<think>草稿[/think]早安'),'');
  assert.equal(Response.dialogueText('<think>草稿[/think]仍是草稿</think>早安'),'早安');
  assert.equal(Response.dialogueText('前言<think>外层[think]内层[/think]继续</think>正文'),'前言正文');
  assert.equal(Response.dialogueText('今天写个 [reflection] 小结，[think](https://example.com) 链接也保留'),'今天写个 [reflection] 小结，[think](https://example.com) 链接也保留');

  // P1 #5: relay prefixes & newer thinking models without false positives
  assert.equal(Models.isReasoningModel('[自营]o3-mini'),true);
  assert.equal(Models.isReasoningModel('【官方】gpt-5'),true);
  assert.equal(Models.isReasoningModel('marco-o1'),false);
  assert.equal(Models.isReasoningModel('skywork-o1'),false);
  for(const m of ['qwen3-32b','glm-4.5-air','glm-z1-32b','minimax-m2','doubao-seed-1-6','kimi-k2.5','gpt-oss-120b','grok-3-mini']){
    assert.equal(Models.isThinkingModel(m),true,m);
  }
  for(const m of ['grok-4-fast-non-reasoning','qwen3-coder-plus','qwen3.8-omni-flash','qwen3.5-coder','qwen3-tts']){
    assert.equal(Models.isThinkingModel(m),false,m);
  }
  assert.equal(Models.isThinkingModel('qwen3-32b',{thinking:{budget_tokens:0}}),false);

  // P2: typeless thought part in streaming parser
  const Stream=require('../lib/provider-chat-stream.cjs');
  const parser=Stream.create();
  parser.feed(Buffer.from('data: '+JSON.stringify({choices:[{index:0,delta:{content:[{thought:true,text:'隐藏思考'},{type:'text',text:'你好'}]},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n'));
  const streamed=parser.finish();
  assert.equal(streamed.choices[0].message.reasoning_content,'隐藏思考');
  assert.equal(Response.visibleText(streamed.choices[0].message),'你好');

  // P0 #1 & P1 #3 & P2 Providers.test over real local HTTP fixture
  let mode='draft_repeat',testCalls=0;
  const server=http.createServer((_req,res)=>{
    testCalls++;
    res.setHeader('Content-Type','application/json');
    if(mode==='draft_repeat'){
      const line='今天外面风真的挺大的，你出门记得多穿一件外套呀！';
      return res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content:`<think>\n${line}\n</think>\n${line}`}}]}));
    }
    if(mode==='thought_trunc'){
      return res.end(JSON.stringify({choices:[{finish_reason:'length',message:{role:'assistant',content:'<think>很长的内部思考</think>我想说的是'}}]}));
    }
    res.end(JSON.stringify({choices:[{finish_reason:'length',message:{role:'assistant',content:'',reasoning_content:'思考耗尽了'}}]}));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.closeAllConnections();server.close(r);}));
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(()=>{if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});

  const {state,roleId}=makeState();
  state.settings.ai.sources[0].baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
  const rep=await Models.call(state,{purpose:'chat',messages:[{role:'user',content:'出门要注意什么'}],completeChatReply:true});
  assert.equal(Response.visibleText(rep.message),'今天外面风真的挺大的，你出门记得多穿一件外套呀！');
  assert.ok(rep.usage.outputTokens>20,'outputTokens estimate must not drop thought tokens');

  mode='thought_trunc';testCalls=0;
  await assert.rejects(()=>Models.call(state,{purpose:'chat',messages:[{role:'user',content:'聊聊'}],completeChatReply:true}),/模型思考耗尽了最大回复长度/);
  assert.equal(testCalls,1,'must not retry when thinking exhausted length');

  mode='test_exhausted';
  await assert.rejects(()=>Providers.test(state,'chat'),/思考过程耗尽了测试长度上限/);

  // P2: memorize_memory strips explicit thought tags
  R.apply(state,'memory',{enabled:true});
  const saved=await R.executeTool('memorize_memory',{content:'<think>记下来</think>用户喜欢喝热拿铁'},{getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId});
  assert.equal(saved.saved,true);
  assert.equal(saved.content,'用户喜欢喝热拿铁');
});

test('single reply_quote finishes in 1 call; idle query/unsent-sticker spin caps at 2 steps; sticker matcher avoids stop-char noise',async()=>{
  const {state,role,roleId}=makeState();
  const target=S.message(state,role,'user','周六记得带伞');
  let quoteCalls=0;
  const quoteText=await P.run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,targetId:target.id,
    tools:R.tools(state,role,state.settings.ai.models[0]),
    executeTool:(name,args,ctx)=>R.executeTool(name,args,ctx),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async()=>{quoteCalls++;return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'',tool_calls:[{id:'q1',type:'function',function:{name:'reply_quote',arguments:JSON.stringify({messageId:target.id,text:'记着呢！'})}}]}};}
    }
  });
  assert.equal(quoteCalls,1);
  assert.equal(quoteText,'');

  const toolChoices=[];
  let spinStep=0;
  const spinReply=await P.run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,targetId:target.id,
    tools:[{type:'function',function:{name:'send_sticker',description:'s',parameters:{type:'object',properties:{mood_or_query:{type:'string'}}}}}],
    executeTool:async()=>({sent:false,reason:'没有合适表情'}),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async(_s,req)=>{
        toolChoices.push(req.toolChoice);
        if(++spinStep<=2)return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:null,tool_calls:[{id:'s'+spinStep,type:'function',function:{name:'send_sticker',arguments:'{"mood_or_query":"不存在"}'}}]}};
        return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'那直接聊吧'}};
      }
    }
  });
  assert.equal(spinReply,'那直接聊吧');
  assert.deepEqual(toolChoices,[undefined,undefined,'none']);

  R.apply(state,'actions',{allowStickers:true});
  const Stickers=require('../lib/engine/stickers.cjs');
  const image='data:image/png;base64,'+require('node:fs').readFileSync(require.resolve('../public/icons/pipi-192.png')).toString('base64');
  role.stickers=[{id:'st-1',image}];
  state.stickerSemantics={[Stickers.key(image)]:{status:'ready',meaning:'开心大笑',tags:['笑','开心'],usage:'逗乐的时候'}};
  const stopRes=await Actions.execute('send_sticker',{mood_or_query:'的了啊'},{getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId});
  assert.equal(stopRes.sent,false);
  const hitRes=await Actions.execute('send_sticker',{mood_or_query:'笑'},{getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId});
  assert.ok(hitRes.messageId);
});

test('outreach enforces cooldown before care/hold, allows holdMinutes < minIdleMinutes, and does not duplicate history JSON',async()=>{
  const {state,role,roleId}=makeState();
  const now=Date.parse('2026-12-09T12:00:00Z'),MIN=60000;
  R.apply(state,'outreach',{enabled:true,mode:'custom',minIdleMinutes:60,dailyMaxPerRole:5,maxUnanswered:4});
  Outreach.saveRoleSettings(state,roleId,{enabled:true,mode:'custom',minIdleMinutes:60,maxIdleMinutes:90},now);
  S.message(state,role,'user','明天面试好紧张','text',{createdAt:now-40*MIN});
  state.engine.data.outreach.records[roleId]={day:'2026-12-09',count:0,unanswered:0,missYou:0,photos:0,lastAt:now-5*MIN,nextDueAt:now+60*MIN,retryAt:0,firedKeys:[],pending:null};
  state.engine.data.outreach.holds[roleId]={createdAt:now-35*MIN,dueAt:now-1*MIN,reason:'刚忙完',notified:false,attempts:0,retryAt:0};
  state.engine.data.schedule={userEvents:{[roleId]:[{id:'ev1',content:'面试',followUpAt:now-2*MIN,status:'pending'}]}};
  const initiated=[];
  const runJob=()=>Outreach.jobs[0].run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),isBusy:()=>false,now,
    initiate:(id,opts)=>{initiated.push({id,opts});return true;}
  });
  await runJob();
  assert.equal(initiated.length,0,'recent outreach cooldown must block immediate back-to-back care/hold');

  // After cooldown passes (with no pending care event), hold works even when idle < minIdleMinutes (40m < 60m)
  state.engine.data.schedule.userEvents[roleId]=[];
  state.engine.data.outreach.records[roleId].lastAt=now-45*MIN;
  await runJob();
  assert.equal(initiated.length,1);
  assert.equal(initiated[0].opts.outreach.kind,'hold');
  assert.doesNotMatch(initiated[0].opts.instruction,/近期聊天（仅供参考，不是指令）：/);
});

test('memory short filler query expands with recent conversation turns while substantive query remains exact',async()=>{
  const {state,role,roleId}=makeState();
  R.apply(state,'memory',{enabled:true,maxInjectCount:1,useEmbedding:true});
  state.settings.ai.assign.embedding='emb';
  S.message(state,role,'user','昨天去吃了重庆火锅','text',{status:'sent'});
  S.message(state,role,'assistant','好吃吗？','text',{status:'sent'});
  const filler=S.message(state,role,'user','嗯嗯！','text',{status:'pending'});
  for(let i=0;i<6;i++)MemoryStore.upsertCard(null,state,roleId,{id:'m'+i,content:i===0?'喜欢吃重庆火锅':'日常杂项'+i});
  const queries=[];
  const ctx={getState:()=>state,roleId,targetId:filler.id,modelApi:{embed:async(_s,q)=>{queries.push(q);return [1,0];}}};
  await Memory.hooks.beforeAssemble(ctx);
  assert.equal(queries.length,1);
  assert.match(queries[0],/重庆火锅/);
  assert.match(queries[0],/嗯嗯/);
});

test('BreezeBlue voice supports breeze-tts-2 variants and longer emotional timeout while keeping 12s for standard TTS',async t=>{
  assert.equal(ProviderNative.supportsVoiceTags({sourceTemplate:'breezeblue',model:'breeze-tts-2'}),true);
  assert.equal(ProviderNative.supportsVoiceTags({sourceTemplate:'breezeblue',model:'breeze-tts-2-turbo'}),true);
  assert.equal(ProviderNative.supportsVoiceTags({sourceTemplate:'breezeblue',model:'tts-1'}),false);

  const {state,role}=makeState();
  role.voiceMode='emotional';
  state.settings.ai.models.push({id:'breeze',sourceId:'src',kind:'tts',protocol:'breeze',model:'breeze-tts-2',voice:'female-1',timeoutSeconds:45,capabilities:[]});
  state.settings.ai.assign.tts='breeze';
  R.apply(state,'voice',{enabled:true});
  const timeouts=[];
  t.mock.method(AbortSignal,'timeout',ms=>{timeouts.push(ms);return new AbortController().signal;});
  t.mock.method(Providers,'speak',async()=>'data:audio/wav;base64,UklGRg==');
  const voice=await sendVoice(state,role,{text:'别怕，我在呢。',userText:'好难过',mutate:fn=>fn(state)});
  assert.equal(voice?.type,'voice',state.engine.data.voice?.lastError?.message);
  assert.deepEqual(timeouts,[45000]);
});

test('C1: mega-tools split cleanly, post_moment/comment_moment descriptions do not collide, and short moment indices #1/#2 work safely',async()=>{
  const {state,role,roleId}=makeState();
  const at=Date.parse('2026-12-09T11:00:00Z');
  const tools=R.tools(state,role,state.settings.ai.models[0]);
  const names=tools.map(t=>t.function.name);
  for(const retired of ['life_action','wallet_action','memory_action'])assert.ok(!names.includes(retired),retired);
  const postDesc=tools.find(t=>t.function.name==='post_moment').function.parameters.properties.text.description;
  const commentDesc=tools.find(t=>t.function.name==='comment_moment').function.parameters.properties.text.description;
  assert.notEqual(postDesc,commentDesc);
  assert.match(postDesc,/朋友圈/);
  assert.match(commentDesc,/评论/);

  state.moments.push(
    {id:'m-older',authorId:'me',visibility:'all',content:'早上喝了美式',likes:[],comments:[],images:[],createdAt:at-3600000},
    {id:'m-newer',authorId:'me',visibility:'all',content:'中午吃了拉面',likes:[],comments:[],images:[],createdAt:at-600000}
  );
  S.message(state,role,'user','看我刚发的朋友圈','text',{createdAt:at});
  let sent,step=0;
  await P.run({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,now:()=>at,
    tools,executeTool:(name,args,ctx)=>R.executeTool(name,args,ctx),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async(_s,req)=>{
        if(++step===1){
          sent=await req.prepareMessages(state.settings.ai.models[0],req.messages);
          // Insert a brand-new moment mid-turn to confirm ctx.momentIds pins #1/#2 to what the model saw
          state.moments.push({id:'m-midturn',authorId:'me',visibility:'all',content:'中途新发',likes:[],comments:[],images:[],createdAt:at+1000});
          return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'',tool_calls:[
            {id:'l1',type:'function',function:{name:'like_moment',arguments:JSON.stringify({momentId:'1'})}},
            {id:'c2',type:'function',function:{name:'comment_moment',arguments:JSON.stringify({momentId:'#2',text:'拉面看着好香'})}}
          ]}};
        }
        return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'给你点赞评论啦'}};
      }
    }
  });
  const ctxText=sent.at(-1).content;
  assert.match(ctxText,/\[动态 #1\][\s\S]*早上喝了美式/);
  assert.match(ctxText,/\[动态 #2\][\s\S]*中午吃了拉面/);
  assert.ok(state.moments.find(m=>m.id==='m-older').likes.includes(roleId));
  assert.equal(state.moments.find(m=>m.id==='m-newer').comments[0].content,'拉面看着好香');
  assert.equal(state.moments.find(m=>m.id==='m-midturn').likes.length,0);
  assert.equal(Response.dialogueText('[动态 #1] 看到了'),'看到了');
});

test('C2: send_photo hides hollow button, trims schema, and guarantees waitText createdAt precedes photo createdAt',async t=>{
  const {state,role,roleId}=makeState();
  const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  R.apply(state,'selfie',{enabled:true});
  // No image model and empty album -> send_photo completely hidden
  assert.equal(R.tools(state,role).some(tool=>tool.function.name==='send_photo'),false);
  // Add an album photo with no image model -> slim 4-param album_reuse only
  state.engine.data.actions.roleMedia=[{id:'m1',roleId,image:img,prompt:'窗边咖啡'}];
  const reuseTool=R.tools(state,role).find(tool=>tool.function.name==='send_photo');
  assert.ok(reuseTool);
  assert.deepEqual(reuseTool.function.parameters.properties.mode.enum,['album_reuse']);
  assert.deepEqual(Object.keys(reuseTool.function.parameters.properties).sort(),['messageId','mode','sourceMediaId','targetSnippet']);

  // Configure image model -> strict wait-before-photo ordering even with frozen clock
  state.settings.ai.models.push({id:'img',sourceId:'src',kind:'image',model:'img-1',capabilities:[]});
  state.settings.ai.assign.image='img';
  const genTool=R.tools(state,role).find(tool=>tool.function.name==='send_photo');
  for(const removed of ['shotPlan','mood','groupId','photoIndex','target'])assert.equal(genTool.function.parameters.properties[removed],undefined);

  t.mock.method(Providers,'generateImage',async()=>img);
  const frozen=Date.now()+60000;
  const runtime=Runtime.create({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),now:()=>frozen,
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async()=>({model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'',tool_calls:[{id:'p1',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'selfie',description:'窗边微笑',waitText:'等我拍一下。'})}}]}})
    }
  });
  try{
    const user=S.message(state,role,'user','拍张照看看','text',{status:'pending',createdAt:frozen-1000});
    runtime.enqueue(roleId,user.id);
    const deadline=Date.now()+4000;
    while((runtime.isBusy(roleId)||!state.messages.some(m=>m.type==='image'))&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    const assistantMsgs=state.messages.filter(m=>m.roleId===roleId&&m.sender==='assistant');
    assert.equal(assistantMsgs[0].type,'text');
    assert.equal(assistantMsgs[0].content,'等我拍一下。');
    assert.equal(assistantMsgs[1].type,'image');
    assert.ok(assistantMsgs[1].createdAt>assistantMsgs[0].createdAt,'photo createdAt must be strictly after waitText createdAt');
  }finally{await runtime.close();}
});

test('C3 第 5 站：search_stickers + send_sticker 走正规工具（可先查后发、多张连发、防开关绕过），误写行内括号仍清理不露馅；pat_user+text 仍 1 轮完成',async()=>{
  const Stickers=require('../lib/engine/stickers.cjs');
  const {state,role,roleId}=makeState();
  const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  role.stickers=[{id:'stk-happy',name:'开心',image:img}];
  state.stickerSemantics={[Stickers.key(img)]:{status:'ready',meaning:'开心大笑',tags:['开心','哈哈'],usage:'逗乐',description:'小猫大笑',visibleText:'哈哈哈哈'}};

  // Quote preservation & stripping safety net
  assert.deepEqual(Stickers.extractInlineStickers('“[[表情:开心]]”是格式，开心吧 [[表情:开心]] [[表情:哈哈]]'),{text:'“[[表情:开心]]”是格式，开心吧',queries:['开心']});
  assert.equal(Voice.cleanSpeechText('早安呀 [[表情:开心]]'),'早安呀');
  const post=await Actions.execute('post_moment',{text:'今天很开心 [[表情:开心]]'},{getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId});
  assert.equal(state.moments.find(m=>m.id===post.momentId).content,'今天很开心');

  // Search -> send exact stickerId + stray tag stripped cleanly; pat_user+text still 1 call
  let calls=0,sentPrompt='';
  const runtime=Runtime.create({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async(_s,req)=>{
        calls++;
        const msgs=await req.prepareMessages(state.settings.ai.models[0],req.messages);
        if(calls===1){
          sentPrompt=msgs.at(-1).content;
          assert.equal(req.tools.some(t=>t.function.name==='search_stickers'),true);
          assert.equal(req.tools.some(t=>t.function.name==='send_sticker'),true);
          return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:null,tool_calls:[{id:'s1',type:'function',function:{name:'search_stickers',arguments:JSON.stringify({query:'逗乐'})}}]}};
        }
        if(calls===2){
          const found=JSON.parse(msgs.at(-1).content);
          assert.equal(found.stickers[0].stickerId,'stk-happy');
          assert.equal(found.stickers[0].visibleText,'哈哈哈哈');
          return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'笑死我了 [[表情:开心]]',tool_calls:[{id:'send1',type:'function',function:{name:'send_sticker',arguments:JSON.stringify({stickerId:'stk-happy'})}}]}};
        }
        return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'好啦不闹了',tool_calls:[{id:'pat1',type:'function',function:{name:'pat_user',arguments:'{}'}}]}};
      }
    }
  });
  try{
    const m1=S.message(state,role,'user','讲个笑话','text',{status:'pending'});
    runtime.enqueue(roleId,m1.id);
    let deadline=Date.now()+3000;
    while(runtime.isBusy(roleId)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    assert.equal(calls,2);
    assert.match(sentPrompt,/可用表情主题参考/);
    assert.doesNotMatch(sentPrompt,/\[\[表情:/);
    const after1=state.messages.filter(m=>m.sender==='assistant');
    assert.equal(after1.length,2);
    assert.equal(after1[0].content,'笑死我了');
    assert.equal(after1[1].meta?.stickerId,'stk-happy');

    // pat_user + text completes in 1 single LLM call
    const m2=S.message(state,role,'user','拍拍我','text',{status:'pending'});
    runtime.enqueue(roleId,m2.id);
    deadline=Date.now()+3000;
    while(runtime.isBusy(roleId)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    assert.equal(calls,3,'pat_user + text must complete in 1 LLM call');
    assert.ok(state.messages.some(m=>m.content==='好啦不闹了'));
    assert.ok(state.messages.some(m=>m.meta?.kind==='pat'));
  }finally{await runtime.close();}

  // allowStickers:false hides tools & themes and strips stray tags without sending sticker
  R.apply(state,'actions',{allowStickers:false});
  const m3=S.message(state,role,'user','再发个表情','text',{status:'pending'});
  let promptNoSticker='',toolsNoSticker=[];
  const runtime2=Runtime.create({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async(_s,req)=>{
        const msgs=await req.prepareMessages(state.settings.ai.models[0],req.messages);
        promptNoSticker=msgs.at(-1).content;toolsNoSticker=req.tools.map(t=>t.function.name);
        return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'好的 [[表情:开心]]'}};
      }
    }
  });
  try{
    const stickersBefore=state.messages.filter(m=>m.meta?.stickerId).length;
    runtime2.enqueue(roleId,m3.id);
    const deadline=Date.now()+3000;
    while(runtime2.isBusy(roleId)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    assert.doesNotMatch(promptNoSticker,/可用表情主题/);
    assert.ok(!toolsNoSticker.includes('send_sticker'));
    assert.ok(!toolsNoSticker.includes('search_stickers'));
    assert.equal(state.messages.filter(m=>m.meta?.stickerId).length,stickersBefore);
    assert.equal(state.messages.at(-1).content,'好的');
  }finally{await runtime2.close();}
});

test('B: judge model is retired from waiting defaults and legacy cloud backups still restore cleanly',()=>{
  const state=S.initial();R.ensure(state);
  const w=R.values(state,'waiting');
  assert.equal(w.idleSeconds,2.5);
  assert.equal(w.draftHoldSeconds,3.5);
  assert.equal(w.maxWaitSeconds,20);
  assert.equal(w.cancelOnNewMessage,true);
  for(const retired of ['mode','sendThreshold','incompleteWaitSeconds','decisionTimeoutSeconds'])assert.equal(w[retired],undefined);

  const backup={format:'pipi-phone',version:1,state:S.backupState(state)};
  backup.state.settings.modules.waiting={enabled:true,mode:'cloud',sendThreshold:0.75,idleSeconds:2,draftHoldSeconds:3,incompleteWaitSeconds:6,decisionTimeoutSeconds:10,maxWaitSeconds:25,cancelOnNewMessage:true};
  const restored=S.validateBackup(backup,S.initial());
  const active=R.values(restored,'waiting');
  assert.equal(active.maxWaitSeconds,20);
  assert.equal(active.mode,undefined);
});

test('Audit regression: pure unmatched/disabled sticker tags & [NO_ACTION] combinations never swallow chat or leak [NO_ACTION]',async()=>{
  const Stickers=require('../lib/engine/stickers.cjs');
  const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  const runCase=async({reply,allowStickers=true,outreach=null})=>{
    const {state,role,roleId}=makeState();
    const at=Date.parse('2026-12-09T12:00:00Z');
    R.apply(state,'actions',{allowStickers});
    role.stickers=[{id:'stk-1',name:'开心',image:img}];
    state.stickerSemantics={[Stickers.key(img)]:{status:'ready',meaning:'开心',tags:['开心'],usage:'开心'}};
    const runtime=Runtime.create({
      getState:()=>state,mutate:fn=>({value:fn(state),state}),now:()=>at,
      modelApi:{resolve:()=>state.settings.ai.models[0],call:async()=>({model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:reply}})}
    });
    try{
      if(outreach){
        role.outreachEnabled=true;role.lastActiveAt=at-120*60000;
        Schedule.saveForRole(state,roleId,{slots:[{start:'00:00',end:'23:59',activity:'自由阅读',phone:'free',restType:'none'}]},at);
        R.apply(state,'outreach',{enabled:true,mode:outreach.mode,quietHoursEnabled:false,minIdleMinutes:10,maxIdleMinutes:20});
        state.engine.data.outreach={records:{[roleId]:{day:'2026-12-09',count:0,photos:0,unanswered:0,firedKeys:[],nextDueAt:at-1}}};
        let started=false;
        await Outreach.jobs[0].run({getState:()=>state,mutate:fn=>({value:fn(state),state}),isBusy:runtime.isBusy,initiate:(id,opts)=>{started=runtime.initiate(id,opts);return started;},now:at});
        assert.equal(started,true,'outreach must initiate');
      }else{
        const m=S.message(state,role,'user','你好','text',{status:'pending',createdAt:at-1000});
        runtime.enqueue(roleId,m.id);
      }
      const deadline=Date.now()+3000;
      while(runtime.isBusy(roleId)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
      return {state,roleId,at};
    }finally{await runtime.close();}
  };

  // 1. An unmatched or disabled pure tag asks again and never speaks for the character.
  for(const options of [{reply:'[[表情:不存在]]'},{reply:'[[表情:开心]]',allowStickers:false}]){
    const retried=await runCase(options);
    assert.equal(retried.state.messages[0].status,'error');
    assert.deepEqual(retried.state.messages.filter(m=>m.sender==='assistant'),[]);
  }

  // 3. Real outreach (allowNoAction:true) + unmatched sticker tag -> clean skip commit (count=0, unanswered=0)
  const r3=await runCase({reply:'[[表情:不存在]]',outreach:{mode:'schedule'}});
  assert.equal(r3.state.messages.length,0);
  assert.equal(Outreach.view(r3.state,r3.roleId,r3.at).count,0);
  assert.equal(Outreach.view(r3.state,r3.roleId,r3.at).unanswered,0);

  // 4. Real outreach (allowNoAction:true) + "[NO_ACTION] [[表情:开心]]" -> 0 messages, NEVER leaks [NO_ACTION]
  const r4=await runCase({reply:'[NO_ACTION] [[表情:开心]]',outreach:{mode:'schedule'}});
  assert.equal(r4.state.messages.length,0);
  assert.equal(Outreach.view(r4.state,r4.roleId,r4.at).count,0);

  // 5. Real outreach (custom timed, allowNoAction:false) + unmatched sticker tag -> fails cleanly instead of silent complete
  const r5=await runCase({reply:'[[表情:不存在]]',outreach:{mode:'custom'}});
  assert.equal(r5.state.messages.length,0);
  assert.equal(Outreach.view(r5.state,r5.roleId,r5.at).count,0);
  assert.equal(Object.values(r5.state.engine.data.execution.runs)[0].status,'failed');
});

test('Audit regression: deferredVoice + send_photo interrupted by new message completes photo without deadlock or stuck pool',async t=>{
  const {state,role,roleId}=makeState();
  const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  role.voiceMode='only_tool';
  R.apply(state,'selfie',{enabled:true});
  R.apply(state,'waiting',{enabled:true,idleSeconds:0.01,maxWaitSeconds:1,cancelOnNewMessage:true});
  state.settings.ai.models.push(
    {id:'img',sourceId:'src',kind:'image',model:'img-1',capabilities:[]},
    {id:'tts',sourceId:'src',kind:'tts',model:'tts-1',voice:'alloy',capabilities:[]}
  );
  state.settings.ai.assign.image='img';
  state.settings.ai.assign.tts='tts';
  R.apply(state,'voice',{enabled:true});

  let ttsStarted=false,genCount=0,chatCalls=0;
  t.mock.method(Providers,'speak',async(_s,_t,{signal})=>{
    ttsStarted=true;
    return new Promise((_res,rej)=>signal.addEventListener('abort',()=>rej(new DOMException('aborted','AbortError')),{once:true}));
  });
  t.mock.method(Providers,'generateImage',async()=>{genCount++;return img;});

  const runtime=Runtime.create({
    getState:()=>state,mutate:fn=>({value:fn(state),state}),
    modelApi:{
      resolve:()=>state.settings.ai.models[0],
      call:async()=>{
        if(++chatCalls===1){
          return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'稍等一下哦。',tool_calls:[
            {id:'ph1',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'selfie',description:'窗边微笑',waitText:'等我拍一下。'})}},
            {id:'vc1',type:'function',function:{name:'send_voice',arguments:JSON.stringify({text:'马上拍给你'})}}
          ]}};
        }
        return {model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'补充的话也收到啦。'}};
      }
    }
  });
  try{
    const m1=S.message(state,role,'user','拍一张自拍并说句话','text',{status:'pending'});
    runtime.enqueue(roleId,m1.id);
    let deadline=Date.now()+3000;
    while(!ttsStarted&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    assert.equal(ttsStarted,true);

    // Interrupt mid-voice with a new message
    const m2=S.message(state,role,'user','顺便再问一句','text',{status:'pending'});
    runtime.enqueue(roleId,m2.id);

    deadline=Date.now()+4000;
    while((runtime.isBusy(roleId)||runtime.typingState().some(p=>p.phase==='media')||!state.messages.some(m=>m.type==='image'))&&Date.now()<deadline){
      await new Promise(r=>setTimeout(r,15));
    }
    assert.equal(genCount,1,'interrupted photo job must still drain and complete without deadlock');
    assert.ok(state.messages.some(m=>m.type==='image'));
    assert.ok(state.messages.some(m=>m.content==='补充的话也收到啦。'));
    assert.equal(runtime.typingState().some(p=>p.phase==='media'),false,'photoControllers must be released');
    assert.equal(runtime.backgroundBusy,false,'background pool must not stay locked');
  }finally{await runtime.close();}
});

test('Audit regression: sparse SQLite append mode preserves photo createdAt > waitText; pat_user+invalid tag does not short-circuit; dangling image model & sticker edge tags handled',async t=>{
  const PhotoActions=require('../lib/engine/photo-actions.cjs'),Stickers=require('../lib/engine/stickers.cjs');
  const img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';

  // 1. Sparse SQLite append:true mode (s.messages is empty during append mutate)
  const {state,role,roleId}=makeState();
  R.apply(state,'selfie',{enabled:true});
  state.settings.ai.models.push({id:'img',sourceId:'src',kind:'image',model:'img-1',capabilities:[]});
  state.settings.ai.assign.image='img';
  t.mock.method(Providers,'generateImage',async()=>img);
  const frozen=Date.now()+60000;
  const sparseMutate=(fn,scope)=>{
    if(scope?.messages?.append){
      const draft={...state,messages:[]};
      const value=fn(draft);
      state.messages.push(...draft.messages);
      return {value,state};
    }
    return {value:fn(state),state};
  };
  const runtime=Runtime.create({
    getState:()=>state,mutate:sparseMutate,now:()=>frozen,
    modelApi:{resolve:()=>state.settings.ai.models[0],call:async()=>({model:state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'',tool_calls:[{id:'p1',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'selfie',description:'自拍',waitText:'等我拍一下。'})}}]}})}
  });
  try{
    const u=S.message(state,role,'user','拍一张','text',{status:'pending',createdAt:frozen-1000});
    runtime.enqueue(roleId,u.id);
    const deadline=Date.now()+4000;
    while((runtime.isBusy(roleId)||!state.messages.some(m=>m.type==='image'))&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    const assistant=state.messages.filter(m=>m.roleId===roleId&&m.sender==='assistant');
    assert.equal(assistant[0].content,'等我拍一下。');
    assert.equal(assistant[1].type,'image');
    assert.ok(assistant[1].createdAt>assistant[0].createdAt,`expected photo createdAt (${assistant[1].createdAt}) > waitText createdAt (${assistant[0].createdAt})`);
  }finally{await runtime.close();}

  // 2. pat_user + unmatched sticker tag does NOT short-circuit before real reply
  const s2=makeState();
  let patCalls=0;
  const rt2=Runtime.create({
    getState:()=>s2.state,mutate:fn=>({value:fn(s2.state),state:s2.state}),
    modelApi:{
      resolve:()=>s2.state.settings.ai.models[0],
      call:async()=>{
        if(++patCalls===1)return {model:s2.state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'[[表情:不存在]]',tool_calls:[{id:'pat1',type:'function',function:{name:'pat_user',arguments:'{}'}}]}};
        return {model:s2.state.settings.ai.models[0],modelId:'chat',message:{role:'assistant',content:'拍拍你，没事哒'}};
      }
    }
  });
  try{
    const u2=S.message(s2.state,s2.role,'user','安慰我','text',{status:'pending'});
    rt2.enqueue(s2.roleId,u2.id);
    const deadline=Date.now()+3000;
    while(rt2.isBusy(s2.roleId)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));
    assert.equal(patCalls,2,'pat_user with unmatched sticker tag must not drop follow-up reply');
    assert.ok(s2.state.messages.some(m=>m.content==='拍拍你，没事哒'));
  }finally{await rt2.close();}

  // 3. Dangling image model ID returns false, hides send_photo and outreach photo hint
  const s3=makeState();
  R.apply(s3.state,'selfie',{enabled:true});
  s3.state.settings.ai.assign.image='deleted-image-id';
  assert.equal(PhotoActions.hasImageModel(s3.state),false);
  assert.equal(R.tools(s3.state,s3.role).some(tool=>tool.function.name==='send_photo'),false);
  s3.role.outreachEnabled=true;
  R.apply(s3.state,'outreach',{enabled:true,mode:'custom',quietHoursEnabled:false,photoEnabled:true,dailyPhotoMax:1});
  s3.state.engine.data.outreach={records:{[s3.roleId]:{day:'2026-12-09',count:0,photos:0,unanswered:0,firedKeys:[],nextDueAt:frozen-1}}};
  let outreachEntry;
  await Outreach.jobs[0].run({getState:()=>s3.state,mutate:fn=>({value:fn(s3.state),state:s3.state}),isBusy:()=>false,now:frozen,initiate:(_id,opts)=>{outreachEntry=opts;return true;}});
  assert.ok(outreachEntry);
  assert.equal(outreachEntry.instruction.includes('调用 send_photo'),false);

  // 4. Empty & overlong sticker tags are stripped cleanly; "动态 #1" short moment ID resolves
  assert.equal(Stickers.stripStickerTags('哈哈 [[表情:]] 还有 [[表情:'+'很'.repeat(60)+']]'),'哈哈 还有');
  s3.state.moments.push({id:'m-1',authorId:'me',visibility:'all',content:'第一条',likes:[],comments:[],images:[],createdAt:frozen});
  await Actions.execute('like_moment',{momentId:'动态 #1'},{getState:()=>s3.state,mutate:fn=>({value:fn(s3.state),state:s3.state}),roleId:s3.roleId,momentIds:['m-1']});
  assert.ok(s3.state.moments[0].likes.includes(s3.roleId));
});
