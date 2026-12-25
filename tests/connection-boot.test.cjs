// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Cache=require('../public/local-cache.js');
const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8').replace(/\r\n/g,'\n');
function appFunction(name){
  const start=source.search(new RegExp('^  (?:async )?function '+name+'\\(','m'));
  assert.notEqual(start,-1,name);
  return source.slice(start,source.indexOf('\n  }',start)+4);
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
for(const skip of ['','cancel','account','401','429','503'])test('startup retries just the status read on a momentary network loss '+(skip||'once'),async()=>{
  const calls=[],gate={controller:new AbortController(),cancelled:false},paused=[];
  const ctx=vm.createContext({performance,authEpoch:1,state:null,sessionScope:'',window:{},pendingLogout:()=>'',restoreLocalSession:async()=>false,
    configurePublicStatus(){},restoreLocalModeNavigation(){},reconcilePendingLogout:async s=>s,renderAuth(){calls.push('login');},
    setTimeout(fn,ms){paused.push(ms);if(skip==='cancel')gate.controller.abort();if(skip==='account')ctx.authEpoch++;fn();},
    api:async(path,body,method,internal,opts)=>{
      calls.push(path);assert.equal(body,undefined);
      if(calls.length===1)throw Object.assign(Error('interrupted'),Number(skip)?{status:Number(skip)}:{code:'NETWORK_ERROR'});
      assert.equal(opts.signal,gate.controller.signal);
      return {authenticated:false};
    }});
  vm.runInContext(appFunction('startSession'),ctx);
  const start=ctx.startSession(1,gate);
  if(Number(skip))await assert.rejects(start,{status:Number(skip)});
  else await start;
  assert.deepEqual(calls,skip?['/api/status']:['/api/status','/api/status','login']);
  assert.deepEqual(paused,Number(skip)?[]:[500]);
});
test('a 30 second stalled boot unlocks retry and its late status cannot overwrite the next session',async()=>{
  const slow=Promise.withResolvers(),calls=[],timers=new Map();let attempt=0;
  const ctx=vm.createContext({performance,AbortController,authEpoch:0,bootAttemptId:0,scheduleConnectionRecovery(){},bootRetryTimer:null,bootBlocked:false,bootProblem:'',state:null,sessionScope:'',localUiRestored:false,lastStatus:null,
    window:{PipiNetwork:{abortSync(){calls.push('abort');}}},connection:{resume(){}},localStorage:{getItem(){},removeItem(){}},logoutPendingKey:'logout',
    setTimeout(fn,ms){assert.equal(ms,30000);timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);},restoreLocalSession:async()=>false,
    api:async()=>++attempt===1?slow.promise:{authenticated:false,setupRequired:true},configurePublicStatus(){},restoreLocalModeNavigation(){},
    showBootError:e=>calls.push(e.code),renderAuth:(setup)=>calls.push(setup?'setup':'login')});
  vm.runInContext(['boot','pendingLogout','clearPendingLogout','reconcilePendingLogout','startSession'].map(appFunction).join('\n'),ctx);
  const first=ctx.boot();assert.ok(ctx.boot.running);const expire=[...timers.keys()][0];expire();await first;
  assert.equal(ctx.boot.running,null);assert.equal(ctx.authEpoch,0);assert.deepEqual(calls,['abort','BOOT_TIMEOUT']);
  await ctx.boot();slow.resolve({authenticated:false});await turn();
  assert.deepEqual(calls,['abort','BOOT_TIMEOUT','setup']);assert.equal(timers.size,0);
});
test('rate limiting and incompatible versions have distinct messages and retry policies',()=>{
 const notices=[],actions=[];
 const ctx=vm.createContext({state:null,bootFailures:0,bootBlocked:false,bootProblem:'',navigator:{onLine:true},renderAuth:(_setup,text)=>notices.push(text),paintConnectionMode(){},scheduleConnectionRecovery(){},recordConnectionIssue(){},
   connection:{pause(){actions.push('pause');},resume(){},retryLater:(_why,delay)=>actions.push(delay)}});
 vm.runInContext(appFunction('showBootError'),ctx);
 ctx.showBootError({status:429,retryAfter:7});assert.match(notices[0],/7 秒后自动重试/);assert.doesNotMatch(notices[0],/离线/);assert.equal(actions[0],7000);
 ctx.showBootError({code:'CLIENT_PROTOCOL'});assert.equal(ctx.bootBlocked,true);assert.match(notices[1],/更新/);assert.equal(actions[1],'pause');
 ctx.showBootError({status:503});assert.match(notices[2],/服务器异常/);ctx.showBootError({status:502});assert.deepEqual(actions,[7000,'pause']);
});
test('IndexedDB interrupted opens can be retried in the same tab, while access denial disables the cache',async()=>{
  const entries=new Map(),scope='a'.repeat(64),store={getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k)};
  let attempts=0;
  const cache=Cache.create({storage:store,indexedDB:{open(){
    attempts++;
    if(attempts===1)throw new DOMException('Interrupted','AbortError');
    const request={error:new DOMException('Failed',attempts===2?'UnknownError':'SecurityError')};
    queueMicrotask(()=>request.onerror());
    return request;
  }}});
  await assert.rejects(cache.bind(scope),{name:'AbortError'});
  assert.equal(cache.available,true);
  await assert.rejects(cache.preload(),{name:'UnknownError'});
  assert.equal(cache.available,true);
  await assert.rejects(cache.preload(),{code:'CACHE_UNAVAILABLE'});
  assert.equal(cache.available,false);
  await assert.rejects(cache.preload(),{code:'CACHE_UNAVAILABLE'});
  assert.equal(attempts,3);
});
for(const condition of ['blocked','timeout'])test('IndexedDB '+condition+' allows online startup and closes a late handle',async()=>{
  const entries=new Map(),scope='a'.repeat(64),store={getItem:k=>entries.get(k)??null,setItem:(k,v)=>entries.set(k,v),removeItem:k=>entries.delete(k),get length(){return entries.size;}};
  let req,expire,closed=0;
  const cache=Cache.create({indexedDB:{open:()=>req={}},storage:store,setTimer(fn,ms){assert.ok(ms<30000);expire=fn;return 1;},clearTimer(){}});
  const issues=[],ctx=vm.createContext({window:{PipiLocalCache:cache},recordConnectionIssue:(why,e)=>issues.push([why,e.code])});
  vm.runInContext(appFunction('bindSessionCache'),ctx);
  const result=ctx.bindSessionCache(scope);await turn();assert.ok(req);
  if(condition==='blocked')req.onblocked();else expire();
  assert.equal(await result,null);assert.equal(cache.available,false);assert.deepEqual(issues,[['cache-open','CACHE_UNAVAILABLE']]);
  req.result={close(){closed++;}};req.onsuccess();assert.equal(closed,1);
});
test('a throwing skin observer is diagnosed and does not discard the next state or block other observers',()=>{
 const calls=[],ctx=vm.createContext({state:{revision:1,roles:[],messages:[]},pendingSends:new Map(),failedSends:new Map(),sessionConfirmed:true,view:{},sessionWritable:()=>false,route:{name:'chats'},
   recordConnectionIssue:reason=>calls.push(reason),trackNewChatMessages:()=>calls.push('track'),CustomEvent:class{},scheduleRender(){},window:{PipiStateSync:{observe(){calls.push('commit');}},
   WaterdropChat:{observeState(){throw Error('simulated observer');}},PipiViewStack:{observeChatState(){calls.push('motion');}},PipiChatNotice:{observeState(){calls.push('notice');}}}});
 vm.runInContext(source.slice(source.indexOf('  function setState('),source.indexOf('  function onStateChange(')),ctx);
 ctx.setState({revision:2,roles:[],messages:[]});assert.equal(ctx.state.revision,2);assert.deepEqual(calls,['skin-observer','motion','notice','track','commit']);
 for(const malformed of [null,{}, {state:{revision:3,roles:[],messages:[]}}, {sync:{}}, {revision:3,roles:[]}])ctx.setState(malformed);
 assert.equal(ctx.state.revision,2);assert.deepEqual(calls,['skin-observer','motion','notice','track','commit']);
});
