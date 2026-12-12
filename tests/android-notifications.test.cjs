// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const FixtureState=require('./fixtures/stored-state.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),N=require('../lib/android-notifications.cjs');
const {createApp}=require('../server.cjs');

function state(){
  const value=S.initial();S.apply(value,'role.save',{name:'隔离好友'});
  value.settings.modules.outreach={quietHoursEnabled:false,quietStart:'22:00',quietEnd:'08:00'};
  value.roles[0].unread=5;
  return value;
}
function add(value,id,createdAt,extra={}){
  value.messages.push({id,roleId:value.roles[0].id,sender:'assistant',status:'sent',type:'text',content:'正文不应发往通知接口',createdAt,...extra});
}

test('native clients request friend identity and body independently, preserving legacy contracts',()=>{
  const value=state(),avatar='/api/media/'+'a'.repeat(32)+'.jpg';
  value.roles[0].avatar=avatar;
  const first=N.view(value,null,1000);
  add(value,'private',1001);
  for(const name of [false,true])for(const preview of [false,true]){
    const result=N.view(value,first.cursor,1001,{name,preview});
    assert.equal(result.conversations[0].name,name?'隔离好友':undefined);
    assert.equal(result.conversations[0].avatar,name?avatar:undefined);
    assert.equal(result.messages[0].preview,preview?'正文不应发往通知接口':undefined);
    assert.equal(result.conversations[0].id,result.messages[0].roleId);
  }
  assert.equal(first.conversations[0].name,'隔离好友');
  assert.equal(first.conversations[0].avatar,undefined);
  assert.equal(N.view(value,first.cursor,1001,{preview:true}).conversations[0].avatar,avatar);
});

test('first connection establishes a baseline; same-millisecond delivery and reconnect do not drop or duplicate messages',()=>{
  const value=state();add(value,'old',1000);
  const first=N.view(value,null,1000);assert.deepEqual(first.messages,[]);
  add(value,'new',1000);
  const next=N.view(value,first.cursor,1000);assert.deepEqual(next.messages.map(item=>item.id),['new']);
  assert.deepEqual(N.view(value,next.cursor,1001).messages,[]);
  add(value,'later',1002);
  assert.deepEqual(N.view(value,next.cursor,1003).messages.map(item=>item.id),['later']);
});

test('only committed incoming unread messages can notify; muted, expired, pending and outgoing messages are excluded',()=>{
  const value=state(),first=N.view(value,null,1);
  add(value,'expired',2);add(value,'fresh',N.lifetimeMs);
  add(value,'pending',N.lifetimeMs,{status:'pending'});
  add(value,'outgoing',N.lifetimeMs,{sender:'user'});
  add(value,'system',N.lifetimeMs,{sender:'system'});
  add(value,'pat',N.lifetimeMs,{sender:'system',meta:{kind:'pat',author:value.roles[0].id}});
  const now=N.lifetimeMs+3,result=N.view(value,first.cursor,now);
  assert.deepEqual(result.messages.map(item=>item.id),['fresh','pat']);
  value.roles[0].muted=true;
  assert.deepEqual(N.view(value,first.cursor,now).messages,[]);
  assert.equal(N.view(value,first.cursor,now).conversations[0].muted,true);
  value.roles[0].muted=false;value.roles[0].unread=0;
  assert.deepEqual(N.view(value,first.cursor,now).messages,[]);
  assert.equal(N.view(value,first.cursor,now).conversations[0].unread,0);
});

test('invalid notification cursors fail at the request boundary',()=>{
  for(const cursor of ['','+bad',Buffer.from('{"at":1,"ids":[true]}').toString('base64url')]){
    assert.throws(()=>N.view(state(),cursor,1000),/通知游标无效/);
  }
});

test('catch-up uses committed unread rows even when a second device reads between two arrivals',()=>{
  const value=state(),role=value.roles[0],origin=N.view(value,null,100).cursor;
  role.unread=1;
  add(value,'seen',101,{content:'这条已经看过'});
  S.apply(value,'conversation.read',{roleId:role.id,throughMessageId:'seen'});
  S.apply(value,'conversation.unread',{roleId:role.id});
  const reminder=N.view(value,origin,101,{stack:true,preview:true});
  assert.equal(role.unread,1);
  assert.equal(reminder.conversations[0].unread,0);
  assert.deepEqual(reminder.messages,[]);
  add(value,'new',101,{content:'新内容'});
  require('../lib/state/messages.cjs').incrementUnread(role);
  assert.equal(role.unread,1);
  const result=N.view(value,origin,102,{stack:true,preview:true});
  assert.deepEqual(result.conversations[0].unreadIds,['new']);
  assert.deepEqual(result.messages.map(m=>m.id),['new']);
  assert.equal(JSON.stringify(result).includes('这条已经看过'),false);
  assert.deepEqual(N.view(value,result.cursor,103,{stack:true}).messages,[]);
});

test('a long offline gap emits one silent hint without old text, skipped for a muted or read conversation',()=>{
  const value=state(),role=value.roles[0],mark=N.view(value,null,1).cursor;
  add(value,'old',5);role.unread=1;
  const check=(cursor=mark)=>N.view(value,cursor,N.lifetimeMs+5,{stack:true,preview:true,name:false});
  const result=check();
  assert.deepEqual(result.messages,[]);
  assert.equal(result.conversations[0].quietThrough,'old');
  assert.equal(JSON.stringify(result).includes('正文不应发往通知接口'),false);
  assert.equal(check(result.cursor).conversations[0].quietThrough,undefined);
  role.muted=true;assert.equal(check().conversations[0].quietThrough,undefined);
  role.muted=false;role.unread=0;assert.equal(check().conversations[0].quietThrough,undefined);
});

test('arrivals remain eligible in global quiet hours across timezones; blocked friends stay silent',()=>{
  const value=state(),at=Date.parse('2026-11-22T15:30:00Z');
  value.settings.timezone='Asia/Shanghai';
  value.settings.modules.outreach.quietHoursEnabled=true;
  const first=N.view(value,null,at-1);add(value,'night',at);
  assert.deepEqual(N.view(value,first.cursor,at).messages.map(m=>m.id),['night']);
  assert.equal(N.view(value,first.cursor,at).conversations[0].muted,false);
  value.settings.timezone='UTC';
  assert.equal(N.view(value,first.cursor,at).messages.length,1);
  value.roles[0].permissions.blocked=true;
  assert.deepEqual(N.view(value,first.cursor,at).messages,[]);
});

test('默认免打扰时段内外，已到达的表情均正常提醒',()=>{
  const value=state();delete value.settings.modules.outreach;value.settings.timezone='UTC';
  for(const time of ['01:00','06:59','07:00']){
    const at=Date.parse('2026-11-29T'+time+':00Z'),baseline=N.view(value,null,at-1);
    add(value,time,at,{type:'image',meta:{stickerId:'s'}});
    const result=N.view(value,baseline.cursor,at,{preview:true});
    assert.equal(result.conversations[0].muted,false);
    assert.deepEqual(result.messages.map(m=>m.preview),['[表情]']);
  }
});
test('notification HTTP endpoint authenticates each check, returns metadata only and never mutates the stored state',async t=>{
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-android-notifications-'));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,providerUrlAllowlist:[]});
  t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await app.listen();
  const base='http://127.0.0.1:'+app.server.address().port;
  const setup=await fetch(base+'/api/setup',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({password:'Isolated-Android-Notifications!',displayName:'隔离'})});
  assert.equal(setup.status,200);
  const cookie=setup.headers.get('set-cookie').split(';')[0],session=await setup.json();
  const get=(route,authenticated=true)=>fetch(base+route,{headers:{Connection:'close',...(authenticated?{Cookie:cookie}:{})}});
  assert.equal((await get('/api/android/notifications',false)).status,401);
  const seeded=state();seeded.settings.ai.sources[0]&&(seeded.settings.ai.sources[0].key='never-send-key');
  seeded.revision=42;
  FixtureState.writeState(app.db,seeded);
  const baseline=await (await get('/api/android/notifications')).json();
  const at=JSON.parse(Buffer.from(baseline.cursor,'base64url').toString()).at;
  add(seeded,'committed',at);seeded.revision++;
  FixtureState.writeState(app.db,seeded);
  const before=JSON.stringify(FixtureState.readState(app.db));
  const response=await get('/api/android/notifications?cursor='+encodeURIComponent(baseline.cursor));
  assert.equal(response.status,200);
  const result=await response.json();
  for(const name of [false,true])for(const preview of [false,true]){
    const output=await (await get('/api/android/notifications?cursor='+encodeURIComponent(baseline.cursor)
      +'&name='+Number(name)+'&preview='+Number(preview))).json();
    assert.equal(output.conversations[0].name,name?'隔离好友':undefined);
    assert.equal(output.messages[0].preview,preview?'正文不应发往通知接口':undefined);
  }
  assert.deepEqual(result.messages.map(item=>item.id),['committed']);
  assert.deepEqual(Object.keys(result.messages[0]),['id','roleId','createdAt','expiresAt']);
  assert.deepEqual(Object.keys(result).sort(),['conversations','cursor','messages','revision']);
  assert.equal(JSON.stringify(result).includes('正文不应发往通知接口'),false);
  assert.equal(JSON.stringify(FixtureState.readState(app.db)),before);
  seeded.roles[0].unread=1;
  add(seeded,'latest',at,{content:'仅这一条未读'});seeded.revision++;
  FixtureState.writeState(app.db,seeded);
  const catchup=await (await get('/api/android/notifications?stack=1&preview=1&cursor='+encodeURIComponent(baseline.cursor))).json();
  assert.deepEqual(catchup.messages.map(item=>item.id),['latest']);
  assert.deepEqual(catchup.conversations[0].unreadIds,['latest']);
  assert.equal(JSON.stringify(catchup).includes('正文不应发往通知接口'),false);
  const logout=await fetch(base+'/api/logout',{method:'POST',headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':session.csrfToken},body:'{}'});
  assert.equal(logout.status,200);
  assert.equal((await get('/api/android/notifications?cursor='+encodeURIComponent(result.cursor))).status,401);
});
