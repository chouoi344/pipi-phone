package com.pipiphone.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.service.notification.StatusBarNotification;
import android.webkit.CookieManager;
import android.widget.Toast;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import android.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.List;

/** Explicitly enabled self-hosted notification transport; no push vendor SDK. */
public final class PhoneNotifications {
    static final String PREFS = "pipi_phone_notifications";
    static final String CONNECTION_CHANNEL = "pipi_background_connection";
    static final String MESSAGE_CHANNEL = "pipi_chat_messages_v2";
    static final int CONNECTION_ID = 2001;
    static final int JOB_ID = 2002;
    static final int RECONNECT_JOB_ID = 2003;
    static final Object SYNC_LOCK = new Object();
    static final Object STATE_LOCK = new Object();
    private static volatile boolean visible;
    private static volatile String feedOrigin="", feedCookie="", feedScope="";
    private static volatile long feedUntil;
    static final String FOREGROUND_START = "pipi.foreground-start";
    private static int pendingForegroundStarts;
    interface RunningCheck { boolean isRunning(); }

    private PhoneNotifications() {}

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String origin(Context context) {
        return context.getSharedPreferences("pipi_phone_android", Context.MODE_PRIVATE)
                .getString("server_origin", "http://127.0.0.1:18766");
    }

    private static boolean allowedOrigin(String value) {
        try { TrustedOrigin.parse(value); return true; }
        catch (IllegalArgumentException invalid) { return false; }
    }

    static String cookie(String serverOrigin) {
        String value = CookieManager.getInstance().getCookie(serverOrigin);
        return value != null && value.matches("(?:.*;\\s*)?pipi_session=[a-f0-9]{64}(?:;.*)?") ? value : null;
    }

    public static boolean isEnabled(Context context) {
        return !AppMode.isLocal(context) && prefs(context).getBoolean("enabled", false);
    }

    private static JSONObject decodeCursor(String encoded) throws JSONException {
        return new JSONObject(new String(Base64.decode(encoded,Base64.URL_SAFE|Base64.NO_WRAP),StandardCharsets.UTF_8));
    }

    private static String mergeCursor(String previous,long at,JSONArray ids) throws JSONException {
        LinkedHashSet<String> merged=new LinkedHashSet<>();
        if(!previous.isEmpty()){
            JSONObject old=decodeCursor(previous);long oldAt=old.getLong("at");
            if(oldAt>at)return previous;
            if(oldAt==at){JSONArray oldIds=old.getJSONArray("ids");for(int i=0;i<oldIds.length();i++)merged.add(oldIds.getString(i));}
        }
        for(int i=0;i<ids.length();i++)merged.add(ids.getString(i));
        String value=new JSONObject().put("at",at).put("ids",new JSONArray(merged)).toString();
        return Base64.encodeToString(value.getBytes(StandardCharsets.UTF_8),Base64.URL_SAFE|Base64.NO_WRAP|Base64.NO_PADDING);
    }

    static void updateCursor(Context context,String serverOrigin,long at,JSONArray ids) throws JSONException {
        synchronized(STATE_LOCK){
            SharedPreferences settings=prefs(context);
            if(!isEnabled(context)||!serverOrigin.equals(origin(context))||!serverOrigin.equals(settings.getString("enabled_origin","")))return;
            settings.edit().putString("cursor",mergeCursor(settings.getString("cursor",""),at,ids)).apply();
        }
    }

    private static Map<String,JSONObject> latestMessages(JSONArray messages,JSONObject cursor) throws JSONException {
        LinkedHashSet<String> seen=new LinkedHashSet<>();
        if(cursor!=null){JSONArray ids=cursor.getJSONArray("ids");for(int i=0;i<ids.length();i++)seen.add(ids.getString(i));}
        Map<String,JSONObject> latest=new HashMap<>();
        for(int i=0;i<messages.length();i++){
            JSONObject message=messages.getJSONObject(i);long at=message.getLong("createdAt");String id=message.getString("id");
            if(cursor!=null&&(at<cursor.getLong("at")||at==cursor.getLong("at")&&seen.contains(id)))continue;
            String roleId=message.getString("roleId");JSONObject prior=latest.get(roleId);
            if(prior==null||prior.getLong("createdAt")<=at)latest.put(roleId,message);
        }
        return latest;
    }

    public static boolean preference(Context context) {
        SharedPreferences settings = prefs(context);
        return settings.getBoolean("user_enabled", settings.getBoolean("enabled", true));
    }

    public static void rememberPreference(Context context, boolean enabled) {
        prefs(context).edit().putBoolean("user_enabled", enabled).apply();
    }

    public static String status(Context context) {
        return prefs(context).getString("status", "已关闭");
    }

    public static boolean previewEnabled(Context context) {
        return prefs(context).getBoolean("preview_enabled", false);
    }

    public static void setPreviewEnabled(Context context, boolean enabled) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings=prefs(context);
            if (previewEnabled(context)==enabled) return;
            settings.edit().putBoolean("preview_enabled",enabled)
                    .putLong("generation",settings.getLong("generation",0)+1).apply();
            clearMessages(context);
        }
        if (isEnabled(context)) { schedule(context);startRealtime(context); }
    }

    public static boolean setEnabled(Activity activity, boolean enabled) {
        if (AppMode.isLocal(activity)) {
            if (enabled) Toast.makeText(activity, "本机单机模式不使用后台通知", Toast.LENGTH_LONG).show();
            disable(activity, "本机单机模式不使用后台通知");
            return false;
        }
        rememberPreference(activity, enabled);
        if (!enabled) {
            disable(activity, "已关闭");
            return true;
        }
        String serverOrigin = origin(activity);
        if (!allowedOrigin(serverOrigin)) {
            Toast.makeText(activity, "请先填写有效的小手机服务器地址", Toast.LENGTH_LONG).show();
            return false;
        }
        if (!canNotify(activity)) {
            Toast.makeText(activity, "请先允许小手机发送通知", Toast.LENGTH_LONG).show();
            return false;
        }
        String sessionCookie = cookie(serverOrigin);
        if (sessionCookie == null) {
            Toast.makeText(activity, "请先在小手机内登录服务器", Toast.LENGTH_LONG).show();
            return false;
        }
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(activity);
            settings.edit().putBoolean("enabled", true).putString("enabled_origin", serverOrigin)
                    .putLong("generation", settings.getLong("generation", 0) + 1)
                    .putString("click_key", CompatNotificationBinding.newKey()).putString("click_instance", CompatNotificationBinding.newInstance())
                    .putString("click_cookie_digest", CompatNotificationBinding.cookieDigest(sessionCookie))
                    .remove("resume_after_login").remove("resume_origin").remove("resume_cookie_digest")
                    .remove("cursor").putString("status", "正在建立后台连接").apply();
        }
        channels(activity);
        schedule(activity);
        startRealtime(activity);
        return true;
    }

    public static void setVisible(Context context, boolean isVisible) {
        synchronized (STATE_LOCK) {
            visible = isVisible;
            if (!isVisible) feedUntil=0;
            if (isVisible) clearMessages(context);
            if (isVisible && isEnabled(context)) prepareClickBinding(context);
        }
        if (isVisible) {
            if (isEnabled(context) && !PhoneNotificationsService.running) {
                onPageFinished(context);
                if (isEnabled(context)) {
                    schedule(context);
                    startRealtime(context);
                }
            }
        } else if (isEnabled(context)) {
            schedule(context);startRealtime(context);
        }
    }

    static boolean foregroundFeedHealthy(String server) {
        return visible && feedUntil != 0 && System.nanoTime() < feedUntil && server.equals(feedOrigin)
                && !feedScope.isEmpty() && feedCookie.equals(CompatNotificationBinding.cookieDigest(cookie(server)));
    }
    static void setForegroundFeed(Context context,String server,String scope,boolean connected) {
        if (!server.equals(origin(context))) return;
        feedOrigin=server;feedScope=scope;feedCookie=CompatNotificationBinding.cookieDigest(cookie(server));
        feedUntil=connected && visible ? System.nanoTime()+45000000000L : 0;
        if (foregroundFeedHealthy(server)) {
            stopRealtime(context);
            if (isEnabled(context)) connectionStatus(context,"前台页面实时连接中；离开 App 后恢复后台连接");
        } else resumeForegroundFallback(context);
    }
    static void resumeForegroundFallback(Context context) {
        if (isEnabled(context) && !foregroundFeedHealthy(origin(context)) && !PhoneNotificationsService.running) startRealtime(context);
    }

    public static void onServerChanged(Context context) {
        disable(context, "服务器已切换，请登录后重新开启后台通知");
    }

    public static void onPageFinished(Context context) {
        if (!isEnabled(context)) return;
        if (!origin(context).equals(prefs(context).getString("enabled_origin", ""))) disable(context, "服务器已切换，请登录后重新开启后台通知");
        else if (cookie(origin(context)) == null) authenticationExpired(context, origin(context), prefs(context).getLong("generation", 0), null, "登录已失效，重新登录后恢复后台通知");
    }

    static void authenticationExpired(Context context, String serverOrigin, long generation, String sentCookie, String reason) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            if (!isEnabled(context) || settings.getLong("generation", 0) != generation
                    || !serverOrigin.equals(origin(context)) || !serverOrigin.equals(settings.getString("enabled_origin", ""))
                    || !CompatNotificationBinding.cookieDigest(sentCookie).equals(CompatNotificationBinding.cookieDigest(cookie(serverOrigin)))) return;
            boolean resume = isEnabled(context) && preference(context);
            String previousOrigin = prefs(context).getString("enabled_origin", origin(context));
            disable(context, reason);
            if (resume) prefs(context).edit().putBoolean("resume_after_login", true).putString("resume_origin", previousOrigin).putString("resume_cookie_digest", CompatNotificationBinding.cookieDigest(sentCookie)).apply();
        }
    }

    public static boolean resumeAfterLogin(Activity activity) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(activity);
            String serverOrigin = origin(activity);
            if (!settings.getBoolean("resume_after_login", false) || !preference(activity)
                    || !serverOrigin.equals(settings.getString("resume_origin", ""))
                    || !allowedOrigin(serverOrigin) || cookie(serverOrigin) == null || !canNotify(activity)
                    || CompatNotificationBinding.cookieDigest(cookie(serverOrigin)).equals(settings.getString("resume_cookie_digest", ""))) return false;
            return setEnabled(activity, true);
        }
    }

    static void disable(Context context, String reason) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            settings.edit().putBoolean("enabled", false).putString("status", reason)
                    .remove("resume_after_login").remove("resume_origin").remove("resume_cookie_digest")
                    .putLong("generation", settings.getLong("generation", 0) + 1)
                    .remove("cursor").remove("enabled_origin").remove("click_key").remove("click_instance").remove("click_cookie_digest").apply();
            context.getSystemService(JobScheduler.class).cancel(JOB_ID);
            context.getSystemService(JobScheduler.class).cancel(RECONNECT_JOB_ID);
            stopRealtime(context);
            clearMessages(context);
        }
        FcmTransport.disable(context);
    }

    static boolean active(Context context, String serverOrigin, long generation) {
        if (AppMode.isLocal(context)) return false;
        SharedPreferences settings = prefs(context);
        return settings.getBoolean("enabled", false) && settings.getLong("generation", 0) == generation
                && !FcmTransport.active(context)
                && serverOrigin.equals(origin(context))
                && serverOrigin.equals(settings.getString("enabled_origin", ""));
    }

    static boolean canNotify(Context context) {
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED)
                && (Build.VERSION.SDK_INT < 24 || context.getSystemService(NotificationManager.class).areNotificationsEnabled());
    }

    static void connectionStatus(Context context, String text) {
        prefs(context).edit().putString("status", text).apply();
    }

    private static void schedule(Context context) {
        if(AppMode.isLocal(context)||FcmTransport.active(context))return;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(context, PhoneNotificationsJobService.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L).setPersisted(true).build();
        if (context.getSystemService(JobScheduler.class).schedule(job) != JobScheduler.RESULT_SUCCESS) {
            connectionStatus(context, "系统暂未接受延迟检查；打开应用后可重新开启");
        }
    }

    static void scheduleReconnect(Context context, int seconds) {
        synchronized (STATE_LOCK) {
            if (!isEnabled(context)||FcmTransport.active(context)||foregroundFeedHealthy(origin(context))) return;
            JobInfo job=new JobInfo.Builder(RECONNECT_JOB_ID,new ComponentName(context,PhoneNotificationsJobService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(seconds*1000L)
                    .setBackoffCriteria(30000L,JobInfo.BACKOFF_POLICY_EXPONENTIAL).build();
            if(context.getSystemService(JobScheduler.class).schedule(job)!=JobScheduler.RESULT_SUCCESS)
                connectionStatus(context,"系统暂未接受重连检查；打开应用可恢复连接");
        }
    }

    static void cancelReconnect(Context context) {
        context.getSystemService(JobScheduler.class).cancel(RECONNECT_JOB_ID);
    }

    static void resumeFromJob(Context context,String server,long generation,String sentCookie) {
        synchronized(STATE_LOCK) {
            if(!active(context,server,generation)||!CompatNotificationBinding.cookieDigest(sentCookie).equals(CompatNotificationBinding.cookieDigest(cookie(server)))||foregroundFeedHealthy(server))return;
            // An ordinary job is not itself an Android 12+ FGS exemption.
            // Only the user's explicit battery exemption permits this recovery.
            if(Build.VERSION.SDK_INT>=31&&!context.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName()))return;
            startRealtime(context);
        }
    }

    private static void startRealtime(Context context) {
        synchronized(STATE_LOCK) {
        if(AppMode.isLocal(context)||!isEnabled(context)||FcmTransport.active(context)||foregroundFeedHealthy(origin(context))||pendingForegroundStarts>0)return;
        boolean foreground=Build.VERSION.SDK_INT>=26;
        if(foreground)pendingForegroundStarts++;
        try {
            Intent intent = new Intent(context, PhoneNotificationsService.class);
            if (foreground) context.startForegroundService(intent.putExtra(FOREGROUND_START,true));
            else context.startService(intent);
        } catch (IllegalStateException | SecurityException error) {
            if(foreground)pendingForegroundStarts--;
            // Background-start restrictions are recoverable: the persisted job
            // remains enabled, and the actual mode is visible in native settings.
            connectionStatus(context, "实时连接未获系统允许；已启用系统延迟检查");
        }
        }
    }

    static boolean realtimeStartPending() { synchronized(STATE_LOCK) { return pendingForegroundStarts>0; } }
    static void realtimeStarted(Intent intent) { synchronized(STATE_LOCK) { if(intent!=null && intent.getBooleanExtra(FOREGROUND_START,false) && pendingForegroundStarts>0)pendingForegroundStarts--; } }
    static boolean realtimeWanted(Context context) {
        return !AppMode.isLocal(context)&&isEnabled(context)&&!FcmTransport.active(context)&&!foregroundFeedHealthy(origin(context));
    }
    private static void stopRealtime(Context context) {
        synchronized(STATE_LOCK) {
            // Stopping a startForegroundService request before its promotion can
            // crash the process. onStartCommand promotes, then checks live state.
            if(pendingForegroundStarts==0)context.stopService(new Intent(context,PhoneNotificationsService.class));
        }
    }

    static void channels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel connection = new NotificationChannel(CONNECTION_CHANNEL, "后台连接状态", NotificationManager.IMPORTANCE_LOW);
        connection.setDescription("显示用户主动开启的后台连接，可随时停止");
        connection.setShowBadge(false);
        NotificationChannel messages = new NotificationChannel(MESSAGE_CHANNEL, "好友新消息", NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription("默认只显示数量；可选预览，锁定时隐藏内容");
        messages.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(connection);
        manager.createNotificationChannel(messages);
    }

    static void useFcm(Context context, String cursor) {
        synchronized(STATE_LOCK){
            SharedPreferences settings=prefs(context);
            settings.edit().putString("cursor",cursor).putString("status","FCM 系统推送已注册")
                    .putLong("generation",settings.getLong("generation",0)+1).apply();
            context.getSystemService(JobScheduler.class).cancel(JOB_ID);
            context.getSystemService(JobScheduler.class).cancel(RECONNECT_JOB_ID);
            stopRealtime(context);
        }
    }

    static void resumeCompatible(Context context) {
        if(isEnabled(context)){schedule(context);startRealtime(context);}
    }

    static Notification.Builder builder(Context context, String channel) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, channel) : new Notification.Builder(context);
    }

    static PendingIntent openApp(Context context, String roleId) {
        synchronized (STATE_LOCK) {
        prepareClickBinding(context);
        SharedPreferences settings = prefs(context);
        String instance = settings.getString("click_instance", ""), key = settings.getString("click_key", "");
        long generation = settings.getLong("generation", 0);
        Intent intent = new Intent(context, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("notificationOrigin", origin(context));
        if (roleId != null) {
            intent.putExtra("roleId", roleId).putExtra("notificationInstance", instance);
            if (!key.isEmpty()) intent.putExtra("notificationProof", CompatNotificationBinding.sign(key, instance, generation,
                    origin(context), settings.getString("click_cookie_digest", ""), roleId));
        }
        // Include the enabled instance in PendingIntent identity: updating a new
        // notification must never revive a handle issued before disable/relogin.
        intent.setData(Uri.parse(CompatNotificationBinding.identity(instance, generation) + Uri.encode(roleId == null ? "connection" : roleId)));
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
    }

    private static void prepareClickBinding(Context context) {
        if (!isEnabled(context)) return;
        SharedPreferences settings = prefs(context);
        String digest = CompatNotificationBinding.cookieDigest(cookie(origin(context)));
        if (digest.isEmpty()) return;
        if (settings.getString("click_key", "").isEmpty() || settings.getString("click_instance", "").isEmpty()
                || !digest.equals(settings.getString("click_cookie_digest", ""))) {
            // Also migrates an already-enabled older APK without requiring its
            // user to toggle notifications. Unsigned old intents remain invalid.
            settings.edit().putString("click_key", CompatNotificationBinding.newKey())
                    .putString("click_instance", CompatNotificationBinding.newInstance()).putString("click_cookie_digest", digest).apply();
        }
    }

    static boolean acceptIntent(Context context, Intent intent) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            return CompatNotificationBinding.matches(isEnabled(context) && !FcmTransport.active(context), origin(context),
                    settings.getString("enabled_origin", ""), settings.getLong("generation", 0),
                    settings.getString("click_instance", ""), settings.getString("click_key", ""),
                    settings.getString("click_cookie_digest", ""), CompatNotificationBinding.cookieDigest(cookie(origin(context))),
                    intent.getStringExtra("roleId"), intent.getStringExtra("notificationOrigin"),
                    intent.getStringExtra("notificationInstance"), intent.getStringExtra("notificationProof"));
        }
    }

    static void clearMessages(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        for (StatusBarNotification notification : manager.getActiveNotifications()) {
            if (notification.getTag() != null && notification.getTag().startsWith("chat:")) {
                manager.cancel(notification.getTag(), notification.getId());
            }
        }
    }

    static HttpURLConnection connect(String serverOrigin, String path, String sessionCookie, String accept) throws IOException {
        HttpURLConnection connection = TrustedOrigin.parse(serverOrigin).open(path);
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(75000);
        connection.setRequestProperty("Cookie", sessionCookie);
        connection.setRequestProperty("Accept", accept);
        return connection;
    }

    static final class AuthenticationExpired extends IOException {}

    static void saveSessionCookie(Context context, HttpURLConnection connection, String serverOrigin, String sentCookie, long generation) {
        synchronized (STATE_LOCK) {
            if (!active(context, serverOrigin, generation) || !CompatNotificationBinding.cookieDigest(sentCookie).equals(CompatNotificationBinding.cookieDigest(cookie(serverOrigin)))) return;
            for (Map.Entry<String,List<String>> entry : connection.getHeaderFields().entrySet()) {
                if (!"Set-Cookie".equalsIgnoreCase(entry.getKey())) continue;
                for (String value : entry.getValue()) if (ServerLogin.validSessionCookie(value) && new ServerLogin.Session(value).installed(sentCookie)) {
                    CookieManager cookies = CookieManager.getInstance();
                    cookies.setCookie(serverOrigin + "/", value);
                    cookies.flush();
                }
            }
        }
    }

    /** FGS and scheduled jobs share the cursor and the same serialization lock. */
    static long sync(Context context, String serverOrigin, long generation, RunningCheck stillRunning) throws IOException, JSONException {
        synchronized (SYNC_LOCK) {
            if (!stillRunning.isRunning() || !active(context, serverOrigin, generation)) return -1;
            if (foregroundFeedHealthy(serverOrigin)) return -1;
            if (!canNotify(context)) throw new SecurityException("通知权限未开启");
            String sessionCookie = cookie(serverOrigin);
            if (sessionCookie == null) throw new AuthenticationExpired();
            String cursor = prefs(context).getString("cursor", "");
            boolean preview=previewEnabled(context);
            String path = "/api/android/notifications" + (preview?"?preview=1":"") + (cursor.isEmpty()?"":(preview?"&":"?")+"cursor="+Uri.encode(cursor));
            HttpURLConnection connection = connect(serverOrigin, path, sessionCookie, "application/json");
            connection.setReadTimeout(10000);
            JSONObject result;
            try {
                int code = connection.getResponseCode();
                if (code == 401) throw new AuthenticationExpired();
                if (code != 200) throw new IOException("HTTP " + code);
                saveSessionCookie(context, connection, serverOrigin, sessionCookie, generation);
                try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        if (output.size() + count > 1024 * 1024) throw new IOException("通知响应过大");
                        output.write(buffer, 0, count);
                    }
                    result = new JSONObject(output.toString("UTF-8"));
                }
            } finally {
                connection.disconnect();
            }
            long revision = result.getLong("revision");
            String nextCursor = result.getString("cursor");
            JSONArray roles = result.getJSONArray("conversations"), messages = result.getJSONArray("messages");
            Map<String, JSONObject> conversations = new HashMap<>();
            for (int i = 0; i < roles.length(); i++) {
                JSONObject role = roles.getJSONObject(i);
                role.getString("name"); role.getBoolean("muted"); role.getInt("unread");
                conversations.put(role.getString("id"), role);
            }
            Map<String,JSONObject> latest=latestMessages(messages,null);
            Map<String,Bitmap> avatars=new HashMap<>();
            if(preview)for(String id:latest.keySet()){
                JSONObject role=conversations.get(id);if(role==null||role.getBoolean("muted"))continue;
                try{Bitmap avatar=PhoneNotificationAvatar.read(context,serverOrigin,sessionCookie,role.optString("avatar",""));if(avatar!=null)avatars.put(id,avatar);}
                catch(IOException error){android.util.Log.w("PipiNotifications","本地通知头像暂不可用",error);}
            }
            synchronized (STATE_LOCK) {
            if (!stillRunning.isRunning() || !active(context, serverOrigin, generation)||!CompatNotificationBinding.cookieDigest(sessionCookie).equals(CompatNotificationBinding.cookieDigest(cookie(serverOrigin)))) return -1;
            if (foregroundFeedHealthy(serverOrigin)) return -1;
            String currentCursor=prefs(context).getString("cursor","");
            if(!currentCursor.equals(cursor))latest=latestMessages(messages,currentCursor.isEmpty()?null:decodeCursor(currentCursor));
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            for (StatusBarNotification existing : manager.getActiveNotifications()) {
                String tag = existing.getTag();
                if (tag == null || !tag.startsWith("chat:")) continue;
                JSONObject role = conversations.get(tag.substring(5));
                if (visible || role == null || role.getBoolean("muted") || role.getInt("unread") == 0) manager.cancel(tag, existing.getId());
            }
            if (!visible) {
                for (Map.Entry<String, JSONObject> entry : latest.entrySet()) {
                    JSONObject role = conversations.get(entry.getKey());
                    if (role == null || role.getBoolean("muted") || role.getInt("unread") == 0) continue;
                    Notification publicVersion = builder(context, MESSAGE_CHANNEL)
                            .setSmallIcon(android.R.drawable.sym_action_chat).setContentTitle("小手机")
                            .setContentText("收到好友新消息").build();
                    Notification.Builder notification = builder(context, MESSAGE_CHANNEL)
                            .setGroup("pipi.friend." + entry.getKey())
                            .setSmallIcon(android.R.drawable.sym_action_chat).setContentTitle(role.getString("name"))
                            .setContentText("有 " + role.getInt("unread") + " 条未读消息")
                            .setNumber(role.getInt("unread")).setCategory(Notification.CATEGORY_MESSAGE)
                            .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion)
                            .setContentIntent(openApp(context, entry.getKey())).setAutoCancel(true)
                            .setWhen(entry.getValue().getLong("createdAt")).setShowWhen(true);
                    JSONObject message=entry.getValue();Object value=message.opt("preview");
                    String text=preview&&value instanceof String&&((String)value).length()<=160?(String)value:null;
                    PhoneNotificationStyle.apply(notification,publicVersion,role.getString("name"),role.getInt("unread"),text,message.getLong("createdAt"),preview?avatars.get(entry.getKey()):null);
                    if (Build.VERSION.SDK_INT < 26) notification.setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH);
                    manager.notify("chat:" + entry.getKey(), 1, notification.build());
                }
            }
            JSONObject next=decodeCursor(nextCursor);
            prefs(context).edit().putString("cursor",mergeCursor(currentCursor,next.getLong("at"),next.getJSONArray("ids"))).apply();
            return revision;
            }
        }
    }
}
