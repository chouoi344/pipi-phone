/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),Panel=require('../lib/engine/life-panel.cjs');
const pair={user:'  你在忙吗？\n',assistant:'嗯，在。慢慢说。  '};
function fixture(){const state=S.initial();S.apply(state,'role.save',{name:'示例好友'});return {state,role:state.roles[0]};}
test('sample dialogs share the existing UTF-16 limit, preserve meaningful whitespace and omit entirely blank pairs',()=>{
  assert.deepEqual(S.sampleDialogs(undefined),[]);assert.deepEqual(S.sampleDialogs([]),[]);assert.deepEqual(S.sampleDialogs([{user:' \n',assistant:'\t'}]),[]);
  assert.deepEqual(S.sampleDialogs([pair]),[pair]);assert.deepEqual(S.sampleDialogs([{user:'😀'.repeat(150),assistant:'好'.repeat(300)}])[0],{user:'😀'.repeat(150),assistant:'好'.repeat(300)});
  assert.throws(()=>S.sampleDialogs([{user:'😀'.repeat(151),assistant:'好'}]),/300/);
  assert.throws(()=>S.sampleDialogs([{user:'你好',assistant:'  '}]),/第 1 组/);assert.throws(()=>S.sampleDialogs([{user:'',assistant:''},{user:'\n',assistant:'回答'}]),/第 2 组/);
  for(const bad of [null,'bad',{},[null],Array(4).fill(pair),[{user:1,assistant:'回答'}],[{user:'x'.repeat(301),assistant:'回答'}]])assert.throws(()=>S.sampleDialogs(bad));
});
test('role save, partial saves and backup import preserve or explicitly clear dialog pairs',()=>{
  const {state,role}=fixture();assert.deepEqual(role.sampleDialogs,[]);
  S.apply(state,'role.save',{id:role.id,sampleDialogs:[pair]});S.apply(state,'role.save',{id:role.id,bio:'其他字段的修改'});assert.deepEqual(role.sampleDialogs,[pair]);
  const backup={format:'pipi-phone',version:1,state:S.backupState(state)};assert.deepEqual(S.validateBackup(backup,state).roles[0].sampleDialogs,[pair]);
  backup.state.roles[0].sampleDialogs=[{user:'只有半边',assistant:''}];assert.throws(()=>S.validateBackup(backup,state),/第 1 组/);assert.deepEqual(role.sampleDialogs,[pair]);
  S.apply(state,'role.save',{id:role.id,sampleDialogs:[]});assert.deepEqual(role.sampleDialogs,[]);
});
test('workbench saveConfiguration, response DTO and an independent life view all carry the same examples',async()=>{
  let {state,role}=fixture();const mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state,value};},ctx={getState:()=>state,mutate,runtime:{onUsage(){}}};
  const result=await Panel.act({roleId:role.id,action:'saveConfiguration',sections:{basic:{sampleDialogs:[pair]}}},ctx);
  assert.deepEqual(result.view.role.sampleDialogs,[pair]);assert.deepEqual(result.state.roles[0].sampleDialogs,[pair]);assert.deepEqual(Panel.view(state,role.id).role.sampleDialogs,[pair]);
  const before=JSON.stringify(state);
  await assert.rejects(Panel.act({roleId:role.id,action:'saveConfiguration',sections:{basic:{name:'不应落库',sampleDialogs:[{user:'半组',assistant:''}]}}},ctx),/第 1 组/);assert.equal(JSON.stringify(state),before);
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
