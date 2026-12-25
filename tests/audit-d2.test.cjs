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
  return {...seed,dir,base,cookie,api,read,finish,raw,restore,get app(){return app;},restart:async()=>{await stop();await start();}};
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
test('重启后只自动交付整组已入队的剩余照片，再次重启不重复发送',async t=>{
  const seed=scenario(),{s,old,roleId}=seed,E=require('../lib/engine/execution.cjs');
  s.settings.ai.sources.push({...s.settings.ai.sources[0],id:'sim-image',kind:'image'});
  s.settings.ai.models.push({id:'photo',sourceId:'sim-image',model:'isolated-photo',kind:'image',capabilities:[],extraBody:{}});
  s.settings.ai.assign.image='photo';R.apply(s,'selfie',{enabled:true});
  old.status='sent';delete old.error;
  const picture='data:image/png;base64,'+fs.readFileSync(path.join(__dirname,'../public/icons/pipi-192.png')).toString('base64');
  const first=S.message(s,s.roles[0],'assistant',picture,'image'),last={...first,id:S.id()};
  const run=E.start(s,{id:'queue',roleId});
  Object.assign(run,{targetId:old.id,status:'completed',memoryRead:null,deliveryVersion:1,finalQueued:true,
    photoJobs:[{id:'photo-job',reserved:2,queued:2,status:'pending'}]});
  E.enqueue(s,run.id,first);E.enqueue(s,run.id,last);run.deliveryCursor=1;
  const calls=provider(t),f=await fixture(t,seed);
  await f.restart();await f.finish(last.id);await f.restart();
  const state=await f.read();
  assert.deepEqual(state.messages.filter(m=>m.type==='image').map(m=>m.id),[first.id,last.id]);
  assert.equal(state.messages.find(m=>m.id===old.id).status,'sent');
  assert.equal(state.messages.some(m=>m.content.includes('图片生成失败')),false);
  assert.equal(f.raw().engine.data.execution.runs.queue.deliveryCursor,2);
  assert.equal(calls.length,0);
});

test('D2 F-21 a completed photo with a new tool call ID is never generated or sent again',async t=>{
  const seed=scenario(),{s,old,roleId}=seed,E=require('../lib/engine/execution.cjs');
  s.settings.ai.sources.push({...s.settings.ai.sources.find(x=>x.id==='sim'),id:'sim-image',kind:'image'});
  s.settings.ai.models.push({id:'photo',sourceId:'sim-image',model:'isolated-photo',kind:'image',capabilities:[],extraBody:{}});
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

for(const edit of [false,true])test('D2 F-21/F-23 Chrome 离线重连、恢复后隔离旧待发记录'+(edit?'及手动新发':'并确认不重发')+'及 SQLite 重启',{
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
    if(req.url()===f.base+'/api/chat/send')posts.push(req.postDataJSON());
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
  await open();await badge.click();await loc('.sheet-caption').waitFor();
  assert.equal(await loc('.sheet-caption').innerText(),'消息已送达，回复失败 · 上次未完成');
  assert.deepEqual(await page.locator('.sheet-action').allInnerTexts(),['重试回复','编辑','删除']);
  await loc('.overlay-mask').click({position:{x:5,y:5}});assert.deepEqual(retries,[]);
  await badge.click();await shot('retry-old');
  await loc('[data-sheet="0"]').evaluate(el=>{el.click();el.click();});
  await page.waitForFunction(id=>Pipi.getState().messages.some(m=>m.id===id&&m.status==='sent'),f.old.id);
  assert.deepEqual(retries,[{messageId:f.old.id,roleId:f.roleId,retryContext:'original',expectedFailureId:f.old.id}]);
  assert.equal(calls.length,1);assert.equal(JSON.stringify(calls[0]).includes(changed),false);
  const failed=loc('[data-failed-send]'),unsure='断线时未确认的消息',draft='恢复前写的草稿';
  await page.route(f.base+'/api/chat/send',route=>route.abort('internetdisconnected'),{times:1});
  await input.fill(unsure);await send.click();await page.getByText('正在重试（第1次）',{exact:true}).waitFor();
  assert.equal(await failed.count(),0);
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
  await open();await failed.waitFor({state:'detached'});
  assert.equal(posts.length,1);assert.equal(await input.innerText(),draft);
  const text=edit?'编辑后的消息':unsure;
  if(edit){
    await input.fill(text);await send.click();
    await page.waitForFunction(text=>Pipi.getState().messages.some(m=>m.content===text&&m.status==='sent'),text);
    assert.notEqual(posts[1].requestId,posts[0].requestId);
    await input.fill(draft);
  }
  await page.setViewportSize({width:1280,height:900});
  await send.click();
  await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.content==='恢复前写的草稿'&&m.status==='sent'));
  assert.equal(posts.length,edit?3:2);assert.equal(calls.length,edit?4:3);
  assert.equal(await ok.count(),0);assert.match(posts.at(-1).requestId,/^p2_r/);
  const before=await f.read();await context.close();await f.restart();
  const after=await f.read();assert.deepEqual(after.messages,before.messages);
  assert.equal(after.messages.filter(m=>m.content===unsure).length,1);
  if(edit)assert.equal(after.messages.filter(m=>m.content===text).length,1);
  assert.equal(after.messages.filter(m=>m.content===draft).length,1);
  assert.deepEqual(errors,[]);
});

test('A5 旧缓存缺少失败编号，重新打开聊天后仍能按原话重试一次', {
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:45000
},async t=>{
  const seed=scenario(),calls=provider(t);
  seed.old.failureId=randomUUID();
  const f=await fixture(t,seed);
  const browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  const open=async()=>{
    const page=await context.newPage();page.setDefaultTimeout(9000);
    await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
    await page.goto(f.base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    return page;
  };
  const first=await open();
  await first.waitForFunction(async id=>(await PipiLocalCache.loadRole(PipiLocalCache.peekScope(),id))?.loaded,f.roleId);
  // Model the old cache projection in this disposable browser only.
  await first.evaluate(async id=>{
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open('pipi-cache-'+PipiLocalCache.peekScope());
      req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
    });
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('messages','readwrite'),store=tx.objectStore('messages'),req=store.get(id);
      req.onsuccess=()=>{const row=req.result;delete row.failureId;store.put(row);};
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
    });db.close();
  },seed.old.id);
  await first.close();
  const page=await open();
  const badge=page.locator('[data-retry="'+seed.old.id+'"]');await badge.waitFor();
  const version=await page.evaluate(id=>Pipi.getState().messages.find(m=>m.id===id)?.failureId,seed.old.id);
  assert.equal(version,seed.old.failureId);
  await badge.click();await page.locator('[data-sheet="0"]').click();await f.finish(seed.old.id);
  assert.equal(calls.length,1);assert.doesNotMatch(JSON.stringify(calls[0]),new RegExp(changed));
});

test('首次发送已落库但原回执未返回，连发按编号和点击顺序交付，重新输入相同文字仍是一条新消息',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:30000
},async t=>{
  const seed=scenario();seed.s.messages=[];
  R.apply(seed.s,'waiting',{enabled:true,idleSeconds:2.5,maxWaitSeconds:20,draftHoldSeconds:3.5});
  const calls=provider(t),f=await fixture(t,seed);
  const browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const gate=Promise.withResolvers(),recorded=Promise.withResolvers(),finished=Promise.withResolvers();
  t.after(async()=>{gate.resolve();await browser.close();});
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce',hasTouch:true,isMobile:true});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  await context.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const page=await context.newPage(),sent=[],errors=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route(f.base+'/api/chat/send',async route=>{
    const body=route.request().postDataJSON();
    sent.push(body.client_msg_id);
    if(sent.length>1)return route.continue();
    const response=await route.fetch();
    recorded.resolve(response.status());
    await gate.promise;
    await route.fulfill({response});
    finished.resolve();
  });
  await page.goto(f.base);
  await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
  await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
  await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
  const texts=['在吗','在吗','一起去书店吧'],input=page.locator('#compose-text');
  for(const [i,text] of texts.entries()){
    await input.fill(text);
    await page.locator('#compose-form button[type=submit]').click();
    await page.waitForFunction(()=>!document.querySelector('#compose-text').textContent.trim());
    if(!i)assert.equal(await recorded.promise,202);
  }
  // Hold the original HTTP reply until the entire turn is visible.
  await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.sender==='assistant'));
  const verify=async()=>{
    const state=await f.read(),mine=state.messages.filter(m=>m.sender==='user');
    assert.deepEqual(mine.map(m=>m.content),texts);
    assert.deepEqual(mine.map(m=>m.clientRequestId),sent);
    assert.equal(new Set(sent).size,texts.length);
    assert.equal(calls.length,1);
    assert.match(JSON.stringify(calls[0]),/一起去书店吧/);
    assert.equal(state.messages.filter(m=>m.sender==='assistant').length,1);
  };
  await verify();
  gate.resolve();await finished.promise;
  await page.waitForFunction(()=>document.querySelectorAll('#chat-messages .message-row.mine').length===3&&!document.querySelector('#chat-messages [data-pending-id]'));
  await verify();assert.deepEqual(errors,[]);
});

test('A4 A5 浏览器连发、停止、重试、撤回排队的消息和改字后发送', {
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  const seed=scenario();seed.s.messages=[];
  R.apply(seed.s,'waiting',{enabled:true,idleSeconds:1,maxWaitSeconds:4,cancelOnNewMessage:false});
  const gate=Promise.withResolvers(),calls=[],errors=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(c,url,opts)=>{
    const n=calls.push(opts);
    if(n===1||n===3)await delay(20000,null,{signal:opts.signal});
    if(n===2)await gate.promise;
    return {choices:[{message:{content:n===2?'好呀，周四去书店。':'那我们周六再约。'}}]};
  });
  const f=await fixture(t,seed);
  const browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>{gate.resolve();return browser.close();});
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  await context.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const page=await context.newPage();page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  const shot=async name=>{
    if(process.env.PIPI_A45_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_A45_SHOTS,name+'.png'),animations:'disabled'});
  };
  const send=async text=>{
    await page.locator('#compose-text').fill(text);
    await page.locator('#compose-form button[type=submit]').click();
    await page.waitForFunction(text=>Pipi.getState().messages.some(m=>m.content===text),text);
  };
  const stop=page.locator('button[data-chat-cancel]'),badge=page.locator('.reply-stopped');
  try{
    await page.goto(f.base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    const typing=[];
    page.on('request',req=>{
      if(req.url()===f.base+'/api/engine/typing')typing.push(req.postDataJSON().active);
    });
    await send('周四有空吗');await send('想去书店');
    assert.deepEqual(typing,[true,true],'发送正文时不提前解除上一条的连发等待');
    await stop.waitFor();await shot('01-generating');await stop.click();
    await badge.waitFor();await stop.waitFor({state:'hidden'});await delay(1250);
    assert.equal(calls.length,1);assert.equal(calls[0].signal.aborted,true);
    assert.equal(await badge.count(),1);await shot('02-stopped');
    await page.reload();await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    await badge.click();await page.getByText('已停止回复，消息已保留',{exact:true}).waitFor();
    await shot('03-retry');await page.locator('[data-sheet="0"]').click();
    await stop.waitFor();await send('我还想看电影');
    const row=(await f.read()).messages.find(m=>m.content==='我还想看电影');
    await page.waitForFunction(m=>window.PipiEngine.isWaiting(m.roleId,m.id),row);
    await page.locator('[data-bubble="'+row.id+'"]').click({button:'right'});
    const recall=page.getByRole('menuitem',{name:'撤回'});await recall.waitFor();
    await shot('04-recall');await recall.click();await page.locator('#alert-confirm').click();
    // The saved notice also contains the re-edit button. A plain text
    // match can only see the short-lived preview before the sync finishes.
    const notice=page.locator('.system-message--recalled[data-message="'+row.id+'"]');
    await notice.locator('[data-reedit="'+row.id+'"]').waitFor();
    assert.match(await notice.innerText(),/^你撤回了一条消息/);
    assert.equal((await f.read()).messages.find(m=>m.id===row.id)?.meta?.kind,'recalled');
    assert.equal(calls[1].signal.aborted,false);gate.resolve();
    await page.getByText('好呀，周四去书店。',{exact:true}).waitFor();
    assert.equal(calls.length,2);assert.doesNotMatch(JSON.stringify(calls[1].body.messages),/看电影/);
    await send('改到周六巴');await stop.click();await badge.click();
    await page.locator('[data-sheet="1"]').click();
    const input=page.locator('.failed-send-editor textarea');
    assert.equal(await input.inputValue(),'改到周六巴');await input.fill('改到周六吧');
    await shot('05-edit');await page.locator('.modal-form button[type=submit]').last().click();
    await page.getByText('那我们周六再约。',{exact:true}).waitFor();
    assert.equal(calls.length,4);assert.equal(calls[2].signal.aborted,true);
    const prompt=JSON.stringify(calls[3].body.messages);
    assert.doesNotMatch(prompt,/改到周六巴|看电影/);assert.match(prompt,/改到周六吧/);
    const rows=(await f.read()).messages;
    assert.deepEqual(rows.filter(m=>m.sender==='user').map(m=>m.content),['周四有空吗','想去书店','改到周六吧']);
    assert.ok(!rows.some(m=>m.replyStopped||m.status!=='sent'));
    await shot('06-finished');
    await page.setViewportSize({width:1100,height:820});await shot('07-wide');
    assert.deepEqual(errors,[]);
  }finally{gate.resolve();}
});

test('1C old failed row is replaced atomically and replay uses the same receipt even after deletion and pruning',async t=>{
  const calls=provider(t),f=await fixture(t),{roleId,old}=f;
  const {epoch}=await f.api('/api/status'),headers={'X-Pipi-Chat-Epoch':epoch};
  const requestId='p2_'+epoch+'_'+randomUUID(),body={roleId,messageId:old.id,expectedFailureId:old.id,text:'最新的内容',keepMedia:false,keepQuote:false,requestId};
  const edit=(fields={})=>f.api('/api/chat/edit-retry',{...body,...fields},headers);
  assert.equal((await edit({expectedFailureId:'stale'})).status,409);
  assert.equal((await f.api('/api/action',{type:'message.delete',payload:{id:old.id,expectedFailureId:'stale'}},headers)).status,409);
  assert.equal((await edit({text:'   '})).status,400);
  assert.equal((await f.read()).messages[0].id,old.id);
  const before=await f.read(),first=await edit(),next=first.value.messageId;
  assert.equal(first.status,200,JSON.stringify(first.value.error));
  assert.equal((await edit()).value.messageId,next);
  assert.equal((await edit({text:'签名冲突'})).status,409);
  assert.equal((await edit({requestId:randomUUID()})).status,409);
  const state=await f.finish(next);
  assert.deepEqual(state.messages.slice(0,2).map(m=>m.id),before.messages.slice(1).map(m=>m.id));
  assert.equal(state.messages[2].id,next);assert.equal(calls.length,1);
  assert.ok(JSON.stringify(calls[0]).includes(changed));
  assert.ok(!JSON.stringify(calls[0]).includes(oldText));
  assert.equal((await f.api('/api/action',{type:'message.delete',payload:{id:next}})).status,200);
  const insert=f.app.db.prepare('INSERT INTO requests VALUES(?,?,?,?)');
  f.app.db.exec('BEGIN');
  for(let i=0;i<5002;i++)insert.run('other-'+i,roleId,'x','m'+i);
  f.app.db.exec('COMMIT');f.app.runHousekeeping();
  assert.equal(f.app.db.prepare('SELECT id FROM requests WHERE id=?').get(requestId),undefined);
  await f.restart();
  const check=()=>f.api('/api/chat/receipts',{roleId,requestIds:[requestId,'not-found-id']},headers);
  assert.deepEqual((await check()).value.receipts,[{requestId,accepted:true,messageId:next},{requestId:'not-found-id',accepted:false}]);
  assert.equal((await edit()).value.messageId,next);assert.equal(calls.length,1);
  await f.api('/api/action',{type:'conversation.clear',payload:require('./fixtures/action-drafts.cjs').conversation(f.raw(),roleId)});
  assert.equal((await check()).value.receipts[0].expired,true);
  assert.equal((await edit()).status,409);
});

test('1C retry failure changes version and editing never repeats a completed payment',async t=>{
  const calls=provider(t,n=>{
    if(n===1||n===4)return {role:'assistant',content:null,tool_calls:[{id:'pay-'+n,type:'function',
      function:{name:'send_transfer',arguments:JSON.stringify({amountYuan:5,note:'车费'})}}]};
    if(n===2||n===3)throw Object.assign(Error('交易后失败'),{status:400});
    return {content:'已核对'};
  });
  const f=await fixture(t),{roleId}=f,{epoch}=await f.api('/api/status'),headers={'X-Pipi-Chat-Epoch':epoch};
  const {messageId}= (await f.api('/api/chat/send',{roleId,text:'车费',requestId:randomUUID()},headers)).value;
  const failed=async()=> (await f.finish(messageId,'error')).messages.find(m=>m.id===messageId).failureId;
  const first=await failed();assert.ok(first);
  await f.api('/api/chat/retry',{messageId,expectedFailureId:first},headers);
  const second=await failed();assert.ok(second);assert.notEqual(first,second);
  const body={roleId,messageId,requestId:randomUUID(),text:'交通费用',keepMedia:false,keepQuote:false};
  assert.equal((await f.api('/api/chat/edit-retry',{...body,expectedFailureId:first},headers)).status,409);
  const result=await f.api('/api/chat/edit-retry',{...body,expectedFailureId:second},headers);
  assert.equal(result.status,200,result.value.error);await f.finish(result.value.messageId);
  assert.equal(f.raw().wallet.transactions.length,1);assert.equal(calls.length,5);
});

for(const model of [true,false])test('1C Chrome '+(model?'edits in place then automatically delivers a persisted offline send after checking its receipt':'can edit and delete errors without a primary model'),{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  const seed=scenario(),calls=provider(t);
  if(!model){seed.s.settings.ai.assign.chat='';seed.s.settings.ai.models=[];}
  const f=await fixture(t,seed);
  const browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  await context.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const posts=[],errors=[];
  context.on('request',req=>{if(req.url()===f.base+'/api/chat/send')posts.push(req.postDataJSON());});
  const open=async()=>{
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(8000);
    await page.goto(f.base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    return page;
  };
  const page=await open();
  const badge=page.locator('[data-retry="'+f.old.id+'"]');
  await badge.click();await page.locator('[data-sheet="1"]').click();
  const input=page.locator('.failed-send-editor textarea');
  assert.equal(await input.inputValue(),oldText);
  if(process.env.PIPI_D2_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_D2_SHOTS,'model-edit-'+model+'.png')});
  if(!model){
    await page.keyboard.press('Escape');await badge.click();await page.locator('[data-sheet="2"]').click();
    await page.locator('#alert-confirm').click();await badge.waitFor({state:'detached'});
    await page.waitForFunction(id=>!Pipi.getState().messages.some(m=>m.id===id),f.old.id);
    assert.equal((await f.read()).messages.some(m=>m.id===f.old.id),false);
    assert.equal(calls.length,0);assert.deepEqual(errors,[]);return;
  }
  await input.fill('现在改发的内容');
  await page.locator('.modal-form button[type=submit]').last().click();
  await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.content==='现在改发的内容'&&m.status==='sent'));
  assert.equal((await f.read()).messages.some(m=>m.id===f.old.id),false);
  await context.setOffline(true);await page.waitForFunction(()=>!navigator.onLine);
  const text='断网点击发送，重开先查收据';
  await page.locator('#compose-text').fill(text);await page.locator('#compose-form button[type=submit]').click();
  await page.getByText('发送中 · 等待联网',{exact:true}).waitFor();
  assert.equal(await page.locator('[data-failed-send]').count(),0);
  assert.equal(await page.locator('#compose-text').innerText(),'');assert.equal(posts.length,0);
  const id=await page.locator('[data-pending-id]').getAttribute('data-pending-id');assert.match(id,/^p2_i/);
  await page.close();await context.setOffline(false);
  const probe=context.waitForEvent('request',r=>r.url().endsWith('/api/chat/receipts'));
  const reopened=await open();assert.deepEqual((await probe).postDataJSON(),{roleId:f.roleId,requestIds:[id]});
  assert.equal(await reopened.locator('[data-failed-send]').count(),0);
  if(process.env.PIPI_D2_SHOTS)await reopened.screenshot({path:path.join(process.env.PIPI_D2_SHOTS,'offline-reopened.png')});
  await reopened.waitForFunction(text=>Pipi.getState().messages.some(m=>m.content===text&&m.status==='sent'),text);
  assert.equal(posts.length,1);assert.equal(posts[0].requestId,id);assert.equal(calls.length,2);
  assert.deepEqual(errors,[]);
});

test('1C Chrome offline multiple images persist bytes and partial uploads, two tabs never submit an ID twice',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async t=>{
  // Advance only the limiter clock between independent user sessions. This
  // keeps the real burst limits within a session and avoids wall-clock sleeps.
  const limits=require('../lib/request-limits.cjs'),createLimits=limits.create;
  let elapsed=0;
  t.mock.method(limits,'create',()=>createLimits({now:()=>Date.now()+elapsed}));
  provider(t);
  const f=await fixture(t);
  const browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
  await context.addCookies([{url:f.base,name:'pipi_session',value:f.cookie.split('=')[1]}]);
  await context.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const open=async()=>{
    const page=await context.newPage();page.setDefaultTimeout(9000);
    await page.goto(f.base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),f.roleId);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    return page;
  };
  const first=await open(),uploads=[],posts=[];
  const held=Promise.withResolvers(),started=Promise.withResolvers();
  await context.route('**/api/media/upload',async route=>{
    uploads.push(route.request().postDataBuffer().length);
    return route.continue();
  });
  await context.route('**/api/chat/send',async route=>{
    posts.push(route.request().postDataJSON());started.resolve();
    await held.promise;
    await route.fulfill({status:400,json:{error:'模拟需要手动修正的消息'}});
  });
  const draft=first.locator('#compose-text');await draft.fill('未发送的草稿');
  await context.setOffline(true);await first.waitForFunction(()=>!navigator.onLine);
  await first.evaluate(async()=>{
    const transfer=new DataTransfer();
    for(const color of ['red','green']){
      const canvas=document.createElement('canvas');canvas.width=400;canvas.height=360;
      const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,400,360);
      const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
      transfer.items.add(new File([blob],color+'.png',{type:'image/png'}));
    }
    document.querySelector('#compose-text').dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
  });
  await first.locator('#alert-confirm').click();
  await first.getByText('发送中 · 等待联网',{exact:true}).nth(1).waitFor();
  assert.equal(await draft.innerText(),'未发送的草稿');assert.deepEqual(uploads,[]);assert.deepEqual(posts,[]);
  const records=page=>page.evaluate(async()=>{
    const cache=PipiLocalCache,scope=cache.peekScope();
    const {namespace}=await cache.outbox(scope,{op:'identity'});
    const rows=await cache.outbox(scope,{op:'list',namespace});
    return rows.map(r=>({id:r.requestId,image:r.image.slice(0,16),thumb:r.imageMeta.thumb.slice(0,16),uploaded:r.uploadedImage,phase:r.phase,order:r.order})).sort((a,b)=>a.order-b.order);
  });
  const saved=await records(first);assert.equal(saved.length,2);
  assert.ok(saved.every(row=>row.image.startsWith('data:image/')&&row.thumb.startsWith('data:image/')));
  assert.ok(saved[0].order<saved[1].order);
  await first.close();await context.setOffline(false);
  const a=await open(),b=await open();
  const retry=async (page,id=saved[0].id)=>{
    await page.locator('[data-failed-send="'+id+'"]').click();
    await page.locator('[data-sheet="0"]').click();
  };
  try{
    await started.promise;
    assert.equal((await records(a))[0].phase,'sending');
    assert.match((await records(a))[0].uploaded,/^\/api\/media\//);
    const count=uploads.length;assert.ok(count>=2);
    await b.locator('[data-pending-id="'+saved[0].id+'"]').waitFor();
    assert.equal(await b.locator('[data-failed-send]').count(),0);
    assert.equal(posts.length,1);assert.equal(uploads.length,count);
  }finally{held.resolve();}
  await a.locator('[data-failed-send="'+saved[1].id+'"]').waitFor();
  assert.deepEqual(posts.map(p=>p.requestId),saved.map(r=>r.id));
  const count=uploads.length;
  const response=a.waitForResponse(res=>res.url()===f.base+'/api/chat/send');
  await retry(a);assert.equal((await response).status(),400);
  assert.equal(uploads.length,count);assert.deepEqual(posts.map(p=>p.requestId),[saved[0].id,saved[1].id,saved[0].id]);
  await a.locator('[data-failed-send="'+saved[0].id+'"]').waitFor();
  await context.unroute('**/api/chat/send');
  await context.route('**/api/chat/send',route=>{
    posts.push(route.request().postDataJSON());return route.fulfill({status:404,json:{error:'一般错误'}});
  });
  const notFound=a.waitForResponse(res=>res.url()===f.base+'/api/chat/send');
  await retry(a);assert.equal((await notFound).status(),404);
  await a.locator('[data-failed-send="'+saved[0].id+'"]').waitFor();
  assert.equal(posts.length,4);assert.equal(uploads.length,count);
  await context.unroute('**/api/chat/send');
  await a.close();await b.close();
  const retention=require('../lib/media-retention.cjs'),Media=require('../lib/media-store.cjs');
  const wav=fs.readFileSync(path.join(__dirname,'../lib/engine/assets/model-test.wav'));
  const audio=Media.saveAudio(f.dir,wav);
  // Keep a valid derivative to verify selective repair of just the original.
  const {image,thumb}=posts[0];assert.ok(thumb&&thumb!==image);
  retention.cleanOrphans(f.dir,retention.mediaReferences(f.raw(),{thumb,second:posts[1]}),Date.now()+2*retention.day);
  assert.ok(!Media.describeMediaFile(f.dir,path.basename(image)));
  assert.ok(Media.describeMediaFile(f.dir,path.basename(thumb)));
  assert.ok(!Media.describeMediaFile(f.dir,path.basename(audio)));
  const orphan=await f.api('/api/chat',{...posts[0],modelImage:image});
  assert.equal(orphan.status,404);assert.equal(orphan.value.code,'CHAT_MEDIA_MISSING');
  assert.deepEqual(orphan.value.missingFields.sort(),['image','modelImage']);
  const repair=await open(),other=await open(),events=[];
  let checkingMissing=false;
  await context.route('**/api/chat/send',route=>{checkingMissing=true;return route.continue();});
  await context.route('**/api/chat/receipts',route=>checkingMissing?
    route.fulfill({json:{receipts:[]}}):route.continue());
  const unknown=repair.waitForResponse(res=>checkingMissing&&res.url()===f.base+'/api/chat/receipts');
  await retry(repair);await unknown;
  await repair.locator('[data-failed-send="'+saved[0].id+'"]').waitFor();
  assert.equal(uploads.length,count);assert.equal((await records(repair))[0].uploaded,image);
  await context.unroute('**/api/chat/send');await context.unroute('**/api/chat/receipts');
  const release=Promise.withResolvers(),uploading=Promise.withResolvers();
  await context.route('**/api/media/upload',async route=>{
    events.push('upload');uploading.resolve();await release.promise;return route.fallback();
  });
  context.on('request',r=>{
    if(r.url()===f.base+'/api/chat/receipts')events.push('receipt');
    if([f.base+'/api/chat',f.base+'/api/chat/send'].includes(r.url()))events.push(r.postDataJSON().requestId);
  });
  const id=saved[0].id;
  try{
    await retry(repair);await uploading.promise;
    await other.locator('[data-pending-id="'+id+'"]').waitFor();
    assert.equal(await other.locator('[data-failed-send="'+id+'"]').count(),0);
    assert.deepEqual(events.slice(-3),[id,'receipt','upload']);
  }finally{release.resolve();}
  await repair.waitForFunction(id=>Pipi.getState().messages.some(m=>m.clientRequestId===id),id);
  assert.equal(uploads.length,count+1);assert.equal(events.filter(e=>e===id).length,2);
  assert.equal(f.raw().messages.filter(m=>m.clientRequestId===id).length,1);
  assert.equal((await records(repair)).length,1);
  // An accepted write whose HTTP response was replaced by a stale media
  // error must be settled from its receipt without uploading a second time.
  await other.close();
  const delivered=saved[1].id;
  await context.route('**/api/chat/send',async route=>{
    const accepted=await route.fetch();assert.equal(accepted.status(),202);
    await route.fulfill({status:404,json:{code:'CHAT_MEDIA_MISSING',missingFields:['image']}});
  },{times:1}); // The following voice recovery uses this same endpoint.
  const sent=repair.waitForResponse(res=>res.url()===f.base+'/api/chat/send');
  await retry(repair,delivered);
  assert.equal((await sent).status(),404);
  const emptyBox=()=>repair.waitForFunction(async()=>{
    const cache=PipiLocalCache,scope=cache.peekScope(),{namespace}=await cache.outbox(scope,{op:'identity'});
    return !(await cache.outbox(scope,{op:'list',namespace})).length;
  });
  await emptyBox();
  assert.equal(events.filter(e=>e===delivered).length,1);
  assert.equal(events.slice(events.indexOf(delivered)).includes('upload'),false);
  assert.equal(f.raw().messages.filter(m=>m.clientRequestId===delivered).length,1);
  const voiceId=await repair.evaluate(async({roleId,audio,uploadedAudio})=>{
    const cache=PipiLocalCache,scope=cache.peekScope(),{namespace,epoch}=await cache.outbox(scope,{op:'identity'});
    const id='p2_'+epoch+'_'+crypto.randomUUID();
    await cache.outbox(scope,{op:'put',namespace,roleId,id,row:{requestId:id,roleId,text:'',audio,uploadedAudio,
      durationMs:1200,order:Date.now(),stamp:crypto.randomUUID(),phase:'unknown'}});
    return id;
  },{roleId:f.roleId,audio:'data:audio/wav;base64,'+wav.toString('base64'),uploadedAudio:audio});
  await repair.close();
  elapsed+=61000;
  const voice=await open(),prior=uploads.length;
  t.mock.method(require('../lib/providers.cjs'),'understandVoice',async()=>({text:'隔日语音'}));
  await retry(voice,voiceId);
  await voice.waitForFunction(id=>Pipi.getState().messages.some(m=>m.clientRequestId===id),voiceId);
  assert.equal(uploads.length,prior+1);assert.equal(events.filter(e=>e===voiceId).length,2);
  assert.deepEqual(events.slice(events.indexOf(voiceId),events.indexOf(voiceId)+4),[voiceId,'receipt','upload',voiceId]);
  assert.equal(f.raw().messages.filter(m=>m.clientRequestId===voiceId).length,1);
  assert.deepEqual(Media.readAudioFile(f.dir,path.basename(audio)).buffer,wav);
});

for(const kind of ['image','expired','voice'])test('1C server controls attachment and quote on edit '+kind,async t=>{
  const seed=scenario(),{s,roleId}=seed,role=s.roles[0],quoted=s.messages.at(-1);
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const media=kind==='voice'?{expired:{kind:'voice',at:Date.now()},transcript:'旧转写',durationMs:1300}:
    kind==='expired'?{expired:{kind:'image',at:Date.now()}}:{image:png,thumb:png,modelImage:png,caption:'测试图片'};
  const meta={...media,quote:S.quote(s,roleId,quoted.id)};
  const failed=S.message(s,role,'user',kind==='voice'?'':'旧配文',kind==='voice'?'voice':'text',{status:'error',error:'问答中断',failureId:randomUUID(),meta});
  provider(t);const f=await fixture(t,seed);
  const {epoch}=await f.api('/api/status'),original=f.raw().messages.find(m=>m.id===failed.id);
  const edit=(keepMedia,text)=>f.api('/api/chat/edit-retry',{roleId,messageId:failed.id,requestId:'p2_'+epoch+'_'+randomUUID(),
    expectedFailureId:original.failureId||failed.id,keepMedia,keepQuote:true,text,image:'/api/media/'+'b'.repeat(64)+'.png',quoteId:randomUUID()},{'X-Pipi-Chat-Epoch':epoch});
  if(kind==='expired'){
    assert.equal((await edit(true,'新配文')).status,409);
    assert.ok(f.raw().messages.some(m=>m.id===failed.id));
  }
  assert.equal((await edit(false,' ')).status,400);
  const response=await edit(kind==='image','新文字');assert.equal(response.status,200,response.value.error);
  const accepted=f.raw().messages.find(m=>m.id===response.value.messageId);
  assert.equal(accepted.type,'text');assert.equal(accepted.content,'新文字');
  assert.equal(accepted.meta.quote.messageId,quoted.id);assert.equal(accepted.meta.audio,undefined);
  for(const key of ['image','modelImage','thumb'])assert.equal(accepted.meta[key],kind==='image'?original.meta[key]:undefined);
  if(kind==='image')assert.ok(require('../lib/media-store.cjs').resolveImageBytes(f.dir,accepted.meta.image)?.buffer.length);
});
