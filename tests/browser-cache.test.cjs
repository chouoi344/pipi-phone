// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../public/sw.js'),'utf8');
const origin='https://pipi.test',alice='a'.repeat(64),bob='b'.repeat(64);
const media=i=>'/api/media/'+i.toString(16).padStart(64,'0')+'.png';
function fixture(timers={},visualResponse){
  const buckets=new Map(),listeners=new Map(),hits=new Map();
  const caches={async open(name){
    if(!buckets.has(name))buckets.set(name,new Map());
    const values=buckets.get(name);
    return {match:async key=>values.get(key)?.clone(),put:async(key,value)=>values.set(key,value.clone()),delete:async key=>values.delete(key)};
  },delete:async name=>buckets.delete(name)};
  let session=alice,status=200,size=8,pauseStatus,mediaDate=new Date().toUTCString(),shell=null,offline=false;
  async function fetch(input){
    const url=new URL(typeof input==='string'?input:input.url,origin);
    hits.set(url.pathname,(hits.get(url.pathname)||0)+1);
    if(offline)throw new TypeError('Network is offline');
    if(visualResponse&&/^\/(?:icons|skins|vendor)\//.test(url.pathname))return visualResponse(url,input);
    if(shell?.pending&&url.pathname==='/')return new Promise((_,reject)=>{shell.disconnect=()=>reject(new TypeError('offline'));});
    if(shell&&url.pathname==='/')return new Response(shell.body,{status:shell.status,headers:shell.headers});
    if(url.pathname==='/api/status'){
      const current=session,wait=pauseStatus;pauseStatus=undefined;if(wait)await wait;
      return Response.json({authenticated:!!current,appSessionScope:current});
    }
    if(url.pathname==='/api/logout'){session='';return Response.json({ok:true});}
    const priv=url.pathname.startsWith('/api/');
    return new Response(session||'program',{status,headers:{'Date':mediaDate,'Content-Length':String(size),'X-Pipi-Media-Scope':session,'Cache-Control':(priv?'private':'public')+', max-age=31536000, immutable'}});
  }
  const self={location:new URL(origin),navigator:{get onLine(){return !offline;}},addEventListener:(type,fn)=>listeners.set(type,fn)};
  vm.runInNewContext(source,{self,caches,fetch,console,Request,Response,URL,URLSearchParams,...timers});
  async function request(route,id='tab',options={}){
    const {navigation,...init}=options,request=new Request(origin+route,init),work=[];
    if(navigation)Object.defineProperty(request,'mode',{value:'navigate'});
    let result;listeners.get('fetch')({request,clientId:id,respondWith:p=>{result=p;},waitUntil:p=>work.push(p)});
    const response=await (result||fetch(request));shell?.disconnect?.();await Promise.all(work);return response;
  }
  async function scopeCommand(type,scope,id='tab'){
    const work=[];let result;
    listeners.get('message')({data:{type,scope},source:{url:origin+'/',id},ports:[{postMessage(ok){result=ok;}}],waitUntil:p=>work.push(p)});
    await Promise.all(work);return result;
  }
  async function preload(urls,visuals){
    const work=[];listeners.get('message')({data:{type:'pipi-programs',urls,visuals},source:{url:origin+'/',id:'tab'},waitUntil:p=>work.push(p)});
    await Promise.all(work);
  }
  return {self,buckets,hits,request,async notificationClick(roleId,scope){let task,closed=false;listeners.get('notificationclick')({notification:{data:{roleId,scope},close(){closed=true;}},waitUntil(value){task=value;}});await task;assert.ok(closed);},bind:(scope,id)=>scopeCommand('pipi-bind',scope,id),clear:(scope,id)=>scopeCommand('pipi-clear',scope,id),preload,shell(value){shell=value;},offline(value){offline=value;},scope(value){session=value;},status(value){status=value;},size(value){size=value;},date(value){mediaDate=value;},pause(promise){pauseStatus=promise;}};
}
test('the clearing receipt follows removal of that session’s private files',async()=>{
  const f=fixture();assert.equal(await f.bind(alice,'one'),true);await f.request(media(1),'one');
  assert.ok(f.buckets.get('pipi-media-'+alice).size);
  assert.equal(await f.clear(alice,'unbound-tab'),false);assert.ok(f.buckets.has('pipi-media-'+alice));
  assert.equal(await f.clear(alice,'one'),true);assert.ok(!f.buckets.has('pipi-media-'+alice));
});
test('offline navigation serves only the previously loaded complete public program and discovers updates',async()=>{
  const f=fixture({setTimeout(fn,ms){assert.equal(ms,f.buckets.get('pipi-public-shell-v1').has(origin+'/.pipi-shell-update')?30000:6000);return setTimeout(fn,1);},clearTimeout}),fingerprint='ab'.repeat(8),version2='cd'.repeat(8);
  const names=['/dist/app.css','/local-cache.js','/dist/app.bundle.js'];
  const urls=value=>names.map(name=>origin+name+'?v='+value);
  const html=(value,policy='public, max-age=0')=>({
    status:200,body:'<html>'+urls(value).map(url=>url.replace(origin,'')).join(' ')+'</html>',
    headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':policy,'X-Pipi-Public-Shell':value,'Content-Security-Policy':"default-src 'self'"}
  });
  const navigate=(route='/')=>f.request(route,'tab',{navigation:true});
  f.shell(html(fingerprint,'private, no-store'));await f.preload(urls(fingerprint));f.offline(true);
  await assert.rejects(navigate(),/offline/);
  f.offline(false);f.shell(html(fingerprint));await f.preload(urls(fingerprint));
  f.shell({pending:true});
  assert.equal(await (await navigate()).text(),html(fingerprint).body);
  for(const status of [502,503,504,403,401,404,500]){
    f.shell({status,body:'server response',headers:{}});
    for(const cache of ['default','reload']){
      const response=await f.request('/','tab',{navigation:true,cache});
      if([502,503,504].includes(status))assert.equal(await response.text(),html(fingerprint).body);
      else assert.equal(response.status,status);
    }
  }
  f.shell(html(fingerprint));
  f.offline(true);
  assert.equal(await (await navigate('/index.html')).text(),html(fingerprint).body);
  await assert.rejects(navigate('/?private=1'),/offline/);
  await assert.rejects(navigate('/api/state'),/offline/);
  f.offline(false);f.shell(html(version2));
  Object.defineProperty(f.self.navigator,'onLine',{configurable:true,value:false});
  const reload=await f.request('/','tab',{navigation:true,cache:'reload'});assert.equal(await reload.text(),html(version2).body);
  Object.defineProperty(f.self.navigator,'onLine',{configurable:true,value:true});
  const notices=[];f.self.clients={matchAll:async()=>[{postMessage:notice=>notices.push(notice.type)}]};
  await navigate();assert.deepEqual(notices,['pipi-shell-update-ready']);
  assert.equal(await (await navigate()).text(),html(version2).body);
  await f.preload(urls(version2));f.offline(true);
  const updated=await navigate();
  assert.equal(await updated.text(),html(version2).body);
  assert.equal(updated.headers.get('Content-Security-Policy'),"default-src 'self'");
  f.offline(false);
  const textUpdate=html(version2);
  textUpdate.headers['X-Pipi-Public-Shell']='ef'.repeat(8);textUpdate.body+=' updated inline entry';
  f.shell(textUpdate);await navigate();await f.preload(urls(version2));f.offline(true);
  assert.equal(await(await navigate()).text(),textUpdate.body);
});
function visualResponse(url,extra={}){
  const headers={'Content-Type':url.pathname.endsWith('.webp')?'image/webp':'image/svg+xml',
    'Content-Length':'256','Cache-Control':'public, max-age=604800, immutable',...extra};
  return new Response(url.pathname+url.search,{headers});
}
test('first visit from the conversation list includes compose icons and excludes private and foreign resources',async()=>{
  const app=fs.readFileSync(path.resolve(__dirname,'../public/app.js'),'utf8');
  const icons=vm.runInNewContext(app.slice(app.indexOf('  const iconVersion'),app.indexOf('  const initialView'))+'\nicons');
  const page=fs.readFileSync(path.resolve(__dirname,'../public/device-cache.js'),'utf8');
  const wallpaper=origin+'/skins/moon/iris.webp?v=1234567812345678';
  const requests=[wallpaper,wallpaper,origin+media(90),origin+'/api/status','https://elsewhere.invalid/icons/ui/add.svg?v=0.16.5',
    origin+'/icons/ui/voice-outlined.svg?v=0.16.5&private=1'];
  const messages=[],worker={controller:{postMessage:value=>messages.push(value)},addEventListener(){},async register(){}};
  const script=origin+'/dist/app.bundle.js?v=1234567812345678';
  for(const performance of [{getEntriesByType:()=>requests.map(name=>({name}))},undefined,{getEntriesByType(){throw Error('disabled');}}]){
    vm.runInNewContext(page,{URL,location:new URL(origin),window:{isSecureContext:true,Pipi:{icons},performance},navigator:{userAgent:'Browser',serviceWorker:worker},
      document:{readyState:'complete',querySelectorAll:()=>[{src:script}]}});
  }
  assert.equal(messages.length,3);
  for(const message of messages)assert.deepEqual([...message.urls],[script]);
  const {visuals}=messages[0];
  assert.equal(visuals.length,5);assert.ok(visuals.includes(wallpaper));
  const f=fixture({},url=>visualResponse(url));
  await f.preload([],visuals);f.offline(true);
  for(const key of ['voice','smile','add','keyboard']){
    const path=icons[key].match(/url\('([^']+)'\)/)[1];
    assert.equal(await(await f.request(path)).text(),path);
  }
});
test('offline appearance preloads first-visit graphics and only serves the exact requested version',async()=>{
  const version='ab'.repeat(8),preloaded=['/icons/ui/people-filled.svg?v=0.16.5','/skins/moon/iris.webp?v='+version,'/icons/waterdrop-sakura.webp?v='+version];
  const f=fixture({},(url,request)=>{assert.equal(request.credentials,'omit');return visualResponse(url);});
  await f.preload([],preloaded.map(path=>origin+path));
  f.offline(true);
  for(const path of preloaded)assert.equal(await(await f.request(path)).text(),path);
  for(const path of ['/icons/ui/people-filled.svg?v=0.17.0','/skins/moon/iris.webp?v='+'cd'.repeat(8),'/dist/app.bundle.js?v='+version,'/api/state']){
    await assert.rejects(f.request(path),/offline/);
  }
  assert.equal(f.buckets.get('pipi-program-v1').size,0);
});
test('appearance never stores unversioned assets, private bytes, uploads, query variants or incomplete responses',async()=>{
  let extra={};
  const f=fixture({},url=>visualResponse(url,extra));
  const icon='/icons/ui/voice-outlined.svg?v=0.16.5',asset=origin+icon;
  for(const bad of [
    {'Cache-Control':'public, no-store, immutable'},{'Cache-Control':'private, immutable'},
    {'Cache-Control':'public, max-age=0'},{'Vary':'Cookie'},{'X-Pipi-Media-Scope':alice},
    {'Content-Type':'text/html'},{'Content-Length':String(1024*1024+1)}
  ]){
    extra=bad;await f.request(icon);assert.equal(f.buckets.get('pipi-appearance-v1')?.has(asset),false);
  }
  extra={};
  for(const path of ['/icons/ui/voice-outlined.svg',icon+'&token=secret','/icons/ui/avatar.jpg?v=0.16.5',
    '/skins/moon/iris.webp?v=0.16.5','/skins/mine/upload.svg?v=abcdef1234567890',media(3),'//elsewhere.invalid/icons/ui/voice-outlined.svg?v=0.16.5']){
    await f.preload([],[path]);
    assert.ok(!f.buckets.get('pipi-appearance-v1').has(new URL(path,origin).href));
  }
  await f.request(icon,'tab',{headers:{Range:'bytes=0-3'}});
  await f.request(icon,'tab',{cache:'no-store'});
  assert.equal(f.buckets.get('pipi-appearance-v1').has(asset),false);
  await f.request(icon);assert.ok(f.buckets.get('pipi-appearance-v1').has(asset));
});
test('public image eviction never removes the exact program needed by a saved entry',async()=>{
  const f=fixture({},url=>visualResponse(url,{'Content-Length':String(1024*1024)}));
  const script='/dist/app.bundle.js?v=1234567812345678';
  await f.request(script);
  for(let i=0;i<10;i++)await f.request('/icons/ui/asset-'+i+'.svg?v=0.16.5');
  const bucket=f.buckets.get('pipi-appearance-v1');
  assert.equal(bucket.size,9); // Eight bounded images and their size index.
  assert.ok(!bucket.has(origin+'/icons/ui/asset-0.svg?v=0.16.5'));
  f.offline(true);assert.equal((await f.request(script)).status,200);
});
test('private media is checked with the server again after the promised year',async()=>{
  const f=fixture(),url=media(9);
  await f.bind(alice);
  f.date(new Date(Date.now()-366*86400000).toUTCString());
  await f.request(url);
  f.status(410);
  assert.equal((await f.request(url)).status,410);
  assert.equal(f.hits.get(url),2);
  assert.ok(!f.buckets.get('pipi-media-'+alice).has(origin+url));
});
test('device media cache binds individual tabs, checks a changed scope, and evicts the old account on logout',async()=>{
  const f=fixture(),url=media(1);
  await f.bind(alice);await f.request(url);await f.request(url);
  assert.equal(f.hits.get(url),1);
  await f.request(url,'other');assert.equal(f.hits.get(url),2);
  await f.request(url,'tab',{credentials:'omit'});assert.equal(f.hits.get(url),3);
  await f.request('/api/logout','tab',{method:'POST'});
  assert.equal(f.buckets.has('pipi-media-'+alice),false);
  f.scope(bob);await f.request('/api/status','other');await f.bind(alice,'tab');
  assert.equal(await (await f.request(url,'other')).text(),bob);
  assert.equal(await (await f.request(url,'tab')).text(),bob);
  assert.equal(f.buckets.has('pipi-media-'+alice),false);
});
test('a status response started before logout cannot rebind a tab after a new login',async()=>{
  const f=fixture(),url=media(5);await f.bind(alice);
  let release;f.pause(new Promise(resolve=>{release=resolve;}));
  const old=f.request('/api/status','old');await f.request('/api/logout','tab',{method:'POST'});
  f.scope(bob);await f.request('/api/status','new');await f.request(url,'new');
  release();await old;await f.request(url,'new');assert.equal(f.hits.get(url),1);
  await f.request(url,'old');assert.equal(f.hits.get(url),2);
  assert.ok(!f.buckets.has('pipi-media-'+alice));
});
test('LRU eviction enforces both limits, keeps recently used media and handles missing range responses',async()=>{
  const f=fixture();await f.bind(alice);
  for(let i=0;i<150;i++)await f.request(media(i));
  await f.request(media(0));await f.request(media(150));
  const bucket=f.buckets.get('pipi-media-'+alice);
  assert.ok(bucket.has(origin+media(0)));assert.ok(!bucket.has(origin+media(1)));
  f.size(60*1024*1024);await f.request(media(151));await f.request(media(152));
  assert.ok(!bucket.has(origin+media(151)));assert.ok(bucket.has(origin+media(152)));
  f.status(410);assert.equal((await f.request(media(152),'tab',{headers:{Range:'bytes=0-3'}})).status,410);
  assert.ok(!bucket.has(origin+media(152)));
});
test('only fingerprinted immutable programs and complete hash-addressed media enter the cache',async()=>{
  const f=fixture();await f.bind(alice);
  for(const url of ['/dist/app.1234567812345678.js','/dist/app.css?v=1234567812345678']){
    await f.request(url);await f.request(url);
    assert.equal(f.hits.get(url.split('?')[0]),1);
  }
  for(const url of ['/dist/app.js','/api/state','/api/media/upload']){
    await f.request(url);await f.request(url);assert.equal(f.hits.get(url),2);
  }
  f.status(206);await f.request(media(100));await f.request(media(100));assert.equal(f.hits.get(media(100)),2);
});

test('supported thumbnail queries remain private, have separate cache entries, work offline and clear with the account',async()=>{
  const f=fixture();await f.bind(alice);const original=media(210),urls=[original,original+'?thumb=128',original+'?thumb=320',original+'?thumb=640'];
  for(const url of urls){await f.request(url);await f.request(url);}
  assert.equal(f.hits.get(original),4);const bucket=f.buckets.get('pipi-media-'+alice);for(const url of urls)assert.ok(bucket.has(origin+url));
  f.offline(true);for(const url of urls)assert.equal(await (await f.request(url)).text(),alice);
  assert.equal(f.hits.get(original),4);await f.clear(alice);assert.equal(f.buckets.has('pipi-media-'+alice),false);await assert.rejects(f.request(urls[1]),/offline/);
});

test('unsupported media queries never enter the private cache',async()=>{
  const f=fixture();await f.bind(alice);for(const suffix of ['?thumb=999','?thumb=320&other=1','?untrusted=128']){await f.request(media(211)+suffix);await f.request(media(211)+suffix);}
  assert.equal(f.hits.get(media(211)),6);assert.equal(f.buckets.has('pipi-media-'+alice),false);
});

test('notification click focuses the same-origin app or opens a cold chat link, including a worker without clients',async()=>{
  const f=fixture(),events=[],id='a/b&c';
  await f.notificationClick(id);
  const app={url:origin+'/',focus:async()=>events.push('focus'),postMessage:message=>events.push(message.roleId)};
  f.self.clients={matchAll:async()=>[{url:'https://elsewhere.invalid/',focused:true},app],openWindow:async url=>events.push(url)};
  await f.notificationClick(id);assert.deepEqual(events,[id,'focus']);
  f.self.clients.matchAll=async()=>[];await f.notificationClick(id);assert.equal(new URLSearchParams(events[2].split('#')[1]).get('pipiOpenChat'),id);
  await f.bind(alice,'tab');
  await f.notificationClick(id,alice);
  const target=new URL(events[3],origin);
  assert.equal(target.search,'');
  assert.equal(new URLSearchParams(target.hash.slice(1)).get('pipiOpenScope'),alice);
  await f.notificationClick(id,bob);assert.equal(events[4],'/');
});

test('unchanged /api/status probes take the fast path without rewriting scope metadata, while scope changes still synchronize',async()=>{
  const f=fixture();
  const meta=f.buckets.get('pipi-browser-index-v1')||new Map();
  f.buckets.set('pipi-browser-index-v1',meta);
  let writes=0;
  const origSet=meta.set.bind(meta);
  meta.set=(k,v)=>{writes++;return origSet(k,v);};
  await f.request('/api/status','tab-1');
  assert.equal(writes,1,'initial status registers scope and client once');
  await f.request('/api/status','tab-1');
  await f.request('/api/status','tab-1');
  assert.equal(writes,1,'repeated unchanged /api/status probes skip CacheStorage writes');
  await f.request('/api/status','tab-2');
  assert.equal(writes,2,'new clientId still registers in scope metadata');
  f.scope(bob);
  await f.request('/api/status','tab-2');
  assert.equal(writes,3,'scope transition still updates metadata synchronously');
});
