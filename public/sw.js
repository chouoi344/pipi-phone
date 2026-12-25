// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const metadataCache='pipi-browser-index-v1',programCache='pipi-program-v1';
// Never let a new skin evict the programs needed to boot the saved HTML.
const appearanceCache='pipi-appearance-v1',appearanceLimit=8*1024*1024;
const mediaPrefix='pipi-media-',mediaLimit=100*1024*1024;
const origin=self.location.origin,registryKey=origin+'/.pipi-browser-scope';
const shellCache='pipi-public-shell-v1',shellURL=origin+'/',updateKey=origin+'/.pipi-shell-update';
const mediaPath=/^\/api\/media\/[a-f0-9]{64}\.(?:png|jpe?g|gif|webp|mp3|ogg|webm|m4a|mp4|wav|aac|flac)$/;
const programs=/^\/(?:dist\/[a-z0-9.-]+\.(?:js|css)|local-cache\.js)$/;
const fingerprint=/(?:[.-][a-f0-9]{16,64})\.(?:js|css)$/;
function immutableProgram(url){
  return url.origin===origin&&programs.test(url.pathname)&&(fingerprint.test(url.pathname)||/^\?v=[a-f0-9]{16,64}$/.test(url.search));
}
function appearanceAsset(url){
  if(url.origin!==origin||url.username||url.password||url.hash)return false;
  const icon=/^\/(?:icons\/ui|vendor\/native-icons)\/[\w-]+\.svg$/.test(url.pathname);
  if(icon&&/^\?v=\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(url.search))return true;
  return /^\?v=[a-f0-9]{16}$/.test(url.search)&&(icon||
    /^\/(?:icons\/(?:contacts\/[\w-]+\.svg|(?:live|channels)\.svg|waterdrop-sakura\.webp)|skins\/moon\/(?:iris\.webp|(?:tools\/)?[\w-]+\.svg))$/.test(url.pathname));
}
let queue=Promise.resolve(),savedRegistry,authEpoch=0,pendingScopeOps=0;
function serialized(work){
  const task=queue.then(work);
  queue=task.catch(()=>{});
  return task;
}
function runScopeChange(work){
  pendingScopeOps++;
  return serialized(work).finally(()=>{pendingScopeOps=Math.max(0,pendingScopeOps-1);});
}
function optional(task){return task.catch(error=>console.warn('本机缓存操作失败',error));}
async function registry(){
  if(!savedRegistry){
    const record=await (await caches.open(metadataCache)).match(registryKey);
    savedRegistry=record?await record.json():{scope:'',clients:[]};
  }
  return savedRegistry;
}
function saveRegistry(value){
  return caches.open(metadataCache).then(cache=>cache.put(registryKey,new Response(JSON.stringify(value))));
}
async function changeScope(id,scope){
  const record=await registry();
  if(record.scope!==scope){
    authEpoch++;
    const old=record.scope;
    record.scope=scope;record.clients=[];
    delete record.privacy;
    delete record.badge;
    delete record.signedOut;
    if(old)await Promise.all([caches.delete(mediaPrefix+old),closeDeliveredNotifications(),applyBadge(0)]);
  }
  if(id&&scope&&!record.clients.includes(id))record.clients=[...record.clients.slice(-63),id];
  await saveRegistry(record);
}
async function scopeFor(id){
  const record=await registry();
  return id&&record.clients.includes(id)?record.scope:'';
}
async function verifyBinding(id,scope){
  if(!scope||!/^[a-f0-9]{64}$/.test(scope))return;
  if((await registry()).scope!==scope){
    const response=await fetch('/api/status',{credentials:'same-origin',cache:'no-store'});
    if(!response.ok)return;
    const status=await response.json();
    if(!status.authenticated||status.appSessionScope!==scope)return;
  }
  await changeScope(id,scope);
  return true;
}
function publicShell(response){
  return response.status===200&&!response.redirected&&/^text\/html\b/i.test(response.headers.get('Content-Type')||'')&&
    /\bpublic\b/i.test(response.headers.get('Cache-Control')||'')&&/^[a-f0-9]{16}$/.test(response.headers.get('X-Pipi-Public-Shell')||'');
}
async function rememberShell(urls,programs){
  const paths=urls.map(url=>url.pathname);
  if(!paths.includes('/dist/app.bundle.js')||!paths.includes('/dist/app.css')||!paths.includes('/local-cache.js'))return;
  for(const url of urls)if(!await programs.match(url.href))return;
  const cache=await caches.open(shellCache);
  const matches=async response=>{
    if(!response||!publicShell(response))return false;
    const html=await response.clone().text();
    return urls.every(url=>html.includes(url.pathname+url.search));
  };
  if(!await cache.match(updateKey)&&await matches(await cache.match(shellURL)))return;
  // Only publish an offline entry once its exact program files are already usable.
  const response=await fetch(shellURL,{credentials:'omit',cache:'no-cache',redirect:'error'});
  if(await matches(response)){
    await cache.put(shellURL,response);
    await cache.delete(updateKey);
  }
}
async function openShell(event){
  const cache=await caches.open(shellCache),saved=await cache.match(shellURL);
  if(!saved||!publicShell(saved))return fetch(event.request);
  const pending=await cache.match(updateKey);
  const refresh=['reload','no-cache','no-store'].includes(event.request.cache)||pending;
  if(!refresh&&self.navigator?.onLine===false)return saved;
  async function announce(response){
    if(!publicShell(response)||response.headers.get('X-Pipi-Public-Shell')===saved.headers.get('X-Pipi-Public-Shell'))return;
    const current=await cache.match(shellURL);
    if(current?.headers.get('X-Pipi-Public-Shell')!==saved.headers.get('X-Pipi-Public-Shell'))return;
    await cache.put(updateKey,new Response('1'));
    for(const client of await self.clients?.matchAll?.({type:'window'})||[])client.postMessage({type:'pipi-shell-update-ready'});
  }
  // Only a complete, public application may stand in for a failed navigation.
  // Authentication and all data requests still go to the server independently.
  let timer;
  try{
    const network=fetch(event.request);
    const response=typeof setTimeout==='function'?await Promise.race([network,new Promise(resolve=>{
      // Give a confirmed update longer on the next navigation, while keeping
      // the normal six-second offline fallback for slow first visits.
      timer=setTimeout(()=>resolve(saved),pending?30000:6000);
    })]):await network;
    if(response===saved){
      event.waitUntil(optional(network.then(announce,()=>{})));
      return saved;
    }
    if([502,503,504].includes(response.status))return saved;
    if(!refresh)event.waitUntil(optional(announce(response)));
    return response;
  }catch{return saved;}
  finally{if(timer!==undefined)clearTimeout(timer);}
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients?.claim?.()));
async function applyBadge(badge){
  try{
    if(badge>0&&typeof self.navigator?.setAppBadge==='function')await self.navigator.setAppBadge(badge);
    else if(badge===0&&typeof self.navigator?.clearAppBadge==='function')await self.navigator.clearAppBadge();
  }catch{}
}
async function closeDeliveredNotifications(filter,through){
  try{
    if(typeof self.registration?.getNotifications!=='function')return;
    const list=filter?await self.registration.getNotifications(filter):await self.registration.getNotifications();
    for(const item of list||[]){
      if(filter&&item.tag!==filter.tag)continue;
      // A clear requested while reading A can run after B has replaced its tag.
      if(Number.isSafeInteger(through)&&item.data?.revision>through)continue;
      item.close();
    }
  }catch{}
}
const genericTitle='收到新消息';
async function redactDeliveredNotifications(){
  if(!self.registration?.getNotifications)return;
  const list=await self.registration.getNotifications();
  for(const item of list){
    if(!item.tag?.startsWith('pipi-role-')||item.title===genericTitle&&!item.body)continue;
    const roleId=item.tag.slice('pipi-role-'.length);
    // Replace the content under the same tag, without discarding another chat's unread reminder.
    try{
      await self.registration.showNotification(genericTitle,{
        tag:item.tag,data:{roleId,revision:item.data?.revision,scope:item.data?.scope,messageId:item.data?.messageId},silent:true,renotify:false,icon:'/icons/pipi-192.png',badge:'/icons/pipi-192.png'
      });
    }catch{item.close();}
  }
}
async function setNotificationPrivacy(id,data){
  let record=await registry();
  const scope=data.scope||await scopeFor(id);
  if(!scope||!id)return false;
  if(scope!==record.scope||!record.clients.includes(id)){
    if(!await verifyBinding(id,scope))return false;
    record=await registry();
  }
  const previous=record.privacy,preview=data.preview===true,showName=data.showName===true;
  record.privacy={preview,showName};
  delete record.signedOut;
  try{
    await saveRegistry(record);
  }catch(error){
    // Don't leave an older permissive record available to a restarted worker.
    delete record.privacy;
    try{await (await caches.open(metadataCache)).delete(registryKey);}catch{}
    await redactDeliveredNotifications();
    throw error;
  }
  if(!previous||previous.preview&&!preview||previous.showName&&!showName)await redactDeliveredNotifications();
  return true;
}
function validRevision(value){return Number.isSafeInteger(value)&&value>=0;}
async function syncBadge(id,data){
  const record=await registry();
  if(!id||!record.scope||data.scope!==record.scope||!record.clients.includes(id)||record.signedOut||
      !validRevision(data.revision)||!validRevision(data.count)||!Array.isArray(data.unread))return;
  if(record.badge?.pageRevision>data.revision)return;
  const unread=new Set(data.unread.filter(value=>typeof value==='string'&&value.length<=200));
  const newerPush=record.badge?.revision>data.revision;
  record.badge={...(newerPush?record.badge:{revision:data.revision,count:data.count}),
    pageRevision:data.revision,unread:[...unread]};
  await Promise.all([applyBadge(record.badge.count),optional(saveRegistry(record))]);
  try{
    for(const item of await self.registration.getNotifications()){
      if(!item.tag?.startsWith('pipi-role-')||item.data?.revision>data.revision)continue;
      if(!unread.has(item.tag.slice('pipi-role-'.length)))item.close();
    }
  }catch{}
}
async function displayPush(payload){
  let record;
  try{record=await registry();}catch{}
  // The receiving device is authoritative for reductions, even offline. An old
  // payload or stale subscription must never override a current local setting.
  const bound=Boolean(record?.scope&&!record.signedOut&&payload?.scope===record.scope);
  const known=bound&&record.badge;
  const revision=payload?.revision;
  const older=known&&(!validRevision(revision)||revision<known.revision);
  const read=known?.unread&&(!validRevision(revision)||revision<=known.pageRevision)&&!known.unread.includes(payload.roleId);
  const messageId=bound&&typeof payload?.messageId==='string'&&payload.messageId.length<=200?payload.messageId:'';
  let superseded=false,duplicate=false;
  if((messageId||older&&validRevision(revision))&&payload?.roleId&&!read){
    const tag='pipi-role-'+payload.roleId;
    try{
      const active=await self.registration.getNotifications({tag});
      superseded=active.some(item=>item.tag===tag&&item.data?.revision>revision);
      duplicate=Boolean(messageId&&active.some(item=>item.tag===tag&&item.data?.messageId===messageId));
    }catch{superseded=Boolean(older);}
  }
  if(!payload?.test&&(read||superseded)){
    // Web Push requires a visible notification. Don't restore an old preview,
    // supersede a newer conversation alert, or overwrite its badge.
    await self.registration.showNotification('消息状态已更新',{
      tag:'pipi-status',silent:true,renotify:false,icon:'/icons/pipi-192.png',data:{}
    });
    return;
  }
  const showName=bound&&record.privacy?.showName===true&&payload.showName===true;
  const preview=bound&&record.privacy?.preview===true&&payload.preview===true;
  const test=payload?.test===true;
  const title=test?'屁屁机 · 测试通知':showName&&typeof payload.title==='string'&&payload.title.trim()
    ?payload.title.trim().slice(0,120):genericTitle;
  const body=test?'收到一条测试通知':preview&&typeof payload.body==='string'&&payload.body.trim()
    ?payload.body.trim().slice(0,240):showName?genericTitle:'';
  const icon=!test&&showName&&preview&&typeof payload.avatar==='string'&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp|gif)$/.test(payload.avatar)
    ?payload.avatar:'/icons/pipi-192.png';
  const roleId=bound&&!test&&typeof payload.roleId==='string'&&payload.roleId.length<=200?payload.roleId:'';
  const badge=bound&&!older&&validRevision(payload.badge)&&(!known?.unread||revision!==known.pageRevision)?payload.badge:null;
  if(badge!==null&&validRevision(revision)){
    record.badge={...known,revision,count:badge};
    await optional(saveRegistry(record));
  }
  await Promise.all([self.registration.showNotification(title,{
    body,tag:roleId?'pipi-role-'+roleId:(test?'pipi-push-test':'pipi-push'),
    renotify:!duplicate,...(duplicate?{silent:true}:{}),icon,badge:'/icons/pipi-192.png',
    data:roleId?{roleId,revision:payload.revision,scope:payload.scope,messageId}:{}
  }),applyBadge(badge)]);
}
self.addEventListener('push',event=>{
  let payload=null;
  try{payload=event.data?.json();}catch{payload=null;}
  event.waitUntil(serialized(()=>displayPush(payload)));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const rawRoleId=event.notification.data?.roleId;
  const scope=event.notification.data?.scope;
  let roleId=typeof rawRoleId==='string'&&rawRoleId&&rawRoleId.length<=200?rawRoleId:'';
  event.waitUntil((async()=>{
    if(scope){
      const record=await registry().catch(()=>null);
      if(!record||record.scope!==scope||record.signedOut)roleId='';
    }
    const windows=await self.clients?.matchAll?.({type:'window',includeUncontrolled:true})||[];
    const appWindows=windows.filter(client=>{const url=new URL(client.url);return url.origin===origin&&['/','/index.html'].includes(url.pathname);});
    const client=appWindows.find(item=>item.focused)||appWindows.find(item=>item.visibilityState==='visible')||appWindows[0];
    if(client){
      try{
        // Install the destination before focus can mark the previous chat
        // read. A sleeping tab or an older script must not stall the click.
        if(roleId&&typeof MessageChannel==='function'){
          const channel=new MessageChannel();
          try{
            await new Promise(resolve=>{
              const timer=setTimeout(resolve,300);
              channel.port1.onmessage=()=>{clearTimeout(timer);resolve();};
              client.postMessage({type:'pipi-open-chat',roleId,scope},[channel.port2]);
            });
          }finally{channel.port1.close();}
        }else if(roleId)client.postMessage({type:'pipi-open-chat',roleId,scope});
        await client.focus();
        return;
      }catch{}
    }
    const target=new URLSearchParams({pipiOpenChat:roleId});
    if(scope)target.set('pipiOpenScope',scope);
    await self.clients?.openWindow?.(roleId?'/#'+target:'/');
  })());
});
self.addEventListener('message',event=>{
  if(!event.source||new URL(event.source.url).origin!==origin)return;
  const {type,scope}=event.data||{},id=event.source.id;
  if(type==='pipi-programs'&&Array.isArray(event.data.urls)){
    event.waitUntil(optional((async()=>{
      const cache=await caches.open(programCache);
      const urls=event.data.urls.slice(0,6).map(value=>new URL(value,origin)).filter(immutableProgram);
      for(const url of urls){
        if(!await cache.match(url.href)){
          const writes=[];
          await serveAsset({request:new Request(url.href),clientId:id,waitUntil:task=>writes.push(task)},false);
          await Promise.all(writes);
        }
      }
      await rememberShell(urls,cache);
      // The first visit can load images before this worker takes control.
      if(Array.isArray(event.data.visuals)){
        const images=await caches.open(appearanceCache);
        for(const value of event.data.visuals.slice(0,48)){
          const url=new URL(value,origin);
          if(!appearanceAsset(url)||await images.match(url.href,{ignoreVary:true}))continue;
          const writes=[];
          await optional(serveAsset({request:new Request(url.href,{credentials:'omit'}),waitUntil:task=>writes.push(task)},false,true));
          await Promise.all(writes);
        }
      }
    })()));return;
  }
  if(type==='pipi-notification-privacy'){
    event.waitUntil(optional(serialized(()=>setNotificationPrivacy(id,event.data))).then(ok=>event.ports?.[0]?.postMessage(ok===true)));
    return;
  }
  if(type==='pipi-badge'){
    event.waitUntil(optional(serialized(()=>syncBadge(id,event.data))));
    return;
  }
  if(type==='pipi-clear-notifications'){
    const roleId=event.data.roleId;
    if(typeof roleId==='string'&&roleId.length>0&&roleId.length<=200){
      event.waitUntil(serialized(()=>closeDeliveredNotifications({tag:'pipi-role-'+roleId},event.data.revision)));
    }
    return;
  }
  if(type==='pipi-clear-all-notifications'){
    event.waitUntil(serialized(async()=>{
      if(event.data.clearBadge===true){
        try{
          const record=await registry();
          delete record.privacy;
          delete record.badge;
          record.signedOut=true;
          await saveRegistry(record);
        }catch{try{await (await caches.open(metadataCache)).delete(registryKey);}catch{}}
        await applyBadge(0);
      }
      await closeDeliveredNotifications();
    }));
    return;
  }
  if(type==='pipi-bind')event.waitUntil(optional(runScopeChange(()=>verifyBinding(id,scope))).then(ok=>event.ports?.[0]?.postMessage(ok===true)));
  if(type==='pipi-clear')event.waitUntil(optional(runScopeChange(async()=>{
    if(scope&&await scopeFor(id)===scope)await changeScope('', '');
    return !scope||(await registry()).scope!==scope;
  })).then(ok=>event.ports?.[0]?.postMessage(ok===true)));
});
const indexKey=origin+'/.pipi-cache-usage';
async function usage(cache){
  const entry=await cache.match(indexKey);
  return entry?entry.json():[];
}
function saveUsage(cache,rows){return cache.put(indexKey,new Response(JSON.stringify(rows)));}
async function touch(cache,url,bytes,limit,maxBytes){
  let rows=await usage(cache);
  const previous=rows.find(row=>row[0]===url);
  rows=rows.filter(row=>row[0]!==url);
  rows.push([url,bytes??previous?.[1]??0]);
  let total=rows.reduce((sum,row)=>sum+row[1],0);
  while(rows.length>limit||total>maxBytes){
    const [old,size]=rows.shift();total-=size;await cache.delete(old);
  }
  await saveUsage(cache,rows);
}
async function serveAsset(event,privateMedia,appearance=false){
  const {request,clientId}=event,url=request.url;
  const scope=privateMedia?await serialized(()=>scopeFor(clientId)):'';
  if(privateMedia&&!scope)return fetch(request);
  const name=privateMedia?mediaPrefix+scope:appearance?appearanceCache:programCache;
  const limit=privateMedia?150:appearance?224:16,maxBytes=appearance?appearanceLimit:mediaLimit;
  const cache=await caches.open(name);
  const bypass=request.headers.has('range')||['reload','no-store','no-cache'].includes(request.cache);
  const cached=bypass?null:await cache.match(url,{ignoreVary:true});
  const active=async()=>!privateMedia||await scopeFor(clientId)===scope;
  if(cached&&privateMedia&&!(Date.parse(cached.headers.get('Date'))+31536000000>Date.now())){
    await serialized(async()=>{
      if(!await active())return;
      await cache.delete(url);
      await saveUsage(cache,(await usage(cache)).filter(row=>row[0]!==url));
    });
  }else if(cached&&await active()){
    // Appearance assets use bounded insertion order. Hits should not compete
    // with account changes or private media for a cache metadata write.
    if(!appearance)event.waitUntil(optional(serialized(async()=>{if(await active())await touch(cache,url,null,limit,maxBytes);})));
    return cached;
  }
  const response=await fetch(request);
  if(privateMedia&&[401,404,410].includes(response.status)){
    event.waitUntil(optional((response.status===401?runScopeChange:serialized)(async()=>{
      if(!await active())return;
      if(response.status===401){await changeScope('','');return;}
      await cache.delete(url);await saveUsage(cache,(await usage(cache)).filter(row=>row[0]!==url));
    })));
  }
  const policy=response.headers.get('Cache-Control')||'',rawSize=response.headers.get('Content-Length');
  const size=Number(rawSize);
  if(appearance){
    const mime=new URL(url).pathname.endsWith('.svg')?'image/svg+xml':'image/webp';
    if(size>1024*1024||response.headers.get('Content-Type')?.split(';')[0]!==mime||
      /\b(?:private|no-store|no-cache)\b/i.test(policy)||response.headers.has('X-Pipi-Media-Scope')||
      /(?:\*|cookie|authorization)/i.test(response.headers.get('Vary')||''))return response;
  }
  if(response.status===200&&!request.headers.has('range')&&!response.redirected&&/\bimmutable\b/i.test(policy)&&
    (!privateMedia||response.headers.get('X-Pipi-Media-Scope')===scope)&&
    (privateMedia?/\bprivate\b/i:/\bpublic\b/i).test(policy)&&rawSize!==null&&Number.isSafeInteger(size)&&size>0&&size<=mediaLimit){
    const copy=response.clone();
    event.waitUntil(optional(serialized(async()=>{
      if(!await active())return;
      await touch(cache,url,size,limit,maxBytes);await cache.put(url,copy);
    })));
  }
  return response;
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(url.origin!==origin)return;
  if(request.method==='POST'&&['/api/logout','/api/setup','/api/login'].includes(url.pathname)){
    event.respondWith(fetch(request).then(async result=>{
      if(result.ok){authEpoch++;await optional(runScopeChange(()=>changeScope('','')));}
      return result;
    }));return;
  }
  if(request.method!=='GET')return;
  if(request.mode==='navigate'&&!url.search&&(url.pathname==='/'||url.pathname==='/index.html')){
    event.respondWith(openShell(event).catch(()=>fetch(request)));return;
  }
  if(url.pathname==='/api/status'){
    const started=authEpoch;
    event.respondWith(fetch(request).then(async result=>{
      if(result.ok)await optional((async()=>{
        const status=await result.clone().json();
        const nextScope=status.authenticated&&/^[a-f0-9]{64}$/.test(status.appSessionScope)?status.appSessionScope:'';
        if(started===authEpoch&&pendingScopeOps===0&&savedRegistry&&savedRegistry.scope===nextScope&&(!nextScope||!event.clientId||savedRegistry.clients.includes(event.clientId)))return;
        await runScopeChange(()=>started===authEpoch?changeScope(event.clientId,nextScope):undefined);
      })());
      return result;
    }));return;
  }
  const media=mediaPath.test(url.pathname)&&(!url.search||/^\?thumb=(?:128|320|640)$/.test(url.search));
  if(media&&request.credentials==='omit')return;
  const appearance=appearanceAsset(url)&&request.mode!=='navigate'&&!request.headers.has('range')&&request.cache!=='no-store';
  if(media||appearance||immutableProgram(url)){
    event.respondWith(serveAsset(event,media,appearance).catch(()=>fetch(request)));
  }
});
