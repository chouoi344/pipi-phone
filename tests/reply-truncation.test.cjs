'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{setTimeout:wait}=require('node:timers/promises');
const {fixture}=require('./reply-model-fixture.cjs'),{chat}=require('./reply-chat-fixture.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const note='请在当前回复长度限制内，从头完整作答，优先说完最重要的内容。',notice='回复太长，后面的内容没有发出';
const choice=(content,finish_reason='length',extra={})=>({finish_reason,message:{role:'assistant',content,...extra}});
const actions={tool_calls:[{id:'p',type:'function',function:{name:'pat_user',arguments:'{}'}},{id:'cut',type:'function',function:{name:'send_voice',arguments:'{"text":"半'}}],function_call:{name:'pat_user',arguments:'{}'}};
test('从头补一次，除首条系统消息外其他参数不变，不提示网络重试，两次分别记用量',async t=>{
  const f=fixture(t,(_,n)=>n===1?choice('原先只写了一半'):choice('这是完整的新答案。','stop'));let checked=0,retries=0;
  const r=await f.call({completeChatReply:true,messages:[{role:'system',content:'人设'},{role:'user',content:'你好'}],beforeRequest:()=>checked++,onRetry:()=>retries++});assert.equal(r.message.content,'这是完整的新答案。');assert.equal(checked,2);assert.equal(retries,0);assert.equal(f.usage.length,2);
  const expected=structuredClone(f.requests[0]);expected.messages[0].content+='\n\n'+note;assert.deepEqual(f.requests[1],expected);
});
test('补的请求失败就停；有备用也不换',async t=>{const f=fixture(t,(_,n)=>{if(n===1)return choice('半句');throw Object.assign(new Error('busy'),{upstreamStatus:503});});f.s.settings.ai.models.push({...f.s.settings.ai.models[0],id:'backup'});f.s.settings.ai.assign.chatFallbacks=['backup'];await assert.rejects(f.call({completeChatReply:true}),/busy/);assert.equal(f.requests.length,2);assert.equal(f.usage.length,2);assert.deepEqual(f.requests[1].messages[0],{role:'system',content:note});});
test('非聊天、带验证的后台任务和只有思考的截断沿用原路径',async t=>{let thinking=false;const f=fixture(t,()=>thinking?choice('', 'length',{reasoning_content:'thinking'}):choice('半句'));await f.call();await f.call({completeChatReply:true,validateResponse:m=>m.content});thinking=true;await assert.rejects(f.call({completeChatReply:true}),/思考耗尽/);assert.equal(f.requests.length,3);});
function live(t,f){
  for(const mod of R.list())if(mod.settings.some(k=>k.key==='enabled'))R.apply(f.s,mod.id,{enabled:false});R.apply(f.s,'waiting',{enabled:false,idleSeconds:0,maxWaitSeconds:1});R.apply(f.s,'segments',{enabled:true,minSeconds:0,maxSeconds:0});
  const runtime=Runtime.create({...f.opts,publish:()=>{}});t.after(()=>runtime.close());
  async function send(text){const row=f.add('user',text);row.status='pending';runtime.enqueue(f.role.id,row.id);const end=Date.now()+10000;while(runtime.isBusy(f.role.id)&&Date.now()<end)await wait(5);return row;}
  return send;
}
for(const [second,bubbles] of [['开头这一段完整。\n\n第二段也说完了！后面的半句',['开头这一段完整。','第二段也说完了！']],['我想说的是',[]],['版本为 1.2.3',[]],['前面说完。\n```js\n代码里的句号。',['前面说完。']],['完整段落\n\n半句话',['完整段落']]])test('两次截断后的真实交付：'+second,async t=>{
  const f=chat(t,(_,n)=>n<=2?choice(n===1?'原先只写了一半':second,'length',actions):choice('收到。','stop'));
  const send=live(t,f);
  assert.equal((await send('说说吧')).status,'sent');assert.equal(f.requests.length,2);assert.deepEqual(f.s.messages.slice(1).map(m=>[m.sender,m.content]),[...bubbles.map(x=>['assistant',x]),['system',notice]]);assert.equal(f.s.messages.at(-1).meta.kind,'truncated');assert.doesNotMatch(JSON.stringify(f.s),/原先只写了一半/);assert.equal(f.s.wallet.transactions.length,0);
  const clean=S.initial();S.apply(clean,'role.save',{name:'甲'});S.message(clean,clean.roles[0],'system',notice,'text',{meta:{kind:'truncated'}});const restored=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(clean)},clean);assert.equal(restored.messages.at(-1).meta.kind,'truncated');
  await send('下一轮');assert.equal(f.requests.length,3);assert.ok(!JSON.stringify(f.requests[2].messages).includes(notice));assert.ok(!f.requests[2].messages.some(x=>x.tool_calls||x.role==='tool'));
});
test('从截断恢复后只存完整的新回复；补发503在聊天里标成失败',async t=>{
  let fail=false;const f=chat(t,(_,n)=>{if(n%2===1)return choice('原先只写了一半');if(fail)throw Object.assign(new Error('上游忙'),{upstreamStatus:503});return choice('这是完整的新答案。','stop');}),send=live(t,f);
  assert.equal((await send('先说说')).status,'sent');assert.deepEqual(f.s.messages.map(m=>m.content),['先说说','这是完整的新答案。']);assert.doesNotMatch(JSON.stringify(f.s),/原先只写了一半/);
  fail=true;const row=await send('继续');assert.equal(row.status,'error');assert.equal(f.requests.length,4);assert.deepEqual(f.s.messages.map(m=>m.content),['先说说','这是完整的新答案。','继续']);
});
