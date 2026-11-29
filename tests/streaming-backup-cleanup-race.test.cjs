// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const FixtureState=require('./fixtures/stored-state.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{setTimeout:wait}=require('node:timers/promises');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
async function until(check){const end=Date.now()+3000;while(Date.now()<end){if(check())return;await wait(2);}throw Error('备份清理探针未到达预期阶段');}
test('download completion waits for actual snapshot cleanup; next bad restore preserves state and leaves no prepare directory',async t=>{
  // Only the one-second background poll is controlled. HTTP, cleanup and transfer
  // timeouts stay real, so a random poll cannot impersonate the held backup lock.
  t.mock.timers.enable({apis:['setInterval']});
  let runtime;const createRuntime=Runtime.create;
  t.mock.method(Runtime,'create',options=>(runtime=createRuntime(options)));
  const dataDir=fs.mkdtempSync(path.join(process.env.PIPI_TEST_OUTPUT_ROOT||require('node:os').tmpdir(),'pipi-backup-cleanup-'));
  const initialState=()=>{const state=S.initial();for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))state.settings.modules[module.id]={...R.values(state,module.id),enabled:false};return state;};
  const app=createApp({dataDir,initialState,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],updates:{updateDir:''},fcm:{credentialFile:''}});let release,releaseBackground=()=>{};const gate=new Promise(resolve=>{release=resolve;});t.after(async()=>{release();releaseBackground();await app.close();});await app.listen();const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  function request(route,body){return new Promise((resolve,reject)=>{const payload=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body)),req=http.request(base+route,{method:payload?'POST':'GET',headers:{Cookie:cookie,Connection:'close',...(payload?{Origin:base,'X-CSRF-Token':csrf,'Content-Type':Buffer.isBuffer(body)?'application/x-tar':'application/json','Content-Length':payload.length}:{})}},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.once('error',reject);res.once('end',()=>{const bytes=Buffer.concat(chunks),value=String(res.headers['content-type']).includes('application/json')?JSON.parse(bytes):bytes;if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];if(value.csrfToken)csrf=value.csrfToken;resolve({status:res.statusCode,value});});});req.once('error',reject);req.end(payload);});}
  assert.equal((await request('/api/setup',{password:'Synthetic-cleanup-only-2026!'})).status,200);const prepared=await request('/api/backup/prepare',{includeKeys:false,includeMedia:false});assert.equal(prepared.status,200);
  const rm=fs.promises.rm;let cleanupEntered=false;
  t.mock.method(fs.promises,'rm',async(directory,options)=>{if(path.dirname(directory)===path.join(dataDir,'.streaming-backup')&&path.basename(directory).startsWith('prepare-')){cleanupEntered=true;await gate;}return rm(directory,options);});
  let finished=false;const downloading=request('/api/backup/download?token='+prepared.value.token).then(value=>{finished=true;return value;});await until(()=>cleanupEntered);await wait(15);
  assert.equal(finished,false,'Content-Length must not declare a complete download before the snapshot directory is removed');
  const before=JSON.stringify(FixtureState.readState(app.db));
  assert.equal(runtime.backgroundBusy,false);
  const busy=await request('/api/restore/tar',Buffer.alloc(1024));assert.equal(busy.status,409,JSON.stringify(busy.value));assert.equal(busy.value.code,'BUSY');assert.equal(busy.value.error,'资料正在备份或恢复，请稍后重试','the held snapshot cleanup must own this BUSY response');
  release();const downloaded=await downloading;assert.equal(downloaded.status,200);assert.equal(downloaded.value.length,prepared.value.estimatedBytes);assert.deepEqual(fs.readdirSync(path.join(dataDir,'.streaming-backup')),[]);
  assert.equal((await request('/api/backup/download?token='+prepared.value.token)).status,403);
  // Reproduce the other BUSY source deliberately, without a short timer race.
  // Even with every module disabled, tick stays busy across its awaited job pass.
  let backgroundEntered=false;const backgroundGate=new Promise(resolve=>{releaseBackground=resolve;});
  t.mock.method(R,'runJobs',async()=>{backgroundEntered=true;await backgroundGate;});
  const ticking=runtime.tick();await until(()=>backgroundEntered);assert.equal(runtime.backgroundBusy,true);
  const backgroundBusy=await Promise.all(Array.from({length:8},()=>request('/api/restore/tar',Buffer.alloc(1024))));
  for(const result of backgroundBusy){assert.equal(result.status,409,JSON.stringify(result.value));assert.equal(result.value.code,'BUSY');assert.equal(result.value.error,'后台任务进行中，请完成后再恢复');}
  assert.equal(JSON.stringify(FixtureState.readState(app.db)),before);assert.deepEqual(fs.readdirSync(path.join(dataDir,'.streaming-backup')),[]);
  releaseBackground();await ticking;assert.equal(runtime.backgroundBusy,false);
  const invalid=await request('/api/restore/tar',Buffer.alloc(1024));assert.equal(invalid.status,400,JSON.stringify(invalid.value));assert.equal(invalid.value.code,'BACKUP_FORMAT');assert.equal(JSON.stringify(FixtureState.readState(app.db)),before);assert.deepEqual(fs.readdirSync(path.join(dataDir,'.streaming-backup')),[]);
  t.diagnostic(JSON.stringify({storageLock:busy,background:{...backgroundBusy[0],concurrentRequests:backgroundBusy.length},afterBackground:invalid}));
});
