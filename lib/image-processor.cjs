// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
let sharp;
try { sharp=require('sharp'); }
catch(error){if(error.code!=='MODULE_NOT_FOUND'||!error.message.includes("'sharp'"))throw error;}
if(sharp){sharp.concurrency(1);sharp.cache({memory:32,files:10,items:50});}
const MAX_PIXELS=100000000;
const native=()=>globalThis.__pipiNativeImage;
const base64=buffer=>buffer.toString('base64');
function hasThumbnailSupport(){return Boolean(sharp||native());}
async function inspectImage(buffer,{checkBlack=false}={}){
  if(!sharp)return JSON.parse(native().inspectImage(base64(buffer),checkBlack));
  const image=sharp(buffer,{failOn:'error'}),info=await image.metadata(),pages=info.pages||1;
  let black=false;
  if(checkBlack&&pages===1&&info.width*info.height>=4096){
    const pixels=await image.resize(32,32,{fit:'inside',withoutEnlargement:true}).toColourspace('srgb').ensureAlpha().raw().toBuffer();
    black=true;
    for(let i=0;i<pixels.length;i+=4){if(pixels[i]>2||pixels[i+1]>2||pixels[i+2]>2||pixels[i+3]<250){black=false;break;}}
  }
  const rotated=info.orientation>=5&&info.orientation<=8,height=info.pageHeight||info.height;
  return {width:rotated?height:info.width,height:rotated?info.width:height,animated:pages>1,pages,black};
}
async function makeThumbnail(buffer,size,processor=sharp){
  if(!processor){const result=native().makeThumbnail(base64(buffer),size);return result?Buffer.from(result,'base64'):null;}
  const image=processor(buffer,{limitInputPixels:40000000}),info=await image.metadata();
  if(info.pages>1)return null;
  return image.rotate().resize({width:size,height:size,fit:'inside',withoutEnlargement:true}).webp({quality:86,effort:2}).toBuffer();
}
async function canUseOriginal(buffer,maxEdge){
  if(!sharp)return false;
  const image=sharp(buffer,{failOn:'error',limitInputPixels:MAX_PIXELS}),info=await image.metadata();
  if((info.pages||1)>1||Math.max(info.width,info.height)>maxEdge||(info.orientation&&info.orientation!==1))return false;
  await image.raw().toBuffer();return true;
}
async function encode(image,maxBytes,{alpha=false}={}){
  let prepared=image;
  for(;;){
    const {data,info}=await (alpha?prepared.clone().png():prepared.clone().flatten({background:'#ffffff'}).jpeg({quality:85,mozjpeg:true})).toBuffer({resolveWithObject:true});
    if(data.length<maxBytes)return {buffer:data,width:info.width,height:info.height};
    if(info.width===1&&info.height===1)throw Error('Model image cannot fit its byte budget');
    const scale=Math.min(0.85,Math.sqrt((maxBytes-1)/data.length)*0.95);
    prepared=sharp(data).resize(Math.max(1,Math.floor(info.width*scale)),Math.max(1,Math.floor(info.height*scale)),{fit:'inside',withoutEnlargement:true});
  }
}
async function prepareModelImage(buffer,{maxEdge,maxBytes,allowMontage=true}){
  if(!sharp){
    const result=JSON.parse(native().prepareModelImage(base64(buffer),maxEdge,maxBytes,allowMontage));
    return {buffer:Buffer.from(result.base64,'base64'),width:result.width,height:result.height,montage:result.montage};
  }
  const options={failOn:'error',limitInputPixels:MAX_PIXELS,animated:false},image=sharp(buffer,options),metadata=await image.metadata(),pages=metadata.pages||1;
  if(pages===1||!allowMontage)return {...await encode(image.autoOrient().resize(maxEdge,maxEdge,{fit:'inside',withoutEnlargement:true}),maxBytes,{alpha:metadata.hasAlpha}),montage:false};
  const rotated=metadata.orientation>=5&&metadata.orientation<=8,sourceWidth=rotated?(metadata.pageHeight||metadata.height):metadata.width,sourceHeight=rotated?metadata.width:(metadata.pageHeight||metadata.height);
  const scale=Math.min(1,maxEdge/(Math.max(sourceWidth,sourceHeight)*3)),width=Math.max(1,Math.floor(sourceWidth*scale)),height=Math.max(1,Math.floor(sourceHeight*scale)),count=Math.min(9,pages),parts=[];
  for(let i=0;i<count;i++){
    const page=count===1?0:Math.round(i*(pages-1)/(count-1));
    const frame=await sharp(buffer,{...options,page,pages:1}).autoOrient().resize(width,height,{fit:'fill',withoutEnlargement:true}).png().toBuffer();
    parts.push({input:frame,left:(i%3)*width,top:Math.floor(i/3)*height});
  }
  return {...await encode(sharp({create:{width:width*3,height:height*3,channels:3,background:'#ffffff'}}).composite(parts),maxBytes),montage:true};
}
async function extractStickerFrames(buffer){
  if(!sharp){const frames=JSON.parse(native().extractStickerFrames(base64(buffer)));return frames.map(frame=>Buffer.from(frame.base64,'base64'));}
  const info=await sharp(buffer,{animated:true}).metadata();
  if(!(info.pages>1))return [buffer];
  return Promise.all([0,Math.floor(info.pages/2)].map(page=>sharp(buffer,{page,pages:1}).png().toBuffer()));
}
module.exports={inspectImage,makeThumbnail,prepareModelImage,extractStickerFrames,hasThumbnailSupport,canUseOriginal};
