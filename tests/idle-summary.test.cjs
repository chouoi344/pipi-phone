// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sampleState}=require('../scripts/sample-data.cjs');
const R=require('../lib/engine/registry.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const H=require('../lib/engine/summary-history.cjs');
const wait=()=>new Promise(resolve=>setTimeout(resolve,4));
async function until(fn){for(let i=0;i<500;i++){if(fn())return;await wait();}assert.fail('等待测试条件超时');}
function fixture(t,{count=59,cap=128000,maxTurns=70,strategy='summary',length=0}={}){
  const s=sampleState(),roleId=s.roles[0].id,other=s.roles[1].id;
  s.messages=[];s.roles.forEach(r=>{r.outreachEnabled=false;r.momentsAutoEnabled=false;});
  R.apply(s,'waiting',{enabled:false});R.apply(s,'segments',{enabled:false});
  R.apply(s,'schedule',{enabled:false});R.apply(s,'memory',{enabled:false});
  R.apply(s,'compression',{strategy,maxTurns});
  let at=Date.now(),id=0,rev=0;
  const add=(sender,content,status='sent',role=roleId)=>{
    const m={sender,content,status,roleId:role,id:'row-'+(++id),type:'text',createdAt:at-100000+id};
    s.messages.push(m);rev++;return m;
  };
  for(let i=1;i<=count;i++){add('user','第'+i+'次去公园。'+'花'.repeat(length));add('assistant','公园的景色很不错。');}
  add('user','另一个朋友的私事','sent',other);
  const config={id:'one',model:'fake',kind:'chat',capabilities:['text'],maxContextTokens:cap};
  const requests=[],api={resolve:()=>config,async call(state,r){
    const messages=await r.prepareMessages(config,r.messages);
    r.beforeRequest?.();
    requests.push({purpose:r.purpose,body:JSON.stringify(messages),signal:r.signal,retry:r.retry});
    const content=r.purpose==='compress'?await api.compact(r):'我在呢。';
    return {message:{content},model:config,modelId:config.id};
  },compact:()=> '春天曾在湖边捡到一枚琥珀。'};
  const read=()=>structuredClone(s),runtime=Runtime.create({getState:read,getRevision:()=>rev,mutate:fn=>{const value=fn(s);rev++;return {value,state:s};},now:()=>at,modelApi:api});
  t.after(()=>runtime.close());
  const send=async(text='今天呢？')=>{
    const m=add('user',text,'pending');runtime.enqueue(roleId,m.id);
    await until(()=>!runtime.isBusy(roleId));assert.equal(m.status,'sent',m.error);return m;
  };
  const tick=async(ms=30000,settle=true)=>{at+=ms;await runtime.tick();if(settle)await until(()=>!runtime.backgroundBusy);};
  return {send,tick,runtime,s,api,config,roleId,requests,summary:()=>s.engine.summaries[roleId],
    compacts:()=>requests.filter(r=>r.purpose==='compress'),chat:()=>requests.filter(r=>r.purpose==='chat').at(-1).body};
}
test('第60轮答完后等空闲，先整理12轮，直到第71轮才用摘要替代原话',async t=>{
  const f=fixture(t);await f.send();
  await f.tick(29999);assert.equal(f.compacts().length,0);
  await f.tick(1);assert.equal(f.compacts().length,1);
  const [c]=f.compacts();assert.equal(c.retry,false);
  assert.match(c.body,/第12次/);assert.doesNotMatch(c.body,/第13次|另一个朋友/);
  assert.equal(f.summary().coveredMessageId,'row-24');
  for(let i=61;i<=70;i++)await f.send('新话题'+i);
  assert.match(f.chat(),/第1次/);assert.doesNotMatch(f.chat(),/琥珀/);
  await f.send();assert.match(f.chat(),/琥珀/);assert.doesNotMatch(f.chat(),/第12次/);assert.match(f.chat(),/第13次/);
  assert.equal(f.compacts().length,1);assert.equal(f.s.messages[0].content,'第1次去公园。');
});
test('有积压也先答，整理故障不重试不丢进度，满30分钟空闲再补',async t=>{
  const f=fixture(t,{count:105});f.api.compact=()=>{throw Error('临时不可用');};
  for(let i=0;i<12;i++)await f.send('今天聊'+i);
  assert.equal(f.requests.length,12);assert.equal(f.compacts().length,0);
  await f.tick();assert.equal(f.compacts().length,1);assert.equal(f.summary(),undefined);
  for(let i=0;i<4;i++)await f.send();
  await f.tick(1799999);assert.equal(f.compacts().length,1);
  f.api.compact=()=> '之前常去公园散步。';
  await f.tick(1);assert.equal(f.compacts().length,2);assert.equal(f.summary().coveredMessageId,'row-24');
});
test('新消息不等在途摘要，原文没变时沿用同一份结果',async t=>{
  const f=fixture(t);let release;
  f.api.compact=()=>new Promise(resolve=>{release=resolve;});
  try{
    await f.send();await f.tick(30000,false);await until(()=>release);
    await f.send('急事');assert.equal(f.compacts()[0].signal.aborted,false);assert.match(f.chat(),/急事/);
  }finally{release?.('之前常去公园散步。');}
  await until(()=>!f.runtime.backgroundBusy);assert.equal(f.summary().text,'之前常去公园散步。');
  await f.tick();assert.equal(f.compacts().length,1);
});
test('按轮数裁剪不触发模型整理',async t=>{
  const f=fixture(t,{strategy:'truncate',count:120});
  await f.send();await f.tick();assert.equal(f.compacts().length,0);
});

const agreement='周六我们约好在白塔公园的北门见。',question='白塔公园约好的是哪个门？';
for(const count of [70,105])test(count+' 轮积压时先用已读取的相关原话，整理失败不丢约定也不重写原文',async t=>{
  const f=fixture(t,{count});
  f.s.messages[0].content=agreement;
  const before=structuredClone(f.s.messages);
  f.api.compact=()=>{throw Error('整理暂时不可用');};
  await f.send(question);
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  assert.match(f.chat(),/白塔公园的北门/);
  assert.doesNotMatch(f.chat(),/另一个朋友|第1次去公园/);
  await f.tick();await f.send(question);
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat','compress','chat']);
  assert.match(f.chat(),/白塔公园的北门/);
  assert.deepEqual(f.s.messages.slice(0,before.length),before);
  assert.equal(f.summary(),undefined);
  await f.send('午饭吃什么？');assert.doesNotMatch(f.chat(),/北门/);
});
test('积压时不从已撤回、转发、遗忘的旧消息或裁剪模式补取内容',async t=>{
  const f=fixture(t,{count:105});
  f.s.messages[0].content=agreement;
  f.s.messages[2].content='白塔公园约好在西门。';f.s.messages[2].meta={kind:'recalled'};
  f.s.messages[4].content='白塔公园约好在南门。';f.s.messages[4].meta={forwardedFromRole:f.s.roles[1].id};
  const store=require('../lib/engine/memory-store.cjs');
  store.mergeMarker(undefined,f.s,f.roleId,{content:agreement,active:true,version:1});
  await f.send(question);assert.doesNotMatch(f.chat(),/北门|西门|南门/);
  R.apply(f.s,'compression',{strategy:'truncate'});
  f.s.messages[6].content='白塔公园约好在东门。';
  await f.send(question);assert.doesNotMatch(f.chat(),/东门/);
});
function memoryCompetition(f){
  const store=require('../lib/engine/memory-store.cjs');
  R.apply(f.s,'memory',{enabled:true,autoExtract:false,maxInjectCount:2,useEmbedding:false});
  const write=(id,content,extra)=>store.upsertCard(null,f.s,f.roleId,{id,content,importance:.5,...extra});
  write('pin','我常用的昵称是月笺。',{locked:true});
  write('plan',agreement,{memoryType:'PLAN',importance:.95});
  for(let i=0;i<22;i++)write('noise'+i,'白塔公园约好的一次合影'+i);
  return id=>store.getCard(null,f.s,f.roleId,id);
}
for(const tight of [false,true])test((tight?'小窗口':'轮数积压')+'优先使用命中约定和锁定记忆，遵守两条上限且只统计已发的卡片',async t=>{
  const f=fixture(t,tight?{count:39,cap:4096,length:410}:{count:105}),card=memoryCompetition(f);
  await f.send(question);
  const body=f.chat();
  assert.match(body,/过往记忆：/);
  assert.doesNotMatch(body,/以对方最新明确说法为准/);
  assert.equal((body.match(/北门/g)||[]).length,1);
  assert.match(body,/月笺/);assert.doesNotMatch(body,/合影/);
  assert.match(body,new RegExp('第'+(tight?39:105)+'次'));
  assert.equal(card('pin').accessCount,1);assert.equal(card('plan').accessCount,1);
  assert.equal(card('noise0').accessCount,0);assert.equal(card('pin').locked,true);
  assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  assert.ok(require('../lib/engine/pipeline.cjs').estimate(JSON.parse(body))<f.config.maxContextTokens*.98);
});
test('已有长摘要只缩短本轮副本，末尾的相关约定和最新原话都能送达',async t=>{
  const f=fixture(t,{count:105}),m=f.s.messages[1];
  const saved={text:'先聊了日常。'.repeat(1150)+agreement,coveredMessageId:m.id,coveredUntil:m.createdAt,updatedAt:100};
  f.s.engine.summaries[f.roleId]=structuredClone(saved);
  f.config.retryInputTarget=2450;
  await f.send(question);
  assert.match(f.chat(),/白塔公园的北门/);assert.match(f.chat(),/第105次/);
  assert.ok(require('../lib/engine/pipeline.cjs').estimate(JSON.parse(f.chat()))<=2450);
  assert.deepEqual(f.summary(),saved);assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
});
test('待整理原话仍只选一条，已选中约定卡时不额外补入旧地点',async t=>{
  for(const source of ['pending','card']){
    const f=fixture(t,{count:105});
    f.s.messages[0].content=agreement;
    const replacement='白塔公园改在东门见。';
    if(source==='card'){
      R.apply(f.s,'memory',{enabled:true,autoExtract:false});
      require('../lib/engine/memory-store.cjs').upsertCard(null,f.s,f.roleId,
        {id:'new-place',content:replacement,memoryType:'PLAN',importance:.9});
    }else f.s.messages[4].content=replacement;
    await f.send(question);
    assert.match(f.chat(),/东门/);
    assert.doesNotMatch(f.chat(),/北门/);
  }
});
test('待整理原话和最近改地点的消息一起交给好友，原话已在近期聊天时不重复',async t=>{
  for(const recent of ['白塔公园改在东门见。',agreement]){
    const f=fixture(t,{count:105});
    f.s.messages[0].content=agreement;
    f.s.messages[208].content=recent;
    await f.send(question);
    assert.equal(f.chat().split(agreement).length-1,1);
    assert.ok(f.chat().includes(recent));
    assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  }
});
test('只允许一张卡时保留命中的约定，关闭长期记忆不取卡',async t=>{
  const f=fixture(t,{count:105}),card=memoryCompetition(f);
  R.apply(f.s,'memory',{maxInjectCount:1});
  await f.send(question);assert.match(f.chat(),/北门/);assert.doesNotMatch(f.chat(),/月笺|合影/);
  assert.equal(card('pin').accessCount,0);
  R.apply(f.s,'memory',{enabled:false});
  await f.send(question);assert.doesNotMatch(f.chat(),/北门|月笺|合影/);
  assert.equal(card('plan').accessCount,1);
});
test('老摘要和锁定记忆同时存在，缩短摘要时保留匹配的旧事、卡片和最近原话',async t=>{
  const f=fixture(t,{count:105}),m=f.s.messages[1];
  memoryCompetition(f);
  const saved={text:'我们常在公园散步。'.repeat(900)+'白塔公园的地标是金色风车。',coveredMessageId:m.id,coveredUntil:m.createdAt,updatedAt:100};
  f.s.engine.summaries[f.roleId]=structuredClone(saved);f.config.retryInputTarget=2100;
  await f.send(question);
  assert.match(f.chat(),/金色风车/);assert.match(f.chat(),/北门/);assert.match(f.chat(),/月笺/);
  assert.match(f.chat(),/第105次/);
  assert.ok(require('../lib/engine/pipeline.cjs').estimate(JSON.parse(f.chat()))<=2100);
  assert.deepEqual(f.summary(),saved);
});
test('按批追赶积压，旧经历只按需取回，整理下一段不反复转述上一段',async t=>{
  const f=fixture(t,{count:95});
  const notes=['春天曾在湖边捡到一枚琥珀。','周五一起去过书店。','下周约好去采草莓。'];
  f.api.compact=()=>notes[f.compacts().length-1];
  await f.send();
  for(let i=0;i<3;i++){
    await f.tick();assert.equal(f.compacts().length,i+1);
    assert.equal(f.summary().coveredMessageId,'row-'+24*(i+1));
    assert.match(f.compacts()[i].body,new RegExp('第'+(12*i+1)+'次'));
    assert.doesNotMatch(f.compacts()[i].body,/琥珀|书店/);
  }
  await f.tick();assert.equal(f.compacts().length,3);
  assert.deepEqual(f.summary().chapters.map(p=>p.text),notes.slice(0,2));
  await f.send('那枚琥珀是哪来的？');
  assert.match(f.chat(),/春天曾在湖边/);assert.match(f.chat(),/采草莓/);assert.doesNotMatch(f.chat(),/书店/);
  require('../lib/engine/memory-store.cjs').mergeMarker(undefined,f.s,f.roleId,{content:notes[0],active:true,version:1});
  assert.doesNotMatch(JSON.stringify(f.summary()),/琥珀/);
  await f.send('再聊聊琥珀');assert.doesNotMatch(f.chat(),/春天曾在湖边/);
  H.invalidateOnRecall(f.s,f.s.messages[30]);assert.equal(f.summary(),undefined);
});
test('问起具体旧约定时，“还记得”“我们”不能占满两条名额，最近一条相关记录仍在',async t=>{
  const f=fixture(t,{count:70});
  const notes=['银杏书店见面时间原定周五晚上。','银杏书店见面时间先改为周六。','银杏书店改到周日下午三点。',
    '我们上次说好去逛市集。','我们还记得去年看的烟花。','还记得你想养一只猫。','最近在海边看了灯塔。'];
  for(const [i,text] of notes.entries()){
    const row=f.s.messages[2*i+1];
    f.s.engine.summaries[f.roleId]=H.appendBatch(f.summary(),{text,coveredMessageId:row.id,coveredUntil:row.createdAt,updatedAt:row.createdAt});
  }
  const saved=structuredClone(f.summary());
  await f.send('你还记得我们在银杏书店几点见吗？');
  assert.match(f.chat(),/银杏书店改到周日下午三点/);
  assert.doesNotMatch(f.chat(),/养一只猫|看的烟花|逛市集|周五晚上/);
  assert.equal(f.requests.length,1);
  await f.send('银杏书店见面时间是哪天？');
  const relevant=JSON.parse(f.chat())[0].content.split('较早的相关经历').at(-1);
  assert.match(relevant,/银杏书店改到周日下午三点/);
  assert.ok(!relevant.includes('周六')||relevant.indexOf('周日')<relevant.indexOf('周六'));
  assert.doesNotMatch(relevant,/周五晚上/);
  assert.equal(f.requests.length,2);
  assert.deepEqual(f.summary(),saved);
});
test('待整理的两家书店中，另一家的“改到”不能让查找提前结束',async t=>{
  const old='我们约好周六上午十点在银杏书店见面。';
  for(const other of ['东湖书店的签售会改到周五。','东湖书店的签售会在周五。']){
    const f=fixture(t,{count:105});
    f.s.messages[0].content=old;
    f.s.messages[2].content=other;
    await f.send('你还记得我们在银杏书店几点见吗？');
    assert.ok(f.chat().includes(old),other);
    assert.doesNotMatch(f.chat(),/东湖书店/);
    assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
  }
});
test('待整理记录中最靠近的相关原话已遗忘时，仍能取到另一条可用原话',()=>{
  const visible='我们约好周六上午十点在银杏书店见面。',hidden='银杏书店有一本我写的回忆录。';
  const turns=[visible,hidden].map(content=>[{content,sender:'user',type:'text',roleId:'r',status:'sent'}]);
  const lookup=redact=>H.pendingExcerpt(turns,0,2,'r','银杏书店的事还记得吗？',redact,[]);
  assert.equal(lookup(x=>x),hidden);
  assert.equal(lookup(H.factRedactor([{content:hidden}])),visible);
});
test('同一地点先后有签售会、展览和见面，“改到”不能挤掉更相关的见面记录',()=>{
  const plan='我们约好周六上午十点在银杏书店见面',event='银杏书店的签售会改到周日',show='银杏书店的展览改到周一';
  const query='我们在银杏书店见面是几点？';
  for(const chapters of [[event,show,plan],[plan,event,show],[[event,show,plan].join('。')]]){
    const summary={chapters:chapters.map(text=>({text}))};
    const result=H.relevantChapters(summary,query,x=>x);
    assert.ok(result.includes(plan),result);
    assert.equal(result.split('。').length,2);
    if(chapters.length>1)assert.ok(result.includes(chapters.at(-1)),result);
  }
  const candidates=H.summaryMatches([event,show,plan].join('。'),query,new Set());
  assert.equal(candidates.length,2);
  assert.ok(candidates.includes(plan));
});
test('在更早章节和同段摘要内优先匹配具体地点，不能只因都叫书店就串进其他地点',()=>{
  const wanted='银杏书店改到周日下午见',query='你还记得我们在银杏书店几点见吗？';
  const unrelated=['我们还记得去年的烟花','还记得你想养猫','芙蓉书店喝茶','东湖书店散步'];
  for(const chapters of [[wanted,...unrelated],[[...unrelated,wanted].join('。')]]){
    const summary={chapters:chapters.map(text=>({text}))};
    const result=H.relevantChapters(summary,query,x=>x);
    assert.ok(result.includes(wanted));
    assert.doesNotMatch(result,/芙蓉|东湖/);
    assert.doesNotMatch(H.relevantChapters(summary,query,H.factRedactor([{content:wanted}])),/银杏书店/);
    assert.equal(H.relevantChapters(summary,'我们还记得吗？',x=>x),'');
  }
  const matches=H.summaryMatches([...unrelated,wanted].join('。'),query,new Set());
  assert.deepEqual(matches,[wanted]);
  assert.deepEqual(H.summaryMatches(wanted+'。琥珀是朋友送的','银杏书店和琥珀',new Set()),[wanted,'琥珀是朋友送的']);
});
for(const archived of [true,false])test((archived?'旧摘要':'待整理聊天')+'里的约定与最近原话一起送达，由好友判断改的是哪件事',async t=>{
  const old='我们约好周六上午十点在银杏书店见面。',query='你还记得我们在银杏书店几点见吗？';
  for(const [recent,ask=query,voice=false] of [
    ['银杏书店的签售会改到周日下午三点。'],
    ['银杏书店改到周日下午三点。'],
    ['银杏书店改到周日下午三点。',query,true],
    ['银杏书店改到周日下午三点。','银杏书店原本约的哪天？'],
    ['银杏书店改到周日吗？'],['如果银杏书店改到周日就好了。'],['东湖书店改到周日下午。']
  ]){
    const f=fixture(t,{count:archived?70:105});
    f.s.messages[0].content=old;
    if(archived){
      for(const [i,text] of [old,'最近在海边看了灯塔。'].entries()){
        const row=f.s.messages[2*i+1];
        f.s.engine.summaries[f.roleId]=H.appendBatch(f.summary(),{text,coveredMessageId:row.id,coveredUntil:row.createdAt,updatedAt:row.createdAt});
      }
    }
    const last=f.s.messages.at(-3);
    if(voice)Object.assign(last,{type:'voice',content:'[语音]',meta:{transcript:recent}});
    else last.content=recent;
    const saved=structuredClone(f.summary());
    await f.send(ask);
    const body=f.chat(),users=JSON.parse(body).filter(m=>m.role==='user');
    assert.equal(body.split('周六上午十点').length-1,1,recent);
    assert.ok(users.some(m=>m.content.includes(recent)),recent);
    assert.ok(users.at(-1).content.includes(ask));
    assert.doesNotMatch(body,/以最近的更正为准|以后来的更正为准|另一个朋友的私事/);
    assert.deepEqual(f.requests.map(r=>r.purpose),['chat']);
    assert.deepEqual(f.summary(),saved);
    assert.equal(f.s.messages[0].content,old);
  }
});
test('整理过程中撤回，迟到的摘要不会复活旧内容，也不会被当作网络故障',async t=>{
  const f=fixture(t);
  f.api.compact=()=>{
    const old=f.s.messages[0];old.meta={kind:'recalled'};H.invalidateOnRecall(f.s,old);
    return '这是撤回前的旧记录。';
  };
  await f.send();await f.tick();assert.equal(f.compacts().length,1);
  assert.equal(f.summary(),undefined);assert.equal(f.s.engine.data.compression.rejections?.[f.roleId],undefined);
});
test('导入旧聊天时保留已整理的分段和暂存状态，拒绝跨好友或错序的记录',()=>{
  const S=require('../lib/state.cjs'),s=sampleState(),[role,other]=s.roles;
  const batch=(text,who=role)=>{
    const m=S.message(s,who,'user',text);
    return {text,coveredUntil:m.createdAt,coveredMessageId:m.id,updatedAt:Date.now()};
  };
  const a=batch('春天踏青。'),b=batch('夏天露营。'),c=batch('秋天登山。'),d=batch('另一个好友。',other);
  const expected={...c,ready:true,chapters:[a,b]};
  s.engine.summaries[role.id]=structuredClone(expected);
  const wrap=()=>({format:'pipi-phone',version:1,state:S.backupState(s)});
  s.engine.summaries[role.id].chapters[0].coveredSeq=593;
  assert.deepEqual(S.validateBackup(wrap(),s).engine.summaries[role.id],expected);
  for(const parts of [[b,a],[d],[c]]){
    s.engine.summaries[role.id].chapters=parts;
    assert.throws(()=>S.validateBackup(wrap(),s),/分段记录与原消息不一致/);
  }
});
test('聊天未到轮数上限但容量不足时，立即用现成摘要，避免重复或大段裁剪',async t=>{
  const f=fixture(t,{length:200}),P=require('../lib/engine/pipeline.cjs');
  await f.send();await f.tick();
  assert.equal(f.summary().ready,true);
  f.config.retryInputTarget=Math.floor(P.estimate(JSON.parse(f.chat())))-200;
  await f.send('再说一句');
  assert.match(f.chat(),/琥珀/);assert.match(f.chat(),/第13次/);
  assert.doesNotMatch(f.chat(),/第12次/);assert.equal(f.compacts().length,1);
  await f.tick();assert.equal(f.summary().ready,undefined);
  await f.tick();assert.equal(f.compacts().length,1);
});
test('只有容量压力时也会先答，整理追上后停止，保留最近16轮',async t=>{
  const f=fixture(t,{count:32,length:300}),P=require('../lib/engine/pipeline.cjs');
  await f.send();await f.tick();assert.equal(f.compacts().length,0);
  f.config.retryInputTarget=Math.floor(P.estimate(JSON.parse(f.chat())))-100;
  await f.send();
  assert.match(f.chat(),/第8次/);assert.match(f.chat(),/第17次/);assert.equal(f.compacts().length,0);
  await f.tick();await f.tick();
  assert.equal(f.compacts().length,1);assert.equal(f.summary().coveredMessageId,'row-24');
  await f.send();assert.match(f.chat(),/琥珀/);assert.match(f.chat(),/第13次/);
});
test('已经整理过的部分不被下一次失败覆盖，连续失败后不再无限自动消耗请求',async t=>{
  const f=fixture(t,{count:95});
  await f.send();await f.tick();const good=structuredClone(f.summary());
  f.api.compact=()=>'';await f.tick();
  assert.deepEqual(f.summary(),good);
  await f.send('还记得吗？');assert.match(f.chat(),/琥珀/);
  await f.tick(1800000);await f.tick(1800000);
  assert.equal(f.compacts().length,3);assert.deepEqual(f.summary(),good);
  f.api.compact=()=> '后来他们喜欢去爬山。';
  await f.send();await f.tick();
  assert.equal(f.summary().coveredMessageId,'row-48');assert.deepEqual(f.summary().chapters,[good]);
});
test('用户开始输入会推迟新任务，已发出的摘要不取消重发',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.api.compact=()=>gate.promise;
  try{
    await f.send();await f.tick(30000,false);await until(()=>f.compacts().length===1);
    f.runtime.userTyping(f.roleId,{stamp:10});
    assert.equal(f.compacts()[0].signal.aborted,false);
  }finally{gate.resolve('之前常去公园散步。');}
  await until(()=>!f.runtime.backgroundBusy);assert.equal(f.summary().text,'之前常去公园散步。');
  await f.tick();assert.equal(f.compacts().length,1);

});
test('最近原话比例会保护大段旧消息之后的短对话',async t=>{
  const f=fixture(t);
  R.apply(f.s,'compression',{keepRecentRatio:.5});
  f.s.messages[0].content='很久以前的一次旅行。'+'山'.repeat(6000);
  await f.send();await f.tick();
  assert.equal(f.summary().coveredMessageId,'row-2');
  assert.doesNotMatch(f.compacts()[0].body,/第2次/);
});
