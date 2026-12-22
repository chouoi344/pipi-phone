// SPDX-License-Identifier: MIT
'use strict';
const Media=require('../media-store.cjs');
const MediaThumbnails=require('../media-thumbnails.cjs');
const S=require('../state.cjs');
const fs=require('node:fs');
// A 2C2G server can hold only a few photos in memory at once. Extra
// uploads wait their turn instead of decoding several large pictures
// together and pushing the whole service into a restart.
const UPLOAD_ACTIVE_MAX=2,UPLOAD_QUEUE_MAX=8;
function uploadGate(){
  let active=0;const queue=[];
  const release=()=>{active--;const next=queue.shift();if(next){active++;next();}};
  return function acquire(){
    if(active<UPLOAD_ACTIVE_MAX){active++;return Promise.resolve(release);}
    if(queue.length>=UPLOAD_QUEUE_MAX)return Promise.reject(Object.assign(new Error('同时上传的图片较多，请稍后重试'),{status:503,code:'BUSY',retryAfter:3}));
    return new Promise(resolve=>queue.push(()=>resolve(release)));
  };
}
function create(services){
  const acquireUpload=uploadGate();
  const {
    Retention,androidSessionScope,assertWritable,authorized,cleanupKey,dataDir,digest,expireMedia,
    inspectImage,json,mediaBytes,mediaClock,mutate,read,recordCleanup,retentionStartedAt,
    stateResponse,storageView,
  }=services;
  async function getStorage(res){
    return json(res,200,storageView());
  }
  async function getMedia(req,res,u,p,auth){
    let file=Media.describeMediaFile(dataDir,p.slice('/api/media/'.length));
    if(!file)S.fail('媒体文件不存在',404,'NOT_FOUND');
    if(u.searchParams.has('thumb')){
      const size=Number(S.enumOf(u.searchParams.get('thumb'),['128','320','640']));
      file=await MediaThumbnails.get(dataDir,p,size)||file;
      if(!Media.describeMediaFile(dataDir,p.slice('/api/media/'.length)))S.fail('媒体文件不存在',404,'NOT_FOUND');
    }
    const headers={'Content-Type':file.mime,'Cache-Control':'private, max-age=31536000, immutable','Vary':'Cookie','X-Pipi-Media-Scope':androidSessionScope(auth.hash),'X-Content-Type-Options':'nosniff','ETag':file.etag,'Accept-Ranges':'bytes'};
    if(req.headers['if-none-match']===file.etag){res.writeHead(304,headers);res.end();return;}
    let start=0,end=file.size-1,status=200;
    const range=req.headers.range;
    if(range&&(!req.headers['if-range']||req.headers['if-range']===file.etag)){
      const match=range.match(/^bytes=(\d*)-(\d*)$/);
      if(match&&(match[1]||match[2])){
        if(match[1]){start=Number(match[1]);if(match[2])end=Math.min(end,Number(match[2]));}
        else start=Math.max(0,file.size-Number(match[2]));
      }
      if(!match||!match[1]&&!match[2]||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>end||start>=file.size||!match[1]&&Number(match[2])===0){
        res.writeHead(416,{...headers,'Cache-Control':'no-store','Content-Range':`bytes */${file.size}`,'Content-Length':0});res.end();return;
      }
      status=206;headers['Content-Range']=`bytes ${start}-${end}/${file.size}`;
    }
    res.writeHead(status,{...headers,'Content-Length':end-start+1});
    if(req.method==='HEAD'){res.end();return;}
    const stream=fs.createReadStream(file.path,{start,end});
    res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
  }
  async function uploadMediaUpload(req,res,admit){
    services.activeUploads++;
    let release;
    try{
      try{release=await acquireUpload();}catch(error){req.resume();throw error;}
      const media=await Media.receiveUpload(dataDir,req,admit);authorized(req,true);assertWritable();return json(res,200,media);
    }finally{services.activeUploads--;release?.();}
  }
  async function postStorageRetention(req,res,auth,b){
    const retention=b.retention;
    if(!Retention.retentionChoices.includes(retention))S.fail('请选择有效的保存时长');
    if(services.storageOperation)S.fail('资料正在备份或恢复，请稍后重试',409,'BUSY');
    const current=read(),before=current.settings.mediaRetentionDays,at=mediaClock();
    const shorter=retention!=='forever'&&(before==='forever'||retention<before);
    const items=shorter?Retention.candidates(current,{days:retention,startedAt:retentionStartedAt(),now:at}):[];
    const confirmationToken=shorter?digest(JSON.stringify([auth.hash,before,retention,items.map(item=>item.id)])):undefined;
    if(b.preview===true||shorter&&b.confirmationToken!==confirmationToken){
      return json(res,200,{requiresConfirmation:shorter,affected:Retention.affected(items,mediaBytes),confirmationToken});
    }
    const next=before===retention?current:mutate(state=>{
      state.settings.mediaRetentionDays=retention;
      if(shorter)expireMedia(state,items,retention,at);
    }).state;
    if(shorter)recordCleanup(cleanupKey,items,next,at);
    return json(res,200,stateResponse(req,next,{storage:storageView(next)}));
  }
  async function postStickersAnalyze(req,res,b){
    services.stickerQueue.enqueue(b);
    return json(res,200,stateResponse(req,read));
  }
  async function postMediaUpload(req,res,b){
    const url=S.image(b.image,false),release=await acquireUpload();
    let dimensions;
    try{dimensions=await inspectImage(url,true);}finally{release();}
    authorized(req,true);assertWritable();
    return json(res,200,{url,...dimensions});
  }
  return {
    getStorage,getMedia,uploadMediaUpload,postStorageRetention,postStickersAnalyze,postMediaUpload,
  };
}
module.exports={create};
