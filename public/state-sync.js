// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  function createIndex(){
    const empty=[],index={messagesByRole:new Map(),messagesById:new Map(),rolesById:new Map(),transactionsById:new Map()};
    let messages,roles,transactions;
    function clear(){messages=roles=transactions=undefined;for(const map of Object.values(index))map.clear();}
    function read(state){
      const nextMessages=state.messages||empty,nextRoles=state.roles||empty,nextTransactions=state.wallet?.transactions||empty;
      if(messages!==nextMessages){
        const grouped=new Map(),byId=new Map();
        for(const message of nextMessages){let rows=grouped.get(message.roleId);if(!rows)grouped.set(message.roleId,rows=[]);rows.push(message);byId.set(message.id,message);}
        for(const [id,rows]of grouped){const previous=index.messagesByRole.get(id);if(previous?.length===rows.length&&rows.every((message,position)=>message===previous[position]))grouped.set(id,previous);}
        index.messagesByRole=grouped;index.messagesById=byId;messages=nextMessages;
      }
      if(roles!==nextRoles){index.rolesById=new Map(nextRoles.map(role=>[role.id,role]));roles=nextRoles;}
      if(transactions!==nextTransactions){index.transactionsById=new Map(nextTransactions.map(transaction=>[transaction.id,transaction]));transactions=nextTransactions;}
      return index;
    }
    return {read,clear};
  }
  function create({request,getEpoch=()=>0,paged=false,pageSize=80,budget=8000,scope='',cache=globalThis.PipiLocalCache}) {
    const pages=paged?(typeof module==='object'?require('./message-pages.js'):globalThis.PipiMessagePages).create({pageSize,budget}):null;
    const parts=()=>snapshot?.engine?{'X-Pipi-Engine-Parts':'1'}:{};
    const coverage={'X-Pipi-Message-Coverage':'pages'},pageUpdates=new WeakMap();
    let count=null;
    let snapshot=null,cursor='',cursorRevision=-1,serverEpoch='',generation=0,resetVersion=0,tail=Promise.resolve();
    const epochReplacements=new WeakSet();
    const controllers=new Set();
    let confirmed=true,completeMetadata=true,cacheVersion=0,savedVersion=-1,scheduledVersion=-1,cacheAt=Date.now(),pendingSave=Promise.resolve(true),pendingChanges=null;
    function dirty(){cacheVersion++;cacheAt=Date.now();}
    function checkpoint(){return pages&&snapshot&&cursor&&scope?{schema:1,scope,at:cacheAt,paged:true,epoch:serverEpoch,cursor,revision:cursorRevision,count,active:pages.active,state:snapshot,pages:pages.checkpoint(),...(pendingChanges?{changes:{fromRevision:pendingChanges.fromRevision,revision:cursorRevision,upsertMessages:[...pendingChanges.upserts.values()],deleteMessageIds:[...pendingChanges.deleted]}}:{})}:null;}
    function recordChanges(delta){
      if(!delta.changes.engine&&!delta.changes.upsertMessages.length&&!delta.changes.deleteMessageIds.length&&!Object.keys(delta.changes.replace).length)return;
      if(!pendingChanges||pendingChanges.epoch!==delta.epoch)pendingChanges={epoch:delta.epoch,fromRevision:delta.fromRevision,upserts:new Map(),deleted:new Set()};
      for(const id of delta.changes.deleteMessageIds){pendingChanges.upserts.delete(id);pendingChanges.deleted.add(id);}
      for(const row of delta.changes.upsertMessages){pendingChanges.deleted.delete(row.id);pendingChanges.upserts.set(row.id,row);}
    }
    function persist(){
      if(!cache?.available||!confirmed||!scope)return Promise.resolve(false);
      if(savedVersion===cacheVersion)return Promise.resolve(true);
      if(scheduledVersion===cacheVersion)return pendingSave;
      const value=checkpoint();if(!value)return Promise.resolve(false);
      const ownVersion=cacheVersion,ownGeneration=generation;scheduledVersion=ownVersion;
      pendingSave=cache.saveCheckpoint(scope,value).then(saved=>{if(ownGeneration===generation){if(saved){savedVersion=Math.max(savedVersion,ownVersion);if(cacheVersion===ownVersion)pendingChanges=null;}else if(scheduledVersion===ownVersion)scheduledVersion=-1;}return saved;},error=>{if(ownGeneration===generation&&scheduledVersion===ownVersion)scheduledVersion=-1;throw error;});
      return pendingSave;
    }
    function saveLater(){persist().catch(error=>{if(!error.stale)console.warn('本机聊天快照保存失败',error);});}
    const stale=()=>Object.assign(new Error('登录状态已变化，请重新操作'),{stale:true});
    function interrupt(){generation++;for(const controller of controllers)controller.abort();controllers.clear();tail=Promise.resolve();}
    function reset(){resetVersion++;interrupt();pages?.clear();pages?.setActive(null);count=null;snapshot=null;cursor='';cursorRevision=-1;serverEpoch='';scope='';completeMetadata=true;confirmed=true;cacheVersion=0;savedVersion=-1;scheduledVersion=-1;pendingChanges=null;}
    function observe(next){if(!pages&&next&&Array.isArray(next.messages)&&(!snapshot||next.revision>=snapshot.revision))snapshot=next;}
    function replaces(next){return next===snapshot&&epochReplacements.has(next);}
    function headers(){
      if(pages)return {...coverage,'X-Pipi-State-Mode':'delta',...(cursor&&snapshot?{'X-Pipi-Sync-Cursor':cursor,...parts()}:{})};
      return cursor&&snapshot?{'X-Pipi-State-Mode':'delta','X-Pipi-Sync-Cursor':cursor,...parts()}:{};
    }
    function enqueue(work,retryInterrupted=false,requestOptions=null){
      const ownGeneration=generation,ownEpoch=getEpoch(),ownReset=resetVersion;
      const active=()=>{if(ownGeneration!==generation||ownEpoch!==getEpoch())throw stale();};
      const controller=new AbortController();
      const fetch=async path=>{active();const result=await request(path,{...(requestOptions||{}),signal:controller.signal,...(pages||snapshot?.engine?{headers:{...(pages?coverage:{}),...parts()}}:{})});active();return result;};
      fetch.assertActive=active;
      fetch.wakeSync=requestOptions?.wakeSync;
      const task=tail.then(async()=>{active();controllers.add(controller);try{const result=await work(fetch,active);active();saveLater();return result;}finally{controllers.delete(controller);}});
      // The returned task reports failures; this continuation lets the next refresh recover.
      tail=task.catch(()=>{});return retryInterrupted?task.catch(error=>{if(ownReset===resetVersion&&ownEpoch===getEpoch()&&ownGeneration!==generation)return enqueue(work,true);throw error;}):task;
    }
    function envelope(value){
      if(!value||value.schema!==1||!['reset','delta'].includes(value.mode)||typeof value.epoch!=='string'||!value.epoch||typeof value.cursor!=='string'||!value.cursor||!Number.isSafeInteger(value.revision)||value.revision<0)throw new Error('服务器同步协议无效，请刷新页面重试');
      if(value.mode==='delta'){
        const changes=value.changes;
        if(!Number.isSafeInteger(value.fromRevision)||value.fromRevision<0||!changes||!Array.isArray(changes.upsertMessages)||!Array.isArray(changes.deleteMessageIds)||!changes.replace||typeof changes.replace!=='object'||Array.isArray(changes.replace)||Object.hasOwn(changes.replace,'messages')||Object.hasOwn(changes.replace,'revision')||changes.upsertMessages.some(message=>!message||typeof message.id!=='string')||changes.deleteMessageIds.some(id=>typeof id!=='string'))throw new Error('服务器增量数据无效，请刷新页面重试');
      }
      return value;
    }
    function replacements(changes){
      const fields=changes.engine;
      if(!fields)return changes.replace;
      const base=changes.replace.engine||snapshot.engine;
      const engine={...base,data:{...base?.data}};
      for(const key of ['jobs','usageSummary'])if(Object.hasOwn(fields,key))engine[key]=fields[key];
      for(const key of ['schedule','memory'])if(Object.hasOwn(fields,key))engine.data[key]=fields[key];
      return {...changes.replace,engine};
    }
    function apply(delta){
      let messages=snapshot.messages;
      if(delta.changes.deleteMessageIds.length||delta.changes.upsertMessages.length){
        const deleted=new Set(delta.changes.deleteMessageIds),upserts=new Map(delta.changes.upsertMessages.map(message=>[message.id,message]));
        messages=[];
        for(const message of snapshot.messages){
          if(deleted.has(message.id))continue;
          messages.push(upserts.get(message.id)||message);upserts.delete(message.id);
        }
        messages.push(...upserts.values());
      }
      snapshot={...snapshot,...replacements(delta.changes),messages,revision:delta.revision};
      cursor=delta.cursor;cursorRevision=delta.revision;serverEpoch=delta.epoch;
      dirty();
      return snapshot;
    }
    function sameRevision(page,envelope){return page.epoch===envelope.epoch&&page.revision===envelope.revision;}
    function mark(state,history,fresh=[],upserts=[],deletedIds=[],reset=false){
      pageUpdates.set(state,{history,fresh,upserts,deletedIds,reset});
      return state;
    }
    function promote(envelope){
      const nextCount=Number.isSafeInteger(envelope.messageCount)?envelope.messageCount:null;
      if(cursor!==envelope.cursor||cursorRevision!==envelope.revision||serverEpoch!==envelope.epoch||count!==nextCount)dirty();
      cursor=envelope.cursor;cursorRevision=envelope.revision;serverEpoch=envelope.epoch;
      count=nextCount;
    }
    function tooBusy(){return new Error('聊天记录正在变动，请稍后重试');}
    async function resetPages(fetch,initial,attempt=0){
      if(attempt>3)throw tooBusy();
      const start=envelope(initial||await fetch('/api/sync'));
      if(start.mode!=='reset'||start.messageCoverage!=='heads'||!Array.isArray(start.state?.messages))throw new Error('服务器没有返回会话列表');
      if(start.epoch===serverEpoch&&snapshot&&start.revision<snapshot.revision){
        if(initial)return resetPages(fetch,null,attempt+1);
        throw new Error('同步数据已落后于当前页面，请重试');
      }
      const id=pages.active;
      let page=null;
      if(id&&start.state.roles?.some(role=>role.id===id)){
        page=await pages.read(fetch,id);
        if(!sameRevision(page,start))return resetPages(fetch,null,attempt+1);
      }
      fetch.assertActive();
      pages.heads(start.state.messages);if(page)pages.latest(id,page);
      snapshot=mark({...start.state,messages:pages.flatten(id),revision:start.revision},true,[],[],[],true);
      completeMetadata=true;pendingChanges=null;dirty();epochReplacements.add(snapshot);promote(start);return snapshot;
    }
    async function applyPages(fetch,delta,attempt=0){
      if(attempt>3)throw tooBusy();
      const changes=delta.changes,tails=new Map(),removed=new Set(changes.deleteMessageIds);
      for(const id of pages.needed(changes)){
        const inline=pages.appendTail?.(id,changes);
        if(inline){tails.set(id,inline);continue;}
        let response;
        try{response=await pages.readTail(fetch,id,removed);}
        catch(error){if(error.code==='MESSAGE_ANCHOR_GONE'||error.status===404)return refreshNow(fetch,attempt+1);throw error;}
        if(!sameRevision(response,delta))return refreshNow(fetch,attempt+1);
        tails.set(id,response);
      }
      fetch.assertActive();
      recordChanges(delta);
      let messages=snapshot.messages,fresh=[];
      if(changes.upsertMessages.length||changes.deleteMessageIds.length||changes.replace.roles){
        fresh=pages.merge(changes,tails);messages=pages.flatten(pages.active);
        dirty();
      }
      snapshot=mark({...snapshot,...replacements(changes),messages,revision:delta.revision},false,fresh,changes.upsertMessages,changes.deleteMessageIds);
      promote(delta);return snapshot;
    }
    async function bootstrap(fetch,initial){
      if(pages)return resetPages(fetch,initial);
      // Reset messages are only heads. They must never replace the complete local history.
      const start=envelope(initial||await fetch('/api/sync'));
      if(start.mode!=='reset')throw new Error('服务器没有返回完整同步起点，请刷新页面重试');
      const full=await fetch('/api/state'),state=full.state||full;
      if(!Array.isArray(state.messages)||!Number.isSafeInteger(state.revision))throw new Error('服务器没有返回完整聊天记录');
      const delta=envelope(await fetch('/api/sync?cursor='+encodeURIComponent(start.cursor)));
      if(delta.mode!=='delta'||delta.epoch!==start.epoch||delta.fromRevision!==start.revision||delta.revision<state.revision)throw new Error('同步期间服务器状态已改变，请重试');
      if(start.epoch===serverEpoch&&snapshot&&delta.revision<snapshot.revision)throw new Error('同步数据已落后于当前页面，请重试');
      const changedEpoch=serverEpoch&&start.epoch!==serverEpoch;
      snapshot=state;completeMetadata=true;const next=apply(delta);if(changedEpoch)epochReplacements.add(next);return next;
    }
    async function refreshNow(fetch,attempt=0){
      if(!cursor||!snapshot)return bootstrap(fetch);
      const delta=envelope(await fetch('/api/sync?'+(fetch.wakeSync?'since_seq':'cursor')+'='+encodeURIComponent(cursor)));
      if(delta.mode==='reset')return bootstrap(fetch,delta);
      if(delta.epoch!==serverEpoch||delta.fromRevision!==cursorRevision||delta.revision<snapshot.revision)return bootstrap(fetch);
      return pages?applyPages(fetch,delta,attempt):apply(delta);
    }
    let pendingRefresh=null;
    function refresh(visibleRevision=snapshot?.revision,requestOptions=null){
      if(!confirmed)return Promise.reject(Object.assign(Error('离线缓存仅供查看，请联网后重试'),{code:'OFFLINE_READONLY'}));
      // Reopening a cached chat can overlap the bootstrap read. Share only
      // that read, and never jump a queued write, page, or session change.
      const canShare=!requestOptions&&!completeMetadata;
      const pending=canShare&&pendingRefresh?.generation===generation&&pendingRefresh.epoch===getEpoch()&&pendingRefresh.revision===visibleRevision?pendingRefresh:null;
      const task=enqueue(async fetch=>{
        if(pending)await pending.task;
        const state=pending?snapshot:await refreshNow(fetch);
        return {state,revision:state.revision,unchanged:visibleRevision===state.revision&&!replaces(state)};
      },false,requestOptions);
      if(canShare&&!pending){
        pendingRefresh={task,generation,epoch:getEpoch(),revision:visibleRevision};
        const clear=()=>{if(pendingRefresh?.task===task)pendingRefresh=null;};
        task.then(clear,clear);
      }
      return task;
    }
    function acceptStream(value){
      return enqueue(async fetch=>{
        const delta=envelope(value);
        if(!confirmed||!snapshot||delta.mode!=='delta'||delta.epoch!==serverEpoch)return null;
        if(delta.revision<=cursorRevision)return snapshot;
        if(delta.fromRevision!==cursorRevision)return null;
        return pages?applyPages(fetch,delta):apply(delta);
      });
    }
    function accept(result){
      // Legacy JSON exports contain the entire archive, including records outside the browser cache.
      if(result.format==='pipi-phone')return Promise.resolve(result);
      if(!result.sync){
        if(!Array.isArray(result.state?.messages))return Promise.resolve(result);
        if(pages)return enqueue(async fetch=>({...result,state:await refreshNow(fetch)}),true);
        return enqueue(async()=>{observe(result.state);return result;},true);
      }
      return enqueue(async fetch=>{
        const delta=envelope(result.sync);
        if(delta.mode==='reset')await bootstrap(fetch,pages&&cursor&&delta.epoch!==serverEpoch?null:delta);
        else if(!cursor||!snapshot||delta.epoch!==serverEpoch)await refreshNow(fetch);
        else if(delta.revision<=cursorRevision&&snapshot.revision===cursorRevision){
          // The stream can deliver this write before its HTTP response.
        }
        else if(delta.revision<cursorRevision||delta.revision<snapshot.revision)await refreshNow(fetch);
        else if(delta.fromRevision!==cursorRevision)await refreshNow(fetch);
        else if(pages)await applyPages(fetch,delta);
        else apply(delta);
        const {sync,...rest}=result;return {...rest,state:snapshot};
      },true);
    }
    function resume(visibleRevision=snapshot?.revision,requestOptions=null){interrupt();return refresh(visibleRevision,requestOptions);}
    async function loadLocalRole(fetch,id){
      if(pages.info(id).loaded||!cache?.available||!cache.loadRole||!scope)return;
      const record=await cache.loadRole(scope,id);
      fetch.assertActive();
      if(!record||!snapshot.roles?.some(role=>role.id===id))return;
      // The metadata and history must describe the same account and revision.
      // A newer external checkpoint is picked up on reload; a server delta can
      // otherwise change permissions while an older local read is in flight.
      if(record.epoch!==undefined&&record.epoch!==serverEpoch||record.revision!==undefined&&record.revision!==cursorRevision)return;
      pages.hydrate(record);
      snapshot=mark({...snapshot,messages:pages.flatten(id)},true);dirty();
    }
    function loadPage(kind,id,messageId){
      return enqueue(async fetch=>{
        if(!snapshot||!cursor){if(!confirmed)throw stale();await refreshNow(fetch);}
        if(!snapshot.roles?.some(role=>role.id===id))throw Object.assign(Error('这位好友已不可用'),{code:'ROLE_NOT_FOUND'});
        await loadLocalRole(fetch,id);
        if(!confirmed){
          if(kind==='older'&&pages.info(id).hasMore||kind==='around'&&!pages.rows(id).some(row=>row.id===messageId))throw Object.assign(Error('这段聊天记录请联网后查看'),{code:'CACHE_MESSAGE_UNAVAILABLE'});
          return snapshot=mark({...snapshot,messages:pages.flatten(id)},true);
        }
        // A page retry can consume the only delta carrying another friend's
        // new message. Keep those arrivals separate from historical rows.
        const arrivals=new Map();
        async function refreshForPage(){
          const update=pageUpdates.get(await refreshNow(fetch));
          if(update.reset){arrivals.clear();return;}
          for(const key of update.deletedIds)arrivals.delete(key);
          for(const row of update.upserts)if(arrivals.has(row.id))arrivals.set(row.id,row);
          for(const row of update.fresh)arrivals.set(row.id,row);
        }
        for(let attempt=0;attempt<4;attempt++){
          const info=pages.info(id),revision={epoch:serverEpoch,revision:cursorRevision};
          if(kind==='enter'&&!needsInitialPage(id)||kind==='older'&&info.loaded&&!info.hasMore||kind==='around'&&pages.rows(id).some(m=>m.id===messageId))return mark({...snapshot},true,[...arrivals.values()]);
          let target=null,page;
          try{
            if(kind==='around'){
              const found=pages.valid(await fetch('/api/messages/by-id?roleId='+encodeURIComponent(id)+'&ids='+encodeURIComponent(messageId)),id);
              if(!sameRevision(found,revision)){await refreshForPage();continue;}
              target=found.messages.find(m=>m.id===messageId);if(!target)throw Object.assign(new Error('这条消息已删除'),{code:'MESSAGE_NOT_FOUND'});
            }
            page=await pages.read(fetch,id,target?.id||(kind==='older'&&info.loaded?info.firstId:''));
          }catch(error){
            if(error.code!=='MESSAGE_ANCHOR_GONE')throw error;
            await refreshForPage();continue;
          }
          if(!sameRevision(page,revision)){await refreshForPage();continue;}
          fetch.assertActive();
          if(target)pages.around(id,page,target);
          else if(kind==='older'&&info.loaded)pages.prepend(id,page);
          else pages.latest(id,page);
          snapshot=mark({...snapshot,messages:pages.flatten(id,kind)},true,[...arrivals.values()]);
          dirty();
          return snapshot;
        }
        throw tooBusy();
      });
    }
    function needsInitialPage(id){const info=pages.info(id);return !info.loaded||info.hasMore&&!info.endId&&pages.rows(id).length<Math.min(100,pageSize);}
    const paging=pages?{
      enter:id=>loadPage('enter',id),older:id=>loadPage('older',id),around:(id,messageId)=>loadPage('around',id,messageId),
      latest:id=>loadPage('latest',id),info:pages.info,rows:pages.rows,setActive:pages.setActive,totalCount:()=>count,needsInitialPage,
      delta:state=>pageUpdates.get(state)||null
    }:null;
    function restore(value){
      if(!pages||value?.schema!==1||value.paged!==true||typeof value.scope!=='string'||!value.scope||typeof value.cursor!=='string'||!value.cursor||typeof value.epoch!=='string'||!value.epoch||!Number.isSafeInteger(value.revision)||value.state?.revision!==value.revision||!Array.isArray(value.pages))return null;
      interrupt();scope=value.scope;cursor=value.cursor;cursorRevision=value.revision;serverEpoch=value.epoch;count=value.count;cacheAt=value.at;
      const messages=pages.restore(value.pages,value.active);snapshot=mark({...value.state,messages},true,[],[],[],true);epochReplacements.add(snapshot);
      confirmed=false;completeMetadata=false;cacheVersion=0;savedVersion=0;scheduledVersion=-1;return snapshot;
    }
    function confirm(nextScope,options={}){if(options.request)request=options.request;if(options.getEpoch)getEpoch=options.getEpoch;if(options.cache)cache=options.cache;scope=nextScope||scope;confirmed=true;}
    function ensureMetadata({chatOnly=false}={}){
      const ready=()=>completeMetadata||chatOnly&&confirmed&&typeof snapshot?.settings?.ai?.assign?.chat==='string';
      if(ready())return Promise.resolve({state:snapshot,revision:snapshot?.revision,unchanged:true});
      if(!confirmed)return Promise.reject(Object.assign(Error('请联网后再编辑资料'),{code:'OFFLINE_READONLY'}));
      return enqueue(async fetch=>{
        // The composer and outbox may both request metadata on reconnect.
        // A previous read in this same session can satisfy both.
        if(ready())return {state:snapshot,revision:snapshot?.revision,unchanged:true};
        const head=envelope(await fetch('/api/sync'));
        if(head.mode!=='reset'||head.messageCoverage!=='heads')throw Error('服务器没有返回完整资料');
        if(head.epoch!==serverEpoch||head.revision!==cursorRevision)await resetPages(fetch,head);
        else{snapshot=mark({...head.state,messages:pages.flatten(pages.active),revision:head.revision},false);completeMetadata=true;epochReplacements.add(snapshot);promote(head);dirty();}
        return {state:snapshot,revision:snapshot.revision,unchanged:false};
      });
    }
    return {reset,invalidate(){reset();confirmed=false;},observe,replaces,isCurrent:state=>state===snapshot,headers,refresh,accept,acceptStream,resume,paging,restore,confirm,checkpoint,persist,ensureMetadata,needsMetadata:()=>!completeMetadata,get confirmed(){return confirmed;}};
  }
  let sessionScope='',fallbackReplacement=false;
  const runtimeIndex=createIndex();
  const api={create,createIndex,index:state=>runtimeIndex.read(state),client:null,configure(status,options){
    const enabled=status.clientProtocol?.features?.includes('sync-v1');
    if(!enabled||status.authenticated===false){fallbackReplacement=status.authenticated!==false&&!!api.client?.needsMetadata();api.client?.invalidate();api.client=null;sessionScope='';return;}
    if(sessionScope&&status.appSessionScope&&sessionScope!==status.appSessionScope){api.client?.invalidate();api.client=null;}
    const paged=status.clientProtocol.features.includes('messages-v1');
    if(api.client&&Boolean(api.client.paging)!==paged){fallbackReplacement=api.client.needsMetadata();api.client.invalidate();api.client=null;}
    if(!api.client)api.client=create({...options,paged,scope:status.appSessionScope||''});
    api.client.confirm(status.appSessionScope,options);
    sessionScope=status.appSessionScope||sessionScope;
  },isHistory(state){return !!api.client?.paging?.delta(state)?.history;},
  newMessages(state){return api.client?.paging?.delta(state)?.fresh||null;},observe(state){if(state)fallbackReplacement=false;api.client?.observe(state);},replaces(state){return fallbackReplacement&&!!state||api.client?.replaces(state)||false;},isCurrent:state=>api.client?.isCurrent(state)===true,
  restoreCached(value,options={}){const client=create({pageSize:80,...options,paged:true,scope:value?.scope||''}),state=client.restore(value);if(!state)return null;api.client?.invalidate();api.client=client;sessionScope=value.scope;fallbackReplacement=false;runtimeIndex.clear();return state;},
  needsMetadata(){return !!api.client?.needsMetadata();},ensureMetadata(options){return api.client?api.client.ensureMetadata(options):Promise.resolve({state:null,unchanged:true});},
  reset(){api.client?.invalidate();api.client=null;runtimeIndex.clear();sessionScope='';fallbackReplacement=false;}};
  if(typeof module==='object')module.exports=api;else globalThis.PipiStateSync=api;
})();
