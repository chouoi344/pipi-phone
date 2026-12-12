// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Only builds invalid synthetic client identifiers. Never installs/runs the APK.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {verifyMergedAssets}=require('./helpers/android-merged-assets.cjs');
function verifyPushNotices(ordinary,withFcm){
  const relative='legal/android/fcm/notices.json';
  assert.equal(fs.existsSync(path.join(ordinary,relative)),false,'Default APK must not include optional Google notices');
  const raw=fs.readFileSync(path.join(withFcm,relative),'utf8');
  const {components,notices}=JSON.parse(raw);
  const catalog=JSON.parse(fs.readFileSync(path.join(__dirname,'../android/app/src/fcm/notices/components.json'),'utf8'));
  assert.deepEqual(components,Object.entries(catalog).map(([id,license])=>({id,license})));
  const texts=new Map(notices.map(({name,text})=>[name,text]));
  assert.equal(texts.size,notices.length);
  assert.equal(texts.get('Apache-2.0 (FCM)'),fs.readFileSync(path.join(__dirname,'../legal/android/javet-5.0.11/LICENSE'),'utf8'));
  assert.equal(texts.get('Protocol Buffers 4.28.2 (BSD-3-Clause)'),fs.readFileSync(path.join(__dirname,'../android/app/src/fcm/notices/protobuf-LICENSE.txt'),'utf8'));
  assert.match(texts.get('Android SDK'),/developer\.android\.com\/studio\/terms/);
  for(const name of ['Animal Sniffer','Dagger','Kotlin','AndroidX lifecycle common library','Firebase'])assert.ok(texts.get(name)?.length>1000,name);
  assert.doesNotMatch(raw,/SYNTHETICNOTAREALKEY|google_app_id|private_key/);
  return {components:components.length,notices:notices.length};
}
if(process.argv[2]==='--check-notices'){
  console.log('PASS FCM runtime notices',verifyPushNotices(process.argv[3],process.argv[4]));process.exit(0);
}
if(process.argv[2]==='--check-assets'){
 const directories=process.argv.slice(3);assert.equal(directories.length,2,'Pass default and FCM merged asset directories');
 const results=directories.map(verifyMergedAssets);assert.equal(results[0].webSha256,results[1].webSha256,'Default and FCM merged assets must use the same Web build');
 assert.equal(results[0].runtimeSha256,results[1].runtimeSha256,'Default and FCM merged assets must use the same local server runtime');
 console.log('PASS default and FCM merged assets',JSON.stringify(results));process.exit(0);
}
if(!process.env.JAVA_HOME||!process.env.ANDROID_HOME)throw Error('Set JAVA_HOME and ANDROID_HOME for the optional isolated build check.');
const output=path.resolve(process.env.PIPI_ANDROID_FCM_BUILD_OUTPUT||path.join(__dirname,'../test-results/android-fcm-build')),android=path.resolve(__dirname,'../android');fs.mkdirSync(output,{recursive:true});
const gradleHome=process.env.PIPI_GRADLE?path.dirname(path.resolve(process.env.PIPI_GRADLE)):android;
let launcher=path.join(gradleHome,'gradle/wrapper/gradle-wrapper.jar'),mainClass='org.gradle.wrapper.GradleWrapperMain';
if(!fs.existsSync(launcher)){
 const gradleLib=path.resolve(gradleHome,'../lib'),jars=fs.readdirSync(gradleLib);
 const jar=jars.find(name=>/^gradle-gradle-cli-main-[\d.]+\.jar$/.test(name))||jars.find(name=>/^gradle-launcher-[\d.]+\.jar$/.test(name));
 assert.ok(jar,'PIPI_GRADLE must name a Gradle wrapper or an installed Gradle bin/gradle executable');
 launcher=path.join(gradleLib,jar);mainClass='org.gradle.launcher.GradleMain';
}
if(process.argv.includes('--check-tools')){
 const result=cp.spawnSync(path.join(process.env.JAVA_HOME,'bin','java'),['-classpath',launcher,mainClass,'--version','--console=plain'],{cwd:android,encoding:'utf8'});
 assert.equal(result.status,0,(result.stdout||'')+(result.stderr||''));
 console.log('PASS optional FCM build entry',JSON.stringify({output,gradleVersion:(result.stdout||'').match(/Gradle [\d.]+/)?.[0]}));
 process.exit(0);
}
const temp=fs.mkdtempSync(path.join(output,'synthetic-'));
const config={project_info:{project_number:'123456789012',project_id:'pipi-synthetic-never-send'},client:[{client_info:{mobilesdk_app_id:'1:123456789012:android:00000000000000000000000000000000',android_client_info:{package_name:'com.pipiphone.app'}},api_key:[{current_key:'AIzaSySYNTHETICNOTAREALKEY000000000000000'}]}]};
const valid=path.join(temp,'google-services.json'),secret=path.join(temp,'not-a-service-account.json'),wrong=path.join(temp,'wrong-package.json');
fs.writeFileSync(valid,JSON.stringify(config));fs.writeFileSync(secret,JSON.stringify({...config,private_key:'SYNTHETIC-INVALID-NOT-A-REAL-KEY'}));const wrongConfig=structuredClone(config);wrongConfig.client[0].client_info.android_client_info.package_name='invalid.package';fs.writeFileSync(wrong,JSON.stringify(wrongConfig));
function run(name,args,expected){
  const result=cp.spawnSync(path.join(process.env.JAVA_HOME,'bin','java'),['-classpath',launcher,mainClass,...args,'-PpipiFcmBuildDir='+path.join(output,'gradle-fcm'),'--console=plain'],{cwd:android,encoding:'utf8',maxBuffer:32*1024*1024});
  const log=(result.stdout||'')+(result.stderr||'');fs.writeFileSync(path.join(output,name+'.log'),log);assert.equal(result.status===0,expected,name+' failed: '+log.slice(-5000));return log;
}
const runtime=run('default-no-firebase',[':app:dependencies','--configuration','previewRuntimeClasspath'],true);assert.doesNotMatch(runtime,/com\.google\.(firebase|android\.gms):/);
run('default-merge-assets',[':app:mergePreviewAssets'],true);
const defaultAssets=verifyMergedAssets(path.join(android,'app/build/intermediates/assets/preview/mergePreviewAssets'));
const missing=run('missing-config',['help','-PpipiFcm=true'],false);assert.match(missing,/pipiGoogleServices/);
const privateKey=run('reject-private-key',[':app:generatePreviewPipiFcmResources','-PpipiFcm=true','-PpipiGoogleServices='+secret],false);assert.match(privateKey,/private_key|google-services\.json/);
const mismatch=run('reject-package-mismatch',[':app:generatePreviewPipiFcmResources','-PpipiFcm=true','-PpipiGoogleServices='+wrong],false);assert.match(mismatch,/com\.pipiphone\.app/);
run('synthetic-fcm-assemble',[':app:assemblePreview','-PpipiFcm=true','-PpipiGoogleServices='+valid],true);
const fcmAssets=verifyMergedAssets(path.join(output,'gradle-fcm/intermediates/assets/preview/mergePreviewAssets'));
verifyPushNotices(defaultAssets.directory,fcmAssets.directory);
assert.equal(defaultAssets.webSha256,fcmAssets.webSha256,'Default and FCM merged assets must use the same Web build');
assert.equal(defaultAssets.runtimeSha256,fcmAssets.runtimeSha256,'Default and FCM merged assets must use the same local server runtime');
const results={defaultNoFirebaseDependency:true,defaultMergedAssets:defaultAssets,missingConfigRejected:true,privateKeyRejected:true,packageMismatchRejected:true,syntheticFcmBuild:true,fcmMergedAssets:fcmAssets,installedOrSent:false,syntheticConfigDirectory:temp};fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log('PASS optional FCM build checks',JSON.stringify(results));
