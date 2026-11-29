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
