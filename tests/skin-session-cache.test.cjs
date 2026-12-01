// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../public/skins.js'),'utf8'),key='pipi.appearance.skin';
function open(stored){
 const values=new Map([[key,stored]]),root={dataset:{}},events={};
 const context={Event,window:{dispatchEvent:e=>events[e.type]?.(e),addEventListener:(name,fn)=>events[name]=fn},document:{documentElement:root,querySelectorAll:()=>[],addEventListener(){}},localStorage:{getItem:name=>values.get(name)||null,setItem:(name,value)=>values.set(name,value)},navigator:{userAgent:'Android; wv) Chrome/83.0.4103.120 PipiPhoneAndroid/1.0',deviceMemory:4,hardwareConcurrency:4},performance:{now:()=>0},requestAnimationFrame(){},console};
 vm.runInNewContext(source,context);return {skins:context.window.PipiSkins,root,values,events};
}
for(const id of ['classic','waterdrop'])test(`a confirmed ${id} IDB selection survives first online configuration despite the opposite persisted bootstrap value`,async()=>{
 const previous=id==='classic'?'waterdrop':'classic',f=open(previous);assert.equal(f.root.dataset.skin,previous);
 await f.skins.restoreCached({id,waterdropActivated:true});assert.equal(f.root.dataset.skin,id);assert.equal(f.values.get(key),previous,'the stale value reproduces the force-stop observation');
 f.skins.configure({waterdropActivated:true});assert.equal(f.root.dataset.skin,id);assert.equal(f.skins.checkpoint().id,id);
});
test('cached waterdrop proof never overrides an actual revoked server activation',async()=>{
 const f=open('classic');await f.skins.restoreCached({id:'waterdrop',waterdropActivated:true});assert.equal(f.root.dataset.skin,'waterdrop');f.skins.configure({waterdropActivated:false});assert.equal(f.root.dataset.skin,'classic');assert.equal(f.skins.checkpoint().waterdropActivated,false);f.skins.select('waterdrop');assert.equal(f.root.dataset.skin,'classic');
});
test('an unproven cached waterdrop value remains unavailable offline',async()=>{
 const f=open('classic');await f.skins.restoreCached({id:'waterdrop',waterdropActivated:false});assert.equal(f.root.dataset.skin,'classic');assert.equal(f.skins.checkpoint(),null);
});
test('a new explicit classic selection wins over both an earlier and a late cache result',async()=>{
 for(const cacheFirst of [true,false]){const f=open('waterdrop');if(cacheFirst)await f.skins.restoreCached({id:'waterdrop',waterdropActivated:true});await f.skins.select('classic');if(!cacheFirst)await f.skins.restoreCached({id:'waterdrop',waterdropActivated:true});f.skins.configure({waterdropActivated:true});assert.equal(f.root.dataset.skin,'classic');assert.equal(f.skins.checkpoint().id,'classic');}
});
test('cross-tab selections and later activation revocation retain their original behavior',async()=>{
 const f=open('classic');f.skins.configure({waterdropActivated:true});await f.skins.select('classic');f.values.set(key,'waterdrop');f.events.storage({key});assert.equal(f.root.dataset.skin,'waterdrop');f.skins.configure({waterdropActivated:false});assert.equal(f.root.dataset.skin,'classic');f.skins.configure(null);assert.equal(f.skins.checkpoint(),null);
});
test('a cleared login cannot inherit the previous login activation through a late visual checkpoint',async()=>{
 const f=open('classic');f.skins.configure({waterdropActivated:true});await f.skins.select('waterdrop');f.skins.configure(null);assert.equal(f.root.dataset.skin,'classic');assert.equal(f.skins.checkpoint(),null);f.skins.configure({waterdropActivated:false});await f.skins.restoreCached({id:'waterdrop',waterdropActivated:true});await f.skins.select('waterdrop');assert.equal(f.root.dataset.skin,'classic');assert.equal(f.skins.appearance.waterdropActivated,false);assert.equal(f.skins.checkpoint().waterdropActivated,false);
});
test('the actual online bind path restores only a fresh checkpoint of its verified scope before configuring the skin',async()=>{
 const app=fs.readFileSync(require.resolve('../public/app.js'),'utf8'),begin=app.indexOf('      const ui=await bindSessionCache(status.appSessionScope,ticket);'),end=app.indexOf("      const result=await api('/api/state');",begin);assert.ok(begin>=0&&end>begin);
 for(const mode of ['fresh-classic','fresh-waterdrop','expired','different-scope','revoked','new-selection','stale']){
  const id=mode==='fresh-waterdrop'||mode==='revoked'?'waterdrop':'classic',scope='a'.repeat(64),f=open(id==='classic'?'waterdrop':'classic'),calls=[];
  if(mode==='new-selection')await f.skins.select('classic');
  const cached={scope:mode==='different-scope'?'b'.repeat(64):scope,checkpoint:mode==='expired'?null:{},ui:{skin:{id,waterdropActivated:true}}};
  const env={epoch:3,authEpoch:3,gate:{cancelled:false},bootProblem:'',connection:{setOnline(){}},bindSessionCache:async()=>cached,ticket:'ticket',localUiRestored:false,sessionScope:'',sessionConfirmed:false,localMode:'checking',status:{appSessionScope:scope,appearance:{waterdropActivated:mode!=='revoked'}},syncOptions:()=>({}),window:{PipiLocalCache:{bind:async()=>cached},PipiStateSync:{configure:()=>calls.push('sync')},PipiPageState:{hydrate:()=>calls.push('hydrate'),beginSession:()=>calls.push('begin')},PipiSkins:{restoreCached:async value=>{calls.push('restore');await f.skins.restoreCached(value);if(mode==='stale')env.authEpoch++;},configure:value=>{calls.push('configure');f.skins.configure(value);}}}};
  vm.createContext(env);await vm.runInContext('(async()=>{'+app.slice(begin,end)+'})()',env);
  if(mode==='stale'){assert.equal(calls.includes('configure'),false);assert.equal(calls.includes('begin'),false);continue;}
  const restores=!['expired','different-scope','revoked'].includes(mode);assert.equal(calls.includes('restore'),restores,mode);if(restores)assert.ok(calls.indexOf('restore')<calls.indexOf('configure'));assert.equal(f.root.dataset.skin,mode==='revoked'?'classic':restores?id:'waterdrop',mode);
 }
});
