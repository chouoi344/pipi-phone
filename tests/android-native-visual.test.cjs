// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),javaDir=path.join(root,'android/app/src/main/java/com/pipiphone/app'),read=name=>fs.readFileSync(path.join(javaDir,name+'.java'),'utf8');
const jdk=process.env.JAVA_HOME||'C:/Program Files/Eclipse Adoptium/jdk-17.0.21.10002-hotspot',javac=path.join(jdk,'bin','javac'+(process.platform==='win32'?'.exe':''));
test('connection form uses the specified native card, input and primary-button geometry',()=>{
 const form=read('FirstConnectionForm');
 assert.match(form,/new int\[\]\{Color\.rgb\(244, 250, 247\), Color\.rgb\(247, 249, 252\)\}/);
 assert.match(form,/card\.setPadding\(dp\(22\), dp\(22\), dp\(22\), dp\(22\)\)/);assert.match(form,/cardBg = rounded\(Color\.WHITE, 20\)/);assert.match(form,/cardBg\.setStroke\(dp\(1\), CARD_BORDER\)/);assert.match(form,/card\.setElevation\(dp\(2\)\)/);
 assert.match(form,/input\.setTextSize\(16\)/);assert.match(form,/input\.setMinimumHeight\(dp\(48\)\)/);assert.match(form,/focused\.setStroke\(dp\(1\.5f\)/);assert.match(form,/enter = button\("进入屁屁机", Color\.WHITE, GREEN, 12\)/);assert.match(form,/view\.setMinHeight\(dp\(48\)\)/);assert.match(form,/Color\.argb\(41, 0, 0, 0\)/);
 assert.match(form,/password\.setSaveEnabled\(false\)/);assert.match(form,/password\.getText\(\)\.clear\(\)/);assert.doesNotMatch(form,/putString\([^)]*password/);
});
test('native dialogs keep 22dp cards, 16dp safe margins and 48dp green/cancel buttons',()=>{
 const style=read('NativeDialogStyle');assert.match(style,/GREEN = Color\.rgb\(7,193,96\)/);assert.match(style,/TEXT = Color\.rgb\(42,48,58\)/);assert.match(style,/SECONDARY = Color\.rgb\(238,242,247\)/);assert.match(style,/button\.setTextSize\(16\)/);assert.match(style,/setMinHeight\(dp\(context,48\)\)/);assert.match(style,/new InsetDrawable\(rounded\(dialog\.getContext\(\),Color\.WHITE,22\),dp\(dialog\.getContext\(\),16\)\)/);
});
test('cold startup uses the saved light canvas and fades the committed WebView in 150ms without a centered spinner',()=>{
 const activity=read('MainActivity'),styles=fs.readFileSync(path.join(root,'android/app/src/main/res/values/styles.xml'),'utf8');
 assert.match(activity,/getString\("native_skin","classic"\)/);assert.ok(activity.indexOf('setTheme(theme);')<activity.indexOf('super.onCreate(state);'));assert.match(activity,/web\.setBackgroundColor\(pageBackground\);\s*web\.setAlpha\(0f\)/);assert.match(activity,/onPageCommitVisible[\s\S]*?animate\(\)\.alpha\(1f\)\.setDuration\(150\)/);assert.doesNotMatch(activity,/loadingCard|ProgressBar spinner|surface\.addView\(loading/);
 const classic=styles.match(/<style name="AppTheme"[^>]*>([\s\S]*?)<\/style>/)[1],waterdrop=styles.match(/<style name="AppThemeWaterdrop"[^>]*>([\s\S]*?)<\/style>/)[1];assert.match(classic,/windowBackground">#ededed/);assert.match(classic,/windowSplashScreenBackground"[^>]*>#ededed/);assert.match(waterdrop,/windowBackground">#f2f4f7/);assert.match(waterdrop,/windowSplashScreenBackground"[^>]*>#f2f4f7/);assert.doesNotMatch(styles,/Theme\.Material\.NoActionBar/);
});
test('the real native skin method updates all surfaces and only advertises a next-launch splash theme on API31+', {skip:!fs.existsSync(javac)},()=>{
 const activity=read('MainActivity'),start=activity.indexOf('    private void saveNativeSkin('),end=activity.indexOf('    private void configureWindow(',start);assert.ok(start>0&&end>start);const method=activity.slice(start,end),dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-native-visual-')),file=path.join(dir,'NativeVisualProbe.java');
 const fixture=`public final class NativeVisualProbe {
 static class Color {static int rgb(int r,int g,int b){return 0xff000000|r<<16|g<<8|b;}}
 static class ColorDrawable {final int color;ColorDrawable(int value){color=value;}}
 static class Build {static class VERSION {static int SDK_INT=30;}}
 static class R {static class style {static final int AppTheme=1,AppThemeWaterdrop=2,AppThemeMoon=3;}}
 static class Preferences {String value;Preferences edit(){return this;}Preferences putString(String key,String next){if(!key.equals("native_skin"))throw new AssertionError(key);value=next;return this;}void apply(){}}
 static class Window {int color;void setBackgroundDrawable(ColorDrawable value){color=value.color;}}
 static class Surface {int color;void setBackgroundColor(int value){color=value;}}
 static class Splash {int calls,theme;void setSplashScreenTheme(int value){calls++;theme=value;}}
 final Preferences prefs=new Preferences();final Window window=new Window();final Surface surface=new Surface(),web=new Surface();final Splash splash=new Splash();int pageBackground;
 Window getWindow(){return window;}Splash getSplashScreen(){return splash;}
 ${method}
 static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
 public static void main(String[] args){NativeVisualProbe p=new NativeVisualProbe();p.saveNativeSkin("waterdrop");check(p.prefs.value.equals("waterdrop"),"skin persisted");check(p.window.color==0xfff2f4f7&&p.surface.color==p.window.color&&p.web.color==p.window.color,"waterdrop surfaces match");check(p.splash.calls==0,"API30 does not call API31");Build.VERSION.SDK_INT=31;p.saveNativeSkin("classic");check(p.window.color==0xffededed&&p.surface.color==p.window.color&&p.web.color==p.window.color,"classic surfaces match");check(p.splash.calls==1&&p.splash.theme==R.style.AppTheme,"classic next splash");p.saveNativeSkin("moon");check(p.prefs.value.equals("moon")&&p.window.color==0xffcbcbbf&&p.surface.color==p.window.color&&p.web.color==p.window.color&&p.splash.theme==R.style.AppThemeMoon,"moon surfaces and splash match");p.saveNativeSkin("waterdrop");check(p.splash.theme==R.style.AppThemeWaterdrop,"waterdrop next splash");for(String value:new String[]{"auto","dark","",null}){try{p.saveNativeSkin(value);throw new AssertionError("invalid accepted");}catch(IllegalArgumentException expected){}check(p.prefs.value.equals("waterdrop")&&p.window.color==0xfff2f4f7,"invalid skin changes nothing");}System.out.println("PASS native visual skin: API30/API31 colors, persistence and invalid-input boundary");}
 }`;
 fs.writeFileSync(file,fixture);execFileSync(javac,['-encoding','UTF-8','-d',dir,file],{stdio:'pipe',windowsHide:true});const result=execFileSync(path.join(jdk,'bin','java'),['-cp',dir,'NativeVisualProbe'],{encoding:'utf8',windowsHide:true});assert.match(result,/PASS native visual skin/);console.log(result.trim());
});
