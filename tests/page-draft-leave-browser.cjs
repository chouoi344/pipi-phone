// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Run with Playwright on NODE_PATH. Optional PIPI_NAV_OUT stores traces and screenshots.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const pw = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../server.cjs');
const S = require('../lib/state.cjs');
const activation = require('./fixtures/skin-activation.cjs');

function seed() {
  const state = S.initial();
  S.apply(state, 'role.save', {name:'返回验收好友', outreachEnabled:false, momentsAutoEnabled:false, voiceMode:'off'});
  S.message(state, state.roles[0], 'user', '仅用于检查返回路径');
  state.settings.ai.sources = [
    {id:'ds', name:'DeepSeek', template:'deepseek', baseUrl:'http://127.0.0.1:1/ds', kinds:['chat'], key:''},
    {id:'second', name:'另一个服务商', baseUrl:'http://127.0.0.1:1/second', kinds:['chat','tts'], key:''}
  ];
  for (let i=0; i<18; i++) state.settings.ai.sources.push({
    id:'image-'+i, name:'图像服务 '+i, baseUrl:'http://127.0.0.1:1/second', kinds:['image'], key:''
  });
  return state;
}

async function run(engine) {
  const temp = await fs.realpath(os.tmpdir()), dir = await fs.mkdtemp(path.join(temp, 'pipi-provider-nav-'));
  const out = process.env.PIPI_NAV_OUT && path.join(process.env.PIPI_NAV_OUT, engine);
  const report = {engine, steps:[], errors:[], reads:[], writes:[]};
  let app, browser, page;
  try {
    if (out) await fs.mkdir(out, {recursive:true});
    activation.seedInstallation(dir);
    app = createApp({host:'127.0.0.1', port:0, dataDir:dir, initialState:seed, mediaTimers:false,
      providerUrlAllowlist:['http://127.0.0.1:1/ds','http://127.0.0.1:1/second'], waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
    const {port} = await app.listen(), origin = 'http://127.0.0.1:' + port;
    browser = await pw[engine].launch(engine === 'chromium' ? {executablePath:process.env.PIPI_BROWSER_EXECUTABLE} : {});
    report.browser = browser.version();
    const ctx = await browser.newContext({...pw.devices[engine === 'webkit' ? 'iPhone 13' : 'Pixel 7'],
      viewport:{width:390,height:844}, deviceScaleFactor:1, serviceWorkers:'block'});
    await ctx.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
    page = await ctx.newPage();
    page.setDefaultTimeout(7000);
    page.on('pageerror', e => report.errors.push(e.message));
    page.on('request', req => {
      const url = new URL(req.url());
      if (req.method() === 'POST' && url.pathname.startsWith('/api/engine/models/')) {
        if (url.pathname === '/api/engine/models/metadata') report.reads.push(url.pathname);
        else report.writes.push(url.pathname);
      }
    });
    const setup = await page.request.post(origin+'/api/setup', {
      headers:{Origin:origin}, data:{displayName:'返回验收', password:'Isolated-Nav-Only-2026'}
    });
    assert.equal(setup.status(), 200);
    await page.goto(origin);
    const tap = selector => page.locator(selector).tap();
    const route = name => page.locator('#view[data-route="'+name+'"]').waitFor();
    const settle = async () => {
      await page.evaluate(() => Pipi.afterOverlayBack());
      await page.waitForFunction(() => !document.querySelector('.view-stack-sliding,.view-stack-dragging'));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    const check = async (step, expected, shot = false) => {
      await settle();
      const actual = await page.evaluate(() => {
        const view = document.querySelector('#view'), entry = history.state;
        return {route:view.dataset.route, history:entry.route.name, stack:entry.stack.map(r => r.name),
          depth:entry.overlayDepth || 0, prompt:document.querySelector('#alert-title')?.textContent || '',
          expanded:view.querySelector('[data-provider-form]')?.dataset.providerForm || '',
          category:view.querySelector('[data-model-category][aria-pressed=true]')?.dataset.modelCategory || '',
          dirty:PipiModels.hasUnsavedDraft(), scroll:view.querySelector('.content')?.scrollTop};
      });
      if (shot && out) await page.screenshot({path:path.join(out, step+'.png')});
      report.steps.push({step, expected, actual});
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(actual[key], value, step + ' / ' + key);
      assert.equal(actual.history, actual.route, step + ' must agree with browser history');
      return actual;
    };
    await route('chats');
    await page.evaluate(async code => PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})), activation.code);
    report.skin = await page.evaluate(() => PipiSkins.isUnlocked('moon') ? 'moon' : 'waterdrop');
    await page.evaluate(skin => PipiSkins.select(skin), report.skin);
    await tap('#view [data-nav=discover]');
    await tap('#view [data-action=engine-home]');
    const openProviders = () => tap('#view [data-engine-action=models]');
    const openDeepSeek = () => tap('#view [data-provider-toggle=ds]');
    const name = page.locator('#view [data-provider-form=ds] [name=name]');
    const key = page.locator('#view [data-provider-form=ds] [name=key]');
    const alert = page.locator('#overlay > .alert-dialog');
    const resume = () => alert.locator('[data-close]').tap();
    const discard = () => alert.locator('#alert-confirm').tap();
    const header = () => tap('#view [data-action=back]');
    const browserBack = () => page.goBack();
    const native = () => page.evaluate(() => PipiPageState.back('commit'));
    const gesture = () => page.evaluate(() => {
      PipiPageState.back('start'); PipiPageState.back('progress', 0.64); PipiPageState.back('commit');
    });
    const list = {route:'providers', stack:['discover','engine-home'], depth:0, expanded:'', category:'chat', dirty:false};
    const edited = {...list, expanded:'ds', dirty:true};
    const prompt = {...edited, depth:1, prompt:'有未保存的修改'};
    const home = {route:'engine-home', stack:['discover'], depth:0};
    await openProviders();
    await route('providers');
    await page.locator('#view [data-provider-toggle=ds]').waitFor();
    await check('list', list);
    await openDeepSeek();
    await key.fill('LOCAL-TEST-ONLY');
    await page.locator('#view .content').evaluate(el => {el.scrollTop=143;});
    const initial = await check('edited', edited);
    assert.ok(initial.scroll > 0, 'test a scrolled card');
    for (const [label, back] of Object.entries({header, browserBack, native, gesture})) {
      await back();
      await alert.waitFor();
      await check(label+'-prompt', prompt, label === 'header');
      await resume();
      await check(label+'-resume', {...edited, scroll:initial.scroll});
      assert.equal(await key.inputValue(), 'LOCAL-TEST-ONLY');
    }
    await header();
    await discard();
    await page.waitForFunction(() => !document.querySelector('#view [data-provider-form]'));
    await check('header-discard', list, true);
    await header();
    await route('engine-home');
    await check('header-parent', home);
    // Discard from every entry point. Android calls the page-state bridge.
    // Chromium also receives a sequence of native touch events at the left edge.
    const methods = {browserBack, native, gesture};
    if (engine === 'chromium') {
      const cdp = await ctx.newCDPSession(page);
      methods.edgeSwipe = async () => {
        for (const x of [5,40,105,212]) await cdp.send('Input.dispatchTouchEvent', {
          type:x===5?'touchStart':'touchMove', touchPoints:[{x,y:295}]
        });
        await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
      };
    }
    for (const [label,back] of Object.entries(methods)) {
      await openProviders();
      await openDeepSeek();
      assert.equal(await key.inputValue(), '', 'discarded key must not reappear');
      await name.fill('撤销前');
      await back();
      await alert.waitFor();
      await check(label+'-leave', prompt);
      await discard();
      await check(label+'-discard', list);
      await back();
      await route('engine-home');
      await check(label+'-parent', home);
    }

    await openProviders();
    await openDeepSeek();
    assert.equal(await name.inputValue(), 'DeepSeek');
    await browserBack();
    await check('clean-back', list);
    await openDeepSeek();
    await key.fill('LOCAL-TEST-ONLY');
    await tap('#view [data-provider-manual]');
    await check('child-dialog', {...edited,depth:1});
    await native();
    await check('child-closed', edited);
    assert.equal(await key.inputValue(), 'LOCAL-TEST-ONLY');
    const preview = await page.evaluate(() => {
      PipiPageState.back('start',0,'right');
      PipiPageState.back('progress',0.42,'right');
      const target=document.querySelector('.view-stack-dragging'), ok = target?.hasAttribute('data-provider-card');
      PipiPageState.back('cancel');
      return ok;
    });
    assert.equal(preview, true, 'swipe must not expose model settings underneath the provider');
    await check('cancel-gesture', edited);
    await header();
    await browserBack();
    await check('cancel-via-history', edited);
    await browserBack();
    await page.keyboard.press('Escape');
    await check('cancel-via-escape', edited);
    await header();
    await page.touchscreen.tap(18,100);
    await check('cancel-via-mask', edited);
    await page.evaluate(() => { Pipi.goBack(); Pipi.goBack(); });
    await check('double-back', edited);

    // A second card can have its own draft. Discarding one must keep the other.
    const second = () => tap('#view [data-provider-toggle=second]');
    const otherName = page.locator('#view [data-provider-form=second] [name=name]');
    await second();
    await native();
    await check('clean-card-with-hidden-draft', {...list,dirty:true});
    await second();
    await otherName.fill('另一张卡片的内容');
    await openDeepSeek();
    await header();
    await discard();
    await check('keep-unrelated', {...list,dirty:true});
    await second();
    assert.equal(await otherName.inputValue(), '另一张卡片的内容');
    await tap('#view [data-model-category=tts]');
    await second();
    await otherName.fill('仅语音分类的草稿');
    await browserBack();
    await discard();
    await check('keep-category', {...list,category:'tts',dirty:true});
    await tap('#view [data-model-category=chat]');
    await second();
    assert.equal(await otherName.inputValue(), '另一张卡片的内容');
    await second();
    await header();
    await resume();
    await check('list-resume', {...list,dirty:true});
    await browserBack();
    await discard();
    await route('engine-home');
    await check('list-discard', {...home,dirty:false});

    // Returning from far down a long configuration should reveal its parent row.
    await openProviders();
    await tap('#view [data-model-category=image]');
    const longRow = page.locator('#view [data-provider-toggle=image-5]');
    await longRow.tap();
    await page.locator('#view [data-provider-form=image-5] [name=name]').fill('取消变更');
    await page.locator('#view .content').evaluate(el => {el.scrollTop = el.scrollHeight;});
    await browserBack();
    await discard();
    await check('long-list', {...list,category:'image'}, true);
    const rowBox = await longRow.boundingBox();
    assert.ok(rowBox.y >= 0 && rowBox.y + rowBox.height <= 844, 'the parent row should stay in view');
    await tap('#view [data-model-category=chat]');
    await browserBack();
    await route('engine-home');

    // New, unsaved providers disappear on discard. The parent list stays put.
    await openProviders();
    await tap('#view [data-provider-add]');
    await tap('#overlay [data-template=deepseek]');
    await settle();
    assert.equal(await page.locator('#view [data-provider-toggle]').count(), 3);
    await browserBack();
    await discard();
    await check('new-provider-discard', list, true);
    assert.equal(await page.locator('#view [data-provider-toggle]').count(), 2);
    await browserBack();
    await route('engine-home');
    await browserBack();
    await route('discover');
    await check('root', {route:'discover',depth:0,stack:[]});

    // Enter via a real chat guide. The second Back goes to this chat.
    await tap('#view [data-nav=chats]');
    await page.locator('#view [data-open-chat]').first().tap();
    await route('chat');
    const chatId = await page.evaluate(() => history.state.route.arg);
    await tap('#view [data-action=configure-chat-model]');
    await openDeepSeek();
    await key.fill('LOCAL-TEST-ONLY');
    await native();
    await discard();
    await check('chat-discard', {...list,stack:['chats','chat']});
    await browserBack();
    await route('chat');
    await check('chat-return', {route:'chat',stack:['chats'],depth:0});
    assert.equal(await page.evaluate(() => history.state.route.arg), chatId);
    await tap('#view [data-action=configure-chat-model]');
    await openDeepSeek();
    await page.evaluate(() => Pipi.finishChatModelGuide());
    await route('chat');
    await check('chat-guide-completed', {route:'chat',stack:['chats'],depth:0});
    assert.equal(await page.evaluate(() => history.state.route.arg), chatId);
    assert.deepEqual(report.writes, []);
    assert.deepEqual(report.errors, []);
    report.passed = true;
  } catch (err) {
    report.passed = false;
    report.failure = err.message;
    if (out && page) await page.screenshot({path:path.join(out,'failure.png')}).catch(() => {});
    throw err;
  } finally {
    if (out) await fs.writeFile(path.join(out, 'result.json'), JSON.stringify(report,null,2));
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(dir), temp);
    assert.match(path.basename(dir), /^pipi-provider-nav-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
  console.log('PASS', engine, report.steps.length, 'provider navigation checks');
}
(async () => {
  for (const engine of process.argv.length > 2 ? process.argv.slice(2) : ['chromium','webkit']) {
    try { await run(engine); } catch (err) { console.error(engine, err); process.exitCode=1; }
  }
})();
