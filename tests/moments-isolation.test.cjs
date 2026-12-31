// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {sampleState}=require('../scripts/sample-data.cjs');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),A=require('../lib/engine/actions.cjs'),D=require('../lib/engine/delivery.cjs');
const Moments=require('../lib/engine/modules/life-moments.cjs'),MemoryStore=require('../lib/engine/memory-store.cjs');

function fixture({capabilities=['text']}={}){
  let state=sampleState();const roleId=state.roles[0].id;
  state.messages=[];state.moments=[];state.settings.timezone='UTC';
  state.settings.ai.sources.push({id:'isolated',name:'隔离假模型',baseUrl:'http://isolated.invalid',key:'never-sent',builtin:false});
  state.settings.ai.models.push({id:'isolated',sourceId:'isolated',model:'isolated',kind:'chat',capabilities,maxContextTokens:128000});
  state.settings.ai.assign.chat='isolated';
  for(const role of state.roles)role.momentsAutoEnabled=false;
  R.apply(state,'schedule',{enabled:false});
  const config={id:'isolated',capabilities,maxContextTokens:128000},requests=[];
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  const modelApi={resolve:()=>config,call:async(_s,request)=>{
    const messages=await request.prepareMessages(config,structuredClone(request.messages));
    request.beforeRequest?.();
    requests.push({purpose:request.purpose,messages,tools:request.tools});
    return {message:{content:'[轻笑]【语音】阳光照进来了。[耳语]风也很舒服。'},model:config,modelId:'isolated'};
  }};
  return {roleId,getState,mutate,modelApi,config,requests};
}

test('公开朋友圈在模型适配前后均隔离私聊历史、摘要、记忆、用户画像和聊天提示',async()=>{
  const f=fixture();
  f.mutate(s=>{
    const role=S.role(s,f.roleId);role.prompt='PUBLIC_ROLE_PERSONA';
    S.message(s,role,'user','PRIVATE_CHAT_TOPIC');S.message(s,role,'assistant','PRIVATE_CHAT_REPLY');
    s.memories.push({id:S.id(),roleId:role.id,content:'PRIVATE_CHAT_TOPIC PRIVATE_MEMORY_DETAIL',createdAt:1});
    s.engine.summaries[role.id]={text:'PRIVATE_SUMMARY_DETAIL',coveredUntil:0};
    MemoryStore.saveProfile(undefined,s,role.id,{basic:{姓名:'PRIVATE_PROFILE_DETAIL'}});
    s.engine.data.outreach={replyFacts:{[role.id]:['PRIVATE_OUTREACH_DETAIL']}};
  });
  const before=f.getState();
  await P.run({...f,kind:'moment',replyGuidance:true,instruction:'写一条公开朋友圈。'});
  assert.equal(f.requests.length,1);
  const request=f.requests[0],serialized=JSON.stringify(request.messages);
  assert.equal(request.purpose,'chat');assert.equal(request.messages.length,2);
  assert.equal(request.messages[0].role,'system');assert.match(request.messages[0].content,/^# 角色设定[^\n]*\n角色设定：PUBLIC_ROLE_PERSONA\n/);
  assert.deepEqual(request.messages[1],{role:'user',content:'写一条公开朋友圈。'});
  assert.doesNotMatch(serialized,/PRIVATE_|system_reminder|【前情衔接】|【回复要求】|用户画像|声音标签/);
  assert.deepEqual(f.getState().messages,before.messages);
  assert.deepEqual(f.getState().engine.data.outreach,before.engine.data.outreach);
});

test('公开朋友圈不会读取旧私聊图片，也不会为它额外请求识图',async t=>{
  const ModelImages=require('../lib/engine/model-images.cjs'),prepare=ModelImages.prepare;
  t.after(()=>{ModelImages.prepare=prepare;});
  ModelImages.prepare=async()=>assert.fail('朋友圈不应读取私聊图片');
  for(const capabilities of [['text'],['text','image']]){
    const f=fixture({capabilities});
    f.mutate(s=>{
      const role=S.role(s,f.roleId);
      S.message(s,role,'user','/api/media/PRIVATE_IMAGE.png','image');
      s.settings.ai.assign.caption='isolated';
      s.settings.ai.models.find(model=>model.id==='isolated').capabilities=['text','image'];
      R.apply(s,'memory',{enabled:false});
    });
    await P.run({...f,kind:'moment',dataDir:'isolated-no-private-media',instruction:'写一条公开朋友圈。'});
    assert.deepEqual(f.requests.map(request=>request.purpose),['chat']);
    assert.doesNotMatch(JSON.stringify(f.requests),/PRIVATE_IMAGE|missing-private-chat/);
  }
});

test('朋友圈运行不会消费待发私聊或清掉下一轮私聊的前情，正文剥离语音标签',async()=>{
  const f=fixture();
  f.mutate(s=>{
    const role=S.role(s,f.roleId);S.message(s,role,'user','PRIVATE_PENDING_CHAT','text',{status:'pending'});
    s.engine.data.outreach={replyFacts:{[role.id]:['PRIVATE_OUTREACH_DETAIL']}};
  });
  const before=f.getState(),runtime=Runtime.create(f);
  try{
    assert.equal(runtime.initiate(f.roleId,{kind:'moment',instruction:'写一条公开朋友圈。'}),true);
    const deadline=Date.now()+3000;
    while(runtime.isBusy(f.roleId)){if(Date.now()>deadline)throw Error('朋友圈运行超时');await wait(5);}
    const after=f.getState();
    assert.deepEqual(after.messages,before.messages);
    assert.deepEqual(after.engine.data.outreach,before.engine.data.outreach);
    assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
    assert.equal(after.moments.length,1);assert.equal(after.moments[0].content,'阳光照进来了。风也很舒服。');
  }finally{await runtime.close();}
});

test('朋友圈正文、发圈动作、评论动作和拍照等待文案剥离混排语音标签',async()=>{
  for(const raw of ['[轻笑][耳语]【语音】花开了','【语音】[轻笑]花开了[耳语]','[轻笑]【语音】[耳语]花开了','[轻笑]\n【语音】[耳语]花开了','花开了[轻笑]【语音】[耳语]']){
    assert.equal(Moments.publicText(raw),'花开了');
    assert.equal(D.photoWaitingText(raw),'花开了');
    const f=fixture(),posted=await A.execute('post_moment',{text:raw},f);
    const state=f.getState(),moment=state.moments.find(m=>m.id===posted.momentId);
    assert.equal(moment.content,'花开了');
    await A.execute('comment_moment',{momentId:moment.id,text:raw},f);
    assert.equal(f.getState().moments[0].comments[0].content,'花开了');
    assert.equal(f.getState().messages.length,0);
  }
  const f=fixture();
  await assert.rejects(A.execute('post_moment',{text:'[轻笑]【语音】[耳语]'},f),/朋友圈不能为空/);
  assert.equal(f.getState().moments.length,0);
});
test('手动朋友圈一次起草，使用日程和锁脸配图，不暗中重写正文，生图失败如实报错不静默发纯文字',async t=>{
  const selfie=R.get('selfie'),at=Date.parse('2026-11-17T10:00:00Z');
  const image='data:image/png;base64,aW1hZ2U=';
  let failPhoto=false;
  const generate=t.mock.method(selfie,'generateRolePhoto',async(state,role,options)=>{
    assert.equal(options.kind,'outfit');
    assert.deepEqual(role.faceReferences,[image]);
    assert.equal(R.get('schedule').currentState(state,role.id,at).outfit,'蓝色衬衫');
    options.beforeRequest();
    if(failPhoto)throw Error('测试图像请求失败');
    return [{id:'round2-photo',image,createdAt:at}];
  });
  for(failPhoto of [false,true]){
    const f=fixture({capabilities:['text','image']});
    f.mutate(s=>{
      R.apply(s,'schedule',{enabled:true});
      R.get('schedule').saveForRole(s,f.roleId,{outfit:'蓝色衬衫',weather:{summary:'晴'},slots:[{start:'09:00',end:'18:00',activity:'读书',scene:'咖啡厅',phone:'free'}]},at);
      const plan=s.engine.data.schedule.days[f.roleId];
      plan.changes=['早期调整','','改到室内','窗边座位','新增休息'].map(description=>({description}));
      plan.surprises=[{triggered:true,description:'遇到了熟人'},{triggered:false,description:'未来变化'}];
      s.moments=[{authorId:f.roleId,content:'以前的动态'},{authorId:f.roleId,content:'密码是私密'}];
      S.role(s,f.roleId).faceReferences=[image];
      s.settings.ai.models.push({id:'test-image',sourceId:'isolated',model:'test-image',kind:'image',capabilities:[]});
      s.settings.ai.assign.image='test-image';
    });
    const calls=[];
    f.modelApi.call=async(_s,q)=>{
      q.beforeRequest();
      calls.push(q.purpose);
      const life=JSON.parse(q.messages[1].content);
      assert.equal(life.activity,'读书');assert.equal(life.weather,'晴');assert.equal(life.outfit,'蓝色衬衫');
      assert.deepEqual(life.changes,['改到室内','窗边座位','新增休息']);
      assert.deepEqual(life.surprises,['遇到了熟人']);assert.deepEqual(life.recentOwn,['以前的动态']);
      return {message:{content:'{"skip":false,"text":"读书很开心。","imagePrompt":"全身穿搭","kind":"outfit"}'}};
    };
    const runtime=Runtime.create({...f,now:()=>at});
    try{
      assert.equal(runtime.initiate(f.roleId,{kind:'moment',instruction:'写一条公开朋友圈。'}),true);
      const deadline=Date.now()+3000;
      while(runtime.isBusy(f.roleId)){if(Date.now()>deadline)throw Error('朋友圈运行超时');await wait(5);}
      const state=f.getState(),run=Object.values(state.engine.data.execution.runs).at(-1);
      assert.deepEqual(calls,['chat']);
      if(failPhoto){
        assert.equal(state.moments.length,2);
        assert.equal(state.engine.data.selfie?.photos?.[f.roleId]?.length||0,0);
        assert.equal(state.engine.data.actions?.roleMedia?.length||0,0);
        assert.equal(run.status,'failed');
      }else{
        const moment=state.moments.at(-1);
        assert.equal(moment.content,'读书很开心。');
        assert.deepEqual(moment.images,[image]);
        assert.equal(state.engine.data.selfie?.photos?.[f.roleId]?.length||0,1);
        assert.equal(state.engine.data.actions?.roleMedia?.length||0,1);
        assert.equal(run.modelCompletedAt,at);assert.equal(run.delivered,1);assert.equal(run.status,'completed');
      }
    }finally{await runtime.close();}
  }
  assert.equal(generate.mock.callCount(),2);
});

test('拍照记账借用支持图片的聊天模型识别小票',async t=>{
  const f=fixture({capabilities:['text','image']}),Models=require('../lib/engine/models.cjs');
  const call=t.mock.method(Models,'call',async(_s,options)=>{
    assert.equal(options.purpose,'caption');assert.equal(options.modelId,'isolated');
    assert.equal(options.messages[1].content[1].type,'image_url');
    return {parsed:options.validateResponse({content:'[{"amountCents":1500,"type":"expense","category":"其他","merchant":"商店","date":"2026-11-17","note":""}]'})};
  });
  const result=await require('../lib/providers.cjs').recognize(f.getState(),'data:image/png;base64,aW1hZ2U=');
  assert.equal(result[0].amountCents,1500);assert.equal(call.mock.callCount(),1);
});

test('手动朋友圈配图成功直接发布原正文不调配文模型，生图失败直接报错不留纯文字',async t=>{
  const f=fixture({capabilities:['text','image']}),at=Date.UTC(2026,10,15,12);
  const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  f.mutate(s=>{
    s.settings.ai.models.push({id:'image',sourceId:'isolated',model:'image',kind:'image',capabilities:[]});
    s.settings.ai.assign.image='image';
  });
  let failImage=false,captionCalls=0;
  t.mock.method(Moments,'canAttachPhoto',()=>true);
  t.mock.method(require('../lib/engine/modules/selfie.cjs'),'generateRolePhoto',async()=>{
    if(failImage)throw Object.assign(Error('假生图失败'),{upstreamStatus:500});
    return [{id:'photo',image,createdAt:at}];
  });
  t.mock.method(require('../lib/engine/models.cjs'),'resolveCaptionOrImageChat',()=>({modelId:'isolated'}));
  f.modelApi.call=async(_s,q)=>{
    if(q.purpose==='caption')captionCalls++;
    return {message:{content:'{"skip":false,"text":"今天阳光真好。","imagePrompt":"窗边自拍","kind":"selfie"}'}};
  };
  await Moments.publishManualMoment({...f,signal:new AbortController().signal,clock:()=>at,complete:()=>{}});
  assert.equal(captionCalls,0);
  const state=f.getState(),moment=state.moments.at(-1);
  assert.deepEqual(moment.images,[image]);
  assert.equal(moment.content,'今天阳光真好。');
  assert.equal(state.engine.data.selfie?.photos?.[f.roleId]?.length||0,1);
  assert.equal(state.engine.data.actions.roleMedia?.length||0,1);
  failImage=true;
  await assert.rejects(Moments.publishManualMoment({...f,signal:new AbortController().signal,clock:()=>at+60000,complete:()=>{}}),/假生图失败/);
  assert.equal(f.getState().moments.length,1);
});
