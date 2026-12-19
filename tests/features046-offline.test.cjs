// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require('node:path').join(__dirname,'../public/features.js'),'utf8');
const imgA='data:image/png;base64,AAAA',imgB='data:image/jpeg;base64,BBBB';
class Node {
  constructor(){this.children=new Map();this.events=new Map();this.isConnected=true;this.value='';this.hidden=false;this.dataset={};this.classList=new Set();this.scrollTop=0;this.style={};}
  querySelector(selector){if(!this.children.has(selector))this.children.set(selector,new Node());return this.children.get(selector);}
  querySelectorAll(){return [];}
  addEventListener(type,listener){this.events.set(type,listener);}
  setAttribute(name,value){this[name]=value;}
  append(){} focus(){} remove(){} pause(){}
}
function fixture(input={},runtime={}){
  const data={profile:{name:'我'},roles:[{id:'a',name:'阿甲',permissions:{}},{id:'b',name:'阿乙',permissions:{}}],moments:[],messages:[],favorites:[],momentNotifications:[],...input};
  const doc=new Node(),form=new Node(),calls=[],entries=[{route:{name:'favorites'}}];let modal=null,index=0;
  form.parentElement={classList:new Set()};
  doc.querySelector=selector=>(selector==='.page-editor'||selector==='.moment-comment-bar')?null:selector==='#overlay > .page-editor .modal-form'?form:Node.prototype.querySelector.call(doc,selector);
  const history={get state(){return entries[index];},pushState(value){entries.splice(++index);entries.push(value);},back(){index=Math.max(0,index-1);calls.push(['back']);}};
  const P={uiIcon:name=>`<span data-test-icon="${name}"></span>`,getState:()=>data,esc:x=>String(x).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;'),avatar:(p,size)=>`<span class="avatar">${p.name}</span>`,icons:{},refresh:()=>calls.push(['refresh']),toast:message=>calls.push(['toast',message]),act:async(type,payload)=>{calls.push([type,payload]);},closePage:()=>calls.push(['close']),openPhoto:(...args)=>calls.push(['photo',...args]),showView:(...args)=>calls.push(['view',...args])};
  P.openModal=P.openPage=P.openNestedPage=(title,html,submit)=>{modal={title,html,submit};};
  const context=vm.createContext({window:{Pipi:P,PipiMomentVisibility:require('../public/moment-visibility.js')},document:doc,history,FormData:class{constructor(form){this.form=form;}get(key){return this.form.values?.[key]??null;}getAll(key){return this.form.arrays?.[key]||[];}},AbortController,Date,Map,Set,Math,Promise,crypto:{randomUUID:()=> '00000000-0000-4000-a000-000000000001'},setTimeout,clearTimeout,setInterval,clearInterval,...runtime});
  vm.runInContext(source.replace('  window.PipiFeatures = {','  window.TestFeatures={ui,visibleMoment,momentNotices,renderMomentCard,momentNotifications,selectFavorites,favoriteSelectionBack,editFavorite,walletBills};\n  window.PipiFeatures = {'),context);
  return {data,P,doc,form,calls,history,window:context.window,ui:context.window.TestFeatures.ui,api:context.window.PipiFeatures,internals:context.window.TestFeatures,modal:()=>modal};
}
const plain=value=>JSON.parse(JSON.stringify(value));
test('favorites first paint is bounded and never scans chat history for unlinked cards',()=>{
  let reads=0;
  const messages=Array.from({length:8000},(_,i)=>({get id(){reads++;return 'm'+i;},roleId:'a'}));
  const favorites=Array.from({length:5000},(_,i)=>({id:'f'+i,type:'text',content:'收藏测试'+i,createdAt:i}));
  const f=fixture({favorites,messages});
  const first=f.api.render('favorites');
  assert.equal(reads,0);
  assert.equal(first.match(/data-favorite-id=/g).length,20);
  assert.match(first,/收藏测试4999/);
  f.ui.favoriteQuery='收藏测试0';
  assert.match(f.api.render('favorites'),/收藏测试0/);
  assert.equal(reads,0);
  f.ui.favoriteQuery='';
  for(const item of favorites)item.messageId='m0';
  assert.match(f.api.render('favorites'),/阿甲/);
  assert.equal(reads,8000,'index only once, even when many favorites share a message');
});
test('features046: own feed hides blocked, chat-only and excluded friends but keeps own posts',()=>{
  const f=fixture();for(const permission of ['blocked','onlyChat','hideTheirMoments']){
    f.data.roles[0].permissions={[permission]:true};
    assert.equal(f.internals.visibleMoment({authorId:'a',visibility:'all'}),false,permission);
    assert.equal(f.internals.visibleMoment({authorId:'me',visibility:[]}),true);
    assert.equal(f.internals.visibleMoment({authorId:'b',visibility:'all'}),true);
  }
});
test('features046: role view enforces actual audience and friend permissions',()=>{
  const f=fixture(),post={authorId:'me',visibility:['a']};
  assert.equal(f.internals.visibleMoment(post,'a'),true);assert.equal(f.internals.visibleMoment(post,'b'),false);
  assert.equal(f.internals.visibleMoment({...post,visibility:[]},'a'),false);
  for(const permission of ['hideMyMoments','onlyChat','blocked']){f.data.roles[0].permissions={[permission]:true};assert.equal(f.internals.visibleMoment(post,'a'),false,permission);}
});
test('features046: role perspective does not expose unrelated roles',()=>{
  const f=fixture();f.ui.momentRole='a';f.data.moments=[{id:'1',authorId:'a',content:'甲的内容',visibility:'all',createdAt:1},{id:'2',authorId:'b',content:'乙的内容',visibility:'all',createdAt:2}];
  const html=f.api.render('moments');assert.match(html,/甲的内容/);assert.doesNotMatch(html,/乙的内容/);
});
test('features046: cards preserve ordered multiple media, escaped location and local mentions',()=>{
  const f=fixture(),html=f.internals.renderMomentCard({id:'m',authorId:'me',content:'<script>bad</script>',images:[imgB,imgA],visibility:['a'],location:'<海边>',mentions:['a'],createdAt:1});
  assert.ok(html.indexOf(imgB)<html.indexOf(imgA));assert.match(html,/data-photo-index="1"/);assert.match(html,/&lt;海边&gt;/);assert.match(html,/提醒了 阿甲/);assert.doesNotMatch(html,/<script>/);
});
test('features046: old single-image posts remain viewable',()=>{
  const f=fixture(),html=f.internals.renderMomentCard({id:'old',authorId:'me',content:'旧动态',image:imgA,visibility:'all',createdAt:1});assert.match(html,/single-photo/);assert.match(html,/data:image/);
});
test('features046: personal album renders dated entries instead of the friend feed',()=>{
  const f=fixture({moments:[{id:'own',authorId:'me',content:'个人动态',visibility:[],createdAt:new Date(2026,10,14).getTime()},{id:'other',authorId:'a',content:'其他人动态',visibility:'all',createdAt:1}]});
  const html=f.api.render('moments',{roleId:'me'});assert.match(html,/moment-own-timeline/);assert.match(html,/data-album-moment="own"/);assert.match(html,/moment-publish-public/);assert.match(html,/moment-publish-private/);assert.doesNotMatch(html,/其他人动态/);assert.doesNotMatch(html,/moment-card/);
});
test('features046: message box is empty without actual interactions and suppresses blocked actors',()=>{
  const f=fixture();f.internals.momentNotifications();assert.match(f.modal().html,/暂无消息/);assert.equal(f.calls.length,0);
  f.data.momentNotifications=[{id:'n',actorId:'a',momentId:'m',type:'like',createdAt:1,read:false}];
  for(const permission of ['blocked','onlyChat','hideTheirMoments']){f.data.roles[0].permissions={[permission]:true};assert.equal(f.internals.momentNotices().length,0);}
});
test('features046: opening actual notices marks only shown notices read',async()=>{
  const f=fixture({moments:[{id:'m',authorId:'me',content:'自己的动态',visibility:'all',createdAt:1}],momentNotifications:[{id:'n',actorId:'a',momentId:'m',type:'comment',content:'真实评论',createdAt:1,read:false}]});
  f.internals.momentNotifications();await Promise.resolve();assert.match(f.modal().html,/真实评论/);assert.deepEqual(plain(f.calls[0]),['moment.notifications.read',{ids:['n']}]);
});
test('features046: compose saves ordered images and text labels with the public default',async()=>{
  const f=fixture();f.api.composeMoment({images:[imgB,imgA]});
  await f.modal().submit({values:{content:'今天',location:'海边'},isConnected:true});
  assert.match(f.calls[0][1].requestId,/^[-a-zA-Z0-9_]{8,100}$/);
  assert.deepEqual(plain(f.calls[0]),['moment.create',{requestId:f.calls[0][1].requestId,content:'今天',images:[imgB,imgA],visibility:'all',location:'海边',mentions:[]}]);
});
test('features046: public compose entry publishes to all friends',async()=>{
  const f=fixture();f.api.composeMoment({visibility:'all'});await f.modal().submit({values:{content:'今天'}});assert.equal(f.calls[0][1].visibility,'all');
});
test('features046: long-press text composition does not expose photo picker controls',()=>{
  const f=fixture();f.api.composeMoment({textOnly:true});assert.match(f.modal().html,/class="moment-compose-photos" hidden/);
});
test('features046: new note saves text, images and real checklist rows',async()=>{
  const f=fixture();f.internals.editFavorite();
  const row={dataset:{noteTodo:'t'},querySelector:s=>s.includes('checkbox')?{checked:true}:{value:'购物'}};
  await f.modal().submit({values:{content:'周末安排'},querySelectorAll:()=>[row],isConnected:true});
  assert.match(f.calls[0][1].requestId,/^[-a-zA-Z0-9_]{8,100}$/);
  assert.deepEqual(plain(f.calls[0]),['favorite.save',{requestId:f.calls[0][1].requestId,content:'周末安排',images:[],todos:[{id:'t',text:'购物',done:true}]}]);
});
test('features046: edit note retains its own images and checklist identity',async()=>{
  const f=fixture({favorites:[{id:'note1',type:'note',content:'旧内容',meta:{images:[imgA],todos:[]},createdAt:1}]});f.internals.editFavorite('note1');
  await f.modal().submit({values:{content:'新内容'},querySelectorAll:()=>[],isConnected:false});assert.deepEqual(plain(f.calls[0]),['favorite.save',{id:'note1',content:'新内容',images:[imgA],todos:[]}]);
});
test('features046: invalid empty note or unfinished checklist never saves',async()=>{
  const f=fixture();f.internals.editFavorite();await assert.rejects(f.modal().submit({values:{content:' '},querySelectorAll:()=>[]}),/添加/);
  const row={dataset:{noteTodo:'t'},querySelector:s=>s.includes('checkbox')?{checked:false}:{value:' '}};await assert.rejects(f.modal().submit({values:{content:'文字'},querySelectorAll:()=>[row]}),/待办/);assert.equal(f.calls.length,0);
});
test('features046: note media and todos appear in searchable favorites with a separate category',()=>{
  const f=fixture({favorites:[{id:'n',type:'note',content:'计划',meta:{images:[imgA],todos:[{id:'t',text:'买草莓',done:true}]},createdAt:1}]});const html=f.api.render('favorites');assert.match(html,/data-favorite-type="note"/);assert.match(html,/买草莓/);assert.match(html,/is-done/);assert.match(html,/data-favorite-kind="note"/);
});
test('features046: selection stays in the filtered original list and Back retains query/type',()=>{
  const f=fixture({favorites:[{id:'n',type:'text',content:'草莓',createdAt:1}]});f.ui.favoriteQuery='草莓';f.ui.favoriteKind='text';f.internals.selectFavorites('n');
  assert.equal(f.history.state.featureSelection,'favorites');assert.equal(f.ui.favoriteSelection.has('n'),true);
  const html=f.api.render('favorites');assert.match(html,/favorite-selection-bar/);assert.match(html,/favorite-check/);assert.doesNotMatch(html,/favorite-selection-list/);
  assert.equal(f.api.handleBack('button'),true);assert.equal(f.api.handleBack('history'),true);assert.equal(f.ui.favoriteSelection,null);assert.equal(f.ui.favoriteQuery,'草莓');assert.equal(f.ui.favoriteKind,'text');
});
test('features046: successful selection deletion consumes its entry without navigating away',()=>{
  const f=fixture();f.internals.selectFavorites();f.history.pushState({...f.history.state,overlay:true},'');f.ui.favoriteSelection=null;f.ui.favoriteSelectionFinished=true;f.history.back();
  assert.equal(f.api.handleBack('history'),true);assert.equal(f.history.state.featureSelection,undefined);assert.equal(f.api.handleBack('history'),true);assert.equal(f.ui.favoriteSelectionFinished,false);
});
test('features046: more than 100 unread interactions are marked read in legal batches',async()=>{
  const notifications=Array.from({length:205},(_,index)=>({id:'n'+index,actorId:'a',momentId:'m',type:'like',createdAt:1,read:false}));
  const f=fixture({momentNotifications:notifications});f.internals.momentNotifications();await new Promise(resolve=>setImmediate(resolve));
  const reads=f.calls.filter(call=>call[0]==='moment.notifications.read');assert.deepEqual(reads.map(call=>call[1].ids.length),[100,100,5]);assert.equal(new Set(reads.flatMap(call=>call[1].ids)).size,205);
});
test('features046: voice favorites retain the local simulation disclosure',()=>{
  const f=fixture({favorites:[{id:'v',type:'voice',content:'语音',meta:{transcript:'模拟识别',transcriptSource:'demo'},createdAt:1}]});assert.match(f.api.render('favorites'),/演示预设文字，非真实识别结果/);
});

test('features046: photo order and removal controls change the submitted images',async()=>{
  const f=fixture(),move=new Node(),remove=new Node();move.dataset={moveImage:'1',step:'-1'};remove.dataset={removeImage:'1'};
  f.form.querySelectorAll=selector=>selector==='[data-move-image]'?[move]:selector==='[data-remove-image]'?[remove]:[];
  f.api.composeMoment({images:[imgA,imgB]});move.events.get('click')({currentTarget:move});remove.events.get('click')({currentTarget:remove});
  await f.modal().submit({values:{content:'图片顺序',visibility:'all'},arrays:{mentions:[]},isConnected:false});assert.deepEqual(plain(f.calls[0][1].images),[imgB]);
});
test('features046: adding a tenth photo is rejected before any media is read or submitted',async()=>{
  const f=fixture(),input=new Node();input.files=[{name:'extra.png',type:'image/png',size:1}];
  f.form.querySelectorAll=selector=>selector==='#moment-image-input'?[input]:[];
  f.api.composeMoment({images:Array(9).fill(imgA)});await input.events.get('change')({target:input});
  assert.match(f.calls[0][1],/最多 9/);assert.equal(f.calls.some(call=>call[0]==='moment.create'),false);
});

test('v2.1 favorites keep the contact source even when its message page is not loaded',()=>{const f=fixture({favorites:[{id:'f',messageId:'not-loaded',roleId:'a',type:'text',content:'收藏正文',createdAt:1}]});const html=f.api.render('favorites');assert.match(html,/阿甲/);assert.match(html,/收藏正文/);});
test('v2.1 wallet entry loads missing metadata before reporting a payment absent or painting bills',async()=>{
 for(const entry of ['payment','bills']){const f=fixture({wallet:{balanceCents:100,transactions:[]}},{MutationObserver:class{observe(){}disconnect(){}}});let needed=true,reads=0;f.window.PipiStateSync={needsMetadata:()=>needed};f.doc.getElementById=()=>f.doc;f.P.onStateChange=()=>()=>{};f.P.closeModal=()=>f.calls.push(['close']);f.P.isReadOnly=()=>false;f.P.ensureMetadata=async()=>{reads++;needed=false;f.data.wallet.transactions=[{id:'t',roleId:'a',direction:'in',type:'transfer',status:'pending',amountCents:1234,createdAt:1}];return true;};if(entry==='payment')await f.api.walletTransaction('t');else await f.internals.walletBills();assert.equal(reads,1);assert.match(f.modal().html,/12.34/);assert.equal(f.calls.some(call=>call[0]==='toast'),false);}
});
