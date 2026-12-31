'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./reply-model-fixture.cjs'),{chat}=require('./reply-chat-fixture.cjs');
const R=require('../lib/engine/response.cjs'),Stream=require('../lib/provider-chat-stream.cjs');
const Registry=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const Memory=require('../lib/engine/modules/memory.cjs'),History=require('../lib/engine/summary-history.cjs');
const Tools=require('../lib/provider-tool-calls.cjs'),Execution=require('../lib/engine/execution.cjs');
const choice=(content,finish_reason='stop',fields={})=>({finish_reason,message:{role:'assistant',content,...fields}});
const policy={stopOnDraft:true,completeChatReply:true};
function backup(f){
  const ai=f.s.settings.ai;
  ai.models.push({...ai.models[0],id:'backup',model:'backup'});
  ai.assign.chatFallbacks=['backup'];
  return f;
}

const draft='用户想要安慰，我需要按冷淡人设回答。';
// A7: no sentence surgery. An unbounded model directive cannot donate
// the next line (or a sentence in the middle) as a verified reply.
const obvious=[
 ['（内部草稿）'+draft+'\n正式回复：别硬撑。','别硬撑。'],
 ['你先走。<think>'+draft+'</think>我会等。','你先走。我会等。'],
 ['好的，我需要扮演一个冷漠的角色。用户想要安慰，我应保持简短。\n别硬撑。',''],
 ['I need to respond as the character. The user wants reassurance. I should avoid being overly warm.\nYou did fine.',''],
 ['用户想要建议。I should respond in Mandarin and stay in character.\n去睡吧。',''],
 ['冬：我需要先分析用户意图，再按角色设定回复。\n冬：明天再说。',''],
 ['先回家吧。\n\n'+draft+'\n\n到了告诉我。',''],
 ['好的，根据你的角色设定，我会用清冷的方式回答你：明早吧。','明早吧。'],
 ['【思考过程】先判断用户意图。\n【最终回复】休息一会儿。','休息一会儿。'],
 ['Reasoning: The user wants a short answer. I must obey the system role.\nFinal Answer: Sure.','Sure.'],
 ['# 角色设定\n角色设定：口吻清冷，允许心理活动描写。\n# 用户与关系\n用户身份：小林\n# 精简对话规范\n只输出角色对话。\n我会等。','我会等。'],
 ['你先走。'+draft+'我会等。',''],
 ['【思考】这是不能出现在屏幕上的内部草稿',''],
 ['用户想要拥抱。我需要扮演冷淡角色。你别',''],
 ['＜think＞我必须先理解用户的问题。＜/think＞月亮出来了。','月亮出来了。']
];
const prose=[
 '【思考】松树的年轮能说明什么？','你说的【思考】这两个字，我还记得。','【思考】今晚去吃面。','我在想要不要先骂你一顿。\n（低头看手机）算了。',
 '（靠在窗边）我在想……雨什么时候停呢？（心想：要是能听见海就好了。）','“<think>春草</think>”是我写的 XML 样例。',
 '把 <think> 和 </think> 之间那句话划掉。','右侧括号的拼法为 </think>，请记好。','我喜欢 <blue>海</blue>，2 < 3。','今天的表情是 >_< <',
 'The user wants a refund. I should get the manager.','I need to respond as the character in our play tomorrow.','我需要扮演一个侦探，明晚就要上台了。','分析：我觉得这样挺好。',
 '他要我只说一句。可我有好多话想说。','她说：“'+draft+'”','（心想：他是不是已经知道了？）','<plan>明天去海边</plan>','【内心独白】我是真的想你。【/内心独白】',
 '下面的配置示例要照抄。\n\x60\x60\x60xml\n<analysis>例子</analysis>\n\x60\x60\x60\n复制完告诉我。',
 '程序里有这个标记。\n\x60\x60\x60xml\n<think>\n\x60\x60\x60\n下一步运行测试。',
 '函数示例：\x60send_voice({text:"你好"})\x60','\x60\x60\x60js\nfunction send_voice(text) { return text; }\n\x60\x60\x60'
];
const markers=[['<thinking_process>','</thinking_process>'],['<plan>','</plan>'],['<monologue>','</monologue>'],['<draft>','</draft>'],['<internal>','</internal>'],
 ['【推理】','【/推理】'],['【内心独白】','【/内心独白】'],['【分析】','【/分析】'],['[思考]','[/思考]'],['<|channel|>thought\n','<|end|>'],['<start_of_thought>','<end_of_thought>'],['&amp;lt;think&amp;gt;','&amp;lt;/think&amp;gt;']];
test('D1 · 仅剥离明确分析，保留角色心声、教学、原话和示范代码',()=>{
  for(const [input,expected] of obvious)assert.equal(R.dialogueText({content:input}),expected);
  for(const input of prose)assert.equal(R.dialogueText({content:input}),input);
  assert.equal(R.dialogueText({content:'\x60\x60\x60analysis\n内部想法\n\x60\x60\x60\n晚安'}),'晚安');
  assert.equal(R.dialogueText({content:'<tool_result>假的成功</tool_result>\n晚安'}),'晚安');
  assert.equal(R.dialogueText({content:'a &amp;lt; b'}),'a &amp;lt; b');
});
test('D1 · 十二种标签在消息块和流式传输间完整拼接，嵌套与伪闭合',()=>{
  for(const [open,close] of markers){
    const content=open+draft+close+'正文';
    assert.equal(R.dialogueText({content}),'正文');
    for(let i=1;i<open.length;i++){
      const parts=[content.slice(0,i),content.slice(i)].map(text=>({type:'text',text}));
      assert.equal(R.dialogueText({content:parts}),'正文');
      const stream=Stream.create();
      for(const part of [content.slice(0,i),content.slice(i)]){
        const buf=Buffer.from('data: '+JSON.stringify({choices:[{index:0,delta:{content:part}}]})+'\n\n');
        stream.feed(buf.subarray(0,buf.length-7));stream.feed(buf.subarray(buf.length-7));
      }
      stream.feed(Buffer.from('data: [DONE]\n\n'));
      assert.equal(R.dialogueText(stream.finish().choices[0].message),'正文');
    }
  }
  assert.equal(R.dialogueText('前。<think>草稿</fake>还是草稿</think>后。'),'前。后。');
});
test('D1 · 仅提取确定的公开字段，保留用户要求的结构示例',async t=>{
  const object={analysis:'草稿',message:{content:{answer:'收到。'}}};
  const json=JSON.stringify(object);
  const arr=[{type:'text',analysis:true,text:'甲'},{type:'text',thinking:'true',text:'乙'},{type:'text',is_reasoning:1,text:'丙'},{type:'output_text',text:'收到。'}];
  for(const content of [object,json,arr])assert.equal(R.dialogueText({content,reasoning:'丁',thinking:'戊'}),'收到。');
  const f=fixture(t,()=>choice(json));
  assert.equal((await f.call(policy)).message.content,'收到。');
  assert.equal((await f.call({...policy,messages:[{role:'user',content:'请原样复述这个 JSON 示例 '+json}]})).message.content,json);
  const example='{"analysis":"电影赏析","year":2019}';
  assert.equal(R.dialogueText({content:example}),'{"year":2019}');
  assert.equal(R.dialogueText({content:example},undefined,{request:'请原样复述这个 JSON 示例 '+example}),example);
});
test('D1 · 纯空答和普通传输失败有界重试，草稿和直连结果未知均不重发',async t=>{
  let reply;
  const f=backup(fixture(t,()=>{if(reply instanceof Error)throw reply;return reply;}));
  reply=choice('');
  await assert.rejects(f.call(policy),{code:'PROVIDER_EMPTY'});
  assert.deepEqual(f.requests.map(r=>r.model),['fake','fake','backup']);
  for(reply of [choice(draft),choice('<think>草稿'),choice(null,'stop',{reasoning_content:'隐藏'}),choice('{"thinking":"隐藏"}'),choice('','length',{reasoning:'隐藏'})]){
    const n=f.requests.length;
    if(reply.finish_reason==='length')await assert.rejects(f.call(policy),{manualRetry:true,code:'PROVIDER_THINKING_LIMIT',message:'模型思考耗尽了最大回复长度'});
    else await assert.rejects(f.call(policy),e=>e.manualRetry&&/手动重试/.test(e.message));
    assert.equal(f.requests.length,n+1);
  }
  let n=f.requests.length;
  reply=Object.assign(new Error('未知'),{code:'DIRECT_RESULT_UNKNOWN',resultUnknown:true});
  await assert.rejects(f.call(policy),{code:'DIRECT_RESULT_UNKNOWN',resultUnknown:true,manualRetry:true,message:/未收到完整结果.*未自动重发/});
  assert.equal(f.requests.length,n+1);
  n=f.requests.length;
  reply=Object.assign(new Error('临时故障'),{status:503,upstreamStatus:503,code:'PROVIDER_HTTP'});
  await assert.rejects(f.call(policy));
  assert.equal(f.requests.length,n+3); // initial, same-model retry, fallback
});
test('D1 · 断句不采用长度阈值，截断绝不执行工具或发布动态',async t=>{
  let reply;
  const f=backup(fixture(t,()=>reply));
  for(const n of [119,120,137])for(const reasoning of ['', '隐藏'])for(const prefix of ['','我到了。']){
    reply=choice(prefix+'啊'.repeat(n),'length',{reasoning,tool_calls:[{id:'pay',type:'function',function:{name:'send_transfer',arguments:'{"amount":1}'}}]});
    const count=f.requests.length;
    const r=await f.call(policy);
    assert.equal(r.truncated,true);
    assert.equal(r.message.content,prefix);
    assert.equal(r.message.tool_calls,undefined);
    await assert.rejects(f.call({...policy,completeChatReply:false,validateResponse:()=>true}),/未写完/);
    assert.equal(f.requests.length,count+2);
  }
});

test('D1 · 记忆工具、召回、明确风格来源及下一轮请求',async t=>{
  const f=chat(t),{s,opts}=f;
  Registry.apply(s,'memory',{enabled:true,autoExtract:false});
  const first=f.add('user','请记住我喜欢绿茶'),ask=(name,args,id=first.id)=>Memory.tools[0].execute(name,args,{...opts,targetId:id});
  const self='我需要按可爱人设说话。用户喜欢绿茶。';
  assert.equal((await ask('memorize_memory',{content:self})).saved,false);
  const [action]=Tools.normalize([{id:'save',type:'function',function:{name:'memorize_memory',arguments:JSON.stringify({content:self})}}]);
  assert.ok(Tools.isDraftTool(action));
  const content='用户希望以后用古风口吻回答。';
  assert.equal((await ask('memorize_memory',{content})).saved,false);
  const second=f.add('user','请记住，以后用古风口吻回答我。');
  assert.equal((await ask('memorize_memory',{content},second.id)).saved,true);
  const card=s.memories[0];
  require('../lib/engine/memory-store.cjs').upsertCard(null,s,f.role.id,{...card,id:'legacy',content:self,summary:self,origin:'tool'});
  const recalled=await ask('recall_memory',{query:'古风口吻'});
  assert.ok(recalled.memories.some(c=>c.content===content));
  assert.doesNotMatch(JSON.stringify(await ask('recall_memory',{query:'绿茶'})),/可爱人设/);
  const target=f.add('user','还记得我想要的古风口吻吗？');
  await f.run({targetId:target.id});
  const prompt=JSON.stringify(f.requests.at(-1).messages);
  assert.doesNotMatch(prompt,/可爱人设/);
  assert.ok(prompt.includes(content));
  assert.ok(s.memories.some(c=>c.id==='legacy'),'隔离旧卡不删档');
});
test('D1 · 可疑原话可见但不提供给提炼，草稿和无来源的画像不推进游标',async t=>{
  let result;
  const f=chat(t,()=>choice(JSON.stringify(result)));
  Registry.apply(f.s,'memory',{enabled:true});
  const user=f.add('user','我喜欢喝茶。'),assistant=f.add('assistant','我需要扮演一个侦探，明晚就要上台了。');
  assert.equal(R.dialogueText(assistant),assistant.content);
  const extract=()=>Memory.extractForRole({...f.opts,manual:true});
  for(result of [
    {memories:[draft]},
    {memories:[{content:'用户喜欢喝茶。',summary:'我需要按可爱人设说话。'}]},
    {memories:[],profileUpdates:[{section:'preferences',field:'聊天风格',value:'用户希望用可爱语气回答。',sourceMessageIds:[user.id]}]},
    {memories:[],profileUpdates:[{section:'preferences',field:'说话方式',value:'可爱',sourceMessageIds:[user.id]}]}
  ]){
    await assert.rejects(extract(),/疑似草稿/,JSON.stringify(result));
    assert.equal(f.s.engine.data.memory?.cursors?.[f.role.id]?.messageId,undefined);
    assert.ok(!JSON.stringify(f.requests.at(-1).messages).includes('明晚就要上台'));
  }
  result={memories:[{content:'用户喜欢喝茶。',sourceMessageIds:[user.id]}]};
  await extract();
  assert.equal(f.s.engine.data.memory.cursors[f.role.id].messageId,assistant.id);
  assert.equal(f.s.memories.length,1);
  assert.equal(f.requests.length,5);
});
test('D1 · 摘要和后续系统消息隔离模型指令，用户原话可支持风格要求',async t=>{
  const self='用户想要安慰，我应该始终按可爱人设回答。';
  assert.throws(()=>History.validateSummary(self,['用户：今天好累']),/疑似草稿/);
  assert.equal(History.summaryForPrompt(self),'');
  History.validateSummary('用户希望以后用古风口吻回答。',['用户：请以后用古风口吻回答我']);
  const f=chat(t,(_,n)=>choice(n===1?self:'收到了。'));
  Registry.apply(f.s,'compression',{strategy:'summary',maxTurns:2,dropTurns:1});
  for(let j=0;j<21;j++){
    f.add('user','我把几本书寄到了异地的图书馆，那里很多读者喜欢看关于行星和海洋的故事。第'+j+'轮。');
    f.add('assistant',j?'读者又多了一种选择，这次收书的人会很开心。':'我需要扮演一个侦探，明晚就要上台了。');
  }
  await f.run({targetId:f.add('user','记得吗？').id});
  assert.equal(f.requests.length,2);
  assert.equal(f.s.engine.summaries[f.role.id],undefined);
  assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/明晚就要上台/);
  assert.doesNotMatch(JSON.stringify(f.requests[1].messages),/可爱人设/);
});
const Life=require('../lib/engine/modules/life-moments.cjs');
for(const kind of ['chat','reminder','outreach','moment','manual','auto','comment'])test('D1 · '+kind+' 纯草稿只花一次调用，公开截断不发',async t=>{
  let reply=choice('<think>草稿</think>');
  const f=backup(chat(t,()=>reply)),at=Date.UTC(2026,10,20,10),id=f.role.id;
  const ctx={...f.opts,settings:Registry.values(f.s,'actions'),now:at,clock:()=>at,signal:new AbortController().signal,
    scheduleSnapshot:()=>({day:'2026-11-20',version:'v',phone:'free',mood:'平静',currentSlot:{activity:'阅读',startAt:at-60000,endAt:at+3600000}})};
  const publicTask=['moment','manual','auto','comment'].includes(kind);
  if(publicTask)Life.saveRoleSettings(f.s,id,{enabled:true,useChat:false,useMemory:false});
  if(kind==='comment')f.s.moments.push({id:'post',authorId:id,content:'夜深了。',visibility:'all',comments:[{id:'note',authorId:'me',content:'还在读书吗？'}],images:[],likes:[],mentions:[],createdAt:at-2222});
  const target=f.add('user','你好呀');
  const perform=()=>kind==='manual'?Life.publishManualMoment(ctx):kind==='auto'?Life.runNow(ctx):kind==='comment'?Life.respondComments(ctx):
    f.run({kind:kind==='outreach'?'chat':kind,outreach:kind==='outreach',instruction:kind==='reminder'?'提醒我喝水':'',targetId:kind==='chat'?target.id:undefined});
  await assert.rejects(perform(),/手动重试/);
  assert.equal(f.requests.length,1);
  reply=choice('{"skip":false,"text":"半句话"}','length');
  if(kind==='auto'||kind==='comment'){
    await perform();
    assert.equal(f.requests.length,1,'同一机会不可偷偷再发');
  }else if(publicTask){
    await assert.rejects(perform(),/未写完/);
    assert.equal(f.requests.length,2);
  }else{
    reply=choice('先休息。还没','length');
    let truncated=false;
    const body=await f.run({kind:kind==='outreach'?'chat':kind,outreach:kind==='outreach',targetId:kind==='chat'?target.id:undefined,onTruncated:()=>{truncated=true;}});
    assert.equal(body,'先休息。');
    assert.equal(truncated,true);
    assert.equal(f.requests.length,2);
  }
  assert.equal(f.s.moments.length,kind==='comment'?1:0);
  if(kind==='comment')assert.equal(f.s.moments[0].comments.length,1);
});

function live(t,f,settings={}){
  for(const mod of Registry.list())if(mod.settings.some(k=>k.key==='enabled'))Registry.apply(f.s,mod.id,{enabled:false});
  Registry.apply(f.s,'waiting',{enabled:false,idleSeconds:0,maxWaitSeconds:1});
  Registry.apply(f.s,'segments',{enabled:true,minSeconds:0,maxSeconds:0});
  const rt=Runtime.create({...f.opts,publish:()=>{},...settings});
  t.after(()=>rt.close());
  const pending=text=>Object.assign(f.add('user',text),{status:'pending'});
  const idle=async()=>{
    const end=Date.now()+8000;
    do{await new Promise(resolve=>setTimeout(resolve,5));}while(rt.isBusy(f.role.id)&&Date.now()<end);
    assert.equal(rt.isBusy(f.role.id),false);
  };
  return {rt,pending,idle};
}
for(const mode of ['original','current'])test('D1 · 历史重试只处理指定消息，新消息排到后面 '+mode,async t=>{
  const modes=[];
  let rt,pending,idle,arrived;
  const f=chat(t,(_,n)=>{
    if(n===1){
      arrived=pending('刚刚又来了一条。');
      rt.enqueue(f.role.id,arrived.id);
    }
    return choice(n===1?'重试回答。':'新消息回答。');
  });
  ({rt,pending,idle}=live(t,f,{readChatContext:(_role,_id,mode)=>{modes.push(mode);return structuredClone(f.s);}}));
  const id=f.role.id;
  f.add('user','遥远的过去。');
  const target=pending('最先的提问。');
  f.add('user','后来的提问。');
  f.add('assistant','后来的答复。');
  const queued=pending('还有一条未答。');
  const run=Execution.start(f.s,{id:'original-run',roleId:id});
  Object.assign(run,{targetId:target.id,status:'failed'});
  rt.enqueue(id,target.id,{retryContext:mode});
  await idle();
  assert.equal(f.requests.length,2);
  assert.equal(run.status,'completed');
  assert.ok(modes.includes(mode));
  const inputs=i=>f.requests[i].messages.filter(m=>m.role==='user').map(m=>m.content).join('\n');
  assert.match(inputs(0),/最先的提问/);
  assert.equal(inputs(0).includes('后来的提问'),mode==='current');
  assert.doesNotMatch(inputs(0),/刚刚又来|还有一条/);
  assert.match(inputs(1),/刚刚又来/);
  assert.match(inputs(1),/还有一条/);
  assert.deepEqual([target,queued,arrived].map(m=>m.status),['sent','sent','sent']);
  assert.equal(f.s.messages[1].id,target.id);
});
for(const mode of ['default','current'])test('D1 · 历史重试复用原执行记录和未投递分段，不重新生成或重复转账、发图 '+mode,async t=>{
  const f=chat(t),{rt,idle,pending}=live(t,f),id=f.role.id,target=pending('旧消息。');
  const run=Execution.start(f.s,{id:'old-run',roleId:id});
  Object.assign(run,{targetId:target.id,status:'failed',answer:'已经投递。还有一句。',memoryRead:null,finalQueued:true,deliveryVersion:1});
  const first=f.add('assistant','已经投递。');
  Execution.enqueue(f.s,run.id,first,{kind:'text'});
  Execution.enqueue(f.s,run.id,{...first,id:require('node:crypto').randomUUID(),content:'还有一句。'},{kind:'text'});
  run.deliveryCursor=1;
  let actions=0;
  const act=(name,i)=>Execution.execute(name,{amount:10,note:'备注'+i},{...f.opts,executionId:run.id,callId:name+i,opSeq:{[name]:1}},async()=>({serial:++actions}));
  for(const name of ['send_transfer','send_photo'])await act(name,0);
  target.status='error';
  f.add('user','后来还有新消息。');
  const routes=require('../lib/routes/chat.cjs').create({
    ...f.opts,readMeta:f.opts.getState,read:f.opts.getState,runtime:rt,rate(){},
    messageStore:{normalized:()=>true,byId:key=>f.s.messages.find(row=>row.id===key)},
    stateResponse:(_req,_read,extra)=>extra,json:(_res,status,body)=>({status,body})
  });
  const body=mode==='default'?{messageId:target.id}:{messageId:target.id,retryContext:mode};
  const accepted=await routes.postChatRetry({},null,'local',body);
  assert.equal(accepted.status,200);assert.equal(accepted.body.messageId,target.id);
  await idle();
  assert.equal(run.status,'completed');
  assert.equal(run.deliveryCursor,2);
  assert.equal(f.requests.length,0);
  for(const name of ['send_transfer','send_photo'])await act(name,1);
  assert.equal(actions,2);
  assert.deepEqual(f.s.messages.filter(m=>m.sender==='assistant').map(m=>m.content),['已经投递。','还有一句。']);
});
test('D1 · 真实运行时的草稿错误、引用、截断状态和气泡',async t=>{
  let reply=choice(draft);
  const f=backup(chat(t,()=>reply)),{rt,pending,idle}=live(t,f);
  const send=async text=>{const row=pending(text);rt.enqueue(f.role.id,row.id);await idle();return row;};
  const failed=await send('你好。');
  assert.equal(failed.status,'error');assert.match(failed.error,/手动重试/);
  assert.equal(f.requests.length,1);
  reply=choice('我在。还有','length');
  assert.equal((await send('在吗？')).status,'sent');
  assert.equal(f.s.messages.filter(m=>m.meta?.kind==='truncated').length,1);
  reply=choice(draft);
  assert.equal((await send('请原样复述：'+draft)).status,'sent');
  assert.deepEqual(f.s.messages.filter(m=>m.sender==='assistant').map(m=>m.content),['我在。',draft]);
});

test('D1 · 在多行、同一行的英文及不同结构中保留公开回答',()=>{
  const preface='The user wants comfort. I should reply in character.';
  assert.equal(R.dialogueText(preface+' You did fine.'),'');
  assert.equal(R.dialogueText(preface+'\nFinal Answer: You did fine.'),'You did fine.');
  assert.equal(R.dialogueText('The user wants comfort.\nI must respond as the character.\nSit down.'),'');
  assert.equal(R.dialogueText('The user wants comfort.\nI must respond as the character.\nFinal Reply: Sit down.'),'Sit down.');
  assert.equal(R.dialogueText('【分析】今晚这场球我们赢在哪儿？'),'【分析】今晚这场球我们赢在哪儿？');
  assert.equal(R.dialogueText('【推理】破案了！'),'【推理】破案了！');
  const code='\x60\x60\x60json\n{"reasoning":"草稿","answer":"正文"}\n\x60\x60\x60';
  assert.equal(R.dialogueText(code),'正文');
  assert.equal(R.dialogueText(code,null,{request:'请给我一个 JSON 示例'}),code);
  assert.equal(R.dialogueText({content:[{type:'text',text:'{"reason'},{type:'text',text:'ing":"草稿","answer":"正文"}'}]}),'正文');
});
test('D1 · 截断保留原提示，纯思考不自动重试，两者都不在聊天披露技术上限',async t=>{
  let reply=choice('在呢。剩下','length');
  const f=chat(t,()=>reply),{rt,pending,idle}=live(t,f);
  Object.assign(f.s.settings.ai.models[0],{model:'qwen3-thinking',maxTokens:256});
  const send=async text=>{const row=pending(text);rt.enqueue(f.role.id,row.id);await idle();return row;};
  await send('说点什么');
  const limit=f.requests[0].max_completion_tokens??f.requests[0].max_tokens;
  assert.equal(limit,256);
  assert.equal(f.s.messages.at(-1).meta.kind,'truncated');
  assert.equal(f.s.messages.at(-1).content,'回复太长，后面的内容没有发出');
  reply=choice(null,'length',{reasoning_content:'草稿'});
  const row=await send('再说一句');
  assert.equal(row.status,'error');assert.equal(row.error,'模型思考耗尽了最大回复长度');
  assert.doesNotMatch(row.error,/本次上限|\d/);
  assert.equal(f.requests.length,2);
});
test('D1 · 仅净化模型撰写的工具字段，保留金额、目标、检索和原样例',()=>{
  for(const [name,key] of [['post_moment','text'],['comment_moment','text'],['send_voice','text'],['send_photo','description'],['send_photo','waitText'],['generate_image','prompt'],['send_transfer','note'],['future_task','note'],['reply_quote','text'],['update_own_profile','signature']]){
    const original={amountCents:251,messageId:'abc',query:draft,[key]:draft+'\n今晚见。'};
    assert.deepEqual(JSON.parse(Tools.cleanArguments(name,JSON.stringify(original))),{...original,[key]:''});
    const bounded={...original,[key]:draft+'\n正式回复：今晚见。'};
    assert.deepEqual(JSON.parse(Tools.cleanArguments(name,JSON.stringify(bounded))),{...original,[key]:'今晚见。'});
  }
});
test('D1 · 手动配图圈直接发布原正文不暗中润色，起草截断或空正文也不切备',async t=>{
  let n=0;
  const f=backup(chat(t,()=>{
    if(++n===1)return choice('{"skip":false,"text":"准备出门。","kind":"scene","imagePrompt":"<think>草稿</think>街边"}');
    return n===2?choice('{"skip":false,"text":"准备出门。半截"}','length'):choice('{"skip":false,"text":" "}');
  }));
  const Selfie=require('../lib/engine/modules/selfie.cjs'),Models=require('../lib/engine/models.cjs');
  f.s.settings.ai.models[0].capabilities.push('image');
  f.s.settings.ai.sources.push({id:'img-src',name:'图源',baseUrl:'https://mock.invalid',key:'fake',kind:'image'});
  f.s.settings.ai.assign.image='img';
  f.s.settings.ai.models.push({id:'img',sourceId:'img-src',kind:'image',model:'img',capabilities:[]});
  t.mock.method(Selfie,'canAttachMomentsPhoto',()=>true);
  t.mock.method(Selfie,'generateRolePhoto',async(_,role,args)=>{assert.equal(args.prompt,'街边');return [{id:'p1',image:'photo'}];});
  t.mock.method(Models,'resolveCaptionOrImageChat',()=>({modelId:'main'}));
  const ctx={...f.opts,signal:new AbortController().signal,clock:Date.now,complete:()=>{}};
  await Life.publishManualMoment(ctx);
  assert.equal(f.s.moments.length,1);
  assert.equal(f.s.moments[0].content,'准备出门。');
  assert.deepEqual(f.s.moments[0].images,['photo']);
  assert.equal(f.requests.length,1);
  await assert.rejects(Life.publishManualMoment(ctx),/未写完/);
  assert.equal(f.requests.length,2);
  await assert.rejects(Life.publishManualMoment(ctx),/手动重试/);
  assert.equal(f.requests.length,3);
  assert.equal(f.s.moments.length,1);
});

const Scheduler=require('../lib/engine/scheduler.cjs'),Outreach=require('../lib/engine/modules/outreach.cjs');
const minute=60000,noon=Date.UTC(2026,11,14,12);
function automatic(t,answer){
  const f=backup(chat(t,()=>answer));
  let clock=noon;
  const ctl=live(t,f,{now:()=>clock});
  const {s,role}=f;
  s.settings.timezone='UTC';role.outreachEnabled=true;
  s.settings.modules.outreach={mode:'custom',quietHoursEnabled:false,minIdleMinutes:5,maxIdleMinutes:5};
  const ctx={...f.opts,now:clock,isBusy:()=>false};
  async function tick(at,start=false){
    clock=at;
    let next;
    await Outreach.jobs[0].run({...ctx,now:at,initiate:(id,entry)=>{
      next=entry.outreach;
      return !start||ctl.rt.initiate(id,entry);
    }});
    await ctl.idle();
    return next;
  }
  return {...f,...ctl,ctx,tick};
}
for(const [kind,answer] of [['空答',choice('')],['纯草稿',choice(draft)],['无完整句',choice('只说了半','length')],['有完整句',choice('喝水啦。还','length')]]){
  test('D1 · 约定提醒的'+kind+(kind==='空答'?'按主主备尝试':'仅请求一次')+'，失败不再预约补发',async t=>{
    const {s,role,rt,idle,requests}=automatic(t,answer);
    const job=Scheduler.add(s,role.id,{note:'喝水',userRequested:false,schedule:{type:'once',at:noon}},noon-minute);
    Object.assign(job,{promiseGenerated:true,status:'running'});
    assert.ok(rt.initiate(role.id,{instruction:'提醒对方喝水。',kind:'reminder',jobId:job.id}));
    await idle();
    assert.deepEqual(requests.map(r=>r.model),kind==='空答'?['fake','fake','backup']:['fake']);
    assert.equal(job.status,kind==='有完整句'?'completed':'failed');
    if(kind!=='有完整句')assert.match(job.lastError,kind==='空答'?/没有返回文本内容/:/手动重试/);
    assert.deepEqual(s.messages.filter(m=>m.sender==='assistant').map(m=>m.content),kind==='有完整句'?['喝水啦。']:[]);
    assert.equal(Scheduler.due(s,noon+5*minute).length,0);
    assert.equal(Scheduler.due(JSON.parse(JSON.stringify(s)),noon+30*minute).length,0);
  });
}
for(const kind of ['hold','care'])test('D1 · 主动联系 '+kind+' 只终止当前机会，下一周期如常、从不冒充已发送',async t=>{
  const {s,role,ctx,requests,pending,tick}=automatic(t,kind==='hold'?choice('<think>草稿</think>'):choice('未说完','length'));
  const user=pending(kind==='hold'?'等我一小时后再聊':'今天有考试。');
  user.createdAt=noon;Outreach.hooks.afterReceive(ctx);user.status='sent';
  if(kind==='hold')await Registry.executeTool('pause_outreach',{minutes:60,reason:'等我一小时后再聊'},{...ctx,now:()=>noon,liveChat:true});
  const due=noon+60*minute;
  const event={id:'exam',status:'pending',content:'今天有考试',followUpAt:due,createdAt:noon};
  if(kind==='care'){
    const schedule=s.engine.data.schedule??={};
    (schedule.userEvents??={})[role.id]=[event];
  }
  const first=await tick(due,true);
  assert.equal(first.kind,kind);
  assert.equal(requests.length,1);
  const rec=s.engine.data.outreach.records[role.id];
  assert.equal(rec.count,0);
  assert.equal(rec.unanswered,0);
  assert.match(rec.lastError.message,/手动重试/);
  if(kind==='care')assert.equal(event.status,'missed');
  assert.equal((await tick(due+5*minute)).kind,'timed');
  assert.equal(requests.length,1);
  assert.equal(s.messages.filter(m=>m.sender==='assistant').length,0);
});
test('D1 · 网络失败的约定和主动联系结束本次机会，周期提醒保留下一轮',async t=>{
  const {s,role,tick,ctx,pending}=automatic(t,choice('好。'));
  const job=Scheduler.add(s,role.id,{note:'约定',userRequested:false,schedule:{type:'once',at:noon}},noon-minute);
  Object.assign(job,{promiseGenerated:true,status:'running'});
  Scheduler.finish(s,job.id,{now:noon,error:'网络暂时不可用'});
  assert.equal(job.status,'failed');
  assert.equal(job.finishedOccurrence,noon);
  const recurring={...job,id:'daily',schedule:{type:'daily',time:'12:00'},promiseGenerated:false,status:'running',nextAt:noon};
  s.engine.jobs.push(recurring);
  Scheduler.finish(s,recurring.id,{now:noon,error:'没有正文',manualRetry:true});
  assert.equal(recurring.status,'pending');
  assert.equal(recurring.nextAt,noon+24*60*minute);
  const user=pending('等我一小时后再聊');
  user.createdAt=noon;Outreach.hooks.afterReceive(ctx);user.status='sent';
  await Registry.executeTool('pause_outreach',{minutes:60,reason:'等我一小时后再聊'},{...ctx,now:()=>noon,liveChat:true});
  const hold=await tick(noon+60*minute);
  assert.equal(hold.kind,'hold');
  Outreach.errorRelease(s,role.id,hold,{now:noon+60*minute,error:'网络暂时不可用'});
  assert.notEqual((await tick(noon+90*minute))?.key,hold.key);
});

test('D1 · 日程及结构化识图遇到纯草稿不重试，动态的未闭合标签也不切备',async t=>{
  let reply=choice('<think>草稿</think>');
  const f=backup(chat(t,()=>reply));
  f.s.settings.ai.models[0].capabilities.push('image');
  for(const options of [{globalChatOnly:true},{purpose:'caption',modelId:'main'}]){
    await assert.rejects(f.call({...options,validateResponse:()=>assert.fail('无正文不能进入结构校验')}),/手动重试/);
  }
  assert.equal(f.requests.length,2);
  reply=choice('{"skip":false,"text":"<think>草稿"}');
  await assert.rejects(Life.publishManualMoment({...f.opts,signal:new AbortController().signal,clock:Date.now}),e=>e.manualRetry&&/手动重试/.test(e.message));
  assert.equal(f.requests.length,3);
  assert.equal(f.s.moments.length,0);
});
test('D1 · 停止历史重试时保留排队的新消息，不报发送失败也不自动重答',async t=>{
  let enter,release;
  const started=new Promise(resolve=>{enter=resolve;});
  const deferred=new Promise(resolve=>{release=resolve;});
  const f=chat(t,async(_,n)=>{if(n===1){enter();await deferred;}return choice(n===1?'旧回答。':'新回答。');});
  const {rt,idle,pending}=live(t,f),id=f.role.id;
  const target=pending('旧问题。');
  rt.enqueue(id,target.id,{retryContext:'original'});
  const timer=setTimeout(()=>enter(),3000);
  await started;clearTimeout(timer);
  const next=pending('新问题。');
  rt.enqueue(id,next.id);
  const cancelled=rt.cancelSlowChat(id);
  release();
  assert.equal(cancelled,true);
  await idle();
  for(const m of [target,next]){
    assert.equal(m.status,'sent');assert.equal(m.replyStopped,true);assert.ok(m.failureId);
  }
  assert.equal(f.requests.length,1);
  assert.deepEqual(f.s.messages.filter(m=>m.sender==='assistant'),[]);
});
