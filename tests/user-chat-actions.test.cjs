// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createApp}=require('../server.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Pipeline=require('../lib/engine/pipeline.cjs');
const Models=require('../lib/engine/models.cjs'),Scheduler=require('../lib/engine/modules/scheduler.cjs');
const {readState}=require('../lib/message-store.cjs');
const ok=r=>{assert.equal(r.status,200,r.error);return r;};
async function until(condition){
  for(let i=0;i<200;i++){if(condition())return;await delay(40);}
  assert.fail('等待后台操作超时');
}
async function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-user-chat-'));
  let app,url,service;
  const create=Runtime.create;
  t.mock.method(Runtime,'create',options=>{service=options;return create(options);});
  t.mock.method(Models,'resolveChat',async()=>({id:'fake'}));
  t.mock.method(Pipeline,'run',async()=> '收到。');
  const headers={'content-type':'application/json'};
  async function start(){
    app=createApp({dataDir:dir,demoModel:true});
    const {port}=await app.listen(0,'127.0.0.1');
    url=headers.origin='http://127.0.0.1:'+port;
  }
  await start();
  t.after(async()=>{
    await app.close();
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dir),/^pipi-user-chat-/);
    fs.rmSync(dir,{recursive:true});
  });
  async function post(route,body){
    const res=await fetch(url+'/api/'+route,{method:'POST',headers,body:JSON.stringify(body)});
    const result=await res.json();
    if(result.csrfToken){
      headers.cookie=res.headers.get('set-cookie').split(';')[0];
      headers['x-csrf-token']=result.csrfToken;
    }
    return {...result,status:res.status};
  }
  const password='Isolated-user-chat_2026!',act=(type,payload)=>post('action',{type,payload});
  ok(await post('setup',{password,displayName:'测试'}));
  const roleId=ok(await act('role.save',{name:'甲',voiceMode:'off',momentsPhotoMode:'off'})).createdId;
  const state=()=>readState(app.db);
  const boundary=()=>({roleId,requestId:crypto.randomUUID(),
    throughMessageId:state().messages.findLast(m=>m.roleId===roleId)?.id??null,
    throughPaymentId:state().wallet.transactions.findLast(m=>m.roleId===roleId)?.id??null});
  const restart=async()=>{await app.close();await start();ok(await post('login',{password}));};
  return {post,act,state,roleId,boundary,restart,get db(){return app.db;},get service(){return service;}};
}

for(const op of ['conversation.clear','conversation.delete']){
  test('A '+op+' 重放不能清除后来发送的消息和转账',async t=>{
    const {act,post,state,roleId,boundary,restart}=await fixture(t);
    const clear=boundary();
    ok(await act(op,clear));await restart();ok(await act(op,clear));
    const sent=ok(await post('chat/send',{roleId,text:'新的消息',requestId:'message-after'}));
    ok(await act('wallet.transfer',{roleId,type:'transfer',amountCents:10,requestId:'payment-after'}));
    const balance=state().wallet.balanceCents;
    const repeat=await act(op,clear);
    assert.equal(repeat.status,409);assert.match(repeat.error,/重新确认/);
    assert.ok(state().messages.some(m=>m.id===sent.messageId));
    assert.equal(state().wallet.transactions.at(-1).status,'pending');
    assert.equal(state().wallet.balanceCents,balance);
    ok(await act(op,boundary()));
    assert.equal(state().wallet.transactions.at(-1).status,'returned');
  });
  test('A '+op+' 首次请求延迟到达也要校验消息边界和款项边界',async t=>{
    const {act,state,roleId,boundary}=await fixture(t);
    const draft=boundary();
    ok(await act('wallet.transfer',{roleId,type:'transfer',amountCents:20,requestId:'payment-late'}));
    assert.equal((await act(op,draft)).status,409);
    ok(await act('message.delete',{roleId,id:state().messages.at(-1).id}));
    assert.equal((await act(op,draft)).status,409);
    assert.equal((await act(op,{roleId})).status,400);
    assert.equal(state().wallet.transactions.at(-1).status,'pending');
  });
}

test('B 每 24 小时喝水只响一次，删除后不复活，新草稿可以重建',async t=>{
  const f=await fixture(t),{post,roleId,state}=f;
  const input={roleId,note:'喝水',schedule:{type:'interval',intervalMs:86400000},requestId:'water-draft'};
  const save=()=>post('engine/jobs/save',input);
  const pair=await Promise.all([save(),save()]);
  const first=ok(pair[0]).job;
  await f.restart();
  const again=ok(await save()).job;
  const now=Math.max(...state().engine.jobs.map(j=>j.nextAt))+1;
  Scheduler.jobs[0].run({...f.service,now,onlineSince:now-1,isBusy:()=>false});
  assert.equal(state().messages.filter(m=>m.content==='喝水').length,1);
  assert.equal(ok(pair[1]).job.id,first.id);assert.equal(again.nextAt,first.createdAt+86400000);
  assert.equal((await post('engine/jobs/save',{...input,note:'运动'})).status,409);
  const second=ok(await post('engine/jobs/save',{...input,requestId:'new-water-draft'})).job;
  assert.notEqual(second.id,first.id);
  ok(await post('engine/jobs/delete',{roleId,id:first.id}));ok(await save());
  assert.deepEqual(state().engine.jobs.map(j=>j.id),[second.id]);
});

test('B 旧库升级保留原动态回执，删除一次性提醒后重放原请求不重建',async t=>{
  const f=await fixture(t),{act,post,state,roleId}=f;
  const moment={content:'老动态',requestId:'existing-draft'};
  ok(await act('moment.create',moment));
  f.db.exec('ALTER TABLE draft_receipts DROP COLUMN result');
  await f.restart();
  ok(await act('moment.create',moment));assert.equal(state().moments.length,1);
  const input={roleId,note:'去散步',schedule:{type:'once',at:Date.now()+3600000},requestId:'once-walk'};
  const first=ok(await post('engine/jobs/save',input)).job;
  const second=ok(await post('engine/jobs/save',{...input,requestId:'another-walk'})).job;
  assert.notEqual(first.id,second.id);
  ok(await post('engine/jobs/delete',{roleId,id:first.id}));await f.restart();
  assert.equal(ok(await post('engine/jobs/save',input)).job,null);
  assert.deepEqual(state().engine.jobs.map(j=>j.id),[second.id]);
});

test('C 服务重启后同一测试只返回结果状态，不保存媒体或重复调用',async t=>{
  const {post,restart}=await fixture(t);
  const probe=t.mock.method(require('../lib/engine/model-test.cjs'),'testConnection',async()=>({
    ok:true,kind:'image',modelId:'local-image',testMode:'generate',image:'private',width:64,height:64,
  }));
  const run=()=>post('engine/models/test',{modelId:'local-image',testMode:'generate',confirmPaidTest:true,requestId:'image-draft'});
  assert.equal(ok(await run()).image,'private');
  await restart();
  const replay=ok(await run());assert.equal(replay.image,undefined);
  assert.equal(replay.width,64);assert.equal(replay.replayed,true);assert.equal(probe.mock.calls.length,1);
});

test('D 图片、整组逐条和合并转发、拍一拍重放不重复，另一次手势生效',async t=>{
  const {act,state,roleId,restart}=await fixture(t);
  const targetRoleId=ok(await act('role.save',{name:'乙'})).createdId;
  const image='data:image/png;base64,'+(await require('sharp')({create:{width:32,height:32,channels:3,background:'#349878'}}).png().toBuffer()).toString('base64');
  async function twice(type,payload){
    ok(await act(type,payload));ok(await act(type,payload));
  }
  for(const requestId of ['picture-a','picture-b'])await twice('image.forward',{image,targetRoleId:roleId,requestId});
  const images=state().messages.filter(m=>m.type==='image'),ids=images.slice(0,2).map(m=>m.id);
  for(const mode of ['merged','individual'])await twice('message.forward',{ids,roleId,targetRoleId,mode,requestId:'batch-'+mode});
  const pat={roleId,requestId:'pat-draft'};
  ok(await act('message.pat',pat));await restart();ok(await act('message.pat',pat));
  ok(await act('message.pat',{...pat,requestId:'second-pat'}));
  const rows=state().messages.filter(m=>m.roleId===targetRoleId);
  assert.deepEqual([images.length,rows.filter(m=>m.type==='forward').length,rows.filter(m=>m.type==='image').length,
    state().messages.filter(m=>m.meta?.kind==='pat').length],[2,1,2,2]);
  assert.equal((await act('message.pat',{...pat,roleId:targetRoleId})).status,409);
});

test('E 邀请发动态后立即私聊，动态和私聊回复各一条',async t=>{
  const {post,roleId,state}=await fixture(t);
  let release;
  Pipeline.run.mock.mockImplementation(async({kind,signal})=>{
    if(kind!=='moment')return '收到。';
    await new Promise(resolve=>{release=resolve;signal.addEventListener('abort',resolve,{once:true});});
    return '湖边的月亮很圆。';
  });
  const invite={roleId,requestId:'invite-moon'};
  ok(await post('moments/generate',invite));await until(()=>release);
  try{ok(await post('chat/send',{roleId,requestId:'after-invite',text:'早安'}));}finally{release();}
  await until(()=>state().messages.some(m=>m.sender==='assistant'));
  assert.deepEqual(state().moments.map(m=>m.content),['湖边的月亮很圆。']);
  ok(await post('moments/generate',invite));
  assert.equal(Pipeline.run.mock.calls.length,2);
});

test('F 清空写入失败，原消息仍等待并收到回复，旧确认失效',async t=>{
  const {post,roleId,act,state,db,boundary}=await fixture(t);
  const {messageId}=ok(await post('chat/send',{roleId,requestId:'pending-chat',text:'稍等'}));
  const draft=boundary();
  db.exec("CREATE TEMP TRIGGER fail_clear BEFORE DELETE ON main.messages BEGIN SELECT RAISE(ABORT,'forced failure'); END;");
  try{assert.equal((await act('conversation.clear',draft)).status,500);}finally{db.exec('DROP TRIGGER fail_clear');}
  const row=state().messages.find(m=>m.id===messageId);
  assert.equal(row.status,'pending');assert.equal(row.error,undefined);
  await until(()=>state().messages.some(m=>m.sender==='assistant'));
  assert.equal((await act('conversation.clear',draft)).status,409);
});

for(const type of ['message.delete','message.recall','message.favorite'])test('G '+type+' 拒绝跨好友操作',async t=>{
  const {act,state,roleId}=await fixture(t);
  const other=ok(await act('role.save',{name:'乙'})).createdId;
  ok(await act('message.pat',{roleId,requestId:'pat-owner'}));
  const before=state().messages.at(-1),r=await act(type,{roleId:other,id:before.id});
  assert.equal(r.status,409);assert.match(r.error,/不属于/);
  assert.deepEqual(state().messages.at(-1),before);assert.equal(state().favorites.length,0);
});
test('G 不允许借用其他好友的编号删除记忆、转发或重试消息',async t=>{
  const {act,post,roleId,state}=await fixture(t);
  const other=ok(await act('role.save',{name:'乙'})).createdId;
  ok(await act('memory.save',{roleId,content:'甲的记忆'}));
  const id=state().memories[0].id,messageId=state().messages.find(m=>m.roleId===roleId).id;
  assert.equal((await act('memory.delete',{roleId:other,id})).code,'ROLE_MISMATCH');
  assert.equal(state().memories[0].id,id);
  assert.equal((await act('message.forward',{roleId:other,targetRoleId:other,ids:[messageId],requestId:'wrong-friend'})).code,'ROLE_MISMATCH');
  for(const route of ['chat/retry','voice/speak','voice/transcribe'])
    assert.equal((await post(route,{roleId:other,messageId})).code,'ROLE_MISMATCH');
});
test('H 旧结束请求不影响新状态',async t=>{
  const {act,state}=await fixture(t);
  ok(await act('status.save',{preset:'busy'}));
  const draft={startedAt:state().profile.status.startedAt};
  ok(await act('status.end',draft));ok(await act('status.end',draft));
  ok(await act('status.save',{preset:'happy'}));
  assert.equal((await act('status.end',draft)).status,409);
  assert.equal((await act('status.end',{})).status,400);
  assert.equal(state().profile.status.preset,'happy');
});
test('I 点赞仅接受明确布尔值',async t=>{
  const {act,state}=await fixture(t);
  ok(await act('moment.create',{content:'月亮',requestId:'moon-post'}));
  const id=state().moments.at(-1).id;
  ok(await act('moment.like',{id,liked:true}));
  assert.equal((await act('moment.like',{id})).status,400);
  assert.deepEqual(state().moments.at(-1).likes,['me']);
});

test('I 页面不会发送缺少草稿编号的动态、评论、笔记和记账创建请求',async()=>{
  const vm=require('node:vm'),{appFunction}=require('./fixtures/app-source.cjs');
  const calls=[];
  const scope=vm.createContext({refresh(){},sessionWritable:()=>true,optimisticEdit(){},optimisticEdits:new Map(),
    api:async(_,body)=>{calls.push(body);return {};}});
  vm.runInContext(appFunction('act','app'),scope);
  for(const type of ['moment.create','moment.comment','favorite.save','ledger.save']){
    const payload=type==='moment.comment'?{id:'post'}:{};
    await assert.rejects(scope.act(type,payload),/提交编号/);
    await scope.act(type,{...payload,requestId:crypto.randomUUID()});
  }
  assert.equal(calls.length,4);assert.ok(calls.every(call=>call.payload.requestId));
});

test('B、D 页面重交同一表单沿用编号，重新打开表单另发编号',async()=>{
  const vm=require('node:vm'),{appFunction}=require('./fixtures/app-source.cjs');
  const calls=[];
  let submit;
  const form={isConnected:false,elements:{note:{value:'喝水'},repeat:{value:'interval'},hours:{value:'24'}},querySelectorAll:()=>[]};
  const openModal=(_title,_body,handler)=>{submit=handler;};
  const P=()=>({openModal,api:async(_,input)=>{calls.push(input);throw Error('回执丢失');},getState:()=>({settings:{modules:{}}})});
  const scope=vm.createContext({P,crypto,openModal,act:P().api,window:{PipiPicker:{date:()=>''}},
    document:{querySelector:()=>({classList:{add(){}},querySelector:()=>form})},
    deps:{state:{messages:[{id:'m',roleId:'甲'}],roles:[]}},afterOverlayBack:async()=>{},
    formValues:()=>({targetRoleId:'乙',mode:'merged'}),esc:x=>x,
    timezone:()=> 'Asia/Shanghai',scheduleTypes:{},weekdays:[],localParts:()=>({})});
  const ui=fs.readFileSync(path.join(__dirname,'../public/reminder-ui.js'),'utf8');
  vm.runInContext(ui.slice(ui.indexOf('  function readSchedule'),ui.indexOf('  function bind(roleId)'))+
    appFunction('forwardMessages','chat-actions'),scope);
  for(const open of [()=>scope.openEditor('甲'),()=>scope.forwardMessages(['m'])]){
    await open();
    for(let i=0;i<2;i++)await assert.rejects(submit(form),/回执丢失/);
    await open();await assert.rejects(submit(form),/回执丢失/);
    const [first,retry,next]=calls.splice(0);
    assert.match(first.requestId,/^[-\w]{8,100}$/);
    assert.equal(retry.requestId,first.requestId);assert.notEqual(next.requestId,first.requestId);
  }
});

test('A 清空回执迟到不删除后来的本机待发消息',async()=>{
  const vm=require('node:vm'),{appFunction}=require('./fixtures/app-source.cjs');
  const roleId='甲',old={requestId:'old',roleId},fresh={requestId:'fresh',roleId};
  const pendingSends=new Map(),failedSends=new Map([['old',old]]);
  const saved=new Set(['old']),ack=Promise.withResolvers();
  const scope=vm.createContext({crypto,state:{},messagesForRole:()=>[],window:{},failedSends,pendingSends,
    sessionWritable:()=>true,optimisticEdit(){},optimisticEdits:new Map(),refresh(){},api:()=>ack.promise,
    outboxBinding:()=>({mode:'server'}),outboxStore:async(_,command)=>{
      if(command.op==='clear')saved.clear();
      if(command.op==='remove')saved.delete(command.id);
    }});
  vm.runInContext(appFunction('conversationDraft','app')+appFunction('act','app'),scope);
  const payload=scope.conversationDraft(roleId);
  const request=scope.act('conversation.clear',payload);
  pendingSends.set('fresh',fresh);failedSends.set('fresh',fresh);saved.add('fresh');
  ack.resolve({});await request;
  assert.deepEqual([...saved],['fresh']);assert.deepEqual([...failedSends.keys()],['fresh']);
  assert.ok(!fresh.cancelled);
});
