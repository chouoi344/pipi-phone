/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),Panel=require('../lib/engine/life-panel.cjs');
const pair={user:'  你在忙吗？\n',assistant:'嗯，在。慢慢说。  '};
function fixture(){const state=S.initial();S.apply(state,'role.save',{name:'示例好友'});return {state,role:state.roles[0]};}
function importLegacy(dialogs){
  const {state}=fixture(),backup=S.backupState(state);
  backup.roles[0].sampleDialogs=dialogs;
  return S.validateBackup({format:'pipi-phone',version:1,state:backup},state);
}
test('retired examples are read only for backward-compatible backup roundtrips',()=>{
  const limit={user:'😀'.repeat(150),assistant:'好'.repeat(300)};
  const state=importLegacy([pair,limit,{user:' \n',assistant:'\t'}]),id=state.roles[0].id;
  const backup=S.backupState(state);
  assert.ok(!('sampleDialogs' in backup.roles[0]));
  assert.deepEqual(backup.pipiCompatibility.retiredDialogs,{[id]:[pair,limit]});
  const again=S.validateBackup({format:'pipi-phone',version:1,state:backup},state);
  assert.deepEqual(S.backupState(again).pipiCompatibility.retiredDialogs,backup.pipiCompatibility.retiredDialogs);
  assert.doesNotMatch(JSON.stringify(S.publicState(again)),/sampleDialogs|retiredDialogs|你在忙吗/);
  for(const bad of [null,'bad',{},[null],Array(4).fill(pair),[{user:1,assistant:'回答'}],[{user:'😀'.repeat(151),assistant:'好'}],[{user:'问',assistant:' '}]])assert.throws(()=>importLegacy(bad));
  const restore=()=>S.validateBackup({format:'pipi-phone',version:1,state:backup},state);
  backup.roles[0].sampleDialogs=[pair];assert.throws(restore,/重复/);
  delete backup.roles[0].sampleDialogs;
  backup.pipiCompatibility.retiredDialogs.unknown=[pair];assert.throws(restore,/对应好友/);
  backup.pipiCompatibility.retiredDialogs={[id]:[{user:'半组'}]};assert.throws(restore,/不完整/);
});
test('creating and editing a friend cannot add examples or overwrite old archives',()=>{
  const {state,role}=fixture();
  S.apply(state,'role.save',{id:role.id,bio:'新的签名',sampleDialogs:[pair]});
  S.apply(state,'role.save',{name:'另一位好友',sampleDialogs:[pair]});
  assert.equal(role.bio,'新的签名');
  assert.ok(state.roles.every(item=>!Object.hasOwn(item,'sampleDialogs')));
  assert.doesNotMatch(JSON.stringify(S.backupState(state)),/retiredDialogs|sampleDialogs/);
  const old=importLegacy([pair]),id=old.roles[0].id;
  S.apply(old,'role.save',{id,bio:'其他字段的修改',sampleDialogs:[]});
  assert.deepEqual(S.backupState(old).pipiCompatibility.retiredDialogs,{[id]:[pair]});
  S.apply(old,'role.delete',{id});
  assert.doesNotMatch(JSON.stringify(S.backupState(old)),/你在忙吗/);
});
test('friend settings neither expose nor accept retired examples',async()=>{
  let state=importLegacy([pair]);const role=state.roles[0];
  const mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state,value};},ctx={getState:()=>state,mutate,runtime:{onUsage(){}}};
  const result=await Panel.act({roleId:role.id,action:'saveConfiguration',sections:{basic:{bio:'保留这个签名'}}},ctx);
  assert.equal(result.view.role.bio,'保留这个签名');
  for(const view of [result.view.role,result.state.roles[0],Panel.view(state,role.id).role])assert.ok(!Object.hasOwn(view,'sampleDialogs'));
  const before=JSON.stringify(state);
  await assert.rejects(Panel.act({roleId:role.id,action:'saveConfiguration',sections:{basic:{name:'不应落库',sampleDialogs:[pair]}}},ctx),/未知字段/);
  assert.equal(JSON.stringify(state),before);
});
test('streaming backup leaves 50000 ordinary message rows byte-identical without parsing the history',()=>{
  const raw=' {"id":"ordinary","content":"一条普通消息","meta":{"kind":"pat"}} ',parse=JSON.parse;
  let parsed=0;
  JSON.parse=(...args)=>{parsed++;return parse(...args);};
  try{for(let i=0;i<50000;i++)assert.equal(S.backupMessageJson(raw),raw);}
  finally{JSON.parse=parse;}
  assert.equal(parsed,0);
  const message={id:'notice',content:'已退还转账',meta:{kind:'payment-notice',transactionId:'payment',paymentType:'transfer',amountCents:10,actor:'user',action:'return'}};
  const compatible=JSON.parse(S.backupMessageJson(JSON.stringify(message)));
  assert.equal(compatible.meta.kind,undefined);assert.deepEqual(compatible.pipiCompatibility.meta,message.meta);
});
