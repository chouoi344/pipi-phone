// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../public/android-page.js'),'utf8'),key='pipi.android-page.v1',scope='a'.repeat(64);
class Element {
  constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.parentElement=null;this.properties=new Map();this.classes=new Set();this.scrollTop=0;this.scrollLeft=0;this.style={setProperty:(key,value)=>this.properties.set(key,value),removeProperty:key=>this.properties.delete(key)};this.classList={add:value=>this.classes.add(value),remove:value=>this.classes.delete(value),contains:value=>this.classes.has(value)};}
  get isConnected(){return this.parentElement!==null;}
  setPointerCapture(id){this.pointerId=id;}
  hasPointerCapture(id){return this.pointerId===id;}
  releasePointerCapture(){delete this.pointerId;}
  addEventListener(type,handler){this['on'+type]=handler;}
  focus(){this.focused=true;}
  append(...nodes){for(const node of nodes){node.parentElement=this;this.children.push(node);}}
  before(node){const parent=this.parentElement;node.parentElement=parent;parent.children.splice(parent.children.indexOf(this),0,node);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}
  setAttribute(key,value){this.attributes[key]=value;}
  removeAttribute(key){delete this.attributes[key];}
  querySelectorAll(){return [];}
  querySelector(selector){return this.children.find(node=>selector==='img'&&node.tagName==='IMG')||null;}
  cloneNode(){const clone=new Element(this.tagName);clone.dataset={...this.dataset};clone.className=this.className;return clone;}
}
function fixture(options={}){
  const cache=options.cache||new Map(),saves=[],storage=options.storage||new Map(),events={},shell=new Element(),view=new Element(),messages=[],warnings=[];const listen=(name,fn)=>{const old=events[name];events[name]=old?()=>{old();fn();}:fn;};
  shell.append(view);view.dataset.route='chat';const document={documentElement:{dataset:{}},hidden:false,createElement:tag=>{const node=new Element(tag);if(options.avatarImage&&tag==='span')node.querySelector=selector=>selector==='img'?options.avatarImage:null;return node;},getElementById:()=>view,querySelector:()=>shell,addEventListener:listen};
  const prompts=[],captureNodes=[],previews=new Map(),bridgeCalls=[];let previewRequests=0;const window={dispatchEvent:event=>events[event.type]?.(event),PipiLocalCache:{saveUi:async(id,value)=>{if(options.full)throw Error('quota');cache.set(id,JSON.parse(JSON.stringify(value)));saves.push(id);return true;},clear:async id=>{if(id)cache.delete(id);else cache.clear();}},PipiViewStack:{active:()=>({reset(){},back(stage,progress,edge){bridgeCalls.push({stage,progress,edge});if(stage==='commit'){if(!canBack)return false;backs++;}return stage==='cancel'||canBack;}})},addEventListener:listen,__pipiSessionResume:options.sessionResume,__pipiSessionEvents:options.sessionEvents,prompt:(...args)=>{prompts.push(args);return "ok";}};
  if(options.token)document.querySelector=selector=>selector==='meta[name="pipi-recording"]'?{content:options.token}:shell;
  if(options.pipi)window.Pipi=options.pipi;
  if(options.nativeHost)window.PipiNativeHost=options.nativeHost;
  let route={name:'chat',arg:'one'},ready=true,clears=0,backs=0,retries=0,canBack=true,covered=false,openAllowed=true,confirmed=options.confirmed===true;
  let checkpoint={route,stack:[{name:'chats'}],drafts:[{roleId:'one',text:'未发送草稿'}],chats:[{roleId:'one',name:'好友一',top:144,bottom:false,anchor:'old-message',offset:-12,limit:240,messages:[{id:'old-message',sender:'assistant',content:'已经读过的文字'}]}]};
  const timers=new Map();let sequence=0;
  const Clock=options.now?class extends Date {static now(){return options.now;}}:Date;
  const context={TextEncoder,CustomEvent:class {constructor(type,init){this.type=type;this.detail=init.detail;}},window,document,fetch:options.fetch,navigator:{userAgent:options.web?'Chrome/120':'Chrome/120 PipiPhoneAndroid/1.0'},location:{href:'http://isolated.test'},localStorage:{getItem:key=>storage.get(key)||null,removeItem:key=>storage.delete(key),setItem:(key,value)=>{if(options.full)throw Error('quota');storage.set(key,value);}},console:{warn(){},error(){}},setTimeout:fn=>{timers.set(++sequence,fn);return sequence;},requestAnimationFrame:fn=>{timers.set(++sequence,fn);return sequence;},clearTimeout:id=>timers.delete(id),Intl,Date:Clock,Map,Set};
  vm.runInNewContext(source,context);const api=window.PipiAndroidPage;
  const adapter={isSessionConfirmed:()=>confirmed,isReadOnly:()=>options.readOnly===true,showOffline:options.showOffline,restorePickedFile:options.restorePickedFile,ready:()=>ready,clear:()=>clears++,capture:()=>checkpoint,warn:message=>warnings.push(message),retry:()=>retries++,route:()=>route,
    visibleChat:roleId=>!covered&&route.name==='chat'&&route.arg===roleId,canBack:()=>canBack,back:()=>backs++,previous:()=>({name:'chats',arg:null}),previewTarget:()=>view,previewPage:()=>{previewRequests++;return new Element();},
    openChat:roleId=>{if(!openAllowed)return false;messages.push(roleId);route={name:'chat',arg:roleId};return true;}};window.PipiPageState.connect(adapter);
  return {api,bridgeCalls,pageState:window.PipiPageState,cache,saves,hydrate:id=>window.PipiPageState.hydrate(id,cache.get(id)),prompts,captureNodes,get previewRequests(){return previewRequests;},notices:window.PipiChatNotice,confirmed:value=>{confirmed=value;},covered:value=>covered=value,openAllowed:value=>openAllowed=value,storage,document,view,shell,messages,warnings,events,get backs(){return backs;},get clears(){return clears;},get retries(){return retries;},
    route:value=>route=value,canBack:value=>canBack=value,setReady:value=>ready=value,setCheckpoint:value=>checkpoint=value,flush:()=>{const work=[...timers.values()];timers.clear();work.forEach(fn=>fn());}};
}
const parsed=f=>f.cache.get(scope);

function cursorPort(f,supported=true){
  const sent=[],port={postMessage(raw){const value=JSON.parse(raw);sent.push(value);this.onmessage({data:JSON.stringify({requestId:value.requestId,result:'ok',...(value.action==='ready'&&supported?{notificationCursor:true}:{})})});},close(){this.closed=true;}};
  f.events.message({data:'pipi-session-port:cursor-document',ports:[port]});
  return {sent,port,cursors:()=>sent.filter(row=>row.action==='notification-cursor')};
}
const cursorState=messages=>({messages,roles:[],settings:{}});
test('confirmed native state replays its initial zero cursor after port and native identity readiness',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'cursor-document',confirmed:true});f.api.beginSession(scope);f.notices.rebase(cursorState([]));const peer=cursorPort(f);
  assert.deepEqual(peer.cursors().map(({scope,at,ids})=>({scope,at,ids})),[{scope,at:0,ids:[]}]);peer.port.onmessage({data:JSON.stringify({event:'notification-cursor-ready'})});assert.equal(peer.cursors().length,2,'identity/permission readiness resends the initial cursor without requiring another incoming message');f.flush();assert.deepEqual(f.prompts,[]);
});

test('native notification cursor waits for server-confirmed state and includes same-millisecond IDs once',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'cursor-document'});f.api.beginSession(scope,{cached:true});const peer=cursorPort(f),messages=Array.from({length:7},(_,i)=>({id:'same-'+i,roleId:'one',sender:'assistant',status:'sent',createdAt:100,type:'text',content:'cached'}));
  f.notices.rebase(cursorState(messages));peer.port.onmessage({data:JSON.stringify({event:'notification-cursor-ready'})});assert.equal(peer.cursors().length,0,'offline cache must not advance a native cursor');
  f.confirmed(true);f.api.beginSession(scope);f.notices.rebase(cursorState(messages));assert.deepEqual(peer.cursors()[0].ids,['same-1','same-2','same-3','same-4','same-5','same-6']);f.notices.observeState(cursorState(messages),cursorState(messages));assert.equal(peer.cursors().length,1,'unchanged timestamp and IDs were re-sent');
  const next=[...messages,{...messages[0],id:'same-7'}];f.notices.observeState(cursorState(messages),cursorState(next));assert.equal(peer.cursors().length,2);assert.equal(peer.cursors()[1].ids.at(-1),'same-7');assert.deepEqual(f.prompts,[]);
});

test('native notification cursor stays within 512 UTF-8 bytes including requestId and never prompts on older shells',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'cursor-document',confirmed:true});f.api.beginSession(scope);const peer=cursorPort(f);f.notices.rebase(cursorState(Array.from({length:6},(_,i)=>({id:String(i)+'字'.repeat(99),sender:'assistant',status:'sent',createdAt:10}))));const cursor=peer.cursors()[0];assert.ok(cursor.ids.length>0&&cursor.ids.length<=6);assert.ok(new TextEncoder().encode(JSON.stringify(cursor)).length<=512);
  const old=fixture({sessionResume:true,sessionEvents:true,token:'cursor-document',confirmed:true});old.api.beginSession(scope);const legacy=cursorPort(old,false);old.notices.rebase(cursorState([]));old.flush();assert.equal(legacy.cursors().length,0);assert.deepEqual(old.prompts,[]);
  const oldest=fixture({sessionResume:true,token:'cursor-document',confirmed:true});oldest.api.beginSession(scope);oldest.notices.rebase(cursorState([]));assert.deepEqual(oldest.prompts.map(row=>JSON.parse(row[1]).action),['begin']);
});

test('native cursor replay cannot cross a logout, replacement account or revoked port',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'cursor-document',confirmed:true});f.api.beginSession(scope);const peer=cursorPort(f);f.notices.rebase(cursorState([]));assert.equal(peer.cursors().length,1);f.api.clearSession();f.confirmed(false);f.api.beginSession('b'.repeat(64),{cached:true});peer.port.onmessage({data:JSON.stringify({event:'notification-cursor-ready'})});assert.equal(peer.cursors().length,1);assert.equal(peer.port.closed,true);
  f.confirmed(true);f.api.beginSession('b'.repeat(64));const next=cursorPort(f);assert.equal(next.cursors().length,0,'old cursor leaked into a replacement account');f.notices.rebase(cursorState([]));assert.equal(next.cursors()[0].scope,'b'.repeat(64));
});

test('a hidden native SSE update never advances the foreground cursor used to recover its pending notification',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'cursor-document',confirmed:true});f.api.beginSession(scope);const peer=cursorPort(f),a={id:'foreground-A',sender:'assistant',status:'sent',createdAt:100},b={...a,id:'background-B',createdAt:200};
  f.notices.rebase(cursorState([a]));assert.equal(peer.cursors().at(-1).at,100);f.document.hidden=true;f.notices.observeState(cursorState([a]),cursorState([a,b]));assert.equal(peer.cursors().length,1,'hidden SSE marked B as already observed');peer.port.onmessage({data:JSON.stringify({event:'notification-cursor-ready'})});assert.equal(peer.cursors().at(-1).at,100);assert.deepEqual(peer.cursors().at(-1).ids,['foreground-A']);
  f.document.hidden=false;f.notices.observeState(cursorState([a,b]),cursorState([a,b]));assert.equal(peer.cursors().at(-1).at,200,'visible confirmed state did not catch up');
});
test('normal browser uses common async page state and keeps the native interface private',()=>{const f=fixture({web:true});assert.equal(f.api,undefined);assert.ok(f.pageState);assert.ok(f.notices);assert.equal(f.document.documentElement.dataset.pipiAndroid,undefined);assert.ok(f.events.input);assert.equal(f.storage.size,0);});
test('cold restart restores draft and reading anchor from async UI storage once',async()=>{
  const first=fixture();first.api.beginSession(scope);await first.api.flush();assert.equal(first.storage.has(key),false);
  const second=fixture({cache:first.cache});second.hydrate(scope);second.api.beginSession(scope);
  const restored=second.api.restore();assert.equal(restored.drafts[0].text,'未发送草稿');assert.equal(restored.chats[0].anchor,'old-message');assert.equal(restored.chats[0].offset,-12);assert.equal(restored.chats[0].limit,240);assert.equal(second.api.restore(),null);
});
test('a warm reconnect never replaces the active page with a later checkpoint',async()=>{
  const f=fixture();f.api.beginSession(scope);assert.equal(f.api.restore(),null);f.api.ready();await f.api.flush();f.api.beginSession(scope);assert.equal(f.api.restore(),null);
});
test('restored navigation drops unavailable and consecutive duplicate pages without changing drafts',async()=>{
  const checkpoint={route:{name:'chat',arg:'one'},stack:[{name:'chats',arg:null},{name:'chat',arg:'two'},{name:'chat',arg:'two'},{name:'settings',arg:null},{name:'chat',arg:'one'}],drafts:[{roleId:'one',text:'当前聊天草稿'},{roleId:'two',text:'上一步聊天草稿'}]};
  const before=JSON.stringify(checkpoint),expected=[{name:'chats',arg:null},{name:'chat',arg:'two'}];
  const first=fixture();first.api.beginSession(scope);first.setCheckpoint(checkpoint);await first.api.flush();assert.deepEqual(parsed(first).stack,expected);assert.equal(JSON.stringify(checkpoint),before);
  const legacy=fixture({cache:new Map([[scope,checkpoint]])});legacy.hydrate(scope);const restored=legacy.api.restore();assert.deepEqual(JSON.parse(JSON.stringify(restored.stack)),expected);assert.deepEqual(restored.drafts.map(draft=>draft.text).join('|'),'当前聊天草稿|上一步聊天草稿');
});
test('persistent UI boundary strips secrets, attachments, routes and message bodies',async()=>{
  const f=fixture();f.api.beginSession(scope);f.setCheckpoint({route:{name:'providers',arg:{key:'secret'}},csrf:'secret',state:{models:['secret']},drafts:[{roleId:'one',text:'x'.repeat(25000),image:'secret',quote:'quote-id'}],chats:[{roleId:'one',name:'safe',messages:[{id:'safe',sender:'assistant',content:'old secret',meta:{key:'secret'}}]}]});await f.api.flush();
  const value=parsed(f);assert.equal(value.route.name,'chats');assert.equal(value.drafts[0].text.length,20000);assert.equal(value.drafts[0].image,undefined);assert.equal(value.drafts[0].quote,'quote-id');assert.equal(value.chats[0].messages,undefined);assert.doesNotMatch(JSON.stringify(value),/secret|csrf|models|image/);
});
test('page checkpoint preserves the latest 50 distinct conversation reading positions',async()=>{
  const f=fixture();f.api.beginSession(scope);f.setCheckpoint({route:{name:'chats'},chats:Array.from({length:60},(_,id)=>({roleId:'friend-'+id,anchor:'message-'+id}))});await f.api.flush();
  assert.equal(parsed(f).chats.length,50);assert.equal(parsed(f).chats[0].roleId,'friend-10');assert.equal(parsed(f).chats.at(-1).roleId,'friend-59');
});

test('writing another draft never evicts earlier unsent drafts as ordinary cache',async()=>{
  const f=fixture();f.api.beginSession(scope);f.setCheckpoint({drafts:[0,1,2,3,4].map(id=>({roleId:String(id),text:String(id).repeat(20000)}))});await f.api.flush();assert.equal(parsed(f).drafts.at(-1).roleId,'4');assert.equal(parsed(f).drafts.length,5);assert.equal(parsed(f).drafts.reduce((size,draft)=>size+draft.text.length,0),100000);
});
test('new session, logout and explicit change-server cleanup remove UI recovery data',async()=>{
  const f=fixture();f.api.beginSession(scope);await f.api.flush();f.api.beginSession('b'.repeat(64));assert.equal(f.api.restore(),null);assert.equal(f.cache.has(scope),false);assert.equal(f.clears,1);
  await f.api.flush();assert.ok(f.cache.has('b'.repeat(64)));f.api.forgetDeviceCache();assert.equal(f.cache.size,0);assert.equal(f.clears,2);assert.equal(f.api.showOffline(),false);
});
test('old v1 drafts and anchors migrate only after successful async save; failed storage reports once',async()=>{
  const cache={version:1,scope,at:Date.now()-8*86400000,drafts:[{roleId:'one',text:'未发送草稿'}],chats:[{roleId:'one',anchor:'old-message'}]};
  const expired=fixture({storage:new Map([[key,JSON.stringify(cache)]])});expired.api.beginSession(scope);const restored=expired.api.restore();assert.equal(restored.chats.length,0);assert.equal(restored.drafts[0].text,'未发送草稿');await expired.api.flush();assert.equal(expired.storage.has(key),false);
  const full=fixture({full:true,storage:new Map([[key,JSON.stringify({...cache,at:Date.now()})]])});full.api.beginSession(scope);await full.api.flush();await full.api.flush();assert.equal(full.warnings.length,1);assert.equal(full.storage.has(key),true);
});
test('input and scroll do no synchronous storage or geometry work; lifecycle awaits async UI only',async()=>{
  const f=fixture();f.api.beginSession(scope);for(let n=0;n<100;n++){f.events.input();f.events.scroll();}assert.equal(f.saves.length,0);assert.equal(f.storage.size,0);await f.api.flush();assert.equal(f.saves.length,1);assert.equal(parsed(f).chats[0].messages,undefined);
});
test('a temporary connection error clears live UI memory and retains durable drafts for a later retry',async()=>{
  const f=fixture();f.api.beginSession(scope);await f.api.flush();await f.api.clearSession({preserveCache:true});assert.equal(f.clears,1);assert.equal(f.api.restore(),null);assert.equal(f.cache.get(scope).drafts[0].text,'未发送草稿');f.hydrate(scope);f.api.beginSession(scope);assert.equal(f.api.restore().drafts[0].text,'未发送草稿');
});
test('native gesture frames delegate to the shared real view stack and commit once',()=>{
  const f=fixture();assert.equal(f.api.back('start',0,'left'),true);assert.equal(f.backs,0);
  assert.equal(f.api.back('progress',.4,'left'),true);f.api.back('cancel');assert.equal(f.backs,0);
  assert.deepEqual(f.bridgeCalls.map(call=>call.stage),['start','progress','cancel']);
  assert.equal(f.bridgeCalls[1].progress,.4);assert.equal(f.shell.children.length,1);
  f.api.back('commit');assert.equal(f.backs,1);f.canBack(false);assert.equal(f.api.back('commit'),false);assert.equal(f.backs,1);
});
test('四个一级页均向安卓桥接返回未处理，由系统退到后台',()=>{
  const f=fixture();
  for(const name of ['chats','contacts','discover','me']){
    f.route({name});f.canBack(false);
    assert.equal(f.api.back('start',0,'right'),false);
    assert.equal(f.api.back('commit',0,'right'),false);
  }
  assert.equal(f.backs,0);
});
test('leaving checkpoints the live page without cloning it',()=>{
  const f=fixture();f.api.beginSession(scope);f.api.leaving({name:'chat',arg:'one'});
  assert.equal(f.captureNodes.length,0);assert.equal(f.shell.children.length,1);
});

test('native chat-open queues until login and current chat is handled by the existing opener',()=>{
  const f=fixture();f.setReady(false);assert.equal(f.api.openChat('two'),false);assert.deepEqual(f.messages,[]);f.api.clearSession();f.api.beginSession(scope);f.setReady(true);f.api.ready();assert.deepEqual(f.messages,['two']);assert.equal(f.api.openChat({id:'one'}),false);
});
test('legacy v1 drafts migrate to async storage without automatic sends on reconnect',async()=>{
  const old={version:1,scope,at:Date.now(),route:{name:'chat',arg:'one'},drafts:[{roleId:'one',text:'未发送草稿'}],chats:[{roleId:'one',name:'好友一',anchor:'old-message',messages:[{id:'old-message',content:'旧的正文副本'}]}]};
  const f=fixture({readOnly:true,storage:new Map([[key,JSON.stringify(old)]])});f.api.beginSession(scope);const restored=f.api.restore();assert.equal(restored.drafts[0].text,'未发送草稿');assert.equal(restored.chats[0].anchor,'old-message');
  f.setCheckpoint({...restored,drafts:[{roleId:'one',text:'断网继续写的新草稿'}]});await f.api.flush();assert.equal(parsed(f).drafts[0].text,'断网继续写的新草稿');assert.equal(parsed(f).chats[0].messages,undefined);assert.deepEqual(f.messages,[]);f.events.online?.();assert.equal(f.retries,0,'the app connection controller owns reconnect');assert.deepEqual(f.messages,[]);
});
test('offline display delegates to the existing normal app UI without replacing its DOM',()=>{
  const calls=[],f=fixture({showOffline:(reason,connecting)=>{calls.push({reason,connecting});return true;}}),child=new Element();f.view.append(child);
  assert.equal(f.api.showOffline('断网',false),true);assert.equal(f.view.children[0],child);assert.equal(f.view.dataset.route,'chat');assert.deepEqual(calls,[{reason:'断网',connecting:false}]);
  assert.doesNotMatch(source,/android-offline-page|android-offline-message|离线聊天/);
});
test('foreground banner ignores the current friend, muted/blocked friends and background replay',()=>{
  const f=fixture(),roles=[{id:'one',name:'一',unread:1},{id:'two',name:'二',unread:1,muted:true},{id:'three',name:'三',unread:1,permissions:{blocked:true}},{id:'four',name:'四',unread:1}],base={messages:[],roles,settings:{}};
  const next={...base,messages:roles.map(role=>({id:role.id,roleId:role.id,sender:'assistant',status:'sent',createdAt:Date.now(),type:'text',content:'message'}))};f.api.observeState(base,next);let notice=f.shell.children.find(node=>node.className==='android-chat-notice');assert.equal(notice.dataset.roleId,'four');notice.onclick();assert.deepEqual(f.messages,['four']);
  f.api.observeState(next,next);assert.equal(f.shell.children.some(node=>node.className==='android-chat-notice'),false);f.document.hidden=true;f.api.observeState(base,next);assert.equal(f.shell.children.some(node=>node.className==='android-chat-notice'),false);
});
test('quiet hours keep foreground banners for messages that have already arrived',()=>{
  const f=fixture({now:Date.parse('2026-11-22T23:30:00Z')});f.route({name:'chats'});const start='22:00',end='07:00';
  const base={messages:[],roles:[{id:'one',name:'一',unread:1}],settings:{timezone:'UTC',modules:{outreach:{quietHoursEnabled:true,quietStart:start,quietEnd:end}}}},next={...base,messages:[{id:'new',roleId:'one',sender:'assistant',status:'sent',createdAt:Date.parse('2026-11-22T23:30:00Z'),type:'text',content:'message'}]};f.api.observeState(base,next);assert.equal(f.shell.children.length,2);
  next.settings.modules.outreach.quietHoursEnabled=false;next.messages[0]={...next.messages[0],id:'new-after-quiet'};f.api.observeState(base,next);assert.equal(f.shell.children.length,2);
});
test('foreground notice has a decorative portrait and grouped copy without requiring window.Pipi',()=>{
  const f=fixture({web:true});f.route({name:'chats'});const base={messages:[],roles:[{id:'one',name:'🙂好友',unread:1}],settings:{}},next={...base,messages:[{id:'portrait-fallback',roleId:'one',sender:'assistant',status:'sent',type:'text',content:'<b>普通消息</b>',createdAt:1}]};
  f.notices.observeState(base,next);const notice=f.shell.children.at(-1),[portrait,body]=notice.children;
  assert.equal(portrait.className,'android-notice-avatar');assert.equal(portrait.attributes['aria-hidden'],'true');assert.equal(portrait.textContent,'🙂');assert.equal(body.className,'android-notice-body');assert.equal(body.children[0].textContent,'🙂好友');assert.equal(body.children[1].textContent,'<b>普通消息</b>');assert.equal(notice.attributes['aria-label'],'打开🙂好友的聊天');
});
test('foreground portrait reuses the existing safe avatar renderer and falls back when its image fails',()=>{
  const calls=[],image=new Element('img'),pipi={avatar(role,size,eager){calls.push({avatar:role.avatar,size,eager});return role.avatar?'<img src="/api/media/'+ 'a'.repeat(64)+'.png">':'<span>默认头像</span>';}};
  const f=fixture({pipi,avatarImage:image});f.route({name:'chats'});const role={id:'one',name:'好友一',avatar:'/api/media/'+'a'.repeat(64)+'.png',unread:1},base={messages:[],roles:[role],settings:{}};
  f.notices.observeState(base,{...base,messages:[{id:'avatar',roleId:'one',sender:'assistant',status:'sent',type:'text',content:'图片头像',createdAt:1}]});const portrait=f.shell.children.at(-1).children[0];
  assert.equal(calls[0].avatar,role.avatar);assert.equal(calls[0].size,40);assert.equal(calls[0].eager,true);assert.match(portrait.innerHTML,/<img/);image.onerror();assert.equal(calls[1].avatar,'');assert.equal(portrait.innerHTML,'<span>默认头像</span>');assert.equal(portrait.attributes['aria-hidden'],'true');
});
test('foreground pat removes only its known sender prefix and keeps the custom action suffix',()=>{
  const f=fixture({web:true});f.route({name:'chats'});const base={messages:[],roles:[{id:'one',name:'老秦',remark:'秦先生',unread:1}],settings:{}};let previous=base;
  for(const [id,sender,meta,content,expected]of [['pat','system',{kind:'pat',author:'one'},'“秦先生”拍了拍我的肩膀','拍了拍我的肩膀'],['text','assistant',{},'秦先生拍了拍我的肩膀','秦先生拍了拍我的肩膀']]){
    const next={...base,messages:[...previous.messages,{id,roleId:'one',sender,status:'sent',type:'text',meta,content,createdAt:1}]};f.notices.observeState(previous,next);const body=f.shell.children.at(-1).children[1];assert.equal(body.children[0].textContent,'秦先生');assert.equal(body.children[1].textContent,expected);f.notices.dismiss();previous=next;
  }
});
test('swiping a banner consumes release activation and keeps incoming messages from replacing a held target',()=>{
  const f=fixture();f.route({name:'wallet'});const base={messages:[],roles:[{id:'one',name:'一',unread:1},{id:'two',name:'二',unread:1}],settings:{}};
  const next={...base,messages:[{id:'a',roleId:'one',sender:'assistant',status:'sent',createdAt:Date.now(),type:'text',content:'first'}]};f.api.observeState(base,next);const notice=f.shell.children.at(-1);
  const pointer=(type,x,y)=>({type,pointerId:1,isPrimary:true,button:0,clientX:x,clientY:y,preventDefault(){this.prevented=true;}});
  notice.onpointerdown(pointer('pointerdown',120,80));notice.onpointermove(pointer('pointermove',122,38));
  f.api.observeState(next,{...next,messages:[...next.messages,{id:'b',roleId:'two',sender:'assistant',status:'sent',createdAt:Date.now(),type:'text',content:'second'}]});assert.equal(f.shell.children.at(-1),notice);
  f.flush();assert.equal(notice.isConnected,true);
  const up=pointer('pointerup',122,38);notice.onpointerup(up);const click={detail:1,preventDefault(){this.prevented=true;},stopPropagation(){}};notice.onclick(click);
  assert.equal(click.prevented,true);assert.deepEqual(f.messages,[]);assert.equal(notice.isConnected,true);f.flush();assert.equal(notice.isConnected,false);
});
test('cancelled or short banner drags keep the banner and the next ordinary tap still opens its original friend',()=>{
  const f=fixture();f.route({name:'wallet'});const base={messages:[],roles:[{id:'one',name:'一',unread:1}],settings:{}},next={...base,messages:[{id:'a',roleId:'one',sender:'assistant',status:'sent',createdAt:Date.now(),type:'text',content:'first'}]};f.api.observeState(base,next);const notice=f.shell.children.at(-1);
  const event=(type,y)=>({type,pointerId:1,isPrimary:true,button:0,clientX:100,clientY:y,preventDefault(){}});
  notice.onpointerdown(event('pointerdown',100));notice.onpointermove(event('pointermove',80));notice.onpointercancel(event('pointercancel',80));notice.onclick({detail:1,preventDefault(){},stopPropagation(){}});assert.equal(notice.isConnected,true);assert.deepEqual(f.messages,[]);
  notice.onpointerdown(event('pointerdown',100));notice.onpointerup(event('pointerup',100));notice.onclick({detail:1});assert.deepEqual(f.messages,['one']);
});
test('a detached held banner cannot suppress later banners and Escape restores the previous focus',()=>{
  const f=fixture();f.route({name:'wallet'});f.document.activeElement=f.view;const base={messages:[],roles:[{id:'one',name:'一',unread:1},{id:'two',name:'二',unread:1}],settings:{}},next={...base,messages:[{id:'a',roleId:'one',sender:'assistant',status:'sent',createdAt:Date.now(),type:'text',content:'first'}]};f.api.observeState(base,next);const first=f.shell.children.at(-1);
  first.onpointerdown({type:'pointerdown',pointerId:1,isPrimary:true,button:0,clientX:100,clientY:70});f.document.hidden=true;f.events.visibilitychange();assert.equal(first.isConnected,false);
  f.document.hidden=false;f.api.observeState(next,{...next,messages:[...next.messages,{id:'b',roleId:'two',sender:'assistant',status:'sent',createdAt:Date.now(),type:'text',content:'second'}]});const second=f.shell.children.at(-1);assert.notEqual(second,first);assert.equal(second.dataset.roleId,'two');
  f.document.activeElement=second;second.onkeydown({key:'Escape',preventDefault(){},stopPropagation(){}});assert.equal(second.isConnected,false);assert.equal(f.view.focused,true);assert.deepEqual(f.messages,[]);
});

test('web notices ignore initial history, imports, self messages and undelivered assistant messages',()=>{
  const at=Date.parse('2026-11-22T12:00:00Z'),f=fixture({web:true,now:at});f.route({name:'chats'});
  const incoming=(id,extra={})=>({id,roleId:'one',sender:'assistant',status:'sent',type:'text',content:id,createdAt:at+1,...extra});
  const base={messages:[incoming('initial')],roles:[{id:'one',name:'好友一',unread:1}],settings:{}};
  f.notices.observeState(null,base);assert.equal(f.shell.children.length,1);
  const next={...base,messages:[...base.messages,incoming('old-import',{createdAt:at-1}),incoming('self',{sender:'user'}),incoming('pending',{status:'pending'}),incoming('error',{status:'error'}),incoming('recall',{sender:'system',meta:{kind:'recalled'}})]};
  f.notices.observeState(base,next);assert.equal(f.shell.children.length,1);
  const delivered={...next,messages:[...next.messages,incoming('real-inbound')]};f.notices.observeState(next,delivered);
  assert.equal(f.shell.children.at(-1).children[1].children[1].textContent,'real-inbound');
  f.notices.dismiss();f.notices.observeState(delivered,{...delivered,messages:[]});f.notices.observeState({...delivered,messages:[]},delivered);
  assert.equal(f.shell.children.length,1,'reinserted IDs cannot replay an already observed notification');
});

test('a web conversation behind an editor stays eligible and a blocked click keeps its notice',()=>{
  const at=Date.parse('2026-11-22T12:00:00Z'),f=fixture({web:true,now:at});f.covered(true);f.openAllowed(false);
  const base={messages:[],roles:[{id:'one',name:'好友一',unread:1}],settings:{}},next={...base,messages:[{id:'new',roleId:'one',sender:'assistant',status:'sent',type:'text',content:'编辑时的新消息',createdAt:at+1}]};
  f.notices.observeState(base,next);const notice=f.shell.children.at(-1);assert.equal(notice.dataset.roleId,'one');
  notice.onclick({detail:1});assert.equal(notice.isConnected,true);assert.deepEqual(f.messages,[]);
  f.openAllowed(true);notice.onclick({detail:1});assert.equal(notice.isConnected,false);assert.deepEqual(f.messages,['one']);
});

test('web notices include friend pats and media, and respect unread, deleted and muted states',()=>{
  const at=Date.parse('2026-11-22T12:00:00Z'),f=fixture({web:true,now:at});f.route({name:'chats'});
  let previous={messages:[],roles:[{id:'one',name:'好友一',unread:1}],settings:{}};
  for(const [id,type,sender,meta,label]of [['photo','image','assistant',{},'[图片]'],['voice','voice','assistant',{},'[语音]'],['transfer','transfer','assistant',{},'[转账]'],['gift','redpacket','assistant',{},'[红包]'],['pat','text','system',{kind:'pat',author:'one'},'拍了拍我']]){
    const next={...previous,messages:[...previous.messages,{id,roleId:'one',sender,status:'sent',type,meta,content:'“好友一”拍了拍我',createdAt:at+1}]};
    f.notices.observeState(previous,next);assert.equal(f.shell.children.at(-1).children[1].children[1].textContent,label);f.notices.dismiss();previous=next;
  }
  for(const role of [{id:'one',name:'一',unread:0},{id:'one',name:'一',unread:1,deleted:true},{id:'one',name:'一',unread:1,muted:true},{id:'one',name:'一',unread:1,permissions:{blocked:true}}]){
    const next={...previous,roles:[role],messages:[...previous.messages,{id:JSON.stringify(role),roleId:'one',sender:'assistant',status:'sent',type:'text',content:'应静默',createdAt:at+1}]};
    f.notices.observeState(previous,next);assert.equal(f.shell.children.length,1);previous=next;
  }
});

test('web hidden delivery is remembered and newly muting a friend removes a visible notice',()=>{
  const at=Date.parse('2026-11-22T12:00:00Z'),f=fixture({web:true,now:at});f.route({name:'chats'});
  const base={messages:[],roles:[{id:'one',name:'好友一',unread:1}],settings:{}},next={...base,messages:[{id:'hidden',roleId:'one',sender:'assistant',status:'sent',type:'text',content:'后台消息',createdAt:at+1}]};
  f.document.hidden=true;f.notices.observeState(base,next);assert.equal(f.shell.children.length,1);
  f.document.hidden=false;f.notices.observeState(base,next);assert.equal(f.shell.children.length,1);
  const shown={...next,messages:[...next.messages,{...next.messages[0],id:'foreground'}]};f.notices.observeState(next,shown);assert.equal(f.shell.children.length,2);
  f.notices.observeState(shown,{...shown,roles:[{...shown.roles[0],muted:true}]});assert.equal(f.shell.children.length,1);
});

test('web delivery uses the server baseline even when the device clock is a day fast',()=>{
  const serverAt=Date.parse('2026-11-22T12:00:00Z'),f=fixture({web:true,now:serverAt+86400000});f.route({name:'chats'});
  const base={messages:[{id:'old',roleId:'one',sender:'assistant',status:'sent',type:'text',content:'历史消息',createdAt:serverAt}],roles:[{id:'one',name:'好友一',unread:1}],settings:{}};
  f.notices.observeState(null,base);const next={...base,messages:[...base.messages,{...base.messages[0],id:'new',content:'真正新消息',createdAt:serverAt+1}]};f.notices.observeState(base,next);
  assert.equal(f.shell.children.at(-1).children[1].children[1].textContent,'真正新消息');
});

test('rebasing after backup restore suppresses imported rows and accepts the next live message',()=>{
  const f=fixture({web:true});f.route({name:'chats'});
  const base={messages:[],roles:[{id:'one',name:'好友一',unread:1}],settings:{}},restored={...base,messages:[{id:'imported',roleId:'one',sender:'assistant',status:'sent',type:'text',content:'备份旧消息',createdAt:123}]};
  f.notices.observeState(null,base);f.notices.rebase(restored);f.notices.observeState(base,restored);assert.equal(f.shell.children.length,1);
  f.notices.observeState(restored,{...restored,messages:[...restored.messages,{...restored.messages[0],id:'live',content:'恢复后的新消息',createdAt:124}]});assert.equal(f.shell.children.at(-1).children[1].children[1].textContent,'恢复后的新消息');
});

test('authenticated shell sends startup and health updates off the renderer and clears immediately on logout',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document'});
  const events=[],port={postMessage(raw){const value=JSON.parse(raw);events.push(value);this.onmessage({data:JSON.stringify({requestId:value.requestId,result:value.action==='ready'?'ok':'queued'})});},close(){this.closed=true;}};
  f.api.beginSession(scope,{cached:true});f.api.beginSession(scope);f.api.setFeedHealthy(true);
  f.events.message({data:'pipi-session-port:previous-document',ports:[port]});assert.deepEqual(events,[]);assert.deepEqual(f.prompts,[]);
  f.events.message({data:'pipi-session-port:current-document',ports:[port]});
  assert.deepEqual(events.map(item=>item.action),['ready','begin','health']);
  f.api.setFeedHealthy(false);assert.equal(events.at(-1).connected,false);
  f.api.clearSession();assert.equal(port.closed,true);assert.equal(JSON.parse(f.prompts.at(-1)[1]).action,'clear');
});

test('first login recovers when a revoked peer port arrives after renderAuth cleared the old session',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document'}),sent=[];
  f.api.clearSession();
  const port={closed:true,postMessage(raw){if(!this.closed)sent.push(JSON.parse(raw));},close(){this.closed=true;}};
  f.events.message({data:'pipi-session-port:current-document',ports:[port]});
  f.api.beginSession(scope);f.events['pipi-cache-saved']({detail:{scope}});f.api.setFeedHealthy(true);
  assert.deepEqual(sent,[]);assert.deepEqual(f.prompts.map(row=>JSON.parse(row[1]).action),['clear']);
  f.flush();assert.deepEqual(f.prompts.map(row=>JSON.parse(row[1]).action),['clear','begin','snapshot','health']);
  f.flush();assert.equal(f.prompts.length,4,'Confirmed fallback commands must not repeat');
});

test('port handshake retains startup commands until ready and confirms each accepted native command',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document'}),sent=[];
  f.api.beginSession(scope);f.events['pipi-cache-saved']({detail:{scope}});
  const port={postMessage:raw=>sent.push(JSON.parse(raw)),close(){}};
  f.events.message({data:'pipi-session-port:current-document',ports:[port]});
  assert.deepEqual(sent.map(row=>row.action),['ready'],'No identity/snapshot sent to an unconfirmed peer');
  const acknowledge=(row,result)=>port.onmessage({data:JSON.stringify({requestId:row.requestId,result})});
  acknowledge(sent[0],'ok');assert.deepEqual(sent.map(row=>row.action),['ready','begin','snapshot']);
  acknowledge(sent[1],'queued');acknowledge(sent[2],'queued');f.flush();assert.deepEqual(f.prompts,[],'Healthy acknowledged port stays off the synchronous renderer bridge');
});

test('the common native host attaches only after the current token-bound port acknowledges ready',()=>{
  const connections=[],received=[];let disconnected=0;
  const nativeHost={connectAndroidSession:send=>connections.push(send),disconnectAndroidSession:()=>disconnected++,receiveAndroidEvent:event=>received.push(event)};
  const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document',nativeHost}),sent=[];
  const port={postMessage:raw=>sent.push(JSON.parse(raw)),close(){}};
  f.events.message({data:'pipi-session-port:wrong-document',ports:[port]});assert.equal(sent.length,0);assert.equal(connections.length,0);
  f.events.message({data:'pipi-session-port:current-document',ports:[port]});assert.equal(connections.length,0);
  port.onmessage({data:JSON.stringify({requestId:sent[0].requestId,result:'denied'})});assert.equal(connections.length,0);
  port.onmessage({data:JSON.stringify({requestId:sent[0].requestId,result:'ok'})});assert.equal(connections.length,1);
  port.onmessage({data:JSON.stringify({event:'resume'})});assert.equal(received[0].event,'resume');
  f.api.clearSession();assert.ok(disconnected>=2);assert.equal(connections[0]({action:'verify'}),false,'revoked peers cannot send commands through the common host');
});

test('ready alone cannot consume an unacknowledged snapshot and old APK ports safely fall back',()=>{
  for(const readySupported of [true,false]){
    const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document'}),sent=[];
    const port={postMessage(raw){const value=JSON.parse(raw);sent.push(value);if(readySupported&&value.action==='ready')this.onmessage({data:JSON.stringify({requestId:value.requestId,result:'ok'})});},close(){}};
    f.events.message({data:'pipi-session-port:current-document',ports:[port]});
    f.api.beginSession(scope);f.events['pipi-cache-saved']({detail:{scope}});f.flush();
    assert.deepEqual(f.prompts.map(row=>JSON.parse(row[1]).action),['begin','snapshot']);
    assert.deepEqual(sent.map(row=>row.action),readySupported?['ready','begin','snapshot']:['ready']);
  }
});

test('clear cancels unconfirmed work and stale port receipts cannot acknowledge a new login',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document'}),sent=[];
  const port={postMessage:raw=>sent.push(JSON.parse(raw)),close(){this.closed=true;}};
  f.events.message({data:'pipi-session-port:current-document',ports:[port]});f.api.beginSession(scope);
  f.api.clearSession();const next='b'.repeat(64);f.api.beginSession(next);
  port.onmessage({data:JSON.stringify({requestId:sent[0].requestId,result:'ok'})});
  f.flush();assert.equal(port.closed,true);assert.deepEqual(f.prompts.map(row=>JSON.parse(row[1]).action),['clear','begin']);
  assert.equal(JSON.parse(f.prompts[1][1]).scope,next);assert.equal(sent.length,1,'Stale ready receipt cannot flush the replacement login into a revoked port');
});

test('a superseded health receipt cannot discard the latest foreground state',()=>{
  const f=fixture({sessionResume:true,sessionEvents:true,token:'current-document'}),sent=[];
  const port={postMessage(raw){const value=JSON.parse(raw);sent.push(value);if(value.action==='ready'||value.action==='begin')this.onmessage({data:JSON.stringify({requestId:value.requestId,result:'ok'})});},close(){}};
  f.events.message({data:'pipi-session-port:current-document',ports:[port]});f.api.beginSession(scope);f.api.setFeedHealthy(true);const previous=sent.at(-1);f.api.setFeedHealthy(false);
  port.onmessage({data:JSON.stringify({requestId:previous.requestId,result:'queued'})});f.flush();
  assert.equal(f.prompts.length,1);assert.equal(JSON.parse(f.prompts[0][1]).action,'health');assert.equal(JSON.parse(f.prompts[0][1]).connected,false);
});
test('authenticated App session uses the token scoped resume bridge only when the native capability exists',()=>{
  const current=fixture({sessionResume:true,token:'native-page-token'});current.api.beginSession(scope);
  assert.deepEqual(current.prompts,[['pipi-session:native-page-token',JSON.stringify({action:'begin',scope})]]);
  const old=fixture({token:'native-page-token'});old.api.beginSession(scope);assert.deepEqual(old.prompts,[]);
  const invalid=fixture({sessionResume:true,token:'native-page-token'});invalid.api.beginSession('invalid');assert.equal(JSON.parse(invalid.prompts[0][1]).action,'clear');
  const missing=fixture({sessionResume:true});missing.api.beginSession(scope);assert.deepEqual(missing.prompts,[]);
});

test('native session health follows foreground feed state and snapshot uses a completed message checkpoint only',()=>{
  const f=fixture({sessionResume:true,token:'native-page-token'});f.api.beginSession(scope);f.api.setFeedHealthy(true);assert.equal(JSON.parse(f.prompts.at(-1)[1]).connected,true);
  f.document.hidden=true;f.events.visibilitychange();assert.equal(JSON.parse(f.prompts.at(-1)[1]).connected,false);
  f.events['pipi-cache-saved']({detail:{scope:'b'.repeat(64)}});assert.notEqual(JSON.parse(f.prompts.at(-1)[1]).action,'snapshot');
  f.events['pipi-cache-saved']({detail:{scope}});assert.deepEqual(JSON.parse(f.prompts.at(-1)[1]),{action:'snapshot',scope});
  f.api.forgetDeviceCache();assert.deepEqual(JSON.parse(f.prompts.at(-1)[1]),{action:'clear',scope});
});

test('a recovered Android photo waits for the restored chat, then enters the existing uploader exactly once',async()=>{
  const path='/__android/picked-photo/339319c9-69fa-457a-b1e5-99c178bd115a.photo',blob=new Blob(['fixture']),fetched=[],uploads=[];
  const f=fixture({fetch:async url=>{fetched.push(url);return {ok:true,blob:async()=>blob};},restorePickedFile:file=>uploads.push(file)});
  f.api.beginSession(scope);
  assert.equal(f.api.receivePickedPhoto(scope,'one',path),true);
  assert.deepEqual(fetched,[]);
  f.api.ready();f.api.ready();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(fetched,[path]);assert.deepEqual(uploads,[blob]);
});

test('an Android photo cannot follow another chat, login or origin',async()=>{
  const path='/__android/picked-photo/339319c9-69fa-457a-b1e5-99c178bd115a.photo';
  let fetched=0,uploads=0,release;
  const f=fixture({fetch:async()=>{fetched++;return {ok:true,blob:()=>new Promise(resolve=>{release=resolve;})};},restorePickedFile:()=>uploads++});
  f.api.beginSession(scope);f.api.ready();
  assert.equal(f.api.receivePickedPhoto(scope,'one','https://other.example'+path),false);
  f.api.receivePickedPhoto('b'.repeat(64),'one',path);f.api.receivePickedPhoto(scope,'two',path);
  assert.equal(fetched,0);
  f.api.receivePickedPhoto(scope,'one',path);await new Promise(resolve=>setImmediate(resolve));
  f.route({name:'chat',arg:'two'});release(new Blob(['fixture']));await new Promise(resolve=>setImmediate(resolve));
  assert.equal(uploads,0);assert.equal(f.warnings.length,3);
});
