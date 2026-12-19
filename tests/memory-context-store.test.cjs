// SPDX-License-Identifier: MIT
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {sampleState}=require('../scripts/sample-data.cjs'),S=require('../lib/state.cjs'),Runtime=require('../lib/engine/runtime.cjs'),Store=require('../lib/message-store.cjs');

function fixture(t,prepare){
  const state=sampleState(),roleId=state.roles[0].id;state.messages=[];prepare(state,roleId);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-memory-context-')),originalRuntime=Runtime.create,originalStore=Store.create;
  let readers,store,app;
  try{
    Runtime.create=options=>{readers=options;return originalRuntime(options);};Store.create=options=>{store=originalStore(options);return store;};
    app=require('../server.cjs').createApp({dataDir:directory,initialState:()=>state,mediaTimers:false});
  }finally{Runtime.create=originalRuntime;Store.create=originalStore;}
  t.after(async()=>{
    await app.close();
    assert.equal(path.dirname(directory),os.tmpdir());assert.match(path.basename(directory),/^pipi-memory-context-[a-zA-Z0-9]{6}$/);
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:3});
  });
  return {state,roleId,readers,store,app};
}
function expected(state,roleId){
  const rows=state.messages.filter(m=>m.roleId===roleId&&m.status==='sent'&&['text','voice'].includes(m.type)&&['user','assistant'].includes(m.sender)&&(m.type==='voice'?m.meta?.transcript||m.content||'':m.content||'').trim());
  const data=state.engine.data.memory,lastAt=data.lastExtractedAt?.[roleId],lastCount=data.lastExtracted?.[roleId]||0;
  return {rows,stats:{count:rows.length,fresh:Number.isFinite(lastAt)?rows.filter(m=>m.createdAt>lastAt).length:rows.length-lastCount,maxCreatedAt:rows.reduce((at,m)=>Math.max(at,m.createdAt),lastAt||0)}};
}

test('SQL memory counts match text/voice, senders, statuses and JavaScript Unicode trim while retaining only 24 source rows',t=>{
  const f=fixture(t,(state,id)=>{
    const role=S.role(state,id),add=(text,type='text',extra={})=>S.message(state,role,'user',text,type,extra);
    for(let i=0;i<50;i++)add('有效旧记录'+i,'text',{createdAt:i});
    for(const text of ['\u00a0','\u2003','\uFEFF','\r\n\t','\u2028\u2029'])add(text);
    add('正文仍然有效','text',{meta:{transcript:'　'}});
    add('文字占位','voice',{meta:{transcript:'\uFEFF'}});add('文字占位','voice',{meta:{transcript:'识别到的有效语音'}});
    add('有效content兜底','voice',{meta:{transcript:''}});add('\u200b');
    add('系统文字','text',{sender:'system'});add('错误文字','text',{status:'error'});add('尚未回复','text',{status:'pending'});
    add('/api/media/ignored.png','image');S.message(state,state.roles[1],'user','别人的消息');
    state.engine.data.memory.lastExtractedAt={[id]:35};
  });
  const wanted=expected(f.state,f.roleId),snapshot=f.readers.readMemoryContext(f.roleId);
  assert.deepEqual(snapshot[Symbol.for('pipi.memoryStats')],wanted.stats);assert.deepEqual(snapshot.messages.map(m=>m.id),wanted.rows.filter(m=>m.createdAt>35).slice(0,24).map(m=>m.id));
  assert.equal(snapshot.messages.length,Math.min(wanted.stats.fresh,24));assert.ok(Object.isFrozen(snapshot.messages));assert.ok(Object.isFrozen(snapshot.messages[0]));
  assert.equal(f.store.peekMessages(),undefined);
});

test('legacy count gates, timestamp gates and the highest timestamp retain their original semantics after a backward clock',t=>{
  const f=fixture(t,(state,id)=>{
    const role=S.role(state,id);for(let i=0;i<30;i++)S.message(state,role,'user','计数'+i,'text',{createdAt:i===0?9000:i});
    state.engine.data.memory.lastExtracted={[id]:19};
  });
  let wanted=expected(f.state,f.roleId),snapshot=f.readers.readMemoryContext(f.roleId);
  assert.deepEqual(snapshot[Symbol.for('pipi.memoryStats')],wanted.stats);assert.equal(wanted.stats.fresh,11);assert.equal(wanted.stats.maxCreatedAt,9000);
  f.readers.mutate(state=>{state.engine.data.memory.lastExtractedAt={[f.roleId]:25};},{messages:false});
  f.state.engine.data.memory.lastExtractedAt={[f.roleId]:25};wanted=expected(f.state,f.roleId);snapshot=f.readers.readMemoryContext(f.roleId);
  assert.deepEqual(snapshot[Symbol.for('pipi.memoryStats')],wanted.stats);assert.equal(wanted.stats.fresh,5);assert.equal(snapshot.messages.at(-1).createdAt,29);
  assert.equal(f.store.peekMessages(),undefined);
});

for(const [total,batchSizes] of [[108,[24,24,24,24,12]],[300,[...Array(12).fill(24),12]]]){
  for(const disk of [true,false])test(`${disk?'数据库':'内存'} ${total} 条积压消息从第一条起按顺序补整理，每条只读一次`,async t=>{
    const seed=(s,id)=>{
      s.messages=[];
      for(let i=0;i<total;i++)S.message(s,S.role(s,id),'user','资料'+i,'text',{createdAt:1700000000000+Math.floor(i/4)*5*3600000});
    };
    const f=disk?fixture(t,seed):{state:sampleState()};
    if(!disk){f.roleId=f.state.roles[0].id;seed(f.state,f.roleId);}
    const opts=f.readers||{getState:()=>f.state,mutate:fn=>fn(f.state)};
    const memory=require('../lib/engine/modules/memory.cjs'),batches=[],progress=[];
    const modelApi={call:async(_s,req)=>{
      const dialogue=req.messages[1].content.split('近期对话：').at(-1);
      batches.push([...dialogue.matchAll(/\[消息ID：([^\]]+)\]/g)].map(m=>m[1]));
      return {message:{content:'{"memories":[]}'}};
    }};
    for(let i=0;i<=batchSizes.length;i++){
      await memory.extractForRole({...opts,roleId:f.roleId,initialState:opts.readMemoryContext?.(f.roleId),modelApi});
      const state=(opts.getMetadata||opts.getState)();
      progress.push(state.engine.data.memory.lastExtracted[f.roleId]);
    }
    assert.deepEqual(batches.map(b=>b.length),batchSizes);
    assert.deepEqual(batches.flat(),f.state.messages.map(m=>m.id));
    assert.equal(progress[0],24);
    assert.deepEqual(progress.slice(-2),[total,total]);
  });
}

test('SQL 前页失败不被后页成功跨过，补扫两次暂停，手动恢复连续水位',async t=>{
  const f=fixture(t,(s,id)=>{for(let i=0;i<48;i++)S.message(s,S.role(s,id),'user','补扫'+i);});
  const M=require('../lib/engine/modules/memory.cjs'),id=f.roleId;
  let at=10000,fail=true;
  const pages=[],options={...f.readers,roleId:id,now:()=>at,modelApi:{call:async(_,request)=>{
    const text=request.messages[1].content.split('近期对话：').at(-1);
    pages.push(text.includes('补扫0')?0:1);
    if(fail&&pages.at(-1)===0)throw Error('模拟中断');
    return {message:{content:'{"memories":[]}'}};
  }}};
  const read=()=>f.readers.getMetadata().engine.data.memory;
  await M.autoExtract(options);await M.autoExtract(options);
  assert.deepEqual(pages,[0,1]);assert.equal(read().cursors[id].messageId,undefined);
  assert.equal(read().cursors[id].failedRanges[0].ids.length,24);
  for(let i=0;i<3;i++){at+=7200000;await M.autoExtract(options);}
  assert.deepEqual(pages,[0,1,0,0]);assert.equal(read().cursors[id].failedRanges[0].paused,true);
  fail=false;
  await M.extractForRole({...options,manual:true,initialState:f.readers.readMemoryContext(id)});
  assert.deepEqual(pages,[0,1,0,0,0]);assert.equal(read().lastExtracted[id],48);
  assert.equal(read().cursors[id].messageId,f.state.messages.at(-1).id);
  assert.equal(read().cursors[id].failedRanges,undefined);
});
