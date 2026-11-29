package com.pipiphone.app;

import android.app.Activity;
import android.net.Uri;
import android.os.Handler;
import android.webkit.WebView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

public final class BlobDownloadsTest {
    static int cases;
    static void check(boolean value,String message){if(!value)throw new AssertionError(message);}
    static void until(BooleanSupplier ready)throws Exception {long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(3);while(!ready.getAsBoolean()){Handler.drain();if(System.nanoTime()>end)throw new AssertionError("download did not finish");Thread.sleep(2);}Handler.drain();}
    static final class Output extends OutputStream {
        final ByteArrayOutputStream bytes=new ByteArrayOutputStream();volatile int closes;
        boolean closeFailure;CountDownLatch writing,release;
        @Override public void write(int value){bytes.write(value);}
        @Override public void write(byte[] data,int off,int length)throws IOException {if(writing!=null)writing.countDown();if(release!=null)try{release.await();}catch(InterruptedException e){throw new IOException(e);}bytes.write(data,off,length);}
        @Override public void close()throws IOException {closes++;if(closeFailure)throw new IOException("disk close failed");}
    }
    static final class Fixture implements AutoCloseable,BlobDownloads.Host {
        final Activity activity=new Activity();final WebView web=new WebView();final ExecutorService io=Executors.newSingleThreadExecutor();
        final Output output=new Output();final List<String> notices=new ArrayList<>();final BlobDownloads downloads;
        Fixture(){activity.resolver.output=output;web.response=script->{if(script.contains("return d?JSON.stringify({name:"))return JSONObject.quote("{\"name\":\"file.bin\",\"type\":\"application/octet-stream\",\"size\":3,\"error\":\"\"}");if(script.contains("return d&&d.chunk?JSON.stringify"))return JSONObject.quote("{\"data\":\"AQID\"}");if(script.contains("reader.readAsDataURL"))return "true";throw new AssertionError(script);};downloads=new BlobDownloads(activity,web,io,new Handler(),this);downloads.request("babcdefgh");check(downloads.pending(),"picker not prepared");}
        public boolean trusted(){return true;}public void chooseDestination(String name,String mime){}public void notice(String value){notices.add(value);}
        boolean saved(){return notices.contains("文件已保存");}
        public void close()throws Exception {if(activity.resolver.gate!=null)activity.resolver.gate.countDown();if(output.release!=null)output.release.countDown();downloads.cancel();io.shutdown();check(io.awaitTermination(3,TimeUnit.SECONDS),"download executor not stopped");Handler.drain();}
    }
    public static void main(String[] args)throws Exception {
        try(Fixture f=new Fixture()){f.downloads.save(Uri.parse("content:save"));until(()->!f.downloads.pending());check(f.saved()&&f.output.closes==1&&java.util.Arrays.equals(f.output.bytes.toByteArray(),new byte[]{1,2,3}),"complete download");cases++;}
        try(Fixture f=new Fixture()){f.activity.resolver.entered=new CountDownLatch(1);f.activity.resolver.gate=new CountDownLatch(1);f.downloads.save(Uri.parse("content:save"));check(f.activity.resolver.entered.await(1,TimeUnit.SECONDS),"open not started");f.downloads.cancel();f.activity.resolver.gate.countDown();until(()->f.output.closes==1);check(!f.downloads.pending()&&!f.saved()&&f.output.bytes.size()==0,"late open escaped cancellation");cases++;}
        try(Fixture f=new Fixture()){f.output.writing=new CountDownLatch(1);f.output.release=new CountDownLatch(1);f.downloads.save(Uri.parse("content:save"));until(()->f.output.writing.getCount()==0);Thread cancel=new Thread(f.downloads::cancel);cancel.start();check(f.output.closes==0,"stream closed during write");f.output.release.countDown();cancel.join(2000);until(()->f.output.closes==1);check(!cancel.isAlive()&&!f.saved(),"cancelled write reported success");cases++;}
        try(Fixture f=new Fixture()){f.io.shutdown();f.downloads.save(Uri.parse("content:save"));check(!f.downloads.pending()&&!f.saved()&&f.notices.stream().anyMatch(n->n.startsWith("保存失败")),"rejected open was swallowed");cases++;}
        try(Fixture f=new Fixture()){f.downloads.save(Uri.parse("content:save"));long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(!Handler.hasPending()){if(System.nanoTime()>end)throw new AssertionError("open callback not posted");Thread.sleep(2);}f.io.shutdown();Handler.drain();check(!f.downloads.pending()&&!f.saved()&&f.output.closes==1&&f.output.bytes.size()==0,"rejected chunk leaked stream");cases++;}
        try(Fixture f=new Fixture()){f.downloads.save(Uri.parse("content:save"));long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(2);while(!Handler.hasPending()){if(System.nanoTime()>end)throw new AssertionError("open callback not posted");Thread.sleep(2);}f.downloads.rendererGone();until(()->f.output.closes==1);check(f.web.discards==0&&!f.saved()&&!f.downloads.pending(),"renderer loss touched its dead document");cases++;}
        try(Fixture f=new Fixture()){f.output.closeFailure=true;f.downloads.save(Uri.parse("content:save"));until(()->!f.downloads.pending());check(!f.saved()&&f.output.closes==1&&f.notices.stream().anyMatch(n->n.contains("disk close failed")),"disk-close error reported as success");cases++;}
        System.out.println("PASS blob downloads: "+cases+" controlled cases");
    }
}
