// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Cache=require('../public/local-cache.js'),source=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
function part(name){const start=source.indexOf('  function '+name+'('),next=/\n  (?:async )?function /.exec(source.slice(start+1));assert.ok(start>=0&&next,name);return source.slice(start,start+1+next.index);}
const id='aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb',scope='a'.repeat(64),media='/api/media/'+'f'.repeat(64)+'.png';
test('outbox input validates persistent IDs and preserves the exact message body and existing media references',()=>{
 const input={requestId:id,roleId:'friend',text:'【语音】是个按钮[轻笑]\n原文仍保存',stickerId:'',quote:'quoted-message',image:media,imageMeta:{thumb:media,modelImage:media}},before=structuredClone(input),value=Cache.outboxMessage(input);
 assert.deepEqual(value,input);assert.deepEqual(input,before);for(const replacement of [{requestId:undefined},{requestId:'short'},{text:'x'.repeat(16001)},{image:'data:image/png;base64,AA=='},{imageMeta:{thumb:'https://other.invalid/image.png'}},{quote:{private:true}}])assert.throws(()=>Cache.outboxMessage({...input,...replacement}));assert.throws(()=>Cache.outboxMessage({requestId:id,roleId:'friend',text:' '}));
 assert.equal(Cache.ui({drafts:[{roleId:'friend',text:'保留',outboxRequestId:id}]}).drafts[0].outboxRequestId,id);assert.equal(Object.hasOwn(Cache.ui({drafts:[{roleId:'friend',text:'普通草稿'}]}).drafts[0],'outboxRequestId'),false);
});

test('native offline scope blocks a different or missing saved identity before binding private media; browsers and a matching native scope keep the cache path',async()=>{
 const begin=source.indexOf('  async function restoreLocalSession('),end=source.indexOf('  async function boot()',begin),code=source.slice(begin,end);
 for(const nativeScope of [undefined,'',scope,'b'.repeat(64)]){
  const mediaCalls=[],sessions=[];const window={PipiLocalCache:{peekScope:()=>scope,preload:async()=>({scope,checkpoint:{},ui:{}})},PipiStateSync:{restoreCached:()=>({revision:1,roles:[]})},PipiPageState:{hydrate(){},beginSession:(...args)=>sessions.push(args)},PipiSkins:{restoreCached:async()=>{}}};
  const env={window,document:{querySelector:()=>nativeScope===undefined?null:{content:nativeScope}},authEpoch:7,state:null,localStorage:{getItem:()=>null},logoutPendingKey:'logout',bindMedia:async value=>mediaCalls.push(value),syncOptions:()=>({}),restoreBrowserPage:async()=>{},setState(value){env.state=value;},paintConnectionMode(){},refreshOutbox:async()=>{},performance:{mark(){}},Promise};vm.createContext(env);vm.runInContext(code,env);
  const allowed=nativeScope===undefined||nativeScope===scope;assert.equal(await env.restoreLocalSession(7,{}),allowed);assert.equal(mediaCalls.length,allowed?1:0);assert.equal(sessions.length,allowed?1:0);if(allowed){assert.equal(sessions[0][0],scope);assert.equal(sessions[0][1].cached,true);}
 }
});

function bridgeFixture(){
 const calls=[],toasts=[],steps=['battery','autostart','background'].map((id,index)=>({id,title:(index+1)+'. 实际设置',detail:'系统路径说明'})),settings={ok:true,brand:'小米 / HyperOS',batteryExempt:false,previewEnabled:false,steps};let failure=false;
 const input={checked:false},buttons=steps.map(step=>({dataset:{keepaliveStep:step.id}})),window={PipiAndroidPage:{},__pipiKeepalive:true,prompt(message,raw){calls.push({message,command:JSON.parse(raw)});if(failure)return JSON.stringify({ok:false,error:'真实偏好写入失败'});const command=JSON.parse(raw);if(command.action==='preview')settings.previewEnabled=command.enabled;if(command.action==='open')return JSON.stringify({ok:true,opened:true,route:'系统设置'});return JSON.stringify(settings);}};
 const scope=vm.createContext({window,document:{querySelector:()=>({content:'test-document-token'})},view:{querySelector:selector=>selector==='[data-keepalive-preview]'?input:null,querySelectorAll:()=>buttons},JSON,Boolean,Array,Error,esc:value=>String(value).replaceAll('<','&lt;'),header:title=>'<h2>'+title+'</h2>',refresh(){},toast:message=>toasts.push(message)});vm.runInContext("const keepaliveAvailable=()=>Boolean(window.PipiAndroidPage&&window.__pipiKeepalive===true);"+['keepaliveCommand','renderAndroidKeepalive','bindAndroidKeepalive'].map(part).join('\n'),scope);return {scope,window,input,buttons,calls,toasts,settings,fail:()=>failure=true};
}
test('keepalive UI uses only the declared native bridge, keeps previews off by default and writes the actual native preference',()=>{
 const f=bridgeFixture(),html=f.scope.renderAndroidKeepalive();assert.equal((html.match(/class="keepalive-step"/g)||[]).length,3);assert.match(html,/android-keepalive-card/);assert.doesNotMatch(html,/data-keepalive-preview checked/);f.scope.bindAndroidKeepalive();f.input.checked=true;f.input.onchange();assert.equal(f.settings.previewEnabled,true);assert.equal(f.input.checked,true);f.buttons[0].onclick();assert.equal(f.calls.at(-1).command.step,'battery');assert.match(f.toasts.at(-1),/已打开系统设置/);assert.ok(f.calls.every(call=>call.message==='pipi-keepalive:test-document-token'));f.fail();f.input.checked=false;f.input.onchange();assert.equal(f.input.checked,true);assert.equal(f.settings.previewEnabled,true);assert.match(f.toasts.at(-1),/写入失败/);
});
test('older APKs and normal browsers do not open an unknown native prompt',()=>{const f=bridgeFixture();f.window.__pipiKeepalive=false;assert.match(f.scope.renderAndroidKeepalive(),/更新App/);assert.equal(f.calls.length,0);});

test('HTTP confirms before the OS online event: the retained outbox enables after unchanged sync and submits only on a manual click',async()=>{
 for(const [confirmed,mode,enabled]of [[true,'online',true],[false,'checking',false],[true,'offline',false]]){
  const callbacks=[],events={},send={disabled:false},detail={},posts=[],item={requestId:id,roleId:'friend',text:'联网后本人发送'},bar={remove(){}},banner={remove(){},querySelector:()=>({})};let markup='',reads=0;
  Object.defineProperty(bar,'innerHTML',{get:()=>markup,set:value=>{markup=value;send.disabled=/data-outbox-send[^>]*\bdisabled/.test(value);}});bar.querySelector=selector=>selector==='[data-outbox-send]'?send:detail;
  const env={window:{addEventListener:(name,fn)=>events[name]=fn},navigator:{onLine:false},route:{name:'chat',arg:'friend'},state:{roles:[{id:'friend'}]},localMode:mode,sessionConfirmed:confirmed,sessionScope:scope,outboxItems:new Map([[id,item]]),outboxSending:new Set(),outboxSaving:new Set(),outboxFrame:0,composeText:'',composeImage:'',view:{querySelector:selector=>selector==='.offline-outbox-bar'?bar:selector==='.offline-banner'?banner:null},requestAnimationFrame:fn=>{callbacks.push(fn);return callbacks.length;},boot(){},resumeStateSync:async()=>{reads++;return {unchanged:true};},sendOutbox:async value=>posts.push(value.requestId)};
  vm.createContext(env);const writable=source.match(/^  const sessionWritable=.*$/m)?.[0],online=source.match(/^  window\.addEventListener\('online'.*$/m)?.[0];assert.ok(writable&&online);vm.runInContext(writable+'\n'+['scheduleOutboxPaint','paintOutbox','paintConnectionMode'].map(part).join('\n')+'\n'+online,env);
  env.paintOutbox();assert.equal(send.disabled,true);env.navigator.onLine=true;const resumed=events.online();assert.equal(typeof resumed?.then,'function','online retains the original resume Promise');await resumed;while(callbacks.length)callbacks.shift()();assert.equal(reads,1);assert.deepEqual(posts,[]);assert.equal(send.disabled,!enabled,'OS connectivity must repaint without inventing an authenticated/online session');if(enabled){await send.onclick();assert.deepEqual(posts,[id]);}
 }
});
