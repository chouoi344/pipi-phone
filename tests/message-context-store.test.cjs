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
