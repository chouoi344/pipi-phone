package com.pipiphone.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Person;
import android.app.RemoteInput;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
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
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.WeakHashMap;

/** Explicitly enabled self-hosted notification transport; no push vendor SDK. */
public final class PhoneNotifications {
    static final String PREFS = "pipi_phone_notifications";
    static final String LOCAL_ORIGIN_KEY = "local://pipi";
    static final String CONNECTION_CHANNEL = "pipi_background_connection";
    static final String MESSAGE_CHANNEL = "pipi_chat_messages_v2";
    static final String CHAT_GROUP = "pipi.chat.messages";
    static final int CONNECTION_ID = 2001;
    static final int JOB_ID = 2002;
    static final int RECONNECT_JOB_ID = 2003;
    static final int SUMMARY_ID = 2010;
    static final int TEST_ID = 2011;
    static final String THROUGH_MESSAGE = "pipi.throughMessageId";
    private static final String STACK_IDS = "pipi.unreadIds";
    private static final String SUMMARY_CONTENT = "pipi.summary";
    private static final String GENERIC_TITLE = "屁屁机";
    private static final String GENERIC_TEXT = "你收到了一条新消息";
    private static final int MAX_STACKED_MESSAGES = 6;
    static final Object SYNC_LOCK = new Object();
    static final Object STATE_LOCK = new Object();
    private static final class RoleMeta {
        final String name;
        final String avatar;
        RoleMeta(String name, String avatar) { this.name = name; this.avatar = avatar; }
    }
    private static final Map<String, List<PhoneNotificationStyle.MessageItem>> RECENT_HISTORY = new HashMap<>();
    private static final Map<String, RoleMeta> RECENT_ROLE_META = new HashMap<>();
    private static final Map<Context, BubbleSession> VISIBLE_BUBBLES = new WeakHashMap<>();
    private static volatile boolean visible;
    private static volatile boolean webViewActive;
    private static volatile String feedOrigin="", feedCookie="", feedScope="";
    static void markWebViewActive() { webViewActive = true; }
    private static volatile long feedUntil;
    // SystemUI owns the notification surface, typography and action buttons.
    // Use the saved skin only for our mark and accent, never for message text.
    static int chatAccent(Context context) {
        String skin = context.getSharedPreferences("pipi_phone_android", Context.MODE_PRIVATE)
                .getString("native_skin", "classic");
        if ("moon".equals(skin)) return 0xFF405638;
        if ("waterdrop".equals(skin)) return 0xFF23565A;
        return 0xFF087544;
    }

    static final String FOREGROUND_START = "pipi.foreground-start";
    private static int pendingForegroundStarts;
    interface RunningCheck { boolean isRunning(); }

    private PhoneNotifications() {}

    static String deviceId(Context context) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            String id = settings.getString("notification_device_id", "");
            if (!id.matches("dev_[a-f0-9]{32}")) {
                id = "dev_" + java.util.UUID.randomUUID().toString().replace("-", "");
                settings.edit().putString("notification_device_id", id).apply();
            }
            return id;
        }
    }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String origin(Context context) {
        if (AppMode.isLocal(context)) {
            String live = LocalNodeServer.currentOrigin();
            return live != null ? live : "";
        }
        return context.getSharedPreferences("pipi_phone_android", Context.MODE_PRIVATE)
                .getString("server_origin", "http://127.0.0.1:18766");
    }

    static String bindingOrigin(Context context) {
        return AppMode.isLocal(context) ? LOCAL_ORIGIN_KEY : origin(context);
    }

    private static boolean allowedOrigin(String value) {
        try { TrustedOrigin.parse(value); return true; }
        catch (IllegalArgumentException invalid) { return false; }
    }

    static String cookie(String serverOrigin) {
        if (serverOrigin == null || serverOrigin.isEmpty()) return null;
        String value = CookieManager.getInstance().getCookie(serverOrigin);
        return value != null && value.matches("(?:.*;\\s*)?pipi_session=[a-f0-9]{64}(?:;.*)?") ? value : null;
    }

    static String sessionCookie(Context context, String serverOrigin) {
        if (AppMode.isLocal(context) && !webViewActive) {
            String saved = ModeSessionCookies.savedLocalSession(context);
            if (saved != null) return saved;
        }
        String value = cookie(serverOrigin);
        if (value != null) return value;
        return AppMode.isLocal(context) ? ModeSessionCookies.savedLocalSession(context) : null;
    }

    public static boolean isEnabled(Context context) {
        return prefs(context).getBoolean("enabled", false);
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
        // A single chat window must not replace the main feed or consume another friend’s alert.
        if (context instanceof MainActivity && ((MainActivity) context).isBubbleHost()) return;
        synchronized(STATE_LOCK){
            SharedPreferences settings=prefs(context);
            String bindKey=bindingOrigin(context);
            if(!isEnabled(context)||!serverOrigin.equals(origin(context))||!bindKey.equals(settings.getString("enabled_origin","")))return;
            settings.edit().putString("cursor",mergeCursor(settings.getString("cursor",""),at,ids)).apply();
        }
    }

    private static Map<String, List<JSONObject>> groupedMessages(JSONArray messages, JSONObject cursor) throws JSONException {
        LinkedHashSet<String> seen = new LinkedHashSet<>();
        if (cursor != null) {
            JSONArray ids = cursor.getJSONArray("ids");
            for (int i = 0; i < ids.length(); i++) seen.add(ids.getString(i));
        }
        Map<String, List<JSONObject>> grouped = new HashMap<>();
        for (int i = 0; i < messages.length(); i++) {
            JSONObject message = messages.getJSONObject(i);
            long at = message.getLong("createdAt");
            String id = message.getString("id");
            if (cursor != null && (at < cursor.getLong("at") || at == cursor.getLong("at") && seen.contains(id))) continue;
            String roleId = message.getString("roleId");
            List<JSONObject> list = grouped.get(roleId);
            if (list == null) {
                list = new ArrayList<>();
                grouped.put(roleId, list);
            }
            list.add(message);
        }
        // The server emits commit order, including colliding timestamps.
        return grouped;
    }

    public static boolean preference(Context context) {
        SharedPreferences settings = prefs(context);
        if (settings.contains("user_enabled")) return settings.getBoolean("user_enabled", true);
        if ("本机单机模式不使用后台通知".equals(settings.getString("status", ""))) return true;
        return settings.getBoolean("enabled", true);
    }

    public static void rememberPreference(Context context, boolean enabled) {
        prefs(context).edit().putBoolean("user_enabled", enabled).apply();
    }

    public static String status(Context context) {
        return prefs(context).getString("status", "已关闭");
    }

    // Upgrades can have just one explicit flag. Missing fields on those installs
    // retain their previous private defaults. Seed all three only on first use.
    private static boolean newPrivacySettings(SharedPreferences settings) {
        return !settings.contains("separate_privacy_controls") && !settings.contains("generation")
                && !settings.contains("name_enabled") && !settings.contains("preview_enabled")
                && !settings.contains("lockscreen_detail_enabled");
    }

    private static boolean privacyValue(Context context, String key) {
        SharedPreferences settings = prefs(context);
        return settings.getBoolean(key, newPrivacySettings(settings));
    }

    public static boolean nameEnabled(Context context) {
        return privacyValue(context, "name_enabled");
    }

    public static void setNameEnabled(Context context, boolean enabled) {
        setPrivacyPreference(context, enabled, "name_enabled");
    }

    public static boolean previewEnabled(Context context) {
        return privacyValue(context, "preview_enabled");
    }

    public static void setPreviewEnabled(Context context, boolean enabled) {
        setPrivacyPreference(context, enabled, "preview_enabled");
    }

    public static boolean lockscreenDetailEnabled(Context context) {
        return privacyValue(context, "lockscreen_detail_enabled");
    }

    public static void setLockscreenDetailEnabled(Context context, boolean enabled) {
        setPrivacyPreference(context, enabled, "lockscreen_detail_enabled");
    }

    public static void setDetailsEnabled(Context context, boolean enabled) {
        setPrivacyPreference(context, enabled, "name_enabled", "preview_enabled", "lockscreen_detail_enabled");
    }

    private static void setPrivacyPreference(Context context, boolean enabled, String... keys) {
        synchronized (STATE_LOCK) {
            migrateNotificationPrivacy(context);
            SharedPreferences settings = prefs(context);
            SharedPreferences.Editor change = settings.edit();
            boolean changed = false;
            for (String key : keys) {
                changed |= settings.getBoolean(key, false) != enabled;
                change.putBoolean(key, enabled);
            }
            if (!changed) return;
            change.putLong("generation", settings.getLong("generation", 0) + 1).apply();
            // Old workers and shortcuts were signed for the previous generation.
            RECENT_HISTORY.clear();
            RECENT_ROLE_META.clear();
            clearMessages(context);
            if (Build.VERSION.SDK_INT >= 30) Api30.retireChatShortcuts(context);
        }
        if (isEnabled(context)) { schedule(context); startRealtime(context); }
    }

    private static void migrateNotificationPrivacy(Context context) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            if (!settings.getBoolean("ordinary_conversations_v1", false)) {
                // Replace old active children in place, without replaying a sound,
                // copying their old intents, or touching channel settings.
                if (settings.getBoolean("separate_privacy_controls", false)) {
                    NotificationManager manager=context.getSystemService(NotificationManager.class);
                    if(manager!=null)for(StatusBarNotification item:manager.getActiveNotifications()){
                        String tag=item.getTag();
                        if(tag==null||!tag.startsWith("chat:"))continue;
                        Notification old=item.getNotification();
                        CharSequence through=old.extras.getCharSequence(THROUGH_MESSAGE);
                        if(through==null||!isEnabled(context)){manager.cancel(tag,item.getId());continue;}
                        Notification.Builder fresh=builder(context,MESSAGE_CHANNEL).setOnlyAlertOnce(true)
                                .setGroup(CHAT_GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
                                .setSmallIcon(R.drawable.ic_notification).setContentTitle(GENERIC_TITLE)
                                .setContentText(GENERIC_TEXT).setVisibility(Notification.VISIBILITY_PRIVATE)
                                .setContentIntent(openApp(context,tag.substring(5)));
                        if (nameEnabled(context) || previewEnabled(context)) addQuickActions(context,fresh,tag.substring(5),through.toString());
                        Notification child=fresh.build();child.extras.putCharSequence(THROUGH_MESSAGE,through);
                        manager.notify(tag,item.getId(),child);
                    }
                }
                settings.edit().putBoolean("ordinary_conversations_v1",true).apply();
            }
            if (settings.getBoolean("separate_privacy_controls", false)) {
                if (Build.VERSION.SDK_INT >= 30 && settings.getBoolean("retire_chat_shortcuts", false)) {
                    Api30.retireChatShortcuts(context);
                }
                return;
            }
            // A previous installation could have posted notifications with names
            // and text before the user ever visited its preview settings.
            if (settings.contains("generation")) {
                RECENT_HISTORY.clear();
                RECENT_ROLE_META.clear();
                clearMessages(context);
                if (Build.VERSION.SDK_INT >= 30) Api30.retireChatShortcuts(context);
            }
            SharedPreferences.Editor initial = settings.edit();
            if (newPrivacySettings(settings)) {
                initial.putBoolean("name_enabled", true).putBoolean("preview_enabled", true)
                        .putBoolean("lockscreen_detail_enabled", true);
            }
            initial.putBoolean("separate_privacy_controls", true).apply();
        }
    }

    public static boolean setEnabled(Activity activity, boolean enabled) {
        migrateNotificationPrivacy(activity);
        rememberPreference(activity, enabled);
        if (!enabled) {
            disable(activity, "已关闭");
            return true;
        }
        boolean local = AppMode.isLocal(activity);
        String serverOrigin = origin(activity);
        if (!allowedOrigin(serverOrigin)) {
            Toast.makeText(activity, local ? "本机屁屁机正在启动，请稍后再试" : "请先填写有效的屁屁机服务器地址", Toast.LENGTH_LONG).show();
            return false;
        }
        if (!canNotify(activity)) {
            Toast.makeText(activity, "请先允许屁屁机发送通知", Toast.LENGTH_LONG).show();
            return false;
        }
        String sessionCookie = sessionCookie(activity, serverOrigin);
        if (sessionCookie == null) {
            Toast.makeText(activity, local ? "请先登录本机屁屁机" : "请先在屁屁机内登录服务器", Toast.LENGTH_LONG).show();
            return false;
        }
        String bindKey = bindingOrigin(activity);
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(activity);
            if (isEnabled(activity) && (!bindKey.equals(settings.getString("enabled_origin", ""))
                    || !CompatNotificationBinding.cookieDigest(sessionCookie).equals(settings.getString("click_cookie_digest", "")))) {
                clearMessages(activity);
            }
            boolean replacing = settings.contains("click_instance");
            settings.edit().putBoolean("enabled", true).putString("enabled_origin", bindKey)
                    .putLong("generation", settings.getLong("generation", 0) + 1)
                    .putString("click_key", CompatNotificationBinding.newKey()).putString("click_instance", CompatNotificationBinding.newInstance())
                    .putString("click_cookie_digest", CompatNotificationBinding.cookieDigest(sessionCookie))
                    .remove("resume_after_login").remove("resume_origin").remove("resume_cookie_digest")
                    .remove("cursor").putString("status", local ? "正在启动本机后台通知" : "正在建立后台连接").apply();
            if (replacing && Build.VERSION.SDK_INT >= 30) Api30.retireChatShortcuts(activity);
        }
        channels(activity);
        schedule(activity);
        startRealtime(activity);
        if (local) LocalNodeServer.wake(activity.getApplicationContext());
        return true;
    }

    public static void setVisible(Context context, boolean isVisible) {
        if (isVisible) migrateNotificationPrivacy(context);
        synchronized (STATE_LOCK) {
            visible = isVisible;
            if (!isVisible) feedUntil=0;
            // Returning to the app is not a read receipt. The verified page
            // requests reconciliation after its server state is available.
            if (isVisible && isEnabled(context)) prepareClickBinding(context);
        }
        if (isVisible) {
            if (isEnabled(context) && !PhoneNotificationsService.running) {
                onPageFinished(context);
                if (isEnabled(context)) {
                    schedule(context);
                }
            }
        } else if (isEnabled(context)) {
            schedule(context);startRealtime(context);
        }
    }

    // Android owns bubble preferences. Respect any explicit opt-out left by an older build.
    private static boolean bubblesEnabled(Context context) {
        return Build.VERSION.SDK_INT >= 30 && prefs(context).getBoolean("bubbles_enabled", true);
    }

    private static final class BubbleSession {
        final String roleId, bindKey, cookieDigest;
        final long generation;
        BubbleSession(Context context, String roleId) {
            this.roleId = roleId;
            bindKey = bindingOrigin(context);
            generation = currentGeneration(context);
            cookieDigest = CompatNotificationBinding.cookieDigest(sessionCookie(context, origin(context)));
        }
    }

    static void setBubbleVisible(Context context, String roleId, boolean isVisible) {
        synchronized (STATE_LOCK) {
            if (!isVisible) {
                VISIBLE_BUBBLES.remove(context);
                return;
            }
            if (!bubblesEnabled(context) || roleId == null || roleId.isEmpty() || !isEnabled(context)) return;
            VISIBLE_BUBBLES.put(context, new BubbleSession(context, roleId));
            try { Api30.suppressBubbleNotification(context, roleId); }
            catch (RuntimeException error) { android.util.Log.w("PipiNotifications", "无法收起对应会话的通知", error); }
        }
    }

    private static boolean bubbleVisible(Context context, String roleId) {
        if (VISIBLE_BUBBLES.isEmpty() || !bubblesEnabled(context) || !isEnabled(context) || FcmTransport.active(context)) return false;
        String bindKey = bindingOrigin(context);
        long generation = currentGeneration(context);
        String digest = CompatNotificationBinding.cookieDigest(sessionCookie(context, origin(context)));
        for (BubbleSession bubble : VISIBLE_BUBBLES.values()) {
            if (bubble.roleId.equals(roleId) && bubble.bindKey.equals(bindKey) && bubble.generation == generation
                    && !digest.isEmpty() && bubble.cookieDigest.equals(digest)) return true;
        }
        return false;
    }

    static boolean foregroundFeedHealthy(String server) {
        return foregroundFeedHealthy(null, server);
    }
    static boolean foregroundFeedHealthy(Context context, String server) {
        String current = context != null ? sessionCookie(context, server) : cookie(server);
        return visible && feedUntil != 0 && System.nanoTime() < feedUntil && server != null && !server.isEmpty() && server.equals(feedOrigin)
                && !feedScope.isEmpty() && feedCookie.equals(CompatNotificationBinding.cookieDigest(current));
    }
    static void setForegroundFeed(Context context,String server,String scope,boolean connected) {
        // A single chat window must not replace the main feed or consume another friend’s alert.
        if (context instanceof MainActivity && ((MainActivity) context).isBubbleHost()) return;
        if (server == null || server.isEmpty() || !server.equals(origin(context))) return;
        boolean wasHealthy = feedUntil != 0;
        feedOrigin=server;feedScope=scope;feedCookie=CompatNotificationBinding.cookieDigest(sessionCookie(context, server));
        feedUntil=connected && visible ? System.nanoTime()+45000000000L : 0;
        if (foregroundFeedHealthy(context, server)) {
            stopRealtime(context);
            if (isEnabled(context)) connectionStatus(context,AppMode.isLocal(context) ? "前台运行中；离开 App 后自动切换后台常驻" : "前台页面实时连接中；离开 App 后恢复后台连接");
        } else if (wasHealthy || !visible) resumeForegroundFallback(context);
    }
    static void resumeForegroundFallback(Context context) {
        if (isEnabled(context) && !foregroundFeedHealthy(context, origin(context)) && !PhoneNotificationsService.running) startRealtime(context);
    }

    public static void onServerChanged(Context context) {
        disable(context, "服务器已切换，请登录后重新开启后台通知");
    }

    public static void onPageFinished(Context context) {
        if (!isEnabled(context)) return;
        PhoneNotificationActionReceiver.schedule(context);
        String bindKey = bindingOrigin(context);
        String liveOrigin = origin(context);
        if (!bindKey.equals(prefs(context).getString("enabled_origin", ""))) disable(context, "模式或服务器已切换，请登录后重新开启后台通知");
        else if (liveOrigin.isEmpty()) return;
        else if (sessionCookie(context, liveOrigin) == null) authenticationExpired(context, liveOrigin, prefs(context).getLong("generation", 0), null, "登录已失效，重新登录后恢复后台通知");
    }

    static void authenticationExpired(Context context, String serverOrigin, long generation, String sentCookie, String reason) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            String bindKey = bindingOrigin(context);
            if (!isEnabled(context) || settings.getLong("generation", 0) != generation
                    || !serverOrigin.equals(origin(context)) || !bindKey.equals(settings.getString("enabled_origin", ""))
                    || !CompatNotificationBinding.cookieDigest(sentCookie).equals(CompatNotificationBinding.cookieDigest(sessionCookie(context, serverOrigin)))) return;
            boolean resume = isEnabled(context) && preference(context);
            String previousOrigin = prefs(context).getString("enabled_origin", bindKey);
            disable(context, reason);
            if (resume) prefs(context).edit().putBoolean("resume_after_login", true).putString("resume_origin", previousOrigin).putString("resume_cookie_digest", CompatNotificationBinding.cookieDigest(sentCookie)).apply();
        }
    }

    public static boolean resumeAfterLogin(Activity activity) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(activity);
            String serverOrigin = origin(activity);
            String bindKey = bindingOrigin(activity);
            String currentCookie = sessionCookie(activity, serverOrigin);
            if (!settings.getBoolean("resume_after_login", false) || !preference(activity)
                    || !bindKey.equals(settings.getString("resume_origin", ""))
                    || !allowedOrigin(serverOrigin) || currentCookie == null || !canNotify(activity)
                    || CompatNotificationBinding.cookieDigest(currentCookie).equals(settings.getString("resume_cookie_digest", ""))) return false;
            return setEnabled(activity, true);
        }
    }

    static void disable(Context context, String reason) {
        synchronized (STATE_LOCK) {
            PhoneNotificationActionReceiver.cancel(context);
            SharedPreferences settings = prefs(context);
            settings.edit().putBoolean("enabled", false).putString("status", reason)
                    .remove("last_check_at").remove("last_test_at")
                    .remove("resume_after_login").remove("resume_origin").remove("resume_cookie_digest")
                    .putLong("generation", settings.getLong("generation", 0) + 1)
                    .remove("cursor").remove("enabled_origin").remove("click_key").remove("click_instance").remove("click_cookie_digest").apply();
            context.getSystemService(JobScheduler.class).cancel(JOB_ID);
            context.getSystemService(JobScheduler.class).cancel(RECONNECT_JOB_ID);
            LocalWakeAlarm.cancel(context);
            context.getSystemService(NotificationManager.class).cancel(TEST_ID);
            stopRealtime(context);
            clearMessages(context);
            if (Build.VERSION.SDK_INT >= 30) Api30.retireChatShortcuts(context);
        }
        FcmTransport.disable(context);
    }

    static boolean active(Context context, String serverOrigin, long generation) {
        SharedPreferences settings = prefs(context);
        return settings.getBoolean("enabled", false) && settings.getLong("generation", 0) == generation
                && !FcmTransport.active(context)
                && serverOrigin != null && !serverOrigin.isEmpty()
                && serverOrigin.equals(origin(context))
                && bindingOrigin(context).equals(settings.getString("enabled_origin", ""));
    }

    static boolean canNotify(Context context) {
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED)
                && (Build.VERSION.SDK_INT < 24 || context.getSystemService(NotificationManager.class).areNotificationsEnabled());
    }

    static long lastCheck(Context context) { return prefs(context).getLong("last_check_at",0); }
    static long lastTest(Context context) { return prefs(context).getLong("last_test_at",0); }
    static String sendTest(Context context) {
        if(!isEnabled(context)||!canNotify(context))return "请先开启后台通知并允许系统通知";
        try {
            channels(context);
            NotificationManager manager=context.getSystemService(NotificationManager.class);
            NotificationChannel channel=manager.getNotificationChannel(MESSAGE_CHANNEL);
            if(channel==null||channel.getImportance()==NotificationManager.IMPORTANCE_NONE)return "请先在系统设置中打开好友新消息通知";
            Notification test=builder(context,MESSAGE_CHANNEL).setSmallIcon(R.drawable.ic_notification).setColor(chatAccent(context))
                    .setContentTitle(GENERIC_TITLE).setContentText("这是一条测试提醒")
                    .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).setTimeoutAfter(60000)
                    .setContentIntent(openApp(context,null)).build();
            manager.notify(TEST_ID,test);
            prefs(context).edit().putLong("last_test_at",System.currentTimeMillis()).apply();
            return "";
        } catch(RuntimeException error) { return "系统没有接受测试提醒，请检查通知设置"; }
    }

    static void connectionStatus(Context context, String text) {
        prefs(context).edit().putString("status", text).apply();
    }

    private static void schedule(Context context) {
        int networkType = AppMode.isLocal(context) ? JobInfo.NETWORK_TYPE_NONE : JobInfo.NETWORK_TYPE_ANY;
        JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(context, PhoneNotificationsJobService.class))
                .setRequiredNetworkType(networkType)
                .setPeriodic(15 * 60 * 1000L).setPersisted(true).build();
        if (context.getSystemService(JobScheduler.class).schedule(job) != JobScheduler.RESULT_SUCCESS) {
            connectionStatus(context, "系统暂未接受延迟检查；打开应用后可重新开启");
        }
    }

    static void scheduleReconnect(Context context, int seconds) {
        synchronized (STATE_LOCK) {
            if (!isEnabled(context)||FcmTransport.active(context)||foregroundFeedHealthy(context, origin(context))) return;
            int networkType = AppMode.isLocal(context) ? JobInfo.NETWORK_TYPE_NONE : JobInfo.NETWORK_TYPE_ANY;
            JobInfo job=new JobInfo.Builder(RECONNECT_JOB_ID,new ComponentName(context,PhoneNotificationsJobService.class))
                    .setRequiredNetworkType(networkType).setMinimumLatency(seconds*1000L)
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
            if(!active(context,server,generation)||!CompatNotificationBinding.cookieDigest(sentCookie).equals(CompatNotificationBinding.cookieDigest(sessionCookie(context,server)))||foregroundFeedHealthy(context, server))return;
            // An ordinary job is not itself an Android 12+ FGS exemption.
            // Only the user's explicit battery exemption permits this recovery.
            if(Build.VERSION.SDK_INT>=31&&!context.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName()))return;
            startRealtime(context);
        }
    }

    private static void startRealtime(Context context) {
        synchronized(STATE_LOCK) {
        if(!isEnabled(context)||FcmTransport.active(context)||foregroundFeedHealthy(context, origin(context))||pendingForegroundStarts>0)return;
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
            scheduleReconnect(context, 30);
        }
        }
    }

    static boolean realtimeStartPending() { synchronized(STATE_LOCK) { return pendingForegroundStarts>0; } }
    static void realtimeStarted(Intent intent) { synchronized(STATE_LOCK) { if(intent!=null && intent.getBooleanExtra(FOREGROUND_START,false) && pendingForegroundStarts>0)pendingForegroundStarts--; } }
    static boolean realtimeWanted(Context context) {
        return isEnabled(context)&&!FcmTransport.active(context)&&!foregroundFeedHealthy(context, origin(context));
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
        connection.setDescription("显示用户主动开启的后台保活连接，可随时停止");
        connection.setShowBadge(false);
        NotificationChannel messages = new NotificationChannel(MESSAGE_CHANNEL, "好友新消息", NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription("好友新消息通知，支持顶部横幅、多条预览和快捷回复");
        messages.setLockscreenVisibility(lockscreenDetailEnabled(context) ? Notification.VISIBILITY_PUBLIC : Notification.VISIBILITY_PRIVATE);
        if (manager.getNotificationChannel(MESSAGE_CHANNEL) == null) {
            messages.setSound(android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_NOTIFICATION),
                    new android.media.AudioAttributes.Builder().setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION).build());
            messages.enableVibration(true);
        }
        manager.createNotificationChannel(connection);
        manager.createNotificationChannel(messages);
    }

    static void useFcm(Context context, String cursor) {
        synchronized(STATE_LOCK){
            SharedPreferences settings=prefs(context);
            settings.edit().putString("cursor",cursor).putString("status","FCM 系统推送已注册")
                    .putLong("generation",settings.getLong("generation",0)+1).apply();
            schedule(context);
            cancelReconnect(context);
            stopRealtime(context);
        }
    }

    static void resumeCompatible(Context context) {
        if(isEnabled(context)){schedule(context);startRealtime(context);}
    }

    static Notification.Builder builder(Context context, String channel) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(context, channel) : new Notification.Builder(context);
    }

    private static Intent signedIntent(Context context, Class<?> target, String action, String roleId, String kind) {
        prepareClickBinding(context);
        SharedPreferences settings = prefs(context);
        String bindKey = bindingOrigin(context);
        String instance = settings.getString("click_instance", ""), key = settings.getString("click_key", "");
        long generation = settings.getLong("generation", 0);
        Intent intent = new Intent(context, target).putExtra("notificationOrigin", bindKey);
        if (action != null) intent.setAction(action);
        if (roleId != null) {
            intent.putExtra("roleId", roleId).putExtra("notificationInstance", instance);
            if (!key.isEmpty()) intent.putExtra("notificationProof", CompatNotificationBinding.sign(key, instance, generation,
                    bindKey, settings.getString("click_cookie_digest", ""), roleId));
        }
        // Include the enabled instance in PendingIntent identity: updating a new
        // notification must never revive a handle issued before disable/relogin.
        intent.setData(Uri.parse(CompatNotificationBinding.identity(instance, generation) + kind + "/" + Uri.encode(roleId == null ? "connection" : roleId)));
        return intent;
    }

    static PendingIntent openApp(Context context, String roleId) {
        synchronized (STATE_LOCK) {
            Intent intent = signedIntent(context, MainActivity.class, null, roleId, "open")
                    .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
    }

    private static PendingIntent bubbleIntent(Context context, String roleId) {
        synchronized (STATE_LOCK) {
            Intent intent = signedIntent(context, ChatBubbleActivity.class, Intent.ACTION_VIEW, roleId, "bubble");
            int mutability = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | mutability);
        }
    }

    private static String actionProof(SharedPreferences settings, String action, String roleId, String messageId) {
        return CompatNotificationBinding.sign(settings.getString("click_key", ""),
                settings.getString("click_instance", "") + ":action:" + action,
                settings.getLong("generation", 0), settings.getString("enabled_origin", ""),
                settings.getString("click_cookie_digest", ""), roleId.length() + ":" + roleId + messageId);
    }

    static Intent signedActionIntent(Context context, String action, String roleId, String messageId) {
        // Keep previously issued PendingIntents tied to the message the user
        // actually saw, even when FLAG_UPDATE_CURRENT is used for a later one.
        String kind = PhoneNotificationActionReceiver.ACTION_QUICK_REPLY.equals(action) ? "reply" : "read";
        return signedIntent(context, PhoneNotificationActionReceiver.class, action, roleId, kind + "/" + Uri.encode(messageId))
                .putExtra(THROUGH_MESSAGE, messageId)
                .putExtra("notificationActionProof", actionProof(prefs(context), action, roleId, messageId));
    }

    private static PendingIntent quickReplyIntent(Context context, String roleId, String messageId) {
        synchronized (STATE_LOCK) {
            Intent intent = signedActionIntent(context, PhoneNotificationActionReceiver.ACTION_QUICK_REPLY, roleId, messageId);
            int mutability = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
            return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | mutability);
        }
    }

    private static PendingIntent markReadIntent(Context context, String roleId, String messageId) {
        synchronized (STATE_LOCK) {
            Intent intent = signedActionIntent(context, PhoneNotificationActionReceiver.ACTION_MARK_READ, roleId, messageId);
            return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
    }

    private static void prepareClickBinding(Context context) {
        if (!isEnabled(context)) return;
        SharedPreferences settings = prefs(context);
        String digest = CompatNotificationBinding.cookieDigest(sessionCookie(context, origin(context)));
        if (digest.isEmpty()) return;
        if (!digest.equals(settings.getString("click_cookie_digest", ""))) {
            clearMessages(context);
            settings.edit().remove("cursor").apply();
        }
        if (settings.getString("click_key", "").isEmpty() || settings.getString("click_instance", "").isEmpty()
                || !digest.equals(settings.getString("click_cookie_digest", ""))) {
            // Also migrates an already-enabled older APK without requiring its
            // user to toggle notifications. Unsigned old intents remain invalid.
            settings.edit().putString("click_key", CompatNotificationBinding.newKey())
                    .putString("click_instance", CompatNotificationBinding.newInstance()).putString("click_cookie_digest", digest).apply();
            if (Build.VERSION.SDK_INT >= 30) Api30.retireChatShortcuts(context);
        }
    }

    static boolean acceptIntent(Context context, Intent intent) {
        synchronized (STATE_LOCK) {
            SharedPreferences settings = prefs(context);
            if (!CompatNotificationBinding.matches(isEnabled(context) && !FcmTransport.active(context), bindingOrigin(context),
                    settings.getString("enabled_origin", ""), settings.getLong("generation", 0),
                    settings.getString("click_instance", ""), settings.getString("click_key", ""),
                    settings.getString("click_cookie_digest", ""), CompatNotificationBinding.cookieDigest(sessionCookie(context, origin(context))),
                    intent.getStringExtra("roleId"), intent.getStringExtra("notificationOrigin"),
                    intent.getStringExtra("notificationInstance"), intent.getStringExtra("notificationProof"))) return false;
            String action = intent.getAction();
            if (!PhoneNotificationActionReceiver.ACTION_QUICK_REPLY.equals(action)
                    && !PhoneNotificationActionReceiver.ACTION_MARK_READ.equals(action)) return true;
            String messageId = intent.getStringExtra(THROUGH_MESSAGE);
            String proof = intent.getStringExtra("notificationActionProof");
            return messageId != null && !messageId.isEmpty() && messageId.length() <= 100
                    && proof != null && proof.length() == 64 && java.security.MessageDigest.isEqual(
                            proof.getBytes(StandardCharsets.UTF_8),
                            actionProof(settings, action, intent.getStringExtra("roleId"), messageId).getBytes(StandardCharsets.UTF_8));
        }
    }

    static long currentGeneration(Context context) {
        return prefs(context).getLong("generation", 0);
    }

    static void revokeAlerts(Context context) {
        synchronized (STATE_LOCK) {
            VISIBLE_BUBBLES.clear();
            clearMessages(context);
        }
    }

    static void clearMessages(Context context) {
        synchronized (STATE_LOCK) {
            RECENT_HISTORY.clear();
            RECENT_ROLE_META.clear();
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            for (StatusBarNotification notification : manager.getActiveNotifications()) {
                if (notification.getTag() != null && notification.getTag().startsWith("chat:")) {
                    manager.cancel(notification.getTag(), notification.getId());
                }
            }
            manager.cancel(SUMMARY_ID);
        }
    }

    static void dismissRoleNotification(Context context, String roleId, String throughMessageId) {
        synchronized (STATE_LOCK) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager == null) return;
            String tag = "chat:" + roleId;
            for (StatusBarNotification item : manager.getActiveNotifications()) {
                if (!tag.equals(item.getTag()) || item.getNotification().extras == null
                        || !throughMessageId.equals(item.getNotification().extras.getCharSequence(THROUGH_MESSAGE))) continue;
                if (bubbleVisible(context, roleId)) return;
                RECENT_HISTORY.remove(roleId);
                RECENT_ROLE_META.remove(roleId);
                manager.cancel(tag, item.getId());
                updateGroupSummary(context, manager, null, false);
                return;
            }
        }
    }

    static HttpURLConnection connect(String serverOrigin, String path, String sessionCookie, String accept) throws IOException {
        HttpURLConnection connection = TrustedOrigin.parse(serverOrigin).open(path);
        connection.setConnectTimeout(10000);
        connection.setReadTimeout(75000);
        connection.setRequestProperty("Cookie", sessionCookie);
        String gate = LocalNodeServer.gate(serverOrigin);
        if (gate != null) connection.setRequestProperty("X-Pipi-Local-Gate", gate);
        connection.setRequestProperty("Accept", accept);
        return connection;
    }

    static final class AuthenticationExpired extends IOException {}
    static final class RateLimited extends IOException {
        final int retryAfterSeconds;
        RateLimited(int retryAfterSeconds) {
            super("HTTP 429");
            this.retryAfterSeconds = retryAfterSeconds;
        }
    }

    static int parseRetryAfter(HttpURLConnection connection, int fallback) {
        String header = connection.getHeaderField("Retry-After");
        if (header == null) return fallback;
        try {
            int parsed = Integer.parseInt(header.trim());
            return Math.max(1, Math.min(300, parsed));
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    static void saveSessionCookie(Context context, HttpURLConnection connection, String serverOrigin, String sentCookie, long generation) {
        synchronized (STATE_LOCK) {
            if (!active(context, serverOrigin, generation) || !CompatNotificationBinding.cookieDigest(sentCookie).equals(CompatNotificationBinding.cookieDigest(sessionCookie(context, serverOrigin)))) return;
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

    private static JSONObject readSnapshot(Context context, String serverOrigin, String sessionCookie, long generation, String path) throws IOException, JSONException {
        for (int attempt = 0; attempt < 2; attempt++) {
            HttpURLConnection connection = connect(serverOrigin, path, sessionCookie, "application/json");
            connection.setReadTimeout(10000);
            connection.setRequestProperty("Connection", "close");
            boolean readingBody = false;
            try {
                int code = connection.getResponseCode();
                if (code == 401) throw new AuthenticationExpired();
                if (code == 429) throw new RateLimited(parseRetryAfter(connection, 15));
                if (code != 200) throw new IOException("HTTP " + code);
                saveSessionCookie(context, connection, serverOrigin, sessionCookie, generation);
                readingBody = true;
                try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        if (output.size() + count > 1024 * 1024) throw new IOException("通知响应过大");
                        output.write(buffer, 0, count);
                    }
                    return new JSONObject(output.toString("UTF-8"));
                }
            } catch (IOException error) {
                if (attempt == 0 && !readingBody && (error instanceof java.io.EOFException || error instanceof java.net.SocketException)) continue;
                throw error;
            } finally {
                connection.disconnect();
            }
        }
        throw new IOException("读取通知失败");
    }

    private static Map<String, JSONObject> conversations(JSONObject result) throws JSONException {
        JSONArray roles = result.getJSONArray("conversations");
        Map<String, JSONObject> conversations = new HashMap<>();
        for (int i = 0; i < roles.length(); i++) {
            JSONObject role = roles.getJSONObject(i);
            role.getBoolean("muted"); role.getInt("unread");
            conversations.put(role.getString("id"), role);
        }
        return conversations;
    }

    private static LinkedHashSet<String> unreadIds(JSONObject role) throws JSONException {
        JSONArray ids = role.optJSONArray("unreadIds");
        if (ids == null) return null; // Legacy server.
        LinkedHashSet<String> result = new LinkedHashSet<>();
        for (int i=0;i<ids.length();i++) result.add(ids.getString(i));
        return result;
    }

    // A stale stack must not show a read or recalled preview. Use a generic,
    // silent child of the existing group until a fresh delivery replaces it.
    private static void quietCard(Context context, NotificationManager manager, String roleId, JSONObject role) {
        Notification card = builder(context,MESSAGE_CHANNEL)
                .setSmallIcon(R.drawable.ic_notification).setColor(chatAccent(context))
                .setGroup(CHAT_GROUP).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY)
                .setOnlyAlertOnce(true).setShowWhen(false)
                .setContentTitle(GENERIC_TITLE).setContentText(GENERIC_TEXT)
                .setNumber(role.optInt("unread",1)).setVisibility(Notification.VISIBILITY_PRIVATE)
                .setContentIntent(openApp(context,roleId)).setAutoCancel(false).build();
        manager.notify("chat:"+roleId,1,card);
    }

    // Must hold STATE_LOCK. A foreground check can overlap a newer delivery.
    // Never dismiss a replacement posted while its request was in flight.
    private static boolean removeReadNotifications(Context context, NotificationManager manager,
            Map<String, JSONObject> conversations, Map<String, Long> before,
            Map<String, List<JSONObject>> replacements, String serverOrigin, String sessionCookie) throws JSONException {
        if (Build.VERSION.SDK_INT >= 30) Api30.reconcileChatShortcuts(context, conversations);
        boolean changed = false;
        for (StatusBarNotification item : manager.getActiveNotifications()) {
            String tag = item.getTag();
            if (tag == null || !tag.startsWith("chat:")) continue;
            if (before != null && !Long.valueOf(item.getPostTime()).equals(before.get(tag))) continue;
            String roleId = tag.substring(5);
            JSONObject role = conversations.get(roleId);
            // Android closes a bubble when its underlying notification is cancelled.
            // Explicit mute, deletion or session invalidation still wins.
            if (role != null && !role.getBoolean("muted") && bubbleVisible(context, roleId)) continue;
            if (role != null && !role.getBoolean("muted") && role.getInt("unread") > 0) {
                // New deliveries below replace their old card directly.
                if (replacements != null && (replacements.containsKey(roleId) || role.has("quietThrough"))) continue;
                LinkedHashSet<String> ids = unreadIds(role);
                if (ids == null || FcmTransport.active(context)) continue;
                Notification posted = item.getNotification();
                CharSequence through=posted.extras.getCharSequence(THROUGH_MESSAGE);
                CharSequence serialized=posted.extras.getCharSequence(STACK_IDS);
                boolean stale=through!=null && !ids.contains(through.toString());
                if (serialized!=null) {
                    JSONArray previous=new JSONArray(serialized.toString());
                    for(int i=0;i<previous.length();i++) if(!ids.contains(previous.getString(i))) stale=true;
                }
                if (stale) {
                    List<PhoneNotificationStyle.MessageItem> history=RECENT_HISTORY.get(roleId);
                    if(history!=null)history.removeIf(row->!ids.contains(row.id));
                    if(history!=null&&!history.isEmpty()&&previewEnabled(context)){
                        int accent=chatAccent(context);
                        boolean names=nameEnabled(context);
                        RoleMeta cachedMeta=names?RECENT_ROLE_META.get(roleId):null;
                        String serverName=names?role.optString("name",""):"";
                        String name=names?(!serverName.isEmpty()?serverName:(cachedMeta!=null&&!cachedMeta.name.isEmpty()?cachedMeta.name:GENERIC_TITLE)):GENERIC_TITLE;
                        Bitmap tile=null;
                        if(names){
                            String avatarPath=role.optString("avatar","");
                            if(avatarPath.isEmpty()&&cachedMeta!=null)avatarPath=cachedMeta.avatar;
                            try {
                                tile=PhoneNotificationAvatar.read(context,serverOrigin,sessionCookie,avatarPath);
                            } catch (IOException error) {
                                android.util.Log.w("PipiNotifications", "本地通知头像暂不可用", error);
                            }
                            if(tile==null)tile=PhoneNotificationAvatar.fallback(name,accent);
                        }else{
                            tile=PhoneNotificationAvatar.anonymous(context,accent);
                        }
                        Bitmap avatar=PhoneNotificationAvatar.circular(tile);
                        Notification.Builder card=builder(context,MESSAGE_CHANNEL).setGroup(CHAT_GROUP)
                                .setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY).setOnlyAlertOnce(true)
                                .setSmallIcon(R.drawable.ic_notification).setColor(accent).setCategory(Notification.CATEGORY_MESSAGE)
                                .setContentIntent(openApp(context,roleId)).setNumber(role.getInt("unread"));
                        Notification safe=builder(context,MESSAGE_CHANNEL).setSmallIcon(R.drawable.ic_notification)
                                .setContentTitle(GENERIC_TITLE).setContentText(GENERIC_TEXT).build();
                        PhoneNotificationStyle.apply(card,safe,name,role.getInt("unread"),new ArrayList<>(history),avatar,lockscreenDetailEnabled(context));
                        String latest=history.get(history.size()-1).id;
                        if (names || previewEnabled(context)) {
                            addQuickActions(context,card,roleId,latest);
                            if (Build.VERSION.SDK_INT >= 30) {
                                Api30.applyConversation(context, card, roleId, name, avatar, PhoneNotificationAvatar.adaptive(tile, accent),
                                        signedIntent(context, MainActivity.class, Intent.ACTION_VIEW, roleId, "shortcut")
                                                .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
                            }
                        }
                        Notification replacement=card.build();
                        replacement.extras.putCharSequence(THROUGH_MESSAGE,latest);
                        JSONArray remaining=new JSONArray();
                        for(PhoneNotificationStyle.MessageItem row:history)remaining.put(row.id);
                        replacement.extras.putCharSequence(STACK_IDS,remaining.toString());
                        manager.notify(tag,item.getId(),replacement);
                    }else quietCard(context,manager,roleId,role);
                    changed=true;
                }
                continue;
            }
            RECENT_ROLE_META.remove(roleId);
            RECENT_HISTORY.remove(roleId);
            manager.cancel(tag, item.getId());
            changed = true;
        }
        return changed;
    }

    private static boolean sameAccount(Context context, String server, String digest, long generation) {
        return isEnabled(context) && generation == currentGeneration(context) && server.equals(origin(context))
                && bindingOrigin(context).equals(prefs(context).getString("enabled_origin", ""))
                && !digest.isEmpty() && digest.equals(CompatNotificationBinding.cookieDigest(sessionCookie(context, server)));
    }

    // A healthy foreground page suppresses background sync. Its state changes
    // only ask us to check: cached or optimistic UI cannot mark chats read.
    // A cursorless GET retrieves counts without consuming pending messages.
    static void reconcilePosted(Context context, String server, String digest, long generation) throws IOException, JSONException {
        String session = sessionCookie(context, server);
        if (!sameAccount(context, server, digest, generation) || !digest.equals(CompatNotificationBinding.cookieDigest(session))) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        Map<String, Long> before = new HashMap<>();
        for (StatusBarNotification item : manager.getActiveNotifications()) {
            String tag = item.getTag();
            if (tag != null && tag.startsWith("chat:")) before.put(tag, item.getPostTime());
        }
        if (before.isEmpty() && !prefs(context).getBoolean("published_chat_shortcuts", false)) return;
        JSONObject result = readSnapshot(context, server, session, generation, "/api/android/notifications?name=0&stack=1");
        Map<String, JSONObject> roles = conversations(result);
        synchronized (STATE_LOCK) {
            if (!sameAccount(context, server, digest, generation)) return;
            if (removeReadNotifications(context, manager, roles, before, null, server, session) && !FcmTransport.active(context)) {
                boolean details = (nameEnabled(context) || previewEnabled(context)) && lockscreenDetailEnabled(context);
                updateGroupSummary(context, manager, roles, details);
            }
        }
    }

    /** FGS and scheduled jobs share the cursor and the same serialization lock. */
    static long sync(Context context, String serverOrigin, long generation, RunningCheck stillRunning) throws IOException, JSONException {
        synchronized (SYNC_LOCK) {
            if (!stillRunning.isRunning() || !active(context, serverOrigin, generation)) return -1;
            migrateNotificationPrivacy(context);
            if (foregroundFeedHealthy(context, serverOrigin)) return -1;
            if (!canNotify(context)) throw new SecurityException("通知权限未开启");
            String sessionCookie = sessionCookie(context, serverOrigin);
            if (sessionCookie == null) throw new AuthenticationExpired();
            String cursor = prefs(context).getString("cursor", "");
            boolean preview = previewEnabled(context);
            boolean showName = nameEnabled(context);
            String path = "/api/android/notifications?name=" + (showName ? "1" : "0")
                    + (preview ? "&preview=1" : "") + "&stack=1" + (cursor.isEmpty() ? "" : "&cursor=" + Uri.encode(cursor));
            JSONObject result = readSnapshot(context, serverOrigin, sessionCookie, generation, path);
            long revision = result.getLong("revision");
            String nextCursor = result.getString("cursor");
            JSONArray messages = result.getJSONArray("messages");
            Map<String, JSONObject> conversations = conversations(result);
            Map<String, List<JSONObject>> grouped = groupedMessages(messages, null);
            int accent = chatAccent(context);
            Map<String, Bitmap> avatars = new HashMap<>();
            if (showName && !visible) {
                for (String id : grouped.keySet()) {
                    JSONObject role = conversations.get(id);
                    if (role == null || role.getBoolean("muted")) continue;
                    Bitmap avatar = null;
                    try {
                        avatar = PhoneNotificationAvatar.read(context, serverOrigin, sessionCookie, role.optString("avatar", ""));
                    } catch (IOException error) {
                        android.util.Log.w("PipiNotifications", "本地通知头像暂不可用", error);
                    }
                    if (avatar == null) avatar = PhoneNotificationAvatar.fallback(role.optString("name", ""), accent);
                    if (avatar != null) avatars.put(id, avatar);
                }
            }
            synchronized (STATE_LOCK) {
            if (!stillRunning.isRunning() || !active(context, serverOrigin, generation) || !CompatNotificationBinding.cookieDigest(sessionCookie).equals(CompatNotificationBinding.cookieDigest(sessionCookie(context, serverOrigin)))) return -1;
            if (foregroundFeedHealthy(context, serverOrigin)) return -1;
            String currentCursor = prefs(context).getString("cursor", "");
            if (!currentCursor.equals(cursor)) grouped = groupedMessages(messages, currentCursor.isEmpty() ? null : decodeCursor(currentCursor));
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            boolean removed = removeReadNotifications(context, manager, conversations, null,
                    visible || !currentCursor.equals(cursor) ? null : grouped, serverOrigin, sessionCookie);
            boolean lockscreenPublic = (preview || showName) && lockscreenDetailEnabled(context);
            if (!visible) {
                for (Map.Entry<String, JSONObject> entry : conversations.entrySet()) {
                    JSONObject role = entry.getValue();
                    if (currentCursor.equals(cursor) && !grouped.containsKey(entry.getKey())
                            && !role.getBoolean("muted") && role.getInt("unread")>0 && role.has("quietThrough")
                            && !bubbleVisible(context,entry.getKey())) {
                        RECENT_HISTORY.remove(entry.getKey());
                        RECENT_ROLE_META.remove(entry.getKey());
                        quietCard(context,manager,entry.getKey(),role);
                    }
                }
                for (Map.Entry<String, List<JSONObject>> entry : grouped.entrySet()) {
                    String roleId = entry.getKey();
                    JSONObject role = conversations.get(roleId);
                    if (role == null || role.getBoolean("muted") || role.getInt("unread") <= 0) continue;
                    List<JSONObject> batch = entry.getValue();
                    if (batch.isEmpty()) continue;
                    // An older server may still return the name and avatar when name=0.
                    String roleName = showName ? role.optString("name", GENERIC_TITLE) : GENERIC_TITLE;
                    if (showName) RECENT_ROLE_META.put(roleId, new RoleMeta(roleName, role.optString("avatar", "")));
                    int unread = role.getInt("unread");
                    long latestAt = batch.get(batch.size() - 1).getLong("createdAt");

                    List<PhoneNotificationStyle.MessageItem> stacked = RECENT_HISTORY.get(roleId);
                    if (stacked == null) {
                        stacked = new ArrayList<>();
                        RECENT_HISTORY.put(roleId, stacked);
                    }
                    if (preview) {
                        LinkedHashSet<String> currentIds=unreadIds(role);
                        if(currentIds!=null)stacked.removeIf(previous->!currentIds.contains(previous.id));
                        for (JSONObject message : batch) {
                            String id=message.getString("id");
                            if(currentIds!=null&&!currentIds.contains(id))continue;
                            stacked.removeIf(previous->previous.id.equals(id));
                            Object value = message.opt("preview");
                            String text = value instanceof String && ((String) value).length() <= 160 ? (String) value : null;
                            stacked.add(new PhoneNotificationStyle.MessageItem(
                                    text != null && !text.isEmpty() ? text : GENERIC_TEXT, message.getLong("createdAt"),id));
                        }
                        // Another device can read the earlier part of the thread
                        // before this delivery. Never retain more than is unread.
                        int excess = stacked.size() - Math.min(MAX_STACKED_MESSAGES, unread);
                        if (excess > 0) stacked.subList(0, excess).clear();
                    } else {
                        stacked.clear();
                    }
                    List<PhoneNotificationStyle.MessageItem> renderItems = stacked.isEmpty()
                            ? Collections.singletonList(new PhoneNotificationStyle.MessageItem(GENERIC_TEXT, latestAt))
                            : new ArrayList<>(stacked);

                    Bitmap tile = showName ? avatars.get(roleId) : PhoneNotificationAvatar.anonymous(context, accent);
                    Bitmap avatar = PhoneNotificationAvatar.circular(tile);
                    Notification publicVersion = builder(context, MESSAGE_CHANNEL)
                            .setSmallIcon(R.drawable.ic_notification).setColor(accent)
                            .setContentTitle(GENERIC_TITLE).setContentText(GENERIC_TEXT).build();
                    Notification.Builder notification = builder(context, MESSAGE_CHANNEL)
                            .setGroup(CHAT_GROUP)
                            .setSmallIcon(R.drawable.ic_notification).setColor(accent)
                            .setContentTitle(roleName)
                            .setContentText(GENERIC_TEXT)
                            .setNumber(unread).setCategory(Notification.CATEGORY_MESSAGE)
                            .setContentIntent(openApp(context, roleId)).setAutoCancel(false)
                            .setWhen(latestAt).setShowWhen(true);
                    PhoneNotificationStyle.apply(notification, publicVersion, roleName, unread, renderItems, avatar, lockscreenPublic);
                    String throughMessageId = batch.get(batch.size() - 1).getString("id");
                    if (showName || preview) {
                        addQuickActions(context, notification, roleId, throughMessageId);
                        if (Build.VERSION.SDK_INT >= 30) {
                            Api30.applyConversation(context, notification, roleId, roleName, avatar, PhoneNotificationAvatar.adaptive(tile, accent),
                                    signedIntent(context, MainActivity.class, Intent.ACTION_VIEW, roleId, "shortcut")
                                            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
                        }
                    }
                    if (Build.VERSION.SDK_INT < 26) notification.setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH);
                    // A foreground batch records its latest ID. Older siblings
                    // in the same notification may not trigger a second alert.
                    boolean freshAlert=AlertWindow.system(throughMessageId);
                    for(JSONObject message:batch)AlertWindow.system(message.getString("id"));
                    if(!freshAlert) notification.setOnlyAlertOnce(true).setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
                    Notification built = notification.build();
                    built.extras.putCharSequence(THROUGH_MESSAGE, throughMessageId);
                    JSONArray displayed=new JSONArray();
                    for(PhoneNotificationStyle.MessageItem row:stacked)displayed.put(row.id);
                    built.extras.putCharSequence(STACK_IDS,displayed.toString());
                    manager.notify("chat:" + roleId, 1, built);
                }
            }
            if (removed || !visible) updateGroupSummary(context, manager, conversations, lockscreenPublic);
            JSONObject next = decodeCursor(nextCursor);
            SharedPreferences.Editor progress = prefs(context).edit().putLong("last_check_at", System.currentTimeMillis());
            if (!visible || grouped.isEmpty()) progress.putString("cursor", mergeCursor(currentCursor, next.getLong("at"), next.getJSONArray("ids")));
            progress.apply();
            return revision;
            }
        }
    }

    private static void addQuickActions(Context context, Notification.Builder builder, String roleId, String messageId) {
        if (Build.VERSION.SDK_INT < 24) return;
        RemoteInput remoteInput = new RemoteInput.Builder(PhoneNotificationActionReceiver.KEY_REPLY_TEXT)
                .setLabel("回复消息…")
                .build();
        Notification.Action.Builder replyAction = new Notification.Action.Builder(
                null, "回复", quickReplyIntent(context, roleId, messageId))
                .addRemoteInput(remoteInput)
                .setAllowGeneratedReplies(true);
        Notification.Action.Builder markReadAction = new Notification.Action.Builder(
                null, "标为已读", markReadIntent(context, roleId, messageId));
        if (Build.VERSION.SDK_INT >= 28) {
            Api28Actions.markSemantic(replyAction, markReadAction);
        }
        builder.addAction(replyAction.build());
        builder.addAction(markReadAction.build());
    }

    private static void updateGroupSummary(Context context, NotificationManager manager, Map<String, JSONObject> conversations, boolean lockscreenPublic) {
        if (Build.VERSION.SDK_INT < 24 || manager == null) return;
        List<StatusBarNotification> activeChats = new ArrayList<>();
        CharSequence previous=null;
        for (StatusBarNotification item : manager.getActiveNotifications()) {
            if (item.getTag() != null && item.getTag().startsWith("chat:")) activeChats.add(item);
            else if (item.getId()==SUMMARY_ID) previous=item.getNotification().extras.getCharSequence(SUMMARY_CONTENT);
        }
        if (activeChats.isEmpty()) {
            manager.cancel(SUMMARY_ID);
            return;
        }
        // Cancelling a summary clears its children on Android. Keep it until the last
        // chat is gone, but never create one for a single, ungrouped conversation.
        if (activeChats.size() == 1 && previous == null) return;
        boolean showName = nameEnabled(context);
        activeChats.sort(Comparator.comparing(StatusBarNotification::getTag));
        JSONArray summaryState=new JSONArray().put(showName).put(lockscreenPublic);
        int totalUnread = 0, namedRows = 0;
        Notification.InboxStyle inbox = new Notification.InboxStyle();
        for (StatusBarNotification item : activeChats) {
            String roleId = item.getTag().substring(5);
            JSONObject role = conversations == null ? null : conversations.get(roleId);
            int unread = role != null ? Math.max(1, role.optInt("unread", 1)) : Math.max(1, item.getNotification().number);
            totalUnread += unread;
            summaryState.put(roleId).put(unread);
            // Never replay old Notification extras, which may contain revoked previews.
            if (showName && item.getNotification().extras.getCharSequence(THROUGH_MESSAGE) != null) {
                String lineName = role != null ? role.optString("name", "") : "";
                if (lineName.isEmpty()) {
                    RoleMeta cachedMeta = RECENT_ROLE_META.get(roleId);
                    if (cachedMeta != null) lineName = cachedMeta.name;
                }
                if (!lineName.isEmpty()) {
                    inbox.addLine(lineName + "：" + unread + " 条新消息");
                    summaryState.put(lineName);
                    namedRows++;
                }
            }
        }
        String fingerprint=summaryState.toString();
        if(fingerprint.equals(previous))return;
        String summaryText = showName ? "共 " + activeChats.size() + " 位好友发来 " + totalUnread + " 条新消息" : GENERIC_TEXT;
        inbox.setBigContentTitle(GENERIC_TITLE).setSummaryText(summaryText);
        Notification publicVersion = builder(context, MESSAGE_CHANNEL)
                .setSmallIcon(R.drawable.ic_notification).setColor(chatAccent(context))
                .setContentTitle(GENERIC_TITLE).setContentText(GENERIC_TEXT).build();
        Notification.Builder summary = builder(context, MESSAGE_CHANNEL)
                .setSmallIcon(R.drawable.ic_notification).setColor(chatAccent(context))
                .setContentTitle(GENERIC_TITLE).setContentText(summaryText)
                .setGroup(CHAT_GROUP).setGroupSummary(true)
                .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
                .setOnlyAlertOnce(true).setAutoCancel(false)
                .setContentIntent(openApp(context, null));
        if (namedRows > 0) summary.setStyle(inbox);
        if (lockscreenPublic) summary.setVisibility(Notification.VISIBILITY_PUBLIC);
        else summary.setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion);
        Notification result=summary.build();
        result.extras.putCharSequence(SUMMARY_CONTENT,fingerprint);
        manager.notify(SUMMARY_ID, result);
    }

    private static final class Api28Actions {
        static void markSemantic(Notification.Action.Builder reply, Notification.Action.Builder markRead) {
            reply.setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY);
            markRead.setSemanticAction(Notification.Action.SEMANTIC_ACTION_MARK_AS_READ);
        }
    }

    @android.annotation.TargetApi(30)
    private static final class Api30 {
        // ShortcutManager can block on launcher I/O. Clean only chat shortcuts,
        // never the independent server-settings shortcut. Retry after unlock.
        private static boolean cleanupRunning;
        private static String availablePrefix = "";
        private static java.util.Set<String> availableIds = Collections.emptySet();

        // Called with STATE_LOCK held and a server-confirmed conversation list.
        // A deleted/blocked contact may no longer have a notification in the tray.
        static void reconcileChatShortcuts(Context context, Map<String, JSONObject> roles) throws JSONException {
            String prefix = shortcutPrefix(context);
            java.util.Set<String> next = new LinkedHashSet<>();
            for (Map.Entry<String, JSONObject> entry : roles.entrySet())
                if (!entry.getValue().getBoolean("muted")) next.add(prefix + entry.getKey());
            if (prefix.equals(availablePrefix) && next.equals(availableIds)) return;
            availablePrefix = prefix;
            availableIds = next;
            if (prefs(context).getBoolean("published_chat_shortcuts", false)) retireChatShortcuts(context);
        }

        private static boolean retain(Context context, String id) {
            synchronized (STATE_LOCK) {
                String prefix = shortcutPrefix(context);
                return id.startsWith(prefix) && (!prefix.equals(availablePrefix) || availableIds.contains(id));
            }
        }

        static void retireChatShortcuts(Context context) {
            Context app = context.getApplicationContext();
            synchronized (STATE_LOCK) {
                prefs(app).edit().putBoolean("retire_chat_shortcuts", true).apply();
                if (cleanupRunning) return;
                cleanupRunning = true;
            }
            new Thread(() -> {
                boolean done = false;
                String version;
                java.util.Set<String> checkedIds;
                synchronized (STATE_LOCK) {
                    version = shortcutPrefix(app);
                    checkedIds = availableIds;
                }
                try {
                    ShortcutManager manager = app.getSystemService(ShortcutManager.class);
                    if (manager == null) return;
                    List<String> ids = new ArrayList<>();
                    List<ShortcutInfo> pinned = new ArrayList<>();
                    for (ShortcutInfo info : manager.getShortcuts(ShortcutManager.FLAG_MATCH_DYNAMIC |
                            ShortcutManager.FLAG_MATCH_PINNED | ShortcutManager.FLAG_MATCH_CACHED)) {
                        String id = info.getId();
                        if (!id.startsWith("chat:") || retain(app, id)) continue;
                        ids.add(id);
                        if (info.isPinned()) {
                            pinned.add(new ShortcutInfo.Builder(app, id).setShortLabel(GENERIC_TITLE)
                                    .setIcon(Icon.createWithResource(app, R.drawable.ic_notification))
                                    .setPerson(new Person.Builder().setName(GENERIC_TITLE).build()).build());
                        }
                    }
                    done = pinned.isEmpty() || manager.updateShortcuts(pinned);
                    if (!ids.isEmpty()) {
                        manager.removeDynamicShortcuts(ids);
                        manager.removeLongLivedShortcuts(ids);
                    }
                } catch (RuntimeException error) {
                    done = false;
                    android.util.Log.w("PipiNotifications", "清理旧对话快捷方式时系统暂不可用", error);
                } finally {
                    synchronized (STATE_LOCK) {
                        cleanupRunning = false;
                        if (!version.equals(shortcutPrefix(app)) || checkedIds != availableIds) retireChatShortcuts(app);
                        else if (done) prefs(app).edit().remove("retire_chat_shortcuts").apply();
                    }
                }
            }, "pipi-shortcut-privacy").start();
        }

        private static String shortcutPrefix(Context context) {
            return "chat:" + currentGeneration(context) + ":" + prefs(context).getString("click_instance", "") + ":";
        }

        static void suppressBubbleNotification(Context context, String roleId) {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            if (manager == null) return;
            for (StatusBarNotification item : manager.getActiveNotifications()) {
                if (!("chat:" + roleId).equals(item.getTag())) continue;
                Notification notification = item.getNotification();
                Notification.BubbleMetadata previous = notification.getBubbleMetadata();
                if (previous == null) return;
                Notification.BubbleMetadata.Builder bubble = previous.getShortcutId() != null
                        ? new Notification.BubbleMetadata.Builder(previous.getShortcutId())
                        : new Notification.BubbleMetadata.Builder(previous.getIntent(), previous.getIcon());
                if (previous.getDesiredHeightResId() != 0) bubble.setDesiredHeightResId(previous.getDesiredHeightResId());
                else bubble.setDesiredHeight(previous.getDesiredHeight());
                bubble.setAutoExpandBubble(previous.getAutoExpandBubble()).setDeleteIntent(previous.getDeleteIntent())
                        .setSuppressNotification(true);
                Notification updated = Notification.Builder.recoverBuilder(context, notification)
                        .setBubbleMetadata(bubble.build()).setOnlyAlertOnce(true).build();
                manager.notify(item.getTag(), item.getId(), updated);
                return;
            }
        }

        static void applyConversation(Context context, Notification.Builder builder, String roleId, String roleName,
                                      Bitmap avatar, Bitmap adaptive, Intent shortcutIntent) {
            String shortcutId = shortcutPrefix(context) + roleId;
            Icon shortcutIcon = adaptive != null ? Icon.createWithAdaptiveBitmap(adaptive) : Icon.createWithResource(context, R.drawable.ic_notification);
            Person person = new Person.Builder().setKey(roleId).setName(roleName)
                    .setIcon(avatar != null ? Icon.createWithBitmap(avatar) : shortcutIcon).build();
            ShortcutManager shortcuts = context.getSystemService(ShortcutManager.class);
            if (shortcuts != null) {
                try {
                    ShortcutInfo info = new ShortcutInfo.Builder(context, shortcutId)
                            .setShortLabel(roleName.isEmpty() ? "好友" : roleName)
                            .setIcon(shortcutIcon)
                            .setPerson(person)
                            .setLongLived(true)
                            .setIntent(shortcutIntent)
                            .build();
                    shortcuts.pushDynamicShortcut(info);
                    if (!prefs(context).getBoolean("published_chat_shortcuts", false))
                        prefs(context).edit().putBoolean("published_chat_shortcuts", true).apply();
                    builder.setShortcutId(shortcutId);
                } catch (RuntimeException error) {
                    android.util.Log.w("PipiNotifications", "推送对话快捷方式失败", error);
                    return;
                }
                if (bubblesEnabled(context)) {
                    try {
                        builder.setBubbleMetadata(new Notification.BubbleMetadata.Builder(bubbleIntent(context, roleId), shortcutIcon)
                                .setDesiredHeight(600)
                                .setSuppressNotification(bubbleVisible(context, roleId))
                                .build());
                    } catch (RuntimeException error) {
                        android.util.Log.w("PipiNotifications", "无法附加气泡，保留普通通知", error);
                    }
                }
            }
        }
    }
}
