// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const Worldbook = require('../lib/engine/worldbook.cjs');
const Pipeline = require('../lib/engine/pipeline.cjs');
const Response = require('../lib/engine/response.cjs');
const Outreach = require('../lib/engine/modules/outreach.cjs');
const Stickers = require('../lib/engine/stickers.cjs');
const Actions = require('../lib/engine/actions.cjs');
const Connection = require('../public/connection-state.js');
const Network = require('../public/network-request.js');
const { sampleState } = require('../scripts/sample-data.cjs');

test('Issue 1: assistant sticker history omits tags/usage/description/visibleText template', () => {
  const semantic = {
    status: 'ready',
    meaning: '根本懒得理你',
    tags: ['傲娇', '调侃', '戏谑', '嫌弃', '搞笑'],
    usage: '用于好友闲聊互怼、故意装高冷不理人，或对无聊言论表示敷衍与冷漠时。',
    description: '一只灰黑色的卡通鸟张开双翅，脖子上戴着白色围脖，半耷拉着眼睛露出鄙视嫌弃的神情，上方写有文字。',
    visibleText: '鸟都不鸟你'
  };
  const state = { stickerSemantics: { [Stickers.key('BIRD')]: semantic }, wallet: { transactions: [] } };
  const assistantMsg = {
    id: 'm1', roleId: 'r1', sender: 'assistant', type: 'image', content: 'BIRD', status: 'sent', createdAt: 1000,
    meta: { stickerId: 'bird1', stickerSemantic: semantic }
  };
  const userMsg = {
    id: 'm2', roleId: 'r1', sender: 'user', type: 'image', content: 'BIRD', status: 'sent', createdAt: 2000,
    meta: { stickerId: 'bird1', stickerSemantic: semantic }
  };
  const renderedAssistant = Pipeline.render(state, assistantMsg, false, undefined, undefined, { omitTime: true });
  const renderedUser = Pipeline.render(state, userMsg, false, undefined, undefined, { omitTime: true });

  assert.equal(renderedAssistant.content, '（表情包）根本懒得理你');
  assert.doesNotMatch(renderedAssistant.content, /标签：|场景：|图中文字：|灰黑色/);
  assert.equal(renderedUser.content, '（表情包）根本懒得理你「鸟都不鸟你」');
  assert.doesNotMatch(renderedUser.content, /标签：|场景：|图中文字：|灰黑色/);

  // Worldbook scanning still gets the full metadata.
  const fullDesc = Worldbook.stickerDescription(state, assistantMsg);
  assert.match(fullDesc, /标签：傲娇/);
  assert.match(fullDesc, /场景：用于好友/);
});

test('Issue 1: dialogueText strips leaked sticker metadata and keeps glued real reply', () => {
  const leaked = [
    '（表情包）根本懒得理你；标签：傲娇、调侃、戏谑、嫌弃、搞笑；场景：用于好友闲聊互怼、故意装高冷不理人，或对无聊言论表示敷衍与冷漠时。；一只灰黑色的卡通鸟张开双翅，脖子上戴着白色围脖，半耷拉着眼睛露出鄙视嫌弃的神情，上方写有文字。；图中文字：鸟都不鸟你甩锅倒是熟练。',
    '不是你把一堆乱七八糟的头饰塞我衣柜里，我能顺手抓个包子扣头上？'
  ].join('\n');

  const cleaned = Response.dialogueText(leaked, new Set(), { stickerVisibleTexts: ['鸟都不鸟你'] });
  assert.equal(cleaned, '甩锅倒是熟练。\n不是你把一堆乱七八糟的头饰塞我衣柜里，我能顺手抓个包子扣头上？');

  // Without known visibleText, drops the leaked metadata line safely and preserves the real reply.
  const dropped = Response.dialogueText(leaked, new Set(), {});
  assert.equal(dropped, '不是你把一堆乱七八糟的头饰塞我衣柜里，我能顺手抓个包子扣头上？');

  // Quoted literal examples remain untouched.
  const quoted = '刚才你问为什么会有“（表情包）笑；标签：开心”这种字样。';
  assert.equal(Response.dialogueText(quoted, new Set(), {}), quoted);
});

test('Issue 5: unwrapDialogueEnvelope cleans raw JSON chat wrappers without breaking auxiliary JSON', () => {
  const exact = '{\n  "medium": "text",\n  "text": "还有半个多小时。小猫该不会已经睡着了吧？要是困了可不许硬撑。"\n}';
  assert.equal(
    Response.dialogueText(exact, new Set(), {}),
    '还有半个多小时。小猫该不会已经睡着了吧？要是困了可不许硬撑。'
  );

  // Fenced JSON wrapper
  assert.equal(
    Response.dialogueText('```json\n{"medium":"text","text":"晚安。"}\n```', new Set(), {}),
    '晚安。'
  );

  // Array of dialogue envelopes
  assert.equal(
    Response.dialogueText('[{"medium":"text","text":"第一句"},{"medium":"text","text":"第二句"}]', new Set(), {}),
    '第一句\n第二句'
  );

  // Truncated dialogue envelope missing closing brace
  assert.equal(
    Response.dialogueText('{\n  "medium": "text",\n  "text": "快睡吧"', new Set(), {}),
    '快睡吧'
  );

  // Auxiliary JSON parsing (memory / schedule / stickers / moments) is unaffected.
  const structJson = '{"memories":[{"content":"喜欢热拿铁"}]}';
  assert.equal(Response.auxiliaryText({ content: structJson }), structJson);
  assert.equal(Response.visibleText({ content: exact }), exact);

  // Non-dialogue JSON (e.g. error/person object) is NOT unwrapped.
  const errorJson = '{"type":"error","message":"not found"}';
  assert.equal(Response.dialogueText(errorJson, new Set(), {}), errorJson);

  // Explicit user request for a JSON example is preserved.
  assert.equal(Response.dialogueText(exact, new Set(), { request: '给我一个 JSON 对象格式的示例' }), exact);
});

test('Issue 5: outreach instruction formats life facts in plain Chinese without JSON blobs', () => {
  const s = sampleState(), r = s.roles[0];
  const text = Outreach.instruction(s, r, {
    activity: '喝咖啡', scene: '书房', outfitType: 'home', outfit: '白色家居服', mood: '放松', phone: 'free', injectIntoChat: true
  }, { kind: 'timed', reason: '已到联系时间', createdAt: Date.now() }, { mode: 'custom', photoEnabled: false });
  assert.match(text, /当前生活事实：/);
  assert.match(text, /活动：喝咖啡/);
  assert.match(text, /地点：书房/);
  assert.doesNotMatch(text, /\{"activity":/);
});

test('Issue 2: model-settings sends assign:{} for old-server compatibility and syncs station drafts', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/model-settings.js'), 'utf8');
  assert.match(src, /updateModels\('card',\{source,kind:draft\.kind,assign:\{\},expectedExisting:/);
  assert.match(src, /STATION_PROBE_WARNING'&&form\.isConnected/);
  assert.match(src, /allowUnverified=false/);
  assert.match(src, /control\.name==='protocol'\|\|control\.name==='key'/);

  // Verify old v0.16.1-style strict saveCard requirement is satisfied by sending assign:{}.
  const routeSrc = fs.readFileSync(path.join(__dirname, '../lib/routes/engine.cjs'), 'utf8');
  assert.match(routeSrc, /allowUnverified:b\.allowUnverified===true/);

  // Ensure editRelay only refreshes updated station IDs (never silently advances unrelated providers' keyRevision).
  assert.match(src, /if\(updatedIds\.has\(other\.source\.id\)\)\{/);
  assert.doesNotMatch(src, /fresh\.keyRevision!==other\.source\.keyRevision/);
});

test('Cold review regressions: worldbook scanning, quoted/forwarded stickers, weather facts, status JSON, multiline sticker leak', () => {
  const semantic = {
    status: 'ready',
    meaning: '根本懒得理你',
    tags: ['傲娇调侃'],
    usage: '用于好友闲聊互怼',
    description: '灰黑色卡通鸟',
    visibleText: '鸟都不鸟你'
  };
  const role = { id: 'r1', name: '林屿', permissions: {}, stickers: [] };
  const state = {
    roles: [role],
    wallet: { transactions: [] },
    stickerSemantics: { [Stickers.key('BIRD')]: semantic },
    worldbooks: [{
      id: 'wb1',
      name: '表情触发测试',
      enabled: true,
      scope: 'global',
      roleIds: ['r1'],
      entries: [{
        id: 'e1',
        title: '傲娇触发',
        enabled: true,
        constant: false,
        keys: ['傲娇调侃'],
        content: '触发词条内容',
        position: 'after_char',
        order: 100
      }]
    }]
  };
  const stickerMsg = {
    id: 'm1', roleId: 'r1', sender: 'assistant', type: 'image', content: 'BIRD', status: 'sent', createdAt: 1000,
    meta: { stickerId: 'bird1', stickerSemantic: semantic }
  };

  // Worldbook keyword scan must STILL match sticker tags/usage via full imageMeaning().
  const wbPlan = Worldbook.resolveForRole(state, 'r1', { messages: [stickerMsg], maxContextTokens: 64000 });
  assert.ok(wbPlan.matched.some(x => x.entry.title === '傲娇触发'), 'worldbook must still match sticker tags');

  // Quoted and forwarded stickers in pipeline must NOT leak 标签：/场景：/图中文字：.
  const quoted = Pipeline.render(state, {
    id: 'm2', roleId: 'r1', sender: 'user', type: 'text', content: '别装高冷', status: 'sent', createdAt: 2000,
    meta: { quote: { sender: 'assistant', type: 'image', content: 'BIRD', meta: stickerMsg.meta } }
  }, false, undefined, undefined, { omitTime: true });
  assert.match(quoted.content, /（表情包）根本懒得理你/);
  assert.doesNotMatch(quoted.content, /标签：|场景：|图中文字：|灰黑色/);

  const forwarded = Pipeline.render(state, {
    id: 'm3', roleId: 'r1', sender: 'user', type: 'forward', content: '', status: 'sent', createdAt: 3000,
    meta: { entries: [{ ...stickerMsg, senderName: '林屿' }] }
  }, false, undefined, undefined, { omitTime: true });
  assert.match(forwarded.content, /（表情包）根本懒得理你/);
  assert.doesNotMatch(forwarded.content, /标签：|场景：|图中文字：|灰黑色/);

  // Weather formatting in outreach instruction omits internal fields / unavailable weather.
  const outreachWithWeather = Outreach.instruction(state, role, {
    activity: '喝茶', scene: '阳台', weather: { city: '杭州', requestedCity: '杭州', observedAt: '2026-12-31T23:00', source: 'metno', stale: true, summary: '晴 5°C', temp: 5 }, injectIntoChat: true
  }, { kind: 'timed', reason: '已到联系时间', createdAt: Date.now() }, { mode: 'custom', photoEnabled: false });
  assert.match(outreachWithWeather, /天气：杭州 晴 5°C/);
  assert.doesNotMatch(outreachWithWeather, /metno|stale|杭州 杭州/);

  const outreachUnavailable = Outreach.instruction(state, role, {
    activity: '喝茶', weather: { source: 'unavailable', summary: '' }, injectIntoChat: true
  }, { kind: 'timed', reason: '已到联系时间', createdAt: Date.now() }, { mode: 'custom', photoEnabled: false });
  assert.doesNotMatch(outreachUnavailable, /天气：|unavailable/);

  // status-keyed non-dialogue JSON is NOT unwrapped.
  const statusJson = '{"status":"error","message":"not found"}';
  assert.equal(Response.dialogueText(statusJson, new Set(), {}), statusJson);

  // Reversed truncated dialogue JSON envelope is unwrapped.
  assert.equal(Response.dialogueText('{\n  "text": "早点休息吧",\n  "medium": "text"', new Set(), {}), '早点休息吧');

  // Multiline sticker metadata leak, ASCII semicolon separator, and leading glued text.
  const multi = '（表情包）根本懒得理你\n标签：傲娇、调侃\n场景：互怼\n图中文字：鸟都不鸟你。甩锅倒是熟练。';
  assert.equal(Response.dialogueText(multi, new Set(), { stickerVisibleTexts: ['鸟都不鸟你'] }), '甩锅倒是熟练。');
  const ascii = '好啦（表情包）根本懒得理你; 标签：傲娇; 图中文字：鸟都不鸟你';
  assert.equal(Response.dialogueText(ascii, new Set(), { stickerVisibleTexts: ['鸟都不鸟你'] }), '好啦');
});

test('Issue 3: wake timeout is 8000ms and iOS Load failed retries once on stale socket', async () => {
  assert.equal(Network.policy('/api/sse/ping').ms, 8000);
  assert.equal(Network.policy('/api/sync?since_seq=10').ms, 8000);
  assert.equal(Network.policy('/api/sync', { wakeSync: true }).ms, 8000);

  let at = 0, calls = 0;
  const controller = Connection.create({
    fetch: async () => {
      calls++;
      if (calls === 1) throw new TypeError('Load failed');
      return { status: 200, json: async () => ({ authenticated: true, appSessionScope: 'a'.repeat(64) }) };
    },
    Controller: AbortController,
    storage: null,
    navigator: { onLine: true },
    document: { visibilityState: 'visible' },
    getSseReadyState: () => 1,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: id => clearTimeout(id),
    now: () => at
  });
  const res = await controller.hint('visible');
  assert.equal(calls, 2);
  assert.equal(res.reachable, true);
  assert.equal(controller.getState().state, 'online');
  controller.stop();
});

test('Issue 4: semanticScores merges cold missing stickers + query into ONE embed call', async () => {
  Stickers.clearVectorCache();
  const s = sampleState(), r = s.roles[0];
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const tinyPng2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  s.settings.ai.sources = [{ id: 'aux', baseUrl: 'https://isolated.invalid/v1', key: 'fixture', kinds: ['embedding'] }];
  s.settings.ai.models = [{ id: 'emb', sourceId: 'aux', model: 'emb-model', kind: 'embedding', enabled: true }];
  s.settings.ai.assign.embedding = 'emb';
  r.stickers = [
    { id: 's1', name: '开心', image: tinyPng },
    { id: 's2', name: '委屈', image: tinyPng2 }
  ];
  s.stickerSemantics = {
    [Stickers.key(tinyPng)]: { status: 'ready', meaning: '开心大笑', tags: ['开心'], usage: '高兴', description: '', visibleText: '' },
    [Stickers.key(tinyPng2)]: { status: 'ready', meaning: '委屈哭泣', tags: ['委屈'], usage: '难过', description: '', visibleText: '' }
  };
  const calls = [];
  const modelApi = {
    embed: async (_state, input) => {
      calls.push(input);
      return input.map((_, idx) => (idx === 0 ? [1, 0] : idx === 1 ? [0.9, 0.1] : [0, 1]));
    }
  };
  const result = await Stickers.searchStickers(s, r, { query: '开心', modelApi, dataDir: undefined });
  assert.equal(calls.length, 1, 'Expected single batched embed request instead of two sequential calls');
  assert.equal(calls[0].length, 3, 'Expected query + 2 missing sticker docs');
  assert.equal(result.stickers[0].stickerId, 's1');

  // Also confirm send_sticker guides 1-step mood_or_query directly and exposes onlySticker.
  const tools = Actions.definitions(s, r);
  const sendTool = tools.find(t => t.function.name === 'send_sticker');
  assert.match(sendTool.function.description, /一步匹配发送/);
  assert.match(sendTool.function.description, /一趟发完/);
  assert.equal(sendTool.function.parameters.properties.onlySticker.type, 'boolean');
});

test('1-round sticker completion: text+sticker and onlySticker finish in 1 call, empty without onlySticker continues', async () => {
  const sendDef = {
    type: 'function',
    function: {
      name: 'send_sticker',
      parameters: {
        type: 'object',
        properties: { mood_or_query: { type: 'string' }, onlySticker: { type: 'boolean' } },
        required: []
      }
    }
  };
  for (const [label, step1, expectedCalls, expectedStepText, expectedOut] of [
    ['text+sticker', { content: '哼，才懒得理你。', tool_calls: [{ id: 's1', type: 'function', function: { name: 'send_sticker', arguments: '{"mood_or_query":"傲娇"}' } }] }, 1, '哼，才懒得理你。', ''],
    ['onlySticker', { content: '会被静默的文本', tool_calls: [{ id: 's2', type: 'function', function: { name: 'send_sticker', arguments: '{"mood_or_query":"傲娇","onlySticker":true}' } }] }, 1, '', ''],
    ['empty-without-onlySticker', { content: null, tool_calls: [{ id: 's3', type: 'function', function: { name: 'send_sticker', arguments: '{"mood_or_query":"傲娇"}' } }] }, 2, '', '补一句。']
  ]) {
    const s = sampleState(), r = s.roles[0];
    s.settings.ai.sources = [{ id: 'p', baseUrl: 'https://isolated.invalid/v1', key: 'k', kinds: ['chat'] }];
    s.settings.ai.models = [{ id: 'c', sourceId: 'p', model: 'm', kind: 'chat', enabled: true, capabilities: ['text', 'tool_use'], maxContextTokens: 100000 }];
    s.settings.ai.assign.chat = 'c';
    s.messages = [{ id: 'u1', roleId: r.id, sender: 'user', type: 'text', content: '逗逗你', status: 'sent', createdAt: 1000 }];
    const config = s.settings.ai.models[0];
    let calls = 0;
    const delivered = [];
    const modelApi = {
      resolve: () => config,
      call: async () => ({
        message: ++calls === 1 ? step1 : { content: '补一句。' },
        model: config,
        modelId: 'c'
      })
    };
    const out = await Pipeline.run({
      getState: () => structuredClone(s),
      mutate: fn => { const value = fn(s); return { state: structuredClone(s), value }; },
      roleId: r.id,
      modelApi,
      tools: [sendDef],
      onStepText: async text => { if (text) delivered.push(text); return Boolean(text); },
      executeTool: async () => ({ messageId: 'stk-msg-1' })
    });
    assert.equal(calls, expectedCalls, `${label}: expected ${expectedCalls} LLM calls`);
    assert.equal(delivered.join(''), expectedStepText, `${label}: unexpected step text`);
    assert.equal(out, expectedOut, `${label}: unexpected final output`);
  }
});
