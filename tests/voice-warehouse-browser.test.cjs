// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { chromium } = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const { createApp } = require('../server.cjs');
const S = require('../lib/state.cjs');
const Models = require('../lib/engine/models.cjs');
const activation = require('./fixtures/skin-activation.cjs');
const { capture } = require('./fixtures/skin-controls.cjs');
const { readState } = require('./fixtures/stored-state.cjs');

const wav = fs.readFileSync(path.resolve(__dirname, '../lib/engine/assets/model-test.wav'));

function buildSeed(base) {
  const s = S.initial();
  s.profile.name = '小满';
  s.profile.wechatId = 'pipi_me';
  const ai = Models.sanitize(s.settings.ai);
  ai.sources.push(
    { id: 'tts-minimax', kind: 'tts', name: 'MiniMax', baseUrl: base + '/minimax/v1', key: 'synthetic-key-mm', template: 'openai' },
    { id: 'tts-breeze', kind: 'tts', name: 'BreezeBlue', baseUrl: base + '/breeze/v1', key: 'synthetic-key-bb', template: 'openai' },
    { id: 'tts-unready', kind: 'tts', name: '未启用渠道', baseUrl: base + '/unready/v1', key: 'synthetic-key-ur', template: 'openai' },
    { id: 'chat-main', kind: 'chat', name: '主对话', baseUrl: base + '/chat/v1', key: 'synthetic-key-chat', template: 'openai' }
  );
  ai.models.push(
    { id: 'm-mm-hd', sourceId: 'tts-minimax', kind: 'tts', model: 'speech-02-hd', voice: 'male-qn-qingse', enabled: true, capabilities: [] },
    { id: 'm-bb-2', sourceId: 'tts-breeze', kind: 'tts', model: 'breeze-tts-2', voice: 'bb_warm_01', enabled: true, capabilities: [] },
    { id: 'm-ur-off', sourceId: 'tts-unready', kind: 'tts', model: 'speech-off', voice: '', enabled: false, capabilities: [] },
    { id: 'm-chat', sourceId: 'chat-main', kind: 'chat', model: 'gpt-4o-mini', enabled: true, capabilities: ['text'] }
  );
  ai.assign.tts = 'm-mm-hd';
  ai.assign.chat = 'm-chat';
  Models.save(s, ai);
  S.apply(s, 'rolePersona.save', { name: '林夏', prompt: '温柔细致的杭州插画师，说话轻缓自然。', city: '杭州' });
  const pid = s.rolePersonas[0].id;
  S.apply(s, 'role.save', { name: '林夏', rolePersonaId: pid, voiceMode: 'on', outreachEnabled: false, momentsAutoEnabled: false });
  return s;
}

async function startFixture(t) {
  const calls = [];
  const provider = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ url: req.url, body: raw ? JSON.parse(raw) : null });
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length });
    res.end(wav);
  });
  await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve));
  const host = '127.0.0.1:' + provider.address().port;
  const base = 'http://' + host;
  const prevHosts = process.env.PIPI_PROVIDER_HOSTS;
  process.env.PIPI_PROVIDER_HOSTS = host;

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-vw-browser-'));
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  activation.seedInstallation(dataDir);

  let app, browser;
  t.after(async () => {
    if (browser) await browser.close().catch(() => {});
    if (app) await app.close().catch(() => {});
    provider.closeAllConnections();
    await new Promise(resolve => provider.close(resolve));
    if (prevHosts === undefined) delete process.env.PIPI_PROVIDER_HOSTS;
    else process.env.PIPI_PROVIDER_HOSTS = prevHosts;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  const seed = buildSeed(base);
  const personaId = seed.rolePersonas[0].id;
  const allowlist = ['/minimax/v1', '/breeze/v1', '/unready/v1', '/chat/v1'].map(p => base + p);
  app = createApp({
    host: '127.0.0.1',
    port: 0,
    dataDir,
    mediaTimers: false,
    providerUrlAllowlist: allowlist,
    waterdropPublicKey: activation.publicKey,
    moonPublicKey: activation.moonPublicKey,
    initialState: () => seed
  });
  const { port } = await app.listen();
  const origin = 'http://127.0.0.1:' + port;
  browser = await chromium.launch({
    executablePath: process.env.PIPI_BROWSER_EXECUTABLE,
    args: ['--autoplay-policy=no-user-gesture-required']
  });

  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
    serviceWorkers: 'block'
  });
  await ctx.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);

  await page.goto(origin);
  await page.locator('#dismiss-notice').click();
  const password = 'VW-Browser-Test-' + randomUUID().slice(0, 8);
  await page.locator('[name=displayName]').fill('小满');
  await page.locator('[name=password]').fill(password);
  await page.locator('[name=confirmPassword]').fill(password);
  await page.locator('#auth-form [type=submit]').click();
  await page.locator('#view[data-route=chats]').waitFor();
  await page.evaluate(async code => {
    const r = await window.Pipi.api('/api/appearance/waterdrop', { code });
    window.PipiSkins.configure(r);
  }, activation.code);

  return { page, origin, calls, app, personaId, errors };
}

test('音色仓库全链路与人设选择音色在真实 Chrome 下完整可用并持久化', async t => {
  const { page, calls, app, personaId, errors } = await startFixture(t);

  // 1. 「我」页入口位置紧挨「皮肤仓库」正下方，点击进入「音色仓库」
  await page.locator('.bottom-tabs [data-nav="me"]').click();
  await page.locator('#view[data-route="me"]').waitFor();
  const meActions = await page.locator('#view[data-route="me"] .me-content section.section:nth-of-type(2) .cell.list-item')
    .evaluateAll(nodes => nodes.map(n => n.dataset.action));
  assert.deepEqual(meActions, ['favorites', 'my-moments', 'skins', 'voice-warehouse', 'manage-stickers']);
  await page.locator('#view [data-action="voice-warehouse"]').click();
  await page.locator('#view[data-route="voice-warehouse"]').waitFor();

  // 2. 空状态检查 -> 打开「+ 添加」手填音色 ID -> 试听确认 -> 存入仓库
  await page.locator('.vw-empty-card:has-text("还没有保存音色")').waitFor();
  await page.locator('[data-vw-action="open-add"]').first().click();
  await page.locator('#overlay .vw-sheet').waitFor();

  const sourceLabels = await page.locator('#vw-add-sources [data-vw-add-source]').allInnerTexts();
  assert.deepEqual(sourceLabels, ['MiniMax', 'BreezeBlue', '未启用渠道']);

  await page.locator('#vw-add-voice-id').fill('male-qn-qingse');
  await page.locator('#vw-add-voice-name').fill('青涩青年');
  const beforePreviewCalls = calls.length;
  await page.locator('[data-vw-add-preview]').click();
  await page.waitForFunction(() => {
    const btn = document.querySelector('[data-vw-add-preview]');
    return btn && (btn.textContent.includes('停止试听') || btn.textContent.includes('试听确认'));
  });
  assert.equal(calls.length, beforePreviewCalls + 1);
  assert.equal(calls.at(-1).body.voice, 'male-qn-qingse');
  assert.equal(calls.at(-1).body.input, '你好，很高兴认识你。');
  assert.equal(await page.locator('#overlay .vw-sheet').count(), 1, '试听确认不能关闭添加弹层');

  await page.locator('[data-vw-add-save]').click();
  await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });
  await page.locator('.vw-row:has-text("青涩青年")').waitFor();

  // 3. 重复 409 内联提示不关闭弹层；添加第二条不同渠道的音色
  await page.locator('.topbar [data-vw-action="open-add"]').click();
  await page.locator('#overlay .vw-sheet').waitFor();
  await page.locator('#vw-add-voice-id').fill('male-qn-qingse');
  await page.locator('[data-vw-add-save]').click();
  await page.locator('#vw-add-error:has-text("该渠道下已保存相同的音色 ID")').waitFor();
  assert.equal(await page.locator('#overlay .vw-sheet').count(), 1);

  await page.locator('[data-vw-add-source="tts-breeze"]').click();
  await page.locator('#vw-add-voice-id').fill('bb_warm_sister_02');
  await page.locator('#vw-add-voice-name').fill('清甜邻家');
  await page.locator('[data-vw-add-save]').click();
  await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });
  await page.locator('.vw-row:has-text("清甜邻家")').waitFor();

  // 4. 列表试听、收藏、筛选、搜索、编辑、删除
  const previewBeforeList = calls.length;
  await page.locator('.vw-row:has-text("青涩青年") [data-vw-action="preview"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#view .vw-row.is-playing .vw-progress-row').length === 1 || document.querySelectorAll('#view .vw-row [data-vw-action="preview"]').length === 2);
  assert.equal(calls.length, previewBeforeList + 1);

  await page.locator('.vw-row:has-text("青涩青年") [data-vw-action="favorite"]').click();
  await page.locator('[data-vw-tab="fav"]:has-text("收藏 (1)")').waitFor();
  await page.locator('[data-vw-tab="fav"]').click();
  assert.equal(await page.locator('#view .vw-row').count(), 1);
  await page.locator('[data-vw-tab="all"]').click();
  assert.equal(await page.locator('#view .vw-row').count(), 2);

  await page.locator('#vw-search').fill('bb_warm');
  assert.equal(await page.locator('#view .vw-row').count(), 1);
  await page.locator('#vw-search').fill('');
  await page.locator('#vw-pills [data-vw-source="tts-minimax"]').click();
  assert.equal(await page.locator('#view .vw-row').count(), 1);
  await page.locator('#vw-pills [data-vw-source=""]').click();
  assert.equal(await page.locator('#view .vw-row').count(), 2);

  // 编辑改名
  await page.locator('.vw-row:has-text("青涩青年") [data-vw-action="edit"]').click();
  await page.locator('#overlay .vw-sheet').waitFor();
  await page.locator('#vw-edit-voice-name').fill('青涩学长');
  await page.locator('#overlay .vw-sheet [type="submit"]').click();
  await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });
  await page.locator('.vw-row:has-text("青涩学长")').waitFor();

  // 再加一条临时记录然后删除，验证返回「我」页数量同步
  await page.locator('.topbar [data-vw-action="open-add"]').click();
  await page.locator('#vw-add-voice-id').fill('temp_del_01');
  await page.locator('#vw-add-voice-name').fill('待删音色');
  await page.locator('[data-vw-add-save]').click();
  await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });
  await page.locator('.vw-row:has-text("待删音色") [data-vw-action="delete"]').click();
  await page.locator('#overlay .alert-dialog button:has-text("删除")').click();
  await page.locator('.vw-row:has-text("待删音色")').waitFor({ state: 'detached' });
  await page.locator('[data-vw-tab="all"]:has-text("全部 (2)")').waitFor();

  await page.locator('#view .back-btn').click();
  await page.locator('#view[data-route="me"]').waitFor();
  const countText = await page.locator('#view [data-action="voice-warehouse"] .cell-value').innerText();
  assert.equal(countText.trim(), '2 个');

  // 5. 人设档案 → 声音与模型 → 选择音色：外层仍为两行，排序正确，试听不关弹层
  await page.evaluate(id => window.Pipi.showView('role-persona-detail', id), personaId);
  await page.locator('#view[data-route="role-persona-detail"]').waitFor();
  await page.locator('#view .rp-segment [data-tab="voice"]').click();
  const outerRows = await page.locator('#view .rp-pane .rp-row .rp-label').allInnerTexts();
  assert.deepEqual(outerRows, ['音色', '使用模型']);

  await page.locator('#view .rp-pane [data-rp-action="voice"]').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor();
  await page.locator('#overlay .rp-voice-row:has-text("青涩学长")').waitFor();

  const rowTitles = await page.locator('#overlay .rp-voice-row strong').allInnerTexts();
  assert.deepEqual(rowTitles, ['默认音色', '青涩学长', '清甜邻家']);
  const nonActiveBadge = await page.locator('#overlay .rp-voice-row:has-text("清甜邻家") .vw-badge').innerText();
  assert.equal(nonActiveBadge.trim(), '非当前发语音渠道');

  // 弹层内试听不关闭也不误选
  const beforePickerPlay = calls.length;
  await page.locator('#overlay .rp-voice-row:has-text("青涩学长") [data-rp-preview-id]').click();
  await page.waitForTimeout(150);
  assert.equal(calls.length, beforePickerPlay + 1);
  assert.equal(await page.locator('#overlay .rp-voice-sheet').count(), 1, '试听不能关闭选择音色弹层');
  assert.equal(await page.locator('#overlay .rp-voice-row[data-rp-pick-default] input').isChecked(), true, '试听不能误选音色');

  // 选中仓库音色并保存 + 刷新持久化
  await page.locator('#overlay .rp-voice-row:has-text("青涩学长")').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#view .rp-save').isDisabled(), false);
  await page.locator('#view .rp-save').click();
  await page.waitForFunction(() => document.querySelector('#view .rp-save')?.disabled === true);

  let savedPersona = readState(app.db).rolePersonas.find(p => p.id === personaId);
  assert.equal(savedPersona.voiceId, 'male-qn-qingse');
  assert.equal(savedPersona.voiceName, '青涩学长');
  assert.equal(savedPersona.voiceSourceId, 'tts-minimax');

  await page.reload();
  await page.locator('#view[data-route="role-persona-detail"]').waitFor();
  await page.locator('#view .rp-segment [data-tab="voice"]').click();
  await page.locator('#view [data-rp-action="voice"] .rp-value:has-text("青涩学长")').waitFor();

  // 6. 折叠手填音色 ID -> 保存 -> 刷新持久化，确认 voiceSourceId 为空
  await page.locator('#view [data-rp-action="voice"]').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor();
  await page.locator('#rp-voice-manual > summary').click();
  await page.locator('#rp-manual-voice-id').fill('custom_manual_99');
  await page.locator('#rp-manual-voice-name').fill('自定义声线');
  await page.locator('[data-rp-manual-apply]').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor({ state: 'detached' });
  await page.locator('#view .rp-save').click();
  await page.waitForFunction(() => document.querySelector('#view .rp-save')?.disabled === true);

  savedPersona = readState(app.db).rolePersonas.find(p => p.id === personaId);
  assert.equal(savedPersona.voiceId, 'custom_manual_99');
  assert.equal(savedPersona.voiceName, '自定义声线');
  assert.equal(savedPersona.voiceSourceId, '');

  // 7. 切回默认音色 -> 保存 -> 刷新持久化
  await page.locator('#view [data-rp-action="voice"]').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor();
  await page.locator('#overlay .rp-voice-row[data-rp-pick-legacy]:has-text("自定义声线")').waitFor();
  await page.locator('#overlay .rp-voice-row[data-rp-pick-default]').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor({ state: 'detached' });
  await page.locator('#view .rp-save').click();
  await page.waitForFunction(() => document.querySelector('#view .rp-save')?.disabled === true);

  savedPersona = readState(app.db).rolePersonas.find(p => p.id === personaId);
  assert.equal(savedPersona.voiceId, '');
  assert.equal(savedPersona.voiceName, '');
  assert.equal(savedPersona.voiceSourceId, '');

  // 8. 三皮肤 × 多视口无横向溢出、无白底泄漏（含仓库页、添加弹层、人设选择音色弹层）
  for (const skin of ['classic', 'moon', 'waterdrop']) {
    await page.evaluate(s => window.PipiSkins.select(s), skin);
    await page.waitForFunction(s => document.documentElement.dataset.skin === s, skin);
    for (const width of [320, 375, 390, 430]) {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      await page.evaluate(() => window.Pipi.showView('voice-warehouse'));
      await page.locator('#view[data-route="voice-warehouse"] .vw-row').first().waitFor();
      await page.waitForTimeout(60);
      const report = await page.evaluate(capture);
      assert.deepEqual(report.xs, [], `${skin}@${width} voice-warehouse 横向溢出`);
      if (skin !== 'classic') {
        assert.deepEqual(report.paint, [], `${skin}@${width} voice-warehouse 白底泄漏`);
      }
      assert.deepEqual(report.fields.filter(f => f.reasons.some(r => ['name', 'outside', 'clip'].includes(r))), [], `${skin}@${width} voice-warehouse 控件异常`);
    }
    // 也检查添加弹层和人设选择音色弹层在 320/390 宽下的无白底与无溢出
    await page.setViewportSize({ width: 320, height: 640 });
    await page.locator('.topbar [data-vw-action="open-add"]').click();
    await page.locator('#overlay .vw-sheet').waitFor();
    await page.waitForTimeout(60);
    const addReport = await page.evaluate(capture);
    assert.deepEqual(addReport.xs, [], `${skin}@320 add-sheet 横向溢出`);
    if (skin !== 'classic') assert.deepEqual(addReport.paint, [], `${skin}@320 add-sheet 白底泄漏`);
    await page.locator('#overlay .vw-sheet [data-close]').click();
    await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });

    await page.evaluate(id => window.Pipi.showView('role-persona-detail', id), personaId);
    await page.locator('#view[data-route="role-persona-detail"]').waitFor();
    await page.locator('#view .rp-segment [data-tab="voice"]').click();
    await page.locator('#view [data-rp-action="voice"]').click();
    await page.locator('#overlay .rp-voice-sheet').waitFor();
    await page.locator('#overlay .rp-voice-row:has-text("青涩学长")').waitFor();
    await page.waitForTimeout(60);
    const pickerReport = await page.evaluate(capture);
    assert.deepEqual(pickerReport.xs, [], `${skin}@320 persona-picker 横向溢出`);
    if (skin !== 'classic') assert.deepEqual(pickerReport.paint, [], `${skin}@320 persona-picker 白底泄漏`);
    await page.locator('#overlay .rp-voice-sheet [data-close]').click();
    await page.locator('#overlay .rp-voice-sheet').waitFor({ state: 'detached' });
  }

  assert.deepEqual(errors, [], '页面出现未捕获错误: ' + errors.join('; '));
});
