// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const dns = require('node:dns').promises;

const P = require('../lib/providers.cjs');
const U = require('../lib/engine/usage.cjs');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';

test('life-basic falls back cleanly when showPopover/hidePopover exist but :popover-open selector throws', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/life-basic.js'), 'utf8');
  const removed = [];
  const attrs = new Map();
  let singleChoiceCalled = 0;
  let scrollHandler = null;
  const menu = {
    hidden: false,
    showPopover() {},
    hidePopover() {},
    removeAttribute(name) { removed.push(name); },
    matches(selector) {
      if (selector === ':popover-open') {
        throw new DOMException("Failed to execute 'matches' on 'Element': ':popover-open' is not a valid selector.", 'SyntaxError');
      }
      return false;
    }
  };
  const trigger = {
    disabled: false,
    removeAttribute(name) { removed.push('trigger:' + name); },
    setAttribute(name, value) { attrs.set(name, value); }
  };
  const toggle = {};
  const label = { textContent: '', classList: { toggle() {} } };
  const root = {
    querySelectorAll() { return []; },
    querySelector(selector) {
      if (selector === '.lb-voice-menu') return menu;
      if (selector === '[data-basic-voice]') return trigger;
      if (selector === '[data-basic-voice-toggle]') return toggle;
      if (selector === '[data-voice-name]') return label;
      return null;
    },
    closest() {
      return { addEventListener(_event, fn) { scrollHandler = fn; } };
    }
  };
  const sandbox = {
    window: {
      ResizeObserver: function ResizeObserver() {},
      Pipi: {
        esc: v => String(v ?? ''),
        getState: () => ({ settings: { ai: { assign: { tts: 'm1' } } } }),
        api: async () => ({ voices: [], modelId: 'm1', complete: true })
      },
      PipiModels: {
        singleChoiceSheet() { singleChoiceCalled++; }
      }
    },
    document: {
      querySelector(selector) {
        return selector === '#view .lb-voice-menu' ? menu : null;
      }
    }
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox, { filename: 'public/life-basic.js' });

  assert.equal(sandbox.window.PipiLifeBasic.activeVoiceMenu(), null);
  assert.equal(sandbox.window.PipiLifeBasic.closeVoiceMenu(), false);

  sandbox.window.PipiLifeBasic.bind(root, { draft: {}, voices: [] }, { voiceId: '' });
  assert.equal(menu.hidden, true);
  assert.ok(removed.includes('popover'));
  assert.ok(removed.includes('trigger:popovertarget'));
  assert.equal(attrs.get('aria-haspopup'), 'dialog');
  assert.equal(scrollHandler, null, 'fallback path must not bind popover scroll listener');

  trigger.onclick();
  assert.equal(singleChoiceCalled, 1);
  assert.equal(sandbox.window.PipiLifeBasic.activeVoiceMenu(), null);
  assert.equal(sandbox.window.PipiLifeBasic.closeVoiceMenu(), false);
});

test('providers destination prefers IPv4 over IPv6 on dual-stack DNS while retaining IPv6 fallback', async t => {
  t.mock.method(dns, 'lookup', async () => [
    { address: '2606:4700:4700::1111', family: 6 },
    { address: '8.8.8.8', family: 4 },
    { address: '1.1.1.1', family: 4 },
    { address: '8.8.8.8', family: 4 }
  ]);
  const dest = await P.destination('https://dualstack.invalid/v1', '/chat/completions');
  assert.deepEqual(dest.addresses, [
    { address: '8.8.8.8', family: 4 },
    { address: '1.1.1.1', family: 4 },
    { address: '2606:4700:4700::1111', family: 6 }
  ]);
  assert.deepEqual(dest.chosen, { address: '8.8.8.8', family: 4 });
});

test('providers falls back to next candidate IP on pre-connect failure without repeating requests', async t => {
  let received = 0;
  const server = http.createServer(async (req, res) => {
    received++;
    for await (const _chunk of req) {}
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const prevAllow = process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS = '1';
  t.after(async () => {
    P.destroyAgents();
    if (prevAllow === undefined) delete process.env.ALLOW_PRIVATE_PROVIDERS;
    else process.env.ALLOW_PRIVATE_PROVIDERS = prevAllow;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  const attempted = [];
  t.mock.method(dns, 'lookup', async () => [
    { address: '9.9.9.9', family: 4 },
    { address: '8.8.8.8', family: 4 }
  ]);
  const originalRequest = http.request;
  t.mock.method(http, 'request', (url, options, callback) => {
    attempted.push(options.pinnedAddress);
    if (options.pinnedAddress === '9.9.9.9') {
      const EventEmitter = require('node:events');
      const fakeReq = new EventEmitter();
      const fakeSocket = new EventEmitter();
      fakeSocket.connecting = true;
      fakeReq.reusedSocket = false;
      fakeReq.write = () => {};
      fakeReq.destroy = () => {};
      fakeReq.end = () => {
        setImmediate(() => {
          fakeReq.emit('socket', fakeSocket);
          fakeReq.emit('error', Object.assign(new Error('connect ECONNREFUSED 9.9.9.9'), { code: 'ECONNREFUSED' }));
        });
      };
      return fakeReq;
    }
    return originalRequest(url, {
      ...options,
      lookup: (_host, opts, done) => (opts?.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4))
    }, callback);
  });

  const res = await P.request({ baseUrl: 'http://multi-ip.invalid:' + server.address().port + '/v1', key: 'secret-key', timeoutSeconds: 5 }, '/ping');
  assert.deepEqual(res, { ok: true });
  assert.deepEqual(attempted, ['9.9.9.9', '8.8.8.8']);
  assert.equal(received, 1);
});

test('providers recovers once when a reused keep-alive socket resets before response', async t => {
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) {}
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ recovered: true }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const prevAllow = process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS = '1';
  t.after(async () => {
    P.destroyAgents();
    if (prevAllow === undefined) delete process.env.ALLOW_PRIVATE_PROVIDERS;
    else process.env.ALLOW_PRIVATE_PROVIDERS = prevAllow;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  const agentsSeen = [];
  let calls = 0;
  const originalRequest = http.request;
  t.mock.method(http, 'request', (url, options, callback) => {
    calls++;
    agentsSeen.push(options.agent);
    if (calls === 1) {
      const EventEmitter = require('node:events');
      const fakeReq = new EventEmitter();
      const fakeSocket = new EventEmitter();
      fakeSocket.connecting = false;
      fakeReq.reusedSocket = true;
      fakeReq.write = () => {};
      fakeReq.destroy = () => {};
      fakeReq.end = () => {
        setImmediate(() => {
          fakeReq.emit('socket', fakeSocket);
          fakeReq.emit('error', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
        });
      };
      return fakeReq;
    }
    return originalRequest(url, {
      ...options,
      lookup: (_host, opts, done) => (opts?.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4))
    }, callback);
  });

  const res = await P.request({ baseUrl: 'http://stale-socket.invalid:' + server.address().port + '/v1', key: 'secret-key', timeoutSeconds: 5 }, '/test');
  assert.deepEqual(res, { recovered: true });
  assert.equal(calls, 2);
  assert.notEqual(agentsSeen[0], false, 'first attempt uses keep-alive pool');
  assert.equal(agentsSeen[1], false, 'retry after stale socket uses a fresh connection');
});

test('image URL download retries transient network reset without re-calling image generation', async t => {
  let genCalls = 0, assetCalls = 0;
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) {}
    if (req.url === '/v1/images/generations') {
      genCalls++;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ data: [{ url: 'http://127.0.0.1:' + server.address().port + '/asset.png' }] }));
    }
    if (req.url === '/asset.png') {
      assetCalls++;
      if (assetCalls === 1) return res.destroy();
      res.setHeader('Content-Type', 'image/png');
      return res.end(Buffer.from(png, 'base64'));
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const prevAllow = process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS = '1';
  t.mock.method(require('node:timers/promises'), 'setTimeout', async () => {});
  t.after(async () => {
    P.destroyAgents();
    if (prevAllow === undefined) delete process.env.ALLOW_PRIVATE_PROVIDERS;
    else process.env.ALLOW_PRIVATE_PROVIDERS = prevAllow;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
  const state = {
    roles: [],
    settings: {
      ai: {
        sources: [{ id: 's', name: '本机测试', baseUrl, key: 'super-secret-key' }],
        models: [{ id: 'img', sourceId: 's', model: 'gpt-image-2.5-sunburst', kind: 'image', extraBody: {}, capabilities: [] }],
        assign: { image: 'img' }
      }
    }
  };
  const out = await P.generateImage(state, '测试生图下载重试');
  assert.match(out, /^data:image\/png;base64,/);
  assert.equal(genCalls, 1, 'image generation endpoint must only be called once');
  assert.equal(assetCalls, 2, 'download retries transient network drop once');
});

test('network diagnostics stay non-enumerable and never leak API keys', async t => {
  t.mock.method(dns, 'lookup', async () => {
    throw Object.assign(new Error('getaddrinfo ENOTFOUND nope.invalid'), { code: 'ENOTFOUND' });
  });
  await assert.rejects(
    P.request({ baseUrl: 'https://nope.invalid/v1', key: 'sk-never-leak-this-secret', timeoutSeconds: 5 }, '/images/edits'),
    error => {
      assert.equal(error.code, 'PROVIDER_NETWORK');
      assert.equal(error.networkDetail.phase, 'dns');
      assert.equal(error.networkDetail.code, 'ENOTFOUND');
      assert.equal(error.networkDetail.host, 'nope.invalid');
      assert.equal(error.networkDetail.path, '/v1/images/edits');
      assert.doesNotMatch(JSON.stringify(error), /sk-never-leak-this-secret|networkDetail/);
      assert.equal(U.safeError(error, 'sk-never-leak-this-secret'), '网络连接失败');
      return true;
    }
  );
});
