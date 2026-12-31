// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-arms background catch-up after device reboot, app update, or exact-alarm grant. */
public final class BootRecoveryReceiver extends BroadcastReceiver {
    static final String ACTION_EXACT_ALARM_CHANGED = "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";

    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                && !ACTION_EXACT_ALARM_CHANGED.equals(action)) return;
        Context app = context.getApplicationContext();
        if (PhoneNotifications.isEnabled(app) && !FcmTransport.active(app)) {
            PhoneNotifications.scheduleReconnect(app, 15);
        }
    }
}
