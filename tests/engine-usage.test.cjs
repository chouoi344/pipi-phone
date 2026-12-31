// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {sampleState}=require('../scripts/sample-data.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const U=require('../lib/engine/usage.cjs'),M=require('../lib/engine/models.cjs'),P=require('../lib/providers.cjs');
const row=(at,extra={})=>({at:Date.parse(at),modelId:'m',model:'test-model',purpose:'chat',inputTokens:10,outputTokens:5,estimated:false,success:true,...extra});
const state=rows=>({engine:{usage:rows},settings:{timezone:'America/Los_Angeles',ai:{models:[{id:'m',sourceId:'source'}],sources:[{id:'source',name:'隔离服务',key:'PRIVATE_KEY',baseUrl:'https://private.example'}]}}});
test('local-day ranges include today and fixed seven-day trend across DST',()=>{
  const s=state([row('2026-11-01T06:59:59Z'),row('2026-11-01T07:00:00Z'),row('2026-11-02T07:59:59Z'),row('2026-11-02T08:00:00Z')]);
  const report=U.report(s,{range:'1',now:Date.parse('2026-11-02T08:30:00Z')});
  assert.equal(report.summary.count,1);assert.equal(report.trend.length,7);assert.equal(report.trend.at(-2).date,'2026-11-01');assert.equal(report.trend.at(-2).count,2);
  assert.equal(U.report(s,{range:'7',now:Date.parse('2026-11-02T08:30:00Z')}).summary.count,4);
  assert.throws(()=>U.report(s,{range:'bad'}),/时间范围/);
});
test('工具用量明细仅保留数量、已知原因和到期时间，旧记录不补猜测值',()=>{
  const now=Date.now(),s=state([]),retryAt=now+1000;
  const privateData={name:'PRIVATE_NAME',arguments:'PRIVATE_DETAILS',text:'PRIVATE_TEXT',key:'PRIVATE_KEY'};
  const details=[
    {sent:3,requested:2},{sent:3,requested:0},{sent:2,reason:'rejected'},{sent:0,reason:'paused',retryAt},
    {sent:0,reason:'capacity'},{sent:0,reason:'disabled'},{sent:0,reason:'empty'},{sent:0,reason:'finish'}
  ];
  for(const toolOffer of details)U.record(s,{...row(new Date(now)),success:toolOffer.reason!=='rejected',toolOffer:{...privateData,...toolOffer}},now);
  const report=U.report(s,{now});
  assert.deepEqual(report.logs.items.map(x=>x.toolOffer).reverse(),details);
  assert.equal(report.summary.count,details.length);assert.equal(report.logs.failedTotal,1);
  assert.doesNotMatch(JSON.stringify([s.engine.usage,report]),/PRIVATE_/);
  for(const toolOffer of [undefined,null,-3,{},[],{sent:'3'},{sent:-1},{sent:1.5},{sent:Infinity},{sent:0,reason:'PRIVATE_REASON'}])
    assert.equal(U.details({toolOffer}).toolOffer,undefined);
  assert.deepEqual(U.details({toolOffer:{sent:1,requested:-1,retryAt,reason:'PRIVATE_REASON'}}).toolOffer,{sent:1});
  assert.deepEqual(U.details({toolOffer:{sent:0,reason:'paused',retryAt:Number.MAX_SAFE_INTEGER}}).toolOffer,{sent:0,reason:'paused'});
});
test('old rows have unknown duration/error; API exposes only display data and caps logs',()=>{
  const s=state(Array.from({length:502},(_,i)=>row('2026-11-17T12:00:00Z',{at:Date.parse('2026-11-17T12:00:00Z')+i,success:false})));
  const result=U.report(s,{now:Date.parse('2026-11-17T13:00:00Z')});
  assert.equal(result.logs.total,502);assert.equal(result.logs.items.length,500);assert.equal(result.logs.truncated,true);
  assert.equal(result.logs.items[0].durationMs,null);assert.equal(result.logs.items[0].error,null);assert.equal(result.logs.items[0].sourceName,'隔离服务');
  assert.ok(!JSON.stringify(result).includes('PRIVATE_KEY'));assert.ok(!JSON.stringify(result).includes('private.example'));
});
test('retention removes detail without decreasing persisted total or model total',()=>{
  const old=row('2026-01-01T00:00:00Z'),s=state([old]);
  const idle=U.report(s,{now:Date.parse('2026-11-17T12:00:00Z')});
  assert.equal(idle.summary.count,1);assert.equal(idle.logs.total,0);assert.deepEqual(idle.logs.items,[]);assert.equal(s.engine.usage.length,1);
  U.ensure(s);
  U.record(s,row('2026-11-17T12:00:00Z'),Date.parse('2026-11-17T12:00:00Z'));
  assert.equal(s.engine.usage.length,1);
  const restored=JSON.parse(JSON.stringify(s));U.ensure(restored);
  const report=U.report(restored,{now:Date.parse('2026-11-17T13:00:00Z')});
  assert.equal(report.summary.count,2);assert.equal(report.models[0].totalTokens,30);assert.equal(report.totalMeta.since,old.at);
  assert.equal(U.report(restored,{range:'30',now:Date.parse('2026-11-17T13:00:00Z')}).summary.count,1);
});
test('new records retain elapsed time and classify failure without raw message or payload',()=>{
  const error=Object.assign(new Error('PRIVATE_KEY user secret content'),{code:'PROVIDER_HTTP',upstreamStatus:401,rawBody:'private body'});
  const usage=M.usageRecord({id:'m',model:'x',sourceName:'隔离服务'},'chat','private prompt',null,{success:false,error,durationMs:25});
  assert.equal(usage.durationMs,25);assert.equal(usage.error,'令牌无效或已过期，请重新填写 API Key（HTTP 401）');assert.ok(!JSON.stringify(usage).includes('PRIVATE_KEY'));assert.ok(!JSON.stringify(usage).includes('private prompt'));
  assert.equal(U.safeError(Object.assign(new Error('secret'),{name:'AbortError'})),'请求已取消');
});
test('usage translates upstream reasons without copying arbitrary upstream payload',()=>{
  const upstream='颜色参数不支持 key-for-test；Authorization: Bearer short-token; '+ '字'.repeat(150);
  const error={upstreamStatus:400,rawBody:JSON.stringify({error:{message:upstream},metadata:'private-metadata'})};
  const record=M.usageRecord({id:'m',model:'x',key:'key-for-test'},'chat','private prompt',null,{success:false,error,durationMs:20});
  assert.equal(record.error,'模型服务不支持本次请求参数，请检查模型配置（HTTP 400）');
  assert.doesNotMatch(record.error,/key-for-test|short-token|private-metadata/);
  assert.equal(U.displayError(record.error),record.error);
});
test('provider output validation reports failure once after HTTP success, success remains true',async t=>{
  let response={unexpected:'PRIVATE_CONTENT'};
  const http=require('node:http'),server=http.createServer((req,res)=>{req.resume();res.setHeader('Content-Type','application/json');res.end(JSON.stringify(response));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  const s={settings:{ai:{sources:[{id:'s',name:'隔离服务',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'key'}],models:[{id:'m',sourceId:'s',model:'m',kind:'stt',protocol:'transcription',extraBody:{}}],assign:{stt:'m'}}},roles:[]};
  const records=[],sample='data:audio/wav;base64,UklGRg==';
  await assert.rejects(P.transcribe(s,sample,{onUsage:r=>records.push(r)}),/有效转写/);
  assert.equal(records.length,1);assert.equal(records[0].success,false);assert.equal(records[0].error,'模型返回格式无效');assert.ok(records[0].durationMs>=0);
  response={text:'hello'};assert.equal(await P.transcribe(s,sample,{onUsage:r=>records.push(r)}),'hello');assert.equal(records.length,2);assert.equal(records[1].success,true);
});

test('backup restores cumulative totals and safe new log fields; old backups get baseline',()=>{
  const S=require('../lib/state.cjs'),s=sampleState(),now=Date.now();
  U.record(s,row(new Date(now).toISOString(),{sourceName:'隔离服务',durationMs:18,success:false,error:'请求超时'}),now);
  const restore=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);
  assert.deepEqual(restore.engine.usageTotals,s.engine.usageTotals);assert.equal(restore.engine.usage[0].durationMs,18);assert.equal(restore.engine.usage[0].error,'请求超时');
  const old=S.backupState(s);delete old.engine.usageTotals;
  assert.equal(S.validateBackup({format:'pipi-phone',version:1,state:old},s).engine.usageTotals.summary.count,1);
  assert.equal(U.displayError('PRIVATE_KEY response body'),null);
});

test('runtime unified usage entry persists cumulative counts after detailed cleanup',async()=>{
  const S=require('../lib/state.cjs'),Runtime=require('../lib/engine/runtime.cjs');let s=sampleState();
  delete s.engine.usageTotals;s.engine.usage=[row('2026-01-01T00:00:00Z')];
  const runtime=Runtime.create({getState:()=>structuredClone(s),mutate:fn=>{const value=fn(s);return {state:s,value};},now:()=>Date.parse('2026-11-17T12:00:00Z')});
  try{runtime.onUsage(row('2026-11-17T12:00:00Z'));assert.equal(s.engine.usage.length,1);assert.equal(s.engine.usageTotals.summary.count,2);}finally{await runtime.close();}
});
test('native and chat decision calls log success or safe parse failure with duration',async t=>{
  const S=require('../lib/state.cjs'),Decision=require('../lib/engine/system-one.cjs'),s=sampleState();
  s.settings.ai.sources.push({id:'s',name:'隔离服务',baseUrl:'https://isolated.example',key:'PRIVATE_KEY'});
  s.settings.ai.models.push({id:'d',sourceId:'s',model:'jev-test',kind:'decision',protocol:'system-one',extraBody:{}});s.settings.ai.assign.decision='d';
  let data={answers:{complete:{probability:0.9}}};t.mock.method(P,'request',async()=>data);
  const records=[],opts={modelId:'d',text:'private user content',onUsage:r=>records.push(r)};
  assert.equal((await Decision.evaluateCompleteness(s,opts)).complete,true);assert.equal(records[0].success,true);
  data={answers:{complete:{probability:'private malformed'}}};await assert.rejects(Decision.evaluateCompleteness(s,opts));assert.equal(records[1].success,false);assert.equal(records[1].error,'模型返回格式无效');
  s.settings.ai.models.at(-1).protocol='chat';data={choices:[{message:{content:'{"probability":0.9}'}}]};
  await Decision.evaluateCompleteness(s,opts);assert.equal(records[2].success,true);
  data={choices:[{message:{content:'private malformed'}}]};await assert.rejects(Decision.evaluateCompleteness(s,opts));assert.equal(records[3].success,false);
  assert.equal(records.length,4);assert.ok(records.every(row=>row.durationMs>=0));assert.ok(!JSON.stringify(records).includes('private'));assert.ok(!JSON.stringify(records).includes('PRIVATE_KEY'));
});
test('体检单按字段脱敏，全量和离线入口使用同一个剪贴板',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const s=state([
    row('2026-11-17T12:00:00Z',{model:'gpt-4o-mini',sourceName:'https://private.example',durationMs:1250,success:false,error:'模型配置不完整：PRIVATE_KEY'}),
    row('2026-11-17T12:00:01Z',{model:'sk-secret-KEY',sourceName:'A_COOKIE',success:false,error:'私聊正文在这里'}),
    row('2026-11-17T12:00:02Z',{model:'claude-sonnet-5-5',sourceName:'好友姓名'}),
    row('2026-11-17T12:00:03Z',{model:'doubao-seed-ep-20240101-abc'}),
    row('2026-11-17T12:00:04Z',{model:'gpt-4o'}),
    row('2026-11-17T12:00:05Z',{model:'deepseek-chat'})
  ]);
  U.recordRound(s,{id:'run-private-role',roleId:'private-role',kind:'chat',acceptedAt:1000,modelCompletedAt:3500,deliveredAt:3900});
  const data=U.report(s,{now:Date.parse('2026-11-17T13:00:00Z')}),copied=[],requests=[];
  const environment={platform:'Android App',skin:'classic',glass:'lite',online:true,state:'online',sseReadyState:1,disconnected:1,reconnected:1,timedOut:2,version:'0.14.6'};
  const Pipi={checkupEnvironment:()=>environment,getState:()=>({profile:{name:'claude-sonnet-5-5'}}),
    copyText:(value,message)=>copied.push({value,message}),api:async url=>{requests.push(url);return url==='/api/status'?{version:'0.14.6'}:data;}};
  const window={Pipi};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/usage-ui.js'),'utf8'),{window});
  await window.PipiUsage.copyCheckup(true);
  assert.deepEqual(requests,['/api/engine/usage?range=all','/api/status']);
  assert.match(copied[0].value,/第 1 轮 · 聊天 · 服务端接收 → 模型完成 2\.5 秒 \/ 模型完成 → 下发完成 0\.4 秒/);
  assert.match(copied[0].value,/对话回复 · gpt-4o-mini · 1\.3 秒 · 模型配置不完整/);
  assert.doesNotMatch(copied[0].value,/private|PRIVATE_KEY|A_COOKIE|sk-secret|好友姓名|claude-sonnet|私聊正文/);
  assert.doesNotMatch(copied[0].value,/doubao-seed-ep-20240101-abc/);
  assert.match(copied[0].value,/对话回复 · 未公开模型名称/);
  assert.match(copied[0].value,/对话回复 · gpt-4o ·/);
  assert.match(copied[0].value,/对话回复 · deepseek-chat ·/);
  assert.equal(copied[0].message,'体检单已复制（不含隐私与密钥）');
  environment.online=false;
  await window.PipiUsage.copyCheckup(true);
  assert.equal(requests.length,2);
  assert.match(copied[1].value,/设备联网 离线.*\n.*\n.*断联 1 次 · 重连 1 次 · 超时 2 次/);
  assert.match(copied[1].value,/服务端记录暂不可用/);
  assert.doesNotMatch(copied[1].value,/gpt-4o-mini/);
});
test('体检单保留内置公开模型名称并将大量记录压缩在易发送行数内',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const Builtin=require('../lib/engine/builtin-source.cjs');
  const builtinNames=[...Object.keys(Builtin.CHAT_PRESETS),...Object.values(Builtin.builtinModels())];
  const baseAt=Date.parse('2026-11-17T12:00:00Z');
  const rows=[
    ...builtinNames.map((model,i)=>row(new Date(baseAt+i*1000).toISOString(),{model,durationMs:400,success:i%2===0,error:i%2===0?'':'请求超时'})),
    ...Array.from({length:80},(_,i)=>row(new Date(baseAt-1000*(i+1)).toISOString(),{model:'gpt-4o-mini',durationMs:300,success:true}))
  ];
  const s=state(rows);
  for(let i=0;i<25;i++)U.recordRound(s,{id:`r-${i}`,roleId:'role-secret',kind:'chat',acceptedAt:1000,modelCompletedAt:2500,deliveredAt:2800});
  const data=U.report(s,{now:Date.parse('2026-11-17T13:00:00Z')}),copied=[];
  const environment={platform:'Android App',skin:'waterdrop',glass:'balanced',online:true,state:'online',sseReadyState:1,disconnected:0,reconnected:0,timedOut:0,version:'0.14.6'};
  const Pipi={checkupEnvironment:()=>environment,getState:()=>({profile:{name:'我'},roles:[]}),copyText:(value)=>copied.push(value),api:async url=>url==='/api/status'?{version:'0.14.6'}:data};
  const window={Pipi};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/usage-ui.js'),'utf8'),{window});
  await window.PipiUsage.copyCheckup(true);
  const text=copied[0],lines=text.split('\n');
  for(const model of builtinNames)assert.ok(text.includes(model),`missing builtin model ${model}`);
  assert.match(text,/最近 10 轮，共 25 轮/);
  assert.match(text,/近 90 天共 91 条记录/);
  assert.ok(lines.length<=40,`expected concise checkup <=40 lines, got ${lines.length}`);
  assert.doesNotMatch(text,/role-secret|未公开模型名称/);
});

test('checkup counts older failures beyond the latest 500 and labels the sampled detail',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const now=Date.parse('2026-11-17T13:00:00Z');
  const rows=Array.from({length:700},(_,index)=>row('2026-11-17T12:00:00Z',{
    at:now-(700-index)*1000,success:index>=50,error:index<50?'请求超时':'',
  }));
  const usage=U.report(state(rows),{now});
  assert.equal(usage.logs.total,700);
  assert.equal(usage.logs.failedTotal,50);
  assert.equal(usage.logs.items.length,500);
  assert.ok(usage.logs.items.every(item=>item.success));
  const copied=[];
  const window={Pipi:{
    checkupEnvironment:()=>({platform:'Web',skin:'classic',online:true,state:'online',version:'0.15.1'}),
    getState:()=>({}),
    copyText:text=>copied.push(text),
    api:async url=>url==='/api/status'?{version:'0.15.1'}:usage,
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/usage-ui.js'),'utf8'),{window});
  await window.PipiUsage.copyCheckup(true);
  assert.match(copied[0],/共 700 条记录，失败 50 条（以下为最近 500 条内的抽样明细）/);
});

test('service counters, cache and missing usage stay separate in logs and totals',()=>{
 const s=state([]),c={id:'m',model:'test-model'};
 for(const [usage,extra] of [[{prompt_tokens:24,completion_tokens:13,prompt_tokens_details:{cached_tokens:8000},cache_creation_input_tokens:50},{phase:'continuation',continuation:true}],[undefined,{phase:'retry',success:false}]])
   U.record(s,M.usageRecord(c,'chat','unbilled text',{usage},extra));
 const report=U.report(s),item=report.logs.items.find(x=>x.success);
 assert.equal(report.summary.totalTokens,37);assert.equal(report.summary.failures,1);
 assert.equal(item.inputTokens,24);assert.equal(item.cacheReadTokens,8000);assert.equal(item.cacheWriteTokens,50);
 assert.equal(item.phase,'continuation');assert.equal(report.logs.items.find(x=>!x.success).usageMissing,true);
});

test('世界书预算与已用 Tokens 独立于条目数校验',()=>{
  const worldbook={roleId:'friend',budget:30000,usedTokens:21000,counts:{selected:1,skipped:0,unmatched:0},selected:[],skipped:[],unmatched:[]};
  const logged=()=>U.report(state([row('2026-11-17T12:00:00Z',{worldbook})]),{now:Date.parse('2026-11-17T13:00:00Z')}).logs.items[0].worldbook;
  assert.deepEqual(logged(),worldbook);
  worldbook.counts.selected=10001;assert.equal(logged(),undefined);
});
