package com.pipiphone.app;
import org.json.JSONObject;
final class KeepaliveSettingsTest {
    private static int checks;
    private static void check(boolean value,String message){checks++;if(!value)throw new AssertionError(message);}
    public static void main(String[] args)throws Exception{
        MainActivity activity=new MainActivity();
        String[][] brands={{"Xiaomi","小米 / HyperOS"},{"Redmi","小米 / HyperOS"},{"POCO","小米 / HyperOS"},{"HUAWEI","华为 / HarmonyOS"},{"HONOR","荣耀"},{"OPPO","OPPO / 一加"},{"realme","OPPO / 一加"},{"OnePlus","OPPO / 一加"},{"vivo","vivo / iQOO"},{"iQOO","vivo / iQOO"},{"Google","Android"}};
        for(String[] brand:brands){android.os.Build.MANUFACTURER=brand[0];JSONObject state=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}"));check(state.getString("brand").equals(brand[1]),"manufacturer "+brand[0]+": expected "+brand[1]+", got "+state.getString("brand"));check(state.getJSONArray("steps").length()==3,"exactly three steps");check(!state.getBoolean("previewEnabled"),"native preview is off by default");}
        check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"preview\",\"enabled\":true}")).getBoolean("previewEnabled"),"the native preference changes");check(PhoneNotifications.changes==1,"one preference setter");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"preview\",\"enabled\":\"false\"}")).getBoolean("ok"),"reject string booleans");check(PhoneNotifications.previewEnabled(activity),"a rejected write does not alter preference");
        check(!new JSONObject(KeepaliveSettings.handle(activity,"not json")).getBoolean("ok"),"malformed input reports failure");check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\",\"extra\":true}")).getBoolean("ok"),"unexpected input is rejected");
        activity.power.exempt=true;check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"get\"}")).getBoolean("batteryExempt"),"real system exemption getter");
        activity.denyBattery=true;JSONObject battery=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}"));check(battery.getBoolean("opened"),"battery fallback opens");check(battery.getString("route").equals("电池优化列表"),"the result names the actual fallback");
        activity.power.exempt=false;activity.denyBattery=false;activity.denyBatteryList=false;activity.actions.clear();check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}")).getString("route").equals("电池优化设置"),"non-exempt may request optimization exemption");check(activity.actions.get(0).equals("request-battery"),"wrong first request");
        activity.power.exempt=true;activity.actions.clear();check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}")).getString("route").equals("电池优化列表"),"already exempt opens list");check(!activity.actions.contains("request-battery"),"exempt device was asked to grant again");activity.denyBatteryList=true;activity.actions.clear();check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"battery\"}")).getString("route").equals("应用信息"),"exempt fallback opens app details");activity.denyBatteryList=false;
        android.os.Build.MANUFACTURER="Xiaomi";activity.components.add("com.miui.securitycenter/com.miui.permcenter.autostart.AutoStartManagementActivity");check(new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"autostart\"}")).getString("route").equals("自动启动设置"),"reachable OEM component opens");
        for(String[] brand:brands){android.os.Build.MANUFACTURER=brand[0];activity.components.clear();JSONObject opened=new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"background\"}"));check(opened.getBoolean("opened"),"unavailable OEM setting has a reachable standard fallback");check(opened.getString("route").equals("应用信息"),"fallback does not claim the OEM setting was found");}
        activity.denyAll=true;check(!new JSONObject(KeepaliveSettings.handle(activity,"{\"action\":\"open\",\"step\":\"autostart\"}")).getBoolean("ok"),"no available activity is a visible failure");
        System.out.println("KeepaliveSettingsTest PASS checks="+checks);
    }
}
