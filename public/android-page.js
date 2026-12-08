// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Foreground notices share the existing authenticated state feed in web and App.
(() => {
  const isNativeAndroid=/\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  const preferenceKey='pipi.web-notify.v1',lastNotificationKey='pipi.web-notify.last';
  const webPushKey='pipi.web-push.v1',deviceIdKey='pipi.device-id.v1';
  let adapter, notification, noticeTimer, latestAt = 0, seeded = false;
  let webGeneration=0,lastSyncedWebPushKey='';
  const seen = new Set(),backgroundCurrentMessages=new Map();
  const backgrounded=()=>Boolean(document.hidden||(typeof document.hasFocus==='function'&&!document.hasFocus()));
  const isIosStandalone=()=>!isNativeAndroid&&(navigator.standalone===true||(typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches&&/iPhone|iPad|iPod/i.test(navigator.userAgent)));
  function ensureDeviceId(){
    try{
      const saved=localStorage.getItem(deviceIdKey);
      if(saved&&/^[-_A-Za-z0-9]{4,100}$/.test(saved))return saved;
    }catch{}
    const bytes=new Uint8Array(16);
    if(window.crypto?.getRandomValues)window.crypto.getRandomValues(bytes);
    else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
    const id='dev_'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
    try{localStorage.setItem(deviceIdKey,id);}catch{}
    return id;
  }
  function base64UrlToUint8Array(value){
    const pad='='.repeat((4-value.length%4)%4);
    const raw=atob((value+pad).replace(/-/g,'+').replace(/_/g,'/'));
    const out=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
    return out;
  }
  function readSavedWebPush(){
    try{const raw=localStorage.getItem(webPushKey);return raw?JSON.parse(raw):null;}
    catch{return null;}
  }
  function saveWebPush(value){
    try{localStorage.setItem(webPushKey,JSON.stringify(value));}catch{}
  }
  function webPushPreferences(){
    if(isNativeAndroid)return {enabled:false,supported:false,secure:false,permission:'unavailable',iosStandalone:false,showSection:false};
    const iosStandalone=isIosStandalone();
    const secure=window.isSecureContext===true;
    const supported=Boolean(secure&&typeof window.Notification==='function'&&'serviceWorker' in navigator&&'PushManager' in window);
    const permission=typeof window.Notification==='function'?window.Notification.permission:'unavailable';
    const saved=readSavedWebPush();
    return {
      enabled:saved?.enabled===true&&permission==='granted',
      wanted:saved?.enabled===true,
      supported,
      secure,
      permission,
      iosStandalone,
      showSection:iosStandalone||supported,
    };
  }
  function sessionReadyForPush(){
    return Boolean(!adapter?.isLocalMode?.()&&(adapter?.isSessionWritable?adapter.isSessionWritable():adapter?.isSessionConfirmed?.()));
  }
  function reportVisibility(hidden){
    if(isNativeAndroid||!sessionReadyForPush())return;
    const payload=JSON.stringify({deviceId:ensureDeviceId(),hidden:Boolean(hidden)});
    try{
      if(hidden&&typeof navigator.sendBeacon==='function'){
        if(navigator.sendBeacon('/api/direct/visibility',new Blob([payload],{type:'text/plain;charset=UTF-8'})))return;
      }
      fetch('/api/direct/visibility',{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json'},body:payload}).catch(()=>{});
    }catch{}
  }
  async function subscribeWebPushServer(subscription,preview){
    if(!adapter?.api)throw new Error('当前无法连接服务器');
    const json=subscription.toJSON?subscription.toJSON():subscription;
    if(!json?.endpoint||!json?.keys?.p256dh||!json?.keys?.auth)throw new Error('浏览器未返回完整推送订阅信息');
    await adapter.api('/api/push/subscribe',{
      deviceId:ensureDeviceId(),
      preview:Boolean(preview),
      subscription:{endpoint:json.endpoint,keys:{p256dh:json.keys.p256dh,auth:json.keys.auth}},
    });
    return json.endpoint;
  }
  async function ensureBrowserPushSubscription(){
    const vapid=await adapter.api('/api/push/vapid');
    if(!vapid?.publicKey)throw new Error('服务器未返回推送公钥');
    const reg=await navigator.serviceWorker.ready;
    let sub=await reg.pushManager.getSubscription();
    if(!sub){
      sub=await reg.pushManager.subscribe({
        userVisibleOnly:true,
        applicationServerKey:base64UrlToUint8Array(vapid.publicKey),
      });
    }
    return sub;
  }
  async function setWebPushEnabled(enabled){
    if(isNativeAndroid)return webPushPreferences();
    const current=webPushPreferences();
    if(!enabled){
      saveWebPush({enabled:false});
      try{
        if('serviceWorker' in navigator){
          const reg=await navigator.serviceWorker.ready;
          const sub=await reg.pushManager?.getSubscription?.();
          if(sub)await sub.unsubscribe().catch(()=>{});
        }
      }catch{}
      try{if(adapter?.api)await adapter.api('/api/push/unsubscribe',{deviceId:ensureDeviceId()});}catch{}
      lastSyncedWebPushKey='';
      return webPushPreferences();
    }
    if(!current.supported)throw new Error(current.iosStandalone?'当前系统不支持锁屏通知，需要 iOS 16.4 或更新版本。':'当前浏览器不支持后台推送通知。');
    const permission=current.permission==='default'?await window.Notification.requestPermission():current.permission;
    if(permission!=='granted'){
      saveWebPush({enabled:false});
      return webPushPreferences();
    }
    try{
      const sub=await ensureBrowserPushSubscription();
      const preview=webPreferences().preview;
      const endpoint=await subscribeWebPushServer(sub,preview);
      saveWebPush({enabled:true,endpoint});
      lastSyncedWebPushKey=endpoint+'|'+String(preview);
      return webPushPreferences();
    }catch(error){
      saveWebPush({enabled:false});
      throw new Error('锁屏通知开启失败，请稍后再试');
    }
  }
  async function syncWebPush({force=false}={}){
    if(isNativeAndroid||!sessionReadyForPush())return;
    const push=webPushPreferences();
    if(!push.wanted||!push.supported||push.permission!=='granted')return;
    const preview=webPreferences().preview;
    try{
      const reg=await navigator.serviceWorker.ready;
      let sub=await reg.pushManager.getSubscription();
      const saved=readSavedWebPush();
      if(!sub)sub=await ensureBrowserPushSubscription();
      const endpoint=sub?.endpoint||'';
      const syncKey=endpoint+'|'+String(preview);
      if(!force&&endpoint&&saved?.endpoint===endpoint&&lastSyncedWebPushKey===syncKey)return;
      await subscribeWebPushServer(sub,preview);
      saveWebPush({enabled:true,endpoint});
      lastSyncedWebPushKey=syncKey;
    }catch(error){console.warn('后台推送订阅自动同步失败',error);}
  }
  function webPreferences(){
    if(isNativeAndroid)return {enabled:false,preview:false,permission:'unavailable',supported:false,secure:false};
    const supported=typeof window.Notification==='function',secure=window.isSecureContext===true;
    let saved;
    try{const value=localStorage.getItem(preferenceKey);saved=value?JSON.parse(value):null;}
    catch(error){console.warn('网页通知偏好无法读取',error);}
    return {enabled:saved===true||saved?.enabled===true,preview:saved?.preview===true,permission:supported?window.Notification.permission:'unavailable',supported,secure};
  }
  function setWebEnabled(enabled){
    if(isNativeAndroid)return Promise.resolve(webPreferences());
    const current=webPreferences();
    // Call while the settings click still owns the browser's permission gesture.
    const permission=enabled&&current.supported&&current.secure&&current.permission==='default'?window.Notification.requestPermission():Promise.resolve(current.permission);
    return Promise.resolve(permission).then(()=>{
      if(enabled||current.enabled){localStorage.setItem(preferenceKey,JSON.stringify({enabled:enabled===true,preview:current.preview}));webGeneration++;}
      return webPreferences();
    });
  }
  function setWebPreview(enabled){
    const current=webPreferences(),push=webPushPreferences();
    if(!current.enabled&&!push.enabled)return current;
    localStorage.setItem(preferenceKey,JSON.stringify({enabled:current.enabled,preview:enabled===true}));webGeneration++;
    if(push.enabled)void syncWebPush({force:true});
    return webPreferences();
  }
  function restoreWebTitle(){
    if(isNativeAndroid)return;
    webGeneration++;backgroundCurrentMessages.clear();document.title='屁屁机';
  }
  function messagePreview(message,role){
    let copy=message.content;
    if(message.sender==='system'&&message.meta?.kind==='pat'){
      const prefix=[role.remark,role.name].filter(Boolean).flatMap(name=>['“'+name+'”',name]).find(name=>copy.startsWith(name+'拍了拍'));
      if(prefix)copy=copy.slice(prefix.length);
    }
    return message.type==='text'?copy.slice(0,120):message.type==='image'&&message.meta?.stickerId?'[表情]':({voice:'[语音]',image:'[图片]',transfer:'[转账]',redpacket:'[红包]',forward:'[聊天记录]'})[message.type]||'收到新消息';
  }
  function claimWebNotification(id,release=false){
    if(!globalThis.indexedDB?.open)return Promise.resolve(true);
    return new Promise((resolve,reject)=>{
      let database,transaction,done=false;
      const finish=(error,claimed)=>{if(done)return;done=true;clearTimeout(timer);database?.close();if(error)reject(error);else resolve(claimed);};
      const timer=setTimeout(()=>{transaction?.abort();finish(Error('网页通知去重存储超时'));},2000);
      let request;
      try{request=indexedDB.open('pipi-web-notifications',1);}catch(error){finish(error);return;}
      request.onupgradeneeded=()=>request.result.createObjectStore('claims');
      request.onerror=()=>finish(request.error);
      request.onblocked=()=>finish(Error('网页通知去重存储暂时不可用'));
      request.onsuccess=()=>{
        database=request.result;if(done){database.close();return;}
        transaction=database.transaction('claims','readwrite');
        const store=transaction.objectStore('claims'),reading=store.get('recent');let claimed=false;
        reading.onsuccess=()=>{
          const recent=reading.result||[];
          if(release)store.put(recent.filter(value=>value!==id),'recent');
          else if(!recent.includes(id)){claimed=true;store.put([...recent,id].slice(-50),'recent');}
        };
        transaction.oncomplete=()=>finish(null,claimed);
        transaction.onabort=transaction.onerror=()=>finish(transaction.error||Error('网页通知去重记录失败'));
      };
    });
  }
  function notifyWeb(message,role,state){
    for(const [id,roleId]of backgroundCurrentMessages)if(state.roles.some(item=>item.id===roleId&&item.unread>0))backgroundCurrentMessages.delete(id);
    const unread=state.roles.reduce((count,item)=>count+(item.deleted||item.muted||item.permissions?.blocked?0:Number(item.unread)||0),0);
    document.title='【'+Math.max(1,unread+backgroundCurrentMessages.size)+'条新消息】屁屁机';
    const preferences=webPreferences(),push=webPushPreferences();
    if(push.enabled)return;
    if(!preferences.enabled||!preferences.supported||!preferences.secure||preferences.permission!=='granted')return;
    const generation=webGeneration;
    const current=()=>{const value=webPreferences();return generation===webGeneration&&backgrounded()&&value.enabled&&value.supported&&value.secure&&value.permission==='granted'?value:null;};
    const options=value=>({body:value.preview?messagePreview(message,role):'收到一条新消息',icon:'/icons/pipi-192.png',badge:'/icons/pipi-192.png',tag:'pipi-role-'+role.id,renotify:true,data:{roleId:role.id}});
    const deliver=async()=>{
      let claimed=false,delivered=false,marked=false,previous;
      try{
        if(!current())return;
        try{claimed=await claimWebNotification(message.id);if(!claimed)return;}
        catch(error){console.warn('网页通知去重存储不可用，继续尝试桌面弹窗',error);}
        if(!current())return;
        try{
          previous=localStorage.getItem(lastNotificationKey);
          if(previous===message.id){delivered=true;return;}
          localStorage.setItem(lastNotificationKey,message.id);marked=true;
        }catch(error){console.warn('网页通知最后记录未能保存，继续尝试桌面弹窗',error);}
        if(navigator.serviceWorker?.controller&&navigator.serviceWorker.ready){
          try{
            const registration=await navigator.serviceWorker.ready,value=current();
            if(!value)return;
            await registration.showNotification(role.remark||role.name,options(value));delivered=true;return;
          }catch(error){console.warn('浏览器后台通知失败，尝试桌面弹窗',error);}
        }
        const value=current();if(!value)return;
        const desktop=new window.Notification(role.remark||role.name,options(value));delivered=true;
        desktop.onclick=()=>{window.focus();adapter.openChat(role.id);desktop.close();};
      }finally{
        if(!delivered){
          try{if(marked&&localStorage.getItem(lastNotificationKey)===message.id){if(previous===null)localStorage.removeItem(lastNotificationKey);else localStorage.setItem(lastNotificationKey,previous);}}
          catch(error){console.error('网页通知最后记录未能释放',error);}
          if(claimed)await claimWebNotification(message.id,true).catch(error=>console.error('网页通知去重记录未能释放',error));
        }
      }
    };
    void deliver().catch(error=>console.error('网页消息弹窗发送失败',error));
  }
  const incoming = message => message.status === 'sent' && (message.sender === 'assistant' || message.sender === 'system' && message.meta?.kind === 'pat' && message.meta.author === message.roleId);
  function publishNotificationCursor(state){
    if(isNativeAndroid&&!backgrounded()&&adapter?.isSessionConfirmed?.()===true)window.PipiPageState?.updateNotificationCursor(latestAt,state.messages.filter(message=>message.createdAt===latestAt&&incoming(message)).map(message=>message.id).slice(-6));
  }
  function remember(state) { for (const message of state.messages) { latestAt = Math.max(latestAt, message.createdAt); if (incoming(message)) seen.add(message.id); } seeded = true;publishNotificationCursor(state); }
  function dismiss() { notification?.remove(); notification = null; clearTimeout(noticeTimer); }
  function clear() { dismiss(); seen.clear(); latestAt = 0; seeded = false; lastSyncedWebPushKey = ''; restoreWebTitle(); }
  function rebase(state) { clear(); remember(state); }
  function observeState(previous, next, candidates = next.messages) {
    if (!previous) { rebase(next); return; }
    if (!seeded) remember(previous);
    const after = latestAt;
    const roles = new Map(next.roles.map(role => [role.id, role]));
    const silent = backgrounded(), showing = notification && roles.get(notification.dataset.roleId);
    if (notification && (silent || !showing || !(showing.unread > 0) || showing.muted || showing.deleted || showing.permissions?.blocked || adapter.visibleChat(showing.id))) dismiss();
    let message;
    for (const candidate of candidates) {
      latestAt = Math.max(latestAt, candidate.createdAt);
      if (!incoming(candidate) || seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      const role = roles.get(candidate.roleId);
      if (candidate.createdAt < after || !role || role.muted || role.deleted || role.permissions?.blocked) continue;
      if(silent){
        if(isNativeAndroid||!(role.unread>0||!document.hidden&&adapter.visibleChat(candidate.roleId)))continue;
        if(!(role.unread>0))backgroundCurrentMessages.set(candidate.id,candidate.roleId);
      }else if(!(role.unread>0)||adapter.visibleChat(candidate.roleId))continue;
      message = candidate;
    }
    publishNotificationCursor(next);
    if (!message) return;
    const role = roles.get(message.roleId);
    if(silent){notifyWeb(message,role,next);return;}
    if (notification?.isConnected && notification.classList.contains('android-notice-dragging')) return;
    notification?.remove(); clearTimeout(noticeTimer);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'android-chat-notice'; button.dataset.roleId = role.id;
    const title = document.createElement('strong'), preview = document.createElement('span'), body = document.createElement('span'), portrait = document.createElement('span'), time = document.createElement('small');
    title.textContent = role.remark || role.name;
    preview.textContent = messagePreview(message,role);
    portrait.className='android-notice-avatar';portrait.setAttribute('aria-hidden','true');
    if(window.Pipi?.avatar){
      portrait.innerHTML=window.Pipi.avatar(role,40,true);
      portrait.querySelector('img')?.addEventListener('error',()=>{portrait.innerHTML=window.Pipi.avatar({...role,avatar:''},40,true);},{once:true});
    }else portrait.textContent=Array.from(role.remark||role.name)[0];
    body.className='android-notice-body';body.append(title,preview);
    time.className='android-notice-time';time.textContent='现在';
    const previousFocus = document.activeElement;
    let pointer = null, moved = false, suppressClick = false;
    const dismissButton = () => {
      button.remove();
      if (notification === button) { notification = null; clearTimeout(noticeTimer); }
    };
    button.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0) return;
      clearTimeout(noticeTimer); pointer = {id:event.pointerId, x:event.clientX, y:event.clientY}; moved = false; suppressClick = false;
      button.classList.add('android-notice-dragging'); button.setPointerCapture(event.pointerId);
    };
    button.onpointermove = event => {
      if (pointer?.id !== event.pointerId) return;
      const x = event.clientX - pointer.x, y = event.clientY - pointer.y;
      moved = moved || Math.abs(x) > 8 || Math.abs(y) > 8;
      button.style.setProperty('--android-notice-shift', `${y < 0 && -y > Math.abs(x) ? y : 0}px`);
    };
    button.addEventListener('touchmove', event => {
      if (!pointer) return;
      const touch = event.changedTouches[0], x = touch.clientX - pointer.x, y = touch.clientY - pointer.y;
      if (event.cancelable && Math.abs(y) > 8 && Math.abs(y) > Math.abs(x)) event.preventDefault();
    }, {passive:false});
    const finish = event => {
      if (pointer?.id !== event.pointerId) return;
      const x = event.clientX - pointer.x, y = event.clientY - pointer.y, cancelled = event.type !== 'pointerup';
      moved = moved || Math.abs(x) > 8 || Math.abs(y) > 8;
      pointer = null; suppressClick = cancelled || moved;
      if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId);
      button.classList.remove('android-notice-dragging'); button.style.removeProperty('--android-notice-shift');
      // Keep the original hit target through the release/click sequence, so the swipe cannot hit the page underneath.
      if (!cancelled && moved && y <= -32 && -y > Math.abs(x) * 1.25) requestAnimationFrame(dismissButton);
      else noticeTimer = setTimeout(dismissButton, 5000);
    };
    button.onpointerup = finish; button.onpointercancel = finish; button.onlostpointercapture = finish;
    button.append(portrait, body, time); button.setAttribute('aria-label', `打开${title.textContent}的聊天`);
    button.onclick = event => { if (suppressClick && event?.detail !== 0) { event.preventDefault(); event.stopPropagation(); return; } if (adapter.openChat(role.id)) dismissButton(); };
    button.onkeydown = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (previousFocus?.isConnected) previousFocus.focus({preventScroll:true}); dismissButton(); } };
    document.querySelector('.phone-shell').append(button); notification = button;
    noticeTimer = setTimeout(dismissButton, 5000);
  }
  function navigated() { if (notification && adapter.visibleChat(notification.dataset.roleId)) dismiss(); }
  document.addEventListener('visibilitychange', () => {
    reportVisibility(document.hidden);
    if (backgrounded()) dismiss();else restoreWebTitle();
  });
  window.addEventListener('pagehide', () => reportVisibility(true));
  window.addEventListener('blur',dismiss);
  window.addEventListener('focus',()=>{if(!backgrounded())restoreWebTitle();});
  window.PipiChatNotice = Object.freeze({observeState, navigated, clear, rebase, dismiss, webPreferences, setWebEnabled, setWebPreview, webPushPreferences, setWebPushEnabled, syncWebPush, reportVisibility, deviceId: ensureDeviceId, connect(value) { adapter = Object.assign({}, adapter, value); }});
})();
(() => {
  const native = /\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  if (native) document.documentElement.dataset.pipiAndroid = 'true';
  const storageKey = 'pipi.android-page.v1', maxAge = 7 * 86400000;
  const pageNames = new Set(['chats', 'chat', 'contacts', 'discover', 'me']);
  let adapter, scope = '', saved = null, restored = false, saveTimer, storageWarned = false;
  let pendingChat = '', pickedPhoto = null, idleSave = 0, generation = 0, feedHealthy = false, legacyRead = false, uiSaved = false;
  let clearing=Promise.resolve(true);
  const view = () => document.getElementById('view');
  const pageKey = page => JSON.stringify([page.name, page.arg]);
  const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
  const number = value => Number.isFinite(value) && value >= 0 ? value : 0;
  function cleanPage(page) {
    if (!pageNames.has(page?.name)) return {name:'chats', arg:null};
    return page.name === 'chat' && typeof page.arg === 'string' && page.arg.length <= 200
      ? {name:'chat', arg:page.arg} : {name:page.name === 'chat' ? 'chats' : page.name, arg:null};
  }
  // This is the only persistent-cache input boundary. Never spread app state,
  // model drafts, attachments, auth tokens or arbitrary route arguments here.
  function cleanCheckpoint(input) {
    const output = {route:cleanPage(input?.route), stack:[], drafts:[], chats:[], contacts:[], chatsTop:number(input?.chatsTop), contactsTop:number(input?.contactsTop)};
    if(['classic','waterdrop'].includes(input?.skin?.id))output.skin={id:input.skin.id,waterdropActivated:input.skin.waterdropActivated===true};
    if(input?.mediaThumbnails===true)output.mediaThumbnails=true;
    output.contacts = (Array.isArray(input?.contacts) ? input.contacts : []).slice(0, 200)
      .filter(contact => typeof contact?.roleId === 'string' && contact.roleId.length <= 200)
      .map(contact => ({roleId:contact.roleId, name:text(contact.name, 120)}));
    const stack = (Array.isArray(input?.stack) ? input.stack : []).slice(-12).filter(page => pageNames.has(page?.name)).map(cleanPage);
    for(const page of stack){const previous=output.stack[output.stack.length-1];if(!previous||pageKey(previous)!==pageKey(page))output.stack.push(page);}
    while(output.stack.length&&pageKey(output.stack[output.stack.length-1])===pageKey(output.route))output.stack.pop();
    for (const draft of (Array.isArray(input?.drafts) ? input.drafts : []).slice(-200)) {
      if (typeof draft?.roleId !== 'string' || draft.roleId.length > 200) continue;
      const value = text(draft.text, 20000);
      const quote = text(draft.quote, 200);
      if (value || quote) output.drafts.push({roleId:draft.roleId, text:value, quote,
        selection:{start:Math.min(value.length,number(draft.selection?.start)),end:Math.min(value.length,number(draft.selection?.end))},
        scroll:{input:number(draft.scroll?.input),emoji:number(draft.scroll?.emoji)}});
    }
    let messageBudget = 600000;
    for (const chat of (Array.isArray(input?.chats) ? input.chats : []).slice(-50)) {
      if (typeof chat?.roleId !== 'string' || chat.roleId.length > 200) continue;
      output.chats.push({roleId:chat.roleId, name:text(chat.name, 120), top:number(chat.top), bottom:chat.bottom === true,
        anchor:text(chat.anchor, 200), afterAnchor:text(chat.afterAnchor, 200), offset:Number.isFinite(chat.offset) ? chat.offset : 0,
        limit:Number.isSafeInteger(chat.limit) ? Math.min(10000, Math.max(120, chat.limit)) : 120,
        endId:text(chat.endId, 200), messages:(Array.isArray(chat.messages) ? chat.messages : []).slice(-100)
          .filter(message => typeof message?.id === 'string' && typeof message.content === 'string')
          .map(message => {
            const content = message.content.length <= Math.min(20000, messageBudget) ? message.content : '这条消息请联网后查看';
            messageBudget -= content.length;
            return {id:message.id.slice(0, 200), sender:message.sender === 'user' ? 'user' : 'assistant', content};
          })});
    }
    return output;
  }
  function readCache() {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    try {
      const cache = JSON.parse(raw);
      if (cache.version !== 1 || !/^[a-f0-9]{64}$/.test(cache.scope) || !Number.isFinite(cache.at) || cache.at > Date.now() + 60000) {
        localStorage.removeItem(storageKey); return null;
      }
      const result = {...cleanCheckpoint(cache), version:1, scope:cache.scope, at:cache.at};
      if (Date.now() - cache.at > maxAge) { result.chats = []; result.contacts = []; }
      return result;
    } catch (error) {
      console.warn('App 文字恢复副本已损坏，已清理。', error);
      localStorage.removeItem(storageKey); return null;
    }
  }
  function forgetDeviceCache({preserveCache=false}={}) {
    const previousScope = scope;
    generation++; clearTimeout(saveTimer); if(idleSave){if(window.cancelIdleCallback)window.cancelIdleCallback(idleSave);else clearTimeout(idleSave);idleSave=0;} endGesture(); window.PipiChatNotice.clear();
    window.PipiViewStack?.active()?.reset(); pickedPhoto = null; saved = null; scope = ''; restored = false; pendingChat = '';notificationCursor=null;lastCursorSent='';lastSavedUiJson='';lastSavedUiScope='';
    if(!preserveCache){
      localStorage.removeItem(storageKey);nativeCommand({action:'clear',...(previousScope?{scope:previousScope}:{})});
      const operation=window.PipiLocalCache?.clear(previousScope || undefined);
      clearing=Promise.all([clearing,operation]).then(()=>true);
      clearing.catch(error=>{console.error('本机副本尚未清理完成',error);adapter?.warn('本机副本已锁定，缓存清理尚未完成；重新打开后会继续清理。');});
    }
    adapter?.clear();
    return clearing;
  }
  let sessionPort=null, sessionReady=false, sessionFallback=0, sessionSequence=0, sessionGeneration=0;
  let notificationCursor=null,lastCursorSent='',notificationCursorSupported=false;
  const pendingSessionEvents=new Map();
  function updateNotificationCursor(at,ids){
    if(!native||adapter?.isSessionConfirmed?.()!==true||!scope||!window.__pipiSessionEvents)return;
    notificationCursor={scope,at,ids};flushNotificationCursor();
  }
  function flushNotificationCursor(force=false){
    if(!notificationCursor||notificationCursor.scope!==scope||adapter?.isSessionConfirmed?.()!==true||!sessionPort||!sessionReady||!notificationCursorSupported)return;
    const signature=JSON.stringify(notificationCursor);if(!force&&signature===lastCursorSent)return;
    const command={action:'notification-cursor',...notificationCursor,ids:notificationCursor.ids.slice(-6),requestId:'s'+(++sessionSequence)};
    let value=JSON.stringify(command);
    while(new TextEncoder().encode(value).length>512&&command.ids.length){command.ids.shift();value=JSON.stringify(command);}
    sessionPort.postMessage(value);lastCursorSent=signature;
  }
  function sessionAccepted(value) { return value==='ok'||value==='queued'; }
  function settleSessionEvent(id,result) {
    if(!sessionAccepted(result))return;
    for(const [action,pending] of pendingSessionEvents)if(pending.id===id){pendingSessionEvents.delete(action);break;}
    if(!pendingSessionEvents.size){clearTimeout(sessionFallback);sessionFallback=0;}
  }
  function scheduleSessionFallback(token) {
    if(sessionFallback||!pendingSessionEvents.size)return;
    const generation=sessionGeneration;
    sessionFallback=setTimeout(()=>{
      sessionFallback=0;
      for(const pending of [...pendingSessionEvents.values()]){
        if(generation!==sessionGeneration)return;
        const result=window.prompt('pipi-session:'+token,pending.value);
        if(generation!==sessionGeneration)return;
        settleSessionEvent(pending.id,result);
        if(!sessionAccepted(result))console.error('本机离线身份握手未被确认',result);
      }
    },500);
  }
  window.addEventListener('message',event=>{
    const token=document.querySelector('meta[name="pipi-recording"]')?.content;
    if(!native||!window.__pipiSessionEvents||!token||event.data!=='pipi-session-port:'+token||!event.ports?.[0])return;
    window.PipiNativeHost?.disconnectAndroidSession();
    if(sessionPort)sessionPort.close();
    const port=sessionPort=event.ports[0],readyId='s'+(++sessionSequence),generation=sessionGeneration;
    sessionReady=false;notificationCursorSupported=false;lastCursorSent='';
    port.onmessage=reply=>{
      if(sessionPort!==port||generation!==sessionGeneration)return;
      let receipt;try{receipt=JSON.parse(reply.data);}catch(error){console.error('本机会话回执格式错误',error);return;}
      if(receipt?.event==='notification-cursor-ready'){flushNotificationCursor(true);return;}
      if(receipt?.event||String(receipt?.requestId||'').startsWith('n')){window.PipiNativeHost?.receiveAndroidEvent(receipt);return;}
      if(receipt.requestId===readyId&&sessionAccepted(receipt.result)){
        if(sessionReady)return;
        sessionReady=true;notificationCursorSupported=receipt.notificationCursor===true;
        window.PipiNativeHost?.connectAndroidSession(command=>{if(sessionPort!==port||!sessionReady)return false;port.postMessage(JSON.stringify(command));return true;});
        for(const pending of [...pendingSessionEvents.values()])port.postMessage(pending.value);
        flushNotificationCursor(true);
      }else settleSessionEvent(receipt.requestId,receipt.result);
    };
    port.onmessageerror=()=>{if(sessionPort!==port)return;port.close();sessionPort=null;sessionReady=false;notificationCursorSupported=false;window.PipiNativeHost?.disconnectAndroidSession();scheduleSessionFallback(token);};
    port.start?.();
    port.postMessage(JSON.stringify({action:'ready',requestId:readyId}));
    scheduleSessionFallback(token);
  });
  function nativeCommand(command) {
    if (!native || !window.__pipiSessionResume) return;
    const token = document.querySelector('meta[name="pipi-recording"]')?.content;
    if(!token)return;
    const value=JSON.stringify(command);
    if(command.action==='clear'){
      window.PipiNativeHost?.disconnectAndroidSession();
      sessionGeneration++;sessionReady=false;notificationCursorSupported=false;clearTimeout(sessionFallback);sessionFallback=0;pendingSessionEvents.clear();
      if(sessionPort){sessionPort.close();sessionPort=null;}
    }else if(window.__pipiSessionEvents){
      const id='s'+(++sessionSequence),pending={id,value:JSON.stringify({...command,requestId:id})};
      pendingSessionEvents.set(command.action,pending);
      if(sessionPort&&sessionReady)sessionPort.postMessage(pending.value);
      scheduleSessionFallback(token);
      return;
    }
    window.prompt('pipi-session:' + token,value);
  }
  let lastSavedUiJson = '', lastSavedUiScope = '', uiWritesInFlight = 0;
  function hydrate(value, ui) {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false;
    if (scope && scope !== value) { generation++; saved = null; restored = false; lastSavedUiJson = ''; lastSavedUiScope = ''; adapter?.clear(); }
    scope = value; saved = ui ? cleanCheckpoint(ui) : null; uiSaved = Boolean(ui);
    if (saved) {
      const normalized = {...saved, chats:saved.chats.map(({messages,...chat})=>chat)};
      delete normalized.contacts; delete normalized.version; delete normalized.scope; delete normalized.at;
      lastSavedUiJson = JSON.stringify(normalized); lastSavedUiScope = value;
    } else { lastSavedUiJson = ''; lastSavedUiScope = ''; }
    return true;
  }
  function beginSession(value, {cached=false}={}) {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) { forgetDeviceCache(); return; }
    const cache = legacyRead ? null : readCache(); legacyRead = true;
    if (scope && scope !== value) clearSession();
    if(cache&&cache.scope!==value)localStorage.removeItem(storageKey);
    scope = value; if (!saved && cache?.scope === value) saved = cache;
    if(!cached)nativeCommand({action:'begin', scope});
  }
  function clearSession(options) {
    const requestedChat = pendingChat,completion=forgetDeviceCache(options); pendingChat = requestedChat;return completion;
  }
  function checkpoint(scheduleIdle = true) {
    clearTimeout(saveTimer);
    if (!scope || !adapter?.ready()) return;
    saved = {version:1, scope, at:Date.now(), ...cleanCheckpoint(adapter.capture(saved))};
    if(scheduleIdle&&!idleSave)idleSave=window.requestIdleCallback?window.requestIdleCallback(()=>{idleSave=0;void persistSaved();},{timeout:1500}):setTimeout(()=>{idleSave=0;void persistSaved();},0);
  }
  async function persistSaved() {
    const captured = saved, originalScope = scope, originalGeneration = generation;
    if(!captured || !originalScope || !window.PipiLocalCache) return false;
    // Message pages and cursor are stored together by StateSync. UI storage only
    // contains drafts and reading positions; it never duplicates message bodies.
    const ui = {...captured, chats:captured.chats.map(({messages,...chat})=>chat)};
    delete ui.contacts; delete ui.version; delete ui.scope; delete ui.at;
    const signature = JSON.stringify(ui);
    if (uiWritesInFlight === 0 && signature === lastSavedUiJson && originalScope === lastSavedUiScope) {
      if (captured === saved) { uiSaved = true; window.dispatchEvent(new CustomEvent('pipi-ui-saved', {detail:{scope}})); }
      return true;
    }
    uiWritesInFlight++;
    try {
      if(await window.PipiLocalCache.saveUi(originalScope,ui)===false)throw new Error('当前浏览器未启用本机离线存储');
      if(originalGeneration!==generation||originalScope!==scope)return false;
      lastSavedUiJson = signature; lastSavedUiScope = originalScope;
      localStorage.removeItem(storageKey);
      if(captured===saved){uiSaved=true;window.dispatchEvent(new CustomEvent('pipi-ui-saved',{detail:{scope}}));}
      return true;
    }
    catch (error) {
      console.error('本机草稿保存失败', error);
      if (!storageWarned) { storageWarned = true; adapter.warn('本机草稿未能保存，关闭页面前请保留文字。'); }
      return false;
    }
    finally {
      uiWritesInFlight = Math.max(0, uiWritesInFlight - 1);
    }
  }
  async function flush() {
    if (idleSave) { if (window.cancelIdleCallback) window.cancelIdleCallback(idleSave); else clearTimeout(idleSave); idleSave = 0; }
    checkpoint(false);
    return persistSaved();
  }
  function setFeedHealthy(connected) {
    feedHealthy = connected === true;
    if(scope)nativeCommand({action:'health',scope,connected:feedHealthy&&!document.hidden});
  }
  function scheduleCheckpoint() {
    const wasSaved=uiSaved;uiSaved=false;
    if(wasSaved)window.dispatchEvent(new CustomEvent('pipi-ui-dirty',{detail:{scope}}));
    clearTimeout(saveTimer); saveTimer = setTimeout(checkpoint, 220);
  }
  function updateReadings(readings,delta){
    if(!delta||!readings.size)return;
    const deleted=new Set(delta.deletedIds),updated=new Map((delta.upserts||[]).map(m=>[m.id,m]));
    if(!delta.reset&&!deleted.size&&!updated.size)return;
    for(const [roleId,chat] of readings){
      if(!delta.reset&&!chat.messages.some(m=>deleted.has(m.id)||updated.has(m.id)))continue;
      const messages=[];
      for(const old of chat.messages){
        if(deleted.has(old.id))continue;
        const m=updated.get(old.id);
        if(m){if(m.type==='text'&&['user','assistant'].includes(m.sender))messages.push({id:m.id,sender:m.sender,content:m.content});}
        else if(!delta.reset)messages.push(old);
      }
      readings.set(roleId,{...chat,messages});
    }
    scheduleCheckpoint();
  }
  function restore() {
    if (restored || !scope) return null;
    restored = true; return saved ? cleanCheckpoint(saved) : null;
  }
  function leaving() { checkpoint(); }
  function endGesture() { window.PipiViewStack?.active()?.back('cancel'); }
  function back(stage, progress = 0, edge = 'left') {
    return window.PipiViewStack?.active()?.back(stage, progress, edge) === true;
  }
  function openChat(roleId) {
    if (typeof roleId !== 'string' || !roleId || roleId.length > 200) return false;
    if (!adapter?.ready()) { pendingChat = roleId; return false; }
    const opened = adapter.openChat(roleId, {cold:!restored});
    if (opened) window.PipiChatNotice.dismiss();
    return opened;
  }
  function pickerTarget() {
    const input = document.querySelector('input[data-android-chat-photo]'), roleId = input?.dataset.androidChatPhoto;
    if (!roleId || !scope || !adapter?.visibleChat(roleId)) return null;
    checkpoint();
    return {scope,roleId};
  }
  async function finishPickedPhoto() {
    if (!pickedPhoto || !restored || adapter?.isReadOnly?.() || !adapter?.ready()) return;
    const photo = pickedPhoto;
    pickedPhoto = null;
    const stillHere = () => scope === photo.scope && adapter.visibleChat(photo.roleId);
    try {
      if (!stillHere()) throw new Error('已离开原聊天，照片没有发送');
      const response = await fetch(photo.path,{cache:'no-store'});
      if (!response.ok) throw new Error('所选照片已失效，请重新选择');
      const blob = await response.blob();
      if (!stillHere()) throw new Error('已离开原聊天，照片没有发送');
      await adapter.restorePickedFile(blob);
    } catch (error) { adapter.warn(error.message); }
  }
  function receivePickedPhoto(originalScope,roleId,path) {
    if (!/^\/__android\/picked-photo\/[a-f0-9-]{36}\.photo$/.test(path) || !/^[a-f0-9]{64}$/.test(originalScope)
        || typeof roleId !== 'string' || !roleId || roleId.length > 200) return false;
    pickedPhoto = {scope:originalScope,roleId,path};
    void finishPickedPhoto();
    return true;
  }
  function ready() {
    if (pendingChat) { const roleId = pendingChat; pendingChat = ''; adapter.openChat(roleId, {cold:true}); }
    restored = true;
    void finishPickedPhoto();
    scheduleCheckpoint();
  }
  function navigated() {
    window.PipiChatNotice.navigated();
    scheduleCheckpoint();
  }
  function showOffline(reason = '', connecting = false) {
    return adapter?.showOffline?.(reason,connecting) === true;
  }
  document.addEventListener('input', scheduleCheckpoint, true);
  document.addEventListener('scroll', scheduleCheckpoint, {capture:true, passive:true});
  document.addEventListener('visibilitychange', () => { setFeedHealthy(feedHealthy); if (document.hidden) { void flush(); endGesture(); } });
  window.addEventListener('pagehide', () => { setFeedHealthy(false); void flush(); });
  window.addEventListener('pipi-cache-saved', event => { if(scope&&event.detail?.scope===scope)nativeCommand({action:'snapshot',scope}); });
  const pageState = Object.freeze({back, checkpoint, flush, updateNotificationCursor, verifyNativeProtocol:()=>nativeCommand({action:'verify'}), clearPending:()=>Promise.all([clearing,window.PipiLocalCache?.whenCleared?.()]).then(()=>true), schedule:scheduleCheckpoint, uiSaved:()=>uiSaved, hydrate, setFeedHealthy, updateReadings, pickerTarget, receivePickedPhoto, openChat, forgetDeviceCache, clearSession, beginSession, restore, leaving, ready, navigated, observeState:window.PipiChatNotice.observeState, showOffline, connect(value) { adapter = value; window.PipiChatNotice.connect(value); }});
  window.PipiPageState = pageState;
  if(native)window.PipiAndroidPage = pageState;
})();
