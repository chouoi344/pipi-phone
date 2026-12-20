// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {check,checkInputs}=require('../scripts/check-runtime-rights.cjs');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
function source(){
  return [JSON.parse(read('package.json')),JSON.parse(read('package-lock.json')),read('android/app/build.gradle'),
    read('android/app/fcm.gradle'),JSON.parse(read('android/app/src/fcm/notices/components.json'))];
}
test('approved server and Android inputs keep their reviewed notice texts and counts',()=>{
  assert.deepEqual(check(),{productionCandidates:50,optionalPushComponents:62,caddyModules:147,librarySourceEntries:34});
});
test('new production packages and changed platform licenses require rechecking',()=>{
  const inputs=source(),[pkg,lock]=inputs;
  pkg.dependencies.unreviewed='1';
  assert.throws(()=>checkInputs(...inputs),/生产依赖/);
  delete pkg.dependencies.unreviewed;
  lock.packages['node_modules/@img/sharp-libvips-linux-arm64'].license='UNLICENSED';
  assert.throws(()=>checkInputs(...inputs),/锁定项/);
});
test('runtime notices must not silently pass with new Android artifacts or a stale push inventory',()=>{
  const inputs=source();
  inputs[4]['test:vendor:1']='Apache-2.0';
  assert.throws(()=>checkInputs(...inputs),/可选推送/);
  inputs[2]+="\nimplementation('test:vendor:1')";
  assert.throws(()=>checkInputs(...inputs),/普通安卓/);
});
test('notice references resolve to full text, and the source index includes binary credits',()=>{
  for(const filename of ['caddy-2.11.9-MODULE-NOTICES.txt','sharp-libvips-1.3.4-SOURCES-AND-LICENSES.txt']){
    const raw=read('legal/server/'+filename);
    const refs=[...raw.matchAll(/^  (N\d+) /gm)].map(m=>m[1]);
    const texts=[...raw.matchAll(/^==== (N\d+) ====$/gm)].map(m=>m[1]);
    assert.ok(texts.length>40);
    assert.equal(texts.length,new Set(texts).size);
    assert.deepEqual(new Set(refs),new Set(texts));
    if(filename.startsWith('sharp-')){
      assert.ok(raw.includes('the work of the Independent JPEG Group.'));
      assert.ok(raw.includes('the work of the FreeType Project.'));
      assert.equal(raw.match(/^Source\t[^\t]+\tpatch\t/gm).length,5);
    }
  }
});
