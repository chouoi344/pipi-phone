// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {release}=require('../lib/android-assets.cjs'),{bundle,writeRelease}=require('../scripts/build-assets.cjs');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex').slice(0,16);
function fixture(){return new Map(Object.entries({
 '/index.html':'<!doctype html><head><!-- pipi:bundle --><script>window.order=[];</script><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/styles/theme.css"></head><body><script defer src="/one.js"></script><script defer src="/two.js"></script></body>',
 '/base.css':'.a{color:red}\n',
 '/styles/theme.css':'html[data-skin=classic] .a{color:blue}html[data-skin=waterdrop] .a{color:tan}.icon{width:calc(100% - 2px);content:"/* keep */ a; b";background:url(../icons/a.svg?v=1#x)}',
 '/one.js':'const local=1;window.order.push(local);',
 '/two.js':'const local=2;window.order.push(local);'
 }).map(([name,value])=>[name,Buffer.from(value)]));}

test('production emits one stylesheet with both skins, all picker previews and upstream license notices',async()=>{
 const built=await release(undefined,{dev:false});assert.equal(built.bundled,true);
 const packed=built.files.get('/dist/app.css').bytes.toString();
 assert.deepEqual([...built.packaged.keys()].filter(name=>name.endsWith('.css')),['/dist/app.css']);
 for(const skin of ['classic','waterdrop'])assert.match(packed,new RegExp('html\\[data-skin=(?:"'+skin+'"|'+skin+')\\]'));
 assert.match(packed,/\.skin-sample\[data-preview-skin=(?:"waterdrop"|waterdrop)\]/);
 assert.match(packed,/WeUI v[\d.]+/);assert.match(packed,/Copyright \d+ Tencent/);assert.match(packed,/Licensed under the MIT license/);
 assert.ok(built.packaged.has('/vendor/WeUI-LICENSE.txt'));
 assert.doesNotMatch(packed,/body\.wechat-classic\b/);
});

test('production keeps cache ahead of the classic bundle and uses exact hashes for its tiny skin bootstrap',async()=>{
 const built=await release(undefined,{dev:false}),app=built.files.get('/dist/app.bundle.js').bytes.toString(),html=built.files.get('/index.html').bytes.toString();
 new vm.Script(app);assert.doesNotMatch(app,/\bimport\s*\(/);
 const inline=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(m=>! /\bsrc=/.test(m[1])&&m[2]).map(m=>m[2]);
 assert.equal(inline.length,1);assert.ok(Buffer.byteLength(inline[0])<1024);new vm.Script(inline[0]);
 assert.ok(html.indexOf('/local-cache.js?')<html.indexOf('/dist/app.bundle.js?'));
 assert.match(html,/<link\b[^>]*rel="stylesheet"[^>]*href="\/dist\/app\.css\?v=[a-f\d]{16}"/);
 assert.doesNotMatch(html,/document\.write\s*\(|PipiSkinAssets|type="module"|webview83|data-pipi-preload/);
 assert.deepEqual(built.scriptHashes,inline.map(code=>"'sha256-"+createHash('sha256').update(code).digest('base64')+"'"));
 assert.doesNotMatch(html,/<script\b[^>]*src="\/(?:app|skins|browser-compat)\.js/);
});

test('esbuild keeps source ordering and local isolation, quoted CSS data, calc spacing and relative URLs',()=>{
 const built=bundle(fixture()),context={window:{}};
 for(const [,attributes,code]of built.files.get('/index.html').toString().matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g))if(!/\bsrc=/.test(attributes)&&code)vm.runInNewContext(code,context);
 vm.runInNewContext(built.files.get('/dist/app.bundle.js').toString(),context);assert.deepEqual(Array.from(context.window.order),[1,2]);
 const css=built.files.get('/dist/app.css').toString();assert.match(css,/calc\(100% - 2px\)/);
 assert.match(css,/\/\* keep \*\/ a; b/);assert.match(css,/url\(["']?\/icons\/a\.svg\?v=1#x/);
});

test('asset builds are deterministic across checkout newlines and identify same-length changes',()=>{
 const files=fixture(),original=bundle(files),crlf=bundle(new Map([...files].map(([name,value])=>[name,Buffer.from(value.toString().replace(/\n/g,'\r\n'))])));
 for(const [name,bytes]of original.files)if(name.startsWith('/dist/')||name==='/index.html')assert.deepEqual(crlf.files.get(name),bytes,name);
 files.set('/base.css',Buffer.from('.a{color:tan}\n'));const updated=bundle(files);
 assert.notEqual(digest(original.files.get('/dist/app.css')),digest(updated.files.get('/dist/app.css')));
 assert.notDeepEqual(original.files.get('/index.html'),updated.files.get('/index.html'));
 assert.deepEqual(original.files.get('/dist/app.bundle.js'),updated.files.get('/dist/app.bundle.js'));
});

test('CLI production output matches manifest bytes and PIPI_DEV_UNBUNDLED explicitly emits source entry',async t=>{
 const fixture=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-built-assets-'));t.after(()=>fs.rm(fixture,{recursive:true,force:true}));
 const production=path.join(fixture,'production'),debug=path.join(fixture,'debug'),built=await writeRelease(production);
 const manifest=JSON.parse(await fs.readFile(path.join(production,'bundle.json'),'utf8'));
 assert.deepEqual(manifest,built.android);assert.equal(manifest.assets['/app.js'],undefined);
 for(const [name,item]of built.packaged){const bytes=await fs.readFile(path.join(production,name.slice(1)));assert.deepEqual(bytes,item.bytes,name);assert.equal(digest(bytes),manifest.assets[name],name);}
 execFileSync(process.execPath,[path.resolve(__dirname,'../scripts/build-assets.cjs'),'--out',debug],{env:{...process.env,PIPI_DEV_UNBUNDLED:'1'}});
 const page=await fs.readFile(path.join(debug,'index.html'),'utf8');assert.match(page,/<script defer src="\/app\.js\?v=[a-f\d]{16}">/);assert.doesNotMatch(page,/\/dist\//);
 assert.ok((await fs.stat(path.join(debug,'app.js'))).size>100000);
 await writeRelease(debug,{dev:false});await assert.rejects(fs.stat(path.join(debug,'app.js')),{code:'ENOENT'});
 assert.match(await fs.readFile(path.join(debug,'index.html'),'utf8'),/\/dist\/app\.bundle\.js/);
});
