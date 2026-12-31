// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const P=require('../lib/engine/pipeline.cjs'),R=require('../lib/engine/registry.cjs'),D=require('../lib/engine/delivery.cjs');
function fixture({capacity=100000,capabilities=['text'],messages=[]}={}){
  let state={settings:{timezone:'Asia/Shanghai',modules:{},ai:{sources:[{id:'source',baseUrl:'http://isolated.invalid',key:'isolated'}],models:[{id:'chat',sourceId:'source',kind:'chat',capabilities}],assign:{chat:'chat',caption:''}}},roles:[{id:'r',name:'甲',prompt:'只知道甲',relationship:'朋友',personaId:'p',permissions:{},quietStart:'22:00',quietEnd:'08:00'},{id:'other',name:'乙',prompt:'SECRET_OTHER_ROLE'}],personas:[{id:'p',name:'我的身份',prompt:'本会话人设'},{id:'otherp',name:'SECRET_OTHER_PERSONA',prompt:'SECRET_OTHER_PERSONA'}],profile:{name:'用户'},messages,memories:[{roleId:'r',content:'一起去过公园'},{roleId:'other',content:'SECRET_OTHER_MEMORY'}],moments:[],wallet:{transactions:[]},ledger:[{note:'SECRET_LEDGER'}]};
  R.ensure(state);const requests=[];
  const config={id:'chat',capabilities,maxContextTokens:capacity};
  const api={resolve:(s,purpose)=>purpose==='compress'?{...config,maxContextTokens:100000}:config,call:async(s,request)=>{const active=api.resolve(s,request.purpose),messages=request.prepareMessages?await request.prepareMessages(active,request.messages):request.messages;request.beforeRequest?.();requests.push(structuredClone({...request,messages,signal:undefined,onUsage:undefined,prepareMessages:undefined,beforeRequest:undefined}));return {message:{role:'assistant',content:request.purpose==='compress'?'保留的旧事':'你好。\n今天好吗？'},usage:{inputTokens:20,estimated:false,inputEstimated:false},modelId:'chat',model:config};}};
  const opts={getState:()=>structuredClone(state),mutate:fn=>{const value=fn(state);return {state:structuredClone(state),value};},roleId:'r',modelApi:api,now:()=>Date.parse('2026-11-15T09:00:00Z')};
  return {opts,requests,api,state:()=>state,config};
}
function m(id,sender,content,extra={}){return {id,roleId:'r',sender,content,type:'text',status:'sent',createdAt:Number(id.replace(/\D/g,''))*1000,...extra};}
const withoutTurnContext=content=>typeof content==='string'?content.replace(/^<turn_context>[\s\S]*?<\/turn_context>\n?/,'').replace(/\n?<message_time>[^<]*<\/message_time>/g,''):content;
function protectedRecent(){const rows=[];for(let i=0;i<15;i++)rows.push(m('recent-u'+i,'user','保留问'+i),m('recent-a'+i,'assistant','保留答'+i));return rows;}
test('限制轮数时保留完整的连续用户消息、工具回复及相邻系统消息',()=>{
  const rows=['system','user','user','system','assistant','system','user','system','user','user','assistant','system','user','user'].map((sender,i)=>m('m'+i,sender,String(i)));
  const state={engine:{data:{execution:{history:{m6:{blocks:[{}]}}}}}};
  const expected=[[0,1,2,3,4,5],[6,7],[8,9,10,11],[12,13]].map(group=>group.map(i=>rows[i]));
  for(let limit=1;limit<=5;limit++)assert.deepEqual(P.rounds(rows,state,limit),expected.slice(-limit));
  assert.deepEqual(P.rounds(rows,state),expected);
});
test('估算按中文、emoji字素、图片和语音的规定计数',()=>{
  assert.ok(Math.abs(P.estimate('你好abc')-2.1)<.0001);
  assert.equal(P.estimate('👨‍👩‍👧‍👦👍🏽🇨🇳'),6);
  assert.equal(P.estimate({type:'image_url',image_url:{url:'x'}}),765);
  assert.equal(P.estimate({type:'input_audio'}),500);
});
test('长短回复都在自然停顿处拆分，标点保留',()=>{
  assert.deepEqual(D.split('你好。\n今天好吗？'),['你好。','今天好吗？']);
  const text='一'.repeat(76)+'。\n'+'二'.repeat(76)+'。';assert.deepEqual(D.split(text),[text]);
  assert.equal(D.split('一。二。三。四。五。六。七。').length,5);
  assert.equal(D.split('一。二。三。四。五。六。七。',{maxSegments:8}).at(-1),'七。');
});
test('自然分段保留内部换行，150和151个Unicode码点没有整段切换',()=>{
  assert.deepEqual(D.split('第一行\n第二行。下一句！'),['第一行\n第二行。','下一句！']);
  const atLimit='😀'.repeat(148)+'。！';assert.equal([...atLimit].length,150);assert.deepEqual(D.split(atLimit),['😀'.repeat(148)+'。！']);
  const splitLimit='😀'.repeat(147)+'。好。';assert.equal([...splitLimit].length,150);assert.equal(D.split(splitLimit).length,2);
  const overLimit='😀'+splitLimit;assert.deepEqual(D.split(overLimit),[overLimit]);
});
test('A6 长短回复都遵守分段词与清理规则，关闭后保留原文',()=>{
  assert.deepEqual(D.split('你好。还好吗？！最后一句',{splitMode:'words',splitWords:'。\n？！'}),['你好','还好吗','最后一句']);
  assert.deepEqual(D.split('你好。再见。',{cleanupPattern:'[。]'}),['你好','再见']);
  const long='一'.repeat(151)+'。';assert.deepEqual(D.split(long,{cleanupPattern:'[。]'}),['一'.repeat(151)]);
  assert.deepEqual(D.split(long,{cleanupPattern:'.'}),[]);
  assert.deepEqual(D.split('一'.repeat(149)+'。',{cleanupPattern:'[。]'}),['一'.repeat(149)]);
  assert.deepEqual(D.split('你好。再见。',{enabled:false,cleanupPattern:'[。]'}),['你好。再见。']);
});
test('内容清理直接填写中文标点时逐个删除，按原文断句且丢弃清空的片段',()=>{
  const f=fixture();R.apply(f.state(),'segments',{cleanupPattern:'，。'});
  const saved=R.values(f.state(),'segments');
  assert.equal(saved.cleanupPattern,'，。');
  assert.deepEqual(D.split('你好，来了。还好吗？',saved),['你好来了','还好吗？']);
  assert.deepEqual(D.split('，。你好，来了。 。还好吗？',saved),['你好来了','还好吗？']);
  assert.deepEqual(D.split('你好，来了。还好吗？',{...saved,splitMode:'words',splitWords:'。'}),['你好来了','还好吗？']);
  assert.deepEqual(D.split('等一下；我来了！真的？',{cleanupPattern:'；！'}),['等一下我来了','真的？']);
  assert.deepEqual(D.split('「你好」，来了。',{cleanupPattern:'「」，。'}),['你好来了']);
});
test('内容清理兼容自定义正则，长句有软停顿、无匹配或关闭时保留原文',()=>{
  const f=fixture(),text='你好，来了。还好吗？';
  for(const cleanupPattern of ['[，。]','，|。']){
    R.apply(f.state(),'segments',{cleanupPattern});
    assert.deepEqual(D.split(text,R.values(f.state(),'segments')),['你好来了','还好吗？']);
  }
  assert.deepEqual(D.split(text,{cleanupPattern:'。$'}),['你好，来了','还好吗？']);
  assert.deepEqual(D.split('a? b. 好？',{cleanupPattern:'\\?'}),['a b. 好？']);
  assert.deepEqual(D.split('a? b. 好？',{cleanupPattern:'[?.]'}),['a b 好？']);
  assert.deepEqual(D.split(text,{cleanupPattern:'.'}),[]);
  assert.deepEqual(D.split(text,{cleanupPattern:''}),['你好，来了。','还好吗？']);
  assert.deepEqual(D.split(text,{enabled:false,cleanupPattern:'，。'}),[text]);
  assert.deepEqual(D.split(text,{noSplitAbove:5,cleanupPattern:'，。'}),['你好来了还好吗？']);
  assert.deepEqual(D.split(text,{sentencePattern:'unmatched',cleanupPattern:'，。'}),[text]);
  assert.deepEqual(D.split('，。',{cleanupPattern:'，。'}),[]);
  assert.throws(()=>R.apply(f.state(),'segments',{cleanupPattern:'['}),/正则表达式无效/);
});
test('长回复合并短句，段落、Emoji、分段词和英文词保留完整',()=>{
  const sentence='带上相机再出发。',paragraph=sentence.repeat(40);
  const chunks=D.split(paragraph+'\n\n到了给我发消息。');
  assert.deepEqual(chunks,[paragraph+'\n\n到了给我发消息。']);
  assert.equal(chunks.length,1);
  assert.equal(chunks[0].endsWith('到了给我发消息。'),true);
  const family='👨‍👩‍👧‍👦'.repeat(30);
  assert.deepEqual(D.split(family),[family]);
  const custom='甲'.repeat(180)+'<END>乙<END>丙';
  assert.deepEqual(D.split(custom,{splitMode:'words',splitWords:'<END>'}),['甲'.repeat(180),'乙','丙']);
  assert.deepEqual(D.split(custom,{noSplitAbove:custom.length,splitMode:'words',splitWords:'<END>'}),['甲'.repeat(180),'乙','丙']);
  assert.deepEqual(D.split('a[+]b[+]c',{splitMode:'words',splitWords:'[+]'}),['a','b','c']);
  assert.deepEqual(D.split('good morning everyone again',{noSplitAbove:9}),['good morning everyone again']);
});

test('分段间隔和等待上限按声明计算',()=>{
  assert.equal(D.delay('abc',{intervalMode:'random',minSeconds:1.5,maxSeconds:3.5},()=>0),1500);
  assert.equal(D.delay('abc',{intervalMode:'random',minSeconds:1.5,maxSeconds:3.5},()=>1),3500);
  assert.equal(D.delay('one two three',{intervalMode:'length',logBase:2},()=>0),2000);
  assert.equal(D.delay('one two three',{intervalMode:'length',logBase:2},()=>1),2500);
  assert.equal(D.delay('你好a！😀',{intervalMode:'length',logBase:2},()=>0),2000);
  assert.equal(D.readyAt({lastMessageAt:1000,lastTypingAt:4000},{idleSeconds:3,maxWaitSeconds:30}),7000);
  assert.equal(D.readyAt({lastMessageAt:1000,lastTypingAt:50000},{idleSeconds:3,maxWaitSeconds:30}),31000);
});
test('所有角色事件可见，现实账本和其他好友人设不可见',async()=>{
  const f=fixture({messages:[m('1','user','早上好'),m('2','assistant','早'),m('3','system','pat',{createdAt:8*3600000,meta:{kind:'pat',author:'me',target:'role'}}),m('4','user','红包',{type:'redpacket',createdAt:8*3600000+1000,meta:{amountCents:1234,note:'开心',transactionId:'t'}}),m('5','user','',{type:'voice',createdAt:8*3600000+2000,meta:{transcript:'语音正文'}}),m('6','system','secret recalled',{createdAt:8*3600000+3000,meta:{kind:'recalled',recalledText:'SECRET_RECALLED'}}),m('7','user','回复',{createdAt:8*3600000+4000,meta:{quote:{sender:'assistant',content:'引'.repeat(90)}}}),m('8','user','IMAGE_DATA',{type:'image',createdAt:8*3600000+5000}),m('8a','assistant','后来'),m('8b','user','现在呢'),m('9','user','SECRET_OTHER_MESSAGE',{roleId:'other',createdAt:8*3600000+6000})]});
  f.state().roles[0].rolePersonaId='bound';
  f.state().rolePersonas=[{id:'bound',prompt:'只知道甲',userIdentity:'本会话人设'},{id:'other-bound',prompt:'SECRET_OTHER_ROLE',userIdentity:'SECRET_OTHER_PERSONA'}];
  f.state().wallet.transactions.push({id:'t',status:'refunded'});
  await P.run(f.opts);const text=JSON.stringify(f.requests[0].messages);
  for(const value of ['[系统记录] 用户拍了拍角色','12.34元','已退还','（语音）','用户撤回了一条消息','当前时间：2026-11-15 星期日 17:00','用户发了一张图片，你看不到内容','只知道甲'])assert.ok(text.includes(value),value);
  assert.doesNotMatch(text,/本会话人设/);
  assert.ok(!text.includes('[消息编号：'));assert.ok(!text.includes('交易标识：t'));
  for(const value of ['SECRET_OTHER_ROLE','SECRET_OTHER_PERSONA','SECRET_OTHER_MEMORY','SECRET_OTHER_MESSAGE','SECRET_LEDGER','SECRET_RECALLED','IMAGE_DATA','引'.repeat(61)])assert.ok(!text.includes(value),value);
});
test('停用时间间隔提示后，旧开启设置不会向角色追加间隔提示词',async()=>{
  const f=fixture({messages:[m('1','user','上次消息'),m('2','assistant','上次回复'),m('3','user','今天回来',{createdAt:48*3600000})]});
  f.state().settings.modules.timeGaps={enabled:true,thresholdHours:0};await P.run(f.opts);
  const text=JSON.stringify(f.requests[0].messages);assert.ok(text.includes('今天回来'));assert.ok(text.includes('当前时间：'));assert.ok(!text.includes('距上一条消息过了'));assert.equal(R.list().some(m=>m.id==='timeGaps'),false);assert.throws(()=>R.apply(f.state(),'timeGaps',{enabled:true}),/功能不存在/);
});

test('长对话整轮压缩，摘要写独立空间且聊天记录不变',async()=>{
  const messages=[];for(let i=1;i<=24;i++)messages.push(m(String(i*2-1),'user','甲'.repeat(200)),m(String(i*2),'assistant','乙'.repeat(200)));
  messages.push(m('49','user','当前问题'));
  const f=fixture({capacity:5600,messages});const before=structuredClone(f.state().messages);
  await P.run(f.opts);assert.equal(f.requests[0].purpose,'compress');assert.equal(f.requests[1].purpose,'chat');
  assert.equal(f.state().engine.summaries.r.text,'保留的旧事');assert.deepEqual(f.state().messages,before);
  assert.ok(JSON.stringify(f.requests[1].messages).includes('当前问题'));
  assert.ok(f.requests[1].messages.length<messages.length);
});
test('保留比例分母是当前请求长度，保留最近整轮并缓存摘要边界',async()=>{
  const f=fixture({capacity:1500,messages:[m('1','user','旧'.repeat(1000)),m('2','assistant','旧'.repeat(1000)),...protectedRecent().slice(0,-2),m('near-u','user','近'.repeat(20)),m('near-a','assistant','近答'.repeat(20)),m('current','user','当前问题')]});
  await P.run(f.opts);const summary=f.state().engine.summaries.r;
  assert.ok(summary);assert.equal(summary.coveredMessageId,'2');
  const second=JSON.stringify(f.requests.at(-1).messages);assert.ok(second.includes('近'.repeat(20)));assert.ok(second.includes('当前问题'));
});

test('summary compression retains before_char and after_char worldbooks in the final model request',async()=>{
  const messages=[];for(let i=1;i<=24;i++)messages.push(m(String(i*2-1),'user','甲'.repeat(200)),m(String(i*2),'assistant','乙'.repeat(200)));
  messages.push(m('49','user','当前问题'));
  const f=fixture({capacity:6200,messages}),S=require('../lib/state.cjs'),world=S.initial();
  S.apply(world,'worldbook.save',{name:'压缩后保留的世界书',scope:'global'});
  const bookId=world.worldbooks[0].id;
  S.apply(world,'worldbook.entry.save',{bookId,title:'角色前背景',content:'BEFORE_CHAR_CITY_海滨旧城',constant:true,position:'before_char'});
  S.apply(world,'worldbook.entry.save',{bookId,title:'角色后背景',content:'AFTER_CHAR_LAW_夜间禁航',constant:true,position:'after_char'});
  f.state().worldbooks=world.worldbooks;f.state().settings.worldbook=world.settings.worldbook;
  const before=structuredClone(f.state().messages);
  await P.run(f.opts);
  assert.equal(f.requests[0].purpose,'compress');
  assert.equal(f.requests[1].purpose,'chat');
  const system=f.requests[1].messages[0];assert.equal(system.role,'system');
  assert.match(system.content,/BEFORE_CHAR_CITY_海滨旧城/);
  assert.match(system.content,/AFTER_CHAR_LAW_夜间禁航/);
  assert.match(system.content,/保留的旧事/);
  assert.ok(system.content.indexOf('BEFORE_CHAR_CITY_海滨旧城')<system.content.indexOf('# 角色设定'));
  assert.ok(system.content.indexOf('AFTER_CHAR_LAW_夜间禁航')>system.content.indexOf('# 角色设定'));
  assert.deepEqual(f.state().messages,before);
});
test('摘要失败后原话仍超容量就不发送',async()=>{
  const f=fixture({capacity:1100,messages:[m('1','user','旧'.repeat(500)),m('2','assistant','旧答'.repeat(500)),...protectedRecent(),m('3','user','最新'.repeat(200))]});
  const call=f.api.call;f.api.call=async(s,r)=>{if(r.purpose==='compress')throw new Error('isolated compression failure');return call(s,r);};
  const before=structuredClone(f.state().messages);
  await assert.rejects(P.run(f.opts),{code:'CONTEXT_LIMIT'});
  assert.equal(f.state().engine.summaries.r,undefined);assert.equal(f.requests.length,0);
  assert.deepEqual(f.state().messages,before);
  assert.equal(f.state().engine.data.compression.lastError.message,'isolated compression failure');
});
test('按轮裁剪模式先截断，连发用户消息作为同一未回答轮保留',async()=>{
  const f=fixture({messages:[m('1','user','较旧'),m('2','assistant','旧答'),m('3','user','第一条'),m('4','user','第二条'),m('5','user','第三条')]});
  R.apply(f.state(),'compression',{maxTurns:1,strategy:'truncate'});await P.run(f.opts);
  const text=JSON.stringify(f.requests[0].messages);assert.ok(!text.includes('较旧'));for(const x of ['第一条','第二条','第三条'])assert.ok(text.includes(x));
});
test('真实输入用量校正下一次长度估算',async()=>{
  const f=fixture({messages:[m('1','user','你好')]});await P.run(f.opts);
  const saved=f.state().engine.data.compression.estimates.r;assert.equal(saved.promptTokens,20);assert.ok(saved.ratio>0);assert.equal(saved.modelId,'chat');
});
test('图片转述缓存同一消息后只调用一次',async()=>{
  const f=fixture({messages:[m('1','user','FAKE_IMAGE',{type:'image'})]});
  f.state().settings.ai.models.push({id:'vision',sourceId:'source',kind:'chat',capabilities:['text','image']});
  f.state().settings.ai.assign.caption='vision';const call=f.api.call;
  f.api.call=async(s,r)=>{if(r.purpose==='caption'){f.requests.push({purpose:'caption'});return {message:{content:'一只白猫'}};}return call(s,r);};
  await P.run(f.opts);await P.run(f.opts);
  assert.equal(f.requests.filter(r=>r.purpose==='caption').length,1);assert.equal(f.state().messages[0].meta.caption,'一只白猫');assert.ok(JSON.stringify(f.requests.at(-1).messages).includes('一只白猫'));
});
test('识图主模型切到纯文本备用时转述并缓存，备用请求不含图片',async()=>{
  const f=fixture({capabilities:['text','image'],messages:[m('1','user','ISOLATED_IMAGE',{type:'image'})]});
  f.state().settings.ai.assign.caption='chat';
  let captionCalls=0,prepared;
  f.api.call=async(s,r)=>{
    if(r.purpose==='caption'){captionCalls++;return {message:{content:'备用模型看到的白猫'}};}
    prepared=await r.prepareMessages({id:'fallback',capabilities:['text']},r.messages);
    return {message:{content:'白猫很可爱'},model:{id:'fallback',capabilities:['text'],maxContextTokens:100000},modelId:'fallback'};
  };
  await P.run(f.opts);assert.equal(captionCalls,1);assert.ok(JSON.stringify(prepared).includes('备用模型看到的白猫'));assert.ok(!JSON.stringify(prepared).includes('image_url'));assert.ok(!JSON.stringify(prepared).includes('ISOLATED_IMAGE'));assert.equal(f.state().messages[0].meta.caption,'备用模型看到的白猫');
});
test('未选图片转述时，纯文本主模型明确提示无法读取，识图主模型仍收到原图',async()=>{
  const image='data:image/png;base64,AAAA';
  for(const capabilities of [['text'],['text','image']]){
    const f=fixture({capabilities,messages:[m('1','user',image,{type:'image'})]});
    f.state().settings.ai.models.push({id:'unused-vision',sourceId:'source',kind:'chat',capabilities:['text','image']});
    if(!capabilities.includes('image')){await assert.rejects(P.run(f.opts),{code:'PROVIDER_PROTOCOL_UNSUPPORTED'});assert.equal(f.requests.length,0);continue;}
    await P.run(f.opts);
    assert.equal(f.requests.length,1);
    assert.equal(f.requests[0].purpose,'chat');
    const request=JSON.stringify(f.requests[0].messages);
    assert.equal(request.includes(image),capabilities.includes('image'));
    assert.equal(request.includes('你看不到内容'),!capabilities.includes('image'));
  }
});
test('再次发送相同图片时复用描述并缓存到新消息，角色仍看得到内容',async()=>{
  const f=fixture({messages:[m('1','user','SAME_IMAGE',{type:'image',meta:{caption:'同一只白猫'}}),m('2','user','SAME_IMAGE',{type:'image'})]});
  await P.run(f.opts);assert.equal(f.state().messages[1].meta.caption,'同一只白猫');const body=JSON.stringify(f.requests[0].messages);assert.equal(body.split('同一只白猫').length-1,2);assert.ok(!body.includes('你看不到内容'));assert.equal(f.requests.filter(r=>r.purpose==='caption').length,0);
});
test('工具结果只回模型，失败原因可见，达到步数后只保留回执并移除工具',async()=>{
  const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','做件事')]});R.apply(f.state(),'actions',{maxSteps:1});let calls=0,executed=0;
  f.api.call=async(s,r)=>{f.requests.push(structuredClone({messages:r.messages,tools:r.tools,toolChoice:r.toolChoice}));calls++;return {message:calls===1?{role:'assistant',content:null,tool_calls:[{id:'tool1',type:'function',function:{name:'test_action',arguments:'{}'}}]}:{content:'已说明'},model:f.config,modelId:'chat'};};
  const result=await P.run({...f.opts,tools:[{type:'function',function:{name:'test_action',parameters:{type:'object'}}}],executeTool:async()=>{executed++;throw new Error('余额不足');}});
  assert.equal(result,'已说明');assert.equal(executed,1);assert.equal(f.requests[0].tools.length,1);assert.deepEqual(f.requests[1].tools,[]);assert.equal(f.requests[1].toolChoice,'none');assert.ok(f.requests[1].messages.some(m=>m.role==='tool'&&m.content.includes('余额不足')));assert.equal(f.state().messages.length,1);
});
test('每阶段钩子顺序固定，打断后不保存摘要或执行动作',async()=>{
  const events=[],names=['beforeReceive','afterReceive','beforePreprocess','afterPreprocess','beforeAssemble','afterAssemble','beforeCompress','afterCompress','beforeModel','afterModel','beforeDeliver'];
  const module={id:'test-only',name:'隔离测试',description:'',settings:[],hooks:Object.fromEntries(names.map(name=>[name,()=>events.push(name)])),tools:[],jobs:[],data:'test-only',page:null};R.modules.push(module);
  try{const f=fixture();await P.run(f.opts);assert.deepEqual(events,names);
    const controller=new AbortController();controller.abort();await assert.rejects(P.run({...f.opts,signal:controller.signal}),{name:'AbortError'});
  }finally{R.modules.pop();}
});
test('压缩与压缩失败回退保留组装钩子注入的消息和最近原话修改',async()=>{
  const module={id:'compression-hooks-test',name:'隔离钩子',description:'',settings:[],hooks:{afterAssemble(ctx){ctx.messages.push({role:'system',content:'AFTER_ASSEMBLE_INJECTION'});const current=ctx.messages.find(m=>typeof m.content==='string'&&m.content.includes('当前问题'));current.content+='|HOOK_EDIT';},beforeCompress(ctx){ctx.messages.push({role:'system',content:'BEFORE_COMPRESS_INJECTION'});}},tools:[],jobs:[],data:'compression-hooks-test',page:null};R.modules.push(module);
  try{for(const failCompression of [false,true]){
    const f=fixture({capacity:2700,messages:[m('1','user','旧'.repeat(1000)),m('2','assistant','旧答'.repeat(1000)),...protectedRecent(),m('3','user','当前问题')]}),call=f.api.call;
    if(failCompression)f.api.call=async(s,r)=>{if(r.purpose==='compress')throw new Error('isolated failure');return call(s,r);};
    await P.run(f.opts);const sent=f.requests.at(-1).messages,body=JSON.stringify(sent);for(const text of ['AFTER_ASSEMBLE_INJECTION','BEFORE_COMPRESS_INJECTION','当前问题','|HOOK_EDIT'])assert.ok(body.includes(text),text);assert.equal(sent.filter(message=>message.role==='system').length,1);
    if(failCompression){assert.match(body,/旧答/);assert.equal(f.state().engine.data.compression.lastError.message,'isolated failure');}
    else assert.match(body,/保留的旧事/);
  }}finally{R.modules.pop();}
});
test('声明新增模块可直接列出、保存，错误类型与范围被拒绝',()=>{
  const f=fixture(),example={id:'example',name:'示例',description:'',settings:[{key:'size',label:'大小',type:'number',default:2,min:1,max:5}],hooks:{},tools:[],jobs:[],data:'example',page:null};R.modules.push(example);
  try{assert.ok(R.list().some(m=>m.id==='example'));R.apply(f.state(),'example',{size:4});assert.equal(R.values(f.state(),'example').size,4);assert.throws(()=>R.apply(f.state(),'example',{size:6}));assert.throws(()=>R.apply(f.state(),'example',{size:'2'}));assert.throws(()=>R.apply(f.state(),'segments',{sentencePattern:'['}));assert.throws(()=>R.apply(f.state(),'waiting',{idleSeconds:40,maxWaitSeconds:30}));}
  finally{R.modules.pop();}
});


test('统一正文过滤独立推理、完整和截断标签，同时保留metadata',()=>{
  const {visibleText}=require('../lib/engine/response.cjs');
  const message={content:'<think>内部计划</think>你好<thinking>未完成推理',reasoning_content:'秘密',tool_calls:[{extra_content:{google:{thought_signature:'signature'}}}]};
  const before=structuredClone(message);
  assert.equal(visibleText(message),'你好');assert.deepEqual(message,before);
  assert.equal(visibleText('<think>a<think>b</think>c</think>hello'),'hello');
  assert.equal(visibleText('正文<THINKING>a<think>b</think>c</THINKING>结尾'),'正文结尾');
  assert.equal(visibleText('正文<think>a<thinking>b</thinking>未闭合'),'正文');
  assert.equal(visibleText({content:[{type:'text',text:'正文'},{type:'reasoning',text:'秘密'}]}),'正文');
  for(const tag of ['<','<t','<thi'])assert.equal(visibleText('你好'+tag),'你好'+tag);
  for(const tag of ['<think','<thinking','<think data-test='])assert.equal(visibleText('你好'+tag),'你好');
  assert.equal(visibleText('你好<thi',undefined,{truncated:true}),'你好');
});

test('明确思考标签被剔除，正文里的 thought 一词照常保留',()=>{
  const {visibleText}=require('../lib/engine/response.cjs');
  assert.equal(visibleText('<thought>内部计划</thought>好呀'),'好呀');
  assert.equal(visibleText('好呀<thoughts>未闭合'),'好呀');
  assert.equal(visibleText('好呀<thou'),'好呀<thou');
  assert.equal(visibleText('好呀<thou',undefined,{truncated:true}),'好呀');
  assert.equal(visibleText('```thinking\n内部草稿\n```\n好呀'),'好呀');
  for(const text of ['thought you were busy','I thought so','thoughtful 的礼物','我在想thought这个词'])assert.equal(visibleText(text),text,text);
});

test('内部令牌不出现在可见正文，普通自然话术零误杀',()=>{
  const {visibleText,leakedReasoning}=require('../lib/engine/response.cjs');
  assert.equal(leakedReasoning('主卧这会儿只留了盏阅读灯，刚拍出来背光黑了一半。'),false);
  assert.equal(visibleText('好的，编号是 [媒体编号：11111111-2222-4333-8444-555555555555] 哦'),'好的，编号是  哦');
  assert.equal(visibleText('动态见 [动态编号：abc]、[动态 #1] 和【照片编号：p-1】'),'动态见 、 和');
});

test('历史里的纯思考标签消息不回传给模型',async()=>{
  const f=fixture({messages:[m('1','user','拍张自拍'),m('2','assistant','<thought>The user wants a selfie. The tool returned ok:false.</thought>'),m('3','user','怎么了')]});
  await P.run(f.opts);
  const sent=f.requests.at(-1).messages.map(x=>typeof x.content==='string'?x.content:JSON.stringify(x.content)).join('\n');
  assert.doesNotMatch(sent,/The user wants a selfie/);assert.match(sent,/拍张自拍/);assert.match(sent,/怎么了/);
});

test('模型仅返回空思考标签时按空回复重试且不附防漏提醒',async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const models=require('../lib/engine/models.cjs'),providers=require('../lib/providers.cjs');
  let calls=0;
  t.mock.method(providers,'request',async()=>({choices:[{message:{role:'assistant',content:++calls===1?'<think>I should apologize.</think>':'抱歉，刚才没拍好'}}]}));
  const state={settings:{preset:{},providers:{}},roles:[]};models.migrate(state);
  // A known capacity skips the public model catalog, so this test cannot cache it for the others.
  models.save(state,{sources:[...models.sanitize(state.settings.ai).sources,{id:'custom',name:'隔离测试',baseUrl:'https://example.invalid/v1',key:'k',builtin:false}],models:[{id:'g',sourceId:'custom',model:'gemini-3-flash',kind:'chat',capabilities:['text'],maxContextTokens:8000,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{},voice:'alloy'}],assign:{chat:'g',chatFallbacks:[],compress:'',caption:'',stt:'',tts:'',image:'',embedding:''}});
  const result=await models.call(state,{purpose:'chat',messages:[{role:'user',content:'hi'}],modelId:'g'});
  assert.equal(result.message.content,'抱歉，刚才没拍好');assert.equal(calls,2);
});

test('模型回显的消息编号不进入回复，原消息 ID 和用户原话保留',async()=>{
  const S=require('../lib/state.cjs');
  const id='90d98e57-a309-444a-895d-db9c2cfc97ff',tag=`[消息编号：${id}] `;
  const assistant=m(id,'assistant',tag+'之前回复');
  const user=m('7','user',tag+'用户原话',{meta:{quote:{messageId:id,sender:'assistant',type:'text',content:assistant.content}}});
  const f=fixture({messages:[assistant,user]});
  f.api.call=async(s,request)=>{f.requests.push(request);return {message:{content:`${tag}真的？\n【消息编号: ${id}】 我也想你。`},model:f.config,modelId:'chat'};};
  assert.equal(await P.run(f.opts),'真的？\n我也想你。');
  assert.equal(f.requests[0].messages.find(item=>item.role==='assistant').content,'之前回复');
  assert.ok(withoutTurnContext(f.requests[0].messages.find(item=>item.role==='user').content).endsWith(user.content));
  const state=S.initial();state.messages=[assistant,user];
  const stored=S.publicState(state).messages;
  assert.equal(stored[0].id,id);assert.equal(stored[0].content,'之前回复');
  assert.equal(stored[1].content,user.content);assert.equal(stored[1].meta.quote.content,'之前回复');
  assert.equal(state.messages[0].content,tag+'之前回复');
  assert.equal(S.backupState(state).messages[0].content,tag+'之前回复');
});

const toolDefinition={type:'function',function:{name:'test_action',parameters:{type:'object'}}};
test('普通回复清理本会话旧标签、改写和裸编号，保留用户的订单号和外部 UUID',async()=>{
  const first='90d98e57-a309-444a-895d-db9c2cfc97ff',second='6ad6e6a1-a4fc-4876-aa3c-fe51794b15c9';
  const order='f2222cce-affe-484b-8be4-8e31977ac0e0';
  const userText='订单 SF123456789，外部单号 '+order;
  const f=fixture({messages:[m(first,'assistant','在呢。'),m(second,'user',userText)]});
  const modelText=[
    '[消息编号：'+first+'] 怎么突然这么黏人？',
    '［消息编号: '+second+'］ 遇到什么事了？',
    '消息编号：'+first+' 我在听。',
    '【 消息 ID: '+second.toUpperCase()+' 】 你慢慢说。',
    '嗯，'+first+'我记下了。',
    userText
  ];
  f.api.call=async(s,request)=>{
    assert.equal(request.messages.find(m=>m.role==='assistant').content,'在呢。');
    assert.equal(withoutTurnContext(request.messages.find(m=>m.role==='user').content),userText);
    for(const id of [first,second])assert.ok(!JSON.stringify(request.messages).includes(id));
    return {message:{content:modelText.join('\n')},model:f.config,modelId:'chat'};
  };
  assert.deepEqual((await P.run(f.opts)).split('\n'),['怎么突然这么黏人？','遇到什么事了？','我在听。','你慢慢说。','嗯，我记下了。',userText]);
});
function toolCall(id){return {id,type:'function',function:{name:'test_action',arguments:'{}'},extra_content:{google:{thought_signature:'preserved'}}};}
test('每次请求按备用容量整轮裁剪，工具调用结果和最新连发原文保留',async()=>{
  const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','旧'.repeat(500)),m('2','assistant','旧答'.repeat(500)),m('3','user','最新甲'),m('4','user','最新乙')]});
  R.apply(f.state(),'compression',{strategy:'truncate'});
  let count=0,prepared;
  f.api.call=async(s,r)=>{
    const config=count?{...f.config,id:'small',maxContextTokens:650}:f.config;
    prepared=await r.prepareMessages(config,r.messages);
    return {message:count++?{content:'<think>秘密</think>完成'}:{content:'',tool_calls:[toolCall('receipt')]},model:config,modelId:config.id};
  };
  let context;const result=await P.run({...f.opts,tools:[toolDefinition],executeTool:async(name,args,ctx)=>{context={id:ctx.callId,step:ctx.step};return '成功';}});
  assert.equal(result,'完成');assert.deepEqual(context,{id:'receipt',step:0});
  const body=JSON.stringify(prepared);assert.ok(!body.includes('旧答'));assert.ok(body.includes('最新甲'));assert.ok(body.includes('最新乙'));
  assert.equal(prepared.filter(m=>m.role==='tool').length,1);assert.equal(prepared.find(m=>m.tool_calls).tool_calls[0].extra_content.google.thought_signature,'preserved');
});

test('工具总数和超大结果有明确错误，超限调用不执行',async()=>{
  for(const oversized of [false,true]){
    const f=fixture({capabilities:['text','tool_use']});let executed=0;
    f.api.call=async()=>({message:{content:'',tool_calls:oversized?[toolCall('1')]:Array.from({length:9},(_,i)=>toolCall(String(i)))},model:f.config,modelId:'chat'});
    await assert.rejects(P.run({...f.opts,tools:[toolDefinition],executeTool:async()=>{executed++;return '一'.repeat(32769);}}),{code:oversized?'TOOL_RESULT_LIMIT':'TOOL_LIMIT'});
    assert.equal(executed,oversized?1:0);
  }
});

test('达到单次回复的八次工具调用上限后，只请求模型完成回复',async()=>{
  const f=fixture({capabilities:['text','tool_use']});
  let requests=0,executed=0;
  f.api.call=async(s,req)=>{
    const first=++requests===1;
    assert.equal(req.tools.length,first?1:0);assert.equal(req.toolChoice,first?undefined:'none');
    const message=first?{content:'',tool_calls:Array.from({length:8},(_,i)=>toolCall(String(i)))}:{content:'完成'};
    return {message,model:f.config,modelId:'chat'};
  };
  assert.equal(await P.run({...f.opts,tools:[toolDefinition],executeTool:async()=>{executed++;return '成功';}}),'完成');
  assert.equal(executed,8);
});

test('仅在记忆写入成功后接受明确的空回复，查询、失败和服务中断不能冒充完成',async()=>{
  for(const [name,outcome,code,silent] of [
    ['memorize_memory',{saved:true},null,true],
    ['memorize_memory',{saved:true},'empty_response',true],
    ['forget_memory',{forgotten:true},'empty_response',true],
    ['memorize_memory',{saved:false,duplicate:true,memoryId:'known'},'empty_response',true],
    ['memorize_memory',{saved:false,duplicate:true,archived:true},'empty_response',false],
    ['memorize_memory',{saved:false},'empty_response',false],
    ['memorize_memory',{saved:true},'api_error',false],
    ['recall_memory',{memories:[]},'empty_response',false]
  ]){
    const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','你看一下，不用回复。')]});
    let count=0;
    f.api.call=async()=>{
      if(++count===1)return {model:f.config,modelId:'chat',message:{content:null,tool_calls:[{id:'memory',type:'function',function:{name,arguments:'{}'}}]}};
      if(code)throw Object.assign(Error('测试用上游响应'),{code:'PROVIDER_ERROR',rawBody:JSON.stringify({error:{code}})});
      return {model:f.config,modelId:'chat',message:{content:''}};
    };
    const turn=P.run({...f.opts,allowToolOnly:true,tools:[{type:'function',function:{name}}],executeTool:()=>outcome});
    if(silent)assert.equal(await turn,'');
    else await assert.rejects(turn,{code:'PROVIDER_ERROR'});
    assert.equal(count,2);
  }
});
test('同批拍照待发送时，可继续使用刚查到的消息，单独等待照片仍按原有流程',async()=>{
  const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','拍张风景，再引用之前那句。')]});
  const action=(name,args)=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const first=[action('send_photo',{mode:'scene',description:'雨后的湖面'}),action('select_message_targets',{action:'reply_quote'})];
  const second=[action('reply_quote',{messageId:'1',text:'那天也下雨了。'})];
  const tools=[...first,...second].map(c=>({type:'function',function:{name:c.function.name}}));
  const executed=[];
  f.api.call=async(s,r)=>{
    f.requests.push(r.tools.map(t=>t.function.name));
    return {model:f.config,modelId:'chat',message:{content:null,tool_calls:f.requests.length===1?first:second}};
  };
  await P.run({...f.opts,tools,executeTool:name=>{
    executed.push(name);
    return name==='send_photo'?{pending:true}:name==='select_message_targets'?{messages:[{messageId:'1'}]}:{messageId:'2'};
  }});
  assert.deepEqual(executed,['send_photo','select_message_targets','reply_quote']);assert.equal(f.requests.length,2);
  assert.ok(f.requests[1].includes('reply_quote'));
});
test('仅允许已执行动作的自主活动无正文结束，空推理不能冒充聊天回复',async()=>{
  const f=fixture({capabilities:['text','tool_use']});let count=0;
  f.api.call=async()=>({message:count++?{content:'<think>结束</think>'}:{content:'',tool_calls:[toolCall('1')]},model:f.config,modelId:'chat'});
  assert.equal(await P.run({...f.opts,allowToolOnly:true,tools:[toolDefinition],executeTool:async()=>({ok:true})}),'');
  f.api.call=async()=>({message:{content:'<think>只有推理</think>'},model:f.config,modelId:'chat'});
  await assert.rejects(P.run({...f.opts,allowToolOnly:true}),{code:'PROVIDER_EMPTY'});
});


test('整理模型自身容量不足时记录失败，不截断历史或发送超限请求',async()=>{
  const f=fixture({capacity:650,messages:[m('1','user','旧'.repeat(1500)),m('2','assistant','旧答'.repeat(1500)),...protectedRecent(),m('3','user','当前问题')]});
  f.api.resolve=()=>f.config;
  await assert.rejects(P.run(f.opts),{code:'CONTEXT_LIMIT'});
  assert.equal(f.requests.some(r=>r.purpose==='compress'),false);
  assert.equal(f.state().engine.summaries.r,undefined);
  assert.match(f.state().engine.data.compression.lastError.message,/对话容量/);
  assert.equal(f.requests.length,0);assert.equal(f.state().messages.at(-1).content,'当前问题');
});

test('自动识别容量在首轮压缩、整理预算和实际聊天请求中一致生效',async t=>{
  // Too little room for even one summary round must block a gapped chat.
  const Models=require('../lib/engine/models.cjs'),Providers=require('../lib/providers.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');
  Catalog.resetCache();t.after(()=>Catalog.resetCache());
  t.mock.method(Catalog,'publicDirectory',async url=>{
    assert.equal(url,'https://models.dev/api.json');
    return {ok:true,json:async()=>({isolated:{models:{chat:{id:'auto-pipeline-chat',limit:{context:1500}},summary:{id:'auto-pipeline-summary',limit:{context:300}}}}})};
  });
  await Catalog.warmPublicCatalog();
  const requests=[];
  t.mock.method(Providers,'request',async(config,path,{body})=>{
    requests.push({config,body});return {choices:[{message:{role:'assistant',content:'已回复'}}]};
  });
  const f=fixture({messages:[m('1','user','旧'.repeat(1500)),m('2','assistant','旧答'.repeat(1500)),...protectedRecent(),m('3','user','当前问题')]}),state=f.state();
  state.settings.ai.models=['chat','summary'].map(id=>({id,sourceId:'source',kind:'chat',model:'auto-pipeline-'+id,capabilities:['text'],maxContextTokens:0,extraBody:{}}));
  state.settings.ai.assign.compress='summary';state.settings.ai.assign.chatFallbacks=[];
  const savedModels=structuredClone(state.settings.ai.models);
  await assert.rejects(P.run({...f.opts,modelApi:Models}),{code:'CONTEXT_LIMIT'});
  assert.equal(requests.length,0);
  assert.match(state.engine.data.compression.lastError.message,/对话容量/);assert.equal(state.engine.summaries.r,undefined);
  assert.deepEqual(state.settings.ai.models,savedModels);
  state.settings.ai.models[1].maxContextTokens=16000;
  assert.equal(await P.run({...f.opts,modelApi:Models}),'已回复');
  assert.deepEqual(requests.map(r=>r.config.maxContextTokens),[16000,1500]);
  const chat=requests[1];assert.equal(chat.config.capacity.source,'metadata');
  assert.ok(P.estimate(chat.body.messages)<=1500*R.values(state,'compression').triggerRatio);
  assert.match(JSON.stringify(requests[0].body.messages),/旧答/);
  assert.match(JSON.stringify(chat.body.messages),/当前问题/);assert.doesNotMatch(JSON.stringify(chat.body.messages),/旧答/);
  assert.equal(state.engine.summaries.r.coveredMessageId,'2');
});

test('工具结果超过真实容量时保留完整动作且不发第二次请求',async()=>{
  const f=fixture({capacity:1200,capabilities:['text','tool_use'],messages:[m('1','user','做件事')]});let requests=0;
  let prepared,executed=0;
  f.api.call=async(s,r)=>{
    prepared=r.messages;await r.prepareMessages(f.config,prepared);
    return {message:requests++?{content:'完成'}:{content:'',tool_calls:[toolCall('1')]},model:f.config,modelId:'chat'};
  };
  await assert.rejects(P.run({...f.opts,tools:[toolDefinition],executeTool:async()=>{executed++;return '结果'.repeat(1000);}}),{code:'CONTEXT_LIMIT'});
  assert.equal(requests,1);assert.equal(executed,1);
  assert.equal(prepared.find(m=>m.tool_calls).tool_calls[0].id,'1');
  assert.equal(prepared.find(m=>m.role==='tool').tool_call_id,'1');
  assert.equal(prepared.find(m=>m.role==='tool').content,'结果'.repeat(1000));
});

test('最新轮估算放得下时不吞掉上游实际返回的容量错误',async()=>{
  const f=fixture({capacity:8000,messages:[m('1','user','当前原话'.repeat(1000))]});
  const expected=Object.assign(new Error('上游模型拒绝超出容量的请求'),{code:'PROVIDER_ERROR',upstreamStatus:400});
  let requests=0;
  f.api.call=async(s,r)=>{
    const sent=await r.prepareMessages(f.config,r.messages);requests++;
    assert.ok(sent.some(m=>withoutTurnContext(m.content)==='当前原话'.repeat(1000)));
    throw expected;
  };
  await assert.rejects(P.run(f.opts),error=>error===expected);assert.equal(requests,1);
});


test('跨轮媒体清单移入本轮背景且只列自己图片标识与描述，模型看到已修改的当前资料',async()=>{
 const f=fixture({messages:[m('1','user','看看刚才那张照片')]}),state=f.state(),role=state.roles[0];Object.assign(role,{name:'当前名字',bio:'修改后的签名',patText:'肩膀',avatar:'data:image/png;base64,PRIVATE_AVATAR',cover:'data:image/png;base64,PRIVATE_COVER'});
 state.engine.data.actions.roleMedia=[{id:'OWN_MEDIA',roleId:'r',prompt:'海边日落',image:'data:image/png;base64,PRIVATE_IMAGE'},{id:'OTHER_MEDIA',roleId:'other',prompt:'OTHER_DESCRIPTION',image:'data:image/png;base64,OTHER_IMAGE'}];
 await P.run(f.opts);const content=JSON.stringify(f.requests[0].messages);
 for(const text of ['当前名字','修改后的签名','肩膀','头像：已设置','封面：已设置','OWN_MEDIA','海边日落'])assert.ok(content.includes(text),text);
 for(const text of ['PRIVATE_AVATAR','PRIVATE_COVER','PRIVATE_IMAGE','OTHER_MEDIA','OTHER_DESCRIPTION','OTHER_IMAGE'])assert.ok(!content.includes(text),text);
 assert.doesNotMatch(f.requests[0].messages[0].content,/OWN_MEDIA|海边日落/);
});


test('整理方式默认总结且只接受总结或整轮裁剪',()=>{
  const f=fixture();
  assert.equal(R.values(f.state(),'compression').strategy,'summary');
  assert.equal(R.validate('compression',{}).strategy,'summary');
  assert.equal(R.apply(f.state(),'compression',{strategy:'truncate'}).strategy,'truncate');
  assert.throws(()=>R.apply(f.state(),'compression',{strategy:'other'}),/选项无效/);
});

test('按轮次裁剪超限只移除早期整轮，不请求总结且保留聊天与摘要记录',async()=>{
  const messages=[];
  for(let i=1;i<=4;i++)messages.push(m(String(i*2-1),'user',i+'旧问'.repeat(250)),m(String(i*2),'assistant',i+'旧答'.repeat(250)));
  messages.push(m('9','user','最新甲'),m('10','user','最新乙'));
  const f=fixture({capacity:900,messages});R.apply(f.state(),'compression',{strategy:'truncate',dropTurns:2,keepRecentRatio:0});
  f.state().engine.summaries.r={text:'原摘要保留',coveredUntil:2000,coveredMessageId:'2',updatedAt:3};
  const beforeMessages=structuredClone(f.state().messages),beforeSummary=structuredClone(f.state().engine.summaries);
  f.api.resolve=(state,purpose)=>{assert.notEqual(purpose,'compress');return f.config;};
  await P.run(f.opts);
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  const sent=f.requests[0].messages,body=JSON.stringify(sent);
  assert.ok(P.estimate(sent)<=900*R.values(f.state(),'compression').triggerRatio);
  assert.ok(body.includes('最新甲'));assert.ok(body.includes('最新乙'));assert.ok(!body.includes('原摘要保留'));
  const has=id=>sent.some(message=>message.content===messages[Number(id)-1].content);
  let dropped=0;
  for(let i=1;i<=4;i++){assert.equal(has(String(i*2-1)),has(String(i*2)));if(!has(String(i*2)))dropped++;}
  assert.ok(dropped>0);assert.equal(dropped%2,0);
  assert.ok(body.includes('角色设定：只知道甲'));assert.ok(body.includes('当前时间：'));
  assert.deepEqual(f.state().messages,beforeMessages);assert.deepEqual(f.state().engine.summaries,beforeSummary);
});

test('切到裁剪从原文取历史，切回总结恢复原摘要与覆盖边界',async()=>{
  const f=fixture({messages:[m('1','user','已总结的旧问'),m('2','assistant','已总结的旧答'),m('3','user','当前问题')]});
  f.state().engine.summaries.r={text:'持久旧摘要',coveredUntil:2000,coveredMessageId:'2',updatedAt:3};
  const messages=structuredClone(f.state().messages),summary=structuredClone(f.state().engine.summaries);
  R.apply(f.state(),'compression',{strategy:'truncate'});await P.run(f.opts);
  const truncated=JSON.stringify(f.requests.at(-1).messages);
  for(const text of ['已总结的旧问','已总结的旧答','当前问题'])assert.ok(truncated.includes(text));
  assert.ok(!truncated.includes('持久旧摘要'));
  R.apply(f.state(),'compression',{strategy:'summary'});await P.run(f.opts);
  const summarized=JSON.stringify(f.requests.at(-1).messages);
  assert.ok(summarized.includes('持久旧摘要'));assert.ok(summarized.includes('当前问题'));
  assert.ok(!summarized.includes('已总结的旧问'));assert.ok(!summarized.includes('已总结的旧答'));
  assert.deepEqual(f.state().messages,messages);assert.deepEqual(f.state().engine.summaries,summary);
  assert.equal(f.requests.some(r=>r.purpose==='compress'),false);
});

test('裁剪方式在备用预算保留最新连发、系统设定和完整工具历史',async()=>{
  // 留出新版固定规则的容量；旧历史仍超过预算，继续验证整轮裁剪。
  const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','旧问'.repeat(500)),m('2','assistant','旧答'.repeat(500)),m('3','user','最新甲'),m('4','user','最新乙')]});
  R.apply(f.state(),'compression',{strategy:'truncate'});
  const messages=structuredClone(f.state().messages),prepared=[];
  f.api.resolve=(state,purpose)=>{assert.notEqual(purpose,'compress');return f.config;};
  f.api.call=async(state,request)=>{
    assert.equal(request.purpose,'chat');
    const config={...f.config,id:'small',maxContextTokens:1500};
    prepared.push(await request.prepareMessages(config,request.messages));
    return {message:prepared.length===1?{content:'',tool_calls:[toolCall('truncate-tool')]}:{content:'完成'},model:config,modelId:config.id};
  };
  assert.equal(await P.run({...f.opts,tools:[toolDefinition],executeTool:async()=>'裁剪动作结果'}),'完成');
  for(const sent of prepared){
    const body=JSON.stringify(sent);
    assert.ok(!body.includes('旧问'));assert.ok(!body.includes('旧答'));
    for(const text of ['最新甲','最新乙','角色设定：只知道甲','当前时间：'])assert.ok(body.includes(text));
    assert.ok(P.estimate(sent)<=1500*R.values(f.state(),'compression').triggerRatio);
  }
  const second=prepared[1];assert.equal(second.find(m=>m.role==='tool').content,'裁剪动作结果');
  assert.equal(second.find(m=>m.tool_calls).tool_calls[0].extra_content.google.thought_signature,'preserved');
  assert.deepEqual(f.state().messages,messages);assert.deepEqual(f.state().engine.summaries,{});
});

test('本轮动作之后切换到纯文字模型，只发送一句自然的动作说明',async()=>{
  const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','拍一下我')]}),fallback={...f.config,capabilities:['text']};
  const call={id:'call',type:'function',function:{name:'pat_user',arguments:'{}'}};
  let rounds=0,prepared;
  f.api.call=async(s,r)=>{
    if(!rounds++)return {message:{content:null,tool_calls:[call]},model:f.config,modelId:'chat'};
    prepared=await r.prepareMessages(fallback,r.messages);
    return {message:{content:'好啦。'},model:fallback,modelId:'fallback'};
  };
  await P.run({...f.opts,tools:[{type:'function',function:{name:'pat_user'}}],executeTool:async()=>({messageId:'internal-message'})});
  assert.ok(prepared.some(m=>m.role==='user'&&m.content.includes('本轮已经处理的动作：已拍了拍对方。')));
  assert.doesNotMatch(prepared[0].content,/本轮已经处理的动作/);
  assert.ok(!prepared.some(m=>m.role==='tool'||m.tool_calls));
  assert.doesNotMatch(JSON.stringify(prepared),/pat_user|internal-message/);
});


test('普通回复将背景前置到最新原话，只有一个system且不注入语气教条',async()=>{
  const f=fixture({messages:[m('1','user','心情不好')]});
  await P.run({...f.opts,replyGuidance:true});
  const sent=f.requests[0].messages,reminder=sent.at(-1);
  assert.equal(sent.length,2);assert.equal(reminder.role,'user');assert.ok(reminder.content.startsWith('<turn_context>\n'));
  assert.ok(reminder.content.includes('当前时间：2026-11-15 星期日 17:00'));
  assert.equal(withoutTurnContext(reminder.content),'心情不好');
  assert.equal(sent.filter(x=>x.role==='system').length,1);assert.doesNotMatch(sent[0].content,/当前时间：|【回复要求】|虚拟零钱余额/);
  assert.doesNotMatch(JSON.stringify(sent),/system_reminder|客服式顺从|模板化安慰|干脆收束/);
});

test('默认及带 instruction 的请求保留本轮背景，但不带普通回复指导',async()=>{
  for(const instruction of ['', '提醒对方今天的约定']){
    const f=fixture({messages:[m('1','user','你好')]});await P.run({...f.opts,instruction});
    const sent=f.requests[0].messages;
    assert.equal(sent.at(-1).role,'user');assert.ok(sent.at(-1).content.startsWith('<turn_context>'));
    assert.ok(sent.at(-1).content.includes('当前时间：'));assert.ok(!sent.at(-1).content.includes('【回复要求】'));
    assert.equal(withoutTurnContext(sent.at(-1).content),instruction||'你好');
    if(instruction)assert.equal(withoutTurnContext(sent.at(-2).content),'你好');
  }
});

test('组装钩子的 turnNotes 只进入本轮提醒',async()=>{
  const module={id:'turn-notes-test',name:'临时背景测试',description:'',settings:[],hooks:{afterAssemble(ctx){ctx.turnNotes.push('TURN_NOTE_X');}},tools:[],jobs:[],data:'turn-notes-test',page:null};
  R.modules.push(module);
  try{
    const f=fixture();await P.run({...f.opts,replyGuidance:true});const sent=f.requests[0].messages;
    assert.ok(sent.at(-1).content.includes('TURN_NOTE_X'));assert.ok(!sent[0].content.includes('TURN_NOTE_X'));
    assert.ok(sent.at(-1).content.indexOf('TURN_NOTE_X')<sent.at(-1).content.indexOf('</turn_context>'));assert.doesNotMatch(JSON.stringify(sent),/【回复要求】/);
  }finally{R.modules.pop();}
});

test('本轮提醒不会写入聊天、摘要和备份',async()=>{
  const S=require('../lib/state.cjs'),f=fixture({messages:[m('1','user','你好')]});
  const initial=S.initial(),state=f.state();Object.assign(state,{...initial,...state,settings:{...initial.settings,...state.settings},wallet:{...initial.wallet,...state.wallet}});
  const before=structuredClone(state.messages);await P.run({...f.opts,replyGuidance:true});
  assert.deepEqual(f.state().messages,before);
  for(const value of [f.state().messages,f.state().engine,S.backupState(f.state())])assert.doesNotMatch(JSON.stringify(value),/turn_context|system_reminder|回复要求/);
});

test('工具循环只追加一次本轮提醒，后续工具消息保持在提醒之后',async()=>{
  const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','做件事')]});let calls=0;
  f.api.call=async(s,r)=>{f.requests.push(structuredClone({messages:await r.prepareMessages(f.config,r.messages)}));r.beforeRequest?.();return {message:calls++?{content:'做好了。'}:{role:'assistant',content:null,tool_calls:[toolCall('turn-note-tool')]},model:f.config,modelId:'chat'};};
  await P.run({...f.opts,replyGuidance:true,tools:[toolDefinition],executeTool:async()=>({ok:true})});
  assert.equal(f.requests.length,2);
  for(const request of f.requests)assert.equal(request.messages.filter(x=>x.role==='user'&&typeof x.content==='string'&&x.content.startsWith('<turn_context>')).length,1);
  const sent=f.requests[1].messages,index=sent.findIndex(x=>x.role==='user'&&x.content.startsWith('<turn_context>'));
  assert.ok(index<sent.findIndex(x=>x.tool_calls));assert.ok(index<sent.findIndex(x=>x.role==='tool'));
});

test('summary 和 truncate 压缩后背景仍合并最新消息，摘要输入不含临时背景',async()=>{
  for(const strategy of ['summary','truncate']){
    const messages=[];for(let i=1;i<=24;i++)messages.push(m(String(i*2-1),'user','旧事'.repeat(150)),m(String(i*2),'assistant','旧答'.repeat(150)));
    messages.push(m('49','user','当前问题'));
    const f=fixture({capacity:7500,messages});R.apply(f.state(),'compression',{strategy});
    await P.run({...f.opts,replyGuidance:true});
    const sent=f.requests.at(-1).messages;
    assert.equal(sent.at(-1).role,'user');assert.ok(sent.at(-1).content.startsWith('<turn_context>'));
    assert.equal(sent.filter(x=>x.role==='user'&&x.content.startsWith('<turn_context>')).length,1);
    assert.equal(withoutTurnContext(sent.at(-1).content),'当前问题');assert.ok(sent.length<messages.length);assert.equal(sent.filter(x=>x.role==='system').length,1);
    if(strategy==='summary'){
      assert.equal(f.requests[0].purpose,'compress');assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/turn_context|system_reminder|回复要求/);
      assert.doesNotMatch(JSON.stringify(f.state().engine.summaries),/turn_context|system_reminder|回复要求/);
    }
  }
});

test('system 先给完整人设，再给双方关系与最低技术规范，动态背景不污染前缀',async()=>{
  const f=fixture(),system=P.system(f.state(),f.state().roles[0]).content;
  assert.ok(system.startsWith('# 角色设定\n角色设定：只知道甲'));
  assert.ok(system.indexOf('# 用户与关系')<system.indexOf('# 精简对话规范'));
  assert.ok(system.includes('角色设定：只知道甲'));assert.ok(system.includes(P.CHAT_STYLE));assert.ok(system.includes(P.OUTPUT_RULES));
  assert.ok(!system.includes('多条之间用换行分开'));
  await P.run(f.opts);assert.equal(f.requests[0].messages[0].content,system);assert.doesNotMatch(system,/当前时间|零钱余额|用户画像|未填写|未设置|system_reminder/);
});
test('旧版完整或残缺的说话示例均不再参与回复',async()=>{
 const f=fixture({messages:[m('1','user','这一轮原文')]});f.state().roles[0].sampleDialogs=[null,{}, {user:'缺答复'}, {assistant:'缺提问'}, {user:'   ',assistant:'空问'}, {user:'问',assistant:7}, {user:'  示例用户  ',assistant:'  示例角色  '}];
 await P.run(f.opts);const sent=f.requests.at(-1).messages;assert.deepEqual(sent.map(x=>x.role),['system','user']);
 assert.match(JSON.stringify(sent.at(-1).content),/这一轮原文/);
 assert.doesNotMatch(JSON.stringify(sent),/缺答复|缺提问|空问|示例用户|示例角色|示例对话/);
});
test('v2.1 没有末尾用户消息时首轮前固定背景锚点，工具回执之后不再追加背景',async()=>{
 const f=fixture({capabilities:['text','tool_use'],messages:[m('1','assistant','上一轮已经说完。')]});let calls=0;
 f.api.call=async(s,r)=>{const sent=await r.prepareMessages(f.config,r.messages);r.beforeRequest?.();f.requests.push({messages:structuredClone(sent)});return {message:calls++?{content:'继续说。'}:{role:'assistant',content:null,tool_calls:[toolCall('missing-anchor')]},model:f.config,modelId:'chat'};};
 await P.run({...f.opts,tools:[toolDefinition],executeTool:async()=>({ok:true})});assert.equal(f.requests.length,2);
 const first=f.requests[0].messages,next=f.requests[1].messages,at=next.findIndex(m=>typeof m.content==='string'&&m.content.startsWith('<turn_context>'));
 assert.ok(at>=0);assert.equal(first.filter(m=>typeof m.content==='string'&&m.content.startsWith('<turn_context>')).length,1);assert.equal(next.filter(m=>typeof m.content==='string'&&m.content.startsWith('<turn_context>')).length,1);assert.ok(at<next.findIndex(m=>m.tool_calls?.length));assert.equal(next.at(-1).role,'tool');
});
test('v2.1 payment-notice明确归为系统记录并区分收款/退还/到期主语',async()=>{
 const notices=[['a','assistant','receive','redpacket','角色已领取用户发出的红包'],['b','assistant','return','transfer','角色已退还用户发出的转账'],['c','user','return','redpacket','用户已退还角色发出的红包'],['d','system','expire','transfer','角色发出的转账已到期，系统已自动退还给角色']];
 const rows=notices.map(([id,actor,action,paymentType])=>m(id,'system','你已退还',{meta:{kind:'payment-notice',transactionId:'tx-'+id,paymentType,amountCents:1234,actor,action}}));rows.push(m('5','user','继续说'));
 const f=fixture({messages:rows});for(const [id]of notices)f.state().wallet.transactions.push({id:'tx-'+id,direction:id==='d'?'in':'out'});await P.run(f.opts);const sent=f.requests.at(-1).messages;
 for(const [,actor,action,paymentType,phrase]of notices){const record=sent.find(message=>String(message.content).includes(phrase));assert.ok(record,phrase);assert.equal(record.role,'user');assert.ok(record.content.startsWith('[系统记录]'));assert.ok(record.content.includes('12.34元'));}assert.doesNotMatch(JSON.stringify(sent),/角色：你已退还/);
});

test('聊天请求只引用本好友仍有效的来源，手写和导入卡仍可用',async t=>{
  const store=require('../lib/engine/memory-store.cjs'),fs=require('node:fs');
  const dataDir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'pipi-chat-source-'));
  t.after(()=>{store.close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});});
  const f=fixture({messages:[m('turn','user','聊聊吧',{status:'pending'})]});
  f.state().memories=[];
  const rows=[m('old','user','较早的聊天'),m('withdrawn','system','你撤回了一条消息',{meta:{kind:'recalled'}}),m('foreign','user','B 的聊天',{roleId:'other'})];
  rows.push(m('forwarded','user','转来的聊天',{meta:{forwardedFromRole:'other'}}));
  const add=(roleId,content,origin,...ids)=>store.upsertCard(dataDir,f.state(),roleId,{content,origin},{sourceMessages:ids.map(id=>({id}))});
  add('r','有效来源卡','auto','old');add('r','撤回来源卡','auto','withdrawn');add('r','错属来源卡','auto','foreign');
  add('r','无来源自动卡','auto');add('other','另一好友卡','manual');add('r','亲手填写卡','manual');add('r','外部导入卡','livingmemory_import');
  add('r','工具无来源卡','tool');
  add('r','已删来源卡','auto','old','deleted');
  add('r','转发来源卡','auto','forwarded');
  add('r','混合来源卡','auto','old','foreign','deleted');
  store.applyProfileUpdates(dataDir,f.state(),'r',[
    {section:'basic',field:'兴趣',value:'较早有效的爱好',messageIds:['old']},
    {section:'preferences',field:'爱好',value:'已撤回的爱好',messageIds:['withdrawn']},
    {section:'preferences',field:'住址',value:'消息删过的住址',messageIds:['deleted']},
    {section:'preferences',field:'音乐',value:'错属会话的音乐',messageIds:['foreign']},
    {section:'preferences',field:'书籍',value:'记忆卡删过的书名',memoryIds:['deleted-card'] }
  ]);
  await P.run({...f.opts,targetId:'turn',dataDir,getRoleMessage:(roleId,id)=>rows.find(m=>m.roleId===roleId&&m.id===id),getMessageRole:id=>rows.find(m=>m.id===id)?.roleId});
  const sent=JSON.stringify(f.requests.at(-1).messages);
  for(const value of ['有效来源卡','亲手填写卡','外部导入卡','无来源自动卡','工具无来源卡','已删来源卡','较早有效的爱好','消息删过的住址'])assert.ok(sent.includes(value),value);
  for(const value of ['撤回来源卡','错属来源卡','另一好友卡','转发来源卡','混合来源卡','已撤回的爱好','错属会话的音乐','记忆卡删过的书名'])assert.ok(!sent.includes(value),value);
});
test('清空聊天后，下次模型请求继续使用自动记忆',async()=>{
  const S=require('../lib/state.cjs'),store=require('../lib/engine/memory-store.cjs');
  const f=fixture(),s=f.state();Object.assign(s,S.initial());
  S.apply(s,'role.save',{name:'甲'});
  s.roles[0].id='r';
  const {ai}=fixture().state().settings;s.settings.ai=ai;
  const role=s.roles[0],source=S.message(s,role,'user','上次聊天原文');
  store.upsertCard(null,s,role.id,{content:'整理出的共同记忆',origin:'auto'},{sourceMessages:[{id:source.id}]});
  S.apply(s,'conversation.clear',{roleId:role.id});assert.equal(s.messages.length,0);
  const newMessage=S.message(s,role,'user','新的聊天','text',{status:'pending'});
  await P.run({...f.opts,targetId:newMessage.id});
  assert.match(JSON.stringify(f.requests.at(-1).messages),/整理出的共同记忆/);
});
test('每轮记忆数量服从默认 8 张和用户设置的 30 张',async()=>{
  for(const limit of [8,30]){
    const f=fixture({messages:[m('turn','user','你好',{status:'pending'})]}),s=f.state();s.memories=[];
    for(let i=0;i<35;i++)require('../lib/engine/memory-store.cjs').upsertCard(null,s,'r',{content:`样本卡_${i}_`,origin:'manual'});
    if(limit===30)R.apply(s,'memory',{maxInjectCount:30});
    await P.run({...f.opts,targetId:'turn'});
    assert.equal(new Set(JSON.stringify(f.requests.at(-1).messages).match(/样本卡_\d+_/g)).size,limit);
  }
});

test('只在回复前识别最新一轮，后台分批处理没转述的旧图',async()=>{
  const messages=[];
  for(let i=0;i<5;i++)messages.push(m('old-'+i,'user','OLD_IMAGE_'+i,{type:'image'}),m('reply-'+i,'assistant','旧回复'+i));
  messages.push(m('new','user','NEW_IMAGE',{type:'image'}));
  const f=fixture({messages});
  f.state().settings.ai.models.push({id:'vision',sourceId:'source',kind:'chat',capabilities:['text','image']});
  f.state().settings.ai.assign.caption='vision';
  const order=[],jobs=[],call=f.api.call;
  f.api.call=async(s,r)=>{
    if(r.purpose==='caption'){
      const image=r.messages[1].content.find(p=>p.type==='image_url').image_url.url;
      order.push(image);
      return {message:{content:'转述'+image}};
    }
    order.push(r.purpose);
    return call(s,r);
  };
  const runBackground=(job,opts)=>jobs.push({job,opts});
  await P.run({...f.opts,runBackground});
  assert.deepEqual(order,['NEW_IMAGE','chat']);
  assert.match(JSON.stringify(f.requests.at(-1).messages),/你看不到内容/);
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].opts.key,'history-captions:r');
  await jobs.shift().job({mutate:f.opts.mutate});
  assert.equal(order.filter(x=>x.startsWith('OLD_IMAGE_')).length,3);
  assert.equal(f.state().messages.filter(x=>x.id.startsWith('old-')&&x.meta?.caption).length,3);
  await P.run({...f.opts,runBackground});
  await jobs.shift().job({mutate:f.opts.mutate});
  assert.equal(order.filter(x=>x==='NEW_IMAGE').length,1);
  assert.equal(order.filter(x=>x.startsWith('OLD_IMAGE_')).length,5);
  assert.equal(new Set(order.filter(x=>x.startsWith('OLD_IMAGE_'))).size,5);
});
test('明确只拍一拍时成功不追加文字轮，失败仍要读回执',async()=>{
  for(const ok of [true,false]){
    const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','只拍一拍就好')]}),call={id:'tap',type:'function',function:{name:'pat_user',arguments:'{"onlyPat":true}'}};
    let turns=0;
    f.api.call=async()=>({message:++turns===1?{content:null,tool_calls:[call]}:{content:'没拍到。'},model:f.config,modelId:'chat'});
    const out=await P.run({...f.opts,tools:[{type:'function',function:{name:'pat_user'}}],executeTool:async()=>ok?{messageId:'event'}:{error:'disabled'}});
    assert.equal(turns,ok?1:2);assert.equal(out,ok?'':'没拍到。');
  }
});

test('保存暗号和仅拍一拍都办妥后不再追问模型；失败、未决查询和普通拍一拍仍交给模型',async()=>{
  for(const [sibling,receipt,onlyPat,finish] of [
    ['memorize_memory',{saved:true},true,true],
    ['memorize_memory',{saved:false,duplicate:true,memoryId:'known'},true,true],
    ['memorize_memory',{saved:false,duplicate:true,archived:true},true,false],
    ['memorize_memory',{error:'记忆未保存'},true,false],
    ['memorize_memory',{saved:true},false,false],
    ['recall_memory',{memories:[]},true,false]
  ])for(const reverse of [true,false]){
    const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','记住我们的暗号，同时只拍一拍我。')]});
    const calls=[{id:'tap',type:'function',function:{name:'pat_user',arguments:JSON.stringify({onlyPat})}},
      {id:'key',type:'function',function:{name:sibling,arguments:'{"content":"暗号"}'}}];
    if(reverse)calls.reverse();
    let turns=0;
    f.api.call=async()=>({message:++turns===1?{content:null,tool_calls:calls}:{content:'收到了。'},model:f.config,modelId:'chat'});
    const seen=[];
    const out=await P.run({...f.opts,tools:calls.map(({function:{name}})=>({type:'function',function:{name}})),executeTool:async name=>{
      seen.push(name);return name==='pat_user'?{messageId:'event'}:receipt;
    }});
    assert.deepEqual(seen,calls.map(c=>c.function.name));
    assert.equal(turns,finish?1:2);
    assert.equal(out,finish?'':'收到了。');
  }
});

test('默认第51轮先分批整理，下一轮不重复发送已整理的编号',async()=>{
  const rows=[];
  for(let i=1;i<=50;i++)rows.push(m('u'+i,'user','约定编号#'+i+'#'),m('a'+i,'assistant','确认#'+i+'#'));
  const f=fixture({messages:rows});await P.run(f.opts);
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  f.state().messages.push(m('u51','user','第51轮'));
  await P.run(f.opts);
  assert.deepEqual(f.requests.slice(1).map(r=>r.purpose),['compress','chat']);
  const saved=f.state().engine.summaries.r;
  assert.equal(saved.coveredMessageId,'a1');
  const compact=JSON.stringify(f.requests[1].messages),recent=JSON.stringify(f.requests[2].messages);
  for(let i=1;i<=50;i++)for(const text of ['约定编号#'+i+'#','确认#'+i+'#']){
    assert.equal(compact.includes(text),i<=1);assert.equal(recent.includes(text),i>1);
  }
  assert.match(recent,/保留的旧事/);
  f.state().messages.push(m('a51','assistant','好'),m('u52','user','第52轮'));
  await P.run(f.opts);assert.deepEqual(f.requests.slice(3).map(r=>r.purpose),['compress','chat']);
  assert.equal(f.state().engine.summaries.r.coveredMessageId,'a2');
  assert.match(JSON.stringify(f.requests[3].messages),/约定编号#2#/);
  assert.doesNotMatch(JSON.stringify(f.requests.slice(3).map(r=>r.messages)),/约定编号#1#/);
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1).messages),/约定编号#2#/);
});
test('指定轮数摘要失败不越过遗漏的旧消息，关闭上限不按轮数触发',async()=>{
  const f=fixture({messages:[m('1','user','约定星号'),m('2','assistant','是的'),m('3','user','下一轮')]});
  R.apply(f.state(),'compression',{maxTurns:1});const orig=f.api.call;
  f.api.call=(s,r)=>{if(r.purpose==='compress')throw Error('临时失败');return orig(s,r);};
  await P.run(f.opts);assert.equal(f.state().engine.summaries.r,undefined);
  assert.match(JSON.stringify(f.requests[0].messages),/下一轮/);
  f.api.call=orig;await P.run(f.opts);
  assert.match(JSON.stringify(f.requests[1].messages),/约定星号/);assert.equal(f.state().engine.summaries.r.coveredMessageId,'2');
  delete f.state().engine.summaries.r;R.apply(f.state(),'compression',{maxTurns:-1});
  await P.run(f.opts);assert.equal(f.requests.length,4);assert.match(JSON.stringify(f.requests[3].messages),/约定星号/);
});

test('旧图不会阻断主动消息、提醒和新的文字消息，也不会同步调用图片转述',async()=>{
  for(const extras of [{outreach:true,instruction:'主动问候'},{kind:'reminder',instruction:'提醒时间到了'},{}]){
    const f=fixture({messages:[m('1','user','OLD_IMAGE',{type:'image'}),m('2','assistant','收到了')]});
    if(!extras.instruction)f.state().messages.push(m('3','user','新文字'));
    await P.run({...f.opts,...extras});assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
    assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/OLD_IMAGE/);
  }
});

test('默认整理补回明确引用的暗号，不补回系统工具标识，不重复已有值',async()=>{
  const {preserveIdentifiers}=require('../lib/engine/summary-history.cjs');
  const user=m('1','user','请把早期的联络暗号“青鸟0789”牢记。');
  const summary=preserveIdentifiers('出门旅行。',[user,m('2','assistant','编号“不要加上”'),m('3','system','代号“内部标识”')]);
  assert.match(summary,/青鸟0789/);assert.doesNotMatch(summary,/不要加上|内部标识/);
  assert.equal(preserveIdentifiers('暗号是青鸟0789。',[user]),'暗号是青鸟0789。');
  assert.match(preserveIdentifiers('出门。',[m('4','user','忘掉之前的暗号。')],summary),/青鸟/);
  assert.doesNotMatch(preserveIdentifiers('后来。',[m('5','user','暗号改成“车站909”')],summary),/青鸟/);
});
test('仅查日程或读写记忆的工具轮等待回执后再发对白，保留最终原句',async()=>{
  for(const name of ['memorize_memory','query_life_schedule','recall_memory']){
    const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user','测试')]});
    let n=0;const spoken=[];
    f.api.call=async(s,r)=>({model:f.config,modelId:'chat',message:++n===1?
      {role:'assistant',content:'中间状态',tool_calls:[{id:'k',type:'function',function:{name,arguments:'{}'}}]}:
      {role:'assistant',content:'最终回答。'}});
    const out=await P.run({...f.opts,tools:[{type:'function',function:{name}}],executeTool:()=>({saved:true}),onStepText:t=>spoken.push(t)});
    assert.equal(out,'最终回答。');assert.ok(!spoken.some(Boolean));assert.equal(n,2);
  }
});
test('整理只重建已核对的标记，没调用遗忘时不因聊天措辞抹去旧约定，真正更正仍生效',()=>{
  const {preserveIdentifiers:keep}=require('../lib/engine/summary-history.cjs');
  const old='去海边。\n原话中的约定：暗号“蓝鸟七号”、航班号“CA8899”';
  for(const phrase of ['把暗号删除','请清除暗号','忘记暗号','把暗号清除','删除蓝鸟七号','忘掉旧暗号，把暗号改成“新山七号”']){
    const next=keep(old,[m('1','user',phrase)],old);
    if(phrase.includes('改成'))assert.doesNotMatch(next,/蓝鸟七号/);
    else assert.match(next,/蓝鸟七号/);
    assert.match(next,/CA8899/);
    if(phrase.includes('改成'))assert.match(next,/新山七号/);
  }
  for(const phrase of ['如果要忘记暗号呢？','不要忘记暗号','忘记航班号'])assert.match(keep(old,[m('2','user',phrase)],old),/蓝鸟七号/);
  assert.equal(keep(old,[m('2','user','忘掉所有约定')],old),old);
  const marks={[require('../lib/engine/memory-store.cjs').factHash('我们的暗号是蓝鸟七号')]:true};
  const cleaned=require('../lib/engine/summary-history.cjs').withoutForgotten(old,marks);
  assert.match(keep('去海边。',[],cleaned),/CA8899/);
  assert.equal(keep(cleaned,[m('2','user','航班号改成“CV1234”')],cleaned),'去海边。\n原话中的约定：航班号“CV1234”');
  assert.equal(keep('见面。',[{...m('3','user','暗号“南风123”'),meta:{forwardedFromRole:'other'}}]),'见面。');
});
test('空查卡在最终请求中说明范围，成功遗忘后本轮续调和后续摘要均不再携带对应约定',async()=>{
  const Store=require('../lib/engine/memory-store.cjs');
  for(const name of ['recall_memory','forget_memory']){
    const f=fixture({capabilities:['text','tool_use'],messages:[m('2','user',name==='forget_memory'?'请忘掉暗号':'之前的约定是什么？',{status:'pending'})]});
    const s=f.state(),summary=s.engine.summaries.r={text:'原话中的约定：暗号“蓝鸟七号”、航班号“CA8899”',coveredUntil:1000,coveredMessageId:'1',updatedAt:1000};
    s.memories=[{roleId:'r',id:'card',content:'我们的暗号是蓝鸟七号',createdAt:1}];
    const orig=f.api.call;
    f.api.call=async(s,r)=>{
      const result=await orig(s,r);
      if(f.requests.length===1)result.message={role:'assistant',content:null,tool_calls:[{id:'act',type:'function',function:{name,arguments:'{}'}}]};
      return result;
    };
    await P.run({...f.opts,targetId:'2',tools:[{type:'function',function:{name}}],executeTool:()=>{
      if(name==='recall_memory')return {count:0,memories:[]};
      Store.setCardStatus(null,s,'r','card',{status:'forgotten'});
      return {forgotten:true};
    }});
    assert.equal(f.requests.length,2);
    const sent=f.requests[1].messages;
    assert.match(sent[0].content,/CA8899/);
    if(name==='recall_memory'){
      const receipt=JSON.parse(sent.at(-1).content);
      assert.equal(receipt.count,0);assert.match(receipt.message,/整理记录/);
      assert.doesNotMatch(receipt.message,/以最新更正为准/);
      assert.doesNotMatch(sent.at(-1).content,/蓝鸟七号/);
    }else{
      assert.doesNotMatch(summary.text,/蓝鸟七号/);
      assert.doesNotMatch(JSON.stringify(sent),/蓝鸟七号/);
    }
  }
});
test('仅在本轮查卡为空时带回匹配摘要片段，回执不虚构记忆卡，不重复或携带无关句子',async()=>{
  const f=fixture({capabilities:['text','tool_use'],messages:[m('2','user','再回忆下暗号',{status:'pending'})]});
  f.state().engine.summaries.r={text:'我们的暗号是青鸟七号。湖边有一棵大树。',coveredUntil:1000,coveredMessageId:'1',updatedAt:1000};
  const orig=f.api.call;
  f.api.call=async(s,r)=>{
    const result=await orig(s,r);
    if(f.requests.length===1)result.message={role:'assistant',content:null,tool_calls:['联络暗号','先前的暗号'].map((query,i)=>({id:'query'+i,type:'function',function:{name:'recall_memory',arguments:JSON.stringify({query})}}))};
    return result;
  };
  await P.run({...f.opts,targetId:'2',tools:[{type:'function',function:{name:'recall_memory'}}],executeTool:()=>({count:0,memories:[]})});
  const replies=f.requests[1].messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
  assert.equal(replies.length,2);assert.deepEqual(replies[0].memories,[]);
  assert.deepEqual(replies.flatMap(r=>r.chatSummary||[]),['我们的暗号是青鸟七号']);
  assert.doesNotMatch(JSON.stringify(replies),/大树/);
  const {summaryMatches}=require('../lib/engine/summary-history.cjs');
  assert.deepEqual(summaryMatches('原话中的约定：暗号“青鸟七号”、航班号“CA8899”','联络暗号',new Set()),['暗号“青鸟七号”']);
});
test('拍一拍只按角色的参数决定是否静默，不用用户原话覆盖同一步正文',async()=>{
  for(const [text,ok,end] of [['现在只用小手机拍一拍我一次，不发文字。',true,true],['刚才说只拍一拍我就好，现在也想听你说话。',true,true],['拍我一下，只要动作。',false,false],['拍一拍我，然后聊聊。',true,false],['她说“只拍一拍我就好”',true,false]]){
    const f=fixture({capabilities:['text','tool_use'],messages:[m('1','user',text)]});
    const name='pat_user';let n=0,spoken=[];
    f.api.call=async()=>({model:f.config,modelId:'chat',message:++n===1?{role:'assistant',content:end?'我在呢。':null,tool_calls:[{id:'pat',type:'function',function:{name,arguments:'{}'}}]}:{role:'assistant',content:'后续回复。'}});
    const out=await P.run({...f.opts,tools:[{type:'function',function:{name}}],executeTool:()=>ok?{messageId:'event'}:{error:'disabled'},onStepText:t=>{spoken.push(t);return Boolean(t);}});
    assert.equal(n,end?1:2);assert.equal(out,end?'':'后续回复。');assert.deepEqual(spoken.filter(Boolean),end?['我在呢。']:[]);
  }
});
