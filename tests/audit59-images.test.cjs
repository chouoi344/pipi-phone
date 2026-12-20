// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),sharp=require('sharp');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),{createApp}=require('../server.cjs');

async function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'audit59-images-')),state=S.initial();
  S.apply(state,'role.save',{name:'图片回归',outreachEnabled:false,momentsAutoEnabled:false});
  for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))R.apply(state,m.id,{enabled:false});
  const app=createApp({dataDir,initialState:()=>state,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],demoModel:true});
  t.after(async()=>{await app.close();sharp.cache(false);fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});});
  const base='http://127.0.0.1:'+(await app.listen()).port;
  let cookie='',csrf='';
  async function post(route,body){
    const binary=Buffer.isBuffer(body);
    const res=await fetch(base+route,{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':binary?'image/png':'application/json','X-CSRF-Token':csrf},
      body:binary?body:JSON.stringify(body)});
    const value=await res.json();
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(value.csrfToken)csrf=value.csrfToken;
    return {status:res.status,...value};
  }
  const login=await post('/api/setup',{password:'Isolated-audit59-test'});
  const png=await sharp({create:{width:256,height:256,channels:3,background:'#9facd3'}}).png().toBuffer();
  const upload=body=>post('/api/media/upload',body),{url}=await upload(png);
  const source=path.join(dataDir,'media',path.basename(url)),cache=path.join(dataDir,'model-images');
  const send=()=>post('/api/chat',{roleId:login.state.roles[0].id,image:url,requestId:S.id()});
  return {source,cache,png,upload,send};
}
function failRead(t,filename,method='readFileSync'){
  const original=fs[method];
  return t.mock.method(fs,method,(name,...args)=>{
    if(name===filename)throw Object.assign(Error('private-path-for-io-test'),{code:'EIO'});
    return original(name,...args);
  }).mock;
}

test('D-10 truncated in-memory PNG gets a content error on both upload paths',async t=>{
  const limits=require('../lib/request-limits.cjs'),createLimits=limits.create;
  let elapsed=0;
  t.mock.method(limits,'create',()=>createLimits({now:()=>elapsed}));
  const {png,upload}=await fixture(t),results=[];
  for(const ratio of [.3,.9]){
    const part=png.subarray(0,Math.floor(png.length*ratio));
    for(const body of [part,{image:'data:image/png;base64,'+part.toString('base64')}]){
      elapsed+=6000; // Refill one T4 upload without sleeping.
      const r=await upload(body);results.push([r.status,r.code,r.error]);
    }
  }
  assert.deepEqual(results,Array(4).fill([422,'IMAGE_INVALID','图片无法解码，请换一张可以正常打开的图片']));
  assert.equal((await upload(png)).status,200);
});

for(const method of ['readFileSync','lstatSync'])test('D-11 source '+method+' failure is retryable and leaves the original intact',async t=>{
  const {source,png,send}=await fixture(t);
  const mock=failRead(t,source,method),result=await send();mock.restore();
  assert.deepEqual([result.status,result.code,result.error],[503,'IMAGE_PROCESSING_UNAVAILABLE','图片处理暂时不可用，请稍后重试']);
  assert.equal((await send()).status,200);
  assert.deepEqual(fs.readFileSync(source),png);
});

test('D-12 malformed and structurally invalid manifests are replaced, never the source',async t=>{
  const {source,cache,png,send}=await fixture(t),before=fs.statSync(source);
  assert.equal((await send()).status,200);
  const manifest=path.join(cache,fs.readdirSync(cache).find(name=>name.endsWith('.json')));
  const valid=JSON.parse(fs.readFileSync(manifest,'utf8'));
  for(const invalid of ['{"url":','null','[]',JSON.stringify({...valid,width:0}),JSON.stringify({...valid,bytes:1}),JSON.stringify({...valid,montage:'no'})]){
    fs.writeFileSync(manifest,invalid);
    const result=await send();
    assert.equal(result.status,200,invalid);
    assert.ok(result.state.messages.some(m=>m.meta?.modelImage===valid.url));
    assert.deepEqual(JSON.parse(fs.readFileSync(manifest,'utf8')),valid);
  }
  assert.deepEqual(fs.readFileSync(source),png);
  assert.equal(fs.statSync(source).mtimeMs,before.mtimeMs);
  assert.deepEqual(fs.readdirSync(cache),[path.basename(manifest)]);
});

test('D-12 cache read failure is not treated as malformed JSON',async t=>{
  const {cache,send}=await fixture(t);
  assert.equal((await send()).status,200);
  const manifest=path.join(cache,fs.readdirSync(cache).find(name=>name.endsWith('.json')));
  const before=fs.statSync(manifest);
  const mock=failRead(t,manifest),result=await send();mock.restore();
  assert.deepEqual([result.status,result.code],[503,'IMAGE_PROCESSING_UNAVAILABLE']);
  assert.equal((await send()).status,200);
  assert.equal(fs.statSync(manifest).mtimeMs,before.mtimeMs);
});
