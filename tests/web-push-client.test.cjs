// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const raw=fs.readFileSync(require.resolve('../public/android-page.js'),'utf8');
const source=raw.slice(0,raw.indexOf('\n(() => {',raw.indexOf('(() => {')+1));
const savedPush='pipi.web-push.v1';
const endpoint='https://web.push.apple.com/fixture';
const turn=()=>new Promise(resolve=>setImmediate(resolve));

function fixture({ready,badge={},api,storage=new Map(),permission='granted',requestPermission,agent='Safari iPhone',protocol='http:'}={}){
  const commands=[],visibility=[],requests=[];
  const subscription={endpoint,keys:{p256dh:'fixture-key',auth:'fixture-auth'},async unsubscribe(){return true;}};
  const registration={pushManager:{async getSubscription(){return subscription;}}};
  const serviceWorker={controller:{postMessage(value){commands.push(JSON.parse(JSON.stringify(value)));}},ready:ready||Promise.resolve(registration)};
  const navigator={userAgent:agent,serviceWorker,...badge};
  const windowEvents=new Map();
  const window={isSecureContext:true,location:{protocol},PushManager:function(){},
    Notification:Object.assign(function(){},{permission,requestPermission}),
    addEventListener(name,fn){windowEvents.set(name,fn);}};
  const document={hidden:false,title:'屁屁机',addEventListener(){}};
  const localStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)};
  const fetch=async(path,options)=>{visibility.push({path,...JSON.parse(options.body)});return {ok:true};};
  const context={window,navigator,document,localStorage,fetch,clearTimeout,atob,console:{warn(){}}};
  vm.runInNewContext(source,context);
  const client=window.PipiChatNotice;
  client.connect({isSessionWritable:()=>true,api:async(path,body)=>{
    if(path.startsWith('/api/push/vapid?'))return {publicKey:'AQID',subscribed:true};
    requests.push({path,preview:body?.preview});
    const result=api?await api(path,body):{sent:true};
    return path==='/api/push/subscribe'&&result.sent?{subscribed:true,preview:body.preview,showName:body.showName}:result;
  }});
  return {client,windowEvents,serviceWorker,commands,visibility,requests,storage,navigator,registration,context};
}
const enabled=()=>new Map([[savedPush,JSON.stringify({enabled:true,endpoint})]]);
const unread=count=>({roles:[{id:'a',unread:count}],messages:[]});

test('visibility registers independent page ids; pagehide closes only its own tab',()=>{
  const storage=new Map(),a=fixture({storage}),b=fixture({storage});
  a.windowEvents.get('focus')();
  b.windowEvents.get('focus')();
  b.windowEvents.get('pagehide')();
  assert.equal(a.visibility[0].path,'/api/direct/visibility');
  assert.equal(a.visibility[0].deviceId,b.visibility[0].deviceId);
  assert.notEqual(a.visibility[0].tabId,b.visibility[0].tabId);
  assert.match(b.visibility[0].tabId,/^tab_[a-f0-9]{24}$/);
  assert.deepEqual(b.visibility[1],{...b.visibility[0],hidden:true,closed:true});
  assert.ok([...storage.values()].every(value=>!value.includes(b.visibility[0].tabId)));
});

test('read marks and logout order cannot let an old page badge overwrite the newest count',async()=>{
  const gate=Promise.withResolvers(),badges=[];
  const f=fixture({badge:{
    async setAppBadge(value){await gate.promise;badges.push(value);},
    async clearAppBadge(){badges.push(0);},
  }});
  f.client.syncAppBadge(unread(7));
  await turn();
  f.client.navigated('role-a');
  f.client.syncAppBadge(unread(0));
  f.client.clear({clearDelivered:true});
  assert.deepEqual(f.commands,[{type:'pipi-clear-notifications',roleId:'role-a'},{type:'pipi-clear-all-notifications',clearBadge:true}]);
  gate.resolve();
  await turn();
  assert.deepEqual(badges,[7,0]);
  f.client.rebase(unread(2));
  await turn();
  assert.deepEqual(badges,[7,0,2]);
  assert.equal(f.commands.length,2,'ordinary reconnect rebase must not clear delivered notifications');
});

test('role cleanup uses the ready worker without a controller and drops stale messages on session change',async()=>{
  const gate=Promise.withResolvers();
  const f=fixture({ready:gate.promise});
  f.serviceWorker.controller=null;
  f.client.navigated('previous-role');
  f.client.clear({clearDelivered:true});
  f.client.navigated('restored-role');
  gate.resolve({active:{postMessage:value=>f.commands.push(JSON.parse(JSON.stringify(value)))}});
  await turn();
  assert.deepEqual(f.commands,[{type:'pipi-clear-all-notifications',clearBadge:true},{type:'pipi-clear-notifications',roleId:'restored-role'}]);
});

test('Badging methods are independent and a synchronous update error does not cache a stale count',async()=>{
  let attempts=0,cleared=0;
  const f=fixture({badge:{clearAppBadge(){cleared++;}}});
  f.client.syncAppBadge(unread(0));
  await turn();
  assert.equal(cleared,1);
  const withSet=fixture({badge:{setAppBadge(){if(++attempts===1)throw Error('interrupted');}}});
  withSet.client.syncAppBadge(unread(4));
  await turn();
  withSet.client.syncAppBadge(unread(4));
  await turn();
  withSet.client.syncAppBadge(unread(4));
  await turn();
  assert.equal(attempts,2,'retry once after failure and deduplicate only successful updates');
});

test('the test notification cannot use a stored preview when the forced sync fails',async()=>{
  const f=fixture({storage:enabled(),api:async path=>{
    assert.equal(path,'/api/push/subscribe');
    throw Error('无法更新锁屏预览');
  }});
  await assert.rejects(f.client.sendWebPushTest(),/无法更新锁屏预览/);
  assert.deepEqual(f.requests,[{path:'/api/push/subscribe',preview:false}]);
});

test('a newer preview waits behind an in-flight enable, and the test uses the current setting',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const f=fixture({storage:enabled(),api:async(path,body)=>{
    if(path==='/api/push/subscribe'&&body.preview){started.resolve();await gate.promise;}
    return {sent:true};
  }});
  f.client.setWebPreview(true);
  await started.promise;
  f.client.setWebPreview(false);
  assert.deepEqual(f.requests.map(call=>call.preview),[true]);
  gate.resolve();
  await f.client.sendWebPushTest();
  assert.deepEqual(f.requests.map(call=>[call.path,call.preview]),[
    ['/api/push/subscribe',true],['/api/push/subscribe',false],['/api/push/subscribe',false],['/api/push/test',undefined],
  ]);
  assert.equal(f.client.webPreferences().preview,false);
});

test('turning notifications off invalidates in-flight subscription and pending test operations',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const f=fixture({storage:enabled(),api:async path=>{
    if(path==='/api/push/subscribe'){started.resolve();await gate.promise;}
    return {sent:true};
  }});
  const pending=f.client.sendWebPushTest();
  await started.promise;
  const disabling=f.client.setWebPushEnabled(false);
  assert.equal(f.client.webPushPreferences().enabled,false);
  gate.resolve();
  await assert.rejects(pending,/设置已更改/);
  await disabling;
  assert.deepEqual(f.requests.map(call=>call.path),['/api/push/subscribe','/api/push/unsubscribe']);
  assert.equal(JSON.parse(f.storage.get(savedPush)).enabled,false);
});

test('the notification permission request starts in the click and cannot enable after a later off action',async()=>{
  const gate=Promise.withResolvers();
  let asked=false;
  const f=fixture({permission:'default',requestPermission(){asked=true;return gate.promise;}});
  const enabling=f.client.setWebPushEnabled(true);
  assert.equal(asked,true);
  await f.client.setWebPushEnabled(false);
  gate.resolve('granted');
  assert.equal((await enabling).enabled,false);
  assert.deepEqual(f.requests.map(call=>call.path),['/api/push/unsubscribe']);
});

test('iOS browser identification distinguishes secure loopback and an actual HTTPS address',()=>{
  const chrome=fixture({agent:'iPhone CriOS/158',protocol:'http:'}).client.webPushPreferences();
  assert.equal(chrome.iosOtherBrowser,true);
  assert.equal(chrome.secure,true);
  assert.equal(chrome.https,false);
  const safari=fixture({protocol:'https:'}).client.webPushPreferences();
  assert.equal(safari.iosSafari,true);
  assert.equal(safari.iosOtherBrowser,false);
  assert.equal(safari.https,true);
});

test('privacy changes restrict delivery locally before a slow server, remain pending on failure and can be retried',async()=>{
  const memory=enabled(), gate=Promise.withResolvers(),started=Promise.withResolvers();
  let slow=false;
  const f=fixture({storage:memory,api:async(path,body)=>{
    if(slow){started.resolve();await gate.promise;}
    return {subscribed:true,showName:body.showName,preview:body.preview};
  }});
  await f.client.setWebPrivacy('showName',true);
  assert.equal(f.client.webPreferences().showName,true);
  assert.equal(f.client.webPreferences().preview,false);
  assert.equal(f.commands.at(-1).showName,true);
  slow=true;
  const pending=f.client.setWebPrivacy('showName',false);
  await started.promise;
  assert.equal(f.commands.at(-1).showName,false);
  assert.equal(f.client.webPushPreferences().privacyPending,true);
  gate.reject(Error('网络不可用'));
  await assert.rejects(pending,/网络不可用/);
  assert.equal(f.client.webPreferences().showName,false);
  assert.equal(f.client.webPushPreferences().privacyPending,true);
  slow=false;
  await f.client.syncWebPush({force:true,strict:true});
  assert.equal(f.client.webPushPreferences().privacyPending,false);
});
test('a stale push server cannot silently enable a name or clear the warning',async()=>{
  const f=fixture({storage:enabled(),api:async()=>({subscribed:true,preview:true})});
  await assert.rejects(f.client.setWebPrivacy('preview',true),/未确认/);
  assert.equal(f.commands.at(-1).preview,false);
  assert.equal(f.client.webPushPreferences().privacyPending,true);
});
test('failed browser and server unsubscribe leave a retryable warning',async()=>{
  const f=fixture({storage:enabled(),api:async()=>{throw Error('offline');}});
  f.registration.pushManager.getSubscription=async()=>({unsubscribe:async()=>false});
  await assert.rejects(f.client.setWebPushEnabled(false),/仍可能收到/);
  assert.equal(f.client.webPushPreferences().stopPending,true);
  f.registration.pushManager.getSubscription=async()=>null;
  await f.client.setWebPushEnabled(false);
  assert.equal(f.client.webPushPreferences().stopPending,false);
});

test('the page binds badge snapshots to the session and rechecks them on focus',()=>{
  const f=fixture(),scope='a'.repeat(64);
  f.client.connect({sessionScope:()=>scope});
  f.client.syncAppBadge({...unread(3),revision:8});
  f.client.syncAppBadge({...unread(0),revision:9});
  f.client.syncAppBadge({...unread(3),revision:8});
  f.windowEvents.get('focus')();
  assert.deepEqual(f.commands,[
    {type:'pipi-badge',scope,revision:8,count:3,unread:['a']},
    {type:'pipi-badge',scope,revision:9,count:0,unread:[]},
    {type:'pipi-badge',scope,revision:9,count:0,unread:[]},
  ]);
});
test('blur reports notification visibility without interrupting the model and a focused tab renews its lease',()=>{
  const f=fixture();
  const timers=[];
  f.context.window.setTimeout=(fn,delay)=>{timers.push({fn,delay});return 1;};
  f.windowEvents.get('blur')();
  assert.equal(f.visibility[0].focusOnly,true);
  assert.equal(f.visibility[0].hidden,true);
  assert.equal(timers.length,0);
  f.windowEvents.get('focus')();
  assert.equal(timers[0].delay,30000);
  timers[0].fn();
  assert.equal(f.visibility[2].tabId,f.visibility[0].tabId);
  assert.equal(f.visibility[2].hidden,false);
});
test('expired endpoints and rotated server keys renew without requesting permission again',async()=>{
  for(const reason of ['key','expired','missing','valid']){
    const f=fixture({storage:enabled()});
    const calls=[];
    const old=await f.registration.pushManager.getSubscription();
    old.options={applicationServerKey:new Uint8Array(reason==='key'?[9,9,9]:[1,2,3]).buffer};
    old.expirationTime=reason==='expired'?Date.now()-1:null;
    old.unsubscribe=async()=>{calls.push('unsubscribe');return true;};
    f.registration.pushManager.subscribe=async options=>{
      calls.push('renew');assert.deepEqual([...options.applicationServerKey],[1,2,3]);
      return {...old,endpoint:endpoint+'/new'};
    };
    f.client.connect({api:async(path,body)=>{
      if(path.startsWith('/api/push/vapid?deviceId='))return {subscribed:reason!=='missing',publicKey:'AQID'};
      assert.equal(path,'/api/push/subscribe');
      calls.push(body.subscription.endpoint);
      return {subscribed:true,preview:false,showName:false};
    }});
    await f.client.syncWebPush({force:true,strict:true});
    assert.deepEqual(calls,reason==='valid'?[endpoint]:['unsubscribe','renew',endpoint+'/new']);
    assert.equal(f.client.webPushPreferences().enabled,true);
  }
});

test('unified switch prioritizes Push, keeps old push-only privacy, and stops both routes',async()=>{
  for(const old of [false,true]){
    const f=fixture({agent:'Chrome',storage:old?enabled():new Map()});
    await f.client.setWebNotifications(true);
    assert.ok(f.client.webPushPreferences().enabled);
    assert.equal(f.requests[0].preview,!old);
    assert.equal(f.commands.at(-1).showName,!old);
    await f.client.setWebPrivacy('details',false);
    assert.equal(f.commands.at(-1).showName,false);assert.equal(f.commands.at(-1).preview,false);
    await f.client.setWebNotifications(false);
    assert.equal(f.client.webPreferences().enabled,false);assert.equal(f.client.webPushPreferences().enabled,false);
    assert.equal(f.requests.at(-1).path,'/api/push/unsubscribe');
  }
});
test('failed subscription retains only desktop fallback and cannot leak a stale subscription',async()=>{
  const f=fixture({agent:'Chrome',api:async path=>{if(path==='/api/push/subscribe')throw Error('offline');return {};}});
  await assert.rejects(f.client.setWebNotifications(true),/网页打开时/);
  assert.ok(f.client.webPreferences().enabled);assert.equal(f.client.webPushPreferences().enabled,false);
  assert.equal(f.requests.at(-1).path,'/api/push/unsubscribe');
});

test('privacy narrowed during first subscription is confirmed before the worker can show details',async()=>{
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const f=fixture({agent:'Chrome',api:async(path,body)=>{
    if(body.preview){started.resolve();await gate.promise;}
    return {sent:true};
  }});
  const enabling=f.client.setWebNotifications(true);
  await started.promise;
  await f.client.setWebPrivacy('details',false);
  gate.resolve();await enabling;
  assert.deepEqual(f.requests.map(r=>r.preview),[true,false]);
  assert.ok(f.commands.every(row=>!row.showName&&!row.preview));
  assert.equal(f.client.webPreferences().showName,false);
});
