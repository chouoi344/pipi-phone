// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const logger=require('./log.cjs').forModule('image-processor');
let sharp;
try { sharp=require('sharp'); }
catch(error){
  if(error.code!=='MODULE_NOT_FOUND'||!error.message.includes("'sharp'"))logger.error('图片组件加载失败',{stage:'load',category:'sharp'});
}
if(sharp){sharp.concurrency(1);sharp.cache({memory:16,files:0,items:24});}
const MAX_PIXELS=100000000;
const native=()=>globalThis.__pipiNativeImage;
function bytes(buffer){
  if(!Buffer.isBuffer(buffer))throw new TypeError('Expected image bytes');
  return buffer;
}
const base64=buffer=>bytes(buffer).toString('base64');
function hasThumbnailSupport(){return Boolean(sharp||native());}
function failure(stage,category){
  logger.warn('图片处理失败',{stage,category});
  if(category==='pixel-limit'||category==='pixels')
    return Object.assign(new Error('图片尺寸过大（超过 1 亿像素），请压缩或裁剪后再发送'),{status:413,code:'IMAGE_TOO_LARGE'});
  return category==='corrupt'
    ?Object.assign(new Error('图片无法解码，请换一张可以正常打开的图片'),{status:422,code:'IMAGE_INVALID'})
    :Object.assign(new Error('图片处理暂时不可用，请稍后重试'),{status:503,code:'IMAGE_PROCESSING_UNAVAILABLE'});
}
function pixelLimit(error){return /exceeds pixel limit/i.test(error?.message||'');}
function truncatedFile(error){return /premature end of (?:JPEG|PNG)|truncated (?:file|image)|unexpected end of (?:file|input)|pngload[^:]*: end of stream/i.test(error?.message||'');}
function ioFailure(stage){return failure(stage,'io');}
function sharpCorrupt(error){
  return /has corrupt header|contains unsupported image format|premature end of JPEG|invalid (?:frame|image) data|unexpected end of (?:file|input)|truncated (?:file|image)|pngload[^:]*: (?:libspng read error|end of stream)|Input Buffer is empty/i.test(error?.message);
}
async function inspectImage(input,{checkBlack=false}={}){
  const file=require('./media-store.cjs').imageFilePath(input);
  if(!file)bytes(input);
  if(sharp){
    try{return await inspectSharp(file||input,checkBlack);}
    catch(error){
      // A short PNG read from a file could also be an I/O fault. Confirm with
      // the full bytes before blaming the upload, just as for binary uploads.
      if(/vipspng: libpng read error/i.test(error?.message)){
        if(!file)throw failure('sharp-inspect','corrupt');
        let buffer;
        try{buffer=await require('node:fs/promises').readFile(file);}
        catch{throw ioFailure('read');}
        return inspectImage(buffer,{checkBlack});
      }
      if(pixelLimit(error))throw failure('sharp-inspect','pixel-limit');
      // Phone apps sometimes save a photo whose last few bytes were cut off.
      // It still opens in galleries and browsers, so decode what is there
      // instead of refusing the whole picture as unreadable.
      if(truncatedFile(error)){
        try{return await inspectSharp(file||input,checkBlack,'none');}
        catch(retry){if(pixelLimit(retry))throw failure('sharp-inspect','pixel-limit');throw failure('sharp-inspect',sharpCorrupt(retry)?'corrupt':'internal');}
      }
      throw failure('sharp-inspect',sharpCorrupt(error)?'corrupt':'internal');
    }
  }
  const bridge=native();
  if(typeof bridge?.inspectImage!=='function')throw failure('native-inspect','unavailable');
  let buffer=input;
  if(file){
    try{buffer=await require('node:fs/promises').readFile(file);}
    catch{throw ioFailure('read');}
  }
  let raw,info;
  try{raw=bridge.inspectImage(base64(buffer),checkBlack);}
  catch{throw failure('native-inspect','internal');}
  try{info=JSON.parse(raw);}
  catch{throw failure('native-inspect','protocol');}
  if(info?.error==='invalid')throw failure('native-inspect','corrupt');
  if(info?.error==='pixels')throw failure('native-inspect','pixel-limit');
  if(!Number.isSafeInteger(info?.width)||info.width<1||!Number.isSafeInteger(info.height)||info.height<1||typeof info.black!=='boolean')throw failure('native-inspect','protocol');
  return info;
}
async function inspectSharp(buffer,checkBlack,failOn='error'){
  const image=sharp(buffer,{failOn,limitInputPixels:MAX_PIXELS}),info=await image.metadata(),pages=info.pages||1;
  const frameHeight=info.pageHeight||info.height;
  if(Number.isFinite(info.width)&&Number.isFinite(frameHeight)&&info.width*frameHeight>MAX_PIXELS){
    throw new Error('Input image exceeds pixel limit');
  }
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
  bytes(buffer);
  if(!processor){const result=native().makeThumbnail(base64(buffer),size);return result?Buffer.from(result,'base64'):null;}
  const image=processor(buffer,{limitInputPixels:40000000}),info=await image.metadata();
  if(info.pages>1)return null;
  return image.rotate().resize({width:size,height:size,fit:'inside',withoutEnlargement:true}).webp({quality:86,effort:2}).toBuffer();
}
function isAnimatedPng(buffer){
  for(let at=8;at+8<=buffer.length;){
    const size=buffer.readUInt32BE(at),name=buffer.toString('ascii',at+4,at+8);
    if(name==='acTL')return true;
    at+=size+12;
  }
  return false;
}
async function optimizeGeneratedPhoto(buffer){
  bytes(buffer);
  if(!sharp||buffer.length<=512*1024)return buffer;
  try{
    if(buffer.length>=24&&buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&isAnimatedPng(buffer))return buffer;
    const image=sharp(buffer,{failOn:'error',limitInputPixels:MAX_PIXELS}),info=await image.metadata();
    if(info.format!=='png'||(info.pages||1)>1)return buffer;
    if(info.hasAlpha){
      const stats=await image.clone().stats();
      if(!stats.isOpaque)return buffer;
    }
    const oriented=image.autoOrient();
    const pipeline=info.hasAlpha?oriented.flatten({background:'#ffffff'}):oriented;
    const optimized=await pipeline.jpeg({quality:90,mozjpeg:true,progressive:true}).toBuffer();
    return optimized.length>0&&optimized.length<buffer.length*0.85?optimized:buffer;
  }catch{return buffer;}
}
async function canUseOriginal(buffer,maxEdge){
  bytes(buffer);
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
  bytes(buffer);
  if(!sharp){
    const bridge=native();
    if(typeof bridge?.prepareModelImage!=='function')throw failure('native-prepare','unavailable');
    let result;
    try{result=JSON.parse(bridge.prepareModelImage(base64(buffer),maxEdge,maxBytes,allowMontage));}
    catch{throw failure('native-prepare','internal');}
    if(!result?.base64||typeof result.base64!=='string'||!Number.isSafeInteger(result.width)||!Number.isSafeInteger(result.height))throw failure('native-prepare','protocol');
    return {buffer:Buffer.from(result.base64,'base64'),width:result.width,height:result.height,montage:result.montage};
  }
  // Unlike upload inspection, model inputs must not silently decode corrupt pixels.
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
  bytes(buffer);
  if(!sharp){const frames=JSON.parse(native().extractStickerFrames(base64(buffer)));return frames.map(frame=>Buffer.from(frame.base64,'base64'));}
  let info;
  // Inspect metadata without animated aggregate limit so long small-frame stickers are allowed;
  // single-frame pixel bombs are rejected below and on each frame decode.
  try{info=await sharp(buffer,{animated:true,limitInputPixels:false}).metadata();}
  catch(error){if(pixelLimit(error))throw failure('sharp-sticker','pixel-limit');throw error;}
  const frameHeight=info.pageHeight||info.height;
  if(Number.isFinite(info.width)&&Number.isFinite(frameHeight)&&info.width*frameHeight>MAX_PIXELS){
    throw failure('sharp-sticker','pixel-limit');
  }
  if(!(info.pages>1))return [buffer];
  return Promise.all([0,Math.floor(info.pages/2)].map(page=>sharp(buffer,{page,pages:1,limitInputPixels:MAX_PIXELS}).resize(1280,1280,{fit:'inside',withoutEnlargement:true}).png().toBuffer()));
}
module.exports={inspectImage,makeThumbnail,optimizeGeneratedPhoto,prepareModelImage,extractStickerFrames,hasThumbnailSupport,canUseOriginal,ioFailure};
