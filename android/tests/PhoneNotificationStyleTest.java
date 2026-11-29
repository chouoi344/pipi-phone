package com.pipiphone.app;

import android.app.Notification;
import android.graphics.Bitmap;
import android.os.Build;

public final class PhoneNotificationStyleTest {
    static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
    public static void main(String[] args){
        int passed=0;
        for(int sdk:new int[]{23,27,28,35})for(boolean preview:new boolean[]{false,true}){
            Build.VERSION.SDK_INT=sdk;
            Notification publicVersion=new Notification.Builder().setContentTitle("小手机").setContentText("收到好友新消息").build();
            Bitmap avatar=preview?new Bitmap():null;Notification.Builder builder=new Notification.Builder();
            PhoneNotificationStyle.apply(builder,publicVersion,"好友私密姓名",3,preview?"真实自然预览":null,12345,avatar);
            Notification result=builder.build();check(result.visibility==Notification.VISIBILITY_PRIVATE,"private visibility");check(result.publicVersion==publicVersion,"public version lost");
            check(publicVersion.title.equals("小手机")&&publicVersion.text.equals("收到好友新消息")&&publicVersion.largeIcon==null&&publicVersion.style==null,"locked public version leaked identity or content");
            String text=preview?"真实自然预览":"有 3 条未读消息";check(result.text.equals(text),"wrong preview preference");check(result.largeIcon==avatar,"wrong private avatar");
            if(sdk>=28){check(result.style instanceof Notification.MessagingStyle,"MessagingStyle missing");Notification.MessagingStyle style=(Notification.MessagingStyle)result.style;check(style.text.equals(text)&&style.at==12345&&style.sender.name.equals("好友私密姓名")&&!style.group,"message identity/order lost");check(style.title==null,"one-to-one title must come from the sender without a repeated conversation prefix");check((style.sender.icon!=null)==preview,"Person icon preference lost");}
            else{check(result.style instanceof Notification.BigTextStyle,"old SDK fallback missing");check(((Notification.BigTextStyle)result.style).text.equals(text),"BigText content lost");}
            passed++;
        }
        System.out.println("PASS private notification styles: "+passed+" SDK/preference cases");
    }
}
