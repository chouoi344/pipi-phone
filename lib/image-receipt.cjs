// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Models=require('./engine/models.cjs');
const Image=require('./provider-image.cjs');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
function binding(c){
  return hash(JSON.stringify([c.sourceId,c.id,c.baseUrl,c.model,c.sourceProtocol,c.imageProtocol,c.sourceKeyRevision]));
}
function file(dir,token){
  if(!dir||!/^[a-f0-9]{64}$/.test(token))throw Error('图片取回凭据无效');
  return path.join(dir,'.image-receipts',token);
}
// The state/backup/log contains a random handle only. Short-lived signed
// links stay in a private local spool, outside the media and export trees.
function remember(dir,c,record){
  const {phase,taskId,image,width,height,url}=record;
  const receipt={phase,binding:binding(c),at:Date.now()};
  if(phase==='submitting')return receipt;
  if(phase==='saved')return {...receipt,image,width,height};
  const value=phase==='poll'?taskId:url;
  if(!dir||typeof value!=='string'||value.length>16384)return {...receipt,phase:'unavailable'};
  const token=crypto.randomBytes(32).toString('hex'),name=file(dir,token);
  fs.mkdirSync(path.dirname(name),{recursive:true,mode:0o700});
  fs.writeFileSync(name,value,{flag:'wx',mode:0o600});
  return {...receipt,token};
}
function release(dir,receipt){
  if(!receipt?.token)return;
  try{fs.unlinkSync(file(dir,receipt.token));}catch{}
}
function purge(dir,data={}){
  if(!dir)return;
  const root=path.join(dir,'.image-receipts');
  if(!fs.lstatSync(root,{throwIfNoEntry:false})?.isDirectory())return;
  const retained=new Set();
  for(const run of Object.values(data.execution?.runs||{})){
    for(const job of run.momentJobs||[])if(job.imageReceipt?.token)retained.add(job.imageReceipt.token);
    for(const job of run.photoJobs||[])for(const shot of job.shots||[])if(shot?.token)retained.add(shot.token);
  }
  for(const records of Object.values(data.lifeMoments?.records||{}))
    for(const record of Object.values(records))if(record.imageReceipt?.token)retained.add(record.imageReceipt.token);
  for(const token of fs.readdirSync(root)){
    if(!/^[a-f0-9]{64}$/.test(token)||retained.has(token))continue;
    try{
      const stat=fs.lstatSync(file(dir,token));
      if(stat.isFile()&&stat.nlink===1&&stat.mtimeMs<Date.now()-86400000)release(dir,{token});
    }catch{}
  }
}
function resumable(job){
  return job.shots?.findIndex?.(r=>['download','poll','saved'].includes(r?.phase))??-1;
}
// This entry point cannot submit a generation request.
async function resume(s,receipt,{signal,dataDir,checkpoint}){
  const c=Models.resolve(s,'image');
  if(receipt.binding!==binding(c)||Date.now()-receipt.at>86400000)throw Error('图片取回凭据已过期');
  if(receipt.phase==='saved'){
    const media=require('./media-store.cjs');
    if(!media.isMediaUrl(receipt.image)||!media.describeMediaFile(dataDir,receipt.image.slice('/api/media/'.length)))throw Error('图片原件已失效');
    return {image:receipt.image,width:receipt.width,height:receipt.height};
  }
  if(!['poll','download'].includes(receipt.phase))throw Error('图片提交结果未知');
  const read=()=>fs.readFileSync(file(dataDir,receipt.token),'utf8');
  // Existing chat jobs may still carry an inline task ID.
  const record=receipt.phase==='poll'?{taskId:receipt.token?read():receipt.taskId}:{url:read()};
  let info;
  const image=await Image.timed(c,signal,active=>Image.collect(c,record,{signal:active,dataDir,checkpoint,onImageInfo:value=>{info=value;}}));
  return {image,...info};
}
module.exports={binding,remember,release,purge,resumable,resume};
