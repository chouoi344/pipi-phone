package com.pipiphone.app;

import android.app.Notification;
import android.app.Person;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.os.Build;

/** The public lock-screen version never contains a sender, avatar or message. */
final class PhoneNotificationStyle {
    static void apply(Notification.Builder builder,Notification publicVersion,String name,int unread,String preview,long at,Bitmap avatar) {
        String text=preview==null||preview.isEmpty()?"有 "+unread+" 条未读消息":preview;
        builder.setContentTitle(name).setContentText(text)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(publicVersion);
        if(avatar!=null)builder.setLargeIcon(avatar);
        if(Build.VERSION.SDK_INT>=28)Api28.apply(builder,name,text,at,avatar);
        else builder.setStyle(new Notification.BigTextStyle().bigText(text));
    }

    private static final class Api28 {
        static void apply(Notification.Builder builder,String name,String text,long at,Bitmap avatar) {
            Person.Builder sender=new Person.Builder().setName(name);
            if(avatar!=null)sender.setIcon(Icon.createWithBitmap(avatar));
            builder.setStyle(new Notification.MessagingStyle(new Person.Builder().setName("我").build())
                    .setGroupConversation(false).addMessage(text,at,sender.build()));
        }
    }
}
