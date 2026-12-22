// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),sharp=require('sharp');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Media=require('../lib/media-store.cjs'),{createApp}=require('../server.cjs');

async function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'media-hardening-')),state=S.initial();
  S.apply(state,'role.save',{name:'图片容错',outreachEnabled:false,momentsAutoEnabled:false});
  for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))R.apply(state,m.id,{enabled:false});
  const app=createApp({dataDir,initialState:()=>state,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],demoModel:true});
  t.after(async()=>{await app.close();sharp.cache(false);fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});});
  const base='http://127.0.0.1:'+(await app.listen()).port;
  let cookie='',csrf='';
  async function post(route,body){
    const binary=Buffer.isBuffer(body);
    const res=await fetch(base+route,{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':binary?'image/jpeg':'application/json','X-CSRF-Token':csrf},
      body:binary?body:JSON.stringify(body)});
    const value=await res.json();
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(value.csrfToken)csrf=value.csrfToken;
    return {status:res.status,...value};
  }
  await post('/api/setup',{password:'Isolated-media-hardening-test'});
  return {post};
}

test('a photo whose last bytes were cut off still uploads; a broken file is still refused as unreadable',async t=>{
  const {post}=await fixture(t);
  const full=await sharp({create:{width:640,height:480,channels:3,background:'#6f9bd1'}}).jpeg().toBuffer();
  const slightlyCut=full.subarray(0,full.length-300);
  const accepted=await post('/api/media/upload',slightlyCut);
  assert.equal(accepted.status,200);assert.equal(accepted.width,640);assert.equal(accepted.height,480);
  const broken=Buffer.concat([full.subarray(0,80),Buffer.alloc(4096,7)]);
  const refused=await post('/api/media/upload',broken);
  assert.equal(refused.status,422);assert.equal(refused.code,'IMAGE_INVALID');
});

test('simultaneous uploads wait for a free slot and overflow is refused with a retryable busy error',async t=>{
  const routes=require('../lib/routes/media.cjs'),release=[],started=[];
  const original=Media.receiveUpload;
  Media.receiveUpload=()=>new Promise(resolve=>{started.push(resolve);release.push(resolve);});
  t.after(()=>{Media.receiveUpload=original;});
  const services={activeUploads:0,authorized(){},assertWritable(){},json(res,status,value){res.status=status;res.value=value;}};
  const route=routes.create(services);
  const pending=Array.from({length:11},()=>route.uploadMediaUpload({headers:{},resume(){}},{}).then(value=>({ok:true,value}),error=>({ok:false,error})));
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  await settle();await settle();
  assert.equal(started.length,2,'only two uploads decode at once');
  assert.equal(services.activeUploads,10,'the rejected overflow no longer counts as an upload');
  for(let i=0;i<10;i++){started[i]({url:'/api/media/a.jpg'});await settle();await settle();}
  const results=await Promise.all(pending);
  assert.deepEqual(results.slice(0,10).map(r=>r.ok),Array(10).fill(true));
  assert.deepEqual([results[10].ok,results[10].error.status,results[10].error.code,results[10].error.retryAfter],[false,503,'BUSY',3]);
  assert.equal(services.activeUploads,0);
  const ok=route.uploadMediaUpload({headers:{},resume(){}},{});await settle();await settle();started[10]({url:'/api/media/b.jpg'});await ok;
});
