'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const loadModule=Module._load;
Module._load=function(request,...args){
  try{return loadModule.call(this,request,...args);}
  catch(error){
    if(error.message.startsWith('Could not load the "sharp" module using the win32-x64 runtime'))throw Object.assign(new Error("Cannot find module 'sharp'"),{code:'MODULE_NOT_FOUND'});
    throw error;
  }
};
const {sampleState}=require('../scripts/sample-data.cjs');
const R=require('../lib/engine/registry.cjs');
const S=require('../lib/state.cjs');
const Policy=require('../lib/local-mode-policy.cjs');
const Runtime=require('../lib/engine/runtime.cjs');
const Schedule=R.get('schedule');
const EngineRoutes=require('../lib/routes/engine.cjs');
const StateRoutes=require('../lib/routes/state.cjs');
const ChatRoutes=require('../lib/routes/chat.cjs');
const AndroidRoutes=require('../lib/routes/android.cjs');
const UpdatesRoutes=require('../lib/routes/updates.cjs');
const {Readable}=require('node:stream');

function makeState(){
  const state=sampleState();
  state.settings.timezone='UTC';
  R.defaults(state);
  state.engine.jobs=[];
  const data=state.engine.data;
  data.schedule={...data.schedule,days:data.schedule?.days||{},generation:data.schedule?.generation||{},userEvents:data.schedule?.userEvents||{},roleSettings:data.schedule?.roleSettings||{}};
  data.memory={...data.memory,cursors:data.memory?.cursors||{}};
  data.outreach={...data.outreach,records:data.outreach?.records||{},holds:data.outreach?.holds||{}};
  data.lifeMoments={...data.lifeMoments,records:data.lifeMoments?.records||{},idleRounds:data.lifeMoments?.idleRounds||{},roles:data.lifeMoments?.roles||{},comments:data.lifeMoments?.comments||{}};
  state.moments??=[];
  return state;
}
function mutableState(initial=makeState()){
  let state=initial;
  const read=()=>state;
  const mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:structuredClone(state),value};};
  return {read,mutate,state:()=>state};
}
function assertLocalModeDenied(call){
  return assert.rejects(async()=>call(),error=>error.status===403&&error.code==='LOCAL_MODE_SERVER_ONLY'&&error.message==='该功能需要连接服务器后使用');
}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function until(check){const end=Date.now()+1500;while(!check()){if(Date.now()>end)throw Error('local-mode test timed out');await sleep(2);}}
function runtimeFixture({at=Date.parse('2026-12-08T12:00:00Z'),localMode=true,companion=false,initial=makeState()}={}){
  let now=at,revision=1;
  const f=mutableState(initial),runs=[];
  const original=R.runJobs;
  R.runJobs=async ctx=>runs.push({at:now,localMode:ctx.localMode});
  const runtime=Runtime.create({getState:f.read,getMetadata:f.read,getRevision:()=>revision,mutate:f.mutate,localMode,companion,now:()=>now});
  return {runtime,...f,runs,setNow(value){now=value;},revision(value){revision=value;},restore(){R.runJobs=original;}};
}

test('单机模式仅禁用云端专属路由（FCM/Web Push/服务端自更新）并放开朋友圈/主动消息/提醒/本地通知',async t=>{
  const f=mutableState();
  const services={localMode:true,read:f.read,readMeta:f.read,mutate:f.mutate,options:{lifePreview:false},runtime:{checkChatPersonas(){},cancel(){}},metadataActions:new Set(),stateResponse:(_req,s)=>s,json:(_res,status,body)=>({status,body})};
  const engine=EngineRoutes.create(services);
  const state=StateRoutes.create(services);
  const android=AndroidRoutes.create({localMode:true});
  const updates=UpdatesRoutes.create({localMode:true});
  const blockedCases=[
    ['POST /api/push/visibility',()=>Policy.assertRoute(true,'POST','/api/push/visibility')],
    ['GET /api/android/fcm',()=>android.getAndroidFcm({}, {})],
    ['POST /api/android/fcm/register',()=>android.postAndroidFcmRegister({}, {},'/api/android/fcm/register',{})],
    ['POST /api/android/fcm/unregister',()=>android.postAndroidFcmRegister({}, {},'/api/android/fcm/unregister',{})],
    ['GET /api/updates/status',()=>updates.getUpdatesStatus({})],
    ['GET /api/updates/check',()=>updates.getUpdatesCheck({},'127.0.0.1',new URL('http://local/api/updates/check'))],
    ['POST /api/updates/install',()=>updates.postUpdatesInstall({}, {},'127.0.0.1')]
  ];
  for(const [name,call] of blockedCases)await t.test('blocked: '+name,()=>assertLocalModeDenied(call));

  const role=f.read().roles[0];
  await t.test('unlocked: GET /api/engine/jobs',async()=>{
    const res=await engine.getEngineJobs({},new URL(`http://local/api/engine/jobs?roleId=${encodeURIComponent(role.id)}`));
    assert.equal(res.status,200);assert.ok(Array.isArray(res.body.jobs));
  });
  await t.test('unlocked: GET /api/engine/jobs/overview',async()=>{
    const res=await engine.getEngineJobsOverview({});
    assert.equal(res.status,200);
  });
  await t.test('unlocked: POST /api/action moment.create',async()=>{
    const res=await state.postAction({headers:{}},{},{type:'moment.create',payload:{content:'本机模式朋友圈测试'}});
    assert.equal(res.status,200);assert.ok(f.read().moments.some(m=>m.content==='本机模式朋友圈测试'));
  });
  await t.test('unlocked: POST /api/engine/modules outreach & scheduler',async()=>{
    assert.equal((await engine.postEngineModules({},{},{id:'outreach',values:{dailyMaxPerRole:6}})).status,200);
    assert.equal((await engine.postEngineModules({},{},{id:'scheduler',values:{maxJobs:30}})).status,200);
  });
  await t.test('unlocked: GET /api/android/notifications policy allows local mode',()=>{
    assert.doesNotThrow(()=>Policy.assertRoute(true,'GET','/api/android/notifications'));
    assert.doesNotThrow(()=>Policy.assertRoute(true,'POST','/api/moments/generate'));
    assert.doesNotThrow(()=>Policy.assertRoute(true,'GET','/api/engine/life/moments'));
    assert.doesNotThrow(()=>Policy.assertLifeAction(true,'saveInteraction'));
    assert.doesNotThrow(()=>Policy.assertLifeAction(true,'saveMoments'));
  });
});

test('Android App 更新下载仍可用',async()=>{
  const android=AndroidRoutes.create({
    localMode:true,publicRelease:{android:{version:'0.1.0'}},
    androidUpdates:{latest:async()=>({version:'0.1.1'}),open:async name=>({release:{name,size:3},stream:Readable.from([Buffer.from('apk')])})},
    authorized(){},rate(){},json(_res,status,body){return {status,body};},
    pipeline:async(stream)=>{stream.destroy();}
  });
  assert.deepEqual(await android.getAndroidUpdatesLatest({}, {},'127.0.0.1'),{status:200,body:{version:'0.1.1'}});
  const headers=[];
  await android.getAndroidUpdatesApk({headers:{}},{destroyed:false,writeHead:(...args)=>headers.push(args)},'127.0.0.1','/api/android-updates/apk/latest.apk');
  assert.equal(headers[0][0],200);
  assert.equal(headers[0][1]['Content-Length'],3);
});

test('单机模式下动作/自拍/好友配置与朋友圈主动消息字段均可正常保存',async()=>{
  const f=mutableState(),responses=[];
  const services={localMode:true,read:f.read,readMeta:f.read,mutate:f.mutate,options:{lifePreview:false},runtime:{checkChatPersonas(){},cancel(){}},metadataActions:new Set(),stateResponse:(_req,s)=>s,json:(_res,status,body)=>{responses.push({status,body});return body;}};
  const engine=EngineRoutes.create(services);
  const originalActions=R.values(f.read(),'actions');
  await engine.postEngineModules({}, {},{id:'actions',values:{...originalActions,allowMoments:!originalActions.allowMoments,allowReminders:!originalActions.allowReminders}});
  assert.equal(R.values(f.read(),'actions',{localMode:true}).allowMoments,!originalActions.allowMoments);
  assert.equal(R.values(f.read(),'actions',{localMode:true}).allowReminders,!originalActions.allowReminders);

  const originalSelfie=R.values(f.read(),'selfie');
  await engine.postEngineModules({}, {},{id:'selfie',values:{...originalSelfie,autoMomentsPhoto:!originalSelfie.autoMomentsPhoto}});
  assert.equal(R.values(f.read(),'selfie').autoMomentsPhoto,!originalSelfie.autoMomentsPhoto);

  const role=f.read().roles[0];
  const stateRoute=StateRoutes.create(services);
  await stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,name:'正常修改角色名',momentsAutoEnabled:!role.momentsAutoEnabled,outreachEnabled:!role.outreachEnabled,permissions:{onlyChat:true}}});
  assert.equal(f.read().roles[0].name,'正常修改角色名');
  assert.equal(f.read().roles[0].momentsAutoEnabled,!role.momentsAutoEnabled);
  assert.equal(f.read().roles[0].outreachEnabled,!role.outreachEnabled);
  assert.equal(f.read().roles[0].permissions.onlyChat,true);

  const life=await engine.postEngineLife({},'127.0.0.1',{roleId:role.id,action:'saveConfiguration',sections:{basic:{name:'配置页正常改名',momentsPhotoMode:'off'},interaction:{dailyMaxPerRole:7},moments:{dailyMax:3}}});
  assert.equal(life.view.role.name,'配置页正常改名');
  assert.equal(life.view.role.momentsPhotoMode,'off');
});

test('单机 tick 与 wake 正常触发提醒、主动消息和朋友圈调度并支持防抖',async()=>{
  const initial=makeState(),at=Date.parse('2026-12-08T12:00:00Z'),role=initial.roles[0],id=role.id;
  initial.engine.jobs=[{id:'local-reminder',roleId:id,status:'pending',userRequested:true,nextAt:at-1}];
  initial.engine.data.outreach.records[id]={nextDueAt:at+15000};
  const f=runtimeFixture({at,initial});
  const scheduler=R.get('scheduler'),originalJob=scheduler.jobs[0].run;
  let schedulerRuns=0;scheduler.jobs[0].run=()=>{schedulerRuns++;};
  try{
    await f.runtime.tick();
    assert.equal(schedulerRuns,1,'local mode dispatches due reminders directly');
    assert.equal(f.runs.length,1);
    assert.equal(f.runs[0].localMode,true);
    // wake() forces immediate re-evaluation and debounces rapid duplicates
    assert.equal(await f.runtime.wake(),true);
    assert.equal(f.runs.length,2);
    assert.equal(await f.runtime.wake(),false,'debounced within 2s');
    assert.equal(await f.runtime.wake({force:true}),true,'force bypasses debounce');
    assert.equal(f.runs.length,3);
    f.setNow(at+25000);
    await f.runtime.tick();
    assert.equal(f.runs.length,4,'outreach/reminder deadline wakes local runtime');
  }finally{scheduler.jobs[0].run=originalJob;f.restore();await f.runtime.close();}
});

for(const companion of [false,true])test('Station 3 C01 within 1 ms of the default 24 h boundary and suspended restart companion='+companion,async()=>{
  const at=Date.parse('2026-12-08T12:00:00Z'),initial=makeState(),r=initial.roles[0],A=require('../lib/engine/actions.cjs');
  const cfg=R.values(initial,'actions'),balance=initial.wallet.balanceCents;
  assert.equal(cfg.refundHours,24);
  const create=when=>A.transfer(initial,r.id,{type:'transfer',amountCents:15},'user',cfg,when);
  const first=create(at),second=create(at+1000),deadline=at+86400000;
  let f=runtimeFixture({at,initial,companion});
  try{
    await f.runtime.tick();f.setNow(deadline-1);await f.runtime.tick();
    assert.equal(f.read().wallet.balanceCents,balance-30);
    f.setNow(deadline);await Promise.all([f.runtime.tick(),f.runtime.tick()]);
    assert.equal(f.read().wallet.balanceCents,balance-15);
    assert.equal(f.read().wallet.transactions.find(tx=>tx.id===first.id).status,'returned');
    assert.equal(f.read().wallet.transactions.find(tx=>tx.id===second.id).status,'pending');
    if(companion)assert.equal(f.runs.length,0);
  }finally{f.restore();await f.runtime.close();}
  f=runtimeFixture({at:deadline+3600000,initial:f.read(),companion});
  try{
    await f.runtime.tick();await f.runtime.tick();
    assert.equal(f.read().wallet.balanceCents,balance);
    assert.equal(f.read().wallet.transactions.find(tx=>tx.id===second.id).status,'returned');
    if(companion)assert.equal(f.runs.length,0);
  }finally{f.restore();await f.runtime.close();}
});

test('单机 tick 保留日程、记忆和红包过期的定时唤醒',async t=>{
  const at=Date.parse('2026-12-08T12:00:00Z');
  const scenarios=[
    ['schedule',state=>{state.engine.data.schedule.generation[state.roles[0].id]={retryAt:at+20000};}],
    ['memory',state=>{state.settings.modules.memory={...state.settings.modules.memory,idleReflectMinutes:5};state.engine.data.memory.cursors[state.roles[0].id]={roundsSinceExtract:1,lastTurnAt:at-6*60000,retryAt:at+20000};}],
    ['payment-expiry',state=>{const refundMs=R.values(state,'actions').refundHours*3600000;require('../lib/engine/actions.cjs').transfer(state,state.roles[0].id,{type:'transfer',amountCents:1},'user',R.values(state,'actions'),at+20000-refundMs);}]
  ];
  for(const [name,prepare] of scenarios)await t.test(name,async()=>{
    const initial=makeState();prepare(initial);const f=runtimeFixture({at,initial});
    try{await f.runtime.tick();f.setNow(at+25000);await f.runtime.tick();assert.equal(f.runs.length,2,`${name} deadline must keep its wake`);if(name==='payment-expiry')assert.equal(f.read().wallet.transactions.at(-1).status,'returned');}
    finally{f.restore();await f.runtime.close();}
  });
});

test('日程页/发消息可按需异步补生，复用 inFlight 且遵守失败次数上限与模型就绪守卫',async()=>{
  const initial=makeState(),at=Date.parse('2026-12-08T12:00:00Z'),role=initial.roles[0],id=role.id;
  initial.engine.data.schedule.generation[id]={status:'failed',day:Schedule.view(initial,id,at).today,attempts:2,retryAt:at-1};
  const f=runtimeFixture({at,initial});
  const originalGenerate=Schedule.generateForRole;
  let calls=0,options;
  Schedule.generateForRole=async(state,opts)=>{calls++;options=opts;opts.mutate(s=>{s.engine.data.schedule.days[id]={day:Schedule.view(s,id,at).today,timelineVersion:2};});return {day:Schedule.view(state,id,at).today};};
  try{
    // 未配置模型时不触发，防止白白耗尽 3 次重试上限
    assert.equal(f.runtime.ensureLocalSchedule(id),false);
    // 配置好聊天模型后即可按需补生
    f.mutate(state=>{
      state.settings.ai.sources=[{id:'src-1',name:'测试',baseUrl:'https://api.example.com/v1',key:'sk-test',kinds:['chat']}];
      state.settings.ai.models=[{id:'mod-1',sourceId:'src-1',name:'测试模型',model:'gpt-test',kind:'chat',capabilities:['text']}];
      state.settings.ai.assign={...state.settings.ai.assign,chat:'mod-1'};
    });
    // 关闭 autoGenerate 时不自动补生
    f.mutate(state=>{state.engine.data.schedule.roleSettings[id]={...(state.engine.data.schedule.roleSettings[id]||{}),autoGenerate:false};});
    assert.equal(f.runtime.ensureLocalSchedule(id),false);
    f.mutate(state=>{state.engine.data.schedule.roleSettings[id]={...(state.engine.data.schedule.roleSettings[id]||{}),autoGenerate:true};});

    // 通过好友配置页 GET /api/engine/life 也能触发按需补生
    const lifeEngine=EngineRoutes.create({localMode:true,read:f.read,readMeta:f.read,mutate:f.mutate,runtime:f.runtime,options:{},json:(res,status,body)=>({status,body})});
    await lifeEngine.getEngineLife({},new URL(`http://127.0.0.1/api/engine/life?roleId=${encodeURIComponent(id)}`));
    assert.equal(f.runtime.ensureLocalSchedule(id),true);
    await until(()=>calls===1);
    assert.equal(calls,1);
    assert.equal(options.roleId,id);
    assert.equal(options.localMode,true);
    assert.equal(options.scope,'mem');
    assert.equal(f.runtime.ensureLocalSchedule(id),false);
    f.mutate(state=>{state.engine.data.schedule.days[id]={day:Schedule.view(state,id,at).today,timelineVersion:2};});
    assert.equal(f.runtime.ensureLocalSchedule(id),false);
    f.mutate(state=>{delete state.engine.data.schedule.days[id];state.engine.data.schedule.generation[id]={status:'failed',day:Schedule.view(state,id,at).today,attempts:3,retryAt:at-1};});
    assert.equal(f.runtime.ensureLocalSchedule(id),false);
  }finally{Schedule.generateForRole=originalGenerate;f.restore();await f.runtime.close();}
});
