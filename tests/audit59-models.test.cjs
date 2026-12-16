// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),P=require('../lib/providers.cjs'),Models=require('../lib/engine/models.cjs');
const Usage=require('../lib/engine/usage.cjs'),Registry=require('../lib/engine/registry.cjs'),Memory=require('../lib/engine/modules/memory.cjs');
const Store=require('../lib/engine/memory-store.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),Moments=require('../lib/engine/modules/life-moments.cjs');
const {testConnection}=require('../lib/engine/model-test.cjs'),{probeStation}=require('../lib/engine/station-probe.cjs');
const Delivery=require('../lib/engine/delivery.cjs'),Budget=require('../lib/engine/context-budget.cjs');
const upstream=(upstreamStatus,data)=>Object.assign(new Error(),{code:'PROVIDER_ERROR',upstreamStatus,rawBody:JSON.stringify(data)});
const answer=content=>({choices:[{message:{role:'assistant',content}}]});
function fixture(t){
  const s=S.initial();Registry.ensure(s);
  S.apply(s,'role.save',{name:'隔离好友',prompt:'夜班观测员',voiceMode:'off'});
  const role=s.roles[0],ai=Models.migrate(s),rows=[];
  ai.sources.push({id:'isolated',template:'compatible',name:'测试',key:'mock-key',baseUrl:'https://fixture.invalid/v1'});
  for(const id of ['chat','backup','embedding','rerank']){
    const kind=id==='backup'?'chat':id;
    ai.models.push({id,kind,model:id,sourceId:'isolated',enabled:true,capabilities:kind==='chat'?['text','tool_use']:[],protocol:'auto',maxContextTokens:10000,extraBody:{}});
    if(id!=='backup')ai.assign[kind]=id;
  }
  ai.assign.chatFallbacks=['backup'];
  Registry.apply(s,'memory',{enabled:true,useEmbedding:true,maxInjectCount:1});
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:10000}));
  const onUsage=row=>{rows.push(row);Usage.record(s,row);};
  return {s,role,rows,onUsage,ctx:{getState:()=>s,mutate:fn=>({value:fn(s),state:s}),onUsage,roleId:role.id,signal:new AbortController().signal,clock:Date.now}};
}
test('11 direct relay preserves the reason on both phone transports and cancels once',async t=>{
  const {s,rows,onUsage}=fixture(t),expected=[];
  for(const client of ['ios','android'])for(const [abortSource,reason] of [['replaced','被新消息打断'],['cancel','请求已主动取消'],['stopped','服务已停止']]){
    const controller=new AbortController(),events=[];
    const relay=require('../lib/direct-relay.cjs').create({hasActiveSse:()=>true,destinationImpl:async()=>({url:new URL('https://fixture.invalid')}),
      publishToSession(_session,event){events.push(event);if(event==='direct-request')queueMicrotask(()=>controller.abort(Object.assign(new DOMException('private','AbortError'),{abortSource})));return true;}});
    relay.register('s',{client,deviceId:'mock',enabled:true});
    await assert.rejects(Models.call(s,{messages:[],transport:relay.createTransport('s'),signal:controller.signal,onUsage}),{abortSource});
    assert.deepEqual(events,['direct-request','direct-cancel']);relay.close();expected.push(reason);
  }
  assert.deepEqual(rows.map(row=>Usage.displayError(row.error)),expected);
});
test('12 only explicit empty output stops retry and fallback, also after a tool receipt',async t=>{
  const {s,onUsage,rows}=fixture(t);
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  for(const data of [{error:{code:'empty_response'}},{code:'EMPTY_RESPONSE'},{error:{details:[{reason:'empty_response'}]}}]){
    const calls=[],retries=[];
    await assert.rejects(Models.call(s,{messages:[{role:'tool',content:'已完成'}],stopOnDraft:true,completeChatReply:true,onUsage,
      onRetry:v=>retries.push(v),transport:async c=>{calls.push(c.id);throw upstream(502,data);}}),{manualRetry:true});
    assert.deepEqual(calls,['chat']);assert.deepEqual(retries,[]);assert.match(rows.at(-1).error,/空.*502/);
  }
  let count=0;
  await Models.call(s,{messages:[],stopOnDraft:true,onUsage,transport:async()=>{if(!count++)throw upstream(502,{message:'temporary bad gateway'});return answer('正常。');}});
  assert.equal(count,2);
});
test('13 one status can mean different things, including nested relay fields',()=>{
  const cases=[
    [403,{code:'insufficient_balance',message:'Service refused'},/余额/],
    [403,{error:{message:'上游没余额了'}},/上游余额不足/],
    [403,{error:{status:'PERMISSION_DENIED',details:[{reason:'BILLING_DISABLED'}]}},/未启用计费/],
    [403,{error:{message:'令牌额度已耗尽'}},/密钥额度/],
    [403,{error:{details:[{reason:'API_KEY_INVALID'}]}},/令牌无效|密钥无效/],
    [403,{error:{message:'令牌已过期'}},/已过期/],
    [403,{error:{message:'令牌已过期'},detail:'余额不足'},/过期.*余额/],
    [403,{message:'当前分组没有使用该模型的权限'},/分组.*无权限/],
    [403,{message:'key has no permission for this model'},/密钥无权使用该模型/],
    [403,{message:'permission denied'},/访问权限不足/],
    [403,{message:'当前分组下模型无可用渠道'},/无可用渠道/],
    [403,{message:'Forbidden'},/拒绝.*未说明/],
    [403,{error:{message:'该模型未开通'}},/模型未开通/],
    [404,{error:{code:'model_not_found'}},/模型不存在/],
    [400,{error:{code:'content_policy_violation'}},/内容.*拦截/],
    [429,{message:'Quota exceeded for requests per minute'},/限流|频繁/],
    [403,{message:'Quota exhausted per day'},/今日|每日/],
    [403,{error:{error:JSON.stringify({code:'context_length_exceeded'})}},/对话容量|过长/],
    [403,{error:{details:[{reason:'INSUFFICIENT_BALANCE'}]}},/余额/],
    [403,{code:'STATION_REJECTED',msg:'此渠道不可用'},/渠道不可用/],
    [403,{error:{message:'业务路由未开放'}},/业务路由未开放/],
    [403,{error:{message:'业务路由未开放，Authorization: Bearer private'}},/业务路由未开放（HTTP/],
    [504,{message:'Gateway timeout'},/超时/],
    [502,{error:{code:'empty_response'}},/空/]
  ];
  const wrong=[];
  for(const [status,body,pattern] of cases){
    const error=Budget.providerError(upstream(status,body)),value=P.friendlyUpstreamReason(error);
    if(!pattern.test(value)||!value.includes('HTTP '+status)||Usage.displayError(Usage.safeError(error))!==value)wrong.push([body,value]);
  }
  assert.deepEqual(wrong,[]);
});
test('13 wrapped errors, chat, direct and station diagnostics redact credentials and user input',async t=>{
  const {s,onUsage,rows}=fixture(t);
  for(const [data,pattern] of [[{code:30001,msg:'Account balance is insufficient.'},/余额/],[{error:{code:'permission_denied',details:[{reason:'API_KEY_INVALID'}]}},/无效/],[{promptFeedback:{blockReason:'SAFETY'}},/内容.*拦截/],[{choices:[{finish_reason:'content_filter',message:{content:''}}]},/内容.*拦截/],[{error:{message:'此路由暂未开放'}},/此路由暂未开放/]]){
    await assert.rejects(Models.call(s,{messages:[],stopOnDraft:true,onUsage,transport:async()=>data}),pattern);
    assert.match(rows.at(-1).error,pattern);
  }
  const [result]=await probeStation([{id:'pipi',key:'mock-key'}],{request:async()=>{throw upstream(403,{message:'上游余额不足'});}});
  assert.match(result.message,/上游余额不足/);
  t.mock.method(P,'request',async()=>({code:'invalid_api_key'}));
  for(const purpose of ['embedding','rerank']){
    await assert.rejects(testConnection(s,purpose,{onUsage}),/令牌无效/);
    assert.match(rows.at(-1).error,/令牌无效/);
  }
  for(const message of ['渠道异常 mock-key','路由异常 sk-private-token','请求异常 Bearer private','渠道异常 https://example.invalid/?token=private','请求异常 198.18.0.1','路由异常 test@example.invalid','错误：用户输入是私密消息','渠道错误 prompt: private','路由异常 13800138000','<html>private</html>']){
    const err=upstream(403,{message});
    const result=Usage.safeError(err,'mock-key');
    assert.doesNotMatch(result,/mock-key|sk-|private|私密|example|198\.18|138001|<html>/);
    assert.equal(Usage.displayError(result),result);
  }
});
test('14 a local address remains blocked with a useful reason in chat and logs',async t=>{
  const {s,rows,onUsage}=fixture(t),before=process.env.ALLOW_PRIVATE_PROVIDERS;
  delete process.env.ALLOW_PRIVATE_PROVIDERS;
  t.after(()=>{if(before!==undefined)process.env.ALLOW_PRIVATE_PROVIDERS=before;});
  s.settings.ai.sources.find(x=>x.id==='isolated').baseUrl='http://127.0.0.1:1';
  const error=await Models.call(s,{messages:[],onUsage}).catch(e=>e);
  assert.equal(error.code,'PROVIDER_SSRF');
  assert.match(P.friendlyUpstreamReason(error),/地址.*拦截/);
  assert.equal(Usage.displayError(rows[0].error),P.friendlyUpstreamReason(error));assert.doesNotMatch(rows[0].error,/127\.0/);
});
test('13 direct HTTP 403 uses the same nested classification as chat and logs',async t=>{
  const {s,onUsage,rows}=fixture(t),relay=require('../lib/direct-relay.cjs').create({
    hasActiveSse:()=>true,destinationImpl:async()=>({url:new URL('https://fixture.invalid')}),
    publishToSession(session,event,{id}){
      assert.equal(event,'direct-request');
      queueMicrotask(()=>relay.handleResult(session,{id,status:403,text:JSON.stringify({error:{message:'mock-key',details:[{reason:'BILLING_DISABLED'}]}})}));
      return true;
    }
  });
  relay.register('s',{deviceId:'mock',client:'ios',enabled:true});
  t.after(()=>relay.close());
  const error=await Models.call(s,{messages:[],onUsage,transport:relay.createTransport('s')}).catch(e=>e);
  assert.match(error.message,/未启用计费.*403/);
  assert.equal(rows[0].error,error.message);assert.doesNotMatch(JSON.stringify(rows),/mock-key/);
});
test('15 memory, profile, schedule and moments using chat record the real task even on failure',async t=>{
  const {s,role,ctx,rows}=fixture(t);s.settings.ai.assign.chatFallbacks=[];
  Schedule.saveSettings(s,role.id,{enabled:true,autoGenerate:false,weatherEnabled:false,surpriseProbability:0});
  Schedule.saveProfile(s,role.id,{identity:'夜班观测员'});
  S.message(s,role,'user','我喜欢樱桃。');S.message(s,role,'assistant','记住了。');
  t.mock.method(P,'request',async()=>answer('格式错误'));
  for(const operation of [()=>Memory.extractForRole({...ctx,manual:true}),()=>Schedule.generateProfile(s,ctx),()=>Schedule.generateForRole(s,{...ctx,scope:'audit59'}),()=>Moments.publishManualMoment(ctx)]){
    await assert.rejects(operation,{code:'PROVIDER_RESPONSE'});
  }
  assert.deepEqual(rows.map(row=>[row.purpose,row.modelId,row.success]),['memory','profile','schedule','moment'].map(p=>[p,'chat',false]));
});
test('17 embedding index determines which card gets a vector, unindexed arrays remain compatible',async t=>{
  const {s,role,ctx}=fixture(t);s.settings.ai.assign.rerank='';
  S.message(s,role,'user','我很爱吃樱桃，也害怕雷声。');S.message(s,role,'assistant','记住了。');
  const contents=['用户很爱吃樱桃','用户害怕雷声'];
  const request=t.mock.method(P,'request',async(_c,path,{body})=>path==='/embeddings'?{data:body.input.map((text,index)=>({index,embedding:text.includes('雷声')?[0,1]:[1,0]})).reverse()}:
    answer(JSON.stringify({memories:contents.map(content=>({content,memoryType:'PREFERENCE',importance:0.8})),profileUpdates:[]})));
  const added=await Memory.extractForRole({...ctx,manual:true});
  assert.equal(added.length,2);
  assert.deepEqual(s.engine.usage.map(row=>[row.purpose,row.success]),[['memory',true],['embedding',true]]);
  const vectors=Store.getVectors(null,s,added.map(card=>card.id));
  assert.deepEqual(added.map(card=>vectors[card.id]),[[1,0],[0,1]]);
  assert.equal((await Memory.recallForPrompt(s,role.id,'X',ctx)).cards[0].content,contents[0]);
  request.mock.mockImplementation(async()=>({data:[{embedding:[1]},{embedding:[2]}]}));
  assert.deepEqual(await Models.embed(s,contents),[[1],[2]]);
});
test('17/18 reject empty, incomplete, duplicate, mixed or invalid vectors before reporting success',async t=>{
  const {s,rows,onUsage}=fixture(t);let data;
  t.mock.method(P,'request',async()=>({data}));
  const vector=(index,embedding=[1])=>({index,embedding});
  for(data of [[],[vector(0)],[vector(0),vector(0)],[vector(0),vector(2)],[vector(0),{embedding:[2]}],[vector(0),vector(1,[])],[vector(0),vector(1,[1,2])],[vector(0),vector(1,[Infinity])]]){
    await assert.rejects(Models.embed(s,['a','b'],{onUsage}),{code:'PROVIDER_RESPONSE'});
    assert.equal(rows.at(-1).success,false);
  }
});
test('18 no false success for empty or invalid rankings in recall or connection tests',async t=>{
  const {s,rows,onUsage}=fixture(t);let results;
  t.mock.method(P,'request',async()=>({results}));
  for(results of [[],[{index:1,score:1},{index:1,score:0.3}],[{index:1,relevance_score:'NA'}],[{index:2,score:0.3}],[{index:1}]]){
    await assert.rejects(Models.rerank(s,'x',['a','b'],{onUsage}),{code:'PROVIDER_RESPONSE'});
    await assert.rejects(testConnection(s,'rerank',{onUsage}),{code:'PROVIDER_RESPONSE'});
    assert.deepEqual(rows.slice(-2).map(row=>[row.purpose,row.success]),[['rerank',false],['test',false]]);
  }
  results=[{index:1,relevance_score:0.3}];
  assert.deepEqual(await Models.rerank(s,'x',['a','b']),[{index:1,score:0.3}]);
});
test('25 skipped ranking is visible but never counts as a call or failure, unlike an actual timeout',async t=>{
  const {s,onUsage}=fixture(t),c=Models.resolve(s,'rerank');
  for(const code of ['RECALL_SKIPPED','PROVIDER_TIMEOUT'])await Models.report(onUsage,c,'rerank',[],null,{success:false,durationMs:code==='RECALL_SKIPPED'?0:500,error:{code}});
  const {logs,summary}=Usage.report(s);
  assert.deepEqual([summary.count,summary.failures,logs.failedTotal,logs.items.filter(x=>x.skipped).length],[1,1,1,1]);
});
test('26 explicit 彻底 forget requires a unique unlocked target and a live, unrevoked request',t=>{
  const {s,ctx,role}=fixture(t);
  const run=(text,{locked=false,second=false}={})=>{
    const st=structuredClone(s);
    Store.upsertCard(null,st,role.id,{id:'key',content:'用户把住宅钥匙藏在阳台竹篮里',locked});
    if(second)Store.upsertCard(null,st,role.id,{id:'other',content:'住宅钥匙的备用放在抽屉里'});
    const msg=text.split('\n').map(value=>S.message(st,st.roles[0],'user',value,'text',{status:'pending'})).at(-1);
    return Memory.forgetFromChat(st,{...ctx,kind:'chat',targetId:msg.id,mutate:fn=>fn(st)});
  };
  for(const text of ['请彻底忘掉住宅钥匙。','请你把住宅钥匙彻底忘掉。','彻底忘记住宅钥匙','请忘掉住宅钥匙'])assert.equal(run(text)?.forgotten,true,text);
  for(const text of ['请不要彻底忘掉住宅钥匙','请彻底忘掉住宅钥匙。\n算了','请彻底忘掉这个','他说“请彻底忘掉住宅钥匙”','请彻底忘掉住宅钥匙吗？'])assert.ok(!run(text)?.forgotten,text);
  assert.ok(!run('请彻底忘掉住宅钥匙。',{second:true})?.forgotten);
  assert.equal(run('请彻底忘掉住宅钥匙。',{locked:true})?.locked,true);
});
test('30 missing, placeholder or premature photo text stays silent, genuine role text survives',()=>{
  for(const value of [undefined,'','（图片）','已经发给你了。'])assert.equal(Delivery.photoWaitingText(value),'');
  assert.equal(Delivery.photoWaitingText('我去窗边。'),'我去窗边。');
});

test('12 to 14 runtime writes the same reason to a failed message and usage, without replaying a paid action',async t=>{
  const {s,role,ctx}=fixture(t),http=require('node:http'),delay=require('node:timers/promises').setTimeout;
  for(const mod of Registry.modules)if(mod.settings.some(f=>f.key==='enabled'))Registry.apply(s,mod.id,{enabled:false});
  Registry.apply(s,'actions',{allowPayments:true});s.wallet.roleBalances[role.id]=10000;
  const old=process.env.ALLOW_PRIVATE_PROVIDERS,requests=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const part of req)raw+=part;
    const body=JSON.parse(raw);requests.push(body.model);
    if(requests.length===1){
      res.writeHead(403);return res.end(JSON.stringify({error:{details:[{reason:'BILLING_DISABLED'}]}}));
    }
    if(requests.length===2)return res.end(JSON.stringify({choices:[{message:{content:null,tool_calls:[
      {id:'packet',type:'function',function:{name:'send_redpacket',arguments:JSON.stringify({amountYuan:1.23,note:'测试'})}}
    ]}}]}));
    res.writeHead(502);res.end(JSON.stringify({error:{code:'empty_response'}}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  s.settings.ai.sources.find(x=>x.id==='isolated').baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
  const runtime=require('../lib/engine/runtime.cjs').create(ctx);runtime.deferTick(60000);
  t.after(async()=>{
    await runtime.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;
  });
  for(const [text,expected] of [['地址检查',/地址.*拦截/],['错误检查',/未启用计费.*403/],['发一元二角三分红包。',/返回空内容.*手动重试.*502/]]){
    if(text==='地址检查')delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS='1';
    const msg=S.message(s,role,'user',text,'text',{status:'pending'});
    runtime.enqueue(role.id,msg.id);
    const end=Date.now()+6000;
    while((runtime.isBusy(role.id)||runtime.active)&&Date.now()<end)await delay(10);
    const row=Usage.report(s).logs.items.find(r=>!r.success);
    assert.match(row?.error||'',expected,JSON.stringify([msg.status,msg.error,requests,s.engine.usage]));
    if(text!=='发一元二角三分红包。')assert.equal(s.messages.find(m=>m.id===msg.id).error,row.error);
    if(text==='地址检查')assert.equal(requests.length,0);
  }
  assert.deepEqual(requests,['chat','chat','chat']);
  assert.equal(s.wallet.transactions.length,1);assert.equal(s.wallet.roleBalances[role.id],9877);
});

test('13 and 25 usage viewer distinguishes skips from failures and keeps custom excerpts out of shared checkups',async t=>{
  const {s,onUsage}=fixture(t),vm=require('node:vm'),fs=require('node:fs');
  for(const [purpose,error] of [['rerank',{code:'RECALL_SKIPPED'}],['rerank',{code:'PROVIDER_TIMEOUT'}],
    ['moment',upstream(403,{message:'业务路由未开放'})],['profile',{code:'PROVIDER_SSRF'}]]){
    await Models.report(onUsage,{id:'test',model:'test'},purpose,[],null,{success:false,error,durationMs:0});
  }
  const data=Usage.report(s),copies=[];
  const window={Pipi:{api:async url=>url==='/api/status'?{version:'0.16.1'}:data,icons:{},esc:String,getState:()=>({}),
    checkupEnvironment:()=>({platform:'Web',online:true,state:'online'}),copyText:value=>copies.push(value)}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/usage-ui.js'),'utf8'),{window,document:{querySelector:()=>null}});
  const view=window.PipiUsage;
  await view.restoreView({tab:'logs'});
  const html=view.render();
  assert.match(html,/重排序已跳过/);assert.match(html,/朋友圈失败/);assert.match(html,/生活档案生成失败/);assert.match(html,/业务路由未开放/);
  await view.restoreView({tab:'logs',status:'error'});
  assert.doesNotMatch(view.render(),/已跳过/);assert.match(view.render(),/重排序失败/);
  await view.copyCheckup(true);
  assert.match(copies[0],/共 3 条记录，失败 3 条/);assert.match(copies[0],/地址.*拦截/);
  assert.doesNotMatch(copies[0],/业务路由未开放|已跳过/);
});
