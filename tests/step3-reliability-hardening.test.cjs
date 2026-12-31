// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function fakeClock() {
  let now = 1000, nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    set: (fn, delay = 0) => { const id = nextId++; timers.set(id, {fn, at: now + Math.max(0, delay)}); return id; },
    clear: id => timers.delete(id),
    async flush() { for (let i = 0; i < 8; i++) await Promise.resolve(); },
    async advance(ms) {
      const target = now + ms;
      for (;;) {
        let next = null;
        for (const [id, entry] of timers) if (entry.at <= target && (!next || entry.at < next.entry.at)) next = {id, entry};
        if (!next) break;
        timers.delete(next.id);
        now = next.entry.at;
        next.entry.fn();
        await this.flush();
      }
      now = target;
      await this.flush();
    }
  };
}

test('server.cjs: SSE keeps streaming deadline, no-transform cache header, 65s/70s keep-alive timeouts, and isolated broken writes', async t => {
  const src = read('server.cjs');
  assert.match(src, /server\.headersTimeout=70000;/);
  assert.match(src, /server\.keepAliveTimeout=65000;/);
  assert.match(src, /mode!=='streaming'&&!req\.readableEnded&&!\['GET','HEAD','OPTIONS'\]\.includes\(req\.method\)/);
  assert.match(src, /async function downloadBackup[\s\S]{0,120}\[requestDeadline\]\?\.\('streaming'\)/);
  assert.match(src, /function eventStream[\s\S]{0,400}\[requestDeadline\]\?\.\('streaming'\)/);
  assert.match(src, /'Cache-Control':'no-cache, no-transform'/);
  assert.match(src, /try\{client\.res\.write\(client\.updates&&delta\|\|frame\);\}\s*catch\{try\{client\.res\.destroy\(\);\}catch\{\}devices\.remove\(client\);\}/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-step3-sse-'));
  const {createApp} = require('../server.cjs');
  const app = createApp({dataDir: dir, host: '127.0.0.1', port: 0, mediaTimers: false, providerUrlAllowlist: []});
  await app.listen();
  t.after(async () => {
    await app.close();
    fs.rmSync(dir, {recursive: true, force: true});
  });
  assert.equal(app.server.keepAliveTimeout, 65000);
  assert.equal(app.server.headersTimeout, 70000);

  const port = app.server.address().port;
  const setup = await new Promise((resolve, reject) => {
    const body = JSON.stringify({password: 'TestPassword-123!'});
    const req = http.request({
      host: '127.0.0.1', port, path: '/api/setup', method: 'POST',
      headers: {Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body)}
    }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] || ''}));
    });
    req.on('error', reject); req.end(body);
  });
  assert.equal(setup.status, 200);

  const headers = await new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: '/api/sse?role=ui&device_id=step3-test', method: 'GET',
      headers: {Host: `127.0.0.1:${port}`, Cookie: setup.cookie, Accept: 'text/event-stream'}
    }, res => {
      resolve({status: res.statusCode, cacheControl: res.headers['cache-control'], heartbeat: res.headers['x-pipi-heartbeat-seconds'], res, req});
      res.destroy();
    });
    req.on('error', () => {}); req.end();
  });
  assert.equal(headers.status, 200);
  assert.equal(headers.cacheControl, 'no-cache, no-transform');
  assert.equal(headers.heartbeat, '20');
});

test('deploy templates configure SSE flush/no-buffering and keep-alive', () => {
  const caddy = read('deploy/Caddyfile');
  assert.match(caddy, /flush_interval\s+-1/);
  assert.match(caddy, /keepalive\s+30s/);
  const nginx = read('deploy/nginx-https.conf');
  assert.match(nginx, /location\s+~\s+\^\/api\/\(\?:sse\|events\)\$/);
  assert.match(nginx, /proxy_read_timeout\s+24h;/);
  assert.match(nginx, /proxy_send_timeout\s+24h;/);
  assert.match(nginx, /proxy_buffering\s+off;/);
  assert.match(nginx, /proxy_cache\s+off;/);
  assert.match(nginx, /proxy_set_header\s+Connection\s+"";/);
});

test('state-sync.js distinguishes internal interrupt from auth/reset stale', async () => {
  const StateSync = require('../public/state-sync.js');
  let epoch = 1, resolveFirst;
  const sync = StateSync.create({
    getEpoch: () => epoch,
    request: () => new Promise(resolve => { resolveFirst = resolve; })
  });
  const first = sync.refresh(null);
  await Promise.resolve();
  sync.resume(null);
  resolveFirst({schema: 1, mode: 'reset', epoch: 'e', cursor: 'c', revision: 0});
  await assert.rejects(first, err => err.interrupted === true && err.name === 'AbortError' && !err.stale);

  const second = sync.refresh(null);
  await Promise.resolve();
  epoch = 2;
  sync.reset();
  resolveFirst({schema: 1, mode: 'reset', epoch: 'e', cursor: 'c', revision: 0});
  await assert.rejects(second, err => err.stale === true);
});

test('local-cache.js evicts closed DB via onclose and retries once on InvalidStateError', async () => {
  const LocalCache = require('../public/local-cache.js');
  const scope = 'a'.repeat(64);
  const store = new Map([
    ['pipi.local-cache.epoch.v1', '1'],
    ['pipi.local-cache.scope.v1', JSON.stringify({scope, ticket: '1'})]
  ]);
  const storage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)};
  let opens = 0, failFirstTx = true, lastDb = null;
  const makeDb = () => {
    const db = {
      objectStoreNames: {contains: () => true},
      onversionchange: null,
      onclose: null,
      close() { this.onclose?.(); },
      transaction() {
        if (failFirstTx) {
          failFirstTx = false;
          const err = new Error('The database connection is closing.');
          err.name = 'InvalidStateError';
          throw err;
        }
        const tx = {
          oncomplete: null, onabort: null, onerror: null, error: null,
          abort() { queueMicrotask(() => this.onabort?.()); },
          objectStore() {
            return {
              get() {
                const req = {result: undefined, onsuccess: null};
                queueMicrotask(() => { req.onsuccess?.(); });
                return req;
              },
              getAll() {
                const req = {result: [], onsuccess: null};
                queueMicrotask(() => { req.onsuccess?.(); });
                return req;
              },
              put() {
                const req = {result: undefined, onsuccess: null};
                queueMicrotask(() => { req.onsuccess?.(); });
                return req;
              }
            };
          }
        };
        queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.()));
        return tx;
      }
    };
    return db;
  };
  const indexedDB = {
    open() {
      opens++;
      const req = {result: null, error: null, onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null};
      queueMicrotask(() => {
        lastDb = makeDb();
        req.result = lastDb;
        req.onsuccess?.();
      });
      return req;
    }
  };
  const cache = LocalCache.create({indexedDB, storage});
  const loaded = await cache.load(scope).catch(() => 'migrated-or-null');
  assert.equal(opens, 2, 'should reopen once after InvalidStateError');
  assert.notEqual(loaded, undefined);
  lastDb.onclose();
  await cache.load(scope).catch(() => null);
  assert.equal(opens, 3, 'db.onclose should evict stale connection handle');
});

test('connection-state.js retries once on fast WebKit Load failed wake probe but not Chrome Failed to fetch', async () => {
  const Connection = require('../public/connection-state.js');
  const c1 = fakeClock();
  let webkitCalls = 0;
  const conn1 = Connection.create({
    now: c1.now, setTimer: c1.set, clearTimer: c1.clear,
    navigator: {onLine: true},
    fetch: async () => {
      webkitCalls++;
      if (webkitCalls === 1) throw new TypeError('Load failed');
      return new Response(JSON.stringify({authenticated: true}), {status: 200, headers: {'Content-Type': 'application/json'}});
    }
  });
  const r1 = await conn1.probe('visible');
  assert.equal(webkitCalls, 2);
  assert.equal(r1.reachable, true);
  assert.equal(conn1.getState().state, 'online');

  const c2 = fakeClock();
  let chromeCalls = 0;
  const conn2 = Connection.create({
    now: c2.now, setTimer: c2.set, clearTimer: c2.clear,
    navigator: {onLine: true},
    fetch: async () => { chromeCalls++; throw new TypeError('Failed to fetch'); }
  });
  const r2 = await conn2.probe('visible');
  assert.equal(chromeCalls, 1);
  assert.equal(r2.reachable, false);
});

test('network-request.js openStream records HTTP status and times out stalled connects', async () => {
  const c = fakeClock();
  let fetchCalls = 0;
  const ctx = vm.createContext({
    AbortController, EventTarget, MessageEvent, TextDecoder, URL,
    setTimeout: c.set, clearTimeout: c.clear,
    fetch: async (_url, opts) => {
      fetchCalls++;
      if (fetchCalls === 1) return {ok: false, status: 401, headers: {get: () => 'application/json'}};
      return new Promise((_resolve, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'}))));
    }
  });
  vm.runInContext(read('public/network-request.js'), ctx);
  const s1 = ctx.PipiNetwork.openStream('/api/sse');
  let err1 = false;
  s1.addEventListener('error', () => { err1 = true; });
  await c.flush();
  assert.equal(s1.status, 401);
  assert.equal(err1, true);

  const s2 = ctx.PipiNetwork.openStream('/api/sse');
  let err2 = false;
  s2.addEventListener('error', () => { err2 = true; });
  await c.advance(9999);
  assert.equal(err2, false);
  await c.advance(1);
  assert.equal(err2, true);
  assert.equal(s2.readyState, 2);
});

test('engine-ui.js cancels pending probe on conn_id without extra ping and stops reconnect loop on 401', async () => {
  const c = fakeClock();
  const peers = [], requests = [];
  const ui = {events: null, connected: false, lastEventAt: 0, typing: new Set(), syncing: false, resync: false, started: false, reconnecting: false};
  const roleProgress = new Map();
  const state = {revision: 1, messages: []};
  let currentState = state;
  const P = {
    getState: () => currentState, isReadOnly: () => false, updateTyping() {}, syncChatProgress() {},
    setState() {}, receiveState() {}, paintConnectionMode() {},
    api: async url => {
      requests.push(url);
      if (url.startsWith('/api/sse/ping')) return {alive: true};
      currentState = null;
      throw Object.assign(new Error('请先登录'), {status: 401});
    }
  };
  const window = {
    PipiStateSync: {client: {headers: () => ({'X-Pipi-Sync-Cursor': 'c'}), resume: () => P.api('/api/state?since=1')}},
    PipiNetwork: {
      abortSync() {},
      openStream() {
        const peer = new EventTarget();
        peer.readyState = 0;
        peer.close = () => { peer.readyState = 2; };
        peer.emit = (type, data = {}) => peer.dispatchEvent(new MessageEvent(type, {data: JSON.stringify(data)}));
        peers.push(peer);
        return peer;
      }
    }
  };
  const src = read('public/engine-ui.js');
  const ctx = vm.createContext({
    ui, state: () => currentState, P: () => P, window, document: {hidden: false, querySelector: () => null},
    Date: {now: c.now}, setTimeout: c.set, clearTimeout: c.clear, AbortController,
    task() {}, console, setReconnecting: v => { ui.reconnecting = v; },
    roleProgress
  });
  vm.runInContext(
    src.slice(src.indexOf('  let feedWanted='), src.indexOf('  function stop()')) +
    'configureFeed(true);start();globalThis.api={probeFeed};', ctx
  );
  await ctx.api.probeFeed();
  peers[0].readyState = 1;
  peers[0].emit('open');
  peers[0].emit('revision', {revision: 1, conn_id: 'c1', cursor: 'c'});
  await c.advance(500);
  assert.equal(requests.filter(u => u.startsWith('/api/sse/ping')).length, 0, 'conn_id should not immediately trigger a second /api/sse/ping');

  peers[0].status = 401;
  peers[0].close();
  peers[0].emit('error');
  await c.advance(60000);
  assert.equal(requests.filter(u => u.startsWith('/api/state?since=')).length, 1, 'SSE 401 should trigger one sync check');
  assert.equal(peers.length, 1, 'SSE 401 must not spin reconnect loop');
});

test('app.js: wakeStateSync defers to running boot, retryConnection aborts hung boot, CSRF 403 refreshes once, captive portal reports cleanly', async () => {
  const src = read('public/app.js');
  const startRefresh = src.indexOf('  async function refreshCsrf(');
  const endRefresh = src.indexOf('  async function apiRaw(');
  const apiSlice = src.slice(startRefresh, endRefresh);

  let authEpoch = 1, csrf = 'old-csrf', sessionScope = 's1', state = {revision: 1};
  let statusPayload = {authenticated: true, appSessionScope: 's1', csrfToken: 'fresh-csrf'};
  const calls = [];
  let renderAuthCount = 0, bootResetCount = 0;
  const ctx = vm.createContext({
    authEpoch, csrf, sessionScope, state, chatEpoch: '', csrfRefresh: null,
    window: {
      PipiStateSync: {client: null, reset() {}},
      PipiEngine: {stop() {}},
      PipiChatNotice: {},
      PipiNetwork: {
        request: async (url, opts) => {
          calls.push({url, csrf: opts.headers?.['X-CSRF-Token']});
          if (url === '/api/status') return {ok: true, status: 200, headers: {get: () => null}, json: async () => statusPayload};
          if (opts.headers?.['X-CSRF-Token'] === 'old-csrf') {
            return {ok: false, status: 403, headers: {get: () => null}, json: async () => ({code: 'CSRF', error: 'CSRF 校验失败'})};
          }
          return {ok: true, status: 200, headers: {get: () => null}, json: async () => ({ok: true})};
        }
      }
    },
    connection: {offlineEpoch: 0, response() {}, failure() {}},
    sessionWritable: () => true,
    hintOfflineWrite() {},
    bindMedia() {},
    setState() {},
    closeModal() {},
    renderAuth() { renderAuthCount++; },
    bootAfterReset() { bootResetCount++; },
    console, setTimeout, clearTimeout, Date
  });
  vm.runInContext(apiSlice + ';globalThis.api=api;globalThis.setSessionScope=s=>{sessionScope=s;};', ctx);

  const ok = await ctx.api('/api/action', {type: 'x'}, 'POST');
  assert.deepEqual(ok, {ok: true});
  assert.deepEqual(calls.map(c => `${c.url}:${c.csrf || ''}`), ['/api/action:old-csrf', '/api/status:', '/api/action:fresh-csrf']);

  // Second test: sessionScope mismatch on CSRF refresh must route to auth without replaying write
  calls.length = 0;
  statusPayload = {authenticated: true, appSessionScope: 'other-scope', csrfToken: 'other-csrf'};
  vm.runInContext("csrf='old-csrf';", ctx);
  await assert.rejects(() => ctx.api('/api/action', {type: 'y'}, 'POST'), err => err.stale === true);
  assert.equal(renderAuthCount, 1);
  assert.equal(bootResetCount, 1);
  assert.deepEqual(calls.map(c => c.url), ['/api/action', '/api/status']);

  // Verify wakeStateSync / retryConnection / captive portal guards exist in app.js
  assert.match(src, /if\(typeof boot==='function'&&boot\.running\)return boot\.running;/);
  assert.match(src, /if\(boot\.running&&activeBootGate\)/);
  assert.match(src, /CAPTIVE_PORTAL/);
  assert.match(src, /当前无线网可能需要先完成网页登录认证/);
});

test('sw.js keeps matching/empty GET /api/status non-blocking while awaiting scope revocation', async () => {
  const swSrc = read('public/sw.js');
  const statusBranch = swSrc.slice(swSrc.indexOf("if(url.pathname==='/api/status')"), swSrc.indexOf('const media=mediaPath.test'));
  assert.match(statusBranch, /event\.waitUntil\(optional/);
  assert.match(statusBranch, /if\(nextScope!==savedRegistry\.scope\)/);
  assert.match(statusBranch, /return result;/);
});

test('Android Step 3 contract checks across ServerLogin, PhoneNotificationsService and MainActivity', () => {
  const login = read('android/app/src/main/java/com/pipiphone/app/ServerLogin.java');
  assert.match(login, /X-Pipi-State-Mode/);
  assert.match(login, /X-Pipi-Message-Coverage/);
  assert.match(login, /"Connection", "close"/);
  assert.match(login, /origin\.isPrivateHost\(\)/);

  const service = read('android/app/src/main/java/com/pipiphone/app/PhoneNotificationsService.java');
  assert.match(service, /latestNetwork = connectivity\.getActiveNetwork\(\)/);
  assert.match(service, /PhoneNotifications\.RateLimited/);
  assert.match(service, /disconnectStream\(\)/);

  const main = read('android/app/src/main/java/com/pipiphone/app/MainActivity.java');
  assert.match(main, /pendingRendererRecreate/);
  assert.match(main, /activeNetworkCallback/);
  assert.match(main, /origin\.owns\(Uri\.parse\(error\.getUrl\(\)\)\)/);
  assert.match(main, /CookieManager\.getInstance\(\)\.flush\(\);/);
  assert.match(main, /ERR_NETWORK_CHANGED/);
});
