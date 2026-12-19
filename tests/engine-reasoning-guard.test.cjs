// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const R=require('../lib/engine/response.cjs'),M=require('../lib/engine/models.cjs');
const parser=require('../lib/provider-chat-stream.cjs'),tools=require('../lib/provider-tool-calls.cjs');
const H=require('../lib/engine/tool-history.cjs');
const canary='SYNTHETIC_MARKER';
const block='<think>'+canary+'</think>';
const text=s=>({type:'text',text:s});
// The relay sometimes places a formatted preface in normal text, without a thought tag.
const preface='**Evaluating a Sample Input**\n\nI am reviewing a synthetic prompt for the reply. '+canary;
test('没有协议标记时保留完整正文，不根据标题或语言推断其性质',()=>{
  for(const prefix of [preface,'**Analyzing a Demo Context**\n\nI’m checking the input against a sample persona. '+canary]){
    assert.equal(R.visibleText(prefix),prefix);
    assert.equal(R.hasThoughtOutput({content:prefix}),false);
    assert.equal(R.dialogueText({content:[text(prefix),text('（招手）进去吧。')]}),prefix+'\n（招手）进去吧。');
    for(const marker of ['**Final Answer:**\n','**Final Reply**: ','**Final Answer:** ','最终回复：']){
      const value=prefix+'\n\n'+marker+'Come on in!';
      assert.equal(R.dialogueText(value),prefix+'\n\n'+(marker.endsWith('\n')?'\n':'')+'Come on in!');
    }
  }
});
test('标题、英语课堂对话、代码和引用不独立触发清理',()=>{
  for(const value of ['**Analyzing the Input**\n\n这是一堂交互设计课。','**Evaluating a Sample Input**\n\nI am testing the new keyboard on my phone.',
    '**Analyzing a User Interface**\n\nI am measuring response time after a search.',
    '**Supporting a New User**\n\nI am writing a reply for the user.','**Analyzing the Context**\nI am teaching persona design using a prompt.',
    '“'+preface+'”','> '+preface.replaceAll('\n','\n> '),'\x60\x60\x60markdown\n'+preface+'\n\x60\x60\x60','请读这一段：\n'+preface]){
    assert.equal(R.dialogueText(value),value);
    assert.equal(R.hasThoughtOutput({content:value}),false);
  }
});
test('可见正文按原文交付，不根据标题重试或增加审核请求',async t=>{
  const {call,requests}=require('./reply-model-fixture.cjs').fixture(t,()=>({message:{content:preface}}));
  const result=await call({completeChatReply:true});
  assert.equal(requests.length,1);
  assert.equal(result.message.content,preface);
});
test('括号动作、口头分析、英文、引用单个标签和 Markdown 链接保留原文',()=>{
  for(const value of ['（思考片刻）先吃饭吧。','【思考】今晚去吃面。','分析：我觉得这样挺好。','I think you’re right.','[think](https://example.test/notes)','他说“<think>”是开始标记。','写成「</think>」就好。','说明里写了 \x60<analysis>\x60 这个标签。','“（语音）”只是三个字。']){
    assert.equal(R.dialogueText(value),value);
  }
});
test('结构化输出和截断片段不落到正式回复，显式标记前后均可正常说话',()=>{
  for(const [open,close] of [['<analysis>','</analysis>'],['<reasoning_content>','</reasoning_content>'],['[reasoning]','[/reasoning]'],['【思维链】','【/思维链】'],['<|channel>thought\n','<channel|>']]){
    const partial='在呢'+open+canary;
    assert.equal(R.dialogueText(partial),'在呢');
    assert.equal(R.dialogueText(partial+close+'！'),'在呢！');
    assert.ok(R.hasThoughtOutput({content:partial}));
  }
  assert.equal(R.dialogueText('在呢\n\x60\x60\x60reasoning\n'+canary+'\n\x60\x60\x60\n等我。'),'在呢\n等我。');
  assert.equal(R.dialogueText('在呢\n\x60\x60\x60thinking\n'+canary),'在呢');
  assert.equal(R.dialogueText('没错\n\x60\x60\x60js\nconst x = 1;\n\x60\x60\x60'),'没错\n\x60\x60\x60js\nconst x = 1;\n\x60\x60\x60');
});
test('流式候选拆分与非流式复合正文一致，原生思考标志与签名不混淆',()=>{
  const fragments=[text('你好<thi'),text('nk>'+canary+'</th'),text('ink>。')];
  const items=[{...text(canary),reasoning:true},{type:'reasoning_content',text:canary},{type:'thought',text:canary}];
  const json={content:[...items,...fragments]};
  assert.equal(R.visibleText(json),'你好。');
  assert.equal(R.visibleText({content:[text('红茶'),text('绿茶')]}),'红茶\n绿茶');
  assert.equal(R.visibleText({content:[{...text('你好！'),thought_signature:'token'}]}),'你好！');
  const events=[],stream=parser.create({onStreamEvent:event=>events.push(event.type)});
  const wire=json.content.map(part=>'data: '+JSON.stringify({choices:[{index:0,delta:{content:[part]}}]})+'\n\n').join('')+'data: [DONE]\n\n';
  for(const byte of Buffer.from(wire))stream.feed(Buffer.from([byte]));
  const message=stream.finish().choices[0].message;
  assert.equal(R.dialogueText(message),'你好。');
  assert.deepEqual(events.slice(0,3),['reasoning','reasoning','reasoning']);
  assert.equal(R.hasThoughtOutput({content:[items[0]]}),true);
});
test('构造每一种分片点后，显式标记和正式句子仍完整',()=>{
  for(const value of ['前文'+block+'后文','前文<analysis>'+canary+'</analysis>后文','前文【思维链】'+canary+'【/思维链】后文']){
    for(let i=2;i<value.length-1;i++){
      const message={content:[text(value.slice(0,i)),text(value.slice(i))]};
      const visible=R.dialogueText(message);
      assert.equal(visible.replaceAll('\n',''),'前文后文');
    }
  }
});
test('工具标签与分行 JSON 无论是否夹在可见段落中，都不会把参数当成聊天气泡',()=>{
  for(const echo of ['<tool_call>\n{"name":"send_photo","arguments":{"description":"'+canary+'"}}\n</tool_call>',
    JSON.stringify({name:'send_photo',arguments:{description:canary}},null,2),
    JSON.stringify({function_call:{name:'unknown_sample',arguments:{description:canary}}},null,2),
    JSON.stringify({tool_calls:[{function:{name:'send_photo',arguments:{description:canary}}}]},null,2)]){
    assert.equal(R.dialogueText('前文\n'+echo+'\n后文'),'前文\n后文');
    assert.ok(R.filterDialogue(echo).toolEcho);
  }
  assert.equal(R.dialogueText('好呀。<tool_call>'+canary+'</tool_call>等我一会儿'),'好呀。等我一会儿');
  assert.equal(R.dialogueText('天气表\n{\n  "name":"春分"\n}\n后面再说'),'天气表\n{\n  "name":"春分"\n}\n后面再说');
});
test('工具入参在交付和持久化之前清理，保留引用、结构、金额和协议签名',()=>{
  const signature='synthetic-signature';
  for(const [name,field]of [['send_photo','description'],['send_photo','waitText'],['post_moment','text'],['send_voice','text'],['send_redpacket','note'],['memorize_memory','content'],['update_own_profile','signature']]){
    const args={[field]:block+'正常',amountYuan:5,targetSnippet:'引用 <think> 原话',images:['image1'],action:'create'};
    const call={id:'c',type:'function',function:{name,arguments:JSON.stringify(args)},extra_content:{google:{thought_signature:signature}}};
    const [normalized]=tools.normalize([call]);
    assert.deepEqual(JSON.parse(normalized.function.arguments),{...args,[field]:'正常'});
    assert.deepEqual(tools.normalize([normalized]),[normalized]);
    assert.equal(normalized.extra_content.google.thought_signature,signature);
    assert.equal(JSON.parse(call.function.arguments)[field],args[field]);
  }
  const clean={id:'c',type:'function',function:{name:'send_voice',arguments:'{ "text": "我在呀" }'}};
  assert.deepEqual(tools.normalize([clean]),[clean]);
});
test('历史读写不携带工具文字中的显式标记，同一轮原始协议对象保持不变',()=>{
  const state={messages:[{id:'m',roleId:'r',sender:'user'}],engine:{data:{execution:{actions:[]}}}};
  const fn={name:'send_voice',arguments:JSON.stringify({text:block+'晚上好'})};
  const assistant={role:'assistant',reasoning_content:canary,content:block+'嗨',tool_calls:[{id:'c',type:'function',function:fn,extra_content:{google:{thought_signature:'synthetic-signature'}}}]};
  H.begin(state,'r','m','run',assistant);
  const saved=state.engine.data.execution.history.m.blocks[0];
  assert.equal(JSON.stringify(saved).includes(canary),false);
  assert.equal(saved.assistant.content,'嗨');assert.equal(saved.assistant.tool_calls[0].extra_content,undefined);
  assert.doesNotMatch(JSON.stringify(saved),/synthetic-signature|thought_signature/);
  saved.assistant=structuredClone(assistant);
  const [replayed]=H.messages(state,state.messages[0]);
  assert.equal(JSON.stringify(replayed).includes(canary),false);
  assert.equal(replayed.extra_content,undefined);
  assert.deepEqual(replayed.tool_calls,[{id:'c',type:'function',function:{name:'send_voice',arguments:JSON.stringify({text:'晚上好'})}}]);
  assert.equal(replayed.content,'嗨');assert.doesNotMatch(JSON.stringify(replayed),/synthetic-signature|thought_signature/);
  assert.equal(assistant.reasoning_content,canary);assert.equal(saved.assistant.content,assistant.content);
});
test('主模型仅输出显式分析块且耗尽长度时返回专码，不重发或切备用',async t=>{
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:10000}));
  const requests=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(_c,_p,opt)=>{
    requests.push(structuredClone(opt.body));
    const primary=opt.body.model==='main';
    return {choices:[{message:{role:'assistant',content:primary?'<analysis>'+canary+'</analysis>':'（笑）嗯。'},finish_reason:primary?'length':'stop'}]};
  });
  const ai={sources:[{id:'local',name:'隔离',baseUrl:'https://isolated.invalid',key:'SYNTHETIC'}],models:['main','other'].map(id=>({id,model:id,sourceId:'local',kind:'chat',capabilities:['text'],maxContextTokens:10000,extraBody:{}})),assign:{chat:'main',chatFallbacks:['other']}};
  await assert.rejects(M.call({settings:{ai}},{messages:[{role:'user',content:'在吗？'}],completeChatReply:true}),
    {code:'PROVIDER_THINKING_LIMIT',manualRetry:true,message:'模型思考耗尽了最大回复长度'});
  assert.deepEqual(requests.map(x=>x.model),['main']);
  assert.equal(JSON.stringify(requests).includes(canary),false);
});
test('同轮工具续调保留同模型协议，备用供应商看不到前一家的推理和签名',async()=>{
  const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs');
  const state=require('../scripts/sample-data.cjs').sampleState();
  state.messages=[];state.settings.modules.memory={enabled:false};
  const role=state.roles[0],roleId=role.id;
  S.message(state,role,'user','在吗？');
  const config={id:'main',sourceId:'alpha',model:'a',capabilities:['text','tool_use'],maxContextTokens:128000};
  const other={...config,id:'fallback',sourceId:'beta',model:'b'};
  const signature='synthetic-sig';
  let step=0,performed=0;
  const modelApi={resolve:()=>config,call:async(_s,r)=>{
    if(step++===0){
      await r.prepareMessages(config,r.messages);
      return {model:config,modelId:config.id,message:{role:'assistant',reasoning_content:canary,reasoning_details:[{text:canary}],content:'',tool_calls:[{id:'c1',type:'function',function:{name:'post_moment',arguments:JSON.stringify({text:block+'好天气'})},extra_content:{google:{thought_signature:signature}}}]}};
    }
    const same=await r.prepareMessages(config,r.messages),fallback=await r.prepareMessages(other,r.messages);
    const assistant=same.find(m=>m.tool_calls);
    assert.equal(assistant.reasoning_content,canary);
    assert.equal(assistant.tool_calls[0].extra_content.google.thought_signature,signature);
    const local=await r.prepareMessages({...other,sourceId:config.sourceId},r.messages);
    assert.equal(JSON.stringify(local).includes(canary),false);
    assert.equal(local.find(m=>m.tool_calls).tool_calls[0].extra_content.google.thought_signature,signature);
    assert.equal(JSON.stringify(fallback).includes(canary),false);
    assert.equal(JSON.stringify(fallback).includes(signature),false);
    assert.equal(fallback.find(m=>m.role==='tool').tool_call_id,'c1');
    assert.equal((await r.prepareMessages(config,r.messages)).find(m=>m.tool_calls).reasoning_content,canary);
    return {model:other,modelId:other.id,message:{role:'assistant',content:'好啦'}};
  }};
  const args=[];
  await P.run({getState:()=>structuredClone(state),mutate:fn=>({value:fn(state),state}),roleId,modelApi,tools:[{type:'function',function:{name:'post_moment',parameters:{type:'object'}}}],executeTool:async(_n,a)=>{performed++;args.push(a);return {ok:true};}});
  assert.equal(performed,1);assert.deepEqual(args,[{text:'好天气'}]);
});

test('多段英文标题与混排正文完整保留',()=>{
  const first='**Mapping the Conversation**\n\nI am checking the user prompt for the response.\n\n**Next Action**\n\nI will finish the exercise.';
  const second='**Acknowledge This Request**\n\nI am using the sample conversation. I must pick the requested output.';
  for(const prefix of [first,second]){
    assert.equal(R.dialogueText(prefix),prefix);
    assert.equal(R.dialogueText(prefix+'\n\n楼下见！'),prefix+'\n\n楼下见！');
  }
  for(const article of ['**Planning a picnic**\n\nI am glad we had this conversation. I can bring the snacks.',
    '**Our weekend**\n\nI am enjoying our conversation. Your reply made me smile.\n\n**Tomorrow**\n\nI will bring the snacks.',
    '**Planning a Picnic**\n\nI am organizing a trip. I have invited two friends.',
    '**User Research**\n\nI am preparing a user survey.\n\n**Summary**\n\nI am presenting the results.']){
    assert.equal(R.dialogueText(article),article);
  }
});
