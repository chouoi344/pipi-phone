'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sampleState}=require('../scripts/sample-data.cjs');
const Memory=require('../lib/engine/modules/memory.cjs'),Store=require('../lib/engine/memory-store.cjs'),R=require('../lib/engine/registry.cjs');

function fixture(){
  const state=sampleState(),roleId=state.roles[0].id,other=state.roles[1].id;
  R.apply(state,'memory',{maxInjectCount:1,useEmbedding:true});
  state.messages=[
    {id:'old',roleId,sender:'user',type:'text',status:'sent',content:'上一轮薰衣草',createdAt:1},
    {id:'reply',roleId,sender:'assistant',type:'text',status:'sent',content:'旧回复',createdAt:2},
    {id:'first',roleId,sender:'user',type:'text',status:'pending',content:'本轮金桔',createdAt:3},
    {id:'other',roleId:other,sender:'user',type:'text',status:'pending',content:'别人的消息',createdAt:4},
    {id:'target',roleId,sender:'user',type:'voice',status:'pending',content:'/api/media/voice.mp3',meta:{transcript:'这条是语音补充'},createdAt:5}
  ];
  state.memories=[];
  for(let i=0;i<10;i++)Store.upsertCard(null,state,roleId,{id:'memory-'+i,content:i===9?'本轮金桔':'上一轮薰衣草 '+i,createdAt:i+1});
  state.settings.ai.assign.embedding='fixture-embedding';state.settings.ai.assign.rerank='fixture-rerank';
  const queries=[],modelApi={embed:async(s,q)=>{queries.push(['embedding',q]);return [1,0];},rerank:async(s,q)=>{queries.push(['rerank',q]);return [];}};
  return {state,roleId,queries,modelApi,getState:()=>state};
}

test('beforeAssemble recalls the merged current pending turn through target, with no previous sent or later input',async()=>{
  const f=fixture();f.state.messages.push({id:'later',roleId:f.roleId,sender:'user',type:'text',status:'pending',content:'未进入此轮',createdAt:6});
  const before=structuredClone(f.state.messages),ctx={...f,targetId:'target'};
  await Memory.hooks.beforeAssemble(ctx);
  assert.deepEqual(f.queries,[['embedding','本轮金桔\n这条是语音补充'],['rerank','本轮金桔\n这条是语音补充']]);
  assert.equal(ctx.recalledMemories[0].content,'本轮金桔');assert.deepEqual(f.state.messages,before);
});

test('direct recall uses pending text and transcript once, and an explicit query remains exact',async()=>{
  const f=fixture();await Memory.recallForPrompt(f.state,f.roleId,undefined,f);
  assert.deepEqual(f.queries,[['embedding','本轮金桔\n这条是语音补充'],['rerank','本轮金桔\n这条是语音补充']]);
  f.queries.length=0;await Memory.recallForPrompt(f.state,f.roleId,'明确的工具检索',f);
  assert.deepEqual(f.queries,[['embedding','明确的工具检索'],['rerank','明确的工具检索']]);
});

test('a role without pending input never reuses the last sent query; long pending input keeps its latest text',async()=>{
  const f=fixture();f.state.messages=f.state.messages.filter(message=>message.status==='sent');
  await Memory.hooks.beforeAssemble({...f});assert.deepEqual(f.queries,[]);
  f.state.messages.push({id:'long',roleId:f.roleId,sender:'user',type:'text',status:'pending',content:'旧'.repeat(1200)+'最新金桔',createdAt:3});
  await Memory.hooks.beforeAssemble({...f,targetId:'long'});
  assert.equal(f.queries[0][1].length,1000);assert.ok(f.queries.every(([,q])=>q.endsWith('最新金桔')));assert.ok(f.queries.every(([,q])=>!q.includes('上一轮薰衣草')));
});
