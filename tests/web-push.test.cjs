// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const http=require('node:http');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const WebPushCrypto=require('../lib/web-push-crypto.cjs');
const WebPush=require('../lib/web-push.cjs');
const {createApp}=require('../server.cjs');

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
  let nextPushStatus=201;
  const pushServer=http.createServer((req,res)=>{
    const chunks=[];
    req.on('data',c=>chunks.push(c));
    req.on('end',()=>{
      const status=typeof nextPushStatus==='function'?nextPushStatus():nextPushStatus;
      received.push({url:req.url,headers:req.headers,body:Buffer.concat(chunks),status});
      res.writeHead(status);
      res.end();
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
      allowedEndpointHosts:['127.0.0.1'],
      allowInsecureEndpoints:true,
      allowPrivateEndpoints:true,
    }
  });
  const addr=await app.listen(0,'127.0.0.1');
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
    body:JSON.stringify({deviceId:'dev_bad_curve',preview:false,subscription:{endpoint:`http://127.0.0.1:${pushPort}/push/bad`,keys:{p256dh:badCurvePub,auth:authSecret}}})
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

  // Subscribe on main test app pointing to fake push server
  const endpoint=`http://127.0.0.1:${pushPort}/push/dev1`;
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
    app.webPush.publishChanges(
      {roles:[{...role,unread:3}],messages:[msg]},
      [{message:msg,previous:null}]
    );
  };

  emitIncoming('m-fg-1','前台时不该推');
  await new Promise(r=>setTimeout(r,120));
  assert.equal(received.length,0,'foreground device should not receive Web Push');

  // Report hidden via sendBeacon-style POST (NO CSRF header, only Cookie + Origin!)
  const visRes=await fetch(base+'/api/direct/visibility',{
    method:'POST',
    headers:{'Content-Type':'text/plain;charset=UTF-8','Origin':base,'Cookie':cookie},
    body:JSON.stringify({deviceId:'dev_test_1',hidden:true})
  });
  assert.equal(visRes.status,204);

  // Emit 3 rapid messages -> coalesced into 1 push with preview=false
  emitIncoming('m-bg-1','第一句');
  emitIncoming('m-bg-2','第二句');
  emitIncoming('m-bg-3','晚安啦，明天见');
  await new Promise(r=>setTimeout(r,140));
  await app.webPush.flush();
  assert.equal(received.length,1);
  assert.equal(received[0].headers['content-encoding'],'aes128gcm');
  assert.equal(received[0].headers['ttl'],'86400');
  assert.equal(received[0].headers['urgency'],'high');
  const authHeader=received[0].headers['authorization'];
  const jwtMatch=authHeader.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(jwtMatch);
  assert.equal(jwtMatch[2],publicKey);
  assert.ok(WebPushCrypto.verifyVapidJwt(jwtMatch[1],publicKey));
  const payload1=JSON.parse(WebPushCrypto.decryptPayload(received[0].body,{uaPublic:uaPub,uaPrivate:uaPriv,auth:authSecret}).toString('utf8'));
  assert.deepEqual(payload1,{title:'阿月',body:'收到 3 条新消息',roleId:role.id});

  // Update preview=true and verify 3 coalesced messages include [3条] + snippet
  const subPreviewRes=await fetch(base+'/api/push/subscribe',{
    method:'POST',
    headers:authedHeaders,
    body:JSON.stringify({deviceId:'dev_test_1',preview:true,subscription:{endpoint,keys:{p256dh:uaPub,auth:authSecret}}})
  });
  assert.equal(subPreviewRes.status,200);
  emitIncoming('m-bg-4','一');
  emitIncoming('m-bg-5','二');
  emitIncoming('m-bg-6','晚安啦，今天聊得很开心！');
  await new Promise(r=>setTimeout(r,140));
  await app.webPush.flush();
  assert.equal(received.length,2);
  const payload2=JSON.parse(WebPushCrypto.decryptPayload(received[1].body,{uaPublic:uaPub,uaPrivate:uaPriv,auth:authSecret}).toString('utf8'));
  assert.deepEqual(payload2,{title:'阿月',body:'[3条] 晚安啦，今天聊得很开心！',roleId:role.id});

  // 500 then 201 retries once
  let calls=0;
  nextPushStatus=()=>++calls===1?500:201;
  emitIncoming('m-retry-1','测试重试');
  await new Promise(r=>setTimeout(r,200));
  await app.webPush.flush();
  assert.equal(received.length,4);
  assert.equal(received[2].status,500);
  assert.equal(received[3].status,201);

  // 410 deletes subscription
  nextPushStatus=410;
  emitIncoming('m-gone-1','订阅已失效');
  await new Promise(r=>setTimeout(r,140));
  await app.webPush.flush();
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM web_push_subscriptions').get().n,0);

  sseAbort.abort();
});

test('public/sw.js handles valid and invalid push payloads safely',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
  const listeners=new Map(),shown=[];
  const sandbox={
    self:{
      location:{origin:'https://pipi.example'},
      addEventListener(name,fn){listeners.set(name,fn);},
      skipWaiting(){},
      clients:{claim(){},matchAll:async()=>[],openWindow:async()=>{}},
      registration:{showNotification:async(title,options)=>{shown.push({title,options});}}
    },
    URL,URLSearchParams,Response,Request,Headers,console,
  };
  vm.runInNewContext(source,sandbox);
  const onPush=listeners.get('push');
  assert.equal(typeof onPush,'function');

  const wait=[];
  onPush({
    data:{json:()=>({title:'阿月',body:'晚安啦',roleId:'role-1'})},
    waitUntil:p=>wait.push(p),
  });
  onPush({
    data:{json:()=>{throw new SyntaxError('bad');}},
    waitUntil:p=>wait.push(p),
  });
  await Promise.all(wait);
  assert.equal(shown.length,2);
  assert.equal(shown[0].title,'阿月');
  assert.equal(shown[0].options.body,'晚安啦');
  assert.equal(shown[0].options.tag,'pipi-role-role-1');
  assert.equal(shown[0].options.data.roleId,'role-1');
  assert.equal(shown[1].title,'屁屁机');
  assert.equal(shown[1].options.body,'收到一条新消息');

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
    api:async url=>{if(url==='/api/push/vapid'){vapidCalled=true;return {publicKey:Buffer.concat([Buffer.from([0x04]),Buffer.alloc(64,1)]).toString('base64url')};}return {subscribed:true};},
    isSessionWritable:()=>true,
    isLocalMode:()=>false,
  });
  pageSandbox.window.PipiPageState.connect({visibleChat:()=>false,openChat:()=>{}});
  const pushPrefs=await pageSandbox.window.PipiChatNotice.setWebPushEnabled(true);
  assert.equal(vapidCalled,true,'PipiPageState.connect must not clobber PipiChatNotice adapter.api');
  assert.equal(pushPrefs.enabled,true);
});
