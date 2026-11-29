package com.pipiphone.app;

import android.content.Context;
import android.os.Handler;
import android.os.SystemClock;
import android.webkit.WebView;

public final class ServerSwitchCleanupTest {
    static int cases;
    static void check(boolean value,String text){if(!value)throw new AssertionError(text);}
    interface Checked {void run();}
    static void run(String name,Checked body){SystemClock.now=0;WebView.created.clear();body.run();cases++;System.out.println("PASS "+name);}
    static final class Owner implements ServerSwitchCleanup.Host {
        boolean active=true;int completions,fallbacks;boolean success;
        public boolean current(){return active;}public void offline(){fallbacks++;}public void completed(boolean ok){completions++;success=ok;}
    }
    static ServerSwitchCleanup create(Handler h,WebView page,Owner host){return new ServerSwitchCleanup(new Context(),h,page,"http://127.0.0.1:18766",17,host);}
    public static void main(String[] args){
        run("a 4.5 second real page promise is awaited before a single completion",()->{Handler h=new Handler();Owner owner=new Owner();WebView page=new WebView(new Context());ServerSwitchCleanup job=create(h,page,owner);job.start();h.advance(4499);check(owner.completions==0,"pending before disk commit");page.reply="\"done\"";h.advance(1+75);check(owner.completions==1&&owner.success&&owner.fallbacks==0,"normal page completes once");check(h.pending()==0,"deadline and poll removed");});
        run("independent watchdog unlocks a renderer that never answers evaluateJavascript",()->{Handler h=new Handler();Owner owner=new Owner();WebView page=new WebView(new Context());page.reply=null;ServerSwitchCleanup job=create(h,page,owner);job.start();check(h.pending()==1,"watchdog independent of callback");h.advance(20000);check(owner.completions==1&&!owner.success,"timeout is failure");page.waiting.onReceiveValue("\"done\"");check(owner.completions==1,"late callback cannot commit");});
        run("a callback queued before a blocked UI expires by monotonic deadline as well",()->{Handler h=new Handler();Owner owner=new Owner();WebView page=new WebView(new Context());page.reply=null;create(h,page,owner).start();SystemClock.now=20001;page.waiting.onReceiveValue("\"done\"");check(owner.completions==1&&!owner.success&&h.pending()==0,"late result checked before success");});
        run("cancellation disposes both deadline and pending callbacks without committing",()->{Handler h=new Handler();Owner owner=new Owner();WebView page=new WebView(new Context());page.reply=null;ServerSwitchCleanup job=create(h,page,owner);job.start();job.cancel();page.waiting.onReceiveValue("\"done\"");h.advance(25000);check(owner.completions==0&&h.pending()==0,"cancelled work stays cancelled");});
        run("a superseded login or destroyed activity cannot complete old cleanup",()->{Handler h=new Handler();Owner owner=new Owner();WebView page=new WebView(new Context());page.reply=null;create(h,page,owner).start();owner.active=false;page.waiting.onReceiveValue("\"done\"");check(owner.completions==0&&h.pending()==0,"owner generation checked");});
        run("a missing old page uses only an offline old-origin WebView with no file or network access",()->{Handler h=new Handler();Owner owner=new Owner();create(h,null,owner).start();WebView offline=WebView.created.get(0);check(owner.fallbacks==1&&owner.completions==0,"fallback must actually finish");check(offline.base.equals("http://127.0.0.1:18766/")&&offline.settings.js&&offline.settings.dom&&offline.settings.blocked&&!offline.settings.file&&!offline.settings.content,"isolated origin and settings");offline.reply="\"done\"";h.advance(75);check(owner.success&&owner.completions==1&&offline.destroyed&&h.pending()==0,"successful helper disposed");});
        run("a missing API or null old-page result does not pretend cleanup succeeded",()->{for(String value:new String[]{"\"fallback\"","null"}){Handler h=new Handler();Owner owner=new Owner();WebView page=new WebView(new Context());page.reply=value;ServerSwitchCleanup job=create(h,page,owner);job.start();check(owner.fallbacks==1&&owner.completions==0,"offline clear required");job.cancel();check(WebView.created.get(WebView.created.size()-1).destroyed,"fallback cancelled safely");}});
        run("offline errors and timeouts fail once without any late switch",()->{Handler h=new Handler();Owner owner=new Owner();ServerSwitchCleanup job=create(h,null,owner);job.start();WebView offline=WebView.created.get(0);offline.reply="\"failed\"";h.advance(75);check(owner.completions==1&&!owner.success&&offline.destroyed,"explicit failure");h.advance(25000);check(owner.completions==1,"no duplicate deadline callback");});
        run("before clearing Back may cancel, while confirmed cleanup rejects every native cancellation route",()->{CancelOwner owner=new CancelOwner();FormGate form=owner.connectionForm;form.cancel();check(form.cancels==1&&form.cancelable,"before cleanup cancellation allowed");form.setCleanupInProgress(true);form.cancel();owner.attempt();check(form.cancels==1&&!form.cancelable&&owner.loginGeneration==0&&owner.connectionForm==form,"both dialog and Main Back blocked");form.setCleanupInProgress(false);owner.attempt();check(owner.loginGeneration==1&&owner.connectionForm==null&&form.dismissals==1,"failure unlocks return and retry");});
        run("initial setup cancellation retains the existing exit behavior",()->{CancelOwner owner=new CancelOwner();owner.initialConnect=true;owner.attempt();check(owner.finishes==1&&owner.loginGeneration==1,"unconfigured first launch may exit");});
        System.out.println("PASS server switch cleanup: "+cases+" controlled cases");
    }
}
