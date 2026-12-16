// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const crypto=require('node:crypto');
const AI=require('./providers.cjs');
const S=require('./state.cjs');
const RequestBudget=require('./request-budget.cjs');

const DEVICE_ID_RE=/^[-_A-Za-z0-9]{4,100}$/;
const MAX_REQUEST_BYTES=Math.floor(1.5*1024*1024);
const MAX_RESPONSE_BYTES=4*1024*1024;
const VALID_CLIENTS=new Set(['android','ios']);

function isNativeChatSource(c){
  if(!c)return true;
  if(c.sourceTemplate==='breezeblue')return true;
  if(c.sourceTemplate==='pipi'&&/^breeze-tts/i.test(c.model||''))return true;
  return false;
}

function buildUpstreamError(c,status,rawText,requestBytes,retryAfter){
  const boundedRaw=typeof rawText==='string'?rawText.slice(0,65536):'';
  if(status>=300&&status<400)return AI.redirectError(status);
  if(status===413){
    const err=Object.assign(new Error('模型服务拒绝过大请求（HTTP 413） · 本次 '+RequestBudget.sizeLabel(requestBytes)),{
      status:413,code:'PROVIDER_REQUEST_TOO_LARGE',upstreamStatus:413,requestBytes
    });
    Object.defineProperty(err,'rawBody',{value:boundedRaw,enumerable:false,configurable:true});
    return err;
  }
  const error=Object.assign(new Error('模型服务请求失败'),{
    status:502,code:'PROVIDER_ERROR',upstreamStatus:status
  });
  Object.defineProperty(error,'rawBody',{value:boundedRaw,enumerable:false,configurable:true});
  if(retryAfter)Object.defineProperty(error,'resHeaders',{value:{'retry-after':retryAfter}});
  error.message=AI.friendlyUpstreamReason(error,c.key);
  return error;
}

function create({
  localMode=false,
  hasActiveSse=()=>false,
  publishToSession=()=>{},
  ackTimeoutMs=4000,
  aliveTimeoutMs=12000,
  requestImpl=(c,path,opts)=>AI.request(c,path,opts),
  destinationImpl=(base,path)=>AI.destination(base,path),
  clock=Date.now,
}={}){
  const sessions=new Map(); // sessionHash -> { deviceId, client, hidden, updatedAt }
  const inflight=new Map(); // id -> { sessionHash, deviceId, resolve, reject, ackTimer, aliveTimer, cleanup, settled }

  function register(sessionHash,{deviceId,client,enabled}={}){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    // Older clients automatically announced themselves just by being open.
    // Never infer a preference from that announcement or from visibility.
    if(enabled!==true){
      if(enabled===false&&sessions.get(sessionHash)?.deviceId===deviceId)sessions.delete(sessionHash);
      return {ok:true,enabled:false};
    }
    const cleanDevice=S.text(deviceId,100);
    if(!DEVICE_ID_RE.test(cleanDevice))S.fail('设备标识无效');
    const cleanClient=S.text(client,20);
    if(!VALID_CLIENTS.has(cleanClient))S.fail('客户端类型无效');
    sessions.set(sessionHash,{deviceId:cleanDevice,client:cleanClient,hidden:false,updatedAt:clock()});
    if(sessions.size>500)sessions.delete(sessions.keys().next().value);
    return {ok:true,enabled:true,client:cleanClient};
  }

  function settleInterrupted(id,reason,notStarted=false){
    const entry=inflight.get(id);
    if(!entry||entry.settled)return false;
    entry.settled=true;
    entry.cleanup();
    inflight.delete(id);
    // Once the phone could have submitted a paid request, a missing result
    // does not establish failure. Only retry if we know it never started.
    if(notStarted)entry.resolve({fallback:reason});
    else{
      const error=Object.assign(new Error(),{code:'DIRECT_RESULT_UNKNOWN',status:502});
      Object.defineProperty(error,'directReason',{value:reason});
      error.message=AI.friendlyUpstreamReason(error);
      entry.reject(error);
    }
    return true;
  }

  function handoffSession(sessionHash,deviceId=null,reason='handoff'){
    for(const [id,entry] of [...inflight]){
      if(entry.sessionHash===sessionHash&&(!deviceId||entry.deviceId===deviceId)){
        settleInterrupted(id,reason);
      }
    }
  }

  function reportVisibility(sessionHash,deviceId,hidden){
    const entry=sessions.get(sessionHash);
    if(!entry)return;
    if(deviceId&&entry.deviceId!==deviceId)return;
    entry.hidden=Boolean(hidden);
    entry.updatedAt=clock();
    // A hidden browser can pause its heartbeat even though the upstream is
    // already working. Keep the per-request hard deadline in force.
    for(const item of inflight.values()){
      if(item.sessionHash!==sessionHash||item.deviceId!==entry.deviceId)continue;
      item.background=entry.hidden;
      if(entry.hidden){
        clearTimeout(item.aliveTimer);
        clearTimeout(item.ackTimer);
      }
    }
  }

  function onSseClosed(sessionHash){
    if(!hasActiveSse(sessionHash)){
      sessions.delete(sessionHash);
      // Losing the event stream doesn't prevent the phone posting its result.
      // Session removal still cancels every pending request immediately.
      for(const item of inflight.values()){
        if(item.sessionHash===sessionHash){
          item.background=true;
          clearTimeout(item.aliveTimer);
          clearTimeout(item.ackTimer);
        }
      }
    }
  }

  function removeSession(sessionHash){
    sessions.delete(sessionHash);
    handoffSession(sessionHash,null,'session-removed');
  }

  function keepOnlySession(keepHash){
    for(const hash of [...sessions.keys()]){
      if(hash!==keepHash)removeSession(hash);
    }
    for(const [id,entry] of [...inflight]){
      if(entry.sessionHash!==keepHash)settleInterrupted(id,'session-removed');
    }
  }

  function isAvailable(sessionHash){
    if(localMode||!sessionHash)return false;
    const entry=sessions.get(sessionHash);
    if(!entry||entry.hidden)return false;
    return hasActiveSse(sessionHash);
  }

  function handleAlive(sessionHash,id){
    if(typeof id!=='string'||!id)return false;
    const entry=inflight.get(id);
    if(!entry||entry.settled||entry.sessionHash!==sessionHash)return false;
    clearTimeout(entry.ackTimer);
    clearTimeout(entry.aliveTimer);
    entry.started=true;
    if(!entry.background){
      entry.aliveTimer=setTimeout(()=>settleInterrupted(id,'alive-timeout'),aliveTimeoutMs);
      entry.aliveTimer.unref();
    }
    return true;
  }

  function handleResult(sessionHash,payload){
    if(!S.obj(payload)||typeof payload.id!=='string'||!payload.id)return false;
    const entry=inflight.get(payload.id);
    if(!entry||entry.settled||entry.sessionHash!==sessionHash)return false;
    if(payload.declined===true&&!entry.started)return settleInterrupted(payload.id,'declined',true);
    if(payload.handoff===true)return settleInterrupted(payload.id,'handoff');
    if(typeof payload.networkError==='string'&&payload.networkError){
      return settleInterrupted(payload.id,payload.networkError);
    }
    const status=Number(payload.status);
    const text=typeof payload.text==='string'?payload.text:'';
    if(!Number.isInteger(status)||status<100||status>599||Buffer.byteLength(text,'utf8')>MAX_RESPONSE_BYTES){
      return settleInterrupted(payload.id,'invalid-result');
    }
    entry.settled=true;
    entry.cleanup();
    inflight.delete(payload.id);
    entry.resolve({status,text,retryAfter:typeof payload.retryAfter==='string'?payload.retryAfter.slice(0,96):'',durationMs:Number(payload.durationMs)||0});
    return true;
  }

  function createTransport(sessionHash){
    if(localMode||!sessionHash)return null;
    return async function directTransport(c,apiPath,{body,signal}={}){
      signal?.throwIfAborted();
      if(apiPath!=='/chat/completions'||!isAvailable(sessionHash)||isNativeChatSource(c)){
        return requestImpl(c,apiPath,{body,signal});
      }
      const serialized=JSON.stringify(body);
      const requestBytes=Buffer.byteLength(serialized,'utf8');
      if(requestBytes>MAX_REQUEST_BYTES){
        return requestImpl(c,apiPath,{body,signal});
      }
      // Keep server SSRF/destination validation intact before giving any URL to the phone.
      const {url}=await destinationImpl(c.baseUrl,apiPath);
      signal?.throwIfAborted();
      if(!isAvailable(sessionHash)){
        return requestImpl(c,apiPath,{body,signal});
      }
      const id=crypto.randomBytes(16).toString('hex');
      const sessionEntry=sessions.get(sessionHash);
      const timeoutMs=Math.max(1000,(c.timeoutSeconds??45)*1000);
      const headers={'Content-Type':'application/json',Authorization:`Bearer ${c.key}`};

      const outcome=await new Promise((resolve,reject)=>{
        const onAbort=()=>{
          if(entry.settled)return;
          entry.settled=true;
          entry.cleanup();
          inflight.delete(id);
          publishToSession(sessionHash,'direct-cancel',{id});
          const reason=signal.reason;
          const abortSource=['replaced','cancel','stopped','timeout'].includes(reason?.abortSource)?reason.abortSource:
            reason?.name==='TimeoutError'?'timeout':'cancel';
          const error=Object.assign(new Error(),{name:'AbortError',code:'ABORT_ERR',abortSource});
          error.message=AI.friendlyUpstreamReason(error);
          reject(error);
        };
        const entry={
          sessionHash,
          deviceId:sessionEntry.deviceId,
          resolve,
          reject,
          settled:false,
          ackTimer:null,
          aliveTimer:null,
          maxTimer:null,
          cleanup(){
            clearTimeout(entry.ackTimer);
            clearTimeout(entry.aliveTimer);
            clearTimeout(entry.maxTimer);
            signal?.removeEventListener('abort',onAbort);
          }
        };
        inflight.set(id,entry);
        signal?.addEventListener('abort',onAbort,{once:true});
        entry.ackTimer=setTimeout(()=>settleInterrupted(id,'ack-timeout'),ackTimeoutMs);
        entry.ackTimer.unref();
        entry.maxTimer=setTimeout(()=>settleInterrupted(id,'max-timeout'),timeoutMs+15000);
        entry.maxTimer.unref();
        const delivered=publishToSession(sessionHash,'direct-request',{
          id,
          deviceId:sessionEntry.deviceId,
          url:url.href,
          headers,
          body,
          timeoutMs,
        },{single:true});
        if(!delivered){
          settleInterrupted(id,'no-sse',true);
        }
      });

      signal?.throwIfAborted();
      if(outcome.fallback){
        return requestImpl(c,apiPath,{body,signal});
      }
      if(outcome.status>=200&&outcome.status<300){
        try{return JSON.parse(String(outcome.text||'').replace(/^\uFEFF/,''));}
        catch{
          const refusal=AI.streamFailure(outcome.text,c.key);
          if(refusal)throw refusal;
          const err=Object.assign(new Error('模型服务返回了无效 JSON'),{status:502,code:'PROVIDER_RESPONSE'});
          Object.defineProperty(err,'rawBody',{value:String(outcome.text||'').slice(0,65536),enumerable:false,configurable:true});
          throw err;
        }
      }
      throw buildUpstreamError(c,outcome.status,outcome.text,requestBytes,outcome.retryAfter);
    };
  }

  function close(){
    for(const [id,entry] of [...inflight]){
      if(entry.settled)continue;
      entry.settled=true;
      entry.cleanup();
      inflight.delete(id);
      entry.reject(Object.assign(new Error('服务器正在关闭'),{name:'AbortError',code:'ABORT_ERR',abortSource:'stopped'}));
    }
    sessions.clear();
  }

  return {
    register,
    reportVisibility,
    onSseClosed,
    removeSession,
    keepOnlySession,
    isAvailable,
    handleAlive,
    handleResult,
    createTransport,
    close,
  };
}

module.exports={create,MAX_REQUEST_BYTES,MAX_RESPONSE_BYTES,isNativeChatSource};
