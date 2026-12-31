package com.pipiphone.app;

import android.app.Activity;
import android.app.Notification;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.os.Build;
import android.webkit.CookieManager;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import java.net.URLStreamHandler;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;

/** In-memory responses deliberately include fields the device did not request. */
public final class NotificationPrivacyTest {
    private static final String SERVER = "http://127.0.0.1:18188";
    private static String path;
    private static boolean withNames = true;
    private static boolean quiet, dropA, unchanged;
    private static int clock, checks;
    private static Runnable inFlight;

    private static void check(boolean condition, String why) {
        checks++;
        if (!condition) throw new AssertionError(why);
    }

    private static String response() {
        long now = ++clock;
        JSONArray roles = new JSONArray(), messages = new JSONArray();
        for (String id : new String[]{"a", "b"}) {
            if (dropA && id.equals("a")) continue;
            JSONObject role = new JSONObject().put("id", id).put("unread", 1).put("muted", false);
            role.put("unreadIds", new JSONArray().put(id + now));
            if (withNames) role.put("name", "名字" + id).put("avatar", "private.jpg");
            roles.put(role);
            if (unchanged) continue;
            if (quiet) { role.put("quietThrough", id + now); continue; }
            messages.put(new JSONObject().put("id", id + now).put("roleId", id).put("createdAt", now).put("preview", "正文" + id + now));
        }
        String cursor = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(
                new JSONObject().put("at", now).put("ids", new JSONArray()).toString().getBytes(StandardCharsets.UTF_8));
        return new JSONObject().put("revision", now).put("cursor", cursor)
                .put("messages", messages).put("conversations", roles).toString();
    }

    private static void installTransport() {
        URL.setURLStreamHandlerFactory(protocol -> !protocol.equals("http") ? null : new URLStreamHandler() {
            protected URLConnection openConnection(URL url) {
                path = url.toString();
                return new HttpURLConnection(url) {
                    public void connect() {}
                    public void disconnect() {}
                    public boolean usingProxy() {return false;}
                    public int getResponseCode() {return 200;}
                    public InputStream getInputStream() {
                        if (inFlight != null) inFlight.run();
                        return new ByteArrayInputStream(response().getBytes(StandardCharsets.UTF_8));
                    }
                };
            }
        });
    }

    private static void awaitCleanup(Activity device) throws Exception {
        for (int i=0; i<200; i++) {
            synchronized (PhoneNotifications.STATE_LOCK) {
                if (!PhoneNotifications.prefs(device).getBoolean("retire_chat_shortcuts", false)) return;
            }
            Thread.sleep(5);
        }
        throw new AssertionError("shortcut cleanup did not finish");
    }

    private static long sync(Activity device) throws Exception {
        return PhoneNotifications.sync(device, SERVER, PhoneNotifications.currentGeneration(device), () -> true);
    }

    private static void expectFields(Activity device, boolean name, boolean body, boolean lock) throws Exception {
        PhoneNotifications.setNameEnabled(device, name);
        PhoneNotifications.setPreviewEnabled(device, body);
        PhoneNotifications.setLockscreenDetailEnabled(device, lock);
        awaitCleanup(device);
        check(sync(device)>0, "missing response");
        check(path.contains(name ? "name=1" : "name=0") && path.contains("preview=1")==body, "request flags");
        Notification n = device.notifications.active.get("chat:a");
        check(n != null && (name ? "名字a" : "屁屁机").equals(n.extras.getCharSequence(Notification.EXTRA_TITLE)), "sender privacy");
        check((body ? "正文a" + clock : "你收到了一条新消息").equals(n.extras.getCharSequence(Notification.EXTRA_TEXT)), "text privacy");
        if ((name || body) && lock) check(n.visibility==Notification.VISIBILITY_PUBLIC, "public preview opt-in");
        else {
            check(n.publicVersion!=null && "屁屁机".equals(n.publicVersion.extras.getCharSequence(Notification.EXTRA_TITLE)), "lock-screen identity");
            check("你收到了一条新消息".equals(n.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT)), "lock-screen public text");
        }
        if (!name) check("你收到了一条新消息".equals(device.notifications.summary.extras.getCharSequence(Notification.EXTRA_TEXT)), "summary");
        if (!name && !body) {
            check(n.actions.isEmpty(), "anonymous notification must hide quick actions");
            check(n.getBubbleMetadata() == null, "anonymous notification must hide bubble metadata");
        } else {
            check(!n.actions.isEmpty(), "detailed notification must include quick actions");
            if (Build.VERSION.SDK_INT>=30) {
                check(!device.shortcuts.data.isEmpty(), "missing conversation shortcut");
                for (Notification card : device.notifications.active.values()) {
                    check((card.getBubbleMetadata() != null) == PhoneNotifications.prefs(device).getBoolean("bubbles_enabled", true), "bubble preference ignored");
                }
                for (ShortcutInfo info : device.shortcuts.data.values())
                    check(name ? info.label.toString().startsWith("名字") : info.label.equals("屁屁机"), "stale shortcut name");
            }
        }
    }

    public static void main(String[] args) throws Exception {
        installTransport();
        CookieManager.getInstance().value="pipi_session="+"a".repeat(64);
        for (int sdk : new int[]{29,30,35}) {
            Build.VERSION.SDK_INT = sdk;
            Activity device = new Activity();
            device.getSharedPreferences("pipi_phone_android", Context.MODE_PRIVATE).edit().putString("server_origin", SERVER).apply();
            check(PhoneNotifications.setEnabled(device, true), "enable");
            check(PhoneNotifications.previewEnabled(device) && PhoneNotifications.nameEnabled(device)
                    && PhoneNotifications.lockscreenDetailEnabled(device), "new installation defaults");
            expectFields(device, true, true, true);
            if (sdk >= 30) {
                PhoneNotifications.prefs(device).edit().putBoolean("bubbles_enabled", false)
                        .remove("ordinary_conversations_v1").apply();
                PhoneNotifications.setVisible(device, true);
                PhoneNotifications.setVisible(device, false);
                check(!PhoneNotifications.prefs(device).getBoolean("bubbles_enabled",true), "old opt-out lost");
                expectFields(device, true, true, true);
                PhoneNotifications.prefs(device).edit().remove("bubbles_enabled").apply();
            }
            long before = PhoneNotifications.currentGeneration(device);
            PhoneNotifications.setDetailsEnabled(device, false);
            check(PhoneNotifications.currentGeneration(device)==before+1, "one atomic revocation");
            check(!PhoneNotifications.nameEnabled(device) && !PhoneNotifications.previewEnabled(device)
                    && !PhoneNotifications.lockscreenDetailEnabled(device), "hide all details");
            expectFields(device, false, false, false);
            withNames = false;
            expectFields(device, false, true, false);
            // The next snapshot has a newer message, but only one unread entry.
            expectFields(device, false, true, false);
            var history = PhoneNotifications.class.getDeclaredField("RECENT_HISTORY");
            history.setAccessible(true);
            var items = (java.util.List<?>) ((java.util.Map<?,?>) history.get(null)).get("a");
            check(items.size() == 1, "previously read text stayed in the stack");
            check(("正文a" + clock).equals(((PhoneNotificationStyle.MessageItem) items.get(0)).text), "wrong stacked message retained");
            withNames = true;
            expectFields(device, true, false, false);
            expectFields(device, true, true, true);
            quiet = true;
            check(sync(device)>0, "quiet catch-up failed");
            Notification quietCard = device.notifications.active.get("chat:a");
            check("屁屁机".equals(quietCard.extras.getCharSequence(Notification.EXTRA_TITLE))
                    && "你收到了一条新消息".equals(quietCard.extras.getCharSequence(Notification.EXTRA_TEXT)),
                    "quiet catch-up replayed private content");
            check(quietCard.groupAlertBehavior==Notification.GROUP_ALERT_SUMMARY && quietCard.onlyAlertOnce,
                    "quiet catch-up alerted");
            Notification summary = device.notifications.summary;
            check(summary.groupAlertBehavior==Notification.GROUP_ALERT_CHILDREN && summary.onlyAlertOnce,
                    "summary alerted a second time");
            quiet = false;
            unchanged = true;
            for (int repeat=0; repeat<10; repeat++) check(sync(device)>0, "unrelated update");
            check(summary == device.notifications.summary, "unchanged summary was reposted");
            unchanged = false;
            dropA = true;
            check(sync(device)>0, "contact removal failed");
            awaitCleanup(device);
            check(!device.notifications.active.containsKey("chat:a"), "deleted contact notification remains");
            // Android also dismisses grouped children when an app cancels their summary.
            check(device.notifications.active.containsKey("chat:b") && device.notifications.summary != null,
                    "summary cancellation would dismiss the last unread chat");
            if (sdk>=30) {
                check(device.shortcuts.data.keySet().stream().noneMatch(id -> id.endsWith(":a")),
                        "deleted contact retained a shortcut");
                check(device.shortcuts.data.keySet().stream().anyMatch(id -> id.endsWith(":b")),
                        "unrelated shortcut was removed");
            }
            dropA = false;
            inFlight = () -> PhoneNotifications.setNameEnabled(device, false);
            check(sync(device)==-1 && device.notifications.active.isEmpty(), "late response from old preference");
            inFlight = null;
            awaitCleanup(device);
            expectFields(device, false, false, true);
            // When visible==true skips posting new messages, cursor must not advance past them.
            String savedCursor = PhoneNotifications.prefs(device).getString("cursor", "");
            PhoneNotifications.setVisible(device, true);
            check(sync(device) > 0, "visible sync failed");
            check(savedCursor.equals(PhoneNotifications.prefs(device).getString("cursor", "")), "visible sync must not consume unposted cursor");
            PhoneNotifications.setVisible(device, false);
            PhoneNotifications.setEnabled(device, false);
            awaitCleanup(device);
            check(device.shortcuts.data.isEmpty(), "logout retained a chat shortcut");
            PhoneNotifications.realtimeStarted(new Intent(device, PhoneNotificationsService.class)
                    .putExtra(PhoneNotifications.FOREGROUND_START, true));
        }
        Activity optedOut = new Activity();
        PhoneNotifications.prefs(optedOut).edit().putBoolean("preview_enabled", false).apply();
        PhoneNotifications.setVisible(optedOut, true);
        check(!PhoneNotifications.previewEnabled(optedOut) && !PhoneNotifications.nameEnabled(optedOut)
                && !PhoneNotifications.lockscreenDetailEnabled(optedOut), "old explicit opt out");
        Activity old = new Activity();
        PhoneNotifications.prefs(old).edit().putBoolean("preview_enabled", true).putLong("generation", 42).apply();
        old.notifications.notify("chat:old", 1, new Notification.Builder(old).setContentText("旧正文").build());
        old.shortcuts.pushDynamicShortcut(new ShortcutInfo.Builder(old,"chat:old").setShortLabel("旧名字").build());
        old.shortcuts.pushDynamicShortcut(new ShortcutInfo.Builder(old,"server-settings").setShortLabel("服务器设置").build());
        ShortcutInfo pinned = new ShortcutInfo.Builder(old,"chat:pinned").setShortLabel("已固定的名字").build();
        pinned.pinned = true;
        old.shortcuts.pushDynamicShortcut(pinned);
        PhoneNotifications.setVisible(old, true);
        awaitCleanup(old);
        check(PhoneNotifications.previewEnabled(old) && !PhoneNotifications.nameEnabled(old), "explicit upgrade preference");
        check(old.notifications.active.isEmpty(), "old notifications not retired");
        check(!old.shortcuts.data.containsKey("chat:old") && old.shortcuts.data.containsKey("server-settings"), "scoped removal");
        check(old.shortcuts.data.get("chat:pinned").label.equals("屁屁机"), "pinned label");
        System.out.println("PASS notification privacy: " + checks + " checks");
    }
}
