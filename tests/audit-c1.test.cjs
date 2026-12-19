// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises'),http=require('node:http');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Chat=require('../lib/routes/chat.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const AI=require('../lib/providers.cjs'),Voice=require('../lib/engine/modules/voice.cjs');
const Stream=require('../lib/provider-chat-stream.cjs'),Audio=require('../lib/provider-audio.cjs');
const Response=require('../lib/engine/response.cjs');
const wav=require('node:fs').readFileSync(require.resolve('../lib/engine/assets/model-test.wav'));
const audio='data:audio/wav;base64,'+wav.toString('base64');
const until=async predicate=>{
  const deadline=Date.now()+5000;
  while(!predicate()){assert.ok(Date.now()<deadline,'等待隔离任务超时');await delay(5);}
};
async function upstream(t,handle){
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    handle(req,res,JSON.parse(Buffer.concat(chunks)));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  });
  return {baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'test',model:'local',timeoutSeconds:3};
}
function fixture(t,{origin='https://example.invalid',idleSeconds=0}={}){
  const s=S.initial();S.apply(s,'role.save',{name:'小白',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const r=s.roles[0];R.ensure(s);R.get('schedule').saveSettings(s,r.id,{enabled:false});
  R.apply(s,'memory',{enabled:false});R.apply(s,'segments',{enabled:false});
  R.apply(s,'waiting',{enabled:true,cancelOnNewMessage:true,idleSeconds,maxWaitSeconds:1});
  const models=['chat','tts','stt'].map(kind=>({id:kind,sourceId:'local',kind,model:'local-'+kind,enabled:true,capabilities:kind==='chat'?['text']:[],maxContextTokens:128000,extraBody:{}}));
  s.settings.ai={sources:[{id:'local',name:'隔离',baseUrl:origin,key:'test'}],models,assign:{chat:'chat',tts:'tts',voiceUnderstanding:'stt',stt:'stt'}};
  const read=()=>structuredClone(s),mutate=fn=>({value:fn(s),state:read()}),requests=[];
  const runtime=Runtime.create({getState:read,mutate,modelApi:{resolve:()=>models[0],call:async(_,req)=>{
    requests.push(await req.prepareMessages(models[0],req.messages));
    return {model:models[0],modelId:'chat',message:{content:'知道了。'}};
  }}});
  t.after(()=>runtime.close());
  const services={read,readMeta:read,mutate,runtime,options:{},inFlight:0,backgroundInFlight:0,
    messageStore:{byId:id=>read().messages.find(m=>m.id===id)},rate(){},
    stateResponse:(req,read,extra)=>extra,json:(_,status,body)=>body};
  const routes=Chat.create(services);
  const send=(type='voice',text='')=>{
    const msg=S.message(s,r,'user',text,type,{status:'pending',...(type==='voice'?{meta:{audio,durationMs:1000}}:{})});
    runtime.enqueue(r.id,msg.id);return msg;
  };
  return {s,r,runtime,requests,services,send,
    manual:m=>routes.postVoiceTranscribe({},null,'local',{messageId:m.id}),
    speak:m=>routes.postVoiceSpeak({},null,'local',{messageId:m.id}),
    idle:()=>until(()=>!runtime.isBusy(r.id)&&!runtime.active)};
}
function blocked(t){
  const gate=Promise.withResolvers(),calls=[];
  t.mock.method(AI,'understandVoice',async(s,src,{signal})=>{
    calls.push({signal,src});await gate.promise;
    return {text:'识别原话',contentEmotion:'惊喜',voiceEmotion:'平静'};
  });
  t.after(gate.resolve);
  return {calls,release:gate.resolve};
}
test('C1 F-25 补发文字并从两端手动转写，一段录音只调用一次，聊天拿到原文与情绪',async t=>{
  const f=fixture(t),b=blocked(t),m=f.send();await until(()=>b.calls.length);
  const a=f.manual(m),other=f.manual(m);f.send('text','补充一点');
  await delay(50);b.release();
  assert.deepEqual((await Promise.all([a,other])).map(x=>x.text),['识别原话','识别原话']);
  await f.idle();
  assert.equal(b.calls.length,1);assert.equal(f.requests.length,1);
  const content=f.requests[0].at(-1).content;
  assert.match(content,/识别原话（语音）[\s\S]*内容情绪：惊喜[\s\S]*声音情绪：平静[\s\S]*补充一点/);
  assert.equal(m.status,'sent');assert.equal(m.content,'识别原话');assert.equal(m.meta.voiceEmotion,'平静');
  assert.equal((await f.manual(m)).text,'识别原话');assert.equal(b.calls.length,1);assert.equal(f.services.inFlight,0);
});
test('C1 F-25 重组等待期间先返回识别，下一轮复用已提交结果',async t=>{
  const f=fixture(t,{idleSeconds:.15}),b=blocked(t),m=f.send();await until(()=>b.calls.length);
  f.send('text','稍等');b.release();await f.idle();
  assert.equal(b.calls.length,1);assert.equal(m.status,'sent');assert.equal(f.requests.length,1);
});
test('C1 F-25 补发后的等待期识别失败，不自动重发录音，用户显式重试仍可转写',async t=>{
  const f=fixture(t,{idleSeconds:.15}),gate=Promise.withResolvers();let calls=0;
  t.mock.method(AI,'understandVoice',async()=>{
    calls++;await gate.promise;
    if(calls===1)throw Object.assign(new Error('已提交断线'),{code:'PROVIDER_NETWORK',resultUnknown:true});
    return {text:'重试成功'};
  });
  const m=f.send();await until(()=>calls===1);f.send('text','再补一句');gate.resolve();
  await f.idle();assert.equal(calls,1);assert.equal(m.status,'error');assert.equal(m.error,'网络连接失败');
  assert.equal(f.requests.length,1);assert.equal((await f.manual(m)).text,'重试成功');assert.equal(calls,2);
});
test('C1 F-25 手动先发起，聊天和设置变更后再次转写仍复用同一段录音',async t=>{
  const f=fixture(t,{idleSeconds:.1}),b=blocked(t),m=f.send(),first=f.manual(m);
  await until(()=>f.runtime.active>0);b.release();
  assert.equal((await first).text,'识别原话');await f.idle();assert.equal(b.calls.length,1);
  assert.equal(f.services.inFlight,0);assert.equal(m.status,'sent');
  const n=S.message(f.s,f.r,'user','','voice',{meta:{audio}});
  const active=f.manual(n);f.s.settings.ai.models.find(x=>x.kind==='stt').model='已替换';
  const reused=f.manual(n);
  assert.deepEqual((await Promise.all([active,reused])).map(x=>x.text),['识别原话','识别原话']);
  assert.equal(n.meta.transcript,'识别原话');assert.equal(b.calls.length,2);
  assert.equal((await f.manual(n)).text,'识别原话');assert.equal(b.calls.length,2);
});
test('C1 F-25 取消、撤回均丢弃无视取消信号的迟到识别，也不污染手动转写',async t=>{
  const b=blocked(t),a=fixture(t),c=fixture(t);
  const m=a.send(),n=c.send();await until(()=>b.calls.length===2);
  const results=Promise.allSettled([a.manual(m),c.manual(n)]);
  a.runtime.cancel(a.r.id);
  n.type='text';n.sender='system';n.meta={kind:'recalled'};n.content='你撤回了一条消息';n.status='sent';
  c.runtime.cancelPhotosForMessages([n.id]);b.release();
  await Promise.all([a.idle(),c.idle()]);const settled=await results;
  assert.ok(settled.every(x=>x.status==='rejected'));assert.equal(b.calls.length,2);
  assert.ok(b.calls.every(c=>c.signal.aborted));assert.equal(m.meta.transcript,undefined);assert.equal(n.meta.transcript,undefined);
  assert.equal(n.status,'sent');assert.equal(n.content,'你撤回了一条消息');assert.equal(a.requests.length+c.requests.length,0);
});
test('C1 F-25 同编号不同实例、同消息替换录音不能串用旧识别',async t=>{
  const a=fixture(t),b=fixture(t),calls=[];
  t.mock.method(AI,'understandVoice',async(s,src)=>{
    const gate=Promise.withResolvers();calls.push(gate);await gate.promise;return {text:src===audio?'原录音':'新录音'};
  });
  const m=S.message(a.s,a.r,'user','','voice',{meta:{audio}}),n=structuredClone(m);n.roleId=b.r.id;b.s.messages.push(n);
  const old=Promise.allSettled([a.manual(m)]),other=b.manual(n);
  m.meta.audio='data:audio/wav;base64,QUJDRA==';
  const fresh=Promise.allSettled([a.manual(m)]);await delay(5);for(const gate of calls)gate.resolve();
  assert.equal((await old)[0].status,'rejected');assert.equal((await other).text,'原录音');
  assert.equal((await fresh)[0].value?.text,'新录音');assert.equal(m.meta.transcript,'新录音');assert.equal(calls.length,3);
});
test('C1 F-25 保留待发状态的明确取消终止所有识别，替代轮可重新识别',async t=>{
  const f=fixture(t),jobs=[];
  t.mock.method(AI,'understandVoice',async(_state,_input,{signal})=>{
    jobs.push(signal);
    if(jobs.length<=2)await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    return {text:'恢复后的转写'};
  });
  const first=f.send(),second=f.send();await until(()=>jobs.length===2);
  f.runtime.cancel(f.r.id,{keepPending:true});await f.idle();
  assert.ok(jobs.every(signal=>signal.aborted));assert.equal(first.status,'pending');assert.equal(second.status,'pending');
  assert.equal(f.requests.length,0);
  f.runtime.enqueue(f.r.id,first.id);f.runtime.enqueue(f.r.id,second.id);await f.idle();assert.equal(jobs.length,4);assert.equal(f.requests.length,1);
  assert.equal(first.content,'恢复后的转写');assert.equal(second.content,'恢复后的转写');
});
test('C1 F-26 手动朗读上限前后、完整尾字与并发请求，超长不请求也不缓存',async t=>{
  const sent=[];
  const source=await upstream(t,(_req,res,body)=>{sent.push(body.input);res.setHeader('Content-Type','audio/wav');res.end(wav);});
  const f=fixture(t,{origin:source.baseUrl});
  for(const length of [7999,8000,8001,8505]){
    const content='念'.repeat(length-5)+'最后几个字',m=S.message(f.s,f.r,'assistant',content);
    const before=sent.length;
    const replies=await Promise.allSettled([f.speak(m),f.speak(m)]);
    if(length<=8000){
      assert.ok(replies.every(r=>r.status==='fulfilled'));assert.equal(sent.length,before+1);
      assert.equal(sent.at(-1).length,length);assert.ok(sent.at(-1).endsWith('最后几个字'));
      assert.equal((await f.speak(m)).audio,m.meta.audio);assert.equal(sent.length,before+1);
    }else{
      for(const reply of replies){assert.equal(reply.status,'rejected');assert.match(reply.reason.message,/8000/);}
      assert.equal(sent.length,before);assert.equal(m.meta?.audio,undefined);
      await assert.rejects(AI.speak(f.s,content),/8000/);assert.equal(sent.length,before);
    }
  }
  assert.equal(f.services.inFlight,0);
});
test('C1 F-26 历史超长兼容缓存不再当成完整音频返回，保留旧档及有效短缓存',async t=>{
  const f=fixture(t);let calls=0;
  t.mock.method(AI,'speak',async()=>{calls++;return audio;});
  const m=S.message(f.s,f.r,'assistant','旧'.repeat(8505),'text',{meta:{audio}});
  await assert.rejects(f.speak(m),/8000/);assert.equal(m.meta.audio,audio);
  const valid=S.message(f.s,f.r,'assistant','短文本','text',{meta:{audio}});
  assert.equal((await f.speak(valid)).audio,audio);assert.equal(calls,0);
  const missing='/api/media/'+'a'.repeat(64)+'.wav';
  m.meta.audio=missing;
  await assert.rejects(Chat.create(f.services).postVoiceSpeak({},null,'local',{messageId:m.id,repairAudio:missing}),/8000/);
  assert.equal(m.meta.audio,missing);assert.equal(calls,0);
});
test('C1 F-26 上限只约束兼容接口，原生合成与清洗后合规的正文保持原样',async t=>{
  const f=fixture(t),sent=[];
  t.mock.method(require('../lib/provider-native.cjs'),'speak',async(_model,input)=>{sent.push(input);return audio;});
  f.s.settings.ai.sources[0].template='minimax';
  f.s.settings.ai.models.find(m=>m.kind==='tts').voice='fixture';
  const content='播'.repeat(8500)+'结尾',m=S.message(f.s,f.r,'assistant',content);
  assert.equal((await f.speak(m)).audio,audio);assert.deepEqual(sent,[content]);
  const clean='读'.repeat(8000),trimmed=S.message(f.s,f.r,'assistant','[轻笑]'+clean);
  f.s.settings.ai.sources[0].template='custom';
  t.mock.method(AI,'speak',async(_state,text)=>{sent.push(text);return audio;});
  assert.equal((await f.speak(trimmed)).audio,audio);assert.equal(sent.at(-1),clean);
});
const frame=(delta,end)=>'data: '+JSON.stringify({choices:[{index:0,delta,...(end?{finish_reason:end}:{})}]})+'\n\n';
const done='data: [DONE]\n\n';
test('C1 F-62 非流式保持完整包，强制事件流和伪装事件流沿用格式错误提示，不交付残包',async t=>{
  let mode='json',calls=0;
  const source=await upstream(t,(_req,res,body)=>{
    calls++;assert.equal(body.stream,false);
    res.setHeader('Content-Type',mode==='event'?'text/event-stream; charset=utf-8':'application/json');
    if(mode==='json')return res.end(JSON.stringify({choices:[{message:{content:'完整正文'}}]}));
    res.end((mode==='wrong-header'?'\uFEFF: heartbeat\r\n\r\nid: 1\r\nevent: message\r\n':'')+frame({content:'未完成正文'})+(mode==='event'?done:''));
  });
  const events=[],ask=()=>AI.request(source,'/chat/completions',{body:{stream:false},onStreamEvent:e=>events.push(e)});
  assert.equal((await ask()).choices[0].message.content,'完整正文');
  for(mode of ['event','wrong-header'])await assert.rejects(ask(),error=>{
    assert.equal(error.message,'模型返回格式无效，请检查服务地址，勿填网页首页');
    assert.equal(AI.friendlyUpstreamReason(error),error.message);
    assert.equal(error.unexpectedStream,true);assert.equal(error.resultUnknown,true);return true;
  });
  assert.equal(calls,3);assert.deepEqual(events,[]);
});
test('C1 F-62 后台流式只投递完整结果，正常完成不切备用',async t=>{
  const seen=[];
  const source=await upstream(t,(_req,res,body)=>{
    seen.push([body.model,body.stream]);res.setHeader('Content-Type','text/event-stream');
    res.write(frame({content:'首段'}));res.end(frame({content:'末段'},'stop')+done);
  });
  const {s}=fixture(t,{origin:source.baseUrl}),ai=s.settings.ai;
  ai.models.push({...ai.models[0],id:'backup',model:'backup-chat'});
  ai.assign.chatFallbacks=['backup'];
  const result=await require('../lib/engine/models.cjs').call(s,{messages:[{role:'user',content:'你好'}]});
  assert.equal(result.message.content,'首段末段');
  assert.deepEqual(seen,[['local-chat',true]]);
});
test('C1 F-62 流式别名衔接不覆盖早先片段，重复字段不重复，普通正文及签名完整',()=>{
  const stream=Stream.create();
  for(const chunk of [frame({thinking:'甲'}),frame({reasoning_content:'乙'}),frame({thinking:'丙',reasoning_content:'丙'}),
    frame({content:[{type:'thinking',thinking:'丁',signature:'signed'},{type:'text',text:'答'}]}),frame({},'stop'),done])stream.feed(Buffer.from(chunk));
  const message=stream.finish().choices[0].message;
  assert.equal(message.reasoning_content,'甲乙丙丁');assert.equal(message.content[0].signature,'signed');
  assert.equal(Response.visibleText(message),'答');
  const cut=Stream.create();cut.feed(Buffer.from(frame({content:'不完整'})));assert.throws(()=>cut.finish(),/完整/);
});
test('C1 F-62 分片的厂商标记只报告所处阶段，结束前不误报书写',()=>{
  for(const hidden of ['[think]草稿[/think]','【思考】草稿【/思考】','&lt;think&gt;草稿&lt;/think&gt;','<|begin_of_thinking|>草稿<|end_of_thinking|>',
    '<｜begin▁of▁thought｜>草稿<｜end▁of▁thought｜>','<unused94>thought\n草稿<unused95>','<|channel>\nthought\n草稿<channel|>','<|channel|>analysis<|message|>草稿<|end|>']){
    const phases=[],stream=Stream.create({onStreamEvent:Response.streamProgress(s=>phases.push(s))});
    for(const ch of hidden)stream.feed(Buffer.from(frame({content:ch})));
    assert.deepEqual(phases,['reasoning'],hidden);stream.feed(Buffer.from(frame({content:'晚安'})+done));
    assert.deepEqual(phases,['reasoning','writing']);assert.equal(Response.dialogueText(stream.finish().choices[0].message),'晚安');
  }
});
test('C1 F-62 独立详情与签名不混入显式字段，同字段的相同增量保留',()=>{
  const stream=Stream.create(),details=[{type:'reasoning.text',text:'另存摘要',signature:'独立签名'}];
  stream.feed(Buffer.from(frame({thinking:'甲'})+frame({reasoning_content:'甲乙',reasoning_details:details})+
    frame({reasoning_content:'乙'})+frame({content:'回复'},'stop')+done));
  const {message}=stream.finish().choices[0];
  assert.equal(message.reasoning_content,'甲乙乙');assert.deepEqual(message.reasoning_details,details);
  assert.equal(Response.visibleText(message),'回复');
  const reversed=Stream.create();
  reversed.feed(Buffer.from(frame({reasoning_details:details})+frame({thinking:'甲'})+frame({reasoning_content:'乙'})+done));
  const after=reversed.finish().choices[0].message;
  assert.equal(after.reasoning_content,'甲乙');assert.deepEqual(after.reasoning_details,details);
});
test('C1 F-62 音频事件流兼容正文数组、用量与完整包，推理和断流不输出',()=>{
  const raw=frame({reasoning_content:'不要显示',content:[{type:'text',text:'原'},{type:'text',text:'隐藏',thought:true}]})+
    frame({content:[{type:'output_text',text:'话'}]})+'data: {"choices":[],"usage":{"total_tokens":9}}\n\n';
  const value=Audio.parseSSE(raw+done);assert.equal(value.choices[0].message.content,'原话');
  assert.equal(value.usage.total_tokens,9);assert.doesNotMatch(JSON.stringify(value),/不要显示|隐藏/);
  assert.throws(()=>Audio.parseSSE(frame({content:'残片'})),{code:'PROVIDER_RESPONSE'});
  assert.throws(()=>Audio.parseSSE(frame({content:'残片'},'length')+done),{code:'PROVIDER_RESPONSE'});
  assert.throws(()=>Audio.parseSSE(Buffer.concat([Buffer.from(frame({content:'未完'})),Buffer.from([0xe4,0xbd])])),{code:'PROVIDER_RESPONSE'});
  assert.throws(()=>Audio.parseSSE('{"choices":[{"message":{"content":"半句"},"finish_reason":"length"}]}'),{code:'PROVIDER_RESPONSE'});
  assert.equal(Audio.parseSSE(frame({content:'完整'},'stop')).choices[0].message.content,'完整');
  assert.equal(Audio.parseSSE('{"choices":[{"message":{"content":"完整包"}}]}').choices[0].message.content,'完整包');
});
test('C1 F-63 朗读比较式与爱心保留，标记与脚本不进入合成，展示与语音标签各自独立',()=>{
  for(const raw of ['a < b 且 c > d，爱你 <3','a<b 且 c>d','x<2，y>8','我把 <礼物> 留在这里']){
    const result=Voice.prepareSpeech(raw);assert.equal(result.displayText,raw);assert.equal(result.ttsText,raw);
  }
  const raw='[轻笑]听我说<break time="2s"/>这里<b>很好</b><script>忽略脚本</script>。';
  const result=Voice.prepareSpeech(raw);
  assert.equal(result.displayText,raw.slice(4));assert.equal(result.ttsText,'[轻笑]听我说这里很好。');
  assert.equal(Voice.cleanSpeechText(raw),'听我说这里很好。');
  assert.equal(Voice.cleanSpeechText('先看<style>不会念</style>后听<SCRIPT type="text/javascript">也不念</SCRIPT>。'),'先看后听。');
});
