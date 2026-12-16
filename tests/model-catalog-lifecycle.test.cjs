// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Catalog=require('../lib/engine/model-catalog.cjs');
const file=dir=>path.join(dir,'model-catalog-v1.json');
const data=id=>({test:{models:[{id,limit:{context:8192}}]}});
const response=id=>({ok:true,json:async()=>data(id)});
function directory(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-catalog-'));
  t.after(()=>{Catalog.resetCache();fs.rmSync(dir,{recursive:true,force:true});});
  return dir;
}
function delayed(){
  const gate=Promise.withResolvers(),signals=[];
  const task=Catalog.warmPublicCatalog((_,{signal})=>{signals.push(signal);return gate.promise;});
  assert.equal(signals.length,1);
  return {task,signals,finish:()=>gate.resolve(response('obsolete')),fail:()=>gate.reject(Error('stopped'))};
}
test('normal writes, refresh and atomic rename failure preserve the last complete catalog',async t=>{
  const dir=directory(t);
  Catalog.configureCache(dir);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const read=()=>JSON.parse(fs.readFileSync(file(dir),'utf8')).rows.map(row=>row.id);
  for(const id of ['first','second']){
    await Catalog.warmPublicCatalog(async()=>response(id));
    assert.deepEqual(read(),[id]);
    now+=86400001;
  }
  const rename=t.mock.method(fs,'renameSync',()=>{throw Error('write denied');});
  await Catalog.warmPublicCatalog(async()=>response('third'));
  assert.equal(rename.mock.callCount(),1);
  assert.deepEqual(read(),['second']);
  assert.deepEqual(fs.readdirSync(dir),[path.basename(file(dir))]);
});
test('switching cache targets cancels the old response without hijacking either directory',async t=>{
  const a=directory(t),b=directory(t);
  Catalog.configureCache(a);
  const old=delayed();
  Catalog.configureCache(b);
  assert.ok(old.signals[0].aborted);
  await Catalog.warmPublicCatalog(async()=>response('current'));
  old.finish();await old.task;
  assert.deepEqual(fs.readdirSync(a),[]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file(b),'utf8')).rows.map(row=>row.id),['current']);
  assert.equal((await Catalog.metadata('current')).capacity.value,8192);
});
test('reset during JSON decoding discards stale data and never starts a fallback request',async t=>{
  const dir=directory(t),decoding=Promise.withResolvers(),body=Promise.withResolvers();
  Catalog.configureCache(dir);
  let calls=0;
  const task=Catalog.metadata('old',{entry:{base_model:'other'},waitForRemote:true,fetchImpl:async()=>{
    calls++;return {ok:true,json:()=>{decoding.resolve();return body.promise;}};
  }});
  await decoding.promise;
  Catalog.resetCache();Catalog.configureCache(dir);
  body.resolve(data('old'));await task;
  assert.equal(calls,1);assert.deepEqual(fs.readdirSync(dir),[]);
});
for(const replace of [false,true])test('late refresh cannot write to a '+(replace?'replaced':'deleted')+' directory',async t=>{
  const dir=directory(t);
  Catalog.configureCache(dir);
  const old=delayed();
  fs.rmdirSync(dir);
  if(replace)fs.mkdirSync(dir);
  old.finish();await old.task;
  assert.equal(fs.existsSync(dir),replace);
  if(replace)assert.deepEqual(fs.readdirSync(dir),[]);
});
test('real app.close stops only its own refresh, even if the transport ignores abort',async t=>{
  const {createApp}=require('../scripts/sample-data.cjs');
  const start=async()=>{
    const app=createApp({dataDir:directory(t),host:'127.0.0.1',port:0});
    t.after(async()=>{if(app.server.listening)await app.close();});
    await app.listen();return app;
  };
  const first=await start(),second=await start();
  const old=delayed();
  await first.close();
  assert.equal(old.signals[0].aborted,false);
  await second.close();
  old.finish();await old.task;
  assert.ok(old.signals[0].aborted);
  assert.equal(fs.existsSync(file(first.dataDir)),false);
  assert.equal(fs.existsSync(file(second.dataDir)),false);
});
test('aborted fetch rejection does not retry and closing the latest owner restores the previous one',async t=>{
  const a=directory(t),b=directory(t);
  const closeA=Catalog.openCache(a),closeB=Catalog.openCache(b),old=delayed();
  closeB();old.fail();await old.task;
  assert.equal(old.signals.length,1);
  assert.ok(old.signals[0].aborted);
  await Catalog.warmPublicCatalog(async()=>response('live'));
  assert.equal(fs.existsSync(file(a)),true);
  assert.deepEqual(fs.readdirSync(b),[]);
  closeA();
});
