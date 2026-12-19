'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{setTimeout:wait}=require('node:timers/promises');
const {fixture}=require('./reply-model-fixture.cjs'),{chat}=require('./reply-chat-fixture.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const notice='回复太长，后面的内容没有发出';
const choice=(content,finish_reason='length',extra={})=>({finish_reason,message:{role:'assistant',content,...extra}});
const actions={tool_calls:[{id:'p',type:'function',function:{name:'pat_user',arguments:'{}'}},{id:'voice',type:'function',function:{name:'send_voice',arguments:'{"text":"你好"}'}}],function_call:{name:'pat_user',arguments:'{}'}};
test('长度截断同时携带未闭合动作参数时整轮作废，不交付、不切备',async t=>{
  const broken=structuredClone(actions);
  broken.tool_calls[1].function.arguments='{"text":"半';
  const f=fixture(t,()=>choice('第一句说完了。后面半截','length',broken));
  f.s.settings.ai.models.push({...f.s.settings.ai.models[0],id:'backup',model:'backup'});f.s.settings.ai.assign.chatFallbacks=['backup'];
  await assert.rejects(f.call({completeChatReply:true}),{incompleteStream:true,manualRetry:true});
  assert.deepEqual(f.requests.map(r=>r.model),['fake']);
  assert.deepEqual(f.usage.map(row=>row.success),[false]);
});
test('长度截断直接修剪收尾，不再偷偷重发第二次请求，只记一次用量',async t=>{
  const f=fixture(t,()=>choice('第一句说完了。后面半截没写完','length',actions));let checked=0,retries=0;
  const r=await f.call({completeChatReply:true,messages:[{role:'system',content:'人设'},{role:'user',content:'你好'}],beforeRequest:()=>checked++,onRetry:()=>retries++});
  assert.equal(r.truncated,true);assert.equal(r.message.content,'第一句说完了。');assert.equal(r.message.tool_calls,undefined);assert.equal(r.message.function_call,undefined);
  assert.equal(checked,1);assert.equal(retries,0);assert.equal(f.requests.length,1);assert.equal(f.usage.length,1);
});
test('有备用模型时截断也不触发二次请求或切换备用',async t=>{
  const f=fixture(t,()=>choice('完整的一句。截断的半句'));
  f.s.settings.ai.models.push({...f.s.settings.ai.models[0],id:'backup'});f.s.settings.ai.assign.chatFallbacks=['backup'];
  const r=await f.call({completeChatReply:true});
  assert.equal(r.truncated,true);assert.equal(r.modelId,f.s.settings.ai.models[0].id);assert.equal(r.message.content,'完整的一句。');assert.equal(f.requests.length,1);assert.equal(f.usage.length,1);
});
test('非聊天、带验证的后台任务和只有思考/空白的截断沿用原路径',async t=>{
  let mode='text';const f=fixture(t,()=>mode==='thinking'?choice('','length',{reasoning_content:'thinking'}):mode==='ws-thinking'?choice('  \n ','length',{reasoning_content:'thinking'}):choice('半句'));
  await f.call();await f.call({completeChatReply:true,validateResponse:m=>m.content});
  mode='thinking';await assert.rejects(f.call({completeChatReply:true}),/思考耗尽/);
  mode='ws-thinking';await assert.rejects(f.call({completeChatReply:true}),/思考耗尽/);
  assert.equal(f.requests.length,4);
});
test('数组思考块与其他思考标签耗尽长度时单次直接报错不重试，异常格式不被截断掩盖，截断用量按修剪前估算',async t=>{
  for(const payload of [
    [{type:'text',text:'<think>未闭合思考'}],
    [{type:'text',text:'未闭合思考',thought:true}],
    '<reflection>未闭合反思',
    '[think]未闭合方括号思考'
  ]){
    const f=fixture(t,()=>choice(payload,'length'));let retries=0;
    await assert.rejects(f.call({completeChatReply:true,onRetry:()=>retries++}),e=>e.code==='PROVIDER_THINKING_LIMIT'&&/思考耗尽/.test(e.message));
    assert.equal(f.requests.length,1);assert.equal(retries,0);
  }
  const badTools=fixture(t,()=>choice('完整。','length',{tool_calls:'bad'}));
  await assert.rejects(badTools.call({completeChatReply:true}),{code:'PROVIDER_RESPONSE'});
  const badContent=fixture(t,()=>choice(123,'length',{tool_calls:[{id:'a',type:'function',function:{name:'pat_user',arguments:'{}'}}]}));
  await assert.rejects(badContent.call({completeChatReply:true}),{code:'PROVIDER_RESPONSE'});
  const est=fixture(t,()=>choice('没有句号所以会被清空的一段较长半截回复','length'));
  const r=await est.call({completeChatReply:true});
  assert.equal(r.truncated,true);assert.equal(r.message.content,'');assert.ok(r.usage.outputTokens>0,'pre-trim output tokens must be recorded');
});
function live(t,f){
  for(const mod of R.list())if(mod.settings.some(k=>k.key==='enabled'))R.apply(f.s,mod.id,{enabled:false});R.apply(f.s,'waiting',{enabled:false,idleSeconds:0,maxWaitSeconds:1});R.apply(f.s,'segments',{enabled:true,minSeconds:0,maxSeconds:0});
  const runtime=Runtime.create({...f.opts,publish:()=>{}});t.after(()=>runtime.close());
  async function send(text){const row=f.add('user',text);row.status='pending';runtime.enqueue(f.role.id,row.id);const end=Date.now()+10000;while(runtime.isBusy(f.role.id)&&Date.now()<end)await wait(5);return row;}
  return send;
}
for(const [cutText,bubbles] of [['开头这一段完整。\n\n第二段也说完了！后面的半句',['开头这一段完整。','第二段也说完了！']],['我想说的是',[]],['版本为 1.2.3',[]],['前面说完。\n```js\n代码里的句号。',['前面说完。']],['完整段落\n\n半句话',['完整段落']]])test('单次截断后的真实交付：'+cutText,async t=>{
  const f=chat(t,(_,n)=>n===1?choice(cutText,'length',actions):choice('收到。','stop'));
  const send=live(t,f);
  assert.equal((await send('说说吧')).status,'sent');assert.equal(f.requests.length,1);assert.deepEqual(f.s.messages.slice(1).map(m=>[m.sender,m.content]),[...bubbles.map(x=>['assistant',x]),['system',notice]]);assert.equal(f.s.messages.at(-1).meta.kind,'truncated');assert.equal(f.s.wallet.transactions.length,0);
  const clean=S.initial();S.apply(clean,'role.save',{name:'甲'});S.message(clean,clean.roles[0],'system',notice,'text',{meta:{kind:'truncated'}});const restored=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(clean)},clean);assert.equal(restored.messages.at(-1).meta.kind,'truncated');
  await send('下一轮');assert.equal(f.requests.length,2);assert.ok(!JSON.stringify(f.requests[1].messages).includes(notice));assert.ok(!f.requests[1].messages.some(x=>x.tool_calls||x.role==='tool'));
});

test('没有思考证据、未截断或已有可交付句子和有效动作时不误报思考耗尽',async t=>{
  let response;
  const f=fixture(t,()=>response);
  const call=()=>f.call({completeChatReply:true,stopOnDraft:true});
  for(response of [choice(''),choice('','length',{reasoning_details:[]}),choice('','stop',{reasoning_content:'草稿'})])
    await assert.rejects(call(),error=>error.code!=='PROVIDER_THINKING_LIMIT'&&!error.message.includes('思考耗尽'));
  response=choice('只有半句','length',{reasoning:'草稿'});
  await assert.rejects(call(),{code:'PROVIDER_THINKING_LIMIT'});
  response=choice('交付的第一句。后续半句','length',{reasoning_content:'草稿'});
  assert.equal((await call()).message.content,'交付的第一句。');
  response=choice(null,'length',{reasoning:'草稿',tool_calls:[actions.tool_calls[0]]});
  assert.equal((await call()).truncated,true);
  assert.equal(f.usage.filter(row=>row.errorCode==='PROVIDER_THINKING_LIMIT').length,1);
});
