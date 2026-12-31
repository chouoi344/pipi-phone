// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),Memory=require('../lib/engine/modules/memory.cjs'),MS=require('../lib/engine/memory-store.cjs');
const History=require('../lib/engine/summary-history.cjs');
const secret='蓝色方块在第七层的抽屉里';
function setup(){
  const s=S.initial();for(const name of ['甲','乙'])S.apply(s,'role.save',{name});
  const [role,other]=s.roles;
  const a=S.message(s,role,'user',secret),b=S.message(s,role,'user','喜欢蓝色'),c=S.message(s,other,'user','喜欢跑步');
  const card=(id,rows,who=role)=>MS.upsertCard(null,s,who.id,{id,content:'记忆'+id,sourceExcerpt:rows.map(x=>x.content).join(',')},{sourceMessages:rows});
  return {s,roleId:role.id,other,a,b,c,card};
}
test('单一来源撤回立即删除卡片及独立画像，清空、保存再读不能复活',()=>{
  const {s,roleId,a,card}=setup();
  card('only',[a]);card('hand',[]);
  MS.applyProfileUpdates(null,s,roleId,[{section:'preferences',field:'物品',value:'蓝方块',messageIds:[a.id]}]);
  S.apply(s,'message.recall',{id:a.id});
  assert.equal(MS.getCard(null,s,roleId,'only'),null);
  assert.equal(MS.getProfile(null,s,roleId).preferences['物品'],undefined);
  assert.ok(!Memory.validSources({roleId,sourceMessageIds:[a.id]},s,roleId));
  S.apply(s,'conversation.clear',{roleId});
  const saved=JSON.parse(JSON.stringify(s));
  assert.deepEqual(Memory.selectForPrompt(saved,roleId).map(c=>c.id),['hand']);
  assert.equal(Memory.validSources({roleId,sourceMessageIds:[a.id]},saved,roleId),false);
  assert.ok(!JSON.stringify(saved).includes(secret));
});
test('独立多来源仅解绑被撤回项，最后一项撤回才作废',()=>{
  const {s,roleId,a,b,card}=setup();
  card('multi',[a,b]);
  S.apply(s,'message.recall',{id:a.id});
  const active=Memory.selectForPrompt(s,roleId);
  assert.deepEqual(active.map(c=>c.id),['multi']);assert.deepEqual(active[0].sourceMessageIds,[b.id]);
  assert.ok(!active[0].sourceExcerpt.includes(secret));
  S.apply(s,'message.recall',{id:b.id});assert.equal(MS.getCard(null,s,roleId,'multi'),null);
});
test('撤回后只剩卡片 ID 和内容的旧镜像不能被当作手写卡重新读入',()=>{
  const {s,roleId,a,card}=setup();
  card('discard',[a]);card('hand',[]);
  const mirror=structuredClone(s.memories.find(c=>c.id==='discard'));
  S.apply(s,'message.recall',{id:a.id});
  S.apply(s,'conversation.clear',{roleId});
  s.memories.push(mirror);
  assert.equal(MS.getCard(null,s,roleId,mirror.id),null);
  assert.equal(Memory.validSources(mirror,s,roleId),false);
  assert.deepEqual(Memory.selectForPrompt(s,roleId).map(c=>c.id),['hand']);
  assert.deepEqual(MS.searchVisible(null,s,'记忆').cards.map(c=>c.id),['hand']);
  assert.deepEqual(S.publicState(s).memories.map(c=>c.id),['hand']);
});
test('撤回清空后的迟到存储拒绝旧卡和原来源的新卡，独立手写同文不受影响',()=>{
  const {s,roleId,a,card}=setup();
  card('discard',[a]);
  S.apply(s,'message.recall',{id:a.id});
  S.apply(s,'conversation.clear',{roleId});
  const restored=JSON.parse(JSON.stringify(s));
  const content='记忆discard';
  assert.equal(MS.upsertCard(null,restored,roleId,{id:'discard',content}),null);
  assert.equal(MS.upsertCard(null,restored,roleId,{id:'late',content},{sourceMessages:[{id:a.id}]}),null);
  assert.equal(MS.upsertCard(null,restored,roleId,{id:'late2',content,sourceMessageIds:[a.id]}),null);
  assert.equal(MS.upsertCard(null,restored,roleId,{id:'manual',content,origin:'manual'}).content,content);
  assert.deepEqual(Memory.selectForPrompt(restored,roleId).map(c=>c.id),['manual']);
});
for(const op of ['message.delete','message.deleteMany','conversation.clear'])test(op+' 处理旧撤回证据再移除消息',()=>{
  const {s,roleId,a,b,card}=setup();card('old',[a]);card('live',[b]);card('hand',[]);
  Object.assign(a,{sender:'system',content:'已撤回',meta:{kind:'recalled',recalledBy:'user',recalledText:secret}});
  S.apply(s,op,{id:a.id,ids:[a.id],roleId});
  assert.deepEqual(Memory.selectForPrompt(s,roleId).map(c=>c.id).sort(),['hand','live']);
  assert.ok(!JSON.stringify(s.engine.data.memory).includes(secret));
});
test('仅有 recalledBy 的旧撤回不能引用、进入历史或在清空后复活',()=>{
  const {s,roleId,a,card}=setup();
  card('old',[a]);
  a.meta={recalledBy:'user',recalledText:secret};
  assert.throws(()=>S.quote(s,roleId,a.id),/撤回/);
  assert.ok(!JSON.stringify(require('../lib/engine/pipeline.cjs').render(s,a)).includes(secret));
  S.apply(s,'conversation.clear',{roleId});
  assert.equal(MS.getCard(null,s,roleId,'old'),null);
});
for(const op of ['message.delete','message.deleteMany'])test(op+' 移除引用和过时摘要并拦截迟到摘要，保留长期记忆',()=>{
  const {s,roleId,a,b,card}=setup();card('active',[a]);
  b.meta={quote:S.quote(s,roleId,a.id)};
  const check=History.historyGuard(()=>s,roleId,null,[a,b]);
  s.engine.summaries[roleId]={coveredMessageId:b.id,text:secret};
  S.apply(s,op,{id:a.id,ids:[a.id],roleId});
  assert.equal(s.engine.summaries[roleId],undefined);
  assert.equal(b.meta.quote.unavailable,'deleted');assert.ok(!JSON.stringify(S.publicState(s).messages).includes(secret));
  assert.throws(check,{code:'CHAT_HISTORY_CHANGED'});
  assert.equal(Memory.selectForPrompt(s,roleId)[0].id,'active');
});
for(const forgetMemories of [false,true])test('清空选择 '+forgetMemories+' 只移除本会话来源，外部、手写、其他好友保持',()=>{
  const {s,roleId,a,b,c,other,card}=setup();
  card('only',[a]);card('hand',[]);card('other',[c],other);
  card('shared',[b,{id:'external-entry',content:'从其他资料导入'}]);
  MS.applyProfileUpdates(null,s,roleId,[{section:'preferences',field:'颜色',value:'蓝色',messageIds:[b.id]}]);
  S.apply(s,'conversation.clear',{roleId,...(forgetMemories?{forgetMemories}:{})});
  assert.deepEqual(s.messages.map(m=>m.id),[c.id]);assert.ok(MS.getCard(null,s,other.id,'other'));
  assert.deepEqual(Memory.selectForPrompt(s,roleId).map(c=>c.id).sort(),forgetMemories?['hand']:['hand','only','shared']);
  const shared=MS.getCard(null,s,roleId,'shared');
  assert.deepEqual(shared?.sourceMessageIds,forgetMemories?undefined:[b.id,'external-entry']);
  assert.deepEqual(MS.getProfile(null,s,roleId).preferences['颜色'],forgetMemories?undefined:['蓝色']);
});
test('异步提取读取旧卡后发生撤回，不允许迟到的提取或画像写回',async()=>{
  const {s,roleId,a,card}=setup();card('old',[a]);
  s.engine.data.memory.cursors={[roleId]:{messageId:a.id}};
  const gate=Promise.withResolvers(),started=Promise.withResolvers();
  const pending=Memory.extractForRole({getState:()=>s,mutate:fn=>fn(s),roleId,manual:true,modelApi:{
    call:async(_s,{messages})=>{started.resolve(messages);await gate.promise;return {message:{content:JSON.stringify({memories:['旧卡新写'],profileUpdates:[{section:'preferences',field:'数字',value:'七'}]})}};}
  }});
  const messages=await started.promise;assert.ok(JSON.stringify(messages).includes('记忆old'));
  S.apply(s,'message.recall',{id:a.id});gate.resolve();
  assert.deepEqual(await pending,[]);assert.equal(MS.getProfile(null,s,roleId).preferences['数字'],undefined);
});
test('隔离 HTTP 真实撤回、清空、关停重启，SQLite 卡片、来源、画像及镜像一致',async t=>{
  const {createApp}=require('../server.cjs'),dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-recall-'));
  // Capture the real SQLite readers wired into the runtime, without
  // substituting a mocked query for the sparse public-post path.
  const runtime=require('../lib/engine/runtime.cjs'),create=runtime.create;
  let readers;
  t.mock.method(runtime,'create',options=>{readers=options;return create(options);});
  const {s,roleId,a,b}=setup(),options={dataDir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false,resetPassword:false,fcm:{credentialFile:''},updates:{updateDir:''}};
  let app=createApp(options),csrf,cookie;
  t.after(async()=>{await app.close();MS.close(dataDir);assert.equal(path.dirname(dataDir),os.tmpdir());assert.match(path.basename(dataDir),/^pipi-recall-/);fs.rmSync(dataDir,{recursive:true,force:true});});
  async function request(route,body){
    const origin='http://127.0.0.1:'+app.server.address().port;
    const response=await fetch(origin+route,{method:body?'POST':'GET',headers:{Cookie:cookie||'',Origin:origin,'X-CSRF-Token':csrf||'','Content-Type':'application/json'},body:JSON.stringify(body)});
    const value=await response.json();assert.equal(response.status,200,JSON.stringify(value).slice(0,180));
    if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    if(value.csrfToken)csrf=value.csrfToken;
    return value;
  }
  const auth={password:'isolated-only-sample-123'},state=()=>JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json);
  await app.listen();await request('/api/setup',auth);
  const stored=state();
  for(const [id,rows] of [['only',[a]],['multi',[a,b]],['hand',[]]])MS.upsertCard(dataDir,stored,roleId,{id,content:'记忆'+id,sourceExcerpt:rows.map(x=>x.content).join(',')},{sourceMessages:rows});
  MS.applyProfileUpdates(dataDir,stored,roleId,[{section:'preferences',field:'物品',value:'蓝方块',messageIds:[a.id]}]);
  app.db.prepare('UPDATE app SET json=? WHERE id=1').run(JSON.stringify(stored));
  await request('/api/action',{type:'message.recall',payload:{id:a.id}});
  const readPrivateMessages=id=>readers.getRecentRoleMessages(id,'private-quotes');
  const recalled=readPrivateMessages(roleId).find(row=>row.id===a.id);
  assert.equal(recalled.sender,'system');assert.equal(recalled.meta.recalledBy,undefined);
  assert.equal(readers.getMessageSource(a.id).kind,'recalled');
  assert.throws(()=>require('../lib/engine/modules/life-moments.cjs').assertNoPrivateQuote({messages:[]},roleId,secret,readPrivateMessages),{code:'MOMENT_PRIVATE_QUOTE'});
  assert.equal(MS.getCard(dataDir,state(),roleId,'only'),null);
  const checkStored=()=>{
    const memory=state().engine.data.memory;
    assert.deepEqual(memory.revokedSources[roleId],{[a.id]:true});
    assert.deepEqual(memory.revokedCards[roleId],{only:true});
    assert.ok(!JSON.stringify(memory).includes(secret));
    const db=new (require('node:sqlite').DatabaseSync)(path.join(dataDir,'memory.sqlite'),{readOnly:true});
    try{
      const rows=db.prepare('SELECT id,source_json,source_excerpt FROM lm_memories WHERE role_id=? ORDER BY id').all(roleId);
      assert.deepEqual(rows.map(r=>r.id),['hand','multi']);
      assert.deepEqual(JSON.parse(rows[1].source_json).map(row=>row.id),[b.id]);
      assert.equal(rows[1].source_excerpt,'');
      assert.ok(!JSON.stringify(rows).includes(secret));
      assert.ok(!JSON.stringify(db.prepare('SELECT * FROM lm_profiles WHERE role_id=?').get(roleId)).includes('蓝方块'));
    }finally{db.close();}
  };
  checkStored();
  assert.deepEqual(MS.getCard(dataDir,state(),roleId,'multi').sourceMessageIds,[b.id]);
  assert.ok(!JSON.stringify(MS.readSource(dataDir,'multi')).includes(secret));
  await request('/api/action',{type:'conversation.clear',payload:require('./fixtures/action-drafts.cjs').conversation(await request('/api/state'),roleId)});
  checkStored();
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages WHERE role_id=?').get(roleId).n,0);
  await app.close();app=createApp(options);await app.listen();await request('/api/login',auth);
  checkStored();
  const result=await request('/api/engine/memory/state?roleId='+roleId);
  assert.deepEqual(result.cards.map(card=>card.id).sort(),['hand','multi']);
  assert.deepEqual(state().memories.map(card=>card.id).sort(),['hand','multi']);
  assert.equal(MS.getProfile(dataDir,state(),roleId).preferences['物品'],undefined);
  assert.ok(!JSON.stringify([state(),result]).includes(secret));
  // Reintroduce just the pre-recall, source-free mirror as a stale copy.
  // The persisted revocation must win even though the message no longer exists.
  const stale=state();
  stale.memories.push(stored.memories.find(m=>m.id==='only'));
  app.db.prepare('UPDATE app SET json=? WHERE id=1').run(JSON.stringify(stale));
  await app.close();app=createApp(options);await app.listen();await request('/api/login',auth);
  const reread=await request('/api/engine/memory/state?roleId='+roleId);
  assert.deepEqual(reread.cards.map(card=>card.id).sort(),['hand','multi']);
  await request('/api/action',{type:'conversation.clear',payload:require('./fixtures/action-drafts.cjs').conversation(await request('/api/state'),roleId)});
  assert.deepEqual(state().memories.map(card=>card.id).sort(),['hand','multi']);
  assert.equal(MS.upsertCard(dataDir,state(),roleId,{id:'late',content:secret},{sourceMessages:[a]}),null);
  assert.equal(MS.upsertCard(dataDir,state(),roleId,{id:'only',content:secret}),null);
  assert.equal(MS.upsertCard(dataDir,state(),roleId,{id:'multi',content:secret},{sourceMessages:[a,b]}),null);
  checkStored();
});

function localMemory(t,disk=true){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-boundaries-')),s=S.initial();
  t.after(()=>{MS.close(dataDir);assert.equal(path.dirname(dataDir),os.tmpdir());assert.match(path.basename(dataDir),/^pipi-boundaries-/);fs.rmSync(dataDir,{recursive:true,force:true});});
  if(disk)Object.defineProperty(s,Symbol.for('pipi.mediaDir'),{value:dataDir});
  S.apply(s,'role.save',{name:'甲'});const role=s.roles[0],roleId=role.id;
  const ctx={getState:()=>s,roleId,dataDir,mutate:fn=>({value:fn(s),state:s})};
  const extract=(memories,profileUpdates=[])=>Memory.extractForRole({...ctx,manual:true,modelApi:{call:async()=>({message:{content:JSON.stringify({memories,profileUpdates})}})}});
  const tool=(content,m)=>Memory.tools[0].execute('memorize_memory',{content},{...ctx,targetId:m.id});
  const restart=()=>{MS.close(dataDir);return JSON.parse(JSON.stringify(s));};
  return {dataDir,s,roleId,role,extract,tool,restart};
}
for(const via of ['自动提取','记忆工具','旧混合卡'])for(const op of ['撤回','勾选清空'])test('复审1 未锁手写卡保留 '+via+op,async t=>{
  const {dataDir,s,roleId,role,tool,extract,restart}=localMemory(t);
  const a=S.message(s,role,'user','我喜欢青苹果'),content='用户喜欢青苹果',old=via==='旧混合卡';
  MS.upsertCard(dataDir,s,roleId,{id:'hand',content,origin:'manual',locked:false,sourceExcerpt:old?a.content:''},{sourceMessages:old?[a]:[]});
  if(via==='自动提取')await extract([{content,sourceMessageIds:[a.id]}]);
  if(via==='记忆工具')assert.equal((await tool(content,a)).duplicate,true);
  assert.equal(MS.listCards(dataDir,s,roleId).length,1);
  if(op==='撤回')S.apply(s,'message.recall',{id:a.id});
  S.apply(s,'conversation.clear',{roleId,forgetMemories:op==='勾选清空'});
  const saved=restart(),hand=MS.getCard(dataDir,saved,roleId,'hand');
  assert.deepEqual([hand?.origin,hand?.content,hand?.locked,hand?.sourceMessageIds,hand?.sourceExcerpt],['manual',content,false,[],'']);
  assert.equal(MS.revokedCard(saved,roleId,'hand'),false);
  assert.deepEqual(MS.readSource(dataDir,'hand'),[]);assert.equal(saved.memories[0].content,content);
});
for(const disk of [false,true])for(const independent of [false,true])test('复审2 无引文字符串记忆整组依赖，独立佐证='+independent+' SQLite='+disk,async t=>{
  const {s,roleId,role,dataDir:dir,restart}=localMemory(t,disk);
  const dataDir=disk?dir:undefined,Life=require('../lib/engine/modules/life-moments.cjs');
  const a=S.message(s,role,'user',secret);S.message(s,role,'assistant','好的，收到啦');
  const ctx={dataDir,roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s})};
  const extract=(memories,profileUpdates=[])=>Memory.extractForRole({...ctx,manual:true,modelApi:{call:async()=>({message:{content:JSON.stringify({memories,profileUpdates})}})}});
  const [card]=await extract([secret],[{section:'preferences',field:'物件',value:'七层蓝方块'}]);
  assert.equal(card.content,secret);
  let independentId;
  if(independent){
    independentId=S.message(s,role,'user',secret).id;
    await extract([{content:secret,sourceMessageIds:[independentId]}]);
  }
  S.apply(s,'message.recall',{id:a.id});S.apply(s,'conversation.clear',{roleId});
  const saved=restart(),remaining=MS.getCard(dataDir,saved,roleId,card.id);
  const now=Date.UTC(2026,10,20,10);let optional;
  Life.saveRoleSettings(saved,roleId,{enabled:true,useMemory:true});
  await Life.runNow({...ctx,getState:()=>saved,mutate:fn=>({value:fn(saved),state:saved}),now,clock:()=>now,signal:new AbortController().signal,
    scheduleSnapshot:()=>({day:'2026-11-20',version:'v',phone:'free',mood:'平静',currentSlot:{activity:'阅读',startAt:now-60000,endAt:now+3600000}}),
    modelApi:{call:async(_s,req)=>{optional=JSON.parse(req.messages[1].content).optional;return {message:{content:'{"skip":true}'}};}}});
  assert.deepEqual([remaining?.sourceMessageIds||[],saved.memories.map(m=>m.id),optional.memory],[independent?[independentId]:[],independent?[card.id]:[],independent?[secret]:[]]);
  if(!independent)assert.ok(!MS.formatProfileText(MS.getProfile(dataDir,saved,roleId)).includes('七层蓝方块'));
});
for(const shape of ['object','null','broken'])test('复审11 旧备份来源异常可读可撤回且隔离未知卡 '+shape,t=>{
  const {s,roleId,role,dataDir,restart}=localMemory(t),a=S.message(s,role,'user',secret);
  for(const id of ['old','manual'])MS.upsertCard(dataDir,s,roleId,{id,origin:id==='manual'?'manual':'auto',content:id==='manual'?'手写事实':secret,sourceExcerpt:secret});
  const backup=MS.exportBackup(dataDir,s);
  for(const row of backup.cards)row.source_json=shape==='object'?JSON.stringify({id:a.id}):shape==='null'?'null':'{';
  const db=new (require('node:sqlite').DatabaseSync)(':memory:'),validated=MS.validateBackup(backup,s),detach=MS.attachBackup(db,dataDir);
  try{MS.restoreAttached(db,validated,s);}finally{detach();db.close();}
  assert.doesNotThrow(()=>S.apply(s,'message.recall',{id:a.id}));
  S.apply(s,'conversation.clear',{roleId});
  const saved=restart();
  assert.deepEqual(Memory.selectForPrompt(saved,roleId,'',{dataDir}).map(c=>c.id),['manual']);
  assert.equal(MS.getCard(dataDir,saved,roleId,'manual').content,'手写事实');
  assert.deepEqual(MS.readSource(dataDir,'manual'),[]);assert.ok(!JSON.stringify(saved.memories).includes(secret));
});

test('复审2 同一条来源被工具与无引文提取重复使用时，收到啦不成为独立证据',async t=>{
 const {s,roleId,role,dataDir,tool,extract}=localMemory(t);
 const a=S.message(s,role,'user',secret);await tool(secret,a);
 S.message(s,role,'assistant','收到啦');
 await extract([secret]);S.apply(s,'message.recall',{id:a.id});S.apply(s,'conversation.clear',{roleId});
 assert.deepEqual(MS.listCards(dataDir,s,roleId),[]);assert.deepEqual(s.memories,[]);
});

test('复审2 只带来源 ID 的卡保存和重启后仍按聊天来源处理',t=>{
 const {s,roleId,role,dataDir,restart}=localMemory(t);
 const a=S.message(s,role,'user',secret);
 MS.upsertCard(dataDir,s,roleId,{id:'linked',content:secret,sourceMessageIds:[a.id]});
 restart();
 const stored=MS.getCard(dataDir,s,roleId,'linked');
 S.apply(s,'message.recall',{id:a.id});S.apply(s,'conversation.clear',{roleId});
 assert.deepEqual([stored.origin,stored.sourceMessageIds,MS.getCard(dataDir,restart(),roleId,'linked')],['auto',[a.id],null]);
});

for(const later of [false,true])test('勾选清空含自动锁、画像、向量、镜像、游标与迟到任务，空聊补清='+later,async t=>{
  const {s,dataDir:d,roleId:id,role,restart}=localMemory(t);
  const a=S.message(s,role,'user','这条消息会被清空');
  const insert=(key,origin,lockSource,locked=!!lockSource)=>MS.upsertCard(d,s,id,{id:key,content:'卡片'+key,origin,locked,lockSource,sourceExcerpt:a.content},{sourceMessages:[a],vector:[1,0]});
  insert('hand','manual');insert('import','livingmemory_import');insert('legacy','auto',undefined,true);
  insert('locked','tool','manual');insert('auto','auto','auto');
  for(let i=0;i<55;i++)insert('derived'+i,'auto');
  MS.saveProfile(d,s,id,{basic:{旧资料:'保留旧值'}});
  MS.saveProfile(d,s,id,{basic:{旧资料:'保留旧值',手写:'保留填写'}},Date.now(),true);
  MS.applyProfileUpdates(d,s,id,[{section:'status',field:'近况',value:'清掉',messageIds:[a.id]}]);
  const pending=Promise.withResolvers();
  const late=Memory.extractForRole({getState:()=>s,mutate:fn=>fn(s),roleId:id,dataDir:d,manual:true,modelApi:{call:()=>pending.promise}});
  if(later)S.apply(s,'conversation.clear',{roleId:id});
  s.engine.data.memory.cursors={[id]:{messageId:a.id,failedRanges:[{ids:[a.id]}]}};
  S.apply(s,'conversation.clear',{roleId:id,forgetMemories:true});
  pending.resolve({message:{content:JSON.stringify({memories:['迟到卡片'],profileUpdates:[{section:'basic',field:'迟到',value:'迟到画像'}]})}});
  assert.deepEqual(await late,[]);
  const saved=restart(),cards=MS.listCards(d,saved,id,{status:'all'});
  assert.deepEqual(cards.map(c=>c.id).sort(),['hand','import','legacy','locked']);
  for(const c of cards){assert.deepEqual(c.sourceMessageIds,[]);assert.equal(c.sourceExcerpt,'');}
  assert.deepEqual(saved.memories.map(c=>c.id).sort(),['hand','import','legacy','locked']);
  assert.deepEqual(MS.getVectors(d,saved,['derived0','auto']),{});
  const p=MS.getProfile(d,saved,id);
  assert.deepEqual(p.basic,{旧资料:'保留旧值',手写:'保留填写'});assert.deepEqual(p.status,{});
  assert.equal(saved.engine.data.memory.cursors[id],undefined);
  assert.ok(saved.engine.data.memory.historyRevisions[id]>0);
});

test('遗忘遮蔽旧摘要、嵌套摘录、提炼、朋友圈指令与最终发圈，恢复只撤销对应标记',async t=>{
  const {s,dataDir:d,roleId:id,role}=localMemory(t),Life=require('../lib/engine/modules/life-moments.cjs');
  const topic='琥珀哨兵Z17';
  const safe=S.message(s,role,'user','今天读了一本散文');
  for(let i=0;i<7;i++)S.message(s,role,'user',i%2?'不要再提'+topic:'请忘掉'+topic);
  S.message(s,role,'user','我喜欢'+topic);
  MS.upsertCard(d,s,id,{id:'secret',content:'用户喜欢'+topic,origin:'auto'});
  MS.upsertCard(d,s,id,{id:'other',content:'普通归档',origin:'manual'},{sourceMessages:[{id:'nested',meta:{quote:{content:topic}}}]});
  MS.setCardStatus(d,s,id,'other',{status:'archived'});
  s.engine.summaries[id]={text:'经常聊起'+topic+'。还有一次去散步。'};
  MS.setCardStatus(d,s,id,'secret',{status:'forgotten'});
  assert.equal(s.engine.summaries[id].text,'还有一次去散步。');
  const exported=MS.exportLivingMemoryJson(d,s,id);
  assert.equal(exported.memory_count,1);assert.match(JSON.stringify(exported),/普通归档/);
  assert.ok(!JSON.stringify(exported).includes(topic));
  const now=Date.now(),ctx={roleId:id,dataDir:d,now,clock:()=>now,getState:()=>s,mutate:fn=>({value:fn(s),state:s})};
  let input;
  await Memory.extractForRole({...ctx,now:()=>now,manual:true,modelApi:{call:async(_,req)=>{
    input=JSON.stringify(req.messages);return {message:{content:JSON.stringify({memories:['用户喜欢'+topic]})}};
  }}});
  assert.ok(input.includes(safe.content)&&!input.includes(topic));
  Life.saveRoleSettings(s,id,{enabled:true,useChat:true,useMemory:true,dailyMax:1});
  let modelInput;
  const result=await Life.runNow({...ctx,scheduleSnapshot:()=>({day:'2026-12-19',version:'v',phone:'free',currentSlot:{startAt:now,endAt:now+600000,activity:'散步'}}),
    modelApi:{call:async(_,req)=>{modelInput=JSON.stringify(req.messages);return {parsed:{skip:false,text:'散步时想到'+topic}};}}});
  assert.ok(modelInput.includes(safe.content)&&!modelInput.includes(topic));
  assert.equal(result.status,'cancelled');assert.equal(s.moments.length,0);
  MS.setCardStatus(d,s,id,'secret',{status:'active'});
  assert.equal(Memory.forgottenRedactor(s,id,d)(topic),topic);
  assert.ok(MS.exportLivingMemoryJson(d,s,id).memories.some(c=>c.original_id==='secret'));
});

test('聊天与引用不泄露已遗忘的局部关键词，旧摘要整段命中时停用，原始聊天不改',async t=>{
  const {s,dataDir,roleId,role}=localMemory(t),topic='夜航哨兵734';
  const msg=S.message(s,role,'user','上周去过'+topic);
  const target=S.message(s,role,'user','聊点别的','text',{status:'pending',meta:{quote:S.quote(s,roleId,msg.id)}});
  s.engine.summaries[roleId]={text:'从前讨论过'+topic,coveredMessageId:msg.id};
  MS.upsertCard(dataDir,s,roleId,{id:'hidden',content:'用户上周去过'+topic,origin:'auto'});
  MS.setCardStatus(dataDir,s,roleId,'hidden',{status:'forgotten',term:topic});
  assert.equal(s.engine.summaries[roleId],undefined);
  let sent;
  const model={id:'m',sourceId:'p',model:'chat',capabilities:['text'],maxContextTokens:32000};
  await require('../lib/engine/pipeline.cjs').run({roleId,dataDir,targetId:target.id,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),
    modelApi:{resolve:()=>model,async call(_,r){
      sent=JSON.stringify(await r.prepareMessages(model,r.messages));
      return {model,message:{content:'去公园散步吧。'}};
    }}});
  assert.ok(sent.includes('聊点别的')&&!sent.includes(topic));
  assert.ok(target.meta.quote.content.includes(topic));
});

async function chatEndpoint(t,s,first){
  const requests=[],server=require('node:http').createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    requests.push(Buffer.concat(chunks).toString('utf8'));
    res.writeHead(200,{'Content-Type':'application/json'});
    const message=(typeof first==='function'?first(requests.length):requests.length===1?first:null)||{role:'assistant',content:'今天去散步吧。'};
    res.end(JSON.stringify({choices:[{message}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(async()=>{
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;
  });
  t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:32000,source:'manual'}));
  s.settings.ai={sources:[{id:'local',name:'隔离',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'fake'}],
    models:[{id:'m',sourceId:'local',model:'chat',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:32000,extraBody:{}}],
    assign:{chat:'m',chatFallbacks:[]}};
  return requests;
}

for(const enabled of [true,false])test('遗忘和显式恢复：历史语音、正文、工具结果整包过滤，记忆开关='+enabled,async t=>{
  const {s,dataDir,roleId,role}=localMemory(t),H=require('../lib/engine/tool-history.cjs'),E=require('../lib/engine/execution.cjs');
  const requests=await chatEndpoint(t,s);
  require('../lib/engine/registry.cjs').apply(s,'memory',{enabled});
  const topic='海边落日',text='用户的暗号是'+topic+'。';
  const row=S.message(s,role,'user','我的暗号是'+topic),run=E.start(s,{id:S.id(),roleId});run.status='completed';
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const index=H.begin(s,roleId,row.id,run.id,{role:'assistant',content:text,tool_calls:[
    call('voice','send_voice',{text}),call('result','test_action',{}),call('safe','test_action',{label:'保留的参数'})
  ]});
  for(const id of ['voice','result','safe'])H.result(s,row.id,index,{role:'tool',tool_call_id:id,
    content:JSON.stringify(id==='result'?{nested:[{text}]}:{ok:true})});
  S.message(s,role,'assistant',text);
  const target=S.message(s,role,'user','我们聊点别的吧');
  MS.upsertCard(dataDir,s,roleId,{id:'secret',content:'用户的暗号是海边落日',origin:'auto'},{sourceMessages:[row]});
  MS.setCardStatus(dataDir,s,roleId,'secret',{status:'forgotten'});
  const stored=structuredClone(s.engine.data.execution.history);
  const send=async()=>{
    await require('../lib/engine/pipeline.cjs').run({dataDir,roleId,targetId:target.id,getState:()=>s,mutate:fn=>({value:fn(s),state:s})});
    const body=JSON.parse(requests.at(-1)),calls=body.messages.flatMap(m=>m.tool_calls||[]),results=body.messages.filter(m=>m.role==='tool');
    assert.deepEqual(results.map(r=>r.tool_call_id),calls.map(c=>c.id));
    assert.ok(body.messages.every(m=>m.role!=='assistant'||m.content||m.tool_calls?.length));
    assert.deepEqual(s.engine.data.execution.history,stored);
    return {body,calls,results};
  };
  const hidden=await send();
  assert.equal(requests.length,1);assert.doesNotMatch(requests[0],/海边落日/);
  assert.doesNotMatch(JSON.stringify(hidden.body),/海边落日/);
  assert.deepEqual(hidden.calls.map(c=>c.id),['safe']);assert.match(JSON.stringify(hidden.body),/保留的参数/);
  MS.setCardStatus(dataDir,s,roleId,'secret',{status:'active'});
  const restored=await send();
  assert.equal(requests.length,2);
  assert.deepEqual(restored.calls.map(c=>c.id),['voice','result','safe']);
  assert.equal(JSON.parse(restored.calls[0].function.arguments).text,text);
  assert.equal(JSON.parse(restored.results[1].content).nested[0].text,text);
  assert.ok(restored.body.messages.some(m=>m.role==='user'&&m.content.includes(row.content)));
  assert.ok(restored.body.messages.some(m=>m.role==='assistant'&&m.content===text));
});

test('助手第二人称复述：聊天遗忘当轮、开关两轮与归档恢复两轮逐包核对',async t=>{
  const {s,dataDir,roleId,role}=localMemory(t),R=require('../lib/engine/registry.cjs');
  const P=require('../lib/engine/pipeline.cjs'),E=require('../lib/engine/execution.cjs');
  const topic='海边落日',text='你的暗号是'+topic+'。',third='小明的暗号是'+topic+'。';
  const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const calls=[call('voice','send_voice',{text}),call('nested','test_action',{label:'回执'}),
    call('safe','test_action',{label:'散步'})];
  const requests=await chatEndpoint(t,s,n=>n===1?{role:'assistant',content:text,tool_calls:calls}:
    n===3?{role:'assistant',content:null,tool_calls:[call('forget','forget_memory',{keyword:topic})]}:null);
  const tools=['send_voice','test_action'].map(name=>({type:'function',function:{name,parameters:{type:'object'}}}));
  t.mock.method(R.get('voice'),'canSend',()=>true);
  t.mock.method(require('../lib/providers.cjs'),'speak',async()=> 'data:audio/wav;base64,'+
    fs.readFileSync(require.resolve('../lib/engine/assets/model-test.wav')).toString('base64'));
  const opts={dataDir,roleId,getState:()=>s,mutate:fn=>({value:fn(s),state:s}),tools};
  R.apply(s,'memory',{enabled:true});
  const row=S.message(s,role,'user','我的暗号是'+topic,'text',{status:'pending'});
  const run=E.start(s,{id:S.id(),roleId});run.targetId=row.id;
  const safe={ok:true,nested:[{text:'去公园散步'}]};
  await P.run({...opts,targetId:row.id,executionId:run.id,
    executeTool:(name,args,ctx)=>E.execute(name,args,{...ctx,executionId:run.id},(n,a,c)=>
      n==='send_voice'?require('../lib/engine/actions.cjs').execute(n,a,{...c,settings:R.values(s,'actions')}):
        a.label==='回执'?{nested:[{text}]}:safe)});
  row.status='sent';run.status='completed';
  const voice=s.messages.find(m=>m.type==='voice'&&m.sender==='assistant');
  assert.equal(voice?.meta.transcript,text);
  const stored=structuredClone(s.engine.data.execution.history);
  const block=stored[row.id].blocks[0];
  assert.deepEqual(block.assistant.tool_calls,calls);
  assert.equal(JSON.parse(block.results[0].content).delivered,'voice');
  assert.equal(JSON.parse(block.results[1].content).nested[0].text,text);
  const content='用户的暗号是'+topic;
  MS.upsertCard(dataDir,s,roleId,{id:'secret',content,origin:'auto'},{sourceMessages:[row]});
  assert.deepEqual(MS.getCard(dataDir,s,roleId,'secret').sourceMessageIds,[row.id]);
  S.message(s,role,'assistant',third);
  async function send(command,enabled,forget=false){
    R.apply(s,'memory',{enabled});
    const target=S.message(s,role,'user',command,'text',{status:'pending'}),before=requests.length;
    const answer=await P.run({...opts,targetId:target.id,
      tools:forget?[...tools,...R.tools(s,role,{capabilities:['text','tool_use']}).filter(t=>t.function.name==='forget_memory')]:tools,
      executeTool:R.executeTool});
    target.status='sent';S.message(s,role,'assistant',answer);
    assert.equal(requests.length,before+(forget?2:1));
    if(forget)assert.ok(requests[before].includes(command));
    const {messages}=JSON.parse(requests.at(-1));
    const sent=messages.flatMap(m=>m.tool_calls||[]),results=messages.filter(m=>m.role==='tool');
    assert.deepEqual(results.map(r=>r.tool_call_id),sent.map(c=>c.id));
    for(const [i,m] of messages.entries()){
      if(m.role==='assistant')assert.ok(m.content||m.tool_calls?.length);
      for(const [j,c] of (m.tool_calls||[]).entries())assert.equal(messages[i+1+j]?.tool_call_id,c.id);
    }
    if(forget){
      assert.equal(sent.at(-1).function.name,'forget_memory');
      assert.deepEqual(JSON.parse(sent.pop().function.arguments),{});
      assert.equal(JSON.parse(results.pop().content).forgotten,true);
    }
    assert.deepEqual(sent.at(-1),calls.at(-1));
    assert.deepEqual(JSON.parse(results.at(-1).content),safe);
    assert.ok(messages.some(m=>m.role==='assistant'&&m.content===third));
    assert.deepEqual(s.engine.data.execution.history,stored);
    return {messages,sent,results};
  }
  const hidden=[await send('忘掉'+topic,true,true),await send('换个话题',true),await send('换个话题',false)];
  const marker=()=>s.engine.data.memory.forgetMarkers[roleId][MS.factHash(content)];
  assert.deepEqual(marker(),{active:true,content,term:topic,version:1});
  assert.equal(MS.getCard(dataDir,s,roleId,'secret').status,'forgotten');
  assert.deepEqual(hidden.map(({messages,sent,results})=>[
    sent.filter(c=>c.function.arguments.includes(topic)).length,
    results.filter(r=>r.content.includes(topic)).length,
    messages.filter(m=>m.role==='assistant'&&m.content?.includes(text)).length
  ]),[[0,0,0],[0,0,0],[0,0,0]]);
  for(const {messages,sent} of hidden){
    assert.deepEqual(sent,[calls.at(-1)]);
    assert.ok(!JSON.stringify(messages).replaceAll(third,'').includes(topic));
  }
  const archived=MS.listCards(dataDir,s,roleId,{status:'archived'});
  assert.deepEqual(archived.map(c=>c.id),['secret']);
  MS.setCardStatus(dataDir,s,roleId,archived[0].id,{status:'active'});
  assert.deepEqual(marker(),{active:false,content,version:2});
  for(const enabled of [true,false]){
    const {messages,sent,results}=await send('换个话题',enabled);
    assert.deepEqual(sent,calls);
    assert.equal(JSON.parse(results[0].content).ok,true);
    assert.equal(JSON.parse(results[1].content).nested[0].text,text);
    assert.ok(messages.some(m=>m.role==='assistant'&&m.content===text));
    assert.ok(messages.some(m=>m.role==='assistant'&&m.content===text+'（语音）'));
    assert.ok(messages.some(m=>m.role==='user'&&m.content.includes(row.content)));
  }
});

test('朋友圈只核对此好友的记忆，独立库优先于旧副本，旧版独有的敏感值也不能公开',t=>{
  const {s,roleId,dataDir}=localMemory(t),Life=require('../lib/engine/modules/life-moments.cjs');
  S.apply(s,'role.save',{name:'乙'});
  const other=s.roles.find(r=>r.id!==roleId);
  MS.upsertCard(dataDir,s,roleId,{id:'saved',content:'密码是RoseLamp@7',origin:'manual'});
  MS.upsertCard(dataDir,s,other.id,{id:'another',content:'密码是GreenCloud#3',origin:'manual'});
  const legacy=[{id:'saved',roleId,content:'密码是StaleSun@3'},{id:'old',roleId,content:'验证码是3812'}];
  const sparse={...s,memories:legacy,messages:[]};
  const check=value=>Life.assertNoPrivateQuote(sparse,roleId,value,()=>[],dataDir);
  for(const value of ['RoseLamp@7','3812'])assert.throws(()=>check(value),{code:'MOMENT_PRIVATE_QUOTE'});
  for(const value of ['StaleSun@3','GreenCloud#3','今天一起去公园'])assert.doesNotThrow(()=>check(value));
  assert.equal(MS.getCard(dataDir,s,roleId,'saved').content,'密码是RoseLamp@7');
  assert.equal(legacy.length,2);
});
for(const protectedFact of [false,true])test('记忆提炼按原说话者过滤复述，发圈背景保留其他人的普通事实并排除暗号 '+protectedFact,async t=>{
  const {s,dataDir,roleId,role}=localMemory(t),Life=require('../lib/engine/modules/life-moments.cjs');
  const fact=protectedFact?'的暗号是海边落日':'喜欢海边落日';
  const own='我'+fact+'。',other='小明'+fact+'。',hidden='你'+fact+'。';
  const row=S.message(s,role,'user',own);
  for(const text of [own,other,hidden])S.message(s,role,'assistant',text);
  MS.upsertCard(dataDir,s,roleId,{id:'secret',content:'用户'+fact,origin:'auto'},{sourceMessages:[row]});
  MS.setCardStatus(dataDir,s,roleId,'secret',{status:'forgotten',term:'海边落日'});
  const now=Date.now(),ctx={roleId,dataDir,clock:()=>now,getState:()=>s,mutate:fn=>({value:fn(s),state:s})};
  let input;
  await Memory.extractForRole({...ctx,now:()=>now,manual:true,modelApi:{call:async(_,req)=>{
    input=req.messages.at(-1).content;return {parsed:{memories:[],profileUpdates:[]}};
  }}});
  assert.ok(input.includes(own)&&input.includes(other)&&!input.includes(hidden));
  assert.equal(input.split(own).length,2);
  Life.saveRoleSettings(s,roleId,{enabled:true,useChat:true,useMemory:false,dailyMax:1});
  let chat;
  await Life.runNow({...ctx,now,scheduleSnapshot:()=>({day:'2026-12-19',version:'v',phone:'free',currentSlot:{startAt:now,endAt:now+600000,activity:'散步'}}),
    modelApi:{call:async(_,req)=>{chat=JSON.parse(req.messages.at(-1).content).optional.chat;return {parsed:{skip:true}};}}});
  assert.deepEqual(chat,protectedFact?[]:[own,other].map(text=>({speaker:'assistant',text})));
});

test('发圈决定生成期间遗忘会撤销旧草稿，迟到结果不能发布',async t=>{
  const {s,dataDir,roleId,role}=localMemory(t),Life=require('../lib/engine/modules/life-moments.cjs');
  const now=Date.now();
  S.message(s,role,'user','今天聊了玉兰花');
  MS.upsertCard(dataDir,s,roleId,{id:'pending',content:'用户喜欢玉兰花'});
  Life.saveRoleSettings(s,roleId,{enabled:true,useChat:true,useMemory:false,dailyMax:1});
  const ctx={roleId,dataDir,now,clock:()=>now,getState:()=>s,mutate:fn=>({value:fn(s),state:s})};
  const result=await Life.runNow({...ctx,scheduleSnapshot:()=>({day:'2026-12-19',version:'v',phone:'free',currentSlot:{startAt:now,endAt:now+600000,activity:'散步'}}),
    modelApi:{call:async()=>{
      MS.setCardStatus(dataDir,s,roleId,'pending',{status:'forgotten'});
      return {parsed:{skip:false,text:'路边有一棵玉兰花。'}};
    }}});
  assert.equal(result.status,'cancelled');assert.equal(s.moments.length,0);
  assert.ok(!JSON.stringify(s.engine.data.lifeMoments.records).includes('玉兰花'));
});
