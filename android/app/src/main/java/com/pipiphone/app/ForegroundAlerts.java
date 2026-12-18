// SPDX-License-Identifier: AGPL-3.0-only
package com.pipiphone.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;

final class ForegroundAlerts {
    private static Ringtone tone;
    static boolean enabled(Context context,String field){
        return PhoneNotifications.prefs(context).getBoolean(field,true);
    }
    static void set(Context context,String field,boolean enabled){
        PhoneNotifications.prefs(context).edit().putBoolean(field,enabled).apply();
    }
    static void play(Activity activity,String scope,String role,String id){
        KeyguardManager lock=activity.getSystemService(KeyguardManager.class);
        PowerManager power=activity.getSystemService(PowerManager.class);
        NotificationManager notifications=activity.getSystemService(NotificationManager.class);
        AudioManager audio=activity.getSystemService(AudioManager.class);
        if(lock==null||lock.isKeyguardLocked()||power==null||!power.isInteractive()||!activity.hasWindowFocus()
                ||notifications==null||notifications.getCurrentInterruptionFilter()!=NotificationManager.INTERRUPTION_FILTER_ALL
                ||audio==null||audio.getRingerMode()==AudioManager.RINGER_MODE_SILENT
                ||!AlertWindow.take(scope+":"+role,id,SystemClock.elapsedRealtime()))return;
        AudioAttributes attributes=new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build();
        if(enabled(activity,"foregroundSound")&&audio.getRingerMode()==AudioManager.RINGER_MODE_NORMAL
                &&audio.getStreamVolume(AudioManager.STREAM_NOTIFICATION)>0){
            try{
                if(tone!=null&&tone.isPlaying())tone.stop();
                tone=RingtoneManager.getRingtone(activity.getApplicationContext(),RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION));
                if(tone!=null){tone.setAudioAttributes(attributes);tone.setLooping(false);tone.play();}
            }catch(RuntimeException ignored){}
        }
        if(enabled(activity,"foregroundVibration")){
            try{
                Vibrator vibrator=activity.getSystemService(Vibrator.class);
                if(vibrator!=null&&vibrator.hasVibrator())vibrator.vibrate(VibrationEffect.createOneShot(35,80),attributes);
            }catch(RuntimeException ignored){}
        }
    }
    private ForegroundAlerts(){}
}
