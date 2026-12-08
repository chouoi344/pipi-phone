// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {appFunction,appSource}=require('./fixtures/app-source.cjs');
const read=name=>fs.readFileSync(require('node:path').join(__dirname,'..',name),'utf8');
const app=appSource();
const appFn=name=>appFunction(name,'app');
function functionFrom(source,name){
  const match=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(source);
  assert.ok(match,name+' exists');
  const rest=source.slice(match.index+match[0].length),next=/\n  (?:async )?function /.exec(rest);
  const end=next?.index??source.slice(match.index).indexOf('\n  window.PipiUpdates');
  assert.ok(end>=0,name+' boundary');
  return source.slice(match.index,match.index+match[0].length+end)+'\n';
}
function helperScope(status=null,flag=false){
  const context={lastStatus:status,window:{__pipiLocalMode:flag},notices:[]};
  context.toast=text=>context.notices.push(text);
  vm.createContext(context);
  vm.runInContext([appFn('isLocalMode'),appFn('blockServerOnly'),appFn('localModeRouteFallback')].join('\n'),context);
  return context;
}

test('isLocalMode reads the status response and the native runtime flag; blockServerOnly uses the approved toast',()=>{
  const fromStatus=helperScope({localMode:true});
  assert.equal(fromStatus.isLocalMode(),true);
  const fromFlag=helperScope(null,true);
  assert.equal(fromFlag.isLocalMode(),true);
  const server=helperScope({localMode:false},false);
  assert.equal(server.isLocalMode(),false);
  server.blockServerOnly();
  assert.deepEqual(server.notices,['该功能需要连接服务器后使用']);
  let checked=true,defaultPrevented=false,propagationStopped=false;
  const click={preventDefault(){defaultPrevented=true;},stopPropagation(){propagationStopped=true;}};
  server.blockServerOnly(click);
  if(!defaultPrevented)checked=!checked;
  assert.equal(checked,true,'canceling the native click default preserves the saved switch value');
  assert.equal(propagationStopped,true);
  assert.deepEqual(server.notices,['该功能需要连接服务器后使用','该功能需要连接服务器后使用']);
});

test('all server-only routes have a safe parent fallback only in local mode',()=>{
  const scope=helperScope({localMode:true});
  const cases=[
    ['moments',undefined,'discover'],['moment-album',undefined,'me'],
    ['role-reminders','role-1','contacts'],['android-keepalive',undefined,'settings'],
    ['engine-module','outreach','engine-functions'],['engine-module','scheduler','engine-functions']
  ];
  for(const [name,arg,fallback]of cases)assert.equal(scope.localModeRouteFallback(name,arg).name,fallback,name);
  assert.equal(scope.localModeRouteFallback('chat','role-1'),null);
  assert.equal(helperScope({localMode:false}).localModeRouteFallback('moments'),null);
});

test('restored local-mode history drops blocked pages and replaces a blocked current route',()=>{
  const historyCalls=[];
  const context={
    lastStatus:{localMode:true},window:{},route:{name:'role-reminders',arg:'role-1'},
    navStack:[{name:'contacts',arg:null},{name:'moments',arg:null},{name:'engine-module',arg:'scheduler'}],
    history:{replaceState(...args){historyCalls.push(args);}},
  };
  vm.createContext(context);
  vm.runInContext([appFn('isLocalMode'),appFn('localModeRouteFallback'),appFn('restoreLocalModeNavigation')].join('\n')+';globalThis.didRestore=restoreLocalModeNavigation();',context);
  assert.equal(context.didRestore,true);
  assert.equal(context.route.name,'contacts');
  assert.deepEqual(Array.from(context.navStack,page=>page.name),['contacts']);
  assert.equal(historyCalls.length,1);
  assert.equal(historyCalls[0][0].route.name,'contacts');
});

test('the Discover entry remains visible while its old-server unread dot is suppressed locally',()=>{
  const render=appFn('renderDiscover');
  const context={
    lastStatus:{localMode:true},window:{},
    state:{momentNotifications:[{actorId:'friend',read:false}],roles:[{id:'friend',permissions:{}}]},
    roleById:id=>context.state.roles.find(role=>role.id===id),
    header:()=>'',tabbar:()=>'',
    cell:(title,icon,action)=>`<span class="cell-icon"></span><span class="cell-main">${title}</span><button data-action="${action}"></button>`
  };
  vm.createContext(context);
  vm.runInContext(appFn('isLocalMode')+'\n'+render+';globalThis.localHTML=renderDiscover();',context);
  assert.match(context.localHTML,/data-action="moments"/);
  assert.doesNotMatch(context.localHTML,/discover-dot/);
  context.lastStatus.localMode=false;
  vm.runInContext('globalThis.serverHTML=renderDiscover();',context);
  assert.match(context.serverHTML,/discover-dot/);
});

test('the updater exposes its local-mode entry but performs no background check and intercepts expansion',()=>{
  const updates=read('public/updates.js');
  let settingsQueries=0,checks=0,blocked=0,clickHandler;
  const panel={closest:()=>({querySelector:()=>({addEventListener(_type,handler){clickHandler=handler;}})})};
  const context={
    window:{Pipi:{isLocalMode:()=>true,blockServerOnly(event){blocked++;event?.preventDefault();event?.stopPropagation();}}},
    legacyUnifiedUpdater:false,
    check(){checks++;},
  };
  vm.createContext(context);
  vm.runInContext(functionFrom(updates,'bindSettings')+'\n'+functionFrom(updates,'bindAbout'),context);
  context.bindSettings({querySelector(){settingsQueries++;return {isConnected:true};}});
  context.bindAbout({querySelector:selector=>selector==='[data-software-update]'?panel:null});
  assert.equal(settingsQueries,0);
  assert.equal(checks,0);
  let prevented=false,stopped=false;
  clickHandler({preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
  assert.equal(prevented,true);
  assert.equal(stopped,true);
  assert.equal(blocked,1);
  assert.match(updates,/legacyUnifiedUpdater&&!window\.Pipi\.isLocalMode/);
});

test('main-page Moments, reminder, keepalive, outreach and permission controls only show the server-required toast',async()=>{
  const notices=[];
  const context={window:{Pipi:{isLocalMode:()=>true,blockServerOnly(){notices.push('该功能需要连接服务器后使用');}}}};
  vm.createContext(context);
  vm.runInContext(functionFrom(app,'handleAction')+'\nglobalThis.runAction=handleAction;',context);
  const actions=['moments','my-moments','contact-moments','moments-settings','role-reminders','android-keepalive','edit-role-outreach','permission-hideMyMoments','permission-hideTheirMoments'];
  for(const action of actions)await context.runAction(action,{dataset:{}});
  assert.equal(notices.length,actions.length);
  assert.ok(notices.every(text=>text==='该功能需要连接服务器后使用'));
});

test('all requested local-mode entry families are wired to a non-saving click guard',()=>{
  const lifeBasic=read('public/life-basic.js'),life=read('public/life-ui.js'),engine=read('public/engine-ui.js');
  const settings=read('src/web/app/settings-pages.js'),reminders=read('public/reminder-ui.js');
  const source=app;
  assert.match(source,/\['moments','my-moments','contact-moments','moments-settings','role-reminders','android-keepalive','edit-role-outreach'\]/);
  assert.match(source,/permission-hideMyMoments/);
  assert.match(life,/\['interaction','moments'\]\.includes\(button\.dataset\.lifeCategory\)/);
  assert.match(life,/data-role-moments-photo-toggle/);
  assert.match(lifeBasic,/data-life-scope="interaction"/);
  assert.match(lifeBasic,/P\(\)\.blockServerOnly\(event\)/);
  assert.match(life,/P\(\)\.blockServerOnly\(event\)/);
  assert.match(engine,/P\(\)\.blockServerOnly\(event\)/);
  assert.match(engine,/closest\('label'\)\?\.querySelector\('input\[type=checkbox\]\[name\]'\)/);
  assert.match(settings,/closest\('label'\)\?\.querySelector\('input\[type=checkbox\]\[name\]'\)/);
  assert.match(settings,/window\.Pipi\.blockServerOnly\(event\)/);
  assert.match(read('public/updates.js'),/blockServerOnly\(event\)/);
  assert.match(settings,/momentsAutoEnabled','outreachEnabled','momentsPhotoEnabled/);
  assert.match(engine,/\['allowMoments','allowReminders'\]/);
  assert.match(engine,/input\.name==='autoMomentsPhoto'/);
  assert.match(engine,/\['outreach','scheduler'\]\.includes\(control\.dataset\.module\)/);
  assert.match(source,/action==='role-reminders'/);
  assert.match(reminders,/if\(P\(\)\.isLocalMode\?\.\(\)\)\{P\(\)\.blockServerOnly\(\);return;\}/);
  assert.match(source,/const unreadMoments=!isLocalMode\(\)/);
  assert.match(read('src/web/app/chat-actions.js'),/window\.Pipi\.isLocalMode\?\.\(\)\?\[\]/);
  assert.match(settings,/window\.PipiAndroidPage\?plainCell\('App 连接设置'.*keepaliveAvailable\(\)\|\|window\.__pipiLocalMode===true/s);
  assert.match(source,/你的数据保存在本机手机/);
  assert.match(source,/本机聊天记录保留/);
  assert.match(source,/你的数据保存在当前服务器/);
});

test('local mode status is published before cached-route recovery and every disabled route is guarded before rendering',()=>{
  const source=app;
  const configure=source.indexOf('window.__pipiLocalMode=status.localMode===true');
  const statusRestore=source.indexOf('configurePublicStatus(status);lastStatus=status;restoreLocalModeNavigation()');
  const showView=appFn('showView');
  const show=showView.indexOf('if(blockedRoute)');
  const metadata=showView.indexOf('window.PipiStateSync?.needsMetadata?.()');
  assert.ok(configure>=0&&statusRestore>configure);
  assert.ok(show>=0&&metadata>show);
  assert.match(showView,/name=blockedRoute\.name;arg=blockedRoute\.arg;fromBack=false;replace=true/);
  assert.match(showView,/window\.Pipi\?\.localModeRouteFallback\?\.\(name,arg\)/);
  assert.match(source,/window\.Pipi=\{isLocalMode,blockServerOnly,localModeRouteFallback,/);
  assert.match(source,/restoreAndroidPage\(\)[\s\S]*localModeRouteFallback\(saved\.route\.name,saved\.route\.arg\)/);
});