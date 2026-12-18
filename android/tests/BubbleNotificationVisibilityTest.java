// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.app.Activity;
import android.app.Notification;
import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.webkit.CookieManager;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/** Real conversation notification policy and extracted production lifecycle dispatcher. */
public final class BubbleNotificationVisibilityTest {
    private static final String COOKIE = "pipi_session=" + "a".repeat(64), ROLE = "synthetic-bubble";
    private static int passed;
    private static volatile int checks;
    private static volatile String lastQuery;
    private static volatile boolean unavailable;
    private static volatile Runnable inFlight;
    static void reconcile(Activity activity, String origin) throws Exception {
        PhoneNotifications.reconcilePosted(activity,origin,CompatNotificationBinding.cookieDigest(COOKIE),
                PhoneNotifications.currentGeneration(activity));
    }
    interface Checked { void run() throws Exception; }
    static void check(boolean condition, String message) { if (!condition) throw new AssertionError(message); }
    static void test(String name, Checked task) throws Exception {
        Build.VERSION.SDK_INT = 35;
        try { task.run(); passed++; }
        catch (Exception | AssertionError error) { throw new AssertionError(name, error); }
    }
    static <T extends Activity> T enabled(T activity, String origin) {
        CookieManager.getInstance().value = COOKIE;
        FcmTransport.enabled = false;
        activity.getSharedPreferences("pipi_phone_android", 0).edit().putString("server_origin", origin).apply();
        PhoneNotifications.setVisible(activity, false);
        check(PhoneNotifications.setEnabled(activity, true), "enable failed");
        PhoneNotifications.realtimeStarted(new Intent(activity, PhoneNotificationsService.class)
                .putExtra(PhoneNotifications.FOREGROUND_START, true));
        return activity;
    }
    static Notification notification(Activity activity) {
        Notification value=new Notification.Builder(activity).setContentTitle("synthetic sender").setContentText("synthetic message").build();
        value.extras.putCharSequence(PhoneNotifications.THROUGH_MESSAGE,"through");
        return value;
    }
    static void post(Activity activity) {
        activity.notifications.notify("chat:" + ROLE, 1, notification(activity));
    }
    static void retained(Activity activity) {
        check(activity.notifications.active.containsKey("chat:" + ROLE), "active bubble notification cancelled");
    }
    static void dispatch(MainActivity activity, boolean resumed) throws Exception {
        var method = MainActivity.class.getDeclaredMethod("setNotificationVisibility", boolean.class);
        method.setAccessible(true);
        method.invoke(activity, resumed);
    }
    public static void main(String[] args) throws Exception {
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        String cursor = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(
                "{\"at\":0,\"ids\":[]}".getBytes(StandardCharsets.UTF_8));
        server.createContext("/api/android/notifications", exchange -> {
            checks++;
            lastQuery=exchange.getRequestURI().getQuery();
            if (unavailable) { exchange.sendResponseHeaders(503,-1);exchange.close();return; }
            if (inFlight!=null) { Runnable callback=inFlight;inFlight=null;callback.run(); }
            String json = new JSONObject().put("revision", 1).put("cursor", cursor).put("messages", new JSONArray())
                    .put("conversations", new JSONArray().put(new JSONObject().put("id", ROLE)
                            .put("name", "synthetic").put("muted", false).put("unread", 0))
                            .put(new JSONObject().put("id","other").put("muted",false).put("unread",1))
                            .put(new JSONObject().put("id","muted").put("muted",true).put("unread",1))).toString();
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, bytes.length);
            try (var output = exchange.getResponseBody()) { output.write(bytes); }
        });
        server.start();
        String origin = "http://127.0.0.1:" + server.getAddress().getPort();
        try {
            test("opening the app keeps another friend's notification during fallback sync", () -> {
                Activity activity = enabled(new Activity(), origin); post(activity);
                activity.notifications.notify("chat:other", 1, new Notification());
                PhoneNotifications.setVisible(activity, true);
                check(activity.notifications.active.size()==2, "resume alone marked a chat read");
                PhoneNotifications.sync(activity, origin, PhoneNotifications.currentGeneration(activity), () -> true);
                check(activity.notifications.active.keySet().equals(java.util.Set.of("chat:other")), "wrong fallback cancellations");
            });
            test("healthy web feed keeps pending chats and consumes no background cursor", () -> {
                Activity activity = enabled(new Activity(), origin); post(activity);
                for (String role : List.of("other","muted","deleted")) activity.notifications.notify("chat:"+role, 1, new Notification());
                PhoneNotifications.setVisible(activity, true);
                PhoneNotifications.setForegroundFeed(activity, origin, "c".repeat(64), true);
                PhoneNotifications.prefs(activity).edit().putString("cursor","leave-it-alone").apply();
                int calls = checks;
                reconcile(activity, origin);
                check(checks==calls+1 && lastQuery.equals("name=0&stack=1"), "counts check requested a message or preview");
                check(activity.notifications.active.keySet().equals(java.util.Set.of("chat:other")), "read, deleted or muted cleanup incorrect");
                check(PhoneNotifications.prefs(activity).getString("cursor","").equals("leave-it-alone"), "consumed cursor");
            });
            test("no additional request for an empty tray or stale session", () -> {
                Activity activity = enabled(new Activity(), origin);
                int calls=checks;
                reconcile(activity, origin);
                post(activity);
                PhoneNotifications.reconcilePosted(activity,origin,"wrong-session",PhoneNotifications.currentGeneration(activity));
                PhoneNotifications.reconcilePosted(activity,origin,CompatNotificationBinding.cookieDigest(COOKIE),-1);
                check(calls==checks, "opened HTTP without a pending alert and verified account");retained(activity);
            });
            test("failed count check retains old notification", () -> {
                Activity activity = enabled(new Activity(), origin); post(activity);
                unavailable=true;
                try { reconcile(activity,origin); throw new AssertionError("ignored unavailable counts"); }
                catch(java.io.IOException expected) {retained(activity);}
                finally {unavailable=false;}
            });
            test("a newer same-chat notification survives a delayed read response", () -> {
                Activity activity = enabled(new Activity(), origin); post(activity);
                Notification newer = new Notification(); newer.when=300;
                inFlight=()->activity.notifications.notify("chat:"+ROLE,1,newer);
                reconcile(activity,origin);
                check(activity.notifications.active.get("chat:"+ROLE)==newer, "replacement removed");
            });
            test("a different account cannot lose an alert to the previous response", () -> {
                Activity activity = enabled(new Activity(), origin); post(activity);
                inFlight=()->CookieManager.getInstance().value="pipi_session="+"d".repeat(64);
                reconcile(activity,origin); retained(activity);
                PhoneNotifications.setVisible(activity,true);
                check(activity.notifications.active.isEmpty(),"previous account alert retained after rebind");
            });
            test("FCM alerts also reconcile per chat, keeping the second friend", () -> {
                Activity activity = enabled(new Activity(), origin);post(activity);
                activity.notifications.notify("chat:other",0,new Notification());
                FcmTransport.enabled=true;
                reconcile(activity,origin);
                check(activity.notifications.active.keySet().equals(java.util.Set.of("chat:other")),"FCM tag cancellation");
            });
            test("logout clears all previous conversation alerts", () -> {
                Activity activity=enabled(new Activity(),origin);post(activity);
                PhoneNotifications.revokeAlerts(activity);
                check(activity.notifications.active.isEmpty(),"logout retained a card");
            });
            test("mark read only cancels the matching through ID", () -> {
                Activity activity=enabled(new Activity(),origin);post(activity);
                PhoneNotifications.dismissRoleNotification(activity,ROLE,"previous");retained(activity);
                PhoneNotifications.dismissRoleNotification(activity,ROLE,"through");
                check(activity.notifications.active.isEmpty(),"matched card retained");
            });
            test("main window owns FCM visibility", () -> {
                MainActivity main=enabled(new MainActivity(),origin);dispatch(main,true);
                check(FcmTransport.visible,"resume");
                dispatch(main,false);check(!FcmTransport.visible,"pause");
            });
            test("monotonic four-second bursts, two-second global gap and system IDs", () -> {
                check(AlertWindow.take("a","a0",0),"first");
                check(!AlertWindow.take("a","a1",3000),"burst");
                check(!AlertWindow.take("a","a2",6100),"continuous");
                check(AlertWindow.take("a","a3",10100),"quiet");
                check(!AlertWindow.take("b","b1",10500),"global");
                check(AlertWindow.take("c","c1",12100),"global reset");
                AlertWindow.system("d1");check(!AlertWindow.take("d","d1",20000),"system replay");
            });
        } finally { server.stop(0); }
        System.out.println("PASS conversation notification visibility: " + passed + " controlled cases");
    }
}
