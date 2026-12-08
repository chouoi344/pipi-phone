// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {appFunction}=require('./fixtures/app-source.cjs');

function focusFixture({keyboard=true,excluded=false,fixed=false,height=80,top=300,scroll=0,max=900}={}){
  const container={scrollTop:scroll,clientHeight:400,scrollHeight:400+max,getBoundingClientRect:()=>({top:0,bottom:400})};
  const parent={parentElement:container},field={tagName:'INPUT',type:'text',parentElement:parent,matches:selector=>selector.startsWith('input')||excluded,closest:selector=>selector.startsWith('.modal-body')?container:null,getBoundingClientRect:()=>({top,bottom:top+height})};
  const context=vm.createContext({document:{documentElement:{dataset:{pipiSoftKeyboard:String(keyboard)}},activeElement:field},getComputedStyle:node=>({overflowY:'auto',position:fixed&&node===parent?'fixed':'static'})});
  vm.runInContext(appFunction('isEditableField','app')+'\n'+appFunction('ensureFocusedControlVisible','app'),context);
  return {container,context};
}
test('keyboard form avoidance reveals a covered field and leaves a visible field still',()=>{
  const covered=focusFixture({top:370});covered.context.ensureFocusedControlVisible();assert.equal(covered.container.scrollTop,70);
  const visible=focusFixture();visible.context.ensureFocusedControlVisible();assert.equal(visible.container.scrollTop,0);
});
test('keyboard form avoidance keeps a tall textarea top visible and clamps the scroll range',()=>{
  const tall=focusFixture({top:100,height:600});tall.context.ensureFocusedControlVisible();assert.equal(tall.container.scrollTop,84);
  const end=focusFixture({top:370,scroll:890});end.context.ensureFocusedControlVisible();assert.equal(end.container.scrollTop,900);
});
test('closed keyboard, self-managed inputs and fixed ancestors do not move the form',()=>{
  for(const options of [{keyboard:false},{excluded:true},{fixed:true}]){const f=focusFixture({...options,top:370});f.context.ensureFocusedControlVisible();assert.equal(f.container.scrollTop,0);}
});

function panelFixture(touch=true){
  const viewport=new EventTarget(),window=new EventTarget(),frames=new Map(),timers=new Map();viewport.height=844;window.visualViewport=viewport;
  let removed=0,controls=0,updates=0,id=0;
  const extras={remove(){removed++;}},input={isConnected:true,inputMode:'none'};
  const context=vm.createContext({window,innerHeight:844,navigator:{maxTouchPoints:touch?1:0},matchMedia:()=>({matches:touch}),view:{querySelector:()=>extras},syncComposerControls(){controls++;},updateComposer(){updates++;},setTimeout(fn,delay){const key=++id;timers.set(key,{fn,delay});return key;},clearTimeout:key=>timers.delete(key),requestAnimationFrame(fn){const key=++id;frames.set(key,fn);return key;},cancelAnimationFrame:key=>frames.delete(key)});
  vm.runInContext('let panel="emoji",pendingKeyboardPanel=null;'+appFunction('useComposerKeyboard','app')+';globalThis.readPanel=()=>panel;',context);
  return {context,input,viewport,window,timers,frames,get removed(){return removed;},get controls(){return controls;},get updates(){return updates;}};
}
test('touch keyboard switch clears emoji mode and updates send controls before composition can block rendering',()=>{
  const f=panelFixture();f.context.useComposerKeyboard(f.input);assert.equal(f.context.readPanel(),'');assert.equal(f.input.inputMode,'text');assert.equal(f.controls,1);assert.equal(f.updates,1);assert.equal(f.removed,0);
  f.viewport.dispatchEvent(new Event('resize'));assert.equal(f.frames.size,0,'an unchanged viewport keeps its panel until the deadline');
  f.viewport.height=460;f.viewport.dispatchEvent(new Event('resize'));assert.equal(f.frames.size,1);[...f.frames.values()][0]();assert.equal(f.removed,1);assert.equal(f.timers.size,0);
});
test('touch keyboard transition expires after 140ms and desktop switches synchronously',()=>{
  const touch=panelFixture();touch.context.useComposerKeyboard(touch.input);assert.equal([...touch.timers.values()][0].delay,140);[...touch.timers.values()][0].fn();assert.equal(touch.removed,1);
  const desktop=panelFixture(false);desktop.context.useComposerKeyboard(desktop.input);assert.equal(desktop.context.readPanel(),'');assert.equal(desktop.updates,1);assert.equal(desktop.timers.size,0);assert.equal(desktop.removed,1);
});
