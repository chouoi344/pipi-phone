// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),State=require('../lib/state.cjs');
const activationFixture=require('./fixtures/skin-activation.cjs');
const output=path.resolve(process.env.PIPI_ANDROID_PAGE_OUTPUT||path.join(__dirname,'../test-results/android-page')),password='Isolated-Android-Page-Only';
async function run(browser,width,deep,skin){
  const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=State.initial();
  activationFixture.seedInstallation(dataDir);
  for(let i=0;i<28;i++)State.apply(initial,'role.save',{name:'隔离好友'+String(i+1).padStart(2,'0')});
  for(const friend of initial.roles)for(let i=0;i<132;i++)State.message(initial,friend,'assistant',`隔离文字 ${i+1}，用于检查重启后的阅读位置。`,'text');
  initial.settings.modules.outreach={quietHoursEnabled:false};
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activationFixture.publicKey,moonPublicKey:activationFixture.moonPublicKey});await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port,errors=[];
  const options={viewport:{width,height:Math.max(844,width+80)},userAgent:'Mozilla/5.0 Chrome/140.0 PipiPhoneAndroid/1.0',reducedMotion:'reduce'};
  let context=await browser.newContext(options),page=await context.newPage();
  const watch=page=>page.on('pageerror',error=>errors.push(error.stack||error.message));watch(page);
  try{
    if(width>844)await page.setViewportSize({width,height:844});
    await page.goto(origin);
    if(width>844){
      await page.locator('#portrait-notice[open]').waitFor();
      await page.locator('.phone-shell').waitFor({state:'hidden',timeout:2000});
      assert.ok(await page.locator('.phone-shell').isHidden());
      await page.setViewportSize(options.viewport);
      await page.locator('#portrait-notice').waitFor({state:'hidden'});
    }
    await page.locator('#dismiss-notice').click();await page.locator('.first-notice').waitFor({state:'detached'});
    await page.locator('[name=displayName]').fill('Android隔离验收');await page.locator('[name=password]').fill(password);await page.locator('[name=confirmPassword]').fill(password);await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const status=await (await context.request.get(origin+'/api/status')).json();const activation=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activationFixture.code}});assert.equal(activation.status(),200);const appearance=await activation.json();assert.equal(appearance.waterdropActivated,true);await page.evaluate(async({appearance,skin})=>{PipiSkins.configure(appearance);await PipiSkins.select(skin);},{appearance,skin});assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    await page.evaluate(()=>{document.documentElement.style.setProperty('--pipi-system-top','24px');document.documentElement.style.setProperty('--pipi-system-bottom','18px');PipiPhoneFrame.refresh();});
    assert.equal(await page.locator('.phone-shell').evaluate(node=>getComputedStyle(node).getPropertyValue('--safe-top').trim()),'24px');
    const content=page.locator('#view>.content');await content.evaluate(node=>node.scrollTop=610);
    const target=await page.locator('[data-open-chat]').evaluateAll(nodes=>{const node=nodes.find(node=>{const box=node.getBoundingClientRect();return box.top>160&&box.bottom<700;});return node.dataset.openChat;});
    let listTop=await content.evaluate(node=>node.scrollTop);await content.evaluate(node=>node.addEventListener('pointerdown',()=>{window.__departureTop=node.scrollTop;},{once:true,capture:true}));await page.locator(`[data-open-chat="${target}"]`).click();listTop=await page.evaluate(()=>__departureTop);await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    await page.waitForFunction(()=>document.querySelectorAll('#chat-messages [data-message]').length===80);
    if(deep){await page.locator('[data-chat-older]').click();await page.waitForFunction(()=>document.querySelectorAll('#chat-messages [data-message]').length===120);}
    await page.locator('#compose-text').fill('重启后保留的文字草稿');
    await page.locator('#chat-messages').evaluate(node=>node.scrollTop=1140);
    const reading=await page.locator('#chat-messages').evaluate(node=>{const top=node.getBoundingClientRect().top,row=[...node.querySelectorAll('[data-message]')].find(row=>row.getBoundingClientRect().bottom>top);return {id:row.dataset.message,offset:row.getBoundingClientRect().top-top,top:node.scrollTop};});
    if(deep)assert.ok(initial.messages.filter(message=>message.roleId===target).slice(0,-80).some(message=>message.id===reading.id),'the checkpoint must be outside the newest page');
    await page.evaluate(()=>PipiAndroidPage.flush());
    assert.equal(await page.evaluate(()=>PipiAndroidPage.back('start',0,'left')),true);await page.evaluate(()=>PipiAndroidPage.back('progress',.45,'left'));assert.equal(await page.locator('.view-stack-underlay').count(),1);
    await page.screenshot({path:path.join(output,`gesture-${skin}-${width}-${deep?'history':'recent'}.png`)});await page.evaluate(()=>PipiAndroidPage.back('cancel'));assert.equal(await page.locator('#compose-text').innerText(),'重启后保留的文字草稿');assert.equal(await page.locator('#chat-messages').evaluate(node=>node.scrollTop),reading.top);
    await page.evaluate(()=>PipiAndroidPage.back('commit'));await page.locator('#view[data-route=chats]').waitFor();const returnedTop=await content.evaluate(node=>node.scrollTop);assert.ok(Math.abs(returnedTop-listTop)<=2,'gesture returns to the original list position: '+JSON.stringify({returnedTop,listTop}));
    await page.locator(`[data-open-chat="${target}"]`).click();await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();await page.evaluate(async()=>{await PipiAndroidPage.flush();await PipiStateSync.client.persist();});
    const stored=await page.evaluate(async()=>{const cache=PipiLocalCache;return (await cache.load(cache.scope)).ui;});assert.equal(stored.drafts.find(draft=>draft.roleId===target).text,'重启后保留的文字草稿');assert.equal(stored.chats.find(chat=>chat.roleId===target).anchor,reading.id);
    const state=await context.storageState({indexedDB:true});await context.close();
    context=await browser.newContext({...options,storageState:state});page=await context.newPage();watch(page);await page.goto(origin);await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    assert.equal(await page.locator('#view').getAttribute('data-chat-role'),target);assert.equal(await page.locator('#compose-text').innerText(),'重启后保留的文字草稿');
    await page.waitForFunction(id=>document.querySelector('[data-message="'+CSS.escape(id)+'"]')&&document.querySelector('#chat-messages')?.dataset.scrollReady==='true',reading.id);
    const offset=await page.locator(`[data-message="${reading.id}"]`).evaluate(node=>node.getBoundingClientRect().top-node.closest('#chat-messages').getBoundingClientRect().top);assert.ok(Math.abs(offset-reading.offset)<=3,'cold recreation restores the visible message anchor');
    await page.screenshot({path:path.join(output,`restored-${skin}-${width}-${deep?'history':'recent'}.png`)});
    await page.evaluate(()=>PipiAndroidPage.back('commit'));await page.locator('#view[data-route=chats]').waitFor();assert.ok(Math.abs(await page.locator('#view>.content').evaluate(node=>node.scrollTop)-listTop)<=2,'cold restoration reconstructs a working Back entry');
    await page.locator(`[data-open-chat="${target}"]`).click();await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    const other=initial.roles.find(role=>role.id!==target).id;
    await page.evaluate(roleId=>{const previous=Pipi.getState(),next=structuredClone(previous);next.revision++;next.roles.find(role=>role.id===roleId).unread++;next.messages.push({id:'android-browser-notice',roleId,sender:'assistant',status:'sent',type:'text',content:'隔离测试的新消息',createdAt:Date.now()});Pipi.receiveState(next);},other);
    await page.locator('.android-chat-notice').waitFor();await page.screenshot({path:path.join(output,`notification-${skin}-${width}-${deep?'history':'recent'}.png`)});await page.locator('.android-chat-notice').click();await page.locator(`#view[data-chat-role="${other}"]`).waitFor();assert.equal(await page.locator('.android-chat-notice').count(),0);
    await page.evaluate(()=>{Pipi.showView('settings');});await page.locator('#view[data-route=settings]').waitFor();await page.getByRole('button',{name:'服务器连接',exact:true}).waitFor({state:'visible'});assert.equal(await page.getByRole('button',{name:'服务器连接',exact:true}).count(),1);
    const offlineRole=await page.evaluate(()=>Pipi.getState().roles[0].id);await page.evaluate(id=>Pipi.showView('chat',id),offlineRole);await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();await page.locator('#compose-text').fill('离线仍保留的草稿');await page.evaluate(async()=>{await PipiAndroidPage.flush();await PipiStateSync.client.persist();});
    const cachedScope=await page.evaluate(()=>PipiLocalCache.scope);assert.match(cachedScope,/^[a-f0-9]{64}$/);
    const offlineUi=await page.evaluate(async scope=>(await PipiLocalCache.load(scope)).ui,cachedScope),pageKey=value=>JSON.stringify([value.name,value.arg]);
    assert.ok(offlineUi.stack.every((entry,index)=>!index||pageKey(entry)!==pageKey(offlineUi.stack[index-1])),'consecutive saved pages are distinct');
    assert.notEqual(pageKey(offlineUi.stack.at(-1)),pageKey(offlineUi.route),'the saved previous page differs from the current chat');
    const offlineState=await context.storageState({indexedDB:true});await context.close();context=await browser.newContext({...options,storageState:offlineState});page=await context.newPage();watch(page);await page.route('**/api/**',route=>route.abort('internetdisconnected'));await page.goto(origin);
    await page.waitForFunction(id=>window.Pipi?.getState()&&Pipi.isReadOnly()&&document.querySelector('#view[data-route=chat][data-chat-role="'+id+'"] #chat-messages[data-scroll-ready=true]')&&document.querySelector('#compose-text')?.innerText==='离线仍保留的草稿'&&document.querySelector('.offline-banner')?.textContent.includes('已缓存的记录仍可查看'),offlineRole);
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    const offlineBackSteps=[];
    for(const expected of [...offlineUi.stack].reverse()){
      const before=await page.evaluate(()=>({route:document.querySelector('#view').dataset.route,roleId:document.querySelector('#view').dataset.chatRole,history:history.state}));
      await page.locator('#view [data-action=back]').click();
      await page.waitForFunction(expected=>{const view=document.querySelector('#view');return view.dataset.route===expected.name&&(expected.name!=='chat'||view.dataset.chatRole===expected.arg);},expected);
      const after=await page.evaluate(()=>({route:document.querySelector('#view').dataset.route,roleId:document.querySelector('#view').dataset.chatRole,history:history.state,draft:document.querySelector('#compose-text')?.innerText}));
      assert.notDeepEqual([after.route,after.roleId],[before.route,before.roleId],'one Back leaves each real saved page');
      if(expected.name==='chat')assert.equal(after.draft,offlineUi.drafts.find(draft=>draft.roleId===expected.arg)?.text||'');
      offlineBackSteps.push({expected,before,after});
    }
    await page.locator('#view[data-route=chats]').waitFor();await page.evaluate(()=>Pipi.showView('settings'));assert.equal(await page.locator('#view').getAttribute('data-route'),'settings');assert.equal(await page.evaluate(()=>Pipi.isReadOnly()),true);await page.locator('#view>.offline-banner').waitFor();await page.evaluate(()=>Pipi.showView('chats'));
    await page.locator(`[data-open-chat="${offlineRole}"]`).click();await page.locator(`#view[data-chat-role="${offlineRole}"] #compose-text`).waitFor();assert.equal(await page.locator('#compose-text').isEditable(),true);assert.equal(await page.locator('#compose-text').innerText(),'离线仍保留的草稿');await page.screenshot({path:path.join(output,`offline-${skin}-${width}-${deep?'history':'recent'}.png`)});
    await page.unroute('**/api/**');await page.locator('[data-offline-retry]').click();await page.waitForFunction(()=>!Pipi.isReadOnly());await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();assert.equal(await page.locator('#compose-text').innerText(),'离线仍保留的草稿');
    await context.clearCookies();await page.evaluate(()=>Pipi.api('/api/state').catch(()=>{}));await page.locator('#auth-form').waitFor();assert.equal(await page.evaluate(()=>localStorage.getItem('pipi.android-page.v1')),null);assert.equal(await page.evaluate(async scope=>{await PipiPageState.clearPending();return PipiLocalCache.load(scope);},cachedScope),null);
    assert.deepEqual(errors,[]);return {width,skin,deep,offsetBefore:reading.offset,offsetAfter:offset,gestureCancel:true,listPosition:true,coldDraft:true,coldAnchor:true,foregroundNotice:true,offlineDraft:true,offlineBackSteps,offlineSettingsReadable:true,unauthorizedCleanup:true,errors,dataDir};
  }finally{await context.close();await app.close();}
}
async function main(){await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,channel:'chrome'});try{const results=[];for(const width of [390,1280])for(const skin of ['classic','waterdrop','moon'])for(const deep of [false,true]){const result=await run(browser,width,deep,skin);results.push(result);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log('PASS Android page browser',JSON.stringify({width,skin,deep,backSteps:result.offlineBackSteps.length}));}}finally{await browser.close();}}
if(process.argv.includes('--check-tools'))console.log('PASS Android page browser entry',JSON.stringify({output,chromiumAvailable:typeof chromium.launch==='function'}));
else main().catch(error=>{console.error(error);process.exitCode=1;});
