// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sampleState}=require('../scripts/sample-data.cjs');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),SystemOne=require('../lib/engine/system-one.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,timeout=1500){const end=Date.now()+timeout;while(!check()){assert.ok(Date.now()<end,'isolated waiting condition timed out');await sleep(5);}}
function fixture(waiting={},runtimeOptions={}){
  let state=sampleState(),offset=0;state.messages=[];state.settings.timezone='UTC';
  state.settings.ai.sources.push({id:'isolated',name:'隔离假模型',baseUrl:'http://isolated.invalid',key:'never-sent',builtin:false});
  state.settings.ai.models.push({id:'isolated',sourceId:'isolated',model:'isolated',kind:'chat',capabilities:['text'],maxContextTokens:128000});
  state.settings.ai.assign.chat='isolated';state.settings.ai.assign.decision='isolated';
  R.apply(state,'waiting',{maxWaitSeconds:20});
  // Short internal timings keep isolated runtime checks fast; public settings retain their bounds.
  Object.assign(state.settings.modules.waiting,{idleSeconds:.05,draftHoldSeconds:.08,maxWaitSeconds:.3,...waiting});
  R.apply(state,'segments',{intervalMode:'random',minSeconds:0,maxSeconds:0});
  const roleId=state.roles[0].id,requests=[],config={id:'isolated',capabilities:['text'],maxContextTokens:128000};
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  const runtime=Runtime.create({getState,mutate,publish:()=>{},now:()=>Date.now()+offset,modelApi:{resolve:()=>config,call:async(s,req)=>{requests.push(req);return {message:{content:'模拟回复'},model:config,modelId:'isolated'};}},...runtimeOptions});
  const send=text=>{const msg=mutate(s=>S.message(s,S.role(s,roleId),'user',text,'text',{status:'pending',createdAt:Date.now()+offset})).value;runtime.enqueue(roleId,msg.id);return msg;};
  const routes=require('../lib/routes/state.cjs').create({read:getState,mutate,runtime,metadataActions:new Set(),messageStore:{byId:id=>state.messages.find(m=>m.id===id)},stateResponse:()=>null,json:()=>true});
  const action=(type,payload)=>routes.postAction({headers:{}},null,{type,payload});
  return {runtime,roleId,requests,send,action,state:()=>state,advance:ms=>{offset+=ms;}};
}

test('纯停顿防抖：连续发送合并为一次回复，绝不调用云端判断模型',async t=>{
  let judgeCalls=0;
  t.mock.method(SystemOne,'evaluateCompleteness',async()=>{judgeCalls++;return {complete:true,probability:1};});
  const f=fixture();
  try{
    f.send('第一句');await sleep(10);f.send('第二句');await sleep(10);f.send('第三句');
    await until(()=>!f.runtime.isBusy(f.roleId));
    assert.equal(judgeCalls,0);
    assert.equal(f.requests.length,1);
    for(const text of ['第一句','第二句','第三句'])assert.ok(JSON.stringify(f.requests[0].messages).includes(text));
  }finally{await f.runtime.close();}
});

test('纯停顿防抖：感知正在打字时自动延后，停手解锁或达到上限后回复已发内容',async()=>{
  const f=fixture({idleSeconds:1,draftHoldSeconds:3.5,maxWaitSeconds:20});
  try{
    f.send('已经发送的内容');f.runtime.userTyping(f.roleId);
    await sleep(20);assert.equal(f.requests.length,0);
    f.advance(20001);f.runtime.userTyping(f.roleId);
    await until(()=>f.requests.length===1,400);
    assert.ok(JSON.stringify(f.requests[0].messages).includes('已经发送的内容'));
    assert.equal(f.state().messages.filter(m=>m.sender==='user').length,1);
    await until(()=>!f.runtime.isBusy(f.roleId));
  }finally{await f.runtime.close();}
});

test('纯停顿防抖：生成中途收到新消息时打断旧回复并合并重新生成',async()=>{
  let releaseFirst;
  let calls=0;
  const f=fixture({idleSeconds:.02,maxWaitSeconds:1},{});
  const originalCall=f.runtime;
  assert.ok(originalCall);
  await f.runtime.close();

  let state=sampleState();state.messages=[];state.settings.timezone='UTC';
  state.settings.ai.sources.push({id:'isolated',name:'隔离假模型',baseUrl:'http://isolated.invalid',key:'never-sent',builtin:false});
  state.settings.ai.models.push({id:'isolated',sourceId:'isolated',model:'isolated',kind:'chat',capabilities:['text'],maxContextTokens:128000});
  state.settings.ai.assign.chat='isolated';
  Object.assign(state.settings.modules.waiting={},{enabled:true,cancelOnNewMessage:true,idleSeconds:.02,draftHoldSeconds:.05,maxWaitSeconds:1});
  R.apply(state,'segments',{intervalMode:'random',minSeconds:0,maxSeconds:0});
  const roleId=state.roles[0].id,seen=[],config={id:'isolated',capabilities:['text'],maxContextTokens:128000};
  const runtime=Runtime.create({
    getState:()=>structuredClone(state),
    mutate:fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:structuredClone(state),value};},
    modelApi:{
      resolve:()=>config,
      call:async(_s,req)=>{
        calls++;seen.push(req);
        if(calls===1){
          await new Promise((resolve,reject)=>{
            releaseFirst=resolve;
            req.signal?.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')),{once:true});
          });
        }
        return {message:{content:'合并后的回复'},model:config,modelId:'isolated'};
      }
    }
  });
  try{
    const m1=S.message(state,S.role(state,roleId),'user','第一句','text',{status:'pending'});
    runtime.enqueue(roleId,m1.id);
    await until(()=>calls===1);
    const m2=S.message(state,S.role(state,roleId),'user','中途补发的第二句','text',{status:'pending'});
    runtime.enqueue(roleId,m2.id);
    await until(()=>calls===2&&!runtime.isBusy(roleId));
    assert.ok(JSON.stringify(seen[1].messages).includes('第一句'));
    assert.ok(JSON.stringify(seen[1].messages).includes('中途补发的第二句'));
    assert.equal(state.messages.filter(m=>m.sender==='assistant').at(-1).content,'合并后的回复');
  }finally{releaseFirst?.();await runtime.close();}
});

test('防抖：明确旧格式沿用此前可见1秒及20秒上限，原始存储保留，退休字段不暴露',()=>{
  const state=sampleState(),saved={enabled:true,mode:'cloud',idleSeconds:1.5,incompleteWaitSeconds:12,maxWaitSeconds:30};
  state.settings.modules.waiting=structuredClone(saved);
  const current=R.values(state,'waiting');
  assert.equal(current.idleSeconds,1);assert.equal(current.maxWaitSeconds,20);
  assert.equal(current.mode,undefined);assert.equal(current.incompleteWaitSeconds,undefined);
  assert.deepEqual(state.settings.modules.waiting,saved);
});

test('防抖：自定义停顿和打断开关保留，沿用20秒整轮上限',()=>{
  const state=sampleState();state.settings.modules.waiting={idleSeconds:2,maxWaitSeconds:20,cancelOnNewMessage:false};
  const current=R.values(state,'waiting');
  assert.equal(current.idleSeconds,2);assert.equal(current.maxWaitSeconds,20);assert.equal(current.cancelOnNewMessage,false);
});

test('防抖：旧备份长等待和退休判断字段原样兼容，新配置默认停顿2.5秒上限20秒',()=>{
  const state=sampleState(),backup={enabled:true,mode:'cloud',sendThreshold:0.85,idleSeconds:10,incompleteWaitSeconds:12,maxWaitSeconds:60,decisionTimeoutSeconds:5};
  state.settings.modules.waiting=R.validate('waiting',backup,{},true);
  assert.equal(state.settings.modules.waiting.maxWaitSeconds,60);
  assert.equal(state.settings.modules.waiting.decisionTimeoutSeconds,5);
  assert.equal(state.settings.modules.waiting.mode,'cloud');
  const current=R.values(state,'waiting');assert.equal(current.maxWaitSeconds,20);assert.equal(current.idleSeconds,10);
  assert.equal(R.apply(state,'waiting',{cancelOnNewMessage:true}).maxWaitSeconds,20);
  delete state.settings.modules.waiting;
  assert.deepEqual([R.values(state,'waiting').idleSeconds,R.values(state,'waiting').maxWaitSeconds,R.values(state,'waiting').cancelOnNewMessage],[2.5,20,true]);
  assert.throws(()=>R.apply(state,'waiting',{maxWaitSeconds:30}),/范围/);
  assert.throws(()=>R.apply(state,'waiting',{mode:'cloud'}),/未知/);
  assert.equal(R.get('waiting').settings.find(field=>field.key==='maxWaitSeconds').max,20);
});

test('防抖：主模型忙时排队期间补发不会丢失',async()=>{
  let busy=8;
  const f=fixture({idleSeconds:.02,maxWaitSeconds:1},{externalBusy:()=>busy});
  try{
    f.send('排队的第一句');await sleep(60);assert.equal(f.requests.length,0);
    f.send('排队时的补充');await sleep(60);busy=0;await until(()=>!f.runtime.isBusy(f.roleId));
    assert.equal(f.requests.length,1);
    for(const text of ['排队的第一句','排队时的补充'])assert.ok(JSON.stringify(f.requests[0].messages).includes(text));
    assert.ok(f.state().messages.filter(message=>message.sender==='user').every(message=>message.status==='sent'));
  }finally{await f.runtime.close();}
});

for(const type of ['message.delete','message.recall','message.deleteMany']){
  test('临界排队期间清空立即取消计时、广播结束，模型零调用 '+type,async t=>{
    let blocked=true,checks=0;
    const events=[],f=fixture({idleSeconds:.01},{externalBusy:()=>{checks++;return blocked?4:0;},publish:(_,p)=>events.push(p)});
    t.after(()=>f.runtime.close());
    const row=f.send('临界测试'),ids=[row.id];
    if(type==='message.deleteMany')ids.push(f.send('另一条').id);
    await until(()=>checks>0);
    assert.ok(events.at(-1).waitingId);
    await f.action(type,type==='message.deleteMany'?{roleId:f.roleId,ids}:{id:row.id});
    assert.equal(f.runtime.isBusy(f.roleId),false);
    assert.equal(events.at(-1).phase,null);
    blocked=false;await sleep(280);
    assert.equal(f.requests.length,0);
    assert.equal(f.state().engine.usage.length,0);
    assert.equal(f.state().messages.some(m=>m.status==='pending'),false);
  });
}

test('等待期部分撤回改投上一条，冻结后拒绝删、撤与批删',async t=>{
  const gate=Promise.withResolvers(),requests=[];
  const config={id:'isolated',capabilities:['text'],maxContextTokens:128000};
  const f=fixture({idleSeconds:.04},{modelApi:{resolve:()=>config,async call(_s,req){
    requests.push(req);await gate.promise;return {model:config,message:{content:'收到。'}};
  }}});
  t.after(()=>{gate.resolve();return f.runtime.close();});
  const a=f.send('只保留这个'),b=f.send('删掉的哨兵');
  await f.action('message.recall',{id:b.id});
  await until(()=>requests.length);
  assert.equal(f.runtime.chatProgress(f.roleId).waitingId,undefined);
  for(const type of ['message.delete','message.recall','message.deleteMany'])
    await assert.rejects(f.action(type,{roleId:f.roleId,id:a.id,ids:[a.id]}),{code:'CHAT_BUSY',status:409});
  assert.match(JSON.stringify(requests[0].messages),/只保留这个/);
  assert.doesNotMatch(JSON.stringify(requests[0].messages),/删掉的哨兵/);
  gate.resolve();await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(Object.values(f.state().engine.data.execution.runs)[0].targetId,a.id);
});

for(const enabled of [true,false])for(const cancelOnNewMessage of [true,false]){
  test('在途新消息按两个开关处理，合并='+enabled+' 重组='+cancelOnNewMessage,async t=>{
    const gate=Promise.withResolvers(),requests=[],config={id:'isolated',capabilities:['text'],maxContextTokens:128000};
    const f=fixture({enabled,cancelOnNewMessage,idleSeconds:.01},{modelApi:{resolve:()=>config,async call(_s,req){
      const n=requests.push(req);if(n===1)await gate.promise;
      return {model:config,message:{content:['原答第一句。原答第二句。','新的回应。','再聊聊。'][n-1]}};
    }}});
    t.after(()=>{gate.resolve();return f.runtime.close();});
    f.send('第一条问题');await until(()=>requests.length);
    f.send('第二条问题');f.send('第三条问题');
    assert.equal(requests[0].signal.aborted,cancelOnNewMessage);
    gate.resolve();await until(()=>!f.runtime.isBusy(f.roleId));
    const fifo=!enabled&&!cancelOnNewMessage;
    assert.equal(requests.length,fifo?3:2);
    const second=JSON.stringify(requests[1].messages);
    assert.match(second,/第二条问题/);
    assert.equal(second.includes('第三条问题'),!fifo);
    if(fifo)assert.match(JSON.stringify(requests[2].messages),/第三条问题/);
    const bubbles=f.state().messages.filter(m=>m.sender==='assistant').map(m=>m.content);
    assert.deepEqual(bubbles,[...(cancelOnNewMessage?[]:['原答第一句。','原答第二句。']),'新的回应。',...(fifo?['再聊聊。']:[])]);
    assert.ok(f.state().messages.every(m=>m.status==='sent'));
  });
}

test('前端输入相隔 750ms 才再次上报，清空立即解锁，旧时间戳与旧等待代次都失效',async t=>{
  const f=fixture({idleSeconds:.05,draftHoldSeconds:2,maxWaitSeconds:3});
  t.after(()=>f.runtime.close());
  const events=[],id=f.roleId,window={Pipi:{api:async(_,event)=>events.push(event),getState:f.state,updateTyping(){}}};
  let clock=10000;
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../public/engine-ui.js'),'utf8'),{window,document:{querySelector:()=>null},Date:{now:()=>clock},clearTimeout});
  const ui=window.PipiEngine;
  ui.activity(id);const orphan=events.pop();ui.resetActivity(id);clock++;
  f.send('原消息');ui.setChatProgress(f.runtime.chatProgress(id));
  assert.equal(ui.isWaiting(id),true);
  ui.activity(id);clock+=749;ui.activity(id);assert.equal(events.length,1);
  clock++;ui.activity(id);ui.stopActivity(id);
  assert.deepEqual(events.map(e=>e.active),[true,true,false]);
  assert.equal(events[1].stamp-events[0].stamp,750);
  f.runtime.userTyping(id,events[0]);await sleep(90);assert.equal(f.requests.length,0);
  f.runtime.userStoppedTyping(id,events[2]);f.runtime.userTyping(id,events[1]);
  await until(()=>!f.runtime.isBusy(id),500);
  f.send('新消息');f.runtime.userTyping(id,events[1]);f.runtime.userTyping(id,orphan);
  await until(()=>!f.runtime.isBusy(id),500);
  assert.equal(f.requests.length,2);
});

test('本地发送在冻结前撤回不触发聊天模型和额外日程模型',async t=>{
  const f=fixture({idleSeconds:.06},{localMode:true});
  t.after(()=>f.runtime.close());
  const schedule=t.mock.method(f.runtime,'ensureLocalSchedule',()=>assert.fail('等待期不应启动后台日程'));
  const services={
    runtime:f.runtime,localMode:true,options:{},getMeta:()=>'',rate(){},chatStorageLow:()=>false,readMeta:f.state,read:f.state,
    db:{prepare:()=>({get(){},run(){}})},digest:String,mutate:fn=>fn(f.state()),
    json:(_res,_code,value)=>value,stateResponse:(_req,_read,value)=>value
  };
  const chat=require('../lib/routes/chat.cjs').create(services);
  const {messageId}=await chat.postChat({headers:{}},null,'isolated',{roleId:f.roleId,requestId:'local-test',text:'暂时不发'});
  await f.action('message.recall',{id:messageId});
  await sleep(100);
  assert.equal(schedule.mock.callCount(),0);assert.equal(f.requests.length,0);
  assert.equal(f.runtime.backgroundQueued,0);
});
