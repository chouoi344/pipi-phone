// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp,sampleState}=require('../scripts/sample-data.cjs');
async function run(){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-connect-web-'));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:sampleState,mediaTimers:false,providerUrlAllowlist:[]});
  let browser;
  try{
    await app.listen();const base='http://127.0.0.1:'+app.server.address().port;
    browser=await chromium.launch({executablePath:process.env.PIPI_CHROME||undefined,headless:true});
    const context=await browser.newContext({viewport:{width:390,height:844}});
    await context.grantPermissions(['clipboard-read','clipboard-write'],{origin:base});
    const setup=await context.request.post(base+'/api/setup',{headers:{Origin:base},data:{password:'Local-Recovery-Checks!',displayName:'连接验收'}});assert.equal(setup.status(),200);
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(()=>Pipi.showView('chat',Pipi.getState().roles[0].id));await page.waitForSelector('#compose-text');
    await page.evaluate(()=>{window.fullConnections=0;const original=PipiStateSync.configure;PipiStateSync.configure=function(...args){window.fullConnections++;return original.apply(this,args);};});
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('pipi.connection.diagnostics')||'[]').some(x=>x.type==='hint'&&x.reason==='offline'));
    assert.equal(await page.evaluate(()=>Pipi.isReadOnly()),false);
    await context.setOffline(true);
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await page.waitForFunction(()=>Pipi.isReadOnly()&&document.querySelector('.offline-banner')?.textContent.includes('当前无网络连接，已缓存的记录仍可查看'),{},{timeout:15000});
    const before=await page.evaluate(()=>Pipi.getState().messages.length);
    await page.locator('#compose-text').fill('离线手动发送验收');
    assert.equal(await page.locator('[data-outbox-send],[data-outbox-view]').count(),0);assert.equal(await page.locator('#compose-text').innerText(),'离线手动发送验收');
    await page.evaluate(()=>{window.testRole=Pipi.getState().roles[0].id;Pipi.showView('me');});
    await page.locator('[data-action=settings]').click();await page.locator('[data-action=about]').click();
    const openDiagnostics=async()=>{
      await page.locator('[data-action=connection-diagnostics]').click();
      await page.locator('#overlay [data-copy-checkup]').waitFor();
      assert.equal(await page.locator('#overlay pre').count(),0);
      assert.doesNotMatch(await page.locator('#overlay .modal-body').innerText(),/[{}]/);
      return page.evaluate(()=>JSON.parse(localStorage.getItem('pipi.connection.diagnostics')||'[]').map(row=>JSON.stringify(row)).join('\n'));
    };
    assert.match(await openDiagnostics(),/offline/);
    await page.locator('#overlay .modal-close').first().click();
    await page.evaluate(()=>Pipi.showView('chat',window.testRole));await page.locator('#compose-text').waitFor();assert.equal(await page.locator('#compose-text').innerText(),'离线手动发送验收');
    const recovered=Date.now();await context.setOffline(false);
    await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    await page.waitForFunction(()=>!Pipi.isReadOnly()&&!document.querySelector('.offline-banner'));
    const milliseconds=Date.now()-recovered;
    assert.equal(await page.evaluate(()=>Pipi.getState().messages.length),before);assert.equal(await page.locator('#compose-text').innerText(),'离线手动发送验收');
    assert.equal(await page.evaluate(()=>window.fullConnections),0);
    await page.evaluate(()=>Pipi.showView('about'));
    const output=await openDiagnostics();assert.match(output,/offline/);assert.doesNotMatch(output,/离线手动发送验收|Local-Recovery-Checks|pipi_session=/);
    await page.locator('#overlay button[type=submit]').click();assert.equal((await page.evaluate(()=>navigator.clipboard.readText())).replace(/\r\n/g,'\n'),output);await page.locator('#overlay .modal-close').first().click();
    await page.setViewportSize({width:1280,height:800});assert.match(await openDiagnostics(),/offline/);
    await page.locator('#overlay .modal-close').first().click();
    const blocked=await context.newPage();
    await blocked.addInitScript(()=>{Object.defineProperty(indexedDB,'open',{value:()=>{const req={};setTimeout(()=>req.onblocked?.(),10);return req;}});});
    await blocked.goto(base);await blocked.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly()&&window.PipiLocalCache.available===false);
    await blocked.close();
    // Start fresh at the normal entry point, with the first status reply supplied by a local proxy.
    let retryFeedbackMs;
    for(const status of [429,503]){
      const fresh=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),entry=await fresh.newPage();
      try{
        const calls=[];
        await entry.route('**/api/status',route=>calls.push(Date.now())===1
          ?route.fulfill({status,headers:{'Content-Type':'text/plain','Retry-After':'1'},body:'temporarily unavailable'})
          :route.continue());
        await entry.goto(base);
        const retry=entry.locator('#retry-boot');
        await retry.waitFor();
        const message=await entry.locator('.inline-note').innerText();
        assert.match(message,status===429?/请求过多，1 秒后自动重试/:/服务器异常/);
        if(status===503){
          await entry.evaluate(()=>{
            const timing=window.manualRetryTiming={};
            document.addEventListener('click',event=>{if(event.target.closest('#retry-boot'))timing.clickedAt=Date.now();},{capture:true,once:true});
            const observer=new MutationObserver(()=>{
              if(!timing.clickedAt)return;
              const pending=document.querySelector('#retry-boot')?.textContent.includes('正在重试');
              if(pending)timing.visible=true;
              else if(timing.visible){timing.elapsed=Date.now()-timing.clickedAt;observer.disconnect();}
            });
            observer.observe(document.body,{subtree:true,childList:true,characterData:true});
          });
          await retry.click();await entry.waitForFunction(()=>Number.isFinite(window.manualRetryTiming.elapsed));
          retryFeedbackMs=await entry.evaluate(()=>window.manualRetryTiming.elapsed);assert.ok(retryFeedbackMs>=400,'retry feedback ended after '+retryFeedbackMs+'ms');
        }
        await entry.locator('#auth-form').waitFor({timeout:10000});
        assert.ok(calls.length>=2,'HTTP '+status+' recovery made '+calls.length+' observed status requests');
        if(status===429)assert.ok(calls[1]-calls[0]>=990,'first pageshow bypassed Retry-After');
      }finally{await fresh.close();}
    }
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({passed:true,assertions:['spurious offline event does not disconnect a reachable server','actual network loss shows inline cached-read banner','ordinary draft retained without an outbox or automatic send','same-scope recovery without full boot','mobile/desktop diagnostic entry and copy','blocked IndexedDB online fallback','rate-limit with header only retries automatically','gateway failure and visible manual retry recover to login'],recoveryMs:milliseconds,retryFeedbackMs}));
  }finally{await browser?.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
