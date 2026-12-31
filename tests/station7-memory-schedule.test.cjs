// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('../lib/state.cjs');
const R = require('../lib/engine/registry.cjs');
const Store = require('../lib/engine/memory-store.cjs');
const Mem = require('../lib/engine/modules/memory.cjs');
const History = require('../lib/engine/summary-history.cjs');
const ToolInput = require('../lib/engine/tool-input.cjs');
const Sched = require('../lib/engine/modules/schedule.cjs');
const SchedData = require('../lib/engine/schedule-data.cjs');
const SchedCore = require('../lib/engine/schedule-core.cjs');

function memFixture(t, disk = true) {
  const s = S.initial();
  S.apply(s, 'role.save', { name: '林舟' });
  R.ensure(s);
  R.apply(s, 'memory', { enabled: true, useEmbedding: false, enableDecay: true });
  const role = s.roles[0], id = role.id;
  let dir;
  if (disk) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-s7-'));
    t.after(() => { Store.close(dir); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 }); });
  }
  const ctx = { getState: () => s, mutate: fn => ({ value: fn(s), state: s }), dataDir: dir, roleId: id, kind: 'chat' };
  const user = text => S.message(s, role, 'user', text, 'text', { status: 'pending' });
  const save = (args, m) => Mem.tools[0].execute('memorize_memory', args, { ...ctx, targetId: m.id });
  const recall = (args, extra = {}) => Mem.tools[0].execute('recall_memory', args, { ...ctx, ...extra });
  return { s, role, id, dir, ctx, user, save, recall };
}

for (const disk of [false, true]) {
  const env = disk ? 'SQLite' : '内存';

  test(`7.1a ${env}：含“别提/不要提/忘掉”的正常口语不再被后台整理、摘要与导出误删，真正遗忘事实仍严格遮挡`, async t => {
    const f = memFixture(t, disk);
    const m1 = S.message(f.s, f.role, 'user', '今天去游乐园玩，别提多开心了！顺便说下我下周三要去上海出差。', 'text', { status: 'sent', createdAt: Date.parse('2026-12-20T09:00:00Z') });
    const m2 = S.message(f.s, f.role, 'user', '不要提前告诉我电影结局，我周六自己去看。', 'text', { status: 'sent', createdAt: Date.parse('2026-12-20T09:05:00Z') });
    const m3 = S.message(f.s, f.role, 'user', '忘掉今天的不开心吧，周五去吃火锅！', 'text', { status: 'sent', createdAt: Date.parse('2026-12-20T09:10:00Z') });
    let sentPrompt = '';
    const added = await Mem.extractForRole({
      ...f.ctx,
      manual: true,
      modelApi: {
        async call(_s, opts) {
          sentPrompt = opts.messages[1].content;
          return {
            message: {
              content: JSON.stringify({
                memories: [
                  { content: '用户下周三要去上海出差', memoryType: 'PLAN', importance: 0.8, sourceMessageIds: [m1.id] },
                  { content: '用户希望不要提前剧透电影结局', memoryType: 'PREFERENCE', importance: 0.7, sourceMessageIds: [m2.id] },
                  { content: '用户周五计划去吃火锅', memoryType: 'PLAN', importance: 0.7, sourceMessageIds: [m3.id] }
                ],
                profileUpdates: []
              })
            }
          };
        }
      }
    });
    assert.match(sentPrompt, /上海出差/);
    assert.match(sentPrompt, /电影结局/);
    assert.match(sentPrompt, /吃火锅/);
    assert.equal(added.length, 3);
    const exported = Store.exportLivingMemoryJson(f.dir, f.s, f.id, f.role.name);
    assert.equal(exported.memories.length, 3);
    assert.equal(History.cleanSummary('今天去游乐园玩，别提多开心了！下周三去上海出差。', v => v), '今天去游乐园玩，别提多开心了！下周三去上海出差。');

    // Privacy: actually forgotten fact is still masked across extraction, summary, export
    const secret = Store.upsertCard(f.dir, f.s, f.id, { content: '用户最喜欢紫桃冰沙' });
    Store.setCardStatus(f.dir, f.s, f.id, secret.id, { status: 'forgotten', term: '紫桃冰沙' });
    const redact = Mem.forgottenRedactor(f.s, f.id, f.dir);
    assert.equal(History.cleanSummary('用户最喜欢紫桃冰沙。今天去看了海。', redact), '今天去看了海。');
    assert.equal(History.containsForgotten('用户最喜欢紫桃冰沙', redact, 'assistant'), true);
    assert.equal(History.containsForgotten('不要提前告诉我电影结局', redact, 'assistant'), false);
    const afterForget = Store.exportLivingMemoryJson(f.dir, f.s, f.id, f.role.name);
    assert.ok(!JSON.stringify(afterForget).includes('紫桃冰沙'));
    assert.equal(afterForget.memories.length, 3);
  });

  test(`7.1b ${env}：沾到已遗忘词或异步检索中途遗忘，只遮被遗忘项，绝不清空整轮无关记忆与画像`, async t => {
    const f = memFixture(t, disk);
    Store.upsertCard(f.dir, f.s, f.id, { content: '用户生日是5月20日' });
    Store.saveProfile(f.dir, f.s, f.id, { basic: { 职业: '设计师' } });
    const oldCity = Store.upsertCard(f.dir, f.s, f.id, { content: '用户住在南京' });
    Store.setCardStatus(f.dir, f.s, f.id, oldCity.id, { status: 'forgotten', term: '南京' });

    const rec = await Mem.recallForPrompt(f.s, f.id, '你住在南京吗？还记得我生日和职业吗？', f.ctx);
    assert.deepEqual(rec.cards.map(c => c.content), ['用户生日是5月20日']);
    assert.match(rec.profileText, /设计师/);
    assert.ok(!JSON.stringify(rec).includes('南京'));

    // Concurrent forget during async embed: stale vector dropped, rerank gets masked query, unrelated cards & profile survive
    f.s.settings.ai = {
      sources: [{ id: 'e', baseUrl: 'https://synthetic.invalid', key: 'k' }],
      models: [
        { id: 'em', sourceId: 'e', model: 'm-emb', kind: 'embedding', capabilities: [], extraBody: {} },
        { id: 'rr', sourceId: 'e', model: 'm-rerank', kind: 'rerank', capabilities: [], extraBody: {} }
      ],
      assign: { ...f.s.settings.ai.assign, embedding: 'em', rerank: 'rr' }
    };
    R.apply(f.s, 'memory', { enabled: true, useEmbedding: true, maxInjectCount: 2 });
    const targetCard = Store.upsertCard(f.dir, f.s, f.id, { content: '用户喜欢草莓卷' });
    Store.upsertCard(f.dir, f.s, f.id, { content: '用户喜欢打羽毛球' });
    Store.upsertCard(f.dir, f.s, f.id, { content: '用户养了一只柴犬' });
    let rerankQuery = '';
    const rec2 = await Mem.recallForPrompt(f.s, f.id, '草莓卷，还记得我生日和柴犬吗？', {
      ...f.ctx,
      modelApi: {
        async embed() {
          Store.setCardStatus(f.dir, f.s, f.id, targetCard.id, { status: 'forgotten', term: '草莓卷' });
          return [1, 0];
        },
        async rerank(_st, q, docs) {
          rerankQuery = q;
          return docs.map((_, index) => ({ index, score: 1 - index * 0.1 }));
        }
      }
    });
    assert.ok(!rerankQuery.includes('草莓卷'));
    assert.ok(rec2.cards.length >= 1);
    assert.ok(!JSON.stringify(rec2).includes('草莓卷'));
    assert.match(rec2.profileText, /设计师/);
  });

  test(`7.1c ${env}：21天自然淡忘可重新记回，手动归档、删除与明确遗忘仍严格禁止重建`, async t => {
    const f = memFixture(t, disk);
    const now = Date.now();
    const decayed = Store.upsertCard(f.dir, f.s, f.id, { content: '用户想学吉他', importance: 0.25, origin: 'auto', createdAt: now - 30 * 86400000 });
    assert.equal(Mem.consolidateAndDecay(f.s, f.id, { dataDir: f.dir, now }), 1);
    assert.equal(Store.getCard(f.dir, f.s, f.id, decayed.id).status, 'archived');

    const manualArc = Store.upsertCard(f.dir, f.s, f.id, { content: '用户曾经养过金鱼', origin: 'auto' });
    Store.setCardStatus(f.dir, f.s, f.id, manualArc.id, { status: 'archived' });
    const deleted = Store.upsertCard(f.dir, f.s, f.id, { content: '用户讨厌下雨天', origin: 'auto' });
    Store.deleteCard(f.dir, f.s, f.id, deleted.id);
    const forgotten = Store.upsertCard(f.dir, f.s, f.id, { content: '用户的暗号是松果七号', origin: 'auto' });
    Store.setCardStatus(f.dir, f.s, f.id, forgotten.id, { status: 'forgotten', term: '松果七号' });

    const revived = await f.save({ content: '用户想学吉他' }, f.user('我又想学吉他了，帮我记住'));
    assert.equal(revived.saved, true);
    assert.notEqual(revived.memoryId, decayed.id);
    assert.equal(Store.getCard(f.dir, f.s, f.id, revived.memoryId).status, 'active');

    // If the user later manually archives the revived card, re-memorize must be blocked!
    Store.setCardStatus(f.dir, f.s, f.id, revived.memoryId, { status: 'archived' });
    const blockedAfterManual = await f.save({ content: '用户想学吉他' }, f.user('我又想学吉他了'));
    assert.equal(blockedAfterManual.saved, false);
    assert.equal(blockedAfterManual.archived, true);

    assert.equal((await f.save({ content: '用户曾经养过金鱼' }, f.user('我养过金鱼'))).saved, false);
    assert.equal((await f.save({ content: '用户讨厌下雨天' }, f.user('我讨厌下雨天'))).saved, false);
    assert.equal((await f.save({ content: '用户的暗号是松果七号' }, f.user('暗号是松果七号'))).saved, false);
  });

  test(`7.2b ${env}：自然“以前……现在……”对比与含“不要记成”纠错正常替旧卡，兼容喜好/锁卡/转述/假设保持不变`, async t => {
    const f = memFixture(t, disk);
    const commit = async (text, content) => {
      const m = f.user(text);
      const res = await f.save({ content }, m);
      m.status = 'sent';
      return res;
    };
    const cat = await commit('我喜欢猫', '用户喜欢猫');
    const tea = await commit('我喜欢红茶', '用户喜欢红茶');
    await commit('我以前喜欢猫，现在喜欢狗了，狗很热情', '用户喜欢狗');
    assert.equal(Store.getCard(f.dir, f.s, f.id, cat.memoryId).status, 'archived');
    assert.equal(Store.getCard(f.dir, f.s, f.id, tea.memoryId).status, 'active');

    // Coexistence when not contrasting past vs present
    const latte = await commit('我喜欢拿铁', '用户喜欢拿铁');
    await commit('我也喜欢美式', '用户喜欢美式');
    assert.equal(Store.getCard(f.dir, f.s, f.id, latte.memoryId).status, 'active');

    // Job contrast
    const job = await commit('我的职业是设计师', '用户职业是设计师');
    await commit('我以前当设计师，现在转行做咖啡师了', '用户职业是咖啡师');
    assert.equal(Store.getCard(f.dir, f.s, f.id, job.memoryId).status, 'archived');

    // Opposite preference with 以前我...
    const herb = await commit('我喜欢香菜', '用户喜欢香菜');
    await commit('以前我很喜欢香菜，现在不喜欢香菜了', '用户不喜欢香菜');
    assert.equal(Store.getCard(f.dir, f.s, f.id, herb.memoryId).status, 'archived');

    // Correction with 不要记成
    const bday = await commit('我的生日是3月5日', '用户生日是3月5日');
    await commit('其实我生日是4月8日，不要记成3月5日了', '用户生日是4月8日');
    assert.equal(Store.getCard(f.dir, f.s, f.id, bday.memoryId).status, 'archived');

    // Negative / third-party / hypothetical must NOT replace
    const bday2 = Store.listCards(f.dir, f.s, f.id).find(c => c.content === '用户生日是4月8日');
    await commit('不要改我的生日，还是4月8日，不是5月1日', '用户生日是5月1日');
    assert.equal(Store.getCard(f.dir, f.s, f.id, bday2.id).status, 'active');

    const apple = await commit('我喜欢苹果', '用户喜欢苹果');
    await commit('朋友说，我以前喜欢苹果，现在喜欢香蕉了', '用户喜欢香蕉');
    assert.equal(Store.getCard(f.dir, f.s, f.id, apple.memoryId).status, 'active');
    await commit('如果我以前喜欢苹果，现在喜欢橘子呢？', '用户喜欢橘子');
    assert.equal(Store.getCard(f.dir, f.s, f.id, apple.memoryId).status, 'active');
  });

  test(`LivingMemory 借鉴 ${env}：memorize_memory 支持主题词与情绪，recall_memory 支持语义检索与 limit 且防草稿与遗忘泄露`, async t => {
    const f = memFixture(t, disk);
    // Validate schemas via ToolInput.validate
    const defs = Mem.tools[0].definitions(f.s, f.role, {}, false);
    const memSchema = defs.find(d => d.function.name === 'memorize_memory').function.parameters;
    const recSchema = defs.find(d => d.function.name === 'recall_memory').function.parameters;
    const vMem = ToolInput.validate('memorize_memory', { content: '用户对花生严重过敏', topics: ['忌口', '过敏'], sentiment: 'negative', locked: true }, memSchema, f.s);
    assert.deepEqual(vMem.topics, ['忌口', '过敏']);
    const vRec = ToolInput.validate('recall_memory', { query: '饮食禁忌', limit: 3 }, recSchema, f.s);
    assert.equal(vRec.limit, 3);
    assert.throws(() => ToolInput.validate('recall_memory', { query: 'x', limit: 99 }, recSchema, f.s));

    // Draft in topics is rejected
    const draftRes = await f.save({ content: '用户喜欢苹果', topics: ['<think>思考</think>草稿'] }, f.user('我喜欢苹果'));
    assert.equal(draftRes.saved, false);

    // Save with topics & sentiment
    const secret = Store.upsertCard(f.dir, f.s, f.id, { content: '用户住在南京' });
    Store.setCardStatus(f.dir, f.s, f.id, secret.id, { status: 'forgotten', term: '南京' });
    const m = f.user('我对花生严重过敏，吃一点都不行');
    const saved = await f.save({ content: '用户对花生严重过敏', topics: ['忌口', '过敏', '南京'], sentiment: 'negative' }, m);
    assert.equal(saved.saved, true);
    const card = Store.getCard(f.dir, f.s, f.id, saved.memoryId);
    assert.deepEqual(card.topics, ['忌口', '过敏']); // forgotten term stripped from topics
    assert.equal(card.sentiment, 'negative');

    // Without embedding: topic lexical search works, unrelated 1-char overlap stays blocked
    const byTopic = await f.recall({ query: '忌口' });
    assert.equal(byTopic.count, 1);
    assert.equal(byTopic.memories[0].id, card.id);
    const unrelated = Store.upsertCard(f.dir, f.s, f.id, { content: '用户喜欢吃草莓' });
    assert.equal((await f.recall({ query: '草原' })).count, 0);

    // Placeholder （已遗忘） must never match an active card containing "遗忘"
    Store.upsertCard(f.dir, f.s, f.id, { content: '用户说不要遗忘带门禁卡' });
    assert.equal((await f.recall({ query: '南京' })).count, 0);

    // With embedding configured: semantic search finds peanut allergy from '饮食禁忌' (0 lexical overlap), respects limit, never sends forgotten text to embed
    f.s.settings.ai = {
      sources: [{ id: 'es', baseUrl: 'https://synthetic.invalid', key: 'k' }],
      models: [{ id: 'em', sourceId: 'es', model: 'mock-emb', kind: 'embedding', capabilities: [], extraBody: {} }],
      assign: { ...f.s.settings.ai.assign, embedding: 'em' }
    };
    R.apply(f.s, 'memory', { enabled: true, useEmbedding: true });
    const identity = Mem.embeddingIdentity(f.s);
    Store.setCardVector(f.dir, f.s, card.id, [1, 0], identity, card);
    Store.setCardVector(f.dir, f.s, unrelated.id, [0, 1], identity, unrelated);
    const embedInputs = [];
    const sem = await f.recall({ query: '饮食禁忌', limit: 1 }, {
      modelApi: {
        async embed(_st, text) {
          embedInputs.push(text);
          return text === '饮食禁忌' ? [0.95, 0.05] : [0, 1];
        }
      }
    });
    assert.deepEqual(embedInputs, ['饮食禁忌']);
    assert.equal(sem.count, 1);
    assert.equal(sem.memories[0].id, card.id);

    // Pure forgotten query does NOT even call embed
    embedInputs.length = 0;
    const fRes = await f.recall({ query: '我住在南京' }, { modelApi: { async embed(_s, t) { embedInputs.push(t); return [1, 0]; } } });
    assert.equal(fRes.count, 0);
    assert.equal(embedInputs.length, 0);
  });
}

test('7.3 A：后台日程助手移除保存前 cancelled 与 futureDay 关键词误杀，保留闲聊省钱门卫与主人校验', async () => {
  const day = '2028-02-28', at = Date.parse(day + 'T10:25:43Z');
  const mk = () => {
    const s = require('../scripts/sample-data.cjs').sampleState();
    const id = s.roles[0].id;
    s.roles[0].name = '林舟';
    s.messages = [];
    s.settings.timezone = 'UTC';
    Sched.saveSettings(s, id, { autoGenerate: false, weatherEnabled: false, surpriseProbability: 0, enabled: true, chatChangeEnabled: true });
    Sched.saveForRole(s, id, {
      slots: [
        { start: '00:00', end: '12:00', activity: '看书', scene: '家中', phone: 'free', outfitType: 'home' },
        { start: '12:00', end: '23:59', activity: '工作', scene: '书房', phone: 'free', outfitType: 'home' }
      ],
      outfit: '薄卫衣',
      mood: '平静'
    }, at - 3600000);
    return { s, id };
  };

  // 1. Mentioning 取消 in the same message no longer drops valid role longEvents
  {
    const { s, id } = mk();
    await Sched.applyScheduleChange({
      getState: () => s, mutate: fn => fn(s), roleId: id, fromChat: true, reason: '聊天',
      userText: '我把今晚的电影票取消了。对了，你明天不是要出差三天吗？',
      replyText: '对呀，明天出发去出差三天。',
      now: () => at,
      modelApi: { async call() { return { message: { content: JSON.stringify({ longEvents: [{ owner: 'role', startDate: '2028-02-29', endDate: '2028-03-02', content: '出差三天' }] }) } }; } }
    });
    assert.deepEqual(SchedData.data(s).events[id].map(e => e.content), ['出差三天']);
  }

  // 2. Role name in user message allows role longEvents even when user also mentions own travel
  {
    const { s, id } = mk();
    await Sched.applyScheduleChange({
      getState: () => s, mutate: fn => fn(s), roleId: id, fromChat: true, reason: '聊天',
      userText: '我下周去出差两天，林舟明天也要去出差三天。',
      replyText: '是呀，明天就出发。',
      now: () => at,
      modelApi: { async call() { return { message: { content: JSON.stringify({ longEvents: [{ owner: 'role', startDate: '2028-02-29', endDate: '2028-03-02', content: '出差三天' }] }) } }; } }
    });
    assert.deepEqual(SchedData.data(s).events[id].map(e => e.content), ['出差三天']);
  }

  // 3. Mentioning 明天 no longer drops today's outfit/scheduleChanges/moodUpdate
  {
    const { s, id } = mk();
    await Sched.applyScheduleChange({
      getState: () => s, mutate: fn => fn(s), roleId: id, fromChat: true, reason: '聊天',
      userText: '明天要降温了，你快换件厚外套吧。',
      replyText: '好呀，我马上换上。',
      now: () => at,
      modelApi: { async call() { return { message: { content: JSON.stringify({ scheduleChanges: [{ start: '10:00', end: '18:00', activity: '看书', outfitType: 'outdoor', outfitDescription: '厚外套' }], moodUpdate: '暖洋洋' }) } }; } }
    });
    assert.equal(Sched.currentState(s, id, at).outfit, '厚外套');
    assert.equal(Sched.currentState(s, id, at).mood, '暖洋洋');
  }

  // 4. Tomorrow meeting + today sleep early both apply cleanly
  {
    const { s, id } = mk();
    await Sched.applyScheduleChange({
      getState: () => s, mutate: fn => fn(s), roleId: id, fromChat: true, reason: '聊天',
      userText: '明早八点公园门口见，你现在先早点睡。',
      replyText: '好呀，我这就去睡。',
      now: () => at,
      modelApi: {
        async call() {
          return {
            message: {
              content: JSON.stringify({
                scheduleChanges: [{ start: '10:00', end: '12:00', activity: '早点休息睡觉', restType: 'nap' }],
                promises: [{ type: 'do', date: '2028-02-29', dueHm: '08:00', content: '公园门口见' }],
                moodUpdate: '安心'
              })
            }
          };
        }
      }
    });
    assert.equal(Sched.currentState(s, id, at).activity, '早点休息睡觉');
    assert.equal(Sched.currentState(s, id, at).mood, '安心');
    assert.deepEqual(SchedData.data(s).promises[id].map(p => p.date), ['2028-02-29']);
  }

  // 5. Front-door cost-saving filter for casual greetings stays intact
  assert.equal(SchedCore.hasChangeTrigger('早安', '早呀'), false);
  assert.equal(SchedCore.hasChangeTrigger('哈哈哈', '笑死'), false);
  assert.equal(SchedCore.hasChangeTrigger('明天要降温了，你快换件厚外套吧。', ''), true);
  assert.equal(SchedCore.hasChangeTrigger('我把今晚的电影票取消了。对了，你明天不是要出差三天吗？', ''), true);

  // 6. Single-char or date/self-colliding roleName cannot bypass user-travel ownership guard
  for (const badName of ['明', '差', '我', '明天', ' ']) {
    const { s, id } = mk();
    s.roles[0].name = badName;
    await Sched.applyScheduleChange({
      getState: () => s, mutate: fn => fn(s), roleId: id, fromChat: true, reason: '聊天',
      userText: '我明天要去出差三天',
      replyText: '一路顺风',
      now: () => at,
      modelApi: { async call() { return { message: { content: JSON.stringify({ longEvents: [{ owner: 'role', startDate: '2028-02-29', endDate: '2028-03-02', content: '出差三天' }] }) } }; } }
    });
    assert.equal((SchedData.data(s).events[id] || []).length, 0, badName);
  }
});

test('第 7 站独立复审回归：遗忘红线带语气词/双视角/占位符防泄漏、correctionFor 防反义、淡忘不封死画像、边界护栏', async t => {
  const Facts = require('../lib/engine/memory-facts.cjs');
  const f = memFixture(t, true);

  // 1. factRedactor & cleanSummary redact forget-commands & trailing modal particles while preserving third-party/negation
  const cCity = Store.upsertCard(f.dir, f.s, f.id, { content: '用户住在南京' });
  const cDrink = Store.upsertCard(f.dir, f.s, f.id, { content: '用户最喜欢紫桃冰沙' });
  Store.setCardStatus(f.dir, f.s, f.id, cCity.id, { status: 'forgotten', term: '南京' });
  Store.setCardStatus(f.dir, f.s, f.id, cDrink.id, { status: 'forgotten', term: '紫桃冰沙' });
  const redact = Mem.forgottenRedactor(f.s, f.id, f.dir);
  for (const line of [
    '请忘掉我住在南京吧', '忘掉我住在南京啦', '请忘掉我最喜欢紫桃冰沙吧',
    '不要再提我喜欢紫桃冰沙了', '别提我喜欢紫桃冰沙吧', '我喜欢紫桃冰沙了',
    '我喜欢紫桃冰沙啊', '别再提我住在南京了'
  ]) {
    assert.equal(redact(line, 'user'), '（已遗忘）', 'redact user: ' + line);
    assert.equal(History.cleanSummary(line + '。今天去看了海。', redact), '今天去看了海。', 'cleanSummary: ' + line);
  }
  assert.equal(redact('角色住在南京', 'user'), '角色住在南京');
  assert.equal(redact('妹妹喜欢紫桃冰沙', 'user'), '妹妹喜欢紫桃冰沙');
  assert.equal(redact('角色喜欢紫桃冰沙', 'user'), '角色喜欢紫桃冰沙');
  assert.equal(redact('用户不喜欢紫桃冰沙', 'user'), '用户不喜欢紫桃冰沙');

  // 2. No-term forgotten cards: recall_memory 2nd-person & memorize_memory 1st-person topics & >40-char topic & malformed embed
  const f2 = memFixture(t, true);
  f2.s.settings.ai = {
    sources: [{ id: 'e', baseUrl: 'https://synthetic.invalid', key: 'k' }],
    models: [
      { id: 'em', sourceId: 'e', model: 'm-emb', kind: 'embedding', capabilities: [], extraBody: {} },
      { id: 'rr', sourceId: 'e', model: 'm-rerank', kind: 'rerank', capabilities: [], extraBody: {} }
    ],
    assign: { ...f2.s.settings.ai.assign, embedding: 'em', rerank: 'rr' }
  };
  R.apply(f2.s, 'memory', { enabled: true, useEmbedding: true, maxInjectCount: 1 });
  const n1 = Store.upsertCard(f2.dir, f2.s, f2.id, { content: '用户喜欢紫桃冰沙' });
  const n2 = Store.upsertCard(f2.dir, f2.s, f2.id, { content: '用户住在南京' });
  Store.setCardStatus(f2.dir, f2.s, f2.id, n1.id, { status: 'forgotten' });
  Store.setCardStatus(f2.dir, f2.s, f2.id, n2.id, { status: 'forgotten' });
  const embedCalls = [];
  for (const q of ['你喜欢紫桃冰沙', '你住在南京', '我住在南京']) {
    const r = await f2.recall({ query: q }, { modelApi: { async embed(_s, txt) { embedCalls.push(txt); return [1, 0]; } } });
    assert.equal(r.count, 0, q);
  }
  assert.equal(embedCalls.length, 0);

  // memorize_memory strips 1st-person forgotten topics & truncates >40-char topic without throwing
  const longTopic = '长'.repeat(60);
  const savedMovie = await f2.save({ content: '用户爱看电影', topics: ['我喜欢紫桃冰沙', '我住在南京', '电影', longTopic] }, f2.user('我爱看电影'));
  assert.equal(savedMovie.saved, true);
  assert.deepEqual(Store.getCard(f2.dir, f2.s, f2.id, savedMovie.memoryId).topics, ['电影', '长'.repeat(40)]);
  // lockUpgrade merges topics and non-neutral sentiment
  const lockedMovie = await f2.save({ content: '用户爱看电影', locked: true, topics: ['娱乐'], sentiment: 'positive' }, f2.user('永远记住我爱看电影'));
  assert.equal(lockedMovie.saved, true);
  const upgradedCard = Store.getCard(f2.dir, f2.s, f2.id, savedMovie.memoryId);
  assert.equal(upgradedCard.locked, true);
  assert.deepEqual(upgradedCard.topics, ['电影', '长'.repeat(40), '娱乐']);
  assert.equal(upgradedCard.sentiment, 'positive');

  // recallForPrompt pure-forgotten query skips embed/rerank and does NOT boost "遗忘" cards; malformed vector never pollutes dimensions
  Store.upsertCard(f2.dir, f2.s, f2.id, { content: '用户说不要遗忘带门禁卡', importance: 0.3 });
  Store.upsertCard(f2.dir, f2.s, f2.id, { content: '用户生日是5月20日', importance: 0.95 });
  Store.upsertCard(f2.dir, f2.s, f2.id, { content: '用户养了一只柴犬', importance: 0.5 });
  let remoteHits = 0;
  R.apply(f2.s, 'memory', { enabled: true, useEmbedding: true, maxInjectCount: 2 });
  const pureForgotten = await Mem.recallForPrompt(f2.s, f2.id, '我住在南京', {
    ...f2.ctx,
    modelApi: {
      async embed() { remoteHits++; return [1, 0]; },
      async rerank() { remoteHits++; return []; }
    }
  });
  assert.equal(remoteHits, 0);
  assert.ok(!pureForgotten.cards.some(c => c.content.includes('门禁卡')));
  assert.ok(pureForgotten.cards.some(c => c.content === '用户生日是5月20日'));

  // Concurrent forget of assistant-perspective prior line during embed never leaks to rerank; malformed embed doesn't corrupt dimensions
  const roll = Store.upsertCard(f2.dir, f2.s, f2.id, { content: '用户喜欢草莓卷', importance: 0.6 });
  let rerankSaw = '';
  await Mem.recallForPrompt(f2.s, f2.id, '你喜欢草莓卷呀\n嗯，我生日快到了', {
    ...f2.ctx,
    modelApi: {
      async embed() {
        Store.setCardStatus(f2.dir, f2.s, f2.id, roll.id, { status: 'forgotten' });
        return [NaN, 1];
      },
      async rerank(_st, q, docs) {
        rerankSaw = q;
        return docs.map((_, index) => ({ index, score: 1 }));
      }
    }
  });
  assert.ok(!rerankSaw.includes('草莓卷'));
  assert.equal(f2.s.engine.data.memory?.dimensions?.[Mem.embeddingIdentity(f2.s)], undefined);

  // 3. correctionFor inverted logic & polite prefix
  const b35 = Facts.fact('用户生日是3月5日'), b48 = Facts.fact('用户生日是4月8日');
  const codeOld = Facts.fact('双方的暗号是海风123'), codeNew = Facts.fact('双方的暗号是海星糖');
  assert.equal(Facts.correctionFor(b35, b48, [{ sender: 'user', text: '我的生日不要记成3月5日' }]), false);
  assert.equal(Facts.correctionFor(b35, b48, [{ sender: 'user', text: '我的生日别再记成3月5日' }]), false);
  assert.equal(Facts.correctionFor(codeOld, codeNew, [{ sender: 'user', text: '暗号是海星糖，千万别记成是海风123' }]), false);
  assert.equal(Facts.correctionFor(codeOld, codeNew, [{ sender: 'user', text: '我们的暗号不要记成是海风123' }]), false);
  assert.equal(Facts.correctionFor(b48, b35, [{ sender: 'user', text: '其实我生日是4月8日，你不要记成3月5日' }]), true);
  assert.equal(Facts.correctionFor(b48, b35, [{ sender: 'user', text: '我的生日是4月8日，请不要记成3月5日' }]), true);
  assert.equal(Facts.correctionFor(codeNew, codeOld, [{ sender: 'user', text: '暗号是海星糖，千万别记成是海风123' }]), true);

  // 4. Non-exclusive 又/更 and named speaker reports must not archive old preference
  const cat = Facts.fact('用户喜欢猫'), dog = Facts.fact('用户喜欢狗');
  for (const line of ['我以前喜欢猫，现在又喜欢狗了', '我以前喜欢猫，现在更喜欢狗了', '小红说，我以前喜欢猫，现在喜欢狗了', '老板说，我以前喜欢猫，现在喜欢狗了']) {
    assert.equal(Facts.replacementFor(dog, cat, [{ sender: 'user', text: line }]), false, line);
  }

  // 5. profileForAI & extractForRole do not permanently hide/block profile fields after 21-day decay
  const f3 = memFixture(t, true);
  const now = Date.now();
  const cOld = Store.upsertCard(f3.dir, f3.s, f3.id, { content: '用户喜欢吉他', importance: 0.25, origin: 'auto', createdAt: now - 30 * 86400000 });
  Store.saveProfile(f3.dir, f3.s, f3.id, { preferences: { 爱好: ['吉他'] } });
  Mem.consolidateAndDecay(f3.s, f3.id, { dataDir: f3.dir, now });
  assert.equal(Store.getCard(f3.dir, f3.s, f3.id, cOld.id).status, 'archived');
  assert.match(Store.formatProfileText(Mem.profileForAI(f3.dir, f3.s, f3.id)), /吉他/);
  await f3.save({ content: '用户喜欢吉他' }, f3.user('我又喜欢吉他了'));
  assert.match(Store.formatProfileText(Mem.profileForAI(f3.dir, f3.s, f3.id)), /吉他/);
  // Manual archive still hides unlinked profile field
  const cMan = Store.upsertCard(f3.dir, f3.s, f3.id, { content: '用户喜欢钢琴', origin: 'auto' });
  Store.saveProfile(f3.dir, f3.s, f3.id, { preferences: { 爱好: ['吉他', '钢琴'] } });
  Store.setCardStatus(f3.dir, f3.s, f3.id, cMan.id, { status: 'archived' });
  assert.doesNotMatch(Store.formatProfileText(Mem.profileForAI(f3.dir, f3.s, f3.id)), /钢琴/);
});
