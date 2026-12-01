// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),{createApp}=require('../server.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const out=process.env.PIPI_OFFLINE_OUTPUT||path.resolve(__dirname,'../test-results/offline-settings'),results=[];
const hash=()=>createHash('sha256').update(fs.readFileSync(require.resolve('../public/app.js'))).digest('hex');
async function scenario(browser,width,skin){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-offline-drafts-')),height=width===390?844:900,dpr=width===390?2:1;activation.seedInstallation(dir);let app,context,page,proxy,roleIds;const requests=[],errors=[],checks=[],control={mode:'normal'},sourceSha=hash();
 try{
  app=createApp({dataDir:dir,host:'127.0.0.1',port:0,waterdropPublicKey:activation.publicKey,mediaTimers:false,initialState:()=>{const state=S.initial();for(const name of ['本机甲','本机乙']){S.apply(state,'role.save',{name,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});S.message(state,state.roles.at(-1),'assistant','本机离线验收。');}for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(state,module.id,{enabled:false});R.apply(state,'waiting',{mode:'timer'});roleIds=state.roles.map(role=>role.id);return state;}});await app.listen();
  proxy=http.createServer(async(req,res)=>{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const bytes=Buffer.concat(chunks),chat=req.method==='POST'&&req.url==='/api/chat',mode=chat?control.mode:'normal';
   if(chat){requests.push(JSON.parse(bytes));if(mode==='hold')await control.gate;}
   const next=http.request({hostname:'127.0.0.1',port:app.server.address().port,path:req.url,method:req.method,headers:req.headers},response=>{
    if(mode==='drop'){response.resume();response.on('end',()=>res.destroy());return;}
    res.writeHead(response.statusCode,response.headers);response.pipe(res);res.on('close',()=>response.destroy());
   });next.on('error',error=>{if(!res.headersSent){res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message}));}else res.destroy();});res.on('close',()=>next.destroy());next.end(bytes);
  });await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+proxy.address().port;
  context=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  const settle=async p=>{await p.waitForFunction(()=>!document.querySelector('.toast.visible,.navigation-snapshot,.ui-exit-stage'));await p.waitForFunction(()=>document.getAnimations().every(a=>a.effect.getComputedTiming().iterations===Infinity||a.playState!=='running'));await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));};
  const shot=async name=>{if(name==='keepalive-lite')await page.evaluate(()=>{for(let node=document.querySelector('#view .android-keepalive-card')?.parentElement;node&&node!==document.body;node=node.parentElement)node.scrollTop=0;});await settle(page);await page.screenshot({path:path.join(out,`${skin}-${width}-${name}.png`),scale:'css'});};
  const show=async(p,name,arg)=>{await p.evaluate(({name,arg})=>Pipi.showView(name,arg),{name,arg});await p.locator('#view[data-route="'+name+'"]').waitFor();if(name==='chat')await p.locator('#compose-text').waitFor();await settle(p);};
  const check=async(name,fn)=>{try{const detail=await fn();checks.push({name,passed:true,...detail});console.log('PASS',skin,width,name);}catch(error){console.error(error);fs.writeFileSync(path.join(out,`${skin}-${width}-check-failure.json`),JSON.stringify({name,error:error.stack,checks,requests,pages:await Promise.all(context.pages().map(async p=>({url:p.url(),body:await p.locator('body').innerText()})))},null,2));throw error;}};
  const physicalCounts=(p,scope)=>p.evaluate(scope=>new Promise((resolve,reject)=>{const request=indexedDB.open('pipi-cache-'+scope,2);request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction(['meta','messages','drafts'],'readonly'),counts={};for(const name of ['meta','messages','drafts']){const count=tx.objectStore(name).count();count.onsuccess=()=>counts[name]=count.result;}tx.oncomplete=()=>{db.close();resolve(counts);};tx.onabort=()=>{db.close();reject(tx.error);};};}),scope);
  await page.goto(origin);await page.locator('#dismiss-notice').click();await page.locator('.first-notice').waitFor({state:'detached'});await page.locator('[name=displayName]').fill('本机离线草稿');for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('OfflineOnly_2026!');await page.locator('#auth-form [type=submit]').click();await page.locator('[data-open-chat]').first().waitFor();
  await page.evaluate(async({code,skin})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);PipiSkins.selectGlass('lite');await PipiStateSync.client.persist();await PipiPageState.flush();},{code:activation.code,skin});await page.waitForFunction(()=>navigator.serviceWorker.controller);
  await check('web hides native-only settings; declared native bridge reads and writes the real preference shape',async()=>{
   await show(page,'settings');assert.equal(await page.locator('[data-action=android-keepalive]').count(),0);
   await page.evaluate(()=>{window.PipiAndroidPage=PipiPageState;window.__pipiKeepalive=true;const token=document.createElement('meta');token.name='pipi-recording';token.content='fixture-native-token';document.head.append(token);window.__nativeCalls=[];window.__nativePreview=false;window.__nativeChannelReady=false;window.__nativeChannelSupported=true;window.__nativeLegacyInfo=false;window.prompt=(message,raw)=>{if(!message.startsWith('pipi-keepalive:'))return '';const command=JSON.parse(raw);__nativeCalls.push(command);if(command.action==='preview')__nativePreview=command.enabled;if(command.action==='open')return JSON.stringify({ok:true,opened:true,route:command.step==='notification_channel'?(__nativeChannelSupported?'好友消息通知设置':'应用通知设置'):'系统设置'});return JSON.stringify({ok:true,...(!__nativeLegacyInfo?{channelReady:__nativeChannelReady,notificationChannelSupported:__nativeChannelSupported}:{}),brand:'小米 / HyperOS',manufacturer:'Xiaomi',batteryExempt:false,previewEnabled:__nativePreview,steps:['battery','autostart','background'].map((id,index)=>({id,title:(index+1)+'. '+['允许后台运行','允许自动启动','清理时保留屁屁机'][index],detail:['电池优化中允许屁屁机。','在手机管家中允许屁屁机自启动。','在最近任务中锁定屁屁机。'][index]}))});};Pipi.refresh();});
   await page.locator('[data-action=android-keepalive]').click();await page.locator('.keepalive-step').first().waitFor();assert.equal(await page.locator('.keepalive-step').count(),3);const preview=page.locator('[data-keepalive-preview]');assert.equal(await preview.isChecked(),false);const switchRect=await preview.boundingBox();assert.ok(switchRect.width>=40&&switchRect.height>=24,'the existing switch keeps its actual control dimensions');await preview.check();assert.equal(await page.evaluate(()=>__nativePreview),true);await preview.uncheck();assert.equal(await page.evaluate(()=>__nativePreview),false);for(const step of ['battery','autostart','background'])await page.locator('[data-keepalive-step='+step+']').click();await shot('keepalive-lite');const calls=await page.evaluate(()=>__nativeCalls);assert.deepEqual(calls.filter(row=>row.action==='open').map(row=>row.step),['battery','autostart','background']);return {bridge:'simulated native, actual UI',steps:3,previewDefault:false,previewRoundtrip:true,switchSize:{width:switchRect.width,height:switchRect.height}};
  });
  await check('independent channel guide keeps the original three steps, opens channel settings and supports older native payloads',async()=>{
   const channel=page.locator('[data-keepalive-channel]'),button=page.locator('[data-keepalive-step=notification_channel]');
   assert.equal(await page.locator('.keepalive-step').count(),3);assert.equal(await channel.count(),1);assert.match(await channel.innerText(),/4. 开启顶部横幅与锁屏弹窗/);assert.match(await channel.innerText(),/请打开通知/);
   await button.click();assert.equal(await page.evaluate(()=>__nativeCalls.at(-1).step),'notification_channel');assert.match(await page.locator('#toast').innerText(),/好友消息通知设置/);
   await channel.scrollIntoViewIfNeeded();await shot('keepalive-channel');
   await page.evaluate(()=>{__nativeChannelReady=true;Pipi.refresh();});assert.equal(await button.innerText(),'检查设置');assert.match(await channel.innerText(),/已允许提醒/);
   await page.evaluate(()=>{__nativeLegacyInfo=true;Pipi.refresh();});assert.equal(await channel.count(),0);assert.equal(await page.locator('.keepalive-step').count(),3);
   await page.evaluate(()=>{__nativeLegacyInfo=false;__nativeChannelReady=false;__nativeChannelSupported=false;Pipi.refresh();});assert.match(await channel.innerText(),/当前系统使用应用通知设置/);await button.click();assert.match(await page.locator('#toast').innerText(),/应用通知设置/);
   await page.evaluate(()=>{delete window.PipiAndroidPage;delete window.__pipiKeepalive;});return {originalSteps:3,independentChannelCard:true,channelCommand:'notification_channel',olderPayloadHidesCard:true,olderAndroidFallsBack:true};
  });
  if(process.env.PIPI_OFFLINE_SETTINGS_SHOTS_ONLY==='1'){assert.deepEqual(errors,[]);assert.equal(hash(),sourceSha);results.push({skin,width,height,dpr,glass:'lite',sourceSha,shotsOnly:true,checks,requests,errors});return;}
  await show(page,'chat',roleIds[0]);await page.evaluate(async()=>{await PipiStateSync.client.persist();await PipiPageState.flush();});await context.setOffline(true);await page.locator('.offline-banner').waitFor();
  await check('offline phone keeps each draft and sends only when the user clicks after reconnecting',async()=>{
   const editor=page.locator('#view #compose-text');
   await editor.fill('甲离线保存');
   await page.locator('#view #compose-form [type=submit]').evaluate(button=>button.click());
   assert.equal(await editor.innerText(),'甲离线保存');assert.equal(requests.length,0);
   await show(page,'chat',roleIds[1]);await editor.fill('乙离线保存');
   await page.evaluate(()=>PipiPageState.flush());
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.Pipi?.getState()?.roles.length===2&&Pipi.isReadOnly());
   await show(page,'chat',roleIds[0]);assert.equal(await editor.innerText(),'甲离线保存');
   await show(page,'chat',roleIds[1]);assert.equal(await editor.innerText(),'乙离线保存');
   await shot('offline-reloaded');await context.setOffline(false);
   await page.evaluate(()=>Pipi.reconnect());await page.waitForFunction(()=>!Pipi.isReadOnly());
   assert.equal(await editor.innerText(),'乙离线保存');assert.equal(requests.length,0);
   await page.locator('#view #compose-form [type=submit]').evaluate(button=>{button.click();button.click();});
   await page.waitForFunction(()=>!document.querySelector('#view [data-pending-id]'));
   assert.equal(requests.length,1);assert.equal(requests[0].text,'乙离线保存');
   return {retainedFriends:2,automaticPosts:0,manualPosts:1};
  });
  await check('lost response restores the editable draft and explicit retry does not create another message',async()=>{
   const text='普通发送的响应已丢失',editor=page.locator('#view #compose-text'),submit=page.locator('#view #compose-form [type=submit]');
   control.mode='drop';await editor.fill(text);await submit.click();
   await page.waitForFunction(value=>document.querySelector('#view #compose-text')?.textContent===value,text);
   const original=requests.at(-1).requestId;control.mode='normal';
   await page.evaluate(()=>Pipi.reconnect());await page.waitForFunction(()=>!Pipi.isReadOnly());
   const before=requests.length;await submit.click();
   await page.waitForFunction(()=>!document.querySelector('#view [data-pending-id]'));
   assert.equal(requests.length,before+1);assert.equal(requests.at(-1).requestId,original);
   const stored=app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='user' AND json_extract(json,'$.content')=?").get(text).n;
   assert.equal(stored,1);assert.equal(await editor.innerText(),'');return {stored};
  });
  await check('signing out physically clears draft and chat stores',async()=>{
   await page.locator('#view #compose-text').fill('退出前的个人草稿');await page.evaluate(()=>PipiPageState.flush());
   const scope=await page.evaluate(()=>PipiLocalCache.peekScope()),before=requests.length;
   await show(page,'settings');await page.locator('#view [data-action=logout]').click();
   await page.locator('#alert-confirm').click();await page.locator('#view #auth-form').waitFor();
   await page.evaluate(()=>Pipi.whenLocalCleared());assert.equal(await page.evaluate(()=>PipiLocalCache.peekScope()),'');
   const cleared=await physicalCounts(page,scope);assert.deepEqual(cleared,{meta:0,messages:0,drafts:0});
   assert.equal(requests.length,before);return {cleared};
  });
  assert.deepEqual(errors,[]);assert.equal(hash(),sourceSha);results.push({skin,width,height,dpr,glass:'lite',sourceSha,checks,requests,errors});
 }catch(error){if(page){await page.screenshot({path:path.join(out,`${skin}-${width}-failure.png`),scale:'css'});fs.writeFileSync(path.join(out,`${skin}-${width}-failure.json`),JSON.stringify({error:error.stack,checks,requests,errors,body:await page.locator('body').innerText()},null,2));}throw error;}
 finally{control.release?.();control.gate=null;await context?.close();if(proxy){proxy.closeAllConnections();await new Promise(resolve=>proxy.close(resolve));}await app?.close();assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-offline-drafts-/);fs.rmSync(dir,{recursive:true,force:true});}
}
(async()=>{fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});try{for(const [width,skin]of (process.env.PIPI_OFFLINE_SMOKE==='1'?[[390,'classic']]:[[390,'classic'],[390,'waterdrop'],[1280,'classic'],[1280,'waterdrop']]))await scenario(browser,width,skin);}finally{await browser.close();fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({results},null,2));}})().catch(error=>{console.error(error);process.exitCode=1;});
