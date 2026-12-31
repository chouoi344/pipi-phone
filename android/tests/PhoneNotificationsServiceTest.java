// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.Intent;
import android.os.Handler;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

/** Production lifecycle; latches hold old I/O until the new login has been delivered. */
public final class PhoneNotificationsServiceTest {
    static int passed;
    interface Checked { void run() throws Exception; }
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static void until(BooleanSupplier ready) throws Exception {
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);
        while (!ready.getAsBoolean()) {
            if (System.nanoTime()>deadline) throw new AssertionError("Timed out waiting for service");
            Thread.sleep(5);
        }
    }
    static void test(String name, Checked task) throws Exception {
        PhoneNotifications.reset(); AppMode.local=false; Handler.drain();
        try { task.run(); passed++; }
        catch (Exception | AssertionError error) { throw new AssertionError(name,error); }
    }
    static PhoneNotificationsService start() throws Exception {
        PhoneNotificationsService service=new PhoneNotificationsService();
        service.onCreate();
        service.onStartCommand(new Intent(),0,1);
        until(()->PhoneNotifications.open.get()==1 && PhoneNotifications.status.startsWith("实时连接中"));
        return service;
    }
    static void destroy(PhoneNotificationsService service) throws Exception {
        PhoneNotifications.closeGate=null; service.onDestroy();
        until(()->PhoneNotifications.open.get()==0); Handler.drain();
        check(!PhoneNotificationsService.running,"destroy must clear the running marker");
    }
    public static void main(String[] args) throws Exception {
        test("all no-op starts promote before stopping even with a stale running marker",()->{
            for(String reason:new String[]{"disabled","healthy","fcm"}) {
                PhoneNotifications.reset();PhoneNotificationsService.running=true;
                PhoneNotifications.enabled=!reason.equals("disabled");PhoneNotifications.healthy=reason.equals("healthy");PhoneNotifications.fcm=reason.equals("fcm");PhoneNotifications.pending=true;
                PhoneNotificationsService service=new PhoneNotificationsService();
                try{service.onStartCommand(new Intent().putExtra(PhoneNotifications.FOREGROUND_START,true),0,1);check(service.foregroundStarts==1&&!PhoneNotifications.pending,"foreground request was not acknowledged before "+reason);check(service.stops==1&&PhoneNotifications.connections.get()==0,"no-op start ran transport");}
                finally{service.onDestroy();}
            }
        });
        test("local mode supports background foreground service when enabled and stops cleanly when disabled",()->{
            AppMode.local=true;PhoneNotifications.enabled=false;PhoneNotifications.pending=true;PhoneNotificationsService service=new PhoneNotificationsService();
            try { service.onStartCommand(new Intent().putExtra(PhoneNotifications.FOREGROUND_START,true),0,1);
                check(service.foregroundStarts==1&&!PhoneNotifications.pending,"foreground request was not acknowledged");
                check(service.stops==1&&PhoneNotifications.connections.get()==0,"disabled local mode started a background connection");
            } finally { service.onDestroy(); }
        });
        test("old completion cannot stop a newer foreground request before its start command arrives",()->{
            CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);PhoneNotifications.synchronization=(generation,check)->{if(generation==1){entered.countDown();PhoneNotifications.await(release);}return 42;};
            PhoneNotificationsService service=new PhoneNotificationsService();
            try{service.onStartCommand(new Intent(),0,1);check(entered.await(1,TimeUnit.SECONDS),"initial request not entered");PhoneNotifications.generation=2;PhoneNotifications.cookie="pipi_session="+"b".repeat(64);PhoneNotifications.pending=true;release.countDown();until(Handler::hasPending);Handler.drain();check(service.stops==0,"old completion tore down pending foreground request");service.onStartCommand(new Intent().putExtra(PhoneNotifications.FOREGROUND_START,true),0,2);
                // The transport records open before maxOpen. Wait until both counters have been published.
                until(()->PhoneNotifications.open.get()==1 && PhoneNotifications.maxOpen.get()>0);
                check(!PhoneNotifications.pending&&service.foregroundStarts==2&&PhoneNotifications.maxOpen.get()==1,"replacement request was not safely promoted");}
            finally{release.countDown();destroy(service);}
        });
        test("SDK 23..35 select only their supported FGS type and network registration",()->{
            for(int sdk:new int[]{23,24,28,29,33,34,35}) {
                android.os.Build.VERSION.SDK_INT=sdk;
                PhoneNotificationsService service=start();
                try {int expected=sdk>=34?512:sdk>=29?1:0;check(service.foregroundType==expected,"wrong foreground service type at SDK "+sdk);check(android.net.ConnectivityManager.instance.callbacks.size()==1,"network callback duplicated");}
                finally {destroy(service);check(android.net.ConnectivityManager.instance.callbacks.isEmpty(),"network callback leaked");}
            }
        });
        test("an I/O failure enables catch-up and a successful reconnect restores stream health",()->{
            PhoneNotifications.synchronization=(generation,check)->{throw new java.io.IOException("offline");};
            PhoneNotificationsService service=new PhoneNotificationsService();service.onCreate();
            try{
                service.onStartCommand(new Intent(),0,1);until(()->PhoneNotificationsService.streamStale);
                check(!PhoneNotificationsService.isStreamHealthy(),"failed stream suppressed fallback");
                PhoneNotifications.synchronization=(generation,check)->42;
                PhoneNotificationsService.nudgeReconnect();
                until(()->PhoneNotifications.open.get()==1&&PhoneNotificationsService.isStreamHealthy());
            }finally{destroy(service);}
        });
        test("screen wakes a stale stream once and destruction releases the receiver",()->{
            PhoneNotificationsService service=start();
            try{
                check(PhoneNotificationsService.isStreamHealthy(),"new stream is healthy");
                int opened=PhoneNotifications.connections.get();service.screenOn();
                check(PhoneNotifications.connections.get()==opened,"recent heartbeat is preserved");
                PhoneNotificationsService.lastHealthyNano=System.nanoTime()-91_000_000_000L;
                check(!PhoneNotificationsService.isStreamHealthy(),"expired heartbeat");
                service.screenOn();until(()->PhoneNotifications.connections.get()>opened&&PhoneNotificationsService.isStreamHealthy());
            }finally{destroy(service);}
            check(((android.app.Service)service).screenReceiver==null,"receiver released");
        });
        test("network changes wake a held stream immediately, stay single-flight, and cannot restart after stop",()->{
            PhoneNotificationsService service=start();android.net.ConnectivityManager manager=android.net.ConnectivityManager.instance;
            try {
                android.net.Network wifi=new android.net.Network(),cell=new android.net.Network();manager.available(wifi);Handler.drain();until(()->PhoneNotifications.connections.get()>=2&&PhoneNotifications.open.get()==1);
                int before=PhoneNotifications.connections.get();manager.available(cell);manager.lost(wifi);Handler.drain();until(()->PhoneNotifications.connections.get()>before&&PhoneNotifications.open.get()==1);
                check(PhoneNotifications.maxOpen.get()==1,"network switch opened concurrent streams");
                service.onStartCommand(new Intent().setAction("stop"),0,4);until(()->PhoneNotifications.open.get()==0);int stopped=PhoneNotifications.connections.get();manager.available(new android.net.Network());Handler.drain();Thread.sleep(20);
                check(PhoneNotifications.connections.get()==stopped&&PhoneNotifications.reconnectJobs.get()==0,"stop allowed a reconnect");
            } finally {destroy(service);}
        });
        test("duplicate start preserves the current session and one long connection",()->{
            PhoneNotificationsService service=start();
            try {
                service.onStartCommand(new Intent(),0,2);
                check(PhoneNotifications.syncs.get()==1 && PhoneNotifications.connections.get()==1,"duplicate start created another connection");
                check(PhoneNotifications.open.get()==1 && service.stops==0,"duplicate start stopped the current connection");
            } finally { destroy(service); }
        });
        test("same-origin relogin takes over while old disconnect stays off the main thread",()->{
            PhoneNotificationsService service=start();
            CountDownLatch gate=new CountDownLatch(1); PhoneNotifications.closeGate=gate;PhoneNotifications.closing=new CountDownLatch(1);
            try {
                PhoneNotifications.generation=2;PhoneNotifications.cookie="pipi_session="+"b".repeat(64);
                CountDownLatch returned=new CountDownLatch(1);
                new Thread(()->{service.onStartCommand(new Intent(),0,2);returned.countDown();},"test-main-dispatch").start();
                check(returned.await(1,TimeUnit.SECONDS),"start blocked on old I/O");
                check(PhoneNotifications.closing.await(1,TimeUnit.SECONDS),"old connection was not cancelled");
                check(PhoneNotifications.connections.get()==1,"new worker overlapped old connection");
                gate.countDown();
                until(()->PhoneNotifications.connections.get()==2 && PhoneNotifications.open.get()==1);
                Handler.drain();
                check(service.stops==0 && PhoneNotificationsService.running,"old worker stopped the new login");
                check(PhoneNotifications.synced.equals(List.of(1L,2L)) && PhoneNotifications.maxOpen.get()==1,"handover duplicated or skipped a connection");
            } finally { gate.countDown(); destroy(service); }
        });
        test("late old authentication error cannot disable a newer or queued login",()->{
            CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
            PhoneNotifications.synchronization=(generation,check)->{
                if(generation==1){entered.countDown();PhoneNotifications.await(release);throw new PhoneNotifications.AuthenticationExpired();}
                return 42;
            };
            PhoneNotificationsService service=new PhoneNotificationsService();
            try {
                service.onStartCommand(new Intent(),0,1);check(entered.await(1,TimeUnit.SECONDS),"initial sync not entered");
                PhoneNotifications.generation=2;PhoneNotifications.cookie="pipi_session="+"b".repeat(64);service.onStartCommand(new Intent(),0,2);
                PhoneNotifications.generation=3;PhoneNotifications.cookie="pipi_session="+"c".repeat(64);service.onStartCommand(new Intent(),0,3);
                release.countDown();
                until(()->PhoneNotifications.open.get()==1);Handler.drain();
                check(PhoneNotifications.disables.get()==0 && PhoneNotifications.enabled,"late old response disabled the new login");
                check(PhoneNotifications.synced.equals(List.of(1L,3L)) && PhoneNotifications.connections.get()==1,"obsolete queued session opened a stream");
                check(service.stops==0,"obsolete completion stopped the latest service");
            } finally { release.countDown(); destroy(service); }
        });
        test("a changed login cookie takes over even when the generation has not changed yet",()->{
            PhoneNotificationsService service=start();
            try {
                PhoneNotifications.cookie="pipi_session="+"b".repeat(64);service.onStartCommand(new Intent(),0,2);
                until(()->PhoneNotifications.connections.get()==2 && PhoneNotifications.open.get()==1);Handler.drain();
                check(service.stops==0 && PhoneNotifications.maxOpen.get()==1,"cookie rotation lost or duplicated the stream");
            } finally { destroy(service); }
        });
        test("late successful old response cannot open an obsolete stream or stop its replacement",()->{
            CountDownLatch entered=new CountDownLatch(1),release=new CountDownLatch(1);
            PhoneNotifications.synchronization=(generation,check)->{
                if(generation==1){entered.countDown();PhoneNotifications.await(release);}
                return 42;
            };
            PhoneNotificationsService service=new PhoneNotificationsService();
            try {
                service.onStartCommand(new Intent(),0,1);check(entered.await(1,TimeUnit.SECONDS),"initial sync not entered");
                PhoneNotifications.generation=2;PhoneNotifications.cookie="pipi_session="+"b".repeat(64);service.onStartCommand(new Intent(),0,2);
                release.countDown();until(()->PhoneNotifications.open.get()==1&&PhoneNotifications.status.startsWith("实时连接中"));Handler.drain();
                check(PhoneNotifications.synced.equals(List.of(1L,2L)) && PhoneNotifications.connections.get()==1,"late response opened an obsolete stream");
                check(service.stops==0 && PhoneNotifications.status.startsWith("实时连接中"),"late response stopped or overwrote the new session");
            } finally { release.countDown(); destroy(service); }
        });
        test("stop action disables and destroys the service without reviving a connection",()->{
            PhoneNotificationsService service=start();
            try {
                service.onStartCommand(new Intent().setAction("stop"),0,2);
                check(!PhoneNotifications.enabled && service.stops==1,"stop action did not stop the service");
            } finally { destroy(service); }
            check(PhoneNotifications.connections.get()==1,"stopping started another connection");
        });
        test("system timeout cancels the current stream and keeps its final status",()->{
            PhoneNotificationsService service=start();
            try {
                service.onTimeout(1,1);
                until(()->PhoneNotifications.open.get()==0);Handler.drain();
                check(service.stops>=1 && PhoneNotifications.status.startsWith("系统已结束实时连接"),"timeout failed or late worker overwrote status");
            } finally { destroy(service); }
            check(PhoneNotifications.connections.get()==1,"timeout revived a connection");
        });
        test("stop and ordinary intents never acknowledge another pending foreground start",()->{
            PhoneNotifications.enabled=false;PhoneNotifications.pending=true;PhoneNotificationsService service=new PhoneNotificationsService();
            try{service.onStartCommand(new Intent().setAction("stop"),0,1);check(PhoneNotifications.pending&&service.stops==0,"stop consumed the pending start");service.onStartCommand(new Intent(),0,2);check(PhoneNotifications.pending&&service.stops==0,"ordinary start consumed the pending start");service.onStartCommand(new Intent().putExtra(PhoneNotifications.FOREGROUND_START,true),0,3);check(!PhoneNotifications.pending&&service.stops==1,"real foreground intent did not acknowledge and stop");}finally{destroy(service);}
        });
        test("foreground promotion restrictions fall back without crashing or leaking the pending start",()->{
            for(RuntimeException error:new RuntimeException[]{new IllegalStateException("background"),new SecurityException("permission")}){
                PhoneNotifications.reset();PhoneNotifications.pending=true;PhoneNotificationsService service=new PhoneNotificationsService();service.foregroundError=error;
                try{service.onStartCommand(new Intent().putExtra(PhoneNotifications.FOREGROUND_START,true),0,1);check(service.stops==1&&!PhoneNotifications.pending&&!PhoneNotificationsService.running,"restricted service left a foreground handshake");check(PhoneNotifications.enabled&&PhoneNotifications.reconnectJobs.get()==1&&PhoneNotifications.connections.get()==0,"restricted service lost delayed fallback");}finally{destroy(service);}
            }
        });
        test("OEM callback registration and removal exceptions do not crash the service",()->{
            for(int sdk:new int[]{23,30,35}){
                PhoneNotifications.reset();android.os.Build.VERSION.SDK_INT=sdk;android.net.ConnectivityManager.instance.registerError=new IllegalStateException("OEM register");PhoneNotificationsService service=start();android.net.ConnectivityManager.instance.unregisterError=new IllegalArgumentException("OEM unregister");destroy(service);check(android.net.ConnectivityManager.instance.unregisters==1,"callback removal not attempted");
            }
        });
        test("proxy cookies do not interrupt one live session but a changed login still replaces it",()->{
            PhoneNotifications.cookie+="; __cf_bm=old";PhoneNotificationsService service=start();
            try{PhoneNotifications.cookie="pipi_session="+"a".repeat(64)+"; __cf_bm=new";service.onStartCommand(new Intent(),0,2);check(PhoneNotifications.connections.get()==1&&PhoneNotifications.syncs.get()==1,"proxy refresh replaced the live connection");PhoneNotifications.cookie="pipi_session="+"b".repeat(64)+"; __cf_bm=new";service.onStartCommand(new Intent(),0,3);until(()->PhoneNotifications.connections.get()==2);check(PhoneNotifications.maxOpen.get()==1,"new login overlapped the old connection");}finally{destroy(service);}
        });
        test("active stream returns START_STICKY, stop returns START_NOT_STICKY, WakeLocks never leak, and continuous failures do not reset reconnect job",()->{
            PhoneNotificationsService service=new PhoneNotificationsService();service.onCreate();
            try{
                int startResult=service.onStartCommand(new Intent(),0,1);
                check(startResult==android.app.Service.START_STICKY,"active stream must return START_STICKY");
                until(()->PhoneNotifications.open.get()==1);
                check(android.os.PowerManager.instance.acquires.get()>=1&&android.os.PowerManager.instance.active.get()==0,"connect WakeLock must be released before SSE idle wait");
                int dupResult=service.onStartCommand(new Intent(),0,2);
                check(dupResult==android.app.Service.START_STICKY,"duplicate active start must return START_STICKY");
                service.onTaskRemoved(new Intent());
                check(PhoneNotifications.reconnectSchedules.get()>=1,"onTaskRemoved must schedule catch-up reconnect");
                int stopResult=service.onStartCommand(new Intent().setAction("stop"),0,3);
                check(stopResult==android.app.Service.START_NOT_STICKY,"stop action must return START_NOT_STICKY");
            }finally{destroy(service);}
            PhoneNotifications.reset();
            PhoneNotifications.synchronization=(generation,check)->{throw new java.io.IOException("down");};
            PhoneNotificationsService failing=new PhoneNotificationsService();failing.onCreate();
            try{
                failing.onStartCommand(new Intent(),0,1);
                until(()->PhoneNotifications.reconnectSchedules.get()==1);
                check(android.os.PowerManager.instance.active.get()==0,"failed connect must release WakeLock");
                PhoneNotificationsService.nudgeReconnect();
                Thread.sleep(60);
                check(PhoneNotifications.reconnectSchedules.get()==1,"continuous I/O failures must not reset RECONNECT_JOB_ID timer");
            }finally{destroy(failing);}
        });
        System.out.println("PASS notification service handover: "+passed+" controlled lifecycle cases");
    }
}
