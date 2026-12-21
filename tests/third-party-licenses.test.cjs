// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
test('Noto PNG sprite ships the complete Apache 2.0 license with its image-resource attribution',()=>{
  const license=fs.readFileSync(path.join(root,'public/icons/EMOJI-NOTO-APACHE-2.0.txt'),'utf8').replace(/\r\n/g,'\n');
  const apache=fs.readFileSync(path.join(root,'public/vendor/native-icons/APACHE-2.0.txt'),'utf8').replace(/\r\n/g,'\n').trim();
  assert.match(license,/Copyright Google LLC/);assert.match(license,/googlefonts\/noto-emoji \(v2\.047\)/);
  assert.match(license,/README\.md#license/);assert.match(license,/PNG image resources/);
  assert.match(license,/Apache License/);assert.doesNotMatch(license,/SIL OPEN FONT LICENSE/i);
  assert.ok(license.endsWith(apache+'\n'),'The complete existing Apache 2.0 text is retained');
});
test('third-party notices identify Noto PNGs and every referenced bundled notice or asset exists',()=>{
  const notices=fs.readFileSync(path.join(root,'THIRD_PARTY_NOTICES.md'),'utf8');
  assert.match(notices,/v2\.047 PNG image resources/);assert.match(notices,/No SIL OFL font files/);
  const references=[...notices.matchAll(/`(public\/[^`]+)`/g)].map(match=>match[1]);
  assert.ok(references.includes('public/icons/EMOJI-NOTO-APACHE-2.0.txt'));
  for(const name of references){const stat=fs.statSync(path.join(root,name));assert.ok(name.endsWith('/')?stat.isDirectory():stat.isFile(),name+' must exist as declared');}
});
test('license texts are present in the source and included by the matching platform rules',()=>{
  const read=name=>fs.readFileSync(path.join(root,name),'utf8');
  const notices=read('THIRD_PARTY_NOTICES.md');
  assert.doesNotMatch(notices,/licensed under permissive licenses/i);
  for(const ref of notices.matchAll(/\]\((legal\/[^)]+)\)/g))assert.ok(fs.statSync(path.join(root,ref[1])).size>0,ref[1]);
  for(const name of ['common/AGPL-3.0.txt','common/fake-world-GPL-3.0.txt','common/astrbot_plugin_life-GPL-3.0.txt','common/life-voice-MIT.txt','android/javet-5.0.11/LICENSE','android/javet-5.0.11/LICENSE.node','android/javet-5.0.11/LICENSE.v8','server/sharp-libvips-1.3.4-THIRD-PARTY-NOTICES.md','server/LGPL-3.0.txt']){
    assert.ok(notices.includes('(legal/'+name+')'),name);
  }
  const gradle=read('android/app/build.gradle'),docker=read('Dockerfile');
  for(const name of ['common','android'])assert.ok(gradle.includes("'legal/"+name+"/**'"),name);
  for(const name of ['common','server'])assert.ok(docker.includes('legal/'+name+'/ ./legal/'+name+'/'),name);
  assert.match(read('legal/android/javet-5.0.11/LICENSE.node'),/Node\.js/);
  assert.match(read('legal/android/javet-5.0.11/LICENSE.v8'),/V8/);
});
test('weather credit identifies live and cached forecasts and excludes simulated or unavailable weather',()=>{
  const scope={window:{}};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(root,'public/schedule-ui.js'),'utf8'),scope);
  const credit=scope.window.PipiSchedule.weatherCredit;
  for(const w of [{source:'open-meteo'},{source:'cache',stale:true},{kind:'cache'}]){
    assert.equal(credit(w),'<span class="weather-source-credit">Open-Meteo · CC BY 4.0</span>');
  }
  for(const w of [{source:'metno'},{source:'cache',provider:'metno',stale:true}]){
    assert.equal(credit(w),'<span class="weather-source-credit">MET Norway · CC BY 4.0</span>');
  }
  for(const w of [null,{}, {source:'seasonal'},{source:'unavailable'},{source:'cache',aiSimulated:true}])assert.equal(credit(w),'');
  for(const file of ['THIRD_PARTY_NOTICES.md','legal/common/met-norway-CC-BY-4.0.txt','public/license-notices.json']){
    const text=fs.readFileSync(path.join(root,file),'utf8');
    for(const url of ['https://www.met.no/en/free-meteorological-data/Licensing-and-crediting','https://creativecommons.org/licenses/by/4.0/'])
      assert.ok(text.includes(url),file+' missing '+url);
  }
});
test('the app, package and license copies carry the existing AGPL-3.0-only designation',()=>{
  const read=filename=>fs.readFileSync(path.join(root,filename),'utf8').replace(/\r\n/g,'\n');
  assert.equal(JSON.parse(read('package.json')).license,'AGPL-3.0-only');
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].license,'AGPL-3.0-only');
  assert.match(read('LICENSE'),/GNU AFFERO GENERAL PUBLIC LICENSE/);
  assert.equal(read('LICENSE'),read('legal/common/AGPL-3.0.txt'));
  assert.match(read('LICENSE-MIT.txt'),/Permission is hereby granted/);
  for(const name of ['channels','live','contacts/public-account','contacts/service-account']){
    assert.match(read('public/icons/'+name+'.svg'),/SPDX-License-Identifier: GPL-3\.0-only/);
  }
});
test('app, notification and launcher use one speech tile and all three PNGs are current',async()=>{
  const files=await require('../scripts/render-phone-icons.cjs').render(true);
  assert.equal(files.length,8);
});
