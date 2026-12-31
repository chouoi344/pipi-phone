package com.pipiphone.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.Typeface;
import java.io.File;
import java.io.IOException;

/** Reads only an already authenticated private disk cache; never opens a URL. */
final class PhoneNotificationAvatar {
    private PhoneNotificationAvatar() {}

    static Bitmap read(Context context,String origin,String cookie,String path) throws IOException {
        if(path==null||!path.matches("/api/media/[a-f0-9]{32,64}\\.(?:png|jpe?g|webp|gif)"))return null;
        byte[] bytes;
        if(AppMode.isLocal(context)){
            File file=new File(new File(context.getFilesDir(),"local-node-data/media"),path.substring("/api/media/".length()));
            if(!file.isFile()||file.length()<=0||file.length()>2*1024*1024)return null;
            bytes=new byte[(int)file.length()];
            try(java.io.FileInputStream input=new java.io.FileInputStream(file)){
                int offset=0,count;
                while(offset<bytes.length&&(count=input.read(bytes,offset,bytes.length-offset))!=-1)offset+=count;
                if(offset!=bytes.length)return null;
            }
        } else {
            SharedPreferences prefs=context.getSharedPreferences("pipi_phone_android",Context.MODE_PRIVATE);
            String scope=prefs.getString("media_scope",""),digest=CompatNotificationBinding.cookieDigest(cookie);
            if(!scope.matches("[a-f0-9]{64}")||!origin.equals(prefs.getString("media_origin",""))||digest.isEmpty()||!digest.equals(prefs.getString("media_cookie_digest","")))return null;
            File root=new File(context.getCacheDir(),"pipi_media");
            // WebView may have selected only the higher-density srcset candidate.
            // Use the same private cache checks for each size, without fetching a new copy.
            bytes=null;
            for (String suffix : new String[]{"?thumb=128","?thumb=320","?thumb=640",""}) {
                bytes=MediaDiskCache.cachedBytes(root,origin,scope,digest,path+suffix,1024*1024);
                if (bytes!=null) break;
            }
        }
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
        // Keep the corners until the destination is known. The system crops conversation icons.
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(shader);
        new Canvas(result).drawPaint(paint);
        source.recycle();
        return result;
    }

    /** A neutral app mark for hidden senders. Do not derive it from a role or its image. */
    static Bitmap anonymous(Context context, int color) {
        Bitmap result = tile(color);
        android.graphics.drawable.Drawable mark = context.getDrawable(R.drawable.ic_notification);
        if (mark != null) {
            mark.setBounds(23, 23, 105, 105);
            mark.draw(new Canvas(result));
        }
        return result;
    }

    private static Bitmap tile(int color) {
        Bitmap result = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
        result.eraseColor(color);
        return result;
    }

    /** A flat, high-contrast monogram when a visible friend's photo is not cached. */
    static Bitmap fallback(String name, int color) {
        String label = name == null ? "" : name.trim();
        String initial = label.isEmpty() ? "友" : new String(Character.toChars(label.codePointAt(0))).toUpperCase(java.util.Locale.ROOT);
        Bitmap result = tile(color);
        Canvas canvas = new Canvas(result);
        Paint text = new Paint(Paint.ANTI_ALIAS_FLAG);
        text.setColor(Color.WHITE);
        text.setTextAlign(Paint.Align.CENTER);
        text.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        text.setTextSize(54f);
        float width = text.measureText(initial);
        if (width > 84f) text.setTextSize(54f * 84f / width);
        Paint.FontMetrics fm = text.getFontMetrics();
        float baseline = 64f - (fm.ascent + fm.descent) / 2f;
        canvas.drawText(initial, 64f, baseline, text);
        return result;
    }

    /** Preserve the circular large icon used in ordinary notifications. */
    static Bitmap circular(Bitmap avatar) {
        if (avatar == null) return null;
        Bitmap out = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new BitmapShader(avatar, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
        new Canvas(out).drawCircle(64, 64, 64, paint);
        return out;
    }

    /** A single system mask, with the complete square avatar in the central 72/108 viewport. */
    static Bitmap adaptive(Bitmap avatar, int accent) {
        if (avatar == null) return null;
        Bitmap out = tile(accent);
        BitmapShader shader = new BitmapShader(avatar, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
        Matrix matrix = new Matrix();
        matrix.setScale(2f / 3f, 2f / 3f, 64f, 64f);
        shader.setLocalMatrix(matrix);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
        paint.setShader(shader);
        new Canvas(out).drawPaint(paint);
        return out;
    }
}
