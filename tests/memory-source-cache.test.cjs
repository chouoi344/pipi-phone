'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const Memory=require('../lib/engine/modules/memory.cjs'),Registry=require('../lib/engine/registry.cjs'),{sampleState}=require('../scripts/sample-data.cjs');
test('one recall reuses compact source rows across 1000 cards and 24 message ids',async t=>{
 const state=sampleState(),roleId=state.roles[0].id;Registry.apply(state,'memory',{maxInjectCount:30,useEmbedding:false});state.messages=[];const ids=Array.from({length:24},(_,i)=>'source-'+i),rows=new Map(ids.map(id=>[id,{role_id:roleId,kind:'text',fwd:null}]));state.memories=Array.from({length:1000},(_,i)=>({id:'card-'+i,roleId,content:'常用记忆内容 '+i,createdAt:i+1}));state.engine.data.memory??={};state.engine.data.memory.meta=Object.fromEntries(state.memories.map(card=>[card.id,{sourceMessageIds:ids}]));let sourceQueries=0,fullQueries=0;
 const started=performance.now();const recalled=await Memory.recallForPrompt(state,roleId,'常用记忆',{getMessageSource:id=>{sourceQueries++;return rows.get(id);},getRoleMessage:()=>{fullQueries++;return {roleId,meta:{}};},getMessageRole:()=>roleId});const elapsed=performance.now()-started;
 assert.equal(recalled.cards.length,30);assert.equal(sourceQueries,24);assert.equal(fullQueries,0);
 t.diagnostic(`recall duration: ${elapsed.toFixed(1)}ms; source queries: ${sourceQueries}; full queries: ${fullQueries}`);
});
test('compact source metadata keeps recalled, forwarded and other-role rules unchanged',()=>{
 const roleId='role-a',rows=new Map([['recalled',{role_id:roleId,kind:'recalled',fwd:null}],['forwarded',{role_id:roleId,kind:'text',fwd:'role-b'}],['foreign',{role_id:'role-b',kind:'text',fwd:null}],['own-forward',{role_id:roleId,kind:'text',fwd:roleId}]]),source=id=>rows.get(id);
 const valid=ids=>Memory.validSources({roleId,sourceMessageIds:ids},{messages:[]},roleId,null,null,source);
 assert.equal(valid(['missing']),true);assert.equal(valid(['recalled']),false);assert.equal(valid(['forwarded']),false);assert.equal(valid(['foreign']),false);assert.equal(valid(['own-forward']),true);
});
test('read stamp checks source again instead of trusting recall cache',()=>{
 const state=sampleState(),roleId=state.roles[0].id;Registry.apply(state,'memory',{enabled:true});const card={id:'stamp-card',roleId,content:'有来源的记忆',status:'active',sourceMessageIds:['source']};state.memories=[{id:card.id,roleId,content:card.content,createdAt:1}];state.engine.data.memory??={};state.engine.data.memory.meta={[card.id]:{sourceMessageIds:['source']}};const stamp=Memory.createReadStamp(state,roleId,[card]);let source={role_id:roleId,kind:'text',fwd:null},reads=0;const getMessageSource=()=>{reads++;return source;};
 assert.equal(Memory.readStampValid(state,roleId,stamp,null,null,null,getMessageSource),true);source={role_id:roleId,kind:'recalled',fwd:null};assert.equal(Memory.readStampValid(state,roleId,stamp,null,null,null,getMessageSource),false);assert.equal(reads,2);
});
