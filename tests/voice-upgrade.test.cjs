// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const Voice=require('../lib/engine/modules/voice.cjs'),A=require('../lib/engine/actions.cjs');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Providers=require('../lib/providers.cjs');
const audio='data:audio/wav;base64,UklGRg==';
const sample='（小声）*摸摸头*【动作】看www.example.com 好啦，别难过了。';
function setup(template='openai',model='test-tts'){
  const s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'小雨',voiceMode:'only_tool',voiceId:'test'});
  s.settings.ai={sources:[{id:'local',template,baseUrl:'http://127.0.0.1:1/v1',key:'test'}],
    models:[{id:'tts',sourceId:'local',model,kind:'tts',voice:'test',extraBody:{},capabilities:[]}],assign:{tts:'tts',chatFallbacks:[]}};
  return {s,r:s.roles[0],ctx:{getState:()=>s,roleId:s.roles[0].id,mutate:fn=>({value:fn(s)})}};
}
test('动作与网址不进手动朗读和适配器，保留编号、算式、插话和加粗',()=>{
  for(const clean of [Voice.cleanSpeechText,Voice.synthesisText]){
    assert.equal(clean(sample),'看 好啦，别难过了。');
    assert.equal(clean('（轻声）(whisper)(sigh)【动作：摸头】*低头笑*[笑][停顿]**重点**(1)（明天下午）2+(3+4) example.com/path'),'重点(1)（明天下午）2+(3+4)');
    assert.equal(clean('（叹气）*摸摸头* https://example.com'),'');
  }
});
test('仅传好友显式指定的情绪，不再从括号动作猜测情绪',async t=>{
  const {ctx}=setup(),calls=[];
  t.mock.method(Providers,'speak',async(s,text,options)=>{calls.push([text,options.emotion]);return audio;});
  for(const [text,emotion,want] of [[sample,'',''],['（冷笑一声）好','',''],['（哽咽）好','',''],['*轻笑*好','',''],['（恼火）好','',''],['（一愣）好','',''],['（小声）好','happy','happy']]){
    await A.execute('send_voice',{text,emotion},ctx);
    assert.deepEqual(calls.at(-1),[text===sample?'看 好啦，别难过了。':'好',want]);
  }
});
test('只有 MiniMax 2.8 允许气口和句间短停顿，显示稿永远隐藏',async t=>{
  const raw='你(laughs)(chuckle)(sighs)(breath)(emm)(crying)好<#0.35#>呀';
  const calls=[];t.mock.method(Providers,'speak',async(s,text)=>{calls.push(text);return audio;});
  for(const [template,model,allow] of [['minimax','speech-2.8-hd',true],['minimax','speech-2.8-turbo-preview',true],
    ...['01','02','2.5','2.6'].map(v=>['minimax','speech-'+v+'-hd']),['openai','speech-2.8-hd'],['qwen','qwen-tts']]){
    const {s,ctx}=setup(template,model);
    await A.execute('send_voice',{text:raw},ctx);
    assert.equal(calls.at(-1),allow?raw:'你好呀',model);
    assert.equal(s.messages.at(-1).meta.transcript,'你好呀');
  }
  const model={sourceTemplate:'minimax',model:'speech-2.8-hd-preview'};
  for(const tag of ['0.3','0.50','2.0','2','0.29','2.1','0.345','-1','abc']){
    const pause='<#'+tag+'#>';
    assert.equal(Voice.synthesisText('甲'+pause+'乙',{model}),['0.3','0.50','2.0','2'].includes(tag)?'甲'+pause+'乙':'甲乙');
  }
  assert.equal(Voice.synthesisText('<#1#>甲<#1#><#1#>乙<#1#>',{model}),'甲乙');
  assert.equal(Voice.synthesisText('(laughs)<#1#>',{model}),'');
});
test('千问 600 字边界在发请求前收口，其他模型仍为 1000',async t=>{
  const speak=t.mock.method(Providers,'speak',async()=>audio);
  for(const [template,model,n] of [['qwen','qwen-tts',600],['openai','test-tts',1000]]){
    const {ctx}=setup(template,model);
    for(const length of [n,n+1])assert.equal((await A.execute('send_voice',{text:'字'.repeat(length)},ctx)).delivered,length===n?'voice':'text');
  }
  assert.equal(speak.mock.callCount(),2);
});
test('明确的语音调用不因对话中出现否定词、忙碌或旧情绪模式被改成文字',async t=>{
  const {s,r,ctx}=setup();
  t.mock.method(Providers,'speak',async()=>audio);
  const denied=['不要发语音','别发语音','先别发语音','别给我发语音','不方便听语音','开会别发语音','打字别发语音','只打字'];
  for(const userText of denied)assert.equal((await A.execute('send_voice',{text:'好的'}, {...ctx,userText})).delivered,'voice',userText);
  assert.equal((await A.execute('send_voice',{text:'好'}, {...ctx,userText:'别不发语音'})).delivered,'voice');
  t.mock.method(R.get('schedule'),'currentState',()=>({phone:'glance',activity:'开会'}));
  assert.equal((await A.execute('send_voice',{text:'好'},ctx)).delivered,'voice');
  r.voiceMode='emotional';
  for(const userText of denied)assert.equal((await sendVoice(s,r,{text:'抱抱',userText})).type,'voice');
  assert.equal((await sendVoice(s,r,{text:'抱抱',userText:'在吗'})).type,'voice');
  for(const userText of ['发条语音','发一条语音','念给我听','读给我听','说给我听','语音回复']){
    assert.equal((await sendVoice(s,r,{text:'（轻声）下雨了。',userText}))?.type,'voice');
    assert.equal(Providers.speak.mock.calls.at(-1).arguments[2].emotion,'');
  }
});
async function until(check){const start=Date.now();while(!check()){assert.ok(Date.now()-start<4000,'等待回复超时');await wait(5);}}
function runtime(t,{hold=0,busy=false,tracked=false,cancelOnNewMessage=false,chooseVoice=true}={}){
  const {s,r}=setup(),config={id:'chat',capabilities:['text','tool_use'],maxContextTokens:128000};
  s.settings.ai.models.push({...config,kind:'chat',sourceId:'local',model:'fixture-chat'});s.settings.ai.assign.chat='chat';
  R.apply(s,'segments',{minSeconds:0,maxSeconds:0});
  R.apply(s,'waiting',{idleSeconds:.001,maxWaitSeconds:1,cancelOnNewMessage});
  if(busy)t.mock.method(R.get('schedule'),'currentState',()=>({phone:'glance',activity:'开会'}));
  let count=0;
  const gate=Promise.withResolvers();
  t.mock.method(Providers,'speak',async()=>++count===hold?gate.promise:audio);
  t.mock.method(Providers,'understandVoice',async()=>({text:'别给我发语音'}));
  const offers=[],sent=[],pauses=[];
  const modelApi={resolve:()=>config,async call(state,req){
    await req.prepareMessages(config,req.messages);req.beforeRequest?.();
    const offered=req.tools.some(t=>t.function.name==='send_voice');offers.push(offered);
    const message=chooseVoice&&offered&&offers.length===1?{content:hold?null:'先看看窗外。',tool_calls:['明天下雨。','记得带伞。'].map((text,i)=>({id:'v'+i,type:'function',function:{name:'send_voice',arguments:JSON.stringify({text})}}))}:{content:'知道啦。'};
    return {message,model:config,modelId:'chat'};
  }};
  const app=require('../lib/engine/runtime.cjs').create({getState:()=>structuredClone(s),mutate:fn=>{
    const before=s.messages.length,value=fn(s);
    for(const m of s.messages.slice(before))if(m.sender==='assistant')sent.push({...m,at:Date.now()});
    return {value,state:structuredClone(s)};
  },modelApi,demoModel:true,
    generations:tracked?{active:id=>({run_id:'run-'+id}),begin:()=>({close(){}})}:undefined,
    voiceDelay:()=>{pauses.push(Date.now());return 1;}});
  t.after(()=>app.close());
  function send(text){const m=S.message(s,r,'user',text,text?'text':'voice',{status:'pending',meta:text?{}:{audio,durationMs:1000}});app.enqueue(r.id,m.id);return m.id;}
  return {app,send,offers,sent,pauses,release:()=>gate.resolve(audio),done:()=>until(()=>!app.isBusy(r.id)),r};
}
test('忙碌时仍提供语音工具，由角色决定用不用',async t=>{
  const f=runtime(t,{busy:true});f.send('在吗');await f.done();assert.ok(f.offers.length&&f.offers.every(Boolean));
});
for(const [text,busy] of [['开会别发语音',false],['',false],['别发语音',true]])test('提供语音工具，模型可以按要求只打字 '+(text||'本轮语音转写'),async t=>{
  const f=runtime(t,{busy,chooseVoice:false});f.send(text);await f.done();assert.deepEqual(f.offers,[true]);assert.equal(f.sent.at(-1).content,'知道啦。');assert.equal(Providers.speak.mock.callCount(),0);
});
test('独立文字与两条语音直接送达，成功后不再向模型索要确认',async t=>{
  const f=runtime(t,{busy:true});f.send('发条语音');await f.done();
  assert.deepEqual(f.sent.map(m=>[m.type,m.content]),[['text','先看看窗外。'],['voice','明天下雨。'],['voice','记得带伞。']]);
  assert.equal(f.pauses.length,0);assert.equal(f.offers.length,1);
  for(const m of f.sent.slice(1))assert.equal(m.meta.voiceUnread,true);
});
for(const hold of [1,2])for(const cancel of [false,true])test('合成第'+hold+'条语音期间'+(cancel?'取消':'插话')+'不补发',async t=>{
  const f=runtime(t,{hold,tracked:true,cancelOnNewMessage:true}),id=f.send('发条语音');
  try{
    await until(()=>Providers.speak.mock.callCount()===hold);
    assert.equal(f.sent.length,hold-1);
    if(cancel)assert.equal(f.app.cancelGeneration(f.r.id,id),true);else f.send('先别发语音');
  }finally{f.release();}
  await f.done();
  assert.equal(f.sent.filter(m=>m.type==='voice').length,hold-1);
  if(!cancel)assert.equal(f.sent.at(-1).content,'知道啦。');
});

for(const followUp of ['还在吗','先别发语音'])for(const interrupt of [true,false])test('合成时插话遵守重新组织回复设置 '+followUp+' '+interrupt,async t=>{
  const f=runtime(t,{hold:1,cancelOnNewMessage:interrupt});f.send('到哪儿了');
  try{
    await until(()=>Providers.speak.mock.callCount()===1);
    f.send(followUp);
  }finally{f.release();}
  await f.done();
  assert.equal(f.sent.filter(m=>m.type==='voice').length,interrupt?0:2);
  assert.equal(f.sent.at(-1).content,'知道啦。');
});

test('本地 HTTP 检查完整工具到 MiniMax 的语气、气口与停顿报文',async t=>{
  const bodies=[],mp3=require('node:fs').readFileSync(require.resolve('../scripts/demo-assets/tone.mp3'));
  const server=require('node:http').createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    bodies.push(JSON.parse(Buffer.concat(chunks)));
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({base_resp:{status_code:0},data:{audio:mp3.toString('hex')}}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const before=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{
    if(before===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=before;
    await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
  });
  const {s,ctx}=setup('minimax','speech-2.8-hd');
  s.settings.ai.sources[0].baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
  for(const version of ['2.8','2.6']){
    s.settings.ai.models[0].model='speech-'+version+'-hd';
    const result=await A.execute('send_voice',{text:sample+'(breath)我在<#0.45#>这里。'},{...ctx,demoModel:true});
    assert.equal(result.delivered,'voice');
    assert.equal(bodies.at(-1).voice_setting.emotion,undefined);
    assert.equal(bodies.at(-1).text,'看 好啦，别难过了。'+(version==='2.8'?'(breath)我在<#0.45#>这里。':'我在这里。'));
    assert.equal(s.messages.at(-1).meta.voiceUnread,true);
    assert.doesNotMatch(s.messages.at(-1).meta.transcript,/breath|<#|摸摸头|小声/);
    const withEmotion=await A.execute('send_voice',{text:sample+'(breath)我在<#0.45#>这里。',emotion:'温柔'},{...ctx,demoModel:true});
    assert.equal(withEmotion.delivered,'voice');
    assert.equal(bodies.at(-1).voice_setting.emotion,'calm');
    assert.doesNotMatch(s.messages.at(-1).meta.transcript,/温柔|breath|<#|摸摸头|小声/);
  }
});
test('旧情绪模式不替角色按日程决定，空稿不发',async t=>{
  const {s,r,ctx}=setup(),now=Date.parse('2026-12-21T12:00:00Z');
  s.settings.timezone='UTC';
  const slot={start:'00:00',end:'23:59',phone:'free',activity:'上课',restType:'none'};
  s.engine.data.schedule.days={[r.id]:{day:'2026-12-21',slots:[slot]}};
  s.engine.data.schedule.roleSettings={[r.id]:{enabled:false}};
  t.mock.method(Providers,'speak',async()=>audio);r.voiceMode='emotional';
  const spoken=async(userText='')=>(await sendVoice(s,r,{text:'抱抱',userText,now})).type==='voice';
  assert.equal(await spoken(),true);
  s.engine.data.schedule.roleSettings[r.id].enabled=true;
  assert.equal(await spoken(),true);
  slot.activity='开会';assert.equal(await spoken('读给我听'),true);
  slot.activity='工作';slot.phone='glance';assert.equal(await spoken(),true);
  r.voiceMode='on';
  const speak=t.mock.method(Providers,'speak',async()=>audio);
  await assert.rejects(A.execute('send_voice',{text:'（小声）*摸摸头*【动作】'},ctx),/不能为空/);
  assert.equal(speak.mock.callCount(),0);
});

test('未听标记仅随原消息保存，删除或清空后无残留',async t=>{
  const {s,r,ctx}=setup();t.mock.method(Providers,'speak',async()=>audio);
  const {messageId}=await A.execute('send_voice',{text:'早安'},ctx);
  assert.equal(s.messages.at(-1).meta.voiceUnread,true);
  S.apply(s,'message.delete',{id:messageId,roleId:r.id});
  assert.equal(s.messages.some(m=>m.id===messageId),false);
  await A.execute('send_voice',{text:'午安'},ctx);
  S.apply(s,'conversation.clear',{roleId:r.id});
  assert.equal(JSON.stringify(s).includes('voiceUnread'),false);
});

const refusals=['别念给我听','不要念给我听','不用读给我听','先别读出来','别读出来','别念','不用读','先别给我念','不用再读给我听'];
for(const busy of [false,true]){
  test('拒读不改变可用工具，模型自行发文字 busy='+busy,async t=>{
    const f=runtime(t,{busy,chooseVoice:false});
    for(const text of refusals){
      f.send(text);await f.done();assert.equal(f.offers.at(-1),true,text);
    }
    assert.equal(Providers.speak.mock.callCount(),0);
    assert.ok(f.sent.every(m=>m.type==='text'));
    for(const text of ['念给我听','读给我听','发条语音']){
      f.send(text);await f.done();assert.equal(f.offers.at(-1),true,text);
    }
  });
  test('引用拒读原话后改口，工具执行与情绪模式均保留语音 busy='+busy,async t=>{
    const {s,r,ctx}=setup(),speak=t.mock.method(Providers,'speak',async()=>audio);
    t.mock.method(R.get('schedule'),'currentState',()=>busy?{activity:'开会',phone:'glance'}:null);
    for(const previous of refusals){
      const userText=`刚才说“${previous}”，现在方便了，念给我听吧。`;
      r.voiceMode='only_tool';
      assert.equal((await A.execute('send_voice',{text:'抱抱你'}, {...ctx,userText})).delivered,'voice',userText);
      r.voiceMode='emotional';
      assert.equal((await sendVoice(s,r,{userText,text:'抱抱你'})).type,'voice',userText);
    }
    assert.equal(speak.mock.callCount(),refusals.length*2);
    for(const userText of ['念给我听','读给我听','发条语音']){
      r.voiceMode='only_tool';
      assert.equal((await A.execute('send_voice',{text:'好'}, {...ctx,userText})).delivered,'voice');
      r.voiceMode='emotional';
      assert.equal((await sendVoice(s,r,{userText,text:'好'}))?.type,'voice');
    }
  });
}
test('数字间的乘号不与星号动作混淆',()=>{
  assert.equal(Voice.prepareSpeech('2*3=6，*低头笑*好').displayText,'2*3=6，好');
  for(const clean of [Voice.cleanSpeechText,Voice.synthesisText]){
    assert.equal(clean('2*3=6，*低头笑*和**重点**'),'2*3=6，和重点');
    assert.equal(clean('2*3*4=24，*摸摸头*好'),'2*3*4=24，好');
  }
});
