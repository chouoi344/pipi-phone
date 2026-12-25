// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Exercise the same page message and recovery callbacks as a web notification
// click while the server is unavailable. No OS notification permission needed.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs'),Stored=require('./fixtures/stored-state.cjs');

async function exercise(browser,moveAway){
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-notice-reconnect-'));
  let context,app;
  try{
    const initial=S.initial();
    for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(initial,mod.id,{enabled:false});
    for(const name of ['列表好友','通知好友'])S.apply(initial,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
    app=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[]});
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;
    context=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
    const page=await context.newPage(),errors=[],reads=[];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(12000);
    const auth=await(await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'通知恢复验收',password:'Local-Notice-Reconnect-2026'}})).json();
    const [a,b]=auth.state.roles.map(r=>r.id);
    await page.goto(origin);
    if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();
    await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(()=>PipiPageState.flush());
    await page.waitForFunction(async()=>Boolean((await PipiLocalCache.preload())?.checkpoint));
    await page.goto('about:blank');
    const state=Stored.readState(app.db);
    for(const role of state.roles){S.message(state,role,'assistant','恢复后查看 '+role.name);role.unread=1;}
    state.revision++;Stored.writeState(app.db,state);
    const scope=(await(await context.request.get(origin+'/api/status')).json()).appSessionScope;
    assert.ok(scope);
    let offline=true;
    await page.route('**/api/status*',route=>offline?route.fulfill({status:503,json:{error:'模拟恢复连接'}}):route.continue());
    page.on('request',req=>{
      if(req.url()===origin+'/api/action'&&req.method()==='POST'&&req.postDataJSON().type==='conversation.read')reads.push(req.postDataJSON().payload);
    });
    await page.goto(origin);
    await page.locator('.offline-banner').waitFor();
    assert.equal(await page.evaluate(()=>Pipi.isReadOnly()),true);
    await page.evaluate(data=>{
      window.opened=[];
      window.addEventListener('pipi:route-change',e=>{if(e.detail.name==='chat')opened.push(e.detail.arg)});
      navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data}));
    },{type:'pipi-open-chat',scope,roleId:b});
    assert.equal(await page.evaluate(()=>PipiPageState.hasPendingChat()),true);
    if(moveAway)await page.locator('[data-nav="contacts"]').first().click();
    assert.deepEqual(reads,[]);
    offline=false;
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForFunction(rev=>!Pipi.isReadOnly()&&Pipi.getState().revision>=rev,state.revision);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const outcome=await page.evaluate(()=>({route:document.querySelector('#view').dataset.route,pending:PipiPageState.hasPendingChat(),visits:opened.length}));
    console.log(moveAway?'Changed page':'Stayed on list',outcome);
    assert.equal(outcome.pending,false);
    if(moveAway){
      assert.equal(outcome.route,'contacts');
      assert.deepEqual(await page.evaluate(()=>opened),[]);
      assert.deepEqual(reads,[]);
    }else{
      await page.locator('#view[data-chat-role="'+b+'"] #chat-messages').waitFor();
      await page.getByText('恢复后查看 '+state.roles[1].name,{exact:true}).first().waitFor();
      await page.waitForFunction(id=>Pipi.getState().roles.find(r=>r.id===id)?.unread===0,b);
      const until=Date.now()+15000;
      while(Stored.readState(app.db).roles.find(r=>r.id===b).unread&&Date.now()<until)await new Promise(resolve=>setTimeout(resolve,100));
      assert.deepEqual(await page.evaluate(()=>opened),[b]);
      assert.ok(reads.length>0&&reads.every(p=>p.roleId===b&&p.throughMessageId===state.messages.find(m=>m.roleId===b).id));
    }
    const end=Stored.readState(app.db);
    assert.equal(end.roles.find(r=>r.id===a).unread,1);
    assert.equal(end.roles.find(r=>r.id===b).unread,moveAway?1:0);
    assert.deepEqual(errors,[]);
    if(process.env.PIPI_VALIDATION_DIR)await page.screenshot({path:path.join(process.env.PIPI_VALIDATION_DIR,moveAway?'contacts.png':'reconnected.png')});
  }finally{
    await context?.close();await app?.close();
    assert.equal(path.dirname(await fs.realpath(dir)),root);
    assert.match(path.basename(dir),/^pipi-notice-reconnect-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{await exercise(browser,false);await exercise(browser,true);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
