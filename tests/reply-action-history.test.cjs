'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{chat}=require('./reply-chat-fixture.cjs');
const H=require('../lib/engine/tool-history.cjs'),E=require('../lib/engine/execution.cjs');
for(const [content,bubbles,keep] of [['好呀，我先拍拍你',['好呀，我先拍拍你'],null],['好的。我先拍拍你。',['好的。','我先拍拍你。'],null],['好的。我先拍拍你。',['好的。'],'好的。我先拍拍你。'],[null,[],null]])test('动作记录和已发气泡对照：'+JSON.stringify(bubbles),async t=>{
  const f=chat(t),id=f.add('user','在吗').id;E.data(f.s);const block=H.begin(f.s,f.role.id,id,'run',{role:'assistant',content,tool_calls:[{id:'pat',type:'function',function:{name:'pat_user',arguments:'{}'}}]});H.result(f.s,id,block,{role:'tool',tool_call_id:'pat',content:'{"ok":true}'});
  for(const text of bubbles)f.add('assistant',text);f.add('user','你在干嘛');await f.run();const sent=f.requests[0].messages,steps=sent.filter(m=>m.tool_calls);
  assert.equal(steps.length,1);assert.equal(steps[0].content,keep);assert.equal(steps[0].tool_calls.length,1);assert.equal(sent.filter(m=>m.tool_call_id==='pat').length,1);assert.deepEqual(sent.filter(m=>m.role==='assistant'&&!m.tool_calls).map(m=>m.content),bubbles.length?[bubbles.join('\n')]:[]);
});
test('从第一轮假上游动作到第二轮请求：配文一次，动作及回执各一次，不跨用户轮次消重',async t=>{
  const text='好呀，我先拍拍你',call={id:'p1',type:'function',function:{name:'pat_user',arguments:'{}'}},f=chat(t,(_,n)=>({message:n===1?{content:text,tool_calls:[call]}:{content:'好的。'}}));
  const target=f.add('user','在吗');E.data(f.s);let executed=0;
  const answer=await f.run({targetId:target.id,executionId:'first',tools:[{type:'function',function:{name:'pat_user',parameters:{type:'object',properties:{}}}}],executeTool:async()=>{executed++;return {ok:true};},onStepText:async line=>{if(line)f.add('assistant',line);}});if(answer)f.add('assistant',answer);assert.equal(executed,1);
  f.add('user','听到了');f.add('assistant','好的。');f.add('user','你在干嘛');await f.run();const sent=f.requests.at(-1).messages;assert.equal(JSON.stringify(sent).split(text).length-1,1);assert.equal(sent.filter(m=>m.tool_calls?.length).length,1);assert.equal(sent.filter(m=>m.role==='tool').length,1);
  if(answer)assert.equal(sent.filter(m=>m.role==='assistant'&&m.content?.includes('好的。')).length,2);
});
