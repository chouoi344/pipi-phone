// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../../public/network-request.js');
const S=require('../../state.cjs');
const PhotoCore=require('../photo-core.cjs');

function ensureData(state){
  state.engine.data.selfie??={};
  state.engine.data.selfie.photos??={};
  return state.engine.data.selfie;
}

function selectPhoto(state,roleId,args={}){
  const photos=state.engine?.data?.selfie?.photos?.[roleId]||[];
  let groupId=args.groupId;
  const photoIndex=args.photoIndex;
  const groupSizes=new Map();for(const photo of photos)if(photo.groupId)groupSizes.set(photo.groupId,(groupSizes.get(photo.groupId)||0)+1);
  if(photoIndex&&!groupId)groupId=[...photos].reverse().find(p=>groupSizes.get(p.groupId)>1)?.groupId;
  if(args.sourcePhotoId){
    const found=photos.find(p=>p.id===args.sourcePhotoId);
    if(!found)S.fail('找不到指定的历史照片');
    if((photoIndex&&found.photoIndex!==photoIndex)||(groupId&&found.groupId!==groupId))S.fail('来源照片与要求的组内序号不一致');
    return found;
  }
  if(groupId){const found=photos.find(p=>p.groupId===groupId&&(!photoIndex||p.photoIndex===photoIndex));if(!found)S.fail('找不到这组指定序号的照片，请说明要哪一张');return found;}
  if(photoIndex)S.fail('找不到对应的组照，请说明要哪一张');
  return photos.at(-1)||null;
}

function validateShotPlan(value,count){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length!==count)S.fail('逐张拍摄方案的数量须与照片张数一致');
  return value.map(row=>{
    if(!S.obj(row)||Object.keys(row).some(k=>!['capture','framing','angle','action','expression'].includes(k)))S.fail('逐张方案只支持capture/framing/angle/action/expression');
    if(Object.values(row).some(v=>typeof v!=='string'||v.length>240||v.includes('\0')))S.fail('每张方案须填写不超过240字的具体拍摄细节');
    return row;
  });
}

function buildPhotoPlan(state,role,args={}){
  const R=require('../registry.cjs');
  const settings=R.values(state,'selfie');
  const stitchSchedule=args.stitchSchedule??(settings.useScheduleOutfit!==false&&R.isEnabled(state,'schedule'));
  const scheduleState=args.scheduleState??(stitchSchedule?require('./schedule.cjs').currentState(state,role.id,args.at):null);
  let kind=['selfie','outfit','food','scene','edit'].includes(args.kind)?args.kind:'selfie';
  let sourceImage=args.sourceImage||'',sourcePhoto=args.sourcePhoto||null;
  if(!sourceImage&&(args.mode==='edit'||args.action==='continue'||(kind==='edit'&&args.sourcePhotoId))){
    const match=selectPhoto(state,role.id,args);
    sourcePhoto=match;
    if(!args.kind&&match?.kind)kind=match.kind;
    if(!match)S.fail('找不到可续拍的历史照片');
    if(match?.image)sourceImage=match.image;
  }
  const previousUserIndex=sourcePhoto?.referenceRoles?.findIndex(r=>typeof r==='string'&&r.startsWith('用户身份'))??-1;
  let userImage=previousUserIndex>=0?sourcePhoto.references?.[previousUserIndex]:'';
  if(previousUserIndex>=0&&!userImage&&kind!=='edit'&&!args.withUserImage)S.fail('合影参考图缺失，请重新选择',422,'IMAGE_REFERENCE_UNAVAILABLE');
  if(kind==='edit')userImage=args.userImage||'';
  else if(args.withUserImage&&['selfie','outfit'].includes(kind)){
    userImage=args.userImage||'';
    if(!userImage)S.fail('请发送或引用要一起拍的图片');
  }
  if(kind==='edit'&&!sourceImage&&!userImage)S.fail('改图需要本会话的来源照片或用户图片');
  const maxGroup=Math.max(1,Math.min(4,Number(settings.maxGroupCount)||4));
  const count=Math.max(1,Math.min(maxGroup,Math.trunc(Number(args.count))||1));
  const shotPlan=validateShotPlan(args.shotPlan??args.shot_plan,count);
  const identity=sourcePhoto?.identity||role;
  const noPerson=Boolean(args.noPerson||(args.source==='chat-moment'&&args.userText==='人物不入镜'));
  const effectiveSchedule=args.source==='chat-moment'&&scheduleState?{...scheduleState,scene:'',weather:null,weatherText:''}:scheduleState;
  const shots=PhotoCore.buildShotPrompts({
    role:sourcePhoto?.identity?{...role,...sourcePhoto.identity}:role,
    rawPrompt:args.prompt||'',
    noPerson,
    othersOnly:Boolean(args.othersOnly),
    kind,
    scheduleState:effectiveSchedule,
    count,
    stitchSchedule,
    stylePrompt:settings.stylePrompt,
    defaultSize:settings.defaultSize||'3:4 2K',
    aspectRatio:args.aspectRatio||'',
    mode:args.mode||(args.action==='continue'?'edit':'new'),
    sourceImage,
    userImage,
    outfitImage:effectiveSchedule?.outfitImage,
    shotPlan
  });
  if(shots.some(shot=>shot.roleInFrame)&&identity.faceReferences?.some(ref=>typeof ref!=='string'||!ref.trim()))
    S.fail('脸部参考图缺失，请重新选择',422,'IMAGE_REFERENCE_UNAVAILABLE');
  const modelImages={};
  if(sourceImage&&args.sourceModelImage)modelImages[sourceImage]=args.sourceModelImage;
  for(const [index,ref]of (sourcePhoto?.references||[]).entries())if(sourcePhoto.referenceModelImages?.[index])modelImages[ref]=sourcePhoto.referenceModelImages[index];
  if(userImage&&args.userModelImage)modelImages[userImage]=args.userModelImage;
  for(const ref of new Set(shots.flatMap(shot=>shot.references))){
    const modelImage=require('../model-images.cjs').metadata(state,role.id,ref).modelImage;
    if(modelImage)modelImages[ref]=modelImage;
  }
  return {
    shots,modelImages,
    prompt:shots[0]?.prompt||String(args.prompt||''),
    references:shots[0]?.references||[],
    size:shots[0]?.size||'1536x2048',
    identity:sourcePhoto?.identity||{faceReferences:role.faceReferences||[],bodyReferences:role.bodyReferences||[],appearancePrompt:role.appearancePrompt||''},
    sourcePhotoId:sourcePhoto?.id||'',
    groupId:'g-'+S.id().slice(0,10)
  };
}

async function generateRolePhoto(state,role,opts={}){
  if(opts.action==='edit')opts={...opts,kind:'edit',mode:'edit'};
  const plan=opts.plan??buildPhotoPlan(state,role,opts);
  const Providers=require('../../providers.cjs');
  const results=[];
  const ai=state.settings.ai;
  const modelName=ai?.models.find(model=>model.id===ai.assign.image)?.model||'';
  let firstImage='';
  for(const item of plan.shots){
    checkAbort(opts.signal);
    // Enforce the decision again at dispatch, including persisted group plans.
    const shot=item.noPerson?{...item,roleInFrame:false,references:[],referenceRoles:[],requiredReferences:[]}:item;
    const useFirstImage=firstImage&&shot.roleInFrame&&shot.references.length<PhotoCore.MAX_REFERENCES&&!shot.references.includes(firstImage);
    const size=PhotoCore.nativeImageSize(modelName,shot.size);
    let info;
    const prompt=useFirstImage?PhotoCore.withGroupReference(shot.prompt):shot.prompt;
    const references=useFirstImage?[...shot.references,firstImage]:shot.references;
    const details={prompt:shot.prompt,size,kind:shot.kind,spec:shot.spec,references:shot.references,referenceModelImages:shot.references.map(ref=>plan.modelImages?.[ref]||''),referenceRoles:shot.referenceRoles,identity:plan.identity,sourcePhotoId:plan.sourcePhotoId,groupId:plan.groupId,photoIndex:shot.shotIndex+1,groupCount:plan.shots.length,brief:opts.prompt||''};
    const image=S.image(await Providers.generateImage(state,prompt,{
      signal:opts.signal,
      onUsage:opts.onUsage,
      onImageInfo:value=>{info=value;},
      beforeRequest:resolved=>{
        const live=opts.getState?.()||state;
        require('../model-images.cjs').assertAllowedReferences(live,S.role(live,role.id),opts.dataDir,references,resolved||[]);
        opts.beforeRequest?.(prompt,details);
      },
      references,
      modelImages:shot.noPerson?{}:plan.modelImages,
      requiredReferences:shot.requiredReferences??shot.references.filter((_,i)=>/^(角色身份|来源成片|用户)/u.test(shot.referenceRoles[i])),
      requireReference:opts.requireReference||shot.kind==='edit'||opts.mode==='edit',
      checkpoint:opts.checkpoint?record=>opts.checkpoint(shot.shotIndex,record):undefined,
      size,
      dataDir:opts.dataDir
    }),false);
    checkAbort(opts.signal);
    let thumb='';
    if(opts.dataDir&&require('../../media-store.cjs').isMediaUrl(image)){
      try{
        const file=await require('../../media-thumbnails.cjs').get(opts.dataDir,image,320);
        if(file?.filename)thumb='/api/media/'+file.filename;
      }catch{}
    }
    if(shot.roleInFrame)firstImage||=image;
    const photo={id:'p-'+S.id().slice(0,10),image,...(thumb?{thumb}:{}),...info,...details,createdAt:Date.now()};
    results.push(photo);
    if(opts.onPhoto)await opts.onPhoto(photo);
  }
  return results;
}

function imageAvailability(state){
  const R=require('../registry.cjs');
  const allowImages=R.values(state,'actions').allowImages!==false;
  const selfie=R.values(state,'selfie');
  const modelReady=Boolean(state.settings?.ai?.assign?.image);
  return {
    modelReady,
    allowImages,
    selfieEnabled:Boolean(selfie.enabled),
    autoMomentsPhoto:Boolean(selfie.autoMomentsPhoto),
    enabled:Boolean(allowImages&&modelReady),
    momentsPhotoEnabled:Boolean(allowImages&&selfie.enabled&&selfie.autoMomentsPhoto)
  };
}
function friendImageEnabled(state,role){
  if((role?.imageMode||'global')==='off')return false;
  return require('../registry.cjs').values(state,'actions').allowImages!==false;
}
function canGenerateImages(state,role){
  return friendImageEnabled(state,role);
}
function friendMomentsPhotoEnabled(state,role){
  if(!friendImageEnabled(state,role))return false;
  if((role?.momentsPhotoMode||'global')==='off')return false;
  const R=require('../registry.cjs'),selfie=R.values(state,'selfie');
  return Boolean(selfie.enabled&&selfie.autoMomentsPhoto);
}
function canAttachMomentsPhoto(state,role){
  const R=require('../registry.cjs'),selfie=R.values(state,'selfie');
  if(!R.values(state,'actions').allowImages||!selfie.enabled||!selfie.autoMomentsPhoto)return false;
  if(!role)return true;
  return (role.imageMode||'global')!=='off'&&(role.momentsPhotoMode||'global')!=='off';
}

module.exports={
  id:'selfie',
  name:'生图与自拍',
  isolated:true,
  description:'绑定人物正脸/全身参考图与固定外貌，联动今日穿搭与当前场景，支持 1~4 张连拍、原图微调及零成本重发。',
  settings:[
    {key:'enabled',label:'开启日常拍照与自拍',type:'boolean',default:true},
    {key:'autoMomentsPhoto',label:'发朋友圈时偶尔附上日常照片',type:'boolean',default:true},
    {key:'stylePrompt',label:'默认画风与拍照质感',type:'textarea',default:PhotoCore.SELFIE_STYLE,maxLength:2000},
    {key:'defaultSize',label:'默认比例与清晰度',type:'select',default:'3:4 2K',advanced:true,options:[
      {value:'3:4 2K',label:'竖屏 3:4 高清（推荐）'},
      {value:'3:4 4K',label:'竖屏 3:4 超清 4K'},
      {value:'1:1 2K',label:'正方形 1:1 高清'},
      {value:'4:3 2K',label:'横屏 4:3 高清'},
      {value:'9:16 2K',label:'手机全屏 9:16'}
    ]},
    {key:'useScheduleOutfit',label:'自动结合今日穿搭与当前场景',type:'boolean',default:true,advanced:true},
    {key:'maxGroupCount',label:'单次最多连拍张数',type:'number',min:1,max:4,step:1,integer:true,default:4,hint:'填写 1 到 4 的整数。',advanced:true}
  ],
  hooks:{
    afterAssemble(ctx){
      if(ctx.kind==='moment')return;
      if(ctx.showPhotoHistory===false)return;
      const s=ctx.getState?.();if(!s||!ctx.role||(!ctx.slots&&!ctx.messages?.[0]))return;
      if(!canGenerateImages(s,ctx.role))return;
      const photos=(s.engine?.data?.selfie?.photos?.[ctx.role.id]||[]).slice(-5);
      if(!photos.length)return;
      const photoList=photos.map(p=>{
        const groupInfo=(p.photoCount||p.groupCount||1)>1?` 第${p.photoIndex||1}/${p.photoCount||p.groupCount}张`:'';
        return `- [照片编号:${p.id}]${groupInfo} (${p.kind}) ${String(p.brief||'').slice(0,100)}`;
      }).join('\n');
      require('../registry.cjs').addContext(ctx,'selfie',`【近期相册记录，仅限指定私聊或资料操作】\n${photoList}`);
    }
  },
  tools:[{
    availableWhenDisabled:true,
    definitions:(state,role,config,catalog)=>{
      if(catalog)return [require('../photo-actions.cjs').definition];
      return require('../photo-actions.cjs').definitionFor(state,role);
    },
    async execute(name,args,ctx){
      if(name==='send_photo')return require('../photo-actions.cjs').execute(args,ctx);
      if(name!=='send_selfie')S.fail('未知的自拍工具');
      const {getState,mutate,roleId,signal,onUsage,dataDir}=ctx;
      const at=typeof ctx.now==='function'?ctx.now():ctx.now;
      const before=getState(),actor=S.role(before,roleId);S.chatAllowed(actor);
      const R=require('../registry.cjs');
      const checkPermission=(s,r)=>{
        if(!R.isEnabled(s,'selfie')||!canGenerateImages(s,r))S.fail('这个角色动作当前不可用');
      };
      checkPermission(before,actor);
      if(args?.action!=='resend'&&!before.settings?.ai?.assign?.image)S.fail('请先配置生图模型');
      if(!S.obj(args))S.fail('自拍参数格式有误');
      const {deliverBubble}=require('../actions.cjs');
      const {userImage,userModelImage}=ctx.imageRequest||{};

      // Zero-cost resend of a previous photo
      if(args.action==='resend'){
        const hit=selectPhoto(before,roleId,args);
        if(!hit?.image)S.fail('找不到可重发的历史照片，请改用新拍');
        if(!require('../model-images.cjs').readable(dataDir,hit.image))S.fail('相册原图缺失或已损坏，请重新选择',422,'IMAGE_REFERENCE_UNAVAILABLE');
        return mutate(s=>{
          const r=S.role(s,roleId);S.chatAllowed(r);
          checkPermission(s,r);
          const meta=require('../model-images.cjs').metadata(s,roleId,hit.image);
          const msg={id:S.id(),roleId:r.id,sender:'assistant',type:'image',content:hit.image,createdAt:Date.now(),status:'sent',...(Object.keys(meta).length?{meta}:{})};
          deliverBubble(s,r,msg,ctx);
          return {messageId:msg.id,photoId:hit.id,resent:true};
        }).value;
      }

      if(typeof args.prompt!=='string'||!args.prompt.trim())S.fail('自拍画面描述不能为空');
      if(args.kind==='edit'||args.mode==='edit'&&args.action!=='continue')S.fail('需要改图时，请使用引用或本轮上传的原图进行修改');
      if(args.withUserImage)require('../model-images.cjs').assertRequest(before,ctx.imageRequest);
      const plan=buildPhotoPlan(before,actor,{...args,source:'chat',at,userImage,userModelImage});

      if(ctx.startPhoto)return ctx.startPhoto(child=>module.exports.tools[0].execute(name,args,{...ctx,...child,startPhoto:undefined}),{waitText:args.waitingText,kind:plan.shots[0].kind,protectedAsset:true,count:plan.shots.length});
      const sentWaiting=Boolean(ctx.beforeImageGeneration?.(args.waitingText));

      const messageIds=[],photoIds=[],mediaIds=[];
      const savePhoto=ctx.mutatePhotoProgress||mutate;
      try{await generateRolePhoto(before,actor,{plan,signal,onUsage,dataDir,checkpoint:ctx.imageCheckpoint,beforeRequest:()=>{
        const live=getState(),role=S.role(live,roleId);S.chatAllowed(role);checkPermission(live,role);
        if(args.withUserImage)require('../model-images.cjs').assertRequest(live,ctx.imageRequest);
      },onPhoto:photo=>{
        checkAbort(signal);
        savePhoto(s=>{
          const r=S.role(s,roleId);S.chatAllowed(r);
          checkPermission(s,r);
          const store=ensureData(s),list=store.photos[roleId]??=[];
          const media={id:S.id(),photoId:photo.id,roleId,image:photo.image,prompt:String(photo.brief||args.prompt||photo.kind||'照片').trim().slice(0,200),createdAt:photo.createdAt};
          (s.engine.data.actions.roleMedia??=[]).push(media);
          list.push(photo);
          if(list.length>40)store.photos[roleId]=list.slice(-40);
          const photoMeta={...(photo.width?{width:photo.width,height:photo.height}:{}),...(photo.thumb?{thumb:photo.thumb}:{})};
          const msg={id:S.id(),roleId,sender:'assistant',type:'image',content:photo.image,...(Object.keys(photoMeta).length?{meta:photoMeta}:{}),createdAt:Date.now(),status:'sent'};
          deliverBubble(s,r,msg,ctx);
          messageIds.push(msg.id);photoIds.push(photo.id);mediaIds.push(media.id);
          ctx.photoQueued?.(s,photo.photoIndex-1,{messageId:msg.id,mediaId:media.id,photoId:photo.id});
        });
      }});}catch(error){error.photoCount=messageIds.length;throw error;}
      return {messageId:messageIds[0],mediaId:mediaIds[0],photoId:photoIds[0],count:messageIds.length,sentWaiting};
    }
  }],
  jobs:[],
  data:'selfie',
  page:null,
  imageAvailability,
  friendImageEnabled,
  canGenerateImages,
  friendMomentsPhotoEnabled,
  canAttachMomentsPhoto,
  selectPhoto,
  validateShotPlan,
  buildPhotoPlan,
  generateRolePhoto
};
// Deleting a friend also removes their photo records.
module.exports.removeRole=(s,id)=>{const photos=s.engine?.data?.selfie?.photos;if(photos)delete photos[id];};
