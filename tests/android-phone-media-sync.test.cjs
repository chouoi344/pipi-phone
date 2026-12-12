// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),p=require('node:path'),cp=require('node:child_process');
const src=p.join(__dirname,'../android/app/src/main/java/com/pipiphone/app'),read=f=>fs.readFileSync(p.join(src,f+'.java'),'utf8');
const jdk=process.env.JAVA_HOME,jar=process.env.PIPI_ANDROID_TEST_JSON_JAR||p.join(os.homedir(),'.codex/standalone-android/json-20240303.jar');
test('手机优先确认页复用一个对话框，不预选图片和语音，开启时重新核对同一登录范围',()=>{
  const main=read('MainActivity'),profile=read('CompanionProfile'),section=main.slice(main.indexOf('private void confirmPhoneChat'),main.indexOf('private void confirmSwitchToLocal'));
  assert.match(section,/new PhoneChatOptions/);
  assert.equal((section.match(/new AlertDialog\.Builder/g)||[]).length,1);
  assert.match(section,/options\.syncMedia\(\)/);
  assert.match(section,/connectionGeneration!=generation/);
  assert.match(section,/CompanionProfile\.prepare\(getApplicationContext\(\),server,cookie,syncMedia\)/);
  assert.match(profile,/if\(syncMedia&&!PhoneSyncStatus\.supported\(status\)\)throw new Failure/);
  assert.match(profile,/put\("syncMedia",syncMedia\)/);
  assert.match(read('PhoneChatOptions'),/setChecked\(false\)/);
  assert.match(read('PhoneChatOptions'),/setEnabled\(supported\)/);
});
test('安卓状态明确区分纯文字、附件待发、无法补齐、暂停与旧版服务器，不误报“已同步”',t=>{
  if(!fs.existsSync(jar)){t.skip('Set PIPI_ANDROID_TEST_JSON_JAR to org.json');return;}
  const tmp=fs.mkdtempSync(p.join(os.tmpdir(),'phone-state-'));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const main=p.join(tmp,'Cases.java');
  fs.writeFileSync(main,String.raw`package com.pipiphone.app;
import org.json.JSONObject;
public final class Cases{
 static void expect(boolean ok){if(!ok)throw new AssertionError();}
 public static void main(String[] args)throws Exception{
  JSONObject v=new JSONObject().put("phoneSync",1).put("authenticated",true);
  expect(!PhoneSyncStatus.supported(v));
  expect(PhoneSyncStatus.supported(v.put("phoneMediaSync",1)));
  expect(!PhoneSyncStatus.supported(v.put("authenticated",false)));
  expect(!PhoneSyncStatus.supported(v.put("authenticated",true).put("phoneSync",0)));
  v=new JSONObject().put("lastSync",21);
  expect(PhoneSyncStatus.describe(v).contains("聊天文字已同步"));
  expect(PhoneSyncStatus.describe(v.put("pending",3)).contains("3 条文字待同步"));
  expect(PhoneSyncStatus.describe(v.put("syncMedia",true)).contains("3 条消息待同步"));
  expect(PhoneSyncStatus.describe(v.put("offline",true)).contains("重试"));
  expect(PhoneSyncStatus.describe(v.put("paused",true)).contains("重新登录"));
  v.put("pending",0).put("paused",false).put("offline",false).put("unavailable",2);
  expect(PhoneSyncStatus.describe(v).contains("2")&&!PhoneSyncStatus.describe(v).contains("已同步"));
  String skipped=PhoneSyncStatus.describe(v.put("skipped",4));
  expect(skipped.contains("4 条")&&skipped.contains("2 个附件")&&skipped.contains("拉黑")&&!skipped.contains("已同步"));
  expect(PhoneSyncStatus.describe(v.put("unavailable",0)).contains("原端"));
  v.put("skipped",0);
  expect(PhoneSyncStatus.describe(v.put("mediaUnsupported",true)).contains("升级"));
  v.put("mediaUnsupported",false).put("unavailable",0);
  expect(PhoneSyncStatus.describe(v).contains("图片和语音"));
 }
}`);
  const bin=x=>jdk?p.join(jdk,'bin',x+(process.platform==='win32'?'.exe':'')):x;
  cp.execFileSync(bin('javac'),['-encoding','UTF-8','-cp',jar,'-d',tmp,p.join(src,'PhoneSyncStatus.java'),main]);
  cp.execFileSync(bin('java'),['-cp',tmp+p.delimiter+jar,'com.pipiphone.app.Cases']);
});

