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
