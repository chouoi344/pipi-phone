// SPDX-License-Identifier: AGPL-3.0-only
// Adapted behavior: astrbot_plugin_life v1.4.4 (43003a97), qzone/core.
// Moment trigger behavior adapted from chouoi344/astrbot_plugin_life.
// New Node implementation, 2026-11-17: local moments/media; no QQ login or protocol.
'use strict';
const crypto=require('node:crypto');
const S=require('../../state.cjs'),T=require('../time.cjs'),Models=require('../models.cjs');
const {visibleText}=require('../response.cjs');
const MomentVisibility=require('../../../public/moment-visibility.js');
const defaults={enabled:true,mode:'schedule',dailyMax:2,useChat:true,useMemory:true};
const locks=new Map();
// Use the same public-sharing gate for model context, history and outgoing text.
const privateFields=['手机号','家庭住址','身份证','详细地址','密码','验证码'];
const credentialAssignment=/(?:api[ _-]?key|access[ _-]?token|authorization|cookie|secret)\s*[:：=]/i;
function containsPrivateData(value){
 const text=String(value??'');
 if(privateFields.some(field=>text.includes(field))||credentialAssignment.test(text))return true;
 // Test only the character adjacent to @. A long username needs no rescanning.
 return /\d{6}|https?:\/\//i.test(text)||/[\w.+-]@[\w.-]+\.[a-z]{2}/i.test(text);
}
function data(s){s.engine??={};s.engine.data??={};const d=s.engine.data.lifeMoments??={};d.roles??={};d.records??={};d.comments??={};d.idleRounds??={};return d;}
function settings(s,id){const role=S.role(s,id);return {...defaults,enabled:role.momentsAutoEnabled??defaults.enabled,...s.engine?.data?.lifeMoments?.roles?.[id]};}
function ownsRole(s,id){return s.roles.some(role=>role.id===id&&!role.deleted);}
function saveRoleSettings(s,id,values){S.role(s,id);if(!S.obj(values)||Object.keys(values).some(k=>!Object.hasOwn(defaults,k)))S.fail('朋友圈参数无效');const next={...settings(s,id),...values};for(const k of ['enabled','useChat','useMemory'])if(typeof next[k]!=='boolean')S.fail('朋友圈开关须为布尔值');S.enumOf(next.mode,['schedule','custom']);if(!Number.isSafeInteger(next.dailyMax)||next.dailyMax<0)S.fail('每天分享上限须为非负整数');data(s).roles[id]=next;return next;}
function hash(v){return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,20);}
function boundPersona(s,id){const r=S.role(s,id),p=s.rolePersonas?.find(x=>x.id===r.rolePersonaId);return p?p.prompt:r.prompt||r.name;}
function publicWorldbook(s,id){return require('../worldbook.cjs').resolveForMoments(s,id);}
function identityVersion(s,id){const r=S.role(s,id);return hash([r.rolePersonaId,boundPersona(s,id),r.faceReferences,r.bodyReferences,r.appearancePrompt,publicWorldbook(s,id)]);}
function snapshot(s,id,at){const cur=require('./schedule.cjs').currentState(s,id,at);if(!cur)return null;const plan=s.engine.data.schedule.days[id];return {...cur,version:hash({day:plan.day,slots:plan.slots,mood:plan.mood,outfit:plan.outfit,changes:plan.changes}),generating:s.engine.data.schedule.generation?.[id]?.status==='running'};}
function eligible(s,id){const r=S.role(s,id);S.momentAllowed(r);if(r.deleted||r.permissions?.hideTheirMoments||!require('../registry.cjs').values(s,'actions').allowMoments)S.fail('当前好友不可发布可见朋友圈',403);return r;}
function pickOpportunity(cur,at){
 if(!cur||cur.generating||cur.phone==='offline')return null;
 const prev=cur.previousSlot,slot=cur.currentSlot;
 if(prev?.endAt&&at>=prev.endAt+5*60000&&at<prev.endAt+15*60000){
  // Keep the original delay except for minute 15, when the opportunity has expired.
  const delay=Math.min(14,5+parseInt(hash(prev).slice(0,4),16)%11);
  if(at>=prev.endAt+delay*60000)return {kind:'activity-ended',slot:prev,expiresAt:prev.endAt+15*60000};
 }
 if(!slot)return null;
 const strong=/兴奋|激动|难过|失落|开心|惊喜|愤怒|幸福/.test(cur.mood);
 if(slot.restType&&slot.restType!=='none')return null;
 return {kind:strong?'strong-mood':'activity',slot,expiresAt:slot.endAt||at+15*60000};
}
function parse(raw){const cleaned=visibleText(raw).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''),start=cleaned.indexOf('{'),end=cleaned.lastIndexOf('}'),str=start>=0&&end>start?cleaned.slice(start,end+1):cleaned;let p;try{p=JSON.parse(str);}catch{S.fail('朋友圈模型返回须为JSON',502,'PROVIDER_RESPONSE');}if(!S.obj(p)||typeof p.skip!=='boolean')S.fail('朋友圈模型缺少skip判断',502,'PROVIDER_RESPONSE');if(!p.skip&&(typeof p.text!=='string'||!p.text.trim()||p.imagePrompt!==undefined&&typeof p.imagePrompt!=='string'))S.fail('朋友圈模型正文或图片描述无效',502,'PROVIDER_RESPONSE');if(!p.skip){p.text=require('../response.cjs').dialogueText(p.text);if(!p.text)S.fail('朋友圈没有可见正文',502,'PROVIDER_RESPONSE');}return p;}
const MOMENT_NO_PERSON_RE=/(?:不要|别|不用|禁止|不含|没有)\s*(?:有|让|画)?\s*(?:任何)?(?:人物|人|角色|本人)(?:\s*(?:入镜|出镜|出现)|(?=$|[，。；、\s]))|(?:纯风景|空景|无人场景|只拍(?:风景|桌面|食物|物品|窗外|天空|街道))/;
const MOMENT_OUTFIT_CUE_RE=/(?:全身|全身照|从头到脚|穿搭|ootd|今日穿搭|整套衣服|对镜全身|落地镜|镜子前全身)/i;
const MOMENT_PERSON_CUE_RE=/(?:自拍|对镜|镜子里|本人|人物|角色|出镜|入镜|肖像|人像|半身|全身|正脸|侧脸|回眸|背影|手捧|托腮|眨眼|微笑|笑意|看向镜头|对着镜头|看镜头|举着手机|我坐|我站|我靠|我躺|我在.+拍|少年|少女|男生|女生|男人|女人|青年|女孩|男孩|身穿|穿着)/;
function resolveMomentPhotoKind(decision,role){
 const rawKind=['scene','selfie','food','outfit'].includes(decision?.kind)?decision.kind:'';
 const prompt=String(decision?.imagePrompt||'').trim();
 if(MOMENT_NO_PERSON_RE.test(prompt))return rawKind==='food'?'food':'scene';
 if(rawKind==='selfie'||rawKind==='outfit')return rawKind;
 const hasIdentity=Boolean(role?.faceReferences?.length||role?.appearancePrompt?.trim());
 if(hasIdentity&&prompt){
  const names=[role?.name,role?.remark].map(v=>String(v||'').trim()).filter(v=>v.length>=2);
  const mentionsRole=names.some(name=>prompt.includes(name));
  if(MOMENT_OUTFIT_CUE_RE.test(prompt))return 'outfit';
  if(MOMENT_PERSON_CUE_RE.test(prompt)||mentionsRole)return 'selfie';
 }
 return rawKind||'scene';
}
function publicText(value,max=2000){
 const {stripVoiceTags,stripMediaMarkers}=require('./voice.cjs');
 const text=stripVoiceTags(stripMediaMarkers(String(value||''))).replace(/\r\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim().slice(0,max);
 if(containsPrivateData(text))S.fail('公开分享包含隐私内容');
 return text;
}
function assertNoPrivateQuote(state,roleId,text,readPrivateMessages){
 const {stripVoiceTags,stripMediaMarkers}=require('./voice.cjs');
 const normalize=value=>[...stripVoiceTags(stripMediaMarkers(String(value||''))).replace(/[\s\p{P}\p{S}]/gu,'')];
 const publicChars=normalize(text);
 if(publicChars.length<10)return;
 const fragments=new Set();
 for(let i=0;i+10<=publicChars.length;i++)fragments.add(publicChars.slice(i,i+10).join(''));
 const privateMessages=readPrivateMessages?readPrivateMessages(roleId):state.messages;
 if(!Array.isArray(privateMessages))S.fail('无法核对近期私聊，请稍后重试',503,'MOMENT_HISTORY_UNAVAILABLE');
 const sources=privateMessages.filter(m=>m.roleId===roleId&&(['user','assistant'].includes(m.sender)&&['text','voice'].includes(m.type)||m.meta?.recalledBy==='user')).slice(-500);
 for(const m of sources)for(const value of [m.content,m.meta?.transcript,m.meta?.recalledText]){
  const chars=normalize(value);
  for(let i=0;i+10<=chars.length;i++)if(fragments.has(chars.slice(i,i+10).join('')))
   S.fail('公开内容不能照搬私聊原话',422,'MOMENT_PRIVATE_QUOTE');
 }
}
function context(s,id,cfg,dataDir,getRoleMessage,getMessageRole){
 const out={};
 const {stripVoiceTags}=require('./voice.cjs');
 if(cfg.useChat)out.chat=s.messages.filter(x=>x.roleId===id&&x.type==='text'&&['user','assistant'].includes(x.sender)&&x.meta?.kind!=='recalled').slice(-6).filter(x=>!containsPrivateData(x.content)).map(x=>({speaker:x.sender,text:stripVoiceTags(x.content).trim().slice(0,350)})).filter(x=>x.text);
 const memory=require('./memory.cjs');
 const cards=cfg.useMemory?memory.selectForPrompt(s,id,'公开日常分享',{dataDir,limitOverride:4}).filter(x=>memory.validSources(x,s,id,getRoleMessage,getMessageRole)&&!containsPrivateData(x.content)):[];
 if(cfg.useMemory)out.memory=cards.map(x=>x.content.trim().slice(0,350));
 return {optional:out,memoryStamp:cards.length?memory.createReadStamp(s,id,cards):null};
}
function momentContext(s,id,at,cur=require('./schedule.cjs').currentState(s,id,at)){
 const recentOwn=(s.moments||[]).filter(m=>m.authorId===id&&m.content&&!containsPrivateData(m.content)).slice(-6).map(m=>publicText(m.content,120)).filter(Boolean);
 if(!cur)return {recentOwn};
 return {activity:cur.activity,scene:cur.scene,mood:cur.mood,outfit:cur.outfit,weather:require('../schedule-core.cjs').promptWeather(cur.weather),
  changes:(cur.changes||[]).map(change=>change.description?.trim()).filter(Boolean).slice(-3),
  surprises:(cur.surprises||[]).filter(point=>point.triggered===true).map(point=>(point.description||point.text)?.trim()).filter(Boolean),recentOwn};
}
async function ask(ctx,messages,purpose='chat',beforeRequest,modelId){
 beforeRequest?.();const s=ctx.getState();
 const worldbook=publicWorldbook(s,ctx.roleId);
 const prepared=messages.map((message,index)=>index?message:{...message,content:'# 角色设定\n'+boundPersona(s,ctx.roleId)+(worldbook?'\n\n'+worldbook:'')+'\n\n# 本次公开分享任务\n以下规则只约束公开内容，不改变角色原文的身份、世界观或说话方式。\n'+message.content});
 const result=await(ctx.modelApi||Models).call(s,{purpose,...(modelId?{modelId}:{}),role:S.role(s,ctx.roleId),messages:prepared,signal:ctx.signal,onUsage:ctx.onUsage,beforeRequest,validateResponse:parse});return parse(result.message);
}
function countToday(s,id,at){const tz=s.settings?.timezone||'UTC',day=T.dayKey(at,tz);return(s.moments||[]).filter(x=>x.authorId===id&&T.dayKey(x.createdAt,tz)===day).length+Object.values(s.engine?.data?.lifeMoments?.records?.[id]||{}).filter(x=>x.status==='skipped'&&T.dayKey(x.decidedAt||x.createdAt,tz)===day).length;}
function canAttachPhoto(s,roleId){
 const role=roleId?s.roles?.find(r=>r.id===roleId):null;
 return require('./selfie.cjs').canAttachMomentsPhoto(s,role);
}
function hasReadyImageModel(s){
 const ai=s.settings?.ai;
 if(!ai?.assign?.image||!ai.models.some(model=>model.id===ai.assign.image&&model.kind==='image'&&model.enabled!==false))return false;
 try{return Boolean(Models.resolve(s,'image'));}catch(error){if(error.code==='PROVIDER_UNCONFIGURED'||error.code==='PROVIDER_PROTOCOL_UNSUPPORTED')return false;throw error;}
}
async function publishManualMoment(ctx){
 const {roleId:id,signal,dataDir,clock,onUsage}=ctx,at=clock(),start=ctx.getState(),identity=identityVersion(start,id);
 const check=(s=ctx.getState())=>{
  signal.throwIfAborted();eligible(s,id);
  if(identityVersion(s,id)!==identity)S.fail('好友人设已更新，请重试',409,'MOMENT_PERSONA_CHANGED');
  return s;
 };
 const layout=momentContext(start,id,at);
 const decision=await ask(ctx,[{role:'system',content:'按角色设定发布一条公开朋友圈，结合今天日程、天气、穿搭和最近分享，避免重复或泄露私事。只返回 JSON {"skip":false,"text":"简短自然的正文"}。可加 imagePrompt 和 kind。本人入镜用 selfie，展示全身穿搭用 outfit，以便绑定三视图锁脸，纯风景用 scene，食物用 food。'}, {role:'user',content:JSON.stringify(layout)}],'chat',()=>check());
 const modelCompletedAt=clock();
 let content=publicText(decision.text),photo;
 if(decision.skip||!content)S.fail('朋友圈没有可见正文',502,'PROVIDER_RESPONSE');
 assertNoPrivateQuote(check(),id,content,ctx.readPrivateMessages);
 const ready=()=>{const s=check();if(!canAttachPhoto(s,id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');return s;};
 if(decision.imagePrompt&&canAttachPhoto(check(),id)){
  try{
   const s=ready(),role=S.role(s,id),kind=resolveMomentPhotoKind(decision,role);
   [photo]=await require('./selfie.cjs').generateRolePhoto(s,role,{prompt:publicText(decision.imagePrompt,4000),kind,count:1,at,signal,onUsage,dataDir,beforeRequest:()=>ready()});
   ready();
  }catch(error){check();if(error.name==='AbortError')throw error;photo=undefined;}
 }
 if(photo){
  try{
   const target=Models.resolveCaptionOrImageChat(ready(),{optional:true});
   if(target){
    const url=require('../../media-store.cjs').toDataUrl(dataDir,photo.image);
    const caption=await ask(ctx,[{role:'system',content:'根据实际配图润色公开正文，不编造或泄露隐私。只返回 JSON {"skip":false,"text":"正文"}。'},{role:'user',content:[{type:'text',text:content},{type:'image_url',image_url:{url}}]}],'caption',()=>ready(),target.modelId);
    ready();
    if(caption.skip)photo=undefined;
    else{const next=publicText(caption.text);if(next){assertNoPrivateQuote(ready(),id,next,ctx.readPrivateMessages);content=next;}}
   }
  }catch(error){check();if(error.name==='AbortError')throw error;photo=undefined;}
 }
 return ctx.mutate(s=>{
  check(s);
  assertNoPrivateQuote(s,id,content,ctx.readPrivateMessages);
  const image=photo&&canAttachPhoto(s,id)?photo.image:'',createdAt=clock();
  if(image){
   const selfie=s.engine.data.selfie??={};const photos=(selfie.photos??={})[id]??=[];
   photos.push({...photo,source:'life-moments'});selfie.photos[id]=photos.slice(-40);
   const actions=s.engine.data.actions??={};(actions.roleMedia??=[]).push({id:S.id(),photoId:photo.id,roleId:id,image,prompt:decision.imagePrompt,createdAt});
  }
  s.moments.push({id:S.id(),authorId:id,content,image,images:image?[image]:[],location:'',mentions:[],visibility:'all',likes:[],comments:[],createdAt});
  ctx.complete(s,content,modelCompletedAt);
 });
}
function view(s,id){S.role(s,id);const d=s.engine?.data?.lifeMoments||{};return {settings:settings(s,id),owned:ownsRole(s,id),records:Object.values(d.records?.[id]||{}).slice(-30),comments:Object.values(d.comments?.[id]||{}).slice(-30),todayCount:countToday(s,id,Date.now())};}
function memoryAllowed(s,id,record,dataDir,getRoleMessage,getMessageRole){
 const cfg=settings(s,id);
 // Older unfinished drafts have no record of which memories went into them.
 if(!Object.hasOwn(record,'memoryStamp'))return !record.decision||record.settingsVersion===hash({...cfg,useMemory:false});
 return !record.memoryStamp||cfg.useMemory&&require('./memory.cjs').readStampValid(s,id,record.memoryStamp,dataDir,getRoleMessage,getMessageRole);
}
function check(ctx,record,at){const s=ctx.getState();if(!memoryAllowed(s,ctx.roleId,record,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole))S.fail('本次发圈引用的记忆已变更',409,'MOMENT_MEMORY_CHANGED');eligible(s,ctx.roleId);const cfg=settings(s,ctx.roleId),cur=(ctx.scheduleSnapshot||snapshot)(s,ctx.roleId,at);if(!cfg.enabled||!cur||cur.generating||cur.phone==='offline'||cur.version!==record.version||record.identityVersion!==identityVersion(s,ctx.roleId)||record.settingsVersion!==hash(cfg)||at>=record.expiresAt||countToday(s,ctx.roleId,at)>=cfg.dailyMax)S.fail('朋友圈机会已失效或当前不允许分享',409,'MOMENT_STALE');return cur;}
async function share(ctx){
 const at=ctx.now??Date.now(),s=(ctx.getMetadata||ctx.getState)(),id=ctx.roleId,cfg=settings(s,id);eligible(s,id);if(!cfg.enabled||!cfg.dailyMax)return {status:'disabled'};
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at),opp=pickOpportunity(cur,at);if(!opp)return {status:'no-opportunity'};
 if(countToday(s,id,at)>=cfg.dailyMax)return {status:'daily-limit'};
 const key=hash({day:cur.day,start:opp.slot.startAt,end:opp.slot.endAt,activity:opp.slot.activity});
 let record=s.engine?.data?.lifeMoments?.records?.[id]?.[key];
 if(record&&['published','skipped','cancelled'].includes(record.status))return {status:record.status,record};
 if(!record){record={key,version:cur.version,identityVersion:identityVersion(s,id),settingsVersion:hash(settings(s,id)),kind:opp.kind,activity:opp.slot.activity,scene:opp.slot.scene,mood:cur.mood,status:'pending',stage:'decision',attempts:0,createdAt:at,expiresAt:opp.expiresAt};ctx.mutate(st=>{(data(st).records[id]??={})[key]=record;});}
 const update=values=>ctx.mutate(st=>Object.assign(data(st).records[id][key],values));
 const checkCurrent=()=>check(ctx,record,ctx.clock?.()??at);
 try{
  if(!memoryAllowed(ctx.getState(),id,record,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole))S.fail('本次发圈引用的记忆已变更',409,'MOMENT_MEMORY_CHANGED');
  if(record.attempts>=3||record.retryAt>at)return {status:record.status,record};
  check(ctx,record,at);update({attempts:record.attempts+1,status:'running',error:''});
  if(!record.decision){
   const live=ctx.getState(),roleObj=S.role(live,id),photoAllowed=canAttachPhoto(live,id);
   const photoFields=photoAllowed?'，可以附加 imagePrompt 和 kind（本人出镜/自拍必须填 selfie，展示全身穿搭必须填 outfit，以便自动绑定三视图锁脸；仅纯风景或静物不含人脸时填 scene，食物填 food）':'，本次只发文字';
   const {optional,memoryStamp}=context(live,id,cfg,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole);
   update({memoryStamp});record=ctx.getState().engine.data.lifeMoments.records[id][key];
   const decision=await ask(ctx,[{role:'system',content:'你是角色本人，自主判断是否在公开朋友圈分享此刻生活。可以skip，不为完成任务硬发。严格区分公开朋友圈与私聊：不要对着“你”隔空私聊对话或延续刚聊完的私聊话题，不要按聊天气泡一句一换行，绝不要使用 [轻笑]、[耳语]、[叹气] 等语音或动作标签，不暴露隐私或用户私事。只返回JSON {"skip":boolean,"text":"简短自然朋友圈正文"}'+photoFields+'。'}, {role:'user',content:JSON.stringify({persona:boundPersona(live,id),...momentContext(live,id,at,cur),activity:record.activity,scene:record.scene,mood:record.mood,...(photoAllowed&&roleObj.faceReferences?.length?{hasFaceReferences:true}:{}),optional})}],'chat',checkCurrent);
   check(ctx,record,ctx.clock?.()??at);
   if(decision.skip){update({status:'skipped',stage:'done',decidedAt:ctx.clock?.()??at});return {status:'skipped'};}
   decision.text=publicText(decision.text);
   assertNoPrivateQuote(ctx.getState(),id,decision.text,ctx.readPrivateMessages);
   if(!decision.text)S.fail('朋友圈没有可见正文',502,'PROVIDER_RESPONSE');
   if(!canAttachPhoto(ctx.getState(),id))delete decision.imagePrompt;
   if(decision.imagePrompt)publicText(decision.imagePrompt,4000);
   update({decision,stage:decision.imagePrompt?'image':'publish'});
  }
  record=ctx.getState().engine.data.lifeMoments.records[id][key];
  if(record.decision.imagePrompt&&!record.image&&canAttachPhoto(ctx.getState(),id)){
   check(ctx,record,ctx.clock?.()??at);
   const roleForPhoto=S.role(ctx.getState(),id);
   const kind=resolveMomentPhotoKind(record.decision,roleForPhoto);
   try{
    const [generated]=await(ctx.generateRolePhoto||require('./selfie.cjs').generateRolePhoto)(ctx.getState(),roleForPhoto,{prompt:record.decision.imagePrompt,kind,count:1,at,signal:ctx.signal,onUsage:ctx.onUsage,dataDir:ctx.dataDir,beforeRequest:()=>{checkCurrent();if(!canAttachPhoto(ctx.getState(),id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');}});
    check(ctx,record,ctx.clock?.()??at);
    if(canAttachPhoto(ctx.getState(),id)){
     const {image,...details}=generated,photoId=details.id||'p-'+S.id().slice(0,10);
     update({image,photoId,pendingPhoto:{...details,id:photoId,createdAt:details.createdAt||at,source:'life-moments'},stage:'caption'});
    }
   }catch(error){if(error.name==='AbortError'||canAttachPhoto(ctx.getState(),id))throw error;}
  }
  record=ctx.getState().engine.data.lifeMoments.records[id][key];
  if(record.image&&!record.caption&&canAttachPhoto(ctx.getState(),id)){
   check(ctx,record,ctx.clock?.()??at);
   try{
    const target=Models.resolveCaptionOrImageChat(ctx.getState(),{optional:true});
    if(target){
     const url=require('../../media-store.cjs').toDataUrl(ctx.dataDir,record.image);
     const cap=await ask(ctx,[{role:'system',content:'看实际配图，以角色本人视角写自然公开朋友圈正文，不编造图片里没有的内容，不对着“你”私聊喊话，不使用 [轻笑]/[耳语] 等语音标签，不泄露私事。允许skip。JSON {"skip":boolean,"text":"正文"}。'},{role:'user',content:[{type:'text',text:JSON.stringify({persona:boundPersona(ctx.getState(),id),activity:record.activity,mood:record.mood,draft:record.decision.text})},{type:'image_url',image_url:{url}}]}],'caption',()=>{checkCurrent();if(!canAttachPhoto(ctx.getState(),id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');},target.modelId);
     checkCurrent();
     if(canAttachPhoto(ctx.getState(),id)){
      if(cap.skip){update({status:'skipped',stage:'done',decidedAt:ctx.clock?.()??at,pendingPhoto:null,image:''});return {status:'skipped'};}
      update({caption:publicText(cap.text),stage:'publish'});
     }
    }
   }catch(error){if(error.name==='AbortError'||(!['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED'].includes(error.code)&&canAttachPhoto(ctx.getState(),id)))throw error;}
  }
  record=ctx.getState().engine.data.lifeMoments.records[id][key];check(ctx,record,ctx.clock?.()??at);
  const publish=async(mediaId)=>{
   const atomicCtx={...ctx,mutate:fn=>ctx.mutate(st=>{
    check({...ctx,getState:()=>st},record,ctx.clock?.()??at);
    if(mediaId){
     if(!canAttachPhoto(st,id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');
     if(record.pendingPhoto){
      const selfie=st.engine.data.selfie??={};const photos=(selfie.photos??={})[id]??=[];
      photos.push({...record.pendingPhoto,image:record.image});selfie.photos[id]=photos.slice(-40);
     }
     if(!record.mediaId){
      const actions=st.engine.data.actions??={};(actions.roleMedia??=[]).push({id:mediaId,photoId:record.photoId,roleId:id,image:record.image,prompt:record.decision.imagePrompt,createdAt:record.pendingPhoto?.createdAt??at});
     }
    }
    const value=fn(st),saved=data(st).records[id][key];
    delete saved.pendingPhoto;
    if(mediaId)saved.mediaId=mediaId;else{delete saved.image;delete saved.caption;}
    const publishedAt=st.moments.find(m=>m.id===value.momentId)?.createdAt??ctx.clock?.()??at;
    Object.assign(saved,{status:'published',stage:'done',momentId:value.momentId,publishedAt});
    return value;
   })};
   return (ctx.executeAction||require('../actions.cjs').execute)('post_moment',{text:publicText(mediaId?record.caption||record.decision.text:record.decision.text),images:mediaId?[mediaId]:[],visibility:'all'},atomicCtx);
  };
  let result;
  try{result=await publish(record.image&&canAttachPhoto(ctx.getState(),id)?(record.mediaId||S.id()):null);}
  catch(error){if(error.code!=='MOMENT_PHOTO_DISABLED')throw error;result=await publish(null);}
  return {status:'published',...result};
 }catch(error){
  if(error.code==='MOMENT_MEMORY_CHANGED'||!memoryAllowed(ctx.getState(),id,record,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole)){
   ctx.mutate(st=>{
    const draft=data(st).records[id][key];
    // Older releases already showed some drafts in the album. Their IDs keep those photos linked.
    if(!draft.mediaId)delete draft.photoId;
    for(const field of ['decision','caption','image','pendingPhoto','memoryStamp','retryAt'])delete draft[field];
    Object.assign(draft,{stage:'done',status:'cancelled',error:'本次发圈引用的记忆已变更'});
   });
   return {status:'cancelled'};
  }
  update({status:error.code==='MOMENT_STALE'?'cancelled':'failed',error:String(error.message).slice(0,500),retryAt:at+5*60000});throw error;
 }
}
async function respondComments(ctx){
 const at=ctx.now??Date.now(),s=(ctx.getMetadata||ctx.getState)(),id=ctx.roleId,cfg=settings(s,id);if(!cfg.enabled)return;eligible(s,id);
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at);if(!cur||cur.generating||cur.phone!=='free')return;
 const personaVersion=identityVersion(s,id),idleKey=hash({day:cur.day,slot:cur.currentSlot}),round=s.engine?.data?.lifeMoments?.idleRounds?.[id];if(round?.key===idleKey&&round.count>=2)return;
 const targets=(s.moments||[]).filter(m=>m.authorId===id&&MomentVisibility.allows(m.visibility,'me'));
 for(const m of targets){for(const c of m.comments||[]){if(c.authorId!=='me'||s.engine?.data?.lifeMoments?.comments?.[id]?.[c.id])continue;
  ctx.mutate(st=>{(data(st).comments[id]??={})[c.id]={status:'running',at};const r=data(st).idleRounds[id];data(st).idleRounds[id]={key:idleKey,count:(r?.key===idleKey?r.count:0)+1};});
  try{const reply=await ask(ctx,[{role:'system',content:'自主判断是否回复用户在你朋友圈下的评论。不要强行回复，不发私聊，不泄露私事。只返回JSON {"skip":boolean,"text":"简短回复"}。'},{role:'user',content:JSON.stringify({post:publicText(m.content),comment:publicText(c.content),persona:boundPersona(s,id)})}]);
   if(!reply.skip){const live=ctx.getState(),current=(ctx.scheduleSnapshot||snapshot)(live,id,ctx.clock?.()??at);eligible(live,id);const target=live.moments.find(x=>x.id===m.id);if(!settings(live,id).enabled||identityVersion(live,id)!==personaVersion||!current||current.phone!=='free'||hash({day:current.day,slot:current.currentSlot})!==idleKey||!target?.comments.some(x=>x.id===c.id&&x.authorId==='me')||!MomentVisibility.allows(target.visibility,'me'))S.fail('评论回复机会已失效');await(ctx.executeAction||require('../actions.cjs').execute)('comment_moment',{momentId:m.id,text:publicText(reply.text)},{...ctx,momentReply:{momentId:m.id,commentId:c.id}});}
   ctx.mutate(st=>Object.assign(data(st).comments[id][c.id],{status:reply.skip?'skipped':'replied'}));
  }catch(error){ctx.mutate(st=>Object.assign(data(st).comments[id][c.id],{status:'failed',error:error.message}));throw error;}return;
 }}
}
async function runNow(ctx){ctx={...ctx,clock:ctx.clock||Date.now};const token=ctx.dataDir||ctx.getState;let roles=locks.get(token);if(!roles){roles=new Set();locks.set(token,roles);}if(roles.has(ctx.roleId))return {status:'busy'};roles.add(ctx.roleId);try{const result=await share(ctx);await respondComments(ctx);return result;}finally{roles.delete(ctx.roleId);if(!roles.size)locks.delete(token);}}
function needsBackground(ctx,s,id,at){
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at);if(!cur||cur.generating)return false;
 const cfg=settings(s,id),opp=pickOpportunity(cur,at);
 if(opp&&cfg.dailyMax&&countToday(s,id,at)<cfg.dailyMax){const key=hash({day:cur.day,start:opp.slot.startAt,end:opp.slot.endAt,activity:opp.slot.activity}),record=s.engine?.data?.lifeMoments?.records?.[id]?.[key];if(!record||!['published','skipped','cancelled'].includes(record.status)&&(record.attempts||0)<3&&!(record.retryAt>at))return true;}
 if(cur.phone!=='free')return false;
 const idleKey=hash({day:cur.day,slot:cur.currentSlot}),round=s.engine?.data?.lifeMoments?.idleRounds?.[id];if(round?.key===idleKey&&round.count>=2)return false;
 return (s.moments||[]).some(post=>post.authorId===id&&MomentVisibility.allows(post.visibility,'me')&&(post.comments||[]).some(comment=>comment.authorId==='me'&&!s.engine?.data?.lifeMoments?.comments?.[id]?.[comment.id]));
}
module.exports={id:'life-moments',data:'lifeMoments',name:'生活朋友圈',description:'根据当前生活日程自主分享和回复评论',isolated:true,settings:[],tools:[],hooks:{},defaults,ownsRole,eligible,publicText,assertNoPrivateQuote,publicWorldbook,momentContext,canAttachPhoto,hasReadyImageModel,publishManualMoment,resolveMomentPhotoKind,saveRoleSettings,view,runNow,respondComments,pickOpportunity,jobs:[{id:'life-moments-tick',async run(ctx){
 if(ctx.demoModel)return;
 let failure;
 const read=ctx.getMetadata||ctx.getState;
 for(const r of read().roles||[]){
  const s=read();
  if(!require('../registry.cjs').values(s,'actions').allowMoments)return;
  if(!Models.hasReadyChatModel(s))return;
  if(!ownsRole(s,r.id)||!settings(s,r.id).enabled||r.permissions?.blocked||r.permissions?.onlyChat||r.permissions?.hideTheirMoments||ctx.isBusy?.(r.id))continue;
  if(ctx.runBackground){
   if(!needsBackground(ctx,s,r.id,ctx.clock?.()??ctx.now))continue;
   ctx.runBackground(child=>{if(ctx.isBusy?.(r.id))return;return runNow({...ctx,...child,runBackground:undefined,getState:ctx.readChatContext?()=>ctx.readChatContext(r.id):ctx.getState,roleId:r.id,now:ctx.clock?.()??ctx.now});},{key:'life-moments:'+r.id,roleId:r.id});
   continue;
  }
  try{await runNow({...ctx,getState:ctx.readChatContext?()=>ctx.readChatContext(r.id):ctx.getState,roleId:r.id});}
  catch(error){if(error.name==='AbortError'||ctx.signal?.aborted)throw error;failure??=error;}
 }
 if(failure)throw failure;
}}]};
// Deleting a friend also removes their life-moment settings, records, comment replies and idle counters.
module.exports.removeRole=(s,id)=>{const d=s.engine?.data?.lifeMoments;if(d)for(const k of ['roles','records','comments','idleRounds'])if(d[k])delete d[k][id];};
