// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),activation=require('./fixtures/skin-activation.cjs');
const output=path.resolve(__dirname,'../test-results/view-stack');
async function checkKeyboardScroll(page){
  const list=page.locator('#view #chat-messages');
  await page.waitForFunction(()=>document.querySelector('#view #chat-messages')?._vp?.height>200);
  const original=await list.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.clientHeight;});
  await page.waitForFunction(()=>document.querySelector('#chat-messages').dataset.pinned==='true');
  const viewport=page.viewportSize(),shrink=()=>page.setViewportSize({...viewport,height:viewport.height-180}),restore=()=>page.setViewportSize(viewport);
  const sized=smaller=>page.waitForFunction(({original,smaller})=>{
    const el=document.querySelector('#chat-messages');
    return el._vp.height===el.clientHeight&&(smaller?el.clientHeight<original-40:Math.abs(el.clientHeight-original)<=1);
  },{original,smaller},{timeout:4000});
  await shrink();await sized(true);
  assert.ok(await list.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight<=1),'latest message stays pinned as the keyboard rises');
  await restore();await sized(false);
  await list.evaluate(el=>{el.scrollTop=270;});
  await page.waitForFunction(()=>document.querySelector('#chat-messages').dataset.pinned==='false');
  const before=await list.evaluate(el=>el.scrollTop);
  await shrink();await sized(true);
  const difference=await list.evaluate((el,original)=>original-el.clientHeight,original);
  assert.ok(Math.abs(await list.evaluate(el=>el.scrollTop)-before-difference)<=1,'history keeps its visible bottom edge');
  await restore();await sized(false);assert.ok(Math.abs(await list.evaluate(el=>el.scrollTop)-before)<=1,'closing returns to the same reading position');
}
async function run(browser,width,skin){
  const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=S.initial();activation.seedInstallation(dataDir);
  for(let i=0;i<28;i++)S.apply(initial,'role.save',{name:'视图好友'+i});
  for(const role of initial.roles)S.message(initial,role,'assistant','隔离历史','text');
  for(let i=0;i<45;i++)S.message(initial,initial.roles[0],'assistant','键盘滚动验收 '+i,'text');
  const [one,two]=initial.roles.map(role=>role.id),errors=[];
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});await app.listen();
  const origin='http://127.0.0.1:'+app.server.address().port,options={viewport:{width,height:844},userAgent:width===390?'Mozilla/5.0 (Linux; Android 10; wv) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 PipiPhoneAndroid/1.0':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36',reducedMotion:'reduce'};
  let context=await browser.newContext(options),page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
  try{
    await page.goto(origin);await page.locator('#dismiss-notice').click();await page.locator('[name=displayName]').fill('视图验收');await page.locator('[name=password]').fill('Isolated-View-Only');await page.locator('[name=confirmPassword]').fill('Isolated-View-Only');await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const status=await(await context.request.get(origin+'/api/status')).json();const activated=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});const appearance=await activated.json();await page.evaluate(async({appearance,skin})=>{PipiSkins.configure(appearance);await PipiSkins.select(skin);},{appearance,skin});
    const phoneFrame=await page.locator('.phone-shell').boundingBox();assert.ok(phoneFrame.width<=430);if(width>430)assert.ok(Math.abs(phoneFrame.x+phoneFrame.width/2-width/2)<=1,'desktop retains one centered phone');
    await page.evaluate(()=>{window.__tabs={chats:document.querySelector('#view')};document.querySelector('#view>.content').scrollTop=610;});
    for(const name of ['contacts','discover','me'])await page.evaluate(name=>{Pipi.showView(name);__tabs[name]=document.querySelector('#view');},name);
    for(const name of ['chats','contacts','discover','me']){
      assert.equal(await page.evaluate(name=>{Pipi.showView(name);return __tabs[name]===document.querySelector('#view');},name),true);
      assert.deepEqual(await page.evaluate(()=>{const handled=PipiPageState.back('commit');Pipi.goBack();return {handled,name:document.querySelector('#view').dataset.route};}),{handled:false,name});
    }
    await page.evaluate(()=>Pipi.showView('chats'));assert.equal(await page.locator('#view>.content').evaluate(node=>node.scrollTop),610);
    await page.evaluate(async id=>{Pipi.showView('contacts');Pipi.showView('role',id);await Pipi.act('role.save',{id,remark:'改名后联系人'});Pipi.goBack();},one);await page.locator('#view[data-route=contacts]').waitFor();assert.ok((await page.locator('#view .contacts').innerText()).includes('改名后联系人'),'returning contacts uses the saved latest name');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(()=>{
      Pipi.showView('settings');
      const outgoing=document.querySelector('#view'),stack=PipiViewStack.active(),animate=outgoing.animate;
      outgoing.animate=function(frames,options){window.__backMotion={frames,duration:options.duration};return animate.call(this,frames,options);};
      stack.back('start',0,'right');stack.back('progress',.4,'right');stack.back('commit');
    });
    await page.locator('#view[data-route=contacts]').waitFor();
    // The stack has 60% of its 240 ms transition left after a 40% swipe.
    assert.deepEqual(await page.evaluate(()=>__backMotion),{frames:[{transform:'translate3d(-40%,0,0)'},{transform:'translate3d(-100%,0,0)'}],duration:144});
    const pointer=await page.evaluate(()=>{
      Pipi.showView('discover');Pipi.showView('settings');Pipi.showView('me');
      const live=document.querySelector('#view');
      return {pointer:getComputedStyle(live).pointerEvents,transition:live.classList.contains('view-stack-underlay')||live.classList.contains('view-stack-sliding')};
    });
    assert.deepEqual(pointer,{pointer:'auto',transition:false});
    await page.emulateMedia({reducedMotion:'no-preference'});const overlap=await page.evaluate(({one,two})=>{Pipi.showView('chats');Pipi.showView('chat',one);Pipi.showView('chat',two);return {composers:document.querySelectorAll('#compose-text').length,messages:document.querySelectorAll('#chat-messages').length,layers:document.querySelectorAll('.phone-shell>.view-stack-layer').length};},{one,two});assert.deepEqual(overlap,{composers:1,messages:1,layers:2});await page.waitForFunction(()=>!document.querySelector('.view-stack-underlay'));await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{Pipi.showView('chats');Pipi.showView('settings');const content=document.querySelector('#view .content');const space=document.createElement('div');space.style.height='1600px';content.append(space);content.scrollTop=590;window.__origin=document.querySelector('#view');window.__originTop=content.scrollTop;});
    await page.evaluate(id=>PipiPageState.openChat(id),one);await page.locator('#view[data-route=chat]').waitFor();await page.locator('#compose-text').fill('好友一草稿');
    for(const roleId of [two,one,two,one,two]){await page.evaluate(id=>PipiPageState.openChat(id),roleId);await page.waitForFunction(id=>document.querySelector('#view').dataset.chatRole===id,roleId);}
    assert.deepEqual(await page.evaluate(()=>history.state.stack.map(page=>page.name)),['chats','settings']);
    await page.evaluate(()=>Pipi.goBack());await page.locator('#view[data-route=settings]').waitFor();assert.equal(await page.evaluate(()=>document.querySelector('#view')===__origin&&document.querySelector('#view .content').scrollTop===__originTop),true);
    await page.evaluate(id=>PipiPageState.openChat(id),one);await page.waitForFunction(id=>document.querySelector('#view').dataset.chatRole===id,one);assert.equal(await page.locator('#compose-text').innerText(),'好友一草稿');
    await page.evaluate(()=>{document.querySelector('#compose-text').focus();Pipi.openPhoto('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=');});await page.locator('#overlay .lightbox').waitFor();
    await page.evaluate(id=>PipiPageState.openChat(id),two);await page.waitForFunction(id=>document.querySelector('#view').dataset.chatRole===id,two);assert.equal(await page.locator('#overlay').evaluate(node=>node.childElementCount),0);assert.equal(await page.evaluate(()=>document.activeElement?.isContentEditable),false);
    await page.evaluate(()=>Pipi.goBack());await page.locator('#view[data-route=settings]').waitFor();
    await page.evaluate(id=>{Pipi.showView('chats');Pipi.showView('chat',id);},one);await page.locator('#compose-text').waitFor();await checkKeyboardScroll(page);await page.evaluate(async()=>{await PipiPageState.flush();await PipiStateSync.client.persist();});
    const storageState=await context.storageState({indexedDB:true});await context.close();context=await browser.newContext({...options,storageState});page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.addInitScript(id=>document.addEventListener('DOMContentLoaded',()=>PipiPageState.openChat(id)),two);await page.goto(origin);await page.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,two);await page.evaluate(()=>Pipi.goBack());await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(id=>Pipi.showView('chat',id),one);
    await page.locator('#view[data-route=chat]').waitFor();
    const cdp=await context.newCDPSession(page),shell=await page.locator('.phone-shell').boundingBox();
    const startX=shell.x+4,y=shell.y+130;
    const sendTouch=(type,x)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x==null?[]:[{x,y}]});
    // "PipiPhoneAndroid" contains "iPhone". The browser path must still own the
    // edge drag if the Android native gesture bridge isn't present.
    for(const fraction of [.1,.4]){
      const distance=shell.width*fraction;
      await page.evaluate(()=>{
        const view=document.querySelector('#view'),before=view.getBoundingClientRect().left;
        window.__drag=null;
        // Measure in the event itself so a late CSS transition cannot mask a dropped frame.
        document.addEventListener('touchmove',event=>{
          window.__drag={before,shift:view.getBoundingClientRect().left-before,handled:event.defaultPrevented};
        },{once:true,passive:true});
      });
      await sendTouch('touchStart',startX);
      await sendTouch('touchMove',startX+distance);
      await page.waitForFunction(()=>window.__drag!==null,null,{timeout:2500});
      const drag=await page.evaluate(()=>window.__drag);
      assert.ok(drag.handled&&Math.abs(drag.shift-distance)<=1,'real edge touch tracks each horizontal pixel '+JSON.stringify({drag,shell,distance}));
      await sendTouch('touchEnd');
      if(fraction===.1){
        await page.waitForFunction(()=>!document.querySelector('.view-stack-dragging,.view-stack-underlay'));
        assert.equal(await page.locator('#view').getAttribute('data-route'),'chat','a short drag cancels without navigating');
        assert.ok(Math.abs((await page.locator('#view').boundingBox()).x-drag.before)<=1,'cancelled drag restores the page');
      }
    }
    await page.locator('#view[data-route=chats]').waitFor();
    await cdp.detach();
    await page.screenshot({path:path.join(output,skin+'-'+width+'.png')});assert.deepEqual(errors,[]);console.log('PASS actual view stack',JSON.stringify({width,skin,tabsRetained:true,originalPageAndScroll:true,chatDeduped:true,draft:true,keyboardHistoryCompensated:true,overlayAndKeyboardDismissed:true,coldBackToChats:true,dragCancelAndCommit:true}));
  }finally{await context.close();await app.close();}
}
(async()=>{await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({channel:'chrome'});try{for(const width of [390,1280])for(const skin of ['classic','waterdrop','moon'])await run(browser,width,skin);}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
