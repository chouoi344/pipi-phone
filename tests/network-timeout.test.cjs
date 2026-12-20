// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Network=require('../public/network-request.js'),Sync=require('../public/state-sync.js'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const turn=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
function clock(){let at=0,next=0;const tasks=new Map();return {set:(fn,ms)=>{tasks.set(++next,{fn,at:at+ms});return next;},clear:id=>tasks.delete(id),advance(ms){at+=ms;for(const [id,item]of [...tasks])if(item.at<=at){tasks.delete(id);item.fn();}},size:()=>tasks.size};}
const response=value=>({status:200,ok:true,headers:{},json:async()=>value});

test('station key probes have a 30 second browser timeout',()=>{assert.deepEqual(Network.policy('/api/engine/models/station'),{ms:30000,idle:false});});
test('P0-4: a hung ordinary fetch aborts at20 seconds and leaves no timer',async()=>{const c=clock();let signal;const client=Network.create({fetch:async(_p,o)=>{signal=o.signal;return new Promise(()=>{});},setTimer:c.set,clearTimer:c.clear}),pending=client.request('/api/sync');const rejected=assert.rejects(pending,e=>e.code==='NETWORK_TIMEOUT'&&e.message==='网络超时，请重试');c.advance(20000);await rejected;assert.equal(signal.aborted,true);assert.equal(c.size(),0);});
test('P0-4: a stalled response body is also bounded, independent successful requests continue',async()=>{const c=clock(),client=Network.create({fetch:async path=>path==='/api/state'?{...response(null),json:()=>new Promise(()=>{})}:response({ok:true}),setTimer:c.set,clearTimer:c.clear}),pending=(await client.request('/api/state')).json(),rejected=assert.rejects(pending,{code:'NETWORK_TIMEOUT'});assert.deepEqual(await(await client.request('/api/account')).json(),{ok:true});c.advance(20000);await rejected;assert.equal(c.size(),0);});
test('P0-4: schedule, memory and voice waits survive20 seconds and stop at180 seconds',async()=>{for(const route of ['/api/engine/schedule','/api/engine/life','/api/engine/memory/extract','/api/voice/speak','/api/engine/models/test','/api/providers/models','/api/ledger/recognize']){const c=clock();let aborted=false;const client=Network.create({fetch:async(_p,o)=>{o.signal.addEventListener('abort',()=>{aborted=true;});return new Promise(()=>{});},setTimer:c.set,clearTimer:c.clear}),pending=client.request(route),rejected=assert.rejects(pending,{code:'NETWORK_TIMEOUT'});c.advance(20000);assert.equal(aborted,false,route);c.advance(160000);await rejected;assert.equal(aborted,true);}});
function xhrFixture(){const instances=[];class XHR{constructor(){instances.push(this);this.upload={};this.status=200;this.responseText='{"saved":true}';}open(){}setRequestHeader(){}getResponseHeader(){return null;}send(){}abort(){this.aborted=true;this.onabort?.();}}return {XHR,instances};}
test('P0-4: upload/download progress keeps transfers alive beyond60 seconds total',async()=>{const c=clock(),f=xhrFixture(),client=Network.create({XHR:f.XHR,setTimer:c.set,clearTimer:c.clear}),pending=client.request('/api/restore/tar',{method:'POST',body:'synthetic'}),xhr=f.instances[0];for(let i=0;i<3;i++){c.advance(40000);xhr.upload.onprogress();assert.equal(xhr.aborted,undefined);}c.advance(40000);xhr.onprogress();xhr.onload();assert.deepEqual(await(await pending).json(),{saved:true});assert.equal(c.size(),0);});
test('P0-4: sixty seconds without transfer progress aborts once and does not replay uploads',async()=>{const c=clock(),f=xhrFixture(),client=Network.create({XHR:f.XHR,setTimer:c.set,clearTimer:c.clear}),pending=client.request('/api/media/upload',{method:'POST',body:'synthetic'}),rejected=assert.rejects(pending,{code:'NETWORK_TIMEOUT'});c.advance(60000);await rejected;assert.equal(f.instances.length,1);assert.equal(f.instances[0].aborted,true);});
const reset={schema:1,mode:'reset',epoch:'e',revision:0,cursor:'c0',state:{messages:[]},messageCoverage:'heads'},delta=(from,to)=>({schema:1,mode:'delta',epoch:'e',fromRevision:from,revision:to,cursor:'c'+to,changes:{upsertMessages:[],deleteMessageIds:[],replace:{profile:{name:'fresh'}}}});
async function syncFixture(){const c=clock();let mode='boot',calls=0;const net=Network.create({setTimer:c.set,clearTimer:c.clear,fetch:async route=>{calls++;if(mode==='hang')return new Promise(()=>{});return response(route==='/api/sync'?reset:route==='/api/state'?{revision:0,messages:[]}:mode==='fresh'?delta(route.includes('cursor=c1')?1:0,1):delta(0,0));}}),client=Sync.create({request:async(route,options)=>(await net.request(route,options)).json()});await client.refresh();return {c,client,mode:value=>{mode=value;},calls:()=>calls};}
test('P0-4: timeout releases the serial queue for an already-returned mutation and the next automatic refresh',async()=>{const f=await syncFixture();f.mode('hang');const hung=f.client.refresh(),rejected=assert.rejects(hung,{code:'NETWORK_TIMEOUT'});await turn();const accepted=f.client.accept({accepted:true,sync:delta(0,1)});f.c.advance(20000);await rejected;assert.equal((await accepted).accepted,true);f.mode('fresh');const next=await f.client.refresh();assert.equal(next.state.revision,1);});
test('P0-4: resume cancels the old sync, immediately refreshes and retains a queued mutation result without replay',async()=>{const f=await syncFixture();f.mode('hang');const hung=f.client.refresh(),rejected=assert.rejects(hung,{name:'AbortError'});await turn();const accepted=f.client.accept({accepted:true,sync:delta(0,1)});f.mode('fresh');const next=await f.client.resume();await rejected;assert.equal(next.state.revision,1);assert.equal((await accepted).accepted,true);assert.equal(f.calls(),5,'the fresh cursor already includes the accepted mutation');});
test('online and foreground wake signals coalesce into one fresh incremental sync',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8'),events=new Map(),calls=[],timers=[];
  let tick,now=1000;
  const context=vm.createContext({navigator:{connection:{addEventListener:(type,fn)=>events.set('network-'+type,fn)}},Date:{now:()=>now},setInterval(fn,ms){assert.equal(ms,5000);tick=fn;},state:{revision:2},bootBlocked:false,connection:{resume(){},hint:async reason=>calls.push('probe-'+reason)},sessionWritable:()=>true,paintConnectionMode(){},scheduleConnectionRecovery(){},showShellUpdateHint(){},setTimeout:fn=>timers.push(fn),window:{PipiEngine:{start:()=>calls.push('start'),watchPending(){},syncState:async options=>calls.push(options.fresh?'fresh-sync':'sync')},addEventListener:(name,callback)=>events.set(name,callback)},document:{hidden:false,addEventListener:(name,callback)=>events.set(name,callback)},route:{name:'chats'},flushRender(){},console});
  const begin=source.indexOf('  let waking=null;'),end=source.indexOf('  setInterval(async()=>',begin);assert.ok(begin>=0&&end>begin);vm.runInContext(source.slice(begin,end),context);
  context.navigator.onLine=false;context.isLocalMode=()=>false;
  events.get('network-change')();await turn();assert.deepEqual(calls,[]);
  context.navigator.onLine=true;
  events.get('online')();events.get('visibilitychange')();events.get('pipi:native-resume')();await turn();assert.deepEqual(calls,['start','fresh-sync']);
  timers.shift()();await context.resumeStateSync();assert.deepEqual(calls,['start','fresh-sync','sync']);
  context.window.PipiEngine.probeFeed=()=>calls.push('ping');
  calls.length=0;
  now+=12000;tick();await turn();assert.deepEqual(calls,[]);
  now+=12001;tick();events.get('focus')();events.get('network-change')();await turn();
  assert.deepEqual(calls,['start','ping','fresh-sync']);
  timers.shift()();now+=1999;events.get('focus')();await turn();assert.equal(calls.length,3);
  now++;events.get('network-change')();await turn();assert.equal(calls.length,6);
  now+=2000;events.get('focus')();await turn();assert.equal(calls.length,9);
});
test('P0-4: logout/reset never requeues a previous session mutation even when the external epoch has not changed yet',async()=>{const f=await syncFixture();f.mode('hang');const hung=f.client.refresh(),old=assert.rejects(hung,{name:'AbortError'});await turn();const queued=f.client.accept({state:{revision:99,messages:[{id:'old-session-private'}]}}),denied=assert.rejects(queued,error=>error.stale===true);f.client.reset();await old;await denied;assert.deepEqual(f.client.headers(),{});});
test('P0-4: old WebView AbortController without signal.reason still displays the explicit timeout for fetch and XHR',async()=>{class OldController{constructor(){this.inner=new AbortController();this.signal=this.inner.signal;Object.defineProperty(this.signal,'reason',{value:undefined});}abort(){this.inner.abort();}}for(const route of ['/api/sync','/api/restore/tar']){const c=clock(),f=xhrFixture(),client=Network.create({Controller:OldController,XHR:f.XHR,fetch:()=>new Promise(()=>{}),setTimer:c.set,clearTimer:c.clear}),pending=client.request(route),rejected=assert.rejects(pending,e=>e.code==='NETWORK_TIMEOUT'&&e.message==='网络超时，请重试');c.advance(route.includes('restore')?60000:20000);await rejected;}});
test('P0-4: binary exports use a real blob response and sixty-second idle progress',async()=>{const c=clock(),f=xhrFixture(),client=Network.create({XHR:f.XHR,setTimer:c.set,clearTimer:c.clear}),pending=client.request('/api/engine/memory/export?roleId=r',{responseType:'blob'}),xhr=f.instances[0],blob=new Blob(['synthetic export']);assert.equal(xhr.responseType,'blob');c.advance(50000);xhr.onprogress();c.advance(50000);xhr.response=blob;xhr.onload();assert.equal(await(await pending).blob(),blob);assert.equal(c.size(),0);});

test('a lost POST response body reports one transport error and does not replay the write',async()=>{
  let calls=0;
  const client=Network.create({fetch:async()=>{calls++;return {...response(null),json:async()=>{throw new TypeError('Failed to fetch');}};}});
  await assert.rejects((await client.request('/api/chat',{method:'POST'})).json(),{code:'NETWORK_ERROR'});
  assert.equal(calls,1);
});
test('chat and audio chat submit have a 60 second timeout',()=>{for(const path of ['/api/chat','/api/chat/send','/api/chat/send?roleId=synthetic'])assert.deepEqual(Network.policy(path),{ms:60000,idle:false});});
test('provider voice catalog uses the 180 second timeout',()=>{for(const path of ['/api/engine/voices','/api/engine/voices?model=synthetic'])assert.deepEqual(Network.policy(path),{ms:180000,idle:false});});
test('offline resume checks status before reopening a cached sync stream, and cross-window clear targets its original scope',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8'),begin=source.indexOf('  let waking=null;'),end=source.indexOf('  setInterval(async()=>',begin);
  function fixture(scope){const events=new Map(),calls=[],context=vm.createContext({navigator:{},setInterval(){},state:{revision:2},sessionScope:scope,sessionWritable:()=>false,paintConnectionMode(){},scheduleConnectionRecovery(){},showShellUpdateHint(){},setTimeout:()=>0,setConnectionMode(){},renderAuth(){calls.push('clear');context.state=null;context.sessionScope='';},boot:async()=>calls.push('status'),bootBlocked:false,connection:{resume(){},hint:async reason=>calls.push('probe-'+reason)},window:{PipiNetwork:{abortSync:()=>calls.push('abort')},PipiStateSync:{client:{resume:async()=>{calls.push('old-cursor');return {unchanged:true};}}},addEventListener:(name,fn)=>events.set(name,fn)},document:{hidden:false,addEventListener:(name,fn)=>events.set(name,fn)},flushRender(){},console});vm.runInContext(source.slice(begin,end),context);return {events,calls,context};}
  const first=fixture('alpha'),second=fixture('beta');await first.events.get('online')();assert.deepEqual(first.calls,['probe-online']);
  for(const f of [first,second])f.events.get('pipi-cache-cleared')({detail:{scope:'alpha'}});
  assert.deepEqual(first.calls,['probe-online','clear']);assert.equal(first.context.state,null);assert.deepEqual(second.calls,[]);assert.equal(second.context.state.revision,2);
});

test('旧内核 signal 未取消 4 次发出，已取消 0 次且返回 AbortError',async()=>{
  let sends=0;
  const client=Network.create({fetch:async()=>{sends++;return response({ok:true});}});
  for(const aborted of [false,true])for(const name of ['test','list','station','voices']){
    const controller=new AbortController(),signal=controller.signal;
    Object.defineProperty(signal,'throwIfAborted',{value:undefined});
    if(aborted)controller.abort();
    const request=client.request('/api/engine/models/'+name,{signal});
    if(aborted)await assert.rejects(request,{name:'AbortError',code:'ABORT_ERR'});
    else assert.ok((await (await request).json()).ok);
  }
  assert.equal(sends,4);
});

test('目录超时跟随渠道设置，预留 15 秒传输时间',()=>{
  for(const timeoutSeconds of [12,200,600]){
    assert.equal(Network.policy('/api/engine/models/list',{timeoutSeconds}).ms,timeoutSeconds*1000+15000);
  }
});
