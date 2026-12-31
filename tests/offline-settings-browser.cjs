// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),{createApp}=require('../server.cjs'),activation=require('./fixtures/skin-activation.cjs');
const Pipeline=require('../lib/engine/pipeline.cjs');
const {Transform}=require('node:stream');
const out=process.env.PIPI_OFFLINE_OUTPUT||path.resolve(__dirname,'../test-results/offline-settings'),results=[];
const hash=()=>createHash('sha256').update(fs.readFileSync(require.resolve('../public/app.js'))).digest('hex');
async function scenario(browser,width,skin){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-offline-drafts-')),height=width===390?844:900,dpr=width===390?2:1;activation.seedInstallation(dir);let app,context,page,proxy,roleIds;const requests=[],errors=[],checks=[],control={mode:'normal'},sourceSha=hash();
 try{
  const fixtureUrl='http://127.0.0.1:1/v1';
  app=createApp({dataDir:dir,host:'127.0.0.1',port:0,waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey,mediaTimers:false,providerUrlAllowlist:[fixtureUrl],initialState:()=>{
    const state=S.initial();
    // A real send requires a selected model. No external service is used.
    state.settings.ai.sources=[{id:'fixture',name:'隔离测试',baseUrl:fixtureUrl,key:'synthetic',builtin:false}];
    state.settings.ai.models=[{id:'fixture',sourceId:'fixture',model:'fixture',kind:'chat',capabilities:['text'],maxContextTokens:128000}];
    state.settings.ai.assign.chat='fixture';
    for(const name of ['本机甲','本机乙']){S.apply(state,'role.save',{name,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});S.message(state,state.roles.at(-1),'assistant','本机离线验收。');}
    for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(state,module.id,{enabled:false});
    roleIds=state.roles.map(role=>role.id);return state;
  }});await app.listen();
  proxy=http.createServer(async(req,res)=>{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const bytes=Buffer.concat(chunks),chat=req.method==='POST'&&req.url==='/api/chat/send',mode=chat?control.mode:'normal';
   if(chat){
    requests.push(JSON.parse(bytes));
    if(mode==='normal'&&control.gate){control.release();control.gate=null;}
    if(mode==='reject'){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'未送达服务器'}));return;}
   }
   if(control.gate&&req.url==='/api/chat/receipts'){control.release();control.gate=null;}
   if(control.gate&&/^\/api\/(?:sync|state|messages)(?:\?|$)/.test(req.url))await control.gate;
   const next=http.request({hostname:'127.0.0.1',port:app.server.address().port,path:req.url,method:req.method,headers:req.headers},response=>{
    if(mode==='drop'||mode==='missing'){
     response.resume();response.on('end',()=>{
      control.droppedStatus=response.statusCode;
      if(mode==='drop')res.destroy();
      else{res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'回执未送达'}));}
     });return;
    }
    res.writeHead(response.statusCode,response.headers);
    // Both push and polling can confirm a send. Delay both in the lost
    // receipt case until the user clicks retry. Do not discard live events.
    const body=/^\/api\/(?:sse|events)(?:\?|$)/.test(req.url)
     ?response.pipe(new Transform({transform(chunk,_encoding,done){
       if(control.gate)control.gate.then(()=>done(null,chunk));
       else done(null,chunk);
      }})):response;
    body.pipe(res);res.on('close',()=>{body.destroy();response.destroy();});
   });next.on('error',error=>{if(!res.headersSent){res.writeHead(502,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message}));}else res.destroy();});res.on('close',()=>next.destroy());next.end(bytes);
  });await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+proxy.address().port;
  context=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
  const settle=async p=>{await p.waitForFunction(()=>!document.querySelector('.toast.visible,.navigation-snapshot,.ui-exit-stage'));await p.waitForFunction(()=>document.getAnimations().every(a=>a.effect.getComputedTiming().iterations===Infinity||a.playState!=='running'));await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));};
  const shot=async name=>{if(name==='keepalive-lite')await page.evaluate(()=>{for(let node=document.querySelector('#view .android-keepalive-card')?.parentElement;node&&node!==document.body;node=node.parentElement)node.scrollTop=0;});await settle(page);await page.screenshot({path:path.join(out,`${skin}-${width}-${name}.png`),scale:'css'});};
  const show=async(p,name,arg)=>{await p.evaluate(({name,arg})=>Pipi.showView(name,arg),{name,arg});await p.locator('#view[data-route="'+name+'"]').waitFor();if(name==='chat')await p.locator('#compose-text').waitFor();await settle(p);};
  const check=async(name,fn)=>{try{const detail=await fn();checks.push({name,passed:true,...detail});console.log('PASS',skin,width,name);}catch(error){console.error(error);fs.writeFileSync(path.join(out,`${skin}-${width}-check-failure.json`),JSON.stringify({name,error:error.stack,checks,requests,pages:await Promise.all(context.pages().map(async p=>({url:p.url(),body:await p.locator('body').innerText()})))},null,2));throw error;}};
  const physicalCounts=(p,scope)=>p.evaluate(scope=>new Promise((resolve,reject)=>{const request=indexedDB.open('pipi-cache-'+scope);request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction(['meta','messages','drafts'],'readonly'),counts={};for(const name of ['meta','messages','drafts']){const count=tx.objectStore(name).count();count.onsuccess=()=>counts[name]=count.result;}tx.oncomplete=()=>{db.close();resolve(counts);};tx.onabort=()=>{db.close();reject(tx.error);};};}),scope);
  await page.goto(origin);await page.locator('#dismiss-notice').click();await page.locator('.first-notice').waitFor({state:'detached'});await page.locator('[name=displayName]').fill('本机离线草稿');for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('OfflineOnly_2026!');await page.locator('#auth-form [type=submit]').click();await page.locator('[data-open-chat]').first().waitFor();
  await page.evaluate(async({code,skin})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);PipiSkins.selectGlass('lite');await PipiStateSync.client.persist();await PipiPageState.flush();},{code:activation.code,skin});await page.waitForFunction(()=>navigator.serviceWorker.controller);
  assert.equal(await page.locator('html').getAttribute('data-skin'),skin,'requested skin must actually be active');
  await check('web hides native-only settings; declared native bridge reads and writes the real preference shape',async()=>{
   await show(page,'settings');assert.equal(await page.locator('[data-action=android-keepalive]').count(),0);
   await page.evaluate(()=>{window.PipiAndroidPage=PipiPageState;window.__pipiKeepalive=true;const token=document.createElement('meta');token.name='pipi-recording';token.content='fixture-native-token';document.head.append(token);window.__nativeCalls=[];window.__nativePreview=false;window.__nativeChannelReady=false;window.__nativeChannelSupported=true;window.__nativeLegacyInfo=false;window.prompt=(message,raw)=>{if(!message.startsWith('pipi-keepalive:'))return '';const command=JSON.parse(raw);__nativeCalls.push(command);if(command.action==='preview')__nativePreview=command.enabled;if(command.action==='open')return JSON.stringify({ok:true,opened:true,route:command.step==='notification_channel'?(__nativeChannelSupported?'好友消息通知设置':'应用通知设置'):'系统设置'});return JSON.stringify({ok:true,...(!__nativeLegacyInfo?{channelReady:__nativeChannelReady,notificationChannelSupported:__nativeChannelSupported}:{}),brand:'小米 / HyperOS',manufacturer:'Xiaomi',batteryExempt:false,previewEnabled:__nativePreview,steps:['battery','autostart','background'].map((id,index)=>({id,title:(index+1)+'. '+['允许后台运行','允许自动启动','清理时保留屁屁机'][index],detail:['电池优化中允许屁屁机。','在手机管家中允许屁屁机自启动。','在最近任务中锁定屁屁机。'][index]}))});};Pipi.refresh();});
   await page.locator('[data-action=android-keepalive]').click();
   const help=page.locator('#view .keepalive-help');
   if(!await help.evaluate(d=>d.open))await help.locator('summary').click();
   await page.locator('.keepalive-step').first().waitFor();assert.equal(await page.locator('.keepalive-step').count(),3);const preview=page.locator('[data-keepalive-preview]');assert.equal(await preview.isChecked(),false);const switchRect=await preview.boundingBox();assert.ok(switchRect.width>=40&&switchRect.height>=24,'the existing switch keeps its actual control dimensions');await preview.check();assert.equal(await page.evaluate(()=>__nativePreview),true);await preview.uncheck();assert.equal(await page.evaluate(()=>__nativePreview),false);for(const step of ['battery','autostart','background'])await page.locator('[data-keepalive-step='+step+']').click();await shot('keepalive-lite');const calls=await page.evaluate(()=>__nativeCalls);assert.deepEqual(calls.filter(row=>row.action==='open').map(row=>row.step),['battery','autostart','background']);return {bridge:'simulated native, actual UI',steps:3,previewDefault:false,previewRoundtrip:true,switchSize:{width:switchRect.width,height:switchRect.height}};
  });
  await check('independent channel guide keeps the original three steps, opens channel settings and supports older native payloads',async()=>{
   const channel=page.locator('[data-keepalive-channel]'),button=page.locator('[data-keepalive-step=notification_channel]');
   assert.equal(await page.locator('.keepalive-step').count(),3);assert.equal(await channel.count(),1);assert.match(await channel.innerText(),/横幅与锁屏/);assert.match(await channel.innerText(),/请打开通知/);
   await button.click();assert.equal(await page.evaluate(()=>__nativeCalls.at(-1).step),'notification_channel');assert.match(await page.locator('#toast').innerText(),/好友消息通知设置/);
   await channel.scrollIntoViewIfNeeded();await shot('keepalive-channel');
   await page.evaluate(()=>{__nativeChannelReady=true;Pipi.refresh();});assert.equal(await button.innerText(),'横幅与锁屏');assert.match(await channel.innerText(),/已允许提醒/);
   await page.evaluate(()=>{__nativeLegacyInfo=true;Pipi.refresh();});assert.equal(await channel.count(),0);assert.equal(await page.locator('.keepalive-step').count(),3);
   await page.evaluate(()=>{__nativeLegacyInfo=false;__nativeChannelReady=false;__nativeChannelSupported=false;Pipi.refresh();});assert.match(await channel.innerText(),/当前系统使用应用通知设置/);await button.click();assert.match(await page.locator('#toast').innerText(),/应用通知设置/);
   await page.evaluate(()=>{delete window.PipiAndroidPage;delete window.__pipiKeepalive;});return {originalSteps:3,independentChannelCard:true,channelCommand:'notification_channel',olderPayloadHidesCard:true,olderAndroidFallsBack:true};
  });
  await check('direct reminders, permission state and inline background help',async()=>{
    await page.evaluate(()=>{
      window.PipiAndroidPage=PipiPageState;
      window.__pipiKeepalive=true;
      const legacyPrompt=window.prompt;
      window.__device={notificationsEnabled:false,permissionAllowed:false,channelReady:false,notificationChannelSupported:true,channelImportance:4,supportsNotificationTest:true,nameEnabled:false,lockscreenDetailEnabled:false,foregroundAlerts:true,foregroundSound:true,foregroundVibration:true,localMode:true,notificationsStatus:'已关闭'};
      window.prompt=(message,raw)=>{
        const res=JSON.parse(legacyPrompt(message,raw)),cmd=JSON.parse(raw);
        if(cmd.action==='open')return JSON.stringify(res);
        if(['foregroundSound','foregroundVibration'].includes(cmd.action))__device[cmd.action]=cmd.enabled;
        if(cmd.action==='toggle'){__device.notificationsEnabled=cmd.enabled&&__device.permissionAllowed;__device.notificationsStatus=__device.notificationsEnabled?'已开启':'已关闭';}
        return JSON.stringify({...res,...__device});
      };
    });
    await page.locator('#view [data-action=back]').click();
    await page.locator('#view[data-route=settings]').waitFor();
    await settle(page);
    await page.locator('#view [data-action=android-keepalive]').click();
    const toggle=page.locator('#view [data-keepalive-notifications]'),send=page.locator('#view [data-keepalive-test]'),guide=page.locator('#view .keepalive-help');
    await settle(page);
    await toggle.waitFor();
    const sound=page.locator('[data-foreground-alert="foregroundSound"]'),vibrate=page.locator('[data-foreground-alert="foregroundVibration"]');
    assert.ok(await sound.isChecked()&&await vibrate.isChecked());
    await sound.uncheck();assert.ok(await vibrate.isChecked());await vibrate.uncheck();
    assert.deepEqual(await page.evaluate(()=>[__device.foregroundSound,__device.foregroundVibration]),[false,false]);
    await sound.check();assert.equal(await vibrate.isChecked(),false);
    await vibrate.check();
    assert.ok(await send.isDisabled());
    assert.equal(await page.locator('#view [data-keepalive-step=notification_channel]').innerText(),'系统通知权限');
    assert.ok(await guide.evaluate(el=>el.open));assert.equal(await guide.locator('.keepalive-step').first().isVisible(),true);
    await shot('notice-permission');
    await page.evaluate(()=>{__device.permissionAllowed=true;window.dispatchEvent(new Event('pipi:notification-permission'));});
    const color=async()=>{await settle(page);return toggle.evaluate(el=>getComputedStyle(el).background);};
    const off=await color();await toggle.click();assert.ok(await toggle.isChecked());assert.ok(await send.isEnabled());
    const on=await color();assert.notEqual(off,on);
    assert.ok((await page.locator('#view [data-keepalive-preview]').boundingBox()).y<height);
    await send.click();assert.equal(await page.evaluate(()=>__nativeCalls.at(-1).action),'test');
    assert.match(await page.locator('#view [data-keepalive-test-result]').innerText(),/已提交给系统/);
    await shot('notice-ready');
    if(!await guide.evaluate(el=>el.open))await guide.locator('summary').click();
    await guide.locator('.keepalive-step').last().scrollIntoViewIfNeeded();
    assert.equal(await guide.locator('.keepalive-step').count(),3);await shot('notice-guide');
    const scroll=page.locator('#view .keepalive-content');
    for(const step of ['battery','autostart','background']){
      const action=guide.locator('[data-keepalive-step='+step+']');
      await action.scrollIntoViewIfNeeded();
      const before=await scroll.evaluate(el=>el.scrollTop);
      await action.click();
      assert.equal(await page.evaluate(()=>__nativeCalls.at(-1).step),step);
      await page.evaluate(()=>{
        __device.batteryExempt=true;
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('pipi:notification-permission'));
      });
      await settle(page);
      assert.ok(await guide.evaluate(el=>el.open),'help should stay open after '+step);
      assert.ok(Math.abs(await scroll.evaluate(el=>el.scrollTop)-before)<=1,'scroll should stay put after '+step);
      assert.equal(await guide.locator('[data-keepalive-step=battery]').innerText(),'查看设置');
    }
    await guide.locator('summary').click();
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await guide.evaluate(el=>el.open),false);
    await page.evaluate(()=>{delete window.PipiAndroidPage;delete window.__pipiKeepalive;});
    return {toggleChanged:true,inlineHelp:true,frontPageTest:true};
  });
  if(process.env.PIPI_OFFLINE_SETTINGS_SHOTS_ONLY==='1'){assert.deepEqual(errors,[]);assert.equal(hash(),sourceSha);results.push({skin,width,height,dpr,glass:'lite',sourceSha,shotsOnly:true,checks,requests,errors});return;}
  await show(page,'chat',roleIds[0]);await page.evaluate(async()=>{await PipiStateSync.client.persist();await PipiPageState.flush();});await context.setOffline(true);await page.locator('.offline-banner').waitFor();
  await check('after an offline reload only the submitted message resumes, the other chat keeps its draft',async()=>{
   const editor=page.locator('#view #compose-text');
   await editor.fill('甲离线保存');
   await page.locator('#view #compose-form [type=submit]').click();
   const queued=page.locator('#view [data-pending-id]').filter({hasText:'甲离线保存'});
   await queued.waitFor();
   const id=await queued.getAttribute('data-pending-id');
   assert.ok(id);
   assert.equal(await editor.innerText(),'');assert.equal(requests.length,0);
   await show(page,'chat',roleIds[1]);await editor.fill('乙离线保存');
   await page.evaluate(()=>PipiPageState.flush());
   await page.reload({waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.Pipi?.getState()?.roles.length===2&&Pipi.isReadOnly());
   await show(page,'chat',roleIds[0]);assert.equal(await editor.innerText(),'');
   await queued.waitFor();
   assert.equal(await queued.getAttribute('data-pending-id'),id);
   await show(page,'chat',roleIds[1]);assert.equal(await editor.innerText(),'乙离线保存');
   await shot('offline-reloaded');await context.setOffline(false);
   if(width===390)await page.evaluate(()=>Pipi.reconnect());
   await page.waitForFunction(()=>!Pipi.isReadOnly());
   await page.waitForFunction(id=>Pipi.getState().messages.some(m=>m.clientRequestId===id),id);
   assert.equal(await editor.innerText(),'乙离线保存');
   assert.equal(requests.length,1);assert.equal(requests[0].requestId,id);
   assert.equal(requests[0].roleId,roleIds[0]);assert.equal(requests[0].text,'甲离线保存');
   await page.locator('#view #compose-form [type=submit]').evaluate(button=>{button.click();button.click();});
   await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.sender==='user'&&m.content==='乙离线保存'));
   assert.equal(requests.length,2);assert.equal(requests[1].text,'乙离线保存');assert.equal(requests[1].roleId,roleIds[1]);
   return {retainedFriends:2,automaticPosts:1,manualPosts:1};
  });
  const countStored=text=>app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='user' AND json_extract(json,'$.content')=?").get(text).n;
  for(const mode of ['reject','missing'])await check(mode==='reject'?'unsent message remains editable alongside a new draft':'retry reconciles the original ID after server commit without another post',async()=>{
   const text='消息重试 '+mode,editor=page.locator('#view #compose-text'),next='下一条草稿 '+mode;
   control.mode=mode;
   // Delay read receipts until the user retries so that a fast sync cannot
   // acknowledge the original request and hide the independent retry row.
   if(mode==='missing')control.gate=new Promise(resolve=>{control.release=resolve;});
   const start=requests.length;
   await editor.fill(text);await page.locator('#view #compose-form [type=submit]').click();
   const failed=page.locator('#view [data-failed-send]');await failed.waitFor();
   assert.equal(requests.length,start+1);const original=requests.at(-1).requestId;
   assert.equal(await failed.getAttribute('data-failed-send'),original);
   assert.equal(countStored(text),mode==='missing'?1:0);
   if(mode==='missing')assert.equal(control.droppedStatus,202);
   control.mode='normal';await editor.fill(next);
   await failed.click();
   if(mode==='reject'){
    await page.getByRole('button',{name:'编辑',exact:true}).click();
    const message=page.locator('.failed-send-editor textarea');assert.equal(await message.inputValue(),text);
    await message.fill(text+'修改');await message.fill(text);
    await page.locator('#overlay .page-editor button[type=submit]').click();
   }else await page.getByRole('button',{name:'重试',exact:true}).click();
   await failed.waitFor({state:'detached'});
   await page.waitForFunction(()=>!document.querySelector('#view [data-pending-id]'));
   assert.equal(requests.length,start+(mode==='missing'?1:2));assert.equal(requests.at(-1).requestId,original);
   assert.equal(countStored(text),1);assert.equal(await editor.innerText(),next);
   return {stored:1,originalIdReused:true,nextDraftRetained:true};
  });
  await check('a dropped HTTP response is reconciled by sync without duplicating the server message',async()=>{
   const text='普通发送的响应已丢失',editor=page.locator('#view #compose-text'),next='不覆盖我正在写的内容';
   control.mode='drop';control.droppedStatus=null;
   await editor.fill(text);await page.locator('#view #compose-form [type=submit]').click();
   await editor.fill(next);
   await page.waitForFunction(()=>!document.querySelector('#view [data-pending-id]')&&!!document.querySelector('#view [data-failed-send],#view [data-message].mine'));
   await page.waitForFunction(text=>Pipi.getState().messages.some(m=>m.content===text)||!!document.querySelector('#view [data-failed-send]'),text);
   assert.equal(control.droppedStatus,202);control.mode='normal';
   await page.evaluate(()=>Pipi.reconnect());await page.waitForFunction(()=>!Pipi.isReadOnly());
   const ids=new Set(requests.filter(item=>item.text===text).map(item=>item.requestId));
   assert.equal(ids.size,1);
   await page.waitForFunction(id=>Pipi.getState().messages.filter(m=>m.clientRequestId===id).length===1,[...ids][0]);
   assert.equal(await page.locator('#view [data-failed-send]').count(),0);
   assert.equal(countStored(text),1);assert.equal(await editor.innerText(),next);
   return {stored:1,confirmed:true,nextDraftRetained:true};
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
(async()=>{
 fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
 const previous=Pipeline.run;
 Pipeline.run=async()=>'本机模拟回复';
 try{
  const quick=process.env.PIPI_OFFLINE_SMOKE==='1';
  const skins=quick&&process.env.PIPI_OFFLINE_SETTINGS_SHOTS_ONLY!=='1'?['classic']:require('./fixtures/ui-review-plan.json').skins;
  const cases=(quick?[390]:[390,1280]).flatMap(width=>skins.map(skin=>[width,skin]));
  for(const [width,skin]of cases)await scenario(browser,width,skin);
 }finally{Pipeline.run=previous;await browser.close();fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({results},null,2));}
})().catch(error=>{console.error(error);process.exitCode=1;});
