// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME,jar=process.env.PIPI_ANDROID_TEST_JSON_JAR;
const available=jdk&&jar&&fs.existsSync(path.join(jdk,'bin','javac'+(process.platform==='win32'?'.exe':'')))&&fs.existsSync(jar);

test('native session ports reject stale documents and scoped expiry cannot clear a replacement account',{skip:available?false:'Set JAVA_HOME and PIPI_ANDROID_TEST_JSON_JAR for the real Java boundary methods'},()=>{
  const main=fs.readFileSync(path.join(root,'android/app/src/main/java/com/pipiphone/app/MainActivity.java'),'utf8');
  function section(begin,end){const first=main.indexOf(begin),last=main.indexOf(end,first);assert.ok(first>=0&&last>first);return main.slice(first,last);}
  function method(signature){return section('    private '+signature,'\n    }')+'\n    }\n';}
  // Run the shipped methods. Android UI/scheduler/network boundaries are controlled here;
  // actual HTTP cookie recovery and AssetBundle protocol checks have separate JVM suites.
  const methods=section('    private void expireVerifiedSession() {','    private final Runnable expireForegroundFeed =')+
    ['void closeSessionPort()','boolean postNativeEvent(','void offerSessionPort(','String handleSessionCommand(','void requestNotificationCursor()'].map(method).join('\n');
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-native-session-boundary-'));
  const java=String.raw`package com.pipiphone.app;
import org.json.*;import java.util.*;
public final class NativeSessionBoundaryTest {
 static final String A="a".repeat(64),B="b".repeat(64),COOKIE="pipi_session="+"c".repeat(64);
 static int cases;
 static void check(boolean pass,String text){if(!pass)throw new AssertionError(text);}
 interface Checked{void run()throws Exception;}
 static void run(String name,Checked body)throws Exception{PhoneNotifications.reset();body.run();cases++;System.out.println("PASS "+name);}
 static final class Uri {final String value;Uri(String v){value=v;}static Uri parse(String v){return new Uri(v);}}
 static final class WebMessage {final String data;final WebMessagePort[] ports;WebMessage(String d){this(d,new WebMessagePort[0]);}WebMessage(String d,WebMessagePort[] p){data=d;ports=p;}String getData(){return data;}}
 static final class WebMessagePort {WebMessageCallback callback;boolean closed;final List<WebMessage> replies=new ArrayList<>();void close(){closed=true;}void setWebMessageCallback(WebMessageCallback v){callback=v;}void postMessage(WebMessage value){check(!closed,"closed ports cannot reply");replies.add(value);}void deliver(String data){callback.onMessage(this,new WebMessage(data));}static abstract class WebMessageCallback{public abstract void onMessage(WebMessagePort source,WebMessage message);}}
 static final class WebView {boolean focused=true;boolean hasWindowFocus(){return focused;}String url="http://127.0.0.1:12345/";int offers,clears;Uri target;WebMessage offered;final List<String> scripts=new ArrayList<>();String getUrl(){return url;}WebMessagePort[] createWebMessageChannel(){return new WebMessagePort[]{new WebMessagePort(),new WebMessagePort()};}void postWebMessage(WebMessage v,Uri u){offers++;target=u;offered=v;}void clearCache(boolean disk){check(disk,"clear disk cache");clears++;}void evaluateJavascript(String js,Object callback){scripts.add(js);}}
 static final class TrustedOrigin {final String value="http://127.0.0.1:12345";boolean isAppPage(String url){return (value+"/").equals(url);}}
 static final class AssetBundle {String token="document-one";boolean allowed=true,rechecking;boolean ownsMicrophoneToken(String v){return token!=null&&token.equals(v);}boolean allowsBusiness(){return allowed;}boolean beginReverification(){if(rechecking)return false;rechecking=true;return true;}String currentDocumentToken(){return token;}}
 static final class Handler {final List<Runnable> pending=new ArrayList<>();int delayed,removed;void post(Runnable v){pending.add(v);}void postDelayed(Runnable v,long ms){check(ms==45001,"health lease remains 45 seconds");delayed++;}void removeCallbacks(Runnable v){removed++;}void flush(){int count=0;while(!pending.isEmpty()){check(++count<30,"bounded queued work");pending.remove(0).run();}}}
 static final class Preferences {final Map<String,Object> values=new HashMap<>();boolean writable=true;Editor edit(){return new Editor();}final class Editor {Editor remove(String k){values.remove(k);return this;}Editor putString(String k,String v){values.put(k,v);return this;}Editor putLong(String k,long v){values.put(k,v);return this;}void apply(){}boolean commit(){return writable;}}}
 static final class MediaCache {int clears;void clear(boolean revoke){check(revoke,"expiry revokes cache binding");clears++;}}
 static final class CookieManager {static final CookieManager I=new CookieManager();static CookieManager getInstance(){return I;}void flush(){}}
 static final class SystemClock {static long elapsedRealtime(){return 1000;}}
 static final class PhoneNotifications {static void revokeAlerts(Object c){alertsRevoked++;} static int alertsRevoked;static String currentCookie;static int healthyWrites,resumes,cursorWrites;static long cursorAt;static JSONArray cursorIds;static boolean healthy;static void reset(){alertsRevoked=0;currentCookie=COOKIE;healthyWrites=0;resumes=0;cursorWrites=0;healthy=false;}static String cookie(String origin){return currentCookie;}static void setForegroundFeed(Object context,String origin,String scope,boolean value){healthyWrites++;healthy=value;}static void resumeAfterLogin(Object context){resumes++;}static void updateCursor(Object context,String origin,long at,JSONArray ids){cursorWrites++;cursorAt=at;cursorIds=ids;}}
 final WebView web=new WebView();AssetBundle assets=new AssetBundle();final TrustedOrigin origin=new TrustedOrigin();final Handler handler=new Handler();final Preferences prefs=new Preferences();final MediaCache mediaCache=new MediaCache();WebMessagePort sessionPort;
 static final class AppMode {static boolean isLocal(Object c){return false;}}
 static final class ModeSessionCookies {static void saveLocalSession(Object c,String o){}static void clearLocalSession(Object c){}}
 static final class VoicePlayer { int stops; void stop(){stops++;} }
 final VoicePlayer voicePlayer=new VoicePlayer();
 int voiceCommands;boolean backInFlight,lightStatusBarIcons,lightNavigationIcons,webCanBack;final Runnable backDeadline=()->{};
 void applyStatusBarAppearance(){}
 final NativeHostBridge nativeHost=new NativeHostBridge(new NativeHostBridge.Host(){
   public void emit(JSONObject value){postNativeEvent(value);}
   public String invoke(JSONObject value,boolean trusted){if(!trusted||!value.optString("action").equals("voice-play"))return "denied";voiceCommands++;return "ok";}
 });
 String mediaScope=A,mediaCookieDigest=CompatNotificationBinding.cookieDigest(COOKIE),snapshotClaim="",pendingMediaScope="",pendingFeedScope="",verifiedScope="",nativeRecordingToken;
 boolean pendingFeedConnected,warmBoot=true,mediaNetworkReady=true,paused,destroyed;long pendingFeedAt;int mediaGeneration,connectionGeneration,verifyCalls,compatibilityChecks,errors,settingsUpdates;final Runnable expireForegroundFeed=()->{};
 boolean isDestroyed(){return destroyed;}void showError(String text){errors++;}void updateSettingsStatus(){settingsUpdates++;}
  boolean pageReady=true;
  boolean bubble,bound=true;
  int collapses;
  boolean isBubbleHost(){return bubble;}
  Object getIntent(){return this;}
  boolean notificationTargetsCurrentSession(Object target){return target==this&&bound;}
  boolean closeExpiredBubble(){return !bound;}
  void systemBubbleBack(){collapses++;}
  static final class ForegroundAlerts {static int played;static void play(Object activity,String scope,String role,String id){played++;}}
  int reconciliations;
  boolean localStartPending;
  void startLocalNode(boolean recover){}
  void checkPostedNotifications(){reconciliations++;}
 void verifyMediaSession(String expected){verifyCalls++;verifiedScope=expected;}
 void verifyCompatibility(AssetBundle d,TrustedOrigin o,int generation,boolean first,boolean navigation){compatibilityChecks++;check(!first&&!navigation,"prompt does not authorize navigation");}
 String command(String action,String scope){return new JSONObject().put("action",action).put("scope",scope).toString();}
 String health(String scope,boolean value){return new JSONObject().put("action","health").put("scope",scope).put("connected",value).toString();}
 void offer(){offerSessionPort(web,assets,assets.token);}
`+methods+String.raw`
 public static void main(String[] args)throws Exception {
  run("port transfers once to the exact configured origin",()->{var a=new NativeSessionBoundaryTest();a.offer();check(a.web.offers==1&&a.sessionPort!=null,"issued once");check(a.web.target.value.equals(a.origin.value),"target is exact origin");check(a.web.offered.ports.length==1&&a.web.offered.data.equals("pipi-session-port:document-one"),"nonce accompanies transferred port");a.offer();check(a.web.offers==1,"no duplicate transfer");});
  run("foreign views, old bundles, invalid tokens and non-app pages receive no port",()->{var a=new NativeSessionBoundaryTest();a.offerSessionPort(new WebView(),a.assets,a.assets.token);a.offerSessionPort(a.web,new AssetBundle(),a.assets.token);a.offerSessionPort(a.web,a.assets,"old-token");a.web.url="https://other.example/";a.offer();check(a.sessionPort==null&&a.web.offers==0,"no port escaped");});
  run("current port defers real identity verification until after the callback",()->{var a=new NativeSessionBoundaryTest();a.offer();a.sessionPort.deliver(a.command("begin",A));check(a.verifyCalls==0&&a.pendingMediaScope.equals(A),"no synchronous cookie work");a.handler.flush();check(a.verifyCalls==1&&a.verifiedScope.equals(A),"verify requested scope");});
  run("only the negotiated live document can invoke a native operation",()->{
   var a=new NativeSessionBoundaryTest();a.offer();var p=a.sessionPort;
   p.deliver("{\"action\":\"voice-play\",\"requestId\":\"n1\"}");check(a.voiceCommands==0,"negotiation required");
   p.deliver("{\"action\":\"native-info\"}");check(new JSONObject(p.replies.get(1).data).getString("event").equals("host-capabilities"),"capabilities use same port");
   a.assets.allowed=false;p.deliver("{\"action\":\"voice-play\",\"requestId\":\"n2\"}");check(a.voiceCommands==0,"readonly page denied");
   a.assets.allowed=true;p.deliver("{\"action\":\"voice-play\",\"requestId\":\"n3\"}");check(a.voiceCommands==1&&new JSONObject(p.replies.get(3).data).getString("result").equals("ok"),"acknowledged verified native command");
   a.closeSessionPort();a.offer();p.deliver("{\"action\":\"voice-play\",\"requestId\":\"n4\"}");check(a.voiceCommands==1,"stale peer has no side effects");
   a.sessionPort.deliver("{\"action\":\"voice-play\",\"requestId\":\"n5\"}");check(a.voiceCommands==1,"new peer negotiates separately");
  });
  run("ready and accepted commands acknowledge only the live document port",()->{var a=new NativeSessionBoundaryTest();a.offer();var port=a.sessionPort;port.deliver(new JSONObject().put("action","ready").put("requestId","s1").toString());check(port.replies.size()==1,"ready receipt");var ready=new JSONObject(port.replies.get(0).data);check(ready.getString("requestId").equals("s1")&&ready.getString("result").equals("ok"),"exact ready id acknowledged");check(a.verifyCalls==0&&a.pendingMediaScope.isEmpty(),"ready cannot authorize a new identity");port.deliver(new JSONObject().put("action","begin").put("scope",A).put("requestId","s2").toString());var begin=new JSONObject(port.replies.get(1).data);check(begin.getString("requestId").equals("s2")&&begin.getString("result").equals("queued"),"begin remains deferred and acknowledged");a.handler.flush();check(a.verifyCalls==1,"one accepted verification");a.closeSessionPort();a.offer();port.deliver(new JSONObject().put("action","snapshot").put("scope",A).put("requestId","s3").toString());check(port.replies.size()==2&&a.snapshotClaim.isEmpty(),"revoked peer cannot reply or mutate snapshot");});
  run("clear revokes before any port receipt and denied actions never look accepted",()->{var a=new NativeSessionBoundaryTest();a.offer();var port=a.sessionPort;port.deliver(new JSONObject().put("action","unknown").put("scope",A).put("requestId","s1").toString());check(new JSONObject(port.replies.get(0).data).getString("result").equals("denied"),"denial is explicit");port.deliver(new JSONObject().put("action","clear").put("scope",A).put("requestId","s2").toString());check(port.closed&&a.sessionPort==null&&a.mediaScope.isEmpty(),"clear immediately revoked identity and port");check(port.replies.size()==1,"closed clear source receives no false live receipt");});
  run("closed old port callbacks cannot mutate a replacement session",()->{var a=new NativeSessionBoundaryTest();a.offer();var old=a.sessionPort;a.closeSessionPort();a.offer();old.deliver(a.command("clear",A));check(old.closed&&a.mediaCache.clears==0&&a.sessionPort!=null,"old source rejected");});
  run("document nonce rotation, bundle replacement and foreign navigation revoke old callbacks",()->{for(int which=0;which<3;which++){var a=new NativeSessionBoundaryTest();a.offer();var old=a.sessionPort;if(which==0)a.assets.token="new-document";if(which==1)a.assets=new AssetBundle();if(which==2)a.web.url="http://127.0.0.1:12345/other";old.deliver(a.command("clear",A));check(a.mediaCache.clears==0,"stale document rejected");}});
  run("JSON commands require an issued document and bounded valid payload",()->{var a=new NativeSessionBoundaryTest();for(String action:List.of("verify","begin","clear","snapshot"))check(a.handleSessionCommand(a.command(action,A),true,false).equals("denied"),"unissued "+action);for(String invalid:List.of("{","x".repeat(513),a.command("begin","bad")))check(a.handleSessionCommand(invalid,true,true).equals("denied"),"invalid payload denied");check(a.verifyCalls==0&&a.mediaCache.clears==0,"no identity work");});
  run("unverified first document can request checks but cannot grant business access",()->{var a=new NativeSessionBoundaryTest();a.mediaScope="";a.assets.allowed=false;check(a.handleSessionCommand("begin",false,true).equals("denied"),"legacy begin gated");check(a.handleSessionCommand(a.command("begin",A),false,true).equals("queued"),"scope declaration queued");a.handler.flush();check(a.verifyCalls==0&&!a.assets.allowed&&a.mediaScope.isEmpty(),"no unverified grant");check(a.handleSessionCommand(a.command("verify",A),false,true).equals("queued"),"real compatibility check requested");a.handler.flush();check(a.compatibilityChecks==1&&!a.assets.allowed,"check does not grant permission by itself");});
  run("queued begin cannot survive a connection change or superseded account",()->{var a=new NativeSessionBoundaryTest();a.handleSessionCommand(a.command("begin",A),true,true);a.connectionGeneration++;a.handler.flush();check(a.verifyCalls==0,"old connection work rejected");a.handleSessionCommand(a.command("begin",A),true,true);a.handleSessionCommand(a.command("begin",B),true,true);a.handler.flush();check(a.verifyCalls==1&&a.verifiedScope.equals(B),"only new account checked");});
  run("snapshot claims persist only for the verified scope and live cookie",()->{var a=new NativeSessionBoundaryTest();a.handleSessionCommand(a.command("snapshot",B),true,true);a.handler.flush();check(a.prefs.values.isEmpty(),"wrong scope ignored");a.handleSessionCommand(a.command("snapshot",A),true,true);PhoneNotifications.currentCookie="pipi_session=replaced";a.handler.flush();check(a.prefs.values.isEmpty(),"old cookie ignored");PhoneNotifications.currentCookie=COOKIE;a.handleSessionCommand(a.command("snapshot",A),true,true);a.handler.flush();check(A.equals(a.prefs.values.get("media_snapshot_scope")),"verified snapshot persisted");});
  run("foreground health needs verified scope, live cookie and active foreground",()->{var a=new NativeSessionBoundaryTest();a.handleSessionCommand(a.health(A,true),false,true);a.mediaNetworkReady=false;a.handleSessionCommand(a.health(A,true),true,true);a.mediaNetworkReady=true;a.handleSessionCommand(a.health(B,true),true,true);PhoneNotifications.currentCookie="other";a.handleSessionCommand(a.health(A,true),true,true);check(PhoneNotifications.healthyWrites==0,"unverified claims queued or denied");PhoneNotifications.currentCookie=COOKIE;a.handleSessionCommand(a.health(A,true),true,true);check(PhoneNotifications.healthy&&a.handler.delayed==1,"healthy lease");a.paused=true;a.handleSessionCommand(a.health(A,true),true,true);check(!PhoneNotifications.healthy,"background resumes native fallback");});
  run("new ready receipts negotiate cursor support and identity or permission readiness requests a replay",()->{var a=new NativeSessionBoundaryTest();a.offer();a.sessionPort.deliver(new JSONObject().put("action","ready").put("requestId","s1").toString());check(new JSONObject(a.sessionPort.replies.get(0).data).getBoolean("notificationCursor"),"cursor support was not negotiated");a.mediaNetworkReady=false;a.requestNotificationCursor();check(a.sessionPort.replies.size()==1,"unverified identity requested cursor");a.mediaNetworkReady=true;a.requestNotificationCursor();check(new JSONObject(a.sessionPort.replies.get(1).data).getString("event").equals("notification-cursor-ready"),"initial cursor not requested after native readiness");});
  run("confirmed zero and same-millisecond cursors reach native policy only within the active cookie scope",()->{var a=new NativeSessionBoundaryTest();var value=new JSONObject().put("action","notification-cursor").put("scope",A).put("at",0).put("ids",new JSONArray());check(a.handleSessionCommand(value.toString(),true,true).equals("ok")&&PhoneNotifications.cursorAt==0,"zero-message baseline absent");value.put("at",100).put("ids",new JSONArray(List.of("a","b","c","d","e","f")));a.handleSessionCommand(value.toString(),true,true);check(PhoneNotifications.cursorWrites==2&&PhoneNotifications.cursorIds.length()==6,"same-ms cursor not applied");for(int variant=0;variant<5;variant++){a.mediaNetworkReady=variant!=0;PhoneNotifications.currentCookie=variant==1?"another-cookie":COOKIE;value.put("scope",variant==2?B:A);check(a.handleSessionCommand(value.toString(),variant!=3,variant!=4).equals("denied"),"unverified cursor accepted: "+variant);}check(PhoneNotifications.cursorWrites==2,"denied cursor mutated native state");});
  run("cursor entry validation rejects strings, fractions, negative time, oversized IDs and excessive batches",()->{var a=new NativeSessionBoundaryTest();for(Object at:new Object[]{"1",-1,1.25,9007199254740992L}){var value=new JSONObject().put("action","notification-cursor").put("scope",A).put("at",at).put("ids",new JSONArray());check(a.handleSessionCommand(value.toString(),true,true).equals("denied"),"bad time accepted");}for(JSONArray ids:new JSONArray[]{new JSONArray(List.of("a","b","c","d","e","f","g")),new JSONArray().put(1),new JSONArray().put("x".repeat(101))}){var value=new JSONObject().put("action","notification-cursor").put("scope",A).put("at",0).put("ids",ids);check(a.handleSessionCommand(value.toString(),true,true).equals("denied"),"invalid IDs accepted");}check(PhoneNotifications.cursorWrites==0,"malformed cursor mutated native state");});
  run("clear rejects another scope and revokes all current native identity state",()->{var a=new NativeSessionBoundaryTest();a.offer();var old=a.sessionPort;a.pendingMediaScope=A;a.snapshotClaim=A;a.pendingFeedScope=A;a.pendingFeedConnected=true;for(String k:List.of("media_origin","media_scope","media_cookie_digest","media_snapshot_scope","media_snapshot_at"))a.prefs.values.put(k,"private");check(a.handleSessionCommand(a.command("clear",B),true,true).equals("denied"),"other account rejected");check(!old.closed&&a.mediaCache.clears==0,"no side effect");check(a.handleSessionCommand(a.command("clear",A),true,true).equals("ok"),"current scope clears");check(old.closed&&a.sessionPort==null&&a.mediaCache.clears==1&&a.web.clears==1,"ports and caches revoked");check(a.mediaGeneration==1&&a.mediaScope.isEmpty()&&a.mediaCookieDigest.isEmpty()&&a.pendingMediaScope.isEmpty()&&a.snapshotClaim.isEmpty()&&!a.mediaNetworkReady&&!a.pendingFeedConnected&&!a.warmBoot,"pending state reset");check(a.prefs.values.isEmpty()&&!PhoneNotifications.healthy,"persistent identity and feed revoked");});
  run("persistent identity cleanup failure remains visible",()->{var a=new NativeSessionBoundaryTest();a.prefs.writable=false;a.revokeMediaSession();check(a.errors==1,"failed disk cleanup explained");});
  run("HTTP expiry closes the port and scopes the IndexedDB clear to the old account",()->{var a=new NativeSessionBoundaryTest();a.offer();var old=a.sessionPort;a.expireVerifiedSession();check(old.closed&&a.mediaCache.clears==1&&a.web.scripts.size()==1,"expiry revoked before JS");String js=a.web.scripts.get(0);check(js.contains("id="+JSONObject.quote(A))&&js.contains("cache.recoveringScope===id")&&js.contains("cache.clear(id)"),"account-specific clear includes recovery");System.out.println("CLEAR_SCRIPT="+Base64.getEncoder().encodeToString(js.getBytes(java.nio.charset.StandardCharsets.UTF_8)));});
  run("pending account expiry is cleared, while foreign or empty pages receive no JS",()->{var a=new NativeSessionBoundaryTest();a.mediaScope="";a.pendingMediaScope=B;a.expireVerifiedSession();check(a.web.scripts.get(0).contains(JSONObject.quote(B)),"pending scope cleared");var empty=new NativeSessionBoundaryTest();empty.mediaScope="";empty.expireVerifiedSession();check(empty.web.scripts.isEmpty(),"no empty-account script");var foreign=new NativeSessionBoundaryTest();foreign.web.url="https://other.example/";foreign.expireVerifiedSession();check(foreign.web.scripts.isEmpty()&&foreign.mediaCache.clears==1,"foreign document cannot receive native data");});
  run("only a live embedded chat can request collapse",()->{
   var a=new NativeSessionBoundaryTest();
   String command=a.command("collapse-bubble",A);
   check(a.handleSessionCommand(command,true,true).equals("denied"),"main window cannot collapse");
   a.bubble=true;
   check(a.handleSessionCommand(command,true,false).equals("denied"),"unissued command");
   a.paused=true;
   check(a.handleSessionCommand(command,true,true).equals("denied"),"hidden task");
   a.paused=false;
   check(a.handleSessionCommand(command,true,true).equals("queued"),"bubble collapse");
   a.bound=false;a.handler.pending.remove(0).run();
   check(a.collapses==0,"stale dispatch");
   a.bound=true;a.handleSessionCommand(command,true,true);a.handler.pending.remove(0).run();
   check(a.collapses==1,"live dispatch");
  });
  run("foreground notification reconciliation requires a trusted active session",()->{
   var a=new NativeSessionBoundaryTest();
   a.offer();a.sessionPort.deliver(new JSONObject().put("action","ready").put("requestId","s1").toString());
   check(new JSONObject(a.sessionPort.replies.get(0).data).getBoolean("notificationReconcile"),"missing negotiated capability");
   for(int variant=0;variant<6;variant++){
    a.mediaNetworkReady=variant!=0;PhoneNotifications.currentCookie=variant==1?"other":COOKIE;a.paused=variant==5;
    check(a.handleSessionCommand(a.command("notification-reconcile",variant==2?B:A),variant!=3,variant!=4).equals("denied"),"accepted invalid reconcile "+variant);
   }
   check(a.reconciliations==0,"unverified trigger escaped");a.paused=false;
   String alarm=new JSONObject(a.command("foreground-alert",A)).put("roleId","friend").put("id","event").toString();
   a.web.focused=false;a.handleSessionCommand(alarm,true,true);a.web.focused=true;
   a.handleSessionCommand(alarm,false,true);a.handleSessionCommand(alarm.replace(A,B),true,true);
   a.paused=true;a.handleSessionCommand(alarm,true,true);a.paused=false;
   check(ForegroundAlerts.played==0,"background or wrong scope rang");
   a.handleSessionCommand(alarm,true,true);check(ForegroundAlerts.played==1,"missing trusted foreground alert");
   check(a.handleSessionCommand(a.command("notification-reconcile",A),true,true).equals("queued")&&a.reconciliations==1,"current identity ignored");
   a.handleSessionCommand(a.command("clear",B),true,true);check(PhoneNotifications.alertsRevoked==0,"foreign logout revoked current alerts");
   a.handleSessionCommand(a.command("clear",A),true,true);check(PhoneNotifications.alertsRevoked==1,"logout retained alerts");
  });
  System.out.println("PASS native session boundary: "+cases+" controlled cases");
 }
}`;
  const file=path.join(output,'NativeSessionBoundaryTest.java');fs.writeFileSync(file,java);
  const production=path.join(root,'android/app/src/main/java/com/pipiphone/app');
  execFileSync(path.join(jdk,'bin','javac'),['-encoding','UTF-8','-cp',jar,'-d',output,path.join(production,'CompatNotificationBinding.java'),path.join(production,'NativeHostBridge.java'),file],{stdio:'pipe',windowsHide:true});
  const result=execFileSync(path.join(jdk,'bin','java'),['-cp',output+path.delimiter+jar,'com.pipiphone.app.NativeSessionBoundaryTest'],{encoding:'utf8',windowsHide:true});
  assert.match(result,/PASS native session boundary: 22 controlled cases/);
  const script=Buffer.from(result.match(/^CLEAR_SCRIPT=(.+)$/m)[1],'base64').toString(),first='a'.repeat(64),second='b'.repeat(64);
  const inspect=({scope=second,recovering='',native='',origin='http://127.0.0.1:12345',nonce='document-one',cachePresent=true}={})=>{
    const cleared=[],meta={content:native},cache={peekScope:()=>scope,recoveringScope:recovering,clear(value){cleared.push(value);if(scope===value)scope='';if(recovering===value)recovering='';}};
    const document={querySelector(selector){return selector.includes('pipi-recording')?{content:nonce}:meta;}};
    vm.runInNewContext(script,{window:{PipiLocalCache:cachePresent?cache:undefined},document,location:{origin}});
    return {cleared,scope,recovering,native:meta.content};
  };
  assert.deepEqual(inspect({scope:first}),{cleared:[first],scope:'',recovering:'',native:''});
  assert.deepEqual(inspect(),{cleared:[],scope:second,recovering:'',native:''});
  assert.deepEqual(inspect({scope:second,recovering:first}),{cleared:[first],scope:second,recovering:'',native:''});
  assert.deepEqual(inspect({scope:second,native:first}),{cleared:[first],scope:second,recovering:'',native:''});
  assert.deepEqual(inspect({native:first,cachePresent:false}),{cleared:[],scope:second,recovering:'',native:''});
  assert.deepEqual(inspect({scope:first,recovering:first,native:first,origin:'https://other.example'}),{cleared:[],scope:first,recovering:first,native:first});
  assert.deepEqual(inspect({scope:first,recovering:first,native:first,nonce:'new-document'}),{cleared:[],scope:first,recovering:first,native:first});
  assert.deepEqual(inspect({scope:second,native:second}),{cleared:[],scope:second,recovering:'',native:second});
  console.log('PASS native expiry injection: 8 origin/document/recovery cases');
  console.log(result.trim());console.log('Isolated JVM outputs: '+output);
});

test('the shipped web cache exits before touching ServiceWorker in native WebView user agents',()=>{
  const source=fs.readFileSync(path.join(root,'public/device-cache.js'),'utf8');
  for(const userAgent of ['Chrome/83.0 PipiPhoneAndroid/1.0','Mozilla/5.0 (Linux; Android 15; wv) Chrome/124.0']){
    let reads=0;const navigator={userAgent,get serviceWorker(){reads++;throw Error('native must not register a web cache');}};
    const window={isSecureContext:true};vm.runInNewContext(source,{window,navigator,location:{protocol:'https:',hostname:'isolated.test'}});
    assert.equal(reads,0);assert.equal(window.PipiDeviceCache,undefined);
  }
  assert.throws(()=>vm.runInNewContext(source,{window:{isSecureContext:true},navigator:{userAgent:'Chrome/124.0',get serviceWorker(){throw Error('ordinary browser reaches SW');}},location:{protocol:'https:',hostname:'isolated.test'}}),/ordinary browser reaches SW/);
});
