// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {sampleState}=require('../scripts/sample-data.cjs');
const memory=require('../lib/engine/modules/memory.cjs');
const store=require('../lib/engine/memory-store.cjs');
const registry=require('../lib/engine/registry.cjs');

function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-memory-policy-'));
  t.after(()=>{store.close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});});
  const state=sampleState(),roleId=state.roles[0].id;
  return {state,roleId,dataDir,getState:()=>state,mutate:fn=>({value:fn(state),state})};
}

test('old records are searchable beyond 400; stale mirror, tool result and profile cannot reintroduce an archived fact',async t=>{
  const f=fixture(t),{state,roleId,dataDir}=f;
  for(let i=0;i<430;i++)store.upsertCard(dataDir,state,roleId,{content:'第'+i+'次浇花',locked:true},{skipMirrorSync:true});
  const secret='金桔花瓣书签';
  const card=store.upsertCard(dataDir,state,roleId,{content:secret,importance:0.1});
  store.saveProfile(dataDir,state,roleId,{preferences:{收藏:[secret,'旧地图']}});
  const run=(name,args)=>memory.tools[0].execute(name,args,f);
  const result=await run('recall_memory',{query:secret});
  assert.ok(result.memories.some(m=>m.id===card.id));
  assert.ok(memory.selectForPrompt(state,roleId,secret,{dataDir}).some(m=>m.id===card.id));
  assert.ok((await memory.recallForPrompt(state,roleId,secret,f)).cards.some(m=>m.id===card.id));
  f.kind='chat';f.targetId='explicit-forget';state.messages.push({id:f.targetId,roleId,sender:'user',type:'text',status:'pending',content:'请忘掉金桔花瓣'});
  assert.equal((await run('forget_memory',{memoryId:card.id})).forgotten,true);
  state.memories.push({id:card.id,roleId,content:secret});
  assert.ok(memory.listMergedCards(state,roleId,{dataDir,status:'archived'}).some(c=>c.id===card.id));
  assert.ok(!JSON.stringify(await memory.recallForPrompt(state,roleId,secret,f)).includes(secret));
  assert.ok(!JSON.stringify(await run('recall_memory',{query:secret})).includes(secret));
  assert.ok(!JSON.stringify(memory.toolResultForAI('recall_memory',result,state,roleId,dataDir)).includes(secret));
  assert.equal((await run('memorize_memory',{content:secret})).saved,false);
  store.setCardStatus(dataDir,state,roleId,card.id,{status:'active'});
  assert.ok(JSON.stringify(await memory.recallForPrompt(state,roleId,secret,f)).includes(secret));
  registry.apply(state,'memory',{enabled:false});
  assert.deepEqual(memory.selectForPrompt(state,roleId,secret,{dataDir}),[]);
  assert.deepEqual(await memory.recallForPrompt(state,roleId,secret,f),{cards:[],profile:null,profileText:''});
});

test('changes to another friend preserve legacy-only memories beyond the mirror cap',t=>{
  const {state,roleId,dataDir}=fixture(t),otherId=state.roles[1].id;
  state.memories=Array.from({length:2950},(_,i)=>({id:'legacy-'+i,roleId:otherId,content:'记录'+i,createdAt:i+1}));
  store.upsertCard(dataDir,state,roleId,{content:'另一位好友的记录'});
  assert.equal(state.memories.filter(m=>m.roleId===otherId).length,2950);
  assert.equal(store.getCard(dataDir,state,otherId,'legacy-0').content,'记录0');
});

test('reflection switched off and back on while awaiting the model cannot write cards or profile updates',async t=>{
  const f=fixture(t),{state,roleId,dataDir}=f;
  state.messages.push({roleId,sender:'user',type:'text',content:'练习陶艺',status:'sent',createdAt:1});
  let finish;
  const inFlight=memory.extractForRole({...f,manual:true,modelApi:{call:()=>new Promise(resolve=>{finish=resolve;})}});
  registry.apply(state,'memory',{enabled:false});
  registry.apply(state,'memory',{enabled:true});
  finish({message:{content:JSON.stringify({memories:['练习陶艺'],profileUpdates:[{section:'preferences',field:'兴趣',value:'陶艺'}]})}});
  assert.deepEqual(await inFlight,[]);
  assert.equal(store.listCards(dataDir,state,roleId).length,0);
  assert.equal(store.formatProfileText(store.getProfile(dataDir,state,roleId)),'');
});

test('idle reflection failure defers its batch, leaving the next tick available for another friend',async t=>{
  const f=fixture(t),{state}=f;
  const at=Date.now(),attempts=[];
  state.settings.ai={models:[{id:'chat',sourceId:'s',model:'fixture-chat'}],sources:[{id:'s',baseUrl:'https://provider.invalid',key:'fixture'}],assign:{chat:'chat'}};
  state.engine.data.memory.cursors={};
  for(const r of state.roles){
    state.messages.push({roleId:r.id,sender:'user',type:'text',status:'sent',content:'测试记录',createdAt:at-7200000});
    state.engine.data.memory.cursors[r.id]={roundsSinceExtract:1,lastTurnAt:at-7200000};
  }
  const modelApi={call:async(s,{role})=>{
    attempts.push(role.id);
    if(role===state.roles[0])throw Error('测试服务暂不可用');
    return {message:{content:'{"memories":[]}'}};
  }};
  const tick=now=>memory.jobs[0].run({...f,now,isBusy:()=>false,modelApi});
  for(let i=0;i<4;i++)await tick(at+i*1000);
  assert.deepEqual(attempts,state.roles.map(r=>r.id));
  assert.equal(state.engine.data.memory.lastError.roleId,state.roles[0].id);
  await tick(at+86400000);
  assert.equal(attempts.length,3);
  assert.equal(attempts[2],state.roles[0].id);
});

test('关闭温和淡忘仍合并跨页手写重复卡，保留来源和用户锁，召回不加分',t=>{
  const {state:s,dataDir:d,roleId:id}=fixture(t);
  registry.apply(s,'memory',{enabled:true,enableDecay:false});
  const add=(card,source)=>store.upsertCard(d,s,id,{createdAt:1,importance:0.1,origin:'manual',...card},{skipMirrorSync:true,sourceMessages:source?[{id:source,content:source}]:[]});
  add({id:'first',content:'相同手写',locked:true,lockSource:'manual',sourceExcerpt:'原文甲'},'a');
  for(let n=0;n<420;n++)add({id:'old'+n,content:'旧事'+n,importance:0.3,origin:n%2?'manual':'auto'});
  add({id:'last',content:'相同手写',sourceExcerpt:'原文乙'},'b');
  assert.equal(memory.consolidateAndDecay(s,id,{dataDir:d}),0);
  assert.equal(store.listCards(d,s,id,{status:'archived'}).length,0);
  const cards=store.listCards(d,s,id,{limit:null});
  assert.equal(cards.length,421);
  const c=cards.find(c=>c.content==='相同手写');
  assert.equal(c.lockSource,'manual');assert.deepEqual(c.sourceMessageIds.sort(),['a','b']);
  assert.match(c.sourceExcerpt,/原文甲.*原文乙/);
  for(let n=0;n<20;n++)store.reinforceAccess(d,s,[c.id]);
  assert.equal(store.getCard(d,s,id,c.id).importance,0.1);
});

test('向量后台单工、总字数和张数上限、前台让行、模型切换与归档恢复、删除竞态',async t=>{
  const f=fixture(t),{state:s,roleId:id,dataDir:d}=f;
  s.memories=[];s.settings.ai={assign:{embedding:'e'},models:[{id:'e',sourceId:'p',model:'model1'}],sources:[{id:'p',baseUrl:'https://fixture.invalid'}]};
  registry.apply(s,'memory',{enabled:true,useEmbedding:true});
  for(let i=0;i<11;i++)store.upsertCard(d,s,id,{id:'c'+i,content:'卡'+i+(i===8?'长'.repeat(11900):''),status:i===9?'archived':'active'});
  const calls=[],gate=Promise.withResolvers();
  const run=(busy=false)=>memory.rebuildVectors({...f,isBusy:()=>busy,modelApi:{embed:async(_,texts)=>{
    calls.push(texts);
    assert.ok(texts.length<=8&&texts.join('').length<=12000);
    if(calls.length===1)await gate.promise;
    return texts.map(()=>[1,2]);
  }}});
  await run(true);assert.equal(calls.length,0);
  const first=run();await run();assert.equal(calls.length,1);
  store.deleteCard(d,s,id,'c0');gate.resolve();await first;
  assert.equal(store.getCard(d,s,id,'c0'),null);assert.equal(store.getVectors(d,s,['c0']).c0,undefined);
  await run();await run();const before=calls.length;await run();assert.equal(calls.length,before);
  store.setCardStatus(d,s,id,'c9',{status:'active'});await run();assert.deepEqual(calls.at(-1),['卡9']);
  const previous=memory.embeddingIdentity(s);
  s.settings.ai.models[0].model='model2';
  assert.deepEqual(store.getVectors(d,s,['c1'],memory.embeddingIdentity(s),2),{});
  await run();assert.deepEqual(store.getVectors(d,s,['c1'],previous,2),{});
  assert.deepEqual(store.getVectors(d,s,['c1'],memory.embeddingIdentity(s),2).c1,[1,2]);
  assert.deepEqual(store.getVectors(d,s,['c1'],memory.embeddingIdentity(s),3),{});
});

test('向量补建失败退避，正文重写后拒绝旧批次结果',async t=>{
  const f=fixture(t),{state:s,roleId:id,dataDir:d}=f;
  s.memories=[];s.settings.ai={assign:{embedding:'e'},models:[{id:'e',sourceId:'a',model:'v1'}]};
  registry.apply(s,'memory',{enabled:true,useEmbedding:true});
  const c=store.upsertCard(d,s,id,{id:'race',content:'初稿'});
  let calls=0;
  const run=now=>memory.rebuildVectors({...f,now,modelApi:{embed:async()=>{
    if(!calls++)throw Error('模拟临时失败');
    store.upsertCard(d,s,id,{...c,content:'新版本'});
    return [[1,0]];
  }}});
  await run(0);await run(59000);assert.equal(calls,1);
  await run(60001);assert.equal(calls,2);
  assert.deepEqual(store.getVectors(d,s,[c.id]),{});
});
