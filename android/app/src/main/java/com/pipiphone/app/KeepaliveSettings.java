package com.pipiphone.app;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.Locale;

/** Local settings only. MainActivity validates the page origin and document token. */
final class KeepaliveSettings {
    private KeepaliveSettings() {}

    static String brandName(String manufacturer) {
        String name=manufacturer==null?"":manufacturer.toLowerCase(Locale.ROOT);
        if(name.contains("xiaomi")||name.contains("redmi")||name.contains("poco"))return "小米 / HyperOS";
        if(name.contains("honor"))return "荣耀";
        if(name.contains("huawei"))return "华为 / HarmonyOS";
        if(name.contains("oppo")||name.contains("realme")||name.contains("oneplus"))return "OPPO / 一加";
        if(name.contains("vivo")||name.contains("iqoo"))return "vivo / iQOO";
        return "Android";
    }

    static String[] instructions(String manufacturer) {
        String brand=brandName(manufacturer);
        if(brand.equals("小米 / HyperOS"))return new String[]{
                "在电池优化中允许屁屁机，减少锁屏后被暂停。",
                "打开「自启动管理」，找到屁屁机并允许自启动；如果使用本机模式，也可在应用信息中允许「闹钟和提醒」。",
                "在应用省电设置里选择「无限制」，在通知设置里开启悬浮通知和锁屏通知，并在最近任务中长按屁屁机并锁定。"};
        if(brand.equals("华为 / HarmonyOS")||brand.equals("荣耀"))return new String[]{
                "在电池优化中允许屁屁机，减少锁屏后被暂停。",
                "打开「应用启动管理」，关闭自动管理后允许自启动、关联启动和后台活动；本机模式可同时允许「闹钟和提醒」。",
                "在通知设置里开启横幅与锁屏显示，再在最近任务中下拉或长按屁屁机卡片并锁定，清理时保留它。"};
        if(brand.equals("OPPO / 一加"))return new String[]{
                "在电池优化中允许屁屁机，减少锁屏后被暂停。",
                "在「应用管理 → 自启动」中允许屁屁机（部分系统在手机管家里）；本机模式可同时允许「闹钟和提醒」。",
                "在「应用耗电管理」中允许后台活动，开启横幅与锁屏通知，并在最近任务中锁定屁屁机。"};
        if(brand.equals("vivo / iQOO"))return new String[]{
                "在电池优化中允许屁屁机，减少锁屏后被暂停。",
                "在 i管家「应用管理 → 权限管理 → 自启动」中允许屁屁机；本机模式可同时允许「闹钟和提醒」。",
                "在「后台耗电管理」中允许后台高耗电，开启悬浮和锁屏通知，并在最近任务中锁定屁屁机。"};
        return new String[]{
                "在电池优化中允许屁屁机，减少锁屏后被暂停。",
                "会打开应用信息；如果系统或手机管家有独立的「自动启动」开关，请允许屁屁机。没有这一项可以直接跳过。本机模式可同时允许「闹钟和提醒」。",
                "会打开应用信息，请点进「电池」，选择「不受限制」或「允许后台运行」；也请在通知里打开横幅与锁屏显示，最近任务有锁定功能时可一并锁定。"};
    }

    static String handle(MainActivity activity,String raw) {
        try {
            if(raw==null||raw.length()>1024)return failure("设置请求无效");
            JSONObject command=new JSONObject(raw);String action=command.optString("action","");
            if(action.equals("get")&&command.length()==1)return info(activity).toString();
            if(action.equals("test")&&command.length()==1){
                String error=PhoneNotifications.sendTest(activity);
                return error.isEmpty()?info(activity).toString():failure(error);
            }
            if(action.equals("details")&&command.length()==2&&command.opt("enabled") instanceof Boolean){
                PhoneNotifications.setDetailsEnabled(activity,command.getBoolean("enabled"));
                return info(activity).toString();
            }
            if(action.equals("name")&&command.length()==2&&command.opt("enabled") instanceof Boolean){
                PhoneNotifications.setNameEnabled(activity,command.getBoolean("enabled"));
                return info(activity).toString();
            }
            if(action.equals("preview")&&command.length()==2&&command.opt("enabled") instanceof Boolean){
                PhoneNotifications.setPreviewEnabled(activity,command.getBoolean("enabled"));
                return info(activity).toString();
            }
            if(action.equals("lockscreen_detail")&&command.length()==2&&command.opt("enabled") instanceof Boolean){
                PhoneNotifications.setLockscreenDetailEnabled(activity,command.getBoolean("enabled"));
                return info(activity).toString();
            }
            if((action.equals("foregroundSound")||action.equals("foregroundVibration"))&&command.length()==2&&command.opt("enabled") instanceof Boolean){
                ForegroundAlerts.set(activity,action,command.getBoolean("enabled"));
                return info(activity).toString();
            }
            if(action.equals("toggle")&&command.length()==2&&command.opt("enabled") instanceof Boolean){
                activity.toggleNotificationsFromPage(command.getBoolean("enabled"));
                return info(activity).toString();
            }
            if(action.equals("open")&&command.length()==2){
                String step=command.optString("step","");
                if(!step.equals("battery")&&!step.equals("autostart")&&!step.equals("background")&&!step.equals("notification_channel"))return failure("设置步骤无效");
                String route=open(activity,step);
                return new JSONObject().put("ok",route!=null).put("opened",route!=null).put("route",route==null?"":route)
                        .put("error",route==null?"未能打开系统设置，请在手机设置中搜索屁屁机。":"").toString();
            }
            return failure("设置请求无效");
        } catch(JSONException error) { return failure("设置请求格式无效"); }
    }

    private static JSONObject info(Context context) throws JSONException {
        PowerManager power=(PowerManager)context.getSystemService(Context.POWER_SERVICE);
        String manufacturer=Build.MANUFACTURER;String[] details=instructions(manufacturer);
        JSONArray steps=new JSONArray();String[] ids={"battery","autostart","background"},titles={"1. 允许后台运行",brandName(manufacturer).equals("Android")?"2. 查看自启动（可跳过）":"2. 允许自动启动",brandName(manufacturer).equals("Android")?"3. 允许电池后台运行":"3. 清理时保留屁屁机"};
        for(int index=0;index<ids.length;index++)steps.put(new JSONObject().put("id",ids[index]).put("title",titles[index]).put("detail",details[index]));
        boolean channelSupported=Build.VERSION.SDK_INT>=26,channelReady=false;
        int importance=-1;
        if(channelSupported){
            NotificationManager manager=(NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
            NotificationChannel channel=manager==null?null:manager.getNotificationChannel(PhoneNotifications.MESSAGE_CHANNEL);
            if(channel!=null)importance=channel.getImportance();
            channelReady=manager!=null&&manager.areNotificationsEnabled()&&importance>=NotificationManager.IMPORTANCE_HIGH;
        }
        return new JSONObject().put("ok",true).put("manufacturer",manufacturer).put("brand",brandName(manufacturer))
                .put("batteryExempt",power!=null&&power.isIgnoringBatteryOptimizations(context.getPackageName()))
                .put("supportsNotificationDetails",true)
                .put("nameEnabled",PhoneNotifications.nameEnabled(context))
                .put("previewEnabled",PhoneNotifications.previewEnabled(context))
                .put("lockscreenDetailEnabled",PhoneNotifications.lockscreenDetailEnabled(context))
                .put("foregroundAlerts",true)
                .put("foregroundSound",ForegroundAlerts.enabled(context,"foregroundSound"))
                .put("foregroundVibration",ForegroundAlerts.enabled(context,"foregroundVibration"))
                .put("steps",steps)
                .put("channelReady",channelReady).put("notificationChannelSupported",channelSupported)
                .put("notificationsEnabled",PhoneNotifications.isEnabled(context))
                .put("permissionAllowed",PhoneNotifications.canNotify(context))
                .put("channelImportance",importance)
                .put("systemPush",FcmTransport.active(context))
                .put("lastNotificationCheck",PhoneNotifications.lastCheck(context))
                .put("lastNotificationTest",PhoneNotifications.lastTest(context))
                .put("supportsNotificationTest",true)
                .put("notificationsStatus",PhoneNotifications.status(context))
                .put("localMode",AppMode.isLocal(context))
                .put("exactAlarmAllowed",LocalWakeAlarm.canScheduleExact(context));
    }

    private static String open(MainActivity activity,String step) {
        String pkg=activity.getPackageName(),brand=brandName(Build.MANUFACTURER);
        if(step.equals("notification_channel")){
            if(Build.VERSION.SDK_INT>=26&&PhoneNotifications.canNotify(activity)&&start(activity,new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE,pkg).putExtra(Settings.EXTRA_CHANNEL_ID,PhoneNotifications.MESSAGE_CHANNEL)))return "好友消息通知设置";
            if(start(activity,new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,pkg)))return "应用通知设置";
        } else if(step.equals("battery")){
            PowerManager power=(PowerManager)activity.getSystemService(Context.POWER_SERVICE);
            if((power==null || !power.isIgnoringBatteryOptimizations(pkg)) && start(activity,new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,Uri.parse("package:"+pkg))))return "电池优化设置";
            if(start(activity,new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)))return "电池优化列表";
        } else {
            String[][] targets=new String[0][];
            if(brand.equals("小米 / HyperOS"))targets=step.equals("autostart")?new String[][]{{"com.miui.securitycenter","com.miui.permcenter.autostart.AutoStartManagementActivity"}}:new String[][]{{"com.miui.powerkeeper","com.miui.powerkeeper.ui.HiddenAppsConfigActivity"}};
            else if(brand.equals("华为 / HarmonyOS"))targets=new String[][]{{"com.huawei.systemmanager","com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},{"com.huawei.systemmanager","com.huawei.systemmanager.optimize.process.ProtectActivity"}};
            else if(brand.equals("荣耀"))targets=new String[][]{{"com.hihonor.systemmanager","com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},{"com.huawei.systemmanager","com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"}};
            else if(brand.equals("OPPO / 一加"))targets=step.equals("autostart")?new String[][]{{"com.coloros.safecenter","com.coloros.safecenter.permission.startup.StartupAppListActivity"},{"com.oplus.safecenter","com.oplus.safecenter.startupapp.StartupAppListActivity"}}:new String[][]{{"com.coloros.oppoguardelf","com.coloros.powermanager.fuelgaue.PowerUsageModelActivity"}};
            else if(brand.equals("vivo / iQOO"))targets=step.equals("autostart")?new String[][]{{"com.vivo.permissionmanager","com.vivo.permissionmanager.activity.BgStartUpManagerActivity"},{"com.iqoo.secure","com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"}}:new String[][]{{"com.vivo.abe","com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"}};
            for(String[] target:targets){
                Intent intent=new Intent().setComponent(new ComponentName(target[0],target[1])).putExtra("package_name",pkg).putExtra("packageName",pkg).putExtra("package_label",activity.getApplicationInfo().loadLabel(activity.getPackageManager()));
                if(start(activity,intent))return step.equals("autostart")?"自动启动设置":"后台运行设置";
            }
        }
        if(start(activity,new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+pkg))))return "应用信息";
        if(start(activity,new Intent(Settings.ACTION_SETTINGS)))return "系统设置";
        return null;
    }

    private static boolean start(MainActivity activity,Intent intent) {
        try { activity.startActivity(intent);return true; }
        catch(ActivityNotFoundException|SecurityException unavailable) { return false; }
    }
    private static String failure(String message) {
        try{return new JSONObject().put("ok",false).put("error",message).toString();}
        catch(JSONException impossible){throw new IllegalStateException(impossible);}
    }
}
