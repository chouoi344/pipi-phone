/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium, webkit} = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../server.cjs');
const S = require('../lib/state.cjs');
const activation = require('./fixtures/skin-activation.cjs');

async function main() {
  const output = process.env.PIPI_STEP4_OUTPUT || path.join(os.tmpdir(), 'pipi-step4-ui');
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pipi-step4-ui-data-'));
  await fs.mkdir(output, {recursive: true});
  activation.seedInstallation(dataDir);
  const initial = S.initial();
  S.apply(initial, 'role.save', {name: '界面验收好友'});
  const role = initial.roles[0].id;
  const app = createApp({dataDir, host: '127.0.0.1', port: 0, initialState: () => initial,
    mediaTimers: false, requireSetupToken: false, waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
  let browser;
  const results = [];
  try {
    await app.listen();
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    browser = process.argv.includes('--webkit') ? await webkit.launch() : await chromium.launch({channel: 'chrome'});
    for (const width of [390, 1280]) for (const skin of ['classic', 'waterdrop', 'moon']) {
      const context = await browser.newContext({viewport: {width, height: 844}, reducedMotion: 'reduce', serviceWorkers: 'block'});
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin);
      if (await page.locator('#dismiss-notice').count()) await page.locator('#dismiss-notice').click();
      const form = page.locator('#auth-form');
      await form.waitFor();
      if (await form.locator('[name=displayName]').count()) {
        await form.locator('[name=displayName]').fill('界面验收');
        await form.locator('[name=confirmPassword]').fill('Isolated-UI-Controls-2026');
      }
      await form.locator('[name=password]').fill('Isolated-UI-Controls-2026');
      const primary = await form.locator('[type=submit]').evaluate(el => ({
        height: getComputedStyle(el).minHeight, size: getComputedStyle(el).fontSize
      }));
      assert.deepEqual(primary, {height: '48px', size: '16px'});
      await form.locator('[type=submit]').click();
      await page.locator('#view[data-route=chats]').waitFor();
      const status = await (await context.request.get(origin + '/api/status')).json();
      await context.request.post(origin + '/api/appearance/waterdrop', {
        headers: {Origin: origin, 'X-CSRF-Token': status.csrfToken}, data: {code: activation.code}
      });
      await page.evaluate(async skin => {PipiSkins.configure({waterdropActivated:true,moonActivated:true}); await PipiSkins.select(skin);}, skin);
      assert.equal(await page.locator('html').getAttribute('data-skin'), skin);
      const row = await page.locator('#view .conversation').first().evaluate(el => ({
        height: el.getBoundingClientRect().height, avatar: el.querySelector('.avatar').getBoundingClientRect().width,
        preview: getComputedStyle(el.querySelector('.conversation-preview')).fontSize
      }));
      assert.deepEqual(row, skin === 'moon'
        ? {height: 74, avatar: 43, preview: '13.5px'}
        : {height: 68, avatar: 48, preview: '13.5px'});
      const shellWidth = await page.locator('.phone-shell').evaluate(el => el.getBoundingClientRect().width);
      assert.ok(width === 390 ? shellWidth === width : shellWidth <= 430);
      const routes = ['ledger', 'wallet', 'services', 'favorites', 'moments',
        'settings', 'providers', 'engine-usage', 'storage', 'account-security',
        'role-config', 'memories', 'role-schedule', 'stickers'];
      for (const route of routes) {
        await page.evaluate(({route, role}) => Pipi.showView(route, ['role-config','memories','role-schedule'].includes(route) ? role : undefined, false, true), {route,role});
        const view = page.locator('#view[data-route="' + route + '"]');
        await view.waitFor();
        if (route === 'providers') {
          const categories = await view.locator('[data-model-category]').evaluateAll(items => items.map(el => el.dataset.modelCategory));
          assert.deepEqual(categories, ['chat', 'stt', 'tts', 'image', 'embedding', 'rerank']);
        }
        if (route === 'storage') {
          // Waterdrop uses a gradient. Compare both layers to the skin's current
          // surface, including the reduced-transparency variant.
          const fill = await view.locator('.storage-group').first().evaluate((el, skin) => {
            const token = {classic: '#fff', waterdrop: 'var(--wd-card-fill)', moon: 'var(--moon-card)'}[skin];
            const background = node => [getComputedStyle(node).backgroundColor, getComputedStyle(node).backgroundImage];
            const sample = document.createElement('span');
            sample.style.background = token;
            el.append(sample);
            const expected = background(sample);
            sample.remove();
            return {expected, actual: background(el)};
          }, skin);
          assert.notDeepEqual(fill.expected, ['rgba(0, 0, 0, 0)', 'none']);
          assert.deepEqual(fill.actual, fill.expected, skin + ' storage');
        }
        assert.equal(await view.locator('select,input[type=date],input[type=month],input[type=time]').count(), 0, route);
        assert.ok(await view.evaluate(el => el.scrollWidth <= el.clientWidth + 1), route);
        if (['ledger', 'wallet', 'moments', 'providers', 'role-config'].includes(route))
          await page.screenshot({path: path.join(output, skin + '-' + width + '-' + route + '.png')});
      }
      await page.evaluate(() => Pipi.openModal('控件验收', '<label class="check-row switch-row"><input type="checkbox" role="switch"> 本机提示</label><label class="check-row"><input type="checkbox"> 多选</label>', () => {}));
      const toggle = page.locator('#overlay [role=switch]');
      await toggle.click();
      assert.equal(await toggle.isChecked(), true);
      await page.waitForFunction(() => {
        const toggle = document.querySelector('#overlay [role=switch]');
        return toggle && getComputedStyle(toggle, '::after').transform === 'matrix(1, 0, 0, 1, 20, 0)';
      }, null, {timeout: 2500});
      assert.deepEqual(await toggle.evaluate(el => {
        const box = el.getBoundingClientRect(), knob = getComputedStyle(el, '::after');
        return [box.width, box.height, knob.width, knob.height, knob.transform];
      }), [50, 30, '26px', '26px', 'matrix(1, 0, 0, 1, 20, 0)']);
      await page.locator('#overlay input[type=checkbox]').last().click();
      assert.deepEqual(await page.locator('#overlay input[type=checkbox]').last().evaluate(el => {
        const box = el.getBoundingClientRect();
        return [box.width, box.height, getComputedStyle(el).backgroundImage.includes('image/svg+xml')];
      }), [22, 22, true]);
      assert.deepEqual(errors, []);
      results.push({width, skin, routes: routes.length, row, shellWidth});
      await context.close();
    }
    await fs.writeFile(path.join(output, 'results.json'), JSON.stringify(results, null, 2));
    console.log(JSON.stringify({passed: results.length, routes: results.length * 15, output}));
  } finally {
    await browser?.close();
    await app.close();
    await fs.rm(dataDir, {recursive: true, force: true});
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
