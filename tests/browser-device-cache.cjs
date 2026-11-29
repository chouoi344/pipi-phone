// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),Media=require('../lib/media-store.cjs');
async function main(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-device-cache-'));
  const app=createApp({dataDir:directory,host:'127.0.0.1',port:0,mediaTimers:false});
  const media=Media.saveImage(directory,fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png')));
  await app.listen();const base='http://127.0.0.1:'+app.server.address().port;
  const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  try{
    const ctx=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2});
    const page=await ctx.newPage(),errors=[];
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base);await page.waitForSelector('#auth-form');
    await page.locator('#dismiss-notice').click();
    await page.locator('dialog.first-notice').waitFor({state:'detached'});
    await page.locator('#auth-form [name=displayName]').fill('缓存测试');
    await page.locator('#auth-form [name=password]').fill('Device-cache-Local-Only');
    await page.locator('#auth-form [name=confirmPassword]').fill('Device-cache-Local-Only');
    assert.equal(await page.locator('#auth-form [name=password]').inputValue(),'Device-cache-Local-Only');
    await page.locator('#auth-form [type=submit]').click();
    await page.waitForFunction(()=>document.querySelector('#view').dataset.route==='chats',null,{timeout:10000}).catch(async error=>{
      throw Error(error.message+' / '+errors.join(', ')+' / '+await page.locator('#view').innerText());
    });
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
    console.log('已登录，Service Worker 已接管该页面');
    const login=await page.evaluate(async()=>{const v=await (await fetch('/api/status')).json();return {scope:v.appSessionScope,csrf:v.csrfToken};});
    // CacheStorage and the network are checked separately so a normal HTTP disk hit cannot pass this test.
    const download=async options=>page.evaluate(async({media,options})=>{const r=await fetch(media,{...options,signal:AbortSignal.timeout(10000)});return {status:r.status,size:(await r.arrayBuffer()).byteLength};},{media,options});
    const first=await download();assert.equal(first.status,200);assert.ok(first.size>10);
    const cache='pipi-media-'+login.scope;
    await page.waitForFunction(async({cache,media})=>!!await(await caches.open(cache)).match(media,{ignoreVary:true}),{cache,media});
    console.log('首次下载已写入本会话缓存');
    await page.waitForFunction(async()=>Boolean(await(await caches.open('pipi-public-shell-v1')).match(location.origin+'/')));
    assert.equal(await page.evaluate(scope=>PipiDeviceCache.bind(scope),login.scope),true);
    await ctx.setOffline(true);
    assert.deepEqual(await download(),first);
    const offlineTab=await ctx.newPage();
    const shell=await offlineTab.goto(base,{waitUntil:'domcontentloaded'});
    assert.equal(shell.status(),200);assert.match(shell.headers()['x-pipi-public-shell'],/^[a-f0-9]{16}$/);
    await offlineTab.waitForFunction(()=>Boolean(window.Pipi&&document.querySelector('script[src^="/dist/app.bundle.js"]')));
    assert.equal(await offlineTab.evaluate(scope=>PipiDeviceCache.bind(scope),login.scope),true);
    assert.equal(await offlineTab.evaluate(async url=>(await(await fetch(url)).arrayBuffer()).byteLength,media),first.size);
    await offlineTab.close();
    console.log('断网读取原图成功');
    await ctx.setOffline(false);
    assert.deepEqual(await download({headers:{Range:'bytes=0-3'}}),{status:206,size:4});
    console.log('四字节分段读取成功');
    // Simulate server retention on this test's own synthetic file.
    const file=Media.describeMediaFile(directory,media.split('/').pop());
    fs.renameSync(file.path,file.path+'.expired');
    assert.equal((await download({cache:'reload'})).status,404);
    await page.waitForFunction(async({cache,media})=>!await(await caches.open(cache)).match(media,{ignoreVary:true}),{cache,media});
    fs.renameSync(file.path+'.expired',file.path);
    await download({cache:'reload'});
    await page.waitForFunction(async({cache,media})=>!!await(await caches.open(cache)).match(media,{ignoreVary:true}),{cache,media});
    const second=await ctx.newPage();
    second.on('pageerror',error=>errors.push(error.message));
    await second.goto(base);
    await second.waitForFunction(()=>navigator.serviceWorker.controller&&document.querySelector('#view').dataset.route==='chats');
    assert.equal(await second.evaluate(async url=>(await fetch(url)).status,media),200);
    const logout=await page.evaluate(async csrf=>(await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:'{}',signal:AbortSignal.timeout(10000)})).status,login.csrf);
    assert.equal(logout,200);assert.equal(await page.evaluate(cache=>caches.has(cache),cache),false);
    assert.equal((await download()).status,401);
    assert.equal((await download({cache:'reload'})).status,401);
    assert.equal(await second.evaluate(async url=>(await fetch(url)).status,media),401);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({browser:browser.version(),viewport:'390x844@2',offlineMediaBytes:first.size,offlineFreshTabLoaded:true,workerConfirmedScope:true,rangeBytes:4,removedMediaStatus:404,loggedOutStatus:401,secondTabLoggedOutStatus:401,oldCacheGone:true}));
  }finally{await browser.close();app.server.closeAllConnections();await app.close();fs.rmSync(directory,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
