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

async function fixture(t){
  const seed=S.initial(),baseUrl='https://synthetic.invalid/v1';
  S.apply(seed,'role.save',{name:'测试好友',outreachEnabled:false,momentsAutoEnabled:false});
  Object.assign(seed.settings.ai,{sources:[{id:'sim',template:'custom',name:'模拟',key:'test',baseUrl}],
    models:[{id:'model',model:'synthetic-chat',kind:'chat',capabilities:['text'],sourceId:'sim',maxContextTokens:32000,extraBody:{}}],
    assign:{...seed.settings.ai.assign,chat:'model'}});
  require('../lib/engine/models.cjs').migrate(seed);
  require('../lib/engine/registry.cjs').apply(seed,'waiting',{idleSeconds:0});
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
  const send=id=>request('/api/chat/send',{roleId,client_msg_id:id,text:'早上好'},202);
  return {app,stream,send,request,login,roleId};
}
async function until(fn){
  for(let i=0;i<100;i++){const result=await fn();if(result)return result;await delay(50);}
  assert.fail('condition timed out');
}
test('202, one receipt, persisted partial text, resume, broadcast and final delivery without HTTP or SSE',async t=>{
  const f=await fixture(t),release=Promise.withResolvers();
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
