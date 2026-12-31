// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  function checkAbort(signal){
    if(!signal?.aborted)return;
    // Preserve explicit server cancellation causes and background shutdown.
    const reason=signal.reason;
    if(reason?.abortSource||reason?.code==='BACKGROUND_STOPPED')throw reason;
    throw Object.assign(new Error('已取消'),{name:'AbortError',code:'ABORT_ERR'});
  }
  function policy(path,options={}){
    const route=String(path).split('?')[0];
    if(options.wakeSync||route==='/api/sse/ping'||/^\/api\/sync\?since_seq=/.test(path))return {ms:8000,idle:false};
    if(route==='/api/updates/check'||route==='/api/updates/install')return {ms:45000,idle:false};
    if(/^\/api\/(?:engine\/models\/(?:test|list|station)|engine\/voices|voice\/(?:speak|transcribe))$/.test(route)){
      const seconds=Number(options.timeoutSeconds??options.model?.timeoutSeconds);
      const floor=route==='/api/engine/models/station'?30000:route==='/api/engine/models/list'&&seconds>0?0:180000;
      return {ms:Number.isFinite(seconds)?Math.max(floor,Math.min(600,seconds)*1000+15000):floor,idle:false};
    }
    if(/^\/api\/(?:media(?:\/|$)|backup(?:\/|$)|restore(?:\/|$)|engine\/memory\/(?:import|export)(?:\/|$))/.test(route))return {ms:60000,idle:true};
    if(/^\/api\/(?:engine\/(?:schedule|life|memory)(?:\/|$)|engine\/models\/(?:test|list)$|engine\/voices$|voice\/|ledger\/recognize$|providers(?:\/|$))/.test(route))return {ms:180000,idle:false};
    if(route==='/api/chat'||route==='/api/chat/send')return {ms:60000,idle:false};
    return {ms:20000,idle:false};
  }
  function create({fetch:send=globalThis.fetch,XHR=globalThis.XMLHttpRequest,Controller=globalThis.AbortController,setTimer=setTimeout,clearTimer=clearTimeout}={}){
    const syncing=new Set();
    function wait(ms,signal){
      checkAbort(signal);
      return new Promise((resolve,reject)=>{
        const abort=()=>{clearTimer(timer);reject(Object.assign(Error('已取消'),{name:'AbortError'}));};
        const timer=setTimer(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);
        signal?.addEventListener('abort',abort,{once:true});
      });
    }
    async function request(path,options={}){
      const {isCurrent,readAction,onUnanswered,...params}=options;
      const silent=readAction||/^\/api\/(?:sync|messages(?:\/[^?]*)?|chat\/receipts|media\/upload)(?:\?|$)/.test(path);
      for(;;){
        if(isCurrent&&!isCurrent())throw Object.assign(Error('登录状态已变化'),{stale:true});
        const response=await once(path,params,onUnanswered);
        if(response.status!==429||!silent)return response;
        // Only repeat background requests rejected before any mutation.
        const delay=Number(response.headers?.get?.('Retry-After'));
        await response.json().catch(()=>{});
        // Older servers share one allowance for read markers and foreground sync.
        await wait((delay>0?delay:3)*1000+(readAction?250:0),params.signal);
      }
    }
    async function once(path,options,onUnanswered){
      checkAbort(options.signal);
      const rule=policy(path,options),controller=new Controller();let timer,settled=false,rejectCancellation,abortReason;
      const cancelled=new Promise((_,reject)=>{rejectCancellation=reject;});
      const cancel=reason=>{abortReason=reason;controller.abort();};
      const external=()=>cancel(options.signal.reason||Object.assign(new Error('请求已取消'),{name:'AbortError'}));
      const probe=()=>{const notify=onUnanswered;onUnanswered=null;notify?.();};
      const slowSend=onUnanswered?setTimer(probe,4000):null;
      const dispose=()=>{clearTimer(slowSend);clearTimer(timer);syncing.delete(controller);options.signal?.removeEventListener('abort',external);};
      const reason=()=>abortReason||Object.assign(new Error('请求已取消'),{name:'AbortError'});
      const abort=()=>rejectCancellation(reason());
      controller.signal.addEventListener('abort',abort,{once:true});
      const arm=()=>{clearTimer(timer);timer=setTimer(()=>cancel(Object.assign(new Error('网络超时，请重试'),{code:'NETWORK_TIMEOUT'})),rule.ms);};
      options.signal?.addEventListener('abort',external,{once:true});
      const finish=()=>{if(settled)return;settled=true;dispose();controller.signal.removeEventListener('abort',abort);};
      const race=operation=>Promise.race([operation,cancelled]);
      if(/^\/api\/(?:state|sync)(?:\?|$)/.test(String(path)))syncing.add(controller);
      arm();
      if(rule.idle&&XHR){
        const xhr=new XHR(),stop=()=>xhr.abort();controller.signal.addEventListener('abort',stop,{once:true});
        try{return await race(new Promise((resolve,reject)=>{
          xhr.open(options.method||'GET',path,true);xhr.withCredentials=options.credentials==='include';
          if(options.responseType==='blob')xhr.responseType='blob';
          for(const [key,value]of Object.entries(options.headers||{}))xhr.setRequestHeader(key,value);
          xhr.onprogress=arm;if(xhr.upload)xhr.upload.onprogress=arm;
          xhr.onload=()=>resolve({ok:xhr.status>=200&&xhr.status<300,status:xhr.status,headers:{get:name=>xhr.getResponseHeader(name),has:name=>xhr.getResponseHeader(name)!==null},json:async()=>JSON.parse(xhr.responseText),blob:async()=>xhr.response});
          xhr.onerror=()=>reject(new TypeError('Failed to fetch'));xhr.onabort=()=>reject(reason());
          if(controller.signal.aborted){reject(reason());return;}xhr.send(options.body??null);
        }));}finally{controller.signal.removeEventListener('abort',stop);finish();}
      }
      try{
        const response=await race(send(path,{...options,signal:controller.signal}));
        if(controller.signal.aborted)throw reason();
        const consume=async kind=>{
          try{
            if(rule.idle&&response.body?.getReader){
              const reader=response.body.getReader(),decoder=new TextDecoder(),chunks=[];let text='';
              try{for(;;){const part=await race(reader.read());if(part.done)break;arm();if(kind==='blob')chunks.push(part.value);else text+=decoder.decode(part.value,{stream:true});}if(kind==='blob')return new Blob(chunks,{type:response.headers.get('Content-Type')||''});text+=decoder.decode();return JSON.parse(text);}
              finally{reader.releaseLock();}
            }
            const value=await race(response[kind]());
            if(controller.signal.aborted)throw reason();
            return value;
          }catch(error){
            // Fetch can lose the connection after returning headers. Report
            // that single read failure to the caller without replaying a POST.
            if(error.name!=='AbortError'&&error.name!=='SyntaxError')probe();
            if(!controller.signal.aborted&&['TypeError','NetworkError'].includes(error.name))
              throw Object.assign(new TypeError('网络响应中断',{cause:error}),{code:'NETWORK_ERROR'});
            throw error;
          }finally{finish();}
        };
        return {ok:response.ok,status:response.status,headers:response.headers,json:()=>consume('json'),blob:()=>consume('blob')};
      }catch(error){finish();if(error.name!=='AbortError')probe();throw error;}
    }
    const abortSync=()=>{for(const controller of syncing)controller.abort();};
    return {request,abortSync};
  }
  // Native EventSource hides HTTP status and Retry-After. Read our same-origin
  // SSE frames directly so a throttled stream can wait without reconnect loops.
  function openStream(path){
    const control=new AbortController(),events=new EventTarget();
    let closed=false,timedOut=false,connectTimer=null;
    const clearConnect=()=>{if(connectTimer!==null){clearTimeout(connectTimer);connectTimer=null;}};
    events.readyState=0;
    events.close=()=>{closed=true;clearConnect();events.readyState=2;control.abort();};
    const emit=(type,data)=>events.dispatchEvent(new MessageEvent(type,{data}));
    connectTimer=setTimeout(()=>{connectTimer=null;if(!closed){timedOut=true;control.abort();}},10000);
    (async()=>{
      const response=await fetch(path,{signal:control.signal,credentials:'same-origin',cache:'no-store',headers:{Accept:'text/event-stream'}});
      clearConnect();
      if(control.signal.aborted)return;
      if(!response.ok||!response.headers.get('Content-Type')?.startsWith('text/event-stream')){
        events.status=response.status;
        if(response.status===429)events.retryAfter=Number(response.headers.get('Retry-After'))||1;
        response.body?.cancel?.().catch(()=>{});
        throw Error('实时连接不可用');
      }
      const reader=response.body.getReader(),decoder=new TextDecoder();
      events.readyState=1;emit('open');
      let rest='',type='',data=[];
      try{
        while(!control.signal.aborted){
          const part=await reader.read();
          if(part.done)break;
          const lines=(rest+decoder.decode(part.value,{stream:true})).split(/\r?\n/);
          rest=lines.pop();
          for(const line of lines){
            if(control.signal.aborted)return;
            if(line.startsWith('event:'))type=line.slice(6).trim();
            else if(line.startsWith('data:'))data.push(line.slice(5).replace(/^ /,''));
            else if(!line){
              if(data.length){emit('packet');emit(type||'message',data.join('\n'));}
              type='';data=[];
            }
          }
        }
      }finally{reader.releaseLock();}
    })().finally(()=>{
      clearConnect();
      if(!closed&&(timedOut||!control.signal.aborted)){events.close();emit('error');}
    }).catch(()=>{});
    return events;
  }
  const api={create,policy,checkAbort,openStream,...create()};
  if(typeof module==='object')module.exports=api;else globalThis.PipiNetwork=api;
})();
