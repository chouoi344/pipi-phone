'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),R=require('../lib/engine/response.cjs'),{fixture}=require('./reply-model-fixture.cjs');
const heading='**Considering the Morning**\nI think the user is just saying good morning casually here.';
const plan='I should consider how the character would react to this very personal message.\nMy response should strike a playful tone and stay consistent with the established persona.';
test('中文回复在草稿前截住，正常的标题和英文照发',()=>{
  for(const x of [heading,plan]){assert.ok(R.leakedReasoning(x));assert.equal(R.beforeLeak(x),'');assert.equal(R.beforeLeak('早啊。\n'+x),'早啊。');assert.equal(R.leakedReasoning(x,{allowForeign:true}),false);}
  for(const x of ['**Weekend Plan**\n周六去爬山。','**Response**\n好的。','**Evaluating Options**\n我觉得A更好。','**Considering the Morning**\n\n早啊，刚醒吗？','I miss you so much today.\nDid you remember to bring your umbrella this morning?','I should respond to you sooner, sorry about that, my phone was dead all afternoon.'])assert.equal(R.leakedReasoning(x),false);
});
test('真正请求：普通中文聊天的草稿触发重试，人设、旧用户消息或本轮外语可放行',async t=>{
  let content=heading;const {call,requests}=fixture(t,()=>{const text=content;content='早啊。';return {message:{content:text}};});
  for(const [prompt,users,expected] of [['',['你好'],2],['He grew up in London and loves tea.',['ok'],2],['',['这部电影的英文名字很美'],2],['我们用英语聊天吧',['继续'],1],['',['我想练英语','继续'],1],['',['What would you like?\n<turn_context>本轮信息</turn_context>'],1],['',['日本語でお願いします'],1]]){
    const n=requests.length;content=heading;const r=await call({role:{prompt},messages:users.map(content=>({role:'user',content}))});assert.equal(requests.length-n,expected);assert.equal(r.message.content,expected===2?'早啊。':heading);
  }
});

for(const twice of [false,true])test('带工具的思考草稿不能成为回复或执行付款：'+twice,async t=>{
  const {chat}=require('./reply-chat-fixture.cjs');
  const f=chat(t,(_body,n)=>n===1||twice?{message:{content:heading,tool_calls:[
    {id:'call_transfer',type:'function',function:{name:'wallet_action',arguments:'{"operation":"send_transfer","amountYuan":5}'}}
  ]}}:{message:{content:'早啊。'}});
  f.s.wallet.roleBalances[f.role.id]=1000;f.add('user','早上好');
  const executeTool=t.mock.fn(async()=>({ok:true}));
  const options={tools:[{type:'function',function:{name:'wallet_action'}}],executeTool};
  if(twice)await assert.rejects(f.run(options),{message:'模型把思考过程当成了回复'});
  else assert.equal(await f.run(options),'早啊。');
  assert.equal(f.requests.length,2);
  assert.equal(f.s.wallet.roleBalances[f.role.id],1000);
  assert.deepEqual(f.s.wallet.transactions,[]);
  assert.equal(executeTool.mock.callCount(),0);
});
