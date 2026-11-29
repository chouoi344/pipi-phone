// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),Stored=require('./fixtures/stored-state.cjs');
const {createApp}=require('../server.cjs');

function seed(){
  const state=S.initial();S.apply(state,'role.save',{name:'收藏来源'});
  const role=state.roles[0],message=S.message(state,role,'user','保存这句话');
  S.apply(state,'message.favorite',{id:message.id});
  return {state,role,message};
}

test('收藏持久保存好友，旧备份补来源，删除原消息后再次导入也保留好友',()=>{
  const {state,role,message}=seed(),source=()=>state.favorites[0];
  assert.equal(source().roleId,role.id);delete source().roleId;
  const old=S.publicState(state);
  assert.equal(old.favorites[0].roleId,role.id);assert.equal(source().roleId,undefined);
  const backup={format:'pipi-phone',version:1,state:S.backupState(state)};
  delete backup.state.favorites[0].roleId;
  const imported=S.validateBackup(backup,state);
  assert.equal(imported.favorites[0].roleId,role.id);
  S.apply(imported,'message.delete',{id:message.id});
  const favorite=S.validateBackup({...backup,state:S.backupState(imported)},state).favorites[0];
  assert.equal(favorite.messageId,undefined);assert.equal(favorite.roleId,role.id);
});

test('已有分页数据库重开后，仅凭收藏的消息编号也能补回好友',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-favorite-migrate-'));
  t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
  const options={dataDir,mediaTimers:false,host:'127.0.0.1',port:0};
  const {state,role}=seed();delete state.favorites[0].roleId;
  const first=createApp(options);
  try{Stored.writeState(first.db,state);}finally{await first.close();}
  const next=createApp(options);
  try{
    const meta=JSON.parse(next.db.prepare('SELECT json FROM app WHERE id=1').get().json);
    assert.equal(meta.favorites[0].roleId,role.id);assert.equal(meta.messages.length,0);
  }finally{await next.close();}
});

test('备份中跟随人设作息仅包含现有好友，旧孤立设置不阻塞恢复',()=>{
  const {state,role}=seed();
  state.engine.data.schedule={roleSettings:{[role.id]:{sleepProfile:'follow_persona'},deleted:{sleepProfile:'follow_persona'}}};
  const backup={format:'pipi-phone',version:1,state:S.backupState(state)};
  assert.deepEqual(backup.state.pipiCompatibility.followPersona.roles,[role.id]);
  const restored=S.validateBackup(backup,state);
  assert.equal(restored.engine.data.schedule.roleSettings[role.id].sleepProfile,'follow_persona');
  assert.equal(restored.engine.data.schedule.roleSettings.deleted,undefined);
});
