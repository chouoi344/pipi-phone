// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/web/app/settings-pages.js'),'utf8');
function fixture({native=false,secure=true,supported=true,permission='default',enabled=false,preview=false,overrides={}}={}){
  const settings={enabled,preview,secure,supported,permission},calls=[],notices=[],controls={
    enabled:{checked:enabled,disabled:false,isConnected:true},preview:{checked:preview,disabled:false,isConnected:true}};
  const adapter={webPreferences:()=>({...settings}),setWebEnabled:async value=>{calls.push(['enabled',value]);settings.enabled=value;return {...settings};},setWebPreview:value=>{calls.push(['preview',value]);settings.preview=value;return {...settings};}};
  const env={window:{addEventListener(){},PipiChatNotice:adapter,...(native?{PipiAndroidPage:{}}:{})},console};
  const deps={routes:new Map(),route:{name:'web-notifications'},state:{settings:{}},view:{querySelector:selector=>selector==='[data-web-notify-enabled]'?controls.enabled:selector==='[data-web-notify-preview]'?controls.preview:null},icons:{chevron:'›'},esc:value=>String(value),header:title=>'<h2>'+title+'</h2>',refresh:()=>calls.push(['refresh']),toast:text=>notices.push(text),...overrides};
  vm.createContext(env);vm.runInContext(source,env);const api=env.window.PipiAppModules.settingsPages(deps);
  return {env,deps,api,adapter,settings,calls,notices,controls,render:()=>deps.routes.get('web-notifications')()};
}
test('settings show two switches and folded troubleshooting without requesting permission on render or bind',()=>{
  const f=fixture({preview:true});assert.match(f.api.renderSettings(),/data-nav="web-notifications"[^>]*>.*消息提醒/);
  const html=f.render();assert.match(html,/接收新消息通知/);assert.match(html,/通知显示消息详情/);
  assert.equal((html.match(/role="switch"/g)||[]).length,2);
  assert.match(html,/data-web-notify-preview[^>]*checked/);
  assert.doesNotMatch(html,/data-web-notify-enabled[^>]*checked|data-web-push-enabled|data-web-notify-name/);
  assert.match(html,/<details class="section keepalive-help"><summary>收不到提醒？排查与测试/);
  f.api.bindWebNotifications();assert.deepEqual(f.calls,[]);
});
test('the enabled change calls the permission adapter synchronously inside the user gesture and locks only the pending switch',async()=>{
  const f=fixture(),pending=Promise.withResolvers();let userGesture=false,permissionCalls=0;
  f.adapter.setWebEnabled=value=>{assert.equal(userGesture,true);permissionCalls++;return pending.promise.then(()=>{f.settings.enabled=value;f.settings.permission='granted';return f.settings;});};
  f.api.bindWebNotifications();assert.equal(permissionCalls,0);f.controls.enabled.checked=true;userGesture=true;const changing=f.controls.enabled.onchange();userGesture=false;
  assert.equal(permissionCalls,1);assert.equal(f.controls.enabled.disabled,true);assert.deepEqual(f.calls,[]);pending.resolve();await changing;
  assert.equal(f.controls.enabled.disabled,false);assert.deepEqual(f.calls,[['refresh']]);assert.match(f.render(),/data-web-notify-enabled[^>]*checked/);assert.doesNotMatch(f.render(),/data-web-notify-preview[^>]*disabled/);
});
test('preview changes use the same browser preference and a failed save visibly restores the current switch state',()=>{
  const f=fixture({enabled:true,permission:'granted'});f.api.bindWebNotifications();f.controls.preview.checked=true;f.controls.preview.onchange();assert.equal(f.settings.preview,true);assert.deepEqual(f.calls,[['preview',true],['refresh']]);
  f.adapter.setWebPreview=()=>{throw Error('浏览器未能保存提醒设置');};f.controls.preview.checked=false;f.controls.preview.onchange();assert.equal(f.controls.preview.checked,true);assert.deepEqual(f.notices,['浏览器未能保存提醒设置']);
});
test('unsupported or insecure browsers explain the real title-reminder fallback, and permission denial names the site setting',()=>{
  const http=fixture({secure:false,supported:false,permission:'unavailable'});assert.match(http.render(),/普通 HTTP.*后台来消息时会在网页标题提醒.*HTTPS/);assert.match(http.render(),/data-web-notify-enabled[^>]*disabled/);
  assert.match(fixture({supported:false,permission:'unavailable'}).render(),/当前浏览器不支持桌面弹窗.*后台来消息时会在网页标题提醒/);
  assert.match(fixture({permission:'denied',enabled:true}).render(),/浏览器已阻止.*地址栏的网站设置中允许通知/);
});
test('Android settings separate reminders from the current connection mode',()=>{
  const f=fixture({native:true});
  f.env.window.__pipiKeepalive=true;
  for(const local of [false,true]){
    f.env.window.__pipiLocalMode=local;
    const html=f.api.renderSettings();
    assert.ok(html.indexOf('消息提醒')>=0&&html.indexOf('消息提醒')<html.indexOf(local?'连接服务器':'服务器连接'));
    assert.equal(html.split('android-keepalive').length,2);
    assert.equal(html.split('android-settings').length,2);
    assert.doesNotMatch(html,/web-notifications|App 连接设置|后台通知与保活/);
  }
  assert.deepEqual(f.calls,[]);
});
test('native settings omit the browser entry and controls without touching the web notification adapter',()=>{
  const f=fixture({native:true});f.adapter.webPreferences=()=>{throw Error('Native must not read web preferences');};
  assert.doesNotMatch(f.api.renderSettings(),/web-notifications|消息提醒/);assert.doesNotMatch(f.render(),/data-web-notify/);f.api.bindWebNotifications();assert.equal(f.controls.enabled.onchange,undefined);assert.deepEqual(f.calls,[]);
});
test('permission completion does not repaint a different page and a rejected request restores the actual saved setting',async()=>{
  const f=fixture(),pending=Promise.withResolvers();f.adapter.setWebEnabled=()=>pending.promise;f.api.bindWebNotifications();const changing=f.controls.enabled.onchange();f.deps.route={name:'settings'};pending.resolve();await changing;assert.deepEqual(f.calls,[]);
  f.adapter.setWebEnabled=async()=>{throw Error('权限请求失败');};f.controls.enabled.checked=true;await f.controls.enabled.onchange();assert.equal(f.controls.enabled.checked,false);assert.equal(f.controls.enabled.disabled,false);assert.deepEqual(f.notices,['权限请求失败']);
});
test('iOS Safari shows the 3-step Add-to-Home-Screen guide and iOS standalone hides desktop popup while offering lockscreen + test push',async()=>{
  const safariPush={enabled:false,supported:false,secure:true,permission:'unavailable',iosStandalone:false,iosSafari:true,showSection:true};
  const fSafari=fixture({supported:false,permission:'unavailable'});
  fSafari.adapter.webPushPreferences=()=>({...safariPush});
  const safariHtml=fSafari.render();
  assert.match(safariHtml,/开启苹果手机锁屏提醒只需 3 步/);
  assert.match(safariHtml,/添加到主屏幕/);
  assert.doesNotMatch(safariHtml,/data-web-notify-enabled/);

  const pwaPush={enabled:true,supported:true,secure:true,permission:'granted',iosStandalone:true,iosSafari:false,showSection:true};
  const testBtn={disabled:false,isConnected:true,textContent:'发送一条测试通知'};
  const pushToggle={checked:true,disabled:false,isConnected:true};
  let testSent=0;
  const fPwa=fixture({enabled:false,preview:false,supported:true,permission:'granted'});
  fPwa.adapter.webPushPreferences=()=>({...pwaPush});
  fPwa.adapter.setWebPushEnabled=async v=>{pwaPush.enabled=v;return {...pwaPush};};
  fPwa.adapter.sendWebPushTest=async()=>{testSent++;return {sent:true};};
  fPwa.deps.view.querySelector=selector=>({
    '[data-web-notify-enabled]':pushToggle,
    '[data-web-push-test]':testBtn,
    '[data-web-notify-preview]':fPwa.controls.preview,
  }[selector]||null);
  const pwaHtml=fPwa.render();
  assert.match(pwaHtml,/接收新消息通知/);
  assert.match(pwaHtml,/通知显示消息详情/);assert.equal((pwaHtml.match(/role="switch"/g)||[]).length,2);
  assert.match(pwaHtml,/发送一条测试通知/);
  assert.doesNotMatch(pwaHtml,/桌面消息弹窗/);
  assert.doesNotMatch(pwaHtml,/小手机/);
  fPwa.api.bindWebNotifications();
  await testBtn.onclick();
  assert.equal(testSent,1);
  assert.match(fPwa.notices[0],/测试通知已发送/);
});

test('the same test notification remains pending after its button is replaced by a settings redraw',async()=>{
  const f=fixture({permission:'granted'}),result=Promise.withResolvers();
  let button={isConnected:true},sent=0;
  f.adapter.webPushPreferences=()=>({enabled:true,supported:true,secure:true,permission:'granted',iosStandalone:true});
  f.adapter.sendWebPushTest=()=>{sent++;return result.promise;};
  f.deps.view.querySelector=selector=>selector==='[data-web-push-test]'?button:null;
  f.api.bindWebNotifications();
  const pending=button.onclick();
  assert.equal(button.disabled,true);
  assert.match(button.textContent,/正在发送/);
  assert.match(f.render(),/data-web-push-test disabled>正在发送测试通知/);
  button.isConnected=false;
  button={isConnected:true,disabled:true};
  f.api.bindWebNotifications();
  await button.onclick();
  assert.equal(sent,1);
  result.reject(Error('暂时无法测试'));
  await pending;
  assert.equal(button.disabled,false);
  assert.equal(button.textContent,'发送一条测试通知');
  assert.deepEqual(f.notices,['暂时无法测试']);
});

test('iOS installation guide separates Safari, Chrome and loopback HTTP copy',()=>{
  const f=fixture();
  const push={iosSafari:true,secure:true,https:true};
  f.adapter.webPushPreferences=()=>push;
  assert.match(f.render(),/点底部「分享」图标/);
  assert.doesNotMatch(f.render(),/安全上下文|已使用 HTTPS/);
  Object.assign(push,{iosOtherBrowser:true,https:false});
  assert.match(f.render(),/点浏览器菜单或地址栏的「分享」图标/);
  assert.match(f.render(),/请用系统自带的 Safari 打开本页/);
  assert.doesNotMatch(f.render(),/安全上下文/);
  assert.doesNotMatch(f.render(),/已使用 HTTPS|Safari 底部/);
  push.secure=false;
  assert.match(f.render(),/请先用 https:/);
});

test('skin activation and the shell accessible name use the current brand',async()=>{
  let dialog;
  const sheet={classList:{add(){}},querySelector:()=>({})};
  const f=fixture({overrides:{
    openModal(title,html){dialog={title,html};},
    field:()=>'<input name="code">',
    overlay:{querySelector:()=>sheet},
  }});
  f.env.window.PipiSkins={appearance:{installationId:'FIXTURE-DEVICE'}};
  await f.api.activateSkin({focus(){}});
  assert.match(dialog.html,/一枚码仅能激活一套屁屁机/);
  assert.doesNotMatch(dialog.html,/小手机/);
  const index=fs.readFileSync(require.resolve('../public/index.html'),'utf8');
  assert.match(index,/<main class="phone-shell" aria-label="屁屁机"/);
});

test('Android combined setting is atomic on current apps, and only calls supported legacy commands',()=>{
  for(const kind of ['current','split','legacy']){
    const f=fixture({native:true}),calls=[];
    const settings={ok:true,brand:'测试',batteryExempt:false,previewEnabled:false,notificationsEnabled:true,
      permissionAllowed:true,channelImportance:4,supportsNotificationTest:true,
      ...(kind==='legacy'?{}:{nameEnabled:true,lockscreenDetailEnabled:false}),
      supportsNotificationDetails:kind==='current',steps:['battery','autostart','background'].map(id=>({id,title:id,detail:''}))};
    const control={};
    f.env.document={querySelector:()=>({content:'fixture'})};
    f.env.window.__pipiKeepalive=true;
    f.env.window.prompt=(_,text)=>{
      const {action,enabled}=JSON.parse(text);
      if(action!=='get'){
        calls.push(action);
        if(action==='details')settings.nameEnabled=settings.previewEnabled=settings.lockscreenDetailEnabled=enabled;
        else settings[({name:'nameEnabled',preview:'previewEnabled',lockscreen_detail:'lockscreenDetailEnabled'})[action]]=enabled;
      }
      return JSON.stringify(settings);
    };
    f.deps.view.querySelectorAll=()=>[];
    f.deps.view.querySelector=q=>q==='[data-keepalive-preview]'?control:null;
    const html=()=>f.api.renderAndroidKeepalive();
    assert.match(html(),/接收新消息通知.*通知显示消息详情.*<details.*后台运行设置与提醒测试.*发一条测试提醒/s);
    assert.doesNotMatch(html(),/data-keepalive-(?:name|lockscreen)/);
    if(kind!=='legacy')assert.match(html(),/已保留原设置/);
    f.api.bindAndroidKeepalive();
    for(const on of [false,true]){
      calls.length=0;control.checked=on;control.onchange();
      assert.equal(settings.previewEnabled,on);
      if(kind!=='legacy'){assert.equal(settings.nameEnabled,on);assert.equal(settings.lockscreenDetailEnabled,on);}
      assert.deepEqual(calls.sort(),kind==='current'?['details']:kind==='legacy'?['preview']:['lockscreen_detail','name','preview']);
    }
  }
});
test('a revoked browser permission overrides stale stored enablement',()=>{
  const f=fixture({enabled:true,permission:'denied'});
  f.adapter.webPushPreferences=()=>({enabled:true,permission:'denied',supported:true});
  assert.match(f.render(),/data-web-notify-enabled[^>]*disabled/);
  assert.doesNotMatch(f.render(),/data-web-notify-enabled[^>]*checked|data-web-push-test/);
});
test('unsynced notification settings and failed opt-out always offer a visible retry',async()=>{
  const f=fixture({permission:'granted'});
  const push={iosStandalone:true,enabled:true,supported:true,secure:true,permission:'granted',privacyPending:true};
  const retry={};let calls=0;
  f.adapter.webPushPreferences=()=>({...push});
  f.adapter.syncWebPush=async opts=>{assert.equal(opts.strict,true);calls++};
  f.adapter.setWebPushEnabled=async enabled=>{assert.equal(enabled,false);calls++};
  f.deps.view.querySelector=q=>q==='[data-web-privacy-retry]'?retry:null;
  f.api.bindWebNotifications();
  assert.match(f.render(),/还没同步成功/);assert.doesNotMatch(f.render(),/只提示「收到新消息」/);
  await retry.onclick();
  push.stopPending=true;push.privacyPending=false;push.enabled=false;
  assert.match(f.render(),/仍会收到通知/);assert.match(f.render(),/重新关闭通知/);
  await retry.onclick();assert.equal(calls,2);
});
