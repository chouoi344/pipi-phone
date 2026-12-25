'use strict';
// Seed A in the browser cache. B exists only on the server when the user taps the notification.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs'),Stored=require('./fixtures/stored-state.cjs');

async function test(){
  const root=await fs.realpath(os.tmpdir());
  const dataDir=await fs.mkdtemp(path.join(root,'pipi-notice-reopen-'));
  let app,browser;
  try {
    const initial=S.initial();
    for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(initial,mod.id,{enabled:false});
    const add=(s,name)=>S.apply(s,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
    add(initial,'缓存好友');
    app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[]});
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    browser=await chromium.launch({channel:'chrome',headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844},userAgent:'Mozilla/5.0 (iPhone) Mobile Safari/604.1',
      isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(12000);
    const auth=await(await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'测试',password:'Cold-Notice-Local-Only-2026'}})).json();
    const a=auth.state.roles[0].id;
    await page.goto(origin);
    if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();
    await page.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),a);
    await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    await page.evaluate(async()=>{await PipiPageState.flush()});
    await page.waitForFunction(async()=>Boolean((await PipiLocalCache.preload())?.checkpoint));
    await page.goto('about:blank');
    const s=Stored.readState(app.db);
    add(s,'新好友');
    const b=s.roles.find(r=>r.name==='新好友').id;
    for(const r of s.roles){S.message(s,r,'assistant','仅测试未读');r.unread=1}
    s.revision++;Stored.writeState(app.db,s);
    const reads=[];
    // The page may paint the read optimistically before the action is committed.
    const waitForRead=()=>page.waitForResponse(response=>{
      if(!response.url().endsWith('/api/action')||response.request().method()!=='POST')return false;
      if(response.request().postDataJSON()?.type!=='conversation.read')return false;
      console.log('Read receipt',response.status());
      return response.status()!==429;
    },{timeout:30000});
    const readResponse=waitForRead();
    readResponse.catch(()=>{});
    page.on('request',req=>{
      if(!req.url().endsWith('/api/action')||req.method()!=='POST')return;
      const body=req.postDataJSON();if(body.type==='conversation.read')reads.push(body.payload);
    });
    const gate=Promise.withResolvers();
    await page.route('**/api/status*',async route=>{await gate.promise;await route.continue()});
    await page.goto(origin+'/#pipiOpenChat='+b,{waitUntil:'domcontentloaded'});
    try{
      await page.waitForFunction(()=>window.Pipi?.getState()?.roles?.length===1&&Pipi.isReadOnly());
      assert.equal(await page.evaluate(()=>PipiPageState.hasPendingChat()),true);
      assert.deepEqual(reads,[]);
    }finally{gate.resolve()}
    await page.waitForFunction(id=>!Pipi.isReadOnly()&&document.getElementById('view').dataset.chatRole===id&&Pipi.getState().roles.find(r=>r.id===id)?.unread===0,b);
    const committed=await readResponse;
    assert.equal(committed.status(),200);
    await committed.finished();
    const end=Stored.readState(app.db);
    assert.equal(end.roles.find(r=>r.id===a).unread,1);
    assert.equal(end.roles.find(r=>r.id===b).unread,0);
    const firstId=s.messages.find(m=>m.roleId===b).id;
    const firstCount=reads.length;
    assert.ok(firstCount&&reads.every(r=>r.roleId===b&&r.throughMessageId===firstId));
    await page.setViewportSize({width:844,height:390});
    await page.locator('#portrait-notice[open]').waitFor();
    const friend=end.roles.find(r=>r.id===b);
    const incoming=S.message(end,friend,'assistant','横屏期间的消息');
    friend.unread=1;end.revision++;Stored.writeState(app.db,end);
    await page.evaluate(next=>Pipi.receiveState(next),S.publicState(end));
    await page.waitForFunction(id=>Pipi.getState().roles.find(r=>r.id===id)?.unread===1,b);
    assert.equal(reads.length,firstCount,'a covered chat must stay unread');
    const nextRead=waitForRead();
    await page.setViewportSize({width:390,height:844});
    assert.equal((await nextRead).status(),200);
    assert.ok(reads.length>firstCount&&reads.slice(firstCount).every(r=>r.roleId===b&&r.throughMessageId===incoming.id));
    assert.equal(Stored.readState(app.db).roles.find(r=>r.id===b).unread,0);
    assert.deepEqual(errors,[]);
    console.log('Cold notification opened B after cached A; A still unread.');
  }finally{
    await browser?.close();await app?.close();
    const target=await fs.realpath(dataDir);
    assert.equal(path.dirname(target),root);
    assert.equal(target,dataDir);
    assert.match(path.basename(target),/^pipi-notice-reopen-[a-zA-Z0-9]{6}$/);
    await fs.rm(target,{recursive:true,maxRetries:3});
  }
}
test().catch(e=>{console.error(e);process.exitCode=1});
