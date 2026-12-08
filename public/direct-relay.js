// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const MAX_RESPONSE_BYTES=4*1024*1024;
  const PROBE_TTL_MS=6*3600*1000;
  const PROBE_CACHE_KEY='pipi.direct-probe.v1';
  const inflight=new Map();
  let probePending=null,lastModelKey='',helloSentForKey='';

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
    fetch('/api/direct/result',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body}).catch(()=>{});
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
    if(!ai?.assign?.chat)return '';
    const model=(ai.models||[]).find(item=>item.id===ai.assign.chat);
    const source=model&&(ai.sources||[]).find(item=>item.id===model.sourceId);
    return model&&source?(source.id+'|'+source.baseUrl+'|'+model.id):'';
  }
  async function sayHello(kind){
    if(!window.Pipi?.api||isLocalMode())return;
    try{
      await window.Pipi.api('/api/direct/hello',{deviceId:deviceId(),client:kind});
      helloSentForKey=kind+'|'+currentChatModelKey();
    }catch{}
  }
  async function probeIosAndRegister(force=false){
    if(!isIosStandaloneDirect()||!window.Pipi?.api)return;
    if(probePending)return probePending;
    probePending=(async()=>{
      try{
        const target=await window.Pipi.api('/api/direct/target');
        if(!target?.eligible||!target.url)return;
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
        if(ok||!cspBlocked)writeProbeCache({key,ok,checkedAt:Date.now()});
        if(ok)await sayHello('ios');
      }catch{}
    })().finally(()=>{probePending=null;});
    return probePending;
  }
  function onSseOpen(){
    const kind=clientKind();
    if(!kind)return;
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
    if(!kind)return;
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
      sendResult({id,status:resp.status,text,durationMs:Date.now()-startedAt});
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
    if(!kind||!req||typeof req.id!=='string'||typeof req.url!=='string')return;
    if(inflight.has(req.id))return;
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
      handoffAll();
      if(kind==='android')postBeacon('/api/direct/visibility',{deviceId:deviceId(),hidden:true});
    }else{
      if(kind==='android')postBeacon('/api/direct/visibility',{deviceId:deviceId(),hidden:false});
      if(kind==='ios')void probeIosAndRegister(false);
    }
  });
  window.addEventListener('pagehide',()=>{
    const kind=clientKind();
    if(!kind)return;
    handoffAll();
    if(kind==='android')postBeacon('/api/direct/visibility',{deviceId:deviceId(),hidden:true});
  });
  window.addEventListener('pipi:state-change',onStateChange);
  window.PipiDirectRelay=Object.freeze({
    clientKind,
    onSseOpen,
    onRequest,
    onCancel,
    onNativeResult,
    handoffAll,
    probeIosAndRegister,
  });
})();
