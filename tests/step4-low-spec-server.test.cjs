// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {Readable} = require('node:stream');
const {createApp} = require('../server.cjs');
const S = require('../lib/state.cjs');
const Retention = require('../lib/media-retention.cjs');
const StatePruner = require('../lib/state-pruner.cjs');
const ModelImages = require('../lib/engine/model-image-preparer.cjs');
const ImageProcessor = require('../lib/image-processor.cjs');
const Media = require('../lib/media-store.cjs');
const {createAndroidUpdateService} = require('../lib/android-updates.cjs');
const MemoryStore = require('../lib/engine/memory-store.cjs');
const Runtime = require('../lib/engine/runtime.cjs');
const SchedulerModule = require('../lib/engine/modules/scheduler.cjs');

const root = path.resolve(__dirname, '..');
const readFile = rel => fs.readFileSync(path.join(root, rel), 'utf8');

test('P0-1: server.cjs androidFcm uses readMeta, periodicMediaCleanup streams rows, and engine routes avoid full read()', () => {
  const srv = readFile('server.cjs');
  assert.match(srv, /fcm:require\('\.\/lib\/android-fcm\.cjs'\)\.create\(\{[\s\S]{0,200}getState:readMeta/);
  assert.match(srv, /Retention\.mediaReferencesFromDb\(db,state,memoryMedia\(state\),outbox\)/);
  assert.match(srv, /Retention\.candidatesFromMessages\(iter,/);
  assert.match(srv, /ModelImages\.cleanupCache\(dataDir,\{now:at\}\)/);

  const engineRoutes = readFile('lib/routes/engine.cjs');
  const readCalls = engineRoutes.match(/\bread\(\)/g) || [];
  // Only getEngineLife (lifePreview), postEngineSchedule (legacy stateResponse fallback) remain.
  assert.ok(readCalls.length <= 2, `Expected <=2 read() calls in routes/engine.cjs, found ${readCalls.length}`);
  assert.match(engineRoutes, /if\(voicePreviews\.size>=16\)/);
});

test('P0-1: mediaReferencesFromDb and candidatesFromMessages match materialized results without loading state.messages', async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pipi-step4-ret-'));
  const app = createApp({dataDir: dir, host: '127.0.0.1', port: 0, mediaTimers: false, providerUrlAllowlist: []});
  t.after(async () => { await app.close(); await fsp.rm(dir, {recursive: true, force: true}); });

  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  const hashC = 'c'.repeat(64);
  const hashD = 'd'.repeat(64);
  const oldAt = Date.now() - 10 * 86400000;
  const msg1 = {id: 'm1', roleId: 'r1', sender: 'assistant', type: 'image', content: `/api/media/${hashA}.png`, status: 'sent', createdAt: oldAt};
  const msg2 = {id: 'm2', roleId: 'r1', sender: 'user', type: 'text', content: `see /api/media/${hashB}.webp`, status: 'sent', createdAt: Date.now()};
  const msg3 = {id: 'm3', roleId: 'r1', sender: 'assistant', type: 'text', content: `${hashC}.jpg`, status: 'sent', createdAt: Date.now()};
  const msg4Json = JSON.stringify({id: 'm4', roleId: 'r1', sender: 'assistant', type: 'text', content: `/api/media/${hashD}.png`, status: 'sent', createdAt: Date.now()}).replaceAll('/api/media/', '\\/api\\/media\\/');

  const table = app.db.prepare("SELECT 1 FROM sqlite_master WHERE name='messages'").get();
  if (table) {
    const ins = app.db.prepare('INSERT INTO messages(id,role_id,sender,type,status,created_at,json) VALUES(?,?,?,?,?,?,?)');
    ins.run(msg1.id, msg1.roleId, msg1.sender, msg1.type, msg1.status, msg1.createdAt, JSON.stringify(msg1));
    ins.run(msg2.id, msg2.roleId, msg2.sender, msg2.type, msg2.status, msg2.createdAt, JSON.stringify(msg2));
    ins.run(msg3.id, msg3.roleId, msg3.sender, msg3.type, msg3.status, msg3.createdAt, JSON.stringify(msg3));
    ins.run('m4', 'r1', 'assistant', 'text', 'sent', Date.now(), msg4Json);
    const refs = Retention.mediaReferencesFromDb(app.db, {roles: []});
    assert.equal(refs.has(`${hashA}.png`), true);
    assert.equal(refs.has(`${hashB}.webp`), true);
    assert.equal(refs.has(`${hashC}.jpg`), true);
    assert.equal(refs.has(`${hashD}.png`), true);
  }
  const cands = Retention.candidatesFromMessages([msg1, msg2], {days: 7, startedAt: oldAt, now: Date.now()});
  assert.equal(cands.length, 1);
  assert.equal(cands[0].id, 'm1');
  assert.deepEqual(Retention.candidatesFromMessages([msg1], {days: 'forever', startedAt: 0, now: Date.now()}), []);
});

test('P0-2: android-updates uses custom cacheRoot, sweeps stale dirs, and evicts idle APK after readers close', async t => {
  const cacheRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'pipi-step4-apkcache-'));
  const staleDir = path.join(cacheRoot, 'pipi-android-updates-stale');
  await fsp.mkdir(staleDir, {recursive: true});
  await fsp.writeFile(path.join(staleDir, 'verified.apk'), 'old');

  const bytes = Buffer.from('synthetic-apk-data-step4');
  const sha256 = require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const release = {
    tag_name: 'android-v0.9.0',
    draft: false,
    prerelease: false,
    assets: [{
      name: 'pipi-phone-android-0.9.0-90.apk',
      state: 'uploaded',
      size: bytes.length,
      digest: `sha256:${sha256}`,
      browser_download_url: 'https://github.com/chouoi344/pipi-phone/releases/download/android-v0.9.0/pipi-phone-android-0.9.0-90.apk'
    }]
  };
  const service = createAndroidUpdateService({
    cacheRoot,
    idleEvictMs: 60,
    fetchImpl: async url => {
      if (url.startsWith('https://api.github.com/')) return Response.json([release]);
      if (url.startsWith('https://github.com/')) return new Response(bytes, {headers: {'Content-Length': String(bytes.length)}});
      return new Response('', {status: 404});
    }
  });
  t.after(async () => {
    await service.close();
    await fsp.rm(cacheRoot, {recursive: true, force: true});
  });

  const opened = await service.open('90');
  const apkPath = opened.stream.path;
  assert.ok(apkPath.startsWith(cacheRoot));
  await assert.rejects(fsp.access(staleDir), {code: 'ENOENT'});

  // Active reader must prevent eviction.
  await new Promise(r => setTimeout(r, 120));
  await fsp.access(apkPath);

  const chunks = [];
  for await (const chunk of opened.stream) chunks.push(chunk);
  assert.deepEqual(Buffer.concat(chunks), bytes);

  // After reader closes + idleEvictMs, APK is removed.
  await new Promise(r => setTimeout(r, 150));
  await assert.rejects(fsp.access(apkPath), {code: 'ENOENT'});
});

test('P0-2: compose.yaml and compose.https.yaml enforce disk APK cache, tmpfs cap, mem_limit, and Caddy log rotation', () => {
  const compose = readFile('compose.yaml');
  assert.match(compose, /mem_limit:\s*"\$\{PIPI_MEM_LIMIT:-1536m\}"/);
  assert.match(compose, /pipi-cache:\/app\/cache/);
  assert.match(compose, /PIPI_ANDROID_UPDATE_CACHE_DIR:\s*\/app\/cache/);
  assert.match(compose, /\/tmp:size=64m,noexec,nosuid/);
  assert.match(compose, /^  pipi-cache:/m);

  const https = readFile('compose.https.yaml');
  assert.match(https, /mem_limit:\s*"\$\{PIPI_HTTPS_MEM_LIMIT:-256m\}"/);
  assert.match(https, /max-size:\s*"10m"/);
  assert.match(https, /max-file:\s*"3"/);

  const dockerfile = readFile('Dockerfile');
  assert.match(dockerfile, /install -d -o node -g node \/app\/data \/app\/cache \/data \/data\/caddy/);
  assert.match(readFile('lib/android-updates.cjs'), /ANDROID_UPDATE_STORAGE/);
});

test('P0-3: image-processor enforces MAX_PIXELS in inspectSharp/extractStickerFrames and media-store propagates 413 IMAGE_TOO_LARGE', () => {
  const proc = readFile('lib/image-processor.cjs');
  assert.match(proc, /async function inspectSharp[\s\S]{0,120}limitInputPixels:MAX_PIXELS/);
  assert.match(proc, /async function extractStickerFrames[\s\S]*limitInputPixels:MAX_PIXELS/);
  assert.match(proc, /resize\(1280,1280,\{fit:'inside',withoutEnlargement:true\}\)\.png\(\)\.toBuffer\(\)/);

  const store = readFile('lib/media-store.cjs');
  assert.match(store, /error\?\.code==='IMAGE_TOO_LARGE'/);
});

test('P0-4: pruneAppMetadata preserves album photos, live moment links/comments, and matches needsMetadataPrune', () => {
  const now = Date.now();
  const state = S.initial();
  state.roles.push({id: 'r1', name: 'A'});
  state.moments = [
    {id: 'post-recent', authorId: 'me', createdAt: now - 3600000, comments: [{id: 'c-live'}]},
    {id: 'post-old', authorId: 'me', createdAt: now - 72 * 3600000, comments: []}
  ];
  state.engine = {
    jobs: [],
    data: {
      actions: {roleMedia: []},
      selfie: {photos: {r1: [{id: 'photo-keep', image: '/api/media/keep.png', createdAt: 1}]}},
      lifeMoments: {records: {r1: {}, gone: {'old-rec': {status: 'done'}}}, comments: {r1: {}}, userPosts: {r1: {}}},
      schedule: {weatherCache: {}, profileMeta: {r1: {backups: []}}, promises: {r1: []}, userEvents: {r1: []}}
    }
  };

  // Persistent album photos for active roles are NEVER dropped; deleted roles ARE dropped.
  state.engine.data.actions.roleMedia.push({id: 'm-keep-life', roleId: 'r1', createdAt: 1});
  state.engine.data.actions.roleMedia.push({id: 'm-deleted-role', roleId: 'gone', createdAt: now});
  for (let i = 0; i < 250; i++) state.engine.data.actions.roleMedia.push({id: `m-${i}`, roleId: 'r1', createdAt: 1000 + i});

  // lifeMoments: active-role records preserved; orphan comments removed; expired/deleted userPosts removed.
  state.engine.data.lifeMoments.records.r1['rec-keep'] = {status: 'done', mediaId: 'm-keep-life', at: 1};
  state.engine.data.lifeMoments.comments.r1['c-live'] = {status: 'skipped', at: 1};
  state.engine.data.lifeMoments.comments.r1['c-orphan'] = {status: 'done', at: 1};
  state.engine.data.lifeMoments.userPosts.r1['post-recent'] = {status: 'done', at: now - 3600000};
  state.engine.data.lifeMoments.userPosts.r1['post-old'] = {status: 'done', at: now - 72 * 3600000};
  state.engine.data.lifeMoments.userPosts.r1['post-deleted'] = {status: 'done', at: now};

  // Bloated schedule & weather
  state.engine.data.schedule.weatherCache['stale'] = {fetchedAt: now - 10 * 86400000};
  for (let i = 0; i < 65; i++) state.engine.data.schedule.weatherCache[`k-${i}`] = {fetchedAt: now - i * 1000};
  for (let i = 0; i < 20; i++) state.engine.data.schedule.profileMeta.r1.backups.push({at: i});
  state.engine.data.schedule.promises.r1.push({id: 'pr-pending', status: 'pending', createdAt: 1});
  for (let i = 0; i < 140; i++) state.engine.data.schedule.promises.r1.push({id: `pr-${i}`, status: 'done', createdAt: 1000 + i});
  for (let i = 0; i < 140; i++) state.engine.data.schedule.userEvents.r1.push({id: `ue-${i}`, status: 'done', createdAt: 1000 + i});

  // Bloated jobs: 1 pending, 1 linked to pending promise, 140 terminal
  state.engine.jobs.push({id: 'j-pending', roleId: 'r1', status: 'pending', createdAt: 1});
  state.engine.jobs.push({id: 'j-linked', roleId: 'r1', status: 'completed', promiseIds: ['pr-pending'], createdAt: 1});
  for (let i = 0; i < 140; i++) state.engine.jobs.push({id: `j-${i}`, roleId: 'r1', status: 'completed', completedAt: now - (140 - i) * 86400000});

  assert.equal(StatePruner.needsMetadataPrune(state, now), true);
  const res = StatePruner.pruneAppMetadata(state, now);
  assert.equal(res.changed, true);

  assert.equal(state.engine.data.actions.roleMedia.some(m => m.id === 'm-keep-life'), true);
  assert.equal(state.engine.data.actions.roleMedia.some(m => m.id === 'm-deleted-role'), false);
  assert.equal(state.engine.data.actions.roleMedia.length, 251);
  assert.ok(state.engine.data.lifeMoments.records.r1['rec-keep']);
  assert.equal(state.engine.data.lifeMoments.records.gone, undefined);
  assert.ok(state.engine.data.lifeMoments.comments.r1['c-live']);
  assert.equal(state.engine.data.lifeMoments.comments.r1['c-orphan'], undefined);
  assert.ok(state.engine.data.lifeMoments.userPosts.r1['post-recent']);
  assert.equal(state.engine.data.lifeMoments.userPosts.r1['post-old'], undefined);
  assert.equal(state.engine.data.lifeMoments.userPosts.r1['post-deleted'], undefined);
  assert.equal(state.engine.data.schedule.weatherCache.stale, undefined);
  assert.equal(Object.keys(state.engine.data.schedule.weatherCache).length, 50);
  assert.equal(state.engine.data.schedule.profileMeta.r1.backups.length, 10);
  assert.equal(state.engine.data.schedule.promises.r1.some(p => p.id === 'pr-pending'), true);
  assert.equal(state.engine.data.schedule.promises.r1.length, 101);
  assert.equal(state.engine.data.schedule.userEvents.r1.length, 100);
  assert.equal(state.engine.jobs.some(j => j.id === 'j-pending'), true);
  assert.equal(state.engine.jobs.some(j => j.id === 'j-linked'), true);

  // Second pass is strictly a no-op
  assert.equal(StatePruner.needsMetadataPrune(state, now), false);
  assert.equal(StatePruner.pruneAppMetadata(state, now).changed, false);

  // Exact parity edge case: 29 recent + 1 old (kept at index 29) + 1 dateless (at === 0)
  const edge = S.initial();
  edge.roles.push({id: 'r1', name: 'A'});
  edge.engine = {jobs: [], data: {}};
  for (let i = 0; i < 29; i++) edge.engine.jobs.push({id: `rec-${i}`, roleId: 'r1', status: 'completed', completedAt: now - i * 1000});
  edge.engine.jobs.push({id: 'old-29', roleId: 'r1', status: 'completed', completedAt: now - 60 * 86400000});
  edge.engine.jobs.push({id: 'dateless', roleId: 'r1', status: 'completed'});
  assert.equal(StatePruner.needsMetadataPrune(edge, now), false);
  assert.equal(StatePruner.pruneAppMetadata(edge, now).changed, false);
});

test('P1: ModelImages.cleanupCache removes orphaned/expired manifests and caps manifest count', async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pipi-step4-mi-'));
  t.after(() => fsp.rm(dir, {recursive: true, force: true}));
  const mediaDir = path.join(dir, 'media');
  const cacheDir = path.join(dir, 'model-images');
  await fsp.mkdir(mediaDir, {recursive: true});
  await fsp.mkdir(cacheDir, {recursive: true});

  const validHash = 'c'.repeat(64);
  const missingHash = 'd'.repeat(64);
  await fsp.writeFile(path.join(mediaDir, `${validHash}.png`), 'ok');
  await fsp.writeFile(path.join(cacheDir, 'valid.json'), JSON.stringify({url: `/api/media/${validHash}.png`}));
  await fsp.writeFile(path.join(cacheDir, 'orphan.json'), JSON.stringify({url: `/api/media/${missingHash}.png`}));
  await fsp.writeFile(path.join(cacheDir, 'corrupt.json'), '{bad');
  const oldTmp = path.join(cacheDir, 'stale.tmp');
  await fsp.writeFile(oldTmp, 'x');
  const twoHoursAgo = new Date(Date.now() - 2 * 3600000);
  await fsp.utimes(oldTmp, twoHoursAgo, twoHoursAgo);

  const r = ModelImages.cleanupCache(dir, {now: Date.now(), maxFiles: 10});
  assert.equal(r.removed, 3);
  assert.deepEqual(await fsp.readdir(cacheDir), ['valid.json']);
});

test('P1: cosine accepts Float32Array and matches plain array results', () => {
  const a = [1, 2, 3, 4];
  const b = [2, 3, 4, 5];
  const c1 = MemoryStore.cosine(a, b);
  const c2 = MemoryStore.cosine(a, Float32Array.from(b));
  assert.ok(Math.abs(c1 - c2) < 1e-6);
  assert.ok(c2 > 0.99);
});

test('P1: scheduler reminders job caps simultaneous automatic dispatches to maxConcurrentChats', () => {
  const now = Date.now();
  const state = S.initial();
  state.roles.push({id: 'r1', name: 'A'}, {id: 'r2', name: 'B'}, {id: 'r3', name: 'C'}, {id: 'r4', name: 'D'}, {id: 'r5', name: 'E'});
  state.engine = {
    jobs: state.roles.map((r, i) => ({
      id: `job-${i}`, roleId: r.id, note: `note-${i}`, userRequested: false,
      schedule: {type: 'once', at: now - 1000}, nextAt: now - 1000, status: 'pending', createdAt: now - 2000
    })),
    data: {}
  };
  const started = [];
  const job = SchedulerModule.jobs[0];
  job.run({
    getState: () => state,
    getMetadata: () => state,
    mutate: fn => ({value: fn(state)}),
    isBusy: () => false,
    initiate: roleId => { started.push(roleId); return true; },
    now,
    onlineSince: now - 2000,
    maxConcurrentChats: 2
  });
  assert.equal(started.length, 2);
  assert.equal(state.engine.jobs.filter(j => j.status === 'pending').length, 3);
  assert.equal(state.engine.jobs.filter(j => j.status === 'running').length, 2);
});

test('P1: runtime tick suppresses overlap while isInitialized() is pending and runs wake follow-up', async () => {
  let initCalls = 0, releaseFirst;
  const rt = Runtime.create({
    getState: () => S.initial(),
    getMetadata: () => S.initial(),
    mutate: fn => ({value: fn(S.initial())}),
    isInitialized: () => {
      initCalls++;
      if (initCalls === 1) return new Promise(resolve => { releaseFirst = () => resolve(false); });
      return Promise.resolve(false);
    }
  });
  try {
    const t1 = rt.tick();
    const t2 = rt.tick();
    await Promise.resolve();
    assert.equal(initCalls, 1, 'overlapping tick must be suppressed');
    await rt.wake({force: true});
    assert.equal(initCalls, 1, 'wake during running tick defers follow-up');
    releaseFirst();
    await Promise.all([t1, t2]);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(initCalls, 2, 'deferred wake runs exactly once after first tick finishes');
  } finally {
    await rt.close();
  }
});

test('P1 + low-spec stress: housekeeping prunes stale draft_receipts/chat_generations, close() finishes fast with open SSE', async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pipi-step4-stress-'));
  const app = createApp({dataDir: dir, host: '127.0.0.1', port: 0, mediaTimers: false, providerUrlAllowlist: []});
  await app.listen();
  t.after(async () => { await fsp.rm(dir, {recursive: true, force: true}); });
  const port = app.server.address().port;

  // Setup account
  const setup = await new Promise((resolve, reject) => {
    const body = JSON.stringify({password: 'Step4-Stress-Password!'});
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

  // Seed stale draft_receipts + 2100 terminal chat_generations + 1 active generating row
  const currentEpoch = app.db.prepare("SELECT value FROM meta WHERE key='chatEpoch'").get().value;
  app.db.prepare('INSERT INTO draft_receipts(epoch,id,signature,result) VALUES(?,?,?,?)').run('stale-epoch', 'old-1', 'sig', '{}');
  app.db.prepare('INSERT INTO draft_receipts(epoch,id,signature,result) VALUES(?,?,?,?)').run(currentEpoch, 'cur-1', 'sig', '{}');
  const insGen = app.db.prepare('INSERT INTO chat_generations(run_id,user_id,client_msg_id,roleId,messageId,status) VALUES(?,?,?,?,?,?)');
  app.db.exec('BEGIN');
  for (let i = 0; i < 2050; i++) insGen.run(`r-${i}`, 'u', `c-${i}`, 'role1', `m-${i}`, 'completed');
  insGen.run('r-active', 'u', 'c-active', 'role1', 'm-active', 'generating');
  app.db.exec('COMMIT');

  const beforeHeap = process.memoryUsage().heapUsed;
  app.runHousekeeping(Date.now());
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM draft_receipts').get().n, 1);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM chat_generations WHERE status=\'generating\'').get().n, 1);
  assert.equal(app.db.prepare('SELECT count(*) AS n FROM chat_generations WHERE status<>\'generating\'').get().n, 2000);
  assert.equal(app.pruneMetadata().changed, false);

  // Open an SSE stream and leave it open while calling app.close()
  const sseReq = http.request({
    host: '127.0.0.1', port, path: '/api/sse?role=ui&device_id=close-test', method: 'GET',
    headers: {Host: `127.0.0.1:${port}`, Cookie: setup.cookie, Accept: 'text/event-stream'}
  }, res => { res.resume(); });
  sseReq.on('error', () => {});
  sseReq.end();
  await new Promise(r => setTimeout(r, 80));

  const heapDeltaMb = (process.memoryUsage().heapUsed - beforeHeap) / (1024 * 1024);
  assert.ok(heapDeltaMb < 80, `Heap delta too large: ${heapDeltaMb.toFixed(1)} MB`);

  const closeStart = Date.now();
  await app.close();
  const closeMs = Date.now() - closeStart;
  assert.ok(closeMs < 4000, `app.close() took too long with open SSE: ${closeMs}ms`);
});
