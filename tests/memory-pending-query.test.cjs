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

function trip(){
  const state=sampleState(),roleId=state.roles[0].id;
  state.memories=[];state.messages=[];
  R.apply(state,'memory',{enabled:true,maxInjectCount:8});
  Object.assign(state.settings.ai.assign,{embedding:'',rerank:''});
  const add=(id,content)=>Store.upsertCard(null,state,roleId,{id,content,importance:.6});
  for(const [i,plan] of ['去茶园','看日出','带相机','逛夜市','吃早餐','坐高铁','带雨伞','游西湖','买龙井','拍合影'].entries())
    add('trip'+i,'杭州旅行想'+plan);
  add('hotel','酒店订的是栖湖小院，离西湖很近。');
  return {state,roleId};
}

test('同一次旅行有多张记忆，未配置检索模型时能靠酒店二字找到酒店名',async()=>{
  const {state,roleId}=trip();
  const result=await Memory.recallForPrompt(state,roleId,'杭州旅行，订的酒店叫什么来着？');
  assert.equal(result.cards.length,8);
  assert.ok(result.cards.some(c=>c.id==='hotel'));
});

test('重排给出的顺序用于选卡，部分结果沿用第一轮补齐，失败仍可本地回忆',async()=>{
  const {state,roleId}=trip(),q='杭州旅行';
  const local=(await Memory.recallForPrompt(state,roleId,q)).cards.map(c=>c.id);
  assert.ok(!local.includes('hotel'));
  state.settings.ai.assign.rerank='fixture';
  for(const mode of ['ranked','partial','empty','failed']){
    let calls=0;
    const result=await Memory.recallForPrompt(state,roleId,q,{modelApi:{async rerank(s,query,documents,{topN}){
      calls++;assert.equal(query,q);assert.equal(topN,8);
      const hotel=documents.findIndex(doc=>doc.includes('栖湖小院'));
      assert.ok(hotel>=0);
      if(mode==='failed')throw Error('模拟不可用');
      if(mode==='empty')return [];
      if(mode==='partial')return [{index:hotel,score:-1}];
      return [{index:2,score:.53},{index:hotel,score:.99}];
    }}});
    assert.equal(calls,1);
    const expected=mode==='ranked'?['hotel',local[2],...local.filter((_,i)=>i!==2)]:
      mode==='partial'?['hotel',...local]:local;
    assert.deepEqual(result.cards.map(c=>c.id),expected.slice(0,8),mode);
  }
});
