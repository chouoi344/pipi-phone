// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/web/app/settings-pages.js'),'utf8');
function fixture({native=false,secure=true,supported=true,permission='default',enabled=false,preview=false}={}){
  const settings={enabled,preview,secure,supported,permission},calls=[],notices=[],controls={
    enabled:{checked:enabled,disabled:false,isConnected:true},preview:{checked:preview,disabled:false,isConnected:true}};
  const adapter={webPreferences:()=>({...settings}),setWebEnabled:async value=>{calls.push(['enabled',value]);settings.enabled=value;return {...settings};},setWebPreview:value=>{calls.push(['preview',value]);settings.preview=value;return {...settings};}};
  const env={window:{addEventListener(){},PipiChatNotice:adapter,...(native?{PipiAndroidPage:{}}:{})},console};
  const deps={routes:new Map(),route:{name:'web-notifications'},state:{settings:{}},view:{querySelector:selector=>selector==='[data-web-notify-enabled]'?controls.enabled:controls.preview},icons:{chevron:'›'},esc:value=>String(value),header:title=>'<h2>'+title+'</h2>',refresh:()=>calls.push(['refresh']),toast:text=>notices.push(text)};
  vm.createContext(env);vm.runInContext(source,env);const api=env.window.PipiAppModules.settingsPages(deps);
  return {env,deps,api,adapter,settings,calls,notices,controls,render:()=>deps.routes.get('web-notifications')()};
}
test('web settings exposes a real message-reminder route with two switches without requesting permission on render or bind',()=>{
  const f=fixture();assert.match(f.api.renderSettings(),/data-nav="web-notifications"[^>]*>.*消息提醒/);
  const html=f.render();assert.match(html,/桌面消息弹窗/);assert.match(html,/弹窗显示消息内容/);assert.equal((html.match(/role="switch"/g)||[]).length,2);assert.doesNotMatch(html,/data-web-notify-(?:enabled|preview)[^>]*checked/);assert.match(html,/data-web-notify-preview[^>]*disabled/);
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
  const f=fixture({enabled:true,permission:'granted'});f.api.bindWebNotifications();f.controls.preview.checked=true;f.controls.preview.onchange();assert.equal(f.settings.preview,true);assert.deepEqual(f.calls,[['preview',true]]);
  f.adapter.setWebPreview=()=>{throw Error('浏览器未能保存提醒设置');};f.controls.preview.checked=false;f.controls.preview.onchange();assert.equal(f.controls.preview.checked,true);assert.deepEqual(f.notices,['浏览器未能保存提醒设置']);
});
test('unsupported or insecure browsers explain the real title-reminder fallback, and permission denial names the site setting',()=>{
  const http=fixture({secure:false,supported:false,permission:'unavailable'});assert.match(http.render(),/普通 HTTP.*后台来消息时会在网页标题提醒.*HTTPS/);assert.match(http.render(),/data-web-notify-preview[^>]*disabled/);
  assert.match(fixture({supported:false,permission:'unavailable'}).render(),/当前浏览器不支持桌面弹窗.*后台来消息时会在网页标题提醒/);
  assert.match(fixture({permission:'denied',enabled:true}).render(),/浏览器已阻止.*地址栏的网站设置中允许通知/);
});
test('native settings omit the browser entry and controls without touching the web notification adapter',()=>{
  const f=fixture({native:true});f.adapter.webPreferences=()=>{throw Error('Native must not read web preferences');};
  assert.doesNotMatch(f.api.renderSettings(),/web-notifications|消息提醒/);assert.doesNotMatch(f.render(),/data-web-notify/);f.api.bindWebNotifications();assert.equal(f.controls.enabled.onchange,undefined);assert.deepEqual(f.calls,[]);
});
test('permission completion does not repaint a different page and a rejected request restores the actual saved setting',async()=>{
  const f=fixture(),pending=Promise.withResolvers();f.adapter.setWebEnabled=()=>pending.promise;f.api.bindWebNotifications();const changing=f.controls.enabled.onchange();f.deps.route={name:'settings'};pending.resolve();await changing;assert.deepEqual(f.calls,[]);
  f.adapter.setWebEnabled=async()=>{throw Error('权限请求失败');};f.controls.enabled.checked=true;await f.controls.enabled.onchange();assert.equal(f.controls.enabled.checked,false);assert.equal(f.controls.enabled.disabled,false);assert.deepEqual(f.notices,['权限请求失败']);
});
