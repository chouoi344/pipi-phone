// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.Context;
import android.os.Handler;
import com.caoccao.javet.interop.NodeRuntime;
import com.sun.net.httpserver.HttpServer;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

public final class LocalNodeRecoveryTest {
    private static int checks;
    private static void check(boolean value,String message){checks++;if(!value)throw new AssertionError(message);}
    private static void waitFor(BooleanSupplier condition,long timeout,String message)throws Exception{
        long deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(timeout);
        while(!condition.getAsBoolean()&&System.nanoTime()<deadline){Handler.flush();Thread.sleep(10);}
        Handler.flush();check(condition.getAsBoolean(),message);
    }
    private static Object field(String name)throws Exception{Field field=LocalNodeServer.class.getDeclaredField(name);field.setAccessible(true);return field.get(null);}
    private static void invoke(String name,Object instance)throws Exception{Method method=LocalNodeServer.class.getDeclaredMethod(name,instance.getClass());method.setAccessible(true);method.invoke(null,instance);}
    private static final class Reply implements LocalNodeServer.Callback {
        int ready,failed;String failure;
        public void ready(TrustedOrigin origin){ready++;}
        public void failed(String message){failed++;failure=message;}
    }
    public static void main(String[] args)throws Exception{
        File root=Files.createTempDirectory("pipi-local-node-contract-").toFile();
        check(new File(root,"local-node-app/1-fixture").mkdirs(),"fixture extraction directory");
        Context context=new Context(root);CountDownLatch shutdownEntered=new CountDownLatch(1),releaseHttp=new CountDownLatch(1),releaseControl=new CountDownLatch(1);
        java.util.concurrent.atomic.AtomicInteger checkpointHits=new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicInteger trimHits=new java.util.concurrent.atomic.AtomicInteger();
        java.util.concurrent.atomic.AtomicReference<String> wakeQuery=new java.util.concurrent.atomic.AtomicReference<>("");
        CountDownLatch checkpointGate=new CountDownLatch(1);
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/api/status",exchange->{exchange.sendResponseHeaders(503,-1);exchange.close();});
        server.createContext("/__local/checkpoint",exchange->{checkpointHits.incrementAndGet();try{checkpointGate.await(5,TimeUnit.SECONDS);}catch(InterruptedException error){Thread.currentThread().interrupt();}byte[] b="{\"nextAlarmAt\":123456,\"exact\":true}".getBytes(java.nio.charset.StandardCharsets.UTF_8);exchange.sendResponseHeaders(200,b.length);try(var out=exchange.getResponseBody()){out.write(b);}});
        server.createContext("/__local/wake",exchange->{wakeQuery.set(exchange.getRequestURI().getRawQuery());byte[] b="{\"ok\":true,\"nextAlarmAt\":234567,\"exact\":false}".getBytes(java.nio.charset.StandardCharsets.UTF_8);exchange.sendResponseHeaders(200,b.length);try(var out=exchange.getResponseBody()){out.write(b);}});
        server.createContext("/__local/trim",exchange->{trimHits.incrementAndGet();byte[] b="{\"ok\":true}".getBytes(java.nio.charset.StandardCharsets.UTF_8);exchange.sendResponseHeaders(200,b.length);try(var out=exchange.getResponseBody()){out.write(b);}});
        server.createContext("/__local/shutdown",exchange->{shutdownEntered.countDown();try{releaseHttp.await();}catch(InterruptedException error){Thread.currentThread().interrupt();}finally{exchange.close();}});
        server.start();NodeRuntime.port=server.getAddress().getPort();
        try{
            Reply initial=new Reply();LocalNodeServer.start(context,initial);
            waitFor(()->initial.ready==1,2000,"initial runtime becomes ready");
            check(initial.failed==0&&LocalNodeServer.isReady(),"initial startup has one successful callback");
            // Rapid duplicate checkpoint calls (e.g. onPause + onStop) coalesce while one is already queued.
            CountDownLatch pauseBlocker=new CountDownLatch(1),pauseEntered=new CountDownLatch(1);
            ((ExecutorService)field("control")).execute(()->{pauseEntered.countDown();try{pauseBlocker.await(5,TimeUnit.SECONDS);}catch(InterruptedException error){Thread.currentThread().interrupt();}});
            check(pauseEntered.await(2,TimeUnit.SECONDS),"checkpoint coalescing blocker active");
            LocalNodeServer.checkpoint(context);LocalNodeServer.checkpoint(context);LocalNodeServer.checkpoint(context);
            checkpointGate.countDown();pauseBlocker.countDown();
            waitFor(()->checkpointHits.get()==1,2000,"coalesced checkpoint executes once");
            Thread.sleep(100);
            check(checkpointHits.get()==1,"duplicate queued checkpoints were dropped");
            waitFor(()->LocalWakeAlarm.applied>=1 && LocalWakeAlarm.lastJson!=null && LocalWakeAlarm.lastJson.contains("123456"),2000,"checkpoint forwards nextAlarmAt to LocalWakeAlarm");
            check(LocalNodeServer.wakeBlocking(context,4000),"wakeBlocking succeeds");
            check(wakeQuery.get().contains("force=1") && wakeQuery.get().contains("waitMs=4000"),"wakeBlocking passes waitMs query");
            waitFor(()->LocalWakeAlarm.lastJson!=null && LocalWakeAlarm.lastJson.contains("234567"),2000,"wakeBlocking forwards nextAlarmAt to LocalWakeAlarm");
            LocalNodeServer.trimMemory(context);LocalNodeServer.trimMemory(context);
            waitFor(()->trimHits.get()==1,2000,"coalesced trimMemory executes once");
            Object old=field("current");NodeRuntime oldRuntime=NodeRuntime.all.get(0);
            Reply reconnect=new Reply();long began=System.nanoTime();LocalNodeServer.ensureHealthy(context,reconnect);
            check(shutdownEntered.await(2,TimeUnit.SECONDS),"failed real HTTP health check invokes shutdown");
            Reply queued=new Reply();LocalNodeServer.start(context,queued);
            waitFor(()->oldRuntime.terminations>0,7000,"shutdown read timeout calls Javet termination");
            waitFor(()->reconnect.ready==1&&queued.ready==1,6500,"independent deadline restarts despite unresponsive owner");
            check(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-began)<13000,"reconnect remains bounded");
            check(reconnect.failed==0&&queued.failed==0,"both reconnect callers receive exactly one ready reply");
            check(oldRuntime.interrupted,"old owner thread is interrupted");
            Object replacement=field("current");check(replacement!=old,"a distinct replacement owns current");
            oldRuntime.release.countDown();waitFor(()->oldRuntime.closed,1000,"old runtime eventually exits");
            check(field("current")==replacement&&LocalNodeServer.isReady(),"late old finished cannot clear replacement");
            check(LocalNodeServer.gate(LocalNodeServer.currentOrigin())!=null,"replacement retains its local security gate");

            // Stop before listening, then deliver both the startup failure and a fresh retry reply.
            LocalNodeServer.stop(context);invoke("recoverStopped",replacement);NodeRuntime.all.get(1).release.countDown();
            NodeRuntime.autoReady=false;Reply startup=new Reply();LocalNodeServer.start(context,startup);
            waitFor(()->NodeRuntime.all.size()==3,1000,"non-listening owner starts");
            Object hung=field("current");NodeRuntime hungRuntime=NodeRuntime.all.get(2);
            invoke("startupTimedOut",hung);Handler.flush();
            check(startup.failed==1&&startup.ready==0&&startup.failure.contains("超时"),"startup deadline returns one explicit failure");
            NodeRuntime.autoReady=true;Reply retry=new Reply();LocalNodeServer.start(context,retry);invoke("recoverStopped",hung);
            waitFor(()->retry.ready==1,1000,"retry starts after a non-listening owner was detached");
            Object retryOwner=field("current");
            Method listening=LocalNodeServer.class.getDeclaredMethod("listening",hung.getClass(),int.class);listening.setAccessible(true);listening.invoke(null,hung,12345);
            check(field("current")==retryOwner&&!LocalNodeServer.currentOrigin().endsWith(":12345"),"stale ready callback cannot replace current origin");
            hungRuntime.release.countDown();waitFor(()->hungRuntime.closed,1000,"timed-out startup can finish late");
            check(field("current")==retryOwner,"late failed startup cannot clear fresh retry");

            // Even native terminateExecution getting stuck must leave the independent clock runnable.
            NodeRuntime retryRuntime=NodeRuntime.all.get(3);retryRuntime.terminationGate=new CountDownLatch(1);
            LocalNodeServer.stop(context);Reply finalRetry=new Reply();LocalNodeServer.start(context,finalRetry);invoke("recoverStopped",retryOwner);
            check(retryRuntime.terminating.await(1,TimeUnit.SECONDS),"native termination signal is attempted");
            waitFor(()->finalRetry.ready==1,1000,"new owner is ready while native cleanup is blocked");
            CountDownLatch clockAlive=new CountDownLatch(1);((ScheduledExecutorService)field("watchdog")).execute(clockAlive::countDown);
            check(clockAlive.await(1,TimeUnit.SECONDS),"native cleanup cannot block watchdog deadlines");
            retryRuntime.terminationGate.countDown();

            // An occupied control queue must not strand ensureHealthy before its HTTP task begins.
            releaseHttp.countDown();CountDownLatch controlEntered=new CountDownLatch(1);
            ((ExecutorService)field("control")).execute(()->{controlEntered.countDown();try{releaseControl.await();}catch(InterruptedException error){Thread.currentThread().interrupt();}});
            check(controlEntered.await(2,TimeUnit.SECONDS),"fixture blocks HTTP control worker");
            Object congestedOwner=field("current");Reply congestion=new Reply();long queuedAt=System.nanoTime();
            LocalNodeServer.ensureHealthy(context,congestion);
            waitFor(()->congestion.ready==1,20500,"health-check queue deadline recovers without running its HTTP request");
            check(congestion.failed==0&&field("current")!=congestedOwner,"congested health check receives one new owner reply");
            check(TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-queuedAt)<20500,"health and stop deadlines bound queued reconnect");
            releaseControl.countDown();Thread.sleep(100);Handler.flush();
            check(congestion.ready==1&&congestion.failed==0,"late old health request cannot deliver a duplicate callback");

            // Stopping again while already stopping (e.g. switching to server mode during reconnect) must drop pending restarts.
            Object switchingOwner=field("current");int countBeforeSwitch=NodeRuntime.all.size();
            LocalNodeServer.stop(context);Reply abandoned=new Reply();LocalNodeServer.start(context,abandoned);
            LocalNodeServer.stop(context);Handler.flush();
            check(abandoned.failed==1&&abandoned.ready==0,"second stop drains pending reconnect callbacks");
            invoke("recoverStopped",switchingOwner);Handler.flush();
            check(field("current")==null&&NodeRuntime.all.size()==countBeforeSwitch,"recoverStopped does not launch an orphaned runtime after stop");
            System.out.println("PASS local node recovery: "+checks+" controlled checks");
        }finally{
            releaseHttp.countDown();releaseControl.countDown();server.stop(0);
            for(NodeRuntime runtime:NodeRuntime.all){if(runtime.terminationGate!=null)runtime.terminationGate.countDown();runtime.release.countDown();}
            ((ExecutorService)field("control")).shutdownNow();((ScheduledExecutorService)field("watchdog")).shutdownNow();
        }
    }
}
