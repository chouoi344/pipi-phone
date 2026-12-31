// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const P=require('../lib/engine/pipeline.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const M=R.get('memory'),Store=require('../lib/engine/memory-store.cjs'),History=require('../lib/engine/summary-history.cjs');
const at=Date.parse('2026-12-15T12:00:00Z');
const config={id:'local',model:'a3',sourceId:'fixture',maxContextTokens:128000,capabilities:['text']};
function fixture(){
  const state=S.initial();
  S.apply(state,'role.save',{name:'历史验收',outreachEnabled:false,momentsAutoEnabled:false});
  const role=state.roles[0],roleId=role.id;
  state.settings.timezone='UTC';
  R.ensure(state);R.apply(state,'schedule',{enabled:false});
  R.apply(state,'memory',{enabled:true,autoExtract:true,useEmbedding:false,enableDecay:false,extractEveryRounds:6});
  R.apply(state,'compression',{strategy:'summary',maxTurns:5});
  const add=(content,sender='user',extra={})=>S.message(state,role,sender,content,'text',{createdAt:at-3*86400000+state.messages.length,...extra});
  function pair(i){return [add('旧问'+i+'号'),add('旧答'+i+'号','assistant')];}
  return {state,role,add,pair,roleId,getState:()=>state,mutate:fn=>({value:fn(state)}),now:()=>at};
}
// The real server owns SQL pagination, metadata mutations and cursor persistence.
async function disk(t,f,modelApi){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-a3-'));
  let app,readers,runtime;
  async function restart(){
    if(app)await app.close();
    const create=Runtime.create;
    try{
      Runtime.create=options=>{readers=options;runtime=create(modelApi?{...options,modelApi}:options);return runtime;};
      app=require('../server.cjs').createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>f.state});
    }finally{Runtime.create=create;}
    await app.listen();
  }
  t.after(async()=>{
    await app?.close();Store.close(dataDir);
    assert.equal(path.dirname(dataDir),os.tmpdir());fs.rmSync(dataDir,{recursive:true,force:true});
  });
  await restart();
  return {get db(){return {...readers,roleId:f.roleId,now:()=>at};},get runtime(){return runtime;},restart};
}
async function chat(opts,{answer=()=>'整理了早期的行程。',candidate=config,dispatch,...extras}={}){
  const sent=[],summaries=[],stamps=[];
  const modelApi={resolve:()=>candidate,call:async(s,req)=>{
    const send=async(c=candidate)=>{
      const messages=await req.prepareMessages(c,req.messages);
      req.beforeRequest();
      (req.purpose==='compress'?summaries:sent).push(structuredClone(messages));
      return messages;
    };
    const content=req.purpose==='compress'?await answer(await send()):dispatch?await dispatch(send,req):(await send(),'收到。');
    return {message:typeof content==='string'?{content}:content,model:candidate,modelId:candidate.id};
  }};
  await P.run({...opts,modelApi,onMemoryRead:s=>stamps.push(s),...extras});
  return {sent,summaries,stamps};
}
function reflect(opts,reply=()=>({}),manual=true){
  const initialState=opts.readMemoryContext?.(opts.roleId);
  return M.extractForRole({...opts,manual,initialState,modelApi:{call:async(_,req)=>{
    req.beforeRequest();
    const result=await reply(req.messages[1].content,req.messages[0].content);
    return {message:{content:JSON.stringify({memories:[],profileUpdates:[],...result})}};
  }}});
}
const sourceIds=prompt=>[...prompt.split('近期对话：').at(-1).matchAll(/\[消息ID：([^\]]+)\]/g)].map(m=>m[1]);
const fact='用户最喜欢的饮料叫紫桃冰沙';
for(const action of ['delete','forgotten'])test('F-10 '+action+' 保留原话和锚点，重启后只在明确遗忘时屏蔽普通事实摘要',async t=>{
  const f=fixture(),id=f.roleId,old=f.add(fact);
  f.state.engine.summaries[id]={text:fact+'。用户喜欢绿茶。',coveredMessageId:old.id,coveredUntil:old.createdAt,updatedAt:at};
  f.add('还记得我的饮料吗？','user',{status:'pending'});
  const app=await disk(t,f),{dataDir,mutate}=app.db;
  mutate(s=>{
    Store.upsertCard(dataDir,s,id,{id:'drink',content:fact},{sourceMessages:[old]});
    Store.applyProfileUpdates(dataDir,s,id,[{section:'preferences',field:'饮料',value:'紫桃冰沙',memoryIds:['drink'],messageIds:[old.id]}]);
    assert.match(Store.formatProfileText(Store.getProfile(dataDir,s,id)),/紫桃冰沙/);
    if(action==='delete')assert.equal(Store.deleteCard(dataDir,s,id,'drink'),true);
    else Store.setCardStatus(dataDir,s,id,'drink',{status:'forgotten'});
  },{messages:false});
  for(const restart of [false,true]){
    if(restart)await app.restart();
    const s=app.db.getState(),summary=s.engine.summaries[id];
    assert.equal(summary.coveredMessageId,old.id);assert.match(summary.text,/绿茶/);
    assert.equal(s.messages[0].content,fact);
    assert.equal(Store.listCards(dataDir,s,id).length,0);
    assert.equal(Store.getCard(dataDir,s,id,'drink')?.status,action==='delete'?undefined:'forgotten');
    assert.doesNotMatch(Store.formatProfileText(Store.getProfile(dataDir,s,id)),/紫桃冰沙/);
    const {sent}=await chat(app.db);
    assert.equal(JSON.stringify(sent).includes('紫桃冰沙'),action==='delete');
    assert.match(JSON.stringify(sent),/绿茶/);
  }
});
test('F-10 删除卡片保留摘要中的暗号及独立画像，去除直接引用且旧卡不回填',async()=>{
  const f=fixture(),{state:s,roleId:id}=f,content='双方的暗号是青鸟77';
  const old=f.add('暗号是“青鸟77”');
  const card=Store.upsertCard(null,s,id,{content},{sourceMessages:[old]});
  const kept=Store.upsertCard(null,s,id,{content:'用户喜欢徒步'});
  const summary='原话中的约定：暗号“青鸟77”、航班号“QA550”';
  s.engine.summaries[id]={text:summary,coveredUntil:old.createdAt,coveredMessageId:old.id,updatedAt:at};
  Store.applyProfileUpdates(null,s,id,[
    {section:'basic',field:'暗号',value:'青鸟77'},
    {section:'basic',field:'直接引用',value:'仅依赖本卡',memoryIds:[card.id]},
    {section:'basic',field:'共同引用',value:'另有记录',memoryIds:[card.id,kept.id]}
  ]);
  assert.equal(Store.deleteCard(null,s,id,card.id),true);
  const profile=M.profileForAI(null,s,id);
  assert.deepEqual(profile.basic,{暗号:'青鸟77',共同引用:'另有记录'});
  assert.deepEqual(profile.sources.find(x=>x.field==='共同引用').memoryIds,[kept.id]);
  assert.ok(!profile.sources.some(x=>x.memoryIds.includes(card.id)));
  assert.equal(s.engine.summaries[id].text,summary);
  f.add('之前约定的暗号是什么？','user',{status:'pending'});
  assert.match((await chat(f)).sent[0][0].content,/暗号“青鸟77”/);
  assert.deepEqual(await reflect(f,()=>({memories:[content]})),[]);
});
for(const strategy of ['summary','truncate'])for(const useTool of [false,true])test('F-10 遗忘只在工具成功后对历史、引用和重启生效 '+strategy+(useTool?' 工具调用':' 纯文字'),async t=>{
  const f=fixture(),{state:s,roleId:id}=f;
  R.apply(s,'compression',{strategy,maxTurns:20});
  S.apply(s,'worldbook.save',{name:'饮料',scope:'global',entries:[
    {title:'常点的饮料',keys:['紫桃冰沙'],content:'杯底印有一只银色海豚'}
  ]});
  const old=f.add('我最喜欢的饮料是紫桃冰沙，周六去郊游。');
  f.add('好。','assistant');
  const app=await disk(t,f),{dataDir,mutate}=app.db;
  mutate(st=>Store.upsertCard(dataDir,st,id,{id:'old',content:fact},{sourceMessages:[old]}),{messages:false});
  const target=mutate(st=>S.message(st,S.role(st,id),'user','请忘掉紫桃冰沙','text',{status:'pending',meta:{quote:{sender:'user',type:'text',content:fact}}})).value;
  const candidate=useTool?{...config,capabilities:['text','tool_use']}:config;
  let calls=0;
  const {sent}=await chat(app.db,{targetId:target.id,candidate,
    tools:useTool?R.tools(app.db.getState(),f.role,candidate):[],executeTool:R.executeTool,
    dispatch:async send=>{
      await send();calls++;
      if(useTool&&calls===1)return {role:'assistant',content:null,tool_calls:[
        {id:'forget-old',type:'function',function:{name:'forget_memory',arguments:JSON.stringify({keyword:'紫桃冰沙'})}}
      ]};
      return '知道了。';
    }});
  assert.equal(sent.length,useTool?2:1);
  assert.match(JSON.stringify(sent[0]),/请忘掉紫桃冰沙/);
  assert.match(JSON.stringify(sent[0]),/银色海豚/);
  assert.doesNotMatch(JSON.stringify(sent[0]),/已按对方要求忘掉/);
  assert.match(JSON.stringify(sent[0]),/周六去郊游/);
  if(useTool){
    assert.equal(JSON.parse(sent[1].at(-1).content).forgotten,true);
    assert.doesNotMatch(JSON.stringify(sent[1]),/紫桃冰沙|银色海豚/);
    assert.match(JSON.stringify(sent[1]),/周六去郊游/);
  }
  app.db.mutate(st=>{
    st.messages.at(-1).status='sent';
    S.message(st,S.role(st,id),'assistant','知道了。');
  });
  await app.restart();
  app.db.mutate(st=>S.message(st,S.role(st,id),'user','还记得我的饮料吗？','text',{status:'pending'}));
  const st=app.db.getState();
  assert.equal(st.messages[0].content,old.content);
  assert.equal(st.messages.find(m=>m.id===target.id).meta.quote.content,fact);
  assert.equal(Store.getCard(dataDir,st,id,'old').status,useTool?'forgotten':'active');
  const later=JSON.stringify((await chat(app.db,{targetId:st.messages.at(-1).id})).sent);
  assert.equal(later.includes('紫桃冰沙'),!useTool);
  assert.equal(later.includes('银色海豚'),!useTool);
});
test('SQLite 聊天全程先送原话，工具成功后才停用卡，重试同一调用只处理一次，重启后继续遮盖',async t=>{
  const f=fixture(),{state,roleId}=f,sent=[],statuses=[];
  for(const name of ['waiting','schedule','segments'])R.apply(state,name,{enabled:false});
  R.apply(state,'memory',{enabled:true,autoExtract:false,useEmbedding:false,enableDecay:false});
  const candidate={...config,capabilities:['text','tool_use']};
  const status=()=>Store.getCard(app.db.dataDir,app.db.getState(),roleId,'drink').status;
  const app=await disk(t,f,{resolve:()=>candidate,call:async(s,req)=>{
    const wire=await req.prepareMessages(candidate,req.messages);req.beforeRequest?.();
    sent.push(structuredClone(wire));statuses.push(status());
    const message=sent.length===2||sent.length===3
      ?{role:'assistant',content:null,tool_calls:[{id:'remove-'+sent.length,type:'function',function:{name:'forget_memory',arguments:JSON.stringify({keyword:'紫桃冰沙'})}}]}
      :{role:'assistant',content:'我在听。'};
    return {message,model:candidate,modelId:candidate.id};
  }});
  app.db.mutate(st=>Store.upsertCard(app.db.dataDir,st,roleId,{content:fact,id:'drink'}),{messages:false});
  async function send(text){
    const row=app.db.mutate(st=>S.message(st,S.role(st,roleId),'user',text,'text',{status:'pending'})).value;
    app.runtime.enqueue(roleId,row.id);
    const deadline=Date.now()+6000;
    while(app.runtime.isBusy(roleId)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
    const saved=app.db.getRoleMessage(roleId,row.id);
    assert.equal(saved.status,'sent',saved.error);
    assert.equal(saved.content,text);
  }
  await send('请忘掉紫桃冰沙。');
  assert.equal(status(),'active');assert.equal(sent.length,1);
  assert.match(JSON.stringify(sent[0]),/请忘掉紫桃冰沙/);
  await send('那款饮料从记忆里去掉吧。');
  assert.deepEqual(statuses,['active','active','forgotten','forgotten']);
  assert.match(JSON.stringify(sent[1]),/那款饮料从记忆里去掉吧/);
  assert.equal(JSON.parse(sent[2].at(-1).content).forgotten,true);
  assert.equal(app.db.getState().engine.data.memory.forgetRevisions[roleId],1);
  assert.doesNotMatch(JSON.stringify(sent.slice(2)),/紫桃冰沙/);
  await app.restart();
  await send('继续聊吧。');
  assert.equal(status(),'forgotten');
  assert.equal(sent.length,5);
  assert.doesNotMatch(JSON.stringify(sent.at(-1)),/紫桃冰沙/);
});
test('试聊预览与真实请求按同一份遗忘记录匹配世界书，不改动原消息或其他好友',async t=>{
  const f=fixture(),{state:s,roleId:id,role}=f;
  S.apply(s,'role.save',{name:'另一位朋友'});
  const other=s.roles.find(r=>r.id!==id);
  S.apply(s,'worldbook.save',{name:'街坊',scope:'global',entries:[
    {title:'老巷',keys:['栀子巷'],content:'巷口有蓝色门帘的小茶馆'},
    {title:'公园',keys:['风铃公园'],content:'园内有白色秋千'}
  ]});
  const line='我住在栀子巷';
  S.message(s,role,'user','[语音]','voice',{meta:{transcript:line}});
  S.message(s,role,'user','风铃公园怎么样','text',{meta:{quote:{type:'text',sender:'user',content:line}}});
  S.message(s,other,'user',line);
  const app=await disk(t,f),{dataDir,mutate}=app.db;
  mutate(st=>{
    const card=Store.upsertCard(dataDir,st,id,{content:'用户住在栀子巷'});
    Store.setCardStatus(dataDir,st,id,card.id,{status:'forgotten',term:'栀子巷'});
  },{messages:false});
  await app.restart();
  const snapshot=app.db.getState(),original=structuredClone(snapshot.messages);
  const parkId=snapshot.worldbooks[0].entries.find(e=>e.title==='公园').id;
  for(const text of ['继续聊',line]){
    const preview=await P.previewWorldbook(snapshot,id,text,dataDir);
    assert.deepEqual(preview.selected.map(entry=>entry.id),[parkId]);
  }
  assert.equal((await P.previewWorldbook(snapshot,other.id,'继续聊',dataDir)).counts.selected,1);
  assert.deepEqual(snapshot.messages,original);
  const target=app.db.mutate(st=>S.message(st,S.role(st,id),'user','继续聊','text',{status:'pending'})).value;
  const {sent}=await chat(app.db,{targetId:target.id});
  assert.equal(sent.length,1);
  assert.doesNotMatch(JSON.stringify(sent),/栀子巷|蓝色门帘/);
  assert.match(JSON.stringify(sent),/白色秋千/);
});
test('F-10 模糊、否定、撤销、转述、另一个好友及锁定卡不能因关键词被自动遗忘',async()=>{
  for(const [text,options] of [['请忘掉这个',{}],['请忘掉饮料',{duplicate:true}],['别忘掉饮料',{}],
    ['请忘掉饮料',{locked:true}],['请忘掉饮料',{cancel:true}],['请忘掉饮料',{forward:true}],
    ['如果我说请忘掉饮料呢？',{}],['删除关于饮料的记忆',{}],['她说“请忘掉饮料”',{}]]){
    const f=fixture(),{state:s,roleId:id}=f;
    const card=Store.upsertCard(null,s,id,{content:fact,locked:options.locked});
    if(options.duplicate)Store.upsertCard(null,s,id,{content:'用户的饮料不加冰'});
    S.apply(s,'role.save',{name:'另一位朋友'});
    const other=s.roles.find(role=>role.id!==id).id;
    const foreign=Store.upsertCard(null,s,other,{content:fact});
    let target=f.add(text,'user',{status:'pending',meta:options.forward?{forwardedFromRole:other}:{}});
    if(options.cancel)target=f.add('算了，先别忘','user',{status:'pending'});
    const {sent}=await chat(f,{targetId:target.id});
    assert.doesNotMatch(JSON.stringify(sent),/已按对方要求忘掉/);
    assert.equal(Store.getCard(null,s,id,card.id).status,'active',text);
    assert.equal(Store.getCard(null,s,other,foreign.id).status,'active');
  }
});
test('短句、疑问和明确要求都先把原话送给好友，未调用遗忘时记忆不变',async()=>{
  // 第 7 站 7.1 A：不再靠“别提/忘掉”字眼误杀口语；只有真正遗忘过的事实才由遗忘红线遮盖
  assert.equal(History.cleanSummary('今天去游乐园玩，别提多开心了！下周三去上海出差。',v=>v),'今天去游乐园玩，别提多开心了！下周三去上海出差。');
  const f0=fixture();
  const oldAddr=Store.upsertCard(null,f0.state,f0.roleId,{content:'用户住在旧住址'});
  Store.setCardStatus(null,f0.state,f0.roleId,oldAddr.id,{status:'forgotten',term:'旧住址'});
  assert.equal(History.cleanSummary('请把我的旧住址，和门牌号都忘掉。今天去看了海。',M.forgottenRedactor(f0.state,f0.roleId)),'今天去看了海。');
  for(const [text,voice] of [['忘记带伞了。'],['忘记带伞了',true],['你忘记我的生日了！'],['把约定忘掉了'],['忘记了暗号'],['忘记打卡啦'],['你忘记暗号了吗？'],['忘记带伞'],['忘记带伞',true],['你忘记我的生日']]){
    const f=fixture(),{state:s,roleId:id}=f;
    const card=Store.upsertCard(null,s,id,{content:'雨天记得带伞，我的生日有约定，暗号是打卡'});
    const target=f.add(voice?'[语音]':text,'user',{status:'pending',...(voice?{type:'voice',meta:{transcript:text}}:{})});
    const {sent}=await chat(f,{targetId:target.id});
    assert.equal(sent.length,1);
    assert.equal(Store.getCard(null,s,id,card.id).status,'active',text);
    assert.doesNotMatch(JSON.stringify(sent),/已按对方要求忘掉|还没有忘掉任何记忆/,text);
    assert.ok(sent[0].some(m=>m.role==='user'&&JSON.stringify(m.content).includes(text)),text);
    assert.match(History.preserveIdentifiers('相约。',[target],'原话中的约定：暗号“青鸟七号”'),/青鸟七号/);
  }
  for(const text of ['请忘掉带伞','彻底忘记带伞','忘记带伞这件事吧','把带伞这件事忘掉吧']){
    const f=fixture(),card=Store.upsertCard(null,f.state,f.roleId,{content:'雨天记得带伞'});
    const target=f.add(text,'user',{status:'pending'});
    const {sent}=await chat(f,{targetId:target.id});
    assert.equal(Store.getCard(null,f.state,f.roleId,card.id).status,'active',text);
    assert.ok(sent[0].some(m=>m.role==='user'&&JSON.stringify(m.content).includes(text)),text);
    assert.doesNotMatch(JSON.stringify(sent),/已按对方要求忘掉/);
  }
});
test('F-10 遗忘中止在途压缩与提炼，旧档重放、画像和引用均不能带回被遗忘事实',async()=>{
  const f=fixture(),{state:s,roleId:id}=f,old=f.add(fact);
  f.add('好。','assistant');for(let i=0;i<7;i++)f.pair(i);
  const card=Store.upsertCard(null,s,id,{content:fact},{sourceMessages:[old]});
  const forget=()=>Store.setCardStatus(null,s,id,card.id,{status:'forgotten'});
  await assert.rejects(chat(f,{answer(){forget();return fact;}}),{code:'MEMORY_CHANGED'});
  assert.equal(s.engine.summaries[id],undefined);
  Store.setCardStatus(null,s,id,card.id,{status:'active'});
  const attempted={memories:[{content:fact,sourceMessageIds:[old.id]}],profileUpdates:[{section:'preferences',field:'饮料',value:fact,sourceMessageIds:[old.id]}]};
  assert.deepEqual(await reflect(f,()=>{forget();return attempted;}),[]);
  assert.equal(s.engine.data.memory.cursors?.[id],undefined);
  await reflect(f,prompt=>{assert.doesNotMatch(prompt,/紫桃冰沙/);return attempted;});
  assert.equal(Store.listCards(null,s,id).length,0);
  assert.doesNotMatch(Store.formatProfileText(Store.getProfile(null,s,id)),/紫桃冰沙/);
  // A summary sentence containing a forgotten clause is discarded as a unit.
  assert.equal(History.cleanSummary(fact+'，用户喜欢绿茶。',M.forgottenRedactor(s,id)), '');
  const {sent,summaries}=await chat(f,{answer:()=>fact+'。用户喜欢绿茶。'});
  assert.doesNotMatch(JSON.stringify([sent,summaries]),/紫桃冰沙/);
  assert.match(s.engine.summaries[id].text,/绿茶/);
  s.engine.summaries[id].text='我最喜欢的饮料叫紫桃冰沙。妹妹最喜欢的饮料叫花茶。';
  const replay=await chat(f);
  assert.doesNotMatch(JSON.stringify(replay.sent),/紫桃冰沙/);
  assert.match(JSON.stringify(replay.sent),/花茶/);
});
for(const [zone,days] of [['Asia/Shanghai',['2026-12-12','2026-12-13']],['America/Los_Angeles',['2026-12-12','2026-12-12']]]){
  test('F-11 积压跨午夜按每条消息换算日期并存卡 '+zone,async()=>{
    const f=fixture();f.state.settings.timezone=zone;
    const rows=[f.add('明天去公园','user',{createdAt:Date.parse('2026-12-12T15:59Z')}),
      f.add('前天去了展馆','user',{type:'voice',meta:{transcript:'前天去了展馆'},createdAt:Date.parse('2026-12-12T16:01Z')}),
      f.add('2027-01-02 去海边'),f.add('明天出发','user',{createdAt:undefined})];
    await reflect(f,(prompt,rule)=>{
      assert.match(rule,/只以对应消息的发送时间/);assert.match(rule,/未知时不要推测/);
      const lines=prompt.split('\n').filter(line=>line.includes('[消息ID：'));
      assert.equal(lines.length,4);assert.match(lines[3],/发送时间未知/);
      const written=lines.slice(0,2).map(line=>line.slice(1,11));
      assert.deepEqual(written,days);assert.ok(lines.slice(0,3).every(line=>line.includes(zone)));
      const dates=[lines[0].match(/明天=([\d-]+)/)[1],lines[1].match(/前天=([\d-]+)/)[1]];
      assert.doesNotMatch(lines[3],/明天=/);
      dates.push(lines[2].split(']：').at(-1).slice(0,10));
      return {memories:dates.map((day,i)=>({content:['去公园','去展馆','去海边'][i]+day,sourceMessageIds:[rows[i].id]}))};
    });
    assert.deepEqual(Store.listCards(null,f.state,f.roleId).map(c=>c.content).sort(),
      ['去公园2026-12-13','去展馆'+(zone==='Asia/Shanghai'?'2026-12-11':'2026-12-10'),'去海边2027-01-02'].sort());
  });
}
for(const count of [119,120,121,301])test('F-12 顺序整理 '+count+' 条，失败重启、同时间、倒走时钟与并发追加',async t=>{
  const f=fixture(),id=f.roleId;
  const expected=Array.from({length:count},(_,i)=>f.add('积压'+i,i%2?'assistant':'user',{createdAt:at-i%3}).id);
  const app=await disk(t,f),read=[];
  await reflect(app.db,prompt=>{read.push(...sourceIds(prompt));});
  const cursor=()=>app.db.getMetadata().engine.data.memory.cursors[id];
  assert.equal(cursor().messageId,expected[23]);assert.equal(cursor().roundsSinceExtract,0);
  await assert.rejects(reflect(app.db,prompt=>{
    assert.deepEqual(sourceIds(prompt),expected.slice(24,48));throw new Error('上游失败');
  },false),/上游失败/);
  await app.restart();assert.equal(cursor().messageId,expected[23]);
  while(cursor().backlog){
    assert.ok(read.length<expected.length);
    const start=read.length;
    await reflect(app.db,prompt=>{
      assert.deepEqual(sourceIds(prompt),expected.slice(start,start+24));
      read.push(...sourceIds(prompt));
      if(start===24)app.db.mutate(s=>{
        expected.push(S.message(s,S.role(s,id),'user','并发追加','text',{createdAt:at-9000}).id);
      });
    },false);
    assert.equal(cursor().messageId,expected[read.length-1]);
  }
  assert.deepEqual(read,expected);
  assert.equal(app.db.getMetadata().engine.data.memory.lastExtracted[id],expected.length);
  await reflect(app.db,()=>assert.fail('已完成的页不应重读'));
});
test('F-12 页内撤回使迟到结果失效，移除游标所在原话后仍按序继续',async t=>{
  const f=fixture(),id=f.roleId,rows=Array.from({length:60},(_,i)=>f.add('旧资料'+i,i%2?'assistant':'user',{createdAt:at}));
  const app=await disk(t,f);
  await reflect(app.db,()=>{
    app.db.mutate(s=>{const row=s.messages[0];row.meta={kind:'recalled'};History.invalidateOnRecall(s,row);});
    return {memories:['过时的卡片']};
  });
  const state=app.db.getState();
  assert.equal(state.engine.data.memory.cursors?.[id],undefined);assert.equal(Store.listCards(app.db.dataDir,state,id).length,0);
  await reflect(app.db,prompt=>assert.deepEqual(sourceIds(prompt),rows.slice(1,24).map(m=>m.id)));
  app.db.mutate(s=>{s.messages.splice(23,1);});
  await app.restart();
  await reflect(app.db,prompt=>assert.deepEqual(sourceIds(prompt),rows.slice(24,48).map(m=>m.id)));
});
test('F-13 连发、分段、工具、失败、朋友圈不独自增加轮数，末段交付和空闲计时独立',async()=>{
  const f=fixture(),{state:s,roleId:id}=f;
  let requests=0;
  const reply=()=>{requests++;};
  const deliver=extra=>M.hooks.afterDeliver({...f,kind:'chat',...extra});
  for(let i=1;i<=6;i++){
    f.add('连发甲');f.add('连发乙');f.add('工具回执','system');f.add('未成功','user',{status:'error'});
    for(let j=0;j<3;j++){f.add('分段'+j,'assistant');deliver({finalTurn:false});}
    deliver({kind:'moment'});deliver({finalTurn:true});
    assert.equal(s.engine.data.memory.cursors[id].roundsSinceExtract,i);
    await reflect(f,reply,false);assert.equal(requests,i===6?1:0);
  }
  while(s.engine.data.memory.cursors[id].backlog)await reflect(f,reply,false);
  assert.equal(s.engine.data.memory.cursors[id].roundsSinceExtract,0);
  f.pair(7);deliver({finalTurn:true});
  const start=s.engine.data.memory.cursors[id].lastTurnAt,prior=requests;
  s.settings.ai={models:[{id:'one',sourceId:'fixture',model:'local',kind:'chat'}],sources:[{id:'fixture',baseUrl:'https://example.invalid',key:'fixture'}],assign:{chat:'one'}};
  const idle=ms=>M.jobs[0].run({...f,isBusy:()=>false,now:start+ms,modelApi:{call:async()=>{requests++;return {message:{content:'{"memories":[]}'}};}}});
  await idle(3599999);assert.equal(requests,prior);
  await idle(3600000);assert.equal(requests,prior+1);
  await idle(7200000);assert.equal(requests,prior+1);
});
test('F-14 三轮摘要仍继承原话，更新暗号后，聊天措辞本身不会清掉新暗号',async()=>{
  const f=fixture(),{state:s,roleId:id}=f;
  f.add('暗号定为“红叶77”');f.add('好','assistant');for(let i=0;i<5;i++)f.pair(i);
  for(const answer of ['准备出门。','他们使用的暗号为红叶77。','计划郊游。']){
    const {sent,summaries}=await chat(f,{answer:()=>answer});
    assert.equal(summaries.length,1);
    assert.match(s.engine.summaries[id].text,/原话中的约定：暗号“红叶77”/);
    assert.equal(sent[0][0].content.split('红叶77').length,2);
    f.pair(10);
  }
  const previous=s.engine.summaries[id].text;
  const keep=History.preserveIdentifiers;
  const changed=keep('他们使用的暗号为红叶77。',[f.add('暗号改成“青松88”')],previous);
  assert.match(changed,/青松88/);assert.doesNotMatch(changed,/红叶77/);
  assert.match(keep(changed,[f.add('忘掉暗号')],changed),/青松88/);
  assert.doesNotMatch(keep('摘要。\n原话中的约定：暗号“虚构11”',[f.add('暗号“轉述22”','user',{meta:{forwardedFromRole:'someone'}})]),/虚构11|轉述22/);
});
test('F-15 大窗口收至五轮，失败重启后按最早连续段追赶，与同一序列的提炼游标对齐',async t=>{
  const f=fixture(),id=f.roleId;
  R.apply(f.state,'compression',{maxTurns:70});
  const rows=Array.from({length:33},(_,i)=>f.pair(i)).flat();
  const app=await disk(t,f);
  app.db.mutate(s=>R.apply(s,'compression',{maxTurns:5}),{messages:false});
  const run=answer=>chat({...app.db,getState:()=>app.db.readChatContext(id)},{answer});
  const first=await run(()=>{throw new Error('模拟整理失败');});
  assert.equal(first.summaries.length,1);assert.equal(app.db.getMetadata().engine.summaries[id],undefined);
  await app.restart();
  let covered=0;
  for(let i=0;i<4;i++){
    const {summaries,sent}=await run();
    assert.equal(sent.length,1);
    const end=rows.length-10;
    assert.equal(summaries.length,Math.ceil((end-covered)/24));
    for(const [index,batch] of summaries.entries()){
      const start=covered+24*index;
      assert.deepEqual([...batch[1].content.matchAll(/旧[问答]\d+号/g)].map(m=>m[0]),rows.slice(start,Math.min(start+24,end)).map(m=>m.content));
    }
    assert.equal(app.db.getMetadata().engine.summaries[id].coveredMessageId,rows[end-1].id);
    if(!i){
      await reflect(app.db,prompt=>assert.deepEqual(sourceIds(prompt),rows.slice(0,24).map(m=>m.id)));
      assert.equal(app.db.getMetadata().engine.data.memory.cursors[id].messageId,rows[23].id);
    }
    covered=end;
    if(i<3)app.db.mutate(s=>{
      const role=S.role(s,id);
      rows.push(S.message(s,role,'user','旧问'+(33+i)+'号'),S.message(s,role,'assistant','旧答'+(33+i)+'号'));
    });
  }
  await app.restart();
  assert.equal(covered,rows.length-10);
  assert.deepEqual(app.db.readChatContext(id).messages.map(m=>m.id),rows.slice(covered-1).map(m=>m.id));
  assert.deepEqual(app.db.getState().messages.map(m=>m.id),rows.map(m=>m.id));
});
test('F-16 混合旧档只给实发的旧卡与数据库卡各记一次，未投影不能提前记账',async t=>{
  const f=fixture(),id=f.roleId;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-a3-mixed-'));
  t.after(()=>{Store.close(dir);assert.equal(path.dirname(dir),os.tmpdir());fs.rmSync(dir,{recursive:true,force:true});});
  Store.upsertCard(dir,f.state,id,{id:'sql',content:'喜欢白茶'});
  Store.upsertCard(null,f.state,id,{id:'legacy',content:'周日练琴'});
  const counts=()=>['sql','legacy'].map(key=>Store.getCard(dir,f.state,id,key).accessCount);
  f.add('还记得什么？');
  await M.recallForPrompt(f.state,id,'白茶',{...f,dataDir:dir});
  assert.deepEqual(counts(),[0,0]);
  const {sent}=await chat({...f,dataDir:dir});
  assert.match(JSON.stringify(sent),/喜欢白茶/);assert.match(JSON.stringify(sent),/周日练琴/);
  assert.deepEqual(counts(),[1,1]);
});
function mixed(f,length){
  const card=(id,content,importance)=>Store.upsertCard(null,f.state,f.roleId,{id,content,importance,locked:true,memoryType:'FACT'});
  card('long','长卡开头'+'甲'.repeat(length)+'长卡末尾',.99);
  card('short','禁止接触花粉',.66);
  f.add('还记得什么？','user',{status:'pending'});
  return ()=>['long','short'].map(id=>Store.getCard(null,f.state,f.roleId,id).accessCount);
}
test('F-16 长卡放不下就跳过，完整短卡送出才计数，拒发不计数',async()=>{
  const f=fixture(),access=mixed(f,4100);
  await M.recallForPrompt(f.state,f.roleId,'长卡',f);
  assert.deepEqual(access(),[0,0]);
  await assert.rejects(chat(f,{candidate:{...config,maxContextTokens:30}}),{code:'CONTEXT_LIMIT'});
  assert.deepEqual(access(),[0,0]);
  const {sent,stamps}=await chat(f);
  assert.doesNotMatch(JSON.stringify(sent),/长卡开头|长卡末尾/);
  assert.match(JSON.stringify(sent),/禁止接触花粉/);
  assert.deepEqual(stamps.at(-1).cards.map(c=>c[0]),['short']);
  assert.deepEqual(access(),[0,1]);
});
test('F-16 紧凑重投影保住放得下的短卡，未发候选不计数，重试和备用只计一次',async()=>{
  const f=fixture(),access=mixed(f,3000);
  const compact={...config,maxContextTokens:1100,retryInputTarget:880};
  const {sent}=await chat(f,{dispatch:async(send,req)=>{
    await req.prepareMessages(config,req.messages);
    assert.deepEqual(access(),[0,0]);
    await send(compact);assert.deepEqual(access(),[0,1]);
    await send(compact);assert.deepEqual(access(),[0,1]);
    await send({...config,id:'fallback'});return '好。';
  }});
  assert.doesNotMatch(JSON.stringify(sent[0]),/长卡开头/);
  assert.match(JSON.stringify(sent[0]),/禁止接触花粉/);
  assert.match(JSON.stringify(sent[2]),/长卡末尾/);
  assert.deepEqual(access(),[1,1]);
});
test('F-16 工具查到的卡只在工具结果随请求发出后计数，与自动注入去重',async()=>{
  const f=fixture(),access=mixed(f,4100);
  const candidate={...config,capabilities:['text','tool_use']};
  let step=0;
  const {sent}=await chat(f,{candidate,tools:[{type:'function',function:{name:'recall_memory'}}],
    executeTool:(name,args,ctx)=>M.tools[0].execute(name,args,ctx),dispatch:async send=>{
      if(step++)assert.deepEqual(access(),[0,1]);
      await send();
      return step===1?{content:null,tool_calls:[{id:'look',type:'function',function:{name:'recall_memory',arguments:'{"query":"长卡"}'}}]}:'我记得。';
    }});
  assert.match(sent[1].at(-1).content,/长卡末尾/);assert.deepEqual(access(),[1,1]);
});
