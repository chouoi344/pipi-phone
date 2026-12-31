// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto'),{performance}=require('node:perf_hooks');
const Sync=require('../lib/client-sync.cjs'),S=require('../lib/state.cjs'),MessageStore=require('../lib/message-store.cjs');
function seed(){
 const state=S.initial();S.apply(state,'role.save',{name:'Alpha'});S.apply(state,'role.save',{name:'Beta'});state.revision=7;
 const [a,b]=state.roles,ids=Array.from({length:11},()=>randomUUID());
 const row=(i,role,type,content,extra={})=>({id:ids[i],roleId:role.id,sender:'user',type,content,createdAt:1000,status:'sent',...extra});
 state.messages=[
  row(0,a,'text','ÉCOLE first'),row(1,b,'text','needle beta'),
  row(2,a,'voice','old transcript',{meta:{transcript:'ÉCOLE voice transcript'},status:'pending',createdAt:2000}),
  row(3,a,'image','/api/media/'+'a'.repeat(64)+'.png'),
  row(4,a,'transfer','payment image',{meta:{image:'/api/media/'+'b'.repeat(64)+'.png'}}),
  row(5,a,'forward','forward bundle'),row(6,a,'redpacket','coins'),
  row(7,a,'text','HTTPS://example.invalid/needle',{status:'error',createdAt:3000}),
  row(8,b,'text','ÉCOLE beta',{status:'demo'}),
  row(9,a,'text',`normal [消息编号：${ids[0]}] foreign ${ids[1]}`,{sender:'assistant',meta:{quote:{sender:'assistant',content:`hello [消息编号：${ids[0]}]`}}}),
  row(10,b,'text','needle latest 🤖 你好',{createdAt:500})
 ];
 return state;
}
function fixture(t,{state=seed(),normalized=true,file=':memory:'}={}){
 const db=new DatabaseSync(file);t.after(()=>db.close());
 db.exec('PRAGMA journal_mode=WAL; CREATE TABLE app(id INTEGER PRIMARY KEY,json TEXT NOT NULL); CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
 db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(state));
 const store=normalized?MessageStore.create({db}):null;store?.migrate();
 const journal=Sync.createJournal({revision:state.revision}),reader=Sync.createReader({db,parse:JSON.parse,state:S,journal});
 const save=next=>{db.exec('BEGIN IMMEDIATE');try{if(store)store.replace(next);else db.prepare('UPDATE app SET json=? WHERE id=1').run(JSON.stringify(next));db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}};
 return {db,store,journal,reader,state,save};
}
const ids=messages=>messages.map(message=>message.id);

test('a search hit and the messages on both sides follow conversation order, including equal times',t=>{
 for(const normalized of [false,true]){
  const {reader,state}=fixture(t,{state:seed(),normalized}),roleId=state.roles[0].id;
  const rows=state.messages.filter(m=>m.roleId===roleId),target=rows[3].id;
  const center=reader.page({roleId,limit:5,aroundId:target});
  assert.deepEqual(ids(center.messages),ids(rows.slice(1,6)));
  assert.ok(center.hasMore&&center.hasNewer);
  const only=reader.page({roleId,limit:1,aroundId:target});
  assert.deepEqual(ids(only.messages),[target]);assert.ok(only.hasMore&&only.hasNewer);
  const tail=reader.page({roleId,limit:5,afterId:rows[5].id});
  assert.deepEqual(ids(tail.messages),ids(rows.slice(6)));assert.equal(tail.hasNewer,false);
  const first=reader.page({roleId,limit:5,aroundId:rows[0].id});
  assert.equal(first.hasMore,false);assert.deepEqual(ids(first.messages),ids(rows.slice(0,3)));
  const last=reader.page({roleId,limit:5,aroundId:rows.at(-1).id});
  assert.equal(last.hasNewer,false);assert.deepEqual(ids(last.messages),ids(rows.slice(-3)));
  assert.throws(()=>reader.page({roleId:state.roles[1].id,limit:5,aroundId:target}),{code:'MESSAGE_ANCHOR_GONE'});
  assert.throws(()=>reader.page({roleId,limit:5,afterId:randomUUID()}),{code:'MESSAGE_ANCHOR_GONE'});
  assert.throws(()=>reader.page({roleId,limit:5,afterId:target,beforeId:target}),/定位参数冲突/);
 }
});

test('search badges count all 80 matches before the 50-row page in normalized and legacy storage',t=>{
 const state=seed(),[a,b]=state.roles;state.messages=[];
 for(let i=0;i<80;i++)state.messages.push({id:randomUUID(),roleId:a.id,sender:'user',type:'text',content:'badge needle '+i,status:'sent',createdAt:1000+i});
 for(let i=0;i<3;i++)state.messages.push({id:randomUUID(),roleId:b.id,sender:'assistant',type:'text',content:'badge needle beta '+i,status:'sent',createdAt:2000+i});
 for(const normalized of [false,true]){
  const {reader}=fixture(t,{state,normalized}),chat=reader.page({roleId:a.id,query:'needle',limit:50}),global=reader.globalSearch({query:'needle',limit:50});
  assert.equal(chat.messages.length,50);assert.equal(chat.total,80);assert.equal(chat.hasMore,true);
  assert.deepEqual(global.roleCounts,{[a.id]:80,[b.id]:3});assert.equal(global.messages.length,50);
  const older=reader.page({roleId:a.id,query:'needle',limit:50,beforeId:chat.nextBeforeId});assert.equal(older.messages.length,30);assert.equal(older.total,undefined);
  assert.equal(reader.page({roleId:a.id,limit:50}).total,undefined,'ordinary conversation paging does not count its whole history');
 }
});

test('table and standalone JSON readers preserve heads, array order, filters, Unicode and by-id role boundaries',t=>{
 const state=seed(),expected=S.publicState(state),[a,b]=state.roles;
 for(const normalized of [false,true]){
  const f=fixture(t,{state,normalized}),{reader}=f,all=expected.messages.filter(message=>message.roleId===a.id),reset=reader.view();
  assert.equal(reset.mode,'reset');assert.equal(reset.messageCoverage,'heads');assert.deepEqual(ids(reset.state.messages),[state.messages[9].id,state.messages[10].id]);
  assert.equal(reader.messageCount(7),11);
  const first=reader.page({roleId:a.id,limit:3}),second=reader.page({roleId:a.id,limit:3,beforeId:first.nextBeforeId});
  assert.deepEqual(first.messages,all.slice(-3));assert.deepEqual(second.messages,all.slice(-6,-3));
  assert.deepEqual(ids(reader.page({roleId:a.id,limit:20,query:'école'}).messages),[state.messages[0].id,state.messages[2].id]);
  assert.deepEqual(ids(reader.page({roleId:a.id,limit:20,query:'[图片]'}).messages),[state.messages[3].id]);
  for(const [type,indexes]of [['image',[3,4]],['payment',[4,6]],['voice',[2]],['forward',[5]],['link',[7]]])assert.deepEqual(ids(reader.page({roleId:a.id,limit:20,type}).messages),indexes.map(i=>state.messages[i].id));
  assert.deepEqual(ids(reader.page({roleId:a.id,limit:20,from:2000,to:3000}).messages),[state.messages[2].id]);
  assert.deepEqual(ids(reader.page({roleId:a.id,limit:20,status:'pending'}).messages),[state.messages[2].id]);
  const lookup=reader.byIds(a.id,[state.messages[9].id,state.messages[0].id,state.messages[1].id,'missing']);
  assert.deepEqual(ids(lookup.messages),[state.messages[0].id,state.messages[9].id]);assert.deepEqual(lookup.missingIds,[state.messages[1].id,'missing']);
  assert.doesNotMatch(lookup.messages[1].content,new RegExp(state.messages[0].id));assert.ok(lookup.messages[1].content.includes(state.messages[1].id));assert.equal(lookup.messages[1].meta.quote.content,'hello ');
  const global=reader.globalSearch({query:'ÉCOLE',limit:2}),older=reader.globalSearch({query:'école',limit:2,beforeId:global.nextBeforeId});
  assert.deepEqual(ids([...global.messages,...older.messages]),[state.messages[8].id,state.messages[2].id,state.messages[0].id]);assert.equal(global.hasMore,true);assert.equal(older.hasMore,false);
  assert.deepEqual(ids(reader.byIds(a.id,[state.messages[0].id,state.messages[0].id]).messages),[state.messages[0].id]);
  assert.deepEqual(ids(reader.globalSearch({query:'🤖 你好',limit:5}).messages),[state.messages[10].id]);
  assert.throws(()=>reader.page({roleId:a.id,limit:1,beforeId:state.messages[1].id}),{code:'MESSAGE_ANCHOR_GONE'});
  assert.throws(()=>reader.byIds('missing',[]),{status:404});
  assert.throws(()=>reader.globalSearch({query:'needle',limit:2,beforeId:'missing'}),{code:'MESSAGE_ANCHOR_GONE'});
  assert.equal(f.db.isTransaction,false);
 }
});

test('normalized delta converges with complete public state through update, delete, append and derived image permissions',t=>{
 const f=fixture(t),before=f.reader.view(),next=structuredClone(f.state),removed=next.messages.splice(4,1)[0];
 next.messages[0].content='updated first';const added={id:randomUUID(),roleId:next.roles[0].id,sender:'assistant',type:'text',content:'new tail',createdAt:1000,status:'sent'};next.messages.push(added);next.roles[0].unread=3;next.settings.modules.actions={allowImages:false};next.revision++;
 f.save(next);f.journal.commitChanges({fromRevision:7,revision:8,upsert:[next.messages[0].id,added.id],deleted:[removed.id],fields:['roles','settings']});
 const delta=f.reader.view(before.cursor);assert.equal(delta.mode,'delta');assert.equal(delta.fromRevision,7);assert.deepEqual(ids(delta.changes.upsertMessages),[next.messages[0].id,added.id]);assert.deepEqual(delta.changes.deleteMessageIds,[removed.id]);
 const replica=S.publicState(f.state),updates=new Map(delta.changes.upsertMessages.map(message=>[message.id,message])),deleted=new Set(delta.changes.deleteMessageIds);
 replica.messages=replica.messages.filter(message=>!deleted.has(message.id)).map(message=>{const replacement=updates.get(message.id);updates.delete(message.id);return replacement||message;});replica.messages.push(...updates.values());Object.assign(replica,delta.changes.replace,{revision:delta.revision});
 assert.deepEqual(replica,S.publicState(next));assert.equal(delta.changes.replace.imageAvailability.allowImages,false);
 assert.deepEqual(f.reader.view(delta.cursor).changes,{upsertMessages:[],deleteMessageIds:[],replace:{}});
});

test('normalized substring matching preserves literal wildcards, Unicode and text around NUL bytes',t=>{
 const state=seed();state.messages[0].content='literal 100%_\\ [x]*? \0 İSTANBUL café 🤖你好';
 const cases=[['100%',true],['%_\\',true],['[x]*?',true],['\0',true],['İstanbul',true],['CAFÉ',true],['🤖你好',true],['cafe',false],['100_',false],['[x]***',false]];
 for(const normalized of [false,true]){
  const {reader}=fixture(t,{state,normalized});
  for(const [query,matches]of cases){
   const expected=matches?[state.messages[0].id]:[];
   assert.deepEqual(ids(reader.page({roleId:state.roles[0].id,limit:20,query}).messages),expected,JSON.stringify({normalized,query}));
   assert.deepEqual(ids(reader.globalSearch({query,limit:20}).messages),expected,JSON.stringify({normalized,query}));
  }
 }
 assert.equal(S.text('\0',1000),'\0','the existing text input contract preserves NUL bytes');
});

test('precise journal keeps only changed IDs, expires bounded history and resets incompatible changes',()=>{
 const journal=Sync.createJournal({revision:0,maxEntries:2,maxBytes:256}),initial=journal.describe(undefined,0);
 journal.commitChanges({fromRevision:0,revision:1,upsert:['one','one'],fields:['profile','profile']});
 journal.commitChanges({fromRevision:1,revision:2,deleted:['one'],upsert:['two']});
 const delta=journal.describe(initial.cursor,2);assert.equal(delta.mode,'delta');assert.deepEqual([...delta.ids],['one','two']);assert.deepEqual([...delta.fields],['profile']);
 journal.commitChanges({fromRevision:2,revision:3,fields:['settings']});assert.equal(journal.describe(initial.cursor,3).reason,'expired');assert.ok(journal.stats().descriptorBytes<=256);
 for(const mutation of [{reordered:true},{removedFields:true},{fromRevision:99},{upsert:['x'.repeat(300)]}]){
  const revision=journal.stats().revision,cursor=journal.describe(undefined,revision).cursor;
  journal.commitChanges({fromRevision:revision,revision:revision+1,...mutation});assert.equal(journal.describe(cursor,revision+1).mode,'reset');
 }
});

test('table counts and revisions follow local transactions and rollbacks without caching uncommitted values',t=>{
 const f=fixture(t),revision=f.reader.currentRevision();assert.equal(f.reader.messageCount(revision),11);
 f.db.exec('BEGIN IMMEDIATE');f.db.prepare('DELETE FROM messages WHERE id=?').run(f.state.messages[0].id);f.db.prepare("UPDATE app SET json=json_set(json,'$.revision',8) WHERE id=1").run();
 assert.equal(f.reader.currentRevision(),8);assert.equal(f.reader.messageCount(8),10);f.db.exec('ROLLBACK');
 assert.equal(f.reader.currentRevision(),7);assert.equal(f.reader.messageCount(7),11);
});

test('external commits refresh same-revision counts and rotate sync epoch; external rollback leaves cursors valid',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-sync-table-')),file=path.join(directory,'state.sqlite');
 // Keep the synthetic database for inspection, and close all handles at test completion.
 const f=fixture(t,{file}),other=new DatabaseSync(file);t.after(()=>other.close());const otherStore=MessageStore.create({db:other});
 const initial=f.reader.view();assert.equal(f.reader.messageCount(7),11);
 const next=structuredClone(f.state);next.messages.push({id:randomUUID(),roleId:next.roles[0].id,sender:'user',type:'text',content:'external tail',createdAt:1,status:'sent'});
 other.exec('BEGIN IMMEDIATE');otherStore.replace(next);assert.equal(f.reader.messageCount(7),11);other.exec('ROLLBACK');
 assert.equal(f.reader.view(initial.cursor).mode,'delta');
 other.exec('BEGIN IMMEDIATE');otherStore.replace(next);other.exec('COMMIT');
 assert.equal(f.reader.messageCount(7),12);const reset=f.reader.view(initial.cursor);assert.equal(reset.mode,'reset');assert.equal(reset.reason,'epoch');assert.notEqual(reset.epoch,initial.epoch);assert.ok(reset.state.messages.some(message=>message.content==='external tail'));
});

test('bootstrap metadata and heads stay in one read snapshot across an external commit',t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-sync-snapshot-')),f=fixture(t,{file:path.join(directory,'state.sqlite')}),other=new DatabaseSync(path.join(directory,'state.sqlite'));t.after(()=>other.close());
 const otherStore=MessageStore.create({db:other}),next=structuredClone(f.state);next.revision++;next.profile.name='external profile';next.messages.push({id:randomUUID(),roleId:next.roles[0].id,sender:'user',type:'text',content:'external snapshot tail',createdAt:1,status:'sent'});
 let committed=false;
 const reader=Sync.createReader({db:f.db,state:S,journal:f.journal,parse:json=>{
  const state=JSON.parse(json);
  if(!committed){committed=true;other.exec('BEGIN IMMEDIATE');otherStore.replace(next);other.exec('COMMIT');}
  return state;
 }});
 const before=reader.view();assert.equal(before.revision,7);assert.notEqual(before.state.profile.name,'external profile');assert.equal(before.state.messages.some(message=>message.content==='external snapshot tail'),false);
 const after=reader.view(before.cursor);assert.equal(after.mode,'reset');assert.equal(after.revision,8);assert.equal(after.state.profile.name,'external profile');assert.ok(after.state.messages.some(message=>message.content==='external snapshot tail'));assert.equal(f.db.isTransaction,false);
});

test('normalized heads and pages query indexes without reading the old message JSON array',t=>{
 const f=fixture(t),sql=[],parseSizes=[];
 const traced={function:(...args)=>f.db.function(...args),prepare:statement=>{sql.push(statement);return f.db.prepare(statement);},exec:statement=>f.db.exec(statement),get isTransaction(){return f.db.isTransaction;}};
 const reader=Sync.createReader({db:traced,parse:json=>{parseSizes.push(json.length);return JSON.parse(json);},state:S,journal:f.journal});
 reader.view();reader.page({roleId:f.state.roles[0].id,limit:3});reader.byIds(f.state.roles[0].id,[f.state.messages[0].id]);reader.globalSearch({query:'école',limit:2});
 assert.ok(sql.some(statement=>statement.includes('FROM messages WHERE role_id=? ORDER BY seq DESC LIMIT 1')));
 assert.equal(sql.some(statement=>statement.includes("'$.messages') AS m")||statement.includes('row_number()')),false);
 assert.ok(parseSizes.every(size=>size<JSON.stringify(f.state).length));
 const plan=f.db.prepare('EXPLAIN QUERY PLAN SELECT json FROM messages WHERE role_id=? ORDER BY seq DESC LIMIT 50').all(f.state.roles[0].id);
 assert.ok(plan.some(row=>row.detail.includes('idx_messages_role_seq')));
});

test('normalized reader remains compatible when only the original message indexes exist',t=>{
 const f=fixture(t);
 for(const index of ['idx_messages_search_seq','idx_messages_role_image_seq','idx_messages_role_link_seq'])f.db.exec('DROP INDEX IF EXISTS '+index);
 const reader=Sync.createReader({db:f.db,parse:JSON.parse,state:S,journal:f.journal}),roleId=f.state.roles[0].id;
 assert.deepEqual(ids(reader.page({roleId,limit:20,type:'image'}).messages),[f.state.messages[3].id,f.state.messages[4].id]);
 assert.deepEqual(ids(reader.page({roleId,limit:20,type:'link'}).messages),[f.state.messages[7].id]);
 assert.deepEqual(ids(reader.globalSearch({query:'🤖',limit:2}).messages),[f.state.messages[10].id]);
});

test('50000-message indexed reader keeps page/search/head work below whole-history materialization',t=>{
 const state=seed();state.messages=Array.from({length:50000},(_,i)=>({id:randomUUID(),roleId:state.roles[i%2].id,sender:'user',type:'text',content:'ÉCOLE needle '+i+' '+'.'.repeat(190),createdAt:1700000000000,status:i%7?'sent':'pending'}));
 const f=fixture(t,{state}),operations={page:[()=>f.reader.page({roleId:state.roles[0].id,limit:50}),50],search:[()=>f.reader.page({roleId:state.roles[0].id,limit:50,query:'école'}),50],pageDate:[()=>f.reader.page({roleId:state.roles[0].id,limit:50,from:1700000000000,to:1700086400000}),50],pending:[()=>f.reader.page({roleId:state.roles[0].id,limit:50,status:'pending'}),50],imageMiss:[()=>f.reader.page({roleId:state.roles[0].id,limit:50,type:'image'}),0],linkMiss:[()=>f.reader.page({roleId:state.roles[0].id,limit:50,type:'link'}),0],paymentMiss:[()=>f.reader.page({roleId:state.roles[0].id,limit:50,type:'payment'}),0],globalSearch:[()=>f.reader.globalSearch({query:'needle',limit:50}),50],globalOldest:[()=>f.reader.globalSearch({query:'needle 0 ',limit:50}),1],globalMiss:[()=>f.reader.globalSearch({query:'missing-keyword',limit:50}),0],byIds:[()=>f.reader.byIds(state.roles[0].id,[0,100,2000,49998].map(index=>state.messages[index].id)),4],heads:[()=>f.reader.view(),2]},timings={};
 for(const [name,[operation,expected]]of Object.entries(operations)){
  operation();const values=[];for(let i=0;i<20;i++){const start=performance.now();const result=operation();values.push(performance.now()-start);assert.equal(name==='heads'?result.state.messages.length:result.messages.length,expected);}
  values.sort((a,b)=>a-b);timings[name]={p50Ms:values[9],p95Ms:values[18]};
 }
 assert.equal(f.reader.messageCount(7),50000);assert.equal(JSON.parse(f.db.prepare('SELECT json FROM app WHERE id=1').get().json).messages.length,0);
 t.diagnostic(JSON.stringify({messageCount:50000,transport:'in-process SQLite reader; not HTTP',...timings}));
});

test('Station 3 C11 SQL groups 50,000 skewed matches before pagination, with totals and newest anchors',t=>{
  const state=seed(),[busy,other]=state.roles;
  state.messages=Array.from({length:50000},(_,i)=>({id:'message-'+i,roleId:i?busy.id:other.id,sender:'user',type:'text',content:'needle',createdAt:1,status:'sent'}));
  const {reader}=fixture(t,{state});
  const options={query:'needle',limit:1,group:true};
  const first=reader.globalSearch(options),last=reader.globalSearch({...options,beforeId:first.nextBeforeId});
  assert.deepEqual(ids(first.messages),['message-49999']);assert.equal(first.roleCounts[busy.id],49999);
  assert.deepEqual(ids(last.messages),['message-0']);assert.equal(last.roleCounts[other.id],1);assert.equal(last.hasMore,false);
});

for(const normalized of [true,false])test('Station 3 C16 searchable fields and recall redaction '+(normalized?'indexed':'legacy'),t=>{
  const state=seed(),[a,b]=state.roles;
  state.messages=[];
  S.message(state,a,'user','/api/media/'+'a'.repeat(64)+'.png','image',{meta:{caption:'图注雪山'}});
  for(const type of ['transfer','redpacket'])S.message(state,a,'user','转账',type,{meta:{note:'付款备注'}});
  const original=S.message(state,a,'user','不应再出现的文字');
  const reply=S.message(state,a,'user','继续聊天','text',{meta:{quote:S.quote(state,a.id,original.id)}});
  S.apply(state,'message.forward',{ids:[original.id,reply.id],mode:'merged',targetRoleId:b.id});
  S.apply(state,'message.forward',{ids:[original.id],mode:'individual',targetRoleId:b.id});
  const copy=state.messages.at(-1);
  S.message(state,b,'user','再引用','text',{meta:{quote:S.quote(state,b.id,copy.id)}});
  S.apply(state,'message.favorite',{id:copy.id});
  const {reader,save}=fixture(t,{state,normalized});
  const search=query=>reader.globalSearch({query,limit:10,group:true});
  assert.equal(search('图注雪山').messages.length,1);assert.equal(search('付款备注').roleCounts[a.id],2);
  assert.equal(search('不应再出现').messages.length,2);
  S.apply(state,'message.recall',{id:original.id});save(state);
  assert.equal(search('不应再出现').messages.length,0);
  assert.doesNotMatch(JSON.stringify(state.favorites),/不应再出现/);
  assert.doesNotMatch(JSON.stringify(reader.page({roleId:b.id,limit:10})),/不应再出现/);
});
