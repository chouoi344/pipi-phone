// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const S=require('../lib/state.cjs'),Voice=require('../lib/engine/modules/voice.cjs'),P=require('../lib/providers.cjs'),A=require('../lib/engine/actions.cjs');
const mp3=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/tone.mp3'));
function state(base,template='breezeblue',model='breeze-tts-2'){
  const s=S.initial();S.apply(s,'role.save',{name:'语音边界好友',voiceMode:'only_tool',voiceId:'friend-voice'});
  s.settings.ai={sources:[{id:'local',baseUrl:base+(template==='qwen'?'/api/v1':'/v1'),key:'LOCAL_TEST_ONLY',template}],models:[{id:'tts',sourceId:'local',model,kind:'tts',voice:'default-voice',extraBody:{},capabilities:[],timeoutSeconds:1}],assign:{tts:'tts',chatFallbacks:[]}};
  return s;
}
async function fixture(t){
  const seen=[],server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());seen.push({url:req.url,body});
    if(body.model==='chat-local'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'好的，我看到了。'}}]}));return;}
    if(body.model?.startsWith('speech-')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({base_resp:{status_code:0},data:{audio:mp3.toString('hex')}}));}
    else if(body.model?.startsWith('qwen')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({output:{audio:{data:mp3.toString('base64')}}}));}
    else{res.setHeader('Content-Type','audio/mpeg');res.end(mp3);}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const before=process.env.ALLOW_PRIVATE_PROVIDERS,connect=net.Socket.prototype.connect;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';net.Socket.prototype.connect=function(...args){let input=args[0];if(Array.isArray(input))input=input[0];if(input&&typeof input==='object'&&input.port!==undefined)assert.ok(['127.0.0.1','localhost','::1'].includes(input.host||'localhost'));return connect.apply(this,args);};
  t.after(async()=>{net.Socket.prototype.connect=connect;if(before===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=before;await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});});
  return {seen,base:'http://127.0.0.1:'+server.address().port};
}
test('only Breeze 2 synthesis retains inline controls; every visible transcript is clean',async t=>{
  const f=await fixture(t),text='先说正事。[轻笑]然后继续。[耳语]晚安。[叹气]';
  for(const [template,model,kept]of [['breezeblue','breeze-tts-2',true],['pipi','breeze-tts-2',true],['breezeblue','breeze-tts-1',false],['breezeblue','isolated-alternative',false],['openai','tts-1',false],['minimax','speech-2.6-hd',false],['qwen','qwen3-tts-flash',false]]){
    const s=state(f.base,template,model),r=s.roles[0],result=await Voice.previewVoice(s,r,{text,demoModel:true});
    assert.equal(result.displayText,'先说正事。然后继续。晚安。');
    const body=f.seen.at(-1).body,spoken=typeof body.input==='object'?body.input.text:body.input||body.text;
    assert.equal(spoken,kept?text:result.displayText,template+'/'+model);
    await P.speak(s,text,{demoModel:true});const direct=f.seen.at(-1).body;
    assert.equal(typeof direct.input==='object'?direct.input.text:direct.input||direct.text,kept?text:result.displayText,'direct provider boundary '+model);
  }
  assert.equal(Voice.cleanSpeechText('[轻笑][叹气]'),'');
});
test('emotion uses documented fields and model-specific capability, preserving configured options',async t=>{
  const f=await fixture(t);
  for(const [template,model,emotion,pathParts,expected]of [
    ['openai','gpt-4o-mini-tts','happy',['instructions'],'用happy的语气自然朗读。'],
    ['openai','gpt-4o-mini-tts-2025-12-15','温柔',['instructions'],'用温柔的语气自然朗读。'],
    ['openai','tts-1','happy',['instructions'],undefined],
    ['custom','unknown-tts','happy',['emotion'],undefined],
    ['minimax','speech-2.6-hd','温柔',['voice_setting','emotion'],'calm'],
    ['minimax','speech-02-hd','calm',['voice_setting','emotion'],'calm'],
    ['minimax','speech-2.5-hd-preview','calm',['voice_setting','emotion'],'neutral'],
    ['minimax','speech-2.6-turbo','whisper',['voice_setting','emotion'],'whisper'],
    ['minimax','speech-2.8-hd','whisper',['voice_setting','emotion'],undefined],
    ['qwen','qwen3-tts-instruct-flash','sad',['input','instructions'],'用sad的语气自然朗读。'],
    ['qwen','qwen3-tts-flash','sad',['input','instructions'],undefined]
  ]){
    const s=state(f.base,template,model),config=s.settings.ai.models[0];
    config.extraBody=template==='minimax'?{voice_setting:{speed:1.1},audio_setting:{sample_rate:32000}}:template==='qwen'?{input:{language_type:'Chinese'}}:{speed:1.1};
    await P.speak(s,'[轻笑]这是一句原文。',{emotion,demoModel:true});const body=f.seen.at(-1).body;
    assert.equal(pathParts.reduce((value,key)=>value?.[key],body),expected,model+'/'+emotion);
    assert.equal(body.emotion,undefined);if(template==='minimax'){assert.equal(body.voice_setting.speed,1.1);assert.equal(body.voice_setting.voice_id,'default-voice');assert.equal(body.audio_setting.sample_rate,32000);}
    if(template==='qwen')assert.equal(body.input.language_type,'Chinese');
  }
  const s=state(f.base,'openai','gpt-4o-mini-tts');s.settings.ai.models[0].extraBody.instructions='保留原有音色要求';await P.speak(s,'原文',{emotion:'happy',demoModel:true});assert.equal(f.seen.at(-1).body.instructions,'保留原有音色要求\n用happy的语气自然朗读。');
});
test('emotional mode has no voice tool, ordinary modes keep optional emotion and role/global off stay closed',async t=>{
  const f=await fixture(t),s=state(f.base),r=s.roles[0],definition=()=>A.definitions(s,r).find(tool=>tool.function.name==='send_voice');
  assert.equal(definition().function.parameters.properties.emotion.type,'string');assert.deepEqual(definition().function.parameters.required,['text']);
  r.voiceMode='emotional';assert.equal(definition(),undefined);
  r.voiceMode='global';s.settings.modules.voice={defaultMode:'emotional'};assert.equal(definition(),undefined);
  s.settings.modules.voice.defaultMode='only_tool';assert.ok(definition());
  r.voiceMode='off';assert.equal(definition(),undefined);r.voiceMode='only_tool';s.settings.modules.voice.enabled=false;assert.equal(definition(),undefined);assert.equal(f.seen.length,0);
});
test('旧好友继承默认语音设置，原生服务必须有好友或模型音色才开放工具',()=>{
  for(const [template,model] of [['breezeblue','breeze-tts-2'],['pipi','breeze-tts-2'],['minimax','speech-2.6-hd'],['qwen','qwen-tts']]){
    const s=state('http://127.0.0.1',template,model),role=s.roles[0],tts=s.settings.ai.models[0];
    role.voiceMode='global';delete s.settings.modules.voice;role.voiceId='';tts.voice='';
    const offered=()=>A.definitions(s,role).some(tool=>tool.function.name==='send_voice');
    assert.equal(offered(),false,template);tts.voice='default';assert.equal(offered(),true,template);
    tts.voice='';role.voiceId='friend';assert.equal(offered(),true,template);
    for(const defaultMode of ['off','emotional']){s.settings.modules.voice={defaultMode};assert.equal(offered(),false,template);}
  }
});
test('emotional synthesis chooses real caring context, honors text-only requests and records failure for text fallback',async t=>{
  const f=await fixture(t),s=state(f.base),r=s.roles[0];r.voiceMode='emotional';
  for(const [text,userText]of [['这个函数返回一个数字。','解释函数'],['[轻笑]','想你了'],['晚安，早点休息。','不要发语音'],['抱抱你。','现在不方便听语音'],['看这里 https://example.com','我难过'],['句子'.repeat(600),'我失眠了']])assert.equal(await Voice.emotionalReply(s,r,{text,userText,demoModel:true}),null);
  assert.equal(f.seen.length,0);
  const result=await Voice.emotionalReply(s,r,{text:'别怕，我在这里。[耳语]慢慢说。',userText:'有点害怕',demoModel:true,mutate:fn=>fn(s)});
  assert.equal(result.type,'voice');assert.equal(result.content,'别怕，我在这里。慢慢说。');assert.equal(result.meta.transcript,result.content);assert.match(result.meta.audio,/^data:audio\/mpeg/);assert.equal(f.seen.length,1);
  const speak=P.speak;P.speak=async()=>{throw Error('本地故障注入');};
  try{assert.equal(await Voice.emotionalReply(s,r,{text:'抱抱你，慢慢说。',userText:'难过',mutate:fn=>fn(s)}),null);assert.equal(s.engine.data.voice.lastError.message,'本地故障注入');}
  finally{P.speak=speak;}
  const controller=new AbortController();controller.abort();await assert.rejects(Voice.emotionalReply(s,r,{text:'抱抱你。',signal:controller.signal,demoModel:true}),{name:'AbortError'});
});
test('display copies and manual moments remove only exact voice controls while raw user text and backups remain exact',()=>{
  const s=S.initial();S.apply(s,'role.save',{name:'纯文本边界'});const r=s.roles[0],raw='【语音】是个按钮[轻笑]今晚吃（花甲）[照片]，表情[开心]也保留。（以上是你发的一条语音）[叹气]';
  const message=S.message(s,r,'user',raw),clean='【语音】是个按钮今晚吃（花甲）[照片]，表情[开心]也保留。（以上是你发的一条语音）';
  assert.equal(S.publicMessages([message],new Map([[r.id,new Set()]]))[0].content,clean);assert.equal(S.publicState(s).messages[0].content,clean);assert.equal(message.content,raw);assert.equal(S.backupState(s).messages[0].content,raw);assert.equal(S.quote(s,r.id,message.id).content,raw);
  assert.equal(S.message(s,r,'assistant',raw).content,Voice.stripVoiceTags(raw));
  S.apply(s,'moment.create',{content:raw});S.apply(s,'moment.comment',{id:s.moments[0].id,content:raw});assert.equal(s.moments[0].content,clean);assert.equal(s.moments[0].comments[0].content,clean);
  s.moments[0].content=raw;assert.equal(S.publicState(s).moments[0].content,clean);assert.equal(S.backupState(s).moments[0].content,raw);
});
test('real HTTP preserves a manually typed voice-button description for the model and backup while clearing only its control tag on display',async t=>{
  const f=await fixture(t),s=state(f.base,'openai','gpt-4o-mini-tts'),r=s.roles[0],R=require('../lib/engine/registry.cjs');
  for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(s,module.id,{enabled:false});
  r.voiceMode='off';s.settings.ai.models.push({id:'chat',sourceId:'local',model:'chat-local',kind:'chat',capabilities:['text'],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{}});s.settings.ai.assign.chat='chat';
  const os=require('node:os'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-e2-text-boundary-')),app=require('../server.cjs').createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[f.base+'/v1'],fcm:{credentialFile:''},updates:{updateDir:''},initialState:()=>s});
  t.after(async()=>{await app.close();assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-e2-text-boundary-/);fs.rmSync(dir,{recursive:true,force:true});});await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function request(route,body){const response=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,Connection:'close',...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf})},body:body===undefined?undefined:JSON.stringify(body)});const result=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(result.csrfToken)csrf=result.csrfToken;assert.equal(response.status,200,JSON.stringify(result));return result;}
  await request('/api/setup',{password:'E2-local-boundary-only!'});
  const raw='【语音】是个按钮[轻笑]，今晚吃（花甲）[照片]。',clean='【语音】是个按钮，今晚吃（花甲）[照片]。';
  const sent=await request('/api/chat',{roleId:r.id,text:raw,requestId:require('node:crypto').randomUUID()});
  let visible;
  for(let i=0;i<150;i++){visible=await request('/api/state');if(visible.messages.some(message=>message.sender==='assistant'))break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(visible.messages.find(message=>message.id===sent.messageId).content,clean);assert.ok(visible.messages.some(message=>message.sender==='assistant'));
  assert.ok(f.seen.some(({body})=>body.messages?.some(message=>message.role==='user'&&typeof message.content==='string'&&message.content.includes(raw))));
  const stored=require('./fixtures/stored-state.cjs').readState(app.db),message=stored.messages.find(message=>message.id===sent.messageId);assert.equal(message.content,raw);assert.equal(S.quote(stored,r.id,message.id).content,raw);assert.equal((await request('/api/backup')).state.messages.find(message=>message.id===sent.messageId).content,raw);
  await request('/api/action',{type:'moment.create',payload:{content:raw}});visible=await request('/api/state');assert.equal(visible.moments[0].content,clean);
});
