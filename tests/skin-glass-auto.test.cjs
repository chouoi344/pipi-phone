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
    window:{dispatchEvent:e=>events[e.type]?.(e),addEventListener:(e,f)=>events[e]=f},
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

test('waterdrop always defaults to full glass across all devices and clears legacy glass preferences',()=>{
 for(const stored of [null,'auto','balanced','lite','full']){
  for(const device of [{deviceMemory:4},{hardwareConcurrency:4},{userAgent:'Android; wv) Chrome/83.0'},{userAgent:'Android Chrome/99.0 PipiPhoneAndroid/1.0'},{deviceMemory:undefined,hardwareConcurrency:undefined}]){
   const store=new Map();
   if(stored)store.set('pipi.appearance.glass',stored);
   store.set('pipi.appearance.slowGlass','1');
   const b=openBrowser(device,store);
   assert.equal(b.root.dataset.glass,'full');
   assert.equal(b.skins.glassChoice,'full');
   assert.equal(b.store.has('pipi.appearance.glass'),false);
   assert.equal(b.store.has('pipi.appearance.slowGlass'),false);
  }
 }
});
test('waterdrop attaches no scroll downgrade sampler and classic stays unaffected',()=>{
 const b=openBrowser();
 assert.equal(b.events.scroll,undefined);
 assert.equal(b.root.dataset.glass,'full');
 assert.equal(b.skins.glassChoice,'full');
 assert.equal(b.store.has('pipi.appearance.slowGlass'),false);
 b.skins.select('classic');assert.equal(b.root.dataset.glass,'full');
});
