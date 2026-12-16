// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const {createApp}=require('../server.cjs');
const uiSource=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');

function configuredApp(sourceUrl,dataDir){
  const previous=process.env.SOURCE_URL;
  if(sourceUrl===undefined)delete process.env.SOURCE_URL;else process.env.SOURCE_URL=sourceUrl;
  try{return createApp({dataDir,host:'127.0.0.1',port:0});}
  finally{if(previous===undefined)delete process.env.SOURCE_URL;else process.env.SOURCE_URL=previous;}
}
async function fixture(t,sourceUrl){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-source-url-'));
  const app=configuredApp(sourceUrl,path.join(dir,'data'));
  t.after(async()=>{
    await app.close();
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(dir).startsWith('pipi-source-url-'));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  await app.listen();
  const base='http://127.0.0.1:'+app.server.address().port;
  return {app,base,status:async()=>{
    const response=await fetch(base+'/api/status');
    assert.equal(response.status,200);
    return response.json();
  }};
}
function productFunction(name){
  if(name==='configureMediaLimits')return appFunction(name,'media-upload');
  if(name==='renderAbout')return appFunction(name,'settings-pages');
  const start=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(uiSource);
  assert.ok(start,name);
  const from=start.index,end=uiSource.indexOf('\n  }',from);
  assert.ok(end>from,name+' boundary');
  return uiSource.slice(from,end+4);
}
async function renderFromStatus(status){
  const calls=[],scope=vm.createContext({status,calls,performance,AbortController,setTimeout,clearTimeout,localStorage:{getItem(){return null;},removeItem(){}}});
  linkAppDependencies(scope);
  vm.runInContext(`let lastBackupAt=null,sourceUrl='',state=null,binaryMedia=false,imageVariants=false,storageMaintenance=false,streamingBackup=false,accountSecurity=false,momentExclusions=false,rolePanelAvailable=false;
    const window={Pipi:{isLocalMode:()=>false},PipiSkins:{configure(){}},PipiHistorySearch:{configure(){}}};async function restoreBrowserPage(){}
    let authEpoch=0,bootAttemptId=0,lastStatus=null,sessionScope='',sessionConfirmed=false,localMode='checking',localUiRestored=false;
    let bootRetryTimer,bootBlocked=false,bootProblem='';const connection={resume(){},setOnline(){}};
    const logoutPendingKey='logout';function paintConnectionMode(){}function restoreLocalModeNavigation(){}function showBootError(error){throw error;}
    const icons={chat:'',chevron:''};
    const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    function header(){return '';}
    async function api(route){calls.push(route);return route==='/api/status'?status:{revision:0};}
    function setState(next){state=next;}function refresh(){}function renderAuth(setup,error){if(error)throw new Error(error);}
    ${productFunction('configureMediaLimits')}
    ${productFunction('configurePublicStatus')}
    ${productFunction('restoreLocalSession')}
    ${productFunction('pendingLogout')}
    ${productFunction('clearPendingLogout')}
    ${productFunction('reconcilePendingLogout')}
    ${productFunction('renderAbout')}
    ${productFunction('bindSessionCache')}
    ${productFunction('startSession')}
    ${productFunction('boot')}
    globalThis.ui={boot,renderAbout};`,scope);
  await scope.ui.boot();
  return {html:scope.ui.renderAbout(),calls};
}

test('source URL: deployment metadata reaches the About link across setup and authenticated reload, without entering stored state or backup',async t=>{
  const source='https://github.com/example/pipi-phone/tree/deployed?tab=readme&x="<tag>"';
  const f=await fixture(t,source),status=await f.status(),expected=new URL(source).href;
  assert.equal(status.setupRequired,true);assert.equal(status.authenticated,false);
  assert.equal(status.sourceUrl,expected);
  const rendered=await renderFromStatus(status);
  assert.deepEqual(rendered.calls,['/api/status']);
  assert.ok(rendered.html.includes('href="'+expected.replaceAll('&','&amp;')+'"'));
  assert.match(rendered.html,/<a class="cell plain-cell"[^>]+target="_blank" rel="noopener noreferrer"/);
  assert.match(rendered.html,/源代码/);assert.doesNotMatch(rendered.html,/随安装包提供/);
  const aboutText=rendered.html.replace(/<[^>]+>/g,'');
  assert.match(rendered.html,/<details class="about-disclosure">\s*<summary[^>]*>.*开源与第三方声明.*<\/summary>/);
  assert.equal((rendered.html.match(/data-credit-panel=/g)||[]).length,4);
  assert.equal((rendered.html.match(/data-credit-panel="\d+"[^>]*hidden/g)||[]).length,3);
  assert.match(aboutText,/Lucide Icons ISC/);
  assert.match(aboutText,/LiangNiang\/fake-world GPLv3/);
  assert.match(aboutText,/木有知 · life_scheduler MIT/);
  assert.match(aboutText,/muyouzhi6 · 语音标签 MIT/);
  assert.match(aboutText,/sharp Apache-2\.0/);
  assert.doesNotMatch(aboutText,/Javet|Firebase Cloud Messaging|astrbot_plugin_life|语音子模块|WeChatSwift|CoderMikeHe/);
  assert.doesNotMatch(rendered.html,/<(?:pre|select)\b|<dt>屁屁机<\/dt>|查看许可原文/);
  assert.match(rendered.html,/<p class="about-legal">© 2026 Pipi Phone contributors<br>AGPL-3\.0-only · 不提供担保/);
  assert.match(rendered.html,/href="\/license-notices.json" aria-label="下载随包许可"/);
  assert.match(aboutText,/Astronomy Engine MIT/);
  assert.ok(rendered.html.includes('v'+require('../package.json').version));
  const setup=await fetch(f.base+'/api/setup',{method:'POST',headers:{Origin:f.base,'Content-Type':'application/json'},body:JSON.stringify({password:'Source-url-isolated-test_2026!',displayName:'Source URL QA'})});
  assert.equal(setup.status,200);
  const cookie=setup.headers.get('set-cookie').split(';')[0];
  const authenticated=await (await fetch(f.base+'/api/status',{headers:{Cookie:cookie}})).json();
  const reloaded=await renderFromStatus(authenticated);
  assert.deepEqual(reloaded.calls,['/api/status','/api/state']);
  assert.ok(reloaded.html.includes('href="'+expected.replaceAll('&','&amp;')+'"'));
  const backupResponse=await fetch(f.base+'/api/backup',{headers:{Cookie:cookie}});
  assert.equal(backupResponse.status,200);
  const backup=await backupResponse.json(),stored=f.app.db.prepare('SELECT json FROM app WHERE id=1').get().json;
  assert.equal('sourceUrl' in backup.state,false);
  for(const serialized of [JSON.stringify(backup),stored])assert.ok(!serialized.includes('github.com/example/pipi-phone'));
  for(const result of [status,authenticated])assert.equal(Object.hasOwn(result,'setupTokenRequired'),false);
  assert.equal(Object.hasOwn(status,'setupToken'),false);assert.equal(Object.hasOwn(status,'token'),false);
  assert.doesNotMatch(JSON.stringify(status),/Source-url-isolated-test_2026|"setupToken"\s*:|password|apiKey/);
});

test('source URL: fallback identifies the public project, without claiming a deployed release',async t=>{
  const f=await fixture(t),status=await f.status();
  assert.equal(status.sourceUrl,'');
  const {html}=await renderFromStatus(status);
  assert.match(html,/href="https:\/\/github\.com\/chouoi344\/pipi-phone".*源代码.*项目仓库/);
  assert.doesNotMatch(html,/未配置链接|当前版本源码/);
});

test('About: bundled Android credits match local, connected and optional push builds',()=>{
  const render=(local,push)=>vm.runInNewContext('('+productFunction('renderAbout')+')()',{
    window:{Pipi:{isLocalMode:()=>local},PipiAndroidPage:{},__pipiFcmNotices:push},
    deps:{sourceUrl:''},header:()=>'',esc:String,icons:{chevron:'',chat:''}
  });
  const local=render(true,false);
  assert.match(local,/Javet/);
  assert.doesNotMatch(local,/sharp|libvips|Caddy|Firebase Cloud Messaging/);
  const push=render(true,true);
  assert.match(push,/Firebase Cloud Messaging/);
  assert.doesNotMatch(push,/<(?:pre|select)\b|sharp/);
  const connected=render(false,true);
  for(const name of ['Javet','Firebase Cloud Messaging','sharp','libvips'])assert.ok(connected.includes(name),name);
});

function noticeFixture({push=false,missing='',invalid=''}={}){
  const paths=[],downloads=[],errors=[],revoked=[],attrs=new Set();
  const license={isConnected:true,hasAttribute:key=>attrs.has(key),setAttribute:key=>attrs.add(key),removeAttribute:key=>attrs.delete(key)};
  const details={open:true,scrollIntoView(){},querySelector:()=>license};
  let blob;
  const bind=vm.runInNewContext('('+appFunction('bindAboutCredits','settings-pages')+')',{
    window:{__pipiFcmNotices:push},Blob,setTimeout:fn=>fn(),toast:message=>errors.push(message),
    URL:{createObjectURL:value=>{blob=value;return 'blob:test';},revokeObjectURL:url=>revoked.push(url)},
    document:{body:{appendChild(){}},createElement:()=>({click(){downloads.push({name:this.download,blob});},remove(){}})},
    fetch:async(url,options)=>{
      paths.push(url);
      assert.equal(options.credentials,'omit');
      assert.equal(options.redirect,'error');
      const payload=url.startsWith('/__android/')?{components:[{id:'fixture:push',license:'Apache-2.0'}],notices:[{name:'Push library',text:'Push notice'}]}:
        {notices:[{name:'Main',text:'A\nB'},{name:'Library',text:'C\nD'}]};
      return {ok:url!==missing,json:async()=>url===invalid?{...payload,components:[]}:payload};
    }
  });
  bind({querySelector:()=>details});
  details.ontoggle();
  assert.deepEqual(paths,[],'expanding the summary must not read full texts');
  return {paths,downloads,errors,revoked,license,click:()=>license.onclick({preventDefault(){}})};
}
test('About: download includes every bundled notice, appends optional push only once and suppresses repeated taps',async()=>{
  for(const push of [false,true]){
    const f=noticeFixture({push});
    await Promise.all([f.click(),f.click()]);
    assert.deepEqual(f.paths,push?['/license-notices.json','/__android/fcm-notices.json']:['/license-notices.json']);
    assert.equal(f.downloads.length,1);
    assert.equal(f.downloads[0].name,'pipi-phone-licenses.txt');
    const text=await f.downloads[0].blob.text();
    assert.ok(text.startsWith('Main\nA\nB\n\nLibrary\nC\nD\n\n'));
    assert.equal(text.includes('fixture:push · Apache-2.0'),push);
    assert.equal(text.includes('Push library\nPush notice'),push);
    assert.deepEqual(f.revoked,['blob:test']);
    assert.deepEqual(f.errors,[]);
    assert.equal(f.license.hasAttribute('aria-busy'),false);
  }
});
test('About: failures allow retry, never export partial files or download after navigation',async()=>{
  for(const failure of [{missing:'/license-notices.json'},{missing:'/__android/fcm-notices.json'},{invalid:'/__android/fcm-notices.json'}]){
    const f=noticeFixture({push:true,...failure});
    await f.click();await f.click();
    assert.equal(f.errors.length,2);
    assert.deepEqual(f.downloads,[]);
    assert.equal(f.license.hasAttribute('aria-busy'),false);
  }
  const f=noticeFixture();
  const task=f.click();f.license.isConnected=false;await task;
  assert.deepEqual(f.downloads,[]);
  assert.deepEqual(f.errors,[]);
});

test('source URL: ordinary HTTP links are accepted and normalized once at startup',async t=>{
  const f=await fixture(t,'  http://localhost:18766/source  ');
  assert.equal((await f.status()).sourceUrl,'http://localhost:18766/source');
  assert.equal((await f.status()).sourceUrl,'http://localhost:18766/source','restoring the environment does not change a running deployment');
});

test('source URL: malformed, executable and credential-bearing addresses fail before touching data',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-source-url-')),dataDir=path.join(dir,'must-not-exist');
  t.after(()=>{
    assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(dir).startsWith('pipi-source-url-'));
    fs.rmSync(dir,{recursive:true,force:true});
  });
  for(const source of ['not a URL','/local/source','javascript:alert(1)','data:text/html,<script>alert(1)</script>','file:///tmp/source','ftp://example.com/source','https://secret-user:secret-password@example.com/source','http://[broken']){
    assert.throws(()=>configuredApp(source,dataDir),error=>{
      assert.match(error.message,/SOURCE_URL.*HTTP\(S\)/);
      assert.ok(!error.message.includes(source));
      assert.doesNotMatch(error.message,/secret-user|secret-password/);
      return true;
    });
    assert.equal(fs.existsSync(dataDir),false);
  }
});
