'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Log=require('../lib/log.cjs'),{createApp}=require('../server.cjs');
test('structured log output and diagnostic history remove credentials in names, text and errors',t=>{
  const log=Log.forModule('redaction'),lines=[];
  t.mock.method(console,'warn',line=>lines.push(line));
  const secret=crypto.randomUUID(),names=['password','apiKey','token','Cookie','Authorization','setupToken','X-CSRF-Token','密码','密钥','令牌'];
  for(const name of names)log.warn('diagnostic',{nested:{[name]:secret},note:name+': '+secret,error:new Error(name+'='+secret)});
  for(const line of lines){
    assert.ok(!line.includes(secret));assert.equal(line.split('\n').length,1);
    const entry=JSON.parse(line);assert.equal(entry.level,'warn');assert.equal(entry.module,'redaction');assert.ok(Date.parse(entry.time));
    assert.equal(entry.fields.note,'[已脱敏]');assert.equal(entry.fields.error.message,'[已脱敏]');
  }
  assert.ok(!JSON.stringify(Log.recent()).includes(secret));
});
test('only the last 200 warnings and errors are retained with bounded record size',t=>{
  const log=Log.forModule('ring');for(const level of ['info','warn','error'])t.mock.method(console,level,()=>{});
  for(let i=0;i<205;i++){log.info('unretained');log[i%2?'error':'warn']('item '+i,{large:Array(10).fill('字'.repeat(10000))});}
  const entries=Log.recent();assert.equal(entries.length,200);assert.equal(entries[0].message,'item 5');assert.equal(entries[199].message,'item 204');
  for(const entry of entries)assert.ok(Buffer.byteLength(JSON.stringify(entry))<=8192);
  entries[0].message='changed';assert.equal(Log.recent()[0].message,'item 5');
});
test('independent HTTP requests get distinct IDs and errors retain the matching response ID',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-log-')),app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false});
  t.after(async()=>{await app.close();fs.rmSync(dir,{recursive:true,force:true});});
  await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;
  const a=await fetch(origin+'/api/status'),b=await fetch(origin+'/api/state');await a.text();await b.text();
  const id=a.headers.get('x-request-id');assert.match(id,/^[a-f0-9-]{36}$/);assert.notEqual(b.headers.get('x-request-id'),id);
  t.mock.method(console,'error',()=>{});
  t.mock.method(app.db,'prepare',()=>{throw new Error('isolated diagnostic test');},{times:1});
  const failure=await fetch(origin+'/api/status');await failure.text();assert.equal(failure.status,500);
  assert.equal(Log.recent().at(-1).requestId,failure.headers.get('x-request-id'));
  t.mock.method(console,'warn',()=>{});const log=Log.forModule('correlation');
  await Promise.all([id,b.headers.get('x-request-id')].map(value=>Log.withRequest(value,async()=>{await new Promise(resolve=>setImmediate(resolve));log.warn('request '+value);})));
  for(const entry of Log.recent().slice(-2))assert.equal(entry.message,'request '+entry.requestId);
});

test('structured logs hide synthetic cloud tokens and credential fields',t=>{
  const log=Log.forModule('redaction'),lines=[];
  t.mock.method(console,'warn',line=>lines.push(JSON.parse(line)));
  const tokens=['AKIA'+'Z'.repeat(16),'AIza'+'Z'.repeat(35),'ghp_'+'Z'.repeat(36),
    'github_pat_'+'Z'.repeat(30),'hf_'+'Z'.repeat(30),'glpat-'+'Z'.repeat(20),'xoxb-'+'Z'.repeat(20),'sk_live_'+'Z'.repeat(20)];
  for(const token of tokens)log.warn('upstream returned '+token);
  assert.deepEqual(lines.map(line=>line.message),tokens.map(()=>'[已脱敏]'));
  for(const field of ['credential','private_key','access_key_id','signature']){
    log.warn('details',{[field]:'synthetic value',note:field+': synthetic value'});
    assert.deepEqual(lines.at(-1).fields,{[field]:'[已脱敏]',note:'[已脱敏]'});
  }
});
