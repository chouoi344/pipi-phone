package com.pipiphone.app;
import org.json.JSONObject;
final class KeepaliveSettingsTest {
    private static int checks;
    private static void check(boolean value,String message){checks++;if(!value)throw new AssertionError(message);}
    public static void main(String[] args)throws Exception{
        MainActivity activity=new MainActivity();
        String[][] brands={{"Xiaomi","小米 / HyperOS"},{"Redmi","小米 / HyperOS"},{"POCO","小米 / HyperOS"},{"HUAWEI","华为 / HarmonyOS"},{"HONOR","荣耀"},{"OPPO","OPPO / 一加"},{"realme","OPPO / 一加"},{"OnePlus","OPPO / 一加"},{"vivo","vivo / iQOO"},{"iQOO","vivo / iQOO"},{"Google","Android"}};
        for(String[] brand:brands){android.os.Build.MANUFACTURER=brand[0];JSONObject state=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}"));check(state.getString("brand").equals(brand[1]),"manufacturer "+brand[0]+": expected "+brand[1]+", got "+state.getString("brand"));check(state.getJSONArray("steps").length()==3,"exactly three steps");check(state.getBoolean("previewEnabled")&&state.getBoolean("nameEnabled")&&state.getBoolean("lockscreenDetailEnabled")&&state.getBoolean("supportsNotificationDetails"),"new native installation has details");}
        android.os.Build.MANUFACTURER="Google";
        JSONObject generic=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}"));
        check(generic.getBoolean("foregroundAlerts")&&generic.getBoolean("foregroundSound")&&generic.getBoolean("foregroundVibration"),"sound and vibration default on");
        JSONObject silent=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"foregroundSound\",\"enabled\":false}"));
        check(!silent.getBoolean("foregroundSound")&&silent.getBoolean("foregroundVibration"),"sound is independent");
        JSONObject quiet=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"foregroundVibration\",\"enabled\":false}"));
        check(!quiet.getBoolean("foregroundSound")&&!quiet.getBoolean("foregroundVibration"),"vibration is independent");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"foregroundSound\",\"enabled\":\"true\"}")).getBoolean("ok"),"reject non-boolean values");
        check(generic.getJSONArray("steps").getJSONObject(1).getString("detail").contains("会打开应用信息")&&generic.getJSONArray("steps").getJSONObject(1).getString("detail").contains("直接跳过"),"generic autostart names the actual fallback and optional step");
        check(generic.getJSONArray("steps").getJSONObject(2).getString("title").contains("电池")&&generic.getJSONArray("steps").getJSONObject(2).getString("detail").contains("请点进「电池」"),"generic background guide names the actual battery action");
        check(generic.getBoolean("permissionAllowed")&&generic.getInt("channelImportance")==-1,"app permission and channel are distinct");
        check(generic.getBoolean("exactAlarmAllowed"),"exact alarm allowed reported when granted");
        LocalWakeAlarm.exactAllowed=false;
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}")).getBoolean("exactAlarmAllowed"),"exact alarm false reported when revoked");
        LocalWakeAlarm.exactAllowed=true;
        check(generic.getJSONArray("steps").getJSONObject(1).getString("detail").contains("闹钟和提醒"),"guidance mentions offline exact alarm permission");
        check(generic.getJSONArray("steps").getJSONObject(2).getString("detail").contains("锁屏"),"guidance mentions lockscreen notifications");
        JSONObject preview=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"test\"}"));
        check(preview.getLong("lastNotificationTest")==456 && preview.getLong("lastNotificationCheck")==123 && !preview.getBoolean("systemPush"),"test and sync timestamps must differ");
        JSONObject missingChannel=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}"));check(missingChannel.getBoolean("notificationChannelSupported"),"API 26+ exposes channel controls");check(!missingChannel.getBoolean("channelReady"),"a missing channel still needs setup");
        activity.notifications.channel=new android.app.NotificationChannel(PhoneNotifications.MESSAGE_CHANNEL,"好友新消息",android.app.NotificationManager.IMPORTANCE_HIGH);
        check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}")).getBoolean("channelReady"),"high importance and enabled app notifications are ready");check(activity.notifications.queriedChannel.equals(PhoneNotifications.MESSAGE_CHANNEL),"only the actual friend message channel is checked");
        activity.notifications.enabled=false;check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}")).getBoolean("channelReady"),"the app notification master switch must be on");activity.notifications.enabled=true;
        activity.notifications.channel.setImportance(android.app.NotificationManager.IMPORTANCE_DEFAULT);check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}")).getBoolean("channelReady"),"default importance does not promise a heads-up banner");activity.notifications.channel.setImportance(android.app.NotificationManager.IMPORTANCE_HIGH);
        JSONObject channel=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"notification_channel\"}"));check(channel.getString("route").equals("好友消息通知设置"),"opens the friend message channel");android.content.Intent intent=activity.intents.get(activity.intents.size()-1);check(intent.action.equals(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS),"uses the channel settings action");check(intent.extras.get(android.provider.Settings.EXTRA_APP_PACKAGE).equals(activity.getPackageName()),"channel settings use this app package");check(intent.extras.get(android.provider.Settings.EXTRA_CHANNEL_ID).equals(PhoneNotifications.MESSAGE_CHANNEL),"channel settings use the real message channel ID");
        activity.denyChannel=true;check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"notification_channel\"}")).getString("route").equals("应用通知设置"),"unavailable channel settings fall back to app notifications");activity.denyAppNotifications=true;check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"notification_channel\"}")).getString("route").equals("应用信息"),"unavailable notification settings fall back to app details");activity.denyChannel=false;activity.denyAppNotifications=false;
        android.os.Build.VERSION.SDK_INT=25;activity.actions.clear();JSONObject legacy=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}"));check(!legacy.getBoolean("notificationChannelSupported")&&!legacy.getBoolean("channelReady"),"pre-26 does not claim channel support");check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"notification_channel\"}")).getString("route").equals("应用通知设置"),"pre-26 opens the app notification fallback");check(!activity.actions.contains(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS),"pre-26 never starts an unavailable channel action");check(legacy.getJSONArray("steps").length()==3,"the channel guide remains outside the three original steps");android.os.Build.VERSION.SDK_INT=35;
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"preview\",\"enabled\":false}")).getBoolean("previewEnabled"),"the native preference changes");check(PhoneNotifications.changes==1,"one preference setter");
        JSONObject name=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"name\",\"enabled\":true}"));
        check(name.getBoolean("nameEnabled")&&!name.getBoolean("previewEnabled"),"only show identity when requested");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"name\",\"enabled\":\"false\"}")).getBoolean("ok")&&PhoneNotifications.nameEnabled(activity),"reject a string name preference");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"preview\",\"enabled\":\"true\"}")).getBoolean("ok"),"reject string booleans");check(!PhoneNotifications.previewEnabled(activity),"a rejected write does not alter preference");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"not json")).getBoolean("ok"),"malformed input reports failure");check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\",\"extra\":true}")).getBoolean("ok"),"unexpected input is rejected");
        activity.power.exempt=true;check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}")).getBoolean("batteryExempt"),"real system exemption getter");
        activity.denyBattery=true;JSONObject battery=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}"));check(battery.getBoolean("opened"),"battery fallback opens");check(battery.getString("route").equals("电池优化列表"),"the result names the actual fallback");
        activity.power.exempt=false;activity.denyBattery=false;activity.denyBatteryList=false;activity.actions.clear();check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}")).getString("route").equals("电池优化设置"),"non-exempt may request optimization exemption");check(activity.actions.get(0).equals("request-battery"),"wrong first request");
        activity.power.exempt=true;activity.actions.clear();check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}")).getString("route").equals("电池优化列表"),"already exempt opens list");check(!activity.actions.contains("request-battery"),"exempt device was asked to grant again");activity.denyBatteryList=true;activity.actions.clear();check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}")).getString("route").equals("应用信息"),"exempt fallback opens app details");activity.denyBatteryList=false;
        android.os.Build.MANUFACTURER="Xiaomi";activity.components.add("com.miui.securitycenter/com.miui.permcenter.autostart.AutoStartManagementActivity");check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"autostart\"}")).getString("route").equals("自动启动设置"),"reachable OEM component opens");
        for(String[] brand:brands){android.os.Build.MANUFACTURER=brand[0];activity.components.clear();JSONObject opened=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"background\"}"));check(opened.getBoolean("opened"),"unavailable OEM setting has a reachable standard fallback");check(opened.getString("route").equals("应用信息"),"fallback does not claim the OEM setting was found");}
        activity.denyAll=true;check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"autostart\"}")).getBoolean("ok"),"no available activity is a visible failure");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"notification_channel\"}")).getBoolean("ok"),"unavailable notification and fallback pages report failure");
        for(boolean value:new boolean[]{false,true}){
            JSONObject next=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"details\",\"enabled\":"+value+"}"));
            check(next.getBoolean("nameEnabled")==value && next.getBoolean("previewEnabled")==value &&
                    next.getBoolean("lockscreenDetailEnabled")==value,"combined notification details");
        }
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"details\",\"enabled\":\"true\"}")).getBoolean("ok"),"details require a boolean");
        System.out.println("KeepaliveSettingsTest PASS checks="+checks);
    }
}
