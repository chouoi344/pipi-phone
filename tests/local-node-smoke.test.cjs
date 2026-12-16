// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
test('an extracted standalone local server serves bundled web assets behind its gate and checkpoints both databases',async t=>{
 const workspace=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'pipi-local-node-smoke-')),runtime=path.join(workspace,'local-node-app','0-test'),defaultPhone=path.join(root,'android/app/src/main/assets/phone'),data=path.join(workspace,'local-node-data');
 t.after(()=>fs.rm(workspace,{recursive:true,force:true,maxRetries:3}));
 await fs.mkdir(runtime,{recursive:true});
 let phone=defaultPhone;
 try{await fs.access(path.join(phone,'bundle.json'));}catch{phone=path.join(workspace,'phone-assets');execFileSync(process.execPath,[path.join(root,'scripts/build-assets.cjs'),'--out',phone],{stdio:'pipe'});}
 const manifest=await require('../scripts/build-local-server.cjs').build(runtime,phone);await fs.cp(phone,path.join(runtime,'phone'),{recursive:true});
 for(const name of ['server.cjs','package.json','lib/media-store.cjs','lib/routes/account.cjs','scripts/migrate-messages.cjs','public/emoji.js','public/moment-visibility.js'])assert.ok(manifest.files.includes(name),name+' is included in APK runtime manifest');
 const secret=crypto.randomBytes(32).toString('hex'),{createApp}=require(path.join(runtime,'server.cjs'));let app;
 try{
  app=createApp({localMode:true,localGateSecret:secret,dataDir:data,host:'127.0.0.1',publicDir:path.join(runtime,'phone')});
  const address=await app.listen(0,'127.0.0.1'),base='http://127.0.0.1:'+address.port;
  let response=await fetch(base+'/');assert.equal(response.status,403);
  response=await fetch(base+'/api/status',{headers:{'X-Pipi-Local-Gate':secret}});assert.equal(response.status,200);const status=await response.json();assert.equal(status.localMode,true);assert.equal(status.setupRequired,true);
  response=await fetch(base+'/',{headers:{'X-Pipi-Local-Gate':secret}});assert.equal(response.status,200);assert.match(response.headers.get('content-security-policy'),/sha256-/);assert.match(await response.text(),/<!doctype html/i);
  response=await fetch(base+'/__local/checkpoint',{method:'POST',headers:{'X-Pipi-Local-Gate':secret}});assert.equal(response.status,200);const checkpoint=await response.json();assert.equal(checkpoint.main.busy,0);assert.equal(checkpoint.memory.busy,0);
  assert.ok((await fs.stat(path.join(data,'pipi.sqlite'))).size>0);assert.ok((await fs.stat(path.join(data,'livingmemory.sqlite'))).size>0);
  response=await fetch(base+'/__local/checkpoint',{method:'POST'});assert.equal(response.status,403);
 }finally{if(app)await app.close();}
});
