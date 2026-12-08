package com.pipiphone.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONException;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Map;

/** Periodic delayed catch-up, including after the real-time service times out. */
public final class PhoneNotificationsJobService extends JobService {
    private final Map<Integer,JobRun> runs=new HashMap<>();

    private final class JobRun {
        final JobParameters params;
        volatile boolean cancelled;
        Thread worker;
        JobRun(JobParameters params){this.params=params;}
        boolean active(){synchronized(runs){return !cancelled && runs.get(params.getJobId())==this;}}
        void cancel(){cancelled=true;worker.interrupt();}
    }

    @Override public boolean onStartJob(JobParameters params) {
        if (AppMode.isLocal(this)) return false;
        if (!PhoneNotifications.isEnabled(this) || FcmTransport.active(this) || PhoneNotificationsService.isStreamHealthy()) return false;
        JobRun run=new JobRun(params);
        synchronized(runs){if(runs.containsKey(params.getJobId()))return false;runs.put(params.getJobId(),run);}
        if(PhoneNotificationsService.running)PhoneNotificationsService.nudgeReconnect();
        String serverOrigin = PhoneNotifications.origin(this);
        long generation = PhoneNotifications.prefs(this).getLong("generation", 0);
        String sessionCookie = PhoneNotifications.cookie(serverOrigin);
        run.worker = new Thread(() -> {
            boolean retry=false;
            try {
                long revision = PhoneNotifications.sync(this, serverOrigin, generation, run::active);
                if (revision >= 0 && run.active() && !PhoneNotificationsService.running && PhoneNotifications.active(this, serverOrigin, generation)) {
                    PhoneNotifications.connectionStatus(this, "系统延迟检查已完成；下次检查时间由系统决定");
                    PhoneNotifications.resumeFromJob(this,serverOrigin,generation,sessionCookie);
                }
            } catch (PhoneNotifications.AuthenticationExpired error) {
                if (run.active() && PhoneNotifications.active(this, serverOrigin, generation)) PhoneNotifications.authenticationExpired(this, serverOrigin, generation, sessionCookie, "登录已失效，重新登录后恢复后台通知");
            } catch (SecurityException error) {
                if (run.active() && PhoneNotifications.active(this, serverOrigin, generation)) PhoneNotifications.disable(this, "登录或通知权限已失效，请重新开启");
            } catch (IOException | JSONException error) {
                if (run.active() && !PhoneNotificationsService.running && PhoneNotifications.active(this, serverOrigin, generation)) {
                    PhoneNotifications.connectionStatus(this, "系统延迟检查暂未连接成功，将按系统退避重试");
                    retry=params.getJobId()==PhoneNotifications.RECONNECT_JOB_ID;
                }
            } finally {
                final boolean retryRequested=retry;
                new Handler(Looper.getMainLooper()).post(() -> {
                    synchronized(runs){if(!run.active())return;runs.remove(params.getJobId());}
                    jobFinished(params,retryRequested&&PhoneNotifications.active(this,serverOrigin,generation));
                });
            }
        }, "pipi-notification-catch-up-"+params.getJobId());
        run.worker.start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) {
        JobRun run;synchronized(runs){run=runs.remove(params.getJobId());}
        if(run!=null)run.cancel();
        return PhoneNotifications.isEnabled(this)&&!FcmTransport.active(this)&&!PhoneNotificationsService.running;
    }

    @Override public void onDestroy() {
        ArrayList<JobRun> active;
        synchronized(runs){active=new ArrayList<>(runs.values());runs.clear();}
        for(JobRun run:active){run.cancel();jobFinished(run.params,false);}
        super.onDestroy();
    }
}
