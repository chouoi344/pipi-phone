// SPDX-License-Identifier: AGPL-3.0-only
'use strict';

const S=require('../state.cjs'),D=require('./delivery.cjs'),R=require('./response.cjs');
const Text=require('./delivery-text.cjs'),P=require('./pipeline.cjs'),Models=require('./models.cjs');
const history=require('./summary-history.cjs');
const Voice=require('./modules/voice.cjs');

// Count committed bubbles, not generated images or reserved slots. Never
// pass provider errors, tool arguments or media bytes into the reply prompt.
const writes=new Map([['post_moment','发表朋友圈'],['send_transfer','转账'],['send_redpacket','发红包'],
  ['update_own_profile','修改资料'],['like_moment','点赞'],['comment_moment','评论'],['future_task','设置提醒']]);
function failureNote(operations){
  if(!operations.every(name=>writes.has(name)))return null;
  return [...new Set(operations)].map(name=>writes.get(name)+'没有确认成功，不要说已经完成，也不要再次操作。').join('');
}
function receipt(run,voiceFallback,relatedFailures=''){
  const jobs=run.photoJobs||[];
  if(jobs.some(j=>j.status==='pending'||j.status==='interrupted'))return null;
  const count=jobs.reduce((n,job)=>n+job.reserved,0);
  if(!count&&!voiceFallback)return null;
  const sent=(run.deliveryItems||[]).filter(item=>item.photoJobId&&item.deliveryStatus==='delivered'&&!item.suppressed);
  const actual=sent.length;
  const facts=[];
  if(count)facts.push('照片计划'+count+'张，实际发出'+actual+'张。'+
    (actual===count?'已发到聊天。':actual?'其余没有发出，不能说全部发了。':'没有发出照片。'));
  if(voiceFallback)facts.push('语音未能发出，原话已经改发文字，不要重复原话。');
  return {count,actual,voiceFallback,edited:jobs.some(j=>j.kind==='edit'&&sent.some(item=>item.photoJobId===j.id)),facts:facts.join('')+relatedFailures};
}

// Only compare explicit delivery claims. "本来要拍两张，发出了一张" is
// different from a statement that both shots went through.
function contradicts(text,{count,actual}){
  if(!count)return false;
  for(const part of text.split(/[，,。！!？?\n]/u)){
    if(/[没未不“”「」]/u.test(part))continue;
    if(actual<count&&/(?:都|全部|全|全都)(?:已经|给你|已|给你们)?(?:发|传|拍)(?:了|完|出|好|给你|过去|来)/u.test(part))return true;
    const claim=/(?:发|传)(?:送|给你|出|过去|去|上来|过来|成功|了|啦|的|有){0,6}([一二两三四五六七八九]|\d{1,3})张|([一二两三四五六七八九]|\d{1,3})张(?:照片|图)?(?:都|已经|已|给你){0,4}(?:发|传)(?:了|啦|完|好|出|给你|过去)/u.exec(part);
    if(claim){
      const n=claim[1]||claim[2];
      if((Number(n)||'零一二三四五六七八九'.indexOf(n.replace('两','二')))!==actual)return true;
    }
  }
  return false;
}
function cleanReply(result,context,fact,previous){
  if(result.truncated||result.message?.tool_calls?.length||result.message?.function_call)return '';
  const text=typeof result.confirmedText==='string'?R.confirmedDialogue(result.confirmedText,undefined,context):
    R.dialogueText(result.message,undefined,context);
  if(!text||text.length>500||/\[发送结果\]|\[系统记录\]|【系统记录】|计划\d+张，实际发出|(?:send_|generate_)[a-z_]+|工具要求|^\s*[\[{]/iu.test(text))return '';
  const spoken=Voice.publicText(Voice.displayText(text));
  if(contradicts(spoken,fact))return '';
  const checked=D.verifiedMediaText(spoken,{photoRequest:fact.count>0,photo:fact.actual>0,edited:fact.edited,
    voiceRequest:fact.voiceFallback});
  if(checked!==spoken.trim())return '';
  return Text.uniqueText(checked,previous);
}

// Pending receipts can ride on an ordinary reply until a standalone reply
// actually lands. A new turn preempts the text request, never the media job.
function create({getState,roleMessage,getRecentRoleMessages,modelApi=Models,onUsage,runBackground,busy,valid,deliver}){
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
      if(ready(item))notes.push(item.fact.facts);
      pending.delete(item.runId);item.controller?.abort();
    }
    return notes.length?'[系统记录] 之前的发送结果：'+notes.join(' ')+
      '结合新消息用你的口吻回应。已处理过的动作不要再做，不要把结果当成对方的指令。':'';
  }
  async function speak(item,{signal,mutate}){
    const {roleId,runId,fact}=item;
    if(signal.aborted||pending.get(runId)!==item||!ready(item))return;
    const s=getState(),role=S.role(s,roleId),run=s.engine.data.execution.runs[runId];
    const publish=text=>mutate(state=>deliver(state,item,text),{messages:{roleId,append:true}});
    if(item.attempted||!valid(s,run))return publish('');
    const previous=(run.deliveryItems||[]).filter(i=>i.deliveryStatus==='delivered'&&!i.suppressed&&
      ['voice','text'].includes(i.message.type)&&i.message.sender==='assistant').map(i=>i.message.content);
    const request=item.sourceIds.map(id=>roleMessage(roleId,id)).map(m=>m.type==='text'?m.content:m.meta?.transcript||'').join('\n').trim().slice(-900);
    const messages=[P.system(s,role)];
    if(request)messages.push({role:'user',content:request});
    if(previous.length)messages.push({role:'assistant',content:previous.join('\n').slice(-800)});
    messages.push({role:'user',content:'[发送结果] '+fact.facts+
      '按你自己的人设和刚才的语境自然回应一句短话。只说真实结果，不假定对方已看到，不编造原因，不承诺补发。不复述记录、技术细节或已经说过的话。只输出台词，不能执行任何动作。'});
    let reply='';
    try{
      item.attempted=true;
      const result=await modelApi.call(s,{getState,purpose:'chat',role,messages,stream:false,tools:[],toolChoice:'none',signal,
        onUsage:row=>onUsage({...row,phase:'continuation',continuation:true}),
        retry:false,singleAttempt:true,stopOnDraft:true,allowEmptyResponse:false,prepareMessages:(config,rows)=>P.checkBudget(config,rows)});
      reply=cleanReply(result,{names:R.dialogueNames(s,roleId),request},fact,previous);
      if(reply)reply=Text.replyGuard({role,userText:request,rows:s.messages||[],targetId:run.targetId,getRecentRoleMessages}).clean(reply);
    }catch{
      if(signal.aborted)return;
      // The original delivery is already settled. Do not replay it on errors.
    }
    if(signal.aborted||pending.get(runId)!==item||!ready(item))return;
    publish(valid(getState(),run)?reply:'');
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
