// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Connection=require('../public/connection-state.js');
const flush=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
function clock(){
  let at=0,id=0;const timers=new Map();
  return {now:()=>at,setTimer:(fn,ms)=>{const token=++id;timers.set(token,{fn,at:at+ms});return token;},clearTimer:token=>timers.delete(token),size:()=>timers.size,
    async advance(ms){const end=at+ms;await flush();for(;;){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;at=next[1].at;timers.delete(next[0]);next[1].fn();await flush();}at=end;await flush();}};
}
function deferred(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function response(status=200,data={authenticated:true,appSessionScope:'a'.repeat(64)}){return {status,json:async()=>data};}
function fixture(fetch,options={}){
  const c=clock(),changes=[],reachable=[],calls=[],values=new Map(),storage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
  const controller=Connection.create({fetch:(url,opts)=>{calls.push({url,opts});return fetch(url,opts);},Controller:AbortController,storage,navigator:{onLine:true},document:{visibilityState:'visible'},getSseReadyState:()=>1,onChange:s=>changes.push(s),onReachable:r=>reachable.push(r),setTimer:c.setTimer,clearTimer:c.clearTimer,now:c.now,random:()=>.5,...options});
  return {controller,c,changes,reachable,calls,values,storage};
}
const networkError=()=>new TypeError('Failed to fetch');
test('an unanswered foreground status check yields to recovery without waiting the full 20s timeout',async()=>{
  const pending=deferred(),f=fixture(()=>pending.promise);
  const check=f.controller.hint('visible');
  await f.c.advance(4000);
  assert.equal(f.calls[0].opts.signal.aborted,true);
  assert.equal((await check).error.code,'PROBE_TIMEOUT');
  pending.resolve(response());await flush();assert.equal(f.reachable.length,0);
});

test('UMD exports a side-effect-free factory and business HTTP cannot confirm first boot',()=>{
  const context=vm.createContext({URL,AbortController,console,setTimeout,clearTimeout});vm.runInContext(fs.readFileSync(require.resolve('../public/connection-state.js'),'utf8'),context);
  assert.equal(typeof context.PipiConnection.create,'function');const f=fixture(()=>{throw Error('must not run');});
  assert.equal(f.controller.getState().state,'checking');assert.equal(f.controller.response('/api/status',200),false);assert.equal(f.controller.getState().state,'checking');assert.equal(f.calls.length,0);assert.equal(f.reachable.length,0);
});
test('five consecutive real network failures confirm offline without starting a polling loop',async()=>{
  const f=fixture(async()=>{throw networkError();});f.controller.setOnline();f.controller.failure('/api/engine/typing?draft=PRIVATE',networkError());
  assert.equal(f.controller.getState().state,'suspect');await flush();assert.equal(f.calls.length,1);assert.equal(f.controller.getState().failures,2);assert.equal(f.controller.getState().state,'suspect');
  for(let n=3;n<=5;n++){await f.controller.probe();assert.equal(f.controller.getState().failures,n);assert.equal(f.controller.getState().state,n===5?'offline':'suspect');}
  assert.equal(f.controller.getState().retryAt,null);await f.c.advance(120000);assert.equal(f.calls.length,4);assert.equal(f.c.size(),0);f.controller.stop();
});

test('one network error is counted once and a completed response resets the streak',async()=>{
  const f=fixture(()=>new Promise(()=>{})),error=networkError();
  f.controller.setOnline();
  assert.equal(f.controller.failure('/api/state',error),true);
  assert.equal(f.controller.failure('/api/state',error),false);
  for(let i=0;i<3;i++)f.controller.failure('/api/sync',networkError());
  assert.equal(f.controller.getState().failures,4);
  f.controller.response('/api/state',200);
  assert.equal(f.controller.getState().failures,0);
  f.controller.failure('/api/sync',networkError());
  assert.equal(f.controller.getState().state,'suspect');
  assert.equal(f.controller.getState().failures,1);f.controller.stop();
});
test('default 20s timeout suspects the connection; 60s and 180s operation timeouts do not',async()=>{
  for(const path of ['/api/chat','/api/chat/send','/api/media','/api/backup','/api/engine/voices','/api/engine/schedule','/api/voice/synthesize']){
    const f=fixture(async()=>{throw networkError();});f.controller.setOnline();assert.equal(f.controller.failure(path,Object.assign(Error('操作超时'),{code:'NETWORK_TIMEOUT'})),false,path);assert.equal(f.controller.getState().state,'online');assert.equal(f.calls.length,0);f.controller.stop();
  }
  const f=fixture(()=>new Promise(()=>{}));f.controller.setOnline();f.controller.failure('/api/engine/typing',Object.assign(Error('网络超时'),{code:'NETWORK_TIMEOUT'}));assert.equal(f.controller.getState().state,'suspect');f.controller.stop();await flush();
});
test('navigator.onLine=false shows offline immediately without repeatedly probing',async()=>{
  const navigator={onLine:false},f=fixture(async()=>response(),{navigator});f.controller.setOnline();await f.controller.hint('offline');assert.equal(f.controller.getState().state,'offline');assert.equal(f.calls.length,0);
  navigator.onLine=true;const result=await f.controller.hint('online');assert.equal(result.reachable,true);assert.equal(f.controller.getState().state,'online');assert.equal(f.reachable.length,1);f.controller.stop();
});

test('the first successful explicit retry recovers and delivers the current session scope',async()=>{
  let alive=false;const f=fixture(async()=>{if(!alive)throw networkError();return response();});f.controller.setOnline();for(let n=0;n<5;n++)await f.controller.probe();assert.equal(f.controller.getState().state,'offline');
  alive=true;await f.controller.hint('online');assert.equal(f.controller.getState().state,'online');assert.equal(f.reachable.length,1);assert.equal(f.reachable[0].data.appSessionScope,'a'.repeat(64));assert.equal(f.reachable[0].passive,false);assert.equal(f.c.size(),0);f.controller.stop();
});

test('a reachable response resets consecutive failures, including gateway and provider errors',async()=>{
  let fail=true;const f=fixture(async()=>{if(fail)throw networkError();return response(503);});f.controller.setOnline();await f.controller.probe();assert.equal(f.controller.getState().state,'suspect');
  fail=false;await f.controller.probe();assert.equal(f.controller.getState().state,'online');assert.equal(f.controller.getState().failures,0);
  fail=true;await f.controller.probe();assert.equal(f.controller.getState().state,'suspect');assert.equal(f.controller.getState().failures,1);await f.c.advance(60000);assert.equal(f.calls.length,3);f.controller.stop();
});

test('any business HTTP response passively recovers once, including 429/500, without parsing its body',async()=>{
  for(const status of [200,401,429,500]){
    const pending=deferred(),f=fixture(()=>pending.promise);f.controller.setOnline();f.controller.failure('/api/sync',networkError());await flush();assert.equal(f.controller.getState().state,'suspect');
    const raw={status,json:()=>{throw Error('not the response owner');}};assert.equal(f.controller.response('/api/chat/send?text=PRIVATE',raw),true);assert.equal(f.controller.getState().state,'online');assert.equal(f.reachable.length,1);assert.equal(f.reachable[0].passive,true);assert.equal(f.reachable[0].data,undefined);assert.equal(f.reachable[0].path,'/api/chat/send');
    f.controller.response('/api/state',200);assert.equal(f.reachable.length,1);pending.reject(networkError());await flush();assert.equal(f.controller.getState().state,'online');assert.equal(f.c.size(),0);f.controller.stop();
  }
});
test('online foreground/pageshow probes still notify the lightweight recovery hook',async()=>{
  const f=fixture(async()=>response());f.controller.setOnline();for(const hint of ['visible','pageshow']){await f.controller.hint(hint);assert.equal(f.controller.getState().state,'online');}assert.equal(f.reachable.length,2);assert.ok(f.changes.every(s=>s.state!=='checking'));f.controller.stop();
});
test('all actual HTTP statuses stay reachable even without JSON',async()=>{
  for(const status of [200,401,403,409,429,500,501,502,503,504]){
    const f=fixture(async()=>({status,json:async()=>{throw new SyntaxError('PRIVATE original response');}}));f.controller.setOnline();const result=await f.controller.probe();assert.equal(result.reachable,true,String(status));assert.equal(f.controller.getState().state,'online');assert.doesNotMatch(JSON.stringify(f.controller.diagnostics()),/PRIVATE/);f.controller.stop();
  }
});
for(const stage of ['headers','body'])test('20 second one-shot timeout includes stalled '+stage+' and counts as a failed probe',async()=>{
  const f=fixture(()=>stage==='headers'?new Promise(()=>{}):Promise.resolve({status:200,json:()=>new Promise(()=>{})}));f.controller.setOnline();const pending=f.controller.probe();await flush();await f.c.advance(19999);assert.equal(f.controller.getState().failures,0);await f.c.advance(1);const result=await pending;assert.equal(result.reachable,false);assert.equal(result.error.code,'PROBE_TIMEOUT');assert.equal(f.controller.getState().state,'suspect');assert.equal(f.controller.getState().failures,1);assert.equal(f.reachable.length,0);f.controller.stop();await flush();assert.equal(f.c.size(),0);
});
test('manual restart aborts an ongoing probe; its late result cannot consume a newer session',async()=>{
  const first=deferred(),f=fixture((_url,options)=>f.calls.length===1?first.promise:Promise.resolve(response(200,{authenticated:true,appSessionScope:'new'})));f.controller.setOnline();const old=f.controller.probe();await flush();const fresh=f.controller.probe('retry',{restart:true});await flush();assert.equal(f.calls[0].opts.signal.aborted,true);await fresh;first.resolve(response(200,{authenticated:true,appSessionScope:'old'}));assert.equal((await old).stale,true);assert.deepEqual(f.reachable.map(x=>x.data.appSessionScope),['new']);f.controller.stop();
});
for(const method of ['pause','stop'])test(method+' cancels queued retry and ongoing work until explicit resume',async()=>{
  const pending=deferred(),f=fixture(()=>pending.promise);const old=f.controller.probe();await flush();f.controller[method]();assert.equal(f.calls[0].opts.signal.aborted,true);await flush();assert.equal(f.c.size(),0);pending.resolve(response());assert.equal((await old).stale,true);await f.controller.hint('online');assert.equal(f.calls.length,1);assert.equal(f.controller.retryLater('boot-retry',1),false);await f.c.advance(10000);assert.equal(f.reachable.length,0);
  f.controller.resume();assert.equal(f.calls.length,1);await f.controller.probe();assert.equal(f.reachable.length,1);f.controller.stop();
});
test('an unauthenticated probe hook can stop before online is published',async()=>{
  let controller;const f=fixture(async()=>response(401,{authenticated:false}),{onReachable:()=>controller.stop()});controller=f.controller;await controller.probe();assert.notEqual(controller.getState().state,'online');assert.equal(f.c.size(),0);
});
test('429 boot retry schedules its explicit delay without marking offline or duplicating status requests',async()=>{
  const f=fixture(async()=>response());f.controller.retryLater('rate-limit',7000);assert.equal(f.controller.getState().state,'checking');await f.c.advance(6999);assert.equal(f.calls.length,0);await f.c.advance(1);assert.equal(f.calls.length,1);assert.equal(f.controller.getState().state,'online');f.controller.stop();
});
test('regular HTTP errors, AbortError and JS exceptions never look like a lost network',()=>{
  const f=fixture(()=>{throw Error('must not run');});f.controller.setOnline();for(const error of [Object.assign(Error('limit'),{status:429}),Object.assign(Error('server'),{status:503}),Object.assign(Error('cancel'),{name:'AbortError'}),new SyntaxError('payload'),new Error('application error')])assert.equal(f.controller.failure('/api/sync',error),false);assert.equal(f.controller.getState().state,'online');assert.equal(f.calls.length,0);f.controller.stop();
});
test('diagnostics persist only 50 sanitized records; copies cannot pollute cached history',async()=>{
  const f=fixture(async()=>response());for(let i=0;i<60;i++){f.controller.record('boot',{reason:'login',status:200});await f.c.advance(1);}const list=f.controller.diagnostics();assert.equal(list.length,50);assert.equal(JSON.parse(f.values.get(Connection.storageKey)).length,50);list[0].reason='PRIVATE';assert.notEqual(f.controller.diagnostics()[0].reason,'PRIVATE');
  const again=Connection.create({storage:f.storage,now:f.c.now});assert.equal(again.diagnostics().length,50);assert.equal(again.diagnostics()[0].reason,'login');f.controller.stop();
});
test('JS errors and observer diagnostics retain location without chat, URL parameters, keys or Cookie',()=>{
  const f=fixture(async()=>response()),secret='CHAT_PRIVATE_123',key='sk-secret-model-key',cookie='pipi_session=COOKIE_PRIVATE',error=new Error(secret+' '+key+' '+cookie);error.stack='Error: '+error.message+'\n    at render (https://server.invalid/dist/app.bundle.js?token='+key+':19:4)\n    at caller (https://server.invalid/next.js:2:3)';
  f.controller.record('window-error',{path:'https://server.invalid/api/chat/send?text='+secret+'#'+cookie,error,source:'https://server.invalid/dist/app.bundle.js?token='+key,body:secret,scope:'a'.repeat(64),cookie,key,csrfToken:key});
  f.controller.record('observer-error',{reason:'skin-observer',error:Object.assign(new ReferenceError('missingVariable is not defined'),{code:'CLIENT_PROTOCOL'}),stack:'ReferenceError: private\n    at paint (https://server.invalid/skins.js?cookie='+cookie+':7:2)'});
  f.controller.record('unhandledrejection',{error:secret});const text=f.values.get(Connection.storageKey);for(const value of [secret,key,cookie,'a'.repeat(64),'server.invalid','csrfToken'])assert.ok(!text.includes(value),value);const list=f.controller.diagnostics();assert.equal(list[0].path,'/api/chat/send');assert.equal(list[0].stack,'app.bundle.js:19:4');assert.equal(list[1].reason,'skin-observer');assert.equal(list[1].errorCode,'CLIENT_PROTOCOL');assert.equal(list[1].message,'missingVariable is not defined');assert.equal(list[1].stack,'skins.js:7:2');assert.equal(list[0].sseReadyState,1);assert.equal(list[0].visibility,'visible');f.controller.stop();
});
test('blocked or full local storage never prevents connection recovery; malformed saved logs are ignored',async()=>{
  for(const name of ['SecurityError','QuotaExceededError']){const f=fixture(async()=>response(),{storage:{getItem:()=>{throw Object.assign(Error('blocked'),{name});},setItem:()=>{throw Object.assign(Error('blocked'),{name});}}});await f.controller.probe();assert.equal(f.controller.getState().state,'online');assert.equal(f.controller.persistent,false);assert.ok(f.controller.diagnostics().length);f.controller.stop();}
  const f=fixture(async()=>response(),{storage:{getItem:()=>'{PRIVATE broken json',setItem(){}}});assert.deepEqual(f.controller.diagnostics(),[]);f.controller.stop();
});
test('observer failures are recorded without breaking the state machine',async()=>{
  const f=fixture(async()=>response(),{onChange:()=>{throw new Error('PRIVATE observer');},onReachable:()=>Promise.reject(new Error('PRIVATE asynchronous observer'))});const result=await f.controller.probe();await flush();assert.equal(result.reachable,true);assert.equal(f.controller.getState().state,'online');assert.ok(f.controller.diagnostics().some(x=>x.type==='observer-error'));assert.doesNotMatch(JSON.stringify(f.controller.diagnostics()),/PRIVATE/);f.controller.stop();
});
test('an offline write hint probes immediately using only GET status and never sends queued content',async()=>{
 let alive=false;const f=fixture(async()=>{if(!alive)throw networkError();return response();});for(let n=0;n<5;n++)await f.controller.probe();assert.equal(f.controller.getState().state,'offline');const at=f.c.now();alive=true;await f.controller.hint('write');assert.equal(f.c.now(),at);assert.equal(f.controller.getState().state,'online');assert.equal(f.calls.length,6);assert.ok(f.calls.every(call=>call.url==='/api/status'&&call.opts.method==='GET'&&call.opts.body===undefined));f.controller.stop();
});
test('stop prevents offline retries and cancels an explicitly scheduled boot retry',async()=>{
 const f=fixture(async()=>{throw networkError();});for(let n=0;n<5;n++)await f.controller.probe();assert.equal(f.controller.getState().state,'offline');f.controller.stop();await f.c.advance(60000);assert.equal(f.calls.length,5);assert.equal(f.c.size(),0);f.controller.resume();f.controller.retryLater('boot-retry',2000);f.controller.stop();await f.c.advance(5000);assert.equal(f.calls.length,5);
});
test('a supplied single stack frame keeps its code location and hides the rejected value',()=>{
 const f=fixture(async()=>response());f.controller.record('unhandledrejection',{message:'PRIVATE rejection',stack:'    at restore (https://server.invalid/app.js?cookie=PRIVATE:12:5)'});const row=f.controller.diagnostics()[0];assert.equal(row.errorName,'Error');assert.equal(row.stack,'app.js:12:5');assert.doesNotMatch(JSON.stringify(row),/PRIVATE|cookie|server.invalid/);f.controller.stop();
});
test('registered static API paths remain diagnosable while query, fragment and dynamic identity are hidden',()=>{
 const source=fs.readFileSync(require.resolve('../server.cjs'),'utf8'),paths=[...source.matchAll(/['"](\/api\/[a-z0-9/_-]+)['"]/g)].map(match=>match[1]),f=fixture(async()=>response());assert.ok(paths.includes('/api/action'));
 for(const path of paths){const row=f.controller.record('request',{path:path+'?content=PRIVATE#TOKEN'});assert.equal(row.path,path.replace(/\/+$/,''));assert.doesNotMatch(JSON.stringify(row),/PRIVATE|TOKEN/);}
 for(const id of ['private-voice-123','status']){
  const row=f.controller.record('request',{path:'/api/engine/voice-warehouse/'+id+'?token=PRIVATE#TOKEN'});
  assert.equal(row.path,'/api/engine/voice-warehouse/:id');
  assert.doesNotMatch(JSON.stringify(row),/PRIVATE|TOKEN|private-voice-123/);
 }
 const row=f.controller.record('request',{path:'/api/messages/'+'a'.repeat(64)+'?token=PRIVATE'});assert.equal(row.path,'/api/messages/:id');f.controller.stop();
});
test('preset diagnostics name the import endpoint but hide the preset id and image file',()=>{
 const f=fixture(async()=>response());
 for(const [path,expected] of [
  ['/api/preset-market/builtin','/api/preset-market/builtin'],
  ['/api/preset-market/builtin/import','/api/preset-market/builtin/import'],
  ['/api/preset-market/builtin/profile','/api/preset-market/builtin/:id'],
  ['/api/preset-market/builtin/sample-card/avatar.jpg','/api/preset-market/builtin/:id/:id'],
  ['/api/messages/builtin','/api/messages/:id']
 ])assert.equal(f.controller.record('request',{path:path+'?key=PRIVATE#TOKEN'}).path,expected);
 f.controller.stop();
});
test('worldbook preview is a single diagnostic route, never an allowed ID or path prefix',()=>{
 const f=fixture(async()=>response());
 for(const [path,expected] of [
   ['/api/engine/worldbook/preview','/api/engine/worldbook/preview'],
   ['/api/engine/worldbook/PRIVATE','/api/engine/:id/:id'],
   ['/api/engine/PRIVATE/preview','/api/engine/:id/:id'],
   ['/api/engine/worldbook/preview/PRIVATE','/api/engine/:id/:id/:id'],
   ['/api/messages/preview','/api/messages/:id'],
   ['/api/messages/worldbook','/api/messages/:id']
 ]){
   const row=f.controller.record('request',{path:path+'?key=PRIVATE#TOKEN'});
   assert.equal(row.path,expected);assert.doesNotMatch(JSON.stringify(row),/PRIVATE|TOKEN/);
 }
 f.controller.stop();
});
for(const stage of ['headers','body'])test('an abort-aware '+stage+' preserves the explicit timeout cause even without signal.reason',async()=>{
 class OldController{constructor(){this.inner=new AbortController();this.signal=this.inner.signal;Object.defineProperty(this.signal,'reason',{value:undefined});}abort(){this.inner.abort();}}
 const f=fixture((_url,{signal})=>{const hang=()=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'})),{once:true}));return stage==='headers'?hang():Promise.resolve({status:200,json:hang});},{Controller:OldController});
 f.controller.setOnline();const pending=f.controller.probe();await flush();await f.c.advance(20000);const result=await pending;assert.equal(result.reachable,false);assert.equal(result.error.code,'PROBE_TIMEOUT');assert.equal(f.controller.getState().reason,'probe-timeout');f.controller.stop();
});

test('real HTTP and wake probes override a false platform online hint',async()=>{
  const f=fixture(async()=>response(503),{navigator:{onLine:false}});
  f.controller.setOnline();assert.equal(f.controller.getState().state,'online');
  await f.controller.hint('offline');assert.equal(f.calls.length,0);
  await f.controller.hint('visible');assert.equal(f.controller.getState().state,'online');
  await f.controller.hint('write');assert.equal(f.calls.length,2);
  await f.controller.hint('offline');assert.equal(f.controller.response('/api/state',200),true);
  assert.equal(f.controller.getState().state,'online');f.controller.stop();
});
