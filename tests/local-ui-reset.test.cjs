// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
test('clearing a session discards unsaved role configuration and all old layout keys',()=>{
  const values=new Map([['pipi.life.layout.old-role','{"category":"photo"}'],['unrelated','keep']]),storage={get length(){return values.size;},key:index=>[...values.keys()][index],getItem:key=>values.get(key)||null,removeItem:key=>values.delete(key)};
  const scope=vm.createContext({window:{Pipi:{},addEventListener(){}},sessionStorage:storage});
  vm.runInContext(read('life-ui.js').replace('window.PipiLife={','window.PipiLife={__session:session,__sessions:sessions,'),scope);
  const api=scope.window.PipiLife;api.__session('old-role').draft={'photo.characterPrompt':'PRIVATE_OLD_ROLE'};api.__session('old-role').data={prompt:'PRIVATE_OLD_DATA'};
  api.reset();assert.equal(api.__sessions.size,0);assert.equal(values.has('pipi.life.layout.old-role'),false);assert.equal(values.get('unrelated'),'keep');assert.deepEqual(Object.keys(api.__session('old-role').draft),[]);assert.equal(api.__session('old-role').data,null);
});
test('clearing a session drops a cancelled persona prompt and the previous persona query',()=>{
  const scope=vm.createContext({window:{Pipi:{}}});
  vm.runInContext(read('personas.js').replace('window.PipiPersonas=',"window.__seed=()=>{retainedDraft={key:'new:',value:{prompt:'PRIVATE_OLD_PROMPT'}};search='PRIVATE_OLD_SEARCH';};window.__read=()=>({retainedDraft,search});window.PipiPersonas="),scope);
  scope.window.__seed();scope.window.PipiPersonas.reset();assert.equal(scope.window.__read().retainedDraft,null);assert.equal(scope.window.__read().search,'');
});
test('clearing a session removes feature searches, selections and detached private photo inputs',async()=>{
  const {appFunction}=require('./fixtures/app-source.cjs');
  let removed=0,input,delivered=false;
  const scope=vm.createContext({Date,window:{Pipi:{},PipiSkins:{configure(){}},PipiHistorySearch:{reset(){}}},
    document:{querySelector:()=>null,querySelectorAll:()=>[],createElement:()=>({click(){},remove(){removed++;}}),body:{append(el){input=el;}}},
    route:{},authEpoch:1,systemFilePicker:null,afterOverlayBack:async()=>{},clearTimeout(){},clearInterval(){},
    viewStack:{reset(){}},view:{dataset:{},querySelector:()=>null},icons:{},stopSpeech(){},isLocalMode:()=>false,
    emojiRecentTimer:0,field:()=>"",lastStatus:null,retryConnection(){},clearSessionMemory:()=>scope.window.PipiFeatures.reset()});
  for(const key of ['profileAvatarImages','previewWarmups','chatImageSizes','chatPreviewStatus','chatHistoryWindows'])scope[key]=new Map();
  vm.runInContext(read('features.js').replace('window.PipiFeatures =',"window.__seed=()=>{ui.favoriteQuery='PRIVATE_OLD_SEARCH';ui.favoriteSelection=new Set(['old-favorite']);savingMomentCovers.add('old-role');};window.__read=()=>({query:ui.favoriteQuery,selection:ui.favoriteSelection,covers:savingMomentCovers.size});window.PipiFeatures ="),scope);
  vm.runInContext(appFunction('pickFiles','app')+appFunction('renderAuth','app'),scope);
  scope.window.__seed();
  scope.pickFiles({accept:'image/*',id:'moment-camera-file'},()=>{delivered=true;});
  assert.equal(input.id,'moment-camera-file');
  scope.renderAuth(false);
  const value=scope.window.__read();
  assert.equal(value.query,'');assert.equal(value.selection,null);assert.equal(value.covers,0);
  assert.equal(scope.systemFilePicker,null);assert.equal(removed,1);
  input.files=[{}];await input.onchange();assert.equal(delivered,false);
});

test('discarding the current friend edit keeps other friend drafts and all saved layout preferences',()=>{
 const values=new Map([['pipi.life.layout.one','{"category":"photo"}'],['pipi.life.layout.two','{"category":"schedule"}']]),storage={get length(){return values.size;},key:index=>[...values.keys()][index],getItem:key=>values.get(key)||null,removeItem:key=>values.delete(key)},scope=vm.createContext({window:{Pipi:{},addEventListener(){}},sessionStorage:storage});
 vm.runInContext(read('life-ui.js').replace('window.PipiLife={','window.PipiLife={__session:session,__sessions:sessions,'),scope);const api=scope.window.PipiLife,one=api.__session('one'),two=api.__session('two');one.readingImages.add('one');two.readingImages.add('two');assert.equal(api.hasUnsavedDraft('one'),true);api.discardDraft('one');assert.equal(api.hasUnsavedDraft('one'),false);assert.equal(api.hasUnsavedDraft('two'),true);assert.equal(api.__sessions.get('two'),two);assert.equal(values.size,2);
});
