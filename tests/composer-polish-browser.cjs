// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const S = require('../lib/state.cjs');
const R = require('../lib/engine/registry.cjs');
const activation = require('./fixtures/skin-activation.cjs');
const { createApp } = require('../server.cjs');
const MemoryStore = require('../lib/engine/memory-store.cjs');

async function run() {
  const dataDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pipi-composer-polish-'));
  activation.seedInstallation(dataDir);
  const s = S.initial();
  R.ensure(s);
  s.settings.ai.sources = [{ id: 'src1', name: 'demo', template: 'openai', baseUrl: 'https://example.invalid/v1', key: 'sk-demo-test' }];
  s.settings.ai.models = [{ id: 'm1', sourceId: 'src1', kind: 'chat', model: 'demo-chat', label: 'demo', enabled: true }];
  s.settings.ai.assign.chat = 'm1';
  S.apply(s, 'role.save', { name: '林屿', prompt: '测试' });
  const roleId = s.roles[0].id;
  s.moments.push({ id: 'mom1', authorId: roleId, content: '今天的夕阳很好看。', images: [], likes: [], comments: [], createdAt: Date.now() - 60000 });

  const app = createApp({
    dataDir, host: '127.0.0.1', port: 0, initialState: () => s, mediaTimers: false, demoModel: true,
    waterdropPublicKey: activation.publicKey, moonPublicKey: activation.moonPublicKey,
  });
  await app.listen();
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const executablePath = process.env.PIPI_BROWSER_EXECUTABLE || undefined;
  const browser = await chromium.launch({ headless: true, executablePath, channel: executablePath ? undefined : 'chrome' });
  const errors = [];

  try {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, serviceWorkers: 'block', reducedMotion });
      const page = await ctx.newPage();
      page.on('pageerror', e => errors.push(`[${reducedMotion}] pageerror: ${e.message}`));
      if (reducedMotion === 'no-preference') {
        await page.request.post(base + '/api/setup', { headers: { Origin: base }, data: { displayName: '小屁', password: 'Polish-Local-12345' } });
      } else {
        await page.request.post(base + '/api/login', { headers: { Origin: base }, data: { password: 'Polish-Local-12345' } });
      }
      await page.goto(base);
      await page.locator('#view[data-route=chats]').waitFor({ timeout: 10000 });
      await page.evaluate(async code => PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop', { code })), activation.code);

      for (const skin of ['classic', 'waterdrop', 'moon']) {
        await page.evaluate(sk => PipiSkins.select(sk), skin);
        await page.waitForFunction(sk => document.documentElement.dataset.skin === sk, skin);
        await page.evaluate(id => Pipi.showView('chat', id, false, true), roleId);
        await page.locator('#compose-text').waitFor({ timeout: 10000 });
        await page.waitForTimeout(200);

        const input = page.locator('#compose-text');
        const label = `${reducedMotion}/${skin}`;

        // 0. Computed padding symmetry & moon active breathing inset
        const styles = await page.evaluate(() => {
          const inp = getComputedStyle(document.querySelector('#compose-text'));
          const row = getComputedStyle(document.querySelector('.compose-row'));
          const emojiBtn = getComputedStyle(document.querySelector('[data-action="toggle-emoji"]'));
          return {
            inputPL: inp.paddingLeft,
            inputPR: inp.paddingRight,
            rowPT: row.paddingTop,
            rowPB: row.paddingBottom,
            emojiPad: emojiBtn.padding,
            emojiClip: emojiBtn.backgroundClip,
            transDur: inp.transitionDuration,
          };
        });
        assert.equal(styles.inputPL, styles.inputPR, `${label} input padding symmetric`);
        if (skin === 'classic') assert.equal(styles.inputPR, '11px', `${label} classic right padding 11px`);
        if (skin === 'waterdrop') {
          assert.equal(styles.inputPR, '15px', `${label} waterdrop right padding 15px`);
          assert.equal(styles.rowPT, '7px', `${label} waterdrop row paddingTop 7px`);
          assert.equal(styles.rowPB, '7px', `${label} waterdrop row paddingBottom 7px`);
        }
        if (skin === 'moon') {
          assert.equal(styles.emojiPad, '3px', `${label} moon emoji button 3px breathing inset`);
          assert.equal(styles.emojiClip, 'content-box', `${label} moon emoji button background-clip content-box`);
        }
        if (reducedMotion === 'reduce') {
          assert.equal(styles.transDur, '0s', `${label} reduced motion transition-duration 0s`);
        }

        // 1. Multiline (3 lines) -> real send -> immediately returns to single-line
        await input.click();
        await input.fill('第一行很长很长的话\n第二行很长很长的话\n第三行很长很长的话');
        await page.waitForTimeout(200);
        const beforeSend = await page.evaluate(() => ({
          h: Math.round(document.querySelector('#compose-text').getBoundingClientRect().height),
          multi: document.querySelector('.compose-field').classList.contains('compose-multiline'),
        }));
        assert.ok(beforeSend.h > 60 && beforeSend.multi, `${label} expands on 3 lines: ${JSON.stringify(beforeSend)}`);

        await page.locator('#compose-form button[type="submit"]').click();
        await page.waitForTimeout(250);
        const afterSend = await page.evaluate(() => {
          const el = document.querySelector('#compose-text');
          return {
            h: Math.round(el.getBoundingClientRect().height),
            multi: el.parentElement.classList.contains('compose-multiline'),
            children: el.childNodes.length,
            isEmpty: el.matches(':empty'),
          };
        });
        assert.ok(afterSend.h <= (skin === 'moon' ? 45 : 41), `${label} shrinks after send: ${JSON.stringify(afterSend)}`);
        assert.equal(afterSend.multi, false, `${label} removes compose-multiline after send`);
        assert.equal(afterSend.isEmpty, true, `${label} matches :empty after send`);

        // 1b. Inline emoji token on a fresh auto-height line (style.height === '') must never clip
        await input.fill('好呀[微笑]');
        await page.waitForTimeout(200);
        const freshEmojiFit = await page.evaluate(() => {
          const el = document.querySelector('#compose-text');
          return { hasToken: Boolean(el.querySelector('[data-compose-token]')), scrollH: el.scrollHeight, clientH: el.clientHeight, inlineH: el.style.height };
        });
        assert.ok(freshEmojiFit.hasToken && freshEmojiFit.scrollH <= freshEmojiFit.clientH + 1, `${label} fresh inline emoji not clipped: ${JSON.stringify(freshEmojiFit)}`);

        // 2. Multiline (3 lines) -> edit back to 1 line -> shrinks cleanly
        await input.fill('第一行\n第二行\n第三行');
        await page.waitForTimeout(200);
        await input.fill('回到单行');
        await page.waitForTimeout(200);
        const after1 = await page.evaluate(() => ({
          h: Math.round(document.querySelector('#compose-text').getBoundingClientRect().height),
          multi: document.querySelector('.compose-field').classList.contains('compose-multiline'),
        }));
        assert.ok(after1.h <= (skin === 'moon' ? 45 : 41) && !after1.multi, `${label} shrinks back to 1 line: ${JSON.stringify(after1)}`);

        // 2b. Inline emoji token on a single line must never clip vertically (even after inline height='40px')
        await input.fill('好呀[微笑]');
        await page.waitForTimeout(200);
        const emojiFit = await page.evaluate(() => {
          const el = document.querySelector('#compose-text');
          return {
            hasToken: Boolean(el.querySelector('[data-compose-token]')),
            scrollH: el.scrollHeight,
            clientH: el.clientHeight,
            inlineH: el.style.height,
          };
        });
        assert.ok(emojiFit.hasToken, `${label} inline emoji token rendered: ${JSON.stringify(emojiFit)}`);
        assert.ok(emojiFit.scrollH <= emojiFit.clientH + 1, `${label} inline emoji not vertically clipped: ${JSON.stringify(emojiFit)}`);

        // 3. Delete all text -> no dangling <br>, :empty matches so placeholder shows
        await input.fill('啊');
        await page.waitForTimeout(120);
        await input.press('Backspace');
        await page.waitForTimeout(150);
        const cleared = await page.evaluate(() => {
          const el = document.querySelector('#compose-text');
          return { children: el.childNodes.length, html: el.innerHTML, isEmpty: el.matches(':empty') };
        });
        assert.equal(cleared.children, 0, `${label} no dangling nodes after backspace: ${JSON.stringify(cleared)}`);
        assert.equal(cleared.isEmpty, true, `${label} :empty matches after backspace`);

        // 4. 5 lines + trailing newline -> scrollTop > 0 (new line visible!)
        await input.click();
        await input.fill('1\n2\n3\n4\n5');
        await page.waitForTimeout(150);
        await input.press('End');
        await input.press('Shift+Enter');
        await page.waitForTimeout(200);
        const scrolled = await page.evaluate(() => {
          const el = document.querySelector('#compose-text');
          return { scrollTop: el.scrollTop, scrollH: el.scrollHeight, clientH: el.clientHeight };
        });
        assert.ok(scrolled.scrollTop > 0, `${label} trailing Shift+Enter scrolls into view: ${JSON.stringify(scrolled)}`);

        // 5. Toggle voice-hold mode -> toggle back -> composer stays visible & >= 40px
        await page.locator('[data-action="toggle-voice"]').click();
        await page.waitForTimeout(200);
        await page.locator('[data-action="toggle-voice"]').click();
        await page.waitForTimeout(200);
        const restored = await page.evaluate(() => {
          const el = document.querySelector('#compose-text');
          return { hidden: el.hidden, h: Math.round(el.getBoundingClientRect().height) };
        });
        assert.equal(restored.hidden, false, `${label} composer visible after voice toggle`);
        assert.ok(restored.h >= 40, `${label} composer height >= 40 after voice toggle: ${JSON.stringify(restored)}`);

        console.log('PASS', label);
      }

      // 6. Moments comment bar shrink under reducedMotion (strict assertions, no silent skip)
      await page.evaluate(() => PipiSkins.select('classic'));
      await page.evaluate(() => Pipi.showView('moments', undefined, false, true));
      await page.waitForTimeout(250);
      const actionDetails = page.locator('.moment-actions summary').first();
      await actionDetails.waitFor({ state: 'visible', timeout: 5000 });
      await actionDetails.click();
      const commentBtn = page.locator('[data-comment]').first();
      await commentBtn.waitFor({ state: 'visible', timeout: 5000 });
      await commentBtn.click();
      const cInput = page.locator('.moment-comment-bar textarea').first();
      await cInput.waitFor({ state: 'visible', timeout: 5000 });
      await cInput.fill('一行\n二行\n三行\n四行');
      await page.waitForTimeout(150);
      const h4 = await cInput.evaluate(el => Math.round(el.getBoundingClientRect().height));
      await cInput.fill('一行');
      await page.waitForTimeout(150);
      const h1 = await cInput.evaluate(el => Math.round(el.getBoundingClientRect().height));
      assert.ok(h4 > h1 + 20, `[${reducedMotion}] moments comment expands/shrinks: h4=${h4} h1=${h1}`);
      console.log('PASS', `${reducedMotion}/moments-comment (h4=${h4} -> h1=${h1})`);

      await ctx.close();
    }

    assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('; ')}`);
    console.log('ALL_COMPOSER_POLISH_TESTS_PASSED');
  } finally {
    await browser.close().catch(() => {});
    await app.close().catch(() => {});
    try { MemoryStore.close(dataDir); } catch {}
    await fsp.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  }
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
