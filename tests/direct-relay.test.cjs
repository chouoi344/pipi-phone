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

test('DirectRelay transport: success, ack timeout fallback, alive extension + timeout, handoff, networkError, 413/401 mapping, abort cancel, and 1.5MB bypass',async()=>{
  const sseEvents=[];
  let serverFallbackCalls=0;
  let activeSse=true;
  const relay=DirectRelay.create({
    localMode:false,
    hasActiveSse:hash=>activeSse&&hash==='sess-1',
    publishToSession:(hash,event,data)=>{
      if(!activeSse||hash!=='sess-1')return false;
      sseEvents.push({event,data});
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

  relay.register('sess-1',{deviceId:'dev_android_1',client:'android'});
  assert.equal(relay.isAvailable('sess-1'),true);
  const transport=relay.createTransport('sess-1');
  const cfg={baseUrl:'https://relay.example/v1',key:'sk-secret-1',model:'gpt-4o-mini',timeoutSeconds:30};

  // 1. Happy path via phone
  const p1=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'hi'}]}});
  await new Promise(r=>setTimeout(r,15));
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

  // 2. Ack timeout -> falls back to server; late phone result ignored
  const p2=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'ack-miss'}]}});
  const res2=await p2;
  assert.equal(res2.choices[0].message.content,'from-server:ack-miss');
  assert.equal(serverFallbackCalls,1);
  assert.equal(relay.handleResult('sess-1',{id:sseEvents[1].data.id,status:200,text:'{}'}),false);

  // 3. Alive extends deadline past ackTimeoutMs, then missing alive triggers fallback
  const p3=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'alive-drop'}]}});
  await new Promise(r=>setTimeout(r,30));
  assert.equal(relay.handleAlive('sess-1',sseEvents[2].data.id),true);
  await new Promise(r=>setTimeout(r,60));
  assert.equal(serverFallbackCalls,1,'still waiting during alive window');
  const res3=await p3;
  assert.equal(res3.choices[0].message.content,'from-server:alive-drop');
  assert.equal(serverFallbackCalls,2);

  // 4. Handoff immediately falls back to server
  const p4=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'bg'}]}});
  await new Promise(r=>setTimeout(r,15));
  assert.equal(relay.handleResult('sess-1',{id:sseEvents[3].data.id,handoff:true}),true);
  const res4=await p4;
  assert.equal(res4.choices[0].message.content,'from-server:bg');
  assert.equal(serverFallbackCalls,3);

  // 5. CORS networkError immediately falls back to server
  const p5=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'cors'}]}});
  await new Promise(r=>setTimeout(r,15));
  assert.equal(relay.handleResult('sess-1',{id:sseEvents[4].data.id,networkError:'cors'}),true);
  const res5=await p5;
  assert.equal(res5.choices[0].message.content,'from-server:cors');
  assert.equal(serverFallbackCalls,4);

  // 6. Non-2xx error maps identically to PROVIDER_ERROR / 413
  const p6=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'err'}]}});
  await new Promise(r=>setTimeout(r,15));
  relay.handleResult('sess-1',{id:sseEvents[5].data.id,status:401,text:JSON.stringify({error:{message:'invalid api key'}})});
  await assert.rejects(p6,err=>err.code==='PROVIDER_ERROR'&&err.upstreamStatus===401&&/令牌无效/.test(err.message));

  const p7=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'big'}]}});
  await new Promise(r=>setTimeout(r,15));
  relay.handleResult('sess-1',{id:sseEvents[6].data.id,status:413,text:'too large'});
  await assert.rejects(p7,err=>err.code==='PROVIDER_REQUEST_TOO_LARGE'&&err.upstreamStatus===413);

  // 6b. 3xx redirect maps to PROVIDER_REDIRECT
  const p7b=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'redir'}]}});
  await new Promise(r=>setTimeout(r,15));
  relay.handleResult('sess-1',{id:sseEvents[7].data.id,status:302,text:''});
  await assert.rejects(p7b,err=>err.code==='PROVIDER_REDIRECT'&&err.upstreamStatus===302);

  // 7. Signal abort emits direct-cancel and rejects with AbortError
  const ac=new AbortController();
  const p8=transport(cfg,'/chat/completions',{body:{model:cfg.model,messages:[{role:'user',content:'cancel'}]},signal:ac.signal});
  await new Promise(r=>setTimeout(r,15));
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

  relay.close();
});

test('Server direct-relay routes, dynamic CSP connect-src, and localMode blocking work end-to-end',async t=>{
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
        res.end(JSON.stringify({data:[{id:'fake-chat-1'}]}));
      }
    });
  });
  await new Promise(resolve=>relayServer.listen(0,'127.0.0.1',resolve));
  const relayPort=relayServer.address().port;
  const relayBase=`http://127.0.0.1:${relayPort}/v1`;

  const app=createApp({dataDir:dir,mediaTimers:false});
  const addr=await app.listen(0,'127.0.0.1');
  const base=`http://127.0.0.1:${addr.port}`;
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

  // Before selecting a chat model, /api/direct/target returns 422
  const noModel=await fetch(base+'/api/direct/target',{headers:{Cookie:cookie}});
  assert.equal(noModel.status,422);

  // Configure custom chat model via /api/engine/models
  const cfgBefore=await (await fetch(base+'/api/engine/config',{headers:{Cookie:cookie}})).json();
  const nextAi={
    sources:[...cfgBefore.ai.sources,{id:'custom-relay',name:'测试中转站',baseUrl:relayBase,key:'sk-test-direct'}],
    models:[...cfgBefore.ai.models,{id:'m-direct-1',sourceId:'custom-relay',kind:'chat',model:'fake-chat-1',enabled:true,capabilities:['text']}],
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

  // /api/direct/target returns eligible /models URL and Bearer header
  const targetRes=await fetch(base+'/api/direct/target',{headers:{Cookie:cookie}});
  assert.equal(targetRes.status,200);
  const target=await targetRes.json();
  assert.equal(target.eligible,true);
  assert.equal(target.url,`http://127.0.0.1:${relayPort}/v1/models`);
  assert.equal(target.headers.Authorization,'Bearer sk-test-direct');

  // /api/direct/hello registers device, /api/direct/alive & /api/direct/result accept beacon without CSRF
  const helloRes=await fetch(base+'/api/direct/hello',{
    method:'POST',
    headers,
    body:JSON.stringify({deviceId:'dev_ios_1',client:'ios'})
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
    body:JSON.stringify({type:'role.save',payload:{name:'阿星',persona:'开朗朋友'}})
  });
  assert.equal(roleRes.status,200);
  const roleId=(await roleRes.json()).state.roles.find(r=>r.name==='阿星').id;

  const sseAbort=new AbortController();
  let phoneHandled=false;
  const sseStream=await fetch(base+'/api/events?heartbeat=30',{headers:{Cookie:cookie},signal:sseAbort.signal});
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
    body:JSON.stringify({roleId,text:'测试手机直连',requestId:'req-direct-001'})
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
  await pump;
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
