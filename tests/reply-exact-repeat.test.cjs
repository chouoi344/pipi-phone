'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./reply-model-fixture.cjs');
const P='今天的风特别大，我出门的时候差点被吹走了，路边的树叶一直哗啦啦地响个不停。';
test('只去确切重复的长句，每个回复只调用一次',async t=>{
  let content;const f=fixture(t,()=>({message:{content}}));
  for(const [text,old,user,expected] of [[P+'\n\n'+P,'','嗯',P],[P+'\n'+P+'\n'+P,'','嗯',P],[P+'\n你那边呢？',P,'嗯','你那边呢？'],[P,P,'嗯',P],[P,P,'重复一下',P],[P+P,P,'再唱一遍',P+P],[P+P,'','把这句重复三遍',P+P],['好想你。'.repeat(3),'','嗯'],[P.replace('特别大','不算大'),P,'嗯'],['你刚才说“'+P+'”是真的吗？',P,'嗯'],['她说：“昨天。'+P+'明天呢？”',P,'嗯'],['```\n'+P+'\n'+P+'\n```','','嗯']]){
    const n=f.requests.length;content=text;const r=await f.call({messages:[{role:'assistant',content:old},{role:'user',content:user}]});assert.equal(r.message.content,expected??text);assert.equal(f.requests.length-n,1);
  }
});

const earlier='我带着两只杯子站在桥边。',later='你到路口的时候给我打个电话。',fresh='现在我在花店。';
const history=(user='搬去哪里了？')=>[
  {role:'user',content:'你去哪里？'},{role:'assistant',content:earlier},
  {role:'user',content:'等我五分钟。'},{role:'assistant',content:later},
  {role:'user',content:user}
];
test('跨服务商剥离完整旧回答拼接，仅交付新对白，不额外调用',async t=>{
  let content;
  const f=fixture(t,()=>({message:{content}}));
  for(const name of ['chat','gemini-demo','domestic-custom']){
    f.s.settings.ai.models[0].model=name;
    content=earlier+(name==='chat'?'\n':name==='gemini-demo'?' ':'')+later+fresh;
    const n=f.requests.length,result=await f.call({messages:history()});
    assert.equal(result.message.content,fresh);
    assert.equal(f.requests.length-n,1);
  }
});
test('保护要求复述或翻译的原文、角色口癖、引用、代码和改动过的事实',async t=>{
  const copy=earlier+later;
  let content;
  const f=fixture(t,()=>({message:{content}}));
  for(const user of ['引用一下你刚才的对话。','请把原文和译文放在一起。','帮我翻译。','Repeat those lines.','Translate your last two replies.','你刚刚说什么？','再讲一遍。']){
    content=copy+P+fresh;
    const messages=history(user);messages.unshift({role:'assistant',content:P});
    assert.equal((await f.call({messages})).message.content,content);
  }
  for(const sample of [later+earlier+fresh,earlier.repeat(4)+fresh,'“'+copy+'”', '> '+copy+'\n'+fresh,
    '\x60\x60\x60txt\n'+copy+'\n'+P+'\n'+P+'\n\x60\x60\x60','刚才是这样讲的：\n'+P,'“原话：\n'+P+'\n”',
    P.replace('风','风，')+'\n'+fresh,P.replace('时候','时 候')+'\n'+fresh,'嗯。'.repeat(20)+fresh]){
    content=sample;
    const messages=history();messages.unshift({role:'assistant',content:P});
    assert.equal((await f.call({messages})).message.content,content);
  }
});
test('分片正文去除历史拼接，保留协议字段和工具签名',async t=>{
  const signature='synthetic-signature';
  const tool={id:'once',type:'function',function:{name:'pat_user',arguments:'{}'},extra_content:{google:{thought_signature:signature}}};
  const f=fixture(t,()=>({message:{content:[{type:'text',text:earlier},{type:'text',text:later},{type:'text',text:fresh}],reasoning_content:'opaque',tool_calls:[tool]}}));
  const {message}=await f.call({messages:history()});
  assert.equal(require('../lib/engine/response.cjs').dialogueText(message),fresh);
  assert.equal(message.reasoning_content,'opaque');
  assert.deepEqual(message.tool_calls,[tool]);
  assert.equal(f.requests.length,1);
});
test('纯旧对白拼接没有新正文时给出明确失败，不自动重发，单句和指定复述保留',async t=>{
  const f=fixture(t,()=>({message:{content:earlier+later}}));
  await assert.rejects(f.call({messages:history()}),{code:'PROVIDER_REPEAT'});
  assert.equal(f.requests.length,1);
  assert.equal((await f.call({messages:history('请复述一遍。')})).message.content,earlier+later);
  assert.equal(f.requests.length,2);
});
test('只拼接旧对白但带有效工具时保留本轮调用，工具回执不参与正文去重',async t=>{
  const tool={id:'once',type:'function',function:{name:'pat_user',arguments:'{}'}};
  const f=fixture(t,()=>({message:{content:earlier+later,tool_calls:[tool]}}));
  const messages=history();
  messages.splice(2,0,{role:'tool',tool_call_id:'read',content:'{}'});
  const {message}=await f.call({messages});
  assert.equal(message.content,'');
  assert.deepEqual(message.tool_calls,[tool]);
  assert.equal(f.requests.length,1);
});
