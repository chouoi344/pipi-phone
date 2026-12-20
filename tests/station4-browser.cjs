// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Usage=require('../lib/engine/usage.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const test=require('node:test');
test('C12 C13 C24 Chrome usage, logs, filters, compact deltas and reconnect',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'station4-web-')),s=S.initial(),now=Date.now();
  S.apply(s,'role.save',{name:'隔离好友',outreachEnabled:false,momentsAutoEnabled:false});
  const id=s.roles[0].id;
  const record=(i,st=s)=>Usage.record(st,{at:now-600000+i,eventId:'sample-'+i,modelId:'model',model:'演示模型'+i,purpose:'chat',inputTokens:11,outputTokens:5,estimated:false,success:true});
  for(let i=0;i<4;i++)record(i);
  s.engine.data.memory.forgetMarkers={[id]:{mock:{content:'隐私探针',term:'遗忘探针',version:1,active:true}}};
  const create=Runtime.create;let live,app,browser;
  t.mock.method(Runtime,'create',options=>{live=options;return create(options);});
  t.after(async()=>{await browser?.close();await app?.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:3});});
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,providerUrlAllowlist:[],initialState:()=>s});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  const setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password:require('node:crypto').randomUUID(),displayName:'隔离'})});
  assert.equal(setup.status,200);await setup.json();
  const cookie=setup.headers.get('set-cookie').split(';')[0].split('=');
  browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  for(const [width,height] of [[390,844],[1280,810]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:width<500,isMobile:width<500,serviceWorkers:'block',reducedMotion:'reduce'});
    const errors=[],requests=[],replies=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
    await page.context().addCookies([{name:cookie[0],value:cookie[1],url:origin}]);
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(url.pathname==='/api/engine/usage')requests.push(url.searchParams.get('limit'));
      return route.continue();
    });
    page.on('response',res=>{if(new URL(res.url()).pathname==='/api/sync')replies.push(res.text().catch(()=>''));});
    await page.goto(origin);await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(async()=>{await Pipi.ensureMetadata();PipiUsage.open();});
    const total=page.locator('#view .usage-total');await total.waitFor();
    assert.match(await total.innerText(),width===390?/64/:/80/);
    assert.equal(await page.locator('#view .usage-chart text').count(),7);
    assert.deepEqual(requests,['0']);
    await page.waitForFunction(()=>!PipiViewStack.active().isTransitioning());
    const shot=async name=>{if(process.env.PIPI_VALIDATION_DIR)await page.screenshot({path:path.join(process.env.PIPI_VALIDATION_DIR,'usage-'+width+'-'+name+'.png')});};
    await shot('summary');
    await page.locator('#view [data-usage-action=period]').click();
    await page.getByText('今天',{exact:true}).last().click();
    await page.waitForFunction(()=>document.querySelector('#view .usage-eyebrow')?.innerText.includes('今天'));
    await page.locator('#usage-log-tab').click();await page.locator('.usage-log-row').first().waitFor();
    assert.equal(requests.at(-1),'500');
    await page.locator('#usage-search').fill('演示模型2');
    assert.equal(await page.locator('.usage-log-row').count(),1);
    await page.locator('.usage-log-row').click();await page.locator('#overlay .usage-detail-row').first().waitFor();
    assert.match(await page.locator('#overlay').innerText(),/演示模型2/);
    await page.locator('#overlay .modal-close').click();
    await page.locator('#usage-search').fill('');await shot('logs');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await page.context().setOffline(true);
    live.mutate(st=>record(width,st),{messages:false});
    live.mutate(st=>{st.engine.data.memory.forgetRevisions={[id]:width};},{messages:false});
    await page.context().setOffline(false);
    const engine=await page.evaluate(async()=>{for(let i=0;i<3;i++){try{return JSON.stringify((await PipiStateSync.client.resume()).state.engine);}catch(e){if(e?.name!=='AbortError'||i===2)throw e;}}});
    const view=JSON.parse(engine);
    assert.equal(view.usageSummary.count,width===390?5:6);assert.equal(view.data.memory.forgetRevisions[id],width);
    assert.ok(replies.length);assert.doesNotMatch((await Promise.all(replies)).join(''),/隐私探针|遗忘探针|forgetMarkers|"usage":\[/);
    assert.deepEqual(errors,[]);await page.close();
    t.diagnostic(browser.version()+' '+width+'x'+height+' summary + logs + offline resume');
  }
});

test('R1 C10 Chrome interleaves A (lost 200), B and A retry from the friend Moments panel',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'station4-comments-')),s=S.initial();
  S.apply(s,'role.save',{name:'晴天',momentsAutoEnabled:false,outreachEnabled:false});
  const id=s.roles[0].id;
  for(const content of ['晴朗','有风']){
    S.apply(s,'moment.create',{content});s.moments.find(m=>m.content===content).authorId=id;
  }
  const [a,b]=s.moments.map(m=>m.id);
  const app=createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,providerUrlAllowlist:[],initialState:()=>s});
  let browser;
  t.after(async()=>{await browser?.close();await app.close();await fs.rm(dir,{recursive:true,force:true,maxRetries:3});});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  const setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},
    body:JSON.stringify({password:require('node:crypto').randomUUID(),displayName:'测试'})});
  assert.equal(setup.status,200);await setup.json();
  const [name,value]=setup.headers.get('set-cookie').split(';')[0].split('=');
  browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:320,height:720},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  await page.context().addCookies([{name,value,url:origin}]);
  const attempts=[],errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname!=='/api/action'||req.postDataJSON()?.type!=='moment.comment')return route.continue();
    const response=await route.fetch();
    attempts.push({...req.postDataJSON().payload,status:response.status()});
    if(attempts.length===1)return route.fulfill({status:502,json:{error:'模拟回执丢失'}});
    return route.fulfill({response});
  });
  await page.goto(origin);await page.locator('#view[data-route=chats]').waitFor();
  await page.evaluate(async roleId=>{await Pipi.ensureMetadata();Pipi.showView('role-config',roleId);},id);
  await page.locator('#view [data-life-action=saveAll]:enabled').waitFor();
  await page.locator('#view [data-life-category=moments]').click();
  const send=async(post,text,status)=>{
    const input=page.locator('#view [data-comment="'+post+'"]'),button=page.locator('#view [data-moment-id="'+post+'"][data-life-action=comment]');
    await input.waitFor({state:'attached'});
    if(!await input.isVisible())await page.locator('#view [data-life-detail="moment-comment-'+post+'"] summary').click();
    if(text)await input.fill(text);else assert.equal(await input.inputValue(),'评论A');
    const reply=page.waitForResponse(res=>res.url()===origin+'/api/action'&&res.request().postDataJSON()?.type==='moment.comment');
    await button.click();assert.equal((await reply).status(),status);
    await page.waitForFunction(post=>!document.querySelector('#view [data-moment-id="'+post+'"]')?.disabled,post);
  };
  await send(a,'评论A',502);await send(b,'评论B',200);await send(a,null,200);
  const saved=JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json);
  assert.deepEqual([a,b].map(id=>saved.moments.find(m=>m.id===id).comments.map(c=>c.content)),[['评论A'],['评论B']]);
  assert.deepEqual(attempts.map(x=>x.status),[200,200,200]);
  assert.equal(attempts[0].requestId,attempts[2].requestId);assert.notEqual(attempts[0].requestId,attempts[1].requestId);
  assert.deepEqual(errors,[]);
  t.diagnostic('Chrome '+browser.version()+' 320px, server 200/200/200, browser 502/200/200, SQLite A=1 B=1');
});
