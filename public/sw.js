// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const metadataCache='pipi-browser-index-v1',programCache='pipi-program-v1';
const mediaPrefix='pipi-media-',mediaLimit=100*1024*1024;
const origin=self.location.origin,registryKey=origin+'/.pipi-browser-scope';
const shellCache='pipi-public-shell-v1',shellURL=origin+'/',updateKey=origin+'/.pipi-shell-update';
const mediaPath=/^\/api\/media\/[a-f0-9]{64}\.(?:png|jpe?g|gif|webp|mp3|ogg|webm|m4a|mp4|wav|aac|flac)$/;
const programs=/^\/(?:dist\/[a-z0-9.-]+\.(?:js|css)|local-cache\.js)$/;
const fingerprint=/(?:[.-][a-f0-9]{16,64})\.(?:js|css)$/;
function immutableProgram(url){
  return url.origin===origin&&programs.test(url.pathname)&&(fingerprint.test(url.pathname)||/^\?v=[a-f0-9]{16,64}$/.test(url.search));
}
let queue=Promise.resolve(),savedRegistry,authEpoch=0;
function serialized(work){
  const task=queue.then(work);
  queue=task.catch(()=>{});
  return task;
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
    if(old)await caches.delete(mediaPrefix+old);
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
  if(!saved)return fetch(event.request);
  if(['reload','no-cache','no-store'].includes(event.request.cache)||await cache.match(updateKey)){
    return fetch(event.request).catch(()=>saved);
  }
  if(self.navigator?.onLine===false)return saved;
  // Prefer the live document when online so authenticated CSP connect-src stays current;
  // fall back to the cached shell immediately if the network is unreachable.
  return fetch(event.request).then(response=>{
    if(response.ok&&response.headers.get('X-Pipi-Public-Shell')&&response.headers.get('X-Pipi-Public-Shell')!==saved.headers.get('X-Pipi-Public-Shell')){
      event.waitUntil(optional((async()=>{
        await cache.put(updateKey,new Response('1'));
        for(const client of await self.clients?.matchAll?.({type:'window'})||[])client.postMessage({type:'pipi-shell-update-ready'});
      })()));
    }
    return response;
  }).catch(()=>saved);
}
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil(self.clients?.claim?.()));
self.addEventListener('push',event=>{
  let payload=null;
  try{payload=event.data?.json();}catch{payload=null;}
  const title=typeof payload?.title==='string'&&payload.title.trim()?payload.title.trim().slice(0,120):'屁屁机';
  const body=typeof payload?.body==='string'&&payload.body.trim()?payload.body.trim().slice(0,240):'收到一条新消息';
  const roleId=typeof payload?.roleId==='string'&&payload.roleId&&payload.roleId.length<=200?payload.roleId:'';
  event.waitUntil(self.registration.showNotification(title,{
    body,
    tag:roleId?'pipi-role-'+roleId:'pipi-push',
    renotify:true,
    icon:'/icons/pipi-192.png',
    badge:'/icons/pipi-192.png',
    data:roleId?{roleId}:{}
  }));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const rawRoleId=event.notification.data?.roleId;
  const roleId=typeof rawRoleId==='string'&&rawRoleId&&rawRoleId.length<=200?rawRoleId:'';
  event.waitUntil((async()=>{
    const windows=await self.clients?.matchAll?.({type:'window',includeUncontrolled:true})||[];
    const appWindows=windows.filter(client=>{const url=new URL(client.url);return url.origin===origin&&['/','/index.html'].includes(url.pathname);});
    const client=appWindows.find(item=>item.focused)||appWindows.find(item=>item.visibilityState==='visible')||appWindows[0];
    if(client){
      await client.focus().catch(()=>{});
      if(roleId)client.postMessage({type:'pipi-open-chat',roleId});
    }else{
      await self.clients?.openWindow?.(roleId?'/#'+new URLSearchParams({pipiOpenChat:roleId}):'/');
    }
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
    })()));return;
  }
  if(type==='pipi-bind')event.waitUntil(optional(serialized(()=>verifyBinding(id,scope))).then(ok=>event.ports?.[0]?.postMessage(ok===true)));
  if(type==='pipi-clear')event.waitUntil(optional(serialized(async()=>{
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
async function serveAsset(event,privateMedia){
  const {request,clientId}=event,url=request.url;
  const scope=privateMedia?await serialized(()=>scopeFor(clientId)):'';
  if(privateMedia&&!scope)return fetch(request);
  const name=privateMedia?mediaPrefix+scope:programCache,limit=privateMedia?150:16;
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
    event.waitUntil(optional(serialized(async()=>{if(await active())await touch(cache,url,null,limit,mediaLimit);})));
    return cached;
  }
  const response=await fetch(request);
  if(privateMedia&&[401,404,410].includes(response.status)){
    event.waitUntil(optional(serialized(async()=>{
      if(!await active())return;
      if(response.status===401){await changeScope('','');return;}
      await cache.delete(url);await saveUsage(cache,(await usage(cache)).filter(row=>row[0]!==url));
    })));
  }
  const policy=response.headers.get('Cache-Control')||'',rawSize=response.headers.get('Content-Length');
  const size=Number(rawSize);
  if(response.status===200&&!request.headers.has('range')&&!response.redirected&&/\bimmutable\b/i.test(policy)&&
    (!privateMedia||response.headers.get('X-Pipi-Media-Scope')===scope)&&
    (privateMedia?/\bprivate\b/i:/\bpublic\b/i).test(policy)&&rawSize!==null&&Number.isSafeInteger(size)&&size>0&&size<=mediaLimit){
    const copy=response.clone();
    event.waitUntil(optional(serialized(async()=>{
      if(!await active())return;
      await touch(cache,url,size,limit,mediaLimit);await cache.put(url,copy);
    })));
  }
  return response;
}
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(url.origin!==origin)return;
  if(request.method==='POST'&&['/api/logout','/api/setup','/api/login'].includes(url.pathname)){
    event.respondWith(fetch(request).then(async result=>{
      if(result.ok){authEpoch++;await optional(serialized(()=>changeScope('','')));}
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
        await serialized(()=>started===authEpoch?changeScope(event.clientId,status.authenticated&&/^[a-f0-9]{64}$/.test(status.appSessionScope)?status.appSessionScope:''):undefined);
      })());
      return result;
    }));return;
  }
  const media=mediaPath.test(url.pathname)&&(!url.search||/^\?thumb=(?:128|320|640)$/.test(url.search));
  if(media&&request.credentials==='omit')return;
  if(media||immutableProgram(url)){
    event.respondWith(serveAsset(event,media).catch(()=>fetch(request)));
  }
});
