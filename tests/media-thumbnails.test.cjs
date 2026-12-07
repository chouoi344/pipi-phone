// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),sharp=require('sharp');
const Media=require('../lib/media-store.cjs'),Thumb=require('../lib/media-thumbnails.cjs'),Retention=require('../lib/media-retention.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Actions=require('../lib/engine/actions.cjs');
function sandbox(t){const box={dir:fs.mkdtempSync(path.join(os.tmpdir(),'pipi-thumbnails-'))};t.after(async()=>{await box.app?.close();await Thumb.close(box.dir);assert.equal(path.dirname(box.dir),os.tmpdir());assert.match(path.basename(box.dir),/^pipi-thumbnails-/);fs.rmSync(box.dir,{recursive:true,force:true});});return box;}
async function photo(dir,seed=1){const raw=Buffer.alloc(1024*768*3);let value=seed;for(let i=0;i<raw.length;i++){value=(Math.imul(value,1664525)+1013904223)>>>0;raw[i]=value>>>24;}const bytes=await sharp(raw,{raw:{width:1024,height:768,channels:3}}).png({compressionLevel:0}).toBuffer();return {url:Media.saveImage(dir,bytes),bytes};}

test('derived images retain aspect and alpha, reduce actual bytes, deduplicate and remain ordinary GC-managed media',async t=>{
 const {dir}=sandbox(t),original=await photo(dir),file=await Thumb.get(dir,original.url,320),again=await Thumb.get(dir,original.url,320);
 assert.equal(file.filename,again.filename);assert.equal(file.mime,'image/webp');assert.ok(file.size<original.bytes.length/10);assert.deepEqual((({width,height})=>({width,height}))(await sharp(fs.readFileSync(file.path)).metadata()),{width:320,height:240});
 const transparent=Media.saveImage(dir,await sharp({create:{width:400,height:200,channels:4,background:{r:180,g:20,b:60,alpha:.5}}}).png().toBuffer()),alpha=await Thumb.get(dir,transparent,128);assert.equal((await sharp(fs.readFileSync(alpha.path)).metadata()).hasAlpha,true);
 const keep=new Map([[original.url.slice('/api/media/'.length),1],[transparent.slice('/api/media/'.length),1]]),removed=Retention.cleanOrphans(dir,keep,Date.now()+3*Retention.day);
 assert.equal(removed.count,2);assert.equal(Media.describeMediaFile(dir,file.filename),null);assert.ok(Media.describeMediaFile(dir,original.url.slice('/api/media/'.length)));assert.ok(await Thumb.get(dir,original.url,320),'an evicted derivative regenerates from its retained original');
});

test('same-image work is coalesced and a batch performs at most two decodes at a time',async t=>{
 const {dir}=sandbox(t),photos=await Promise.all([1,2,3,4,5,6].map(seed=>photo(dir,seed)));let active=0,peak=0,calls=0,release,started;const gate=new Promise(resolve=>release=resolve),two=new Promise(resolve=>started=resolve);
 const processor=(...args)=>{const image=sharp(...args);active++;peak=Math.max(peak,active);calls++;if(calls===2)started();const wrap={metadata:()=>image.metadata(),rotate(){image.rotate();return wrap;},resize(options){image.resize(options);return wrap;},webp(options){image.webp(options);return wrap;},async toBuffer(){await gate;try{return await image.toBuffer();}finally{active--;}}};return wrap;};
 const store=Thumb.create(dir,processor),first=store.get(photos[0].url,640);assert.equal(store.get(photos[0].url,640),first);
 const rest=photos.slice(1).map(item=>store.get(item.url,640));await two;assert.equal(calls,2);release();await Promise.all([first,...rest]);assert.equal(calls,6);await store.get(photos[0].url,640);assert.equal(calls,6);assert.equal(peak,2);await store.close();
});

test('no image decoder and animated GIF keep the original; a deleted original cannot expose a cached derivative',async t=>{
 const {dir}=sandbox(t),original=await photo(dir),disabled=Thumb.create(dir,null);assert.equal(await disabled.get(original.url,320),null);await disabled.close();
 const gif=Media.saveImage(dir,Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'));assert.equal(await Thumb.get(dir,gif,320),null);
 await Thumb.get(dir,original.url,128);fs.unlinkSync(Media.describeMediaFile(dir,original.url.slice('/api/media/'.length)).path);assert.equal(await Thumb.get(dir,original.url,128),null);
});

test('AI profile actions prepare a small avatar before committing the original media reference and recheck revoked permission',async t=>{
 const {dir}=sandbox(t),original=await photo(dir),state=S.initial();S.apply(state,'role.save',{name:'头像路径验收',voiceMode:'off'});const role=state.roles[0];state.engine.data.actions.roleMedia=[{id:'own-picture',roleId:role.id,image:original.url,createdAt:Date.now()}];
 const nativeGet=Thumb.get;let prepared=false;t.mock.method(Thumb,'get',async(...args)=>{const result=await nativeGet(...args);prepared=Boolean(result);return result;});
 const context={dataDir:dir,roleId:role.id,getState:()=>state,settings:R.values(state,'actions'),mutate:fn=>{assert.equal(prepared,true);return {value:fn(state),state};}};
 await Actions.execute('update_own_profile',{avatar:'own-picture'},context);assert.equal(role.avatar,original.url);const thumb=await nativeGet(dir,role.avatar,128);assert.equal((await sharp(fs.readFileSync(thumb.path)).metadata()).width,128);
 let finish,waiting;const blocked=new Promise(resolve=>waiting=resolve),gate=new Promise(resolve=>finish=resolve);t.mock.method(Thumb,'get',async(...args)=>{waiting();await gate;return nativeGet(...args);});
 const previous=role.avatar,work=Actions.execute('update_own_profile',{avatar:'own-picture',name:'不应写入'},context);await blocked;R.apply(state,'actions',{allowProfile:false});finish();await assert.rejects(work,/当前不可用/);assert.equal(role.name,'头像路径验收');assert.equal(role.avatar,previous);
});

test('real authenticated HTTP serves separate bounded thumbnail representations and keeps original, ranges and deletion semantics',async t=>{
 const box=sandbox(t),original=await photo(box.dir),{createApp}=require('../server.cjs');box.app=createApp({dataDir:box.dir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>{const state=S.initial();S.apply(state,'role.save',{name:'HTTP缩略图',avatar:original.url,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(state,module.id,{enabled:false});return state;}});await box.app.listen();
 const origin='http://127.0.0.1:'+box.app.server.address().port,setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Connection:'close'},body:JSON.stringify({password:'SyntheticMediaOnly_2026!'})});assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie').split(';')[0];await setup.json();
 const request=(url,headers={})=>fetch(origin+url,{headers:{Cookie:cookie,Connection:'close',...headers}}),status=await (await request('/api/status')).json();assert.equal(status.mediaThumbnails,true);
 const all=await request(original.url),full=Buffer.from(await all.arrayBuffer()),preview=await request(original.url+'?thumb=320'),small=Buffer.from(await preview.arrayBuffer());assert.deepEqual(full,original.bytes);assert.ok(small.length<full.length/10);assert.equal((await sharp(small).metadata()).width,320);assert.equal(preview.headers.get('content-type'),'image/webp');assert.match(preview.headers.get('cache-control'),/^private,/);assert.equal(preview.headers.get('vary'),'Cookie');assert.equal(preview.headers.get('x-pipi-media-scope'),status.appSessionScope);assert.notEqual(all.headers.get('etag'),preview.headers.get('etag'));
 const high=await request(original.url+'?thumb=640');assert.equal(high.status,200);assert.equal(high.headers.get('content-type'),'image/webp');assert.ok((await sharp(Buffer.from(await high.arrayBuffer())).metadata()).width<=640);assert.notEqual(high.headers.get('etag'),preview.headers.get('etag'));
 const etag=preview.headers.get('etag'),notModified=await request(original.url+'?thumb=320',{'If-None-Match':etag});assert.equal(notModified.status,304);await notModified.arrayBuffer();
 const head=await fetch(origin+original.url+'?thumb=128',{method:'HEAD',headers:{Cookie:cookie,Connection:'close'}});assert.equal(head.status,200);assert.notEqual(head.headers.get('etag'),etag);assert.equal((await head.arrayBuffer()).byteLength,0);
 const range=await request(original.url+'?thumb=320',{Range:'bytes=0-7'});assert.equal(range.status,206);assert.deepEqual(Buffer.from(await range.arrayBuffer()),small.subarray(0,8));
 const invalid=await request(original.url+'?thumb=999');assert.equal(invalid.status,400);await invalid.arrayBuffer();const unauth=await fetch(origin+original.url+'?thumb=320',{headers:{Connection:'close'}});assert.equal(unauth.status,401);await unauth.arrayBuffer();
 fs.unlinkSync(Media.describeMediaFile(box.dir,original.url.slice('/api/media/'.length)).path);const gone=await request(original.url+'?thumb=320');assert.equal(gone.status,404);await gone.arrayBuffer();
});
