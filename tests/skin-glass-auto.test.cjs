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

test('glass is always full, on weak-looking devices too, and an old saved lite choice is cleared',()=>{
 const store=new Map([['pipi.appearance.glass','lite']]);
 for(const device of [{deviceMemory:4},{hardwareConcurrency:4,deviceMemory:undefined},{}]){
   const b=openBrowser(device,store);
   assert.equal(b.skins.glassChoice,'full'); assert.equal(b.root.dataset.glass,'full');
   assert.equal(store.has('pipi.appearance.glass'),false);
   b.skins.selectGlass('lite');assert.equal(b.root.dataset.glass,'full');
   assert.equal(b.events.scroll,undefined);
 }
 assert.deepEqual(Array.from(openBrowser().skins.glassChoices,choice=>choice.value),['full']);
});

test('switching skins updates root backgroundColor and theme-color meta live without reload',()=>{
 const store=new Map();
 const root={dataset:{},style:{backgroundColor:'#ededed'}};
 const themeMeta={content:'#ededed'};
 const env={
   Event,navigator:{deviceMemory:8,hardwareConcurrency:8,userAgent:'Chrome/158.0'},
   localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
   document:{documentElement:root,querySelector:s=>s==='meta[name="theme-color"]'?themeMeta:null,querySelectorAll:()=>[],addEventListener(){}},
   window:{navigator:{deviceMemory:8,hardwareConcurrency:8},dispatchEvent(){},addEventListener(){}},
   performance:{now:()=>0},requestAnimationFrame(){}
 };
 vm.runInNewContext(source,env);
 const skins=env.window.PipiSkins;
 assert.equal(root.style.backgroundColor,'#ededed');
 assert.equal(themeMeta.content,'#ededed');
 skins.configure({waterdropActivated:true});
 skins.select('waterdrop');
 assert.equal(root.style.backgroundColor,'#eef0f6');
 assert.equal(themeMeta.content,'#e1e6f4');
 skins.select('classic');
 assert.equal(root.style.backgroundColor,'#ededed');
 assert.equal(themeMeta.content,'#ededed');
});
