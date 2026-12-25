// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {appFunction,appSource,installOutboxFixture}=require('./fixtures/app-source.cjs'),Connection=require('../public/connection-state.js'),Sync=require('../public/state-sync.js');
const turn=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
function clock(){
  let at=100000,id=0;const timers=new Map();
  return {now:()=>at,set:(fn,ms)=>{timers.set(++id,{fn,at:at+ms});return id;},clear:id=>timers.delete(id),
    async advance(ms){const end=at+ms;await turn();for(;;){const next=[...timers].filter(([,row])=>row.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;at=next[1].at;timers.delete(next[0]);next[1].fn();await turn();}at=end;await turn();}};
}
function recovery({wake=false}={}){
  const c=clock(),requests=[],scope='a'.repeat(64);let available=false;
  const env={authEpoch:7,bootAttemptId:0,lastWakeAt:wake?c.now():0,reconnectStep:0,reconnectWake:false,reconnectScheduling:false,bootProblem:'',bootBlocked:false,sessionConfirmed:true,sessionScope:scope,localMode:'online',connectionReason:'',state:{revision:1,roles:[],messages:[]},csrf:'',waking:null,wakingStartedAt:0,
    document:{hidden:false},navigator:{onLine:true},window:{PipiEngine:{start(){},pause(){},syncState:async()=>{}},PipiPageState:{setFeedHealthy(){},verifyNativeProtocol(){},ready(){},beginSession(){}},PipiStateSync:{configure(){}},PipiSkins:{configure(){}}},
    boot:Object.assign(()=>{},{running:null}),api:async()=>({state:env.state}),receiveState:value=>{env.state=value;},paintConnectionMode(){},flushRender(){},route:{name:'chats'},console,
    isLocalMode:()=>false,Date:{now:c.now},Math:Object.assign(Object.create(Math),{random:()=>.5}),setTimeout:c.set,clearTimeout:c.clear,
    renderAuth(){env.state=null;},recordConnectionIssue(){},bootAfterReset(){},configurePublicStatus(){},syncOptions:()=>({}),bindSessionCache:async()=>{}};
  vm.createContext(env);vm.runInContext(['scheduleConnectionRecovery','setConnectionMode','handleReachable','showBootError','resumeStateSync','wakeStateSync','hintOfflineWrite'].map(name=>appFunction(name,'app')).join('\n'),env);
  env.sessionWritable=vm.runInContext(appSource().match(/^  const sessionWritable=.*$/m)[0]+'\nsessionWritable',env);
  env.connection=Connection.create({fetch:async()=>{requests.push(c.now());if(!available)throw new TypeError('Failed to fetch');return {status:200,json:async()=>({authenticated:true,appSessionScope:scope})};},storage:null,navigator:env.navigator,document:env.document,
    onChange:info=>env.setConnectionMode(info.state,info.reason),onReachable:info=>env.handleReachable(info),setTimer:c.set,clearTimer:c.clear,now:c.now});
  env.connection.setOnline();
  return {env,c,requests,available:value=>available=value,async disconnect(){for(let i=0;i<4;i++)env.connection.failure('/api/status',new TypeError('Failed to fetch'));await turn();assert.equal(env.localMode,'offline');}};
}
function section(source,start,end){
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from,start);
  return source.slice(from,to);
}
function recoveryWithFeed(){
  const f=recovery(),{env}=f,streams=[],syncs=[];
  const engine=require('node:fs').readFileSync(require.resolve('../public/engine-ui.js'),'utf8');
  env.document.querySelector=()=>null;
  env.window.EventSource=class{
    constructor(url){this.url=url;streams.push(this);}
    addEventListener(){}
    close(){this.closed=true;}
  };
  Object.assign(env,{ui:{typing:new Set()},EventSource:env.window.EventSource,task(){},
    P:()=>({getState:()=>env.state,updateTyping(){},receiveState:env.receiveState,isReadOnly:()=>!env.sessionWritable(),
      api:async path=>{syncs.push(path);return {state:{...env.state,revision:2,roles:[{id:'alice',unread:1}]}};}}),
    recordingSession:false,composeComposing:false,searchComposing:false,setInterval:fn=>{env.tick=fn;}});
  vm.runInContext(section(engine,'  let feedWanted=','  function stop()')+
    'window.PipiEngine={start,pause,syncState:sync,connectionHealthy,recoverStaleFeed};'+
    section(appSource(),'  setInterval(async()=>{','  window.Pipi.rolePanelAvailable='),env);
  env.window.PipiEngine.start();
  return {...f,streams,syncs};
}
async function reconnectAfterOffline(){
  const f=recoveryWithFeed(),{env,streams,syncs}=f;
  env.navigator.onLine=false;await env.connection.hint('offline');
  assert.equal(streams[0].closed,true);
  env.navigator.onLine=true;await env.wakeStateSync('online');await turn();
  assert.equal(env.localMode,'offline');assert.equal(env.sessionWritable(),false);
  assert.equal(f.requests.length,1);assert.equal(syncs.length,0);
  return {...f,streams,syncs};
}
test('A: a premature online signal recovers the list and event stream without a second wake',async()=>{
  const {env,c,requests,available,streams,syncs}=await reconnectAfterOffline();
  available(true);await c.advance(1499);assert.equal(requests.length,1);
  await c.advance(1);
  assert.equal(requests.length,2);assert.equal(env.localMode,'online');
  assert.equal(env.connection.getState().retryAt,null);
  assert.deepEqual(syncs,['/api/state?since=1']);assert.equal(env.state.roles[0].unread,1);
  assert.equal(streams.length,2);assert.equal(streams[1].url,'/api/events?role=ui');
  for(let i=0;i<8;i++){await c.advance(15000);await env.tick();}
  assert.equal(requests.length,2);assert.equal(streams.length,2);
  assert.equal(env.connection.diagnostics().some(row=>row.type==='observer-error'),false);
});
test('online from offline confirms the session then starts wake sync without waiting for pong',async()=>{
  const f=recovery(),{env}=f,events=[];
  env.navigator.onLine=false;await env.connection.hint('offline');
  env.window.PipiEngine.probeFeed=()=>{events.push('probe');return new Promise(()=>{});};
  env.window.PipiEngine.syncState=async opts=>events.push([opts.fresh,opts.suppressFailure,env.sessionWritable()]);
  f.available(true);env.navigator.onLine=true;
  await env.wakeStateSync('online');await turn();
  assert.deepEqual(events,['probe',[true,true,true]]);assert.equal(f.requests.length,1);
  env.connection.stop();
});
test('B: unanswered recovery probes back off and stay capped while the feed is paused',async()=>{
  const {env,c,requests,streams,syncs}=await reconnectAfterOffline();
  for(let i=0;i<8;i++){await c.advance(15000);await env.tick();}
  assert.deepEqual(requests.map(at=>at-requests[0]),[0,1500,7000,18000,40000,73000,106000]);
  assert.equal(env.connection.getState().retryAt-c.now(),19000);
  assert.equal(env.localMode,'offline');assert.equal(streams.length,1);assert.equal(syncs.length,0);
});
function chatRecovery(){
  const f=recovery(),{env}=f,rows=installOutboxFixture(env),calls=[],notices=[];
  const store=env.window.PipiLocalCache.outbox;
  env.window.PipiLocalCache.outbox=async(...args)=>structuredClone(await store(...args));
  Object.assign(env,{route:{name:'chat',arg:'alice'},failedSends:new Map(),pendingSends:new Map(),deferredReadings:new Map(),
    toastEl:{},view:{querySelector:()=>null},refresh(){},toast:text=>notices.push(text),actionSheet:(_,actions)=>{env.retry=actions[0].run;},
    showPendingSend:item=>env.pendingSends.set(item.requestId,item),removePendingSend:id=>env.pendingSends.delete(id),
    imageVariants:false,roleById:id=>({id}),needsChatModel:()=>false,
    api:async(path,body)=>{calls.push({path,body,probes:f.requests.length});return {state:env.state,receipts:[]};}});
  vm.runInContext(appFunction('withChatModel','app')+section(appSource(),'  let cachedBinding=','  // A sticker tapped'),env);
  return {...f,rows,calls,notices,send:()=>env.submitOutgoing({roleId:'alice',text:'到站了',requestId:'once'})};
}
test('C: an authenticated status response overrides a stale offline flag for chat and receipts',async()=>{
  const {env,available,send,calls,rows}=chatRecovery();
  env.navigator.onLine=false;await env.connection.hint('offline');
  available(true);await env.connection.probe('retry');await turn();
  assert.equal(env.localMode,'online');assert.equal(env.navigator.onLine,false);
  assert.equal(await send(),true);assert.equal(rows.size,0);
  await env.reconcileSends(env.outboxBinding(),[{roleId:'alice',requestId:'older'}]);
  assert.deepEqual(calls.map(call=>call.path),['/api/chat/send','/api/chat/receipts']);
});
test('D: offline chat stays local, then sends the original ID once on recovery',async()=>{
  const {env,c,available,send,requests,calls,rows,notices}=chatRecovery();
  env.navigator.onLine=false;await env.connection.hint('offline');
  assert.equal(await send(),false);assert.equal(rows.size,1);assert.deepEqual(notices,[]);
  const [id]=rows.keys();assert.equal(rows.get(id).text,'到站了');
  assert.equal(requests.length,0);assert.equal(calls.length,0);
  await env.connection.probe('retry');await c.advance(0);
  assert.equal(requests.length,1);assert.equal(calls.length,0);assert.equal(rows.has(id),true);
  available(true);await env.connection.probe('retry');await c.advance(0);
  assert.equal(requests.length,2);assert.equal(rows.size,0);assert.equal(env.failedSends.size,0);
  assert.equal(calls[0].path,'/api/chat/receipts');assert.equal(calls[0].probes,2);
  assert.deepEqual(calls.filter(call=>call.path==='/api/chat/send').map(call=>call.body.requestId),[id]);
});
test('simultaneous recovery signals drain the already loaded outbox once after a chat switch',async()=>{
  const {env,c,available,send,requests,calls,rows}=chatRecovery();
  env.resumeOutbox();await turn();
  env.navigator.onLine=false;await env.connection.hint('offline');await send();
  const [id]=rows.keys();
  available(true);await env.connection.probe('retry');await turn();
  assert.deepEqual(calls.map(call=>call.path),['/api/chat/receipts']);
  assert.equal(rows.has(id),true);
  env.route={name:'chat',arg:'bob'};
  env.resumeOutbox();env.resumeOutbox();await c.advance(0);
  assert.equal(requests.length,1);
  assert.deepEqual(calls.map(call=>call.path),['/api/chat/receipts','/api/chat/send']);
  assert.equal(calls.at(-1).body.roleId,'alice');assert.equal(rows.size,0);
  assert.equal(calls.at(-1).body.requestId,id);
});
for(const status of [400,403])test('permanent HTTP '+status+' preserves the reason and never retries by itself',async()=>{
  const {env,c,send,rows}=chatRecovery();
  let posts=0;
  env.api=async path=>{
    if(path==='/api/chat/receipts')return {receipts:[]};
    posts++;throw Object.assign(Error('暂时不能给这位好友发消息'),{status});
  };
  await send();env.resumeOutbox();await c.advance(120000);
  assert.equal(posts,1);
  const [failed]=rows.values();
  assert.equal(failed.automatic,false);assert.equal(failed.error,'暂时不能给这位好友发消息');
});
for(const successAt of [2,3,4,5,6,Infinity])test('send backoff, unique ID and stopping at attempt '+successAt,async()=>{
  const {env,c,send,rows}=chatRecovery(),posts=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts')return {receipts:[]};
    posts.push({at:c.now(),id:body.requestId});
    if(posts.length<successAt)throw Object.assign(Error('gateway'),{status:503});
    return {state:env.state};
  };
  await send();
  for(const [i,ms] of [1000,2000,5000,15000,30000].entries()){
    if(posts.length===successAt)break;
    assert.equal([...rows.values()][0].retryCount,i+1);
    await c.advance(ms-1);assert.equal(posts.length,i+1);
    await c.advance(1);assert.equal(posts.length,i+2);
  }
  await c.advance(120000);
  assert.deepEqual(posts.map(p=>p.at),[100000,101000,103000,108000,123000,153000].slice(0,successAt));
  assert.equal(new Set(posts.map(p=>p.id)).size,1);
  if(successAt===Infinity){assert.equal([...rows.values()][0].automatic,false);assert.equal([...rows.values()][0].phase,'unknown');}
  else assert.equal(rows.size,0);
});
test('an isolated slow send and a burst with fast confirmations need no extra receipt requests',async()=>{
  const {env,c,send,rows}=chatRecovery(),held=Promise.withResolvers(),calls=[];
  env.api=async(path,body)=>{
    calls.push([path,body.text]);
    if(calls.length===1)await held.promise;
    return {state:env.state};
  };
  const first=send();await c.advance(5900);
  assert.equal(calls.length,1);
  held.resolve();await first;
  await Promise.all(['二','三','四'].map((text,i)=>env.submitOutgoing({roleId:'alice',text,requestId:'line'+i})));
  await c.advance(5900);
  assert.deepEqual(calls.map(row=>row[1]),['到站了','二','三','四']);
  assert.equal(rows.size,0);
});

test('a verified receipt releases both a direct send and a queued one before their late responses',async()=>{
  const {env,c,send,rows,notices}=chatRecovery(),a=Promise.withResolvers(),b=Promise.withResolvers(),posts=[],checks=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts'){
      checks.push(body.requestIds[0]);
      assert.equal(body.roleId,'alice');
      return {receipts:[{requestId:body.requestIds[0],accepted:true,messageId:'on-server'}]};
    }
    posts.push(body);
    if(body.text==='到站了')await a.promise;
    if(body.text==='二')await b.promise;
    return {state:env.state};
  };
  const first=send();await turn();
  for(const text of ['二','三'])await env.submitOutgoing({roleId:'alice',text,requestId:text});
  await env.submitOutgoing({roleId:'bob',text:'另一位',requestId:'other'});
  await c.advance(249);
  assert.deepEqual(posts.map(p=>p.text),['到站了','另一位']);
  await c.advance(251);
  assert.deepEqual(posts.map(p=>p.text),['到站了','另一位','二','三']);
  assert.deepEqual(checks,[posts[0].requestId,posts[2].requestId]);
  assert.equal(rows.size,0);
  b.resolve();a.reject(Object.assign(Error('lost response'),{code:'NETWORK_ERROR'}));
  assert.equal(await first,true);await c.advance(60000);
  assert.equal(posts.length,4);assert.equal(rows.size,0);assert.deepEqual(notices,[]);
  assert.equal(env.pendingSends.size,0);assert.equal(env.failedSends.size,0);
});

for(const reason of ['unknown','wrong id','wrong role','expired','unavailable','missing message id'])test('a blocked send cannot be overtaken on '+reason,async()=>{
  const {env,c,send,rows}=chatRecovery(),held=Promise.withResolvers(),posts=[];let probes=0;
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts'){
      probes++;
      if(reason==='unavailable')throw Error('unavailable');
      return {receipts:[{requestId:reason==='wrong id'?'wrong':body.requestIds[0],roleId:reason==='wrong role'?'bob':'alice',
        expired:reason==='expired',accepted:reason!=='unknown',messageId:reason==='missing message id'?undefined:'on-server'}]};
    }
    posts.push(body.text);
    if(posts.length===1)await held.promise;
    return {state:env.state};
  };
  const first=send();await turn();
  await env.submitOutgoing({roleId:'alice',text:'二',requestId:'second'});
  await c.advance(5900);
  assert.deepEqual(posts,['到站了']);assert.equal(rows.size,2);
  assert.equal(probes,reason==='unknown'?3:1);
  held.resolve();await first;await c.advance(0);
  assert.deepEqual(posts,['到站了','二']);assert.equal(rows.size,0);
});

test('a receipt for a completed request cannot release another request or revive its old queue',async()=>{
  const {env,c,send,rows}=chatRecovery(),response=Promise.withResolvers(),probe=Promise.withResolvers(),next=Promise.withResolvers(),posts=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts')return probe.promise;
    posts.push(body);
    if(posts.length===1)await response.promise;
    if(posts.length===2)await next.promise;
    return {state:env.state};
  };
  const first=send();await turn();
  for(const text of ['二','三'])await env.submitOutgoing({roleId:'alice',text,requestId:text});
  await c.advance(250);
  response.resolve();await first;await c.advance(0);
  probe.resolve({receipts:[{requestId:posts[0].requestId,accepted:true,messageId:'old'}]});
  await c.advance(500);
  assert.deepEqual(posts.map(p=>p.text),['到站了','二']);assert.equal(rows.size,2);
  next.resolve();await c.advance(0);
  assert.deepEqual(posts.map(p=>p.text),['到站了','二','三']);assert.equal(rows.size,0);
});

test('a delayed send blocks only later messages to the same friend and keeps the original ID',async()=>{
  const {env,c,send,rows}=chatRecovery(),posts=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts')return {receipts:[]};
    posts.push([c.now(),body.roleId,body.text,body.requestId]);
    if(posts.length===1)throw Object.assign(Error('gateway'),{status:503,retryAfter:15});
    return {state:env.state};
  };
  await send();await c.advance(1000);
  await env.submitOutgoing({roleId:'alice',text:'稍等',requestId:'second'});
  await env.submitOutgoing({roleId:'bob',text:'你好',requestId:'other'});
  await c.advance(13999);
  assert.deepEqual(posts.map(p=>p.slice(0,3)),[[100000,'alice','到站了'],[101000,'bob','你好']]);
  assert.equal(rows.size,2);
  await c.advance(1);
  assert.deepEqual(posts.slice(2).map(p=>p.slice(0,3)),[[115000,'alice','到站了'],[115000,'alice','稍等']]);
  assert.equal(posts[0][3],posts[2][3]);assert.equal(rows.size,0);
});
test('offline recovery lets another conversation drain while one send is in flight',async()=>{
  const {env,c,send,rows,available}=chatRecovery(),posts=[];
  let release;
  const stalled=new Promise(resolve=>{release=resolve;});
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts')return {receipts:[]};
    posts.push(body.text);
    if(body.text==='到站了')await stalled;
    return {state:env.state};
  };
  env.navigator.onLine=false;await env.connection.hint('offline');
  await send();
  await env.submitOutgoing({roleId:'alice',text:'第二句',requestId:'second'});
  await env.submitOutgoing({roleId:'bob',text:'你好',requestId:'other'});
  available(true);await env.connection.probe('retry');await c.advance(0);
  assert.deepEqual(posts,['到站了','你好']);
  await env.submitOutgoing({roleId:'alice',text:'第三句',requestId:'third'});
  await env.submitOutgoing({roleId:'carol',text:'再见',requestId:'last'});
  assert.deepEqual(posts,['到站了','你好','再见']);
  release();await c.advance(0);
  assert.deepEqual(posts,['到站了','你好','再见','第二句','第三句']);assert.equal(rows.size,0);
});
for(const accepted of [false,true])test('stalled receipt lookup waits only for its own friend, accepted='+accepted,async()=>{
  const {env,c,send,rows,available}=chatRecovery(),posts=[];
  let release;
  const stalled=new Promise(resolve=>{release=resolve;});
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts'){
      if(body.roleId==='alice'){
        await stalled;
        return {receipts:[{requestId:body.requestIds[0],accepted}]};
      }
      return {receipts:[]};
    }
    posts.push(body.roleId);
    return {state:env.state};
  };
  env.navigator.onLine=false;await env.connection.hint('offline');
  await send();await env.submitOutgoing({roleId:'bob',text:'你好',requestId:'other'});
  available(true);await env.connection.probe('retry');await c.advance(0);
  assert.deepEqual(posts,['bob']);
  release();await c.advance(0);
  assert.deepEqual(posts,accepted?['bob']:['bob','alice']);assert.equal(rows.size,0);
});
test('account-wide T1 pause applies to other friends until Retry-After expires',async()=>{
  const {env,c,send,rows}=chatRecovery(),posts=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts')return {receipts:[]};
    posts.push(body.roleId);
    if(posts.length===1)throw Object.assign(Error('rate'),{status:429,rateTier:'T1',retryAfter:3});
    return {state:env.state};
  };
  await send();await env.submitOutgoing({roleId:'bob',text:'你好',requestId:'other'});
  await c.advance(2999);assert.deepEqual(posts,['alice']);
  await c.advance(1);assert.deepEqual(posts,['alice','alice','bob']);assert.equal(rows.size,0);
});
test('gateway outages on both chat and receipts do not multiply or stall retries',async()=>{
  const {env,c,send,rows}=chatRecovery(),posted=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/send')posted.push([c.now(),body.requestId]);
    throw Object.assign(Error('gateway'),{status:503});
  };
  await send();await c.advance(120000);
  assert.deepEqual(posted.map(([at])=>at),[100000,101000,103000,108000,123000,153000]);
  assert.equal(new Set(posted.map(([,id])=>id)).size,1);
  assert.equal([...rows.values()][0].phase,'unknown');
});
test('offline time consumes no attempts and a changed session cannot send the old row',async()=>{
  const {env,c,send,rows,available}=chatRecovery();let posts=0;
  env.api=async path=>{if(path==='/api/chat/receipts')return {receipts:[]};posts++;throw Object.assign(Error(),{status:503});};
  await send();env.navigator.onLine=false;await env.connection.hint('offline');await c.advance(90000);
  assert.equal(posts,1);assert.equal([...rows.values()][0].retryCount,1);
  env.authEpoch++;env.sessionScope='b'.repeat(64);available(true);await env.connection.probe();await c.advance(90000);
  assert.equal(posts,1);
});
test('a lost response followed by a positive receipt never posts the same chat again',async()=>{
  const {env,c,available,send,rows,notices}=chatRecovery();
  const posted=[];
  env.api=async(path,body)=>{
    if(path==='/api/chat/receipts')return {receipts:[{requestId:posted[0],accepted:true}]};
    posted.push(body.requestId);
    env.connection.failure(path,new TypeError('Failed to fetch'));
    throw Object.assign(Error('网络连接失败，请检查网络后重试'),{code:'NETWORK_ERROR'});
  };
  assert.equal(await send(),false);await turn();
  const [id]=rows.keys();assert.deepEqual(posted,[id]);assert.deepEqual(notices,[]);
  env.navigator.onLine=false;available(true);await env.connection.probe('retry');await c.advance(0);
  assert.equal(rows.size,0);assert.equal(env.failedSends.size,0);assert.deepEqual(posted,[id]);
});
test('the offline flag blocks chat without fresh evidence and a new offline event invalidates it immediately',async()=>{
  const {env,c,requests,available,send,calls}=chatRecovery();
  env.navigator.onLine=false;await env.connection.hint('offline');await c.advance(120000);
  assert.equal(requests.length,0);
  available(true);await env.connection.probe('retry');await turn();
  await c.advance(29999);assert.equal(env.onlineForChat(),true);
  await c.advance(1);assert.equal(env.onlineForChat(),false);
  env.connection.response('https://other.invalid/api/status',200);assert.equal(env.onlineForChat(),false);
  env.connection.response('/api/sync',200);assert.equal(env.onlineForChat(),true);
  const epoch=env.connection.offlineEpoch;
  await env.connection.hint('offline');env.connection.response('/api/sync',200,epoch);
  assert.equal(env.onlineForChat(),false);assert.equal(await send(),false);assert.equal(calls.length,0);
});
test('five consecutive wake failures retry after 1.5s and recover the same cached session without a boot',async()=>{
  const f=recovery({wake:true});await f.disconnect();assert.equal(f.requests.length,1);assert.equal(f.env.connection.getState().retryAt-f.c.now(),1500);
  f.available(true);await f.c.advance(1500);assert.equal(f.env.sessionWritable(),true);assert.equal(f.env.connection.getState().retryAt,null);assert.equal(f.env.authEpoch,7);assert.equal(f.env.reconnectStep,0);
});
test('a visible wake that fails while the OS still reports offline recovers without another OS event',async()=>{
  const f=recovery(),{env,c,requests}=f;
  env.navigator.onLine=false;await env.connection.hint('offline');
  await env.wakeStateSync('visible');await c.advance(0);
  assert.equal(env.localMode,'offline');assert.equal(requests.length,1);
  f.available(true);await c.advance(1500);
  assert.equal(env.localMode,'online');assert.equal(requests.length,2);
  assert.equal(env.connection.getState().retryAt,null);
  await c.advance(60000);assert.equal(requests.length,2);
});
test('a short hide and return after a failed wake cannot leave the recovery timer paused',async()=>{
  const f=recovery(),{env,c,requests}=f;
  env.navigator.onLine=false;await env.connection.hint('offline');
  env.navigator.onLine=true;await env.wakeStateSync('visible');await c.advance(0);
  env.document.hidden=true;env.scheduleConnectionRecovery();
  await c.advance(250);f.available(true);env.document.hidden=false;
  await env.wakeStateSync('visible');await c.advance(1600);
  assert.equal(env.localMode,'online');assert.equal(requests.length,2);
  assert.equal(env.connection.getState().retryAt,null);
});
test('a quick second foreground resumes a paused suspect session exactly once before the periodic sync',async()=>{
  const f=recoveryWithFeed(),{env,c,syncs}=f;
  const api=env.P().api;
  // Count actual reads. The connection observer can join an in-flight sync.
  const client=env.P();
  env.P=()=>client;
  client.api=async path=>{
    const data=await api(path);
    env.connection.response(path,200);
    return data;
  };
  await env.wakeStateSync('visible');await c.advance(100);
  assert.equal(syncs.length,1);
  env.connection.failure('/api/sync',new TypeError('Failed to fetch'));await turn();
  assert.equal(env.localMode,'suspect');assert.equal(env.sessionWritable(),true);
  assert.ok(env.connection.getState().retryAt>c.now());
  await c.advance(820);
  env.document.hidden=true;env.scheduleConnectionRecovery();
  assert.equal(env.connection.getState().retryAt,null);
  await c.advance(290);f.available(true);env.document.hidden=false;
  const visible=env.wakeStateSync('visible'),focus=env.wakeStateSync('focus');
  await Promise.all([visible,focus]);
  assert.equal(syncs.length,2);assert.equal(env.localMode,'online');
  await c.advance(3000);
  assert.equal(syncs.length,2);assert.equal(f.requests.length,1);
  env.connection.stop();
});
test('a failed cached launch can recover from a stale offline flag without waiting for an online event',async()=>{
  const f=recovery(),{env,c}=f;
  env.navigator.onLine=false;await env.connection.hint('offline');
  env.showBootError({code:'NETWORK_ERROR'});assert.equal(env.sessionWritable(),false);
  f.available(true);await c.advance(5500);assert.equal(env.sessionWritable(),true);
  assert.equal(env.bootProblem,'');
});
test('backgrounding, network changes and a quick wake keep the original server cooldown',async()=>{
  const f=recovery(),{env,c,requests}=f;
  f.available(true);
  env.showBootError({status:429,retryAfter:7});
  env.document.hidden=true;env.scheduleConnectionRecovery();
  await c.advance(250);
  env.document.hidden=false;await env.wakeStateSync('visible');
  await c.advance(100);await env.wakeStateSync('online');
  await c.advance(6649);assert.equal(requests.length,0);
  await c.advance(1);assert.equal(requests.length,1);
  assert.equal(env.sessionWritable(),true);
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
test('网页更新完成先保存草稿，未保存的图片或切换页面时不自动刷新',async()=>{
  let saved=false,reloads=0;
  const panel={isConnected:true},env={route:{name:'about'},state:{messages:[]},authEpoch:1,
    document:{hidden:false},sessionWritable:()=>true,isLocalMode:()=>false,modalOpen:false,childDialog:null,
    recordingSession:null,dictationBusy:false,composeComposing:false,processingImage:null,
    pendingSends:new Map(),failedSends:new Map(),optimisticEdits:new Map(),drafts:new Map([['role',{text:'晚安'}]]),
    saveBrowserPosition(){assert.ok(saved);},window:{location:{reload(){reloads++;}},PipiPageState:{flush:async()=>saved,uiSaved:()=>saved}}};
  vm.createContext(env);vm.runInContext(appFunction('reloadAfterUpdate','app'),env);
  await env.reloadAfterUpdate(panel);assert.equal(reloads,0);
  saved=true;
  env.drafts.set('other',{image:'draft.png'});await env.reloadAfterUpdate(panel);assert.equal(reloads,0);
  env.drafts.delete('other');
  const pending=env.reloadAfterUpdate(panel);env.route={name:'chat'};await pending;assert.equal(reloads,0);
  env.route={name:'about'};await env.reloadAfterUpdate(panel);assert.equal(reloads,1);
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

test('wake grace retry suppresses a single transient wake error and recovers after 500ms without dropping offline',async()=>{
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
  await f.c.advance(499);assert.equal(syncCalls.length,1);await f.c.advance(1);
  await pending;
  assert.equal(syncCalls.length,2);
  assert.equal(syncCalls[1].fresh,true);
  assert.equal(syncCalls[1].suppressFailure,undefined);
  assert.equal(f.env.localMode,'online');
  f.env.connection.stop();
});

test('online event supersedes a stuck wake after 2000ms while simultaneous wake signals still coalesce',async()=>{
  const f=recovery({wake:true});let aborted=0;const releases=[];
  f.env.wakingStartedAt=0;
  f.env.window.PipiNetwork={abortSync(){aborted++;}};
  f.env.window.PipiEngine.syncState=()=>new Promise(resolve=>{releases.push(resolve);});
  const first=f.env.wakeStateSync('visible');
  await turn();
  assert.equal(releases.length,1);
  // Simultaneous online signal (<2000ms) shares the existing wake promise.
  const same=f.env.wakeStateSync('online');
  assert.equal(same,first);assert.equal(aborted,0);assert.equal(releases.length,1);
  // A new signal after the two-second coalescing window may supersede a stuck read.
  await f.c.advance(1999);assert.equal(f.env.wakeStateSync('focus'),first);await f.c.advance(1);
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
