// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const logger=require('./log.cjs').forModule('media-retention');
const fs=require('node:fs'),path=require('node:path');
const {isMediaUrl}=require('./media-store.cjs');
const day=86400000;
const retentionChoices=[7,30,90,'forever'];
const mediaFilename=/^[a-f0-9]{32,64}\.(?:png|jpg|jpeg|webp|gif|webm|ogg|mp3|m4a|mp4|wav|aac|flac)$/i;
// Only synchronous atomic writes use this name. Upload files lack an
// immutable destination and may still be open. Never infer ownership by age.
const temporaryMedia=/^\.([a-f0-9]{64}\.(?:png|jpe?g|webp|gif|webm|ogg|mp3|m4a|mp4|wav|aac|flac))\.[a-f0-9]{12}\.tmp$/;
const mediaAddress=/\/api\/media\/([a-f0-9]{32,64}\.(?:png|jpg|jpeg|webp|gif|webm|ogg|mp3|m4a|mp4|wav|aac|flac))(?![\w.])/gi;

function mediaReferences(...sources){
  const references=new Map(),pending=sources.filter(Boolean);
  function add(name){const key=name.toLowerCase();references.set(key,(references.get(key)||0)+1);}
  while(pending.length){
    const row=pending.pop();
    for(const value of Object.values(row)){
      if(value&&typeof value==='object'){pending.push(value);continue;}
      if(typeof value!=='string')continue;
      if(mediaFilename.test(value))add(value);
      else for(const match of value.matchAll(mediaAddress))add(match[1]);
    }
  }
  return references;
}

function attachments(message){
  const meta=message.meta||{};
  if(message.status==='pending'||meta.expired||meta.stickerId)return null;
  const image=message.type==='image'?message.content:meta.image;
  if(image)return {kind:'image',files:[image,meta.modelImage,meta.audio].filter(Boolean),hasAudio:Boolean(meta.audio)};
  if(meta.audio)return {kind:'voice',files:[meta.audio]};
  return null;
}

function* chatRows(messages){
  function* rows(message,owner,id){
    yield {message,id,ownerId:owner.id,createdAt:owner.createdAt,roleId:owner.roleId,pending:owner.status==='pending'};
    if(message.type==='forward'&&message.meta?.entries){
      let index=0;
      for(const entry of message.meta.entries)yield* rows(entry,owner,id+':'+index++);
    }
  }
  for(const message of messages)yield* rows(message,message,message.id);
}

// A forwarded snapshot can legitimately have no messageId. Only an explicit
// tombstone makes the snapshot invisible; the containing bubble stays intact.
function hiddenPhotoFields(quote){
  if(!quote||quote.messageId!==undefined||!['deleted','recalled'].includes(quote.unavailable))return;
  if(!['image','text'].includes(quote.type)||quote.audio||quote.expired?.kind==='voice')return;
  const fields=['image','modelImage','thumb'].filter(key=>quote[key]);
  // Older snapshots may keep the original in content instead of image.
  if(quote.type==='image'&&(isMediaUrl(quote.content)||/^data:image\//i.test(quote.content)))fields.push('content');
  if(fields.length)return fields;
}
const quoteKey=(ownerId,id)=>JSON.stringify(['quote',ownerId,id]);

function candidates(state,{days,startedAt,now}){
  if(days==='forever')return [];
  const cutoff=now-days*day;
  const list=[];
  for(const {message,id,ownerId,createdAt,roleId,pending} of chatRows(state.messages)){
    if(pending||Math.max(createdAt,startedAt)>cutoff)continue;
    const media=attachments(message);
    if(media)list.push({id,roleId,createdAt,...media});
    const quote=message.meta?.quote,fields=hiddenPhotoFields(quote);
    if(fields)list.push({id:quoteKey(ownerId,id),roleId,createdAt,kind:'image',files:fields.map(key=>quote[key]),hiddenQuote:true});
  }
  return list.sort((left,right)=>left.createdAt-right.createdAt);
}

function storedFilename(ref){
  if(typeof ref!=='string'||!ref.startsWith('/api/media/'))return null;
  const filename=ref.slice('/api/media/'.length);
  return mediaFilename.test(filename)?filename.toLowerCase():null;
}

function affected(items,bytesFor){
  const result={images:0,voices:0,bytes:0},seen=new Set();
  for(const item of items){
    if(item.kind==='image')result.images++;
    if(item.kind==='voice'||item.hasAudio)result.voices++;
    for(const file of item.files){
      if(seen.has(file))continue;
      seen.add(file);
      result.bytes+=bytesFor(file);
    }
  }
  return result;
}

function rolePhotoKey(roleId,image){return `${roleId}\0${image}`;}

function referencedRoleMedia(state,list,rows,chatMeta=new Set()){
  const possible=new Set(rows.flatMap(item=>[item.id,item.photoId]).filter(Boolean));
  const retained=new Set(),pending=[state];
  if(!possible.size)return retained;
  while(pending.length){
    const row=pending.pop();
    for(const [key,value] of Object.entries(row)){
      if(value===list||key==='mediaId'&&chatMeta.has(row))continue;
      if(value&&typeof value==='object')pending.push(value);
      else if(typeof value==='string'&&possible.has(value))retained.add(value);
    }
  }
  return retained;
}

function expire(state,selected,now){
  const expired=new Map(),hidden=new Set();
  for(const item of selected){
    if(item.hiddenQuote)hidden.add(item.id);
    else expired.set(item.id,{kind:item.kind,at:now});
  }
  const roleMediaIds=new Set(),expiredPhotos=new Set(),activePhotos=new Set();
  if(!expired.size&&!hidden.size)return roleMediaIds;
  const sources=new Map(state.messages.filter(message=>expired.has(message.id)).map(message=>[message.id,message]));
  for(const {message,id,ownerId,roleId,pending} of chatRows(state.messages)){
    const marker=expired.get(id);
    if(marker){
      const meta=message.meta??={};
      if(meta.mediaId)roleMediaIds.add(meta.mediaId);
      if(marker.kind==='image')expiredPhotos.add(rolePhotoKey(roleId,message.type==='image'?message.content:meta.image));
      if(message.type==='image')message.content='';
      delete meta.image;
      delete meta.audio;
      delete meta.modelImage;
      delete meta.mediaId;
      meta.expired=marker;
    }else{
      const image=message.type==='image'?message.content:message.meta?.image;
      if(image)activePhotos.add(rolePhotoKey(roleId,image));
    }
    const quote=message.meta?.quote;
    if(hidden.size&&!pending&&quote&&hidden.has(quoteKey(ownerId,id))){
      const fields=hiddenPhotoFields(quote);
      if(fields){
        quote.expired??={kind:'image',at:now};
        for(const key of fields){
          if(key==='content')quote.content='';
          else delete quote[key];
        }
      }
    }
    if(quote&&expired.has(quote.messageId)&&sources.has(quote.messageId)){
      quote.expired=expired.get(quote.messageId);
      const original=sources.get(quote.messageId).meta||{};
      for(const field of ['thumb','caption','transcript','durationMs'])if(quote[field]===undefined&&original[field]!==undefined)quote[field]=original[field];
      if(quote.type==='image')quote.content='';
      delete quote.image;
      delete quote.audio;
      delete quote.modelImage;
    }
  }
  for(const row of state.engine.data.actions?.roleMedia||[]){
    const key=rolePhotoKey(row.roleId,row.image);
    if(expiredPhotos.has(key)&&!activePhotos.has(key))roleMediaIds.add(row.id);
  }
  return roleMediaIds;
}

function pruneRoleMedia(state,cutoff,expiredIds){
  const actions=state.engine.data.actions,list=actions?.roleMedia;
  if(!list?.length)return;
  const discardable=list.filter(item=>item.createdAt<=cutoff||expiredIds.has(item.id));
  if(!discardable.length)return;
  const retained=referencedRoleMedia(state,list,discardable);
  const discardIds=new Set(discardable.filter(item=>!retained.has(item.id)&&!retained.has(item.photoId)).map(item=>item.id));
  actions.roleMedia=list.filter(item=>!discardIds.has(item.id));
}

function removableFiles(dataDir,references,now,temporary=false){
  const dir=path.join(dataDir,'media');
  const directory=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!directory)return [];
  if(!directory.isDirectory())throw new Error('媒体目录无效');
  const files=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isFile()||!(temporary?temporaryMedia:mediaFilename).test(entry.name)||references.has(entry.name.toLowerCase()))continue;
    const filename=path.join(dir,entry.name),stat=fs.lstatSync(filename,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.nlink!==1||stat.mtimeMs>now-day)continue;
    files.push({name:entry.name,path:filename,size:stat.size,mtimeMs:stat.mtimeMs,ino:stat.ino,dev:stat.dev});
  }
  return files;
}

function cleanOrphans(dataDir,references,now,log=logger.error){
  return removeChecked(removableFiles(dataDir,references,now),log);
}
function removeChecked(files,log){
  const removed={count:0,bytes:0};
  for(const file of files){
    const last=fs.lstatSync(file.path,{throwIfNoEntry:false});
    if(!last?.isFile()||last.nlink!==1||last.size!==file.size||last.mtimeMs!==file.mtimeMs||last.ino!==file.ino||last.dev!==file.dev)continue;
    try{fs.unlinkSync(file.path);}
    catch(error){
      if(error.code==='ENOENT')continue;
      if(error.code==='EBUSY'||error.code==='EPERM'){log('媒体文件正在使用，稍后再尝试清理',error);continue;}
      throw error;
    }
    removed.count++;
    removed.bytes+=file.size;
  }
  return removed;
}

// Pin both WAL views under a writer transaction until the final stat.
// Uncertain ownership, a busy checkpoint, an invalid store or a failed
// scan always leaves files in place. Never materialize the conversation.
function reconcileStartup(db,dataDir,now){
  const Memory=require('./engine/memory-store.cjs');
  const detach=Memory.attachBackup(db,dataDir);
  try{
    for(const schema of ['main','memory_backup']){
      const check=db.prepare('PRAGMA '+schema+'.wal_checkpoint(PASSIVE)').get();
      if(check.busy||check.log!==check.checkpointed)throw Error('资料库检查点未完成');
    }
    db.exec('BEGIN IMMEDIATE');
    try{
      for(const schema of ['main','memory_backup']){
        if(db.prepare('PRAGMA '+schema+'.quick_check').get().quick_check!=='ok'||
          db.prepare('PRAGMA '+schema+'.foreign_key_check').get())throw Error('资料库一致性检查失败');
      }
      const files=removableFiles(dataDir,new Set(),now,true);
      if(files.length){
        const candidates=new Map(files.map(file=>[file.name.slice(1,65),file]));
        const protect=value=>{
          if(typeof value==='string')for(const m of value.matchAll(/[a-f0-9]{64}/ig))candidates.delete(m[0].toLowerCase());
        };
        // Receipts and delivery queues can be embedded in engine JSON or
        // held separately (notably local_outbox). Include all regular text
        // columns, also on older schemas, without traversing FTS internals.
        const quote=id=>'"'+id.replaceAll('"','""')+'"';
        for(const {schema,name,type} of db.prepare('PRAGMA table_list').all()){
          if(type!=='table'||!['main','memory_backup'].includes(schema)||name.startsWith('sqlite_'))continue;
          const columns=db.prepare('PRAGMA '+schema+'.table_info('+quote(name)+')').all()
            .filter(col=>/TEXT|CHAR|CLOB|JSON|^$/i.test(col.type)&&col.name!=='search_text').map(col=>quote(col.name));
          if(!columns.length)continue;
          for(const row of db.prepare('SELECT '+columns.join(',')+' FROM '+schema+'.'+quote(name)).iterate()){
            for(const value of Object.values(row))protect(value);
          }
        }
        // The private provider spool may hold an unconsumed local URL.
        // Only match candidate hashes in memory. Never log signed links.
        const receipts=path.join(dataDir,'.image-receipts');
        if(fs.lstatSync(receipts,{throwIfNoEntry:false})){
          if(!fs.lstatSync(receipts).isDirectory())throw Error('回执目录无效');
          for(const token of fs.readdirSync(receipts)){
            const file=path.join(receipts,token),stat=fs.lstatSync(file);
            if(!stat.isFile()||stat.size>65536)throw Error('回执待核实');
            protect(token);protect(fs.readFileSync(file,'utf8'));
          }
        }
        // A restore can have staged a destination before committing a row.
        const staging=path.join(dataDir,'.streaming-backup');
        if(fs.lstatSync(staging,{throwIfNoEntry:false})){
          if(!fs.lstatSync(staging).isDirectory())throw Error('恢复目录无效');
          for(const dir of fs.readdirSync(staging,{withFileTypes:true})){
            if(!dir.isDirectory())continue;
            const base=path.join(staging,dir.name);
            for(const name of ['promote.json','promote.json.tmp']){
              const marker=path.join(base,name),stat=fs.lstatSync(marker,{throwIfNoEntry:false});
              if(!stat)continue;
              if(!stat.isFile()||stat.size>8388608)throw Error('恢复文件待核实');
              protect(fs.readFileSync(marker,'utf8'));
            }
            const media=path.join(base,'media'),stat=fs.lstatSync(media,{throwIfNoEntry:false});
            if(stat&&!stat.isDirectory())throw Error('恢复媒体目录无效');
            if(stat)for(const name of fs.readdirSync(media))protect(name);
          }
        }
        removeChecked(files.filter(file=>candidates.has(file.name.slice(1,65))),logger.error);
      }
      db.exec('COMMIT');
    }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
  }finally{detach();}
}

async function mediaUsage(dataDir){
  const dir=path.join(dataDir,'media');
  const directory=await fs.promises.lstat(dir).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(!directory)return 0;
  if(!directory.isDirectory())throw new Error('媒体目录无效');
  let bytes=0;
  for await(const entry of await fs.promises.opendir(dir)){
    if(!entry.isFile()||!mediaFilename.test(entry.name))continue;
    const file=await fs.promises.lstat(path.join(dir,entry.name)).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
    if(file?.isFile())bytes+=file.size;
  }
  return bytes;
}

module.exports={reconcileStartup,retentionChoices,attachments,candidates,affected,expire,pruneRoleMedia,mediaReferences,cleanOrphans,storedFilename,mediaUsage,day};
