'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME,jar=process.env.PIPI_ANDROID_TEST_JSON_JAR;
test('real BlobDownloads serializes cancellation, closes late-opened streams and reports rejected work',{skip:!jdk||!jar},()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-blob-downloads-')),classes=path.join(output,'classes');fs.mkdirSync(classes);
  const stubs={
    'android/app/Activity.java':'package android.app;public class Activity {public final android.content.ContentResolver resolver=new android.content.ContentResolver();public android.content.ContentResolver getContentResolver(){return resolver;}}',
    'android/content/ContentResolver.java':`package android.content;public class ContentResolver {public java.io.OutputStream output;public java.util.concurrent.CountDownLatch entered,gate;public java.io.OutputStream openOutputStream(android.net.Uri uri,String mode)throws java.io.IOException {if(entered!=null)entered.countDown();if(gate!=null)try{gate.await();}catch(InterruptedException e){throw new java.io.IOException(e);}return output;}}`,
    'android/net/Uri.java':'package android.net;public class Uri {public static Uri parse(String value){return new Uri();}}',
    'android/os/Handler.java':`package android.os;public class Handler {private static final java.util.Queue<Runnable> queue=new java.util.concurrent.ConcurrentLinkedQueue<>();public boolean post(Runnable task){return queue.add(task);}public boolean postDelayed(Runnable task,long delay){return queue.add(task);}public static boolean hasPending(){return !queue.isEmpty();}public static void drain(){Runnable task;while((task=queue.poll())!=null)task.run();}}`,
    'android/util/Base64.java':'package android.util;public class Base64 {public static final int DEFAULT=0;public static byte[] decode(String text,int flags){return java.util.Base64.getDecoder().decode(text);}}',
    'android/util/Log.java':'package android.util;public class Log {public static int e(String tag,String text,Throwable error){return 0;}}',
    'android/webkit/ValueCallback.java':'package android.webkit;public interface ValueCallback<T>{void onReceiveValue(T value);}',
    'android/webkit/WebView.java':'package android.webkit;public class WebView {public java.util.function.Function<String,String> response;public int discards;public void evaluateJavascript(String script,ValueCallback<String> callback){if(script.contains("&&delete"))discards++;if(callback!=null)callback.onReceiveValue(response.apply(script));}}'
  };
  for(const[name,body]of Object.entries(stubs)){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,body);}
  const binary=name=>path.join(jdk,'bin',name+(process.platform==='win32'?'.exe':''));
  execFileSync(binary('javac'),['-encoding','UTF-8','-cp',jar,'-d',classes,...Object.keys(stubs).map(name=>path.join(output,name)),path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app/BlobDownloads.java'),path.resolve(__dirname,'../android/tests/BlobDownloadsTest.java')],{stdio:'pipe',windowsHide:true});
  const result=execFileSync(binary('java'),['-cp',classes+path.delimiter+jar,'com.pipiphone.app.BlobDownloadsTest'],{encoding:'utf8',windowsHide:true});
  assert.match(result,/PASS blob downloads: 7 controlled cases/);console.log(result.trim());console.log('Isolated BlobDownloads JVM outputs: '+output);
});
