// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../lib/engine/response.cjs'),S=require('../lib/state.cjs');
const Registry=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs');
const interview='我今天去面试了。面试官问我，用户要求退款，我应该怎么回复？我一下就卡住了。';
const blocked='（内部草稿）这句要写得简短一点。\n今天累不累呀？';
const preview=value=>R.dialogueText(value,undefined,{partial:true,truncated:true});
test('A7 正常台词不按角色、语言、常用词或疑问句拆删',()=>{
  for(const text of [interview,'用户希望我道歉，我应该怎么回复？','我想了想，还是陪你去吧。','（心想：他应该还没睡吧。）',
    'The user wants a refund. How should I respond?\n我当时没听懂。','“（内部草稿）”几个字是书上的例子。',
    '我还记得你写过“<think>”这个例子。','分析：最近的雨下得真多。','我在想怎么回复用户。\n你能帮我吗？']){
    for(const mode of [true,false])assert.equal(R.dialogueText(text,undefined,{chatDraft:mode}),text);
    assert.equal(preview(text),text);
    assert.equal(R.visibleText(text),text);
  }
});
test('A7 明确的草稿起点必须等到可靠的正文边界，禁止猜下一行是台词',()=>{
  for(const raw of [blocked,'【内部草稿】隐藏\n没有明确分界','(内部草稿)不应发送','内部草稿：内部说明\n普通段落',
    '【思考过程】还在组织语言','（内部草稿）没有结束标志。','<think>不应出现</thinking>仍未结束']){
    assert.equal(R.dialogueText(raw),'',raw);assert.equal(preview(raw),'',raw);
  }
  for(const head of ['（内部草稿）','【内部草稿】','内部草稿：','【思考过程】','【分析】']){
    const raw=head+'私有片段\n【最终回复】在这里。';
    for(let n=1;n<=raw.length;n++){
      const shown=preview(raw.slice(0,n));
      assert.ok('在这里。'.startsWith(shown),head+' '+n+' '+shown);
    }
    assert.equal(R.dialogueText(raw),'在这里。');
    assert.equal(R.dialogueText({content:Array.from(raw,text=>({type:'text',text}))}),'在这里。');
  }
});
test('A7 正文中间的草稿分界和多段返回按出现顺序处理，保留角色原话',()=>{
  for(const [raw,wanted] of [
    ['在呢。（内部草稿）私有片段','在呢。'],
    ['在呢。【分析】私有片段（内部草稿）私有片段','在呢。'],
    ['在呢。\n【分析】私有片段\n【最终回复】在路上。','在呢。\n在路上。'],
    ['（内部草稿）私有片段【最终回复】在。（内部草稿）私有片段【最终回复】嗯。','在。\n嗯。'],
    ['【分析】私有片段\n（内部草稿）私有片段【最终回复】在。','在。']
  ]){
    for(let n=1;n<=raw.length;n++){
      const shown=preview(raw.slice(0,n));
      assert.ok(wanted.startsWith(shown),JSON.stringify({n,shown,wanted}));
    }
    assert.equal(R.dialogueText(raw),wanted);
  }
  assert.equal(R.dialogueText('用户想要安慰，我需要按冷淡人设回答。\n你怎么了？'),'');
  assert.equal(R.dialogueText('用户想要安慰，我需要按冷淡人设回答吗？'),'用户想要安慰，我需要按冷淡人设回答吗？');
});
test('A7 预览不返回拆开的思考标签、私有字段或工具参数',()=>{
  for(const raw of ['<think>私有片段</think>正文','[analysis]私有片段[/analysis]正文',
    '&lt;think&gt;私有片段&lt;/think&gt;正文','<details><summary>思考</summary>私有片段</details>正文',
    '{"reasoning_content":"私有片段","answer":"正文"}','<tool_call>{"name":"私有片段"}</tool_call>正文']){
    for(let n=1;n<=raw.length;n++)assert.ok(!preview(raw.slice(0,n)).includes('私有片段'),raw+' at '+n);
    assert.equal(R.dialogueText(raw),'正文');
  }
});
test('A7 语音只读角色正文，正常经历完整进入聊天，明确草稿无正文不合成',async t=>{
  const s=S.initial();S.apply(s,'role.save',{name:'测试好友'});Registry.ensure(s);
  const roleId=s.roles[0].id,ctx={roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),settings:Registry.values(s,'actions'),signal:new AbortController().signal};
  const heard=[];
  t.mock.method(Registry.get('voice'),'canSend',()=>true);
  t.mock.method(require('../lib/providers.cjs'),'speak',async(_s,text)=>{
    heard.push(text);return 'data:audio/wav;base64,'+require('node:fs').readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');
  });
  await A.execute('send_voice',{text:interview},ctx);
  assert.equal(s.messages.at(-1).meta.transcript,interview);
  await A.execute('send_voice',{text:'（内部草稿）隐藏内容\n最终回复：早点休息。'},ctx);
  await assert.rejects(A.execute('send_voice',{text:blocked},ctx));
  assert.deepEqual(heard,[interview,'早点休息。']);
});

test('A7 新版已确认的多条气泡传给下一轮，旧草稿不会混回，资料恢复保留区分',()=>{
  const P=require('../lib/engine/pipeline.cjs'),s=S.initial();
  S.apply(s,'role.save',{name:'测试好友'});Registry.ensure(s);
  const role=s.roles[0];
  S.message(s,role,'user','昨晚睡得好吗');
  for(const t of ['**Considering the Greeting**',"I'm looking at a greeting.",'早呀。'])S.message(s,role,'assistant',t);
  S.message(s,role,'user','你在忙什么？');
  const lines=['**Planning a holiday**','I want to bring my camera.','想去海边拍照。'];
  for(const line of lines)S.message(s,role,'assistant',line,'text',{meta:{replyClassified:true}});
  const original=S.message(s,role,'assistant',blocked);
  const restored=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);
  for(const state of [s,restored]){
    const history=P.renderHistory(state,state.messages,false,undefined,new Set()).map(m=>m.content).join('\n');
    assert.doesNotMatch(history,/Considering the Greeting|内部草稿|这句要写得简短/);
    for(const line of lines)assert.ok(history.includes(line),line);
    assert.doesNotMatch(JSON.stringify(S.publicState(state).messages),/这句要写得简短/);
  }
  assert.equal(original.content,blocked,'历史原文不改');
});
test('A7 聊天摘要和记忆提炼收到完整面试题，跳过显式草稿与思考区',async()=>{
  const s=S.initial();S.apply(s,'role.save',{name:'测试好友'});Registry.ensure(s);
  const role=s.roles[0],user=S.message(s,role,'user','今天去哪里了？');
  for(const text of [interview,blocked,'<think>私有说明</think>在河边。'])S.message(s,role,'assistant',text);
  const P=require('../lib/engine/pipeline.cjs');
  const summary=P.summaryLines(s,s.messages,undefined,new Set(),x=>x).join('\n');
  let extracted;
  await Registry.get('memory').extractForRole({roleId:role.id,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),manual:true,signal:new AbortController().signal,
    modelApi:{call:async(_s,{messages})=>{
      extracted=JSON.stringify(messages);
      return {message:{content:JSON.stringify({memories:[],profileUpdates:[]})}};
    }}});
  for(const body of [summary,extracted]){
    assert.ok(body.includes(user.content));
    assert.ok(body.includes(interview));
    assert.match(body,/在河边/);
    assert.doesNotMatch(body,/这句要写得简短|私有说明/);
  }
});
