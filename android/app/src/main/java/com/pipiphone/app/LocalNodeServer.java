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

/** One runtime per application process. Only its owner thread touches V8. */
final class LocalNodeServer {
    interface Callback { void ready(TrustedOrigin origin); void failed(String message); }
    private static final String TAG="PipiLocalNode";
    private static final Handler main=new Handler(Looper.getMainLooper());
    private static final ExecutorService control=Executors.newSingleThreadExecutor();
    private static final ArrayList<Callback> pending=new ArrayList<>();
    private static Instance current;
    private static class Instance {
        final Context context;
        final String secret;
        TrustedOrigin origin;
        boolean stopping;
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
    static synchronized void start(Context context,Callback callback){
        if(current!=null&&!current.stopping&&current.origin!=null){
            TrustedOrigin ready=current.origin;main.post(()->callback.ready(ready));return;
        }
        pending.add(callback);
        if(current==null)launch(context);
    }
    private static void launch(Context context){
        Instance instance=new Instance(context);current=instance;
        new Thread(()->run(instance),"PipiLocalNode").start();
    }
    private static synchronized void listening(Instance instance,int port){
        instance.origin=TrustedOrigin.parse("http://127.0.0.1:"+port);
        if(instance.stopping){shutdown(instance);return;}
        for(Callback callback:pending)main.post(()->callback.ready(instance.origin));
        pending.clear();Log.i(TAG,"Listening on "+instance.origin.value);
    }
    private static synchronized void finished(Instance instance,String failure){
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
                    .put("data",new File(context.getFilesDir(),"local-node-data").getAbsolutePath()).put("secret",instance.secret);
            try(NodeRuntime node=V8Host.getNodeI18nInstance().createV8Runtime();V8ValueObject bridge=node.createV8ValueObject()){
                String[] jsError={null};
                bridge.bind(new LocalImageProcessor());node.getGlobalObject().set("__pipiNativeImage",bridge);
                IJavetDirectCallable.NoThisAndNoResult<Exception> ready=args->listening(instance,Integer.parseInt(args[0].toString()));
                IJavetDirectCallable.NoThisAndNoResult<Exception> failed=args->jsError[0]=args[0].toString();
                node.getGlobalObject().bindFunction(new JavetCallbackContext("pipiNodeReady",JavetCallbackType.DirectCallNoThisAndNoResult,ready));
                node.getGlobalObject().bindFunction(new JavetCallbackContext("pipiNodeFailed",JavetCallbackType.DirectCallNoThisAndNoResult,failed));
                node.getExecutor("const pipiNodeConfig="+config+";\n"+text(context.getAssets(),"start-local-node.js")).executeVoid();
                node.await();
                if(jsError[0]!=null)throw new IOException(jsError[0]);
            }
        }catch(Throwable error){Log.e(TAG,"Local runtime failed",error);failure="本机服务启动失败："+error.getMessage();}
        finally{finished(instance,failure);}
    }
    static synchronized void stop(Context context){
        if(current==null||current.stopping)return;
        current.stopping=true;
        ArrayList<Callback> dropped=new ArrayList<>(pending);pending.clear();
        for(Callback callback:dropped)main.post(()->callback.failed("本机服务已停止"));
        if(current.origin!=null)shutdown(current);
    }
    private static void shutdown(Instance instance){
        control.execute(()->{
            try{request(instance,"/__local/shutdown","POST");}
            catch(IOException error){
                Log.w(TAG,"Shutdown request failed",error);
                synchronized(LocalNodeServer.class){
                    if(current==instance&&!pending.isEmpty()){
                        ArrayList<Callback> waiters=new ArrayList<>(pending);pending.clear();
                        for(Callback callback:waiters)main.post(()->callback.failed("本机服务无响应，请重新打开应用"));
                    }
                }
            }
        });
    }
    static synchronized void checkpoint(Context context){
        Instance instance=current;
        if(instance==null||instance.origin==null||instance.stopping)return;
        control.execute(()->{try{request(instance,"/__local/checkpoint","POST");}catch(IOException error){Log.w(TAG,"Checkpoint failed",error);}});
    }
    static synchronized void ensureHealthy(Context context,Callback callback){
        Instance instance=current;
        if(instance==null||instance.stopping||instance.origin==null){start(context,callback);return;}
        control.execute(()->{
            try{request(instance,"/api/status","GET");main.post(()->callback.ready(instance.origin));}
            catch(IOException error){
                synchronized(LocalNodeServer.class){
                    if(current==instance)stop(context);
                    start(context,callback);
                }
            }
        });
    }
    private static void request(Instance instance,String path,String method)throws IOException{
        HttpURLConnection connection=(HttpURLConnection)new URL(instance.origin.value+path).openConnection(Proxy.NO_PROXY);
        try{
            connection.setConnectTimeout(3000);connection.setReadTimeout(5000);connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("X-Pipi-Local-Gate",instance.secret);connection.setRequestMethod(method);
            if("POST".equals(method)){connection.setDoOutput(true);connection.setFixedLengthStreamingMode(0);connection.getOutputStream().close();}
            if(connection.getResponseCode()!=200)throw new IOException("HTTP "+connection.getResponseCode());
            try(InputStream input=connection.getInputStream()){byte[] buf=new byte[1024];while(input.read(buf)!=-1){} }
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
