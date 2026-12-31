// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const http=require('node:http');
const https=require('node:https');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter,once}=require('node:events');
const {DatabaseSync}=require('node:sqlite');
const {setTimeout:delay}=require('node:timers/promises');
const vm=require('node:vm');
const Notifications=require('../lib/android-notifications.cjs');
const WebPushCrypto=require('../lib/web-push-crypto.cjs');
const WebPush=require('../lib/web-push.cjs');
const {createApp}=require('../server.cjs');
const Stored=require('./fixtures/stored-state.cjs');

test('RFC 8291 Appendix A aes128gcm test vector matches byte-for-byte and decrypts back',()=>{
  const plaintext=Buffer.from('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24','base64url');
  const asPublic='BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const asPrivate='yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';
  const uaPublic='BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
  const uaPrivate='q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
  const salt='DGv6ra1nlYgDCS1FRnbzlw';
  const auth='BTBZMqHH6r4Tts7J_aSIgg';

  const result=WebPushCrypto.encryptPayload(plaintext,{p256dh:uaPublic,auth},{salt,asPublic,asPrivate});
  assert.equal(result.ecdhSecret.toString('base64url'),'kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs');
  assert.equal(result.ikm.toString('base64url'),'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg');
  assert.equal(result.cek.toString('base64url'),'oIhVW04MRdy2XN9CiKLxTg');
  assert.equal(result.nonce.toString('base64url'),'4h_95klXJ5E_qnoN');
  assert.equal(result.ciphertext.toString('base64url'),'8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ');
  assert.equal(result.header.length,86);
  assert.equal(result.body.length,86+result.ciphertext.length);

  const decrypted=WebPushCrypto.decryptPayload(result.body,{uaPublic,uaPrivate,auth});
  assert.equal(decrypted.toString('utf8'),'When I grow up, I want to be a watermelon');
});

test('RFC 8292 VAPID ES256 JWT signs and verifies cleanly',()=>{
  const keys=WebPushCrypto.generateVapidKeys();
  const now=1700000000000;
  const authz=WebPushCrypto.createVapidAuthorization('https://web.push.apple.com/Q123456',keys,{now});
  assert.ok(authz.header.startsWith('vapid t='));
  assert.ok(authz.header.endsWith(', k='+keys.publicKey));
  const verified=WebPushCrypto.verifyVapidJwt(authz.jwt,keys.publicKey);
  assert.ok(verified);
  assert.equal(verified.header.alg,'ES256');
  assert.equal(verified.header.typ,'JWT');
  assert.equal(verified.payload.aud,'https://web.push.apple.com');
  assert.equal(verified.payload.sub,'mailto:noreply@example.com');
  assert.equal(verified.payload.exp,Math.floor(now/1000)+12*3600);
});

test('Official push endpoint allowlist accepts Apple, Chrome, Firefox and Edge and rejects arbitrary hosts',()=>{
  assert.equal(WebPush.isOfficialPushHost('web.push.apple.com'),true);
  assert.equal(WebPush.isOfficialPushHost('fcm.googleapis.com'),true);
  assert.equal(WebPush.isOfficialPushHost('updates.push.services.mozilla.com'),true);
  assert.equal(WebPush.isOfficialPushHost('wns2-sg2p.notify.windows.com'),true);
  assert.equal(WebPush.isOfficialPushHost('example.com'),false);
  assert.equal(WebPush.isOfficialPushHost('push.apple.com.evil.com'),false);
  assert.equal(WebPush.isOfficialPushHost('127.0.0.1'),false);
});

test('Web Push end-to-end: subscribe, foreground suppression, 10s coalescing, preview toggle, 410 deletion, 5xx retry and localMode block',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-webpush-018-'));
  const received=[];
  const deliveries=new EventEmitter();
  let nextPushStatus=201;
  const pushServer=http.createServer((req,res)=>{
    const chunks=[];
    req.on('data',c=>chunks.push(c));
    req.on('end',()=>{
      const status=typeof nextPushStatus==='function'?nextPushStatus():nextPushStatus;
      received.push({url:req.url,headers:req.headers,body:Buffer.concat(chunks),status,at:Date.now()});
      res.writeHead(status,status===500?{'Retry-After':'1'}:{});
      res.end();
      deliveries.emit('accepted');
    });
  });
  await new Promise(resolve=>pushServer.listen(0,'127.0.0.1',resolve));
  const pushPort=pushServer.address().port;

  const app=createApp({
    dataDir:dir,
    mediaTimers:false,
    webPush:{
      coalesceMs:60,
      foregroundGraceMs:60,
      retryDelayMs:50,
      allowedEndpointHosts:['web-push.test'],
      allowInsecureEndpoints:true,
      allowPrivateEndpoints:true,
      lookup:async()=>[{address:'127.0.0.1',family:4}],
    }
  });
  const addr=await app.listen(0,'127.0.0.1');
  async function waitForDeliveries(count){
    // flush() drains active requests, not the coalescing or retry timers.
    // Wait for actual acceptance by this local server first, even under parallel test load.
    const signal=AbortSignal.timeout(4000);
    while(received.length<count)await once(deliveries,'accepted',{signal});
    await app.webPush.flush();
    assert.equal(received.length,count);
  }
  const base=`http://127.0.0.1:${addr.port}`;
  t.after(async()=>{
    await app.close();
    await new Promise(resolve=>pushServer.close(resolve));
    fs.rmSync(dir,{recursive:true,force:true});
  });

  // Setup account & get session cookie + CSRF
  const setupRes=await fetch(base+'/api/setup',{
    method:'POST',
    headers:{'Content-Type':'application/json','Origin':base},
    body:JSON.stringify({displayName:'测试用户',password:'password1234'})
  });
  assert.equal(setupRes.status,200);
  const cookie=setupRes.headers.get('set-cookie').split(';')[0];
  const setupData=await setupRes.json();
  const csrf=setupData.csrfToken;
  const authedHeaders={'Content-Type':'application/json','Origin':base,'Cookie':cookie,'X-CSRF-Token':csrf};

  // Add a role
  const roleRes=await fetch(base+'/api/action',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({type:'role.save',payload:{name:'小月',remark:'阿月',persona:'温柔'}})
  });
  assert.equal(roleRes.status,200);
  const stateAfterRole=(await roleRes.json()).state;
  const role=stateAfterRole.roles.find(r=>r.name==='小月');
  assert.ok(role);

  // Fetch VAPID public key
  const vapidRes=await fetch(base+'/api/push/vapid',{headers:{Cookie:cookie}});
  assert.equal(vapidRes.status,200);
  const {publicKey}=await vapidRes.json();
  assert.equal(Buffer.from(publicKey,'base64url').length,65);

  // Reject disallowed host & private IP on a strict instance
  const strictDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-webpush-strict-'));
  const strictApp=createApp({dataDir:strictDir,mediaTimers:false});
  const strictAddr=await strictApp.listen(0,'127.0.0.1');
  const strictBase=`http://127.0.0.1:${strictAddr.port}`;
  t.after(async()=>{await strictApp.close();fs.rmSync(strictDir,{recursive:true,force:true});});
  const sSetup=await fetch(strictBase+'/api/setup',{method:'POST',headers:{'Content-Type':'application/json','Origin':strictBase},body:JSON.stringify({displayName:'A',password:'password1234'})});
  const sCookie=sSetup.headers.get('set-cookie').split(';')[0];
  const sCsrf=(await sSetup.json()).csrfToken;
  const ua=crypto.createECDH('prime256v1');
  const uaPub=ua.generateKeys().toString('base64url');
  const uaPriv=ua.getPrivateKey().toString('base64url');
  const authSecret=crypto.randomBytes(16).toString('base64url');

  const badHostRes=await fetch(strictBase+'/api/push/subscribe',{
    method:'POST',
    headers:{'Content-Type':'application/json','Origin':strictBase,'Cookie':sCookie,'X-CSRF-Token':sCsrf},
    body:JSON.stringify({deviceId:'dev_1234',preview:false,subscription:{endpoint:'https://example.com/push/1',keys:{p256dh:uaPub,auth:authSecret}}})
  });
  assert.equal(badHostRes.status,422);

  // Reject invalid off-curve P-256 p256dh key
  const badCurvePub=Buffer.concat([Buffer.from([0x04]),Buffer.alloc(64,0)]).toString('base64url');
  const badCurveRes=await fetch(base+'/api/push/subscribe',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({deviceId:'dev_bad_curve',preview:false,subscription:{endpoint:`http://web-push.test:${pushPort}/push/bad`,keys:{p256dh:badCurvePub,auth:authSecret}}})
  });
  assert.equal(badCurveRes.status,400);

  // Local mode blocks push routes
  const localDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-webpush-local-'));
  const localPublicDir=path.join(localDir,'phone');
  fs.mkdirSync(localPublicDir,{recursive:true});
  fs.writeFileSync(path.join(localPublicDir,'index.html'),'<!doctype html><html></html>');
  fs.writeFileSync(path.join(localPublicDir,'bundle.json'),JSON.stringify({format:1,sha256:'0'.repeat(64),assets:{'/index.html':{version:'1',bytes:28}}}));
  const localApp=createApp({dataDir:localDir,publicDir:localPublicDir,mediaTimers:false,localMode:true});
  const localAddr=await localApp.listen(0,'127.0.0.1');
  const localBase=`http://127.0.0.1:${localAddr.port}`;
  t.after(async()=>{await localApp.close();fs.rmSync(localDir,{recursive:true,force:true});});
  const lSetup=await fetch(localBase+'/api/setup',{method:'POST',headers:{'Content-Type':'application/json','Origin':localBase},body:JSON.stringify({displayName:'L',password:'password1234'})});
  const lCookie=lSetup.headers.get('set-cookie').split(';')[0];
  const lVapid=await fetch(localBase+'/api/push/vapid',{headers:{Cookie:lCookie}});
  assert.equal(lVapid.status,403);
  const lCsrf=lCookie.match(/pipi_csrf=([^;]+)/)?.[1]||'';
  const lTest=await fetch(localBase+'/api/push/test',{
    method:'POST',
    headers:{'Content-Type':'application/json','X-CSRF-Token':lCsrf,'Cookie':lCookie},
    body:JSON.stringify({deviceId:'dev_local_1'})
  });
  assert.equal(lTest.status,403);

  // Subscribe on main test app pointing to fake push server
  const endpoint=`http://web-push.test:${pushPort}/push/dev1`;
  const subRes=await fetch(base+'/api/push/subscribe',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({deviceId:'dev_test_1',preview:false,subscription:{endpoint,keys:{p256dh:uaPub,auth:authSecret}}})
  });
  assert.equal(subRes.status,200);

  // Open SSE stream => foreground! Incoming message must NOT push.
  const sseAbort=new AbortController();
  const sseRes=await fetch(base+'/api/events?heartbeat=30',{headers:{Cookie:cookie},signal:sseAbort.signal});
  assert.equal(sseRes.status,200);

  // Mark role unread in real DB so flushBatch re-verification sees unread > 0
  const unreadRes=await fetch(base+'/api/action',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({type:'conversation.unread',payload:{roleId:role.id}})
  });
  assert.equal(unreadRes.status,200);

  const emitIncoming=(id,content)=>{
    const msg={id,roleId:role.id,sender:'assistant',type:'text',content,status:'sent',createdAt:Date.now()};
    // Real notification delivery re-reads the committed row, not the event payload.
    const persisted=Stored.readState(app.db);
    persisted.messages.push(msg);
    require('../lib/state/messages.cjs').incrementUnread(persisted.roles.find(item=>item.id===role.id));
    persisted.revision++;
    Stored.writeState(app.db,persisted);
    app.webPush.publishChanges(persisted,[{message:msg,previous:null}]);
  };

  emitIncoming('m-fg-1','前台时不该推');
  await new Promise(r=>setTimeout(r,120));
  assert.equal(received.length,0,'foreground device should not receive Web Push');

  const page=await fetch(base+'/');
  assert.match(page.headers.get('content-security-policy'),/connect-src 'self';/);
  await page.body.cancel();
  for(const [name,headers,body,expected] of [
    ['visibility',{Origin:base},'{}',401],
    ['visibility',{Cookie:cookie},'{}',403],
    ['visibility',{Cookie:cookie,Origin:'https://wrong.invalid'},'{}',403],
    ['visibility',{Cookie:cookie,Origin:base},'x'.repeat(16*1024+1),413]
  ]){
    const result=await fetch(base+'/api/push/'+name,{method:'POST',headers,body});
    assert.equal(result.status,expected);await result.body.cancel();
  }
  for(const name of ['visibility','hello','alive','result']){
    const result=await fetch(base+'/api/direct/'+name,{method:'POST',headers:authedHeaders,body:'{}'});
    assert.equal(result.status,404);await result.body.cancel();
  }
  const reportTab=(tabId,hidden,closed=false)=>fetch(base+'/api/push/visibility',{
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=UTF-8','Origin':base,'Cookie':cookie},
    body:JSON.stringify({deviceId:'dev_test_1',tabId,hidden,closed}),
  });
  assert.equal((await reportTab('tab_main',false)).status,204);
  assert.equal((await reportTab('tab_aux',false)).status,204);
  assert.equal((await reportTab('tab_aux',true,true)).status,204);
  emitIncoming('m-fg-after-tab-close','副标签关闭后主标签仍在前台');
  await delay(120);
  assert.equal(received.length,0,'closing a secondary tab must not override the visible main tab');
  assert.equal((await reportTab('tab_main',true,true)).status,204);

  // Report hidden via sendBeacon-style POST (NO CSRF header, only Cookie + Origin!)
  const visRes=await fetch(base+'/api/push/visibility',{
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=UTF-8','Origin':base,'Cookie':cookie},
    body:JSON.stringify({deviceId:'dev_test_1',hidden:true})
  });
  assert.equal(visRes.status,204);

  // Emit 3 rapid messages -> coalesced into 1 push with preview=false
  emitIncoming('m-bg-1','第一句');
  emitIncoming('m-bg-2','第二句');
  emitIncoming('m-bg-3','晚安啦，明天见');
  await waitForDeliveries(1);
  assert.equal(received[0].headers['content-encoding'],'aes128gcm');
  assert.equal(received[0].headers['ttl'],'86400');
  assert.equal(received[0].headers['urgency'],'high');
  const authHeader=received[0].headers['authorization'];
  const jwtMatch=authHeader.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(jwtMatch);
  assert.equal(jwtMatch[2],publicKey);
  assert.ok(WebPushCrypto.verifyVapidJwt(jwtMatch[1],publicKey));
  const payload1=JSON.parse(WebPushCrypto.decryptPayload(received[0].body,{uaPublic:uaPub,uaPrivate:uaPriv,auth:authSecret}).toString('utf8'));
  assert.equal(payload1.title,'屁屁机');
  assert.equal(payload1.body,'你收到了一条新消息');
  assert.equal(payload1.scope,setupData.appSessionScope);
  assert.equal(payload1.showName,false);
  assert.equal(payload1.preview,false);
  assert.equal(payload1.roleId,role.id);
  assert.equal(typeof payload1.badge,'number');
  assert.ok(payload1.badge>=1);

  // One-click test push while preview=false hides details and includes badge
  const testRes1=await fetch(base+'/api/push/test',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({deviceId:'dev_test_1'})
  });
  assert.equal(testRes1.status,200);
  const testJson1=await testRes1.json();
  assert.equal(testJson1.sent,true);
  assert.equal(testJson1.preview,false);
  assert.equal(received.length,2);
  const testPayload1=JSON.parse(WebPushCrypto.decryptPayload(received[1].body,{uaPublic:uaPub,uaPrivate:uaPriv,auth:authSecret}).toString('utf8'));
  assert.equal(testPayload1.title,'屁屁机');
  assert.match(testPayload1.body,/隐私隐藏/);
  assert.equal(testPayload1.test,true);

  // Unsubscribed device returns 409 on /api/push/test
  const testMissing=await fetch(base+'/api/push/test',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({deviceId:'dev_unknown_99'})
  });
  assert.equal(testMissing.status,409);

  // Update preview=true and verify 3 coalesced messages include [3条] + snippet + badge
  const subPreviewRes=await fetch(base+'/api/push/subscribe',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({deviceId:'dev_test_1',preview:true,subscription:{endpoint,keys:{p256dh:uaPub,auth:authSecret}}})
  });
  assert.equal(subPreviewRes.status,200);
  emitIncoming('m-bg-4','一');
  emitIncoming('m-bg-5','二');
  emitIncoming('m-bg-6','晚安啦，今天聊得很开心！');
  await waitForDeliveries(3);
  const payload2=JSON.parse(WebPushCrypto.decryptPayload(received[2].body,{uaPublic:uaPub,uaPrivate:uaPriv,auth:authSecret}).toString('utf8'));
  assert.equal(payload2.title,'阿月');
  assert.equal(payload2.body,'[3条] 晚安啦，今天聊得很开心！');
  assert.equal(payload2.roleId,role.id);
  assert.equal(typeof payload2.badge,'number');
  assert.ok(payload2.badge>=1);

  // 500 then 201 retries once
  let calls=0;
  nextPushStatus=()=>++calls===1?500:201;
  emitIncoming('m-retry-1','测试重试');
  await waitForDeliveries(5);
  assert.equal(received[3].status,500);
  assert.equal(received[4].status,201);
  assert.ok(received[4].at-received[3].at>=990,'the pinned transport must respect Retry-After');

  // 410 deletes subscription
  nextPushStatus=410;
  emitIncoming('m-gone-1','订阅已失效');
  await waitForDeliveries(6);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM web_push_subscriptions').get().n,0);

  sseAbort.abort();
});

function pushFixture(t,options={}){
  const db=new DatabaseSync(':memory:');
  const meta=new Map();
  const role={id:'role-a',name:'阿月',unread:2};
  const state={roles:[role],messages:[]};
  const sent=[],errors=[];
  const delivery=new EventEmitter();
  const publicAddresses=[{address:'8.8.8.8',family:4}];
  const ua=crypto.createECDH('prime256v1');
  const p256dh=ua.generateKeys().toString('base64url');
  const secret=crypto.randomBytes(16).toString('base64url');
  const uaPrivate=ua.getPrivateKey();
  const auth={hash:'fixture-session'},deviceId='fixture-device';
  const endpoint='https://web.push.apple.com/test';
  let status=201,sseOpen=false,closedAt=0;
  const push=WebPush.create({
    db,getMeta:key=>meta.get(key),setMeta:(key,value)=>meta.set(key,value),
    getState:()=>state,sessionValid:hash=>hash===auth.hash,
    hasActiveSse:()=>sseOpen,lastSseClosedAt:()=>closedAt,
    lookup:async()=>publicAddresses,
    coalesceMs:10,retryDelayMs:80,foregroundGraceMs:120,
    onError:error=>errors.push(error),
    async fetch(url,request){
      const payload=JSON.parse(WebPushCrypto.decryptPayload(request.body,{
        uaPublic:p256dh,uaPrivate,auth:secret,
      }).toString('utf8'));
      sent.push({url,payload,status,redirect:request.redirect,at:Date.now(),auth:request.headers.Authorization,body:request.body});
      delivery.emit('push');
      return new Response(null,{status});
    },
    ...options,
  });
  t.after(async()=>{await push.close();db.close();});
  return {
    db,push,auth,deviceId,endpoint,role,state,sent,errors,
    respondWith(value){status=value;},
    setSse(open){sseOpen=open;if(!open)closedAt=Date.now();return closedAt;},
    subscribe(preview,...name){return push.subscribe(auth,{deviceId,preview,...(name.length?{showName:name[0]}:{}),subscription:{endpoint,keys:{p256dh,auth:secret}}});},
    unsubscribe(){return push.unsubscribe(auth,{deviceId});},
    sendTest(){return push.sendTest(auth,{deviceId});},
    nextDelivery(){
      const controller=new AbortController();
      const timeout=setTimeout(()=>controller.abort(),3000);
      return once(delivery,'push',{signal:controller.signal}).finally(()=>clearTimeout(timeout));
    },
    publish(id){
      const message={id,roleId:role.id,sender:'assistant',type:'text',content:'最新消息预览',status:'sent',createdAt:Date.now()};
      state.messages.push(message);
      push.publishChanges(state,[{message,previous:null}]);
    },
  };
}

test('Web Push retry rebuilds preview and badge from the latest subscription and unread state',async t=>{
  const f=pushFixture(t);
  await f.subscribe(true);
  f.respondWith(500);
  const first=f.nextDelivery();
  f.publish('first');
  await first;
  assert.equal(f.sent[0].payload.title,'阿月');
  assert.equal(f.sent[0].payload.body,'最新消息预览');
  assert.equal(f.sent[0].payload.badge,2);

  await f.subscribe(false);
  f.role.unread=1;
  f.state.roles.push({id:'another-role',unread:4});
  f.respondWith(201);
  await f.nextDelivery();
  await f.push.flush();
  assert.deepEqual(f.sent.map(item=>item.status),[500,201]);
  assert.deepEqual(f.sent[1].payload,{title:'屁屁机',body:'你收到了一条新消息',roleId:f.role.id,messageId:'first',badge:5,preview:false,showName:false});
});

test('Web Push retry drops newly read, muted, deleted or foreground conversations',async t=>{
  for(const [name,update] of [
    ['read',f=>{f.role.unread=0;}],
    ['deleted-message',f=>{f.state.messages=[];}],
    ['withdrawn-message',f=>{f.state.messages[0].sender='system';}],
    ['muted',f=>{f.role.muted=true;}],
    ['deleted',f=>{f.state.roles=[];}],
    ['foreground',f=>{f.setSse(true);}],
  ]){
    await t.test(name,async st=>{
      const f=pushFixture(st);
      await f.subscribe(true);
      f.respondWith(429);
      const first=f.nextDelivery();
      f.publish(name);
      await first;
      update(f);
      f.respondWith(201);
      await delay(130);
      await f.push.flush();
      assert.deepEqual(f.sent.map(item=>item.status),[429]);
    });
  }
});

test('Web Push requires separate opt-ins and fails closed after a bad update or a legacy-tab resync',async t=>{
  const f=pushFixture(t);
  const avatar=f.state.roles[0].avatar='/api/media/'+'c'.repeat(64)+'.webp';
  for(const [preview,showName,title,body] of [
    [undefined,undefined,'屁屁机','你收到了一条新消息'],
    [false,true,'阿月','你收到了一条新消息'],
    [true,false,'屁屁机','最新消息预览'],
    [true,true,'阿月','最新消息预览'],
    ['false',1,'屁屁机','你收到了一条新消息'],
  ]){
    const enabled=await f.subscribe(preview,showName);
    assert.deepEqual(enabled,{subscribed:true,preview:preview===true,showName:showName===true});
    const delivery=f.nextDelivery();
    f.publish('opt-in-'+f.sent.length);
    await delivery;
    assert.equal(f.sent.at(-1).payload.title,title);
    assert.equal(f.sent.at(-1).payload.body,body);
    assert.equal(f.sent.at(-1).payload.avatar,preview===true&&showName===true?avatar:undefined);
  }
  assert.deepEqual(await f.subscribe(true),{subscribed:true,preview:false,showName:false});
  await f.subscribe(true,true);
  await assert.rejects(f.push.subscribe(f.auth,{deviceId:f.deviceId,preview:false,showName:false}));
  const next=f.nextDelivery();
  f.publish('hidden');
  await next;
  assert.equal(f.sent.at(-1).payload.title,'屁屁机');
  assert.equal(f.sent.at(-1).payload.body,'你收到了一条新消息');
});

test('Web Push checks the current rows at dispatch, not the original coalesced text',async t=>{
  const f=pushFixture(t,{coalesceMs:20});
  await f.subscribe(true,true);
  const next=f.nextDelivery();
  f.publish('kept');
  f.publish('removed');
  f.state.messages.pop();
  f.state.messages[0].content='修改后的消息';
  await next;
  assert.equal(f.sent.at(-1).payload.body,'修改后的消息');
  f.publish('gone');
  f.state.messages=[];
  await delay(60);
  await f.push.flush();
  assert.equal(f.sent.length,1);
});

test('Web Push queues during the SSE grace window and suppresses it after a visible reconnect',async t=>{
  const f=pushFixture(t);
  await f.subscribe(false);
  f.setSse(true);
  f.push.reportVisibility(f.auth.hash,f.deviceId,false,{tabId:'tab_main'});
  const closedAt=f.setSse(false);
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),true);
  const next=f.nextDelivery();
  f.publish('while-disconnected');
  await next;
  assert.ok(f.sent[0].at>=closedAt+120);
  assert.equal(f.sent[0].payload.roleId,f.role.id);

  f.setSse(true);
  f.setSse(false);
  f.publish('before-reconnect');
  f.setSse(true);
  await delay(180);
  await f.push.flush();
  assert.equal(f.sent.length,1);
});

test('Web Push treats the device as background when its last visible tab closes',async t=>{
  const f=pushFixture(t);
  f.setSse(true);
  const report=(tabId,hidden,closed=false)=>f.push.reportVisibility(f.auth.hash,f.deviceId,hidden,{tabId,closed});
  report('tab_visible',false);
  report('tab_hidden',true);
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),true);
  report('tab_visible',true,true);
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),false);
  report('tab_hidden',true,true);
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),false);
});

test('a dead foreground tab expires even with a live connection from another tab',async t=>{
  let now=1000;
  const f=pushFixture(t,{clock:()=>now});
  f.setSse(true);
  const report=(tabId,hidden)=>f.push.reportVisibility(f.auth.hash,f.deviceId,hidden,{tabId});
  report('active',false);report('hidden',true);
  now+=60000;
  report('active',false);
  now+=50000;
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),true);
  now+=50000;
  report('hidden',true);
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),false);
  report('active',false);
  assert.equal(f.push.isDeviceForeground(f.auth.hash,f.deviceId),true);
});
test('transient failures keep subscriptions and reuse authorization, never ciphertext',async t=>{
  let now=Date.now();
  const f=pushFixture(t,{clock:()=>now});
  await f.subscribe(false);
  for(const status of [503,429,500,503,503,503]){
    f.respondWith(status);
    await assert.rejects(f.sendTest(),{code:'PUSH_TEST_FAILED'});
  }
  assert.equal(f.push.hasSubscription(f.auth,f.deviceId),true);
  assert.equal(f.push.hasSubscription({hash:'other-session'},f.deviceId),false);
  f.respondWith(201);
  await f.sendTest();
  assert.equal(new Set(f.sent.map(row=>row.auth)).size,1);
  assert.notDeepEqual(f.sent[0].body,f.sent[1].body);
  now+=3600001;
  await f.sendTest();
  assert.notEqual(f.sent.at(-1).auth,f.sent[0].auth);
  f.respondWith(410);
  await assert.rejects(f.sendTest(),{code:'PUSH_SUBSCRIPTION_EXPIRED'});
  assert.equal(f.push.hasSubscription(f.auth,f.deviceId),false);
});
test('a transient network error retries a normal notification once',async t=>{
  let calls=0;
  const delivered=Promise.withResolvers();
  const f=pushFixture(t,{fetch:async()=>{if(++calls===1)throw Error('offline');delivered.resolve();return new Response(null,{status:201});}});
  await f.subscribe(false);
  f.publish('retry-offline');
  const timer=setTimeout(()=>delivered.reject(Error('no retry')),3000);
  try{await delivered.promise;await f.push.flush();assert.equal(calls,2);}
  finally{clearTimeout(timer);}
});

test('Web Push tests do not retry transient failures and identify expired subscriptions',async t=>{
  const f=pushFixture(t);
  await f.subscribe(false);
  f.respondWith(503);
  await assert.rejects(f.sendTest(),{status:502,code:'PUSH_TEST_FAILED',message:'推送服务暂时繁忙，请稍后再试'});
  f.respondWith(201);
  await delay(130);
  assert.deepEqual(f.sent.map(item=>item.status),[503]);

  for(const status of [404,410]){
    await f.subscribe(false);
    f.respondWith(status);
    await assert.rejects(f.sendTest(),{status:409,code:'PUSH_SUBSCRIPTION_EXPIRED',message:'当前设备的推送订阅已失效，请重新关闭再开启锁屏通知'});
    assert.equal(f.db.prepare('SELECT count(*) AS n FROM web_push_subscriptions').get().n,0);
  }
});

test('Web Push validates stored endpoints and DNS again before invoking injected transport',async t=>{
  let resolution=[{address:'8.8.8.8',family:4}];
  let lookups=0;
  const f=pushFixture(t,{lookup:async()=>{lookups++;return resolution;}});
  await f.subscribe(true);
  await f.sendTest();
  assert.equal(lookups,2);
  assert.equal(f.sent[0].redirect,'error');

  resolution=[{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}];
  await assert.rejects(f.sendTest(),{status:502,code:'PUSH_TEST_FAILED'});
  assert.equal(lookups,3);
  assert.equal(f.sent.length,1);
  assert.equal(f.errors.at(-1).code,'PUSH_ENDPOINT_PRIVATE');

  f.db.prepare('UPDATE web_push_subscriptions SET endpoint=?').run('https://example.test/push');
  await assert.rejects(f.sendTest(),{status:502,code:'PUSH_TEST_FAILED'});
  assert.equal(lookups,3);
  assert.equal(f.sent.length,1);
  assert.equal(f.errors.at(-1).code,'PUSH_ENDPOINT_UNSUPPORTED');
});

test('Web Push rechecks DNS before retrying a normal notification',async t=>{
  let address='8.8.8.8',lookups=0;
  const f=pushFixture(t,{lookup:async()=>{lookups++;return [{address,family:4}];}});
  await f.subscribe(false);
  f.respondWith(500);
  const first=f.nextDelivery();
  f.publish('retry-dns');
  await first;
  address='127.0.0.1';
  await delay(140);
  await f.push.flush();
  assert.equal(lookups,3);
  assert.deepEqual(f.sent.map(item=>item.status),[500]);
  assert.equal(f.errors.at(-1).code,'PUSH_ENDPOINT_PRIVATE');
});

test('Web Push default HTTPS transport pins the validated address, retains TLS name and rejects redirects',async t=>{
  let address='8.8.8.8',status=201;
  const requests=[];
  t.mock.method(https,'request',(url,options,onResponse)=>{
    const req=new EventEmitter();
    req.end=body=>{
      const res=new EventEmitter();
      const request={url,options,body,res,drained:false};
      res.statusCode=status;
      res.resume=()=>{request.drained=true;};
      requests.push(request);
      onResponse(res);
    };
    return req;
  });
  const f=pushFixture(t,{fetch:undefined,lookup:async()=>[{address,family:4}]});
  await f.subscribe(true);
  await f.sendTest();
  address='1.1.1.1';
  status=302;
  await assert.rejects(f.sendTest(),{status:502,code:'PUSH_TEST_FAILED'});
  assert.equal(requests.length,2);
  for(const [index,expected] of ['8.8.8.8','1.1.1.1'].entries()){
    const {url,options,body,drained}=requests[index];
    assert.equal(url.hostname,'web.push.apple.com');
    assert.equal(options.servername,url.hostname);
    assert.equal(options.rejectUnauthorized,undefined);
    assert.equal(options.headers['Content-Length'],body.length);
    assert.equal(options.signal.aborted,false);
    assert.equal(options.pinnedAddress,expected);
    options.lookup(url.hostname,{all:true},(error,addresses)=>{
      assert.equal(error,null);
      assert.deepEqual(addresses,[{address:expected,family:4}]);
    });
    assert.equal(drained,true);
  }
  assert.notEqual(requests[0].options.agent.getName(requests[0].options),requests[1].options.agent.getName(requests[1].options));
});

test('Web Push discards out-of-order subscribe writes and cancels queued batches on unsubscribe',async t=>{
  const addresses=[{address:'8.8.8.8',family:4}];
  let hold=false,completeLookup;
  const f=pushFixture(t,{lookup:()=>hold?new Promise(resolve=>{completeLookup=resolve;}):Promise.resolve(addresses)});
  hold=true;
  const oldPreview=f.subscribe(true);
  hold=false;
  assert.deepEqual(await f.subscribe(false),{subscribed:true,preview:false,showName:false});
  completeLookup(addresses);
  assert.deepEqual(await oldPreview,{subscribed:true,preview:false,showName:false});
  assert.equal(f.db.prepare('SELECT preview FROM web_push_subscriptions').get().preview,0);

  hold=true;
  const oldSubscribe=f.subscribe(true);
  hold=false;
  f.publish('will-be-cancelled');
  assert.deepEqual(f.unsubscribe(),{subscribed:false});
  completeLookup(addresses);
  assert.deepEqual(await oldSubscribe,{subscribed:false});
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM web_push_subscriptions').get().n,0);
  await f.subscribe(false);
  await delay(80);
  await f.push.flush();
  assert.equal(f.sent.length,0);
});

test('Android conversations and Web Push badges filter invalid unread counts',async t=>{
  const f=pushFixture(t);
  f.state.roles.push(
    {id:'string',unread:'4'},
    {id:'negative',unread:-5},
    {id:'fraction',unread:1.5},
    {id:'unsafe',unread:Number.MAX_SAFE_INTEGER+1},
    {id:'infinite',unread:Infinity},
    {id:'muted',muted:true,unread:20},
  );
  assert.deepEqual(Notifications.conversationList(f.state).map(role=>role.unread),[2,0,0,0,0,0,20]);
  await f.subscribe(false);
  assert.deepEqual(await f.sendTest(),{sent:true,preview:false,badge:2});
  assert.equal(f.sent[0].payload.badge,2);

  f.state.roles.push({id:'max',unread:Number.MAX_SAFE_INTEGER});
  assert.equal((await f.sendTest()).badge,Number.MAX_SAFE_INTEGER);
});

test('worker intersects local and server permissions across restarts, stale pushes, role reads and logout',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
  const scope='1'.repeat(64),origin='https://pipi.example',open=new Map(),seen=[],badges=[];
  let saved={scope,clients:['tab']},fail=false;
  const cache={
    async match(){if(saved)return Response.json(saved);},
    async put(key,response){if(fail)throw Error('storage unavailable');saved=await response.json();},
    async delete(){saved=null;}
  };
  const registration={
    async getNotifications(){return [...open.values()];}, // Exercise a browser ignoring a tag filter.
    async showNotification(title,options){
      const item={title,...options,close:()=>open.delete(options.tag)};
      seen.push(item);open.set(item.tag,item);
    }
  };
  const start=()=>{
    const handlers={};
    const self={location:{origin},registration,addEventListener(name,fn){handlers[name]=fn;},
      navigator:{async setAppBadge(n){badges.push(n);},async clearAppBadge(){badges.push(0);}}};
    vm.runInNewContext(source,{self,caches:{open:async()=>cache},URL,Response,console:{warn(){}}});
    return handlers;
  };
  let worker=start();
  const send=async data=>{
    let task,ok;
    worker.message({source:{url:origin+'/',id:'tab'},data,ports:[{postMessage:value=>{ok=value;}}],waitUntil:p=>task=p});
    await task;return ok;
  };
  const privacy=(preview,showName)=>send({type:'pipi-notification-privacy',scope,preview,showName});
  const push=async overrides=>{
    let task;
    const payload={scope,title:'阿月',body:'测试正文',roleId:'A',preview:true,showName:true,badge:2,...overrides};
    worker.push({data:{json:()=>payload},waitUntil:p=>task=p});await task;
    const item=seen.at(-1);return [item.title,item.body];
  };
  assert.deepEqual(await push(),['屁屁机','你收到了一条新消息'],'unknown policy');
  assert.equal(await privacy(true,false),true);
  worker=start();
  assert.deepEqual(await push(),['屁屁机','测试正文']);
  assert.deepEqual(await push({preview:false}),['屁屁机','你收到了一条新消息']);
  assert.equal(await privacy(false,true),true);
  assert.deepEqual(await push(),['阿月','你收到了一条新消息']);
  assert.equal(await privacy(true,true),true);
  assert.deepEqual(await push(),['阿月','测试正文']);
  const avatar='/api/media/'+'d'.repeat(64)+'.png';
  await push({avatar});assert.equal(seen.at(-1).icon,avatar);
  for(const bad of ['https://example.org'+avatar,'//example.org'+avatar,avatar+'?token=1','data:image/png;base64,A']){
    await push({avatar:bad});assert.equal(seen.at(-1).icon,'/icons/pipi-192.png');
  }
  await push({avatar,showName:false});assert.equal(seen.at(-1).icon,'/icons/pipi-192.png');
  await push({revision:7});
  await send({type:'pipi-clear-notifications',roleId:'A',revision:6});
  assert.equal(open.has('pipi-role-A'),true,'delayed read must preserve a newer alert for the same friend');
  await push({roleId:'B'});
  await send({type:'pipi-clear-notifications',roleId:'A',revision:7});
  assert.deepEqual([...open.keys()],['pipi-role-B']);
  assert.equal(await privacy(false,false),true);
  assert.equal(open.get('pipi-role-B').title,'屁屁机');
  assert.equal(open.get('pipi-role-B').body,'你收到了一条新消息');
  assert.equal(open.get('pipi-role-B').silent,true);
  assert.equal(await privacy(true,true),true);
  await send({type:'pipi-badge',scope,revision:10,count:0,unread:[]});
  assert.equal(badges.at(-1),0);
  assert.equal(open.has('pipi-role-B'),false);
  worker=start();
  assert.deepEqual(await push({revision:9,badge:3}),['消息状态已更新',undefined]);
  assert.equal(seen.at(-1).data.roleId,undefined);
  assert.equal(badges.at(-1),0,'a stale push must not undo a read, even after restart');
  await push({revision:11,badge:1});
  assert.equal(badges.at(-1),1);
  await send({type:'pipi-badge',scope,revision:10,count:0,unread:[]});
  assert.equal(badges.at(-1),1,'an old page must not overwrite a new push');
  assert.equal(open.has('pipi-role-A'),true);
  await send({type:'pipi-badge',scope,revision:12,count:3,unread:['B']});
  assert.equal(open.has('pipi-role-A'),false);
  assert.equal(badges.at(-1),3);
  await push({roleId:'B',revision:12,badge:3});
  assert.equal(open.has('pipi-role-B'),true);
  await push({roleId:'B',messageId:'newB',revision:15,badge:5});
  assert.equal(open.get('pipi-role-B').renotify,true);
  await push({roleId:'B',messageId:'newB',revision:15,badge:5});
  assert.equal(open.get('pipi-role-B').renotify,false);
  assert.equal(open.get('pipi-role-B').silent,true);
  await push({roleId:'A',revision:14,badge:4});
  assert.equal(open.has('pipi-role-A'),true,'out-of-order independent conversations keep both reminders');
  assert.equal(badges.at(-1),5);
  await push({roleId:'B',revision:13,badge:2});
  assert.equal(open.get('pipi-role-B').data.revision,15);
  assert.equal(badges.at(-1),5);
  const count=badges.length;
  assert.deepEqual(await push({scope:undefined}),['屁屁机','你收到了一条新消息'],'unbound legacy payload');
  assert.deepEqual(await push({scope:'2'.repeat(64)}),['屁屁机','你收到了一条新消息'],'another session');
  assert.equal(seen.at(-1).data.roleId,undefined);
  assert.equal(badges.length,count);
  await send({type:'pipi-clear-all-notifications',clearBadge:true});
  worker=start();
  assert.deepEqual(await push(),['屁屁机','你收到了一条新消息'],'offline logout');
  assert.equal(await privacy(true,true),true);
  fail=true;
  assert.equal(await privacy(false,false),false);
  worker=start();
  assert.deepEqual(await push(),['屁屁机','你收到了一条新消息'],'failed cache write');
});

test('public/sw.js handles valid, invalid, badge, and clear-notifications events safely',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
  const listeners=new Map(),shown=[],badges=[],closed=[];
  const scope='a'.repeat(64);
  const sandbox={
    self:{
      location:{origin:'https://pipi.example'},
      navigator:{
        setAppBadge:async n=>{badges.push(['set',n]);},
        clearAppBadge:async()=>{badges.push(['clear',0]);},
      },
      addEventListener(name,fn){listeners.set(name,fn);},
      skipWaiting(){},
      clients:{claim(){},matchAll:async()=>[],openWindow:async()=>{}},
      registration:{
        showNotification:async(title,options)=>{shown.push({title,options});},
        getNotifications:async({tag}={})=>(tag?[tag]:['pipi-role-role-1','pipi-role-role-2']).map(tag=>({tag,close(){closed.push(tag);}})),
      }
    },
    caches:{open:async()=>({match:async()=>Response.json({scope,clients:['c-1'],privacy:{showName:true,preview:true}}),put:async()=>{}})},
    URL,URLSearchParams,Response,Request,Headers,console,
  };
  vm.runInNewContext(source,sandbox);
  const onPush=listeners.get('push');
  const onMessage=listeners.get('message');
  assert.equal(typeof onPush,'function');
  assert.equal(typeof onMessage,'function');

  const wait=[];
  onPush({
    data:{json:()=>({title:'阿月',body:'晚安啦',roleId:'role-1',badge:3,scope,preview:true,showName:true})},
    waitUntil:p=>wait.push(p),
  });
  onPush({
    data:{json:()=>{throw new SyntaxError('bad');}},
    waitUntil:p=>wait.push(p),
  });
  onPush({
    data:{json:()=>({title:'屁屁机 · 测试通知',body:'已生效',roleId:'',badge:0,test:true,scope})},
    waitUntil:p=>wait.push(p),
  });
  onMessage({
    source:{id:'c-bad',url:'https://evil.example/'},
    data:{type:'pipi-clear-notifications',roleId:'role-evil',badge:0},
    waitUntil:p=>wait.push(p),
  });
  onMessage({
    source:{id:'c-1',url:'https://pipi.example/'},
    data:{type:'pipi-clear-notifications',roleId:'role-1',badge:0},
    waitUntil:p=>wait.push(p),
  });
  await Promise.all(wait);
  assert.equal(shown.length,3);
  assert.equal(shown[0].title,'阿月');
  assert.equal(shown[0].options.body,'晚安啦');
  assert.equal(shown[0].options.tag,'pipi-role-role-1');
  assert.equal(shown[0].options.data.roleId,'role-1');
  assert.equal(shown[1].title,'屁屁机');
  assert.equal(shown[1].options.body,'你收到了一条新消息');
  assert.equal(shown[2].options.tag,'pipi-push-test');
  // Reading one conversation closes only its tag, even if an older page sends a badge.
  assert.deepEqual(badges,[['set',3],['clear',0]]);
  assert.deepEqual(closed,['pipi-role-role-1']);
  onMessage({
    source:{id:'c-bad',url:'https://elsewhere.example/'},
    data:{type:'pipi-clear-all-notifications',clearBadge:true},
    waitUntil(){assert.fail('another origin cannot clear notifications');},
  });
  delete sandbox.self.navigator.setAppBadge;
  onMessage({
    source:{id:'c-1',url:'https://pipi.example/'},
    data:{type:'pipi-clear-all-notifications',clearBadge:true},
    waitUntil:p=>wait.push(p),
  });
  await wait.at(-1);
  assert.deepEqual(closed,['pipi-role-role-1','pipi-role-role-1','pipi-role-role-2']);
  assert.deepEqual(badges,[['set',3],['clear',0],['clear',0]]);
  sandbox.self.navigator.setAppBadge=()=>{throw Error('badge unavailable');};
  onPush({data:{json:()=>({badge:2,scope})},waitUntil:p=>wait.push(p)});
  await wait.at(-1);
  assert.equal(shown.length,4,'a synchronous Badging error must not interrupt a notification');
  sandbox.self.registration.getNotifications=async()=>{throw Error('notification lookup unavailable');};
  onMessage({
    source:{id:'c-1',url:'https://pipi.example/'},
    data:{type:'pipi-clear-all-notifications',clearBadge:true},
    waitUntil:p=>wait.push(p),
  });
  await wait.at(-1);
  assert.deepEqual(badges.at(-1),['clear',0]);
  assert.equal(badges.length,4,'failed notification lookup must not prevent badge clearing');

  // Verify PipiPageState.connect merges without wiping PipiChatNotice adapter.api (P0-1 regression)
  const pageSrc=fs.readFileSync(path.join(__dirname,'..','public','android-page.js'),'utf8');
  const storage=new Map();
  let vapidCalled=false;
  const pageSandbox={
    window:{
      isSecureContext:true,
      Notification:Object.assign(function(){},{permission:'granted',requestPermission:async()=>'granted'}),
      PushManager:function(){},
      addEventListener(){},
      removeEventListener(){},
      matchMedia:()=>({matches:false}),
    },
    document:{
      hidden:false,
      title:'',
      documentElement:{dataset:{}},
      hasFocus:()=>true,
      addEventListener(){},
      querySelector:()=>null,
    },
    navigator:{
      userAgent:'Mozilla/5.0 (iPhone)',
      standalone:true,
      serviceWorker:{ready:Promise.resolve({pushManager:{getSubscription:async()=>null,subscribe:async()=>({endpoint:'https://web.push.apple.com/Q1',toJSON:()=>({endpoint:'https://web.push.apple.com/Q1',keys:{p256dh:'A',auth:'B'}})})}})}
    },
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    URLSearchParams,Uint8Array,atob:s=>Buffer.from(s,'base64').toString('binary'),console,setTimeout,clearTimeout,
  };
  pageSandbox.globalThis=pageSandbox;
  vm.runInNewContext(pageSrc,pageSandbox);
  pageSandbox.window.PipiChatNotice.connect({
    api:async url=>{if(url.startsWith('/api/push/vapid?deviceId=')){vapidCalled=true;return {publicKey:Buffer.concat([Buffer.from([0x04]),Buffer.alloc(64,1)]).toString('base64url')};}return {subscribed:true,preview:true,showName:true};},
    isSessionWritable:()=>true,
    isLocalMode:()=>false,
  });
  pageSandbox.window.PipiPageState.connect({visibleChat:()=>false,openChat:()=>{}});
  const pushPrefs=await pageSandbox.window.PipiChatNotice.setWebPushEnabled(true);
  assert.equal(vapidCalled,true,'PipiPageState.connect must not clobber PipiChatNotice adapter.api');
  assert.equal(pushPrefs.enabled,true);
});

test('Web Push voice messages show [语音] without leaking transcript, and stickers show [表情]',async t=>{
  const f=pushFixture(t,{coalesceMs:20});
  await f.subscribe(true,true);
  const first=f.nextDelivery();
  const voice1={id:'v1',roleId:f.role.id,sender:'assistant',status:'sent',type:'voice',content:'私密语音正文一',meta:{transcript:'私密语音转文字一'},createdAt:Date.now()};
  const voice2={id:'v2',roleId:f.role.id,sender:'assistant',status:'sent',type:'voice',content:'私密语音正文二',meta:{transcript:'私密语音转文字二'},createdAt:Date.now()+1};
  f.state.messages.push(voice1,voice2);
  f.role.unread=2;
  f.push.publishChanges(f.state,[{message:voice1},{message:voice2}]);
  await first;
  assert.equal(f.sent[0].payload.body,'[2条] [语音]');
  assert.doesNotMatch(JSON.stringify(f.sent[0].payload),/私密语音/);

  const second=f.nextDelivery();
  const sticker={id:'st1',roleId:f.role.id,sender:'assistant',status:'sent',type:'sticker',content:'内部表情描述',createdAt:Date.now()+2};
  f.state.messages.push(sticker);
  f.role.unread=3;
  f.push.publishChanges(f.state,[{message:sticker}]);
  await second;
  assert.equal(f.sent[1].payload.body,'[表情]');
});

test('native Android UI SSE does not suppress companion Web Push unless explicitly visible',async t=>{
  let androidClient={hash:'session-android',deviceId:'dev_android_1',legacy:false,nativeAndroid:true};
  const f=pushFixture(t,{activeDevices:()=>androidClient?[androidClient]:[]});
  await f.subscribe(true,true);
  const first=f.nextDelivery();
  f.publish('android-unreported');
  await first;
  assert.equal(f.sent.length,1,'unreported native Android UI SSE must not suppress companion Web Push');

  f.push.reportVisibility('session-android','dev_android_1',false,{tabId:'t1'});
  f.publish('android-visible');
  await delay(120);
  await f.push.flush();
  assert.equal(f.sent.length,1,'explicitly visible Android UI should suppress companion Web Push');

  f.push.reportVisibility('session-android','dev_android_1',true,{tabId:'t1'});
  const second=f.nextDelivery();
  f.publish('android-hidden');
  await second;
  assert.equal(f.sent.length,2,'paused Android UI must immediately resume companion Web Push');
});

test('sw.js handles pushsubscriptionchange, fallback showNotification on error, and verifyBinding timeout',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
  const listeners=new Map(),shown=[],fetches=[],store=new Map(),scope='b'.repeat(64);
  const cache={
    match:async key=>store.has(key)?{json:async()=>JSON.parse(store.get(key))}:undefined,
    put:async(key,res)=>{store.set(key,await res.text());},
    delete:async key=>{store.delete(key);},
  };
  let failFirstShow=false,hangStatus=false,vapidSubscribed=true,reduceDuringSubscribe=false;
  const sandbox={
    self:{
      location:{origin:'https://pipi.example'},
      navigator:{},
      clients:{matchAll:async()=>[],openWindow:async()=>{}},
      registration:{
        getNotifications:async()=>[],
        showNotification:async(title,options)=>{if(failFirstShow){failFirstShow=false;throw Error('boom');}shown.push({title,options});},
        pushManager:{subscribe:async opts=>{
          if(reduceDuringSubscribe){reduceDuringSubscribe=false;await msg({type:'pipi-notification-privacy',scope,preview:false,showName:false,deviceId:'dev_ios_1'});}
          return {endpoint:'https://web.push.apple.com/rotated',toJSON:()=>({endpoint:'https://web.push.apple.com/rotated',keys:{p256dh:'PUB',auth:'AUTH'}}),options:opts};
        }},
      },
      addEventListener:(name,fn)=>listeners.set(name,fn),
    },
    caches:{open:async()=>cache,delete:async()=>true},
    Response:class {constructor(body){this._b=String(body);}async text(){return this._b;}},
    URL,URLSearchParams,Uint8Array,AbortController,setTimeout,clearTimeout,
    atob:s=>Buffer.from(s,'base64').toString('binary'),
    console:{warn(){}},
    fetch:async(url,opts={})=>{
      fetches.push({url,opts});
      if(hangStatus&&url==='/api/status'){
        return new Promise((_resolve,reject)=>{
          opts.signal?.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'})));
        });
      }
      if(url.startsWith('/api/push/vapid?'))return {ok:true,json:async()=>({subscribed:vapidSubscribed,publicKey:Buffer.concat([Buffer.from([0x04]),Buffer.alloc(64,1)]).toString('base64url')})};
      if(url==='/api/status')return {ok:true,json:async()=>({authenticated:true,appSessionScope:scope,csrfToken:'csrf-123'})};
      if(url==='/api/push/subscribe')return {ok:true,json:async()=>({subscribed:true})};
      return {ok:false};
    },
  };
  vm.runInNewContext(source,sandbox);
  const msg=async data=>{
    let task,ok;
    listeners.get('message')({source:{id:'tab-1',url:'https://pipi.example/'},data,ports:[{postMessage:v=>{ok=v;}}],waitUntil:p=>task=p});
    await task;return ok;
  };
  // Verify binding and store deviceId + privacy settings.
  assert.equal(await msg({type:'pipi-bind',scope}),true);
  assert.equal(await msg({type:'pipi-notification-privacy',scope,preview:true,showName:false,deviceId:'dev_ios_1'}),true);

  // Fallback showNotification on push error (iOS silent-push revocation guard).
  let pushTask;
  failFirstShow=true;
  listeners.get('push')({data:{json:()=>({scope,title:'阿月',body:'Hi',roleId:'r1',messageId:'m1',preview:true,showName:true,revision:1})},waitUntil:p=>pushTask=p});
  await pushTask;
  assert.equal(shown.length,1);
  assert.equal(shown[0].title,'屁屁机');
  assert.equal(shown[0].options.body,'你收到了一条新消息');

  // pushsubscriptionchange must NOT resubscribe when server reports unsubscribed.
  vapidSubscribed=false;
  let skippedTask;
  listeners.get('pushsubscriptionchange')({
    oldSubscription:{options:{applicationServerKey:new Uint8Array([4,1,2,3])}},
    waitUntil:p=>skippedTask=p,
  });
  await skippedTask;
  assert.equal(fetches.filter(call=>call.url==='/api/push/subscribe').length,0,'must not resubscribe when unsubscribed');

  // pushsubscriptionchange re-reads latest privacy flags before POST (no TOCTOU leak).
  vapidSubscribed=true;
  reduceDuringSubscribe=true;
  let rotateTask;
  listeners.get('pushsubscriptionchange')({
    oldSubscription:{options:{applicationServerKey:new Uint8Array([4,1,2,3])}},
    waitUntil:p=>rotateTask=p,
  });
  await rotateTask;
  const subCall=fetches.find(call=>call.url==='/api/push/subscribe');
  assert.ok(subCall,'pushsubscriptionchange must POST /api/push/subscribe');
  assert.equal(subCall.opts.headers['X-CSRF-Token'],'csrf-123');
  assert.deepEqual(JSON.parse(subCall.opts.body),{
    deviceId:'dev_ios_1',
    preview:false,
    showName:false,
    subscription:{endpoint:'https://web.push.apple.com/rotated',keys:{p256dh:'PUB',auth:'AUTH'}},
  });

  // verifyBinding fetch abort timeout avoids deadlocking serialized queue.
  let hangTask;
  hangStatus=true;
  const timers=[];
  const origSetTimeout=sandbox.setTimeout;
  sandbox.setTimeout=(fn,ms)=>{const id=origSetTimeout(fn,15);timers.push(ms);return id;};
  listeners.get('message')({source:{id:'tab-2',url:'https://pipi.example/'},data:{type:'pipi-bind',scope:'c'.repeat(64)},ports:[{postMessage(){}}],waitUntil:p=>hangTask=p});
  await hangTask;
  assert.ok(timers.includes(5000),'verifyBinding must set a 5s abort timeout');
});
