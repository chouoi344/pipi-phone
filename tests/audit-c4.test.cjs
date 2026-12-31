// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),M=require('../lib/engine/models.cjs'),R=require('../lib/engine/registry.cjs');
const U=require('../lib/engine/usage.cjs'),B=require('../lib/engine/context-budget.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const {randomUUID}=require('node:crypto');
const messages=[{role:'user',content:'你好'}];
const answer=usage=>({choices:[{message:{content:'你好呀。'}}],usage});
function fixture(){
  const s=S.initial(),ai=s.settings.ai;
  S.apply(s,'role.save',{name:'甲'});
  S.apply(s,'role.save',{name:'乙'});
  ai.sources.push({id:'source',name:'测试',baseUrl:'https://isolated.invalid/v1',key:randomUUID(),kinds:['chat']});
  const card=(id,tools)=>({id,model:id,sourceId:'source',kind:'chat',enabled:true,maxContextTokens:32000,capabilities:tools?['text','tool_use']:['text'],extraBody:{}});
  const global=card('main',true),personal=card('personal',false);
  ai.models.push(global,personal);
  ai.assign.chat=global.id;
  const [friend,other]=s.roles;
  Object.assign(friend,{personaModel:true,rolePersonaId:'persona',modelId:personal.id});
  other.modelId=personal.id; // archived without an active binding
  return {s,ai,global,personal,friend,other};
}
function availability(s,role){
  const view=S.publicState(s);
  const r=view.roles.find(r=>r.id===role.id),a=view.paymentAvailability;
  return {...a,canReceive:r.personaModel&&r.rolePersonaId?a.byModel?.[r.modelId]??a.canReceive:a.canReceive};
}
test('F-30 收款能力与好友实际收到的工具一致，失效绑定退回主模型，支付关闭两边生效',async t=>{
  const {s,ai,global,personal,friend,other}=fixture();
  async function check(role,want){
    const before=structuredClone(s.settings.ai);
    assert.equal(availability(s,role).canReceive,want);
    assert.deepEqual(s.settings.ai,before);
    let sent=0;
    t.mock.method(require('../lib/providers.cjs'),'request',async(c,url,{body})=>{
      sent++;
      assert.equal(!!body.tools?.some(t=>t.function.name==='handle_payment'),want);
      return answer();
    });
    await M.call(s,{role,messages,tools:R.tools(s,role)});
    assert.equal(sent,1);
  }
  await check(friend,false);await check(other,true);
  [personal.capabilities,global.capabilities]=[global.capabilities,personal.capabilities];
  await check(friend,true);await check(other,false);
  R.apply(s,'actions',{allowPayments:false,refundHours:7});
  await check(friend,false);assert.equal(availability(s,friend).refundHours,7);
  R.apply(s,'actions',{allowPayments:true});
  personal.enabled=false;await check(friend,false);
  personal.enabled=true;ai.assign.chatFallbacks=[personal.id];await check(other,false);
  ai.assign.chat=personal.id;ai.assign.chatFallbacks=[global.id];await check(other,true);
  ai.assign.chat='';assert.equal(availability(s,friend).modelReady,false);
  assert.equal(S.publicState(s,{runtimeModels:false}).paymentAvailability,undefined);
});
test('F-30 第 6 站：单次工具拒绝不再进入 30 分钟静默暂停，能力保持与配置同步不串卡',async()=>{
  const {s,friend,personal,other}=fixture();
  personal.capabilities.push('tool_use');
  const resolved=await M.resolveChat(s,'chat',{role:friend});
  B.observed(resolved,{type:'tools'});
  assert.equal(availability(s,friend).canReceive,true);
  assert.equal(availability(s,other).canReceive,true);
  assert.ok((await M.resolveChat(s,'chat',{role:friend})).capabilities.includes('tool_use'));
});
const row=(model,at=Date.now(),extra={})=>({modelId:'card',model,at,purpose:'chat',inputTokens:4,outputTokens:7,success:true,estimated:false,...extra});
function totalsMatch(report){
  for(const key of Object.keys(U.empty()))assert.equal(report.models.reduce((sum,r)=>sum+r[key],0),report.summary[key],key);
}
const roundtrip=s=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);
test('F-37 同卡换上游和换回、不同卡同名、请求失败，按天和累计守恒，清理明细和恢复不串名',()=>{
  const s=sampleState(),now=Date.now(),future=now+91*86400000;
  for(const entry of [row('A',now),row('B',now,{success:false,sourceName:'乙'}),row('A',now,{sourceName:'改名',estimated:true}),row('B',now,{modelId:'other'})])U.record(s,entry,now);
  for(const range of ['all','1']){
    const r=U.report(s,{range,now});totalsMatch(r);
    assert.equal(r.models.length,3);assert.equal(r.models.find(x=>x.model==='A').count,2);
    assert.equal(r.models.find(x=>x.model==='B'&&x.modelId==='card').failures,1);
  }
  U.record(s,row('B',future),future);
  assert.equal(s.engine.usage.length,1);
  const r=U.report(roundtrip(s),{now:future});totalsMatch(r);
  assert.equal(r.models.find(x=>x.model==='A').count,2);
  assert.equal(r.models.find(x=>x.model==='B'&&x.modelId==='card').count,2);
});
test('F-37 旧卡只拆能核实的明细，缺失部分标旧统计，多次读档不重复计数',async()=>{
  const s=sampleState(),now=Date.now();
  s.engine.usage=[row('A',now),row('B',now,{success:false})];
  const summary={count:3,inputTokens:12,outputTokens:21,totalTokens:33,failures:1,estimatedCount:1};
  s.engine.usageTotals={summary,models:[{modelId:'card',model:'A',...summary}],source:'retained-records-baseline',since:now};
  const copy=roundtrip(s),r=U.report(copy,{now});totalsMatch(r);
  assert.equal(r.models.length,3);
  assert.equal(r.models.find(x=>x.legacy).estimatedCount,1);
  assert.equal(r.models.find(x=>x.model==='B').failures,1);
  assert.equal(r.models.find(x=>x.model==='A').count,1);
  const window={Pipi:{esc:String,icons:{},api:async()=>r}};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../public/usage-ui.js'),'utf8'),
    {window,document:{querySelector:()=>null}});
  await window.PipiUsage.restoreView({range:'all'});
  const ranking=window.PipiUsage.render();
  assert.match(ranking,/旧统计（明细不足/);
  assert.doesNotMatch(ranking,/3 个模型/);
  U.record(copy,row('A',now),now);
  assert.deepEqual(U.report(roundtrip(copy),{now}).models,U.report(copy,{now}).models);
  // An incomplete or inconsistent old export cannot justify negative residuals.
  s.engine.usageTotals.models[0].failures=summary.failures=0;
  const bad=U.report(s,{now});totalsMatch(bad);
  assert.equal(bad.models.length,1);assert.ok(bad.models[0].legacy);
});
test('F-59 预算别名不授予模型能力，非聊天、关闭、相互冲突遵守现有优先级',async()=>{
  for(const name of ['[自营]deepseek-v4-flash','deepseek-flash','glm-5.3-flash','glm-5-turbo','moonshotai/kimi-k3.1-pro','minimax-m4','claude-sonnet-5','grok-4','doubao-seed-1.8','doubao-seed-2.0']){
    assert.equal(M.isThinkingModel(name),true,name);
    assert.equal(M.isThinkingModel(name,{enable_thinking:false}),false,name);
  }
  for(const name of ['Qwen/Qwen3-VL-Embedding-8B','Qwen3-Reranker','qwen3.8-omni-flash','qwen3.5-coder','grok-4-fast-non-reasoning','deepseek-chat','glm-50','fake-kimi-k30'])assert.equal(M.isThinkingModel(name),false,name);
  const info=await Catalog.metadata('glm-5-turbo',{maxContextTokens:2000,discovery:null,fetchImpl:async()=>{throw new Error('offline');}});
  assert.equal(Object.hasOwn(info,'replyPolicy'),false);
  assert.equal(info.capacity.value,2000);
  assert.equal(Object.hasOwn(info.discovery,'replyPolicy'),false);
  for(const extra of [{enable_thinking:true,reasoning_effort:'none'},{thinking:{type:'enabled'},reasoning:{enabled:false}},{reasoning:{effort:'high'},thinking_budget:0}])assert.equal(M.isThinkingModel('glm-5',extra),false);
});
test('F-59 每次只发一次，实际请求和日志同步记录上限、剩余空间、温度和只有用量里的思考',async t=>{
  const {s,global}=fixture(),logs=[],bodies=[];
  const transport=async(c,url,{body})=>{
    bodies.push(body);
    return answer({prompt_tokens:6,completion_tokens:42,billing_usage:{openai_usage:{completion_tokens_details:{reasoning_tokens:37}}}});
  };
  t.mock.method(require('../lib/providers.cjs'),'request',transport);
  const send=async()=>{
    const before=structuredClone(global);
    await M.call(s,{messages,onUsage:r=>logs.push(r)});
    assert.deepEqual(global,before);
  };
  Object.assign(global,{model:'gpt-5-mini',maxTokens:256,temperature:.6,extraBody:{max_tokens:30}});
  await send();
  assert.equal(bodies[0].max_completion_tokens,256);assert.equal(bodies[0].temperature,undefined);
  assert.equal(logs[0].replyLimit,256);assert.equal(logs[0].reasoningTokens,37);assert.equal(logs[0].outputTokens,42);
  Object.assign(global,{model:'kimi-k3',maxContextTokens:500});
  await send();
  assert.ok(logs[1].replyLimit>0&&logs[1].replyLimit<500);assert.equal(logs[1].replyLimit,bodies[1].max_tokens);
  assert.equal(bodies[1].temperature,.6);
  Object.assign(global,{maxContextTokens:32000,extraBody:{reasoning:{enabled:true,effort:'none'},max_completion_tokens:676,max_tokens:450}});
  await send();
  assert.equal(logs[2].replyLimit,256);assert.equal(bodies[2].max_completion_tokens,256);assert.ok(!('max_tokens' in bodies[2]));
  Object.assign(global,{maxTokens:null,extraBody:{}});
  await send();
  assert.ok(logs[3].replyDefault);assert.ok(!('max_tokens' in bodies[3]));
  assert.equal(logs.length,4);assert.equal(bodies.length,4);
  const sample=sampleState();for(const r of logs)U.record(sample,r);
  const details=U.report(roundtrip(sample)).logs.items;
  assert.equal(details.find(r=>r.replyLimit===256&&r.reasoningTokens===37).reasoningTokens,37);
  assert.ok(details.some(r=>r.replyDefault));
});
test('F-59 用量字段只计一次，异常值不带进展示和备份',()=>{
  const {global}=fixture();
  for(const usage of [{completion_tokens:11,completion_tokens_details:{reasoning_tokens:9}},{output_tokens:11,output_tokens_details:{reasoning_tokens:9}}]){
    const r=M.usageRecord(global,'chat',messages,{usage});assert.equal(r.reasoningTokens,9);assert.equal(r.outputTokens,11);
  }
  assert.equal(M.usageRecord(global,'chat',messages,{usageMetadata:{thoughtsTokenCount:3}}).reasoningTokens,3);
  assert.deepEqual(U.details({replyLimit:-1,reasoningTokens:'untrusted',replyDefault:'false'}),{});
});

test('F-59 编辑页不再绑定上限说明，后台仍按显式参数和实际容量限制请求',()=>{
  const window={};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../public/model-settings.js'),'utf8'),{window});
  assert.equal(window.PipiModels.bindReplyBudget,undefined);
  for(const [extraBody,expected] of [
    [{},256],[{enable_thinking:true},256],[{chat_template_kwargs:{enable_thinking:true}},256],
    [{reasoning:{effort:'minimal'}},256],[{thinking:{type:'adaptive'}},256],
    [{google:{thinking_config:{thinking_budget:5}}},256],
    [{reasoning_effort:'medium',thinking:{type:'disabled'}},256],[{reasoning:{enabled:true,max_tokens:0}},256],
    [{thinking_budget:100,reasoning_effort:'none'},256],[{max_completion_tokens:128,max_tokens:30},256]
  ]){
    const config={maxContextTokens:32000,model:'plain',maxTokens:256,extraBody},body={...extraBody};
    B.applyReplyLimit(config,body,300,false);
    assert.equal(body.max_completion_tokens??body.max_tokens,expected);
  }
});
test('F-59 主模型故障切换到备用时，失败和成功明细各自按实际发送值记录',async t=>{
  const {s,global,personal,ai}=fixture(),logs=[],limits=[];
  Object.assign(global,{model:'deepseek-v4-pro',maxTokens:256});
  Object.assign(personal,{model:'deepseek-chat',maxTokens:370});
  ai.assign.chatFallbacks=[personal.id];
  const transport=async(c,url,{body})=>{
    limits.push(body.max_tokens);
    if(c.id===global.id)throw Object.assign(new Error('busy'),{upstreamStatus:503});
    return answer();
  };
  t.mock.method(require('../lib/providers.cjs'),'request',transport);
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{});
  await M.call(s,{messages,onUsage:r=>logs.push(r)});
  assert.deepEqual(limits,[256,256,370]);
  assert.deepEqual(logs.map(x=>[x.success,x.phase,x.replyLimit]),[[false,'initial',256],[false,'retry',256],[true,'fallback',370]]);
});

test('F-59 仅用量表明已经思考时，聊天沿用停在草稿的逻辑，不重试或切备用',async t=>{
  const {s,ai,personal}=fixture(),logs=[];
  ai.assign.chatFallbacks=[personal.id];
  let attempts=0;
  const transport=async()=>{
    attempts++;
    return {choices:[{message:{content:''},finish_reason:'length'}],
      usage:{prompt_tokens:5,completion_tokens:120,billing_usage:{openai_usage:{completion_tokens_details:{reasoning_tokens:114}}}}};
  };
  t.mock.method(require('../lib/providers.cjs'),'request',transport);
  await assert.rejects(M.call(s,{messages,stopOnDraft:true,completeChatReply:true,onUsage:r=>logs.push(r)}),/思考耗尽/);
  assert.equal(attempts,1);
  assert.equal(logs.length,1);
  assert.equal(logs[0].success,false);assert.equal(logs[0].reasoningTokens,114);assert.equal(logs[0].outputTokens,120);
});

test('F-30 金额下仅保留原退款时限，工具能力和模型状态不添加说明',()=>{
  const {s}=fixture(),view=S.publicState(s),window={Pipi:{getState:()=>view}};
  const source=require('node:fs').readFileSync(require.resolve('../public/features.js'),'utf8');
  require('node:vm').runInNewContext(source.replace('window.PipiFeatures = {','window.PipiFeatures = {paymentNotice,'),{window});
  for(const [modelReady,canReceive,refundHours] of [[true,true,24],[true,false,3],[false,false,5]]){
    view.paymentAvailability={modelReady,canReceive,refundHours};
    assert.equal(window.PipiFeatures.paymentNotice(),'虚拟余额 · '+refundHours+' 小时未领自动退回');
  }
});
