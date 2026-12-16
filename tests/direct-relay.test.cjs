// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const DirectRelay=require('../lib/direct-relay.cjs');
const {createApp}=require('../server.cjs');

test('DirectRelay transport: success, no duplicate on interruption, 413/401 mapping, abort cancel, and 1.5MB bypass',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const sseEvents=[];
  let published;
  let serverFallbackCalls=0;
  let activeSse=true;
  const relay=DirectRelay.create({
    localMode:false,
    hasActiveSse:hash=>activeSse&&hash==='sess-1',
    publishToSession:(hash,event,data)=>{
      if(!activeSse||hash!=='sess-1')return false;
      sseEvents.push({event,data});
      if(event==='direct-request')published.resolve();
      return true;
    },
    ackTimeoutMs:80,
    aliveTimeoutMs:100,
    destinationImpl:async(base,p)=>({url:new URL(base.replace(/\/+$/,'')+p)}),
    requestImpl:async(c,p,{body})=>{
      serverFallbackCalls++;
      return {choices:[{message:{role:'assistant',content:'from-server:'+body.messages[0].content}}]};
    },
  });

  relay.register('sess-1',{deviceId:'dev_android_1',client:'android',enabled:true});
  assert.equal(relay.isAvailable('sess-1'),true);
  const transport=relay.createTransport('sess-1');
  const cfg={baseUrl:'https://relay.example/v1',key:'sk-secret-1',model:'gpt-4o-mini',timeoutSeconds:30};

  t.after(()=>relay.close());
  async function submit(content,signal){
    published=Promise.withResolvers();
    const response=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content}]},signal});
    // Wait for the actual handoff, even when destination validation runs slowly.
    await Promise.race([published.promise,response]);
    return {response};
  }

  // 1. Happy path via phone
  const {response:p1}=await submit('hi');
  assert.equal(sseEvents.length,1);
  assert.equal(sseEvents[0].event,'direct-request');
  const req1=sseEvents[0].data;
  assert.equal(req1.url,'https://relay.example/v1/chat/completions');
  assert.equal(req1.headers.Authorization,'Bearer sk-secret-1');
  assert.equal(relay.handleAlive('sess-1',req1.id),true);
  assert.equal(relay.handleResult('sess-1',{
    id:req1.id,status:200,
    text:JSON.stringify({choices:[{message:{role:'assistant',content:'from-phone'}}]}),
    durationMs:42
  }),true);
  const res1=await p1;
  assert.equal(res1.choices[0].message.content,'from-phone');
  assert.equal(serverFallbackCalls,0);

  // 2. The phone may already have paid for this call, even if the ack was lost.
  const unknown={code:'DIRECT_RESULT_UNKNOWN'};
  const {response:p2}=await submit('ack-miss');
  const ackLost=assert.rejects(p2,unknown);
  t.mock.timers.tick(80);
  await ackLost;
  assert.equal(serverFallbackCalls,0);
  assert.equal(relay.handleResult('sess-1',{id:sseEvents[1].data.id,status:200,text:'{}'}),false);

  // 3. Alive extends the deadline, but a missing result must not trigger resubmission.
  const {response:p3}=await submit('alive-drop');
  t.mock.timers.tick(79);
  assert.equal(relay.handleAlive('sess-1',sseEvents[2].data.id),true);
  t.mock.timers.tick(99);
  assert.equal(relay.handleAlive('sess-1',sseEvents[2].data.id),true,'still active 1ms before the heartbeat deadline');
  assert.equal(serverFallbackCalls,0,'still waiting during alive window');
  const heartbeatLost=assert.rejects(p3,unknown);
  t.mock.timers.tick(100);
  await heartbeatLost;
  assert.equal(relay.handleAlive('sess-1',sseEvents[2].data.id),false);
  assert.equal(serverFallbackCalls,0);

  // 4. Handoff and network errors cannot prove the upstream did not receive it.
  const {response:p4}=await submit('bg');
  assert.equal(relay.handleResult('sess-1',{id:sseEvents[3].data.id,handoff:true}),true);
  await assert.rejects(p4,unknown);
  assert.equal(serverFallbackCalls,0);

  // 5. A browser may fail the CORS response after a submitted request.
  const {response:p5}=await submit('cors');
  assert.equal(relay.handleResult('sess-1',{id:sseEvents[4].data.id,networkError:'cors'}),true);
  await assert.rejects(p5,unknown);
  assert.equal(serverFallbackCalls,0);

  // 6. Non-2xx error maps identically to PROVIDER_ERROR / 413
  const {response:p6}=await submit('err');
  relay.handleResult('sess-1',{id:sseEvents[5].data.id,status:401,text:JSON.stringify({error:{message:'invalid api key'}})});
  await assert.rejects(p6,err=>err.code==='PROVIDER_ERROR'&&err.upstreamStatus===401&&/令牌无效/.test(err.message));

  const {response:p7}=await submit('big');
  relay.handleResult('sess-1',{id:sseEvents[6].data.id,status:413,text:'too large'});
  await assert.rejects(p7,err=>err.code==='PROVIDER_REQUEST_TOO_LARGE'&&err.upstreamStatus===413);

  // 6b. 3xx redirect maps to PROVIDER_REDIRECT
  const {response:p7b}=await submit('redir');
  relay.handleResult('sess-1',{id:sseEvents[7].data.id,status:302,text:''});
  await assert.rejects(p7b,err=>err.code==='PROVIDER_REDIRECT'&&err.upstreamStatus===302);

  // 7. Signal abort emits direct-cancel and rejects with AbortError
  const ac=new AbortController();
  const {response:p8}=await submit('cancel',ac.signal);
  const cancelId=sseEvents[8].data.id;
  ac.abort();
  await assert.rejects(p8,err=>err.name==='AbortError');
  assert.equal(sseEvents.at(-1).event,'direct-cancel');
  assert.equal(sseEvents.at(-1).data.id,cancelId);

  // 8. Oversized request (> 1.5 MB) bypasses phone directly to server
  const huge='x'.repeat(1600*1024);
  const beforeEvents=sseEvents.length;
  const res9=await transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:huge}]}});
  assert.equal(sseEvents.length,beforeEvents);
  assert.ok(res9.choices[0].message.content.startsWith('from-server:'));

});

test('a real phone acknowledgement timeout rejects once without a server retry',async t=>{
  let sends=0;
  const relay=DirectRelay.create({
    ackTimeoutMs:40,hasActiveSse:()=>true,
    destinationImpl:async()=>({url:new URL('https://mock.invalid/chat')}),
    publishToSession(){sends++;return true;},
    requestImpl:async()=>assert.fail('must not resend a submitted request')
  });
  t.after(()=>relay.close());
  relay.register('session',{deviceId:'device-1',client:'android',enabled:true});
  // The production timers are unref'd. Keep one independent, generous watchdog.
  const failure=Promise.withResolvers();
  const watchdog=setTimeout(()=>failure.reject(new Error('phone timeout never fired')),10000);
  t.after(()=>clearTimeout(watchdog));
  const pending=relay.createTransport('session')({},'/chat/completions',{body:{}});
  await assert.rejects(Promise.race([pending,failure.promise]),{code:'DIRECT_RESULT_UNKNOWN'});
  assert.equal(sends,1);
});

test('Server direct-relay routes, dynamic CSP connect-src, and localMode blocking work end-to-end',async t=>{
  // Keep public model metadata lookups offline too. Only the two test
  // servers below may receive an actual request.
  const localFetch=globalThis.fetch;
  const allowedOrigins=new Set();
  t.mock.method(globalThis,'fetch',async (input,options)=>{
    if(!allowedOrigins.has(new URL(input.url||input).origin))throw new Error('offline relay test');
    return localFetch(input,options);
  });
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-direct-018-'));
  const prevAllowPrivate=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const relayCalls=[];
  const relayServer=http.createServer((req,res)=>{
    const chunks=[];
    req.on('data',c=>chunks.push(c));
    req.on('end',()=>{
      relayCalls.push({method:req.method,url:req.url,auth:req.headers.authorization,body:Buffer.concat(chunks).toString('utf8')});
      res.writeHead(200,{'Content-Type':'application/json'});
      if(req.url.endsWith('/chat/completions')){
        res.end(JSON.stringify({
          choices:[{message:{role:'assistant',content:'直连回复收到啦！'},finish_reason:'stop'}],
          usage:{prompt_tokens:10,completion_tokens:8,total_tokens:18}
        }));
      }else{
        res.end(JSON.stringify({data:[{id:'gpt-4o'}]}));
      }
    });
  });
  await new Promise(resolve=>relayServer.listen(0,'127.0.0.1',resolve));
  const relayPort=relayServer.address().port;
  const relayBase=`http://127.0.0.1:${relayPort}/v1`;

  const app=createApp({dataDir:dir,mediaTimers:false});
  const addr=await app.listen(0,'127.0.0.1');
  const base=`http://127.0.0.1:${addr.port}`;
  allowedOrigins.add(base);
  allowedOrigins.add(new URL(relayBase).origin);
  t.after(async()=>{
    if(prevAllowPrivate===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;
    else process.env.ALLOW_PRIVATE_PROVIDERS=prevAllowPrivate;
    await app.close();
    await new Promise(resolve=>relayServer.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  });

  const setup=await fetch(base+'/api/setup',{
    method:'POST',
    headers:{'Content-Type':'application/json','Origin':base},
    body:JSON.stringify({displayName:'直连用户',password:'password1234'})
  });
  const cookie=setup.headers.get('set-cookie').split(';')[0];
  const {csrfToken}=await setup.json();
  const headers={'Content-Type':'application/json','Origin':base,'Cookie':cookie,'X-CSRF-Token':csrfToken};

  // Only an explicitly opted-in client probes the target.
  const noModel=await fetch(base+'/api/direct/target?enabled=1',{headers:{Cookie:cookie}});
  assert.equal(noModel.status,422);

  // Configure custom chat model via /api/engine/models
  const cfgBefore=await (await fetch(base+'/api/engine/config',{headers:{Cookie:cookie}})).json();
  const nextAi={
    sources:[...cfgBefore.ai.sources,{id:'custom-relay',name:'测试中转站',baseUrl:relayBase,key:'sk-test-direct'}],
    models:[...cfgBefore.ai.models,{id:'m-direct-1',sourceId:'custom-relay',kind:'chat',model:'gpt-4o',enabled:true,capabilities:['text']}],
    assign:{...cfgBefore.ai.assign,chat:'m-direct-1',chatSelections:['m-direct-1'],chatFallbacks:[]}
  };
  const saveModel=await fetch(base+'/api/engine/models',{
    method:'POST',
    headers,
    body:JSON.stringify({ai:nextAi})
  });
  assert.equal(saveModel.status,200);
  // Set waiting mode to fast timer and disable background schedule generation so only the chat turn calls /chat/completions
  for(const id of ['waiting','schedule']){
    const saveMod=await fetch(base+'/api/engine/modules',{
      method:'POST',
      headers,
      body:JSON.stringify({id,values:{enabled:false}})
    });
    assert.equal(saveMod.status,200);
  }

  // Dynamic CSP connect-src: unauthenticated gets strictly 'self'; authenticated includes configured chat relay origin
  const unauthStatus=await fetch(base+'/api/status');
  const unauthCsp=unauthStatus.headers.get('content-security-policy');
  assert.ok(unauthCsp.includes("connect-src 'self';"),unauthCsp);
  assert.ok(!unauthCsp.includes(`http://127.0.0.1:${relayPort}`),unauthCsp);
  const statusRes=await fetch(base+'/api/status',{headers:{Cookie:cookie}});
  const csp=statusRes.headers.get('content-security-policy');
  assert.ok(csp.includes(`connect-src 'self'`),csp);
  assert.ok(csp.includes(`http://127.0.0.1:${relayPort}`),csp);

  // Legacy automatic probes do not return a key.
  const defaultTarget=await fetch(base+'/api/direct/target',{headers:{Cookie:cookie}});
  assert.deepEqual(await defaultTarget.json(),{eligible:false,reason:'server-default'});
  const targetRes=await fetch(base+'/api/direct/target?enabled=1',{headers:{Cookie:cookie}});
  assert.equal(targetRes.status,200);
  const target=await targetRes.json();
  assert.equal(target.eligible,true);
  assert.equal(target.url,`http://127.0.0.1:${relayPort}/v1/models`);
  assert.equal(target.headers.Authorization,'Bearer sk-test-direct');

  // /api/direct/hello registers device, /api/direct/alive & /api/direct/result accept beacon without CSRF
  const helloRes=await fetch(base+'/api/direct/hello',{
    method:'POST',
    headers,
    body:JSON.stringify({deviceId:'dev_ios_1',client:'ios',enabled:true})
  });
  assert.equal(helloRes.status,200);
  const aliveRes=await fetch(base+'/api/direct/alive',{
    method:'POST',
    headers:{'Content-Type':'text/plain','Origin':base,'Cookie':cookie},
    body:JSON.stringify({id:'unknown-id'})
  });
  assert.equal(aliveRes.status,204);
  const resultRes=await fetch(base+'/api/direct/result',{
    method:'POST',
    headers:{'Content-Type':'application/json','Origin':base,'Cookie':cookie},
    body:JSON.stringify({id:'unknown-id',handoff:true})
  });
  assert.equal(resultRes.status,204);

  // Live end-to-end chat turn: SSE receives direct-request, fake phone relays to fake relayServer & posts result back
  const roleRes=await fetch(base+'/api/action',{
    method:'POST',
    headers,
    body:JSON.stringify({type:'role.save',payload:{name:'阿星',prompt:'开朗朋友'.repeat(3600)}})
  });
  assert.equal(roleRes.status,200);
  const roleId=(await roleRes.json()).state.roles.find(r=>r.name==='阿星').id;

  const sseAbort=new AbortController();
  // A background notification stream shares the session and may connect before the UI.
  const notifications=await fetch(base+'/api/events?role=notify',{headers:{Cookie:cookie},signal:sseAbort.signal});
  assert.equal(notifications.status,200);
  const notificationLog=[];
  const notificationPump=(async()=>{try{for await(const bytes of notifications.body)notificationLog.push(Buffer.from(bytes));}catch(error){if(!sseAbort.signal.aborted)throw error;}})();
  let phoneHandled=false,requestBytes=0;
  const sseStream=await fetch(base+'/api/events?heartbeat=30&role=ui',{headers:{Cookie:cookie},signal:sseAbort.signal});
  assert.equal(sseStream.status,200);
  const reader=sseStream.body.getReader();
  const decoder=new TextDecoder();
  let sseBuf='',currentEvent='';
  const pump=(async()=>{
    try{
      while(true){
        const {done,value}=await reader.read();
        if(done)break;
        sseBuf+=decoder.decode(value,{stream:true});
        let idx;
        while((idx=sseBuf.indexOf('\n'))>=0){
          const line=sseBuf.slice(0,idx).replace(/\r$/,'');
          sseBuf=sseBuf.slice(idx+1);
          if(line.startsWith('event:'))currentEvent=line.slice(6).trim();
          else if(line.startsWith('data:')&&currentEvent==='direct-request'){
            requestBytes=Buffer.byteLength(line);
            const payload=JSON.parse(line.slice(5).trim());
            await fetch(base+'/api/direct/alive',{
              method:'POST',
              headers:{'Content-Type':'application/json','Origin':base,'Cookie':cookie},
              body:JSON.stringify({id:payload.id})
            });
            const upstream=await fetch(payload.url,{
              method:'POST',
              headers:payload.headers,
              body:JSON.stringify(payload.body)
            });
            const text=await upstream.text();
            await fetch(base+'/api/direct/result',{
              method:'POST',
              headers:{'Content-Type':'application/json','Origin':base,'Cookie':cookie},
              body:JSON.stringify({id:payload.id,status:upstream.status,text,durationMs:15})
            });
            phoneHandled=true;
          }else if(!line){currentEvent='';}
        }
      }
    }catch{}
  })();

  const chatRes=await fetch(base+'/api/chat',{
    method:'POST',
    headers,
    body:JSON.stringify({roleId,text:'测试手机直连'.repeat(2300),requestId:'req-direct-001'})
  });
  assert.equal(chatRes.status,200);

  // Wait up to 4 seconds for assistant reply to land in state
  let assistantMsg=null;
  const deadline=Date.now()+4000;
  while(Date.now()<deadline){
    const st=await (await fetch(base+'/api/state',{headers:{Cookie:cookie}})).json();
    assistantMsg=st.messages.find(m=>m.roleId===roleId&&m.sender==='assistant'&&m.content.includes('直连回复收到啦'));
    if(assistantMsg)break;
    await new Promise(r=>setTimeout(r,80));
  }
  sseAbort.abort();
  await Promise.all([pump,notificationPump]);
  assert.match(Buffer.concat(notificationLog).toString(),/event: revision/);
  assert.doesNotMatch(Buffer.concat(notificationLog).toString(),/event: direct-(request|cancel)/);
  assert.ok(requestBytes>64*1024,'a valid relay event exceeded the notification buffer limit: '+requestBytes);
  assert.equal(phoneHandled,true,'fake phone should have executed direct-request');
  assert.ok(assistantMsg,'assistant reply from direct phone relay should be persisted in server state');
  assert.equal(relayCalls.filter(c=>c.url.endsWith('/chat/completions')).length,1);
});

test('public/direct-relay.js is active only on Android server mode and iOS standalone PWA, and inert on normal browsers',()=>{
  const source=fs.readFileSync(path.join(__dirname,'..','public','direct-relay.js'),'utf8');
  function loadClient(env){
    const sandbox={
      window:{
        addEventListener(){},
        ...env.window,
      },
      document:{
        hidden:false,
        addEventListener(){},
        querySelector:()=>null,
      },
      navigator:{
        userAgent:'Mozilla/5.0',
        standalone:false,
        ...env.navigator,
      },
      localStorage:{getItem:()=>null,setItem(){}},
      Blob,URL,setTimeout,clearTimeout,setInterval,clearInterval,
    };
    vm.runInNewContext(source,sandbox);
    return sandbox.window.PipiDirectRelay;
  }

  // Normal desktop/mobile browser -> inert (null)
  assert.equal(loadClient({}).clientKind(),null);
  assert.equal(loadClient({navigator:{userAgent:'Mozilla/5.0 (iPhone)',standalone:false}}).clientKind(),null);

  // iOS standalone PWA -> 'ios'
  assert.equal(loadClient({navigator:{userAgent:'Mozilla/5.0 (iPhone)',standalone:true}}).clientKind(),'ios');

  // Android App server mode -> 'android'
  assert.equal(loadClient({window:{__pipiAndroidDirectRelay:true,__pipiLocalMode:false}}).clientKind(),'android');

  // Android App local offline mode -> inert (null)
  assert.equal(loadClient({window:{__pipiAndroidDirectRelay:true,__pipiLocalMode:true}}).clientKind(),null);
});

const turn=()=>new Promise(resolve=>setImmediate(resolve));
function clientFixture(kind,{local=false,storage=new Map(),scope='test-login'}={}){
  const events={},apiCalls=[],phoneCalls=[],beacons=[],results=[];
  const deviceId='dev_fixture';
  const window={
    __pipiAndroidDirectRelay:kind==='android',__pipiLocalMode:local,
    addEventListener:(event,fn)=>events[event]=fn,
    PipiChatReadiness:require('../public/chat-readiness.js'),PipiLocalCache:{scope},PipiChatNotice:{deviceId:()=>deviceId},
    Pipi:{
      api:async (url,data)=>{
        apiCalls.push({url,data});
        if(url==='/api/direct/target?enabled=1')return {eligible:true,url:'https://mock.invalid/models'};
        return {ok:true};
      },
      getState:()=>({settings:{ai:{assign:{chat:'model'},models:[{id:'model',model:'fake',kind:'chat',capabilities:['text'],sourceId:'source'}],sources:[{id:'source',baseUrl:'https://mock.invalid',keySet:true}]}}}),
    },
    prompt:(_,payload)=>{phoneCalls.push(JSON.parse(payload).action);return '{"ok":true}';},
  };
  const context={
    document:{hidden:false,querySelector:()=>({content:'test-token'}),addEventListener:(event,fn)=>events[event]=fn,removeEventListener(){}},
    navigator:{standalone:kind==='ios',userAgent:'test',sendBeacon:(url,blob)=>{beacons.push([url,blob]);return true;}},
    localStorage:{setItem:(key,value)=>storage.set(key,value),getItem:key=>storage.get(key),removeItem:key=>storage.delete(key)},
    fetch:async (url,opts)=>{
      if(url==='/api/direct/result'){results.push(JSON.parse(opts.body));return {};}
      if(opts.method==='GET'){phoneCalls.push('probe');return {ok:true};}
      phoneCalls.push('start');
      return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('cancelled'))));
    },
    Blob,URL,setTimeout,clearTimeout,setInterval,clearInterval,AbortController,window,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/direct-relay.js'),'utf8'),context);
  return {relay:window.PipiDirectRelay,deviceId,events,apiCalls,phoneCalls,beacons,results,context,storage};
}

for(const kind of ['android','ios']){
  test(kind+' starts server-first, opts in per login, never launches a stale request after opt-out',async()=>{
    const f=clientFixture(kind),client=f.relay;
    const req={deviceId:f.deviceId,id:'request',url:'https://mock.invalid/chat',body:{}};
    client.onSseOpen();f.events['pipi:state-change']();f.events.visibilitychange();
    await turn();
    assert.equal(client.isEnabled(),false);
    assert.deepEqual(f.apiCalls,[]);assert.deepEqual(f.phoneCalls,[]);
    await client.setEnabled(true);await turn();
    assert.equal(client.isEnabled(),true);
    assert.ok(f.apiCalls.some(c=>c.url==='/api/direct/hello'&&c.data.enabled===true));
    assert.equal(clientFixture(kind,{storage:f.storage}).relay.isEnabled(),true);
    assert.equal(clientFixture(kind,{storage:f.storage,scope:'different-login'}).relay.isEnabled(),false);
    client.onRequest(req);client.onRequest(req);
    assert.equal(f.phoneCalls.filter(c=>c==='start').length,1);
    f.context.document.hidden=true;f.events.visibilitychange();await turn();
    assert.equal(f.beacons.filter(([url])=>url==='/api/direct/result').length,0);
    assert.equal(f.phoneCalls.includes('cancel'),false);
    f.events.pagehide({persisted:true});await turn();
    assert.equal(f.beacons.filter(([url])=>url==='/api/direct/result').length,0);
    f.events.pagehide({persisted:false});await turn();
    const handoffs=f.beacons.filter(([url])=>url==='/api/direct/result');
    assert.equal(handoffs.length,1);
    assert.deepEqual(JSON.parse(await handoffs[0][1].text()),{id:'request',handoff:true});
    await client.setEnabled(false);
    assert.equal(f.apiCalls.at(-1).data.enabled,false);
    const count=f.apiCalls.length;
    f.context.document.hidden=false;
    f.events.visibilitychange();f.events['pipi:state-change']();client.onSseOpen();
    client.onRequest({...req,id:'stale'});await turn();
    assert.equal(f.apiCalls.length,count);
    assert.equal(clientFixture(kind,{storage:f.storage}).relay.isEnabled(),false);
    assert.equal(f.phoneCalls.filter(c=>c==='start').length,1);
    assert.deepEqual(f.results,[{id:'stale',declined:true}]);
  });
}

test('local Android stays on local generation even with a saved phone preference',async()=>{
  const f=clientFixture('android');
  await f.relay.setEnabled(true);
  const offline=clientFixture('android',{storage:f.storage,local:true});
  assert.equal(offline.relay.isEnabled(),false);
  offline.relay.onSseOpen();offline.events['pipi:state-change']();offline.events.visibilitychange();
  offline.relay.onRequest({id:'offline',deviceId:f.deviceId,url:'https://mock.invalid/chat'});
  assert.deepEqual(offline.apiCalls,[]);assert.deepEqual(offline.phoneCalls,[]);assert.deepEqual(offline.results,[]);
  assert.equal(DirectRelay.create({localMode:true}).createTransport('session'),null);
});

test('a late iOS target response cannot start a probe after the user disables direct mode',async()=>{
  const f=clientFixture('ios');
  let resolveTarget;
  const api=f.context.window.Pipi.api;
  f.context.window.Pipi.api=(url,payload)=>url.includes('/target')?
    new Promise(resolve=>resolveTarget=resolve):api(url,payload);
  await f.relay.setEnabled(true);
  await f.relay.setEnabled(false);
  resolveTarget({eligible:true,url:'https://mock.invalid/models'});
  await turn();
  assert.deepEqual(f.phoneCalls,[]);
  assert.deepEqual(f.apiCalls.map(c=>c.data.enabled),[false]);
});

test('legacy registration, opt-out, disconnection, and visibility cannot re-enable direct mode',async()=>{
  const session='session',device={deviceId:'device-1',client:'android'};
  const calls=[];
  let active=true;
  const relay=DirectRelay.create({
    hasActiveSse:()=>active,
    publishToSession:(hash,event,data)=>{
      calls.push('declined');
      relay.handleResult(hash,{id:data.id,declined:true});
      return true;
    },
    destinationImpl:async()=>({url:new URL('https://mock.invalid/chat')}),
    requestImpl:async()=>{calls.push('server');return {ok:true};},
  });
  const send=()=>relay.createTransport(session)({key:'test-key'},'/chat/completions',{body:{}});
  try{
    relay.register(session,device);
    relay.reportVisibility(session,device.deviceId,false);
    await send();
    assert.deepEqual(calls,['server']);
    relay.register(session,{...device,enabled:true});
    await send();
    assert.deepEqual(calls,['server','declined','server']);
    relay.register(session,{...device,enabled:false});
    relay.reportVisibility(session,device.deviceId,false);
    assert.equal(relay.isAvailable(session),false);
    relay.register(session,{...device,enabled:true});
    active=false;relay.onSseClosed(session);active=true;
    assert.equal(relay.isAvailable(session),false);
  }finally{relay.close();}
});

test('a submitted request completes while hidden even after its event stream disconnects',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for(const client of ['ios','android']){
    const started=Promise.withResolvers(),calls=[];
    const relay=DirectRelay.create({
      aliveTimeoutMs:15,ackTimeoutMs:15,
      hasActiveSse:()=>true,
      destinationImpl:async()=>({url:new URL('https://mock.invalid/chat')}),
      requestImpl:async()=>{calls.push('server');return {};},
      publishToSession(hash,event,data){calls.push(event);started.resolve(data);return true;}
    });
    t.after(()=>relay.close());
    relay.register('session',{deviceId:'device-1',client,enabled:true});
    const result=relay.createTransport('session')({timeoutSeconds:3},'/chat/completions',{body:{}});
    const {id,deviceId}=await started.promise;
    assert.ok(relay.handleAlive('session',id));
    relay.reportVisibility('session',deviceId,true);
    assert.equal(relay.isAvailable('session'),false);
    relay.onSseClosed('session');
    t.mock.timers.tick(40);
    assert.equal(relay.handleResult('another-session',{id,status:200,text:'{}'}),false);
    assert.equal(relay.handleResult('session',{id,status:200,text:'{"text":"一条回复"}'}),true);
    assert.deepEqual(await result,{text:'一条回复'});
    assert.equal(relay.handleResult('session',{id,status:200,text:'{}'}),false);
    assert.deepEqual(calls,['direct-request']);
  }
});

test('switching apps during phone generation does not trigger a model retry or fallback',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{throw new Error('offline model tests');});
  const Models=require('../lib/engine/models.cjs'),state=require('../lib/state.cjs').initial();
  const source={id:'test-only',name:'测试',baseUrl:'https://mock.invalid/v1',key:'fixture'};
  const models=['gpt-4o','gpt-4o-mini'].map(id=>({id,model:id,sourceId:source.id,kind:'chat',enabled:true,capabilities:['text']}));
  Models.save(state,{sources:[...Models.sanitize(state.settings.ai).sources,source],models,
    assign:{chat:models[0].id,chatFallbacks:[models[1].id]}});
  const calls=[];
  const relay=DirectRelay.create({
    hasActiveSse:()=>true,
    destinationImpl:async()=>({url:new URL('https://mock.invalid/chat')}),
    requestImpl:async cfg=>{calls.push('server:'+cfg.model);return {};},
    publishToSession:(hash,event,data)=>{
      calls.push('phone:'+data.body.model);
      relay.handleAlive(hash,data.id);
      relay.reportVisibility(hash,data.deviceId,true);
      relay.handleResult(hash,{id:data.id,networkError:'timeout'});
      return true;
    },
  });
  try{
    relay.register('session',{deviceId:'device-1',client:'ios',enabled:true});
    await assert.rejects(Models.call(state,{
      messages:[{role:'user',content:'合成消息'}],transport:relay.createTransport('session'),
    }),{code:'DIRECT_RESULT_UNKNOWN'});
    assert.deepEqual(calls,['phone:gpt-4o']);
  }finally{relay.close();}
});
