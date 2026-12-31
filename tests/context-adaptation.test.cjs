// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),R=require('../lib/engine/registry.cjs');
const Models=require('../lib/engine/models.cjs'),Catalog=require('../lib/engine/model-catalog.cjs'),Usage=require('../lib/engine/usage.cjs');
const ok=(content='收到了。',usage)=>({choices:[{message:{role:'assistant',content}}],usage});
const send=(res,data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
const reject=(res,message='This model\'s maximum context length is 2048 tokens. However, you requested 6000 tokens.',status=400)=>
  send(res,{error:{code:'context_length_exceeded',message:message+' private sk-fixture'}},status);
const tool={type:'function',function:{name:'test_action',description:'测试动作',parameters:{type:'object',properties:{}}}};
const toolCall={id:'once',type:'function',function:{name:'test_action',arguments:'{}'}};
async function fixture(t,handler,capacity={value:8192,source:'metadata'}){
  const requests=[],usage=[],retries=[];
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    requests.push(body);handler(body,res,requests.length);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  t.mock.method(Catalog,'resolveCapacity',async m=>m.maxContextTokens?{value:m.maxContextTokens,source:'manual'}:{...capacity});
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  const s=S.initial();S.apply(s,'role.save',{name:'彻哥',prompt:'你是彻哥。保留原文。'});const role=s.roles[0];R.ensure(s);
  const source={id:'mock',name:'隔离服务',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'sk-fixture'};
  const model={id:'main',model:'isolated-model',sourceId:source.id,kind:'chat',capabilities:['text','tool_use'],maxContextTokens:0,maxTokens:null,extraBody:{}};
  s.settings.ai={sources:[source],models:[model],assign:{chat:model.id,chatFallbacks:[]}};
  Models.migrate(s); // Compare snapshots after the normal legacy settings migration.
  const add=(sender,text)=>{S.message(s,role,sender,text);return s.messages.at(-1);};
  const history=(count=7,length=460)=>{for(let i=0;i<count;i++){add('user','旧问'+i+'甲'.repeat(length));add('assistant','旧答'+i+'乙'.repeat(length));}};
  const run=extra=>P.run({getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:role.id,onUsage:rec=>usage.push(rec),onRetry:r=>retries.push(r),...extra});
  return {s,role,source,model,requests,usage,retries,add,history,run};
}

test('新好友第二轮不会因上次异常用量被拦，也不删掉首轮对话',async t=>{
  const f=await fixture(t,(_,res,n)=>send(res,ok(n===1?'在呢。':'嗯。',{prompt_tokens:n===1?8191:452,completion_tokens:3})));
  f.add('user','彻哥');assert.equal(await f.run(),'在呢。');f.add('assistant','在呢。');f.add('user','还没睡？');
  assert.equal(await f.run(),'嗯。');assert.equal(f.requests.length,2);
  for(const word of ['你是彻哥。保留原文。','彻哥','在呢。','还没睡？'])assert.ok(JSON.stringify(f.requests[1]).includes(word));
  assert.equal(f.usage[0].inputTokens,8191);
});
test('旧版本遗留的极端估算和零值都不能导致误拦或放过明显超长的本轮',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok()));
  const estimates=f.s.engine.data.compression.estimates={};
  estimates[f.role.id]={modelId:'main',ratio:999,promptTokens:999000,estimatedTokens:1000};
  f.add('user','在吗');await f.run();
  estimates[f.role.id].ratio=0;f.add('user','长'.repeat(18000));
  await assert.rejects(f.run(),{code:'CONTEXT_LIMIT'});assert.equal(f.requests.length,1);
});
test('未识别模型的临时预算不能冒充真实上限，容量未定时不截断全部历史',async t=>{
  const inferred={value:0,source:'fallback'};
  const f=await fixture(t,(_,res)=>send(res,ok()),inferred);
  f.history(3,10);f.add('user','新消息');await f.run();assert.match(JSON.stringify(f.requests[0]),/旧问0/);
  inferred.value=800;f.role.prompt='完整设定'.repeat(500);await f.run();
  assert.ok(f.requests[1].messages[0].content.includes(f.role.prompt));
});
test('独立输入上限不双扣输出，回应上限尊重服务端且不改手填配置',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok()),{value:1700,source:'metadata',inputOnly:true,maxInputTokens:1700,maxOutputTokens:900});
  f.model.maxTokens=4096;f.role.prompt='甲'.repeat(1450);f.add('user','还在吗');
  const saved=structuredClone(f.model);await f.run();
  assert.equal(f.requests[0].max_tokens,900);assert.deepEqual(f.model,saved);
  assert.ok(P.estimate(f.requests[0])<1700&&P.estimate(f.requests[0])+900>1700);
});
test('共享窗口同时预留回复和思考额度，不覆盖配置或越过独立输入/输出限制',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok()),{value:4096,source:'metadata',maxInputTokens:2100,maxOutputTokens:3000});
  f.model.model='gpt-5-mini';f.model.maxTokens=200;f.history();f.add('user','最后一句');
  const saved=structuredClone(f.s.settings.ai);await f.run();const body=f.requests[0],input=P.estimate(body);
  assert.ok(input<=2100);assert.ok(input+body.max_completion_tokens<=4096);
  assert.ok(body.max_completion_tokens<=3000&&body.max_completion_tokens>0);assert.equal(body.max_tokens,undefined);
  assert.deepEqual(f.s.settings.ai,saved);
});
test('超大摘要装不下时拒发，换足够大的窗口后保留摘要、本轮和双方设定',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok()),{value:1400,source:'manual'});
  S.apply(f.s,'rolePersona.save',{name:'用户甲',prompt:f.role.prompt+'\n用户完整身份'});f.role.rolePersonaId=f.s.rolePersonas.at(-1).id;
  f.add('user','已整理');const old=f.add('assistant','上次回复');
  f.s.engine.summaries[f.role.id]={text:'旧摘要'.repeat(2000),coveredUntil:old.createdAt,coveredMessageId:old.id,updatedAt:old.createdAt};
  f.add('user','第一条');f.add('user','第二条');
  const before=structuredClone([f.s.engine.summaries,f.s.messages,f.s.rolePersonas,f.s.roles]);
  await assert.rejects(f.run(),{code:'CONTEXT_LIMIT'});assert.equal(f.requests.length,0);
  assert.deepEqual([f.s.engine.summaries,f.s.messages,f.s.rolePersonas,f.s.roles],before);
  f.model.maxContextTokens=8192;await f.run();
  for(const word of ['第一条','第二条','你是彻哥。保留原文。','用户完整身份',before[0][f.role.id].text])assert.ok(JSON.stringify(f.requests[0]).includes(word));
  assert.ok(P.estimate(f.requests[0])<8192);assert.deepEqual([f.s.engine.summaries,f.s.messages,f.s.rolePersonas,f.s.roles],before);
});
for(const status of [400,422,200])test('服务商明确拒绝超限后，只裁旧轮重发一次，识别容量临时隔离 HTTP '+status,async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?reject(res,undefined,status):send(res,ok()));
  R.apply(f.s,'compression',{strategy:'truncate'});
  f.history();f.add('user','新甲');f.add('user','新乙');const before=structuredClone([f.s.messages,f.s.settings.ai]);
  assert.equal(await f.run(),'收到了。');assert.equal(f.requests.length,2);assert.equal(f.retries.length,1);
  const [a,b]=f.requests;assert.ok(P.estimate(a)>2048&&P.estimate(b)<2048);
  assert.equal(a.messages[0].content,b.messages[0].content);const raw=JSON.stringify(b);
  assert.match(raw,/新甲.*新乙/);for(let i=0;i<7;i++)assert.equal(raw.includes('旧问'+i),raw.includes('旧答'+i));
  assert.doesNotMatch(JSON.stringify(f.usage),/sk-fixture|private/);
  assert.match(Usage.displayError(f.usage[0].error),/上下文|对话容量/);
  assert.deepEqual(f.usage.map(row=>row.success),[false,true]);assert.deepEqual([f.s.messages,f.s.settings.ai],before);
  await f.run();assert.ok(P.estimate(f.requests[2])<2048);
  f.source.key='isolated-other';await f.run();assert.ok(P.estimate(f.requests[3])>2048);
});
test('工具已经执行后超限只重送带原始回执的后续请求，动作和可见消息不重放',async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?send(res,{choices:[{message:{content:'正在办。',tool_calls:[toolCall]}}]}):n===2?reject(res):send(res,ok()));
  f.history();f.add('user','处理一次');let executions=0,steps=0;
  assert.equal(await f.run({tools:[tool],executeTool:async()=>{executions++;return {ok:true};},onStepText:()=>{steps++;}}),'收到了。');
  assert.equal(steps,1);assert.equal(executions,1);
  const summaries=f.requests.slice(2,-1);assert.ok(summaries.length>0);
  assert.ok(summaries.every(b=>b.messages.every(m=>!m.tool_calls&&m.role!=='tool')));
  assert.match(f.requests.at(-1).messages[0].content,/之前聊天的整理记录/);
  assert.equal(f.requests.filter(b=>b.messages.some(m=>m.role==='tool')).length,2);
  const retry=f.requests.at(-1).messages;assert.deepEqual(retry.find(m=>m.tool_calls).tool_calls,[toolCall]);
  assert.equal(retry.filter(m=>m.role==='tool'&&m.tool_call_id==='once').length,1);
});
test('不可再精简时不重复同一请求，明确上游超限且不泄露报文',async t=>{
  const f=await fixture(t,(_,res)=>reject(res,'prompt is too long'));
  f.add('user','你好');
  await assert.rejects(f.run(),err=>err.code==='CONTEXT_LIMIT'&&/服务商/.test(err.message)&&!/private|sk-fixture/.test(err.message));
  assert.equal(f.requests.length,1);
});
test('无容量数字时至多重算一次，再被拒绝可使用独立预算的备用模型',async t=>{
  const f=await fixture(t,(body,res)=>body.model==='isolated-model'?reject(res,'prompt is too long'):send(res,ok()));
  f.s.settings.ai.models.push({...f.model,id:'other',model:'备用',maxContextTokens:32000});f.s.settings.ai.assign.chatFallbacks=['other'];
  R.apply(f.s,'compression',{strategy:'truncate'});
  f.history();f.add('user','今天');await f.run();const [a,b,c]=f.requests;
  assert.equal(f.requests.length,3);assert.ok(P.estimate(a)>P.estimate(b));assert.equal(c.model,'备用');
  assert.match(JSON.stringify(c),/旧问0/);assert.equal(f.usage.length,3);
});
test('第 6 站：服务商明确拒绝工具时直接报错，不静默降成纯文字也不停用工具 30 分钟',async t=>{
  const Providers=require('../lib/providers.cjs');
  let rejectFirst=true;
  const f=await fixture(t,(body,res)=>rejectFirst&&body.tools&&body.model==='isolated-model'?send(res,{error:{message:'This model does not support tools. sk-fixture'}},400):send(res,ok()));
  f.model.discovery={toolMode:'auto'};f.add('user','聊天');const before=structuredClone(f.model);
  await assert.rejects(f.run({tools:[tool]}),err=>{
    assert.equal(err.code,'PROVIDER_UNSUPPORTED_PARAMETER');
    assert.match(err.message,/服务商不支持这个模型调用工具/);
    assert.equal(Providers.formatDiagnostic(err),err.message);
    assert.doesNotMatch(err.message,/sk-fixture/);
    return true;
  });
  assert.deepEqual(f.model,before);
  assert.equal(Models.chatToolSupport(f.s.settings.ai).get('main'),true,'拒绝后不进入 30 分钟工具静默暂停');
  assert.deepEqual(f.usage.map(r=>r.toolOffer),[{sent:1,reason:'rejected'}]);
  // Once provider stops rejecting, the very next turn sends tools immediately
  rejectFirst=false;
  assert.equal(await f.run({tools:[tool]}),'收到了。');
  assert.deepEqual(f.requests.map(b=>!!b.tools),[true,true]);
  assert.deepEqual(f.usage.map(r=>r.toolOffer),[{sent:1,reason:'rejected'},{sent:1,requested:0}]);
});
test('第 6 站：服务商拒收工具时跳过纯文字备用、可切换支持工具的备用模型，无支持工具备用则直接报错',async t=>{
  const f=await fixture(t,(body,res)=>body.model==='isolated-model'&&body.tools?send(res,{error:{message:'This model does not support tools.'}},400):send(res,ok()));
  f.s.settings.ai.models.push({...f.model,id:'text-only',model:'text-only',capabilities:['text']});
  f.s.settings.ai.assign.chatFallbacks=['text-only'];
  f.add('user','今天去看花吗？');
  await assert.rejects(f.run({tools:[tool]}),{code:'PROVIDER_UNSUPPORTED_PARAMETER'});
  assert.deepEqual(f.requests.map(b=>b.model),['isolated-model']);
  f.s.settings.ai.models.push({...f.model,id:'tool-backup',model:'tool-backup',capabilities:['text','tool_use']});
  f.s.settings.ai.assign.chatFallbacks=['text-only','tool-backup'];
  assert.equal(await f.run({tools:[tool]}),'收到了。');
  assert.deepEqual(f.requests.slice(1).map(b=>[b.model,Boolean(b.tools?.length)]),[['isolated-model',true],['tool-backup',true]]);
});
test('第 6 站复审回归：上游超限触发工具超窗不静默切纯文备用；停用备用不覆盖主模型拒收错；包装 HTTP 200 拒收保留用量错误',async t=>{
  // Blocking #1: context refusal -> revised budget triggers toolsTooLarge -> must NOT silently fall back to text-only backup
  const f1=await fixture(t,(body,res)=>body.model==='isolated-model'?send(res,{error:{message:"This model's maximum context length is 300 tokens. However, you requested 2000 tokens."}},400):send(res,ok()));
  f1.s.settings.ai.models.push({...f1.model,id:'big-text',model:'big-text',capabilities:['text'],maxContextTokens:128000});
  f1.s.settings.ai.assign.chatFallbacks=['big-text'];
  f1.add('user','发个照片');
  const bigTool={type:'function',function:{name:'big_action',description:'大工具说明'.repeat(400),parameters:{type:'object',properties:{}}}};
  await assert.rejects(f1.run({tools:[bigTool]}),err=>err.code==='CONTEXT_LIMIT'&&/工具说明超过模型的对话容量/.test(err.message));
  assert.deepEqual(f1.requests.map(b=>b.model),['isolated-model']);

  // Blocking #2: paused fallback in chatFallbacks must NOT clobber primary's tools refusal error
  const f2=await fixture(t,(_body,res)=>send(res,{error:{message:'This model does not support tools.'}},400));
  f2.s.settings.ai.models.push({...f2.model,id:'paused-fb',model:'paused-fb',enabled:false,capabilities:['text']});
  f2.s.settings.ai.assign.chatFallbacks=['paused-fb'];
  f2.add('user','查一下');
  await assert.rejects(f2.run({tools:[tool]}),err=>err.code==='PROVIDER_UNSUPPORTED_PARAMETER'&&/服务商不支持这个模型调用工具/.test(err.message));

  // Minor #1: wrapped HTTP 200 SSE tools refusal preserves error in Usage.displayError
  const f3=await fixture(t,(_body,res)=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('data: '+JSON.stringify({error:{message:'This model does not support tools.'}})+'\n\n');
  });
  f3.add('user','测试流式拒收');
  await assert.rejects(f3.run({modelApi:streamingModelApi,tools:[tool]}),{code:'PROVIDER_UNSUPPORTED_PARAMETER'});
  assert.match(Usage.displayError(f3.usage[0].error)||'',/服务商不支持这个模型调用工具/);
});
test('请求中未带工具时，模型未启用、没有可用工具、纯文字收尾分别说明，辅助请求不猜测',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok()));f.add('user','在吗');
  f.model.capabilities=['text'];await f.run({tools:[tool]});
  f.model.capabilities.push('tool_use');await f.run({tools:[]});
  await f.run({tools:[tool],textOnly:true});
  await Models.call(f.s,{messages:[{role:'user',content:'测试'}],onUsage:r=>f.usage.push(r)});
  assert.deepEqual(f.usage.map(r=>r.toolOffer),[
    {sent:0,reason:'disabled'},{sent:0,reason:'empty'},{sent:0,reason:'finish'},undefined
  ]);
  assert.ok(f.requests.every(x=>!x.tools&&!x.toolOffer));
});
for(const [status,message]of [[400,'invalid max_tokens value'],[400,'tool arguments schema is invalid'],[401,'context_length_exceeded'],[403,'prompt too long'],[413,'context_length_exceeded']]){
  test('不把其他错误当容量或工具不支持 HTTP '+status+' '+message,async t=>{
    const f=await fixture(t,(_,res)=>send(res,{error:{message}},status));f.model.discovery={toolMode:'auto'};f.add('user','原话');
    await assert.rejects(f.run({tools:[tool]}),err=>err.upstreamStatus===status&&err.code!=='CONTEXT_LIMIT');assert.equal(f.requests.length,1);
    assert.deepEqual(f.usage[0].toolOffer,{sent:1});
  });
}
test('明确的输出上限只缩短请求额度，保留历史，不能被思考模型的最小建议值覆盖',async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{message:'max_tokens is too large: 4096. This model supports at most 1200 completion tokens.'}},400):send(res,ok()));
  f.model.model='gpt-5-mini';f.model.maxTokens=4096;f.add('user','在吗');await f.run();
  assert.deepEqual(f.requests.map(b=>b.max_completion_tokens),[4096,1200]);assert.equal(f.model.maxTokens,4096);
  assert.deepEqual(f.requests[0].messages,f.requests[1].messages);
});
test('第 6 站：工具定义超窗时不静默拔掉工具，无大容量工具备用则直接报错，有大容量工具备用则完整带工具切换',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok()),{value:1100,source:'metadata'});
  f.model.discovery={toolMode:'auto'};f.add('user','今天过得好吗');
  const tools=R.tools(f.s,f.role,f.model);assert.ok(P.estimate({messages:[],tools})>1100);
  await assert.rejects(f.run({tools}),err=>err.code==='CONTEXT_LIMIT'&&/工具说明超过模型的对话容量/.test(err.message));
  assert.equal(f.requests.length,0);
  // Text-only fallback must NOT silently drop tools either
  f.s.settings.ai.models.push({...f.model,id:'text-big',model:'纯文大窗',capabilities:['text'],maxContextTokens:32000});
  f.s.settings.ai.assign.chatFallbacks=['text-big'];
  await assert.rejects(f.run({tools}),{code:'CONTEXT_LIMIT'});
  assert.equal(f.requests.length,0);
  // Larger tool-capable fallback succeeds WITH tools intact
  f.s.settings.ai.models.push({...f.model,id:'other',model:'备用',capabilities:['text','tool_use'],maxContextTokens:32000});
  f.s.settings.ai.assign.chatFallbacks=['text-big','other'];
  await f.run({tools});assert.equal(f.requests.length,1);assert.equal(f.requests[0].model,'备用');assert.equal(f.requests[0].tools.length,tools.length);
  assert.deepEqual(f.usage.at(-1).toolOffer,{sent:tools.length,requested:0});
  f.model.maxContextTokens=32000;await f.run({tools});
  assert.equal(f.requests[1].model,'isolated-model');assert.deepEqual(f.usage.at(-1).toolOffer,{sent:tools.length,requested:0});
});
test('手选三项能力时不凭空附带媒体，明确拒绝工具直接报错且不修改保存配置',async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{param:'tools',code:'unsupported_parameter'}},422):send(res,ok()));
  f.model.capabilities=['text','image','audio','tool_use'];
  f.model.discovery={manualCapabilities:true,capabilityOverrides:{tool_use:true,image:true,audio:true}};
  const before=structuredClone(f.model);f.add('user','晚安');
  await assert.rejects(f.run({tools:[tool]}),{code:'PROVIDER_UNSUPPORTED_PARAMETER'});
  await f.run({tools:[tool]});
  assert.deepEqual(f.requests.map(b=>!!b.tools),[true,true]);
  assert.ok(f.requests.every(b=>b.messages.every(m=>typeof m.content==='string')));
  assert.deepEqual(f.model,before);assert.deepEqual(f.retries,[]);
});
test('历史图片被明确拒收后保留普通文字，转述较长也允许重建，原始记录不变',async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{message:'This model does not support image input.'}},400):send(res,ok()));
  f.model.capabilities=['text','image','audio','tool_use'];
  const image={type:'image_url',image_url:{url:'https://image.invalid/test.png'}};
  const messages=[{role:'user',content:[image]},{role:'assistant',content:'在。'},{role:'user',content:'下午好'}];
  const before=structuredClone(messages);
  const call=()=>Models.call(f.s,{messages,prepareMessages:async(config,input)=>config.capabilities.includes('image')?structuredClone(input):[{role:'user',content:'旧图转述'.repeat(550)},...input.slice(1)]});
  await call();await call();f.model.model='next';await call();
  assert.deepEqual(f.requests.map(b=>JSON.stringify(b).includes('image_url')),[true,false,false,true]);
  assert.ok(f.requests.every(b=>b.messages.at(-1).content==='下午好'));
  assert.deepEqual(messages,before);assert.deepEqual(f.model.capabilities,['text','image','audio','tool_use']);
});
test('当前图片不能转述时不把图片当普通文本重发，也不会将损坏的文件误判为不支持识图',async t=>{
  const f=await fixture(t,(_,res,n)=>send(res,{error:{message:n===1?'This model does not support image format PNG.':'当前模型不支持图片输入。'}},400));
  f.model.capabilities=['text','image'];
  const messages=[{role:'user',content:[{type:'image_url',image_url:{url:'https://image.invalid/test.png'}}]}];
  const call=()=>Models.call(f.s,{messages,prepareMessages:async(config,input)=>{
    if(!config.capabilities.includes('image'))throw Object.assign(new Error('无法识图'),{code:'PROVIDER_PROTOCOL_UNSUPPORTED'});
    return input;
  }});
  await assert.rejects(call(),{code:'PROVIDER_ERROR'});
  assert.ok((await Models.resolveChat(f.s)).capabilities.includes('image'));
  await assert.rejects(call(),/图片输入/);assert.equal(f.requests.length,2);
  assert.ok(!(await Models.resolveChat(f.s)).capabilities.includes('image'));
});
test('用户手动指定的窗口不被上游更大的数字覆盖',async t=>{
  const f=await fixture(t,(_,res)=>reject(res,'This model\'s maximum context length is 65536 tokens.'));
  f.model.maxContextTokens=1400;f.add('user','保持手动值');
  await assert.rejects(f.run(),{code:'CONTEXT_LIMIT'});assert.equal((await Models.resolveChat(f.s)).maxContextTokens,1400);
  assert.equal(f.requests.length,1);
});
test('用户取消请求后，容量拒绝不再重试或切换备用',async t=>{
  const f=await fixture(t,(_,res)=>reject(res));const controller=new AbortController();
  f.s.settings.ai.models.push({...f.model,id:'backup',model:'备用'});f.s.settings.ai.assign.chatFallbacks=['backup'];
  f.history();f.add('user','新消息');await assert.rejects(f.run({signal:controller.signal,onUsage:()=>controller.abort()}),{name:'AbortError'});
  assert.equal(f.requests.length,1);
});
test('混合语音与文字连发后，实际发出的合并消息仍计入文字与本轮背景',async t=>{
  const f=await fixture(t,(_,res)=>send(res,ok(),200));
  const voice=f.add('user','[语音]');voice.type='voice';voice.meta={transcript:'一起去吗'};
  f.add('user','后续内容'.repeat(250));
  await f.run();const last=f.requests.at(-1).messages.at(-1);
  assert.match(last.content,/<turn_context>[\s\S]*<\/turn_context>\n一起去吗（语音）\n<message_time>[^<]+<\/message_time>\n后续内容/);
  assert.equal(P.estimate(last),P.estimate(last.content));
});
test('服务商输入上限首次拒绝后单独生效，之后的模型请求不再超限',async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{message:'The input token count (5329) exceeds the maximum number of tokens allowed (1900).'}},400):send(res,ok()));
  R.apply(f.s,'compression',{strategy:'truncate'});
  f.history();f.add('user','最后');await f.run();await f.run();
  assert.equal(f.requests.length,3);assert.ok(P.estimate(f.requests[0])>1900);
  for(const b of f.requests.slice(1)){assert.ok(P.estimate(b)<=1900);assert.match(JSON.stringify(b),/最后/);}
});
test('HTTP 200 的明确参数错误不重试，不当作空回复、超限或工具不支持',async t=>{
  const f=await fixture(t,(_,res)=>send(res,{error:{code:400,message:'invalid tool schema sk-fixture'}}));
  f.model.discovery={toolMode:'auto'};f.add('user','普通对话');
  await assert.rejects(f.run({tools:[tool]}),e=>e.upstreamStatus===400&&e.code==='PROVIDER_ERROR'&&!/sk-fixture/.test(e.message));
  assert.equal(f.requests.length,1);
});
test('隔离应用经 /api/chat 连续两轮，SQLite 中用户与助手各两条且无失败记录',async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createApp}=require('../server.cjs');
  const f=await fixture(t,(_,res,n)=>send(res,ok(n===1?'在呢。':'还没呢。',{prompt_tokens:n===1?8191:3200,completion_tokens:4})));
  R.get('schedule').saveSettings(f.s,f.role.id,{enabled:false});
  f.model.maxContextTokens=8192;f.model.timeoutSeconds=3;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-context-local-')),roleId=f.role.id;
  const app=createApp({dataDir:dir,port:0,host:'127.0.0.1',mediaTimers:false,initialState:()=>f.s});
  t.after(async()=>{await app.close();fs.rmSync(dir,{recursive:true,force:true});});
  await app.listen();const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function post(route,body){
    const res=await fetch(base+route,{method:'POST',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json();if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];if(data.csrfToken)csrf=data.csrfToken;
    assert.equal(res.status,200,data.message);return data;
  }
  await post('/api/setup',{password:'Isolated-chat-test-2026!',displayName:'本机测试'});
  const rows=()=>app.db.prepare("SELECT json FROM messages WHERE role_id=? AND sender IN ('user','assistant') ORDER BY seq").all(roleId).map(row=>JSON.parse(row.json));
  for(const [n,text]of ['彻哥','还没睡？'].entries()){
    await post('/api/chat',{roleId,text,requestId:'local-short-chat-'+n});
    const until=Date.now()+12000;
    while(Date.now()<until&&rows().length<2*n+2&&!rows().some(m=>m.status==='error'))await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(rows().length,2*n+2);
  }
  assert.deepEqual(rows().map(m=>m.content),['彻哥','在呢。','还没睡？','还没呢。']);assert.ok(rows().every(m=>m.status==='sent'));
  assert.equal(f.requests.length,2);assert.match(JSON.stringify(f.requests[1]),/在呢。/);
});
for(const [message,window,input] of [
  ["This model's maximum context length is 8K tokens, but 20972 tokens were sent.",8000],
  ["This model's maximum context length is 1.5M tokens, 1600000 were sent.",1500000],
  ['Input token count (4200) exceeds maximum number of tokens allowed (4k).',8192,4000],
  ['Maximum context length is 16,384 tokens.',16384],
  ['Maximum context length is 8KiB.',8192],
  ['Maximum context length is 1.5 tokens.',8192],
  ['Maximum context length is 1,23 tokens.',8192],
]){
  test('容量单位按完整数字校准，不能误拦下一次短消息 '+message,async t=>{
    const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{message}},400):send(res,ok()));
    f.add('user','早');await assert.rejects(f.run(),{code:'CONTEXT_LIMIT'});
    const c=await Models.resolveChat(f.s);assert.equal(c.maxContextTokens,window);assert.equal(c.capacity.maxInputTokens,input);
    f.add('assistant','在');f.add('user','早');assert.equal(await f.run(),'收到了。');assert.equal(f.requests.length,2);
  });
}
for(const [message,param] of [
  ["Unsupported parameter: 'tools[0].function.strict'."],
  ['Unknown parameter: tools.0.function.parameters.additionalProperties'],
  ['Unsupported parameter: tools','tools[0].type'],
  ['Invalid max_tokens: model maximum context length is 4096, max_tokens must be greater than 0.'],
]){
  test('子字段或参数错误不能关闭整套工具或污染容量 '+message,async t=>{
    const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{message,param}},400):send(res,ok()));
    f.model.discovery={toolMode:'auto'};f.add('user','早');
    await assert.rejects(f.run({tools:[tool]}),{code:'PROVIDER_ERROR',upstreamStatus:400});
    assert.equal((await Models.resolveChat(f.s)).maxContextTokens,8192);await f.run({tools:[tool]});
    assert.deepEqual(f.requests.map(b=>!!b.tools),[true,true]);
  });
}
test('服务商拒绝默认回复长度后立即显式下发其上限，后续也遵循且不修改设置',async t=>{
  const f=await fixture(t,(_,res,n)=>n===1?send(res,{error:{message:'max_tokens is too large: 4096. This model supports at most 3000 completion tokens.'}},400):send(res,ok()));
  f.add('user','早');assert.equal(await f.run(),'收到了。');assert.equal(await f.run(),'收到了。');
  assert.deepEqual(f.requests.map(b=>b.max_tokens),[undefined,3000,3000]);assert.equal(f.model.maxTokens,null);
  assert.deepEqual(f.requests[0].messages,f.requests[1].messages);
});
test('只将明确拒绝顶层 tools 的错误识别为不支持工具',()=>{
  const {classify}=require('../lib/engine/context-budget.cjs');
  for(const message of ['Unknown parameter: tools',"Unsupported parameter: 'tools'.",'This model does not support tools.','tools are not supported','当前模型不支持工具调用','This model does not support tool calls','This endpoint does not support tool use']){
    assert.equal(classify({error:{message}})?.type,'tools',message);
  }
  for(const message of ['parallel_tools is unsupported','tools[1].function.name is unsupported','Unknown parameter: tools.0','不支持工具参数 strict','Timeout: tools not supported','This model does not support tools with strict schema']){
    assert.equal(classify({error:{message}}),undefined,message);
  }
});
for(const [message,size]of [['This model does not support tools.',50],['Maximum context length is 950 tokens.',2200],['malformed JSON',50]]){
  for(const backup of [false,true])test('当轮工具回执不得因容量或协议拒绝丢失 '+message+' 备用='+backup,async t=>{
    const name='query_life_schedule',call={...toolCall,function:{name,arguments:'{}'}};
    const f=await fixture(t,(_,res,n)=>{
      if(n===1)return send(res,{choices:[{message:{content:null,tool_calls:[call]}}]});
      if(n===2)return message==='malformed JSON'?res.end('{'):send(res,{error:{message}},400);
      send(res,ok());
    });
    f.model.discovery={toolMode:'auto'};
    f.s.settings.ai.models.push({...f.model,id:'text',model:'text',capabilities:['text']});
    f.s.settings.ai.assign.chatFallbacks=['text'];
    if(backup){f.s.settings.ai.models.push({...f.model,id:'other',model:'other'});f.s.settings.ai.assign.chatFallbacks.push('other');}
    f.history(4,120);f.add('user','查日程具体安排？');let count=0;
    const tools=[{...tool,function:{...tool.function,name,description:'简'.repeat(size)}}];
    const run=f.run({tools,executeTool:async()=>{count++;return {ok:true,appointments:['ORIGINAL_RESULT_5pm']};}});
    const unknown=message==='malformed JSON';
    if(unknown)await assert.rejects(run,{resultUnknown:true});
    else if(backup)assert.equal(await run,'收到了。');else await assert.rejects(run,e=>/工具|回执/.test(e.message));
    assert.equal(count,1);assert.deepEqual(f.requests.map(b=>b.model),backup&&!unknown?['isolated-model','isolated-model','other']:['isolated-model','isolated-model']);
    assert.deepEqual(f.usage[0].toolOffer,{sent:1,requested:1});
    assert.deepEqual(f.usage[1].toolOffer,message.includes('support tools')?{sent:1,reason:'rejected'}:{sent:1});
    if(backup&&!unknown)assert.deepEqual(f.usage[2].toolOffer,{sent:1,requested:0});
    for(const body of f.requests.slice(1)){
      assert.deepEqual(body.tools,tools);assert.deepEqual(body.messages.find(m=>m.tool_calls).tool_calls,[call]);
      const receipt=body.messages.find(m=>m.role==='tool');assert.equal(receipt.tool_call_id,'once');assert.match(receipt.content,/ORIGINAL_RESULT_5pm/);
    }
    assert.ok((await Models.resolveChat(f.s)).capabilities.includes('tool_use'));
  });
}

for(const disobeyAgain of [false,true]){
  test('停用工具后仅带回执且不执行多余动作'+(disobeyAgain?'，违规即停':'，只请求一次纯文字'),async t=>{
    const f=await fixture(t,(_,res,n)=>{
      const more={...toolCall,id:'request-'+n};
      send(res,n===2&&!disobeyAgain?ok('没有更多记录。'):{choices:[{message:{content:n>1?'误报成功':null,tool_calls:[more]}}]});
    });
    f.add('user','请查一下。');R.apply(f.s,'actions',{maxSteps:1});
    let count=0;
    const result=f.run({tools:[tool],executeTool:async()=>{count++;return {sent:true,answer:'本次结果'};}});
    if(disobeyAgain)await assert.rejects(result,{code:'PROVIDER_RESPONSE'});
    else assert.equal(await result,'没有更多记录。');
    assert.equal(count,1);assert.equal(f.requests.length,2);
    const [,final]=f.requests;
    assert.deepEqual(f.usage.map(r=>r.toolOffer),[{sent:1,requested:1},{sent:0,reason:'finish'}]);
    assert.equal(final.tools,undefined);assert.equal(final.tool_choice,undefined);assert.equal(final.parallel_tool_calls,undefined);
    assert.equal(final.messages.at(-1).role,'tool');
    assert.equal(final.messages.at(-1).tool_call_id,'request-1');assert.doesNotMatch(JSON.stringify(final.messages),/误报成功/);
    assert.deepEqual(f.retries,[]);
  });
}

test('日程问题只有文本回复时不猜测服务商或自动重发，不伪造查询结果',async t=>{
  const answer='请连接至 Google Calendar 以打开该扩展。';
  const f=await fixture(t,(_,res)=>send(res,ok(answer)));
  f.model.model='gemini-4-hydrogen-大杯';
  f.add('user','能查一下你的日程吗？');
  const executeTool=t.mock.fn();
  assert.equal(await f.run({tools:[{type:'function',function:{name:'query_life_schedule'}}],executeTool}),answer);
  assert.equal(executeTool.mock.callCount(),0);
  assert.equal(f.requests.length,1);
});
test('用户主动咨询外部日历或未提供日程工具时保留原答复',async t=>{
  const answer='可以在设置里连接 Google Calendar。';
  const f=await fixture(t,(_,res)=>send(res,ok(answer)));
  f.model.model='gemini-4-hydrogen-大杯';
  f.add('user','如何连接 Google Calendar 管理日程？');
  assert.equal(await f.run({tools:[{type:'function',function:{name:'query_life_schedule'}}]}),answer);
  f.add('user','帮我看看日程。');
  assert.equal(await f.run({tools:[tool]}),answer);assert.equal(f.requests.length,2);
});

const {streamingModelApi}=require('./reply-model-fixture.cjs');
function rejectStream(res,delta){
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  if(delta)res.write('data: '+JSON.stringify({choices:[{delta}]})+'\n\n');
  res.end('data: '+JSON.stringify({error:{code:'context_length_exceeded',status:400,message:'maximum context length is 2048 tokens'}})+'\n\n');
}
for(const receipt of [false,true])test('SSE 首帧拒绝超限仅裁旧轮一次，保留设定与本轮，工具回执='+receipt,async t=>{
  let actions=0;
  const f=await fixture(t,(_,res,n)=>receipt&&n===1?send(res,{choices:[{message:{content:null,tool_calls:[toolCall]}}]}):
    n===(receipt?2:1)?rejectStream(res):send(res,ok()));
  R.apply(f.s,'compression',{strategy:'truncate'});
  f.history();f.add('user','本轮完整输入');
  assert.equal(await f.run({modelApi:streamingModelApi,...(receipt&&{tools:[tool],executeTool:async()=>{actions++;return {ok:true};}})}),'收到了。');
  assert.equal(f.requests.length,receipt?3:2);assert.equal(f.retries.length,1);assert.equal(actions,Number(receipt));
  const [a,b]=f.requests.slice(-2);assert.ok(a.stream&&b.stream&&P.estimate(a)>2048&&P.estimate(b)<2048);
  assert.deepEqual(b.messages[0],a.messages[0]);assert.match(JSON.stringify(b),/本轮完整输入/);
  if(receipt){assert.deepEqual(b.messages.slice(-2),a.messages.slice(-2));assert.equal(b.messages.at(-1).tool_call_id,'once');}
});
test('SSE 连续首帧超限最多缩减一次',async t=>{
  const f=await fixture(t,(_,res)=>rejectStream(res));R.apply(f.s,'compression',{strategy:'truncate'});f.history();f.add('user','本轮');
  await assert.rejects(f.run({modelApi:streamingModelApi}),{code:'CONTEXT_LIMIT'});assert.equal(f.requests.length,2);
});
for(const delta of [{content:'半句'},{reasoning_content:'思考'},{tool_calls:[toolCall]}])test('SSE 已有输出不裁历史或重发 '+Object.keys(delta)[0],async t=>{
  const f=await fixture(t,(_,res)=>rejectStream(res,delta));f.history();f.add('user','本轮');
  await assert.rejects(f.run({modelApi:streamingModelApi}),{code:'PROVIDER_RESPONSE',partialStream:true});
  assert.equal(f.requests.length,1);assert.deepEqual(f.retries,[]);
});

test('模型配置原页按策略切换裁剪参数，默认 50 轮，摘要提示尽量保留 16 轮',()=>{
  const window={Pipi:{icons:{chevron:''},esc:value=>String(value)}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../public/model-settings.js'),'utf8'),{window});
  const modules=R.list(),settings={compression:{},caption:{prompt:''}},ai={models:[],sources:[],assign:{}};
  const field=modules.find(m=>m.id==='compression').settings.find(f=>f.key==='dropTurns');
  assert.deepEqual(field.showWhen,{key:'strategy',value:'truncate'});
  const render=()=>window.PipiModels.renderPreferences({ai,modules,settings});
  const initial=render();
  assert.match(initial,/整理旧聊天时，尽量保留最近 16 轮/);assert.match(initial,/50 轮/);
  assert.doesNotMatch(initial,/每次裁剪轮数|data-model-pref="dropTurns"/);
  settings.compression.strategy='truncate';
  assert.match(render(),/每次裁剪轮数/);assert.doesNotMatch(render(),/整理旧聊天时，尽量保留最近 16 轮/);
});
