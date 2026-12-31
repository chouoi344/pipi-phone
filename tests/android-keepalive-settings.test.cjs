// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),jdk=process.env.JAVA_HOME||'C:/Program Files/Eclipse Adoptium/jdk-17.0.21.10002-hotspot',jar=process.env.PIPI_ANDROID_TEST_JSON_JAR||require('node:path').join(require('node:os').homedir(),'.codex','standalone-android','json-20240303.jar');
const binary=name=>path.join(jdk,'bin',name+(process.platform==='win32'?'.exe':''));
test('real KeepaliveSettings Java selects all OEM profiles, changes the actual preference accessor and reports reachable fallbacks',{skip:!fs.existsSync(binary('javac'))||!fs.existsSync(jar)},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-keepalive-java-')),classes=path.join(dir,'classes');
 const stubs={
  'android/content/ActivityNotFoundException.java':'package android.content;public class ActivityNotFoundException extends RuntimeException {}',
  'android/content/ComponentName.java':'package android.content;public class ComponentName {public final String value;public ComponentName(String p,String c){value=p+"/"+c;}}',
  'android/net/Uri.java':'package android.net;public class Uri {public static Uri parse(String value){return new Uri();}}',
  'android/content/Intent.java':'package android.content;public class Intent {public final java.util.Map<String,String> extras=new java.util.HashMap<>();public String action;public ComponentName component;public Intent(){}public Intent(String action){this.action=action;}public Intent(String action,android.net.Uri data){this.action=action;}public Intent setComponent(ComponentName component){this.component=component;return this;}public Intent putExtra(String key,String value){extras.put(key,value);return this;}public Intent putExtra(String key,CharSequence value){return this;}}',
  'android/content/pm/PackageManager.java':'package android.content.pm;public class PackageManager {}',
  'android/content/pm/ApplicationInfo.java':'package android.content.pm;public class ApplicationInfo {public CharSequence loadLabel(PackageManager manager){return "屁屁机";}}',
  'android/content/Context.java':'package android.content;public class Context {public static final String POWER_SERVICE="power",NOTIFICATION_SERVICE="notification";public final android.app.NotificationManager notifications=new android.app.NotificationManager();public final android.os.PowerManager power=new android.os.PowerManager();public Object getSystemService(String name){return NOTIFICATION_SERVICE.equals(name)?notifications:power;}public String getPackageName(){return "com.pipiphone.app";}public android.content.pm.PackageManager getPackageManager(){return new android.content.pm.PackageManager();}public android.content.pm.ApplicationInfo getApplicationInfo(){return new android.content.pm.ApplicationInfo();}}',
  'android/app/NotificationChannel.java':'package android.app;public class NotificationChannel {private int importance;public NotificationChannel(String id,String name,int importance){this.importance=importance;}public int getImportance(){return importance;}public void setImportance(int value){importance=value;}}',
  'android/app/NotificationManager.java':'package android.app;public class NotificationManager {public static final int IMPORTANCE_NONE=0,IMPORTANCE_DEFAULT=3,IMPORTANCE_HIGH=4;public boolean enabled=true;public NotificationChannel channel;public String queriedChannel;public boolean areNotificationsEnabled(){return enabled;}public NotificationChannel getNotificationChannel(String id){queriedChannel=id;return channel;}}',
  'android/os/Build.java':'package android.os;public class Build {public static String MANUFACTURER="Google";public static class VERSION {public static int SDK_INT=35;}}',
  'android/os/PowerManager.java':'package android.os;public class PowerManager {public boolean exempt;public boolean isIgnoringBatteryOptimizations(String name){return exempt;}}',
  'android/provider/Settings.java':'package android.provider;public class Settings {public static final String ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS="request-battery",ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS="battery-list",ACTION_APPLICATION_DETAILS_SETTINGS="app-details",ACTION_SETTINGS="settings",ACTION_CHANNEL_NOTIFICATION_SETTINGS="channel-notifications",ACTION_APP_NOTIFICATION_SETTINGS="app-notifications",EXTRA_APP_PACKAGE="app-package",EXTRA_CHANNEL_ID="channel-id";}',
  'com/pipiphone/app/AppMode.java':'package com.pipiphone.app;final class AppMode {static boolean local;static boolean isLocal(android.content.Context context){return local;}}',
  'com/pipiphone/app/LocalWakeAlarm.java':'package com.pipiphone.app;final class LocalWakeAlarm {static boolean exactAllowed=true;static boolean canScheduleExact(android.content.Context context){return exactAllowed;}}',
  'com/pipiphone/app/MainActivity.java':'package com.pipiphone.app;public class MainActivity extends android.content.Context {public boolean denyBattery,denyBatteryList,denyChannel,denyAppNotifications,denyAll;public final java.util.List<android.content.Intent> intents=new java.util.ArrayList<>();public final java.util.List<String> actions=new java.util.ArrayList<>();public final java.util.Set<String> components=new java.util.HashSet<>();boolean toggleNotificationsFromPage(boolean enabled){PhoneNotifications.enabled=enabled;return enabled;}public void startActivity(android.content.Intent intent){actions.add(intent.action);intents.add(intent);if(denyChannel&&android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS.equals(intent.action))throw new android.content.ActivityNotFoundException();if(denyAppNotifications&&android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS.equals(intent.action))throw new android.content.ActivityNotFoundException();if(denyBatteryList&&android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS.equals(intent.action))throw new android.content.ActivityNotFoundException();if(denyAll)throw new android.content.ActivityNotFoundException();if(intent.component!=null&&!components.contains(intent.component.value))throw new android.content.ActivityNotFoundException();if(denyBattery&&android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS.equals(intent.action))throw new SecurityException();}}',
  'com/pipiphone/app/FcmTransport.java':'package com.pipiphone.app;final class FcmTransport {static boolean active(android.content.Context context){return false;}}',
  'com/pipiphone/app/ForegroundAlerts.java':'package com.pipiphone.app;final class ForegroundAlerts { static final java.util.Map<String,Boolean> flags=new java.util.HashMap<>();static void set(android.content.Context c,String k,boolean v){flags.put(k,v);}static boolean enabled(android.content.Context c,String k){return flags.getOrDefault(k,true);} }',
  'com/pipiphone/app/PhoneNotifications.java':'package com.pipiphone.app;final class PhoneNotifications {static final String MESSAGE_CHANNEL="pipi_chat_messages_v2";static long lastCheck(android.content.Context context){return 123;}static long lastTest(android.content.Context context){return 456;}static String sendTest(android.content.Context context){return "";}static boolean canNotify(android.content.Context context){return context.notifications.enabled;}static boolean preview=true,name=true;static void setDetailsEnabled(android.content.Context context,boolean value){preview=name=lockscreenDetail=value;changes++;}static boolean nameEnabled(android.content.Context context){return name;}static void setNameEnabled(android.content.Context context,boolean value){name=value;changes++;}static boolean lockscreenDetail=true;static boolean bubbles=true;static boolean enabled=true;static int changes;static boolean previewEnabled(android.content.Context context){return preview;}static void setPreviewEnabled(android.content.Context context,boolean value){preview=value;changes++;}static boolean lockscreenDetailEnabled(android.content.Context context){return lockscreenDetail;}static void setLockscreenDetailEnabled(android.content.Context context,boolean value){lockscreenDetail=value;changes++;}static boolean bubblesSupported(){return android.os.Build.VERSION.SDK_INT>=30;}static boolean bubblesEnabled(android.content.Context context){return bubblesSupported()&&bubbles;}static void setBubblesEnabled(android.content.Context context,boolean value){bubbles=value;changes++;}static boolean isEnabled(android.content.Context context){return enabled;}static String status(android.content.Context context){return enabled?"本机后台运行中":"已关闭";}}'
 };
 try{fs.mkdirSync(classes);const files=[];for(const [name,body]of Object.entries(stubs)){const target=path.join(dir,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,body);files.push(target);}files.push(path.join(root,'android/app/src/main/java/com/pipiphone/app/KeepaliveSettings.java'),path.join(root,'android/tests/KeepaliveSettingsTest.java'));execFileSync(binary('javac'),['-encoding','UTF-8','-cp',jar,'-d',classes,...files],{encoding:'utf8'});const output=execFileSync(binary('java'),['-cp',classes+path.delimiter+jar,'com.pipiphone.app.KeepaliveSettingsTest'],{encoding:'utf8'});assert.match(output,/PASS checks=\d+/);console.log(output.trim());}
 finally{assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-keepalive-java-/);fs.rmSync(dir,{recursive:true,force:true});}
});

test('production ForegroundAlerts respects Android sound, device focus, interruption settings and system dedup',{skip:!fs.existsSync(binary('javac'))},()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-alert-java-'));
 // Compile the native implementation against deterministic Android service doubles.
 const stubs={
  'android.content.Context':'public class Context {public Context getApplicationContext(){return this;}}',
  'android.app.Activity':`public class Activity extends android.content.Context {
    public boolean focused=true;public boolean hasWindowFocus(){return focused;}
    public final java.util.Map<Class<?>,Object> services=new java.util.HashMap<>();
    public <T> T getSystemService(Class<T> type){return type.cast(services.get(type));}
  }`,
  'android.app.KeyguardManager':'public class KeyguardManager { public boolean locked;public boolean isKeyguardLocked(){return locked;} }',
  'android.app.NotificationManager':'public class NotificationManager {public static final int INTERRUPTION_FILTER_ALL=1;public int mode=1;public int getCurrentInterruptionFilter(){return mode;} }',
  'android.os.SystemClock':'public class SystemClock {public static long now;public static long elapsedRealtime(){return now;}}',
  'android.os.PowerManager':'public class PowerManager {public boolean interactive=true;public boolean isInteractive(){return interactive;}}',
  'android.os.VibrationEffect':'public class VibrationEffect {public static VibrationEffect createOneShot(long ms,int strength){if(ms>60||strength>100)throw new AssertionError();return new VibrationEffect();}}',
  'android.os.Vibrator':'public class Vibrator {public int hits;public boolean hasVibrator(){return true;}public void vibrate(VibrationEffect e,android.media.AudioAttributes a){hits++;}}',
  'android.media.AudioManager':`public class AudioManager {
    public static final int RINGER_MODE_SILENT=0,RINGER_MODE_NORMAL=2,STREAM_NOTIFICATION=5;
    public int mode=2,volume=5;public int getRingerMode(){return mode;}
    public int getStreamVolume(int stream){if(stream!=5)throw new AssertionError();return volume;}
  }`,
  'android.media.AudioAttributes':`public class AudioAttributes {
    public static final int USAGE_NOTIFICATION=5;
    public static class Builder {public Builder setUsage(int usage){if(usage!=5)throw new AssertionError();return this;}
    public AudioAttributes build(){return new AudioAttributes();}}
  }`,
  'android.media.Ringtone':`public class Ringtone {
    public static int hits;public void setAudioAttributes(AudioAttributes a){}public boolean isPlaying(){return false;}
    public void stop(){}public void setLooping(boolean loop){if(loop)throw new AssertionError();}public void play(){hits++;}
  }`,
  'android.media.RingtoneManager':`public class RingtoneManager {
    public static final int TYPE_NOTIFICATION=2;public static int getDefaultUri(int kind){if(kind!=2)throw new AssertionError();return kind;}
    public static Ringtone getRingtone(android.content.Context c,int uri){if(uri!=2)throw new AssertionError();return new Ringtone();}
  }`,
  'com.pipiphone.app.PhoneNotifications':`final class PhoneNotifications {
    static final PhoneNotifications shared=new PhoneNotifications();static PhoneNotifications prefs(android.content.Context c){return shared;}
    final java.util.Map<String,Boolean> values=new java.util.HashMap<>();
    boolean getBoolean(String key,boolean fallback){return values.getOrDefault(key,fallback);}
    PhoneNotifications edit(){return this;}PhoneNotifications putBoolean(String key,boolean value){values.put(key,value);return this;}void apply(){}
  }`,
  'com.pipiphone.app.AlertDeviceTest':`import android.app.*;import android.media.*;import android.os.*;
    public class AlertDeviceTest {
      static Activity a=new Activity();static Vibrator v=new Vibrator();
      static void run(String id,int sounds,int buzzes){
        SystemClock.now+=5000;
        ForegroundAlerts.play(a,"scope","friend",id);
        if(Ringtone.hits!=sounds||v.hits!=buzzes)throw new AssertionError(id+" "+Ringtone.hits+" "+v.hits);
      }
      public static void main(String[] args){
        AudioManager audio=new AudioManager();KeyguardManager lock=new KeyguardManager();
        NotificationManager notifications=new NotificationManager();PowerManager power=new PowerManager();
        for(Object obj:new Object[]{audio,lock,notifications,power,v})a.services.put(obj.getClass(),obj);
        run("new",1,1);run("new",1,1);
        AlertWindow.system("system");run("system",1,1);
        lock.locked=true;run("locked",1,1);lock.locked=false;
        a.focused=false;run("paused",1,1);a.focused=true;
        power.interactive=false;run("screen-off",1,1);power.interactive=true;
        notifications.mode=3;run("dnd",1,1);notifications.mode=1;
        audio.mode=0;run("silent",1,1);audio.mode=1;run("vibrate",1,2);
        audio.mode=2;audio.volume=0;run("zero",1,3);audio.volume=5;
        ForegroundAlerts.set(a,"foregroundVibration",false);run("sound-only",2,3);
        ForegroundAlerts.set(a,"foregroundSound",false);run("off",2,3);
        ForegroundAlerts.set(a,"foregroundVibration",true);run("vibration-only",2,4);
        System.out.println("ForegroundAlerts PASS 13 controlled cases");
      }
    }`
 };
 try{
  const files=Object.entries(stubs).map(([id,code])=>{
    const file=path.join(dir,...id.split('.'))+'.java';fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,'package '+id.slice(0,id.lastIndexOf('.'))+';'+code);return file;
  });
  const main=path.join(root,'android/app/src/main/java/com/pipiphone/app');
  execFileSync(binary('javac'),['-encoding','UTF-8','-d',dir,...files,path.join(main,'AlertWindow.java'),path.join(main,'ForegroundAlerts.java')],{windowsHide:true});
  const output=execFileSync(binary('java'),['-cp',dir,'com.pipiphone.app.AlertDeviceTest'],{encoding:'utf8',windowsHide:true});
  assert.match(output,/PASS 13 controlled cases/);console.log(output.trim());
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});}
});
