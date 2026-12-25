// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),vm=require('node:vm');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {setTimeout:wait}=require('node:timers/promises');
const S=require('../lib/state.cjs'),AI=require('../lib/providers.cjs'),R=require('../lib/engine/registry.cjs');
const M=require('../lib/engine/models.cjs'),U=require('../lib/engine/usage.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const {testConnection}=require('../lib/engine/model-test.cjs'),{probeStation}=require('../lib/engine/station-probe.cjs');
const {appFunction}=require('./fixtures/app-source.cjs');
const key='mock-private-62',funds='上游余额不足，请联系服务商',permission='当前密钥无权使用该模型，请检查模型权限';
const denial={error:{type:'new_api_error',message:'此令牌不允许访问该模型'}};
const reason=(data,upstreamStatus=403)=>AI.friendlyUpstreamReason({code:'PROVIDER_ERROR',upstreamStatus,rawBody:JSON.stringify(data)},key);
function logged(text){assert.equal(U.displayError(text),text);assert.doesNotMatch(text,/mock-private|one_api_error|new_api_error|https?:|Bearer|sk-/);}
test('62 账户、令牌、上游、模型及分组分别提示，通用错误类型不遮住正文',()=>{
  const cases=[
    [/上游余额不足/,['上游余额已用完','上游额度已耗尽','upstream balance too low','provider out of quota']],
    [/模型服务余额或额度不足/,['用户额度不足','用户剩余额度为 0','账户余额为0','额度已超出','Not enough credits','out of quota',
      'Your credit balance is too low','No remaining quota','Quota has been used up','quota limit reached','insufficient_user_quota',
      '预扣费额度失败, 用户剩余额度: 0.1, 需要预扣费额度: 1','Pre-consume quota failed','insufficient_quota (retry after 30s)']],
    [/当前密钥额度已用尽/,['令牌额度已达上限','令牌配额已超出限制','令牌已无额度','该令牌额度已用尽','Token quota exhausted','API key quota exceeded','Quota exceeded for this token']],
    [/当前密钥无权使用该模型/,['此令牌不允许访问该模型','该令牌无权使用模型：gpt-4o','无权访问该模型','该令牌无权访问模型 gpt-4o',
      '该令牌无权访问任何模型','该模型不在令牌允许的范围内','您没有访问该模型的权限','key has no permission for this model',
      'token has no access','This token has no access to model gpt-4o','token is not allowed to access this model',
      '该令牌没有使用模型 gpt-4o 的权限','You do not have permission to use this model',
      'You do not have access to this model','Your API key is not permitted to use this model']],
    [/分组密钥无权限/,['无权访问该分组','此令牌不允许访问该分组','No permission to access group default','token has no access to this group']],
    [/分组已停用或弃用/,['分组已被弃用','分组 default 已被弃用','令牌所属分组已停用','Group default has been deprecated']],
    [/当前分组不存在/,['令牌所属分组不存在','Group default not found']],
    [/分组未开通该模型/,['当前分组未开通该模型','当前请求可用的分组中未配置模型 gpt-4o','该模型未对当前分组开放',
      'Model gpt-4o is not configured for any group available to this request','group does not support this model']],
    [/无可用渠道/,['当前分组 default 下对于模型 gpt-4o 无可用渠道','No available channel for model x under group y']],
    [/访问权限不足/,['permission denied']], [/该模型未开通/,['该模型未开通','model_not_allowed']],
    [/限流/,['TPM quota exceeded per minute']], [/今日请求额度/,['Quota exhausted per day']]
  ];
  for(const [match,samples] of cases)for(const message of samples)for(const type of ['new_api_error','one_api_error',undefined]){
    const text=reason({error:{type,message:message+' (request id: mock-private-62)'}});
    assert.match(text,match,message+' => '+text);logged(text);
  }
  for(const type of ['permission_denied','invalid_request_error'])assert.equal(reason({error:{...denial.error,type}}),permission+'（HTTP 403）');
  assert.equal(reason({error:{type:'new_api_error',message:key}}),'服务商拒绝了请求，未说明原因（HTTP 403）');
  assert.equal(reason({error:{type:'one_api_error',message:'业务路由未开放，Bearer '+key}}),'中转站返回错误 · 业务路由未开放（HTTP 403）');
  assert.match(reason({error:{code:'out_of_quota'}},429),/余额或额度不足/);
});

async function fixture(t){
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const f={count:0,status:403,body:denial,type:'application/json'};
  const server=http.createServer(async(req,res)=>{
    for await(const _ of req){}
    f.count++;res.writeHead(f.status,{'Content-Type':f.type});
    res.end(typeof f.body==='string'?f.body:JSON.stringify(f.body));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    AI.destroyAgents();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;
  });
  const catalog=require('../lib/engine/model-catalog.cjs');
  t.mock.method(catalog,'resolveCapacity',async()=>({value:64000}));
  t.mock.method(catalog,'warmPublicCatalog',()=>{});
  const s=S.initial();R.ensure(s);
  S.apply(s,'role.save',{name:'隔离好友',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const role=s.roles[0],ai=M.migrate(s);
  R.get('schedule').saveSettings(s,role.id,{enabled:false});
  for(const id of ['memory','waiting','segments'])R.apply(s,id,{enabled:false});
  const source={id:'mock',template:'compatible',name:'本机模拟',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key};
  ai.sources.push(source);
  for(const kind of ['chat','stt','tts','decision','embedding','rerank','image']){
    ai.models.push({id:kind,kind,sourceId:'mock',model:kind==='stt'?'whisper-1':kind,enabled:true,
      capabilities:kind==='chat'?['text']:[],maxContextTokens:64000,protocol:'auto',extraBody:{}});
    ai.assign[kind]=kind;
  }
  ai.assign.chatFallbacks=[];
  return Object.assign(f,{s,role,source});
}
async function idle(runtime,id){
  const deadline=Date.now()+5000;
  while(runtime.isBusy(id)||runtime.active){assert.ok(Date.now()<deadline,'隔离请求未结束');await wait(5);}
}
test('62 真实 HTTP 到聊天重发和执行记录使用直译，日志保留脱敏分类，地址拦截不发请求',async t=>{
  const f=await fixture(t),{s,role}=f;
  const runtime=Runtime.create({getState:()=>structuredClone(s),mutate:fn=>({value:fn(s),state:structuredClone(s)})});
  t.after(()=>runtime.close());
  for(const [body,expected] of [
    [{error:{message:'上游余额不足'}},'上游余额不足（403）'],[denial,'此令牌不允许访问该模型（403）'],
    [{error:{message:'模型未开通'}},'模型未开通（403）'],
    [{error:{message:'内容被拦截'}},'内容被拦截（403）'],
    ['','无权访问（403）'],
    [null,'模型地址指向本机、私网或保留地址，已拦截，请检查服务地址或网络代理']
  ]){
    if(body===null)delete process.env.ALLOW_PRIVATE_PROVIDERS;
    f.body=body;const before=f.count;
    const m=S.message(s,role,'user','测试','text',{status:'pending'});
    runtime.enqueue(role.id,m.id);await idle(runtime,role.id);
    const deps={state:S.publicState(s),route:{arg:role.id},withChatModel:(ok,run)=>ok()&&run()};
    let dialog;
    vm.runInNewContext(appFunction('retryableReply','chat-actions')+appFunction('confirmRetry','chat-actions')+'confirmRetry(id);',{deps,id:m.id,retryMessage(){},actionSheet:(copy,actions)=>{dialog=[actions[0].label,copy];}});
    assert.deepEqual(dialog,['重试回复','消息已送达，回复失败 · '+expected]);assert.equal(f.count-before,body===null?0:1);
    assert.equal(Object.values(s.engine.data.execution.runs).at(-1).error,expected);
    logged(U.report(s).logs.items[0].error);assert.doesNotMatch(expected,/mock-private/);
  }
});
test('62 重定向、意外 SSE 错误及伪装事件流不交付残包、不自动重发',async t=>{
  const f=await fixture(t);
  for(const [status,type,body,pattern] of [
    [302,'text/plain','',/重定向.*接口地址.*302/],
    [200,'text/event-stream','event: error\ndata: '+JSON.stringify(denial)+'\n\n',/密钥无权使用该模型/],
    [200,'application/json',': heartbeat\n\ndata: '+JSON.stringify(denial)+'\n\n',/密钥无权使用该模型/],
    [200,'text/event-stream','event: error\r\ndata: 上游余额已用完\r\n\r\n',/上游余额不足/]
  ]){
    Object.assign(f,{status,type,body});
    const before=f.count,rows=[];
    await assert.rejects(M.call(f.s,{messages:[],onUsage:r=>rows.push(r)}),error=>{
      assert.match(error.message,pattern);logged(error.message);assert.equal(rows[0].error,error.message);return true;
    });
    assert.equal(f.count-before,1);
  }
  assert.throws(()=>require('../lib/provider-audio.cjs').parseSSE('event: error\ndata: '+JSON.stringify(denial)+'\n\n',key),/密钥无权使用该模型/);
  f.body='data: '+JSON.stringify(denial.error)+'\n\n';
  await assert.rejects(AI.request(f.source,'/chat/completions',{body:{stream:true},chatStream:true}),error=>{
    assert.equal(error.code,'PROVIDER_RESPONSE');assert.equal(error.message,permission+'（HTTP 200）');return true;
  });
});
test('62 语音、判断、聊天、向量和图片的 200 包装拒绝保留原因和用量',async t=>{
  const f=await fixture(t);f.status=200;
  for(const id of ['chat','stt','tts','decision','embedding','rerank','image']){
    const rows=[],before=f.count,options={onUsage:r=>rows.push(r)};
    await assert.rejects(id==='image'?AI.generateImage(f.s,'测试',options):testConnection(f.s,id,options),id==='image'?/密钥无权使用该模型/:/此令牌不允许访问该模型/);
    assert.equal(f.count-before,1);assert.equal(rows.length,1);assert.equal(rows[0].success,false);assert.equal(rows[0].error,permission+'（HTTP 200）',id);
  }
  const native=require('../lib/provider-native.cjs');
  for(const sourceTemplate of ['minimax','qwen','breezeblue']){
    f.body=sourceTemplate==='minimax'?{base_resp:{status_code:1008,status_msg:'上游余额已用完'}}:denial;
    await assert.rejects(native.speak({...f.source,sourceTemplate,model:'test',voice:'test'},'测试',{}),sourceTemplate==='minimax'?/上游余额不足/:/密钥无权使用该模型/);
  }
});
test('62 模型列表与一键配置保留拒绝原因，探测超时和网络异常不回显凭据',async t=>{
  const f=await fixture(t),sources=[{...f.source,id:'pipi'}];
  for(const status of [200,403,404,405,501]){
    f.status=status;
    await assert.rejects(M.list(f.s,{kind:'chat',sourceId:'mock'}),error=>{
      assert.ok(error.message.includes(permission+'（HTTP '+status+'）'),error.message);return true;
    });
    const [item]=await probeStation(sources);
    assert.match(item.message,/对话模型分组.*密钥无权使用该模型/);
  }
  for(const [status,match] of [[404,/未找到模型列表接口/],[405,/不允许 GET 请求/],[501,/未实现模型列表接口/]]){
    f.status=status;f.body={};
    await assert.rejects(M.list(f.s,{kind:'chat',sourceId:'mock'}),error=>{
      assert.match(error.message,match);assert.match(error.message,/手动填写模型名/);return true;
    });
    const [item]=await probeStation(sources);assert.match(item.message,match);
  }
  for(const [code,pattern] of [['PROVIDER_NETWORK',/网络/],['STATION_PROBE_TIMEOUT',/超时/],['PROVIDER_TIMEOUT',/超时/],['PROVIDER_SSRF',/已拦截/]]){
    const [item]=await probeStation(sources,{request:async()=>{throw Object.assign(Error(key),{code});}});
    assert.equal(item.status,'warning');assert.match(item.message,pattern);assert.ok(!item.message.includes(key));
  }
  const [dns]=await probeStation(sources,{request:async()=>{
    throw Object.assign(Error(key),{code:'PROVIDER_NETWORK',networkDetail:{phase:'dns',host:key}});
  }});
  assert.equal(dns.message,'对话模型分组 · 无法解析模型服务地址，请检查域名或网络');
});
test('聊天和型号测试仅输出安全诊断句和真实错误码',async t=>{
  const f=await fixture(t);
  for(const [message,expected] of [
    ['Invalid API key','API 密钥无效'],['insufficient_quota','当前额度已用完'],
    ['Model moon-v1 does not exist','模型 moon-v1 不存在'],['content_filter','内容被安全策略拦截'],
    ['Too many requests','请求频率达到上限'],['Bad Gateway','网关错误'],
    ['Transient manifold mismatch','Transient manifold mismatch'],
    ['服务暂时不可用，Bearer '+key,'服务暂时不可用'],
    ['令牌已经失效。','令牌已经失效。']
  ]){
    f.body={error:{message}};f.status=429;
    await assert.rejects(testConnection(f.s,'chat'),e=>e.message===expected+'（429）');
  }
  for(const message of ['<html>'+key+'</html>','request body: secret-user','sk-credential89',key]){
    assert.doesNotMatch(AI.formatDiagnostic({upstreamStatus:502,rawBody:JSON.stringify({error:{message}})},key),/secret-user|mock-private|credential|html/);
  }
  assert.equal(AI.formatDiagnostic({code:'PROVIDER_TIMEOUT',status:504}),'请求超时');
  assert.equal(AI.formatDiagnostic(AI.wrappedError({error:{code:'invalid_api_key'}},key)),'API 密钥无效');
  assert.equal(AI.formatDiagnostic(AI.wrappedError({error:{code:401,message:'Invalid API key'}},key)),'API 密钥无效（401）');
});
test('62 朋友圈后台失败保留日志和状态，不写假动态',async t=>{
  const f=await fixture(t),{s,role}=f;
  f.status=200;
  const runtime=Runtime.create({getState:()=>structuredClone(s),mutate:fn=>({value:fn(s),state:structuredClone(s)})});
  t.after(()=>runtime.close());
  assert.ok(runtime.initiate(role.id,{kind:'moment',instruction:'发动态'}));await idle(runtime,role.id);
  const row=U.report(s).logs.items[0];
  assert.equal(row.purpose,'moment');assert.equal(row.error,permission+'（HTTP 200）');
  assert.equal(s.settings.backgroundStatus.lastError,row.error);assert.equal(s.moments.length,0);
});
test('62 手机宽度首次发送和重发失败沿用原菜单，聊天重发弹窗显示模型原因',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:45000
},async t=>{
  const f=await fixture(t),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-reasons62-'));
  let browser,app;
  t.after(async()=>{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-reasons62-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const message=S.message(f.s,f.role,'user','待重试','text',{status:'error',error:permission+'（HTTP 403）'});
  app=require('../server.cjs').createApp({dataDir:dir,port:0,host:'127.0.0.1',initialState:()=>f.s,mediaTimers:false,providerUrlAllowlist:[f.source.baseUrl]});
  const base='http://127.0.0.1:'+(await app.listen()).port;
  browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  const setup=await context.request.post(base+'/api/setup',{headers:{origin:base},data:{password:crypto.randomUUID(),displayName:'隔离测试'}});
  assert.equal(setup.status(),200);
  const page=await context.newPage(),requests=[];
  page.setDefaultTimeout(8000);
  await page.addInitScript(()=>{localStorage.setItem('pipi.first-use-notice.seen','1');localStorage.setItem('pipi.appearance.skin','classic');});
  await page.route('**/api/chat/send',route=>{
    requests.push(route.request().postDataJSON());
    return route.fulfill({status:400,json:{error:requests.length===1?'网络连接失败':'图片已过期，请重新选择图片'}});
  });
  await page.goto(base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
  await page.evaluate(id=>Pipi.showView('chat',id),f.role.id);
  await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
  const shot=async name=>{if(process.env.PIPI_ERRORS62_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_ERRORS62_SHOTS,name+'.png')});};
  await page.locator('[data-retry="'+message.id+'"]').click();
  assert.deepEqual(await page.locator('.sheet-action').allInnerTexts(),['重试回复','编辑','删除']);
  assert.equal(await page.locator('.sheet-caption').innerText(),'消息已送达，回复失败 · '+message.error);
  await shot('retry');await page.locator('.overlay-mask').click({position:{x:5,y:5}});
  await page.locator('#compose-text').fill('新消息');await page.locator('#compose-form button[type=submit]').click();
  const failed=page.locator('[data-failed-send]'),caption=page.locator('.sheet-caption');
  await failed.click();assert.match(await caption.innerText(),/网络连接失败/);
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#toast')?.textContent.includes('图片已过期'));
  await page.setViewportSize({width:320,height:700});await failed.click();
  assert.match(await caption.innerText(),/图片已过期，请重新选择图片/);assert.doesNotMatch(await caption.innerText(),/网络连接失败/);
  assert.equal(await caption.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);await shot('resend');
});

for(const [code,message,expected] of [
  [401,'Invalid API key '+key,'API 密钥无效（401）'],
  [403,'key has no permission for this model '+key,'当前密钥无权使用该模型（403）'],
  [403,'<html>Cloudflare WAF Access Denied '+key+'</html>','请求被防火墙拦截（403）'],
  [429,'Too many requests. Authorization: Bearer '+key,'请求频率达到上限（429）'],
  [429,'请求频率过高 '+key+' 私密原文','请求频率过高（429）']
])test('语音条识别失败沿用脱敏诊断 '+expected,async t=>{
  const error=AI.wrappedError({error:{code,message}},key);
  t.mock.method(AI,'understandVoice',async()=>{throw error;});
  const row={id:'recording',roleId:'friend',sender:'user',status:'pending',type:'voice',createdAt:12,meta:{audio:'recording.wav'}};
  const state={messages:[row]};
  await assert.rejects(require('../lib/engine/modules/voice.cjs').transcribeRecording(state,row,{mutate:fn=>fn(state)}),e=>e===error);
  assert.equal(row.status,'error');assert.equal(row.error,expected);assert.equal(row.error,AI.formatDiagnostic(error,key));
  assert.ok(row.failureId);assert.doesNotMatch(JSON.stringify(row),/mock-private|私密原文|Bearer/);
});
