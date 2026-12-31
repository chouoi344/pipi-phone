// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs'),R=require('../lib/engine/response.cjs');
const Models=require('../lib/engine/models.cjs'),Catalog=require('../lib/engine/model-catalog.cjs'),Providers=require('../lib/providers.cjs');
const A=require('../lib/engine/actions.cjs'),Parser=require('../lib/provider-chat-stream.cjs'),ModelTest=require('../lib/engine/model-test.cjs');
const {fixture,streamingModelApi}=require('./reply-model-fixture.cjs');

const EN='**Considering the Greeting**\n\nI\'m looking at how a casual morning message lands here.\n\n';
const CN='用户在打招呼，我需要用角色的语气简短回应，不要太热情。\n\n';
const flag={google:{thought:true}};
const delta=(value,finish)=>({choices:[{index:0,delta:value,...(finish?{finish_reason:finish}:{})}]});
const sse=(...rows)=>({status:200,type:'text/event-stream',body:rows.concat('[DONE]').map(row=>'data: '+(typeof row==='string'?row:JSON.stringify(row))+'\n\n').join('')});
const json=(status,value)=>({status,type:'application/json',body:JSON.stringify(value)});
const offline=async()=>{throw new Error('offline');};

async function relay(t,reply){
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  Catalog.resetCache();await Catalog.warmPublicCatalog(offline);
  let hits=0;const server=http.createServer((req,res)=>{req.resume();req.on('end',()=>{hits++;res.writeHead(reply.status,{'content-type':reply.type});res.end(reply.body);});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));Catalog.resetCache();
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;});
  const s=S.initial();S.apply(s,'role.save',{name:'好友',prompt:'楼下花店的店员'});Registry.ensure(s);
  s.settings.ai={sources:[{id:'src',name:'假接口',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'sk-synthetic-000111'}],
    models:[{id:'main',sourceId:'src',model:'gemini-3.8-flash',kind:'chat',capabilities:['text'],maxContextTokens:128000,extraBody:{}}],assign:{chat:'main',chatFallbacks:[]}};
  return {s,role:s.roles[0],hits:()=>hits};
}
function chat(t,s,role,modelApi){
  Registry.apply(s,'waiting',{enabled:false});Registry.apply(s,'segments',{minSeconds:0,maxSeconds:0});
  const runtime=require('../lib/engine/runtime.cjs').create({roleId:role.id,modelApi,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),settings:Registry.values(s,'actions'),signal:new AbortController().signal});
  t.after(()=>runtime.close());
  return async text=>{
    const row=S.message(s,role,'user',text,'text',{status:'pending'});runtime.enqueue(role.id,row.id);
    const end=Date.now()+8000;while(runtime.isBusy(role.id)&&Date.now()<end)await new Promise(resolve=>setTimeout(resolve,5));
    return row;
  };
}
const bubbles=s=>s.messages.filter(m=>m.sender==='assistant').map(m=>m.content);

for(const [name,reply] of Object.entries({
  '非流式独立思考字段':json(200,{choices:[{message:{reasoning_content:EN,content:'早啊'},finish_reason:'stop'}]}),
  '独立思考文本不等于整条标记':json(200,{choices:[{message:{thought:'演示用占位',content:'早啊'},finish_reason:'stop'}]}),
  '非流式只有签名也要保留正文':json(200,{choices:[{message:{extra_content:{google:{thought_signature:'SIG'}},content:'早啊'},finish_reason:'stop'}]}),
  '整帧标记下的多个文本块':sse(delta({extra_content:flag,content:[{type:'text',text:'演示占位一'},{type:'text',text:'演示占位二'}]}),delta({content:'早啊'}),delta({},'stop')),
  '非流式正文中夹有草稿':json(200,{choices:[{message:{content:'<think>'+EN+'</think>早啊'},finish_reason:'stop'}]}),
  'Gemini 旁注标记':sse(delta({role:'assistant',content:EN,extra_content:flag}),delta({content:'早啊'}),delta({},'stop')),
  '布尔标记':sse(delta({content:EN,thought:true}),delta({content:'早啊'}),delta({},'stop')),
  '英文草稿和正文有明确边界':sse(delta({content:'<think>'+EN+'</think>'}),delta({content:'早啊'}),delta({},'stop')),
  '中文草稿和正文有明确边界':sse(delta({content:'（内部草稿）'+CN+'正式回复：早啊'}),delta({},'stop'))
}))test('中转站把思考混进正文时气泡只剩回复：'+name,async t=>{
  const f=await relay(t,reply),row=await chat(t,f.s,f.role,reply.type==='text/event-stream'?streamingModelApi:undefined)('早');
  assert.equal(row.status,'sent',row.error);assert.deepEqual(bubbles(f.s),['早啊']);assert.equal(f.hits(),1);
});

test('A7 中转站只给出角色指令和无标记的尾句时不猜着拆分，也不重新请求',async t=>{
  const f=await relay(t,sse(delta({content:CN}),delta({content:'早啊，吃了吗？'}),delta({},'stop')));
  const row=await chat(t,f.s,f.role,streamingModelApi)('早');
  assert.equal(row.status,'error');assert.deepEqual(bubbles(f.s),[]);assert.equal(f.hits(),1);
});
test('A7 双语普通段落和空行没有明确分界时，保留原文',async t=>{
  const f=await relay(t,sse(delta({content:EN}),delta({content:'早啊'}),delta({},'stop')));
  const row=await chat(t,f.s,f.role,streamingModelApi)('早');
  assert.equal(row.status,'sent',row.error);
  assert.equal(bubbles(f.s).join('').replace(/\s/g,''),(EN+'早啊').replace(/\s/g,''));
  assert.equal(f.hits(),1);
});

test('非流式整条被标为思考时不发气泡、不写入记录、不再次调用',async t=>{
  for(const marked of [{extra_content:flag},{thought:true},{is_thought:true},{is_reasoning:true}]){
    const content=marked.is_reasoning?[{type:'text',text:'演示占位'}]:'演示占位';
    const message={role:'assistant',content,...marked};
    const f=await relay(t,json(200,{choices:[{message,finish_reason:'stop'}]}));
    const row=await chat(t,f.s,f.role)('早');
    assert.deepEqual(bubbles(f.s),[]);
    assert.equal(row.status,'error');assert.match(row.error,/没有可用正文/);
    assert.equal(f.hits(),1);
    assert.equal(R.hasThoughtOutput(message),true);
    assert.equal(R.auxiliaryText(message),'');
    assert.doesNotMatch(JSON.stringify(f.s.messages),/演示占位/);
  }
});
test('音频转写、工具历史和流式预览沿用明确的思考标记，保留独立的签名和原始对象',()=>{
  const Audio=require('../lib/provider-audio.cjs'),H=require('../lib/engine/tool-history.cjs');
  const audio=m=>Audio.parseSSE(JSON.stringify({choices:[{message:m,finish_reason:'stop'}]})).choices[0].message.content;
  const hidden={type:'text',text:'演示占位',thought:true},answer={type:'text',text:'回家吃饭'};
  const mixed={role:'assistant',content:[hidden,answer]},marked={...mixed,extra_content:flag};
  const original=structuredClone(marked);
  assert.equal(audio(mixed),'回家吃饭');assert.equal(audio(marked),'');
  assert.equal(H.stripThinkingFields(mixed).content,'回家吃饭');
  assert.equal(H.stripThinkingFields(marked).content,null);
  assert.deepEqual(marked,original);
  const events=[],stream=Parser.create({onStreamEvent:event=>events.push(event.type)});
  stream.feed(Buffer.from(sse(delta({is_thought:1,content:[{type:'text',text:'演示占位',thought_signature:'SIG'}]}),
    delta({thought:false,content:[answer]}),delta({},'stop')).body));
  const message=stream.finish().choices[0].message;
  assert.deepEqual(events,['reasoning','text']);
  assert.equal(message.content[0].thought_signature,'SIG');
  assert.equal(R.dialogueText(message),'回家吃饭');
});
test('只有思考没有正文时如实报错，不当成消息发出',async t=>{
  for(const [finish,wanted] of [['stop',/没有可用正文/],['length',/思考耗尽了最大回复长度/]])await t.test(finish,async t=>{
    const f=await relay(t,sse(delta({content:EN,extra_content:flag}),delta({},finish))),row=await chat(t,f.s,f.role,streamingModelApi)('早');
    assert.equal(row.status,'error');assert.match(row.error,wanted);assert.deepEqual(bubbles(f.s),[]);
  });
});

test('思考帧旁边的签名和工具调用保留，标记本身不带进下一轮',async t=>{
  const f=await relay(t,sse(
    delta({content:EN,extra_content:{google:{thought:true,thought_signature:'SIG'}},tool_calls:[{index:0,id:'call_1',type:'function',function:{name:'send_voice',arguments:'{"text":"早"}'}}]}),
    delta({content:'早啊'}),delta({},'tool_calls')));
  const c={...f.s.settings.ai.sources[0],model:'gemini-3.8-flash',timeoutSeconds:5};
  const value=await Providers.request(c,'/chat/completions',{body:{model:c.model,stream:true,messages:[{role:'user',content:'早'}]},chatStream:true});
  const message=value.choices[0].message;
  assert.equal(message.content,'早啊');assert.equal(message.tool_calls[0].function.name,'send_voice');
  assert.deepEqual(message.extra_content,{google:{thought_signature:'SIG'}});
  assert.equal(typeof Parser.create,'function');
});

test('更多思考标签和外壳都能认出',()=>{
  for(const [name,text] of Object.entries({
    details:'<details><summary>思考过程</summary>\n先分析\n</details>\n早啊',
    'details type':'<details type="reasoning" done="true">\n先分析\n</details>\n早啊',
    '状态行':'*Thinking...*\n先分析一下\n---\n早啊',
    '标签对':'思考：先分析一下\n回复：早啊',
    'answer 外壳':'<answer>早啊</answer>',
    'response 外壳':'<think>先分析</think><response>早啊</response>',
    '菱形标签':'◁think▷先分析◁/think▷早啊',
    thinking_mode:'<thinking_mode>先分析</thinking_mode>早啊',
    '中文方括号':'【思考过程】先分析【/思考过程】早啊'
  }))assert.equal(R.dialogueText(text),'早啊',name);
});

test('角色的正常台词一个字都不删',()=>{
  for(const text of ['我想你了。','用户手册在哪？我得回复客户了。','用户在群里骂人，我得去回复一下。\n晚点找你','客服说用户的问题会尽快回复。\n等着吧',
    'The user table is broken. I should fix it first.\n烦死了，今天又加班','I love you.\n睡吧','Hey, I just got home.\n你呢？','**Planning a trip**\n下周去海边怎么样',
    '**重点**：别迟到\n记得带伞','I can be your hero, baby\nI can kiss away the pain\n这首歌好听','在演一个新角色，我得用方言说话。\n好难','思考：人生的意义是啥？\n我也不知道',
    '（思考：晚上吃啥）\n火锅吧','我在看 <details> 这个标签怎么写','输出：100\n回答：对','Thinking...\n等我想想','*Thinking...*\n好困'])
    assert.equal(R.dialogueText(text,undefined,{chatDraft:true}),text);
});

test('A7 标题、语言变化和空行不授权截取后一段作为角色台词',()=>{
  // A plausible bilingual paragraph is not a protocol. Preserve it exactly.
  for(const text of [EN+'早啊，刚醒。','**Planning a holiday**\n\nI need to take a break.\n\n我们去海边吧。']){
    for(const chatDraft of [true,false])assert.equal(R.dialogueText(text,undefined,{chatDraft}),text);
  }
  // Strong, unresolved role instructions cannot donate an arbitrary tail.
  for(const raw of [CN+'早啊\n刚醒',"The user is asking what I'm doing. I should answer in character.\n\nHey~\n早啊"]){
    assert.equal(R.dialogueText(raw),'');
    assert.equal(R.dialogueText(raw,undefined,{partial:true}),'');
  }
  assert.equal(R.dialogueText('【内部草稿】用户发来一句早安。\n1. 角色刚睡醒，应该慵懒\n2. 回复要简短\n\n【最终回复】早啊'),'早啊');
});

test('旧版本存下的思考气泡不再带给模型，聊天记录本身不改',async t=>{
  const s=S.initial();S.apply(s,'role.save',{name:'好友',prompt:'楼下花店的店员'});Registry.ensure(s);const role=s.roles[0];
  const f=fixture(t,()=>({message:{role:'assistant',content:'吃过了。'},finish_reason:'stop'}));s.settings.ai=f.s.settings.ai;
  S.message(s,role,'user','早上好','text',{status:'sent'});
  const old=['**Considering the Greeting**','I\'m looking at how a casual morning message lands here.','早啊，刚醒。'];
  for(const text of old)S.message(s,role,'assistant',text,'text');
  const row=await chat(t,s,role)('吃了吗');
  assert.equal(row.status,'sent',row.error);
  const sent=JSON.stringify(f.requests.at(-1).messages);
  assert.match(sent,/早啊，刚醒/);assert.doesNotMatch(sent,/Considering the Greeting|casual morning/);
  assert.deepEqual(bubbles(s),[...old,'吃过了。']);
});

test('发语音和发朋友圈时，混入开头的思考不会被念出或发出',async t=>{
  for(const lead of ['<think>'+EN+'</think>','（内部草稿）'+CN+'正式回复：','<details><summary>思考过程</summary>\n'+CN+'</details>\n']){
    const s=S.initial();S.apply(s,'role.save',{name:'好友',prompt:'楼下花店的店员'});Registry.ensure(s);const role=s.roles[0];
    S.message(s,role,'user','早安','text',{status:'sent'});
    const ctx={roleId:role.id,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),settings:Registry.values(s,'actions'),signal:new AbortController().signal};
    const spoken=[];t.mock.method(Registry.get('voice'),'canSend',()=>true);
    t.mock.method(Providers,'speak',async(_source,text)=>{spoken.push(text);return 'data:audio/wav;base64,'+require('node:fs').readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');});
    await A.execute('send_voice',{text:lead+'早啊。'},ctx);
    await A.execute('post_moment',{text:lead+'外面下雪了'},ctx);
    assert.deepEqual(spoken,['早啊。']);assert.equal(s.moments.at(-1).content,'外面下雪了');
  }
});

test('回复还在生成时，临时预览不显示开头的思考草稿',async t=>{
  const preview=text=>R.dialogueText(text,undefined,{truncated:true,partial:true});
  assert.equal(preview('<think>**Considering the Greeting**\n\nI\'m looking at how'),'');
  assert.equal(preview('（内部草稿）The user said hi. I should'),'');
  assert.equal(preview('用户在打招呼，我需要用角色的语气简短回应'),'');
  assert.equal(preview('I am thinking about you.'),'I am thinking about you.');
  assert.equal(preview('<think>'+EN+'</think>早啊'),'早啊');
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE chat_receipts(id TEXT PRIMARY KEY)');
  const rows=new Map(),published=[];t.after(()=>db.close());
  const store=require('../lib/chat-generations.cjs').create({db,installationId:'u',publish:(type,data)=>published.push(data),
    getMessage:id=>rows.get(id)});
  const m={id:'m1',roleId:'r1',sender:'assistant',type:'text',content:''};rows.set(m.id,m);
  const run=store.start(m,'c1','u'),stream=store.begin([m.id],new AbortController().signal);
  stream.observe({type:'text',text:'<think>**Considering the Greeting**\n\nI\'m looking at'});
  await new Promise(resolve=>setTimeout(resolve,500));assert.equal(store.snapshot(store.active(m.id)).content,'');
  stream.observe({type:'text',text:' a morning message.\n\n</think>早啊'});
  await new Promise(resolve=>setTimeout(resolve,500));assert.equal(store.snapshot(store.active(m.id)).content,'早啊');
  stream.close();
});

test('公开目录记录互相冲突时，已知型号仍然带上工具',async t=>{
  t.after(()=>Catalog.resetCache());
  const row=(id,context,input=['text'],tools=true)=>({[id]:{id,tool_call:tools,modalities:{input},limit:{context}}});
  const directory={
    a:{models:{...row('deepseek-chat',131072),...row('qwen3-max',256000),...row('grok-4.3',200000),...row('deepseek-reasoner',128000,['text'],false)}},
    b:{models:{...row('deepseek-chat',128000),...row('qwen3-max',262144,['text','pdf']),...row('grok-4.3',1000000,['text','image'])}}
  };
  const online=async()=>({ok:true,json:async()=>directory}),baseUrl='https://relay.example/v1';
  let body;t.mock.method(Providers,'request',async(_config,_path,options)=>{body=options.body;return {choices:[{message:{role:'assistant',content:'好'},finish_reason:'stop'}]};});
  for(const model of ['deepseek-chat','deepseek-reasoner','qwen3-max','grok-4.3'])for(const fetchImpl of [offline,online]){
    Catalog.resetCache();await Catalog.warmPublicCatalog(fetchImpl);
    const info=await Catalog.metadata(model,{baseUrl,entry:{id:model,object:'model'},fetchImpl});
    const s=S.initial();Registry.ensure(s);
    s.settings.ai={sources:[{id:'src',name:'r',baseUrl,key:'sk-synthetic-000111'}],models:[{id:'main',sourceId:'src',model,kind:'chat',capabilities:info.capabilities,discovery:info.discovery,maxContextTokens:0,extraBody:{}}],assign:{chat:'main',chatFallbacks:[]}};
    await Models.call(s,{messages:[{role:'user',content:'嗨'}],tools:[{type:'function',function:{name:'send_voice',description:'发语音',parameters:{type:'object',properties:{}}}}]});
    assert.equal(body.tools?.[0]?.function.name,'send_voice',model+(fetchImpl===online?' 联网':' 离线'));
  }
});

test('服务地址填成网页时直接说地址不对，回复传到一半仍按未收到完整结果处理',async t=>{
  await t.test('网页',async t=>{
    const f=await relay(t,{status:200,type:'text/html',body:'<!DOCTYPE html><html><body>login</body></html>'}),row=await chat(t,f.s,f.role)('早');
    assert.match(row.error,/请检查服务地址，勿填网页首页/);assert.equal(f.hits(),1,'不自动重发');
    await assert.rejects(ModelTest.testConnection(f.s,'main',{}),/请检查服务地址，勿填网页首页/);
  });
  await t.test('半截 JSON',async t=>{
    const f=await relay(t,{status:200,type:'application/json',body:'{"choices":[{"mess'}),row=await chat(t,f.s,f.role)('早');
    assert.match(row.error,/未收到完整结果/);assert.equal(f.hits(),1);
  });
  await t.test('路径 404',async t=>{
    const f=await relay(t,json(404,{error:{message:'Not Found'}}));
    await assert.rejects(ModelTest.testConnection(f.s,'main',{}),/请检查服务地址中的 \/v1 和模型名（404）/);
  });
});

test('测试连接会说明回复里混入了没有标记的思考',async t=>{
  await t.test('没有标记',async t=>{
    const f=await relay(t,sse(delta({content:'**Planning Reply**\n\nThe user wants OK.\n\nOK'},'stop')));
    assert.match((await ModelTest.testConnection(f.s,'main',{})).detail,/已连通.*思考内容/);
  });
  await t.test('有标记时能清掉，不提示',async t=>{
    const f=await relay(t,sse(delta({content:EN,extra_content:flag}),delta({content:'OK'},'stop')));
    assert.equal((await ModelTest.testConnection(f.s,'main',{})).detail,'OK');
  });
});

