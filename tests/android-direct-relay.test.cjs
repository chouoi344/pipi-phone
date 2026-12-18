// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
test('Android drops direct relay but preserves recording, session and background checkpoint boundaries',()=>{
  const dir=path.join(__dirname,'../android/app/src/main/java/com/pipiphone/app');
  assert.ok(!fs.existsSync(path.join(dir,'DirectRelayClient.java')));
  const main=fs.readFileSync(path.join(dir,'MainActivity.java'),'utf8');
  assert.doesNotMatch(main+fs.readFileSync(path.join(dir,'AssetBundle.java'),'utf8'),/DirectRelay|pipi-direct-relay|\/api\/direct\//i);
  assert.match(main,/__pipiSessionResume=true.*pipi-recording/);
  assert.match(main,/PipiAndroidPage\.checkpoint\(\)[\s\S]*saveLocalSession[\s\S]*LocalNodeServer\.checkpoint[\s\S]*CookieManager.getInstance\(\)::flush[\s\S]*setNotificationVisibility\(false\)/);
});
