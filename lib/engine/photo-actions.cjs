// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const S=require('../state.cjs'),Images=require('./model-images.cjs');
const modes=['selfie','outfit','scene','edit','album_reuse'];
const allProperties={
  mode:{type:'string',enum:modes},
  description:{type:'string',description:'本次画面或修改要求（含神态情绪、构图和细节）；重发时可留空'},
  waitText:{type:'string',description:'开始拍摄前的一句自然过渡语'},
  count:{type:'integer',minimum:1,maximum:4,description:'生成张数，1至4，默认1；重发只发送所选一张'},
  aspectRatio:{type:'string',description:'可选比例，例如3:4、1:1、16:9，默认自动'},
  sourceMediaId:{type:'string',description:'优先填当前好友已有的媒体或照片编号。已填时省略 messageId 和 targetSnippet'},
  messageId:{type:'string',description:'只有聊天原图消息编号时单独填此项'},
  targetSnippet:{type:'string',description:'没有可用编号时才填原图说明或原句片段，保持原话'},
  withUserImage:{type:'boolean',description:'用户明确要求合影时使用本轮上传或引用的图片'}
};
const reusePropertyKeys=['mode','sourceMediaId','messageId','targetSnippet'];
const legacyPropertyKeys=['mood','target','groupId','photoIndex','shotPlan'];
const allowedInputKeys=new Set([...Object.keys(allProperties),...legacyPropertyKeys]);
const modeHelp={selfie:'本人出镜自拍或合照（附带角色参考图锁脸）',outfit:'本人全身或穿搭照（附带角色与穿搭参考图锁脸）',scene:'仅拍他人、风景、食物、静物或普通画图（纯文生图，不带本人参考图）',edit:'修改本轮或指定原图',album_reuse:'直接重发相册或本会话图片'};
const photoSourceHint='指定原图时，sourceMediaId、messageId、targetSnippet 只填一项。';
function photoDescription(available){
  if(available.length===1&&available[0]==='album_reuse')return '只能重发相册或本会话中已有的图片，不能生成或修改图片。'+photoSourceHint;
  return '向当前私聊发送照片（发朋友圈配图请用 post_moment）。'+
    available.map(mode=>mode+'='+modeHelp[mode]).join('，')+'。新拍或改图时可填写 waitText 作为拍照前过渡语；照片生成完成后会自动发到聊天。'+photoSourceHint;
}
const definition={type:'function',function:{name:'send_photo',description:photoDescription(modes),parameters:{type:'object',properties:allProperties,required:['mode'],additionalProperties:false}}};

const hasImageModel=state=>require('./models.cjs').hasReadyImageModel(state);
function hasReusablePhotos(state,role){
  if(!state||!role)return false;
  if((state.engine?.data?.selfie?.photos?.[role.id]||[]).some(photo=>Boolean(photo?.image)))return true;
  if((state.engine?.data?.actions?.roleMedia||[]).some(media=>media.roleId===role.id&&Boolean(media.image)))return true;
  return state[Symbol.for('pipi.reusableImage')]?.(role.id)||(state.messages||[]).some(message=>message.roleId===role.id&&(message.status==='sent'||message.status==='pending'&&message.sender==='user')&&message.meta?.kind!=='recalled'&&['user','assistant'].includes(message.sender)&&!message.meta?.stickerId&&(message.type==='image'||Boolean(message.meta?.image))&&!Images.expired(message,'image'));
}

function definitionFor(state,role){
  const Photo=require('./modules/selfie.cjs'),R=require('./registry.cjs');
  if(!Photo.canGenerateImages(state,role))return [];
  const modelReady=hasImageModel(state);
  if(!modelReady&&!hasReusablePhotos(state,role))return [];
  const available=modelReady?modes.filter(mode=>R.isEnabled(state,'selfie')||!['selfie','outfit'].includes(mode)):['album_reuse'];
  const keys=!modelReady?reusePropertyKeys:Object.keys(allProperties).filter(key=>key!=='withUserImage'||available.includes('selfie')||available.includes('outfit'));
  const properties=Object.fromEntries(keys.map(key=>[key,key==='mode'?{...allProperties.mode,enum:available}:allProperties[key]]));
  const fn=definition.function,parameters=fn.parameters;
  return [{...definition,function:{...fn,description:photoDescription(available),parameters:{...parameters,properties}}}];
}

function argumentsFor(input){
  if(!S.obj(input)||Object.keys(input).some(key=>!allowedInputKeys.has(key)))S.fail('照片参数格式无效');
  const args=Object.fromEntries(Object.entries(input).filter(([,value])=>value!=null&&(typeof value!=='string'||value.trim())));
  args.mode=S.enumOf(input.mode,modes);
  args.description=S.text(input.description??'',8000).trim();
  for(const key of ['sourceMediaId','messageId','groupId'])if(args[key]!==undefined)args[key]=S.text(args[key],100).trim();
  if(args.targetSnippet!==undefined)S.text(args.targetSnippet,300);
  if(args.target!==undefined)S.enumOf(args.target,['latest','latest_image']);
  if(args.waitText!==undefined)S.text(args.waitText,1000);
  if(args.mood!==undefined)S.text(args.mood,100);
  if(args.aspectRatio!==undefined)args.aspectRatio=S.text(args.aspectRatio,30).trim();
  if(args.withUserImage!==undefined&&typeof args.withUserImage!=='boolean')S.fail('合影选项须为开关');
  if(args.withUserImage&&!['selfie','outfit'].includes(args.mode))S.fail('合影选项仅支持 selfie 或 outfit 模式',400,'TOOL_ARGUMENT_INVALID');
  if(args.photoIndex!==undefined)S.integer(args.photoIndex,1,4);
  args.count=args.count===undefined?1:S.integer(args.count,1,4);
  if(args.sourceMediaId&&(args.messageId||args.targetSnippet||args.target))S.fail('照片来源只能指定一种',400,'TOOL_ARGUMENT_INVALID');
  if(args.mode!=='album_reuse'&&!args.description)S.fail('照片画面或修改要求不能为空',400,'TOOL_ARGUMENT_INVALID');
  return args;
}
function protectedPlan(state,role,plan){
  const privateRefs=new Set(Images.protectedReferences(state,role));
  return plan.shots.some(shot=>['selfie','outfit'].includes(shot.kind)||shot.roleInFrame||
    shot.references.some((ref,i)=>privateRefs.has(ref)||privateRefs.has(plan.modelImages?.[ref])||/^(角色身份|角色体态|当前穿搭|用户身份)/.test(shot.referenceRoles[i])));
}
function checkPlan(state,role,plan){
  const protectedAsset=plan.protectedAsset||protectedPlan(state,role,plan);
  permission(state,role,protectedAsset?'selfie':plan.shots[0].kind);
  return protectedAsset;
}
function permission(state,role,mode){
  S.chatAllowed(role);
  const Photo=require('./modules/selfie.cjs'),R=require('./registry.cjs');
  if(!Photo.canGenerateImages(state,role))S.fail('这个角色动作当前不可用');
  if(['selfie','outfit'].includes(mode)&&!R.isEnabled(state,'selfie'))S.fail('日常自拍已关闭',403,'SELFIE_DISABLED');
  if(mode!=='album_reuse'&&!hasImageModel(state))S.fail('请先配置生图模型');
}
function messageSource(state,roleId,message){
  const {image,modelImage}=Images.source(message);if(!image)S.fail('这张图片已不可用',422,'MEDIA_EXPIRED');
  const {stickerId,stickerSemantic,caption,thumb}=message.meta||{};
  return {image,modelImage,messageId:message.id,meta:Object.fromEntries(Object.entries({modelImage,thumb,caption,...(stickerId?{stickerId,stickerSemantic}:{})}).filter(([,v])=>v!==undefined))};
}
function resolveSource(state,roleId,args,ctx){
  ctx={...ctx,settings:require('./registry.cjs').values(state,'actions')};
  const photos=state.engine?.data?.selfie?.photos?.[roleId]||[];
  if(args.sourceMediaId){
    const media=(state.engine.data.actions.roleMedia||[]).find(item=>item.id===args.sourceMediaId&&item.roleId===roleId),photo=photos.find(item=>item.id===args.sourceMediaId||item.id===media?.photoId);
    if(!media&&!photo){
      const message=ctx.getRoleMessage?.(roleId,args.sourceMediaId)||state.messages.find(item=>item.roleId===roleId&&item.id===args.sourceMediaId);
      if(!message)S.fail('找不到当前好友的相册照片或本会话原图',400,'TOOL_ARGUMENT_INVALID');
      if(Images.expired(message,'image'))S.fail('图片已过期，请重新发送或引用',422,'MEDIA_EXPIRED');
      const view={...state,messages:[message]};
      const resolved=require('./actions.cjs').resolveMessageTarget(view,roleId,{messageId:message.id},{action:'send_photo',ctx});
      return messageSource(view,roleId,resolved.message);
    }
    const image=media?.image||photo.image;return {image,mediaId:media?.id,photoId:photo?.id,photo,modelImage:Images.metadata(state,roleId,image).modelImage,meta:Images.metadata(state,roleId,image)};
  }
  if(args.messageId||args.targetSnippet||args.target){
    const selected=args.messageId&&(ctx.getRoleMessage?.(roleId,args.messageId)||state.messages.find(item=>item.roleId===roleId&&item.id===args.messageId));
    if(args.messageId&&!selected)S.fail('找不到当前好友的相册照片或本会话原图',400,'TOOL_ARGUMENT_INVALID');
    if(selected&&Images.expired(selected,'image'))S.fail('图片已过期，请重新发送或引用',422,'MEDIA_EXPIRED');
    const view=selected?{...state,messages:[selected]}:state;
    const resolved=require('./actions.cjs').resolveMessageTarget(view,roleId,args,{action:'send_photo',ctx});
    return resolved.message?messageSource(view,roleId,resolved.message):resolved;
  }
  if(args.groupId||args.photoIndex){
    const photo=require('./modules/selfie.cjs').selectPhoto(state,roleId,args);
    return {image:photo.image,photoId:photo.id,photo,meta:Images.metadata(state,roleId,photo.image)};
  }
  if(args.mode==='edit'&&ctx.imageRequest?.userImage){
    Images.assertRequest(state,ctx.imageRequest);
    const source=ctx.imageRequest.sourceMessageId&&(ctx.getRoleMessage?.(roleId,ctx.imageRequest.sourceMessageId)||state.messages.find(item=>item.id===ctx.imageRequest.sourceMessageId&&item.roleId===roleId));
    if(ctx.imageRequest.sourceMessageId&&!source)S.fail('本轮原图已不可用，请重新发送或引用');
    if(source){
      if(!require('./actions.cjs').targetFilter(state,roleId,ctx)(source))S.fail('未找到本会话中可用的原图');
      return messageSource(state,roleId,source);
    }
    return {image:ctx.imageRequest.userImage,modelImage:ctx.imageRequest.userModelImage,request:true};
  }
  if(args.mode==='album_reuse'&&(photos.length||args.groupId||args.photoIndex)){
    const photo=require('./modules/selfie.cjs').selectPhoto(state,roleId,args);
    if(photo?.image)return {image:photo.image,photoId:photo.id,photo,meta:Images.metadata(state,roleId,photo.image)};
  }
  const resolved=require('./actions.cjs').resolveMessageTarget(state,roleId,args.mode==='edit'?{}:{target:'latest_image'},{action:'send_photo',ctx});
  return resolved.message?messageSource(state,roleId,resolved.message):resolved;
}
function checkSource(state,roleId,source,ctx){
  if(!source)return;
  if(source.messageId){
    const message=ctx.getRoleMessage?.(roleId,source.messageId)||state.messages.find(item=>item.roleId===roleId&&item.id===source.messageId);
    if(!message||!require('./actions.cjs').targetFilter(state,roleId,ctx)(message)||message.meta?.kind==='recalled'||Images.expired(message,'image')||Images.source(message).image!==source.image)S.fail('原图已删除、撤回或过期，请重新选择',422,'MEDIA_EXPIRED');
  }else if(source.mediaId){
    if(!(state.engine.data.actions.roleMedia||[]).some(item=>item.roleId===roleId&&item.id===source.mediaId&&item.image===source.image))S.fail('相册来源已变化，请重新选择');
  }else if(source.photoId){
    if(!(state.engine.data.selfie?.photos?.[roleId]||[]).some(item=>item.id===source.photoId&&item.image===source.image))S.fail('相册来源已变化，请重新选择');
  }else if(source.request)Images.assertRequest(state,ctx.imageRequest);
}
function checkGroupImageSource(state,roleId,request,ctx){
  if(!require('./registry.cjs').isEnabled(state,'selfie'))S.fail('日常自拍已关闭',403,'SELFIE_DISABLED');
  if(ctx.outreach||ctx.outreachTicket||ctx.jobId)S.fail('主动发消息或后台提醒不能使用用户照片合影');
  Images.assertRequest(state,request);
  if(request?.forwarded||request?.sticker)S.fail('表情包或他人转发的图片不能用于合影，请重新发送或引用本会话的照片');
  if(!request?.userImage)S.fail('请发送或引用要一起拍的图片');
  const History=require('./summary-history.cjs');
  if(request.requestMessageId){
    const reqMsg=ctx.getRoleMessage?.(roleId,request.requestMessageId)||state.messages.find(item=>item.roleId===roleId&&item.id===request.requestMessageId);
    if(!reqMsg||reqMsg.roleId!==roleId||reqMsg.sender!=='user'||History.isRecalled(reqMsg))S.fail('原图已删除、撤回或过期，请重新选择',422,'MEDIA_EXPIRED');
    if(reqMsg.meta?.forwardedFromRole)S.fail('表情包或他人转发的图片不能用于合影，请重新发送或引用本会话的照片');
  }
  if(request.sourceMessageId){
    const message=ctx.getRoleMessage?.(roleId,request.sourceMessageId)||state.messages.find(item=>item.roleId===roleId&&item.id===request.sourceMessageId);
    if(!message||message.roleId!==roleId||!['user','assistant'].includes(message.sender)||!['image','text'].includes(message.type))S.fail('原图已删除、撤回或过期，请重新选择',422,'MEDIA_EXPIRED');
    if(message.meta?.forwardedFromRole||message.meta?.stickerId)S.fail('表情包或他人转发的图片不能用于合影，请重新发送或引用本会话的照片');
    if(!require('./actions.cjs').targetFilter(state,roleId,ctx)(message)||History.isRecalled(message)||Images.expired(message,'image')||Images.source(message).image!==request.userImage)S.fail('原图已删除、撤回或过期，请重新选择',422,'MEDIA_EXPIRED');
  }
  if(!Images.readable(ctx.dataDir,request.userImage))S.fail('这张图片的原文件暂时无法读取，请重新发送或引用要一起拍的图片。',422,'IMAGE_REFERENCE_UNAVAILABLE');
}
function sceneKind(role,description,request=''){
  return require('./photo-subject.cjs').resolve(role,{description,request}).kind;
}
async function generate(args,plan,source,ctx){
  const {getState,roleId,signal}=ctx,Photo=require('./modules/selfie.cjs'),{deliverBubble}=require('./actions.cjs');
  const write=ctx.mutatePhotoProgress||ctx.mutate,messageIds=[],photoIds=[],mediaIds=[];
  const receipt=()=>({messageId:messageIds[0],mediaId:mediaIds[0],photoId:photoIds[0],count:messageIds.length,sentToChat:true});
  const check=()=>{checkAbort(signal);const live=getState();checkPlan(live,S.role(live,roleId),plan);checkSource(live,roleId,source,ctx);if(args.withUserImage)checkGroupImageSource(live,roleId,ctx.imageRequest,ctx);};
  check();const snapshot=getState();
  try{await Photo.generateRolePhoto(snapshot,S.role(snapshot,roleId),{plan,getState,prompt:args.description,signal,onUsage:ctx.onUsage,dataDir:ctx.dataDir,checkpoint:ctx.imageCheckpoint,requireReference:args.mode==='edit',beforeRequest:check,onPhoto:photo=>{
    check();write(state=>{
      const role=S.role(state,roleId);checkPlan(state,role,plan);
      const photos=(state.engine.data.selfie??={photos:{}}).photos??={},list=photos[roleId]??=[];
      const brief=String(photo.brief||args.description||'').trim().slice(0,200);
      const media={id:S.id(),photoId:photo.id,roleId,publicEligible:false,image:photo.image,prompt:brief||photo.kind||'照片',createdAt:photo.createdAt};
      (state.engine.data.actions.roleMedia??=[]).push(media);list.push(photo);if(list.length>40)photos[roleId]=list.slice(-40);
      const photoMeta={...(photo.width?{width:photo.width,height:photo.height}:{}),...(photo.thumb?{thumb:photo.thumb}:{})};
      const message={id:S.id(),roleId,sender:'assistant',type:'image',content:photo.image,createdAt:Date.now(),status:'sent',...(Object.keys(photoMeta).length?{meta:photoMeta}:{})};deliverBubble(state,role,message,{...ctx,protectedAsset:plan.protectedAsset});
      messageIds.push(message.id);photoIds.push(photo.id);mediaIds.push(media.id);
      ctx.photoQueued?.(state,photo.photoIndex-1,{messageId:message.id,mediaId:media.id,photoId:photo.id});
      return receipt();
    });
  }});}catch(error){error.photoCount=messageIds.length;throw error;}
  return receipt();
}
async function execute(input,ctx){
  const args=argumentsFor(input),state=ctx.getState(),role=S.role(state,ctx.roleId);permission(state,role,args.mode);
  if(args.withUserImage)checkGroupImageSource(state,role.id,ctx.imageRequest,ctx);
  if(args.mode==='edit'&&!args.sourceMediaId&&!args.messageId&&!args.targetSnippet&&!args.target)Images.assertRequest(state,ctx.imageRequest);
  const source=['edit','album_reuse'].includes(args.mode)?resolveSource(state,role.id,args,ctx):null;
  if(source?.candidates)return source;
  if(source)checkSource(state,role.id,source,ctx);
  if(args.mode==='edit'&&!Images.bytes(ctx.dataDir,source.image,source.modelImage))S.fail('这张图片的原文件暂时无法读取，请重新发送或引用要修改的图片。',422,'IMAGE_REFERENCE_UNAVAILABLE');
  if(args.mode==='album_reuse'){
    if(!Images.readable(ctx.dataDir,source.image))S.fail('相册原图缺失或已损坏，请重新选择',422,'IMAGE_REFERENCE_UNAVAILABLE');
    return ctx.mutate(live=>{const actor=S.role(live,role.id);permission(live,actor,args.mode);checkSource(live,role.id,source,ctx);
      const message={id:S.id(),roleId:role.id,sender:'assistant',type:'image',content:S.image(source.image,false),createdAt:Date.now(),status:'sent',...(Object.keys(source.meta||{}).length?{meta:source.meta}:{})};require('./actions.cjs').deliverBubble(live,actor,message,ctx);
      return {messageId:message.id,mediaId:source.mediaId,photoId:source.photoId,count:1,resent:true,sentToChat:true};
    }).value;
  }
  const Photo=require('./modules/selfie.cjs');
  const kind=args.mode;
  const ticket=ctx.outreachTicket,R=require('./registry.cjs');
  const stitchSchedule=ticket?.scheduleHidden||!['selfie','outfit'].includes(args.mode)?false:undefined;
  let scheduleState;
  if(stitchSchedule!==false&&ticket?.endedSlot&&R.isEnabled(state,'schedule')&&R.values(state,'selfie').useScheduleOutfit!==false){
    const previous=state.engine.data.schedule.days?.[role.id]?.slots?.find(slot=>'miss:'+slot.endAt===ticket.key);
    scheduleState={...ticket.endedSlot,outfitImage:previous?.outfitSnapshot?.image||''};
  }
  const plan=structuredClone(Photo.buildPhotoPlan(state,role,{kind,source:'chat',mode:args.mode==='edit'?'edit':'new',stitchSchedule,scheduleState,prompt:args.description+(args.mood?'\n情绪与表情：'+args.mood:''),count:args.count,shotPlan:args.shotPlan,aspectRatio:args.aspectRatio,withUserImage:args.withUserImage,userImage:args.mode==='edit'?'':ctx.imageRequest?.userImage,userModelImage:ctx.imageRequest?.userModelImage,sourceImage:source?.image,sourceModelImage:source?.modelImage,sourcePhoto:source?.photo,at:typeof ctx.now==='function'?ctx.now():ctx.now}));
  const protectedAsset=checkPlan(state,role,plan);
  plan.protectedAsset=protectedAsset;
  if(ctx.startPhoto)return ctx.startPhoto(child=>generate(args,plan,source,child),{waitText:args.waitText,kind:plan.shots[0].kind,protectedAsset,count:plan.shots.length});
  return generate(args,plan,source,ctx);
}
module.exports={sceneKind,definition,definitionFor,execute,hasImageModel,hasReusablePhotos};
