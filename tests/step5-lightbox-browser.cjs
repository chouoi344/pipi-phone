// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),sharp=require('sharp');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),{createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
async function main(){
  const output=path.resolve(process.env.PIPI_STEP5_LIGHTBOX_OUTPUT||path.join(__dirname,'../test-results/step5-lightbox'));await fs.mkdir(output,{recursive:true});
  const first=await sharp({create:{width:480,height:640,channels:3,background:'#53ad91'}}).png().toBuffer(),second=await sharp({create:{width:800,height:420,channels:3,background:'#e7a469'}}).png().toBuffer(),sources=[first,second].map(bytes=>'data:image/png;base64,'+bytes.toString('base64'));
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-step5-lightbox-'));activation.seedInstallation(dataDir);
  const initial=S.initial();S.apply(initial,'role.save',{name:'原图来源朋友'});S.apply(initial,'role.save',{name:'图片转发目标'});const roleId=initial.roles[0].id,targetId=initial.roles[1].id;
  initial.roles.forEach(role=>role.momentsAutoEnabled=false);initial.settings.modules.outreach={quietHoursEnabled:false};
  const picture=S.message(initial,initial.roles[0],'assistant',sources[0],'image',{meta:{width:480,height:640}});S.message(initial,initial.roles[0],'assistant',sources[1],'image',{meta:{width:800,height:420}});
  initial.moments=[{id:'gallery-moment',authorId:'me',content:'两张原图',createdAt:Date.now(),visibility:'all',images:sources,likes:[],comments:[]}];
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});let browser;const results=[];
  try{
    await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;
    browser=await chromium.launch(process.env.PIPI_BROWSER_EXECUTABLE?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{channel:'chrome'});
    for(const width of [390,1280])for(const skin of ['classic','waterdrop']){
      const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',hasTouch:width<600}),page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin);if(await page.locator('#dismiss-notice').count()){await page.locator('#dismiss-notice').click();await page.locator('.first-notice').waitFor({state:'detached'});}if(await page.locator('[name=displayName]').count()){await page.locator('[name=displayName]').fill('原图手势验收');await page.locator('[name=confirmPassword]').fill('Step5-Isolated-Lightbox-Only');}
      await page.locator('[name=password]').fill('Step5-Isolated-Lightbox-Only');await page.locator('#auth-form [type=submit]').click();
      try{await page.locator('#view[data-route=chats]').waitFor();}catch(error){await page.screenshot({path:path.join(output,'auth-failed.png')});console.log(JSON.stringify({body:await page.locator('body').innerText(),errors}));throw error;}
      const status=await(await context.request.get(origin+'/api/status')).json();await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});
      await page.evaluate(({skin,roleId})=>{PipiSkins.configure({waterdropActivated:true});PipiSkins.select(skin);document.documentElement.style.setProperty('--pipi-system-top','24px');document.documentElement.style.setProperty('--pipi-system-bottom','18px');PipiPhoneFrame.refresh();Pipi.showView('chat',roleId);},{skin,roleId});
      await page.locator('#compose-text').fill('图片浏览前的草稿');const open=async()=>{await page.locator('[data-bubble="'+picture.id+'"]').click();await page.locator('.image-stage > img').evaluate(img=>img.decode());};
      await open();assert.equal(await page.locator('.lightbox-controls,[data-image-prev],[data-image-next],[data-image-in],[data-image-out]').count(),0);assert.equal(await page.locator('.opt-lb-pill > button').count(),3);
      assert.equal(await page.locator('.image-counter').textContent(),'1 / 2');
      const scale=()=>page.locator('.image-stage > img').evaluate(img=>new DOMMatrixReadOnly(getComputedStyle(img).transform).a);
      const box=await page.locator('.image-stage').boundingBox(),cx=box.x+box.width/2,cy=box.y+box.height/2;
      await page.locator('.image-stage').dblclick();assert.ok(Math.abs(await scale()-2.2)<.01);await page.locator('.image-stage').dblclick();assert.ok(Math.abs(await scale()-1)<.01);
      const tap=()=>width<600?page.touchscreen.tap(cx,cy):page.mouse.click(cx,cy);await tap();await page.waitForFunction(()=>document.querySelector('.opt-lb-pill').classList.contains('is-hidden'));await tap();await page.waitForFunction(()=>!document.querySelector('.opt-lb-pill').classList.contains('is-hidden'));
      const cdp=await context.newCDPSession(page),touch=(type,points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([id,x,y])=>({id,x,y,radiusX:3,radiusY:3,force:1}))});
      await touch('touchStart',[[1,cx-40,cy],[2,cx+40,cy]]);await touch('touchMove',[[1,cx-160,cy],[2,cx+160,cy]]);await page.waitForFunction(()=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.image-stage > img')).transform).a-4)<.01);await touch('touchMove',[[1,cx-10,cy],[2,cx+10,cy]]);await page.waitForFunction(()=>Math.abs(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.image-stage > img')).transform).a-1)<.01);await touch('touchEnd',[]);
      const drag=async(dx,dy,duration=240,inspect)=>{await touch('touchStart',[[7,cx,cy]]);for(let i=1;i<=6;i++){await page.waitForTimeout(duration/6);await touch('touchMove',[[7,cx+dx*i/6,cy+dy*i/6]]);}if(inspect)await inspect();await touch('touchEnd',[]);};
      await drag(-130,0);await page.waitForFunction(()=>document.querySelector('.image-counter').textContent==='2 / 2');await drag(130,0);await page.waitForFunction(()=>document.querySelector('.image-counter').textContent==='1 / 2');
      await drag(0,60,400,async()=>{const alpha=await page.locator('.image-viewer').evaluate(node=>Number(node.style.getPropertyValue('--lb-alpha')));assert.ok(alpha<1&&alpha>.25);assert.ok(await scale()<1);});await page.waitForTimeout(280);assert.equal(await page.locator('.image-viewer').count(),1);assert.ok(Math.abs(await scale()-1)<.01);
      const downloadPromise=page.waitForEvent('download');await page.locator('.opt-lb-pill .image-save').click();const download=await downloadPromise;assert.deepEqual(await fs.readFile(await download.path()),first);assert.equal(download.suggestedFilename(),'pipi-image-1.png');
      await page.locator('[data-image-favorite]').click();await page.waitForFunction(id=>Pipi.getState().favorites.some(item=>item.messageId===id),picture.id);assert.equal(await page.locator('.image-viewer').count(),1);
      await page.locator('[data-image-forward]').click();await page.locator('.page-editor .modal-close').click();await page.locator('#overlay > .image-viewer').waitFor();assert.equal(await page.locator('.image-counter').textContent(),'1 / 2');
      await page.locator('[data-image-forward]').click();await page.locator('[name=targetRoleId][value="'+targetId+'"]').check();await page.locator('.page-editor .modal-submit').click();await page.locator('#overlay > .image-viewer').waitFor();
      const currentImage=await page.locator('.image-stage > img').getAttribute('src');assert.equal(await page.evaluate(({targetId,currentImage})=>Pipi.getState().messages.some(message=>message.roleId===targetId&&message.type==='image'&&message.content===currentImage&&message.status==='sent'),{targetId,currentImage}),true);
      await page.screenshot({path:path.join(output,skin+'-'+width+'-pill.png')});await drag(0,140,260);await page.locator('.image-viewer').waitFor({state:'detached'});assert.equal(await page.locator('#compose-text').innerText(),'图片浏览前的草稿');
      await page.evaluate(()=>Pipi.showView('moments'));await page.locator('[data-photo-index="1"]').first().click();await page.locator('.image-stage > img').evaluate(img=>img.decode());assert.equal(await page.locator('[data-image-forward]').isEnabled(),true);assert.equal(await page.locator('[data-image-favorite]').isEnabled(),true);
      await page.locator('[data-image-favorite]').click();await page.waitForFunction(()=>Pipi.getState().favorites.some(item=>item.type==='image'&&!item.messageId));
      const momentImage=await page.locator('.image-stage > img').getAttribute('src');await page.locator('[data-image-forward]').click();await page.locator('[name=targetRoleId][value="'+targetId+'"]').check();await page.locator('.page-editor .modal-submit').click();await page.locator('#overlay > .image-viewer').waitFor();assert.equal(await page.evaluate(({targetId,momentImage})=>Pipi.getState().messages.some(message=>message.roleId===targetId&&message.type==='image'&&message.content===momentImage&&message.status==='sent'),{targetId,momentImage}),true);
      await page.locator('.lightbox-close').click();await page.locator('.image-viewer').waitFor({state:'detached'});await page.evaluate(images=>PipiFeatures.composeMoment({images}),sources);await page.locator('[name=content]').fill('预览与转发返回仍保留的朋友圈草稿');
      await page.locator('[data-preview-image="0"]').click();await page.locator('.image-stage > img').evaluate(img=>img.decode());await page.locator('[data-image-forward]').click();await page.locator('.page-editor .modal-close').last().click();await page.locator('#overlay > .image-viewer').waitFor();await page.locator('.lightbox-close').click();await page.locator('.moment-compose').waitFor();assert.equal(await page.locator('[name=content]').inputValue(),'预览与转发返回仍保留的朋友圈草稿');
      await page.evaluate(async roleId=>{Pipi.closeModal(false);await Pipi.afterOverlayBack();Pipi.showView('chat',roleId);},roleId);await open();
      await page.evaluate(({id,thumb})=>{const next=structuredClone(Pipi.getState()),message=next.messages.find(item=>item.id===id);next.revision++;message.meta={...message.meta,expired:{kind:'image'},thumb};Pipi.receiveState(next);},{id:picture.id,thumb:sources[1]});
      await page.locator('.image-stage.media-expired').waitFor();assert.equal(await page.locator('.opt-lb-pill').isHidden(),true);for(const selector of ['[data-image-forward]','[data-image-favorite]','.image-save'])assert.equal(await page.locator(selector).isDisabled(),true);
      await page.locator('.lightbox-close').click();await page.locator('.image-viewer').waitFor({state:'detached'});
      await page.evaluate(()=>Pipi.openPhoto('javascript:alert(1)'));assert.equal(await page.locator('.image-viewer').count(),0);assert.deepEqual(errors,[]);
      results.push({skin,width,pinch:'1–4',doubleTap:2.2,swipe:true,dragCancel:true,dragDismiss:true,originalDownload:true,chatAndMomentActions:true,parentDraft:true,errors});await context.close();
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({passed:results.length,output}));
  }finally{await browser?.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
