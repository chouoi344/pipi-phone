// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),AI=require('../lib/providers.cjs');
const {createApp}=require('../server.cjs');

async function fixture(t,waiting={},prepare){
  const seed=S.initial(),baseUrl='https://synthetic.invalid/v1';
  S.apply(seed,'role.save',{name:'测试好友',outreachEnabled:false,momentsAutoEnabled:false});
  Object.assign(seed.settings.ai,{sources:[{id:'sim',template:'custom',name:'模拟',key:'test',baseUrl}],
    models:[{id:'model',model:'synthetic-chat',kind:'chat',capabilities:['text'],sourceId:'sim',maxContextTokens:32000,extraBody:{}}],
    assign:{...seed.settings.ai.assign,chat:'model'}});
  require('../lib/engine/models.cjs').migrate(seed);
  // The daily profile job uses the same model and can run on the first idle tick.
  require('../lib/engine/modules/schedule.cjs').saveSettings(seed,seed.roles[0].id,{autoGenerate:false,weatherEnabled:false});
  require('../lib/engine/registry.cjs').apply(seed,'waiting',{idleSeconds:0,...waiting});
  prepare?.(seed);
  const dataDir=mkdtempSync(join(tmpdir(),'chat-stream-'));
  const app=createApp({dataDir,port:0,host:'127.0.0.1',initialState:()=>structuredClone(seed),mediaTimers:false,providerUrlAllowlist:[baseUrl]});
  const base='http://127.0.0.1:'+(await app.listen()).port;
  const controllers=[],password=crypto.randomUUID();
  t.after(async()=>{
    for(const controller of controllers)controller.abort();
    app.server.closeAllConnections();await app.close();rmSync(dataDir,{recursive:true,force:true});
  });
  async function login(path){
    const headers={Origin:base,'Content-Type':'application/json'};
    const res=await fetch(base+path,{method:'POST',headers,body:JSON.stringify({password,displayName:'测试用户'})});
    assert.equal(res.status,200);
    headers.Cookie=res.headers.get('set-cookie').split(';')[0];
    headers['X-CSRF-Token']=(await res.json()).csrfToken;
    return headers;
  }
  const headers=await login('/api/setup');
  async function request(path,body,status=200){
    const res=await fetch(base+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
    const result=await res.json();assert.equal(res.status,status,result.error);return result;
  }
  async function stream(id,auth=headers){
    const controller=new AbortController();controllers.push(controller);
    const res=await fetch(base+'/api/events?role=ui&updates=1&device_id='+id,{headers:auth,signal:controller.signal});
    assert.equal(res.status,200);
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    async function next(type,match=()=>true){
      const timeout=setTimeout(()=>controller.abort(),5000);
      try{
        for(;;){
          while(!buffer.includes('\n\n')){
            const item=await reader.read();assert.equal(item.done,false,'closed before '+type);buffer+=item.value;
          }
          const end=buffer.indexOf('\n\n'),frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
          if(!frame.startsWith('event: '+type+'\n'))continue;
          const data=JSON.parse(frame.split('\ndata: ')[1]);
          if(match(data))return data;
        }
      }finally{clearTimeout(timeout);}
    }
    const initial=await next('revision');
    return {initial,next,close:()=>controller.abort()};
  }
  const roleId=seed.roles[0].id;
  const send=(id,text='早上好')=>request('/api/chat/send',{roleId,client_msg_id:id,requestId:id,text},202);
  const run=({run_id})=>request('/api/chat/runs/'+run_id);
  return {app,stream,send,run,request,login,roleId};
}
async function until(fn){
  for(let i=0;i<100;i++){const result=await fn();if(result)return result;await delay(50);}
  assert.fail('condition timed out');
}
test('新入口连发三条只答一轮，各条回执和重放都指向同一份答复',async t=>{
  const f=await fixture(t,{idleSeconds:.5}),calls=[];
  t.mock.method(AI,'request',async(c,url,{body})=>{
    calls.push(JSON.stringify(body.messages));
    return {choices:[{message:{content:'周五一起去吧。'}}]};
  });
  const texts=['周五放学','想去书店','你有空吗'],runs=[];
  for(const [i,text] of texts.entries())runs.push(await f.send('burst_00'+i,text));
  assert.equal(new Set(runs.map(r=>r.run_id)).size,3);
  await until(async()=>(await f.run(runs[2])).status==='completed');
  assert.equal(calls.length,1);
  for(const text of texts)assert.ok(calls[0].includes(text));
  const receipts=await f.request('/api/chat/receipts',{roleId:f.roleId,requestIds:runs.map(r=>r.client_msg_id)});
  assert.deepEqual(receipts.receipts.map(r=>r.messageId),runs.map(r=>r.messageId));
  for(const r of runs){
    const result=await f.run(r);
    assert.equal(result.status,'completed');assert.equal(result.content,'周五一起去吧。');
  }
  const replay=await f.send('burst_001',texts[1]);
  assert.equal(replay.run_id,runs[1].run_id);assert.equal(replay.replayed,true);
  assert.equal(f.app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='assistant'").get().n,1);
});
test('新入口生成中补充会重组，旧草稿清空且迟到的旧结果不能覆盖合并答复',async t=>{
  const f=await fixture(t),calls=[],gate=Promise.withResolvers();
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);
    if(calls.length===1){
      opts.onStreamEvent({type:'text',text:'旧的草稿'});
      await gate.promise;
      return {choices:[{message:{content:'已经作废的答案'}}]};
    }
    return {choices:[{message:{content:'那就改到周六。'}}]};
  });
  try{
    const a=await f.send('change_01','周五见');
    await until(async()=>(await f.run(a)).content==='旧的草稿');
    const b=await f.send('change_02','改到周六');
    assert.equal(calls[0].signal.aborted,true);
    assert.notEqual((await f.run(a)).content,'旧的草稿');
    gate.resolve();
    await until(async()=>(await f.run(b)).status==='completed');
    assert.equal(calls.length,2);
    for(const text of ['周五见','改到周六'])assert.ok(JSON.stringify(calls[1].body.messages).includes(text));
    for(const r of [a,b]){
      const row=await f.run(r);
      assert.equal(row.status,'completed');assert.equal(row.content,'那就改到周六。');
    }
    assert.equal(f.app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='assistant'").get().n,1);
  }finally{gate.resolve();}
});
test('新入口等待时撤回末句，回复和进度回到保留的消息',async t=>{
  const f=await fixture(t,{idleSeconds:.5}),calls=[];
  t.mock.method(AI,'request',async(c,url,{body})=>{
    calls.push(JSON.stringify(body.messages));
    return {choices:[{message:{content:'好呀。'}}]};
  });
  const a=await f.send('recall_01','周五见'),b=await f.send('recall_02','未定地点');
  await f.request('/api/action',{type:'message.recall',payload:{roleId:f.roleId,id:b.messageId}});
  assert.equal((await f.request('/api/engine/chat-progress?roleId='+f.roleId)).run_id,a.run_id);
  assert.equal((await f.run(b)).status,'cancelled');
  await until(async()=>(await f.run(a)).status==='completed');
  assert.equal(calls.length,1);assert.match(calls[0],/周五见/);assert.doesNotMatch(calls[0],/未定地点/);
});
test('关闭中途重组时等原答完成，随后把排队的两条合并为下一轮',async t=>{
  const f=await fixture(t,{idleSeconds:.5,cancelOnNewMessage:false}),calls=[],gate=Promise.withResolvers();
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);
    const first=calls.length===1;
    if(first)await gate.promise;
    return {choices:[{message:{content:first?'我在。':'周五书店见。'}}]};
  });
  try{
    const a=await f.send('queued_01','在吗');
    await until(()=>calls.length);
    const b=await f.send('queued_02','周五有空吗'),c=await f.send('queued_03','去书店吧');
    assert.equal(calls[0].signal.aborted,false);
    gate.resolve();
    await until(async()=>(await f.run(c)).status==='completed');
    assert.equal(calls.length,2);
    const body=JSON.stringify(calls[1].body.messages);
    assert.match(body,/周五有空吗/);assert.match(body,/去书店吧/);
    assert.equal((await f.run(a)).content,'我在。');
    for(const r of [b,c])assert.equal((await f.run(r)).content,'周五书店见。');
  }finally{gate.resolve();}
});
test('A4 停止整轮连发不重答，三条原话保留，迟到结果不能覆盖，继续说话才再答',async t=>{
  const f=await fixture(t,{idleSeconds:.5}),calls=[];
  const gate=Promise.withResolvers();
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);
    if(calls.length===1){opts.onStreamEvent({type:'text',text:'迟到的草稿'});await gate.promise;}
    return {choices:[{message:{content:opts.signal.aborted?'过期的回答。':'那就周四去。'}}]};
  });
  const lines=['周五见','去书店','改到周四'],runs=[];
  try{
    for(const [i,line]of lines.entries())runs.push(await f.send('cancel_0'+i,line));
    await until(async()=>(await f.run(runs[2])).content);
    const stop=r=>f.request('/api/chat/runs/'+r.run_id+'/cancel',{});
    assert.equal((await stop(runs[0])).cancelled,false);
    assert.equal((await stop(runs[2])).cancelled,true);
    assert.equal(calls[0].signal.aborted,true);
    gate.resolve();await delay(760);
    assert.equal(calls.length,1,'停止后不能再调聊天模型');
    assert.equal((await stop(runs[2])).cancelled,false);
    for(const r of runs){
      const run=await f.run(r);assert.equal(run.status,'cancelled');assert.equal(run.content,'');
    }
    const rows=(await f.request('/api/state')).messages;
    assert.deepEqual(rows.map(m=>m.content),lines);
    assert.ok(rows.every(m=>m.status==='sent'));
    assert.deepEqual(rows.filter(m=>m.replyStopped).map(m=>m.id),[runs[2].messageId]);
    const next=await f.send('cancel_04','几点见');
    await until(async()=>(await f.run(next)).status==='completed');
    assert.equal(calls.length,2);
    for(const line of [...lines,'几点见'])assert.ok(JSON.stringify(calls[1].body.messages).includes(line));
  }finally{gate.resolve();}
});
test('A4 主动重试停止的回复只用原来的对话，不混入后来补充的话',async t=>{
  const f=await fixture(t,{idleSeconds:.5}),calls=[];
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);
    if(calls.length===1)await delay(5000,null,{signal:opts.signal});
    return {choices:[{message:{content:calls.length===2?'好的，换个话题。':'书店见。'}}]};
  });
  const first=await f.send('rerun_001','这周末'),last=await f.send('rerun_002','去书店吗');
  await until(()=>calls.length);
  assert.equal((await f.request('/api/chat/runs/'+last.run_id+'/cancel',{})).cancelled,true);
  const next=await f.send('rerun_003','后来的独立问题');
  await until(async()=>(await f.run(next)).status==='completed');
  const msg=(await f.request('/api/state')).messages.find(m=>m.id===last.messageId);
  const retry={roleId:f.roleId,messageId:last.messageId,expectedFailureId:msg.failureId,retryContext:'original'};
  await f.request('/api/chat/retry',{...retry,expectedFailureId:'stale'},409);
  await f.request('/api/chat/retry',retry);
  await until(async()=>(await f.request('/api/state')).messages.some(m=>m.content==='书店见。'));
  assert.equal(calls.length,3);
  const text=JSON.stringify(calls[2].body.messages);
  assert.match(text,/这周末/);assert.match(text,/去书店吗/);assert.doesNotMatch(text,/后来的独立问题|换个话题/);
  const state=await f.request('/api/state');
  assert.equal(state.messages.filter(m=>m.id===first.messageId||m.id===last.messageId).length,2);
  assert.ok(!state.messages.some(m=>m.replyStopped));
});
test('A5 前一轮还在回答时可以单独撤回排队中的一句，不打断前一轮，不带入撤回内容',async t=>{
  const f=await fixture(t,{cancelOnNewMessage:false}),calls=[],gate=Promise.withResolvers();
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);if(calls.length===1)await gate.promise;
    return {choices:[{message:{content:calls.length===1?'我在。':'书店见。'}}]};
  });
  try{
    const a=await f.send('ahead_001','在吗');
    await until(()=>calls.length);
    const b=await f.send('ahead_002','蓝色滑板'),c=await f.send('ahead_003','去书店吗');
    const recall=(r,status)=>f.request('/api/action',{type:'message.recall',payload:{roleId:f.roleId,id:r.messageId}},status);
    await recall(a,409);
    await recall(b,200);
    assert.equal(calls[0].signal.aborted,false);
    assert.equal((await f.run(b)).status,'cancelled');
    gate.resolve();
    await until(async()=>(await f.run(c)).status==='completed');
    assert.equal((await f.run(a)).content,'我在。');assert.equal(calls.length,2);
    assert.match(JSON.stringify(calls[1].body.messages),/去书店吗/);
    assert.doesNotMatch(JSON.stringify(calls.map(o=>o.body.messages)),/蓝色滑板/);
  }finally{gate.resolve();}
});
test('A5 撤回已经停止的消息后不能用旧入口继续重试，正在回答的内容不受排队删除影响',async t=>{
  const f=await fixture(t,{cancelOnNewMessage:false}),gate=Promise.withResolvers(),calls=[];
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);
    if(calls.length===1)await delay(5000,null,{signal:opts.signal});
    if(calls.length===2)await gate.promise;
    return {choices:[{message:{content:'收到。'}}]};
  });
  try{
    const a=await f.send('guard_001','第一次约定');
    await until(()=>calls.length);
    await f.request('/api/chat/runs/'+a.run_id+'/cancel',{});
    const stopped=(await f.request('/api/state')).messages.find(m=>m.id===a.messageId);
    const payload={roleId:f.roleId,id:a.messageId};
    await f.request('/api/action',{type:'message.recall',payload});
    const changed=(await f.request('/api/state')).messages.find(m=>m.id===a.messageId);
    assert.equal(changed.replyStopped,undefined);assert.equal(changed.failureId,undefined);
    await f.request('/api/chat/retry',{roleId:f.roleId,messageId:a.messageId,expectedFailureId:stopped.failureId},400);
    const b=await f.send('guard_002','改天再说');
    await until(()=>calls.length===2);
    const c=await f.send('guard_003','删除甲'),d=await f.send('guard_004','删除乙');
    const remove=(runs,status)=>f.request('/api/action',{type:'message.deleteMany',payload:{roleId:f.roleId,ids:runs.map(r=>r.messageId)}},status);
    await remove([b,c],409);await remove([c,d],200);
    assert.equal(calls[1].signal.aborted,false);gate.resolve();
    await until(async()=>(await f.run(b)).status==='completed');
    assert.equal((await f.run(b)).content,'收到。');
    assert.equal(calls.length,2);
    assert.doesNotMatch(JSON.stringify(calls[1].body.messages),/第一次约定|删除甲|删除乙/);
  }finally{gate.resolve();}
});
test('A4 当前回复停止后，同一好友已排队的补充也不抢着重启，消息仍可继续使用',async t=>{
  const f=await fixture(t,{cancelOnNewMessage:false}),calls=[];
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls.push(opts);if(calls.length===1)await delay(5000,null,{signal:opts.signal});
    return {choices:[{message:{content:'好。'}}]};
  });
  const a=await f.send('paused_001','等一下');
  await until(()=>calls.length);
  const b=await f.send('paused_002','我再想想');
  await f.request('/api/chat/runs/'+a.run_id+'/cancel',{});
  await delay(250);assert.equal(calls.length,1);
  for(const r of [a,b])assert.equal((await f.run(r)).status,'cancelled');
  const rows=(await f.request('/api/state')).messages;
  assert.deepEqual(rows.map(m=>m.content),['等一下','我再想想']);
  assert.ok(rows.every(m=>m.status==='sent'));
});
test('202, one receipt, persisted partial text, resume, broadcast and final delivery without HTTP or SSE',async t=>{
  // Keep the first response running so the second send can be cancelled in the queue.
  const f=await fixture(t,{cancelOnNewMessage:false}),release=Promise.withResolvers();
  let calls=0,observer,signal;
  t.mock.method(AI,'request',async(c,url,opts)=>{
    calls++;observer=opts.onStreamEvent;signal=opts.signal;
    observer({type:'reasoning',text:'不公开'});
    observer({type:'text',text:'<think>过程</think>你好'});
    await release.promise;
    return {choices:[{message:{content:'你好呀'}}]};
  });
  t.after(()=>release.resolve());
  const safety=setTimeout(()=>release.resolve(),12000);safety.unref();
  t.after(()=>clearTimeout(safety));
  const ui=await f.stream('phone'),pc=await f.stream('desktop',await f.login('/api/login'));
  const [first,replay]=await Promise.all([f.send('request_001'),f.send('request_001')]);
  assert.equal(first.run_id,replay.run_id);
  assert.equal(first.assistant.status,'generating');
  assert.equal(f.app.db.prepare('SELECT count(*) AS n FROM chat_generations').get().n,1);
  const path='/api/chat/runs/'+first.run_id;
  for(const client of [ui,pc]){
    const data=await client.next('revision',data=>data.sync?.changes.upsertMessages.some(row=>row.id===first.messageId));
    assert.equal(data.sync.changes.upsertMessages[0].clientRequestId,'request_001');
    client.close();
  }
  await until(()=>observer);
  const snapshot=await until(async()=>{const row=await f.request(path);return row.offset&&row;});
  assert.equal(snapshot.content,'你好');assert.equal(snapshot.offset,2);
  assert.equal(f.app.db.prepare('SELECT content FROM chat_generations').get().content,'你好');
  const back=await f.stream('phone');
  const initial=await back.next('typing',data=>data.run_id===first.run_id);
  assert.equal(initial.snapshot.content,'你好');assert.equal(initial.snapshot.offset,2);
  const progress=await f.request('/api/engine/chat-progress?roleId='+f.roleId);
  assert.equal(progress.snapshot.content,'你好');
  observer({type:'text',text:'呀'});
  const delta=await back.next('chat_snapshot',data=>data.from===2);
  assert.equal(delta.delta,'呀');assert.equal(delta.offset,3);back.close();
  const second=await f.send('request_002');
  assert.ok((await f.request('/api/chat/runs/'+second.run_id+'/cancel',{})).cancelled);
  assert.equal(signal.aborted,false);
  release.resolve();
  const result=await until(async()=>{const row=await f.request(path);return row.status==='completed'&&row;});
  assert.equal(result.content,'你好呀');assert.equal(calls,1);
  assert.equal((await f.request(path+'/cancel',{})).cancelled,false);
  await f.request('/api/chat/send',{client_msg_id:'request_001',roleId:f.roleId,text:'内容变化'},409);
});
test('explicit stop aborts only the targeted request and no more text is delivered',async t=>{
  const f=await fixture(t);let signal;
  t.mock.method(AI,'request',async(c,url,opts)=>{
    signal=opts.signal;opts.onStreamEvent({type:'text',text:'未完成'});
    await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  });
  const run=await f.send('request_cancel'),path='/api/chat/runs/'+run.run_id;
  await until(()=>signal);
  await f.request('/api/chat/runs/not-found/cancel',{},404);
  assert.equal(signal.aborted,false);
  const stopped=await f.request(path+'/cancel',{});
  assert.equal(stopped.cancelled,true);assert.equal(signal.aborted,true);
  assert.equal(stopped.run.status,'cancelled');assert.equal(stopped.run.content,'');
  await delay(500);assert.equal((await f.request(path)).status,'cancelled');
});
test('one account, two sessions, silent replacement and eviction of the least active of eight devices',async t=>{
  const f=await fixture(t),other=await f.login('/api/login');
  const old=await f.stream('same'),replacement=await f.stream('same');
  await old.next('replaced');
  const devices=[];
  for(let i=1;i<=7;i++)devices.push(await f.stream('other_'+i,other));
  await f.request('/api/sse/ping?conn_id='+replacement.initial.conn_id+'&probe_id=1');
  const ninth=await f.stream('newest');
  await devices[0].next('kicked');
  assert.equal((await f.request('/api/sse/ping?conn_id='+replacement.initial.conn_id+'&probe_id=2')).alive,true);
  assert.ok(ninth.initial.conn_id);
});
test('Web Push previews count Unicode characters and respect privacy',()=>{
  const {formatPushBody}=require('../lib/web-push.cjs');
  const data={lastMessage:{content:'🐬'.repeat(35),type:'text'},role:{name:'小林'},count:1};
  assert.equal(formatPushBody({...data,preview:true}),'🐬'.repeat(30));
  assert.equal(formatPushBody({...data,preview:false}).includes('🐬'),false);
});
async function summaryFixture(t,count,onSummary){
  const Runtime=require('../lib/engine/runtime.cjs'),R=require('../lib/engine/registry.cjs');
  let at=Date.now(),runtime,readers;
  const create=Runtime.create;
  t.mock.method(Runtime,'create',options=>{
    readers=options;return runtime=create({...options,now:()=>at});
  });
  const f=await fixture(t,{},seed=>{
    R.apply(seed,'memory',{enabled:false});R.apply(seed,'schedule',{enabled:false});
    for(let i=1;i<=count;i++){
      S.message(seed,seed.roles[0],'user','第'+i+'次去公园。');
      S.message(seed,seed.roles[0],'assistant','今天很适合散步。');
    }
  }),calls=[];
  t.mock.method(AI,'request',async(c,url,{body,signal})=>{
    const summary=body.messages[0].content.includes('简短的分点事实摘要');
    calls.push({summary,text:JSON.stringify(body.messages),signal});
    if(summary)await onSummary?.();
    return {choices:[{finish_reason:'stop',message:{role:'assistant',content:summary?'春天曾在湖边捡到一枚琥珀。':'收到'+calls.length+'啦。'}}]};
  });
  const send=async i=>{
    const run=await f.send('idle_chat_'+i,'今天聊'+i);
    await until(async()=>(await f.run(run)).status==='completed');
    await until(()=>!runtime.isBusy(f.roleId));
  };
  const tick=async(ms=30001,settle=true)=>{
    at+=ms;await runtime.tick();
    if(settle)await until(()=>!runtime.backgroundBusy);
  };
  return {f,calls,send,tick,runtime,summary:()=>readers.getMetadata().engine.summaries[f.roleId]};
}
test('真实发送接口和 SQLite 在第42轮闲时预整理，第51轮才替换原话',async t=>{
  const {f,calls,send,tick,summary}=await summaryFixture(t,41);
  await send(42);
  assert.deepEqual(calls.map(c=>c.summary),[false]);
  await tick();
  assert.deepEqual(calls.map(c=>c.summary),[false,true]);
  assert.match(calls[1].text,/第12次/);assert.doesNotMatch(calls[1].text,/第13次/);
  const saved=summary();
  assert.equal(saved?.ready,true);assert.ok(saved.coveredSeq>0);
  for(let i=43;i<=50;i++)await send(i);
  assert.match(calls.at(-1).text,/第1次/);assert.doesNotMatch(calls.at(-1).text,/琥珀/);
  await send(51);
  assert.match(calls.at(-1).text,/琥珀/);assert.match(calls.at(-1).text,/第13次/);
  assert.doesNotMatch(calls.at(-1).text,/第12次/);
  assert.equal(calls.filter(c=>c.summary).length,1);
  assert.equal(f.app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='user'").get().n,51);
});
test('真实发送接口在后台整理迟迟未返回时也能完成新消息，原文未变时复用已发出的整理结果',async t=>{
  const gate=Promise.withResolvers();
  const {calls,send,tick,runtime,summary}=await summaryFixture(t,41,()=>gate.promise);
  try{
    await send(42);await tick(30001,false);await until(()=>calls.some(c=>c.summary));
    await send(43);
    assert.deepEqual(calls.map(c=>c.summary),[false,true,false]);
    assert.equal(calls[1].signal.aborted,false);assert.match(calls[2].text,/今天聊43/);
    assert.equal(summary(),undefined);
  }finally{gate.resolve();}
  await until(()=>!runtime.backgroundBusy);assert.match(summary().text,/湖边捡到一枚琥珀/);
  await tick();assert.equal(calls.filter(c=>c.summary).length,1);
});
test('真实发送接口遇到整理服务故障不当场重试，恢复后从最旧一批接着补',async t=>{
  let unavailable=true;
  const {f,calls,send,tick,summary}=await summaryFixture(t,85,()=>{
    if(unavailable)throw Object.assign(Error('暂时不可用'),{status:503,code:'PROVIDER_RESPONSE'});
  });
  const jobs=()=>calls.filter(c=>c.summary);
  await send(86);assert.equal(jobs().length,0);
  await tick();assert.equal(jobs().length,1);assert.equal(summary(),undefined);
  await send(87);await tick(1799999);assert.equal(jobs().length,1);
  unavailable=false;await tick(1);
  assert.equal(jobs().length,2);assert.ok(summary()?.coveredSeq>0);
  assert.equal(jobs()[0].text,jobs()[1].text);
  for(let i=1;i<=3;i++){
    await tick();
    const messages=jobs().at(-1).text;
    assert.match(messages,new RegExp('第'+(12*i+1)+'次'));
    assert.doesNotMatch(messages,/琥珀/);
  }
  assert.equal(summary().chapters.length,3);
  await tick();assert.equal(jobs().length,5);
  assert.equal(f.app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='user'").get().n,87);
});

test('A7 同一份正文用于生成预览、最终气泡、SQLite 和下一轮，明确草稿无正文不重发',async t=>{
  const R=require('../lib/engine/registry.cjs');
  const f=await fixture(t,{},seed=>{
    for(const name of ['memory','schedule','segments'])R.apply(seed,name,{enabled:false});
    seed.settings.ai.models.push({...seed.settings.ai.models[0],id:'backup',model:'backup-chat'});
    seed.settings.ai.assign.chatFallbacks=['backup'];
  });
  const cases=[
    ['面试怎么样？','我今天去面试了。面试官问我，用户要求退款，我应该怎么回复？我一下就卡住了。'],
    ['你想好了吗？','我想了想，还是陪你去吧。'],
    ['下班啦。','（内部草稿）这句要写得简短一点。\n今天累不累呀？',''],
    ['我有点难过。','【分析】用户需要安慰，我需要按人设回答。\n【最终回复】抱一下。','抱一下。'],
    ['到家了吗？','<think>隐藏的标记</think>到家啦。','到家啦。'],
    ['今晚去哪儿？','一起散步吗？',undefined,'只属于协议的思考'],
    ['晚安。','<thinking>不完整的内部内容',''],
    ['早上好','（内部草稿）不要显示这行\n正式回复：早安。','早安。']
  ];
  let index,gate;
  const calls=[];
  t.mock.method(AI,'request',async(c,url,{body,onStreamEvent})=>{
    calls.push(JSON.stringify(body.messages));
    const [,content,,reasoning_content]=cases[index];
    if(reasoning_content)onStreamEvent({type:'reasoning',text:reasoning_content});
    for(const text of content)onStreamEvent({type:'text',text});
    await gate.promise;
    return {choices:[{finish_reason:'stop',message:{role:'assistant',content,...(reasoning_content&&{reasoning_content})}}]};
  });
  for(index=0;index<cases.length;index++){
    const [ask,raw,expected=raw]=cases[index];
    gate=Promise.withResolvers();
    const pre=f.app.db.prepare('SELECT coalesce(max(seq),0) as id FROM messages').get().id;
    const run=await f.send('reply_a7_'+index,ask);
    let preview;
    try{
      await until(()=>calls.length>index);
      await delay(520);
      preview=await f.run(run);
    }finally{gate.resolve();}
    const complete=await until(async()=>{const row=await f.run(run);return row.status!=='generating'&&row;});
    const saved=f.app.db.prepare("SELECT json FROM messages WHERE sender='assistant' AND seq>? ORDER BY seq").all(pre).map(r=>JSON.parse(r.json).content);
    assert.equal(preview.status,'generating');
    assert.equal(preview.content||'',expected,ask+' 预览');
    assert.equal(complete.status,expected?'completed':'failed',ask);
    assert.equal(complete.content||'',expected,ask+' 完成');
    assert.deepEqual(saved,expected?[expected]:[],ask+' 聊天记录');
    assert.equal(calls.length,index+1,'不得补发或切换到备用模型');
  }
  assert.match(calls.at(-1),/面试官问我，用户要求退款，我应该怎么回复/);
  assert.doesNotMatch(calls.at(-1),/这句要写得简短一点|只属于协议的思考|不完整的内部内容|隐藏的标记/);
});
for(const [claim,first=claim] of [['给你发过去了。'],['照片发过去了，收到没？'],['照片发过去了，你收到了吗？','照片发过去了，你收']])test('第 3 站：生成预览与正式回复均原样保留AI说法，不触发强行文字重说 '+first,async t=>{
  const R=require('../lib/engine/registry.cjs');
  const f=await fixture(t,{},s=>{for(const id of ['memory','schedule','segments'])R.apply(s,id,{enabled:false});});
  const gate=Promise.withResolvers(),requests=[];
  t.mock.method(AI,'request',async(c,url,{body,onStreamEvent})=>{
    requests.push(body);
    onStreamEvent({type:'text',text:first});await gate.promise;
    if(first!==claim)onStreamEvent({type:'text',text:claim.slice(first.length)});
    return {choices:[{finish_reason:'stop',message:{role:'assistant',content:claim}}]};
  });
  const run=await f.send('no_false_photo_8','给我发张照片。');
  try{
    await until(()=>requests.length===1);await delay(530);
    assert.equal((await f.run(run)).content||'',first);
  }finally{gate.resolve();}
  const done=await until(async()=>{const r=await f.run(run);return r.status!=='generating'&&r;});
  assert.equal(done.content,claim);
  assert.equal(requests.length,1);
  const saved=f.app.db.prepare("select json from messages where sender='assistant'").all().map(row=>JSON.parse(row.json).content);
  assert.deepEqual(saved,[claim]);
});
