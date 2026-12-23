'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {createHash}=require('node:crypto');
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
function inspect(file,run,requireTables=true){
  if(!fs.statSync(file).size)throw Error('记忆库文件为空');
  const db=new DatabaseSync(file);
  try{
    // Open WAL in normal mode first so SQLite consumes the existing SHM
    // index and removes it on close. Exclusive WAL can bypass that file.
    db.exec('PRAGMA busy_timeout=0');
    if(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy)throw Error('记忆库被占用，无法完成检查点');
    db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE');
    const result=db.prepare('PRAGMA integrity_check').get();
    if(result.integrity_check!=='ok')throw Object.assign(Error('记忆库完整性检查失败'),{code:'CORRUPT_TARGET'});
    if(requireTables)checkTables(db);
    run?.(db);
    db.exec('ROLLBACK');
  }finally{db.close();}
  if(sidecars(file).length)throw Error('记忆库仍有活动日志，请关闭其他实例');
}

// Hold a normal WAL reader until the writer is closed. Otherwise SQLite
// itself can unlink a legacy writer's WAL/SHM on last writable close.
function legacySnapshot(file,run){
  if(!fs.statSync(file).size)throw Error('记忆库文件为空');
  const db=new DatabaseSync(file);
  let reader;
  try{
    db.exec('PRAGMA busy_timeout=0');
    const version=()=>db.prepare('PRAGMA data_version').get().data_version;
    const before=version();
    if(db.prepare('PRAGMA journal_mode').get().journal_mode==='wal'){
      reader=new DatabaseSync(file,{readOnly:true});
      reader.exec('BEGIN; SELECT 1 FROM sqlite_schema LIMIT 1');
    }
    const checkpoint=db.prepare('PRAGMA wal_checkpoint(FULL)').get();
    if(checkpoint.busy||checkpoint.log!==checkpoint.checkpointed)throw Error('旧版记忆库被占用');
    db.exec('BEGIN EXCLUSIVE');
    if(before!==version())throw Error('旧版记忆库被占用');
    if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('旧版记忆库完整性检查失败');
    checkTables(db);
    return run?.(db);
  }finally{
    try{db.close();}finally{reader?.close();}
  }
}

// Compare actual values in key order, including vectors and source records.
// Iterate instead of materializing a second copy of the database in JS.
function compare(a,b){
    const schema=db=>db.prepare("SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
    const objects=schema(a);
    if(!isDeepStrictEqual(objects,schema(b)))throw Object.assign(Error('新旧记忆库结构冲突，未覆盖'),{code:'MEMORY_CONFLICT'});
    for(const {type,name} of objects){
      if(type!=='table')continue;
      const table='"'+name.replaceAll('"','""')+'"';
      const key=name==='lm_memories'?'id':name==='lm_profiles'?'role_id':'rowid';
      const count=db=>db.prepare('SELECT count(*) n FROM '+table).get().n;
      const rows=db=>db.prepare('SELECT * FROM '+table+' ORDER BY '+key).iterate();
      const mismatch=()=>{throw Object.assign(Error('新旧记忆库内容冲突，未覆盖 '+table),{code:'MEMORY_CONFLICT'});};
      if(count(a)!==count(b))mismatch();
      const right=rows(b);
      try{for(const row of rows(a))if(!isDeepStrictEqual(row,right.next().value))mismatch();}
      finally{right.return?.();}
    }
}

// A small permanent SQLite guard supplies a crash-released process lock and
// durable phase transitions. Never unlink the lock inode under a contender.
// After COMPLETE a missing target cannot silently resurrect an older copy.
const EMPTY=0,COPYING=1,VERIFIED=2,COMPLETE=3;
function syncFile(file,mode){
  const fd=fs.openSync(file,mode);
  try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}

function snapshotDigest(file){
  const fd=fs.openSync(file,'r'),hash=createHash('sha256'),buffer=Buffer.alloc(65536);
  let size=0;
  try{
    for(let n;(n=fs.readSync(fd,buffer,0,buffer.length,null))>0;){
      hash.update(buffer.subarray(0,n));
      size+=n;
    }
    return {size,sha256:hash.digest('hex')};
  }finally{fs.closeSync(fd);}
}
function sourceSnapshot(source,run){
  try{return legacySnapshot(source,run);}
  catch(error){
    if([5,6].includes(error.errcode&255)||/被占用|活动日志/.test(error.message))
      throw Object.assign(Error('旧版记忆库被占用，请关闭旧版本，下次启动将自动继续迁移。',{cause:error}),{code:'MEMORY_MIGRATION_DEFERRED'});
    throw error;
  }
}
// Only the guard owner writes this disposable copy. A damaged stage or
// journal must not prevent rebuilding it from the still-intact source.
function discardStage(stage){
  for(const ext of sidecars(stage))fs.unlinkSync(stage+ext);
  fs.unlinkSync(stage);
}
function verifiedSnapshot(guard,source,stage,phase,staged,mark){
  guard.exec('CREATE TABLE IF NOT EXISTS verified_stage(slot INTEGER PRIMARY KEY,size INTEGER NOT NULL,sha256 TEXT NOT NULL)');
  const saved=phase===VERIFIED&&staged&&guard.prepare('SELECT size,sha256 FROM verified_stage WHERE slot=1').get();
  if(saved&&isDeepStrictEqual({...saved},snapshotDigest(stage))){
    if(!sidecars(stage).length)return saved;
    // A read-only SQLite reader can leave an empty WAL and SHM.
    if(!sidecars(stage).some(ext=>ext!=='-shm'&&fs.statSync(stage+ext).size)){
      inspect(stage);
      if(isDeepStrictEqual({...saved},snapshotDigest(stage)))return saved;
    }
  }
  sourceSnapshot(source,original=>{
    // A pre-fingerprint guard has no proof of what was verified. Preserve a
    // differing, readable snapshot for inspection and allow the next retry.
    if(phase===VERIFIED&&staged&&!saved){
      try{inspect(stage,copy=>compare(original,copy));}
      catch(error){
        if(error.code==='MEMORY_CONFLICT'){
          fs.renameSync(stage,keptName(stage,'unverified'));
          throw error;
        }
        if(error.code!=='CORRUPT_TARGET'&&![11,26].includes(error.errcode&255)&&fs.statSync(stage).size)throw error;
      }
    }
    mark(COPYING);
    if(staged)discardStage(stage);
    fs.copyFileSync(source,stage,fs.constants.COPYFILE_EXCL);
    syncFile(stage,'r+');
    inspect(stage,copy=>compare(original,copy));
  });
  const digest=snapshotDigest(stage);
  if(process.platform!=='win32')syncFile(path.dirname(stage),'r');
  // Persist the digest first. A crash before the phase change still leaves
  // COPYING, which always discards the unfinished stage on the next open.
  guard.prepare('INSERT OR REPLACE INTO verified_stage VALUES(1,?,?)').run(digest.size,digest.sha256);
  mark(VERIFIED);
  return digest;
}

// A matching prefix may be a reservation or an interrupted copy.
function matchesPrefix(target,stage){
  const {size}=fs.statSync(target);
  if(size>fs.statSync(stage).size)return false;
  if(!size)return true;
  const a=fs.openSync(target,'r');
  try{
    const b=fs.openSync(stage,'r');
    try{
      const x=Buffer.alloc(65536),y=Buffer.alloc(x.length);
      for(let pos=0;pos<size;pos+=x.length){
        const n=Math.min(x.length,size-pos);
        if(fs.readSync(a,x,0,n,pos)!==n||fs.readSync(b,y,0,n,pos)!==n||
          !x.subarray(0,n).equals(y.subarray(0,n)))return false;
      }
      return true;
    }finally{fs.closeSync(b);}
  }finally{fs.closeSync(a);}
}
// The guard serializes all new-version publishers, including same-second retries.
function keptName(file,kind){
  const base=file+'.'+kind+'-'+new Date().toISOString().replace(/\D/g,'').slice(0,14);
  for(let i=0;;i++){
    const name=i?base+'-'+i:base;
    if(!fs.lstatSync(name,{throwIfNoEntry:false})&&!sidecars(name).length)return name;
  }
}
function fingerprint(source){
  const result=[];
  for(const ext of ['',...sidecars(source)]){
    const stat=fs.lstatSync(source+ext,{bigint:true});
    if(!stat.isFile())throw Error('旧版记忆库路径异常');
    // Reading a WAL may update SHM read marks without committing any data.
    result.push([ext,String(stat.ino),String(stat.size),ext==='-shm'?'':String(stat.mtimeNs)]);
  }
  return JSON.stringify(result);
}
function pruneArchives(guard,dir){
  // Only remove copies recorded by this guard. Never glob user files.
  for(const {id} of guard.prepare('SELECT id FROM legacy_archives ORDER BY seq DESC LIMIT -1 OFFSET 3').all()){
    if(!/^livingmemory\.sqlite\.superseded-\d+(-\d+)?$/.test(id))continue;
    const file=path.join(dir,id);
    if(checkFile(file)){
      if(sidecars(file).length)inspect(file);
      fs.unlinkSync(file);
    }
    guard.prepare('DELETE FROM legacy_archives WHERE id=?').run(id);
  }
}
function backupStatus(guard,source){
  const dir=path.dirname(source),temp=source+'.archiving';
  const conflict=!!guard.prepare("SELECT 1 FROM sqlite_schema WHERE name='legacy_conflict'").get();
  const pending={memoryBackupPending:true,...(conflict?{memoryConflict:true}:{})};
  try{
    if(!checkFile(source))return conflict?pending:{};
    guard.exec('CREATE TABLE IF NOT EXISTS legacy_archives(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,stamp TEXT)');
    let latest=guard.prepare('SELECT id,stamp FROM legacy_archives ORDER BY seq DESC LIMIT 1').get();
    if(latest&&!fs.existsSync(path.join(dir,latest.id))){
      guard.prepare('DELETE FROM legacy_archives WHERE id=?').run(latest.id);
      latest=null;
    }
    let id=latest?.id;
    let stamp=latest?.stamp;
    if(!latest||stamp!==fingerprint(source)){
      const name=keptName(source,'superseded');
      id=path.basename(name);
      if(checkFile(temp)){
        if(sidecars(temp).length)inspect(temp);
        fs.unlinkSync(temp);
      }
      stamp=legacySnapshot(source,original=>{
        const locked=fingerprint(source);
        fs.copyFileSync(source,temp,fs.constants.COPYFILE_EXCL);
        syncFile(temp,'r+');
        inspect(temp,copy=>compare(original,copy));
        return locked;
      });
      if(stamp!==fingerprint(source))return pending;
      // Record intent first. A missing file after interruption always retries.
      guard.prepare('INSERT INTO legacy_archives(id,stamp) VALUES(?,?)').run(id,stamp);
      try{
        fs.renameSync(temp,name);
        if(process.platform!=='win32')syncFile(dir,'r');
      }catch(error){
        if(!fs.existsSync(name))guard.prepare('DELETE FROM legacy_archives WHERE id=?').run(id);
        throw error;
      }
    }
    pruneArchives(guard,dir);
    if(stamp!==fingerprint(source))return pending;
    const another=guard.prepare('SELECT count(*) n FROM legacy_archives').get().n>1;
    return {memoryBackup:{id,another,conflict}};
  }catch{
    return pending;
  }
}
function openMemoryDatabase(dir,initialize,notify){
  fs.mkdirSync(dir,{recursive:true});
  const target=memoryPath(dir),source=path.resolve(dir,'livingmemory.sqlite');
  const stage=target+'.migrating';
  let db,guard;
  try{
    guard=new DatabaseSync(target+'.guard');
    guard.exec('PRAGMA synchronous=FULL; PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT');
    let phase=guard.prepare('PRAGMA user_version').get().user_version;
    const mark=value=>{guard.exec('PRAGMA user_version='+value);phase=value;};
    const completed=phase===COMPLETE,old=!completed&&checkFile(source),staged=checkFile(stage);
    let current=checkFile(target),conflict=false;
    if(phase<EMPTY||phase>COMPLETE)throw Error('未知记忆库迁移阶段');
    if(!current&&phase===COMPLETE)throw Error('新版记忆库缺失，禁止回退或新建空库');
    if(staged&&phase!==COPYING&&phase!==VERIFIED)throw Error('存在未标记的记忆库暂存文件');
    if(!old&&(phase===COPYING||phase===VERIFIED))throw Error('迁移源文件缺失');
    if(old){
      let resume=false;
      if(current){
        const logs=sidecars(target).length;
        if(!logs&&!fs.statSync(target).size)resume=true;
        else sourceSnapshot(source,original=>{
          try{inspect(target,db=>compare(original,db),false);}
          catch(error){
            if(error.code==='MEMORY_CONFLICT'){
              conflict=true;
              guard.exec('CREATE TABLE IF NOT EXISTS legacy_conflict (id INTEGER PRIMARY KEY)');
              return;
            }
            // BUSY, access failures and I/O errors do not prove corruption.
            if(logs||!(error.code==='CORRUPT_TARGET'||[11,26].includes(error.errcode&255)))throw error;
            const candidate=phase===VERIFIED&&staged?stage:source;
            if(fs.statSync(target).size<fs.statSync(candidate).size&&matchesPrefix(target,candidate))resume=true;
            else{
              fs.renameSync(target,keptName(target,'broken'));
              current=false;
            }
          }
        });
      }
      if(!current||resume){
        const digest=verifiedSnapshot(guard,source,stage,phase,staged,mark);
        // Android SELinux denies hard links. Reserve the name exclusively
        // under the guard, then atomically publish the whole verified file.
        if(!resume)fs.closeSync(fs.openSync(target,'wx',0o600));
        fs.renameSync(stage,target);
        if(!isDeepStrictEqual({...digest},snapshotDigest(target)))throw Error('发布后的记忆库指纹不符');
      }
      syncFile(target,'r+');
      if(current&&staged&&!resume)discardStage(stage);
      // Make the new entry durable before completing migration.
      if(process.platform!=='win32')syncFile(dir,'r');
      if(!conflict)mark(COMPLETE);
    }else if(current){
      if(staged)throw Error('记忆库迁移暂存文件缺少对应源库');
      if(!fs.statSync(target).size)throw Error('新版记忆库文件为空');
    }
    db=new DatabaseSync(target);
    if(current&&!conflict)checkTables(db);
    initialize(db);
    if(phase!==COMPLETE)mark(COMPLETE);
    const status=backupStatus(guard,source);
    notify?.(status);
    return db;
  }catch(error){
    db?.close();
    if(error.code==='MEMORY_MIGRATION_DEFERRED')throw error;
    throw Object.assign(Error('记忆库打开或迁移失败，已停止：'+error.message,{cause:error}),{code:'MEMORY_DATABASE_UNSAFE'});
  }finally{guard?.close();}
}
module.exports={memoryPath,openMemoryDatabase};
