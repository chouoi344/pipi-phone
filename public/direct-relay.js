// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const MAX_RESPONSE_BYTES=4*1024*1024;
  const PROBE_TTL_MS=6*3600*1000;
  const PROBE_CACHE_KEY='pipi.direct-probe.v1';
  const DIRECT_SCOPE_KEY='pipi.phone-direct.v1';
  const inflight=new Map();
  let probePending=null,lastModelKey='';

  function isLocalMode(){
    return Boolean(window.__pipiLocalMode===true||window.Pipi?.isLocalMode?.());
  }
  function isAndroidNativeDirect(){
    return !isLocalMode()&&window.__pipiAndroidDirectRelay===true;
  }
  function isIosStandaloneDirect(){
    return !isLocalMode()&&navigator.standalone===true&&!window.PipiAndroidPage&&!/\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent);
  }
  function clientKind(){
    if(isAndroidNativeDirect())return 'android';
    if(isIosStandaloneDirect())return 'ios';
    return null;
  }
  // Capability alone is not consent. A new login (or an unavailable cache)
  // starts in server mode, even on a previously opted-in phone.
  function isEnabled(){
    const scope=window.PipiLocalCache?.scope;
    try{return Boolean(clientKind()&&scope&&localStorage.getItem(DIRECT_SCOPE_KEY)===scope);}
    catch{return false;}
  }
  async function setEnabled(enabled){
    const kind=clientKind(),scope=window.PipiLocalCache?.scope;
    if(!kind||!scope)throw new Error('当前无法保存手机直连设置，仍由服务器连接');
    if(enabled===isEnabled())return;
    try{
      if(enabled===true)localStorage.setItem(DIRECT_SCOPE_KEY,scope);
      else localStorage.removeItem(DIRECT_SCOPE_KEY);
    }catch{throw new Error('手机没有保存成功，请检查存储空间后重试');}
    clearProbeCache();
    if(enabled===true)onSseOpen();
    else await unregister(kind);
  }
  async function unregister(kind){
    // The local guard also declines new requests if the connection drops
    // before the server receives this preference change.
    try{await window.Pipi.api('/api/direct/hello',{deviceId:deviceId(),client:kind,enabled:false});}catch{}
  }
  function deviceId(){
    return window.PipiChatNotice?.deviceId?.()||'dev_fallback_01';
  }
  function recordingToken(){
    return document.querySelector('meta[name="pipi-recording"]')?.content||'';
  }
  function nativeCommand(payload){
    const token=recordingToken();
    if(!token||!isAndroidNativeDirect())return null;
    try{
      const raw=window.prompt('pipi-direct-relay:'+token,JSON.stringify(payload));
      return raw?JSON.parse(raw):null;
    }catch{return null;}
  }
  function postBeacon(url,payload){
    const body=JSON.stringify(payload);
    try{
      if(typeof navigator.sendBeacon==='function'){
        if(navigator.sendBeacon(url,new Blob([body],{type:'text/plain;charset=UTF-8'})))return;
      }
      fetch(url,{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json'},body}).catch(()=>{});
    }catch{}
  }
  function sendAlive(id){
    postBeacon('/api/direct/alive',{id});
  }
  function sendResult(payload){
    const body=JSON.stringify(payload);
    // This is only the result of a call already made. Keep small uploads alive
    // during app switches without applying the keepalive quota to large replies.
    const keepalive=Boolean(document.hidden&&new Blob([body]).size<=48*1024);
    fetch('/api/direct/result',{method:'POST',keepalive,credentials:'same-origin',headers:{'Content-Type':'application/json'},body}).catch(()=>{});
  }
  function clearProbeCache(){
    try{localStorage.removeItem(PROBE_CACHE_KEY);}catch{}
  }
  function readProbeCache(){
    try{const raw=localStorage.getItem(PROBE_CACHE_KEY);return raw?JSON.parse(raw):null;}
    catch{return null;}
  }
  function writeProbeCache(value){
    try{localStorage.setItem(PROBE_CACHE_KEY,JSON.stringify(value));}catch{}
  }
  function currentChatModelKey(){
    const ai=window.Pipi?.getState?.()?.settings?.ai;
    const status=globalThis.window?.PipiChatReadiness?.status?.(ai);
    const model=status?.ready===true&&status.model;
    const source=model&&(ai.sources||[]).find(item=>item.id===model.sourceId);
    return model&&source?(source.id+'|'+source.baseUrl+'|'+model.id):'';
  }
  async function sayHello(kind){
    if(!window.Pipi?.api||!isEnabled()||document.hidden)return;
    const scope=window.PipiLocalCache.scope;
    try{
      await window.Pipi.api('/api/direct/hello',{deviceId:deviceId(),client:kind,enabled:true});
      if(scope===window.PipiLocalCache.scope&&!isEnabled())await unregister(kind);
    }catch{}
  }
  async function probeIosAndRegister(force=false){
    if(!isIosStandaloneDirect()||!isEnabled()||document.hidden||!window.Pipi?.api)return;
    if(probePending)return probePending;
    const scope=window.PipiLocalCache.scope;
    const stillAllowed=()=>scope===window.PipiLocalCache.scope&&isEnabled()&&!document.hidden;
    probePending=(async()=>{
      try{
        const target=await window.Pipi.api('/api/direct/target?enabled=1');
        if(!stillAllowed()||!target?.eligible||!target.url)return;
        const key=target.sourceId+'|'+target.modelId+'|'+target.url;
        const cached=readProbeCache();
        if(!force&&cached&&cached.key===key&&Date.now()-cached.checkedAt<PROBE_TTL_MS){
          if(cached.ok)await sayHello('ios');
          return;
        }
        const controller=new AbortController();
        const timer=setTimeout(()=>controller.abort(),8000);
        let ok=false,cspBlocked=false;
        const onCsp=event=>{if(event.effectiveDirective==='connect-src'||event.violatedDirective?.startsWith('connect-src'))cspBlocked=true;};
        document.addEventListener('securitypolicyviolation',onCsp);
        try{
          const resp=await fetch(target.url,{
            method:'GET',
            headers:target.headers||{},
            mode:'cors',
            credentials:'omit',
            redirect:'error',
            signal:controller.signal,
          });
          ok=resp.ok;
        }catch{ok=false;}
        finally{clearTimeout(timer);document.removeEventListener('securitypolicyviolation',onCsp);}
        if(!stillAllowed())return;
        if(ok||!cspBlocked)writeProbeCache({key,ok,checkedAt:Date.now()});
        if(ok)await sayHello('ios');
      }catch{}
    })().finally(()=>{probePending=null;});
    return probePending;
  }
  function onSseOpen(){
    const kind=clientKind();
    if(!kind||!isEnabled()||document.hidden)return;
    if(kind==='android'){
      void sayHello('android');
      return;
    }
    if(kind==='ios'){
      void probeIosAndRegister(false);
    }
  }
  function onStateChange(){
    const kind=clientKind();
    if(!kind||!isEnabled())return;
    const key=currentChatModelKey();
    if(key&&key!==lastModelKey){
      lastModelKey=key;
      if(kind==='ios')void probeIosAndRegister(true);
    }
  }
  function cleanupEntry(id){
    const entry=inflight.get(id);
    if(!entry)return null;
    inflight.delete(id);
    clearInterval(entry.aliveTimer);
    clearTimeout(entry.timeoutTimer);
    return entry;
  }
  function startAndroidRequest(req){
    const id=req.id,timeoutMs=Math.max(1000,Number(req.timeoutMs)||45000);
    const entry={id,kind:'android',startedAt:Date.now(),aliveTimer:null,timeoutTimer:null,cancelled:false};
    inflight.set(id,entry);
    sendAlive(id);
    entry.aliveTimer=setInterval(()=>{if(inflight.has(id))sendAlive(id);},5000);
    entry.timeoutTimer=setTimeout(()=>{
      const stale=cleanupEntry(id);
      if(!stale||stale.cancelled)return;
      stale.cancelled=true;
      nativeCommand({action:'cancel',id});
      sendResult({id,networkError:'timeout'});
    },timeoutMs+5000);
    const ack=nativeCommand({
      action:'start',
      id,
      url:req.url,
      headers:req.headers||{},
      body:JSON.stringify(req.body),
      timeoutMs,
    });
    if(!ack||ack.ok!==true){
      cleanupEntry(id);
      sendResult({id,networkError:'network'});
    }
  }
  function onNativeResult(raw){
    let data;
    try{data=typeof raw==='string'?JSON.parse(raw):raw;}catch{return;}
    if(!data||typeof data.id!=='string')return;
    const entry=cleanupEntry(data.id);
    if(!entry||entry.cancelled)return;
    if(data.networkError){
      sendResult({id:data.id,networkError:String(data.networkError)});
      return;
    }
    sendResult({
      id:data.id,
      status:Number(data.status),
      ...(data.retryAfter?{retryAfter:String(data.retryAfter).slice(0,96)}:{}),
      text:typeof data.text==='string'?data.text:'',
      durationMs:Number(data.durationMs)||(Date.now()-entry.startedAt),
    });
  }
  async function startIosRequest(req){
    const id=req.id,startedAt=Date.now();
    const controller=new AbortController();
    const timeoutMs=Math.max(1000,Number(req.timeoutMs)||45000);
    const entry={id,kind:'ios',startedAt,controller,aliveTimer:null,timeoutTimer:null,cancelled:false,timedOut:false};
    inflight.set(id,entry);
    sendAlive(id);
    entry.aliveTimer=setInterval(()=>{if(inflight.has(id))sendAlive(id);},5000);
    entry.timeoutTimer=setTimeout(()=>{entry.timedOut=true;controller.abort();},timeoutMs);
    try{
      const resp=await fetch(req.url,{
        method:'POST',
        headers:req.headers||{'Content-Type':'application/json'},
        body:JSON.stringify(req.body),
        mode:'cors',
        credentials:'omit',
        redirect:'error',
        signal:controller.signal,
      });
      const text=await resp.text();
      if(!inflight.has(id)||entry.cancelled)return;
      cleanupEntry(id);
      if(new Blob([text]).size>MAX_RESPONSE_BYTES){
        sendResult({id,networkError:'network'});
        return;
      }
      const retryAfter=resp.headers?.get?.('Retry-After');
      sendResult({id,status:resp.status,text,...(retryAfter?{retryAfter:retryAfter.slice(0,96)}:{}),durationMs:Date.now()-startedAt});
    }catch(error){
      if(!inflight.has(id)||entry.cancelled)return;
      cleanupEntry(id);
      const kind=entry.timedOut?'timeout':error?.name==='TypeError'?'cors':'network';
      if(kind==='cors')clearProbeCache();
      sendResult({id,networkError:kind});
    }
  }
  function onRequest(req){
    const kind=clientKind();
    if(!req||typeof req.id!=='string'||typeof req.url!=='string'||isLocalMode())return;
    if(inflight.has(req.id))return;
    if(!kind||!isEnabled()||document.hidden||req.deviceId!==deviceId()){
      // No model request has started, so server-side execution is safe.
      sendResult({id:req.id,declined:true});
      return;
    }
    if(kind==='android')startAndroidRequest(req);
    else if(kind==='ios')void startIosRequest(req);
  }
  function onCancel(payload){
    const id=payload?.id;
    if(typeof id!=='string')return;
    const entry=cleanupEntry(id);
    if(!entry)return;
    entry.cancelled=true;
    if(entry.kind==='android')nativeCommand({action:'cancel',id});
    else entry.controller?.abort();
  }
  function handoffAll(){
    if(!inflight.size)return;
    const ids=[...inflight.keys()];
    for(const id of ids){
      const entry=cleanupEntry(id);
      if(!entry)continue;
      entry.cancelled=true;
      if(entry.kind==='android')nativeCommand({action:'cancel',id});
      else entry.controller?.abort();
      postBeacon('/api/direct/result',{id,handoff:true});
    }
  }
  document.addEventListener('visibilitychange',()=>{
    const kind=clientKind();
    if(!kind)return;
    if(document.hidden){
      // Only stop accepting new work. The running request may still complete.
      if(kind==='android')postBeacon('/api/direct/visibility',{deviceId:deviceId(),hidden:true});
    }else{
      if(kind==='android')postBeacon('/api/direct/visibility',{deviceId:deviceId(),hidden:false});
      onSseOpen();
    }
  });
  window.addEventListener('pagehide',event=>{
    const kind=clientKind();
    if(!kind)return;
    if(!event?.persisted)handoffAll();
    if(kind==='android')postBeacon('/api/direct/visibility',{deviceId:deviceId(),hidden:true});
  });
  window.addEventListener('pipi:state-change',onStateChange);
  window.PipiDirectRelay=Object.freeze({
    clientKind,
    isEnabled,
    setEnabled,
    onSseOpen,
    onRequest,
    onCancel,
    onNativeResult,
    handoffAll,
    probeIosAndRegister,
  });
})();
