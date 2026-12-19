'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {isDeepStrictEqual}=require('node:util');

const memoryPath=dir=>path.resolve(dir,'memory.sqlite');
const sidecars=file=>['-wal','-shm','-journal'].filter(ext=>fs.lstatSync(file+ext,{throwIfNoEntry:false}));
function checkFile(file){
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(stat&&!stat.isFile())throw Error('记忆库路径不是普通文件');
  for(const ext of sidecars(file)){
    if(!stat)throw Error('发现孤立的记忆库 WAL/SHM 或事务日志');
    if(!fs.lstatSync(file+ext).isFile())throw Error('记忆库日志不是普通文件');
  }
  return Boolean(stat);
}

function checkTables(db){
  for(const table of ['lm_memories','lm_profiles']){
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table))throw Error('记忆库缺少表 '+table);
  }
}
function inspect(file,run){
  if(!fs.statSync(file).size)throw Error('记忆库文件为空');
  const db=new DatabaseSync(file);
  try{
    // Open WAL in normal mode first so SQLite consumes the existing SHM
    // index and removes it on close. Exclusive WAL can bypass that file.
    db.exec('PRAGMA busy_timeout=0');
    if(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy)throw Error('记忆库被占用，无法完成检查点');
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE');
    const result=db.prepare('PRAGMA integrity_check').get();
    if(result.integrity_check!=='ok')throw Error('记忆库完整性检查失败');
    checkTables(db);
    run?.(db);
    db.exec('COMMIT');
  }finally{db.close();}
  if(sidecars(file).length)throw Error('记忆库仍有活动日志，请关闭其他实例');
}

// Compare actual values in key order, including vectors and source records.
// Iterate instead of materializing a second copy of the database in JS.
function verify(source,target){
  inspect(source,a=>inspect(target,b=>{
    const schema=db=>db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    const objects=schema(a);
    if(!isDeepStrictEqual(objects,schema(b)))throw Error('新旧记忆库结构冲突，未覆盖');
    for(const {type,name} of objects){
      if(type!=='table')continue;
      const table='"'+name.replaceAll('"','""')+'"';
      const key=name==='lm_memories'?'id':name==='lm_profiles'?'role_id':'rowid';
      const count=db=>db.prepare('SELECT count(*) n FROM '+table).get().n;
      const rows=db=>db.prepare('SELECT * FROM '+table+' ORDER BY '+key).iterate();
      const mismatch=()=>{throw Error('新旧记忆库内容冲突，未覆盖 '+table);};
      if(count(a)!==count(b))mismatch();
      const right=rows(b);
      try{for(const row of rows(a))if(!isDeepStrictEqual(row,right.next().value))mismatch();}
      finally{right.return?.();}
    }
  }));
}

// A small permanent SQLite guard supplies a crash-released process lock and
// durable phase transitions. Never unlink the lock inode under a contender.
// After COMPLETE a missing target cannot silently resurrect an older copy.
const EMPTY=0,COPYING=1,VERIFIED=2,COMPLETE=3;
function openMemoryDatabase(dir,initialize){
  fs.mkdirSync(dir,{recursive:true});
  const target=memoryPath(dir),source=path.resolve(dir,'livingmemory.sqlite');
  const stage=target+'.migrating',guard=new DatabaseSync(target+'.guard');
  let db;
  try{
    guard.exec('PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT');
    let phase=guard.prepare('PRAGMA user_version').get().user_version;
    const mark=value=>{guard.exec('PRAGMA user_version='+value);phase=value;};
    const old=checkFile(source),current=checkFile(target),staged=checkFile(stage);
    if(phase<EMPTY||phase>COMPLETE)throw Error('未知记忆库迁移阶段');
    if(!current&&phase===COMPLETE)throw Error('新版记忆库缺失，禁止回退或新建空库');
    if(staged&&phase!==COPYING&&phase!==VERIFIED)throw Error('存在未标记的记忆库暂存文件');
    if(!current&&!old&&phase!==EMPTY)throw Error('迁移源文件缺失');
    if(staged&&sidecars(stage).length)inspect(stage);
    if(old){
      if(current){
        verify(source,target);
        if(staged)fs.unlinkSync(stage);
      }else{
        inspect(source);
        if(phase!==VERIFIED||!staged){
          mark(COPYING);
          if(staged)fs.unlinkSync(stage);
          fs.copyFileSync(source,stage,fs.constants.COPYFILE_EXCL);
          const fd=fs.openSync(stage,'r+');
          try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
        }
        verify(source,stage);
        mark(VERIFIED);
        // Publish atomically without rename's replace-existing semantics.
        fs.linkSync(stage,target);
        fs.unlinkSync(stage);
      }
      // Make the new directory entry durable before retiring the old name.
      if(process.platform!=='win32'){
        const fd=fs.openSync(dir,'r');
        try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      }
      mark(COMPLETE);
      fs.unlinkSync(source);
    }else if(current){
      if(staged)throw Error('记忆库迁移暂存文件缺少对应源库');
      if(!fs.statSync(target).size)throw Error('新版记忆库文件为空');
    }
    db=new DatabaseSync(target);
    if(current)checkTables(db);
    initialize(db);
    if(phase!==COMPLETE)mark(COMPLETE);
    return db;
  }catch(error){
    db?.close();
    throw Object.assign(Error('记忆库打开或迁移失败，已停止：'+error.message,{cause:error}),{code:'MEMORY_DATABASE_UNSAFE'});
  }finally{guard.close();}
}
module.exports={memoryPath,openMemoryDatabase};
