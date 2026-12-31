package com.pipiphone.app;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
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
        if (!PhoneNotifications.isEnabled(this) || PhoneNotificationsService.isStreamHealthy()) return false;
        if (FcmTransport.active(this) && params.getJobId()!=PhoneNotifications.JOB_ID) return false;
        JobRun run=new JobRun(params);
        synchronized(runs){if(runs.containsKey(params.getJobId()))return false;runs.put(params.getJobId(),run);}
        if(PhoneNotificationsService.running)PhoneNotificationsService.nudgeReconnect();
        final boolean local = AppMode.isLocal(this);
        final long generation = PhoneNotifications.prefs(this).getLong("generation", 0);
        run.worker = new Thread(() -> {
            boolean retry=false;
            String serverOrigin = PhoneNotifications.origin(this);
            String sessionCookie = PhoneNotifications.sessionCookie(this, serverOrigin);
            PowerManager.WakeLock lock = acquireWakeLock("pipi:notify-job", 75_000L);
            try {
                if(FcmTransport.active(this)){
                    FcmTransport.checkRegistration(this,generation);
                    if(!run.active()||FcmTransport.active(this))return;
                }
                if (local) {
                    if (serverOrigin.isEmpty() || LocalNodeServer.gate(serverOrigin) == null) {
                        TrustedOrigin started = LocalNodeServer.startBlocking(this, 15000);
                        if (started == null) throw new IOException("本机服务暂未就绪");
                        serverOrigin = started.value;
                    }
                    sessionCookie = PhoneNotifications.sessionCookie(this, serverOrigin);
                    LocalNodeServer.wakeBlocking(this);
                }
                long revision = PhoneNotifications.sync(this, serverOrigin, generation, run::active);
                if (revision >= 0 && run.active() && !PhoneNotificationsService.running && PhoneNotifications.active(this, serverOrigin, generation)) {
                    PhoneNotifications.connectionStatus(this, local ? "本机后台定期补检已完成；下次检查由系统调度" : "系统延迟检查已完成；下次检查时间由系统决定");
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
                releaseWakeLock(lock);
                final String finalOrigin = serverOrigin;
                final boolean retryRequested=retry;
                new Handler(Looper.getMainLooper()).post(() -> {
                    synchronized(runs){if(!run.active())return;runs.remove(params.getJobId());}
                    jobFinished(params,retryRequested&&PhoneNotifications.active(this,finalOrigin,generation));
                });
            }
        }, "pipi-notification-catch-up-"+params.getJobId());
        run.worker.start();
        return true;
    }

    private PowerManager.WakeLock acquireWakeLock(String tag, long timeoutMs) {
        try {
            PowerManager power = getSystemService(PowerManager.class);
            if (power == null) return null;
            PowerManager.WakeLock lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, tag);
            lock.setReferenceCounted(false);
            lock.acquire(timeoutMs);
            return lock;
        } catch (RuntimeException error) {
            android.util.Log.w("PipiNotifications", "无法申请延迟检查唤醒锁", error);
            return null;
        }
    }

    private static void releaseWakeLock(PowerManager.WakeLock lock) {
        if (lock == null) return;
        try {
            if (lock.isHeld()) lock.release();
        } catch (RuntimeException ignored) {}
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
