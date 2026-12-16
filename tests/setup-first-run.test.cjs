// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createApp}=require('../server.cjs');
const password='Isolated-first-run-password';
async function fixture(t,options={},seed){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-first-run-'));let app,origin,cookie='';
  async function start(){app=createApp({dataDir,host:'127.0.0.1',port:0,...options});await app.listen();origin='http://127.0.0.1:'+app.server.address().port;}
  if(seed)seed(dataDir);
  await start();t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  return {dataDir,get app(){return app;},async restart(){await app.close();await start();},async request(route,body,headers={}){
    const response=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Connection:'close',Cookie:cookie,...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json'}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    return {status:response.status,value:await response.json(),headers:response.headers};
  }};
}
async function assertNoSetupToken(f){
  const {status,value}=await f.request('/api/status');
  assert.equal(status,200);
  for(const field of ['setupTokenRequired','setupToken'])assert.equal(Object.hasOwn(value,field),false);
  assert.equal(fs.existsSync(path.join(f.dataDir,'setup-token.txt')),false);
  assert.equal(f.app.db.prepare("SELECT 1 FROM meta WHERE key='setupToken'").get(),undefined);
  return value;
}
for(const trustProxy of ['', 'loopback'])test('first setup accepts name and password behind a proxy: '+(trustProxy||'disabled proxy'),async t=>{
  const f=await fixture(t,{trustProxy}),headers={'X-Forwarded-For':'198.51.100.9','X-Forwarded-Proto':'https'};
  assert.equal((await assertNoSetupToken(f)).setupRequired,true);
  const result=await f.request('/api/setup',{displayName:'First profile',password},headers);assert.equal(result.status,200);assert.equal(result.value.state.profile.name,'First profile');
  assert.equal(/; Secure/.test(result.headers.get('set-cookie')),Boolean(trustProxy));
  assert.equal((await f.request('/api/setup',{password})).status,409);
  const before=f.app.db.prepare('SELECT json FROM app WHERE id=1').get().json;
  await f.restart();assert.equal((await f.request('/api/state')).status,200);assert.equal(f.app.db.prepare('SELECT json FROM app WHERE id=1').get().json,before);
  assert.equal((await assertNoSetupToken(f)).setupRequired,false);
  assert.equal((await f.request('/api/login',{password})).status,200);
});
test('concurrent first setup creates only the winning account',async t=>{
  const f=await fixture(t),attempts=[{password,displayName:'Winner A'},{password:password+'-B',displayName:'Winner B'}];
  const results=await Promise.all(attempts.map(body=>f.request('/api/setup',body)));
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  const winner=results.findIndex(result=>result.status===200),loser=1-winner;
  assert.equal((await f.request('/api/state')).value.profile.name,attempts[winner].displayName);
  assert.equal((await f.request('/api/login',{password:attempts[loser].password})).status,401);
  assert.equal((await f.request('/api/login',{password:attempts[winner].password})).status,200);
});
test('an unfinished legacy installation loses its obsolete file and metadata before registration',async t=>{
  const f=await fixture(t),token='legacy-unused-token',tokenFile=path.join(f.dataDir,'setup-token.txt');
  f.app.db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run('setupToken',token);fs.writeFileSync(tokenFile,token+'\n');
  await f.restart();assert.equal((await assertNoSetupToken(f)).setupRequired,true);
  assert.equal((await f.request('/api/setup',{password},{'X-Forwarded-For':'198.51.100.3'})).status,200);
  assert.equal((await assertNoSetupToken(f)).setupRequired,false);
});
test('upgrading a registered installation preserves its password, profile and current session',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/setup',{displayName:'已注册的朋友',password})).status,200);
  const db=f.app.db;
  db.exec("DELETE FROM meta WHERE key='accountInitialized'; INSERT INTO meta VALUES('setupToken','')");
  const previous=db.prepare("SELECT value FROM meta WHERE key='password'").get().value;
  await f.restart();
  assert.equal((await assertNoSetupToken(f)).setupRequired,false);
  assert.equal((await f.request('/api/state')).value.profile.name,'已注册的朋友');
  assert.equal(f.app.db.prepare("SELECT value FROM meta WHERE key='password'").get().value,previous);
  assert.equal((await f.request('/api/setup',{password:password+'-other'})).status,409);
  assert.equal((await f.request('/api/login',{password})).status,200);
});
test('a retained Compose environment cannot re-enable the old setup step or reopen registration',async t=>{
  const previous=process.env.REQUIRE_SETUP_TOKEN;
  t.after(()=>{if(previous===undefined)delete process.env.REQUIRE_SETUP_TOKEN;else process.env.REQUIRE_SETUP_TOKEN=previous;});
  process.env.REQUIRE_SETUP_TOKEN='1';
  const f=await fixture(t,{trustProxy:'loopback'});
  assert.equal((await assertNoSetupToken(f)).setupRequired,true);
  assert.equal((await f.request('/api/setup',{displayName:'Existing deployment',password})).status,200);
  await f.restart();
  assert.equal((await assertNoSetupToken(f)).setupRequired,false);
  assert.equal((await f.request('/api/setup',{password:password+'-other'})).status,409);
  assert.equal((await f.request('/api/login',{password})).status,200);
});

for(const storage of ['inline','table','empty'])test('first password preserves '+storage+' chats',async t=>{
  const S=require('../lib/state.cjs'),{DatabaseSync}=require('node:sqlite');
  const state=S.initial();S.apply(state,'role.save',{name:'旧友'});
  if(storage!=='empty')for(const text of ['旧消息一','旧消息二','旧消息三'])S.message(state,state.roles[0],'user',text);
  if(storage==='inline')Object.assign(state.messages[0],{type:'image',content:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWS8AAAAASUVORK5CYII='});
  const f=await fixture(t,{initialState:()=>state,mediaTimers:false,mediaMigrationSpace:()=>({available:0,reserve:1024})},storage==='inline'?dir=>{
    const db=new DatabaseSync(path.join(dir,'pipi.sqlite'));db.exec('CREATE TABLE app(id INTEGER PRIMARY KEY,json TEXT NOT NULL)');
    db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(state));db.close();
  }:undefined);
  const store=require('../lib/message-store.cjs'),db=f.app.db;
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value,storage==='inline'?undefined:'table-v1');
  const before=store.readState(db).messages;assert.equal(before.length,storage==='empty'?0:3);
  assert.equal((await f.request('/api/setup',{displayName:'旧资料',password})).status,200);
  assert.deepEqual(store.readState(db).messages,before);
});
