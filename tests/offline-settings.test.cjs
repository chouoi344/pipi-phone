// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Cache=require('../public/local-cache.js'),source=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const scope='a'.repeat(64);
function part(name){return appFunction(name,'settings-pages');}
test('native offline scope blocks a different or missing saved identity before binding private media; browsers and a matching native scope keep the cache path',async()=>{
 const begin=source.indexOf('  async function restoreLocalSession('),end=source.indexOf('  async function boot()',begin),code=appFunction('pendingLogout','app')+source.slice(begin,end);
 for(const nativeScope of [undefined,'',scope,'b'.repeat(64)]){
  const mediaCalls=[],sessions=[];const window={PipiLocalCache:{peekScope:()=>scope,preload:async()=>({scope,checkpoint:{},ui:{}})},PipiStateSync:{restoreCached:()=>({revision:1,roles:[]})},PipiPageState:{hydrate(){},beginSession:(...args)=>sessions.push(args)},PipiSkins:{restoreCached:async()=>{}}};
  const env={window,document:{querySelector:()=>nativeScope===undefined?null:{content:nativeScope}},authEpoch:7,state:null,localStorage:{getItem:()=>null},logoutPendingKey:'logout',bindMedia:async value=>mediaCalls.push(value),syncOptions:()=>({}),restoreBrowserPage:async()=>{},setState(value){env.state=value;},paintConnectionMode(){},performance:{mark(){}},Promise};vm.createContext(env);vm.runInContext(code,env);
  const allowed=nativeScope===undefined||nativeScope===scope;assert.equal(await env.restoreLocalSession(7,{}),allowed);assert.equal(mediaCalls.length,allowed?1:0);assert.equal(sessions.length,allowed?1:0);if(allowed){assert.equal(sessions[0][0],scope);assert.equal(sessions[0][1].cached,true);}
 }
});

function bridgeFixture(extra={}){
 const calls=[],toasts=[],steps=['battery','autostart','background'].map((id,index)=>({id,title:(index+1)+'. 实际设置',detail:'系统路径说明'})),settings={ok:true,brand:'小米 / HyperOS',batteryExempt:false,previewEnabled:false,steps,...extra};let failure=false;
 const input={checked:false},buttons=[...steps.map(step=>({dataset:{keepaliveStep:step.id}})),...(typeof settings.channelReady==='boolean'&&typeof settings.notificationChannelSupported==='boolean'?[{dataset:{keepaliveStep:'notification_channel'}}]:[])],window={PipiAndroidPage:{},__pipiKeepalive:true,prompt(message,raw){calls.push({message,command:JSON.parse(raw)});if(failure)return JSON.stringify({ok:false,error:'真实偏好写入失败'});const command=JSON.parse(raw);if(command.action==='preview')settings.previewEnabled=command.enabled;if(command.action==='open')return JSON.stringify({ok:true,opened:true,route:'系统设置'});return JSON.stringify(settings);}};
 const scope=vm.createContext({window,document:{querySelector:()=>({content:'test-document-token'})},view:{querySelector:selector=>selector==='[data-keepalive-preview]'?input:null,querySelectorAll:()=>buttons},JSON,Boolean,Array,Error,esc:value=>String(value).replaceAll('<','&lt;'),header:title=>'<h2>'+title+'</h2>',refresh(){},toast:message=>toasts.push(message)});linkAppDependencies(scope);vm.runInContext("const keepaliveAvailable=()=>Boolean(window.PipiAndroidPage&&window.__pipiKeepalive===true);"+['keepaliveCommand','renderAndroidKeepalive','bindAndroidKeepalive'].map(part).join('\n'),scope);return {scope,window,input,buttons,calls,toasts,settings,fail:()=>failure=true};
}
test('keepalive UI uses only the declared native bridge, keeps an older app’s saved preview off and writes the actual native preference',()=>{
 const f=bridgeFixture(),html=f.scope.renderAndroidKeepalive();assert.equal((html.match(/class="keepalive-step"/g)||[]).length,3);assert.match(html,/android-keepalive-card/);assert.doesNotMatch(html,/data-keepalive-preview checked/);f.scope.bindAndroidKeepalive();f.input.checked=true;f.input.onchange();assert.equal(f.settings.previewEnabled,true);assert.equal(f.input.checked,true);f.buttons[0].onclick();assert.equal(f.calls.at(-1).command.step,'battery');assert.match(f.toasts.at(-1),/已打开系统设置/);assert.ok(f.calls.every(call=>call.message==='pipi-keepalive:test-document-token'));f.fail();f.input.checked=false;f.input.onchange();assert.equal(f.input.checked,true);assert.equal(f.settings.previewEnabled,true);assert.match(f.toasts.at(-1),/写入失败/);
});
test('the folded notification channel guide preserves three original steps and opens the declared channel command',()=>{
 for(const ready of [false,true]){
  const f=bridgeFixture({channelReady:ready,notificationChannelSupported:true}),html=f.scope.renderAndroidKeepalive();
  assert.equal((html.match(/class="keepalive-step"/g)||[]).length,3);assert.equal(f.settings.steps.length,3);assert.match(html,/data-keepalive-channel/);assert.match(html,/横幅与锁屏/);assert.match(html,ready?/已允许提醒.*横幅与锁屏/s:/请打开通知.*横幅与锁屏/s);assert.match(html,/keepalive-help.*后台运行设置与提醒测试/s);
  f.scope.bindAndroidKeepalive();f.buttons.find(button=>button.dataset.keepaliveStep==='notification_channel').onclick();assert.equal(f.calls.at(-1).command.step,'notification_channel');assert.equal(f.calls.at(-1).message,'pipi-keepalive:test-document-token');
 }
 const legacy=bridgeFixture();assert.doesNotMatch(legacy.scope.renderAndroidKeepalive(),/data-keepalive-channel|notification_channel/);
 const oldAndroid=bridgeFixture({channelReady:false,notificationChannelSupported:false});assert.match(oldAndroid.scope.renderAndroidKeepalive(),/当前系统使用应用通知设置/);
});
test('optional channel flags accept older native payloads and reject invalid values at the bridge boundary',()=>{
 for(const key of ['channelReady','notificationChannelSupported']){
  const f=bridgeFixture({[key]:'false'});assert.match(f.scope.renderAndroidKeepalive(),/App通知设置返回不完整/);assert.equal(f.calls.length,1);assert.equal(f.settings.previewEnabled,false);
 }
});

test('older APKs and normal browsers do not open an unknown native prompt',()=>{const f=bridgeFixture();f.window.__pipiKeepalive=false;assert.match(f.scope.renderAndroidKeepalive(),/更新App/);assert.equal(f.calls.length,0);});

test('cached drafts retain only editor content and the latest 50 reading positions',()=>{
  const draft={roleId:'friend',text:'熟悉的草稿',quote:'reference',selection:{start:1,end:2},extra:'ignore this'};
  const ui=Cache.ui({drafts:[draft],chats:Array.from({length:56},(_,index)=>({roleId:'role-'+index,top:index}))});
  assert.deepEqual(ui.drafts,[{roleId:'friend',text:'熟悉的草稿',quote:'reference',selection:{start:1,end:2}}]);
  assert.equal(ui.chats.length,50);assert.equal(ui.chats[0].roleId,'role-6');
});

test('1C opens native sound controls only for the complete capability',()=>{
 for(const flags of [{},{foregroundAlerts:true},{foregroundSound:true,foregroundVibration:true}]){
   assert.doesNotMatch(bridgeFixture(flags).scope.renderAndroidKeepalive(),/打开应用时|新消息提示音|data-foreground-alert/);
 }
 const f=bridgeFixture({foregroundAlerts:true,foregroundSound:true,foregroundVibration:false});
 const html=f.scope.renderAndroidKeepalive();
 assert.match(html,/打开应用时.*新消息提示音.*data-foreground-alert="foregroundSound" checked.*振动.*data-foreground-alert="foregroundVibration" >/s);
 assert.doesNotMatch(html,/悬浮聊天气泡|data-keepalive-bubbles/);
});
