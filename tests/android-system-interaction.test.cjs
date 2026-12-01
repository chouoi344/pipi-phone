// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),javaDir=path.join(root,'android/app/src/main/java/com/pipiphone/app');
const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME||'C:/Program Files/Eclipse Adoptium/jdk-17.0.21.10002-hotspot';
const jar=process.env.PIPI_ANDROID_TEST_JSON_JAR||'C:/Users/34483/.codex/standalone-android/json-20240303.jar';
const binary=name=>path.join(jdk,'bin',name+(process.platform==='win32'?'.exe':''));

test('real native handlers preserve status icons, free root right-edge touches, detect legacy IME and move the back hint',{skip:fs.existsSync(binary('javac'))&&fs.existsSync(jar)?false:'Set JAVA_HOME and PIPI_ANDROID_TEST_JSON_JAR for the native JVM regression'},()=>{
  const main=fs.readFileSync(path.join(javaDir,'MainActivity.java'),'utf8');
  function method(signature){const start=main.indexOf(signature),end=main.indexOf('\n    }',start);assert.ok(start>=0&&end>start,signature);return main.slice(start,end)+'\n    }\n';}
  const methods=['    private void configureWindow()', '    private void applyStatusBarAppearance()', '    private void closeSessionPort()',
    '    private String handleNativeAction(', '    private void installInsets()', '    private void setSafeInsets(',
    '    @Override public boolean dispatchTouchEvent('].map(method).join('\n');
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-native-system-interaction-'));
  const resize=main.match(/        private void resize\(WindowInsets insets\) \{[\s\S]*?\n        \}/)[0];
  const sources={
    'android/graphics/Insets.java':'package android.graphics; public class Insets { public int top,right,bottom,left;public Insets(int bottom){this.bottom=bottom;} }',
    'android/view/WindowInsetsController.java':`package android.view;
public final class WindowInsetsController {
 public static final int APPEARANCE_LIGHT_STATUS_BARS=8,APPEARANCE_LIGHT_NAVIGATION_BARS=16;
 public int appearance=APPEARANCE_LIGHT_STATUS_BARS|APPEARANCE_LIGHT_NAVIGATION_BARS,calls,lastMask;
 public void setSystemBarsAppearance(int value,int mask){appearance=(appearance&~mask)|(value&mask);calls++;lastMask=mask;}
}`,
    'android/view/HapticFeedbackConstants.java':'package android.view;public final class HapticFeedbackConstants {public static final int LONG_PRESS=0,KEYBOARD_TAP=1;}',
    'com/pipiphone/app/AndroidSystemInteractionProbe.java':String.raw`package com.pipiphone.app;
import java.util.*;import org.json.*;
class TouchReceiver {
 final List<Integer> delivered=new ArrayList<>();
 public boolean dispatchTouchEvent(AndroidSystemInteractionProbe.MotionEvent event){delivered.add(event.getActionMasked());return false;}
}
public final class AndroidSystemInteractionProbe extends TouchReceiver {
 static int cases;
 static void check(boolean value,String reason){if(!value)throw new AssertionError(reason);}
 static void run(String name,Runnable body){body.run();cases++;System.out.println("PASS "+name);}
 static class Build {static class VERSION {static int SDK_INT=29;}}
 static class Color {static final int TRANSPARENT=0;}
 static class WindowManager {static class LayoutParams {static final int FLAG_HARDWARE_ACCELERATED=1,SOFT_INPUT_ADJUST_RESIZE=16,LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES=1;int layoutInDisplayCutoutMode;}}
 static class View {
  static final int SYSTEM_UI_FLAG_LAYOUT_STABLE=1,SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN=2,SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION=4,SYSTEM_UI_FLAG_LIGHT_STATUS_BAR=8,SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR=16,VISIBLE=0,GONE=8;
  int flags,visibility=VISIBLE,layoutChanges;Object params=new FrameLayout.LayoutParams();
  int getSystemUiVisibility(){return flags;}void setSystemUiVisibility(int value){flags=value;}
  Object getLayoutParams(){return params;}void setLayoutParams(Object value){params=value;layoutChanges++;}int getVisibility(){return visibility;}
  void performHapticFeedback(int style){}
 }
 static class TextView extends View {}
 interface InsetsListener {WindowInsets apply(View view,WindowInsets insets);}
 static class FrameLayout extends View {
  static class LayoutParams {int bottomMargin;}
  InsetsListener listener;int width=390,height=800,requests;
  void setOnApplyWindowInsetsListener(InsetsListener value){listener=value;}void requestApplyInsets(){requests++;}
  int getWidth(){return width;}int getHeight(){return height;}
 }
 static class WindowInsets {
  int top=24,right,bottom,left;WindowInsets(int value){bottom=value;}
  static class Type{static int systemBars(){return 1;}static int displayCutout(){return 2;}}
  int ime;boolean visible;boolean isVisible(int type){return visible;}android.graphics.Insets getInsets(int type){return new android.graphics.Insets(type==4?ime:bottom);}
  int getSystemWindowInsetTop(){return top;}int getSystemWindowInsetRight(){return right;}int getSystemWindowInsetBottom(){return bottom;}int getSystemWindowInsetLeft(){return left;}
 }
 static class Window {
  final View decor=new View();final WindowManager.LayoutParams params=new WindowManager.LayoutParams();
  android.view.WindowInsetsController controller=new android.view.WindowInsetsController();
  void addFlags(int flags){}void setStatusBarColor(int color){}void setNavigationBarColor(int color){}void setSoftInputMode(int mode){}
  View getDecorView(){return decor;}WindowManager.LayoutParams getAttributes(){return params;}void setAttributes(WindowManager.LayoutParams value){}
  void setNavigationBarContrastEnforced(boolean value){}void setStatusBarContrastEnforced(boolean value){}void setDecorFitsSystemWindows(boolean value){}
  android.view.WindowInsetsController getInsetsController(){return controller;}
 }
 static class MotionEvent {
  static final int ACTION_DOWN=0,ACTION_UP=1,ACTION_MOVE=2,ACTION_CANCEL=3;int action;final float x,y;
  MotionEvent(int a,float px,float py){action=a;x=px;y=py;}int getActionMasked(){return action;}float getX(){return x;}float getY(){return y;}
  static MotionEvent obtain(MotionEvent other){return new MotionEvent(other.action,other.x,other.y);}void setAction(int value){action=value;}void recycle(){}
 }
 static class Handler {void removeCallbacks(Runnable value){}}
 static class VoicePlayer {void stop(){}}
 static class WebMessagePort {boolean closed;void close(){closed=true;}}
 static class Api30Insets {static final int IME=4;static int installs;AndroidSystemInteractionProbe activity;static void install(AndroidSystemInteractionProbe activity){installs++;}
`+resize+String.raw`
 }
 final Window window=new Window();final FrameLayout surface=new FrameLayout();final View web=new View();
 final Handler handler=new Handler();final VoicePlayer voicePlayer=new VoicePlayer();final Runnable backDeadline=()->{};
 final List<JSONObject> events=new ArrayList<>();final List<String> stages=new ArrayList<>();
 final NativeHostBridge nativeHost=new NativeHostBridge(new NativeHostBridge.Host(){
  public void emit(JSONObject value){events.add(value);}public String invoke(JSONObject value,boolean trusted){return handleNativeAction(value,trusted);}
 });
 WebMessagePort sessionPort;TextView rootBackHint;
 boolean lightStatusBarIcons,webCanBack,imeOpen,paused,pageReady=true,backInFlight;
 int topInset=24,rightInset,bottomInset=24,leftInset,applied,skinChanges,commits;long backRequest=7;
 float edgeDownX,edgeDownY,edgeProgress;boolean edgeTracking,edgePossible;String edgeSide="left";
 Window getWindow(){return window;}int dp(float value){return Math.round(value);}void applyInsets(){applied++;}
 void finishBack(String result){}void saveNativeSkin(String value){skinChanges++;}
 String handleVoiceHost(JSONObject value){return null;}String handleMediaHost(JSONObject value){return null;}
 void backStage(String stage,float progress,String side){stages.add(stage+":"+side);}void commitBack(){commits++;}
 void touch(int action,float x,float y){dispatchTouchEvent(new MotionEvent(action,x,y));}
 String send(String action,Object value,boolean trusted){try{return handleNativeAction(new JSONObject().put("action",action).put(action.equals("status-bar")?"lightIcons":action.equals("can-back")?"canBack":"skin",value),trusted);}catch(JSONException error){throw new AssertionError(error);}}
`+methods+String.raw`
 public static void main(String[] args){
  run("both negotiated capabilities use the existing host and commands require trust",()->{
   var p=new AndroidSystemInteractionProbe();
   check(p.nativeHost.receive("{\"action\":\"can-back\",\"canBack\":true}",true)==null&&!p.webCanBack,"negotiation required");
   check(p.nativeHost.receive("{\"action\":\"native-info\"}",true).equals("ok"),"negotiation succeeds");
   JSONObject event=p.events.get(0);check(event.optBoolean("statusBar")&&event.optBoolean("canBack"),"both capabilities advertised");
   check(p.nativeHost.receive("{\"action\":\"status-bar\",\"lightIcons\":true}",false).equals("denied")&&!p.lightStatusBarIcons,"readonly status denied");
   check(p.nativeHost.receive("{\"action\":\"can-back\",\"canBack\":true}",false).equals("denied")&&!p.webCanBack,"readonly back denied");
   check(p.nativeHost.receive("{\"action\":\"status-bar\",\"lightIcons\":true}",true).equals("ok")&&p.lightStatusBarIcons,"trusted status accepted");
   check(p.nativeHost.receive("{\"action\":\"can-back\",\"canBack\":true}",true).equals("ok")&&p.webCanBack,"trusted back accepted");
  });
  run("strict booleans reject strings numbers null arrays and missing properties without changing state",()->{
   var p=new AndroidSystemInteractionProbe();p.lightStatusBarIcons=p.webCanBack=true;
   for(Object invalid:new Object[]{"true","false",1,0,JSONObject.NULL,new JSONArray()}){
    check(p.send("status-bar",invalid,true).equals("denied")&&p.lightStatusBarIcons,"status input rejected "+invalid);
    check(p.send("can-back",invalid,true).equals("denied")&&p.webCanBack,"back input rejected "+invalid);
   }
   check(p.send("status-bar",null,true).equals("denied")&&p.lightStatusBarIcons,"missing status denied");
   check(p.send("can-back",null,true).equals("denied")&&p.webCanBack,"missing back denied");
   check(p.send("status-bar",false,true).equals("ok")&&!p.lightStatusBarIcons,"false status accepted");
   check(p.send("can-back",false,true).equals("ok")&&!p.webCanBack,"false back accepted");
  });
  run("invalid or untrusted skin never escapes the UI handler as an exception",()->{
   var p=new AndroidSystemInteractionProbe();for(Object invalid:new Object[]{"auto","dark","",0,JSONObject.NULL})check(p.send("skin",invalid,true).equals("denied"),"invalid skin denied");
   check(p.send("skin","waterdrop",false).equals("denied")&&p.skinChanges==0,"untrusted skin denied");
   check(p.send("skin","classic",true).equals("ok")&&p.send("skin","waterdrop",true).equals("ok")&&p.skinChanges==2,"known skins accepted");
  });
  for(int sdk:new int[]{23,26,29,30,35})run("status icons default dark and survive window configuration on API"+sdk,()->{
   Build.VERSION.SDK_INT=sdk;var p=new AndroidSystemInteractionProbe();p.configureWindow();
   check((p.window.decor.flags&View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)!=0,"dark startup icons");
   p.send("status-bar",true,true);int nav=p.window.decor.flags&View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
   if(sdk<30)check((p.window.decor.flags&View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)==0,"legacy white status");
   else check(p.window.controller.appearance==android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS&&p.window.controller.lastMask==8,"modern changes status only");
   p.configureWindow();check(p.lightStatusBarIcons&&(p.window.decor.flags&View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)==0,"white survives configuration");
   check((p.window.decor.flags&View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR)==nav,"navigation preference retained");
   p.send("status-bar",false,true);
   if(sdk<30)check((p.window.decor.flags&View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR)!=0,"legacy dark restored");
   else check(p.window.controller.appearance==24,"modern dark restores status while keeping nav");
  });
  run("unattached API30 window safely retains state until a controller becomes available",()->{
   Build.VERSION.SDK_INT=30;var p=new AndroidSystemInteractionProbe();p.window.controller=null;
   check(p.send("status-bar",true,true).equals("ok")&&p.lightStatusBarIcons,"state retained without controller");
   p.window.controller=new android.view.WindowInsetsController();p.applyStatusBarAppearance();check(p.window.controller.appearance==16,"later application matches state");
  });
  for(int sdk:new int[]{29,30})run("document revocation resets default icons and right-edge policy on API"+sdk,()->{
   Build.VERSION.SDK_INT=sdk;var p=new AndroidSystemInteractionProbe();p.configureWindow();p.send("status-bar",true,true);p.send("can-back",true,true);
   p.nativeHost.receive("{\"action\":\"native-info\"}",true);var old=new WebMessagePort();p.sessionPort=old;
   p.closeSessionPort();check(old.closed&&p.sessionPort==null&&!p.nativeHost.connected(),"old document disconnected");
   check(!p.lightStatusBarIcons&&!p.webCanBack,"document state defaults restored");
   check(sdk<30?(p.window.decor.flags&8)!=0:p.window.controller.appearance==24,"default status icons restored");
  });
  for(int sdk:new int[]{24,29,32})run("root right-edge list and index gestures reach the page on API"+sdk,()->{
   Build.VERSION.SDK_INT=sdk;var p=new AndroidSystemInteractionProbe();p.touch(0,385,180);p.touch(2,270,180);p.touch(1,260,180);
   check(p.delivered.equals(List.of(0,2,1))&&p.stages.isEmpty()&&p.commits==0,"horizontal page touch is not cancelled");
   p.delivered.clear();p.touch(0,385,180);p.touch(2,385,500);p.touch(1,385,500);check(p.delivered.equals(List.of(0,2,1))&&p.stages.isEmpty(),"letter index keeps vertical touch");
  });
  run("secondary right edge and root left edge still send cancel plus a native back commit",()->{
   Build.VERSION.SDK_INT=29;
   for(boolean secondary:new boolean[]{false,true}){var p=new AndroidSystemInteractionProbe();p.webCanBack=secondary;float start=secondary?385:5,end=secondary?270:120;
    p.touch(0,start,180);p.touch(2,end,180);p.touch(1,end,180);
    check(p.delivered.equals(List.of(0,3))&&p.commits==1&&p.stages.get(0).equals("start:"+(secondary?"right":"left")),"correct edge commits "+secondary);
   }
  });
  run("API33+ touch is left to Android system navigation",()->{
   Build.VERSION.SDK_INT=33;var p=new AndroidSystemInteractionProbe();p.webCanBack=true;p.touch(0,385,180);p.touch(2,270,180);p.touch(1,260,180);
   check(p.delivered.equals(List.of(0,2,1))&&p.stages.isEmpty(),"native legacy recognizer bypassed");
  });
  for(int sdk:new int[]{24,26,29})run("legacy IME opens and closes without publishing keyboard height as safe padding on API"+sdk,()->{
   Build.VERSION.SDK_INT=sdk;var p=new AndroidSystemInteractionProbe();p.installInsets();check(p.surface.listener!=null&&p.surface.requests==1,"listener installed");
   WindowInsets closed=new WindowInsets(48);check(p.surface.listener.apply(p.surface,closed)==closed&&!p.imeOpen&&p.bottomInset==48,"navigation bars remain safe padding");
   WindowInsets keyboard=new WindowInsets(300);p.surface.listener.apply(p.surface,keyboard);check(p.imeOpen&&p.bottomInset==0,"IME open uses no keyboard safe padding");
   p.surface.listener.apply(p.surface,closed);check(!p.imeOpen&&p.bottomInset==48,"IME closed restores safe padding");
  });
  run("API30 keyboard animation retains the uncovered navigation bar and handles floating keyboards",()->{
   var p=new AndroidSystemInteractionProbe();var handler=new Api30Insets();handler.activity=p;var insets=new WindowInsets(34);
   for(int ime:new int[]{0,12,260,12,0}){insets.visible=true;insets.ime=ime;handler.resize(insets);check(p.imeOpen&&p.bottomInset==Math.max(0,34-ime)&&((FrameLayout.LayoutParams)p.web.params).bottomMargin==ime,"keyboard frame "+ime);}
   insets.visible=false;handler.resize(insets);check(!p.imeOpen&&p.bottomInset==34,"keyboard closed");
  });
  run("visible root hint follows changing safe bottom and hidden hint is not relaid out",()->{
   var p=new AndroidSystemInteractionProbe();p.rootBackHint=new TextView();p.setSafeInsets(24,0,48,0,false);
   check(((FrameLayout.LayoutParams)p.rootBackHint.params).bottomMargin==126&&p.rootBackHint.layoutChanges==1,"visible hint follows navbar");
   p.setSafeInsets(24,0,0,0,true);check(((FrameLayout.LayoutParams)p.rootBackHint.params).bottomMargin==78&&p.rootBackHint.layoutChanges==2,"visible hint follows keyboard");
   p.rootBackHint.visibility=View.GONE;p.setSafeInsets(24,0,24,0,false);check(p.rootBackHint.layoutChanges==2,"hidden hint untouched");
  });
  System.out.println("PASS native system interaction: "+cases+" controlled JVM cases");
 }
}`
  };
  for(const [relative,source] of Object.entries(sources)){const file=path.join(output,relative);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);}
  execFileSync(binary('javac'),['-encoding','UTF-8','-cp',jar,'-d',output,path.join(javaDir,'NativeHostBridge.java'),...Object.keys(sources).map(file=>path.join(output,file))],{stdio:'pipe',windowsHide:true});
  const result=execFileSync(binary('java'),['-cp',output+path.delimiter+jar,'com.pipiphone.app.AndroidSystemInteractionProbe'],{encoding:'utf8',windowsHide:true});
  assert.match(result,/PASS native system interaction: 21 controlled JVM cases/);console.log(result.trim());
  assert.match(main,/onResume\(\)[\s\S]*?applyStatusBarAppearance\(\)/);
  assert.match(main,/onConfigurationChanged\(Configuration config\).*configureWindow\(\)/);
  assert.match(main,/onPageStarted\([^]*?closeSessionPort\(\)/);
});
