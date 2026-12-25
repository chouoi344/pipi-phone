// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),p=require('node:path'),cp=require('node:child_process');
const src=p.join(__dirname,'../android/app/src/main/java/com/pipiphone/app'),read=f=>fs.readFileSync(p.join(src,f+'.java'),'utf8');
const jdk=process.env.JAVA_HOME,jar=process.env.PIPI_ANDROID_TEST_JSON_JAR||p.join(os.homedir(),'.codex/standalone-android/json-20240303.jar');
test('手机优先确认页复用一个对话框，自动同步图片和语音，开启时重新核对同一登录范围',()=>{
  const main=read('MainActivity'),profile=read('CompanionProfile'),section=main.slice(main.indexOf('private void confirmPhoneChat'),main.indexOf('private void confirmSwitchToLocal'));
  assert.match(section,/new PhoneChatOptions/);
  assert.equal((section.match(/new AlertDialog\.Builder/g)||[]).length,1);
  assert.match(section,/connectionGeneration!=generation/);
  assert.match(section,/CompanionProfile\.prepare\(getApplicationContext\(\),server,cookie\)/);
  assert.doesNotMatch(section+profile+read('PhoneChatOptions'),/syncMedia|supportsMedia|new Switch|同步新图片和语音/);
  const explanation=read('PhoneChatOptions');
  assert.match(explanation,/手机和服务器都支持时，大图可以分批同步/);
  assert.match(explanation,/部分大文件可能只保留在原设备/);
  assert.doesNotMatch(explanation,/超过\s*8\s*MB/i);
});
test('独立单机切换入口只响应已配对的主页面手势，并重启本机运行时',()=>{
  const main=read('MainActivity'),transition=main.slice(main.indexOf('private void confirmSwitchToLocal'),main.indexOf('private void resetDocumentForModeSwitch'));
  const route=main.match(/if \(mainFrame && "\/__android\/standalone"\.equals\(url\.getPath\(\)\)\) \{([^}]+)\}/)[1];
  assert.match(route,/userGesture[\s\S]*origin\.isAppPage\(web\.getUrl\(\)\)[\s\S]*CompanionProfile\.enabled\(this\)\) confirmSwitchToLocal\(\)/);
  assert.match(transition,/setPositiveButton[\s\S]*AppMode\.setLocal\(this\)[\s\S]*needsLocalSessionRestore = true[\s\S]*resetDocumentForModeSwitch\(\)[\s\S]*LocalNodeServer\.stop[\s\S]*startLocalNode\(true\)/);
  assert.match(read('AppMode'),/CompanionProfile\.leave\(editor\)/);
  assert.match(read('FirstConnectionForm'),/if \(paired\) \{\s+standalone = button[\s\S]*listener\.switchToStandalone\(\)/);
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
  expect(!PhoneSyncStatus.describe(v.put("mediaUnsupported",true)).contains("暂停"));
  v.put("mediaUnsupported",false).put("unavailable",0);
  expect(PhoneSyncStatus.describe(v).contains("图片和语音"));
 }
}`);
  const bin=x=>jdk?p.join(jdk,'bin',x+(process.platform==='win32'?'.exe':'')):x;
  cp.execFileSync(bin('javac'),['-encoding','UTF-8','-cp',jar,'-d',tmp,p.join(src,'PhoneSyncStatus.java'),main]);
  cp.execFileSync(bin('java'),['-cp',tmp+p.delimiter+jar,'com.pipiphone.app.Cases']);
});

