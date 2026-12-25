// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { chromium } = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright-core');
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

async function startFixture(t, prepare) {
  const calls = [];
  const provider = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    calls.push({ url: req.url, body: raw ? JSON.parse(raw) : null });
    if (req.url.startsWith('/relay/v1/voices')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ data: [{ id: 'Cherry', name: '樱桃' }, { voice_id: 'Serena', name: '小夜' }] }));
    }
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
  if (prepare) prepare(seed);
  const personaId = seed.rolePersonas[0].id;
  const allowlist = ['/minimax/v1', '/breeze/v1', '/relay/v1', '/unready/v1', '/chat/v1'].map(p => base + p);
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
    // The hosted runner provides Chrome. playwright-core ships no browser binaries.
    ...(process.env.PIPI_BROWSER_EXECUTABLE ? { executablePath: process.env.PIPI_BROWSER_EXECUTABLE } : { channel: 'chrome' }),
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

test('上线回归：添加音色时，旧列表刷新失败可见，换密钥和重置后均不复用缓存', async t => {
  const {page,errors}=await startFixture(t);
  let reply,requests=0;
  await page.route('**/api/engine/voices', async route=>{
    requests++;
    await new Promise(resolve=>{reply=resolve;});
    const failure=route.request().postDataJSON().sourceId==='tts-minimax'&&requests===2;
    await route.fulfill({status:failure?502:200,json:failure?{error:'隔离测试：渠道读取失败'}:{voices:[{voice_id:'test-'+requests,name:'试用音色'}]}});
  });
  const tap=(selector)=>page.locator(selector).click();
  const open=async()=>{
    await tap('#view .topbar [data-vw-action=open-add]');
    await page.locator('#overlay .vw-sheet').waitFor();
  };
  const close=async()=>{
    await page.evaluate(async()=>{Pipi.closeModal(false);await Pipi.afterOverlayBack();});
    await page.locator('#overlay .vw-sheet').waitFor({state:'detached'});
  };
  const complete=async count=>{
    await page.waitForFunction(()=>document.querySelector('#overlay .vw-sheet'));
    for(let i=0;requests<count&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(requests,count);reply();
  };
  const fetched=page.locator('#vw-add-fetched [data-vw-fetched-voice]');
  await tap('.bottom-tabs [data-nav=me]');
  await tap('#view [data-action=voice-warehouse]');
  await open();await complete(1);await fetched.first().waitFor();await close();
  await open();await fetched.first().waitFor();await complete(2);
  await page.locator('#vw-fetch-status').filter({hasText:'获取音色失败'}).waitFor();
  assert.equal(await fetched.count(),0);
  await close();
  await open();await complete(3);await fetched.first().waitFor();await close();
  await page.evaluate(()=>{
    const getState=Pipi.getState;
    Pipi.getState=()=>{const state=structuredClone(getState());const source=state.settings.ai.sources.find(row=>row.id==='tts-minimax');source.keyRevision='rotated-test-key';return state;};
  });
  await open();await page.locator('.vw-fetched-skeleton').first().waitFor();
  assert.equal(await fetched.count(),0);
  await complete(4);await fetched.first().waitFor();await close();
  await page.evaluate(()=>{PipiVoiceWarehouse.reset();Pipi.refresh();});
  await open();await page.locator('.vw-fetched-skeleton').first().waitFor();
  await complete(5);await fetched.first().waitFor();await close();
  assert.deepEqual(errors,[]);
});

test('上线回归：新建和编辑人设的草稿经管理音色仓库返回后仍可保存', async t => {
  const {page,personaId,errors}=await startFixture(t);
  for(const id of ['',personaId]){
    await page.evaluate(id=>Pipi.showView('role-persona-detail',id),id);
    const editor=page.locator('#view[data-route=role-persona-detail]');
    await editor.locator('[data-rp-action=name]').click();
    const name='音色仓库往返草稿'+(id?'编辑':'新建');
    await page.locator('#overlay [name=value]').fill(name);
    await page.locator('#overlay .modal-submit').click();
    await editor.locator('.rp-name').filter({hasText:name}).waitFor();
    if(!id){
      await editor.locator('[data-rp-action=write]').click();
      await page.locator('#overlay [name=prompt]').fill('用于验收的人设草稿。');
      await page.evaluate(()=>Pipi.goBack());
      await page.locator('#overlay .page-editor').waitFor({state:'detached'});
    }
    await editor.locator('[data-tab=voice]').click();
    await editor.locator('[data-rp-action=voice]').click();
    await page.getByRole('button',{name:'管理仓库',exact:true}).click();
    await page.locator('#view[data-route=voice-warehouse]').waitFor();
    assert.equal(await page.locator('#overlay [role=alertdialog]').count(),0);
    await page.locator('#view [data-action=back]').click();
    await editor.locator('.rp-name').filter({hasText:name}).waitFor();
    assert.equal(await page.evaluate(()=>PipiPersonas.hasUnsavedDraft()),true);
    await editor.locator('.rp-save').click();
    await page.waitForFunction(name=>Pipi.getState().rolePersonas.some(item=>item.name===name),name);
  }
  assert.deepEqual(errors,[]);
});

test('上线回归：我页的水滴和月白设定仓库图标、裸建好友绑定及名片复制降级', async t => {
  let personaId,occupiedId,ownerId;
  const {page,errors}=await startFixture(t,seed=>{
    const owner=seed.roles.find(r=>r.rolePersonaId);
    ownerId=owner.id;occupiedId=owner.rolePersonaId;
    S.apply(seed,'rolePersona.save',{name:'林秋',prompt:'在杭州画画。',city:'杭州'});
    personaId=seed.rolePersonas.find(item=>item.name==='林秋').id;
    S.apply(seed,'role.save',{name:'未绑定测试好友',wechatId:'pipi_fixture',outreachEnabled:false,momentsAutoEnabled:false});
    require('../lib/engine/registry.cjs').apply(seed,'actions',{allowImages:false});
  });
  await page.locator('.bottom-tabs [data-nav=me]').click();
  const row=page.locator('#view .me-content [data-action=role-personas]');
  for(const skin of ['waterdrop','moon']){
    await page.evaluate(skin=>PipiSkins.select(skin),skin);
    await row.waitFor();
    const css=await row.evaluate(el=>{
      const style=getComputedStyle(el),icon=getComputedStyle(el.querySelector('.cell-icon .icon'));
      return [style.getPropertyValue('--wd-symbol-pos').trim(),style.getPropertyValue('--moon-item').trim(),icon.maskImage,icon.backgroundImage];
    });
    if(skin==='waterdrop')assert.equal(css[0],'42.857143% 50%');
    else {
      const icon=fs.readFileSync(path.join(__dirname,'../public/skins/moon/persona.svg')).toString('base64');
      assert.ok(css[1].includes(icon)||css[1].includes('/skins/moon/persona.svg'));
      assert.ok(css.slice(2).join(' ').includes(icon)||css.slice(2).join(' ').includes('/skins/moon/persona.svg'));
    }
    if(process.env.PIPI_VALIDATION_DIR){
      const dir=path.join(process.env.PIPI_VALIDATION_DIR,'prelaunch');
      fs.mkdirSync(dir,{recursive:true});
      await page.screenshot({path:path.join(dir,skin+'-me.png')});
    }
  }
  await page.evaluate(()=>PipiSkins.select('classic'));
  const roleId=await page.evaluate(()=>Pipi.getState().roles.find(item=>item.name==='未绑定测试好友').id);
  await page.evaluate(roleId=>Pipi.showView('role-config',roleId),roleId);
  await page.locator('#view [data-life-category=photo]').click();
  await page.locator('[data-image-perm-note]').filter({hasText:'「发现 → 陪伴功能 → TA 的互动能力」中开启「发照片与自拍」'}).waitFor();
  await page.locator('#view [data-life-category=basic]').click();
  await page.getByText(/未填写城市。请先绑定人设卡/).waitFor();
  assert.equal(await page.locator('#view [data-role-prompt],#view [data-persona-library]').count(),0);
  await page.evaluate(()=>Pipi.showView('role-personas'));
  await page.locator('#view [data-rp-action=bind][data-id="'+occupiedId+'"]').click();
  await page.locator('#overlay [name=roleIds][value="'+ownerId+'"]:checked').waitFor({state:'attached'});
  assert.equal(await page.locator('#overlay [name=roleIds][value="'+roleId+'"]').count(),0);
  await page.locator('#overlay .modal-submit').click();
  await page.locator('#overlay [name=roleIds]').first().waitFor({state:'detached'});
  await page.locator('#view [data-rp-action=bind][data-id="'+personaId+'"]').click();
  await page.locator('#overlay [name=roleIds][value="'+roleId+'"]').check();
  await page.locator('#overlay .modal-submit').click();
  await page.waitForFunction(([roleId,id])=>Pipi.getState().roles.find(r=>r.id===roleId)?.rolePersonaId===id,[roleId,personaId]);
  await page.evaluate(roleId=>Pipi.showView('role-config',roleId),roleId);
  await page.locator('#view [data-edit-persona]').waitFor();
  assert.equal(await page.evaluate(id=>Pipi.getState().roles.find(r=>r.id===id).rolePersonaId,ownerId),occupiedId);
  assert.equal(await page.evaluate(id=>Pipi.getState().roles.find(item=>item.id===id).rolePersonaId,roleId),personaId);
  assert.equal(await page.getByText(/未填写城市。/).count(),0);
  await page.locator('#view [data-edit-persona]').click();
  await page.locator('#view [data-rp-action=city]').filter({hasText:'杭州'}).waitFor();
  await page.locator('#view [data-tab=visual]').click();
  assert.ok(await page.locator('#view [data-rp-action=picture]').count()>0);
  await page.locator('#view [data-tab=voice]').click();
  await page.locator('#view [data-rp-action=voice]').waitFor();
  await page.evaluate(roleId=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:undefined});
    document.execCommand=command=>{window.copiedCard=command==='copy'?document.activeElement.value:'';return true;};
    ClassicEntries.open('coming-contact-card',{route:{name:'role',arg:roleId},state:Pipi.getState()});
  },roleId);
  await page.locator('#overlay [data-entry-copy]').click();
  assert.match(await page.evaluate(()=>window.copiedCard),/姓名：林秋/);
  await page.locator('.classic-entry-status').filter({hasText:'名片已复制'}).waitFor();
  assert.deepEqual(errors,[]);
});

test('上线回归：三项陪伴功能和图片转述的草稿可继续编辑、放弃并恢复保存值', async t => {
  const {page,errors}=await startFixture(t);
  const back=()=>page.locator('#view [data-action=back]').click();
  const prompt=page.locator('#overlay > .alert-dialog');
  const open=async module=>{
    await page.evaluate(module=>Pipi.showView('engine-module',module),module);
    await page.locator('#view[data-route=engine-module]').waitFor();
  };
  await page.locator('.bottom-tabs [data-nav=discover]').click();
  await page.locator('#view [data-action=engine-functions]').click();
  for(const [module,selector] of [
    ['voice','#engine-module-form [name=enabled]'],
    ['outreach','#engine-module-form [name=quietHoursEnabled]'],
    ['schedule','#schedule-parameters-form [name=chatChangeEnabled]']
  ]){
    await open(module);
    const field=page.locator(selector);
    await field.waitFor();
    if(module==='voice')assert.match(await page.locator('#view .engine-content').innerText(),/好友配置 → 基础配置 → 启用语音/);
    const saved=await field.isChecked();
    await field.setChecked(!saved);
    if(module==='outreach')await page.goBack();
    else await back();
    await prompt.waitFor();
    await prompt.getByRole('button',{name:'继续编辑'}).click();
    assert.equal(await field.isChecked(),!saved);
    await back();
    await prompt.locator('#alert-confirm').click();
    await page.locator('#view[data-route=engine-functions]').waitFor();
    await open(module);
    assert.equal(await field.isChecked(),saved);
    await back();
    await page.locator('#view[data-route=engine-functions]').waitFor();
  }
  await back();
  await page.locator('#view [data-action=engine-home]').click();
  const caption=page.locator('#caption-preferences-form [name=prompt]');
  await page.locator('#caption-preferences-form summary').click();
  const saved=await caption.inputValue();
  await caption.fill('这段转述草稿没有保存。');
  await back();
  await prompt.waitFor();
  await prompt.locator('#alert-confirm').click();
  await page.locator('#view [data-action=engine-home]').click();
  await page.locator('#caption-preferences-form summary').click();
  assert.equal(await caption.inputValue(),saved);
  assert.deepEqual(errors,[]);
});

test('上线回归：从网页备份恢复成功会重置音色、世界书、功能、存储和账号界面',async t=>{
  const {page,errors}=await startFixture(t);
  const backup=await page.evaluate(async()=>JSON.stringify(await Pipi.api('/api/backup')));
  await page.evaluate(()=>{
    window.resetAfterRestore=[];
    for(const key of ['PipiVoiceWarehouse','PipiWorldbooks','PipiFeatures','PipiStorage','PipiAccount']){
      const module=window[key],reset=module.reset;
      module.reset=function(){window.resetAfterRestore.push(key);return reset.call(module);};
    }
    Pipi.showView('backup');
  });
  const chooser=page.waitForEvent('filechooser');
  await page.locator('#view [data-action=restore-backup]').click();
  await (await chooser).setFiles({name:'isolated-backup.json',mimeType:'application/json',buffer:Buffer.from(backup)});
  await page.locator('#overlay .modal-submit').filter({hasText:'确认恢复'}).click();
  await page.locator('#view[data-route=chats]').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.resetAfterRestore),['PipiVoiceWarehouse','PipiWorldbooks','PipiFeatures','PipiStorage','PipiAccount']);
  assert.deepEqual(errors,[]);
});

test('音色仓库全链路与人设选择音色在真实 Chrome 下完整可用并持久化', async t => {
  const { page, calls, app, personaId, errors } = await startFixture(t);

  // 1. 「我」页从「设定仓库」下方进入「音色仓库」
  await page.locator('.bottom-tabs [data-nav="me"]').click();
  await page.locator('#view[data-route="me"]').waitFor();
  const meActions = await page.locator('#view[data-route="me"] .me-content section.section:nth-of-type(2) .cell.list-item')
    .evaluateAll(nodes => nodes.map(n => n.dataset.action));
  assert.deepEqual(meActions, ['favorites', 'my-moments', 'skins', 'role-personas', 'voice-warehouse', 'manage-stickers']);
  await page.locator('#view [data-action="voice-warehouse"]').click();
  await page.locator('#view[data-route="voice-warehouse"]').waitFor();

  // 2. 空状态检查 -> 打开「+ 添加」手填音色 ID -> 试听确认 -> 存入仓库
  await page.locator('.vw-empty-card:has-text("还没有保存音色")').waitFor();
  await page.locator('[data-vw-action="open-add"]').first().click();
  await page.locator('#overlay .vw-sheet').waitFor();

  const sourceLabels = await page.locator('#vw-add-sources [data-vw-add-source]').allInnerTexts();
  assert.deepEqual(sourceLabels, ['MiniMax', 'BreezeBlue', '未启用渠道', '屁屁自己的站 · 语音']);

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
  const listPreview = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/engine/voices'&&r.request().postDataJSON()?.preview===true);
  await page.locator('.vw-row:has-text("青涩青年") [data-vw-action="preview"]').click();
  assert.match((await (await listPreview).json()).audio,/^data:audio\//);
  assert.equal(calls.length, previewBeforeList,'再次试听应复用已有音频');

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
  const pickerPreview = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/engine/voices'&&r.request().postDataJSON()?.preview===true);
  await page.locator('#overlay .rp-voice-row:has-text("青涩学长") [data-rp-preview-id]').click();
  assert.match((await (await pickerPreview).json()).audio,/^data:audio\//);
  assert.equal(calls.length, beforePickerPlay,'人设选择器复用同一音色试听缓存');
  assert.equal(await page.locator('#overlay .rp-voice-sheet').count(), 1, '试听不能关闭选择音色弹层');
  assert.equal(await page.locator('#overlay .rp-voice-row[data-rp-pick-default] input').isChecked(), true, '试听不能误选音色');

  // 选中仓库音色并保存 + 刷新持久化
  await page.locator('#overlay .rp-voice-row:has-text("青涩学长")').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#view .rp-save').isDisabled(), false);
  await saveDraft(page);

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
  const manual = { voiceId: 'custom_manual_99', voiceName: '自定义声线', voiceSourceId: '' };
  assertGroup(await saveDraft(page), manual, savedPersona);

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
  assertGroup(await saveDraft(page), { voiceId: '', voiceName: '', voiceSourceId: '' }, manual);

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

const Warehouse = require('../lib/engine/voice-warehouse.cjs');
const first = { voiceId: 'mm-first', voiceName: '同名音色', voiceSourceId: 'tts-minimax' };
const second = { ...first, voiceId: 'mm-second' };
const other = { ...first, voiceSourceId: 'tts-breeze' };
function addVoice(s, voice) {
  return Warehouse.save(s, { sourceId: voice.voiceSourceId, voiceId: voice.voiceId, name: voice.voiceName });
}
async function openVoiceTab(page, personaId) {
  await page.evaluate(id => window.Pipi.showView('role-persona-detail', id), personaId);
  await page.locator('#view .rp-segment [data-tab="voice"]').click();
}
async function choose(page, id) {
  await page.locator('#view [data-rp-action="voice"]').click();
  await page.locator('#overlay [data-rp-pick-id="' + id + '"]').click();
  await page.locator('#overlay .rp-voice-sheet').waitFor({ state: 'detached' });
}
async function saveDraft(page, status = 200) {
  const response = page.waitForResponse(r => r.url().endsWith('/api/action') &&
    r.request().postDataJSON().type === 'rolePersona.save');
  await page.locator('#view .rp-save').click();
  const result = await response;
  const payload = result.request().postDataJSON().payload;
  assert.equal(result.status(), status, JSON.stringify(payload));
  await page.waitForFunction(() => !window.PipiPersonas.busy());
  return payload;
}
function assertGroup(payload, target, expected) {
  for (const key of Object.keys(first)) {
    assert.equal(payload[key], target[key], key);
    assert.equal(payload.expectedFields[key], expected[key], '基线 ' + key);
  }
}
async function saveElsewhere(f, voice) {
  const { page, origin, personaId } = f;
  const status = await (await page.request.get(origin + '/api/status')).json();
  const r = await page.request.post(origin + '/api/action', {
    headers: { Origin: origin, 'X-CSRF-Token': status.csrfToken },
    data: { type: 'rolePersona.save', payload: { id: personaId, ...voice, expectedFields: first } }
  });
  assert.equal(r.status(), 200);
}
test('Chrome 同渠道换同名音色后 SQLite 好友仍有来源，切换 BreezeBlue 只发默认音色', async t => {
  let one, two;
  const { page, app, personaId, calls, errors } = await startFixture(t, s => {
    one = addVoice(s, first);
    two = addVoice(s, second);
  });
  await openVoiceTab(page, personaId);
  await choose(page, one);
  const initial = await saveDraft(page);
  await choose(page, two);
  const changed = await saveDraft(page);
  await page.evaluate(() => Pipi.api('/api/engine/models/assign', { assign: { tts: 'm-bb-2' } }));
  const saved = readState(app.db);
  const fallbackCount = () => require('../lib/log.cjs').recent().filter(r => r.message === 'voice_source_mismatch_fallback').length;
  const before = fallbackCount();
  const result = await require('../lib/engine/actions.cjs').execute('send_voice', { text: '晚安。' }, {
    roleId: saved.roles[0].id, getState: () => saved, mutate: fn => ({ value: fn(saved) })
  });
  assert.equal(result.delivered, 'voice');
  const sent = calls.filter(c => c.url.startsWith('/breeze/'));
  assert.equal(sent.filter(c => c.url.includes('mm-second') || JSON.stringify(c.body).includes('mm-second')).length, 0, JSON.stringify(sent));
  assert.equal(sent.length, 1);
  assert.equal(new URL(sent[0].url, 'http://localhost').pathname, '/breeze/v1/text-to-speech/bb_warm_01');
  assert.equal(fallbackCount(), before + 1);
  assertGroup(initial, first, { voiceId: null, voiceName: null, voiceSourceId: '' });
  assertGroup(changed, second, first);
  for (const row of [saved.rolePersonas[0], saved.roles[0]]) {
    assert.equal(row.voiceId, 'mm-second');
    assert.equal(row.voiceSourceId, 'tts-minimax');
  }
  assert.deepEqual(errors, []);
});
test('Chrome 只改来源期间另一端换 ID，保存冲突且保留另一端人设、好友和本地草稿', async t => {
  let target;
  const f = await startFixture(t, s => {
    addVoice(s, first);
    addVoice(s, second);
    target = addVoice(s, other);
    S.apply(s, 'rolePersona.save', { id: s.rolePersonas[0].id, ...first });
  });
  const { page, app, personaId } = f;
  await openVoiceTab(page, personaId);
  await choose(page, target);
  await saveElsewhere(f, second);
  const payload = await saveDraft(page, 409);
  assertGroup(payload, other, first);
  const saved = readState(app.db);
  for (const row of [saved.rolePersonas[0], saved.roles[0]]) {
    assert.equal(row.voiceSourceId, 'tts-minimax');
    assert.equal(row.voiceId, 'mm-second');
  }
  assert.ok(await page.locator('#view .rp-save').isEnabled());
  assert.deepEqual(f.errors, []);
});
test('Chrome 只改核心人设不提交音色，不覆盖另一端刚保存的音色', async t => {
  const f = await startFixture(t, s => S.apply(s, 'rolePersona.save', { id: s.rolePersonas[0].id, ...first }));
  const { page, app, personaId } = f;
  await page.evaluate(id => Pipi.showView('role-persona-detail', id), personaId);
  await page.locator('#view [data-rp-action="write"]').click();
  await page.locator('#overlay .rp-writer textarea').fill('更新后的正文');
  await page.locator('#overlay .modal-back').click();
  await saveElsewhere(f, second);
  const payload = await saveDraft(page);
  assert.deepEqual(Object.keys(payload.expectedFields), ['prompt']);
  assert.deepEqual(Object.keys(payload).sort(), ['expectedFields', 'id', 'prompt']);
  const saved = readState(app.db);
  assert.equal(saved.rolePersonas[0].prompt, '更新后的正文');
  assert.equal(saved.roles[0].voiceId, second.voiceId);
  assert.equal(saved.roles[0].voiceSourceId, first.voiceSourceId);
  assert.deepEqual(f.errors, []);
});
test('Chrome 慢收藏响应在删除之后返回，列表与 SQLite 仍然都只有甲', { timeout: 30000 }, async t => {
  let a, b;
  const { page, app, errors } = await startFixture(t, s => {
    a = addVoice(s, first);
    b = addVoice(s, second);
  });
  const pending = Promise.withResolvers(), release = Promise.withResolvers();
  await page.route('**/api/engine/voice-warehouse/' + a, async route => {
    const response = await route.fetch();
    pending.resolve(await response.json());
    await release.promise;
    await route.fulfill({ response });
  });
  await page.evaluate(() => Pipi.showView('voice-warehouse'));
  const row = id => page.locator('#view .vw-row[data-vid="' + id + '"]');
  const favorite = row(a).locator('[data-vw-action="favorite"]');
  try {
    await favorite.click();
    assert.equal((await pending.promise).voices.length, 2);
    await row(b).locator('[data-vw-action="delete"]').click();
    await page.locator('#overlay .alert-dialog button:has-text("删除")').click();
    await row(b).waitFor({ state: 'detached' });
    await page.evaluate(() => Pipi.afterOverlayBack());
    // Even a subsequent SSE refresh must not mask a stale frame.
    await page.evaluate(id => {
      window.reappeared = false;
      new MutationObserver(() => {
        if (document.querySelector('#view .vw-row[data-vid="' + id + '"]')) window.reappeared = true;
      }).observe(document.querySelector('#view'), { childList: true, subtree: true });
    }, b);
  } finally {
    release.resolve();
  }
  await row(a).locator('[data-vw-action="favorite"]:enabled').waitFor();
  const ids = await page.locator('#view .vw-row').evaluateAll(nodes => nodes.map(n => n.dataset.vid));
  assert.deepEqual(readState(app.db).voiceWarehouse.map(v => v.id), [a]);
  assert.deepEqual(ids, [a]);
  assert.equal(await page.evaluate(() => window.reappeared), false);
  assert.equal(await favorite.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => Pipi.getState().voiceWarehouse.map(v => v.id)), [a]);
  assert.deepEqual(errors, []);
});
test('Chrome 我页从本机缓存刷新后仍显示音色仓库 5 个', async t => {
  const { page, app, errors } = await startFixture(t, s => {
    for (let i = 1; i <= 5; i++) addVoice(s, { ...first, voiceId: 'mm-' + i });
  });
  await page.locator('.bottom-tabs [data-nav="me"]').click();
  const entry = page.locator('#view[data-route="me"] [data-action="voice-warehouse"]');
  assert.match(await entry.innerText(), /5 个/);
  assert.equal(await page.evaluate(() => PipiStateSync.client.persist()), true);
  assert.deepEqual(await page.evaluate(async () => {
    const { state } = (await PipiLocalCache.load(PipiLocalCache.scope)).checkpoint;
    return [state.voiceWarehouseCount, 'voiceWarehouse' in state];
  }), [5, false]);
  await page.reload();
  await entry.waitFor();
  await page.waitForFunction(() => PipiStateSync.client?.confirmed);
  await entry.filter({ hasText: '5 个' }).waitFor({ timeout: 3500 });

  // Simulate an existing installation whose compact checkpoint predates the count.
  assert.equal(await page.evaluate(async () => {
    const old = structuredClone(PipiStateSync.client.checkpoint());
    delete old.state.voiceWarehouse;
    delete old.state.voiceWarehouseCount;
    return PipiLocalCache.saveCheckpoint(old.scope, old);
  }), true);
  await page.reload();
  await entry.waitFor();
  await page.waitForFunction(() => PipiStateSync.client?.confirmed && !PipiStateSync.needsMetadata());
  await entry.filter({ hasText: '5 个' }).waitFor({ timeout: 3500 });
  assert.equal(readState(app.db).voiceWarehouse.length, 5);
  assert.deepEqual(errors, []);
});

test('Chrome 从渠道获取音色列表，点选试听后存入音色仓库', async t => {
  const { page, calls, errors } = await startFixture(t, seed => {
    const ai = seed.settings.ai;
    const base = new URL(ai.sources.find(s => s.id === 'tts-breeze').baseUrl).origin;
    ai.sources.push({ id: 'tts-relay', kind: 'tts', name: '中转站', baseUrl: base + '/relay/v1', key: 'synthetic-key-relay', template: 'pipi' });
    ai.models.push({ id: 'm-relay', sourceId: 'tts-relay', kind: 'tts', model: 'breeze-tts-2', voice: '', enabled: true, capabilities: [] });
    ai.assign.tts = 'm-relay';
    Models.save(seed, ai);
  });
  await page.locator('.bottom-tabs [data-nav="me"]').click();
  await page.locator('#view[data-route="me"]').waitFor();
  await page.locator('#view [data-action="voice-warehouse"]').click();
  await page.locator('#view[data-route="voice-warehouse"]').waitFor();
  await page.locator('.topbar [data-vw-action="open-add"]').click();
  await page.locator('#overlay .vw-sheet').waitFor();
  const rows = page.locator('#vw-add-fetched [data-vw-fetched-voice]');
  await rows.first().waitFor();
  assert.equal(await page.locator('#vw-fetch-status').innerText(), '共 2 个音色，点一下自动填入，可先试听');
  assert.match((await rows.allInnerTexts()).join('|'), /樱桃/);
  await page.locator('#vw-add-fetched [data-vw-fetched-play="Cherry"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#vw-add-fetched .vw-icon-btn.is-playing').length === 1);
  assert.match(calls.at(-1).url, /^\/relay\/v1\/text-to-speech\/Cherry\?/);
  assert.match(calls.at(-1).url, /output_format=mp3/);
  await page.locator('#vw-add-fetched [data-vw-fetched-voice="Cherry"]').click();
  assert.equal(await page.locator('#vw-add-voice-id').inputValue(), 'Cherry');
  assert.equal(await page.locator('#vw-add-voice-name').inputValue(), '樱桃');
  await page.locator('[data-vw-add-save]').click();
  await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });
  await page.locator('.vw-row:has-text("樱桃")').waitFor();
  await page.locator('.topbar [data-vw-action="open-add"]').click();
  await page.locator('#vw-add-fetched [data-vw-fetched-voice="Cherry"]').waitFor();
  assert.match(await page.locator('#vw-add-fetched [data-vw-fetched-voice="Cherry"]').innerText(), /已入库/);
  await page.locator('#vw-add-fetched [data-vw-fetched-voice="Cherry"]').click();
  await page.locator('#vw-add-error:has-text("这个音色已经在仓库里了")').waitFor();
  assert.deepEqual(errors, []);
});

test('Chrome 添加音色刷新有加载反馈，未启用模型的渠道给出跳转入口', async t => {
  const { page, errors } = await startFixture(t, seed => {
    const ai = seed.settings.ai;
    const base = new URL(ai.sources.find(s => s.id === 'tts-breeze').baseUrl).origin;
    ai.sources.push({ id: 'tts-relay', kind: 'tts', name: '中转站', baseUrl: base + '/relay/v1', key: 'synthetic-key-relay', template: 'pipi' });
    ai.models.push({ id: 'm-relay', sourceId: 'tts-relay', kind: 'tts', model: 'breeze-tts-2', voice: '', enabled: true, capabilities: [] });
    ai.assign.tts = 'm-relay';
    Models.save(seed, ai);
  });
  await page.locator('.bottom-tabs [data-nav="me"]').click();
  await page.locator('#view[data-route="me"]').waitFor();
  await page.locator('#view [data-action="voice-warehouse"]').click();
  await page.locator('#view[data-route="voice-warehouse"]').waitFor();
  await page.locator('.topbar [data-vw-action="open-add"]').click();
  await page.locator('#overlay .vw-sheet').waitFor();
  await page.locator('#vw-add-fetched [data-vw-fetched-voice]').first().waitFor();
  const refresh = page.locator('[data-vw-add-refresh]');
  assert.equal((await refresh.innerText()).trim(), '刷新');
  await refresh.click();
  await page.waitForFunction(() => { const b = document.querySelector('[data-vw-add-refresh]'); return b && b.disabled && b.innerText.trim() === '获取中'; });
  assert.equal(await page.locator('.vw-fetched-skeleton').count(), 3);
  assert.equal(await page.locator('#vw-fetch-status').innerText(), '正在从渠道获取音色…');
  await page.locator('#vw-add-fetched [data-vw-fetched-voice]').first().waitFor();
  assert.equal(await refresh.isDisabled(), false);

  await page.locator('#vw-add-sources [data-vw-add-source="tts-unready"]').click();
  await page.waitForFunction(() => document.querySelector('#vw-fetch-box')?.classList.contains('is-error'));
  assert.equal(await page.locator('#vw-fetch-status').innerText(), '这个渠道还没有启用的语音模型');
  assert.match(await page.locator('#vw-fetch-hint').innerText(), /手动填写音色 ID/);
  assert.equal(await refresh.isDisabled(), false);
  await page.locator('#vw-fetch-action:has-text("去模型仓库启用")').click();
  await page.locator('#overlay .vw-sheet').waitFor({ state: 'detached' });
  await page.locator('#view[data-route="providers"]').waitFor();
  assert.deepEqual(errors, []);
});
