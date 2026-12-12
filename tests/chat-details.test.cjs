// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
function product(name){if(['highlightSearchText','canReeditMessage','syncReeditButtons','bindConversations'].includes(name))return appFunction(name,'chat-actions');const start=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(source);assert.ok(start,name);const end=source.slice(start.index+1).search(/\n  (?=(?:async )?function |(?:let|const) |document\.|window\.)/);assert.ok(end>0,name);return source.slice(start.index,start.index+1+end);}
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
test('search highlighting escapes content and treats markup, regexp tokens and case as plain text',()=>{
 const c=vm.createContext({esc});linkAppDependencies(c);vm.runInContext(product('highlightSearchText'),c);
 assert.equal(c.highlightSearchText('<img src=x onerror=alert(1)> NEEDLE','needle'),'&lt;img src=x onerror=alert(1)&gt; <mark class="search-hl">NEEDLE</mark>');
 assert.equal(c.highlightSearchText('literal a.*b aZZb','a.*b'),'literal <mark class="search-hl">a.*b</mark> aZZb');
 assert.equal(c.highlightSearchText('<b>bold</b>','<b>'),'<mark class="search-hl">&lt;b&gt;</mark>bold&lt;/b&gt;');
});
test('conversation preview prioritizes unsent text and attachments over typing and history',()=>{
 let typing=true;const drafts=new Map(),role={id:'a',unread:3,muted:true},c=vm.createContext({drafts,esc,window:{PipiEngine:{isTyping:()=>typing}},preview:m=>m.content});vm.runInContext(product('conversationPreview'),c);
 assert.match(c.conversationPreview(role,{content:'old'}),/preview-typing.*对方正在输入…/);
 drafts.set('a',{text:' <script>draft</script> '});assert.equal(c.conversationPreview(role,{content:'old'}),'<span class="preview-draft">[草稿]</span>&lt;script&gt;draft&lt;/script&gt;');
 drafts.set('a',{image:'/image.png'});assert.match(c.conversationPreview(role,{}),/草稿.*图片/);
 drafts.clear();typing=false;assert.equal(c.conversationPreview(role,{status:'error',content:'history'}),'<span class="failed">!</span>[3条] history');
});
test('latest message pill starts strictly beyond 360 pixels and remains useful with no new messages',()=>{
 const button={},list={scrollHeight:2000,clientHeight:500,scrollTop:1140},ids=new Set(),windows=new Map(),c=vm.createContext({view:{querySelector:selector=>selector==='.chat-new-messages'?button:list},chatHistoryWindows:windows,route:{arg:'a'},newChatMessageIds:ids});vm.runInContext(product('paintNewChatNotice'),c);
 c.paintNewChatNotice();assert.equal(button.hidden,true);list.scrollTop=1139;c.paintNewChatNotice();assert.equal(button.hidden,false);assert.equal(button.textContent,'↓ 回到最新消息');
 ids.add('new');c.paintNewChatNotice();assert.equal(button.textContent,'↓ 1 条新消息');list.scrollTop=1500;c.paintNewChatNotice();assert.equal(button.hidden,true);
 windows.set('a',{endId:'old'});c.paintNewChatNotice();assert.equal(button.hidden,false);
});
test('re-edit expires two minutes after recall and removes the stale button without repainting the composer',()=>{
 let at=1000,removed=false,timer;const message={id:'own',meta:{kind:'recalled',recalledText:'原文',recalledAt:1000}},button={dataset:{reedit:'own'},remove:()=>removed=true},cache=new Map([['own',{}]]),c=vm.createContext({Date:{now:()=>at},setTimeout:(fn,ms)=>{timer={fn,ms};return 1;},clearTimeout(){},route:{name:'chat'},state:{messages:[message]},view:{querySelectorAll:()=>removed?[]:[button]},chatRowHTML:cache,reeditExpiryTimer:0});linkAppDependencies(c);vm.runInContext(product('canReeditMessage')+product('syncReeditButtons'),c);
 c.syncReeditButtons();assert.equal(c.canReeditMessage(message),true);assert.equal(timer.ms,120010);at=121000;assert.equal(c.canReeditMessage(message),false);timer.fn();assert.equal(removed,true);assert.equal(cache.has('own'),false);
 assert.equal(c.canReeditMessage({meta:{kind:'recalled',recalledAt:121000}}),false);
});
function swipe(){
 let at=1000,reads=0,navigated=0,menus=0,captured=false;const jobs=new Map(),events={};const classes=()=>{const names=new Set();return {add:name=>names.add(name),remove:name=>names.delete(name),contains:name=>names.has(name),toggle:(name,value)=>value?names.add(name):names.delete(name)};};
 const actions={offsetWidth:216,contains:()=>false,setAttribute(){},querySelectorAll:()=>[],addEventListener(){}},wrap={classList:classes(),querySelector:()=>actions},el={dataset:{openChat:'a'},parentElement:wrap,classList:classes(),offsetWidth:390,getBoundingClientRect(){reads++;return {width:390};},style:{setProperty(){}},addEventListener:(name,handler)=>events[name]=handler,setPointerCapture:()=>captured=true,hasPointerCapture:()=>captured,releasePointerCapture:()=>captured=false,focus(){}};
 const root={querySelectorAll:selector=>selector==='[data-open-chat]'?[el]:selector==='.conversation-actions'?[actions]:selector==='.swiped'&&el.classList.contains('swiped')?[el]:[]},c=vm.createContext({window:{},view:root,document:{activeElement:null},Date:{now:()=>at},conversationStates:new WeakMap(),conversationSignature:()=>[],roleById:()=>({id:'a'}),messagesForRole:()=>[],pressTimer:fn=>{jobs.set(1,fn);return 1;},clearTimeout:id=>jobs.delete(id),showView:()=>navigated++,conversationMenu:()=>menus++});linkAppDependencies(c);vm.runInContext(product('bindConversations'),c);c.bindConversations();
 const fire=(name,x=300,y=40)=>events[name]({button:0,isPrimary:true,pointerId:1,clientX:x,clientY:y,preventDefault(){}});
 return {el,fire,advance:ms=>at+=ms,hold:()=>jobs.get(1)?.(),get reads(){return reads;},get navigated(){return navigated;},get menus(){return menus;}};
}
test('conversation drag follows 1:1, applies 0.25 resistance and does no layout reads for move bursts',()=>{
 const f=swipe();f.fire('pointerdown');f.advance(20);f.fire('pointermove',200);assert.equal(f.el.style.transform,'translate3d(-100px,0,0)');
 for(let i=0;i<100;i++){f.advance(5);f.fire('pointermove',300-216-80);}assert.equal(f.el.style.transform,'translate3d(-236px,0,0)');assert.equal(f.reads,1);
 f.fire('pointerup',4);assert.equal(f.el.classList.contains('swiped'),true);f.fire('click');assert.equal(f.navigated,0);
});
test('vertical scroll, cancelled swipe and long press do not open a conversation',()=>{
 const vertical=swipe();vertical.fire('pointerdown');vertical.fire('pointermove',298,80);vertical.fire('pointercancel',298,80);assert.equal(vertical.el.classList.contains('swiped'),false);assert.equal(vertical.navigated,0);
 const cancelled=swipe();cancelled.fire('pointerdown');cancelled.fire('pointermove',180);cancelled.fire('pointercancel',180);assert.equal(cancelled.el.classList.contains('swiped'),false);assert.equal(cancelled.navigated,0);
 const held=swipe();held.fire('pointerdown');held.hold();held.fire('pointerup');held.fire('click');assert.equal(held.menus,1);assert.equal(held.navigated,0);
});
