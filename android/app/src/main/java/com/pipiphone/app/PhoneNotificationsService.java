package com.pipiphone.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** User-visible SSE connection with a separately gated delayed catch-up job. */
public final class PhoneNotificationsService extends Service {
    static volatile boolean running;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor(task -> new Thread(task, "pipi-notification-connection"));
    private static volatile ConnectionRun current;
    static volatile long lastHealthyNano;
    static volatile boolean streamStale;
    private BroadcastReceiver screenReceiver;

    static boolean isStreamHealthy() {
        return running && !streamStale && (current == null || System.nanoTime()-lastHealthyNano < 90_000_000_000L);
    }

    static void nudgeReconnect() {
        ConnectionRun run=current;
        if(run!=null && run.active())run.reconnect();
    }
    private ConnectivityManager connectivity;
    private ConnectivityManager.NetworkCallback networkCallback;
    private Network latestNetwork;

    @Override public void onCreate() {
        super.onCreate();
        screenReceiver=new BroadcastReceiver() {
            @Override public void onReceive(Context context,Intent intent) {
                if(Intent.ACTION_SCREEN_ON.equals(intent.getAction())){
                    if(AppMode.isLocal(PhoneNotificationsService.this))LocalNodeServer.wake(PhoneNotificationsService.this);
                    if(System.nanoTime()-lastHealthyNano > 45_000_000_000L)nudgeReconnect();
                }
            }
        };
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(screenReceiver, new IntentFilter(Intent.ACTION_SCREEN_ON), Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(screenReceiver, new IntentFilter(Intent.ACTION_SCREEN_ON));
        }
        connectivity=getSystemService(ConnectivityManager.class);
        if (Build.VERSION.SDK_INT >= 23 && connectivity != null) {
            latestNetwork = connectivity.getActiveNetwork();
        }
        networkCallback=new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network network) { networkChanged(network,true); }
            @Override public void onLost(Network network) { networkChanged(network,false); }
        };
        try {
            if(Build.VERSION.SDK_INT>=24)connectivity.registerDefaultNetworkCallback(networkCallback);
            else connectivity.registerNetworkCallback(new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(),networkCallback);
        } catch(RuntimeException error) { android.util.Log.w("PipiNotifications","系统网络回调不可用，保留连接重试",error); }
    }

    private void networkChanged(Network network,boolean available) {
        handler.post(() -> {
            if(available&&network.equals(latestNetwork)||!available&&!network.equals(latestNetwork))return;
            latestNetwork=available?network:null;
            ConnectionRun run=current;
            if(run==null||!run.active())return;
            if(available){
                run.reconnect();
            }else{
                boolean hasReplacement=Build.VERSION.SDK_INT>=23&&connectivity!=null&&connectivity.getActiveNetwork()!=null;
                if(hasReplacement)run.reconnect();
                else run.disconnectStream();
            }
        });
    }

    private final class ConnectionRun {
        volatile String origin;
        final String cookie;
        final long generation;
        int startId;
        volatile boolean cancelled;
        volatile boolean finished;
        volatile HttpURLConnection stream;
        volatile boolean reconnectRequested;
        volatile long rateLimitedUntilNano;
        Thread thread;
        ConnectionRun(String origin, long generation, String cookie, int startId) {
            this.origin=origin; this.generation=generation; this.cookie=cookie; this.startId=startId;
        }
        boolean active() {
            if (cancelled || current != this) return false;
            String live = origin;
            if ((live == null || live.isEmpty()) && AppMode.isLocal(PhoneNotificationsService.this)) {
                return PhoneNotifications.isEnabled(PhoneNotificationsService.this)
                        && !FcmTransport.active(PhoneNotificationsService.this)
                        && PhoneNotifications.prefs(PhoneNotificationsService.this).getLong("generation", 0) == generation
                        && PhoneNotifications.LOCAL_ORIGIN_KEY.equals(PhoneNotifications.prefs(PhoneNotificationsService.this).getString("enabled_origin", ""))
                        && CompatNotificationBinding.cookieDigest(cookie).equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.sessionCookie(PhoneNotificationsService.this, "")));
            }
            return PhoneNotifications.active(PhoneNotificationsService.this,live,generation)
                    && CompatNotificationBinding.cookieDigest(cookie).equals(CompatNotificationBinding.cookieDigest(PhoneNotifications.sessionCookie(PhoneNotificationsService.this,live)));
        }
        boolean matches(String origin, long generation, String cookie) {
            return (this.origin != null ? this.origin.equals(origin) : origin == null) && this.generation == generation
                    && CompatNotificationBinding.cookieDigest(this.cookie).equals(CompatNotificationBinding.cookieDigest(cookie))
                    && !cancelled && !finished;
        }
        void cancel() {
            synchronized (this) {
                if (cancelled) return;
                cancelled=true;
                if (thread != null) thread.interrupt();
            }
            HttpURLConnection connection=stream;
            if (connection != null) new Thread(connection::disconnect,"pipi-notification-close").start();
        }
        void reconnect() {
            synchronized(this) {
                if(cancelled||finished)return;
                if(System.nanoTime()<rateLimitedUntilNano)return;
                reconnectRequested=true;notifyAll();
            }
            disconnectStream();
        }
        void disconnectStream() {
            HttpURLConnection connection=stream;
            if(connection!=null)new Thread(connection::disconnect,"pipi-notification-switch-network").start();
        }
    }

    private boolean promoteForeground(Intent intent) {
        try {
            PhoneNotifications.channels(this);
            Notification notification = connectionNotification();
            if (Build.VERSION.SDK_INT >= 34) startForeground(PhoneNotifications.CONNECTION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
            else if (Build.VERSION.SDK_INT >= 29) startForeground(PhoneNotifications.CONNECTION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            else startForeground(PhoneNotifications.CONNECTION_ID, notification);
            return true;
        } catch(IllegalStateException | SecurityException error) {
            android.util.Log.w("PipiNotifications","前台连接未获系统允许，改用延迟检查",error);
            if ((intent == null || !"stop".equals(intent.getAction()))
                    && PhoneNotifications.isEnabled(this) && !FcmTransport.active(this)) {
                PhoneNotifications.connectionStatus(this,"实时连接未获系统允许；已启用系统延迟检查");
                PhoneNotifications.scheduleReconnect(this,30);
            }
            return false;
        }
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        // Every foreground start request must be acknowledged before any stop,
        // including duplicate starts, logout and the healthy-page handover.
        boolean promoted=Build.VERSION.SDK_INT<26 || promoteForeground(intent);
        PhoneNotifications.realtimeStarted(intent);
        if(!promoted){
            if(current!=null)current.cancel();
            running=false;stopCurrentStart(startId);return START_NOT_STICKY;
        }
        if (intent != null && "stop".equals(intent.getAction())) {
            if(current!=null)current.cancel();
            PhoneNotifications.rememberPreference(this, false);
            PhoneNotifications.disable(this, "已关闭");
            stopCurrentStart(startId);
            return START_NOT_STICKY;
        }
        if (!PhoneNotifications.realtimeWanted(this)) {
            if(current!=null)current.cancel();
            stopCurrentStart(startId);
            return START_NOT_STICKY;
        }
        String serverOrigin = PhoneNotifications.origin(this);
        long generation = PhoneNotifications.prefs(this).getLong("generation", 0);
        String cookie = PhoneNotifications.sessionCookie(this, serverOrigin);
        if (cookie == null) {
            if (!serverOrigin.isEmpty()) PhoneNotifications.authenticationExpired(this, serverOrigin, generation, null, "登录已失效，重新登录后恢复后台通知");
            stopCurrentStart(startId);
            return START_NOT_STICKY;
        }
        if (current != null && current.matches(serverOrigin,generation,cookie)) {
            current.startId=startId;
            return START_STICKY;
        }
        if (current != null) current.cancel();
        if(Build.VERSION.SDK_INT<26 && !promoteForeground(intent)){stopCurrentStart(startId);return START_NOT_STICKY;}
        running = true;
        ConnectionRun next = new ConnectionRun(serverOrigin,generation,cookie,startId);
        lastHealthyNano=System.nanoTime();streamStale=false;current=next;
        worker.execute(() -> {
            synchronized (next) { next.thread=Thread.currentThread(); }
            try { receive(next); }
            finally {
                synchronized (next) { next.thread=null; next.finished=true; }
                handler.post(() -> { if (current == next) stopCurrentStart(next.startId); });
            }
        });
        return START_STICKY;
    }

    private Notification connectionNotification() {
        boolean local = AppMode.isLocal(this);
        PendingIntent stop = PendingIntent.getService(this, 0,
                new Intent(this, PhoneNotificationsService.class).setAction("stop"),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return PhoneNotifications.builder(this, PhoneNotifications.CONNECTION_CHANNEL)
                .setGroup("pipi.connection")
                .setSmallIcon(R.drawable.ic_notification).setColor(PhoneNotifications.chatAccent(this))
                .setContentTitle(local ? "屁屁机后台运行中" : "屁屁机后台连接")
                .setContentText(local ? "正在后台接收主动消息与定时提醒" : "正在后台接收好友消息")
                .setPriority(Notification.PRIORITY_LOW).setOnlyAlertOnce(true)
                .setContentIntent(PhoneNotifications.openApp(this, null)).setOngoing(true)
                .setShowWhen(false).addAction(new Notification.Action.Builder(null, "停止后台通知", stop).build()).build();
    }

    private void stopCurrentStart(int startId) {
        synchronized(PhoneNotifications.STATE_LOCK) {
            if(!PhoneNotifications.realtimeStartPending())stopSelfResult(startId);
        }
    }

    private void updateStatus(ConnectionRun run, String text) {
        synchronized (PhoneNotifications.STATE_LOCK) {
            if (!run.active()) return;
            PhoneNotifications.connectionStatus(this, text);
        }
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
            android.util.Log.w("PipiNotifications", "无法申请后台唤醒锁", error);
            return null;
        }
    }

    private static void releaseWakeLock(PowerManager.WakeLock lock) {
        if (lock == null) return;
        try {
            if (lock.isHeld()) lock.release();
        } catch (RuntimeException ignored) {}
    }

    private void receive(ConnectionRun run) {
        int reconnectSeconds = 2;
        boolean reconnectScheduled = false;
        while (run.active()) {
            boolean rateLimited = false;
            synchronized(run) { run.reconnectRequested=false; }
            try {
                boolean local = AppMode.isLocal(this);
                HttpURLConnection connection;
                long revision;
                PowerManager.WakeLock connectLock = acquireWakeLock("pipi:notify-connect", 45_000L);
                try {
                    if (local && (run.origin == null || run.origin.isEmpty() || LocalNodeServer.gate(run.origin) == null)) {
                        TrustedOrigin started = LocalNodeServer.startBlocking(this, 15000);
                        if (started == null) throw new IOException("本机服务启动超时");
                        run.origin = started.value;
                        if (!run.active()) break;
                    }
                    revision = PhoneNotifications.sync(this, run.origin, run.generation, run::active);
                    if (revision < 0 || !run.active()) break;
                    connection = PhoneNotifications.connect(run.origin, "/api/events?heartbeat=45&role=notify&device_id=" + PhoneNotifications.deviceId(this), run.cookie, "text/event-stream");
                    run.stream = connection;
                    if (!run.active()) break;
                    if (run.reconnectRequested) continue;
                    int code = connection.getResponseCode();
                    if (code == 401) throw new PhoneNotifications.AuthenticationExpired();
                    if (code == 429) throw new PhoneNotifications.RateLimited(PhoneNotifications.parseRetryAfter(connection, 15));
                    if (code != 200) throw new IOException("HTTP " + code);
                    PhoneNotifications.saveSessionCookie(this, connection, run.origin, run.cookie, run.generation);
                } finally {
                    releaseWakeLock(connectLock);
                }
                if (!run.active()) break;
                lastHealthyNano=System.nanoTime();streamStale=false;
                updateStatus(run, local ? "本机后台运行中；锁屏可收主动消息与提醒" : "实时连接中；系统另有延迟补收");
                PhoneNotifications.cancelReconnect(this);
                reconnectScheduled = false;
                reconnectSeconds = 2;
                try (BufferedReader input = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                    String event = "", data = "", line;
                    while (run.active() && (line = input.readLine()) != null) {
                        if(!run.active())break;
                        lastHealthyNano=System.nanoTime();streamStale=false;
                        if (line.length() > 8192) throw new IOException("通知事件过大");
                        if (line.startsWith("event:")) event = line.substring(6).trim();
                        else if (line.startsWith("data:")) {
                            String part = line.substring(5).trim();
                            data = data.isEmpty() ? part : (data + "\n" + part);
                        }
                        else if (line.isEmpty()) {
                            if ("kicked".equals(event)) {
                                synchronized (PhoneNotifications.STATE_LOCK) {
                                    if (run.active()) PhoneNotifications.disable(this, "设备过多，请手动重连。请重新开启接收新消息通知。");
                                }
                                return;
                            }
                            if ("replaced".equals(event)) return;
                            if ("revision".equals(event) && !data.isEmpty() && new JSONObject(data).getLong("revision") != revision) {
                                PowerManager.WakeLock syncLock = acquireWakeLock("pipi:notify-sync", 15_000L);
                                try {
                                    revision = PhoneNotifications.sync(this, run.origin, run.generation, run::active);
                                } finally {
                                    releaseWakeLock(syncLock);
                                }
                                if (revision < 0) break;
                            }
                            event = ""; data = "";
                        }
                    }
                    if(run.active())streamStale=true;
                } finally {
                    connection.disconnect();
                    run.stream = null;
                }
            } catch (PhoneNotifications.AuthenticationExpired error) {
                synchronized (PhoneNotifications.STATE_LOCK) {
                    if (run.active()) PhoneNotifications.authenticationExpired(this, run.origin, run.generation, run.cookie, "登录已失效，重新登录后恢复后台通知");
                }
                break;
            } catch (SecurityException error) {
                synchronized (PhoneNotifications.STATE_LOCK) {
                    if (run.active()) PhoneNotifications.disable(this, "登录或通知权限已失效，请重新开启");
                }
                break;
            } catch (PhoneNotifications.RateLimited error) {
                rateLimited = true;
                if(run.active())streamStale=true;
                reconnectSeconds = Math.max(reconnectSeconds, error.retryAfterSeconds);
                run.rateLimitedUntilNano = System.nanoTime() + error.retryAfterSeconds * 1_000_000_000L;
                updateStatus(run, "服务器繁忙，正在等待自动重试；系统另有延迟检查");
                if(run.active()){
                    PhoneNotifications.scheduleReconnect(this,reconnectSeconds);
                    reconnectScheduled = true;
                }
            } catch (IOException | JSONException error) {
                if(run.active())streamStale=true;
                updateStatus(run, "连接中断，正在重试；系统另有延迟检查");
                if(run.active() && !reconnectScheduled){
                    PhoneNotifications.scheduleReconnect(this,Math.max(30,reconnectSeconds));
                    reconnectScheduled = true;
                }
            } finally {
                HttpURLConnection connection = run.stream;
                if (connection != null) connection.disconnect();
                run.stream = null;
            }
            if (!run.active()) break;
            try {
                synchronized(run) {
                    long waitMs = reconnectSeconds * 1000L;
                    if (rateLimited) {
                        long remainMs = (run.rateLimitedUntilNano - System.nanoTime()) / 1_000_000L;
                        if (remainMs > waitMs) waitMs = remainMs;
                    }
                    if(!run.reconnectRequested&&run.active()&&waitMs>0)run.wait(waitMs);
                }
            }
            catch (InterruptedException error) { Thread.currentThread().interrupt(); break; }
            boolean respectCooldown = rateLimited || System.nanoTime() < run.rateLimitedUntilNano;
            reconnectSeconds = (run.reconnectRequested && !respectCooldown) ? 2 : (respectCooldown ? Math.max(2, reconnectSeconds) : Math.min(reconnectSeconds * 2, 60));
        }
    }

    @Override public void onTaskRemoved(Intent rootIntent) {
        if (PhoneNotifications.isEnabled(this) && !FcmTransport.active(this)) {
            if (AppMode.isLocal(this)) LocalNodeServer.checkpoint(getApplicationContext());
            PhoneNotifications.scheduleReconnect(this, 30);
        }
        super.onTaskRemoved(rootIntent);
    }

    @android.annotation.TargetApi(35)
    @Override public void onTimeout(int startId, int fgsType) {
        if (current != null) current.cancel();
        PhoneNotifications.connectionStatus(this, "系统已结束实时连接；仍会在联网时延迟检查。打开应用可恢复实时连接");
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopCurrentStart(startId);
    }

    @Override public void onDestroy() {
        ConnectionRun previous=current; current=null;
        running = false;streamStale=false;
        if(screenReceiver!=null){unregisterReceiver(screenReceiver);screenReceiver=null;}
        if (previous != null) previous.cancel();
        if(networkCallback!=null){
            try { connectivity.unregisterNetworkCallback(networkCallback); }
            catch(RuntimeException error){android.util.Log.w("PipiNotifications","系统网络回调已不可用",error);}
            finally {networkCallback=null;}
        }
        if(PhoneNotifications.isEnabled(this)&&!PhoneNotifications.foregroundFeedHealthy(this,PhoneNotifications.origin(this)))PhoneNotifications.scheduleReconnect(this,30);
        worker.shutdownNow();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
