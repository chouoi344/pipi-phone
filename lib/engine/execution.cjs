// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const {createHash}=require('node:crypto');
const S=require('../state.cjs');
function data(state){state.engine.data.execution??={runs:{},actions:[]};return state.engine.data.execution;}
function canonical(value){return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
const socialActions=new Set(['post_moment','comment_moment','reply_quote','pat_user']);
// Compare the effect of equivalent wire formats. Keep the original arguments
// for validation and execution, and never merge different notes or amounts.
function receiptArgs(name,args,state,imageRequest){
  // Providers differ on absent optional fields (omitted, null or blank).
  // Do this only for comparing writes, leaving validation on the original call.
  args=Object.fromEntries(Object.entries(args).map(([key,value])=>[key,typeof value==='string'?value.trim():value])
    .filter(([,value])=>value!=null&&value!==''));
  if(name==='send_voice'&&typeof args.text==='string'){
    const voice=require('./modules/voice.cjs'),prepared=voice.prepareSpeech(args.text,{allowVoiceTags:!!state&&voice.usesBreezeTags(state)});
    return {text:(prepared.ttsText||prepared.displayText).normalize('NFKC').replace(/\s+/gu,' ').trim(),emotion:args.emotion??''};
  }
  if(name==='send_photo'){
    const {waitText,count=1,withUserImage=false,...rest}=args;
    // Only edits and resends resolve a source. An unused selector on a new
    // picture must not create another billable operation.
    if(['scene','selfie','outfit'].includes(args.mode)){
      for(const key of ['sourceMediaId','messageId','targetSnippet','target','groupId','photoIndex'])delete rest[key];
    }
    if(state?.settings&&args.mode!=='album_reuse'){
      const {defaultSize}=require('./registry.cjs').values(state,'selfie');
      const photo=require('./photo-core.cjs');
      const shots=photo.shotSizes(defaultSize,args.aspectRatio,'','',
        Math.max(1,Math.min(4,Math.trunc(Number(count))||1)));
      rest.aspectRatio=shots.map(shot=>shot.size);
    }
    // Provider deduplication runs before per-call schema validation.
    const description=typeof args.description==='string'?args.description.replace(/\s+/gu,' '):args.description??'';
    return {...rest,description,count,withUserImage};
  }
  // The provider also uses this projection before a conversation is
  // available, to fold duplicate wire events bearing the very same ID.
  if(name==='comment_moment')return {momentId:typeof args.momentId==='number'?String(args.momentId):args.momentId,text:args.text};
  if(name==='pat_user'){const {onlyPat,...effect}=args;return effect;}
  if(name==='send_transfer'||name==='send_redpacket'){
    if(!Object.hasOwn(args,'amountYuan')&&Number.isSafeInteger(args.amountCents)&&args.amountCents>=1&&args.amountCents<=100000000){
      const {amountCents,...rest}=args;
      args={...rest,amountYuan:amountCents/100};
    }
    if(typeof args.note==='string'){const {note,...rest}=args;return note.trim()?{...rest,note:note.trim()}:rest;}
  }else if(name==='post_moment'){
    if(Array.isArray(args.images)&&!args.images.length)delete args.images;
    if(args.visibility==='all')delete args.visibility;
  }else if(name==='future_task'&&args.action==='create'){
    try{
      const schedule=require('./scheduler.cjs').schedule(args.schedule,require('./registry.cjs').values(state,'scheduler'),state.settings.timezone||require('./time.cjs').DEFAULT_ZONE);
      const note=typeof args.note==='string'&&args.note.length<=4000?args.note.trim():args.note;
      return {...args,schedule,note};
    }catch{/* The action reports malformed schedules to the model. */}
  }
  return args;
}
function start(state,{id,roleId,kind='chat',jobId='',now=Date.now()}){
  const d=data(state);let run=d.runs[id];
  if(!run){run=d.runs[id]={id,roleId,kind,jobId,status:'running',createdAt:now,updatedAt:now,delivered:0};}
  if(run.roleId!==roleId)S.fail('执行记录不属于这位好友');
  return run;
}
function enqueue(state,runId,message,{kind='message',step,memoryRead,protectedAsset=false}={}){
  const run=data(state).runs[runId];
  if(!run||run.roleId!==message.roleId)S.fail('待发送消息不属于本次执行',409,'ACTION_CONTEXT');
  run.deliveryItems??=[];run.deliveryCursor??=0;
  if(!run.deliveryItems.some(item=>item.id===message.id))run.deliveryItems.push({id:message.id,kind,message,...(protectedAsset?{protectedAsset:true}:{}),step:step??run.deliveryStep??0,...(memoryRead?{memoryRead}:{})});
  return message;
}
function migrateDelivery(state,run){
  if(run.deliveryVersion===1){
    if(run.status!=='running'){
      for(const item of run.deliveryItems||[])delete item.deferredVoice;
      if(pendingDelivery(run))run.answer??='';
    }
    return run;
  }
  const queued=run.pendingActionMessages||[],segments=run.segments||[];
  const current=run.deliveryItems||[];
  run.deliveryItems=[];run.deliveryCursor=0;
  for(let index=0;index<segments.length;index++){
    const message={id:S.id(),roleId:run.roleId,sender:'assistant',type:'text',content:segments[index],createdAt:run.updatedAt||run.createdAt,status:'sent'};
    enqueue(state,run.id,message,{kind:'text',memoryRead:run.memoryRead});
    if(index<run.delivered)run.deliveryCursor++;
  }
  for(const message of queued)enqueue(state,run.id,message,{memoryRead:run.pendingMemoryReads?.[message.id]??run.memoryRead});
  for(const item of current)enqueue(state,run.id,item.message,item);
  if(Array.isArray(run.segments))run.finalQueued=true;
  run.deliveryVersion=1;delete run.pendingActionMessages;delete run.pendingMemoryReads;
  return run;
}
// The same mutation that appends a job holds its slots. As each shot is
// queued its slot moves to the durable delivery queue. Failed jobs release
// only unused slots. Outreach.commit charges delivered photos in that write.
function photoCapacity(state,run,at){
  const images=entry=>(entry.deliveryItems||[]).filter(item=>item.message.type==='image'&&!item.message.meta?.stickerId&&!item.suppressed);
  const pending=entry=>(entry.photoJobs||[]).reduce((n,job)=>n+(job.status==='pending'?Math.max(0,(job.reserved||1)-(job.queued||0)):0),0);
  const maximum=require('./registry.cjs').values(state,'selfie').maxGroupCount||4;
  let free=maximum-images(run).length-pending(run);
  if(run.outreach){
    let daily=require('./modules/outreach.cjs').remainingPhotos(state,run.roleId,at);
    for(const entry of Object.values(data(state).runs)){
      if(entry.roleId!==run.roleId||!entry.outreach)continue;
      daily-=pending(entry)+images(entry).filter(item=>!item.deliveryStatus).length;
    }
    free=Math.min(free,daily);
  }
  return Math.max(0,free);
}
function pendingDelivery(run){return (run.deliveryItems?.length||0)>(run.deliveryCursor||0);}
function pruneHistory(state,now=Date.now(),readMessage){
  const d=state.engine.data.execution;if(!d)return false;
  const eligible=[];let changed=false;
  for(const run of Object.values(d.runs)){
    if(!['completed','failed','interrupted'].includes(run.status)||run.resumeDelivery||pendingDelivery(run)||run.momentJobs?.length||run.photoJobs?.some(photo=>photo.status==='pending'))continue;
    if(run.deliveryVersion!==1&&(run.pendingActionMessages?.length||run.delivered<run.segments?.length))continue;
    const target=run.targetId&&(readMessage?readMessage(run.roleId,run.targetId):state.messages.find(m=>m.roleId===run.roleId&&m.id===run.targetId));
    if(target&&['error','pending'].includes(target.status))continue;
    eligible.push(run);
  }
  eligible.sort((a,b)=>(b.updatedAt??b.createdAt)-(a.updatedAt??a.createdAt));
  const expired=new Set(eligible.filter((run,i)=>i>=200||(run.updatedAt??run.createdAt)<now-7*86400000));
  // A retryable continuation still needs the receipts owned by earlier
  // queues, even if their original user messages have been marked sent.
  const retainedTurns=new Set(Object.values(d.runs).filter(run=>run.actionTurnId&&!expired.has(run)).map(run=>run.actionTurnId));
  for(const run of expired)if(!retainedTurns.has(run.actionTurnId||run.targetId)){delete d.runs[run.id];changed=true;}
  const retained=row=>Object.hasOwn(d.runs,row.runId);
  if(d.actions.some(row=>!retained(row))){d.actions=d.actions.filter(retained);changed=true;}
  for(const [id,turn] of Object.entries(d.history||{}))if(turn.blocks.some(row=>!retained(row))){
    turn.blocks=turn.blocks.filter(retained);if(!turn.blocks.length)delete d.history[id];changed=true;
  }
  return changed;
}
function clearDelivery(run){delete run.deliveryItems;delete run.deliveryCursor;delete run.deliveryVersion;delete run.deliveryDelivered;delete run.finalQueued;delete run.photoJobs;}
const paymentNames=new Set(['send_transfer','send_redpacket','handle_payment']);
// An interrupted chat may need a separate queue while its original photo
// finishes. Replaying that request must still find its earlier actions.
function inTurn(runs,run,action){
  if(action.runId===run.id)return true;
  if(!paymentNames.has(action.name)&&!['send_photo','post_moment','pat_user','send_sticker','pause_outreach'].includes(action.name))return false;
  const owner=runs[action.runId],turn=run.actionTurnId||run.targetId;
  return Boolean(turn&&owner?.roleId===run.roleId&&(owner.actionTurnId||owner.targetId)===turn);
}
function recoveryNote(state,runId){
  const {runs,actions}=data(state),run=runs[runId];
  const rows=actions.filter(a=>run&&inTurn(runs,run,a)&&require('./registry.cjs').toolEffect(a.name).kind!=='memory');
  return rows.length?'\n本次请求已经执行过的动作：\n'+rows.map(a=>{
    if(a.status!=='completed')return '动作结果尚未确认。';
    const base=require('./tool-receipt.cjs').describe(a.name,a.result);
    const r=a.result||{};
    if(paymentNames.has(a.name)){
      const amount=r.amountYuan??(Number.isFinite(r.amountCents)?r.amountCents/100:undefined);
      const parts=[amount!==undefined?`${amount}元`:'',r.note?`说明：${String(r.note).slice(0,40)}`:''].filter(Boolean);
      return parts.length?`${base}（${parts.join('，')}）`:base;
    }
    if(a.name==='send_sticker'&&r.meaning)return `${base}（${String(r.meaning).slice(0,40)}）`;
    return base;
  }).join('\n'):'';
}
const perCallActions=new Set(['pat_user','comment_moment','reply_quote','send_voice','send_sticker']);
const orderedActions=new Set([...paymentNames,...perCallActions,'post_moment',
  'send_photo','send_selfie','generate_image']);
function taskCreation(history,run,action){
  const call=history?.[run.targetId]?.blocks.findLast(block=>block.runId===run.id&&block.at<=action.at&&
    block.assistant.tool_calls.some(call=>call.id===action.callId))?.assistant.tool_calls.find(call=>call.id===action.callId);
  if(call)try{return JSON.parse(call.function.arguments)?.action==='create';}catch{}
  return !action.result||Boolean(action.result.id&&!action.result.updatedAt);
}
async function execute(name,args,ctx,perform){
  const {getState,mutate,roleId,executionId,signal}=ctx;
  const state=getState(),{runs,actions,history}=data(state),run=runs[executionId];
  if(!executionId||!run||run.roleId!==roleId)S.fail('动作缺少所属好友的执行记录',409,'ACTION_CONTEXT');
  if(['send_selfie','send_photo'].includes(name)){
    // Retrying the dialogue can change the arguments and the tool call ID.
    // A failed collection still belongs to an already dispatched photo job.
    const uncertain=actions.find(a=>a.name===name&&inTurn(runs,run,a)&&
      (a.status==='unknown'||a.status==='failed'&&a.result?.photoJobId));
    if(uncertain)S.fail(uncertain.error||'此动作执行结果尚未确认，已阻止自动重复操作',409,'ACTION_UNCERTAIN');
  }
  // The account owns this journal. A provider call ID or a fallback model
  // cannot authorize a second write to the same logical turn.
  const payment=paymentNames.has(name);
  const social=socialActions.has(name);
  const pat=name==='pat_user';
  function reuse(row){
    ctx.onActionReuse?.(row.id);
    return row.result;
  }
  const unique=payment||social||['send_voice','send_photo','send_sticker','pause_outreach'].includes(name)||name==='future_task'&&args.action==='create';
  let normalized=social?require('./actions.cjs').socialReceiptArgs(name,args,state,ctx):receiptArgs(name,args,state,ctx.imageRequest);
  const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
  // The first call keeps its legacy key. Identical content can be sent again
  // when the model makes a separate call in this turn.
  const position=ctx.opSeq?.[name];
  if(perCallActions.has(name)&&position>1)normalized={...normalized,repeat:position-1};
  const turn=((payment||pat||name==='send_photo'||name==='post_moment'||name==='send_sticker'||name==='pause_outreach')&&run.actionTurnId)||run.targetId||ctx.targetId||executionId;
  const intent=unique?digest({roleId,turn,name,args:normalized}):undefined;
  const key=digest({roleId,executionId,name,args:normalized,...(!unique&&ctx.dedupeSeq?{seq:ctx.dedupeSeq}:{})});
  const createsTask=name==='future_task'&&args.action==='create';
  const ordered=orderedActions.has(name)||createsTask,sequence=ordered&&ctx.opSeq?.[name];
  const byOrder=sequence&&actions.filter(a=>a.name===name&&inTurn(runs,run,a)&&a.status!=='failed'&&
    (!createsTask||taskCreation(history,run,a)))[sequence-1];
  const byArgs=actions.find(a=>a.id===key||intent&&a.intent===intent);
  const retryFailed=(ordered||social||name==='pause_outreach')&&byArgs?.status==='failed';
  const byPaymentId=payment&&ctx.callId&&actions.find(a=>paymentNames.has(a.name)&&a.status!=='failed'&&
    (a.callId===ctx.callId||a.replayCallIds?.includes(ctx.callId))&&inTurn(runs,run,a));
  const existing=byPaymentId||(!retryFailed&&byArgs)||byOrder;
  if(existing){
    if(existing.status==='completed'){
      // Call IDs and retry positions guard against a second debit, but
      // neither proves that the old receipt answers this instruction.
      if(payment&&existing!==byArgs){
        const previous=existing.result;
        const same=existing.name===name&&(name==='handle_payment'
          ?previous?.id===normalized.id&&previous?.status===(normalized.action==='receive'?'received':'returned')
          :previous?.amountYuan===normalized.amountYuan);
        if(!same)S.fail('原交易已完成，本次交易指令不同，新指令未执行。',409,'TOOL_CONFLICT');
      }
      // A replay also consumes its provider ID. Otherwise that ID could
      // authorize a different amount on the very next model response.
      if(payment&&ctx.callId&&!byPaymentId){
        checkAbort(signal);
        mutate(s=>{
          const row=data(s).actions.find(a=>a.id===existing.id);
          (row.replayCallIds??=[]).push(ctx.callId);
        });
      }
      const registry=require('./registry.cjs');
      return registry.toolEffect(name,args).kind==='memory'?registry.get('memory').toolResultForAI(name,existing.result,getState(),roleId,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole):reuse(existing);
    }
    S.fail(existing.error||'此动作执行结果尚未确认，已阻止自动重复操作',409,'ACTION_UNCERTAIN');
  }
  checkAbort(signal);
  // Posting has no external side effect before actionMutate. Reserve and
  // accept together, rechecking competing turns inside the write transaction.
  const post=name==='post_moment';
  if(!post)mutate(s=>{
    const rows=data(s).actions;
    if(retryFailed)rows.splice(rows.findIndex(a=>a.id===byArgs.id),1);
    rows.push({id:key,...(intent&&{intent}),runId:executionId,roleId,name,callId:ctx.callId||'',status:'running',at:Date.now()});
  });
  let committed=false;
  const actionMutate=fn=>{
    checkAbort(signal);
    const result=(ctx.mutateFromModel||mutate)(s=>{
      if(post){
        const d=data(s),owner=d.runs[executionId];
        if(!owner||owner.roleId!==roleId)S.fail('发帖请求已失效',409,'ACTION_CONTEXT');
        const sameTurn=d.actions.filter(a=>a.name===name&&a.status!=='failed'&&inTurn(d.runs,owner,a));
        const prior=sameTurn.find(a=>a.intent===intent||a.id===key)||(sequence&&sameTurn[sequence-1]);
        if(prior){
          if(prior.status==='completed')return reuse(prior);
          S.fail('原发帖结果尚未确认，本次未重复提交。',409,'ACTION_UNCERTAIN');
        }
        if(retryFailed)d.actions=d.actions.filter(a=>a.id!==byArgs.id);
        d.actions.push({id:key,intent,runId:executionId,roleId,name,callId:ctx.callId||'',at:Date.now()});
      }
      const value=fn(s),row=data(s).actions.find(a=>a.id===key);
      row.status='completed';row.result=value??{ok:true};row.completedAt=Date.now();
      if(value?.messageId&&['send_voice','send_photo','send_sticker'].includes(name)){
        const item=data(s).runs[executionId].deliveryItems?.find(entry=>entry.id===value.messageId);
        if(item)row.result={...row.result,deliveryStatus:item.deliveryStatus||'queued'};
      }
      return value;
    });committed=true;return result;
  };
  try{
    const result=await perform(name,args,{...ctx,...(payment&&{paymentTurnId:turn}),...(post&&{postIntent:intent}),mutate:actionMutate,mutateDiagnostic:mutate});
    if(result?.candidates||result?.sent===false){
      mutate(s=>{const actions=data(s).actions,index=actions.findIndex(action=>action.id===key);if(index>=0)actions.splice(index,1);});
      return result;
    }
    if(!committed&&post)return actionMutate(()=>result).value;
    if(!committed)(ctx.mutateFromModel||mutate)(s=>{const row=data(s).actions.find(a=>a.id===key);row.status='completed';row.result=result??{ok:true};row.completedAt=Date.now();});
    return result;
  }catch(error){
    if(!committed&&!post)mutate(s=>{
      const row=data(s).actions.find(a=>a.id===key);
      if(social&&row.status==='completed')return;
      row.status='failed';row.error=String(error.message).slice(0,1000);
    });
    throw error;
  }
}
function interruptPhoto(state,run,photo){
  if(photo?.status!=='pending')return false;
  photo.status='interrupted';photo.error='照片未完成，没有自动重新生成';
  for(const action of data(state).actions)if(action.runId===run.id&&action.result?.photoJobId===photo.id){
    action.status='unknown';action.error=photo.error;action.result.pending=false;
  }
  return true;
}
function completePhoto(state,run,photo,result,at){
  photo.status='completed';photo.result=result;photo.completedAt=at;
  for(const action of data(state).actions)if(action.runId===run.id&&action.result?.photoJobId===photo.id)action.result=result;
}
function recover(state){
  const d=data(state);
  require('./chat-moment-jobs.cjs').recover(d);
  for(const action of d.actions)if(action.status==='running'){action.status='unknown';action.error='服务重启中断了动作，结果未确认，未自动重试';}
  for(const run of Object.values(d.runs))if(run.status==='running'||run.photoJobs?.some(photo=>photo.status==='pending')){
    if(run.status==='running'){run.status='interrupted';run.error='服务重启中断了执行';}
    for(const item of run.deliveryItems||[])delete item.deferredVoice;
    let interrupted=false;
    for(const photo of run.photoJobs||[]){
      if(photo.status!=='pending')continue;
      // queued is committed with the image, before the delivery cursor moves.
      if(photo.queued>0&&photo.queued===photo.reserved){
        const images=(run.deliveryItems||[]).filter(item=>item.message.type==='image'&&!item.message.meta?.stickerId);
        const last=photo.result?images.find(item=>item.id===photo.result.messageId):images.at(-1);
        if(last&&images.length>=photo.queued){
          const deliveryStatus=last.deliveryStatus||(last.suppressed?'rejected':run.deliveryItems.indexOf(last)<run.deliveryCursor?'delivered':'queued');
          completePhoto(state,run,photo,{...photo.result,messageId:last.id,count:photo.queued,sentToChat:true,deliveryStatus},Date.now());
          if(deliveryStatus==='queued'&&run.kind==='chat'&&!run.jobId&&!run.outreach)photo.resumeImage=true;
          continue;
        }
      }
      if(run.kind==='chat'&&!run.jobId&&require('../image-receipt.cjs').resumable(photo)>=0){
        photo.resumeImage=true;
        for(const item of (run.deliveryItems||[]).slice(run.deliveryCursor||0))if(item.source==='photo-wait')item.suppressed=true;
      }else if(interruptPhoto(state,run,photo))interrupted=true;
    }
    if(interrupted){
      // Only the unsent dialogue can resume. Never reissue the image request.
      for(const item of (run.deliveryItems||[]).slice(run.deliveryCursor||0))if(item.source==='photo-wait')item.suppressed=true;
      while(run.deliveryItems?.[run.deliveryCursor]?.suppressed)run.deliveryCursor++;
      const role=state.roles.find(r=>r.id===run.roleId);
      const original=state.messages.find(m=>m.id===run.targetId&&m.roleId===run.roleId&&m.sender==='user');
      if(original&&role&&!role.deleted&&!role.permissions?.blocked&&!run.jobId&&run.kind==='chat'&&
        (role.personaRevision||0)===(run.personaRevision||0)){
        const sent=run.deliveryItems?.some(item=>!item.suppressed&&item.message.type==='image'&&!item.message.meta?.stickerId);
        enqueue(state,run.id,require('./delivery.cjs').photoFailureMessage({roleId:run.roleId,count:sent}),{kind:'text'});
        run.deliveryItems.at(-1).source='photo-error';
      }
      run.answer??='';
    }
    const unfinished=pendingDelivery(run)||typeof run.answer==='string'&&Array.isArray(run.segments)&&(run.delivered<run.segments.length||run.pendingActionMessages?.length);
    if(pendingDelivery(run))run.answer??='';
    if(run.kind==='chat'&&!run.jobId&&run.targetId&&unfinished){
      const message=state.messages.find(m=>m.id===run.targetId&&m.roleId===run.roleId&&m.sender==='user');
      if(message){run.resumeDelivery=true;message.status='error';message.failureId=S.id();message.error='服务重启中断了回复，请重试继续接收';}
    }
  }
}
function removeRole(state,roleId){const d=data(state);d.actions=d.actions.filter(a=>a.roleId!==roleId);for(const [id,run]of Object.entries(d.runs))if(run.roleId===roleId)delete d.runs[id];}
function validMemoryStamp(stamp){
  if(stamp==null)return true;
  const hash=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
  return S.obj(stamp)&&Number.isSafeInteger(stamp.revision)&&stamp.revision>=0
    &&Array.isArray(stamp.cards)&&stamp.cards.every(c=>Array.isArray(c)&&c.length===2&&typeof c[0]==='string'&&hash(c[1]))
    &&Array.isArray(stamp.fields)&&stamp.fields.every(f=>Array.isArray(f)&&f.length===4&&['basic','preferences','status','relationship'].includes(f[0])&&typeof f[1]==='string'&&Number.isSafeInteger(f[2])&&f[2]>0&&hash(f[3]));
}
function validateRestore(state){
  const d=data(state);
  if(!S.obj(d.runs)||!Array.isArray(d.actions))S.fail('执行记录备份无效');
  for(const [id,run]of Object.entries(d.runs)){
    if(!S.obj(run)||run.id!==id||!['running','failed','interrupted','completed'].includes(run.status))S.fail('执行记录备份无效');
    if(run.actionTurnId!==undefined&&(typeof run.actionTurnId!=='string'||!run.actionTurnId))S.fail('执行记录备份无效');
    S.role(state,run.roleId);S.integer(run.delivered,0,1000);
    if(run.answer!==undefined&&typeof run.answer!=='string'||run.segments!==undefined&&(!Array.isArray(run.segments)||run.segments.some(x=>typeof x!=='string'))||run.pendingActionMessages!==undefined&&!Array.isArray(run.pendingActionMessages))S.fail('待发送内容备份无效');
    if(!validMemoryStamp(run.memoryRead)||run.pendingMemoryReads!==undefined&&(!S.obj(run.pendingMemoryReads)||!Object.values(run.pendingMemoryReads).every(validMemoryStamp)))S.fail('待发送消息的记忆引用无效');
    if(run.deliveryItems!==undefined){
      if(!Array.isArray(run.deliveryItems)||!Number.isSafeInteger(run.deliveryCursor)||run.deliveryCursor<0||run.deliveryCursor>run.deliveryItems.length)S.fail('有序交付备份无效');
      const ids=new Set();
      for(const item of run.deliveryItems){
        const message=item?.message;
        if(!S.obj(item)||!['text','message'].includes(item.kind)||typeof item.id!=='string'||ids.has(item.id)||!S.obj(message)||message.id!==item.id||message.roleId!==run.roleId||!['assistant','system'].includes(message.sender)||!['text','image','voice','transfer','redpacket'].includes(message.type)||typeof message.content!=='string'||!Number.isSafeInteger(item.step)||item.step<0||!validMemoryStamp(item.memoryRead))S.fail('有序交付消息备份无效');
        if(['suppressed','deferredVoice'].some(key=>item[key]!==undefined&&typeof item[key]!=='boolean')||item.source!==undefined&&!['model','photo-wait','photo-error'].includes(item.source))S.fail('有序交付状态备份无效');
        if(message.meta!==undefined&&!S.obj(message.meta)||!Number.isFinite(message.createdAt)||message.createdAt<0)S.fail('有序交付消息备份无效');
        if(message.type==='image')S.image(message.content,false);
        if(message.type==='voice'&&message.meta?.audio!==undefined)S.audio(message.meta.audio,false);
        ids.add(item.id);
      }
    }
    if(run.finalQueued!==undefined&&typeof run.finalQueued!=='boolean'||run.deliveryVersion!==undefined&&run.deliveryVersion!==1||run.deliveryDelivered!==undefined&&(!Number.isSafeInteger(run.deliveryDelivered)||run.deliveryDelivered<0))S.fail('有序交付进度备份无效');
    if(run.photoJobs!==undefined&&(!Array.isArray(run.photoJobs)||run.photoJobs.some(photo=>!S.obj(photo)||typeof photo.id!=='string'||!['pending','completed','failed','interrupted'].includes(photo.status))))S.fail('异步照片执行备份无效');
    // An imported record is never a capability to poll a provider.
    for(const photo of run.photoJobs||[]){delete photo.resumeImage;delete photo.shots;}
  }
  require('./chat-moment-jobs.cjs').stripJobs(d);
  const seen=new Set();
  for(const action of d.actions){
    if(!S.obj(action)||typeof action.id!=='string'||seen.has(action.id)||!d.runs[action.runId]||d.runs[action.runId].roleId!==action.roleId||!['running','completed','failed','unknown'].includes(action.status))S.fail('动作记录备份无效');
    if(action.replayCallIds!==undefined&&(!Array.isArray(action.replayCallIds)||action.replayCallIds.some(id=>typeof id!=='string'||!id)))S.fail('动作记录备份无效');
    seen.add(action.id);S.role(state,action.roleId);
  }
}
module.exports={photoCapacity,data,canonical,receiptArgs,perCallActions,start,enqueue,migrateDelivery,pendingDelivery,pruneHistory,clearDelivery,inTurn,execute,recoveryNote,interruptPhoto,completePhoto,recover,removeRole,validateRestore};
