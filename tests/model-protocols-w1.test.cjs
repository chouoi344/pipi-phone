// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),dns=require('node:dns').promises;
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const M=require('../lib/engine/models.cjs'),P=require('../lib/providers.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');
const Chat=require('../public/chat-readiness.js'),Routes=require('../public/model-protocols.js'),Address=require('../lib/local-provider-address-context.cjs');
const Parser=require('../lib/provider-chat-stream.cjs');
const {createApp}=require('../server.cjs'),restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC';
const tools=['alpha','beta'].map(name=>({type:'function',function:{name,description:name,parameters:{type:'object',properties:{n:{type:'integer'}}}}}));
const calls=tools.map(({function:fn},i)=>({type:'function',id:'id'+i,function:{name:fn.name,arguments:JSON.stringify({n:i})}}));
const parts=[{thought:true,text:'internal',thoughtSignature:'signed-first'},...calls.map((call,i)=>({functionCall:{id:call.id,name:call.function.name,args:{n:i}},thoughtSignature:'sig'+i}))];
const usage={input_tokens:11,output_tokens:8};
function response(protocol,first){
  if(protocol==='gemini-native')return {candidates:[{content:{parts:first?parts:[{text:'已收到。'}]},finishReason:'STOP'}],usageMetadata:{promptTokenCount:11,candidatesTokenCount:8,thoughtsTokenCount:3}};
  if(protocol==='anthropic-native')return {content:first?[{type:'thinking',thinking:'internal',signature:'sig'},...calls.map((c,n)=>({type:'tool_use',id:c.id,name:c.function.name,input:{n}}))]:[{type:'text',text:'已收到。'}],stop_reason:first?'tool_use':'end_turn',usage};
  if(protocol==='openai-responses')return {status:'completed',output:first?calls.map((c,i)=>({type:'function_call',call_id:c.id,id:'fc'+i,name:c.function.name,arguments:c.function.arguments})):[{type:'message',content:[{type:'output_text',text:'已收到。'}]}],usage};
  return {choices:[{message:first?{role:'assistant',content:null,tool_calls:calls}:{role:'assistant',content:'已收到。'},finish_reason:first?'tool_calls':'stop'}],usage};
}
function frames(protocol,first){
  const r=response(protocol,first);
  if(protocol==='gemini-native')return first?[{candidates:[{content:{parts:parts.slice(0,2)}}]},{...r,candidates:[{content:{parts:parts.slice(2)},finishReason:'STOP'}]}]:[r];
  if(protocol==='anthropic-native')return [
    {type:'message_start',message:{usage:{input_tokens:11}}},
    ...r.content.map((b,index)=>({type:'content_block_start',index,content_block:b.type==='tool_use'?{...b,input:{}}:b})),
    ...(first?[1,2,1,2].map((index,n)=>({type:'content_block_delta',index,delta:{type:'input_json_delta',partial_json:n<2?'{"n":':(index-1)+'}'}})):[]),
    ...r.content.map((_,index)=>({type:'content_block_stop',index})),
    {type:'message_delta',delta:{stop_reason:r.stop_reason},usage:{output_tokens:8}},{type:'message_stop'}];
  if(protocol==='openai-responses')return first?[
    ...r.output.map((item,i)=>({type:'response.output_item.added',output_index:i,item:{...item,arguments:''}})),
    ...[1,0,1,0].map((i,n)=>({type:'response.function_call_arguments.delta',item_id:'fc'+i,output_index:i,delta:n<2?'{"n":':i+'}'})),
    {type:'response.completed',response:{usage,status:'completed'}}]:
    [{type:'response.output_text.delta',output_index:0,delta:'已收到。'},{type:'response.completed',response:{usage}}];
  return first?[...[0,1,1,0].map((i,n)=>({choices:[{delta:{tool_calls:[{index:i,...(n<2?{id:calls[i].id}:{}),function:n<2?{name:calls[i].function.name,arguments:'{"n":'}:{arguments:i+'}'}}]}}]})),
    {choices:[{delta:{},finish_reason:'tool_calls'}],usage}]:[r];
}
const wire=f=>'data: '+JSON.stringify(f)+'\n\n';
function state(baseUrl,protocol='openai-compatible',extraBody={}){
  return {settings:{ai:{sources:[{id:'src',name:'sandbox',baseUrl,key:'OFFLINE',protocol,kinds:['chat']}],
    models:[{id:'main',sourceId:'src',model:'gemini-2.5-flash',kind:'chat',capabilities:['text','image','tool_use'],extraBody,maxContextTokens:64000,maxTokens:37}],
    assign:{chat:'main',chatFallbacks:[]}}}};
}
function env(t,name,value){
  const old=process.env[name];
  if(value===undefined)delete process.env[name];else process.env[name]=value;
  t.after(()=>{if(old===undefined)delete process.env[name];else process.env[name]=old;});
}
test.beforeEach(t=>{
  t.mock.method(Catalog,'publicDirectory',async()=>({ok:false}));Catalog.resetCache();
  env(t,'ALLOW_PRIVATE_PROVIDERS');env(t,'PIPI_PROVIDER_HOSTS');
});
async function fixture(t,respond){
  const requests=[],server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    requests.push({url:req.url,headers:req.headers,body:chunks.length?JSON.parse(Buffer.concat(chunks)):null});
    respond(res,requests.length);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const host='127.0.0.1:'+server.address().port;
  process.env.PIPI_PROVIDER_HOSTS=host;
  return {requests,baseUrl:'http://'+host};
}
for(const protocol of Routes.protocols)for(const stream of [true,false])test(protocol+' 双工具、视觉、用量及第二轮回执 stream='+stream,async t=>{
  const f=await fixture(t,(res,n)=>{
    if(stream){
      res.setHeader('content-type','text/event-stream');
      for(const frame of frames(protocol,n===1))res.write(wire(frame));
      res.end();
    }else res.end(JSON.stringify(response(protocol,n===1)));
  });
  const s=state(f.baseUrl,protocol,{stream,stream_options:{include_usage:true}});
  const messages=[{role:'system',content:'system'},{role:'user',content:[{type:'text',text:'测试'},{type:'image_url',image_url:{url:image}}]}];
  const first=await M.call(s,{messages,tools,retry:false});
  assert.deepEqual(first.message.tool_calls.map(c=>[c.id,c.function.name,JSON.parse(c.function.arguments)]),[['id0','alpha',{n:0}],['id1','beta',{n:1}]]);
  assert.equal(first.usage.inputTokens,11);assert.equal(first.usage.outputTokens,8);
  assert.doesNotMatch(String(first.message.content),/internal/);
  messages.push(first.message,...calls.map(c=>({role:'tool',tool_call_id:c.id,content:'ok'})));
  const second=await M.call(s,{messages,tools,retry:false});
  assert.equal(second.message.content,'已收到。');
  const [{body,headers,url},{body:next}]=f.requests;
  for(const [sentBody,usage,requested] of [[body,first.usage,2],[next,second.usage,0]]){
    const definitions=protocol==='gemini-native'?sentBody.tools[0].functionDeclarations:sentBody.tools;
    assert.equal(definitions.length,2);
    assert.deepEqual(usage.toolOffer,{sent:definitions.length,requested});
    assert.doesNotMatch(JSON.stringify(sentBody),/toolOffer|toolRetryAt/);
  }
  assert.equal(f.baseUrl+url,Routes.preview({baseUrl:f.baseUrl,protocol,kind:'chat',model:first.model.model,stream}).url);
  assert.match(JSON.stringify(body),/iVBORw0KGgo/);
  if(protocol==='anthropic-native'){
    assert.equal(headers['x-api-key'],'OFFLINE');assert.equal(headers['anthropic-version'],'2023-06-01');assert.equal(headers.authorization,undefined);
    assert.equal(body.system[0].text,'system');assert.equal(body.messages[0].content[1].source.type,'base64');assert.equal(body.max_tokens,37);
    assert.deepEqual(next.messages.at(-1).content.map(p=>p.tool_use_id),['id0','id1']);
  }else if(protocol==='gemini-native'){
    assert.equal(headers['x-goog-api-key'],'OFFLINE');assert.equal(headers.authorization,undefined);
    assert.equal(body.generationConfig.maxOutputTokens,37);assert.equal(body.systemInstruction.parts[0].text,'system');
    assert.deepEqual(next.contents.at(-2).parts,parts);assert.equal(first.usage.reasoningTokens,3);
    assert.deepEqual(next.contents.at(-1).parts.map(p=>p.functionResponse.name),['alpha','beta']);
  }else{
    assert.equal(headers.authorization,'Bearer OFFLINE');assert.equal(body.stream,stream);
    if(protocol==='openai-responses'){
      assert.equal(body.max_output_tokens,37);
      assert.deepEqual(next.input.filter(p=>p.type==='function_call_output').map(p=>p.call_id),['id0','id1']);
    }else{
      assert.equal(body.max_tokens,37);
      assert.deepEqual(body.stream_options,stream?{include_usage:true}:undefined);
      assert.deepEqual(next.messages.slice(-2).map(m=>m.tool_call_id),['id0','id1']);
    }
  }
});
function nativePatResponse(protocol,commands){
  if(protocol==='anthropic-native')return {stop_reason:'tool_use',content:commands.map(([id,name,input])=>({type:'tool_use',id,name,input}))};
  if(protocol==='gemini-native')return {candidates:[{finishReason:'STOP',content:{parts:commands.map(([id,name,args],i)=>({
    functionCall:{id,name,args},...(!i&&{thoughtSignature:'first-sig'})
  }))}}]};
  return {status:'completed',output:commands.map(([call_id,name,input],i)=>({type:'function_call',id:'fc'+i,call_id,name,arguments:JSON.stringify(input)}))};
}
for(const protocol of Routes.protocols.filter(x=>x!=='openai-compatible')){
  for(const stream of [false,true])test(protocol+' 同批重放拍一拍只配一份回执，另一编号照常执行 stream='+stream,async t=>{
    const a=['tap-a','pat_user',{}],b=['tap-b','pat_user',{}];
    const payload=nativePatResponse(protocol,[a,b,a]),unique=nativePatResponse(protocol,[a,b]);
    const f=await fixture(t,(res,n)=>{
      if(n>1)return res.end(JSON.stringify(response(protocol,false)));
      if(!stream)return res.end(JSON.stringify(payload));
      res.setHeader('content-type','text/event-stream');
      const parts=protocol==='anthropic-native'?[
        ...payload.content.flatMap((content_block,index)=>[{type:'content_block_start',index,content_block},{type:'content_block_stop',index}]),
        {type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}
      ]:protocol==='openai-responses'?[{type:'response.completed',response:payload}]:[payload];
      res.end(parts.map(wire).join(''));
    });
    const s=state(f.baseUrl,protocol),messages=[{role:'user',content:'试一下拍一拍。'}];
    const pats=[{type:'function',function:{name:'pat_user',parameters:{type:'object',properties:{}}}}];
    const first=await M.call(s,{messages,tools:pats,stream,retry:false});
    assert.deepEqual(first.message.tool_calls.map(c=>c.id),['tap-a','tap-b']);
    assert.deepEqual(first.usage.toolOffer,{sent:1,requested:2});
    messages.push(first.message,...first.message.tool_calls.map(c=>({role:'tool',tool_call_id:c.id,content:'ok'})));
    const next=await M.call(s,{messages,tools:pats,stream:false,retry:false});
    assert.equal(next.message.content,'已收到。');
    const body=f.requests[1].body;
    if(protocol==='anthropic-native'){
      assert.deepEqual(body.messages.at(-2).content,unique.content);
      assert.deepEqual(body.messages.at(-1).content.map(b=>b.tool_use_id),['tap-a','tap-b']);
    }else if(protocol==='gemini-native'){
      assert.deepEqual(body.contents.at(-2).parts,unique.candidates[0].content.parts);
      assert.deepEqual(body.contents.at(-1).parts.map(b=>b.functionResponse.id),['tap-a','tap-b']);
    }else{
      assert.deepEqual(body.input.filter(b=>b.type==='function_call'),unique.output);
      assert.deepEqual(body.input.filter(b=>b.type==='function_call_output').map(b=>b.call_id),['tap-a','tap-b']);
    }
  });
  test(protocol+' 同编号拍一拍参数冲突、其他工具重复和超限仍然拒绝',async t=>{
    const tap=['same','pat_user',{}],photo=['same','send_photo',{description:'窗台'}],payment=['same','send_transfer',{amount:1}];
    const groups=[[tap,['same','pat_user',{onlyPat:true}]],[tap,photo],[photo,photo],[payment,payment],Array(9).fill(tap)];
    const f=await fixture(t,(res,n)=>res.end(JSON.stringify(nativePatResponse(protocol,groups[n-1]))));
    const s=state(f.baseUrl,protocol);
    for(const group of groups)await assert.rejects(M.call(s,{messages:[{role:'user',content:'试一下。'}],tools,stream:false,retry:false}),e=>
      e.code==='PROVIDER_RESPONSE'||group.length===9&&e.code==='TOOL_LIMIT');
    assert.equal(f.requests.length,groups.length);
  });
}
test('Gemini 拍一拍保留首次签名，签名冲突时拒绝整批，缺少编号时保留独立调用',async t=>{
  const protocol='gemini-native',tap=['same','pat_user',{onlyPat:true}];
  const f=await fixture(t,(res,n)=>{
    const payload=nativePatResponse(protocol,[tap,tap]),parts=payload.candidates[0].content.parts;
    if(n===1)parts[1].thoughtSignature='first-sig';
    if(n===2)parts[1].thoughtSignature='other-sig';
    if(n===3)for(const p of parts)delete p.functionCall.id;
    res.end(JSON.stringify(payload));
  });
  const s=state(f.baseUrl,protocol),request=()=>M.call(s,{messages:[{role:'user',content:'拍一拍'}],
    tools:[{type:'function',function:{name:'pat_user'}}],stream:false,retry:false});
  const once=await request();
  assert.equal(once.message.tool_calls.length,1);
  assert.deepEqual(once.message.nativeContinuation.blocks,nativePatResponse(protocol,[tap]).candidates[0].content.parts);
  await assert.rejects(request(),{code:'PROVIDER_RESPONSE'});
  const separate=await request();
  assert.equal(new Set(separate.message.tool_calls.map(c=>c.id)).size,2);
  assert.ok(separate.message.tool_calls.every(c=>c.generatedId));
});
for(const protocol of Routes.protocols)test(protocol+' 缺失终态或工具参数损坏时不得执行',()=>{
  const parser=Parser.create({nativeStream:protocol==='openai-compatible'?undefined:protocol});
  assert.throws(()=>{
    for(const e of frames(protocol,true).slice(0,-1))parser.feed(Buffer.from(wire(e)));
    parser.finish();
  },{code:'PROVIDER_RESPONSE'});
});
test('兼容渠道拦截非正常终态、非对象参数和缺少工具终态的 DONE',async t=>{
  const payload=response('openai-compatible',true);
  t.mock.method(P,'request',async()=>payload);
  for(const reason of ['content_filter',null,'error']){
    payload.choices[0].finish_reason=reason;
    await assert.rejects(M.call(state('https://example.invalid/v1'),{messages:[],tools,retry:false}),{code:reason==='content_filter'?'PROVIDER_ERROR':'PROVIDER_RESPONSE'});
  }
  const normalize=require('../lib/provider-tool-calls.cjs').normalize;
  for(const value of ['null','[]','false','1'])assert.deepEqual(normalize([{...calls[0],function:{name:'alpha',arguments:value}}]),[]);
  const parser=Parser.create();
  parser.feed(Buffer.from(wire({choices:[{delta:{tool_calls:calls}}]})+'data: [DONE]\n\n'));
  assert.throws(()=>parser.finish(),{code:'PROVIDER_RESPONSE'});
});
test('空 delta，缺 type 文本数组，max_tokens 保留正文且丢弃动作',async t=>{
  const f=await fixture(t,res=>res.end(wire({choices:[{delta:{},message:{content:[{text:'答复。'}],tool_calls:calls},finish_reason:'max_tokens'}]})));
  const r=await M.call(state(f.baseUrl),{messages:[],tools,retry:false});
  assert.equal(r.message.content,'答复。');assert.equal(r.message.tool_calls,undefined);assert.equal(r.truncated,true);
});
test('原生截断保留可见内容，屏蔽原因与无效工具 JSON 拒绝',async t=>{
  let payload;
  t.mock.method(P,'request',async()=>payload);
  for(const protocol of Routes.protocols.slice(1)){
    const s=state('https://example.invalid/v1',protocol,{stream:false});
    payload=response(protocol,false);
    if(protocol==='anthropic-native')payload.stop_reason='max_tokens';
    if(protocol==='gemini-native')payload.candidates[0].finishReason='MAX_TOKENS';
    if(protocol==='openai-responses')Object.assign(payload,{status:'incomplete',incomplete_details:{reason:'max_output_tokens'}});
    const r=await M.call(s,{messages:[],retry:false});
    assert.equal(r.message.content,'已收到。');assert.equal(r.truncated,true);
    payload=response(protocol,true);
    if(protocol==='anthropic-native')payload.content[1].input='bad';
    if(protocol==='gemini-native')payload.candidates[0].content.parts=[{functionCall:{name:'a',args:'{'}}];
    if(protocol==='openai-responses')payload.output[0].arguments='[';
    await assert.rejects(M.call(s,{messages:[],tools,retry:false}),{code:'PROVIDER_RESPONSE'});
  }
  payload={candidates:[{finishReason:'SAFETY'}]};
  await assert.rejects(M.call(state('https://example.invalid','gemini-native'),{messages:[],retry:false}));
});
test('合法私有前缀不动，业务端点只提示修正，预览不接受密钥参数',()=>{
  for(const prefix of ['/api/paas/v4','/compatible-mode/v1','/api/v3','/v1beta/openai']){
    const baseUrl='https://example.invalid'+prefix;
    assert.equal(Routes.preview({baseUrl,key:'secret'}).url,baseUrl+'/chat/completions');
    for(const tail of ['/chat/completions','/messages','/audio/speech','/audio/transcriptions','/embeddings','/responses','/images/edits','/images/generations'])
      assert.equal(Routes.preview({baseUrl:baseUrl+tail}).suggestedBaseUrl,baseUrl);
    assert.throws(()=>Routes.preview({baseUrl:baseUrl+'?key=x'}));
  }
  assert.ok(Object.isFrozen(M.templates[0].kinds));
});
test('语音预览与录音调用共用同一路径，显式模型协议不受渠道协议干扰',async()=>{
  const baseUrl='https://mock.invalid/api/v1';
  for(const [model,template,voiceProtocol,expected] of [['whisper-1','qwen','transcription','/audio/transcriptions'],['mimo-asr','compatible','auto','/chat/completions'],['qwen-asr','qwen','auto','/chat/completions']]){
    const route=Routes.preview({baseUrl,kind:'stt',template,model,voiceProtocol,protocol:'anthropic-native'});
    assert.equal(route.path,expected);
    const c={kind:'stt',model,protocol:voiceProtocol,sourceTemplate:template};
    await require('../lib/provider-audio.cjs').transcribe(c,'data:audio/wav;base64,UklGRg==',{send:async(_,path)=>{
      assert.equal(route.url,baseUrl+path);return {text:'完成',choices:[{message:{content:'完成'}}]};
    }});
  }
  const tts={baseUrl,kind:'tts',template:'minimax',model:'breeze-tts',voice:'name/2'};
  assert.equal(Routes.preview(tts).path,'/text-to-speech/name%2F2?output_format=mp3&delivery=sync');
  assert.equal(Routes.preview({...tts,voiceProtocol:'openai-speech'}).path,'/audio/speech');
});
for(const template of ['groq','anthropic','openrouter','gitee'])test(template+' 退出新增列表后，旧对话渠道仍可加载、改名、调用和删除',async t=>{
  const protocol=template==='anthropic'?'anthropic-native':'openai-compatible';
  assert.equal(Routes.templates.find(item=>item.id===template).protocol,protocol);
  const f=await fixture(t,res=>res.end(JSON.stringify(response(protocol,false))));
  const s=state(f.baseUrl+'/v1',protocol,{stream:false});
  s.settings.ai.sources[0].template=template;
  assert.equal(M.sanitize(M.migrate(s)).sources.find(item=>item.id==='src').template,template);
  M.saveCard(s,{kind:'chat',source:{id:'src',name:'改名'},expectedExisting:true,updates:[]});
  const saved=s.settings.ai.sources.find(item=>item.id==='src');
  assert.deepEqual([saved.name,saved.template,saved.protocol],['改名',template,protocol]);
  const result=await M.call(s,{messages:[{role:'user',content:'测试'}],retry:false});
  assert.equal(result.message.content,'已收到。');
  assert.deepEqual(f.requests.map(req=>req.url),[template==='anthropic'?'/v1/messages':'/v1/chat/completions']);
  M.removeSource(s,'src');
  assert.ok(!s.settings.ai.sources.some(item=>item.id==='src'));
  assert.ok(!s.settings.ai.models.some(item=>item.sourceId==='src'));
  assert.equal(s.settings.ai.assign.chat,'');
});
test('普通渠道单用途，旧字段不能扩展分类，同址渠道分别保存，换址只清本渠道密钥',()=>{
  const s=state('https://example.invalid/v1','anthropic-native');
  const ai=M.sanitize(M.migrate(s)),src=ai.sources.find(x=>x.id==='src');
  assert.equal(src.kind,'chat');assert.equal(src.kinds,undefined);
  const card={kind:'chat',source:{id:'src',kinds:['chat','image']},expectedExisting:true,updates:[]};
  M.saveCard(s,card);
  assert.throws(()=>M.saveCard(s,{...card,kind:'image'}),/分类/);
  const photo={id:'photo',sourceId:'picture',kind:'image',model:'gpt-image-1',capabilities:[],imageProtocol:'chat-image'};
  assert.throws(()=>M.save(s,{...ai,models:[...ai.models,{...photo,sourceId:'src'}]}),/分类/);
  M.saveCard(s,{source:{id:'picture',baseUrl:src.baseUrl,name:'图片',key:'fixture',kinds:['chat','image']},
    kind:'image',expectedExisting:false,updates:[['photo',photo]]});
  assert.equal(M.resolve(s,'image').imageProtocol,'chat-image');
  const saved=M.sanitize(s.settings.ai).sources.find(x=>x.id==='src');
  assert.equal(saved.protocol,'anthropic-native');assert.equal(saved.kind,'chat');assert.equal(saved.kinds,undefined);
  M.saveCard(s,{...card,expectedKeyRevision:saved.keyRevision,expectedBaseUrl:src.baseUrl,source:{id:'src',baseUrl:'https://changed.invalid/v1'}});
  const changed=s.settings.ai.sources.find(x=>x.id==='src');assert.equal(changed.key,'');assert.notEqual(changed.keyRevision,saved.keyRevision);
  assert.equal(M.resolve(s,'image').key,'fixture');
});
const allowed=['my-relay/claude-sonnet','deepseek-chat','claude-sonnet-4','my-relay/deepseek-v3','openai/gpt-4o-mini','vendor/claude-sonnet','gemini-2.5-pro'];
const denied=['gpt-image-1','relay/dall-e-3','imagen-4','vendor/FLUX.1','fluxdev','midjourney6','sdxlTurbo','stable-diffusion-xl',
    'wanx2','cogview-3','kolors-v2','doubao-seedream-3','qwen-image-edit','gemini-2.5-flash-image','tts-1','whisper-1',
    'text-embedding-3-small','vendor/abc-embeddings','fooReranker123','speech','realtime','audio-preview','embed','mimo-v2.5-asr',
    'FunAudioLLM/SenseVoiceSmall','BAAI/bge-m3','eleven_multilingual_v2','iic/paraformerLarge','FunAudioLLM/CosyVoice2-0.5B',
    'jinaai/jina-embeddings-v3','maidalun1020/bce-embedding-base_v1','relay/bce-base','moka-ai/m3e-base','ElevenLabs/eleven_turbo_v2_5',
    'fish-audio/s1','fishaudio/fish-speech-1.5','MiniMax/speech-2.8-hd','hexgrad/Kokoro-82M','2Noise/ChatTTS','SWivid/F5-TTS',
    'OpenBMB/VoxCPM1.5','vendor/vox-1','openai/gpt-4o-transcribe','acme/asr-v2','FunAudioLLM/SenseVoiceSmall-zh','BAAI/bge-large-zh-v1.5'];
test('第三方对话别名保留，纯非对话型号与目录声明从列表、主聊、回退、好友和直接调用隔离',async()=>{
  const entries=[...allowed,...denied,{id:'alias',kind:'tts'},{id:'opaque',type:'image'},{id:'paint',base_model:'gpt-image-1'},
    {id:'no-chat',supports_chat:false},{id:'pixels',output_modalities:['image']}];
  assert.deepEqual((await M.describeList(entries,{kind:'chat',fetchImpl:null})).map(x=>x.model),allowed);
  for(const name of [...allowed,...denied]){
    const ok=allowed.includes(name),s=state('https://example.invalid'),ai=M.migrate(s);
    const model={...ai.models[0],id:'second',model:name};
    const raw={...ai,models:[...ai.models,model]};
    assert.equal(Chat.status({...raw,assign:{chat:'second'}},{server:true}).ready,ok,name);
    assert.equal(M.isPersonaChatModel(model,raw),ok,name);
    for(const slot of [{chat:'second',chatSelections:['second']},{chatSelections:['main','second']},{chatFallbacks:['second']}]){
      const save=()=>M.save(s,{...raw,assign:{...ai.assign,...slot}});
      if(ok)save();else assert.throws(save,/对话/,name);
    }
    if(!ok){
      assert.equal((await Catalog.metadata(name,{fetchImpl:null})).nonChat,true);
      ai.models.push(model);ai.assign.chatFallbacks=['second'];
      assert.throws(()=>M.resolve(s,'chat',{modelId:'second'}),{code:'PROVIDER_UNCONFIGURED'});
      assert.deepEqual(M.sanitize(ai).assign.chatFallbacks,[]);
    }
  }
});
test('跨分类的主聊、快捷选择、回退和好友绑定均被拒绝',()=>{
  for(const kind of ['image','tts','stt','embedding','rerank']){
    const s=state('https://example.invalid/v1'),ai=M.migrate(s);
    ai.sources.push({id:'other',name:'独立渠道',kind,baseUrl:'https://example.invalid/v1',key:'fixture'});
    ai.models.push({id:'other',model:'opaque',sourceId:'other',kind,capabilities:[]});
    for(const change of [{chat:'other',chatSelections:['other']},{chatSelections:['main','other']},{chatFallbacks:['other']}]){
      assert.throws(()=>M.save(s,{...ai,assign:{...ai.assign,...change}}),/能力不符/);
    }
    assert.equal(M.isPersonaChatModel(ai.models[1],ai),false);
    const mislabeled={...ai.models[1],kind:'chat',capabilities:['text']};
    assert.equal(M.isPersonaChatModel(mislabeled,ai),false);
    assert.equal(Chat.status({...ai,models:[mislabeled],assign:{chat:'other'}},{server:true}).ready,false);
  }
});
test('模型列表超过一千项，三种翻页、不同字段、去重、游标循环和部分失败',async t=>{
  const paths=[];let pages;
  t.mock.method(P,'request',async(_,url)=>{paths.push(url);const page=pages.shift();if(!page)throw Error('断线');return page;});
  const list=()=>M.list({settings:{}},{sourceId:'one',baseUrl:'https://mock.invalid/v1',key:'fake',kind:'image'});
  pages=[{data:Array.from({length:1001},(_,i)=>({id:'a'+i})),next_page_token:'x&y'},{models:[{model:'b'}],nextPageToken:'z'},{data:[{model_id:'c'}],has_more:true,last_id:'c'},{data:[{name:'models/d'},{model:'b'}]}];
  const rows=await list();assert.equal(rows.length,1004);assert.equal(rows.at(-1).model,'d');assert.equal(rows.at(-1).sourceId,'one');
  assert.deepEqual(paths,['/models','/models?page_token=x%26y','/models?pageToken=z','/models?after=c']);
  pages=Array(2).fill({data:[],nextPageToken:'loop'});await assert.rejects(list(),{code:'PROVIDER_MODELS_INCOMPLETE'});
  pages=[{data:[{id:'a'}],nextPageToken:'next'}];await assert.rejects(list(),/第 2 页/);
  pages=[{data:[{id:'a'}],nextPageToken:'next'},{}];await assert.rejects(list(),{code:'PROVIDER_MODELS_INCOMPLETE'});
});
test('Ollama 本机与精确白名单，配对及备份标记无权自行开启，免密与本机权限分开',async t=>{
  const baseUrl='http://127.0.0.1:11434/v1',s=state(baseUrl);
  Object.assign(s.settings.ai.sources[0],{allowNoKey:true,template:'ollama',key:'',noKeyReady:true,localMode:true});
  assert.throws(()=>M.resolve(s),{code:'PROVIDER_UNCONFIGURED'});
  await Address.run(true,async()=>{
    assert.ok(M.resolve(s).allowNoKey);
    await P.destination(baseUrl,'/models',100,{noKey:true});
    await assert.rejects(P.destination('http://127.0.0.1:1234','/models',100,{noKey:true}),{code:'PROVIDER_SSRF'});
    await assert.rejects(P.destination(baseUrl,'',100,{publicOnly:true}),{code:'PROVIDER_SSRF'});
  });
  process.env.PIPI_PROVIDER_HOSTS='127.0.0.1:11434';
  assert.ok(M.resolve(s).allowNoKey);
  await Address.run({localMode:true,companion:true},async()=>{
    assert.throws(()=>M.resolve(s),{code:'PROVIDER_UNCONFIGURED'});
    await assert.rejects(P.destination(baseUrl,'/models'),{code:'PROVIDER_SSRF'});
  });
  const f=await fixture(t,res=>res.end('{"data":[{"id":"demo"}]}'));
  await M.list(s,{baseUrl:f.baseUrl,allowNoKey:true,kind:'chat'});assert.equal(f.requests[0].headers.authorization,undefined);
});
test('导入的本机免密配置须重新授权，同址旧配置不得借导入提权',async()=>{
  for(const existing of [false,true])await Address.run(true,async()=>{
    const baseUrl='http://127.0.0.1:11434/v1';
    const s=existing?state(baseUrl):{settings:{}},ai=M.sanitize(M.migrate(state(baseUrl)));
    const source=ai.sources.find(x=>x.id==='src');
    Object.assign(source,{template:'ollama',allowNoKey:true,noKeyReady:true,localAccessPending:false,confirmLocalAccess:true,clearKey:true});
    M.save(s,ai,{restoring:true});
    assert.equal(M.sanitize(s.settings.ai).sources.find(x=>x.id==='src').localAccessPending,true);
    assert.throws(()=>M.resolve(s),{code:'PROVIDER_UNCONFIGURED'});
    await assert.rejects(M.list(s,{sourceId:'src',allowNoKey:true}),{code:'PROVIDER_UNCONFIGURED'});
    const confirm=()=>M.saveCard(s,{kind:'chat',source:{id:'src',confirmLocalAccess:true},expectedExisting:true,updates:[]});
    Address.run({localMode:true,companion:true},confirm);
    assert.throws(()=>M.resolve(s),{code:'PROVIDER_UNCONFIGURED'});
    confirm();assert.equal(M.resolve(s).allowNoKey,true);
  });
});
test('混合 A/AAAA、IPv4 映射与元数据拒绝，3xx 不跳转',async t=>{
  t.mock.method(dns,'lookup',async()=>[{address:'8.8.8.8',family:4},{address:'0:0:0:0:0:ffff:7f00:1',family:6}]);
  await assert.rejects(P.destination('https://mock.invalid','/models'),{code:'PROVIDER_SSRF'});
  for(const host of ['169.254.169.254','100.100.100.200','[fd00:ec2::254]','[::ffff:169.254.169.254]','192.168.0.1'])
    await assert.rejects(P.destination('http://'+host,'/models'),{code:'PROVIDER_SSRF'});
  const f=await fixture(t,res=>res.writeHead(302,{location:'http://127.0.0.1'}).end());
  await assert.rejects(P.request({baseUrl:f.baseUrl,key:'fake'},'/models',{method:'GET'}),{code:'PROVIDER_REDIRECT'});
  assert.equal(f.requests.length,1);
});

function snapshotFixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'w1-snapshot-'));
  const apps=new Set(),password='Test-only!'+require('node:crypto').randomUUID();
  t.after(async()=>{for(const app of apps)await app.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:3});});
  async function start(name,cookie=''){
    const app=createApp({dataDir:path.join(root,name),host:'127.0.0.1',port:0,mediaTimers:false});
    apps.add(app);await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    let csrf='';
    async function api(route,body){
      const send=async()=>{
        const binary=Buffer.isBuffer(body);
        const result=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,Origin:origin,'X-CSRF-Token':csrf,
          'Content-Type':binary?'application/x-tar':'application/json'},body:binary?body:JSON.stringify(body)});
        if(result.headers.get('set-cookie'))cookie=result.headers.get('set-cookie').split(';')[0];
        const value=route.includes('/download?')?Buffer.from(await result.arrayBuffer()):await result.json();
        if(value.csrfToken)csrf=value.csrfToken;
        return {status:result.status,value};
      };
      const result=await restoreWhenIdle(send);
      assert.equal(result.status,200,route+' '+result.value.error);
      return result.value;
    }
    if(!cookie)await api('/api/setup',{displayName:'隔离测试',password});
    await api('/api/status');
    return {api,get cookie(){return cookie;},async close(){await app.close();apps.delete(app);}};
  }
  return start;
}

test('旧 JSON、流式 TAR、配对首次快照分别恢复、保存、重启、再导入',async t=>{
  const start=snapshotFixture(t);
  const source=await start('source'),api=source.api;
  const {settings:{ai}}=await api('/api/state');
  const add=(id,kind,fields={})=>ai.models.push({id,kind,model:id,sourceId:kind==='chat'?'custom':'custom-'+kind,capabilities:kind==='chat'?['text']:[],...fields});
  for(const kind of ['chat','image','tts'])ai.sources.push({id:kind==='chat'?'custom':'custom-'+kind,kind,name:'隔离',baseUrl:'https://example.invalid/v1',key:'NOT-A-KEY',protocol:'gemini-native'});
  add('main','chat');add('fallback','chat');add('pic','image',{imageProtocol:'chat-image',editFormat:'single'});add('tts','tts',{protocol:'openai-speech'});
  Object.assign(ai.assign,{chat:'main',chatFallbacks:['fallback'],chatSelections:['main'],image:'pic',tts:'tts'});
  await api('/api/engine/models',{ai});
  const legacy=await api('/api/backup',{includeModelKeys:true});
  const prep=await api('/api/backup/prepare',{includeKeys:true,includeMedia:true});
  const tar=await api('/api/backup/download?token='+prep.token);
  const status=await api('/api/status');
  const {backup}=await api('/api/phone/snapshot',{session:status.appSessionScope,installationId:status.appearance.installationId,dataVersion:status.phoneDataVersion});
  const single=structuredClone(legacy);
  const old=single.state.settings.ai.sources.find(x=>x.id==='custom');
  delete old.protocol;delete old.kinds;old.kind='chat';
  single.state.settings.ai.models=single.state.settings.ai.models.filter(m=>m.kind==='chat');
  Object.assign(single.state.settings.ai.assign,{image:'',tts:''});
  const mixed=structuredClone(legacy),mixedAI=mixed.state.settings.ai;
  mixedAI.sources=mixedAI.sources.filter(x=>!x.id.startsWith('custom-'));
  const previous=mixedAI.sources.find(x=>x.id==='custom');delete previous.kind;previous.kinds=['chat','tts','image'];
  for(const model of mixedAI.models)model.sourceId='custom';
  mixed.modelKeys=mixed.modelKeys.filter(x=>x.sourceId==='custom');
  for(const [name,data] of Object.entries({legacy,tar,backup,single,mixed})){
    let target=await start(name);
    async function check(){
      const a=(await target.api('/api/state')).settings.ai;
      const source=a.sources.find(x=>x.id==='custom');
      assert.equal(source.keySet,true);assert.equal(a.assign.chat,'main');assert.deepEqual(a.assign.chatFallbacks,['fallback']);
      assert.equal(source.protocol,name==='single'?'openai-compatible':'gemini-native');
      assert.equal(source.kind,'chat');assert.equal(source.kinds,undefined);
      for(const model of a.models){
        const channel=a.sources.find(x=>x.id===model.sourceId);
        assert.equal(channel.kind,model.kind);assert.equal(channel.keySet,true);
      }
      if(name!=='single'){
        assert.equal(a.models.find(x=>x.id==='pic').imageProtocol,'chat-image');
        assert.equal(a.models.find(x=>x.id==='pic').editFormat,'single');
        assert.equal(a.models.find(x=>x.id==='tts').protocol,'openai-speech');
      }
      return a;
    }
    const restore=()=>name==='tar'?target.api('/api/restore/tar',data):target.api('/api/restore',{backup:data,confirm:true});
    await restore();
    const saved=await check();
    await target.api('/api/engine/models',{ai:saved});
    await target.close();target=await start(name,target.cookie);
    await check();await restore();await check();await target.close();
  }
});

test('免密图片源按运行端授权同时放行聊天工具声明和执行',async()=>{
  const S=require('../lib/state.cjs'),Photos=require('../lib/engine/photo-actions.cjs'),s=S.initial();
  require('../lib/engine/registry.cjs').ensure(s);S.apply(s,'role.save',{name:'测试'});
  const ai=s.settings.ai,role=s.roles[0];
  ai.sources.push({id:'local',name:'隔离',baseUrl:'http://127.0.0.1:11434/v1',allowNoKey:true,key:'',kinds:['image']});
  ai.models.push({id:'pic',model:'image-test',kind:'image',sourceId:'local',enabled:true,capabilities:[]});ai.assign.image='pic';
  const run=()=>Photos.execute({mode:'scene',description:'天空'},{getState:()=>s,roleId:role.id,startPhoto:()=>true});
  await Address.run(true,async()=>{
    assert.ok(M.hasReadyImageModel(s));assert.equal(Photos.definitionFor(s,role).length,1);
    assert.equal(await run(),true);
  });
  await Address.run({localMode:true,companion:true},async()=>{
    assert.equal(Photos.definitionFor(s,role).length,0);await assert.rejects(run(),/请先配置生图模型/);
  });
});

function oldChannels(backup,count,single=false){
  const ai=backup.state.settings.ai;
  for(let i=0;i<count+Number(single);i++){
    const id='relay-'+i,baseUrl='https://example.invalid/v1',kinds=i===count?['chat']:['chat','image','tts'];
    ai.sources.push({id,name:'旧渠道 '+i,kinds,baseUrl});
    backup.modelKeys.push({sourceId:id,baseUrl,key:'TEST-ONLY-'+i});
    for(const kind of kinds)ai.models.push({id:id+'-'+kind,sourceId:id,kind,model:kind==='chat'?'deepseek-chat':kind==='tts'?'tts-1':'gpt-image-1',
      capabilities:kind==='chat'?['text']:[]});
  }
  Object.assign(ai.assign,{chat:'relay-0-chat',chatSelections:['relay-0-chat'],tts:'relay-0-tts',image:'relay-0-image'});
  return ai;
}
for(const [count,single,size] of [[32,true,101],[33,false,103],[36,false,112]])test('旧多用途渠道拆分为 '+size+' 条后可保存、改名及带密钥 JSON/TAR 往返',async t=>{
  const start=snapshotFixture(t),{api}=await start('legacy');
  const backup=await api('/api/backup',{includeModelKeys:true});
  const old=oldChannels(backup,count,single);
  assert.equal(old.sources.length,4+count+Number(single));
  const restore=backup=>api('/api/restore',{backup,confirm:true});
  await restore(backup);
  async function check(request,name){
    const {settings:{ai}}=await request('/api/state');
    assert.equal(ai.sources.length,size);
    assert.equal(ai.sources.find(x=>x.id==='relay-0').name,name);
    assert.equal(ai.assign.chat,'relay-0-chat');assert.equal(ai.assign.tts,'relay-0-tts');assert.equal(ai.assign.image,'relay-0-image');
    for(const model of ai.models){
      const source=ai.sources.find(x=>x.id===model.sourceId);
      assert.equal(source.kind,model.kind);assert.equal(source.keySet,true);
    }
    const exported=await request('/api/backup',{includeModelKeys:true});
    assert.equal(exported.modelKeys.length,size-4);
    for(const {sourceId,key} of exported.modelKeys){
      const id=ai.models.find(m=>m.sourceId===sourceId).id;
      assert.equal(key,'TEST-ONLY-'+id.split('-')[1]);
    }
    return {ai,exported};
  }
  const {ai}=await check(api,'旧渠道 0');
  await api('/api/engine/models',{ai});
  await api('/api/engine/models/card',{kind:'chat',source:{id:'relay-0',name:'改名'},updates:[],expectedExisting:true});
  const {exported}=await check(api,'改名');
  const {token}=await api('/api/backup/prepare',{includeKeys:true,includeMedia:true});
  const tar=await api('/api/backup/download?token='+token);
  for(const type of ['json','tar']){
    const {api:request}=await start(type);
    if(type==='tar')await request('/api/restore/tar',tar);
    else await request('/api/restore',{backup:exported,confirm:true});
    await check(request,'改名');
  }
});

test('旧单字段渠道挂有 TTS，改名、整表保存和 JSON 恢复不会向隔离渠道复制密钥',async t=>{
  const start=snapshotFixture(t),{api}=await start('legacy');
  const backup=await api('/api/backup',{includeModelKeys:true}),ai=oldChannels(backup,1);
  const relay=ai.sources.find(x=>x.id==='relay-0');
  delete relay.kinds;relay.kind='chat';
  ai.models=ai.models.filter(m=>m.kind!=='image');ai.assign.image='';
  const check=data=>{
    const voice=data.models.find(x=>x.kind==='tts'),chat=data.models.find(x=>x.kind==='chat');
    assert.equal(chat.sourceId,relay.id);assert.equal(data.assign.chat,chat.id);assert.equal(data.assign.tts,'');
    assert.notEqual(voice.sourceId,relay.id);assert.equal(voice.enabled,false);
    const copy=data.sources.find(x=>x.id===voice.sourceId);
    assert.equal(copy.kind,'tts');assert.equal(copy.keySet,false);assert.ok(!copy.allowNoKey);
    assert.equal(data.sources.find(x=>x.id===relay.id).keySet,true);
  };
  const local={settings:{ai:structuredClone(ai)}};
  Object.assign(local.settings.ai.sources.find(x=>x.id===relay.id),{key:'TEST-ONLY-0',allowNoKey:true});
  M.migrate(local);check(M.sanitize(local.settings.ai));
  M.saveCard(local,{source:{id:relay.id,name:'本机改名'},kind:'chat',expectedExisting:true,updates:[]});
  M.save(local,M.sanitize(local.settings.ai));check(M.sanitize(local.settings.ai));
  await api('/api/restore',{backup,confirm:true});
  check((await api('/api/state')).settings.ai);
  await api('/api/engine/models/card',{kind:'chat',source:{id:relay.id,name:'改名'},updates:[],expectedExisting:true});
  const saved=(await api('/api/state')).settings.ai;check(saved);
  await api('/api/engine/models',{ai:saved});
  const out=await api('/api/backup',{includeModelKeys:true});
  assert.deepEqual(out.modelKeys,backup.modelKeys);
  await api('/api/restore',{backup:out,confirm:true});
  check((await api('/api/state')).settings.ai);
});

test('专用型号仅有 ID 或手填也不会发出任何聊天请求，旧主聊、快捷、回退和好友引用一并清理',async t=>{
  const S=require('../lib/state.cjs'),f=await fixture(t,res=>res.end(JSON.stringify(response('openai-compatible',false))));
  const messages=[{role:'user',content:'测试'}];
  assert.deepEqual(await M.describeList(denied.map(id=>({id})),{kind:'chat',fetchImpl:null}),[]);
  for(const name of denied){
    const s=S.initial();
    s.settings.ai=state(f.baseUrl,'openai-compatible',{stream:false}).settings.ai;
    const ai=M.migrate(s),model={...ai.models[0],model:name};
    assert.throws(()=>M.saveCard(s,{kind:'chat',source:{id:'src'},updates:[['main',model]],expectedExisting:true}),/不能用于对话/,name);
    ai.models[0]=model;
    Object.assign(ai.assign,{chatSelections:['main'],chatFallbacks:['main'],compress:'main'});
    const role={modelId:'main',rolePersonaId:'preset',personaModel:true};
    s.roles=[role];s.rolePersonas=[{id:'preset',modelId:'main'}];
    assert.equal(M.personaModelId(ai,'chat',role),'',name);
    assert.throws(()=>S.apply(s,'rolePersona.save',{name:'测试',prompt:'正文',modelId:'main'}),/对话分组/,name);
    await assert.rejects(M.call(s,{messages,role}),{code:'PROVIDER_UNCONFIGURED'},name);
    M.migrate(s);
    assert.equal(model.enabled,false,name);assert.equal(ai.assign.chat,'');assert.equal(ai.assign.compress,'');
    assert.deepEqual(ai.assign.chatSelections,[]);assert.deepEqual(ai.assign.chatFallbacks,[]);
    assert.equal(role.modelId,'');assert.equal(role.personaModel,undefined);assert.equal(s.rolePersonas[0].modelId,'');
    await assert.rejects(M.call(s,{messages,modelId:'main'}),{code:'PROVIDER_UNCONFIGURED'},name);
  }
  assert.deepEqual(f.requests,[]);
  for(const name of allowed){
    const s=state(f.baseUrl,'openai-compatible',{stream:false});
    s.settings.ai.models[0].model=name;
    await M.call(s,{messages,retry:false});
  }
  assert.deepEqual(f.requests.map(r=>r.body.model),allowed);
});

test('正常主聊故障时，旧回退中的专用型号不接收故障重试',async t=>{
  const f=await fixture(t,res=>{res.writeHead(503);res.end('unavailable');}),s=state(f.baseUrl,'openai-compatible',{stream:false});
  const ai=M.migrate(s);
  for(const [index,model] of denied.entries()){
    const id='spare-'+index;
    ai.models.push({...ai.models[0],id,model});ai.assign.chatFallbacks.push(id);
  }
  await assert.rejects(M.call(s,{messages:[{role:'user',content:'测试'}]}));
  assert.ok(f.requests.length>0);
  assert.ok(f.requests.every(r=>r.body.model===ai.models[0].model));assert.deepEqual(ai.assign.chatFallbacks,[]);
});

test('渠道和密钥数量仍有上限，超大输入在拆分或读取密钥前被拒绝',()=>{
  const s=state('https://example.invalid/v1'),ai=M.migrate(s);
  const tooMany={...ai,sources:Array(701).fill(ai.sources[0])};
  assert.throws(()=>M.save(s,tooMany),/模型配置格式无效/);
  const keys=Array.from({length:705},(_,i)=>({sourceId:'missing-'+i,baseUrl:'https://example.invalid',key:'TEST-ONLY'}));
  assert.throws(()=>M.restoreBackupKeys(ai,keys),/密钥备份格式无效/);
  assert.equal(M.restoreBackupKeys(ai,keys.slice(0,704)).skippedModelKeys,704);
  assert.throws(()=>M.save(s,{...ai,models:Array(1001).fill(ai.models[0])}),/模型配置格式无效/);
});

test('旧 JSON 恢复清掉误标对话的专用型号引用，仍可改名并整表保存',async t=>{
  const {api}=await snapshotFixture(t)('invalid-chat');
  const backup=await api('/api/backup',{includeModelKeys:true});
  const ai=oldChannels(backup,0,true);
  const ids=denied.map((model,i)=>{
    const id='bad-'+i;
    ai.models.push({...ai.models[0],model,id,enabled:true});
    return id;
  });
  const special=['FunAudioLLM/SenseVoiceSmall','BAAI/bge-m3','eleven_multilingual_v2'].map(name=>ids[denied.indexOf(name)]);
  Object.assign(ai.assign,{chat:special[0],chatSelections:[...special,'relay-0-chat'],chatFallbacks:[special[2],special[1]],image:'',tts:''});
  await api('/api/restore',{backup,confirm:true});
  const saved=(await api('/api/state')).settings.ai;
  assert.equal(saved.assign.chat,'');assert.deepEqual(saved.assign.chatSelections,['relay-0-chat']);
  assert.deepEqual(saved.assign.chatFallbacks,[]);
  assert.deepEqual(saved.models.filter(model=>model.enabled===false).map(m=>m.id),ids);
  await api('/api/engine/models',{ai:saved});
  await api('/api/engine/models/card',{kind:'chat',source:{id:'relay-0',name:'兼容改名'},updates:[],expectedExisting:true});
  await api('/api/engine/models/assign',{assign:{chat:'relay-0-chat'}});
  assert.equal((await api('/api/state')).settings.ai.assign.chat,'relay-0-chat');
});
