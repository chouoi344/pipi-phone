package com.pipiphone.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Handler;
import android.os.Looper;

/** Backstop for an accepted quick reply if the process or network disappeared. */
public final class PhoneNotificationActionJob extends JobService {
    private volatile JobParameters active;
    @Override public boolean onStartJob(JobParameters params) {
        active=params;
        PhoneNotificationActionReceiver.NETWORK.execute(() -> {
            boolean retry=PhoneNotificationActionReceiver.drain(getApplicationContext(),()->active==params);
            new Handler(Looper.getMainLooper()).post(()->{
                if(active==params){active=null;jobFinished(params,retry);}
            });
        });
        return true;
    }
    @Override public boolean onStopJob(JobParameters params) {
        if(active!=params)return false;
        active=null;
        return PhoneNotifications.isEnabled(this);
    }
}
