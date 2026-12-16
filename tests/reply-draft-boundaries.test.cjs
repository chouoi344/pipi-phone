// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),E=require('../lib/engine/execution.cjs');
const R=require('../lib/engine/response.cjs'),Registry=require('../lib/engine/registry.cjs');
const Memory=Registry.get('memory'),A=require('../lib/engine/actions.cjs');
const draft='草稿标记DRAFT999',signature='temporary-signature',answer='我在呀';
const block='[analysis]'+draft+'[/analysis]',escaped='&lt;think&gt;'+draft+'&lt;/think&gt;';
const harmony='<|channel|>analysis<|message|>'+draft+'<|end|><|channel|>final<|message|>'+answer+'<|return|>';
const part=text=>({type:'text',text});
function stream(deltas){
  const parser=require('../lib/provider-chat-stream.cjs').create();
  for(const delta of deltas)parser.feed(Buffer.from('data: '+JSON.stringify({choices:[{delta}]})+'\n\n'));
  parser.feed(Buffer.from('data: [DONE]\n\n'));
  return parser.finish().choices[0].message;
}
function phone(){
  const s=S.initial();S.apply(s,'role.save',{name:'测试好友'});Registry.ensure(s);
  const role=s.roles[0],roleId=role.id;
  const ctx={roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),settings:Registry.values(s,'actions'),signal:new AbortController().signal};
  return {s,role,ctx};
}
for(const [kind,content,expected] of [
  ['analysis',block+answer,answer],['实体',escaped+answer,answer],['未闭合','【思考】'+draft,''],
  ['未闭合尾部',answer+'【思考】'+draft,answer],['英文分析','**Analyzing the Input**\n'+draft+'\n最终回复：'+answer,answer],
  ['中文分析','分析用户输入：'+draft+' 最终回复：'+answer,answer],['英文边界','**Analyzing the Input**\n'+draft+'\n**Final Reply:** '+answer,answer]
])test('模型正文清理 '+kind,()=>{
  for(const msg of [{content},stream([{content}])]){
    assert.equal(R.visibleText(msg),expected);assert.equal(R.dialogueText(msg),expected);
  }
});
test('逐字符切开 Harmony、实体及 analysis 时流式和普通数组均只剩正文',()=>{
  for(const value of [harmony,escaped+answer,block+answer]){
    const content=Array.from(value,part);
    for(const msg of [{content},stream(content.map(item=>({content:[item]})))]){
      assert.equal(R.dialogueText(msg).replaceAll('\n',''),answer);
    }
  }
});
test('保留口语、教学、提到的标题以及用户自己的原话',()=>{
  for(const value of ['（思考片刻）我在呀','你让我帮你分析一下吗？我觉得…','**Analyzing the Input**\n这节课来学这个标题。','最终回复：我在呀',
    'In English class we say “I think so.” What is your final reply?', '标题是 **Analyzing the Input**，最终回复：我在呀','“分析用户输入：试题 最终回复：示例”']){
    assert.equal(R.dialogueText({content:value}),value);
  }
  const {s,role}=phone(),user=S.message(s,role,'user',block);
  assert.equal(S.publicState(s).messages[0].content,block);assert.ok(P.render(s,user).content.includes(block));
});
test('模型工具参数只清理作者文字，目标原句保持不动',()=>{
  const Tools=require('../lib/provider-tool-calls.cjs');
  for(const [name,key]of [['send_voice','text'],['send_voice','emotion'],['reply_quote','text'],['post_moment','text'],['comment_moment','text'],['generate_image','prompt'],['send_photo','waitText'],['memorize_memory','content']]){
    const args={[key]:'分析用户输入：'+draft+' 最终回复：'+answer,targetSnippet:block};
    const [call]=Tools.normalize([{function:{name,arguments:args}}]);
    assert.deepEqual(JSON.parse(call.function.arguments),{[key]:answer,targetSnippet:block});
  }
});
test('语音只合成净化后的台词，纯草稿不合成，动态只存正文',async t=>{
  const {s,ctx}=phone(),spoken=[];
  t.mock.method(Registry.get('voice'),'canSend',()=>true);
  t.mock.method(require('../lib/providers.cjs'),'speak',async(_s,text)=>{spoken.push(text);return 'data:audio/wav;base64,'+require('node:fs').readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');});
  await A.execute('send_voice',{text:escaped+answer},ctx);
  assert.deepEqual(spoken,[answer]);assert.equal(s.messages.at(-1).meta.transcript,answer);
  await assert.rejects(A.execute('send_voice',{text:'【思考】'+draft},ctx),/不能为空/);
  assert.deepEqual(spoken,[answer]);
  await A.execute('post_moment',{text:block+answer},ctx);
  assert.equal(s.moments.at(-1).content,answer);
});
test('旧语音和嵌套的引用、提取输入、提取结果都不含草稿',async()=>{
  const {s,role,ctx}=phone();
  const old=S.message(s,role,'assistant',block+answer,'voice',{meta:{transcript:block+answer}});
  assert.equal(S.quote(s,role.id,old.id).transcript,answer);
  const q=S.message(s,role,'user','喜欢蓝色','text',{meta:{quote:{sender:'assistant',type:'voice',content:'[语音]',transcript:escaped+answer,messageId:old.id}}});
  for(const view of [S.publicState(s).messages,P.render(s,old),P.render(s,q)])assert.ok(!JSON.stringify(view).includes(draft));
  let input;
  const cards=await Memory.extractForRole({...ctx,manual:true,modelApi:{call:async(_s,{messages})=>{
    input=JSON.stringify(messages);
    const value='分析用户输入：'+draft+' 最终回复：喜欢蓝色';
    return {message:{content:JSON.stringify({memories:[{content:value,summary:value,topics:[value],keyFacts:[value],sourceMessageIds:[q.id]}],profileUpdates:[{section:'preferences',field:'颜色',value}]})}};
  }}});
  assert.ok(input.includes(answer)&&!input.includes(draft));assert.equal(cards[0].content,'喜欢蓝色');
  assert.ok(!JSON.stringify([cards,s.engine.data.memory]).includes(draft));
});
test('SSE 工具保留分片签名与原生推理详情',()=>{
  const message=stream([{reasoning_content:'独立思考',reasoning_details:[{type:'reasoning.text',text:draft,signature}]},
    {tool_calls:[{index:0,id:'x',function:{name:'send_voice',arguments:'{"text":"'+block+answer+'"}'},extra_content:{google:{thoughtSignature:'sig-'}}}]},
    {tool_calls:[{index:0,extra_content:{google:{thoughtSignature:'tail'}}}]}]);
  assert.equal(message.reasoning_content,'独立思考');
  assert.deepEqual(message.reasoning_details,[{type:'reasoning.text',text:draft,signature}]);
  assert.equal(stream([{reasoning_content:[{text:'前'}]},{reasoning_content:[{text:'后'}]}]).reasoning_content,'前后');
  assert.equal(message.tool_calls[0].extra_content.google.thoughtSignature,'sig-tail');
  assert.equal(JSON.parse(message.tool_calls[0].function.arguments).text,answer);
});
test('思考加生图、语音、记忆和发圈续调走实际模型请求体，普通历史及存储无草稿签名',async t=>{
  const {s,role,ctx}=phone(),names=['generate_image','send_voice','recall_memory','post_moment'],argsSeen=[];
  const fixture=require('./reply-model-fixture.cjs').fixture(t,(_body,n)=>({message:n===1?{
    role:'assistant',content:block+answer,reasoning_content:draft,reasoning_details:[{type:'reasoning.text',text:draft,signature}],
    tool_calls:names.map((name,index)=>({id:'call'+index,type:'function',function:{name,arguments:JSON.stringify(name==='recall_memory'?{query:'蓝色'}:{[index?'text':'prompt']:escaped+answer})},extra_content:{google:{thought_signature:signature}}}))
  }:{role:'assistant',content:n===2?'完成啦':'继续聊吧'}}));
  s.settings.ai=fixture.s.settings.ai;
  const target=S.message(s,role,'user','你帮我做几件事'),run=E.start(s,{id:S.id(),roleId:role.id});run.targetId=target.id;
  const tools=names.map(name=>({type:'function',function:{name,parameters:{type:'object'}}}));
  const executeTool=async(name,args)=>{argsSeen.push([name,args]);return name==='recall_memory'?{memories:[]}:{ok:true};};
  await P.run({...ctx,tools,targetId:target.id,executionId:run.id,executeTool});
  const same=fixture.requests[1].messages.find(m=>m.tool_calls);
  assert.equal(same.reasoning_content,draft);assert.equal(same.reasoning_details[0].signature,signature);
  assert.deepEqual(same.tool_calls.map(c=>c.extra_content.google.thought_signature),names.map(()=>signature));
  assert.deepEqual(argsSeen,names.map((name,i)=>[name,i===2?{query:'蓝色'}:{[i?'text':'prompt']:answer}]));
  assert.equal(same.content,answer);
  const next=S.message(s,role,'user','再聊一会');
  await P.run({...ctx,tools,targetId:next.id,executeTool});
  assert.equal(fixture.requests.length,3);
  for(const value of [s,fixture.requests[2]])for(const secret of [draft,signature])assert.ok(!JSON.stringify(value).includes(secret),secret);
});
for(const finish_reason of ['stop','length'])test('无工具全草稿仅请求一次，沿用空回复失败，TTS 零次 '+finish_reason,async t=>{
  const {s,role,ctx}=phone();let spoken=0;
  const fixture=require('./reply-model-fixture.cjs').fixture(t,()=>({message:{content:'<think>'+draft+'</think>',reasoning_content:draft},finish_reason}));
  s.settings.ai=fixture.s.settings.ai;
  s.settings.ai.models.push({...s.settings.ai.models[0],id:'backup',model:'backup'});
  s.settings.ai.assign.chatFallbacks=['backup'];
  t.mock.method(require('../lib/providers.cjs'),'speak',async()=>{spoken++;});
  const target=S.message(s,role,'user','给我发语音','text',{status:'pending'});
  const rt=require('../lib/engine/runtime.cjs').create(ctx);
  try{
    rt.enqueue(role.id,target.id);
    const end=Date.now()+10000;
    while(target.status==='pending'&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(target.status,'error');assert.equal(spoken,0);assert.equal(fixture.requests.length,1);
    assert.equal(s.messages.length,1);assert.ok(!JSON.stringify(s).includes(draft));
  }finally{await rt.close();}
});

test('通知预览按正式台词生成，不展示历史草稿',()=>{
  const {s,role}=phone(),notice=require('../lib/android-notifications.cjs'),at=Date.now();
  const {cursor}=notice.view(s,null,at-1000);
  S.message(s,role,'assistant',escaped+answer,'voice',{meta:{transcript:block+answer}});role.unread=1;
  assert.equal(notice.view(s,cursor,at+1000,{preview:true}).messages[0].preview,answer);
});
test('旧消息只含草稿也会推进记忆提取游标，不为草稿请求提取模型',async()=>{
  const {s,role,ctx}=phone(),m=S.message(s,role,'assistant','【思考】'+draft);
  const cards=await Memory.extractForRole({...ctx,manual:true,modelApi:{call:()=>assert.fail('空正文不应触发提取')}});
  assert.deepEqual(cards,[]);
  assert.equal(s.engine.data.memory.cursors[role.id].messageId,m.id);
});

for(const [value,expected] of [
  ['英文里 [analysis] 表示分析。'],['[analysis] 表示英文的“分析”。'],['[analysis] means analysis in English.'],
  ['[analysis] 是英文里的“分析”。'],['[analysis] is the English word for 分析。'],
  ['分析用户输入：'+draft+'最终回复：'+answer,answer],['[analysis]表示我需要先推理'+draft,''],
  ['（思考片刻）我在呀'],['你让我帮你分析一下吗？我觉得…'],['我想说的是 **最终回复**：不急。'],
  ['[analysis]'+draft+'[/analysis]'+answer,answer],['[analysis]'+draft,''],
  ['**分析用户输入**：'+draft+'\n**最终回复**：'+answer,answer],
  ['**分析用户输入**：'+draft+' **最终回复**：'+answer,answer],
  ['**Analyzing the Input**\n'+draft+'\n**Final Answer**\n'+answer,answer]
])test('复审7 气泡与 TTS '+value.slice(0,32),async t=>{
  const text=expected??value,{s,ctx}=phone(),spoken=[];
  for(const message of [{content:value},stream([{content:value}])])assert.equal(R.dialogueText(message),text);
  if(!text)return;
  t.mock.method(Registry.get('voice'),'canSend',()=>true);
  t.mock.method(require('../lib/providers.cjs'),'speak',async(_s,line)=>{spoken.push(line);return 'data:audio/wav;base64,'+require('node:fs').readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');});
  await A.execute('send_voice',{text:value},ctx);
  assert.deepEqual(spoken,[text.replaceAll('**','')]);assert.equal(s.messages.at(-1).meta.transcript,text);
});
test('复审8 嵌套白名单不抹掉合法目标和业务值',()=>{
  const transcript=require('../lib/engine/tool-history.cjs').transcript;
  const pairs=[['reply_quote',{messageId:'id',targetSnippet:'原句',text:'回复'}],['future_task',{action:'create',note:'明天打卡',schedule:{type:'daily',time:'09:00'}}]];
  for(const [name,expected] of pairs){
    const args={...structuredClone(expected),reasoning_content:draft};
    if(args.schedule)args.schedule.thoughtSignature=signature;
    const projected=transcript({tool_calls:[{id:'a',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
    assert.deepEqual(JSON.parse(projected.tool_calls[0].function.arguments),expected);
  }
});

test('复审6 草稿语音不妨碍同轮有效工具和正式正文',async t=>{
  const {s,role,ctx}=phone(),received=[];
  const calls=['send_voice','post_moment'].map((name,i)=>({id:'c'+i,type:'function',function:{name,arguments:JSON.stringify({text:i?answer:'【思考】'+draft})}}));
  const f=require('./reply-model-fixture.cjs').fixture(t,(_body,n)=>({message:n===1?{content:null,tool_calls:calls}:{content:'发好了'}}));
  s.settings.ai=f.s.settings.ai;
  const target=S.message(s,role,'user','发条动态吧');
  const reply=await P.run({...ctx,targetId:target.id,tools:calls,executeTool:async(name,args)=>{received.push([name,args]);return {ok:true};}});
  assert.deepEqual(received,[['post_moment',{text:answer}]]);assert.equal(reply,'发好了');
  assert.equal(f.requests.length,2);
});
