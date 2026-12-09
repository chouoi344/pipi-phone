// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../lib/engine/response.cjs'),M=require('../lib/engine/models.cjs');
const previous=[{role:'assistant',content:'叫这么急，出了什么事，还是纯粹想讨哄？'},{role:'assistant',content:'我在呢。'}];

test('纯文本不做猜测式思维链拦截，避免误杀正常对话',()=>{
  for(const text of [
    '回复策略：先听听怎么回事再说。',
    '用户想要更简单的界面。',
    '现在你要回复她了记得温和点。',
    '1. 买牛奶\n2. 给你留一份',
    '> 你昨天说过早点睡\n好的我知道了。',
    'I think we should go out for dinner tonight.'
  ]){
    assert.equal(R.leakedReasoning(text),false,text);
    assert.equal(R.leakedThought(text),false,text);
    assert.equal(R.beforeLeak(text),text,text);
    assert.equal(R.visibleText(text),text,text);
  }
});

test('本轮提醒完整块和未闭合块都不出现在对话里',()=>{
  assert.equal(R.filterDialogue('你好。<system_reminder>当前时间：18:23\n内部背景</system_reminder>我在。').text,'你好。我在。');
  assert.equal(R.filterDialogue('你好。\n<system_reminder>当前时间：18:23\n内部背景').text,'你好。');
  assert.equal(R.filterDialogue('你好。<turn_context>私密记忆\n资料</turn_context>再聊。').text,'你好。再聊。');
  assert.equal(R.filterDialogue('你好。\n<turn_context>私密记忆').text,'你好。');
});

test('近期重复只比较最后6条助手文字，所有片段都重复才成立',()=>{
  assert.equal(R.repeatsRecent('叫这么急，出了什么事，还是纯粹想讨哄？\n我在呢。',previous),true);
  assert.equal(R.repeatsRecent('我在呢！刚下班。',previous),false);
  assert.equal(R.repeatsRecent('我在呢。',[{role:'user',content:'我在呢。'}]),false);
  assert.equal(R.repeatsRecent('第零条。',Array.from({length:7},(_,i)=>({role:'assistant',content:i?'另外一条。':'第零条。'}))),false);
  assert.equal(R.repeatsRecent('我在呢。',[{role:'assistant',content:[{type:'text',text:'我在呢。'}]}]),true);
  assert.equal(R.repeatsRecent('。!?~…\n',previous),false);
});

function fixture(t,respond){
  const requests=[],waits=[];
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:10000}));
  t.mock.method(require('../lib/providers.cjs'),'request',async(_config,_path,options)=>{requests.push(options.body);return {choices:[{message:{role:'assistant',content:respond(requests.length)}}]};});
  t.mock.method(require('node:timers/promises'),'setTimeout',async ms=>{waits.push(ms);});
  const state={settings:{ai:{sources:[{id:'isolated',name:'隔离',baseUrl:'https://isolated.invalid',key:'ISOLATED'}],models:[{id:'main',sourceId:'isolated',model:'main',kind:'chat',capabilities:['text'],maxContextTokens:10000,extraBody:{}}],assign:{chat:'main',chatFallbacks:[]}}}};
  return {state,requests,waits};
}

test('明确思考标签与结构化思考字段被干净剥离，纯文本不触发偷偷重试或注入防漏提醒',async t=>{
  assert.equal(R.visibleText({content:[{type:'text',thought:true,text:'先分析一下用户意图'},{type:'text',text:'刚忙完，找我干嘛？'}]}),'刚忙完，找我干嘛？');
  assert.equal(R.visibleText('<think>内部思考</think>早安呀。'),'早安呀。');
  assert.equal(R.visibleText('<reasoning>内部推理</reasoning>我在呢。'),'我在呢。');
  assert.equal(R.visibleText('[thought]内部草稿[/thought]晚安。'),'晚安。');
  assert.equal(R.visibleText('<|thought|>草稿<|/thought|>早呀。'),'早呀。');
  assert.equal(R.visibleText('```thinking\n1. check persona\n```\n怎么还没睡？'),'怎么还没睡？');
  assert.equal(R.visibleText('> 你昨天说过早点睡\n好的我知道了。'),'> 你昨天说过早点睡\n好的我知道了。');

  const f=fixture(t,()=>'回复策略：先稳住节奏再说。');
  const original=[{role:'system',content:'你是好友角色。'},{role:'user',content:'早上好'}];
  const res=await M.call(f.state,{messages:original});
  assert.equal(res.message.content,'回复策略：先稳住节奏再说。');
  assert.equal(f.requests.length,1);
  assert.equal(f.waits.length,0);
  assert.doesNotMatch(f.requests[0].messages[0].content,/绝对不要在正文中输出任何思考过程/);
});

test('纯空思考标签返回时按普通空回复重试且绝不注入防漏提醒',async t=>{
  const f=fixture(t,n=>n===1?'<think>只输出了思考标签</think>':'早呀，刚醒。');
  const original=[{role:'system',content:'你是好友角色。'},{role:'user',content:'早上好'}];
  const snapshot=structuredClone(original);
  const res=await M.call(f.state,{messages:original});
  assert.equal(res.message.content,'早呀，刚醒。');
  assert.equal(f.requests.length,2);
  assert.equal(f.requests[1].messages[0].content,'你是好友角色。');
  assert.deepEqual(original,snapshot);
});
