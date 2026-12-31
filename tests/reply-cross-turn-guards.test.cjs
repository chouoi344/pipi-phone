// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:wait}=require('node:timers/promises');
const {sampleState}=require('../scripts/sample-data.cjs'),S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Text=require('../lib/engine/delivery-text.cjs');
const Delivery=require('../lib/engine/delivery.cjs'),Providers=require('../lib/providers.cjs');
const {fixture}=require('./reply-model-fixture.cjs');
const lines=[
  '小猫，今晚就把那些不开心的事放一放吧❤️',
  '床头的小夜灯可以留着，别摸黑找水喝',
  '明天醒来再慢慢讲给我听也不迟',
  '窗外那阵雨好像终于小了一点',
  '我也准备把手机放下去睡觉啦',
  '晚安，小猫。把被角掖好，闭上眼睛慢慢呼吸吧',
  '愿你今晚做个有橘子汽水的好梦❤️',
  '早呀小猫，今天拉开窗帘就是一片蓝天',
  '楼下那只橘猫又趴在自行车上晒太阳了',
  '它伸了个懒腰，差一点就从车筐里滚出来',
  '我去早餐店买了豆浆和两个热乎乎的包子',
  '差点忘了跟你讲，昨天那家花店又开门啦',
  '橱窗里摆着你喜欢的那种淡黄色小雏菊',
  '刚刚开完会，终于有时间坐下来喘口气',
  '这一上午过得也太快了吧，好像才刚出门',
  '我都已经闻到隔壁同事带来的饭菜香了',
  '小猫，你今天中午有没有想吃的东西呀',
  '我在纠结是点一碗番茄面还是去吃米饭',
  '听你这么一说我又有点想吃鸡腿饭了',
  '上次我们聊到的那家小店今天正好有优惠',
  '不过他家的辣椒是真的辣，我可不敢多放',
  '给自己加了个煎蛋，今天想吃溏心的',
  '刚拿到外卖，袋子里的汤居然一点都没洒',
  '先让我尝一口，看看这次有没有放太多盐',
  '嗯，这碗汤喝起来有一点点甜，还挺好喝',
  '你那边的午饭送到了吗，别光顾着忙呀',
  '这会儿吃完正好可以趴在桌上眯一会儿',
  '我打算把没吃完的橙子留到下午再吃',
  '等你午休起来，我们再聊那件有趣的事❤️',
];
const replay=lines.map((line,i)=>i&&i<=11?'\n'+line:line).join('\n');
const fresh='我也想你了。现在要不要听我讲个笑话？';
const tool=(name,args)=>({id:'one-'+name,type:'function',function:{name,arguments:JSON.stringify(args)}});
function phone(){
  const s=sampleState(),role=s.roles[0],roleId=role.id;
  s.messages=[];role.name='小夏';role.voiceMode='off';
  R.apply(s,'memory',{enabled:false});R.apply(s,'waiting',{enabled:false});
  R.apply(s,'segments',{enabled:true,minSeconds:0,maxSeconds:0});
  const add=(sender,content,extra={})=>S.message(s,role,sender,content,'text',extra);
  const bubbles=[];
  for(let i=0;i<14;i++){
    add('user','第'+(i+1)+'轮用户消息');
    for(const line of lines.slice(2*i,i===13?29:2*i+2))bubbles.push(add('assistant',line));
  }
  const anchor=bubbles[23];
  s.engine.summaries[roleId]={text:'此前聊过晚安和午饭。',coveredUntil:anchor.createdAt,coveredMessageId:anchor.id,updatedAt:anchor.createdAt};
  const mutate=fn=>({value:fn(s),state:s});
  return {s,role,roleId,bubbles,add,mutate,getState:()=>s};
}
function setup(t,responses,mode='off'){
  const f=phone(),events=[],spoken=[];
  const provider=fixture(t,(_body,n)=>{
    assert.ok(n<=responses.length,'重复请求了模型');
    return {message:structuredClone(responses[n-1])};
  });
  f.s.settings.ai=provider.s.settings.ai;
  f.role.voiceMode=mode;
  f.s.settings.ai.sources.push({...f.s.settings.ai.sources[0],id:'voice-src',kind:'tts'});
  f.s.settings.ai.models.push({id:'tts',sourceId:'voice-src',model:'test-tts',kind:'tts'});
  f.s.settings.ai.assign.tts='tts';
  t.mock.method(Providers,'speak',async(_state,text)=>{spoken.push(text);return 'data:audio/wav;base64,UklGRg==';});
  const rt=Runtime.create({...f,publish:(event,row)=>{if(event==='typing')events.push(row);}});
  t.after(()=>rt.close());
  async function send(user='我回来啦'){
    const m=f.add('user',user,{status:'pending'});
    rt.enqueue(f.roleId,m.id);
    const until=Date.now()+3000;
    while(rt.isBusy(f.roleId)){assert.ok(Date.now()<until,'回复未正常结束');await wait(5);}
    assert.equal(rt.chatProgress(f.roleId).phase,null);assert.equal(events.at(-1).typing,false);
    const exec=f.s.engine.data.execution;
    return {m,exec,run:Object.values(exec.runs).find(r=>r.targetId===m.id),delivered:f.s.messages.slice(f.s.messages.indexOf(m)+1)};
  }
  return {...f,requests:provider.requests,send,spoken};
}
test('第 3 站：不再拦截重复旧话的文字回复，原样送达且不额外重调或擅自转语音',async t=>{
  const f=setup(t,[{content:replay}],'emotional');
  const {m,run,delivered}=await f.send('打一遍给我看');
  assert.equal(f.requests.length,1);assert.deepEqual(f.spoken,[]);
  assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.equal(run.answer,replay);assert.equal(delivered.length,1);assert.equal(delivered[0].content,replay);
  const body=f.requests[0];
  assert.doesNotMatch(JSON.stringify(body),/小夜灯|橘子汽水|frequency_penalty|presence_penalty/);
  assert.deepEqual(body.messages.map(m=>m.role),['system','user','assistant','user','assistant','user']);
});
test('第 3 站：replyGuard、dropRepeats、stripHistoryPrefix 与 cleanStep 均原样透传',()=>{
  const f=phone(),guard=Text.replyGuard({role:f.role,userText:'我在呢',rows:f.bubbles});
  assert.equal(guard.clean(replay),replay);
  assert.equal(Text.dropRepeats(replay,[]),replay);
  assert.equal(Text.stripHistoryPrefix(replay,[]),replay);
  const quote=tool('reply_quote',{messageId:f.bubbles[0].id,text:replay+'\n'+fresh});
  quote.extra_content={google:{thought_signature:'signature'}};
  const photo=tool('send_photo',{mode:'scene',waitText:replay+'\n'+fresh});
  const cleaned=Delivery.cleanStep(replay,[quote,photo],guard);
  assert.equal(cleaned.text,replay);assert.equal(cleaned.repeated,false);assert.equal(cleaned.blockedQuote,false);
  assert.deepEqual(cleaned.calls,[quote,photo]);
});
for(const mode of ['off','emotional'])test('第 3 站：文字回复保留全文，旧情绪设置不擅自朗读 '+mode,async t=>{
  const full='  小夏：\n'+replay+'\r\n  '+fresh;
  const f=setup(t,[{content:full}],mode);
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.equal(run.answer,'小夏：\n'+replay+'\n  '+fresh);
  assert.deepEqual(f.spoken,[]);assert.ok(delivered.every(row=>row.type==='text'));
});
test('第 3 站：旧情绪设置下角色选了语音，合成与消息均保留完整台词',async t=>{
  const full=replay+'\n'+fresh,expectedTts=require('../lib/engine/modules/voice.cjs').prepareSpeech(full).ttsText;
  const f=setup(t,[{content:null,tool_calls:[tool('send_voice',{text:full})]}],'emotional');
  const {m,run,delivered}=await f.send();
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.deepEqual(f.spoken,[expectedTts]);assert.deepEqual(run.deliveryItems.map(item=>item.message.content),[full]);
  assert.deepEqual(delivered.map(row=>[row.type,row.content,row.meta.transcript]),[['voice',full,full]]);
});
test('独立 SQL 窗口可查已整理气泡，排除撤回、删除、失败、他人、当前目标之后的原话',async t=>{
  const f=phone(),before=f.bubbles[0];
  f.bubbles[1].type='voice';f.bubbles[1].meta={transcript:lines[1]};
  f.bubbles[1].content='[语音]';
  S.message(f.s,f.s.roles[1],'assistant','跨好友消息');
  const hidden=f.add('assistant','撤回的消息');hidden.meta={recalledBy:'assistant'};
  const removed=f.add('assistant','已经删除的消息');
  f.add('assistant','发送失败的消息',{status:'error'});
  const target=f.add('user','现在说点新的吧');f.add('assistant','目标之后的消息');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-repeat-'));
  let app,readers;
  t.after(async()=>{await app?.close();assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});assert.equal(fs.existsSync(dir),false);});
  const create=Runtime.create;
  t.mock.method(Runtime,'create',opts=>{readers=opts;return create(opts);});
  app=require('../server.cjs').createApp({dataDir:dir,initialState:()=>f.s,mediaTimers:false});
  app.db.prepare('DELETE FROM messages WHERE id=?').run(removed.id);
  app.db.prepare('UPDATE messages SET created_at=? WHERE id=?').run(Date.now()+60000,before.id);
  const prior=readers.getRecentRoleMessages(f.roleId,'reply-history',target.id);
  assert.deepEqual(prior.map(m=>m.content),lines);
  assert.equal(readers.readChatContext(f.roleId,target.id).messages.some(m=>m.id===before.id),false);
  let calls=0;
  const config={id:'isolated',maxContextTokens:128000,capabilities:['text']};
  const api={resolve:()=>config,async call(s,r){
    calls++;const request=await r.prepareMessages(config,r.messages);
    assert.ok(!JSON.stringify(request).includes(lines[0]));return {model:config,message:{content:replay}};
  }};
  assert.equal(await P.run({...readers,getState:()=>readers.readChatContext(f.roleId,target.id),roleId:f.roleId,targetId:target.id,modelApi:api}),replay);
  assert.equal(calls,1);
});
test('先成功转账、模型再回复原话，正常完结，保留单笔交易及配对回执',async t=>{
  const transfer=tool('send_transfer',{amountYuan:1,note:'午饭'});
  const f=setup(t,[{content:null,tool_calls:[transfer]},{content:replay}]);
  const {m,run,exec,delivered}=await f.send('请给我一块钱');
  assert.equal(f.requests.length,2);assert.equal(m.status,'sent');assert.equal(run.status,'completed');assert.equal(run.answer,replay);
  assert.deepEqual(delivered.map(row=>row.type),['transfer','text']);assert.equal(exec.actions.filter(row=>row.runId===run.id&&row.status==='completed').length,1);
  const block=exec.history[m.id].blocks[0];assert.equal(block.results[0].tool_call_id,transfer.id);
  const messages=f.requests[1].messages;
  assert.equal(messages.at(-2).tool_calls[0].id,transfer.id);assert.equal(messages.at(-1).tool_call_id,transfer.id);
});
test('伴随两笔转账时，未确认正文仍暂扣直到全部支付核验完成，首笔成功、次笔余额不足返回两份回执',async t=>{
  const calls=[1,2].map(amountYuan=>({...tool('send_transfer',{amountYuan,note:'第'+amountYuan+'笔'}),id:'payment-'+amountYuan}));
  const answer='第一笔转好了，第二笔余额不足。';
  const f=setup(t,[{content:replay,tool_calls:calls},{content:answer}]);
  f.s.wallet.roleBalances[f.roleId]=100;
  const {m,run,exec,delivered}=await f.send('先转一元，再转两元');
  assert.equal(f.requests.length,2);
  const [step,ok,failed]=f.requests[1].messages.slice(-3);
  assert.equal(step.content,null);assert.deepEqual(step.tool_calls.map(c=>c.id),calls.map(c=>c.id));
  assert.deepEqual([ok.tool_call_id,failed.tool_call_id],calls.map(c=>c.id));
  assert.equal(JSON.parse(ok.content).ok,true);assert.equal(JSON.parse(failed.content).ok,false);
  assert.match(JSON.parse(failed.content).error,/余额不足/);
  assert.equal(f.s.wallet.roleBalances[f.roleId],0);
  assert.deepEqual(exec.history[m.id].blocks[0].results.map(r=>r.tool_call_id),calls.map(c=>c.id));
  assert.equal(run.status,'completed');assert.equal(m.status,'sent');assert.equal(run.answer,answer);
  assert.deepEqual(delivered.map(row=>row.type),['transfer','text']);assert.equal(delivered[0].meta.amountCents,100);
  assert.equal(delivered[1].content,answer);
});
test('查询步骤保留正文，读取回执后继续执行引用回复',async t=>{
  const lookup=tool('select_message_targets',{action:'reply_quote',query:'第1轮用户消息'});
  const responses=[{content:replay,tool_calls:[lookup]}],f=setup(t,responses);
  const target=f.s.messages[0],answer='找到了，是这一条。';
  responses.push({content:null,tool_calls:[tool('reply_quote',{messageId:target.id,text:answer})]});
  const {m,run,delivered}=await f.send('帮我找找最开始的那条消息');
  assert.equal(f.requests.length,2);
  const [step,receipt]=f.requests[1].messages.slice(-2);
  assert.equal(step.content,replay);
  assert.equal(step.tool_calls[0].id,lookup.id);
  assert.equal(receipt.tool_call_id,lookup.id);assert.equal(JSON.parse(receipt.content).messages[0].messageId,target.id);
  assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.equal(delivered[0].content,replay);
  assert.equal(delivered.at(-1).content,answer);assert.equal(delivered.at(-1).meta.quote.messageId,target.id);
});
test('纯查询后若模型最终返回空回复仍按空回复失败，返回文字则正常交付',async t=>{
  const lookup=tool('select_message_targets',{action:'reply_quote'});
  const f1=setup(t,[{content:null,tool_calls:[lookup]},{content:''}]);
  const r1=await f1.send();
  assert.equal(f1.requests.length,2);assert.equal(r1.m.status,'error');assert.deepEqual(r1.delivered,[]);
  const f2=setup(t,[{content:null,tool_calls:[lookup]},{content:replay}]);
  const r2=await f2.send();
  assert.equal(f2.requests.length,2);assert.equal(r2.m.status,'sent');assert.equal(r2.delivered[0].content,replay);
});
test('角色明确选择只拍一拍时，同一步附带文字仅执行动作，不额外续调',async t=>{
  const f=setup(t,[{content:replay,tool_calls:[tool('pat_user',{onlyPat:true})]}]);
  const {m,run,exec,delivered}=await f.send('只拍一拍我，不发文字。');
  assert.equal(f.requests.length,1);assert.equal(run.status,'completed');assert.equal(m.status,'sent');
  assert.equal(delivered.length,1);assert.equal(delivered[0].meta.kind,'pat');
  assert.equal(exec.history[m.id].blocks[0].assistant.content,null);
});
test('真实发圈工具已经落库，之后回复原话照常发出且保留动态与成对回执',async t=>{
  const post=tool('post_moment',{text:'今天窗台的小薄荷又长出了两片新叶子。'});
  const f=setup(t,[{content:null,tool_calls:[post]},{content:replay}]);
  const {m,run,exec,delivered}=await f.send('帮我发条关于薄荷的动态');
  assert.equal(f.requests.length,2);assert.equal(run.status,'completed');assert.equal(m.status,'sent');
  assert.equal(f.s.moments.filter(row=>row.content.includes('窗台的小薄荷')).length,1);
  assert.equal(exec.history[m.id].blocks[0].results[0].tool_call_id,post.id);
  assert.equal(delivered.length,1);assert.equal(delivered[0].content,replay);
});
test('语音工具重说旧话不再被拦截，原样合成并送达',async t=>{
  const expectedTts=require('../lib/engine/modules/voice.cjs').prepareSpeech(replay).ttsText;
  const f=setup(t,[{content:null,tool_calls:[tool('send_voice',{text:replay})]}],'on');
  const {m,run,delivered}=await f.send('给我念一遍');
  assert.equal(f.requests.length,1);assert.equal(m.status,'sent');assert.equal(run.status,'completed');
  assert.deepEqual(f.spoken,[expectedTts]);assert.deepEqual(delivered.map(row=>[row.type,row.content]),[['voice',replay]]);
});
test('语音合成失败只投递一次原话，结果反馈回复原样送达',async t=>{
  const f=setup(t,[{content:null,tool_calls:[tool('send_voice',{text:'要试着发这条语音。'})]},{content:replay}],'on');
  let calls=0;t.mock.method(Providers,'speak',async()=>{calls++;throw Error('本地模拟失败');});
  const {run,delivered}=await f.send();
  const end=Date.now()+3000;
  while(!run.feedbackFinished){assert.ok(Date.now()<end,'反馈未完成');await wait(5);}
  assert.equal(f.requests.length,2);assert.equal(calls,1);assert.equal(run.status,'completed');
  assert.deepEqual(delivered.filter(m=>m.sender==='assistant').map(m=>[m.type,m.content,m.meta?.degradedFromVoice]),[
    ['text','要试着发这条语音。',true],
    ['text',replay,undefined]
  ]);
});
