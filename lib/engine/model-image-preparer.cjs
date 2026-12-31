// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
// Independent Node implementation. Original media stays untouched; only model
// work copies are resized and encoded on libvips worker threads.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),ImageProcessor=require('../image-processor.cjs');
const Media=require('../media-store.cjs');
const MAX_EDGE=1280,MAX_BYTES=512*1024,VERSION='node-v1-1280-512k-grid9';
const MONTAGE_NOTICE='这是同一动图的均匀采样帧，请按从左到右、从上到下的时间顺序阅读；空白格不属于图片内容。';
const pending=new Map();
const key=ref=>crypto.createHash('sha256').update(ref).digest('hex');
function manifestPath(dataDir,ref){return path.join(path.resolve(dataDir),'model-images',VERSION+'-'+key(ref)+'.json');}
function cached(dataDir,ref){
  if(!dataDir||!ref)return null;
  const source=Media.isMediaUrl(ref)?Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length)):null;
  if(!source&&Media.isMediaUrl(ref))return null;
  const file=manifestPath(dataDir,ref);
  let json,record;
  try{json=fs.readFileSync(file,'utf8');}
  catch(error){if(error.code==='ENOENT')return null;throw ImageProcessor.ioFailure('cache-read');}
  try{record=JSON.parse(json);}
  catch(error){if(error instanceof SyntaxError)return null;throw error;}
  if(record?.version!==VERSION||record.sourceKey!==key(ref)||!Media.isMediaUrl(record.url)
      ||typeof record.montage!=='boolean'||![record.width,record.height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=MAX_EDGE)
      ||!Number.isSafeInteger(record.sourceBytes)||record.sourceBytes<1||(source&&record.sourceBytes!==source.size)
      ||!Number.isSafeInteger(record.bytes)||record.bytes<1||record.bytes>=MAX_BYTES)return null;
  const copy=Media.describeMediaFile(dataDir,record.url.slice('/api/media/'.length));
  if(!copy||copy.size!==record.bytes)return null;
  return record;
}
function sourceBytes(dataDir,ref){
  if(Media.isMediaUrl(ref)){
    let file;
    try{file=Media.readImageFile(dataDir,ref.slice('/api/media/'.length));}
    catch(error){
      if(error.code==='IMAGE_PROCESSING_UNAVAILABLE')throw error;
      if(error.code!=='ENOENT')throw ImageProcessor.ioFailure('source-read');
    }
    if(!file)throw Object.assign(new Error('图片原文件不可用，请重新发送图片'),{status:409,code:'MEDIA_UNAVAILABLE'});
    return file.buffer;
  }
  return Media.decodeImageInput(ref).buffer;
}
function available(dataDir,ref){return Media.isMediaUrl(ref)?Boolean(Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length))):Boolean(ref);}
// Only ordinary, single-frame stickers within the existing input budget can
// skip re-encoding. Oversize images and animations use the common vision path.
async function originalSticker(dataDir,ref){
  if(Media.isMediaUrl(ref)){
    const file=Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length));
    if(!file||file.size>=MAX_BYTES)return null;
  }else if(!/^data:image\/(?:png|jpeg);base64,/i.test(ref)||ref.length>MAX_BYTES*4/3+32)return null;
  const buffer=sourceBytes(dataDir,ref);
  if(buffer.length>=MAX_BYTES||!['jpeg','png'].includes(Media.sniffImage(buffer)))return null;
  try{if(!await ImageProcessor.canUseOriginal(buffer,MAX_EDGE))return null;}
  catch{return null;}
  return {url:ref,bytes:buffer.length};
}
async function prepare(dataDir,ref,{signal}={}){
  checkAbort(signal);if(!ref)return null;
  const found=cached(dataDir,ref);if(found)return found;
  const identity=(dataDir||'inline')+':'+key(ref);
  if(pending.has(identity)){const result=await pending.get(identity);checkAbort(signal);return result;}
  const operation=(async()=>{
    let buffer,converted;
    try{buffer=sourceBytes(dataDir,ref);converted=await ImageProcessor.prepareModelImage(buffer,{maxEdge:MAX_EDGE,maxBytes:MAX_BYTES,allowMontage:true});}catch(error){if(error.code==='MEDIA_UNAVAILABLE'||error.code==='IMAGE_PROCESSING_UNAVAILABLE')throw error;throw Object.assign(new Error('图片无法解码或像素过大，请换一张可正常打开的图片'),{status:422,code:'MODEL_IMAGE_INVALID',cause:error});}
    const url=Media.isMediaUrl(ref)&&converted.buffer.equals(buffer)?ref:Media.saveImage(dataDir,converted.buffer);
    const record={version:VERSION,sourceKey:key(ref),url,sourceBytes:buffer.length,bytes:converted.buffer.length,width:converted.width,height:converted.height,montage:converted.montage};
    if(dataDir){const file=manifestPath(dataDir,ref),dir=path.dirname(file);fs.mkdirSync(dir,{recursive:true});if(fs.lstatSync(dir).isSymbolicLink())throw Error('Invalid model image cache directory');const temporary=file+'.'+crypto.randomBytes(6).toString('hex')+'.tmp';fs.writeFileSync(temporary,JSON.stringify(record),{flag:'wx'});fs.renameSync(temporary,file);}
    return record;
  })();pending.set(identity,operation);
  try{const result=await operation;checkAbort(signal);return result;}finally{pending.delete(identity);}
}
async function prepareReferences(dataDir,references,{signal,skipMissing=false}={}){const copies=new Map();for(const ref of new Set(references.filter(Boolean))){checkAbort(signal);if(skipMissing&&!available(dataDir,ref))continue;copies.set(ref,await prepare(dataDir,ref,{signal}));}return copies;}
async function prepareMessageParts(messages,{signal}={}){
  const seen=new Map();
  for(const message of messages)for(const part of Array.isArray(message.content)?[...message.content]:[]){
    if(part.type!=='image_url'||!/^data:image\//i.test(part.image_url?.url||''))continue;
    const source=part.image_url.url;checkAbort(signal);
    if(!seen.has(source)){
      const buffer=Media.decodeImageInput(source).buffer;let direct=false;
      if(buffer.length<MAX_BYTES){
        try{direct=await ImageProcessor.canUseOriginal(buffer,MAX_EDGE);}
        catch(error){throw Object.assign(new Error('图片无法解码，请重新上传可正常打开的图片'),{status:422,code:'MODEL_IMAGE_INVALID',cause:error});}
      }
      seen.set(source,direct?{url:source,montage:false}:await prepare(undefined,source,{signal}));
    }
    const prepared=seen.get(source);part.image_url.url=prepared.url;
    if(prepared.montage)message.content.splice(message.content.indexOf(part),0,{type:'text',text:MONTAGE_NOTICE});
  }
  checkAbort(signal);return messages;
}
function cleanupCache(dataDir,{now=Date.now(),maxAgeMs=30*86400000,maxFiles=500}={}){
  if(!dataDir)return {removed:0};
  const dir=path.join(path.resolve(dataDir),'model-images');
  const st=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!st||st.isSymbolicLink()||!st.isDirectory())return {removed:0};
  let removed=0;
  const kept=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isFile())continue;
    const file=path.join(dir,entry.name);
    const info=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!info?.isFile())continue;
    if(entry.name.endsWith('.tmp')){
      if(now-info.mtimeMs>3600000){try{fs.unlinkSync(file);removed++;}catch{}}
      continue;
    }
    if(!entry.name.endsWith('.json'))continue;
    let drop=info.mtimeMs<now-maxAgeMs;
    if(!drop){
      let raw;
      try{raw=fs.readFileSync(file,'utf8');}
      catch(error){if(error?.code==='ENOENT')continue;continue;}
      try{
        const record=JSON.parse(raw);
        if(!Media.isMediaUrl(record?.url)||!Media.describeMediaFile(dataDir,record.url.slice('/api/media/'.length)))drop=true;
      }catch(error){if(error instanceof SyntaxError)drop=true;}
    }
    if(drop){try{fs.unlinkSync(file);removed++;}catch{}}
    else kept.push({file,mtimeMs:info.mtimeMs});
  }
  if(kept.length>maxFiles){
    kept.sort((a,b)=>a.mtimeMs-b.mtimeMs);
    for(const item of kept.slice(0,kept.length-maxFiles)){
      try{fs.unlinkSync(item.file);removed++;}catch{}
    }
  }
  return {removed};
}
module.exports={originalSticker,prepare,prepareReferences,prepareMessageParts,cached,available,cleanupCache,MAX_EDGE,MAX_BYTES,VERSION,MONTAGE_NOTICE};
