'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./reply-model-fixture.cjs');
const P='今天的风特别大，我出门的时候差点被吹走了，路边的树叶一直哗啦啦地响个不停。';
test('第 3 站：不再按历史重复删改长句，每个回复仍只调用一次模型',async t=>{
  let content;const f=fixture(t,()=>({message:{content}}));
  for(const [text,old,user] of [[P+'\n\n'+P,'','嗯'],[P+'\n'+P+'\n'+P,'','嗯'],[P+'\n你那边呢？',P,'嗯'],[P,P,'嗯'],[P,P,'重复一下'],[P+P,P,'再唱一遍'],[P+P,'','把这句重复三遍'],['好想你。'.repeat(3),'','嗯'],[P.replace('特别大','不算大'),P,'嗯'],['你刚才说“'+P+'”是真的吗？',P,'嗯'],['她说：“昨天。'+P+'明天呢？”',P,'嗯'],['```\n'+P+'\n'+P+'\n```','','嗯']]){
    const n=f.requests.length;content=text;const r=await f.call({messages:[{role:'assistant',content:old},{role:'user',content:user}]});assert.equal(r.message.content,text);assert.equal(f.requests.length-n,1);
  }
});

const earlier='我带着两只杯子站在桥边。',later='你到路口的时候给我打个电话。',fresh='现在我在花店。';
const history=(user='搬去哪里了？')=>[
  {role:'user',content:'你去哪里？'},{role:'assistant',content:earlier},
  {role:'user',content:'等我五分钟。'},{role:'assistant',content:later},
  {role:'user',content:user}
];
test('第 3 站：跨服务商原样保留AI回复，不再剥离历史句或抛出 PROVIDER_REPEAT',async t=>{
  let content;
  const f=fixture(t,()=>({message:{content}}));
  for(const name of ['chat','gemini-demo','domestic-custom']){
    f.s.settings.ai.models[0].model=name;
    content=earlier+(name==='chat'?'\n':name==='gemini-demo'?' ':'')+later+fresh;
    const n=f.requests.length,result=await f.call({messages:history()});
    assert.equal(result.message.content,content);
    assert.equal(f.requests.length-n,1);
  }
  content=earlier+later;
  assert.equal((await f.call({messages:history('打一遍给我看')})).message.content,earlier+later);
});
test('第 3 站：分片正文原样交付，保留协议字段和工具签名',async t=>{
  const signature='synthetic-signature';
  const tool={id:'once',type:'function',function:{name:'pat_user',arguments:'{}'},extra_content:{google:{thought_signature:signature}}};
  const f=fixture(t,()=>({message:{content:[{type:'text',text:earlier},{type:'text',text:later},{type:'text',text:fresh}],reasoning_content:'opaque',tool_calls:[tool]}}));
  const {message}=await f.call({messages:history()});
  assert.equal(require('../lib/engine/response.cjs').dialogueText(message),[earlier,later,fresh].join('\n'));
  assert.equal(message.reasoning_content,'opaque');
  assert.deepEqual(message.tool_calls,[tool]);
  assert.equal(f.requests.length,1);
});
test('第 3 站：带工具调用时同时保留正文和本轮调用',async t=>{
  const tool={id:'once',type:'function',function:{name:'pat_user',arguments:'{}'}};
  const f=fixture(t,()=>({message:{content:earlier+later,tool_calls:[tool]}}));
  const messages=history();
  messages.splice(2,0,{role:'tool',tool_call_id:'read',content:'{}'});
  const {message}=await f.call({messages});
  assert.equal(message.content,earlier+later);
  assert.deepEqual(message.tool_calls,[tool]);
  assert.equal(f.requests.length,1);
});
