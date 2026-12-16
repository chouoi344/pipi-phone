// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Store=require('../lib/engine/memory-store.cjs'),Memory=R.get('memory');
const Response=require('../lib/engine/response.cjs'),History=require('../lib/engine/tool-history.cjs');
const Actions=require('../lib/engine/actions.cjs'),Pipeline=require('../lib/engine/pipeline.cjs');
function phone(){
  const s=S.initial();S.apply(s,'role.save',{name:'测试好友'});R.ensure(s);
  const role=s.roles[0],roleId=role.id;
  const ctx={roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),settings:R.values(s,'actions'),signal:new AbortController().signal};
  return {s,role,roleId,ctx};
}
for(const sql of [false,true])for(const op of ['message.recall','conversation.clear']){
  test((sql?'SQLite':'状态卡')+' 导入卡同文命中和旧版附加来源在 '+op+' 后保留',async t=>{
    const {s,role,roleId,ctx}=phone(),content='喜欢蓝色';
    const dataDir=sql?fs.mkdtempSync(path.join(os.tmpdir(),'pipi-a-import-')):null;
    if(sql){
      t.after(()=>{
        Store.close(dataDir);
        assert.equal(path.dirname(dataDir),os.tmpdir());assert.match(path.basename(dataDir),/^pipi-a-import-/);
        fs.rmSync(dataDir,{recursive:true});assert.equal(fs.existsSync(dataDir),false);
      });
      s[Symbol.for('pipi.mediaDir')]=dataDir;
    }
    const rawInput=JSON.stringify([{content,source_messages:['手写资料']}]);
    assert.equal(Store.executeImport(dataDir,s,{roleId,rawInput}).importedCount,1);
    const [card]=Store.listCards(dataDir,s,roleId),user=S.message(s,role,'user',content);
    const result=await R.executeTool('memorize_memory',{content},{...ctx,dataDir,targetId:user.id});
    assert.equal(result.duplicate,true);assert.equal(result.memoryId,card.id);
    assert.deepEqual(Store.getCard(dataDir,s,roleId,card.id).sourceMessageIds,[]);
    // Simulate an older version which appended a chat citation on a duplicate.
    const originals=Store.readSource(dataDir,card.id);
    Store.upsertCard(dataDir,s,roleId,card,{sourceMessages:[...originals,user]});
    S.apply(s,op,op==='message.recall'?{id:user.id}:{roleId,forgetMemories:true});
    if(sql)Store.close(dataDir);
    const [kept]=Memory.selectForPrompt(s,roleId,'',{dataDir});
    assert.equal(kept.id,card.id);assert.equal(kept.origin,'livingmemory_import');assert.equal(kept.content,content);
    assert.deepEqual(kept.sourceMessageIds,[]);assert.equal(Store.revokedCard(s,roleId,card.id),false);
    if(sql)assert.deepEqual(Store.readSource(dataDir,card.id),originals);
  });
}
const draft='[analysis]内部草稿[/analysis]';
for(const [value,answer=value] of [
  ['Analyzing the Input:\nprivate outline\nFinal Answer: Hi!','Hi!'],
  ['[analysis] 的复数是 analyses。'],['[analysis] is a noun.'],['单词 [analysis] 通常译成「分析」。']
])test('聊天、语音与朋友圈文本一致 '+value.split('\n')[0],async t=>{
  const {s,ctx}=phone(),spoken=[];
  assert.equal(Response.dialogueText({content:value}),answer);
  assert.equal(Response.hasThoughtOutput({content:value}),value!==answer);
  t.mock.method(R.get('voice'),'canSend',()=>true);
  t.mock.method(require('../lib/providers.cjs'),'speak',async(_s,text)=>{
    spoken.push(text);return 'data:audio/wav;base64,'+fs.readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64');
  });
  await Actions.execute('send_voice',{text:value},ctx);
  assert.deepEqual(spoken,[answer]);assert.equal(s.messages.at(-1).meta.transcript,answer);
  // The privacy check must still block reposting a preceding private lesson.
  // Check the public output independently on a phone with no private history.
  if(value===answer)await assert.rejects(Actions.execute('post_moment',{text:value},ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  const independent=phone();
  await Actions.execute('post_moment',{text:value},independent.ctx);
  assert.equal(independent.s.moments.at(-1).content,answer);
});
test('仅提及英文标题不截断，带闭合标记的伪教学仍过滤',()=>{
  for(const content of ['Analyzing the Input:\nThis heading is our topic.','Analyzing the Input: a lesson on Final Answer: Hi!'])
    assert.equal(Response.visibleText({content}),content);
  assert.equal(Response.visibleText('[analysis] is a noun. 私有草稿[/analysis]你好'),'你好');
});
for(const name of ['reply_quote','post_moment','memorize_memory','send_voice']){
  test(name+' 必填文字仅草稿时主模型一次，备用与动作零次',async t=>{
    const {s,role,ctx}=phone(),target=S.message(s,role,'user','你好');
    const args={[name==='memorize_memory'?'content':'text']:draft,...(name==='reply_quote'?{messageId:target.id}:{})};
    const call={id:'call-a',type:'function',function:{name,arguments:JSON.stringify(args)}};
    const f=require('./reply-model-fixture.cjs').fixture(t,()=>{
      // The SSE parser normalizes tool calls once before the model layer.
      const tool_calls=require('../lib/provider-tool-calls.cjs').normalize([call]);
      return {message:{role:'assistant',content:draft,tool_calls},finish_reason:'tool_calls'};
    });
    s.settings.ai=f.s.settings.ai;
    s.settings.ai.models.push({...s.settings.ai.models[0],id:'backup',model:'backup'});
    s.settings.ai.assign.chatFallbacks=['backup'];
    let executed=0;
    await assert.rejects(Pipeline.run({...ctx,targetId:target.id,tools:[{type:'function',function:{name,parameters:{type:'object'}}}],
      executeTool:async()=>{executed++;return {ok:true};}}),{code:'PROVIDER_EMPTY'});
    assert.deepEqual(f.requests.map(r=>r.model),['fake']);assert.equal(executed,0);
  });
}
for(const mixed of [false,true])test('净化丢弃动作时不放行成功话术，'+(mixed?'保留有效动作及其真实回执':'全空只失败一次'),async t=>{
  const {s,role,ctx}=phone(),target=S.message(s,role,'user','你好');
  const claim='已经发到朋友圈了。',valid='小巷里下起雨了。',steps=[],receipts=[],retries=[];
  const call=(id,text)=>({id,type:'function',function:{name:'post_moment',arguments:JSON.stringify({text})}});
  const calls=[call('draft','[analysis]草稿[/analysis]')];
  if(mixed)calls.push(call('valid',valid));
  const f=require('./reply-model-fixture.cjs').fixture(t,(_body,n)=>n===1?
    {message:{role:'assistant',content:claim,tool_calls:calls},finish_reason:'tool_calls'}:
    {message:{role:'assistant',content:'收到回执了。'}});
  const speak=t.mock.method(require('../lib/providers.cjs'),'speak',async()=>{throw Error('禁止合成');});
  s.settings.ai=f.s.settings.ai;
  s.settings.ai.models.push({...s.settings.ai.models[0],id:'backup',model:'backup'});
  s.settings.ai.assign.chatFallbacks=['backup'];
  const turn=Pipeline.run({...ctx,targetId:target.id,executionId:'run',
    tools:[{type:'function',function:{name:'post_moment',parameters:{type:'object'}}}],
    onRetry:why=>retries.push(why),onStepText:text=>{if(text)steps.push(text);},
    executeTool:(name,args,context)=>Actions.execute(name,args,{...context,settings:ctx.settings}),
    onToolResult:({outcome})=>receipts.push(outcome)});
  if(mixed){
    assert.equal(await turn,'收到回执了。');
    assert.deepEqual(receipts.map(r=>r.momentId),[s.moments.at(-1)?.id]);
    const receipt=f.requests[1].messages.find(m=>m.role==='tool');
    assert.equal(receipt.tool_call_id,'valid');assert.equal(JSON.parse(receipt.content).ok,true);
  }else await assert.rejects(turn,{code:'PROVIDER_EMPTY'});
  assert.deepEqual(s.moments.map(m=>m.content),mixed?[valid]:[]);
  assert.deepEqual(f.requests.map(r=>r.model),mixed?['fake','fake']:['fake']);
  assert.deepEqual(steps,[]);assert.deepEqual(retries,[]);assert.equal(speak.mock.callCount(),0);
  assert.ok(!JSON.stringify([f.requests,s.messages,s.engine.data.execution]).includes(claim));
});
for(const name of ['life_action','not_provided'])test(name+' 持久化与跨服务副本剥离嵌套推理字段，保留业务签名',()=>{
  const {s,role,roleId}=phone(),target=S.message(s,role,'user','你好');
  const clean={operation:'post_moment',text:'正文',nested:[{signature:'个性签名'}]};
  const args={...clean,reasoning_content:'内部草稿',nested:[{...clean.nested[0],thoughtSignature:'内部签名'}]};
  const assistant={role:'assistant',content:null,tool_calls:[{id:'call',type:'function',function:{name,arguments:JSON.stringify(args)}}]};
  History.begin(s,roleId,target.id,'run',assistant,{provider:'mock'});
  const saved=s.engine.data.execution.history[target.id].blocks[0].assistant;
  for(const record of [saved,History.transcript(assistant),History.stripThinkingFields(assistant,{crossProvider:true})])
    assert.deepEqual(JSON.parse(record.tool_calls[0].function.arguments),clean);
  assert.deepEqual(JSON.parse(assistant.tool_calls[0].function.arguments),args);
});
