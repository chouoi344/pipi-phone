// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {memoryPath}=require('../lib/engine/memory-database.cjs');
const {DatabaseSync}=require('node:sqlite'),S=require('../lib/state.cjs'),Memory=require('../lib/engine/memory-store.cjs');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-restore-journal-')),filename=path.join(dir,'app.sqlite');
  let db=new DatabaseSync(filename);db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=50; CREATE TABLE app(json TEXT)');db.prepare('INSERT INTO app VALUES(?)').run('old-app');
  const state=S.initial();S.apply(state,'role.save',{name:'隔离好友'});const roleId=state.roles[0].id;
  const card=Memory.upsertCard(dir,state,roleId,{content:'旧记忆'});
  Memory.saveProfile(dir,state,roleId,{preferences:{饮食:['旧偏好']}});
  const snapshot=Memory.exportBackup(dir,state);snapshot.cards[0].content='新记忆';snapshot.profiles[0].preferences_json=JSON.stringify({饮食:['新偏好']});
  t.after(()=>{Memory.close(dir);db?.close();assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(dir).startsWith('pipi-restore-journal-'));fs.rmSync(dir,{recursive:true,force:true});});
  return {dir,filename,state,roleId,card,snapshot,get db(){return db;},closeDb(){db.close();db=null;}};
}
function mode(db,schema='main'){return db.prepare('PRAGMA '+schema+'.journal_mode').get().journal_mode;}
function attached(db){return db.prepare('PRAGMA database_list').all().some(row=>row.name==='memory_backup');}
function commit(f,{fail=false}={}){
  assert.equal(mode(f.db),'delete');assert.equal(mode(f.db,'memory_backup'),'delete');
  f.db.exec('BEGIN IMMEDIATE');
  try{
    Memory.restoreAttached(f.db,f.snapshot,f.state);f.db.prepare('UPDATE app SET json=?').run('new-app');
    if(fail)throw new Error('injected transaction failure');
    f.db.exec('COMMIT');return 'committed';
  }catch(error){f.db.exec('ROLLBACK');throw error;}
}

test('恢复关闭实际记忆缓存连接，以两库DELETE提交，随后恢复WAL并重新读取新资料',t=>{
  const f=fixture(t);
  assert.equal(Memory.withRestoreJournal(f.db,f.dir,()=>commit(f)),'committed');
  assert.equal(f.db.prepare('SELECT json FROM app').get().json,'new-app');assert.equal(mode(f.db),'wal');assert.equal(attached(f.db),false);
  assert.equal(Memory.getCard(f.dir,f.state,f.roleId,f.card.id).content,'新记忆');
  assert.deepEqual(Memory.getProfile(f.dir,f.state,f.roleId).preferences,{饮食:['新偏好']});
  const detach=Memory.attachBackup(f.db,f.dir);assert.equal(mode(f.db,'memory_backup'),'wal');detach();
});

test('恢复事务失败同时保留旧业务和旧记忆，清理后两库WAL仍能继续使用',t=>{
  const f=fixture(t);
  assert.throws(()=>Memory.withRestoreJournal(f.db,f.dir,()=>commit(f,{fail:true})),/injected transaction failure/);
  assert.equal(f.db.prepare('SELECT json FROM app').get().json,'old-app');assert.equal(mode(f.db),'wal');assert.equal(attached(f.db),false);
  assert.equal(Memory.getCard(f.dir,f.state,f.roleId,f.card.id).content,'旧记忆');assert.deepEqual(Memory.getProfile(f.dir,f.state,f.roleId).preferences,{饮食:['旧偏好']});
  assert.equal(Memory.withRestoreJournal(f.db,f.dir,()=>commit(f)),'committed');assert.equal(mode(f.db),'wal');
});

test('额外读连接阻止记忆库切换时不执行恢复，已切换的主库也恢复WAL',t=>{
  const f=fixture(t),reader=new DatabaseSync(path.join(f.dir,'memory.sqlite'));let commits=0;
  reader.exec('BEGIN');reader.prepare('SELECT * FROM lm_memories').all();
  try{
    assert.throws(()=>Memory.withRestoreJournal(f.db,f.dir,()=>{commits++;}),/检查点|locked|busy|原子事务/);
    assert.equal(commits,0);assert.equal(f.db.prepare('SELECT json FROM app').get().json,'old-app');assert.equal(mode(f.db),'wal');assert.equal(mode(reader),'wal');assert.equal(attached(f.db),false);
  }finally{reader.exec('ROLLBACK');reader.close();}
  assert.equal(Memory.getCard(f.dir,f.state,f.roleId,f.card.id).content,'旧记忆');
});

test('提交后两库WAL复位与detach分别报本机错误，均不改变成功结果或已提交内容',t=>{
  const f=fixture(t),errors=[],prepare=f.db.prepare.bind(f.db),exec=f.db.exec.bind(f.db);
  t.mock.method(console,'error',(...args)=>errors.push(args));
  t.mock.method(f.db,'prepare',(sql,...args)=>{if(/journal_mode=WAL$/.test(sql))throw new Error('injected WAL cleanup failure');return prepare(sql,...args);});
  t.mock.method(f.db,'exec',sql=>{if(sql==='DETACH DATABASE memory_backup')throw new Error('injected detach cleanup failure');return exec(sql);});
  assert.equal(Memory.withRestoreJournal(f.db,f.dir,()=>commit(f)),'committed');
  assert.equal(f.db.prepare('SELECT json FROM app').get().json,'new-app');assert.equal(errors.length,3);
  assert.match(errors[0][0],/main/);assert.match(errors[1][0],/memory_backup/);assert.match(errors[2][0],/分离/);
  f.closeDb();Memory.close(f.dir);
  const reopened=new DatabaseSync(f.filename);
  try{reopened.exec('PRAGMA journal_mode=WAL');assert.equal(mode(reopened),'wal');assert.equal(reopened.prepare('SELECT json FROM app').get().json,'new-app');}
  finally{reopened.close();}
  assert.equal(Memory.getCard(f.dir,f.state,f.roleId,f.card.id).content,'新记忆');assert.deepEqual(Memory.getProfile(f.dir,f.state,f.roleId).preferences,{饮食:['新偏好']});
});

function migration(t){
  const seed=fixture(t),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-memory-move-'));
  t.after(()=>{Memory.close(dir);fs.rmSync(dir,{recursive:true,force:true});});
  const old=path.join(dir,'livingmemory.sqlite'),target=path.join(dir,'memory.sqlite');
  Memory.close(seed.dir);
  fs.copyFileSync(memoryPath(seed.dir),old);
  return {...seed,dir,old,target,read:()=>Memory.exportBackup(dir,seed.state)};
}
test('未检查点的 WAL 恢复全部卡和档案，逐表迁移并只写新库',t=>{
  const f=migration(t),pathA=memoryPath(path.dirname(f.filename));
  const active=new DatabaseSync(pathA);
  try{
    active.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE lm_memories SET content='来自 WAL'; UPDATE lm_profiles SET version=71");
    fs.copyFileSync(pathA,f.old);
    fs.copyFileSync(pathA+'-wal',f.old+'-wal');
    fs.copyFileSync(pathA+'-shm',f.old+'-shm');
    assert.ok(fs.statSync(f.old+'-wal').size>32);
  }finally{active.close();}
  const before=new DatabaseSync(pathA);
  const expected=['lm_memories','lm_profiles'].map(table=>before.prepare('SELECT * FROM '+table).all());
  before.close();
  assert.equal(f.read().cards[0].content,'来自 WAL');
  assert.equal(f.read().profiles[0].version,71);
  Memory.close(f.dir);
  const after=new DatabaseSync(f.target);
  try{assert.deepEqual(['lm_memories','lm_profiles'].map(table=>after.prepare('SELECT * FROM '+table).all()),expected);}
  finally{after.close();}
  for(const ext of ['','-wal','-shm'])assert.ok(fs.existsSync(f.old+ext));
  assert.deepEqual(contents(f.old),['来自 WAL']);assert.deepEqual(contents(kept(f)[0]),['来自 WAL']);
  assert.equal(fs.existsSync(f.target+'.migrating'),false);
  Memory.upsertCard(f.dir,f.state,f.roleId,{content:'新库写入'});
  Memory.close(f.dir);
  assert.equal(f.read().cards.length,2);
});

test('暂存切换中断重启续作，空间不足保留源库且不允许已完成库回退',t=>{
  const f=migration(t);
  for(const op of ['copyFileSync','renameSync']){
    const mock=t.mock.method(fs,op,()=>{throw Error('ENOSPC');});
    assert.throws(f.read,/ENOSPC/);mock.mock.restore();
    assert.ok(fs.existsSync(f.old));
    if(fs.existsSync(f.target))assert.equal(fs.statSync(f.target).size,0);
  }
  assert.ok(fs.existsSync(f.target+'.migrating'));
  assert.equal(f.read().cards[0].content,'旧记忆');
  assert.equal(fs.existsSync(f.target+'.migrating'),false);
  Memory.close(f.dir);
  fs.renameSync(f.target,f.target+'.missing');
  assert.throws(f.read,/禁止回退/);
  assert.equal(fs.existsSync(f.target),false);
});

for(const code of ['ENOSYS','EPERM','EACCES'])test('不支持硬链接也能迁移并重复打开 '+code,t=>{
  const f=migration(t);
  t.mock.method(fs,'linkSync',()=>{throw Object.assign(Error(code),{code});});
  assert.equal(f.read().cards[0].content,'旧记忆');
  Memory.close(f.dir);
  assert.equal(f.read().cards[0].content,'旧记忆');
  assert.deepEqual(contents(f.old),['旧记忆']);
});

function phase(f,value){
  const db=new DatabaseSync(f.target+'.guard');
  try{
    if(value!==undefined)db.exec('PRAGMA user_version='+value);
    return db.prepare('PRAGMA user_version').get().user_version;
  }finally{db.close();}
}
function kept(f,prefix='livingmemory.sqlite.superseded-'){
  return fs.readdirSync(f.dir).filter(x=>x.startsWith(prefix)&&/\d$/.test(x)).map(x=>path.join(f.dir,x));
}
function contents(file){
  const db=new DatabaseSync(file,{readOnly:true});
  try{return db.prepare('SELECT content FROM lm_memories ORDER BY id').all().map(x=>x.content);}
  finally{db.close();}
}
test('阶段 2 的等长健康目标保留两条记录，旧库和归档各一条并报告冲突',t=>{
  const f=migration(t);phase(f,2);
  fs.copyFileSync(f.old,f.target+'.migrating');fs.copyFileSync(f.old,f.target);
  const db=new DatabaseSync(f.target);
  db.exec("CREATE TEMP TABLE extra AS SELECT * FROM lm_memories; UPDATE extra SET id='extra',content='仅新库'; INSERT INTO lm_memories SELECT * FROM extra");db.close();
  assert.equal(fs.statSync(f.target).size,fs.statSync(f.old).size);
  for(let i=0;i<2;i++){
    assert.deepEqual(f.read().cards.map(x=>x.content).sort(),['旧记忆','仅新库'].sort());
    assert.equal(Memory.memoryStatus(f.dir).memoryBackup.conflict,true);
    Memory.close(f.dir);assert.equal(phase(f),3);
    assert.deepEqual(contents(f.old),['旧记忆']);assert.deepEqual(contents(kept(f)[0]),['旧记忆']);
    assert.equal(kept(f).length,1);assert.equal(kept(f,'memory.sqlite.broken-').length,0);
  }
});

test('归档清单确定后旧进程提交 WAL 退出，不误报成功，下次补齐',t=>{
  const f=migration(t);phase(f,3);fs.copyFileSync(f.old,f.target);
  const rename=fs.renameSync;let wrote=false;
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
    if(!wrote&&to.includes('.superseded-')){
      const child=require('node:child_process').spawnSync(process.execPath,['-e',`
        const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);
        db.exec("PRAGMA journal_mode=WAL; UPDATE lm_memories SET content='归档期间的提交'");
        process.exit(0);
      `,f.old],{encoding:'utf8',windowsHide:true,timeout:5000});
      assert.equal(child.status,0,child.stderr);wrote=true;
    }
    return rename(from,to);
  });
  assert.equal(f.read().cards[0].content,'旧记忆');mock.mock.restore();
  assert.ok(wrote);assert.equal(Memory.memoryStatus(f.dir).memoryBackupPending,true);
  assert.equal(Memory.memoryStatus(f.dir).memoryBackup,undefined);
  assert.ok(fs.existsSync(f.old+'-wal'));assert.deepEqual(contents(f.old),['归档期间的提交']);
  Memory.close(f.dir);assert.equal(phase(f),3);
  assert.equal(f.read().cards[0].content,'旧记忆');
  const status=Memory.memoryStatus(f.dir);
  assert.ok(!status.memoryBackupPending);assert.deepEqual(contents(path.join(f.dir,status.memoryBackup.id)),['归档期间的提交']);
});
test('归档最多三份，同秒连续写入保留最近三次，原库不动',t=>{
  const f=migration(t);
  for(let i=1;i<=5;i++){
    const db=new DatabaseSync(f.old);db.exec("UPDATE lm_memories SET content='历史"+i+"'");db.close();
    assert.equal(f.read().cards[0].content,'历史1');Memory.close(f.dir);
    assert.equal(phase(f),3);assert.deepEqual(contents(f.old),['历史'+i]);
    assert.equal(kept(f).length,Math.min(i,3));
  }
  assert.deepEqual(kept(f).flatMap(contents).sort(),['历史3','历史4','历史5']);
});
test('末次比对后旧进程提交的第二条记忆仍在备份，主库重启两次保持原样',t=>{
  const f=migration(t),exec=DatabaseSync.prototype.exec;
  let committed=false;
  t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    if(!committed&&sql==='PRAGMA user_version=3'){
      const writer=require('node:child_process').spawnSync(process.execPath,['-e',`
        const db=new (require('node:sqlite').DatabaseSync)(process.argv[1]);
        db.exec("CREATE TEMP TABLE late AS SELECT * FROM lm_memories; UPDATE late SET id='late',content='第二条'; INSERT INTO lm_memories SELECT * FROM late");
        db.close();
      `,f.old],{windowsHide:true,timeout:10000,encoding:'utf8'});
      assert.equal(writer.status,0,writer.stderr);committed=true;
    }
    return exec.call(this,sql);
  });
  for(let i=0;i<3;i++){
    assert.deepEqual(f.read().cards.map(x=>x.content),['旧记忆']);Memory.close(f.dir);
    assert.equal(kept(f).length,1);assert.deepEqual(contents(kept(f)[0]).sort(),['旧记忆','第二条'].sort());
  }
  assert.ok(committed);
});

test('COMPLETE 后再次写入旧库时两份备份都留存，只报告新备份一次',t=>{
  const f=migration(t);f.read();
  const first=Memory.memoryStatus(f.dir).memoryBackup;
  assert.ok(first.id);assert.equal(first.another,false);Memory.close(f.dir);
  const db=new DatabaseSync(f.old);db.exec("UPDATE lm_memories SET content='重开的旧版'");db.close();
  assert.equal(f.read().cards[0].content,'旧记忆');
  const next=Memory.memoryStatus(f.dir).memoryBackup;
  assert.notEqual(next.id,first.id);assert.equal(next.another,true);Memory.close(f.dir);
  assert.equal(f.read().cards[0].content,'旧记忆');assert.deepEqual(Memory.memoryStatus(f.dir).memoryBackup,next);
  assert.deepEqual(kept(f).flatMap(contents).sort(),['旧记忆','重开的旧版'].sort());
});

test('等长损坏目标原样隔离，重新发布完整记忆和档案',t=>{
  const f=migration(t);phase(f,2);fs.copyFileSync(f.old,f.target+'.migrating');
  const corrupted=fs.readFileSync(f.old);corrupted[0]^=255;fs.writeFileSync(f.target,corrupted);
  for(let i=0;i<2;i++){
    assert.equal(f.read().cards[0].content,'旧记忆');
    assert.deepEqual(Memory.getProfile(f.dir,f.state,f.roleId).preferences,{饮食:['旧偏好']});
    Memory.close(f.dir);assert.equal(phase(f),3);
    const broken=kept(f,'memory.sqlite.broken-');assert.equal(broken.length,1);assert.deepEqual(fs.readFileSync(broken[0]),corrupted);
  }
});
test('旧版持写锁时明确推迟，释放后自动恢复迁移',t=>{
  const f=migration(t),writer=new DatabaseSync(f.old);
  writer.exec("BEGIN IMMEDIATE;UPDATE lm_memories SET content='锁内写入'");
  try{
    assert.throws(f.read,{code:'MEMORY_MIGRATION_DEFERRED',message:/关闭旧版本.*下次启动/});
    assert.equal(Memory.memoryStatus(f.dir).memoryMigrationDeferred,true);
    assert.equal(phase(f),0);assert.ok(fs.existsSync(f.old));assert.ok(!fs.existsSync(f.target));
    writer.exec('COMMIT');
  }finally{writer.close();}
  assert.equal(f.read().cards[0].content,'锁内写入');assert.deepEqual(contents(kept(f)[0]),['锁内写入']);
});
for(const [op,code] of [['renameSync','EPERM'],['copyFileSync','ENOSPC'],['copyFileSync','EIO']])test('归档中断保留原库及日志且不误报，重启后补齐 '+code,t=>{
  const f=migration(t);phase(f,3);fs.copyFileSync(f.old,f.target);
  const active=new DatabaseSync(memoryPath(path.dirname(f.filename)));
  try{
    active.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE lm_memories SET content='日志中已提交'");
    for(const ext of ['','-wal','-shm'])fs.copyFileSync(memoryPath(path.dirname(f.filename))+ext,f.old+ext);
  }finally{active.close();}
  const original=fs[op];
  const mock=t.mock.method(fs,op,(from,to,...args)=>{
    if(from===f.old||to.includes('.superseded-')){
      if(code==='EIO')fs.writeFileSync(to,'部分复制');
      throw Object.assign(Error(code),{code});
    }
    return original(from,to,...args);
  });
  assert.equal(f.read().cards[0].content,'旧记忆');mock.mock.restore();
  const status=Memory.memoryStatus(f.dir);
  assert.equal(status.memoryBackupPending,true);assert.equal(status.memoryBackup,undefined);
  assert.equal(phase(f),3);assert.equal(kept(f).length,0);
  for(const ext of ['','-wal','-shm'])assert.ok(fs.existsSync(f.old+ext));
  assert.deepEqual(contents(f.old),['日志中已提交']);Memory.close(f.dir);
  assert.equal(f.read().cards[0].content,'旧记忆');assert.ok(!Memory.memoryStatus(f.dir).memoryBackupPending);
  assert.deepEqual(contents(kept(f)[0]),['日志中已提交']);assert.deepEqual(contents(f.old),['日志中已提交']);
});
test('已完成时旧版正在写入，主库可用，等释放后复制最新提交',t=>{
  const f=migration(t);phase(f,3);fs.copyFileSync(f.old,f.target);
  const writer=new DatabaseSync(f.old);
  writer.exec("BEGIN IMMEDIATE;UPDATE lm_memories SET content='写入成功'");
  try{
    assert.equal(f.read().cards[0].content,'旧记忆');assert.equal(phase(f),3);
    assert.equal(Memory.memoryStatus(f.dir).memoryBackupPending,true);assert.equal(kept(f).length,0);
    writer.exec('COMMIT');
  }finally{writer.close();}
  Memory.close(f.dir);assert.equal(f.read().cards[0].content,'旧记忆');
  assert.deepEqual(contents(f.old),['写入成功']);assert.deepEqual(contents(kept(f)[0]),['写入成功']);
});
function interruptMigration(f,step){
  const script=`
    const fs=require('node:fs'),{DatabaseSync}=require('node:sqlite');
    const [store,dir,step]=process.argv.slice(1);
    const copy=fs.copyFileSync,rename=fs.renameSync,exec=DatabaseSync.prototype.exec;
    fs.copyFileSync=(src,dst,...args)=>{
      if(step==='copy'){fs.writeFileSync(dst,fs.readFileSync(src).subarray(0,1024));process.exit(78);}
      copy(src,dst,...args);
    };
    DatabaseSync.prototype.exec=function(sql){
      const r=exec.call(this,sql);
      if(step==='verified'&&sql==='PRAGMA user_version=2'||step==='complete'&&sql==='PRAGMA user_version=3')process.exit(78);
      return r;
    };
    fs.renameSync=(src,dst)=>{
      if(step==='reserved')process.exit(78);
      rename(src,dst);
      if(step==='published')process.exit(78);
    };
    require(store).ensureMemoryPath(dir);
  `;
  const killed=require('node:child_process').spawnSync(process.execPath,['-e',script,require.resolve('../lib/engine/memory-store.cjs'),f.dir,step],{encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(killed.status,78,killed.stderr);
}
for(const step of ['copy','verified','reserved','published','complete'])test('进程中断后恢复独立记忆和档案 '+step,t=>{
  const f=migration(t);
  interruptMigration(f,step);
  assert.equal(phase(f),step==='copy'?1:step==='complete'?3:2);
  assert.ok(fs.existsSync(f.old));
  assert.equal(f.read().cards[0].content,'旧记忆');
  assert.deepEqual(Memory.getProfile(f.dir,f.state,f.roleId).preferences,{饮食:['旧偏好']});
  assert.equal(phase(f),3);
  assert.equal(fs.existsSync(f.target+'.migrating'),false);
  assert.deepEqual(contents(f.old),['旧记忆']);assert.deepEqual(contents(kept(f)[0]),['旧记忆']);
});

for(const step of ['verified','reserved'])test('阶段 2 中断后旧版追加，发布原快照并归档最新提交 '+step,t=>{
  const f=migration(t),stage=f.target+'.migrating';
  interruptMigration(f,step);
  assert.equal(phase(f),2);assert.equal(fs.existsSync(f.target),step==='reserved');
  if(step==='reserved')assert.equal(fs.statSync(f.target).size,0);
  const bytes=fs.readFileSync(stage);
  const writer=new DatabaseSync(f.old);
  writer.exec("CREATE TEMP TABLE extra AS SELECT * FROM lm_memories; UPDATE extra SET id='late',content='阶段二后追加'; INSERT INTO lm_memories SELECT * FROM extra");
  writer.close();
  for(let i=0;i<2;i++){
    assert.deepEqual(f.read().cards.map(x=>x.content),['旧记忆']);
    const status=Memory.memoryStatus(f.dir);
    assert.ok(status.memoryBackup);assert.ok(!status.memoryBackupPending);
    Memory.close(f.dir);assert.equal(phase(f),3);
    assert.deepEqual(contents(f.target),['旧记忆']);assert.equal(fs.existsSync(stage),false);
    assert.equal(kept(f).length,1);
    for(const file of [f.old,kept(f)[0]])assert.deepEqual(contents(file).sort(),['旧记忆','阶段二后追加'].sort());
  }
  const guard=new DatabaseSync(f.target+'.guard');
  try{
    const row=guard.prepare('SELECT size,sha256 FROM verified_stage WHERE slot=1').get();
    assert.equal(row.size,bytes.length);assert.equal(row.sha256,require('node:crypto').createHash('sha256').update(bytes).digest('hex'));
  }finally{guard.close();}
});

for(const kind of ['same-size','truncated'])test('阶段 2 暂存指纹不符先回到复制阶段，重新校验发布 '+kind,t=>{
  const f=migration(t),stage=f.target+'.migrating';
  interruptMigration(f,kind==='same-size'?'verified':'reserved');
  assert.equal(phase(f),2);
  const size=fs.statSync(stage).size;
  if(kind==='same-size'){
    const db=new DatabaseSync(stage);db.exec("UPDATE lm_memories SET content='伪快照'");db.close();
    assert.equal(fs.statSync(stage).size,size);
  }else fs.truncateSync(stage,128);
  const traces=[],exec=DatabaseSync.prototype.exec;
  t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    const result=exec.call(this,sql);if(/^PRAGMA user_version=/.test(sql))traces.push(sql);return result;
  });
  for(let i=0;i<2;i++){
    assert.deepEqual(f.read().cards.map(x=>x.content),['旧记忆']);Memory.close(f.dir);
    assert.equal(phase(f),3);assert.equal(fs.existsSync(stage),false);
    for(const file of [f.old,f.target,kept(f)[0]])assert.deepEqual(contents(file),['旧记忆']);
  }
  assert.deepEqual(traces,['PRAGMA user_version=1','PRAGMA user_version=2','PRAGMA user_version=3']);
});

test('VERIFIED 短写续作，来源不明的目标隔离保留',t=>{
  const f=migration(t);
  phase(f,2);fs.copyFileSync(f.old,f.target+'.migrating');
  fs.writeFileSync(f.target,'unrelated');
  assert.equal(f.read().cards[0].content,'旧记忆');
  assert.equal(fs.readFileSync(kept(f,'memory.sqlite.broken-')[0],'utf8'),'unrelated');
  assert.equal(phase(f),3);
  const short=migration(t);
  phase(short,2);fs.copyFileSync(short.old,short.target+'.migrating');
  fs.writeFileSync(short.target,fs.readFileSync(short.old).subarray(0,1024));
  assert.equal(short.read().cards[0].content,'旧记忆');
  assert.equal(phase(short),3);assert.equal(kept(short,'memory.sqlite.broken-').length,0);
});

test('已校验后源库丢失或暂存内容变化时禁止发布，报错状态在恢复后清除',t=>{
  const f=migration(t),stage=f.target+'.migrating';
  phase(f,2);fs.copyFileSync(f.old,stage);
  const db=new DatabaseSync(stage);
  db.exec("UPDATE lm_memories SET content='不同的记忆'");db.close();
  assert.throws(f.read,/冲突/);assert.equal(Memory.memoryUnavailable(f.dir),true);
  assert.equal(fs.existsSync(f.target),false);assert.ok(fs.existsSync(f.old));
  for(const ext of ['','-wal','-shm'])if(fs.existsSync(f.old+ext))fs.renameSync(f.old+ext,f.target+ext);
  assert.throws(f.read,/迁移源文件缺失/);assert.equal(phase(f),2);
  for(const ext of ['','-wal','-shm'])if(fs.existsSync(f.target+ext))fs.renameSync(f.target+ext,f.old+ext);
  fs.copyFileSync(f.old,stage);
  assert.equal(f.read().cards[0].content,'旧记忆');assert.equal(Memory.memoryUnavailable(f.dir),false);
});

test('新库初始化失败仍然保留旧库，重试成功后归档',t=>{
  const f=migration(t);
  const {openMemoryDatabase}=require('../lib/engine/memory-database.cjs');
  assert.throws(()=>openMemoryDatabase(f.dir,()=>{throw Error('初始化中断');}),/初始化中断/);
  assert.ok(fs.existsSync(f.old));assert.ok(fs.existsSync(f.target));
  assert.equal(f.read().cards[0].content,'旧记忆');assert.deepEqual(contents(f.old),['旧记忆']);
});

for(const changed of [false,true])test('COMPLETE 后补列被打断，重启保留新库和旧版原始结构 '+changed,t=>{
  const f=migration(t);
  const source=new DatabaseSync(f.old);
  source.exec('ALTER TABLE lm_memories DROP COLUMN lock_source; ALTER TABLE lm_memories DROP COLUMN vector_key');
  source.close();
  const exec=DatabaseSync.prototype.exec;
  const mock=t.mock.method(DatabaseSync.prototype,'exec',function(sql){
    const result=exec.call(this,sql);
    if(sql.startsWith('ALTER TABLE lm_memories ADD COLUMN lock_source'))throw Error('补列时中断');
    return result;
  });
  assert.throws(f.read,/补列时中断/);mock.mock.restore();
  assert.equal(phase(f),3);assert.ok(fs.existsSync(f.old));
  if(changed){
    const target=new DatabaseSync(f.target);
    target.exec("UPDATE lm_memories SET lock_source='manual'");target.close();
    assert.equal(f.read().cards[0].content,'旧记忆');
    const current=new DatabaseSync(f.target);
    try{assert.equal(current.prepare('SELECT lock_source FROM lm_memories').get().lock_source,'manual');}
    finally{current.close();}
    const old=new DatabaseSync(kept(f)[0]);
    try{assert.equal(old.prepare("SELECT count(*) n FROM pragma_table_info('lm_memories') WHERE name='lock_source'").get().n,0);}
    finally{old.close();}
  }else{
    assert.equal(f.read().cards[0].content,'旧记忆');assert.deepEqual(contents(f.old),['旧记忆']);
  }
});

test('VERIFIED 已发布的目标带有 WAL 和 SHM 时先恢复日志，不能覆盖其中的新内容',t=>{
  const f=migration(t),base=memoryPath(path.dirname(f.filename));
  phase(f,2);
  const active=new DatabaseSync(base);
  try{
    active.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE lm_memories SET content='目标 WAL 新记忆'");
    for(const suffix of ['','-wal','-shm'])fs.copyFileSync(base+suffix,f.target+suffix);
  }finally{active.close();}
  assert.equal(f.read().cards[0].content,'目标 WAL 新记忆');assert.equal(Memory.memoryStatus(f.dir).memoryBackup.conflict,true);
  Memory.close(f.dir);assert.equal(phase(f),3);assert.deepEqual(contents(f.old),['旧记忆']);
  const saved=new DatabaseSync(f.target);
  try{assert.equal(saved.prepare('SELECT content FROM lm_memories').get().content,'目标 WAL 新记忆');}
  finally{saved.close();}
});

test('数据库占用或孤立日志时停止，未完成迁移的双库冲突保留两份',t=>{
  const f=migration(t),busy=new DatabaseSync(f.old);
  busy.exec('BEGIN IMMEDIATE');
  try{assert.throws(f.read,/占用|locked|busy/);assert.equal(fs.existsSync(f.target),false);}
  finally{busy.exec('ROLLBACK');busy.close();}
  fs.copyFileSync(f.old,f.target);
  const db=new DatabaseSync(f.target);
  db.exec("UPDATE lm_memories SET content='不可覆盖'");db.close();
  assert.equal(f.read().cards[0].content,'不可覆盖');Memory.close(f.dir);
  assert.equal(kept(f,'memory.sqlite.broken-').length,0);assert.equal(phase(f),3);
  for(const [file,content] of [[kept(f)[0],'旧记忆'],[f.target,'不可覆盖'],[f.old,'旧记忆']]){
    const check=new DatabaseSync(file);
    try{assert.equal(check.prepare('SELECT content FROM lm_memories').get().content,content);}
    finally{check.close();}
  }
  for(const suffix of ['-wal','-shm']){
    const folder=path.join(f.dir,suffix);fs.mkdirSync(folder);
    const orphan=path.join(folder,'livingmemory.sqlite'+suffix);
    fs.writeFileSync(orphan,'孤立');
    assert.throws(()=>Memory.exportBackup(folder,f.state),/孤立/);
    assert.equal(fs.existsSync(memoryPath(folder)),false);
    assert.equal(fs.readFileSync(orphan,'utf8'),'孤立');
  }
});
