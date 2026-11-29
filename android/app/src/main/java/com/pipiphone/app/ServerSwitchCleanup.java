package com.pipiphone.app;

import android.content.Context;
import android.os.Handler;
import android.os.SystemClock;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;

/** One confirmed server switch. No server request or application page runs in the fallback. */
final class ServerSwitchCleanup {
    interface Host {
        boolean current();
        void offline();
        void completed(boolean success);
    }
    static final long TIMEOUT_MS=20000;
    private final Context context;
    private final Handler handler;
    private final WebView page;
    private final String origin;
    private final int id;
    private final Host host;
    private WebView offline;
    private boolean finished,fallingBack,offlineStarted;
    private long deadline;
    private final Runnable timeout=()->finish(false);
    private final Runnable poll;

    ServerSwitchCleanup(Context context,Handler handler,WebView page,String origin,int id,Host host) {
        this.context=context;this.handler=handler;this.page=page;this.origin=origin;this.id=id;this.host=host;
        poll=()->evaluate(offline==null?page:offline,statusScript(id));
    }
    void start() {
        if(!host.current()){cancel();return;}
        deadline=SystemClock.elapsedRealtime()+TIMEOUT_MS;
        handler.postDelayed(timeout,TIMEOUT_MS);
        if(page==null)fallback();else evaluate(page,beginScript(id));
    }
    void cancel() { dispose(); }
    private boolean active() {
        if(finished)return false;
        if(!host.current()){dispose();return false;}
        if(SystemClock.elapsedRealtime()>=deadline){finish(false);return false;}
        return true;
    }
    private void evaluate(WebView target,String script) {
        if(!active())return;
        try { target.evaluateJavascript(script,this::received); }
        catch(IllegalStateException unavailable){if(fallingBack)finish(false);else fallback();}
    }
    private void received(String value) {
        if(!active())return;
        if("\"done\"".equals(value)){finish(true);return;}
        if("\"pending\"".equals(value)){handler.postDelayed(poll,75);return;}
        if(!fallingBack && (value==null || "null".equals(value) || "\"fallback\"".equals(value))){fallback();return;}
        finish(false);
    }
    private void fallback() {
        if(!active()||fallingBack)return;
        fallingBack=true;
        host.offline();
        if(!active())return;
        offline=new WebView(context);
        offline.getSettings().setJavaScriptEnabled(true);
        offline.getSettings().setDomStorageEnabled(true);
        offline.getSettings().setBlockNetworkLoads(true);
        offline.getSettings().setAllowFileAccess(false);
        offline.getSettings().setAllowContentAccess(false);
        offline.setWebViewClient(new WebViewClient(){
            @Override public void onPageFinished(WebView view,String url){
                if(view!=offline||offlineStarted||!active())return;
                offlineStarted=true;evaluate(view,offlineScript(origin,id));
            }
            @Override public boolean onRenderProcessGone(WebView view,RenderProcessGoneDetail detail){finish(false);return true;}
        });
        offline.loadDataWithBaseURL(origin+"/","<!doctype html><title>Local cache cleanup</title>","text/html","UTF-8",null);
    }
    private void finish(boolean success) {
        if(finished)return;
        boolean current=host.current();dispose();
        if(current)host.completed(success);
    }
    private void dispose() {
        if(finished)return;
        finished=true;handler.removeCallbacks(timeout);handler.removeCallbacks(poll);
        if(offline!=null){WebView old=offline;offline=null;old.stopLoading();old.destroy();}
    }
    static String beginScript(int id) {
        return "(function(){var page=window.PipiAndroidPage,cache=window.PipiLocalCache;"
                +"if(!(page&&page.forgetDeviceCache)&&!(cache&&cache.clear))return 'fallback';"
                +"var job=window.__pipiServerSwitchClear={id:"+id+",state:'pending'};"
                +"Promise.resolve().then(function(){return page&&page.forgetDeviceCache?page.forgetDeviceCache():cache.clear();})"
                +".then(function(){job.state='done'},function(){job.state='failed'});return 'pending'})()";
    }
    static String statusScript(int id) {
        return "(function(){var job=window.__pipiServerSwitchClear;return job&&job.id==="+id+"?job.state:'failed'})()";
    }
    static String offlineScript(String origin,int id) {
        return "(function(){var job=window.__pipiServerSwitchClear={id:"+id+",state:'pending'};"
                +"Promise.resolve().then(async function(){if(location.origin!=="+JSONObject.quote(origin)+")throw Error('Wrong cleanup origin');"
                +"var names=(await indexedDB.databases()).map(function(row){return row.name}).filter(function(name){return /^pipi-cache-[a-f0-9]{64}$/.test(name)});"
                +"localStorage.setItem('pipi.local-cache.epoch.v1','switch-'+Date.now()+'-'+Math.random());"
                +"localStorage.removeItem('pipi.local-cache.scope.v1');"
                +"localStorage.setItem('pipi.local-cache.clear.v1',JSON.stringify({type:'clear',scope:'',id:'switch-"+id+"'}));"
                +"['pipi.android-page.v1','pipi.chat-drafts','pipi.browser-position'].forEach(function(key){localStorage.removeItem(key);sessionStorage.removeItem(key)});"
                +"await Promise.all(names.map(function(name){var scope=name.slice(11),key='pipi.local-cache.pending.'+scope;localStorage.setItem(key,'switch-"+id+"');"
                +"return new Promise(function(ok,no){var request=indexedDB.deleteDatabase(name);request.onsuccess=function(){localStorage.removeItem(key);ok()};request.onerror=function(){no(request.error)}})}));"
                +"}).then(function(){job.state='done'},function(){job.state='failed'});return 'pending'})()";
    }
}
