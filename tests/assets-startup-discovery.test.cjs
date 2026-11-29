// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),{createHash,webcrypto}=require('node:crypto');
const {compile}=require('../lib/android-assets.cjs'),{bundle}=require('../scripts/build-assets.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),pathname=url=>new URL(url,'http://local.test').pathname;
let compiled;const production=()=>compiled||(compiled=compile(undefined,{dev:false}));
function head(html,{skin='classic',legacy=false,storageError=false,userAgent=legacy?'Chrome/83.0.4103.120':'Chrome/158.0'}={}){
  const elements=new Map(),links=[],requests=[],pending=[];let writes=0;
  class Link{
    constructor(){this.dataset={};this.media='';}
    set href(value){this.address=value;if(value)requests.push(value);}
    get href(){return this.address||'';}
    remove(){const at=links.indexOf(this);if(at>=0)links.splice(at,1);}
  }
  const parent={appendChild(node){links.push(node);node.parentNode=parent;},insertBefore(node,before){links.splice(links.indexOf(before),0,node);node.parentNode=parent;pending.push(()=>node.onload());}};
  function parseLinks(markup){
    for(const match of markup.matchAll(/<link\b([^>]+)>/g)){
      const node=new Link();node.parentNode=parent;
      for(const attribute of match[1].matchAll(/([\w-]+)="([^"]*)"/g)){const [,key,value]=attribute;if(key==='data-href')node.dataset.href=value;else node[key]=value;}
      links.push(node);if(node.id)elements.set(node.id,node);
    }
  }
  const root={dataset:{},style:{setProperty(){}}},document={head:parent,documentElement:root,addEventListener(){},querySelectorAll:()=>[],createElement:()=>new Link(),getElementById:id=>elements.get(id),write(markup){writes++;parseLinks(markup);}};
  class Element{replaceChildren(){}}
  class HTMLElement extends Element{}
  const storage=new Map([['pipi.appearance.skin',skin]]),context={document,window:{addEventListener(){}},localStorage:{getItem:key=>{if(storageError)throw Object.assign(Error('blocked'),{name:'SecurityError'});return storage.get(key)||null;},setItem:(key,value)=>storage.set(key,value)},navigator:{userAgent,hardwareConcurrency:8,deviceMemory:8},CSS:{supports:()=>!legacy},Element,HTMLElement,crypto:webcrypto,EventTarget,Event,AbortController,console,performance:{now:()=>0,mark(){}},module:{exports:{}}};
  const early=/<script data-pipi-preload>([\s\S]*?)<\/script>/.exec(html)?.[1];assert.ok(early);vm.runInNewContext(early,context);delete context.module;
  const staticHead=html.slice(0,html.indexOf('<script data-pipi-bootstrap>')).replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');parseLinks(staticHead.match(/<link\b[^>]*\brel="stylesheet"[^>]*>/g).join(''));
  const code=/<script data-pipi-bootstrap>([\s\S]*?)<\/script>/.exec(html)?.[1];assert.ok(code);
  vm.runInNewContext(code,context);
  return {context,requests,links,writes,get active(){return links.filter(link=>link.rel==='stylesheet'&&link.href&&link.media!=='not all').map(link=>pathname(link.href));},async settle(){while(pending.length)pending.shift()();await Promise.resolve();}};
}
for(const skin of ['classic','waterdrop'])for(const legacy of [false,true])test(`${skin}, web ${legacy?'SDK83':'modern'}: static core survives without scripts and only the chosen skin is preloaded`,async()=>{
  const built=await production(),html=built.files.get('/index.html').bytes.toString(),at=html.indexOf('<script data-pipi-bootstrap>');
  const withoutScripts=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,''),core=/<link rel="stylesheet" href="([^"]+)">/.exec(withoutScripts);assert.ok(core);assert.equal(pathname(core[1]),'/dist/core.css');assert.ok(html.indexOf(core[0])<at);
  assert.ok(html.indexOf('data-pipi-preload')<html.indexOf(core[0]));assert.equal([...withoutScripts.matchAll(/<link\b[^>]*\brel="stylesheet"/g)].length,1);
  const f=head(html,{skin,legacy}),fallback=skin==='classic'?'/dist/webview83.css':'/dist/webview83-waterdrop.css',expected=['/dist/core.css','/dist/skin-'+skin+'.css',...(legacy?[fallback]:[])];
  assert.equal(f.writes,1);assert.deepEqual(f.active,expected);assert.deepEqual(f.requests.map(pathname),[expected[1],...expected]);assert.equal(f.context.document.documentElement.dataset.skin,skin);
  const hints=f.links.filter(link=>link.rel==='preload');assert.equal(hints.length,1);assert.equal(hints[0].as,'style');assert.equal(hints[0].crossOrigin,undefined);
  assert.equal(hints[0].href,f.links.find(link=>link.id==='pipi-skin-style').href,'preload and stylesheet use exactly the same immutable URL and fetch destination');assert.equal(f.requests[1],core[1]);
  for(const url of f.requests){const parsed=new URL(url,'http://local.test'),bytes=built.files.get(parsed.pathname).bytes;assert.equal(parsed.searchParams.get('v'),hash(bytes).slice(0,16));}
  const other=skin==='classic'?'waterdrop':'classic';f.context.window.PipiSkins.configure({waterdropActivated:true});const switched=f.context.window.PipiSkins.select(other);await f.settle();await switched;
  assert.deepEqual(f.active,['/dist/core.css','/dist/skin-'+other+'.css',...(legacy?[other==='classic'?'/dist/webview83.css':'/dist/webview83-waterdrop.css']:[])]);
  const count=f.requests.length;await f.context.window.PipiSkins.select(skin);await f.context.window.PipiSkins.select(other);assert.equal(f.requests.length,count,'returning to an already-loaded skin reuses its existing links');
});

// Captured from the actual API30/API35 installed App traces. CSS capability and
// UA are independent: only the native layout-fallback path skips speculation.
const nativeSamples=[
  {name:'Android 11 / WebView 83',legacy:true,userAgent:'Mozilla/5.0 (Linux; Android 11; Android SDK built for x86_64 Build/RSR1.210722.013.A2; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/83.0.4103.120 Mobile Safari/537.36 PipiPhoneAndroid/1.0 PipiPhoneUpdater/3 PipiPhoneApp/0.1.21'},
  {name:'Android 15 / WebView 124',legacy:false,userAgent:'Mozilla/5.0 (Linux; Android 15; Android SDK built for x86_64 Build/AE3A.240806.019; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.219 Mobile Safari/537.36 PipiPhoneAndroid/1.0 PipiPhoneUpdater/3 PipiPhoneApp/0.1.21'}
];
for(const sample of nativeSamples)for(const marker of ['captured-app','app','webview'])for(const skin of ['classic','waterdrop'])test(`${sample.name}, ${marker}, ${skin}: ${sample.legacy?'native fallback skips':'modern native keeps'} preload while actual styles still load`,async()=>{
  const built=await production(),html=built.files.get('/index.html').bytes.toString(),userAgent=marker==='captured-app'?sample.userAgent:marker==='app'?sample.userAgent.replace('; wv)',')'):sample.userAgent.replace(/ PipiPhoneAndroid\/.*/,''),f=head(html,{skin,legacy:sample.legacy,userAgent});
  const fallback=skin==='classic'?'/dist/webview83.css':'/dist/webview83-waterdrop.css',expected=['/dist/core.css','/dist/skin-'+skin+'.css',...(sample.legacy?[fallback]:[])];
  assert.equal(f.links.filter(link=>link.rel==='preload').length,sample.legacy?0:1);assert.deepEqual(f.requests.map(pathname),sample.legacy?expected:[expected[1],...expected]);assert.deepEqual(f.active,expected);assert.equal(f.context.document.documentElement.dataset.skin,skin);assert.equal(f.writes,1);
  if(!sample.legacy){const preload=f.links.find(link=>link.rel==='preload');assert.equal(preload.as,'style');assert.equal(preload.fetchPriority,'low');assert.equal(preload.href,f.links.find(link=>link.id==='pipi-skin-style').href);}
  assert.match(html,/<script defer src="\/dist\/app\.bundle\.js\?v=[a-f\d]{16}" fetchpriority="high">/);
  const other=skin==='classic'?'waterdrop':'classic';f.context.window.PipiSkins.configure({waterdropActivated:true});const switched=f.context.window.PipiSkins.select(other);await f.settle();await switched;
  assert.deepEqual(f.active,['/dist/core.css','/dist/skin-'+other+'.css',...(sample.legacy?[other==='classic'?'/dist/webview83.css':'/dist/webview83-waterdrop.css']:[])]);
});

test('ordinary Android Chrome keeps the web selected-skin preload',async()=>{
  const built=await production(),f=head(built.files.get('/index.html').bytes.toString(),{skin:'waterdrop',userAgent:'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.219 Mobile Safari/537.36'});
  assert.deepEqual(f.requests.map(pathname),['/dist/skin-waterdrop.css','/dist/core.css','/dist/skin-waterdrop.css']);assert.equal(f.links.find(link=>link.rel==='preload').fetchPriority,'low');
});
test('a pending cached skin load cannot repaint over a later explicit choice in the actual SDK83 stylesheet loader',async()=>{
 const built=await production(),f=head(built.files.get('/index.html').bytes.toString(),{skin:'waterdrop',legacy:true,userAgent:nativeSamples[0].userAgent}),skins=f.context.window.PipiSkins;
 const cached=skins.restoreCached({id:'classic',waterdropActivated:true});skins.configure({waterdropActivated:true});const selected=skins.select('waterdrop');await f.settle();await cached;await selected;
 assert.equal(f.context.document.documentElement.dataset.skin,'waterdrop');assert.equal(skins.checkpoint().id,'waterdrop');assert.deepEqual(f.active,['/dist/core.css','/dist/skin-waterdrop.css','/dist/webview83-waterdrop.css']);
});

test('web and native consume the same compiled entry and Android manifest',async()=>{
  const built=await production(),entry=built.files.get('/index.html');assert.equal(built.packaged.get('/index.html'),entry);assert.equal(built.android.assets['/index.html'],hash(entry.bytes).slice(0,16));
  for(const [name,item]of built.packaged)assert.equal(built.android.assets[name],item.version,name);
});
test('blocked appearance storage chooses classic for both preload and stylesheet',async()=>{const built=await production(),f=head(built.files.get('/index.html').bytes.toString(),{skin:'waterdrop',storageError:true});assert.deepEqual(f.requests.map(pathname),['/dist/skin-classic.css','/dist/core.css','/dist/skin-classic.css']);});
test('a changed core stylesheet updates the static URL without changing unrelated inline hashes',()=>{
  const values={'/index.html':'<head><!-- pipi:bundle --><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/theme.css"></head><body><script defer src="/run.js"></script></body>','/base.css':'.a{color:red}','/theme.css':'html[data-skin=classic] .a{color:tan}html[data-skin=waterdrop] .a{color:blue}','/webview83.css':'@supports not selector(:is(*)){.a{color:red}}','/run.js':'window.fixture=1;'},input=new Map(Object.entries(values).map(([name,value])=>[name,Buffer.from(value)])),before=bundle(input);
  input.set('/base.css',Buffer.from('.a{color:tan}'));const after=bundle(input);assert.notEqual(hash(before.files.get('/dist/core.css')),hash(after.files.get('/dist/core.css')));assert.deepEqual(before.scriptHashes,after.scriptHashes);assert.deepEqual(before.files.get('/dist/app.bundle.js'),after.files.get('/dist/app.bundle.js'));
  assert.match(after.files.get('/index.html').toString(),new RegExp('/dist/core\\.css\\?v='+hash(after.files.get('/dist/core.css')).slice(0,16)));
});

test('a changed skin updates both its early preload and bootstrap URLs and CSP hashes',()=>{
  const values={'/index.html':'<head><!-- pipi:bundle --><meta name="viewport" content="width=device-width"><script src="/local-cache.js"></script><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/theme.css"></head><body><script defer src="/run.js"></script></body>','/base.css':'.a{color:red}','/theme.css':'html[data-skin=classic] .a{color:tan}html[data-skin=waterdrop] .a{color:blue}','/webview83.css':'@supports not selector(:is(*)){.a{color:red}}','/local-cache.js':'window.fixtureCache=1;','/run.js':'window.fixture=1;'},input=new Map(Object.entries(values).map(([name,value])=>[name,Buffer.from(value)])),before=bundle(input);
  input.set('/theme.css',Buffer.from(values['/theme.css'].replace('color:tan','color:red')));const after=bundle(input),url='/dist/skin-classic.css?v='+hash(after.files.get('/dist/skin-classic.css')).slice(0,16),html=after.files.get('/index.html').toString();
  assert.equal(html.split(url).length-1,2);for(let i=0;i<2;i++)assert.notEqual(before.scriptHashes[i],after.scriptHashes[i]);assert.deepEqual(before.files.get('/dist/core.css'),after.files.get('/dist/core.css'));assert.deepEqual(before.files.get('/dist/app.bundle.js'),after.files.get('/dist/app.bundle.js'));
});
test('actual served inline bodies match CSP after final URL rewriting, with unchanged policy permissions',async t=>{
  const {createApp}=require('../server.cjs'),dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-discovery-csp-')),app=createApp({host:'127.0.0.1',port:0,dataDir,mediaTimers:false,providerUrlAllowlist:[]});t.after(()=>app.close());await app.listen();const response=await fetch('http://127.0.0.1:'+app.server.address().port+'/'),html=await response.text(),policy=response.headers.get('content-security-policy');
  const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match=>match[1]).filter(Boolean),scriptPolicy=/script-src ([^;]+)/.exec(policy)[1];
  assert.equal(scripts.length,2);assert.equal(scriptPolicy,"'self' "+scripts.map(code=>"'sha256-"+createHash('sha256').update(code).digest('base64')+"'").join(' '));assert.doesNotMatch(scriptPolicy,/unsafe-eval|unsafe-inline/);
  assert.match(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,''),/<link rel="stylesheet" href="\/dist\/core\.css\?v=[a-f\d]{16}">/);
  for(const skin of ['classic','waterdrop'])assert.deepEqual(head(html,{skin}).requests.map(pathname),['/dist/skin-'+skin+'.css','/dist/core.css','/dist/skin-'+skin+'.css']);
});
