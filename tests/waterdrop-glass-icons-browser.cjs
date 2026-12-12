// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Run with Playwright on NODE_PATH or in PIPI_PLAYWRIGHT_MODULE.
// PIPI_BROWSER_EXECUTABLE optionally selects an installed Chromium.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium, webkit } = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const { createApp } = require('../server.cjs');
const state = require('../lib/state.cjs');
const activation = require('./fixtures/waterdrop-activation.cjs');

const tabs = ['chats', 'contacts', 'discover', 'me'];
const groups = {
  contacts: '.contacts .contact-tool',
  discover: '.discover .cell-icon',
  me: '.me-content .cell-icon',
  settings: '.settings-content .plain-cell',
  'engine-home': '.mh-group > .mh-row > .mh-row-copy, .mh-fold-summary > .mh-row-copy, .model-preference-group > .model-preference-row > .preference-copy',
  'engine-functions': '.fn-hub-icon'
};

async function inspect(page, route, glass) {
  const view = page.locator('#view[data-route="'+route+'"]');
  await view.waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const { overflow, rows } = await view.evaluate((root, selector) => {
    const elements = [...root.querySelectorAll(selector)].filter(el => el.clientHeight > 0);
    return {
      overflow: root.scrollWidth - root.clientWidth,
      rows: elements.map(el => {
        const style = getComputedStyle(el, '::before');
        const button = el.closest('button,summary');
        const tab = el.matches('.tab');
        const rect = button.getBoundingClientRect();
        return {
          name: button.innerText.slice(0, 20), tab, nav: button.dataset.nav,
          original: tab && getComputedStyle(el.querySelector('.icon')).visibility,
          bg: style.backgroundImage, pos: style.backgroundPosition.split(' ').map(parseFloat),
          visible: style.display !== 'none' && style.visibility === 'visible' && +style.opacity > 0,
          size: [parseFloat(style.width), parseFloat(style.height)],
          overflow: el.scrollWidth - el.clientWidth, target: Math.min(rect.width, rect.height)
        };
      })
    };
  }, ['.bottom-tabs .tab', groups[route]].filter(Boolean).join(','));
  assert.ok(overflow <= 1, route+' horizontal overflow');
  if (tabs.includes(route)) assert.equal(rows.filter(r => r.tab).length, 4, route);
  if (glass && groups[route]) assert.ok(rows.some(r => !r.tab), route+' visible list icons');
  for (const row of rows) {
    const id = route+' '+row.name;
    assert.ok(row.target >= 44 && row.overflow <= 1, id+' bounds');
    if (!glass) {
      assert.doesNotMatch(row.bg, /waterdrop-glass/, id);
      if (row.tab) assert.equal(row.original, 'visible', id);
      continue;
    }
    assert.match(row.bg, /waterdrop-glass\.svg/, id);
    assert.ok(row.visible && row.size[0] >= 20 && row.size[0] === row.size[1], id+' artwork');
    if (row.tab) {
      assert.equal(row.original, 'hidden', id);
      assert.equal(row.size[0], 24, id);
      // Eight columns in the first row. The second set contains selected icons.
      const col = tabs.indexOf(row.nav) + (row.nav === route ? 4 : 0);
      assert.ok(Math.abs(row.pos[0] - 100*col/7) < .001 && row.pos[1] === 0, id+' sprite cell');
    }
  }
}

async function exercise(page, skin, width) {
  const glass = skin === 'waterdrop';
  await page.setViewportSize({width, height:width === 320 ? 640 : 844});
  await page.evaluate(async skin => {
    await PipiSkins.select(skin);
    Pipi.showView('chats');
  }, skin);
  for (const name of tabs) {
    if (name !== 'chats') await page.locator('#view .bottom-tabs [data-nav="'+name+'"]').tap();
    await inspect(page, name, glass);
  }
  if (glass) {
    // A valid background declaration alone does not rule out a missing asset.
    const size = await page.evaluate(async () => {
      const url = getComputedStyle(document.querySelector('#view .tab'), '::before').backgroundImage;
      const image = new Image();
      image.src = url.slice(4, -1).replace(/["']/g,'');
      await image.decode();
      return [image.naturalWidth,image.naturalHeight];
    });
    assert.deepEqual(size,[192,120]);
  }
  assert.ok(await page.getByRole('button',{name:'朋友的状态',disabled:true}).isVisible());
  await page.locator('#view [data-action=settings]').tap({position:{x:26,y:24}});
  await inspect(page, 'settings', glass);
  for (const name of ['engine-home','engine-functions']) {
    await page.evaluate(() => Pipi.showView('discover'));
    await page.locator('#view [data-action="'+name+'"]').tap({position:{x:26,y:24}});
    await inspect(page, name, glass);
  }
  await page.locator('#view [data-module=memory]').first().tap({position:{x:26,y:24}});
  await page.locator('#view[data-route=engine-module]').waitFor();
}

async function run(engine, name) {
  const base = await fs.realpath(os.tmpdir());
  const dataDir = await fs.mkdtemp(path.join(base, 'pipi-glass-icons-'));
  let app, browser;
  try {
    activation.seedInstallation(dataDir);
    app = createApp({dataDir,host:'127.0.0.1',port:0,initialState:state.initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port} = await app.listen();
    const origin = 'http://127.0.0.1:'+port;
    browser = await engine.launch(name === 'chromium' ? {executablePath:process.env.PIPI_BROWSER_EXECUTABLE} : {});
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
      deviceScaleFactor:2,reducedMotion:'reduce',serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(10000);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(origin);
    await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('林夏');
    for (const field of ['password','confirmPassword']) await page.locator('[name='+field+']').fill('Glass-Local-Only-2026');
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(async code => PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})),activation.code);
    for (const width of [320,390]) for (const skin of ['waterdrop','classic']) {
      await exercise(page,skin,width);
      console.log('PASS',name,width,skin);
    }
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await app?.close();
    assert.equal(path.dirname(await fs.realpath(dataDir)),base);
    assert.match(path.basename(dataDir),/^pipi-glass-icons-[a-zA-Z0-9]{6}$/);
    await fs.rm(dataDir,{recursive:true,maxRetries:3});
  }
}
(async () => {
  for (const [name,engine] of Object.entries({chromium,webkit})) await run(engine,name);
})().catch(error => {console.error(error);process.exitCode=1});
