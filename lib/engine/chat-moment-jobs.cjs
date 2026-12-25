// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {createHash}=require('node:crypto');
const S=require('../state.cjs'),Receipts=require('../image-receipt.cjs');
const History=require('./summary-history.cjs'),Models=require('./models.cjs');
const Life=require('./modules/life-moments.cjs'),Selfie=require('./modules/selfie.cjs');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ModelImages=require('./model-images.cjs');
const momentCue=/朋友圈|发圈|动态/u;
const executable=new Set(['queued','poll','download','saved']);
const owner=ctx=>ctx.companion?'companion':ctx.localMode?'local':'server';

function current(s,role,at){
  const R=require('./registry.cjs');
  if(!Selfie.canAttachMomentsPhoto(s,role)||!R.values(s,'selfie').useScheduleOutfit||
    !Life.hasReadyImageModel(s)||s.engine.data.schedule?.generation?.[role.id]?.status==='running')return;
  const cur=require('./modules/schedule.cjs').currentState(s,role.id,at);
  if(!cur?.currentSlot||typeof cur.activity!=='string'||!cur.activity.trim()||cur.phone==='offline'||cur.restType!=='none')return;
  // Legacy currentState falls back to the next/last slot in a gap.
  const {startAt,start,end}=cur.currentSlot;
  if(!Number.isFinite(startAt)&&!(start<=cur.time&&(!end||cur.time<end||end==='23:59'&&cur.time===end)))return;
  return cur;
}
function available(s,role,at){return Boolean(current(s,role,at));}
// Using a quote is opt-in for this turn. A reference is never an invitation
// to browse the role's previous posts, and the quote preview isn't the source.
const publishRequest=/(?:发(?:布)?|晒|分享|放|传)(?:一?[条个下]|出去|到|在|上)?(?:你的?)?(?:朋友圈|动态)|发圈/u;
const noShare=/(?:不(?:要|许|能|可以|准|想|愿|用|发|让)|先不|暂时不|(?<!特)别|禁止|取消|暂缓|无需)[^，。！？\n]{0,32}(?:这张|这幅|照|图|发|晒|分享|传|公开|朋友圈|动态)|仅自己可见|只给你看|撤回|算了|打住|别用了|不发了/u;
const discussing=/适合|合适|要不要|能不能|可不可以|能否|会不会|该不该|假如|如果|假设|[?？]|吗[，。！]?$/u;
function asksToShare(instruction){
  // Accept a request with additional clauses such as a caption. Just
  // discussing someone's previous post does not authorize publishing a photo.
  return instruction.split(/[，,。！!；;\n]/u).some(clause=>{
    const line=clause.replace(/\s/gu,'');
    const action=line.match(publishRequest);
    if(!action||discussing.test(line))return false;
    const before=line.slice(0,action.index),after=line.slice(action.index+action[0].length);
    if(/^(?:的|时|过|了|之前|以后|之后|怎么|是什么|用的)/u.test(after))return false;
    const subject=before.replace(/那就|就|请|帮我|麻烦|现在|直接|再|也|快点?|可以|给我|刚才|一下|你|去|来|吧/gu,'');
    return !subject||/^(?:把|用|拿|将|带上)?(?:我发给的|我发的|上面)?(?:这[张幅个]?|它|原图|照片|图)(?:图片?|照片?|自拍)?(?:用来)?$/u.test(subject);
  });
}
function quotedPhoto(s,role,ctx){
  if(!ctx.liveChat||!ctx.liveRequestIds?.size||!ctx.roleMessage||!momentCue.test(ctx.userText))return;
  const rows=[...ctx.liveRequestIds].map(id=>ctx.roleMessage(role.id,id))
    .filter(m=>m?.roleId===role.id&&m.sender==='user'&&!History.isRecalled(m));
  const quoted=rows.filter(m=>m.meta?.quote&&(m.meta.quote.image||m.meta.quote.type==='image'||ModelImages.expired(m.meta.quote,'image')));
  if(!quoted.length)return;
  const unavailable={unavailable:true};
  const request=String(ctx.userText).replace(/[^\S\n]+/gu,'');
  if(quoted.length!==1||noShare.test(request)||!Selfie.canAttachMomentsPhoto(s,role))return unavailable;
  const m=quoted[0],quote=m.meta.quote;
  const instruction=(m.type==='voice'?m.meta.transcript:m.type==='text'?m.content:'')||'';
  if(!asksToShare(instruction)||
    m.meta?.forwardedFromRole||!quote.messageId||quote.unavailable||quote.stickerId||ModelImages.expired(quote,'image'))return unavailable;
  const original=ctx.roleMessage(role.id,quote.messageId);
  if(original?.roleId!==role.id||!['user','assistant'].includes(original.sender)||!['image','text'].includes(original.type)||
    original.meta?.stickerId||original.meta?.forwardedFromRole||History.isRecalled(original)||ModelImages.expired(original,'image'))return unavailable;
  const image=ModelImages.source(original).image;
  if(!image||quote.image&&quote.image!==image||!ModelImages.available(ctx.dataDir,image))return unavailable;
  return {id:'p'+digest([role.id,m.id,original.id,image]).slice(0,12),image};
}
function selection(s,role,ctx,args){
  const request=String(ctx.userText||'');
  const explicit=momentCue.test(request);
  const textOnly=explicit&&/只发文字|纯文字(?:的)?朋友圈|(?:不要|不用|别)(?:带|配|加|附)(?:上)?(?:图|照片)/u.test(request);
  if(textOnly&&(args.albumPhoto||args.photo))S.fail('本次指定只发文字，不使用配图');
  const wantsOld=explicit&&/(?:用|拿|把|选)(?:你|那|这|一|张|的|相册里)*(?:旧照|老照|旧图|原图|之前的照|以前的照|已有的?照|上次的照|这张|那张)|(?:这张|那张)(?:图|照片|自拍)?发(?:到)?朋友圈/u.test(request);
  const choice=quotedPhoto(s,role,ctx);
  if(args.albumPhoto){
    if(!choice?.image||choice.id!==args.albumPhoto||!ModelImages.readable(ctx.dataDir,choice.image))S.fail('这张照片已不可用，本次未发布');
    return {image:choice.image};
  }
  if(wantsOld||choice&&!textOnly)S.fail('本次没有可用的指定照片，未代发其他内容');
  const subject=require('./photo-subject.cjs');
  const noPerson=explicit&&subject.excludesPeople(request,role,true);
  const required=explicit&&!textOnly&&(noPerson||/(?:带|加|附|配|必须有|一定要有)(?:一|张|上|个|着|几)*(?:图|照|自拍)|不要(?:发)?纯文字/u.test(request.replace(/配图随意|配图可选|可[以]?不配图/gu,'')));
  if(!args.photo){
    if(required)S.fail('本次要求配图，没有配图，未发布');
    return {};
  }
  const kind=args.photo.replace(/_required$/u,'');
  // Carry only the subject decision across the job boundary. The private
  // request must not be saved in the job or sent to the image provider.
  const othersOnly=explicit&&subject.excludesRole(request,true);
  const scene=subject.resolve(role,{kind,request:explicit?request:'',description:args.imagePrompt||''}).kind;
  const photo=scene+(required||args.photo.endsWith('_required')?'_required':'');
  return {photo,noPerson,othersOnly};
}
// One fresh read of the private conversation per check, including in the
// sparse publication transaction. Never retain this window on the job.
function checkText(s,ctx,...values){
  const {roleId,readPrivateMessages,dataDir}=ctx;
  const rows=readPrivateMessages?readPrivateMessages(roleId):s.messages;
  if(!Array.isArray(rows))S.fail('无法核对近期私聊，本次未发布',503,'MOMENT_HISTORY_UNAVAILABLE');
  const redact=require('./modules/memory.cjs').forgottenRedactor(s,roleId,dataDir);
  return values.map(value=>{
    const clean=Life.publicText(value,10000);
    Life.assertNoPrivateQuote(s,roleId,clean,()=>rows);
    if(History.containsForgotten(clean,redact,'assistant'))S.fail('内容已失效，本次未发布');
    return clean;
  });
}
function snapshot(s,ctx,at,...texts){
  const role=Life.eligible(s,ctx.roleId),cur=current(s,role,at);
  if(!cur)S.fail('当前日程或配图不可用，本次未发布');
  // Do not pass other slots, calendar entries, private chat or captions to the camera.
  const {currentSlot:slot,day,outfitImage}=cur;
  const [activity,scene,outfit,mood]=checkText(s,ctx,cur.activity,cur.scene,cur.outfit,cur.mood,...texts);
  const context=[activity,scene,outfit,mood].join(' ');
  if(!activity||/约定|见面地点|门牌|(?:路|街|巷|弄)\s*\d+|[栋幢座单元室]\d+|\d+号|[0-2]?\d[:：]\d\d|(?:和|跟|陪|接|拜访|联系|约了).{1,10}(?:一起|见面|吃饭|赴约)/u.test(context)||
    [s.profile?.name,...s.roles.flatMap(r=>[r.name,r.remark])].some(name=>name?.length>=2&&context.includes(name)))
    S.fail('活动不适合公开，本次未发布');
  const scheduleState={scene,outfit,outfitImage,mood,weather:cur.weather,sleepProfile:cur.sleepProfile};
  const version=digest([day,slot.startAt??slot.start,slot.endAt??slot.end,activity,scene,outfit,outfitImage,mood,
    role.personaRevision,role.rolePersonaId,S.rolePrompt(s,role),role.name,role.faceReferences,role.bodyReferences,role.appearancePrompt,
    Life.publicWorldbook(s,role.id),require('./registry.cjs').values(s,'selfie').stylePrompt,
    Receipts.binding(Models.resolve(s,'image'))]);
  return {role,version,scheduleState,prompt:'当前活动：'+activity+'。',expiresAt:slot.endAt??at+900000};
}
const sourceHash=m=>m?.sender==='user'&&!History.isRecalled(m)?digest([m.type,m.content,m.meta?.transcript]):null;
function accept(s,ctx,text,photo,description,noPerson,othersOnly){
  const run=s.engine.data.execution?.runs[ctx.executionId],at=ctx.now();
  if(!ctx.liveChat||!ctx.postIntent||!run||run.kind!=='chat'||run.outreach||run.jobId||run.roleId!==ctx.roleId)
    S.fail('仅支持实时聊天中拍摄朋友圈配图');
  const imagePrompt=Life.publicText(description,2000);
  if(description&&!imagePrompt||/data:image|\/api\/media\//iu.test(imagePrompt))S.fail('配图描述无效，本次未发布');
  const {version,expiresAt}=snapshot(s,ctx,at,text,imagePrompt);
  const sources=[...ctx.liveRequestIds].map(id=>[id,sourceHash(ctx.roleMessage(ctx.roleId,id))]);
  if(!sources.length||sources.some(([,hash])=>!hash))S.fail('发帖来源已失效');
  const job={id:S.id(),intent:ctx.postIntent,owner:owner(ctx),stage:'queued',text,photo,imagePrompt,noPerson,version,expiresAt,sources,
    ...(othersOnly?{othersOnly:true}:{}),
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
  const view=snapshot(s,ctx,at,job.text,job.imagePrompt,job.details?.prompt);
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
function independent(text){
  return !/如图|图中|图里|看图|看这张|看照片|晒(?:张|个|一下)|上图|附图|见图|照片|自拍|这张|配图|📷|📸/u.test(text);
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
  const prompt=initial.imagePrompt||(initial.noPerson?scheduleState.scene||'':['food','scene'].includes(kind)?initial.text:view.prompt);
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
      [photo]=await Selfie.generateRolePhoto(s,role,{getState:ctx.getState,at,prompt,scheduleState,kind,othersOnly:initial.othersOnly,
        userText:initial.noPerson?'人物不入镜':'',source:initial.imagePrompt||initial.noPerson?'chat-moment':undefined,mode:'new',count:1,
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
    if(!initial.photo.endsWith('_required')&&independent(initial.text)&&error.name!=='AbortError'&&
      !['IMAGE_REFERENCE_UNAVAILABLE','MODEL_IMAGE_INVALID','MEDIA_UNAVAILABLE'].includes(error.code))
      return complete('publish');
    return complete('failed');
  }
  if(ctx.signal.aborted)return;
  try{fresh();}catch{return complete('cancelled');}
  if(!photo?.image)return complete('failed');
  complete('publish',photo);
}
function nextWake(s,at){
  let wake=Infinity;
  for(const run of Object.values(s.engine.data.execution?.runs||{}))for(const job of run.momentJobs||[])
    if(!job.token)wake=Math.min(wake,job.retryAt||at+1000,job.expiresAt);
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
