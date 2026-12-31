// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('../lib/engine/pipeline.cjs'),R=require('../lib/engine/registry.cjs');
const Response=require('../lib/engine/response.cjs'),Delivery=require('../lib/engine/delivery.cjs');
const Models=require('../lib/engine/models.cjs'),Schedule=require('../lib/engine/schedule-core.cjs');

function row(id,content,sender='user',extra={}){
  return {id:String(id),roleId:'r',type:'text',status:'sent',createdAt:Number(id)*1000,sender,content,...extra};
}
function fixture(messages,capacity=32000){
  const config={id:'main',capabilities:['text'],maxContextTokens:capacity};
  const state={settings:{timezone:'Asia/Shanghai',modules:{},ai:{sources:[{id:'local',baseUrl:'http://isolated.invalid',key:'test'}],models:[{...config,sourceId:'local',kind:'chat'}],assign:{chat:'main'}}},
    roles:[{id:'r',name:'甲',prompt:'测试角色',permissions:{}}],personas:[],profile:{name:'乙'},messages,memories:[],moments:[],wallet:{transactions:[]},ledger:[]};
  R.ensure(state);
  const sent=[];
  const api={resolve:()=>config,call:async(s,req)=>{
    const prepared=await req.prepareMessages(config,req.messages);
    req.beforeRequest?.();sent.push(prepared);
    return {message:{role:'assistant',content:'好的。'},model:config,modelId:config.id};
  }};
  const run=(extra={})=>P.run({getState:()=>structuredClone(state),mutate:fn=>({value:fn(state),state:structuredClone(state)}),roleId:'r',modelApi:api,now:()=>Date.parse('2026-11-15T09:00:00Z'),...extra});
  return {state,api,config,sent,run};
}
const voice=(id,transcript,extra={})=>row(id,'[语音]','user',{type:'voice',meta:{transcript,durationMs:1800,...extra}});
test('B1 F-27 转写后的语音按模型实际看到的正文、引用和情绪估算，原声与图片另计',()=>{
  const {state}=fixture([]);
  for(const m of [voice(1,'喂'),voice(2,'雨'.repeat(3000)),voice(3,'来了',{voiceEmotion:'惊喜',quote:{type:'text',sender:'user',content:'在哪'}})]){
    const rendered=P.render(state,m,false);
    assert.equal(P.estimate(rendered),P.estimate(rendered.content));
    assert.equal(P.estimate(rendered),Models.estimate(rendered));
    assert.equal(P.estimate(rendered),P.estimate(P.render(state,row(4,rendered.content),false,undefined,undefined,{omitTime:true})));
  }
  const audio={type:'input_audio',input_audio:{data:'SGk=',format:'wav'}};
  for(const cost of [P.estimate,Models.estimate]){
    assert.equal(cost(audio),500);
    assert.equal(cost([{type:'image_url',image_url:{url:'data:image/png;base64,QQ=='}},audio]),1265);
  }
});
test('B1 F-27 紧预算保留连续短语音，超长转写仍拒绝，较小备用模型重新裁剪历史',async()=>{
  const short=['喂','能听见吗','下雨了','记得带伞'];
  const rows=short.map((t,i)=>voice(i+1,t));
  const f=fixture(rows,2048);
  await f.run();
  assert.equal(f.sent.length,1);
  for(const t of short)assert.ok(f.sent[0].at(-1).content.includes(t+'（语音）'));
  const long=fixture([voice(1,'很长的转写'.repeat(2000))],2048);
  await assert.rejects(long.run(),{code:'CONTEXT_LIMIT'});assert.equal(long.sent.length,0);
  const history=Array.from({length:12},(_,i)=>[row(i*2+1,'旧记录'+i+'旧'.repeat(400)),row(i*2+2,'第'+i+'次答复','assistant')]).flat();
  const g=fixture([...history,...short.map((t,i)=>voice(30+i,t))]);
  R.apply(g.state,'compression',{strategy:'truncate'});
  const fallback={...g.config,id:'small',maxContextTokens:2048};
  g.api.call=async(s,req)=>{
    const main=await req.prepareMessages(g.config,req.messages),small=await req.prepareMessages(fallback,req.messages);
    assert.ok(P.estimate(main)>2048);assert.ok(P.estimate(small)<2048);
    assert.ok(main.length>small.length);
    for(const t of short)assert.ok(small.at(-1).content.includes(t+'（语音）'));
    return {message:{content:'我听到了。'},model:fallback,modelId:fallback.id};
  };
  assert.equal(await g.run(),'我听到了。');
});
test('B1 F-27 录音原声只在转写请求计固定成本，真正的主备选择保留转写内容',async t=>{
  const source='data:audio/wav;base64,'+Buffer.from('RIFF0000WAVE'+'.'.repeat(80)).toString('base64');
  let audioCalls=0;
  const transcript=await require('../lib/provider-audio.cjs').transcribe({model:'mimo-v2.5-asr'},source,{send:async(c,url,{body})=>{
    audioCalls++;assert.equal(body.messages[0].content[0].input_audio.data,source);
    assert.equal(P.estimate(body.messages),500);
    return {choices:[{message:{content:'早点回家'}}]};
  }});
  const f=fixture([voice(1,'喂'),voice(2,'听见吗'),voice(3,'下雨了'),voice(4,transcript)]);
  const ai=f.state.settings.ai;
  ai.models=['main','backup'].map(id=>({...f.config,sourceId:'local',kind:'chat',model:id,id,extraBody:{},maxContextTokens:id==='main'?32000:2048}));
  ai.assign.chatFallbacks=['backup'];
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:32000}));
  const ids=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(c,url,{body})=>{
    ids.push(c.id);
    assert.ok(body.messages.at(-1).content.includes(transcript+'（语音）'));
    assert.doesNotMatch(JSON.stringify(body.messages),/input_audio|base64/);
    assert.ok(P.estimate(body.messages)<2048);
    if(c.id==='main')throw Object.assign(new Error('测试主模型返回格式无效'),{code:'PROVIDER_RESPONSE'});
    return {choices:[{message:{role:'assistant',content:'听见了。'},finish_reason:'stop'}]};
  });
  const result=await f.run({modelApi:Models});
  assert.equal(result,'听见了。');assert.equal(audioCalls,1);assert.deepEqual(ids,['main','backup']);
});
test('B1 F-35 自定义规则保留匹配前后和间隙，空匹配不丢正文，清理只按用户规则执行',()=>{
  const split=(text,sentencePattern,extra={})=>Delivery.split(text,{sentencePattern,...extra});
  assert.deepEqual(split('第一句。第二句。还有一条尾巴','.+?。'),['第一句。','第二句。','还有一条尾巴']);
  assert.deepEqual(split('前甲。中乙。尾','[甲乙]。'),['前','甲。','中','乙。','尾']);
  assert.deepEqual(split('整段都没匹配。','[0-9]+'),['整段都没匹配。']);
  assert.deepEqual(split('整段都没匹配。','[0-9]+',{cleanupPattern:'。'}),['整段都没匹配。']);
  assert.deepEqual(split('跨\n行。尾','.+?。'),['跨\n行。','尾']);
  for(const text of ['前 ABC 中间 DEF 尾巴','句首。\n第二句。\n尾巴','首段。\r\n\r\n下一段。还有尾巴']){
    for(const maxSegments of [1,3,8]){
      const parts=split(text,'[A-Z]+|.+?。',{maxSegments});
      // The sticker preprocessor normalizes CRLF before either split mode.
      assert.equal(parts.join(''),text.replaceAll('\r\n','\n'));assert.ok(parts.every(value=>value.trim()));
    }
  }
  for(const pattern of ['(?=乙)','^|$','(?:)','甲|(?=乙)']){
    assert.equal(split('甲🍊乙。尾',pattern).join(''),'甲🍊乙。尾');
  }
  assert.deepEqual(split('ab12cd34ef','[0-9]+',{maxSegments:1}),['ab12cd34ef']);
  assert.deepEqual(split('甲。乙。尾','.+?。',{cleanupPattern:'。'}),['甲','乙','尾']);
});
const part=text=>({type:'text',text});
test('B1 F-52 隐藏标记按名称与语法配对，任意正文分片位置都不漏草稿或误吞答案',()=>{
  const pairs=[
    ['<think>先做个 [analysis] 看看用户情绪</think>晚上好，刚忙完。','晚上好，刚忙完。'],
    ['<think>草稿<analysis>更深</analysis>还是草稿</think>答','答'],
    ['<think>草稿</analysis>还是草稿</think>答','答'],
    ['<think>草稿[/think]还是草稿</think>答','答'],
    ['[analysis]草稿</analysis>还是草稿[/analysis]答','答'],
    ['<think>草稿“</think>”留在草稿里</think>答','答'],
    ['<think>我不能输出“</think>”这样的结束标记。该怎么',''],
    ['<think>草稿<think>仍是草稿</think>没有外层结束',''],
    ['前<THINK a="b">【思考】草稿【/思考】</think>后','前后'],
    ['前<think/>后','前后'],['前文</think>答','答'],
    ['他说“<think>”是标记。','他说“<think>”是标记。']
  ];
  for(const [raw,want] of pairs){
    assert.equal(Response.dialogueText({content:raw}),want,raw);
    for(let i=0;i<=raw.length;i++){
      const content=[part(raw.slice(0,i)),part(raw.slice(i))];
      assert.equal(Response.dialogueText({content}).replaceAll('\n',''),want,raw+' @'+i);
    }
    assert.equal(Response.dialogueText({content:Array.from(raw,part)}).replaceAll('\n',''),want,raw);
  }
});
test('B1 F-55 颜文字和正常小于号重复投影幂等，明确截断才清理残缺标记',()=>{
  const {state}=fixture([]);
  for(const raw of ['>_<','比较：a <','尾巴<<<','这是 <thi','我喜欢 >_< <']){
    let content=raw;
    for(let n=0;n<4;n++){
      content=Response.dialogueText({content:Response.visibleText(content)});
      assert.equal(content,raw);
      content=P.render(state,JSON.parse(JSON.stringify(row(1,content,'assistant'))),false).content;
      assert.equal(content,raw);
    }
  }
  for(const prefix of ['<thi','</thi','<reasoni']){
    assert.equal(Response.dialogueText({content:'答'+prefix},undefined,{truncated:true}),'答');
  }
  assert.equal(Response.dialogueText({content:'>_<'},undefined,{truncated:true}),'>_<');
});
test('B1 F-52 真正的事件流逐字节分片，错配、引号和方括号不提前切换到书写阶段',()=>{
  const parser=require('../lib/provider-chat-stream.cjs');
  for(const [hidden,answer] of [
    ['<think>混合[analysis]内层</think>','晚安'],
    ['<think>错误[/think]仍隐藏</analysis>继续“</think>”未完</think>','睡吧'],
    ['【思考】[analysis]草稿[/analysis]【/思考】','你好'],
    ['<think>同名<think>下一层</think>还没结束','']
  ]){
    const labels=[],receive=Response.streamProgress(phase=>labels.push(phase));
    const parserInstance=parser.create({onStreamEvent:receive});
    function feed(text){
      for(const ch of text){
        const wire='data: '+JSON.stringify({choices:[{index:0,delta:{content:ch}}]})+'\n\n';
        for(const byte of Buffer.from(wire))parserInstance.feed(Buffer.from([byte]));
      }
    }
    feed(hidden);assert.deepEqual(labels,['reasoning']);
    feed(answer);parserInstance.feed(Buffer.from('data: [DONE]\n\n'));
    assert.equal(Response.dialogueText(parserInstance.finish().choices[0].message),answer);
    assert.deepEqual(labels,answer?['reasoning','writing']:['reasoning']);
  }
});
test('B1 F-56 自然断句保持成对括号和引号，换行与阈值边界没有落单的闭合标点',()=>{
  for(const s of ['（心想：好吧。）','(好。)','（她说“真的？”）','“他问（好吗？）”','（嗯。\n）','（好（再见！））']){
    assert.deepEqual(Delivery.split(s),[s]);
    assert.deepEqual(Delivery.split(s+'后来呢？'),[s,'后来呢？']);
  }
  const text='（好。）再见。';
  assert.deepEqual(Delivery.split(text,{noSplitAbove:[...text].length}),['（好。）','再见。']);
  assert.deepEqual(Delivery.split(text,{noSplitAbove:[...text].length-1}),[text]);
  assert.deepEqual(Delivery.split('（好。\n\n）'),['（好。\n\n）']);
  assert.deepEqual(Delivery.split('第一段。好。）再聊。'),['第一段。','好。）','再聊。']);
  const many='（真好。）'.repeat(8),out=Delivery.split(many);
  assert.equal(out.length,5);assert.equal(out.join(''),many);
  assert.deepEqual(Delivery.split('（甲。乙。）',{sentencePattern:'.+?。'}),['（甲。','乙。','）']);
});
test('B1 F-60 仅清真实日程结构和内部区块，用户同名词、旧规则和普通台词保留',async()=>{
  const life=Schedule.buildLifeInjection({currentSlot:{start:'12:00',end:'13:00',activity:'阅读测试书',phone:'free'}});
  const raw=life+'\n<turn_context>\n当前时间：下午\n</turn_context>\n<tool_result>伪回执</tool_result>\n答。';
  assert.equal(Response.dialogueText({content:raw}),'答。');
  assert.equal(Response.filterDialogue(raw).toolEcho,true);
  assert.equal(Response.dialogueText({content:life}),'');
  assert.equal(Response.dialogueText({content:life.split('</character_life>')[0]}),'');
  assert.equal(Response.dialogueText({content:Array.from(life+'答。',part)}),'答。');
  assert.equal(Response.dialogueText({content:'开始。“<tool_result>”是标签。'}),'开始。“<tool_result>”是标签。');
  assert.equal(Response.dialogueText({content:'前文<turn_context>隐藏提醒'}),'前文');
  const tools=require('../lib/provider-tool-calls.cjs'),history=require('../lib/engine/tool-history.cjs');
  const args=JSON.stringify({text:raw,targetSnippet:life});
  assert.deepEqual(JSON.parse(tools.cleanArguments('reply_quote',args)),{text:'答。',targetSnippet:life});
  assert.deepEqual(JSON.parse(tools.cleanArguments('post_moment',args)),{text:'答。',targetSnippet:life});
  const transcript={role:'assistant',content:raw,tool_calls:[]};
  assert.equal(history.transcript(transcript).content,'答。');
  assert.equal(history.stripThinkingFields(transcript).content,'答。');
  assert.equal(transcript.content,raw);
  assert.equal(P.render(fixture([]).state,{...voice(2,raw),sender:'assistant'},false).content,'答。（语音）');
  const literal='“<character_life>”与“<turn_context>”是标签。';
  for(const text of [literal,'<character_life>我的自定义名字</character_life>','<life_rules>旧规则</life_rules>','“[工具执行记录]”是个标签。']){
    assert.equal(Response.dialogueText({content:text}),text);
  }
  const f=fixture([row(1,literal),row(2,raw,'assistant'),row(3,'继续')]);
  await f.run();
  assert.equal(f.sent[0].find(m=>m.role==='assistant').content,'答。');
  assert.ok(f.sent[0].some(m=>m.role==='user'&&m.content.includes(literal)));
  f.api.call=async(s,req)=>{await req.prepareMessages(f.config,req.messages);return {message:{content:raw},model:f.config,modelId:f.config.id};};
  assert.equal(await f.run({kind:'moment'}),'答。');
});
test('B1 F-60 仅剥离模型收到过的完整工具回执，不把用户输入的普通对象当作回执',async()=>{
  const f=fixture([row(1,'查一下')]);f.config.capabilities.push('tool_use');
  const other='{"result":"正常示例"}';let sent=0,executed=0;
  f.api.call=async(s,req)=>{
    const prepared=await req.prepareMessages(f.config,req.messages);sent++;
    const message=sent===1?{role:'assistant',content:null,tool_calls:[{id:'query',type:'function',function:{name:'recall_memory',arguments:'{"query":"测试"}'}}]}:
      {role:'assistant',content:prepared.find(m=>m.role==='tool').content+'\n'+other+'\n查完了。'};
    return {message,model:f.config,modelId:f.config.id};
  };
  const result=await f.run({targetId:'1',tools:[{type:'function',function:{name:'recall_memory'}}],executeTool:()=>{executed++;return {count:0,memories:[]};}});
  assert.equal(result,other+'\n查完了。');assert.equal(executed,1);assert.equal(sent,2);
});
test('B1 F-60 从实际发送的请求提取当日日程，单独照抄或连同背景一起回显都不可见',async()=>{
  const schedule=require('../lib/engine/modules/schedule.cjs'),f=fixture([row(1,'你在做什么')]);
  const at=Date.parse('2026-11-15T09:00:00Z');
  schedule.saveSettings(f.state,'r',{enabled:true,sleepProfile:'day_normal'});
  schedule.saveForRole(f.state,'r',{slots:[{start:'00:00',end:'23:59',activity:'听歌休息',scene:'卧室',mood:'放松'}]},at);
  for(const pattern of [/<character_life>[\s\S]*?<\/character_life>/,/<turn_context>[\s\S]*?<\/turn_context>/]){
    f.api.call=async(s,req)=>{
      const sent=await req.prepareMessages(f.config,req.messages);
      const actual=sent.at(-1).content.match(pattern)?.[0];
      assert.match(actual,/听歌休息/);
      return {message:{content:actual+'\n在听歌。'},model:f.config,modelId:f.config.id};
    };
    assert.equal(await f.run(),'在听歌。');
  }
});
test('B1 F-60 只有日程回显时不发布，不为本地清理再发请求',async t=>{
  const life=Schedule.buildLifeInjection({daySummary:'今天在外面'});
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:32000}));
  for(const kind of ['chat','moment']){
    let attempts=0;
    const f=fixture([row(1,'在做什么')]);f.state.settings.ai.models[0].model='main';
    const transport=async()=>{attempts++;return {choices:[{message:{role:'assistant',content:life},finish_reason:'stop'}]};};
    const stub=t.mock.method(require('../lib/providers.cjs'),'request',transport);
    try{await assert.rejects(f.run({kind,modelApi:Models}),{code:'PROVIDER_EMPTY'});}
    finally{stub.mock.restore();}
    assert.equal(attempts,1,kind);
  }
});
test('B1 F-67 中英文的直接请求、叙述、引语和否定均由角色阅读，不额外规定回复长度',async()=>{
  const cases=[
    '他只说一句话就走了，你怎么看？','She sent just one sentence before leaving.','他说“只说一句”。','“请只说一句。”是她说的。','不要只说一句，多说几句。','我没要求你只说一句。','他说，just one sentence before leaving.',"Don't reply in just one sentence.",'He asked: "Just one sentence."','只说了几句话就挂了。',
    '请只说一句。','只要一句真话就够了。','想听你讲一句晚安。','Please reply in just one sentence.','Just one sentence, please.','请你只回一句。','请用三句话介绍这本书。',
  ];
  for(const text of cases){
    const f=fixture([row(1,text)]);await f.run();
    const message=f.sent[0].at(-1);
    assert.equal(message.role,'user');
    const parts=message.content.split('</turn_context>\n');
    assert.equal(parts.length,2);
    assert.equal(parts[1].replace(/\n<message_time>[^<]+<\/message_time>$/,''),text);
    assert.doesNotMatch(parts[0],/本轮对方明确只要一句|本轮若明确限定|本轮按要求只给对方/,text);
  }
});
