// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.PowerManager;
import android.util.Log;
import org.json.JSONException;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Handles Local Mode next-wake alarms with coalescing, a bounded WakeLock, and non-blocking ANR-safe finish guard. */
public final class LocalAlarmReceiver extends BroadcastReceiver {
    private static final String TAG = "PipiLocalAlarm";
    private static final AtomicBoolean IN_FLIGHT = new AtomicBoolean(false);
    private static final AtomicBoolean RERUN_PENDING = new AtomicBoolean(false);
    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "pipi-local-alarm-worker");
        thread.setDaemon(true);
        return thread;
    });
    private static final ScheduledExecutorService FINISH_SCHEDULER = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "pipi-local-alarm-finish");
        thread.setDaemon(true);
        return thread;
    });

    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null || !LocalWakeAlarm.ACTION_WAKE.equals(intent.getAction())) return;
        final Context app = context.getApplicationContext();
        if (!AppMode.isLocal(app) || !PhoneNotifications.isEnabled(app) || FcmTransport.active(app)) return;
        if (PhoneNotifications.sessionCookie(app, PhoneNotifications.origin(app)) == null) return;
        // Coalesce overlapping alarms so we never stack duplicate 70s WakeLocks or spurious reconnects.
        if (!IN_FLIGHT.compareAndSet(false, true)) {
            RERUN_PENDING.set(true);
            return;
        }
        final PowerManager.WakeLock lock = acquireWakeLock(app, "pipi:local-alarm-wake", 70_000L);
        final PendingResult pending = goAsync();
        final AtomicBoolean finished = new AtomicBoolean(false);
        final AtomicBoolean workerDone = new AtomicBoolean(false);
        final Runnable finishOnce = () -> {
            if (finished.compareAndSet(false, true)) pending.finish();
        };
        final ScheduledFuture<?> guard = FINISH_SCHEDULER.schedule(() -> {
            if (!workerDone.get() && !PhoneNotificationsService.running && PhoneNotifications.isEnabled(app)) {
                PhoneNotifications.scheduleReconnect(app, 30);
            }
            finishOnce.run();
        }, 7, TimeUnit.SECONDS);
        WORKER.execute(() -> {
            try {
                do {
                    RERUN_PENDING.set(false);
                    runOnce(app);
                } while (RERUN_PENDING.get() && AppMode.isLocal(app) && PhoneNotifications.isEnabled(app) && !FcmTransport.active(app));
            } finally {
                workerDone.set(true);
                guard.cancel(false);
                finishOnce.run();
                IN_FLIGHT.set(false);
                releaseWakeLock(lock);
            }
        });
    }

    private static void runOnce(Context app) {
        long generation = PhoneNotifications.prefs(app).getLong("generation", 0);
        String serverOrigin = PhoneNotifications.origin(app);
        String sessionCookie = null;
        try {
            if (serverOrigin.isEmpty() || LocalNodeServer.gate(serverOrigin) == null) {
                TrustedOrigin started = LocalNodeServer.startBlocking(app, 15_000L);
                if (started == null) {
                    PhoneNotifications.scheduleReconnect(app, 15);
                    return;
                }
                serverOrigin = started.value;
            }
            final String targetOrigin = serverOrigin;
            if (!PhoneNotifications.active(app, targetOrigin, generation)) return;
            sessionCookie = PhoneNotifications.sessionCookie(app, targetOrigin);
            if (sessionCookie == null) throw new PhoneNotifications.AuthenticationExpired();
            LocalNodeServer.wakeBlocking(app, 25_000);
            long revision = PhoneNotifications.sync(app, targetOrigin, generation,
                    () -> PhoneNotifications.active(app, targetOrigin, generation));
            if (revision >= 0 && !PhoneNotificationsService.running && PhoneNotifications.active(app, targetOrigin, generation)) {
                PhoneNotifications.resumeFromJob(app, targetOrigin, generation,
                        PhoneNotifications.sessionCookie(app, targetOrigin));
            }
        } catch (PhoneNotifications.AuthenticationExpired error) {
            if (PhoneNotifications.active(app, serverOrigin, generation)) {
                PhoneNotifications.authenticationExpired(app, serverOrigin, generation, sessionCookie, "登录已失效，重新登录后恢复后台通知");
            }
        } catch (SecurityException error) {
            if (PhoneNotifications.active(app, serverOrigin, generation)) {
                PhoneNotifications.disable(app, "登录或通知权限已失效，请重新开启");
            }
        } catch (IOException | JSONException error) {
            if (!PhoneNotificationsService.running && PhoneNotifications.active(app, serverOrigin, generation)) {
                PhoneNotifications.scheduleReconnect(app, 15);
            }
        }
    }

    private static PowerManager.WakeLock acquireWakeLock(Context app, String tag, long timeoutMs) {
        try {
            PowerManager power = app.getSystemService(PowerManager.class);
            if (power == null) return null;
            PowerManager.WakeLock lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, tag);
            lock.setReferenceCounted(false);
            lock.acquire(timeoutMs);
            return lock;
        } catch (RuntimeException error) {
            Log.w(TAG, "无法申请本机唤醒锁", error);
            return null;
        }
    }

    private static void releaseWakeLock(PowerManager.WakeLock lock) {
        if (lock == null) return;
        try {
            if (lock.isHeld()) lock.release();
        } catch (RuntimeException ignored) {}
    }
}
