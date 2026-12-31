package com.pipiphone.app;

import android.app.job.JobParameters;
import android.os.Handler;
import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

public final class PhoneNotificationsJobServiceTest {
    static int passed;
    static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
    static void finished(PhoneNotificationsJobService service) throws Exception {
        long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(!Handler.hasPending()){if(System.nanoTime()>end)throw new AssertionError("job did not complete");Thread.sleep(2);}Handler.drain();
    }
    static void reset(){PhoneNotifications.reset();AppMode.local=false;PhoneNotificationsService.running=false;Handler.drain();}
    public static void main(String[] args) throws Exception {
        reset();AppMode.local=true;PhoneNotificationsJobService local=new PhoneNotificationsJobService();
        check(local.onStartJob(new JobParameters(2003)),"local mode catch-up job did not start");finished(local);
        check(local.finishes==1&&PhoneNotifications.syncs.get()==1,"local mode catch-up job did not complete sync");passed++;
        reset();PhoneNotificationsJobService blocked=new PhoneNotificationsJobService();JobParameters reconnect=new JobParameters(2003);
        PhoneNotifications.enabled=false;check(!blocked.onStartJob(reconnect)&&!blocked.onStopJob(reconnect),"disabled job revived");PhoneNotifications.enabled=true;PhoneNotifications.fcm=true;check(!blocked.onStartJob(reconnect)&&!blocked.onStopJob(reconnect),"FCM and realtime competed");PhoneNotifications.fcm=false;PhoneNotificationsService.running=true;check(!blocked.onStartJob(reconnect)&&!blocked.onStopJob(reconnect),"running stream duplicated");passed++;
        reset();PhoneNotifications.fcm=true;PhoneNotificationsJobService registration=new PhoneNotificationsJobService();
        check(registration.onStartJob(new JobParameters(2002)),"FCM registration check not scheduled");finished(registration);
        check(FcmTransport.checks==1&&PhoneNotifications.syncs.get()==0&&PhoneNotifications.resumes.get()==0,"FCM check started duplicate delivery");
        PhoneNotifications.fcm=false;PhoneNotificationsService.running=true;
        PhoneNotificationsService.streamStale=true;
        check(blocked.onStartJob(reconnect),"a failed live stream must still allow catch-up");finished(blocked);check(blocked.finishes==1,"stale stream catch-up completed");passed++;
        PhoneNotificationsService.streamStale=false;
        reset();PhoneNotifications.synchronization=(generation,check)->{throw new IOException("offline");};PhoneNotificationsJobService retry=new PhoneNotificationsJobService();check(retry.onStartJob(reconnect),"reconnect not started");finished(retry);check(retry.finishes==1&&retry.lastRetry,"reconnect did not request system backoff");passed++;
        reset();PhoneNotifications.synchronization=(generation,check)->{throw new IOException("offline");};PhoneNotificationsJobService periodic=new PhoneNotificationsJobService();check(periodic.onStartJob(new JobParameters(2002)),"periodic not started");finished(periodic);check(!periodic.lastRetry,"ordinary periodic job changed its schedule");passed++;
        reset();PhoneNotificationsJobService success=new PhoneNotificationsJobService();success.onStartJob(reconnect);finished(success);check(success.finishes==1&&!success.lastRetry&&PhoneNotifications.resumes.get()==1,"successful current job did not request the guarded recovery path");passed++;
        reset();CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);PhoneNotifications.synchronization=(generation,check)->{entered.countDown();PhoneNotifications.await(release);throw new IOException("late old failure");};PhoneNotificationsJobService old=new PhoneNotificationsJobService();old.onStartJob(reconnect);check(entered.await(1,TimeUnit.SECONDS),"old request did not begin");PhoneNotifications.generation++;PhoneNotifications.cookie="login-b";release.countDown();finished(old);check(!old.lastRetry&&PhoneNotifications.resumes.get()==0,"old account restarted notification work");passed++;
        reset();PhoneNotifications.synchronization=(generation,check)->{throw new IOException("offline");};PhoneNotificationsJobService stopped=new PhoneNotificationsJobService();stopped.onStartJob(reconnect);long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(!Handler.hasPending()){if(System.nanoTime()>end)throw new AssertionError("missing delayed completion");Thread.sleep(2);}PhoneNotifications.enabled=false;check(!stopped.onStopJob(reconnect),"stop requested retry");Handler.drain();check(stopped.finishes==0,"obsolete completion rescheduled stopped work");passed++;
        reset();CountDownLatch both=new CountDownLatch(2),releaseBoth=new CountDownLatch(1);PhoneNotifications.synchronization=(generation,check)->{both.countDown();PhoneNotifications.await(releaseBoth);return 1;};PhoneNotificationsJobService dual=new PhoneNotificationsJobService();check(dual.onStartJob(new JobParameters(2002))&&dual.onStartJob(new JobParameters(2003)),"both job IDs must run");check(both.await(1,TimeUnit.SECONDS),"one job displaced the other");releaseBoth.countDown();long finishDeadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(dual.finishes<2){Handler.drain();if(System.nanoTime()>finishDeadline)throw new AssertionError("both jobs must finish");Thread.sleep(2);}check(dual.finishedIds.containsAll(java.util.List.of(2002,2003)),"independent job locks not released");passed++;
        reset();CountDownLatch bothStop=new CountDownLatch(2),releaseStop=new CountDownLatch(1);PhoneNotifications.synchronization=(generation,check)->{bothStop.countDown();PhoneNotifications.await(releaseStop);return 1;};PhoneNotificationsJobService selective=new PhoneNotificationsJobService();JobParameters periodicStop=new JobParameters(2002);selective.onStartJob(periodicStop);selective.onStartJob(new JobParameters(2003));check(bothStop.await(1,TimeUnit.SECONDS),"jobs not in flight");selective.onStopJob(periodicStop);releaseStop.countDown();finished(selective);check(selective.finishes==1&&selective.finishedIds.equals(java.util.List.of(2003)),"stopping one job stopped its neighbor");passed++;
        reset();CountDownLatch destroyEntered=new CountDownLatch(2),destroyRelease=new CountDownLatch(1);PhoneNotifications.synchronization=(generation,check)->{destroyEntered.countDown();PhoneNotifications.await(destroyRelease);return 1;};PhoneNotificationsJobService destroyed=new PhoneNotificationsJobService();destroyed.onStartJob(new JobParameters(2002));destroyed.onStartJob(new JobParameters(2003));check(destroyEntered.await(1,TimeUnit.SECONDS),"destroy setup");destroyed.onDestroy();check(destroyed.finishes==2,"destroy left job locks");destroyRelease.countDown();finished(destroyed);check(destroyed.finishes==2,"late worker finished a destroyed job twice");passed++;
        long releaseDeadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(android.os.PowerManager.instance.active.get()>0&&System.nanoTime()<releaseDeadline)Thread.sleep(5);
        check(android.os.PowerManager.instance.acquires.get()>=2&&android.os.PowerManager.instance.active.get()==0,"job WakeLocks must be released on completion");passed++;
        System.out.println("PASS notification catch-up jobs: "+passed+" controlled lifecycle cases");
    }
}
