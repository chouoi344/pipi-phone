'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {appFunction}=require('./fixtures/app-source.cjs');
const source=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');

test('changing friends on role-config confirms the draft even when the route name stays the same',()=>{
  const prompts=[],scope=vm.createContext({modalSaveInProgress:false,modalOpen:false,route:{name:'role-config',arg:'alice'},hasPageDraft:()=>true,confirmPageLeave:leave=>prompts.push(leave)});
  vm.runInContext(appFunction('showView','app'),scope);
  scope.showView('role-config',{roleId:'bob'});
  assert.equal(prompts.length,1);assert.equal(scope.route.arg,'alice');
});

test('ordinary Back confirms dirty configuration before either a history traversal or empty-stack fallback',()=>{
  for(const stack of [[],[{name:'chats'}]]){
    let dirty=true,back=0,prompts=0,destination='';
    const scope=vm.createContext({overlayBackPending:false,overlayStack:{back:()=>false},hasPageDraft:()=>dirty,confirmPageLeave:leave=>{prompts++;scope.confirm=leave;},navStack:stack,history:{back(){back++;}},route:{name:'providers'},showView:name=>destination=name});
    vm.runInContext(appFunction('goBack','app'),scope);scope.goBack();
    assert.equal(prompts,1);assert.equal(back,0);assert.equal(destination,'');
    dirty=false;scope.confirm();
    assert.equal(back,stack.length?1:0);assert.equal(destination,stack.length?'':'chats');
  }
});

test('system Back between two friends on role-config restores the current history entry and confirms the draft',()=>{
  let listener,prompts=0,pushed=0,navigated=0;
  const scope=vm.createContext({window:{addEventListener(_event,handler){listener=handler;}},history:{replaceState(){},pushState(){pushed++;}},route:{name:'role-config',arg:'alice'},navStack:[],overlayBackPending:false,bootStale:false,childDialog:null,modalOpen:false,chatSelection:null,viewStack:null,hasPageDraft:()=>true,confirmPageLeave:()=>prompts++,closeChatPanel:()=>false,showView:()=>navigated++});
  const line=source.match(/^  history\.replaceState\(.*window\.addEventListener\('popstate'.*$/m)[0];
  vm.runInContext(line,scope);listener({state:{route:{name:'role-config',arg:'bob'},stack:[]}});
  assert.equal(prompts,1);assert.equal(pushed,1);assert.equal(navigated,0);assert.equal(scope.route.arg,'alice');
});
