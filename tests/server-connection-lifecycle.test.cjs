'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createApp}=require('../server.cjs');
const source=fs.readFileSync(path.join(__dirname,'../server.cjs'),'utf8'),entry=source.slice(source.indexOf('if(require.main===module){'));
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function cli({close=async()=>{},listen=async()=>({address:'127.0.0.1',port:0}),constructionError}={}){
  const handlers={},logs=[],exits=[],timers=[],module={},proc={exitCode:0,on(name,fn){handlers[name]=fn;},exit(code){exits.push(code);if(constructionError)throw Object.assign(Error('synthetic process exit'),{exitCode:code});}};let closes=0,thrown;
  try{vm.runInNewContext(entry,{require:{main:module},module,process:proc,logger:{error:(...values)=>logs.push(values.join(' ')),info(){}},VERSION:'synthetic',setTimeout(fn,ms){const timer={fn,ms,cleared:false,unref(){}};timers.push(timer);return timer;},clearTimeout(timer){timer.cleared=true;},createApp(){if(constructionError)throw constructionError;return {listen,close(){closes++;return close();}};}});}catch(error){thrown=error;}
  return {handlers,logs,exits,timers,proc,thrown,get closes(){return closes;}};
}
test('fatal exceptions log and await one orderly shutdown before nonzero exit',async()=>{
  let release;const f=cli({close:()=>new Promise(resolve=>release=resolve)});await turn();f.handlers.uncaughtException(Error('synthetic fatal'));await turn();assert.equal(f.closes,1);assert.deepEqual(f.exits,[]);assert.match(f.logs[0],/Fatal server error:.*synthetic fatal/s);f.handlers.SIGTERM();f.handlers.uncaughtException(Error('second fatal'));await turn();assert.equal(f.closes,1);release();await turn();assert.deepEqual(f.exits,[1]);assert.equal(f.timers[0].cleared,true);
});
test('manual shutdown stays normal while cleanup failures are reported as failures',async()=>{
  const normal=cli();normal.handlers.SIGINT();await turn();assert.equal(normal.closes,1);assert.deepEqual(normal.exits,[0]);
  const failed=cli({close:async()=>{throw Error('synthetic close failure');}});failed.handlers.SIGTERM();await turn();assert.deepEqual(failed.exits,[1]);assert.match(failed.logs.join('\n'),/Unable to close Pipi Phone:.*synthetic close failure/s);
});
test('a hung shutdown has a bounded fatal exit and constructor failures have no TDZ',async()=>{
  const hung=cli({close:()=>new Promise(()=>{})});hung.handlers.uncaughtException(Error('fatal'));await turn();assert.equal(hung.timers[0].ms,10000);hung.timers[0].fn();assert.deepEqual(hung.exits,[1]);
  const failed=cli({constructionError:Error('synthetic constructor')});assert.equal(failed.thrown.exitCode,1);assert.deepEqual(failed.logs,['无法打开资料库，请检查数据目录权限与磁盘空间']);assert.deepEqual(failed.exits,[1]);assert.equal(failed.closes,0);
  const corrupt=cli({constructionError:Object.assign(Error('file is not a database'),{errcode:26})});assert.equal(corrupt.thrown.exitCode,1);assert.deepEqual(corrupt.logs,['资料库文件已损坏或不是有效的资料库（pipi.sqlite），请从备份恢复']);assert.deepEqual(corrupt.exits,[1]);assert.equal(corrupt.closes,0);
});
test('background rejections retain logging and occupied ports retain their concise message',async()=>{
  const rejected=cli();rejected.handlers.unhandledRejection(Error('synthetic background'));await turn();assert.equal(rejected.closes,0);assert.deepEqual(rejected.exits,[]);assert.match(rejected.logs[0],/Unhandled background error:.*synthetic background/s);
  const occupied=cli({listen:async()=>{throw Object.assign(Error('private stack'),{code:'EADDRINUSE',port:18766});}});await turn();assert.deepEqual(occupied.logs,['Port 18766 is already in use by another program.']);assert.deepEqual(occupied.exits,[1]);
});
test('a heartbeat database exception closes only its SSE connection and HTTP remains usable',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-heartbeat-fault-')),app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],fcm:{credentialFile:''}});await app.listen();
  t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});const base='http://127.0.0.1:'+app.server.address().port;
  const setup=await fetch(base+'/api/setup',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({password:'SyntheticHeartbeatOnly!21'})});assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie').split(';')[0];
  const timers=[],logs=[],realInterval=globalThis.setInterval;t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{const timer=realInterval(fn,ms,...args);timers.push({fn,ms});return timer;});t.mock.method(console,'error',(...args)=>logs.push(args));
  const controllers=[new AbortController(),new AbortController()];t.after(()=>controllers.forEach(c=>c.abort()));const feeds=[];
  for(const c of controllers){const response=await fetch(base+'/api/events',{headers:{Cookie:cookie},signal:c.signal});assert.equal(response.status,200);const reader=response.body.getReader();await reader.read();feeds.push(reader);}
  const beats=timers.filter(timer=>timer.ms===15000);assert.equal(beats.length,2);const prepare=app.db.prepare;
  app.db.prepare=function(sql,...args){if(sql==='SELECT expires FROM sessions WHERE hash=? AND expires>?')throw Error('synthetic heartbeat database fault');return prepare.call(this,sql,...args);};
  try{assert.doesNotThrow(()=>beats[0].fn());}finally{app.db.prepare=prepare;}
  assert.equal((await feeds[0].read()).done,true);assert.equal(logs.length,1);assert.equal(JSON.parse(logs[0][0]).message,'SSE heartbeat failed:');
  beats[1].fn();const next=await feeds[1].read();assert.equal(next.done,false);assert.match(Buffer.from(next.value).toString(),/event: heartbeat/);assert.equal((await fetch(base+'/api/status',{headers:{Cookie:cookie}})).status,200);
});
