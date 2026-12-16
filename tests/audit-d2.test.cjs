// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Models=require('../lib/engine/models.cjs');
const {createApp}=require('../server.cjs'),restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const baseUrl='https://synthetic.invalid/v1';
const oldText='旧委托周五去海岛',changed='改口取消周五海岛之行',reply='记住了，取消旅行';
function scenario(){
  const s=S.initial();
  for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(s,mod.id,{enabled:false});
  R.apply(s,'waiting',{enabled:false,idleSeconds:0,maxWaitSeconds:1});
  R.apply(s,'segments',{enabled:false,minSeconds:0,maxSeconds:0});
  S.apply(s,'role.save',{name:'隔离旅伴',outreachEnabled:false,momentsAutoEnabled:false});
  Object.assign(s.settings.ai,{
    sources:[{id:'sim',template:'custom',name:'本机模拟',key:randomUUID(),baseUrl}],
    models:[{id:'x',model:'synthetic-chat',kind:'chat',capabilities:['text','tool_use'],sourceId:'sim',maxContextTokens:32000,extraBody:{}}],
    assign:{...s.settings.ai.assign,chat:'x'}
  });
  Models.migrate(s);
  const role=s.roles[0],old=S.message(s,role,'user',oldText,'text',{status:'error',error:'上次未完成'});
  S.message(s,role,'user',changed);S.message(s,role,'assistant',reply);
  return {s,old,roleId:role.id};
}
function provider(t,respond=()=>({content:'已处理这次请求'})){
  const calls=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(_config,_url,options)=>{
    calls.push(options.body.messages);
    return {choices:[{message:await respond(calls.length)}]};
  });
  return calls;
}
async function fixture(t,seed=scenario()){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-d2-'));
  let app,base,port=0,cookie,csrf;
  async function start(){
    app=createApp({dataDir:dir,port,host:'127.0.0.1',initialState:()=>structuredClone(seed.s),mediaTimers:false,providerUrlAllowlist:[baseUrl]});
    port=(await app.listen()).port;base='http://127.0.0.1:'+port;
  }
  async function stop(){app?.server.closeAllConnections();await app?.close();app=null;}
  t.after(async()=>{
    await stop();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-d2-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  await start();
  async function api(url,body,headers={}){
    const r=await fetch(base+url,{method:body===undefined?'GET':'POST',headers:{origin:base,...(cookie?{cookie,'X-CSRF-Token':csrf}:{}),
      connection:'close','content-type':Buffer.isBuffer(body)?'application/x-tar':'application/json',...headers},
      body:Buffer.isBuffer(body)?body:JSON.stringify(body)});
    const value=await r.json();
    if(url==='/api/setup'){cookie=r.headers.get('set-cookie').split(';')[0];csrf=value.csrfToken;}
    return {status:r.status,value,epoch:r.headers.get('x-pipi-chat-epoch')};
  }
  assert.equal((await api('/api/setup',{password:randomUUID(),displayName:'本机测试'})).status,200);
  const read=async()=>(await api('/api/state')).value;
  const finish=async(id,status='sent')=>{
    for(let i=0;i<150;i++){
      const state=await read();
      if(state.messages.find(m=>m.id===id)?.status===status)return state;
      await delay(40);
    }
    assert.fail('消息没有进入预期状态 '+status);
  };
  const restore=backup=>restoreWhenIdle(()=>api('/api/restore',{confirm:true,backup}));
  const raw=()=>require('./fixtures/stored-state.cjs').readState(app.db);
  return {...seed,dir,base,cookie,api,read,finish,raw,restore,restart:async()=>{await stop();await start();}};
}
for(const retryContext of ['original','current'])test('D2 F-21 '+retryContext+' keeps the original row, execution target and stored order',async t=>{
  const calls=provider(t),f=await fixture(t),before=await f.read();
  const post=()=>f.api('/api/chat/retry',{messageId:f.old.id,retryContext});
  const [a,b]=await Promise.all([post(),post()]);
  assert.deepEqual([a,b].filter(r=>r.status===200).map(r=>r.value.messageId),[f.old.id]);
  const after=await f.finish(f.old.id);
  assert.equal(calls.length,1);
  const prompt=JSON.stringify(calls[0]);
  assert.equal(prompt.split(oldText).length,2);
  for(const line of [changed,reply])assert.equal(prompt.includes(line),retryContext==='current',line);
  if(retryContext==='current')assert.ok(prompt.indexOf(oldText)>prompt.indexOf(reply));
  assert.deepEqual(after.messages.slice(0,3).map(m=>m.id),before.messages.map(m=>m.id));
  assert.equal(after.messages.at(-1).content,'已处理这次请求');
  assert.notEqual((await post()).status,200);assert.equal(calls.length,1);
});
test('D2 F-23 legacy replay after restore is blocked, distinct requests can repeat the same text',async t=>{
  const calls=provider(t),f=await fixture(t),body={roleId:f.roleId,text:'同文两次',requestId:randomUUID()};
  const one=await f.api('/api/chat',body);assert.equal(one.status,200);
  await f.finish(one.value.messageId);
  assert.equal((await f.api('/api/chat',body)).status,200);
  assert.equal((await f.api('/api/chat',{...body,text:'不同内容'})).status,409);
  const backup=(await f.api('/api/backup')).value;
  assert.equal(JSON.stringify(backup).includes(body.requestId),false);
  assert.equal((await f.restore(backup)).status,200);
  await f.restart();
  const stale=await f.api('/api/chat',body);
  assert.equal(stale.status,409);assert.equal(stale.value.code,'CHAT_RESTORED');
  assert.equal((await f.read()).messages.filter(m=>m.content===body.text).length,1);
  const next=await f.api('/api/chat',{...body,requestId:randomUUID()});
  assert.equal(next.status,200);assert.equal((await f.finish(next.value.messageId)).messages.filter(m=>m.content===body.text).length,2);
  assert.equal(calls.length,2);
});

test('D2 F-21 默认重试无需选择语境，沿用原消息位置，非法参数仍拒绝',async t=>{
  const calls=provider(t),f=await fixture(t);
  const retry=retryContext=>f.api('/api/chat/retry',{messageId:f.old.id,retryContext});
  assert.equal((await retry('unknown')).status,400);
  assert.equal((await f.read()).messages[0].status,'error');assert.equal(calls.length,0);
  assert.equal((await retry()).status,200);
  await f.finish(f.old.id);
  assert.equal(calls.length,1);
  assert.equal(JSON.stringify(calls[0]).includes(changed),false);
});
for(const retryContext of ['original','current']){
  test('D2 F-21 '+retryContext+' resumes only the unsent part of a legacy split reply without a model call',async t=>{
    const calls=provider(t),seed=scenario(),{s,roleId,old}=seed;
    const E=require('../lib/engine/execution.cjs'),first=S.message(s,s.roles[0],'assistant','开头已发。');
    s.messages.splice(1,0,s.messages.pop());
    const run=E.start(s,{id:'legacy-run',roleId});
    Object.assign(run,{targetId:old.id,status:'failed',memoryRead:null,answer:'开头已发。\n剩余正文。',segments:['开头已发。','剩余正文。'],delivered:1});
    const f=await fixture(t,seed);await f.restart();
    const response=await f.api('/api/chat/retry',{messageId:old.id,retryContext});
    assert.equal(response.status,200);
    const state=await f.finish(old.id);
    assert.equal(state.messages.filter(m=>m.content===first.content).length,1);
    assert.equal(state.messages[1].id,first.id);assert.equal(state.messages.at(-1).content,'剩余正文。');
    assert.equal(calls.length,0);
    assert.notEqual((await f.api('/api/chat/retry',{messageId:old.id,retryContext})).status,200);
  });
  test('D2 F-21 '+retryContext+' reuses a committed payment across a failed answer, later chat and changed tool ID',async t=>{
    const calls=provider(t,n=>{
      if(n===1||n===4)return {role:'assistant',content:null,tool_calls:[{id:'pay-'+n,type:'function',
        function:{name:'send_transfer',arguments:JSON.stringify({amountYuan:5,note:n===1?'车费':'车费啦'})}}]};
      if(n===2)throw Object.assign(new Error('模拟转账后断线'),{status:400});
      return {content:n===3?'收到新安排。':'收到转账回执。'};
    });
    const f=await fixture(t),send=text=>f.api('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});
    const {messageId}= (await send('模拟支付本次车费')).value;
    await f.finish(messageId,'error');
    const before=f.raw(),runId=Object.values(before.engine.data.execution.runs).find(r=>r.targetId===messageId).id;
    assert.equal(before.wallet.transactions.length,1);assert.equal(calls.length,2);
    await f.finish((await send('后来决定换车')).value.messageId);
    await f.restart();
    const result=await f.api('/api/chat/retry',{messageId,retryContext});
    assert.equal(result.status,200);await f.finish(messageId);
    const after=f.raw();
    assert.deepEqual(after.wallet.transactions.map(row=>row.id),before.wallet.transactions.map(row=>row.id));
    assert.equal(after.wallet.roleBalances[f.roleId],before.wallet.roleBalances[f.roleId]);
    assert.deepEqual(Object.values(after.engine.data.execution.runs).filter(r=>r.targetId===messageId).map(r=>r.id),[runId]);
    assert.equal(after.engine.data.execution.actions.filter(a=>a.name==='send_transfer'&&a.status==='completed').length,1);
    assert.equal(JSON.stringify(calls[3]).includes('后来决定换车'),retryContext==='current');
    assert.equal(calls.length,5);
  });
}

test('D2 F-21 a normal send during a historical retry stays queued and gets its own answer',async t=>{
  const blocked=Promise.withResolvers(),started=Promise.withResolvers();
  const calls=provider(t,async n=>{
    if(n===1){started.resolve();await blocked.promise;}
    return {content:n===1?'补上旧回复':'回答新消息'};
  });
  const f=await fixture(t);
  assert.equal((await f.api('/api/chat/retry',{messageId:f.old.id,retryContext:'current'})).status,200);
  await started.promise;
  let next;
  try{
    next=await f.api('/api/chat',{roleId:f.roleId,text:'排队问路',requestId:randomUUID()});
    assert.equal(next.status,200);assert.equal(calls.length,1);
    assert.equal(JSON.stringify(calls[0]).includes('排队问路'),false);
  }finally{blocked.resolve();}
  const state=await f.finish(next.value.messageId);
  assert.equal(calls.length,2);
  assert.deepEqual(state.messages.filter(m=>m.sender==='assistant').slice(-2).map(m=>m.content),['补上旧回复','回答新消息']);
});
test('D2 F-21 a completed photo with a new tool call ID is never generated or sent again',async t=>{
  const seed=scenario(),{s,old,roleId}=seed,E=require('../lib/engine/execution.cjs');
  s.settings.ai.models.push({id:'photo',sourceId:'sim',model:'isolated-photo',kind:'image',capabilities:[],extraBody:{}});
  s.settings.ai.assign.image='photo';
  R.apply(s,'selfie',{enabled:true});
  const picture='data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../public/icons/pipi-192.png')).toString('base64');
  const sent=S.message(s,s.roles[0],'assistant',picture,'image');
  const run=E.start(s,{id:'prior-photo',roleId});
  Object.assign(run,{status:'failed',targetId:old.id,memoryRead:null});
  E.data(s).actions.push({id:'a'.repeat(64),runId:run.id,roleId,name:'send_photo',callId:'original-photo',
    status:'completed',at:Date.now(),completedAt:Date.now(),result:{sentToChat:true,messageId:sent.id}});
  const generated=t.mock.method(require('../lib/engine/photo-actions.cjs'),'execute',async()=>{throw new Error('意外重复发图');});
  const calls=provider(t,n=>n===1?{role:'assistant',content:null,tool_calls:[{id:'changed-photo',type:'function',
    function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'换个说法描述同一张图'})}}]}:{content:'已收到之前的照片回执。'});
  const f=await fixture(t,seed);
  assert.equal((await f.api('/api/chat/retry',{messageId:old.id,retryContext:'current'})).status,200);
  const state=await f.finish(old.id);
  assert.equal(calls.length,2);assert.equal(generated.mock.callCount(),0);
  assert.deepEqual(state.messages.filter(m=>m.type==='image').map(m=>m.id),[sent.id]);
  assert.equal(f.raw().engine.data.execution.actions.filter(a=>a.name==='send_photo').length,1);
  assert.ok(calls[1].some(m=>m.role==='tool'&&m.tool_call_id==='changed-photo'&&!m.content.includes('error')));
});

test('D2 F-23 streamed restore also rotates the epoch and rejects pre-restore receipts',async t=>{
  const calls=provider(t),f=await fixture(t);
  const {epoch}=await f.api('/api/state'),body={roleId:f.roleId,text:'流式备份发送',requestId:'p2_'+epoch+'_'+randomUUID()};
  await f.finish((await f.api('/api/chat',body)).value.messageId);
  const prepared=await f.api('/api/backup/prepare',{includeKeys:false,includeMedia:true});
  assert.equal(prepared.status,200);
  const archive=await fetch(f.base+'/api/backup/download?token='+prepared.value.token,{headers:{cookie:f.cookie,connection:'close'}});
  assert.equal(archive.status,200);
  const bytes=Buffer.from(await archive.arrayBuffer());
  assert.equal(bytes.includes(Buffer.from(body.requestId)),false);
  const result=await restoreWhenIdle(()=>f.api('/api/restore/tar',bytes));
  assert.equal(result.status,200);assert.notEqual(result.epoch,epoch);
  assert.equal((await f.api('/api/chat',body)).value.code,'CHAT_RESTORED');
  assert.equal((await f.read()).messages.filter(m=>m.content===body.text).length,1);assert.equal(calls.length,1);
});
test('D2 F-23 restore rotates only the destination, never imports request credentials and leaves rejected restores alone',async t=>{
  const calls=provider(t),a=await fixture(t),b=await fixture(t);
  const source=(await a.api('/api/state')).epoch,prior=(await b.api('/api/state')).epoch;
  assert.match(source,/^i[0-9a-f]{24}$/);assert.notEqual(source,prior);
  const body={roleId:a.roleId,requestId:'p2_'+source+'_'+randomUUID(),text:'相同正文'};
  const sent=await a.api('/api/chat',body);await a.finish(sent.value.messageId);
  const backup=(await a.api('/api/backup')).value;
  assert.equal(JSON.stringify(backup).includes(source),false);
  const invalid=await b.restore({version:'unsupported'});
  assert.notEqual(invalid.status,200);assert.equal((await b.api('/api/state')).epoch,prior);
  const restored=await b.restore(backup);
  assert.equal(restored.status,200);assert.match(restored.epoch,/^r[0-9a-f]{24}$/);
  const epoch=restored.epoch;
  assert.notEqual(epoch,prior);assert.notEqual(epoch,source);
  assert.equal((await b.read()).messages.some(m=>m.clientRequestId),false);
  for(const requestId of [body.requestId,'p2_'+prior+'_'+randomUUID()]){
    const wrong=await b.api('/api/chat',{...body,requestId});
    assert.equal(wrong.status,409);assert.equal(wrong.value.code,'CHAT_RESTORED');
  }
  const oldHeader={'X-Pipi-Chat-Epoch':prior};
  assert.equal((await b.api('/api/chat/send',{...body,requestId:randomUUID()},oldHeader)).status,409);
  assert.equal((await b.api('/api/chat/retry',{messageId:a.old.id,retryContext:'current'},oldHeader)).status,409);
  assert.equal((await a.api('/api/chat',body)).status,200);
  assert.equal(calls.length,1);
  const next=await b.api('/api/chat',{...body,requestId:'p2_'+epoch+'_'+randomUUID()});
  assert.equal(next.status,200);
  await b.finish(next.value.messageId);await b.restart();
  assert.equal((await b.api('/api/state')).epoch,epoch);
  assert.equal((await b.read()).messages.filter(m=>m.content===body.text).length,2);
  assert.equal(calls.length,2);
});

for(const edit of [false,true])test('D2 F-21/F-23 Chrome 离线重连、恢复后直接'+(edit?'编辑发送':'重试')+'及 SQLite 重启',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:90000
},async t=>{
  const calls=provider(t),f=await fixture(t);
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:360,height:800},serviceWorkers:'block',reducedMotion:'reduce'});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  const page=await context.newPage(),errors=[],posts=[],retries=[];
  page.setDefaultTimeout(10000);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    if(req.url()===f.base+'/api/chat')posts.push(req.postDataJSON());
    if(req.url()===f.base+'/api/chat/retry')retries.push(req.postDataJSON());
  });
  const loc=s=>page.locator(s).first(),send=loc('#compose-form button[type=submit]'),input=loc('#compose-text');
  const ok=loc('#alert-confirm'),cancel=loc('.alert-actions [data-close]');
  const open=async()=>{
    await page.goto(f.base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await loc('#chat-messages[data-scroll-ready=true]').waitFor();
  };
  const shot=async name=>{
    if(process.env.PIPI_D2_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_D2_SHOTS,name+'.png'),animations:'disabled'});
  };
  const badge=loc('[data-retry="'+f.old.id+'"]');
  await open();await badge.click();await ok.waitFor();
  assert.equal(await loc('#alert-title').innerText(),'重新发送？');
  assert.equal(await loc('#alert-description').innerText(),'上次未完成');
  assert.equal(await page.locator('[name=retryContext], [role=radiogroup]').count(),0);
  await cancel.click();await ok.waitFor({state:'detached'});assert.deepEqual(retries,[]);
  await badge.click();await ok.waitFor();await shot('retry-old');
  await ok.evaluate(el=>{el.click();el.click();});
  await page.waitForFunction(id=>Pipi.getState().messages.some(m=>m.id===id&&m.status==='sent'),f.old.id);
  assert.deepEqual(retries,[{messageId:f.old.id}]);
  assert.equal(calls.length,1);assert.equal(JSON.stringify(calls[0]).includes(changed),false);
  const failed=loc('[data-failed-send]'),unsure='断线时未确认的消息',draft='恢复前写的草稿';
  await page.route(f.base+'/api/chat',route=>route.abort('internetdisconnected'),{times:1});
  await input.fill(unsure);await send.click();await failed.waitFor();
  assert.equal(posts.length,1);assert.match(posts[0].requestId,/^p2_i/);
  await context.setOffline(true);
  await page.waitForFunction(()=>!navigator.onLine);
  await input.fill(draft);
  await page.evaluate(()=>PipiPageState.flush());
  // While the browser is offline, complete the uncertain request and restore
  // a backup that already contains the text, without its private receipt.
  const accepted=await f.api('/api/chat',posts[0]);
  await f.finish(accepted.value.messageId);
  const backup=(await f.api('/api/backup')).value;
  assert.equal((await f.restore(backup)).status,200);
  await context.setOffline(false);
  await page.waitForFunction(()=>navigator.onLine&&!Pipi.isReadOnly()&&Pipi.getState().messages.some(m=>m.content==='断线时未确认的消息'));
  assert.equal(posts.length,1);assert.equal(await input.innerText(),draft);
  await page.evaluate(async()=>{PipiPageState.flush();await PipiStateSync.client.persist();});
  await open();await failed.waitFor();
  const text=edit?'编辑后的消息':unsure;
  await failed.click();await page.getByRole('button',{name:edit?'编辑':'重试',exact:true}).click();
  if(edit){
    const content=loc('.failed-send-editor textarea');
    await content.waitFor();
    assert.equal(await content.inputValue(),unsure);
    assert.equal(await page.locator('.failed-send-editor input[type=checkbox]').count(),0);
    await content.fill(text);await shot('edit-restored');
    await loc('#overlay .modal-form [type=submit]').click();
  }
  await failed.waitFor({state:'detached'});
  await page.waitForFunction(({text,count})=>Pipi.getState().messages.filter(m=>m.content===text&&m.status==='sent').length===count,{text,count:edit?1:2});
  assert.equal(await ok.count(),0);
  assert.notEqual(posts[1].requestId,posts[0].requestId);
  assert.equal(posts.length,2);assert.match(posts[1].requestId,/^p2_r/);
  assert.equal(await input.innerText(),draft);
  await page.setViewportSize({width:1280,height:900});
  await send.click();
  await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.content==='恢复前写的草稿'&&m.status==='sent'));
  assert.equal(posts.length,3);assert.equal(calls.length,4);
  assert.equal(await ok.count(),0);assert.match(posts[2].requestId,/^p2_r/);
  const before=await f.read();await context.close();await f.restart();
  const after=await f.read();assert.deepEqual(after.messages,before.messages);
  assert.equal(after.messages.filter(m=>m.content===unsure).length,edit?1:2);
  if(edit)assert.equal(after.messages.filter(m=>m.content===text).length,1);
  assert.equal(after.messages.filter(m=>m.content===draft).length,1);
  assert.deepEqual(errors,[]);
});
