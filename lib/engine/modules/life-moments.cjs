// SPDX-License-Identifier: AGPL-3.0-only
// Adapted behavior: astrbot_plugin_life v1.4.4 (43003a97), qzone/core.
// Moment trigger behavior adapted from chouoi344/astrbot_plugin_life.
// New Node implementation, 2026-11-17: local moments/media; no QQ login or protocol.
'use strict';
const {checkAbort}=require('../../../public/network-request.js');
const crypto=require('node:crypto');
const S=require('../../state.cjs'),T=require('../time.cjs'),Models=require('../models.cjs');
const {visibleText}=require('../response.cjs');
const History=require('../summary-history.cjs');
const MomentVisibility=require('../../../public/moment-visibility.js');
const defaults={enabled:true,mode:'schedule',dailyMax:2,useChat:true,useMemory:true};
const locks=new Map();
// Use the same public-sharing gate for model context, history and outgoing text.
const credentialAssignment=/(?:api[ _-]?key|access[ _-]?token|authorization|cookie|secret|password|passcode)\s*[:=]/i;
const confidential=/(?<!不用|无需|不必|不需要)保密|只告诉你|仅你可见|(?:秘密|私人|私聊|记住.{0,20})暗号|秘密内容|(?:不要|(?<!特)别|禁止|请勿|不许|不希望|不能)(?:对外)?(?:公开|外传|发圈|发朋友圈|告诉别人)/u;
const assignVerb=/(?:是(?!不是|什么|啥|吗|哪|谁|怎么|否)|为(?!什么|啥|何|了))/u;
const openWrap=/[“"「『【‘'(\[]/u;
const quoteWrap=/[“"「『【‘']/u;
const valueToken=/[^\s,，。;；、!?！？”"」』】’')\]）]+/u;
const privateFieldAssign=new RegExp('(?:手机号|家庭住址|详细地址|身份证号?|密码|验证码|密钥|暗号|口令|密语|暗语)\\s*(?:'+assignVerb.source+'(?:\\s*[:=])?|[:=])\\s*'+openWrap.source+'?('+valueToken.source+')','giu');
const privateBracketSecret=new RegExp('(?:密码|验证码|密钥|暗号|口令|密语|暗语)\\s*'+quoteWrap.source+'\\s*('+valueToken.source+')','giu');
const privateStructuredCode=/(?:密码|验证码|密钥|口令)(?:\s+((?=[A-Za-z0-9._@!#$%^&*+\-~￥]*[A-Za-z0-9])[A-Za-z0-9._@!#$%^&*+\-~￥]{3,})|((?=[A-Za-z0-9._@!#$%^&*+\-~￥]*[A-Za-z0-9])(?:[A-Za-z0-9@#￥$%^&*_+\-~]|!(?=[A-Za-z0-9._@!#$%^&*+\-~￥]*[A-Za-z])(?=[A-Za-z0-9._@!#$%^&*+\-~￥]*\d))[A-Za-z0-9._@!#$%^&*+\-~￥]{3,}))/gu;
const privateSpacedAddress=/(?:家庭住址|详细地址)\s+([^\s,，。;；、!?！？]*?(?:省|市|区|县|镇|乡|村|路|街|巷|弄|大道|栋|幢|座|单元|室|号|\d)[^\s,，。;；、!?！？]*)/gu;
// Require the assignment sign in English. "Cookie 配方" isn't a credential.
const privateEnglishCredential=new RegExp(credentialAssignment.source+'\\s*(?:Bearer\\s+)?'+openWrap.source+'?('+valueToken.source+')','giu');
const labelledPatterns=[privateFieldAssign,privateBracketSecret,privateStructuredCode,privateSpacedAddress,privateEnglishCredential];
const privacyText=value=>String(value??'').normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu,'');
function containsPrivateData(value){
 const text=privacyText(value);
 for(const pattern of labelledPatterns){pattern.lastIndex=0;if(pattern.test(text))return true;}
 if(credentialAssignment.test(text))return true;
 // A phone or ID number can be grouped with spaces or dashes. Keep short
 // dates and times distinct from long account/identity numbers.
 if(/\d/.test(text)&&/(?:(?<!\d)1[3-9]\d{9}(?!\d)|\d{15}|\+\d{10})/.test(text.replace(/[\s()\-‐‑–—]/gu,'')))return true;
 // Test only the character adjacent to @. A long username needs no rescanning.
 return /https?:\/\//i.test(text)||/[\w.+-]@[\w.-]+\.[a-z]{2}/i.test(text);
}
function assertPublicData(text){
 if(containsPrivateData(text))S.fail('公开分享包含隐私内容',422,'MOMENT_PRIVATE_QUOTE');
}
function data(s){s.engine??={};s.engine.data??={};const d=s.engine.data.lifeMoments??={};d.roles??={};d.records??={};d.comments??={};d.userPosts??={};d.idleRounds??={};return d;}
function settings(s,id){const role=S.role(s,id);return {...defaults,enabled:role.momentsAutoEnabled??defaults.enabled,...s.engine?.data?.lifeMoments?.roles?.[id]};}
function ownsRole(s,id){return s.roles.some(role=>role.id===id&&!role.deleted);}
function saveRoleSettings(s,id,values){S.role(s,id);if(!S.obj(values)||Object.keys(values).some(k=>!Object.hasOwn(defaults,k)))S.fail('朋友圈参数无效');const next={...settings(s,id),...values};for(const k of ['enabled','useChat','useMemory'])if(typeof next[k]!=='boolean')S.fail('朋友圈开关须为布尔值');S.enumOf(next.mode,['schedule','custom']);if(!Number.isSafeInteger(next.dailyMax)||next.dailyMax<0)S.fail('每天分享上限须为非负整数');data(s).roles[id]=next;return next;}
function hash(v){return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0,20);}
function boundPersona(s,id){const r=S.role(s,id);return S.rolePrompt(s,r)||r.name;}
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
function opportunityKey(s,id,cur,{slot}){
 // An edit can shorten the current activity or split it into adjacent
 // segments. Use its original start, leaving the plan version check intact.
 const {day}=cur,{activity}=slot;
 let start=slot.startAt;
 if(Number.isFinite(start)){
  const slots=s.engine.data.schedule?.days?.[id]?.slots||cur.slots||[cur.previousSlot];
  for(let i=slots.length-1;i>=0;i--){
   const prev=slots[i];
   if(prev?.endAt===start&&prev.activity===activity)start=prev.startAt;
  }
 }
 const key=hash({day,start,activity}),rows=s.engine.data.lifeMoments?.records?.[id];
 if(!rows||rows[key])return key;
 // Before this change the key included the end, recoverable from the draft's expiry.
 for(const row of Object.values(rows)){
  if(row.activity!==activity||row.createdAt<start)continue;
  const end=row.expiresAt-(row.kind==='activity-ended'?15*60000:0);
  if(row.key===hash({day,start,end,activity}))return row.key;
 }
 return key;
}
function parse(raw,allowPhoto){
 // Parse a complete decision before projecting its fields. An unfinished
 // thought inside "text" must not consume the closing JSON delimiters.
 const source=typeof raw==='string'?raw:raw?.content;
 const cleaned=typeof source==='string'&&/^\s*\{[\s\S]*\}\s*$/.test(source)&&/"skip"\s*:/.test(source)?source:visibleText(raw).trim();
 const start=cleaned.indexOf('{'),end=cleaned.lastIndexOf('}');
 let p;
 try{p=JSON.parse(start>=0&&end>start?cleaned.slice(start,end+1):cleaned);}
 catch{S.fail('朋友圈模型返回须为JSON',502,'PROVIDER_RESPONSE');}
 if(!S.obj(p)||typeof p.skip!=='boolean')S.fail('朋友圈模型缺少skip判断',502,'PROVIDER_RESPONSE');
 if(p.skip)return {skip:true};
 if(typeof p.text!=='string'||allowPhoto&&p.imagePrompt!==undefined&&typeof p.imagePrompt!=='string')S.fail('朋友圈模型正文或图片描述无效',502,'PROVIDER_RESPONSE');
 const text=require('../response.cjs').dialogueText(require('./voice.cjs').displayText(p.text)),imagePrompt=allowPhoto&&visibleText(p.imagePrompt);
 if(!text)throw Object.assign(new Error('朋友圈没有可见正文，本次未发布，请手动重试。'),{status:502,code:'PROVIDER_RESPONSE',manualRetry:true});
 const decision={skip:false,text};
 if(imagePrompt)decision.imagePrompt=imagePrompt;
 if(['scene','selfie','food','outfit'].includes(p.kind))decision.kind=p.kind;
 return decision;
}
function resolveMomentPhotoKind(decision){
 return ['scene','selfie','food','outfit'].includes(decision?.kind)?decision.kind:'scene';
}
function publicText(value,max=2000){
 const {displayText,stripMediaMarkers}=require('./voice.cjs');
 const text=displayText(stripMediaMarkers(String(value||''))).replace(/\r\n/g,'\n').trim();
 // Never publish a clipped post or comment. A short preview is intentionally bounded.
 if((max===10000||max===2000)&&text.length>max)throw Object.assign(new Error('公开内容过长，本次未发布，请手动重试。'),{status:502,code:'PROVIDER_RESPONSE',manualRetry:true});
 assertPublicData(text);
 return text.slice(0,max);
}
// Ordinary dialogue and memories may be shared in character. Only compare
// retracted/confidential passages and sensitive values, never everyday wording.
function assertNoPrivateQuote(state,roleId,text,readPrivateMessages,dataDir){
 const {stripVoiceTags,stripMediaMarkers}=require('./voice.cjs');
 const visible=value=>privacyText(stripVoiceTags(stripMediaMarkers(String(value||''))));
 const normalize=value=>value.replace(/[\s\p{P}\p{S}]/gu,'');
 const published=(Array.isArray(text)?text:[text]).map(visible).filter(Boolean);
 if(!published.length)return;
 for(const value of published)assertPublicData(value);
 const reject=()=>S.fail('公开内容含有受保护的私聊原话或敏感信息',422,'MOMENT_PRIVATE_QUOTE');
 const privateMessages=readPrivateMessages?readPrivateMessages(roleId):state.messages;
 if(!Array.isArray(privateMessages))S.fail('无法核对近期私聊，请稍后重试',503,'MOMENT_HISTORY_UNAVAILABLE');
 const rows=privateMessages.filter(m=>m.roleId===roleId&&(['user','assistant'].includes(m.sender)&&['text','voice'].includes(m.type)||History.isRecalled(m))).slice(-500);
 const sources=[];
 function protect(value,recalled=false){
  if(!value)return;
  const marked=confidential.exec(value);
  if(recalled||marked)sources.push(value);
  if(marked){
   // Preserve a short secret even if the public sentence omits "请保密".
   const rest=normalize(visible(value.slice(marked.index+marked[0].length)));
   if(rest.length>=2&&rest.length<6)sources.push(rest);
  }
  // A caption can omit “密码是” and still expose the password. Isolate the
  // complete value instead of fuzzy matching parts of it or the whole row.
  const normalized=privacyText(value);
  for(const pattern of labelledPatterns){
   for(const match of normalized.matchAll(pattern)){
    const secretValue=match[1]||match[2]||'';
    if(secretValue.length>=2&&published.some(part=>part.includes(secretValue)))reject();
   }
  }
 }
 for(const row of rows){
  const recalled=History.isRecalled(row);
  protect(row.content,recalled);protect(row.meta?.transcript,recalled);protect(row.meta?.recalledText,true);
 }
 for(const value of require('../memory-store.cjs').cardContents(dataDir,state,roleId))protect(value);
 if(!sources.length)return;
 const protectedText=sources.map(value=>normalize(visible(value)));
 for(const part of published)checkProtectedText(normalize(part),protectedText,reject);
}
function checkProtectedText(plain,sources,reject){
 // Keep the existing short-quote and lightly edited quote checks only for
 // protected sources. No general word matching or greeting exceptions.
 const publicChars=[...plain];
 if(publicChars.length<2)return;
 const fragments=new Set();
 for(let i=0;i+3<=publicChars.length;i++){
  for(let d=3;d<=6&&i+d+3<=publicChars.length;d++){
   const key=publicChars.slice(i,i+3).join('')+'|'+publicChars.slice(i+d,i+d+3).join('');
   fragments.add(key);
  }
 }
 for(const original of sources){
  const chars=[...original];
  if(chars.length>=2&&chars.length<6&&plain.includes(original)||publicChars.length>=3&&original.includes(plain))reject();
  for(let i=0;i+6<=chars.length;i++){
   const prefix=chars.slice(i,i+3).join('')+'|';
   for(let j=i+3;j<=i+6&&j+3<=chars.length;j++){
    if(fragments.has(prefix+chars.slice(j,j+3).join('')))reject();
   }
  }
 }
}
const isSourcedMemory=card=>card?.origin==='auto'&&card.sourceMessageIds?.length>0;
function checkSharing(ctx,state,...values){
 assertNoPrivateQuote(state,ctx.roleId,values,ctx.readPrivateMessages,ctx.dataDir);
}
function assertHistory(s,id,revision){
 if(History.revision(s,id)!==revision)S.fail('聊天记录已变更，本次分享已取消',409,'MOMENT_HISTORY_CHANGED');
}
function context(s,id,cfg,dataDir,getRoleMessage,getMessageRole){
 const out={};
 const {displayText}=require('./voice.cjs');
 const redact=require('./memory.cjs').forgottenRedactor(s,id,dataDir);
 const sources=[];
 if(cfg.useChat){
  out.chat=[];
  for(const row of s.messages.filter(x=>x.roleId===id&&x.type==='text'&&['user','assistant'].includes(x.sender)&&!History.isRecalled(x)&&!History.containsForgotten(x.content,redact,x.sender)&&!containsPrivateData(x.content)&&!confidential.test(x.content)).slice(-6)){
   const text=(row.sender==='assistant'?visibleText(displayText(row.content,{source:row.type})):String(row.content||'')).trim().slice(0,350);
   if(!text||containsPrivateData(text)||confidential.test(text))continue;
   out.chat.push({speaker:row.sender,text});
   sources.push([row.id,hash([row.sender,row.content])]);
  }
 }
 const memory=require('./memory.cjs');
 const cards=cfg.useMemory?memory.selectForPrompt(s,id,'公开日常分享',{dataDir,limitOverride:4}).filter(x=>isSourcedMemory(x)&&memory.validSources(x,s,id,getRoleMessage,getMessageRole)&&!containsPrivateData(x.content)&&!confidential.test(x.content)):[];
 if(cfg.useMemory)out.memory=cards.map(x=>x.content.trim().slice(0,350));
 return {optional:out,memoryStamp:cards.length?memory.createReadStamp(s,id,cards):null,chatStamp:{revision:History.revision(s,id),forgotten:s.engine.data.memory?.forgetRevisions?.[id]||0,sources}};
}
function momentContext(s,id,at,cur=require('./schedule.cjs').currentState(s,id,at)){
 const recentOwn=(s.moments||[]).filter(m=>m.authorId===id&&m.content&&!containsPrivateData(m.content)).slice(-6).map(m=>publicText(visibleText(require('./voice.cjs').displayText(m.content)),120)).filter(Boolean);
 if(!cur)return {recentOwn};
 return {activity:cur.activity,scene:cur.scene,mood:cur.mood,outfit:cur.outfit,weather:require('../schedule-core.cjs').promptWeather(cur.weather),weatherInfo:require('../schedule-weather.cjs').context(cur.weather),
  changes:(cur.changes||[]).map(change=>change.description?.trim()).filter(Boolean).slice(-3),
  surprises:(cur.surprises||[]).filter(point=>point.triggered===true).map(point=>(point.description||point.text)?.trim()).filter(Boolean),recentOwn};
}
async function ask(ctx,messages,purpose='chat',beforeRequest,modelId,allowPhoto=true){
 beforeRequest?.();const s=ctx.getState();
 const worldbook=publicWorldbook(s,ctx.roleId);
 const prepared=messages.map((message,index)=>index?message:{...message,content:'# 角色设定\n'+boundPersona(s,ctx.roleId)+(worldbook?'\n\n'+worldbook:'')+'\n\n# 本次公开分享任务\n语气、篇幅、排版和动作描写按角色设定。是否提及日常聊天和共同记忆由你按人设决定。尊重保密要求，不公开联系方式、证件、密码等敏感信息。\n'+message.content});
 const validateResponse=raw=>parse(raw,allowPhoto);
 const redact=require('./memory.cjs').forgottenRedactor(s,ctx.roleId,ctx.dataDir);
 // The user envelope is assembled here, and can contain both sides of the
 // chat. Recheck the decoded strings, not the JSON syntax around each owner.
 function hidden(text){
  let data;
  try{data=JSON.parse(text);}catch{return redact(text,'assistant')!==text;}
  const chat=data?.optional?.chat;
  if(Array.isArray(chat)){
   if(chat.some(row=>History.containsForgotten(row.text,redact,row.speaker)))return true;
   delete data.optional.chat;
  }
  if(typeof data?.comment==='string'){
   if(History.containsForgotten(data.comment,redact,'user'))return true;
   delete data.comment;
  }
  return History.containsForgotten(data,redact,'assistant');
 }
 for(const message of prepared){
  const texts=Array.isArray(message.content)?message.content.filter(p=>p.type==='text').map(p=>p.text):[message.content];
  if(texts.some(hidden))S.fail('分享背景含有已遗忘内容',409,'MOMENT_MEMORY_CHANGED');
 }
 const result=await(ctx.modelApi||Models).call(s,{getState:ctx.getState,purpose,usagePurpose:purpose==='chat'?'moment':purpose,stopOnDraft:true,...(modelId?{modelId}:{}),role:S.role(s,ctx.roleId),messages:prepared,signal:ctx.signal,onUsage:ctx.onUsage,beforeRequest,validateResponse});
 if(result.truncated)throw Object.assign(new Error('朋友圈内容未写完，本次未发布，请手动重试。'),{status:502,code:'PROVIDER_RESPONSE',manualRetry:true});
 return result.parsed??validateResponse(result.message);
}
function countToday(s,id,at){
 const tz=s.settings?.timezone||T.DEFAULT_ZONE,day=T.dayKey(at,tz);
 return (s.moments||[]).filter(x=>x.authorId===id&&T.dayKey(x.createdAt,tz)===day).length;
}
// A skip or failed decision costs one check, never one post. Resuming a saved draft needs no new decision.
function decisionBudget(s,id,at,dailyMax){
 const day=T.dayKey(at,s.settings?.timezone||T.DEFAULT_ZONE),saved=s.engine?.data?.lifeMoments?.decisions?.[id];
 const count=saved?.day===day?saved.count:0;
 return {day,count,exhausted:count>=Math.min(60,dailyMax*3)};
}
function canAttachPhoto(s,roleId){
 const role=roleId?s.roles?.find(r=>r.id===roleId):null;
 return require('./selfie.cjs').canAttachMomentsPhoto(s,role);
}
const hasReadyImageModel=s=>Models.hasReadyImageModel(s);
function canGeneratePhoto(s,id){return canAttachPhoto(s,id)&&hasReadyImageModel(s);}
// Automatic sharing can cross midnight and can gain or lose a picture.
const repeatWindow=24*60*60*1000;
function postTextKey(text){
 const value=String(text||'').normalize('NFKC');
 // Preserve punctuation inside numbers (3.14 vs 314), plus emoji and symbols.
 return value.replace(/[\s\u200b\ufeff。！？、…!?;"'“”‘’「」]/gu,'')
  .replace(/(?<!\d)[.,:]|[.,:](?!\d)/gu,'')||value.trim();
}
const postGraphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});
// Match a whole emoji, including a joined family or skin tone. Flags and
// numeric keycaps can carry the actual information in the post.
const decorativeEmoji=/^(?=\p{Extended_Pictographic})\p{RGI_Emoji}\uFE0F?$/v;
function automaticTextParts(text){
 const key=postTextKey(text);
 if(!/\p{Extended_Pictographic}/u.test(key))return [key,''];
 let end=0,letters=0;
 for(const {segment,index} of postGraphemes.segment(key)){
  if(decorativeEmoji.test(segment))continue;
  end=index+segment.length;
  if(/\p{L}/u.test(segment))letters++;
 }
 // In a very short caption ("好", "到了") the emoji can be the message.
 return letters<3?[key,'']:[key.slice(0,end),key.slice(end).replace(/\uFE0F/gu,'')];
}
function recentSameText(s,id,text,at){
 const [body,tail]=automaticTextParts(text);
 return body&&s.moments.findLast(m=>{
  if(m.authorId!==id||!(m.createdAt>at-repeatWindow&&m.createdAt<=at))return false;
  const [prior,priorTail]=automaticTextParts(m.content);
  // Adding or removing a decoration is different from changing 😊 to 😭.
  return body===prior&&(!tail||!priorTail||tail===priorTail);
 });
}
function publishPost(s,id,content,images,createdAt,opportunityKey,{reuse=false,fromChat=false}={}){
 // Recheck the final caption in the write transaction, including after recovery.
 const duplicate=opportunityKey&&recentSameText(s,id,content,createdAt);
 if(duplicate)return {momentId:duplicate.id,duplicate:true};
 // Stored image URLs are content-addressed. Media IDs can differ for the
 // very same photo. For live text posts the execution journal owns retries.
 const tz=s.settings?.timezone||T.DEFAULT_ZONE;
 const day=!images.length&&T.dayKey(createdAt,tz);
 const previous=s.moments.findLast(m=>m.authorId===id&&(images.length
  ?(!reuse||m.content===content)&&images.some(image=>image===m.image||m.images?.includes(image))
  :(opportunityKey||m.opportunityKey&&!fromChat)&&!m.image&&!m.images?.length&&m.content===content&&T.dayKey(m.createdAt,tz)===day));
 if(previous)return {momentId:previous.id,duplicate:true};
 const post={id:S.id(),authorId:id,content,image:images[0]||'',images,location:'',mentions:[],visibility:'all',likes:[],comments:[],createdAt};
 if(opportunityKey)post.opportunityKey=opportunityKey;
 s.moments.push(post);
 return {momentId:post.id};
}
async function publishManualMoment(ctx){
 const {roleId:id,signal,dataDir,clock,onUsage}=ctx,at=clock(),start=ctx.getState(),identity=identityVersion(start,id);
 const revision=History.revision(start,id);
 const check=(s=ctx.getState())=>{
  checkAbort(signal);eligible(s,id);
  assertHistory(s,id,revision);
  if(identityVersion(s,id)!==identity)S.fail('好友人设已更新，请重试',409,'MOMENT_PERSONA_CHANGED');
  return s;
 };
 const layout=momentContext(start,id,at),allowPhoto=canGeneratePhoto(start,id);
 const photoHint=allowPhoto?'可加 imagePrompt 和 kind。本人入镜用 selfie，展示全身穿搭用 outfit，以便绑定脸部参考图锁脸，纯风景用 scene，食物用 food。':'本次只发文字。';
 const decision=await ask(ctx,[{role:'system',content:'按角色设定发布一条公开朋友圈，结合今天日程、天气、穿搭和最近分享，避免重复或泄露私事。只返回 JSON {"skip":false,"text":"朋友圈正文"}。'+photoHint}, {role:'user',content:JSON.stringify(layout)}],'chat',()=>check(),undefined,allowPhoto);
 const modelCompletedAt=clock();
 let content=publicText(decision.text,10000),photo;
 if(decision.skip||!content)S.fail('朋友圈没有可见正文',502,'PROVIDER_RESPONSE');
 checkSharing(ctx,check(),content);
 const ready=prompt=>{
  const s=check();if(!canAttachPhoto(s,id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');
  checkSharing(ctx,s,decision.imagePrompt,prompt||photo?.prompt);
  return s;
 };
 if(decision.imagePrompt&&canAttachPhoto(check(),id)){
  try{
   const s=ready(),role=S.role(s,id),kind=resolveMomentPhotoKind(decision);
   [photo]=await require('./selfie.cjs').generateRolePhoto(s,role,{getState:ctx.getState,prompt:publicText(decision.imagePrompt,4000),kind,count:1,at,signal,onUsage,dataDir,beforeRequest:ready});
   ready();
  }catch(error){check();if(error.code==='MOMENT_PHOTO_DISABLED'||!canAttachPhoto(ctx.getState(),id))photo=undefined;else throw error;}
 }
 return ctx.mutate(s=>{
  check(s);
  const image=photo&&canAttachPhoto(s,id)?photo.image:'',createdAt=clock();
  checkSharing(ctx,s,content,image&&decision.imagePrompt,image&&photo.prompt);
  const result=publishPost(s,id,content,image?[image]:[],createdAt);
  if(image&&!result.duplicate){
   const selfie=s.engine.data.selfie??={};const photos=(selfie.photos??={})[id]??=[];
   photos.push({...photo,source:'life-moments'});selfie.photos[id]=photos.slice(-40);
   const actions=s.engine.data.actions??={};(actions.roleMedia??=[]).push({id:S.id(),photoId:photo.id,roleId:id,publicEligible:true,image,prompt:decision.imagePrompt,createdAt});
  }
  ctx.complete(s,content,modelCompletedAt);
 });
}
function unknownPhoto(record){
 return !record.image&&record.stage==='image'&&record.status==='running'&&
  !['poll','download','saved'].includes(record.imageReceipt?.phase);
}
function stopUnknown(record){
 Object.assign(record,{status:'failed',stage:'done',error:'配图提交结果未知，未重新生成。'});
 delete record.imageReceipt;delete record.imageDetails;
}
function transient(error){
 return !error.manualRetry&&[429,502,503,504].includes(error.upstreamStatus??error.status)&&
  !['PROVIDER_EMPTY','PROVIDER_RESPONSE','PROVIDER_RESPONSE_LIMIT','MOMENT_HISTORY_UNAVAILABLE'].includes(error.code);
}
function posted(s,id,record){
 return (s.moments||[]).find(m=>m.authorId===id&&(m.id===record.momentId||
   record.key&&m.opportunityKey===record.key||
   record.decision&&m.createdAt>=record.createdAt&&m.content===(record.caption||record.decision.text)&&
   (record.image?m.image===record.image&&!(m.images?.length>1):!m.image&&!m.images?.length)));
}
function replied(post,roleId,commentId){
 return post.comments?.find(reply=>reply.authorId===roleId&&reply.replyTo===commentId);
}
function retryableComment(record,at){
 return !record||record.status==='pending'&&(record.attempts||0)<3&&!(record.retryAt>at);
}
function hasInterruptedPhoto(s){
 if(Object.values(s.engine?.data?.lifeMoments?.comments||{}).some(rows=>Object.values(rows).some(r=>r?.status==='running')))return true;
 return Object.values(s.engine?.data?.lifeMoments?.records||{}).some(records=>
  Object.values(records||{}).some(record=>S.obj(record)&&record.status==='running'));
}
function recover(s,{imported=false}={}){
 for(const [id,rows] of Object.entries(s.engine?.data?.lifeMoments?.comments||{})){
  for(const [commentId,row] of Object.entries(rows)){
   if(row?.status!=='running')continue;
   const post=s.moments.find(m=>m.authorId===id&&replied(m,id,commentId));
   row.status=post?'replied':!imported&&(row.attempts||0)<3?'pending':'cancelled';
  }
 }
 for(const [id,rows] of Object.entries(s.engine?.data?.lifeMoments?.userPosts||{})){
  for(const [postId,row] of Object.entries(rows||{})){
   if(row?.status!=='running')continue;
   const post=s.moments.find(m=>m.id===postId);
   const acted=post&&(post.likes?.includes(id)||post.comments?.some(c=>c.authorId===id));
   row.status=acted?'done':!imported&&(row.attempts||0)<3?'pending':'cancelled';
  }
 }
 for(const [id,records] of Object.entries(s.engine?.data?.lifeMoments?.records||{})){
  for(const record of Object.values(records||{})){
   if(!S.obj(record))continue;
   if(imported){delete record.imageReceipt;delete record.imageDetails;}
   if(record.status!=='running')continue;
   const existing=posted(s,id,record);
   if(existing)Object.assign(record,{status:'published',stage:'done',momentId:existing.id,publishedAt:existing.createdAt});
   else if(unknownPhoto(record))stopUnknown(record);
   else if(imported||record.attempts>=3)record.status='cancelled';
   else record.status='pending';
  }
 }
}
function view(s,id){S.role(s,id);const d=s.engine?.data?.lifeMoments||{};return {settings:settings(s,id),owned:ownsRole(s,id),records:Object.values(d.records?.[id]||{}).slice(-30).map(({imageReceipt,imageDetails,...row})=>row),comments:Object.values(d.comments?.[id]||{}).slice(-30),todayCount:countToday(s,id,Date.now())};}
function memoryAllowed(s,id,record,dataDir,getRoleMessage,getMessageRole){
 if(record.status==='cancelled')return false;
 const cfg=settings(s,id);
 const redact=require('./memory.cjs').forgottenRedactor(s,id,dataDir);
 if(History.containsForgotten([record.decision,record.caption,record.pendingPhoto?.prompt,record.imageDetails?.prompt],redact,'assistant'))return false;
 if(record.chatStamp){
  if((record.chatStamp.forgotten||0)!==(s.engine.data.memory?.forgetRevisions?.[id]||0))return false;
  if(record.chatStamp.revision!==History.revision(s,id))return false;
  for(const [messageId,digest]of record.chatStamp.sources){
   const row=getRoleMessage?getRoleMessage(id,messageId):s.messages.find(m=>m.id===messageId&&m.roleId===id);
   if(!row||History.isRecalled(row)||hash([row.sender,row.content])!==digest)return false;
  }
 }else if(record.decision&&cfg.useChat)return false;
 // Older unfinished drafts have no record of which memories went into them.
 if(!Object.hasOwn(record,'memoryStamp'))return !record.decision||record.settingsVersion===hash({...cfg,useMemory:false});
 if(!record.memoryStamp)return true;
 const getCard=require('../memory-store.cjs').getCard;
 return cfg.useMemory&&record.memoryStamp.cards.every(([cardId])=>isSourcedMemory(getCard(dataDir,s,id,cardId)))&&
  require('./memory.cjs').readStampValid(s,id,record.memoryStamp,dataDir,getRoleMessage,getMessageRole);
}
function check(ctx,record,at){const s=ctx.getState();if(!memoryAllowed(s,ctx.roleId,record,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole))S.fail('本次发圈引用的记忆已变更',409,'MOMENT_MEMORY_CHANGED');eligible(s,ctx.roleId);const cfg=settings(s,ctx.roleId),cur=(ctx.scheduleSnapshot||snapshot)(s,ctx.roleId,at);if(!cfg.enabled||!cur||cur.generating||cur.phone==='offline'||cur.version!==record.version||record.identityVersion!==identityVersion(s,ctx.roleId)||record.settingsVersion!==hash(cfg)||at>=record.expiresAt||countToday(s,ctx.roleId,at)>=cfg.dailyMax)S.fail('朋友圈机会已失效或当前不允许分享',409,'MOMENT_STALE');return cur;}
async function share(ctx){
 const at=ctx.now??Date.now(),s=(ctx.getMetadata||ctx.getState)(),id=ctx.roleId,cfg=settings(s,id);eligible(s,id);if(!cfg.enabled||!cfg.dailyMax)return {status:'disabled'};
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at),opp=pickOpportunity(cur,at);if(!opp)return {status:'no-opportunity'};
 if(countToday(s,id,at)>=cfg.dailyMax)return {status:'daily-limit'};
 const key=opportunityKey(s,id,cur,opp);
 let record=s.engine?.data?.lifeMoments?.records?.[id]?.[key];
 if(record&&['published','skipped','cancelled'].includes(record.status))return {status:record.status,record};
 const existing=posted(s,id,record||{key});
 if(existing){
  if(record)ctx.mutate(st=>Object.assign(data(st).records[id][key],{status:'published',stage:'done',momentId:existing.id,publishedAt:existing.createdAt}));
  return {status:'published',momentId:existing.id};
 }
 const budget=decisionBudget(s,id,at,cfg.dailyMax);
 if(!record?.decision&&budget.exhausted)return {status:'decision-limit'};
 if(!record){
  const slot=opp.slot,ended=opp.kind==='activity-ended';
  const outfit=require('../schedule-core.cjs').resolveSlotOutfit(slot,cur.outfits,cur.outdoorOutfit);
  const frozen=ended?{activity:slot.activity,scene:slot.scene,mood:slot.mood||'',outfit:outfit.text,outfitImage:outfit.image,
    outfitType:outfit.type,sleepProfile:cur.sleepProfile,weather:cur.weather,currentSlot:slot}:null;
  record={...(frozen?{scheduleState:structuredClone(frozen)}:{}),key,version:cur.version,identityVersion:identityVersion(s,id),settingsVersion:hash(settings(s,id)),kind:opp.kind,activity:opp.slot.activity,scene:opp.slot.scene,mood:frozen?frozen.mood:cur.mood,status:'pending',stage:'decision',attempts:0,createdAt:at,expiresAt:opp.expiresAt};
  const claimed=ctx.mutate(st=>{
   const rows=data(st).records[id]??={};
   if(rows[key]||posted(st,id,{key}))return false;
   rows[key]=record;return true;
  });
  if(claimed.value===false)return {status:'busy'};
 }
 const checkPhoto=(st,decision,photo)=>{
  checkSharing(ctx,st,decision?.imagePrompt,photo?.prompt);
 };
 const update=values=>{
  let retired;
  ctx.mutate(st=>{
   const saved=data(st).records[id][key];
   if(saved.status==='published')return;
   if(values.decision||values.pendingPhoto||values.imageReceipt){
    check({...ctx,getState:()=>st},saved,ctx.clock?.()??at);
    checkPhoto(st,values.decision||saved.decision,values.pendingPhoto||values.imageDetails);
   }
   Object.assign(saved,values);
   if(values.pendingPhoto||values.stage==='done'||values.stage==='publish'){
    retired=saved.imageReceipt;
    delete saved.imageReceipt;delete saved.imageDetails;
   }
  });
  // A failed commit must leave the last persisted checkpoint resumable.
  if(retired)require('../../image-receipt.cjs').release(ctx.dataDir,retired);
 };
 const checkCurrent=()=>{
  check(ctx,record,ctx.clock?.()??at);
  checkPhoto(ctx.getState(),record.decision,record.pendingPhoto);
 };
 try{
  if(!memoryAllowed(ctx.getState(),id,record,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole))S.fail('本次发圈引用的记忆已变更',409,'MOMENT_MEMORY_CHANGED');
  if(unknownPhoto(record)){
   ctx.mutate(st=>stopUnknown(data(st).records[id][key]));
   return {status:'failed'};
  }
  if(record.status==='failed'||record.attempts>=3||record.retryAt>at)return {status:record.status,record};
  check(ctx,record,at);update({attempts:record.attempts+1,status:'running',error:''});
  if(!record.decision){
   const live=ctx.getState(),roleObj=S.role(live,id),photoAllowed=canGeneratePhoto(live,id);
   const photoFields=photoAllowed?'，可以附加 imagePrompt 和 kind（本人出镜/自拍必须填 selfie，展示全身穿搭必须填 outfit，以便自动绑定脸部参考图锁脸；仅纯风景或静物不含人脸时填 scene，食物填 food）':'，本次只发文字';
   const {optional,memoryStamp,chatStamp}=context(live,id,cfg,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole);
   ctx.mutate(st=>{
    const d=data(st);
    (d.decisions??={})[id]={day:budget.day,count:budget.count+1};
    Object.assign(d.records[id][key],{memoryStamp,chatStamp});
   });
   record=ctx.getState().engine.data.lifeMoments.records[id][key];
   const decision=await ask(ctx,[{role:'system',content:'你是角色本人，自主判断是否在公开朋友圈分享此刻生活。看看自己最近发过的动态（recentOwn），如果只是重复同一件事，没有新的经历或感受，可以按人设选择不发（skip）。不为完成任务硬发。区分公开朋友圈与私聊，不泄露用户私事。只返回JSON {"skip":boolean,"text":"朋友圈正文"}'+photoFields+'。'}, {role:'user',content:JSON.stringify({...momentContext(live,id,at,record.scheduleState||cur),activity:record.activity,scene:record.scene,mood:record.mood,...(photoAllowed&&roleObj.faceReferences?.length?{hasFaceReferences:true}:{}),optional})}],'chat',checkCurrent,undefined,photoAllowed);
   check(ctx,record,ctx.clock?.()??at);
   if(decision.skip){update({status:'skipped',stage:'done',decidedAt:ctx.clock?.()??at});return {status:'skipped'};}
   decision.text=publicText(decision.text,10000);
   if(History.containsForgotten(decision,require('./memory.cjs').forgottenRedactor(ctx.getState(),id,ctx.dataDir),'assistant'))
    S.fail('分享内容含有已遗忘内容',409,'MOMENT_MEMORY_CHANGED');
   checkSharing(ctx,ctx.getState(),decision.text);
   if(!decision.text)S.fail('朋友圈没有可见正文',502,'PROVIDER_RESPONSE');
   if(decision.imagePrompt&&!canAttachPhoto(ctx.getState(),id))delete decision.imagePrompt;
   if(decision.imagePrompt)decision.imagePrompt=publicText(decision.imagePrompt,4000);
   update({decision,stage:decision.imagePrompt?'image':'publish'});
  }
  record=ctx.getState().engine.data.lifeMoments.records[id][key];
  // Avoid a second image request when the text alone already repeats a post.
  // Jobs with a receipt must still follow their normal recovery path.
  if(record.decision.imagePrompt&&!record.image&&!record.imageReceipt&&
     recentSameText(ctx.getState(),id,record.decision.text,ctx.clock?.()??at)){
   update({status:'skipped',stage:'done',decidedAt:ctx.clock?.()??at});
   return {status:'skipped'};
  }
  if(record.decision.imagePrompt&&!record.image&&canAttachPhoto(ctx.getState(),id)){
   check(ctx,record,ctx.clock?.()??at);
   const roleForPhoto=S.role(ctx.getState(),id);
   const kind=resolveMomentPhotoKind(record.decision);
   try{
    checkCurrent();
    const receipts=require('../../image-receipt.cjs'),state=ctx.getState(),config=Models.resolve(state,'image');
    let receipt=record.imageReceipt;
    // Persist each transition before the next network operation. A recovered
    // opportunity can only collect its existing result, never submit a POST.
    const checkpoint=(step,imageDetails)=>{
     const next=receipts.remember(ctx.dataDir,config,step);
     try{update({imageReceipt:next,...(imageDetails&&{imageDetails})});}
     catch(error){receipts.release(ctx.dataDir,next);throw error;}
     receipts.release(ctx.dataDir,receipt);receipt=next;
    };
    let generated;
    if(receipt){
     checkPhoto(state,record.decision,record.imageDetails);
     const original=await receipts.resume(state,receipt,{signal:ctx.signal,dataDir:ctx.dataDir,checkpoint});
     generated={...record.imageDetails,...original};
    }else{
     [generated]=await(ctx.generateRolePhoto||require('./selfie.cjs').generateRolePhoto)(state,roleForPhoto,{
      getState:ctx.getState,prompt:record.decision.imagePrompt,scheduleState:record.scheduleState,kind,count:1,at,signal:ctx.signal,onUsage:ctx.onUsage,dataDir:ctx.dataDir,
      checkpoint:(_,step)=>checkpoint(step),beforeRequest:(prompt,details)=>{
       checkCurrent();
       const live=ctx.getState();checkPhoto(live,record.decision,{prompt});
       if(!canAttachPhoto(live,id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');
       if(!hasReadyImageModel(live))S.fail('生图模型不可用',503,'PROVIDER_UNCONFIGURED');
       checkpoint({phase:'submitting'},details);
      }
     });
    }
    check(ctx,record,ctx.clock?.()??at);
    if(canAttachPhoto(ctx.getState(),id)){
     const {image,...details}=generated,photoId=details.id||'p-'+S.id().slice(0,10);
     update({image,photoId,pendingPhoto:{...details,id:photoId,createdAt:details.createdAt||at,source:'life-moments'},stage:'publish'});
    }else{
     update({decision:{skip:false,text:record.decision.text},stage:'publish'});
    }
   }catch(error){
    if(error.name==='AbortError'||(error.code!=='MOMENT_PHOTO_DISABLED'&&canAttachPhoto(ctx.getState(),id)))throw error;
    // Only fall back to text when the user explicitly disabled Moments photos.
    update({decision:{skip:false,text:record.decision.text},stage:'publish'});
   }
  }
  record=ctx.getState().engine.data.lifeMoments.records[id][key];check(ctx,record,ctx.clock?.()??at);
  const publish=async(mediaId)=>{
   const text=publicText(mediaId?record.caption||record.decision.text:record.decision.text,10000);
   const atomicCtx={...ctx,opportunityKey:key,mutate:fn=>ctx.mutate(st=>{
    // Recheck while holding the write transaction, before adding any album entry.
    const saved=data(st).records[id][key],existing=posted(st,id,{key});
    if(existing)return {momentId:existing.id};
    check({...ctx,getState:()=>st},record,ctx.clock?.()??at);
    checkSharing(ctx,st,text,mediaId&&record.decision.imagePrompt,mediaId&&record.pendingPhoto?.prompt);
    let stagedMedia;
    if(mediaId){
     if(!canAttachPhoto(st,id))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');
     if(!record.mediaId){
      const actions=st.engine.data.actions??={};stagedMedia=actions.roleMedia??=[];
      stagedMedia.push({id:mediaId,photoId:record.photoId,roleId:id,publicEligible:true,image:record.image,prompt:record.decision.imagePrompt,createdAt:record.pendingPhoto?.createdAt??at});
     }
    }
    const value=fn(st);
    if(value.duplicate){
     stagedMedia?.pop();
     if(!saved.mediaId)delete saved.photoId;
     delete saved.image;delete saved.caption;delete saved.pendingPhoto;
     Object.assign(saved,{status:'skipped',stage:'done',decidedAt:ctx.clock?.()??at});
     return {status:'skipped'};
    }
    if(mediaId&&record.pendingPhoto){
     const selfie=st.engine.data.selfie??={};const photos=(selfie.photos??={})[id]??=[];
     photos.push({...record.pendingPhoto,image:record.image});selfie.photos[id]=photos.slice(-40);
    }
    delete saved.pendingPhoto;delete saved.imageReceipt;delete saved.imageDetails;
    if(mediaId)saved.mediaId=mediaId;else{delete saved.image;delete saved.caption;}
    const post=st.moments.find(m=>m.id===value.momentId);
    const publishedAt=post?.createdAt??ctx.clock?.()??at;
    Object.assign(saved,{status:'published',stage:'done',momentId:value.momentId,publishedAt});
    return value;
   })};
   return (ctx.executeAction||require('../actions.cjs').execute)('post_moment',{text,images:mediaId?[mediaId]:[],visibility:'all'},atomicCtx);
  };
  let result;
  try{result=await publish(record.image&&canAttachPhoto(ctx.getState(),id)?(record.mediaId||S.id()):null);}
  catch(error){if(error.code!=='MOMENT_PHOTO_DISABLED')throw error;result=await publish(null);}
  return {status:'published',...result};
 }catch(error){
  const invalidDraft=error.code==='MOMENT_PRIVATE_QUOTE'&&record.decision;
  if(invalidDraft||error.code==='MOMENT_MEMORY_CHANGED'||!memoryAllowed(ctx.getState(),id,record,ctx.dataDir,ctx.getRoleMessage,ctx.getMessageRole)){
   ctx.mutate(st=>{
    const draft=data(st).records[id][key];
    // Older releases already showed some drafts in the album. Their IDs keep those photos linked.
    if(!draft.mediaId)delete draft.photoId;
    for(const field of ['decision','caption','image','pendingPhoto','imageReceipt','imageDetails','memoryStamp','chatStamp','retryAt'])delete draft[field];
    Object.assign(draft,{stage:'done',status:'cancelled',error:invalidDraft?error.message:'本次发圈引用的记忆已变更'});
   });
   return {status:'cancelled'};
  }
  const latest=ctx.getState(),saved=latest.engine.data.lifeMoments.records[id][key],done=posted(latest,id,saved);
  if(done){update({stage:'done',status:'published',momentId:done.id,publishedAt:done.createdAt});return {status:'published',momentId:done.id};}
  if(transient(error)&&saved.attempts<3&&saved.stage!=='image'&&!unknownPhoto(saved)){
   update({status:'pending',retryAt:at+30000*saved.attempts,error:'暂时不可用，稍后重试'});
  }else if(error.manualRetry)update({stage:'done',status:'cancelled',error:error.message});
  else update({stage:'done',status:error.code==='MOMENT_STALE'?'cancelled':'failed',error:String(error.message).slice(0,500)});
  throw error;
 }
}
async function respondComments(ctx){
 const at=ctx.now??Date.now(),s=(ctx.getMetadata||ctx.getState)(),id=ctx.roleId,cfg=settings(s,id);if(!cfg.enabled||!require('../registry.cjs').values(s,'actions').allowMoments)return;eligible(s,id);
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at);if(!cur||cur.generating||cur.phone!=='free')return;
 const personaVersion=identityVersion(s,id),idleKey=hash({day:cur.day,slot:cur.currentSlot}),round=s.engine?.data?.lifeMoments?.idleRounds?.[id];const full=round?.key===idleKey&&round.count>=2;
 const targets=(s.moments||[]).filter(m=>m.authorId===id&&MomentVisibility.allows(m.visibility,'me'));
 for(const m of targets){for(const c of m.comments||[]){const previous=s.engine?.data?.lifeMoments?.comments?.[id]?.[c.id];
  if(full&&!previous||c.authorId!=='me'||!retryableComment(previous,at)||replied(m,id,c.id))continue;
  const attempts=(previous?.attempts||0)+1;
  const revision=History.revision(s,id),source=hash([m.content,c.content]);
  const checkReply=live=>{
   assertHistory(live,id,revision);eligible(live,id);
   const current=(ctx.scheduleSnapshot||snapshot)(live,id,ctx.clock?.()??at);
   const target=live.moments.find(x=>x.id===m.id&&x.authorId===id),comment=target?.comments.find(x=>x.id===c.id&&x.authorId==='me');
   if(!settings(live,id).enabled||identityVersion(live,id)!==personaVersion||!current||current.phone!=='free'||current.generating||
      hash({day:current.day,slot:current.currentSlot})!==idleKey||!comment||hash([target.content,comment.content])!==source||
      !MomentVisibility.allows(target.visibility,'me'))S.fail('评论回复机会已失效',409,'MOMENT_STALE');
  };
  ctx.mutate(st=>{(data(st).comments[id]??={})[c.id]={status:'running',at,attempts};if(previous)return;const r=data(st).idleRounds[id];data(st).idleRounds[id]={key:idleKey,count:(r?.key===idleKey?r.count:0)+1};});
  try{
   const thread=(m.comments||[]).filter(x=>x.id!==c.id&&(x.authorId==='me'||x.authorId===id)).slice(-5).map(x=>({who:x.authorId==='me'?'user':'self',text:publicText(visibleText(require('./voice.cjs').displayText(x.content)),400)}));
   const reply=await ask(ctx,[{role:'system',content:'根据角色设定和用户意愿判断是否回复用户在你朋友圈下的评论。不要强行回复，不发私聊，不泄露私事。只返回JSON {"skip":boolean,"text":"公开回复"}。'},{role:'user',content:JSON.stringify({post:publicText(visibleText(require('./voice.cjs').displayText(m.content)),10000),comment:publicText(c.content),...(thread.length?{thread}:{})})}],'chat',()=>checkReply(ctx.getState()));
   if(!reply.skip){
    checkReply(ctx.getState());
    await(ctx.executeAction||require('../actions.cjs').execute)('comment_moment',{momentId:m.id,text:publicText(reply.text)},
     {...ctx,momentReply:{momentId:m.id,commentId:c.id},mutate:fn=>ctx.mutate(st=>{
       checkReply(st);
       const existing=replied(st.moments.find(row=>row.id===m.id),id,c.id);
       const value=existing?{commentId:existing.id}:fn(st);
       Object.assign(data(st).comments[id][c.id],{status:'replied',commentId:value.commentId});
       return value;
     })});
   }
   ctx.mutate(st=>Object.assign(data(st).comments[id][c.id],{status:reply.skip?'skipped':'replied'}));
  }catch(error){
   const cancelled=['MOMENT_HISTORY_CHANGED','MOMENT_STALE'].includes(error.code);
   ctx.mutate(st=>{
    const done=st.moments.some(post=>post.authorId===id&&replied(post,id,c.id));
    const retry=!cancelled&&transient(error)&&attempts<3;
    Object.assign(data(st).comments[id][c.id],{status:done?'replied':cancelled?'cancelled':retry?'pending':'failed',retryAt:at+30000*attempts,error:String(error.message).slice(0,500)});
   });
   if(!cancelled)throw error;
  }return;
 }}
}
function parseReaction(raw){
 const source=typeof raw==='string'?raw:raw?.content;
 const cleaned=typeof source==='string'&&/^\s*\{[\s\S]*\}\s*$/.test(source)&&/"skip"\s*:/.test(source)?source:visibleText(raw).trim();
 const start=cleaned.indexOf('{'),end=cleaned.lastIndexOf('}');
 let p;
 try{p=JSON.parse(start>=0&&end>start?cleaned.slice(start,end+1):cleaned);}
 catch{S.fail('朋友圈互动模型返回须为JSON',502,'PROVIDER_RESPONSE');}
 if(!S.obj(p)||typeof p.skip!=='boolean')S.fail('朋友圈互动模型缺少skip判断',502,'PROVIDER_RESPONSE');
 if(p.skip)return {skip:true,like:false,comment:''};
 const like=Boolean(p.like);
 const rawComment=typeof p.comment==='string'?p.comment:typeof p.text==='string'?p.text:'';
 const comment=rawComment?require('../response.cjs').dialogueText(require('./voice.cjs').displayText(rawComment)).trim():'';
 return {skip:!like&&!comment,like,comment};
}
async function reactUserMoments(ctx){
 if(!ctx.modelApi?.call)return;
 const at=ctx.now??Date.now(),s=(ctx.getMetadata||ctx.getState)(),id=ctx.roleId,cfg=settings(s,id);
 if(!cfg.enabled||!require('../registry.cjs').values(s,'actions').allowMoments)return;
 const role=eligible(s,id);
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at);
 if(cur&&(cur.generating||cur.phone!=='free'))return;
 const userPosts=s.engine?.data?.lifeMoments?.userPosts?.[id]||{};
 const candidates=(s.moments||[]).filter(m=>{
  if(m.authorId!=='me'||!MomentVisibility.forRole(m,role))return false;
  const mentioned=Boolean(m.pendingMentions?.includes(id));
  if(!cur&&!mentioned)return false;
  const prev=userPosts[m.id];
  if(!mentioned&&prev&&prev.status!=='pending')return false;
  if(prev&&(prev.status==='running'||(prev.attempts||0)>=3||prev.retryAt>at))return false;
  if(!mentioned&&prev?.status==='done')return false;
  if(m.likes?.includes(id)&&m.comments?.some(c=>c.authorId===id))return false;
  return mentioned||at-(m.createdAt||0)<=48*3600000;
 }).sort((a,b)=>Number(Boolean(b.pendingMentions?.includes(id)))-Number(Boolean(a.pendingMentions?.includes(id)))||(b.createdAt||0)-(a.createdAt||0));
 const m=candidates[0];
 if(!m)return;
 const mentionedMe=Boolean(m.pendingMentions?.includes(id));
 const previous=userPosts[m.id];
 const attempts=(previous?.attempts||0)+1;
 const revision=History.revision(s,id),personaVersion=identityVersion(s,id),source=hash([m.content,m.visibility,m.images?.length||0]);
 const checkPost=live=>{
  assertHistory(live,id,revision);const liveRole=eligible(live,id);
  const current=(ctx.scheduleSnapshot||snapshot)(live,id,ctx.clock?.()??at);
  const target=live.moments.find(x=>x.id===m.id&&x.authorId==='me');
  if(!settings(live,id).enabled||identityVersion(live,id)!==personaVersion||current&&(current.generating||current.phone!=='free')||
     !target||!MomentVisibility.forRole(target,liveRole)||hash([target.content,target.visibility,target.images?.length||0])!==source)
   S.fail('朋友圈互动机会已失效',409,'MOMENT_STALE');
 };
 const clearMention=st=>{
  const target=st.moments.find(x=>x.id===m.id);
  if(!target?.pendingMentions)return;
  target.pendingMentions=target.pendingMentions.filter(x=>x!==id);
  if(!target.pendingMentions.length)delete target.pendingMentions;
 };
 ctx.mutate(st=>{(data(st).userPosts[id]??={})[m.id]={status:'running',at,attempts};});
 let liked=Boolean(m.likes?.includes(id)),commented=Boolean(m.comments?.some(c=>c.authorId===id));
 let needCommentRetry=false;
 try{
  const imagesCount=(m.images?.length||0)||(m.image?1:0);
  const recentComments=(m.comments||[]).filter(x=>x.authorId==='me'||x.authorId===id).slice(-5).map(x=>({who:x.authorId==='me'?'user':'self',text:x.authorId==='me'?String(x.content||'').trim().slice(0,400):publicText(visibleText(require('./voice.cjs').displayText(x.content)),400)}));
  const payload={post:String(m.content||'').trim().slice(0,4000),...(imagesCount?{imagesCount}:{}),...(mentionedMe?{mentionedMe:true}:{}),...(recentComments.length?{recentComments}:{}),...(cur?{currentLife:{activity:cur.activity,mood:cur.mood}}:{})};
  const worldbook=publicWorldbook(s,id);
  const systemContent='# 角色设定\n'+boundPersona(s,id)+(worldbook?'\n\n'+worldbook:'')+'\n\n# 好友朋友圈互动\n用户刚发了一条朋友圈'+(mentionedMe?'并专门提醒你来看':'')+'。请按你的人设自主决定要不要点赞（like）、要不要评论（comment），或者略过（skip）。不要强行互动，不泄露私事。只返回JSON {"skip":boolean,"like":boolean,"comment":"公开评论内容，不评就留空"}。';
  checkPost(ctx.getState());
  const rawRes=await ctx.modelApi.call(ctx.getState(),{purpose:'chat',role:S.role(ctx.getState(),id),messages:[{role:'system',content:systemContent},{role:'user',content:JSON.stringify(payload)}],signal:ctx.signal,onUsage:ctx.onUsage,retry:false});
  const decision=parseReaction(rawRes.parsed||rawRes.message?.content||rawRes);
  checkPost(ctx.getState());
  if(!decision.skip){
   if(decision.like&&!ctx.getState().moments.find(x=>x.id===m.id)?.likes?.includes(id)){
    await(ctx.executeAction||require('../actions.cjs').execute)('like_moment',{momentId:m.id},{...ctx,mutate:fn=>ctx.mutate(st=>{checkPost(st);return fn(st);})});
    liked=true;
    ctx.mutate(st=>{Object.assign(data(st).userPosts[id][m.id],{liked:true});});
   }
   if(decision.comment&&!commented){
    needCommentRetry=true;
    const text=publicText(decision.comment,2000);
    const forgotten=History.containsForgotten(text,require('./memory.cjs').forgottenRedactor(ctx.getState(),id,ctx.dataDir),'assistant');
    if(text&&!forgotten){
     checkSharing(ctx,ctx.getState(),text);
     await(ctx.executeAction||require('../actions.cjs').execute)('comment_moment',{momentId:m.id,text},{...ctx,mutate:fn=>ctx.mutate(st=>{checkPost(st);return fn(st);})});
     commented=true;
    }
    needCommentRetry=false;
   }
  }
  ctx.mutate(st=>{
   clearMention(st);
   data(st).userPosts[id][m.id]={status:'done',liked,commented,skipped:decision.skip,at:ctx.clock?.()??at,attempts};
  });
  return {status:decision.skip?'skipped':'reacted',momentId:m.id,liked,commented};
 }catch(error){
  const cancelled=['MOMENT_HISTORY_CHANGED','MOMENT_STALE'].includes(error.code);
  ctx.mutate(st=>{
   const post=st.moments.find(x=>x.id===m.id);
   const hasLiked=Boolean(liked||post?.likes?.includes(id));
   const hasCommented=Boolean(commented||post?.comments?.some(c=>c.authorId===id));
   const retry=!cancelled&&transient(error)&&attempts<3;
   const keepForComment=needCommentRetry&&!hasCommented&&retry;
   const done=!keepForComment&&(hasLiked||hasCommented);
   if(done||(!keepForComment&&!retry))clearMention(st);
   data(st).userPosts[id][m.id]={status:done?'done':cancelled?'cancelled':retry?'pending':'failed',liked:hasLiked,commented:hasCommented,retryAt:at+30000*attempts,error:String(error.message).slice(0,500),attempts};
  });
  if(!cancelled)throw error;
 }
}
async function runNow(ctx){ctx={...ctx,clock:ctx.clock||Date.now};const token=ctx.dataDir||ctx.getState;let roles=locks.get(token);if(!roles){roles=new Set();locks.set(token,roles);}if(roles.has(ctx.roleId))return {status:'busy'};roles.add(ctx.roleId);try{const result=await share(ctx);await respondComments(ctx);await reactUserMoments(ctx);return result;}finally{roles.delete(ctx.roleId);if(!roles.size)locks.delete(token);}}
function needsBackground(ctx,s,id,at){
 const cur=(ctx.scheduleSnapshot||snapshot)(s,id,at);
 const role=s.roles.find(r=>r.id===id);
 if(role&&(!cur||(!cur.generating&&cur.phone==='free'))){
  const userPosts=s.engine?.data?.lifeMoments?.userPosts?.[id]||{};
  if((s.moments||[]).some(m=>m.authorId==='me'&&MomentVisibility.forRole(m,role)&&m.pendingMentions?.includes(id)&&(!userPosts[m.id]||userPosts[m.id].status==='pending'&&(userPosts[m.id].attempts||0)<3&&!(userPosts[m.id].retryAt>at))))return true;
 }
 if(!cur||cur.generating)return false;
 const cfg=settings(s,id),opp=pickOpportunity(cur,at);
 if(opp&&cfg.dailyMax&&countToday(s,id,at)<cfg.dailyMax){
  const key=opportunityKey(s,id,cur,opp),record=s.engine?.data?.lifeMoments?.records?.[id]?.[key];
  if(!['published','skipped','cancelled','failed'].includes(record?.status)&&(record?.attempts||0)<3&&!(record?.retryAt>at)&&
     (record||!posted(s,id,{key}))&&
     (record?.decision||!decisionBudget(s,id,at,cfg.dailyMax).exhausted))return true;
 }
 if(cur.phone!=='free')return false;
 const idleKey=hash({day:cur.day,slot:cur.currentSlot}),round=s.engine?.data?.lifeMoments?.idleRounds?.[id];const full=round?.key===idleKey&&round.count>=2;
 if((s.moments||[]).some(post=>post.authorId===id&&MomentVisibility.allows(post.visibility,'me')&&(post.comments||[]).some(comment=>comment.authorId==='me'&&(!full||s.engine?.data?.lifeMoments?.comments?.[id]?.[comment.id])&&!replied(post,id,comment.id)&&retryableComment(s.engine?.data?.lifeMoments?.comments?.[id]?.[comment.id],at))))return true;
 const userPosts=s.engine?.data?.lifeMoments?.userPosts?.[id]||{};
 return Boolean(role&&(s.moments||[]).some(m=>m.authorId==='me'&&MomentVisibility.forRole(m,role)&&at-(m.createdAt||0)<=48*3600000&&!userPosts[m.id]&&!(m.likes?.includes(id)&&m.comments?.some(c=>c.authorId===id))));
}
module.exports={recover,hasInterruptedPhoto,id:'life-moments',data:'lifeMoments',name:'生活朋友圈',description:'根据当前生活日程自主分享和回复评论',isolated:true,settings:[],tools:[],hooks:{},defaults,ownsRole,eligible,publicText,assertNoPrivateQuote,publicWorldbook,momentContext,canAttachPhoto,hasReadyImageModel,publishPost,publishManualMoment,resolveMomentPhotoKind,saveRoleSettings,view,runNow,respondComments,reactUserMoments,pickOpportunity,jobs:[{id:'life-moments-tick',async run(ctx){
 if(ctx.demoModel)return;
 let failure;
 const read=ctx.getMetadata||ctx.getState;
 for(const r of read().roles||[]){
  const s=read();
  if(!require('../registry.cjs').values(s,'actions').allowMoments)return;
  if(!Models.hasReadyChatModel(s,{role:r}))continue;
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
module.exports.removeRole=(s,id)=>{const d=s.engine?.data?.lifeMoments;if(d)for(const k of ['roles','records','decisions','comments','userPosts','idleRounds'])if(d[k])delete d[k][id];};
