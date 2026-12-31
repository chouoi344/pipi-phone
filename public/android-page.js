// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Foreground notices share the existing authenticated state feed in web and App.
(() => {
  const isNativeAndroid=/\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  const preferenceKey='pipi.web-notify.v1',lastNotificationKey='pipi.web-notify.last';
  const webPushKey='pipi.web-push.v1',deviceIdKey='pipi.device-id.v1',iosInstallDismissedKey='pipi.ios-a2hs-dismissed.v1';
  let adapter, notification, noticeTimer, latestAt = 0, seeded = false;
  let webGeneration=0,lastSyncedWebPushKey='',persistGranted=false,persistInFlight=false,iosInstallDismissedMem=false,iosInstallGuideHandler=null;
  let tabId='';
  let sessionGen=0,permissionEpoch=0,pushEpoch=0,pushChain=Promise.resolve();
  let policyKey='';
  let checkedEndpoint='',checkedAt=0,visibilityTimer;
  const seen = new Set(),backgroundCurrentMessages=new Map();
  const portraitBlocked=()=>document.documentElement?.dataset?.pipiPortraitRequired==='true';
  const backgrounded=()=>Boolean(document.hidden||portraitBlocked()||(typeof document.hasFocus==='function'&&!document.hasFocus()));
  const isIosDevice=()=>!isNativeAndroid&&(/iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&Number(navigator.maxTouchPoints)>1));
  const isIosStandalone=()=>!isNativeAndroid&&(navigator.standalone===true||(typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches&&isIosDevice()));
  const isIosSafari=()=>isIosDevice()&&!isIosStandalone();
  function randomId(prefix,size){
    const bytes=new Uint8Array(size);
    if(window.crypto?.getRandomValues)window.crypto.getRandomValues(bytes);
    else for(let i=0;i<bytes.length;i++)bytes[i]=Math.floor(Math.random()*256);
    return prefix+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  }
  let transientDeviceId;
  function ensureDeviceId({persist=true}={}){
    if(isNativeAndroid&&/^dev_[a-f0-9]{32}$/.test(window.__pipiDeviceId)){
      if(persist)try{localStorage.setItem(deviceIdKey,window.__pipiDeviceId);}catch{}
      return window.__pipiDeviceId;
    }
    try{
      const saved=localStorage.getItem(deviceIdKey);
      if(saved&&/^[-_A-Za-z0-9]{4,100}$/.test(saved))return saved;
    }catch{}
    transientDeviceId=transientDeviceId??randomId('dev_',16);
    const id=transientDeviceId;
    if(persist)try{localStorage.setItem(deviceIdKey,id);}catch{}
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
    localStorage.setItem(webPushKey,JSON.stringify(value));
  }
  function pushTimeout(task){
    if(typeof setTimeout!=='function')return task;
    let timer;
    return Promise.race([task,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('浏览器没有响应，请重新打开页面后再试')),8000);
    })]).finally(()=>clearTimeout(timer));
  }
  function privacyKey(prefs){
    return [adapter?.sessionScope?.()||'',prefs.preview,prefs.showName].join('|');
  }
  // Reduce locally before the network round trip. Expand only after the
  // server confirms both flags. A delayed response cannot re-enable details.
  async function sendPrivacy(prefs,current){
    const worker=navigator.serviceWorker;
    if(!worker||!current())return;
    const scope=adapter?.sessionScope?.()||'',key=privacyKey(prefs);
    if(policyKey===key)return;
    const active=worker.controller||((await pushTimeout(worker.ready))?.active);
    if(!current()||!active?.postMessage)return;
    const message={type:'pipi-notification-privacy',preview:prefs.preview,showName:prefs.showName,scope,deviceId:ensureDeviceId()};
    if(typeof MessageChannel==='undefined'){active.postMessage(message);return;}
    const channel=new MessageChannel();
    try{
      const acknowledged=new Promise(resolve=>{channel.port1.onmessage=event=>resolve(event.data===true);});
      active.postMessage(message,[channel.port2]);
      if(!await pushTimeout(acknowledged))throw Error('本机未能保存通知设置');
      if(current())policyKey=key;
    }finally{channel.port1.close();}
  }
  function webPushPreferences(){
    if(isNativeAndroid)return {enabled:false,supported:false,secure:false,https:false,permission:'unavailable',iosStandalone:false,iosSafari:false,iosOtherBrowser:false,showSection:false};
    const iosStandalone=isIosStandalone();
    const iosSafari=isIosSafari();
    const secure=window.isSecureContext===true;
    const supported=Boolean(secure&&typeof window.Notification==='function'&&'serviceWorker' in navigator&&'PushManager' in window);
    const permission=typeof window.Notification==='function'?window.Notification.permission:'unavailable';
    const saved=readSavedWebPush();
    return {
      enabled:saved?.enabled===true&&permission==='granted',
      wanted:saved?.enabled===true,
      privacyPending:saved?.privacyPending===true,
      stopPending:saved?.stopPending===true,
      supported,
      secure,
      https:window.location?.protocol==='https:',
      permission,
      iosStandalone,
      iosSafari,
      iosOtherBrowser:iosSafari&&/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(navigator.userAgent),
      showSection:iosStandalone||iosSafari||supported,
    };
  }
  function sessionReadyForPush(){
    return Boolean(!adapter?.isLocalMode?.()&&(adapter?.isSessionWritable?adapter.isSessionWritable():adapter?.isSessionConfirmed?.()));
  }
  function reportVisibility(hidden,{closed=false}={}){
    hidden=hidden||portraitBlocked();
    if(visibilityTimer){clearTimeout(visibilityTimer);visibilityTimer=null;}
    if(!sessionReadyForPush())return;
    if(!tabId)tabId=randomId('tab_',12);
    if(!hidden&&!closed&&typeof window.setTimeout==='function'){
      visibilityTimer=window.setTimeout(()=>reportVisibility(backgrounded()),30000);
    }
    const focusOnly=hidden&&!closed&&!document.hidden;
    const payload=JSON.stringify({deviceId:ensureDeviceId({persist:!isNativeAndroid}),tabId,hidden:Boolean(hidden),closed:Boolean(closed),...(focusOnly?{focusOnly:true}:{})});
    try{
      if(hidden&&typeof navigator.sendBeacon==='function'){
        if(navigator.sendBeacon('/api/push/visibility',new Blob([payload],{type:'text/plain;charset=UTF-8'})))return;
      }
      if(typeof fetch==='function')fetch('/api/push/visibility',{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json'},body:payload}).catch(()=>{});
    }catch{}
  }
  async function subscribeWebPushServer(subscription,{preview,showName}){
    if(!adapter?.api)throw new Error('当前无法连接服务器');
    const json=subscription.toJSON?subscription.toJSON():subscription;
    if(!json?.endpoint||!json?.keys?.p256dh||!json?.keys?.auth)throw new Error('浏览器未返回完整推送订阅信息');
    const response=await adapter.api('/api/push/subscribe',{
      deviceId:ensureDeviceId(),
      preview,showName,
      subscription:{endpoint:json.endpoint,keys:{p256dh:json.keys.p256dh,auth:json.keys.auth}},
    });
    if(response?.subscribed!==true||response.preview!==preview||response.showName!==showName)
      throw Error('服务器未确认通知内容设置，请稍后重试');
    return json.endpoint;
  }
  function enqueuePushOp(fn){
    const next=pushChain.then(fn,fn);
    pushChain=next.catch(()=>{});
    return next;
  }
  async function ensureBrowserPushSubscription(current,verify=false){
    const reg=await pushTimeout(navigator.serviceWorker.ready);
    if(!current())return null;
    const sub=await pushTimeout(reg.pushManager.getSubscription());
    if(!current())return null;
    // Validate an existing browser registration at most once per minute while
    // active. A reinstalled server or an expired endpoint needs a new binding.
    if(sub&&!verify&&sub.endpoint===checkedEndpoint&&Date.now()-checkedAt<60000)return sub;
    const saved=readSavedWebPush();
    const device=ensureDeviceId();
    const vapid=await pushTimeout(adapter.api('/api/push/vapid?deviceId='+encodeURIComponent(device)));
    if(!current())return null;
    if(!vapid?.publicKey)throw new Error('服务器未返回推送公钥');
    const applicationServerKey=base64UrlToUint8Array(vapid.publicKey);
    if(sub){
      const key=sub.options?.applicationServerKey;
      const bytes=key&&new Uint8Array(key);
      const changed=bytes&&(bytes.length!==applicationServerKey.length||bytes.some((b,i)=>b!==applicationServerKey[i]));
      const expired=sub.expirationTime!=null&&sub.expirationTime<=Date.now();
      const missing=vapid.subscribed===false&&saved?.enabled&&saved.endpoint===sub.endpoint;
      if(!changed&&!expired&&!missing){
        checkedEndpoint=sub.endpoint;checkedAt=Date.now();
        return sub;
      }
      if(!await pushTimeout(sub.unsubscribe()))throw Error('旧推送订阅未能更换，请关闭后重新开启');
      if(!current())return null;
      lastSyncedWebPushKey='';checkedEndpoint='';
    }
    const fresh=await pushTimeout(reg.pushManager.subscribe({
      userVisibleOnly:true,
      applicationServerKey,
    }));
    if(current()){checkedEndpoint=fresh.endpoint;checkedAt=Date.now();}
    return fresh;
  }
  async function setWebPushEnabled(enabled){
    if(isNativeAndroid)return webPushPreferences();
    const preferences=webPushPreferences();
    if(!enabled){
      const gen=sessionGen;
      const epoch=++pushEpoch;
      const current=()=>gen===sessionGen&&epoch===pushEpoch;
      policyKey='';
      const hidden=sendPrivacy({preview:false,showName:false},current).catch(()=>{});
      saveWebPush({enabled:false,stopPending:true});
      lastSyncedWebPushKey='';checkedEndpoint='';
      return enqueuePushOp(async()=>{
        if(!current())return webPushPreferences();
        let localOff=false,serverOff=false;
        try{
          const worker=navigator.serviceWorker;
          const reg=await pushTimeout(typeof worker?.getRegistration==='function'?worker.getRegistration():worker?.ready);
          if(current()){
            const sub=await pushTimeout(reg?.pushManager?.getSubscription?.());
            if(current())localOff=!sub||await pushTimeout(sub.unsubscribe())===true;
          }
        }catch(error){console.warn('浏览器推送订阅未能关闭',error);}
        try{
          if(current()&&adapter?.api){await adapter.api('/api/push/unsubscribe',{deviceId:ensureDeviceId()});serverOff=true;}
        }catch(error){console.warn('服务器推送订阅未能关闭',error);}
        await hidden;
        if(current()){
          if(!localOff&&!serverOff)throw Error('未能确认关闭，仍可能收到通知，请重试');
          saveWebPush({enabled:false});
        }
        return webPushPreferences();
      });
    }
    if(!preferences.supported)throw new Error(preferences.iosStandalone?'当前系统不支持锁屏通知，需要 iOS 16.4 或更新版本。':'当前浏览器不支持后台推送通知。');
    const epoch=++pushEpoch;
    const current=()=>epoch===pushEpoch;
    // Request permission before leaving the user's click. A later off action invalidates this intent.
    const permission=preferences.permission==='default'?await window.Notification.requestPermission():preferences.permission;
    if(!current())return webPushPreferences();
    if(permission!=='granted'){
      saveWebPush({enabled:false});
      return webPushPreferences();
    }
    return enqueuePushOp(async()=>{
      if(!current())return webPushPreferences();
      try{
        const sub=await ensureBrowserPushSubscription(current,true);
        if(!current())return webPushPreferences();
        await sendPrivacy({preview:false,showName:false},current);
        if(!current())return webPushPreferences();
        // The user may hide previews while the first registration is in flight.
        // Keep the worker private until the server confirms the latest choice.
        let prefs,endpoint;
        do{
          prefs=webPreferences();
          endpoint=await subscribeWebPushServer(sub,prefs);
          if(!current())return webPushPreferences();
          if(privacyKey(prefs)===privacyKey(webPreferences()))await sendPrivacy(prefs,current);
        }while(current()&&privacyKey(prefs)!==privacyKey(webPreferences()));
        if(current()){
          if(localStorage.getItem(preferenceKey)==null)
            localStorage.setItem(preferenceKey,JSON.stringify({enabled:false,preview:prefs.preview,showName:prefs.showName}));
          saveWebPush({enabled:true,endpoint});
          lastSyncedWebPushKey=endpoint+'|'+privacyKey(prefs);
          requestPersistentStorage();
        }
        return webPushPreferences();
      }catch(error){
        if(!current())return webPushPreferences();
        saveWebPush({enabled:false,stopPending:true});
        throw new Error('锁屏通知开启失败，请稍后再试');
      }
    });
  }
  async function syncWebPush({force=false,strict=false,expectedEpoch=pushEpoch,restriction}={}){
    const current=()=>expectedEpoch===pushEpoch&&webPushPreferences().wanted;
    if(isNativeAndroid||!sessionReadyForPush()||!current()){
      if(strict)throw new Error('当前无法同步锁屏通知设置，请确认通知已开启后重试');
      return;
    }
    return enqueuePushOp(async()=>{
      if(!current()||!sessionReadyForPush()){
        if(strict)throw new Error('锁屏通知设置已更改，请再试一次');
        return;
      }
      const push=webPushPreferences();
      if(!push.supported||push.permission!=='granted'){
        if(strict)throw new Error('浏览器通知权限不可用，请重新开启锁屏通知');
        return;
      }
      const prefs=webPreferences();
      try{
        const sub=await ensureBrowserPushSubscription(current,force);
        if(!current()||!sessionReadyForPush()){
          if(strict)throw new Error('锁屏通知设置已更改，请再试一次');
          return;
        }
        const saved=readSavedWebPush();
        const endpoint=sub?.endpoint||'';
        const syncKey=endpoint+'|'+privacyKey(prefs);
        if(!force&&endpoint&&saved?.endpoint===endpoint&&lastSyncedWebPushKey===syncKey&&!saved.privacyPending){
          await sendPrivacy(prefs,current);
          return;
        }
        if(restriction)await restriction;
        else if(saved?.privacyPending||!prefs.preview&&!prefs.showName)await sendPrivacy({preview:false,showName:false},current);
        if(!current())return;
        await subscribeWebPushServer(sub,prefs);
        await sendPrivacy(prefs,current);
        if(current()){
          saveWebPush({enabled:true,endpoint});
          lastSyncedWebPushKey=syncKey;
        }
      }catch(error){
        if(current()&&readSavedWebPush()?.enabled) {
          try{saveWebPush({...readSavedWebPush(),privacyPending:true});}catch{}
        }
        if(strict)throw error;
        console.warn('后台推送订阅自动同步失败',error);
      }
    });
  }
  function countVisibleUnread(state){
    if(!Array.isArray(state?.roles))return 0;
    return state.roles.reduce((count,item)=>count+(
      !item.deleted&&!item.muted&&!item.manualUnread&&!item.permissions?.blocked&&Number.isSafeInteger(item.unread)&&item.unread>0?item.unread:0
    ),0);
  }
  let lastAppBadge=-1,pendingBadge=null,badgeOpSeq=0,badgeChain=Promise.resolve();
  function setBadge(count,clearDelivered=false){
    if(isNativeAndroid||(!clearDelivered&&(pendingBadge===count||pendingBadge===null&&lastAppBadge===count)))return;
    const method=count>0?'setAppBadge':'clearAppBadge';
    if(typeof navigator[method]!=='function')return;
    const op=++badgeOpSeq,gen=sessionGen;
    const current=()=>op===badgeOpSeq&&gen===sessionGen;
    pendingBadge=count;
    badgeChain=badgeChain.then(async()=>{
      if(!clearDelivered&&!current())return;
      try{
        await navigator[method](...(count>0?[count]:[]));
        if(current())lastAppBadge=count;
      }catch{
        if(current())lastAppBadge=-1;
      }finally{
        if(current())pendingBadge=null;
      }
    });
  }
  let lastBadgeSnapshot=null;
  function syncAppBadge(state,force=false){
    if(isNativeAndroid)return;
    const count=countVisibleUnread(state);
    const scope=adapter?.sessionScope?.(),revision=state?.revision;
    if(scope&&Number.isSafeInteger(revision)&&sessionReadyForPush()&&navigator.serviceWorker?.controller){
      if(lastBadgeSnapshot?.scope===scope&&lastBadgeSnapshot.revision>revision)return;
      if(!force&&lastBadgeSnapshot?.scope===scope&&lastBadgeSnapshot.revision===revision&&lastBadgeSnapshot.count===count)return;
      const unread=state.roles.filter(role=>!role.deleted&&!role.muted&&!role.manualUnread&&!role.permissions?.blocked&&role.unread>0).map(role=>role.id);
      lastBadgeSnapshot={type:'pipi-badge',scope,revision,count,unread};
      postNoticeCommand(lastBadgeSnapshot);
    }else if(!scope||sessionReadyForPush()){
      setBadge(count,force);
    }
  }
  function postNoticeCommand(message){
    if(isNativeAndroid)return;
    const worker=navigator.serviceWorker,gen=sessionGen;
    if(worker?.controller?.postMessage){
      try{worker.controller.postMessage(message);return;}catch{}
    }
    if(worker?.ready)void worker.ready.then(reg=>{
      if(gen===sessionGen)reg.active?.postMessage(message);
    }).catch(()=>{});
  }
  // Browsers without a service worker expose only the original Notification
  // handles. Keep one per conversation so read/privacy changes can retire it.
  const desktopCards=new Map(),pendingWeb=new Map();
  function closeDesktop(roleId){
    const card=desktopCards.get(roleId);
    desktopCards.delete(roleId);
    try{card?.close();}catch{}
  }
  function closeDesktopCards(){
    for(const id of desktopCards.keys())closeDesktop(id);
  }
  function clearRoleNotifications(roleId){
    if(roleId){pendingWeb.delete(roleId);closeDesktop(roleId);}
    const revision=adapter?.notificationRevision?.();
    if(roleId)postNoticeCommand({type:'pipi-clear-notifications',roleId,revision});
  }
  async function sendWebPushTest(){
    if(isNativeAndroid)throw new Error('App 内无需使用网页测试通知');
    const push=webPushPreferences();
    if(!push.enabled){
      if(!webPreferences().enabled)throw new Error('请先开启新消息通知');
      const title='屁屁机 · 测试通知',options={body:'收到一条测试通知',icon:'/icons/pipi-192.png',tag:'pipi-push-test'};
      if(navigator.serviceWorker?.controller){
        const registration=await pushTimeout(navigator.serviceWorker.ready);
        if(!webPreferences().enabled)throw new Error('请先开启新消息通知');
        await registration.showNotification(title,options);
      }else new window.Notification(title,options);
      return {sent:true};
    }
    if(!adapter?.api)throw new Error('当前无法连接服务器');
    const epoch=pushEpoch;
    await syncWebPush({force:true,strict:true,expectedEpoch:epoch});
    if(epoch!==pushEpoch||!webPushPreferences().enabled||!sessionReadyForPush())throw new Error('锁屏通知设置已更改，请再试一次');
    return adapter.api('/api/push/test',{deviceId:ensureDeviceId()});
  }
  function webPreferences(){
    if(isNativeAndroid)return {enabled:false,preview:false,permission:'unavailable',supported:false,secure:false};
    const supported=typeof window.Notification==='function',secure=window.isSecureContext===true;
    const permission=supported?window.Notification.permission:'unavailable';
    let saved,fresh=false;
    try{
      const raw=localStorage.getItem(preferenceKey);
      // A push-only installation had private defaults without a desktop key.
      fresh=raw==null&&localStorage.getItem(webPushKey)==null;
      if(raw)saved=JSON.parse(raw);
    }catch(error){console.warn('网页通知偏好无法读取',error);}
    const wanted=saved===true||saved?.enabled===true;
    const preview=fresh||(saved?.preview??saved?.showBody)===true;
    const showName=fresh||saved?.showName===true;
    return {enabled:wanted&&secure&&permission==='granted',wanted,preview,showName,permission,supported,secure};
  }
  async function setWebEnabled(enabled){
    if(isNativeAndroid)return webPreferences();
    const current=webPreferences(),gen=sessionGen,request=++permissionEpoch;
    const permission=enabled&&current.supported&&current.secure&&current.permission==='default'
      ?await window.Notification.requestPermission():current.permission;
    if(gen!==sessionGen||request!==permissionEpoch)return webPreferences();
    if(enabled||current.wanted){
      const {preview,showName}=webPreferences();
      if(!enabled)closeDesktopCards();
      localStorage.setItem(preferenceKey,JSON.stringify({enabled:Boolean(enabled&&current.secure&&permission==='granted'),preview,showName}));
      webGeneration++;
    }
    return webPreferences();
  }
  // Keep the desktop path ready as fallback, but never post twice for a healthy push subscription.
  async function setWebNotifications(enabled){
    if(isNativeAndroid)return webPreferences();
    const push=webPushPreferences();
    if(!enabled){
      ++pushEpoch;
      await setWebEnabled(false);
      postNoticeCommand({type:'pipi-clear-all-notifications'});
      if(push.wanted||push.stopPending||push.supported&&push.permission==='granted')await setWebPushEnabled(false);
    }else{
      const prefs=await setWebEnabled(true);
      if(prefs.enabled&&push.supported){
        try{await setWebPushEnabled(true);}
        catch(error){
          // A failed subscribe may already have reached the server.
          if(webPushPreferences().stopPending)await setWebPushEnabled(false);
          if(push.iosStandalone){await setWebEnabled(false);throw error;}
          throw Error('暂时无法在锁屏时提醒，已改用网页打开时的通知。可在下方重试。');
        }
      }
    }
    return webPreferences();
  }
  function setWebPrivacy(field,enabled){
    const current=webPreferences(),push=webPushPreferences();
    if(isNativeAndroid||!['preview','showName','details'].includes(field))return current;
    if(field!=='details'&&!current.enabled&&!push.enabled)return current;
    const next={enabled:current.wanted,preview:current.preview,showName:current.showName};
    if(field==='details')next.preview=next.showName=enabled===true;
    else next[field]=enabled===true;
    localStorage.setItem(preferenceKey,JSON.stringify(next));webGeneration++;
    if(!enabled)closeDesktopCards();
    if(!push.wanted){
      if(!enabled&&navigator.serviceWorker?.controller){
        const gen=sessionGen;policyKey='';
        void sendPrivacy({preview:false,showName:false},()=>sessionGen===gen).catch(()=>{});
      }
      return webPreferences();
    }
    const epoch=++pushEpoch;
    policyKey='';
    saveWebPush({...readSavedWebPush(),privacyPending:true});
    const restriction=sendPrivacy({preview:false,showName:false},()=>epoch===pushEpoch).catch(()=>{});
    return syncWebPush({force:true,strict:true,expectedEpoch:epoch,restriction}).then(()=>webPreferences());
  }
  function setWebPreview(enabled){
    // Older settings pages expect a synchronous return value.
    const pending=setWebPrivacy('preview',enabled);
    pending?.catch?.(error=>console.warn('通知偏好尚未同步',error));
    return webPreferences();
  }
  function restoreWebTitle(){
    if(isNativeAndroid)return;
    webGeneration++;backgroundCurrentMessages.clear();document.title='屁屁机';
  }
  function messagePreview(message,role){
    let copy=String(message.content||'');
    if(message.sender==='system'&&message.meta?.kind==='pat'){
      const prefix=[role.remark,role.name].filter(Boolean).flatMap(name=>['“'+name+'”',name]).find(name=>copy.startsWith(name+'拍了拍'));
      if(prefix)copy=copy.slice(prefix.length);
    }
    if(message.type==='text'){
      const clean=copy.replace(/\s+/g,' ').trim();
      if(!clean)return '你收到了一条新消息';
      if(clean.length<=100)return clean;
      // Keep surrogate pairs, flags, and joined emoji intact at the boundary.
      let result='',count=0;
      const pieces=typeof Intl?.Segmenter==='function'?new Intl.Segmenter().segment(clean):clean;
      for(const part of pieces){
        if(count++===100)return result+'…';
        result+=part.segment??part;
      }
      return result;
    }
    return message.type==='image'&&message.meta?.stickerId?'[表情]':({sticker:'[表情]',voice:'[语音]',image:'[图片]',transfer:'[转账]',redpacket:'[红包]',forward:'[聊天记录]'})[message.type]||'你收到了一条新消息';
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
  function notifyWeb(message,role,state,count){
    for(const [id,roleId]of backgroundCurrentMessages)if(state.roles.some(item=>item.id===roleId&&item.unread>0))backgroundCurrentMessages.delete(id);
    const unread=state.roles.reduce((count,item)=>count+(item.deleted||item.muted||item.permissions?.blocked?0:Number(item.unread)||0),0);
    document.title='【'+Math.max(1,unread+backgroundCurrentMessages.size)+'条新消息】屁屁机';
    const preferences=webPreferences(),push=webPushPreferences();
    if(push.enabled&&push.supported&&!push.privacyPending)return;
    if(!preferences.enabled||!preferences.supported||!preferences.secure||preferences.permission!=='granted')return;
    const generation=webGeneration,session=sessionGen;
    let waitingForWorker=false;
    const current=()=>{const value=webPreferences();return (!waitingForWorker||pendingWeb.get(role.id)===message.id)&&generation===webGeneration&&session===sessionGen&&backgrounded()&&value.enabled&&value.supported&&value.secure&&value.permission==='granted'?value:null;};
    const title=value=>value.showName?String(role.remark||role.name||'').replace(/\s+/g,' ').trim()||'屁屁机':'屁屁机';
    const avatar=typeof role.avatar==='string'&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp|gif)$/.test(role.avatar)?role.avatar:'';
    const options=value=>({body:value.preview?(count>1?'['+count+'条] ':'')+messagePreview(message,role):'你收到了一条新消息',lang:'zh-CN',icon:value.showName&&value.preview&&avatar||'/icons/pipi-192.png',badge:'/icons/pipi-192.png',tag:'pipi-role-'+role.id,renotify:true,data:{roleId:role.id,messageId:message.id,revision:state.revision,scope:adapter?.sessionScope?.()}});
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
            // Coalesce only after winning the cross-tab claim. Other tabs may own the next message.
            waitingForWorker=true;pendingWeb.set(role.id,message.id);
            const registration=await pushTimeout(navigator.serviceWorker.ready),value=current();
            if(!value)return;
            await registration.showNotification(title(value),options(value));delivered=true;return;
          }catch(error){console.warn('浏览器后台通知失败，尝试桌面弹窗',error);}
        }
        const value=current();if(!value)return;
        const desktop=new window.Notification(title(value),options(value));delivered=true;
        closeDesktop(role.id);
        desktopCards.set(role.id,desktop);
        desktop.onclose=()=>{if(desktopCards.get(role.id)===desktop)desktopCards.delete(role.id);};
        desktop.onclick=()=>{
          if(desktopCards.get(role.id)!==desktop)return;
          if(session===sessionGen)window.PipiPageState.openChat(role.id,adapter.sessionScope?.());
          window.focus();closeDesktop(role.id);
        };
      }finally{
        if(waitingForWorker&&pendingWeb.get(role.id)===message.id)pendingWeb.delete(role.id);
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
    if(isNativeAndroid&&!backgrounded()&&adapter?.isSessionConfirmed?.()===true)window.PipiPageState?.updateNotificationCursor(latestAt,state.messages.filter(message=>message.createdAt===latestAt&&incoming(message)).map(message=>message.id).slice(-6),state.roles);
  }
  function remember(state) { for (const message of state.messages) { latestAt = Math.max(latestAt, message.createdAt); if (incoming(message)) seen.add(message.id); } seeded = true;publishNotificationCursor(state);syncAppBadge(state); }
  // Retain at most one preview per friend while the banner is on screen.
  // A batch can also arrive while the user is pressing the previous banner.
  const bannerEntries = new Map();
  let bannerView;
  function dismiss() {
    clearTimeout(noticeTimer);
    bannerEntries.clear();
    bannerView?.disconnect();
    notification?.remove();
    notification = bannerView = null;
  }
  function pruneBanner(roles, next) {
    if (!bannerEntries.size) return false;
    const delta = next && window.PipiStateSync?.client?.paging?.delta?.(next);
    const removed = new Set(delta?.deletedIds);
    for (const message of delta?.upserts || []) {
      if (!incoming(message)) removed.add(message.id);
    }
    let changed = false;
    for (const [id, item] of bannerEntries) {
      const role = roles ? roles.get(id) : item.role;
      if (!role || !(role.unread > 0) || role.deleted || role.muted || role.permissions?.blocked ||
          adapter.visibleChat(id) || removed.has(item.message.id)) {
        bannerEntries.delete(id);
        changed = true;
      } else {
        if (role.unread !== item.role.unread || role.name !== item.role.name ||
            role.remark !== item.role.remark || role.avatar !== item.role.avatar) changed = true;
        if (role.unread < item.role.unread) item.burst = Math.min(item.burst,role.unread);
        if (role.unread !== item.role.unread) item.count = Math.max(role.unread,item.burst);
        item.role = role;
      }
    }
    return changed;
  }
  function clear({clearDelivered=false}={}) {
    sessionGen++;pushEpoch++;badgeOpSeq++;policyKey='';
    pendingWeb.clear();if(clearDelivered)closeDesktopCards();
    checkedEndpoint='';lastBadgeSnapshot=null;
    if(clearDelivered&&visibilityTimer){clearTimeout(visibilityTimer);visibilityTimer=null;}
    dismiss();seen.clear();latestAt=0;seeded=false;lastSyncedWebPushKey='';lastAppBadge=-1;pendingBadge=null;
    restoreWebTitle();
    if(clearDelivered){
      setBadge(0,true);
      postNoticeCommand({type:'pipi-clear-all-notifications',clearBadge:true});
    }
  }
  function rebase(state) { clear(); remember(state); }
  function observeState(previous, next, candidates = next.messages) {
    // The system owns alerts for other conversations while this single chat is open.
    if (isNativeAndroid && window.__pipiBubbleRole) return;
    if (!previous) { rebase(next); return; }
    if (!seeded) remember(previous);
    const after = latestAt;
    const roles = new Map(next.roles.map(role => [role.id, role]));
    const silent = backgrounded(), batch = new Map();
    for(const id of desktopCards.keys()){
      const r=roles.get(id);
      if(!r||r.deleted||r.muted||r.permissions?.blocked||(!r.unread&&(document.hidden||!adapter.visibleChat(id))))closeDesktop(id);
    }
    if (silent && notification) dismiss();
    let changed = pruneBanner(roles, next);
    for (const candidate of candidates) {
      latestAt = Math.max(latestAt, candidate.createdAt);
      if (!incoming(candidate)) {
        if (bannerEntries.get(candidate.roleId)?.message.id === candidate.id) {
          bannerEntries.delete(candidate.roleId);
          changed = true;
        }
        continue;
      }
      if (seen.has(candidate.id)) continue;
      seen.add(candidate.id);
      const role = roles.get(candidate.roleId);
      if (candidate.createdAt < after || !role || role.muted || role.deleted || role.permissions?.blocked) continue;
      if(silent){
        if(isNativeAndroid||!(role.unread>0||!document.hidden&&adapter.visibleChat(candidate.roleId)))continue;
        if(!(role.unread>0))backgroundCurrentMessages.set(candidate.id,candidate.roleId);
      }else if(!(role.unread>0)||adapter.visibleChat(candidate.roleId))continue;
      const last = batch.get(role.id);
      const message=last&&last.message.createdAt>candidate.createdAt?last.message:candidate;
      batch.set(role.id,{message,count:(last?.count||0)+1});
    }
    publishNotificationCursor(next);
    syncAppBadge(next);
    for (const [id, {message,count}] of batch) {
      const role = roles.get(id);
      if (silent) notifyWeb(message, role, next, count);
      // A paged delta may only contain the last message of a longer burst.
      else {
        const burst = (bannerEntries.get(id)?.burst || 0) + count;
        bannerEntries.set(id, {role,message,burst,count:Math.max(burst,role.unread)});
      }
    }
    if(!silent&&isNativeAndroid&&batch.size&&adapter?.isSessionConfirmed?.()===true){
      window.PipiPageState?.foregroundAlert?.([...batch].map(([roleId,{message}])=>({roleId,id:message.id})));
    }
    if (!silent && (batch.size || changed)) renderBanner();
  }
  function renderBanner() {
    if (!bannerEntries.size) { dismiss(); return; }
    if (!notification) {
      bannerView = createBanner();
      notification = bannerView.button;
      bannerView.update(false);
      document.querySelector('.phone-shell').append(notification);
    } else if (!notification.classList.contains('android-notice-dragging')) bannerView.update(true);
  }
  function createBanner() {
    const element = (tag, className) => {
      const node = document.createElement(tag);
      node.className = className;
      return node;
    };
    const button = element('button','android-chat-notice');
    button.type = 'button';
    const portrait = element('span','android-notice-avatar'), body = element('span','android-notice-body');
    const heading = element('span','android-notice-heading'), title = element('strong','android-notice-name');
    const preview = element('span','android-notice-preview'), time = element('small','android-notice-time');
    const total = element('small','android-notice-total');
    time.textContent = '现在';
    portrait.setAttribute('aria-hidden','true');
    heading.append(title,total,time);
    body.append(heading,preview);
    button.append(portrait,body);
    const view = document.getElementById?.('view');
    const syncTone = () => {
      if (view?.dataset.route === 'chat' && view.dataset.wallpaperTone === 'dark') button.dataset.wallpaperTone = 'dark';
      else delete button.dataset.wallpaperTone;
    };
    const toneObserver = view && typeof MutationObserver !== 'undefined' ? new MutationObserver(syncTone) : null;
    toneObserver?.observe(view,{attributes:true,attributeFilter:['data-route','data-wallpaper-tone']});
    syncTone();
    const previousFocus = document.activeElement;
    const nameOf = role => role.remark || role.name || '好友';
    const motion = () => window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches;
    let pointer = null, tapTarget = null, moved = false, suppressClick = false, leaving = false, displayed = new Map(), pulse;
    let faces = [];
    function paintFace(node, role, size) {
      if (!window.Pipi?.avatar) { node.textContent = Array.from(nameOf(role))[0]; return; }
      node.innerHTML = window.Pipi.avatar(role,size,true);
      const image = node.querySelector('img');
      image?.addEventListener('error',()=>{
        if (node.querySelector('img') === image) node.innerHTML = window.Pipi.avatar({...role,avatar:''},size,true);
      },{once:true});
    }
    function update(again) {
      clearTimeout(noticeTimer);
      if (leaving) { leaving = false; button.classList.remove('android-notice-leaving'); resetDrag(); }
      displayed = new Map(bannerEntries);
      const items = [...displayed.values()], grouped = items.length > 1;
      const {role,message,count} = items[0];
      const nextFaces = items.slice(0,2).map(item=>item.role);
      if (faces.length !== nextFaces.length || nextFaces.some((r,i)=>faces[i].id !== r.id || faces[i].avatar !== r.avatar)) {
        faces = nextFaces;
        if (grouped) {
          portrait.replaceChildren(...faces.map(friend=>{
            const face = element('span','android-notice-face');
            paintFace(face,friend,30);
            return face;
          }));
        } else paintFace(portrait,role,42);
      }
      if (grouped) {
        delete button.dataset.roleId;
        button.dataset.friendCount = String(items.length);
        title.textContent = '新消息提醒';
        total.textContent = '共 ' + items.reduce((sum,item)=>sum+item.count,0) + ' 条';
        preview.textContent = faces.map(nameOf).join('、') + '等 ' + items.length + ' 位好友发来新消息';
        delete preview.dataset.count;
      } else {
        delete button.dataset.friendCount;
        button.dataset.roleId = role.id;
        title.textContent = nameOf(role);
        total.textContent = '';
        preview.textContent = messagePreview(message,role);
        if (count > 1) preview.dataset.count = count+'条';
        else delete preview.dataset.count;
      }
      button.setAttribute('aria-label',grouped ? items.length + ' 位好友有新消息，查看未读聊天' : '打开'+title.textContent+'的聊天');
      if (again && motion()) {
        pulse?.cancel();
        pulse = body.animate?.([{transform:'translateY(1.5px)',opacity:.8},{transform:'translateY(0)',opacity:1}],{duration:180,easing:'ease-out'});
      }
      noticeTimer = setTimeout(dismissButton,5000);
    }
    function dismissButton(animate = true, snapshot = displayed) {
      if (notification !== button || leaving) return;
      // Only dismiss this snapshot. A message received during a press survives.
      for (const [id,item] of snapshot) if (bannerEntries.get(id) === item) bannerEntries.delete(id);
      if (bannerEntries.size) { resetDrag(); update(true); return; }
      if (!animate || !motion()) { dismiss(); return; }
      leaving = true;
      clearTimeout(noticeTimer);
      button.classList.remove('android-notice-dragging');
      button.classList.add('android-notice-leaving');
      // A background tab or reduced-motion change can cancel transitionend.
      noticeTimer = setTimeout(()=>{if (leaving && notification === button) dismiss();},280);
    }
    button.ontransitionend = event => {
      if (leaving && notification === button && event.target === button && event.propertyName === 'opacity') dismiss();
    };
    function resetDrag() {
      button.classList.remove('android-notice-dragging');
      button.style.removeProperty('--android-notice-shift');
      button.style.removeProperty('--notice-alpha');
    }
    button.onpointerdown = event => {
      if (leaving || !event.isPrimary || event.button !== 0) return;
      tapTarget = null;
      button.classList.add('android-notice-landed');
      clearTimeout(noticeTimer); pointer = {id:event.pointerId, x:event.clientX, y:event.clientY}; moved = false; suppressClick = false;
      button.classList.add('android-notice-dragging'); try { button.setPointerCapture(event.pointerId); } catch {}
    };
    button.onpointermove = event => {
      if (pointer?.id !== event.pointerId) return;
      const x = event.clientX - pointer.x, y = event.clientY - pointer.y;
      moved = moved || Math.abs(x) > 8 || Math.abs(y) > 8;
      const shift = Math.abs(y) <= Math.abs(x) ? 0 : y < 0 ? y : 10 * y / (y + 48);
      button.style.setProperty('--android-notice-shift',shift+'px');
      button.style.setProperty('--notice-alpha',String(Math.min(1,Math.max(.32,1+shift/130))));
    };
    button.addEventListener('touchmove', event => {
      if (!pointer) return;
      const touch = event.changedTouches[0], x = touch.clientX - pointer.x, y = touch.clientY - pointer.y;
      // Keep a sideways drag inside the banner too. A browser fling can consume
      // the user's next tap even though this button has no scrollable content.
      if (event.cancelable && Math.max(Math.abs(x), Math.abs(y)) > 8) event.preventDefault();
    }, {passive:false});
    const finish = event => {
      if (pointer?.id !== event.pointerId) return;
      const x = event.clientX - pointer.x, y = event.clientY - pointer.y, cancelled = event.type !== 'pointerup';
      moved = moved || Math.abs(x) > 8 || Math.abs(y) > 8;
      pointer = null; suppressClick = cancelled || moved;
      // A frame can repaint the same button between pointerup and the touch click.
      tapTarget = suppressClick ? null : displayed;
      try { if (button.hasPointerCapture(event.pointerId)) button.releasePointerCapture(event.pointerId); } catch {}
      // Hold the last finger position through release. Do not bounce back
      // before the exit transition or allow the synthetic click through.
      if (!cancelled && moved && y <= -32 && -y > Math.abs(x) * 1.25) {
        requestAnimationFrame(()=>dismissButton());
        return;
      }
      resetDrag();
      if (displayed.size !== bannerEntries.size || [...displayed].some(([id,item])=>bannerEntries.get(id)!==item)) {
        const held = displayed;
        requestAnimationFrame(()=>{ if (notification === button && displayed === held && !pointer) renderBanner(); });
      } else noticeTimer = setTimeout(dismissButton,5000);
    };
    button.onpointerup = finish;
    button.onpointercancel = finish;
    button.onlostpointercapture = event => { if (event.target === button) finish(event); };
    button.onclick = event => {
      if (suppressClick && event?.detail !== 0) { event.preventDefault(); event.stopPropagation(); return; }
      const snapshot = event?.detail && tapTarget ? tapTarget : displayed;
      tapTarget = null;
      if (leaving || notification !== button || ![...snapshot.keys()].some(id=>bannerEntries.has(id))) return;
      const opened = snapshot.size > 1 ? adapter.openUnreadChats?.() : adapter.openChat(snapshot.keys().next().value);
      if (opened) dismissButton(false, snapshot);
    };
    button.onkeydown = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation();
      if (document.activeElement === button && previousFocus?.isConnected) previousFocus.focus({preventScroll:true});
      dismissButton();
    };
    return {button,update,disconnect:()=>toneObserver?.disconnect()};
  }
  document.addEventListener('keydown',event=>{
    if (event.key !== 'Escape' || event.isComposing || !notification || event.target === notification) return;
    if (event.target?.closest?.('input,textarea,select,[contenteditable=true]')) return;
    notification.onkeydown(event);
  },true);
  function navigated(roleId) {
    if (notification && pruneBanner()) renderBanner();
    const activeRoleId = roleId || adapter?.currentChatRoleId?.() || '';
    if (activeRoleId&&adapter?.mayClearNotice?.(activeRoleId)!==false)clearRoleNotifications(activeRoleId);
  }
  function restoreForeground(){
    if(isNativeAndroid||backgrounded())return;
    restoreWebTitle();
    if(!sessionReadyForPush())return;
    if(lastBadgeSnapshot&&lastBadgeSnapshot.scope===adapter?.sessionScope?.())postNoticeCommand(lastBadgeSnapshot);
    else if(window.Pipi?.getState?.())syncAppBadge(window.Pipi.getState(),true);
    const saved=readSavedWebPush();
    if(saved?.stopPending)void setWebPushEnabled(false).catch(()=>{});
    else if(saved?.enabled&&(saved.privacyPending||!checkedEndpoint||Date.now()-checkedAt>=60000))void syncWebPush();
  }
  function visibilityChanged(){
    reportVisibility(backgrounded());
    if (backgrounded()) dismiss();else restoreForeground();
  }
  document.addEventListener('visibilitychange',visibilityChanged);
  window.addEventListener('pipi:portrait-change',visibilityChanged);
  window.addEventListener('pagehide', () => reportVisibility(true,{closed:true}));
  window.addEventListener('pageshow',event=>{if(event.persisted){reportVisibility(backgrounded());restoreForeground();}});
  window.addEventListener('online',restoreForeground);
  window.addEventListener('storage',event=>{
    if(!isNativeAndroid&&event.key===preferenceKey)closeDesktopCards();
    if(!isNativeAndroid&&(event.key===webPushKey||event.key===preferenceKey)){
      permissionEpoch++;pushEpoch++;lastSyncedWebPushKey='';policyKey='';
    }
  });
  window.addEventListener('blur',()=>{dismiss();reportVisibility(true);});
  if(!isNativeAndroid)navigator.serviceWorker?.addEventListener?.('controllerchange',()=>{
    policyKey='';void syncWebPush({force:true});
    if(lastBadgeSnapshot&&sessionReadyForPush())postNoticeCommand(lastBadgeSnapshot);
  });
  window.addEventListener('focus',()=>{reportVisibility(backgrounded());restoreForeground();});
  function requestPersistentStorage(){
    if(isNativeAndroid||persistGranted||persistInFlight)return;
    const standalone=isIosStandalone()||(typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches);
    if(!standalone||typeof navigator.storage?.persist!=='function')return;
    persistInFlight=true;
    void Promise.resolve().then(async()=>{
      try{
        const already=typeof navigator.storage.persisted==='function'?await navigator.storage.persisted():false;
        if(already){persistGranted=true;return;}
        if(await navigator.storage.persist())persistGranted=true;
      }catch{}
      finally{persistInFlight=false;}
    });
  }
  function iosInstallDismissed(){
    if(iosInstallDismissedMem)return true;
    try{return localStorage.getItem(iosInstallDismissedKey)==='1';}catch{return false;}
  }
  function dismissIosInstallBanner(){
    iosInstallDismissedMem=true;
    try{localStorage.setItem(iosInstallDismissedKey,'1');}catch{}
  }
  function syncIosInstallBanner(root,{route,showOffline,sessionConfirmed,isLocalMode,openGuide}={}){
    if(!root||typeof root.querySelector!=='function')return;
    const existing=root.querySelector('.ios-a2hs-banner');
    const push=webPushPreferences();
    let offer=false;
    if(push.iosStandalone&&push.supported&&push.permission==='default'){
      try{offer=!localStorage.getItem('pipi.ios-notice-offered.v1')&&!localStorage.getItem(webPushKey);}catch{}
    }
    const shouldShow=!isNativeAndroid&&!isLocalMode&&sessionConfirmed&&!showOffline&&route?.name==='chats'&&(offer||push.iosSafari&&!iosInstallDismissed());
    if(!shouldShow){existing?.remove();return;}
    iosInstallGuideHandler=typeof openGuide==='function'?openGuide:null;
    const hint=offer?'允许后，锁屏也能收到好友消息。可在「设置 → 消息提醒」中隐藏内容。':push.iosOtherBrowser
      ?'用系统自带 Safari 打开本页，点底部「分享」→「添加到主屏幕」，即可全屏使用并开启锁屏提醒（记录都在服务器不会丢）。'
      :'点底部「分享」→「添加到主屏幕」，像真 App 一样全屏用并开启锁屏提醒。首次从桌面打开需再登录一次，记录都在服务器不会丢。';
    const extra=push.secure?'':'（需使用 HTTPS 网址才支持锁屏提醒）';
    const sig=hint+'|'+extra+'|'+(iosInstallGuideHandler?'1':'0');
    if(existing&&existing._pipiA2hsSig===sig)return;
    let banner=existing;
    if(!banner){
      banner=document.createElement('div');
      banner.className='ios-a2hs-banner';
      banner.setAttribute('role','region');
      banner.setAttribute('aria-label','添加到主屏幕提示');
      const top=root.querySelector(':scope > .topbar');
      if(top)top.after(banner);else root.prepend(banner);
    }
    const body=document.createElement('div');body.className='ios-a2hs-copy';
    const title=document.createElement('strong');title.textContent=offer?'开启锁屏提醒':'添加到主屏幕，像 App 一样使用';
    const desc=document.createElement('span');desc.textContent=hint+extra;
    body.append(title,desc);
    const actions=document.createElement('div');actions.className='ios-a2hs-actions';
    const dismiss=()=>{
      if(offer){try{localStorage.setItem('pipi.ios-notice-offered.v1','1');}catch{}}
      else dismissIosInstallBanner();
      banner.remove();
    };
    if(offer){
      banner.setAttribute('aria-label','开启锁屏提醒');
      const enable=document.createElement('button');enable.type='button';enable.className='ios-a2hs-guide';enable.textContent='开启';
      enable.onclick=async()=>{
        if(enable.disabled)return;
        enable.disabled=true;
        try{
          // iOS requires a direct tap; request permission before any await.
          const prefs=await setWebNotifications(true);
          dismiss();if(!prefs.enabled)iosInstallGuideHandler?.();
        }catch{dismiss();iosInstallGuideHandler?.();}
      };
      actions.append(enable);
    }else if(iosInstallGuideHandler){
      const guideBtn=document.createElement('button');guideBtn.type='button';guideBtn.className='ios-a2hs-guide';guideBtn.textContent='查看步骤';
      guideBtn.onclick=()=>iosInstallGuideHandler?.();
      actions.append(guideBtn);
    }
    const closeBtn=document.createElement('button');closeBtn.type='button';closeBtn.className='ios-a2hs-close';closeBtn.setAttribute('aria-label','关闭添加到主屏幕提示');closeBtn.textContent='×';
    if(offer)closeBtn.setAttribute('aria-label','暂不开启锁屏提醒');
    closeBtn.onclick=dismiss;
    actions.append(closeBtn);
    banner.replaceChildren(body,actions);
    banner._pipiA2hsSig=sig;
  }
  window.PipiChatNotice = Object.freeze({observeState, navigated, clear, rebase, dismiss, webPreferences, setWebNotifications, setWebEnabled, setWebPreview, setWebPrivacy, webPushPreferences, setWebPushEnabled, syncWebPush, sendWebPushTest, syncAppBadge, reportVisibility, requestPersistentStorage, syncIosInstallBanner, deviceId: ensureDeviceId, connect(value) { adapter = Object.assign({}, adapter, value); }});
})();
(() => {
  const native = /\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  const bubbleRole = native && typeof window.__pipiBubbleRole === 'string' ? window.__pipiBubbleRole : '';
  if (native) document.documentElement.dataset.pipiAndroid = 'true';
  const storageKey = 'pipi.android-page.v1', maxAge = 7 * 86400000;
  const pageNames = new Set(['chats', 'chat', 'contacts', 'discover', 'me']);
  let adapter, scope = '', saved = null, restored = false, saveTimer, storageWarned = false;
  let pendingChat = null, pickedPhoto = null, idleSave = 0, generation = 0, feedHealthy = false, legacyRead = false, uiSaved = false;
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
    if(['classic','waterdrop','moon'].includes(input?.skin?.id))output.skin={id:input.skin.id,...(input.skin.id==='moon'&&input.skin.moonActivated===true?{moonActivated:true}:{}),waterdropActivated:input.skin.waterdropActivated===true};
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
    let raw;
    try { raw = localStorage.getItem(storageKey); } catch { return null; }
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
      try { localStorage.removeItem(storageKey); } catch {}
      return null;
    }
  }
  function forgetDeviceCache({preserveCache=false}={}) {
    const previousScope = scope;
    unreadSignature=lastReconciled='';
    generation++; clearTimeout(saveTimer); if(idleSave){if(window.cancelIdleCallback)window.cancelIdleCallback(idleSave);else clearTimeout(idleSave);idleSave=0;} endGesture(); window.PipiChatNotice.clear();
    window.PipiViewStack?.active()?.reset(); pickedPhoto = null; saved = null; scope = ''; restored = false; pendingChat = null;notificationCursor=null;lastCursorSent='';lastSavedUiJson='';lastSavedUiScope='';
    if(!preserveCache){
      try { localStorage.removeItem(storageKey); } catch {}
      nativeCommand({action:'clear',...(previousScope?{scope:previousScope}:{})});
      const operation=window.PipiLocalCache?.clear(previousScope || undefined);
      clearing=Promise.all([clearing,operation]).then(()=>true);
      clearing.catch(error=>{console.error('本机副本尚未清理完成',error);adapter?.warn('本机副本已锁定，缓存清理尚未完成；重新打开后会继续清理。');});
    }
    adapter?.clear();
    return clearing;
  }
  let sessionPort=null, sessionReady=false, sessionFallback=0, sessionSequence=0, sessionGeneration=0;
  let notificationCursor=null,lastCursorSent='',notificationCursorSupported=false;
  let reconcileSupported=false, unreadSignature='', lastReconciled='';
  const pendingSessionEvents=new Map();
  function foregroundAlert(items){
    if(!native||!scope||!sessionReady||!sessionPort||document.hidden||adapter?.isReadOnly?.()||adapter?.isSessionConfirmed?.()!==true)return;
    for(const {roleId,id} of items)sessionPort.postMessage(JSON.stringify({action:'foreground-alert',scope,roleId,id,requestId:'s'+(++sessionSequence)}));
  }
  function updateNotificationCursor(at,ids,roles){
    if(!native||adapter?.isSessionConfirmed?.()!==true||!scope||!window.__pipiSessionEvents)return;
    // The signature stays here. Native receives only a request to check the
    // server, not contact IDs, private content or optimistic unread counts.
    unreadSignature=JSON.stringify([at,ids,(roles||[]).filter(r=>!r.muted&&!r.deleted&&!r.permissions?.blocked).map(r=>[r.id,r.unread||0]).sort()]);
    notificationCursor={scope,at,ids};flushNotificationCursor();
  }
  function reconcileNotifications(force){
    if(!reconcileSupported||!sessionReady||!sessionPort||notificationCursor?.scope!==scope||document.hidden||
      adapter?.isSessionConfirmed?.()!==true||adapter?.isReadOnly?.()||(!force&&lastReconciled===unreadSignature))return;
    sessionPort.postMessage(JSON.stringify({action:'notification-reconcile',scope,requestId:'s'+(++sessionSequence)}));
    lastReconciled=unreadSignature;
  }
  function flushNotificationCursor(force=false){
    if(!notificationCursor||notificationCursor.scope!==scope||adapter?.isSessionConfirmed?.()!==true||!sessionPort||!sessionReady||!notificationCursorSupported)return;
    reconcileNotifications(force);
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
        sessionReady=true;notificationCursorSupported=receipt.notificationCursor===true;reconcileSupported=receipt.notificationReconcile===true;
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
  function bindChatScope(value) {
    scope=value;
    if(!pendingChat)return;
    if(pendingChat.scope&&pendingChat.scope!==value)pendingChat=null;
    else pendingChat.scope=value;
  }
  function hydrate(value, ui) {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) return false;
    if (scope && scope !== value) { generation++; saved = null; restored = false; lastSavedUiJson = ''; lastSavedUiScope = ''; adapter?.clear(); }
    bindChatScope(value); saved = ui ? cleanCheckpoint(ui) : null; uiSaved = Boolean(ui);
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
    if (scope && scope !== value) {
      clearSession();
      window.PipiChatNotice.clear({clearDelivered:true});
    } else if(cache&&cache.scope!==value&&!cached)window.PipiChatNotice.clear({clearDelivered:true});
    if(cache&&cache.scope!==value)try{localStorage.removeItem(storageKey);}catch{}
    bindChatScope(value); if (!saved && cache?.scope === value) saved = cache;
    if(!cached){
      nativeCommand({action:'begin', scope});
      window.PipiChatNotice.requestPersistentStorage?.();
    }
  }
  function clearSession(options) {
    // Only a cold launch or a temporary cache-preserving disconnect may
    // carry a tap across this reset. Signing out ends the old request.
    const requestedChat = !scope||options?.preserveCache ? pendingChat : null;
    const completion=forgetDeviceCache(options);
    pendingChat=requestedChat;
    return completion;
  }
  function checkpoint(scheduleIdle = true) {
    clearTimeout(saveTimer);
    if (!scope || !adapter?.ready()) return;
    saved = {version:1, scope, at:Date.now(), ...cleanCheckpoint(adapter.capture(saved))};
    if(scheduleIdle&&!idleSave)idleSave=window.requestIdleCallback?window.requestIdleCallback(()=>{idleSave=0;void persistSaved();},{timeout:1500}):setTimeout(()=>{idleSave=0;void persistSaved();},0);
  }
  async function persistSaved(immediate=false) {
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
      if(await window.PipiLocalCache.saveUi(originalScope,ui,bubbleRole,immediate)===false)throw new Error('当前浏览器未启用本机离线存储');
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
  async function flush(immediate=false) {
    if (idleSave) { if (window.cancelIdleCallback) window.cancelIdleCallback(idleSave); else clearTimeout(idleSave); idleSave = 0; }
    checkpoint(false);
    return persistSaved(immediate===true);
  }
  function setFeedHealthy(connected) {
    if(connected===true&&!feedHealthy)window.PipiChatNotice.reportVisibility(document.hidden||typeof document.hasFocus==='function'&&!document.hasFocus());
    feedHealthy = connected === true;
    if(scope)nativeCommand({action:'health',scope,connected:feedHealthy&&!document.hidden});
  }
  function scheduleCheckpoint(options) {
    const wasSaved=uiSaved;uiSaved=false;
    if(wasSaved)window.dispatchEvent(new CustomEvent('pipi-ui-dirty',{detail:{scope}}));
    if(options?.immediate===true){void flush(true);return;}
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
    restored = true;
    if (bubbleRole) return cleanCheckpoint({...saved,route:{name:'chat',arg:bubbleRole},stack:[]});
    return saved ? cleanCheckpoint(saved) : null;
  }
  function collapseBubble() {
    if (!bubbleRole) return false;
    checkpoint();
    nativeCommand({action:'collapse-bubble'});
    return true;
  }
  function leaving() { pendingChat=null; checkpoint(); }
  function endGesture() { window.PipiViewStack?.active()?.back('cancel'); }
  function back(stage, progress = 0, edge = 'left') {
    return window.PipiViewStack?.active()?.back(stage, progress, edge) === true;
  }
  function openChat(roleId,expectedScope) {
    if (typeof roleId !== 'string' || !roleId || roleId.length > 200) return false;
    if (bubbleRole && roleId !== bubbleRole) return false;
    if(expectedScope&&scope&&expectedScope!==scope)return false;
    const request={roleId,scope:expectedScope||scope,cold:!restored};
    pendingChat=request;
    if (!adapter?.ready()||adapter.notificationReady?.()===false) return false;
    if(adapter.notificationTarget?.(roleId)===false&&adapter.refreshNotificationTarget){
      // The push can arrive before the matching state update in an open tab.
      // Hold read receipts for the previous conversation during this lookup.
      const originalRoute=adapter.route?.();
      request.refreshing=true;
      const finish=failed=>{
        if(pendingChat!==request)return;
        request.refreshing=false;
        if(adapter.notificationReady?.()===false)return;
        pendingChat=null;
        if(originalRoute!==adapter.route?.())return;
        if(adapter.notificationTarget(roleId))openChat(roleId,request.scope);
        else adapter.warn?.(failed?'暂时无法打开这条消息，请联网后到聊天列表查看':'这条通知对应的聊天已不存在');
      };
      void adapter.refreshNotificationTarget().then(()=>finish(false),()=>finish(true));
      return true;
    }
    return openPendingChat();
  }
  function openPendingChat() {
    const {roleId,cold,scope:expectedScope}=pendingChat;
    pendingChat=null;
    if(expectedScope&&scope!==expectedScope)return false;
    if(adapter.notificationTarget?.(roleId)===false){
      adapter.warn?.('这条通知对应的聊天已不存在');
      return false;
    }
    const opened = adapter.openChat(roleId, {cold});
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
    if (pendingChat&&!pendingChat.refreshing&&adapter?.ready()&&adapter.notificationReady?.()!==false) openPendingChat();
    restored = true;
    void finishPickedPhoto();
    scheduleCheckpoint();
  }
  function navigated() {
    window.PipiChatNotice.navigated();
    scheduleCheckpoint();
  }
  function recoverLocalNode() {
    if (!native) return false;
    const token = document.querySelector('meta[name="pipi-recording"]')?.content;
    if (!token) return false;
    if (sessionPort && sessionReady) {
      sessionPort.postMessage(JSON.stringify({action:'recover-local', requestId:'s'+(++sessionSequence)}));
      return true;
    }
    if (window.__pipiSessionResume) {
      return sessionAccepted(window.prompt('pipi-session:' + token, JSON.stringify({action:'recover-local'})));
    }
    return false;
  }
  function showOffline(reason = '', connecting = false) {
    return adapter?.showOffline?.(reason,connecting) === true;
  }
  document.addEventListener('input', scheduleCheckpoint, true);
  document.addEventListener('scroll', scheduleCheckpoint, {capture:true, passive:true});
  document.addEventListener('visibilitychange', () => {
    setFeedHealthy(feedHealthy);
    if (document.hidden) { void flush(); endGesture(); }
    else if(native){
      reconcileNotifications(true);
      // A conversation opened while hidden may have become read in the
      // meantime. Require the next fresh state even if its set looks the same.
      lastReconciled='';
    }
  });
  window.addEventListener('pagehide', () => { setFeedHealthy(false); void flush(); });
  window.addEventListener('pipi-cache-saved', event => { if(scope&&event.detail?.scope===scope)nativeCommand({action:'snapshot',scope}); });
  const pageState = Object.freeze({bubbleRole,collapseBubble,hasPendingChat:()=>Boolean(pendingChat),back, checkpoint, flush, foregroundAlert, updateNotificationCursor, verifyNativeProtocol:()=>nativeCommand({action:'verify'}), recoverLocalNode, clearPending:()=>Promise.all([clearing,window.PipiLocalCache?.whenCleared?.()]).then(()=>true), schedule:scheduleCheckpoint, uiSaved:()=>uiSaved, hydrate, setFeedHealthy, updateReadings, pickerTarget, receivePickedPhoto, openChat, forgetDeviceCache, clearSession, beginSession, restore, leaving, ready, navigated, observeState:window.PipiChatNotice.observeState, showOffline, connect(value) { adapter = value; window.PipiChatNotice.connect(value); }});
  window.PipiPageState = pageState;
  if(native)window.PipiAndroidPage = pageState;
})();
