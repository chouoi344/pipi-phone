// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..'),jdk=process.env.JAVA_HOME||'C:/Program Files/Eclipse Adoptium/jdk-17.0.21.10002-hotspot',jar=process.env.PIPI_ANDROID_TEST_JSON_JAR||require('node:path').join(require('node:os').homedir(),'.codex','standalone-android','json-20240303.jar');
const available=fs.existsSync(path.join(jdk,'bin','javac'+(process.platform==='win32'?'.exe':'')))&&fs.existsSync(jar);
test('Android direct relay keeps its original contracts, rejects non-public targets, and never follows redirects',{skip:!available},()=>{
  const output=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-direct-target-contract-'));
  try{
    execFileSync(path.join(jdk,'bin','javac'),['-encoding','UTF-8','-cp',jar,'-d',output,path.join(root,'android/app/src/main/java/com/pipiphone/app/DirectRelayClient.java'),path.join(root,'android/tests/DirectRelayClientTest.java'),path.join(root,'android/tests/DirectRelayTargetSafetyTest.java')],{stdio:'pipe',windowsHide:true});
    for(const [main,expected]of [['DirectRelayClientTest',/PASS DirectRelayClientTest \(4\/4\)/],['DirectRelayTargetSafetyTest',/PASS direct target safety: \d+ controlled checks/]]){
      const result=execFileSync(path.join(jdk,'bin','java'),['--add-modules','jdk.httpserver','-cp',output+path.delimiter+jar,'com.pipiphone.app.'+main],{encoding:'utf8',windowsHide:true,timeout:15000});
      assert.match(result,expected);console.log(result.trim());
    }
  }finally{fs.rmSync(output,{recursive:true,force:true});}
});
