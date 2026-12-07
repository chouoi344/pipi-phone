// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),zlib=require('node:zlib'),crypto=require('node:crypto');
const S=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs'),R=require('../lib/engine/registry.cjs'),Images=require('../lib/engine/model-images.cjs'),Wardrobe=require('../lib/engine/schedule-wardrobe.cjs'),Models=require('../lib/engine/models.cjs'),{createApp}=require('../server.cjs');
const MB=1024*1024,out=fs.mkdtempSync(path.join(process.env.PIPI_TEST_OUTPUT_ROOT||require('node:os').tmpdir(),'pipi-upload-limits-'));
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function chunk(name,data){const type=Buffer.from(name),result=Buffer.alloc(data.length+12);result.writeUInt32BE(data.length);type.copy(result,4);data.copy(result,8);result.writeUInt32BE(zlib.crc32(data,zlib.crc32(type)),result.length-4);return result;}
function png64(){const width=4096,height=4094,raw=Buffer.alloc((width*4+1)*height,255);for(let y=0;y<height;y++)raw[y*(width*4+1)]=0;const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;const parts=[Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(raw,{level:0}))],end=chunk('IEND',Buffer.alloc(0)),padding=64*MB-parts.reduce((n,b)=>n+b.length,0)-end.length-12;assert.ok(padding>8);const text=Buffer.alloc(padding,32);text.write('padding\0');return Buffer.concat([...parts,chunk('tEXt',text),end]);}
async function fixture(t){fs.mkdirSync(out,{recursive:true});const dataDir=fs.mkdtempSync(path.join(out,'fixture-')),initialState=()=>{const state=S.initial();for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))state.settings.modules[m.id]={...R.values(state,m.id),enabled:false};return state;},app=createApp({dataDir,initialState,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],updates:{updateDir:''},fcm:{credentialFile:''}});t.after(()=>app.close());await app.listen();const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  function request(route,body,mime,{hash=false,raw=false}={}){return new Promise((resolve,reject)=>{const payload=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body)),req=http.request(base+route,{method:payload?'POST':'GET',headers:{Cookie:cookie,Connection:'close',...(payload?{Origin:base,'X-CSRF-Token':csrf,'Content-Type':mime||'application/json','Content-Length':payload.length}:{})}},res=>{const parts=[],sha=crypto.createHash('sha256');let bytes=0;res.on('data',part=>{bytes+=part.length;if(hash)sha.update(part);else parts.push(part);});res.once('error',reject);res.once('end',()=>{const value=hash?null:raw?Buffer.concat(parts):JSON.parse(Buffer.concat(parts));if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];if(value?.csrfToken)csrf=value.csrfToken;resolve({status:res.statusCode,value,bytes,sha256:hash?sha.digest('hex'):null});});});req.once('error',reject);req.end(payload);});}
  assert.equal((await request('/api/setup',{password:'Synthetic-large-upload-only-2026!'})).status,200);return {app,dataDir,request,uploadHeaders:()=>({Cookie:cookie,Origin:base,'X-CSRF-Token':csrf,'Content-Type':'audio/wav',Connection:'close'}),base};
}
test('64 MiB static original uploads/downloads unchanged, creates bounded model view, and wardrobe imports its URL without replacing the original',async t=>{
  const f=await fixture(t),image=png64();assert.equal(image.length,64*MB);const hash=digest(image),upload=await f.request('/api/media/upload',image,'image/png');assert.equal(upload.status,200,JSON.stringify(upload.value));
  const downloaded=await f.request(upload.value.url,undefined,undefined,{hash:true});assert.equal(downloaded.status,200);assert.equal(downloaded.bytes,image.length);assert.equal(downloaded.sha256,hash);
  const model=await Images.prepare(f.dataDir,upload.value.url),file=Media.describeMediaFile(f.dataDir,model.url.slice('/api/media/'.length));assert.ok(file.size<512*1024);const metadata=await require('sharp')(file.path).metadata();assert.ok(Math.max(metadata.width,metadata.height)<=1280);
  const outfit={description:'64 MiB original outfit',category:'外出',seasons:['春'],image:upload.value.url},saved=Wardrobe.importItems([],[outfit,outfit],{dataDir:f.dataDir});assert.equal(saved.added,1);assert.equal(saved.duplicates,1);assert.equal(saved.items[0].image,upload.value.url);
  const referenceRole=await f.request('/api/action',{type:'role.save',payload:{name:'64 MiB reference fixture',faceReferences:[upload.value.url],bodyReferences:[upload.value.url]}});assert.equal(referenceRole.status,200,JSON.stringify(referenceRole.value));const role=referenceRole.value.state.roles[0];assert.deepEqual(role.faceReferences,[upload.value.url]);assert.deepEqual(role.bodyReferences,[upload.value.url]);
  assert.equal((await f.request('/api/action',{type:'role.save',payload:{id:role.id,faceReferences:Array(4).fill(upload.value.url)}})).status,400);
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';t.after(()=>{if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;});
  const requests=[],upstream=http.createServer(async(req,res)=>{const parts=[];for await(const part of req)parts.push(part);const body=Buffer.concat(parts);requests.push({bytes:body.length,body:JSON.parse(body)});res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({description:'White original garment',category:'外出',seasons:['春']})}}],usage:{prompt_tokens:20,completion_tokens:10}}));});await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{upstream.closeAllConnections();upstream.close(resolve);}));
  const state=S.initial();state.settings.ai.sources.push({id:'caption-fixture',name:'Synthetic loopback',baseUrl:'http://127.0.0.1:'+upstream.address().port+'/v1',key:'SYNTHETIC_NOT_REAL',builtin:false});state.settings.ai.models=[{id:'caption-fixture',sourceId:'caption-fixture',model:'caption-fixture',kind:'chat',capabilities:['text','image'],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}}];state.settings.ai.assign.caption='caption-fixture';
  const recognized=await Wardrobe.identifyImage(state,{dataUri:upload.value.url,dataDir:f.dataDir,persistImage:false,call:Models.call});assert.equal(recognized.description,'White original garment');assert.equal(requests.length,1);const sent=Buffer.from(requests[0].body.messages.flatMap(m=>Array.isArray(m.content)?m.content:[]).find(p=>p.type==='image_url').image_url.url.split(',')[1],'base64');assert.ok(sent.length<512*1024);const sentMeta=await require('sharp')(sent).metadata();assert.ok(Math.max(sentMeta.width,sentMeta.height)<=1280);
  assert.equal((await f.request('/api/action',{type:'profile.save',payload:{avatar:upload.value.url}})).status,413);
  assert.equal(digest(fs.readFileSync(path.join(f.dataDir,'media',upload.value.url.split('/').at(-1)))),hash);
  assert.equal((await f.request('/api/action',{type:'favorite.save',payload:{content:'64 MiB original backup',images:[upload.value.url]}})).status,200);
  const prepared=await f.request('/api/backup/prepare',{includeKeys:false,includeMedia:true});assert.equal(prepared.status,200);const tar=await f.request('/api/backup/download?token='+prepared.value.token,undefined,undefined,{raw:true});assert.equal(tar.status,200);assert.equal(tar.bytes,prepared.value.estimatedBytes);
  const target=await fixture(t),restore=await target.request('/api/restore/tar',tar.value,'application/x-tar');assert.equal(restore.status,200,JSON.stringify(restore.value));const restored=await target.request(upload.value.url,undefined,undefined,{hash:true});assert.equal(restored.status,200);assert.equal(restored.sha256,hash);assert.deepEqual(fs.readdirSync(path.join(target.dataDir,'.streaming-backup')),[]);
  const status=await f.request('/api/status');assert.equal(status.value.mediaLimits.imageBytes,64*MB);assert.equal(status.value.mediaLimits.profileImageBytes,20*MB);
  fs.writeFileSync(path.join(out,'64-mib-proof.json'),JSON.stringify({originalBytes:image.length,originalSha256:hash,downloadSha256:downloaded.sha256,model:{bytes:file.size,width:metadata.width,height:metadata.height},actualCaptionHttp:{calls:requests.length,bodyBytes:requests[0].bytes,imageBytes:sent.length,width:sentMeta.width,height:sentMeta.height},wardrobeOriginalRetained:true,roleFaceAndBodyReferences64MiBAccepted:true,referenceCountLimit3Retained:true,profile20MiBGuard:true,tar:{bytes:tar.bytes,restoredSha256:restored.sha256},mediaLimits:status.value.mediaLimits,scope:'Synthetic valid PNG/native loopback HTTP/actual sharp/actual Models.call to fixed HTTP response; no real model service, user data or paid calls.'},null,2));
});
test('64 MiB plus one static byte, 10 MiB plus one GIF byte and 8 MiB plus one audio byte are rejected without upload residue',async t=>{
  const f=await fixture(t);for(const [bytes,mime]of[[64*MB+1,'image/png'],[10*MB+1,'image/gif'],[8*MB+1,'audio/wav']]){const response=await f.request('/api/media/upload',Buffer.alloc(bytes),mime);assert.equal(response.status,413);}
  assert.equal(fs.existsSync(path.join(f.dataDir,'media'))&&fs.readdirSync(path.join(f.dataDir,'media')).some(name=>name.endsWith('.tmp')),false);
});

for(const declared of [true,false])test('未传完的超限上传在 3 秒内收到 413：'+declared,async t=>{
  const f=await fixture(t),bytes=8*MB+2,headers=f.uploadHeaders();
  if(declared)headers['Content-Length']=bytes;
  else headers['Transfer-Encoding']='chunked';
  const status=await new Promise((resolve,reject)=>{
    const req=http.request(f.base+'/api/media/upload',{method:'POST',headers},res=>{
      res.resume();res.once('error',reject);res.once('end',()=>{clearTimeout(timer);resolve(res.statusCode);req.destroy();});
    });
    const timer=setTimeout(()=>req.destroy(new Error('客户端暂停上传后未及时收到 413')),2800);
    req.once('error',error=>{clearTimeout(timer);reject(error);});
    if(declared)req.flushHeaders();
    else req.write(Buffer.alloc(bytes));
  });
  assert.equal(status,413);
  const dir=path.join(f.dataDir,'media');
  assert.ok(!fs.existsSync(dir)||!fs.readdirSync(dir).some(name=>name.endsWith('.tmp')));
});
