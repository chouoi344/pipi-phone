// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Pipeline=require('../lib/engine/pipeline.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const output=path.resolve(process.env.PIPI_STEP3_CONNECTION_OUTPUT||path.join(__dirname,'../test-results/step3-connection'));
function silentFeed(){
  window.EventSource=class{
    constructor(){this.readyState=0;this.listeners=new Map();queueMicrotask(()=>{this.readyState=1;this.listeners.get('open')?.({});});}
    addEventListener(name,callback){this.listeners.set(name,callback);}
    close(){this.readyState=2;}
  };
}
async function run(browser,width,skin){
  const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=S.initial();activation.seedInstallation(dataDir);R.ensure(initial);
  for(const module of R.list())if(module.settings.some(field=>field.key==='enabled'))R.apply(initial,module.id,{enabled:false});
  S.apply(initial,'role.save',{name:'连接验收好友',voiceMode:'off'});S.message(initial,initial.roles[0],'assistant','服务器断开时仍然能看到的记录');
  initial.settings.timezone='Asia/Shanghai';
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port,context=await browser.newContext({viewport:{width,height:844},reducedMotion:'reduce'}),page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));await page.addInitScript(silentFeed);
  let syncs=0;page.on('request',request=>{if(new URL(request.url()).pathname==='/api/sync')syncs++;});
  let deliver;const prior=Pipeline.run;Pipeline.run=()=>new Promise(resolve=>{deliver=()=>resolve('SSE 静默时通过快查收到的回复');});
  try{
    await page.goto(origin);const notice=page.locator('#dismiss-notice');if(await notice.count()){await notice.click();await page.locator('.first-notice').waitFor({state:'detached'});}
    await page.locator('[name=displayName]').fill('连接隔离验收');await page.locator('[name=password]').fill('Step3-isolated-password');await page.locator('[name=confirmPassword]').fill('Step3-isolated-password');await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const status=await(await context.request.get(origin+'/api/status')).json();const activated=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});assert.equal(activated.status(),200);const appearance=await activated.json();await page.evaluate(async({skin,appearance})=>{PipiSkins.configure(appearance);await PipiSkins.select(skin);},{skin,appearance});
    await page.locator('[data-open-chat]').first().click();await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    await page.route('**/api/engine/models/test',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'隔离模拟的中转站繁忙',code:'PROVIDER_BUSY'})}));
    assert.equal(await page.evaluate(async()=>{try{await Pipi.api('/api/engine/models/test',{});}catch(error){return error.code;}}),'PROVIDER_BUSY');assert.equal(await page.locator('.offline-banner').count(),0);assert.equal(await page.evaluate(()=>Pipi.isReadOnly()),false);
    const beforeSend=syncs;await page.locator('#compose-text').fill('检查等待回复时的快查');await page.locator('#compose-form').evaluate(form=>form.requestSubmit());
    await page.waitForFunction(()=>Pipi.getState().messages.some(message=>message.sender==='user'&&message.status==='pending'));
    await page.waitForFunction(()=>PipiEngine.connectionHealthy());
    for(let attempt=0;attempt<100&&!deliver;attempt++)await page.waitForTimeout(20);assert.equal(typeof deliver,'function');
    const pendingAt=Date.now();while(syncs<=beforeSend+1&&Date.now()-pendingAt<4500)await page.waitForTimeout(30);assert.ok(syncs>beforeSend+1,'pending silence starts incremental sync within the 3-second watchdog');
    await page.evaluate(()=>{
      const view=document.querySelector('#view');
      const observer=new MutationObserver(()=>{
        if(!view.querySelector('#chat-messages')?.textContent.includes('SSE 静默时通过快查收到的回复'))return;
        window.quietReplyVisibleAt=Date.now();
        observer.disconnect();
      });
      observer.observe(view,{childList:true,characterData:true,subtree:true});
    });
    const deliveredAt=Date.now();deliver();
    await page.waitForFunction(()=>Number.isFinite(window.quietReplyVisibleAt),{},{timeout:4000});
    const replyDelay=await page.evaluate(()=>window.quietReplyVisibleAt)-deliveredAt;
    assert.ok(replyDelay<=3000,'The persisted reply appeared after '+replyDelay+'ms');
    // The reply can independently produce a read receipt and a follow-up sync.
    // Drain that work before counting this burst's explicit fresh sync entry.
    await page.waitForFunction(()=>Pipi.getState().roles.every(role=>!role.unread)&&Pipi.getState().messages.every(message=>message.status!=='pending'));
    await page.evaluate(()=>PipiEngine.syncState());
    await page.evaluate(()=>{
      window.wakeFreshCalls=0;window.wakeOriginalSync=PipiEngine.syncState;
      PipiEngine.syncState=function(options){const pending=window.wakeOriginalSync.call(this,options);if(options?.fresh){window.wakeFreshCalls++;window.wakeFreshSync=pending;}return pending;};
    });
    const beforeWake=syncs,actualWakeRequest=page.waitForRequest(request=>new URL(request.url()).pathname==='/api/sync');
    await page.evaluate(()=>{window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));window.dispatchEvent(new Event('pipi:native-resume'));window.dispatchEvent(new Event('online'));document.dispatchEvent(new Event('visibilitychange'));});
    await actualWakeRequest;await page.evaluate(()=>window.wakeFreshSync);await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>window.wakeFreshCalls),1,'simultaneous wake signals share one fresh incremental sync');
    assert.ok(syncs>=beforeWake+1,'the coalesced wake performs a real incremental state request');
    await page.evaluate(()=>{PipiEngine.syncState=window.wakeOriginalSync;});
    await context.setOffline(true);await page.locator('.offline-banner').waitFor();assert.match(await page.locator('.offline-banner').innerText(),/当前无网络连接，已缓存的记录仍可查看/);assert.equal(await page.locator('[data-outbox-role],.outbox-strip').count(),0);
    const geometry=await page.locator('.offline-banner').evaluate(banner=>{const header=banner.previousElementSibling.getBoundingClientRect(),box=banner.getBoundingClientRect(),list=banner.nextElementSibling.getBoundingClientRect(),style=getComputedStyle(banner),button=getComputedStyle(banner.querySelector('button'));return {headerBottom:header.bottom,top:box.top,bottom:box.bottom,listTop:list.top,marginTop:parseFloat(style.marginTop),marginBottom:parseFloat(style.marginBottom),minHeight:style.minHeight,background:style.backgroundColor,fontSize:style.fontSize,buttonHeight:button.height};});
    assert.ok(Math.abs(geometry.headerBottom+geometry.marginTop-geometry.top)<1);assert.ok(geometry.listTop>=geometry.bottom+geometry.marginBottom-1);assert.equal(geometry.minHeight,'38px');assert.equal(geometry.background,skin==='waterdrop'?'rgba(255, 250, 236, 0.9)':'rgb(255, 245, 245)');assert.equal(geometry.fontSize,'13px');assert.equal(geometry.buttonHeight,'26px');
    assert.equal(geometry.marginTop,skin==='waterdrop'?6:0);assert.equal(geometry.marginBottom,skin==='waterdrop'?4:0);
    await page.screenshot({path:path.join(output,`offline-${skin}-${width}.png`)});await context.setOffline(false);await page.waitForFunction(()=>!Pipi.isReadOnly());await page.locator('.offline-banner').waitFor({state:'detached'});
    // HTTP response errors stay local to their request after connectivity recovery too.
    await page.evaluate(()=>Pipi.api('/api/engine/models/test',{}).catch(()=>{}));assert.equal(await page.locator('.offline-banner').count(),0);assert.deepEqual(errors,[]);
    return {width,skin,silentFeedReplyDelayMs:replyDelay,pendingFastSync:true,wakeSyncCoalesced:true,offlineGeometry:geometry,upstreamFailureStaysOnline:true,errors};
  }finally{deliver?.();Pipeline.run=prior;await context.close();await app.close();}
}
async function main(){await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,channel:'chrome'});try{const results=[];for(const width of [390,1280])for(const skin of ['classic','waterdrop']){const result=await run(browser,width,skin);results.push(result);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log('PASS Step3 connection browser',JSON.stringify(result));}}finally{await browser.close();}}
main().catch(error=>{console.error(error);process.exitCode=1;});
