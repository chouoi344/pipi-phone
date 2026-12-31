'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Memory=require('../lib/engine/modules/memory.cjs'),Store=require('../lib/engine/memory-store.cjs');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');

function fixture(t,disk=false){
  let dir;
  if(disk){
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'phase2-mem-'));
    t.after(()=>{Store.close(dir);fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});});
  }
  const s=S.initial();for(const name of ['林舟','方禾'])S.apply(s,'role.save',{name});
  R.ensure(s);R.apply(s,'memory',{enabled:true,maxInjectCount:2,useEmbedding:true});
  const [r,other]=s.roles,a=r.id,b=other.id;
  const opts={dataDir:dir,roleId:a,getState:()=>s,mutate:fn=>({state:s,value:fn(s)})};
  const user=(text,meta)=>S.message(s,r,'user',text,'text',{meta});
  const extract=(memory,profile=[],extra={})=>Memory.extractForRole({...opts,manual:true,modelApi:{
    call:async()=>({message:{content:JSON.stringify({memories:memory,profileUpdates:profile})}}),...extra}});
  const save=(content,params={})=>Store.upsertCard(dir,s,a,{content,...params});
  const active=()=>Store.listCards(dir,s,a);
  const profile=()=>Store.formatProfileText(Memory.profileForAI(dir,s,a));
  return {s,r,a,b,dir,opts,user,extract,save,active,profile};
}
const preference=(value,id)=>({section:'preferences',field:'饮料',op:'add',value,sourceMessageIds:[id]});

test('跨好友转发不会进入提炼请求，也不会连累当前用户自己的事实',async t=>{
  const f=fixture(t),shared=f.user('别人家的紫色灯笼',{forwardedFromRole:f.b});
  f.user('晚饭后喜欢散步');
  let prompt='';
  const result=await f.extract([],[],{call:async(s,r)=>{
    prompt=JSON.stringify(r.messages);return {message:{content:'{"memories":["晚饭后喜欢散步"]}'}};
  }});
  assert.doesNotMatch(prompt,/紫色灯笼/);
  assert.match(prompt,/散步/);
  assert.ok(!result[0].sourceMessageIds.includes(shared.id));
  assert.equal((await Memory.recallForPrompt(f.s,f.a,'散步',f.opts)).cards.length,1);
});

test('同批提炼的两件事各自关联实际来源，撤回一条时另一条仍然有效',async t=>{
  const f=fixture(t,true),one=f.user('喜欢桂花茶'),two=f.user('会拉大提琴');
  const cards=await f.extract([
    {content:'用户喜欢桂花茶',sourceMessageIds:[one.id,'fake-other']},
    {content:'用户会拉大提琴',sourceMessageIds:[two.id]}
  ],[preference('桂花茶',one.id)]);
  assert.deepEqual(Store.readSource(f.dir,cards[0].id).map(x=>x.id),[one.id]);
  assert.doesNotMatch(cards[0].sourceExcerpt,/大提琴/);
  one.meta={kind:'recalled'};
  const result=await Memory.recallForPrompt(f.s,f.a,'大提琴',f.opts);
  assert.deepEqual(result.cards.map(c=>c.content),['用户会拉大提琴']);
  assert.doesNotMatch(result.profileText,/桂花茶/);
});

test('模型整理期间首条消息撤回时，即使末条还在也不写过期结果和游标',async t=>{
  const f=fixture(t),m=f.user('我准备搬家到云峰路');f.user('后天是周五');
  const cards=await f.extract([],[],{call:async()=>{
    m.meta={kind:'recalled'};m.sender='system';m.content='撤回了一条消息';
    return {message:{content:'{"memories":["准备搬家到云峰路"]}'}};
  }});
  assert.deepEqual(cards,[]);assert.deepEqual(f.active(),[]);
  assert.equal(f.s.engine.data.memory.cursors?.[f.a]?.messageId,undefined);
});

test('并行的手动和自动提炼按已完成批次推进，慢结果不能倒退游标和覆盖画像',async t=>{
  const f=fixture(t),first=f.user('以前从事绘画');
  const wait=Promise.withResolvers(),slow=f.extract([],[],{call:()=>wait.promise});
  const latest=f.user('已改做陶艺');
  const info=(value,id)=>({section:'basic',field:'职业',value,sourceMessageIds:[id]});
  await f.extract(['现在从事陶艺'],[info('陶艺',latest.id)]);
  wait.resolve({message:{content:JSON.stringify({memories:['以前从事绘画'],profileUpdates:[info('绘画',first.id)]})}});
  await slow;
  assert.equal(f.s.engine.data.memory.cursors[f.a].messageId,latest.id);
  assert.match(f.profile(),/陶艺/);assert.doesNotMatch(f.profile(),/绘画/);
});

for(const disk of [false,true])test('整理聊天时能参考排在前 60 张以外的相关旧卡，不增加检索请求 disk='+disk,async t=>{
  const f=fixture(t,disk);
  for(let i=0;i<65;i++)f.save('旅行相册第'+i+'页',{importance:.8});
  const old=f.save('周六下午三点在银杏书店门口见。',{importance:.5,createdAt:Date.parse('2026-10-01T01:00:00Z')});
  const hidden=f.save('银杏书店已归档的地址');Store.setCardStatus(f.dir,f.s,f.a,hidden.id,{status:'archived'});
  Store.upsertCard(f.dir,f.s,f.b,{content:'银杏书店另一位好友的卡片'});
  const line='银杏书店那次见面，换到下午四点吧。';
  f.user(line);
  Object.assign(f.s.settings.ai.assign,{embedding:'unused',rerank:'unused'});
  const calls=[];let prompt;
  await f.extract([],[],{
    async call(s,r){calls.push(r.usagePurpose);prompt=r.messages.at(-1).content;return {message:{content:'{"memories":[]}'}}},
    async embed(){calls.push('embed')},async rerank(){calls.push('rerank')}
  });
  const [prior,recent]=prompt.split('近期对话：');
  assert.equal((prior.match(/^- /gm)||[]).length,25);
  assert.match(prior,/记录于 .*?\] 周六下午三点在银杏书店门口见。/);
  assert.doesNotMatch(prompt,/已归档的地址|另一位好友的卡片/);
  assert.ok(recent.includes(line));assert.deepEqual(calls,['memory']);
  assert.equal(f.active().length,66);
  assert.equal(Store.getCard(f.dir,f.s,f.a,old.id).accessCount,0);
});

test('等待嵌入或重排期间撤回消息，缓存来源不能越过异步边界',async t=>{
  for(const phase of ['embedding','rerank'])await t.test(phase,async t=>{
    const f=fixture(t),row=f.user('紫阳花'),source={role_id:f.a,kind:'text'};
    f.save('紫阳花',{sourceMessageIds:[row.id]});
    for(const content of ['书架','蓝灯','风铃','羽毛'])f.save(content);
    Object.assign(f.s.settings.ai.assign,{embedding:'local-embed',rerank:'local-rerank'});
    let submitted;
    const r=await Memory.recallForPrompt(f.s,f.a,'紫阳花',{...f.opts,getMessageSource:()=>({...source}),modelApi:{
      async embed(){if(phase==='embedding')source.kind='recalled';return [1,0];},
      async rerank(s,q,docs){submitted=docs;source.kind='recalled';return [{index:0,score:.99}];}
    }});
    if(phase==='embedding')assert.ok(!submitted.includes('紫阳花'));
    assert.ok(!r.cards.some(c=>c.content==='紫阳花'));
  });
});

test('已经删除的卡片在重新整理旧聊天时不会通过画像重新出现',async t=>{
  const f=fixture(t,true),msg=f.user('喜欢桂花茶');
  const card=f.save('用户最喜欢桂花茶');
  Store.deleteCard(f.dir,f.s,f.a,card.id);
  const added=await f.extract(['用户最喜欢桂花茶。','每周做面包'],[preference('桂花茶',msg.id),preference('柠檬水',msg.id)]);
  assert.equal(added.length,1);
  assert.doesNotMatch(f.profile(),/桂花茶/);assert.match(f.profile(),/柠檬水/);
});

for(const disk of [false,true])test((disk?'数据库':'内存')+'编辑卡片时消除关联旧画像，不影响其他来源',async t=>{
  const f=fixture(t,disk),msg=f.user('用户喜欢桂花茶');
  const [old]=await f.extract(['用户喜欢桂花茶'],[preference('桂花茶',msg.id)]);
  const independent=f.save('用户喜欢柠檬水');
  Store.applyProfileUpdates(f.dir,f.s,f.a,[{...preference('柠檬水',msg.id),memoryIds:[independent.id]}]);
  assert.match(f.profile(),/桂花茶/);
  f.save('用户喜欢薄荷茶',{id:old.id});
  const result=await Memory.recallForPrompt(f.s,f.a,'饮料',f.opts);
  assert.ok(result.cards.some(c=>c.content.includes('薄荷茶')));
  assert.doesNotMatch(result.profileText,/桂花茶/);
  assert.match(result.profileText,/柠檬水/);
});

test('自动建索引期间关闭向量功能后，已返回的向量不能写入',async t=>{
  const f=fixture(t);f.user('喜欢纸书');f.s.settings.ai.assign.embedding='first';
  const [card]=await f.extract(['喜欢纸书'],[],{embed:async()=>{R.apply(f.s,'memory',{useEmbedding:false});return [[1,0]];}});
  assert.equal(Store.getVectors(f.dir,f.s,[card.id])[card.id],undefined);
});

test('用户逐条转发给另一位朋友后，原文不变，保留跨会话标记和撤回来源摘要并在备份恢复后生效',async t=>{
  const f=fixture(t),original=f.user('青木埠火车站是我老家'),snapshot=structuredClone(original);
  S.apply(f.s,'message.forward',{ids:[original.id],targetRoleId:f.b,mode:'individual'});
  const copy=f.s.messages.at(-1);
  assert.deepEqual(original,snapshot);assert.equal(copy.content,original.content);
  assert.deepEqual(copy.meta,{forwardedFromRole:true,copySource:S.copyTag(original.id)});
  S.apply(f.s,'message.forward',{ids:[copy.id],targetRoleId:f.b,mode:'individual'});
  assert.deepEqual(f.s.messages.at(-1).meta,{forwardedFromRole:true,copySource:S.copyTag(original.id)});
  const result=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(f.s)},f.s);
  assert.deepEqual(result.messages.at(-1).meta,{forwardedFromRole:true,copySource:S.copyTag(original.id)});
  const added=await Memory.extractForRole({getState:()=>result,mutate:fn=>fn(result),roleId:f.b,manual:true,
    modelApi:{call:async()=>assert.fail('只有转发消息，不应请求提炼')}});
  assert.deepEqual(added,[]);
  assert.equal(result.engine.data.memory.cursors[f.b].messageId,result.messages.at(-1).id);
  S.apply(f.s,'message.forward',{ids:[original.id],targetRoleId:f.a,mode:'individual'});
  assert.equal(f.s.messages.at(-1).meta?.forwardedFromRole,undefined);
});

test('旧数据中没有来源标记时正常恢复，历史已有的来源编号不复制到新消息',async t=>{
  const f=fixture(t);f.user('旧消息');f.user('历史转发',{forwardedFromRole:f.b});
  const result=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(f.s)},f.s);
  assert.equal(result.messages[0].meta?.forwardedFromRole,undefined);
  assert.deepEqual(result.messages[1].meta,{forwardedFromRole:true});
});

test('长对话整理只输入旧对话，保留最近整轮并注入本好友的当前有效记忆',async t=>{
  const f=fixture(t),asks=[],P=require('../lib/engine/pipeline.cjs');
  const kept=f.save('本好友喜欢珊瑚色');
  const expired=f.save('本好友喜欢宝蓝色');
  Store.setCardStatus(f.dir,f.s,f.a,expired.id,{status:'forgotten'});
  Store.upsertCard(f.dir,f.s,f.b,{content:'其他好友的天青色'});
  R.apply(f.s,'compression',{strategy:'summary',maxTurns:70,keepRecentRatio:0,triggerRatio:.1});
  for(let i=1;i<=22;i++){
    f.user('原文'+i+'号。'+'白鹭河边散步。'.repeat(10));
    S.message(f.s,f.r,'assistant','记下这段旅行。'.repeat(7));
  }
  const pending=S.message(f.s,f.r,'user','最后的问题','text',{status:'pending'}),prior=structuredClone(f.s.messages);
  const config={id:'local',kind:'chat',maxContextTokens:8192,capabilities:['text']};
  const api={resolve:()=>config,call:async(s,r)=>{
    const m=await r.prepareMessages(config,r.messages);
    asks.push([r.purpose,JSON.stringify(m)]);
    return {model:config,modelId:config.id,message:{content:r.purpose==='compress'?'前几天去河边散步':'还记得。'}};
  }};
  await P.run({...f.opts,targetId:pending.id,modelApi:api});
  assert.equal(asks.length,2);assert.equal(asks[0][0],'compress');
  assert.match(asks[0][1],/原文1号/);assert.doesNotMatch(asks[0][1],/原文8号|珊瑚色|天青色|宝蓝色|最后的问题/);
  assert.match(asks[1][1],/前几天去河边散步/);assert.match(asks[1][1],new RegExp(kept.content));
  assert.doesNotMatch(asks[1][1],/原文1号|天青色|宝蓝色/);
  for(let i=8;i<=22;i++)assert.ok(asks[1][1].includes('原文'+i+'号。'));
  assert.match(asks[1][1],/最后的问题/);assert.deepEqual(f.s.messages,prior);
  R.apply(f.s,'compression',{strategy:'truncate'});
  Store.setCardStatus(f.dir,f.s,f.a,kept.id,{status:'forgotten'});
  await P.run({...f.opts,targetId:pending.id,modelApi:api});
  assert.equal(asks.length,3);assert.equal(asks[2][0],'chat');
  assert.doesNotMatch(asks[2][1],/前几天去河边散步|珊瑚色|天青色|宝蓝色/);
  assert.match(asks[2][1],/最后的问题/);
});

test('模型只返回不相关 JSON 时标记提炼失败，保留待提炼的原文',async t=>{
  const f=fixture(t);f.user('最喜欢的季节是春天');
  await assert.rejects(f.extract([],[],{call:async(s,r)=>{
    const message={content:'{"status":"success"}'};
    return {message,parsed:r.validateResponse(message)};
  }}),e=>e.code==='PROVIDER_RESPONSE');
  assert.equal(f.s.engine.data.memory.cursors?.[f.a]?.messageId,undefined);
  const accepted=await f.extract(['喜欢春天']);
  assert.equal(accepted.length,1);
});

test('本机撤回使旧摘要失效，不能让撤回事实借摘要重回模型，其他好友摘要保留',async t=>{
  const f=fixture(t),m=f.user('只在这条原文里提过蓝帆号'),P=require('../lib/engine/pipeline.cjs');
  f.s.engine.summaries[f.a]={text:'用户提过蓝帆号',coveredUntil:m.createdAt,coveredMessageId:m.id,updatedAt:Date.now()};
  f.s.engine.summaries[f.b]={text:'其他好友的摘要',coveredUntil:0,updatedAt:Date.now()};
  S.apply(f.s,'message.recall',{id:m.id});
  const target=f.user('说点别的');
  const config={id:'local',kind:'chat',maxContextTokens:8192,capabilities:['text']};
  let sent='';
  await P.run({...f.opts,targetId:target.id,modelApi:{resolve:()=>config,call:async(s,r)=>{
    sent=JSON.stringify(await r.prepareMessages(config,r.messages));
    return {model:config,modelId:config.id,message:{content:'好。'}};
  }}});
  assert.doesNotMatch(sent,/蓝帆号/);
  assert.equal(f.s.engine.summaries[f.b].text,'其他好友的摘要');
});

test('跨会话转发标志在网页增量、手机全量和手机双向增量中一致，普通旧版文本保持原协议',async t=>{
  const {randomUUID}=require('node:crypto'),{createApp}=require('../server.cjs');
  const f=fixture(t),dir=fs.mkdtempSync(path.join(os.tmpdir(),'phase2-sync-'));
  const original=f.user('同步验证');
  const server=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:()=>f.s,mediaTimers:false,providerUrlAllowlist:[]});
  t.after(async()=>{await server.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});});
  const {port}=await server.listen(),origin='http://127.0.0.1:'+port;
  let cookie='',csrf='';
  async function api(endpoint,body){
    const response=await fetch(origin+endpoint,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin,Connection:'close',
      ...(body?{'Content-Type':'application/json','X-CSRF-Token':csrf}:{})},body:body?JSON.stringify(body):undefined});
    const result=await response.json();assert.equal(response.status,200,endpoint);
    if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    if(result.csrfToken)csrf=result.csrfToken;
    return result;
  }
  await api('/api/status');await api('/api/setup',{password:randomUUID(),displayName:'同步测试'});
  const status=await api('/api/status'),phone={session:status.appSessionScope,installationId:status.appearance.installationId,dataVersion:status.phoneDataVersion};
  const start=await api('/api/phone/snapshot',phone),web=await api('/api/sync');
  await api('/api/action',{type:'message.forward',payload:{requestId:crypto.randomUUID(),ids:[original.id],targetRoleId:f.b,mode:'individual'}});
  const delta=await api('/api/sync?cursor='+encodeURIComponent(web.cursor));
  const copy=delta.changes.upsertMessages.find(row=>row.roleId===f.b);
  assert.deepEqual(copy.meta,{forwardedFromRole:true,copySource:S.copyTag(original.id)});
  const backup=await api('/api/phone/snapshot',phone);
  assert.deepEqual(backup.backup.state.messages.find(m=>m.id===copy.id).meta,{forwardedFromRole:true,copySource:S.copyTag(original.id)});
  const pull=await api('/api/phone/sync',{...phone,after:start.next,messages:[]});
  const outgoing=pull.messages.find(m=>m.id===copy.id);
  assert.equal(outgoing.forwardedFromRole,true);assert.equal(outgoing.copySource,S.copyTag(original.id));
  assert.ok(!JSON.stringify(outgoing).includes(f.a));
  const again={...outgoing,id:randomUUID()},legacy={...outgoing,id:randomUUID(),content:'普通消息'};delete legacy.forwardedFromRole;delete legacy.copySource;
  await api('/api/phone/sync',{...phone,after:pull.next,messages:[again,legacy]});
  const rows=(await api('/api/state')).messages;
  assert.deepEqual(rows.find(row=>row.id===again.id).meta,{forwardedFromRole:true,copySource:S.copyTag(original.id)});
  assert.equal(rows.find(row=>row.id===legacy.id).meta?.forwardedFromRole,undefined);
});

test('覆盖边界之后的消息撤回，不应丢失此前已确认的长期摘要',t=>{
  const f=fixture(t),anchor=f.user('已经整理的部分');
  f.s.engine.summaries[f.a]={text:'已整理的前文',coveredUntil:anchor.createdAt,coveredMessageId:anchor.id,updatedAt:Date.now()};
  const later=f.user('只说给你听的新消息');S.apply(f.s,'message.recall',{id:later.id});
  assert.equal(f.s.engine.summaries[f.a].text,'已整理的前文');
});

test('移动端同步撤回发生在整理请求期间，旧摘要不得写回或继续发送',async t=>{
  const f=fixture(t),P=require('../lib/engine/pipeline.cjs');
  R.apply(f.s,'compression',{strategy:'summary',keepRecentRatio:0,triggerRatio:.1});
  const secret=f.user('这句准备撤回');S.message(f.s,f.r,'assistant','听到了。');
  for(let i=0;i<20;i++){f.user('去河边拍照。'.repeat(13));S.message(f.s,f.r,'assistant','天气很好。'.repeat(9));}
  const latest=f.user('今天喜欢什么颜色？');
  const config={id:'local',kind:'chat',maxContextTokens:8192,capabilities:['text']},calls=[];
  const api={resolve:()=>config,call:async(s,r)=>{
    calls.push(r.purpose);
    if(r.purpose==='compress')S.apply(f.s,'message.recall',{id:secret.id});
    return {model:config,modelId:config.id,message:{content:'这句准备撤回'}};
  }};
  await assert.rejects(P.run({...f.opts,targetId:latest.id,modelApi:api}),e=>e.code==='CHAT_HISTORY_CHANGED');
  assert.deepEqual(calls,['compress']);assert.equal(f.s.engine.summaries[f.a],undefined);
});

