// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const crypto=require('node:crypto'),fs=require('node:fs');
const Media=require('./media-store.cjs'),S=require('./state.cjs');
const stride=1024*1024,baseLimit=192*stride;
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
const token=()=>crypto.randomBytes(24).toString('hex');
function reject(){S.fail('配对分块校验失败，未切换资料',409,'PHONE_CHUNK');}
function validate(part,base=false){
  if(!part||!Number.isSafeInteger(part.size)||part.size<1||part.size>(base?baseLimit:Media.MAX_IMAGE_BYTES)||
    !/^[a-f0-9]{64}$/.test(part.sha256)||(!base&&!Media.SAFE_MEDIA_FILE_RE.test(part.name)))reject();
  return part;
}
function encode(bytes){return {body:bytes.toString('base64'),digest:hash(bytes)};}
function decode(frame,size){
  if(typeof frame.body!=='string'||frame.body.length!==Math.ceil(size/3)*4)reject();
  const bytes=Buffer.from(frame.body,'base64');
  if(bytes.length!==size||bytes.toString('base64')!==frame.body||hash(bytes)!==frame.digest)reject();
  return bytes;
}
function filePart(dataDir,name){
  const file=Media.readMediaFile(dataDir,name);
  if(!file)return null;
  return {name,size:file.buffer.length,sha256:Media.checkedImage(name,file.buffer)};
}
// Only a validated manifest authorizes a read. The client never supplies a path.
function create(dataDir){
  const tickets=new Map();
  function hold(owner,kind,record){
    for(const [id,item] of tickets)if(item.owner===owner&&item.kind===kind){clearTimeout(item.timer);tickets.delete(id);}
    if(tickets.size>=6)S.fail('请稍后重试配对',429,'BUSY');
    const id=token(),timer=setTimeout(()=>tickets.delete(id),10*60000);timer.unref();
    tickets.set(id,{...record,owner,kind,timer});return id;
  }
  function get(owner,id){
    const record=tickets.get(id);
    if(!record||record.owner!==owner)reject();
    record.timer.refresh();return record;
  }
  function snapshot(owner,backup,next){
    const files=[],missing=[];
    for(const name of Media.backupReferences(backup.state)){
      let part;
      try{part=filePart(dataDir,name);}catch(error){if(error.code!=='BACKUP_MEDIA')throw error;}
      if(part)files.push(part);else missing.push(name);
    }
    backup.unavailableMedia=missing;
    const bytes=Buffer.from(JSON.stringify({backup,files,next}));
    const base=validate({size:bytes.length,sha256:hash(bytes)},true);
    return {id:hold(owner,'snapshot',{bytes,files,next}),base};
  }
  function offer(owner,part){
    return hold(owner,'download',{files:[validate(part)]});
  }
  function handle(owner,data){
    const {op,id,file,index}=data;
    if(op==='begin'){
      const part=validate(data.part);
      if(!Media.SAFE_FILE_RE.test(part.name)||part.name.split('.')[0]!==part.sha256)reject();
      return {id:hold(owner,'upload',{part,chunks:[]})};
    }
    const t=get(owner,id);
    if(op==='done'){clearTimeout(t.timer);tickets.delete(id);return {};}
    if(!Number.isSafeInteger(index)||index<0)reject();
    const start=index*stride;
    if(op==='put'&&t.kind==='upload'){
      if(index>t.chunks.length||start>=t.part.size)reject();
      const bytes=decode(data,Math.min(stride,t.part.size-start));
      if(index===t.chunks.length)t.chunks.push(bytes);
      else if(!bytes.equals(t.chunks[index]))reject();
      return {id,index};
    }
    if(op!=='get'||!Number.isSafeInteger(file)||!t.files)reject();
    const part=t.files[file];
    let bytes;
    if(file===-1&&t.bytes)bytes=t.bytes.subarray(start,start+stride);
    else{
      if(!part||start>=part.size)reject();
      const src=Media.describeMediaFile(dataDir,part.name);
      if(!src||src.size!==part.size)reject();
      bytes=Buffer.alloc(Math.min(stride,src.size-start));
      const fd=fs.openSync(src.path,'r');
      try{if(fs.readSync(fd,bytes,0,bytes.length,start)!==bytes.length)reject();}
      finally{fs.closeSync(fd);}
    }
    if(!bytes.length)reject();
    return {id,file,index,...encode(bytes)};
  }
  function consume(owner,id){
    const t=get(owner,id);
    if(t.kind!=='upload'||t.chunks.length!==Math.ceil(t.part.size/stride))reject();
    const bytes=Buffer.concat(t.chunks);
    Media.installVerified(dataDir,t.part,bytes);
    clearTimeout(t.timer);tickets.delete(id);return '/api/media/'+t.part.name;
  }
  return {handle,consume,snapshot,offer,active:()=>tickets.size>0,close(){for(const t of tickets.values())clearTimeout(t.timer);tickets.clear();}};
}
function client(dataDir,request,signal,session){
  // Only incomplete media may survive a network interruption. The base
  // (which may contain provider secrets) never enters the resume file.
  // Re-pairing obtains a new manifest first, then verifies the whole file.
  const partial=require('node:path').join(dataDir,'.phone-media.resume');
  function resume(bytes,part){
    const stat=fs.lstatSync(partial,{throwIfNoEntry:false});
    if(!stat||!stat.isFile()||stat.size<128||stat.size>Media.MAX_IMAGE_BYTES+128)return 0;
    const saved=fs.readFileSync(partial),body=saved.subarray(128);
    fs.unlinkSync(partial);
    if(body.length>=part.size||body.length%stride||saved.toString('ascii',0,64)!==hash(session+part.sha256)||
      saved.toString('ascii',64,128)!==hash(body))return 0;
    body.copy(bytes);return body.length/stride;
  }
  async function call(data){
    // A lost response retries just this verified offset. Never retry a bad
    // frame or an authentication failure as a transport interruption.
    for(let retry=0;;retry++){
      try{return await request(data);}
      catch(error){
        if(error.status&&error.status!==429&&error.status<500||signal.aborted||retry>=3)throw error;
        await require('node:timers/promises').setTimeout(error.status===429?21000:250*2**retry,undefined,{signal});
      }
    }
  }
  async function pull(id,file,part){
    validate(part,file===-1);
    if(file!==-1){
      const existing=Media.readMediaFile(dataDir,part.name);
      if(existing&&existing.buffer.length===part.size&&hash(existing.buffer)===part.sha256)return;
    }
    const bytes=Buffer.alloc(part.size);
    const cache=Boolean(session&&file>=0&&part.size>stride);
    for(let index=cache?resume(bytes,part):0;index*stride<part.size;index++){
      let frame;
      try{frame=await call({op:'get',id,file,index});}
      catch(error){
        if(cache&&index&&!error.status){
          const prefix=bytes.subarray(0,index*stride);
          try{
            Media.checkSpace(dataDir,prefix.length+128);
            const fd=fs.openSync(partial,'wx',0o600);
            try{fs.writeFileSync(fd,hash(session+part.sha256)+hash(prefix));fs.writeFileSync(fd,prefix);}
            finally{fs.closeSync(fd);}
          }catch{/* Resuming is optional when storage is full. */}
        }
        throw error;
      }
      if(frame.id!==id||frame.file!==file||frame.index!==index)reject();
      decode(frame,Math.min(stride,part.size-index*stride)).copy(bytes,index*stride);
    }
    if(hash(bytes)!==part.sha256)reject();
    if(file===-1)return bytes;
    Media.installVerified(dataDir,part,bytes);
  }
  async function snapshot({id,base},next){
    const {backup,files,next:bound}=JSON.parse((await pull(id,-1,base)).toString());
    if(bound!==next||!Array.isArray(files))reject();
    const refs=Media.backupReferences(backup.state),seen=new Set();
    for(const [i,part] of files.entries()){
      if(!refs.has(part.name)||seen.has(part.name))reject();
      await pull(id,i,part);seen.add(part.name);
    }
    const missing=Media.missingNames(backup.state,backup.unavailableMedia,name=>seen.has(name));
    for(const name of refs)if(!seen.has(name)&&!missing.has(name))reject();
    await call({op:'done',id});
    return {backup,missing};
  }
  async function send(attachment){
    const part=validate(attachment.part),src=Media.readImageFile(dataDir,part.name);
    if(!src||src.size!==part.size||hash(src.buffer)!==part.sha256)reject();
    const {id}=await call({op:'begin',part});
    for(let index=0;index*stride<part.size;index++){
      const ack=await call({op:'put',id,index,...encode(src.buffer.subarray(index*stride,(index+1)*stride))});
      if(ack.id!==id||ack.index!==index)reject();
    }
    delete attachment.part;attachment.upload=id;
  }
  async function receive(attachment){
    if(!attachment?.part)return;
    const {ticket,part}=attachment;
    await pull(ticket,0,part);
    await call({op:'done',id:ticket});
    attachment[verified]='/api/media/'+part.name;
  }
  return {snapshot,send,receive};
}
const verified=Symbol('verified phone media');
module.exports={create,client,verified,filePart};
