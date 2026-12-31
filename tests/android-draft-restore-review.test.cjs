// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const draftFunctions=app.slice(app.indexOf('  function persistChatDrafts('),app.indexOf('  function captureAndroidPage('));
const restore=app.slice(app.indexOf('  function restoreAndroidPage('),app.indexOf('  function restoreAndroidAnchor('));
test('editing stays debounced while quoting, unquoting and clearing start a save immediately',()=>{
  const saves=[];
  const env=vm.createContext({state:{},drafts:new Map(),route:{name:'chat',arg:'a'},composeText:'',quoteId:'',
    composerSelection:{start:0,end:0},composerScroll:{input:0,emoji:0},composeComposing:false,
    window:{PipiPageState:{schedule:options=>saves.push(options?.immediate)}}});
  vm.runInContext(draftFunctions,env);
  for(const c of '草稿内容'){env.composeText+=c;env.persistChatDrafts();}
  env.quoteId='q';env.persistChatDrafts();env.persistChatDrafts();
  env.quoteId='';env.persistChatDrafts();
  env.composeText='';env.persistChatDrafts();
  assert.deepEqual(saves,[false,false,false,false,true,true,true]);
});
for(const [name,text]of [['离线已清空',''],['离线已修改','离线后来写的新草稿']])test(name+'：真实恢复链覆盖旧sessionStorage，随后常规恢复不复活旧文字',()=>{
  const cache={mediaThumbnails:true,drafts:text?[{roleId:'alpha',text}]:[],chats:[],chatsTop:0,contactsTop:0,route:{name:'chat',arg:'alpha'},stack:[]};
  const storage=new Map([['drafts',JSON.stringify({alpha:{text:'离线前的旧草稿',quote:'old-quote'}})]]);
  const scope=vm.createContext({sessionConfirmed:false,mediaThumbnails:false,state:{roles:[{id:'alpha'}]},drafts:new Map(),composeText:'',quoteId:'',route:{name:'chat',arg:'alpha'},composerSelection:{start:0,end:0},composerScroll:{input:0,emoji:0},window:{PipiPageState:{restore:()=>cache,schedule(){}}},roleById:id=>id==='alpha',androidReadings:new Map(),chatScrolls:new Map(),chatHistoryWindows:new Map(),restoredPage:true,androidInboxEntry:false,chatDraftKey:'drafts',sessionStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)}});
  vm.runInContext(draftFunctions+restore+'restoreAndroidPage();restoreChatDrafts();',scope);
  assert.equal(scope.mediaThumbnails,true);assert.equal(scope.composeText,text);assert.equal(scope.quoteId,'');
  assert.equal(storage.has('drafts'),false);if(text)assert.equal(scope.drafts.get('alpha').text,text);
});
