// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {mock}=require('node:test'),Runtime=require('../lib/engine/runtime.cjs');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Stored=require('./fixtures/stored-state.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const output=path.resolve(process.env.PIPI_VALIDATION_DIR||path.join(__dirname,'../test-results/web-notifications'));
const turn=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function run(browser,width){
  const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=S.initial();activation.seedInstallation(dataDir);
  for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(initial,module.id,{enabled:false});
  for(const name of ['网页通知甲','网页通知乙'])S.apply(initial,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  initial.settings.modules.outreach={quietHoursEnabled:true,quietStart:'00:00',quietEnd:'23:59'};
  // A raw SQLite update bypasses the running server's message cache and
  // revision journal. Use the same write path as the app for these arrivals.
  const create=Runtime.create;
  let live,app;
  const capture=mock.method(Runtime,'create',options=>{live=options;return create(options);});
  try{app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});}
  finally{capture.mock.restore();}
  await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;
  const context=await browser.newContext({viewport:{width,height:844},reducedMotion:'reduce'}),page=await context.newPage(),errors=[],result={width,dataDir,realNotificationAPI:true,realServiceWorker:true,osToastAndTrayClick:false};
  page.on('pageerror',error=>errors.push(error.stack||error.message));
  page.setDefaultTimeout(8000);
  await(await context.newCDPSession(page)).send('Emulation.setFocusEmulationEnabled',{enabled:false});
  await context.addInitScript(()=>{
    // Exercise Chrome's real local desktop fallback without registering a remote Push endpoint.
    delete window.PushManager;
    window.__permissionRequests=[];window.__swNotifications=[];window.__fallbackNotifications=[];window.__fallbackObjects=[];
    const Native=window.Notification,request=Native.requestPermission.bind(Native),show=window.ServiceWorkerRegistration?.prototype.showNotification;
    Native.requestPermission=(...args)=>{__permissionRequests.push({active:navigator.userActivation.isActive,permission:Native.permission});return request(...args);};
    window.Notification=new Proxy(Native,{construct(Target,args){const notification=new Target(...args);__fallbackNotifications.push({title:args[0],options:args[1]});__fallbackObjects.push(notification);return notification;}});
    if(show)ServiceWorkerRegistration.prototype.showNotification=function(title,options){const card={title,options,delivered:false};__swNotifications.push(card);return show.call(this,title,options).then(value=>{card.delivered=true;return value;});};
  });
  const auth=await(await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'网页通知验收',password:'Web-notification-isolated-2026'}})).json(),ids=auth.state.roles.map(role=>role.id);
  let emitted=0;
  async function emit(roleId,pages=[page],copy='真实Chrome通知验收 '+ ++emitted){
    const {state,value:message}=live.mutate(draft=>{
      const role=draft.roles.find(r=>r.id===roleId),incoming=S.message(draft,role,'assistant',copy);
      require('../lib/state/messages.cjs').incrementUnread(role);
      return incoming;
    });
    await Promise.all(pages.map(tab=>tab.evaluate(next=>Pipi.receiveState(next),S.publicState(state))));return {id:message.id,roleId,content:copy};
  }
  async function closeNotifications(){await page.evaluate(async()=>{for(const notification of await (await navigator.serviceWorker.ready).getNotifications())notification.close();});}
  // Poll the resolved getNotifications() result. A pending Promise can be
  // treated as truthy by waitForFunction before Chrome commits the card.
  async function waitForNotification(message,tabs=[page]){
    const deadline=Date.now()+8000;
    do{
      // localStorage only marks the cross-tab claim. Querying the browser tray
      // before the winning tab finishes showNotification can race its delivery.
      const complete=await Promise.all(tabs.map(tab=>tab.evaluate(id=>__swNotifications.filter(n=>n.delivered&&n.options.data.messageId===id).length,message.id)));
      if(!complete.some(Boolean)){await new Promise(resolve=>setTimeout(resolve,40));continue;}
      const card=await page.evaluate(async({id,roleId})=>{
        const tag='pipi-role-'+roleId;
        const n=(await(await navigator.serviceWorker.ready).getNotifications({tag})).find(n=>n.tag===tag&&n.data?.messageId===id);
        return n&&{title:n.title,body:n.body,tag:n.tag,data:n.data};
      },message);
      if(card)return card;
      await new Promise(resolve=>setTimeout(resolve,50));
    }while(Date.now()<deadline);
    assert.fail('No delivered notification for '+message.id);
  }
  const readReceipt=id=>page.waitForResponse(response=>{
    if(!response.url().endsWith('/api/action')||response.request().method()!=='POST')return false;
    const body=response.request().postDataJSON();
    if(body.type!=='conversation.read'||body.payload.roleId!==id)return false;
    console.log('Read receipt',width,response.status());
    return response.status()!==429;
  },{timeout:30000}).then(response=>assert.equal(response.status(),200));
  // A read response can reach Playwright before its state reaches the app. Don't race the next direct database write against that render.
  async function waitForRead(id){
    const revision=Stored.readState(app.db).revision;
    await page.waitForFunction(({id,revision})=>{const s=Pipi.getState();return s.revision>=revision&&s.roles.find(r=>r.id===id)?.unread===0;},{id,revision});
  }
  const counts=async pages=>(await Promise.all(pages.map(tab=>tab.evaluate(()=>__swNotifications.length+__fallbackNotifications.length)))).reduce((a,b)=>a+b,0);
  try{
    await page.goto(origin);if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();await page.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());await page.waitForFunction(()=>navigator.serviceWorker.controller);await page.bringToFront();await page.waitForFunction(()=>document.hasFocus());
    result.initial=await page.evaluate(()=>({preferences:PipiChatNotice.webPreferences(),stored:localStorage.getItem('pipi.web-notify.v1'),last:localStorage.getItem('pipi.web-notify.last'),permissionRequests:__permissionRequests.length}));assert.equal(result.initial.stored,null);assert.equal(result.initial.last,null);assert.equal(result.initial.permissionRequests,0);
    await page.locator('.bottom-tabs [data-nav=me]').click();await page.locator('[data-action=settings]').click();await page.locator('[data-nav=web-notifications]').click();assert.equal(await page.locator('#view input[role=switch]').count(),2);
    assert.ok(await page.locator('[data-web-notify-preview]').isChecked());
    assert.equal(await page.locator('.keepalive-help').evaluate(el=>el.open),false);
    await page.locator('[data-web-notify-enabled]').check();await page.waitForFunction(()=>__permissionRequests.length===1);
    await context.grantPermissions(['notifications'],{origin});
    await page.evaluate(()=>Pipi.refresh());
    if(!await page.locator('[data-web-notify-enabled]').isChecked())await page.locator('[data-web-notify-enabled]').check();
    await page.waitForFunction(()=>PipiChatNotice.webPreferences().enabled&&Notification.permission==='granted');
    // Hide both fields before testing the private card. Re-enable them below.
    await page.locator('[data-web-notify-preview]').uncheck();
    await page.waitForFunction(()=>!PipiChatNotice.webPreferences().showName&&!PipiChatNotice.webPreferences().preview);
    await page.evaluate(()=>Pipi.refresh());await page.locator('[data-web-notify-preview]').waitFor({state:'visible'});assert.equal(await page.locator('[data-web-notify-preview]').isChecked(),false);result.permission=await page.evaluate(()=>({requests:__permissionRequests,preferences:PipiChatNotice.webPreferences()}));assert.equal(result.permission.requests[0].active,true);await page.screenshot({path:path.join(output,width+'-settings.png')});
    await page.evaluate(id=>Pipi.showView('chat',id),ids[0]);await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();const beforeCurrent=await counts([page]);await Promise.all([readReceipt(ids[0]),emit(ids[0])]);await waitForRead(ids[0]);await turn(page);assert.equal(await page.locator('.android-chat-notice').count(),0);assert.equal(await counts([page]),beforeCurrent);result.frontCurrentSuppressed=true;
    await emit(ids[1]);
    const banner=page.locator('.android-chat-notice[data-role-id="'+ids[1]+'"]');
    await banner.waitFor();await banner.click({trial:true});
    await Promise.all([readReceipt(ids[1]),banner.click({timeout:4000})]);
    await waitForRead(ids[1]);
    await page.locator('#view[data-chat-role="'+ids[1]+'"]').waitFor();result.frontOtherBannerAndClick=true;console.log('PASS web foreground',width);
    const cover=await context.newPage();await cover.goto('about:blank');await cover.bringToFront();await(await context.newCDPSession(page)).send('Emulation.setFocusEmulationEnabled',{enabled:false});await page.waitForFunction(()=>document.hidden||!document.hasFocus());
    const current=await emit(ids[1]);await page.waitForFunction(id=>__swNotifications.some(n=>n.delivered&&n.options.data?.messageId===id),current.id);result.backgroundCurrent=await waitForNotification(current);assert.ok(result.backgroundCurrent);assert.equal(result.backgroundCurrent.title,'屁屁机');assert.equal(result.backgroundCurrent.body,'你收到了一条新消息');assert.equal(result.backgroundCurrent.data.roleId,ids[1]);assert.match(await page.title(),/条新消息/);assert.equal(await page.locator('.android-chat-notice').count(),0);await closeNotifications();
    await Promise.all([readReceipt(ids[1]),page.bringToFront()]);await page.waitForFunction(()=>document.hasFocus()&&document.title==='屁屁机');await page.waitForFunction(id=>Pipi.getState().roles.find(role=>role.id===id).unread===0,ids[1]);result.focusRestoresTitleAndRead=true;console.log('PASS web background',width);
    await page.evaluate(()=>Pipi.showView('web-notifications'));await page.locator('[data-web-notify-preview]').check();assert.equal(await page.evaluate(()=>PipiChatNotice.webPreferences().preview),true);await page.reload();await page.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());await page.evaluate(()=>Pipi.showView('web-notifications'));assert.equal(await page.locator('[data-web-notify-preview]').isChecked(),true);result.previewSaved=true;
    const other=await context.newPage();other.on('pageerror',error=>errors.push(error.stack||error.message));await(await context.newCDPSession(other)).send('Emulation.setFocusEmulationEnabled',{enabled:false});await other.goto(origin);await other.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());await other.waitForFunction(()=>navigator.serviceWorker.controller);await cover.bringToFront();await(await context.newCDPSession(page)).send('Emulation.setFocusEmulationEnabled',{enabled:false});await page.waitForFunction(()=>document.hidden||!document.hasFocus());await(await context.newCDPSession(other)).send('Emulation.setFocusEmulationEnabled',{enabled:false});await other.waitForFunction(()=>document.hidden||!document.hasFocus());
    const before=await counts([page,other]),shared=await emit(ids[0],[page,other],'双标签同一条消息仅弹一次');await page.waitForFunction(id=>localStorage.getItem('pipi.web-notify.last')===id,shared.id);const notification=await waitForNotification(shared,[page,other]);await turn(cover);result.crossTab={attempts:await counts([page,other])-before,messageId:shared.id,records:await Promise.all([page,other].map(tab=>tab.evaluate(()=>__swNotifications))),notification};assert.equal(result.crossTab.attempts,1);assert.equal(result.crossTab.notification.body,shared.content);
    for(const tab of [page,other])await tab.evaluate(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));
    // Keep the first card and check that the next message replaces it in place.
    const beforeNoLocks=await counts([page,other]),withoutLocks=await emit(ids[0],[page,other],'无Web Locks也只弹一次');
    await page.waitForFunction(id=>localStorage.getItem('pipi.web-notify.last')===id,withoutLocks.id);assert.equal((await waitForNotification(withoutLocks,[page,other])).body,withoutLocks.content);await turn(cover);
    assert.deepEqual(await page.evaluate(async tag=>(await(await navigator.serviceWorker.ready).getNotifications({tag})).map(n=>n.data.messageId),notification.tag),[withoutLocks.id]);
    result.noWebLocks={attempts:await counts([page,other])-beforeNoLocks,messageId:withoutLocks.id,lockAvailable:await page.evaluate(()=>Boolean(navigator.locks))};
    assert.equal(result.noWebLocks.attempts,1);assert.equal(result.noWebLocks.lockAvailable,false);
    await page.bringToFront();await page.evaluate(()=>Pipi.showView('chats'));const worker=context.serviceWorkers()[0];
    result.click=await worker.evaluate(async tag=>{
      const notification=(await self.registration.getNotifications({tag}))[0];if(!notification)throw Error('Notification missing');
      const dispatch=()=>{const event=new Event('notificationclick');Object.defineProperty(event,'notification',{value:notification});let done;event.waitUntil=value=>done=value;self.dispatchEvent(event);return done;};
      try{await dispatch();return {syntheticEvent:true,focus:'real-window-client',realWorkerPostMessage:true};}
      catch(error){
        // Chrome grants window focus only to a trusted OS notification click.
        // Keep the shipped worker listener and real client.postMessage; stub only
        // that unavailable OS focus grant while the intended page is already active.
        const client=(await self.clients.matchAll({type:'window'}))[0],prototype=Object.getPrototypeOf(client),focus=prototype.focus;
        prototype.focus=function(){return Promise.resolve(this);};
        try{await dispatch();return {syntheticEvent:true,focusError:error.name+': '+error.message,focusGrantSimulated:true,realWorkerPostMessage:true};}
        finally{prototype.focus=focus;}
      }
    },'pipi-role-'+ids[0]);
    await page.locator('#view[data-chat-role="'+ids[0]+'"]').waitFor();result.click.chatOpened=true;await closeNotifications();await other.close();await cover.close();
    // A separate page with SW disabled exercises Chrome's actual Notification constructor.
    const fallbackContext=await browser.newContext({storageState:await context.storageState(),viewport:{width,height:844},serviceWorkers:'block'});
    await fallbackContext.grantPermissions(['notifications'],{origin});
    await fallbackContext.addInitScript(()=>{Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});const Native=window.Notification;window.__fallback=[];window.Notification=new Proxy(Native,{construct(Target,args){const value=new Target(...args);__fallback.push({title:args[0],options:args[1],value});return value;}});});
    const fallback=await fallbackContext.newPage(),fallbackOther=await fallbackContext.newPage();
    for(const tab of [fallback,fallbackOther]){await tab.goto(origin);await tab.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());await tab.evaluate(id=>Pipi.showView('chat',id),ids[1]);}
    const blank=await fallbackContext.newPage();await blank.goto('about:blank');await blank.bringToFront();
    for(const tab of [fallback,fallbackOther]){await(await fallbackContext.newCDPSession(tab)).send('Emulation.setFocusEmulationEnabled',{enabled:false});await tab.waitForFunction(()=>document.hidden||!document.hasFocus());}
    const fallbackMessage=await emit(ids[1],[fallback,fallbackOther],'无Service Worker的构造器通知');
    await fallback.waitForFunction(id=>localStorage.getItem('pipi.web-notify.last')===id,fallbackMessage.id);await turn(blank);
    const fallbackCounts=await Promise.all([fallback,fallbackOther].map(tab=>tab.evaluate(()=>__fallback.length)));
    result.fallback={attempts:fallbackCounts.reduce((a,b)=>a+b,0),withoutWebLocks:true};assert.equal(result.fallback.attempts,1);
    const winner=fallbackCounts[0]?fallback:fallbackOther;Object.assign(result.fallback,await winner.evaluate(()=>({title:__fallback[0].title,body:__fallback[0].options.body})));
    assert.equal(result.fallback.body,fallbackMessage.content);await winner.evaluate(()=>__fallback[0].value.onclick());await winner.locator('#view[data-chat-role="'+ids[1]+'"]').waitFor();result.fallback.clickOpened=true;
    await winner.evaluate(()=>__fallback[0].value.close());await fallbackContext.close();
    const nativeContext=await browser.newContext({storageState:await context.storageState(),viewport:{width,height:844},userAgent:'Mozilla/5.0 Chrome/143.0 PipiPhoneAndroid/1.0'}),native=await nativeContext.newPage();
    await native.goto(origin);await native.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());
    await native.evaluate(()=>{localStorage.removeItem('pipi.web-notify.v1');localStorage.removeItem('pipi.web-notify.last');window.__nativeNoticeCalls=0;const Native=Notification;window.Notification=new Proxy(Native,{construct(Target,args){__nativeNoticeCalls++;return new Target(...args);}});Pipi.showView('settings');});
    assert.equal(await native.locator('[data-nav=web-notifications]').count(),0);await native.evaluate(()=>Pipi.showView('web-notifications'));assert.equal(await native.locator('[data-web-notify-enabled]').count(),0);
    const nativeCover=await nativeContext.newPage();await nativeCover.bringToFront();await(await nativeContext.newCDPSession(native)).send('Emulation.setFocusEmulationEnabled',{enabled:false});await native.waitForFunction(()=>!document.hasFocus());
    await emit(ids[0],[native],'原生Android UA不触发网页通知');await turn(nativeCover);
    result.nativeIsolation=await native.evaluate(()=>({calls:__nativeNoticeCalls,title:document.title,preferences:localStorage.getItem('pipi.web-notify.v1'),last:localStorage.getItem('pipi.web-notify.last')}));
    assert.deepEqual(result.nativeIsolation,{calls:0,title:'屁屁机',preferences:null,last:null});result.nativeHidden=true;
    await nativeContext.close();assert.deepEqual(errors,[]);result.errors=errors;return result;
  }catch(error){await page.screenshot({path:path.join(output,width+'-failure.png')});await fs.writeFile(path.join(output,width+'-failure.json'),JSON.stringify({error:error.stack,result,errors,body:await page.locator('body').innerText()},null,2));throw error;}
  finally{
    await context.close();await app.close();
    assert.equal(path.dirname(dataDir),output);assert.match(path.basename(dataDir),/^data-[a-zA-Z0-9]{6}$/);
    await fs.rm(dataDir,{recursive:true,maxRetries:3});
  }
}
// Headless Windows has no OS notification tray. Use Chrome's own manager so getNotifications()
// can inspect delivered cards. Leave the system tray/lock screen for device testing.
(async()=>{await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,channel:'chrome',args:process.platform==='win32'?['--disable-features=NativeNotifications']:[]});try{const results=[];for(const width of [390,1280]){results.push(await run(browser,width));console.log('PASS web notifications',width);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));}}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
