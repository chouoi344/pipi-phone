// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const S=require('../state.cjs'),D=require('./delivery.cjs'),R=require('./response.cjs');
const P=require('./pipeline.cjs'),Models=require('./models.cjs');
const history=require('./summary-history.cjs');
const Voice=require('./modules/voice.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const Registry=require('./registry.cjs');
const Budget=require('./context-budget.cjs'),RequestContext=require('./request-context.cjs');

// Count committed bubbles, not generated images or reserved slots. Never
// pass provider errors, tool arguments or media bytes into the reply prompt.
const writes=new Map([['post_moment','发表朋友圈'],['send_transfer','转账'],['send_redpacket','发红包'],
  ['update_own_profile','修改资料'],['like_moment','点赞'],['comment_moment','评论'],['future_task','设置提醒'],['pause_outreach','暂停主动联系']]);
function failureNote(operations){
  if(!operations.every(name=>writes.has(name)))return null;
  return [...new Set(operations)].map(name=>writes.get(name)+'尚未确认成功。').join('');
}
function receipt(run,voiceFallback,relatedFailures=''){
  const jobs=run.photoJobs||[];
  if(jobs.some(j=>j.status==='pending'||j.status==='interrupted'))return null;
  const count=jobs.reduce((n,job)=>n+job.reserved,0);
  if(!count&&!voiceFallback)return null;
  const sent=(run.deliveryItems||[]).filter(item=>item.photoJobId&&item.deliveryStatus==='delivered'&&!item.suppressed);
  const actual=sent.length;
  const facts=[];
  if(count){
    const kindMap={selfie:'自拍',outfit:'穿搭照',food:'美食照',scene:'风景/物品照',edit:'改图'};
    const labels=[...new Set(jobs.map(j=>kindMap[j.kind]).filter(Boolean))];
    const desc=labels.length?'（'+labels.join('、')+'）':'';
    facts.push('照片计划'+count+'张，实际发出'+actual+'张。'+
      (actual===count?'已发到聊天。'+desc:actual?'其余未发出。'+desc:'没有发出照片。'));
  }
  if(voiceFallback)facts.push('语音未能发出，原话已改为普通文字发送。');
  return {count,actual,voiceFallback,edited:jobs.some(j=>j.kind==='edit'&&sent.some(item=>item.photoJobId===j.id)),facts:facts.join('')+relatedFailures};
}

function cleanReply(result,context){
  if(result.truncated||result.message?.tool_calls?.length||result.message?.function_call)return '';
  const raw=typeof result.confirmedText==='string'?R.confirmedDialogue(result.confirmedText,undefined,context):
    R.dialogueText(result.message,undefined,context);
  const displayed=Voice.publicText(Voice.displayText(raw)).trim();
  if(!displayed||/^(?:[（(【\[]?\s*(?:留空|不接话|保持沉默|无回复|无需回复|无)\s*[）)】\]]?[。.!！]?)$/u.test(displayed))return '';
  if(/\[发送结果\]|\[系统记录\]|【系统记录】|计划\d+张，实际发出|(?:send_|generate_)[a-z_]+|工具要求|^\s*[\[{]/iu.test(displayed))return '';
  return displayed;
}

// Read the original chat window again at completion. Use visible dialogue,
// never an old tool call, an image payload or the unedited delivery queue.
function dialogue(state,role,run,item,roleMessage,dataDir){
  const {roleId,sourceIds,retryContext}=item;
  const compression=Registry.values(state,'compression');
  const batch=compression.strategy==='summary'&&retryContext!=='original'?state.engine.summaries[roleId]:null;
  const redact=Registry.get('memory').forgottenRedactor(state,roleId,dataDir);
  const ids=R.internalIds(state,roleId);
  const source=sourceIds.map(id=>roleMessage(roleId,id));
  const output=run.deliveryItems||[];
  const delivered=output.filter(i=>i.deliveryStatus==='delivered'&&!i.suppressed&&
    ['voice','text'].includes(i.message.type)&&i.message.sender==='assistant')
    .map(i=>roleMessage(roleId,i.message.id)).filter(m=>m&&!history.isRecalled(m));
  // A user can finish another exchange while the photo is being made.
  // Keep the real order. Only a manual retry uses its chosen history cutoff.
  const omit=new Set(output.map(i=>i.message.id));
  if(!retryContext)for(const m of delivered)omit.delete(m.id);
  else for(const id of sourceIds)omit.add(id);
  const rows=P.records(state,roleId,retryContext==='original'?run.targetId:undefined)
    .filter(m=>m.status==='sent'&&!omit.has(m.id));
  if(retryContext)rows.push(...source,...delivered);
  let boundary=history.readBoundary(batch);
  let live=P.afterSummary(rows,boundary);
  if(batch?.ready&&compression.maxTurns>0&&P.rounds(live,state,compression.maxTurns+1).length>compression.maxTurns){
    boundary=batch;
    live=P.afterSummary(rows,boundary);
  }
  // Removing the tool definitions frees space, but must not bring older
  // messages back into view. Keep newer turns even if the first row is gone.
  if(item.historyStart){
    const {id,at}=item.historyStart,index=live.findIndex(m=>m.id===id);
    live=index>=0?live.slice(index):live.filter(m=>m.createdAt>at||sourceIds.includes(m.id));
  }
  let origin;
  const render=group=>{
    const chat=group.filter(m=>['user','assistant'].includes(m.sender)&&!history.isRecalled(m)&&
      ['text','voice','image','forward'].includes(m.type)).map(m=>P.redactRow(m,redact));
    const visible=[];
    for(const m of P.renderHistory(state,chat,false,dataDir,ids,{omitTools:true,omitTime:true})){
      if(visible.at(-1)?.role===m.role)visible.at(-1).content+='\n'+m.content;
      else visible.push(m);
    }
    if(chat.some(m=>m.id===run.targetId))origin=visible;
    return visible;
  };
  const recent=P.rounds(live,state,compression.maxTurns).map(render).filter(group=>group.length);
  const current=recent.pop()||[];
  const request=source.map(m=>m.type==='text'?m.content:m.meta?.transcript||'').join('\n');
  const summary=boundary?.text&&!R.suspectDraft(boundary.text)?history.summaryForPrompt(history.cleanSummary(
    R.dialogueText(boundary.text,ids,{names:R.dialogueNames(state,roleId)}),redact)):'';
  const costs=recent.map(P.estimate);
  const guidance='按你的人设和当前对话，自行决定是否接话、怎么说。不接话就留空。';
  const notice=(reference='')=>({role:'user',content:'[发送结果] '+item.fact.facts+reference+guidance});
  const messages=[P.system(state,role),...current,notice()];
  function prepareMessages(config,base){
    const limits=Budget.plan(config,compression.triggerRatio,state.engine.data.compression?.estimates?.[roleId]);
    // If another turn overtook this one, identify the request by its visible,
    // redacted text. Never quote a turn that the current window has dropped.
    const original=origin!==current&&origin?.find(m=>m.role==='user')?.content;
    const excerpt=original&&[...original].slice(0,60).join('');
    const reference=excerpt?'对应的消息是「'+excerpt+(excerpt===original?'':'…')+'」。':'';
    const fixed=P.estimate(base)+P.estimate(reference);
    const start=Budget.historyStart(fixed,[...costs,0],compression,
      compression.strategy==='summary'?{...limits,trigger:Infinity}:limits);
    const kept=recent.slice(start).flat();
    const room=limits.target-fixed-costs.slice(start).reduce((n,cost)=>n+cost,0)-30;
    const text=P.estimate(summary)<=room?summary:history.fitSummary(summary,request,room,P.estimate);
    const result=reference&&recent.indexOf(origin)>=start?notice(reference):base.at(-1);
    return P.checkBudget(config,[text?P.system(state,role,{summary:text}):base[0],...kept,...current,result]);
  }
  return {messages,prepareMessages,request};
}

// Pending receipts can ride on an ordinary reply until a standalone reply
// actually lands. A new turn preempts the text request, never the media job.
function create({getState,readChatContext=getState,dataDir,roleMessage,modelApi=Models,onUsage,runBackground,busy,valid,deliver}){
  const pending=new Map();
  function cancel(matches){
    for(const [id,item]of pending)if(matches(item)){pending.delete(id);item.controller?.abort();}
  }
  function ready(item){
    const s=getState(),run=s.engine?.data?.execution?.runs?.[item.runId];
    const role=s.roles.find(r=>r.id===item.roleId);
    return run&&!run.feedbackFinished&&role&&!role.deleted&&!role.permissions?.blocked&&(role.personaRevision||0)===item.personaRevision&&
      item.sourceIds.every(id=>{const m=roleMessage(item.roleId,id);return m&&!history.isRecalled(m);});
  }
  function take(roleId){
    const notes=[];
    for(const item of pending.values())if(item.roleId===roleId){
      if(!item.started&&ready(item))notes.push(item.fact.facts);
      pending.delete(item.runId);item.controller?.abort();
    }
    return notes.length?'[系统记录] 之前的发送结果：'+notes.join(' ')+'（以上为系统记录的先前动作状态。）':'';
  }
  async function speak(item,{signal,mutate}){
    const {roleId,runId}=item;
    if(signal.aborted||pending.get(runId)!==item||item.started||!ready(item))return;
    const s=getState(),role=S.role(s,roleId),run=s.engine.data.execution.runs[runId];
    const context=RequestContext.capture(s,roleId);
    const publish=async text=>{
      const state=getState(),settings=Registry.values(state,'segments');
      const parts=text?D.splitForTurn(text,settings,state.engine.data.execution.runs[runId]):[];
      // Empty feedback keeps the existing single system notice on failure.
      if(!parts.length)parts.push('');
      for(const [index,part] of parts.entries()){
        if(index)await delay(D.delay(part,settings),undefined,{signal});
        if(signal.aborted||pending.get(runId)!==item||busy(roleId)||!ready(item))return;
        if(part)context.conversation(getState());
        const sent=mutate(st=>deliver(st,item,part,index===parts.length-1),{messages:{roleId,append:true}}).value;
        if(!sent)return;
        // A new user message can interrupt between bubbles. Never hand an
        // already spoken result back to the next chat turn a second time.
        item.started=true;
      }
    };
    if(item.attempted||!valid(s,run))return publish('');
    let reply='';
    try{
      item.attempted=true;
      const chat=readChatContext(roleId,item.retryContext?run.targetId:undefined,item.retryContext);
      const {messages,prepareMessages,request}=dialogue(chat,role,run,item,roleMessage,dataDir);
      const result=await modelApi.call(s,{getState,purpose:'chat',role,messages,stream:false,tools:[],toolChoice:'none',signal,
        onUsage:row=>onUsage({...row,phase:'continuation',continuation:true}),
        retry:false,singleAttempt:true,stopOnDraft:true,allowEmptyResponse:true,prepareMessages,
        beforeRequest:()=>context.conversation(getState())});
      context.conversation(getState());
      reply=cleanReply(result,{names:R.dialogueNames(s,roleId),request});
    }catch{
      if(signal.aborted)return;
      // The original delivery is already settled. Do not replay it on errors.
    }
    if(signal.aborted||pending.get(runId)!==item||!ready(item))return;
    return publish(valid(getState(),run)?reply:'');
  }
  function pump(roleId){
    for(const item of pending.values()){
      if(item.roleId!==roleId||item.controller||busy(roleId))continue;
      const controller=item.controller=new AbortController();
      runBackground(ctx=>speak(item,ctx),{roleId,signal:controller.signal}).catch(()=>{}).finally(()=>{
        if(item.controller===controller&&pending.get(item.runId)===item)pending.delete(item.runId);
      });
    }
  }
  function add(item){
    if(pending.has(item.runId))return;
    pending.set(item.runId,item);pump(item.roleId);
  }
  function interrupt(roleId){
    for(const item of pending.values())if(item.roleId===roleId&&item.controller){
      const old=item.controller;item.controller=null;old.abort();
    }
  }
  return {add,pump,interrupt,take,cancel};
}
module.exports={create,receipt,cleanReply,failureNote};
