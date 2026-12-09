'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),R=require('../lib/engine/response.cjs'),{fixture}=require('./reply-model-fixture.cjs');
const heading='**Considering the Morning**\nI think the user is just saying good morning casually here.';
const plan='I should consider how the character would react to this very personal message.\nMy response should strike a playful tone and stay consistent with the established persona.';
test('对齐 AstrBot：纯文本英文和标题不再猜测拦截，仅剥离明确思考标签',()=>{
  for(const x of [heading,plan,'**Weekend Plan**\n周六去爬山。','I miss you so much today.\nDid you remember to bring your umbrella this morning?']){
    assert.equal(R.leakedReasoning(x),false);
    assert.equal(R.englishDraftIndex(x),-1);
    assert.equal(R.beforeLeak(x),x);
  }
  assert.equal(R.visibleText('<think>'+plan+'</think>早啊。'),'早啊。');
});
test('真正请求：普通文本不触发无谓重试，仅消耗 1 次按次请求',async t=>{
  const {call,requests}=fixture(t,()=>({message:{content:heading}}));
  const r=await call({role:{prompt:''},messages:[{role:'user',content:'你好'}]});
  assert.equal(requests.length,1);
  assert.equal(r.message.content,heading);
});
