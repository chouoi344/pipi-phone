// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const {chromium} = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../server.cjs');
const {fixture} = require('./ui-page-audit-browser.cjs');
const S = require('../lib/state.cjs');
const shots = process.env.PIPI_UI_SHOTS;

test('公共界面 · 真实页面与隔离数据，三皮肤两种手机尺寸', async t => {
  const dir = await fs.mkdtemp(path.join(process.env.PIPI_VALIDATION_DIR || os.tmpdir(), 'shared-ui-'));
  const errors = [];
  let app, browser;
  t.after(async () => {
    try { await browser?.close(); } finally {
      try { await app?.close(); } finally {
        await fs.rm(dir, {recursive:true, maxRetries:3});
        await assert.rejects(fs.access(dir), {code:'ENOENT'});
        console.log('removed',dir);
      }
    }
  });
  t.mock.method(globalThis,'fetch',async () => ({ok:false}));
  t.mock.method(require('../lib/providers.cjs'),'request',async () => {
    errors.push('unexpected provider call');
    throw Error('unexpected provider call');
  });
  const seed = fixture(), role = seed.roles[0];
  const image = 'data:image/png;base64,'+(await require('sharp')({
    create:{width:164,height:160,channels:3,background:'#739f90'}
  }).png().toBuffer()).toString('base64');
  role.rolePersonaId = seed.rolePersonas[0].id;
  role.stickers = [{id:'test-sticker',name:'贴纸',image}];
  S.message(seed,role,'assistant','小夏在书店。','text');
  S.message(seed,role,'assistant','[语音]','voice',{meta:{duration:3}});
  app = createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>structuredClone(seed),
    mediaTimers:false,resetPassword:false,providerUrlAllowlist:[],fcm:{credentialFile:''},updates:{updateDir:''}});
  const origin = 'http://127.0.0.1:'+(await app.listen()).port;
  browser = await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  if(shots) await fs.mkdir(shots,{recursive:true});
  const context = await browser.newContext({isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  await context.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  await context.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/engine/voices' && req.postDataJSON().voiceType==='all'){
      return route.fulfill({json:{voices:[{voice_id:'a',name:'海风'},{voice_id:'b',name:'清晨'}]}});
    }
    if(/^\/api\/(chat$|voice\/transcribe|engine\/(voices|models\/test))/.test(url.pathname)){
      errors.push(url.pathname);return route.abort();
    }
    if(url.pathname==='/api/engine/life/album'){
      const month='2026-05', date=month+'-04';
      const revision=await page.evaluate(()=>Pipi.getState().revision);
      return route.fulfill({json:{revision,total:1,page:1,pages:1,month,months:[{month,count:1}],
        items:url.searchParams.has('day')?[{image,id:'photo',brief:'Portrait by the sea, golden hour, detailed face'}]:[{date,count:1,covers:[image]}]}});
    }
    if(url.pathname==='/api/engine/life' && req.method()==='GET'){
      const response=await route.fetch(),json=await response.json();
      json.schedule.wardrobe=[{id:'spring',category:'外出',description:'春季风衣',seasons:['春','秋']}];
      return route.fulfill({response,json});
    }
    if(url.pathname==='/api/engine/usage'){
      const response=await route.fetch(),json=await response.json();
      json.logs.items=[{purpose:'chat',at:Date.now(),success:true,model:'示例对话模型',durationMs:400}];
      return route.fulfill({response,json});
    }
    return route.continue();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror',err=>{if(!errors.length)console.error(err.stack);errors.push(err.message);});
  const loc=s=>page.locator(s).first(), wait=s=>loc(s).waitFor(), tap=s=>loc(s).tap();
  const idle=()=>page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  });
  const close=async()=>{
    await page.evaluate(()=>Pipi.closeModal());
    await page.evaluate(()=>Pipi.afterOverlayBack());
    await page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);
  };
  const show=async(name,arg)=>{
    await page.evaluate(([n,a])=>Pipi.showView(n,a,false,true),[name,arg]);
    await wait('#view[data-route="'+name+'"]');
  };
  const skinOf=async skin=>{
    if(!await page.locator('#ui-stable').count()) await page.evaluate(()=>{
      const style=document.createElement('style');
      style.id='ui-stable';
      style.textContent='*,*::before,*::after{transition:none!important}';
      document.head.append(style);
    });
    await page.evaluate(async k=>{
      PipiSkins.configure({waterdropActivated:true,moonActivated:true});
      await PipiSkins.select(k);
    },skin);
    await page.waitForFunction(k=>document.documentElement.dataset.skin===k,skin);
    await idle();
  };
  const matrix=['waterdrop','moon','classic'].flatMap(skin=>[[360,800],[390,844]].map(([width,height])=>({skin,width,height})));
  let key;
  const shot=async(name,s)=>{
    if(s)await loc(s).scrollIntoViewIfNeeded();
    await idle();
    if(shots)await page.screenshot({path:path.join(shots,key+'-'+name+'.png'),animations:'disabled'});
  };
  const paint=(s,pseudo)=>loc(s).evaluate((el,p)=>{
    const c=getComputedStyle(el,p),b=el.getBoundingClientRect();
    return {color:c.color,bg:c.backgroundColor,image:c.backgroundImage,filter:c.backdropFilter,
      radius:c.borderTopLeftRadius,shadow:c.boxShadow,x:b.x,y:b.y,w:b.width,h:b.height,bottom:b.bottom};
  },pseudo);
  const ink=async(s,pseudo)=>{
    await wait(s);
    if(key.startsWith('waterdrop'))assert.equal((await paint(s,pseudo)).color,'rgb(20, 47, 49)',s);
  };
  const auth=async name=>{
    await page.goto(origin);
    await wait('#auth-form');
    for(const {skin,width,height} of matrix){
      key=skin+'-'+width;
      await page.setViewportSize({width,height});
      await skinOf(skin);
      await ink('#auth-form [name=password]','::placeholder');
      await ink('.auth-bottom');
      if(name==='login')await ink('.auth-subtitle');
      await shot(name);
    }
  };
  await auth('setup');
  const setup=await context.request.post(origin+'/api/setup',{headers:{Origin:origin},
    data:{displayName:'隔离验收',password:'Test-UI-fixture-91'}});
  assert.equal(setup.status(),200);
  const cookies=await context.cookies();
  await context.clearCookies();
  await auth('login');
  await context.addCookies(cookies);
  for(const {skin,width,height} of matrix){
    key=skin+'-'+width;
    console.log(key);
    await page.setViewportSize({width,height});
    await page.goto(origin);
    await wait('#view[data-route] .topbar');
    await skinOf(skin);
    const water=skin==='waterdrop';
    const center=async selector=>{
      const b=await paint(selector);
      assert.ok(Math.abs(b.y+b.h/2-height/2)<3 && Math.abs(b.x+b.w/2-width/2)<3,selector+JSON.stringify(b));
    };
    const bottom=async selector=>{
      const b=await paint(selector);
      assert.ok(b.y>50 && Math.abs(b.bottom-height)<2 && b.w===width,selector+JSON.stringify(b));
      if(water)assert.match(b.filter,/blur/);
    };
    const checkList=async()=>{
      const rows=await page.locator('#overlay .sheet-actions > .sheet-action').evaluateAll(els=>els.map(el=>{
        const c=getComputedStyle(el),b=el.getBoundingClientRect();
        return [b.top,b.bottom,c.fontWeight,c.borderTopLeftRadius,c.borderBottomLeftRadius];
      }));
      assert.ok(rows.length>1);
      for(const [i,row] of rows.entries()){
        if(i)assert.equal(row[0],rows[i-1][1]);
        assert.equal(row[2],rows[0][2]);
        if(water)assert.deepEqual(row.slice(3),['0px',i===rows.length-1?'24px':'0px']);
      }
    };
    const avatars=async (n,name='avatar'+n)=>{
      await wait('#overlay .rp-friend > .avatar');
      const sizes=await page.locator('#overlay .rp-friend > .avatar').evaluateAll(els=>els.map(el=>[el.offsetWidth,el.offsetHeight]));
      for(const size of sizes)assert.deepEqual(size,[n,n]);
      await shot(name);
      await close();
    };
    await show('worldbooks');
    await tap('#view [data-wb-action=create-book]');
    await tap('#overlay [data-scope=roles]');
    await avatars(36);
    await tap('#view [data-wb-action=open-book]');
    await tap('#view [data-wb-action=edit-scope]');
    await tap('#overlay [data-scope=roles]');
    await avatars(36,'edit-scope');
    await show('role-personas');
    const cmd=a=>tap('#view [data-rp-action="'+a+'"]');
    await cmd('bind');
    await avatars(40);
    await cmd('detail');
    await cmd('write');
    await wait('.rp-writer');
    await shot('writer');
    const writer=await paint('.rp-writer'),body=await paint('.rp-writer .modal-body');
    assert.equal(writer.h,height);
    if(skin==='classic')assert.equal(writer.bg,'rgb(255, 255, 255)');
    else {
      assert.match(writer.image,skin==='moon'?/iris|moon/:/waterdrop-sakura/);
      assert.match(writer.bg,/^rgb\(/);
    }
    if(water){
      assert.ok(body.x>0 && body.w<width && parseFloat(body.radius)>12);
      assert.match(body.filter,/blur/);
      assert.match(body.image,/gradient/);
    }
    await close();
    await page.evaluate(()=>{
      const state=Pipi.getState();
      state.voiceAvailability.modelReady=true;
      state.settings.ai.assign.tts='fixture-only';
    });
    await tap('#view [data-tab=voice]');
    await cmd('voice');
    await wait('#overlay [name=voice][value=a]');
    await shot('voice');
    const voice=()=>paint('#overlay .rp-sheet');
    const before=await voice();
    assert.ok(before.y>height*.3);
    assert.doesNotMatch(await page.locator('#overlay .rp-sheet').innerText(),/试听/);
    await tap('#overlay [value=a]');
    await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(await page.locator('#overlay .rp-sheet').count(),0);
    await cmd('save');
    await wait('.sheet-actions');
    await shot('save');
    await checkList();
    await close();
    await page.evaluate(()=>Pipi.actionSheet('操作',[{label:'选项',run:()=>{}},{label:'取消',cancel:true}]));
    const cancel='#overlay .sheet-action[data-action-cancel]';
    await wait(cancel);
    if(water)assert.equal((await paint(cancel)).radius,'999px');
    await tap(cancel);
    await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(await page.locator('#overlay .sheet-actions').count(),0);
    await page.reload();
    await wait('#view[data-route] .topbar');
    await skinOf(skin);
    await page.evaluate(()=>PipiEngine.refreshConfig());
    for(const module of ['voice','schedule','outreach']){
      await show('engine-module',module);
      const save='#view .fn-save-wrap .primary-btn,#view .pt-voice-form .primary';
      await wait(save);
      await shot('disabled-'+module,save);
      assert.ok(await loc(save).isDisabled(),module);
      const disabled=await paint(save);
      const enabled=await loc(save).evaluate(el=>{
        const copy=el.cloneNode(true);
        copy.disabled=false;
        el.after(copy);
        const fill=getComputedStyle(copy).background;
        copy.remove();
        return fill!==getComputedStyle(el).background;
      });
      if(skin!=='moon')assert.ok(enabled,'enabled and disabled fills must differ: '+module);
      if(skin==='classic')assert.equal(disabled.bg,'rgb(224, 237, 229)');
      if(water)assert.equal(disabled.bg,'rgba(214, 231, 230, 0.64)');
      if(skin!=='moon')assert.equal(disabled.shadow,'none');
    }
    await show('role-config',role.id);
    const category=name=>tap('#view [data-life-category='+name+']');
    const life=action=>tap('#view [data-life-action='+action+']');
    const sheet=async(name,child)=>{
      await wait(child);
      await shot(name);
      await bottom('#overlay > .life-view-dialog');
      const handle=await paint('.life-view-dialog .modal-header','::before');
      assert.notEqual(handle.bg,'rgba(0, 0, 0, 0)');
      if(water)assert.ok((await paint('.life-view-dialog .modal-close')).x>width*.75);
    };
    const mask=async()=>{
      await page.touchscreen.tap(15,30);
      await loc('#overlay > .life-view-dialog').waitFor({state:'detached'});
      await page.evaluate(()=>Pipi.afterOverlayBack());
    };
    await category('photo');
    await life('albumMonths');
    await sheet('month','[data-album-month]');
    await mask();
    await life('albumDay');
    await sheet('day','[data-preview-photo]');
    const daySheet=await loc('#overlay > .life-view-dialog').elementHandle();
    const albumBefore=await daySheet.evaluate(node=>[node.parentElement.className,node.getBoundingClientRect().top,node.querySelector('.modal-body').scrollTop]);
    await tap('[data-preview-photo]');
    await wait('#overlay > .image-viewer .image-stage img[src]');
    assert.equal(await loc('.image-viewer .image-stage img').getAttribute('src'),image);
    assert.equal(await loc('#overlay').evaluate(el=>el.matches('.has-overlay-mask,.has-settings-editor')),false);
    assert.doesNotMatch(await loc('#overlay').innerHTML(),/Portrait by the sea|golden hour|detailed face|life-album-caption/);
    await shot('large');
    await tap('.lightbox-close');
    await loc('.image-viewer').waitFor({state:'detached'});
    await page.evaluate(()=>Pipi.afterOverlayBack());
    assert.equal(await daySheet.evaluate(node=>node.matches('#overlay > .life-view-dialog')),true);
    assert.deepEqual(await daySheet.evaluate(node=>[node.parentElement.className,node.getBoundingClientRect().top,node.querySelector('.modal-body').scrollTop]),albumBefore);
    await wait('#overlay > .life-view-dialog [data-preview-photo]');
    await mask();
    await category('schedule');
    await life('viewTimeline');
    await sheet('timeline','.life-view-dialog');
    await mask();
    await category('wardrobe');
    await life('wardrobeSeason');
    await sheet('filter','[data-wardrobe-season]');
    await mask();
    await life('wardrobeAdd');
    const season='.schedule-seasons input';
    await wait(season);
    await bottom('.schedule-wardrobe-dialog');
    if(water)assert.notEqual((await paint('.schedule-wardrobe-form header','::before')).bg,'rgba(0, 0, 0, 0)');
    await tap(season);
    await shot('outfit');
    const off=await paint(season),on=await paint(season+':checked');
    assert.notEqual(off.bg,on.bg);
    assert.equal(off.image,'none');
    assert.match(on.image,/url/);
    if(water)assert.equal(on.bg,'rgb(32, 99, 83)');
    await tap('[data-wardrobe-cancel]');
    await life('wardrobeEdit');
    await wait(season);
    assert.equal(await page.locator(season+':checked').count(),2);
    await shot('edit');
    await page.touchscreen.tap(16,30);
    await loc('.schedule-wardrobe-dialog').waitFor({state:'detached'});
    await category('stickers');
    await tap('#view [data-role-sticker]');
    await sheet('sticker','.life-sticker-preview');
    await mask();
    await tap('#view [data-role-stickers-edit]');
    await tap('#view [data-role-sticker]');
    await wait('.alert-dialog');
    await shot('danger');
    await center('.alert-dialog');
    assert.equal(await loc('.alert-actions [data-close]').innerText(),'取消');
    await tap('.alert-actions [data-close]');
    await category('moments');
    await page.getByText('还没有发布朋友圈',{exact:true}).waitFor();
    await ink('.life-moment-empty');
    await shot('moments','.life-moment-empty');
    await show('global-search');
    await loc('#list-search').fill('小夏');
    await ink('#view .global-search-results h3');
    await ink('#view .search-result time');
    await shot('search');
    await show('chat',role.id);
    // Missing voice model is reported locally before any ASR request.
    const bubble=loc('#view .voice-body [data-bubble]');
    await bubble.scrollIntoViewIfNeeded();
    await bubble.dispatchEvent('contextmenu');
    await page.getByRole('menuitem',{name:'转文字'}).tap();
    await ink('.transcript-error');
    await shot('transcript','.transcript-error');
    if(water){
      await page.evaluate(()=>{
        const view=document.querySelector('#view');
        view.classList.add('has-custom-wallpaper');
        view.dataset.wallpaperTone='dark';
        view.style.background='#142337';
      });
      assert.equal((await paint('.transcript-error')).color,'rgb(241, 252, 250)');
      await shot('dark');
    }
    await page.evaluate(()=>PipiUsage.open());
    await tap('#usage-log-tab');
    for(const s of ['.usage-log-count','.usage-log-model','.usage-log-title time'])await ink(s);
    await shot('logs');
    for(const filter of ['status','purpose']){
      for(const i of [0,1]){
        await tap('[data-usage-action='+filter+']');
        await wait('.sheet-actions');
        await shot(filter+i);
        await checkList();
        const checked='#overlay .sheet-action[aria-pressed=true]';
        assert.equal(await page.locator(checked).count(),1);
        assert.equal(await loc(checked).getAttribute('data-sheet'),String(i));
        assert.ok(await loc(checked+' .icon').isVisible());
        const mark=await paint(checked+' .icon');
        assert.equal(mark.bg,'rgb(8, 124, 80)');
        assert.ok(mark.w>=16 && mark.h>=16);
        assert.match(await loc(checked+' .icon').evaluate(el=>getComputedStyle(el).maskImage),/done-filled/);
        if(!i)await tap('#overlay [data-sheet="1"]');
        else await close();
        await page.evaluate(()=>Pipi.afterOverlayBack());
      }
    }
    assert.deepEqual(errors,[]);
  }
});
