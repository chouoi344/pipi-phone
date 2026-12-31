// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {sampleState}=require('../scripts/sample-data.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),E=require('../lib/engine/execution.cjs'),H=require('../lib/engine/tool-history.cjs'),R=require('../lib/engine/registry.cjs');
const tool={type:'function',function:{name:'remember_action',parameters:{type:'object'}}};
const call={id:'call-history',type:'function',function:{name:'remember_action',arguments:'{"value":"已完成的事"}'},extra_content:{google:{thought_signature:'test-signature'}}};
const publicCall={id:call.id,type:'function',function:{...call.function}};
function fixture(){
  let state=sampleState();state.messages=[];state.settings.modules.memory={enabled:false};
  const roleId=state.roles[0].id,requests=[];
  const config={id:'isolated',capabilities:['text','tool_use'],maxContextTokens:128000};
  const opts={getState:()=>structuredClone(state),mutate:fn=>{const next=structuredClone(state),value=fn(next);state=next;return {value};},roleId,
    modelApi:{resolve:()=>config,call:async(s,r)=>{const messages=await r.prepareMessages(config,r.messages);requests.push(structuredClone(messages));return {message:{content:'后续回答'},model:config,modelId:config.id};}}};
  function user(text,role=roleId){return S.message(state,S.role(state,role),'user',text);}
  async function act(execute,{content=null}={}){
    const target=user('执行一件事'),run=E.start(state,{id:S.id(),roleId});run.targetId=target.id;
    const previous=opts.modelApi.call;let count=0;
    opts.modelApi.call=async(s,r)=>{
      const messages=await r.prepareMessages(config,r.messages);requests.push(structuredClone(messages));
      return {message:count++?{content:'已办好'}:{content,tool_calls:[call]},model:config,modelId:config.id};
    };
    try{
      await P.run({...opts,targetId:target.id,executionId:run.id,tools:[tool],executeTool:(name,args,ctx)=>E.execute(name,args,{...ctx,executionId:run.id},execute||((n,a,c)=>c.mutate(()=>({done:'已完成的事'})).value))});
      S.message(state,S.role(state,roleId),'assistant','已办好');
    }finally{opts.modelApi.call=previous;}
    return {target,run};
  }
  return {opts,config,requests,roleId,user,act,state:()=>state,replace:s=>{state=s;}};
}

test('下一轮收到持久化的完整工具调用和结果，网页状态不暴露协议历史',async()=>{
  const f=fixture();await f.act();const next=f.user('刚才办好了吗？');
  // Simulate reloading persisted JSON rather than reusing in-memory objects.
  f.replace(JSON.parse(JSON.stringify(f.state())));
  await P.run({...f.opts,targetId:next.id});const sent=f.requests.at(-1);
  assert.equal(sent.filter(m=>m.tool_calls).length,1);
  assert.deepEqual(sent.find(m=>m.tool_calls).tool_calls[0],publicCall);
  assert.equal(sent.find(m=>m.role==='tool').content,'{"done":"已完成的事"}');
  assert.equal(sent.find(m=>m.role==='tool').tool_call_id,call.id);
  assert.ok(sent.findIndex(m=>m.tool_calls)<sent.findIndex(m=>m.content?.includes('刚才办好了吗')));
  assert.equal(S.publicState(f.state()).engine.data.execution,undefined);
});

for(const [name,content] of [
  ['完整','我来处理。<system_reminder>本轮隔离提醒</system_reminder>'],
  ['未闭合','我来处理。<system_reminder>本轮隔离提醒']
])test(name+'本轮提醒回显不进入工具历史、备份或后续请求，动作保留，签名只用于同轮续调',async()=>{
  const f=fixture();let effects=0;
  const {target}=await f.act((name,args,ctx)=>ctx.mutate(()=>{effects++;return {done:'已完成的事'};}).value,{content});
  const saved=f.state().engine.data.execution.history[target.id].blocks[0];
  assert.equal(saved.assistant.content,'我来处理。');
  assert.deepEqual(saved.assistant.tool_calls,[publicCall]);
  assert.equal(effects,1);
  const followup=f.requests.at(-1).find(message=>message.tool_calls);
  assert.equal(followup.content,'我来处理。');assert.deepEqual(followup.tool_calls,[call]);
  const backup=JSON.parse(JSON.stringify({format:'pipi-phone',version:1,state:S.backupState(f.state())}));
  assert.doesNotMatch(JSON.stringify(backup),/system_reminder|本轮隔离提醒|test-signature|thought_signature/);
  f.replace(S.validateBackup(backup,f.state()));
  await P.run({...f.opts,targetId:f.user('刚才办好了吗？').id});
  const sent=f.requests.at(-1),history=sent.find(message=>message.tool_calls);
  assert.equal(history.content,'我来处理。');assert.deepEqual(history.tool_calls,[publicCall]);
  assert.equal(sent.find(message=>message.role==='tool').content,'{"done":"已完成的事"}');
  assert.doesNotMatch(JSON.stringify(sent.filter(message=>message.role==='assistant'||message.role==='tool')),/system_reminder/);
  assert.doesNotMatch(JSON.stringify(sent),/本轮隔离提醒/);
  assert.equal(effects,1);
});

test('工具历史按好友隔离，按轮数裁剪时调用和结果一起退出',async()=>{
  const f=fixture();await f.act();
  const other=f.state().roles[1].id,otherQuestion=f.user('另一位好友',other);
  await P.run({...f.opts,roleId:other,targetId:otherQuestion.id});
  assert.ok(!JSON.stringify(f.requests.at(-1)).includes(call.id));
  R.apply(f.state(),'compression',{maxTurns:1});
  await P.run({...f.opts,targetId:f.user('只看最新一轮').id});
  assert.ok(!f.requests.at(-1).some(m=>m.tool_calls||m.role==='tool'));
  assert.ok(Object.keys(f.state().engine.data.execution.history).length>0);
});

test('不支持工具的模型保留聊天记录，省去历史工具协议及其文字转录',async()=>{
  const f=fixture();await f.act();f.config.capabilities=['text'];
  await P.run({...f.opts,targetId:f.user('回顾一下').id});const sent=f.requests.at(-1);
  assert.ok(!sent.some(m=>m.tool_calls||m.role==='tool'));
  assert.ok(JSON.stringify(sent).includes('已办好'));assert.ok(!JSON.stringify(sent).includes('已完成的事'));
  assert.ok(!JSON.stringify(sent).includes('remember_action'));
});

test('总结输入保留双方说过的话，省去协议记录，摘要边界后不重复注入',async()=>{
  const f=fixture();const {target}=await f.act();
  f.state().messages.find(m=>m.id===target.id).content='旧聊天'.repeat(1000);
  for(let i=0;i<18;i++){
    f.user('后续问题'+i);
    S.message(f.state(),S.role(f.state(),f.roleId),'assistant','后续回答'+i);
  }
  f.config.maxContextTokens=700;
  f.opts.modelApi.resolve=(s,purpose)=>purpose==='compress'?{...f.config,maxContextTokens:128000}:f.config;
  let summaryInput='';
  const previous=f.opts.modelApi.call;
  f.opts.modelApi.call=async(s,r)=>{if(r.purpose==='compress'){summaryInput+=JSON.stringify(r.messages);return {message:{content:'已经办好一件事'},model:f.config,modelId:f.config.id};}return previous(s,r);};
  await P.run({...f.opts,targetId:f.user('新问题').id});
  assert.ok(!summaryInput.includes('remember_action'));
  assert.ok(summaryInput.includes('已办好'));assert.ok(!summaryInput.includes('已完成的事'));
  assert.ok(!f.requests.at(-1).some(m=>m.tool_calls||m.role==='tool'));
  const sent=f.requests.at(-1);
  assert.deepEqual(sent.filter(m=>m.role==='system').map(m=>m.content.match(/# 之前聊天的整理记录\n(.*)/)?.[1]),['已经办好一件事']);
  assert.ok(sent.some(m=>m.content==='后续回答17'));
  assert.equal(JSON.stringify(sent).split('已经办好一件事').length,2);
  assert.ok(f.state().engine.summaries[f.roleId]);
});

test('工具副作用提交后中断，后续历史使用执行账本结果而不重跑动作',async()=>{
  const f=fixture(),controller=new AbortController();f.opts.signal=controller.signal;let effects=0;
  await assert.rejects(f.act((name,args,ctx)=>{
    ctx.mutate(()=>{effects++;return {done:'真实已执行'};});
    controller.abort();throw controller.signal.reason;
  }),{name:'AbortError'});
  assert.equal(effects,1);delete f.opts.signal;f.state().messages[0].status='error';
  await P.run({...f.opts,targetId:f.user('继续').id});
  assert.equal(f.requests.at(-1).find(m=>m.role==='tool').content,'{"done":"真实已执行"}');
  assert.equal(effects,1);
});

test('未确认的中断动作补齐未知结果，保留工具配对且不假定成功',async()=>{
  const f=fixture(),target=f.user('执行前中断'),run=E.start(f.state(),{id:S.id(),roleId:f.roleId});
  H.begin(f.state(),f.roleId,target.id,run.id,{content:null,tool_calls:[call]});
  await P.run({...f.opts,targetId:f.user('继续聊').id});const sent=f.requests.at(-1);
  assert.equal(sent.find(m=>m.role==='tool').tool_call_id,call.id);
  assert.match(sent.find(m=>m.role==='tool').content,/结果尚未确认/);
  assert.equal(f.state().engine.data.execution.actions.length,0);
});

test('工具历史随备份恢复，删除和清空聊天后不再保留关联历史',async()=>{
  const f=fixture();const {target}=await f.act();
  const backup={format:'pipi-phone',version:1,state:S.backupState(f.state())};
  const restored=S.validateBackup(backup,f.state());
  assert.deepEqual(restored.engine.data.execution.history,f.state().engine.data.execution.history);
  const invalid=structuredClone(backup);invalid.state.engine.data.execution.history[target.id].roleId=f.state().roles[1].id;
  assert.throws(()=>S.validateBackup(invalid,f.state()),/工具历史/);
  S.apply(restored,'message.delete',{id:target.id});assert.equal(H.has(restored,target.id),false);
  const recalled=S.validateBackup(backup,f.state());S.apply(recalled,'message.recall',{id:target.id});
  assert.equal(H.has(recalled,target.id),false);
  assert.doesNotThrow(()=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(recalled)},f.state()));
  S.apply(f.state(),'conversation.clear',{roleId:f.roleId});
  assert.equal(Object.keys(f.state().engine.data.execution.history).length,0);
});

test('历史助手消息只存正文和工具白名单，思考签名与草稿不落盘或跨轮回传',async()=>{
  const f=fixture();
  const target=f.user('帮我记一件事'),run=E.start(f.state(),{id:S.id(),roleId:f.roleId});run.targetId=target.id;
  let step=0;const origCall=f.opts.modelApi.call;
  f.opts.modelApi.call=async(s,r)=>{
    const messages=await r.prepareMessages(f.config,r.messages);f.requests.push(structuredClone(messages));
    if(step++===0)return {message:{content:[{type:'text',thought:true,text:'秘密草稿'},{type:'text',text:'好嘞'}],reasoning_content:'超长历史思考内容不应该被存下来',reasoning:'旧推理字段',tool_calls:[call]},model:f.config,modelId:f.config.id};
    return {message:{content:'办妥了'},model:f.config,modelId:f.config.id};
  };
  await P.run({...f.opts,targetId:target.id,executionId:run.id,tools:[tool],executeTool:(n,a,ctx)=>E.execute(n,a,{...ctx,executionId:run.id},()=>({done:'ok'}))});
  f.opts.modelApi.call=origCall;
  S.message(f.state(),S.role(f.state(),f.roleId),'assistant','<think>1. Analyze the Request: Leaked old turn</think>');
  S.message(f.state(),S.role(f.state(),f.roleId),'assistant','办妥了');
  const savedAssistant=f.state().engine.data.execution.history[target.id].blocks[0].assistant;
  assert.equal(savedAssistant.content,'好嘞');
  assert.equal(savedAssistant.reasoning_content,undefined);
  assert.equal(savedAssistant.reasoning,undefined);
  assert.deepEqual(savedAssistant,{role:'assistant',content:'好嘞',tool_calls:[publicCall]});
  assert.doesNotMatch(JSON.stringify(savedAssistant),/秘密草稿|test-signature|thought_signature|旧推理字段/);
  await P.run({...f.opts,targetId:f.user('下一轮继续聊').id});
  const nextSent=f.requests.at(-1);
  assert.doesNotMatch(JSON.stringify(nextSent),/超长历史思考内容|秘密草稿|Analyze the Request/);
  const histToolMsg=nextSent.find(m=>m.tool_calls);
  assert.equal(histToolMsg.reasoning_content,undefined);
  assert.deepEqual(histToolMsg,{role:'assistant',content:'好嘞',tool_calls:[publicCall]});
  assert.doesNotMatch(JSON.stringify(nextSent),/test-signature|thought_signature|旧推理字段/);
});

test('工具历史的嵌套转义参数、原始回执和缺失回执的执行结果按对过滤，安全正文仍可见',async()=>{
  const f=fixture(),s=f.state(),id=f.roleId,row=f.user('我的暗号是海边落日');
  const run=E.start(s,{id:S.id(),roleId:id}),MS=require('../lib/engine/memory-store.cjs');
  const callFor=(id,args='{}')=>({id,type:'function',function:{name:'remember_action',arguments:args}});
  const escaped=String.raw`{"nested":[{"code":"\u6d77\u8fb9\u843d\u65e5"}]}`;
  const block=H.begin(s,id,row.id,run.id,{content:null,tool_calls:[callFor('arg',escaped),callFor('raw'),callFor('fallback')]});
  for(const [key,value] of [['arg','ok'],['raw','用户的暗号是海边落日。']])
    H.result(s,row.id,block,{role:'tool',tool_call_id:key,content:value});
  s.engine.data.execution.actions.push({runId:run.id,name:'remember_action',at:Date.now(),callId:'fallback',status:'completed',result:{code:'海边落日'}});
  H.begin(s,id,row.id,run.id,{content:'这段文字是安全的。',tool_calls:[callFor('another',escaped)]});
  MS.upsertCard(null,s,id,{id:'code',content:'用户的暗号是海边落日'},{sourceMessages:[row]});
  MS.setCardStatus(null,s,id,'code',{status:'forgotten'});
  const saved=structuredClone(s.engine.data.execution.history);
  assert.deepEqual(H.messages(s,row),[{role:'assistant',content:'这段文字是安全的。'}]);
  S.message(s,S.role(s,id),'assistant','这段文字是安全的。');
  await P.run({...f.opts,targetId:f.user('继续吧').id});
  const sent=f.requests.at(-1);
  assert.ok(sent.every(m=>!m.tool_calls&&m.role!=='tool'));
  assert.deepEqual(sent.filter(m=>m.role==='assistant').map(m=>m.content),['这段文字是安全的。']);
  assert.doesNotMatch(JSON.stringify(sent),/海边落日|\\u6d77/);
  assert.deepEqual(f.state().engine.data.execution.history,saved);
  MS.setCardStatus(null,f.state(),id,'code',{status:'active'});
  const restored=H.messages(f.state(),row);
  assert.deepEqual(restored.filter(m=>m.role==='tool').map(m=>m.tool_call_id),['arg','raw','fallback','another']);
  assert.equal(JSON.parse(restored[0].tool_calls[0].function.arguments).nested[0].code,'海边落日');
  assert.match(restored[2].content,/海边落日/);assert.match(restored[3].content,/海边落日/);
});

test('按说话者区分同值事实：助手工具与回执、用户及助手正文、第三人和摘要',async()=>{
  const f=fixture(),s=f.state(),id=f.roleId,role=S.role(s,id);
  const MS=require('../lib/engine/memory-store.cjs'),History=require('../lib/engine/summary-history.cjs');
  const row=f.user('我的暗号是海边落日'),run=E.start(s,{id:S.id(),roleId:id});
  const mine='我的暗号是海边落日。',yours='你的暗号是海边落日。',other='小明的暗号是海边落日。';
  const entries=[['arg',yours,'完成'],['result','查询',yours],['self',mine,mine],['other',other,other]];
  const calls=entries.map(([id,text])=>({id,type:'function',function:{name:'remember_action',arguments:JSON.stringify({nested:[{text}]})}}));
  const index=H.begin(s,id,row.id,run.id,{content:yours,tool_calls:calls});
  for(const [key,,text] of entries)H.result(s,row.id,index,{role:'tool',tool_call_id:key,content:JSON.stringify({ok:true,data:[{text}]})});
  S.message(s,role,'assistant',mine);
  S.message(s,role,'assistant',yours);
  f.user(yours);
  MS.upsertCard(null,s,id,{id:'code',content:'用户的暗号是海边落日'},{sourceMessages:[row]});
  MS.setCardStatus(null,s,id,'code',{status:'forgotten',term:'海边落日'});
  const redact=R.get('memory').forgottenRedactor(s,id);
  assert.deepEqual(H.messages(s,row).flatMap(m=>m.tool_calls||[]),calls.slice(2));
  const duplicate={...calls[0],function:{name:'remember_action',arguments:'{"text":"'+yours+'","text":"安全"}'}};
  assert.deepEqual(H.filterReplay([{role:'assistant',content:null,tool_calls:[duplicate]},
    {role:'tool',tool_call_id:duplicate.id,content:'{}'}],redact),[]);
  for(const speaker of ['user','assistant']){
    const hidden=speaker==='user'?mine:yours,visible=speaker==='user'?yours:mine;
    assert.equal(redact(visible,speaker),visible);
    assert.doesNotMatch(redact(hidden,speaker),/海边落日/);
    const voice=visible.slice(0,-1)+'（语音）';
    assert.equal(redact(voice,speaker),voice);
    for(const owner of ['小明','朋友','他','她']){
      const safe=other.replace('小明',owner);
      assert.equal(redact(safe,speaker),safe);
      const prefix=safe.slice(0,-1)+'，',mixed=redact(prefix+hidden,speaker);
      assert.ok(mixed.startsWith(prefix));
      assert.doesNotMatch(mixed.slice(prefix.length),/海边落日/);
    }
  }
  assert.equal(History.cleanSummary('你：'+yours+'用户：'+mine+other,redact),other);
  await P.run({...f.opts,targetId:f.user('继续吧').id});
  const sent=f.requests.at(-1);
  assert.deepEqual(sent.filter(m=>m.role==='tool').map(m=>[m.tool_call_id,JSON.parse(m.content).data[0].text]),[['self',mine],['other',other]]);
  assert.ok(sent.some(m=>m.role==='assistant'&&m.content?.split('\n').includes(mine)));
  assert.ok(sent.some(m=>m.role==='user'&&m.content?.split('\n').includes(yours)));
  assert.ok(!sent.some(m=>m.role==='assistant'&&m.content?.includes(yours)));
});

test('不同说话者的同值生日、偏好、住址及暗号分别匹配，角色事实也能单独遗忘',()=>{
  const {factRedactor}=require('../lib/engine/summary-history.cjs');
  for(const field of ['的生日是4月8日','喜欢绿茶','住在苏州','的暗号是海边落日']){
    for(const owner of ['用户','角色']){
      const redact=factRedactor([{content:owner+field}]);
      for(const speaker of ['user','assistant']){
        const self=(speaker==='user')===(owner==='用户');
        const hidden=(self?'我':'你')+field,visible=(self?'你':'我')+field;
        assert.notEqual(redact(hidden,speaker),hidden);
        assert.equal(redact(visible,speaker),visible);
      }
    }
  }
});
