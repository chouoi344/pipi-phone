'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const batchBytes=256*1024;
const {MAX_RESTORE_BYTES:maxStateBytes,MAX_RESTORE_MESSAGES:maxMessages}=require('./state.cjs');
const invalid=()=>{throw new SyntaxError('备份资料不是有效 JSON');};
const limit=message=>{throw Object.assign(new Error(message),{status:413,code:'LIMIT'});};

// Index large arrays in the verified, private staging file. This scanner
// only finds boundaries. JSON.parse still checks the envelope and every batch,
// including commas, quotes, escapes and nested objects inside the records.
async function indexArrays(file,signal,wrapped,manifest=false){
  const base=wrapped?1:0;
  const ranges=[],stack=[];
  let offset=0,quoted=false,escaped=false,token='',name='',parent='',range=null;
  for await(const chunk of fs.createReadStream(file,{signal,highWaterMark:batchBytes})){
    for(let i=0;i<chunk.length;i++){
      const byte=chunk[i],at=offset+i,depth=stack.length;
      if(quoted){
        if(escaped){escaped=false;continue;}
        if(byte===92){escaped=true;token='!';}
        else if(byte===34)quoted=false;
        else if(depth<=(manifest?1:2+base)&&token.length<16)token+=String.fromCharCode(byte);
        continue;
      }
      if(byte===34){quoted=true;token='';continue;}
      if(byte===58&&depth<=2+base){name=token;continue;}
      if(byte===123||byte===91){
        if(depth===1+base)parent=name;
        const media=wrapped&&depth===2&&byte===123&&name==='media';
        if(media){
          if(ranges.some(r=>r.name==='media'))invalid();
          range={name,start:at,from:at+1,parts:[],marker:crypto.randomUUID(),depth:depth+1};
          ranges.push(range);
        }
        const indexed=manifest?depth===1&&(name==='media'||name==='unavailableMedia'):
          depth===2+base&&((parent==='state'&&name==='messages')||((parent==='memory'||parent==='livingMemory')&&(name==='cards'||name==='profiles')));
        if(byte===91&&indexed){
          if(ranges.some(r=>r.name===name))invalid();
          range={name,parent,depth:depth+1,start:at,from:at+1,parts:[],marker:crypto.randomUUID()};
          ranges.push(range);
        }
        name='';
        stack.push(byte===123?125:93);
        if(stack.length>1024)invalid();
      }else if(byte===93||byte===125){
        if(stack.pop()!==byte)invalid();
        if(range&&depth===range.depth){
          range.parts.push([range.from,at]);range.end=at+1;range=null;
        }
      }else if(byte===44&&range&&depth===range.depth&&(wrapped&&range.name==='media'||at-range.from>=batchBytes)){
        range.parts.push([range.from,at]);range.from=at+1;
      }
    }
    offset+=chunk.length;
  }
  if(quoted||range||stack.length)invalid();
  return ranges;
}
function readPart(fd,start,end){
  if(end-start>maxStateBytes)limit('备份单段资料超过 128 MB');
  const part=Buffer.allocUnsafe(end-start);
  for(let i=0;i<part.length;){
    const n=fs.readSync(fd,part,i,part.length-i,start+i);
    if(!n)invalid();
    i+=n;
  }
  return part.toString('utf8');
}
function* rows(file,range){
  const fd=fs.openSync(file,'r');
  try{
    for(const [from,to] of range.parts){
      const batch=JSON.parse('['+readPart(fd,from,to)+']');
      if(!batch.length&&range.parts.length>1)invalid();
      yield* batch;
    }
  }finally{fs.closeSync(fd);}
}
// A legacy JSON export carries base64 in an object. Decode one entry at a
// time from disk and reject repeated keys before they can shadow each other.
function* mediaRows(file,range){
  const fd=fs.openSync(file,'r'),seen=new Set();
  try{
    for(const [from,to] of range.parts){
      const part=readPart(fd,from,to);
      if(!part.trim()&&range.parts.length===1)return;
      const entries=Object.entries(JSON.parse('{'+part+'}'));
      if(entries.length!==1||seen.has(entries[0][0].toLowerCase()))invalid();
      seen.add(entries[0][0].toLowerCase());
      yield entries[0];
    }
  }finally{fs.closeSync(fd);}
}
function envelope(file,size,ranges,maximum){
  if(size-ranges.reduce((n,r)=>n+r.end-r.start,0)>maximum)limit(maximum===maxStateBytes?'备份附加资料超过 128 MB':'备份清单附加资料过大');
  let text='',offset=0;
  const fd=fs.openSync(file,'r');
  try{
    for(const r of ranges){
      text+=readPart(fd,offset,r.start)+JSON.stringify(r.marker);
      offset=r.end;
    }
    text+=readPart(fd,offset,size);
  }finally{fs.closeSync(fd);}
  return JSON.parse(text);
}
// Standard v1 manifests are JSON objects. Keep their two unbounded arrays
// on disk and bound even a single malformed row before allocating a buffer.
async function readManifest(file,size,signal){
  const ranges=await indexArrays(file,signal,false,true);
  const result=envelope(file,size,ranges,4*batchBytes);
  for(const range of ranges){
    if(result?.[range.name]!==range.marker)invalid();
    if(range.parts.some(([a,b])=>b-a>4*batchBytes))limit('备份清单单段过大');
    result[range.name]={[Symbol.iterator]:()=>rows(file,range)};
  }
  return result;
}
async function read(file,size,signal,wrapped=false){
  if(!wrapped&&size<=batchBytes)return JSON.parse(await fs.promises.readFile(file,{encoding:'utf8',signal}));
  const ranges=await indexArrays(file,signal,wrapped);
  const result=envelope(file,size,ranges,maxStateBytes),payload=wrapped?result?.backup:result;
  for(const r of ranges){
    if(r.name==='media'){
      if(payload?.media!==r.marker)invalid();
      payload.media={};
      Object.defineProperty(payload.media,Symbol.for('pipi.mediaRows'),{value:()=>mediaRows(file,r)});
      continue;
    }
    const owner=payload?.[r.parent];
    if(owner?.[r.name]!==r.marker)invalid();
    owner[r.name]=[];
    if(r.name==='messages'){
      let bytes=0;
      for(const message of rows(file,r)){
        if(owner.messages.length>=maxMessages)limit('备份消息超过恢复上限（200,000条）');
        bytes+=Buffer.byteLength(JSON.stringify(message));
        if(bytes>maxStateBytes)limit('备份资料超过恢复上限（128 MB）');
        owner.messages.push(message);
      }
    }else{
      // A non-JSON symbol cannot be supplied by an archive. Validate and write
      // memory batches directly from the same staged file before committing.
      const key=r.name==='cards'?'pipi.restoreCards':'pipi.restoreProfiles';
      Object.defineProperty(owner,Symbol.for(key),{value:()=>rows(file,r)});
    }
  }
  return result;
}
module.exports={read,readManifest};
