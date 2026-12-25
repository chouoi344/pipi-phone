// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const fs=require('node:fs'),path=require('node:path');
const AI=require('../lib/providers.cjs'),S=require('../lib/state.cjs'),M=require('../lib/engine/models.cjs');
const V=require('../lib/engine/modules/voice.cjs'),R=require('../lib/engine/registry.cjs');
const {testConnection}=require('../lib/engine/model-test.cjs'),Routes=require('../public/model-protocols.js');
const wav=fs.readFileSync(path.join(__dirname,'../lib/engine/assets/model-test.wav')),b64=wav.toString('base64');
const send=(res,data=wav,type='audio/wav')=>{res.setHeader('Content-Type',type);res.end(data);};
const json=(res,obj)=>send(res,JSON.stringify(obj),'application/json');
async function fixture(t,protocol,options={}){
  const calls=[],f={calls,respond:(_,res)=>send(res)};
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks),entry={url:req.url,headers:req.headers,raw,method:req.method,body:req.headers['content-type']==='application/json'?JSON.parse(raw):raw.toString()};
    calls.push(entry);f.respond(entry,res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const host='127.0.0.1:'+server.address().port,old=process.env.PIPI_PROVIDER_HOSTS;
  process.env.PIPI_PROVIDER_HOSTS=host;
  t.after(()=>{server.closeAllConnections();server.close();if(old==null)delete process.env.PIPI_PROVIDER_HOSTS;else process.env.PIPI_PROVIDER_HOSTS=old;});
  const s=S.initial();R.ensure(s);
  const ai=M.sanitize(M.migrate(s)),kind=options.kind||'tts';
  ai.sources.push({id:'local',name:'测试',baseUrl:'http://'+host,key:'fixture',kind});
  ai.models.push({id:'test',sourceId:'local',model:'my-voice-v2',kind,protocol,voice:'zh-CN-ExampleNeural',capabilities:[],timeoutSeconds:45,...options});
  ai.assign[kind]='test';M.save(s,ai);if(kind==='tts')R.apply(s,'voice',{enabled:true});
  const model=s.settings.ai.models[0],source=s.settings.ai.sources.find(x=>x.id==='local');
  return Object.assign(f,{s,source,model,speak:(voice,text='测试合成')=>AI.speak(s,text,{voice})});
}
const paths={'fish-audio':'/v1/tts','gpt-sovits':'/tts','volcengine-tts':'/api/v1/tts',elevenlabs:'/v1/text-to-speech/zh-CN-ExampleNeural','azure-tts':'/cognitiveservices/v1','custom-http':'/voice/read'};
for(const [protocol,endpoint] of Object.entries(paths)){
  const extraBody=protocol==='volcengine-tts'?{app:{appid:'123',cluster:'demo'}}:protocol==='custom-http'?{path:'voice/read',fields:{text:'input',voice:'speaker',model:'name'},speed:1.2}:{};
  test(protocol+' 真实 HTTP 报文、模型默认音色及预览一致',async t=>{
    const f=await fixture(t,protocol,{extraBody});
    if(protocol==='volcengine-tts')f.respond=(_,res)=>json(res,{code:3000,data:b64});
    assert.match(await f.speak(undefined,'你好 & <s>'),/^data:audio\/wav;base64,/);
    const [{url,headers,body,method}]=f.calls;
    assert.equal(url,endpoint);assert.equal(method,'POST');
    assert.equal(Routes.preview({kind:'tts',template:protocol,baseUrl:f.source.baseUrl,voice:f.model.voice,extraBody}).path,url);
    if(protocol==='fish-audio'){
      assert.equal(headers.model,f.model.model);assert.equal(body.reference_id,f.model.voice);
      assert.equal(Routes.audioPath({baseUrl:f.source.baseUrl+'/v1/',voiceProtocol:protocol}),'/tts');
    }
    if(protocol==='volcengine-tts'){
      assert.equal(body.app.appid,'123');assert.equal(body.app.token,'fixture');assert.equal(body.audio.voice_type,f.model.voice);
      assert.equal(body.request.operation,'query');assert.match(body.request.reqid,/^[0-9a-f-]{36}$/);
      f.respond=(_,res)=>send(res);await f.speak();
      assert.notEqual(body.request.reqid,f.calls[1].body.request.reqid);
    }
    if(protocol==='gpt-sovits'){assert.equal(body.ref_audio_path,f.model.voice);assert.equal(body.streaming_mode,false);}
    if(protocol==='elevenlabs'){assert.equal(headers['xi-api-key'],'fixture');assert.equal(body.model_id,f.model.model);}
    if(protocol==='azure-tts'){
      assert.equal(headers['ocp-apim-subscription-key'],'fixture');assert.equal(headers['content-type'],'application/ssml+xml');
      assert.match(body,/name="zh-CN-ExampleNeural"/);assert.match(body,/&amp; &lt;s&gt;/);assert.doesNotMatch(body,/<s>/);
    }
    if(protocol==='custom-http')assert.deepEqual(body,{input:'你好 & <s>',speaker:f.model.voice,name:f.model.model,speed:1.2});
    assert.equal(headers.authorization,['azure-tts','elevenlabs'].includes(protocol)?undefined:protocol==='volcengine-tts'?'Bearer;fixture':'Bearer fixture');
  });
  test(protocol+' 拒绝伪音频、错误 JSON 和空音色',async t=>{
    const f=await fixture(t,protocol,{extraBody});
    f.respond=(_,res)=>send(res,Buffer.from('broken'));
    await assert.rejects(f.speak(),{code:'PROVIDER_RESPONSE'});
    f.respond=(_,res)=>json(res,{code:401,error:'denied'});
    await assert.rejects(f.speak(),/失败|令牌|未授权|权限|密钥/);
    f.model.voice='';await assert.rejects(f.speak(),/默认音色 ID/);
    await assert.rejects(testConnection(f.s,'test'),/默认音色 ID/);assert.equal(f.calls.length,2);
  });
}
test('自定义 HTTP 支持 Base64，拒绝不可信相对路径和字段覆盖',async t=>{
  const f=await fixture(t,'custom-http');
  f.respond=(_,res)=>json(res,{data:{audio:b64}});assert.equal(await f.speak(),'data:audio/wav;base64,'+b64);
  f.respond=(_,res)=>json(res,{audio_base64:'invalid'});await assert.rejects(f.speak(),/Base64/);
  for(const path of ['http://127.0.0.1/x','//other','../tts','/a/../tts','/%2e%2e/tts','/a?x=1','\\evil']){
    f.model.extraBody={path};await assert.rejects(f.speak(),/相对路径/);
  }
  f.model.extraBody={fields:{voice:'text'}};await assert.rejects(f.speak(),/字段/);assert.equal(f.calls.length,2);
});
test('自定义 URL 下载经过公网校验，匿名限量，不跟随 302，拒绝本地地址',async t=>{
  const f=await fixture(t,'custom-http'),request=http.request;
  // Substitute the socket destination only after the normal IP policy and auth selection.
  t.mock.method(http,'request',(url,opts,cb)=>request(url.hostname==='8.8.8.8'?new URL('/cdn',f.source.baseUrl):url,opts,cb));
  let link='http://8.8.8.8/fixture',redirect=false;
  f.respond=({url},res)=>{
    if(url!=='/cdn')return json(res,{audio_url:link});
    if(redirect){res.writeHead(302,{Location:f.source.baseUrl+'/never'});res.end();return;}
    send(res);
  };
  await f.speak();assert.equal(f.calls[1].method,'GET');assert.equal(f.calls[1].headers.authorization,undefined);assert.equal(f.calls[1].headers.cookie,undefined);
  redirect=true;await assert.rejects(f.speak(),{code:'PROVIDER_REDIRECT'});
  for(link of [f.source.baseUrl+'/private','http://10.0.0.5/a','http://169.254.169.254/x'])await assert.rejects(f.speak(),{code:'PROVIDER_SSRF'});
  assert.equal(f.calls.filter(c=>c.method==='GET').length,2);
});
test('GPT-SoVITS 免密需管理员授权，前端不能自行许可',async t=>{
  const f=await fixture(t,'gpt-sovits');Object.assign(f.source,{allowNoKey:true,key:'',noKeyReady:true});
  const allowed=process.env.PIPI_PROVIDER_HOSTS;delete process.env.PIPI_PROVIDER_HOSTS;
  await assert.rejects(f.speak(),{code:'PROVIDER_UNCONFIGURED'});assert.equal(f.calls.length,0);
  process.env.PIPI_PROVIDER_HOSTS=allowed;await f.speak();assert.equal(f.calls[0].headers.authorization,undefined);
});
test('好友音色优先，空值采用默认，兼容模式才补 alloy',async t=>{
  const f=await fixture(t,'openai-speech');
  for(const voiceId of ['friend',' '])await V.previewVoice(f.s,{voiceId},{text:'测试'});
  f.model.voice='';await f.speak();assert.deepEqual(f.calls.map(c=>c.body.voice),['friend','zh-CN-ExampleNeural','alloy']);
});
test('Breeze 仅借音色试听，不写回，不标就绪，默认音色不查列表',async t=>{
  const f=await fixture(t,'breezeblue',{voice:''}),before=structuredClone(f.s);
  f.respond=({url},res)=>url.startsWith('/voices?')?json(res,{voices:[{voice_id:'temporary'}]}):send(res);
  const result=await testConnection(f.s,'test');
  assert.equal(result.usedTemporaryVoice,true);assert.equal(result.temporaryVoiceId,'temporary');assert.equal(result.ready,false);
  assert.equal(result.detail,'仅用临时音色试听成功；正式发语音前请先填写默认音色 ID');assert.deepEqual(f.s,before);assert.equal(V.canSend(f.s,{}),false);
  f.model.voice='saved';const ready=await testConnection(f.s,'test');assert.equal(ready.usedTemporaryVoice,false);assert.equal(ready.voiceId,'saved');assert.equal(ready.ready,true);assert.equal(f.calls.length,3);
});
test('BreezeBlue 别名配置 45 秒，情绪语音真实等待 13 秒成功',async t=>{
  const f=await fixture(t,'breezeblue');f.respond=(_,res)=>setTimeout(()=>send(res),13000);
  S.apply(f.s,'role.save',{name:'隔离音色',voiceMode:'emotional'});
  const started=Date.now(),answer=await sendVoice(f.s,f.s.roles[0],{text:'哈哈，太好了！'});
  assert.equal(answer?.type,'voice');assert.ok(Date.now()-started>=12900);assert.equal(f.calls.length,1);
});
test('WebM 大小写与空格 codecs 经统一校验和真实 multipart 转写',async t=>{
  const f=await fixture(t,'transcription',{kind:'stt'});f.respond=(_,res)=>json(res,{text:'测试'});
  for(const header of ['data:audio/webm; codecs=opus;base64,','DATA:AUDIO/WEBM; CODECS=OPUS;BASE64,']){
    const src=header+'GkXfow==';assert.equal(await AI.transcribe(f.s,S.audio(src)),'测试');
    assert.match(f.calls.at(-1).body,/Content-Type: audio\/webm/);
    f.model.protocol='audio-chat';await assert.rejects(AI.transcribe(f.s,src),{code:'PROVIDER_AUDIO_FORMAT'});f.model.protocol='transcription';
  }
});
test('转写成功不能冒充语音理解，理解要求完整情绪 JSON',async t=>{
  const f=await fixture(t,'audio-chat',{kind:'stt'});let content='原话';
  f.respond=(_,res)=>json(res,{choices:[{message:{content}}]});
  assert.equal((await testConnection(f.s,'test',{testMode:'transcribe'})).detail,content);
  const understand=()=>testConnection(f.s,'test',{testMode:'voice-understanding'});
  await assert.rejects(understand(),/JSON/);content='{"text":"只有文本"}';await assert.rejects(understand(),/字段/);
  const expected={text:'原话',contentEmotion:'',voiceEmotion:'开心'};content=JSON.stringify(expected);
  assert.deepEqual((await understand()).understanding,expected);
  for(const id of ['groq','gemini'])assert.ok(Routes.templates.find(x=>x.id===id).kinds.includes('stt'));
});
