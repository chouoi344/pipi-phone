// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Module=require('node:module'),original=Module._load;
Module._load=function(name,parent,main){if(name==='sharp'){const error=new Error("Cannot find module 'sharp'");error.code='MODULE_NOT_FOUND';throw error;}return original.call(this,name,parent,main);};
const assert=require('node:assert/strict'),png=Buffer.from(process.argv[2],'base64'),webp=process.argv[3],directory=process.argv[4];
let calls=[];
function verify(data){assert.equal(data,png.toString('base64'),'native bridge expects the actual PNG bytes');}
global.__pipiNativeImage={
 inspectImage(data,checkBlack){verify(data);calls.push(['inspect',checkBlack]);return JSON.stringify({width:96,height:64,animated:false,pages:1,black:false});},
 makeThumbnail(data,size){verify(data);calls.push(['thumbnail',size]);return webp;},
 prepareModelImage(data,maxEdge,maxBytes,allowMontage){verify(data);calls.push(['prepare',maxEdge,maxBytes,allowMontage]);return JSON.stringify({base64:data,width:96,height:64,montage:false});},
 extractStickerFrames(data){verify(data);calls.push(['frames']);return JSON.stringify([{base64:data},{base64:data}]);}
};
(async()=>{
 const Media=require('../../lib/media-store.cjs'),Thumb=require('../../lib/media-thumbnails.cjs'),ModelImages=require('../../lib/engine/model-image-preparer.cjs'),Stickers=require('../../lib/engine/stickers.cjs');
 const info=await Media.imageInfo(png,{checkBlack:true});assert.deepEqual(info,{width:96,height:64});
 assert.deepEqual(calls.find(x=>x[0]==='inspect'),['inspect',true]);
 assert.equal(Thumb.available,true);const original=Media.saveImage(directory,png),thumb=await Thumb.get(directory,original,32);assert.equal(thumb.mime,'image/webp');assert.deepEqual(calls.find(x=>x[0]==='thumbnail'),['thumbnail',32]);
 const file=Media.describeMediaFile(directory,original.split('/').pop());
 assert.deepEqual(await Media.imageInfo(file),info);
 assert.deepEqual(calls.filter(x=>x[0]==='inspect'),[['inspect',true],['inspect',false]]);
 const prepared=await ModelImages.prepare(directory,'data:image/png;base64,'+png.toString('base64'));assert.equal(prepared.width,96);assert.equal(prepared.height,64);assert.equal(prepared.montage,false);assert.ok(calls.some(x=>x[0]==='prepare'));
 // No dedicated caption slot. The queue must use the selected multimodal chat model.
 const sticker={id:'s1',image:original},state={settings:{ai:{sources:[{id:'source',type:'compatible',baseUrl:'http://test.invalid/v1',key:'key'}],models:[{id:'model',sourceId:'source',model:'qa-vision',kind:'chat',enabled:true,capabilities:['text','image']}],assign:{chat:'model'}}},messages:[],stickers:[sticker],roles:[],stickerSemantics:{}};
 const requests=[];
 const queue=Stickers.create({getState:()=>state,mutate:fn=>fn(state),dataDir:directory,modelApi:{call:async(_,request)=>{
  requests.push(request);
  return {parsed:{meaning:'test',tags:['test'],usage:'test',description:'test',visibleText:''}};
 }}});
 queue.enqueue({ids:['s1']});await queue.idle();assert.ok(calls.some(x=>x[0]==='frames'));assert.equal(state.stickerSemantics[Stickers.key(original)].status,'ready');await queue.close();await Thumb.close(directory);
 assert.equal(calls.filter(x=>x[0]==='frames').length,1);
 assert.equal(requests.length,1);assert.equal(requests[0].purpose,'caption');assert.equal(requests[0].modelId,'model');
 assert.deepEqual(requests[0].messages.at(-1).content.map(part=>part.image_url.url),Array(2).fill('data:image/png;base64,'+png.toString('base64')));
})().catch(error=>{console.error(error);process.exitCode=1;});
