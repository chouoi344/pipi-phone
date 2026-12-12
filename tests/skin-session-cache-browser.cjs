// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),{createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const out=process.env.PIPI_SKIN_CACHE_OUTPUT||path.resolve(__dirname,'../../codex-handoff-v2/verification/stage4/offline-settings/skin-session-browser'),results=[];
const skinSha=()=>createHash('sha256').update(fs.readFileSync(require.resolve('../public/skins.js'))).digest('hex'),appSha=()=>createHash('sha256').update(fs.readFileSync(require.resolve('../public/app.js'))).digest('hex');
async function scenario(browser,width,target){
 // Native recovery needs the App UA and a portrait viewport, including on a large tablet.
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-skin-session-')),apps=[],errors=[],checks=[],height=width===390?844:1600,sourceSha=skinSha(),appSourceSha=appSha();let context,page,proxy,releaseStatus;
 const control={backend:0,hold:false,gate:Promise.resolve(),emptyOfflineScope:false};
 try{
  for(const [index,name]of ['原会话','新会话'].entries()){
   const dataDir=path.join(dir,String(index));activation.seedInstallation(dataDir,index?activation.otherInstallationId:activation.installationId);
   const app=createApp({dataDir,host:'127.0.0.1',port:0,waterdropPublicKey:activation.publicKey,mediaTimers:false,initialState:()=>{const state=S.initial();S.apply(state,'role.save',{name:name+'好友',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});S.message(state,state.roles[0],'assistant',name+'的本机记录。');for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(state,module.id,{enabled:false});return state;}});
   await app.listen();apps.push(app);
  }
  proxy=http.createServer(async(req,res)=>{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   if(control.hold&&req.method==='GET'&&req.url==='/api/status')await control.gate;
   const injectScope=control.emptyOfflineScope&&req.method==='GET'&&req.url==='/',headers={...req.headers};if(injectScope){headers['accept-encoding']='identity';delete headers['if-none-match'];delete headers['if-modified-since'];}
   const next=http.request({hostname:'127.0.0.1',port:apps[control.backend].server.address().port,path:req.url,method:req.method,headers},response=>{if(injectScope){const chunks=[];response.on('data',value=>chunks.push(value));response.on('end',()=>{const html=Buffer.from(Buffer.concat(chunks).toString().replace('<head>','<head><meta name="pipi-offline-scope" content="">')),headers={...response.headers,'content-length':html.length};delete headers.etag;res.writeHead(response.statusCode,headers);res.end(html);});return;}res.writeHead(response.statusCode,response.headers);response.pipe(res);res.on('close',()=>response.destroy());});
   next.on('error',error=>{if(!res.headersSent){res.writeHead(502);res.end(error.message);}else res.destroy();});res.on('close',()=>next.destroy());next.end(Buffer.concat(chunks));
  });await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+proxy.address().port;
  context=await browser.newContext({viewport:{width,height},deviceScaleFactor:width===390?2:1,userAgent:'Mozilla/5.0 (Linux; Android 13; wv) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 PipiPhoneAndroid/1.0',...(process.env.PIPI_SKIN_ONLINE_FIRST==='1'?{serviceWorkers:'block'}:{})});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  const check=async(name,fn)=>{const detail=await fn();checks.push({name,passed:true,...detail});console.log('PASS',target,width,name);};
  const setup=async name=>{await page.locator('#auth-form [name=displayName]').fill(name);for(const field of ['password','confirmPassword'])await page.locator('#auth-form [name='+field+']').fill('IsolatedSkin_2026!');await page.locator('#auth-form [type=submit]').click();await page.waitForFunction(()=>window.Pipi?.getState()?.roles.length===1&&!Pipi.isReadOnly());};
  const savedSkin=()=>page.evaluate(async()=>{await PipiStateSync.client.persist();await PipiPageState.flush();return (await PipiLocalCache.load(PipiLocalCache.peekScope())).ui.skin;});
  await page.goto(origin);await page.locator('#dismiss-notice').click();await page.locator('.first-notice').waitFor({state:'detached'});await setup('会话甲');
  const oldScope=await page.evaluate(()=>PipiLocalCache.peekScope()),stale=target==='classic'?'waterdrop':'classic';
  await check('applying an unlocked skin updates the Android checkpoint while the warehouse remains open',async()=>{
   await page.evaluate(async({code,stale})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(stale);PipiSkins.selectGlass('lite');Pipi.showView('skins');},{code:activation.code,stale});
   await page.waitForFunction(()=>document.querySelector('#view .skin-warehouse')&&!PipiViewStack.active().isTransitioning());
   assert.equal((await savedSkin()).id,stale);
   // Neither force a flush nor leave the route after preview/apply. Both can hide a missed save.
   await page.locator('[data-action=skin-preview][data-skin-id='+target+']').click();
   const read=()=>page.evaluate(async()=>({visible:document.documentElement.dataset.skin,stored:localStorage.getItem('pipi.appearance.skin'),cached:(await PipiLocalCache.load(PipiLocalCache.peekScope())).ui.skin.id}));
   assert.deepEqual(await read(),{visible:stale,stored:stale,cached:stale});
   await page.locator('[data-action=skin-apply][data-skin-id='+target+']').click();
   await page.waitForFunction(async id=>(await PipiLocalCache.load(PipiLocalCache.peekScope())).ui.skin.id===id,target,{timeout:3500});
   const applied=await read();assert.deepEqual(applied,{visible:target,stored:target,cached:target});
   assert.ok(await page.locator('.skin-warehouse .skin-cta-btn.is-current').isVisible());
   return {previous:stale,...applied};
  });
  await check('the actual saved IDB skin wins over an opposite bootstrap value, before and after the held online status',async()=>{
   await page.evaluate(value=>localStorage.setItem('pipi.appearance.skin',value),stale);assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),target);assert.equal((await savedSkin()).id,target);
   let cachedSkin=null;
   if(process.env.PIPI_SKIN_ONLINE_FIRST==='1'){
    control.emptyOfflineScope=true;await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!Pipi.isReadOnly()&&PipiSkins.appearance?.waterdropActivated===true);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await page.evaluate(()=>performance.getEntriesByName('pipi:cached-view-ready').length),0,'the cached chat restore must really be refused');assert.equal(await page.evaluate(()=>document.querySelector('meta[name="pipi-offline-scope"]').content),'');assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),target,'online bind must restore the fresh same-scope skin even when cached chat rendering was refused');
   }else{
    control.hold=true;control.gate=new Promise(resolve=>releaseStatus=resolve);await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>performance.getEntriesByName('pipi:cached-view-ready').length>0);assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),target);cachedSkin=await page.evaluate(async()=>{const value=await PipiLocalCache.load(PipiLocalCache.peekScope());return value.ui.skin.id;});assert.equal(cachedSkin,target);control.hold=false;releaseStatus();await page.waitForFunction(()=>!Pipi.isReadOnly()&&PipiSkins.appearance?.waterdropActivated===true);await page.waitForFunction(value=>document.documentElement.dataset.skin===value,target);
   }
   assert.equal((await savedSkin()).id,target);await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.screenshot({path:path.join(out,target+'-'+width+'-restored.png'),scale:'css'});
   return {oldScope,staleBootstrap:stale,cachedReady:cachedSkin,onlineFirst:process.env.PIPI_SKIN_ONLINE_FIRST==='1',confirmedSkin:target,storedSkinAfterConfirm:target};
  });
  await check('actual online activation revocation returns to classic and refuses a waterdrop selection',async()=>{
   // Isolated synthetic installation only: remove the same stored proof that
   // the real /api/status and /api/appearance endpoints verify on every read.
   apps[0].db.prepare("DELETE FROM meta WHERE key='waterdropCode'").run();await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!Pipi.isReadOnly()&&PipiSkins.appearance?.waterdropActivated===false);await page.waitForFunction(()=>document.documentElement.dataset.skin==='classic');await page.evaluate(()=>PipiSkins.select('waterdrop'));assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),'classic');const saved=await savedSkin();assert.equal(saved.id,'classic');assert.equal(saved.waterdropActivated,false);return {actualServerActivation:false,rendered:'classic',cachedActivation:false};
  });
  await check('a different actual login scope clears the old records and never inherits the previous installation activation',async()=>{
   await page.evaluate(async code=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select('waterdrop');},activation.code);assert.equal((await savedSkin()).waterdropActivated,true);
   control.backend=1;await page.reload({waitUntil:'domcontentloaded'});await page.locator('#auth-form [name=displayName]').waitFor();await page.evaluate(()=>Pipi.whenLocalCleared());assert.equal(await page.evaluate(()=>PipiLocalCache.peekScope()),'');assert.equal(await page.evaluate(()=>Pipi.getState()),null);
   await setup('会话乙');const nextScope=await page.evaluate(()=>PipiLocalCache.peekScope());assert.notEqual(nextScope,oldScope);assert.equal(await page.evaluate(()=>PipiSkins.appearance.waterdropActivated),false);await page.evaluate(()=>PipiSkins.select('waterdrop'));await page.waitForFunction(()=>document.documentElement.dataset.skin==='classic');const saved=await savedSkin();assert.equal(saved.id,'classic');assert.equal(saved.waterdropActivated,false);assert.equal(await page.evaluate(scope=>PipiLocalCache.load(scope),oldScope),null);assert.deepEqual(await page.evaluate(()=>Pipi.getState().roles.map(role=>role.name)),['新会话好友']);return {oldScope,newScope:nextScope,oldStateVisible:false,actualServerActivation:false,cachedActivation:false};
  });
  assert.deepEqual(errors,[]);assert.equal(skinSha(),sourceSha);assert.equal(appSha(),appSourceSha);results.push({target,width,height,dpr:width===390?2:1,sourceSha,appSourceSha,checks,errors});
 }catch(error){console.error(error);if(page){await page.screenshot({path:path.join(out,target+'-'+width+'-failure.png'),scale:'css'});fs.writeFileSync(path.join(out,target+'-'+width+'-failure.json'),JSON.stringify({error:error.stack,checks,errors,body:await page.locator('body').innerText()},null,2));}throw error;}
 finally{control.hold=false;releaseStatus?.();await context?.close();if(proxy){proxy.closeAllConnections();await new Promise(resolve=>proxy.close(resolve));}for(const app of apps)await app.close();assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-skin-session-/);fs.rmSync(dir,{recursive:true,force:true});}
}
(async()=>{fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});try{for(const [width,target]of (process.env.PIPI_SKIN_SMOKE==='1'?[[390,'classic']]:[[390,'classic'],[390,'waterdrop'],[1280,'classic'],[1280,'waterdrop']]))await scenario(browser,width,target);}finally{await browser.close();fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({results},null,2));}})().catch(error=>{console.error(error);process.exitCode=1;});
