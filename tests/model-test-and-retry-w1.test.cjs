// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const S=require('../lib/state.cjs'),M=require('../lib/engine/models.cjs'),P=require('../lib/engine/pipeline.cjs');
const AI=require('../lib/providers.cjs'),{testConnection}=require('../lib/engine/model-test.cjs');
const Network=require('../public/network-request.js');
const {streamingModelApi}=require('./reply-model-fixture.cjs');
const wire=value=>'data: '+JSON.stringify(value)+'\n\n';
const frame=(delta,finish_reason=null)=>wire({choices:[{index:0,delta,finish_reason}]});
const tool={type:'function',function:{name:'test_action',parameters:{type:'object',properties:{}}}};
const partialTool={index:0,id:'once',type:'function',function:{name:'test_action',arguments:'{"value":'}};
const reply=content=>JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]});
async function fixture(t,handle){
  const calls=[],usage=[],server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const call={url:req.url,method:req.method,body:req.headers['content-type']==='application/json'?JSON.parse(Buffer.concat(chunks)):{}};
    calls.push(call);handle(call,res,calls.length);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(()=>{server.closeAllConnections();server.close();if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:8192,source:'metadata'}));
  const s=S.initial();S.apply(s,'role.save',{name:'测试',prompt:'测试角色。'});
  require('../lib/engine/registry.cjs').ensure(s);
  const role=s.roles[0],source={id:'mock',name:'offline',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'offline'};
  const models=['main','backup','image','embedding','rerank'].map(id=>({id,model:id,kind:['main','backup'].includes(id)?'chat':id,sourceId:'mock',capabilities:['text','tool_use'],extraBody:{},timeoutSeconds:5}));
  const sources=['chat','image','embedding','rerank','stt','tts'].map(kind=>({...source,kind,id:kind==='chat'?'mock':'mock-'+kind}));
  for(const m of models)if(m.kind!=='chat')m.sourceId='mock-'+m.kind;
  s.settings.ai={sources,models,assign:{chat:'main',chatFallbacks:['backup']}};
  M.migrate(s);
  let actions=0;
  const run=options=>P.run({getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:role.id,tools:[tool],executeTool:()=>{actions++;},onUsage:r=>usage.push(r),...options});
  const add=(sender,text)=>S.message(s,role,sender,text);
  return {s,add,run,usage,calls,actions:()=>actions};
}
for(const [label,payload] of [
  ['半截文字',frame({content:'半句'})],
  ['半截工具',frame({tool_calls:[partialTool]})],
  ['无终态',frame({role:'assistant'})],
  ['有结束标记但参数仍残缺',frame({tool_calls:[partialTool]},'tool_calls')],
  ['仅推理后 EOF',frame({reasoning_content:'片段'})],
  ['200 输出后报错',frame({content:'半句'})+wire({error:{code:503,message:'暂时不可用'}})],
  ['输出后拒绝流',frame({content:'半句'})+wire({error:{code:400,message:'stream unsupported'}})],
  ['输出后报超窗',frame({tool_calls:[partialTool]})+wire({error:{code:400,message:'context length exceeded'}})],
  ['损坏帧',frame({content:'半句'})+'data: {"choices":']
])test('断流不重发、不切备、不执行工具、只记一次 — '+label,async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const f=await fixture(t,(_,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(payload);});
  f.add('user','测试');
  await assert.rejects(f.run({modelApi:streamingModelApi}));
  assert.deepEqual([f.calls.filter(x=>x.body.model==='main').length,f.calls.filter(x=>x.body.model==='backup').length,f.actions(),f.usage.length],[1,0,0,1]);
  const Usage=require('../lib/engine/usage.cjs');Usage.record(f.s,f.usage[0]);
  assert.equal(Usage.ensure(f.s).summary.count,1);assert.equal(f.s.engine.usage[0].error,f.usage[0].error);
  assert.equal(f.usage[0].success,false);assert.match(f.usage[0].error,/未收到完整结果|中断/);
});

test('首帧明确 400 可缩窗一次，已生成的文字截断另计',async t=>{
  const f=await fixture(t,(_,res,n)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end(n===1?wire({error:{code:'context_length_exceeded',status:400,message:'maximum context length is 2048 tokens'}}):frame({content:'保留正文。'},'length'));
  });
  require('../lib/engine/registry.cjs').apply(f.s,'compression',{strategy:'truncate'});
  for(let i=0;i<7;i++){f.add('user','旧问'+i+'甲'.repeat(460));f.add('assistant','旧答'+i+'乙'.repeat(460));}
  f.add('user','本轮完整输入');
  let truncated=0;
  assert.equal(await f.run({modelApi:streamingModelApi,onTruncated:()=>truncated++}),'保留正文。');
  assert.equal(truncated,1);assert.deepEqual(f.calls.map(x=>x.body.model),['main','main']);
  assert.ok(P.estimate(f.calls[0].body)>2048&&P.estimate(f.calls[1].body)<2048);
  assert.match(JSON.stringify(f.calls[1]),/本轮完整输入/);assert.equal(f.usage.length,2);
});
for(const stream of [false,true])test('完整空 stop 仍可重试并切备，日志与请求一一对应 '+(stream?'SSE':'JSON'),async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const f=await fixture(t,({body},res)=>{
    const content=body.model==='main'?'':'备用回复。';
    res.end(stream?frame({content},'stop'):reply(content));
  });
  f.add('user','测试');assert.equal(await f.run({modelApi:stream?streamingModelApi:undefined}),'备用回复。');
  assert.deepEqual(f.calls.map(x=>x.body.stream),[stream,stream,stream]);
  assert.deepEqual(f.calls.map(x=>x.body.model),['main','main','backup']);assert.deepEqual(f.usage.map(r=>r.phase),['initial','retry','fallback']);
});
for(const partial of [true,false])test('后台记忆失败范围有界，断流不再次补扫 '+partial,async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const f=await fixture(t,(_,res)=>res.end(partial?frame({content:'半截'}):reply('')));
  const Memory=require('../lib/engine/modules/memory.cjs'),s=f.s,roleId=s.roles[0].id,now=Date.now();
  f.add('user','我喜欢蓝色');
  require('../lib/engine/registry.cjs').apply(s,'memory',{enabled:true,autoExtract:true});
  s.engine.data.memory={cursors:{[roleId]:{roundsSinceExtract:1,lastTurnAt:now-7200000}}};
  for(let i=0;i<4;i++){
    await Memory.jobs[0].run({roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),now:now+i*86400000,isBusy:()=>false,signal:new AbortController().signal,onUsage:r=>f.usage.push(r)});
    assert.equal(f.usage.length,f.calls.length);
    assert.equal(f.calls.length,partial?1:Math.min(3,i+1));
  }
  assert.equal(s.engine.data.memory.cursors[roleId].failedRanges[0].paused,true);
});
test('显式关闭流式不发送流参数，开启保留用户设置及小上限',async t=>{
  const f=await fixture(t,(_,res)=>res.end(reply('正确。')));
  for(const stream of [false,true]){
    const stream_options={include_usage:false,include_obfuscation:false};
    f.s.settings.ai.models[0].extraBody={stream,stream_options,max_tokens:3};
    await M.call(f.s,{messages:[{role:'user',content:'短答'}]});
    const {body}=f.calls.at(-1);assert.equal(body.stream,stream);assert.equal(body.max_tokens,3);assert.deepEqual(body.stream_options,stream?stream_options:undefined);
  }
});
const Routes=require('../lib/routes/engine.cjs');
function services(s,stationProbeRequest){
  return {options:{stationProbeRequest},runtime:{active:0},inFlight:0,backgroundInFlight:0,
    authorized(){},assertWritable(){},checkProviderUrls(){},rate(){},read:()=>structuredClone(s),readMeta:()=>structuredClone(s),
    mutate:fn=>({value:fn(s),state:s}),json:(_,status,body)=>({status,body}),stateResponse:(_,state,extra)=>({ai:M.sanitize(state.settings.ai),...extra})};
}
for(const mode of ['stationPreset','full','station','probe','custom'])test('无 Key 恢复后补填密钥只绑定已核验或手选的内置用途 '+mode,async t=>{
  const fs=require('node:fs'),path=require('node:path'),restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
  const dataDir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'w1-station-')),calls=[];
  const keys={'pipi-voice':'voice-fixture','pipi-image':'image-fixture'};
  const app=require('../server.cjs').createApp({host:'127.0.0.1',port:0,dataDir,stationProbeRequest:async(c,path,opts)=>{
    calls.push([c.id,opts.method,path,c.key===keys[c.id]]);
    return {data:[{id:c.id==='pipi-voice'?'breeze-tts-2':'gpt-image-other'}]};
  }});
  t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port;
  let cookie='',csrf='';
  async function request(route,body){
    const res=await fetch(origin+'/api/'+route,{method:body?'POST':'GET',
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});
    const value=await res.json();
    cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie;csrf=value.csrfToken||csrf;
    return {status:res.status,value};
  }
  const ok=({status,value})=>{assert.equal(status,200,value.error);return value;};
  ok(await request('setup',{password:'Fixture-only-station_2026!',displayName:'隔离测试'}));
  const backup=ok(await request('backup'));
  assert.equal(backup.modelKeys,undefined);
  backup.state.settings.ai.models=[
    {id:'saved-tts',sourceId:'pipi-voice',kind:'tts',model:'breeze-tts-2',enabled:true,capabilities:[]},
    {id:'saved-image',sourceId:'pipi-image',kind:'image',model:'gpt-image-2',enabled:true,capabilities:[]}
  ];
  const ai=ok(await restoreWhenIdle(()=>request('restore',{backup,confirm:true}))).state.settings.ai;
  const assigned=ai=>[ai.assign.tts,ai.assign.image];
  const keyFlags=ai=>Object.keys(keys).map(id=>ai.sources.find(s=>s.id===id).keySet);
  assert.deepEqual(assigned(ai),['','']);assert.deepEqual(keyFlags(ai),[false,false]);
  assert.deepEqual(ai.models.filter(m=>m.enabled).map(m=>m.id),['saved-tts','saved-image']);
  const expectedKeyRevisions=Object.fromEntries(ai.sources.map(s=>[s.id,s.keyRevision]));
  const station=mode==='station'||mode==='probe';
  if(!station)for(const source of ai.sources)if(keys[source.id])source.key=keys[source.id];
  if(mode==='custom'){
    ai.sources.push({id:'custom',name:'兼容渠道',protocol:'openai-compatible',baseUrl:'https://custom.invalid/v1',key:'custom-fixture'});
    ai.models.push({id:'custom-tts',sourceId:'custom',kind:'tts',model:'example',capabilities:[]});
    ai.assign.image='saved-image';
  }
  const result=ok(station?await request('engine/models/station',{keys,expectedKeyRevisions,probe:mode==='probe'}):
    await request('engine/models',{ai,...(mode==='stationPreset'&&{stationPreset:true})}));
  const expected=mode==='probe'?['saved-tts','']:mode==='custom'?['custom-tts','saved-image']:['',''];
  const saved=result.state.settings.ai;
  assert.deepEqual(keyFlags(saved),[true,true]);
  assert.deepEqual(calls.sort(),mode==='probe'?[['pipi-image','GET','/models',true],['pipi-voice','GET','/models',true]]:[]);
  assert.deepEqual(assigned(saved),expected);
  assert.deepEqual(assigned(ok(await request('state')).settings.ai),expected);
  if(mode==='custom'){
    saved.sources.find(s=>s.id==='pipi-image').key='replacement-fixture';
    delete saved.assign.image;
    assert.deepEqual(assigned(ok(await request('engine/models',{ai:saved})).state.settings.ai),expected);
  }
});
test('内置站按 Key 目录逐项求交，保留原选择，不信请求体伪造列表',async()=>{
  const s=S.initial(),received=[];
  const routes=Routes.create(services(s,async(c,path,opts)=>{
    received.push(c.id);assert.equal(opts.method,'GET');assert.equal(path,'/models');
    return {data:[{id:({'pipi-voice':'speech-2.8-hd','pipi-auxiliary':'mimo-v2.5-asr','pipi-image':'gpt-image-2'})[c.id]}]};
  }));
  const keys={'pipi-voice':'voice','pipi-auxiliary':'aux','pipi-image':'image'};
  const request=()=>routes.postEngineModelsStation({},null,'local',{keys,probe:true,lists:{'pipi-voice':['breeze-tts-2']},
    expectedKeyRevisions:Object.fromEntries(M.sanitize(s.settings.ai).sources.map(x=>[x.id,x.keyRevision]))});
  const {body,status}=await request();assert.equal(status,200);assert.equal(received.length,3);
  assert.deepEqual(body.ai.models.map(x=>x.model).sort(),['gpt-image-2','mimo-v2.5-asr','speech-2.8-hd']);
  assert.equal(M.resolve(s,'tts').sourceTemplate,'minimax');
  for(const purpose of ['voiceUnderstanding','embedding','rerank']){
    assert.equal(body.ai.assign[purpose],'');assert.equal(body.purposeResults.find(x=>x.purpose===purpose).status,'missing');
  }
  assert.equal(body.purposeResults.filter(x=>x.status==='verified').length,3);
  const before=structuredClone(body.ai.assign);keys['pipi-voice']='changed';
  const next=(await request()).body;assert.deepEqual(next.ai.assign,before);assert.equal(next.purposeResults.find(x=>x.purpose==='tts').status,'preserved');
});
test('没有核验结果、被停用或近似型号时不自动创建模型',()=>{
  const s=S.initial();M.configureStation(s,{'pipi-voice':'abc'});
  M.configureStation(s,{'pipi-voice':'xyz'},{lists:{'pipi-voice':['speech-2.8-hd-other',{id:'breeze-tts-2',available:false},{id:'speech-2.8-hd',status:'offline'}]}});
  assert.equal(s.settings.ai.models.length,0);assert.equal(s.settings.ai.assign.tts,'');
});
test('语音、图片和辅助型号不会被自动选为主对话',async()=>{
  const names=['speech-2.8-hd','chatgpt-image-latest','Qwen/Qwen3-VL-Reranker-8B','Qwen/Qwen3-VL-Embedding-8B'];
  assert.deepEqual(await M.describeList(names,{kind:'chat',builtin:{id:'pipi'},fetchImpl:null}),[]);
});
test('对话分项经路由，视觉有真图，工具只看协议，禁备用且不改变设置',async t=>{
  const f=await fixture(t,({body},res,n)=>{
    if(n===4){res.writeHead(503);return res.end('{}');}
    if(body.tools&&n===3)return res.end(JSON.stringify({choices:[{finish_reason:'tool_calls',message:{tool_calls:[{id:'one',type:'function',function:{name:body.tools[0].function.name,arguments:'{}'}}]}}]}));
    res.end(reply('OK'));
  });
  f.s.settings.ai.models[0].capabilities=['text'];
  const before=structuredClone(f.s),routes=Routes.create({...services(f.s),...require('./fixtures/action-drafts.cjs').receiptStore(t)});
  const run=testMode=>routes.postEngineModelsTest(null,'local',{requestId:crypto.randomUUID(),modelId:'main',testMode});
  for(const mode of ['basic','vision','tools'])assert.equal((await run(mode)).body.testMode,mode);
  assert.equal(typeof f.calls[0].body.messages[0].content,'string');
  const part=f.calls[1].body.messages[0].content.find(x=>x.type==='image_url');
  assert.equal(S.image(part.image_url.url),part.image_url.url);
  assert.equal(f.calls[2].body.tools.length,1);assert.equal(f.calls[2].body.tools[0].function.name,'read_probe');
  await assert.rejects(run('basic'),{upstreamStatus:503});await assert.rejects(run('tools'),/工具调用/);
  await assert.rejects(run('generate'),{code:'UNSUPPORTED_TEST'});
  assert.equal(f.calls.length,5);assert.ok(f.calls.every(x=>x.body.model==='main'));assert.deepEqual(f.s,before);
});
const png='iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC';
test('图片默认只 GET，生成必须确认且并发仅发一张，实测 13×9',async t=>{
  const ready=Promise.withResolvers();
  const f=await fixture(t,(call,res)=>call.method==='GET'?res.end(JSON.stringify({data:[{id:'image'}]})):ready.resolve(res));
  const routes=Routes.create({...services(f.s),...require('./fixtures/action-drafts.cjs').receiptStore(t)}),run=opts=>routes.postEngineModelsTest(null,'local',{requestId:crypto.randomUUID(),modelId:'image',...opts});
  const list=await run();assert.equal(list.body.listed,true);assert.equal(f.calls[0].method,'GET');
  for(const confirmPaidTest of [undefined,false,1,'true'])await assert.rejects(run({testMode:'generate',confirmPaidTest}),{code:'PAID_TEST_CONFIRMATION_REQUIRED'});
  const params={testMode:'generate',confirmPaidTest:true},pending=run(params);
  const res=await ready.promise;await assert.rejects(run(params),{code:'MODEL_TEST_BUSY',status:409});
  res.end(JSON.stringify({data:[{b64_json:png}]}));
  const {body}=await pending;assert.deepEqual([body.width,body.height],[13,9]);assert.match(body.detail,/13.*9/);
  assert.equal(f.calls.length,2);assert.equal(f.calls[1].body.n,1);assert.equal(f.calls[1].method,'POST');
});
test('嵌入维度及有限数、重排索引与有限数必须真实有效',async t=>{
  let response;const f=await fixture(t,(_,res)=>res.end(response));
  const model=f.s.settings.ai.models.find(x=>x.id==='embedding');model.extraBody={dimensions:2};
  const run=()=>testConnection(f.s,'embedding');
  response='{"data":[{"embedding":[1]}]}';await assert.rejects(run(),/期望 2 维.*返回 1 维/);
  response='{"data":[{"embedding":[1e999,1]}]}';await assert.rejects(run(),/向量格式/);
  response='{"data":[{"embedding":[1,2]}]}';assert.equal((await run()).dimensions,2);assert.equal(f.calls.at(-1).body.dimensions,2);
  for(response of ['{"results":[]}','{"results":[{"index":2,"score":0.2}]}','{"results":[{"index":1,"score":1e999}]}'])await assert.rejects(testConnection(f.s,'rerank'),{code:'PROVIDER_RESPONSE'});
  response='{"results":[{"index":1,"score":0.2}]}';assert.equal((await testConnection(f.s,'rerank')).ok,true);
});
for(const template of ['compatible','silicon'])test(template+' 重排序基址、预览及本机 HTTP 实测路径一致',async t=>{
  const tpl=M.templates.find(item=>item.id===template);
  assert.equal(tpl.base,template==='compatible'?'':'https://api.siliconflow.cn/v1');
  const f=await fixture(t,(_,res)=>res.end('{"results":[{"index":0,"score":0.95}]}'));
  const source=f.s.settings.ai.sources.find(s=>s.id==='mock-rerank');
  source.template=template;
  const preview=M.preview({...source,kind:'rerank'});
  assert.equal(preview.path,'/rerank');
  assert.equal((await testConnection(f.s,'rerank')).ok,true);
  assert.deepEqual(f.calls.map(x=>x.url),[new URL(preview.url).pathname]);
  assert.equal(f.calls[0].body.model,'rerank');
});
test('600 秒模型在假时钟第 181 秒成功，主动取消立即 abort',async()=>{
  for(const path of ['/api/engine/models/test','/api/engine/models/list','/api/voice/transcribe']){
    const deferred=Promise.withResolvers();let upstream,deadline,fire;
    const client=Network.create({setTimer(fn,ms){deadline=ms;fire=fn;return 1;},clearTimer(){},fetch(url,options){upstream=options.signal;return deferred.promise;}});
    const pending=client.request(path,{timeoutSeconds:600});
    if(deadline<=181000)fire();
    assert.ok(deadline>=615000);assert.equal(upstream.aborted,false);
    deferred.resolve({ok:true,json:async()=>({answer:'ok'})});assert.equal((await (await pending).json()).answer,'ok');
    const controller=new AbortController(),second=client.request(path,{signal:controller.signal});
    controller.abort();assert.equal(upstream.aborted,true);await assert.rejects(second,{name:'AbortError'});
  }
});
const {EventEmitter}=require('node:events');
for(const kind of ['list','station','transcribe','tts','chat','poll'])test('连接断开立即中止上游 '+kind,{timeout:5000},async t=>{
  const ready=Promise.withResolvers(),closed=Promise.withResolvers();
  const f=await fixture(t,(call,res)=>{
    if(kind==='poll'&&call.method==='POST')return res.end('{"task_id":"isolated"}');
    res.once('close',()=>closed.resolve());ready.resolve();
  });
  const ai=f.s.settings.ai;
  ai.models.find(m=>m.kind==='image').imageProtocol='async-task';
  ai.models.push({id:'stt',model:'whisper-1',kind:'stt',sourceId:'mock-stt',capabilities:[]},{id:'tts',model:'alias',kind:'tts',protocol:'breezeblue',voice:'v',sourceId:'mock-tts',capabilities:[]});ai.assign.stt='stt';
  const req=new EventEmitter(),res=Object.assign(new EventEmitter(),{req});
  const svc=services(f.s,(c,path,options)=>AI.request({...c,baseUrl:ai.sources.find(x=>x.id==='mock').baseUrl},path,options));
  const routes=Routes.create({...svc,...require('./fixtures/action-drafts.cjs').receiptStore(t)});
  let pending;
  if(kind==='list')pending=routes.postEngineModelsList(res,'local',{sourceId:'mock-image',kind:'image'});
  else if(kind==='station')pending=routes.postEngineModelsStation(req,res,'local',{keys:{'pipi-voice':'offline'},probe:true,expectedKeyRevisions:{'pipi-voice':M.sanitize(ai).sources.find(x=>x.id==='pipi-voice').keyRevision}});
  else if(kind==='transcribe')pending=require('../lib/routes/chat.cjs').create(svc).postVoiceTranscribe(req,res,'local',{audio:'data:audio/wav;base64,AAAA'});
  else pending=routes.postEngineModelsTest(res,'local',kind==='poll'?{requestId:crypto.randomUUID(),modelId:'image',testMode:'generate',confirmPaidTest:true}:{requestId:crypto.randomUUID(),modelId:kind==='tts'?'tts':'main'});
  const rejected=assert.rejects(pending,{name:'AbortError'});
  await ready.promise;res.emit('close');await rejected;await closed.promise;
  assert.equal(f.calls.length,kind==='poll'?2:1);
  if(kind==='poll')assert.equal(f.calls[1].url,'/v1/tasks/isolated');
  if(kind==='station')assert.equal(f.s.settings.ai.sources.find(x=>x.id==='pipi-voice').key,'');
});

const protocols=['openai-compatible','anthropic-native','gemini-native','openai-responses'];
const goodTool={...partialTool,function:{name:'test_action',arguments:'{}'}};
const toolsReply={choices:[{message:{content:'半句',tool_calls:[goodTool]},finish_reason:'tool_calls'}]};
const refusal={status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'sensitive-reason'}]}]};
const brokenGemini={candidates:[{content:{parts:[{functionCall:{name:'test_action',args:{},willContinue:true}}]},finishReason:'STOP'}]};
const brokenResponses={status:'completed',output:[{type:'function_call',call_id:'a',name:'test_action',arguments:'{"n":'}]};
const truncation='{"choices":[{"message":{"content":"半句';
const emptyNative=[
  {choices:[{message:{content:''},finish_reason:'stop'}]},
  {content:[],stop_reason:'end_turn'},
  {candidates:[{content:{parts:[]},finishReason:'STOP'}]},
  {status:'completed',output:[]}
];
function setProtocol(f,index,stream){
  f.s.settings.ai.sources.find(x=>x.id==='mock').protocol=protocols[index];
  for(const model of f.s.settings.ai.models.filter(m=>m.kind==='chat'))model.extraBody={stream};
}
for(const [index,result] of [
  {choices:[{message:{content:'早安。'},finish_reason:'stop'}]},
  {content:[{type:'text',text:'早安。'}],stop_reason:'end_turn'},
  {candidates:[{content:{parts:[{text:'早安。'}]},finishReason:'STOP'}]},
  {status:'completed',output:[{type:'message',content:[{type:'output_text',text:'早安。'}]}]}
].entries())test('私聊即使模型配置启用流式也一次取回完整回复 '+protocols[index],async t=>{
  const f=await fixture(t,(_,res)=>res.end(JSON.stringify(result)));
  setProtocol(f,index,true);f.add('user','早上好');
  assert.equal(await f.run(),'早安。');
  assert.equal(f.calls.length,1);
  const {url,body}=f.calls[0];
  if(protocols[index]==='gemini-native')assert.match(url,/:generateContent$/);
  else assert.equal(body.stream,false);
  assert.equal(body.stream_options,undefined);
});
for(const [label,index,payload,stream=false,expected=1] of [
  ['success=false 携工具',0,{...toolsReply,success:false}],
  ['status=error 携工具',0,{...toolsReply,status:'error'}],
  ['工具后仅 message 的 type:error',0,frame({tool_calls:[goodTool]})+wire({type:'error',message:'failed'})+frame({},'tool_calls'),true],
  ['finish_reason=error JSON',0,{choices:[{message:{content:'半句'},finish_reason:'error'}]}],
  ['finish_reason=error SSE',0,frame({content:'半句'})+frame({},'error'),true],
  ['损坏参数与正文',0,{choices:[{message:{content:'半句',tool_calls:[partialTool]},finish_reason:'tool_calls'}]}],
  ...protocols.map((name,i)=>[name+' 非流残包',i,truncation]),
  ['明确拒流后非流残包',0,truncation,true,2],
  ...[
    [1,{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'a',name:'test_action',input:{}}}],
    [1,{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'半句'}}],
    [2,{candidates:[{content:{parts:[{text:'半句'}]}}]}],
    [2,brokenGemini],
    [3,{type:'response.output_text.delta',delta:'半句'}],
    [3,{type:'response.function_call_arguments.delta',delta:'{"x":'}]
  ].map(([i,e],n)=>[protocols[i]+' 同帧错误 '+n,i,wire({...e,error:{code:503}}),true]),
  ['拒答 JSON',3,refusal],['拒答 SSE',3,wire({type:'response.completed',response:refusal}),true],
  ['拒答增量',3,wire({type:'response.refusal.delta',delta:'sensitive-reason'})+wire({type:'response.completed',response:{status:'completed'}}),true]
])test('错误优先且不重放 '+label,async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const f=await fixture(t,(_,res,n)=>{
    if(expected===2&&n===1)return res.end(wire({error:{code:400,message:'stream unsupported'}}));
    res.end(typeof payload==='string'?payload:JSON.stringify(payload));
  });
  setProtocol(f,index,stream);f.add('user','测试');
  await assert.rejects(f.run({modelApi:stream?streamingModelApi:undefined}),e=>AI.noReplay(e));
  assert.deepEqual(f.calls.map(c=>c.body.model||(/\/models\/main:/.test(c.url)?'main':'backup')),Array(expected).fill('main'));
  assert.equal(f.actions(),0);assert.equal(f.usage.filter(r=>r.continuation).length,0);
  assert.deepEqual(f.usage.map(r=>r.success),Array(expected).fill(false));
  if(label.includes('拒答')){assert.match(require('../lib/engine/usage.cjs').displayError(f.usage[0].error),/内容政策/);assert.doesNotMatch(JSON.stringify(f.usage),/sensitive-reason/);}
  if(expected===2)assert.deepEqual(f.calls.map(c=>c.body.stream),[true,false]);
});
const halfFrames=[
  frame({content:'半句'}),
  wire({type:'content_block_start',index:0,content_block:{type:'text',text:'半句'}}),
  wire({candidates:[{content:{parts:[{text:'半句'}]}}]}),
  wire({type:'response.output_text.delta',delta:'半句'})
];
for(const [i,name] of protocols.entries())for(const mode of ['EOF','SSE','empty',...(i>1?['broken']:[])])
test('后台记忆逐日暂停与每次用量 '+name+' '+mode,async t=>{
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const f=await fixture(t,(_,res)=>res.end(mode==='SSE'?halfFrames[i]:mode==='EOF'?truncation:JSON.stringify(mode==='empty'?emptyNative[i]:i===2?brokenGemini:brokenResponses)));
  setProtocol(f,i,mode==='SSE');
  const s=f.s,roleId=s.roles[0].id,now=Date.now(),Memory=require('../lib/engine/modules/memory.cjs');
  f.add('user','我喜欢蓝色');
  require('../lib/engine/registry.cjs').apply(s,'memory',{enabled:true,autoExtract:true});
  s.engine.data.memory={cursors:{[roleId]:{roundsSinceExtract:1,lastTurnAt:now-7200000}}};
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),isBusy:()=>false};
  const runtime=require('../lib/engine/runtime.cjs').create({...ctx,now:()=>now});
  t.after(()=>runtime.close());
  for(let d=0;d<4;d++){
    let work;
    await Memory.jobs[0].run({...ctx,now:now+d*86400000,runBackground:(job,opts)=>work=runtime.runBackground(job,opts)});
    await work;
    assert.equal(f.calls.length,mode==='empty'?Math.min(3,d+1):1);
    assert.equal(s.engine.usage.filter(r=>r.purpose==='memory'&&!r.success).length,f.calls.length);
  }
  assert.equal(s.engine.data.memory.cursors[roleId].failedRanges[0].paused,true);
});

test('目录查询旧客户端和新客户端都把渠道最长超时交给真实请求层',async t=>{
  const f=await fixture(t,()=>assert.fail('目录使用隔离替身'));
  f.s.settings.ai.models.find(m=>m.id==='image').timeoutSeconds=600;
  const observed=[];
  t.mock.method(AI,'request',async(config,path,options)=>{
    observed.push([path,config.timeoutSeconds,options.timeoutSeconds]);
    return {data:[{id:'picture'}]};
  });
  const routes=Routes.create(services(f.s));
  for(const timeoutSeconds of [undefined,600])await routes.postEngineModelsList(null,'local',{kind:'image',sourceId:'mock-image',timeoutSeconds});
  assert.deepEqual(observed,[['/models',600,600],['/models',600,600]]);
});
