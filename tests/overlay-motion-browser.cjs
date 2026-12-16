// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),{fixture}=require('./ui-page-audit-browser.cjs');

test('三皮肤 · 覆盖层进出、返回、抢先打开、减少动态效果与日相册原图',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-motion-'));
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{await fs.rm(dir,{recursive:true,maxRetries:3});}
    }
  });
  const state=fixture(),role=state.roles[0],now=Date.now();
  const photos=await Promise.all(['skins/moon/iris.webp','icons/waterdrop-sakura.webp'].map(async (file,i)=>({
    id:'picture-'+i,kind:'selfie',createdAt:now-i,brief:'A portrait with studio lighting',
    image:'data:image/webp;base64,'+(await fs.readFile(path.join(__dirname,'../public',file))).toString('base64')
  })));
  state.engine.data.selfie={photos:{[role.id]:photos}};
  state.moments=[{id:'local',authorId:role.id,content:'今日',createdAt:now,visibility:'all',likes:[],comments:[],images:[]}];
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>state,mediaTimers:false,providerUrlAllowlist:[]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  await page.goto(origin);
  const notice=page.locator('.first-notice[open]');
  assert.equal(await notice.evaluate(n=>getComputedStyle(n).animationName),'fade-in');
  await notice.locator('button').click();
  await notice.waitFor({state:'detached'});
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'本地测试',password:'MotionFixture-local-123'}});
  assert.equal(setup.status(),200);
  await page.reload();
  await page.locator('#view [data-open-chat]').first().waitFor();
  const show=async(name,arg)=>{
    await page.evaluate(({name,arg})=>Pipi.showView(name,arg),{name,arg});
    await page.locator('#view[data-route="'+name+'"]').waitFor();
  };
  const settled=()=>page.evaluate(()=>Pipi.afterOverlayBack());
  const root=page.locator('#overlay');
  const drawerClasses=['model-sheet','usage-sheet','classic-entry-sheet','contact-remark-editor','chat-background-editor','wardrobe-import-dialog','voice-confirm-card'];
  const assertExit=async(kind,duration,enter)=>{
    const result=await page.evaluate(()=>{
      const overlay=document.querySelector('#overlay'),sheet=overlay.lastElementChild;
      const name=getComputedStyle(sheet).animationName;
      const mask=overlay.querySelector(':scope > .overlay-mask,:scope > .classic-entry-backdrop');
      const backdrop=mask&&getComputedStyle(mask).animationName;
      const active=new Set(overlay.getAnimations({subtree:true}));
      Pipi.closeModal();
      const exit=el=>el.getAnimations().find(a=>a.constructor===Animation&&!active.has(a));
      const a=exit(sheet);
      return {name,backdrop,inert:sheet.inert,mask:!!mask,maskFade:!!exit(mask||overlay),
        end:a?.effect.getKeyframes().at(-1),duration:a?.effect.getTiming().duration,
        clickThrough:[sheet,overlay.querySelector('.menu-dismiss')].every(n=>!n||getComputedStyle(n).pointerEvents==='none')};
    });
    const detail=JSON.stringify({kind,...result});
    if(enter)assert.equal(result.name,enter,detail);
    assert.equal(result.inert,true,detail);
    assert.equal(result.duration,duration,detail);
    if(kind==='right'||kind==='down'){
      assert.equal(result.end.opacity,undefined,detail);
      assert.match(result.end.transform,kind==='right'?/100%, 0px, 0px/:/0px, 100%, 0px/,detail);
    }else{
      assert.equal(result.end.opacity,'0',detail);
      if(kind==='drawer'||kind==='settings')assert.match(result.end.transform,/30px/,detail);
      else assert.equal(result.end.transform,undefined,detail);
    }
    if(result.mask){assert.equal(result.maskFade,true,detail);assert.equal(result.backdrop,enter==='none'?'none':'fade-in',detail);}
    if(kind==='settings')assert.ok(result.maskFade,detail);
    if(kind==='menu')assert.ok(result.clickThrough,detail);
    await settled();
  };
  for(const skin of ['classic','moon','waterdrop']){
    await page.evaluate(async skin=>{
      PipiSkins.configure({waterdropActivated:true,moonActivated:true});await PipiSkins.select(skin);
    },skin);
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    await show('chats');
    await page.locator('#view [data-action=new-menu]').click();
    const menuAgain=await page.evaluate(()=>{
      const old=document.querySelector('#overlay > .top-menu');
      Pipi.closeModal();
      document.querySelector('#view [data-action=new-menu]').click();
      return !old.isConnected&&!!document.querySelector('#overlay > .top-menu');
    });
    assert.ok(menuAgain);
    await settled();
    await assertExit('menu',110,'fade-in');
    await show('chat',role.id);
    const bubble=page.locator('#view [data-bubble]').last();
    await bubble.scrollIntoViewIfNeeded();await bubble.dispatchEvent('contextmenu');
    await root.locator('.bubble-menu').waitFor();
    const bubbleAgain=await bubble.evaluate(el=>{
      const old=document.querySelector('#overlay > .bubble-menu');
      Pipi.closeModal();
      el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}));
      return !old.isConnected&&!!document.querySelector('#overlay > .bubble-menu');
    });
    assert.ok(bubbleAgain);
    await settled();
    await assertExit('menu',110,'fade-in');
    await page.evaluate(()=>Pipi.openPage('阅读',''));
    await assertExit('right',200,'page-enter');
    await page.evaluate(()=>{Pipi.openPage('选择','');document.querySelector('#overlay > .page-editor').classList.add('moment-selection-page');});
    await assertExit('down',200,'moment-selection-in');
    await page.evaluate(()=>Pipi.confirmDialog('确认','',()=>{}));
    await assertExit('fade',140,'fade-in');
    for(const name of drawerClasses){
      await page.evaluate(name=>{
        Pipi.openModal('抽屉','');
        const sheet=document.querySelector('#overlay > .page-editor');
        sheet.classList.add(name);
        if(name==='voice-confirm-card')sheet.classList.remove('page-editor');
        if(name==='classic-entry-sheet'||name==='voice-confirm-card'){
          const mask=document.createElement('div');
          mask.className=name==='classic-entry-sheet'?'classic-entry-backdrop':'overlay-mask';
          sheet.before(mask);
        }
      },name);
      await assertExit('drawer',160,'slide-up');
    }
    await show('moments');
    await page.locator('#view .moment-actions summary').first().click();
    await page.locator('#view [data-comment]').first().click();
    assert.equal(await page.locator('.moment-comment-bar').evaluate(n=>getComputedStyle(n).animationName),'fade-in');
    assert.equal(await page.evaluate(()=>{PipiFeatures.closeCommentBar();return !document.querySelector('.moment-comment-bar');}),true);
    await show('role-config',role.id);
    await page.locator('[data-life-category=photo]').click();
    await page.evaluate(()=>Pipi.openPage('设置',''));
    await assertExit('settings',160,'slide-up');
    await page.locator('[data-life-action=albumDay]').first().click();
    const day=page.locator('#overlay > .life-view-dialog'),image=page.locator('#overlay > .image-viewer .image-stage img[src]');
    await day.locator('[data-preview-photo]').nth(1).waitFor();
    const originals=await day.locator('[data-preview-photo] img').evaluateAll(nodes=>nodes.map(n=>n.dataset.imageOriginal));
    assert.equal(originals.length,2);
    await page.evaluate(()=>{
      window.savedHost=PipiNativeHost;
      window.PipiNativeHost={...PipiNativeHost,platform:'android',setStatusBar:(...args)=>window.barColors=args};
    });
    await day.locator('[data-preview-photo]').nth(1).click();await image.waitFor();
    assert.deepEqual(await page.evaluate(()=>window.barColors),[true,true]);
    assert.equal(await image.getAttribute('src'),originals[1]);
    assert.doesNotMatch(await root.innerHTML(),/studio lighting|life-album-caption/);
    const drag=async(x,y,dx,dy)=>{
      await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:6});await page.mouse.up();
    };
    await drag(80,350,180,0);await page.getByText('1 / 2',{exact:true}).waitFor();
    assert.equal(await image.getAttribute('src'),originals[0]);
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('.image-save').click()]);
    assert.deepEqual(await fs.readFile(await download.path()),await fs.readFile(path.join(__dirname,'../public/skins/moon/iris.webp')));
    await page.mouse.dblclick(190,350);
    assert.match(await image.evaluate(n=>n.style.transform),/scale\(2\.2\)/);
    if(skin==='classic'){
      // Use two independent touch contacts. A pinch back in must restore
      // the unzoomed image before the next vertical dismissal.
      const cdp=await page.context().newCDPSession(page);
      const pinch=(type,distance)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:distance?
        [{id:1,x:195-distance,y:350},{id:2,x:195+distance,y:350}]:[]});
      await pinch('touchStart',85);await pinch('touchMove',30);await pinch('touchEnd');
      assert.match(await image.evaluate(n=>n.style.transform),/scale\(1\)/);
      await cdp.detach();
    }
    await assertExit('fade',150,'fade-in');
    assert.deepEqual(await page.evaluate(()=>window.barColors),[false,false]);
    await day.locator('[data-preview-photo]').first().click();await image.waitFor();
    await drag(185,280,0,180);await day.waitFor();
    assert.equal(await root.locator('.image-viewer').count(),0);
    await page.evaluate(()=>{window.PipiNativeHost=window.savedHost;});
    await assertExit('drawer',160,'none');
    console.log('PASS',skin,'pages, drawers, menus, comments, image gestures, original bytes and status bar');
  }

  const watchdog=await page.evaluate(async()=>{
    const overlay=document.querySelector('#overlay');
    Pipi.openPage('暂停时间轴','');await Promise.resolve();
    const sheet=overlay.lastElementChild;
    Pipi.closeModal();
    sheet.getAnimations().forEach(a=>a.pause());
    await Pipi.afterOverlayBack();
    return !sheet.isConnected&&!history.state.overlay&&!overlay.getAnimations().length;
  });
  assert.ok(watchdog,'suspended animations are cleaned up by the watchdog');
  for(const reduce of [false,true]){
    await page.emulateMedia({reducedMotion:reduce?'reduce':'no-preference'});
    for(const name of ['schedule-wardrobe-dialog','transfer-note-dialog','rp-replace-dialog','life-crop-dialog','pipi-picker-native']){
      const result=await page.evaluate(async name=>{
        const overlay=document.querySelector('#overlay');
        Pipi.openPage('原父层','<textarea>保留的草稿</textarea>');
        const parent=overlay.lastElementChild;
        let dialog;
        if(name==='pipi-picker-native')dialog=Pipi.openPickerSheet('选择','',()=>{});
        else{
          dialog=document.createElement('dialog');dialog.className=name;parent.append(dialog);
          if(!Pipi.openChildDialog(dialog))throw Error(name);
        }
        const entry=getComputedStyle(dialog).animationName,mask=getComputedStyle(dialog,'::backdrop').animationName;
        Pipi.closeChildDialog();Pipi.closeChildDialog();
        const open=dialog.open,exit=dialog.getAnimations().find(a=>a.constructor===Animation);
        const duration=exit?.effect.getTiming().duration,frame=exit?.effect.getKeyframes().at(-1);
        await Pipi.afterOverlayBack();
        const restored=parent===overlay.lastElementChild&&!dialog.open&&!dialog.inert&&!history.state.childDialog&&history.state.overlayDepth===1;
        Pipi.closeModal(false);
        const sync=!overlay.childElementCount;
        await Pipi.afterOverlayBack();
        return {entry,mask,open,duration,frame,restored,sync};
      },name);
      const drawer=['schedule-wardrobe-dialog','pipi-picker-native'].includes(name),detail=name+JSON.stringify(result);
      assert.equal(result.entry,reduce?'none':drawer?'slide-up':'fade-in',detail);
      assert.equal(result.mask==='none',reduce,detail);
      assert.equal(result.duration,reduce?undefined:drawer?140:120,detail);
      assert.equal(result.open,!reduce,detail);
      assert.ok(result.restored&&result.sync,detail);
      if(!reduce)assert.equal('transform' in result.frame,drawer,detail);
    }
    const clean=await page.evaluate(async()=>{
      const overlay=document.querySelector('#overlay');
      const results=[];
      for(const open of [()=>Pipi.openPage('子页',''),()=>Pipi.confirmDialog('确认','',()=>{}),
        ()=>Pipi.actionSheet('',[{label:'选项'}]),()=>Pipi.openPhoto('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVQImWPomNmBFTEMLQkAhC9qQU9B+GAAAAAASUVORK5CYII=')]){
        let closed=0;
        Pipi.openModal('原弹层','',null,null,()=>closed++);
        await Promise.resolve();
        const old=overlay.lastElementChild;
        Pipi.closeModal();
        const sync=!old.isConnected;
        open();
        const next=overlay.lastElementChild;
        const clean=!old.isConnected&&closed===1&&overlay.getAnimations().length===0;
        const name=getComputedStyle(next).animationName;
        await Pipi.afterOverlayBack();
        await new Promise(resolve=>setTimeout(resolve,380));
        const kept=next?.isConnected&&next!==old&&history.state.overlayDepth===1;
        Pipi.closeModal();
        const removed=!next.isConnected;
        Pipi.closeModal(false);
        results.push({clean,kept,name,sync,removed,empty:!overlay.childElementCount});
        await Pipi.afterOverlayBack();
      }
      return results;
    });
    for(const row of clean){
      assert.ok(row.kept&&row.empty&&row.clean,JSON.stringify(row));
      assert.equal(row.sync,reduce);
      assert.equal(row.removed,reduce);
      assert.equal(row.name==='none',reduce);
    }
    console.log('PASS native dialogs, rapid replacement, sync close, reduce =',reduce);
  }
  assert.deepEqual(errors,[]);
});
