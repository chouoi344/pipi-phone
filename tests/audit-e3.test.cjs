// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {randomUUID}=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Voice=require('../lib/engine/modules/voice.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),AI=require('../lib/providers.cjs'),Native=require('../lib/provider-native.cjs');
const Push=require('../lib/web-push.cjs'),Actions=require('../lib/engine/actions.cjs');
const {readState}=require('./fixtures/stored-state.cjs'),{createApp}=require('../server.cjs');
const mp3=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/tone.mp3'));
const fixed='用威严的语气朗读。',reply='[冷笑]明天（周一）见。（拱手）[轻笑]';
const shown='明天（周一）见。（拱手）',spoken='明天（周一）见。';

function scenario(origin,template='openai',model='gpt-4o-mini-tts',extraBody={}){
  const s=S.initial();
  for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(s,mod.id,{enabled:false});
  R.apply(s,'waiting',{enabled:false,idleSeconds:0,maxWaitSeconds:1});
  R.apply(s,'segments',{enabled:false,minSeconds:0,maxSeconds:0});
  S.apply(s,'role.save',{name:'语音测试好友',voiceMode:'off',voiceId:'friend',outreachEnabled:false,momentsAutoEnabled:false});
  const baseUrl=origin+(template==='qwen'?'/api/v1':'/v1');
  s.settings.ai={
    sources:[{id:'local',name:'本地测试',baseUrl,template,key:randomUUID()}],
    models:[
      {id:'chat',kind:'chat',model:'test-chat',sourceId:'local',capabilities:['text','tool_use'],maxContextTokens:32000,timeoutSeconds:5,extraBody:{}},
      {id:'tts',kind:'tts',model,sourceId:'local',capabilities:[],voice:'default',timeoutSeconds:5,extraBody}
    ],assign:{chat:'chat',tts:'tts',chatFallbacks:[]}
  };
  R.apply(s,'voice',{enabled:true});
  return s;
}
async function upstream(t){
  const seen=[],before=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));seen.push(body);
    res.setHeader('Content-Type','application/json');
    if(body.model==='test-chat')return res.end(JSON.stringify({choices:[{message:{role:'assistant',content:reply}}]}));
    if(body.model?.startsWith('speech-'))return res.end(JSON.stringify({base_resp:{status_code:0},data:{audio:mp3.toString('hex')}}));
    if(body.model?.startsWith('qwen'))return res.end(JSON.stringify({output:{audio:{data:mp3.toString('base64')}}}));
    res.setHeader('Content-Type','audio/mpeg');res.end(mp3);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    if(before===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=before;
    await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
  });
  return {origin:'http://127.0.0.1:'+server.address().port,seen};
}

test('E3 F-65 文字和旧语音隐藏声音标签，只有明确的语音脚本可以传递控制标签',()=>{
  for(const tag of Voice.VOICE_TAGS){
    const raw=tag+'原文'+tag;
    assert.equal(Voice.displayText(raw),'原文');
    assert.equal(Voice.publicText(raw),'原文');
    assert.equal(Voice.displayText(raw,{source:'voice'}),'原文');
    assert.equal(Voice.cleanSpeechText(raw),'原文');
    assert.equal(Voice.prepareSpeech(raw,{allowVoiceTags:true}).ttsText,raw);
  }
  assert.equal(Voice.publicText('<think>隐藏</think>'+reply),shown);
  assert.equal(Voice.publicText('[冷笑](轻笑)我回来了。*笑了一声*[轻笑]他放下了书。'),'(轻笑)我回来了。*笑了一声*他放下了书。');
  assert.equal(Voice.displayText('【语音】[耳语]旧录音[叹气]\n（以上是你发的一条语音）'),'旧录音');
  assert.equal(Voice.displayText('[轻笑]真开心\n【语音】[叹气]有点困\n[冷笑]好吧'),'真开心\n有点困\n好吧');
  assert.equal(Voice.displayText('[轻笑]这里的“【语音】”是按钮。'),'这里的“【语音】”是按钮。');
  assert.equal(Voice.cleanSpeechText('【语音】[耳语]旧录音[叹气]\n（以上是你发的一条语音）'),'旧录音');
  assert.equal(Voice.displayText('从旧档读出的纯文字'),'从旧档读出的纯文字');
  assert.equal(Voice.prepareSpeech('（轻笑）[耳语]好。*叹气*').ttsText,'[耳语]好。');
  assert.equal(Voice.prepareSpeech('[轻笑]甲[叹气]乙',{openingTagOnly:true}).ttsText,'[轻笑]甲乙');
});
test('E3 F-65 动作、心理旁白与正文分流，保留日期、计算、强调、未知括注和未闭合内容',()=>{
  for(const [raw,expected] of [
    [reply,spoken],['（拱手）读罢。（心想：该走了。）','读罢。'],
    ['[点头]请。*挥了挥手*【动作：离开座位】','请。'],
    ['（动作：收好（旧的）书）[冷笑]（点头）',''],
    ['先去（周五（下午））吃（花甲）。[甲]2+(3+4) < 20','先去（周五（下午））吃（花甲）。[甲]2+(3+4) < 20'],
    ['我想念你（今天尤其想）。**重要**（constructor）','我想念你（今天尤其想）。重要（constructor）'],
    ['[陌生标记]（动作：没写完','[陌生标记]（动作：没写完']
  ]){
    assert.equal(Voice.displayText(raw),raw.replace(/\[(?:冷笑|轻笑)\]/g,''));
    assert.equal(Voice.cleanSpeechText(raw),expected);
  }
  const deep='（'.repeat(5000)+'日期'+'）'.repeat(5000);
  assert.equal(Voice.cleanSpeechText(deep),deep);
});
test('E3 F-65 重载旧档、消息、引用与转发只按原消息来源投影，原件不变',()=>{
  const s=scenario('https://example.invalid'),r=s.roles[0];
  const text=S.message(s,r,'assistant',reply);
  assert.equal(text.content,shown);
  text.content=reply; // Old archives can still contain raw tags.
  const old={sender:'assistant',type:'voice',content:'[耳语]原录音',meta:{transcript:'[耳语]原录音'}};
  const forward={sender:'assistant',type:'forward',content:'合并转发',meta:{entries:[text,old]}};
  const quoted={sender:'assistant',type:'text',content:'[叹气]再会。',meta:{quote:{sender:'assistant',type:'text',content:reply}}};
  const rows=[text,old,quoted,forward],snapshot=structuredClone(rows);
  const [chat,voice,quote,copy]=S.publicMessages(rows,new Map());
  assert.equal(chat.content,shown);assert.equal(voice.content,'原录音');assert.equal(voice.meta.transcript,'原录音');
  assert.equal(copy.meta.entries[0].content,shown);assert.equal(copy.meta.entries[1].content,'原录音');
  assert.equal(quote.meta.quote.content,shown);assert.equal(quote.content,'再会。');
  assert.equal(Push.snippetForMessage(text,r),shown);assert.equal(Push.snippetForMessage(old,r),'[语音]');
  assert.deepEqual(rows,snapshot);assert.equal(S.backupState(s).messages[0].content,reply);
});

for(const mode of ['off','only_tool','emotional'])test('E3 F-65 聊天、主动、动态与分段保留字面动作 '+mode,async t=>{
  const s=scenario('https://example.invalid'),r=s.roles[0],model=s.settings.ai.models[0];
  r.voiceMode=mode;R.apply(s,'voice',{enabled:mode!=='off'});
  R.apply(s,'segments',{enabled:mode!=='off',minSeconds:0,maxSeconds:0});
  let count=0;
  const responses=[reply,'[轻笑]云散了。[冷笑]','[冷笑]清晨的蓝天。（点头）'];
  const getState=()=>structuredClone(s),mutate=fn=>({value:fn(s),state:getState()});
  const runtime=Runtime.create({getState,mutate,modelApi:{resolve:()=>model,call:async(_s,req)=>{
    await req.prepareMessages(model,req.messages);
    return {message:{content:responses[count++]},model,modelId:model.id};
  }}});
  t.after(()=>runtime.close());
  const idle=async()=>{
    const deadline=Date.now()+5000;
    while(runtime.isBusy(r.id)||runtime.active){assert.ok(Date.now()<deadline,'等待本地对话超时');await delay(10);}
  };
  const user=S.message(s,r,'user','明天几点见？','text',{status:'pending'});
  runtime.enqueue(r.id,user.id);await idle();
  const visible=()=>S.publicState(s).messages.filter(m=>m.sender==='assistant').map(m=>m.content).join('');
  assert.equal(visible(),shown);
  assert.equal(runtime.initiate(r.id,{kind:'chat',allowNoAction:true,instruction:'主动分享刚看到的景色。'}),true);
  await idle();assert.equal(visible(),shown+'云散了。');
  assert.equal(runtime.initiate(r.id,{kind:'moment',instruction:'发一条动态。'}),true);
  await idle();assert.equal(count,3);
  assert.equal(s.moments.at(-1).content,'清晨的蓝天。（点头）');assert.equal(S.publicState(s).moments.at(-1).content,'清晨的蓝天。（点头）');
  assert.equal(visible(),shown+'云散了。');
});

test('E3 F-72 用户固定指令优先，不合并自动情绪，保留其他协议字段和未指定时的能力限制',()=>{
  for(const [model,sourceTemplate,extraBody] of [
    ['gpt-4o-mini-tts','openai',{instructions:fixed,speed:1.2}],
    ['qwen3-tts-instruct-flash','qwen',{input:{instructions:fixed,language_type:'Chinese'}}],
    ['speech-2.6-hd','minimax',{voice_setting:{emotion:'angry',speed:1.2}}]
  ]){
    const saved=structuredClone(extraBody);
    for(const emotion of ['happy','gentle','calm','温柔','']){
      const result=Native.emotionBody({model,sourceTemplate,extraBody},emotion);
      assert.deepEqual({...extraBody,...result},saved);assert.deepEqual(extraBody,saved);
    }
  }
  assert.equal(Native.emotionBody({model:'gpt-4o-mini-tts',extraBody:{instructions:' \t '}},'happy').instructions,'用happy的语气自然朗读。');
  assert.deepEqual(Native.emotionBody({model:'tts-1'},'happy'),{});
  assert.deepEqual(Native.emotionBody({model:'speech-2.5-hd',sourceTemplate:'minimax'},'calm'),{voice_setting:{emotion:'neutral'}});
  assert.deepEqual(Native.emotionBody({model:'speech-2.8-hd',sourceTemplate:'minimax'},'whisper'),{});
});
test('E3 F-65/72 实际合成请求验证固定风格、角色指定的情绪、Breeze 标签与只含动作的零请求',async t=>{
  const {origin,seen}=await upstream(t);
  for(const [template,model,extra] of [
    ['openai','gpt-4o-mini-tts',{instructions:fixed}],
    ['qwen','qwen3-tts-instruct-flash',{input:{instructions:fixed,language_type:'Chinese'}}],
    ['minimax','speech-2.6-hd',{voice_setting:{emotion:'angry',speed:1.15}}],
    ['breezeblue','breeze-tts-2',{}]
  ]){
    const s=scenario(origin,template,model,extra),r=s.roles[0],before=seen.length;
    const opts={text:'[冷笑]别怕，我在这里。（拱手）[轻笑]',userText:'我很难过',demoModel:true};
    assert.equal(Actions.definitions(s,r).some(tool=>tool.function.name==='send_voice'),false);
    r.voiceMode='emotional';
    await assert.rejects(sendVoice(s,r,{...opts,text:'[轻笑]（拱手）'}),/不能为空/);
    await assert.rejects(AI.speak(s,'（拱手）[耳语]'),/语音文字不能为空/);
    assert.equal(seen.length,before);
    const message=await sendVoice(s,r,{...opts,emotion:'gentle'});
    assert.equal(message?.meta.transcript,'别怕，我在这里。');assert.equal(seen.length,before+1);
    const body=seen.at(-1);
    assert.equal(body.input?.text||body.text||body.input,template==='breezeblue'?'[冷笑]别怕，我在这里。[轻笑]':message.content);
    if(template==='openai')assert.equal(body.instructions,fixed);
    if(template==='qwen'){assert.equal(body.input.instructions,fixed);assert.equal(body.input.language_type,'Chinese');}
    if(template==='minimax'){assert.equal(body.voice_setting.emotion,'angry');assert.equal(body.voice_setting.speed,1.15);}
    if(template==='breezeblue'){
      assert.equal(body.instructions,'gentle','方案 B 单独传递角色选择的语气');
      assert.equal(body.voice_settings.guidance_scale,2);
      const {instructions,...rest}=body;
      assert.doesNotMatch(JSON.stringify(rest),/gentle|拱手/);
    }else assert.doesNotMatch(JSON.stringify(body),/gentle|冷笑|轻笑|拱手/);
    r.voiceMode='only_tool';
    const definition=Actions.definitions(s,r).find(tool=>tool.function.name==='send_voice');
    assert.ok(definition);assert.doesNotMatch(definition.function.parameters.properties.emotion.description,/温柔/);
    await Voice.previewVoice(s,r,{text:'[耳语]（微笑）试听。',emotion:'gentle',demoModel:true});
    assert.equal(seen.length,before+2);
    const control=seen.at(-1);
    assert.equal(control.input?.text||control.text||control.input,template==='breezeblue'?'[耳语]试听。':'试听。');
    if(template==='breezeblue'){
      assert.equal(control.instructions,'gentle');
      assert.doesNotMatch(control.text,/gentle|微笑/);
    }else assert.doesNotMatch(JSON.stringify(control),/gentle/);
  }
  const s=scenario(origin),r=s.roles[0];r.voiceMode='emotional';
  await sendVoice(s,r,{text:'别怕，我在这里。',userText:'我很难过',emotion:'gentle',demoModel:true});
  assert.equal(seen.at(-1).instructions,'用gentle的语气自然朗读。');
});
async function isolated(t){
  const {origin,seen}=await upstream(t);
  const s=scenario(origin,'openai','gpt-4o-mini-tts',{instructions:fixed}),roleId=s.roles[0].id;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-e3-'));
  let app,base,port=0,cookie='',csrf='';
  async function start(){
    app=createApp({dataDir:dir,host:'127.0.0.1',port,mediaTimers:false,initialState:()=>structuredClone(s),providerUrlAllowlist:[origin+'/v1'],fcm:{credentialFile:''}});
    port=(await app.listen()).port;base='http://127.0.0.1:'+port;
  }
  async function stop(){app?.server.closeAllConnections();await app?.close();app=null;}
  t.after(async()=>{
    await stop();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-e3-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  await start();
  async function api(url,body){
    const result=await fetch(base+url,{method:body===undefined?'GET':'POST',headers:{
      origin:base,connection:'close','content-type':'application/json',cookie,'X-CSRF-Token':csrf
    },body:JSON.stringify(body)});
    const data=await result.json();
    if(url==='/api/setup'){cookie=result.headers.get('set-cookie').split(';')[0];csrf=data.csrfToken;}
    assert.equal(result.status,200,url+' '+(data.code||''));
    return data;
  }
  await api('/api/setup',{password:randomUUID(),displayName:'隔离语音测试'});
  return {roleId,base,cookie,seen,api,stored:()=>readState(app.db),restart:async()=>{await stop();await start();}};
}
test('E3 F-65/72 HTTP 聊天与朗读写入独立字段，SQLite 重启与再次播放不改正文、不重复合成',async t=>{
  const f=await isolated(t);
  await f.api('/api/chat',{roleId:f.roleId,text:'明天见。',requestId:randomUUID()});
  let assistant;
  const deadline=Date.now()+10000;
  while(!assistant){
    assert.ok(Date.now()<deadline,'未收到隔离聊天回复');await delay(25);
    assistant=(await f.api('/api/state')).messages.find(m=>m.sender==='assistant');
  }
  assert.equal(assistant.content,shown);assert.equal(f.seen.length,1);
  const speak=()=>f.api('/api/voice/speak',{messageId:assistant.id});
  const {audio}=await speak();
  assert.equal(f.seen.length,2);assert.equal(f.seen[1].input,spoken);assert.equal(f.seen[1].instructions,fixed);
  assert.equal(f.stored().messages.at(-1).content,shown);
  await f.restart();
  const message=(await f.api('/api/state')).messages.find(m=>m.id===assistant.id);
  assert.equal(message.content,shown);assert.equal(message.meta.audio,audio);
  assert.equal((await speak()).audio,audio);assert.equal(f.seen.length,2);
  assert.equal((await f.api('/api/backup')).state.messages.at(-1).content,shown);
});

test('E3 F-65 Chrome 真实发送、菜单朗读和重启回读仍展示原有动作',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  const f=await isolated(t),{chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:360,height:800},reducedMotion:'reduce',serviceWorkers:'block'});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  await context.route('**/*',r=>new URL(r.request().url()).origin===f.base?r.continue():r.abort());
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(10000);
  await page.addInitScript(origin=>{if(location.origin===origin)localStorage.setItem('pipi.first-use-notice.seen','1');},f.base);
  const open=async()=>{
    await page.goto(f.base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
  };
  const shot=async name=>{
    if(process.env.PIPI_E3_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_E3_SHOTS,name+'.png'),animations:'disabled'});
  };
  await open();
  await page.locator('#compose-text').fill('请说明见面时间。');
  await page.locator('#compose-form button[type=submit]').click();
  const bubble=page.locator('[data-bubble]').filter({hasText:'明天（周一）见。'}).first();
  await bubble.waitFor();assert.equal(await bubble.innerText(),shown);
  await shot('chat');await bubble.click({button:'right'});
  const response=page.waitForResponse(r=>r.url()===f.base+'/api/voice/speak');
  await page.getByRole('menuitem',{name:'朗读',exact:true}).click();
  assert.equal((await response).status(),200);
  assert.equal(f.seen.length,2);assert.equal(f.seen.at(-1).input,spoken);
  assert.equal(f.seen.at(-1).instructions,fixed);assert.equal(await bubble.innerText(),shown);
  await page.goto('about:blank');await f.restart();
  await page.setViewportSize({width:1280,height:900});await open();await bubble.waitFor();
  assert.equal(await bubble.innerText(),shown);await shot('reopened');
  assert.equal(f.seen.length,2);assert.deepEqual(errors,[]);
  await context.close();
});
