// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Runs the production Service lifecycle with controllable Android/network boundaries.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const jar=process.argv[2]||process.env.PIPI_ANDROID_TEST_JSON_JAR,jdk=process.argv[3]||process.env.JAVA_HOME;
if(!jar||!jdk)throw Error('Usage: node tests/android-notification-service.cjs <org.json test jar> <JDK directory>');
const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-notification-service-')),classes=path.join(output,'classes');
fs.mkdirSync(classes);
const stubs={
 'android/content/Context.java':'package android.content;public class Context {public static final int RECEIVER_NOT_EXPORTED=4;public Context getApplicationContext(){return this;}}',
 'android/content/BroadcastReceiver.java':'package android.content;public abstract class BroadcastReceiver {public abstract void onReceive(Context context,Intent intent);}',
 'android/content/IntentFilter.java':'package android.content;public class IntentFilter {public final String action;public IntentFilter(String action){this.action=action;}}',
 'android/app/Service.java':`package android.app; public class Service extends android.content.Context {
 public android.content.BroadcastReceiver screenReceiver;
 public void registerReceiver(android.content.BroadcastReceiver r,android.content.IntentFilter filter){if(!android.content.Intent.ACTION_SCREEN_ON.equals(filter.action))throw new AssertionError(filter.action);screenReceiver=r;}
 public void registerReceiver(android.content.BroadcastReceiver r,android.content.IntentFilter filter,int flags){registerReceiver(r,filter);}
 public void unregisterReceiver(android.content.BroadcastReceiver r){if(screenReceiver!=r)throw new AssertionError();screenReceiver=null;}
 public void screenOn(){if(screenReceiver!=null)screenReceiver.onReceive(this,new android.content.Intent().setAction(android.content.Intent.ACTION_SCREEN_ON));}
 public static final int START_STICKY=1,START_NOT_STICKY=2,STOP_FOREGROUND_REMOVE=1; public volatile int stops,foregroundStarts; public volatile int stoppedId=-1,foregroundType;public RuntimeException foregroundError;
 public void onCreate(){} public <T>T getSystemService(Class<T> type){if(type==android.os.PowerManager.class)return type.cast(android.os.PowerManager.instance);return type.cast(android.net.ConnectivityManager.instance);}
 public int onStartCommand(android.content.Intent intent,int flags,int startId){return START_NOT_STICKY;}
 public void onTaskRemoved(android.content.Intent rootIntent){}
 public void startForeground(int id,Notification value){if(foregroundError!=null)throw foregroundError;foregroundStarts++;} public void startForeground(int id,Notification value,int type){if(foregroundError!=null)throw foregroundError;foregroundStarts++;foregroundType=type;}
 public void stopForeground(int mode){} public void stopSelf(){stops++;} public boolean stopSelfResult(int id){stoppedId=id;stops++;return true;}
 public void onTimeout(int startId,int type){} public void onDestroy(){} public android.os.IBinder onBind(android.content.Intent intent){return null;} }`,
 'android/app/Notification.java':`package android.app; public class Notification { public static final int PRIORITY_LOW=-1;
 public static class Builder { public Builder setGroup(String v){return this;} public Builder setSmallIcon(int v){return this;} public Builder setColor(int v){return this;}
 public Builder setContentTitle(String v){return this;} public Builder setContentText(String v){return this;} public Builder setPriority(int v){return this;}
 public Builder setOnlyAlertOnce(boolean v){return this;} public Builder setContentIntent(PendingIntent v){return this;}
 public Builder setOngoing(boolean v){return this;} public Builder setShowWhen(boolean v){return this;} public Builder addAction(Action v){return this;} public Notification build(){return new Notification();} }
 public static class Action { public static class Builder { public Builder(Object icon,String title,PendingIntent action){} public Action build(){return new Action();} } } }`,
 'android/app/PendingIntent.java':'package android.app; public class PendingIntent { public static final int FLAG_UPDATE_CURRENT=1,FLAG_IMMUTABLE=2; public static PendingIntent getService(Object context,int id,android.content.Intent intent,int flags){return new PendingIntent();} }',
 'android/app/job/JobParameters.java':'package android.app.job;public class JobParameters {private final int id;public JobParameters(int value){id=value;}public int getJobId(){return id;}}',
 'android/app/job/JobService.java':'package android.app.job;public class JobService extends android.app.Service {public int finishes;public boolean lastRetry;public final java.util.List<Integer> finishedIds=new java.util.ArrayList<>();public boolean onStartJob(JobParameters value){return false;}public boolean onStopJob(JobParameters value){return false;}public void jobFinished(JobParameters value,boolean retry){finishes++;lastRetry=retry;finishedIds.add(value.getJobId());}}',
 'android/content/Intent.java':'package android.content; public class Intent { public static final String ACTION_SCREEN_ON="android.intent.action.SCREEN_ON";private String action;private final java.util.Map<String,Boolean> extras=new java.util.HashMap<>();public Intent putExtra(String key,boolean value){extras.put(key,value);return this;}public boolean getBooleanExtra(String key,boolean fallback){return extras.getOrDefault(key,fallback);} public Intent(){} public Intent(Object source,Class<?> target){} public Intent setAction(String value){action=value;return this;} public String getAction(){return action;} }',
 'android/content/pm/ServiceInfo.java':'package android.content.pm; public class ServiceInfo { public static final int FOREGROUND_SERVICE_TYPE_DATA_SYNC=1,FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING=512; }',
 'android/os/Build.java':'package android.os; public class Build { public static class VERSION { public static int SDK_INT=35; } }',
 'android/os/PowerManager.java':`package android.os; public class PowerManager {
 public static final int PARTIAL_WAKE_LOCK=1;
 public static final PowerManager instance=new PowerManager();
 public final java.util.concurrent.atomic.AtomicInteger acquires=new java.util.concurrent.atomic.AtomicInteger(),releases=new java.util.concurrent.atomic.AtomicInteger(),active=new java.util.concurrent.atomic.AtomicInteger();
 public volatile long lastTimeout;
 public WakeLock newWakeLock(int level,String tag){return new WakeLock();}
 public void reset(){acquires.set(0);releases.set(0);active.set(0);lastTimeout=0;}
 public final class WakeLock {
  private volatile boolean held;
  public void setReferenceCounted(boolean value){}
  public synchronized boolean isHeld(){return held;}
  public synchronized void acquire(long timeout){lastTimeout=timeout;if(!held){held=true;active.incrementAndGet();}acquires.incrementAndGet();}
  public synchronized void release(){if(held){held=false;active.decrementAndGet();releases.incrementAndGet();}}
 }
}`,
 'android/net/Network.java':'package android.net; public class Network {}',
 'android/net/NetworkCapabilities.java':'package android.net; public class NetworkCapabilities {public static final int NET_CAPABILITY_INTERNET=12;}',
 'android/net/NetworkRequest.java':'package android.net; public class NetworkRequest {public static class Builder {public Builder addCapability(int value){return this;}public NetworkRequest build(){return new NetworkRequest();}}}',
 'android/net/ConnectivityManager.java':`package android.net; public class ConnectivityManager {
 public static final ConnectivityManager instance=new ConnectivityManager();public final java.util.List<NetworkCallback> callbacks=new java.util.concurrent.CopyOnWriteArrayList<>();public int defaults,requests,unregisters;public RuntimeException registerError,unregisterError;public Network activeNetwork;
 public static class NetworkCallback {public void onAvailable(Network value){}public void onLost(Network value){}}
 public Network getActiveNetwork(){return activeNetwork;}
 public void registerDefaultNetworkCallback(NetworkCallback callback){defaults++;if(registerError!=null)throw registerError;callbacks.add(callback);}public void registerNetworkCallback(NetworkRequest request,NetworkCallback callback){requests++;if(registerError!=null)throw registerError;callbacks.add(callback);}
 public void unregisterNetworkCallback(NetworkCallback callback){unregisters++;if(unregisterError!=null)throw unregisterError;callbacks.remove(callback);}public void available(Network value){activeNetwork=value;for(NetworkCallback callback:callbacks)callback.onAvailable(value);}public void lost(Network value){if(value.equals(activeNetwork))activeNetwork=null;for(NetworkCallback callback:callbacks)callback.onLost(value);}
 public void reset(){callbacks.clear();defaults=requests=unregisters=0;registerError=unregisterError=null;activeNetwork=null;}}
 `,
 'android/os/IBinder.java':'package android.os; public interface IBinder {}',
 'android/os/Looper.java':'package android.os; public class Looper { public static Looper getMainLooper(){return new Looper();} }',
 'android/os/Handler.java':`package android.os; public class Handler { private static final java.util.Queue<Runnable> pending=new java.util.concurrent.ConcurrentLinkedQueue<>();
 public Handler(Looper looper){} public boolean post(Runnable task){return pending.add(task);} public static boolean hasPending(){return !pending.isEmpty();}
 public static void drain(){Runnable task;while((task=pending.poll())!=null)task.run();} }`,
 'android/annotation/TargetApi.java':'package android.annotation; public @interface TargetApi { int value(); }',
 'android/R.java':'package android; public class R { public static class drawable { public static final int sym_action_chat=1; } }',
 'com/pipiphone/app/R.java':'package com.pipiphone.app; public class R { public static class drawable { public static final int ic_notification=2; } }',
 'com/pipiphone/app/PhoneNotifications.java':`package com.pipiphone.app;
import java.net.*;import java.io.*;import java.util.*;import java.util.concurrent.*;import java.util.concurrent.atomic.*;
final class PhoneNotifications {
 static int chatAccent(android.content.Context context){return 0xFF087544;}
 static final Object STATE_LOCK=new Object(); static final int CONNECTION_ID=1; static final String CONNECTION_CHANNEL="test";
 static final String LOCAL_ORIGIN_KEY="local://pipi";
 static volatile boolean enabled=true,fcm,pending,healthy,local; static volatile long generation=1; static volatile String origin="http://203.0.113.23:18766",cookie="pipi_session="+"a".repeat(64),status="";
 static final int JOB_ID=2002, RECONNECT_JOB_ID=2003;static final String FOREGROUND_START="pipi.foreground-start";
 static final AtomicInteger syncs=new AtomicInteger(),disables=new AtomicInteger(),connections=new AtomicInteger(),open=new AtomicInteger(),maxOpen=new AtomicInteger(),reconnectJobs=new AtomicInteger(),reconnectSchedules=new AtomicInteger(),resumes=new AtomicInteger();
 static final List<Long> synced=new CopyOnWriteArrayList<>(); static volatile CountDownLatch closing,closeGate;
 interface RunningCheck { boolean isRunning(); } interface Sync { long run(long generation,RunningCheck check) throws IOException; }
 static volatile Sync synchronization=(generation,check)->42;
 static class Settings { long getLong(String key,long fallback){return generation;} String getString(String key,String fallback){return "enabled_origin".equals(key)&&local?LOCAL_ORIGIN_KEY:fallback;} } static Settings prefs(Object context){return new Settings();}
 static boolean isEnabled(Object context){return enabled;} static String origin(Object context){return origin;} static String cookie(String server){return cookie;} static String sessionCookie(Object context,String server){return cookie;} static String deviceId(Object context){return "dev_"+"a".repeat(32);}
 static boolean active(Object context,String server,long version){return enabled&&!fcm&&server.equals(origin)&&version==generation;}
 static void channels(Object context){} static android.app.PendingIntent openApp(Object context,String role){return new android.app.PendingIntent();}
 static android.app.Notification.Builder builder(Object context,String channel){return new android.app.Notification.Builder();}
 static void rememberPreference(Object context,boolean value){}
 static void authenticationExpired(Object context,String server,long version,String sentCookie,String text){if(active(context,server,version)&&java.util.Objects.equals(cookie,sentCookie))disable(context,text);}
 static void saveSessionCookie(Object context,HttpURLConnection connection,String server,String sentCookie,long version){}
 static void connectionStatus(Object context,String text){status=text;} static void disable(Object context,String text){disables.incrementAndGet();enabled=false;generation++;status=text;reconnectJobs.set(0);}
 static boolean foregroundFeedHealthy(String origin){return healthy;}static boolean foregroundFeedHealthy(Object context,String origin){return healthy;}static void cancelReconnect(Object context){reconnectJobs.set(0);}static void scheduleReconnect(Object context,int seconds){if(enabled){reconnectJobs.set(1);reconnectSchedules.incrementAndGet();}}
 static boolean realtimeStartPending(){return pending;}static void realtimeStarted(android.content.Intent intent){if(intent!=null&&intent.getBooleanExtra(FOREGROUND_START,false))pending=false;}static boolean realtimeWanted(Object context){return enabled&&!fcm&&!healthy;}
 static void resumeFromJob(Object context,String server,long version,String sentCookie){if(active(context,server,version)&&cookie.equals(sentCookie))resumes.incrementAndGet();}
 static class AuthenticationExpired extends IOException {}
 static class RateLimited extends IOException { final int retryAfterSeconds; RateLimited(int s){ super("HTTP 429"); retryAfterSeconds=s; } }
 static int parseRetryAfter(HttpURLConnection c,int fallback){ String h=c.getHeaderField("Retry-After"); if(h==null)return fallback; try{return Math.max(1,Math.min(300,Integer.parseInt(h.trim())));}catch(NumberFormatException e){return fallback;} }
 static long sync(Object context,String server,long version,RunningCheck check) throws IOException,org.json.JSONException {syncs.incrementAndGet();synced.add(version);return synchronization.run(version,check);}
 static HttpURLConnection connect(String server,String path,String cookie,String type) throws IOException {if(!path.startsWith("/api/events?heartbeat=45&role=notify&device_id=dev_"))throw new AssertionError("background heartbeat must be 45 seconds and carry a device id");connections.incrementAndGet();return new StreamConnection();}
 static void await(CountDownLatch gate){if(gate==null)return;boolean interrupted=false;for(;;){try{gate.await();break;}catch(InterruptedException e){interrupted=true;}}if(interrupted)Thread.currentThread().interrupt();}
 static final class StreamConnection extends HttpURLConnection {
  boolean started,closed; StreamConnection() throws MalformedURLException {super(new URL(origin+"/api/events"));}
  public synchronized int getResponseCode() throws IOException {if(closed)throw new IOException("closed");started=true;int n=open.incrementAndGet();maxOpen.accumulateAndGet(n,Math::max);return 200;}
  public InputStream getInputStream(){return new InputStream(){public int read() throws IOException {synchronized(StreamConnection.this){while(!closed){try{StreamConnection.this.wait();}catch(InterruptedException e){throw new IOException("cancelled",e);}}throw new IOException("closed");}}};}
  public void disconnect(){CountDownLatch entered=closing,gate=closeGate;if(entered!=null)entered.countDown();await(gate);synchronized(this){if(!closed){closed=true;if(started)open.decrementAndGet();notifyAll();}}}
  public void connect(){} public boolean usingProxy(){return false;}
 }
 static void reset(){enabled=true;fcm=false;pending=false;healthy=false;local=false;generation=1;origin="http://203.0.113.23:18766";cookie="pipi_session="+"a".repeat(64);status="";syncs.set(0);disables.set(0);connections.set(0);open.set(0);maxOpen.set(0);reconnectJobs.set(0);reconnectSchedules.set(0);resumes.set(0);synced.clear();closing=null;closeGate=null;synchronization=(generation,check)->42;android.os.Build.VERSION.SDK_INT=35;android.net.ConnectivityManager.instance.reset();android.os.PowerManager.instance.reset();}
}`
};
stubs['com/pipiphone/app/AppMode.java']='package com.pipiphone.app;final class AppMode {static boolean local;static boolean isLocal(Object context){return local;}}';
stubs['com/pipiphone/app/TrustedOrigin.java']='package com.pipiphone.app;final class TrustedOrigin {final String value;TrustedOrigin(String value){this.value=value;}}';
stubs['com/pipiphone/app/LocalNodeServer.java']='package com.pipiphone.app;final class LocalNodeServer {static String gate(String origin){return "local-gate";}static TrustedOrigin startBlocking(Object context,long timeoutMs){return new TrustedOrigin(PhoneNotifications.origin);}static void checkpoint(Object context){}static void wake(Object context){}static boolean wakeBlocking(Object context){return true;}static boolean wakeBlocking(Object context,int waitMs){return true;}}';
stubs['android/util/Log.java']='package android.util;public class Log {public static int w(String tag,String text,Throwable error){return 0;}}';
stubs['com/pipiphone/app/FcmTransport.java']='package com.pipiphone.app;final class FcmTransport {static boolean active(Object context){return PhoneNotifications.fcm;}static int checks;static void checkRegistration(Object context,long generation){checks++;}}';
for(const [name,source] of Object.entries(stubs)){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);}
const production=process.env.PIPI_ANDROID_SERVICE_SOURCE||path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app/PhoneNotificationsService.java');
execFileSync(path.join(jdk,'bin','javac'),['-encoding','UTF-8','-cp',path.resolve(jar),'-d',classes,...Object.keys(stubs).map(name=>path.join(output,name)),production,path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app/CompatNotificationBinding.java'),path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app/PhoneNotificationsJobService.java'),path.resolve(__dirname,'../android/tests/PhoneNotificationsServiceTest.java'),path.resolve(__dirname,'../android/tests/PhoneNotificationsJobServiceTest.java')],{stdio:'inherit'});
process.stdout.write(execFileSync(path.join(jdk,'bin','java'),['-cp',classes+path.delimiter+path.resolve(jar),'com.pipiphone.app.PhoneNotificationsServiceTest'],{encoding:'utf8'}));
process.stdout.write(execFileSync(path.join(jdk,'bin','java'),['-cp',classes+path.delimiter+path.resolve(jar),'com.pipiphone.app.PhoneNotificationsJobServiceTest'],{encoding:'utf8'}));
console.log('Isolated service compilation: '+output);
