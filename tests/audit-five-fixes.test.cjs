// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Models=require('../lib/engine/models.cjs');
const {appFunction}=require('./fixtures/app-source.cjs');
const audio='data:audio/wav;base64,'+fs.readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');

function temporary(t,close){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'five-fixes-'));
  t.after(async()=>{
    await close?.();
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return dir;
}
function fixture(){
  const s=S.initial();
  S.apply(s,'role.save',{name:'小许',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const ai=s.settings.ai;
  ai.sources.push({id:'local',name:'隔离测试',baseUrl:'https://isolated.invalid/v1',key:'local-only',kinds:['chat','stt']});
  ai.models.push({id:'chat',model:'test-chat',kind:'chat',sourceId:'local',capabilities:['text','tool_use'],maxContextTokens:128000});
  return {s,ai,role:s.roles[0]};
}
function browser(s){
  const state={settings:{ai:Models.sanitize(s.settings.ai)}};
  const window={PipiChatReadiness:require('../public/chat-readiness.js'),Pipi:{getState:()=>state}};
  const ctx=vm.createContext({window,state,URL});
  for(const file of ['model-settings','engine-ui'])vm.runInContext(fs.readFileSync(require.resolve('../public/'+file+'.js'),'utf8'),ctx);
  return ctx;
}

for(const mode of ['仅 Whisper','独立理解','理解已停用','理解已移除','旧空值','旧缺字段']){
  test('语音条发送、手动转写和失败重发共用选择策略 · '+mode,async t=>{
    const {s,ai,role}=fixture(),calls=[];
    const stt={id:'asr',model:'whisper-1',sourceId:'local',kind:'stt',protocol:'transcription',capabilities:[]};
    ai.models.push(stt);
    Object.assign(ai.assign,{chat:'chat',stt:'asr',voiceUnderstanding:''});
    if(mode==='旧缺字段')delete ai.assign.voiceUnderstanding;
    if(mode==='旧空值')ai.assign.voiceUnderstanding=null;
    if(mode.startsWith('理解')||mode==='独立理解'){
      ai.assign.voiceUnderstanding='omni';
      if(mode!=='理解已移除')ai.models.push({...stt,id:'omni',model:'qwen3-omni-flash',protocol:'audio-chat',enabled:mode!=='理解已停用'});
    }
    const expected=mode==='独立理解'?'omni':'asr';
    assert.equal(browser(s).window.PipiEngine.serviceReady('voiceUnderstanding'),true);
    assert.equal(Models.resolve(s,'stt').id,'asr');
    const prior=ai.assign.voiceUnderstanding;
    t.mock.method(require('../lib/provider-audio.cjs'),'understand',async model=>{
      calls.push(model.id);
      if(calls.length===3)throw Error('模拟服务拒绝本次请求');
      return {text:'听到了',contentEmotion:'',voiceEmotion:''};
    });
    R.ensure(s);R.get('schedule').saveSettings(s,role.id,{enabled:false});
    for(const id of ['memory','segments','waiting'])R.apply(s,id,{enabled:false});
    const read=()=>structuredClone(s),mutate=fn=>({value:fn(s),state:read()});
    const runtime=require('../lib/engine/runtime.cjs').create({getState:read,mutate,modelApi:{
      resolve:()=>ai.models[0],call:async()=>({model:ai.models[0],modelId:'chat',message:{content:'好的。'}})
    }});
    t.after(()=>runtime.close());
    const routes=require('../lib/routes/chat.cjs').create({
      read,readMeta:read,mutate,runtime,options:{},inFlight:0,backgroundInFlight:0,rate(){},
      messageStore:{byId:id=>read().messages.find(m=>m.id===id)},stateResponse:(_,__,extra)=>extra,json:(_,__,body)=>body
    });
    const voice=(sender='user')=>S.message(s,role,sender,'','voice',{status:sender==='user'?'pending':'sent',meta:{audio,durationMs:1000}});
    const idle=async()=>{
      const deadline=Date.now()+5000;
      while(runtime.isBusy(role.id)||runtime.active){assert.ok(Date.now()<deadline,'语音任务未结束');await delay(10);}
    };
    const sent=voice();runtime.enqueue(role.id,sent.id);await idle();
    assert.equal(sent.status,'sent');assert.equal(sent.meta.transcript,'听到了');
    const manual=voice('assistant');
    for(let i=0;i<2;i++)assert.equal((await routes.postVoiceTranscribe({},null,'local',{messageId:manual.id})).text,'听到了');
    const failed=voice();runtime.enqueue(role.id,failed.id);await idle();
    assert.equal(failed.status,'error');assert.equal(calls.length,3,'请求失败不能自动换模型或重发');
    await routes.postChatRetry({},null,'local',{messageId:failed.id});await idle();
    assert.equal(failed.status,'sent');assert.equal(failed.meta.transcript,'听到了');
    assert.deepEqual(calls,Array(4).fill(expected));assert.equal(ai.assign.voiceUnderstanding,prior);
  });
}
test('语音条两种用途均不可用时不调用服务，也不擅自选择其他库存模型',()=>{
  const {s,ai}=fixture();
  ai.sources.push({id:'local-stt',kind:'stt',name:'备用转写',baseUrl:'https://isolated.invalid/v1',key:'local-only'});
  ai.models.push({id:'spare',model:'whisper-1',kind:'stt',sourceId:'local-stt',capabilities:[]});
  for(const missing of [false,true]){
    if(missing){ai.assign.stt='spare';ai.sources.find(x=>x.id==='local-stt').key='';}
    assert.equal(browser(s).window.PipiEngine.serviceReady('voiceUnderstanding'),false);
    assert.throws(()=>Models.resolveVoiceModel(s),{code:'PROVIDER_UNCONFIGURED'});
  }
});

test('全分组完成后等弹窗真正关闭，只返回仍有效的原聊天',async()=>{
  for(const change of ['正常','换好友','换页面','模型改变','好友消失','弹出新窗口','还有未保存修改']){
    const {s,ai,role}=fixture();ai.assign.chat='chat';
    const ctx=browser(s),frames=[],origin={name:'chat',arg:role.id};
    let release,backs=0;
    const closed=new Promise(resolve=>{release=resolve;});
    Object.assign(ctx,{route:{name:'providers'},guideOrigin:origin,navStack:[origin],
      roleById:id=>id===role.id&&change!=='好友消失'&&role,
      afterOverlayBack:()=>closed,modalOpen:false,modalSaveInProgress:true,
      hasPageDraft:()=>change==='还有未保存修改',requestAnimationFrame:fn=>frames.push(fn),
      goBack:()=>backs++});
    vm.runInContext(appFunction('finishChatModelGuide','app'),ctx);
    ctx.finishChatModelGuide('chat');
    const completed=frames.shift()();
    assert.equal(backs,0);
    ctx.modalSaveInProgress=false;
    if(change==='换好友')ctx.guideOrigin={name:'chat',arg:'another'};
    if(change==='换页面')ctx.route={name:'providers'};
    if(change==='模型改变')ctx.state.settings.ai.assign.chat='';
    if(change==='弹出新窗口')ctx.modalOpen=true;
    release();await completed;
    assert.equal(backs,change==='正常'?1:0,change);
  }
});

for(const available of [true,false])test('从聊天配置主模型 · '+(available?'已有可用模型':'先入库再选择'),async()=>{
  const {s,ai,role}=fixture();ai.models[0].enabled=available;
  const ctx=browser(s),history=[],frames=[],origin={name:'chat',arg:role.id};
  Object.assign(ctx,{route:origin,navStack:[origin],guideOrigin:null,modalOpen:false,
    ensureInteractionMetadata:async()=>true,hasPageDraft:()=>false,afterOverlayBack:async()=>{},
    requestAnimationFrame:fn=>frames.push(fn),goBack:()=>history.push('back'),
    showView:(name,arg,back,replace)=>{history.push(replace?'replace '+name:name);ctx.route={name,arg};}
  });
  ctx.window.Pipi.showView=ctx.showView;
  for(const name of ['openChatModelGuide','continueChatModelGuide','takeChatModelGuide','finishChatModelGuide'])
    vm.runInContext(appFunction(name,'app'),ctx);
  await ctx.openChatModelGuide();
  assert.deepEqual(history,[available?'engine-home':'providers']);
  if(!available){
    ctx.continueChatModelGuide();assert.equal(frames.length,0);
    ctx.state.settings.ai.models[0].enabled=true;
    ctx.continueChatModelGuide();await frames.shift()();
    assert.deepEqual(history,['providers','replace engine-home']);
  }
  assert.equal(ctx.takeChatModelGuide(),true);assert.equal(ctx.takeChatModelGuide(),false);
  ctx.finishChatModelGuide();assert.equal(history.at(-1),'back');assert.equal(ctx.guideOrigin,null);
  ctx.route={name:'providers'};ctx.continueChatModelGuide();ctx.finishChatModelGuide();
  assert.equal(frames.length,0);assert.equal(history.filter(x=>x==='back').length,1);
  ctx.route=origin;
  const delayed=ctx.openChatModelGuide();ctx.route={name:'chats'};await delayed;
  assert.equal(ctx.guideOrigin,null,'加载资料时已离开原聊天，不应跳回配置页');
});

for(const type of ['redpacket','transfer'])test('单发'+type+'按收款好友入队，保留去重、总开关和全局回退',async()=>{
  const {s,ai,role}=fixture(),queued=[];
  ai.models.push({...ai.models[0],id:'personal',model:'friend-chat'});
  Object.assign(role,{rolePersonaId:'bound',personaModel:true,modelId:'personal'});
  S.apply(s,'role.save',{name:'另一位好友'});
  const other=s.roles.find(r=>r.id!==role.id);
  const routes=require('../lib/routes/state.cjs').create({read:()=>s,mutate:fn=>({value:fn(s),state:s}),metadataActions:new Set(),
    runtime:{enqueue:(...args)=>queued.push(args)},stateResponse:()=>({}),json:(_,status)=>assert.equal(status,200)});
  const pay=(id,requestId)=>routes.postAction({},null,{type:'wallet.transfer',payload:{roleId:id,type,amountCents:100,requestId}});
  const original=s.wallet.balanceCents;
  assert.equal(Models.readyChatModel(s),null);
  assert.equal(Models.readyChatModel(s,{role}).id,'personal');
  await pay(role.id,'payment-first');await pay(role.id,'payment-first');
  assert.equal(s.wallet.balanceCents,original-100);assert.equal(s.wallet.transactions[0].status,'pending');
  assert.deepEqual(queued,[[role.id,s.messages.find(m=>m.type===type).id]]);
  await pay(other.id,'payment-other');assert.equal(queued.length,1);
  ai.models[1].enabled=false;await pay(role.id,'payment-disabled');assert.equal(queued.length,1);
  ai.assign.chat='chat';assert.equal(Models.readyChatModel(s,{role}).id,'chat');
  await pay(role.id,'payment-global');assert.equal(queued.length,2);
  ai.models[1].enabled=true;assert.equal(Models.readyChatModel(s,{role}).id,'personal');
  R.apply(s,'actions',{allowPayments:false});
  assert.equal(R.tools(s,role).some(t=>t.function.name==='handle_payment'),false);
  assert.equal(require('../lib/engine/modules/actions.cjs').paymentAvailability(s,role).canReceive,false);
});

test('手动新增按描述、类别、照片去重，日程仍按已有穿搭匹配且不覆盖原件',t=>{
  const dataDir=temporary(t),{s,role}=fixture(),schedule=R.get('schedule');
  const image='data:image/png;base64,'+fs.readFileSync(require.resolve('../scripts/demo-assets/receipt.png')).toString('base64');
  const other='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwCsj7DwADmAHwphbYCgAAAABJRU5ErkJggg==';
  const add=(photo,category='外出',description='黄色短袖')=>schedule.addWardrobeItem(s,role.id,{description,category,image:photo},{dataDir});
  const first=structuredClone(add(image)),second=add(other),home=add(image,'居家'),empty=add('');
  assert.equal(new Set([first.id,second.id,home.id,empty.id]).size,4);
  assert.equal(add(image).id,first.id);assert.equal(add(first.image).id,first.id);
  assert.equal(add(undefined).id,empty.id);assert.equal(add(other).id,second.id);
  const data=s.engine.data.schedule;
  data.days[role.id]={day:'2026-02-16',outfits:{outdoor:{description:'黄色，短袖。',temporary:true},home:{description:'黄色短袖',id:home.id}}};
  assert.equal(schedule.collectTodayOutfit(s,role.id,'outdoor').id,first.id);
  assert.equal(schedule.collectTodayOutfit(s,role.id,'home').id,home.id);
  assert.deepEqual(data.wardrobes[role.id],[first,second,home,empty]);
  assert.notEqual(add(image,'外出','黄色，短袖。').id,first.id);
});

test('处理中图片仅给 img-src 增加 blob，不放开脚本、网络或外部图片',async t=>{
  let app;
  const dataDir=temporary(t,()=>app?.close());
  app=require('../server.cjs').createApp({host:'127.0.0.1',port:0,dataDir,
    mediaTimers:false,resetPassword:false,updates:{updateDir:''},fcm:{credentialFile:''},providerUrlAllowlist:[]});
  const {port}=await app.listen();
  const response=await fetch('http://127.0.0.1:'+port+'/');
  assert.equal(response.status,200);await response.arrayBuffer();
  const csp=response.headers.get('content-security-policy').split(';').map(s=>s.trim());
  assert.ok(csp.includes("img-src 'self' data: blob:"));assert.ok(csp.includes("connect-src 'self'"));
  assert.ok(csp.includes("default-src 'self'"));assert.ok(csp.includes("object-src 'none'"));
  assert.match(csp.find(s=>s.startsWith('script-src ')),/^script-src 'self'(?: 'sha256-[\w+/=]+')*$/);
  assert.deepEqual(csp.filter(s=>s.includes('blob:')),["img-src 'self' data: blob:","media-src 'self' data: blob:"]);
});
