'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Core=require('../lib/engine/schedule-core.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),Data=require('../lib/engine/schedule-data.cjs'),Timeline=require('../lib/engine/schedule-timeline.cjs'),Life=require('../lib/engine/life-panel.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const at=Date.parse('2026-11-20T02:30:00Z');
function fixture(){const s=sampleState();s.messages=[];s.settings.timezone='UTC';s.settings.modules.schedule={autoGenerate:false};s.engine.data.schedule={};return {s,id:s.roles[0].id};}
const slots=()=>Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:i===1?'同居后一起看电影':i===5?'白天睡觉':i===6?'午睡':'人设活动'+i,scene:i===1?'去你家':i===5?'卧室':'浮空岛',phone:i===5||i===6?'offline':'free',restType:i===5?'night_sleep':i===6?'nap':'none',outfitType:i===5?'sleepwear':'home'}));

test('legacy global role-only defaults do not override the new implicit persona profile; explicit friend modes survive restore',()=>{
  const {s,id}=fixture();s.settings.modules.schedule.sleepProfile='day_normal';
  assert.equal(Schedule.view(s,id,at).settings.sleepProfile,'follow_persona');
  for(const sleepProfile of Object.keys(Core.SLEEP_PROFILES)){
    Schedule.saveSettings(s,id,{sleepProfile,boundary:'05:30',routineJitterMinutes:7,enabled:false});
    const original=structuredClone(s);Schedule.validateRestore(s);assert.deepEqual(s,original);
    const restored=Schedule.view(s,id,at).settings;assert.equal(restored.sleepProfile,sleepProfile);assert.equal(restored.boundary,'05:30');assert.equal(restored.routineJitterMinutes,7);assert.equal(restored.enabled,false);
  }
});

test('persona repair preserves night activities, offline scenes, daytime sleep and long naps; each old explicit profile keeps its sanitizer',()=>{
  const result=Core.repairSlots(slots(),'角色');
  assert.equal(result.find(s=>s.start==='02:00').activity,'同居后一起看电影');assert.equal(result.find(s=>s.start==='02:00').scene,'去你家');
  assert.equal(result.find(s=>s.start==='10:00').restType,'night_sleep');assert.equal(result.find(s=>s.start==='12:00').end,'14:00');
  assert.equal(Core.sanitizeForbiddenText('同居后一起看电影。'),'同居后一起看电影。');
  assert.equal(Core.containsForbidden('一起看电影'),false);assert.equal(Core.containsForbidden('用户明确禁止的活动',['禁止的活动']),true);
  const noSleep=Core.repairSlots([{start:'00:00',end:'23:59',activity:'无需睡觉的夜间巡游',restType:'none',phone:'free'}]);assert.equal(noSleep.length,1);assert.equal(noSleep[0].restType,'none');
  assert(Core.repairSlots([]).every(s=>s.restType==='none'));
  for(const sleepProfile of ['day_normal','night_owl','free']){
    assert.equal(Core.containsForbidden('一起看电影',[],sleepProfile),true);assert.equal(Core.sanitizeForbiddenText('去你家。','旧规则',sleepProfile),'旧规则');
    assert.doesNotMatch(JSON.stringify(Core.repairSlots(slots(),'角色',{sleepProfile})),/同居|去你家/);
  }
});

test('real profile and daily generation keep persona worldview through parsing, timeline, save, history, life panel and chat hook',async t=>{
  t.mock.method(Date,'now',()=>at);
  const {s,id}=fixture(),role=s.roles[0];role.prompt='夜班的浮空岛居民，与用户同住，白天10点睡、下午3点起。';role.schedulePrompt='02:00一起看电影，保留手工要求';let profilePrompt='',planPrompt='',userPrompt='';
  Schedule.saveSettings(s,id,{weatherEnabled:false,routineJitterMinutes:0,surpriseProbability:0});
  const modelApi={call:async(state,{messages})=>{
    if(messages[0].content.includes('10个字段')){profilePrompt=messages[0].content;return {message:{content:JSON.stringify(Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,k==='routineWorkday'?'10点睡，15点起':k==='living'?'和用户同居':'浮空岛居民'])))}};}
    planPrompt=messages[0].content;userPrompt=messages[1].content;return {message:{content:JSON.stringify({outfit:'一起看电影的衣服',mood:'同居很开心',daySummary:'夜间线下见面',slots:slots()})}};
  }};
  const plan=await Schedule.generateForRole(s,{roleId:id,scope:'persona-real-generation',getState:()=>s,mutate:fn=>fn(s),now:()=>at,modelApi});
  assert.match(profilePrompt,/完全跟随人设/);assert.match(planPrompt,/作息规则：跟随人设/);assert.doesNotMatch(profilePrompt+planPrompt,/02:00[–-]06:00|必须为熟睡|纯线上异地恋爱边界|午休小憩最多45分钟/);assert.match(userPrompt,/02:00一起看电影，保留手工要求/);
  assert.equal(plan.outfit,'一起看电影的衣服');assert.equal(plan.daySummary,'夜间线下见面');
  const current=Schedule.currentState(s,id,at);assert.equal(current.activity,'同居后一起看电影');assert.equal(current.scene,'去你家');assert.equal(current.sleepProfile,'follow_persona');
  assert.equal(Schedule.currentState(s,id,Date.parse('2026-11-19T10:30:00Z')).restType,'night_sleep');
  for(const key of ['slots','originalSlots'])assert(plan[key].some(s=>s.activity==='同居后一起看电影'));
  assert(Data.data(s).history[id][0].slots.some(s=>s.activity==='同居后一起看电影'));
  const viewed=Life.view(s,id);assert.equal(viewed.schedule.settings.sleepProfile,'follow_persona');assert(viewed.schedule.timeline.some(s=>s.activity==='同居后一起看电影'));
  const ctx={getState:()=>s,roleId:id,turnNow:at,turnNotes:[]};Schedule.hooks.afterAssemble(ctx);assert.equal(ctx.turnNotes.length,1);assert.match(ctx.turnNotes[0],/去你家.*同居后一起看电影/);assert.doesNotMatch(ctx.turnNotes[0],/严格的纯线上|不在同一座城市|严禁把/);
  const copy=structuredClone(s);Schedule.validateRestore(copy);assert.deepEqual(Data.data(copy).days[id],plan);assert.equal(Schedule.currentState(copy,id,at).activity,'同居后一起看电影');
});

test('schedule hook is empty when disabled, injection disabled or plan absent, and uses the frozen turn clock',()=>{
  const {s,id}=fixture(),ctx={getState:()=>s,roleId:id,turnNow:at,turnNotes:[]};Schedule.hooks.afterAssemble(ctx);assert.deepEqual(ctx.turnNotes,[]);
  Schedule.saveForRole(s,id,{slots:slots()},at);
  Schedule.saveSettings(s,id,{enabled:false});Schedule.hooks.afterAssemble(ctx);assert.deepEqual(ctx.turnNotes,[]);
  Schedule.saveSettings(s,id,{enabled:true,injectIntoChat:false});Schedule.hooks.afterAssemble(ctx);assert.deepEqual(ctx.turnNotes,[]);
  Schedule.saveSettings(s,id,{injectIntoChat:true});Schedule.hooks.afterAssemble(ctx);assert.match(ctx.turnNotes[0],/02:30/);assert.match(ctx.turnNotes[0],/同居后一起看电影/);
});

test('persona dynamic adjustment and records retain offline activity while explicit legacy modes retain their limits',async()=>{
  for(const sleepProfile of Object.keys(Core.SLEEP_PROFILES)){
    const {s,id}=fixture();Schedule.saveSettings(s,id,{sleepProfile});Schedule.saveForRole(s,id,{slots:slots()},at);
    const before=structuredClone(Data.data(s).days[id].slots.filter(slot=>slot.endAt<=at)),prompts=[];
    await Schedule.applyScheduleChange({getState:()=>s,mutate:fn=>fn(s),roleId:id,now:()=>at,reason:'用户明确安排',modelApi:{call:async(state,{messages})=>{prompts.push(messages[0].content);return {message:{content:JSON.stringify({scheduleChanges:[{start:'03:00',end:'04:00',activity:'线下见面',scene:'去你家',restType:'none',phone:'free'}],promises:[{content:'今晚一起看电影',type:'do'}],userEvents:[{content:'来我家吃饭'}],changeNote:'线下见面'})}};}}});
    const d=Data.data(s),plan=d.days[id];assert.deepEqual(plan.slots.filter(slot=>slot.endAt<=at),before);
    if(sleepProfile==='follow_persona'){
      assert(plan.slots.some(slot=>slot.activity==='线下见面'));assert.equal(d.promises[id][0].content,'今晚一起看电影');assert.equal(d.userEvents[id][0].content,'来我家吃饭');assert.equal(plan.changes.at(-1).description,'线下见面');assert.doesNotMatch(prompts[0],/严格禁写/);
      assert(d.history[id][0].slots.some(slot=>slot.activity==='线下见面'));
    }else{assert(!plan.slots.some(slot=>slot.activity==='线下见面'));assert.equal((d.promises[id]||[]).length,0);assert.equal((d.userEvents[id]||[]).length,0);assert.match(prompts[0],/严格禁写/);}
  }
});

test('persona timeline keeps local clocks and boundaries across a daylight-saving day',()=>{
  const tz='America/New_York',raw=[{start:'00:00',end:'04:00',activity:'和用户同住的夜班',phone:'free',restType:'none'},{start:'04:00',end:'14:00',activity:'白天睡觉',restType:'night_sleep'},{start:'14:00',end:'23:59',activity:'浮空岛生活',restType:'none'}];
  const plan=Timeline.normalize(raw,'2026-11-01',tz,'00:00','角色',{sleepProfile:'follow_persona'});
  assert.equal(plan[0].startAt,Date.parse('2026-11-01T04:00:00Z'));assert.equal(plan.at(-1).endAt,Date.parse('2026-11-02T05:00:00Z'));
  assert.equal(plan.at(-1).endAt-plan[0].startAt,25*3600000);assert.equal(plan[0].activity,'和用户同住的夜班');assert(plan.some(slot=>slot.restType==='night_sleep'&&slot.end==='14:00'));
  for(let i=1;i<plan.length;i++)assert.equal(plan[i-1].endAt,plan[i].startAt);
});

test('automatic schedule job generates the implicit persona profile from an active role through the normal metadata gate',async()=>{
  const {s,id}=fixture();Schedule.saveSettings(s,id,{autoGenerate:true,weatherEnabled:false,surpriseProbability:0});
  Schedule.saveProfile(s,id,{identity:'夜班角色',living:'与用户同住'});
  s.settings.ai.sources.push({id:'job-fixture',name:'本机单测',baseUrl:'https://fixture.invalid/v1',key:'NOT_A_REAL_KEY',builtin:false});
  s.settings.ai.models.push({id:'job-model',sourceId:'job-fixture',model:'fixture',kind:'chat',capabilities:['text'],maxContextTokens:128000});s.settings.ai.assign.chat='job-model';
  let queries=0,reads=0,request;
  await Schedule.jobs[0].run({getState:()=>s,getMetadata:()=>({...s,messages:[]}),getActiveChatRoles:()=>{queries++;return [id];},readChatContext:roleId=>{assert.equal(roleId,id);reads++;return s;},mutate:fn=>fn(s),isBusy:()=>false,now:at,clock:()=>at,demoModel:false,dataDir:'e1-persona-job',modelApi:{call:async(state,options)=>{request=options.messages;return {message:{content:JSON.stringify({daySummary:'和用户同住的夜班生活',slots:slots()})}};}}});
  assert.equal(queries,1);assert.equal(reads,1);assert.match(request[0].content,/作息规则：跟随人设/);
  assert.equal(Schedule.currentState(s,id,at).activity,'同居后一起看电影');assert.equal(Data.data(s).generation[id].status,'ready');assert(Data.data(s).history[id][0].slots.some(slot=>slot.scene==='去你家'));
});
