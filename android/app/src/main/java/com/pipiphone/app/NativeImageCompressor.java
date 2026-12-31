package com.pipiphone.app;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.os.Build;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.UUID;

/** Gallery processing runs on MainActivity's bounded worker, never the UI thread. */
final class NativeImageCompressor {
    private static final int MAX_EDGE=4096;
    private static final long MAX_INPUT=64L*1024*1024;
    private static final String READ_FAIL_MSG="无法读取这张图片，请换一张图片或截图后再试";
    static final class Result {
        final Uri uri;
        final int width,height;
        final String mime;
        final boolean animated;
        Result(Uri uri,int width,int height,String mime,boolean animated) {
            this.uri=uri;this.width=width;this.height=height;this.mime=mime;this.animated=animated;
        }
    }
    private NativeImageCompressor() {}
    private static InputStream input(Context context,Uri uri) throws IOException {
        InputStream stream=context.getContentResolver().openInputStream(uri);
        if(stream==null)throw new IOException("无法读取所选图片");
        return stream;
    }
    static boolean animatedHeader(byte[] bytes,int length) {
        if(length>=6&&bytes[0]=='G'&&bytes[1]=='I'&&bytes[2]=='F'&&bytes[3]=='8')return true;
        // Extended WebP requires VP8X first; its animation bit also covers files
        // with ICCP/EXIF chunks before their first animation frame.
        return length>=21&&bytes[0]=='R'&&bytes[1]=='I'&&bytes[2]=='F'&&bytes[3]=='F'
                &&bytes[8]=='W'&&bytes[9]=='E'&&bytes[10]=='B'&&bytes[11]=='P'
                &&bytes[12]=='V'&&bytes[13]=='P'&&bytes[14]=='8'&&bytes[15]=='X'&&(bytes[20]&2)!=0;
    }
    static Result compress(Context context,Uri uri) throws IOException {
        byte[] header=new byte[32];int length=0;
        try(InputStream stream=input(context,uri)){while(length<header.length){int n=stream.read(header,length,header.length-length);if(n<0)break;length+=n;}}
        if(animatedHeader(header,length)){
            BitmapFactory.Options bounds=bounds(context,uri);
            return new Result(uri,bounds.outWidth,bounds.outHeight,header[0]=='G'?"image/gif":"image/webp",true);
        }
        File staged=stageInput(context,uri);
        try{
            Bitmap bitmap=decodeStatic(staged);
            try{
                if(bitmap==null)throw new IOException(READ_FAIL_MSG);
                if(blackFrame(bitmap))throw new IOException("这张照片解码后全黑，请换一张图片再试");
                boolean alpha=bitmap.hasAlpha()||length>=4&&header[0]==(byte)137&&header[1]=='P'&&header[2]=='N'&&header[3]=='G';String extension=alpha?".png":".jpg",name=UUID.randomUUID()+extension;
                File target=new File(PickedImageProvider.directory(context),name),temporary=new File(target.getParentFile(),name+".tmp");
                try{
                    try(FileOutputStream output=new FileOutputStream(temporary)){
                        if(!bitmap.compress(alpha?Bitmap.CompressFormat.PNG:Bitmap.CompressFormat.JPEG,96,output))throw new IOException("图片处理失败");
                    }
                    if(!temporary.renameTo(target))throw new IOException("无法保存处理后的图片");
                    return new Result(PickedImageProvider.uriFor(context,name),bitmap.getWidth(),bitmap.getHeight(),alpha?"image/png":"image/jpeg",false);
                }finally{if(temporary.exists()&&!temporary.delete())throw new IOException("无法清理图片临时文件");}
            }finally{if(bitmap!=null)bitmap.recycle();}
        }finally{if(staged.exists())staged.delete();}
    }
    private static File stageInput(Context context,Uri uri) throws IOException {
        // Copy non-seekable ContentResolver/cloud picker streams to a local temp file first
        // so ImageDecoder and BitmapFactory both operate on a stable, seekable source.
        File temporary=File.createTempFile("pipi-img-",".tmp",context.getCacheDir());
        boolean complete=false;
        try{
            long total=0;
            try(InputStream source=input(context,uri);FileOutputStream output=new FileOutputStream(temporary)){
                byte[] buffer=new byte[16384];int n;
                while((n=source.read(buffer))!=-1){
                    total+=n;
                    if(total>MAX_INPUT)throw new IOException("图片不能超过 64 MB");
                    output.write(buffer,0,n);
                }
            }
            if(total<=0)throw new IOException("所选图片内容为空，请重新选择");
            complete=true;
            return temporary;
        }finally{if(!complete&&temporary.exists())temporary.delete();}
    }
    private static Bitmap decodeStatic(File file) throws IOException {
        if(Build.VERSION.SDK_INT>=28){
            Bitmap decoded=null;
            try{
                decoded=Api28.decode(file);
                if(decoded!=null&&!blackFrame(decoded))return decoded;
            }catch(IOException|RuntimeException ignored){
                // Fall back to BitmapFactory below for streams ImageDecoder rejects.
            }
            if(decoded!=null)decoded.recycle();
        }
        return decodeLegacy(file);
    }
    private static BitmapFactory.Options bounds(Context context,Uri uri) throws IOException {
        BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
        try(InputStream stream=input(context,uri)){BitmapFactory.decodeStream(stream,null,options);}
        if(options.outWidth<=0||options.outHeight<=0)throw new IOException("系统无法读取这张图片，请换成 PNG、JPG 或 WebP");
        return options;
    }
    private static BitmapFactory.Options bounds(File file) throws IOException {
        BitmapFactory.Options options=new BitmapFactory.Options();options.inJustDecodeBounds=true;
        BitmapFactory.decodeFile(file.getAbsolutePath(),options);
        if(options.outWidth<=0||options.outHeight<=0)throw new IOException(READ_FAIL_MSG);
        return options;
    }
    private static float ratio(int width,int height) {
        // Leave space for the decoded bitmap, EXIF rotation and encoder on old
        // API 23 devices with a small Java heap.
        long pixels=Math.min(16_000_000L,Runtime.getRuntime().maxMemory()/24);
        return (float)Math.min(1,Math.min((double)MAX_EDGE/Math.max(width,height),Math.sqrt((double)pixels/((long)width*height))));
    }
    private static Bitmap decodeLegacy(File file) throws IOException {
        BitmapFactory.Options bounds=bounds(file),options=new BitmapFactory.Options();
        float ratio=ratio(bounds.outWidth,bounds.outHeight);int width=Math.max(1,Math.round(bounds.outWidth*ratio)),height=Math.max(1,Math.round(bounds.outHeight*ratio));
        options.inPreferredConfig=Bitmap.Config.ARGB_8888;options.inSampleSize=1;
        while(bounds.outWidth/options.inSampleSize>width||bounds.outHeight/options.inSampleSize>height)options.inSampleSize*=2;
        Bitmap bitmap=BitmapFactory.decodeFile(file.getAbsolutePath(),options);
        if(bitmap==null)throw new IOException(READ_FAIL_MSG);
        try{
            int orientation="image/jpeg".equals(bounds.outMimeType)?orientation(file):ExifInterface.ORIENTATION_NORMAL;
            Matrix matrix=new Matrix();
            switch(orientation){
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:matrix.setScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_180:matrix.setRotate(180);break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:matrix.setScale(1,-1);break;
                case ExifInterface.ORIENTATION_TRANSPOSE:matrix.setRotate(90);matrix.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_90:matrix.setRotate(90);break;
                case ExifInterface.ORIENTATION_TRANSVERSE:matrix.setRotate(270);matrix.postScale(-1,1);break;
                case ExifInterface.ORIENTATION_ROTATE_270:matrix.setRotate(270);break;
                default:return bitmap;
            }
            Bitmap rotated=Bitmap.createBitmap(bitmap,0,0,bitmap.getWidth(),bitmap.getHeight(),matrix,true);if(rotated!=bitmap)bitmap.recycle();return rotated;
        }catch(IOException|RuntimeException failure){bitmap.recycle();throw failure;}
    }
    private static int orientation(File file) throws IOException {
        return new ExifInterface(file.getAbsolutePath()).getAttributeInt(ExifInterface.TAG_ORIENTATION,ExifInterface.ORIENTATION_NORMAL);
    }
    static boolean blackFrame(Bitmap bitmap){
        boolean opaque=false;
        for(int row=0;row<12;row++)for(int column=0;column<12;column++){
            int color=bitmap.getPixel(Math.min(bitmap.getWidth()-1,column*bitmap.getWidth()/12),Math.min(bitmap.getHeight()-1,row*bitmap.getHeight()/12));
            if((color>>>24)<16)continue;opaque=true;
            if((color>>16&255)>3||(color>>8&255)>3||(color&255)>3)return false;
        }
        return opaque;
    }
    @android.annotation.TargetApi(28)
    private static final class Api28 {
        static Bitmap decode(File file) throws IOException {
            return android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(file),(decoder,info,source)->{
                decoder.setAllocator(android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE);
                decoder.setOnPartialImageListener(error->error.getError()==android.graphics.ImageDecoder.DecodeException.SOURCE_INCOMPLETE);
                int width=info.getSize().getWidth(),height=info.getSize().getHeight();float scale=ratio(width,height);
                if(scale<1)decoder.setTargetSize(Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale)));
            });
        }
    }
}
