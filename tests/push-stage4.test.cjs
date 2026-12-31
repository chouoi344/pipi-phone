// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),Notifications=require('../lib/android-notifications.cjs'),Dispatcher=require('../lib/push-dispatcher.cjs'),Stored=require('./fixtures/stored-state.cjs'),{createApp}=require('../server.cjs');
const avatar='/api/media/'+'a'.repeat(64)+'.png';
function initial(){const state=S.initial();S.apply(state,'role.save',{name:'仅解锁后显示的好友',avatar,outreachEnabled:false,momentsAutoEnabled:false});for(const id of Object.keys(state.settings.modules))state.settings.modules[id].enabled=false;return state;}
function incoming(state,id,at,extra={}){state.roles[0].unread++;state.messages.push({id,roleId:state.roles[0].id,sender:'assistant',status:'sent',type:'text',content:'[轻笑]自然消息。\n[耳语]明天见。',createdAt:at,...extra});}
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-stage4-push-')),app=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:()=>{
    const state=initial();state.settings.modules.outreach={...state.settings.modules.outreach,quietHoursEnabled:false};return state;
  },providerUrlAllowlist:[],fcm:{credentialFile:''},mediaTimers:false});await app.listen();
  t.after(async()=>{await app.close();fs.rmSync(dir,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+app.server.address().port,setup=await fetch(base+'/api/setup',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({password:'Stage4-isolated-push-only!'} )});assert.equal(setup.status,200);const cookie=setup.headers.get('set-cookie').split(';')[0];return {app,base,cookie,get:route=>fetch(base+route,{headers:{Cookie:cookie}})};
}

test('previews are explicit, natural and contain only permitted message display fields and private avatar references',()=>{
  const state=initial(),first=Notifications.view(state,null,100);incoming(state,'text',101);incoming(state,'image',101,{type:'image',content:'data:image/png;base64,PRIVATE_IMAGE_BYTES'});incoming(state,'voice',101,{type:'voice',content:'[耳语]语音全文内容',meta:{transcript:'[轻笑]我到了。[耳语]晚点见。',audio:'PRIVATE_AUDIO'}});incoming(state,'payment',101,{type:'transfer',content:'RAW_TRANSACTION_JSON'});incoming(state,'forward',101,{type:'forward',content:'我和好友的聊天记录',meta:{entries:[]}});incoming(state,'pat',101,{sender:'system',type:'text',content:'“仅解锁后显示的好友”拍了拍我',meta:{kind:'pat',author:state.roles[0].id}});
  const plain=Notifications.view(state,first.cursor,102),preview=Notifications.view(state,first.cursor,102,{preview:true}),anonPreview=Notifications.view(state,first.cursor,102,{name:false,preview:true});
  assert.deepEqual(Object.keys(plain.messages[0]),['id','roleId','createdAt','expiresAt']);assert.equal(Object.hasOwn(plain.conversations[0],'avatar'),false);assert.doesNotMatch(JSON.stringify(plain),/自然消息|明天见|PRIVATE_|RAW_TRANSACTION|我到了|语音全文/);
  assert.equal(preview.messages[0].preview,'自然消息。 明天见。');assert.deepEqual(preview.messages.slice(1).map(message=>message.preview),['[图片]','[语音]','[转账]','[聊天记录]','拍了拍我']);assert.equal(preview.conversations[0].avatar,avatar);assert.doesNotMatch(JSON.stringify(preview),/PRIVATE_|RAW_TRANSACTION|轻笑|耳语|我到了|晚点见|语音全文|prompt|apiKey/);
  assert.equal(anonPreview.messages[5].preview,'拍了拍我');assert.equal(Object.hasOwn(anonPreview.conversations[0],'name'),false);
  state.roles[0].avatar='https://outside.invalid/avatar.png';assert.equal(Object.hasOwn(Notifications.view(state,first.cursor,102,{preview:true}).conversations[0],'avatar'),false);
  state.roles[0].muted=true;assert.deepEqual(Notifications.view(state,first.cursor,102,{preview:true}).messages,[]);
});

test('long natural previews keep valid emoji boundaries within the native 160 UTF-16 limit',()=>{
  const state=initial(),first=Notifications.view(state,null,100);incoming(state,'long',101,{content:'a'.repeat(158)+'🙂'+'正文'.repeat(100)});
  const value=Notifications.view(state,first.cursor,102,{preview:true}).messages[0].preview;assert.ok(value.length<=160);assert.equal(value,'a'.repeat(158)+'…');
});

test('real HTTP keeps default metadata, requires exact preview=1, and reads normalized rows within one SQLite snapshot',async t=>{
  const f=await fixture(t),first=await(await f.get('/api/android/notifications')).json(),at=JSON.parse(Buffer.from(first.cursor,'base64url')).at,state=Stored.readState(f.app.db);incoming(state,'http-new',at);state.revision++;Stored.writeState(f.app.db,state);const before=JSON.stringify(Stored.readState(f.app.db));
  const query='?cursor='+encodeURIComponent(first.cursor),plain=await(await f.get('/api/android/notifications'+query)).json();assert.deepEqual(Object.keys(plain.messages[0]),['id','roleId','createdAt','expiresAt']);assert.doesNotMatch(JSON.stringify(plain),/自然消息|明天见|api\/media/);
  const response=await f.get('/api/android/notifications'+query+'&preview=1'),preview=await response.json();assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(preview.messages[0].preview,'自然消息。 明天见。');assert.equal(preview.conversations[0].avatar,avatar);
  const notOptedIn=await(await f.get('/api/android/notifications'+query+'&preview=true')).json();assert.equal(Object.hasOwn(notOptedIn.messages[0],'preview'),false);assert.equal(JSON.stringify(Stored.readState(f.app.db)),before);
  const plan=f.app.db.prepare("EXPLAIN QUERY PLAN SELECT json FROM messages WHERE role_id=? AND created_at>=? AND created_at<=? AND status='sent' AND sender IN ('assistant','system') ORDER BY seq").all(state.roles[0].id,at,at+10);assert.ok(plan.some(row=>/idx_messages_role_created/.test(row.detail)),JSON.stringify(plan));
});

test('SSE heartbeat sends a ping every 20 seconds by default, accepts 15..60, and rejects invalid values before opening a stream',async t=>{
  const f=await fixture(t),timers=[],original=globalThis.setInterval;
  t.mock.method(globalThis,'setInterval',(fn,ms,...args)=>{const timer=original(fn,ms,...args);timers.push({fn,ms});return timer;});
  for(const value of [null,'15','45','60']){
    const start=timers.length,controller=new AbortController(),response=await fetch(f.base+'/api/events'+(value===null?'':'?heartbeat='+value),{headers:{Cookie:f.cookie},signal:controller.signal});
    try{const ms=Number(value??20)*1000;assert.equal(response.status,200);assert.equal(response.headers.get('x-pipi-heartbeat-seconds'),String(ms/1000));const timer=timers.slice(start).find(timer=>timer.ms===ms);assert.ok(timer);timer.fn();const reader=response.body.getReader();let body='';while(!body.includes('event: ping')){const {value,done}=await reader.read();assert.equal(done,false);body+=Buffer.from(value).toString();}assert.match(body,/event: revision/);assert.match(body,/event: ping\ndata: 1\n\n/);assert.doesNotMatch(body,/: heartbeat/);}finally{controller.abort();}
  }
  for(const value of ['14','61','1.5','abc'])assert.equal((await f.get('/api/events?heartbeat='+value)).status,400,value);
});

test('PushDispatcher fans out precise changes, isolates a failed adapter and waits for queued work on close',async()=>{
  const calls=[],errors=[];let release;
  const transport=name=>({publishChanges(state,changes){calls.push([name,state,changes]);return name==='future'?new Promise(resolve=>release=resolve):undefined;},removeSession(hash){calls.push([name,'remove',hash]);},prune(){calls.push([name,'prune']);},close(){calls.push([name,'close']);}}),fcm=transport('fcm'),future=transport('future'),broken={...transport('broken'),publishChanges(){throw Error('isolated failure');}};
  const dispatcher=Dispatcher.create({transports:{fcm,future,broken},onError:(name,error)=>errors.push([name,error.message])}),state={revision:2},changes=[{message:{id:'new'},previous:undefined}];dispatcher.publishChanges(state,changes);assert.strictEqual(calls[0][1],state);assert.strictEqual(calls[0][2],changes);assert.deepEqual(errors,[['broken','isolated failure']]);assert.strictEqual(dispatcher.get('fcm'),fcm);dispatcher.removeSession('old-session');dispatcher.prune();let done=false;const closing=dispatcher.close().then(()=>done=true);await new Promise(resolve=>setImmediate(resolve));assert.equal(done,false);release();await closing;assert.ok(calls.some(call=>call[0]==='future'&&call[1]==='remove'&&call[2]==='old-session'));assert.ok(calls.some(call=>call[0]==='future'&&call[1]==='close'));
});
