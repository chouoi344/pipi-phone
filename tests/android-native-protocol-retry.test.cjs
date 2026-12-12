'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME;
test('native protocol retry waits two seconds once and cannot authorize a stale activity, origin or document',{skip:!jdk},()=>{
  const production=path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app'),main=fs.readFileSync(path.join(production,'MainActivity.java'),'utf8'),asset=fs.readFileSync(path.join(production,'AssetBundle.java'),'utf8');
  const start=main.indexOf('    private void verifyCompatibility('),end=main.indexOf('    private void loadConnectedPage(',start);assert.ok(start>0&&end>start);
  const retry=asset.slice(asset.indexOf('    synchronized boolean beginNetworkRetry()'),asset.indexOf('    /** Only the native HTTP result'));
  assert.match(asset,/setConnectTimeout\(8000\); connection\.setReadTimeout\(8000\)/);
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-protocol-retry-'));
  const source=String.raw`package com.pipiphone.app;
import java.util.*;
public final class MainActivity {
 static int passed;int connectionGeneration=1,opens,updates,verified;boolean destroyed,pageReady=true;String bundleStatus="",pendingMediaScope="";
 TrustedOrigin origin=new TrustedOrigin("http://synthetic.invalid");AssetBundle assets;final QueueHandler handler=new QueueHandler();final Preferences prefs=new Preferences();final Web web=new Web();
 static void check(boolean v,String m){if(!v)throw new AssertionError(m);}boolean isDestroyed(){return destroyed;}void runWork(Runnable task,Runnable busy){task.run();}void showError(String text){throw new AssertionError(text);}void updateSettingsStatus(){updates++;}void verifyMediaSession(String s){verified++;}void startupMark(String s){}void openPendingChat(){opens++;}void enableLoginNotifications(){}
 static final class TrustedOrigin {final String value;TrustedOrigin(String value){this.value=value;}}
 static final class QueueHandler {final Queue<Runnable> pending=new ArrayDeque<>();final List<Runnable> delayed=new ArrayList<>();final List<Long> waits=new ArrayList<>();void post(Runnable r){pending.add(r);}void postDelayed(Runnable r,long ms){delayed.add(r);waits.add(ms);}void flush(){Runnable r;while((r=pending.poll())!=null)r.run();}void advance(){List<Runnable> work=new ArrayList<>(delayed);delayed.clear();for(Runnable r:work)r.run();flush();}}
 static final class AssetBundle {String compatibilityState="checking";final String[] results;int calls;AssetBundle(String...states){results=states;}String verify(){compatibilityState=results[Math.min(calls++,results.length-1)];return compatibilityState;}boolean allowsBusiness(){return compatibilityState.equals("protocol-v1");}boolean requiresServerPage(){return compatibilityState.equals("server-page");}String hash(){return "hash";}void useServerMode(){}
 `+retry+String.raw` }
 static final class Preferences {int writes;Preferences edit(){return this;}Preferences putString(String k,String v){writes++;return this;}void apply(){}}
 static final class Web {int navigations;void loadUrl(String url){navigations++;}}
 static final class PhoneNotifications {static void onPageFinished(MainActivity activity){}}
 static final class FcmTransport {static void onPageFinished(MainActivity activity){}}
 `+main.slice(start,end)+String.raw`
 void begin(String...states){assets=new AssetBundle(states);verifyCompatibility(assets,origin,connectionGeneration,false,true);handler.flush();}
 public static void main(String[]args){
  MainActivity success=new MainActivity();success.begin("offline","protocol-v1");check(success.assets.calls==1&&success.handler.delayed.size()==1&&success.handler.waits.equals(List.of(2000L)),"one two-second retry");check(!success.assets.allowsBusiness()&&success.opens==0,"early permissions");success.handler.advance();check(success.assets.calls==2&&success.opens==1&&success.prefs.writes==1&&success.handler.delayed.isEmpty(),"successful retry not applied");passed++;
  MainActivity offline=new MainActivity();offline.begin("offline-readonly","offline-readonly");offline.handler.advance();check(offline.assets.calls==2&&!offline.assets.allowsBusiness()&&offline.opens==0&&offline.handler.delayed.isEmpty(),"persistent failure looped or granted permission");passed++;
  MainActivity incompatible=new MainActivity();incompatible.begin("unsupported");check(incompatible.assets.calls==1&&incompatible.handler.delayed.isEmpty()&&incompatible.opens==0,"protocol incompatibility was retried");passed++;
  for(String change:new String[]{"generation","origin","document","destroyed"}){MainActivity old=new MainActivity();old.begin("offline","protocol-v1");AssetBundle first=old.assets;if(change.equals("generation"))old.connectionGeneration++;if(change.equals("origin"))old.origin=new TrustedOrigin("http://other.invalid");if(change.equals("document"))old.assets=new AssetBundle("protocol-v1");if(change.equals("destroyed"))old.destroyed=true;old.handler.advance();check(first.calls==1&&old.opens==0&&old.prefs.writes==0,"stale retry applied after "+change);passed++;}
  MainActivity late=new MainActivity();late.assets=new AssetBundle("protocol-v1");late.verifyCompatibility(late.assets,late.origin,1,false,true);late.connectionGeneration++;late.handler.flush();check(late.prefs.writes==0&&late.opens==0,"late initial result authorized new page");passed++;
  System.out.println("PASS native protocol retry: "+passed+" controlled JVM cases");
 }
}`;
  fs.writeFileSync(path.join(output,'MainActivity.java'),source);const binary=n=>path.join(jdk,'bin',n+(process.platform==='win32'?'.exe':''));
  execFileSync(binary('javac'),['-encoding','UTF-8','-d',output,path.join(output,'MainActivity.java')],{stdio:'pipe',encoding:'utf8',windowsHide:true});
  const result=execFileSync(binary('java'),['-cp',output,'com.pipiphone.app.MainActivity'],{encoding:'utf8',windowsHide:true});assert.match(result,/PASS native protocol retry: 8 controlled JVM cases/);console.log(result.trim());console.log('Production method JVM compilation: '+output);
});

const jsonJar=process.env.PIPI_ANDROID_TEST_JSON_JAR;
test('native media handshake retries IO failures after 2, 5 and 10 seconds without reviving stale sessions',{skip:!jdk||!jsonJar},()=>{
  const main=fs.readFileSync(path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app/MainActivity.java'),'utf8');
  const start=main.indexOf('    private void verifyMediaSession(String expectedScope)'),end=main.indexOf('    private void requestNotificationCursor()',start);assert.ok(start>0&&end>start);
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-media-handshake-'));
  const source=String.raw`package com.pipiphone.app;
import java.util.*;import java.io.*;import java.net.*;import java.nio.charset.StandardCharsets;import org.json.*;
public final class MainActivity {
 static final String SCOPE="a".repeat(64),SUCCESS="{\"authenticated\":true,\"appSessionScope\":\""+SCOPE+"\"}";static int passed;
 int mediaGeneration,connectionGeneration=1,expired,updates,snapshots;boolean destroyed,paused,mediaNetworkReady,pendingFeedConnected;long pendingFeedAt;
 String mediaScope="",mediaCookieDigest="",snapshotClaim="",pendingFeedScope="";
 TrustedOrigin origin=new TrustedOrigin("http://synthetic.invalid");AssetBundle assets=new AssetBundle();final QueueHandler handler=new QueueHandler();final Preferences prefs=new Preferences();final MediaCache mediaCache=new MediaCache();final Runnable expireForegroundFeed=()->{};
 static void check(boolean value,String reason){if(!value)throw new AssertionError(reason);}boolean isDestroyed(){return destroyed;}void runWork(Runnable task,Runnable busy){task.run();}void expireVerifiedSession(){expired++;}void updateSettingsStatus(){updates++;}void rememberSnapshot(String s){snapshots++;}void acceptNativeCookies(HttpURLConnection r,String origin,String cookie){}void requestNotificationCursor(){}void enableOrRequestNotifications(boolean userInitiated){}
 static final class AppMode {static boolean isLocal(Object c){return false;}}
 static final class LocalNodeServer {static String gate(String origin){return null;}}
 static final class ModeSessionCookies {static void saveLocalSession(Object c,String o){}}
 static final class TrustedOrigin {final String value;final Queue<Object> replies=new ArrayDeque<>();final List<Request> requests=new ArrayList<>();TrustedOrigin(String value){this.value=value;}HttpURLConnection open(String path)throws IOException{check(path.equals("/api/status"),"wrong endpoint");Request r=new Request(replies.remove());requests.add(r);return r;}}
 static final class Reply {final int code;final String body;Reply(int code,String body){this.code=code;this.body=body;}}
 static final class Request extends HttpURLConnection {final Object reply;boolean disconnected;Request(Object reply)throws MalformedURLException{super(new URL("http://synthetic.invalid/api/status"));this.reply=reply;}public int getResponseCode()throws IOException{if(reply instanceof IOException)throw (IOException)reply;return ((Reply)reply).code;}public InputStream getInputStream(){return new ByteArrayInputStream(((Reply)reply).body.getBytes(StandardCharsets.UTF_8));}public void disconnect(){disconnected=true;}public boolean usingProxy(){return false;}public void connect(){}}
 static final class AssetBundle {boolean allowed=true;boolean allowsBusiness(){return allowed;}static String readUtf8(InputStream stream,int maximum)throws IOException{return new String(stream.readAllBytes(),StandardCharsets.UTF_8);}}
 static final class CompatNotificationBinding {static String cookieDigest(String cookie){return cookie==null?"":cookie;}}
 static final class PhoneNotifications {static String cookie="session";static int resumes;static String cookie(String origin){return cookie;}static boolean preference(Object c){return false;}static boolean isEnabled(Object c){return false;}static void resumeAfterLogin(MainActivity activity){resumes++;}static void setForegroundFeed(MainActivity a,String origin,String scope,boolean healthy){}}
 static final class CookieManager {static final CookieManager INSTANCE=new CookieManager();static int flushes;static CookieManager getInstance(){return INSTANCE;}void flush(){flushes++;}}
 static final class SystemClock {static long elapsedRealtime(){return 100;}}
 static final class QueueHandler {final Queue<Runnable> pending=new ArrayDeque<>();final List<Runnable> delayed=new ArrayList<>();final List<Long> waits=new ArrayList<>();void post(Runnable r){pending.add(r);}void postDelayed(Runnable r,long ms){delayed.add(r);waits.add(ms);}void removeCallbacks(Runnable r){delayed.remove(r);}void flush(){Runnable r;while((r=pending.poll())!=null)r.run();}void advance(){List<Runnable> work=new ArrayList<>(delayed);delayed.clear();for(Runnable r:work)r.run();flush();}}
 static final class Preferences {int writes;Preferences edit(){return this;}Preferences putString(String k,String v){writes++;return this;}void apply(){}}
 static final class MediaCache {int binds;void bind(String origin,String scope,String cookie,boolean verified){check(verified,"unverified cache");binds++;}}
 `+main.slice(start,end)+String.raw`
 void begin(Object...replies){PhoneNotifications.cookie="session";PhoneNotifications.resumes=0;CookieManager.flushes=0;origin.replies.addAll(Arrays.asList(replies));verifyMediaSession(SCOPE);handler.flush();}
 void checkRequests(){for(Request request:origin.requests){check(request.getConnectTimeout()==8000&&request.getReadTimeout()==10000,"timeout budget");check(!request.getUseCaches()&&"session".equals(request.getRequestProperty("Cookie"))&&"application/json".equals(request.getRequestProperty("Accept")),"request credentials/options");check(request.disconnected,"request connection leaked");}}
 public static void main(String[]args){
  for(int failures=1;failures<=3;failures++){MainActivity a=new MainActivity();Object[] replies=new Object[failures+1];Arrays.fill(replies,new IOException("network unavailable"));replies[failures]=new Reply(200,SUCCESS);a.begin(replies);check(!a.mediaNetworkReady&&a.mediaCache.binds==0&&a.expired==0,"failed handshake authorized or revoked the session");for(int n=0;n<failures;n++)a.handler.advance();check(a.origin.requests.size()==failures+1&&a.handler.waits.equals(List.of(2000L,5000L,10000L).subList(0,failures))&&a.handler.delayed.isEmpty(),"retry order or count");check(a.mediaScope.equals(SCOPE)&&a.mediaNetworkReady&&a.mediaCache.binds==1&&a.prefs.writes==3&&PhoneNotifications.resumes==1&&CookieManager.flushes==1,"successful retry not committed exactly once");a.checkRequests();passed++;}
  MainActivity exhausted=new MainActivity();exhausted.begin(new IOException("down"),new IOException("down"),new IOException("down"),new IOException("down"));for(int n=0;n<3;n++)exhausted.handler.advance();check(exhausted.origin.requests.size()==4&&exhausted.handler.delayed.isEmpty()&&exhausted.handler.waits.equals(List.of(2000L,5000L,10000L))&&!exhausted.mediaNetworkReady&&exhausted.expired==0,"retry limit or preserved cached session");exhausted.checkRequests();passed++;
  MainActivity http=new MainActivity();http.begin(new Reply(503,"unavailable"),new Reply(200,SUCCESS));http.handler.advance();check(http.mediaNetworkReady&&http.origin.requests.size()==2,"HTTP IO failure did not recover");passed++;
  for(Reply reply:new Reply[]{new Reply(401,""),new Reply(200,"{\"authenticated\":false}")}){MainActivity a=new MainActivity();a.begin(reply);check(a.expired==1&&a.handler.delayed.isEmpty()&&!a.mediaNetworkReady,"invalid login was retried or authorized");passed++;}
  MainActivity malformed=new MainActivity();malformed.begin(new Reply(200,"{"));check(malformed.handler.delayed.isEmpty()&&!malformed.mediaNetworkReady&&malformed.expired==0,"JSON parse failure was retried");passed++;
  MainActivity wrongScope=new MainActivity();wrongScope.begin(new Reply(200,SUCCESS.replace(SCOPE,"b".repeat(64))));check(!wrongScope.mediaNetworkReady&&wrongScope.mediaCache.binds==0&&wrongScope.handler.delayed.isEmpty(),"other account accepted");passed++;
  MainActivity unsupported=new MainActivity();unsupported.assets.allowed=false;unsupported.begin(new Reply(200,SUCCESS));check(!unsupported.mediaNetworkReady&&unsupported.mediaCache.binds==0,"unsupported server accepted");passed++;
  MainActivity noCookie=new MainActivity();PhoneNotifications.cookie=null;noCookie.verifyMediaSession(SCOPE);check(noCookie.expired==1&&noCookie.origin.requests.isEmpty()&&noCookie.handler.delayed.isEmpty(),"missing login opened a request");passed++;
  for(String change:new String[]{"generation","connection","origin","document","cookie","destroyed"}){MainActivity a=new MainActivity();a.begin(new IOException("down"),new Reply(200,SUCCESS));TrustedOrigin old=a.origin;if(change.equals("generation"))a.mediaGeneration++;if(change.equals("connection"))a.connectionGeneration++;if(change.equals("origin"))a.origin=new TrustedOrigin("http://other.invalid");if(change.equals("document"))a.assets=new AssetBundle();if(change.equals("cookie"))PhoneNotifications.cookie="replacement";if(change.equals("destroyed"))a.destroyed=true;a.handler.advance();check(old.requests.size()==1&&a.mediaCache.binds==0&&a.prefs.writes==0&&a.handler.delayed.isEmpty(),"stale retry executed after "+change);passed++;}
  MainActivity overlap=new MainActivity();overlap.begin(new IOException("down"),new Reply(200,SUCCESS));overlap.verifyMediaSession(SCOPE);overlap.handler.flush();overlap.handler.advance();check(overlap.origin.requests.size()==2&&overlap.mediaCache.binds==1&&overlap.handler.delayed.isEmpty(),"superseded retry restarted after a new handshake");passed++;
  MainActivity late=new MainActivity();PhoneNotifications.cookie="session";late.origin.replies.add(new Reply(200,SUCCESS));late.verifyMediaSession(SCOPE);late.mediaGeneration++;late.handler.flush();check(late.mediaCache.binds==0&&late.prefs.writes==0&&!late.mediaNetworkReady,"late HTTP receipt authorized a replaced session");passed++;
  System.out.println("PASS native media handshake: "+passed+" controlled JVM cases");
 }
}`;
  fs.writeFileSync(path.join(output,'MainActivity.java'),source);fs.mkdirSync(path.join(output,'android/util'),{recursive:true});fs.writeFileSync(path.join(output,'android/util/Log.java'),'package android.util;public final class Log {public static int w(String tag,String message,Throwable error){return 0;}public static int w(String tag,String message){return 0;}}');
  const binary=n=>path.join(jdk,'bin',n+(process.platform==='win32'?'.exe':''));
  execFileSync(binary('javac'),['-encoding','UTF-8','-cp',jsonJar,'-d',output,path.join(output,'MainActivity.java'),path.join(output,'android/util/Log.java')],{stdio:'pipe',encoding:'utf8',windowsHide:true});
  const result=execFileSync(binary('java'),['-cp',output+path.delimiter+jsonJar,'com.pipiphone.app.MainActivity'],{encoding:'utf8',windowsHide:true});assert.match(result,/PASS native media handshake: 19 controlled JVM cases/);console.log(result.trim());console.log('Production media handshake JVM compilation: '+output);
});
