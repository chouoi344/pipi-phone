// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {createHash}=require('node:crypto');
const S=require('../state.cjs'),Receipts=require('../image-receipt.cjs');
const History=require('./summary-history.cjs'),Models=require('./models.cjs');
const Life=require('./modules/life-moments.cjs'),Selfie=require('./modules/selfie.cjs');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ModelImages=require('./model-images.cjs');
const executable=new Set(['queued','poll','download','saved']);
const owner=ctx=>ctx.companion?'companion':ctx.localMode?'local':'server';

function canShoot(s,role){
  return Boolean(Selfie.canAttachMomentsPhoto(s,role)&&Life.hasReadyImageModel(s));
}
function currentSchedule(s,role,at){
  const R=require('./registry.cjs');
  if(R.values(s,'selfie').useScheduleOutfit===false||!R.isEnabled(s,'schedule')||
    s.engine.data.schedule?.generation?.[role.id]?.status==='running')return null;
  const cur=require('./modules/schedule.cjs').currentState(s,role.id,at);
  if(!cur?.currentSlot)return null;
  // Legacy currentState falls back to the next/last slot in a gap.
  const {startAt,start,end}=cur.currentSlot;
  if(!Number.isFinite(startAt)&&!(start<=cur.time&&(!end||cur.time<end||end==='23:59'&&cur.time===end)))return null;
  return cur;
}
function available(s,role){return canShoot(s,role);}
// Using a quote is scoped strictly to one valid image quoted by the user in
// this live turn. Never expose unquoted, foreign, sticker, forwarded, recalled,
// forgotten, or expired photos.
function quotedPhoto(s,role,ctx){
  if(!ctx.liveChat||ctx.outreach||ctx.outreachTicket||ctx.jobId||!ctx.liveRequestIds?.size||!ctx.roleMessage)return;
  if(!Selfie.canAttachMomentsPhoto(s,role))return;
  const rows=[...ctx.liveRequestIds].map(id=>ctx.roleMessage(role.id,id))
    .filter(m=>m?.roleId===role.id&&m.sender==='user'&&!History.isRecalled(m)&&!m.meta?.forwardedFromRole);
  const quoted=rows.filter(m=>m.meta?.quote&&(m.meta.quote.image||m.meta.quote.type==='image'||ModelImages.expired(m.meta.quote,'image')));
  if(quoted.length!==1)return;
  const m=quoted[0],quote=m.meta.quote;
  if(!quote.messageId||quote.unavailable||quote.stickerId||ModelImages.expired(quote,'image'))return;
  const original=ctx.roleMessage(role.id,quote.messageId);
  if(original?.roleId!==role.id||!['user','assistant'].includes(original.sender)||!['image','text'].includes(original.type)||
    original.meta?.stickerId||original.meta?.forwardedFromRole||History.isRecalled(original)||ModelImages.expired(original,'image'))return;
  if(!require('./actions.cjs').targetFilter(s,role.id,ctx)(original))return;
  const image=ModelImages.source(original).image;
  if(!image||quote.image&&quote.image!==image||!ModelImages.available(ctx.dataDir,image))return;
  return {id:'p'+digest([role.id,m.id,original.id,image]).slice(0,12),image};
}
function selection(s,role,ctx,args){
  if(args.albumPhoto==null&&args.photo==null)return {};
  if(args.albumPhoto!=null&&args.photo!=null)S.fail('新拍和已有照片只能选择一种，本次未发布');
  if(args.albumPhoto!=null){
    const choice=quotedPhoto(s,role,ctx);
    if(!choice?.image||choice.id!==args.albumPhoto||!ModelImages.readable(ctx.dataDir,choice.image))S.fail('这张照片已不可用，本次未发布');
    return {image:choice.image};
  }
  const photo=String(args.photo).replace(/_required$/u,'');
  return {photo};
}
// One fresh read of the private conversation per check, including in the
// sparse publication transaction. Never retain this window on the job.
function checkText(s,ctx,...values){
  const {roleId,readPrivateMessages,dataDir}=ctx;
  const rows=readPrivateMessages?readPrivateMessages(roleId):s.messages;
  if(!Array.isArray(rows))S.fail('无法核对近期私聊，本次未发布',503,'MOMENT_HISTORY_UNAVAILABLE');
  const redact=require('./modules/memory.cjs').forgottenRedactor(s,roleId,dataDir);
  const clean=values.map(value=>Life.publicText(value,10000));
  Life.assertNoPrivateQuote(s,roleId,clean,()=>rows,dataDir);
  if(clean.some(value=>History.containsForgotten(value,redact,'assistant')))S.fail('内容已失效，本次未发布');
  return clean;
}
function snapshot(s,ctx,at,{photo='',imagePrompt='',texts=[]}={}){
  const role=Life.eligible(s,ctx.roleId);
  if(!canShoot(s,role))S.fail('当前配图不可用，本次未发布');
  checkText(s,ctx,...texts,imagePrompt);
  const kind=String(photo||'').replace(/_required$/u,'');
  const wantsSchedule=['selfie','outfit'].includes(kind);
  const cur=wantsSchedule?currentSchedule(s,role,at):null;
  const hasActivity=typeof cur?.activity==='string'&&Boolean(cur.activity.trim());
  const needsActivity=!imagePrompt&&wantsSchedule&&hasActivity;
  let scheduleState=null,activity='',prompt='';
  if(needsActivity){
    let scene,outfit,mood;
    [activity,scene,outfit,mood]=checkText(s,ctx,cur.activity,cur.scene,cur.outfit,cur.mood);
    scheduleState={scene,outfit,outfitImage:cur.outfitImage,mood,weather:cur.weather,sleepProfile:cur.sleepProfile};
    prompt='当前活动：'+activity+'。';
  }else if(cur&&wantsSchedule){
    try{
      const [scene,outfit,mood]=checkText(s,ctx,cur.scene,cur.outfit,cur.mood);
      scheduleState={scene,outfit,outfitImage:cur.outfitImage,mood,weather:cur.weather,sleepProfile:cur.sleepProfile};
    }catch{/* Skip unsafe schedule background without blocking the friend's clean imagePrompt. */}
  }
  const slot=cur?.currentSlot;
  const version=digest([needsActivity||scheduleState?cur?.day:'',needsActivity?(slot?.startAt??slot?.start):'',needsActivity?(slot?.endAt??slot?.end):'',
    activity,scheduleState?.scene||'',scheduleState?.outfit||'',scheduleState?.outfitImage||'',scheduleState?.mood||'',
    role.personaRevision,role.rolePersonaId,S.rolePrompt(s,role),role.name,role.faceReferences,role.bodyReferences,role.appearancePrompt,
    Life.publicWorldbook(s,role.id),require('./registry.cjs').values(s,'selfie').stylePrompt,
    Receipts.binding(Models.resolve(s,'image'))]);
  return {role,version,scheduleState,prompt,expiresAt:needsActivity&&!imagePrompt&&slot?.endAt?slot.endAt:at+900000};
}
const sourceHash=m=>m?.sender==='user'&&!History.isRecalled(m)?digest([m.type,m.content,m.meta?.transcript]):null;
function accept(s,ctx,text,photo,description){
  const run=s.engine.data.execution?.runs[ctx.executionId],at=ctx.now();
  if(!ctx.liveChat||!ctx.postIntent||!run||run.kind!=='chat'||run.outreach||run.jobId||run.roleId!==ctx.roleId)
    S.fail('仅支持实时聊天中拍摄朋友圈配图');
  const imagePrompt=Life.publicText(description,2000);
  if(description&&!imagePrompt||/data:image|\/api\/media\//iu.test(imagePrompt))S.fail('配图描述无效，本次未发布');
  const {version,expiresAt}=snapshot(s,ctx,at,{photo,imagePrompt,texts:[text]});
  const sources=[...ctx.liveRequestIds].map(id=>[id,sourceHash(ctx.roleMessage(ctx.roleId,id))]);
  if(!sources.length||sources.some(([,hash])=>!hash))S.fail('发帖来源已失效');
  const job={id:S.id(),intent:ctx.postIntent,owner:owner(ctx),stage:'queued',text,photo,imagePrompt,version,expiresAt,sources,
    history:History.revision(s,ctx.roleId),forget:s.engine.data.memory?.forgetRevisions?.[ctx.roleId]||0,memoryRead:ctx.memoryRead};
  (run.momentJobs??=[]).push(job);
  return {pending:true,momentJobId:job.id,photo};
}
function verify(s,ctx,job,at){
  const {roleId,roleMessage,dataDir,getMessageRole,getMessageSource}=ctx;
  if(owner(ctx)!==job.owner||at>=job.expiresAt||job.history!==History.revision(s,roleId)||
    job.forget!==(s.engine.data.memory?.forgetRevisions?.[roleId]||0)||
    job.sources.some(([id,hash])=>sourceHash(roleMessage(roleId,id))!==hash)||
    !require('./modules/memory.cjs').readStampValid(s,roleId,job.memoryRead,dataDir,roleMessage,getMessageRole,getMessageSource))
    S.fail('发帖来源已失效');
  const view=snapshot(s,ctx,at,{photo:job.photo,imagePrompt:job.imagePrompt,texts:[job.text,job.details?.prompt]});
  if(view.version!==job.version)S.fail('日程或角色已改变');
  return view;
}
function finish(d,run,job,status,result={}){
  const receipt={momentJobId:job.id,photo:job.photo,status,...result};
  for(const row of d.actions)if(row.runId===run.id&&row.intent===job.intent&&row.result?.momentJobId===job.id)
    row.result=receipt;
  run.momentJobs=run.momentJobs.filter(j=>j.id!==job.id);
  if(!run.momentJobs.length)delete run.momentJobs;
}
function recover(d){
  for(const run of Object.values(d.runs))for(const job of run.momentJobs||[]){
    delete job.token;
    if(!executable.has(job.stage))finish(d,run,job,'unknown');
  }
}
function stripJobs(d){
  for(const run of Object.values(d.runs))delete run.momentJobs;
  const strip=value=>{
    if(!value?.momentJobId)return;
    if(value.pending){delete value.pending;value.status='cancelled';}
    delete value.momentJobId;
    return true;
  };
  const results=new Map();
  for(const row of d.actions)if(row?.name==='post_moment'&&row.result?.momentJobId){
    results.set(row.result.momentJobId,row.result);strip(row.result);
  }
  const list=items=>Array.isArray(items)?items:[];
  for(const turn of Object.values(d.history||{}))for(const block of list(turn?.blocks))for(const reply of list(block?.results)){
    if(typeof reply?.content!=='string'||!reply.content.includes('momentJobId'))continue;
    let value;try{value=JSON.parse(reply.content);}catch{continue;}
    const final=results.get(value?.momentJobId);
    if(strip(value))reply.content=JSON.stringify(final||value);
  }
}
function pending(s,run,job){
  return s.engine.data.execution.actions.some(row=>row.runId===run.id&&row.name==='post_moment'&&row.status==='completed'&&
    row.intent===job.intent&&row.result?.pending&&row.result.momentJobId===job.id);
}
function publish(s,ctx,run,job,photo){
  const at=ctx.clock(),id=ctx.roleId;
  verify(s,ctx,job,at);
  if(photo?.prompt&&photo.prompt!==job.details?.prompt)checkText(s,ctx,photo.prompt);
  if(!pending(s,run,job))
    return finish(s.engine.data.execution,run,job,'cancelled');
  const result=Life.publishPost(s,id,job.text,photo?[photo.image]:[],at);
  if(photo&&!result.duplicate){
    const selfie=s.engine.data.selfie??={},photos=(selfie.photos??={})[id]??=[];
    photos.push({...photo,source:'life-moments'});selfie.photos[id]=photos.slice(-40);
    const actions=s.engine.data.actions??={};
    (actions.roleMedia??=[]).push({id:S.id(),roleId:id,photoId:photo.id,publicEligible:false,image:photo.image,prompt:photo.brief,createdAt:at});
  }
  finish(s.engine.data.execution,run,job,result.duplicate?'duplicate':photo?'published':'text',result);
}
function locate(s,ctx){
  const run=s.engine.data.execution?.runs[ctx.runId];
  const job=run?.momentJobs?.find(j=>j.id===ctx.jobId&&j.owner===owner(ctx)&&j.token===ctx.token);
  if(!job||run.roleId!==ctx.roleId)return;
  return {run,job};
}
function write(ctx,fn){
  return ctx.mutate(s=>{
    const target=locate(s,ctx);
    if(target)return fn(s,target.run,target.job);
  },{messages:false}).value;
}
async function execute(ctx){
  const initial=write(ctx,(s,run,job)=>{
    if(!executable.has(job.stage)||job.retryAt>ctx.clock())return;
    if(!pending(s,run,job)){finish(s.engine.data.execution,run,job,'cancelled');return;}
    job.token=ctx.claim;delete job.retryAt;return structuredClone(job);
  });
  if(!initial)return;
  ctx={...ctx,token:ctx.claim};
  let receipt=initial.imageReceipt;
  const complete=(status,photo)=>{
    write(ctx,(s,run,job)=>{
      if(status==='publish')publish(s,ctx,run,job,photo);
      else finish(s.engine.data.execution,run,job,status);
    });
    Receipts.release(ctx.dataDir,receipt);
  };
  const fresh=()=>{
    const s=ctx.getState(),target=locate(s,ctx),at=ctx.clock();
    if(!target)S.fail('发帖已取消');
    return {s,at,...verify(s,ctx,target.job,at)};
  };
  let view;
  try{view=fresh();}catch{return complete('cancelled');}
  const {s,role,scheduleState,at}=view,config=Models.resolve(s,'image');
  const kind=initial.photo.replace(/_required$/u,'');
  const prompt=initial.imagePrompt||(['food','scene'].includes(kind)?initial.text:view.prompt||initial.text);
  // A checkpoint write may commit before its caller sees a storage error.
  // Re-read it before deciding which private file is safe to release.
  let checkpointFailed=false;
  const checkpoint=(record,details)=>{
    const next=Receipts.remember(ctx.dataDir,config,record);
    try{
      if(!write(ctx,(live,run,job)=>{
        if(!pending(live,run,job))return false;
        job.stage=next.phase;job.imageReceipt=next;
        if(details)job.details=details;
        return true;
      }))S.fail('发帖已取消');
    }catch(error){
      checkpointFailed=true;
      const stored=locate(ctx.getState(),ctx)?.job.imageReceipt;
      if(next.token&&stored?.token!==next.token)Receipts.release(ctx.dataDir,next);
      if(stored?.token!==receipt?.token)Receipts.release(ctx.dataDir,receipt);
      throw error;
    }
    Receipts.release(ctx.dataDir,receipt);receipt=next;
  };
  let photo,invalid=false;
  try{
    if(receipt){
      const original=await Receipts.resume(s,receipt,{signal:ctx.signal,dataDir:ctx.dataDir,checkpoint});
      photo={...initial.details,...original,id:'p-'+S.id().slice(0,10),createdAt:ctx.clock()};
    }else{
      [photo]=await Selfie.generateRolePhoto(s,role,{getState:ctx.getState,at,prompt,scheduleState,stitchSchedule:Boolean(scheduleState),kind,
        source:initial.imagePrompt?'chat-moment':undefined,mode:'new',count:1,
        signal:ctx.signal,dataDir:ctx.dataDir,onUsage:ctx.onUsage,checkpoint:(_,step)=>checkpoint(step),
        beforeRequest:(actual,details)=>{
          invalid=true;
          checkText(fresh().s,ctx,actual);
          checkpoint({phase:'submitting'},details);
          invalid=false;
        }});
    }
  }catch(error){
    if(ctx.signal.aborted)return;
    if(checkpointFailed)throw error;
    if(invalid)return complete('cancelled');
    try{fresh();}catch{return complete('cancelled');}
    const phase=receipt?.phase,http=error.upstreamStatus;
    const transient=['PROVIDER_NETWORK','PROVIDER_TIMEOUT'].includes(error.code)||http===429||http>=500&&http<600;
    if(['poll','download','saved'].includes(phase)){
      const attempts=(initial.attempts||0)+1,retryAt=ctx.clock()+attempts*30000;
      if(transient&&attempts<3&&retryAt<initial.expiresAt)
        return write(ctx,(_,run,job)=>{delete job.token;Object.assign(job,{attempts,retryAt});});
      return complete('failed');
    }
    const rejected=http>=400&&http<600&&http!==408||error.wrapped&&!error.partialStream&&http===200;
    if(phase==='unavailable'||phase==='submitting'&&!rejected)return complete('unknown');
    return complete('failed');
  }
  if(ctx.signal.aborted)return;
  try{fresh();}catch{return complete('cancelled');}
  if(!photo?.image)return complete('failed');
  complete('publish',photo);
}
function nextWake(s,at,{owner:expectedOwner=null,filterRoles=false}={}){
  let wake=Infinity;
  for(const run of Object.values(s.engine.data.execution?.runs||{})){
    if(filterRoles){
      const role=s.roles.find(r=>r.id===run.roleId);
      if(!role||role.deleted||role.permissions?.blocked)continue;
    }
    for(const job of run.momentJobs||[]){
      if(job.token)continue;
      if(expectedOwner&&job.owner!==expectedOwner)continue;
      if(filterRoles&&at>=job.expiresAt)continue;
      wake=Math.min(wake,job.retryAt||at+1000,job.expiresAt);
    }
  }
  return wake;
}
function dispatch(state,ctx){
  for(const run of Object.values(state.engine.data.execution?.runs||{}))for(const job of run.momentJobs||[]){
    if(job.token||job.owner!==owner(ctx)||job.retryAt>ctx.clock()&&job.expiresAt>ctx.clock())continue;
    const roleId=run.roleId,role=state.roles.find(r=>r.id===roleId);
    const task={...ctx,roleId,runId:run.id,jobId:job.id,claim:S.id()};
    if(!role||role.deleted||role.permissions?.blocked||ctx.clock()>=job.expiresAt){
      if(write(task,(s,r,j)=>{finish(s.engine.data.execution,r,j,'cancelled');return true;}))Receipts.release(ctx.dataDir,job.imageReceipt);
      continue;
    }
    ctx.runBackground(async({signal})=>{
      try{await execute({...task,signal});}
      catch{
        // Re-read after a failed commit. A committed publication removed its
        // job. Only resume durable collection, never replay a submission.
        if(signal.aborted)return;
        const latest=ctx.getState().engine.data.execution?.runs[run.id]?.momentJobs?.find(j=>j.id===job.id);
        if(latest?.token===task.claim)write({...task,token:task.claim},(s,r,j)=>{
          if(!executable.has(j.stage))finish(s.engine.data.execution,r,j,'unknown');
          else{delete j.token;j.retryAt=ctx.clock()+1000;}
        });
      }
    },{roleId,key:'chat-moment:'+job.id});
  }
}
module.exports={quotedPhoto,selection,available,checkText,accept,recover,stripJobs,dispatch,nextWake};
