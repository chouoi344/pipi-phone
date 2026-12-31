// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(root,require('./network-request.js'));
  else root.PipiConnection=factory(root);
})(globalThis,function(root,network){
  const storageKey='pipi.connection.diagnostics',states=new Set(['checking','online','suspect','offline']);
  const kinds=new Set(['state','request','response','failure','probe','probe-body','retry','hint','pause','stop','resume','error','window-error','unhandledrejection','observer-error','boot']);
  const reasons=new Set(['confirmed','boot','request','network-error','network-timeout','probe','probe-network','probe-timeout','probe-http','probe-body','offline','online','visible','focus','clock','network-change','pageshow','write','retry','server-error','rate-limit','observer','window-error','unhandledrejection','pause','stop','resume','watchdog','boot-timeout','manual-retry','sync','skin-observer','motion-observer','notice-observer','message-observer','overlay-back-timeout','cache-open','boot-retry','boot-error','session-confirmed','login']);
  const names=new Set(['Error','TypeError','ReferenceError','SyntaxError','RangeError','AbortError','SecurityError','QuotaExceededError','TimeoutError','NetworkError']);
  const codes=new Set(['NETWORK_TIMEOUT','PROBE_TIMEOUT','NETWORK_ERROR','ABORT_ERR','OFFLINE_READ_ONLY','OFFLINE_READONLY','CACHE_STALE','SESSION_CHANGED','PROTOCOL_UNSUPPORTED','CLIENT_UPDATE_REQUIRED','PROVIDER_BUSY','CLIENT_PROTOCOL','BOOT_TIMEOUT','CACHE_UNAVAILABLE','CAPTIVE_PORTAL']);
  const routeWords=new Set('api status state sync phone snapshot messages chat send retry edit-retry receipts local-outbox cancel media backup restore engine memory import export models test list metadata voices voice voice-warehouse heard ledger recognize providers typing chat-progress config modules schedule life timezone timezones profile personas roles usage outreach waiting actions image audio android-shell-manifest login logout setup account password updates storage prepare download jobs reminders action album analyze android android-updates apk appearance assign by-id card chat-cancel check delete direct alive hello result target visibility events sse ping extract fcm generate global-search install latest moments notifications overview preset-market activate push subscribe unsubscribe vapid register retention revoke save search sessions source speak station stickers tar thumbnail transcribe unregister upload waterdrop moon'.split(' '));
  const tag=(value,allowed,fallback)=>allowed.has(value)?value:fallback;
  function pathOnly(value){
    if(typeof value!=='string')return undefined;
    let path;try{path=new URL(value,'http://local.invalid').pathname;}catch{return undefined;}
    if(!path.startsWith('/api/'))return undefined;
    if(path==='/api/engine/worldbook/preview'||path==='/api/phone/chunk')return path;
    if(path==='/api/preset-market/builtin'||path==='/api/preset-market/builtin/import')return path;
    for(const prefix of ['/api/preset-market/builtin','/api/engine/voice-warehouse']){
      if(path.startsWith(prefix+'/'))return prefix+path.slice(prefix.length).replace(/\/[^/]+/g,'/:id').replace(/\/+$/,'');
    }
    return '/'+path.split('/').filter(Boolean).map(part=>routeWords.has(part)?part:':id').join('/');
  }
  function sourceOnly(value){
    if(typeof value!=='string')return undefined;
    const position=value.match(/:(\d+):(\d+)\)?$/),location=position?value.slice(0,position.index):value;
    const parts=location.split(/[?#]/)[0].split(/[/\\]/),file=parts[parts.length-1].match(/(?:^|\s|\()([A-Za-z0-9_.-]+\.js)$/);
    return file?file[1]+(position?':'+position[1]+':'+position[2]:''):undefined;
  }
  function stackTop(value){
    if(typeof value!=='string')return undefined;
    for(const line of value.split('\n').filter(line=>/^\s*at\s/.test(line)||/^[^\s@]+@/.test(line))){
      const frame=sourceOnly(line.trim());if(frame)return frame;
    }
  }
  function messageOnly(value,name,code){
    if(code==='NETWORK_TIMEOUT'||code==='PROBE_TIMEOUT')return '请求超时';
    if(name==='SyntaxError')return 'JSON或脚本解析失败';
    if(typeof value!=='string'||!value)return undefined;
    if(/^(?:Failed to fetch|Load failed|Network request failed|The operation was aborted\.?|Maximum call stack size exceeded)$/.test(value))return value;
    if(/^[A-Za-z_$][\w$]{0,63} is not defined$/.test(value))return value;
    if(/^Cannot (?:read|set) properties of (?:undefined|null)(?: \((?:reading|setting) '[A-Za-z_$][\w$]{0,63}'\))?$/.test(value))return value;
    return '错误消息已隐藏；请查看错误类型和代码位置';
  }
  function create({fetch:send=root.fetch,Controller=root.AbortController,storage,navigator=root.navigator,document=root.document,getSseReadyState=()=>null,isLocalMode=()=>false,onChange,onReachable,setTimer=root.setTimeout,clearTimer=root.clearTimeout,now=Date.now}={}){
    if(storage===undefined)try{storage=root.localStorage;}catch{}
    let state='checking',reason='boot',failures=0,active=true,generation=0,attempt=null,retryTimer=null,retryAt=null,persistent=Boolean(storage);
    const counted=new WeakSet();
    let logs=[],offlineEpoch=0,lastSuccess=null,rateUntil=0;
    function clean(type,detail={},previous){
      const error=detail.error||{},name=tag(error.name||detail.errorName,names,detail.error||detail.message?'Error':undefined),code=tag(error.code||detail.errorCode,codes,undefined);
      let sse=null;try{sse=getSseReadyState();}catch{}
      const entry={at:previous&&Number.isFinite(detail.at)?detail.at:now(),type:tag(type,kinds,'error'),state:tag(previous?detail.state:state,states,'checking'),reason:tag(detail.reason,reasons,undefined),path:pathOnly(detail.path),status:Number.isInteger(detail.status)&&detail.status>=100&&detail.status<=599?detail.status:undefined,errorName:name,errorCode:code,message:messageOnly(detail.message||error.message||(typeof detail.error==='string'?detail.error:undefined),name,code),stack:previous?sourceOnly(detail.stack):stackTop(detail.stack||error.stack),source:sourceOnly(detail.source),online:typeof navigator?.onLine==='boolean'?navigator.onLine:null,visibility:['visible','hidden','prerender'].includes(document?.visibilityState)?document.visibilityState:'unknown',sseReadyState:[0,1,2].includes(sse)?sse:null};
      if(previous){entry.online=typeof detail.online==='boolean'?detail.online:null;entry.visibility=['visible','hidden','prerender'].includes(detail.visibility)?detail.visibility:'unknown';entry.sseReadyState=[0,1,2].includes(detail.sseReadyState)?detail.sseReadyState:null;}
      if(states.has(detail.from))entry.from=detail.from;
      return Object.fromEntries(Object.entries(entry).filter(([,value])=>value!==undefined));
    }
    if(storage)try{const saved=JSON.parse(storage.getItem(storageKey)||'[]');if(Array.isArray(saved))logs=saved.slice(-50).filter(value=>value&&typeof value==='object').map(value=>clean(value.type,value,true));}catch{logs=[];}
    function persist(){if(!persistent)return false;try{storage.setItem(storageKey,JSON.stringify(logs));return true;}catch{persistent=false;return false;}}
    function record(type,detail){const entry=clean(type,detail);logs.push(entry);if(logs.length>50)logs.shift();persist();return {...entry};}
    const getState=()=>{
      const age=lastSuccess===null?Infinity:now()-lastSuccess;
      return {state,reason,probing:Boolean(attempt),retryAt,failures,recentSuccess:age>=0&&age<30000};
    };
    function notify(callback,value,source){
      try{const pending=callback?.(value);if(pending?.then)pending.catch(error=>record('observer-error',{reason:'observer',error,source}));}
      catch(error){record('observer-error',{reason:'observer',error,source});}
    }
    const changed=()=>notify(onChange,getState(),'connection-state.js');
    function transition(next,why,detail={}){
      // Responses already in flight when we went offline cannot confirm recovery.
      if(next==='offline')offlineEpoch++;
      if(next==='offline'||next==='suspect')lastSuccess=null;
      const from=state;state=next;reason=tag(why,reasons,'request');if(from!==next)record('state',{...detail,from,reason});changed();
    }
    function clearRetry(){clearTimer(retryTimer);retryTimer=null;retryAt=null;}
    function cancelPending(){
      generation++;clearRetry();
      const old=attempt;attempt=null;
      if(old){old.controller.abort();old.cancel(Object.assign(new Error('请求已取消'),{name:'AbortError',code:'ABORT_ERR'}));}
    }
    function setOnline(why='confirmed'){
      if(!active)return false;
      cancelPending();rateUntil=0;failures=0;transition('online',why);return true;
    }
    function schedule(why,delay){
      clearRetry();if(!active)return false;
      retryAt=now()+delay;retryTimer=setTimer(()=>{retryTimer=null;retryAt=null;if(active)void probe(why);},delay);changed();return true;
    }
    function failed(why,detail){
      failures++;record('probe',{...detail,reason:why});
      const browserOffline=!isLocalMode()&&navigator?.onLine===false;
      transition(state==='offline'||browserOffline||failures>=5?'offline':'suspect',why,detail);
    }
    function retryAfterSeconds(response,data){
      const value=data?.retryAfter;
      if(typeof value==='number'&&Number.isFinite(value)&&value>=0)return value;
      if(typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value)&&Number.isFinite(Number(value)))return Number(value);
      const header=response.headers?.get('Retry-After');
      if(typeof header!=='string')return undefined;
      if(/^\d+$/.test(header.trim())&&Number.isSafeInteger(Number(header)))return Number(header);
      if(/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(header)){
        const at=Date.parse(header);if(Number.isFinite(at))return Math.max(0,Math.ceil((at-now())/1000));
      }
    }
    async function runProbe(job,why){
      const current=()=>active&&attempt===job&&generation===job.generation;
      if(!current())return {reachable:false,stale:true};
      let deadline;
      const startedAt=now();
      const wake=/^(?:visible|focus|pageshow|online|network-change|clock)$/.test(why);
      const timeout=new Promise((_,reject)=>{deadline=setTimer(()=>{job.timeoutError=Object.assign(new Error('探测超时'),{name:'TimeoutError',code:'PROBE_TIMEOUT'});reject(job.timeoutError);job.controller.abort();},wake?4000:20000);});
      const race=promise=>Promise.race([promise,timeout,job.cancelled]);
      const fetchStatus=()=>race(Promise.resolve().then(()=>send('/api/status',{method:'GET',credentials:'same-origin',cache:'no-store',signal:job.controller.signal})));
      try{
        let response;
        try{response=await fetchStatus();}
        catch(error){
          const staleSocket=wake&&current()&&!job.timeoutError&&error?.name==='TypeError'&&error?.message==='Load failed'&&now()-startedAt<1500&&navigator?.onLine!==false;
          if(!staleSocket)throw error;
          response=await fetchStatus();
        }
        if(!current())return {reachable:false,stale:true};
        const status=response.status;
        // A real HTTP response proves the server is reachable, including business errors.
        let data;
        try{data=await race(response.json());}catch(error){if(!current())return {reachable:false,stale:true};if(error.name!=='SyntaxError')throw error;record('probe-body',{reason:'probe-body',path:'/api/status',status,error});}
        if(!current())return {reachable:false,stale:true};
        failures=0;
        const result={reachable:true,status,data,retryAfter:retryAfterSeconds(response,data),passive:false};
        lastSuccess=status===200&&data?.authenticated===true?now():null;
        record('probe',{reason:why,path:'/api/status',status});notify(onReachable,result,'connection-state.js');
        if(current()){clearRetry();transition('online',why,{path:'/api/status',status});}
        return result;
      }catch(error){
        if(!current())return {reachable:false,stale:true};
        const failure=job.timeoutError||error;
        failed(failure.code==='PROBE_TIMEOUT'?'probe-timeout':'probe-network',{path:'/api/status',error:failure});return {reachable:false,error:failure};
      }finally{clearTimer(deadline);if(attempt===job){attempt=null;changed();}}
    }
    function probe(why='retry',{restart=false}={}){
      if(!active)return Promise.resolve({reachable:false,stale:true});
      // A foreground signal may replace a stale connection, but hiding the
      // page must not erase the server's Retry-After deadline.
      const remaining=rateUntil-now();
      if(remaining>0){
        if(retryAt===null||retryAt>rateUntil)schedule('rate-limit',remaining);
        return Promise.resolve({reachable:false,skipped:true});
      }
      if(attempt&&!restart)return attempt.promise;
      if(restart)cancelPending();else clearRetry();
      const job={controller:new Controller(),generation};job.cancelled=new Promise((_,reject)=>{job.cancel=reject;});job.cancelled.catch(()=>{});
      attempt=job;job.promise=Promise.resolve().then(()=>runProbe(job,why));changed();return job.promise;
    }
    function response(path,value,epoch=offlineEpoch){
      if(!active||epoch!==offlineEpoch)return false;const status=typeof value==='number'?value:value.status;
      if(!Number.isInteger(status)||status<100||status>599)return false;
      if(status>=200&&status<300&&typeof path==='string'&&path.startsWith('/api/'))lastSuccess=now();
      failures=0;
      if(state!=='suspect'&&state!=='offline')return false;
      cancelPending();const version=generation;record('response',{path,status,reason:'request'});
      notify(onReachable,{reachable:true,status,data:undefined,passive:true,path:pathOnly(path)},'connection-state.js');
      if(active&&generation===version)transition('online','request',{path,status});return true;
    }
    function failure(path,error){
      if(!active||error?.name==='AbortError'||error?.status)return false;
      const rule=(network||root.PipiNetwork)?.policy(path)||{ms:20000};
      if(error?.code==='NETWORK_TIMEOUT'&&rule.ms>=60000){record('failure',{path,error,reason:'network-timeout'});return false;}
      if(error?.code!=='NETWORK_TIMEOUT'&&!['TypeError','NetworkError'].includes(error?.name))return false;
      if(counted.has(error))return false;
      counted.add(error);
      const why=error.code==='NETWORK_TIMEOUT'?'network-timeout':'network-error';record('failure',{path,error,reason:why});
      failed(why,{path,error});
      if(!attempt&&retryTimer===null)void probe('probe');return true;
    }
    function hint(type){
      if(!active)return Promise.resolve({reachable:false,skipped:true});
      record('hint',{reason:type});
      if(type==='offline'&&!isLocalMode()&&navigator?.onLine===false){cancelPending();transition('offline','offline');return Promise.resolve({reachable:false,offline:true});}
      return probe(type,{restart:type!=='write'});
    }
    function retryLater(why,delay){
      if(!active)return false;cancelPending();record('retry',{reason:why});
      const wait=Number.isFinite(delay)?Math.max(0,delay):1000;
      if(why==='rate-limit')rateUntil=now()+wait;
      return schedule(why,Math.max(wait,rateUntil-now()));
    }
    function pause(why='pause'){active=false;lastSuccess=null;if(why==='stop')rateUntil=0;cancelPending();record(why,{reason:why});changed();}
    function resume(){if(!active){active=true;record('resume',{reason:'resume'});changed();}}
    return {getState,get offlineEpoch(){return offlineEpoch;},setOnline,response,failure,hint,probe,retryLater,pause,stop:()=>pause('stop'),resume,record,diagnostics:()=>logs.map(entry=>({...entry})),clearDiagnostics:()=>{logs=[];return persist();},get persistent(){return persistent;}};
  }
  return {create,storageKey};
});
