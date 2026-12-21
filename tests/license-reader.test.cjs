// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {check,entries,generate,file}=require('../scripts/build-license-notices.cjs');
const {inputs,compare}=require('../scripts/check-source-match.cjs');
const {createApp}=require('../server.cjs');
const base=path.join(__dirname,'..');
test('the public notice list matches the actual license files',()=>{
  check();
  const {notices}=JSON.parse(generate());
  assert.equal(new Set(notices.map(x=>x.name)).size,entries.length);
  assert.equal(notices.length,entries.length);
  assert.equal(notices.length,39,'随包许可应完整包含 39 组声明');
  for(const [i,[title,...sources]] of entries.entries()){
    assert.equal(notices[i].name,title);
    for(const src of sources)assert.ok(notices[i].text.includes(fs.readFileSync(path.join(base,src),'utf8').replace(/\r\n/g,'\n')),src);
  }
  for(const file of ['LICENSE','THIRD_PARTY_NOTICES.md','legal/common/Feather-MIT.txt','legal/server/Go-LICENSE','legal/android/javet-5.0.11/LICENSE.node','public/icons/EMOJI-NOTO-APACHE-2.0.txt','public/icons/EMOJI-FLUENT-MIT.txt']){
    assert.ok(entries.some(([, ...paths])=>paths.includes(file)),file);
  }
});
test('server and embedded phone deliver identical public notices without exposing other json',async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-notice-test-'));
  const app=createApp({dataDir:tmp,host:'127.0.0.1',port:0,mediaTimers:false});
  t.after(async()=>{await app.close();fs.rmSync(tmp,{recursive:true,force:true})});
  const {port}=await app.listen();
  const url='http://127.0.0.1:'+port;
  const res=await fetch(url+'/license-notices.json');
  assert.equal(res.status,200);
  assert.match(res.headers.get('content-type'),/application\/json/);
  assert.equal(await res.text(),generate());
  const build=await require('../lib/android-assets.cjs').compile();
  assert.equal(build.packaged.get('/license-notices.json').bytes.toString(),generate());
  for(const name of ['/vendor/native-icons/WeUI-package.json','/vendor/native-icons/assets-manifest.json','/package.json','/legal/common/AGPL-3.0.txt']){
    assert.equal((await fetch(url+name)).status,404,name);
  }
});
test('compare distribution inputs without collecting a user database, credentials or generated assets',()=>{
  const a=inputs();
  for(const name of [file,'public/styles.css','lib/engine/photo-core.cjs','android/app/build.gradle','server.cjs','src/web/app/settings-pages.js','LICENSE'])assert.match(a[name],/^[0-9a-f]{64}$/);
  assert.ok(!Object.keys(a).some(n=>/\.sqlite|\.keystore|\.jks|waterdrop-issuer|google-services\.json|\/assets\/phone\//.test(n)));
  compare(a,{...a});
  assert.throws(()=>compare(a,{...a,[file]:'invalid'}),/license-notices/);
  const changed={...a};delete changed.LICENSE;
  assert.throws(()=>compare(a,changed),/LICENSE/);
  assert.throws(()=>compare(a,{...a,'public/unverified.png':'new'}),/unverified/);
});
