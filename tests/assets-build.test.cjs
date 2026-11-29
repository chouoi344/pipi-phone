// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {release}=require('../lib/android-assets.cjs'),{css,skinRule,bundle,writeRelease}=require('../scripts/build-assets.cjs');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex').slice(0,16);

test('CSS packing preserves descendant pseudos, calc spacing, quoted data and relative asset identity',()=>{
  const packed=css('.root :is(.a, .b) { width: calc(100% - 2px); content: "/* keep */ a; b"; background:url(../icons/a.svg?v=1#x) }','/styles/part.css');
  assert.match(packed,/\.root :is\(/);assert.match(packed,/calc\(100% - 2px\)/);
  assert.match(packed,/"\/\* keep \*\/ a; b"/);assert.match(packed,/url\(\/icons\/a\.svg\?v=1#x\)/);
});

test('each skin keeps shared selector branches in place and omits inactive positive and negative guards',()=>{
  const rule={selector:'html[data-skin="classic"] .a, .shared, html[data-skin=waterdrop] .b',body:'color:red'};
  assert.equal(skinRule(rule,'classic'),'html[data-skin="classic"] .a,.shared{color:red}');
  assert.equal(skinRule(rule,'waterdrop'),'.shared,html[data-skin=waterdrop] .b{color:red}');
  assert.equal(skinRule({selector:'@media (min-width:1px)',body:'html:not([data-skin="waterdrop"]) .a{color:red}.shared{color:blue}'},'waterdrop'),'@media (min-width:1px){.shared{color:blue}}');
});

test('production core and each selected skin contain no inactive skin rules, including old WebView fallbacks',async()=>{
  const built=await release(undefined,{dev:false});
  assert.equal(built.bundled,true);
  const core=built.files.get('/dist/core.css').bytes.toString();assert.doesNotMatch(core,/\[data-skin[=\s]/);
  assert.match(core,/WeUI v[\d.]+/);assert.match(core,/Copyright \d+ Tencent/);assert.match(core,/Licensed under the MIT license/);
  assert.ok(built.packaged.has('/vendor/WeUI-LICENSE.txt'),'upstream license is distributed with the bundle');
  for(const [skin,other,legacy]of [['classic','waterdrop','webview83'],['waterdrop','classic','webview83-waterdrop']]){
    for(const name of ['/dist/skin-'+skin+'.css','/dist/'+legacy+'.css']){
      const packed=built.files.get(name).bytes.toString();
      const positives=packed.replace(/:not\(\[data-skin=["']?waterdrop["']?\]\)/g,'');
      assert.doesNotMatch(positives,new RegExp('\\[data-skin\\s*=\\s*["\']?'+other+'["\']?\\]'));
      if(skin==='waterdrop')assert.doesNotMatch(packed,/:not\(\[data-skin=["']?waterdrop/);
      assert.match(packed,/\.skin-sample\[data-preview-skin="waterdrop"\]/,'both picker previews remain available');
    }
  }
  const classic=built.files.get('/dist/skin-classic.css').bytes.toString(),waterdrop=built.files.get('/dist/skin-waterdrop.css').bytes.toString();
  for(const packed of [classic,waterdrop]){
    assert.ok(packed.indexOf('/* /classic-chat.css */')<packed.indexOf('/* /skins.css */'));
    assert.ok(packed.indexOf('/* /skins.css */')<packed.indexOf('/* /ui-polish.css */'));
  }
  assert.match(waterdrop,/body\.wechat-classic/,'Waterdrop retains the original common scaffold');
});

test('production scripts retain source dependency order and isolated syntax, including cache before state sync',async()=>{
  const built=await release(undefined,{dev:false}),app=built.files.get('/dist/app.bundle.js').bytes.toString();
  new vm.Script(app);
  let previous=-1;
  for(const source of built.bundled?require('../scripts/build-assets.cjs').sourceManifest(await fs.readFile(path.join(__dirname,'../public/index.html'),'utf8')).scripts.filter(item=>item.defer):[]){
    const at=app.indexOf('/* '+source.file+' */');assert.ok(at>previous,source.file);previous=at;
  }
  assert.ok(app.indexOf('/* /device-cache.js */')<app.indexOf('/* /state-sync.js */'));
  const html=built.files.get('/index.html').bytes.toString(),inline=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m=>m[1]).filter(Boolean);
  assert.equal(inline.length,2);for(const code of inline)new vm.Script(code);
  assert.ok(html.indexOf('data-pipi-preload')<html.indexOf('rel="prefetch"'));
  const bootstrapAt=html.indexOf('<script data-pipi-bootstrap>');
  assert.ok(html.indexOf('data-pipi-preload')<bootstrapAt);
  const coreAt=html.indexOf('<link rel="stylesheet" href="/dist/core.css?');assert.ok(coreAt>html.indexOf('data-pipi-preload')&&coreAt<bootstrapAt,'core is a real static stylesheet after the early selected-skin preload and before skin activation');
  assert.deepEqual(built.scriptHashes,inline.map(code=>"'sha256-"+createHash('sha256').update(code).digest('base64')+"'"));
  assert.doesNotMatch(html,/<script\b[^>]*src="\/(?:app|skins|browser-compat)\.js/);
});

test('asset builds are deterministic across checkout newlines and identify same-length changes',()=>{
  const html='<!doctype html><head><!-- pipi:bundle --><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/theme.css"><script src="/head.js"></script></head><body><script defer src="/one.js"></script><script defer src="/two.js"></script></body>';
  const files=new Map(Object.entries({'/index.html':html,'/base.css':'.a { color:red }\n','/theme.css':'html[data-skin=classic] .a{color:blue}html[data-skin=waterdrop] .a{color:tan}', '/webview83.css':'@supports not selector(:is(*)){.a{color:red}}','/head.js':'window.order=[];','/one.js':'const local=1;window.order.push(local);','/two.js':'const local=2;window.order.push(local);'}).map(([name,value])=>[name,Buffer.from(value)]));
  const original=bundle(files),crlf=bundle(new Map([...files].map(([name,value])=>[name,Buffer.from(value.toString().replace(/\n/g,'\r\n'))])));
  for(const [name,bytes]of original.files)if(name.startsWith('/dist/')||name==='/index.html')assert.deepEqual(crlf.files.get(name),bytes,name);
  const context={window:{order:[]}};vm.runInNewContext(original.files.get('/dist/app.bundle.js').toString(),context);assert.deepEqual(context.window.order,[1,2]);
  files.set('/base.css',Buffer.from('.a { color:tan }\n'));
  const updated=bundle(files);assert.notEqual(digest(original.files.get('/dist/core.css')),digest(updated.files.get('/dist/core.css')));
  assert.notDeepEqual(original.files.get('/index.html'),updated.files.get('/index.html'));
});

test('CLI production output matches manifest bytes and PIPI_DEV_UNBUNDLED explicitly emits source entry',async t=>{
  const fixture=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-built-assets-'));t.after(()=>fs.rm(fixture,{recursive:true,force:true}));
  const production=path.join(fixture,'production'),debug=path.join(fixture,'debug'),built=await writeRelease(production);
  const manifest=JSON.parse(await fs.readFile(path.join(production,'bundle.json'),'utf8'));
  assert.deepEqual(manifest,built.android);assert.equal(manifest.assets['/app.js'],undefined);
  for(const [name,item]of built.packaged){const bytes=await fs.readFile(path.join(production,name.slice(1)));assert.deepEqual(bytes,item.bytes,name);assert.equal(digest(bytes),manifest.assets[name],name);}
  execFileSync(process.execPath,[path.resolve(__dirname,'../scripts/build-assets.cjs'),'--out',debug],{env:{...process.env,PIPI_DEV_UNBUNDLED:'1'}});
  const page=await fs.readFile(path.join(debug,'index.html'),'utf8');assert.match(page,/<script defer src="\/app\.js\?v=[a-f\d]{16}">/);assert.doesNotMatch(page,/data-pipi-bootstrap|\/dist\//);
  assert.ok((await fs.stat(path.join(debug,'app.js'))).size>100000);
  await writeRelease(debug,{dev:false});
  await assert.rejects(fs.stat(path.join(debug,'app.js')),{code:'ENOENT'},'switching back retires only previously generated source artifacts');
  assert.match(await fs.readFile(path.join(debug,'index.html'),'utf8'),/\/dist\/app\.bundle\.js/);
});
