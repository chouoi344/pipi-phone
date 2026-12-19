// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {chat}=require('./reply-chat-fixture.cjs'),stream=require('../lib/provider-chat-stream.cjs'),history=require('../lib/engine/tool-history.cjs');
const call=(id,name='pat_user',args='{}')=>({id,type:'function',function:{name,arguments:args}});
function completion(message,streaming){
  if(!streaming)return {message};
  const parser=stream.create(),tools=message.tool_calls?.map((tool,index)=>({...tool,index}));
  const data={choices:[{index:0,delta:{...message,...(tools?{tool_calls:tools}:{})},finish_reason:tools?'tool_calls':'stop'}]};
  parser.feed(Buffer.from('data: '+JSON.stringify(data)+'\n\ndata: [DONE]\n\n'));
  return parser.finish().choices[0];
}
for(const streaming of [false,true]){
  test('只执行格式正确的动作，同一动作的重复事件只执行一次，不同标识允许多次：'+streaming,async t=>{
    const f=chat(t,(_body,n)=>completion(n===1?{role:'assistant',content:null,tool_calls:[
      call('call_1'),call('call_1','pat_user','{"onlyPat":true}'),call('call_2'),call('unnamed','')
    ]}:{role:'assistant',content:'完成了。'},streaming));
    const target=f.add('user','拍两次'),executed=[];
    const tools=[{type:'function',function:{name:'pat_user'}}];
    assert.equal(await f.run({tools,targetId:target.id,executionId:'x',executeTool:async(_name,_args,ctx)=>{executed.push(ctx.callId);return {ok:true};}}),'完成了。');
    assert.equal(executed.length,2);
    assert.equal(executed[0],'call_1');
    assert.equal(executed[1],'call_2');
    assert.deepEqual(f.s.engine.data.execution.history[target.id].blocks[0].assistant.tool_calls.map(tool=>tool.id),executed);
    assert.deepEqual(f.requests[1].messages.filter(m=>m.role==='tool').map(m=>m.tool_call_id),executed);
  });
  test('同批动作含未闭合参数时，合法动作也不执行或续调：'+streaming,async t=>{
    const f=chat(t,()=>completion({content:null,tool_calls:[call('good'),call('bad','pat_user','{坏的')]},streaming));
    f.add('user','拍两次');
    const executeTool=t.mock.fn();
    await assert.rejects(f.run({tools:[{type:'function',function:{name:'pat_user'}}],executeTool}),{incompleteStream:true,manualRetry:true});
    assert.equal(executeTool.mock.callCount(),0);assert.equal(f.requests.length,1);
  });
  for(const broken of [false,true])test('九个动作不执行，流式 '+streaming+'，坏参数 '+broken,async t=>{
    const f=chat(t,()=>completion({content:null,tool_calls:Array.from({length:9},(_,i)=>call('call_'+i,'pat_user',broken&&i===8?'{':'{}'))},streaming));
    f.add('user','拍九次');
    const executeTool=t.mock.fn();
    // SSE enforces the count while assembling the stream. JSON first rejects a broken turn.
    const error=broken&&!streaming?{incompleteStream:true,manualRetry:true}:{code:'TOOL_LIMIT'};
    await assert.rejects(f.run({tools:[{type:'function',function:{name:'pat_user'}}],executeTool}),error);
    assert.equal(executeTool.mock.callCount(),0);assert.equal(f.requests.length,1);
  });
}
test('旧历史中参数解析失败的动作不再发给模型',t=>{
  const f=chat(t),target=f.add('user','拍一下');
  history.begin(f.s,f.role.id,target.id,'x',{content:null,tool_calls:[call('bad','pat_user','{'),call('good')]});
  assert.deepEqual(history.messages(f.s,target)[0].tool_calls.map(tool=>tool.id),['good']);
});
