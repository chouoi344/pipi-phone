// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME,jar=process.env.PIPI_ANDROID_TEST_JSON_JAR;
test('Android entry retries are bounded, never replay a login body, and respect cancellation',{skip:!jdk||!jar},t=>{
  const root=path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app');
  const src=fs.readFileSync(path.join(root,'MainActivity.java'),'utf8');
  function section(start,end){
    const a=src.indexOf('    private '+start),b=src.indexOf('    private '+end,a);
    assert.ok(a>=0&&b>a);return src.slice(a,b);
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-entry-'));
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
  const java=`package com.pipiphone.app;
import java.io.*;
import java.net.*;
import java.util.*;
import javax.net.ssl.SSLException;
class TrustedOrigin {
    String value="https://sample.invalid",fault="";
    int requests,writes;
    boolean isAppPage(String u){return u.startsWith(value+"/");}
    boolean isPrivateHost(){return false;}
    HttpURLConnection open(String path) throws IOException {
        if (!path.equals("/api/login")) throw new AssertionError();
        requests++;
        return new HttpURLConnection(new URL(value+path)){
            public void connect(){} public void disconnect(){} public boolean usingProxy(){return false;}
            public OutputStream getOutputStream() throws IOException {
                if(fault.equals("dns") || (fault.equals("blip")&&requests==1))throw new UnknownHostException();
                if(fault.equals("tls"))throw new SSLException("untrusted");
                return new OutputStream(){public void write(int b){} public void write(byte[] bytes)throws IOException{
                    writes++;
                    if(fault.equals("write"))throw new SocketException();
                }};
            }
            public int getResponseCode()throws IOException{
                if(fault.equals("late"))throw new SocketTimeoutException();
                return fault.equals("429")?429:401;
            }
        };
    }
}
class MainActivity {
    boolean paused,pageReady,local,current=true;
    int entryRetryCount,connectionGeneration,documentGeneration,loads,errors;
    Object errorPanel;
    Runnable entryRetry;
    TrustedOrigin origin=new TrustedOrigin();
    static class AppMode {static boolean isLocal(MainActivity owner){return owner.local;}}
    record WebResourceRequest(String getUrl,String getMethod){}
    static class Handler {
        Runnable job;int delay;
        void removeCallbacks(Runnable task){if(job==task)job=null;}
        void postDelayed(Runnable task,int millis){job=task;delay=millis;}
        void post(Runnable task){task.run();}
        void advance(){Runnable task=job;job=null;if(task!=null)task.run();}
    }
    Handler handler=new Handler();
    MainActivity web=this;
    void loadUrl(String url){loads++;}
    boolean isFinishing(){return false;}boolean isDestroyed(){return false;}
    class FirstConnectionForm{void setBusy(boolean b){}void showError(String f,String m){errors++;}}
    boolean currentLogin(FirstConnectionForm f,int g){return current;}
    void runWork(Runnable task,Runnable busy){task.run();}
    void revokeMediaSession(){}void finishLoginConnection(TrustedOrigin t,boolean n){throw new AssertionError();}
    void clearBeforeServerSwitch(FirstConnectionForm f,int g,Runnable task){throw new AssertionError();}
    Set<String> prefs=Set.of();
    static class CookieManager {
        static CookieManager getInstance(){throw new AssertionError();}
        void setCookie(String u,String c,java.util.function.Consumer<Boolean> ok){}String getCookie(String u){return "";}void flush(){}
    }
    ${section('boolean retryEntry','void showError')}
    ${section('void attemptLogin','void clearBeforeServerSwitch')}
    static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
    public static void main(String[] args){
        MainActivity a=new MainActivity();
        String home=a.origin.value+"/";
        WebResourceRequest req=new WebResourceRequest(home,"GET");
        check(!a.retryEntry(new WebResourceRequest(home,"POST")),"post");
        check(!a.retryEntry(new WebResourceRequest(home+"api/status","GET")),"api");
        check(!a.retryEntry(new WebResourceRequest("https://elsewhere.invalid/","GET")),"other origin");
        a.local=true;check(!a.retryEntry(req),"local");a.local=false;
        check(a.retryEntry(req)&&a.retryEntry(req)&&a.handler.delay==1000,"first");
        a.handler.advance();check(a.retryEntry(req)&&a.handler.delay==3000,"second");
        a.handler.advance();check(!a.retryEntry(req)&&a.loads==2,"cap");
        a=new MainActivity();a.retryEntry(req);a.connectionGeneration++;a.handler.advance();
        a.retryEntry(req);a.documentGeneration++;a.handler.advance();check(a.loads==0,"stale");
        a=new MainActivity();a.retryEntry(req);a.cancelEntryRetry();a.handler.advance();check(a.loads==0,"cancel");
        for(String fault:List.of("blip","dns","tls","write","late","401","429","cancel","background")){
            a=new MainActivity();
            a.origin.fault=List.of("cancel","background").contains(fault)?"blip":fault;
            a.attemptLogin(a.new FirstConnectionForm(),1,a.origin,"test-only",false,true);
            a.current=!fault.equals("cancel");a.paused=fault.equals("background");
            a.handler.advance();a.handler.advance();
            check(a.origin.requests==(List.of("blip","dns").contains(fault)?2:1),"attempts "+fault);
            check(a.origin.writes==(List.of("dns","tls","cancel","background").contains(fault)?0:1),"writes "+fault);
            check(a.errors==(a.current?1:0),"form "+fault);
        }
    }
}`;
  const file=path.join(dir,'MainActivity.java');
  fs.writeFileSync(file,java);
  const bin=name=>path.join(jdk,'bin',name+(process.platform==='win32'?'.exe':''));
  execFileSync(bin('javac'),['-encoding','UTF-8','-cp',jar,'-d',dir,file,path.join(root,'ServerLogin.java')],{windowsHide:true});
  execFileSync(bin('java'),['-cp',dir+path.delimiter+jar,'com.pipiphone.app.MainActivity'],{windowsHide:true});
});
