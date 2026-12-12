// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// One inline attachment per exchange. 8 MiB leaves room for base64, the
// transcript and protocol fields under the existing 16 MiB request limit.
const crypto=require('node:crypto');
const Media=require('./media-store.cjs');
const S=require('./state.cjs');
const limit=8*1024*1024;
const supported=m=>m.type==='image'||m.type==='voice'||m.type==='text'&&Boolean(m.meta?.image);
function encode(dataDir,m){
  try{return readAttachment(dataDir,m);}
  catch(e){
    if(['ENOENT','EACCES','EISDIR','EPERM','EBUSY'].includes(e.code)||[400,413,422].includes(e.status))return null;
    throw e;
  }
}
function readAttachment(dataDir,m){
  if(m.meta?.expired)return null;
  const voice=m.type==='voice',ref=voice?m.meta?.audio:m.type==='image'?m.content:m.meta?.image;
  if(!ref)return null;
  // Inspect size before loading the original. Never send local handles, the
  // model's private reference images, a sticker library or the rest of meta.
  if(ref.startsWith('/api/media/')){
    const file=Media.describeMediaFile(dataDir,ref.slice('/api/media/'.length));
    if(!file||file.size>limit)return null;
  }
  const file=voice?Media.resolveAudioBytes(dataDir,ref):Media.resolveImageBytes(dataDir,ref);
  if(!file||file.buffer.length>limit)return null;
  if(ref.startsWith('/api/media/')){
    const hash=crypto.createHash('sha256').update(file.buffer).digest('hex');
    if(!ref.startsWith('/api/media/'+hash+'.'))return null;
  }
  if(voice?!Media.sniffAudio(file.buffer):!Media.sniffImage(file.buffer))return null;
  const attachment={type:m.type,data:file.dataUrl};
  if(voice){
    const {durationMs,transcript,contentEmotion,voiceEmotion}=m.meta;
    if(!Number.isInteger(durationMs)||durationMs<1||durationMs>600000)return null;
    Object.assign(attachment,{durationMs,transcript,contentEmotion,voiceEmotion});
  }else if(m.meta?.caption)attachment.caption=m.meta.caption;
  return attachment;
}
function decode(row,attachment,invalid){
  const {type,data}=attachment||{};
  if(!['image','voice','text'].includes(type)||typeof data!=='string'||data.length>Math.ceil(limit/3)*4+120)invalid();
  row.type=type;
  const meta={...row.meta};
  // The receiving side validates the byte signature before Media.externalize
  // writes a content-addressed local file inside the normal mutation path.
  if(type==='voice'){
    if(!/^data:audio\//i.test(data))invalid();
    Media.decodeAudioInput(data);
    meta.audio=S.audio(data);
    meta.durationMs=S.integer(attachment.durationMs,1,600000);
    for(const k of ['transcript','contentEmotion','voiceEmotion']){
      if(attachment[k]!==undefined)meta[k]=S.text(attachment[k],k==='transcript'?100000:200);
    }
  }else{
    if(!/^data:image\//i.test(data))invalid();
    Media.decodeImageInput(data,{maxBytes:limit});
    if(type==='image')row.content=data;
    else meta.image=data;
    if(attachment.caption!==undefined)meta.caption=S.text(attachment.caption,60000);
  }
  if(Object.keys(meta).length)row.meta=meta;
}
module.exports={supported,encode,decode};
