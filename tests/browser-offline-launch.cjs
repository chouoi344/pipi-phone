// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {chromium,request}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),State=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs');
const Registry=require('../lib/engine/registry.cjs'),activation=require('./fixtures/skin-activation.cjs');
const output=process.env.PIPI_SCREENSHOTS||path.join(os.tmpdir(),'pipi-offline-acceptance');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function savedData(scope){
  const name='pipi-cache-'+scope;
  if(!(await indexedDB.databases()).some(db=>db.name===name))return '';
  const db=await new Promise((resolve,reject)=>{const op=indexedDB.open(name);op.onsuccess=()=>resolve(op.result);op.onerror=()=>reject(op.error);});
  try{
    const result={};
    for(const store of db.objectStoreNames)result[store]=await new Promise((resolve,reject)=>{
      const op=db.transaction(store).objectStore(store).getAll();op.onsuccess=()=>resolve(op.result);op.onerror=()=>reject(op.error);
    });
    return JSON.stringify(result);
  }finally{db.close();}
}
async function waitForSaved(page,scope,text){
  const limit=Date.now()+10000;
  while(Date.now()<limit){if((await page.evaluate(savedData,scope)).includes(text))return;await pause(100);}
  throw Error('IndexedDB did not save the expected fixture text: '+text);
}
async function openChat(page,roleId){
  const view=page.locator('#view');
  if(await view.getAttribute('data-route')==='chats')await page.locator('[data-open-chat="'+roleId+'"]').click();
  await page.locator('#view[data-route=chat] #compose-text').waitFor();
}
async function startupTiming(page){
  return page.evaluate(()=>{
    const cache=window.PipiLocalCache;
    const reads=performance.getEntriesByType('resource').filter(entry=>new URL(entry.name).pathname==='/api/status');
    const view=performance.getEntriesByName('pipi:cached-view-ready')[0];
    return {localReadMs:cache.startedAt,statusIssuedMs:cache.statusStartedAt,statusRequestStartMs:reads[0]?.startTime??null,cachedViewMs:view?.startTime??null};
  });
}
async function scenario(browser,skin,width){
  const name=width+'-'+skin,dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-offline-fixture-'));
  const recent='上次阅读的本地消息',incoming='离线时收到的模拟回复',key='SYNTHETIC-ONLY-MUST-NEVER-ENTER-IDB';
  const image=Media.saveImage(dir,await fs.readFile(path.join(__dirname,'../scripts/demo-assets/receipt.png')));
  const model=http.createServer((req,res)=>{req.resume();res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:incoming},finish_reason:'stop'}]}));});
  await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));const provider='http://127.0.0.1:'+model.address().port+'/v1';
  const state=State.initial();
  for(const m of Registry.modules)if(m.settings.some(field=>field.key==='enabled'))state.settings.modules[m.id]={...Registry.values(state,m.id),enabled:false};
  state.settings.ai.sources=[{id:'local',name:'本机测试',baseUrl:provider,key,builtin:false}];
  state.settings.ai.models=[{id:'local',sourceId:'local',model:'local',kind:'chat',capabilities:['text'],maxContextTokens:128000}];state.settings.ai.assign.chat='local';
  State.apply(state,'role.save',{name:'离线验收好友',avatar:image,outreachEnabled:false});
  const role=state.roles[0];
  State.message(state,role,'assistant',image,'image',{meta:{thumb:image}});State.message(state,role,'assistant',recent);
  activation.seedInstallation(dir);
  const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:()=>state,waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey,providerUrlAllowlist:[provider],mediaTimers:false,androidUpdates:{fetchImpl:async()=>{throw Error('update disabled in sample');}}});
  let context,remote,page;
  try{
    await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;
    context=await browser.newContext({viewport:{width,height:width===390?844:900},deviceScaleFactor:2,isMobile:width===390,hasTouch:width===390});
    const auth=await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'本机验收',password:'Local-Offline-Fixture-2026'}});
    assert.equal(auth.status(),200);const {csrfToken,appSessionScope:scope}=await auth.json(),headers={Origin:origin,'X-CSRF-Token':csrfToken};
    assert.equal((await context.request.post(origin+'/api/appearance/waterdrop',{headers,data:{code:activation.code}})).status(),200);
    remote=await request.newContext({baseURL:origin,storageState:await context.storageState()});
    await context.addInitScript(value=>{if(!localStorage.getItem('pipi.appearance.skin'))localStorage.setItem('pipi.appearance.skin',value);},skin);
    const errors=[],writes=[],sync=[];let offline=false;
    function instrument(tab){
      tab.on('pageerror',e=>errors.push(e.message));
      tab.on('request',req=>{const url=new URL(req.url());if(offline&&req.method()==='POST'&&url.pathname.startsWith('/api/'))writes.push(url.pathname);});
    }
    app.server.on('request',req=>{if(req.url.startsWith('/api/sync')||req.url.startsWith('/api/state'))sync.push(req.url);});
    page=await context.newPage();instrument(page);await page.goto(origin);
    await page.locator('[data-open-chat]').first().waitFor();await openChat(page,role.id);
    await page.waitForFunction(url=>[...document.images].some(img=>img.getAttribute('src')===url&&img.naturalWidth>0),image);
    await page.waitForFunction(async()=>Boolean(await(await caches.open('pipi-public-shell-v1')).match(location.origin+'/')));
    await waitForSaved(page,scope,recent);
    const onlineTiming=await startupTiming(page);assert.ok(Number.isFinite(onlineTiming.statusRequestStartMs));
    const persisted=await page.evaluate(savedData,scope);assert.ok(!persisted.includes(key)&&!persisted.includes(csrfToken));
    await page.locator('#compose-text').fill('在线时保存的草稿');await waitForSaved(page,scope,'在线时保存的草稿');
    await context.setOffline(true);offline=true;await page.close();
    page=await context.newPage();instrument(page);await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.locator('.offline-banner').getByText('当前无网络连接，已缓存的记录仍可查看').waitFor();
    assert.equal(await page.evaluate(()=>Pipi.isReadOnly()),true);
    await openChat(page,role.id);
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    const offlineTiming=await startupTiming(page);assert.ok(Number.isFinite(offlineTiming.cachedViewMs));
    assert.ok((await page.locator('#chat-messages').innerText()).includes(recent));
    await page.waitForFunction(url=>[...document.images].some(img=>img.getAttribute('src')===url&&img.naturalWidth>0),image);
    assert.equal(await page.locator('#compose-text').innerText(),'在线时保存的草稿');
    await page.locator('#compose-text').fill('断网时保住的草稿');
    await page.locator('#compose-form').evaluate(form=>form.requestSubmit());
    await waitForSaved(page,scope,'断网时保住的草稿');assert.equal(await page.locator('#compose-text').innerText(),'断网时保住的草稿');
    await page.screenshot({path:path.join(output,name+'-offline.png')});
    assert.equal((await remote.post('/api/chat',{headers,data:{roleId:role.id,text:'另一台设备的消息',requestId:randomUUID()}})).status(),200);
    let delivered=false;for(let i=0;i<80&&!delivered;i++){const tail=await(await remote.get('/api/messages?roleId='+role.id+'&limit=4')).json();delivered=tail.messages.some(m=>m.content===incoming);if(!delivered)await pause(100);}
    assert.ok(delivered,'isolated server must finish its reply while the browser is offline');
    assert.deepEqual(writes,[]);const offset=sync.length;offline=false;await context.setOffline(false);
    await page.waitForFunction(text=>document.querySelector('#chat-messages')?.innerText.includes(text),incoming,{timeout:22000});
    assert.equal(await page.locator('#compose-text').innerText(),'断网时保住的草稿');
    const reads=sync.slice(offset);assert.ok(reads.some(url=>url.startsWith('/api/sync?cursor=')));assert.ok(!reads.some(url=>url.startsWith('/api/state')||url==='/api/sync'));
    assert.equal((await remote.post('/api/logout',{headers,data:{}})).status(),200);
    await page.reload();await page.locator('#auth-form [name=password]').waitFor();
    const authVisibleAt=Date.now();
    assert.ok(!(await page.locator('#view').innerText()).includes('离线验收好友'));
    assert.equal(await page.evaluate(()=>window.PipiLocalCache.peekScope()),'');
    while((await page.evaluate(savedData,scope)).includes(recent)){
      assert.ok(Date.now()-authVisibleAt<5000,'old private messages must be erased from disk after revocation');
      await pause(25);
    }
    const clearAcknowledged=await page.evaluate(()=>window.Pipi.whenLocalCleared());
    assert.equal(clearAcknowledged,true);
    assert.ok(!(await page.evaluate(()=>caches.keys())).includes('pipi-media-'+scope));
    const purgeObservedMs=Date.now()-authVisibleAt;
    await page.close();await context.setOffline(true);page=await context.newPage();instrument(page);await page.goto(origin);
    await page.locator('#view.auth-view, #retry-boot, #auth-form').first().waitFor();
    assert.equal(await page.evaluate(()=>window.PipiLocalCache.peekScope()),'');
    assert.ok(!(await page.locator('#view').innerText()).includes(recent));
    assert.deepEqual(errors,[]);
    return {width,skin,offlineMediaLoaded:true,offlineWrites:writes.length,draftRestored:true,serverReplyReceived:true,incrementalReads:reads.length,onlineTiming,offlineTiming,revokedCachePurged:true,clearAcknowledged,purgeObservedMs,pageErrors:errors};
  }catch(error){if(page)await page.screenshot({path:path.join(output,name+'-failure.png')}).catch(()=>{});throw error;}
  finally{await remote?.dispose();await context?.close();app.server.closeAllConnections();await app.close();await new Promise(resolve=>model.close(resolve));await fs.rm(dir,{recursive:true,force:true});}
}
async function main(){
  await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});const results=[];
  // The model fixture runs on a random loopback port, with the app restricted
  // to that provider above. Keep the opt-in local to this browser test.
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  try{for(const width of [390,1280])for(const skin of ['classic','waterdrop','moon']){const row=await scenario(browser,skin,width);results.push(row);console.log('PASS',JSON.stringify(row));}}
  finally{
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;
    await browser.close();
  }
  await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
