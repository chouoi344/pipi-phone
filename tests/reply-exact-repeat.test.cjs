'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{fixture}=require('./reply-model-fixture.cjs');
const P='今天的风特别大，我出门的时候差点被吹走了，路边的树叶一直哗啦啦地响个不停。';
test('只去确切重复的长句，每个回复只调用一次',async t=>{
  let content;const f=fixture(t,()=>({message:{content}}));
  for(const [text,old,user,expected] of [[P+'\n\n'+P,'','嗯',P],[P+'\n'+P+'\n'+P,'','嗯',P],[P+'\n你那边呢？',P,'嗯','你那边呢？'],[P,P,'嗯',P],[P,P,'重复一下',P],[P+P,P,'再唱一遍',P+P],[P+P,'','把这句重复三遍',P+P],['好想你。'.repeat(3),'','嗯'],[P.replace('特别大','不算大'),P,'嗯'],['你刚才说“'+P+'”是真的吗？',P,'嗯'],['她说：“昨天。'+P+'明天呢？”',P,'嗯'],['```\n'+P+'\n'+P+'\n```','','嗯']]){
    const n=f.requests.length;content=text;const r=await f.call({messages:[{role:'assistant',content:old},{role:'user',content:user}]});assert.equal(r.message.content,expected??text);assert.equal(f.requests.length-n,1);
  }
});
