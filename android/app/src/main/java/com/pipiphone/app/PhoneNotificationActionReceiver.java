package com.pipiphone.app;

import android.app.RemoteInput;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;
import org.json.JSONObject;
import org.json.JSONArray;
import org.json.JSONException;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/** Handles authenticated notification Quick Reply (RemoteInput) and Mark-as-Read actions. */
public final class PhoneNotificationActionReceiver extends BroadcastReceiver {
    static final String ACTION_MARK_READ = "com.pipiphone.app.action.NOTIFICATION_MARK_READ";
    static final String ACTION_QUICK_REPLY = "com.pipiphone.app.action.NOTIFICATION_QUICK_REPLY";
    static final String KEY_REPLY_TEXT = "pipi_notification_reply_text";
    private static final String QUEUE = "pending_notification_actions";
    private static final int JOB_ID = 2004;
    // Never queue a slow network request ahead of another broadcast's finish().
    static final ExecutorService NETWORK = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "pipi-notif-send");
        thread.setDaemon(true);
        return thread;
    });

    private static final ExecutorService WORKER = Executors.newSingleThreadExecutor(task -> {
        Thread thread = new Thread(task, "pipi-notif-action");
        thread.setDaemon(true);
        return thread;
    });

    @Override public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        final String action = intent.getAction();
        if (!ACTION_MARK_READ.equals(action) && !ACTION_QUICK_REPLY.equals(action)) return;
        final Context app = context.getApplicationContext();
        final Intent originalIntent = new Intent(intent);
        final String expectedBindKey;
        final long expectedGeneration;
        final String expectedCookieDigest;
        synchronized (PhoneNotifications.STATE_LOCK) {
            if (!PhoneNotifications.acceptIntent(app, originalIntent)) return;
            expectedBindKey = originalIntent.getStringExtra("notificationOrigin");
            expectedGeneration = PhoneNotifications.currentGeneration(app);
            expectedCookieDigest = CompatNotificationBinding.cookieDigest(
                    PhoneNotifications.sessionCookie(app, PhoneNotifications.origin(app)));
        }
        final String roleId = intent.getStringExtra("roleId");
        if (roleId == null || roleId.isEmpty() || roleId.length() > 200) return;

        String replyText = null;
        if (ACTION_QUICK_REPLY.equals(action)) {
            Bundle results = RemoteInput.getResultsFromIntent(intent);
            CharSequence input = results == null ? null : results.getCharSequence(KEY_REPLY_TEXT);
            replyText = input == null ? "" : input.toString().trim();
            if (replyText.isEmpty()) return;
            if (replyText.length() > 4000) replyText = replyText.substring(0, 4000);
        }

        final String finalReply = replyText;
        final PendingResult pending = goAsync();
        WORKER.execute(() -> {
            try {
                synchronized (PhoneNotifications.STATE_LOCK) {
                    if (!matchesSession(app, originalIntent, expectedBindKey, expectedGeneration, expectedCookieDigest)) return;
                    JSONArray queue = actions(app);
                    JSONObject row = new JSONObject().put("action",action)
                            .put("id","notif_" + UUID.randomUUID().toString().replace("-", ""))
                            .put("generation",expectedGeneration).put("session",expectedCookieDigest)
                            .put("text",finalReply);
                    for (String key : SIGNED_KEYS) row.put(key,originalIntent.getStringExtra(key));
                    // Persist in app-private, backup-excluded storage. Never store
                    // a session cookie or CSRF token in the pending action.
                    if (!save(app,queue.put(row))) throw new IOException("无法保存快捷操作");
                }
                schedule(app);
                NETWORK.execute(() -> drain(app,() -> true));
            } catch (Exception error) {
                feedback(app,originalIntent,expectedGeneration,expectedCookieDigest,"快捷操作未能保存，请点开聊天查看");
            } finally {
                pending.finish();
            }
        });
    }

    private static final String[] SIGNED_KEYS = {"roleId","notificationOrigin","notificationInstance",
            "notificationProof","notificationActionProof",PhoneNotifications.THROUGH_MESSAGE};

    private static JSONArray actions(Context app) throws JSONException {
        return new JSONArray(PhoneNotifications.prefs(app).getString(QUEUE,"[]"));
    }

    private static boolean save(Context app,JSONArray queue) {
        android.content.SharedPreferences.Editor edit=PhoneNotifications.prefs(app).edit();
        if(queue.length()==0) edit.remove(QUEUE); else edit.putString(QUEUE,queue.toString());
        return edit.commit();
    }

    static void cancel(Context app) {
        synchronized (PhoneNotifications.STATE_LOCK) {
            PhoneNotifications.prefs(app).edit().remove(QUEUE).apply();
            app.getSystemService(JobScheduler.class).cancel(JOB_ID);
        }
    }

    // An immediate attempt runs outside the broadcast. The persisted job
    // covers process death and reuses the exact same request ID after a timeout.
    static boolean schedule(Context app) {
        synchronized (PhoneNotifications.STATE_LOCK) {
            if (!PhoneNotifications.prefs(app).contains(QUEUE)) return true;
            try {
                JobInfo job=new JobInfo.Builder(JOB_ID,new ComponentName(app,PhoneNotificationActionJob.class))
                        .setRequiredNetworkType(AppMode.isLocal(app)?JobInfo.NETWORK_TYPE_NONE:JobInfo.NETWORK_TYPE_ANY)
                        .setMinimumLatency(30000).setBackoffCriteria(30000,JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                        .setPersisted(true).build();
                return app.getSystemService(JobScheduler.class).schedule(job)==JobScheduler.RESULT_SUCCESS;
            } catch(RuntimeException unavailable){return false;}
        }
    }

    private static void feedback(Context app,Intent intent,long generation,String digest,String text) {
        new Handler(Looper.getMainLooper()).post(() -> {
            if(matchesSession(app,intent,intent.getStringExtra("notificationOrigin"),generation,digest))
                Toast.makeText(app,text,Toast.LENGTH_LONG).show();
        });
    }

    // All drains run on NETWORK. Enqueue and logout may change the tail
    // while a request is in flight, so only remove this exact queue head.
    static boolean drain(Context app,PhoneNotifications.RunningCheck check) {
        try {
            while(check.isRunning()){
                JSONObject row;
                synchronized(PhoneNotifications.STATE_LOCK){
                    JSONArray queue=actions(app);
                    if(queue.length()==0)return false;
                    row=queue.getJSONObject(0);
                }
                String action=row.getString("action"),digest=row.getString("session"),id=row.getString("id");
                long generation=row.getLong("generation");
                Intent intent=new Intent(app,PhoneNotificationActionReceiver.class).setAction(action);
                for(String key:SIGNED_KEYS)intent.putExtra(key,row.getString(key));
                String origin=intent.getStringExtra("notificationOrigin");
                if(matchesSession(app,intent,origin,generation,digest)){
                    boolean reply=ACTION_QUICK_REPLY.equals(action);
                    AtomicBoolean progress=new AtomicBoolean(row.optBoolean("waiting",false));
                    Handler main=new Handler(Looper.getMainLooper());
                    Runnable slow=()->{
                        if(matchesSession(app,intent,origin,generation,digest)){
                            progress.set(true);
                            Toast.makeText(app,"正在发送快捷回复…",Toast.LENGTH_LONG).show();
                        }
                    };
                    if(reply&&!progress.get())main.postDelayed(slow,1500);
                    try {
                        handleAction(app,intent,action,intent.getStringExtra("roleId"),row.optString("text",""),
                                origin,generation,digest,id);
                        if(reply&&progress.get())feedback(app,intent,generation,digest,"快捷回复已发送");
                    } catch(Exception error) {
                        if(error instanceof IOException && !(error instanceof ReadAfterReplyFailure)
                                && !(error instanceof RejectedAction)
                                && matchesSession(app,intent,origin,generation,digest)){
                            if(!row.optBoolean("waiting",false)){
                                synchronized(PhoneNotifications.STATE_LOCK){
                                    JSONArray queue=actions(app);
                                    if(queue.length()>0&&id.equals(queue.getJSONObject(0).getString("id"))){
                                        queue.getJSONObject(0).put("waiting",true);
                                        save(app,queue);
                                    }
                                }
                                feedback(app,intent,generation,digest,reply?"快捷回复等待重试，请勿重复发送":"标为已读等待重试");
                            }
                            return true;
                        }
                        feedback(app,intent,generation,digest,reply?
                                (error instanceof ReadAfterReplyFailure?"回复已发送，标为已读失败，请点开查看":"快捷回复发送失败，请点开重试")
                                :"标为已读失败，请点开重试");
                    } finally {
                        main.removeCallbacks(slow);
                    }
                }
                synchronized(PhoneNotifications.STATE_LOCK){
                    JSONArray queue=actions(app);
                    if(queue.length()>0&&id.equals(queue.getJSONObject(0).getString("id"))){
                        queue.remove(0);
                        if(!save(app,queue))return true;
                    }
                }
            }
        }catch(JSONException invalid){
            cancel(app);
        }
        return false;
    }

    private static boolean matchesSession(Context context, Intent intent, String expectedBindKey,
                                          long expectedGeneration, String expectedCookieDigest) {
        synchronized (PhoneNotifications.STATE_LOCK) {
            return PhoneNotifications.acceptIntent(context, intent)
                    && PhoneNotifications.bindingOrigin(context).equals(expectedBindKey)
                    && PhoneNotifications.currentGeneration(context) == expectedGeneration
                    && !expectedCookieDigest.isEmpty()
                    && CompatNotificationBinding.cookieDigest(PhoneNotifications.sessionCookie(
                            context, PhoneNotifications.origin(context))).equals(expectedCookieDigest);
        }
    }

    private static void handleAction(Context context, Intent intent, String action, String roleId, String replyText,
                                     String expectedBindKey, long expectedGeneration, String expectedCookieDigest, String requestId) throws Exception {
        String serverOrigin = PhoneNotifications.origin(context);
        if ((serverOrigin == null || serverOrigin.isEmpty()) && AppMode.isLocal(context)) {
            TrustedOrigin started = LocalNodeServer.startBlocking(context, 15000);
            if (started != null) serverOrigin = started.value;
        }
        final String cookie;
        synchronized (PhoneNotifications.STATE_LOCK) {
            if (!matchesSession(context, intent, expectedBindKey, expectedGeneration, expectedCookieDigest)) return;
            if (serverOrigin == null || serverOrigin.isEmpty()) throw new IOException("通知服务尚未就绪");
            if (!serverOrigin.equals(PhoneNotifications.origin(context))) return;
            cookie = PhoneNotifications.sessionCookie(context, serverOrigin);
            if (!CompatNotificationBinding.cookieDigest(cookie).equals(expectedCookieDigest)) return;
        }

        String csrf = fetchCsrfToken(serverOrigin, cookie);
        if (!matchesSession(context, intent, expectedBindKey, expectedGeneration, expectedCookieDigest)) return;
        if (csrf == null || csrf.isEmpty()) throw new RejectedAction();

        if (ACTION_QUICK_REPLY.equals(action) && replyText != null && !replyText.isEmpty()) {
            JSONObject chatBody = new JSONObject()
                    .put("roleId", roleId)
                    .put("text", replyText)
                    .put("requestId", requestId);
            int code = postJson(serverOrigin, "/api/chat", cookie, csrf, chatBody.toString());
            requireAccepted(code);
        }

        if (!matchesSession(context, intent, expectedBindKey, expectedGeneration, expectedCookieDigest)) return;
        String throughMessageId = intent.getStringExtra(PhoneNotifications.THROUGH_MESSAGE);
        JSONObject readBody = new JSONObject()
                .put("type", "conversation.read")
                .put("payload", new JSONObject().put("roleId", roleId).put("throughMessageId", throughMessageId));
        try {
            int code = postJson(serverOrigin, "/api/action", cookie, csrf, readBody.toString());
            requireAccepted(code);
        } catch (IOException error) {
            if (ACTION_QUICK_REPLY.equals(action)) throw new ReadAfterReplyFailure(error);
            throw error;
        }

        synchronized (PhoneNotifications.STATE_LOCK) {
            if (matchesSession(context, intent, expectedBindKey, expectedGeneration, expectedCookieDigest)) {
                PhoneNotifications.dismissRoleNotification(context, roleId, throughMessageId);
            }
        }
    }

    private static final class RejectedAction extends IOException {}
    private static void requireAccepted(int code) throws IOException {
        if(code>=200&&code<300)return;
        if(code==408||code==429||code>=500)throw new IOException("临时无法提交");
        throw new RejectedAction();
    }

    private static final class ReadAfterReplyFailure extends IOException {
        ReadAfterReplyFailure(IOException cause) { super(cause); }
    }

    private static String fetchCsrfToken(String serverOrigin, String cookie) throws Exception {
        HttpURLConnection conn = PhoneNotifications.connect(serverOrigin, "/api/status", cookie, "application/json");
        conn.setReadTimeout(10000);
        try {
            requireAccepted(conn.getResponseCode());
            String body = readUtf8(conn.getInputStream(), 65536);
            JSONObject json = new JSONObject(body);
            return json.optBoolean("authenticated", false) ? json.optString("csrfToken", "") : null;
        } finally {
            conn.disconnect();
        }
    }

    private static int postJson(String serverOrigin, String path, String cookie, String csrf, String payload) throws IOException {
        HttpURLConnection conn = PhoneNotifications.connect(serverOrigin, path, cookie, "application/json");
        conn.setReadTimeout(15000);
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
        conn.setRequestProperty("Origin", serverOrigin);
        conn.setRequestProperty("X-CSRF-Token", csrf);
        byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
        conn.setFixedLengthStreamingMode(bytes.length);
        try {
            try (OutputStream out = conn.getOutputStream()) {
                out.write(bytes);
            }
            return conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private static String readUtf8(InputStream input, int maxBytes) throws IOException {
        try (InputStream in = input; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int count;
            while ((count = in.read(buf)) != -1) {
                if (out.size() + count > maxBytes) throw new IOException("响应过大");
                out.write(buf, 0, count);
            }
            return out.toString("UTF-8");
        }
    }
}
