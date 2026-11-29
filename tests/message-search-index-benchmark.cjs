// SPDX-License-Identifier: MIT
'use strict';
// Opt-in disk benchmark: separate data transfer, ordinary indexes, trigram rebuild and full atomic commit.
const assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite'),{performance}=require('node:perf_hooks');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const Store=require('../lib/message-store.cjs'),S=require('../lib/state.cjs');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-search-index-bench-')),samples=20;
const initial=S.initial();S.apply(initial,'role.save',{name:'Synthetic Alpha'});S.apply(initial,'role.save',{name:'Synthetic Beta'});
initial.messages=Array.from({length:50000},(_,index)=>({id:randomUUID(),roleId:initial.roles[index%2].id,sender:'user',type:'text',status:'sent',createdAt:1700000000000,content:'ÉCOLE needle '+index+' '+'.'.repeat(190)}));
const message=(index,content)=>({id:randomUUID(),roleId:initial.roles[0].id,sender:'user',type:'text',status:'sent',createdAt:1700000000000+index,content});
const results={};
for(const indexed of [true,false]){
 const db=new DatabaseSync(path.join(directory,indexed?'trigram.sqlite':'table.sqlite'));
 try{
  db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;PRAGMA temp_store=MEMORY;PRAGMA cache_size=-16384;CREATE TABLE app(id INTEGER PRIMARY KEY,json TEXT NOT NULL);CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(initial));const phases={dataInsertMs:0,metadataRewriteMs:0,ordinaryIndexesMs:0,trigramSchemaMs:0,trigramRebuildMs:0,commitMs:0};
  const measured={function:(...args)=>db.function(...args),prepare:sql=>{
   const statement=db.prepare(sql);
   if(!sql.startsWith('INSERT INTO messages(seq,'))return statement;
   return {run:(...args)=>{const started=performance.now();try{return statement.run(...args);}finally{phases.dataInsertMs+=performance.now()-started;}}};
  },exec:sql=>{
   const phase=sql.startsWith('CREATE INDEX IF NOT EXISTS idx_messages_role_seq')?'ordinaryIndexesMs':sql.includes("VALUES('rebuild')")?'trigramRebuildMs':sql.startsWith('CREATE VIRTUAL TABLE')?'trigramSchemaMs':sql.startsWith('UPDATE app SET json=json_set')?'metadataRewriteMs':sql==='COMMIT'?'commitMs':undefined;
   const started=performance.now();try{return db.exec(sql);}finally{if(phase)phases[phase]+=performance.now()-started;}
  }};
  const store=Store.create({db:measured}),started=performance.now();let callbackMs;
  assert.equal(store.migrate(ms=>{callbackMs=ms;}),true);const atomicMigrationMs=performance.now()-started;
  assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n,50000);
  assert.equal(JSON.parse(db.prepare('SELECT json FROM app').get().json).messages.length,0);
  const migration={...phases,dataPlusMetadataMs:phases.dataInsertMs+phases.metadataRewriteMs,atomicMigrationMs,callbackMs};
  const size=db.prepare('SELECT page_count*page_size AS bytes FROM pragma_page_count,pragma_page_size').get().bytes;
  if(!indexed)db.exec("DROP TRIGGER messages_search_ai;DROP TRIGGER messages_search_ad;DROP TRIGGER messages_search_au;DELETE FROM meta WHERE key='messagesSearchVersion'");
  let base=JSON.parse(db.prepare('SELECT json FROM app').get().json),target;
  function write(scope,mutate){
   const draft=store.draft(structuredClone(base),scope);mutate(draft.state);draft.state.revision++;
   const change=store.changes(draft);db.exec('BEGIN IMMEDIATE');
   try{store.apply(change);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
   store.accept(change);base=Store.metadata(change.state);
  }
  const operations={append:index=>{const row=message(index,'new message '+index+' '+'.'.repeat(190));target=row.id;write({sparse:true,ids:[]},state=>state.messages.push(row));},status:index=>write({sparse:true,ids:[target]},state=>{state.messages[0].status=index%2?'sent':'pending';}),edit:index=>write({sparse:true,ids:[target]},state=>{state.messages[0].content='edited message '+index+' '+'.'.repeat(190);}),metadata:index=>write(false,state=>{state.profile.name='Synthetic '+index;})};
  const writes={};
  for(const [name,operation]of Object.entries(operations)){
   operation(-1);const times=[];for(let index=0;index<samples;index++){const started=performance.now();operation(index);times.push(performance.now()-started);}times.sort((a,b)=>a-b);
   writes[name]={samples,p50Ms:times[9],p95Ms:times[18]};
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n,50000+samples+1);
  assert.equal(store.peekMessages(),undefined,'sparse operations must not materialize full history');
  if(indexed)db.exec("INSERT INTO messages_search(messages_search,rank) VALUES('integrity-check',1)");
  results[indexed?'trigram':'disabledTriggersControl']={migration,databaseAllocatedBytes:size,writes};
 }finally{db.close();}
}
const report={date:new Date().toISOString(),node:process.version,platform:process.platform,messages:50000,transport:'Direct on-disk SQLite, WAL/synchronous=NORMAL; 20 sparse writes per case, one warmup excluded. Atomic migration includes complete search readiness. Disabled-trigger control is only a disposable benchmark database.',hashes:Object.fromEntries(['lib/message-store.cjs','lib/client-sync.cjs'].map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(__dirname,'..',file))).digest('hex')])),results};
fs.writeFileSync(path.join(directory,'metrics.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));console.log(JSON.stringify({output:path.join(directory,'metrics.json')}));
