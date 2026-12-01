// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Store=require('../lib/message-store.cjs'),S=require('../lib/state.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');

function fixture(t,messages){
  const db=new DatabaseSync(':memory:'),state=sampleState();state.messages=messages||[];
  db.exec('CREATE TABLE app(id INTEGER PRIMARY KEY,json TEXT NOT NULL);CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);');
  db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(state));
  const store=Store.create({db});t.after(()=>db.close());
  return {db,store,state};
}
function message(id,extra={}){return {id,roleId:'friend',sender:'user',type:'text',status:'sent',content:'旧内容',createdAt:1,...extra};}
function write(db,store,draft){
  draft.state.revision++;const change=store.changes(draft);db.exec('BEGIN IMMEDIATE');
  try{store.apply(change);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
  store.accept(change);return change;
}

test('normalized migration preserves array order and all message fields, with Unicode search and media projections',t=>{
  const rows=[message('first',{content:'ÉCOLE www.example.com',meta:{quote:{messageId:'other',content:'引用'}}}),message('second',{type:'voice',meta:{audio:'/api/media/sound.wav',transcript:'你好École'}}),message('third',{type:'image',content:'/api/media/photo.png'})];
  const {db,store,state}=fixture(t,rows);let migrationMs;
  assert.equal(store.migrate(ms=>{migrationMs=ms;}),true);assert.ok(migrationMs>=0);
  assert.deepEqual(JSON.parse(db.prepare('SELECT json FROM app').get().json).messages,[]);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get().value,'table-v1');
  assert.deepEqual(Store.readState(db),state);
  assert.deepEqual(db.prepare('SELECT id,search_text,has_image,has_link FROM messages ORDER BY seq').all().map(row=>({...row})),[
    {id:'first',search_text:'école www.example.com',has_image:0,has_link:1},{id:'second',search_text:'你好école',has_image:0,has_link:0},{id:'third',search_text:'[图片]',has_image:1,has_link:0}
  ]);
  assert.equal(store.migrate(),false);assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n,3);
});

test('failed legacy migration leaves the complete old document and marker untouched',t=>{
  const {db,store}=fixture(t,[message('duplicate'),message('duplicate')]),before=db.prepare('SELECT json FROM app').get().json;
  assert.throws(()=>store.migrate(),/UNIQUE/);
  assert.equal(db.prepare('SELECT json FROM app').get().json,before);
  assert.equal(db.prepare('SELECT count(*) AS n FROM messages').get().n,0);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get(),undefined);
});

test('metadata-only transactions retain message limits and byte accounting without materializing history',t=>{
  const {db,store}=fixture(t,[message('a'),message('b')]);store.migrate();
  const draft=store.draft(Store.metadata(Store.readState(db)),false);
  Object.defineProperty(draft.state,Symbol.for('pipi.messageCount'),{value:draft.count});
  assert.equal(store.peekMessages(),undefined);assert.equal(draft.count(),2);
  S.limitBaseline(draft.state,store.size(draft.state));draft.state.profile.name='只改资料';
  const change=write(db,store,draft);S.limit(draft.state);
  assert.equal(store.peekMessages(),undefined);assert.equal(Store.readState(db).messages.length,2);
  assert.deepEqual(change.upsert,[]);assert.deepEqual(change.deleted,[]);
  assert.equal(store.size(draft.state,change),Buffer.byteLength(JSON.stringify(Store.readState(db))));
});

test('large startup migration commits in the isolated worker and keeps the server metadata small',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-message-worker-')),state=sampleState(),events=[];
  state.messages=Array.from({length:1000},(_,index)=>message('history-'+index,{roleId:state.roles[0].id}));
  const app=require('../server.cjs').createApp({dataDir:directory,initialState:()=>state,mediaTimers:false,storageProbe:(name,milliseconds)=>events.push({name,milliseconds})});
  t.after(async()=>{await app.close();assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});});
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM messages').get().n,1000);
  assert.equal(JSON.parse(app.db.prepare('SELECT json FROM app').get().json).messages.length,0);
  assert.equal(events.filter(row=>row.name==='messages.migrate').length,1);
  assert.ok(events.find(row=>row.name==='messages.migrate.total').milliseconds>=events.find(row=>row.name==='messages.migrate').milliseconds);
  assert.deepEqual(Store.readState(app.db).messages,state.messages);
});

test('warm metadata writes reuse the committed snapshot and reload after an external commit',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-metadata-write-')),events=[];
  const app=require('../server.cjs').createApp({dataDir:directory,mediaTimers:false,storageProbe:name=>events.push(name)});
  t.after(async()=>{await app.close();fs.rmSync(directory,{recursive:true,force:true});});
  const address=await app.listen(0,'127.0.0.1'),origin='http://127.0.0.1:'+address.port;
  const headers={Origin:origin,'Content-Type':'application/json','X-Pipi-State-Mode':'delta'};
  const post=(pathname,body)=>fetch(origin+pathname,{method:'POST',headers,body:JSON.stringify(body)});
  const setup=await post('/api/setup',{name:'样本',password:'Only-local-metadata-test'});
  assert.equal(setup.status,200);
  headers.Cookie=setup.headers.get('set-cookie').split(';')[0];
  headers['X-CSRF-Token']=(await setup.json()).csrfToken;
  const save=name=>post('/api/action',{type:'profile.save',payload:{name}});
  assert.equal((await save('预热')).status,200);
  events.length=0;
  assert.equal((await save('缓存修改')).status,200);
  assert.ok(events.includes('mutate.total'));
  assert.equal(events.slice(events.indexOf('mutate.start'),events.indexOf('mutate.total')).includes('select.metadata'),false);
  const external=new DatabaseSync(path.join(directory,'pipi.sqlite'));
  try{external.prepare("UPDATE app SET json=json_set(json,'$.profile.bio',?) WHERE id=1").run('外部提交');}finally{external.close();}
  assert.equal((await save('外部提交后的修改')).status,200);
  const state=Store.readState(app.db);
  assert.equal(state.profile.bio,'外部提交');
  assert.equal(state.profile.name,'外部提交后的修改');
});

test('startup recovers a partially delivered reply whose target was already sent, without changing delivered bubbles',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-message-resume-')),state=sampleState(),role=state.roles[0];
  state.messages=[];
  const target=S.message(state,role,'user','继续说','text',{status:'sent'}),first=S.message(state,role,'assistant','第一段');
  const E=require('../lib/engine/execution.cjs'),run=E.start(state,{id:'interrupted-turn',roleId:role.id});
  Object.assign(run,{targetId:target.id,answer:'第一段\n第二段',segments:['第一段','第二段'],delivered:1,pendingActionMessages:[]});
  const app=require('../server.cjs').createApp({dataDir:directory,initialState:()=>state,mediaTimers:false});
  t.after(async()=>{await app.close();assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});});
  const recovered=Store.readState(app.db),saved=recovered.engine.data.execution.runs[run.id];
  assert.equal(saved.status,'interrupted');assert.equal(saved.resumeDelivery,true);assert.equal(saved.delivered,1);
  assert.equal(recovered.messages.find(message=>message.id===target.id).status,'error');
  assert.match(recovered.messages.find(message=>message.id===target.id).error,/继续接收/);
  assert.deepEqual(recovered.messages.filter(message=>message.sender==='assistant'),[first]);
});

test('scoped writes preserve immutable old snapshots and report only actual row changes and exact byte sizes',t=>{
  const {db,store}=fixture(t,[message('a',{meta:{quote:{content:'原引用'}}}),message('b')]);store.migrate();
  const old=store.messages(),draft=store.draft(Store.metadata(Store.readState(db)),{ids:['a'],append:true});
  Object.defineProperty(draft.state,Symbol.for('pipi.messageCount'),{value:draft.count});
  draft.state.messages[0].meta.quote.content='改过的引用';draft.state.messages.push(message('c',{sender:'assistant',content:'新增😀'}));
  const change=write(db,store,draft);
  assert.deepEqual(change.upsert.map(row=>row.message.id),['a','c']);assert.deepEqual(change.deleted,[]);
  assert.equal(change.upsert[0].previous,old[0]);assert.equal(change.upsert[1].previous,undefined);
  assert.equal(old[0].meta.quote.content,'原引用');assert.equal(old.length,2);
  assert.equal(store.messages()[1],old[1]);assert.equal(store.byId('c').content,'新增😀');
  assert.throws(()=>{store.messages()[0].meta.quote.content='污染';},TypeError);
  assert.equal(store.size(draft.state),Buffer.byteLength(JSON.stringify(Store.readState(db))));
  const same=store.draft(Store.metadata(Store.readState(db)),{ids:['a'],append:true});
  assert.deepEqual(write(db,store,same).upsert,[]);assert.equal(store.messages()[0],change.upsert[0].message);
});

test('deletion, middle insertion, and failed transactions retain exact ordering and rollback both storage layers',t=>{
  const {db,store}=fixture(t,[message('a'),message('b'),message('c')]);store.migrate();
  const draft=store.draft(Store.metadata(Store.readState(db)));
  draft.state.messages.splice(1,1,message('middle'));const change=write(db,store,draft);
  assert.equal(change.reordered,true);assert.deepEqual(change.deleted,['b']);
  assert.deepEqual(Store.readState(db).messages.map(row=>row.id),['a','middle','c']);
  const before=Store.readState(db),old=store.messages(),broken=store.draft(structuredClone(Store.metadata(before)),{ids:['a'],append:true});
  broken.state.profile.name='不应提交';broken.state.messages[0].content='不应提交';
  db.exec('BEGIN IMMEDIATE');store.apply(store.changes(broken));db.exec('ROLLBACK');
  assert.deepEqual(Store.readState(db),before);assert.equal(store.messages(),old);
});

test('sparse deletion loads only targets and dependent quotes, retaining favorites and old snapshots',t=>{
  const {db,store}=fixture(t,[message('a'),message('b'),message('c',{meta:{quote:{messageId:'a',content:'保留原话'}}})]);
  const initial=Store.readState(db);initial.favorites.push({id:'favorite',messageId:'a',type:'text',content:'旧内容',createdAt:1});db.prepare('UPDATE app SET json=?').run(JSON.stringify(initial));store.migrate();
  const remove=id=>{
    const draft=store.draft(Store.metadata(Store.readState(db)),{sparse:true,references:true,ids:[id]});
    Object.defineProperty(draft.state,Symbol.for('pipi.messageCount'),{value:draft.count});
    Object.defineProperty(draft.state,Symbol.for('pipi.limitBytes'),{value:()=>store.size(draft.state,store.changes(draft))});
    S.limitBaseline(draft.state,store.size(draft.state));S.apply(draft.state,'message.delete',{id});return write(db,store,draft);
  };
  assert.equal(store.peekMessages(),undefined);const change=remove('a');assert.equal(store.peekMessages(),undefined);
  assert.deepEqual(change.deleted,['a']);assert.deepEqual(change.upsert.map(row=>row.message.id),['c']);
  const after=Store.readState(db);assert.deepEqual(after.messages.map(row=>row.id),['b','c']);
  assert.equal(after.messages[1].meta.quote.content,'保留原话');assert.equal(after.messages[1].meta.quote.unavailable,'deleted');assert.equal(after.messages[1].meta.quote.messageId,undefined);
  assert.equal(after.favorites[0].content,'旧内容');assert.equal(after.favorites[0].messageId,undefined);
  const old=store.messages();remove('b');assert.equal(old.length,2);assert.deepEqual(store.messages().map(row=>row.id),['c']);assert.equal(store.messages()[0],old[1]);
});

test('server read caching detects external and rolled-back writes without re-embedding message history',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-message-cache-')),initial=sampleState();
  const role=initial.roles[0];initial.messages=[message(S.id(),{roleId:role.id})];
  const app=require('../server.cjs').createApp({dataDir:directory,initialState:()=>initial,mediaTimers:false,host:'127.0.0.1',port:0});let writer;
  t.after(async()=>{writer?.close();await app.close();assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});});
  await app.listen();const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function request(route,body){const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf})},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;assert.equal(response.status,200,JSON.stringify(value));return value;}
  await request('/api/setup',{password:'Isolated-message-store-test!'});
  assert.equal((await request('/api/state')).messages[0].content,'旧内容');
  writer=new DatabaseSync(path.join(directory,'pipi.sqlite'));
  writer.prepare("UPDATE messages SET json=json_set(json,'$.content','外部更新'),search_text='外部更新' WHERE id=?").run(initial.messages[0].id);
  assert.equal((await request('/api/state')).messages[0].content,'外部更新');
  app.db.exec('BEGIN IMMEDIATE');app.db.prepare("UPDATE messages SET json=json_set(json,'$.content','尚未提交') WHERE id=?").run(initial.messages[0].id);
  assert.equal((await request('/api/state')).messages[0].content,'尚未提交');app.db.exec('ROLLBACK');
  assert.equal((await request('/api/state')).messages[0].content,'外部更新');
  assert.equal(JSON.parse(app.db.prepare('SELECT json FROM app').get().json).messages.length,0);
});
