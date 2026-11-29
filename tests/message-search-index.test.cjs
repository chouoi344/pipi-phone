// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const Store=require('../lib/message-store.cjs'),Sync=require('../lib/client-sync.cjs'),S=require('../lib/state.cjs');

function fixture(t,{file=':memory:',migrate=true,contents=['original searchable text']}={}){
 const db=new DatabaseSync(file);t.after(()=>db.close());
 db.exec('PRAGMA journal_mode=WAL;CREATE TABLE app(id INTEGER PRIMARY KEY,json TEXT NOT NULL);CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 const state=S.initial();S.apply(state,'role.save',{name:'Search Alpha'});S.apply(state,'role.save',{name:'Search Beta'});state.revision=4;
 state.messages=contents.map((content,index)=>({id:randomUUID(),roleId:state.roles[index%2].id,sender:'user',type:'text',status:'sent',createdAt:100-index,content}));
 db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(state));const store=Store.create({db});if(migrate)store.migrate();
 const journal=Sync.createJournal({revision:state.revision});
 const reader=()=>Sync.createReader({db,parse:JSON.parse,state:S,journal});
 return {db,store,state,journal,reader};
}
const ids=messages=>messages.map(message=>message.id);
const match=(db,term)=>db.prepare('SELECT rowid FROM messages_search WHERE messages_search MATCH ? ORDER BY rowid').all('"'+term.replaceAll('"','""')+'"').map(row=>row.rowid);
const check=db=>db.exec("INSERT INTO messages_search(messages_search,rank) VALUES('integrity-check',1)");
function unindex(db){
 db.exec('DROP TRIGGER messages_search_ai;DROP TRIGGER messages_search_ad;DROP TRIGGER messages_search_au;DROP TABLE messages_search;DROP INDEX idx_messages_search_nul');
 db.prepare("DELETE FROM meta WHERE key='messagesSearchVersion'").run();
}
function failAfterRebuild(db,inspect){
 let fail=true;
 const wrapped={prepare:(...args)=>db.prepare(...args),function:(...args)=>db.function(...args),exec:sql=>{
  const result=db.exec(sql);if(fail&&sql.includes("VALUES('rebuild')")){inspect?.();throw Error('injected failure after index rebuild');}return result;
 }};
 return {store:Store.create({db:wrapped}),retry:()=>{fail=false;}};
}

test('legacy data, index and ready marker commit together; a failure after rebuild leaves the old document readable',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-search-atomic-')),file=path.join(directory,'state.sqlite');
 const f=fixture(t,{file,migrate:false}),other=new DatabaseSync(file);t.after(()=>other.close());
 const before=f.db.prepare('SELECT json FROM app').get().json;
 const failing=failAfterRebuild(f.db,()=>{
  assert.equal(other.prepare('SELECT json FROM app').get().json,before);
  assert.equal(other.prepare('SELECT count(*) AS n FROM messages').get().n,0);
  assert.equal(other.prepare("SELECT value FROM meta WHERE key='messagesSearchVersion'").get(),undefined);
 });
 assert.throws(()=>failing.store.migrate(),/injected failure/);
 assert.equal(f.db.isTransaction,false);assert.equal(f.db.prepare('SELECT json FROM app').get().json,before);
 assert.equal(f.db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
 assert.equal(f.db.prepare("SELECT name FROM sqlite_master WHERE name='messages_search'").get(),undefined);
 assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get(),undefined);
 assert.deepEqual(ids(f.reader().globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages));
 failing.retry();assert.equal(failing.store.migrate(),true);check(f.db);
 assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='messagesSearchVersion'").get().value,'trigram-v1');
 assert.deepEqual(ids(f.reader().globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages));
});

test('existing table-v1 databases search correctly before index readiness and retry failed index upgrades without moving data',t=>{
 const f=fixture(t,{contents:['old table searchable','second searchable']});unindex(f.db);
 const before=f.db.prepare('SELECT seq,id,json FROM messages ORDER BY seq').all(),fallback=f.reader();
 assert.deepEqual(ids(fallback.globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages).reverse());
 const failing=failAfterRebuild(f.db);assert.throws(()=>failing.store.migrate(),/injected failure/);
 assert.deepEqual(f.db.prepare('SELECT seq,id,json FROM messages ORDER BY seq').all(),before);
 assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='messagesSearchVersion'").get(),undefined);
 assert.deepEqual(ids(f.reader().globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages).reverse());
 failing.retry();assert.equal(failing.store.migrate(),false);check(f.db);
 assert.deepEqual(f.db.prepare('SELECT seq,id,json FROM messages ORDER BY seq').all(),before);
 assert.deepEqual(ids(f.reader().globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages).reverse());
 assert.equal(failing.store.migrate(),false);check(f.db);
});

test('trigram candidates keep exact literal Unicode, NUL, short-query and ordering semantics',t=>{
 const chunks=['a','b','c','d','é','É','İ','中','你','🤖','😀','\u0301','"','%','_','\\','\n','\0','\uffff'];
 const contents=['abcd exact','abcXbcd candidate only','before\0after NUL needle','ÉCOLE İSTANBUL 🤖你好 100%_\\ [x]*? "quoted"'];
 let random=83241;for(let row=0;row<70;row++){
  let text='';for(let j=0;j<23;j++){random=(Math.imul(random,1664525)+1013904223)>>>0;text+=chunks[random%chunks.length];}contents.push(text);
 }
 const f=fixture(t,{contents}),reader=f.reader(),queries=['abcd','abc','ab','🤖你好','İstanbul','100%_\\','[x]*?','"quoted"','after','NUL needle','\0after','é','é\u0301','not-present'];
 for(const content of contents){const points=Array.from(content);for(const start of [0,2,7,11])queries.push(points.slice(start,start+4).join(''));}
 for(const query of new Set(queries.filter(Boolean))){
  const expected=f.state.messages.filter(message=>message.content.toLowerCase().includes(query.toLowerCase()));
  assert.deepEqual(ids(reader.globalSearch({query,limit:100}).messages),ids(expected).reverse(),JSON.stringify({query,scope:'global'}));
  for(const role of f.state.roles)assert.deepEqual(ids(reader.page({roleId:role.id,query,limit:100}).messages),ids(expected.filter(message=>message.roleId===role.id)),JSON.stringify({query,role:role.name}));
 }
 assert.deepEqual(ids(reader.globalSearch({query:'abcd',limit:1}).messages),[f.state.messages[0].id]);
 const one=reader.globalSearch({query:'a',limit:3}),two=reader.globalSearch({query:'a',limit:3,beforeId:one.nextBeforeId});
 assert.deepEqual(ids([...one.messages,...two.messages]),ids(f.state.messages.filter(message=>message.content.toLowerCase().includes('a'))).reverse().slice(0,6));check(f.db);
});

test('persistent triggers follow raw external inserts, edits, deletes and rollbacks at the same application revision',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-search-external-')),file=path.join(directory,'state.sqlite'),f=fixture(t,{file});
 const other=new DatabaseSync(file);t.after(()=>other.close());const reader=f.reader(),cursor=reader.view().cursor,first=f.state.messages[0];
 const update=content=>other.prepare("UPDATE messages SET search_text=?,json=json_set(json,'$.content',?) WHERE id=?").run(content.toLowerCase(),content,first.id);
 other.exec('BEGIN IMMEDIATE');update('rolledback rareword');
 assert.deepEqual(ids(reader.globalSearch({query:'original',limit:10}).messages),[first.id]);other.exec('ROLLBACK');
 assert.deepEqual(reader.globalSearch({query:'rolledback',limit:10}).messages,[]);assert.equal(reader.view(cursor).mode,'delta');
 update('committed rareword');assert.deepEqual(reader.globalSearch({query:'original',limit:10}).messages,[]);
 assert.deepEqual(ids(reader.globalSearch({query:'rareword',limit:10}).messages),[first.id]);assert.equal(reader.view(cursor).reason,'epoch');
 const added={...first,id:randomUUID(),roleId:f.state.roles[1].id,content:'external inserted rareword'};
 other.prepare('INSERT INTO messages(id,role_id,sender,type,status,created_at,search_text,json) VALUES(?,?,?,?,?,?,?,?)').run(added.id,added.roleId,added.sender,added.type,added.status,added.createdAt,added.content,JSON.stringify(added));
 assert.deepEqual(ids(reader.globalSearch({query:'rareword',limit:10}).messages),[added.id,first.id]);
 other.exec('BEGIN IMMEDIATE');other.prepare('DELETE FROM messages WHERE id=?').run(added.id);other.exec('ROLLBACK');
 assert.deepEqual(ids(reader.globalSearch({query:'inserted',limit:10}).messages),[added.id]);
 other.prepare('DELETE FROM messages WHERE id=?').run(first.id);
 assert.deepEqual(ids(reader.globalSearch({query:'rareword',limit:10}).messages),[added.id]);check(other);
});

test('replace rollback restores complete history, ready marker, triggers and the preceding search index',t=>{
 const f=fixture(t),before=Store.readState(f.db),reader=f.reader(),next=structuredClone(before);next.messages[0].content='replacement searchable';
 f.db.exec('BEGIN IMMEDIATE');f.store.replace(next);assert.deepEqual(reader.globalSearch({query:'original',limit:10}).messages,[]);
 assert.deepEqual(ids(reader.globalSearch({query:'replacement',limit:10}).messages),ids(next.messages));f.db.exec('ROLLBACK');
 assert.deepEqual(Store.readState(f.db),before);assert.deepEqual(ids(reader.globalSearch({query:'original',limit:10}).messages),ids(before.messages));
 assert.deepEqual(reader.globalSearch({query:'replacement',limit:10}).messages,[]);check(f.db);
 f.db.prepare("UPDATE messages SET search_text='postrollback visible',json=json_set(json,'$.content','postrollback visible') WHERE id=?").run(before.messages[0].id);
 assert.deepEqual(ids(reader.globalSearch({query:'postrollback',limit:10}).messages),ids(before.messages));check(f.db);
});

test('status-only writes do not rewrite trigram postings; changing text or sequence updates them once',t=>{
 const f=fixture(t),seq=f.db.prepare('SELECT seq FROM messages').get().seq;
 const total=()=>f.db.prepare('SELECT total_changes() AS n').get().n,before=total();
 f.db.prepare("UPDATE messages SET status='error',search_text=search_text,json=json_set(json,'$.status','error') WHERE seq=?").run(seq);
 assert.equal(total()-before,1);assert.deepEqual(match(f.db,'ori'),[seq]);
 f.db.prepare("UPDATE messages SET seq=?,search_text='changed searchable',json=json_set(json,'$.content','changed searchable') WHERE seq=?").run(seq+100,seq);
 assert.deepEqual(match(f.db,'ori'),[]);assert.deepEqual(match(f.db,'cha'),[seq+100]);check(f.db);
});

function unsupportedSearch(db,reason){
 return {function:(...args)=>db.function(...args),get isTransaction(){return db.isTransaction;},exec:sql=>{
  if(sql.includes('CREATE VIRTUAL TABLE IF NOT EXISTS messages_search'))throw Error(reason);return db.exec(sql);
 },prepare:sql=>{
  if(sql.includes('FROM messages_search'))throw Error(reason);
  if(/^(?:INSERT INTO|UPDATE|DELETE FROM) messages\b/.test(sql)&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='trigger' AND name='messages_search_ai'").get())throw Error(reason);
  return db.prepare(sql);
 }};
}

test('Node builds lacking FTS5 or trigram migrate, search and write correctly through the original table path',t=>{
 for(const reason of ['no such module: fts5','no such tokenizer: trigram']){
  const f=fixture(t,{migrate:false}),wrapped=unsupportedSearch(f.db,reason),store=Store.create({db:wrapped});
  assert.equal(store.migrate(),true);assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='messagesSearchVersion'").get(),undefined);
  const reader=Sync.createReader({db:wrapped,parse:JSON.parse,state:S,journal:f.journal});
  assert.deepEqual(ids(reader.globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages));
  const next=structuredClone(f.state);next.messages[0].content='fallback edited text';
  f.db.exec('BEGIN IMMEDIATE');store.replace(next);f.db.exec('COMMIT');
  assert.deepEqual(ids(reader.globalSearch({query:'edited',limit:10}).messages),ids(next.messages));
 }
});

test('opening an existing FTS database on an unsupported build disables stale triggers and ready markers before compiling writes',t=>{
 for(const reason of ['no such module: fts5','no such tokenizer: trigram']){
  const f=fixture(t),wrapped=unsupportedSearch(f.db,reason),store=Store.create({db:wrapped});
  const reader=Sync.createReader({db:wrapped,parse:JSON.parse,state:S,journal:f.journal});
  assert.deepEqual(ids(reader.globalSearch({query:'searchable',limit:10}).messages),ids(f.state.messages));
  assert.equal(store.migrate(),false);assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='messagesSearchVersion'").get(),undefined);
  assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'messages_search_a%'").get().n,0);
  const next=structuredClone(f.state);next.messages[0].content='unsupported build edited';
  f.db.exec('BEGIN IMMEDIATE');store.replace(next);f.db.exec('COMMIT');
  assert.deepEqual(ids(reader.globalSearch({query:'build edited',limit:10}).messages),ids(next.messages));
  // Restoring a build with FTS must rebuild changes made while its triggers were disabled.
  assert.equal(f.store.migrate(),false);check(f.db);
  assert.deepEqual(ids(f.reader().globalSearch({query:'build edited',limit:10}).messages),ids(next.messages));
 }
});

test('disk, transaction and unrelated tokenizer errors remain visible and roll back migration',t=>{
 for(const reason of ['database or disk is full','database is locked','no such tokenizer: other','no such module: other']){
  const f=fixture(t,{migrate:false}),before=f.db.prepare('SELECT json FROM app').get().json,wrapped=unsupportedSearch(f.db,reason),store=Store.create({db:wrapped});
  assert.throws(()=>store.migrate(),error=>error.message===reason);assert.equal(f.db.isTransaction,false);
  assert.equal(f.db.prepare('SELECT json FROM app').get().json,before);assert.equal(f.db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
  assert.equal(f.db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get(),undefined);
 }
});
