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

test('moments, reminders, keepalive, outreach and scheduler routes are unlocked in local mode',()=>{
  const scope=helperScope({localMode:true});
  const cases=[
    ['moments',undefined],['moment-album',undefined],
    ['role-reminders','role-1'],['android-keepalive',undefined],
    ['engine-module','outreach'],['engine-module','scheduler'],['chat','role-1']
  ];
  for(const [name,arg]of cases)assert.equal(scope.localModeRouteFallback(name,arg),null,name);
});

test('restored local-mode history keeps unlocked moments, reminders and scheduler pages',()=>{
  const historyCalls=[];
  const context={
    lastStatus:{localMode:true},window:{},route:{name:'role-reminders',arg:'role-1'},
    navStack:[{name:'contacts',arg:null},{name:'moments',arg:null},{name:'engine-module',arg:'scheduler'}],
    history:{replaceState(...args){historyCalls.push(args);}},
  };
  vm.createContext(context);
  vm.runInContext([appFn('isLocalMode'),appFn('localModeRouteFallback'),appFn('restoreLocalModeNavigation')].join('\n')+';globalThis.didRestore=restoreLocalModeNavigation();',context);
  assert.equal(context.didRestore,false);
  assert.equal(context.route.name,'role-reminders');
  assert.deepEqual(Array.from(context.navStack,page=>page.name),['contacts','moments','engine-module']);
  assert.equal(historyCalls.length,0);
});

test('the Discover entry shows unread Moments dots in both local and server mode',()=>{
  const render=appFn('needsChatModel')+'\n'+appFn('renderDiscover');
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
  assert.match(context.localHTML,/discover-dot/);
  context.lastStatus.localMode=false;
  vm.runInContext('globalThis.serverHTML=renderDiscover();',context);
  assert.match(context.serverHTML,/discover-dot/);
});

test('local mode omits the web updater, skips checks and guards any old cached panel',()=>{
  const updates=read('public/updates.js');
  let settingsQueries=0,checks=0,blocked=0,clickHandler;
  const panel={closest:()=>({querySelector:()=>({addEventListener(_type,handler){clickHandler=handler;}})})};
  const context={
    window:{Pipi:{isLocalMode:()=>true,blockServerOnly(event){blocked++;event?.preventDefault();event?.stopPropagation();}}},
    legacyUnifiedUpdater:false,
    check(){checks++;},
  };
  vm.createContext(context);
  vm.runInContext(['bindSettings','markup','bindAbout'].map(name=>functionFrom(updates,name)).join('\n'),context);
  assert.equal(context.markup(),'');
  context.bindSettings({querySelector(){settingsQueries++;return {isConnected:true};}});
  context.bindAbout({querySelector:selector=>selector==='[data-software-update]'?panel:null});
  assert.equal(settingsQueries,0);
  assert.equal(checks,0);
  let prevented=false,stopped=false;
  clickHandler({preventDefault(){prevented=true;},stopPropagation(){stopped=true;}});
  assert.equal(prevented,true);
  assert.equal(stopped,true);
  assert.equal(blocked,1);
  context.window.Pipi.isLocalMode=()=>false;
  context.legacyUnifiedUpdater=true;
  assert.equal(context.markup(),'');
});

test('main-page Moments, reminder, keepalive and engine controls are unlocked in local mode while server updater stays guarded',()=>{
  const lifeBasic=read('public/life-basic.js'),life=read('public/life-ui.js'),engine=read('public/engine-ui.js');
  const settings=read('src/web/app/settings-pages.js'),reminders=read('public/reminder-ui.js');
  const source=app;
  assert.doesNotMatch(source,/\['moments','my-moments','contact-moments','moments-settings','role-reminders','android-keepalive','edit-role-outreach'\]/);
  assert.doesNotMatch(life,/\['interaction','moments'\]\.includes\(button\.dataset\.lifeCategory\)/);
  assert.doesNotMatch(lifeBasic,/blockServerOnly/);
  assert.doesNotMatch(engine,/\['allowMoments','allowReminders'\]/);
  assert.doesNotMatch(reminders,/if\(P\(\)\.isLocalMode\?\.\(\)\)\{P\(\)\.blockServerOnly\(\);return;\}/);
  assert.match(read('public/updates.js'),/blockServerOnly\(event\)/);
  assert.match(settings,/data-keepalive-notifications/);
  assert.match(source,/你的数据保存在本机手机/);
  assert.match(source,/本机聊天记录保留/);
  assert.match(source,/你的数据保存在当前服务器/);
});

test('local mode status is published before cached-route recovery',()=>{
  const source=app;
  const configure=source.indexOf('window.__pipiLocalMode=status.localMode===true');
  const statusRestore=source.indexOf('configurePublicStatus(status);lastStatus=status;restoreLocalModeNavigation()');
  assert.ok(configure>=0&&statusRestore>configure);
  assert.match(source,/window\.Pipi=\{(?:\w+,)*isLocalMode,blockServerOnly,localModeRouteFallback,/);
});

test('paired backups link directly to native standalone mode; standalone still has the restore control',()=>{
  const context=vm.createContext({window:{Pipi:{isLocalMode:()=>true},addEventListener(){}}});
  vm.runInContext(read('src/web/app/settings-pages.js'),context);
  const settings=context.window.PipiAppModules.settingsPages;
  const render=phonePaired=>settings({routes:new Map(),phonePaired,header:()=>'',icons:{chevron:''},
    cell:(title,icon,action)=>`<button data-action="${action}">${title}</button>`
  }).renderBackup();
  assert.match(render(true),/href="\/__android\/standalone"[\s\S]*切换到独立单机模式/);
  assert.doesNotMatch(render(true),/data-action="restore-backup"/);
  assert.match(render(false),/data-action="restore-backup"/);
  assert.doesNotMatch(render(false),/\/__android\/standalone/);
});
