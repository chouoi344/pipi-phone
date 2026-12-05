// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs'), path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public/skins.js'),'utf8');
function openBrowser(device={}, store=new Map()) {
  const root = {dataset:{}}, events = {}, list = {id:'chat-messages', isConnected:true};
  let raf, now = 50;
  const env={
    Event,navigator:{deviceMemory:8,hardwareConcurrency:8,userAgent:'Chrome/158.0',...device},
    localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    document:{documentElement:root,querySelectorAll:()=>[],addEventListener:(e,f)=>events[e]=f},
    window:{navigator:{deviceMemory:8,hardwareConcurrency:8,...device},dispatchEvent:e=>events[e.type]?.(e),addEventListener:(e,f)=>events[e]=f},
    performance:{now:()=>now},requestAnimationFrame:f=>{raf=f;}
  };
  vm.runInNewContext(source,env);
  const skins=env.window.PipiSkins;
  skins.configure({waterdropActivated:true}); skins.select('waterdrop');
  return {skins,root,store,events,move(ms,count) {
    for(let i=0;i<count;i++){
      now+=ms;events.scroll({target:list});
      const f=raf;raf=null;if(f) f(now);
    }
  }};
}

test('auto resolves for the device and explicit glass choices persist across visits',()=>{
 const store=new Map();const b=openBrowser({deviceMemory:4},store);
 assert.equal(b.skins.glassChoice,'auto'); assert.equal(b.root.dataset.glass,'lite');
 for(const choice of ['full','lite']){
   b.skins.selectGlass(choice);assert.equal(b.root.dataset.glass,choice);
   assert.equal(openBrowser({},store).skins.glassChoice,choice);
 }
 b.skins.selectGlass('auto');assert.equal(openBrowser({},store).root.dataset.glass,'full');
 assert.equal(b.events.scroll,undefined);
});
