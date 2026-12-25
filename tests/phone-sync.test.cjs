// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {randomBytes,randomUUID}=require('node:crypto'),{setTimeout:pause}=require('node:timers/promises');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const Providers=require('../lib/providers.cjs'),Catalog=require('../lib/engine/model-catalog.cjs'),Memory=require('../lib/engine/memory-store.cjs');
const stored=require('./fixtures/stored-state.cjs');
const Scheduler=require('../lib/engine/scheduler.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const relay='https://relay.invalid/v1',history='初次相遇在云桥',persona='你经营一家名叫小巷的书店',memory='我喜欢喝杏仁牛奶';
const first='今天书店开门吗？',answer='嗯，今天开到六点。',key='QA-ONLY-'+randomUUID(),hex=()=>randomBytes(32).toString('hex');
function initial(){
  const s=S.initial();
  R.ensure(s);
  for(const module of R.list())if(module.id!=='memory'&&module.settings.some(x=>x.key==='enabled'))R.apply(s,module.id,{enabled:false});
  R.apply(s,'memory',{enabled:true});R.apply(s,'waiting',{idleSeconds:0.05,maxWaitSeconds:1});
  S.apply(s,'role.save',{name:'书店店员',prompt:persona});
  R.get('schedule').saveSettings(s,s.roles[0].id,{autoGenerate:false,weatherEnabled:false});
  S.message(s,s.roles[0],'assistant',history);
  return s;
}
async function until(check,label){
  const deadline=Date.now()+8000;
  while(Date.now()<deadline){if(await check())return;await pause(45);}
  assert.fail('timeout: '+label);
}
async function pairing(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-pair-')),apps=new Set(),requests=[];
  t.after(async()=>{
    for(const app of apps)await app.close();
    assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.match(path.basename(root),/^pipi-pair-[a-zA-Z0-9]{6}$/);
    await fs.rm(root,{recursive:true,maxRetries:3});
  });
  t.mock.method(Catalog,'resolveCapacity',async()=>({value:32000}));
  t.mock.method(Providers,'request',async(config,url,{body})=>{
    assert.equal(config.key,key);requests.push(body.messages);return {choices:[{message:{role:'assistant',content:answer}}]};
  });
  const assets=path.join(root,'phone-assets');await require('../scripts/build-assets.cjs').writeRelease(assets);
  const counts={simulateLost:false,received:0,snapshots:0};
  const http=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(new URL(url).hostname,'127.0.0.1');
    if(counts.disconnected)throw Error('simulated phone offline');
    const response=await http(url,options);
    if(counts.losePayment&&url.endsWith('/api/phone/sync')&&JSON.parse(options.body).payment){
      counts.losePayment=false;await response.text();throw Error('lost settlement receipt');
    }
    if(url.endsWith('/api/status')&&counts.legacy){
      const status=await response.json();delete status.phoneMediaFallback;delete status.phoneChunks;
      return Response.json(status);
    }
    if(url.endsWith('/api/phone/chunk')&&counts.frame)return counts.frame(JSON.parse(options.body),response);
    if(url.endsWith('/api/phone/snapshot')){counts.snapshots++;if(!response.ok)console.error('snapshot failure code:',(await response.clone().json()).code);}
    if(url.endsWith('/api/phone/sync')&&response.ok&&JSON.parse(options.body).messages.length){
      counts.received++;
      if(counts.onResponse)await counts.onResponse();
      if(counts.simulateLost){counts.simulateLost=false;await response.text();throw Error('lost acknowledgement');}
    }
    return response;
  });
  async function start(name,{phoneProfile,port=0,session,standalone=false}={}){
    const localMode=standalone||!!phoneProfile,gate=localMode?hex():null,dataDir=path.join(root,name);
    const app=createApp({host:'127.0.0.1',port,localMode,localGateSecret:gate,dataDir,phoneProfile,phoneLoopbackTest:true,
      initialState:phoneProfile?S.initial:initial,publicDir:localMode?assets:undefined,mediaTimers:false,providerUrlAllowlist:[relay]});
    apps.add(app);
    try{await app.listen();}catch(e){await app.close();apps.delete(app);throw e;}
    const origin='http://127.0.0.1:'+app.server.address().port;
    let cookie=session||(phoneProfile?'pipi_session='+phoneProfile.localToken:''),csrf='';
    async function api(route,body,status=200,attempts=0){
      const response=await http(origin+route,{method:body===undefined?'GET':'POST',headers:{
        Cookie:cookie,Connection:'close',...(counts.delta?{'X-Pipi-State-Mode':'delta','X-Pipi-Message-Coverage':'pages'}:{}),...(gate?{'X-Pipi-Local-Gate':gate}:{}),
        ...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf})
      },body:body===undefined?undefined:JSON.stringify(body)});
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      const value=await response.json();
      if(route==='/api/restore'&&response.status===409&&value.code==='BUSY'&&attempts<25){await pause(100);return api(route,body,status,attempts+1);}
      if(status==='race')return response.status;
      assert.equal(response.status,status,route+' '+(value.error||''));
      if(value.csrfToken)csrf=value.csrfToken;
      return value;
    }
    if(!session&&!phoneProfile)await api('/api/setup',{password:randomUUID(),displayName:name});
    const status=await api('/api/status');
    return {app,api,dataDir,origin,status,cookie,read:()=>stored.readState(app.db),stop:async()=>{await app.close();apps.delete(app);}};
  }
  return {start,requests,counts,http};
}
test('paired Android chat: provision once, offline restart, notify and sync completed text exactly once after lost receipt',async t=>{
  const {start,requests,counts,http}=await pairing(t);
  const server=await start('server'),remotePort=server.app.server.address().port,roleId=server.read().roles[0].id;
  const state=server.read();Memory.upsertCard(server.dataDir,state,roleId,{content:memory,locked:true,importance:1});stored.writeState(server.app.db,state);
  const {settings:{ai}}=await server.api('/api/state');
  ai.sources.push({id:'qa-relay',name:'虚构中转站',baseUrl:relay,key,builtin:false});
  ai.models.push({id:'qa-chat',sourceId:'qa-relay',model:'qa',kind:'chat',capabilities:['text'],maxContextTokens:32000});
  ai.assign.chat='qa-chat';await server.api('/api/engine/models',{ai});
  await server.api('/api/engine/jobs/save',{requestId:randomUUID(),roleId,note:'由服务器负责的提醒',schedule:{type:'once',at:new Date(Date.now()+3600000).toISOString()}});
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  assert.equal(server.status.phoneSync,1);
  const unauthorized=await http(server.origin+'/api/phone/snapshot',{method:'POST',headers:{Origin:server.origin,'Content-Type':'application/json'},body:'{}'});
  assert.equal(unauthorized.status,401);await unauthorized.text();
  const badCsrf=await http(server.origin+'/api/phone/snapshot',{method:'POST',headers:{Cookie:server.cookie,Origin:server.origin,'Content-Type':'application/json'},body:'{}'});
  assert.equal(badCsrf.status,403);await badCsrf.text();
  await server.api('/api/phone/snapshot',{installationId:randomUUID(),session:profile.session,dataVersion:profile.dataVersion},409);
  await server.api('/api/phone/sync',{installationId:profile.installationId,session:hex(),dataVersion:profile.dataVersion,after:0,messages:[]},409);
  const phone=await start('phone',{phoneProfile:profile});
  assert.ok(phone.status.localMode&&phone.status.authenticated);
  assert.equal(server.read().engine.jobs.filter(j=>j.note==='由服务器负责的提醒').length,1);
  assert.equal(phone.read().engine.jobs.length,0);
  assert.equal(counts.snapshots,1);
  const local=await phone.api('/api/state');
  assert.ok(!JSON.stringify(local).includes(key));assert.ok(!JSON.stringify(phone.read()).includes(key));
  assert.ok(Memory.listCards(phone.dataDir,local,roleId).some(c=>c.content===memory));
  await phone.api('/api/restore',{backup:{},confirm:true},409);
  const epoch=phone.app.db.prepare("SELECT value FROM meta WHERE key='chatEpoch'").get().value;
  const namespace=JSON.stringify(['paired',phone.status.appearance.installationId,phone.status.phoneProfileId,phone.status.appSessionScope,epoch]);
  const id='p2_'+epoch+'_'+randomUUID(),row={roleId,requestId:id,phase:'sending',stamp:randomUUID(),text:'配对资料下待发'};
  const box='/api/chat/local-outbox';
  assert.equal((await phone.api(box,{op:'put',namespace,roleId,id,row:{...row,cookie:profile.cookie,apiKey:key}})).result,true);
  await server.stop();await phone.stop();
  const offline=await start('phone',{phoneProfile:profile});
  assert.deepEqual((await offline.api(box,{op:'list',namespace})).result,[row]);
  await offline.api(box,{op:'list',namespace:namespace.replace('paired','local')},409);
  assert.equal((await offline.api(box,{op:'remove',namespace,roleId,id})).result,true);
  const notice='/api/android/notifications?name=0&preview=0';
  await offline.api('/api/engine/jobs/save',{requestId:randomUUID(),roleId,note:'只保存在本机的提醒',schedule:{type:'once',at:new Date(Date.now()+3600000).toISOString()}});
  assert.equal(offline.read().engine.jobs.filter(j=>j.note==='只保存在本机的提醒').length,1);
  const {cursor}=await offline.api(notice);
  const send={roleId,text:first,requestId:randomUUID()};
  const receipt=await offline.api('/api/chat',send);
  assert.equal(receipt.accepted,true);
  await until(()=>offline.read().messages.find(m=>m.content===answer),'local reply');
  assert.equal(requests.length,1);
  for(const marker of [persona,history,memory,first])assert.ok(JSON.stringify(requests[0]).includes(marker),marker);
  const alerts=await offline.api(notice+'&cursor='+cursor);
  assert.deepEqual(alerts.messages.map(m=>m.roleId),[roleId]);
  assert.equal(alerts.messages[0].preview,undefined);
  assert.ok(!JSON.stringify(offline.read()).includes(key));
  for(const file of ['pipi.sqlite','pipi.sqlite-wal']){
    const bytes=await fs.readFile(path.join(offline.app.dataDir,file));
    for(const secret of [key,profile.key,profile.cookie,profile.localToken])assert.ok(!bytes.includes(secret),'secret persisted in '+file);
  }
  await offline.stop();
  const remote=await start('server',{port:remotePort,session:server.cookie});
  assert.equal(remote.read().engine.jobs.filter(j=>j.note==='只保存在本机的提醒').length,0);
  // This simulates an independent append on the original server while the phone was disconnected.
  const role=remote.read().roles[0],remoteState=remote.read();S.message(remoteState,role,'assistant','另一台设备的新记录');
  stored.writeState(remote.app.db,remoteState);
  counts.simulateLost=true;
  const resumed=await start('phone',{phoneProfile:profile});
  await until(()=>counts.received===1,'receipt lost after server commit');
  assert.equal(remote.read().messages.filter(x=>x.content===first).length,1);
  const after=()=>resumed.api('/__local/phone-status',{});
  assert.ok((await after()).pending>0);
  await resumed.api('/__local/wake',{});
  await until(async()=>counts.received>=2&&(await after()).pending===0,'idempotent retry');
  for(const app of [remote,resumed]){
    const rows=app.read().messages;
    for(const marker of [history,first,answer,'另一台设备的新记录'])assert.equal(rows.filter(x=>x.content===marker).length,1,marker);
    assert.equal(rows.find(x=>x.content===first).id,receipt.messageId);
    assert.ok(rows.findIndex(x=>x.content===first)<rows.findIndex(x=>x.content===answer));
  }
  assert.equal(requests.length,1);assert.equal(counts.snapshots,1);
  // A late recall carries an ID and timestamp only, both after a completed
  // sync and before the first upload. Dropped receipts cannot resurrect it.
  await resumed.api('/api/action',{type:'message.recall',payload:{id:receipt.messageId}});
  await resumed.api('/__local/wake',{});
  await until(()=>remote.read().messages.some(m=>m.id===receipt.messageId&&m.meta?.kind==='recalled'),'recall after delivery');
  assert.ok(!JSON.stringify(remote.read().messages).includes(first));
  const backupRows=remote.read();
  for(let i=0;i<73;i++)S.message(backupRows,backupRows.roles[0],'user','分页同步 '+i);
  const recalled=S.message(backupRows,backupRows.roles[0],'user','这句不能同步给手机');
  stored.writeState(remote.app.db,backupRows);
  await remote.api('/api/action',{type:'message.recall',payload:{id:recalled.id}});
  await resumed.api('/__local/wake',{});
  await until(()=>resumed.read().messages.filter(m=>m.content.startsWith('分页同步 ')).length===73,'paged delta');
  assert.ok(!JSON.stringify(resumed.read().messages).includes('这句不能同步给手机'));
  assert.equal(new Set(resumed.read().messages.map(m=>m.id)).size,resumed.read().messages.length);
  assert.equal(requests.length,1);
  // A late server delivery should ring once, without replaying read or
  // expired lines from the same batch, even on an older Android shell.
  const priorCursor=(await resumed.api(notice+'&stack=1')).cursor;
  const incoming=remote.read(),rr=incoming.roles[0];
  const seenId=S.message(incoming,rr,'assistant','服务器已读消息','text',{createdAt:Date.now()}).id;
  S.message(incoming,rr,'assistant','过期的提醒','text',{createdAt:Date.now()-3700000});
  const freshId=S.message(incoming,rr,'assistant','服务端待提醒','text',{createdAt:Date.now()-120000}).id;
  rr.unread=2;delete rr.manualUnread;
  stored.writeState(remote.app.db,incoming);
  await resumed.api('/__local/wake',{});
  await until(()=>resumed.read().messages.some(m=>m.id===freshId),'server unread');
  const push=await resumed.api(notice+'&stack=1&cursor='+priorCursor);
  assert.deepEqual(push.messages.map(m=>m.id),[freshId]);
  assert.equal(push.messages[0].preview,undefined);
  assert.ok(!push.conversations[0].unreadIds.includes(seenId));
  const legacy=await resumed.api(notice+'&cursor='+priorCursor);
  assert.deepEqual(legacy.messages.map(m=>m.id),[freshId]);
  assert.deepEqual((await resumed.api(notice+'&stack=1&cursor='+push.cursor)).messages,[]);
  await resumed.api('/api/action',{type:'conversation.read',payload:{roleId,throughMessageId:freshId}});
  const latest=remote.read();
  const newerId=S.message(latest,latest.roles[0],'assistant','下一条').id;
  latest.roles[0].unread=3;
  stored.writeState(remote.app.db,latest);
  await resumed.api('/__local/wake',{});
  await until(()=>resumed.read().messages.some(m=>m.id===newerId)&&remote.read().roles[0].unread===1,'read through visible message only');
  assert.equal(resumed.read().roles[0].unread,1);
  await resumed.stop();
  await assert.rejects(start('phone',{phoneProfile:{...profile,installationId:randomUUID()}}));
  await assert.rejects(start('phone',{phoneProfile:{...profile,origin:'https://other.invalid'}}));
  const reopened=await start('phone',{phoneProfile:profile});
  await reopened.api('/api/logout',{});
  await reopened.stop();
  const loggedOut=await start('phone',{phoneProfile:profile});
  assert.equal(loggedOut.status.authenticated,false);
  assert.equal(loggedOut.status.phonePaired,true);
  await loggedOut.api('/api/state',undefined,401);
  assert.equal(counts.snapshots,1);
  const other=await start('second-phone',{phoneProfile:{...profile,localToken:hex(),key:hex()}});
  assert.equal(other.read().messages.filter(m=>m.content===answer).length,1);
  assert.ok(!JSON.stringify(other.read().messages).includes('这句不能同步给手机'));
  // The original credential is no longer valid. No new outbox is sent to an
  // unverified peer, and this profile can only be reopened by pairing again.
  await remote.api('/api/logout',{});
  await other.api('/__local/wake',{});
  await until(async()=>!(await other.api('/api/status')).authenticated,'server session revoked');
  await other.api('/api/state',undefined,401);
  assert.equal(requests.length,1);
  const replace=await start('replacement');
  const replaceProfile={...profile,origin:replace.origin,cookie:replace.cookie,localToken:hex(),key:hex(),
    installationId:replace.status.appearance.installationId,dataVersion:replace.status.phoneDataVersion,session:replace.status.appSessionScope};
  const before=await replace.api('/api/backup',{includeModelKeys:false});
  const oldPhone=await start('old-phone',{phoneProfile:replaceProfile});
  const version=async()=>(await replace.api('/api/status')).phoneDataVersion;
  const fail=()=>replace.api('/api/restore',{backup:before,confirm:true},500);
  replace.app.db.exec("CREATE TRIGGER abort_phone_retire AFTER INSERT ON meta WHEN new.key='phoneDataVersion' BEGIN SELECT raise(ABORT,'simulated storage error'); END;");
  try{await fail();assert.equal(await version(),replaceProfile.dataVersion);}
  finally{replace.app.db.exec('DROP TRIGGER abort_phone_retire');}
  await replace.api('/api/restore',{backup:before,confirm:true});
  const nextVersion=await version();
  assert.notEqual(nextVersion,replaceProfile.dataVersion);
  const stale={id:randomUUID(),roleId:replace.read().roles[0].id,content:'不应混入已恢复的旧备份',sender:'user',createdAt:Date.now()};
  await replace.api('/api/phone/sync',{installationId:replaceProfile.installationId,session:replaceProfile.session,
    dataVersion:replaceProfile.dataVersion,after:0,messages:[stale]},409);
  await oldPhone.api('/__local/wake',{});
  await until(async()=>!(await oldPhone.api('/api/status')).authenticated,'old profile revoked after restore');
  assert.ok(!replace.read().messages.find(m=>m.id===stale.id));
  await oldPhone.stop();
  const fresh=await start('new-phone',{phoneProfile:{...replaceProfile,dataVersion:nextVersion,localToken:hex(),key:hex()}});
  assert.ok(fresh.status.authenticated);assert.ok(!fresh.read().messages.find(m=>m.id===stale.id));
});

test('配对日程 HTTP 直调与交付钩均无写入，衣柜和独立本机可用',async t=>{
  const {start,requests}=await pairing(t);
  const server=await start('schedule-server'),roleId=server.read().roles[0].id;
  const phoneProfile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const phone=await start('schedule-phone',{phoneProfile});
  const before=phone.read(),schedule=R.get('schedule');
  for(const action of ['generate','generateProfile','save','saveSettings','saveProfile','restoreProfileBackup','refreshWeather','savePromise','saveEvent']){
    const result=await phone.api('/api/engine/schedule',{roleId,action,fillMissing:true},403);
    assert.equal(result.code,'PHONE_PAIRED');
  }
  for(const sections of [{schedule:{enabled:false}},{profile:{identity:'写入'}}])
    await phone.api('/api/engine/life',{roleId,action:'saveConfiguration',sections},403);
  await phone.api('/api/engine/modules',{id:'schedule',values:{autoGenerate:false}},403);
  await phone.api('/api/engine/modules',{id:'outreach',values:{maxUnanswered:2}},403);
  await phone.api('/api/engine/life',{roleId,action:'saveConfiguration',sections:{interaction:{enabled:false}}},403);
  await phone.api('/api/engine/life',{roleId,action:'saveInteraction',values:{enabled:false}},403);
  await phone.api('/api/action',{type:'role.save',payload:{id:roleId,outreachEnabled:!before.roles[0].outreachEnabled}},403);
  schedule.hooks.afterDeliver({companion:true,kind:'chat',text:'明天一起去看展吧',roleId,getState:()=>assert.fail('配对不进入调整流程')});
  const after=phone.read();
  assert.deepEqual(after.engine.data.outreach,before.engine.data.outreach);
  assert.deepEqual(after.settings.modules.outreach,before.settings.modules.outreach);
  assert.deepEqual(after.engine.data.schedule,before.engine.data.schedule);assert.equal(after.revision,before.revision);assert.equal(requests.length,0);
  await phone.api('/api/engine/schedule',{roleId,action:'addWardrobe',item:{description:'白衬衫'}});
  assert.equal(phone.read().engine.data.schedule.wardrobes[roleId].length,1);
  const standalone=await start('schedule-standalone',{standalone:true}),own=standalone.read().roles[0].id;
  await standalone.api('/api/engine/schedule',{roleId:own,action:'saveProfile',profile:{identity:'店员'}});
  assert.equal(standalone.read().engine.data.schedule.profiles[own].identity,'店员');
  await standalone.api('/api/engine/modules',{id:'outreach',values:{maxUnanswered:2}});
  await standalone.api('/api/engine/life',{roleId:own,action:'saveConfiguration',sections:{interaction:{enabled:false}}});
  assert.equal(standalone.read().settings.modules.outreach.maxUnanswered,2);
  assert.equal(R.get('outreach').enabled(standalone.read(),own),false);
});

test('server keeps autonomous tasks, companion runs only local reminders, independent standalone still runs jobs',async t=>{
  const jobs=t.mock.method(R,'runJobs',async()=>{});
  for(const [localMode,companion] of [[false,false],[true,true],[true,false]]){
    const state=initial(),role=state.roles[0],start=Date.now();
    Scheduler.add(state,role.id,{userRequested:true,note:'确认约定',schedule:{type:'once',at:new Date(start+60000).toISOString()}},start);
    const before=jobs.mock.callCount();
    const runtime=Runtime.create({getState:()=>state,getMetadata:()=>state,now:()=>start+100000,
      mutate:fn=>({state,value:fn(state)}),localMode,companion});
    try{
      await runtime.tick();await runtime.wake({force:true});
      assert.equal(state.messages.filter(m=>m.content==='确认约定').length,1);
      assert.equal(jobs.mock.callCount()-before,companion?0:2);
      if(companion)assert.equal(runtime.ensureLocalSchedule(role.id),false);
    }finally{await runtime.close();}
  }
});

async function devices(t,syncMedia=false){
  const f=await pairing(t),server=await f.start('server');
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId,syncMedia};
  const pair=()=>f.start('phone',{phoneProfile:profile});
  const phone=await pair(),roleId=server.read().roles[0].id;
  return {...f,pair,phone,server,profile,roleId};
}
function append(app,fn){
  const state=app.read(),role=state.roles[0];
  const result=fn(state,role);
  stored.writeState(app.app.db,state);
  return result;
}
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const Media=require('../lib/media-store.cjs');
const wake=app=>app.api('/__local/wake',{});
const statusOf=app=>app.api('/__local/phone-status',{});
const lookup=(app,msg)=>app.read().messages.find(row=>row.id===msg.id);

test('phone sync preserves same-chat text replies without forwarding a quoted snapshot or restoring a recalled line',async t=>{
  const {phone,server}=await devices(t);
  const [old,reply]=append(phone,(s,r)=>{
    const old=S.message(s,r,'user','留一盏灯');
    return [old,S.message(s,r,'assistant','好','text',{meta:{quote:{...S.quote(s,r.id,old.id),content:'未核实的副本'}}})];
  });
  await wake(phone);await until(()=>lookup(server,reply),'reply');
  assert.equal(lookup(server,reply).meta?.quote?.content,'留一盏灯');
  await phone.api('/api/action',{type:'message.recall',payload:{id:old.id}});
  await wake(phone);await until(()=>lookup(server,old).meta?.kind==='recalled','recall');
  assert.equal(lookup(server,reply).meta.quote.unavailable,'recalled');
  assert.equal(lookup(server,reply).meta.quote.content,'');
});

test('paired media is opt-in, bidirectional, localizes bytes and never retries a delivered action after a lost receipt',async t=>{
  const {phone,server,roleId,requests,counts}=await devices(t,true);
  assert.equal(server.status.phoneMediaSync,1);
  const audio='data:audio/wav;base64,'+(await fs.readFile(path.join(__dirname,'../lib/engine/assets/model-test.wav'))).toString('base64');
  const [pic,vo]=append(phone,(s,r)=>[
    S.message(s,r,'user',Media.saveImage(phone.dataDir,png),'image'),
    S.message(s,r,'user','早安','voice',{meta:{audio:Media.saveAudio(phone.dataDir,audio),durationMs:1350,transcript:'早安',forwardedFromRole:true,voiceEmotion:'平静'}})
  ]);
  const attached=append(server,(s,r)=>S.message(s,r,'assistant','树上的鸟','text',{meta:{image:Media.saveImage(server.dataDir,png)}}));
  assert.equal((await statusOf(phone)).pending,2);
  counts.simulateLost=true;
  await wake(phone);await until(()=>counts.received===1,'lost media acknowledgement');
  await wake(phone);await until(()=>lookup(phone,attached)&&lookup(server,vo),'two-way media');
  assert.equal(server.read().messages.filter(m=>m.id===pic.id).length,1);
  assert.equal(Media.toDataUrl(server.dataDir,lookup(server,pic).content),png);
  assert.equal(Media.toDataUrl(phone.dataDir,lookup(phone,attached).meta.image),png);
  const saved=lookup(server,vo);
  assert.equal(saved.meta.forwardedFromRole,true);
  assert.equal(saved.meta.transcript,'早安');assert.equal(saved.meta.durationMs,1350);
  assert.equal(Media.toAudioDataUrl(server.dataDir,saved.meta.audio).split(',')[1],audio.split(',')[1]);
  assert.equal((await statusOf(phone)).pending,0);
  await phone.api('/api/action',{type:'message.recall',payload:{id:pic.id}});
  await phone.api('/api/action',{type:'message.recall',payload:{id:vo.id}});
  await wake(phone);await until(()=>lookup(server,pic).meta?.kind==='recalled'&&lookup(server,vo).meta?.kind==='recalled','media recall');
  for(const m of [pic,vo]){
    const row=lookup(server,m);
    assert.equal(row.type,'text');assert.equal(row.meta.recalledType,m.type);
    assert.ok(!JSON.stringify(row).includes('/api/media/'));
  }
  assert.equal(requests.length,0);
  assert.equal(server.read().wallet.transactions.length,0);
  assert.equal(server.read().roles[0].id,roleId);
});

test('default attachment sync downgrades silently and never sweeps either old attachment window',async t=>{
  const {phone,server,profile,pair,counts}=await devices(t);
  counts.legacy=true;
  const send=target=>append(target,(s,r)=>S.message(s,r,'user',Media.saveImage(target.dataDir,png),'image'));
  const p=send(phone),q=send(server);
  const normal=append(phone,(s,r)=>S.message(s,r,'user','你好'));
  await wake(phone);await until(()=>lookup(server,normal),'ordinary text');
  assert.ok(!lookup(phone,q)&&!lookup(server,p));
  const late=send(phone);await phone.stop();
  const later=send(server);counts.legacy=false;Object.assign(profile,{localToken:hex(),syncMedia:true});
  const enabled=await pair();
  const fresh=send(enabled),freshRemote=send(server);
  await wake(enabled);await until(()=>lookup(server,fresh)&&lookup(enabled,freshRemote),'only new pictures');
  assert.ok(!lookup(server,late)&&!lookup(enabled,later));
  assert.ok(!lookup(server,p)&&!lookup(enabled,q));
  await enabled.stop();Object.assign(profile,{localToken:hex(),syncMedia:false});
  const disabled=await pair(),privatePic=send(disabled),after=append(disabled,(s,r)=>S.message(s,r,'user','后续文字'));
  await wake(disabled);await until(()=>lookup(server,after),'text after opt-out');
  assert.ok(lookup(server,privatePic));
});

test('a recall during an outstanding sync queues its own exchange without an extra wake',async t=>{
  const {server,phone,counts}=await devices(t);
  const before=append(phone,(s,r)=>S.message(s,r,'user','还在路上'));
  const barrier=Promise.withResolvers();
  counts.onResponse=()=>barrier.promise;
  try{
    await wake(phone);
    await until(()=>counts.received&&lookup(server,before),'response in flight');
    await phone.api('/api/action',{type:'message.recall',payload:{id:before.id}});
    assert.equal((await statusOf(phone)).pending,1);
  }finally{counts.onResponse=null;barrier.resolve();}
  await until(()=>lookup(server,before)?.meta?.kind==='recalled','background recall');
});

test('phone history cannot displace a server unread and a silent receipt clears it',async t=>{
  const {server,phone,roleId}=await devices(t);
  const remote=append(server,(s,r)=>{r.unread=1;r.muted=true;return S.message(s,r,'assistant','这条还没读');});
  const local=append(phone,(s,r)=>S.message(s,r,'assistant','在本机的回复'));
  await wake(phone);await until(()=>lookup(phone,remote)&&lookup(server,local),'overlap');
  assert.equal(phone.read().roles[0].unread,1);
  assert.ok(phone.app.db.prepare('SELECT received FROM phone_log WHERE id=?').get(remote.id).received<0);
  await phone.api('/api/action',{type:'conversation.read',payload:{roleId,throughMessageId:remote.id}});
  await wake(phone);await until(()=>server.read().roles[0].unread===0,'silent receipt');
});

test('initial phone copy keeps text despite missing and corrupt historical images',async t=>{
  const f=await pairing(t),server=await f.start('server');
  const media=Media.saveImage(server.dataDir,png);
  const rows=append(server,(s,r)=>[media,'/api/media/'+'b'.repeat(64)+'.png'].map(src=>S.message(s,r,'user',src,'image')));
  const file=Media.describeMediaFile(server.dataDir,path.basename(media));
  await fs.writeFile(file.path,'damaged fixture');
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const phone=await f.start('phone',{phoneProfile:profile});
  assert.ok(phone.read().messages.some(m=>m.content===history));
  for(const row of rows)assert.ok(lookup(phone,row)?.meta?.expired);
  assert.equal((await statusOf(phone)).unavailable,2);
  assert.equal(await fs.readFile(file.path,'utf8'),'damaged fixture');
});

test('1C reverse read in empty and nonempty sync keeps L and B and withdraws only A',async t=>{
  const f=await pairing(t),server=await f.start('server');
  const roleId=server.read().roles[0].id;
  const {settings:{ai}}=await server.api('/api/state');
  ai.sources.push({id:'qa-relay',name:'测试',baseUrl:relay,key,builtin:false});
  ai.models.push({id:'qa-chat',sourceId:'qa-relay',model:'qa',kind:'chat',capabilities:['text'],maxContextTokens:32000});
  ai.assign.chat='qa-chat';await server.api('/api/engine/models',{ai});
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const phone=await f.start('phone',{phoneProfile:profile});
  const send=async(device,text)=>{
    const before=device.read().messages.at(-1).id;
    await device.api('/api/chat',{roleId,text,requestId:randomUUID()});
    await until(()=>{const m=device.read().messages.at(-1);return m.id!==before&&m.sender==='assistant'&&m.content===answer;},text);
    return device.read().messages.at(-1);
  };
  const L=await send(phone,'本机 L'),A=await send(server,'来信 A');
  await wake(phone);await until(()=>lookup(phone,A),'A arrived');
  assert.equal(phone.read().roles[0].unread,2);
  const read=async m=>server.api('/api/action',{type:'conversation.read',payload:{roleId,throughMessageId:m.id}});
  await read(A);
  const B=await send(server,'来信 B');await wake(phone);await until(()=>lookup(phone,B),'B arrived');
  const inbox=async()=> (await phone.api('/api/android/notifications?stack=1&name=0')).conversations.find(r=>r.id===roleId);
  assert.equal(phone.read().roles[0].unread,2);
  assert.deepEqual((await inbox()).unreadIds,[B.id,L.id]);
  await phone.api('/api/action',{type:'message.delete',payload:{id:A.id}});
  assert.equal(phone.read().roles[0].unread,2,'deleting acknowledged A cannot consume local L');
  assert.deepEqual((await inbox()).unreadIds,[B.id,L.id]);
  const revision=phone.read().revision;await read(B);await wake(phone);
  await until(()=>phone.read().roles[0].unread===1,'empty round read');
  assert.ok(phone.read().revision>revision);assert.deepEqual((await inbox()).unreadIds,[L.id]);
  await wake(phone);await pause(350);assert.equal(phone.read().roles[0].unread,1);
  await phone.api('/api/action',{type:'conversation.read',payload:{roleId,throughMessageId:L.id}});
  assert.equal(phone.read().roles[0].unread,0);
});
test('1C oversized image and missing voice keep searchable descriptions, IDs and quotes, no original bytes',async t=>{
  const {phone,server}=await devices(t);
  const ref=Media.saveImage(server.dataDir,png);
  await fs.truncate(path.join(server.dataDir,'media',ref.split('/').at(-1)),8*1024*1024+1);
  const [pic,vo]=append(server,(s,r)=>{
    const picture=S.message(s,r,'user',ref,'image',{meta:{caption:'窗外的晚霞'}});
    return [picture,S.message(s,r,'user','','voice',{meta:{durationMs:880,audio:'/api/media/'+'a'.repeat(64)+'.wav',transcript:'天黑了',quote:S.quote(s,r.id,picture.id)}})];
  });
  await wake(phone);await until(()=>lookup(phone,vo),'media stub');
  const image=lookup(phone,pic),voice=lookup(phone,vo);
  assert.equal(image.type,'image');assert.equal(image.content,'');assert.equal(image.meta.caption,'窗外的晚霞');
  assert.equal(image.meta.expired.reason,'tooLarge');assert.equal(voice.meta.expired.reason,'missing');
  assert.equal(voice.meta.quote.messageId,pic.id);assert.equal(voice.meta.quote.expired.reason,'tooLarge');
  assert.equal(voice.meta.transcript,'天黑了');assert.equal(voice.meta.durationMs,880);
  assert.doesNotMatch(JSON.stringify([image,voice]),/\/api\/media|base64/);
  const backup=await phone.api('/api/backup');
  const restored=S.validateBackup(backup,phone.read(),{restore:true});
  assert.equal(restored.messages.find(m=>m.id===pic.id).meta.expired.reason,'tooLarge');
});

for(const count of [192,193,385])test('idle read probes rotate at 60 seconds and reach final ID '+count,async t=>{
  const delays=[],original=setTimeout;
  t.mock.method(globalThis,'setTimeout',(fn,ms,...args)=>{
    if(new Error().stack.includes('phone-sync.cjs:')&&[250,60000].includes(ms)){
      delays.push(ms);return original(fn,60000,...args);
    }
    return original(fn,ms,...args);
  });
  const {server,phone,roleId}=await devices(t);
  const last=server.read().messages.find(m=>m.sender==='assistant'&&m.content===history);
  await server.api('/api/action',{type:'conversation.read',payload:{roleId,throughMessageId:last.id}});
  const db=phone.app.db,insert=db.prepare('INSERT INTO phone_unread(id,role_id,remote) VALUES(?,?,1)');
  db.exec('BEGIN');
  for(let i=1;i<count;i++)insert.run(randomUUID(),roleId);
  insert.run(last.id,roleId);db.exec('COMMIT');
  const pending=()=>!!db.prepare('SELECT 1 FROM phone_unread WHERE id=?').get(last.id);
  delays.length=0;
  for(let i=0;i<Math.ceil(count/192);i++){
    assert.ok(pending());await wake(phone);
    await until(()=>delays.length>i,'next idle interval');
    assert.equal(delays[i],60000);
  }
  assert.equal(pending(),false);
  assert.equal(db.prepare('SELECT count(*) n FROM phone_unread WHERE remote=1').get().n,count-1);
  await wake(phone);await until(()=>delays.length>Math.ceil(count/192),'idle after final receipt');
  assert.ok(delays.every(ms=>ms===60000));
});

test('离线遗忘同步到另一端，旧内容不回流，反悔可同步，破坏性清空只在本端生效',async t=>{
  const {phone,server,roleId:id,pair}=await devices(t);
  const topic='琥珀哨兵Z17',content='用户喜欢'+topic;
  for(const device of [server,phone])append(device,s=>{
    Memory.upsertCard(device.dataDir,s,id,{id:'paired',content,origin:'auto'});
    Memory.upsertCard(device.dataDir,s,id,{id:'other',content:'本地自动卡',origin:'auto'});
  });
  const card=(device,key='paired')=>Memory.getCard(device.dataDir,device.read(),id,key);
  await phone.stop();
  append(server,s=>Memory.setCardStatus(server.dataDir,s,id,'paired',{status:'forgotten'}));
  const local=await pair();
  append(local,(s,role)=>S.message(s,role,'user','我喜欢'+topic));
  await wake(local);
  await until(()=>card(local)?.status==='forgotten','收到离线期间的遗忘标记');
  assert.equal(card(server).status,'forgotten');
  assert.ok(!JSON.stringify(Memory.exportLivingMemoryJson(local.dataDir,local.read(),id)).includes(topic));
  append(local,s=>Memory.setCardStatus(local.dataDir,s,id,'paired',{status:'active'}));
  await wake(local);
  await until(()=>card(server)?.status==='active','服务器收到反悔');
  await local.api('/api/action',{type:'conversation.clear',payload:{...require('./fixtures/action-drafts.cjs').conversation(local.read(),id),forgetMemories:true}});
  await wake(local);assert.equal(card(local,'other'),null);
  assert.equal(card(server,'other').status,'active');assert.equal(card(server).status,'active');
  assert.ok(server.read().messages.some(m=>m.content===history));
});

test('Station 3 C03/C06 only a verified returning owner can review, discard or manually recover a locked draft',async t=>{
  const {start,phone,profile,roleId,requests}=await devices(t);
  const box='/api/chat/local-outbox',epoch=phone.app.db.prepare("SELECT value FROM meta WHERE key='chatEpoch'").get().value;
  const namespace=p=>JSON.stringify(['paired',p.status.appearance.installationId,p.status.phoneProfileId,p.status.appSessionScope,epoch]);
  for(const cap of [phone.status,await phone.api('/api/account')]){
    assert.equal(cap.canRestore,false);assert.equal(cap.canChangePassword,false);assert.equal(cap.sessionOwner,'device');
    assert.equal(cap.jobOwner,'server');assert.equal(cap.jobSettingsSynced,false);
  }
  for(const phase of ['unknown','sending']){
    const row={roleId,requestId:'p2_'+epoch+'_'+randomUUID(),text:'不自动发出'+phase,stamp:hex(),phase};
    await phone.api(box,{op:'put',namespace:namespace(phone),roleId,id:row.requestId,row});
  }
  await phone.stop();
  const next={...profile,localToken:hex()};
  for(const bad of [{key:hex()},{installationId:randomUUID()},{dataVersion:randomUUID()},{session:hex()}])
    await assert.rejects(start('phone',{phoneProfile:{...next,...bad}}));
  const again=await start('phone',{phoneProfile:next});
  const command=async(op,row={})=>(await again.api(box,{...row,namespace:namespace(again),op})).result;
  await again.api(box,{namespace:namespace(phone),op:'review'},409);
  assert.deepEqual(await command('list'),[]);
  const old=await command('review');assert.equal(old.length,2);
  assert.ok(await command('recover',old[0]));assert.ok(await command('discard',old[1]));
  assert.equal((await command('list'))[0].phase,'unknown');assert.deepEqual(await command('review'),[]);
  await wake(again);await pause(350);assert.equal(requests.length,0);
  assert.ok(!again.read().messages.some(m=>m.content.includes('不自动发出')));
  await again.api('/api/logout',{});
  assert.equal(again.app.db.prepare('SELECT count(*) AS n FROM local_outbox').get().n,0);
});

function largeImage(device,bytes,fill){
  const data=Buffer.alloc(bytes,fill);
  Buffer.from(png.split(',')[1],'base64').copy(data);
  return Media.saveImage(device.dataDir,'data:image/png;base64,'+data.toString('base64'));
}
test('Station 3 C04/B17/B25 >88 MiB snapshot, rejected corruption, lost chunk, verified resume and both directions of >8 MiB',async t=>{
  const {start,counts,requests}=await pairing(t),server=await start('server'),MiB=1024*1024;
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const files=[largeImage(server,46*MiB,5),largeImage(server,45*MiB,6)];
  const semantic={meaning:'晚安',tags:['月亮'],usage:'告别',private:'不应传输'};
  append(server,(s,r)=>{
    for(const ref of files)S.message(s,r,'user',ref,'image');
    s.stickers=[{id:'private-sticker',name:'私人名字',image:Media.saveImage(server.dataDir,png)}];
    S.message(s,r,'user',s.stickers[0].image,'image',{meta:{stickerId:'private-sticker',stickerSemantic:semantic}});
  });
  counts.frame=async(q,r)=>{
    if(q.file<0||q.index!==3)return r;
    const data=await r.json();data.digest='0'.repeat(64);return Response.json(data);
  };
  await assert.rejects(start('phone',{phoneProfile:profile}),{code:'PHONE_CHUNK'});
  const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync(path.join(server.dataDir,'../phone/pipi.sqlite'),{readOnly:true});
  try{
    assert.equal(db.prepare("SELECT count(*) n FROM meta WHERE key IN ('password','phoneRead','phoneSent','phoneProfile')").get().n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM messages').get().n,0);
  }finally{db.close();}
  const seen=[];
  counts.frame=async(q,r)=>{
    if(q.file>=0)seen.push(q.index);
    if(q.file>=0&&q.index===4&&!seen.slice(0,-1).includes(4)){await r.body.cancel();throw Error('lost chunk');}
    return r;
  };
  const phone=await start('phone',{phoneProfile:profile});
  assert.deepEqual(seen.slice(seen.indexOf(4)-4,seen.indexOf(4)+3),[0,1,2,3,4,4,5]);
  for(const ref of files){
    const file=Media.readMediaFile(phone.dataDir,ref.split('/').at(-1));
    assert.equal(Media.checkedImage(file.filename,file.buffer),file.filename.split('.')[0]);
  }
  const local=phone.read();assert.equal(local.stickers.length,0);assert.equal(local.messages.at(-1).meta.stickerSemantic.meaning,'晚安');
  assert.notEqual(local.messages.at(-1).meta.stickerId,'private-sticker');
  const outgoing=append(phone,(s,r)=>S.message(s,r,'user',largeImage(phone,9*MiB,9),'image',{meta:{caption:'大图'}}));
  const [incoming,sticker]=append(server,(s,r)=>[
    S.message(s,r,'assistant','生成图','text',{meta:{image:largeImage(server,10*MiB,7)}}),
    S.message(s,r,'user',s.stickers[0].image,'image',{meta:{stickerId:'private-sticker',stickerSemantic:semantic}})]);
  await wake(phone);await until(()=>lookup(phone,sticker)&&lookup(server,outgoing),'large media');
  assert.equal(lookup(server,outgoing).content,outgoing.content);assert.equal(lookup(phone,incoming).meta.image,incoming.meta.image);
  assert.equal(lookup(phone,sticker).meta.stickerId,local.messages.at(-1).meta.stickerId);
  assert.deepEqual(lookup(phone,sticker).meta.stickerSemantic,{meaning:'晚安',tags:['月亮'],usage:'告别'});
  assert.equal(requests.length,0);
});

test('Station 3 C04 session isolation, duplicate upload, out-of-order and corrupt frames cannot advance the cursor',async t=>{
  const {server,phone,profile}=await devices(t,true);
  const base={installationId:profile.installationId,session:profile.session,dataVersion:profile.dataVersion};
  const chunk=(data,status)=>server.api('/api/phone/chunk',{...base,...data},status);
  const sha=buf=>require('node:crypto').createHash('sha256').update(buf).digest('hex');
  const bytes=Buffer.from(png.split(',')[1],'base64'),digest=sha(bytes);
  const {id}=await chunk({op:'begin',part:{size:bytes.length,sha256:digest,name:digest+'.png'}});
  const frame={op:'put',id,index:0,digest,body:bytes.toString('base64')};
  for(const patch of [{index:1},{index:-1},{digest:hex()},{session:hex()},{id:hex()}])await chunk({...frame,...patch},409);
  for(let i=0;i<2;i++)assert.equal((await chunk(frame)).index,0);
  await chunk({...frame,body:Buffer.alloc(bytes.length).toString('base64'),digest:sha(Buffer.alloc(bytes.length))},409);
  await chunk({op:'done',id});
  const before=phone.read(),cursor=()=>phone.app.db.prepare("SELECT value FROM meta WHERE key='phoneRead'").get().value,at=cursor();
  const client=require('../lib/phone-chunks.cjs').client(phone.dataDir,async frame=>({...frame,index:1}),new AbortController().signal);
  await assert.rejects(client.snapshot({id,base:{size:1,sha256:hex()}},0),{code:'PHONE_CHUNK'});
  assert.deepEqual(phone.read(),before);assert.equal(cursor(),at);
});

test('Station 3 C04 interrupted first pairing reuses only verified media in the same session after a restart',async t=>{
  const {server,phone,profile}=await devices(t);
  const chunks=require('../lib/phone-chunks.cjs'),MiB=1024*1024;
  const name=largeImage(server,2*MiB+1,5).split('/').pop(),part=chunks.filePart(server.dataDir,name);
  const pool=chunks.create(server.dataDir),owner=hex(),resumeFile=path.join(phone.dataDir,'.phone-media.resume');
  t.after(()=>pool.close());
  const ctrl=new AbortController();
  const interrupt=async frame=>{
    if(frame.index===1){ctrl.abort();throw Error('断线');}
    return pool.handle(owner,frame);
  };
  const read=(cb,session,signal=new AbortController().signal)=>chunks.client(phone.dataDir,cb,signal,session).receive({ticket:pool.offer(owner,part),part});
  await assert.rejects(read(interrupt,hex(),ctrl.signal),/断线/);
  assert.equal((await fs.stat(resumeFile)).size,MiB+128);
  const seen=[];
  await assert.rejects(read(frame=>{seen.push(frame.index);return interrupt(frame);},profile.session,ctrl.signal),/断线/);
  assert.deepEqual(seen,[0,1],'a different session starts at zero');
  seen.length=0;
  await read(frame=>{if(frame.op==='get')seen.push(frame.index);return pool.handle(owner,frame);},profile.session);
  assert.deepEqual(seen,[1,2]);
  assert.deepEqual(chunks.filePart(phone.dataDir,name),part);
  await assert.rejects(fs.stat(resumeFile),{code:'ENOENT'});
});

test('Station 3 C04 legacy peer negotiates an inline initial snapshot without requiring chunk requests',async t=>{
  const {start,counts}=await pairing(t),server=await start('server');
  counts.legacy=true;counts.frame=()=>assert.fail('legacy must not use chunks');
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const phone=await start('phone',{phoneProfile:profile});
  assert.ok(phone.read().messages.some(m=>m.content===history));
  assert.equal(counts.snapshots,1);
});

for(const paired of [true,false])for(const capacity of ['50000','64MiB']){
  test('Station 3 C01/C02 elapsed expiry, manual contention and restart '+capacity+(paired?' paired':' standalone'),async t=>{
    const f=paired?await devices(t):await pairing(t),A=require('../lib/engine/actions.cjs');
    const open=()=>paired?f.pair():f.start('solo',{standalone:true,session:cookie});
    let device=paired?f.phone:await f.start('solo',{standalone:true}),cookie=device.cookie;
    f.counts.delta=true;
    const now=Date.now(),day=86400000,s=device.read(),r=s.roles[0],cfg=R.values(s,'actions');
    const send=(actor,amount,age)=>A.transfer(s,r.id,{type:'transfer',amountCents:amount},actor,cfg,now-age);
    const outgoing=send('user',175,day+1),incoming=send('assistant',115,day+1),manual=send('assistant',75,1000),returned=send('assistant',30,1000);
    const balance=s.wallet.balanceCents,roleBalance=s.wallet.roleBalances[r.id],credits=s.wallet.credits.length;
    if(capacity==='50000'){
      while(s.messages.length<50000)S.message(s,r,'user','满库');
    }else{
      const text='测'.repeat(32000);
      for(let i=0;i<700;i++)S.message(s,r,'user',text);
      assert.ok(Buffer.byteLength(JSON.stringify(s))>=64*1024*1024);
    }
    const count=s.messages.length;
    stored.writeState(device.app.db,s);
    if(paired)device.app.db.exec("UPDATE phone_log SET received=1");
    const handle=(tx,action,code)=>device.api('/api/action',{type:'wallet.handle',payload:{id:tx.id,action}},code);
    await Promise.all([wake(device),wake(device),handle(incoming,'receive',400),handle(incoming,'return',400),handle(manual,'receive'),handle(manual,'receive'),handle(returned,'return')]);
    const inspect=()=>{
      const state=JSON.parse(device.app.db.prepare('SELECT json FROM app WHERE id=1').get().json),w=state.wallet;
      assert.equal(w.balanceCents,balance+175+75);assert.equal(w.roleBalances[r.id],roleBalance+115+30);
      assert.equal(w.credits.length,credits+2);
      for(const tx of [incoming,outgoing,manual,returned])assert.equal(w.transactions.find(it=>it.id===tx.id).status,tx===manual?'received':'returned');
      assert.equal(device.app.db.prepare('SELECT count(*) AS n FROM messages').get().n,count+4);
      for(const tx of [incoming,outgoing,manual,returned]){
        const receipt=w.transactions.find(it=>it.id===tx.id).receiptMessageId;
        const message=JSON.parse(device.app.db.prepare('SELECT json FROM messages WHERE id=?').get(receipt).json);
        assert.equal(message.meta.transactionId,tx.id);
        assert.equal(message.meta.action,tx===manual?'receive':tx===returned?'return':'expire');
      }
    };
    inspect();await device.stop();device=await open();await wake(device);inspect();
  });
}

// Refill the five T2 reads between groups of source, export and search requests.
function messageReadClock(t){
  const limits=require('../lib/request-limits.cjs'),createLimits=limits.create;
  let elapsed=0;
  t.mock.method(limits,'create',()=>createLimits({now:()=>elapsed}));
  return ()=>{elapsed+=15000;};
}

test('Station 3 C10/C17/C20 actual HTTP retry, owner checks and credential-free scoped export',async t=>{
  const refill=messageReadClock(t);
  const {start}=await pairing(t),server=await start('server');
  const act=(type,payload,status)=>server.api('/api/action',{type,payload},status);
  const retry=(type,payload)=>Promise.all([act(type,payload),act(type,payload)]);
  const post={content:'同一草稿',requestId:hex()};
  await retry('moment.create',post);
  assert.equal(server.read().moments.length,1);
  await act('moment.create',{...post,content:'错误复用'},409);
  const id=server.read().moments[0].id;
  await retry('moment.comment',{id,content:'重试评论',requestId:hex()});
  await retry('moment.like',{id,liked:true});
  await retry('favorite.save',{content:'重试笔记',requestId:hex()});
  const saved=server.read();
  assert.equal(saved.favorites.length,1);assert.equal(saved.moments[0].comments.length,1);
  assert.deepEqual(saved.moments[0].likes,['me']);
  await act('moment.create',{...post,requestId:hex()});assert.equal(server.read().moments.length,2);
  const favorite=saved.favorites[0].id;
  const source=(kind,id,status)=>server.api('/api/messages/source?kind='+kind+'&id='+id,undefined,status);
  assert.equal((await source('favorite',favorite)).item.id,favorite);
  assert.equal((await source('moment',id)).item.id,id);
  await act('moment.delete',{id});await act('favorite.delete',{id:favorite});
  await source('moment',id,404);await source('favorite',favorite,404);
  await act('moment.create',post);assert.equal(server.read().moments.length,1);
  const s=server.read(),r=s.roles[0],other=structuredClone(r);other.id=randomUUID();s.roles.push(other);
  const friendPost={...s.moments[0],id:randomUUID(),authorId:r.id,visibility:'all'};
  s.moments.push(friendPost);
  Memory.upsertCard(server.dataDir,s,r.id,{id:'source-card',content:'可读记忆',locked:true});
  const secret='API_KEY_SENTINEL_'+hex();
  s.settings.ai.sources.push({id:'fixture',kind:'chat',name:'测试',baseUrl:relay,key:secret,builtin:false});
  const at=Date.now()-500;
  const before=S.message(s,r,'user','冬季消息','text',{createdAt:Date.parse('2025-01-01T08:00:00Z')});
  S.message(s,r,'assistant','夏季消息','text',{createdAt:Date.parse('2025-07-01T08:00:00Z'),meta:{quote:S.quote(s,r.id,before.id)}});
  S.message(s,other,'assistant','另一位好友','text',{createdAt:at});
  const line=S.message(s,r,'user','公开正文','text',{createdAt:at,meta:{password:secret,token:secret}});
  S.message(s,r,'assistant','','voice',{createdAt:at,meta:{transcript:'语音转写',quote:S.quote(s,r.id,line.id),audio:secret}});
  const hidden=S.message(s,r,'user','撤回私密文字','text',{createdAt:at});
  S.message(s,r,'user','另一行','text',{createdAt:at,meta:{quote:S.quote(s,r.id,hidden.id)}});
  S.message(s,r,'user','范围之后','text',{createdAt:at+1});
  stored.writeState(server.app.db,s);
  await act('message.recall',{id:hidden.id});
  refill();
  const url='/api/messages/export?roleId='+r.id;
  for(const range of ['&from='+at,'&to='+(at+1),'&from='+at+'&to='+(at+1)]){
    const rejected=await server.api(url+range,undefined,400);
    assert.equal(rejected.text,undefined);assert.match(rejected.error,/刷新/);
  }
  await server.api(url+'&timeZone=Invalid%2FZone',undefined,400);
  const {text}=await server.api(url+'&timeZone=America%2FLos_Angeles');
  for(const expected of ['2025-01-01 00:00:00','2025-07-01 01:00:00','引用｜冬季消息','夏季消息','公开正文','语音转写','引用｜公开正文','[消息已撤回]','范围之后'])assert.ok(text.includes(expected),expected);
  for(const forbidden of [secret,'另一位好友','撤回私密文字',before.id])assert.ok(!text.includes(forbidden));
  refill();
  const search=await server.api('/api/messages/search?roleId='+r.id+'&from='+at+'&to='+(at+1));
  assert.ok(search.messages.some(m=>m.content==='公开正文'));
  assert.ok(search.messages.every(m=>m.createdAt===at&&m.roleId===r.id));
  const memorySource=status=>server.api('/api/messages/source?kind=memory&id=source-card&roleId='+r.id,undefined,status);
  assert.equal((await memorySource()).item.content,'可读记忆');
  assert.equal((await source('moment',friendPost.id)).item.id,friendPost.id);
  await act('role.save',{id:r.id,permissions:{hideTheirMoments:true}});
  await source('moment',friendPost.id,403);
  await act('conversation.hide',{roleId:r.id,hidden:true});
  await memorySource(404);
});

test('R1 C01 seeded payments have one server decision through offline expiry, contention and restart',async t=>{
  const {start,counts}=await pairing(t),A=require('../lib/engine/actions.cjs');
  let server=await start('server');
  const port=server.app.server.address().port,session=server.cookie;
  const profile={origin:server.origin,cookie:session,key:hex(),localToken:hex(),session:server.status.appSessionScope,
    dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const pair=()=>start('phone',{phoneProfile:profile});
  const [near,manual,race,refund,out,expired]=append(server,(s,r)=>[123,51,34,29,46,33].map(amountCents=>
    A.transfer(s,r.id,{type:'transfer',amountCents},amountCents===46?'user':'assistant',R.values(s,'actions'),Date.now()-([123,33].includes(amountCents)?86400000-4000:0))));
  const roleId=near.roleId,base=server.read().wallet;
  let phone=await pair();
  const handle=(app,tx,action,code)=>app.api('/api/action',{type:'wallet.handle',payload:{id:tx.id,action}},code);
  const wallet=app=>app.read().wallet,tx=(app,row)=>wallet(app).transactions.find(t=>t.id===row.id);
  counts.disconnected=true;
  await handle(phone,manual,'return',409);
  assert.equal((await phone.api('/api/action',{type:'role.delete',payload:{id:roleId}},409)).code,'PAYMENT_SERVER_ONLY');
  assert.equal(tx(phone,manual).status,'pending');
  // The server received this before expiry. The phone remains disconnected until after expiry.
  await handle(server,near,'receive');
  await pause(Math.max(0,near.createdAt+86400000-Date.now()+100));await wake(phone);
  assert.equal(tx(phone,near).status,'pending');assert.equal(wallet(phone).balanceCents,base.balanceCents);
  await phone.stop();phone=await pair();await wake(phone);assert.equal(tx(phone,near).status,'pending');
  assert.equal(tx(phone,expired).status,'pending');
  await until(()=>tx(server,expired).status==='returned','server expiry');
  counts.disconnected=false;await wake(phone);
  await until(()=>tx(phone,near).status==='received','authoritative receipt');
  await handle(phone,manual,'receive');
  counts.losePayment=true;await handle(phone,refund,'return',409);
  assert.equal(counts.losePayment,false);assert.equal(tx(server,refund).status,'returned');
  append(server,s=>A.settle(s,out.id,'receive','assistant',roleId));
  const result=await Promise.all([handle(server,race,'receive','race'),handle(phone,race,'return','race')]);
  assert.equal(result.filter(code=>code===200).length,1);
  assert.ok(result.some(code=>[400,409].includes(code)));
  await wake(phone);
  await until(()=>wallet(phone).transactions.every(t=>t.status!=='pending'),'one terminal state');
  const check=()=>{
    const won=tx(server,race).status==='received';
    for(const device of [server,phone]){
      for(const row of [near,manual,race,refund,out,expired]){
        assert.equal(tx(device,row).status,tx(server,row).status);
        assert.equal(tx(device,row).updatedAt,tx(server,row).updatedAt);
      }
      assert.equal(wallet(device).balanceCents,base.balanceCents+123+51+(won?34:0));
      assert.equal(wallet(device).roleBalances[roleId],base.roleBalances[roleId]+29+46+33+(won?0:34));
      assert.equal(device.read().messages.filter(m=>m.meta?.transactionId===expired.id&&m.meta.action==='expire').length,1);
    }
  };
  check();await phone.stop();await server.stop();server=await start('server',{port,session});phone=await pair();
  await wake(phone);await wake(phone);check();assert.equal(counts.snapshots,1);
});

for(const deleted of [false,true])test((deleted?'R2 C16 C20 deleted original':'R1 C16 C20 copy lineage')+' survives snapshot, both deltas, same/cross friend recall, search and TXT after restart',async t=>{
  const refill=messageReadClock(t);
  const {start}=await pairing(t);
  let server=await start('server');
  const session=server.cookie,port=server.app.server.address().port;
  const profile={origin:server.origin,cookie:session,key:hex(),localToken:hex(),session:server.status.appSessionScope,
    dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const first=append(server,(s,r)=>{S.apply(s,'role.save',{name:'第二位'});return S.message(s,r,'user','配对前哨兵');});
  const [a,b]=server.read().roles.map(r=>r.id);
  const act=(app,type,payload)=>app.api('/api/action',{type,payload});
  const forward=async(app,m)=>{for(const targetRoleId of [a,b])await act(app,'message.forward',{requestId:randomUUID(),ids:[m.id],targetRoleId,mode:'individual'});};
  await forward(server,first);
  const pair=()=>start('phone',{phoneProfile:profile});
  let phone=await pair();
  const texts=[];
  for(const [sender,recipient,m] of [[server,phone,first],[server,phone],[phone,server]]){
    const original=m||append(sender,(s,r)=>S.message(s,r,'user','转发哨兵'+texts.length));
    texts.push(original.content);
    if(!m)await forward(sender,original);
    await wake(phone);
    await until(()=>recipient.read().messages.filter(x=>x.content===original.content).length===3,'two copies');
    assert.equal(recipient.read().messages.filter(x=>x.meta?.copySource===S.copyTag(original.id)).length,2);
    if(deleted){
      await act(recipient,'message.delete',{id:original.id});
      assert.equal(lookup(recipient,original),undefined);
      if(recipient===server){
        const {installationId,dataVersion,session}=profile;
        for(const bad of [{roleId:b},{recalledAt:original.createdAt+120001},{recalledBy:'assistant'}]){
          await server.api('/api/phone/sync',{installationId,dataVersion,session,after:0,mediaRecall:true,
            messages:[{id:original.id,roleId:original.roleId,recalledAt:original.createdAt,...bad}]},409);
        }
      }
      assert.equal(recipient.read().messages.filter(x=>x.content===original.content).length,2);
    }
    await act(sender,'message.recall',{id:original.id});await wake(phone);
    if(deleted){
      await until(()=>!recipient.read().messages.some(x=>x.content===original.content),'deleted source recall');
      assert.equal(lookup(recipient,original),undefined);
    }else await until(()=>lookup(recipient,original)?.meta?.kind==='recalled','recall');
  }
  const check=async()=>{
    for(const device of [server,phone])for(const roleId of [a,b]){
      refill();
      const {text}=await device.api('/api/messages/export?roleId='+roleId);
      for(const q of texts){
        assert.equal(text.includes(q),false);
        assert.equal((await device.api('/api/messages/search?roleId='+roleId+'&q='+encodeURIComponent(q))).messages.length,0);
      }
    }
  };
  await check();await phone.stop();await server.stop();server=await start('server',{port,session});phone=await pair();
  await check();
  const [source,unrelated]=append(server,(s,r)=>[1,2].map(()=>S.message(s,r,'user','独立同文')));
  await forward(server,source);
  await wake(phone);await until(()=>phone.read().messages.filter(m=>m.content===source.content).length===4,'unrelated same text');
  if(deleted)await act(server,'message.delete',{id:source.id});
  await act(phone,'message.recall',{id:source.id});await wake(phone);
  await until(()=>deleted?server.read().messages.filter(m=>m.content===source.content).length===1:lookup(server,source)?.meta?.kind==='recalled','reverse recall');
  for(const device of [server,phone])assert.deepEqual(device.read().messages.filter(m=>m.content===source.content).map(m=>m.id),[unrelated.id]);
});
test('only the server executes its imported promise after a paired phone restarts',async t=>{
  const {start,requests}=await pairing(t);
 const server=await start('server'),roleId=server.read().roles[0].id;
  const {settings:{ai}}=await server.api('/api/state');
  ai.sources.push({id:'qa-relay',name:'虚构中转站',baseUrl:relay,key,builtin:false});
  ai.models.push({id:'qa-chat',sourceId:'qa-relay',model:'qa',kind:'chat',capabilities:['text'],maxContextTokens:32000});
  ai.assign.chat='qa-chat';await server.api('/api/engine/models',{ai});
  await server.api('/api/engine/jobs/save',{requestId:randomUUID(),roleId,note:'由服务器负责的提醒',schedule:{type:'once',at:new Date(Date.now()+3600000).toISOString()}});
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
 const s=server.read();
 R.apply(s,'outreach',{quietHoursEnabled:false});
 R.get('outreach').saveRoleSettings(s,roleId,{enabled:true,mode:'custom'});
 const at=Date.now()+6500;
 require('../lib/engine/schedule-data.cjs').addRecord(s,roleId,{type:'tell',content:'到点告诉我书单',dueAt:at},'promises');
 stored.writeState(server.app.db,s);
 const phone=await start('phone',{phoneProfile:profile});
 assert.equal(phone.read().engine.jobs.length,0);
 await phone.stop();
 const second=await start('phone',{phoneProfile:profile});
 const results=device=>device.read().messages.filter(m=>m.sender==='assistant'&&m.content===answer).map(m=>m.id);
 await until(()=>results(server).length>0,'server reminder');
 await second.api('/__local/wake',{});
 await until(()=>results(second).length>0,'synced reminder');
 assert.equal(requests.length,1);
 assert.deepEqual(results(second),results(server));
 assert.equal(second.read().engine.jobs.length,0);
});

test('legacy pairing resolves old generated jobs by ID and preserves new phone reminders offline',async t=>{
  const {start,counts}=await pairing(t);
  const server=await start('server'),s=server.read(),id=s.roles[0].id;
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,
    dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId};
  const schedule=R.get('schedule'),at=Date.now()+3600000;
  const remote=schedule.addPromise(s,id,{type:'tell',content:'服务端书单',dueAt:at});
  stored.writeState(server.app.db,s);
  const phone=await start('phone',{phoneProfile:profile});
  const state=phone.read();
  // Simulate a build that dropped the timer on import and regenerated it on restart.
  delete state.engine.data.schedule.promises[id][0].executionOwner;
  phone.app.db.prepare('DELETE FROM meta WHERE key=?').run('phonePromiseOwners');
  Scheduler.syncPromises(state);
  schedule.addPromise(state,id,{type:'tell',content:'手机自动约定',dueAt:at+60000});
  schedule.savePromise(state,id,{type:'tell',content:'手机手填约定',dueAt:at+120000});
  Scheduler.add(state,id,{note:'手机提醒',userRequested:true,schedule:{type:'once',at:at+180000}});
  assert.equal(state.engine.jobs.length,4);
  stored.writeState(phone.app.db,state);
  await phone.stop();
  counts.disconnected=true;
  const migrated=await start('phone',{phoneProfile:profile});
  assert.deepEqual(migrated.read().engine.jobs.map(j=>j.note).sort(),['手机手填约定','手机提醒'].sort());
  counts.disconnected=false;
  await migrated.api('/__local/wake',{});
  await until(()=>migrated.read().engine.jobs.length===3,'legacy ownership confirmed');
  const checked=migrated.read();
  assert.equal(checked.engine.data.schedule.promises[id].find(p=>p.id===remote.id).executionOwner,'server');
  assert.deepEqual(checked.engine.jobs.map(j=>j.note).sort(),['手机自动约定','手机手填约定','手机提醒'].sort());
  await migrated.stop();
  counts.disconnected=true;
  const again=await start('phone',{phoneProfile:profile});
  const copy=again.read();
  Scheduler.syncPromises(copy);
  assert.deepEqual(copy.engine.jobs.map(j=>j.note).sort(),['手机自动约定','手机手填约定','手机提醒'].sort());
});

for(const modify of [false,true])for(const standalone of [false,true])test('10 点名白衫后'+(modify?'改另一段心情':'原样保存')+'仍按段取图 '+(standalone?'standalone':'server'),async t=>{
 const {start}=await pairing(t),site=await start('white-shirt',{standalone}),s=site.read(),id=s.roles[0].id;
 const D=R.get('schedule'),{dataDir}=site;
 const at=Date.parse(new Date(Date.now()-7*3600000).toISOString().slice(0,10)+'T20:47:13Z');
 const png=async background=>'data:image/png;base64,'+(await require('sharp')({create:{width:6,height:6,channels:3,background}}).png().toBuffer()).toString('base64');
 s.settings.timezone='UTC';R.apply(s,'selfie',{enabled:true,useScheduleOutfit:true});R.apply(s,'schedule',{enabled:true});
 D.saveSettings(s,id,{enabled:true,chatChangeEnabled:true,autoGenerate:false,weatherEnabled:false});
 const ai=s.settings.ai;ai.sources.push({id:'test-photos',baseUrl:relay,key:'synthetic'});ai.models.push({id:'camera',sourceId:'test-photos',model:'camera',kind:'image'});ai.assign.image='camera';
 const add=async(description,color)=>D.addWardrobeItem(s,id,{description,category:'外出',image:await png(color)},{dataDir});
 const blue=await add('蓝衫','#1144ff'),white=await add('白衫','#ffffff');
 D.saveForRole(s,id,{...(standalone?{}:{outfit:blue.description}),outfits:{outdoor:blue},slots:[{start:'07:00',end:'23:00',activity:'整理书架',outfitType:'outdoor'}]},at-100000);
 await D.applyScheduleChange({roleId:id,fromChat:true,dataDir,now:()=>at,getState:()=>s,mutate:fn=>fn(s),userText:'换上白衫',modelApi:{async call(){return {message:{content:JSON.stringify({scheduleChanges:[{start:'20:00',end:'23:00',outfitId:white.id}]})}};}}});
 const refs=[],photo=await png('#ffff33');
 t.mock.method(Providers,'generateImage',async(_,prompt,opts)=>{refs.push(opts.references);return photo;});
 const shoot=state=>R.get('selfie').generateRolePhoto(state,state.roles[0],{at,dataDir,source:'chat',kind:'selfie',prompt:'自拍',userText:'想看你'});
 stored.writeState(site.app.db,s);
 const plan=D.view(s,id,at).plan;await shoot(s);assert.deepEqual(refs,[[white.image]]);
 if(modify)plan.slots.find(x=>x.start==='23:00').mood='放松';
 await site.api('/api/engine/schedule',{roleId:id,action:'save',...plan});
 const saved=site.read();await shoot(saved);
 assert.deepEqual(refs,[[white.image],[white.image]]);
 if(modify)assert.equal(saved.engine.data.schedule.days[id].slots.find(x=>x.start==='23:00').mood,'放松');
 const parts=saved.engine.data.schedule.days[id].slots.filter(x=>x.activity==='整理书架');
 assert.equal(parts.length,2);assert.equal(parts[1].startAt,at);assert.equal(parts[0].outfitSnapshot.image,blue.image);
 const forged=D.view(saved,id,at).plan;
 for(const slot of forged.slots){slot.outfitId='unowned';slot.outfitSnapshot={...blue,image:'https://invalid.invalid/forged'};}
 await site.api('/api/engine/schedule',{roleId:id,action:'save',...forged});
 assert.equal(D.currentState(site.read(),id,at).outfitImage,white.image);
});

test('语音未听状态从快照和增量保留，双向单条已听，重连不复活',async t=>{
  const {start}=await pairing(t),server=await start('server'),roleId=server.read().roles[0].id;
  const profile={origin:server.origin,cookie:server.cookie,key:hex(),localToken:hex(),session:server.status.appSessionScope,
    dataVersion:server.status.phoneDataVersion,installationId:server.status.appearance.installationId,syncMedia:true};
  const audio=Media.saveAudio(server.dataDir,'data:audio/wav;base64,'+(await fs.readFile(path.join(__dirname,'../lib/engine/assets/model-test.wav'))).toString('base64'));
  const add=(s,r,text,unread=true)=>S.message(s,r,'assistant',text,'voice',{meta:{audio,durationMs:1000,transcript:text,...(unread?{voiceUnread:true}:{})}});
  const [old,seed]=append(server,(s,r)=>[add(s,r,'旧语音',false),add(s,r,'快照')]);
  const pair=()=>start('phone',{phoneProfile:profile});
  let phone=await pair();
  const unread=(device,m)=>lookup(device,m)?.meta?.voiceUnread===true;
  const heard=(device,m)=>device.api('/api/voice/heard',{messageId:m.id,roleId});
  assert.equal(unread(phone,old),false);assert.equal(unread(phone,seed),true);
  const messages=append(server,(s,r)=>['A','B','C'].map(text=>add(s,r,text)));
  const flags=device=>messages.map(m=>unread(device,m));
  await wake(phone);await until(()=>lookup(phone,messages[2]),'three received voices');
  assert.deepEqual(flags(phone),[true,true,true]);
  for(const m of messages)assert.ok(Media.resolveAudioBytes(phone.dataDir,lookup(phone,m).meta.audio));
  const prior=phone.read().roles[0].unread;
  await heard(server,messages[1]);await wake(phone);
  await until(()=>!unread(phone,messages[1]),'server heard B');
  for(const device of [phone,server])assert.deepEqual(flags(device),[true,false,true]);
  assert.equal(phone.read().roles[0].unread,prior);
  await phone.stop();phone=await pair();await wake(phone);
  assert.deepEqual(flags(phone),[true,false,true]);assert.equal(unread(phone,old),false);
  await heard(phone,messages[2]);await heard(phone,seed);await wake(phone);
  await until(()=>!unread(server,messages[2])&&!unread(server,seed),'phone heard C and snapshot');
  for(const device of [phone,server]){
    assert.deepEqual(flags(device),[true,false,false]);
    assert.equal(device.read().messages.filter(m=>m.type==='voice').length,5);
  }
});
