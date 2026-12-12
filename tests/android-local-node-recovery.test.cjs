// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),jdk=process.env.JAVA_HOME||'C:/Program Files/Eclipse Adoptium/jdk-17.0.21.10002-hotspot',jar=process.env.PIPI_ANDROID_TEST_JSON_JAR||require('node:path').join(require('node:os').homedir(),'.codex','standalone-android','json-20240303.jar');
const available=fs.existsSync(path.join(jdk,'bin','javac'+(process.platform==='win32'?'.exe':'')))&&fs.existsSync(jar);

test('ordinary and FCM APKs share API 29 and NewApi lint remains an error',()=>{
  const gradle=fs.readFileSync(path.join(root,'android/app/build.gradle'),'utf8'),fcm=fs.readFileSync(path.join(root,'android/app/fcm.gradle'),'utf8');
  assert.match(gradle,/minSdk\s+29/);assert.match(gradle,/lint\s*\{\s*error\s+'NewApi'/);
  assert.match(gradle,/release\s*\{\s*ndk\s*\{\s*abiFilters\s*'arm64-v8a'\s*\}/);
  assert.match(fs.readFileSync(path.join(root,'android/README.md'),'utf8'),/Android 10 及以上、支持 64 位 ARM/);
  assert.doesNotMatch(fcm,/defaultConfig\.minSdk\s*=/);
  assert.match(fs.readFileSync(path.join(root,'android/FCM.md'),'utf8'),/Android 10 及以上/);
  assert.match(fs.readFileSync(path.join(root,'android/app/src/fcm/AndroidManifest.xml'),'utf8'),/<service android:name="\.PhoneNotificationsService" android:foregroundServiceType="remoteMessaging\|dataSync"/);
  const main=fs.readFileSync(path.join(root,'android/app/src/main/java/com/pipiphone/app/MainActivity.java'),'utf8');
  const resume=main.slice(main.indexOf('    @Override protected void onResume()'),main.indexOf('    @Override protected void onPause()'));
  assert.ok(resume.indexOf('startLocalNode(false)')>0&&resume.indexOf('startLocalNode(false)')<resume.indexOf('web.onResume()'),'local mode health check starts before web.onResume()');
  assert.match(main,/if \("recover-local"\.equals\(action\)\)[\s\S]*?startLocalNode\(false\)/);
});

test('DirectRelayClient compiles against Java 8 library APIs',{skip:!available},()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-relay-java8-'));
  try{execFileSync(path.join(jdk,'bin','javac'),['--release','8','-encoding','UTF-8','-cp',jar,'-d',output,path.join(root,'android/app/src/main/java/com/pipiphone/app/DirectRelayClient.java')],{stdio:'pipe',windowsHide:true});}
  finally{fs.rmSync(output,{recursive:true,force:true});}
});

test('production local-node recovery survives HTTP shutdown timeout and stale owner completion',{skip:!available,timeout:60000},()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-local-node-recovery-')),production=path.join(root,'android/app/src/main/java/com/pipiphone/app');
  const stubs={
    'android/content/Context.java':'package android.content;public class Context {private final java.io.File root;public Context(java.io.File root){this.root=root;}public Context getApplicationContext(){return this;}public java.io.File getFilesDir(){return root;}public java.io.File getCacheDir(){return root;}public android.content.res.AssetManager getAssets(){return new android.content.res.AssetManager();}}',
    'android/content/res/AssetManager.java':`package android.content.res;public class AssetManager {public java.io.InputStream open(String name){String content=name.endsWith("manifest.json")?"{\\"sha256\\":\\"fixture\\",\\"files\\":[],\\"web\\":[]}":"fixture";return new java.io.ByteArrayInputStream(content.getBytes(java.nio.charset.StandardCharsets.UTF_8));}}`,
    'android/os/Looper.java':'package android.os;public class Looper {public static Looper getMainLooper(){return new Looper();}}',
    'android/os/Build.java':'package android.os;public class Build {public static String FINGERPRINT="production",MODEL="phone",HARDWARE="arm64";public static String[] SUPPORTED_ABIS={"arm64-v8a"};}',
    'android/net/Uri.java':'package android.net;public class Uri {private final String value;private Uri(String value){this.value=value;}public static Uri parse(String value){return new Uri(value);}public String getPath(){return java.net.URI.create(value).getPath();}public String toString(){return value;}}',
    'android/os/Handler.java':'package android.os;public class Handler {private static final java.util.Queue<Runnable> queue=new java.util.concurrent.ConcurrentLinkedQueue<>();public Handler(Looper looper){}public boolean post(Runnable action){queue.add(action);return true;}public static void flush(){Runnable next;while((next=queue.poll())!=null)next.run();}}',
    'android/system/Os.java':'package android.system;public class Os {public static void setenv(String name,String value,boolean overwrite){}}',
    'android/util/Log.java':'package android.util;public class Log {public static int i(String tag,String message){return 0;}public static int w(String tag,String message,Throwable error){return 0;}public static int e(String tag,String message){return 0;}public static int e(String tag,String message,Throwable error){return 0;}}',
    'com/pipiphone/app/BuildConfig.java':'package com.pipiphone.app;final class BuildConfig {static final int VERSION_CODE=1;static final String LOCAL_WEATHER_MODE="personal";}',
    'com/pipiphone/app/CompanionProfile.java':'package com.pipiphone.app;final class CompanionProfile {static boolean enabled(android.content.Context context){return false;} static void configure(android.content.Context context,org.json.JSONObject config){}}',
    'com/pipiphone/app/LocalImageProcessor.java':'package com.pipiphone.app;final class LocalImageProcessor {}',
    'com/caoccao/javet/interop/callback/IJavetDirectCallable.java':'package com.caoccao.javet.interop.callback;public interface IJavetDirectCallable {interface NoThisAndNoResult<E extends Exception>{void call(Object[] args)throws E;}}',
    'com/caoccao/javet/interop/callback/JavetCallbackType.java':'package com.caoccao.javet.interop.callback;public enum JavetCallbackType {DirectCallNoThisAndNoResult}',
    'com/caoccao/javet/interop/callback/JavetCallbackContext.java':'package com.caoccao.javet.interop.callback;public class JavetCallbackContext {public final String name;public final IJavetDirectCallable.NoThisAndNoResult<Exception> callback;public JavetCallbackContext(String name,JavetCallbackType type,IJavetDirectCallable.NoThisAndNoResult<Exception> callback){this.name=name;this.callback=callback;}}',
    'com/caoccao/javet/values/reference/V8ValueObject.java':'package com.caoccao.javet.values.reference;public class V8ValueObject implements AutoCloseable {public com.caoccao.javet.interop.callback.IJavetDirectCallable.NoThisAndNoResult<Exception> ready;public void bind(Object value){}public void set(String name,Object value){}public void bindFunction(com.caoccao.javet.interop.callback.JavetCallbackContext value){if(value.name.equals("pipiNodeReady"))ready=value.callback;}public void close(){}}',
    'com/caoccao/javet/interop/V8Host.java':'package com.caoccao.javet.interop;public class V8Host {public static V8Host getNodeI18nInstance(){return new V8Host();}public NodeRuntime createV8Runtime(){return new NodeRuntime();}}',
    'com/caoccao/javet/interop/NodeRuntime.java':`package com.caoccao.javet.interop;
public class NodeRuntime implements AutoCloseable {
 public static volatile int port;public static volatile boolean autoReady=true;
 public static final java.util.List<NodeRuntime> all=new java.util.concurrent.CopyOnWriteArrayList<>();
 public final boolean emitsReady=autoReady;public final java.util.concurrent.CountDownLatch release=new java.util.concurrent.CountDownLatch(1);
 public final java.util.concurrent.CountDownLatch terminating=new java.util.concurrent.CountDownLatch(1);public volatile java.util.concurrent.CountDownLatch terminationGate;
 public volatile int terminations;public volatile boolean interrupted,closed;
 private final com.caoccao.javet.values.reference.V8ValueObject global=new com.caoccao.javet.values.reference.V8ValueObject();
 public NodeRuntime(){all.add(this);}public com.caoccao.javet.values.reference.V8ValueObject createV8ValueObject(){return new com.caoccao.javet.values.reference.V8ValueObject();}
 public com.caoccao.javet.values.reference.V8ValueObject getGlobalObject(){return global;}
 public Executor getExecutor(String script){return new Executor();}public class Executor {public void executeVoid()throws Exception{if(emitsReady)global.ready.call(new Object[]{Integer.toString(port)});}}
 public void await(){boolean done=false;while(!done)try{release.await();done=true;}catch(InterruptedException error){interrupted=true;}}
 public void terminateExecution(){terminations++;terminating.countDown();if(terminationGate!=null)try{terminationGate.await();}catch(InterruptedException error){Thread.currentThread().interrupt();}}
 public void close(){closed=true;}
}`
  };
  try{
    for(const [name,source]of Object.entries(stubs)){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);}
    execFileSync(path.join(jdk,'bin','javac'),['-encoding','UTF-8','-cp',jar,'-d',output,...Object.keys(stubs).map(name=>path.join(output,name)),path.join(production,'LocalNodeServer.java'),path.join(production,'TrustedOrigin.java'),path.join(root,'android/tests/LocalNodeRecoveryTest.java')],{stdio:'pipe',windowsHide:true});
    const result=execFileSync(path.join(jdk,'bin','java'),['--add-modules','jdk.httpserver','-cp',output+path.delimiter+jar,'com.pipiphone.app.LocalNodeRecoveryTest'],{encoding:'utf8',windowsHide:true,timeout:50000});
    assert.match(result,/PASS local node recovery: \d+ controlled checks/);console.log(result.trim());
  }finally{fs.rmSync(output,{recursive:true,force:true});}
});
