// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const logger=require('../log.cjs').forModule('engine/runtime');
const S=require('../state.cjs'),AI=require('../providers.cjs'),P=require('./pipeline.cjs'),R=require('./registry.cjs'),T=require('./time.cjs'),D=require('./delivery.cjs'),J=require('./scheduler.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const E=require('./execution.cjs');
const Receipts=require('../image-receipt.cjs');
const history=require('./summary-history.cjs');
const Memory=R.get('memory');
const {stripMessageNumbers,internalIds,dialogueNames,dialogueText,confirmedDialogue}=require('./response.cjs');
const Outreach=R.get('outreach'),LifeMoments=R.get('life-moments'),Voice=R.get('voice'),Stickers=require('./stickers.cjs');
const Schedule=R.get('schedule');
const ModelImages=require('./model-images.cjs');

// Legacy voice markers identify the channel before dialogue projection strips
// them. Keep structured responses intact for the normal response parser.
const displayInput=value=>typeof value==='string'?Voice.displayText(value):value;

function imageRequest(state,roleId,requestIds){
  const requests=state.messages.filter(m=>m.roleId===roleId&&m.sender==='user'&&requestIds.has(m.id));
  const ownRequests=requests.filter(m=>!m.meta?.forwardedFromRole&&!history.isRecalled(m));
  const userText=ownRequests
    .map(m=>m.type==='text'?m.content:m.type==='voice'?m.meta?.transcript:'').filter(Boolean).join('\n');
  const imageOf=m=>ModelImages.source(m).image;
  let fallbackSticker=null;
  for(let i=ownRequests.length-1;i>=0;i--){
    const m=ownRequests[i],quoted=m.meta?.quote;
    if(quoted&&!quoted.unavailable&&(quoted.image||quoted.type==='image'||ModelImages.expired(quoted,'image'))){
      const source=state.messages.find(row=>row.roleId===roleId&&row.id===quoted.messageId&&['user','assistant'].includes(row.sender)&&['image','text'].includes(row.type)&&!history.isRecalled(row));
      const sourceImg=imageOf(source);
      const forged=Boolean(quoted.image&&sourceImg&&(typeof quoted.image!=='string'||S.stickerImageKey(quoted.image)!==S.stickerImageKey(sourceImg)));
      const imageExpired=ModelImages.expired(quoted,'image')||ModelImages.expired(source,'image');
      const usable=Boolean(source)&&Boolean(sourceImg)&&!imageExpired&&!forged;
      return {userText,userImage:usable?sourceImg:'',userModelImage:usable?ModelImages.source(source).modelImage:'',imageExpired,sourceMessageId:source?.id||'',requestMessageId:m.id,forwarded:Boolean(source?.meta?.forwardedFromRole),sticker:Boolean(quoted.stickerId||source?.meta?.stickerId)};
    }
    const directImg=imageOf(m),directExpired=ModelImages.expired(m,'image');
    if(directImg||directExpired){
      const source=ModelImages.source(m),sticker=Boolean(m.meta?.stickerId);
      const candidate={userText,userImage:source.image,userModelImage:source.modelImage,imageExpired:directExpired,sourceMessageId:m.id,requestMessageId:m.id,forwarded:false,sticker};
      if(!sticker)return candidate;
      if(!fallbackSticker)fallbackSticker=candidate;
    }
  }
  return fallbackSticker||{userText,userImage:'',userModelImage:'',imageExpired:false,sourceMessageId:'',requestMessageId:'',forwarded:false,sticker:false};
}

const personaChanged='好友人设已更新，请重试以使用当前人设回复';

function create({generations,getState,getMetadata,getRevision,getActiveChatRoles,getLastUserMessage,readChatContext,readRoleState,targetRows,readMemoryContext,getPendingMessages,getRoleMessage,getMessageRole,getMessageSource,getRecentRoleMessages,getLastMessage,mutate,publish=()=>{},isInitialized=()=>true,externalBusy=()=>0,maxConcurrentChats=4,demoModel=false,modelApi,dataDir,localMode=false,companion=false,now=Date.now}){
  const roles=new Map(),tasks=new Set(),photoControllers=new Map(),idleWaiters=new Set();let stopped=false,ticking=false,tickRunning=false,wakePending=false,tickPromise=null,active=0;
  function notifyIdle(){if(!idleWaiters.size)return;const waiters=[...idleWaiters];idleWaiters.clear();for(const fn of waiters)fn();}
  const background=require('./background-pool.cjs').create({canDispatch:()=>active===0&&photoControllers.size===0});
  const metadata=getMetadata||getState,roleReaders=new Map();
  const MomentJobs=require('./chat-moment-jobs.cjs');
  const readPrivateMessages=roleId=>getRecentRoleMessages?getRecentRoleMessages(roleId,'private-quotes'):(readRoleState?readRoleState(roleId):getState()).messages;
  const pendingMessages=roleId=>getPendingMessages?getPendingMessages(roleId):getState().messages.filter(m=>m.roleId===roleId&&m.sender==='user'&&m.status==='pending');
  const roleMessage=(roleId,id)=>getRoleMessage?getRoleMessage(roleId,id):getState().messages.find(m=>m.roleId===roleId&&m.id===id);
  const messageRole=id=>getMessageRole?getMessageRole(id):getState().messages.find(m=>m.id===id)?.roleId;
  function roleReader(roleId){
    if(!readChatContext)return getState;
    if(!roleReaders.has(roleId))roleReaders.set(roleId,()=>readChatContext(roleId));
    return roleReaders.get(roleId);
  }
  const pollMs=1000;
  let lastCheckedRevision,lastCheckedAt=0,nextWakeAt=0,lastPollAt=now();
  // A typing event carries no draft text. Expire abandoned clients without
  // delaying an explicit user send or keeping an idle role busy indefinitely.
  const drafts=new Map();
  const composing=id=>(drafts.get(id)?.until||0)>now();
  function lease(id,event,active){
    const old=drafts.get(id),stamp=event?.stamp??Math.max(now(),(old?.stamp||0)+1);
    if(roles.get(id)?.targetId||event?.waitingId!=null||!Number.isSafeInteger(stamp)||old&&stamp<=old.stamp)return;
    drafts.set(id,{stamp,until:active?now()+15000:0});
    if(!active)nextWakeAt=0;
  }
  const isReplying=roleId=>roles.has(roleId);
  const isBusy=roleId=>roles.has(roleId)||composing(roleId);
  const media=require('./media-feedback.cjs');
  const feedback=media.create({getState:metadata,readChatContext:readChatContext||getState,dataDir,roleMessage,modelApi,onUsage,runBackground,busy:id=>roles.has(id),
    valid:(state,run)=>!stopped&&Memory.readStampValid(state,run.roleId,run.memoryRead,dataDir,roleMessage,getMessageRole,getMessageSource),
    deliver(s,{runId,roleId,fact},text,last){
      const run=E.data(s).runs[runId];
      if(!run||roles.has(roleId)||run.feedbackFinished)return;
      if(last)run.feedbackFinished=true;
      const at=now();
      let message;
      if(text)message={id:S.id(),roleId,sender:'assistant',type:'text',status:'sent',content:text,createdAt:at,meta:{replyClassified:true}};
      else if(fact.actual<fact.count)message=D.photoFailureMessage({roleId,count:fact.actual,at});
      else if(fact.voiceFallback)message={id:S.id(),roleId,sender:'system',type:'text',status:'sent',content:'语音未发出，已改发文字',createdAt:at};
      return message&&deliverItem(s,roleId,run,{message,kind:'text',memoryRead:text?run.memoryRead:null,source:text?'model':'photo-error'},at);
    }});
  const conversationBusy=()=>stopped||active>0||roles.size>0||photoControllers.size>0||externalBusy()>0||[...drafts.keys()].some(composing);
  const summaries=require('./idle-summary.cjs').create({
    now,metadata,read:id=>roleReader(id)(),runBackground,modelApi,dataDir,
    busy:conversationBusy
  });
  const maintenanceBusy=()=>conversationBusy()||now()<summaries.quietAt;
  function chatActivity(){
    summaries.activity();
    nextWakeAt=Math.min(nextWakeAt,summaries.quietAt);
  }
  // Last stop for background failures: recording one must never become an unhandled rejection itself.
  function report(error){
    if(stopped||error?.name==='AbortError')return;
    try{mutate(s=>{s.settings.backgroundStatus={lastError:String(error?.message||error).slice(0,1000),lastAttemptAt:now()};},{messages:false});}
    catch(writeError){logger.error('后台任务错误无法记录',writeError);}
  }
  function track(promise){tasks.add(promise);promise.finally(()=>tasks.delete(promise)).catch(report);return promise;}
  function runBackground(job,options={}){
    return track(background.run(async signal=>{
      if(stopped||!await isInitialized()||stopped)return;
      checkAbort(signal);
      const roleId=options.roleId,role=roleId&&metadata().roles.find(item=>item.id===roleId),persona=role?.personaRevision||0;
      if(roleId&&(!role||role.deleted||role.permissions?.blocked)){
        if(options.requireRole){if(!role||role.deleted)S.fail('好友已不存在',404,'NOT_FOUND');S.chatAllowed(role);}
        return;
      }
      const write=(fn,scope={messages:false})=>{
        checkAbort(signal);if(stopped)throw new DOMException('后台任务已停止','AbortError');
        return mutate(state=>{
          const current=roleId&&state.roles.find(item=>item.id===roleId);
          if(roleId&&(!current||current.deleted||current.permissions?.blocked||(current.personaRevision||0)!==persona)){
            if(options.requireRole){if(!current||current.deleted)S.fail('好友已不存在',404,'NOT_FOUND');S.chatAllowed(current);S.fail('好友人设已变化，请重试',409,'BACKGROUND_CONTEXT_CHANGED');}
            throw new DOMException('后台任务对应好友已变化','AbortError');
          }
          return fn(state);
        },scope);
      };
      return job({signal,mutate:write,runBackground,localMode,onUsage});
    },options));
  }
  function wakeMoments(state=metadata()){
    MomentJobs.dispatch(state,{getState:metadata,mutate,clock:now,dataDir,readPrivateMessages,roleMessage,getMessageRole,getMessageSource,
      localMode,companion,runBackground,onUsage});
  }
  function onUsage(record){
    if(stopped)return;
    mutate(s=>require('./usage.cjs').record(s,record,now()),{messages:false});
  }
  function cancellable(entry){
    return Boolean(entry?.kind==='chat'&&entry.targetId&&!entry.outreach&&!entry.jobId&&
      (entry.voiceWaiting||entry.phase==='generating'&&entry.progressPhase==='model'&&!entry.protectImageDelivery)&&!entry.controller?.signal.aborted);
  }
  function progress(roleId){
    const entry=roles.get(roleId);
    const chat=entry?.kind==='chat'&&entry.targetId&&!entry.outreach&&!entry.jobId;
    if(chat&&entry.progressPhase)return {roleId,...(entry.runId?{run_id:entry.runId}:{}),...(editable(entry)?{waitingId:entry.waitingId}:{}),
      ...(entry.followUps?.length?{queuedMessageIds:[...entry.followUps]}:{}),
      typing:Boolean(entry.delivering||entry.progressPhase==='writing'),canCancel:cancellable(entry),slow:Boolean(entry.slow||cancellable(entry)&&now()-entry.startedAt>=30000),phase:entry.progressPhase,operation:entry.progressOperation??null,phaseStartedAt:entry.phaseStartedAt??null,enqueuedAt:entry.firstMessageAt??null,startedAt:entry.startedAt??null};
    const photo=[...photoControllers].findLast(([controller,job])=>job.roleId===roleId&&!controller.signal.aborted)?.[1];
    if(photo)return {roleId,typing:false,slow:false,phase:'media',operation:'image',phaseStartedAt:photo.startedAt,enqueuedAt:null,startedAt:photo.startedAt};
    return {roleId,typing:Boolean(entry?.delivering),slow:Boolean(entry?.slow),phase:null,operation:null,phaseStartedAt:null,enqueuedAt:null,startedAt:entry?.startedAt??null};
  }
  function publishProgress(roleId){publish('typing',progress(roleId));}
  function setProgress(roleId,entry,phase,operation=null){
    if(stopped||roles.get(roleId)!==entry||entry.controller?.signal.aborted||entry.kind!=='chat'||!entry.targetId||entry.outreach||entry.jobId)return;
    if(phase!=='model'&&(entry.slow||entry.retryTimer))clearRetry(roleId,entry);
    if(entry.progressPhase===phase&&entry.progressOperation===operation)return;
    entry.progressPhase=phase;entry.progressOperation=operation;entry.phaseStartedAt=phase?now():null;
    if(phase==='model')trackModelWait(roleId,entry);
    publishProgress(roleId);return true;
  }
  const typingState=()=>[...new Set([...roles.keys(),...[...photoControllers.values()].map(photo=>photo.roleId)])].map(progress);
  function chatProgress(roleId){return progress(roleId);}
  function trackModelWait(roleId,entry){
    if(roles.get(roleId)!==entry||entry.retryTimer||entry.slow||entry.protectImageDelivery)return;
    const markSlow=()=>{
      if(roles.get(roleId)!==entry||entry.protectImageDelivery)return;
      entry.slow=true;
      publishProgress(roleId);
    };
    const remaining=30000-(now()-entry.startedAt);
    if(remaining<=0)markSlow();
    else{
      entry.retryTimer=setTimeout(markSlow,remaining);
      entry.retryTimer.unref();
    }
  }
  function clearRetry(roleId,entry){
    clearTimeout(entry.retryTimer);
    delete entry.retryTimer;
    const wasSlow=entry.slow;
    delete entry.slow;
    if(wasSlow&&roles.get(roleId)===entry)publishProgress(roleId);
  }
  // Stop belongs to the reply, not the last bubble of a merged turn. Keep
  // the accepted input in history, with one retry handle per stopped turn.
  function stopReply(roleId,entry,messageId,queuedOnly=false){
    const ids=queuedOnly?new Set([messageId]):new Set([...(entry.events||[]),messageId,...(entry.followUps||[])]);
    const stop=queuedOnly?null:prepareCancellation(roleId,{keepPhotos:true,keepPending:true});
    mutate(s=>{
      const rows=new Map();
      for(const m of s.messages)if(m.roleId===roleId&&m.sender==='user'&&ids.has(m.id))rows.set(m.id,m);
      const target=rows.get(messageId);
      const delivered=target?.status==='sent'&&!queuedOnly&&(entry.voiceWaiting||!entry.runId);
      if(target?.status!=='pending'&&!delivered)
        S.fail('回复状态已变化',409,'CHAT_CHANGED');
      const lastQueued=entry.followUps?.findLast(id=>rows.get(id)?.status==='pending');
      for(const m of rows.values()){
        if(m.status!=='pending')continue;
        m.status='sent';
        if(m.id===messageId||m.id===lastQueued){m.replyStopped=true;m.failureId=S.id();}
      }
      stop?.record(s);
    },{messages:{roleId,ids:[...ids]}});
    if(queuedOnly){
      entry.followUps=entry.followUps.filter(id=>id!==messageId);
      publishProgress(roleId);
    }else stop.abort();
    generations?.cancel?.(ids);
    return true;
  }
  function cancelGeneration(roleId,messageId){
    const entry=roles.get(roleId);
    if(!entry||!generations?.active(messageId))return false;
    if(entry.followUps?.includes(messageId))return stopReply(roleId,entry,messageId,true);
    if(entry.targetId!==messageId||!editable(entry)&&!cancellable(entry))return false;
    return stopReply(roleId,entry,messageId);
  }
  function cancelSlowChat(roleId,startedAt){
    const entry=roles.get(roleId);
    if(!cancellable(entry)||startedAt!=null&&startedAt!==entry.startedAt)return false;
    if(entry.runId)return cancelGeneration(roleId,entry.targetId);
    return stopReply(roleId,entry,entry.targetId);
  }
  function preparePhotos(matches){
    const canceled=[...photoControllers].filter(([,photo])=>matches(photo)),discard=[];
    return {count:canceled.length,record(s){
      for(const [,{runId,photoJobId}]of canceled){
        const run=E.data(s).runs[runId];
        const job=run?.photoJobs?.find(item=>item.id===photoJobId);
        if(E.interruptPhoto(s,run,job))discard.push(...(job.shots||[]));
      }
    },abort(){
      feedback.cancel(matches);
      for(const [controller]of canceled){controller.abort();photoControllers.delete(controller);}
      for(const shot of discard)Receipts.release(dataDir,shot);
      for(const roleId of new Set(canceled.map(([,photo])=>photo.roleId)))publishProgress(roleId);
    }};
  }
  function cancelPhotos(matches){
    const photos=preparePhotos(matches);
    if(photos.count&&!stopped)mutate(photos.record,{messages:false});
    photos.abort();
  }
  function cancelPhotosForMessages(messageIds){
    const ids=new Set(messageIds);
    Voice.cancelRecordings(onUsage,job=>ids.has(job.id));
    cancelPhotos(photo=>photo.sourceIds.some(id=>ids.has(id)));
  }
  function suppressVoices(s,run){
    // A detached photo may drain this queue later, even after the chat was interrupted.
    for(const item of run.deliveryItems?.slice(run.deliveryCursor||0)||[]){
      if(item.message.type==='voice')item.suppressed=true;
    }
    while(run.deliveryItems?.[run.deliveryCursor]?.suppressed)advanceDelivery(s,run,run.deliveryItems[run.deliveryCursor]);
  }
  function prepareCancellation(roleId,{keepPending=false,keepPhotos=false,reason='回复已取消，请重试'}={}){
    const entry=roles.get(roleId),photos=preparePhotos(photo=>!keepPhotos&&photo.roleId===roleId);
    return {needed:entry||photos.count,record(s){
      photos.record(s);
      if(!entry)return;
      if(!keepPending)for(const m of s.messages)if(m.roleId===roleId&&m.sender==='user'&&(m.status==='pending'||reason===personaChanged&&m.id===entry.targetId)){m.status='error';m.failureId=S.id();m.error=reason;}
      const job=s.engine.jobs.find(j=>j.id===entry.jobId);if(job?.status==='running')job.status='pending';
      const run=entry.executionId&&E.data(s).runs[entry.executionId];if(run){if(run.status==='running')run.status='interrupted';suppressVoices(s,run);delete run.resumeDelivery;}
      if(entry.outreach)Outreach.errorRelease(s,roleId,entry.outreach,{now:now()});
    },abort(){
      Voice.cancelRecordings(onUsage,job=>job.roleId===roleId);
      photos.abort();
      if(!entry)return;
      clearTimeout(entry.timer);clearTimeout(entry.retryTimer);entry.controller?.abort(Object.assign(new DOMException('回复已取消','AbortError'),{abortSource:stopped?'stopped':'cancel'}));roles.delete(roleId);publishProgress(roleId);if(!roles.size)notifyIdle();
    }};
  }
  function cancel(roleId,options={}){
    const cancellation=prepareCancellation(roleId,options);
    if(cancellation.needed&&!stopped)mutate(cancellation.record,{messages:options.keepPending?false:{roleId}});
    cancellation.abort();
  }
  function clearConversation(roleId,commit){
    // No timers or controllers are touched until SQLite commits. Replays
    // skip preparation entirely, including any newer background work.
    return withTurnLock(roleId,()=>{
      let cancellation;
      const result=commit(undefined,s=>{
        cancellation=prepareCancellation(roleId,{keepPending:true});
        cancellation.record(s);
      });
      if(cancellation){summaries.clear(roleId);cancellation.abort();}
      return result;
    });
  }
  function checkChatPersonas(state){
    for(const [roleId,entry] of roles)if(entry.personaRevision!==undefined&&entry.personaRevision!==(S.role(state,roleId).personaRevision||0))cancel(roleId,{reason:personaChanged});
    cancelPhotos(photo=>photo.personaRevision!==(S.role(state,photo.roleId).personaRevision||0));
  }
  // Both the SQLite mutation and the freeze are synchronous. Never yield
  // inside this section or acquire the same conversation recursively.
  const lockedTurns=new Set();
  function withTurnLock(roleId,fn){
    if(lockedTurns.has(roleId))S.fail('聊天状态正在变化，请稍后重试',409,'CHAT_BUSY');
    lockedTurns.add(roleId);
    try{return fn(roles.get(roleId));}finally{lockedTurns.delete(roleId);}
  }
  function editable(entry){
    return Boolean(entry?.waitingId&&!entry.retryContext&&!entry.resumeDelivery&&['waiting','queued'].includes(entry.phase));
  }
  function advanceQueue(roleId,entry){
    const queue=entry.followUps||[];
    for(const id of queue)enqueue(roleId,id);
  }
  // A recall, deletion or failed transcription can change the reply target.
  function setChatTarget(roleId,entry,id){
    if(entry.targetId===id)return;
    entry.targetId=id;
    const runId=generations?.active(id)?.run_id;
    if(entry.runId!==runId){entry.runId=runId;publishProgress(roleId);}
  }
  function refreshWaiting(roleId,entry){
    const pending=pendingMessages(roleId).filter(m=>entry.events.has(m.id));
    const ids=new Set(pending.map(m=>m.id));
    const payments=[];
    // Wallet bubbles are already committed. Only read them by ID. A pat
    // extends the history window but never becomes a reply target.
    for(const id of entry.events){
      if(ids.has(id))continue;
      const row=roleMessage(roleId,id);
      if(row?.status==='sent'&&row.sender==='user'&&['redpacket','transfer'].includes(row.type))payments.push(id);
      else if(row?.meta?.kind!=='pat'||row.meta.author!=='me')entry.events.delete(id);
    }
    const targetId=pending.at(-1)?.id||payments.at(-1);
    if(!targetId){
      clearTimeout(entry.timer);
      roles.delete(roleId);publishProgress(roleId);
      advanceQueue(roleId,entry);
      if(!roles.size)notifyIdle();
      return null;
    }
    setChatTarget(roleId,entry,targetId);
    entry.paymentId=payments.at(-1);
    entry.ceilingId=[...entry.events].at(-1);
    return pending;
  }
  function editMessages(roleId,type,ids,commit){
    return withTurnLock(roleId,entry=>{
      // A frozen prompt cannot be edited. Later sends still in the queue
      // have not reached the model and can be withdrawn independently.
      const waiting=editable(entry),queued=new Set(entry?.followUps);
      const queuedOnly=Boolean(entry&&!waiting);
      if(queuedOnly&&(entry.kind!=='chat'||entry.jobId||entry.outreach||!Array.isArray(ids)||!ids.length||
        !ids.every(id=>queued.has(id)&&roleMessage(roleId,id)?.status==='pending')))
        S.fail(type==='message.recall'?'正在生成中，请稍后撤回消息':'正在生成中，请稍后删除消息',409,'CHAT_BUSY');
      const result=commit(waiting?new Set([...entry.events,...queued]):entry&&queued,undefined,queuedOnly);
      const edited=new Set(ids);
      feedback.cancel(item=>item.roleId===roleId&&item.sourceIds.some(id=>edited.has(id)));
      if(entry){
        if(entry.followUps)entry.followUps=entry.followUps.filter(id=>!edited.has(id));
        if(waiting)refreshWaiting(roleId,entry);
        else publishProgress(roleId);
      }
      return result;
    });
  }
  function notePat(roleId,id){
    const entry=roles.get(roleId);
    if(editable(entry)&&!entry.followUps?.length)entry.events.add(id);
  }
  function schedule(roleId,entry){
    clearTimeout(entry.timer);
    entry.readyAt=D.readyAt(entry,R.values(metadata(),'waiting'));
    entry.timer=setTimeout(()=>track(generate(roleId,entry)),Math.max(0,entry.readyAt-now()));entry.timer.unref();
  }
  // Confirmed wallet writes cannot be discarded with the unfinished reply.
  // Move only their unsent bubbles past the cursor in the same write that
  // interrupts the run. A detached photo can still drain the remaining queue.
  function deliverInterruptedPayments(s,run){
    for(let i=run.deliveryCursor||0;i<(run.deliveryItems?.length||0);i++){
      const item=run.deliveryItems[i],m=item.message;
      if(!m.meta?.transactionId||!['transfer','redpacket'].includes(m.type)&&m.meta.kind!=='payment-notice')continue;
      if(i!==run.deliveryCursor){
        run.deliveryItems.splice(i,1);
        run.deliveryItems.splice(run.deliveryCursor,0,item);
      }
      advanceDelivery(s,run,item);
    }
  }
  function observeChatIntent(roleId,messageId){
    if(!companion&&!demoModel)Schedule.onChatEnqueue(roleReader(roleId),roleId,()=>roleMessage(roleId,messageId));
  }
  function enqueue(roleId,messageId,{retryContext}={}){
    feedback.interrupt(roleId);
    chatActivity();
    const retry=retryContext==='current'||retryContext==='original';
    const state=metadata(),old=roles.get(roleId),w=R.values(state,'waiting');
    const frozen=old?.phase==='generating'||old?.phase==='sending';
    const runId=generations?.active(messageId)?.run_id;
    observeChatIntent(roleId,messageId);
    // A run ID acknowledges one send, not a separate turn. Use the same
    // merge window and interruption settings for both chat endpoints.
    const queueChat=old?.kind==='chat'&&!old.outreach&&!old.jobId&&
      w.cancelOnNewMessage===false&&(frozen||w.enabled===false);
    if(old&&(old.kind==='moment'||old.retryContext||old.resumeDelivery||old.protectImageDelivery||queueChat)){
      (old.followUps??=[]).push(messageId);
      if(old.kind==='chat')publishProgress(roleId);
      return;
    }
    clearTimeout(old?.timer);clearTimeout(old?.retryTimer);
    if(old&&(old.outreach||old.executionId||old.jobId))mutate(s=>{
      // Pending speech can share a turn with payments and photos. Keep the
      // existing action history when merging the interruption.
      if(old.outreach)Outreach.errorRelease(s,roleId,old.outreach,{now:now()});
      const run=old.executionId&&E.data(s).runs[old.executionId];
      if(run){
        if(run.status==='running')run.status='interrupted';
        delete run.resumeDelivery;
        for(const item of run.deliveryItems||[])delete item.deferredVoice;
        suppressVoices(s,run);
        deliverInterruptedPayments(s,run);
      }
      const job=s.engine.jobs.find(j=>j.id===old.jobId);
      if(job?.status==='running'){
        if(run?.delivered>0){J.finish(s,job.id,{now:now(),deliveredText:J.deliveredWords(run)});run.status='completed';}
        else job.status='pending';
      }
    },{messages:{roleId,append:true}});
    old?.controller?.abort(Object.assign(new DOMException('被新消息打断','AbortError'),{abortSource:'replaced'}));
    const at=now();
    const firstMessageAt=['waiting','queued'].includes(old?.phase)?old.firstMessageAt??at:at;
    const entry={phase:'waiting',progressPhase:'queued',phaseStartedAt:at,firstMessageAt,lastMessageAt:at,lastTypingAt:at,hasActiveDraft:false,targetId:messageId,jobId:undefined,instruction:'',kind:'chat',executionId:old?.kind==='chat'?old.executionId:undefined};
    drafts.delete(roleId);
    entry.runId=runId;
    entry.waitingId=S.id();
    entry.events=new Set(old?.phase==='sending'?[]:old?.events);
    for(const id of old?.followUps||[])entry.events.add(id);
    entry.events.add(messageId);
    if(retry){
      entry.retryContext=retryContext;
      delete entry.executionId;
    }
    const resume=Object.values(E.data(metadata()).runs).findLast(r=>r.kind==='chat'&&!r.jobId&&r.roleId===roleId&&r.targetId===messageId&&(retry||r.resumeDelivery));
    if(resume){entry.resumeDelivery=Boolean(resume.resumeDelivery||retry&&E.pendingDelivery(resume));entry.executionId=resume.id;}
    roles.set(roleId,entry);publishProgress(roleId);schedule(roleId,entry);
  }
  function acceptActivity(roleId,{waitingId,stamp}={}){
    const entry=roles.get(roleId);
    if(entry?.phase!=='waiting'||waitingId!==undefined&&waitingId!==entry.waitingId)return;
    if(stamp!==undefined){
      if(!Number.isSafeInteger(stamp)||stamp<0||stamp<=(entry.activityStamp??-1))return;
      entry.activityStamp=stamp;
    }
    return entry;
  }
  function userTyping(roleId,event){
    lease(roleId,event,true);
    if(composing(roleId))chatActivity();
    const entry=acceptActivity(roleId,event);if(!entry)return;
    entry.lastTypingAt=now();entry.hasActiveDraft=true;schedule(roleId,entry);
  }
  function userStoppedTyping(roleId,event){
    lease(roleId,event,false);
    const entry=acceptActivity(roleId,event);if(!entry)return;
    entry.hasActiveDraft=false;entry.lastTypingAt=entry.lastMessageAt;schedule(roleId,entry);
  }
  function pendingIds(roleId){return pendingMessages(roleId).map(m=>m.id);}
  function deliverItem(s,roleId,run,item,at){
    const msg=structuredClone(item.message);
    if(!Memory.readStampValid(s,roleId,item.memoryRead,dataDir,roleMessage,getMessageRole,getMessageSource))return false;
    const r=S.role(s,roleId);S.chatAllowed(r);
    const actions=R.values(s,'actions');
      if(item.protectedAsset&&!R.isEnabled(s,'selfie'))return false;
      if(msg.type==='image'&&(msg.meta?.stickerId?!actions.allowStickers:!R.get('selfie').canGenerateImages(s,r)))return false;
      if(msg.meta?.kind==='pat'&&!actions.allowPat||(msg.meta?.quote||item.quoteHead)&&!actions.allowQuote)return false;
      if(item.quoteHead&&!run.deliveryItems.some(row=>row.id===item.quoteHead&&row.deliveryStatus==='delivered'))return false;
      const quote=msg.meta?.quote;
      if(quote?.messageId){
        const source=getRoleMessage?getRoleMessage(roleId,quote.messageId):s.messages.find(m=>m.roleId===roleId&&m.id===quote.messageId);
        if(!source||history.isRecalled(source)){
          delete quote.messageId;
          quote.unavailable=source?'recalled':'deleted';
        }
      }
      const lastRoleAt=msg.type==='image'&&!msg.meta?.stickerId
        ?Math.max(s.messages.findLast(message=>message.roleId===roleId)?.createdAt||0,getLastMessage?.(roleId)?.createdAt||0,r.lastActiveAt||0)
        :0;
      msg.createdAt=Math.max(msg.createdAt||0,at,lastRoleAt?lastRoleAt+1:0);
      if(getRoleMessage?getRoleMessage(roleId,msg.id):s.messages.some(message=>message.id===msg.id))return false;
      if(msg.type==='voice'&&msg.sender==='assistant')msg.meta.voiceUnread=true;
      s.messages.push(msg);r.lastActiveAt=Math.max(r.lastActiveAt||0,msg.createdAt);r.hidden=false;
      const substantive=item.source!=='photo-wait'&&item.source!=='photo-error';
      if(msg.sender==='assistant'||msg.meta?.kind==='pat'){
        require('../state/messages.cjs').incrementUnread(r);
        run.visualDelivered=(run.visualDelivered||0)+1;
        if(substantive)run.deliveryDelivered=(run.deliveryDelivered||0)+1;
      }
      if(item.kind==='text'&&substantive)run.delivered++;
    return true;
  }
  function prepareSpeechFallback(s,run,item){
    const msg=item.message;
    if(item.suppressed||msg.sender!=='assistant')return;
    if(msg.type==='voice'&&!Voice.canSend(s,S.role(s,run.roleId),{outreach:run.outreach,now})){
      msg.type='text';msg.meta={degradedFromVoice:true};
    }
    if(msg.type!=='text'||!msg.meta?.degradedFromVoice||item.source==='model')return;
    // The first ID is the voice tool's receipt. Commit the remaining text
    // with it, in order, so a resumed delivery never resynthesizes or resplits.
    const parts=D.splitForTurn(msg.content,R.values(s,'segments'),run,item);
    item.kind='text';item.source='model';
    if(!parts.length){item.suppressed=true;return;}
    msg.content=parts[0];
    const tail=parts.slice(1).map(content=>{
      const id=S.id();
      return {...item,id,message:{...msg,id,content,meta:{...msg.meta}}};
    });
    run.deliveryItems.splice(run.deliveryCursor+1,0,...tail);
  }
  function advanceDelivery(s,run,next){
    prepareSpeechFallback(s,run,next);
    const delivered=!next.suppressed&&next.message.content.trim()&&deliverItem(s,run.roleId,run,next,now());
    next.deliveryStatus=delivered?'delivered':'rejected';
    if(!delivered)next.suppressed=true;
    run.deliveryCursor++;
    // Wallet actions return a transaction ID, not the chat bubble ID.
    const transactionId=next.message.meta?.transactionId;
    for(const row of E.data(s).actions){
      if(row.runId!==run.id)continue;
      const payment=transactionId&&row.result?.id===transactionId&&['send_transfer','send_redpacket','handle_payment'].includes(row.name);
      if(!payment&&row.result?.messageId!==next.id)continue;
      row.result.deliveryStatus=next.deliveryStatus;
      if(!delivered)row.result.error='消息投递被拒绝，未发出。';
      else if(row.name==='send_voice'&&s.messages.at(-1)?.type!=='voice')row.result.delivered='text';
    }
    for(const job of run.photoJobs||[])if(job.result?.messageId===next.id)job.result.deliveryStatus=next.deliveryStatus;
    return delivered;
  }
  async function generate(roleId,entry,backgroundSignal){
    if(stopped||roles.get(roleId)!==entry)return;
    if(entry.phase==='waiting')entry.phase='queued';
    if(entry.phase!=='queued')return;
    if(entry.kind==='moment'&&!backgroundSignal){
      entry.phase='background';entry.controller=new AbortController();
      try{await runBackground(child=>{entry.phase='queued';return generate(roleId,entry,child.signal);},{key:'manual-moment:'+roleId,roleId,signal:entry.controller.signal});}
      finally{if(entry.phase==='background'&&roles.get(roleId)===entry){roles.delete(roleId);publishProgress(roleId);if(!stopped)advanceQueue(roleId,entry);if(!roles.size)notifyIdle();}}
      return;
    }
    if(!backgroundSignal&&active+externalBusy()>=maxConcurrentChats){entry.timer=setTimeout(()=>track(generate(roleId,entry)),250);entry.timer.unref();return;}
    const pending=withTurnLock(roleId,current=>{
      if(current!==entry||entry.phase!=='queued')return null;
      const rows=editable(entry)?refreshWaiting(roleId,entry):entry.targetId?pendingMessages(roleId).filter(m=>m.id===entry.targetId):[];
      if(!rows)return null;
      entry.phase='generating';
      return rows;
    });
    if(!pending)return;
    if(!backgroundSignal)active++;
    if(!backgroundSignal)entry.controller=new AbortController();
    entry.startedAt=now();
    setProgress(roleId,entry,'preparing');
    const signal=backgroundSignal||entry.controller.signal,snapshot=roleReader(roleId)(),ids=pending.map(m=>m.id);
    const draft=ids.length?generations?.begin(ids,signal):null;
    const sentMessages=new Map(),knownMessageIds=internalIds(snapshot,roleId);
    const noteDelivered=messages=>{for(const m of messages)if(m.roleId===roleId&&(m.sender==='assistant'||m.meta?.kind==='pat')){sentMessages.set(m.id,m);knownMessageIds.add(m.id.toLowerCase());}};
    const liveChat=Boolean(entry.kind==='chat'&&entry.targetId&&!entry.outreach&&!entry.jobId);
    entry.personaRevision=S.role(snapshot,roleId).personaRevision||0;
    const publicSettings=entry.kind==='moment'?LifeMoments.publicWorldbook(snapshot,roleId):null;
    const historyRevision=history.revision(snapshot,roleId);
    const outreachLimit=entry.outreach?Outreach.effectiveSettings(snapshot,roleId,Schedule.currentState(snapshot,roleId,now())).historyCount:null;
    const checkPersona=state=>{
      if(entry.personaRevision!==(S.role(state,roleId).personaRevision||0))throw new Error(personaChanged);
      if(publicSettings!==null&&LifeMoments.publicWorldbook(state,roleId)!==publicSettings)S.fail('朋友圈设定已更新，请重试',409,'MOMENT_SETTINGS_CHANGED');
      return state;
    };
    // The model sees one friend's bounded conversation. Explicit history tools below
    // can still request that friend's complete history without loading other chats.
    let activeIds=[...ids],targetId=entry.targetId,userText='';
    let chatSnapshot,chatRevision;
    const readChat=()=>{
      const revision=getRevision?.();
      if(!chatSnapshot||!getRevision||revision!==chatRevision){
        chatSnapshot=readChatContext?readChatContext(roleId,entry.ceilingId||targetId,...(entry.retryContext?[entry.retryContext]:[])):getState();chatRevision=revision;
        if(entry.outreach)chatSnapshot=Outreach.historyWindow(chatSnapshot,roleId,outreachLimit);
      }
      return checkPersona(chatSnapshot);
    };
    const readHistory=()=>{
      if(entry.outreach)return readChat();
      const state=checkPersona(readRoleState?readRoleState(roleId):readChat());
      for(const id of internalIds(state,roleId))knownMessageIds.add(id);
      return state;
    };
    const dialogueRequest=()=>{
      const target=targetId&&entry.kind==='chat'&&!entry.outreach?roleMessage(roleId,targetId):null;
      return target?.meta?.transcript||target?.content||'';
    };
    const chatIds=()=>{for(const id of internalIds(readChat(),roleId))knownMessageIds.add(id);return knownMessageIds;};
    const writeChat=(fn,options={messages:{roleId}})=>{
      let appended;
      const result=mutate(s=>{checkPersona(s);const before=s.messages.length,value=fn(s);appended=s.messages.slice(before);return value;},options);
      noteDelivered(appended);return result;
    };
    const afterDeliverContext={userTurn:!!liveChat,companion,localMode,now,get turnId(){return entry.executionId;},
      get userMessageIds(){return liveChat?[...new Set([...activeIds,targetId].filter(Boolean))]:[];},getState:roleReader(roleId),getMetadata:metadata,readMemoryContext,getRoleMessage,readOutreachChat:entry.outreach?readChat:null,mutate:(fn,options={messages:{roleId}})=>mutate(fn,options),roleId,signal,onUsage,dataDir,demoModel,isInitialized,runBackground,modelApi};
    function setDelivering(value){
      if(roles.get(roleId)!==entry||Boolean(entry.delivering)===value)return;
      entry.delivering=value;
      if(entry.phase==='sending'&&setProgress(roleId,entry,value?'delivering':null))return;
      publishProgress(roleId);
    }
    let memoryRead=null;
    const writeStamped=(fn,stamp,options)=>writeChat(s=>{
      if(entry.kind==='moment'&&history.revision(s,roleId)!==historyRevision)S.fail('聊天记录已变更，本次分享已取消',409,'MOMENT_HISTORY_CHANGED');
      Memory.assertReadStamp(s,roleId,stamp,dataDir,roleMessage,getMessageRole,getMessageSource);
      const run=E.data(s).runs[entry.executionId],prior=run?.deliveryItems?.length||0;
      const result=fn(s);
      if(run)run.memoryRead=stamp;
      if(stamp&&run?.deliveryItems?.length>prior)for(const item of run.deliveryItems.slice(prior))item.memoryRead=stamp;
      return result;
    },options);
    const writeFromModel=(fn,options={messages:false})=>writeStamped(fn,memoryRead,options);
    const validateContact=()=>{
      const state=metadata();
      if(memoryRead)Memory.assertReadStamp(state,roleId,memoryRead,dataDir,roleMessage,getMessageRole,getMessageSource);
      checkPersona(state);
      if(entry.outreach&&(composing(roleId)||!Outreach.validate(state,roleId,entry.outreach,now(),getLastUserMessage?getLastUserMessage(roleId):undefined)))throw Object.assign(new Error('本次联系机会已失效'),{name:'AbortError'});
      if(entry.kind==='moment')LifeMoments.eligible(state,roleId);
      if(entry.jobId){
        const s=state,job=s.engine.jobs.find(j=>j.id===entry.jobId);
        const recipient=s.roles.find(r=>r.id===roleId),at=now();
        if(job?.status!=='running'||!recipient||recipient.deleted||recipient.permissions?.blocked||
          job.promiseGenerated&&(!Outreach.allowsPromise(s,roleId,at)||at>=J.promiseDeadline(job))){
          throw Object.assign(new Error('提醒暂时无法发送'),{name:'AbortError'});
        }
      }
    };
    const commitContact=s=>{
      if(!entry.outreach)return;
      const sent=[...sentMessages.values()].filter(m=>{
        if(history.revision(s,roleId)===historyRevision)return true;
        const row=s.messages.find(row=>row.id===m.id)||getRoleMessage?.(roleId,m.id);
        return row&&!history.isRecalled(row);
      });
      Outreach.commit(s,roleId,entry.outreach,{now:now(),delivered:sent.length>0,messages:sent,photoCount:sent.filter(m=>m.type==='image'&&!m.meta?.stickerId).length});
    };
    let deliveryTail=Promise.resolve(),finalHookSent=false,photoError,resumedIds;
    function hasPriorOutput(){
      const exec=E.data(metadata()),run=exec.runs[entry.executionId];
      return Boolean(sentMessages.size||exec.actions.some(a=>run&&E.inTurn(exec.runs,run,a)&&a.status==='completed'&&
        !a.result?.error&&a.result?.ok!==false&&a.result?.sent!==false&&a.result?.delivered!=='failed'&&R.toolEffect(a.name).kind!=='memory')||
        run?.deliveryItems?.some(item=>!item.suppressed&&item.message.content.trim())||
        run?.photoJobs?.some(job=>job.status==='pending'||job.status==='completed'||job.status==='failed'));
    }
    const photoTasks=[],deliveryWaiters=new Map();
    let voiceFallback=false,hasPhotoJob=false,feedbackQueued=false,relatedFailures='',feedbackStart;
    function deferMedia({voiceFallback:changed,failedWrites}){
      const note=media.failureNote(failedWrites);
      if(note===null)return false;
      voiceFallback||=changed;relatedFailures=note;
      return true;
    }
    function queueFeedback(){
      if(!liveChat||stopped||feedbackQueued||(!hasPhotoJob&&!voiceFallback))return;
      const run=E.data(metadata()).runs[entry.executionId];
      if(!run||run.status!=='completed'||run.feedbackFinished)return;
      const fact=media.receipt(run,voiceFallback,relatedFailures);
      if(!fact)return;
      feedbackQueued=true;
      feedback.add({roleId,runId:run.id,retryContext:entry.retryContext,historyStart:feedbackStart,
        personaRevision:entry.personaRevision,sourceIds:[...new Set([...activeIds,targetId])],fact});
    }
    let heldText=null,reminderSaveFailed=false,memoryWritten=false;
    function waitForDelivery(id,photoSignal=signal){
      const signal=photoSignal;
      const run=E.data(metadata()).runs[entry.executionId];
      if(!id||(run.deliveryItems||[]).slice(0,run.deliveryCursor||0).some(item=>item.id===id))return Promise.resolve();
      return new Promise((resolve,reject)=>{
        const ready=()=>{signal.removeEventListener('abort',abort);resolve();};
        const abort=()=>{
          const list=deliveryWaiters.get(id);
          if(list){const idx=list.indexOf(ready);if(idx>=0)list.splice(idx,1);if(!list.length)deliveryWaiters.delete(id);}
          reject(signal.reason||new DOMException('Cancelled','AbortError'));
        };
        signal.addEventListener('abort',abort,{once:true});
        const list=deliveryWaiters.get(id)||[];list.push(ready);deliveryWaiters.set(id,list);
      });
    }
    function drainDelivery({final=false,signal:deliverySignal=signal}={}){
      const draining=deliveryTail.then(async()=>{
        const signal=deliverySignal;
        try{
          for(;;){
            checkAbort(signal);validateContact();
            const pending=E.data(metadata()).runs[entry.executionId];
            if(!pending||!E.pendingDelivery(pending))break;
            const item=pending.deliveryItems[pending.deliveryCursor],settings=R.values(metadata(),'segments');
            if(item.deferredVoice||heldText&&!heldText.signal.aborted&&pending.deliveryCursor>=heldText.index)break;
            const hasPrevious=pending.delivered>0||pending.deliveryDelivered>0||pending.visualDelivered>0;
            if(item.message.type!=='voice'&&item.kind==='text'&&settings.enabled&&hasPrevious)await delay(D.delay(item.message.content,settings),undefined,{signal});
            checkAbort(signal);validateContact();setDelivering(true);
            let sent,finalTurn=false;
            mutate(s=>{
              checkPersona(s);const run=E.data(s).runs[entry.executionId],next=run.deliveryItems[run.deliveryCursor];
              if(!next||next.id!==item.id)S.fail('交付顺序已经改变，请重试',409,'DELIVERY_CHANGED');
              if(next.kind==='text'&&next.message.sender==='assistant'){
                const currentIds=internalIds(s,roleId);
                const ids=resumedIds||{has:id=>knownMessageIds.has(id)||currentIds.has(id)};
                const input=next.message.type==='voice'?next.message.content:displayInput(next.message.content);
                const clean=Voice.publicText((resumedIds?dialogueText:confirmedDialogue)(input,ids,{names:dialogueNames(s,roleId),request:dialogueRequest()}));
                if(next.message.type==='voice'&&clean!==next.message.content){next.message.type='text';next.message.meta={degradedFromVoice:true};}
                next.message.content=clean;
              }
              const before=s.messages.length;
              const delivered=advanceDelivery(s,run,next);
              sent=s.messages.slice(before);noteDelivered(sent);
              // A suppressed item must not re-commit the cumulative delivery history.
              if(delivered)commitContact(s);
              finalTurn=final&&!E.pendingDelivery(run)&&!(run.photoJobs||[]).some(photo=>photo.status==='pending');
            },{messages:{roleId,append:true}});
            if(sent.length&&item.source!=='photo-error'){
              finalHookSent||=finalTurn;
              await R.hooks('afterDeliver',{...afterDeliverContext,delivered:sent,signal,text:sent.filter(message=>message.type!=='image').map(message=>message.meta?.transcript||message.content).join('\n'),kind:entry.kind,finalTurn});
            }
            for(const ready of deliveryWaiters.get(item.id)||[])ready();deliveryWaiters.delete(item.id);
          }
        }finally{setDelivering(false);}
      });
      // The caller receives a failed drain. Keeping the internal chain settled
      // allows shutdown and a queued photo to observe the same cancellation.
      deliveryTail=draining.catch(()=>{});return draining;
    }
    async function queueText(text,{step=0,final=false,finalReply=false,signal:queueSignal=signal,insertAt}={}){
      const signal=queueSignal;
      const current=E.data(metadata()).runs[entry.executionId];
      const clean=Voice.publicText(confirmedDialogue(displayInput(text),chatIds(),{names:dialogueNames(metadata(),roleId),request:dialogueRequest()})).trim();
      if(clean){
        checkAbort(signal);validateContact();
        const settings=R.values(metadata(),'segments');
        const parts=D.splitForTurn(clean,settings,current).map(content=>({type:'text',content,meta:{replyClassified:true}}));
        writeFromModel(s=>{
          const run=E.data(s).runs[entry.executionId],before=run.deliveryItems?.length||0;
          for(const fragment of parts){
            const message={id:S.id(),roleId,sender:'assistant',createdAt:now(),status:'sent',...fragment};E.enqueue(s,entry.executionId,message,{kind:'text',step,memoryRead});
            E.data(s).runs[entry.executionId].deliveryItems.find(item=>item.id===message.id).source='model';
          }
          if(insertAt!==undefined&&insertAt<before){
            if(insertAt<(run.deliveryCursor||0))S.fail('交付顺序已经改变，请重试',409,'DELIVERY_CHANGED');
            run.deliveryItems.splice(insertAt,0,...run.deliveryItems.splice(before));
          }
          if(finalReply)E.data(s).runs[entry.executionId].finalQueued=true;
        },{messages:false});
      }
      else if(finalReply)writeFromModel(s=>{E.data(s).runs[entry.executionId].finalQueued=true;},{messages:false});
      await drainDelivery({final,signal});
      return Boolean(clean);
    }
    const onStepText=async(text,{step,photos,confirmations})=>{
      if(entry.kind!=='moment')text=Stickers.stripStickerTags(text);
      if(photos.length)text=D.photoReplyText(text);
      mutate(s=>{E.data(s).runs[entry.executionId].deliveryStep=step;},{messages:false});
      // Only the position is reserved. Unconfirmed text must not enter the
      // persistent delivery queue, including on interruption and restart.
      if(confirmations){
        const index=E.data(metadata()).runs[entry.executionId].deliveryItems?.length||0;
        heldText={step,text,index,signal,remaining:confirmations,failed:false};
        return Boolean(text);
      }
      return queueText(text,{step});
    };
    const onToolResult=async({effect,outcome,args,step,confirmed,memoryConfirmed})=>{
      if(liveChat&&memoryConfirmed)memoryWritten=true;
      // A corrected call can succeed before the character finishes replying.
      if(liveChat&&effect.operation==='future_task'&&args?.action==='create'&&args.userRequested===true)
        reminderSaveFailed=outcome?.saved===false;
      if(heldText?.step===step&&confirmed!==undefined){
        heldText.failed||=confirmed===false;
        if(--heldText.remaining===0){
          const plan=heldText;heldText=null;
          if(!plan.failed)return queueText(plan.text,{step,insertAt:plan.index});
        }
      }
      await drainDelivery();
    };
    function photoCapacity(s,run){
      return E.photoCapacity(s,run,now());
    }
    function startPhoto(perform,{waitText,kind,protectedAsset=false,count=1}){
      checkAbort(signal);validateContact();
      const photoJobId=S.id(),stamp=memoryRead,waiting=D.photoWaitingText(waitText,chatIds());
      const controller=liveChat?new AbortController():null;
      const parentSignal=signal,photoSignal=controller?.signal||signal;
      let waitingId;
      writeStamped(s=>{
        const run=E.data(s).runs[entry.executionId];
        if(count>photoCapacity(s,run))S.fail('本轮照片额度已用完');
        (run.photoJobs??=[]).push({id:photoJobId,kind,protectedAsset,reserved:count,queued:0,status:'pending',createdAt:now()});
        if(!waiting)return;
        const settings=R.values(s,'segments');
        const parts=D.split(waiting,settings);
        for(const content of parts.length?parts:[waiting]){
          waitingId=S.id();
          E.enqueue(s,run.id,{id:waitingId,roleId,sender:'assistant',type:'text',content,createdAt:now(),status:'sent'},{kind:'text',memoryRead:stamp});
          run.deliveryItems.find(item=>item.id===waitingId).source='photo-wait';
        }
      },stamp,{messages:false});
      if(controller){
        hasPhotoJob=true;
        photoControllers.set(controller,{roleId,startedAt:now(),runId:entry.executionId,photoJobId,personaRevision:entry.personaRevision,sourceIds:[...activeIds,targetId]});
        publishProgress(roleId);
      }
      const wakeDeferred=()=>{if(!photoSignal.aborted&&!stopped)drainDelivery({signal:photoSignal}).catch(()=>{});};
      if(controller&&parentSignal!==photoSignal){
        if(parentSignal.aborted)wakeDeferred();
        else parentSignal.addEventListener('abort',wakeDeferred,{once:true});
      }
      const task=(async()=>{
        const signal=photoSignal;
        const flushes=[];
        const progress=fn=>{
          checkAbort(signal);validateContact();
          const result=writeStamped(fn,stamp,{messages:false}),flushing=drainDelivery({signal});flushing.catch(()=>{});flushes.push(flushing);return result;
        };
        const finishPhotoTurn=async()=>{
          if(!liveChat||finalHookSent||stopped||signal.aborted)return;
          if((E.data(metadata()).runs[entry.executionId]?.photoJobs||[]).some(job=>job.status==='pending'))return;
          finalHookSent=true;
          await R.hooks('afterDeliver',{...afterDeliverContext,signal,text:'',kind:entry.kind,finalTurn:true});
        };
        try{
          await drainDelivery({signal});await waitForDelivery(waitingId,signal);checkAbort(signal);
          const shotJob=s=>E.data(s).runs[entry.executionId]?.photoJobs?.find(job=>job.id===photoJobId);
          const imageCheckpoint=(index,record)=>{
            checkAbort(signal);
            const config=require('./models.cjs').resolve(imageState,'image');
            const receipt=Receipts.remember(dataDir,config,record);
            let previous;
            try{
              writeStamped(s=>{
                const job=shotJob(s);
                if(job?.status!=='pending')throw new DOMException('拍摄已停止','AbortError');
                previous=job.shots?.[index];
                (job.shots??=[])[index]=receipt;
                job.sourceIds=[...activeIds,targetId];
                job.memoryRead=stamp;
              },stamp,{messages:false});
            }catch(error){
              Receipts.release(dataDir,receipt);throw error;
            }
            Receipts.release(dataDir,previous);
          };
          const photoQueued=(s,index,receipt)=>{
            const job=shotJob(s);
            if(!job||job.status!=='pending'||job.queued>=job.reserved)S.fail('拍摄额度已用完');
            const item=E.data(s).runs[entry.executionId].deliveryItems?.find(m=>m.id===receipt.messageId);
            if(item)item.photoJobId=photoJobId;
            job.queued++;
            if(job.queued===job.reserved)job.result=receipt;
            const shot=job.shots?.[index];
            if(shot){shot.phase='queued';delete shot.image;}
          };
          const imageState={settings:readChat().settings};
          const result=await perform({getState:readChat,imageCheckpoint,photoQueued,getRoleMessage:getRoleMessage||roleMessage,roleId,executionId:entry.executionId,signal,onUsage,dataDir,demoModel,deferChatActions:true,liveRequestIds:new Set([...activeIds,targetId]),mutate:progress,mutateFromModel:progress,mutatePhotoProgress:progress});
          await Promise.all(flushes);checkAbort(signal);
          if(result?.sentToChat&&result?.messageId){
            const latest=metadata(),delivered=shotJob(latest);
            const actual=E.data(latest).runs[entry.executionId]?.deliveryItems?.filter(item=>item.photoJobId===photoJobId&&item.deliveryStatus==='delivered');
            if(!delivered||actual?.length!==delivered.reserved||!roleMessage(roleId,result.messageId))S.fail('照片生成完成但未能投递到聊天',502,'PHOTO_NOT_DELIVERED');
            result.deliveryStatus='delivered';
          }
          mutate(s=>{
            const run=E.data(s).runs[entry.executionId],photo=run?.photoJobs?.find(job=>job.id===photoJobId);
            if(photo)E.completePhoto(s,run,photo,result,now());
          },{messages:false});
          await finishPhotoTurn();
        }catch(error){
          if(signal.aborted||stopped){
            // Reminder and outreach photos belong to their parent turn. Ordinary
            // chat photos have their own controller and are settled by cancelPhotos.
            if(!controller&&!stopped)mutate(s=>{
              const run=E.data(s).runs[entry.executionId];
              E.interruptPhoto(s,run,run?.photoJobs?.find(item=>item.id===photoJobId));
            },{messages:false});
            photoError=error;return;
          }
          if(!liveChat&&error.code==='MEMORY_CHANGED'){photoError=error;return;}
          logger.warn('异步照片生成失败:',roleId,error?.code||'',error?.message||String(error));
          await Promise.allSettled(flushes);
          if(signal.aborted||stopped)return;
          // Live chats report one outcome for the whole batch after delivery.
          mutate(s=>{
            const execution=E.data(s),run=execution.runs[entry.executionId],photo=run?.photoJobs?.find(job=>job.id===photoJobId);
            if(photo?.status!=='pending')return;
            const photoCount=(run.deliveryItems||[]).filter(item=>item.photoJobId===photoJobId&&item.deliveryStatus==='delivered').length;
            photo.status='failed';photo.error=String(error.message).slice(0,1000);photo.completedAt=now();
            for(const action of execution.actions)if(action.runId===entry.executionId&&action.result?.photoJobId===photoJobId){
              action.status='failed';action.error=photo.error;action.result={photoJobId,pending:false,photoCount,failed:true};
            }
            const role=s.roles.find(r=>r.id===roleId);
            if(!liveChat&&role&&!role.deleted&&!role.permissions?.blocked&&entry.personaRevision===(role.personaRevision||0)&&entry.kind==='chat'){
              const message=D.photoFailureMessage({roleId,count:photoCount,code:error.code,at:now()});
              deliverItem(s,roleId,run,{message,kind:'text',source:'photo-error'},message.createdAt);
            }
          },{messages:{roleId,append:true}});
          for(const shot of E.data(metadata()).runs[entry.executionId]?.photoJobs?.find(item=>item.id===photoJobId)?.shots||[])Receipts.release(dataDir,shot);
          await finishPhotoTurn();
        }
      })();
      task.finally(()=>{
        if(controller&&parentSignal!==photoSignal)parentSignal.removeEventListener('abort',wakeDeferred);
        if(controller&&photoControllers.delete(controller)&&!stopped)publishProgress(roleId);
        queueFeedback();
        if(!stopped&&active===0&&photoControllers.size===0)background.pump();
      }).catch(report);
      if(liveChat)track(task);else photoTasks.push(task);
      return {pending:true,photoJobId};
    }
    try{
      validateContact();
      // A chat-triggered local daily plan can itself cost a model call.
      // Do not queue one until the user's messages have survived the wait.
      if(localMode&&liveChat&&activeIds.length&&!entry.retryContext&&!entry.resumeDelivery)ensureLocalSchedule(roleId);
      const voices=activeIds.map(id=>roleMessage(roleId,id)).filter(m=>m?.type==='voice'&&!ModelImages.expired(m,'voice')&&!m.meta?.transcript?.trim());
      await Promise.allSettled(voices.map(async message=>
        Voice.transcribeRecording(metadata(),message,{mutate,onUsage,dataDir,demoModel,onTranscript:observeChatIntent})));
      checkAbort(signal);
      for(const {id,createdAt,meta} of voices){
        const current=roleMessage(roleId,id);
        if(current?.status!=='pending'||current.type!=='voice'||current.sender!=='user'||current.createdAt!==createdAt||
            current.meta?.audio!==meta?.audio||current.meta?.expired||history.isRecalled(current)||!current.meta?.transcript?.trim()){
          activeIds=activeIds.filter(activeId=>activeId!==id);
        }
      }
      if(voices.length&&!activeIds.length&&!entry.paymentId&&entry.kind==='chat'&&!entry.resumeDelivery)return;
      targetId=activeIds.at(-1)||entry.paymentId||targetId;
      setChatTarget(roleId,entry,targetId);
      chatSnapshot=undefined;
      const job=entry.jobId&&snapshot.engine.jobs.find(j=>j.id===entry.jobId);
      const runs=E.data(snapshot).runs,reserved=runs[entry.executionId];
      const continuing=liveChat&&reserved&&!entry.resumeDelivery&&entry.events.has(reserved.targetId);
      if(liveChat&&reserved&&!entry.resumeDelivery&&(!continuing||reserved.photoJobs?.some(photo=>photo.status==='pending')))delete entry.executionId;
      const previous=targetId&&Object.values(runs).findLast(r=>r.roleId===roleId&&r.targetId===targetId&&r.kind===entry.kind);
      if(!entry.executionId){
        const id=[entry.kind,roleId,targetId||S.id()].join(':');
        entry.executionId=job?['job',job.id,job.nextAt].join(':'):previous?.id||(Object.hasOwn(runs,id)?id+':'+S.id():id);
      }
      const run=mutate(s=>{
        checkPersona(s);
        const run=E.start(s,{id:entry.executionId,roleId,kind:entry.kind,jobId:entry.jobId,now:now()});
        if(continuing&&reserved.targetId!==targetId)run.actionTurnId=reserved.actionTurnId||reserved.targetId;
        if(entry.personaRevision!==undefined){
          if((run.personaRevision||0)!==entry.personaRevision){
            delete run.answer;delete run.segments;delete run.pendingActionMessages;delete run.pendingMemoryReads;delete run.memoryRead;delete run.resumeDelivery;run.delivered=0;
            E.clearDelivery(run);
          }
          run.personaRevision=entry.personaRevision;
        }
        // Older interrupted replies have no record of the facts the model read.
        if(!Object.hasOwn(run,'memoryRead')&&(run.answer!==undefined||run.pendingActionMessages?.length)&&
          (!R.isEnabled(s,'memory')||s.engine?.data?.memory?.readRevision||Memory.listMergedCards(s,roleId,{dataDir,status:'archived',limit:1}).length)){
          delete run.answer;delete run.segments;delete run.pendingActionMessages;delete run.pendingMemoryReads;delete run.resumeDelivery;run.delivered=0;
        }
        if(run.targetId!==targetId){delete run.answer;delete run.segments;delete run.memoryRead;run.delivered=0;delete run.resumeDelivery;run.targetId=targetId;run.acceptedAt=entry.firstMessageAt??entry.startedAt;delete run.modelCompletedAt;delete run.deliveredAt;E.clearDelivery(run);}
        E.migrateDelivery(s,run);
        if(run.answer===undefined){delete run.modelCompletedAt;delete run.deliveredAt;}
        run.outreach=Boolean(entry.outreach);
        run.status='running';run.acceptedAt??=entry.firstMessageAt??entry.startedAt;return structuredClone(run);
      },{messages:false}).value;
      const deferChatActions=entry.kind!=='moment';
      const liveRequestIds=liveChat?new Set([...activeIds,targetId]):null;
      // Read after transcription. The original pending snapshot may still contain empty audio.
      if(liveChat)userText=[...liveRequestIds].map(id=>roleMessage(roleId,id))
        .filter(m=>m?.sender==='user'&&!history.isRecalled(m))
        .map(m=>m.type==='voice'?m.meta?.transcript:m.type==='text'?m.content:'').filter(Boolean).join('\n');
      const allowedTools=(s,r,c)=>{
        const definitions=R.tools(s,r,c,{localMode,liveChat,now,userText,roleMessage,liveRequestIds,dataDir});
        if(entry.kind==='moment')return [];
        if(entry.kind==='reminder'&&!job?.userRequested){
          const permitted=['query_life_schedule','recall_memory','reply_quote','pat_user','search_stickers','send_sticker','send_voice','send_photo'];
          return require('./actions.cjs').withMessageTargets(definitions.filter(t=>permitted.includes(t.function.name)));
        }
        if(entry.outreach){
          const cfg=Outreach.effectiveSettings(s,roleId,Schedule.currentState(s,roleId,now())),names=['query_life_schedule','recall_memory','pat_user','reply_quote','search_stickers','send_sticker','select_message_targets'];
          if(Voice.canSend(s,r,{outreach:true,now}))names.push('send_voice');
          if(cfg.photoEnabled&&R.get('selfie').canGenerateImages(s,r)&&Outreach.remainingPhotos(s,roleId,now())>0)names.push('send_photo');
          return require('./actions.cjs').withMessageTargets(definitions.filter(t=>names.includes(t.function.name)));
        }
        return definitions;
      };
      const perform=async(name,args,ctx)=>{
        validateContact();
        const effect=R.toolEffect(name,args);
        if(effect.kind==='photo'){
          const state=metadata(),run=E.data(state).runs[entry.executionId];
          const remaining=photoCapacity(state,run);
          if(remaining<=0)S.fail('本轮照片额度已用完');
          if(effect.generate)args={...args,count:Math.min(args.count||1,remaining)};
        }
        const operation=effect.kind==='voice'?'voice':effect.generate?'image':null;
        // A real, pending synthesis can be interrupted. A ready voice goes straight to delivery.
        if(operation==='voice'&&liveChat&&!entry.protectImageDelivery)entry.voiceWaiting=true;
        setProgress(roleId,entry,operation?'media':'tool',operation);
        try{return await R.executeTool(name,args,ctx);}
        finally{
          if(operation==='voice')entry.voiceWaiting=false;
          const pendingImage=E.data(metadata()).runs[entry.executionId]?.photoJobs?.some(photo=>photo.status==='pending');
          setProgress(roleId,entry,pendingImage?'media':'preparing',pendingImage?'image':undefined);
        }
      };
      const executeTool=async(name,args,ctx)=>{
        const effect=R.toolEffect(name,args);
        if(liveChat&&(effect.kind==='voice'||effect.kind==='photo'))feedbackStart=ctx.sentHistoryStart;
        let referenceIds;
        const readReference=()=>{
          const messages=entry.outreach?readChat().messages.filter(m=>!args.messageId||m.id===args.messageId).slice(-30):args.messageId?[roleMessage(roleId,args.messageId)].filter(Boolean):getRecentRoleMessages?getRecentRoleMessages(roleId):readHistory().messages.filter(message=>message.roleId===roleId).slice(-30);
          referenceIds=messages.map(message=>message.id);
          for(const id of referenceIds)knownMessageIds.add(id.toLowerCase());
          return checkPersona({...metadata(),messages});
        };
        let requestState;
        if(liveRequestIds&&effect.imageInput){
          requestState=readChat();
          const quoteIds=requestState.messages.filter(m=>liveRequestIds.has(m.id)).map(m=>m.meta?.quote?.messageId).filter(Boolean);
          const missing=quoteIds.filter(id=>!requestState.messages.some(m=>m.id===id)).map(id=>roleMessage(roleId,id)).filter(Boolean);
          if(missing.length)requestState={...requestState,messages:[...missing,...requestState.messages]};
        }
        const photoInput=requestState?imageRequest(requestState,roleId,liveRequestIds):undefined;
        const reference=effect.readScope==='reference';
        // Never widen a proactive conversation beyond its authorized window.
        const indexed=targetRows&&!entry.outreach&&effect.history;
        const readIndexed=()=>checkPersona(metadata());
        const historyState=indexed?readIndexed:readHistory;
        const writeScope=()=>{
          if(reference){
            if(indexed&&!args.messageId){
              const result=require('./actions.cjs').resolveMessageTarget(readIndexed(),roleId,args,{action:'reply_quote',ctx:actionContext});
              referenceIds=result.message?[result.message.id]:result.candidates.map(m=>m.messageId);
            }
            return {roleId,ids:referenceIds,sparse:true};
          }
          if(!indexed)return effect.operation==='recall_message'?true:effect.history?{roleId}:false;
          if(effect.operation!=='recall_message')return {append:true};
          // Resolve before the sparse write, then re-check the mutable copy.
          const result=require('./actions.cjs').resolveMessageTarget(readIndexed(),roleId,args,{action:'recall_message',ctx:actionContext});
          const ids=result.message?[result.message.id]:result.candidates.map(m=>m.messageId);
          return {roleId,ids,references:true};
        };
        const actionContext={...ctx,now,userText,liveChat,companion,outreachTicket:entry.outreach,jobId:entry.jobId,memoryRead,roleMessage,readPrivateMessages,config:ctx.sentConfig,modelApi,getState:reference?readReference:effect.history?historyState:readChat,targetRows:indexed?targetRows:undefined,
          getRoleMessage:entry.outreach&&effect.kind!=='memory'?undefined:(getRoleMessage||roleMessage),getMessageRole:entry.outreach&&effect.kind!=='memory'?undefined:(getMessageRole||messageRole),dataDir,executionId:entry.executionId,demoModel,deferChatActions,allowDirectImageDelivery:false,imageRequest:photoInput,liveRequestIds,mutate:fn=>writeChat(fn,{messages:false}),mutateFromModel:fn=>writeFromModel(fn,{messages:writeScope()})};
        actionContext.startPhoto=(operation,options)=>startPhoto(child=>operation({...actionContext,...child}),options);
        if(entry.kind==='reminder'&&!job?.userRequested&&!allowedTools(actionContext.getState(),S.role(actionContext.getState(),roleId),ctx.sentConfig).some(t=>t.function.name===name))
          S.fail('自主提醒无权执行该动作',403,'TOOL_UNAVAILABLE');
        if(entry.outreach&&!allowedTools(actionContext.getState(),S.role(actionContext.getState(),roleId),ctx.sentConfig).some(t=>t.function.name===name))
          S.fail('主动联系无权执行该动作',403,'TOOL_UNAVAILABLE');
        const state=actionContext.getState(),resolved=R.resolveTool(name,args,state,S.role(state,roleId),ctx.sentConfig,actionContext);
        if(!effect.journal)return perform(name,args,actionContext);
        const result=await E.execute(resolved.name,resolved.args,actionContext,(_name,_args,operationContext)=>perform(name,args,operationContext));
        if(name==='post_moment'&&result?.pending)wakeMoments();
        return result;
      };
      let skip=false;
      const writeMoment=fn=>writeFromModel(s=>{
        if(entry.invitation&&!entry.invitation.claim()){
          E.data(s).runs[entry.executionId].delivered=1;
          return;
        }
        return fn(s);
      });
      const momentState=entry.kind==='moment'&&run.delivered===0&&run.answer===undefined&&!demoModel?metadata():null;
      if(momentState&&LifeMoments.canAttachPhoto(momentState,roleId)&&LifeMoments.hasReadyImageModel(momentState)){
        await LifeMoments.publishManualMoment({roleId,signal,dataDir,readPrivateMessages,clock:now,getState:readChat,mutate:writeMoment,onUsage,modelApi,complete:(s,answer,modelCompletedAt)=>{
          const current=E.data(s).runs[entry.executionId];Object.assign(current,{answer,modelCompletedAt,delivered:1});
        }});
      }else{
        let truncated=Boolean(run.truncated),rawAnswer=run.answer,language={allowForeign:true};
        const onSummaryDue=pressure=>{entry.summaryPressure=Math.max(entry.summaryPressure||0,pressure);};
        const ask=()=>P.run({purpose:'chat',onSummaryDue,takeFeedback:liveChat&&!entry.retryContext?()=>feedback.take(roleId):undefined,onDeferredMedia:liveChat?deferMedia:undefined,scheduleReader:roleReader(roleId),outreach:Boolean(entry.outreach),worldbookText:job?.roleId===roleId?job.note:'',getState:readChat,mutate:writeChat,getRoleMessage:entry.outreach?(getRoleMessage||roleMessage):getRoleMessage,getMessageRole:entry.outreach?(getMessageRole||messageRole):getMessageRole,getMessageSource,roleId,targetId,ceilingId:entry.ceilingId,currentIds:entry.ceilingId?[...entry.events]:activeIds,retryContext:entry.retryContext,executionId:entry.executionId,kind:entry.kind,replyGuidance:entry.kind==='chat'&&!entry.instruction,instruction:(entry.instruction||'')+E.recoveryNote(metadata(),entry.executionId),signal,onUsage,modelApi,dataDir,now,runBackground,localMode,tools:allowedTools,onMemoryRead:stamp=>{memoryRead=stamp;},allowToolOnly:true,onStreamEvent:draft?.observe,onStepText,onToolResult,onTruncated:()=>{truncated=true;},onRetry:liveChat?operation=>setProgress(roleId,entry,'model',operation||'retry'):undefined,onReply:ctx=>{language=ctx;if(liveChat)clearRetry(roleId,entry);},onProgress:liveChat?phase=>setProgress(roleId,entry,phase):undefined,executeTool});
        if(rawAnswer!==undefined){
          memoryRead=run.memoryRead;validateContact();
          resumedIds=chatIds();
          for(const item of run.deliveryItems||[])resumedIds.add(item.message.id.toLowerCase());
          rawAnswer=stripMessageNumbers(rawAnswer,resumedIds);
        }
        if(rawAnswer===undefined){
          rawAnswer=await ask();
        }
        const dialogueContext={names:dialogueNames(metadata(),roleId),request:dialogueRequest(),truncated};
        const strippedAnswer=entry.kind==='moment'||run.finalQueued?rawAnswer:Stickers.stripStickerTags(rawAnswer);
        rawAnswer=(resumedIds?dialogueText:confirmedDialogue)(displayInput(strippedAnswer),chatIds(),dialogueContext);
        skip=(entry.allowNoAction||entry.jobId||Boolean(entry.outreach))&&rawAnswer.trim()==='[NO_ACTION]';
        const answer=skip?'':D.photoReplyText(rawAnswer);
        const visibleAnswer=entry.kind==='moment'?answer:Voice.publicText(answer);
        if(truncated&&(entry.jobId||entry.outreach)&&!visibleAnswer.trim()&&!hasPriorOutput()){
          throw Object.assign(new Error('回复达到长度上限，没有完整句子，请手动重试。'),{code:'PROVIDER_RESPONSE',status:502,manualRetry:true});
        }
        if(entry.kind!=='moment'&&!run.finalQueued&&!skip&&!visibleAnswer.trim()&&!truncated){
          if(!hasPriorOutput()&&!memoryWritten){
            if(entry.allowNoAction)skip=true;
            else if(entry.outreach)S.fail('自定义联系已到时间，模型未给出可发送的消息',502,'PROVIDER_RESPONSE');
            else if(!entry.jobId)S.fail('模型没有返回可见文字',502,'PROVIDER_EMPTY');
          }
        }
        checkAbort(signal);entry.phase='sending';
        setProgress(roleId,entry,'delivering');
        validateContact();
        writeFromModel(s=>{
          const run=E.data(s).runs[entry.executionId];Object.assign(run,{answer,memoryRead,updatedAt:now()});
          if(truncated)run.truncated=true;
          run.modelCompletedAt??=now();
          for(const m of s.messages)if(activeIds.includes(m.id)){m.status='sent';delete m.error;}
        },{messages:activeIds.length?{roleId,ids:activeIds}:false});
        if(entry.kind==='moment'&&run.delivered===0&&answer.trim()){
          const content=LifeMoments.publicText(answer,10000);
          if(!content)S.fail('朋友圈没有可见正文',502,'PROVIDER_RESPONSE');
          writeMoment(s=>{
            LifeMoments.eligible(s,roleId);
            LifeMoments.assertNoPrivateQuote(s,roleId,content,readPrivateMessages,dataDir);
            LifeMoments.publishPost(s,roleId,content,[],now());
            E.data(s).runs[entry.executionId].delivered=1;
          });
        }else{
          if(!run.finalQueued)await queueText(answer,{step:(E.data(metadata()).runs[entry.executionId].deliveryStep||0)+1,finalReply:true});
          if(!liveChat&&(E.data(metadata()).runs[entry.executionId]?.photoJobs||[]).some(photo=>photo.status==='pending')){entry.phase='generating';setProgress(roleId,entry,'media','image');}
          await Promise.all(photoTasks);if(photoError)throw photoError;
          entry.phase='sending';
          await drainDelivery({final:true});
          if(reminderSaveFailed)writeFromModel(s=>{
            S.message(s,S.role(s,roleId),'system','提醒未保存，到时不会通知你','text',{meta:{reminderFailed:true},createdAt:now()});
          },{messages:{roleId,append:true}});
          if(truncated)writeFromModel(s=>{
            S.message(s,S.role(s,roleId),'system','回复太长，后面的内容没有发出','text',{meta:{kind:'truncated'}});
            delete E.data(s).runs[entry.executionId].truncatedLimit;
            delete E.data(s).runs[entry.executionId].truncated;
          },{messages:{roleId,append:true}});
          const hasPendingPhotos=(E.data(metadata()).runs[entry.executionId]?.photoJobs||[]).some(photo=>photo.status==='pending');
          if(!finalHookSent&&!hasPendingPhotos){finalHookSent=true;await R.hooks('afterDeliver',{...afterDeliverContext,text:'',kind:entry.kind,finalTurn:true});}
        }
      }
      // A new message can settle this job while its final delivery hook is awaiting.
      // The old turn must not advance a recurring reminder a second time.
      checkAbort(signal);
      if(skip&&entry.outreach)validateContact();
      mutate(s=>{
        if(skip&&entry.outreach)Outreach.commit(s,roleId,entry.outreach,{now:now(),skipped:true});
        const run=E.data(s).runs[entry.executionId];
        const error=entry.jobId&&!run.delivered&&!run.deliveryDelivered?
          run.photoJobs?.find(photo=>photo.status==='failed'&&photo.error)?.error||'没有发送提醒消息':'';
        run.status=error?'failed':'completed';run.updatedAt=now();run.deliveredAt=now();delete run.error;delete run.resumeDelivery;
        require('./usage.cjs').recordRound(s,run);
        if(error)run.error=error;
        if(entry.jobId)J.finish(s,entry.jobId,{now:now(),error,deliveredText:J.deliveredWords(run)});
      },{messages:false});
    }catch(error){
      entry.contactError=error.name==='AbortError'?'':error.message;
      entry.manualRetry=error.manualRetry===true;
      if(signal.aborted||stopped)return;
      entry.controller.abort(error);
      if(error.code==='MEMORY_CHANGED'&&entry.executionId)mutate(s=>{
        const run=E.data(s).runs[entry.executionId];if(!run)return;
        delete run.answer;delete run.segments;delete run.memoryRead;delete run.pendingActionMessages;delete run.pendingMemoryReads;delete run.resumeDelivery;
        run.delivered=0;E.clearDelivery(run);
      },{messages:false});
      if(entry.outreach&&error.name==='AbortError'){
        if(entry.executionId)mutate(s=>{const run=E.data(s).runs[entry.executionId];if(run){run.status='interrupted';run.error=error.message;run.updatedAt=now();}},{messages:false});
        return;
      }
      if(entry.jobId&&error.name==='AbortError'){
        mutate(s=>{
          const job=s.engine.jobs.find(j=>j.id===entry.jobId);
          const run=entry.executionId&&E.data(s).runs[entry.executionId];
          if(job?.promiseGenerated){
            const words=J.deliveredWords(run);J.finish(s,entry.jobId,{now:now(),error:words?'':error.message,deliveredText:words});if(run)run.status=words?'completed':'interrupted';
          }else if(run?.delivered>0){J.finish(s,entry.jobId,{now:now(),deliveredText:J.deliveredWords(run)});run.status='completed';}
          else{
            if(job?.status==='running')job.status='pending';
            if(run)run.status='interrupted';
          }
          if(run)run.updatedAt=now();
        },{messages:false});
        return;
      }
      const reason=error.manualRetry?error.message:error.upstreamStatus||/^PROVIDER_/.test(error.code||'')?AI.formatDiagnostic(error):String(error.message).slice(0,1000);
      mutate(s=>{
        const run=entry.executionId&&E.data(s).runs[entry.executionId];
        if(run){run.status='failed';run.error=reason;run.updatedAt=now();}
        if(activeIds.length)for(const message of s.messages)if(activeIds.includes(message.id)&&message.sender==='user'&&['pending','sent'].includes(message.status)){message.status='error';message.failureId=S.id();message.error=reason;}
        if(entry.jobId)J.finish(s,entry.jobId,{now:now(),error:error.message,deliveredText:J.deliveredWords(run),manualRetry:entry.manualRetry});
      },{messages:activeIds.length?{roleId,ids:activeIds}:false});
      if(!activeIds.length)report(error);
    }finally{
      clearTimeout(entry.retryTimer);
      try{
        if(!stopped&&liveChat&&!finalHookSent&&signal.aborted&&signal.reason?.abortSource==='replaced'){
          Schedule.finishInterrupted({...afterDeliverContext,kind:entry.kind,finalTurn:true});
        }
        if(!stopped)draft?.close([...sentMessages.keys()],signal.aborted||Boolean(entry.contactError));
        if(!stopped&&liveChat&&sentMessages.size)chatActivity();
        if(!stopped&&!demoModel&&liveChat&&!signal.aborted&&sentMessages.size&&entry.summaryPressure!==undefined)
          summaries.schedule(roleId,entry.summaryPressure);
        if(!stopped)mutate(s=>{
          if(entry.outreach)Outreach.errorRelease(s,roleId,entry.outreach,{now:now(),error:entry.contactError||'',manualRetry:entry.manualRetry});
          E.pruneHistory(s,now(),roleMessage);
        },{messages:false});
      }finally{
        if(!backgroundSignal){active--;if(active===0)background.pump();}
        if(roles.get(roleId)===entry){
          roles.delete(roleId);
          publishProgress(roleId);
          if(!stopped&&entry.retryContext){
            // Messages already pending when the retry began are not in
            // followUps. Merge both queues once, preserving conversation order.
            const next=new Set([...pendingIds(roleId),...(entry.followUps||[])]);
            next.delete(entry.targetId);
            for(const id of next)enqueue(roleId,id);
          }else if(!stopped&&entry.followUps?.length)advanceQueue(roleId,entry);
          else if(!stopped&&entry.resumeDelivery){
            for(const id of pendingIds(roleId))enqueue(roleId,id);
          }
          if(!roles.size)notifyIdle();
        }
        queueFeedback();
        if(!stopped)feedback.pump(roleId);
      }
    }
  }
  function ensureLocalSchedule(roleId){
    if(!localMode||companion||stopped||demoModel)return false;
    const at=now(),state=getMetadata?getMetadata():getState();
    const role=state.roles.find(item=>item.id===roleId);
    if(!role||role.deleted||role.permissions?.blocked)return false;
    if(!require('./models.cjs').hasReadyChatModel(state,{skipMock:true}))return false;
    const view=Schedule.view(state,roleId,at),generation=view.generation;
    if(!R.isEnabled(state,'schedule')||!view.settings.enabled||view.settings.autoGenerate===false||view.plan)return false;
    if(generation.status==='failed'&&generation.day===view.today&&(generation.terminal||generation.attempts>=3||at<generation.retryAt))return false;
    const scope=dataDir||'mem';
    if(Schedule.isGenerating(roleId,scope))return false;
    runBackground(({signal,mutate:write})=>{
      const meta=getMetadata?getMetadata():getState();
      const target=meta.roles.find(item=>item.id===roleId);
      if(!target||target.deleted||target.permissions?.blocked)return;
      if(!require('./models.cjs').hasReadyChatModel(meta,{skipMock:true}))return;
      const current=Schedule.view(meta,roleId,now()),previous=current.generation;
      if(!R.isEnabled(meta,'schedule')||!current.settings.enabled||current.settings.autoGenerate===false||current.plan)return;
      if(previous.status==='failed'&&previous.day===current.today&&(previous.terminal||previous.attempts>=3||now()<previous.retryAt))return;
      const latest=readRoleState?readRoleState(roleId):getState();
      return Schedule.generateForRole(latest,{roleId,mutate:write,signal,now,modelApi,onUsage,dataDir,getMessageSource,getState:readRoleState?()=>readRoleState(roleId):getState,scope,localMode:true});
    },{key:'schedule-daily:'+roleId,roleId});
    return true;
  }
  function initiate(roleId,{instruction,kind='chat',jobId,outreach,invitation,allowNoAction=false}){
    if(invitation&&roles.get(roleId)?.invitation?.id===invitation.id)return true;
    if(roles.has(roleId)||outreach&&composing(roleId))return false;
    const entry={phase:'waiting',lastMessageAt:now(),lastTypingAt:now(),instruction,kind,jobId,outreach,invitation,allowNoAction};roles.set(roleId,entry);track(generate(roleId,entry));return true;
  }
  function cancelJob(id){for(const [roleId,entry]of [...roles])if(entry.jobId===id){cancel(roleId,{keepPending:true,keepPhotos:true});for(const messageId of pendingIds(roleId))enqueue(roleId,messageId);}}
  function nextBackgroundWake(s,at){
    // Minute maintenance remains available for daily schedule and memory jobs.
    // User-visible deadlines below always wake sooner, without reparsing idle state.
    let wake=at+60000;
    const backgroundReady=!demoModel&&require('./models.cjs').hasReadyChatModel(s);
    const future=value=>{if(Number.isFinite(value)&&value>at)wake=Math.min(wake,value);};
    const due=value=>future(value>at?value:at+1000);
    const timezone=s.settings.timezone||T.DEFAULT_ZONE,day=T.dayKey(at,timezone);
    future(T.resolveLocal(T.addDays(day,1),'00:00',timezone));
    future(s.profile.status?.expiresAt);
    for(const job of s.engine.jobs)if(job.status==='pending')due(job.nextAt);
    const refundMs=R.values(s,'actions').refundHours*3600000;
    for(const payment of s.wallet.transactions)if(!payment.serverOwned&&payment.status==='pending')due(payment.createdAt+refundMs);
    const schedule=s.engine.data.schedule||{},outreach=s.engine.data.outreach||{},memory=s.engine.data.memory||{},moments=s.engine.data.lifeMoments||{};
    const outreachPending=Object.values(outreach.records||{}).some(row=>row?.pending);
    const memorySettings=R.values(s,'memory');
    future(summaries.quietAt);
    for(const role of s.roles){
      const id=role.id,plan=schedule.days?.[id],cursor=memory.cursors?.[id],record=outreach.records?.[id],hold=outreach.holds?.[id];
      future(plan?.endAt);
      future(schedule.generation?.[id]?.retryAt);
      future(Math.max(Memory.nextReflectionAt(cursor,memorySettings),summaries.quietAt));
      if(plan){
        if(plan.timelineVersion===2){
          for(const slot of plan.slots||[]){
            future(slot.startAt);future(slot.endAt);
            if(slot.restType==='night_sleep')future(slot.startAt-30*60000);
            // An activity-ended moment can become eligible 5–15 minutes later.
            for(let minute=5;minute<=15;minute++)future(slot.endAt+minute*60000);
          }
        }else{
          const local=T.parts(at,timezone),clock=String(local.hour).padStart(2,'0')+':'+String(local.minute).padStart(2,'0');
          const nextClock=(plan.slots||[]).flatMap(slot=>[slot.start,slot.end]).filter(value=>value>clock).sort()[0];
          if(nextClock)future(T.resolveLocal(plan.day,nextClock,timezone));
        }
        for(const surprise of plan.surprises||[])if(!surprise.triggered)future(surprise.at??require('./schedule-timeline.cjs').stamp(plan.day,surprise.atHm,timezone,plan.timelineVersion===2?(plan.boundary||'07:00'):'00:00'));
      }
      for(const event of schedule.userEvents?.[id]||[])if(event.status==='pending'&&Number.isFinite(event.followUpAt)){
        const start=J.globalQuietEnd(s,event.followUpAt);
        future(start);future(start+12*3600000);
      }
      future(drafts.get(id)?.until);
      for(const item of Object.values(moments.comments?.[id]||{}))if(item.status==='pending')future(item.retryAt);
      for(const item of Object.values(moments.records?.[id]||{})){future(item.retryAt);future(item.expiresAt);}
      future(record?.nextDueAt);future(record?.retryAt);future(record?.silentUntil);future(record?.pending?.expiresAt);future(hold?.dueAt);future(hold?.retryAt);
      future(record?.stagger?.at);
      if(!outreachPending&&!role.deleted&&!role.permissions?.blocked&&!isBusy(id)&&Outreach.enabled(s,id)&&record&&!(record.retryAt>at)){
        const current=Schedule.currentState(s,id,at),settings=Outreach.effectiveSettings(s,id,current);
        const interval=Outreach.idleMinutes(settings.minIdleMinutes,record.unanswered,settings.mode)*60000;
        future(Math.max(record.lastUserAt||0,record.lastAt||0)+interval);
        const user=getLastUserMessage?getLastUserMessage(id):{createdAt:record.lastUserAt||0};
        const last=getLastMessage?.(id);
        if(last){
          future(last.createdAt+15*60000);
          if(last.sender==='assistant'&&settings.mode==='custom')future(last.createdAt+interval);
        }
        if(Outreach.pickTrigger(s,role,settings,current,record,day,at,user,last))due(at);
      }
      const round=moments.idleRounds?.[id];
      if(backgroundReady&&R.values(s,'actions').allowMoments&&!role.deleted&&!role.permissions?.blocked&&!isBusy(id)&&!role.permissions?.onlyChat&&!role.permissions?.hideTheirMoments&&role.momentsAutoEnabled!==false&&moments.roles?.[id]?.enabled!==false&&schedule.generation?.[id]?.status!=='running'){
        const curSched=Schedule.currentState(s,id,at);
        if(!curSched?.generating){
          const vis=require('../../public/moment-visibility.js');
          const userPosts=moments.userPosts?.[id]||{};
          const canRetry=row=>!row||row.status==='pending'&&(row.attempts||0)<3&&!(row.retryAt>at);
          const notDone=m=>!(m.likes?.includes(id)&&m.comments?.some(c=>c.authorId===id));
          const hasMention=s.moments.some(m=>m.authorId==='me'&&vis.forRole(m,role)&&m.pendingMentions?.includes(id)&&canRetry(userPosts[m.id])&&notDone(m));
          const hasReply=curSched?.phone==='free'&&(!round||round.count<2)&&s.moments.some(moment=>moment.authorId===id&&vis.allows(moment.visibility,'me')&&moment.comments.some(comment=>comment.authorId==='me'&&!moments.comments?.[id]?.[comment.id]));
          const hasUserPost=curSched?.phone==='free'&&s.moments.some(m=>m.authorId==='me'&&vis.forRole(m,role)&&at-(m.createdAt||0)<=48*3600000&&!userPosts[m.id]&&notDone(m));
          if(hasMention&&(!curSched||curSched.phone==='free')||hasReply||hasUserPost)due(at);
        }
      }
    }
    // Registry extensions keep their original one-second polling contract.
    if(R.modules.some(module=>module.jobs.length&&!['schedule','outreach','life-moments','memory','actions','scheduler'].includes(module.id)))due(at);
    return wake;
  }
  const recovering=new Set();
  let purged=false;
  // Only a completed photo tail can resume without replaying a dialogue turn.
  function resumeQueuedPhotos(run){
    const {roleId,targetId}=run;
    if(!run.resumeDelivery||isBusy(roleId)||!E.pendingDelivery(run))return;
    if(!run.deliveryItems.slice(run.deliveryCursor).every(({message})=>message.type==='image'&&!message.meta?.stickerId))return;
    mutate(s=>{
      const current=E.data(s).runs[run.id],role=s.roles.find(r=>r.id===roleId);
      const target=s.messages.find(m=>m.id===targetId&&m.roleId===roleId&&m.sender==='user');
      for(const job of current.photoJobs)if(job.status==='completed')delete job.resumeImage;
      if(!target||target.status!=='error'||history.isRecalled(target)||ModelImages.expired(target,'image')||
         !role||role.deleted||role.permissions?.blocked||(role.personaRevision||0)!==(current.personaRevision||0))return;
      while(E.pendingDelivery(current))if(!advanceDelivery(s,current,current.deliveryItems[current.deliveryCursor]))return;
      target.status='sent';delete target.failureId;delete target.error;
      current.status='completed';current.updatedAt=current.deliveredAt=now();delete current.resumeDelivery;delete current.error;
    },{messages:{roleId,ids:[targetId]}});
  }
  function resumeImages(state){
    if(!purged){purged=true;try{Receipts.purge(dataDir,state.engine.data);}catch{}}
    const runs=Object.values(state.engine.data.execution?.runs||{});
    for(const run of runs)if(run.photoJobs?.some(job=>job.status==='completed'&&job.resumeImage))resumeQueuedPhotos(run);
    for(const run of runs)for(const job of run.photoJobs||[]){
      if(job.status!=='pending'||!job.resumeImage||recovering.has(job.id))continue;
      const index=Receipts.resumable(job);
      if(index<0)continue;
      const receipt=job.shots[index],roleId=run.roleId,controller=new AbortController(),{signal}=controller;
      const sourceIds=job.sourceIds||[run.targetId];
      recovering.add(job.id);
      photoControllers.set(controller,{roleId,runId:run.id,photoJobId:job.id,sourceIds,personaRevision:run.personaRevision||0,startedAt:now()});
      const allowed=s=>{
        const r=s.roles.find(item=>item.id===roleId);
        return r&&!r.deleted&&!r.permissions?.blocked&&R.get('selfie').canGenerateImages(s,r)&&
          (R.isEnabled(s,'selfie')||!job.protectedAsset&&!['selfie','outfit'].includes(job.kind))&&
          (r.personaRevision||0)===(run.personaRevision||0)&&sourceIds.every(id=>{
            const message=roleMessage(roleId,id);
            return message&&!history.isRecalled(message)&&!ModelImages.expired(message,'image');
          })&&Memory.readStampValid(s,roleId,job.memoryRead,dataDir,roleMessage,getMessageRole,getMessageSource);
      };
      track((async()=>{
        let result;
        try{
          if(allowed(state))result=await Receipts.resume(state,receipt,{signal,dataDir});
        }catch{/* Never resubmit a job whose result is unknown. */}
        if(stopped||signal.aborted)return;
        mutate(s=>{
          const execution=E.data(s),current=execution.runs[run.id],photo=current?.photoJobs?.find(item=>item.id===job.id);
          if(photo?.status!=='pending'||!photo.resumeImage)return;
          delete photo.resumeImage;
          if(!allowed(s))return E.interruptPhoto(s,current,photo);
          const message=result?{id:S.id(),roleId,sender:'assistant',status:'sent',createdAt:now(),type:'image',content:result.image,meta:{width:result.width,height:result.height}}:
            D.photoFailureMessage({roleId,count:index,at:now()});
          const id=message.id;
          if(!deliverItem(s,roleId,current,{message,kind:'message',memoryRead:job.memoryRead},now()))return E.interruptPhoto(s,current,photo);
          photo.status=result?'completed':'failed';photo.completedAt=now();
          if(result){
            photo.shots[index]={phase:'queued',width:result.width,height:result.height};
            const media={id:S.id(),roleId,...result,publicEligible:false,prompt:'照片',createdAt:now()};
            (s.engine.data.actions.roleMedia??=[]).push(media);
            photo.result={messageId:id,mediaId:media.id,sentToChat:true,count:index+1,deliveryStatus:'delivered'};
          }else photo.error='未能取回已提交的照片，没有重新生成';
          for(const action of execution.actions)if(action.runId===current.id&&action.result?.photoJobId===photo.id){
            action.status=photo.status;action.result=photo.result||{photoJobId:photo.id,pending:false,failed:true};
          }
        },{messages:{roleId}});
        Receipts.release(dataDir,receipt);
      })().finally(()=>{recovering.delete(job.id);photoControllers.delete(controller);if(!stopped)publishProgress(roleId);}));
    }
  }
  function tick(){
    if(stopped)return Promise.resolve();
    if(tickRunning)return Promise.resolve();
    tickRunning=true;
    tickPromise=track((async()=>{
      try{
      const initialized=await isInitialized();
      if(stopped)return;
      if(!initialized){lastCheckedRevision=undefined;lastPollAt=undefined;return;}
      const at=now(),currentRevision=getRevision?.();
      summaries.pump(at);
      // Keep the live polling window independent of revision-cache hits.
      // A new process, suspended clock or restore must not grant offline catch-up.
      const onlineSince=at>=lastPollAt&&at-lastPollAt<=2*pollMs?lastPollAt:at;
      lastPollAt=at;
      if(getRevision&&currentRevision===lastCheckedRevision&&at>=lastCheckedAt&&at<nextWakeAt)return;
      let snapshot,revision,metadata,metadataRevision;
      const backgroundState=()=>{
        const current=getRevision?.();
        if(!getRevision||!snapshot||current!==revision){snapshot=getState();revision=current;}
        return snapshot;
      };
      const backgroundMetadata=getMetadata?()=>{
        const current=getRevision?.();
        if(!getRevision||!metadata||current!==metadataRevision){metadata=getMetadata();metadataRevision=current;}
        return metadata;
      }:backgroundState;
      const backgroundMutate=(fn,options={messages:false})=>{snapshot=metadata=undefined;return mutate(fn,options);};
      const s=backgroundMetadata();
      resumeImages(s);
      wakeMoments(s);
      const context={getState:backgroundState,getMetadata:backgroundMetadata,readPrivateMessages,readChatContext,readRoleState,readMemoryContext,getPendingMessages,getRoleMessage,getMessageRole,getMessageSource,getLastMessage,getActiveChatRoles,getLastUserMessage,mutate:backgroundMutate,isBusy,maintenanceBusy,initiate,runBackground,localMode,now:at,clock:now,dataDir,demoModel,onUsage,modelApi,maxConcurrentChats};
      // Wallet maintenance uses elapsed time, even after sleeping or re-pairing.
      // Its mutation is synchronous and rechecks pending inside BEGIN IMMEDIATE.
      R.get('actions').jobs.find(job=>job.id==='payment-expiry').run({...context,getMetadata:()=>s});
      for(const [roleId,entry] of roles)if(entry.outreach&&J.explicitDue(s,roleId,at,onlineSince))cancel(roleId,{keepPending:true,keepPhotos:true});
      // The reminder job reads another full snapshot; idle ticks already know none are due.
      if(R.isEnabled(s,'scheduler')&&s.engine.jobs.some(job=>job.status==='pending'&&job.nextAt<=at))for(const job of R.get('scheduler').jobs)job.run({...context,onlineSince});
      // Paired profiles start without server jobs. User reminders created
      // afterwards belong here. The server alone runs the autonomous jobs.
      if(companion){
        const latest=backgroundMetadata(),lifetime=R.values(latest,'actions').refundHours*3600000;
        let nextDue=latest.engine.jobs.reduce((wake,job)=>
          job.status==='pending'?Math.min(wake,Math.max(at+1000,job.nextAt)):wake,Infinity);
        nextDue=Math.min(nextDue,MomentJobs.nextWake(latest,at));
        for(const t of latest.wallet.transactions)if(!t.serverOwned&&t.status==='pending')nextDue=Math.min(nextDue,t.createdAt+lifetime);
        // Only finish turns delivered on this device. Idle catch-up and daily
        // maintenance still belong to the server.
        if(!demoModel&&R.isEnabled(latest,'memory')){
          const settings=R.values(latest,'memory');
          let due=Infinity;
          for(const r of latest.roles)if(!r.deleted&&!r.permissions?.blocked)
            due=Math.min(due,Memory.nextReflectionAt(latest.engine.data.memory?.cursors?.[r.id],settings,true));
          due=Math.max(due,summaries.quietAt);
          if(due<=at&&!maintenanceBusy())await Memory.jobs[0].run({...context,companion:true});
          nextDue=Math.min(nextDue,due>at?due:at+30000);
        }
        if(!wakePending){lastCheckedAt=at;lastCheckedRevision=getRevision?.();nextWakeAt=nextDue;}
        return;
      }
      if(ticking)return;
      ticking=true;
      try{
        await R.runJobs(context,{skip:'scheduler',skipJob:'payment-expiry'});
        if(getRevision&&!wakePending){
          const latest=backgroundMetadata();
          const finishedAt=now();
          nextWakeAt=Math.min(nextBackgroundWake(latest,finishedAt),MomentJobs.nextWake(latest,finishedAt));
          if(finishedAt-at>=1000)nextWakeAt=Math.min(nextWakeAt,finishedAt+1000);
          lastCheckedRevision=getMetadata?metadataRevision:revision;lastCheckedAt=at;
        }
      }
      finally{ticking=false;}
      }finally{
        tickRunning=false;
        tickPromise=null;
        if(wakePending&&!stopped){wakePending=false;lastCheckedRevision=undefined;nextWakeAt=0;void tick();}
        else if(!roles.size)notifyIdle();
      }
    })());
    return tickPromise;
  }
  let lastWakeAt=0,deferTickUntil=0;
  function deferTick(ms=1500){lastPollAt=undefined;deferTickUntil=Math.max(deferTickUntil,Date.now()+ms);}
  async function wake({force=false,waitMs=0}={}){
    if(stopped)return false;
    const at=now();
    const budget=Math.max(0,Math.min(45000,Number(waitMs)||0));
    const triggered=force||at-lastWakeAt>=2000;
    if(!triggered&&budget<=0)return false;
    let startedTick=null;
    if(triggered){
      lastWakeAt=at;
      lastCheckedRevision=undefined;
      nextWakeAt=0;
      if(tickRunning)wakePending=true;
      else startedTick=tick();
    }
    if(budget<=0){
      if(startedTick)await startedTick;
      return true;
    }
    const deadline=Date.now()+budget;
    while(!stopped&&Date.now()<deadline){
      if(!tickRunning&&!wakePending&&!ticking&&roles.size===0)break;
      const remaining=deadline-Date.now();
      if(remaining<=0)break;
      await new Promise(resolve=>{
        const onIdle=()=>{clearTimeout(timer);resolve();};
        const timer=setTimeout(()=>{idleWaiters.delete(onIdle);resolve();},Math.min(200,remaining));
        timer.unref?.();
        idleWaiters.add(onIdle);
      });
    }
    return triggered;
  }
  async function nextLocalWake(at=now()){
    if(stopped||!(await isInitialized()))return {at:null,exact:false};
    const s=metadata();
    const horizon=at+7*86400000;
    let exactAt=Infinity,inexactAt=Infinity;
    if(R.isEnabled(s,'scheduler')){
      const graceMs=R.values(s,'scheduler').lateGraceHours*3600000;
      for(const job of s.engine?.jobs||[]){
        if(job.status!=='pending'||!Number.isFinite(job.nextAt)||job.nextAt>horizon)continue;
        const role=s.roles.find(r=>r.id===job.roleId);
        if(!role||role.deleted||role.permissions?.blocked)continue;
        if(job.nextAt>at){
          exactAt=Math.min(exactAt,Math.max(at+5000,job.nextAt));
        }else if(job.promiseGenerated){
          if(at>=J.promiseDeadline(job))continue;
          if(!Outreach.allowsPromise(s,role.id,at)){
            inexactAt=Math.min(inexactAt,Math.min(J.promiseDeadline(job),at+180000));
          }else{
            inexactAt=Math.min(inexactAt,at+60000);
          }
        }else{
          if(at-job.nextAt>graceMs)continue;
          inexactAt=Math.min(inexactAt,at+60000);
        }
      }
    }
    if(!companion&&R.isEnabled(s,'outreach')){
      const outreach=s.engine?.data?.outreach||{};
      for(const role of s.roles||[]){
        if(role.deleted||role.permissions?.blocked||!Outreach.enabled(s,role.id))continue;
        const record=outreach.records?.[role.id],hold=outreach.holds?.[role.id];
        for(const v of [record?.nextDueAt,record?.stagger?.at,hold?.dueAt,record?.retryAt]){
          if(Number.isFinite(v)&&v>at&&v<=horizon)inexactAt=Math.min(inexactAt,Math.max(at+60000,v));
        }
      }
    }
    const momentAt=MomentJobs.nextWake(s,at,{owner:companion?'companion':localMode?'local':'server',filterRoles:true});
    if(Number.isFinite(momentAt)&&momentAt>at&&momentAt<=horizon)inexactAt=Math.min(inexactAt,Math.max(at+60000,momentAt));
    if(Number.isFinite(exactAt)&&exactAt<=inexactAt)return {at:exactAt,exact:true};
    if(Number.isFinite(inexactAt))return {at:inexactAt,exact:false};
    return {at:null,exact:false};
  }
  const timer=setInterval(()=>{if(Date.now()>=deferTickUntil)void tick();},pollMs);timer.unref();
  return {enqueue,observeChatIntent,editMessages,clearConversation,notePat,userTyping,userStoppedTyping,cancel,cancelJob,cancelPhotosForMessages,checkChatPersonas,isBusy,isReplying,typingState,chatProgress,cancelSlowChat,cancelGeneration,onUsage,tick,wake,nextLocalWake,deferTick,initiate,ensureLocalSchedule,runBackground,maintenanceBusy,get roleBusyCount(){return roles.size;},get active(){return active;},get backgroundActive(){return background.active;},get backgroundQueued(){return background.queued;},get backgroundBusy(){return ticking||tasks.size>0||background.active>0||background.queued>0||[getState,...roleReaders.values()].some(Schedule.backgroundBusy);},async close(){
    stopped=true;notifyIdle();feedback.cancel(()=>true);clearInterval(timer);Voice.cancelRecordings(onUsage);for(const controller of photoControllers.keys())controller.abort();photoControllers.clear();for(const key of roles.keys())cancel(key);
    const closing=background.close(),readers=[...new Set([getState,...roleReaders.values()])];
    await Promise.allSettled([closing,...readers.map(reader=>Schedule.close(reader)),...tasks]);
  }};
}
function usage(state){
  const result=new Map(),today=T.dayKey(Date.now(),state.settings.timezone),days=require('./usage.cjs').daily(state);
  for(let i=0;i<=90;i++){
    const date=T.addDays(today,-i);
    for(const row of days[date]||[]){
      const key=JSON.stringify([date,row.modelId,row.purpose]);
      if(!result.has(key))result.set(key,{date,modelId:row.modelId,model:row.model,purpose:row.purpose,count:0,inputTokens:0,outputTokens:0,failures:0});
      const aggregate=result.get(key);
      for(const k of ['count','inputTokens','outputTokens','failures'])aggregate[k]+=row[k];
    }
  }
  return [...result.values()].sort((a,b)=>b.date.localeCompare(a.date));
}
module.exports={create,usage};
