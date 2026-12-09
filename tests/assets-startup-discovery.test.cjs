// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),{createHash}=require('node:crypto');
const {compile}=require('../lib/android-assets.cjs'),{bundle}=require('../scripts/build-assets.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),pathname=url=>new URL(url,'http://local.test').pathname;
let compiled;const production=()=>compiled||(compiled=compile(undefined,{dev:false}));
function head(html,{skin='classic',storageError=false,userAgent='Chrome/158.0'}={}){
 const links=[],requests=[],root={dataset:{skin:"classic"},style:{}},theme={content:'#ededed'};
 const document={documentElement:root,querySelector:selector=>selector==='meta[name="theme-color"]'?theme:null,write(){throw Error('Blocking document.write is forbidden');},createElement(){throw Error('Stylesheets must be statically discoverable');}};
 const context={document,localStorage:{getItem(){if(storageError)throw Object.assign(Error('blocked'),{name:'SecurityError'});return skin;}},navigator:{userAgent}};
 // Run the parser-discovered head in order, excluding the separately tested cache script.
 const markup=html.slice(0,html.indexOf('</head>'));
 for(const match of markup.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>|<link\b([^>]+)>/g)){
  if(match[3]){const attrs=Object.fromEntries([...match[3].matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));if(attrs.rel==='stylesheet'){links.push(attrs);requests.push(attrs.href);}}
  else if(!/\bsrc\s*=/.test(match[1])&&match[2])vm.runInNewContext(match[2],context);
 }
 return {context,links,requests,get active(){return links.map(link=>pathname(link.href));}};
}
const nativeSamples=[
 ['Android 11 / WebView 83','Mozilla/5.0 (Linux; Android 11; wv) Chrome/83.0.4103.120 PipiPhoneAndroid/1.0'],
 ['Android 15 / WebView 124','Mozilla/5.0 (Linux; Android 15; wv) Chrome/124.0.6367.219 PipiPhoneAndroid/1.0'],
 ['ordinary Android Chrome','Mozilla/5.0 (Linux; Android 15) Chrome/124.0.6367.219'],
 ['desktop Chrome','Chrome/158.0']
];
for(const [name,userAgent]of nativeSamples)for(const skin of ['classic','waterdrop'])test(name+', '+skin+': one static CSS is discovered without script-created stylesheets',async()=>{
 const built=await production(),html=built.files.get('/index.html').bytes.toString(),withoutScripts=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');
 const staticSheets=[...withoutScripts.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)];assert.equal(staticSheets.length,1);assert.equal(pathname(staticSheets[0][1]),'/dist/app.css');
 const f=head(html,{skin,userAgent});assert.deepEqual(f.active,['/dist/app.css']);assert.equal(f.context.document.documentElement.dataset.skin,skin);
 assert.equal(f.context.document.documentElement.style.backgroundColor,skin==='waterdrop'?'#eef0f6':'#ededed');
 assert.equal(f.context.document.querySelector('meta[name="theme-color"]').content,skin==='waterdrop'?'#e1e6f4':'#ededed');
 const parsed=new URL(f.requests[0],'http://local.test');assert.equal(parsed.searchParams.get('v'),hash(built.files.get(parsed.pathname).bytes).slice(0,16));
 assert.ok(html.indexOf('data-pipi-skin')<html.indexOf(staticSheets[0][0]),'the stored skin is applied before the CSS can paint');
 assert.doesNotMatch(html,/document\.write\s*\(|PipiSkinAssets|webview83/);
});

test('blocked appearance storage chooses classic without blocking the static stylesheet',async()=>{
 const f=head((await production()).files.get('/index.html').bytes.toString(),{skin:'waterdrop',storageError:true});assert.equal(f.context.document.documentElement.dataset.skin,'classic');assert.deepEqual(f.active,['/dist/app.css']);
});

test('web and native consume the same compiled entry and verified Android manifest',async()=>{
 const built=await production(),entry=built.files.get('/index.html');assert.equal(built.packaged.get('/index.html'),entry);assert.equal(built.android.assets['/index.html'],hash(entry.bytes).slice(0,16));
 for(const [name,item]of built.packaged)assert.equal(built.android.assets[name],item.version,name);
 assert.ok(built.packaged.has('/local-cache.js'));assert.ok(built.packaged.has('/dist/app.bundle.js'));
});

test('changed shared or skin CSS updates its one static URL without changing unrelated scripts or CSP hashes',()=>{
 const values={'/index.html':'<head><!-- pipi:bundle --><script>window.fixtureBoot=1;</script><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/theme.css"></head><body><script defer src="/run.js"></script></body>','/base.css':'.a{color:red}','/theme.css':'html[data-skin=classic] .a{color:tan}html[data-skin=waterdrop] .a{color:blue}','/run.js':'window.fixture=1;'},input=new Map(Object.entries(values).map(([name,value])=>[name,Buffer.from(value)]));
 for(const file of ['/base.css','/theme.css']){
  const before=bundle(input);input.set(file,Buffer.from(input.get(file).toString().replace('color:tan','color:red').replace('color:red','color:teal')));const after=bundle(input);
  assert.notEqual(hash(before.files.get('/dist/app.css')),hash(after.files.get('/dist/app.css')));assert.deepEqual(before.scriptHashes,after.scriptHashes);assert.deepEqual(before.files.get('/dist/app.bundle.js'),after.files.get('/dist/app.bundle.js'));
  assert.match(after.files.get('/index.html').toString(),new RegExp('/dist/app\\.css\\?v='+hash(after.files.get('/dist/app.css')).slice(0,16)));
 }
});

test('actual served inline bodies match CSP after final URL rewriting, with unchanged policy permissions',async t=>{
 const {createApp}=require('../server.cjs'),dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-discovery-csp-')),app=createApp({host:'127.0.0.1',port:0,dataDir,mediaTimers:false,providerUrlAllowlist:[]});t.after(async()=>{await app.close();await fs.rm(dataDir,{recursive:true,force:true});});await app.listen();
 const response=await fetch('http://127.0.0.1:'+app.server.address().port+'/'),html=await response.text(),policy=response.headers.get('content-security-policy');
 const scripts=[...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(m=>! /\bsrc=/.test(m[1])&&m[2]).map(match=>match[2]),scriptPolicy=/script-src ([^;]+)/.exec(policy)[1];
 assert.equal(scripts.length,1);assert.equal(scriptPolicy,"'self' "+scripts.map(code=>"'sha256-"+hashBody(code)+"'").join(' '));assert.doesNotMatch(scriptPolicy,/unsafe-eval|unsafe-inline/);
 for(const skin of ['classic','waterdrop'])assert.deepEqual(head(html,{skin}).active,['/dist/app.css']);
});
function hashBody(code){return createHash('sha256').update(code).digest('base64');}
