// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Handler;
import android.os.PowerManager;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Authenticated same-origin files only; MediaPlayer never receives a remote URL or Cookie. */
final class VoicePlayer implements SensorEventListener {
    interface Listener { void state(String id,String phase); }
    private final Context context;
    private final Handler handler;
    private final Listener listener;
    private final AudioManager manager;
    private final SensorManager sensors;
    private final Sensor proximity;
    private final ExecutorService downloads=Executors.newSingleThreadExecutor();
    private final AudioManager.OnAudioFocusChangeListener focusListener;
    private final Runnable callCheck;
    private Object focusRequest;
    private boolean focusHeld,prepared,paused,foreground=true,lockedContinuation,near,listening,routed;
    private String id="",route="auto";
    private MediaPlayer player;
    private File mediaFile;
    private volatile int generation;
    private volatile HttpURLConnection transfer;
    private PowerManager.WakeLock proximityLock;
    private int oldMode;
    private boolean oldSpeaker;

    VoicePlayer(Context owner,Handler handler,Listener listener){
        context=owner.getApplicationContext();this.handler=handler;this.listener=listener;
        manager=(AudioManager)context.getSystemService(Context.AUDIO_SERVICE);
        sensors=(SensorManager)context.getSystemService(Context.SENSOR_SERVICE);
        proximity=sensors==null?null:sensors.getDefaultSensor(Sensor.TYPE_PROXIMITY);
        focusListener=change->{if(change<0)pause(id);};
        callCheck=new Runnable(){@Override public void run(){
            if(!lockedContinuation||paused||id.isEmpty())return;
            int mode=manager.getMode();
            if(mode==AudioManager.MODE_IN_CALL||mode==AudioManager.MODE_RINGTONE||mode==AudioManager.MODE_IN_COMMUNICATION){pause(id);return;}
            handler.postDelayed(this,500);
        }};
    }
    static boolean mediaPath(String path){return path!=null&&path.matches("/api/media/[a-fA-F0-9]{32,64}\\.(?:webm|ogg|mp3|m4a|mp4|wav|aac|flac)");}
    boolean canContinueLocked(){return lockedContinuation;}
    boolean play(TrustedOrigin origin,String cookie,String path,String messageId){
        if(!mediaPath(path)||messageId==null||!messageId.matches("[A-Za-z0-9_-]{1,128}")||cookie==null||cookie.isEmpty())return false;
        boolean continuing=lockedContinuation;stop();lockedContinuation=continuing;
        id=messageId;paused=false;final int ticket=generation;final String expectedId=id;
        downloads.execute(()->{
            File file=null;HttpURLConnection connection=null;
            try{
                if(ticket!=generation)return;
                file=File.createTempFile("pipi-voice-",".audio",context.getCacheDir());
                connection=origin.open(path);transfer=connection;connection.setConnectTimeout(12000);connection.setReadTimeout(20000);connection.setRequestProperty("Cookie",cookie);
                if(ticket!=generation)return;
                // Redirects remain disabled by TrustedOrigin; credentials cannot follow any Location.
                if(connection.getResponseCode()!=200)throw new IOException("语音读取失败");
                try(InputStream input=connection.getInputStream();FileOutputStream output=new FileOutputStream(file)){
                    byte[] buffer=new byte[8192];int count,total=0;
                    while((count=input.read(buffer))!=-1){if(ticket!=generation)return;total+=count;if(total>16*1024*1024)throw new IOException("语音文件过大");output.write(buffer,0,count);}
                }
                final File ready=file;file=null;handler.post(()->prepare(ticket,expectedId,ready));
            }catch(IOException|RuntimeException failure){handler.post(()->{if(ticket==generation)fail(expectedId);});}
            finally{if(connection!=null){connection.disconnect();if(transfer==connection)transfer=null;}if(file!=null)file.delete();}
        });
        return true;
    }
    private void prepare(int ticket,String expectedId,File file){
        if(ticket!=generation){file.delete();return;}
        mediaFile=file;final MediaPlayer created=player=new MediaPlayer();
        created.setAudioAttributes(new AudioAttributes.Builder().setUsage(Build.VERSION.SDK_INT>=28?AudioAttributes.USAGE_MEDIA:AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
        created.setOnPreparedListener(value->{if(player!=created||ticket!=generation)return;prepared=true;if(!paused)startPrepared();});
        created.setOnCompletionListener(value->{if(player!=created)return;String ended=id;boolean continuing=lockedContinuation;stop();lockedContinuation=continuing;listener.state(ended,"ended");});
        created.setOnErrorListener((value,what,extra)->{if(player==created)fail(expectedId);return true;});
        try(FileInputStream input=new FileInputStream(file)){created.setDataSource(input.getFD());created.prepareAsync();}
        catch(IOException|RuntimeException failure){fail(expectedId);}
    }
    private void startPrepared(){
        if(!prepared||player==null)return;
        try{
            if(foreground&&!requestFocus()){fail(id);return;}
            if(!foreground&&(!lockedContinuation||manager.getMode()==AudioManager.MODE_IN_CALL||manager.getMode()==AudioManager.MODE_RINGTONE||manager.getMode()==AudioManager.MODE_IN_COMMUNICATION)){pause(id);return;}
            player.start();paused=false;if(foreground)activateProximity();else scheduleCallCheck();listener.state(id,"playing");
        }
        catch(RuntimeException failure){fail(id);}
    }
    boolean pause(String messageId){
        if(id.isEmpty()||!id.equals(messageId))return false;
        if(prepared&&player!=null&&player.isPlaying())player.pause();
        paused=true;lockedContinuation=false;releaseRouting();abandonFocus();handler.removeCallbacks(callCheck);listener.state(id,"paused");return true;
    }
    boolean resume(String messageId){if(id.isEmpty()||!id.equals(messageId)||!foreground&&!lockedContinuation)return false;paused=false;if(prepared)startPrepared();return true;}
    boolean stop(String messageId){if(!id.equals(messageId))return false;stop();return true;}
    void stop(){
        generation++;HttpURLConnection current=transfer;if(current!=null)current.disconnect();
        handler.removeCallbacks(callCheck);releaseRouting();abandonFocus();
        MediaPlayer old=player;player=null;prepared=false;paused=false;id="";
        if(old!=null)old.release();if(mediaFile!=null){mediaFile.delete();mediaFile=null;}
        lockedContinuation=false;
    }
    private void fail(String failed){stop();listener.state(failed,"error");}
    void onBackground(boolean screenLocked){
        foreground=false;lockedContinuation=screenLocked&&!id.isEmpty()&&!paused;
        releaseRouting();abandonFocus();
        if(lockedContinuation)scheduleCallCheck();else if(!id.isEmpty())pause(id);
    }
    void onForeground(){foreground=true;lockedContinuation=false;handler.removeCallbacks(callCheck);if(prepared&&!paused)startPrepared();}
    private void scheduleCallCheck(){handler.removeCallbacks(callCheck);handler.post(callCheck);}
    void close(){stop();downloads.shutdownNow();}
    boolean setRoute(String value){if(!value.equals("auto")&&!value.equals("speaker")&&!value.equals("earpiece"))return false;route=value;if(prepared&&!paused&&foreground)applyRoute();return true;}

    @SuppressWarnings("deprecation") private boolean requestFocus(){
        if(focusHeld)return true;
        int result;
        if(Build.VERSION.SDK_INT>=26){
            AudioFocusRequest request=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                    .setOnAudioFocusChangeListener(focusListener,handler).build();focusRequest=request;result=manager.requestAudioFocus(request);
        }else result=manager.requestAudioFocus(focusListener,AudioManager.STREAM_MUSIC,AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
        focusHeld=result==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;return focusHeld;
    }
    @SuppressWarnings("deprecation") private void abandonFocus(){
        if(Build.VERSION.SDK_INT>=26&&focusRequest instanceof AudioFocusRequest)manager.abandonAudioFocusRequest((AudioFocusRequest)focusRequest);
        else if(focusHeld)manager.abandonAudioFocus(focusListener);
        focusRequest=null;focusHeld=false;
    }
    private void activateProximity(){
        if(proximity!=null&&!listening){sensors.registerListener(this,proximity,SensorManager.SENSOR_DELAY_NORMAL,handler);listening=true;}
        applyRoute();
    }
    @SuppressWarnings("deprecation") private void applyRoute(){
        boolean external=false;
        for(AudioDeviceInfo device:manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)){int type=device.getType();if(type==AudioDeviceInfo.TYPE_WIRED_HEADSET||type==AudioDeviceInfo.TYPE_WIRED_HEADPHONES||type==AudioDeviceInfo.TYPE_BLUETOOTH_A2DP||type==AudioDeviceInfo.TYPE_BLUETOOTH_SCO||type==AudioDeviceInfo.TYPE_USB_HEADSET||type==AudioDeviceInfo.TYPE_USB_DEVICE)external=true;}
        boolean earpiece=route.equals("earpiece")||route.equals("auto")&&near&&!external;
        if(!routed){oldMode=manager.getMode();oldSpeaker=manager.isSpeakerphoneOn();routed=true;}
        if(earpiece){
            manager.setMode(AudioManager.MODE_IN_COMMUNICATION);
            if(Build.VERSION.SDK_INT>=31){for(AudioDeviceInfo device:manager.getAvailableCommunicationDevices())if(device.getType()==AudioDeviceInfo.TYPE_BUILTIN_EARPIECE){manager.setCommunicationDevice(device);break;}}
            else manager.setSpeakerphoneOn(false);
            if(Build.VERSION.SDK_INT>=28&&player!=null)for(AudioDeviceInfo device:manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS))if(device.getType()==AudioDeviceInfo.TYPE_BUILTIN_EARPIECE){player.setPreferredDevice(device);break;}
        }else{
            if(Build.VERSION.SDK_INT>=28&&player!=null){AudioDeviceInfo preferred=null;if(route.equals("speaker"))for(AudioDeviceInfo device:manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS))if(device.getType()==AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)preferred=device;player.setPreferredDevice(preferred);}
            if(Build.VERSION.SDK_INT>=31){manager.clearCommunicationDevice();if(route.equals("speaker"))for(AudioDeviceInfo device:manager.getAvailableCommunicationDevices())if(device.getType()==AudioDeviceInfo.TYPE_BUILTIN_SPEAKER){manager.setCommunicationDevice(device);break;}}
            else manager.setSpeakerphoneOn(route.equals("speaker")||Build.VERSION.SDK_INT<28&&!external||oldSpeaker);
            manager.setMode(Build.VERSION.SDK_INT<28?AudioManager.MODE_IN_COMMUNICATION:oldMode);
        }
        updateWakeLock(earpiece&&near);
    }
    private void updateWakeLock(boolean hold){
        if(!hold){if(proximityLock!=null&&proximityLock.isHeld())proximityLock.release();return;}
        PowerManager power=(PowerManager)context.getSystemService(Context.POWER_SERVICE);
        if(proximity==null||power==null||!power.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK))return;
        if(proximityLock==null){proximityLock=power.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK,"pipi:voice-proximity");proximityLock.setReferenceCounted(false);}
        if(!proximityLock.isHeld())proximityLock.acquire(5*60*1000L);
    }
    @SuppressWarnings("deprecation") private void releaseRouting(){
        if(listening){sensors.unregisterListener(this);listening=false;}
        updateWakeLock(false);near=false;
        if(routed){if(player!=null&&Build.VERSION.SDK_INT>=28)player.setPreferredDevice(null);if(Build.VERSION.SDK_INT>=31)manager.clearCommunicationDevice();else manager.setSpeakerphoneOn(oldSpeaker);manager.setMode(oldMode);routed=false;}
    }
    @Override public void onSensorChanged(SensorEvent event){if(event.sensor.getType()!=Sensor.TYPE_PROXIMITY)return;near=event.values[0]<Math.min(proximity.getMaximumRange(),5f);if(prepared&&!paused&&foreground)applyRoute();}
    @Override public void onAccuracyChanged(Sensor sensor,int accuracy){}
}
