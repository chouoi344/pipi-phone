// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const sharp=require('sharp'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Media=require('../lib/media-store.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const {createApp}=require('../server.cjs');

function processor(t,mode){
  const name=require.resolve('../lib/image-processor.cjs'),saved=require.cache[name],load=Module._load;
  delete require.cache[name];
  t.after(()=>{require.cache[name]=saved;delete globalThis.__pipiNativeImage;});
  try{
    if(mode!=='sharp')Module._load=function(id,...args){
      if(id==='sharp')throw Object.assign(Error("Cannot find module 'sharp'"),{code:'MODULE_NOT_FOUND'});
      return load.call(this,id,...args);
    };
    const impl=require(name);
    // The model preparer already holds the original exports.
    const previous={...saved.exports};
    Object.assign(saved.exports,impl);
    t.after(()=>Object.assign(saved.exports,previous));
    return impl;
  }finally{Module._load=load;}
}
async function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'image-contract-'));
  const state=S.initial();
  S.apply(state,'role.save',{name:'图片校验',outreachEnabled:false,momentsAutoEnabled:false});
  for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))R.apply(state,m.id,{enabled:false});
  const app=createApp({dataDir,initialState:()=>state,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],demoModel:true});
  t.after(async()=>{await app.close();sharp.cache(false);fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});});
  const base='http://127.0.0.1:'+(await app.listen()).port;
  let cookie='',csrf='';
  async function post(route,body,mime='application/json',expected=200){
    const res=await fetch(base+route,{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':mime,'X-CSRF-Token':csrf},
      body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    const value=await res.json();
    assert.equal(res.status,expected,route+' '+res.status+' '+value.code);
    if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
    if(value.csrfToken)csrf=value.csrfToken;
    return value;
  }
  const login=await post('/api/setup',{password:'Isolated-upload-test-only'});
  return {dataDir,post,roleId:login.state.roles[0].id};
}

for(const mode of ['sharp','bridge','neither'])test('upload, JSON, sticker and chat image checks with '+mode,async t=>{
  const limits=require('../lib/request-limits.cjs'),createLimits=limits.create;
  let elapsed=0;
  t.mock.method(limits,'create',()=>createLimits({now:()=>elapsed}));
  const impl=processor(t,mode),{post,dataDir,roleId}=await fixture(t);
  let expected,inspected=0;
  if(mode==='bridge')globalThis.__pipiNativeImage={
    inspectImage(data){
      assert.equal(data,expected.toString('base64'));
      inspected++;
      return JSON.stringify({width:40,height:40,black:false});
    },
    prepareModelImage(data){
      assert.equal(data,expected.toString('base64'));
      return JSON.stringify({base64:data,width:40,height:40,montage:false});
    }
  };
  await assert.rejects(impl.inspectImage('not a path'),TypeError);
  await assert.rejects(impl.inspectImage({path:__filename}),TypeError);
  const status=mode==='neither'?503:200;
  for(const fmt of ['png','jpeg','webp','gif','gif-animated','webp-animated']){
    const [kind,animated]=fmt.split('-'),mime='image/'+kind;
    const pixels=Buffer.alloc(40*40*3*(animated?2:1),140);
    pixels.fill(230,0,40*40*3);
    expected=await sharp(pixels,{raw:{width:40,height:animated?80:40,channels:3,...(animated?{pageHeight:40}:{})}}).toFormat(kind).toBuffer();
    assert.equal((await sharp(expected).metadata()).pages||1,animated?2:1);
    elapsed+=12000; // Two T4 uploads per format, binary and JSON.
    const binary=await post('/api/media/upload',expected,mime,status);
    const image=binary.url||Media.saveImage(dataDir,expected);
    const json=await post('/api/media/upload',{image:'data:'+mime+';base64,'+expected.toString('base64')},undefined,status);
    const added=await post('/api/action',{type:'sticker.add',payload:{image}},undefined,status);
    const stickerId=status===503?'unavailable':added.state.stickers.find(s=>s.image===image).id;
    const send=body=>post('/api/chat',{roleId,image,requestId:S.id(),...body},undefined,status);
    const sticker=await send({stickerId}),plain=await send({text:'图文'});
    if(status===503){
      for(const value of [binary,json,added,sticker,plain])assert.equal(value.code,'IMAGE_PROCESSING_UNAVAILABLE');
    }else{
      assert.equal(json.url,binary.url);
      const m=sticker.state.messages.find(m=>m.meta?.stickerId===stickerId);
      assert.deepEqual([m.content,m.meta.width,m.meta.height],[image,40,40]);
      assert.ok(plain.state.messages.some(m=>m.meta?.image===image&&m.content==='图文'));
    }
  }
  if(mode==='bridge'){
    assert.equal(inspected,24);
    delete globalThis.__pipiNativeImage.prepareModelImage;
    await assert.rejects(impl.prepareModelImage(expected,{maxEdge:1280,maxBytes:512*1024}),{code:'IMAGE_PROCESSING_UNAVAILABLE'});
    globalThis.__pipiNativeImage.inspectImage=()=>{throw Error('secret-path-and-content');};
    await assert.rejects(Media.imageInfo(expected),{status:503,code:'IMAGE_PROCESSING_UNAVAILABLE'});
    const record=require('../lib/log.cjs').recent().at(-1);
    assert.equal(record.fields.stage,'native-inspect');assert.equal(record.fields.category,'internal');
    assert.doesNotMatch(JSON.stringify(record),/secret-path-and-content/);
    for(const raw of ['bad JSON','{}']){
      globalThis.__pipiNativeImage.inspectImage=()=>raw;
      await assert.rejects(Media.imageInfo(expected),{status:503,code:'IMAGE_PROCESSING_UNAVAILABLE'});
    }
    globalThis.__pipiNativeImage.inspectImage=()=>JSON.stringify({error:'pixels'});
    await assert.rejects(Media.imageInfo(expected),{status:413,code:'IMAGE_TOO_LARGE'});
    globalThis.__pipiNativeImage.inspectImage=()=>JSON.stringify({error:'invalid'});
    await assert.rejects(Media.imageInfo(expected),{status:422,code:'IMAGE_INVALID'});
  }
  if(mode==='sharp'){
    await assert.rejects(Media.imageInfo(Buffer.from('GIF89a'+'x'.repeat(32))),{status:422,code:'IMAGE_INVALID'});
    const black=await sharp({create:{width:80,height:80,channels:3,background:'black'}}).png().toBuffer();
    await assert.rejects(Media.imageInfo(black,{checkBlack:true}),{code:'IMAGE_BLACK'});
  }
});
