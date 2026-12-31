// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;
import org.json.JSONException;
import org.json.JSONObject;

/** Schedules one next-wake alarm for Local Mode reminders and background tasks. */
final class LocalWakeAlarm {
    static final String ACTION_WAKE = "com.pipiphone.app.action.LOCAL_WAKE_ALARM";
    static final int REQUEST_CODE = 2005;
    private static final long MAX_HORIZON_MS = 7L * 24L * 3600L * 1000L;
    private static final String TAG = "PipiLocalAlarm";

    private LocalWakeAlarm() {}

    static boolean canScheduleExact(Context context) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager alarm = context.getSystemService(AlarmManager.class);
        return alarm != null && alarm.canScheduleExactAlarms();
    }

    static void schedule(Context context, long triggerAtMs, boolean exact) {
        Context app = context.getApplicationContext();
        if (!AppMode.isLocal(app) || !PhoneNotifications.isEnabled(app) || triggerAtMs <= 0) {
            cancel(app);
            return;
        }
        long now = System.currentTimeMillis();
        long at = Math.max(triggerAtMs, now + (exact ? 5_000L : 15_000L));
        if (at - now > MAX_HORIZON_MS) {
            cancel(app);
            return;
        }
        AlarmManager alarm = app.getSystemService(AlarmManager.class);
        if (alarm == null) return;
        try {
            PendingIntent pi = pendingIntent(app, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            if (exact && canScheduleExact(app)) {
                try {
                    alarm.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
                    return;
                } catch (SecurityException ignored) {
                    // Fall through to inexact allow-while-idle alarm when exact permission is revoked mid-flight.
                }
            }
            alarm.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } catch (RuntimeException error) {
            Log.w(TAG, "无法设置本机唤醒闹钟，保留系统延迟检查", error);
        }
    }

    static void cancel(Context context) {
        Context app = context.getApplicationContext();
        AlarmManager alarm = app.getSystemService(AlarmManager.class);
        if (alarm == null) return;
        try {
            PendingIntent pi = pendingIntent(app, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (pi != null) {
                alarm.cancel(pi);
                pi.cancel();
            }
        } catch (RuntimeException error) {
            Log.w(TAG, "无法取消本机唤醒闹钟", error);
        }
    }

    static void applyFromJson(Context context, String jsonBody) {
        if (jsonBody == null || jsonBody.trim().isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(jsonBody);
            if (!obj.has("nextAlarmAt")) return;
            if (obj.isNull("nextAlarmAt")) {
                if (obj.optBoolean("busy", false)) {
                    schedule(context, System.currentTimeMillis() + 60_000L, false);
                } else {
                    cancel(context);
                }
                return;
            }
            long at = obj.optLong("nextAlarmAt", 0L);
            boolean exact = obj.optBoolean("exact", false);
            if (at > 0) schedule(context, at, exact);
            else cancel(context);
        } catch (JSONException error) {
            Log.w(TAG, "无法解析本机下次唤醒时间", error);
        }
    }

    private static PendingIntent pendingIntent(Context app, int flags) {
        Intent intent = new Intent(app, LocalAlarmReceiver.class).setAction(ACTION_WAKE);
        return PendingIntent.getBroadcast(app, REQUEST_CODE, intent, flags);
    }
}
