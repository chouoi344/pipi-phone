// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  const startedAt=typeof module==='object'?0:performance.now();
  if(typeof module!=='object')performance.mark('pipi:local-cache-start');
  const version=1,dbVersion=3,maxAge=7*86400000,limit=300,budget=8000;
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  const scopeValid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  const text=value=>typeof value==='string'?value:'';
  function pick(input,fields){const out={};if(!object(input))return out;for(const key of fields)if(['string','number','boolean'].includes(typeof input[key])&&!(typeof input[key]==='number'&&!Number.isFinite(input[key])))out[key]=input[key];return out;}
  const strings=input=>Array.isArray(input)?input.filter(value=>typeof value==='string'):[];
  function same(a,b){if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(key=>Object.prototype.hasOwnProperty.call(b,key)&&same(a[key],b[key]));}
  const roleFields='id name remark wechatId avatar cover bio description phone starred chatBackground pinned hidden muted unread lastActiveAt patText relationship modelId voiceId voiceMode imageMode momentsPhotoMode rolePersonaId'.split(' ');
  const permissionFields='blocked onlyChat hideMyMoments hideTheirMoments'.split(' ');
  const transactionFields='id roleId type direction status amountCents note stickerImage createdAt acceptedAt expiresAt returnedAt updatedAt roleDeleted roleName'.split(' ');
  function mediaMeta(input,depth=0){
    if(!object(input)||depth>3)return undefined;
    const out=pick(input,'kind author target txId transactionId paymentType amountCents note status stickerImage image thumb full width height caption audio durationMs transcript transcriptSource stickerId recalledText recalledType recalledAt senderName messageId roleId type content createdAt unavailable'.split(' '));
    if(object(input.quote))out.quote=mediaMeta(input.quote,depth+1);
    if(object(input.expired))out.expired=pick(input.expired,['kind','at','reason']);
    if(object(input.stickerSemantic)){out.stickerSemantic=pick(input.stickerSemantic,['meaning','usage','description','visibleText']);out.stickerSemantic.tags=strings(input.stickerSemantic.tags);}
    if(Array.isArray(input.entries))out.entries=input.entries.slice(0,100).map(entry=>{const row=pick(entry,['senderName','type','content']);const meta=mediaMeta(entry.meta,depth+1);if(meta)row.meta=meta;return row;});
    return out;
  }
  function message(input){
    if(!object(input)||typeof input.id!=='string'||!input.id||typeof input.roleId!=='string'||!input.roleId||typeof input.content!=='string')throw Error('本机缓存消息格式无效');
    const out=pick(input,['id','roleId','sender','type','content','createdAt','status']);
    // Retry and edit are bound to the exact attempt, even after a reload.
    // Never cache the provider error, request body or transport identifiers.
    if(out.sender==='user'&&(out.status==='error'||out.status==='sent'&&input.replyStopped===true)){
      if(out.status==='sent')out.replyStopped=true;
      if(input.failureId===out.id||typeof input.failureId==='string'&&/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(input.failureId))out.failureId=input.failureId;
    }
    const meta=mediaMeta(input.meta);if(meta)out.meta=meta;
    return out;
  }
  function displayState(input,rows){
    if(!object(input)||!Array.isArray(input.roles)||!Number.isSafeInteger(input.revision)||input.revision<0)throw Error('本机缓存资料格式无效');
    const roles=input.roles.map(role=>{
      if(!object(role)||typeof role.id!=='string'||!role.id)throw Error('本机缓存好友格式无效');
      const out=pick(role,roleFields);out.tags=strings(role.tags);out.stickers=[];out.permissions=pick(role.permissions,permissionFields);return out;
    });
    // A display-only checkpoint must never contain the assigned model ID or key.
    // Preserve the readiness flag when sanitizing an already sanitized snapshot.
    const ai=input.settings?.ai;
    const chat=typeof module==='object'?require('./chat-readiness.js'):globalThis.PipiChatReadiness;
    const chatReady=typeof ai?.assign?.chat==='string'?chat?.status?.(ai)?.ready:ai?.cachedChatReady;
    const profile=pick(input.profile,'name wechatId avatar cover bio region gender patText'.split(' '));
    profile.status=object(input.profile?.status)?pick(input.profile.status,['preset','description','startedAt','expiresAt']):null;
    const roleIds=new Set(roles.map(role=>role.id));
    const transactions=(Array.isArray(input.wallet?.transactions)?input.wallet.transactions:[]).filter(row=>roleIds.has(row.roleId)||row.roleDeleted===true).map(row=>pick(row,transactionFields));
    const jobs=(Array.isArray(input.engine?.jobs)?input.engine.jobs:[]).map(row=>pick(row,'id roleId type kind status phase targetId createdAt updatedAt'.split(' ')));
    // Cache only the compact display fields. A pre-split checkpoint can
    // still contain an unsanitized engine, never copy it wholesale.
    const days=[],revisions=[],totals=[];
    for(const id of roleIds){
      if(input.engine?.data?.schedule?.days?.[id]?.outfit)days.push([id,{outfit:true}]);
      const version=input.engine?.data?.memory?.forgetRevisions?.[id];
      if(Number.isSafeInteger(version)&&version>=0)revisions.push([id,version]);
    }
    for(const key of ['count','inputTokens','outputTokens','totalTokens','failures','estimatedCount']){
      const n=input.engine?.usageSummary?.[key];
      if(Number.isSafeInteger(n)&&n>=0)totals.push([key,n]);
    }
    const engine={jobs,data:{schedule:{days:Object.fromEntries(days)},memory:{forgetRevisions:Object.fromEntries(revisions)}},
      usageSummary:totals.length?Object.fromEntries(totals):null};
    const identities=key=>(Array.isArray(input[key])?input[key]:[]).map(row=>pick(row,['id','name','avatar','folderId','order','nickname','wechatId','bio']));
    // The Me tab needs only the count, even when re-sanitizing a cached checkpoint.
    const voiceWarehouseCount=Array.isArray(input.voiceWarehouse)?input.voiceWarehouse.length:input.voiceWarehouseCount;
    return {revision:input.revision,profile,roles,messages:rows,rolePersonas:identities('rolePersonas'),personaFolders:identities('personaFolders'),memories:[],moments:[],ledger:[],favorites:[],stickers:[],emojiRecents:strings(input.emojiRecents),statusHistory:[],momentNotifications:[],
      ...(Number.isSafeInteger(voiceWarehouseCount)&&voiceWarehouseCount>=0&&voiceWarehouseCount<=200?{voiceWarehouseCount}:{}),
      wallet:{balanceCents:Number(input.wallet?.balanceCents)||0,roleBalances:{},initializedRoles:{},credits:[],transactions},
      paymentAvailability:pick(input.paymentAvailability,['modelReady','canReceive','refundHours']),
      settings:{timezone:text(input.settings?.timezone),preset:{label:'',baseUrl:'',model:''},providers:{chat:{},vision:{},tts:{},stt:{}},ai:{sources:[],models:[],assign:{},...(typeof chatReady==='boolean'?{cachedChatReady:chatReady}:{})},modules:{outreach:pick(input.settings?.modules?.outreach,['quietHoursEnabled','quietStart','quietEnd']),voice:pick(input.settings?.modules?.voice,['defaultMode'])}},
      engine,voiceAvailability:pick(input.voiceAvailability,['modelReady','enabled']),imageAvailability:pick(input.imageAvailability,['modelReady','allowImages','selfieEnabled','autoMomentsPhoto','enabled','momentsPhotoEnabled'])};
  }
  function checkpoint(input,now){
    if(!object(input)||input.schema!==1||input.paged!==true||!scopeValid(input.scope)||typeof input.epoch!=='string'||!input.epoch||typeof input.cursor!=='string'||!input.cursor||!Number.isSafeInteger(input.revision)||input.revision<0||input.state?.revision!==input.revision||!Array.isArray(input.pages))throw Error('本机同步检查点格式无效');
    const at=Number.isFinite(input.at)?input.at:now;
    if(at>now+60000||now-at>maxAge)throw Error('本机同步检查点已过期');
    const pages=[],rows=[],ids=new Set(),roleIds=new Set(input.state.roles?.map(role=>role.id));let room=Math.max(0,budget-input.pages.filter(page=>page?.head).length);
    for(const page of input.pages.slice().sort((a,b)=>(b.roleId===input.active)-(a.roleId===input.active)||(b.visited||0)-(a.visited||0))){
      if(!object(page)||typeof page.roleId!=='string'||!roleIds.has(page.roleId)||!Array.isArray(page.rows))throw Error('本机聊天窗口格式无效');
      let kept=page.rows.slice(-limit).map(message);const head=page.head?message(page.head):null;
      if(kept.some(row=>row.roleId!==page.roleId)||head&&head.roleId!==page.roleId)throw Error('本机聊天窗口所属好友不一致');
      if(kept.length&&kept[kept.length-1].id!==head?.id)throw Error('本机近期聊天窗口缺失会话末尾');
      const extra=kept.filter(row=>row.id!==head?.id),take=Math.min(room,extra.length);room-=take;const trimmed=take<extra.length;
      kept=[...(take?extra.slice(-take):[]),...(kept.some(row=>row.id===head?.id)?[head]:[])];
      const stored=[];for(const row of [...kept,...(head&&!kept.some(row=>row.id===head.id)?[head]:[])]){if(ids.has(row.id))throw Error('本机缓存消息重复');ids.add(row.id);stored.push(row);}
      rows.push(...stored);pages.push({roleId:page.roleId,ids:kept.map(row=>row.id),headId:head?.id||'',loaded:page.loaded===true&&kept.length>0,hasMore:trimmed||page.hasMore===true||page.rows.length>limit,detached:page.detached===true,visited:Number(page.visited)||0});
    }
    const state=displayState(input.state,rows);state.messages=[];
    if(new Set(state.roles.map(role=>role.id)).size!==state.roles.length)throw Error('本机缓存好友重复');
    if(state.profile.status?.expiresAt<=now)state.profile.status=null;
    return {schema:version,scope:input.scope,at,paged:true,epoch:input.epoch,cursor:input.cursor,revision:input.revision,count:Number.isSafeInteger(input.count)?input.count:null,active:roleIds.has(input.active)?input.active:null,state,pages,rows};
  }
  function ui(input){
    const names=['chats','chat','contacts','discover','me'];
    const page=value=>names.includes(value?.name)?{name:value.name,arg:value.name==='chat'?text(value.arg):null}:{name:'chats',arg:null};
    const out={route:page(input?.route),stack:[],drafts:[],chats:[],chatsTop:Math.max(0,Number(input?.chatsTop)||0),contactsTop:Math.max(0,Number(input?.contactsTop)||0)};
    out.stack=(Array.isArray(input?.stack)?input.stack:[]).slice(-12).map(page);
    out.drafts=(Array.isArray(input?.drafts)?input.drafts:[]).slice(-200).filter(row=>typeof row?.roleId==='string').map(row=>{
      const draft={roleId:row.roleId,text:text(row.text).slice(0,20000),quote:text(row.quote)};
      if(object(row.selection))draft.selection=pick(row.selection,['start','end']);if(object(row.scroll))draft.scroll=pick(row.scroll,['input','emoji']);return draft;
    });
    out.chats=(Array.isArray(input?.chats)?input.chats:[]).slice(-50).filter(row=>typeof row?.roleId==='string').map(row=>pick(row,['roleId','name','top','bottom','anchor','afterAnchor','offset','limit','endId']));
    if(['classic','waterdrop','moon'].includes(input?.skin?.id))out.skin={id:input.skin.id,...(input.skin.id==='moon'&&input.skin.moonActivated===true?{moonActivated:true}:{}),waterdropActivated:input.skin.waterdropActivated===true};
    if(typeof input?.mediaThumbnails==='boolean')out.mediaThumbnails=input.mediaThumbnails;
    return out;
  }
  const uiRecord=row=>['view','clock','draft','reading'].includes(row.kind);
  const uiRecordKey=row=>row.kind==='view'||row.kind==='clock'?row.kind:row.kind+':'+row.roleId;
  function create({indexedDB,storage,eventTarget,BroadcastChannel,now=()=>Date.now(),setTimer=setTimeout,clearTimer=clearTimeout}={}){
    const pointerKey='pipi.local-cache.scope.v1',epochKey='pipi.local-cache.epoch.v1',signalKey='pipi.local-cache.clear.v1',pendingPrefix='pipi.local-cache.pending.',connections=new Map(),transactions=new Set(),pendingClears=new Map();
    const available=!!indexedDB&&!!storage;
    let boundScope='',boundTicket='',generation=0,initial,uiScope='',uiTicket='',uiView=null,uiViewVersion=0,uiDrafts=new Map(),uiReadings=new Map(),uiTail=Promise.resolve(),nativeReading=null;
    const windows=new WeakMap(),applied=new Map(),fingerprints=new Map();let cacheRevision=-1;
    function invalidate(){initial=null;fingerprints.clear();cacheRevision=-1;}
    const stale=()=>Object.assign(new Error('本机缓存所属登录已变化'),{stale:true,code:'CACHE_STALE'});
    const nonce=()=>now().toString(36)+'-'+Math.random().toString(36).slice(2);
    function ticket(){
      try{return available?storage.getItem(epochKey)||'0':'';}
      catch(error){if(error.name==='SecurityError')return '';throw error;}
    }
    function pointer(){if(!available)return null;try{const value=JSON.parse(storage.getItem(pointerKey)||'null');return scopeValid(value?.scope)&&value.ticket===ticket()&&!storage.getItem(pendingPrefix+value.scope)?value:null;}catch(error){if(error instanceof SyntaxError||error.name==='SecurityError')return null;throw error;}}
    function peekScope(){return pointer()?.scope||'';}
    function emit(type,scope,extra={}){eventTarget?.dispatchEvent(new CustomEvent(type,{detail:{scope,...extra}}));}
    function close(scope){const pending=connections.get(scope);connections.delete(scope);pending?.then(db=>db.close(),()=>{});}
    function revoke(scope){invalidate();applied.clear();const cancelRead=nativeReading&&(!scope||nativeReading.scope===scope);if(cancelRead)nativeReading.cancelled=true;const current=!scope||scope===boundScope||scope===uiScope;if(current){generation++;boundScope='';boundTicket='';uiScope='';uiTicket='';uiView=null;uiDrafts.clear();uiReadings.clear();}if(current||cancelRead)for(const entry of transactions)if(!scope||entry.scope===scope){try{entry.tx.abort();}catch(error){if(error.name!=='InvalidStateError')throw error;}}if(scope)close(scope);else for(const id of connections.keys())close(id);emit('pipi-cache-cleared',scope);}
    const channel=available&&BroadcastChannel?new BroadcastChannel('pipi-local-cache-v1'):null;
    let lastSignal='';
    function receive(value){if(value?.id===lastSignal)return;if(value?.type==='outbox'&&value.scope===peekScope()){lastSignal=value.id;emit('pipi-outbox-updated',value.scope);return;}if(value?.type==='clear'){lastSignal=value.id;revoke(value.scope||'');}else if(value?.type==='write'&&value.scope===peekScope()){lastSignal=value.id;invalidate();emit('pipi-cache-updated',value.scope,{revision:value.revision});}}
    if(channel)channel.onmessage=event=>receive(event.data);
    eventTarget?.addEventListener('storage',event=>{if(event.key===signalKey&&event.newValue){try{receive(JSON.parse(event.newValue));}catch(error){if(!(error instanceof SyntaxError))throw error;}}});
    let unavailable;
    function open(scope){
      if(unavailable)return Promise.reject(unavailable);
      if(!connections.has(scope)){
        let pending;
        pending=new Promise((resolve,reject)=>{
          let expired=false;
          const failOpen=()=>{expired=true;clearTimer(timer);unavailable=Object.assign(Error('本机缓存暂时无法打开'),{code:'CACHE_UNAVAILABLE'});reject(unavailable);};
          const timer=setTimer(failOpen,3000);
          let request;
          // An interrupted open is retryable. Don't disable this tab's cache
          // for the rest of the session when the browser resumes the page.
          function openError(error){
            if(expired)return;
            if(error?.name!=='UnknownError'&&error?.name!=='AbortError'){failOpen();return;}
            clearTimer(timer);reject(error);
          }
          try{request=indexedDB.open('pipi-cache-'+scope,dbVersion);}catch(error){openError(error);return;}
          request.onblocked=failOpen;
          request.onupgradeneeded=event=>{if(expired){request.transaction.abort();return;}const db=request.result;if(!db.objectStoreNames.contains('meta'))db.createObjectStore('meta');if(event.oldVersion===0)request.transaction.objectStore('meta').put([],'ui');const messages=db.objectStoreNames.contains('messages')?request.transaction.objectStore('messages'):db.createObjectStore('messages',{keyPath:'id'});for(const name of ['roleId','byRole'])if(!messages.indexNames.contains(name))messages.createIndex(name,'roleId');if(!db.objectStoreNames.contains('drafts'))db.createObjectStore('drafts');
            for(const key of ['outbox','attachments'])if(!db.objectStoreNames.contains(key))db.createObjectStore(key);};
          request.onerror=()=>openError(request.error);
          request.onsuccess=()=>{clearTimer(timer);const db=request.result;if(expired){db.close();return;}db.onversionchange=()=>{db.close();if(connections.get(scope)===pending)connections.delete(scope);};db.onclose=()=>{if(connections.get(scope)===pending)connections.delete(scope);};resolve(db);};
        }).catch(error=>{if(connections.get(scope)===pending)connections.delete(scope);throw error;});
        connections.set(scope,pending);
      }
      return connections.get(scope);
    }
    function isClosedDbError(error){
      return Boolean(error&&(error.name==='InvalidStateError'||error.name==='UnknownError'||/closing|closed|Load failed/i.test(error.message||'')));
    }
    async function transact(scope,names,mode,work,{write=false,unbound=false}={}){
      if(!available&&(!unbound||!indexedDB))return null;const own=generation,stamp=ticket();
      const canRetry=()=>unbound||own===generation&&stamp===ticket()&&peekScope()===scope&&(!write||boundScope===scope);
      for(let attempt=0;attempt<2;attempt++){
        if(!unbound&&(peekScope()!==scope||write&&(boundScope!==scope||boundTicket!==stamp)))throw stale();
        const db=await open(scope);
        if(!unbound&&(own!==generation||stamp!==ticket()||peekScope()!==scope||write&&boundScope!==scope))throw stale();
        try{
          return await new Promise((resolve,reject)=>{
            let tx;
            try{tx=db.transaction(names,mode);}catch(error){reject({__pipiTxOpen:true,cause:error});return;}
            const entry={scope,tx};transactions.add(entry);let result,failure;
            tx.oncomplete=()=>{transactions.delete(entry);if(!unbound&&(own!==generation||stamp!==ticket()||peekScope()!==scope))reject(stale());else resolve(result);};
            tx.onabort=()=>{transactions.delete(entry);reject(failure||tx.error||stale());};tx.onerror=()=>{};
            const fail=error=>{failure=error;try{tx.abort();}catch(abortError){if(abortError.name!=='InvalidStateError')throw abortError;reject(error);}};
            try{result=work(tx,value=>{result=value;},fail);}catch(error){fail(error);}
          });
        }catch(error){
          if(error?.__pipiTxOpen){
            if(attempt===0&&canRetry()&&isClosedDbError(error.cause)){close(scope);continue;}
            throw error.cause;
          }
          throw error;
        }
      }
    }
    function clearPhysical(scope){
      if(pendingClears.has(scope))return pendingClears.get(scope);
      const task=Promise.resolve().then(()=>transact(scope,['meta','messages','drafts'],'readwrite',tx=>{for(const name of ['meta','messages','drafts'])tx.objectStore(name).clear();},{unbound:true})).then(()=>{
        try{storage?.removeItem(pendingPrefix+scope);}catch{}
        close(scope);return true;
      }).finally(()=>{if(pendingClears.get(scope)===task)pendingClears.delete(scope);});
      pendingClears.set(scope,task);return task;
    }
    function whenCleared(scope){if(scope)return pendingClears.get(scope)||(available&&storage.getItem(pendingPrefix+scope)?clearPhysical(scope):Promise.resolve(true));return Promise.all([...pendingClears.values()]).then(()=>true);}
    function clear(scope=peekScope()||boundScope||uiScope){
      if(!available)return indexedDB&&scopeValid(scope)?clearPhysical(scope):Promise.resolve(false);
      if(scope&&!scopeValid(scope))return Promise.reject(Error('本机缓存登录范围无效'));
      if(!scope)return whenCleared();if(pendingClears.has(scope))return pendingClears.get(scope);
      const current=peekScope();
      // Quota failures must not leave the old pointer usable or prevent the
      // IndexedDB wipe and cross-tab revocation.
      try{storage.setItem(pendingPrefix+scope,nonce());}catch{}
      if(!scope||current===scope){
        try{storage.setItem(epochKey,nonce());}catch{}
        try{storage.removeItem(pointerKey);}catch{}
      }
      const clearing=clearPhysical(scope);revoke(scope);
      const signal={type:'clear',scope,id:nonce()};lastSignal=signal.id;
      try{storage.setItem(signalKey,JSON.stringify(signal));}catch{}
      channel?.postMessage(signal);
      return clearing;
    }
    function collect(store,keys,done,fail){const result=new Map();if(!keys.length){done(result);return;}let left=keys.length;for(const key of keys){const request=store.get(key);request.onsuccess=()=>{try{result.set(key,request.result);if(!--left)done(result);}catch(error){fail(error);}};}}
    function changed(scope,revision){initial=null;const value={type:'write',scope,revision,id:nonce()};lastSignal=value.id;storage.setItem(signalKey,JSON.stringify(value));channel?.postMessage(value);}
    async function discard(scope){await transact(scope,['meta','messages'],'readwrite',tx=>{const meta=tx.objectStore('meta'),request=meta.get('ui');request.onsuccess=()=>{meta.clear();if(request.result)meta.put(request.result,'ui');};tx.objectStore('messages').clear();});invalidate();applied.clear();}
    // A reload can end the document before IndexedDB commits. Only journal
    // the *operation* in this tab while the corresponding write is in flight.
    // Never copy draft text, message bodies or attachments into sessionStorage.
    const draftExitKey='pipi.draft-transition.v1';
    function protectDraft(scope,clean,roleOnly,stamp){
      const id=clean.route.arg;
      if(!id||clean.route.name!=='chat'||roleOnly&&id!==roleOnly||uiScope!==scope||uiTicket!==stamp)return;
      const row=uiDrafts.get(id),before=row?.value,after=clean.drafts.find(d=>d.roleId===id);
      const quote=after?.quote||'',clearText=!!before?.text&&!after?.text;
      if(!clearText&&quote===(before?.quote||''))return;
      if(after?.text&&after.text!==before?.text)return;
      const onExit=event=>{
        if(event.persisted||stamp!==ticket()||scope!==peekScope()||uiScope!==scope)return;
        const change={scope,stamp,id,version:row?.version||0,quote,clearText,at:now()};
        try{eventTarget.sessionStorage.setItem(draftExitKey,JSON.stringify(change));}catch{}
      };
      eventTarget?.addEventListener?.('pagehide',onExit);
      return ()=>eventTarget?.removeEventListener?.('pagehide',onExit);
    }
    function takeDraftChange(scope){
      try{
        const tab=eventTarget?.sessionStorage,raw=tab?.getItem(draftExitKey);
        if(!raw)return;
        tab.removeItem(draftExitKey);
        const change=JSON.parse(raw),age=now()-change.at;
        if(change.scope===scope&&change.stamp===ticket()&&age>=0&&age<=30000&&
          typeof change.id==='string'&&typeof change.quote==='string'&&change.quote.length<=200&&
          typeof change.clearText==='boolean'&&Number.isSafeInteger(change.version))return change;
      }catch{}
    }
    function recoverDraft(tx,result,change){
      const rows=result.uiRecords;
      if(!Array.isArray(rows)||!result.checkpoint?.state?.roles?.some(r=>r.id===change.id))return;
      const index=rows.findIndex(r=>r.kind==='draft'&&r.roleId===change.id),prev=rows[index];
      // A newer write by another window (including a deletion) always wins.
      if((prev?.version||0)!==change.version)return;
      const clock=rows.find(r=>r.kind==='clock');
      if(!clock)return;
      const draft={text:'',...(!change.clearText&&prev?.value),roleId:change.id,quote:change.quote};
      const value=draft.text||draft.quote?draft:null;
      const next={kind:'draft',roleId:change.id,version:++clock.version,value,deleted:!value};
      if(index<0)rows.push(next);else rows[index]=next;
      const store=tx.objectStore('drafts');
      store.put(next,uiRecordKey(next));store.put(clock,'clock');
      tx.objectStore('meta').put(rows,'ui');
    }
    async function load(scope){
      if(!available||!scopeValid(scope)||peekScope()!==scope)return null;
      const change=takeDraftChange(scope);
      const data=await transact(scope,change?['meta','drafts']:['meta'],change?'readwrite':'readonly',(tx,done,fail)=>{
        const result={},meta=tx.objectStore('meta'),request=meta.get('checkpoint'),ui=meta.get('ui');
        request.onsuccess=()=>result.checkpoint=request.result;
        ui.onsuccess=()=>{try{
          result.uiRecords=ui.result;
          if(change)recoverDraft(tx,result,change);
        }catch(error){fail(error);}};
        return result;
      });
      if(data.uiRecords===undefined||data.checkpoint&&!Array.isArray(data.checkpoint.heads)){
        const migrated=await transact(scope,['meta','messages','drafts'],'readwrite',(tx,done,fail)=>{
          const result={uiRecords:[]},meta=tx.objectStore('meta'),request=meta.get('checkpoint'),drafts=tx.objectStore('drafts').getAll();
          drafts.onsuccess=()=>{const ids=result.checkpoint?new Set(result.checkpoint.state.roles.map(role=>role.id)):null;result.uiRecords=drafts.result.filter(row=>{if(!uiRecord(row))return false;if(row.deleted&&row.roleId&&ids&&!ids.has(row.roleId)){tx.objectStore('drafts').delete(uiRecordKey(row));return false;}return true;});meta.put(result.uiRecords,'ui');};
          request.onsuccess=()=>{try{
          const record=request.result;result.checkpoint=record;if(!record||Array.isArray(record.heads))return;
          // v1 used message IDs in meta. Upgrade only its heads by point lookup.
          collect(tx.objectStore('messages'),(record.pages||[]).map(page=>page.headId).filter(Boolean),heads=>{
            const clock=(record.storageRevision||0)+1;
            record.heads=[...heads.values()].filter(Boolean);record.storageRevision=clock;
            record.pages=record.pages.map(page=>{meta.put({...page,version:clock},'role:'+page.roleId);return {roleId:page.roleId,headId:page.headId,count:page.ids.length,loaded:page.loaded,hasMore:page.hasMore,detached:page.detached,visited:page.visited,version:clock};});
            meta.put(record,'checkpoint');meta.put(clock,'revision');
          },fail);
          }catch(error){fail(error);}};return result;
        });Object.assign(data,migrated);
      }
      let cached=null;
      if(data.checkpoint){try{
        const input=data.checkpoint,heads=new Map((input.heads||[]).map(row=>[row.id,message(row)]));
        if(input.pages.some(page=>page.headId&&!heads.has(page.headId)))throw Error('本机会话预览缺失');
        const clean=checkpoint({...input,pages:input.pages.map(page=>({...page,rows:[],loaded:false,head:heads.get(page.headId)||null}))},now());
        cached={...clean,state:{...clean.state,messages:clean.rows},pages:input.pages.map(page=>({...page,rows:[],loaded:false,cached:page.count>0,head:heads.get(page.headId)||null}))};delete cached.rows;
      }catch(error){await discard(scope);}}
      const records=data.uiRecords.filter(uiRecord);
      const view=records.find(row=>row.kind==='view'),drafts=records.filter(row=>row.kind==='draft'&&!row.deleted).map(row=>row.value),chats=records.filter(row=>row.kind==='reading'&&!row.deleted).map(row=>row.value);
      const displayUi=records.length?ui({...view?.value,drafts,chats}):null;
      if(uiScope!==scope){uiScope=scope;uiTicket=ticket();uiView=view?.value||null;uiViewVersion=view?.version||0;uiDrafts=new Map(data.uiRecords.filter(row=>row.kind==='draft').map(row=>[row.roleId,{value:row.deleted?null:row.value,version:row.version}]));uiReadings=new Map(data.uiRecords.filter(row=>row.kind==='reading').map(row=>[row.roleId,{value:row.deleted?null:row.value,version:row.version}]));}
      return cached||displayUi?{scope,checkpoint:cached,ui:displayUi}:null;
    }
    async function loadRole(scope,roleId){
      if(!available||!scopeValid(scope)||peekScope()!==scope)throw stale();
      if(typeof roleId!=='string'||!roleId)throw Error('本机缓存好友无效');
      const value=await transact(scope,['meta','messages'],'readonly',(tx,done)=>{
        const out={},meta=tx.objectStore('meta'),checkpoint=meta.get('checkpoint'),role=meta.get('role:'+roleId),rows=tx.objectStore('messages').index('byRole').getAll(roleId);
        checkpoint.onsuccess=()=>out.checkpoint=checkpoint.result;role.onsuccess=()=>out.role=role.result;rows.onsuccess=()=>out.rows=rows.result;return out;
      });
      const record=value.checkpoint,page=record?.pages.find(page=>page.roleId===roleId);if(!record||!page||!record.state.roles.some(role=>role.id===roleId))return null;
      if(now()-record.at>maxAge||record.at>now()+60000){await discard(scope);return null;}
      const ids=value.role?.ids||[],byId=new Map(value.rows.map(row=>[row.id,row]));
      if(ids.some(id=>!byId.has(id))||ids.length>limit){await discard(scope);return null;}
      const rows=ids.map(id=>message(byId.get(id))),head=record.heads.find(row=>row.id===page.headId)||null;
      if(cacheRevision!==record.storageRevision)fingerprints.clear();
      for(const row of rows)fingerprints.set(row.id,JSON.stringify(row));cacheRevision=record.storageRevision;
      // Earlier caches omitted the attempt ID. Keep them readable offline
      // and refresh this conversation's page on entry once online.
      const missingAttempt=rows.some(m=>m.sender==='user'&&m.status==='error'&&!m.failureId);
      return {roleId,rows,head,loaded:page.loaded&&rows.length>0&&!missingAttempt,hasMore:page.hasMore,detached:false,visited:page.visited,epoch:record.epoch,revision:record.revision};
    }
    async function bind(scope,expected=ticket()){
      if(!scopeValid(scope))throw Error('本机缓存登录范围无效');if(!available)return null;
      if(expected!==ticket())throw stale();
      await whenCleared(scope);if(expected!==ticket())throw stale();
      const old=peekScope();if(old&&old!==scope){const clearing=clear(old),next=ticket();await clearing;if(next!==ticket())throw stale();}
      boundScope=scope;boundTicket=ticket();storage.setItem(pointerKey,JSON.stringify({scope,ticket:boundTicket}));
      return load(scope);
    }
    async function recoverNativeScope(scope){
      if(!available||!scopeValid(scope)||storage.getItem('pipi.logout-pending')||storage.getItem(pendingPrefix+scope))return null;
      const own=generation,stamp=ticket();let expectedPointer=storage.getItem(pointerKey);
      const reading={scope,cancelled:false};
      const active=()=>{if(reading.cancelled||own!==generation||stamp!==ticket()||boundScope||storage.getItem(pointerKey)!==expectedPointer||storage.getItem('pipi.logout-pending')||storage.getItem(pendingPrefix+scope))throw stale();};
      active();nativeReading=reading;
      try{
      // A killed WebView may retain the newer IDB transaction and restore an
      // older localStorage pointer. The native HTML scope is already bound to
      // this origin's current cookie and snapshot; inspect only that database.
      const record=await transact(scope,['meta'],'readonly',tx=>{
        const result={},request=tx.objectStore('meta').get('checkpoint');request.onsuccess=()=>result.value=request.result;return result;
      },{unbound:true});
      active();if(!record.value)return null;
      const input=record.value;if(input.scope!==scope||!Array.isArray(input.heads))return null;
      const heads=new Map(input.heads.map(row=>[row.id,message(row)]));
      if(input.pages.some(page=>page.headId&&!heads.has(page.headId)))throw Error('本机会话预览缺失');
      checkpoint({...input,pages:input.pages.map(page=>({...page,rows:[],loaded:false,head:heads.get(page.headId)||null}))},now());
      active();expectedPointer=JSON.stringify({scope,ticket:stamp});storage.setItem(pointerKey,expectedPointer);
      const restored=await load(scope);active();return restored;
      }finally{if(nativeReading===reading)nativeReading=null;}
    }
    function preload(nativeScope){if(!initial)initial=Promise.resolve().then(()=>{const scope=peekScope();return scopeValid(nativeScope)&&nativeScope!==scope?recoverNativeScope(nativeScope):scope?load(scope):null;}).catch(error=>{initial=null;throw error;});return initial;}
    async function saveCheckpoint(scope,input){
      const clean=checkpoint({...input,scope,pages:[]},now()),prepared=new Map(),roleIds=new Set(clean.state.roles.map(role=>role.id)),checkedIds=new Set(),headIds=new Set();
      for(const page of input.pages){
        if(!object(page)||!roleIds.has(page.roleId)||!Array.isArray(page.rows))throw Error('本机聊天窗口格式无效');
        const cachedWindow=windows.get(page.rows);if(cachedWindow&&cachedWindow.roleId!==page.roleId)throw Error('本机聊天窗口所属好友不一致');let rows=cachedWindow?.rows;
        // message-pages replaces only a changed role's retained array.
        if(!rows){rows=page.rows.slice(-limit).map(row=>{const value=message(row);if(value.roleId!==page.roleId)throw Error('本机聊天窗口所属好友不一致');if(checkedIds.has(value.id))throw Error('本机缓存消息重复');checkedIds.add(value.id);return {value,fingerprint:JSON.stringify(value)};});windows.set(page.rows,{roleId:page.roleId,rows});}
        const head=page.head?message(page.head):null;
        if(head){if(headIds.has(head.id))throw Error('本机缓存消息重复');headIds.add(head.id);}
        if(head&&head.roleId!==page.roleId||rows.length&&rows.at(-1).value.id!==head?.id)throw Error('本机近期聊天窗口缺失会话末尾');
        if(prepared.has(page.roleId))throw Error('本机缓存好友重复');
        prepared.set(page.roleId,{...page,rows,head,headId:head?.id||'',reference:page.rows});
      }
      let changes=input.changes&&Number.isSafeInteger(input.changes.fromRevision)?{fromRevision:input.changes.fromRevision,revision:input.changes.revision,upserts:(input.changes.upsertMessages||[]).map(message),deleted:new Set(input.changes.deleteMessageIds||[])}:null;
      const result=await transact(scope,['meta','messages','drafts'],'readwrite',(tx,done,fail)=>{
        const meta=tx.objectStore('meta'),messages=tx.objectStore('messages'),before=meta.get('checkpoint'),revision=meta.get('revision');let read=0;
        before.onsuccess=revision.onsuccess=()=>{if(++read<2)return;try{
          const previous=before.result;
          if(previous?.epoch===clean.epoch&&previous.revision>clean.revision){done(false);return;}
          const late=previous&&previous.at>clean.at;
          if(late){
            // Another window committed first. Only fill missing history for
            // identical server data. Keep its newer metadata and reading state.
            if(previous.epoch!==clean.epoch||previous.revision!==clean.revision){done(false);return;}
            const existing=new Map(previous.pages.map(p=>[p.roleId,p]));
            const latest=new Map((previous.heads||[]).map(m=>[m.roleId,m]));
            for(const [id,page]of prepared){
              const known=existing.get(id),head=latest.get(id);
              if(!page.loaded||page.rows.length<2||!head||head.id!==page.headId||
                known?.headId!==page.headId||known.count>1){prepared.delete(id);continue;}
              page.head=head;
            }
            if(!prepared.size){done(false);return;}
            Object.assign(clean,previous);
            roleIds.clear();for(const role of previous.state.roles)roleIds.add(role.id);
            changes=null;
          }
          const covered=previous?.epoch===clean.epoch&&(previous.revision===clean.revision||changes&&changes.fromRevision<=previous.revision&&changes.revision===clean.revision);
          const diskRevision=revision.result||previous?.storageRevision||0,clock=diskRevision+1,oldPages=new Map((covered?previous.pages:[]).map(page=>[page.roleId,page])),pages=new Map(),heads=new Map((covered?previous.heads||[]:[]).map(row=>[row.roleId,row])),work=new Set(),updates=new Map();
          if(cacheRevision!==diskRevision)fingerprints.clear();
          if(!covered){messages.clear();fingerprints.clear();for(const page of previous?.pages||[])meta.delete('role:'+page.roleId);applied.clear();}
          for(const [id,page]of oldPages)if(roleIds.has(id))pages.set(id,{...page});else{work.add(id);heads.delete(id);}
          for(const [id,page]of prepared){
            const old=oldPages.get(id),seen=applied.get(id);if(page.head)heads.set(id,page.head);else heads.delete(id);
            const retain=old?.loaded&&(old.count>1||old.hasMore===false)&&old.headId===page.headId&&!page.loaded;
            pages.set(id,{...old,roleId:id,headId:page.headId,visited:Math.max(page.visited||0,old?.visited||0),hasMore:retain?old.hasMore:page.hasMore===true||page.reference.length>limit,detached:page.detached===true,loaded:retain||page.loaded===true,count:old?.count||0});
            if(!old||old.headId!==page.headId||page.rows.length&&(seen?.reference!==page.reference||seen.version!==old.version))work.add(id);
          }
          for(const row of covered&&changes?changes.upserts:[]){if(roleIds.has(row.roleId)){work.add(row.roleId);updates.set(row.id,row);}}
          collect(messages,covered&&changes?[...changes.deleted]:[],deleted=>{
            for(const row of deleted.values())if(row)work.add(row.roleId);
            collect(meta,[...work].map(id=>'role:'+id),records=>{
              const roles=new Map();
              const build=id=>{
                const incoming=prepared.get(id),old=covered?records.get('role:'+id):null,prior=old?.ids||oldPages.get(id)?.ids||[];
                if(!roleIds.has(id)){roles.set(id,{prior,ids:[],values:new Map()});return;}
                const page=pages.get(id)||{roleId:id,headId:'',visited:0,loaded:false,hasMore:false,count:0};pages.set(id,page);
                const incomingIds=incoming?.rows.map(row=>row.value.id)||[];
                const preserve=oldPages.get(id)?.loaded&&oldPages.get(id)?.headId===incoming?.headId&&prior.some(key=>key!==incoming?.headId&&!incomingIds.includes(key)&&!changes?.deleted.has(key));
                const overlap=incomingIds.length&&prior.includes(incomingIds[0])&&incomingIds.includes(oldPages.get(id)?.headId);
                let ids=overlap?[...prior.slice(0,prior.indexOf(incomingIds[0])),...incomingIds]:incoming&&!preserve?incomingIds:prior.slice();
                if(covered&&changes)ids=ids.filter(id=>!changes.deleted.has(id));
                if(page.headId&&!ids.includes(page.headId))ids.push(page.headId);
                ids=ids.slice(-limit);const values=new Map((incoming?.rows||[]).map(row=>[row.value.id,row]));
                if(incoming?.head)values.set(incoming.head.id,{value:incoming.head,fingerprint:JSON.stringify(incoming.head)});
                for(const [key,row]of updates)if(row.roleId===id&&ids.includes(key))values.set(key,{value:row,fingerprint:JSON.stringify(row)});
                page.count=ids.length;page.loaded=preserve?ids.length>0:page.loaded&&ids.length>0;if(preserve)page.hasMore=oldPages.get(id).hasMore;
                roles.set(id,{prior,ids,values});
              };
              for(const id of work)build(id);
              let room=Math.max(0,budget-[...pages.values()].filter(page=>page.headId).length);const trim=[];
              for(const page of [...pages.values()].sort((a,b)=>(b.roleId===clean.active)-(a.roleId===clean.active)||b.visited-a.visited)){
                const count=Math.min(Math.max(0,page.count-(page.headId?1:0)),limit-(page.headId?1:0),room);room-=count;page.keep=count+(page.headId?1:0);
                if(page.keep<page.count&&!roles.has(page.roleId))trim.push(page.roleId);
              }
              collect(meta,trim.map(id=>'role:'+id),extra=>{
                for(const [key,value]of extra)records.set(key,value);for(const id of trim)build(id);
                const saved=[];
                for(const [id,role]of roles){
                  const page=pages.get(id);if(!page){for(const key of role.prior){messages.delete(key);fingerprints.delete(key);}const prior=applied.get(id);if(prior)windows.delete(prior.reference);applied.delete(id);meta.delete('role:'+id);continue;}
                  const count=page.keep??role.ids.length,head=page.headId,take=Math.max(0,count-(head?1:0));let ids=take?role.ids.filter(key=>key!==head).slice(-take):[];if(head)ids.push(head);
                  if(ids.length<role.ids.length)page.hasMore=true;page.count=ids.length;page.version=clock;delete page.keep;
                  const kept=new Set(ids);for(const key of role.prior)if(!kept.has(key)){messages.delete(key);fingerprints.delete(key);}
                  for(const [key,row]of role.values)if(kept.has(key)){
                    if(fingerprints.get(key)===row.fingerprint)continue;
                    const request=messages.get(key);request.onsuccess=()=>{try{if(request.result&&request.result.roleId!==row.value.roleId)throw Error('本机缓存消息重复');if(!same(row.value,request.result))messages.put(row.value);}catch(error){fail(error);}};saved.push([key,row.fingerprint]);
                  }
                  meta.put({roleId:id,ids,version:clock},'role:'+id);
                }
                for(const page of pages.values())delete page.keep;
                const {rows,...record}=clean;record.pages=[...pages.values()];record.heads=[...heads.values()].filter(row=>roleIds.has(row.roleId));record.storageRevision=clock;
                // Retain already cached receipt metadata when another role is unloaded.
                const transactions=new Map((covered?previous.state.wallet?.transactions||[]:[]).filter(row=>roleIds.has(row.roleId)||row.roleDeleted===true).map(row=>[row.id,row]));
                if(!late)for(const row of input.state.wallet?.transactions||[])if(roleIds.has(row.roleId)||row.roleDeleted===true)transactions.set(row.id,pick(row,transactionFields));
                record.state.wallet.transactions=[...transactions.values()];meta.put(record,'checkpoint');meta.put(clock,'revision');
                const completed={clock,saved,pages:record.pages,removed:[]};
                if(previous?.state.roles.some(role=>!roleIds.has(role.id))){
                  const request=meta.get('ui');request.onsuccess=()=>{try{const records=(request.result||[]).filter(uiRecord),kept=[];for(const row of records){if(row.roleId&&!roleIds.has(row.roleId)){tx.objectStore('drafts').delete(uiRecordKey(row));completed.removed.push(row.roleId);}else kept.push(row);}meta.put(kept,'ui');done(completed);}catch(error){fail(error);}};
                }else done(completed);
              },fail);
            },fail);
          },fail);
        }catch(error){fail(error);}};
      },{write:true});
      if(result){cacheRevision=result.clock;for(const id of result.removed){uiDrafts.delete(id);uiReadings.delete(id);}for(const [id,value]of result.saved)fingerprints.set(id,value);for(const page of result.pages){const input=prepared.get(page.roleId);if(input)applied.set(page.roleId,{reference:input.reference,version:page.version});}changed(scope,result.clock);emit('pipi-cache-saved',scope,{revision:clean.revision});}return !!result;
    }
    function saveUi(scope,input,roleOnly='',immediate=false){
      const clean=ui(input),own=generation,stamp=ticket();
      const unprotect=immediate&&protectDraft(scope,clean,roleOnly,stamp);
      const task=uiTail.catch(()=>{}).then(async()=>{
        if(!available)return false;if(own!==generation||stamp!==ticket()||peekScope()!==scope||uiScope===scope&&uiTicket!==stamp)throw stale();
        if(uiScope!==scope)await load(scope);
        const equal=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null),patches=[];
        const view={route:clean.route,stack:clean.stack,chatsTop:clean.chatsTop,contactsTop:clean.contactsTop,...(clean.skin?{skin:clean.skin}:{}),...(typeof clean.mediaThumbnails==='boolean'?{mediaThumbnails:clean.mediaThumbnails}:{})};
        // A bubble shares the account cache, but never owns the main window's route or other drafts.
        if(!roleOnly&&!equal(uiView,view))patches.push({kind:'view',key:'view',version:uiViewVersion,value:view});
        for(const [kind,values,base]of [['draft',clean.drafts,uiDrafts],['reading',clean.chats,uiReadings]]){
          const next=new Map(values.filter(row=>kind!=='draft'||row.text||row.quote).map(row=>[row.roleId,row]));
          for(const id of roleOnly?[roleOnly]:new Set([...base.keys(),...next.keys()])){const previous=base.get(id),value=next.get(id)||null;if(!equal(previous?.value,value))patches.push({kind,roleId:id,key:kind+':'+id,version:previous?.version||0,value});}
        }
        const result=await transact(scope,['meta','drafts'],'readwrite',(tx,done,fail)=>{
          const store=tx.objectStore('drafts'),meta=tx.objectStore('meta'),request=meta.get('ui'),checkpoint=meta.get('checkpoint');let read=0;
          request.onsuccess=checkpoint.onsuccess=()=>{if(++read<2)return;try{
            const current=new Map((request.result||[]).filter(uiRecord).map(row=>[uiRecordKey(row),row]));let clock=current.get('clock')?.version||0,allSaved=true,writes=0;const accepted=[],removed=[],allowed=checkpoint.result?new Set(checkpoint.result.state.roles.map(role=>role.id)):null;
            for(const [key,row]of current)if(row.roleId&&allowed&&!allowed.has(row.roleId)){store.delete(key);current.delete(key);removed.push(row.roleId);writes++;}
            for(const patch of patches){if(patch.roleId&&allowed&&!allowed.has(patch.roleId)){if(patch.value)allSaved=false;removed.push(patch.roleId);continue;}const previous=current.get(patch.key);if(patch.kind!=='view'&&(previous?.version||0)!==patch.version){if(!equal(previous?.deleted?null:previous?.value,patch.value))allSaved=false;else if(previous)accepted.push(previous);continue;}
              const record={kind:patch.kind,roleId:patch.roleId,version:++clock,value:patch.value,deleted:patch.value===null};store.put(record,patch.key);current.set(patch.key,record);accepted.push(record);
              writes++;
            }
            if(writes){const record={kind:'clock',version:clock};store.put(record,'clock');current.set('clock',record);meta.put([...current.values()],'ui');}done({allSaved,accepted,removed});
          }catch(error){fail(error);}};
        });
        for(const id of result.removed){uiDrafts.delete(id);uiReadings.delete(id);}for(const record of result.accepted){if(record.kind==='view'){uiView=record.value;uiViewVersion=record.version;}else (record.kind==='draft'?uiDrafts:uiReadings).set(record.roleId,{value:record.value,version:record.version});}
        return result.allSaved;
      });
      if(unprotect)task.then(unprotect,unprotect);
      uiTail=task;return task;
    }
    if(available)for(let index=0;index<storage.length;index++){const key=storage.key(index);if(key?.startsWith(pendingPrefix)&&scopeValid(key.slice(pendingPrefix.length)))clearPhysical(key.slice(pendingPrefix.length)).catch(error=>console.warn('本机缓存清理将于下次启动重试',error));}
    // Separate stores, never included in checkpoint eviction or page-cache
    // cleanup. The session pointer and generation still gate every transaction.
    // Adopt the already versioned cache database, including unsent records
    // from earlier releases. Never open a second outbox or migrate attachments.
    async function outboxTransaction(scope,names,mode,work){
      const Dexie=globalThis.Dexie;
      if(!Dexie)return transact(scope,names,mode,work);
      const own=generation,stamp=ticket();
      const check=()=>{if(own!==generation||stamp!==ticket()||peekScope()!==scope)throw stale();};
      check();
      const native=await open(scope);
      const database=new Dexie(native.name,{indexedDB,IDBKeyRange:globalThis.IDBKeyRange,autoOpen:false});
      let result,entry,failure;
      try{
        await database.open();
        check();
        await database.transaction(mode==='readonly'?'r':'rw',names,transaction=>{
          check();
          const tx=transaction.idbtrans;
          transactions.add(entry={scope,tx});
          result=work(tx,value=>{result=value;},error=>{failure=error;transaction.abort();});
        });
        check();
        return result;
      }catch(error){throw failure||error;}
      finally{transactions.delete(entry);database.close();}
    }
    async function outbox(scope,command){
      if(!available||!scopeValid(scope)||storage.getItem('pipi.logout-pending'))throw stale();
      const {op,namespace,roleId,id,previous,stamp,row}=command;
      const read=op==='list'||op==='identity';
      const result=await outboxTransaction(scope,['outbox','attachments'],read?'readonly':'readwrite',(tx,done,fail)=>{
        const records=tx.objectStore('outbox'),media=tx.objectStore('attachments');
        const key=value=>JSON.stringify([namespace,roleId,value]);
        const get=(store,k,cb)=>{const req=store.get(k);req.onsuccess=()=>{try{cb(req.result);}catch(e){fail(e);}};};
        if(op==='bind'){records.put(command.identity,'identity');return true;}
        if(op==='identity'){get(records,'identity',done);return;}
        if(op==='list'||op==='clear'){
          const request=records.openCursor(),rows=[];
          request.onsuccess=()=>{
            try{
              const cursor=request.result;
              if(!cursor){done(op==='list'?rows:true);return;}
              const data=cursor.value;
              if(cursor.key!=='identity'&&data.namespace===namespace&&(!roleId||data.roleId===roleId)){
                if(op==='clear'){media.delete(cursor.key);cursor.delete();}
                else {get(media,cursor.key,bytes=>{rows.push({...data,...bytes});cursor.continue();});return;}
              }
              cursor.continue();
            }catch(error){fail(error);}
          };
          return;
        }
        get(records,key(previous||id),current=>{
          if(op==='remove'){
            if(!current)return done(false);
            records.delete(key(id));media.delete(key(id));return done(true);
          }
          if((current?.stamp||'')!==(stamp||'')||previous&&!current)return done(false);
          if(previous&&previous!==id){records.delete(key(previous));media.delete(key(previous));}
          const {image,imageMeta,audio,...details}=row;
          const method=previous&&previous!==id||!current?'add':'put';
          records[method]({...details,client_msg_id:id,namespace},key(id));
          media.put({image,imageMeta,audio},key(id));
          done(true);
        });
      });
      if(result&&!read&&op!=='bind'){
        const value={type:'outbox',scope,id:nonce()};lastSignal=value.id;
        try{channel?.postMessage(value);storage.setItem(signalKey,JSON.stringify(value));}catch{}
      }
      return result;
    }
    return {outbox,get available(){return available&&!unavailable;},peekScope,ticket,preload,load,loadRole,bind,saveCheckpoint,saveUi,clear,whenCleared,get scope(){return boundScope;},get recoveringScope(){return nativeReading&&!nativeReading.cancelled?nativeReading.scope:'';},get generation(){return generation;},close(){channel?.close();for(const scope of connections.keys())close(scope);}};
  }
  const api={create,checkpoint,displayState,message,ui,version,dbVersion,maxAge,limit,budget};
  if(typeof module==='object')module.exports=api;
  else{
    let storage,database;
    try{storage=globalThis.localStorage;storage?.getItem('pipi.logout-pending');}
    catch(error){if(error.name!=='SecurityError')throw error;storage=undefined;}
    try{database=globalThis.indexedDB;}catch(error){if(error.name!=='SecurityError')throw error;}
    globalThis.PipiLocalCache=create({indexedDB:database,storage,eventTarget:globalThis,BroadcastChannel:globalThis.BroadcastChannel});
    const cache=globalThis.PipiLocalCache,controller=new AbortController(),stamp=cache.ticket();let consumed=false;
    const cancel=()=>{if(stamp!==cache.ticket())controller.abort();};
    const assertTicket=()=>{if(stamp!==cache.ticket())throw Object.assign(Error('登录状态已变化'),{stale:true});};
    let statusTimedOut=false;
    // Leave time for a fresh status request and the first sync inside the
    // 30-second boot budget when the preloaded connection never responds.
    const timer=setTimeout(()=>{statusTimedOut=true;controller.abort();},6000),statusStartedAt=performance.now();
    const status=fetch('/api/status',{credentials:'same-origin',cache:'no-store',signal:controller.signal}).then(async response=>{
      const body=await response.text();
      return {ok:response.ok,status:response.status,headers:response.headers,json:async()=>{assertTicket();return JSON.parse(body);}};
    }).catch(error=>{assertTicket();if(statusTimedOut)throw Object.assign(Error('网络超时，请重试'),{code:'NETWORK_TIMEOUT'});throw error;}).finally(()=>{clearTimeout(timer);globalThis.removeEventListener('pipi-cache-cleared',cancel);});
    status.catch(()=>{});
    cache.startedAt=startedAt;cache.statusStartedAt=statusStartedAt;globalThis.addEventListener('pipi-cache-cleared',cancel);
    const nativeScope=/\bPipiPhoneAndroid\/1(?:\.|\b)/.test(navigator.userAgent)?globalThis.document?.querySelector?.('meta[name="pipi-offline-scope"]')?.content:undefined;
    cache.preload(nativeScope).catch(error=>console.warn('本机聊天缓存读取失败',error));
    cache.takeStatus=()=>{if(consumed)return null;consumed=true;if(stamp!==cache.ticket()){controller.abort();return null;}return status;};
    // A fresh browser has no local conversations to paint. Start the same
    // authenticated first page while its application script is downloading.
    if(cache.available&&!cache.peekScope()&&!storage.getItem('pipi.logout-pending')&&!/PipiPhoneAndroid\/|; wv\)/.test(navigator.userAgent)){
      const reading=new AbortController();
      const invalidate=()=>{if(stamp!==cache.ticket())reading.abort();};
      globalThis.addEventListener('pipi-cache-cleared',invalidate);
      const expiresAt=Date.now()+15000;
      const timeout=setTimeout(()=>{firstPage=null;reading.abort();},15000);
      let firstPage=status.then(async response=>{
        if(!response.ok)return null;
        const info=await response.json();
        if(!info.scopedStartupSync||!info.authenticated||!scopeValid(info.appSessionScope)||reading.signal.aborted)return null;
        const headers={'X-Pipi-Message-Coverage':'pages','X-Pipi-For-Session':info.appSessionScope};
        const next=await fetch('/api/sync',{credentials:'same-origin',cache:'no-store',headers,signal:reading.signal});
        return next.ok?{scope:info.appSessionScope,value:await next.json()}:null;
      }).catch(()=>null).finally(()=>{
        // Failed speculative reads are retried by the normal sync request.
        globalThis.removeEventListener('pipi-cache-cleared',invalidate);
      });
      cache.takeStartupSync=async(scope,signal)=>{
        const pending=firstPage;firstPage=null;
        if(!pending)return null;
        const abort=()=>reading.abort();
        if(signal?.aborted||Date.now()>=expiresAt)abort();
        signal?.addEventListener('abort',abort,{once:true});
        try{
          const result=await pending;
          return result&&!reading.signal.aborted&&Date.now()<expiresAt&&result.scope===scope&&stamp===cache.ticket()?result.value:null;
        }finally{clearTimeout(timeout);signal?.removeEventListener('abort',abort);}
      };
    }
  }
})();
