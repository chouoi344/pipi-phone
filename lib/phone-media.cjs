// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// One inline attachment per exchange. 8 MiB leaves room for base64, the
// transcript and protocol fields under the existing 16 MiB request limit.
const crypto=require('node:crypto');
const Media=require('./media-store.cjs');
const S=require('./state.cjs');
const Chunks=require('./phone-chunks.cjs');
const limit=8*1024*1024;
const supported=m=>m.type==='image'||m.type==='voice'||m.type==='text'&&Boolean(m.meta?.image||m.meta?.expired?.kind==='image');
function encode(dataDir,m,chunked=false){
  try{
    let result;
    if(chunked&&m.type!=='voice'&&!m.meta?.expired){
      const ref=m.type==='image'?m.content:m.meta?.image;
      if(Media.isMediaUrl(ref)){
        const name=ref.slice('/api/media/'.length);
        if(Media.describeMediaFile(dataDir,name)?.size>limit){
          // An oversized stale/truncated handle is still a legacy stub.
          try{result={attachment:{type:m.type,part:Chunks.filePart(dataDir,name),caption:m.meta?.caption}};}
          catch(error){if(error.code==='BACKUP_MEDIA')return {reason:'tooLarge'};throw error;}
        }
      }
    }
    result=result||readAttachment(dataDir,m);
    if(result.attachment&&m.meta?.stickerId&&m.type!=='voice'){
      result.attachment.sticker=true;
      if(m.meta.stickerSemantic)result.attachment.semantic=S.stickerSemantic(m.meta.stickerSemantic);
    }
    return result;
  }
  catch(e){
    if(['ENOENT','EACCES','EISDIR','EPERM','EBUSY'].includes(e.code))return {reason:'missing'};
    if([400,413,422].includes(e.status))return {reason:e.status===413?'tooLarge':'corrupt'};
    throw e;
  }
}
function stub(m,reason){
  const {caption,transcript,durationMs}=m.meta||{};
  return {type:m.type,reason,...(m.type==='voice'?{transcript,durationMs}:{caption})};
}
function decodeStub(row,value,invalid){
  if(!value||Object.keys(value).some(k=>!['type','reason','caption','transcript','durationMs'].includes(k))||
    !['image','text','voice'].includes(value.type)||!['tooLarge','missing','corrupt'].includes(value.reason))invalid();
  const voice=value.type==='voice';
  if(value.type==='image'&&row.content||voice&&value.caption!==undefined||!voice&&(value.transcript!==undefined||value.durationMs!==undefined))invalid();
  row.type=value.type;
  row.meta={...row.meta,expired:{kind:voice?'voice':'image',at:row.createdAt,reason:value.reason}};
  if(voice)row.meta.durationMs=S.integer(value.durationMs??1,1,600000);
  for(const key of ['caption','transcript'])if(value[key]!==undefined)row.meta[key]=S.text(value[key],key==='caption'?60000:100000);
}
function readAttachment(dataDir,m){
  if(m.meta?.expired)return {reason:m.meta.expired.reason||'missing'};
  const voice=m.type==='voice',ref=voice?m.meta?.audio:m.type==='image'?m.content:m.meta?.image;
  if(!ref)return {reason:'missing'};
  // Inspect size before loading the original. Never send local handles, the
  // model's private reference images, a sticker library or the rest of meta.
  if(ref.startsWith('/api/media/')){
    const file=Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length));
    if(!file)return {reason:'missing'};
    if(file.size>limit)return {reason:'tooLarge'};
  }
  const file=voice?Media.resolveAudioBytes(dataDir,ref):Media.resolveImageBytes(dataDir,ref);
  if(!file)return {reason:'missing'};
  if(file.buffer.length>limit)return {reason:'tooLarge'};
  if(ref.startsWith('/api/media/')){
    const hash=crypto.createHash('sha256').update(file.buffer).digest('hex');
    if(!ref.startsWith('/api/media/'+hash+'.'))return {reason:'corrupt'};
  }
  if(voice?!Media.sniffAudio(file.buffer):!Media.sniffImage(file.buffer))return {reason:'corrupt'};
  const attachment={type:m.type,data:file.dataUrl};
  if(voice){
    const {durationMs,transcript,contentEmotion,voiceEmotion}=m.meta;
    if(!Number.isInteger(durationMs)||durationMs<1||durationMs>600000)return {reason:'corrupt'};
    Object.assign(attachment,{durationMs,transcript,contentEmotion,voiceEmotion});
    if(m.sender==='assistant'&&m.meta.voiceUnread===true)attachment.voiceUnread=true;
  }else if(m.meta?.caption)attachment.caption=m.meta.caption;
  return {attachment};
}
function decode(row,attachment,invalid){
  const {type,data}=attachment||{};
  const local=attachment?.[Chunks.verified];
  if(!['image','voice','text'].includes(type)||(local?type==='voice'||data!==undefined||!Media.isMediaUrl(local):
    typeof data!=='string'||data.length>Math.ceil(limit/3)*4+120))invalid();
  row.type=type;
  const meta={...row.meta};
  // The receiving side validates the byte signature before Media.externalize
  // writes a content-addressed local file inside the normal mutation path.
  if(type==='voice'){
    if(!/^data:audio\//i.test(data))invalid();
    Media.decodeAudioInput(data);
    meta.audio=S.audio(data);
    meta.durationMs=S.integer(attachment.durationMs,1,600000);
    if(row.sender==='assistant'&&attachment.voiceUnread===true)meta.voiceUnread=true;
    for(const k of ['transcript','contentEmotion','voiceEmotion']){
      if(attachment[k]!==undefined)meta[k]=S.text(attachment[k],k==='transcript'?100000:200);
    }
  }else{
    if(!local){
      if(!/^data:image\//i.test(data))invalid();
      Media.decodeImageInput(data,{maxBytes:limit});
    }
    if(type==='image')row.content=local||data;
    else meta.image=local||data;
    if(attachment.sticker===true){
      meta.stickerId='sticker_'+S.stickerImageKey(local||data);
      if(attachment.semantic!==undefined)meta.stickerSemantic=S.stickerSemantic(attachment.semantic);
    }
    if(attachment.caption!==undefined)meta.caption=S.text(attachment.caption,60000);
  }
  if(Object.keys(meta).length)row.meta=meta;
}
module.exports={supported,encode,decode,stub,decodeStub};
