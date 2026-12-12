// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.app.Activity;
import android.app.Notification;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.CookieManager;
import android.widget.Toast;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/** Runs the real queued receiver and notification policy against loopback-only synthetic sessions. */
public final class NotificationActionReceiverTest {
    private static final String COOKIE_A = "pipi_session=" + "a".repeat(64);
    private static final String COOKIE_B = "pipi_session=" + "b".repeat(64);
    private static final String ROLE = "synthetic-friend";
    private static final CookieManager cookies = CookieManager.getInstance();
    private static final List<String> paths = new ArrayList<>();
    private static int passed, chatCode, readCode, statusCode;
    private static boolean closeChat, closeStatus;
    private static String lastChat;
    private static Runnable duringStatus, duringChat, duringRead;

    interface Checked { void run() throws Exception; }
    static void check(boolean value, String reason) {
        if (!value) throw new AssertionError(reason);
    }
    static void test(String name, Checked body) throws Exception {
        paths.clear();
        Toast.shown.clear();
        chatCode = readCode = statusCode = 200;
        closeChat = closeStatus = false;
        lastChat = "";
        duringStatus = duringChat = duringRead = null;
        try { body.run(); passed++; }
        catch (Exception | AssertionError error) { throw new AssertionError(name, error); }
    }
    static Activity enabled(String origin) {
        cookies.reset();
        cookies.value = COOKIE_A;
        FcmTransport.enabled = false;
        Activity activity = new Activity();
        activity.getSharedPreferences("pipi_phone_android", 0).edit().putString("server_origin", origin).apply();
        PhoneNotifications.setVisible(activity, false);
        check(PhoneNotifications.setEnabled(activity, true), "notifications not enabled");
        PhoneNotifications.realtimeStarted(new Intent(activity, PhoneNotificationsService.class)
                .putExtra(PhoneNotifications.FOREGROUND_START, true));
        Notification current = new Notification();
        current.extras.putCharSequence(PhoneNotifications.THROUGH_MESSAGE, "seen-message");
        activity.notifications.notify("chat:" + ROLE, 1, current);
        return activity;
    }
    static Intent action(Activity activity, boolean reply, String text) throws Exception {
        Intent intent = PhoneNotifications.signedActionIntent(activity,
                reply ? PhoneNotificationActionReceiver.ACTION_QUICK_REPLY : PhoneNotificationActionReceiver.ACTION_MARK_READ,
                ROLE, "seen-message");
        if (reply) {
            intent.reply = new Bundle();
            intent.reply.putCharSequence(PhoneNotificationActionReceiver.KEY_REPLY_TEXT, text);
        }
        check(PhoneNotifications.acceptIntent(activity, intent), "synthetic signed action invalid");
        return intent;
    }
    static void await(PhoneNotificationActionReceiver receiver) throws Exception {
        check(receiver.pending != null && receiver.pending.done.await(10, TimeUnit.SECONDS), "receiver did not finish");
        PhoneNotificationActionReceiver.NETWORK.submit(()->{}).get(10,TimeUnit.SECONDS);
        check(Toast.shown.isEmpty(), "feedback ran on the worker thread");
        Handler.flush();
    }
    static void receive(Activity activity, Intent intent) throws Exception {
        PhoneNotificationActionReceiver receiver = new PhoneNotificationActionReceiver();
        receiver.onReceive(activity, intent);
        await(receiver);
    }
    static void keepUnread(Activity activity) {
        check(activity.notifications.active.containsKey("chat:" + ROLE)
                && activity.notifications.chatCancelled == 0, "notification was cleared");
    }
    static void failedReply(Activity activity) {
        keepUnread(activity);
        check(!paths.contains("/api/action"), "failed reply marked the conversation read");
        boolean permanent=chatCode==403;
        check(Toast.shown.equals(List.of(permanent?"快捷回复发送失败，请点开重试":"快捷回复等待重试，请勿重复发送")), "missing visible reply failure");
        check(PhoneNotifications.prefs(activity).contains("pending_notification_actions")!=permanent,"wrong retry decision");
    }
    static void change(Activity activity, String kind) {
        if (kind.equals("account")) cookies.value = COOKIE_B;
        else if (kind.equals("server")) activity.getSharedPreferences("pipi_phone_android", 0).edit()
                .putString("server_origin", "http://127.0.0.1:1").apply();
        else PhoneNotifications.prefs(activity).edit()
                .putLong("generation", PhoneNotifications.currentGeneration(activity) + 1).apply();
    }
    static void reply(HttpExchange exchange, int code, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(code, code == 204 ? -1 : bytes.length);
        try (var output = exchange.getResponseBody()) { if (code != 204) output.write(bytes); }
    }
    public static void main(String[] args) throws Exception {
        Looper.getMainLooper();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/api/status", exchange -> {
            paths.add("/api/status");
            check(COOKIE_A.equals(exchange.getRequestHeaders().getFirst("Cookie")), "status used another account");
            if (duringStatus != null) duringStatus.run();
            if (closeStatus) { exchange.close(); return; }
            reply(exchange, statusCode, "{\"authenticated\":true,\"csrfToken\":\"synthetic-csrf\"}");
        });
        server.createContext("/api/chat", exchange -> {
            paths.add("/api/chat");
            check(COOKIE_A.equals(exchange.getRequestHeaders().getFirst("Cookie")), "reply used another account");
            check("synthetic-csrf".equals(exchange.getRequestHeaders().getFirst("X-CSRF-Token")), "reply lost CSRF");
            lastChat = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
            if (duringChat != null) duringChat.run();
            if (closeChat) { exchange.close(); return; }
            reply(exchange, chatCode, "{}");
        });
        server.createContext("/api/action", exchange -> {
            paths.add("/api/action");
            check(COOKIE_A.equals(exchange.getRequestHeaders().getFirst("Cookie")), "read used another account");
            JSONObject body = new JSONObject(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            check(body.getString("type").equals("conversation.read")
                    && body.getJSONObject("payload").getString("roleId").equals(ROLE)
                    && body.getJSONObject("payload").getString("throughMessageId").equals("seen-message"), "wrong read action");
            if (duringRead != null) duringRead.run();
            reply(exchange, readCode, "{}");
        });
        server.start();
        String origin = "http://127.0.0.1:" + server.getAddress().getPort();
        var field = PhoneNotificationActionReceiver.class.getDeclaredField("WORKER");
        field.setAccessible(true);
        ExecutorService worker = (ExecutorService) field.get(null);
        try {
            for (boolean quickReply : new boolean[] {true, false}) {
                for (String kind : List.of("account", "server", "generation")) {
                    test("queued " + (quickReply ? "reply" : "read") + " rejects " + kind + " change", () -> {
                        Activity activity = enabled(origin);
                        CountDownLatch blocked = new CountDownLatch(1), release = new CountDownLatch(1);
                        worker.execute(() -> { blocked.countDown(); try { release.await(); }
                            catch (InterruptedException error) { throw new AssertionError(error); } });
                        check(blocked.await(10, TimeUnit.SECONDS), "worker not blocked");
                        PhoneNotificationActionReceiver receiver = new PhoneNotificationActionReceiver();
                        try {
                            receiver.onReceive(activity, action(activity, quickReply, "synthetic reply"));
                            change(activity, kind);
                        } finally { release.countDown(); }
                        await(receiver);
                        check(paths.isEmpty() && Toast.shown.isEmpty(), "stale queue opened HTTP or feedback");
                        keepUnread(activity);
                    });
                }
            }
            for (String kind : List.of("account", "server", "generation")) {
                test("CSRF response rechecks " + kind, () -> {
                    Activity activity = enabled(origin);
                    duringStatus = () -> change(activity, kind);
                    receive(activity, action(activity, true, "synthetic reply"));
                    check(paths.equals(List.of("/api/status")), "stale CSRF result sent an action");
                    keepUnread(activity);
                });
                test("chat response rechecks " + kind, () -> {
                    Activity activity = enabled(origin);
                    duringChat = () -> change(activity, kind);
                    receive(activity, action(activity, true, "synthetic reply"));
                    check(paths.equals(List.of("/api/status", "/api/chat")), "stale reply result marked read");
                    keepUnread(activity);
                });
                test("read response rechecks " + kind, () -> {
                    Activity activity = enabled(origin);
                    duringRead = () -> change(activity, kind);
                    receive(activity, action(activity, false, null));
                    check(paths.equals(List.of("/api/status", "/api/action")), "mark read route changed");
                    keepUnread(activity);
                });
            }
            for (int code : new int[] {500, 403}) {
                test("chat HTTP " + code + " preserves unread and shows failure", () -> {
                    Activity activity = enabled(origin);
                    chatCode = code;
                    receive(activity, action(activity, true, "synthetic reply"));
                    failedReply(activity);
                });
            }
            for (boolean quickReply : new boolean[]{true,false}) {
                test("read cutoff preserved while a newer message arrives " + quickReply, () -> {
                    Activity activity=enabled(origin);
                    Notification replacement=new Notification();
                    replacement.extras.putCharSequence(PhoneNotifications.THROUGH_MESSAGE, "later-message");
                    duringRead=()->activity.notifications.notify("chat:"+ROLE,1,replacement);
                    receive(activity,action(activity,quickReply,"hello"));
                    check(paths.contains("/api/action") && Toast.shown.isEmpty(),"failed to acknowledge old action");
                    keepUnread(activity);
                    check(activity.notifications.active.get("chat:"+ROLE)==replacement,"new notification lost");
                });
                test("action deadline cannot be changed " + quickReply, () -> {
                    Activity activity=enabled(origin);
                    Intent request=action(activity,quickReply,"reply");
                    request.putExtra(PhoneNotifications.THROUGH_MESSAGE, "tampered");
                    PhoneNotificationActionReceiver receiver=new PhoneNotificationActionReceiver();
                    receiver.onReceive(activity, request);
                    check(receiver.pending==null && paths.isEmpty(),"accepted altered message");
                    keepUnread(activity);
                });
            }
            test("a late read result retains the replacement account's same-role notification", () -> {
                Activity activity = enabled(origin);
                Notification replacement = new Notification();
                final int[] cancelledAfterLogin = {0};
                duringRead = () -> {
                    PhoneNotifications.setEnabled(activity, false);
                    cookies.value = COOKIE_B;
                    check(PhoneNotifications.setEnabled(activity, true), "replacement account did not enable notifications");
                    activity.notifications.notify("chat:" + ROLE, 1, replacement);
                    cancelledAfterLogin[0] = activity.notifications.chatCancelled;
                };
                receive(activity, action(activity, false, null));
                check(activity.notifications.active.get("chat:" + ROLE) == replacement
                        && activity.notifications.chatCancelled == cancelledAfterLogin[0], "late action cleared the new account notification");
            });
            test("chat network failure preserves unread and shows failure", () -> {
                Activity activity = enabled(origin);
                closeChat = true;
                receive(activity, action(activity, true, "synthetic reply"));
                failedReply(activity);
            });
            for (boolean networkFailure : new boolean[] {true, false}) {
                test("status failure preserves unread and shows failure " + networkFailure, () -> {
                    Activity activity = enabled(origin);
                    closeStatus = networkFailure;
                    statusCode = 500;
                    receive(activity, action(activity, true, "synthetic reply"));
                    failedReply(activity);
                    check(!paths.contains("/api/chat"), "failed CSRF sent a reply");
                });
            }
            test("mark read HTTP failure preserves the notification", () -> {
                Activity activity = enabled(origin);
                readCode = 500;
                receive(activity, action(activity, false, null));
                keepUnread(activity);
                check(Toast.shown.equals(List.of("标为已读等待重试")), "read failure not visible");
            });
            test("successful reply followed by read failure reports that the reply was sent", () -> {
                Activity activity = enabled(origin);
                readCode = 500;
                receive(activity, action(activity, true, "synthetic reply"));
                keepUnread(activity);
                check(paths.equals(List.of("/api/status", "/api/chat", "/api/action"))
                        && Toast.shown.equals(List.of("回复已发送，标为已读失败，请点开查看")), "sent reply reported as unsent");
            });
            for (int code : new int[] {200, 201, 204}) {
                test("successful HTTP " + code + " reply reads and dismisses", () -> {
                    Activity activity = enabled(origin);
                    chatCode = code;
                    receive(activity, action(activity, true, "  synthetic reply  "));
                    check(paths.equals(List.of("/api/status", "/api/chat", "/api/action")), "success route order");
                    check(!activity.notifications.active.containsKey("chat:" + ROLE)
                            && activity.notifications.chatCancelled == 1 && Toast.shown.isEmpty(), "success not dismissed once");
                    JSONObject body = new JSONObject(lastChat);
                    check(body.getString("roleId").equals(ROLE) && body.getString("text").equals("synthetic reply")
                            && body.getString("requestId").startsWith("notif_"), "reply payload changed");
                });
            }
            test("successful mark read sends no chat", () -> {
                Activity activity = enabled(origin);
                receive(activity, action(activity, false, null));
                check(paths.equals(List.of("/api/status", "/api/action"))
                        && activity.notifications.chatCancelled == 1 && Toast.shown.isEmpty(), "mark read did not complete");
            });
            test("empty reply stays unread without HTTP", () -> {
                Activity activity = enabled(origin);
                PhoneNotificationActionReceiver receiver = new PhoneNotificationActionReceiver();
                receiver.onReceive(activity, action(activity, true, "  "));
                check(receiver.pending == null && paths.isEmpty(), "empty reply was queued");
                keepUnread(activity);
            });
            test("slow HTTP outlives broadcast without blocking the next reply", () -> {
                Activity activity=enabled(origin);
                CountDownLatch started=new CountDownLatch(1),release=new CountDownLatch(1);
                duringChat=()->{
                    started.countDown();
                    try{release.await(3,TimeUnit.SECONDS);}catch(InterruptedException failure){throw new AssertionError(failure);}
                };
                PhoneNotificationActionReceiver first=new PhoneNotificationActionReceiver(),second=new PhoneNotificationActionReceiver();
                try{
                    first.onReceive(activity,action(activity,true,"一"));
                    check(started.await(2,TimeUnit.SECONDS)&&first.pending.done.await(1,TimeUnit.SECONDS),"broadcast waited on network");
                    Handler.flush();
                    check(Toast.shown.equals(List.of("正在发送快捷回复…")),"missing slow-send feedback");
                    Toast.shown.clear();
                    second.onReceive(activity,action(activity,true,"二"));
                    check(second.pending.done.await(1,TimeUnit.SECONDS),"second broadcast blocked behind first network");
                    String saved=PhoneNotifications.prefs(activity).getString("pending_notification_actions","");
                    check(!saved.contains(COOKIE_A)&&new org.json.JSONArray(saved).length()==2,"queue leaked session or lost action");
                    check(activity.jobs.jobs.containsKey(2004),"missing durable retry");
                }finally{release.countDown();}
                await(second);
                check(Toast.shown.equals(List.of("快捷回复已发送")),"missing completion after slow send");
                check(paths.equals(List.of("/api/status","/api/chat","/api/action","/api/status","/api/chat","/api/action")),"lost second reply");
                check(new JSONObject(lastChat).getString("text").equals("二"),"wrong queue order");
            });
            test("ambiguous network completion retries with the same chat request id", () -> {
                Activity activity=enabled(origin);closeChat=true;
                receive(activity,action(activity,true,"try once"));
                String original=new JSONObject(lastChat).getString("requestId");
                closeChat=false;
                check(!PhoneNotificationActionReceiver.NETWORK.submit(()->PhoneNotificationActionReceiver.drain(activity,()->true)).get(),"failed retry");
                check(new JSONObject(lastChat).getString("requestId").equals(original),"duplicate billing key");
                Handler.flush();
                check(Toast.shown.get(Toast.shown.size()-1).equals("快捷回复已发送"),"missing success after retry");
                check(!PhoneNotifications.prefs(activity).contains("pending_notification_actions"),"sent text not retired");
            });
            test("account change drops a pending reply", () -> {
                Activity activity=enabled(origin);closeStatus=true;
                receive(activity,action(activity,true,"private"));
                paths.clear();closeStatus=false;cookies.value=COOKIE_B;
                PhoneNotificationActionReceiver.NETWORK.submit(()->PhoneNotificationActionReceiver.drain(activity,()->true)).get();
                check(paths.isEmpty()&&!PhoneNotifications.prefs(activity).contains("pending_notification_actions"),"replayed in other session");
            });
            test("notifications off immediately retires pending data and jobs", () -> {
                Activity activity=enabled(origin);closeStatus=true;
                receive(activity,action(activity,true,"private"));
                PhoneNotifications.setEnabled(activity,false);
                check(!activity.jobs.jobs.containsKey(2004)&&!PhoneNotifications.prefs(activity).contains("pending_notification_actions"),"retained private draft");
            });
            test("long reply keeps the existing 4000 character bound", () -> {
                Activity activity = enabled(origin);
                receive(activity, action(activity, true, "x".repeat(4001)));
                check(new JSONObject(lastChat).getString("text").length() == 4000, "reply limit changed");
            });
        } finally { server.stop(0); }
        System.out.println("PASS notification actions: " + passed + " controlled cases");
    }
}
