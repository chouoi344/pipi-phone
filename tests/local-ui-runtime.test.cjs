// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const appSource=require('node:fs').readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
function product(name){const start=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(appSource);assert.ok(start,name);const end=/\n  (?:async )?function /.exec(appSource.slice(start.index+start[0].length));return appSource.slice(start.index,start.index+start[0].length+end.index)+'\n';}
test('offline JSON writes, uploads and sending are stopped before any network call and keep the draft',async()=>{
  let network=0,flushes=0,queued=0;const warnings=[];
  // Offline Send now tries the real local outbox. A failed disk write must keep
  // the original draft and must not bypass the network write gates.
  const scope=vm.createContext({authEpoch:1,sessionScope:'a'.repeat(64),sessionWritable:()=>false,route:{name:'chat',arg:'alice'},roleById:()=>({id:'alice'}),
    composeText:'离线新草稿',composeImage:'',composeImageMeta:null,composeStickerId:'',quoteId:'',panel:'',recordingSession:null,outboxDrafts:new Map(),outboxSaving:new Set(),crypto:require('node:crypto').webcrypto,
    window:{PipiNetwork:{request:()=>network++},PipiPageState:{flush:()=>flushes++},PipiLocalCache:{outbox:async()=>[],enqueueOutbox:async()=>{queued++;throw Error('disk write failed');}}},
    persistChatDrafts(){},scheduleOutboxPaint(){},toast:value=>warnings.push(value)});
  vm.runInContext(['api','apiRaw','canSendComposerDraft','outboxPayload','sameOutbox','queueOfflineDraft','sendMessage'].map(product).join('\n')+'globalThis.ui={api,apiRaw,sendMessage};',scope);
  await assert.rejects(scope.ui.api('/api/chat',{text:'离线新草稿'}),{code:'OFFLINE_READ_ONLY'});await assert.rejects(scope.ui.apiRaw('/api/media/upload','bytes'),{code:'OFFLINE_READ_ONLY'});await scope.ui.sendMessage();
  assert.equal(network,0);assert.equal(flushes,1);assert.equal(scope.composeText,'离线新草稿');assert.equal(queued,1);assert.match(warnings[0],/消息没有暂存：disk write failed/);assert.equal(scope.outboxSaving.size,0);
});
test('the head status response is consumed once; cache revocation retries an aborted response body once',async()=>{
  let stamp='old',calls=0,takes=0;const aborted=Object.assign(Error('aborted'),{name:'AbortError'}),status={authenticated:false};
  const scope=vm.createContext({authEpoch:1,csrf:'',state:null,window:{PipiLocalCache:{ticket:()=>stamp,takeStatus:()=>{takes++;return Promise.resolve({json:async()=>{stamp='new';throw aborted;}});}},PipiNetwork:{request:async()=>{calls++;return {ok:true,status:200,json:async()=>status};}}}});
  vm.runInContext(product('api')+'globalThis.api=api;',scope);assert.equal((await scope.api('/api/status',undefined,'GET',true)).authenticated,false);assert.equal(takes,1);assert.equal(calls,1);
});
test('a fallback first page keeps its expected login and checks status again if the Cookie changed',async()=>{
  let guarded,clears=0,restarts=0;
  const changed=Object.assign(Error('Changed session'),{code:'SESSION_CHANGED'});
  const scope=vm.createContext({authEpoch:1,sessionScope:'old-session',lastStatus:{scopedStartupSync:true},
    window:{PipiLocalCache:{takeStartupSync:async()=>null}},
    api:async(path,body,method,internal,options)=>{guarded=options.headers;throw changed;},
    renderAuth:()=>clears++,bootAfterReset:()=>restarts++});
  vm.runInContext(product('requestSync')+'globalThis.read=requestSync;',scope);
  await assert.rejects(scope.read('/api/sync',{signal:new AbortController().signal,headers:{'X-Pipi-Message-Coverage':'pages'}}),{code:'SESSION_CHANGED'});
  assert.equal(guarded['X-Pipi-For-Session'],'old-session');assert.equal(guarded['X-Pipi-Message-Coverage'],'pages');
  assert.equal(clears,1);assert.equal(restarts,1);
});
test('ordinary network errors and cancellation without a changed cache ticket remain visible',async()=>{
  const aborted=Object.assign(Error('aborted'),{name:'AbortError'});let calls=0;
  const scope=vm.createContext({authEpoch:1,csrf:'',state:null,window:{PipiLocalCache:{ticket:()=>1,takeStatus:()=>Promise.reject(aborted)},PipiNetwork:{request:()=>calls++}}});
  vm.runInContext(product('api')+'globalThis.api=api;',scope);await assert.rejects(scope.api('/api/status',undefined,'GET',true),{name:'AbortError'});assert.equal(calls,0);
});
test('scroll readings use observer coordinates and preserve an unavailable deep anchor until it is restored',()=>{
  const list={dataset:{readingRole:'one',scrollReady:'true',pinned:'false'},scrollTop:120,readingHeight:400,readingRows:new Map([['near',{id:'near',top:20,bottom:90,scroll:100}]]),getBoundingClientRect(){throw Error('synchronous layout');}};
  const scope=vm.createContext({androidReadings:new Map(),deferredReadings:new Map(),chatHistoryWindows:new Map(),chatHistoryPageSize:120,roleById:()=>({name:'好友'}),roleName:role=>role.name});
  vm.runInContext(product('rememberChatReading')+'globalThis.remember=rememberChatReading;',scope);scope.remember(list);assert.equal(scope.androidReadings.get('one').anchor,'near');assert.equal(scope.androidReadings.get('one').offset,0);
  const original={roleId:'one',anchor:'deep',offset:-17};scope.androidReadings.set('one',original);scope.deferredReadings.set('one',original);list.scrollTop=160;scope.remember(list);assert.equal(scope.androidReadings.get('one'),original);
});
test('a pending offline logout cannot revoke a new Cookie session between status and POST',async t=>{
  const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs'),dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-offline-logout-race-'));
  const initial=S.initial();for(const module of Registry.modules)if(module.settings.some(field=>field.key==='enabled'))initial.settings.modules[module.id]={...Registry.values(initial,module.id),enabled:false};
  const app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[]});t.after(()=>app.close());await app.listen();const origin='http://127.0.0.1:'+app.server.address().port,password='Isolated-logout-race-2026!';
  async function request(url,{cookie='',body,headers={}}={}){const response=await fetch(origin+url,{method:body===undefined?'GET':'POST',headers:{Connection:'close',Cookie:cookie,...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});return {response,value:await response.json(),cookie:response.headers.get('set-cookie')?.split(';')[0]};}
  const old=await request('/api/setup',{body:{password}}),fresh=await request('/api/login',{body:{password}});assert.equal(old.response.status,200);assert.equal(fresh.response.status,200);assert.notEqual(old.value.appSessionScope,fresh.value.appSessionScope);
  const statusA=(await request('/api/status',{cookie:old.cookie})).value,marker=new Map([['pending',statusA.appSessionScope]]),calls=[];
  const scope=vm.createContext({logoutPendingKey:'pending',csrf:fresh.value.csrfToken,localStorage:{getItem:key=>marker.get(key)||null,removeItem:key=>marker.delete(key)},api:async(url,body,method,internal,options)=>{calls.push({url,headers:options?.headers});const result=await request(url,{cookie:fresh.cookie,body,headers:options?.headers});if(!result.response.ok)throw Object.assign(Error(result.value.error),{status:result.response.status,code:result.value.code});return result.value;}});
  vm.runInContext(product('reconcilePendingLogout')+'globalThis.reconcile=reconcilePendingLogout;',scope);const aligned=await scope.reconcile(statusA);
  assert.equal(calls[0].headers['X-CSRF-Token'],statusA.csrfToken);assert.equal(calls[0].headers['Content-Type'],'application/json');assert.deepEqual(calls.map(call=>call.url),['/api/logout','/api/status']);assert.equal(aligned.appSessionScope,fresh.value.appSessionScope);assert.equal(aligned.authenticated,true);assert.equal(marker.size,0);assert.equal((await request('/api/status',{cookie:fresh.cookie})).value.authenticated,true);
});
test('a delayed logout response only removes its own original pending marker',async()=>{
  const a='a'.repeat(64),b='b'.repeat(64),marker=new Map([['pending',a]]);let requests=0;
  const scope=vm.createContext({logoutPendingKey:'pending',localStorage:{getItem:key=>marker.get(key)||null,removeItem:key=>marker.delete(key)},api:async()=>{requests++;marker.set('pending',b);return {};}});
  vm.runInContext(product('reconcilePendingLogout')+'globalThis.reconcile=reconcilePendingLogout;',scope);await scope.reconcile({authenticated:true,appSessionScope:a,csrfToken:'old'});assert.equal(requests,1);assert.equal(marker.get('pending'),b);
});
