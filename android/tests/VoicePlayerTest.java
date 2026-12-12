// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;
import android.content.Context;
import android.hardware.SensorManager;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.PowerManager;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

public final class VoicePlayerTest {
    static void check(boolean value,String why){if(!value)throw new AssertionError(why);}
    static void until(BooleanSupplier check) throws Exception {long limit=System.currentTimeMillis()+2000;while(!check.getAsBoolean()){if(System.currentTimeMillis()>limit)throw new AssertionError("native callback timeout");Thread.sleep(5);}}
    static Context context() throws Exception {Context context=new Context();context.cache=Files.createTempDirectory("pipi-voice-native-").toFile();context.services.put(Context.AUDIO_SERVICE,new AudioManager());context.services.put(Context.SENSOR_SERVICE,new SensorManager());context.services.put(Context.POWER_SERVICE,new PowerManager());return context;}
    public static void main(String[] args) throws Exception {
        final String path="/api/media/"+"a".repeat(64)+".wav",cookie="pipi_session="+"b".repeat(64);AtomicInteger requests=new AtomicInteger(),otherRequests=new AtomicInteger();
        HttpServer other=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);other.createContext("/",exchange->{otherRequests.incrementAndGet();exchange.sendResponseHeaders(200,0);exchange.close();});other.start();
        HttpServer server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);boolean[] redirect={false};server.createContext("/",exchange->{check(cookie.equals(exchange.getRequestHeaders().getFirst("Cookie")),"authenticated Cookie");requests.incrementAndGet();if(redirect[0]){exchange.getResponseHeaders().add("Location","http://127.0.0.1:"+other.getAddress().getPort()+path);exchange.sendResponseHeaders(302,-1);}else{byte[] body={1,2,3};exchange.sendResponseHeaders(200,body.length);exchange.getResponseBody().write(body);}exchange.close();});server.start();
        TrustedOrigin origin=TrustedOrigin.parse("http://127.0.0.1:"+server.getAddress().getPort());
        try{
            check(VoicePlayer.mediaPath(path)&&!VoicePlayer.mediaPath("https://other.invalid"+path)&&!VoicePlayer.mediaPath(path+"?redirect=1")&&!VoicePlayer.mediaPath("/api/media/../secret.wav"),"strict media paths");
            for(int api:new int[]{23,26,30,31,35}){
                Build.VERSION.SDK_INT=api;Context context=context();AudioManager audio=(AudioManager)context.getSystemService(Context.AUDIO_SERVICE);SensorManager sensors=(SensorManager)context.getSystemService(Context.SENSOR_SERVICE);PowerManager power=(PowerManager)context.getSystemService(Context.POWER_SERVICE);Handler handler=new Handler();List<String> events=Collections.synchronizedList(new ArrayList<>());VoicePlayer player=new VoicePlayer(context,handler,(id,phase)->events.add(id+":"+phase));
                try{
                    check(player.play(origin,cookie,path,"first"),"play API"+api);until(()->events.contains("first:playing"));check(audio.requests==1,"actual focus requested");sensors.emit(0);check(power.last!=null&&power.last.held,"near turns screen off");if(api>=31)check(audio.communication>0,"modern communication device");else check(audio.speakerCalls>0&&!audio.speaker,"legacy speakerphone off");
                    check(player.pause("first"),"pause");check(!power.last.held&&audio.abandons>0&&!MediaPlayer.latest.playing,"pause releases focus and lock");check(player.resume("first"),"resume");check(MediaPlayer.latest.playing,"resume starts actual player");
                    player.onBackground(false);check(!MediaPlayer.latest.playing&&!player.canContinueLocked(),"ordinary background pauses");player.onForeground();player.resume("first");sensors.emit(0);int abandoned=audio.abandons;player.onBackground(true);check(MediaPlayer.latest.playing&&!power.last.held&&audio.abandons>abandoned,"locked background keeps audio and releases resources");
                    MediaPlayer.latest.end();check(events.contains("first:ended")&&player.canContinueLocked(),"end allows authorized locked follow-up");check(player.play(origin,cookie,path,"next"),"locked next accepted");until(()->events.contains("next:playing"));check(MediaPlayer.latest.playing,"locked next plays");audio.mode=AudioManager.MODE_RINGTONE;handler.fire();check(events.contains("next:paused")&&!MediaPlayer.latest.playing,"incoming ringtone stops locked playback");
                    player.stop();check(sensors.listener==null&&(power.last==null||!power.last.held),"all resources released");
                }finally{player.close();}
            }
            Build.VERSION.SDK_INT=35;Context context=context();Handler handler=new Handler();List<String> events=Collections.synchronizedList(new ArrayList<>());VoicePlayer denied=new VoicePlayer(context,handler,(id,phase)->events.add(phase));redirect[0]=true;int before=requests.get();denied.play(origin,cookie,path,"redirect");until(()->events.contains("error"));check(requests.get()==before+1&&otherRequests.get()==0,"cross-origin redirect never receives Cookie");denied.close();redirect[0]=false;
            context=context();((SensorManager)context.getSystemService(Context.SENSOR_SERVICE)).available=false;((PowerManager)context.getSystemService(Context.POWER_SERVICE)).supported=false;events.clear();VoicePlayer noSensor=new VoicePlayer(context,new Handler(),(id,phase)->events.add(phase));noSensor.play(origin,cookie,path,"no-sensor");until(()->events.contains("playing"));noSensor.setRoute("earpiece");check(((PowerManager)context.getSystemService(Context.POWER_SERVICE)).last==null,"unsupported proximity needs no lock");noSensor.close();
            VoicePlayer cancelled=new VoicePlayer(context(),new Handler(),(id,phase)->{});java.lang.reflect.Field queueField=VoicePlayer.class.getDeclaredField("downloads");queueField.setAccessible(true);java.util.concurrent.ExecutorService queue=(java.util.concurrent.ExecutorService)queueField.get(cancelled);java.util.concurrent.CountDownLatch hold=new java.util.concurrent.CountDownLatch(1);queue.submit(()->{try{hold.await();}catch(InterruptedException e){Thread.currentThread().interrupt();}});int beforeCancel=requests.get();cancelled.play(origin,cookie,path,"cancelled");cancelled.stop();hold.countDown();queue.submit(()->{}).get();boolean noOldRequest=requests.get()==beforeCancel;cancelled.close();check(noOldRequest,"a revoked queued playback sends no old Cookie");
            check(VoiceCapture.normalizedLevel(new byte[8],8)==0,"silence RMS");check(VoiceCapture.normalizedLevel(new byte[]{-1,127,-1,127},4)==1,"normalized saturated RMS");float level=VoiceCapture.normalizedLevel(new byte[]{0,4,0,4},4);check(level>0&&level<1,"real RMS range");
            Context captureContext=context();AudioManager captureAudio=(AudioManager)captureContext.getSystemService(Context.AUDIO_SERVICE);AtomicInteger interrupted=new AtomicInteger(),levels=new AtomicInteger();VoiceCapture capture=new VoiceCapture(captureContext,new Handler(),interrupted::incrementAndGet);capture.setLevelListener(value->{if(value>0&&value<=1)levels.incrementAndGet();});AudioRecord.controlledFrames=true;android.os.SystemClock.simulatedNow=1000;capture.start();for(int frame=1;frame<=5;frame++){AudioRecord.frames.release();final int expected=frame;until(()->levels.get()==expected);}check(levels.get()>=3&&levels.get()<=6,"RMS close to 30fps");check(levels.get()==5,"five controlled 34ms microphone frames each deliver one normalized level");captureAudio.listener.onAudioFocusChange(-1);check(!capture.isRecording()&&interrupted.get()==1&&AudioRecord.latest.released,"focus loss releases recording and interrupts UI");
            captureAudio.grants=0;try{capture.start();throw new AssertionError("capture focus denial accepted");}catch(java.io.IOException expected){check(AudioRecord.latest.released,"denied capture releases microphone");}
            AudioRecord.denyPermission=true;
            try{capture.start();throw new AssertionError("revoked microphone permission accepted");}
            catch(java.io.IOException expected){check(expected.getMessage().contains("麦克风权限已关闭")&&expected.getCause() instanceof SecurityException,"revoked permission has an explicit recoverable error");}
            finally{AudioRecord.denyPermission=false;AudioRecord.controlledFrames=false;android.os.SystemClock.simulatedNow=0;}
            System.out.println("PASS native voice lifecycle checks");
        }finally{server.stop(0);other.stop(0);}
    }
}
