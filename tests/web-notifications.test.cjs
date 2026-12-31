// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const all=fs.readFileSync(path.join(__dirname,'../public/android-page.js'),'utf8'),source=all.slice(0,all.indexOf('\n(() => {',all.indexOf('(() => {')+1));
const preferenceKey='pipi.web-notify.v1',lastKey='pipi.web-notify.last';
function emitter(){const callbacks=new Map();return {addEventListener(name,fn){if(!callbacks.has(name))callbacks.set(name,[]);callbacks.get(name).push(fn);},emit(name){for(const fn of callbacks.get(name)||[])fn();}};}
function element(){return {dataset:{},children:[],style:{setProperty(){},removeProperty(){}},classList:{contains:()=>false},append(...children){this.children.push(...children);},setAttribute(){},remove(){this.removed=true;},querySelector:()=>null,addEventListener(){}};}
function fixture(options={}){
  const storage=options.storage||new Map(),writes=[],desktop=[],sw=[],warnings=[],errors=[],opens=[],shell=element(),window=emitter(),document=Object.assign(emitter(),{hidden:options.hidden!==false,title:'屁屁机',createElement:element,querySelector:()=>shell});
  let focused=options.focused===true,current='one',permissionCalls=0,now=1;
  if(!options.legacyFocus)document.hasFocus=()=>focused;
  class Notification {static permission=options.permission||'granted';static requestPermission(){permissionCalls++;if(options.requestPermission)return options.requestPermission(Notification);Notification.permission=options.permissionResult||'granted';return Promise.resolve(Notification.permission);}constructor(title,opts){options.construct?.();this.title=title;this.options=opts;desktop.push(this);}close(){this.closed=true;}}
  window.isSecureContext=options.secure!==false;
  if(options.notification!==false)window.Notification=Notification;
  window.focus=()=>{focused=true;window.emit('focus');};
  window.PipiPageState={openChat:roleId=>{opens.push(roleId);return true;}};
  const navigator={userAgent:options.native?'Chrome PipiPhoneAndroid/1.0':'Chrome'};
  if(options.serviceWorker)navigator.serviceWorker=options.serviceWorker;if(options.locks)navigator.locks=options.locks;
  const context={window,document,navigator,indexedDB:options.indexedDB,localStorage:{getItem:key=>storage.get(key)||null,setItem(key,value){if(options.quota)throw Error('quota');writes.push({key,value});storage.set(key,value);},removeItem:key=>storage.delete(key)},console:{warn:(...args)=>warnings.push(args),error:(...args)=>errors.push(args)},setTimeout:()=>1,clearTimeout(){}};
  vm.runInNewContext(source,context);const api=window.PipiChatNotice;api.connect({visibleChat:roleId=>current===roleId,openChat:roleId=>{opens.push(roleId);return true;}});
  function state(unread=1,roles=[{id:'one',name:'好友一',remark:'备注一',unread}]){return {messages:[],roles,settings:{modules:{outreach:{quietHoursEnabled:true,quietStart:'00:00',quietEnd:'23:59'}}}};}
  function deliver(id='new',changes={}){const base=state(changes.unread??1,changes.roles);const next={...base,messages:[{id,roleId:changes.roleId||'one',sender:'assistant',status:'sent',createdAt:now++,type:'text',content:'消息正文',...changes.message}]};api.observeState(base,next);return next;}
  return {api,window,document,storage,writes,desktop,sw,warnings,errors,opens,shell,Notification,deliver,state,focus:value=>{focused=value;},current:value=>{current=value;},get permissionCalls(){return permissionCalls;}};
}
const tick=async()=>{for(let i=0;i<60;i++)await Promise.resolve();};
function atomicDatabase(){
  const rows=new Map();let tail=Promise.resolve(),opens=0,created=false;
  const indexedDB={open(){
    opens++;const request={},database={createObjectStore(){created=true;},close(){},transaction(){
      const transaction={error:null,objectStore:()=>({get(key){const reading={};reads.push({key,reading});return reading;},put(value,key){rows.set(key,structuredClone(value));}}),abort(){transaction.error=Error('aborted');transaction.onabort?.();}},reads=[];
      tail=tail.then(async()=>{await Promise.resolve();for(const {key,reading}of reads){reading.result=structuredClone(rows.get(key));reading.onsuccess();}transaction.oncomplete();});return transaction;
    }};
    queueMicrotask(()=>{request.result=database;if(!created)request.onupgradeneeded();request.onsuccess();});return request;
  }};
  return {indexedDB,rows,get opens(){return opens;}};
}

test('web notifications default to details but stay disabled and never write storage before the user enables them',async()=>{
  const f=fixture();assert.equal(f.api.webPreferences().enabled,false);assert.equal(f.api.webPreferences().preview,true);f.api.setWebPreview(true);await f.api.setWebEnabled(false);f.deliver();assert.equal(f.document.title,'【1条新消息】屁屁机');assert.equal(f.desktop.length,0);assert.equal(f.storage.size,0);assert.equal(f.writes.length,0);
});

test('web permission is requested synchronously inside the enabling click and preference changes round-trip',async()=>{
  const f=fixture({permission:'default'}),result=f.api.setWebEnabled(true);assert.equal(f.permissionCalls,1);assert.equal(f.storage.size,0);assert.equal((await result).enabled,true);assert.equal(f.api.webPreferences().preview,true);
  assert.equal(f.api.setWebPreview(true).preview,true);assert.equal((await f.api.setWebEnabled(false)).enabled,false);assert.equal(f.api.setWebPreview(false).preview,true);assert.equal(f.permissionCalls,1);
});

test('web hidden delivery includes the current chat, defaults to sender and preview and focuses the existing opener',async()=>{
  const f=fixture();await f.api.setWebEnabled(true);f.deliver();await tick();assert.equal(f.desktop.length,1);assert.equal(f.desktop[0].title,'备注一');assert.equal(f.desktop[0].options.body,'消息正文');assert.equal(f.desktop[0].options.tag,'pipi-role-one');assert.equal(f.desktop[0].options.renotify,true);assert.equal(f.desktop[0].options.data.roleId,'one');f.document.hidden=false;f.desktop[0].onclick();assert.deepEqual(f.opens,['one']);assert.equal(f.document.title,'屁屁机');assert.equal(f.desktop[0].closed,true);
});

test('web blurred current conversation notifies even after its server unread count was already cleared',async()=>{
  const f=fixture({hidden:false});await f.api.setWebEnabled(true);f.deliver('first',{unread:0});assert.equal(f.document.title,'【1条新消息】屁屁机');f.deliver('second',{unread:0});assert.equal(f.document.title,'【2条新消息】屁屁机');await tick();assert.equal(f.desktop.length,2);
  f.deliver('server-counted',{unread:3});assert.equal(f.document.title,'【3条新消息】屁屁机');f.focus(true);f.window.emit('focus');assert.equal(f.document.title,'屁屁机');
});

test('web foreground focus uses the existing banner and suppresses desktop notifications for both current and other chats',async()=>{
  const f=fixture({hidden:false,focused:true});await f.api.setWebEnabled(true);f.deliver('current');assert.equal(f.desktop.length,0);assert.equal(f.shell.children.length,0);
  f.current('other');f.deliver('other');assert.equal(f.desktop.length,0);assert.equal(f.shell.children.length,1);assert.equal(f.shell.children[0].className,'android-chat-notice');f.focus(false);f.window.emit('blur');assert.equal(f.shell.children[0].removed,true);
});
test('background delivery keeps the latest message of each friend in a batch, including simultaneous arrivals',async()=>{
  const f=fixture();await f.api.setWebEnabled(true);
  const base=f.state(1,[{id:'one',name:'甲',unread:2},{id:'two',name:'乙',unread:1},{id:'three',name:'丙',unread:1,muted:true}]);
  const messages=['one','two','one','three'].map((roleId,i)=>({roleId,id:'batch-'+i,createdAt:10,status:'sent',sender:'assistant',type:'text',content:'文本'+i}));
  const next={...base,messages};f.api.observeState(base,next);await tick();
  assert.deepEqual(f.desktop.map(row=>row.options.tag).sort(),['pipi-role-one','pipi-role-two']);
  assert.deepEqual(f.writes.filter(write=>write.key===lastKey).map(write=>write.value).sort(),['batch-1','batch-2']);
  f.api.observeState(next,next);await tick();assert.equal(f.desktop.length,2);
});

test('web notifications share a synchronous message receipt across tabs while each tab keeps its unread title',async()=>{
  const storage=new Map([[preferenceKey,JSON.stringify({enabled:true,preview:false})]]),a=fixture({storage}),b=fixture({storage});a.deliver('same-message');b.deliver('same-message');await tick();assert.equal(a.desktop.length+b.desktop.length,1);assert.equal(storage.get(lastKey),'same-message');assert.equal(a.document.title,'【1条新消息】屁屁机');assert.equal(b.document.title,'【1条新消息】屁屁机');
});
test('an atomic IndexedDB receipt deduplicates concurrent tabs without Web Locks, including interleaved different messages',async()=>{
  const db=atomicDatabase(),storage=new Map([[preferenceKey,JSON.stringify({enabled:true,preview:false})]]),a=fixture({storage,indexedDB:db.indexedDB}),b=fixture({storage,indexedDB:db.indexedDB});
  a.deliver('same');b.deliver('different');b.deliver('same');await tick();assert.equal(a.desktop.length+b.desktop.length,2);assert.deepEqual(db.rows.get('recent'),['same','different']);
  const disabledDb=atomicDatabase(),disabled=fixture({indexedDB:disabledDb.indexedDB});disabled.deliver();await tick();assert.equal(disabledDb.opens,0);assert.equal(disabled.storage.size,0);
});
test('web notifications use one atomic transaction without a second Web Locks dependency',async()=>{
  const locks={request(){assert.fail('The atomic IndexedDB claim must not acquire a second lock');}},db=atomicDatabase(),storage=new Map([[preferenceKey,JSON.stringify({enabled:true,preview:false})]]),a=fixture({storage,indexedDB:db.indexedDB,locks}),b=fixture({storage,indexedDB:db.indexedDB,locks});a.deliver('same');b.deliver('same');await tick();assert.equal(a.desktop.length+b.desktop.length,1);assert.equal(db.rows.get('recent').length,1);
});

test('temporary receipt-storage and last-marker failures do not silence an otherwise available desktop notification',async()=>{
  const db=atomicDatabase();let first=true;const indexedDB={open(...args){if(first){first=false;throw Error('temporary storage failure');}return db.indexedDB.open(...args);}},f=fixture({indexedDB});await f.api.setWebEnabled(true);f.deliver('first');await tick();assert.equal(f.desktop.length,1);assert.equal(f.warnings.length,1);f.deliver('second');await tick();assert.equal(f.desktop.length,2);
  const storage=new Map([[preferenceKey,JSON.stringify({enabled:true,preview:false})]]),full=fixture({storage,indexedDB:db.indexedDB,quota:true});full.deliver('full-storage');await tick();assert.equal(full.desktop.length,1);assert.equal(full.warnings.length,1);
});
test('failed desktop construction releases its receipt so another tab can deliver that same message later',async()=>{
  const db=atomicDatabase(),storage=new Map([[preferenceKey,JSON.stringify({enabled:true,preview:false})]]),a=fixture({storage,indexedDB:db.indexedDB,construct(){throw Error('desktop temporarily unavailable');}}),b=fixture({storage,indexedDB:db.indexedDB});a.deliver('retryable');await tick();assert.equal(a.desktop.length,0);assert.equal(a.errors.length,1);assert.equal(storage.has(lastKey),false);assert.deepEqual(db.rows.get('recent'),[]);
  b.deliver('retryable');await tick();assert.equal(b.desktop.length,1);assert.equal(storage.get(lastKey),'retryable');
});
test('a preview preference changed in another tab is re-read immediately before delayed worker delivery',async()=>{
  let ready;const shown=[],db=atomicDatabase(),storage=new Map([[preferenceKey,JSON.stringify({enabled:true,preview:true})]]),a=fixture({storage,indexedDB:db.indexedDB,serviceWorker:{controller:{},ready:new Promise(resolve=>{ready=resolve;})}}),b=fixture({storage,indexedDB:db.indexedDB});a.deliver('private',{message:{content:'正文不能在关闭预览后泄漏'}});await tick();b.api.setWebPreview(false);ready({showNotification:async(title,options)=>shown.push({title,options})});await tick();assert.equal(shown.length,1);assert.equal(shown[0].options.body,'你收到了一条新消息');assert.doesNotMatch(JSON.stringify(shown),/正文不能/);
});

test('web notifications prefer a controlled service worker with stable role routing and respect preview privacy',async()=>{
  const shown=[],serviceWorker={controller:{},ready:Promise.resolve({showNotification:async(title,options)=>shown.push({title,options})})},f=fixture({serviceWorker});await f.api.setWebEnabled(true);f.api.setWebPreview(true);f.deliver('with-preview',{message:{content:'实际正文'}});await tick();assert.equal(shown.length,1);assert.equal(shown[0].options.body,'实际正文');assert.equal(shown[0].options.icon,'/icons/pipi-192.png');assert.equal(shown[0].options.badge,'/icons/pipi-192.png');assert.equal(shown[0].options.data.roleId,'one');assert.equal(f.desktop.length,0);
  f.api.setWebPreview(false);f.deliver('without-preview',{message:{type:'voice',content:'内部音频地址'}});await tick();assert.equal(shown[1].options.body,'你收到了一条新消息');
});

test('web notifications fall back to the constructor without a controller and expose failed worker delivery',async()=>{
  for(const controller of [null,{}]){const serviceWorker={controller,ready:controller?Promise.reject(Error('worker unavailable')):new Promise(()=>{})},f=fixture({serviceWorker});await f.api.setWebEnabled(true);f.deliver();await tick();assert.equal(f.desktop.length,1);assert.equal(f.warnings.length,controller?1:0);}
});

test('web denied, unsupported and insecure permission paths keep a real title reminder without requesting permission',async()=>{
  for(const options of [{permission:'denied'},{notification:false},{secure:false,permission:'default'}]){const f=fixture(options);await f.api.setWebEnabled(true);f.deliver();assert.equal(f.api.webPreferences().enabled,false);assert.equal(f.permissionCalls,0);assert.equal(f.desktop.length,0);assert.equal(f.document.title,'【1条新消息】屁屁机');assert.equal(f.storage.has(lastKey),false);}
});

test('native notifications never call browser APIs, write web preferences or modify the document title',async()=>{
  const f=fixture({native:true});Object.defineProperty(f.window,'Notification',{get(){assert.fail('native touched Notification API');}});await f.api.setWebEnabled(true);f.api.setWebPreview(true);f.deliver();assert.equal(f.document.title,'屁屁机');assert.equal(f.writes.length,0);f.document.hidden=false;f.focus(true);f.window.emit('focus');f.document.emit('visibilitychange');assert.equal(f.writes.length,0);
});

test('web notification exclusion keeps muted, blocked, deleted, seen, initial and older messages silent',async()=>{
  for(const extra of [{muted:true},{deleted:true},{permissions:{blocked:true}}]){const f=fixture();await f.api.setWebEnabled(true);f.deliver('restricted',{roles:[{id:'one',name:'一',unread:1,...extra}]});assert.equal(f.desktop.length,0);assert.equal(f.document.title,'屁屁机');}
  const f=fixture();await f.api.setWebEnabled(true);const imported=f.deliver('live');await tick();f.api.observeState(null,imported);f.api.observeState(imported,imported);assert.equal(f.desktop.length,1);f.deliver('older',{message:{createdAt:0}});assert.equal(f.desktop.length,1);
});

test('web focusing, disabling or hiding previews cancels pending worker permission without leaking late content',async()=>{
  for(const change of ['focus','disable','preview']){let ready;const serviceWorker={controller:{},ready:new Promise(resolve=>{ready=resolve;})},shown=[],f=fixture({serviceWorker,hidden:false});await f.api.setWebEnabled(true);f.api.setWebPreview(true);f.deliver();if(change==='focus'){f.focus(true);f.window.emit('focus');}if(change==='disable')await f.api.setWebEnabled(false);if(change==='preview')f.api.setWebPreview(false);ready({showNotification:async(...args)=>shown.push(args)});await tick();assert.equal(shown.length,0,change);assert.equal(f.desktop.length,0,change);}
});

test('web sandbox accepts missing focus and Notification APIs and storage write failures stay visible',async()=>{
  const legacy=fixture({legacyFocus:true,notification:false,hidden:false});legacy.current('other');legacy.deliver();assert.equal(legacy.shell.children.length,1);assert.equal(legacy.storage.size,0);
  const full=fixture({quota:true});await assert.rejects(full.api.setWebEnabled(true),/quota/);assert.equal(full.desktop.length,0);
});

test('desktop notification title and body require independent choices',async()=>{
  for(const showName of [false,true])for(const preview of [false,true]){
    const f=fixture();await f.api.setWebEnabled(true);
    await f.api.setWebPrivacy('showName',showName);await f.api.setWebPrivacy('preview',preview);
    f.deliver();await tick();
    assert.equal(f.desktop[0].title,showName?'备注一':'屁屁机');
    assert.equal(f.desktop[0].options.body,preview?'消息正文':'你收到了一条新消息');
  }
});

test('a burst in the same chat gives one compact, single-line notification for the newest message',async()=>{
  const f=fixture();
  await f.api.setWebEnabled(true);await f.api.setWebPrivacy('preview',true);
  const base=f.state(2),messages=['第二条\n  最新内容','第一条'].map((content,i)=>({id:'b'+i,roleId:'one',sender:'assistant',status:'sent',createdAt:3-i,type:'text',content}));
  f.api.observeState(base,{...base,messages});await tick();
  assert.equal(f.desktop.length,1);
  assert.equal(f.desktop[0].options.body,'[2条] 第二条 最新内容');
  assert.equal(f.desktop[0].options.data.messageId,'b0');
});
test('preview truncation keeps the last emoji intact and blank messages have a fallback',async()=>{
  const f=fixture();await f.api.setWebEnabled(true);await f.api.setWebPrivacy('preview',true);
  f.deliver('long',{message:{content:'啊'.repeat(99)+'🌸'.repeat(100)}});await tick();
  assert.equal(f.desktop[0].options.body,'啊'.repeat(99)+'🌸…');
  f.deliver('empty',{message:{content:'   \n   '}});await tick();
  assert.equal(f.desktop[1].options.body,'你收到了一条新消息');
});
test('desktop fallback closes a visible private preview on hiding previews or reading that chat',async()=>{
  const f=fixture();await f.api.setWebEnabled(true);await f.api.setWebPrivacy('preview',true);
  f.deliver();await tick();await f.api.setWebPrivacy('preview',false);
  assert.equal(f.desktop[0].closed,true);
  f.deliver('again');await tick();f.api.navigated('one');assert.equal(f.desktop[1].closed,true);
});
test('two pending notifications for the same chat do not flash the older message',async()=>{
  let ready;const shown=[],serviceWorker={controller:{},ready:new Promise(resolve=>{ready=resolve;})};
  const f=fixture({serviceWorker});await f.api.setWebEnabled(true);
  f.deliver('older');await tick();f.deliver('latest');await tick();
  ready({showNotification:async(_title,options)=>shown.push(options.data.messageId)});await tick();
  assert.deepEqual(shown,['latest']);
});

test('legacy privacy combinations survive enabling and only a deliberate detail toggle changes both fields',async()=>{
  for(const saved of [{showName:false,showBody:false},{showName:true,preview:false},{showName:false,preview:true},{preview:true},true]){
    const f=fixture({storage:new Map([[preferenceKey,JSON.stringify(saved)]])});
    await f.api.setWebNotifications(true);
    assert.equal(f.api.webPreferences().showName,saved.showName===true);
    assert.equal(f.api.webPreferences().preview,saved.preview===true);
    for(const on of [false,true]){
      await f.api.setWebPrivacy('details',on);
      const prefs=f.api.webPreferences();assert.equal(prefs.showName,on);assert.equal(prefs.preview,on);
    }
  }
});
test('desktop avatars are limited to same-origin media with details enabled',async()=>{
  const media='/api/media/'+'a'.repeat(64)+'.jpg';
  for(const avatar of [media,'https://example.org'+media,'//example.org'+media,media+'?leak',null]){
    const f=fixture();await f.api.setWebNotifications(true);
    const roles=[{id:'one',name:'名字',remark:'备注',unread:1,avatar}];
    f.deliver('first',{roles});await tick();
    assert.equal(f.desktop[0].options.icon,avatar===media?media:'/icons/pipi-192.png');
    await f.api.setWebPrivacy('details',false);f.deliver('next',{roles});await tick();
    assert.equal(f.desktop[1].options.icon,'/icons/pipi-192.png');
    assert.equal(f.desktop[1].options.body,'你收到了一条新消息');assert.equal(f.desktop[1].title,'屁屁机');
  }
});

test('hidden tab closes stale desktop card when read on another device, and voice never leaks transcript',async()=>{
  const f=fixture();await f.api.setWebEnabled(true);await f.api.setWebPrivacy('details',true);
  f.deliver('v-msg',{message:{type:'voice',content:'私密语音内容',meta:{transcript:'私密语音转文字'}}});await tick();
  assert.equal(f.desktop.length,1);
  assert.equal(f.desktop[0].options.body,'[语音]');
  assert.doesNotMatch(JSON.stringify(f.desktop[0].options),/私密语音/);
  f.api.observeState(f.state(1),f.state(0));
  assert.equal(f.desktop[0].closed,true);
});

test('native Android reports visibility once session is writable without touching localStorage',async()=>{
  const f=fixture({native:true});
  f.api.connect({isSessionWritable:()=>true,isLocalMode:()=>false});
  f.api.reportVisibility(true);
  assert.equal(f.writes.length,0);
});
