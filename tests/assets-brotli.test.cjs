// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http'),zlib=require('node:zlib'),{createHash}=require('node:crypto');
const builder=require('../scripts/build-assets.cjs'),assets=require('../lib/android-assets.cjs');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),immutable='public, max-age=31536000, immutable',revalidate='public, max-age=0, must-revalidate';
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-prebuilt-br-')),publicDir=path.join(root,'public'),buildDir=path.join(root,'web'),apps=[];await fs.mkdir(publicDir);
  t.after(async()=>{for(const app of apps)await app.close();await fs.rm(root,{recursive:true,force:true});});
  const script=Array.from({length:1400},(_,i)=>'window.fixture'+i+'={title:"聊天记录 '+i+'",enabled:'+(i%2===0)+',words:["消息与草稿","相同的静态资源"]};').join('\n');
  for(const [name,value]of Object.entries({'index.html':'<!doctype html><!-- '+('synthetic application fixture '.repeat(60))+' --><head><!-- pipi:bundle --><script>window.fixtureBoot=1;</script><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/theme.css"></head><body><script defer src="/one.js"></script></body>',
    'base.css':Array.from({length:400},(_,i)=>'.row'+i+'{color:#123456;padding:'+(i%9)+'px;content:"聊天消息"}').join(''),
    'theme.css':'html[data-skin=classic] .a{color:blue}html[data-skin=waterdrop] .a{color:tan}', 'webview83.css':'@supports not selector(:is(*)){.a{color:red}}','one.js':script}))await fs.writeFile(path.join(publicDir,name),value);
  const release=await builder.writePrebuilt(buildDir,{source:publicDir}),manifest=JSON.parse(await fs.readFile(path.join(buildDir,'release.json'),'utf8'));
  async function start({dev=false,build=buildDir,createApp=require('../server.cjs').createApp}={}){
    const previous=process.env.PIPI_DEV_UNBUNDLED;process.env.PIPI_DEV_UNBUNDLED=dev?'1':'0';let app;
    try{app=createApp({dataDir:path.join(root,'data-'+apps.length),publicDir,assetBuildDir:build,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],resetPassword:false,updates:{updateDir:''},fcm:{credentialFile:''}});apps.push(app);await app.listen();}
    finally{if(previous===undefined)delete process.env.PIPI_DEV_UNBUNDLED;else process.env.PIPI_DEV_UNBUNDLED=previous;}
    return 'http://127.0.0.1:'+app.server.address().port;
  }
  return {root,publicDir,buildDir,release,manifest,start};
}
function raw(origin,pathname,headers={},method='GET'){
  return new Promise((resolve,reject)=>{const request=http.request(origin+pathname,{method,headers:{Connection:'close',...headers}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,headers:response.headers,bytes:Buffer.concat(chunks)}));response.on('error',reject);});request.on('error',reject);request.end();});
}
function runtimeSpy(t){
  const original=zlib.brotliCompress;let calls=0;t.mock.method(zlib,'brotliCompress',function(...args){calls++;return Reflect.apply(original,this,args);});
  delete require.cache[require.resolve('../server.cjs')];return {createApp:require('../server.cjs').createApp,calls:()=>calls};
}

test('web-only prebuilt Brotli validates source/payload versions and leaves every Android byte unchanged',async t=>{
  const f=await fixture(t),loaded=await assets.release(f.publicDir,{buildDir:f.buildDir});assert.equal(loaded.buildSource,'prebuilt');assert.equal(f.manifest.precompressed.format,1);assert.equal(f.manifest.precompressed.quality,10);
  for(const [name,entry]of Object.entries(f.manifest.precompressed.files)){
    const raw=f.release.files.get(name),encoded=await fs.readFile(path.join(f.buildDir,name.slice(1)+'.br'));
    assert.equal(entry.sourceVersion,raw.version);assert.equal(entry.bytes,encoded.length);assert.equal(entry.sha256,hash(encoded));assert.deepEqual(zlib.brotliDecompressSync(encoded),raw.bytes);assert.deepEqual(loaded.files.get(name).encodings.br.bytes,encoded);assert.equal(loaded.files.get(name).encodings.br.version,entry.sha256.slice(0,16));
  }
  assert.ok(f.manifest.precompressed.files['/dist/app.bundle.js']);assert.deepEqual(loaded.android,f.release.android);
  const apk=path.join(f.root,'android'),packaged=await builder.writeRelease(apk,{source:f.publicDir});assert.deepEqual(packaged.android,f.release.android);
  assert.ok(!Object.keys(packaged.android.assets).some(name=>name.endsWith('.br')));
  for(const [name,item]of packaged.packaged){assert.deepEqual(await fs.readFile(path.join(apk,name.slice(1))),f.release.files.get(name).bytes);assert.equal(item.encodings,undefined);await assert.rejects(fs.stat(path.join(apk,name.slice(1)+'.br')),{code:'ENOENT'});}
});

test('real prebuilt and source-worker HTTP use verified Brotli without main-process encoding, with exact cold/warm/HEAD/304 headers',async t=>{
  const f=await fixture(t),spy=runtimeSpy(t),name='/dist/app.bundle.js',item=f.release.files.get(name),expected=await fs.readFile(path.join(f.buildDir,name.slice(1)+'.br')),href=name+'?v='+item.version;
  for(const build of [f.buildDir,path.join(f.root,'missing-prebuilt')]){
    const origin=await f.start({build,createApp:spy.createApp}),plain=await raw(origin,href);assert.deepEqual(plain.bytes,item.bytes);assert.equal(plain.headers['content-encoding'],undefined);assert.equal(plain.headers['cache-control'],immutable);
    const first=await raw(origin,href,{'Accept-Encoding':'br'});assert.equal(first.status,200);assert.equal(first.headers['content-encoding'],'br');assert.equal(Number(first.headers['content-length']),expected.length);assert.equal(first.headers.vary,'Accept-Encoding');assert.equal(first.headers['cache-control'],immutable);assert.deepEqual(first.bytes,expected);assert.equal(first.headers.etag,'"'+item.version+'-br-'+hash(expected).slice(0,16)+'"');
    for(let i=0;i<2;i++){const warm=await raw(origin,href,{'Accept-Encoding':'br'});assert.deepEqual(warm.bytes,expected);assert.equal(warm.headers.etag,first.headers.etag);}
    const head=await raw(origin,href,{'Accept-Encoding':'br'},'HEAD');assert.equal(head.status,200);assert.equal(head.bytes.length,0);for(const key of ['content-type','content-length','content-encoding','etag','vary','cache-control'])assert.equal(head.headers[key],first.headers[key],key);
    for(const method of ['GET','HEAD']){const cached=await raw(origin,href,{'Accept-Encoding':'br','If-None-Match':first.headers.etag},method);assert.equal(cached.status,304);assert.equal(cached.bytes.length,0);assert.equal(cached.headers.etag,first.headers.etag);assert.equal(cached.headers.vary,'Accept-Encoding');assert.equal(cached.headers['cache-control'],immutable);}
    assert.equal((await raw(origin,href,{'Accept-Encoding':'br','If-None-Match':plain.headers.etag})).status,200);assert.equal((await raw(origin,href,{'If-None-Match':first.headers.etag})).status,200);
    const html=await raw(origin,'/',{'Accept-Encoding':'br'});assert.deepEqual(zlib.brotliDecompressSync(html.bytes),f.release.files.get('/index.html').bytes);assert.equal(html.headers['cache-control'],revalidate);assert.ok(html.headers['content-security-policy'].includes(f.release.scriptHashes[0]));
    assert.equal(spy.calls(),0,'neither startup nor a request may Brotli-encode a verified sidecar in the server process');
    const gzip=await raw(origin,href,{'Accept-Encoding':'br;q=0,gzip;q=1'});assert.equal(gzip.headers['content-encoding'],'gzip');assert.deepEqual(zlib.gunzipSync(gzip.bytes),item.bytes);
    assert.deepEqual((await raw(origin,href,{'Accept-Encoding':'identity'})).bytes,item.bytes);assert.equal((await raw(origin,name+'?v=old',{'Accept-Encoding':'br'})).headers['cache-control'],revalidate);assert.equal((await raw(origin,name+'.br')).status,404);
  }
  const origin=await f.start({createApp:spy.createApp});await fs.writeFile(path.join(f.buildDir,name.slice(1)+'.br'),'changed after startup');assert.deepEqual((await raw(origin,href,{'Accept-Encoding':'br'})).bytes,expected,'the live release owns an immutable verified representation');
});

test('old or invalid optional compression records fall back to the verified release rather than stale or unverified bytes',async t=>{
  const f=await fixture(t),name='/dist/app.bundle.js',file=path.join(f.buildDir,name.slice(1)+'.br'),correct=await fs.readFile(file),manifestFile=path.join(f.buildDir,'release.json');
  const cases=[['old manifest',info=>{delete info.precompressed;}],['new unsupported sidecar format',info=>{info.precompressed.format=2;}],['wrong source version',info=>{info.precompressed.files[name].sourceVersion='0'.repeat(16);}],['wrong compressed checksum',info=>{info.precompressed.files[name].sha256='0'.repeat(64);}],['wrong compressed length',info=>{info.precompressed.files[name].bytes++;}],['valid Brotli of different source',async info=>{const bytes=zlib.brotliCompressSync(Buffer.from('different original contents'));await fs.writeFile(file,bytes);Object.assign(info.precompressed.files[name],{sha256:hash(bytes),bytes:bytes.length});}],['missing sidecar',async()=>{await fs.rename(file,file+'.held');}]];
  for(const [label,mutate]of cases){const info=structuredClone(f.manifest);await fs.writeFile(file,correct);await mutate(info);await fs.writeFile(manifestFile,JSON.stringify(info));const release=await assets.release(f.publicDir,{buildDir:f.buildDir});assert.equal(release.buildSource,'prebuilt',label);assert.equal(release.files.get(name).encodings,undefined,label);assert.deepEqual(release.files.get(name).bytes,f.release.files.get(name).bytes,label);assert.deepEqual(release.android,f.release.android,label);}
});

test('upgrading an old build changes only its encoded ETag; source URLs and legacy/dev compression retain their original bytes',async t=>{
  const f=await fixture(t),name='/dist/app.bundle.js',item=f.release.files.get(name),manifestFile=path.join(f.buildDir,'release.json'),old=structuredClone(f.manifest);delete old.precompressed;await fs.writeFile(manifestFile,JSON.stringify(old));
  const spy=runtimeSpy(t),before=await f.start({createApp:spy.createApp}),href=name+'?v='+item.version,legacy=await raw(before,href,{'Accept-Encoding':'br'});assert.equal(legacy.headers.etag,'"'+item.version+'-br"');assert.deepEqual(zlib.brotliDecompressSync(legacy.bytes),item.bytes);assert.equal(spy.calls(),1);
  await fs.writeFile(manifestFile,JSON.stringify(f.manifest));const after=await f.start({createApp:spy.createApp}),fresh=await raw(after,href,{'Accept-Encoding':'br','If-None-Match':legacy.headers.etag});assert.equal(fresh.status,200);assert.notEqual(fresh.headers.etag,legacy.headers.etag);assert.deepEqual(zlib.brotliDecompressSync(fresh.bytes),item.bytes);assert.equal(spy.calls(),1);
  assert.equal((await raw(after,href,{'Accept-Encoding':'br','If-None-Match':fresh.headers.etag})).status,304);
  const source=await raw(after,'/one.js');assert.deepEqual(source.bytes,await fs.readFile(path.join(f.publicDir,'one.js')));
  const debug=await f.start({dev:true,createApp:spy.createApp}),index=await raw(debug,'/');assert.match(index.bytes.toString(),/src="\/one\.js\?v=/);assert.doesNotMatch(index.bytes.toString(),/\/dist\/|data-pipi-bootstrap/);
  const debugJs=await raw(debug,'/one.js',{'Accept-Encoding':'br'}),q4=zlib.brotliCompressSync(source.bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:source.bytes.length}});assert.deepEqual(debugJs.bytes,q4);assert.equal(debugJs.headers.etag,'"'+hash(source.bytes).slice(0,16)+'-br"');
});
