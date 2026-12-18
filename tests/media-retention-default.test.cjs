// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const S=require('../lib/state.cjs'),{createApp}=require('../server.cjs');
async function fixture(t,{saved,missing=false}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-retention-default-'));let app,cookie='',csrf='',base='';
  async function start(first=false){const options={dataDir:dir,host:'127.0.0.1',port:0,trustProxy:'',providerUrlAllowlist:[],mediaTimers:false,resetPassword:false,updates:{updateDir:''},fcm:{credentialFile:''}};if(first&&(saved!==undefined||missing))options.initialState=()=>{const s=S.initial();if(missing)delete s.settings.mediaRetentionDays;else s.settings.mediaRetentionDays=saved;return s;};app=createApp(options);await app.listen();base='http://127.0.0.1:'+app.server.address().port;}
  t.after(async()=>{await app.close();assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-retention-default-/);fs.rmSync(dir,{recursive:true,force:true});});
  async function request(route,body){const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{Origin:base,'X-CSRF-Token':csrf,'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});const result=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(result.csrfToken)csrf=result.csrfToken;assert.equal(response.status,200,JSON.stringify(result));return result;}
  const password='Retention-default-synthetic-2026!';await start(true);await request('/api/setup',{password});return {request,get db(){return app.db;},read:()=>JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json),async restart(){await app.close();await start();await request('/api/login',{password});}};
}
test('new and missing retention defaults are permanent',async t=>{
  const f=await fixture(t),s=S.initial();
  assert.equal(s.settings.mediaRetentionDays,'forever');
  delete s.settings.mediaRetentionDays;
  assert.equal(S.defaults(s).settings.mediaRetentionDays,'forever');
  assert.equal((await f.request('/api/storage')).retention,'forever');
  assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='retentionForeverV1'").get().value,'1');
});
test('upgrade once before cleanup, preserve subsequent choices and versioned backups',async t=>{
  for(const saved of [7,30,90,'forever',undefined]){
    const f=await fixture(t,{saved,missing:saved===undefined});
    f.db.exec("DELETE FROM meta WHERE key='retentionForeverV1'");
    const before=f.read().revision;
    await f.restart();
    assert.equal(f.read().revision,before+1);
    assert.equal((await f.request('/api/storage')).retention,'forever');
    const plan=await f.request('/api/storage/retention',{retention:30,preview:true});
    await f.request('/api/storage/retention',{retention:30,confirmationToken:plan.confirmationToken});
    await f.restart();
    assert.equal(f.read().settings.mediaRetentionDays,30);
    const backup=await f.request('/api/backup');
    assert.ok(backup.appVersion);assert.equal(backup.dataVersion,1);
    await f.request('/api/restore',{backup,confirm:true});
    assert.equal(f.read().settings.mediaRetentionDays,30);
    delete backup.appVersion;delete backup.dataVersion;
    await f.request('/api/restore',{backup,confirm:true});
    assert.equal(f.read().settings.mediaRetentionDays,'forever');
  }
});
