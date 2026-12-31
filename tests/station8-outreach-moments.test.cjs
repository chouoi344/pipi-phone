// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const S = require('../lib/state.cjs');
const R = require('../lib/engine/registry.cjs');
const O = require('../lib/engine/modules/outreach.cjs');
const L = require('../lib/engine/modules/life-moments.cjs');
const J = require('../lib/engine/chat-moment-jobs.cjs');
const Receipt = require('../lib/engine/tool-receipt.cjs');
const Runtime = require('../lib/engine/runtime.cjs');
const Providers = require('../lib/providers.cjs');
const E = require('../lib/engine/execution.cjs');

const AT = Date.parse('2026-12-30T14:30:00+08:00');
const IMG = c => '/api/media/' + c.repeat(64) + '.png';

function mkFixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-s8-'));
  const s = S.initial();
  R.ensure(s);
  s.settings.timezone = 'Asia/Shanghai';
  for (const id of ['actions', 'selfie', 'schedule', 'outreach']) {
    s.settings.modules[id] = { ...R.values(s, id), enabled: true };
  }
  s.settings.modules.schedule.chatChangeEnabled = false;
  s.settings.modules.schedule.autoGenerate = false;
  S.apply(s, 'role.save', { name: '林舟', momentsAutoEnabled: true, outreachEnabled: true });
  const roleId = s.roles[0].id;
  s.roles[0].faceReferences = [IMG('a')];
  s.settings.ai.sources.push({ id: 'mock', name: 'mock', baseUrl: 'https://isolated.invalid/v1', key: 'k' });
  s.settings.ai.models.push(
    { id: 'chat-v', kind: 'chat', model: 'chat-v', sourceId: 'mock', capabilities: ['text', 'image', 'tool_use'] },
    { id: 'img-1', kind: 'image', model: 'img-1', sourceId: 'mock' }
  );
  s.settings.ai.assign.chat = 'chat-v';
  s.settings.ai.assign.caption = 'chat-v';
  s.settings.ai.assign.image = 'img-1';
  s.engine.data.schedule = {
    days: {
      [roleId]: {
        timelineVersion: 2,
        day: '2026-12-30',
        outfit: '米白针织衫',
        mood: '轻松',
        slots: [
          { startAt: AT - 3600000, endAt: AT + 3600000, activity: '在书店看书', scene: '靠窗书桌', phone: 'free', restType: 'none' }
        ]
      }
    }
  };
  t.after(() => {
    require('../lib/engine/memory-store.cjs').close(dataDir);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  return { s, roleId, role: s.roles[0], dataDir, mutate: fn => ({ value: fn(s), state: s }) };
}

test('第 8 站 8.1：afterReceive 不再扫字眼误锁，pause_outreach 由模型显式控制、权限隔离且新消息自动解锁', async t => {
  const { s, roleId, role, mutate } = mkFixture(t);
  const ctx = { roleId, getState: () => s, mutate, now: () => AT, liveChat: true };

  // 1. Third-party speech & resume phrases never auto-lock
  for (const text of [
    '刚才跟同事约好，两小时后再聊，你不用等，随时找我。',
    '老板说，两小时后再聊，结果他自己先跑了。',
    '等我忙完，但我有空了。',
    '我去开会了，两小时后再聊。'
  ]) {
    const m = S.message(s, role, 'user', text, 'text', { status: 'pending', createdAt: AT });
    O.hooks.afterReceive({ ...ctx, now: AT });
    m.status = 'sent';
    assert.equal(s.engine.data.outreach?.holds?.[roleId], undefined, text);
  }

  // 2. Exposed in live chat when enabled, hidden when outreach disabled or non-liveChat
  assert.ok(R.tools(s, role, null, { liveChat: true }).some(item => item.function.name === 'pause_outreach'));
  assert.equal(R.tools(s, role, null, { liveChat: false }).some(item => item.function.name === 'pause_outreach'), false);
  s.roles[0].outreachEnabled = false;
  assert.equal(R.tools(s, role, null, { liveChat: true }).some(item => item.function.name === 'pause_outreach'), false);
  await assert.rejects(R.executeTool('pause_outreach', { minutes: 30 }, ctx), { code: 'TOOL_UNAVAILABLE' });
  s.roles[0].outreachEnabled = true;
  await assert.rejects(R.executeTool('pause_outreach', { minutes: 30 }, { ...ctx, liveChat: false }), { code: 'TOOL_UNAVAILABLE' });
  await assert.rejects(R.executeTool('pause_outreach', { minutes: 30 }, { ...ctx, outreachTicket: { id: 't1' } }), { code: 'TOOL_UNAVAILABLE' });

  // 3. Input validation on minutes & reason
  for (const bad of [{ minutes: 0 }, { minutes: 1441 }, { minutes: 1.5 }, { minutes: '60' }, { reason: '长'.repeat(201) }]) {
    await assert.rejects(R.executeTool('pause_outreach', bad, ctx), { code: 'TOOL_ARGUMENT_INVALID' }, JSON.stringify(bad));
  }

  // 4. Explicit minutes + default holdMinutes + receipt timezone formatting
  const msg = S.message(s, role, 'user', '我去开会了，两小时后再聊', 'text', { status: 'sent', createdAt: AT });
  const r1 = await R.executeTool('pause_outreach', { minutes: 120, reason: '开会两小时' }, { ...ctx, targetId: msg.id });
  assert.equal(r1.paused, true);
  assert.equal(r1.minutes, 120);
  assert.match(r1.untilText, /2026-12-30.*16:30.*Asia\/Shanghai/);
  assert.equal(s.engine.data.outreach.holds[roleId].durationMinutes, 120);
  assert.equal(s.engine.data.outreach.holds[roleId].messageId, msg.id);
  const utcReceipt = Receipt.toolResultForModel('pause_outreach', r1, {}, false, { timezone: 'UTC' });
  assert.match(utcReceipt.untilText, /2026-12-30.*08:30.*UTC/);

  // Recall of triggering message clears hold
  O.detachMessages(s, roleId, [msg]);
  assert.equal(s.engine.data.outreach.holds[roleId], undefined);

  // Default holdMinutes adapts when settings change
  await R.executeTool('pause_outreach', { reason: '先去忙会儿' }, ctx);
  assert.equal(s.engine.data.outreach.holds[roleId].durationMinutes, undefined);
  assert.equal(s.engine.data.outreach.holds[roleId].dueAt, AT + 60 * 60000);
  R.apply(s, 'outreach', { holdMinutes: 45 }, AT + 60000);
  assert.equal(s.engine.data.outreach.holds[roleId].dueAt, AT + 45 * 60000);

  // New user message lifts active hold automatically
  S.message(s, role, 'user', '忙完回来啦', 'text', { status: 'pending', createdAt: AT + 120000 });
  O.hooks.afterReceive({ ...ctx, now: AT + 120000 });
  assert.equal(s.engine.data.outreach.holds[roleId], undefined);
});

test('第 8 站 8.2：朋友圈放行普通词句与普通数字、守住真隐私，且聊天新拍发圈图不再被日常日程或关穿搭卡死', async t => {
  const { s, roleId, role } = mkFixture(t);

  // Benign text allowed
  for (const ok of [
    '刚看完一本《幸福的密码》，结尾好温柔。',
    '这期视频终于摸到流量密码了哈哈',
    '今天游戏打上 100000 分了！',
    '今天打卡 20261230，天气超好',
    '明天要续办身份证，早点睡',
    '刚才收了三次验证码才登进去',
    '刚填完家庭住址表单，歇会儿',
    '换了新手机号，回头发给你'
  ]) {
    assert.equal(L.publicText(ok), ok, ok);
  }

  // Real private data stays blocked
  for (const secret of [
    '我手机号是 13812345678',
    '电话 139-0000-0000',
    '国际号 +86 138 0013 8000',
    '身份证 110 101 1990 0101 1234',
    'WiFi 密码是 88481234',
    '密码 88481234',
    '密码RoseLamp@7',
    '验证码 492018',
    '验证码492018',
    '家庭住址：阳光路12号3单元',
    '详细地址 朝阳区星海路88号',
    'api_key=sk-1234567890',
    '邮箱 test@example.com',
    'https://example.test/private'
  ]) {
    assert.throws(() => L.publicText(secret), { code: 'MOMENT_PRIVATE_QUOTE' }, secret);
  }

  // Chat-moment photo unblocked on benign schedule words, useScheduleOutfit=false, no schedule, nap
  for (const [label, setup] of [
    ['日程含好友本名', st => { st.engine.data.schedule.days[roleId].slots[0].activity = '林舟在书店看书'; }],
    ['日程含几点几分', st => { st.engine.data.schedule.days[roleId].slots[0].activity = '14:00 喝下午茶'; }],
    ['日程含几号', st => { st.engine.data.schedule.days[roleId].slots[0].activity = '在3号咖啡馆喝茶'; }],
    ['日程含和朋友吃饭', st => { st.engine.data.schedule.days[roleId].slots[0].activity = '和朋友一起吃饭'; }],
    ['关日程穿搭开关', st => { st.settings.modules.selfie.useScheduleOutfit = false; }],
    ['无今日日程', st => { delete st.engine.data.schedule.days[roleId]; }],
    ['午休时段', st => { st.engine.data.schedule.days[roleId].slots[0].restType = 'nap'; }],
    ['日程含保密词但模型自带干净画面描述', st => {
      S.message(st, st.roles[0], 'user', '请保密，木盒里的铜钥匙', 'text', { createdAt: AT - 5000 });
      st.engine.data.schedule.days[roleId].slots[0].activity = '木盒里的铜钥匙';
      st.engine.data.schedule.days[roleId].slots[0].scene = '木盒里的铜钥匙';
    }]
  ]) {
    const copy = structuredClone(s);
    setup(copy);
    assert.equal(J.available(copy, copy.roles[0], AT), true, label);
    copy.engine.data.execution = { runs: { r1: { id: 'r1', kind: 'chat', roleId } }, actions: [] };
    const u = S.message(copy, copy.roles[0], 'user', '发条带图朋友圈吧', 'text', { createdAt: AT });
    const res = J.accept(copy, {
      roleId, liveChat: true, postIntent: 'p1', executionId: 'r1', now: () => AT,
      liveRequestIds: new Set([u.id]), roleMessage: (_, id) => copy.messages.find(m => m.id === id), dataDir: null
    }, '窗外晚霞真好看', 'selfie', '靠窗拍一张晚霞自拍');
    assert.equal(res.pending, true, label);
    assert.equal(res.photo, 'selfie', label);
  }

  // Dirty schedule with NO imagePrompt must still be blocked
  const dirty = structuredClone(s);
  S.message(dirty, dirty.roles[0], 'user', '请保密，木盒里的铜钥匙', 'text', { createdAt: AT - 5000 });
  dirty.engine.data.schedule.days[roleId].slots[0].activity = '木盒里的铜钥匙';
  dirty.engine.data.execution = { runs: { r1: { id: 'r1', kind: 'chat', roleId } }, actions: [] };
  const u = S.message(dirty, dirty.roles[0], 'user', '发条自拍朋友圈', 'text', { createdAt: AT });
  assert.throws(() => J.accept(dirty, {
    roleId, liveChat: true, postIntent: 'p1', executionId: 'r1', now: () => AT,
    liveRequestIds: new Set([u.id]), roleMessage: (_, id) => dirty.messages.find(m => m.id === id), dataDir: null
  }, '今天开心', 'selfie', undefined), { code: 'MOMENT_PRIVATE_QUOTE' });
});

test('第 8 站 8.3：发圈路线听模型选定、取消暗中配文重写、生图失败不静默发纯文字（包括无日程与关穿搭）', async t => {
  const { s: base, roleId, dataDir } = mkFixture(t);
  let state = structuredClone(base);
  state.roles[0].momentsAutoEnabled = false;
  state.roles[0].outreachEnabled = false;
  state.settings.modules.outreach.enabled = false;
  state.settings.modules.selfie.useScheduleOutfit = false;
  delete state.engine.data.schedule.days[roleId];

  const shots = [];
  let failNext = false;
  t.mock.method(Providers, 'generateImage', async (_s, prompt, opts) => {
    opts.beforeRequest?.();
    shots.push({ prompt, refs: opts.references });
    if (failNext) throw Object.assign(new Error('模拟生图报错'), { code: 'PROVIDER_ERROR', upstreamStatus: 400 });
    return IMG('c');
  });

  const responses = [
    { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'post_moment', arguments: JSON.stringify({ text: '阳台的咖啡香气。', photo: 'scene', imagePrompt: '我端着一杯热拿铁靠在窗边看晚霞' }) } }] },
    { content: '发好啦。' },
    { content: null, tool_calls: [{ id: 'c2', type: 'function', function: { name: 'post_moment', arguments: JSON.stringify({ text: '晚风吹过树梢。', photo: 'selfie', imagePrompt: '傍晚阳台自拍' }) } }] },
    { content: '我去拍一下。' }
  ];
  const config = { id: 'chat-v', sourceId: 'mock', model: 'chat-v', maxContextTokens: 128000, capabilities: ['text', 'image', 'tool_use'] };
  const getState = () => structuredClone(state);
  const mutate = fn => { const next = getState(); const value = fn(next); state = next; return { value, state: getState() }; };
  let seenPhotoEnum = null;
  const modelApi = {
    resolve: () => config,
    call: async (_, r) => {
      await r.prepareMessages(config, r.messages);
      r.beforeRequest?.();
      const postTool = r.tools?.find(item => item.function.name === 'post_moment');
      if (postTool?.function.parameters.properties.photo) seenPhotoEnum = postTool.function.parameters.properties.photo.enum;
      return { model: config, modelId: config.id, message: { role: 'assistant', ...(responses.shift() || { content: '好呀' }) } };
    }
  };
  const runtime = Runtime.create({ getState, mutate, dataDir, modelApi, now: () => AT });
  t.after(() => runtime.close());

  async function chat(content) {
    const target = mutate(st => S.message(st, S.role(st, roleId), 'user', content, 'text', { status: 'pending', createdAt: AT })).value;
    runtime.enqueue(roleId, target.id);
    for (let i = 0; i < 600 && (runtime.isBusy(roleId) || runtime.backgroundBusy); i++) await delay(5);
  }

  // 1. Clean 4-value enum, works with no schedule & useScheduleOutfit=false, scene stays 0 face refs!
  await chat('发条晚霞朋友圈吧');
  assert.deepEqual(seenPhotoEnum, ['selfie', 'scene', 'food', 'outfit']);
  assert.equal(shots.length, 1);
  assert.deepEqual(shots[0].refs, []);
  assert.equal(state.moments.length, 1);
  assert.equal(state.moments[0].content, '阳台的咖啡香气。');
  assert.deepEqual(state.moments[0].images, [IMG('c')]);

  // 2. Image generation failure does NOT silently drop photo into text-only post!
  failNext = true;
  await chat('再发一条自拍朋友圈');
  assert.equal(shots.length, 2);
  assert.deepEqual(shots[1].refs, [IMG('a')]);
  assert.equal(state.moments.length, 1);
  const lastAction = E.data(state).actions.filter(a => a.name === 'post_moment').at(-1);
  assert.equal(lastAction.result.status, 'failed');
});

test('第 8 站独立复审回归：隐私变体防绕过与防500条误杀、pause_outreach重试/去重/范围锁/旧消息重试、旧*_required历史保留', async t => {
  const { s, roleId, role, mutate } = mkFixture(t);
  const Tools = require('../lib/provider-tool-calls.cjs');

  // 1a. Privacy bypasses caught (direct + omitted-label + 10-digit international)
  for (const [chatText, leakedMoment] of [
    ['我的密码是hello123！', '今天试了一下hello123'],
    ['密码：【Abc9988】', '今天用了Abc9988'],
    ['密码是‘secret99’', '今天说了secret99'],
    ['密码是(secret99)', '刚才提到secret99'],
    ['验证码492018', '记个数字492018'],
    ['密码Abc9988', '刚才用的Abc9988'],
    ['验证码【492018】', '这个数字492018'],
    ['验证码「492018」', '这个数字492018'],
    ['密码“Abc12345”', '这个词Abc12345'],
    ['密码 「Abc123」', '这个词Abc123'],
    ['密码 !ab123', '刚才看到!ab123'],
    ['密码 ab.cd12', '刚才看到ab.cd12'],
    ['密码!abc123', '刚才看到!abc123'],
    ['家庭住址 朝阳区星海路88号', '想去朝阳区星海路88号']
  ]) {
    assert.throws(() => L.publicText(chatText), { code: 'MOMENT_PRIVATE_QUOTE' }, 'direct ' + chatText);
    const copy = structuredClone(s);
    S.message(copy, copy.roles[0], 'user', chatText);
    assert.throws(() => L.assertNoPrivateQuote(copy, roleId, leakedMoment), { code: 'MOMENT_PRIVATE_QUOTE' }, 'omitted ' + chatText + ' -> ' + leakedMoment);
  }
  assert.throws(() => L.publicText('电话 +65 9123 4567'), { code: 'MOMENT_PRIVATE_QUOTE' });
  assert.equal(L.publicText('打卡 +20261230'), '打卡 +20261230');

  // 1b. Normal Chinese questions / parentheticals / spaced remarks do NOT trigger or poison 500 messages
  const benignChatAndMoment = [
    ['密码为什么不对', '为什么不对呢'],
    ['验证码为什么收不到', '为什么收不到邮件'],
    ['我的手机号为什么收不到短信', '收不到短信'],
    ['密码是什么来着', '不知道明天干什么'],
    ['密码是不是太简单了', '是不是太简单了'],
    ['这个暗号是不是很有趣', '是不是很有趣'],
    ['今天改了密码 真麻烦', '出门排队真麻烦'],
    ['刚才收不到验证码 好烦', '下雨天好烦'],
    ['家庭住址 还没填', '表格还没填完'],
    ['刚才改了密码（差点忘了）', '差点忘了买牛奶'],
    ['忘记密码！2026年见', '2026年见'],
    ['今天又忘了密码[捂脸]', '今天出门忘带伞[捂脸]'],
    ['收不到验证码[笑哭]', '哈哈笑哭了'],
    ['这是什么流量密码[狗头]', '哈哈[狗头]'],
    ['忘记密码！WiFi连不上了', 'WiFi连不上了'],
    ['别再问我流量密码！Haha', 'Haha真好玩'],
    ['家庭住址 我早就知道了', '早就知道了'],
    ['详细地址 难道也要填', '难道也要填']
  ];
  for (const [chatText, futureMoment] of benignChatAndMoment) {
    assert.equal(L.publicText(chatText), chatText, 'direct benign ' + chatText);
    const copy = structuredClone(s);
    S.message(copy, copy.roles[0], 'user', chatText);
    assert.doesNotThrow(() => L.assertNoPrivateQuote(copy, roleId, futureMoment), 'no poison ' + chatText + ' -> ' + futureMoment);
  }

  // 2. pause_outreach retry after failure, same-batch dedupe, non-liveChat guard (undefined/reminder/outreach), empty reason fallback, older-message retry
  const runId = 'chat:' + roleId + ':m1';
  E.start(s, { id: runId, roleId, kind: 'chat', now: AT });
  s.engine.data.execution.runs[runId].targetId = 'm1';
  const execCtx = { roleId, executionId: runId, targetId: 'm1', getState: () => s, mutate, now: () => AT, liveChat: true };
  s.roles[0].outreachEnabled = false;
  await assert.rejects(E.execute('pause_outreach', { minutes: 60 }, execCtx, (n, a, c) => R.executeTool(n, a, c)), { code: 'TOOL_UNAVAILABLE' });
  s.roles[0].outreachEnabled = true;
  const retried = await E.execute('pause_outreach', { minutes: 60 }, execCtx, (n, a, c) => R.executeTool(n, a, c));
  assert.equal(retried.paused, true);
  assert.equal(retried.minutes, 60);
  // Same-batch identical call reuses receipt (does not re-run)
  let runs = 0;
  const reused = await E.execute('pause_outreach', { minutes: 60 }, execCtx, async () => { runs++; return { paused: true }; });
  assert.equal(runs, 0);
  assert.deepEqual(reused, retried);

  // Undefined liveChat / reminder / outreach contexts are blocked in BOTH definitions and execute
  assert.equal(R.tools(s, role, null, { liveChat: undefined }).some(x => x.function.name === 'pause_outreach'), false);
  assert.equal(R.tools(s, role, null, { kind: 'reminder' }).some(x => x.function.name === 'pause_outreach'), false);
  assert.equal(R.tools(s, role, null, { jobId: 'j1' }).some(x => x.function.name === 'pause_outreach'), false);
  await assert.rejects(async () => O.tools[0].execute('pause_outreach', { minutes: 30 }, { roleId, getState: () => s, mutate, kind: 'reminder', jobId: 'j1', now: AT }), { code: 'TOOL_UNAVAILABLE' });
  await assert.rejects(async () => O.tools[0].execute('pause_outreach', { minutes: 30 }, { roleId, getState: () => s, mutate, liveChat: undefined, now: AT }), { code: 'TOOL_UNAVAILABLE' });

  // Omitted reason produces clean generic wait prompt (no awkward "对方说过「对方请先等一等」")
  const m1 = S.message(s, role, 'user', '我去忙一会儿', 'text', { status: 'sent', createdAt: AT });
  await R.executeTool('pause_outreach', { minutes: 60 }, { roleId, targetId: m1.id, getState: () => s, mutate, now: () => AT, liveChat: true });
  assert.equal(s.engine.data.outreach.holds[roleId].reason, '');
  s.settings.modules.outreach.quietHoursEnabled = false;
  s.settings.modules.outreach.mode = 'custom';
  const trig = O.pickTrigger(s, role, O.effectiveSettings(s, roleId, null), null, s.engine.data.outreach.records[roleId] ?? {}, '2026-12-30', AT + 60 * 60000, m1, m1);
  assert.equal(trig?.kind, 'hold');
  assert.doesNotMatch(trig.reason, /对方说过「对方请先等一等」/);
  assert.match(trig.reason, /已等待60分钟/);

  // Retrying an older failed user message does NOT overwrite receivedId or wipe a newer hold
  s.engine.data.outreach.records[roleId] = { day: '2026-12-30', lastUserAt: AT, receivedId: m1.id, unanswered: 0, unansweredMsgs: [], firedKeys: [] };
  const older = S.message(s, role, 'user', '更早的失败消息', 'text', { status: 'pending', createdAt: AT - 120000 });
  O.hooks.afterReceive({ roleId, getState: () => s, mutate, now: AT + 10000 });
  assert.ok(s.engine.data.outreach.holds[roleId], 'older retry must not clear newer hold');
  assert.equal(s.engine.data.outreach.records[roleId].receivedId, m1.id, 'older retry must not overwrite receivedId');
  older.status = 'sent';

  // Queued follow-up message sent during LLM latency (createdAt < hold.createdAt) MUST lift m1's hold
  const m2 = S.message(s, role, 'user', '算了取消开会了，我回来了', 'text', { status: 'pending', createdAt: AT + 2000 });
  s.engine.data.outreach.holds[roleId] = { durationMinutes: 120, reason: '开会', messageId: m1.id, createdAt: AT + 5000, dueAt: AT + 5000 + 120 * 60000, attempts: 0 };
  O.hooks.afterReceive({ roleId, getState: () => s, mutate, now: AT + 6000 });
  assert.equal(s.engine.data.outreach.holds[roleId], undefined, 'queued follow-up new message must lift m1 hold');
  m2.status = 'sent';

  // 3. transcriptArguments preserves legacy *_required photo normalized to clean kind
  const projected = JSON.parse(Tools.transcriptArguments('post_moment', JSON.stringify({ text: '晚安', photo: 'selfie_required', imagePrompt: '阳台自拍' })));
  assert.deepEqual(projected, { text: '晚安', photo: 'selfie' });
});

