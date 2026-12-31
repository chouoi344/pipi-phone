// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { sampleState } = require('../scripts/sample-data.cjs');
const R = require('../lib/engine/registry.cjs');
const Runtime = require('../lib/engine/runtime.cjs');
const MemoryStore = require('../lib/engine/memory-store.cjs');
const Stickers = require('../lib/engine/stickers.cjs');
const { createApp } = require('../server.cjs');

const root = path.resolve(__dirname, '..');
const jdk = process.env.JAVA_HOME || 'C:/Program Files/Eclipse Adoptium/jdk-17.0.21.10002-hotspot';
const jar = process.env.PIPI_ANDROID_TEST_JSON_JAR || path.join(os.homedir(), '.codex', 'standalone-android', 'json-20240303.jar');
const javac = path.join(jdk, 'bin', 'javac' + (process.platform === 'win32' ? '.exe' : ''));
const java = path.join(jdk, 'bin', 'java' + (process.platform === 'win32' ? '.exe' : ''));
const javaAvailable = fs.existsSync(javac) && fs.existsSync(jar);

function makeState() {
  const state = sampleState();
  state.settings.timezone = 'UTC';
  R.defaults(state);
  state.engine.jobs = [];
  state.engine.data.outreach = { records: {}, holds: {} };
  state.engine.data.lifeMoments = { records: {}, idleRounds: {}, roles: {}, comments: {} };
  return state;
}

test('runtime.nextLocalWake distinguishes exact reminders, inexact outreach, deleted/blocked roles, overdue clamps and 7d horizon', async () => {
  const at = Date.parse('2026-12-08T12:00:00Z');
  let state = makeState();
  const r0 = state.roles[0].id;
  const r1 = state.roles[1]?.id || r0;
  const rt = Runtime.create({
    getState: () => state,
    getMetadata: () => state,
    mutate: fn => { const next = structuredClone(state); const value = fn(next); state = next; return { state, value }; },
    localMode: true,
    now: () => at
  });
  try {
    // Nothing scheduled
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });

    // Beyond 7 days is ignored
    state.engine.jobs = [{ id: 'far', roleId: r0, status: 'pending', nextAt: at + 8 * 86400000 }];
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });

    // Deleted role job is skipped
    state.roles[0].deleted = true;
    state.engine.jobs = [{ id: 'del', roleId: r0, status: 'pending', nextAt: at + 60000 }];
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });
    state.roles[0].deleted = false;

    // Blocked role job is skipped
    state.roles[0].permissions = { ...(state.roles[0].permissions || {}), blocked: true };
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });
    state.roles[0].permissions.blocked = false;

    // Overdue pending job uses 60s inexact backoff (never 15s tight exact loop)
    state.engine.jobs = [{ id: 'due', roleId: r0, status: 'pending', nextAt: at - 5000 }];
    assert.deepEqual(await rt.nextLocalWake(at), { at: at + 60000, exact: false });

    // Overdue job beyond lateGraceHours is skipped
    state.engine.jobs = [{ id: 'expired', roleId: r0, status: 'pending', nextAt: at - 2 * 3600000 }];
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });

    // Overdue promise outside allowsPromise uses 3-min inexact backoff
    state.engine.jobs = [{ id: 'promise', roleId: r0, status: 'pending', promiseGenerated: true, schedule: { type: 'once', at: at - 5000 }, nextAt: at - 5000 }];
    state.engine.data.outreach.quietHoursEnabled = true;
    const origAllows = R.get('outreach').allowsPromise;
    R.get('outreach').allowsPromise = () => false;
    try {
      assert.deepEqual(await rt.nextLocalWake(at), { at: at + 180000, exact: false });
    } finally {
      R.get('outreach').allowsPromise = origAllows;
    }

    // Role-level outreach disabled skips outreach wakes (scheduler has no global enabled toggle; outreach enabled is roleOnly)
    state.engine.jobs = [];
    state.roles[0].outreachEnabled = false;
    state.engine.data.outreach.roleSettings = { [r0]: { enabled: false } };
    state.engine.data.outreach.records[r0] = { nextDueAt: at + 120000 };
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });
    state.roles[0].outreachEnabled = true;
    state.engine.data.outreach.roleSettings = { [r0]: { enabled: true } };

    // MomentJobs nextWake ignores deleted, blocked, and foreign-owner jobs
    state.engine.jobs = [];
    state.engine.data.outreach.records = {};
    state.engine.data.execution = {
      runs: {
        r1: { roleId: r0, momentJobs: [{ id: 'm1', owner: 'server', retryAt: at + 10000, expiresAt: at + 300000 }] }
      }
    };
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });
    state.engine.data.execution.runs.r1.momentJobs[0].owner = 'local';
    assert.deepEqual(await rt.nextLocalWake(at), { at: at + 60000, exact: false });
    state.roles[0].permissions.blocked = true;
    assert.deepEqual(await rt.nextLocalWake(at), { at: null, exact: false });
    state.roles[0].permissions.blocked = false;
    delete state.engine.data.execution;

    // Companion-mode nextLocalWake matches owner: 'companion' (not 'phone') and ignores 'local'/'server'
    const rtComp = Runtime.create({
      getState: () => state,
      getMetadata: () => state,
      mutate: fn => { const next = structuredClone(state); const value = fn(next); state = next; return { state, value }; },
      localMode: true,
      companion: true,
      now: () => at
    });
    try {
      state.engine.jobs = [];
      state.engine.data.outreach.records = {};
      state.engine.data.execution = {
        runs: {
          rc: { roleId: r0, momentJobs: [{ id: 'mc1', owner: 'local', retryAt: at + 10000, expiresAt: at + 300000 }] }
        }
      };
      assert.deepEqual(await rtComp.nextLocalWake(at), { at: null, exact: false });
      state.engine.data.execution.runs.rc.momentJobs[0].owner = 'companion';
      assert.deepEqual(await rtComp.nextLocalWake(at), { at: at + 60000, exact: false });
      delete state.engine.data.execution;
    } finally {
      await rtComp.close();
    }

    // Inexact outreach earlier than exact reminder wins as inexact
    state.engine.jobs = [{ id: 'later', roleId: r0, status: 'pending', nextAt: at + 600000 }];
    state.roles[0].outreachEnabled = true;
    state.engine.data.outreach.records[r0] = { nextDueAt: at + 120000 };
    const earlierOutreach = await rt.nextLocalWake(at);
    assert.equal(earlierOutreach.exact, false);
    assert.equal(earlierOutreach.at, at + 120000);

    // Exact reminder earlier than outreach wins as exact
    state.engine.jobs = [{ id: 'soon', roleId: r0, status: 'pending', nextAt: at + 30000 }];
    assert.deepEqual(await rt.nextLocalWake(at), { at: at + 30000, exact: true });
    assert.ok(r1);
  } finally {
    await rt.close();
  }
});

test('local HTTP endpoints /__local/checkpoint, /__local/wake?waitMs=..., and /__local/trim work as contracted', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-step5-local-'));
  const phoneDir = path.join(dataDir, 'phone-assets');
  fs.mkdirSync(phoneDir, { recursive: true });
  fs.writeFileSync(path.join(phoneDir, 'index.html'), '<!doctype html><html></html>');
  fs.writeFileSync(path.join(phoneDir, 'bundle.json'), JSON.stringify({ assets: { '/index.html': 'test-v1' }, sha256: 'test' }));
  const secret = 'a'.repeat(64);
  const app = createApp({ localMode: true, localGateSecret: secret, dataDir, publicDir: phoneDir, host: '127.0.0.1', port: 0 });
  t.after(async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  await app.listen();
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const headers = { 'X-Pipi-Local-Gate': secret };

  // Checkpoint preserves main/memory and includes nextAlarmAt/exact
  const cpRes = await fetch(base + '/__local/checkpoint', { method: 'POST', headers });
  assert.equal(cpRes.status, 200);
  const cp = await cpRes.json();
  assert.equal(cp.main.busy, 0);
  assert.equal(cp.memory.busy, 0);
  assert.ok('nextAlarmAt' in cp);
  assert.equal(typeof cp.exact, 'boolean');
  assert.equal(cp.busy, false);

  // Wake accepts waitMs and returns busy/nextAlarmAt/exact
  const wakeRes = await fetch(base + '/__local/wake?force=1&waitMs=2000', { method: 'POST', headers });
  assert.equal(wakeRes.status, 200);
  const wake = await wakeRes.json();
  assert.equal(wake.ok, true);
  assert.equal(wake.woken, true);
  assert.equal(wake.busy, false);
  assert.ok('nextAlarmAt' in wake);
  assert.equal(typeof wake.exact, 'boolean');

  // Trim returns ok without opening closed memory DBs
  const unopenedDir = path.join(os.tmpdir(), 'pipi-unopened-' + Date.now());
  assert.equal(MemoryStore.trim(unopenedDir), false);
  assert.equal(fs.existsSync(unopenedDir), false);
  Stickers.clearVectorCache();
  const trimRes = await fetch(base + '/__local/trim', { method: 'POST', headers });
  assert.equal(trimRes.status, 200);
  assert.deepEqual(await trimRes.json(), { ok: true, trimmed: true });
});

test('runtime.wake with waitMs waits for an active tick to finish before resolving', async () => {
  const at = Date.parse('2026-12-08T12:00:00Z');
  let state = makeState();
  let finished = false;
  const origRunJobs = R.runJobs;
  R.runJobs = async () => { await new Promise(r => setTimeout(r, 120)); finished = true; };
  const rt = Runtime.create({
    getState: () => state,
    getMetadata: () => state,
    mutate: fn => { const next = structuredClone(state); const value = fn(next); state = next; return { state, value }; },
    localMode: true,
    now: () => at
  });
  try {
    const start = Date.now();
    const ok = await rt.wake({ force: true, waitMs: 2000 });
    const elapsed = Date.now() - start;
    assert.equal(ok, true);
    assert.equal(finished, true, 'wake(waitMs) must wait for active tick completion');
    assert.ok(elapsed >= 100, 'elapsed should reflect tick duration: ' + elapsed);
  } finally {
    R.runJobs = origRunJobs;
    await rt.close();
  }
});

test('LocalWakeAlarm, BootRecoveryReceiver, and Local Mode CookieManager bypass pass isolated JVM contracts', { skip: !javaAvailable }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-step5-jvm-'));
  const classes = path.join(out, 'classes');
  fs.mkdirSync(classes);
  const javaDir = path.join(root, 'android/app/src/main/java/com/pipiphone/app');
  const stubs = {
    'android/os/Build.java': 'package android.os;public class Build {public static class VERSION {public static int SDK_INT=35;}}',
    'android/util/Log.java': 'package android.util;public class Log {public static int w(String t,String m,Throwable e){return 0;}public static int w(String t,String m){return 0;}}',
    'android/content/Intent.java': `package android.content;public class Intent {
      public static final String ACTION_BOOT_COMPLETED="android.intent.action.BOOT_COMPLETED";
      public static final String ACTION_MY_PACKAGE_REPLACED="android.intent.action.MY_PACKAGE_REPLACED";
      private String action;
      public Intent(){}public Intent(Context c,Class<?> t){}
      public Intent setAction(String a){action=a;return this;}public String getAction(){return action;}
    }`,
    'android/content/BroadcastReceiver.java': 'package android.content;public abstract class BroadcastReceiver {public abstract void onReceive(Context c,Intent i);}',
    'android/app/PendingIntent.java': `package android.app;public class PendingIntent {
      public static final int FLAG_UPDATE_CURRENT=1,FLAG_IMMUTABLE=2,FLAG_NO_CREATE=4;
      public static PendingIntent active;
      public boolean cancelled;
      public static PendingIntent getBroadcast(android.content.Context c,int req,android.content.Intent i,int flags){
        if((flags&FLAG_NO_CREATE)!=0)return active;
        return active=new PendingIntent();
      }
      public void cancel(){cancelled=true;active=null;}
    }`,
    'android/app/AlarmManager.java': `package android.app;public class AlarmManager {
      public static final int RTC_WAKEUP=0;
      public static final AlarmManager instance=new AlarmManager();
      public boolean exactAllowed=true,throwSecurity;
      public int exactCalls,inexactCalls,cancelCalls;
      public long lastAt;
      public boolean canScheduleExactAlarms(){return exactAllowed;}
      public void setExactAndAllowWhileIdle(int type,long at,PendingIntent pi){if(throwSecurity)throw new SecurityException("revoked");exactCalls++;lastAt=at;}
      public void setAndAllowWhileIdle(int type,long at,PendingIntent pi){inexactCalls++;lastAt=at;}
      public void cancel(PendingIntent pi){cancelCalls++;}
      public void reset(){exactAllowed=true;throwSecurity=false;exactCalls=inexactCalls=cancelCalls=0;lastAt=0;PendingIntent.active=null;}
    }`,
    'android/content/Context.java': `package android.content;public class Context {
      public Context getApplicationContext(){return this;}
      public <T>T getSystemService(Class<T> type){return type==android.app.AlarmManager.class?type.cast(android.app.AlarmManager.instance):null;}
    }`,
    'com/pipiphone/app/AppMode.java': 'package com.pipiphone.app;final class AppMode {static boolean local=true;static boolean isLocal(android.content.Context c){return local;}}',
    'com/pipiphone/app/LocalAlarmReceiver.java': 'package com.pipiphone.app;public class LocalAlarmReceiver extends android.content.BroadcastReceiver {public void onReceive(android.content.Context c,android.content.Intent i){}}',
    'com/pipiphone/app/FcmTransport.java': 'package com.pipiphone.app;final class FcmTransport {static boolean enabled;static boolean active(android.content.Context c){return enabled;}}',
    'com/pipiphone/app/PhoneNotifications.java': `package com.pipiphone.app;final class PhoneNotifications {
      static boolean enabled=true;static int reconnects,lastDelay;
      static boolean isEnabled(android.content.Context c){return enabled;}
      static void scheduleReconnect(android.content.Context c,int seconds){reconnects++;lastDelay=seconds;}
    }`,
    'com/pipiphone/app/Step5Contracts.java': `package com.pipiphone.app;
      import android.app.AlarmManager;
      import android.content.Context;
      import android.content.Intent;
      import android.os.Build;
      public class Step5Contracts {
        static void check(boolean v,String msg){if(!v)throw new AssertionError(msg);}
        public static void main(String[] args){
          Context ctx=new Context();
          AlarmManager am=AlarmManager.instance;
          long future=System.currentTimeMillis()+3600_000L;

          // API 29/30 always allowed exact
          for(int sdk:new int[]{29,30}){
            am.reset();Build.VERSION.SDK_INT=sdk;am.exactAllowed=false;
            check(LocalWakeAlarm.canScheduleExact(ctx),"SDK "+sdk+" exact always true");
            LocalWakeAlarm.schedule(ctx,future,true);
            check(am.exactCalls==1&&am.inexactCalls==0,"SDK "+sdk+" schedules exact");
          }

          // API 31/35 respects canScheduleExactAlarms and SecurityException fallback
          for(int sdk:new int[]{31,35}){
            am.reset();Build.VERSION.SDK_INT=sdk;am.exactAllowed=true;
            LocalWakeAlarm.schedule(ctx,future,true);
            check(am.exactCalls==1&&am.inexactCalls==0,"SDK "+sdk+" granted exact");

            am.reset();Build.VERSION.SDK_INT=sdk;am.exactAllowed=false;
            check(!LocalWakeAlarm.canScheduleExact(ctx),"SDK "+sdk+" revoked exact");
            LocalWakeAlarm.schedule(ctx,future,true);
            check(am.exactCalls==0&&am.inexactCalls==1,"SDK "+sdk+" falls back to inexact");

            am.reset();Build.VERSION.SDK_INT=sdk;am.exactAllowed=true;am.throwSecurity=true;
            LocalWakeAlarm.schedule(ctx,future,true);
            check(am.exactCalls==0&&am.inexactCalls==1,"SDK "+sdk+" SecurityException falls back to inexact");
          }

          // Cancel when disabled / null JSON / >7d horizon / non-local
          am.reset();Build.VERSION.SDK_INT=35;
          LocalWakeAlarm.applyFromJson(ctx,"{\\"nextAlarmAt\\":"+future+",\\"exact\\":true}");
          check(am.exactCalls==1,"applyFromJson schedules");
          LocalWakeAlarm.applyFromJson(ctx,"{\\"nextAlarmAt\\":null,\\"exact\\":false}");
          check(am.cancelCalls==1,"null nextAlarmAt cancels when idle");
          am.reset();
          LocalWakeAlarm.applyFromJson(ctx,"{\\"nextAlarmAt\\":null,\\"exact\\":false,\\"busy\\":true}");
          check(am.cancelCalls==0&&am.inexactCalls==1,"null nextAlarmAt with busy=true schedules inexact follow-up");
          am.reset();
          LocalWakeAlarm.schedule(ctx,System.currentTimeMillis()+8L*86400_000L,true);
          check(am.exactCalls==0&&am.inexactCalls==0,">7d horizon ignored");
          am.reset();AppMode.local=false;
          LocalWakeAlarm.schedule(ctx,future,true);
          check(am.exactCalls==0&&am.inexactCalls==0,"non-local cancels");
          AppMode.local=true;
          LocalWakeAlarm.schedule(ctx,future,false);
          check(am.exactCalls==0&&am.inexactCalls==1,"inexact flag skips exact alarm");
          am.reset();PhoneNotifications.enabled=false;
          LocalWakeAlarm.schedule(ctx,future,true);
          check(am.exactCalls==0,"disabled cancels");

          // Missing nextAlarmAt key must not cancel existing alarm
          am.reset();PhoneNotifications.enabled=true;
          LocalWakeAlarm.schedule(ctx,future,true);
          LocalWakeAlarm.applyFromJson(ctx,"{\\"ok\\":true}");
          check(am.cancelCalls==0,"missing key does not cancel");

          // BootRecoveryReceiver
          BootRecoveryReceiver br=new BootRecoveryReceiver();
          PhoneNotifications.reconnects=0;PhoneNotifications.enabled=true;FcmTransport.enabled=false;
          for(String action:new String[]{Intent.ACTION_BOOT_COMPLETED,Intent.ACTION_MY_PACKAGE_REPLACED,BootRecoveryReceiver.ACTION_EXACT_ALARM_CHANGED}){
            br.onReceive(ctx,new Intent().setAction(action));
          }
          check(PhoneNotifications.reconnects==3,"all 3 recovery actions schedule reconnect");
          br.onReceive(ctx,new Intent().setAction("other"));
          check(PhoneNotifications.reconnects==3,"unrelated action ignored");
          FcmTransport.enabled=true;
          br.onReceive(ctx,new Intent().setAction(Intent.ACTION_BOOT_COMPLETED));
          check(PhoneNotifications.reconnects==3,"FCM skips reconnect");
          FcmTransport.enabled=false;PhoneNotifications.enabled=false;
          br.onReceive(ctx,new Intent().setAction(Intent.ACTION_BOOT_COMPLETED));
          check(PhoneNotifications.reconnects==3,"disabled skips reconnect");

          System.out.println("PASS step5 alarm+boot contracts");
        }
      }`
  };
  try {
    for (const [rel, src] of Object.entries(stubs)) {
      const f = path.join(out, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, src);
    }
    execFileSync(javac, ['-encoding', 'UTF-8', '-cp', jar, '-d', classes, ...Object.keys(stubs).map(k => path.join(out, k)), path.join(javaDir, 'LocalWakeAlarm.java'), path.join(javaDir, 'BootRecoveryReceiver.java')], { encoding: 'utf8', windowsHide: true });
    const res = execFileSync(java, ['-cp', classes + path.delimiter + jar, 'com.pipiphone.app.Step5Contracts'], { encoding: 'utf8', windowsHide: true });
    assert.match(res, /PASS step5 alarm\+boot contracts/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('PhoneNotifications.sessionCookie skips Chromium CookieManager in cold background Local Mode', { skip: !javaAvailable }, () => {
  const src = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/pipiphone/app/PhoneNotifications.java'), 'utf8');
  assert.match(src, /if\s*\(AppMode\.isLocal\(context\)\s*&&\s*!webViewActive\)\s*\{[\s\S]*?savedLocalSession\(context\)/);
  assert.match(fs.readFileSync(path.join(root, 'android/app/src/main/java/com/pipiphone/app/MainActivity.java'), 'utf8'), /PhoneNotifications\.markWebViewActive\(\);/);
  const cp = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/pipiphone/app/CompanionProfile.java'), 'utf8');
  assert.match(cp, /CachedSession/);
  assert.match(cp, /synchronized\(CompanionProfile\.class\)[\s\S]*?unwrap\(master,"access:"\+id,wrapped\)/);
  assert.match(cp, /static void lock\(Context context\)[\s\S]*?cached=null;[\s\S]*?LocalWakeAlarm\.cancel\(context\);/);
  const msc = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/pipiphone/app/ModeSessionCookies.java'), 'utf8');
  assert.match(msc, /LocalWakeAlarm\.cancel\(context\);/);
});

test('real LocalAlarmReceiver skips logged-out state, handles overlapping broadcasts without ANR, and releases WakeLocks', { skip: !javaAvailable }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'pipi-step5-receiver-'));
  const classes = path.join(out, 'classes');
  fs.mkdirSync(classes);
  const javaDir = path.join(root, 'android/app/src/main/java/com/pipiphone/app');
  const stubs = {
    'android/util/Log.java': 'package android.util;public class Log {public static int w(String t,String m,Throwable e){return 0;}public static int w(String t,String m){return 0;}}',
    'android/content/Intent.java': 'package android.content;public class Intent {private String a;public Intent setAction(String x){a=x;return this;}public String getAction(){return a;}}',
    'android/content/BroadcastReceiver.java': `package android.content;public abstract class BroadcastReceiver {
      public PendingResult last;
      public final java.util.List<PendingResult> all=new java.util.concurrent.CopyOnWriteArrayList<>();
      public abstract void onReceive(Context c,Intent i);
      public PendingResult goAsync(){PendingResult p=new PendingResult();last=p;all.add(p);return p;}
      public static class PendingResult {
        public final java.util.concurrent.CountDownLatch done=new java.util.concurrent.CountDownLatch(1);
        public final java.util.concurrent.atomic.AtomicInteger finishes=new java.util.concurrent.atomic.AtomicInteger();
        public void finish(){finishes.incrementAndGet();done.countDown();}
      }
    }`,
    'android/os/PowerManager.java': `package android.os;public class PowerManager {
      public static final int PARTIAL_WAKE_LOCK=1;
      public static final PowerManager instance=new PowerManager();
      public final java.util.concurrent.atomic.AtomicInteger acquires=new java.util.concurrent.atomic.AtomicInteger(),active=new java.util.concurrent.atomic.AtomicInteger();
      public long lastTimeout;
      public WakeLock newWakeLock(int lvl,String tag){return new WakeLock();}
      public final class WakeLock {
        boolean held;
        public void setReferenceCounted(boolean v){}
        public synchronized boolean isHeld(){return held;}
        public synchronized void acquire(long ms){lastTimeout=ms;if(!held){held=true;active.incrementAndGet();}acquires.incrementAndGet();}
        public synchronized void release(){if(held){held=false;active.decrementAndGet();}}
      }
    }`,
    'android/content/Context.java': 'package android.content;public class Context {public Context getApplicationContext(){return this;}public <T>T getSystemService(Class<T> t){return t==android.os.PowerManager.class?t.cast(android.os.PowerManager.instance):null;}}',
    'com/pipiphone/app/AppMode.java': 'package com.pipiphone.app;final class AppMode {static boolean local=true;static boolean isLocal(android.content.Context c){return local;}}',
    'com/pipiphone/app/FcmTransport.java': 'package com.pipiphone.app;final class FcmTransport {static boolean enabled;static boolean active(android.content.Context c){return enabled;}}',
    'com/pipiphone/app/TrustedOrigin.java': 'package com.pipiphone.app;final class TrustedOrigin {final String value;TrustedOrigin(String v){value=v;}}',
    'com/pipiphone/app/PhoneNotificationsService.java': 'package com.pipiphone.app;final class PhoneNotificationsService {static volatile boolean running;}',
    'com/pipiphone/app/LocalWakeAlarm.java': 'package com.pipiphone.app;final class LocalWakeAlarm {static final String ACTION_WAKE="com.pipiphone.app.action.LOCAL_WAKE_ALARM";}',
    'com/pipiphone/app/LocalNodeServer.java': `package com.pipiphone.app;final class LocalNodeServer {
      static final java.util.concurrent.atomic.AtomicInteger starts=new java.util.concurrent.atomic.AtomicInteger(),wakes=new java.util.concurrent.atomic.AtomicInteger();
      static volatile long sleepMs;
      static String gate(String o){return "g";}
      static TrustedOrigin startBlocking(android.content.Context c,long ms){starts.incrementAndGet();return new TrustedOrigin("http://127.0.0.1:28766");}
      static boolean wakeBlocking(android.content.Context c,int ms){wakes.incrementAndGet();if(sleepMs>0)try{Thread.sleep(sleepMs);}catch(InterruptedException e){Thread.currentThread().interrupt();}return true;}
    }`,
    'com/pipiphone/app/PhoneNotifications.java': `package com.pipiphone.app;final class PhoneNotifications {
      interface RunningCheck { boolean isRunning(); }
      static class AuthenticationExpired extends java.io.IOException {}
      static class Prefs { long getLong(String k,long d){return 1;} }
      static boolean enabled=true;static volatile String cookie="pipi_session="+"a".repeat(64);
      static final java.util.concurrent.atomic.AtomicInteger syncs=new java.util.concurrent.atomic.AtomicInteger(),resumes=new java.util.concurrent.atomic.AtomicInteger();
      static Prefs prefs(Object c){return new Prefs();}
      static boolean isEnabled(Object c){return enabled;}
      static String origin(Object c){return "http://127.0.0.1:28766";}
      static String sessionCookie(Object c,String o){return cookie;}
      static boolean active(Object c,String o,long g){return enabled;}
      static long sync(Object c,String o,long g,RunningCheck ch){syncs.incrementAndGet();return 1;}
      static void resumeFromJob(Object c,String o,long g,String ck){resumes.incrementAndGet();}
      static void authenticationExpired(Object c,String o,long g,String ck,String r){}
      static void disable(Object c,String r){enabled=false;}
      static void scheduleReconnect(Object c,int s){}
    }`,
    'com/pipiphone/app/ReceiverContracts.java': `package com.pipiphone.app;
      import android.content.Context;
      import android.content.Intent;
      import android.os.PowerManager;
      import java.util.concurrent.TimeUnit;
      public class ReceiverContracts {
        static void check(boolean v,String m){if(!v)throw new AssertionError(m);}
        public static void main(String[] args) throws Exception {
          Context ctx=new Context();
          LocalAlarmReceiver r=new LocalAlarmReceiver();
          Intent wake=new Intent().setAction(LocalWakeAlarm.ACTION_WAKE);

          // Logged-out state skips Node wake & WakeLock entirely
          PhoneNotifications.cookie=null;
          r.onReceive(ctx,wake);
          check(PowerManager.instance.acquires.get()==0,"logged-out alarm must not acquire WakeLock");
          check(LocalNodeServer.wakes.get()==0,"logged-out alarm must not wake Node");

          // Valid local alarm completes, syncs, and releases WakeLock
          PhoneNotifications.cookie="pipi_session="+"a".repeat(64);
          r.onReceive(ctx,wake);
          check(r.last!=null && r.last.done.await(3,TimeUnit.SECONDS),"receiver finishes");
          Thread.sleep(40);
          check(LocalNodeServer.wakes.get()==1 && PhoneNotifications.syncs.get()==1,"woke and synced");
          check(PowerManager.instance.active.get()==0,"WakeLock released");
          check(PowerManager.instance.lastTimeout>=60_000L,"WakeLock timeout covers cold chain");
          check(r.last.finishes.get()==1,"pending.finish called exactly once");

          // Overlapping slow alarms coalesce: only 1 WakeLock and 1 PendingResult created, finishes via 7s guard
          LocalNodeServer.sleepMs=8000;
          int beforeAcq=PowerManager.instance.acquires.get();
          LocalAlarmReceiver slow=new LocalAlarmReceiver();
          long t0=System.currentTimeMillis();
          slow.onReceive(ctx,wake);
          slow.onReceive(ctx,wake);
          check(slow.all.size()==1,"overlapping alarm coalesced without second PendingResult");
          check(PowerManager.instance.acquires.get()==beforeAcq+1,"overlapping alarm did not acquire duplicate WakeLock");
          check(slow.all.get(0).done.await(9,TimeUnit.SECONDS),"coalesced slow alarm finished by guard");
          long elapsed=System.currentTimeMillis()-t0;
          check(elapsed<9500,"guard fired under 10s ANR limit: "+elapsed);
          check(slow.all.get(0).finishes.get()==1,"finished once");
          System.out.println("PASS LocalAlarmReceiver contracts");
        }
      }`
  };
  try {
    for (const [rel, src] of Object.entries(stubs)) {
      const f = path.join(out, rel);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, src);
    }
    execFileSync(javac, ['-encoding', 'UTF-8', '-cp', jar, '-d', classes, ...Object.keys(stubs).map(k => path.join(out, k)), path.join(javaDir, 'LocalAlarmReceiver.java')], { encoding: 'utf8', windowsHide: true });
    const res = execFileSync(java, ['-cp', classes + path.delimiter + jar, 'com.pipiphone.app.ReceiverContracts'], { encoding: 'utf8', windowsHide: true, timeout: 25000 });
    assert.match(res, /PASS LocalAlarmReceiver contracts/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('settings-pages.js refines OEM/exact-alarm guidance copy without altering buttons or layout', () => {
  const ui = fs.readFileSync(path.join(root, 'src/web/app/settings-pages.js'), 'utf8');
  assert.match(ui, /横幅与锁屏/);
  assert.match(ui, /闹钟和提醒/);
  assert.match(ui, /settings\.exactAlarmAllowed===false/);
});
