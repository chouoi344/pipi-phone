// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Memory=require('../lib/engine/modules/memory.cjs');
const wait=()=>new Promise(resolve=>setTimeout(resolve,4));
async function until(check){
  for(let i=0;i<500;i++){if(check())return;await wait();}
  assert.fail('等待模拟请求超时');
}
function fixture(t,{companion=false}={}){
  let at=Date.now(),rev=0,n=0;
  const state=S.initial(),calls=[];
  for(const name of ['甲','乙'])S.apply(state,'role.save',{name,proactive:false,outreachEnabled:false,momentsAutoEnabled:false});
  const [a,b]=state.roles.map(r=>r.id);
  for(const name of ['waiting','segments','schedule'])R.apply(state,name,{enabled:false});
  R.apply(state,'memory',{enabled:true,autoExtract:true,enableDecay:false,useEmbedding:false});
  const config={id:'chat',kind:'chat',sourceId:'sim',model:'test-chat',capabilities:['text'],maxContextTokens:128000};
  state.settings.ai.sources.push({id:'sim',name:'隔离',baseUrl:'https://test.invalid',key:'isolated'});
  state.settings.ai.models.push(config);state.settings.ai.assign.chat=config.id;
  const read=()=>structuredClone(state),mutate=fn=>{const value=fn(state);rev++;return {value,state:read()};};
  const now=()=>at,cursor=id=>state.engine.data.memory.cursors?.[id];
  const modelApi={resolve:()=>config,call:async(s,req)=>{
    if(req.prepareMessages)await req.prepareMessages(config,req.messages);
    req.beforeRequest?.();
    if(req.usagePurpose==='memory'){
      assert.equal(req.singleAttempt,true);assert.equal(req.retry,false);
      calls.push({id:req.role.id,request:req,at});
      await modelApi.onExtract?.(req);
      return {message:{content:'{"memories":[]}'},model:config};
    }
    return {message:{content:'收到啦 '+(++n)},model:config};
  }};
  const rt=Runtime.create({getState:read,getRevision:()=>rev,mutate,now,modelApi,companion});
  t.after(()=>rt.close());
  const add=(id,sender,status='sent')=>mutate(s=>S.message(s,S.role(s,id),sender,'普通对话 '+(++n),'text',{createdAt:at,status})).value;
  function turns(id,count){
    for(let i=0;i<count;i++){
      add(id,'user');add(id,'assistant');
      Memory.hooks.afterDeliver({roleId:id,kind:'chat',mutate,now,companion});
    }
  }
  const tick=async(ms,join=true)=>{at+=ms;await rt.tick();if(join)await until(()=>!rt.backgroundBusy);};
  return {a,b,state,rt,modelApi,turns,add,tick,calls,cursor,mutate};
}
for(const companion of [false,true])test('达到六轮后继续聊天会推迟整理，合并工作并按 24 条分批 companion='+companion,async t=>{
  const f=fixture(t,{companion});
  f.turns(f.a,6);await f.tick(29000);
  f.turns(f.a,7);await f.tick(29999);assert.equal(f.calls.length,0);
  await f.tick(1);assert.equal(f.calls.length,1);
  assert.equal((f.calls[0].request.messages[1].content.match(/消息ID：/g)||[]).length,24);
  assert.equal(f.cursor(f.a).backlog,true);
  await f.tick(29999);assert.equal(f.calls.length,1);
  await f.tick(1);assert.equal(f.calls.length,2);
  assert.equal((f.calls[1].request.messages[1].content.match(/消息ID：/g)||[]).length,2);
  assert.equal(f.cursor(f.a).backlog,false);
  await f.tick(3600000);assert.equal(f.calls.length,2);
});
test('未满六轮等停聊一小时，关掉自动提炼后不再自动请求',async t=>{
  const f=fixture(t);
  f.turns(f.a,2);
  await f.tick(3599999);assert.equal(f.calls.length,0);
  await f.tick(1);assert.equal(f.calls.length,1);
  f.turns(f.a,6);f.mutate(s=>R.apply(s,'memory',{autoExtract:false}));
  await f.tick(7200000);assert.equal(f.calls.length,1);
});
test('配对端不补扫服务器的闲置记录，不接管服务器的定时任务',async t=>{
  const f=fixture(t,{companion:true});f.turns(f.a,1);f.turns(f.b,6);
  delete f.cursor(f.b).localTurn;
  await f.tick(7200000);assert.equal(f.calls.length,0);
});
test('同一时间只整理一批，另一位好友开始打字就推迟队列，已发请求不重发',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.modelApi.onExtract=()=>gate.promise;
  f.turns(f.a,6);f.turns(f.b,6);
  try{
    await f.tick(30000,false);await until(()=>f.calls.length===1);
    assert.equal(f.rt.backgroundQueued,1);
    f.rt.userTyping(f.b,{stamp:1});
    assert.equal(f.calls[0].request.signal.aborted,false);
  }finally{gate.resolve();}
  await until(()=>!f.rt.backgroundBusy);assert.equal(f.calls.length,1);
  await f.tick(29999);assert.equal(f.calls.length,1);
  await f.tick(1);assert.deepEqual(f.calls.map(c=>c.id),[f.a,f.b]);
});
test('慢提炼尚未结束也能回复，后来聊天的轮数不被旧结果抹掉',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.turns(f.a,6);f.modelApi.onExtract=()=>gate.promise;
  try{
    await f.tick(30000,false);await until(()=>f.calls.length===1);
    const row=f.add(f.a,'user','pending');
    f.rt.enqueue(f.a,row.id);
    await until(()=>!f.rt.isBusy(f.a));
    assert.equal(row.status,'sent',row.error);
    assert.equal(f.state.messages.at(-1).sender,'assistant');
    assert.equal(f.calls[0].request.signal.aborted,false);
  }finally{gate.resolve();}
  await until(()=>!f.rt.backgroundBusy);
  assert.equal(f.cursor(f.a).roundsSinceExtract,1);
  await f.tick(30000);assert.equal(f.calls.length,1);
});
for(const [name,info] of [['余额不足',{upstreamStatus:402}],['未授权',{upstreamStatus:401}],['配置错误',{code:'PROVIDER_UNCONFIGURED'}],['结果未知',{resultUnknown:true}]])
test(name+'不自动重发，保留待补范围',async t=>{
  const f=fixture(t);f.turns(f.a,6);
  f.modelApi.onExtract=()=>{throw Object.assign(new Error(name),info);};
  await f.tick(30000);await f.tick(600000);await f.tick(7200000);
  assert.equal(f.calls.length,1);
  assert.equal(f.cursor(f.a).failedRanges[0].paused,true);
  assert.equal(f.cursor(f.a).failedRanges[0].ids.length,12);
});
