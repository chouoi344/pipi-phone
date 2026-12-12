// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Actual application pages with a controlled visualViewport keyboard resize.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),activation=require('./fixtures/skin-activation.cjs');
const output=path.resolve(process.env.PIPI_KEYBOARD_SHOTS||path.join(__dirname,'../test-results/keyboard-avoidance'));
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function run(browser,width,skin){
  const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=S.initial();activation.seedInstallation(dataDir);
  for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(initial,module.id,{enabled:false});
  S.apply(initial,'role.save',{name:'键盘验收好友',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const roleId=initial.roles[0].id;S.message(initial,initial.roles[0],'assistant','键盘验收中的聊天记录');
  initial.moments=Array.from({length:8},(_,i)=>({id:'keyboard-moment-'+i,authorId:roleId,content:'验收动态 '+i+'，用于核对评论输入条与原动态之间的位置。',createdAt:Date.now()-i*1000,visibility:'all',images:[],likes:[],comments:[]}));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});await app.listen();
  const context=await browser.newContext({viewport:{width,height:844},isMobile:width===390,hasTouch:width===390,reducedMotion:'reduce'}),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.stack||error.message));
  // The host PC can expose touch hardware even in a mouse-only context.
  await page.addInitScript(touches=>Object.defineProperty(navigator,'maxTouchPoints',{get:()=>touches}),width===390?5:0);
  await page.addInitScript(()=>{window.__keyboardHeight=844;Object.defineProperty(window.visualViewport,'height',{get:()=>__keyboardHeight});window.setTestKeyboard=height=>{__keyboardHeight=height;window.visualViewport.dispatchEvent(new Event('resize'));};});
  const keyboard=async height=>{
    await page.evaluate(height=>setTestKeyboard(height),height);
    await page.waitForFunction(height=>{
      const shell=document.querySelector('.phone-shell').getBoundingClientRect();
      return document.documentElement.style.getPropertyValue('--app-height')===height+'px'&&
        shell.bottom<=height+1&&shell.height>=height-41;
    },height,{timeout:3000});
    await settle(page);
  };
  const result={width,skin,simulatedKeyboard:true};
  try{
    await page.goto('http://127.0.0.1:'+app.server.address().port);await page.locator('#dismiss-notice').click();await page.locator('[name=displayName]').fill('键盘避让验收');await page.locator('[name=password]').fill('Keyboard-only-isolated-2026');await page.locator('[name=confirmPassword]').fill('Keyboard-only-isolated-2026');await page.locator('#auth-form [type=submit]').click();await page.locator('[data-open-chat]').first().waitFor();
    await page.evaluate(async({skin,code})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);},{skin,code:activation.code});
    await page.evaluate(()=>Pipi.openModal('表单键盘避让','<div style="height:400px"></div><label>验收输入<input id="keyboard-form-field"></label><div style="height:400px"></div>'));
    await page.locator('#keyboard-form-field').evaluate(el=>el.focus({preventScroll:true}));await keyboard(460);
    result.form=await page.locator('#keyboard-form-field').evaluate(el=>{const container=el.closest('.modal-body'),field=el.getBoundingClientRect(),box=container.getBoundingClientRect();return {scrollTop:container.scrollTop,top:field.top,bottom:field.bottom,containerTop:box.top,containerBottom:box.bottom};});
    assert.ok(result.form.bottom<=460,JSON.stringify(result.form));assert.ok(result.form.scrollTop>0,JSON.stringify(result.form));assert.ok(result.form.bottom<=result.form.containerBottom-14,JSON.stringify(result.form));assert.ok(result.form.top>=result.form.containerTop+10);await page.screenshot({path:path.join(output,skin+'-'+width+'-form.png')});
    await page.evaluate(()=>Pipi.closeModal());await keyboard(844);
    await page.evaluate(()=>Pipi.showView('me'));await page.locator('[data-action=open-status]').click();await page.locator('[data-status-preset=happy]').click();await page.locator('#status-form textarea').fill('键盘打开时，文字和按钮都能看到');await keyboard(460);
    result.status=await page.locator('.status-save').evaluate(el=>{const button=el.getBoundingClientRect(),shell=document.querySelector('.phone-shell').getBoundingClientRect(),field=document.querySelector('#status-form textarea').getBoundingClientRect();return {buttonBottom:button.bottom,shellBottom:shell.bottom,fieldTop:field.top,fieldBottom:field.bottom};});assert.ok(result.status.buttonBottom<=result.status.shellBottom+1,JSON.stringify(result.status));await page.screenshot({path:path.join(output,skin+'-'+width+'-status.png')});
    await page.locator('.status-save').click();await page.locator('#view[data-route=me]').waitFor();await keyboard(844);await page.evaluate(id=>Pipi.showView('chat',id),roleId);await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();await page.locator('[data-action=toggle-emoji]').click();await page.locator('[data-emoji-tab=search]').click();await page.locator('#emoji-search').focus();await keyboard(460);
    result.emoji=await page.locator('.emoji-board').evaluate(el=>({height:el.getBoundingClientRect().height,search:document.querySelector('#emoji-search').getBoundingClientRect().bottom,shell:document.querySelector('.phone-shell').getBoundingClientRect().bottom}));assert.ok(result.emoji.height<=150.1,JSON.stringify(result.emoji));assert.ok(result.emoji.search<result.emoji.shell);await page.screenshot({path:path.join(output,skin+'-'+width+'-emoji.png')});
    await keyboard(844);result.transition=await page.evaluate(()=>{const input=document.querySelector('#compose-text'),extras=document.querySelector('.composer-extras');input.dispatchEvent(new CompositionEvent('compositionstart'));input.onpointerdown();return {inputMode:input.inputMode,extrasRetained:extras.isConnected,sendVisible:!document.querySelector('.compose-trailing').hidden};});assert.equal(result.transition.inputMode,'text');assert.equal(result.transition.sendVisible,true);assert.equal(result.transition.extrasRetained,width===390);await page.waitForTimeout(180);assert.equal(await page.locator('.composer-extras').count(),0);await page.locator('#compose-text').dispatchEvent('compositionend');
    await page.evaluate(()=>Pipi.showView('moments'));const card=page.locator('[data-moment-id="keyboard-moment-2"]');await card.scrollIntoViewIfNeeded();await settle(page);await card.locator('.moment-actions summary').click();await card.locator('[data-comment]').click();await page.locator('.moment-comment-bar textarea').fill('评论输入条会扣除自身高度');await keyboard(460);
    await page.waitForFunction(()=>document.querySelector('[data-moment-id="keyboard-moment-2"]').getBoundingClientRect().bottom<=document.querySelector('.moment-comment-bar').getBoundingClientRect().top-10);
    result.moment=await card.evaluate(el=>({bottom:el.getBoundingClientRect().bottom,barTop:document.querySelector('.moment-comment-bar').getBoundingClientRect().top,scrollTop:el.closest('.content').scrollTop}));assert.ok(result.moment.bottom<=result.moment.barTop-10,JSON.stringify(result.moment));await page.screenshot({path:path.join(output,skin+'-'+width+'-moment.png')});await page.evaluate(()=>PipiFeatures.closeCommentBar());await keyboard(844);
    await page.evaluate(id=>PipiFeatures.transfer('redpacket',id),roleId);await page.locator('#redpacket-emoji').click();await page.locator('[data-packet-tab=search]').click();await page.locator('.redpacket-emoji-search input').focus();await keyboard(460);result.redpacket=await page.locator('.redpacket-sticker-panel').evaluate(el=>({height:el.getBoundingClientRect().height,searchBottom:el.querySelector('.redpacket-emoji-search input').getBoundingClientRect().bottom,panelBottom:el.getBoundingClientRect().bottom}));assert.ok(result.redpacket.height<=150.1,JSON.stringify(result.redpacket));assert.ok(result.redpacket.searchBottom<=result.redpacket.panelBottom,JSON.stringify(result.redpacket));await page.screenshot({path:path.join(output,skin+'-'+width+'-redpacket.png')});assert.deepEqual(errors,[]);return result;
  }catch(error){await page.screenshot({path:path.join(output,skin+'-'+width+'-failure.png')});await fs.writeFile(path.join(output,skin+'-'+width+'-failure.json'),JSON.stringify({error:error.stack,result,errors,body:await page.locator('body').innerText()},null,2));throw error;}
  finally{await context.close();await app.close();}
}
(async()=>{await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,channel:'chrome'});try{const results=[];for(const width of [390,1280])for(const skin of ['classic','waterdrop','moon']){results.push(await run(browser,width,skin));console.log('PASS keyboard avoidance',width,skin);await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));}}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
