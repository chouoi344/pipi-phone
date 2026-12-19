// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sampleState}=require('../scripts/sample-data.cjs'),S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
const Outreach=R.get('outreach'),History=require('../lib/engine/summary-history.cjs');
const Actions=require('../lib/engine/actions.cjs');
const good='- 近期在准备出游，已商量好行程。';
function phone(){
  const s=sampleState(),role=s.roles[0],roleId=role.id;
  s.messages=[];s.settings.timezone='UTC';role.outreachEnabled=true;
  R.apply(s,'memory',{enabled:false});R.apply(s,'compression',{strategy:'summary',maxTurns:10});
  const add=(sender,content,extra={})=>S.message(s,role,sender,content,'text',extra);
  const summary={text:'之前约定周日去郊游。',coveredUntil:100,coveredMessageId:add('assistant','之前说好了。',{createdAt:100}).id,updatedAt:100};
  s.engine.summaries[roleId]=structuredClone(summary);
  const old=[];
  for(let i=0;i<12;i++){
    old.push(add('user','郊游第'+i+'件事，请把保温杯和茶叶装进背包里'));
    old.push(add('assistant','第'+i+'件事我会记住的，另外带上一条格子野餐垫，去河边看一看今天的日落。'));
  }
  const model={id:'compress-local',model:'local',sourceId:'isolated',capabilities:['text'],maxContextTokens:128000};
  const chat=[],compact=[];
  const f={s,role,roleId,summary,add,old,chat,compact,model,at:Date.now(),answer:()=>good};
  const modelApi={resolve:()=>model,async call(state,r){
    const messages=await r.prepareMessages(model,r.messages);r.beforeRequest?.();
    const chatRequest=r.purpose==='chat';
    (chatRequest?chat:compact).push(structuredClone(messages));
    const content=chatRequest?'今天的天气真不错。':await f.answer(messages);
    return {model,modelId:model.id,message:{content}};
  }};
  f.opts={getState:()=>s,roleId,modelApi,mutate:fn=>({value:fn(s),state:s}),now:()=>f.at};
  f.send=async(signal)=>{
    const target=add('user','新问题'+chat.length,{status:'pending'});
    const reply=await P.run({...f.opts,signal,targetId:target.id});
    target.status='sent';add('assistant',reply);return reply;
  };
  f.cooldown=()=>s.engine.data.compression.rejections?.[roleId];
  return f;
}
test('三次坏摘要按 2、4、12 轮退避，旧摘要和锚点不动，保留原话，推进后恢复',async()=>{
  const f=phone();
  f.answer=messages=>{
    assert.match(messages[0].content,/分点事实摘要.*禁止照抄.*台词/);
    if(f.compact.length===1)return messages[1].content.split('聊天：\n').at(-1);
    if(f.compact.length===2)return '太长了'.repeat(2000);
    if(f.compact.length===3)return f.old.filter(m=>m.sender==='assistant').slice(0,2).map(m=>m.content).join('\n\n');
    return good;
  };
  for(let n=1;n<=18;n++){
    await f.send();
    const expected=n<=2?1:n<=6?2:3;
    assert.equal(f.compact.length,expected,'第 '+n+' 轮调用数');
    assert.equal(f.cooldown().failures,expected);
    // As the ten-round window moves, retries include more uncovered rounds
    // (3, 5, 9), but all attempts still start at the original anchor.
    assert.equal(f.cooldown().through,f.old[[5,9,17][expected-1]].id);
    assert.match(f.compact.at(-1)[1].content,/郊游第0件事/);
    assert.deepEqual(f.s.engine.summaries[f.roleId],f.summary);
    const sent=f.chat.at(-1);assert.ok(sent[0].content.includes(f.summary.text));
    assert.doesNotMatch(sent[0].content,/保温杯|野餐垫|太长了/);
    assert.deepEqual(sent.map(m=>m.role),['system',...Array.from({length:11+n},()=>['user','assistant']).flat(),'user']);
    assert.doesNotMatch(JSON.stringify(f.cooldown()),/郊游|茶叶|isolated/);
  }
  assert.equal(f.compact.length,3);
  await f.send();assert.equal(f.compact.length,5);
  assert.equal(f.s.engine.summaries[f.roleId].text,good);
  assert.equal(f.s.engine.summaries[f.roleId].coveredMessageId,f.s.messages.at(-21).id);
  assert.ok(f.chat.at(-1)[0].content.includes(good));assert.equal(f.cooldown(),undefined);
});
for(const change of ['model','prompt','time','anchor'])test('坏摘要后恢复条件独立生效 '+change,async()=>{
  const f=phone();f.answer=()=>f.old[1].content.repeat(100);
  await f.send();assert.ok(f.cooldown());f.answer=()=>good;
  if(change==='model')f.model.model='replacement';
  if(change==='prompt')R.apply(f.s,'compression',{prompt:'自定义格式，列出出游重点'});
  if(change==='time')f.at+=31*60000;
  if(change==='anchor')f.s.engine.summaries[f.roleId].coveredMessageId=f.old[1].id;
  await f.send();assert.equal(f.compact.length,2);
  assert.equal(f.cooldown(),undefined);assert.equal(f.s.engine.summaries[f.roleId].text,good);
  if(change==='prompt')assert.match(f.compact.at(-1)[0].content,/自定义格式[\s\S]*禁止照抄/);
});
for(const interrupt of ['abort','recall'])test('用户取消或撤回导致迟到的坏摘要，不增加失败或冷却记录 '+interrupt,async()=>{
  const f=phone(),controller=new AbortController();
  f.answer=()=>{
    if(interrupt==='abort')controller.abort();
    else S.apply(f.s,'message.recall',{id:f.old[0].id});
    return '过长'.repeat(3000);
  };
  await assert.rejects(f.send(controller.signal),interrupt==='abort'?{name:'AbortError'}:{code:'CHAT_HISTORY_CHANGED'});
  assert.equal(f.cooldown(),undefined);assert.equal(f.s.engine.data.compression.lastError,undefined);
  assert.equal(f.chat.length,0);assert.equal(f.compact.length,1);
  f.answer=()=>good;await f.send();assert.equal(f.compact.length,2);assert.equal(f.s.engine.summaries[f.roleId].text,good);
});
test('摘要拒绝大段整句、去角色台词、短问答逐行回显，允许事实和暗号',()=>{
  const long='今天散步时我在路边看到一只戴着红围巾的小狗，它跟着主人跑了过来，蹭了蹭我的裤腿，然后转身朝着马路另一边的面包店跑过去。';
  const lines=['用户：晚安啊','你：晚安，小猫。','用户：明早见','你：'+long];
  for(const text of [long,'事实：'+long,lines.join('\n'),lines.map(line=>line.slice(line.indexOf('：')+1)).join('')]){
    assert.throws(()=>History.validateSummary(text,lines,''),{code:'BAD_SUMMARY'});
  }
  History.validateSummary('用户散步时看到了一只小狗，暗号“蓝鸟七号”。',lines.concat('用户：暗号“蓝鸟七号”。'),'');
});
test('同一好友冷却不阻塞其他好友，撤回、清空与删除好友不保留冷却状态',async()=>{
  assert.deepEqual(structuredClone(R.get('compression')),R.get('compression'));
  for(const op of ['conversation.clear','role.delete','message.recall']){
    const f=phone();f.answer=()=>'过长'.repeat(3000);await f.send();assert.ok(f.cooldown());
    const other=f.s.roles[1];
    for(let i=0;i<11;i++){S.message(f.s,other,'user','问题'+i);S.message(f.s,other,'assistant','回答'+i);}
    f.answer=()=>good;
    await P.run({...f.opts,roleId:other.id,targetId:S.message(f.s,other,'user','现在呢').id});
    assert.equal(f.s.engine.summaries[other.id].text,good);assert.equal(f.cooldown().failures,1);
    S.apply(f.s,op,op==='conversation.clear'?{roleId:f.roleId}:{id:op==='role.delete'?f.roleId:f.old[0].id});
    assert.equal(f.cooldown(),undefined);
  }
});
test('主动首回复只提示状态，兼容旧文本和有 ID 的原话，同 ID 重试延续，最终交付才清理',async()=>{
  const f=phone();f.s.messages=[];delete f.s.engine.summaries[f.roleId];
  const older=f.add('assistant','昨晚的主动问候'),linked=f.add('assistant','早上的主动问候');
  const rec={unanswered:2,unansweredMsgs:[older.content,{ticketId:'new',messageId:linked.id,text:linked.content}]};
  const d=f.s.engine.data.outreach;d.records={[f.roleId]:rec};
  const user=f.add('user','刚看到消息',{status:'pending'});
  const run=()=>P.run({...f.opts,targetId:user.id});
  for(const maxTurns of [10,1]){
    R.apply(f.s,'compression',{maxTurns,strategy:'truncate'});
    await run();const messages=f.chat.at(-1),tail=messages.at(-1).content;
    assert.match(tail,/之前主动发过消息.*当时还没回复/);assert.doesNotMatch(tail,/昨晚的主动问候|早上的主动问候/);
    assert.equal(JSON.stringify(messages).split(older.content).length-1,maxTurns===10?1:0);
    assert.equal(rec.unanswered,0);assert.deepEqual(rec.unansweredMsgs,[]);
    assert.deepEqual(d.replyFacts[f.roleId],[older.content,{ticketId:'new',messageId:linked.id,text:linked.content}]);
  }
  Outreach.hooks.afterDeliver({...f.opts,finalTurn:false});assert.equal(d.replyFacts[f.roleId].length,2);
  Outreach.detachMessages(f.s,f.roleId,[linked]);assert.deepEqual(d.replyFacts[f.roleId],[older.content]);
  Outreach.hooks.afterDeliver({...f.opts,finalTurn:true});assert.equal(d.replyFacts[f.roleId],undefined);
  rec.unanswered=3;rec.unansweredMsgs=['旧的问候','更早的问候',{messageId:'a',ticketId:'one'},{messageId:'b',ticketId:'one'}];
  Outreach.detachMessages(f.s,f.roleId,[{id:'a',content:'旧的问候'}]);assert.equal(rec.unanswered,2);
  Outreach.detachMessages(f.s,f.roleId,[{id:'b'}]);assert.equal(rec.unanswered,1);
});
test('失败用户行不重放、不占位，主动重发同 ID 使旧摘要失效，引用与撤回使用原有目标规则',async()=>{
  const f=phone();f.s.messages=[];delete f.s.engine.summaries[f.roleId];
  const a=f.add('user','之前的问题'),b=f.add('assistant','之前的回答');
  const failed=f.add('user','发送失败的原文',{status:'error',error:'模拟失败'});
  const latest=f.add('user','今天的问题',{status:'pending'});
  await P.run({...f.opts,targetId:latest.id});
  const request=f.chat.at(-1);
  assert.deepEqual(request.map(m=>m.role),['system','user','assistant','user']);
  assert.ok(request.every(m=>m.content));assert.ok(!JSON.stringify(request).includes(failed.content));
  assert.equal(S.quote(f.s,f.roleId,b.id).content,b.content);
  assert.equal(Actions.resolveMessageTarget(f.s,f.roleId,{messageId:a.id},{action:'reply_quote'}).message.id,a.id);
  for(const id of [failed.id,b.id])assert.throws(()=>Actions.resolveMessageTarget(f.s,f.roleId,{messageId:id},{action:'reply_quote'}));
  assert.throws(()=>S.apply(f.s,'message.recall',{id:failed.id}));
  S.apply(f.s,'message.recall',{id:a.id});assert.throws(()=>S.quote(f.s,f.roleId,a.id));
  f.s.engine.summaries[f.roleId]={...f.summary,coveredMessageId:latest.id,coveredUntil:latest.createdAt};
  const queue=[];
  const routes=require('../lib/routes/chat.cjs').create({readMeta:f.opts.getState,messageStore:{byId:id=>S.find(f.s.messages,id)},mutate:f.opts.mutate,
    rate:()=>{},stateResponse:(_req,_read,value)=>value,json:(_res,_status,value)=>value,runtime:{enqueue:(roleId,id)=>queue.push([roleId,id])}});
  await assert.rejects(routes.postChatRetry({}, {},'isolated',{messageId:failed.id}),{code:'PROVIDER_UNCONFIGURED'});
  assert.equal(queue.length,0);assert.equal(failed.status,'error');
  f.s.settings.ai.sources.push({id:'isolated',baseUrl:'https://isolated.invalid/v1',key:'fixture'});
  f.s.settings.ai.models.push({...f.model,kind:'chat'});f.s.settings.ai.assign.chat=f.model.id;
  const response=await routes.postChatRetry({}, {},'isolated',{messageId:failed.id});
  assert.equal(response.messageId,failed.id);assert.deepEqual(queue,[[f.roleId,failed.id]]);
  assert.equal(failed.status,'pending');assert.equal(failed.error,undefined);assert.equal(failed.content,'发送失败的原文');
  assert.equal(f.s.engine.summaries[f.roleId],undefined);
  await P.run({...f.opts,targetId:failed.id});
  assert.equal(JSON.stringify(f.chat.at(-1)).split(failed.content).length-1,1);
});
