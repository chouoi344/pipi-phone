// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const builder=require('../scripts/build-assets.cjs'),assets=require('../lib/android-assets.cjs'),{createApp}=require('../server.cjs');
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-prebuilt-')),apps=[];t.after(async()=>{for(const app of apps)await app.close();await fs.rm(root,{recursive:true,force:true});});
  const publicDir=path.join(root,'public'),buildDir=path.join(root,'build');await fs.mkdir(publicDir);
  for(const [name,value]of Object.entries({'index.html':'<!doctype html><head><!-- pipi:bundle --><script>window.fixtureBoot=1;</script><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/theme.css"></head><body><script defer src="/one.js"></script></body>',
    'base.css':'.a{color:red}', 'theme.css':'html[data-skin=classic] .a{color:blue}html[data-skin=waterdrop] .a{color:tan}',
    'webview83.css':'@supports not selector(:is(*)){.a{color:red}}','one.js':'window.fixture=1;'}))await fs.writeFile(path.join(publicDir,name),value);
  return {root,publicDir,buildDir,apps};
}

test('matching prebuilt bytes and source fallback never invoke the CSS compiler in the server process',async t=>{
  const f=await fixture(t),expected=await builder.writePrebuilt(f.buildDir,{source:f.publicDir});
  t.mock.method(builder,'bundle',()=>{throw Error('CSS compiler must not run in the server process');});
  const ready=await assets.release(f.publicDir,{buildDir:f.buildDir});assert.equal(ready.buildSource,'prebuilt');assert.deepEqual(ready.android,expected.android);
  const isolated=await assets.release(f.publicDir,{buildDir:path.join(f.root,'missing')});assert.equal(isolated.buildSource,'worker');assert.deepEqual(isolated.android,expected.android);
  const debug=await assets.release(f.publicDir,{dev:true,buildDir:f.buildDir});assert.equal(debug.buildSource,'source');assert.match(debug.files.get('/index.html').bytes.toString(),/src="\/one\.js\?v=/);
  await fs.writeFile(path.join(f.buildDir,'dist/app.css'),'corrupt generated output');
  const recovered=await assets.release(f.publicDir,{buildDir:f.buildDir});assert.equal(recovered.buildSource,'worker');assert.deepEqual(recovered.android,expected.android);
  assert.equal(builder.bundle.mock.calls.length,0);
});

test('real HTTP startup consumes prebuilt files, retains old URLs, and rebuilt source updates hashes and CSP',async t=>{
  const f=await fixture(t);await builder.writePrebuilt(f.buildDir,{source:f.publicDir});
  t.mock.method(builder,'bundle',()=>{throw Error('runtime compilation leaked into main process');});
  async function start(id){const app=createApp({dataDir:path.join(f.root,'data-'+id),publicDir:f.publicDir,assetBuildDir:f.buildDir,host:'127.0.0.1',port:0,mediaTimers:false});f.apps.push(app);await app.listen();return 'http://127.0.0.1:'+app.server.address().port;}
  const before=await start('before'),response=await fetch(before+'/'),original=await response.text();
  assert.match(original,/src="\/dist\/app\.bundle\.js\?v=[a-f\d]{16}"/);assert.match(response.headers.get('content-security-policy'),/'sha256-[^']+'/);
  assert.equal(await fetch(before+'/one.js').then(r=>r.text()),'window.fixture=1;');
  await fs.writeFile(path.join(f.publicDir,'one.js'),'window.fixture=2;');
  const after=await start('after'),updated=await fetch(after+'/').then(r=>r.text());
  assert.notEqual(updated,original);assert.equal(await fetch(after+'/one.js').then(r=>r.text()),'window.fixture=2;');
  assert.equal(await fetch(before+'/one.js').then(r=>r.text()),'window.fixture=1;','a running release keeps its immutable snapshot');
  const script=/src="(\/dist\/app\.bundle\.js\?v=[a-f\d]{16})"/.exec(updated)[1],bundle=await fetch(after+script);
  assert.equal(bundle.headers.get('cache-control'),'public, max-age=31536000, immutable');assert.match(await bundle.text(),/window\.fixture=2/);
  assert.equal(builder.bundle.mock.calls.length,0);
});

test('an isolated JavaScript compiler failure rejects startup without accepting requests',async t=>{
  const f=await fixture(t);await fs.writeFile(path.join(f.publicDir,'one.js'),'function {');
  const app=createApp({dataDir:path.join(f.root,'data'),publicDir:f.publicDir,assetBuildDir:f.buildDir,host:'127.0.0.1',port:0,mediaTimers:false});f.apps.push(app);
  await assert.rejects(app.listen(),/Transform failed|Unexpected/);assert.equal(app.server.listening,false);
});
