// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Opt-in real Chrome test. Uses a new loopback server and temporary data only.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const puppeteer=require(process.env.PIPI_BROWSER_DRIVER||'puppeteer-core'),sharp=require('sharp');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const turn=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function sourceHashes(){const result={};for(const name of ['app.js','android-page.js','engine-ui.js','skins.js','local-cache.js','state-sync.js','message-pages.js'])result[name]=require('node:crypto').createHash('sha256').update(await fs.readFile(path.join(__dirname,'../public',name))).digest('hex');return result;}
async function scenario(browser,out,skin,width){
  const loadedSourceHashes=await sourceHashes();
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-local-first-ui-')),initial=S.initial();
  for(const module of Registry.modules)if(module.settings.some(field=>field.key==='enabled'))initial.settings.modules[module.id]={...Registry.values(initial,module.id),enabled:false};
  const image='data:image/png;base64,'+(await sharp({create:{width:80,height:64,channels:3,background:'#849ac3'}}).png().toBuffer()).toString('base64');
  for(let n=0;n<4;n++){S.apply(initial,'role.save',{name:'本地联系人 '+n,avatar:image,outreachEnabled:false,momentsAutoEnabled:false});const role=initial.roles.at(-1);for(let i=0;i<360;i++)S.message(initial,role,i%2?'user':'assistant','本地消息 '+i+'：'+'最近聊天里的内容。'.repeat(i%3+1),'text',{status:'sent'});S.message(initial,role,'assistant',image,'image',{meta:{thumb:image}});}
  const roleId=initial.roles[0].id;activation.seedInstallation(directory);
  const app=createApp({host:'127.0.0.1',port:0,dataDir:directory,initialState:()=>initial,mediaTimers:false,waterdropPublicKey:activation.publicKey,providerUrlAllowlist:[]});
  const context=await browser.createBrowserContext(),page=await context.newPage(),errors=[],requests=[],tag=skin+'-'+width;
  page.setDefaultTimeout(12000);await page.setBypassServiceWorker(true);await page.setViewport({width,height:844,isMobile:width<650,hasTouch:width<650});page.on('pageerror',error=>errors.push(error.stack||error.message));
  await page.evaluateOnNewDocument(()=>{globalThis.cacheHistoryReads=[];const original=IDBIndex.prototype.getAll;IDBIndex.prototype.getAll=function(query,...args){if(this.objectStore.name==='messages')cacheHistoryReads.push({index:this.name,roleId:String(query)});return original.call(this,query,...args);};const all=IDBObjectStore.prototype.getAll;IDBObjectStore.prototype.getAll=function(...args){if(this.name==='messages')cacheHistoryReads.push({store:this.name,all:true});return all.apply(this,args);};});
  page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/'))requests.push({path:new URL(request.url()).pathname,query:new URL(request.url()).search,method:request.method()});});
  try{
    await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;await page.goto(origin,{waitUntil:'domcontentloaded'});
    await page.click('#dismiss-notice');await page.waitForSelector('#auth-form [name=displayName]');
    await page.evaluate(()=>{const form=document.querySelector('#auth-form');form.elements.displayName.value='本地优先验收';form.elements.password.value=form.elements.confirmPassword.value='Isolated-local-first-ui-2026!';form.requestSubmit();});
    await page.waitForSelector('#view[data-route=chats] [data-open-chat]');
    assert.equal(await page.evaluate(()=>Pipi.rolePanelAvailable()),true,'first setup receives the public server capabilities');
    await page.evaluate(id=>Pipi.showView('role-config',id),roleId);await page.waitForSelector('[data-life-action=saveAll]:enabled');await page.evaluate(()=>Pipi.showView('chats'));
    if(skin==='waterdrop')await page.evaluate(async code=>{const appearance=await Pipi.api('/api/appearance/waterdrop',{code});PipiSkins.configure(appearance);},activation.code);
    await page.evaluate(value=>PipiSkins.select(value),skin);await turn(page);
    async function openOlder(){
      await page.$eval('#chat-messages',list=>{list.scrollTop=0;});
      await page.locator('#view [data-chat-older]').click();
    }
    async function cacheRole(id){
      await page.evaluate(value=>Pipi.showView('chat',value),id);await page.waitForFunction(value=>PipiStateSync.client.paging.rows(value).length===80,{},id);
      for(let index=0;index<10&&await page.evaluate(value=>PipiStateSync.client.paging.rows(value).length<300,id);index++){
        const count=await page.evaluate(value=>PipiStateSync.client.paging.rows(value).length,id),first=await page.$eval('#chat-messages [data-message]',node=>node.dataset.message);
        await openOlder();await page.waitForFunction((value,before,messageId)=>PipiStateSync.client.paging.rows(value).length>before||document.querySelector('#chat-messages [data-message]')?.dataset.message!==messageId,{},id,count,first);await turn(page);
      }
      await page.evaluate(value=>{Pipi.scrollChatToBottom(value);Pipi.refresh();},id);await turn(page);await page.evaluate(()=>PipiStateSync.client.persist());
      assert.equal(await page.evaluate(value=>PipiStateSync.client.checkpoint().pages.find(row=>row.roleId===value).rows.length,id),300);
    }
    await cacheRole(initial.roles[1].id);await cacheRole(roleId);
    await page.focus('#compose-text');await page.type('#compose-text','断网也保留的草稿');
    await page.evaluate(()=>{const list=document.querySelector('#chat-messages');list.scrollTop=Math.max(0,list.scrollHeight-list.clientHeight-500);});await turn(page);
    await page.evaluate(async()=>{await PipiPageState.flush();await PipiStateSync.client.persist();});
    const before=await page.evaluate(async()=>({scope:PipiLocalCache.peekScope(),checkpoint:PipiStateSync.client.checkpoint(),ui:(await PipiLocalCache.load(PipiLocalCache.peekScope())).ui}));
    assert.ok(before.ui.drafts.some(draft=>draft.text==='断网也保留的草稿'));assert.ok(before.checkpoint.cursor);
    requests.length=0;let releaseStatus,heldStatus,statusMode='hold';
    await page.setRequestInterception(true);
    page.on('request',request=>{const status=new URL(request.url()).pathname==='/api/status';if(status&&statusMode==='hold'){statusMode='normal';heldStatus=request;releaseStatus=()=>request.continue();}else if(status&&statusMode==='fail')void request.abort('internetdisconnected');else void request.continue();});
    let transientFailure=null;
    if(skin==='classic'&&width===390){
      const fault=await page.evaluateOnNewDocument(()=>{const open=indexedDB.open.bind(indexedDB);let failures=2;indexedDB.open=(...args)=>{if(failures--<=0)return open(...args);const request={error:new DOMException('Synthetic temporary IDB failure','UnknownError')};queueMicrotask(()=>request.onerror?.());return request;};});
      statusMode='fail';await page.reload({waitUntil:'domcontentloaded'});await page.waitForSelector('#retry-boot');
      transientFailure=await page.evaluate(async scope=>{const saved=await PipiLocalCache.load(scope);return {scope:PipiLocalCache.peekScope(),draft:saved?.ui?.drafts.find(row=>row.text)?.text,checkpoint:!!saved?.checkpoint};},before.scope);
      assert.equal(transientFailure.scope,before.scope);assert.equal(transientFailure.draft,'断网也保留的草稿');assert.equal(transientFailure.checkpoint,true);
      await page.evaluate(()=>Pipi.reconnect());await page.waitForFunction(()=>Pipi.getState()&&Pipi.isReadOnly());assert.equal(await page.$eval('#compose-text',input=>input.innerText),'断网也保留的草稿');
      await page.removeScriptToEvaluateOnNewDocument(fault.identifier);statusMode='hold';requests.length=0;
    }
    await page.evaluate(()=>Pipi.showView('chats'));await page.evaluate(()=>PipiPageState.flush());
    await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>performance.getEntriesByName('pipi:cached-view-ready').length>0);
    const coldList=await page.evaluate(()=>({route:document.querySelector('#view').dataset.route,messages:Pipi.getState().messages.length,historyReads:cacheHistoryReads.slice(),loaded:PipiStateSync.client.checkpoint().pages.filter(page=>page.loaded).length}));
    assert.equal(coldList.route,'chats');assert.equal(coldList.messages,initial.roles.length);assert.equal(coldList.loaded,0);assert.deepEqual(coldList.historyReads,[]);await page.screenshot({path:path.join(out,tag+'-cold-list.png')});
    const linkedId=initial.messages.filter(message=>message.roleId===initial.roles[1].id).at(-250).id;
    await page.evaluate((id,messageId)=>Pipi.openChatMessage(id,messageId),initial.roles[1].id,linkedId);await page.waitForFunction(id=>document.querySelector('[data-message="'+CSS.escape(id)+'"]'),{},linkedId);
    assert.equal(await page.evaluate(id=>PipiStateSync.client.paging.rows(id).length,initial.roles[1].id),300);assert.equal(requests.some(request=>request.path==='/api/messages'||request.path==='/api/messages/by-id'),false,'offline deep link uses the indexed local window');
    await page.evaluate(id=>Pipi.showView('chat',id),roleId);await page.waitForFunction(id=>PipiStateSync.client.paging.rows(id).length===300,{},roleId);
    releaseStatus();await page.waitForFunction(()=>!Pipi.isReadOnly());await page.evaluate(()=>PipiPageState.flush());statusMode='hold';requests.length=0;
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>performance.getEntriesByName('pipi:cached-view-ready').length>0);
    const cached=await page.evaluate(()=>({role:document.querySelector('#view').dataset.chatRole,route:document.querySelector('#view').dataset.route,draft:document.querySelector('#compose-text')?.innerText,readOnly:Pipi.isReadOnly(),skin:document.documentElement.dataset.skin,count:document.querySelectorAll('#chat-messages [data-message]').length,image:document.querySelector('#chat-messages img.message-image')?.complete,start:performance.getEntriesByName('pipi:local-cache-start')[0].startTime,ready:performance.getEntriesByName('pipi:cached-view-ready')[0].startTime,statusStart:performance.getEntriesByType('resource').find(entry=>entry.name.endsWith('/api/status'))?.startTime}));
    console.log('CACHED',JSON.stringify(cached));assert.equal(cached.route,'chat');assert.equal(cached.role,roleId);assert.equal(cached.draft,'断网也保留的草稿');assert.equal(cached.readOnly,true);assert.equal(cached.skin,skin);assert.equal(cached.count,120);assert.equal(await page.evaluate(id=>PipiStateSync.client.paging.rows(id).length,roleId),300);assert.deepEqual(await page.evaluate(()=>cacheHistoryReads),[{index:'byRole',roleId}]);await page.waitForFunction(()=>document.querySelector('#chat-messages img.message-image')?.complete);assert.ok(heldStatus);
    const beforeWriteProbes=requests.filter(request=>request.path==='/api/status').length;
    await page.click('#compose-form [type=submit]');await turn(page);assert.equal(requests.some(request=>request.path==='/api/chat'),false);assert.equal(await page.$eval('#compose-text',input=>input.innerText),'断网也保留的草稿');
    await page.screenshot({path:path.join(out,tag+'-cached.png')});
    releaseStatus();await page.waitForFunction(()=>!Pipi.isReadOnly());await turn(page);
    const sync=requests.filter(request=>request.path==='/api/sync');assert.ok(sync.some(request=>new URLSearchParams(request.query).get('cursor')===before.checkpoint.cursor));assert.equal(sync.some(request=>!new URLSearchParams(request.query).get('cursor')),false,JSON.stringify(sync));assert.equal(requests.filter(request=>request.path==='/api/status').length,beforeWriteProbes+1,'one explicit write probe while startup confirmation is pending');
    assert.equal(await page.evaluate(()=>Pipi.rolePanelAvailable()),true,'logged-in reopen receives the same capabilities');
    await page.evaluate(id=>Pipi.showView('role-config',id),roleId);await page.waitForSelector('[data-life-action=saveAll]:enabled');await page.evaluate(id=>Pipi.showView('chat',id),roleId);await turn(page);
    await page.setOfflineMode(true);await page.waitForFunction(()=>Pipi.isReadOnly());await page.focus('#compose-text');await page.evaluate(()=>{const range=document.createRange();range.selectNodeContents(document.querySelector('#compose-text'));range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);});await page.type('#compose-text','，离线继续写');
    await page.type('#compose-text','!');await page.waitForSelector('.offline-banner');
    assert.match(await page.$eval('.offline-banner',node=>node.textContent),/已缓存的记录仍可查看/);
    await page.evaluate(()=>PipiPageState.flush());
    const offlineUi=await page.evaluate(async()=>({text:(await PipiLocalCache.load(PipiLocalCache.peekScope())).ui.drafts.find(draft=>draft.roleId===document.querySelector('#view').dataset.chatRole).text,note:document.querySelector('.offline-banner').textContent}));assert.equal(offlineUi.text,'断网也保留的草稿，离线继续写!');assert.match(offlineUi.note,/已缓存的记录仍可查看/);
    await page.screenshot({path:path.join(out,tag+'-offline.png')});
    await page.setOfflineMode(false);await page.waitForFunction(()=>!Pipi.isReadOnly());await turn(page);
    assert.equal(await page.$eval('#compose-text',input=>input.innerText),offlineUi.text);
    let deep;
    for(let step=0;step<6;step++){
      const first=await page.$eval('#chat-messages [data-message]',node=>node.dataset.message);await openOlder();await page.waitForFunction(id=>document.querySelector('#chat-messages [data-message]')?.dataset.message!==id,{},first);await page.waitForFunction(()=>document.querySelectorAll('#chat-messages [data-message]').length===120);await page.evaluate(()=>{document.querySelector('#chat-messages').scrollTop=330;});await turn(page);
      await page.evaluate(async()=>{await PipiPageState.flush();await PipiStateSync.client.persist();});
      deep=await page.evaluate(async()=>{const scope=PipiLocalCache.peekScope(),cached=await PipiLocalCache.load(scope),roleId=document.querySelector('#view').dataset.chatRole,reading=cached.ui.chats.find(chat=>chat.roleId===roleId),local=await PipiLocalCache.loadRole(scope,roleId);return {reading,inRecent:local.rows.some(message=>message.id===reading.anchor),localRows:local.rows.length};});if(!deep.inRecent)break;
    }
    assert.equal(deep.inRecent,false,JSON.stringify(deep));assert.equal(deep.localRows,300);assert.ok(deep.reading.anchor);
    statusMode='fail';await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>performance.getEntriesByName('pipi:cached-view-ready').length&&Pipi.isReadOnly());await turn(page);
    await page.setOfflineMode(true);
    await page.evaluate(()=>{document.querySelector('#chat-messages').scrollTop=80;});await turn(page);await page.evaluate(()=>PipiPageState.flush());
    const deferred=await page.evaluate(async roleId=>({count:document.querySelectorAll('#chat-messages [data-message]').length,reading:(await PipiLocalCache.load(PipiLocalCache.peekScope())).ui.chats.find(chat=>chat.roleId===roleId)}),roleId);assert.equal(deferred.count,120);assert.equal(deferred.reading.anchor,deep.reading.anchor);assert.equal(deferred.reading.offset,deep.reading.offset);
    await page.evaluate(()=>Pipi.showView('contacts'));await page.waitForSelector('.content.contacts');await page.evaluate(id=>Pipi.showView('chat',id),initial.roles[1].id);await page.waitForFunction(id=>PipiStateSync.client.paging.rows(id).length===300,{},initial.roles[1].id);await turn(page);assert.equal(await page.$$eval('#chat-messages [data-message]',rows=>rows.length),120);
    await page.evaluate(id=>Pipi.showView('chat',id),roleId);statusMode='normal';await page.setOfflineMode(false);await page.evaluate(()=>Pipi.reconnect());await page.waitForFunction(id=>document.querySelector('[data-message="'+CSS.escape(id)+'"]'),{},deep.reading.anchor);await turn(page);
    const restoredOffset=await page.evaluate(id=>{const list=document.querySelector('#chat-messages'),row=list.querySelector('[data-message="'+CSS.escape(id)+'"]');return row.getBoundingClientRect().top-list.getBoundingClientRect().top;},deep.reading.anchor);assert.ok(Math.abs(restoredOffset-deep.reading.offset)<=1,JSON.stringify({restoredOffset,original:deep.reading.offset}));
    await page.screenshot({path:path.join(out,tag+'-deep-restored.png')});
    await page.evaluate(()=>Pipi.showView('chats'));await page.evaluate(()=>PipiPageState.flush());await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly()&&document.querySelector('#view').dataset.route==='chats');
    const other=await context.newPage();other.on('pageerror',error=>errors.push(error.stack||error.message));await other.setBypassServiceWorker(true);await other.goto(origin,{waitUntil:'domcontentloaded'});await other.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());
    await page.bringToFront();
    await page.evaluate(()=>{const read=PipiLocalCache.loadRole.bind(PipiLocalCache);PipiLocalCache.loadRole=async(...args)=>{const value=await read(...args);await new Promise(resolve=>{globalThis.releaseLocalRole=resolve;globalThis.localRoleHeld=true;});return value;};});await page.evaluate(id=>Pipi.showView('chat',id),roleId);await page.waitForFunction(()=>globalThis.localRoleHeld===true);
    await other.evaluate(()=>PipiPageState.forgetDeviceCache());await page.waitForSelector('#auth-form [name=password]');await page.evaluate(()=>releaseLocalRole());await turn(page);assert.equal(await page.evaluate(()=>Pipi.getState()),null);assert.equal(await page.$('#chat-messages'),null);const combinedAck=await page.evaluate(()=>Pipi.whenLocalCleared()),idbCleared=await page.evaluate(()=>PipiLocalCache.whenCleared());assert.equal(await page.evaluate(()=>PipiLocalCache.peekScope()),'');
    const remaining=await page.evaluate(scope=>new Promise((resolve,reject)=>{const request=indexedDB.open('pipi-cache-'+scope);request.onerror=()=>reject(request.error);request.onupgradeneeded=()=>{request.transaction.abort();reject(Error('expected cache database is missing'));};request.onsuccess=()=>{const db=request.result;let tx;try{tx=db.transaction(['meta','messages','drafts']);}catch(error){db.close();reject(error);return;}let count=0;for(const name of ['meta','messages','drafts'])tx.objectStore(name).count().onsuccess=event=>count+=event.target.result;tx.oncomplete=()=>{db.close();resolve(count);};tx.onerror=()=>reject(tx.error);};}),before.scope);assert.equal(remaining,0);assert.equal(idbCleared,true);await other.close();
    for(const request of requests.filter(request=>request.path==='/api/messages'))assert.ok(Number(new URLSearchParams(request.query).get('limit'))<=100);
    assert.deepEqual(errors,[]);assert.deepEqual(await sourceHashes(),loadedSourceHashes,'each scenario must use the same frozen sources from startup through completion');return {tag,directory,sourceHashes:loadedSourceHashes,coldList,offlineDeepLink:{roleId:initial.roles[1].id,messageId:linkedId,localRows:300},cached,cachedReadyMs:cached.ready-cached.start,syncRequests:sync.length,statusRequests:requests.filter(request=>request.path==='/api/status').length,capabilities:{firstSetup:true,authenticatedReopen:true,rolePanel:true},transientFailure,offlineUi,deep:{...deep,deferred:deferred.reading,restoredOffset},crossTab:{stateCleared:true,domCleared:true,lateLocalReadSuppressed:true,idbClearCompleted:idbCleared,remainingRecords:remaining,combinedMediaAck:combinedAck},errors};
  }catch(error){await fs.writeFile(path.join(out,tag+'-failure.json'),JSON.stringify({error:error.stack,errors,requests,ui:await page.evaluate(async()=>({route:document.querySelector('#view')?.dataset.route,text:document.querySelector('#view')?.innerText,readOnly:window.Pipi?.isReadOnly(),checkpoint:window.PipiStateSync?.client?.checkpoint(),cache:await window.PipiLocalCache?.load(PipiLocalCache.peekScope())})).catch(cause=>({error:cause.message}))},null,2));await page.screenshot({path:path.join(out,tag+'-failure.png')});throw error;}
  finally{await context.close();await app.close();}
}
(async()=>{
 const out=process.env.PIPI_LOCAL_UI_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'pipi-local-first-evidence-'));await fs.mkdir(out,{recursive:true});
 const browser=await puppeteer.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});const results=[];
 try{for(const skin of (process.env.PIPI_LOCAL_UI_SKINS||'classic,waterdrop').split(','))for(const width of (process.env.PIPI_LOCAL_UI_WIDTHS||'390,1280').split(',').map(Number)){const result=await scenario(browser,out,skin,width);results.push(result);console.log('PASS',result.tag,JSON.stringify({cachedReadyMs:result.cachedReadyMs,offlineDraft:result.offlineUi.text}));await fs.writeFile(path.join(out,'results.json'),JSON.stringify({browser:await browser.version(),entry:process.env.PIPI_DEV_UNBUNDLED==='1'?'source':'bundle',serviceWorkerBypassedForControlledStatusDelay:true,sourceHashes:result.sourceHashes,results},null,2));}}
 finally{await browser.close();console.log('Evidence:',out);}
})().catch(error=>{console.error(error);process.exitCode=1;});
