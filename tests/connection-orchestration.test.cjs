// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {appFunction}=require('./fixtures/app-source.cjs'),Connection=require('../public/connection-state.js'),Sync=require('../public/state-sync.js');
const turn=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
function clock(){
  let at=100000,id=0;const timers=new Map();
  return {now:()=>at,set:(fn,ms)=>{timers.set(++id,{fn,at:at+ms});return id;},clear:id=>timers.delete(id),
    async advance(ms){const end=at+ms;await turn();for(;;){const next=[...timers].filter(([,row])=>row.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;at=next[1].at;timers.delete(next[0]);next[1].fn();await turn();}at=end;await turn();}};
}
function recovery({wake=false}={}){
  const c=clock(),requests=[],scope='a'.repeat(64);let available=false;
  const env={authEpoch:7,bootAttemptId:0,lastWakeAt:wake?c.now():0,reconnectStep:0,reconnectWake:false,reconnectScheduling:false,bootProblem:'',bootBlocked:false,sessionConfirmed:true,sessionScope:scope,localMode:'online',connectionReason:'',state:{revision:1,roles:[],messages:[]},csrf:'',waking:null,
    document:{hidden:false},navigator:{onLine:true},window:{PipiEngine:{start(){},pause(){},syncState:async()=>{}},PipiPageState:{setFeedHealthy(){},verifyNativeProtocol(){},ready(){},beginSession(){}},PipiStateSync:{configure(){}},PipiSkins:{configure(){}}},
    boot:Object.assign(()=>{},{running:null}),sessionWritable:()=>env.sessionConfirmed&&['online','suspect'].includes(env.localMode),api:async()=>({state:env.state}),receiveState:value=>{env.state=value;},paintConnectionMode(){},flushRender(){},route:{name:'chats'},console,
    Date:{now:c.now},Math:Object.assign(Object.create(Math),{random:()=>.5}),setTimeout:c.set,clearTimeout:c.clear,
    renderAuth(){env.state=null;},recordConnectionIssue(){},bootAfterReset(){},configurePublicStatus(){},syncOptions:()=>({}),bindSessionCache:async()=>{}};
  vm.createContext(env);vm.runInContext(['scheduleConnectionRecovery','setConnectionMode','handleReachable','showBootError','resumeStateSync','wakeStateSync','hintOfflineWrite'].map(name=>appFunction(name,'app')).join('\n'),env);
  env.connection=Connection.create({fetch:async()=>{requests.push(c.now());if(!available)throw new TypeError('Failed to fetch');return {status:200,json:async()=>({authenticated:true,appSessionScope:scope})};},storage:null,navigator:{onLine:true},document:env.document,
    onChange:info=>env.setConnectionMode(info.state,info.reason),onReachable:info=>env.handleReachable(info),setTimer:c.set,clearTimer:c.clear,now:c.now});
  env.connection.setOnline();
  return {env,c,requests,available:value=>available=value,async disconnect(){env.connection.failure('/api/status',new TypeError('Failed to fetch'));await turn();assert.equal(env.localMode,'offline');}};
}
test('two instant wake failures retry after 1.5s and recover the same cached session without a boot',async()=>{
  const f=recovery({wake:true});await f.disconnect();assert.equal(f.requests.length,1);assert.equal(f.env.connection.getState().retryAt-f.c.now(),1500);
  f.available(true);await f.c.advance(1500);assert.equal(f.env.sessionWritable(),true);assert.equal(f.env.connection.getState().retryAt,null);assert.equal(f.env.authEpoch,7);assert.equal(f.env.reconnectStep,0);
});
test('ordinary offline retries back off with positive jitter; route changes reset the wait',async()=>{
  const f=recovery();await f.disconnect();
  for(const delay of [5500,11000,22000,33000]){assert.equal(f.env.connection.getState().retryAt-f.c.now(),delay);await f.c.advance(delay);}
  await f.c.advance(1000);f.env.scheduleConnectionRecovery({reset:true});assert.equal(f.env.connection.getState().retryAt-f.c.now(),5500);
  f.env.connection.stop();
});
test('hidden pages pause retries; waking still gets the first 1.5s recovery delay',async()=>{
  const f=recovery();await f.disconnect();f.env.document.hidden=true;f.env.scheduleConnectionRecovery();assert.equal(f.env.connection.getState().retryAt,null);
  const before=f.requests.length;await f.c.advance(60000);assert.equal(f.requests.length,before);
  f.env.document.hidden=false;await f.env.wakeStateSync('visible');await turn();assert.equal(f.env.connection.getState().retryAt-f.c.now(),1500);f.env.connection.stop();
});
test('normal authentication pages and incompatible clients never enqueue automatic recovery',()=>{
  const f=recovery();f.env.state=null;f.env.sessionConfirmed=false;f.env.scheduleConnectionRecovery();assert.equal(f.env.connection.getState().retryAt,null);
  f.env.bootProblem='版本需要更新';f.env.bootBlocked=true;f.env.scheduleConnectionRecovery();assert.equal(f.env.connection.getState().retryAt,null);f.env.connection.stop();
});
test('write attempts really probe a reachable mode whose cached session is still unconfirmed',async()=>{
  const f=recovery();f.env.sessionConfirmed=false;f.available(true);f.env.hintOfflineWrite();await turn();assert.equal(f.requests.length,1);assert.equal(f.env.sessionConfirmed,true);assert.equal(f.env.sessionWritable(),true);f.env.connection.stop();
});
test('a gateway boot error is read only even when HTTP is reachable, and automatically confirms the cached session again',async()=>{
  const f=recovery();f.env.showBootError({status:503});assert.equal(f.env.localMode,'online');assert.equal(f.env.sessionWritable(),false);assert.match(f.env.bootProblem,/503/);assert.equal(f.env.connection.getState().retryAt-f.c.now(),5500);
  f.available(true);await f.c.advance(5500);assert.equal(f.env.sessionWritable(),true);assert.equal(f.env.bootProblem,'');assert.equal(f.env.connection.getState().retryAt,null);f.env.connection.stop();
});
test('reachable status cannot hide a repeated state-load gateway failure during cached-session recovery',async()=>{
  const f=recovery();f.env.sessionConfirmed=false;f.available(true);f.env.api=async()=>{throw Object.assign(Error('gateway state error'),{status:503});};
  await f.env.connection.probe('retry');await turn();assert.equal(f.env.sessionWritable(),false);assert.match(f.env.bootProblem,/503/);assert.ok(f.env.connection.getState().retryAt>f.c.now());
  f.env.api=async()=>({state:f.env.state});await f.c.advance(f.env.connection.getState().retryAt-f.c.now());assert.equal(f.env.sessionWritable(),true);assert.equal(f.env.bootProblem,'');f.env.connection.stop();
});
test('cached startup state failure rolls back write permission and an attempt timeout preserves its sync epoch',async()=>{
  const c=clock(),saved={revision:1,roles:[],messages:[]},sync=Sync.create({getEpoch:()=>env.authEpoch,request:async path=>path.includes('?cursor=')?{schema:1,mode:'delta',epoch:'E',fromRevision:1,revision:1,cursor:'C1',changes:{upsertMessages:[],deleteMessageIds:[],replace:{}}}:path.startsWith('/api/sync')?{schema:1,mode:'reset',epoch:'E',cursor:'C1',revision:1,state:saved}:saved});
  const env={authEpoch:9,bootAttemptId:0,bootRetryTimer:null,bootBlocked:false,bootProblem:'',state:saved,sessionConfirmed:false,sessionScope:'scope',localUiRestored:true,lastStatus:null,
    performance,AbortController,setTimeout:c.set,clearTimeout:c.clear,connection:{resume(){},setOnline(){}},window:{PipiNetwork:{abortSync(){}},PipiStateSync:{configure(){}},PipiPageState:{beginSession(){}},PipiSkins:{configure(){}}},localStorage:{getItem(){},removeItem(){}},logoutPendingKey:'logout',
    api:async path=>{if(path==='/api/state')throw Object.assign(Error('gateway'),{status:503});return {authenticated:true,appSessionScope:'scope'};},configurePublicStatus(){},restoreLocalModeNavigation(){},reconcilePendingLogout:async s=>s,bindSessionCache:async()=>null,syncOptions:()=>({}),scheduleConnectionRecovery(){},showBootError(){},renderAuth(){},setState(){}};
  vm.createContext(env);vm.runInContext(appFunction('startSession','app'),env);
  await assert.rejects(env.startSession(9,{scope:'',controller:new AbortController(),cancelled:false}),{status:503});assert.equal(env.sessionConfirmed,false);assert.equal(env.state,saved);
  env.startSession=()=>new Promise(()=>{});vm.runInContext(appFunction('boot','app'),env);const pending=env.boot();await c.advance(30000);await pending;
  assert.equal(env.authEpoch,9);assert.equal(env.state,saved);assert.deepEqual((await sync.refresh()).state,saved);
});
test('manual reconnect retries local cache startup when no view state has been restored',async()=>{
  let boots=0,probes=0;const env={bootRetryTimer:null,retryPaintTimer:null,bootBlocked:false,retryUntil:0,state:null,connection:{resume(){},probe(){probes++;}},window:{PipiLocalCache:{peekScope:()=> 'saved-scope'}},boot:async()=>boots++,paintConnectionMode(){},setTimeout:()=>1,clearTimeout(){}};
  vm.createContext(env);vm.runInContext(appFunction('retryConnection','app'),env);await env.retryConnection();assert.equal(boots,1);assert.equal(probes,0);env.state={};env.retryConnection();assert.equal(probes,1);
});
test('shell update hint waits for drafts, modal, recording and pending replies, then appears once without reloading',()=>{
  const c=clock(),notices=[],env={shellUpdateReady:true,shellUpdateHinted:false,shellUpdateTimer:null,state:{roles:[],messages:[]},sessionWritable:()=>true,document:{hidden:false,activeElement:null},view:{querySelector:selector=>selector==='form'?{id:'compose-form'}:null},toastEl:{classList:{contains:()=>false}},modalOpen:false,childDialog:null,recordingSession:null,dictationBusy:false,composeComposing:false,searchComposing:false,composeText:'未发草稿',composeImage:'',composeStickerId:'',quoteId:'',processingImage:null,pendingSends:new Map(),window:{},toast:text=>notices.push(text),setTimeout:c.set,clearTimeout:c.clear};
  vm.createContext(env);vm.runInContext(appFunction('showShellUpdateHint','app'),env);env.showShellUpdateHint();assert.equal(notices.length,0);
  env.composeText='';for(const field of ['modalOpen','recordingSession']){env[field]=true;env.showShellUpdateHint();assert.equal(notices.length,0);env[field]=false;}
  env.state.messages=[{sender:'user',status:'pending'}];env.showShellUpdateHint();assert.equal(notices.length,0);env.state.messages=[];env.showShellUpdateHint();env.showShellUpdateHint();assert.deepEqual(notices,['有新版界面，刷新后生效']);
});
test('the banner immediately reflects confirmed read-only errors, waits during cache checking and ignores a false OS offline hint after confirmation',()=>{
  let banner=null;
  const env={state:{},localMode:'checking',bootProblem:'',bootBlocked:false,retryUntil:0,confirmed:false,navigator:{onLine:false},esc:text=>text,retryConnection(){},sessionWritable:()=>env.confirmed,
    view:{querySelector:selector=>selector==='.offline-banner'?banner:selector===':scope > .topbar'?{after:node=>{banner=node;}}:null},document:{createElement:()=>({setAttribute(){},querySelector:()=>({}),remove(){banner=null;}})}};
  vm.createContext(env);vm.runInContext(appFunction('paintConnectionMode','app'),env);env.paintConnectionMode();assert.equal(banner,null);
  for(const mode of ['checking','online','offline']){env.localMode=mode;env.bootProblem='服务器异常';env.paintConnectionMode();assert.ok(banner);assert.match(banner.innerHTML,/已缓存的记录仍可查看/);}
  env.bootProblem='';env.localMode='online';env.confirmed=true;env.paintConnectionMode();assert.equal(banner,null);
  env.confirmed=false;env.localMode='offline';env.paintConnectionMode();assert.ok(banner);env.bootBlocked=true;env.paintConnectionMode();assert.equal(banner,null);
});
test('foreground sync restores a deferred deep anchor even when its recent-message cache is already loaded',async()=>{
  const reading={anchor:'old-message',offset:37},calls=[],env={state:{},sessionWritable:()=>true,document:{hidden:false},window:{PipiEngine:{syncState:async()=>{}},PipiStateSync:{client:{paging:{}}}},bootProblem:'服务器异常',reconnectStep:3,paintConnectionMode(){},flushRender(){},route:{name:'chat',arg:'friend'},deferredReadings:new Map([['friend',reading]]),requestChatPage:async(...args)=>calls.push(args),chatPageNeedsLoad:()=>false,console};
  vm.createContext(env);vm.runInContext(appFunction('resumeStateSync','app'),env);await env.resumeStateSync();assert.deepEqual(calls,[['restore','friend','old-message',reading]]);assert.equal(env.bootProblem,'');
});

test('wake grace retry suppresses a single transient wake error and recovers after 400ms without dropping offline',async()=>{
  const f=recovery({wake:true});const syncCalls=[];
  f.env.wakingStartedAt=0;
  f.env.window.PipiEngine.syncState=async opts=>{
    syncCalls.push(opts);
    if(syncCalls.length===1)throw Object.assign(new Error('网络连接失败'),{code:'NETWORK_ERROR'});
  };
  const pending=f.env.wakeStateSync('visible');
  await turn();
  assert.equal(syncCalls.length,1);
  assert.equal(syncCalls[0].suppressFailure,true);
  assert.equal(f.env.localMode,'online');
  await f.c.advance(400);
  await pending;
  assert.equal(syncCalls.length,2);
  assert.equal(syncCalls[1].fresh,true);
  assert.equal(syncCalls[1].suppressFailure,undefined);
  assert.equal(f.env.localMode,'online');
  f.env.connection.stop();
});

test('online event supersedes a stuck wake after 1500ms while simultaneous wake signals still coalesce',async()=>{
  const f=recovery({wake:true});let aborted=0;const releases=[];
  f.env.wakingStartedAt=0;
  f.env.window.PipiNetwork={abortSync(){aborted++;}};
  f.env.window.PipiEngine.syncState=()=>new Promise(resolve=>{releases.push(resolve);});
  const first=f.env.wakeStateSync('visible');
  await turn();
  assert.equal(releases.length,1);
  // Simultaneous online signal (<1500ms) shares the existing wake promise.
  const same=f.env.wakeStateSync('online');
  assert.equal(same,first);assert.equal(aborted,0);assert.equal(releases.length,1);
  // After 1500ms, online supersedes the stuck wake.
  await f.c.advance(1500);
  const second=f.env.wakeStateSync('online');
  assert.notEqual(second,first);assert.equal(aborted,1);assert.equal(releases.length,2);
  releases.forEach(fn=>fn());await Promise.all([first,second]);f.env.connection.stop();
});

test('local mode ignores external browser offline status, triggers native recovery on retry, and uses local banner wording',async()=>{
  let state='online';
  const conn=Connection.create({fetch:async()=>{throw new TypeError('Failed to fetch');},storage:null,navigator:{onLine:false},document:{visibilityState:'visible'},isLocalMode:()=>true,onChange:info=>{state=info.state;}});
  conn.setOnline();
  // Single failure with navigator.onLine===false stays suspect (not instant offline) in local mode.
  conn.failure('/api/status',new TypeError('Failed to fetch'));
  assert.equal(state,'suspect');
  conn.stop();

  let recovered=0,probes=0;
  const retryEnv={bootRetryTimer:null,retryPaintTimer:null,bootBlocked:false,retryUntil:0,state:{},isLocalMode:()=>true,connection:{resume(){},probe(){probes++;}},window:{PipiAndroidPage:{recoverLocalNode(){recovered++;}},PipiLocalCache:{}},boot:async()=>{},paintConnectionMode(){},setTimeout:()=>1,clearTimeout(){}};
  vm.createContext(retryEnv);vm.runInContext(appFunction('retryConnection','app'),retryEnv);
  retryEnv.retryConnection();
  assert.equal(recovered,1);assert.equal(probes,1);

  let banner=null;
  const paintEnv={state:{},localMode:'offline',bootProblem:'',bootBlocked:false,retryUntil:0,navigator:{onLine:false},isLocalMode:()=>true,esc:text=>text,retryConnection(){},sessionWritable:()=>false,
    view:{querySelector:selector=>selector==='.offline-banner'?banner:selector===':scope > .topbar'?{after:node=>{banner=node;}}:null},document:{createElement:()=>({setAttribute(){},querySelector:()=>({}),remove(){banner=null;}})}};
  vm.createContext(paintEnv);vm.runInContext(appFunction('paintConnectionMode','app'),paintEnv);
  paintEnv.paintConnectionMode();
  assert.match(banner.innerHTML,/本机屁屁机服务正在恢复/);
  assert.doesNotMatch(banner.innerHTML,/服务器/);

  paintEnv.isLocalMode=()=>false;paintEnv.navigator.onLine=true;paintEnv.bootProblem='服务器异常（HTTP 502）';
  paintEnv.paintConnectionMode();
  assert.match(banner.innerHTML,/服务器异常（HTTP 502），已缓存的记录仍可查看/);

  // Entering offline while visible in local mode automatically triggers native recovery (never in server mode).
  let autoRecovered=0;
  const modeEnv={localMode:'online',connectionReason:'',document:{hidden:false},isLocalMode:()=>true,
    window:{PipiEngine:{pause(){}},PipiPageState:{setFeedHealthy(){}},PipiAndroidPage:{recoverLocalNode(){autoRecovered++;}}},
    paintConnectionMode(){},scheduleConnectionRecovery(){}};
  vm.createContext(modeEnv);vm.runInContext(appFunction('setConnectionMode','app'),modeEnv);
  modeEnv.setConnectionMode('offline','probe-network');assert.equal(autoRecovered,1);
  modeEnv.document.hidden=true;modeEnv.setConnectionMode('offline','probe-network');assert.equal(autoRecovered,1);
  modeEnv.document.hidden=false;modeEnv.isLocalMode=()=>false;modeEnv.setConnectionMode('offline','probe-network');assert.equal(autoRecovered,1);
});
