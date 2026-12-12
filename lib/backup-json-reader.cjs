'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const batchBytes=256*1024;
const {MAX_RESTORE_BYTES:maxStateBytes,MAX_RESTORE_MESSAGES:maxMessages}=require('./state.cjs');
const invalid=()=>{throw new SyntaxError('备份资料不是有效 JSON');};
const limit=message=>{throw Object.assign(new Error(message),{status:413,code:'LIMIT'});};

// Index large arrays in the verified, private staging file. This scanner
// only finds boundaries. JSON.parse still checks the envelope and every batch,
// including commas, quotes, escapes and nested objects inside the records.
async function indexArrays(file,signal){
  const ranges=[],stack=[];
  let offset=0,quoted=false,escaped=false,token='',name='',parent='',range=null;
  for await(const chunk of fs.createReadStream(file,{signal,highWaterMark:batchBytes})){
    for(let i=0;i<chunk.length;i++){
      const byte=chunk[i],at=offset+i,depth=stack.length;
      if(quoted){
        if(escaped){escaped=false;continue;}
        if(byte===92){escaped=true;token='!';}
        else if(byte===34)quoted=false;
        else if(depth<=2&&token.length<16)token+=String.fromCharCode(byte);
        continue;
      }
      if(byte===34){quoted=true;token='';continue;}
      if(byte===58&&depth<=2){name=token;continue;}
      if(byte===123||byte===91){
        if(depth===1)parent=name;
        if(byte===91&&depth===2&&((parent==='state'&&name==='messages')||(parent==='livingMemory'&&(name==='cards'||name==='profiles')))){
          if(ranges.some(r=>r.name===name))invalid();
          range={name,parent,start:at,from:at+1,parts:[],marker:crypto.randomUUID()};
          ranges.push(range);
        }
        name='';
        stack.push(byte===123?125:93);
        if(stack.length>1024)invalid();
      }else if(byte===93||byte===125){
        if(stack.pop()!==byte)invalid();
        if(range&&depth===3){
          range.parts.push([range.from,at]);range.end=at+1;range=null;
        }
      }else if(byte===44&&range&&depth===3&&at-range.from>=batchBytes){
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
async function read(file,size,signal){
  if(size<=batchBytes)return JSON.parse(await fs.promises.readFile(file,{encoding:'utf8',signal}));
  const ranges=await indexArrays(file,signal);
  if(size-ranges.reduce((n,r)=>n+r.end-r.start,0)>maxStateBytes)limit('备份附加资料超过 128 MB');
  let text='',offset=0;
  const fd=fs.openSync(file,'r');
  try{
    for(const r of ranges){
      text+=readPart(fd,offset,r.start)+JSON.stringify(r.marker);
      offset=r.end;
    }
    text+=readPart(fd,offset,size);
  }finally{fs.closeSync(fd);}
  const payload=JSON.parse(text);
  for(const r of ranges){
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
  return payload;
}
module.exports={read};
