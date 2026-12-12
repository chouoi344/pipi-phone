package com.pipiphone.app;

import android.app.Notification;
import android.app.Person;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.os.Build;
import java.util.Collections;
import java.util.List;

/** Formats chat notifications with stacked MessagingStyle and explicit lock-screen privacy control. */
final class PhoneNotificationStyle {
    static final class MessageItem {
        final String text;
        final long at;
        final String id;
        MessageItem(String text, long at) {
            this(text,at,"");
        }
        MessageItem(String text, long at, String id) {
            this.text = text;
            this.at = at;
            this.id = id;
        }
    }

    /** Legacy 7-argument entrypoint preserved for strict private lock-screen behavior and existing tests. */
    static void apply(Notification.Builder builder, Notification publicVersion, String name, int unread, String preview, long at, Bitmap avatar) {
        String text = preview == null || preview.isEmpty() ? "有 " + unread + " 条未读消息" : preview;
        apply(builder, publicVersion, name, unread, Collections.singletonList(new MessageItem(text, at)), avatar, false);
    }

    static void apply(Notification.Builder builder, Notification publicVersion, String name, int unread, List<MessageItem> items, Bitmap avatar, boolean lockscreenPublic) {
        String latestText = "有 " + unread + " 条未读消息";
        long latestAt = System.currentTimeMillis();
        if (items != null && !items.isEmpty()) {
            MessageItem last = items.get(items.size() - 1);
            if (last.text != null && !last.text.isEmpty()) latestText = last.text;
            latestAt = last.at;
        }
        builder.setContentTitle(name).setContentText(latestText);
        if (lockscreenPublic) {
            builder.setVisibility(Notification.VISIBILITY_PUBLIC);
        } else {
            builder.setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion);
        }
        if (avatar != null) builder.setLargeIcon(avatar);
        if (Build.VERSION.SDK_INT >= 28) {
            Api28.apply(builder, name, items, latestText, latestAt, avatar);
        } else {
            StringBuilder joined = new StringBuilder();
            if (items != null && items.size() > 1) {
                for (int i = 0; i < items.size(); i++) {
                    if (i > 0) joined.append('\n');
                    joined.append(items.get(i).text);
                }
            } else {
                joined.append(latestText);
            }
            builder.setStyle(new Notification.BigTextStyle().bigText(joined.toString()));
        }
    }

    private static final class Api28 {
        static void apply(Notification.Builder builder, String name, List<MessageItem> items, String fallbackText, long fallbackAt, Bitmap avatar) {
            Person.Builder senderBuilder = new Person.Builder().setName(name);
            if (avatar != null) senderBuilder.setIcon(Icon.createWithBitmap(avatar));
            Person sender = senderBuilder.build();
            Notification.MessagingStyle style = new Notification.MessagingStyle(new Person.Builder().setName("我").build())
                    .setGroupConversation(false);
            if (items != null && !items.isEmpty()) {
                for (MessageItem item : items) {
                    if (item.text != null && !item.text.isEmpty()) style.addMessage(item.text, item.at, sender);
                }
            } else {
                style.addMessage(fallbackText, fallbackAt, sender);
            }
            builder.setStyle(style);
        }
    }
}
