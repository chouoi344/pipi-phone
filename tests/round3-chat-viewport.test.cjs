// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');

function events(){
  const listeners=new Map();
  return {listeners,addEventListener(name,fn){if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener(name,fn){listeners.get(name)?.delete(fn);},emit(name,event={}){for(const fn of [...listeners.get(name)||[]])fn(event);}};
}
function fixture({pinned=false,top=400,height=600,scrollHeight=3000}={}){
  const frames=new Map(),observers=[];let frameId=0,hidden=false,onRefresh=()=>{};
  const rows=[],notice={},list=Object.assign(events(),{isConnected:true,clientHeight:height,scrollHeight,dataset:{scrollReady:'true',pinned:String(pinned)},_top:top,
    closest:()=>hidden?{}:null,getBoundingClientRect(){return {top:50,bottom:50+this.clientHeight,height:this.clientHeight};},
    querySelector(selector){if(selector==='[data-message]')return rows[0];return rows.find(row=>selector==='[data-message="'+row.dataset.message+'"]')||null;},querySelectorAll:()=>rows});
  Object.defineProperties(list,{scrollTop:{get(){return this._top;},set(value){this._top=Math.max(0,Math.min(this.scrollHeight-this.clientHeight,value));}},children:{get:()=>rows}});
  const view={querySelector:selector=>selector==='#chat-messages'?list:selector==='.chat-new-messages'?notice:null,querySelectorAll:()=>[]};
  const window=events();
  const scope=vm.createContext({list,view,window,CSS:{escape:String},document:{getElementById:()=>list,activeElement:null},requestAnimationFrame(fn){const id=++frameId;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id),setTimeout(){},clearTimeout(){},
    ResizeObserver:class {constructor(fn){this.callback=fn;observers.push(this);}observe(){}disconnect(){}},onRefresh:()=>onRefresh()});
  linkAppDependencies(scope);
  const names=['chatNearBottom','resetChatViewportBaseline','syncChatViewportHeight','captureChatLayout','restoreChatLayout','scrollChat','restoreAndroidAnchor'];
  vm.runInContext(`const chatHistoryWindows=new Map(),chatScrolls=new Map(),newChatMessageIds=new Set();let route={name:'chat',arg:'alice'},speechSession=null,chatPageTask=null,chatSelection=null,forceBottomRole='',focusMessageId='',panel='';
    const chatHistoryPageSize=80;
    function bindChatThumbnails(){}function syncReeditButtons(){}function bindComposer(){}function observeChatReading(){}function paintNewChatNotice(){}function rememberChatReading(){}function refresh(){onRefresh();}
    ${names.map(name=>appFunction(name,'app')).join('\n')}
    ${appFunction('bindChat','chat-actions')}${appFunction('showOlderChatMessages','chat-actions')}
    resetChatViewportBaseline(list);bindChat();
    globalThis.api={sync:()=>syncChatViewportHeight(list),reset:()=>resetChatViewportBaseline(list),capture:captureChatLayout,restore:restoreChatLayout,scrollChat,restoreAndroidAnchor,older:showOlderChatMessages,
      setEnd:id=>chatHistoryWindows.set('alice',{limit:80,endId:id}),saveTop:top=>chatScrolls.set('alice',top),savedTop:()=>chatScrolls.get('alice'),force:()=>{forceBottomRole='alice';scrollChat();}};`,scope);
  const flush=()=>{for(const [id,fn] of [...frames]){frames.delete(id);fn();}};
  function row(id,offset,rowHeight=60){const value={dataset:{message:id},offset,height:rowHeight,classList:{add(){},remove(){}},querySelector:()=>null,getBoundingClientRect(){const top=50+this.offset-list.scrollTop;return {top,bottom:top+this.height,height:this.height};},scrollIntoView(){list.scrollTop=this.offset-list.clientHeight/2;}};rows.push(value);return value;}
  return {api:scope.api,list,notice,rows,scope,observers,flush,row,hide:value=>{hidden=value;},refresh:fn=>{onRefresh=fn;}};
}

test('R3 chat pinned state follows each shrinking and growing frame and ignores misleading bottom geometry',()=>{
  const f=fixture({pinned:true,top:2400});
  for(const height of [570,500,400,300,390,510,600]){f.list.clientHeight=height;f.list.emit('scroll');assert.equal(f.list.dataset.pinned,'true');assert.equal(f.list.scrollTop,3000-height);assert.equal(f.list._vp.height,height);}
  f.list.scrollHeight+=150;f.observers[0].callback();assert.equal(f.list.scrollTop,2550);
});

test('R3 chat history compensates the visible lower edge and reverses the exact accumulated keyboard shift',()=>{
  const f=fixture();
  for(const height of [570,500,400,300]){f.list.clientHeight=height;f.api.sync();assert.equal(f.list.scrollTop,1000-height);}
  assert.equal(f.list._vp.kbShift,300);
  for(const height of [380,510,600]){f.list.clientHeight=height;f.api.sync();assert.equal(f.list.scrollTop,1000-height);}
  assert.equal(f.list._vp.kbShift,0);assert.equal(f.list.dataset.pinned,'false');
});

test('R3 chat quote protection caps compensation before the original upper bubble leaves the viewport',()=>{
  const f=fixture(),target=f.row('quoted',450);f.list._vp.quoteTargetId='quoted';
  f.list.clientHeight=300;f.api.sync();assert.equal(f.list.scrollTop,438);assert.equal(target.getBoundingClientRect().top-f.list.getBoundingClientRect().top,12);assert.equal(f.list._vp.kbShift,38);
  f.list.clientHeight=600;f.api.sync();assert.equal(f.list.scrollTop,400);assert.equal(f.list._vp.kbShift,0);
});

test('R3 chat a real history drag discards keyboard reversal and returning near latest pins again',()=>{
  const f=fixture();f.list.clientHeight=300;f.api.sync();
  f.list.onpointerdown({clientX:0,clientY:0});f.list.onpointermove({clientX:0,clientY:30,pointerType:'touch'});f.list.scrollTop=620;f.list.emit('scroll');
  assert.equal(f.list._vp.kbShift,0);assert.equal(f.list.dataset.pinned,'false');f.list.clientHeight=600;f.api.sync();assert.equal(f.list.scrollTop,320);
  f.list.scrollTop=2340;f.list.emit('scroll');assert.equal(f.list.dataset.pinned,'true');
  f.api.setEnd('historical-end');f.list.emit('scroll');assert.equal(f.list.dataset.pinned,'false');
});

test('R3 chat ResizeObserver and restoreChatLayout consume one height change only once in either order',()=>{
  for(const observerFirst of [false,true]){const f=fixture(),snapshot=f.api.capture();f.list.clientHeight=350;if(observerFirst)f.observers[0].callback();f.api.restore(snapshot);f.observers[0].callback();assert.equal(f.list.scrollTop,650);assert.equal(f.list._vp.kbShift,250);assert.equal(f.list._vp.height,350);}
});

test('R3 chat unchanged viewport still follows transcript or payment content expansion at the latest edge',()=>{
  const f=fixture({pinned:true,top:2400}),snapshot=f.api.capture();f.list.scrollHeight+=220;f.api.restore(snapshot);assert.equal(f.list.scrollTop,2620);assert.equal(f.list._vp.top,2620);
  const history=fixture(),saved=history.api.capture();history.list.scrollHeight+=220;history.api.restore(saved);assert.equal(history.list.scrollTop,400);
});

test('R3 chat detached, zero-height, unready and hidden layers never rewrite their live viewport baseline',()=>{
  for(const change of ['detached','small','unready','underlay']){const f=fixture(),before=JSON.stringify(f.list._vp);if(change==='detached')f.list.isConnected=false;if(change==='small')f.list.clientHeight=0;if(change==='unready')f.list.dataset.scrollReady='false';if(change==='underlay')f.hide(true);f.api.sync();f.observers[0].callback();f.list.emit('scroll');assert.equal(JSON.stringify(f.list._vp),before,change);assert.equal(f.list.scrollTop,400,change);}
});

test('R3 chat explicit restore and reattachment reset baseline without changing deep fractional offsets',()=>{
  const f=fixture({top:1234.25});f.list._vp.kbShift=200;f.list._vp.height=350;f.api.reset();f.observers[0].callback();assert.equal(f.list.scrollTop,1234.25);assert.equal(f.list._vp.kbShift,0);
  f.api.saveTop(978.75);f.api.scrollChat();f.flush();f.observers[0].callback();assert.equal(f.list.scrollTop,978.75);assert.equal(f.list._vp.top,978.75);
  f.row('anchor',1500);f.api.restoreAndroidAnchor({roleId:'alice',bottom:false,anchor:'anchor',offset:33.25});f.flush();f.observers[0].callback();assert.equal(f.list.scrollTop,1466.75);assert.equal(f.list._vp.top,1466.75);
  f.api.force();f.flush();assert.equal(f.list.scrollTop,2400);assert.equal(f.list.dataset.pinned,'true');assert.equal(f.list._vp.kbShift,0);
});

test('R3 chat loading an older page preserves its anchor and establishes a clean viewport baseline',()=>{
  const f=fixture({top:750.5}),anchor=f.row('previous-first',0),before=anchor.getBoundingClientRect().top;f.list._vp.kbShift=100;
  f.refresh(()=>{anchor.offset+=1200;f.list.scrollHeight+=1200;});f.api.older();f.flush();f.observers[0].callback();assert.equal(anchor.getBoundingClientRect().top,before);assert.equal(f.list._vp.top,1950.5);assert.equal(f.list._vp.kbShift,0);
});

test('R3 chat image sizing trusts pinned state and preserves a history anchor after viewport compensation',()=>{
  for(const pinned of [false,true]){const f=fixture({pinned,top:pinned?2400:400}),anchor=f.row('visible',pinned?2440:740),imageEvents=events();let imageHeight=120;
    const img=Object.assign(imageEvents,{isConnected:true,naturalWidth:200,naturalHeight:400,dataset:{mediaPreview:'original'},getAttribute:()=>'/image.jpg',hasAttribute:()=>false,closest:()=>f.list});
    img.style={set width(value){},set height(value){const next=parseFloat(value),change=next-imageHeight;imageHeight=next;f.list.scrollHeight+=change;anchor.offset+=change;}};
    f.scope.img=img;vm.runInContext(`const chatImageSizes=new Map();let imageVariants=false;${appFunction('fitChatImage','media-upload')}${appFunction('bindChatThumbnails','media-upload')}bindChatThumbnails({querySelectorAll:()=>[img]});`,f.scope);
    const before=anchor.getBoundingClientRect().top;f.list.clientHeight=400;img.emit('load');f.observers[0].callback();assert.equal(f.list.dataset.pinned,String(pinned));
    if(pinned)assert.equal(f.list.scrollTop,f.list.scrollHeight-400);else assert.equal(anchor.getBoundingClientRect().top,before-200);
    assert.equal(f.list._vp.top,f.list.scrollTop);assert.equal(f.list._vp.height,400);
  }
});

test('late photo decode while a chat slides out keeps dimensions without touching another viewport',()=>{
  const f=fixture({top:400});
  const img=Object.assign(events(),{isConnected:true,naturalWidth:200,naturalHeight:400,
    dataset:{mediaPreview:'original'},style:{},getAttribute:()=>'/late.jpg',hasAttribute:()=>false,
    closest:()=>null});
  f.scope.img=img;
  vm.runInContext('const chatImageSizes=new Map();let imageVariants=false;'+appFunction('fitChatImage','media-upload')+
    appFunction('bindChatThumbnails','media-upload')+'bindChatThumbnails({querySelectorAll:()=>[img]});',f.scope);
  img.emit('load');
  assert.equal(img.style.height,'186px');
  assert.equal(img.style.width,'93px');
  assert.equal(f.list.scrollTop,400);
  assert.equal(vm.runInContext("chatImageSizes.get('/late.jpg').width",f.scope),93);
});

function menuFixture({bubbleHeight=50}={}){
  const window=events();window.visualViewport=events();const list=Object.assign(events(),{getBoundingClientRect:()=>({top:80,bottom:720})}),observers=[],frames=new Map();let nextFrame=0,closed=0,bubbleTop=300,shellHeight=844;
  const anchor={isConnected:true,closest:()=>list,getBoundingClientRect:()=>({left:40,width:180,top:bubbleTop,bottom:bubbleTop+bubbleHeight})};
  const shell={getBoundingClientRect:()=>({left:0,top:0,width:390,height:shellHeight})},menu={isConnected:true,dataset:{},style:{setProperty(){}},scrollHeight:80,clientHeight:80,getBoundingClientRect:()=>({height:80}),querySelector:()=>({focus(){}})},dismiss={},buttons=[];
  const overlay={innerHTML:'',querySelector:selector=>selector==='.bubble-menu'?menu:dismiss,querySelectorAll:()=>buttons};
  const scope=vm.createContext({window,anchor,overlay,menu,document:{querySelector:()=>shell},requestAnimationFrame(fn){const id=++nextFrame;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id),
    ResizeObserver:class {constructor(fn){this.callback=fn;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}},MutationObserver:class {constructor(fn){this.callback=fn;observers.push(this);}observe(){}disconnect(){this.disconnected=true;}},onClose(){closed++;menu.isConnected=false;}});
  linkAppDependencies(scope);
  vm.runInContext(`const state={messages:[{id:'quoted',sender:'assistant',type:'text',content:'hi',createdAt:0}]},icons={},bubbleMenuIcons={},transcriptViews=new Map(),speechSession=null;let modalReturnFocus=null,modalOpen=false,pressActive=false;
    function esc(value){return value;}function trackModalHistory(){}function measureSafeInsets(){return {top:40,bottom:20,left:0,right:0};}function closeModal(){onClose();}
    ${appFunction('retryableReply','chat-actions')}
    ${appFunction('messageMenu','chat-actions')}messageMenu('quoted',anchor);`,scope);
  const flush=()=>{for(const [id,fn]of [...frames]){frames.delete(id);fn();}};
  return {window,list,menu,observers,flush,move:top=>{bubbleTop=top;},height:h=>{shellHeight=h;},get closed(){return closed;}};
}
test('R3 bubble menu follows viewport resize, changes placement and closes when its bubble leaves the visible list',()=>{
  const f=menuFixture();assert.equal(f.menu.dataset.placement,'above');assert.equal(f.menu.style.top,'208px');
  f.move(100);f.height(500);f.window.visualViewport.emit('resize');f.flush();assert.equal(f.menu.dataset.placement,'below');assert.equal(f.menu.style.top,'162px');
  f.move(740);f.list.emit('scroll');f.flush();assert.equal(f.closed,1);assert.equal(f.window.listeners.get('resize').size,0);assert.equal(f.list.listeners.get('scroll').size,0);assert.ok(f.observers.every(observer=>observer.disconnected));
});

test('R3 bubble menu listeners and pending frame are released when another modal removes the menu',()=>{
  const f=menuFixture();f.window.emit('resize');f.menu.isConnected=false;f.observers[1].callback();f.flush();assert.equal(f.closed,0);assert.equal(f.window.listeners.get('resize').size,0);assert.equal(f.window.visualViewport.listeners.get('resize').size,0);assert.ok(f.observers.every(observer=>observer.disconnected));
});

test('R3 long bubble clamps its menu within the visible conversation and hides the disconnected tip',()=>{
  const f=menuFixture({bubbleHeight:1300});f.move(-200);f.list.emit('scroll');f.flush();
  assert.equal(f.menu.style.top,'632px');
  assert.equal(f.menu.dataset.tip,'hidden');
  assert.ok(parseFloat(f.menu.style.top)>=88);
  assert.ok(parseFloat(f.menu.style.top)+80<=712);
});
