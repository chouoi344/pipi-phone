// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {sampleState}=require('../scripts/sample-data.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Response=require('../lib/engine/response.cjs');

function fixture(t,prepare,{maxTurns=3,strategy='truncate'}={}){
  const state=sampleState(),role=state.roles[0];state.messages=[];R.apply(state,'compression',{maxTurns,strategy});
  const add=(sender,content,extra={})=>S.message(state,role,sender,content,'text',extra);
  const values=prepare(state,role,add),directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-chat-context-'));
  const create=Runtime.create;let readers,app;
  try{Runtime.create=options=>{readers=options;return create(options);};app=require('../server.cjs').createApp({dataDir:directory,initialState:()=>state,mediaTimers:false});}
  finally{Runtime.create=create;}
  t.after(async()=>{await app.close();assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});});
  return {state,role,values,readers,app};
}

test('SQL chat windows retain exact role/target turns and indexed old IDs without loading other conversations',t=>{
  const f=fixture(t,(state,role,add)=>{
    const pairs=[];for(let i=0;i<6;i++){const user=add('user','用户'+i),assistant=add('assistant','回答'+i);pairs.push([user,assistant]);S.message(state,state.roles[1],'user','别的好友'+i);}
    const pending=add('user','当前问题',{status:'pending'});return {pairs,pending};
  });
  // Startup intentionally turns this pending upload into an error; make the synthetic active turn pending again.
  f.app.db.prepare("UPDATE messages SET status='pending',json=json_set(json,'$.status','pending') WHERE id=?").run(f.values.pending.id);
  const context=f.readers.readChatContext(f.role.id),pairs=f.values.pairs;
  assert.deepEqual(context.messages.map(m=>m.id),[...pairs[4],...pairs[5],f.values.pending].map(m=>m.id));
  const older=f.readers.readChatContext(f.role.id,pairs[2][1].id);
  assert.deepEqual(older.messages.map(m=>m.id),pairs.slice(0,3).flat().map(m=>m.id));
  const ids=Response.internalIds(context,f.role.id),old=pairs[0][0].id;
  assert.equal(ids.has(old),true);assert.equal(ids.has(f.state.messages.find(m=>m.roleId!==f.role.id).id),false);
  assert.equal(Response.dialogueText('看看'+old,ids),'看看');assert.ok([...ids].length<f.state.messages.length);
  assert.deepEqual(f.readers.getPendingMessages(f.role.id).map(m=>m.id),[f.values.pending.id]);
  assert.equal(f.readers.getRoleMessage(f.role.id,old).id,old);assert.equal(f.readers.getLastMessage(f.role.id).id,f.values.pending.id);
});

test('a continuous user turn crossing several SQL pages remains complete',t=>{
  const f=fixture(t,(_state,_role,add)=>{
    add('user','旧问题');add('assistant','旧回复');const burst=[];
    for(let i=0;i<700;i++)burst.push(add('user','连续片段'+i));return burst;
  },{maxTurns:1});
  assert.deepEqual(f.readers.readChatContext(f.role.id).messages.map(m=>m.id),f.values.map(m=>m.id));
});

test('a user tool-history record ends a turn and error records with tool history remain eligible',t=>{
  const f=fixture(t,(state,role,add)=>{
    const tool=add('user','调用动作',{status:'error'}),E=require('../lib/engine/execution.cjs'),H=require('../lib/engine/tool-history.cjs');
    const run=E.start(state,{id:'tool-history',roleId:role.id});run.status='completed';
    H.begin(state,role.id,tool.id,run.id,{role:'assistant',content:null,tool_calls:[{id:'pat',type:'function',function:{name:'pat_user',arguments:'{}'}}]});
    const next=add('user','下一轮');return {tool,next};
  },{maxTurns:1});
  assert.deepEqual(f.readers.readChatContext(f.role.id).messages.map(m=>m.id),[f.values.next.id]);
  assert.deepEqual(f.readers.readChatContext(f.role.id,f.values.tool.id).messages.map(m=>m.id),[f.values.tool.id]);
});

test('summary anchors preserve later sequence rows with older timestamps and deleted anchors use timestamp fallback',t=>{
  const f=fixture(t,(state,role,add)=>{
    add('user','已总结',{createdAt:1000});const covered=add('assistant','摘要锚点',{createdAt:1000});
    const tail=[add('user','时钟回拨',{createdAt:50}),add('assistant','顺序仍应保留',{createdAt:49}),add('user','新时钟',{createdAt:2000}),add('assistant','新回答',{createdAt:2001})];
    state.engine.summaries[role.id]={text:'旧摘要',coveredMessageId:covered.id,coveredUntil:1000};return {covered,tail};
  },{strategy:'summary'});
  assert.deepEqual(f.readers.readChatContext(f.role.id).messages.map(m=>m.id),[f.values.covered,...f.values.tail].map(m=>m.id));
  f.app.db.prepare('DELETE FROM messages WHERE id=?').run(f.values.covered.id);
  assert.deepEqual(f.readers.readChatContext(f.role.id).messages.map(m=>m.id),f.values.tail.slice(2).map(m=>m.id));
});

test('unlimited and explicit full-role reads retain the full history',t=>{
  const f=fixture(t,(_state,_role,add)=>Array.from({length:400},(_,i)=>add(i%2?'assistant':'user','不限记录'+i)),{maxTurns:-1});
  assert.deepEqual(f.readers.readChatContext(f.role.id).messages.map(m=>m.id),f.values.map(m=>m.id));
  assert.deepEqual(f.readers.readRoleState(f.role.id).messages.map(m=>m.id),f.values.map(m=>m.id));
});

test('retrying an existing message older than the summary still resolves its target',t=>{
  const f=fixture(t,(state,role,add)=>{
    const target=add('user','原问题',{createdAt:10}),covered=add('assistant','原回复',{createdAt:20});
    state.engine.summaries[role.id]={text:'已整理',coveredMessageId:covered.id,coveredUntil:20};
    return target;
  },{strategy:'summary'});
  const context=f.readers.readChatContext(f.role.id,f.values.id);
  assert.doesNotThrow(()=>require('../lib/engine/pipeline.cjs').records(context,f.role.id,f.values.id));
});

test('context copies remain isolated across commits, rollback, and caller metadata edits',t=>{
  const f=fixture(t,(_state,_role,add)=>[add('user','原问题'),add('assistant','原回复')]);
  const old=f.readers.readChatContext(f.role.id),id=f.values[1].id;old.profile.name='局部修改';
  assert.notEqual(f.readers.readChatContext(f.role.id).profile.name,'局部修改');
  f.app.db.prepare("UPDATE messages SET json=json_set(json,'$.content','新回复') WHERE id=?").run(id);
  assert.equal(f.readers.readChatContext(f.role.id).messages.at(-1).content,'新回复');assert.equal(old.messages.at(-1).content,'原回复');
  f.app.db.exec('BEGIN IMMEDIATE');f.app.db.prepare("UPDATE messages SET json=json_set(json,'$.content','未提交') WHERE id=?").run(id);
  assert.equal(f.readers.readChatContext(f.role.id).messages.at(-1).content,'未提交');f.app.db.exec('ROLLBACK');
  assert.equal(f.readers.readChatContext(f.role.id).messages.at(-1).content,'新回复');
  assert.throws(()=>{old.messages[0].content='污染历史';},TypeError);
});

test('大积压仅读取最早未整理批次和最近整轮，不从中间推进锚点',t=>{
  const f=fixture(t,(_,role,add)=>{for(let i=0;i<200;i++){add('user','问'+i);add('assistant','答'+i);}}, {maxTurns:70,strategy:'summary'});
  const rows=f.readers.readChatContext(f.role.id).messages;
  assert.equal(rows.length,164);assert.equal(rows[0].content,'问0');assert.equal(rows[23].content,'答11');
  assert.equal(rows[24].content,'问130');assert.equal(rows.at(-1).content,'答199');
});

test('已有大量聊天时，前台只用头尾快照补约定，不展开中间历史，不改旧消息和摘要位置',async t=>{
  const f=fixture(t,(s,role,add)=>{
    R.apply(s,'memory',{enabled:false});
    for(let i=0;i<200;i++){
      add('user',i?'闲聊第'+i+'轮':'在松林路约好碰面，地点是西侧咖啡馆。');
      add('assistant','好。');
    }
    S.message(s,s.roles[1],'user','松林路约好在另一位好友家见面。');
    return add('user','松林路约好在哪里碰面？');
  },{maxTurns:70,strategy:'summary'});
  const id=f.role.id,target=f.values.id,raw=()=>f.app.db.prepare('SELECT json FROM messages ORDER BY seq').all();
  const before=raw(),snapshot=f.readers.readChatContext(id,target),gap=Symbol.for('pipi.summaryGap');
  assert.equal(typeof snapshot[gap],'function');assert.ok(snapshot.messages.length<=164);
  const state={...snapshot,[gap]:()=>assert.fail('前台不应扫描积压历史')};
  const config={id:'chat',model:'mock',capabilities:['text'],maxContextTokens:32000};
  const requests=[],modelApi={resolve:()=>config,async call(s,r){
    const body=await r.prepareMessages(config,r.messages);
    requests.push(r.purpose);r.beforeRequest?.();
    assert.match(JSON.stringify(body),/西侧咖啡馆/);
    assert.doesNotMatch(JSON.stringify(body),/另一位好友|闲聊第50轮/);
    return {message:{content:'收到了。'},model:config,modelId:config.id};
  }};
  const due=[];
  await require('../lib/engine/pipeline.cjs').run({...f.readers,getState:()=>state,roleId:id,targetId:target,modelApi,onSummaryDue:n=>due.push(n)});
  assert.deepEqual(requests,['chat']);assert.ok(due.length);
  assert.equal(f.readers.getMetadata().engine.summaries[id],undefined);assert.deepEqual(raw(),before);
});

test('100 轮紧预算，显式读回头尾窗口间缺段，真实摘要终点与最终原话无断档',async t=>{
  const P=require('../lib/engine/pipeline.cjs');
  const f=fixture(t,(s,role,add)=>{
    R.apply(s,'memory',{enabled:false});
    role.prompt='大设定'.repeat(650);
    S.apply(s,'worldbook.settings.save',{tokenBudget:1800});
    S.apply(s,'worldbook.save',{name:'大世界书',scope:'roles',roleIds:[role.id],entries:[{title:'背景',constant:true,content:'冬天的远山'.repeat(380)}]});
    for(let i=0;i<100;i++){
      add('user','Q'+i+'号'+'原话'.repeat(85),{createdAt:10000-i});
      add('assistant','A'+i+'号'+'回答'.repeat(85),{createdAt:10000-i});
    }
    return add('user','本轮新消息',{status:'pending'});
  },{maxTurns:70,strategy:'summary'});
  const id=f.role.id,target=f.values.id,read=()=>f.readers.readChatContext(id,target);
  f.app.db.prepare("UPDATE messages SET status='pending',json=json_set(json,'$.status','pending') WHERE id=?").run(target);
  assert.ok(read()[Symbol.for('pipi.summaryGap')]);
  const summaryRows=[],rawRows=[];
  const chat={id:'chat',model:'small',sourceId:'mock',capabilities:['text','tool_use'],maxContextTokens:4400,maxTokens:900};
  const modelApi={resolve:(_,purpose)=>purpose==='compress'?{...chat,id:'large',maxContextTokens:32000}:chat,async call(s,r){
    const config=this.resolve(s,r.purpose),messages=await r.prepareMessages(config,r.messages);
    r.beforeRequest?.();
    const text=JSON.stringify(messages);
    const rows=[...text.matchAll(/Q(\d+)号/g)].map(m=>+m[1]);
    if(r.purpose==='compress'){
      summaryRows.push(...rows);
      return {message:{content:'- 讨论了早期出游计划，确认了第'+rows.at(-1)+'次安排。'}};
    }
    assert.ok(P.estimate({messages,tools:r.tools})<=3500);
    assert.match(text,/本轮新消息/);assert.match(text,/大设定/);assert.match(text,/确认了第/);
    rawRows.push(...rows);
    return {message:{content:'好的。'},model:config,modelId:config.id};
  }};
  await P.run({...f.readers,getState:read,roleId:id,targetId:target,modelApi,tools:[{type:'function',function:{name:'test_action',description:'工具'.repeat(100),parameters:{type:'object',properties:{}}}}]});
  assert.ok(rawRows.length>0&&rawRows.length<16);
  assert.deepEqual(summaryRows.concat(rawRows),Array.from({length:100},(_,i)=>i));
  const summary=f.readers.getMetadata().engine.summaries[id];
  const row=f.app.db.prepare('SELECT seq,json FROM messages WHERE id=? AND role_id=?').get(summary.coveredMessageId,id);
  assert.equal(summary.coveredSeq,row.seq);
  assert.ok(JSON.parse(row.json).content.startsWith('A'+(rawRows[0]-1)+'号'));
});

for(const scenario of ['400 缩窗','直接切备','缩窗补齐失败','首批提交后失败','固定成本过高'])test('已提交摘要与每一包原话连续：'+scenario,async t=>{
  const P=require('../lib/engine/pipeline.cjs'),http=require('node:http');
  const packets=[],partial=scenario==='首批提交后失败',failed=partial||scenario==='缩窗补齐失败',fixed=scenario==='固定成本过高',fallback=scenario==='直接切备';
  const numbers=(body,letter)=>[...JSON.stringify(body.messages).matchAll(new RegExp(letter+'(\\d+)号','g'))].map(m=>Number(m[1]));
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks)),rows=numbers(body,'Q');
    const saved=f.readers.getMetadata().engine.summaries[f.role.id];
    packets.push({body,end:f.values.answers.indexOf(saved.coveredMessageId),summary:saved.text});
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
    if(body.model==='summary'){
      const content=failed&&(!partial||rows[0]>10)?'出游安排'.repeat(1100):'整理到第'+rows.at(-1)+'轮，已经确认了早期出游计划。';
      return send(200,{choices:[{message:{role:'assistant',content}}]});
    }
    if(packets.length===1&&!fixed){
      if(fallback)return send(200,{choices:[{message:{role:'assistant',content:123}}]});
      return send(400,{error:{code:'context_length_exceeded',message:'Maximum context length is 4500 tokens.'}});
    }
    send(200,{choices:[{message:{role:'assistant',content:'出游计划收到了。'}}]});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;});
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async m=>({value:m.maxContextTokens,source:'manual'}));
  const f=fixture(t,(s,role,add)=>{
    R.apply(s,'memory',{enabled:false});
    const model=(id,maxContextTokens)=>({id,model:id,kind:'chat',sourceId:'test',maxContextTokens,maxTokens:900,capabilities:['text'],extraBody:{}});
    s.settings.ai={sources:[{id:'test',name:'隔离',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'fake'}],
      models:[model('main',fixed?4500:16000),model('small',4500),model('summary',32000)],
      assign:{chat:'main',compress:'summary',chatFallbacks:fallback?['small']:[]}};
    role.prompt=fixed?'固定人设'.repeat(1450):'陪我聊天';
    const answers=[];
    for(let i=0;i<40;i++){
      add('user','Q'+i+'号'+'原话'.repeat(85));
      const a=add('assistant','A'+i+'号'+'回答'.repeat(85));answers.push(a.id);
      if(i===9)s.engine.summaries[role.id]={text:'整理到第9轮，确认了出游计划。'+(fixed?'重要约定'.repeat(550):''),coveredMessageId:a.id,coveredUntil:a.createdAt,updatedAt:a.createdAt};
    }
    return {answers,target:add('user','本轮新消息')};
  },{maxTurns:70,strategy:'summary'});
  const roleId=f.role.id,targetId=f.values.target.id;
  const run=P.run({...f.readers,getState:()=>f.readers.readChatContext(roleId,targetId),roleId,targetId});
  if(failed)await assert.rejects(run,e=>e.code==='CONTEXT_LIMIT'&&/整理旧聊天失败/.test(e.message));
  else if(fixed)await assert.rejects(run,{code:'CONTEXT_LIMIT'});
  else assert.equal(await run,'出游计划收到了。');
  const chat=packets.filter(p=>p.body.model!=='summary');
  assert.deepEqual(chat.map(p=>p.body.model),fixed?[]:failed?['main']:['main',fallback?'small':'main']);
  let cursor=9;
  for(const {body,end,summary} of packets){
    const rows=numbers(body,'Q'),compress=body.model==='summary';
    assert.equal(end,cursor);assert.ok(JSON.stringify(body.messages).includes(summary));
    const last=compress?rows.at(-1):39;
    assert.ok(last>cursor);
    assert.deepEqual(rows,Array.from({length:last-cursor},(_,i)=>cursor+i+1));
    assert.deepEqual(numbers(body,'A'),rows);
    if(compress){if(!failed||partial&&cursor===9)cursor=last;}
    else assert.match(JSON.stringify(body),/本轮新消息/);
  }
  if(!fixed)assert.ok(packets.some(p=>p.body.model==='summary'));
  if(partial){assert.equal(cursor,21);assert.equal(packets.length,3);}
  if(fixed)assert.equal(packets.length,0);
  if(!failed&&!fixed){assert.ok(cursor>9);assert.ok(P.estimate(chat[1].body)<=3600);}
  assert.equal(f.readers.getMetadata().engine.summaries[roleId].coveredMessageId,f.values.answers[cursor]);
});

for(const action of ['message.delete','message.deleteMany','message.recall'])for(const covered of [false,true])
test('稀疏写按同好友 seq 判定 '+action+' 覆盖区内='+covered,t=>{
  const f=fixture(t,(s,role,add)=>{
    const now=Date.now();
    const first=add('user','之前',{createdAt:now}),end=add('user','终点',{createdAt:now-1000});
    S.message(s,s.roles[1],'user','另一会话');
    const late=add('user','之后',{createdAt:now-2000}),tail=add('user','最新',{createdAt:now-3000});
    s.engine.summaries[role.id]={text:'之前的内容',coveredMessageId:end.id,coveredUntil:end.createdAt,updatedAt:now+3000};
    return {first,end,late,tail};
  });
  const {first,end,late,tail}=f.values,roleId=f.role.id;
  const ids=action==='message.deleteMany'?[covered?first.id:late.id,tail.id]:[covered?end.id:tail.id];
  f.readers.mutate(s=>S.apply(s,action,{id:ids[0],ids,roleId}),{messages:{ids,references:true,sparse:true}});
  assert.equal(f.readers.getMetadata().engine.summaries[roleId]?.text,covered?undefined:'之前的内容');
});
