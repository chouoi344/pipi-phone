// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME;
test('gallery normalization stages files, tolerates incomplete images, falls back to BitmapFactory and keeps animations',{skip:!jdk},t=>{
 const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-native-image-'));t.after(()=>fs.rmSync(output,{recursive:true,force:true}));
 const stubs={
  'android/annotation/TargetApi.java':'package android.annotation; public @interface TargetApi {int value();}',
  'android/os/Build.java':'package android.os;public class Build {public static class VERSION {public static int SDK_INT=23;}}',
  'android/net/Uri.java':`package android.net;public class Uri {public final String value;private Uri(String value){this.value=value;}public static Uri parse(String value){return new Uri(value);}public String getLastPathSegment(){return value.substring(value.lastIndexOf('/')+1);}public String toString(){return value;}}`,
  'android/content/ContentResolver.java':`package android.content;public class ContentResolver {public final java.util.Map<String,byte[]> files=new java.util.HashMap<>();public java.io.InputStream openInputStream(android.net.Uri uri)throws java.io.IOException {byte[] bytes=files.get(uri.toString());if(bytes==null)throw new java.io.FileNotFoundException(uri.toString());return new java.io.ByteArrayInputStream(bytes);}}`,
  'android/content/Context.java':`package android.content;public class Context {private final java.io.File cache;public final ContentResolver resolver=new ContentResolver();public Context(java.io.File cache){this.cache=cache;}public java.io.File getCacheDir(){return cache;}public ContentResolver getContentResolver(){return resolver;}}`,
  'android/graphics/Matrix.java':'package android.graphics;public class Matrix {public float rotation;public void setScale(float x,float y){}public void postScale(float x,float y){}public void setRotate(float angle){rotation=angle;}}',
  'android/graphics/Bitmap.java':`package android.graphics;public class Bitmap {public enum Config {ARGB_8888}public enum CompressFormat {JPEG,PNG}public static int compressed,recycled;public final int width,height,color;public final boolean alpha;public Bitmap(int w,int h,int color,boolean alpha){width=w;height=h;this.color=color;this.alpha=alpha;}public int getWidth(){return width;}public int getHeight(){return height;}public int getPixel(int x,int y){return color;}public boolean hasAlpha(){return alpha;}public void recycle(){recycled++;}public boolean compress(CompressFormat format,int quality,java.io.OutputStream out){compressed++;try{out.write((format+":"+quality+":"+width+"x"+height).getBytes(java.nio.charset.StandardCharsets.UTF_8));return true;}catch(java.io.IOException e){return false;}}public static Bitmap createBitmap(Bitmap source,int x,int y,int width,int height,Matrix matrix,boolean filter){boolean turn=matrix.rotation==90||matrix.rotation==270;return new Bitmap(turn?height:width,turn?width:height,source.color,source.alpha);}}`,
  'android/graphics/BitmapFactory.java':`package android.graphics;public class BitmapFactory {public static int width=640,height=480,color=0xff55aa77,decoded;public static String mime="image/jpeg",lastFile;public static boolean alpha,failDecodeFile;public static class Options {public boolean inJustDecodeBounds;public int outWidth,outHeight,inSampleSize=1;public String outMimeType;public Bitmap.Config inPreferredConfig;}public static Bitmap decodeStream(java.io.InputStream stream,Object rect,Options options){if(options.inJustDecodeBounds){options.outWidth=width;options.outHeight=height;options.outMimeType=mime;return null;}decoded++;return new Bitmap(Math.max(1,width/options.inSampleSize),Math.max(1,height/options.inSampleSize),color,alpha);}public static Bitmap decodeFile(String path,Options options){lastFile=path;if(options.inJustDecodeBounds){options.outWidth=width;options.outHeight=height;options.outMimeType=mime;return null;}if(failDecodeFile)return null;decoded++;return new Bitmap(Math.max(1,width/options.inSampleSize),Math.max(1,height/options.inSampleSize),color,alpha);}}`,
  'android/media/ExifInterface.java':`package android.media;public class ExifInterface {public static final int ORIENTATION_NORMAL=1,ORIENTATION_FLIP_HORIZONTAL=2,ORIENTATION_ROTATE_180=3,ORIENTATION_FLIP_VERTICAL=4,ORIENTATION_TRANSPOSE=5,ORIENTATION_ROTATE_90=6,ORIENTATION_TRANSVERSE=7,ORIENTATION_ROTATE_270=8;public static final String TAG_ORIENTATION="orientation";public static int orientation=1,pathCalls,streamCalls;public ExifInterface(String path)throws java.io.IOException {pathCalls++;if(!new java.io.File(path).isFile())throw new java.io.IOException("missing staged file");}public ExifInterface(java.io.InputStream stream){if(android.os.Build.VERSION.SDK_INT<24)throw new NoSuchMethodError("InputStream requires API24");streamCalls++;}public int getAttributeInt(String tag,int fallback){return orientation;}}`,
  'android/util/Size.java':'package android.util;public class Size {final int w,h;public Size(int w,int h){this.w=w;this.h=h;}public int getWidth(){return w;}public int getHeight(){return h;}}',
  'android/graphics/ImageDecoder.java':`package android.graphics;public class ImageDecoder {
    public static final int ALLOCATOR_SOFTWARE=1;
    public static int calls,allocator,partialAccepted,partialRejected;
    public static int simulateError=0;
    public static boolean throwHardDecodeError=false;
    public static boolean simulateBlackFrame=false;
    public static java.io.File lastFile;
    int width=BitmapFactory.width,height=BitmapFactory.height;
    OnPartialImageListener partialListener;
    public static class DecodeException extends java.io.IOException {
      public static final int SOURCE_EXCEPTION=1,SOURCE_INCOMPLETE=2,SOURCE_MALFORMED_DATA=3;
      final int error;
      public DecodeException(int error,String msg){super(msg);this.error=error;}
      public int getError(){return error;}
    }
    public interface OnPartialImageListener { boolean onPartialImage(DecodeException error); }
    public static class Source { final java.io.File file; Source(java.io.File file){this.file=file;} }
    public static class ImageInfo { public android.util.Size getSize(){return new android.util.Size(BitmapFactory.width,BitmapFactory.height);} }
    public interface Listener { void ready(ImageDecoder decoder,ImageInfo info,Source source); }
    public static Source createSource(java.io.File file){
      if(android.os.Build.VERSION.SDK_INT<28)throw new NoSuchMethodError("ImageDecoder requires API28");
      if(!file.isFile())throw new IllegalArgumentException("missing staged file");
      lastFile=file;return new Source(file);
    }
    public void setAllocator(int value){allocator=value;}
    public void setTargetSize(int w,int h){width=w;height=h;}
    public void setOnPartialImageListener(OnPartialImageListener listener){partialListener=listener;}
    public static Bitmap decodeBitmap(Source source,Listener listener)throws java.io.IOException {
      calls++;ImageDecoder decoder=new ImageDecoder();listener.ready(decoder,new ImageInfo(),source);
      if(throwHardDecodeError)throw new DecodeException(DecodeException.SOURCE_INCOMPLETE,"Input was incomplete.");
      if(simulateError!=0){
        DecodeException ex=new DecodeException(simulateError,simulateError==DecodeException.SOURCE_INCOMPLETE?"Input was incomplete.":"Malformed data");
        if(decoder.partialListener!=null&&decoder.partialListener.onPartialImage(ex)){partialAccepted++;}
        else{partialRejected++;throw ex;}
      }
      boolean turn=android.media.ExifInterface.orientation==6;
      int color=simulateBlackFrame?0xff000000:BitmapFactory.color;
      return new Bitmap(turn?decoder.height:decoder.width,turn?decoder.width:decoder.height,color,BitmapFactory.alpha);
    }
  }`,
  'com/pipiphone/app/PickedImageProvider.java':`package com.pipiphone.app;final class PickedImageProvider {static java.io.File directory(android.content.Context context){java.io.File file=new java.io.File(context.getCacheDir(),"picked-images");file.mkdirs();return file;}static android.net.Uri uriFor(android.content.Context context,String name){return android.net.Uri.parse("content://pipi.test/"+name);}}`,
  'com/pipiphone/app/NativeImageCompressorTest.java':`package com.pipiphone.app;
import android.content.Context;import android.net.Uri;import android.os.Build;import android.graphics.Bitmap;import android.graphics.BitmapFactory;import android.graphics.ImageDecoder;import android.media.ExifInterface;import java.io.*;import java.util.*;
public class NativeImageCompressorTest {
 static int cases;static void check(boolean value,String message){if(!value)throw new AssertionError(message);}static void done(){cases++;}
 static byte[] header(String type){byte[] data=new byte[64];if(type.equals("gif")){System.arraycopy("GIF89a".getBytes(),0,data,0,6);}else if(type.equals("webp")){System.arraycopy("RIFF".getBytes(),0,data,0,4);System.arraycopy("WEBPVP8X".getBytes(),0,data,8,8);data[20]=2;}else if(type.equals("png")){data[0]=(byte)137;data[1]='P';data[2]='N';data[3]='G';}else{data[0]=(byte)255;data[1]=(byte)216;data[2]=(byte)255;}return data;}
 static File file(Context context,NativeImageCompressor.Result result){return new File(PickedImageProvider.directory(context),result.uri.getLastPathSegment());}
 static void cleanTemps(Context context){File[] files=context.getCacheDir().listFiles((dir,name)->name.startsWith("pipi-exif-")||name.startsWith("pipi-img-"));check(files.length==0,"temporary file leaked: "+Arrays.toString(files));}
 public static void main(String[] args)throws Exception {Context context=new Context(new File(args[0]));Uri source=Uri.parse("content://gallery/photo");
  // 1) Animated GIF/WebP pass through untouched across API levels
  for(int api:new int[]{23,24,28,35})for(String type:new String[]{"gif","webp"}){Build.VERSION.SDK_INT=api;byte[] bytes=header(type);context.resolver.files.put(source.toString(),bytes);int compressed=Bitmap.compressed,decoded=BitmapFactory.decoded;NativeImageCompressor.Result result=NativeImageCompressor.compress(context,source);check(result.uri==source&&result.animated,"animation source changed on API"+api);check(Bitmap.compressed==compressed&&BitmapFactory.decoded==decoded,"animation was decoded or encoded");check(Arrays.equals(context.resolver.files.get(source.toString()),bytes),"animation bytes changed");check(result.width==640&&result.height==480,"animation dimensions");cleanTemps(context);done();}
  // 2) Legacy API 23/24 stage to File, apply EXIF rotation, clean temp files
  for(int api:new int[]{23,24}){Build.VERSION.SDK_INT=api;context.resolver.files.put(source.toString(),header("jpeg"));ExifInterface.orientation=6;int paths=ExifInterface.pathCalls;NativeImageCompressor.Result result=NativeImageCompressor.compress(context,source);check(result.width==480&&result.height==640,"EXIF rotation dimensions");check(file(context,result).isFile(),"JPEG result missing");check(ExifInterface.pathCalls==paths+1,"staged file EXIF not used");cleanTemps(context);done();}
  // 3) API 28+ decodes from staged File with auto EXIF rotation and cleans temp files
  Build.VERSION.SDK_INT=28;int paths=ExifInterface.pathCalls;NativeImageCompressor.Result result=NativeImageCompressor.compress(context,source);check(result.width==480&&result.height==640&&ImageDecoder.calls==1&&ImageDecoder.allocator==1&&ImageDecoder.lastFile!=null,"API28 staged decoder or rotation");check(paths==ExifInterface.pathCalls,"API28 applied EXIF twice");cleanTemps(context);done();
  // 4) API 28+ SOURCE_INCOMPLETE ("Input was incomplete.") succeeds via OnPartialImageListener
  Build.VERSION.SDK_INT=35;ImageDecoder.simulateError=ImageDecoder.DecodeException.SOURCE_INCOMPLETE;int accepted=ImageDecoder.partialAccepted,legacyBefore=BitmapFactory.decoded;result=NativeImageCompressor.compress(context,source);check(ImageDecoder.partialAccepted==accepted+1&&BitmapFactory.decoded==legacyBefore&&result.width==480&&result.height==640,"SOURCE_INCOMPLETE not accepted cleanly");ImageDecoder.simulateError=0;cleanTemps(context);done();
  // 5) API 28+ SOURCE_MALFORMED_DATA rejected by listener -> falls back to BitmapFactory + EXIF
  ImageDecoder.simulateError=ImageDecoder.DecodeException.SOURCE_MALFORMED_DATA;int rejected=ImageDecoder.partialRejected;legacyBefore=BitmapFactory.decoded;result=NativeImageCompressor.compress(context,source);check(ImageDecoder.partialRejected==rejected+1&&BitmapFactory.decoded==legacyBefore+1&&result.width==480&&result.height==640,"malformed fallback failed");ImageDecoder.simulateError=0;cleanTemps(context);done();
  // 6) API 28+ hard ImageDecoder IOException ("Input was incomplete.") falls back to BitmapFactory + EXIF
  ImageDecoder.throwHardDecodeError=true;legacyBefore=BitmapFactory.decoded;result=NativeImageCompressor.compress(context,source);check(BitmapFactory.decoded==legacyBefore+1&&result.width==480&&result.height==640,"hard decode fallback failed");ImageDecoder.throwHardDecodeError=false;cleanTemps(context);done();
  // 7) API 28+ black frame from ImageDecoder falls back to BitmapFactory
  ImageDecoder.simulateBlackFrame=true;legacyBefore=BitmapFactory.decoded;result=NativeImageCompressor.compress(context,source);check(BitmapFactory.decoded==legacyBefore+1&&result.width==480&&result.height==640,"blackFrame fallback failed");ImageDecoder.simulateBlackFrame=false;cleanTemps(context);done();
  // 8) Both decoders failing emits friendly Chinese error (no raw English) and cleans temps
  ImageDecoder.throwHardDecodeError=true;BitmapFactory.failDecodeFile=true;String errMsg="";try{NativeImageCompressor.compress(context,source);}catch(IOException failure){errMsg=failure.getMessage();}check(errMsg.contains("无法读取这张图片")&&!errMsg.contains("Input was incomplete"),"bad error message: "+errMsg);ImageDecoder.throwHardDecodeError=false;BitmapFactory.failDecodeFile=false;cleanTemps(context);done();
  // 9) Empty stream emits friendly Chinese error and cleans temps
  context.resolver.files.put(source.toString(),new byte[0]);errMsg="";try{NativeImageCompressor.compress(context,source);}catch(IOException failure){errMsg=failure.getMessage();}check(errMsg.contains("内容为空"),"empty stream msg: "+errMsg);context.resolver.files.put(source.toString(),header("jpeg"));cleanTemps(context);done();
  // 10) Legacy bounded sample, transparent PNG, black frame, invalid dimensions
  Build.VERSION.SDK_INT=23;ExifInterface.orientation=1;BitmapFactory.width=8000;BitmapFactory.height=6000;result=NativeImageCompressor.compress(context,source);check(result.width<=4096&&result.height<=4096&&result.width*3==result.height*4,"legacy bounded sample dimensions");cleanTemps(context);done();
  BitmapFactory.width=640;BitmapFactory.height=480;BitmapFactory.mime="image/png";BitmapFactory.alpha=true;BitmapFactory.color=0;context.resolver.files.put(source.toString(),header("png"));result=NativeImageCompressor.compress(context,source);check(result.mime.equals("image/png")&&result.uri.getLastPathSegment().endsWith(".png"),"transparent PNG lost");cleanTemps(context);done();
  BitmapFactory.color=0xff000000;boolean black=false;try{NativeImageCompressor.compress(context,source);}catch(IOException failure){black=failure.getMessage().contains("全黑");}check(black,"black decode was silently uploaded");cleanTemps(context);done();
  BitmapFactory.width=0;boolean invalid=false;try{NativeImageCompressor.compress(context,source);}catch(IOException failure){invalid=true;}check(invalid,"invalid image dimensions accepted");cleanTemps(context);done();
  System.out.println("PASS native image compressor: "+cases+" controlled API branch cases");
 }
}`
 };
 for(const [name,content]of Object.entries(stubs)){const file=path.join(output,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);}
 const binary=name=>path.join(jdk,'bin',name+(process.platform==='win32'?'.exe':''));
 execFileSync(binary('javac'),['-encoding','UTF-8','-d',path.join(output,'classes'),...Object.keys(stubs).map(name=>path.join(output,name)),path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app/NativeImageCompressor.java')],{stdio:'pipe',windowsHide:true});
 const result=execFileSync(binary('java'),['-cp',path.join(output,'classes'),'com.pipiphone.app.NativeImageCompressorTest',output],{encoding:'utf8',windowsHide:true});assert.match(result,/PASS native image compressor: 21 controlled API branch cases/);console.log(result.trim());
});
