'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const jdk=process.env.PIPI_ANDROID_TEST_JDK||process.env.JAVA_HOME||'',binary=name=>jdk?path.join(jdk,'bin',name):name;
let available=true;if(!jdk)try{execFileSync(binary('javac'),['-version'],{stdio:'pipe',windowsHide:true});}catch(error){if(error.code==='ENOENT')available=false;else throw error;}
test('native private media cache streams real HTTP, enforces quota and revokes stale account writers', {skip:!available},()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-media-jvm-')),source=path.resolve(__dirname,'../android/app/src/main/java/com/pipiphone/app');
  execFileSync(binary('javac'),['-encoding','UTF-8','-d',output,path.resolve(__dirname,'../android/tests/stubs/android/util/LruCache.java'),path.join(source,'CompatNotificationBinding.java'),path.join(source,'MediaDiskCache.java'),path.resolve(__dirname,'../android/tests/MediaDiskCacheTest.java')],{stdio:'pipe',windowsHide:true});
  const result=execFileSync(binary('java'),['--add-modules','jdk.httpserver','-cp',output,'com.pipiphone.app.MediaDiskCacheTest'],{encoding:'utf8',windowsHide:true});
  assert.match(result,/PASS media disk cache: 61 real HTTP\/JVM cases/);console.log(result.trim());console.log('Isolated JVM outputs: '+output);
});
