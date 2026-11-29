package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import java.io.File;
import java.io.IOException;

/** Reads only an already authenticated private disk cache; never opens a URL. */
final class PhoneNotificationAvatar {
    static Bitmap read(Context context,String origin,String cookie,String path) throws IOException {
        if(path==null||!path.matches("/api/media/[a-f0-9]{32,64}\\.(?:png|jpe?g|webp|gif)"))return null;
        SharedPreferences prefs=context.getSharedPreferences("pipi_phone_android",Context.MODE_PRIVATE);
        String scope=prefs.getString("media_scope",""),digest=CompatNotificationBinding.cookieDigest(cookie);
        if(!scope.matches("[a-f0-9]{64}")||!origin.equals(prefs.getString("media_origin",""))||digest.isEmpty()||!digest.equals(prefs.getString("media_cookie_digest","")))return null;
        File root=new File(context.getCacheDir(),"pipi_media");
        byte[] bytes=MediaDiskCache.cachedBytes(root,origin,scope,digest,path+"?thumb=128",1024*1024);
        if(bytes==null)bytes=MediaDiskCache.cachedBytes(root,origin,scope,digest,path,1024*1024);
        if(bytes==null)return null;
        BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
        BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
        if(options.outWidth<1||options.outHeight<1)return null;
        options.inSampleSize=1;while(Math.max(options.outWidth,options.outHeight)/options.inSampleSize>256)options.inSampleSize*=2;
        options.inJustDecodeBounds=false;options.inPreferredConfig=Bitmap.Config.ARGB_8888;
        Bitmap source=BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);if(source==null)return null;
        Bitmap result=Bitmap.createBitmap(128,128,Bitmap.Config.ARGB_8888);
        float scale=128f/Math.min(source.getWidth(),source.getHeight());Matrix matrix=new Matrix();matrix.setScale(scale,scale);matrix.postTranslate((128-source.getWidth()*scale)/2,(128-source.getHeight()*scale)/2);
        BitmapShader shader=new BitmapShader(source,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);shader.setLocalMatrix(matrix);
        Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);paint.setShader(shader);new Canvas(result).drawCircle(64,64,64,paint);source.recycle();return result;
    }
}
