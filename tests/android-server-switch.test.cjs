// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const os=require('node:os'),{execFileSync}=require('node:child_process');

const main=fs.readFileSync(path.join(__dirname,'../android/app/src/main/java/com/pipiphone/app/MainActivity.java'),'utf8');
const native=fs.readFileSync(path.join(__dirname,'../android/app/src/main/java/com/pipiphone/app/ServerSwitchCleanup.java'),'utf8');
function script(name,generation,origin='http://127.0.0.1:18766'){
  const start=native.indexOf('    static String '+name+'Script('),section=native.slice(start,native.indexOf('\n    }',start));
  const match=section.match(/return ([\s\S]*);\s*$/);
  assert.ok(match,'Expected Android WebView expression '+name);
  return [...match[1].matchAll(/("(?:\\.|[^"\\])*")|JSONObject\.quote\(origin\)|\bid\b/g)].map(item=>item[1]?JSON.parse(item[1]):item[0]==='id'?generation:JSON.stringify(origin)).join('');
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('changing Android servers keeps the old page alive until its actual cache clear promise commits',async()=>{
  let release,calls=0;
  const store=new Promise(resolve=>release=resolve);
  const window={PipiAndroidPage:{forgetDeviceCache(){calls++;return store;}}};
  const context=vm.createContext({window});
  assert.equal(vm.runInContext(script('begin',10),context),'pending');
  await tick();assert.equal(calls,1);
  assert.equal(vm.runInContext(script('status',10),context),'pending');
  assert.equal(vm.runInContext(script('status',9),context),'failed');
  release(true);await tick();assert.equal(vm.runInContext(script('status',10),context),'done');
  assert.match(main,/boolean current\(\)\{return currentLogin\(form,generation\);\}/);
  assert.match(main,/if\(success\)commit\.run\(\)/);
});
test('failed device storage never signals a completed switch and a missing API requires offline cleanup',async()=>{
  const context=vm.createContext({window:{PipiLocalCache:{clear:()=>Promise.reject(Error('disk failure'))}}});
  assert.equal(vm.runInContext(script('begin',3),context),'pending');await tick();
  assert.equal(vm.runInContext(script('status',3),context),'failed');
  assert.equal(vm.runInContext(script('begin',4),vm.createContext({window:{}})),'fallback');
});

function offlineFixture({origin='http://127.0.0.1:18766',failure=false,hold=false}={}){
  const a='pipi-cache-'+'a'.repeat(64),b='pipi-cache-'+'b'.repeat(64),names=new Set([a,b,'other-private-db','pipi-cache-not-an-app-scope']),removed=[],pending=[];
  const values=new Map([['pipi.android-page.v1','old draft'],['pipi.local-cache.scope.v1','pointer'],['pipi.logout-pending','confirmed logout'],['unrelated-key','keep'],['pipi.appearance.skin','waterdrop']]);
  const storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
  const indexedDB={databases:async()=>[...names].map(name=>({name})),deleteDatabase(name){removed.push(name);const request={};const finish=()=>{if(failure){request.error=Error('disk failure');request.onerror();}else{names.delete(name);request.onsuccess();}};if(hold)pending.push(finish);else setImmediate(finish);return request;}};
  const window={},context=vm.createContext({window,location:{origin},indexedDB,localStorage:storage,sessionStorage:{removeItem(){}},Date,Math});
  return {context,window,values,names,removed,pending,a,b};
}
test('offline cleanup waits for both app databases, preserves unrelated data and never removes the explicit logout lock',async()=>{
  const f=offlineFixture({hold:true});assert.equal(vm.runInContext(script('offline',7),f.context),'pending');await tick();
  assert.deepEqual(f.removed,[f.a,f.b]);assert.equal(vm.runInContext(script('status',7),f.context),'pending');assert.equal(f.values.has('pipi.local-cache.scope.v1'),false);
  f.pending[0]();await tick();assert.equal(vm.runInContext(script('status',7),f.context),'pending');f.pending[1]();await tick();
  assert.equal(vm.runInContext(script('status',7),f.context),'done');assert.equal(f.names.has('other-private-db'),true);assert.equal(f.names.has('pipi-cache-not-an-app-scope'),true);assert.equal(f.values.get('unrelated-key'),'keep');assert.equal(f.values.get('pipi.logout-pending'),'confirmed logout');assert.equal(f.values.get('pipi.appearance.skin'),'waterdrop');assert.equal(f.values.has('pipi.android-page.v1'),false);
});
test('offline cleanup rejects another origin before changing data and propagates a failed deletion',async()=>{
  const wrong=offlineFixture({origin:'http://127.0.0.1:18767'});vm.runInContext(script('offline',8),wrong.context);await tick();assert.equal(vm.runInContext(script('status',8),wrong.context),'failed');assert.deepEqual(wrong.removed,[]);assert.equal(wrong.values.get('pipi.local-cache.scope.v1'),'pointer');
  const bad=offlineFixture({failure:true});vm.runInContext(script('offline',9),bad.context);await tick();await tick();assert.equal(vm.runInContext(script('status',9),bad.context),'failed');assert.equal(bad.values.has('pipi.local-cache.pending.'+'a'.repeat(64)),true,'failed cleanup retains its restart journal');
});

const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME,jar=process.env.PIPI_ANDROID_TEST_JSON_JAR;
const available=jdk&&jar&&fs.existsSync(path.join(jdk,'bin','javac'+(process.platform==='win32'?'.exe':'')))&&fs.existsSync(jar);
test('native switch cleanup has an independent deadline, stale callback protection and a narrow offline WebView',{skip:available?false:'Set JAVA_HOME and PIPI_ANDROID_TEST_JSON_JAR for Java cleanup contracts'},()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-server-switch-'));
  const sources={
    'android/content/Context.java':'package android.content;public class Context {}',
    'android/os/SystemClock.java':'package android.os;public class SystemClock {public static long now;public static long elapsedRealtime(){return now;}}',
    'android/os/Handler.java':'package android.os;public class Handler {static class Job {Runnable task;long at;Job(Runnable r,long a){task=r;at=a;}}public final java.util.List<Job> jobs=new java.util.ArrayList<>();public void postDelayed(Runnable r,long delay){jobs.add(new Job(r,SystemClock.now+delay));}public void removeCallbacks(Runnable r){jobs.removeIf(j->j.task==r);}public void advance(long ms){SystemClock.now+=ms;int n=0;for(;;){Job next=jobs.stream().filter(j->j.at<=SystemClock.now).min(java.util.Comparator.comparingLong(j->j.at)).orElse(null);if(next==null)return;if(++n>1000)throw new AssertionError("unbounded timer");jobs.remove(next);next.task.run();}}public int pending(){return jobs.size();}}',
    'android/webkit/ValueCallback.java':'package android.webkit;public interface ValueCallback<T>{void onReceiveValue(T value);}',
    'android/webkit/RenderProcessGoneDetail.java':'package android.webkit;public class RenderProcessGoneDetail {}',
    'android/webkit/WebSettings.java':'package android.webkit;public class WebSettings {public boolean js,dom,blocked,file=true,content=true;public void setJavaScriptEnabled(boolean v){js=v;}public void setDomStorageEnabled(boolean v){dom=v;}public void setBlockNetworkLoads(boolean v){blocked=v;}public void setAllowFileAccess(boolean v){file=v;}public void setAllowContentAccess(boolean v){content=v;}}',
    'android/webkit/WebViewClient.java':'package android.webkit;public class WebViewClient {public void onPageFinished(WebView w,String url){}public boolean onRenderProcessGone(WebView w,RenderProcessGoneDetail detail){return false;}}',
    'android/webkit/WebView.java':'package android.webkit;public class WebView {public static final java.util.List<WebView> created=new java.util.ArrayList<>();public String reply=String.valueOf((char)34)+"pending"+(char)34,base,html;public boolean destroyed,stopped;public ValueCallback<String> waiting;public WebViewClient client;public final WebSettings settings=new WebSettings();public WebView(android.content.Context c){created.add(this);}public WebSettings getSettings(){return settings;}public void setWebViewClient(WebViewClient c){client=c;}public void evaluateJavascript(String js,ValueCallback<String> done){if(reply==null)waiting=done;else done.onReceiveValue(reply);}public void loadDataWithBaseURL(String b,String h,String type,String encoding,String history){base=b;html=h;client.onPageFinished(this,b);}public void stopLoading(){stopped=true;}public void destroy(){destroyed=true;}}',
    'android/app/Dialog.java':'package android.app;public class Dialog {public boolean showing=true,cancelable=true;public int cancels,dismissals;public void setCancelable(boolean v){cancelable=v;}public void cancel(){cancels++;}public boolean isShowing(){return showing;}public void dismiss(){showing=false;dismissals++;}}'
  };
  const form=fs.readFileSync(path.join(__dirname,'../android/app/src/main/java/com/pipiphone/app/FirstConnectionForm.java'),'utf8');
  const gate=form.slice(form.indexOf('    @Override public void cancel()'),form.indexOf('    public void setBusy('));
  const cancel=main.slice(main.indexOf('    private void cancelFirstConnection()'),main.indexOf('    private void loginConnection('));
  sources['com/pipiphone/app/AppMode.java']='package com.pipiphone.app;final class AppMode {enum Value {UNSET,LOCAL,SERVER} static Value current(Object context){return Value.SERVER;}}';
  sources['com/pipiphone/app/FormGate.java']='package com.pipiphone.app;class FormGate extends android.app.Dialog {boolean cleanupInProgress;'+gate+'}';
  sources['com/pipiphone/app/CancelOwner.java']='package com.pipiphone.app;class CancelOwner {FormGate connectionForm=new FormGate();ServerSwitchCleanup serverSwitchCleanup;int loginGeneration,finishes;boolean initialConnect;void finish(){finishes++;}void showFirstLaunchMode(){}'+cancel+'void attempt(){cancelFirstConnection();}}';
  for(const [name,source]of Object.entries(sources)){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,source);}
  const production=path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app');
  execFileSync(path.join(jdk,'bin','javac'),['-encoding','UTF-8','-cp',jar,'-d',output,...Object.keys(sources).map(name=>path.join(output,name)),path.join(production,'ServerSwitchCleanup.java'),path.resolve(__dirname,'../android/tests/ServerSwitchCleanupTest.java')],{stdio:'pipe',windowsHide:true});
  const result=execFileSync(path.join(jdk,'bin','java'),['-cp',output+path.delimiter+jar,'com.pipiphone.app.ServerSwitchCleanupTest'],{encoding:'utf8',windowsHide:true});assert.match(result,/PASS server switch cleanup: 10 controlled cases/);console.log(result.trim());console.log('Isolated cleanup JVM outputs: '+output);
});
