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

test('逻辑备份携带锁和画像来源，旧版缺省记录按 legacy 保护',t=>{
  const {s,dir:d,roleId:id}=fixture(t);
  MS.upsertCard(d,s,id,{id:'locked',content:'手锁卡',origin:'auto',locked:true,lockSource:'manual'});
  MS.saveProfile(d,s,id,{basic:{手写:'用户填写'}},Date.now(),true);
  MS.applyProfileUpdates(d,s,id,[{section:'basic',field:'自动',value:'提炼结果'}]);
  const snapshot=MS.exportBackup(d,s),checked=MS.validateBackup(snapshot,s);
  assert.equal(checked.cards[0].lock_source,'manual');
  assert.deepEqual(JSON.parse(checked.profiles[0].sources_json).map(x=>x.origin).sort(),['auto','manual']);
  delete snapshot.cards[0].lock_source;delete snapshot.cards[0].vector_key;
  delete snapshot.profiles[0].sources_json;
  assert.equal(MS.validateBackup(snapshot,s).cards[0].lock_source,'legacy');
});

test('隔离 HTTP 全量 TAR 重装后仍区分手锁、自动锁、画像及显式遗忘',async t=>{
  const {s,dir,roleId:id}=fixture(t);
  const store=require('./fixtures/stored-state.cjs');
  const app=require('../server.cjs').createApp({dataDir:dir,initialState:()=>s,host:'127.0.0.1',port:0,mediaTimers:false});
  try{
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    let cookie='',csrf='';
    async function send(route,body){
      const tar=Buffer.isBuffer(body);
      const res=await fetch(origin+route,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin,'X-CSRF-Token':csrf,'Content-Type':tar?'application/x-tar':'application/json'},body:tar?body:JSON.stringify(body)});
      if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
      if(route.includes('/download?')){assert.equal(res.status,200);return Buffer.from(await res.arrayBuffer());}
      const result=await res.json();
      if(result.csrfToken)csrf=result.csrfToken;
      return {status:res.status,value:result};
    }
    assert.equal((await send('/api/setup',{password:'QA-only-TAR-123456',displayName:'备份测试'})).status,200);
    const state=store.readState(app.db);
    for(const lockSource of ['manual','auto'])MS.upsertCard(dir,state,id,{id:lockSource,content:'锁卡'+lockSource,origin:'auto',locked:true,lockSource});
    MS.upsertCard(dir,state,id,{id:'hidden',content:'用户喜欢琥珀灯',origin:'auto'});
    MS.setCardStatus(dir,state,id,'hidden',{status:'forgotten'});
    MS.saveProfile(dir,state,id,{basic:{职业:'用户填写'}},Date.now(),true);
    MS.applyProfileUpdates(dir,state,id,[{section:'basic',field:'住址',value:'提炼住址'}]);
    store.writeState(app.db,state);
    const prepared=await send('/api/backup/prepare',{includeKeys:false,includeMedia:true});
    assert.equal(prepared.status,200);
    const archive=await send('/api/backup/download?token='+prepared.value.token);
    MS.setCardStatus(dir,state,id,'hidden',{status:'active'});store.writeState(app.db,state);
    const restored=await require('./fixtures/restore-when-idle.cjs')(()=>send('/api/restore/tar',archive));
    assert.equal(restored.status,200,restored.value.error);
    const latest=store.readState(app.db);
    assert.equal(MS.getCard(dir,latest,id,'hidden').status,'forgotten');
    assert.ok(latest.engine.data.memory.forgetMarkers[id][MS.factHash('用户喜欢琥珀灯')].active);
    for(const lock of ['manual','auto'])assert.equal(MS.getCard(dir,latest,id,lock).lockSource,lock);
    assert.deepEqual(MS.getProfile(dir,latest,id).sources.map(x=>x.origin).sort(),['auto','manual']);
  }finally{await app.close();}
});
