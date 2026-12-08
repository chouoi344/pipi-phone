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
function runtimeFixture({at=Date.parse('2026-12-08T12:00:00Z'),localMode=true,initial=makeState()}={}){
  let now=at,revision=1;
  const f=mutableState(initial),runs=[];
  const original=R.runJobs;
  R.runJobs=async ctx=>runs.push({at:now,localMode:ctx.localMode});
  const runtime=Runtime.create({getState:f.read,getMetadata:f.read,getRevision:()=>revision,mutate:f.mutate,localMode,now:()=>now});
  return {runtime,...f,runs,setNow(value){now=value;},revision(value){revision=value;},restore(){R.runJobs=original;}};
}

test('单机模式禁用 API 路由全清单在路由入口返回统一 403',async t=>{
  const engine=EngineRoutes.create({localMode:true,readMeta:makeState});
  const state=StateRoutes.create({localMode:true});
  const chat=ChatRoutes.create({localMode:true});
  const android=AndroidRoutes.create({localMode:true});
  const updates=UpdatesRoutes.create({localMode:true});
  const cases=[
    ['POST /api/moments/generate',()=>chat.postMomentsGenerate({}, {},'127.0.0.1',{})],
    ['GET /api/engine/life/moments',()=>engine.getEngineLifeAlbum({},new URL('http://local/api/engine/life/moments'),'/api/engine/life/moments')],
    ...['moment.create','moment.like','moment.comment','moment.comment.delete','moment.delete','moment.notifications.read'].map(type=>['POST /api/action type='+type,()=>state.postAction({headers:{}},{},{type})]),
    ...['saveMoments','evaluateMoments','saveInteraction','evaluateContact','clearHold'].map(action=>['POST /api/engine/life action='+action,()=>engine.postEngineLife({},'127.0.0.1',{action})]),
    ...['outreach','scheduler'].map(id=>['POST /api/engine/modules id='+id,()=>engine.postEngineModules({}, {},{id})]),
    ['GET /api/engine/jobs',()=>engine.getEngineJobs({},new URL('http://local/api/engine/jobs'))],
    ['GET /api/engine/jobs/overview',()=>engine.getEngineJobsOverview({})],
    ['POST /api/engine/jobs/save',()=>engine.postEngineJobsSave({}, {},{})],
    ['POST /api/engine/jobs/delete',()=>engine.postEngineJobsDelete({}, {},{})],
    ['GET /api/android/notifications',()=>android.getAndroidNotifications({},new URL('http://local/api/android/notifications'))],
    ['GET /api/android/fcm',()=>android.getAndroidFcm({}, {})],
    ['POST /api/android/fcm/register',()=>android.postAndroidFcmRegister({}, {},'/api/android/fcm/register',{})],
    ['POST /api/android/fcm/unregister',()=>android.postAndroidFcmRegister({}, {},'/api/android/fcm/unregister',{})],
    ['GET /api/updates/status',()=>updates.getUpdatesStatus({})],
    ['GET /api/updates/check',()=>updates.getUpdatesCheck({},'127.0.0.1',new URL('http://local/api/updates/check'))],
    ['POST /api/updates/install',()=>updates.postUpdatesInstall({}, {},'127.0.0.1')]
  ];
  assert.equal(cases.length,26);
  for(const [name,call] of cases)await t.test(name,()=>assertLocalModeDenied(call));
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

test('混合表单只守卫被裁剪字段，正常动作/自拍设置可以保存',async()=>{
  const f=mutableState(),responses=[];
  const services={localMode:true,read:f.read,readMeta:f.read,mutate:f.mutate,options:{lifePreview:false},runtime:{checkChatPersonas(){},cancel(){}},metadataActions:new Set(),stateResponse:(_req,s)=>s,json:(_res,status,body)=>{responses.push({status,body});return body;}};
  const engine=EngineRoutes.create(services);
  const originalActions=R.values(f.read(),'actions');
  const changedActions={...originalActions,allowPat:!originalActions.allowPat,redpacketMaxCents:originalActions.redpacketMaxCents+100};
  await engine.postEngineModules({}, {},{id:'actions',values:changedActions});
  assert.equal(R.values(f.read(),'actions').allowPat,changedActions.allowPat);
  assert.equal(R.values(f.read(),'actions').redpacketMaxCents,changedActions.redpacketMaxCents);
  assert.equal(R.values(f.read(),'actions').allowMoments,originalActions.allowMoments);
  await assertLocalModeDenied(()=>engine.postEngineModules({}, {},{id:'actions',values:{allowMoments:!originalActions.allowMoments}}));

  const originalSelfie=R.values(f.read(),'selfie');
  const changedSelfie={...originalSelfie,defaultSize:originalSelfie.defaultSize==='1:1 2K'?'3:4 2K':'1:1 2K'};
  await engine.postEngineModules({}, {},{id:'selfie',values:changedSelfie});
  assert.equal(R.values(f.read(),'selfie').defaultSize,changedSelfie.defaultSize);
  assert.equal(R.values(f.read(),'selfie').autoMomentsPhoto,originalSelfie.autoMomentsPhoto);
  await assertLocalModeDenied(()=>engine.postEngineModules({}, {},{id:'selfie',values:{autoMomentsPhoto:!originalSelfie.autoMomentsPhoto}}));

  const role=f.read().roles[0],oldName=role.name;
  const stateRoute=StateRoutes.create(services);
  await stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,name:'正常修改角色名',momentsAutoEnabled:role.momentsAutoEnabled,momentsPhotoMode:role.momentsPhotoMode}});
  assert.notEqual(f.read().roles[0].name,oldName);
  assert.equal(f.read().roles[0].name,'正常修改角色名');
  await assertLocalModeDenied(()=>stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,momentsAutoEnabled:!role.momentsAutoEnabled}}));
  await assertLocalModeDenied(()=>stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,outreachEnabled:!role.outreachEnabled}}));
  await assertLocalModeDenied(()=>stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,permissions:{onlyChat:!role.permissions?.onlyChat}}}));
  await stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,permissions:{blocked:!role.permissions?.blocked}}});
  await stateRoute.postAction({headers:{}},{},{type:'role.save',payload:{id:role.id,permissions:{blocked:Boolean(role.permissions?.blocked)}}});

  const life=await engine.postEngineLife({},'127.0.0.1',{roleId:role.id,action:'saveConfiguration',sections:{basic:{name:'配置页正常改名',momentsPhotoMode:role.momentsPhotoMode}}});
  assert.equal(life.view.role.name,'配置页正常改名');
  await assertLocalModeDenied(()=>engine.postEngineLife({},'127.0.0.1',{roleId:role.id,action:'saveConfiguration',sections:{basic:{momentsPhotoMode:role.momentsPhotoMode==='off'?'on':'off'}}}));
  const interaction=require('../lib/engine/modules/outreach.cjs').view(f.read(),role.id).settings;
  const interactionKey=Object.keys(interaction)[0];
  const interactionChange={...interaction,[interactionKey]:typeof interaction[interactionKey]==='boolean'?!interaction[interactionKey]:interaction[interactionKey]};
  assert.throws(()=>Policy.assertLifeConfiguration(true,f.read(),role.id,{interaction:interactionChange}),{status:403,code:'LOCAL_MODE_SERVER_ONLY'});
  const moments=require('../lib/engine/modules/life-moments.cjs').view(f.read(),role.id).settings;
  const momentKey=Object.keys(moments).find(key=>typeof moments[key]==='boolean');
  assert.throws(()=>Policy.assertLifeConfiguration(true,f.read(),role.id,{moments:{...moments,[momentKey]:!moments[momentKey]}}),{status:403,code:'LOCAL_MODE_SERVER_ONLY'});
  assert.doesNotThrow(()=>Policy.assertLifeConfiguration(true,f.read(),role.id,{basic:{name:'保存别的字段',momentsPhotoMode:role.momentsPhotoMode}}));
});

test('单机 tick 忽略备份里的提醒、主动消息和朋友圈唤醒点',async()=>{
  const initial=makeState(),at=Date.parse('2026-12-08T12:00:00Z'),role=initial.roles[0],id=role.id;
  initial.engine.jobs=[{id:'old-reminder',roleId:id,status:'pending',userRequested:true,nextAt:at-1}];
  initial.engine.data.schedule.userEvents[id]=[{id:'old-user-event',status:'pending',followUpAt:at-1}];
  initial.engine.data.outreach.records[id]={nextDueAt:at-1};
  initial.engine.data.outreach.holds[id]={dueAt:at-1};
  initial.engine.data.lifeMoments.records[id]={old:{retryAt:at-1,expiresAt:at-1}};
  initial.engine.data.lifeMoments.idleRounds[id]={count:0};
  initial.engine.data.lifeMoments.roles[id]={enabled:true};
  initial.moments.push({id:'old-moment',authorId:id,visibility:'all',comments:[{id:'unanswered',authorId:'me'}]});
  const f=runtimeFixture({at,initial});
  const scheduler=R.get('scheduler'),originalJob=scheduler.jobs[0].run;
  let schedulerRuns=0;scheduler.jobs[0].run=()=>{schedulerRuns++;};
  try{
    await f.runtime.tick();
    f.setNow(at+25000);
    await f.runtime.tick();
    assert.equal(f.runs.length,1,'no stale backup task should force another 1-second/near-term tick');
    assert.equal(f.runs[0].localMode,true);
    assert.equal(schedulerRuns,0,'local mode must skip the direct scheduler dispatch');
  }finally{scheduler.jobs[0].run=originalJob;f.restore();await f.runtime.close();}
});

test('单机 tick 保留日程、记忆和红包过期的定时唤醒',async t=>{
  const at=Date.parse('2026-12-08T12:00:00Z');
  const scenarios=[
    ['schedule',state=>{state.engine.data.schedule.generation[state.roles[0].id]={retryAt:at+20000};}],
    ['memory',state=>{state.settings.modules.memory={...state.settings.modules.memory,idleReflectMinutes:5};state.engine.data.memory.cursors[state.roles[0].id]={roundsSinceExtract:1,lastTurnAt:at-6*60000,retryAt:at+20000};}],
    ['payment-expiry',state=>{const refundMs=R.values(state,'actions').refundHours*3600000;state.wallet.transactions.push({id:'pending-local-payment',roleId:state.roles[0].id,status:'pending',createdAt:at+20000-refundMs});}]
  ];
  for(const [name,prepare] of scenarios)await t.test(name,async()=>{
    const initial=makeState();prepare(initial);const f=runtimeFixture({at,initial});
    try{await f.runtime.tick();f.setNow(at+25000);await f.runtime.tick();assert.equal(f.runs.length,2,`${name} deadline must keep its wake`);}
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
