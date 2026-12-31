// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs');
const Stream=require('../lib/provider-chat-stream.cjs');
const Dialogue=require('../lib/provider-dialogue.cjs');
const ToolInput=require('../lib/engine/tool-input.cjs');
const Catalog=require('../lib/engine/model-catalog.cjs');
const Receipt=require('../lib/engine/tool-receipt.cjs');
const Response=require('../lib/engine/response.cjs');
const Voice=require('../lib/engine/modules/voice.cjs');
const Audio=require('../lib/provider-audio.cjs');
const ImageProv=require('../lib/provider-image.cjs');
const MediaFeedback=require('../lib/engine/media-feedback.cjs');
const Stickers=require('../lib/engine/stickers.cjs');
const Life=require('../lib/engine/modules/life-moments.cjs');
const Outreach=require('../lib/engine/modules/outreach.cjs');
const Facts=require('../lib/engine/memory-facts.cjs');
const Memory=require('../lib/engine/modules/memory.cjs');
const MemoryStore=require('../lib/engine/memory-store.cjs');
const Models=require('../lib/engine/models.cjs');
const Summary=require('../lib/engine/summary-history.cjs');
const ScheduleCore=require('../lib/engine/schedule-core.cjs');
const {createApp}=require('../server.cjs');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');

test('Batch 1: parallel streaming tool calls without index do not collide',()=>{
  const parser=Stream.create();
  const chunk1={choices:[{index:0,delta:{tool_calls:[
    {id:'call_a',type:'function',function:{name:'pat_user',arguments:'{}'}},
    {id:'call_b',type:'function',function:{name:'send_voice',arguments:'{"text":"hi"}'}}
  ]}}]};
  const chunk2={choices:[{index:0,delta:{},finish_reason:'tool_calls'}]};
  parser.feed(Buffer.from('data: '+JSON.stringify(chunk1)+'\n\ndata: '+JSON.stringify(chunk2)+'\n\ndata: [DONE]\n\n'));
  const calls=parser.finish().choices[0].message.tool_calls;
  assert.equal(calls.length,2);
  assert.deepEqual(calls.map(c=>[c.id,c.function.name]),[['call_a','pat_user'],['call_b','send_voice']]);
});

test('Batch 1: schema projection flattens anyOf, omits Gemini nullable on anyOf, strips strict numeric limits',()=>{
  const schema={
    type:'object',
    properties:{
      at:{anyOf:[{type:'string'},{type:'integer'}]},
      count:{type:'integer',minimum:1,maximum:4},
      tags:{type:'array',maxItems:5,items:{type:'string'}}
    },
    required:[]
  };
  const strict=ToolInput.project(schema,'strict');
  assert.equal(strict.properties.at.anyOf.some(x=>x.anyOf),false);
  assert.equal(strict.properties.at.anyOf.some(x=>x.type==='null'),true);
  assert.equal(strict.properties.count.minimum,undefined);
  assert.equal(strict.properties.count.maximum,undefined);
  assert.equal(strict.properties.tags.maxItems,undefined);
  const gemini=ToolInput.project(schema,'gemini');
  assert.equal(gemini.properties.at.nullable,undefined);
  assert.equal(gemini.properties.count.nullable,true);
  const voiceOut=ToolInput.validate('send_voice',{text:'你好',emotion:'温柔'.repeat(60)},{type:'object',properties:{text:{type:'string'},emotion:{type:'string'}},required:['text']},{});
  assert.equal(voiceOut.emotion.length,100);
});

test('Batch 1: nativeRequest adds Gemini dummy thoughtSignature, prepends user turn, adjusts Claude thinking',async t=>{
  let capturedGemini,capturedClaude;
  t.mock.method(require('../lib/providers.cjs'),'request',async(cfg,_p,opts)=>{
    if(cfg.sourceProtocol==='gemini-native'){capturedGemini=opts.body;return {candidates:[{finishReason:'STOP',content:{parts:[{text:'ok'}]}}]};}
    capturedClaude=opts.body;return {stop_reason:'end_turn',content:[{type:'text',text:'ok'}]};
  });
  await Dialogue.send({id:'g',model:'gemini-3.8-flash',sourceProtocol:'gemini-native',baseUrl:'https://example.invalid',key:'k',extraBody:{}},{
    model:'gemini-3.8-flash',stream:false,
    messages:[
      {role:'assistant',content:null,tool_calls:[{id:'c1',type:'function',function:{name:'pat_user',arguments:'{}'}}]},
      {role:'tool',tool_call_id:'c1',content:'{"ok":true}'}
    ]
  });
  assert.equal(capturedGemini.contents[0].role,'user');
  assert.equal(capturedGemini.contents[1].parts[0].thoughtSignature,'skip_thought_signature_validator');

  await Dialogue.send({id:'c',model:'claude-sonnet-5-5',sourceProtocol:'anthropic-native',baseUrl:'https://example.invalid',key:'k',extraBody:{}},{
    model:'claude-sonnet-5-5',stream:false,temperature:0.7,max_tokens:100,
    thinking:{type:'enabled',budget_tokens:2048},
    messages:[{role:'assistant',content:'先打招呼'}]
  });
  assert.equal(capturedClaude.messages[0].role,'user');
  assert.equal(capturedClaude.temperature,undefined);
  assert.ok(capturedClaude.max_tokens>=3072);

  assert.ok(Catalog.lookup('gemini-3.8-flash-按次').capabilities.includes('audio'));
  assert.ok(Catalog.lookup('gemini-4-hydrogen-按次').maxContextTokens>=1000000);
  assert.ok(Catalog.lookup('qwen3.8-omni-flash').capabilities.includes('tool_use'));
});

test('Batch 2: payment receipts confirm delivery and specific handle_payment wording; pat echo & preferences preserved',()=>{
  assert.equal(Receipt.toolResultForModel('send_redpacket',{id:'t1',amountYuan:5.2,note:'奶茶',deliveryStatus:'delivered'}).result,'已发出红包，已扣款。');
  assert.equal(Receipt.toolResultForModel('send_transfer',{id:'t2',amountYuan:10,deliveryStatus:'delivered'}).result,'已发出转账，已扣款。');
  assert.equal(Receipt.toolResultForModel('handle_payment',{type:'redpacket',status:'received',amountYuan:5.2}).result,'已领取红包。');
  assert.equal(Receipt.toolResultForModel('handle_payment',{type:'transfer',status:'returned',amountYuan:10}).result,'已退还转账。');

  assert.equal(Response.dialogueText('我拍了拍衣服上的灰尘。',undefined,{names:['林小暖']}),'我拍了拍衣服上的灰尘。');
  assert.equal(Response.dialogueText('我拍了拍你的头！',undefined,{names:['林小暖']}),'我拍了拍你的头！');
  assert.equal(Response.unsupportedMaterial('用户偏好赛博朋克风格',['我超爱赛博朋克风格']),false);
  assert.equal(Response.unsupportedMaterial('用户要求喊我小圆',['以后喊我小圆']),false);
});

test('Batch 3: voice action cue, emoticon boundaries, unknown stage tags, omni empty throw',async()=>{
  const s1=Voice.prepareSpeech('今天过考啦（开心，今晚请你吃火锅）');
  assert.match(s1.displayText,/今晚请你吃火锅/);
  const s2=Voice.prepareSpeech('8/15号去玩 (2028) 用 Windows XP 和 iPhone 8P 听 8D环绕');
  assert.match(s2.ttsText,/8\/15号/);
  assert.match(s2.ttsText,/2028/);
  assert.match(s2.ttsText,/Windows XP/);
  assert.match(s2.ttsText,/iPhone 8P/);
  assert.match(s2.ttsText,/8D环绕/);
  const s3=Voice.prepareSpeech('[撒娇]你终于回来啦[捂脸]');
  assert.equal(s3.displayText,'你终于回来啦');
  assert.equal(s3.ttsText,'你终于回来啦');

  await assert.rejects(()=>Audio.understand({kind:'stt',model:'qwen3.8-omni-flash',protocol:'qwen-omni'},'data:audio/wav;base64,UklGRg==',{
    send:async()=>({choices:[{message:{content:'```json\n{"text":"   ","contentEmotion":"","voiceEmotion":""}\n```'}}]})
  }),/未识别出文字/);
});

test('Batch 4: media-feedback strips silence placeholders & handles leading voice tags; image forwards aspectRatio; stickers comfort intent',()=>{
  assert.equal(MediaFeedback.cleanReply({message:{content:'（留空）'}},{}),'');
  assert.equal(MediaFeedback.cleanReply({message:{content:'[留空]'}},{}),'');
  assert.equal(MediaFeedback.cleanReply({message:{content:'（不接话）'}},{}),'');
  assert.equal(MediaFeedback.cleanReply({message:{content:'[轻笑]好不好看呀'}},{}),'好不好看呀');

  const g=ImageProv.submission({sourceTemplate:'google',sourceProtocol:'gemini-native',imageProtocol:'gemini-native-image',model:'gemini-2.5-flash-image',baseUrl:'https://example.invalid'},'sunset',[],'1024x1360');
  assert.equal(g.options.body.generationConfig.imageConfig.aspectRatio,'3:4');

  const s=S.initial();S.apply(s,'role.save',{name:'林小暖'});R.ensure(s);
  const role=s.roles[0],url='/api/media/a1.png';
  role.stickers=[{id:'hug-1',image:url,createdAt:1}];
  s.stickerSemantics={[Stickers.key(url)]:{status:'ready',meaning:'温柔抱抱安慰',tags:['安慰','抱抱'],usage:'对方难过委屈时安慰',description:'抱抱'}};
  const hit=Stickers.readyStickers(s,role,{checkReadable:false});
  assert.equal(hit.length,1);
  assert.equal(Stickers.matchingSticker(s,role,'不要难过，安慰一下',{dataDir:null,checkReadable:false}),null);
  assert.equal(Stickers.matchingSticker(s,role,'抱抱安慰',{dataDir:null,checkReadable:false})?.id||null,null);
  assert.equal(Stickers.get(s,url)?.status,'ready');
});

test('Batch 5: moments phone date false positive fixed; reactUserMoments handles pendingMentions without schedule; outreach recover',async()=>{
  const s=S.initial();S.apply(s,'role.save',{name:'林小暖'});R.ensure(s);s.settings.timezone='UTC';
  const r=s.roles[0];r.momentsAutoEnabled=true;
  assert.doesNotThrow(()=>Life.assertNoPrivateQuote(s,r.id,'135 2026.12.31 跨年快乐'));
  assert.throws(()=>Life.assertNoPrivateQuote(s,r.id,'电话 139 0000 0000'),{code:'MOMENT_PRIVATE_QUOTE'});

  const m={id:'u-post-1',authorId:'me',content:'今天傍晚晚霞好好看',visibility:'all',likes:[],comments:[],pendingMentions:[r.id],createdAt:Date.now()};
  s.moments.push(m);
  const ctx={
    getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:r.id,settings:R.values(s,'actions'),
    now:Date.now(),clock:Date.now,signal:new AbortController().signal,
    scheduleSnapshot:()=>null,
    modelApi:{call:async()=>({message:{content:JSON.stringify({skip:false,like:true,comment:'橘色晚霞好治愈～'})}})}
  };
  const res=await Life.reactUserMoments(ctx);
  assert.equal(res.status,'reacted');
  assert.equal(res.liked,true);
  assert.equal(res.commented,true);
  assert.deepEqual(m.likes,[r.id]);
  assert.equal(m.comments[0].content,'橘色晚霞好治愈～');
  assert.equal(m.pendingMentions,undefined);

  s.engine.data.outreach??={records:{}};
  s.engine.data.outreach.records??={};
  s.engine.data.outreach.records[r.id]={pending:{id:'stale-ticket',committed:false,expiresAt:Date.now()+60000}};
  Outreach.recover(s);
  assert.equal(s.engine.data.outreach.records[r.id].pending,undefined);
});

test('Batch 6: forget_memory broad keyword does not poison forgetMarkers; forgetKey lowercases; rerank parses meta.tokens & return_documents:false',async t=>{
  assert.equal(Facts.forgetKey('ABC-123！'),'abc-123');
  const s=S.initial();S.apply(s,'role.save',{name:'林小暖'});R.ensure(s);
  const r=s.roles[0],u1=S.message(s,r,'user','我工作好累，每天加班写报告','text',{status:'sent'});
  const u2=S.message(s,r,'user','忘掉加班那条吧','text',{status:'pending'});
  const card=MemoryStore.upsertCard(null,s,r.id,{id:'c1',content:'用户最近在公司加班写报告',origin:'auto',sourceMessageIds:[u1.id]});
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:r.id,kind:'chat',liveChat:true,targetId:u2.id,liveRequestIds:new Set([u2.id])};
  const out=await Memory.tools[0].execute('forget_memory',{memoryId:card.id,keyword:'加班'},ctx);
  assert.equal(out.forgotten,true);
  const markers=s.engine.data.memory.forgetMarkers?.[r.id]||{};
  assert.ok(!Object.values(markers).flat().some(m=>m?.term==='加班'));

  const u3=S.message(s,r,'user','我最喜欢抹茶','text',{status:'sent'});
  assert.equal(Memory.embeddingIdentity({settings:{ai:{assign:{embedding:'e1'},sources:[{id:'src',baseUrl:'https://ex.invalid'}],models:[{id:'e1',sourceId:'src',model:'m',dimensions:1024}]}}})!==
    Memory.embeddingIdentity({settings:{ai:{assign:{embedding:'e1'},sources:[{id:'src',baseUrl:'https://ex.invalid'}],models:[{id:'e1',sourceId:'src',model:'m',dimensions:512}]}}}),true);

  const rec=Models.usageRecord({id:'rr',model:'qwen-rerank',kind:'rerank'},'rerank',['q','d'],{meta:{tokens:{input_tokens:42}}},{success:true,durationMs:100});
  assert.equal(rec.inputTokens,42);
  assert.equal(rec.inputEstimated,false);
  assert.equal(rec.outputEstimated,false);
  assert.equal(rec.estimated,false);

  let sentBody;
  t.mock.method(require('../lib/providers.cjs'),'request',async(_c,_p,opts)=>{sentBody=opts.body;return {output:{results:[{index:0,relevance_score:0.9}]}};});
  const ranked=await Models.rerank({settings:{ai:{assign:{rerank:'rr'},sources:[{id:'src',baseUrl:'https://ex.invalid',key:'k',kinds:['rerank']}],models:[{id:'rr',sourceId:'src',model:'qwen-rerank',kind:'rerank',enabled:true}]}}},'q',['doc']);
  assert.equal(sentBody.return_documents,false);
  assert.deepEqual(ranked,[{index:0,score:0.9}]);
  assert.ok(u3.id);
});

test('Batch 6: summary copy relaxation, schedule natural triggers & sports outfit, isReplying vs composing',async()=>{
  const lines=['用户：早安呀','你：早安，昨晚睡得好吗','用户：还可以','你：那就好，记得吃早饭','用户：嗯嗯吃啦','你：棒棒哒'];
  assert.doesNotThrow(()=>Summary.validateSummary('双方互道早安，用户表示睡得还可以并已吃早饭。',lines));

  assert.equal(ScheduleCore.hasChangeTrigger('我们这周末去露营吧','好呀'),true);
  assert.equal(ScheduleCore.hasChangeTrigger('帮我换条裙子穿吧',''),true);
  assert.equal(ScheduleCore.hasChangeTrigger('到家告诉我一声哦',''),true);
  assert.equal(ScheduleCore.hasChangeTrigger('明天不去露营了',''),true);
  const slots=ScheduleCore.repairSlots([{start:'09:00',end:'10:00',activity:'晨跑',outfitType:'sports'}],'林小暖');
  assert.equal(slots.find(x=>x.activity==='晨跑').outfitType,'sports');

  const rt=require('../lib/engine/runtime.cjs').create({getState:()=>S.initial(),mutate:fn=>({value:fn(S.initial()),state:S.initial()}),isInitialized:()=>false});
  try{
    assert.equal(typeof rt.isReplying,'function');
    assert.equal(rt.isReplying('r1'),false);
    rt.userTyping('r1',{stamp:1});
    assert.equal(rt.isBusy('r1'),true);
    assert.equal(rt.isReplying('r1'),false);
  }finally{
    await rt.close();
  }
});

test('Rework B1/B3/P3/P4/P5/P6: partial mention retry, Sunday 下周末, profile no-op, sparse stream index, audio brace loop, dominant language',async t=>{
  // B1: partial comment failure preserves liked=true and pending retry without clearing mention
  const s=S.initial();S.apply(s,'role.save',{name:'林小暖'});R.ensure(s);s.settings.timezone='UTC';
  const r=s.roles[0];r.momentsAutoEnabled=true;
  const post={id:'pm1',authorId:'me',content:'晚霞',visibility:'all',likes:[],comments:[],pendingMentions:[r.id],createdAt:Date.now()};
  s.moments.push(post);
  let commentCalls=0;
  const ctx={
    getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:r.id,settings:R.values(s,'actions'),
    now:Date.now(),clock:Date.now,signal:new AbortController().signal,scheduleSnapshot:()=>null,
    modelApi:{call:async()=>({message:{content:JSON.stringify({skip:false,like:true,comment:'真好看呀'})}})},
    executeAction:async(name,args,atomic)=>{
      if(name==='comment_moment'&&++commentCalls===1)throw Object.assign(new Error('temp fail'),{status:503});
      return require('../lib/engine/actions.cjs').execute(name,args,atomic);
    }
  };
  await assert.rejects(()=>Life.reactUserMoments(ctx),/temp fail/);
  assert.deepEqual(post.likes,[r.id]);
  assert.deepEqual(post.pendingMentions,[r.id]);
  assert.equal(s.engine.data.lifeMoments.userPosts[r.id].pm1.status,'pending');
  assert.equal(s.engine.data.lifeMoments.userPosts[r.id].pm1.liked,true);

  // B3: Sunday meetingDay('下周末') === +6 days (not +13)
  const src=fs.readFileSync(path.join(__dirname,'../lib/engine/modules/schedule.cjs'),'utf8');
  const fnMatch=src.match(/function meetingDay\(text,today,weekday\)\{[\s\S]*?\n\}/);
  assert.ok(fnMatch);
  const T=require('../lib/engine/time.cjs');
  const meetingDay=new Function('T',fnMatch[0]+'\nreturn meetingDay;')(T);
  assert.equal(meetingDay('这周末','2026-12-27',7),'2026-12-27');
  assert.equal(meetingDay('下周末','2026-12-27',7),'2027-01-02');
  assert.equal(meetingDay('这周末','2026-12-26',6),'2026-12-26');
  assert.equal(meetingDay('下周末','2026-12-26',6),'2027-01-02');

  // P3: update_own_profile no-op returns alreadyUpToDate
  r.bio='今天也在好好生活';
  const noOp=await require('../lib/engine/actions.cjs').execute('update_own_profile',{signature:'今天也在好好生活'},{getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:r.id,settings:R.values(s,'actions'),now:Date.now});
  assert.equal(noOp.alreadyUpToDate,true);

  // P4: sparse stream index 2 + unindexed new id doesn't collide
  const parser=Stream.create();
  parser.feed(Buffer.from('data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[{index:2,id:'c2',type:'function',function:{name:'pat_user',arguments:'{}'}}]}}]})+'\n\n'));
  parser.feed(Buffer.from('data: '+JSON.stringify({choices:[{index:0,delta:{tool_calls:[{id:'c0',type:'function',function:{name:'pat_user',arguments:'{}'}},{id:'c1',type:'function',function:{name:'pat_user',arguments:'{}'}}]}}]})+'\n\n'));
  parser.feed(Buffer.from('data: '+JSON.stringify({choices:[{index:0,delta:{},finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n'));
  const got=parser.finish().choices[0].message.tool_calls;
  assert.equal(got.length,3);
  assert.deepEqual(new Set(got.map(x=>x.id)),new Set(['c0','c1','c2']));

  // P5: audio brace-matching continues past non-JSON brace prefix
  const parsed=await Audio.understand({kind:'stt',model:'qwen3.8-omni-flash',protocol:'qwen-omni'},'data:audio/wav;base64,UklGRg==',{
    send:async()=>({choices:[{message:{content:'{注：略} {"text":"你好呀","contentEmotion":"","voiceEmotion":""}'}}]})
  });
  assert.equal(parsed.text,'你好呀');

  // P6: dominant script detection keeps Chinese when a single Japanese particle appears
  const nativeSrc=fs.readFileSync(path.join(__dirname,'../lib/provider-native.cjs'),'utf8');
  assert.match(nativeSrc,/kana>0&&kana>=han&&kana>=hangul/);
});
