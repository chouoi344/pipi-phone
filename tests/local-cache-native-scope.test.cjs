'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Factory=require('../public/local-cache.js');
const A='a'.repeat(64),B='b'.repeat(64),C='c'.repeat(64),at=1800000000000;
const POINTER='pipi.local-cache.scope.v1',EPOCH='pipi.local-cache.epoch.v1';

function stored(scope,{expired=false,future=false,wrongScope=false}={}){
  const row={id:'head-'+scope[0],roleId:'friend',sender:'assistant',type:'text',content:'scope '+scope[0],createdAt:at,status:'sent'};
  const value={schema:1,scope:wrongScope?A:scope,at:expired?at-Factory.maxAge-1:future?at+60001:at,paged:true,epoch:'epoch-'+scope[0],cursor:'cursor-'+scope[0],revision:7,count:1,active:'friend',state:{revision:7,profile:{name:'self'},roles:[{id:'friend',name:'friend '+scope[0]}],settings:{timezone:'Asia/Shanghai'}},heads:[row],pages:[{roleId:'friend',headId:row.id,count:1,loaded:true,hasMore:false,detached:false,visited:at}]};
  return {meta:new Map([['checkpoint',value],['ui',[{kind:'draft',roleId:'friend',version:1,value:{roleId:'friend',text:'draft '+scope[0]}},{kind:'view',version:1,value:{route:{name:'chat',arg:'friend'},skin:{id:'waterdrop',waterdropActivated:true}}}]]]),messages:new Map([[row.id,row]]),drafts:new Map([['draft:friend',{text:'draft '+scope[0]}]])};
}

// Controlled IDB event sequencing: only existing database metadata is needed
// for this recovery. Any unexpected message scan/write fails the test.
function fixture(options={}){
  const data=new Map([['pipi-cache-'+A,stored(A)],['pipi-cache-'+B,stored(B,options)]]),values=new Map([[POINTER,JSON.stringify({scope:A,ticket:'old-ticket'})],[EPOCH,'old-ticket']]),operations=[];
  const storage={get length(){return values.size;},key:index=>[...values.keys()][index]??null,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
  let beforeRead=()=>{},blocked=null;
  const indexedDB={open(name){
    operations.push({op:'open',name});const request={};
    queueMicrotask(()=>{
      if(!data.has(name))data.set(name,{meta:new Map(),messages:new Map(),drafts:new Map()});
      const tables=data.get(name);
      const db={close(){},objectStoreNames:{contains:key=>Object.hasOwn(tables,key)},transaction(names,mode){
        operations.push({op:'transaction',name,names,mode});let count=0,finished=false;
        const tx={abort(){finished=true;queueMicrotask(()=>tx.onabort?.());},objectStore(store){
          assert.ok(names.includes(store));
          return {get(key){
            assert.equal(store,'meta','Recovery must not scan messages or drafts');count++;const result={};
            queueMicrotask(async()=>{
              try{await beforeRead({name,store,key});if(blocked?.name===name)await blocked.promise;result.result=structuredClone(tables[store].get(key));result.onsuccess?.();}
              catch(error){tx.error=error;tx.onabort?.();finished=true;}
              count--;setImmediate(()=>{if(!finished&&!count){finished=true;tx.oncomplete?.();}});
            });return result;
          },clear(){assert.equal(mode,'readwrite');tables[store].clear();setImmediate(()=>{if(!finished&&!count){finished=true;tx.oncomplete?.();}});}};
        }};return tx;
      }};request.result=db;request.onsuccess?.();
    });return request;
  }};
  const cache=Factory.create({indexedDB,storage,now:()=>at});
  return {cache,indexedDB,storage,data,values,operations,onRead:fn=>beforeRead=fn,pause(name='pipi-cache-'+B){let release;blocked={name,promise:new Promise(resolve=>release=resolve)};return ()=>{blocked=null;release();};}};
}

test('native authorized scope repairs a rolled-back pointer using only its fresh IDB checkpoint',async()=>{
  const f=fixture(),old=structuredClone(f.data.get('pipi-cache-'+A));
  const restored=await f.cache.preload(B);
  assert.equal(restored.scope,B);assert.equal(restored.checkpoint.scope,B);assert.equal(restored.checkpoint.state.messages[0].content,'scope b');
  assert.equal(restored.ui.drafts[0].text,'draft b');assert.equal(restored.ui.skin.id,'waterdrop');
  assert.equal(f.cache.peekScope(),B);assert.equal(f.cache.scope,'','Offline recovery must not confirm an authenticated writable session');
  assert.deepEqual(f.data.get('pipi-cache-'+A),old,'Do not delete or read the database named by the stale pointer');
  assert.ok(f.operations.every(op=>op.name==='pipi-cache-'+B));
  assert.ok(f.operations.filter(op=>op.op==='transaction').every(op=>op.mode==='readonly'&&op.names.length===1&&op.names[0]==='meta'));
  f.cache.close();
});

test('absent, empty or invalid native authorization never repairs the current pointer',async()=>{
  for(const hint of [undefined,'','not-a-scope']){
    const f=fixture(),restored=await f.cache.preload(hint);assert.equal(restored.scope,A);assert.equal(f.cache.peekScope(),A);
    assert.ok(f.operations.every(op=>op.name==='pipi-cache-'+A));f.cache.close();
  }
});

test('a different account database must not supply missing, mismatched or expired native snapshots',async()=>{
  const missing=fixture();missing.data.delete('pipi-cache-'+B);
  assert.equal(await missing.cache.preload(B),null);assert.equal(missing.cache.peekScope(),A);missing.cache.close();
  const wrong=fixture({wrongScope:true});assert.equal(await wrong.cache.preload(B),null);assert.equal(wrong.cache.peekScope(),A);wrong.cache.close();
  for(const options of [{expired:true},{future:true}]){
    const f=fixture(options);await assert.rejects(f.cache.preload(B),/过期/);assert.equal(f.cache.peekScope(),A);
    assert.ok(f.operations.every(op=>op.name==='pipi-cache-'+B));f.cache.close();
  }
});

test('logout intent and pending physical cleanup prohibit native pointer recovery',async()=>{
  for(const key of ['pipi.logout-pending','pipi.local-cache.pending.'+B]){
    const f=fixture();f.values.set(key,B);assert.equal(await f.cache.preload(B),null);assert.equal(f.cache.peekScope(),A);assert.equal(f.operations.length,0);assert.equal(f.values.get(key),B);f.cache.close();
  }
});

test('logout, ticket rotation or a newer pointer during the IDB read cannot revive a native scope',async()=>{
  for(const change of [f=>f.values.set('pipi.logout-pending',B),f=>f.values.set('pipi.local-cache.pending.'+B,'pending'),f=>f.values.set(EPOCH,'new-ticket'),f=>f.values.set(POINTER,JSON.stringify({scope:C,ticket:'old-ticket'}))]){
    const f=fixture();let once=false;f.onRead(()=>{if(!once){once=true;change(f);}});
    await assert.rejects(f.cache.preload(B),error=>error.stale===true);
    assert.notEqual(f.cache.peekScope(),B);assert.equal(f.data.get('pipi-cache-'+A).messages.size,1);f.cache.close();
  }
});

test('native scope recovery does not hide a transient storage error or mark it saved',async()=>{
  const f=fixture();let once=true;f.onRead(()=>{if(once){once=false;throw new DOMException('fixture read failure','AbortError');}});
  await assert.rejects(f.cache.preload(B),{name:'AbortError'});assert.equal(f.cache.peekScope(),A);
  assert.equal((await f.cache.preload(B)).scope,B);f.cache.close();
});

test('native expiry cancels its exact in-flight recovery while preserving the old pointer and database',async()=>{
  const f=fixture(),pointer=f.values.get(POINTER),old=structuredClone(f.data.get('pipi-cache-'+A)),release=f.pause();let entered;
  const started=new Promise(resolve=>entered=resolve);f.onRead(({name})=>{if(name==='pipi-cache-'+B)entered();});
  const recovery=f.cache.preload(B).then(value=>({value}),error=>({error}));await started;
  assert.equal(f.cache.recoveringScope,B);assert.equal(f.cache.peekScope(),A);
  await f.cache.clear(B);
  const result=await recovery;assert.equal(result.error.stale,true);assert.equal(f.cache.recoveringScope,'');
  assert.equal(f.values.get(POINTER),pointer);assert.deepEqual(f.data.get('pipi-cache-'+A),old);assert.equal(f.data.get('pipi-cache-'+B).messages.size,0);
  release();f.cache.close();
});

test('late native expiry for a cancelled recovery cannot reset or clear the replacement session',async()=>{
  const f=fixture(),release=f.pause();let entered;const started=new Promise(resolve=>entered=resolve);
  f.onRead(({name})=>{if(name==='pipi-cache-'+B)entered();});
  const recovery=f.cache.preload(B).then(value=>({value}),error=>({error}));await started;
  f.data.set('pipi-cache-'+C,stored(C));f.values.set(POINTER,JSON.stringify({scope:C,ticket:'old-ticket'}));await f.cache.bind(C);
  const generation=f.cache.generation,selected=f.values.get(POINTER);await f.cache.clear(B);
  assert.equal((await recovery).error.stale,true);assert.equal(f.cache.peekScope(),C);assert.equal(f.cache.scope,C);assert.equal(f.cache.generation,generation);assert.equal(f.values.get(POINTER),selected);assert.equal(f.data.get('pipi-cache-'+C).messages.size,1);
  release();f.cache.close();
});

test('the native early head uses the verified HTML scope; ordinary web metadata cannot select another account',async()=>{
  const source=fs.readFileSync(require.resolve('../public/local-cache.js'),'utf8');
  for(const native of [true,false]){
    const f=fixture(),events=new Map();
    const context={indexedDB:f.indexedDB,localStorage:f.storage,performance,AbortController,console,CustomEvent,
      navigator:{userAgent:native?'Chrome/124.0 PipiPhoneAndroid/1.0':'Chrome/124.0'},document:{querySelector:()=>({content:B})},
      Date:class extends Date{static now(){return at;}},setTimeout:()=>1,clearTimeout(){},addEventListener:(name,fn)=>events.set(name,fn),removeEventListener:name=>events.delete(name),dispatchEvent(){},fetch:async()=>Response.json({authenticated:false})};
    vm.runInNewContext(source,context);const cache=context.PipiLocalCache,restored=await cache.preload();
    assert.equal(restored.scope,native?B:A);assert.equal(cache.peekScope(),native?B:A);await cache.takeStatus();cache.close();f.cache.close();
  }
});
