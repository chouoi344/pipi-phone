// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs');
const Store=require('../lib/engine/memory-store.cjs'),Memory=require('../lib/engine/modules/memory.cjs');
const {toolResultForModel}=require('../lib/engine/tool-receipt.cjs');
const first=Date.parse('2026-11-30T17:08:00Z'),later=Date.parse('2026-12-30T18:28:00Z');

function fixture(t,disk){
  const s=S.initial();
  S.apply(s,'role.save',{name:'小安'});
  const role=s.roles[0],id=role.id;
  s.settings.timezone='Asia/Shanghai';
  R.ensure(s);R.apply(s,'memory',{enabled:true,useEmbedding:false,enableDecay:false,autoExtract:false});
  const dir=disk?fs.mkdtempSync(path.join(os.tmpdir(),'pipi-card-time-')):undefined;
  if(dir)t.after(()=>{Store.close(dir);fs.rmSync(dir,{recursive:true,force:true,maxRetries:2})});
  const ctx={kind:'chat',roleId:id,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),dataDir:dir};
  return {s,id,dir,role,ctx,all:()=>Store.listCards(dir,s,id),add:c=>Store.upsertCard(dir,s,id,c),
    text:cards=>P.turnContext(s,role,later,{cards}),lookup:()=>R.executeTool('recall_memory',{query:'香菜'},ctx),
    project:r=>Memory.toolResultForAI('recall_memory',r,s,id,dir)};
}

for(const disk of [false,true]){
  const medium=disk?'SQLite':'内存';
  test(medium+' 原话、顺序和分类不变，过往记忆与查卡回执使用同一记录时间',async t=>{
    const f=fixture(t,disk);
    const old=f.add({content:'用户喜欢香菜',origin:'manual',createdAt:first,updatedAt:later,locked:true});
    const fresh=f.add({content:'用户不喜欢香菜',memoryType:'PREFERENCE',createdAt:later});
    const read=()=>[old,fresh].map(c=>Store.getCard(f.dir,f.s,f.id,c.id));
    const snapshot=read(),text=f.text(snapshot);
    assert.match(text,/过往记忆：\n\[记录于 2026-12-01 01:08\] 用户喜欢香菜\n\[记录于 2026-12-31 02:28\] \[PREFERENCE\] 用户不喜欢香菜/m);
    assert.deepEqual(read(),snapshot);
    const recall=await f.lookup();
    for(const result of [recall,toolResultForModel('recall_memory',recall,{}),f.project(recall)]){
      assert.deepEqual(Object.fromEntries(result.memories.map(c=>[c.content,c.recordedAt])),{
        '用户喜欢香菜':'2026-12-01 01:08','用户不喜欢香菜':'2026-12-31 02:28'
      });
    }
    const forged={memories:[{id:old.id,recordedAt:'3026-01-01',content:'错误内容'}]};
    f.s.settings.timezone='America/Los_Angeles';
    assert.equal(f.project(forged).memories[0].recordedAt,'2026-11-30 09:08');
    assert.match(f.text(read()),/记录于 2026-11-30 09:08/);
    Store.setCardStatus(f.dir,f.s,f.id,old.id,{status:'archived'});
    assert.deepEqual(f.project(forged),{count:0,memories:[]});
  });

  test(medium+' 导入的原始时间、只有日期和没有日期各自保留，编辑或导出再导入不制造时间',async t=>{
    const f=fixture(t,disk);
    const rawInput=JSON.stringify([
      {content:'香菜原文件',metadata:{create_time:first/1000}},
      {content:'香菜有日期',created_at:'2026-03-17'},
      {content:'香菜没日期'},'香菜旧笔记',
      {content:'香菜日期无效',created_at:'2026-02-30'}
    ]);
    assert.equal(Store.executeImport(f.dir,f.s,{roleId:f.id,rawInput}).importedCount,5);
    Store.executeImport(f.dir,f.s,{roleId:f.id,format:'csv',rawInput:'content,created_at\n香菜表格,'+first});
    if(disk)Store.close(f.dir);
    const check=async()=>{
      const cards=f.all();assert.equal(cards.length,6);
      const expected={'香菜原文件':'2026-12-01 01:08','香菜有日期':'2026-03-17','香菜表格':'2026-12-01 01:08'};
      const rows=f.project(await f.lookup()).memories;assert.equal(rows.length,6);
      for(const c of rows){
        assert.equal(c.recordedAt,expected[c.content],c.content);
        const line=f.text(cards).split('\n').find(l=>l.endsWith(c.content));
        assert.equal(line,expected[c.content]?'[记录于 '+expected[c.content]+'] '+c.content:c.content);
        if(!expected[c.content])assert.equal(Object.hasOwn(c,'recordedAt'),false);
      }
    };
    await check();
    const undated=f.all().find(c=>c.content==='香菜没日期');
    f.add({...undated,updatedAt:later});
    const out=Store.exportLivingMemoryJson(f.dir,f.s,f.id);
    const meta=out.memories.find(c=>c.content===undated.content).metadata;
    assert.equal(meta.create_time,undated.createdAt/1000);
    assert.equal(meta.create_time_precision,'unknown');
    for(const c of f.all())Store.deleteCard(f.dir,f.s,f.id,c.id);
    Store.executeImport(f.dir,f.s,{roleId:f.id,rawInput:JSON.stringify(out)});
    await check();
  });
}

test('未知时间不补当前时间，不能将更新时间或访问时间当作记录时间',t=>{
  const f=fixture(t,false);
  for(const createdAt of [undefined,null,NaN,0,-1,Infinity,1e16]){
    const text=f.text([{content:'原文',createdAt,updatedAt:first,lastAccessedAt:later}]);
    assert.match(text,/过往记忆：\n原文/);
  }
  const legacy={content:'外部记录',createdAt:first,origin:'livingmemory_import'};
  assert.match(f.text([legacy]),/过往记忆：\n外部记录/);
});

test('后台整理看到同一张卡的原记录时间，聊天发送时间仍单独保留',async t=>{
  const f=fixture(t,false);
  f.add({content:'用户喜欢香菜',createdAt:first,updatedAt:later});
  S.message(f.s,f.role,'user','这次给朋友点餐。','text',{status:'sent',createdAt:later});
  let prompt='';
  await Memory.extractForRole({...f.ctx,manual:true,modelApi:{async call(s,req){
    prompt=req.messages.at(-1).content;
    return {message:{content:'{"memories":[],"profileUpdates":[]}'}};
  }}});
  assert.match(prompt,/已有重点记忆[^\n]+\n- \[记录于 2026-12-01 01:08\] 用户喜欢香菜/);
  assert.match(prompt,/近期对话：\n\[2026-12-31 [^\n]*02:28[^\n]*这次给朋友点餐。/);
  assert.deepEqual(f.all().map(c=>c.content),['用户喜欢香菜']);
});

test('新旧记忆资料均可读取。没有精度标记的历史导入日期不冒充原始时间',t=>{
  const f=fixture(t,true);
  Store.executeImport(f.dir,f.s,{roleId:f.id,rawInput:JSON.stringify([
    {content:'香菜旧文件',created_at:'2026-12-03T05:30:00+08:00'},'没有时间'
  ])});
  const snapshot=Store.exportBackup(f.dir,f.s);
  const dated=rows=>rows.find(r=>r.content==='香菜旧文件');
  const checked=Store.validateBackup(snapshot,f.s);
  assert.equal(dated(checked.cards).import_time_precision,'time');
  assert.equal(checked.cards.find(c=>c.content==='没有时间').import_time_precision,'');
  assert.match(f.text(f.all()),/记录于 2026-12-03 05:30/);
  for(const card of snapshot.cards)delete card.import_time_precision;
  const legacy=Store.validateBackup(snapshot,f.s);
  assert.equal(dated(legacy.cards).import_time_precision,'');
  assert.equal(dated(legacy.cards).created_at,dated(checked.cards).created_at);
});
