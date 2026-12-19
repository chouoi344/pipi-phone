'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{chat}=require('./reply-chat-fixture.cjs');
for(const backup of [false,true])test('最新一轮超过真实容量，主模型零请求；备用='+backup,async t=>{
  const f=chat(t),primary=f.s.settings.ai.models[0];primary.maxContextTokens=8000;
  if(backup){f.s.settings.ai.models.push({...primary,id:'large',model:'large',maxContextTokens:128000});f.s.settings.ai.assign.chatFallbacks=['large'];}
  const persona='长'.repeat(40000);f.role.prompt=persona;const user=f.add('user','在吗');
  if(backup)assert.equal(await f.run(),'收到了。');else await assert.rejects(f.run(),{code:'CONTEXT_LIMIT',message:'人设和这一轮的消息太长，超过了当前模型的对话容量。请缩短人设，或换一个容量更大的模型。'});
  assert.deepEqual(f.requests.map(b=>b.model),backup?['large']:[]);assert.equal(f.role.prompt,persona);assert.equal(user.content,'在吗');
});
for(const value of [0,undefined])test('容量未确定时不拦正常聊天：'+value,async t=>{const f=chat(t);require('../lib/engine/model-catalog.cjs').resolveCapacity.mock.mockImplementation(async()=>({value}));f.add('user','在吗');assert.equal(await f.run(),'收到了。');assert.equal(f.requests.length,1);});

test('容量本身不够时连续压缩较早轮次，不把短人设误报成超容量',async t=>{
  const f=chat(t),model=f.s.settings.ai.models[0];model.maxContextTokens=3000;f.role.prompt='短人设';
  for(let i=0;i<20;i++){f.add('user','第'+i+'轮用户原话'.repeat(100));f.add('assistant','第'+i+'轮角色回复'.repeat(100));}
  f.add('user','最新一轮');
  assert.equal(await f.run(),'收到了。');
  assert.ok(f.requests.length>2);assert.match(JSON.stringify(f.requests[0]),/第0轮用户原话/);
  const body=JSON.stringify(f.requests.at(-1));assert.ok(body.includes('最新一轮'));assert.ok(!body.includes('第0轮用户原话'));assert.ok(body.includes('第19轮角色回复'));
});

test('摘要无效且原话完整保留仍超限时明确报错，不提交空摘要或跳过中段',async t=>{
  const f=chat(t,()=>({message:{content:'出游安排'.repeat(1100)}}));
  f.s.settings.ai.models[0].maxContextTokens=3000;
  for(let n=0;n<20;n++){f.add('user','第'+n+'轮提问'.repeat(100));f.add('assistant','第'+n+'轮回答'.repeat(100));}
  f.add('user','当前原话');
  const original=structuredClone(f.s.messages);
  await assert.rejects(f.run(),{code:'CONTEXT_LIMIT'});
  assert.equal(f.s.engine.summaries[f.role.id],undefined);
  assert.deepEqual(f.s.messages,original);
});
