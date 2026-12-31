// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createApp}=require('../server.cjs');
const Network=require('../public/network-request.js'),Limits=require('../lib/request-limits.cjs');
const turn=async()=>{for(let i=0;i<16;i++)await Promise.resolve();};
function clock(){
  let at=1000,id=0;
  const timers=new Map();
  return {now:()=>at,set(fn,ms){timers.set(++id,{fn,due:at+ms});return id;},clear:key=>timers.delete(key),
    async advance(ms){
      const end=at+ms;await turn();
      for(;;){
        const next=[...timers].filter(([,r])=>r.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];
        if(!next)break;
        timers.delete(next[0]);at=next[1].due;next[1].fn();await turn();
      }
      at=end;await turn();
    }};
}
test('T1/T2 refill exactly, T3/T4 respect a rolling minute, account quotas are independent',()=>{
  let ms=100;
  const limits=Limits.create({now:()=>ms}),take=(tier,id='a')=>limits.consumeTier(id,tier);
  for(const [tier,burst,seconds] of [['T2',5,3],['history',12,1],['T3',15,60],['T4',180,60],['T1',20,1],['latest',20,1],['read',20,1]]){
    for(let i=0;i<burst;i++)take(tier);
    assert.throws(()=>take(tier),{status:429,retryAfter:seconds,tier});
    take(tier,'b');
  }
  ms+=499;assert.throws(()=>take('history'),{retryAfter:1});ms++;take('history');assert.throws(()=>take('history'),{retryAfter:1});
  ms+=499;assert.throws(()=>take('T1'),{retryAfter:1});ms++;take('T1');
  ms+=2000;take('T2');assert.throws(()=>take('T2'),{retryAfter:3});
  ms=48100;assert.throws(()=>take('T4'),{retryAfter:12});
  ms=60099;assert.throws(()=>take('T3'),{retryAfter:1});
  ms++;take('T3');take('T4');
  for(const route of ['/api/chat','/api/chat/send','/api/chat/retry','/api/chat/edit-retry','/api/engine/chat-cancel','/api/chat/runs/12345678/cancel'])assert.equal(Limits.tierFor('POST',route),'T1');
  for(const route of ['/api/sync','/api/messages'])assert.equal(Limits.tierFor('GET',route),'latest');
  for(const key of ['beforeId','aroundId','afterId'])assert.equal(Limits.tierFor('GET','/api/messages',undefined,new URLSearchParams(key+'=anchor')),'history');
  for(const route of ['/api/messages/by-id','/api/messages/search','/api/messages/export'])assert.equal(Limits.tierFor('GET',route),'T2');
  assert.equal(Limits.tierFor('POST','/api/action','conversation.read'),'read');
});
test('real HTTP: since_seq delta, scoped pong, independent history, read markers and current messages',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-wake-'));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],fcm:{credentialFile:''}});
  const base='http://127.0.0.1:'+(await app.listen()).port,controller=new AbortController();
  t.after(async()=>{controller.abort();await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  const password=crypto.randomUUID();
  async function login(path){
    const response=await fetch(base+path,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({password})});
    assert.equal(response.status,200);
    return {Cookie:response.headers.get('set-cookie').split(';')[0],Origin:base,'X-CSRF-Token':(await response.json()).csrfToken};
  }
  const one=await login('/api/setup'),two=await login('/api/login');
  const get=(route,headers=one)=>fetch(base+route,{headers});
  const post=(route,body={})=>fetch(base+route,{method:'POST',headers:{...one,'Content-Type':'application/json'},body:JSON.stringify(body)});
  async function denied(response,tier){
    assert.equal(response.status,429);assert.equal(response.headers.get('X-Pipi-Rate-Tier'),tier);
    const seconds=Number(response.headers.get('Retry-After'));assert.ok(seconds>0&&seconds<=60);
    assert.equal((await response.json()).retryAfter,seconds);
  }
  const stream=await fetch(base+'/api/sse',{headers:one,signal:controller.signal});
  assert.equal(stream.status,200);assert.equal(stream.headers.get('X-Pipi-Heartbeat-Seconds'),'20');
  const reader=stream.body.getReader(),decoder=new TextDecoder();
  async function frame(){
    let body='';
    while(!body.includes('\n\n')){const chunk=await reader.read();assert.equal(chunk.done,false);body+=decoder.decode(chunk.value,{stream:true});}
    return body;
  }
  const initial=JSON.parse((await frame()).split('data: ')[1].split('\n')[0]);
  assert.ok(initial.conn_id);
  const ping='/api/sse/ping?conn_id='+initial.conn_id+'&probe_id=roundtrip';
  assert.deepEqual(await (await get(ping,two)).json(),{alive:false});
  assert.deepEqual(await (await get(ping)).json(),{alive:true});
  const pong=await frame();assert.match(pong,/event: pong/);assert.match(pong,/roundtrip/);
  for(let i=3;i<15;i++)assert.equal((await get('/api/sse/ping?conn_id=gone')).status,200);
  await denied(await get('/api/sse',two),'T3');
  const head=await (await get('/api/sync')).json();
  assert.equal(head.cursor,initial.cursor);
  assert.equal((await post('/api/action',{type:'profile.save',payload:{name:'测试更新'}})).status,200);
  const delta=await (await get('/api/sync?since_seq='+encodeURIComponent(head.cursor))).json();
  assert.equal(delta.mode,'delta');assert.equal(delta.fromRevision,head.revision);assert.ok(delta.revision>head.revision);
  const read=()=>post('/api/action',{type:'conversation.read',payload:{roleId:'unknown'}});
  for(let i=0;i<12;i++)assert.notEqual((await get('/api/messages?beforeId=older')).status,429);
  await denied(await get('/api/messages?beforeId=older',two),'history');
  for(let i=0;i<5;i++)assert.notEqual((await get('/api/messages/search')).status,429);
  await denied(await get('/api/messages/search',two),'T2');
  for(let i=0;i<20;i++)assert.notEqual((await read()).status,429);
  await denied(await read(),'read');
  assert.notEqual((await get('/api/messages',two)).status,429);
  for(let i=3;i<20;i++)assert.equal((await get('/api/sync')).status,200);
  await denied(await get('/api/sync',two),'latest');
  const bytes=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png'));
  for(let i=0;i<180;i++){
    const upload=await fetch(base+'/api/media/upload',{method:'POST',headers:{...one,'Content-Type':'image/png'},body:bytes});
    assert.equal(upload.status,200);
    await upload.arrayBuffer();
  }
  await denied(await post('/api/media/upload'),'T4');
  // Invalid targets exercise dispatch and admission without sending anything.
  for(let i=0;i<20;i++)assert.notEqual((await post(i%2?'/api/engine/chat-cancel':'/api/chat')).status,429);
  await denied(await post('/api/chat/send'),'T1');
});
function feed(){
  const c=clock(),peers=[],requests=[],ui={typing:new Set()},document={hidden:false,querySelector:()=>null};
  let result=async()=>({alive:true});
  const state={revision:1,messages:[]};
  const P={getState:()=>state,isReadOnly:()=>false,updateTyping(){},api:async url=>{
    if(!url.startsWith('/api/sse/ping'))return {unchanged:true};
    requests.push(url);return result(url);
  }};
  const window={PipiStateSync:{client:{headers:()=>({'X-Pipi-Sync-Cursor':'c'})}},PipiNetwork:{openStream(url){
    assert.match(url,/^\/api\/sse\?/);
    const peer=new EventTarget();
    peer.close=()=>{peer.readyState=2;};peer.readyState=0;
    peer.emit=(type,data={})=>peer.dispatchEvent(new MessageEvent(type,{data:JSON.stringify(data)}));
    peer.open=()=>{peer.readyState=1;peer.emit('open');peer.emit('revision',{revision:1,conn_id:'id'+peers.length,cursor:'c'});};
    peers.push(peer);return peer;
  }}};
  const source=fs.readFileSync(require.resolve('../public/engine-ui.js'),'utf8');
  const context=vm.createContext({ui,state:()=>state,P:()=>P,window,document,Date:{now:c.now},setTimeout:c.set,clearTimeout:c.clear,AbortController,task(){},console});
  vm.runInContext(source.slice(source.indexOf('  let feedWanted='),source.indexOf('  function stop()'))+
    'configureFeed(true);start();globalThis.api={probeFeed,feedVisibility,pause};',context);
  peers[0].open();
  return {c,peers,requests,document,api:context.api,respond:fn=>result=fn};
}
test('25s silence after last packet probes once, stale pong cannot prevent a 3s reconnect',async()=>{
  const {c,peers,requests,api}=feed();
  await c.advance(24000);peers[0].emit('ping',1);await c.advance(24000);peers[0].emit('packet');
  await c.advance(24999);assert.equal(requests.length,0);
  await c.advance(1);assert.match(requests[0],/conn_id=id1&probe_id=1/);
  await api.probeFeed();assert.equal(requests.length,1);
  peers[0].emit('pong',{conn_id:'id1',probe_id:'old'});
  await c.advance(2999);assert.equal(peers.length,1);
  await c.advance(1);assert.equal(peers.length,2);assert.equal(peers[0].readyState,2);
});
test('background pauses watchdog, early pong succeeds, negative HTTP and 45s hard deadline replace only current peer',async()=>{
  const {c,peers,requests,respond,api,document}=feed();
  document.hidden=true;api.feedVisibility();await c.advance(60000);assert.equal(requests.length,0);assert.equal(peers.length,1);
  document.hidden=false;api.feedVisibility();
  respond(async()=>{peers[0].emit('pong',{conn_id:'id1',probe_id:'1'});return {alive:true};});
  await api.probeFeed();await c.advance(4000);assert.equal(peers.length,1);
  respond(async()=>({alive:false}));await api.probeFeed();assert.equal(peers.length,2);peers[1].open();
  respond(()=>new Promise(()=>{}));
  await c.advance(44999);assert.equal(peers.length,2);
  await c.advance(1);assert.equal(peers.length,3);
  api.pause();await c.advance(60000);assert.equal(peers.length,3);
});
test('T3 throttle waits for Retry-After without tearing down a live stream',async()=>{
  const {c,peers,requests,respond,api}=feed();
  respond(async()=>{throw Object.assign(Error('limit'),{status:429,retryAfter:7});});
  await api.probeFeed();await c.advance(6999);assert.equal(requests.length,1);
  await c.advance(1);assert.equal(requests.length,2);assert.equal(peers.length,1);
  peers[0].retryAfter=12;peers[0].close();peers[0].emit('error');
  await c.advance(11999);assert.equal(peers.length,1);
  await c.advance(1);assert.equal(peers.length,2);
});
test('8s wake timeout, one slow-send probe, no write replay, T2/T4 silent waits and cancellation on account change',async()=>{
  const c=clock(),calls=[],probes=[];
  const client=Network.create({setTimer:c.set,clearTimer:c.clear,XHR:null,fetch:async route=>{
    calls.push(route);
    if(route.includes('hang'))return new Promise(()=>{});
    return Response.json({},{status:calls.filter(x=>x===route).length===1?429:200,headers:{'Retry-After':'2'}});
  }});
  const sync=assert.rejects(client.request('/api/sync?since_seq=hang'),{code:'NETWORK_TIMEOUT'});
  const send=assert.rejects(client.request('/api/chat/send?hang',{onUnanswered:()=>probes.push(c.now())}),{code:'NETWORK_TIMEOUT'});
  await c.advance(3999);assert.equal(probes.length,0);
  await c.advance(1);assert.equal(probes.length,1);
  await c.advance(4000);await sync;assert.equal(probes.length,1);
  await c.advance(52000);await send;assert.equal(probes.length,1);assert.equal(calls.length,2);
  for(const route of ['/api/sync','/api/media/upload','/api/action']){
    const pending=client.request(route,{readAction:route==='/api/action'});
    await c.advance(route==='/api/action'?2249:1999);assert.equal(calls.filter(x=>x===route).length,1);
    await c.advance(1);assert.equal((await pending).status,200);assert.equal(calls.filter(x=>x===route).length,2);
  }
  let current=true;
  const stale=assert.rejects(client.request('/api/messages',{isCurrent:()=>current}),{stale:true});
  await c.advance(500);current=false;await c.advance(1500);await stale;
  assert.equal(calls.filter(x=>x==='/api/messages').length,1);
});
