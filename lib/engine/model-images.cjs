// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Media=require('../media-store.cjs');
const Preparer=require('./model-image-preparer.cjs');

function expired(message,kind){return (message?.meta?.expired||message?.expired)?.kind===kind;}
function imageText(message){const caption=message?.meta?.caption||message?.caption;return ((message?.meta?.expired||message?.expired)?.reason?'[图片原件仅在原设备或不可用]':'[图片已过期]')+(caption?' '+caption:'');}
function source(message){
  if(expired(message,'image'))return {image:'',modelImage:''};
  return {image:message?.image||(message?.type==='image'?message.content:message?.meta?.image)||'',modelImage:message?.meta?.modelImage||message?.modelImage||''};
}
function dataUrl(dataDir,image,modelImage,original=false){
  if(original)return Media.toDataUrl(dataDir,image)||(Media.isMediaUrl(image)?'':image);
  if(Media.isMediaUrl(image)&&!Media.describeMediaFile(dataDir,image.slice('/api/media/'.length)))return '';
  const prepared=Preparer.cached(dataDir,image);
  return prepared&&Media.toDataUrl(dataDir,prepared.url)||modelImage&&Media.toDataUrl(dataDir,modelImage)||Media.toDataUrl(dataDir,image)||(Media.isMediaUrl(image)?'':image||'');
}
function bytes(dataDir,image,modelImage){
  if(Media.isMediaUrl(image)&&!Media.describeMediaFile(dataDir,image.slice('/api/media/'.length)))return null;
  const prepared=Preparer.cached(dataDir,image);
  return prepared&&Media.resolveImageBytes(dataDir,prepared.url)||modelImage&&Media.resolveImageBytes(dataDir,modelImage)||Media.resolveImageBytes(dataDir,image);
}
function protectedReferences(state,role){
  const persona=role.rolePersonaId&&state.rolePersonas?.find(row=>row.id===role.rolePersonaId);
  return [...(role.faceReferences||[]),...(role.bodyReferences||[]),
    ...(persona?.faceReferences||[]),...(persona?.bodyReferences||[]),
    ...(state.engine.data.schedule?.wardrobes?.[role.id]||[]).map(item=>item.image),
    ...(state.engine.data.schedule?.days?.[role.id]?.slots||[]).map(slot=>slot.outfitSnapshot?.image),
    ...Object.values(state.engine.data.schedule?.days?.[role.id]?.outfits||{}).map(item=>item?.image)].filter(Boolean);
}
// Match both the source and the bytes already selected for the wire. Looking
// up the source again on retry could select a different cached conversion.
function assertAllowedReferences(state,role,dataDir,references,resolved){
  if(!references.length&&!resolved.length||require('./registry.cjs').isEnabled(state,'selfie'))return;
  const S=require('../state.cjs'),digest=buffer=>require('node:crypto').createHash('sha256').update(buffer).digest('hex');
  const keys=new Set(resolved.map(item=>digest(item.buffer)));
  function aliases(ref){
    const key=S.stickerImageKey(ref);
    if(!Media.isMediaUrl(ref)||/^[a-f0-9]{64}$/.test(key))return [key];
    const file=dataDir&&Media.resolveImageBytes(dataDir,ref);
    return file?[key,digest(file.buffer)]:[key];
  }
  for(const ref of references)for(const key of aliases(ref))keys.add(key);
  for(const ref of protectedReferences(state,role)){
    const cached=Preparer.cached(dataDir,ref)?.url;
    if([ref,cached].some(value=>value&&aliases(value).some(key=>keys.has(key))))
      S.fail('日常自拍已关闭',403,'SELFIE_DISABLED');
  }
}
function readable(dataDir,image){
  try{
    const item=Media.resolveImageBytes(dataDir,image);
    if(!item?.buffer?.length||!Media.sniffImage(item.buffer))return false;
    if(/^\/api\/media\/[a-f0-9]{64}\./i.test(image)){
      const digest=require('node:crypto').createHash('sha256').update(item.buffer).digest('hex');
      return image.startsWith('/api/media/'+digest+'.');
    }
    return true;
  }catch{return false;}
}
function metadata(state,roleId,image){
  const match=state.messages.findLast(message=>message.roleId===roleId&&source(message).image===image&&(message.meta?.modelImage||message.meta?.thumb||message.meta?.caption));
  return Object.fromEntries(['modelImage','thumb','caption'].filter(key=>match?.meta?.[key]!==undefined).map(key=>[key,match.meta[key]]));
}
function assertRequest(state,request){
  if(request?.imageExpired||request?.sourceMessageId&&expired(state.messages.find(message=>message.id===request.sourceMessageId),'image'))require('../state.cjs').fail('图片已过期，请重新发送或引用一张可用的图片',422,'MEDIA_EXPIRED');
}

module.exports={protectedReferences,assertAllowedReferences,readable,expired,imageText,source,dataUrl,bytes,metadata,assertRequest,...Preparer};
