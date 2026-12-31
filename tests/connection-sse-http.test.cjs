// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),vm=require('node:vm'),{spawnSync}=require('node:child_process');
async function run(){
  const source=fs.readFileSync(require.resolve('../public/engine-ui.js'),'utf8'),start=source.indexOf('  let feedWanted='),end=source.indexOf('  function activity(',start);assert.ok(start>0&&end>start);
  const results=[];
  async function until(check){const cap=Date.now()+2000;while(!check()){assert.ok(Date.now()<cap,'local EventSource condition timed out');await new Promise(resolve=>setTimeout(resolve,5));}}
  for(const status of [401,429,502]){
    let requests=0;const server=http.createServer((req,res)=>{assert.equal(req.url,'/api/events?role=ui');requests++;if(requests===1){res.writeHead(status,{'Content-Type':'text/plain'});res.end('synthetic non-200');return;}res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('event: typing\ndata: {"roleId":"synthetic-friend","typing":true}\n\n');});
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port,timers=new Map(),peers=[];let timer=0;
    class LocalEvents extends EventSource{constructor(path){super(origin+path);peers.push(this);}}
    const ui={typing:new Set(),started:false,syncFailed:false,memCache:new Map(),memLoading:new Map(),memExpanded:new Set(),memRecallResults:new Map(),lifeMemoryViews:new Map(),lifeStickerEditing:new Set(),importWrites:new Map(),activity:new Map()},state={revision:1};
    const P={getState:()=>state,api:async()=>({unchanged:true}),isReadOnly:()=>false,updateTyping(){},receiveState(){throw Error('no state replacement expected');}};
    const context=vm.createContext({ui,document:{hidden:false,querySelector:()=>null},window:{EventSource:LocalEvents},EventSource:LocalEvents,P:()=>P,state:()=>state,Date,console,task:work=>work(),load:async()=>({timezone:'UTC'}),removeSessionKey(){},scheduleDraftKey:'',voiceDraftKey:'',outreachDraftKey:'',defaultTimezone:'UTC',setTimeout:(fn,delay)=>{const id=++timer;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)});
    vm.runInContext(source.slice(start,end)+';globalThis.feed={start,stop,connectionHealthy,ready:()=>ui.events?.readyState??null};',context);
    try{
      context.feed.start();await until(()=>timers.size===1);assert.equal(context.feed.ready(),2);assert.equal(requests,1);const [id,queued]=timers.entries().next().value;assert.ok(queued.delay>=750&&queued.delay<=1250);timers.delete(id);queued.fn();
      await until(()=>context.feed.connectionHealthy()&&ui.typing.has('synthetic-friend'));assert.equal(context.feed.ready(),1);assert.equal(requests,2);context.feed.stop();assert.equal(context.feed.ready(),null);assert.equal(timers.size,0);queued.fn();assert.equal(peers.length,2);
      results.push({status,closed:2,reopened:1,requests,delayMs:queued.delay,typingReceived:true,stoppedReadyState:context.feed.ready()});
    }finally{context.feed.stop();for(const peer of peers)peer.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
  }
  return results;
}
async function heldOpen(){
  const source=fs.readFileSync(require.resolve('../public/engine-ui.js'),'utf8'),start=source.indexOf('  let feedWanted='),end=source.indexOf('  function activity(',start),peers=[],responses=[],timers=new Map();let clock=10000,requests=0,closed=0;
  const server=http.createServer((req,res)=>{assert.equal(req.url,'/api/events?role=ui');requests++;responses.push(res);req.on('close',()=>closed++);res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('event: heartbeat\ndata: {}\n\n');if(requests>1)res.write('event: typing\ndata: {"roleId":"synthetic-friend","typing":true}\n\n');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  class LocalEvents extends EventSource{constructor(path){super(origin+path);peers.push(this);}}
  class Clock extends Date{static now(){return clock;}}
  const ui={typing:new Set(),started:false,syncFailed:false,memCache:new Map(),memLoading:new Map(),memExpanded:new Set(),memRecallResults:new Map(),lifeMemoryViews:new Map(),lifeStickerEditing:new Set(),importWrites:new Map(),activity:new Map()},state={revision:1};
  const P={getState:()=>state,api:async()=>({unchanged:true}),isReadOnly:()=>false,updateTyping(){},receiveState(){throw Error('no state replacement expected');}};
  const context=vm.createContext({ui,document:{hidden:false,querySelector:()=>null},window:{EventSource:LocalEvents},EventSource:LocalEvents,P:()=>P,state:()=>state,Date:Clock,console,task:work=>work(),load:async()=>({timezone:'UTC'}),removeSessionKey(){},scheduleDraftKey:'',voiceDraftKey:'',outreachDraftKey:'',defaultTimezone:'UTC',setTimeout:(fn,delay)=>{const id=timers.size+1;timers.set(id,{fn,delay});return id;},clearTimeout:id=>timers.delete(id)});
  vm.runInContext(source.slice(start,end)+';globalThis.feed={start,stop,connectionHealthy,recover:typeof recoverStaleFeed==="function"?recoverStaleFeed:null,ready:()=>ui.events?.readyState??null};',context);
  async function until(check){const cap=Date.now()+2000;while(!check()){assert.ok(Date.now()<cap,'held-open EventSource condition timed out');await new Promise(resolve=>setTimeout(resolve,5));}}
  try{
    context.feed.start();await until(()=>context.feed.connectionHealthy());assert.equal(requests,1);assert.equal(peers[0].readyState,1);assert.equal(ui.connected,true);assert.equal(ui.syncFailed,false);
    assert.equal(typeof context.feed.recover,'function','silent OPEN streams need an active foreground recovery entry');clock+=25000;assert.equal(context.feed.recover(),false);clock++;assert.equal(peers[0].readyState,1);assert.equal(ui.connected,true);assert.equal(ui.syncFailed,false);assert.equal(context.feed.connectionHealthy(),false);
    assert.equal(context.feed.recover(),true);assert.equal(context.feed.recover(),false);await until(()=>ui.typing.has('synthetic-friend')&&context.feed.connectionHealthy()&&closed===1);assert.equal(requests,2);assert.equal(peers[0].readyState,2);
    peers[0].dispatchEvent(new MessageEvent('typing',{data:'{"roleId":"stale-friend","typing":true}'}));assert.equal(ui.typing.has('stale-friend'),false);
    responses[1].write('event: typing\ndata: {"roleId":"synthetic-friend","typing":false}\n\n');await until(()=>!ui.typing.has('synthetic-friend'));assert.equal(context.feed.recover(),false);assert.equal(requests,2);assert.equal(timers.size,0);
    context.feed.stop();assert.equal(context.feed.recover(),false);assert.equal(context.feed.ready(),null);
    return {requests,oldStreamWasOpen:true,thresholdMs:25000,advancedClockMs:25001,oldSocketClosed:true,newTypingStartAndStop:true,lateOldFrameIgnored:true,periodicTimers:timers.size,stoppedReadyState:context.feed.ready()};
  }finally{context.feed.stop();for(const peer of peers)peer.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
if(process.env.PIPI_LOCAL_EVENTSOURCE_PROBE){const probe=process.env.PIPI_LOCAL_EVENTSOURCE_PROBE==='held'?heldOpen:run;probe().then(results=>{process.stdout.write(JSON.stringify(results));process.exit(0);},error=>{console.error(error);process.exit(1);});}
else {
test('native Node EventSource actually enters CLOSED on local 401/429/502; production callbacks reconstruct and receive typing',()=>{
  const child=spawnSync(process.execPath,['--experimental-eventsource',__filename],{env:{...process.env,PIPI_LOCAL_EVENTSOURCE_PROBE:'1'},encoding:'utf8',timeout:10000,windowsHide:true});
  assert.equal(child.status,0,child.stderr||String(child.error));const rows=JSON.parse(child.stdout);assert.deepEqual(rows.map(row=>row.status),[401,429,502]);assert.ok(rows.every(row=>row.typingReceived&&row.requests===2&&row.stoppedReadyState===null));
});
test('native Node EventSource recovers a real silent hold-open HTTP stream once and receives fresh typing frames',()=>{
  const child=spawnSync(process.execPath,['--experimental-eventsource',__filename],{env:{...process.env,PIPI_LOCAL_EVENTSOURCE_PROBE:'held'},encoding:'utf8',timeout:10000,windowsHide:true});
  assert.equal(child.status,0,child.stderr||String(child.error));const result=JSON.parse(child.stdout);assert.equal(result.requests,2);assert.equal(result.oldSocketClosed,true);assert.equal(result.newTypingStartAndStop,true);assert.equal(result.lateOldFrameIgnored,true);assert.equal(result.periodicTimers,0);assert.equal(result.stoppedReadyState,null);
});
}
