// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const R=require('./registry.cjs'),H=require('./summary-history.cjs'),P=require('./pipeline.cjs');
const Models=require('./models.cjs'),S=require('../state.cjs');
const {internalIds,visibleText}=require('./response.cjs');
const {checkAbort}=require('../../public/network-request.js');
const IDLE=require('./modules/memory.cjs').IDLE_MS,RETRY=30*60000;

// Each job reads a fresh bounded snapshot. Never hold chat rows, model
// credentials or a foreground request in a timer or a persisted job.
function create({now,read,metadata,runBackground,modelApi=Models,dataDir,busy}){
  const pending=new Map();
  let running,runningId,started=false,quietAt=0;
  function activity(){
    quietAt=now()+IDLE;
    if(!started)running?.abort(Object.assign(new DOMException('聊天优先','AbortError'),{abortSource:'replaced'}));
  }
  function clear(id){
    pending.delete(id);
    if(runningId===id)running.abort();
  }
  function schedule(id,pressure){
    const prev=pending.get(id);
    pending.set(id,{due:Math.max(now()+IDLE,prev?.due||0),pressure});
  }
  function pump(at){
    if(running||!pending.size||at<quietAt||busy())return;
    const id=[...pending].find(([,job])=>job.due<=at)?.[0];
    if(!id)return;
    const job=pending.get(id),controller=running=new AbortController();
    runningId=id;started=false;
    let next;
    runBackground(async child=>{
      if(child.signal.aborted||pending.get(id)!==job)return;
      if(busy()||now()<quietAt){next=job;return;}
      next=await compact({id,pressure:job.pressure,now,read,metadata,modelApi,dataDir,...child,dispatched:()=>{started=true;}});
    },{roleId:id,key:'idle-summary:'+id,signal:controller.signal,maintenance:true}).finally(()=>{
      running=null;runningId=null;
      if(pending.get(id)!==job||controller.signal.aborted)return;
      pending.delete(id);
      if(next)pending.set(id,next);
    }).catch(()=>{}); // The runtime's background tracker reports unexpected errors.
  }
  return {activity,schedule,pump,clear,get quietAt(){return quietAt;}};
}

// Respect the user's recent-history preference even when just a few long
// messages account for most of the conversation. A hard window still wins.
function protectedTurns(raw,settings){
  const floor=settings.maxTurns>0?Math.min(settings.maxTurns,16):16;
  if(!settings.keepRecentRatio||raw.length<=floor)return floor;
  const costs=raw.map(group=>group.reduce((n,m)=>n+P.estimate(
    m.meta?.transcript||m.meta?.caption||(m.type==='text'?m.content:'')),0));
  let room=costs.reduce((sum,cost)=>sum+cost,0)*settings.keepRecentRatio;
  let first=costs.length;
  while(first>1&&room>0&&costs[first-1]<=room)room-=costs[--first];
  return Math.max(floor,costs.length-first);
}

// Do one batch per idle period. A long backlog never becomes a burst of
// model requests, and a failed attempt never consumes the pending prefix.
async function compact({id,pressure,now,read,metadata,modelApi,dataDir,signal,mutate,onUsage,dispatched}){
  const state=read(id),role=S.role(state,id),settings=R.values(state,'compression');
  if(settings.strategy!=='summary'||state.messages.some(m=>m.roleId===id&&m.status==='pending'))return;
  const current=state.engine.summaries[id],all=P.records(state,id);
  const cap=settings.maxTurns,raw=P.rounds(P.afterSummary(all,H.readBoundary(current)),state);
  const overflow=cap>0&&raw.length>cap;
  const guard=H.historyGuard(metadata,id,current,all);
  const route=modelApi.routeGuard?.(state,{purpose:'compress',role,retry:false});
  const valid=s=>{
    checkAbort(signal);
    guard();
    route?.(s);
    const latest=s.engine.summaries[id];
    if(latest?.coveredMessageId!==current?.coveredMessageId||latest?.updatedAt!==current?.updatedAt||
      JSON.stringify(R.values(s,'compression'))!==JSON.stringify(settings)||
      (S.role(s,id).personaRevision||0)!==(role.personaRevision||0))
      throw new DOMException('整理条件已变化','AbortError');
  };
  if(current?.ready){
    if(!overflow&&pressure<=1)return;
    // Once the cached batch is in use, reopen from its exact boundary
    // before selecting any further batch (the SQL middle can be sparse).
    mutate(s=>{valid(s);delete s.engine.summaries[id].ready;});
    const remaining=P.rounds(P.afterSummary(all,current),state).length;
    // On overflow the foreground already used the staged batch. For a
    // smaller token window, charge its original rounds only once.
    if(!overflow)pressure=Math.max(0,pressure-(raw.length-remaining));
    if(remaining>=H.leadTurns(cap)||pressure>1||state[Symbol.for('pipi.summaryGap')])
      return {due:now()+IDLE,pressure};
    return;
  }
  const turns=raw.length;
  if(turns<2||!pressure&&turns<H.leadTurns(cap))return;
  const protect=protectedTurns(raw,settings);
  const count=Math.min(H.BATCH_TURNS,turns-1,Math.max(turns-protect,overflow?turns-cap:0,pressure-1));
  if(count<1)return;
  const old=raw.slice(0,count);
  const first=old[0][0].id;
  const lastFailure=state.engine.data.compression.rejections?.[id];
  if(lastFailure?.first===first&&lastFailure.retryAt>now())return {due:lastFailure.retryAt,pressure};
  let end;
  try{
    const config=await (modelApi.resolveChat||modelApi.resolve)(state,'compress',{role});
    const redact=R.get('memory').forgottenRedactor(state,id,dataDir),ids=internalIds(state,id);
    let rows,lines,messages;
    const prompt=settings.prompt?settings.prompt+'\n'+P.SUMMARY_RULE:P.SUMMARY_PROMPT;
    for(;;){
      rows=old.flat().map(row=>P.redactRow(row,redact));end=rows.at(-1);
      lines=P.summaryLines(state,rows,dataDir,ids,redact);
      messages=[{role:'system',content:prompt},{role:'user',content:'聊天：\n'+lines.join('\n')}];
      try{P.checkBudget(config,messages);break;}
      catch(error){
        if(error.code!=='CONTEXT_LIMIT'||old.length===1)throw error;
        old.length=Math.ceil(old.length/2);
      }
    }
    // A new conversation can defer queued work. Never cancel and pay for
    // a second copy of a request that already left the client.
    const beforeRequest=()=>{valid(metadata());dispatched();};
    valid(metadata());
    const result=await modelApi.call(state,{getState:metadata,purpose:'compress',role,signal,onUsage,
      stopOnDraft:true,retry:false,singleAttempt:true,beforeRequest,checkRoute:route,messages,prepareMessages:async(c,m)=>P.checkBudget(c,m)});
    valid(metadata());
    if(result.truncated)S.fail('整理结果不完整',502,'BAD_SUMMARY');
    const response=visibleText(result.message,ids);
    const text=H.cleanSummary(settings.prompt?response:H.preserveIdentifiers(response,rows,current?.text||'',true),redact);
    if(!text.trim())S.fail('整理结果为空',502,'BAD_SUMMARY');
    H.validateSummary(response,lines,'',text);
    mutate(s=>{
      valid(s);
      if(!s.messages.some(m=>m.id===end.id&&m.roleId===id&&m.status==='sent'))S.fail('旧聊天已变更',409,'CHAT_HISTORY_CHANGED');
      const seq=s[Symbol.for('pipi.messageSeq')]?.(id,end.id);
      const batch={text,coveredMessageId:end.id,coveredUntil:end.createdAt,updatedAt:now(),
        ...(seq!=null&&{coveredSeq:seq}),...(pressure<=1&&!overflow&&{ready:true})};
      s.engine.summaries[id]=H.appendBatch(current,batch);
      const data=s.engine.data.compression;
      delete data.rejections?.[id];
      if(data.lastError?.roleId===id)delete data.lastError;
    },{messages:{ids:[end.id],roleId:id,sparse:true}});
    if(state[Symbol.for('pipi.summaryGap')]||cap>0&&turns-old.length>cap||pressure>old.length+1)
      return {due:now()+IDLE,pressure:Math.max(0,pressure-old.length)};
  }catch(error){
    if(signal.aborted||error.name==='AbortError'||['CHAT_HISTORY_CHANGED','MEMORY_CHANGED','MODEL_SETTINGS_CHANGED','NOT_FOUND'].includes(error.code))return;
    const retryAt=now()+RETRY;
    mutate(s=>{
      valid(s);
      const data=s.engine.data.compression;
      (data.rejections??={})[id]={first,retryAt};
      data.lastError={roleId:id,message:'旧聊天整理暂未完成，将在空闲时再试。',updatedAt:now()};
    });
    // One automatic retry. If that also fails, wait for another chat to
    // schedule work, still respecting the cooldown stored for this prefix.
    if(lastFailure?.first!==first)return {due:retryAt,pressure};
  }
}
module.exports={create};
