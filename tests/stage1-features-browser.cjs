/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const S=require('../lib/state.cjs'),A=require('../lib/engine/actions.cjs'),R=require('../lib/engine/registry.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),{createApp}=require('../server.cjs');
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWPomNmBFTEMLQkAhC9qQU9B+GAAAAAASUVORK5CYII=';
const GIF='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const ALBUM='data:image/webp;base64,'+require('node:fs').readFileSync(path.join(__dirname,'../public/skins/moon/iris.webp')).toString('base64');
const output=process.env.PIPI_STAGE1_OUTPUT||path.resolve(__dirname,'../../codex-handoff-v2/verification/stage1/features-browser');
const results=[];
function seed(){
  const state=S.initial();S.apply(state,'role.save',{name:'交互验收好友',momentsAutoEnabled:false,outreachEnabled:false,faceReferences:[PNG,GIF],bodyReferences:[GIF]});
  const role=state.roles[0];role.stickers=[{id:'role-sticker',name:'预览样本',image:PNG,semantic:{status:'ready',meaning:'测试'}}];
  state.wallet.balanceCents=100000;const payments={};
  for(const type of ['redpacket','transfer']){const transaction=A.transfer(state,role.id,{type,amountCents:123,note:'确认退还验收'},'assistant',R.values(state,'actions'));payments[type]=transaction.id;}
  for(let index=0;index<9;index++)Schedule.addWardrobeItem(state,role.id,{description:'测试穿搭 '+index,category:'外出',seasons:['春']});
  state.engine.data.selfie={photos:{[role.id]:[{id:'photo-1',kind:'selfie',image:ALBUM,prompt:'测试照片',brief:'Portrait in warm morning light',createdAt:Date.now()}]}};
  state.moments=[{id:'role-post',authorId:role.id,content:'好友朋友圈样本',images:[PNG],visibility:'all',likes:[],comments:[],createdAt:Date.now()},{id:'my-post',authorId:'me',content:'我的朋友圈样本',images:[GIF],visibility:'all',likes:[],comments:[],createdAt:Date.now()}];
  state.rolePersonas=[{id:'qa-persona',name:'验收人设',prompt:'仅本地测试',folderId:'',createdAt:Date.now()}];
  state.settings.ai.sources=[{id:'qa-source',name:'验收服务商',baseUrl:'https://example.invalid/v1',key:''}];
  state.settings.ai.models=['one','two'].map(id=>({id,sourceId:'qa-source',model:id,kind:'chat',enabled:true,capabilities:['text'],maxContextTokens:128000,temperature:.7,maxTokens:2048,timeoutSeconds:30}));
  state.settings.ai.assign.chatFallbacks=['one','two'];
  return {state,roleId:role.id,payments};
}
async function scenario(browser,width,skin){
  const fixture=seed(),dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-v2-stage1-features-'));
  const app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>fixture.state,mediaTimers:false});
  const height=width<500?844:900,dpr=width<500?2:1;
  await app.listen();const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,serviceWorkers:'block'});page.setDefaultTimeout(12000);
  const errors=[],writes=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.url().endsWith('/api/action')&&request.method()==='POST')writes.push(request.postDataJSON());});
  const check=async(name,work)=>{const detail=await work();results.push({width,height,dpr,skin,name,passed:true,...detail});console.log('PASS',width,skin,name);};
  const settle=async()=>{
    await page.waitForFunction(()=>!document.querySelector('.toast.visible,.navigation-snapshot,.ui-exit-stage'));
    await page.waitForFunction(()=>document.getAnimations().every(animation=>animation.effect.getComputedTiming().iterations===Infinity||animation.playState!=='running'));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  };
  const shot=async name=>{await settle();await page.screenshot({path:path.join(output,`${skin}-${width}-${name}.png`),scale:'css'});};
  const show=(name,arg)=>page.evaluate(({name,arg})=>Pipi.showView(name,arg),{name,arg});
  const closed=()=>page.locator('#overlay > .page-editor, #overlay > .alert-dialog').waitFor({state:'detached'});
  async function closeLife(selector,name){
    await page.locator(selector).click();const dialog=page.locator('#overlay > .life-view-dialog');await dialog.waitFor();
    if(name==='life-album-day'){
      const photo=dialog.locator('[data-preview-photo]').first(),preview=page.locator('#overlay > .image-viewer');
      const depth=await page.evaluate(()=>history.state.overlayDepth);
      for(const back of ['button','history']){
        await photo.click();await preview.locator('.image-stage img[src]').waitFor();
        assert.doesNotMatch(await preview.innerText(),/Portrait in warm morning light/);
        assert.equal(await page.evaluate(()=>history.state.overlayDepth),depth+1);
        const close=preview.locator('.lightbox-close'),rect=await close.boundingBox();
        assert.ok(rect.width>=30&&rect.height>=30,'photo close has a usable touch area');
        if(back==='button'){await shot('life-photo-inner');await close.click();}
        else await page.evaluate(()=>history.back());
        await preview.waitFor({state:'detached'});await page.evaluate(()=>Pipi.afterOverlayBack());
        assert.equal(await page.evaluate(()=>history.state.overlayDepth),depth);
        assert.ok(await photo.isVisible(),'day album restored');
      }
    }
    const close=dialog.locator('.modal-header .modal-close');assert.equal(await close.isVisible(),true,name+' has a visible close button');
    const rect=await close.boundingBox(),shell=await page.locator('.phone-shell').boundingBox();assert.ok(rect.width>=30&&rect.height>=30&&rect.x>=shell.x-1&&rect.x+rect.width<=shell.x+shell.width+1,name+' close remains reachable');
    await shot(name);
    const headerHit=await dialog.locator('.modal-header').evaluate(header=>{const rect=header.getBoundingClientRect(),top=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);return {inside:header.contains(top),top:top?.outerHTML.slice(0,300)};});assert.equal(headerHit.inside,true,name+' header covered: '+headerHit.top);
    await close.click();await closed();
  }
  try{
    await page.goto('http://127.0.0.1:'+app.server.address().port);
    await page.click('#dismiss-notice');await page.locator('.first-notice').waitFor({state:'detached'});
    await page.locator('[name=displayName]').fill('Stage1隔离验收');await page.locator('[name=password]').fill('Stage1-Local-2026!');await page.locator('[name=confirmPassword]').fill('Stage1-Local-2026!');await page.locator('#auth-form [type=submit]').click();await page.locator('[data-open-chat]').waitFor();
    await page.evaluate(async skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});await PipiSkins.select(skin);},skin);
    await page.waitForFunction(skin=>document.documentElement.dataset.skin===skin,skin);
    await check('seven life view dialogs have reachable close controls',async()=>{
      await show('role-config',fixture.roleId);await page.locator('[data-life-field=name]').waitFor();
      assert.equal(await page.evaluate(id=>PipiLife.hasUnsavedDraft(id),fixture.roleId),false);
      await page.locator('[data-life-category=schedule]').click();await closeLife('[data-life-action=viewTimeline]','life-timeline');
      await page.locator('[data-life-category=wardrobe]').click();await closeLife('[data-life-action=wardrobeSeason]','life-season');await closeLife('[data-life-action=wardrobeJump]','life-page');
      await page.locator('[data-life-category=photo]').click();await page.locator('[data-life-action=albumMonths]').waitFor();await closeLife('[data-life-action=albumMonths]','life-album-months');await closeLife('[data-life-action=albumDay]','life-album-day');
      await page.locator('[data-life-category=moments]').click();await page.locator('[data-life-action=momentMonths]').waitFor();await closeLife('[data-life-action=momentMonths]','life-moment-months');
      await page.locator('[data-life-category=stickers]').click();await closeLife('[data-role-sticker]','life-sticker');
      return {dialogs:7};
    });
    await check('face and body reference deletion stays on the standalone page and confirms before removal',async()=>{
      await show('role-references',fixture.roleId);await page.locator('[data-ref-remove]').first().click();await page.locator('#alert-title').waitFor();assert.equal(await page.locator('#alert-confirm.danger').count(),1);
      await page.locator('.alert-actions [data-close]').click();await page.locator('#alert-title').waitFor({state:'detached'});assert.equal(await page.evaluate(id=>Pipi.getState().roles.find(role=>role.id===id).faceReferences.length,fixture.roleId),2);
      await page.locator('[data-ref-remove]').first().click();await page.locator('#alert-confirm').click();await page.waitForFunction(id=>Pipi.getState().roles.find(role=>role.id===id).faceReferences.length===1,fixture.roleId);await page.locator('#alert-title').waitFor({state:'detached'});
      await page.locator('[data-ref-remove^="bodyReferences:"]').click();await page.locator('#alert-title').waitFor();await shot('reference-confirm');
      await page.locator('.alert-actions [data-close]').click();await page.locator('#alert-title').waitFor({state:'detached'});assert.equal(await page.evaluate(id=>Pipi.getState().roles.find(role=>role.id===id).bodyReferences.length,fixture.roleId),1);
      await page.locator('[data-ref-remove^="bodyReferences:"]').click();await page.locator('#alert-confirm').click();await page.waitForFunction(id=>Pipi.getState().roles.find(role=>role.id===id).bodyReferences.length===0,fixture.roleId);await page.locator('#alert-title').waitFor({state:'detached'});
      await show('role-config',fixture.roleId);await page.locator('[data-life-category=photo]').click();
      await page.locator('.life-album').waitFor();
      assert.equal(await page.locator('#view [data-ref-menu],#view [data-ref-upload]').count(),0);
      return {standaloneOnly:true};
    });
    await check('album and own timeline replace their paired route and return to Me once',async()=>{
      await show('me');await page.locator('[data-action=my-moments]').click();await page.locator('#moment-album-timeline').waitFor();const depth=await page.evaluate(()=>history.state.stack.length);
      for(let turn=0;turn<4;turn++){
        await page.locator('#moment-album-timeline').click();await page.locator('#moment-own-more').waitFor();await page.locator('#moment-own-more').click();await page.getByRole('button',{name:'朋友圈相册',exact:true}).click();await page.locator('#moment-album-timeline').waitFor();assert.equal(await page.evaluate(()=>history.state.stack.length),depth);
      }
      await page.locator('#view .back-btn').click();await page.locator('#view[data-route=me]').waitFor();return {roundTrips:4,depth};
    });
    await check('payment details open bills and return, refund cancellation is harmless and confirmation settles once',async()=>{
      await show('chat',fixture.roleId);await page.locator('#compose-text').waitFor();
      for(const type of ['redpacket','transfer']){
        await page.locator('#view .payment-'+type).first().click();await page.locator('#payment-detail-bill').click();await page.locator('.wallet-bills-page').waitFor();await page.locator('#overlay > .page-editor .modal-back').click();await page.evaluate(()=>Pipi.afterOverlayBack());await page.locator('#overlay > .page-editor .payment-message-detail').waitFor();
        await page.locator('[data-payment-handle=return]').click();await page.locator('#alert-title').waitFor();assert.equal(writes.filter(write=>write.type==='wallet.handle'&&write.payload.id===fixture.payments[type]).length,0);await page.locator('.alert-actions [data-close]').click();await page.locator('#alert-title').waitFor({state:'detached'});
        assert.equal(await page.evaluate(id=>Pipi.getState().wallet.transactions.find(item=>item.id===id).status,fixture.payments[type]),'pending');
        await page.locator('[data-payment-handle=return]').click();await shot('refund-'+type);await page.locator('#alert-confirm').evaluate(button=>{button.click();button.click();});
        await page.waitForFunction(id=>Pipi.getState().wallet.transactions.find(item=>item.id===id).status==='returned',fixture.payments[type]);await page.locator('#alert-title').waitFor({state:'detached'});assert.equal(writes.filter(write=>write.type==='wallet.handle'&&write.payload.id===fixture.payments[type]).length,1);await page.locator('.modal-back').click();await closed();
      }
      await page.locator('[data-action=toggle-panel]').click();await page.locator('[data-action=chat-redpacket]').click();assert.equal(await page.locator('.redpacket-header-more').count(),0);await page.locator('.modal-close').click();await closed();
      return {types:2,duplicateWrites:0};
    });
    await check('provider drafts and fallback order follow actual edits and restore to clean',async()=>{
      await show('providers');await page.locator('[data-provider-toggle=qa-source]').click();assert.equal(await page.evaluate(()=>PipiModels.hasUnsavedDraft()),false);
      const form=page.locator('[data-provider-form=qa-source]');await form.locator('[name=name]').fill('新服务商名称');assert.equal(await page.evaluate(()=>PipiModels.hasUnsavedDraft()),true);await form.locator('[name=name]').fill('验收服务商');assert.equal(await page.evaluate(()=>PipiModels.hasUnsavedDraft()),false);
      await form.locator('[name=key]').fill('ONLY_LOCAL_TEST');assert.equal(await page.evaluate(()=>PipiModels.hasUnsavedDraft()),true);await form.locator('[name=key]').fill('');assert.equal(await page.evaluate(()=>PipiModels.hasUnsavedDraft()),false);
      for(const enabled of [false,true]){
        await form.locator('[data-card-model-enabled=one]').click();
        await form.locator('[data-card-model-enabled=one][aria-checked='+enabled+']').waitFor();
        assert.equal(await page.evaluate(()=>PipiModels.hasUnsavedDraft()),false);
      }
      await show('engine-home');await page.locator('[data-model-pref=fallbacks]').click();assert.equal(await page.evaluate(()=>document.querySelector('#model-fallback-choices').closest('form').hasUnsavedDraft()),false);
      await page.locator('[data-fallback-move="0"][data-direction="1"]').click();assert.equal(await page.evaluate(()=>document.querySelector('#model-fallback-choices').closest('form').hasUnsavedDraft()),true);await page.locator('[data-fallback-move="0"][data-direction="1"]').click();assert.equal(await page.evaluate(()=>document.querySelector('#model-fallback-choices').closest('form').hasUnsavedDraft()),false);await shot('model-fallback-icons');await page.keyboard.press('Escape');await closed();
    });
    await check('usage semantic bars and vector close, persona menu and photo order controls remain visible and clickable',async()=>{
      await page.evaluate(()=>PipiUsage.open());await page.locator('.usage-chart .usage-bar-primary').first().waitFor({state:'attached'});assert.ok(await page.locator('.usage-bar-secondary').count()>0);assert.equal(await page.locator('.usage-chart [fill]').count(),0);
      await page.locator('[data-usage-action=info]').click();assert.equal(await page.locator('.usage-sheet .modal-close').evaluate(button=>button.children.length>0),true);await page.locator('.usage-sheet .modal-close').click();await closed();
      await show('role-personas');assert.equal(await page.locator('.rp-card-menu').evaluate(button=>button.children.length>0),true);await page.locator('.rp-card-menu').click();
      await page.locator('#overlay .sheet-actions').waitFor();
      assert.equal(await page.locator('#overlay .sheet-actions [data-close]').count(),0);
      await page.keyboard.press('Escape');await page.evaluate(()=>Pipi.afterOverlayBack());
      await show('moments');await page.evaluate(()=>PipiFeatures.composeMoment({textOnly:false}));
      await page.locator('.moment-compose-page input[type=file]').first().setInputFiles([{name:'sample.png',mimeType:'image/png',buffer:Buffer.from(PNG.split(',')[1],'base64')},{name:'sample.gif',mimeType:'image/gif',buffer:Buffer.from(GIF.split(',')[1],'base64')}]);
      await page.waitForFunction(()=>document.querySelectorAll('.compose-photo-item').length===2);await settle();
      const geometry=await page.locator('.compose-photo-item button:not(:disabled)').evaluateAll(buttons=>buttons.map(button=>{const icon=button.firstElementChild,b=button.getBoundingClientRect(),i=icon?.getBoundingClientRect();return {name:button.getAttribute('aria-label'),hasIcon:Boolean(icon),fits:Boolean(i&&i.width>0&&i.height>0&&i.x>=b.x-2&&i.right<=b.right+2&&i.y>=b.y-2&&i.bottom<=b.bottom+2)};}));assert.ok(geometry.every(item=>item.hasIcon&&item.fits),JSON.stringify(geometry));
      await page.locator('[data-move-image="0"][data-step="1"]').click();await page.locator('[data-remove-image="0"]').click();assert.equal(await page.locator('.compose-photo-item').count(),1);await shot('photo-vector-icons');await page.locator('.moment-compose-page .modal-close').click();await closed();
    });
    assert.deepEqual(errors,[]);
  }catch(error){await shot('failure');await fs.writeFile(path.join(output,`${skin}-${width}-failure.json`),JSON.stringify({error:error.message,errors,body:await page.locator('body').innerText()},null,2));throw error;}
  finally{await page.close();await app.close();await fs.rm(dataDir,{recursive:true,maxRetries:3});}
}
(async()=>{await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});const matrix=process.env.PIPI_STAGE1_SMOKE==='1'?[[390,'classic']]:[390,1280].flatMap(width=>['classic','waterdrop','moon'].map(skin=>[width,skin]));try{for(const [width,skin]of matrix)await scenario(browser,width,skin);}finally{await browser.close();await fs.writeFile(path.join(output,'results.json'),JSON.stringify({results},null,2));}})().catch(error=>{console.error(error);process.exitCode=1;});
