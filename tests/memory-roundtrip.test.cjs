'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),MS=require('../lib/engine/memory-store.cjs'),Reader=require('../lib/backup-json-reader.cjs');

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-memory-roundtrip-')),s=S.initial();
  S.apply(s,'role.save',{name:'记忆测试'});
  t.after(()=>{
    MS.close(dir);
    assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-memory-roundtrip-[a-z0-9]{6}$/i);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  return {dir,s,roleId:s.roles[0].id};
}

test('JSON and CSV accept 199–201 characters consistently and keep explicit locks regardless of importance',t=>{
  const {dir,s,roleId}=fixture(t);
  for(const format of ['csv','json'])for(const n of [199,200,201]){
    const sentiment='晴'.repeat(n),memoryType='好'.repeat(n),content=format+n;
    const row={content,sentiment,memory_type:memoryType,importance:0.4,locked:true,status:'archived'};
    const rawInput=format==='json'?JSON.stringify([row]):[Object.keys(row).join(','),Object.values(row).join(',')].join('\n');
    assert.equal(MS.previewImport(rawInput,format).validCount,1);
    assert.equal(MS.executeImport(dir,s,{rawInput,format,roleId,includeArchived:true}).importedCount,1);
    const stored=MS.validateBackup(MS.exportBackup(dir,s),s).cards.find(c=>c.content===content);
    assert.equal(stored.sentiment,sentiment);assert.equal(stored.memory_type,memoryType);assert.equal(stored.locked,1);
  }
  const target=fixture(t);
  const rawInput=JSON.stringify(MS.exportLivingMemoryJson(dir,s,roleId));
  assert.equal(MS.executeImport(target.dir,target.s,{rawInput,roleId:target.roleId,includeArchived:true}).importedCount,6);
  assert.ok(MS.listCards(target.dir,target.s,target.roleId,{status:'archived'}).every(card=>card.locked));
  for(const fn of [text=>MS.previewImport(text),rawInput=>MS.executeImport(dir,s,{rawInput,roleId})]){
    assert.throws(()=>fn(JSON.stringify([{content:'正常'},{content:'超限',sentiment:'甲'.repeat(1024*1024+1)}])),/第 2 条记录的情感说明/);
  }
  assert.equal(MS.exportBackup(dir,s).cards.length,6);
});

test('large export includes non-mirror legacy rows, all 24 sources, and entries beyond one normal import batch',t=>{
  const {dir,s,roleId}=fixture(t);
  for(let j=0;j<2;j++){
    const rawInput=JSON.stringify(Array.from({length:10000},(_,i)=>({content:'记忆'+(j*10000+i)})));
    assert.equal(MS.executeImport(dir,s,{rawInput,roleId}).importedCount,10000);
  }
  const sources=Array.from({length:24},(_,i)=>({role:'user',content:'字'.repeat(800),timestamp:i}));
  const card=MS.upsertCard(dir,s,roleId,{content:'带原文',locked:false,importance:0.99},{sourceMessages:sources,vector:[1,2,3]});
  const {id}=card;
  s.memories.push({id:'legacy',roleId,content:'旧版记忆',createdAt:Date.now()});
  const file=MS.exportLivingMemoryJson(dir,s,roleId);
  assert.equal(file.memory_count,20002);assert.deepEqual(file.memories.find(c=>c.original_id===id).source_messages,sources);
  assert.equal(file.memories.at(-1).content,'旧版记忆');
  assert.equal(MS.previewImport(JSON.stringify(file)).validCount,20002);
  const target=fixture(t);
  assert.equal(MS.executeImport(target.dir,target.s,{rawInput:JSON.stringify(file),roleId:target.roleId}).importedCount,20002);
  const imported=MS.listCards(target.dir,target.s,target.roleId,{limit:1})[0];
  assert.equal(imported.content,'带原文');assert.equal(imported.locked,false);
  assert.deepEqual(MS.readSource(target.dir,imported.id),sources);
  assert.equal(MS.pageCards(dir,s,roleId,{grouped:true}).total,20002);
  MS.upsertCard(dir,s,roleId,{...card,content:'新内容'});
  assert.equal(MS.getVectors(dir,s,[id])[id],undefined);
  MS.setCardStatus(dir,s,roleId,id,{status:'archived'});
  assert.equal(MS.pageCards(dir,s,roleId,{grouped:true}).total,20001);
});

test('staged archive reader respects escaped punctuation, UTF-8 boundaries, malformed separators and invalid card batches',async t=>{
  const {dir,s,roleId}=fixture(t),file=path.join(dir,'restore.json');
  const body=JSON.stringify({state:{messages:Array.from({length:3600},(_,i)=>({id:String(i),content:'\\"]},[ 这是一条中文消息 😁'.repeat(3)})),other:{messages:['保留']}},livingMemory:{version:1,cards:[],profiles:[]}});
  const write=text=>{fs.writeFileSync(file,text);return Reader.read(file,Buffer.byteLength(text));};
  const parsed=await write(body);
  assert.deepEqual(parsed.state,JSON.parse(body).state);assert.equal([...MS.validateBackup(parsed.livingMemory,s).cards].length,0);
  await assert.rejects(write(body.replace('},{"id":"1700"', '},,{"id":"1700"')));
  await assert.rejects(write(body.slice(0,-2)));
  const malformed=await write(body.replace('"cards":[]','"cards":[{"role_id":"'+roleId+'","id":"incomplete"}]'));
  assert.throws(()=>MS.validateBackup(malformed.livingMemory,s),/长期记忆/);
});

test('an edited card ignores delayed embedding results after another edit, archive or embedding opt-out',async t=>{
  const {dir,s,roleId}=fixture(t);
  const Mem=require('../lib/engine/modules/memory.cjs'),R=require('../lib/engine/registry.cjs');
  R.apply(s,'memory',{enabled:true,useEmbedding:true});
  s.settings.ai.assign.embedding='test-model';
  const services={dataDir:dir,readMeta:()=>s,runtime:{runBackground:fn=>fn({mutate:fn=>fn(s)})}};
  const inserted=MS.upsertCard(dir,s,roleId,{content:'第一版'},{vector:[1,0]});
  const id=inserted.id,read=()=>MS.getVectors(dir,s,[id])[id];
  const save=content=>MS.upsertCard(dir,s,roleId,{...inserted,content,summary:content});
  const deferred=Promise.withResolvers();
  const first=Mem.reindexEdit(services,save('第二版'),{embed:()=>deferred.promise});
  assert.equal(read(),undefined);
  await Mem.reindexEdit(services,save('第三版'),{embed:async()=>[0,1]});
  deferred.resolve([1,0]);await first;
  assert.deepEqual(read(),[0,1]);
  const later=Promise.withResolvers();
  const third=Mem.reindexEdit(services,save('第四版'),{embed:()=>later.promise});
  MS.setCardStatus(dir,s,roleId,id,{status:'archived'});
  later.resolve([0,0]);await third;assert.equal(read(),undefined);
  R.apply(s,'memory',{enabled:true,useEmbedding:false});
  await Mem.reindexEdit(services,save('第五版'),{embed:()=>assert.fail('embedding was disabled')});
  assert.equal(read(),undefined);
});
