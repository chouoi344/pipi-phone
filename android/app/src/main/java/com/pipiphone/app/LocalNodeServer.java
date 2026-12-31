package com.pipiphone.app;

import android.content.Context;
import android.content.res.AssetManager;
import android.os.Handler;
import android.os.Looper;
import android.system.Os;
import android.util.Log;
import com.caoccao.javet.interop.NodeRuntime;
import com.caoccao.javet.interop.V8Host;
import com.caoccao.javet.interop.callback.IJavetDirectCallable;
import com.caoccao.javet.interop.callback.JavetCallbackContext;
import com.caoccao.javet.interop.callback.JavetCallbackType;
import com.caoccao.javet.values.reference.V8ValueObject;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

/** Only the owner thread uses V8, except Javet's thread-safe termination signal. */
final class LocalNodeServer {
    interface Callback { void ready(TrustedOrigin origin); void failed(String message); }
    private static volatile boolean foreground;
    static void setForeground(boolean visible){foreground=visible;}
    public static final class WeatherVisibility {
        @com.caoccao.javet.annotations.V8Function(name="isForeground")
        public boolean isForeground(){return foreground;}
    }
    private static final String TAG="PipiLocalNode";
    private static final Handler main=new Handler(Looper.getMainLooper());
    private static final ExecutorService control=Executors.newSingleThreadExecutor();
    private static final long START_TIMEOUT_MS=30000, STOP_TIMEOUT_MS=10000;
    // This clock must never share the HTTP control queue: a stuck shutdown cannot stop recovery.
    private static final ScheduledExecutorService watchdog=Executors.newSingleThreadScheduledExecutor(runnable->{
        Thread thread=new Thread(runnable,"PipiLocalNodeWatchdog");thread.setDaemon(true);return thread;
    });
    private static final ArrayList<Callback> pending=new ArrayList<>();
    private static Instance current;
    private static class Instance {
        final Context context;
        final String secret;
        TrustedOrigin origin;
        volatile boolean stopping;
        volatile Thread thread;
        volatile NodeRuntime runtime;
        volatile long stoppingSince;
        final AtomicBoolean checkpointPending=new AtomicBoolean();
        final AtomicBoolean wakePending=new AtomicBoolean();
        final AtomicBoolean trimPending=new AtomicBoolean();
        Instance(Context context){
            this.context=context.getApplicationContext();
            byte[] bytes=new byte[32];new SecureRandom().nextBytes(bytes);
            char[] hex="0123456789abcdef".toCharArray(), encoded=new char[64];
            for(int i=0;i<bytes.length;i++){encoded[2*i]=hex[(bytes[i]&255)>>>4];encoded[2*i+1]=hex[bytes[i]&15];}
            secret=new String(encoded);
        }
    }
    static synchronized String gate(String origin){
        return current!=null&&current.origin!=null&&!current.stopping&&current.origin.value.equals(origin)?current.secret:null;
    }
    static synchronized String currentOrigin(){
        return current!=null&&current.origin!=null&&!current.stopping?current.origin.value:null;
    }
    static TrustedOrigin startBlocking(Context context,long timeoutMs){
        final java.util.concurrent.CountDownLatch latch=new java.util.concurrent.CountDownLatch(1);
        final TrustedOrigin[] holder=new TrustedOrigin[1];
        start(context.getApplicationContext(),new Callback(){
            @Override public void ready(TrustedOrigin origin){holder[0]=origin;latch.countDown();}
            @Override public void failed(String message){latch.countDown();}
        });
        try{latch.await(timeoutMs,java.util.concurrent.TimeUnit.MILLISECONDS);}
        catch(InterruptedException interrupted){Thread.currentThread().interrupt();}
        return holder[0];
    }
    static synchronized boolean isReady(){
        return current!=null&&!current.stopping&&current.origin!=null;
    }
    static synchronized void prewarm(Context context){
        if(current==null)launch(context.getApplicationContext());
    }
    static synchronized void start(Context context,Callback callback){
        if(current!=null&&!current.stopping&&current.origin!=null){
            TrustedOrigin ready=current.origin;main.post(()->callback.ready(ready));return;
        }
        pending.add(callback);
        if(current==null)launch(context);
    }
    private static void launch(Context context){
        Instance instance=new Instance(context);current=instance;
        instance.thread=new Thread(()->run(instance),"PipiLocalNode");
        watchdog.schedule(()->startupTimedOut(instance),CompanionProfile.enabled(context)?320000:START_TIMEOUT_MS,TimeUnit.MILLISECONDS);
        instance.thread.start();
    }
    private static synchronized void listening(Instance instance,int port){
        instance.origin=TrustedOrigin.parse("http://127.0.0.1:"+port);
        if(current!=instance||instance.stopping){shutdown(instance);return;}
        for(Callback callback:pending)main.post(()->callback.ready(instance.origin));
        pending.clear();Log.i(TAG,"Listening on "+instance.origin.value);
    }
    private static synchronized void finished(Instance instance,String failure){
        if(current!=instance)return;
        current=null;
        if(instance.stopping&&!pending.isEmpty()){launch(instance.context);return;}
        for(Callback callback:pending)main.post(()->callback.failed(failure));
        pending.clear();
    }
    private static void run(Instance instance){
        String failure="本机服务已停止";
        try{
            Context context=instance.context;
            File app=extract(context);
            String cache=context.getCacheDir().getAbsolutePath(),zone=TimeZone.getDefault().getID();
            Os.setenv("TMPDIR",cache,true);Os.setenv("TZ",zone,true);
            JSONObject config=new JSONObject().put("cache",cache).put("zone",zone).put("app",app.getAbsolutePath())
                    .put("weatherMode",BuildConfig.LOCAL_WEATHER_MODE)
                    .put("data",new File(context.getFilesDir(),"local-node-data").getAbsolutePath()).put("secret",instance.secret);
            CompanionProfile.configure(context,config);
            try(NodeRuntime node=V8Host.getNodeI18nInstance().createV8Runtime();V8ValueObject bridge=node.createV8ValueObject();
                V8ValueObject weather=node.createV8ValueObject()){
                instance.runtime=node;
                try{
                    if(instance.stopping)return;
                    String[] jsError={null};
                    weather.bind(new WeatherVisibility());node.getGlobalObject().set("__pipiWeather",weather);
                    bridge.bind(new LocalImageProcessor());node.getGlobalObject().set("__pipiNativeImage",bridge);
                    IJavetDirectCallable.NoThisAndNoResult<Exception> ready=args->listening(instance,Integer.parseInt(args[0].toString()));
                    IJavetDirectCallable.NoThisAndNoResult<Exception> failed=args->jsError[0]=args[0].toString();
                    node.getGlobalObject().bindFunction(new JavetCallbackContext("pipiNodeReady",JavetCallbackType.DirectCallNoThisAndNoResult,ready));
                    node.getGlobalObject().bindFunction(new JavetCallbackContext("pipiNodeFailed",JavetCallbackType.DirectCallNoThisAndNoResult,failed));
                    node.getExecutor("const pipiNodeConfig="+config+";\n"+text(context.getAssets(),"start-local-node.js")).executeVoid();
                    node.await();
                    if(jsError[0]!=null)throw new IOException(jsError[0]);
                }finally{instance.runtime=null;}
            }
        }catch(Throwable error){
            // Javet exceptions may contain the embedded JS source, including boot secrets.
            Log.e(TAG,"Local runtime failed: "+error.getClass().getSimpleName());
            failure="PHONE_LEGACY_LIMIT".equals(error.getMessage())
                    ?"资料超过旧版配对限制，请升级服务器后重新配对。"
                    :CompanionProfile.enabled(instance.context)
                    ?"请检查网络，等服务器回复结束后重试。也可从连接设置切回服务器。"
                    :"本机服务启动失败，请重新连接";
        }
        finally{finished(instance,failure);}
    }
    static synchronized void stop(Context context){
        ArrayList<Callback> dropped=new ArrayList<>(pending);pending.clear();
        for(Callback callback:dropped)main.post(()->callback.failed("本机服务已停止"));
        if(current==null||current.stopping)return;
        markStopping(current);
        if(current.origin!=null)shutdown(current);
    }
    private static void markStopping(Instance instance){
        instance.stopping=true;instance.stoppingSince=System.nanoTime();
        watchdog.schedule(()->recoverStopped(instance),STOP_TIMEOUT_MS,TimeUnit.MILLISECONDS);
    }
    private static synchronized void startupTimedOut(Instance instance){
        if(current!=instance||instance.origin!=null||instance.stopping)return;
        for(Callback callback:pending)main.post(()->callback.failed("本机服务启动超时，请重新连接"));
        pending.clear();markStopping(instance);
    }
    private static void forceStop(Instance instance){
        Thread thread=instance.thread;if(thread!=null)thread.interrupt();
        NodeRuntime runtime=instance.runtime;
        if(runtime!=null){
            try{runtime.terminateExecution();}
            catch(RuntimeException error){Log.w(TAG,"Runtime termination failed",error);}
        }
    }
    private static void recoverStopped(Instance instance){
        synchronized(LocalNodeServer.class){
            if(current!=instance||!instance.stopping)return;
            current=null;
            if(!pending.isEmpty())launch(instance.context);
        }
        // Native cleanup also stays off the watchdog, preserving deadlines for the next runtime.
        Thread cleanup=new Thread(()->forceStop(instance),"PipiLocalNodeCleanup");
        cleanup.setDaemon(true);cleanup.start();
    }
    private static void shutdown(Instance instance){
        control.execute(()->{
            try{request(instance,"/__local/shutdown","POST");}
            catch(IOException error){
                Log.w(TAG,"Shutdown request failed",error);
                forceStop(instance);
            }
        });
    }
    static synchronized void checkpoint(Context context){
        Instance instance=current;
        if(instance==null||instance.origin==null||instance.stopping)return;
        if(!instance.checkpointPending.compareAndSet(false,true))return;
        control.execute(()->{
            instance.checkpointPending.set(false);
            if(instance.stopping)return;
            try{
                String body=request(instance,"/__local/checkpoint","POST");
                LocalWakeAlarm.applyFromJson(instance.context,body);
            }catch(IOException error){Log.w(TAG,"Checkpoint failed",error);}
        });
    }
    static synchronized void wake(Context context){
        Instance instance=current;
        if(instance==null||instance.origin==null||instance.stopping)return;
        if(!instance.wakePending.compareAndSet(false,true))return;
        control.execute(()->{
            instance.wakePending.set(false);
            if(instance.stopping)return;
            try{
                String body=request(instance,"/__local/wake","POST");
                LocalWakeAlarm.applyFromJson(instance.context,body);
            }catch(IOException error){Log.w(TAG,"Wake failed",error);}
        });
    }
    static boolean wakeBlocking(Context context){
        return wakeBlocking(context,25_000);
    }
    static boolean wakeBlocking(Context context,int waitMs){
        Instance instance;
        synchronized(LocalNodeServer.class){instance=current;}
        if(instance==null||instance.origin==null||instance.stopping)return false;
        int clamped=Math.max(0,Math.min(45_000,waitMs));
        try{
            String body=request(instance,"/__local/wake?force=1&waitMs="+clamped,"POST",Math.max(5_000,clamped+5_000));
            LocalWakeAlarm.applyFromJson(instance.context,body);
            return true;
        }catch(IOException error){Log.w(TAG,"Blocking wake failed",error);return false;}
    }
    static synchronized void trimMemory(Context context){
        Instance instance=current;
        if(instance==null||instance.origin==null||instance.stopping)return;
        if(!instance.trimPending.compareAndSet(false,true))return;
        control.execute(()->{
            instance.trimPending.set(false);
            if(instance.stopping)return;
            try{request(instance,"/__local/trim","POST");}
            catch(IOException error){Log.w(TAG,"Local memory trim failed",error);}
        });
    }
    static synchronized void ensureHealthy(Context context,Callback callback){
        Instance instance=current;
        if(instance==null||instance.stopping||instance.origin==null){start(context,callback);return;}
        AtomicBoolean answered=new AtomicBoolean();
        Runnable reconnect=()->{
            if(!answered.compareAndSet(false,true))return;
            synchronized(LocalNodeServer.class){
                if(current==instance)stop(context);
                start(context,callback);
            }
        };
        // Queue congestion and an unresponsive HTTP body both have an independent deadline.
        watchdog.schedule(reconnect,8000,TimeUnit.MILLISECONDS);
        control.execute(()->{
            try{
                request(instance,"/api/status","GET");
                synchronized(LocalNodeServer.class){
                    if(!answered.compareAndSet(false,true))return;
                    if(current==instance&&!instance.stopping)main.post(()->callback.ready(instance.origin));
                    else start(context,callback);
                }
            }
            catch(IOException error){reconnect.run();}
        });
    }
    private static String request(Instance instance,String path,String method)throws IOException{
        return request(instance,path,method,5000);
    }
    private static String request(Instance instance,String path,String method,int readTimeoutMs)throws IOException{
        HttpURLConnection connection=(HttpURLConnection)new URL(instance.origin.value+path).openConnection(Proxy.NO_PROXY);
        try{
            connection.setConnectTimeout(3000);connection.setReadTimeout(readTimeoutMs);connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("X-Pipi-Local-Gate",instance.secret);connection.setRequestMethod(method);
            if("POST".equals(method)){connection.setDoOutput(true);connection.setFixedLengthStreamingMode(0);connection.getOutputStream().close();}
            if(connection.getResponseCode()!=200)throw new IOException("HTTP "+connection.getResponseCode());
            try(InputStream input=connection.getInputStream();ByteArrayOutputStream output=new ByteArrayOutputStream()){
                byte[] buf=new byte[1024];int n;
                while((n=input.read(buf))!=-1){
                    if(output.size()<65536)output.write(buf,0,Math.min(n,65536-output.size()));
                }
                return output.toString(StandardCharsets.UTF_8.name());
            }
        }finally{connection.disconnect();}
    }
    private static File extract(Context context)throws Exception{
        AssetManager assets=context.getAssets();JSONObject manifest=new JSONObject(text(assets,"local-server/manifest.json"));
        String stamp=BuildConfig.VERSION_CODE+"-"+manifest.getString("sha256");
        File root=new File(context.getFilesDir(),"local-node-app"),target=new File(root,stamp);
        if(!target.isDirectory()){
            File stage=new File(root,"staging");remove(stage);
            copyList(assets,manifest.getJSONArray("files"),"local-server/",stage);
            copyList(assets,manifest.getJSONArray("web"),"phone/",new File(stage,"phone"));
            if(!stage.renameTo(target))throw new IOException("无法安装本机脚本");
        }
        File[] old=root.listFiles();if(old!=null)for(File item:old)if(!item.equals(target))remove(item);
        return target;
    }
    private static void copyList(AssetManager assets,JSONArray files,String prefix,File directory)throws Exception{
        byte[] buffer=new byte[32768];
        for(int i=0;i<files.length();i++){
            String name=files.getString(i);File destination=new File(directory,name),parent=destination.getParentFile();
            if(!parent.isDirectory()&&!parent.mkdirs())throw new IOException("无法创建本机脚本目录");
            try(InputStream input=assets.open(prefix+name);OutputStream output=new FileOutputStream(destination)){
                int count;while((count=input.read(buffer))!=-1)output.write(buffer,0,count);
            }
        }
    }
    private static void remove(File file)throws IOException{
        if(!file.exists())return;
        File[] children=file.listFiles();if(children!=null)for(File child:children)remove(child);
        if(!file.delete())throw new IOException("无法清理旧版脚本："+file.getName());
    }
    private static String text(AssetManager assets,String path)throws IOException{
        try(InputStream input=assets.open(path);ByteArrayOutputStream output=new ByteArrayOutputStream()){
            byte[] buffer=new byte[8192];int count;while((count=input.read(buffer))!=-1)output.write(buffer,0,count);
            return output.toString(StandardCharsets.UTF_8.name());
        }
    }
}
