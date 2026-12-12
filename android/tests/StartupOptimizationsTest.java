package com.pipiphone.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.ComponentName;
import android.content.pm.ShortcutInfo;
import android.graphics.drawable.Icon;
import android.os.PersistableBundle;
import android.webkit.WebView;
import org.json.JSONObject;

public final class StartupOptimizationsTest {
    static int cases;
    interface Checked { void run(); }
    static void check(boolean value,String why) { if (!value) throw new AssertionError(why); }
    static void test(String label,Checked task) { task.run();cases++;System.out.println("PASS "+label); }
    static void diagnostic(String combined,String features,String syntax,String expected,int calls) {
        Activity activity=new Activity();WebView web=new WebView();web.results.add(combined);
        if(features!=null)web.results.add(features);if(syntax!=null)web.results.add(syntax);
        AlertDialog.last=null;int[] resumes={0};WebViewCompatibility.allow(activity,web,() -> resumes[0]++);
        check(resumes[0]==0,"unsupported view resumed");check(web.scripts.size()==calls,"probe count");
        check(AlertDialog.last!=null&&AlertDialog.last.message.contains(expected),"precise diagnosis: "+expected);
    }
    static ShortcutInfo shortcut(MainActivity activity,String label,String action,int version,String target) {
        PersistableBundle extras=new PersistableBundle();extras.putInt("pipiVersionCode",version);
        return new ShortcutInfo.Builder(activity,"server-settings").setShortLabel(label).setExtras(extras)
                .setIntent(new Intent(activity,MainActivity.class).setAction(action).setComponent(new ComponentName("com.pipiphone.app",target))).build();
    }
    public static void main(String[] args) {
        test("a normal WebView checks APIs and syntax in exactly one IPC and reuses its completed result",() -> {
            Activity a=new Activity();WebView web=new WebView();web.results.add("{\"features\":[],\"syntax\":true}");int[] resumes={0};
            check(!WebViewCompatibility.allow(a,web,() -> resumes[0]++),"first async entry");check(resumes[0]==1,"one resume");check(web.scripts.size()==1,"one IPC");
            check(web.scripts.get(0).equals(WebViewRequirements.COMBINED),"production combined probe");check(WebViewCompatibility.allow(a,web,() -> resumes[0]++),"ready state");check(web.scripts.size()==1&&resumes[0]==1,"ready state does no new IPC");
        });
        test("a different WebView reuses the successful provider and probes again after its update",() -> {
            Activity a=new Activity();WebView first=new WebView();first.results.add("{\"features\":[],\"syntax\":true}");WebViewCompatibility.allow(a,first,()->{});
            check(WebViewCompatibility.allow(a,new WebView(),()->{}),"fresh view cached");
            WebView.provider.versionName="84";WebView updated=new WebView();updated.results.add("{\"features\":[\"fetch\"],\"syntax\":true}");
            check(!WebViewCompatibility.allow(a,updated,()->{}),"updated provider checked");
            check(updated.scripts.size()==1,"updated provider probed");WebView.provider.versionName="83";
        });
        test("a blocked provider cannot bypass the next probe",() -> {
            Activity a=new Activity();WebView bad=new WebView();bad.results.add("{\"features\":[\"fetch\"],\"syntax\":true}");WebViewCompatibility.allow(a,bad,()->{});
            WebView fresh=new WebView();fresh.results.add("{\"features\":[],\"syntax\":true}");check(!WebViewCompatibility.allow(a,fresh,()->{}),"rechecked after failure");check(fresh.scripts.size()==1,"real probe");
        });
        test("pre-26 caches only a successful probe of the matching WebView user agent",() -> {
            Activity a=new Activity();android.os.Build.VERSION.SDK_INT=25;WebView first=new WebView();first.results.add("{\"features\":[],\"syntax\":true}");WebViewCompatibility.allow(a,first,()->{});
            check(WebViewCompatibility.allow(a,new WebView(),()->{}),"legacy cached");android.os.Build.VERSION.SDK_INT=30;
            WebView modern=new WebView();modern.results.add("{\"features\":[],\"syntax\":true}");check(!WebViewCompatibility.allow(a,modern,()->{}),"modern provider needs probe");
        });
        test("concurrent connect calls share the in-flight probe and resume once",() -> {
            Activity a=new Activity();WebView web=new WebView();web.defer=true;int[] resumes={0};
            WebViewCompatibility.allow(a,web,() -> resumes[0]++);check(!WebViewCompatibility.allow(a,web,() -> resumes[0]++),"still checking");check(web.scripts.size()==1,"no duplicate probe");
            web.pending.onReceiveValue("{\"features\":[],\"syntax\":true}");check(resumes[0]==1,"single continuation");
        });
        test("modern engines retain exact missing API names",() -> diagnostic("{\"features\":[\"fetch\",\"FormData\"],\"syntax\":true}",null,null,"fetch、FormData",1));
        test("an unsupported syntax engine falls back to precise ES5 API diagnosis",() -> diagnostic("null","[\"Object.fromEntries\"]",null,"Object.fromEntries",2));
        test("legacy engines with APIs but unsupported async functions or object spread retain the syntax diagnosis",() -> diagnostic("null","[]","null","JavaScript 语法（异步函数和对象展开）",3));
        test("a malformed combined response can still pass the original probes",() -> {
            Activity a=new Activity();WebView web=new WebView();web.results.add("{}");web.results.add("[]");web.results.add("true");int[] resumes={0};
            WebViewCompatibility.allow(a,web,() -> resumes[0]++);check(resumes[0]==1&&web.scripts.size()==3,"original successful fallback");
        });
        test("a null callback retains the original diagnosis rather than throwing",() -> diagnostic(null,"[\"fetch\"]",null,"fetch",2));
        test("destroyed activities cannot be resumed by late probes",() -> {
            Activity a=new Activity();a.destroyed=true;WebView web=new WebView();web.results.add("{\"features\":[],\"syntax\":true}");int[] resumes={0};WebViewCompatibility.allow(a,web,() -> resumes[0]++);check(resumes[0]==0,"destroyed resume blocked");
        });
        test("first launch installs the settings shortcut before any network is needed",() -> {
            MainActivity a=new MainActivity();int before=Icon.creations;MainActivity.installShortcut(a);
            check(a.shortcuts.writes==1&&a.shortcuts.entries.size()==1,"shortcut installed");check(Icon.creations==before+1,"icon only created for install");
            var value=a.shortcuts.entries.get(0);check(value.getIntent().getAction().equals(MainActivity.SETTINGS_ACTION),"settings action");check(value.getExtras().getInt("pipiVersionCode",0)==BuildConfig.VERSION_CODE,"version recorded");
        });
        test("an existing correct shortcut skips rebuilding its icon and writing the launcher registry",() -> {
            MainActivity a=new MainActivity();MainActivity.installShortcut(a);int writes=a.shortcuts.writes,icons=Icon.creations;
            MainActivity.installShortcut(a);check(a.shortcuts.writes==writes&&Icon.creations==icons,"unchanged shortcut untouched");
        });
        test("old app versions and old labels update the shortcut",() -> {
            MainActivity a=new MainActivity();a.shortcuts.entries.add(shortcut(a,a.label,MainActivity.SETTINGS_ACTION,BuildConfig.VERSION_CODE-1,MainActivity.class.getName()));
            MainActivity.installShortcut(a);check(a.shortcuts.writes==1,"old version updated");a.label="服务器设置新文案";MainActivity.installShortcut(a);check(a.shortcuts.writes==2&&a.shortcuts.entries.get(0).getShortLabel().equals(a.label),"label updated");
        });
        test("a stale action or target cannot be mistaken for the settings shortcut",() -> {
            MainActivity a=new MainActivity();a.shortcuts.entries.add(shortcut(a,a.label,"old-action",BuildConfig.VERSION_CODE,MainActivity.class.getName()));MainActivity.installShortcut(a);check(a.shortcuts.writes==1,"action corrected");
            a.shortcuts.entries.clear();a.shortcuts.entries.add(shortcut(a,a.label,MainActivity.SETTINGS_ACTION,BuildConfig.VERSION_CODE,"other.Target"));MainActivity.installShortcut(a);check(a.shortcuts.writes==2,"target corrected");
        });
        test("a legacy shortcut without version metadata is refreshed once",() -> {
            MainActivity a=new MainActivity();a.shortcuts.entries.add(new ShortcutInfo.Builder(a,"server-settings").setShortLabel(a.label).setIntent(new Intent(a,MainActivity.class).setAction(MainActivity.SETTINGS_ACTION)).build());
            MainActivity.installShortcut(a);MainActivity.installShortcut(a);check(a.shortcuts.writes==1,"legacy migration is one-time");
        });
        System.out.println("PROBE_JSON "+JSONObject.quote(WebViewRequirements.COMBINED));
        System.out.println("PASS startup optimizations: "+cases+" controlled JVM cases");
    }
}
