// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const Store=require('../lib/message-store.cjs'),S=require('../lib/state.cjs');

function legacy(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-legacy-quotes-')),file=path.join(dir,'pipi.sqlite');
  const db=new DatabaseSync(file);t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true});});
  const state=S.initial();S.apply(state,'role.save',{name:'引用样本'});const roleId=state.roles[0].id;
  const row=(id,content,quote)=>({id,roleId,type:'text',sender:'user',status:'sent',createdAt:Date.now(),content,...(quote?{meta:{quote}}:{})});
  state.messages=[row('a','原文'),row('other','同样保留')];
  const quote=S.quote(state,roleId,'a');
  state.messages.push(row('reply','第一条引用',quote),row('second','第二条引用',quote));
  state.messages.push(row('nested','引用回复',S.quote(state,roleId,'reply')));
  state.favorites.push({id:'favorite',messageId:'a',type:'text',content:'原文',createdAt:1});
  db.exec('CREATE TABLE app(id INTEGER PRIMARY KEY,json TEXT NOT NULL);CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  db.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(state));
  const store=Store.create({db});assert.equal(store.normalized(),false);
  const draft=(ids,references)=>store.draft(Store.metadata(Store.readState(db)),{ids,sparse:true,references});
  function save(draft,type,payload){
    S.apply(draft.state,type,payload);
    const change=store.changes(draft);db.exec('BEGIN IMMEDIATE');
    try{store.apply(change);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
    store.accept(change);
  }
  function reload(){
    const reader=new DatabaseSync(file,{readOnly:true});
    try{
      assert.equal(reader.prepare('SELECT count(*) AS n FROM messages').get().n,0);
      return Store.readState(reader);
    }finally{reader.close();}
  }
  return {store,draft,save,reload,roleId};
}

test('deleting an inline legacy message keeps detached quote snapshots after reopening',t=>{
  const f=legacy(t),before=f.store.messages(),draft=f.draft(['a'],true);
  const nested=draft.state.messages.find(m=>m.id==='nested');
  assert.equal(nested,before.find(m=>m.id==='nested'));
  f.save(draft,'message.delete',{id:'a'});
  const saved=f.reload();assert.deepEqual(saved.messages.map(m=>m.id),['other','reply','second','nested']);
  for(const id of ['reply','second']){
    const original=before.find(m=>m.id===id).meta.quote,{messageId,...snapshot}=original;
    assert.equal(messageId,'a');
    assert.deepEqual(saved.messages.find(m=>m.id===id).meta.quote,{...snapshot,unavailable:'deleted'});
  }
  assert.deepEqual(saved.messages[3],nested);assert.equal(saved.favorites[0].messageId,undefined);assert.equal(saved.favorites[0].content,'原文');
});

test('legacy scopes keep unrelated quotes frozen when references are disabled or a target has no replies',t=>{
  const f=legacy(t),original=f.store.messages(),noReferences=f.draft(['a'],false);
  for(let i=1;i<original.length;i++)assert.equal(noReferences.state.messages[i],original[i]);
  const draft=f.draft(['other'],true);
  for(const [i,row] of original.entries())if(row.id!=='other')assert.equal(draft.state.messages[i],row);
  f.save(draft,'message.delete',{id:'other'});
  assert.deepEqual(f.reload().messages,original.filter(m=>m.id!=='other'));
});

test('a legacy recall keeps the original quote text and uses the existing recalled status',t=>{
  const f=legacy(t),draft=f.draft(['a'],true);
  f.save(draft,'message.recall',{id:'a'});
  const rows=f.reload().messages;
  assert.equal(rows[0].meta.kind,'recalled');
  for(const reply of rows.filter(row=>['reply','second'].includes(row.id))){
    assert.equal(reply.meta.quote.messageId,undefined);assert.equal(reply.meta.quote.unavailable,'recalled');assert.equal(reply.meta.quote.content,'原文');
  }
  assert.equal(rows.at(-1).meta.quote.messageId,'reply');
});
