// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Real local app, synthetic account. Never use a reviewer's browser profile or server.
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs/promises');
const {createApp} = require('../server.cjs');
const {fixture} = require('./ui-page-audit-browser.cjs');
const activation = require('./fixtures/skin-activation.cjs');
const {capture} = require('./fixtures/skin-controls.cjs');
const output = process.env.PIPI_SKIN_AUDIT_OUT && path.join(process.env.PIPI_SKIN_AUDIT_OUT,'detail');
const engine = process.env.PIPI_TEST_ENGINE || 'chromium';
const driver = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright')[engine];

async function run() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pipi-deep-skin-'));
  let browser, app, captures = 0;
  const errors = [];
  try {
    activation.seedInstallation(dir);
    app = createApp({host:'127.0.0.1', port:0, dataDir:dir, initialState:()=>{
      const state=fixture();
      require('../lib/state.cjs').apply(state,'worldbook.save',{name:'人设关联测试',scope:'roles',roleIds:[state.roles[0].id]});
      return state;
    },
      lifePreview:true, mediaTimers:false, providerUrlAllowlist:[], waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
    const {port} = await app.listen(), origin = 'http://127.0.0.1:' + port;
    browser = await driver.launch(engine === 'chromium' ? {
      executablePath:process.env.PIPI_BROWSER_EXECUTABLE, ignoreDefaultArgs:['--hide-scrollbars']
    } : {});
    if (output) await fs.mkdir(output,{recursive:true});
    // New installation before <dialog> support (older Safari). Check actual
    // hit testing, not just whether the inputs exist under a transparent layer.
    const legacy=await browser.newContext({viewport:{width:320,height:568},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    await legacy.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const first=await legacy.newPage();
    first.on('pageerror',e=>errors.push(e.message));
    await first.addInitScript(()=>{
      const proto=Object.getPrototypeOf(document.createElement('dialog'));
      for(const key of ['showModal','close','open'])delete proto[key];
    });
    first.setDefaultTimeout(8500);
    await first.goto(origin);
    await first.locator('.first-notice[open] #dismiss-notice').waitFor();
    assert.notEqual(await first.locator('.notice-shade').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');
    await first.locator('#dismiss-notice').tap();
    await first.locator('input[name="displayName"]').tap();
    assert.ok(await first.locator('input[name="displayName"]').evaluate(el=>el===document.activeElement));
    assert.equal(await first.locator('.first-notice,.notice-shade').count(),0);
    await legacy.close();
    console.log(engine,'first setup without native dialog support passed');
    const ctx = await browser.newContext({serviceWorkers:'block', reducedMotion:'reduce', hasTouch:true});
    await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    const page = await ctx.newPage();
    page.setDefaultTimeout(8500);
    page.on('pageerror', e => errors.push(e.message));
    const setup = await page.request.post(origin+'/api/setup', {
      headers:{Origin:origin}, data:{displayName:'知夏', password:'Isolated-Surface-Only-2026'}
    });
    assert.equal(setup.status(),200);
    await page.goto(origin);
    await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(async code => PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})),activation.code);
    const show = n => page.evaluate(name => {
      Pipi.closeModal(false,true);
      Pipi.showView(name,undefined,false,true);
    }, n);
    const paint = locator => locator.evaluate(el => {
      const c = getComputedStyle(el);
      return {color:c.backgroundColor, image:c.backgroundImage, foreground:c.color};
    });
    for (const skin of ['classic','waterdrop','moon']) {
      for (const width of [320,390,1280]) {
        await page.setViewportSize({width, height:width === 320 ? 640 : 844});
        await page.evaluate(k=>PipiSkins.select(k),skin);
        await page.waitForFunction(k=>document.documentElement.dataset.skin===k,skin);
        const snapshot = async label => {
          await page.evaluate(async ()=>{
            await document.fonts.ready;
            await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));
          });
          const data = await page.evaluate(capture);
          const name = [skin,width,label].join('-');
          if (output) {
            await page.locator('main.phone-shell').screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
            await fs.writeFile(path.join(output,name+'.json'),JSON.stringify({skin,width,label,...data},null,2));
          }
          assert.deepEqual(data.bars,[],name+' visible scrollbar gutter');
          assert.deepEqual(data.images,[],name+' broken image');
          assert.equal(data.fields.some(f=>f.reasons.includes('outside')),false,name+' horizontal overflow');
          captures++;
        };
        if (width < 500) {
          // Exercise the layout with the same insets as a home indicator or a
          // navigation bar, also when switching back to a smaller inset.
          for (const route of ['chats','contacts','discover','me']) {
            await show(route);
            await page.locator('#view[data-route="'+route+'"] > .bottom-tabs').waitFor();
            const failures=await page.evaluate(async () => {
              const probe=document.querySelector('.phone-safe-probe');
              const root=document.documentElement;
              const saved=probe.style.paddingBottom, android=root.dataset.pipiAndroid;
              const failures=[];
              const shell=document.querySelector('.phone-shell');
              function checkTabs(bottom,phase){
                const edge=shell.getBoundingClientRect().bottom;
                const tabs=[...document.querySelectorAll('#view > .bottom-tabs .tab')];
                const ends=tabs.map(tab=>tab.getBoundingClientRect().bottom);
                if(tabs.length!==4 || ends.some(end=>end > edge-bottom+1))failures.push([bottom,'unsafe tab',phase,edge,ends]);
              }
              try {
                await document.fonts.ready;
                for(const [bottom,native] of [[34,false],[48,true],[16,true],[0,false]]) {
                  if(native)root.dataset.pipiAndroid='true';else delete root.dataset.pipiAndroid;
                  probe.style.paddingBottom=bottom+'px';
                  // Check the frame that applies the inset as well as the final layout.
                  // Even a 0.01 ms transition can defer tap geometry by a frame.
                  await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));
                  PipiPhoneFrame.refresh();
                  checkTabs(bottom,'refresh');
                  await new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));
                  if(shell.classList.contains('phone-desktop-preview') && bottom===0)continue;
                  if(parseFloat(getComputedStyle(shell).getPropertyValue('--safe-bottom'))!==bottom)failures.push([bottom,'incorrect inset']);
                  const edge=shell.getBoundingClientRect().bottom;
                  const dock=document.querySelector('#view > .bottom-tabs').getBoundingClientRect();
                  checkTabs(bottom,'settled');
                  if(root.dataset.skin==='waterdrop') {
                    for(const el of document.querySelectorAll('#view > .content,#view > .contact-index-rail')) {
                      if(el.getBoundingClientRect().bottom > dock.top+1)failures.push([bottom,'behind dock',el.className]);
                    }
                  } else if(Math.abs(dock.bottom-edge)>1)failures.push([bottom,'unpainted edge']);
                }
              } finally {
                probe.style.paddingBottom=saved;
                if(android===undefined)delete root.dataset.pipiAndroid;else root.dataset.pipiAndroid=android;
                PipiPhoneFrame.refresh();
              }
              return failures;
            });
            assert.deepEqual(failures,[],[skin,width,route,'bottom navigation'].join(' '));
          }
        }
        await show('me');
        const status = page.locator('#view .me-status-button');
        await snapshot('me');
        if (skin==='moon') {
          const sizes=await page.locator('#view .me-status-row button').evaluateAll(nodes=>nodes.map(el=>{
            const h=el.offsetHeight,style=getComputedStyle(el,'::before');
            return {h,visible:h-parseFloat(style.top)-parseFloat(style.bottom)};
          }));
          assert.equal(sizes.length,2);
          assert.ok(sizes.every(v=>v.h>=44&&v.visible>=24&&v.visible<=32));
          assert.ok(Math.abs(sizes[0].visible-sizes[1].visible)<=1);
        }
        await status.click();
        await page.locator('[data-status-preset=happy]').click();
        await page.locator('#status-form [name=description]').fill('午后有雨，回来记得带伞。'.repeat(3));
        await snapshot('status');
        await page.locator('[data-action=cancel-status]').click();
        await page.locator('#view[data-route=me]').waitFor();
        await show('moments');
        await page.locator('.moments-profile > .avatar[role=link][aria-label=\"查看我的资料\"]').waitFor();
        await page.locator('#view [data-action=moments-settings]').click();
        const modal=page.locator('#overlay > .moment-management-modal');
        await modal.waitFor();
        await snapshot('moments');
        if (skin!=='classic') {
          const body=await paint(modal.locator('.modal-body'));
          assert.ok(!['rgb(237, 237, 237)','rgb(255, 255, 255)'].includes(body.color)||body.image!=='none');
        }
        await modal.locator('.pipi-picker-trigger').click();
        await page.locator('#overlay > .pipi-picker-sheet .pipi-picker-handle').waitFor();
        assert.equal(await page.locator('.pipi-picker-cancel').count(),0);
        await snapshot('scope');
        await page.keyboard.press('Escape');
        await page.evaluate(()=>Pipi.afterOverlayBack());
        await modal.locator('#moment-generate').click();
        await page.locator('.moment-invite').waitFor();
        await snapshot('invite');
        // Never submit a generation request.
        await page.locator('#overlay > .page-editor .modal-close').first().click();
        await page.evaluate(()=>Pipi.showView('role-config',Pipi.getState().roles[0].id,false,true));
        await page.locator('#view [data-life-category=basic]').click();
        await page.locator('#view [data-life-field=wechatId]').waitFor();
        assert.equal(await page.locator('#view [data-life-action=worldbooks]').count(),0);
        assert.equal(await page.evaluate(()=>typeof window.PipiWorldbooks?.openRoleBinder),'undefined');
        await page.evaluate(()=>Pipi.showView('role-personas'));
        await page.locator('#view [data-rp-action=tab-mine]').click();
        await page.locator('#view [data-rp-action=detail]').first().click();
        await page.locator('#view [data-rp-action=books]').click();
        const linked=page.locator('#overlay .rp-sheet .rp-option').filter({hasText:'人设关联测试'});
        await linked.waitFor();
        assert.equal(await page.locator('#overlay .rp-option').filter({hasText:'样例测试'}).count(),0);
        await linked.click();assert.ok(await linked.locator('input').isChecked());
        await snapshot('linked-books');
        if(skin!=='classic')assert.notEqual((await paint(linked)).color,'rgb(245, 246, 248)');
        assert.equal(await page.locator('#overlay > .page-editor .modal-close:visible').count(),0);
        await page.keyboard.press('Escape');
        await page.evaluate(()=>Pipi.afterOverlayBack());
        await page.locator('#overlay .rp-sheet').waitFor({state:'detached'});
        assert.match(await page.locator('#view [data-rp-action=books]').innerText(),/未关联/);
        await page.locator('#view .back-btn').click();
        await page.locator('#view[data-route=role-personas] [data-rp-action=bind]').first().click();
        await page.locator('#overlay .rp-friend').first().waitFor();
        await snapshot('linked-friends');
        await page.keyboard.press('Escape');await page.evaluate(()=>Pipi.afterOverlayBack());
        await page.locator('#view[data-route=role-personas] .back-btn').click();
        await page.locator('#view[data-route=role-config] [data-life-category=basic]').waitFor();
        if(width===320){
          const closeViewer=async (selector,label)=>{
            const close=page.locator('#overlay > '+selector+' .modal-header .modal-close[aria-label="关闭"]');
            await close.waitFor();
            await snapshot(label);
            const rect=await close.boundingBox();
            assert.ok(rect.width>=30&&rect.height>=30&&rect.x>=-1&&rect.x+rect.width<=width+1,label+' close unreachable');
            await close.click();await page.evaluate(()=>Pipi.afterOverlayBack());
            await page.locator('#overlay > '+selector).waitFor({state:'detached'});
          };
          await page.locator('[data-life-category=schedule]').click();
          await page.locator('[data-life-action=viewTimeline]').click();
          await closeViewer('.life-view-dialog','life-view');
          await page.evaluate(()=>PipiUsage.open());
          await page.locator('[data-usage-action=info]').click();
          await closeViewer('.usage-sheet','usage-info');
        }
        await page.evaluate(()=>Pipi.showView('memories',Pipi.getState().roles[0].id,false,true));
        await page.locator('#view [data-mem-tab=migrate]').click();
        const filePick=page.locator('#lm-import-file');
        if(width===320){
          await filePick.setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{broken')});
          await page.locator('#view .lm-import-error[role=alert]').waitFor();
          await snapshot('memory-file-error');
        }
        const memories=[{original_id:'demo',content:'在公园遇见一只小猫。',persona_id:'林夏',session_id:'a'.repeat(48),metadata:{memory_type:'FACT',status:'active'}}];
        await filePick.setInputFiles({name:'memory-sample.json',mimeType:'application/json',
          buffer:Buffer.from(JSON.stringify({format:'livingmemory',schema_version:1,memories}))});
        const group=page.locator('#lm-import-exec-form .lm-scope-row');
        await page.locator('#view .lm-import-error').waitFor({state:'detached'});
        await group.waitFor();
        // Reopening can still show the previous groups while the new file is being parsed.
        await page.locator('#view [data-engine-action=lm-pick-import]:enabled').waitFor();
        assert.equal(await page.locator('#view [data-engine-action=lm-pick-import]').innerText(),'选择文件');
        assert.equal(await page.getByText(/正在解析迁移文件/).isVisible(),false);
        if(skin!=='classic')assert.notEqual((await paint(group)).color,'rgb(255, 255, 255)');
        assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        const included=group.locator('input');
        await group.click();
        assert.equal(await included.isChecked(),false);
        await group.click();
        assert.equal(await included.isChecked(),true);
        await snapshot('memory-import');
        // Leave the import unsubmitted and restore the ordinary tab.
        await page.locator('#view [data-mem-tab=cards]').click();
        await page.evaluate(()=>PipiPersonas.reset());
        await show('role-personas');
        await page.locator('#view [data-rp-action=tab-market]').click();
        const card=page.locator('#view .rp-market-card.rp-builtin');
        await card.waitFor();
        assert.equal(await card.locator('.rp-builtin-title').innerText().then(s=>s.includes('哥哥')),true);
        assert.equal(await card.locator('.rp-builtin-faces img').count(),3);
        await card.locator('img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
        await snapshot('market-builtin');
        if(skin!=='classic')assert.notEqual((await paint(card)).color,'rgb(255, 255, 255)');
        await card.locator('[data-rp-action=builtin-view]').click();
        await page.locator('#view .rp-preview-prompt').waitFor();
        assert.equal(await page.locator('#view .rp-preview-prompt').evaluate(el=>el.textContent.length),5915);
        await page.locator('#view .rp-preview img').evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
        await snapshot('market-detail');
        await page.locator('#view .back-btn').click();
        await page.locator('#view [data-rp-action=tab-mine]').click();
        // Keep the legacy empty-state check isolated from the real bundled catalog.
        await page.evaluate(()=>PipiPersonas.reset());
        const listing=origin+'/api/preset-market?scope=builtin';
        await page.route(listing,route=>route.fulfill({json:{configured:false,builtins:[]}}),{times:1});
        await page.locator('#view [data-rp-action=tab-market]').click();
        await page.locator('#view .rp-market-empty h3').waitFor();
        await snapshot('market-empty');
        if (skin!=='classic') assert.notEqual((await paint(page.locator('.rp-market-empty'))).color,'rgb(255, 255, 255)');
        await page.evaluate(()=>PipiEngine.openSettings('providers'));
        await page.locator('#view [data-provider-add]').click();
        const search=page.locator('#model-provider-search');
        await search.waitFor();
        await snapshot('providers');
        if (skin==='moon') {
          assert.notEqual((await paint(search)).color,'rgb(246, 248, 250)');
          assert.notEqual((await paint(page.locator('.provider-grid'))).color,'rgb(255, 255, 255)');
        }
        const results=page.locator('#overlay .provider-choice:visible');
        const all=await results.count();
        assert.equal(all,12);
        await search.fill('不存在的测试项');
        await page.locator('.provider-empty').waitFor();
        assert.equal(await results.count(),0);
        await snapshot('search-empty');
        await search.fill('  Gemini  ');
        assert.equal(await results.count(),2);
        await search.fill('');
        assert.equal(await results.count(),all);
        await results.first().click();
        const row=page.locator('#view .inline-provider-models .search-wrap').first();
        await row.waitFor();
        if(skin==='moon')assert.notEqual((await paint(row)).color,'rgb(255, 255, 255)');
        await snapshot('model-row');
        await page.evaluate(()=>PipiModels.reset());
        await show('chats');
      }
    }
    // A saved Chats checkpoint used to replace this isolated entry point.
    const workbench=await ctx.newPage();
    workbench.on('pageerror',e=>errors.push(e.message));
    await workbench.goto(origin+'/life-preview.html');
    await workbench.locator('#view[data-route=life-workbench] [data-life-category]').first().waitFor({timeout:8500});
    await workbench.close();
    assert.deepEqual(errors,[]);
    console.log(engine, captures, 'real page and child surface checks passed');
  } finally {
    await browser?.close();
    await app?.close();
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
