'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../lib/engine/response.cjs'),S=require('../lib/state.cjs');
test('角色的假卡片不冒充动作，句内讨论和表情保留',()=>{
  for(const [text,expected] of [['[转账]',''],['[转账]［语音］',''],['好的。\n【发了一个红包】\n收到了吗？','好的。\n收到了吗？'],['甲[语音]乙［语音］','甲乙'],...['讨论[发了一个红包]的写法','[红包]','给你[红包]','我给你转账了'].map(x=>[x,x])])assert.equal(R.dialogueText(text),expected);
});
test('聊天和引用按原作者保留用户手打的文字',()=>{
  const content='本人输入 [轻笑][叹气]【语音】',m={sender:'user',type:'text',content},messages=[m,{sender:'assistant',type:'text',content:'[叹气]好的',meta:{quote:{...m}}}];
  const [user,reply]=S.publicMessages(messages,new Map());assert.equal(user.content,content);assert.equal(reply.meta.quote.content,content);assert.equal(reply.content,'好的');assert.equal(messages[0].content,content);
});
test('用户动态和评论无论存储还是显示都保留表情',()=>{
  const s=S.initial(),content='今天好累[叹气]';S.apply(s,'moment.create',{content});const m=s.moments.at(-1);S.apply(s,'moment.comment',{id:m.id,content});
  for(const x of [m,S.publicState(s).moments.at(-1)]){assert.equal(x.content,content);assert.equal(x.comments[0].content,content);}
});
