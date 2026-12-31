// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const logger=require('../../log.cjs').forModule('engine/modules/schedule');
const S=require('../../state.cjs'),T=require('../time.cjs');
const defaultModels=require('../models.cjs'),RequestContext=require('../request-context.cjs');
const {visibleText}=require('../response.cjs');
const Core=require('../schedule-core.cjs');
const Weather=require('../schedule-weather.cjs'),Wardrobe=require('../schedule-wardrobe.cjs'),Calendar=require('../schedule-calendar.cjs');
const Data=require('../schedule-data.cjs'), Timeline=require('../schedule-timeline.cjs');
const Context=require('../schedule-context.cjs');
const inFlight=new Map();
const ACTIVE_CHAT_WINDOW=72*3600000;
const STALE_PERSONA='SCHEDULE_PERSONA_CHANGED';
const STALE_WEATHER='SCHEDULE_WEATHER_CHANGED';
const globalSettingKeys=['boundary','routineJitterMinutes','surpriseProbability','chatChangeEnabled','outfitNoRepeatDays','referenceHistoryDays'];
function roleSettings(state,roleId){
  const defaults=require('../registry.cjs').values(state,'schedule');
  const saved=state.settings.modules?.schedule||{};
  const settings={...defaults,sleepProfile:Core.DEFAULT_SLEEP_PROFILE,weatherEnabled:true,longEventProbability:0,...state.engine?.data?.schedule?.roleSettings?.[roleId]};
  for(const key of globalSettingKeys)if(Object.hasOwn(saved,key))settings[key]=saved[key];
  return settings;
}
function weatherRequest(state,roleId,at){
  const role=S.role(state,roleId),settings=roleSettings(state,roleId);
  return {city:role.city?.trim()||'',enabled:settings.weatherEnabled!==false,scheduleEnabled:settings.enabled,timezone:state.settings.timezone||T.DEFAULT_ZONE,day:businessDay(state,roleId,at),persona:schedulePersona(state,role)};
}
function checkWeatherRequest(state,roleId,at,request){
  const current=weatherRequest(state,roleId,at);
  if(current.city!==request.city||current.enabled!==request.enabled||current.scheduleEnabled!==request.scheduleEnabled||current.timezone!==request.timezone||current.day!==request.day||current.persona.id!==request.persona.id||current.persona.text!==request.persona.text)
    S.fail('城市、天气设置或当前日程已变化，请重新获取天气',409,STALE_WEATHER);
}
function scheduleWindow(state,roleId,at){
  const tz=state.settings?.timezone||T.DEFAULT_ZONE,boundary=roleSettings(state,roleId).boundary;
  const naturalDay=Timeline.day(at,tz,boundary),plan=state.engine?.data?.schedule?.days?.[roleId];
  if(plan?.timelineVersion===2){
    const oldBoundary=plan.boundary||'07:00',nextDay=T.addDays(plan.day,1);
    const startAt=plan.startAt??T.resolveLocal(plan.day,oldBoundary,tz);
    const endAt=plan.endAt??T.resolveLocal(nextDay,oldBoundary,tz);
    if(startAt<=at&&at<endAt)return {day:plan.day,boundary:oldBoundary,startAt,endAt};
    if(at>=endAt&&naturalDay<=nextDay)return {day:nextDay,boundary,startAt:endAt,endAt:T.resolveLocal(T.addDays(nextDay,1),boundary,tz)};
  }
  return {day:naturalDay,boundary,startAt:T.resolveLocal(naturalDay,boundary,tz),endAt:T.resolveLocal(T.addDays(naturalDay,1),boundary,tz)};
}
function businessDay(state,roleId,at){return scheduleWindow(state,roleId,at).day;}

const lastAutoChecks=new Map();
const wakeTurns=new WeakMap();
// State what happened, never how to feel about it. Tone, length and whether to
// be kind, annoyed or silent belong to the persona.
function wakeNote(ctx,cur,state){
  if(ctx.kind!=='chat'||ctx.outreach||!ctx.targetId||cur.phone!=='offline')return '';
  const message=ctx.getRoleMessage?.(ctx.roleId,ctx.targetId)||state.messages?.find(m=>m.id===ctx.targetId);
  if(message?.sender!=='user'||message.roleId!==ctx.roleId)return '';
  const reader=ctx.scheduleReader||ctx.getState;
  let turns=wakeTurns.get(reader);
  if(!turns){turns=new Map();wakeTurns.set(reader,turns);}
  const slot=cur.currentSlot;
  let origin=slot;
  if(cur.restType==='night_sleep'||cur.restType==='nap'){
    const rows=state.engine.data.schedule.days[ctx.roleId].slots;
    let i=rows.findIndex(row=>(row.startAt??row.start)===(slot.startAt??slot.start));
    while(i>0&&rows[i-1].restType===cur.restType&&(rows[i-1].endAt??rows[i-1].end)===(rows[i].startAt??rows[i].start))origin=rows[--i];
  }
  const key=[cur.day,origin.startAt??origin.start,cur.restType].join('/');
  const previous=turns.get(ctx.roleId);
  const ongoing=previous?.key===key&&previous.first!==ctx.targetId;
  if(!ongoing)turns.set(ctx.roleId,{key,first:ctx.targetId});
  if(cur.restType==='night_sleep'||cur.restType==='nap'){
    if(ongoing){
      cur.currentSlot={...slot,activity:'休息时间，醒着看手机'};
      return '这段休息中途已经被消息叫醒过，现在醒着。仍在休息时间。';
    }
    return cur.restType==='nap'?'刚才在小睡，这条消息把你叫醒了。':'刚才在熟睡，这条消息把你叫醒了。';
  }
  return ongoing?'这件事还没结束，期间已经回过对方消息。':'这件事还没结束，你抽空看到了这条消息。';
}
const chatJudges=new WeakMap(),closedChatJudges=new WeakSet();
// Invalidate an outstanding decision when the new message arrives, even if the
// new chat response or its first bubble is still waiting for the model.
function onChatEnqueue(reader,id,readMessage){
  const scope=chatJudges.get(reader),queue=scope?.roles.get(id);
  if(!queue||closedChatJudges.has(reader))return;
  const message=readMessage();
  if(message?.sender!=='user'||message.roleId!==id||message.id===queue.lastQueued)return;
  const text=message.meta?.transcript||message.content||'';
  if(!Core.hasChangeTrigger(text,'',queue.related))return;
  queue.lastQueued=message.id;
  queue.explanation=null;
  queue.version++;
  clearTimeout(scope.timers.get(id));scope.timers.delete(id);
}
function finishInterrupted(ctx){
  const queue=chatJudges.get(ctx.getState)?.roles.get(ctx.roleId);
  const turn=queue?.turns.get(ctx.turnId);
  if(!turn?.done&&turn?.parts.size&&turn.version===queue.version)module.exports.hooks.afterDeliver(ctx);
}
function readRoleMedia(s,dir){return s[Symbol.for('pipi.mediaDir')]||(dir&&require('node:path').isAbsolute(dir)?dir:undefined);}
function hasRole(state,id){return state.roles.some(role=>role.id===id&&!role.deleted);}
function backgroundBusy(getState){
  const scope=chatJudges.get(getState);
  if(!scope)return false;
  // A delete operates on a transaction draft. Check the committed roles of
  // this reader only, including when each read produces a fresh snapshot.
  if(scope.timers.size){
    const state=scope.read();
    for(const [id,timer]of scope.timers)if(!hasRole(state,id)){clearTimeout(timer);scope.timers.delete(id);}
  }
  return Boolean(scope.timers.size||scope.tasks.size);
}

async function close(getState){
  closedChatJudges.add(getState);
  wakeTurns.delete(getState);
  const scope=chatJudges.get(getState);if(!scope)return;
  for(const timer of scope.timers.values())clearTimeout(timer);
  scope.timers.clear();
  await Promise.allSettled([...scope.tasks]);
  chatJudges.delete(getState);
}

function ensureData(state){return Data.data(state);}
function localSlot(slot,tz){
  if(!Number.isFinite(slot.startAt)||!Number.isFinite(slot.endAt))return slot;
  return {...slot,start:Timeline.clock(slot.startAt,tz),end:Timeline.clock(slot.endAt,tz)};
}
function localPlan(plan,tz){
  if(plan?.timelineVersion!==2)return plan;
  const view={...plan};
  for(const field of ['slots','originalSlots','actualSlots'])if(plan[field])view[field]=plan[field].map(slot=>localSlot(slot,tz));
  return view;
}
function slotBrief(s,full){const outfit=String(s?.outfitSnapshot?.description||s?.outfitSnapshot?.text||'').slice(0,60);return {start:s.start,end:s.end,activity:s.activity,scene:s.scene,...(full?{phone:s.phone,restType:s.restType,outfitType:s.outfitType}:{}),mood:s.mood,...(outfit?{outfit}:{})};}

function nowHmInTz(at,tz){
  const p=T.parts(at,tz);
  return {hm:String(p.hour).padStart(2,'0')+':'+String(p.minute).padStart(2,'0'),hour:p.hour,minute:p.minute,totalMin:p.hour*60+p.minute};
}


function slotIndexAt(slots,nowHm){
  const idx=slots.findIndex(s=>s.start<=nowHm&&(nowHm<s.end||(s.end==='23:59'&&nowHm==='23:59')));
  if(idx>=0)return idx;
  const upcoming=slots.findIndex(s=>nowHm<s.start);
  return upcoming>=0?upcoming:Math.max(0,slots.length-1);
}

function currentState(state,roleId,at=Date.now()){
  const settings=roleSettings(state,roleId);
  if(!settings.enabled)return null;
  const tz=state.settings?.timezone||T.DEFAULT_ZONE,today=businessDay(state,roleId,at);
  const plan=state.engine?.data?.schedule?.days?.[roleId];
  if(!plan||plan.day!==(plan.timelineVersion===2?today:T.dayKey(at,tz)))return null;
  const {hm}=nowHmInTz(at,tz);
  const slots=Array.isArray(plan.slots)?plan.slots:[];
  const idx=plan.timelineVersion===2?slots.findIndex(s=>s.startAt<=at&&at<s.endAt):slotIndexAt(slots,hm);
  const wardrobe=state.engine.data.schedule.wardrobes?.[roleId];
  const display=i=>{
    if(!slots[i])return null;
    const slot=localSlot(slots[i],tz),snapshot=slot.outfitSnapshot;
    if(i<idx||!snapshot?.id||snapshot.temporary)return slot;
    const item=wardrobe?.find(x=>x.id===snapshot.id);
    return {...slot,outfitSnapshot:item?{...item,type:snapshot.type}:{...snapshot,image:''}};
  };
  const active=display(idx),previousSlot=display(idx-1),nextSlot=display(idx+1);
  const outfits=Object.fromEntries(Object.entries(plan.outfits||{}).map(([key,item])=>{
    if(!item?.id||item.temporary)return [key,item];
    return [key,wardrobe?.find(x=>x.id===item.id)||{...item,image:''}];
  }));
  const outfitInfo=Core.resolveSlotOutfit(active,outfits,plan.outfit);
  return {
    day:plan.day,
    time:hm,
    outfit:outfitInfo.text||plan.outfit||'',
    outdoorOutfit:outfits.outdoor?.description||plan.outfit||'',
    outfitType:outfitInfo.type,
    outfitImage:outfitInfo.image||'',
    outfits,
    mood:active?.mood||plan.mood||'',
    activity:active?.activity||'',
    scene:active?.scene||'',
    phone:active?.restType&&active.restType!=='none'?'offline':(active?.phone||'free'),
    restType:active?.restType||'none',
    sleepProfile:settings.sleepProfile,
    injectIntoChat:settings.injectIntoChat,
    currentSlot:active,
    previousSlot,
    nextSlot,
    // The business day can span midnight. Use the real local hour, without mutating the saved plan.
    weather:Weather.currentSlice(plan.weather||{},T.dayKey(at,tz)+'T'+hm,at),
    daySummary:plan.daySummary||'',
    // Eligibility checks only read the active slot. Format the whole list
    // when a page or model request actually uses it.
    get slots(){return slots.map((slot,i)=>display(i));},
    changes:plan.changes||[],
    surprises:plan.surprises||[]
  };
}
// Previous slots use their saved snapshot, never the live wardrobe of the current slot.
function endedContext(state,id,slot){
  const plan=state.engine?.data?.schedule?.days?.[id]||{};
  const outfit=Core.resolveSlotOutfit(slot,plan.outfits,plan.outfit);
  return {activity:slot.activity,scene:slot.scene,mood:slot.mood||plan.mood,outfitType:outfit.type,outfit:outfit.text};
}
function activeChatRoles(state,now){
  return new Set((state.messages||[])
    .filter(m=>m.sender==='user'&&m.status!=='demo'&&m.createdAt>now-ACTIVE_CHAT_WINDOW&&m.createdAt<=now)
    .map(m=>m.roleId));
}

function editorSlots(slots){
  if(!Array.isArray(slots)||slots.length>40)S.fail('日程时段列表无效');
  const raw=slots.map(item=>{
    if(!S.obj(item))S.fail('日程时段格式无效');
    const startMin=Core.toMinutes(item.start),endMin=Core.toMinutes(item.end);
    if(startMin===null||endMin===null)S.fail('日程时段须为 HH:mm 格式');
    const activity=S.text(String(item.activity||''),200).trim();
    const scene=S.text(String(item.scene||''),200).trim();
    if(!activity)S.fail('日程活动内容不能为空');
    return {start:Core.fromMinutes(startMin),end:endMin>=24*60?'23:59':Core.fromMinutes(endMin),activity,scene,phone:item.phone,restType:item.restType,outfitType:item.outfitType,mood:item.mood};
  });
  return raw;
}
function validateSlots(slots,sleepProfile=Core.DEFAULT_SLEEP_PROFILE,dayMood='平静'){
  return Core.repairSlots(editorSlots(slots),'TA',{sleepProfile,dayMood,preserveSingleFullDay:false});
}

function schedulePersona(state,role){
 const id=role.rolePersonaId||'';
 return {id,text:S.rolePrompt(state,role)||role.name};
}
function assertCurrentPersona(state,role,persona){
 const current=schedulePersona(state,role);
 if(current.id!==persona.id||current.text!==persona.text)S.fail('人设已变更，请重新生成',409,STALE_PERSONA);
}
function profileVersion(state,roleId){
 const version=state.engine?.data?.schedule?.profileMeta?.[roleId]?.revision;
 return Number.isSafeInteger(version)?version:0;
}
function needsProfileFill(state,id){
 const d=state.engine?.data?.schedule,meta=d?.profileMeta?.[id],cleared=meta?.clearedFields||[],profile=d?.profiles?.[id];
 if(!profile||!Data.PROFILE_FIELDS.some(key=>String(profile[key]||'').trim()))return true;
 // A generated profile may leave fields blank on purpose when the character's world has no such thing.
 if(meta?.source==='generated'&&meta?.personaSnapshot&&meta.personaSnapshot===schedulePersona(state,S.role(state,id)).text)return false;
 return Data.PROFILE_FIELDS.some(key=>!cleared.includes(key)&&!String(profile[key]||'').trim());
}
function saveProfile(state,roleId,profile){
 const role=S.role(state,roleId),d=ensureData(state);
 const old=d.profiles[roleId],input=Data.profile(profile);
 const clearedFields=Data.PROFILE_FIELDS.filter(key=>!input[key]&&
   (d.profileMeta[roleId]?.clearedFields?.includes(key)||Object.hasOwn(profile,key)&&String(old?.[key]||'').trim()));
 d.profiles[roleId]=Context.cleanProfile(input,Context.projection(state,roleId).redact);
 d.profileMeta[roleId]={...d.profileMeta[roleId],clearedFields,revision:profileVersion(state,roleId)+1,source:'manual',personaSnapshot:schedulePersona(state,role).text,updatedAt:Date.now()};
 return d.profiles[roleId];
}
async function generateProfileContent(state,{mutate,getState,roleId,modelApi=defaultModels,onUsage,signal,now=Date.now,fillOnly=false,dataDir}={}){
 const role=S.role(state,roleId);S.chatAllowed(role);const persona=schedulePersona(state,role);
 const initial=state.engine?.data?.schedule?.profiles?.[roleId];
 const revision=profileVersion(state,roleId),context=RequestContext.capture(state,roleId);
 const day=businessDay(state,roleId,now()),project=Context.projection(state,roleId,dataDir);
 const enabled=roleSettings(state,roleId).enabled;
 const check=latest=>{
   context.check(latest);
   if(enabled!==roleSettings(latest,roleId).enabled)S.fail('日程开关已变更',409,'SCHEDULE_CHANGED');
   assertCurrentPersona(latest,S.role(latest,roleId),persona);
   if(day!==businessDay(latest,roleId,now()))S.fail('补档期间业务日已变化',409,'SCHEDULE_CHANGED');
 };
 const beforeRequest=()=>check(getState?.()||state);
 beforeRequest();
 const parse=raw=>{const input=parseJson(raw);for(const k of Data.PROFILE_FIELDS)if(input[k]!==undefined&&typeof input[k]!=='string')S.fail('生活档案字段格式无效 '+k,502,'PROVIDER_RESPONSE');return Data.profile(Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,String(input[k]||'').slice(0,1000)])));};
 const sleepProfile=roleSettings(state,roleId).sleepProfile;
 const rule=sleepProfile===Core.DEFAULT_SLEEP_PROFILE?'完全跟随人设原文的生活节奏、身份与世界观，保留夜班、倒班、白天睡眠，不预设固定起床入睡时间。':sleepProfile==='free'?'按人设保留夜班、倒班、白天睡眠和自由生活节奏，不强制昼夜时间。':sleepProfile==='night_owl'?'采用规律的夜猫子作息：01:30–04:00入睡，09:30–12:30起床；04:00–09:30保持睡眠。':'每天白天活动，凌晨02:00–06:00必须睡眠。人设写了夜班或倒班时，保留职业和身份，把班次、定期活动和手机习惯写成符合这一作息的白天安排。';
 const onlineRule=Core.ONLINE_CHANNEL;
 const result=await modelApi.call(state,{getState,purpose:'chat',usagePurpose:'profile',beforeRequest,role,globalChatOnly:true,signal,onUsage,messages:[{role:'system',content:'根据角色人设生成独立生活档案，只输出JSON，以下10个字段都输出字符串（人设和角色所在世界里没有依据的字段留空字符串""，不要套用现实世界或编造）：'+Data.PROFILE_FIELDS.join(',')+'。identity身份职业；living居住；routineWorkday工作时作息；routineRestday休息时作息；weeklyFixed每周固定安排；periodic周期事项；vacations假期；socialCircle社交圈；hobbiesPlaces兴趣地点；phoneHabits手机习惯。只写人设与世界观能推出的内容；角色世界没有固定工作、周末节假日、手机等概念时，相关字段留空，不要硬造。工作日/休息日由职业和生活设定决定，不能固定周一至五。与生成今日日程采用同一作息规则：'+rule+'此规则适用于档案所有字段，勿写与睡眠段重叠的值班或定期事项。'+onlineRule},{role:'user',content:project.clean(persona.text)+(fillOnly?'\n尊重已填写的档案，只补全缺项。'+JSON.stringify(project.clean(state.engine.data.schedule.profiles?.[roleId]||{})):'')}],validateResponse:message=>parse(message)});
 const profile=Context.cleanProfile(parse(result.message),project.redact),at=now();
 let current=profile;
 mutate(s=>{
  check(s);
  const d=ensureData(s),old=d.profiles[roleId],backups=d.profileMeta[roleId]?.backups||[];
  const liveRevision=profileVersion(s,roleId),meta=d.profileMeta[roleId];
  // Merge only gaps that stayed empty. First creation, restores and explicit regeneration win as a whole.
  if(liveRevision!==revision&&(!fillOnly||!initial||meta?.source!=='manual'||meta?.restoredRevision>revision)){current=old;return;}
  if(fillOnly&&old){
    for(const key of Data.PROFILE_FIELDS)if(meta?.clearedFields?.includes(key)||String(old[key]||'').trim()||String(initial?.[key]||'').trim())profile[key]=old[key]||'';
    if(Data.PROFILE_FIELDS.every(key=>profile[key]===old[key])){current=old;return;}
  }
  if(old&&!fillOnly)backups.push({at,profile:structuredClone(old),clearedFields:meta?.clearedFields||[]});
  d.profiles[roleId]=profile;
  d.profileMeta[roleId]={...d.profileMeta[roleId],clearedFields:fillOnly?meta?.clearedFields||[]:[],revision:liveRevision+1,source:'generated',generatedAt:at,updatedAt:at,personaSnapshot:persona.text,backups};
 });
 return current;
}
async function generateProfile(state,opts={}){
 const key=(opts.scope||'default')+':'+opts.roleId+':profile';if(inFlight.has(key))return inFlight.get(key);
 const at=(opts.now||Date.now)();
 const task=(async()=>{opts.mutate(s=>{S.role(s,opts.roleId);const d=ensureData(s);d.generation[opts.roleId]={...d.generation[opts.roleId],status:'running',stage:'profile',updatedAt:at};});
 try{const profile=await generateProfileContent(state,opts);opts.mutate(s=>{if(!s.roles.some(r=>r.id===opts.roleId))return;const d=ensureData(s);d.generation[opts.roleId]={...d.generation[opts.roleId],status:'ready',stage:'profile',updatedAt:(opts.now||Date.now)()};});return profile;}
 catch(error){try{opts.mutate(s=>{if(!s.roles.some(r=>r.id===opts.roleId))return;const d=ensureData(s);d.generation[opts.roleId]={...d.generation[opts.roleId],status:error.code===STALE_PERSONA?'interrupted':'failed',stage:'profile',error:error.message,updatedAt:(opts.now||Date.now)()};});}catch{}throw error;}})();
 inFlight.set(key,task);try{return await task;}finally{inFlight.delete(key);}
}

function parseJson(raw){const text=visibleText(raw).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');const start=text.indexOf('{'),end=text.lastIndexOf('}');try{const p=JSON.parse(start>=0&&end>start?text.slice(start,end+1):text);if(!S.obj(p))throw Error();return p;}catch{S.fail('日程模型返回格式无效',502,'PROVIDER_RESPONSE');}}

function addWardrobeItem(state,roleId,item,{dataDir}={}){
 S.role(state,roleId);const d=ensureData(state),result=Wardrobe.upsertItem(d.wardrobes[roleId]||[],item,{dataDir});d.wardrobes[roleId]=result.items;return result.item;
}
function importWardrobe(state,roleId,items,{dataDir}={}){
 S.role(state,roleId);const d=ensureData(state),result=Wardrobe.importItems(d.wardrobes[roleId]||[],items,{dataDir});
 d.wardrobes[roleId]=result.items;return {added:result.added,duplicates:result.duplicates};
}

function removeWardrobeItem(state,roleId,itemId){
  const d=ensureData(state);
  const list=d.wardrobes[roleId]||[];
  d.wardrobes[roleId]=list.filter(x=>x.id!==itemId);
  return d.wardrobes[roleId];
}

function collectTodayOutfit(state,roleId,kind='outdoor'){
  const d=ensureData(state);
  const plan=d.days[roleId];
  if(!plan)S.fail('今天还没有生成日程与穿搭');
  const label={outdoor:'外出',home:'居家',sleepwear:'睡衣'}[kind]||'外出';
  const desc=plan.outfits?.[kind]?.description||(kind==='outdoor'?plan.outfit:'');
  if(!desc)S.fail('这一场景还没有穿搭可收藏');
  // A generated outfit has no photo. Keep matching existing clothes by description.
  const key=Wardrobe.descriptionKey(desc),matches=(d.wardrobes[roleId]||[]).filter(x=>Wardrobe.descriptionKey(x.description)===key);
  const item=matches.find(x=>x.id===plan.outfits?.[kind]?.id)||matches.find(x=>x.category===label)||matches[0]
    ||addWardrobeItem(state,roleId,{description:desc,category:label,seasons:[Core.seasonForDay(plan.day)]});
  if(plan.outfits?.[kind]){plan.outfits[kind].id=item.id;plan.outfits[kind].temporary=false;}
  return item;
}

// Match visible editor fields against our own stored plan. Never use a
// client timestamp, wardrobe ID or image as authority. This also preserves
// the sub-minute boundary of a chat change on a round trip through HH:mm.
function saveEditedPlan(state,roleId,input,now=Date.now()){
  const d=ensureData(state),current=d.days[roleId],tz=state.settings?.timezone||T.DEFAULT_ZONE;
  const window=scheduleWindow(state,roleId,now);
  if(current?.timelineVersion!==2||current.day!==window.day)return saveForRole(state,roleId,input,now);
  // Reapply the editor's validation and sleep guardrails before trusting any
  // fields. Do not coalesce adjacent rows before recovering their identities.
  const edited=Timeline.normalizeWindow(editorSlots(input.slots),window,tz,S.role(state,roleId).name,{
    sleepProfile:roleSettings(state,roleId).sleepProfile,dayMood:input.mood||current.mood||'',preserveBoundaries:true
  });
  const minute=ms=>Math.floor(ms/60000);
  // Several changes can share one displayed minute. A wall-clock editor
  // cannot express those interior boundaries. Retain the server fragments
  // between the previous row's end and the next row's start in order.
  const starts=new Map(),ends=new Map(),interior=new Map();
  for(const row of current.slots){
    const start=minute(row.startAt),end=minute(row.endAt);
    if(start===end){
      if(!interior.has(start))interior.set(start,[]);
      interior.get(start).push(row);
    }else{
      starts.set(start,row.startAt);
      ends.set(end,row.endAt);
    }
  }
  function recover(slot,old){
    if(!old)return slot;
    const {endAt}=slot;
    if(old.promiseId&&Timeline.sameActivity(slot.activity,old.activity))slot.promiseId=old.promiseId;
    if(old.outfitType!==slot.outfitType)return slot;
    const snapshot=old.outfitSnapshot,id=snapshot?.id||old.outfitId;
    if(!id||snapshot?.temporary||endAt<=now)return {...slot,outfitId:old.outfitId,outfitSnapshot:snapshot};
    const trusted=d.wardrobes[roleId]?.find(item=>item.id===id);
    const outfitSnapshot=trusted?{...trusted,type:snapshot?.type||slot.outfitType,image:trusted.image||''}:{...snapshot,id,image:''};
    return {...slot,outfitId:id,outfitSnapshot};
  }
  const slots=[];
  for(const row of edited){
    const start=minute(row.startAt),end=minute(row.endAt);
    const startAt=starts.get(start)??row.startAt,endAt=ends.get(end)??row.endAt;
    for(const part of interior.get(start)||[])slots.push(recover({...part},part));
    const old=current.slots.find(x=>x.startAt===startAt&&x.endAt===endAt);
    slots.push(recover({...row,startAt,endAt},old));
  }
  // Older plans can have an outdoor snapshot but no top-level description.
  // Echoing that empty field is not a request to replace the outdoor outfit.
  const outfit=input.outfit===current.outfit?undefined:input.outfit;
  return saveForRole(state,roleId,{...input,outfit,slots},now);
}
function saveForRole(state,roleId,input,now=Date.now()){
  const r=S.role(state,roleId);
  const tz=state.settings?.timezone||T.DEFAULT_ZONE,window=scheduleWindow(state,roleId,now);
  const {day,boundary,startAt,endAt}=window;
  const d=ensureData(state);
  const prev=d.days[roleId]?.day===day?d.days[roleId]:{};
  const outfit=S.text(String(input.outfit??prev.outfit??''),400).trim();
  const mood=S.text(String(input.mood??prev.mood??''),100).trim();
  const slots=input.slots!==undefined?(input.slots.every(x=>Number.isFinite(x.startAt))?input.slots:validateSlots(input.slots,roleSettings(state,roleId).sleepProfile,mood||undefined)):(prev.slots||[]);
  const changeOutdoor=!input.outfits&&input.outfit!==undefined&&prev.outfits&&
    (outfit!==prev.outfit||outfit!==prev.outfits.outdoor?.description);
  const outdoor={id:'',description:outfit,category:'外出',image:'',temporary:true};
  const outfits=input.outfits||(changeOutdoor?{...prev.outfits,outdoor}:prev.outfits)||{outdoor,home:{id:'',description:'',category:'居家',temporary:true},sleepwear:{id:'',description:'',category:'睡衣',temporary:true}};
  const stamped=slots.some(x=>Number.isFinite(x.startAt))?slots:Timeline.normalizeWindow(slots,window,tz,r.name,{sleepProfile:roleSettings(state,roleId).sleepProfile});
  const pending=Context.projection(state,roleId).rows(d.promises[roleId]).filter(p=>p.status==='pending'&&!Data.overdue(p,now,state));
  const actualSlots=Timeline.bindAppointments(stamped,pending,day,tz,now).map(slot=>{
    // The public save route strips client snapshots. Reuse our own matching
    // ones except for current and future outdoor periods whose clothes changed.
    const previous=!input.outfits&&!slot.outfitSnapshot&&prev.slots?.find(old=>old.startAt===slot.startAt&&old.endAt===slot.endAt&&
      old.activity===slot.activity&&old.outfitType===slot.outfitType&&old.restType===slot.restType);
    const snapshot=slot.outfitSnapshot||previous?.outfitSnapshot;
    if(snapshot&&(!changeOutdoor||slot.endAt<=now||(snapshot.type||slot.outfitType)!=='outdoor')){
      return slot.outfitSnapshot?slot:{...slot,outfitSnapshot:snapshot};
    }
    const resolved=Core.resolveSlotOutfit({...slot,outfitSnapshot:undefined},outfits,outfit),picked=outfits[resolved.type]||{};
    return {...slot,outfitSnapshot:{...picked,type:resolved.type,description:resolved.text,text:resolved.text,image:resolved.image}};
  });
  const plan={
    day,timelineVersion:2,boundary,startAt,endAt,waitReplyReaction:input.waitReplyReaction??prev.waitReplyReaction??'',waitReplyRecover:input.waitReplyRecover??prev.waitReplyRecover??'',dayType:input.dayType??prev.dayType??'',dayTypeReason:input.dayTypeReason??prev.dayTypeReason??'',review:input.review??prev.review??'',yesterdayReview:input.yesterdayReview??prev.yesterdayReview??'',originalSlots:prev.originalSlots||structuredClone(actualSlots),knownFrom:prev.knownFrom??now,actualSlots:actualSlots.filter(slot=>slot.endAt>(prev.knownFrom??now)).map(slot=>({...slot,startAt:Math.max(slot.startAt,prev.knownFrom??now),start:Timeline.clock(Math.max(slot.startAt,prev.knownFrom??now),tz)})),
    outfit,
    outfits,
    mood,
    daySummary:S.text(String(input.daySummary??prev.daySummary??''),300),
    weather:input.weather?Object.fromEntries(Object.entries(input.weather).filter(([k])=>!['cacheEntry','significantChange'].includes(k))):(prev.weather||{}),
    slots:actualSlots,
    changes:input.changes??prev.changes??[],
    surprises:input.surprises??prev.surprises??[],
    updatedAt:now
  };
  d.days[roleId]=plan;
  Data.snapshot(d,roleId,plan);
  if(roleSettings(state,roleId).syncBioStatus&&mood){
    r.bio=(mood+(outfit?' · '+outfit:'')).slice(0,200);
  }
  return plan;
}

function parsePlanJson(raw,roleName,routines){
  const cleaned=visibleText(raw).trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const jsonStart=cleaned.indexOf('{'),jsonEnd=cleaned.lastIndexOf('}');
  let parsed;
  try{parsed=JSON.parse(jsonStart>=0&&jsonEnd>jsonStart?cleaned.slice(jsonStart,jsonEnd+1):cleaned);}
  catch{S.fail('今日日程生成格式无效，请重试',502,'PROVIDER_RESPONSE');}
  if(!S.obj(parsed))S.fail('今日日程生成格式无效',502,'PROVIDER_RESPONSE');
  const dayType=/^(rest|restday|rest_day|休息日|休息)$/i.test(String(parsed.dayType||''))?'rest':'work';
  const routine=routines?.work?(dayType==='rest'?routines.rest:routines.work):routines;
  const sleepProfile=routine?.sleepProfile||Core.DEFAULT_SLEEP_PROFILE;
  const tempOutfits=S.obj(parsed.temporaryOutfits||parsed.temporary_outfits)?(parsed.temporaryOutfits||parsed.temporary_outfits):{};
  const outdoorText=Core.sanitizeForbiddenText(String(tempOutfits.outdoor||parsed.outfit||'').trim(),'',sleepProfile).slice(0,400);
  const homeText=Core.sanitizeForbiddenText(String(tempOutfits.home||'').trim(),'',sleepProfile).slice(0,400);
  const sleepText=Core.sanitizeForbiddenText(String(tempOutfits.sleepwear||'').trim(),'',sleepProfile).slice(0,400);
  const mood=Core.sanitizeForbiddenText(String(parsed.dayMood||parsed.mood||'').trim(),'',sleepProfile).slice(0,100);
  const daySummary=Core.sanitizeForbiddenText(String(parsed.daySummary||parsed.day_summary||'').trim(),'',sleepProfile).slice(0,300);
  const rawSlots=Array.isArray(parsed.slots)?parsed.slots:[];
  if(!rawSlots.length||rawSlots.length>40||rawSlots.some(x=>!x.activity||Core.toMinutes(x.start)===null||Core.toMinutes(x.end)===null))S.fail('日程须包含有效时段',502,'PROVIDER_RESPONSE');
  const enforceCircadian=routine?.enforceCircadian??Core.SLEEP_PROFILES[sleepProfile].enforceCircadian;
  const windows=routine&&enforceCircadian?[[routine.sleepMin>=1440?routine.sleepMin-1440:0,routine.wakeMin],...(routine.sleepMin<1440?[[routine.sleepMin,1440]]:[])]:[];
  let arranged=Core.repairSlots(rawSlots,roleName,{routine,dayMood:mood,enforceCircadian,preserveSingleFullDay:false});
  for(const [start,end]of windows){const next=[];for(const slot of arranged){const from=Core.toMinutes(slot.start),to=slot.end==='23:59'?1440:Core.toMinutes(slot.end);if(to<=start||from>=end){next.push(slot);continue;}if(from<start)next.push({...slot,end:Core.fromMinutes(start)});if(to>end)next.push({...slot,start:Core.fromMinutes(end)});}next.push({start:Core.fromMinutes(start),end:Core.fromMinutes(end),activity:'夜间熟睡',scene:'卧室床上',phone:'offline',restType:'night_sleep',outfitType:'sleepwear',mood:'熟睡'});arranged=next;}
  arranged=arranged.map(slot=>{if(!enforceCircadian||slot.restType!=='night_sleep'||windows.some(([start,end])=>Core.toMinutes(slot.start)>=start&&(slot.end==='23:59'?1440:Core.toMinutes(slot.end))<=end))return slot;return {...slot,activity:'醒着处理日常安排',phone:'free',restType:'none',outfitType:'home',mood};});
  const slots=Core.repairSlots(arranged,roleName,{routine,dayMood:mood,enforceCircadian,preserveSingleFullDay:false});
  let simulatedWeather=null;if(S.obj(parsed.simulatedWeather)){const w=parsed.simulatedWeather;if(typeof w.summary==='string'&&w.summary.trim()&&Number.isFinite(w.tempMin)&&Number.isFinite(w.tempMax)&&w.tempMin>=-80&&w.tempMax<=65&&w.tempMin<=w.tempMax)simulatedWeather={summary:w.summary.trim().slice(0,100),tempMin:w.tempMin,tempMax:w.tempMax,precipProb:Number.isFinite(w.precipProb)?Math.max(0,Math.min(100,w.precipProb)):0};}
  return {waitReplyReaction:['无反应','轻微在意','有点在意','会失落'].includes(parsed.wait_reply_reaction)?parsed.wait_reply_reaction:'',waitReplyRecover:['自动恢复','对方回复后恢复','需要对方主动一点'].includes(parsed.wait_reply_recover)?parsed.wait_reply_recover:'',simulatedWeather,longEvents:Array.isArray(parsed.longEvents)?parsed.longEvents:[],dayType,dayTypeReason:String(parsed.dayTypeReason||''),yesterdayReview:String(parsed.yesterdayReview||''),outfit:outdoorText,tempOutfits:{outdoor:outdoorText,home:homeText,sleepwear:sleepText},mood,daySummary,slots};
}

function scheduleSurprisePoints(slots,nowMs,tz,prob=0.5){
  if(Math.random()>=prob)return [];
  const minute=60000;
  const candidates=[];
  for(const slot of slots){
    if(slot.restType!=='none'||slot.phone==='offline')continue;
    const from=Math.ceil(Math.max(slot.startAt,nowMs)/minute)+10,to=Math.floor(slot.endAt/minute)-10;
    if(to>from)candidates.push(Math.round(from+Math.random()*(to-from)));
  }
  if(!candidates.length)return [];
  const chosen=candidates[Math.floor(Math.random()*candidates.length)];
  const points=[chosen];if(candidates.length>1&&Math.random()<0.5){const other=candidates.find(x=>Math.abs(x-chosen)>60);if(other)points.push(other);}
  return points.sort((a,b)=>a-b).map(min=>({id:'sp-'+S.id().slice(0,8),at:min*minute,atHm:Timeline.clock(min*minute,tz),triggered:false}));
}

async function generatePlan(stateSnapshot,{mutate,getState,roleId,signal,onUsage,modelApi=defaultModels,now=Date.now,force=false,extra='',outfitId='',dataDir,getMessageSource}={}){
  const at=now();
  const tz=stateSnapshot.settings?.timezone||T.DEFAULT_ZONE,window=scheduleWindow(stateSnapshot,roleId,at),today=window.day;
  const d=stateSnapshot.engine?.data?.schedule||{};
  const existing=d.days?.[roleId];
  if(existing?.slots?.length&&existing.day===(existing.timelineVersion===2?today:T.dayKey(at,tz))&&!force)return existing;
  const role=S.role(stateSnapshot,roleId);S.chatAllowed(role);
  const persona=schedulePersona(stateSnapshot,role),personaPrompt=persona.text;
  const project=Context.projection(stateSnapshot,roleId,dataDir);
  const context=RequestContext.capture(stateSnapshot,roleId),revision=profileVersion(stateSnapshot,roleId);
  const profile=project.clean(d.profiles?.[roleId]||{});
  const records=state=>{
    const data=state.engine?.data?.schedule;
    return JSON.stringify([data?.days?.[roleId],data?.promises?.[roleId],data?.events?.[roleId],data?.userEvents?.[roleId],data?.history?.[roleId],data?.wardrobes?.[roleId],roleSettings(state,roleId),S.role(state,roleId).personaRevision]);
  };
  const version=records(stateSnapshot);
  const check=latest=>{
    context.check(latest);
    assertCurrentPersona(latest,S.role(latest,roleId),persona);
    checkWeatherRequest(latest,roleId,now(),requestedWeather);
    if(profileVersion(latest,roleId)!==revision||records(latest)!==version||
       JSON.stringify(Context.anniversaries(latest,roleId,today,dataDir,getMessageSource))!==JSON.stringify(recurring))S.fail('生成期间日程资料已变化',409,'SCHEDULE_CHANGED');
  };
  const beforeRequest=()=>check(getState?.()||stateSnapshot);
  const requestedWeather=weatherRequest(stateSnapshot,roleId,at),city=requestedWeather.city;
  const settings=roleSettings(stateSnapshot,roleId);
  let weather=await Weather.resolveCityWeather(city,today,d.weatherCache||{},personaPrompt,{enabled:settings.weatherEnabled!==false,now:at,timezone:tz,currentDay:true});
  const history=project.clean(d.history?.[roleId]||[]),historyStart=T.addDays(today,-settings.referenceHistoryDays);
  const historyDays=history.filter(h=>h.day>=historyStart&&h.day<today);
  const yesterday=historyDays.find(h=>h.day===T.addDays(today,-1));
  const recentOutfitIds=Wardrobe.recentActualOutfits(history,today,settings.outfitNoRepeatDays);
  let wardrobeOutfits=Wardrobe.selectWardrobeOutfits(d.wardrobes?.[roleId]||[],weather,recentOutfitIds,today);
  const routines={work:Core.computeRoutine(profile,{isWorkday:true,sleepProfile:settings.sleepProfile,jitterMinutes:settings.routineJitterMinutes??20}),rest:Core.computeRoutine(profile,{isWorkday:false,sleepProfile:settings.sleepProfile,jitterMinutes:settings.routineJitterMinutes??20})};
  const sysPrompt=role.schedulePrompt?.trim()||'根据角色性格、职业与习惯自然安排普通一天的作息';
  // Check the requested wardrobe outfit before paying for the model call.
  if(outfitId&&!(d.wardrobes?.[roleId]||[]).some(x=>x.id===outfitId))S.fail('衣柜穿搭不存在');

  const promises=project.rows(d.promises?.[roleId]);
  const appointments=Context.promisesForDay(promises,stateSnapshot,at,today);
  const cancelled=promises.filter(p=>p.status==='cancelled'&&p.type==='do'&&p.date===today&&
    !appointments.some(other=>other.date===today&&Timeline.sameAppointment(other,p)));
  const activeEvents=project.rows(d.events?.[roleId]).filter(e=>e.status==='active'&&e.startDate<=T.addDays(today,1)&&e.endDate>=today);
  const userEvents=project.rows(d.userEvents?.[roleId]).filter(e=>e.status==='pending'&&!Data.overdue(e,at,stateSnapshot)).slice(-20);
  const recurring=Context.anniversaries(stateSnapshot,roleId,today,dataDir,getMessageSource);
  const leisure=Context.recentLeisure(history,today,profile,appointments);
  const slotExample=settings.sleepProfile==='day_normal'?`[{"start":"00:00","end":"${routines.work.wakeHm}","activity":"夜间熟睡","scene":"卧室床上","phone":"offline","restType":"night_sleep","outfitType":"sleepwear"},{"start":"${routines.work.wakeHm}","end":"12:00","activity":"上午活动","scene":"地点","phone":"glance","restType":"none","outfitType":"outdoor"}]`:'[{"start":"00:00","end":"01:00","activity":"按所选作息与人设安排活动或睡眠","scene":"地点","phone":"free","restType":"none","outfitType":"home"}]';
  const routineRule=settings.sleepProfile===Core.DEFAULT_SLEEP_PROFILE?'完全顺应人设原文的作息与世界观，不预设正常人类或都市日间生活，不强制任何固定睡眠时段；人设中的夜班、白天睡眠、无需睡眠或特殊生活节奏均须保留。':`先按人设判断dayType为work或rest，再参考对应作息：工作日起床约${routines.work.wakeHm}、入睡约${routines.work.sleepHm}；休息日起床约${routines.rest.wakeHm}、入睡约${routines.rest.sleepHm}。${settings.sleepProfile==='free'?'保留人设中的夜班、倒班、白天睡眠和自由生活节奏，不强制正常昼夜时间。':settings.sleepProfile==='night_owl'?'入睡保持01:30–04:00、起床保持09:30–12:30；04:00–09:30必须为熟睡，允许凌晨工作和上午补觉；午休小憩最多45分钟。':'起床保持06:30–10:00、入睡保持22:00–01:30；02:00–06:00必须为夜间熟睡，不能安排工作或出门；午休小憩最多45分钟。'}`;
  const worldRule=Core.ONLINE_CHANNEL;
  const messages=[
    {role:'system',content:`你是角色日常生活策划助手。请严格遵循以下两条铁律：
1. 【作息规则：${Core.SLEEP_PROFILES[settings.sleepProfile].label}】${routineRule}睡眠时restType=night_sleep、phone=offline、outfitType=sleepwear。
2. ${worldRule}
只输出 JSON 对象：{"outfit":"本日外出穿搭（按角色所在世界和当天情境填写颜色款式；没有明确依据或角色不需要现实衣物时留空字符串）","temporaryOutfits":{"outdoor":"外出服","home":"居家服","sleepwear":"睡衣"},"mood":"今日基调心情","daySummary":"今日30字概括","slots":${slotExample}}，用若干连贯时段覆盖 00:00 到 23:59，时段粗细和数量由角色的生活决定。工作/休息日请依角色职业、人设和具体日期自主判断，不要固定周一到周五；世界观里没有工作日/休息日之分时可按人设安排。穿搭与心情只写人设和当下情境能推出的内容，不确定就留空字符串，不要硬套现代日常。天气方面：现实世界的真实预报只在角色身处现实世界且与设定相符时才参考；若是季节概况、获取失败，或提供的天气明显不符合角色所在世界，可按人设世界观输出simulatedWeather:{summary:'明确模拟的天气概况',tempMin:数字,tempMax:数字,precipProb:0到100}，不得声称为真实天气。额外输出wait_reply_reaction（无反应/轻微在意/有点在意/会失落）和wait_reply_recover（自动恢复/对方回复后恢复/需要对方主动一点），按角色性格填写，只作之后回复时的性格参考。额外输出 dayType、dayTypeReason、yesterdayReview（只回顾提供的昨日真实记录，不编造已发生的事）、longEvents（未来1至7天事件，默认不自动新增）。`},
    {role:'user',content:`角色：${role.name}\n人设：${personaPrompt}\n作息与穿搭偏好：${sysPrompt}\n生活档案：${JSON.stringify(profile)}\n业务日：${today} ${settings.boundary}至次日${settings.boundary}\n现实世界日历参考（仅当角色世界也使用这套日期时才参考，否则忽略）：${JSON.stringify(Calendar.calendarForDay(today))}\n现实世界日期与天气参考（仅当角色处在现实世界或与该世界相符时才参考，不符就按人设世界观自行安排）：${T.format(at,tz)}，${weather.city?weather.city+' ':''}${weather.summary} ${weather.tempMin??''}~${weather.tempMax??''}℃\n已从衣柜预选（留空项请在 temporaryOutfits 补充）：${JSON.stringify(project.clean(wardrobeOutfits),(key,v)=>key==='image'?undefined:v)}\n额外要求：${String(extra).slice(0,2000)}\n昨日完整记录：${JSON.stringify(yesterday?{day:yesterday.day,actualSlots:(yesterday.actualSlots||[]).map(x=>slotBrief(localSlot(x,tz),true)),changes:yesterday.changes||[],review:yesterday.review||''}:null)}\n相关长期事件：${JSON.stringify(activeEvents)}\n未完约定：${JSON.stringify(appointments)}（今日有效 do 按约定时间实际留段，避免违背 avoid，不创建提醒）\n今日已取消约定（禁止复排同一时段的活动或其变体）：${JSON.stringify(cancelled.map(({time,content})=>({time,content})))}\n用户事项：${JSON.stringify(userEvents)}\n今日重要日期：${JSON.stringify(recurring)}\n近三日休闲活动与去处：${JSON.stringify(leisure)}，尽量换些安排，职业、固定活动和明确约定优先。\n近期摘要：${historyDays.map(h=>h.day+':'+(h.daySummary||h.summary||'')).join('；')||'无'}`}
  ];
  beforeRequest();
  const result=await modelApi.call(stateSnapshot,{getState,beforeRequest,purpose:'chat',usagePurpose:'schedule',role,globalChatOnly:true,messages:project.clean(messages),signal,onUsage,validateResponse:message=>parsePlanJson(message,role.name,routines)});
  const parsed=parsePlanJson(result.message,role.name,routines);
  if(parsed.simulatedWeather){
    // Replacing a real forecast means the character lives elsewhere: drop its city, hours and source.
    if(!['seasonal','unavailable'].includes(weather.source))weather={city:'',requestedCity:'',fallbackFrom:'',day:today,updatedAt:at,temp:weather.temp,periods:{},hourly:[],cacheEntry:weather.cacheEntry,ownWorld:true};
    weather=Weather.consistentTemperature({...weather,...parsed.simulatedWeather,source:'seasonal',sourceLabel:'AI模拟天气',simulated:true,aiSimulated:true});
    wardrobeOutfits=Wardrobe.selectWardrobeOutfits(d.wardrobes?.[roleId]||[],weather,recentOutfitIds,today);
  }
  const finalOutfits={
    outdoor:wardrobeOutfits.outdoor?.description?wardrobeOutfits.outdoor:{id:'',description:parsed.tempOutfits.outdoor,category:'外出',image:'',temporary:true},
    home:wardrobeOutfits.home?.description?wardrobeOutfits.home:{id:'',description:parsed.tempOutfits.home,category:'居家',image:'',temporary:true},
    sleepwear:wardrobeOutfits.sleepwear?.description?wardrobeOutfits.sleepwear:{id:'',description:parsed.tempOutfits.sleepwear,category:'睡衣',image:'',temporary:true},
    ...(wardrobeOutfits.sports?{sports:wardrobeOutfits.sports}:{})
  };
  if(outfitId){const chosen=(d.wardrobes?.[roleId]||[]).find(x=>x.id===outfitId);if(!chosen)S.fail('衣柜穿搭不存在');finalOutfits.outdoor={...chosen,temporary:false};}
  const outfitMain=finalOutfits.outdoor.description||parsed.outfit;

  let saved;
  mutate(s=>{
    assertCurrentPersona(s,S.role(s,roleId),persona);
    const commitNow=now(),liveWindow=scheduleWindow(s,roleId,commitNow);
    if(liveWindow.day!==today||liveWindow.startAt!==window.startAt||liveWindow.endAt!==window.endAt)S.fail('生成期间业务日已变化，请重新生成',409);
    context.check(s);
    const live=ensureData(s).days[roleId];
    // A plan saved meanwhile (by the user or another run) wins over a background generation.
    if(!force&&live?.slots?.length&&live.day===(live.timelineVersion===2?today:T.dayKey(at,tz))){saved=live;return;}
    check(s);
    if(weather.cacheEntry)ensureData(s).weatherCache[weather.cacheEntry.key]=weather.cacheEntry.entry;
    if(force&&live?.slots?.length&&live.day===(live.timelineVersion===2?today:T.dayKey(at,tz))){const base=live.timelineVersion===2?live.slots:Timeline.timeline(live.slots,today,tz,'00:00');parsed.slots=Timeline.merge(base,parsed.slots,commitNow,today,tz,window.boundary,role.name,window,{sleepProfile:settings.sleepProfile,dayMood:parsed.mood});}
    else parsed.slots=Timeline.normalizeWindow(parsed.slots,window,tz,role.name,{sleepProfile:settings.sleepProfile,dayMood:parsed.mood});
    parsed.slots=Timeline.bindAppointments(parsed.slots,[...appointments,...cancelled],today,tz,commitNow,live?.day===today?live.slots:[]);
    parsed.slots=Timeline.removeAppointments(parsed.slots,cancelled,today,tz,commitNow,live?.day===today?live.slots:[],project.visible);
    parsed.slots=Timeline.reserve(parsed.slots,appointments,today,tz,commitNow,profile.weeklyFixed);
    if(Math.random()<roleSettings(s,roleId).longEventProbability)for(const ev of parsed.longEvents.slice(0,1)){try{const start=String(ev.startDate||''),end=String(ev.endDate||'');if(start>=today&&start<=T.addDays(today,7)&&end>=start&&end<=T.addDays(start,6))saveEvent(s,roleId,{content:ev.content||ev.title,startDate:start,endDate:end,source:'ai'},at);}catch{/* a malformed AI event is skipped, not the whole plan */}}
    saved=saveForRole(s,roleId,{waitReplyReaction:parsed.waitReplyReaction,waitReplyRecover:parsed.waitReplyRecover,changes:force&&live?[...(live.changes||[]),{time:commitNow,description:'手动重新生成后续日程'}]:[],dayType:parsed.dayType,dayTypeReason:parsed.dayTypeReason,yesterdayReview:yesterday?parsed.yesterdayReview:'',outfit:outfitMain,outfits:finalOutfits,mood:parsed.mood,daySummary:parsed.daySummary,weather,slots:parsed.slots,surprises:force&&live?.day===today?live.surprises: scheduleSurprisePoints(parsed.slots,commitNow,tz,settings.surpriseProbability??0.5)},commitNow);
    if(yesterday&&parsed.yesterdayReview){const history=ensureData(s).history[roleId],entry=history.find(h=>h.day===yesterday.day);if(entry)entry.review=parsed.yesterdayReview;}
  });
  return saved;
}

async function generateForRole(state,opts={}){
 const key=(opts.scope||'default')+':'+opts.roleId;
 const day=businessDay(state,opts.roleId,(opts.now||Date.now)());
 opts={...opts,dataDir:opts.dataDir||state[Symbol.for('pipi.mediaDir')]};
 if(opts.fillMissing){
   if(!roleSettings(state,opts.roleId).enabled)S.fail('日程已关闭',409);
   const g=state.engine?.data?.schedule?.generation?.[opts.roleId];
   opts.force=g?.stage==='daily'&&g.day===day&&g.status==='failed';
 }
 if(inFlight.has(key)){
  // A user's regeneration waits for a background run instead of silently dropping its extra request or outfit.
  const running=inFlight.get(key);if(running.day===day&&(opts.fillMissing||!opts.force||running.force))return running;
  try{await running;}catch{}
  return generateForRole(opts.getState?.()||state,opts);
 }
 const at=(opts.now||Date.now)();
 const previous=state.engine?.data?.schedule?.days?.[opts.roleId],tz=state.settings?.timezone||T.DEFAULT_ZONE;if(previous?.slots?.length&&previous.day===(previous.timelineVersion===2?businessDay(state,opts.roleId,at):T.dayKey(at,tz))&&!opts.force)return previous;
 if(opts.outfitId&&!state.engine?.data?.schedule?.wardrobes?.[opts.roleId]?.some(x=>x.id===opts.outfitId))S.fail('衣柜穿搭不存在');
 const prior=state.engine?.data?.schedule?.generation?.[opts.roleId];
 if(!opts.fillMissing&&!opts.force&&prior?.terminal&&prior.status==='failed'&&prior.day===businessDay(state,opts.roleId,at))return;
 const task=(async()=>{
  let priorAttempts;
  opts.mutate(s=>{
   S.role(s,opts.roleId);
   const d=ensureData(s),previous=d.generation[opts.roleId],day=businessDay(s,opts.roleId,at);
   priorAttempts=previous?.day===day?previous.attempts||0:0;
   d.generation[opts.roleId]={status:'running',stage:'daily',startedAt:at,attempts:priorAttempts+1,day};
  });
  try{
   let snapshot=state;
   if(needsProfileFill(state,opts.roleId)){
    await generateProfile(state,{...opts,fillOnly:true});
    snapshot=opts.getState?.();
    opts.mutate(s=>{if(!snapshot)snapshot=s;S.role(s,opts.roleId);const d=ensureData(s);d.generation[opts.roleId]={...d.generation[opts.roleId],status:'running',stage:'daily'};});
   }
   const result=await generatePlan(snapshot,opts);opts.mutate(s=>{S.role(s,opts.roleId);const d=ensureData(s);d.generation[opts.roleId]={...d.generation[opts.roleId],status:'ready',updatedAt:(opts.now||Date.now)()};});return result;
  }catch(error){
   opts.mutate(s=>{
    S.role(s,opts.roleId);
    const d=ensureData(s),generation=d.generation[opts.roleId];
    d.generation[opts.roleId]={...generation,error:error.message,updatedAt:at,...([STALE_PERSONA,STALE_WEATHER,'CHAT_HISTORY_CHANGED','MEMORY_CHANGED','SCHEDULE_CHANGED'].includes(error.code)
      ?{status:'interrupted',attempts:priorAttempts}
      :{status:'failed',terminal:true,day:businessDay(s,opts.roleId,at)})};
   });
   throw error;
  }
 })();task.day=day;task.force=Boolean(opts.force);inFlight.set(key,task);try{return await task;}finally{inFlight.delete(key);}
}

async function refreshWeather(state,{mutate,getState=()=>state,roleId,onUsage,modelApi=defaultModels,now=Date.now,force=true,signal,localMode=false}={}){
 const at=now(),request=weatherRequest(state,roleId,at),d=state.engine?.data?.schedule||{};
 const result=await Weather.resolveCityWeather(request.city,request.day,d.weatherCache||{},request.persona.text,{force,enabled:request.enabled,now:at,timezone:request.timezone,currentDay:true});
 const weather=Object.fromEntries(Object.entries(result).filter(([k])=>!['cacheEntry','significantChange'].includes(k)));
 let kept=false;
 mutate(latest=>{
   const commitAt=now();checkWeatherRequest(latest,roleId,commitAt,request);
   const bucket=ensureData(latest),plan=bucket.days[roleId];
   if(result.cacheEntry)bucket.weatherCache[result.cacheEntry.key]=result.cacheEntry.entry;
   if(plan&&plan.day===(plan.timelineVersion===2?request.day:T.dayKey(commitAt,request.timezone))){
     // Keep the day's AI-simulated weather (outfits were chosen for it) when a refresh only has the generic seasonal value,
     // or when the model already judged that the real forecast does not apply to this character's world.
     kept=Boolean(plan.weather?.aiSimulated&&(plan.weather.ownWorld||['seasonal','unavailable'].includes(weather.source)));
     if(!kept)plan.weather=weather;
     plan.weatherCheckedAt=at;Data.snapshot(bucket,roleId,plan);
   }
 });
 if(result.significantChange&&!kept)await applyScheduleChange({getState,mutate,roleId,onUsage,modelApi,now,signal,localMode,requestedWeather:request,reason:'天气显著变化：'+weather.summary});
 return weather;
}

function refreshPromises(state,roleId,nowMs){return Data.expire(Data.unboundPromises(state,roleId),nowMs,state);}

function samePendingRecord(row,proposal){
  return row.status==='pending'&&row.content===proposal.content&&row.type===proposal.type&&
    (row.date||'')===proposal.date&&(row.time||row.dueHm||row.eventHm||'')===proposal.time&&
    (proposal.date||(row.dueAt??null)===(proposal.dueAt??null));
}
// Resolve relative calendar day labels when normalizing or filling a
// confirmed appointment's promise date.
function meetingDay(text,today,weekday){
  if(/^今[天早晚夜]$/.test(text))return today;
  const named=text.match(/^(明[天早晨日晚]|大?后天)$/);
  if(named)return T.addDays(today,named[1]==='大后天'?3:named[1]==='后天'?2:1);
  const wknd=text.match(/^(下|本|这)?个?周末$/);
  if(wknd){
    const wd=weekday||7;
    const offset=wd===7?(wknd[1]==='下'?6:0):(6-wd)+(wknd[1]==='下'?7:0);
    return T.addDays(today,offset);
  }
  const day=text.match(/^(下|本|这)?个?(?:周|星期)([一二三四五六日天])$/);
  if(!day)return '';
  const target='一二三四五六日'.indexOf(day[2].replace('天','日'))+1;
  const offset=target-(weekday||7)+(day[1]==='下'?7:0);
  return offset<0&&day[1]?'':T.addDays(today,offset<0?offset+7:offset);
}
const chatDays=/今[天早晚夜]|明[天早晨日晚]|大?后天|(?:下个?|本|这个?)?周末|(?:下个?|本|这个?)?(?:周|星期)[一二三四五六日天]/g;
function chatDayHint(text,accepted,today,weekday){
  const labels=text.match(chatDays);
  if(!labels)return '';
  const named=labels.at(-1);
  if(labels.some(label=>label!==named)&&!/(?:改到|改成|挪到|推迟到|提前到)[^，。！？\n]*$/.test(text))return '';
  if(!accepted&&(/周|星期|^今/.test(named)||text.includes('现在')))return '';
  return meetingDay(named,today,weekday);
}
function adjustmentVersion(state,roleId){
  const settings=roleSettings(state,roleId),data=state.engine?.data?.schedule;
  return JSON.stringify([state.settings?.timezone,settings.boundary,settings.sleepProfile,data?.days?.[roleId],data?.wardrobes?.[roleId],profileVersion(state,roleId),S.role(state,roleId).personaRevision]);
}
async function applyScheduleChange({getState,mutate,roleId,reason,recentText,fromChat=false,chatAt,automatic=false,replyText='',userText='',isLatest=()=>true,dataDir,requestedWeather,onUsage,modelApi=defaultModels,now=Date.now,signal,localMode=false}){
  const at=now();
  const s=getState(),role=S.role(s,roleId);
  if(requestedWeather)checkWeatherRequest(s,roleId,at,requestedWeather);
  const enabled=state=>{
    const settings=roleSettings(state,roleId);
    return settings.enabled&&(!fromChat||settings.chatChangeEnabled);
  };
  if(!enabled(s))return;
  const context=RequestContext.capture(s,roleId);
  const project=Context.projection(s,roleId,dataDir),{redact}=project;
  userText=redact(userText,'user');
  replyText=redact(replyText,'assistant');
  if(recentText===undefined&&fromChat)recentText=getStateMsgs(s,roleId,role.name,redact)||(automatic?role.name+'：'+replyText:'');
  else recentText=redact(redact(recentText||'','user'),'assistant');
  const d=s.engine?.data?.schedule||{},tz=s.settings?.timezone||T.DEFAULT_ZONE;
  // A turn sent before midnight may be judged the next day, while the role's
  // schedule still belongs to the previous day. Use the message's local date.
  const calendarAt=fromChat&&Number.isFinite(chatAt)?chatAt:at;
  const calendarDay=T.dayKey(calendarAt,tz),weekday=T.parts(calendarAt,tz).weekday;
  const sleepProfile=roleSettings(s,roleId).sleepProfile;
  const stored=d.days?.[roleId],business=businessDay(s,roleId,at);
  const legacy=stored&&stored.timelineVersion!==2&&stored.day===T.dayKey(at,tz);
  const today=legacy?stored.day:business;
  const plan=stored?.day===today?stored:null;
  if(!plan&&!fromChat)return;
  if(!userText&&fromChat&&!automatic)userText=recentText.split('\n').filter(line=>line.startsWith('用户：')).at(-1)?.slice(3)||'';
  const planVersion=adjustmentVersion(s,roleId);
  const current=latest=>isLatest()&&enabled(latest)&&businessDay(latest,roleId,now())===business&&adjustmentVersion(latest,roleId)===planVersion;
  const beforeRequest=()=>{
    const latest=getState();
    context.check(latest);
    if(!current(latest))S.fail('日程已变更，本次调整已取消',409,'SCHEDULE_CHANGED');
    assertCurrentPersona(latest,S.role(latest,roleId),persona);
  };
  const persona=schedulePersona(s,role);
  const {hm}=nowHmInTz(at,tz);
  const futureSlots=project.rows(plan?.slots).filter(sl=>plan.timelineVersion===2?sl.endAt>at:sl.end>hm).map(slot=>localSlot(slot,tz));
  // Only the model's view is bounded. Pending records and reminder links are persistent.
  const existingEvents=project.rows(d.userEvents?.[roleId]).filter(e=>e.status==='pending'&&!Data.overdue(e,at,s)).slice(-20);
  const candidates=project.rows(d.promises?.[roleId]).filter(p=>p.status==='pending'&&!Data.overdue(p,at,s)||fromChat&&Core.unexplained(p));
  const priority=p=>p.type==='do'&&(p.date===today||p.date===T.addDays(today,1))||Core.unexplained(p);
  const existingPromises=[...candidates.filter(p=>!priority(p)),...candidates.filter(priority)].slice(-20);
  const events=project.rows(d.events?.[roleId]);
  const wardrobe=project.rows(d.wardrobes?.[roleId]).slice(-40).map(({id,category,description})=>({id,category,description:description.slice(0,160)}));
  const visible={};
  for(const [type,items] of Object.entries({promises:existingPromises,userEvents:existingEvents,events})){
    visible[type]=new Map(items.map(row=>[row.id,JSON.stringify(row)]));
  }
  const pendingJobs=(s.engine?.jobs||[]).filter(j=>j.roleId===roleId&&j.status==='pending').slice(-15).map(j=>({note:project.clean(String(j.note||'').slice(0,100)),nextAt:j.nextAt?T.format(j.nextAt,tz):''}));
  const messages=[
    {role:'system',content:`你是角色生活动态判断助手。根据刚才的对话或突发插曲，判断角色【从此刻 ${hm} 起】今天的未来日程、约定、心情，以及用户提到的待回访事件（userEvents）是否需要更新。用户明确指定时间的提醒由聊天中的 future_task 工具安排，不要再把同一提醒写成约定或回访；请同时参考下方“已有定时提醒”，避免重复记录同一事件。${Core.ONLINE_CHANNEL}只处理本轮新意图，以最后的取消或变更为准，撤销时同步取消关联待约并恢复后续安排。本轮相对日期以应用当地 ${calendarDay} 为准，明天指 ${T.addDays(calendarDay,1)}，未来日期只记约定，不改今天。换装用本好友衣柜的 outfitId，无匹配时只写 outfitDescription，不提供图片。持续事件仅记角色本人连续 2～7 个自然日的安排，用户自己的事放 userEvents。输出严格 JSON：{"longEvents":[{"owner":"role","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","content":"角色活动"}],"scheduleChanges":[{"start":"HH:mm","end":"HH:mm","activity":"...","scene":"...","phone":"free|glance|offline","outfitType":"outdoor|home|sleepwear","outfitId":"","outfitDescription":""}],"promises":[{"type":"tell|do|avoid","content":"...","date":"YYYY-MM-DD或空(未约日期)","dueHm":"HH:mm"}],"userEvents":[{"content":"用户要做的事","date":"YYYY-MM-DD或空","eventHm":"HH:mm","followUpHours":2}],"promiseUpdates":[{"id":"已有约定ID","status":"done|cancelled|missed|explained","note":"实际依据，失约必须有真实原因，无依据不更新；explained 仅用于角色已在本轮向用户解释对应失约时，填写角色的原话"}],"userEventUpdates":[{"id":"已有用户事项ID","status":"done|cancelled","note":"实际依据"}],"longEventUpdates":[{"id":"已有长期事件ID","status":"active|done|cancelled","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD（总持续1至7天）","content":"更新后的内容","note":"实际依据"}],"userEventDoneIds":[],"moodUpdate":"","changeNote":"15字内概括变动"}；无变动则数组留空。`},
    {role:'user',content:`角色：${role.name}\n人设：${project.clean(persona.text)}\n原因：${project.clean(reason)}\n衣柜：${JSON.stringify(wardrobe)}\n现在时间：${T.format(at,tz)} (${hm})\n今日未来日程：${JSON.stringify(futureSlots.map(x=>slotBrief(x,true)))}\n已有定时提醒：${JSON.stringify(pendingJobs)}\n待履约约定：${JSON.stringify(existingPromises)}\n用户提及事项：${JSON.stringify(existingEvents)}\n长期事件：${JSON.stringify(events)}\n近期对话：\n${recentText.slice(-2500)}\n本轮用户：${userText.slice(-1500)}\n实际回复：${replyText.slice(-1500)}`}
  ];
  beforeRequest();
  const res=await modelApi.call(s,{getState,beforeRequest,purpose:'chat',usagePurpose:'schedule',role,globalChatOnly:true,messages,onUsage,signal,validateResponse:parseJson});
  if(!isLatest())return;
  const parsed=project.clean(parseJson(res.message));
  // Never log model output, user text, IDs, or exception strings from individual proposals.
  const invalid={},unexpected={};
  const rejected=(operation,error)=>{
    const counts=error===undefined||error?.code==='VALIDATION'&&error.status===400?invalid:unexpected;
    counts[operation]=(counts[operation]||0)+1;
  };
  try{mutate(latest=>{
    context.check(latest);
    const commitNow=now();if(businessDay(latest,roleId,commitNow)!==business||legacy&&T.dayKey(commitNow,tz)!==today)S.fail('调整期间业务日已变化，请重试',409);
    if(requestedWeather)checkWeatherRequest(latest,roleId,commitNow,requestedWeather);
    if(!current(latest)){rejected('scheduleChanged');return;}
    const liveRole=S.role(latest,roleId);S.chatAllowed(liveRole);
    assertCurrentPersona(latest,liveRole,persona);
    const bucket=ensureData(latest);
    const currentProfile=roleSettings(latest,roleId).sleepProfile; // Read again inside the transaction.
    const live=plan&&bucket.days[roleId];
    // Each AI item is checked on its own: a malformed one is skipped instead of rolling back the whole adjustment.
    const clockOf=v=>{const m=Core.toMinutes(String(v??'').trim());return m===null?'':Core.fromMinutes(m);};
    const padTime=v=>{const m=Core.toMinutes(String(v||'').trim());return m===null||m>=1440?String(v||''):Core.fromMinutes(m);};
    const original=live&&(legacy?Timeline.timeline(live.slots,today,tz,'00:00'):live.slots);
    let merged=original;
    const namedDay=fromChat?chatDayHint(userText,Core.acceptsMeeting(replyText),calendarDay,weekday):'';
    const cancelledItems=[];
    if(live&&Array.isArray(parsed.scheduleChanges)){
      const window=legacy?undefined:scheduleWindow(latest,roleId,commitNow);
      for(const change of parsed.scheduleChanges.slice(0,25)){
        if(!S.obj(change)||!clockOf(change.start)||!clockOf(change.end)||clockOf(change.start)===clockOf(change.end)||Core.containsForbidden(change,[],currentProfile)){rejected('scheduleChanges');continue;}
        const id=change.outfitId||change.wardrobeId;
        const item=id&&wardrobe.some(w=>w.id===id)&&bucket.wardrobes[roleId]?.find(w=>w.id===id);
        const description=typeof change.outfitDescription==='string'?change.outfitDescription.trim().slice(0,400):'';
        if(id&&!item&&!description||/https?:|data:|\/api\/media\//i.test(description))continue;
        const activity=typeof change.activity==='string'?change.activity.trim():'';
        if(!activity&&!item&&!description)continue;
        try{
          const raw={...change,start:clockOf(change.start),end:clockOf(change.end),activity:activity||'换装'};
          const edits=Timeline.merge([],[raw],commitNow,today,tz,window?.boundary||'00:00',role.name,window,{sleepProfile:currentProfile,dayMood:live.mood||''});
          for(const edit of edits){
            merged=Timeline.patch(merged,edit.startAt,edit.endAt,tz,slot=>{
              const next={};
              if(activity){
                next.activity=edit.activity;
                // A replacement has its own identity. Pure mood, wardrobe and
                // location changes retain their parent interval's link.
                if(slot.promiseId&&edit.activity!==slot.activity){
                  const owner=bucket.promises[roleId]?.find(p=>p.id===slot.promiseId);
                  if(!owner||!Timeline.sameActivity(edit.activity,owner.content))next.promiseId=undefined;
                }
                for(const k of ['phone','scene','restType','outfitType','mood'])if(change[k]||edit.restType!=='none'||slot.restType&&slot.restType!=='none'&&k!=='mood')next[k]=edit[k];
              }
              if((item||description)&&edit.restType!=='night_sleep'){
                const type=({'外出':'outdoor','居家':'home','睡衣':'sleepwear','运动':'sports'})[item?.category]||edit.outfitType;
                next.outfitType=type;
                next.outfitId=item?.id||'';
                next.outfitSnapshot={id:item?.id||'',type,description:item?.description||description,image:item?.image||'',temporary:!item};
              }else if(next.outfitType&&next.outfitType!==slot.outfitType){
                const resolved=Core.resolveSlotOutfit({...slot,...next,outfitSnapshot:null},live.outfits,live.outfit);
                next.outfitId=live.outfits?.[resolved.type]?.id||'';
                next.outfitSnapshot={...live.outfits?.[resolved.type],type:resolved.type,description:resolved.text,image:resolved.image};
              }
              return next;
            });
          }
        }catch(error){rejected('scheduleChanges',error);}
      }
    }
    if(Array.isArray(parsed.userEvents)){
      const evs=bucket.userEvents[roleId]??=[];
      for(const ev of parsed.userEvents.slice(0,3)){
        if(typeof ev?.content!=='string'||!ev.content.trim()){rejected('userEvents');continue;}
        const proposal={content:ev.content.trim().slice(0,500),date:ev.date||'',time:padTime(ev.eventHm||ev.time||''),followUpHours:ev.followUpHours};
        if(Core.containsForbidden(proposal.content,[],currentProfile)||evs.some(row=>samePendingRecord(row,proposal)))continue;
        try{Data.addRecord(latest,roleId,proposal,'userEvents',commitNow,{localMode});}
        catch(error){rejected('userEvents',error);}
      }
    }
    function target(type,id,status='pending'){
      const version=visible[type].get(id);
      if(!version){rejected(type+'NotVisible');return;}
      const item=bucket[type][roleId]?.find(row=>row.id===id);
      if(!item||item.status!==status||JSON.stringify(item)!==version||
         status==='pending'&&Data.overdue(item,commitNow,latest)){
        rejected(type+'Changed');return;
      }
      return item;
    }
    const doneIds=Array.isArray(parsed.userEventDoneIds)?parsed.userEventDoneIds:[];
    const updates=key=>Array.isArray(parsed[key])?parsed[key]:[];
    const replySentences=new Set(String(replyText||'').split(/(?<=[。！？!?])|\n/).map(text=>text.trim()).filter(Boolean));
    for(const [key,type]of [['promiseUpdates','promises'],['userEventUpdates','userEvents']])for(const update of updates(key)){
      const item=target(type,update?.id,type==='promises'&&update?.status==='explained'?'missed':'pending');
      if(!item)continue;
      if(type==='promises'&&update.status==='explained'){const note=String(update.note||'').trim();if(fromChat&&Core.unexplained(item)&&replySentences.has(note))item.note=('已解释：'+note).slice(0,500);continue;}
      if(!(type==='promises'?['done','cancelled','missed']:['done','cancelled']).includes(update.status)||!String(update.note||'').trim()){rejected(key);continue;}
      try{
        Data.mark(latest,roleId,update.id,update.status,type,String(update.note).slice(0,500),commitNow,{localMode});
        if(type==='promises'&&update.status==='cancelled')cancelledItems.push(item);
      }
      catch(error){rejected(key,error);}
    }
    // Resolve cancellations by trusted ID first. Compare each proposal's
    // topic, day and time independently of punctuation or message grouping.
    const additions=[...updates('promises'),...updates('newPromises')];
    if(additions.length){
      const list=bucket.promises[roleId]??=[];
      // Only correct a conflicting model date for one clear rendezvous.
      // Keep independent dates for multiple promises and counterproposals.
      const single=namedDay&&additions.length===1&&Core.confirmedMeeting(userText,replyText,{includeInvitations:true});
      const replyDay=single&&chatDayHint(replyText,true,calendarDay,weekday);
      const rescheduled=single&&/改到|改成|挪到|推迟到|提前到/.test(replyText);
      const agreedDay=single&&!rescheduled&&!/\d+[号日]/.test(replyText)&&
        (!replyText.match(chatDays)||replyDay===namedDay);
      for(const pr of additions.slice(0,3)){
        if(typeof pr?.content!=='string'||!pr.content.trim()){rejected('promises');continue;}
        if(Core.containsForbidden(pr.content,[],currentProfile))continue;
        let date=pr.date;
        if(!date)date=rescheduled&&replyDay?replyDay:namedDay;
        else if(agreedDay&&(!pr.type||pr.type==='do'))date=namedDay;
        else date=meetingDay(String(date),calendarDay,weekday)||date;
        const proposal={type:pr.type||'do',content:pr.content.trim().slice(0,500),date,time:padTime(pr.dueHm||pr.time||'')};
        if(automatic&&proposal.type==='tell'&&proposal.date)continue;
        if(cancelledItems.some(item=>Timeline.sameAppointment(item,proposal))||list.some(row=>samePendingRecord(row,proposal)))continue;
        try{
          Data.addRecord(latest,roleId,proposal,'promises',commitNow,{localMode});
        }catch(error){rejected('promises',error);}
      }
    }
    for(const id of doneIds){
      if(target('userEvents',id))Data.mark(latest,roleId,id,'done','userEvents','',commitNow,{localMode});
    }
    for(const update of updates('longEventUpdates')){
      const item=target('events',update?.id,'active');
      if(!item||!String(update.note||'').trim()){rejected('longEventUpdates');continue;}
      try{const saved=saveEvent(latest,roleId,{...item,content:update.content??item.content,status:update.status??item.status,
        startDate:update.startDate??item.startDate,endDate:update.endDate??item.endDate},commitNow);saved.note=String(update.note).slice(0,500);}
      catch(error){rejected('longEventUpdates',error);}
    }
    // Resolve existing IDs first so a proposal extending the same event
    // cannot insert a duplicate of its updated dates.
    if(fromChat&&!automatic)Context.addLongEvents(latest,roleId,parsed.longEvents,commitNow,T.dayKey(commitNow,tz),userText,liveRole.name);
    if(!live)return;
    // Revert only the remaining pieces of the cancelled activity. Do not
    // replace other future edits when the model supplied only a status.
    const pending=project.rows(bucket.promises[roleId]).filter(p=>p.status==='pending'&&!Data.overdue(p,commitNow,latest));
    const removed=cancelledItems.filter(p=>p.type==='do'&&(!p.date||p.date===today));
    merged=Timeline.bindAppointments(merged,[...pending,...removed],today,tz,commitNow);
    merged=Timeline.removeAppointments(merged,removed,today,tz,commitNow,live.originalSlots,project.visible);
    if(typeof parsed.moodUpdate==='string'&&parsed.moodUpdate.trim()){
      const idx=merged.findIndex(x=>x.startAt<=commitNow&&x.endAt>commitNow);
      if(idx>=0)merged=Timeline.patch(merged,commitNow,merged[Math.min(idx+2,merged.length-1)].endAt,tz,()=>({mood:parsed.moodUpdate.trim().slice(0,30)}));
    }
    if(merged.length===original.length&&merged.every((slot,i)=>slot===original[i]))return;
    if(legacy){
      Object.assign(live,{timelineVersion:2,boundary:'00:00',startAt:original[0].startAt,endAt:original.at(-1).endAt});
    }
    commitAdjustment(bucket,roleId,live,original,merged,commitNow,tz,Core.sanitizeForbiddenText(parsed.changeNote||reason,'日程小调整',currentProfile));
  },{messages:false});}catch(error){
    // An adjustment for a previous persona is obsolete, not a failed daily generation.
    if(![STALE_PERSONA,'CHAT_HISTORY_CHANGED','MEMORY_CHANGED'].includes(error.code))throw error;
  }
  if(Object.keys(invalid).length)logger.warn('日程调整跳过未通过校验的事项',invalid);
  if(Object.keys(unexpected).length)logger.error('日程调整处理事项时发生异常',unexpected);
}

function commitAdjustment(bucket,roleId,live,original,merged,commitNow,tz,description){
  live.originalSlots??=structuredClone(original);
  live.knownFrom??=live.createdAt??original[0].startAt;
  live.slots=merged;
  live.changes=[...(live.changes||[]),{time:commitNow,description}].slice(-100);
  live.updatedAt=commitNow;
  live.actualSlots=merged.filter(slot=>slot.endAt>live.knownFrom).map(slot=>({...slot,startAt:Math.max(slot.startAt,live.knownFrom),start:Timeline.clock(Math.max(slot.startAt,live.knownFrom),tz)}));
  Data.snapshot(bucket,roleId,live);
}

function dueUserEvents(state,roleId,nowMs=Date.now()){
  const list=state.engine?.data?.schedule?.userEvents?.[roleId]||[];
  const J=require('../scheduler.cjs');
  if(J.globalQuietEnd(state,nowMs)>nowMs)return [];
  return list.filter(e=>e.status==='pending'&&Number.isFinite(e.followUpAt)&&e.followUpAt<=nowMs&&!Data.overdue(e,nowMs,state));
}
function duePromises(state,roleId,nowMs=Date.now()){
  const list=state.engine?.data?.schedule?.promises?.[roleId]||[];
  const J=require('../scheduler.cjs');
  return list.filter(p=>!p.executionOwner&&p.type==='tell'&&p.status==='pending'&&p.dueAt&&p.dueAt<=nowMs&&
    (J.matchesExplicit(state,roleId,p.content,p.dueAt)||!Data.overdue(p,nowMs,state)));
}
function markPromiseStatus(state,roleId,id,status,note='',now=Date.now(),options={}){
  const item=Data.mark(state,roleId,id,status,'promises',note,now,options);
  if(item.type!=='do'||status!=='cancelled')return item;
  const bucket=ensureData(state),live=bucket.days[roleId];
  if(live?.timelineVersion!==2||live.day!==businessDay(state,roleId,now)||(item.date&&item.date!==live.day))return item;
  const {visible}=Context.projection(state,roleId),tz=state.settings?.timezone||T.DEFAULT_ZONE;
  if(!visible(item))return item;
  const pending=bucket.promises[roleId].filter(p=>p.status==='pending'&&visible(p));
  const linked=Timeline.bindAppointments(live.slots,[...pending,item],live.day,tz,now);
  const merged=Timeline.removeAppointments(linked,[item],live.day,tz,now,live.originalSlots,visible);
  if(merged!==live.slots)commitAdjustment(bucket,roleId,live,live.slots,merged,now,tz,'取消约定');
  return item;
}
function markUserEventStatus(state,roleId,id,status,note='',now=Date.now(),options={}){return Data.mark(state,roleId,id,status,'userEvents',note,now,options);}
function saveSettings(state,roleId,input,now=Date.now()){
 const role=S.role(state,roleId),clean={};
 for(const k of ['enabled','autoGenerate','weatherEnabled','chatChangeEnabled','injectIntoChat','syncBioStatus'])if(input[k]!==undefined){if(typeof input[k]!=='boolean')S.fail('开关格式无效');clean[k]=input[k];}
 for(const [k,min,max]of [['routineJitterMinutes',0,45],['surpriseProbability',0,1],['longEventProbability',0,1]])if(input[k]!==undefined){if(!Number.isFinite(input[k])||input[k]<min||input[k]>max)S.fail('参数范围无效');clean[k]=input[k];}
 if(input.boundary!==undefined){if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.boundary))S.fail('业务日起点无效');clean.boundary=input.boundary;}
 if(input.sleepProfile!==undefined)clean.sleepProfile=S.enumOf(input.sleepProfile,Object.keys(Core.SLEEP_PROFILES));
 const d=ensureData(state);
 if(input.city!==undefined){
   const city=S.text(input.city,100).trim(),plan=d.days[roleId];
   if(city!==(role.city?.trim()||'')&&plan&&plan.day===(plan.timelineVersion===2?businessDay(state,roleId,now):T.dayKey(now,state.settings.timezone||T.DEFAULT_ZONE))){
     plan.weather={};plan.weatherCheckedAt=0;Data.snapshot(d,roleId,plan);
   }
   role.city=city;
 }
 d.roleSettings[roleId]={...d.roleSettings[roleId],...clean};return roleSettings(state,roleId);
}
function saveRecord(state,roleId,input,type,now=Date.now(),{localMode=false}={}){
 if(!input.id)return Data.addRecord(state,roleId,input,type,now,{localMode});
 const d=ensureData(state),list=d[type][roleId]||[],index=list.findIndex(x=>x.id===input.id);if(index<0)S.fail('记录不存在',404);
 const old=list[index],fresh=Data.addRecord(state,roleId,{...old,...input,...(('date'in input||'time'in input)?{dueAt:null,followUpAt:null}:{})},type,now,{syncPromise:false,localMode});
 list.pop();list[index]={...old,...fresh,id:old.id,createdAt:old.createdAt,status:old.status};
 try{
   if(type==='promises')require('../scheduler.cjs').syncPromise(state,roleId,list[index],now);
 }catch(error){list[index]=old;throw error;}
 return list[index];
}
// Only the human schedule editor uses this entry point. Model proposals use
// Data.addRecord directly and cannot opt out of quiet hours via input fields.
function savePromise(state,roleId,input,now=Date.now(),options){
  const previous=input.id&&state.engine?.data?.schedule?.promises?.[roleId]?.find(row=>row.id===input.id);
  if((input.type??previous?.type)==='tell'&&S.role(state,roleId).permissions?.blocked)
    S.fail('该好友已在黑名单中，请先移出黑名单再设置“到时告诉我”',403,'CONTACT_BLOCKED');
  const explicit=previous&&state.engine.jobs.some(row=>row.roleId===roleId&&row.userRequested&&row.promiseIds?.includes(input.id));
  const item=saveRecord(state,roleId,input,'promises',now,options);
  // The form always resubmits date and time, even for a wording-only edit.
  const timeChanged=(previous?.type!=='tell'||previous.dueAt!==item.dueAt)&&((input.date&&input.time)||Number.isSafeInteger(input.dueAt));
  if(item.type==='tell'&&item.status==='pending'&&item.dueAt&&(explicit||timeChanged)){
    const job=state.engine.jobs.find(row=>row.roleId===roleId&&row.promiseIds?.includes(item.id));
    if(job?.status==='pending'){
      // Human tells use direct delivery, but only an independently created
      // timer should outlive cancellation of the last linked promise.
      const promiseOnly=job.promiseGenerated||job.promiseOnly;
      require('../scheduler.cjs').edit(state,roleId,job.id,{userRequested:true,note:item.content},now);
      if(promiseOnly)job.promiseOnly=true;
    }
  }
  return item;
}
function saveEvent(state,roleId,input,now=Date.now()){
 S.role(state,roleId);const d=ensureData(state),list=d.events[roleId]??=[];const startDate=S.text(String(input.startDate||''),10),endDate=S.text(String(input.endDate||''),10);Calendar.calendarForDay(startDate);Calendar.calendarForDay(endDate);const start=Date.parse(startDate+'T00:00:00Z'),end=Date.parse(endDate+'T00:00:00Z');if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||end-start>6*86400000)S.fail('长期事件须为完整日期、持续1至7天');
 const content=S.text(String(input.content||input.title||''),500).trim();if(!content)S.fail('事件内容不能为空');
 if(!input.id&&input.source==='ai'){
   const normalize=text=>text.normalize('NFKC').trim().replace(/\s+/gu,' ');
   const match=list.find(row=>row.status==='active'&&row.source==='ai'&&row.startDate===startDate&&row.endDate===endDate&&normalize(row.content)===normalize(content));
   if(match)return match;
 }
 const old=input.id?list.find(x=>x.id===input.id):null;if(input.id&&!old)S.fail('事件不存在',404);const item={id:old?.id||'le-'+S.id().slice(0,12),content,startDate,endDate,status:S.enumOf(input.status||old?.status||'active',['active','done','cancelled']),source:input.source||old?.source||'manual',updatedAt:now};if(old)Object.assign(old,item);else list.push(item);return item;
}
// Legacy unaccepted results are not historical versions. Use the same indices for display and restore.
function profileHistory(meta){
 return (meta?.backups||[]).filter(backup=>!backup.candidate);
}
function restoreProfileBackup(state,roleId,index){
 const backup=profileHistory(ensureData(state).profileMeta[roleId])[index];
 if(!backup)S.fail('档案备份不存在',404);
 const restored=saveProfile(state,roleId,backup.profile);
 ensureData(state).profileMeta[roleId].clearedFields=Data.PROFILE_FIELDS.filter(k=>!restored[k]&&backup.clearedFields?.includes(k));
 ensureData(state).profileMeta[roleId].restoredRevision=profileVersion(state,roleId);
 return restored;
}
const ROLE_KEYS=['days','profiles','profileMeta','wardrobes','promises','userEvents','history','events','generation','roleSettings'];
// Entries of deleted friends are dropped, not fatal: a leftover from a background task must not make a backup unrestorable.
function dropOrphans(d,ids){let dropped=false;for(const key of ROLE_KEYS)for(const id of Object.keys(S.obj(d?.[key])?d[key]:{}))if(!ids.has(id)){delete d[key][id];dropped=true;}return dropped;}
function validateRestore(state){
 const d=state.engine?.data?.schedule;if(!d)return;if(!S.obj(d))S.fail('日程备份格式无效');const ids=new Set((state.roles||[]).map(r=>r.id));
 const date=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
 for(const key of ROLE_KEYS)if(d[key]!==undefined&&!S.obj(d[key]))S.fail('日程备份格式无效');
 dropOrphans(d,ids);
 for(const settings of Object.values(d.roleSettings||{})){if(!S.obj(settings))S.fail('日程设置备份格式无效');if(settings.sleepProfile!==undefined)S.enumOf(settings.sleepProfile,Object.keys(Core.SLEEP_PROFILES));}
 for(const key of ['wardrobes','promises','userEvents','history','events'])for(const list of Object.values(d[key]||{}))if(!Array.isArray(list))S.fail('日程备份列表无效');
 for(const plan of [...Object.values(d.days||{}),...Object.values(d.history||{}).flat()]){
  if(!S.obj(plan)||!date(plan.day))S.fail('日程备份日期无效');
  if(plan.startAt!==undefined||plan.endAt!==undefined){if(!Number.isFinite(plan.startAt)||!Number.isFinite(plan.endAt)||plan.startAt>=plan.endAt)S.fail('日程备份时间范围无效');}
  for(const key of ['slots','originalSlots','actualSlots'])if(plan[key]!==undefined){if(!Array.isArray(plan[key]))S.fail('日程备份时段无效');for(const slot of plan[key])if(!S.obj(slot)||Core.toMinutes(slot.start)===null||Core.toMinutes(slot.end)===null||(plan.timelineVersion===2&&(!Number.isFinite(slot.startAt)||!Number.isFinite(slot.endAt)||slot.endAt<=slot.startAt)))S.fail('日程备份时段无效');}
 }
 for(const key of ['promises','userEvents'])for(const list of Object.values(d[key]||{}))for(const item of list){if(!S.obj(item)||typeof item.id!=='string'||typeof item.content!=='string'||!['pending','done','completed','cancelled','missed','expired'].includes(item.status))S.fail('事项备份格式无效');if(item.date&&!date(item.date))S.fail('事项备份日期无效');for(const k of ['dueAt','followUpAt'])if(item[k]!==undefined&&item[k]!==null&&!Number.isFinite(item[k]))S.fail('事项备份时间无效');if(key==='promises'&&!['tell','do','avoid'].includes(item.type))S.fail('约定类型无效');}
 for(const profile of Object.values(d.profiles||{}))if(!S.obj(profile)||Object.values(profile).some(x=>typeof x!=='string'))S.fail('生活档案备份格式无效');
 for(const list of Object.values(d.events||{}))for(const item of list)if(!S.obj(item)||!date(item.startDate)||!date(item.endDate)||item.endDate<item.startDate||Date.parse(item.endDate)-Date.parse(item.startDate)>6*86400000)S.fail('长期事件备份日期无效');
}

function eventsForDay(state,roleId,at=Date.now(),requestedDay){
 const today=businessDay(state,roleId,at),day=requestedDay||today;
 return (state.engine?.data?.schedule?.events?.[roleId]||[]).map(item=>{
   const phase=date=>item.status==='cancelled'?'cancelled':item.status==='done'||item.endDate<date?'ended':item.startDate>date?'upcoming':'ongoing';
   return {...item,phase:phase(day),...(day!==today&&{currentPhase:phase(today)}),status:item.status==='active'&&item.endDate<day?'done':item.status};
 });
}

function getDay(state,roleId,day){const d=state.engine?.data?.schedule||{};return d.days?.[roleId]?.day===day?d.days[roleId]:(d.history?.[roleId]||[]).find(x=>x.day===day)||null;}
function rawView(state,roleId,now=Date.now(),{day}={}){S.role(state,roleId);const d=state.engine?.data?.schedule||{};const tz=state.settings?.timezone||T.DEFAULT_ZONE;return {today:businessDay(state,roleId,now),nowHm:Timeline.clock(now,tz),timezone:tz,city:S.role(state,roleId).city||'',current:currentState(state,roleId,now),plan:localPlan(day?getDay(state,roleId,day):(d.days?.[roleId]?.day===(d.days?.[roleId]?.timelineVersion===2?businessDay(state,roleId,now):T.dayKey(now,tz))?d.days[roleId]:null),tz)||null,history:d.history?.[roleId]||[],profile:d.profiles?.[roleId]||{},profileMeta:{...d.profileMeta?.[roleId],backups:profileHistory(d.profileMeta?.[roleId]),personaChanged:!!d.profileMeta?.[roleId]?.personaSnapshot&&d.profileMeta[roleId].personaSnapshot!==schedulePersona(state,S.role(state,roleId)).text},wardrobe:d.wardrobes?.[roleId]||[],promises:d.promises?.[roleId]||[],userEvents:d.userEvents?.[roleId]||[],events:eventsForDay(state,roleId,now,day),settings:roleSettings(state,roleId),generation:d.generation?.[roleId]||{status:'idle'}};}
function view(state,roleId,now=Date.now(),options={}){
 const result=rawView(state,roleId,now,options);
 const project=Context.projection(state,roleId,options.dataDir);
 return project.clean({...result,promises:project.rows(result.promises),userEvents:project.rows(result.userEvents),events:project.rows(result.events)});
}
// Compact answer for query_life_schedule: times, activity, place, mood and outfit summary; history as day + summary.
function toolView(result){
 const {plan,current}=result;
 const p=current&&plan?.day===current.day?{...plan,slots:current.slots,outfit:current.outfit,weather:current.weather}:plan,w=p?.weather||{};
 return {plan:p?{day:p.day,dayType:p.dayType||'',waitReplyReaction:p.waitReplyReaction||'',waitReplyRecover:p.waitReplyRecover||'',mood:p.mood||'',daySummary:p.daySummary||'',outfit:String(p.outfit||'').slice(0,80),weather:Weather.context(w),slots:(p.slots||[]).map(x=>slotBrief(x)),originalSlots:(p.originalSlots||[]).map(x=>slotBrief(x)),changes:(p.changes||[]).map(c=>({time:Number.isFinite(c?.time)?Timeline.clock(c.time,result.timezone):'',description:c?.description||''}))}:null,
  events:(result.events||[]).map(e=>({content:e.content,startDate:e.startDate,endDate:e.endDate,status:e.status,phase:e.phase,...(e.currentPhase&&{currentPhase:e.currentPhase})})),
  wardrobe:(result.wardrobe||[]).map(x=>({description:String(x.description||'').slice(0,80),category:x.category,seasons:x.seasons})),
  profile:result.profile,
  promises:(result.promises||[]).map(x=>({content:x.content,type:x.type,date:x.date,time:x.time,status:x.status})),
  userEvents:(result.userEvents||[]).map(x=>({content:x.content,date:x.date,time:x.time,status:x.status})),
  history:(result.history||[]).map(h=>({day:h.day,summary:h.daySummary||h.summary||''}))};
}
// Stay below the 32768-character tool result limit: shorten long text first, then keep the latest half of long lists.
function fitToolResult(value,limit=30000){
 const size=v=>JSON.stringify(v).length;if(size(value)<=limit)return value;
 const walk=(v,fn)=>Array.isArray(v)?fn(v.map(x=>walk(x,fn))):S.obj(v)?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x,fn)])):fn(v);
 let out=value;
 for(const max of [300,120,60]){out=walk(out,x=>typeof x==='string'&&x.length>max?x.slice(0,max)+'…':x);if(size(out)<=limit)return {...out,truncated:true};}
 for(let i=0;i<12&&size(out)>limit;i++)out=walk(out,x=>Array.isArray(x)&&x.length>1?x.slice(-Math.ceil(x.length/2)):x);
 return {...out,truncated:true};
}

module.exports={
  id:'schedule',
  name:'日程与穿搭',
  isolated:true,
  globalSettingKeys,
  description:'按人设与城市天气每天规划穿搭与全天行程，聊天、发语音与自拍时自动同步。',
  settings:[
    {key:'enabled',label:'开启每日日程与穿搭',type:'boolean',default:true,roleOnly:true},
    {key:'sleepProfile',label:'作息类型',type:'select',default:Core.DEFAULT_SLEEP_PROFILE,roleOnly:true,options:Object.entries(Core.SLEEP_PROFILES).map(([value,profile])=>({value,label:profile.label}))},
    {key:'autoGenerate',label:'为常聊角色每天自动生成日程',type:'boolean',default:true,hint:'符合原有活跃条件的角色按各自业务日起点自动生成。'},
    {key:'injectIntoChat',label:'聊天时同步感知此刻日程、天气与穿搭',type:'boolean',default:true},
    {key:'syncBioStatus',label:'生成日程后自动同步好友个性签名',type:'boolean',default:false},
    {key:'boundary',label:'每日换日时间',type:'text',default:'07:00',maxLength:5},
    {key:'outfitNoRepeatDays',label:'穿搭避免重复天数',type:'number',default:3,min:0,max:7,integer:true},
    {key:'referenceHistoryDays',label:'参考过去几天日程',type:'number',default:3,min:1,max:7,integer:true},
    {key:'surpriseProbability',label:'日间生活小插曲发生概率（0~1）',type:'number',default:0.5,min:0,max:1,step:0.1,advanced:true},
    {key:'routineJitterMinutes',label:'每天起床入睡自然浮动范围（分钟）',type:'number',default:20,min:0,max:45,integer:true,advanced:true},
    {key:'chatChangeEnabled',label:'允许聊天内容自动微调今日后续安排',type:'boolean',default:true,advanced:true}
  ],
  hooks:{
    afterAssemble(ctx){
      if(ctx.kind==='moment')return;
      const s=ctx.getState?.();if(!s)return;
      const settings=roleSettings(s,ctx.roleId);
      if(!settings.enabled||!settings.injectIntoChat)return;
      const at=ctx.turnNow??Date.now(),tz=s.settings?.timezone||T.DEFAULT_ZONE;
      const cur=currentState(s,ctx.roleId,at);
      if(!cur?.currentSlot)return;
      const project=Context.projection(s,ctx.roleId,ctx.dataDir);
      const list=project.rows(s.engine?.data?.schedule?.promises?.[ctx.roleId]).filter(p=>!Data.overdue(p,at,s));
      const nextSlots=project.rows(cur.slots).filter(sl=>Number.isFinite(sl.startAt)?sl.startAt>at:sl.start>cur.time).slice(0,2);
      const injection=Core.buildLifeInjection(project.clean({
        wake:wakeNote(ctx,cur,s),
        nowHm:cur.time,
        nowLabel:T.format(at,tz),
        dayKey:cur.day,
        weather:cur.weather,
        currentSlot:cur.currentSlot,
        nextSlots,
        outfits:cur.outfits,
        fallbackOutfit:cur.outdoorOutfit,
        daySummary:cur.daySummary,
        promises:list,
        recentChanges:cur.changes,
        sleepProfile:settings.sleepProfile
      }));
      require('../registry.cjs').addContext(ctx,'schedule',injection);
    },
    afterDeliver(ctx){
      if(ctx.companion||ctx.kind==='moment'||ctx.demoModel||closedChatJudges.has(ctx.getState))return;
      const s=ctx.getState?.(),id=ctx.roleId,now=ctx.now||Date.now;
      const latestActivity=ctx.turnId?now:Date.now;
      if(!s||!activeChatRoles(s,latestActivity()).has(id))return;
      const settings=roleSettings(s,id),role=s.roles?.find(r=>r.id===id);
      if(!settings.enabled||settings.chatChangeEnabled===false||!role||role.permissions?.blocked||!defaultModels.hasReadyChatModel(s,{skipMock:true}))return;
      const automatic=ctx.kind!=='chat'||!!ctx.readOutreachChat||ctx.userTurn===false;
      const readChat=ctx.readOutreachChat||ctx.getState;
      const recent=(ctx.readOutreachChat?readChat():s).messages.filter(m=>m.roleId===id&&m.status==='sent');
      const words=m=>m?.meta?.transcript||(['voice','text',undefined].includes(m?.type)?m?.content:'')||'';
      const users=automatic?[]:ctx.userMessageIds?.length?ctx.userMessageIds.map(mid=>ctx.getRoleMessage?.(id,mid)||recent.find(m=>m.id===mid)).filter(m=>m?.roleId===id&&m.sender==='user'):recent.filter(m=>m.sender==='user').slice(-1);
      let scope=chatJudges.get(ctx.getState);
      if(!scope){scope={timers:new Map(),tasks:new Set(),read:ctx.getMetadata||ctx.getState,roles:new Map()};chatJudges.set(ctx.getState,scope);}
      let queue=scope.roles.get(id);
      if(!queue){queue={turns:new Map(),version:0};scope.roles.set(id,queue);}
      const key=ctx.turnId||ctx.executionId||ctx.userMessageIds?.join('/')||Symbol();
      let turn=queue.turns.get(key);
      if(!turn){
        turn={parts:new Map()};queue.turns.set(key,turn);
        if(queue.turns.size>48)queue.turns.delete(queue.turns.keys().next().value);
      }
      if(turn.done)return;
      for(const m of ctx.delivered||[])if(words(m))turn.parts.set(m.id,words(m));
      if(!ctx.delivered&&ctx.text)turn.parts.set(ctx.messageId||ctx.text,ctx.text);
      const userText=users.map(words).join('\n'),replyText=[...turn.parts.values()].join('\n');
      const promises=Context.projection(s,id,ctx.dataDir).rows(s.engine?.data?.schedule?.promises?.[id]);
      const related=promises.some(p=>p.status==='pending'&&p.type==='do'&&!Data.overdue(p,now(),s))||
        recent.slice(-12).some(m=>!users.includes(m)&&now()-m.createdAt<6*3600000&&Core.hasChangeTrigger(words(m),''));
      const signal=Core.hasChangeTrigger(userText,replyText,related)||
        !automatic&&ctx.finalTurn!==false&&users.every(m=>!m.meta?.forwardedFromRole&&m.meta?.kind!=='recalled')&&
        Core.confirmedMeeting(userText,replyText);
      queue.related=related||signal;
      // A missed promise alone is only a fallback. A later greeting must not
      // evict the reply that actually explained it or an outstanding change.
      const pending=scope.timers.has(id)||queue.busy;
      const missed=promises.some(Core.unexplained);
      // An unresolved promise may stay on file for many turns. Only ask the
      // judge when something actually said could explain the missed event.
      const explanation=missed&&!pending&&replyText&&(
        /怎么没|失约|没来|没到|没去|爽约|放鸽子|怎么回事/.test(userText)||
        /失约|抱歉|对不起|没能|耽搁|临时|错过|没赶上|迟到|没来|没去|没到|爽约|来不及|忘了/.test(replyText)||
        promises.some(p=>Core.unexplained(p)&&[p.note,p.content].some(value=>value&&replyText.includes(value))));
      const intent=signal||Boolean(turn.version)||explanation;
      if(intent&&!turn.version)turn.version=++queue.version;
      if(ctx.finalTurn===false)return;
      turn.done=true;turn.parts.clear();
      // A debounce window may contain both greetings and a real explanation,
      // in either order. Retain exact delivered sentences for verification
      // under the original turn's history, memory and persona guards.
      if(!intent&&missed&&queue.explanation?.version===queue.version){
        queue.explanation.users.push(userText);
        queue.explanation.replies.push(replyText);
        return;
      }
      if(!intent||turn.version!==queue.version||!userText&&!replyText)return;
      const version=adjustmentVersion(s,id),captured=RequestContext.capture(s,id),persona=schedulePersona(s,role),day=businessDay(s,id,now());
      const isLatest=()=>turn.version===queue.version&&!closedChatJudges.has(ctx.getState);
      const chatAt=users.findLast(m=>String(words(m)).match(chatDays))?.createdAt??users.at(-1)?.createdAt??now();
      clearTimeout(scope.timers.get(ctx.roleId));
      const evidence={version:turn.version,users:[userText],replies:[replyText]};
      queue.explanation=missed?evidence:null;
      const timer=setTimeout(()=>{
        if(scope.timers.get(ctx.roleId)!==timer)return;
        queue.explanation=null;
        scope.timers.delete(ctx.roleId);
        const work=async(child={})=>{
          try{
            if(closedChatJudges.has(ctx.getState)||ctx.isInitialized&&!await ctx.isInitialized()||closedChatJudges.has(ctx.getState))return;
            const live=ctx.getState();
            if(!isLatest()||!hasRole(live,id)||adjustmentVersion(live,id)!==version||!activeChatRoles(live,latestActivity()).has(id)||!defaultModels.hasReadyChatModel(live,{skipMock:true})||day!==businessDay(live,id,now()))return;
            captured.check(live);assertCurrentPersona(live,S.role(live,id),persona);
            await applyScheduleChange({getState:readChat,mutate:child.mutate||ctx.mutate,signal:child.signal,roleId:ctx.roleId,reason:'聊天约定或动态调整',fromChat:true,chatAt,automatic,isLatest,userText:evidence.users.join('\n'),replyText:evidence.replies.join('\n'),now,dataDir:ctx.dataDir,onUsage:child.onUsage??ctx.onUsage,modelApi:ctx.modelApi,localMode:ctx.localMode});
          }catch(error){if(!isLatest()||error.name==='AbortError'||child.signal?.aborted||[STALE_PERSONA,'MEMORY_CHANGED','SCHEDULE_CHANGED','CHAT_HISTORY_CHANGED'].includes(error.code))return;try{ctx.mutate(latest=>{if(!latest.roles.some(r=>r.id===ctx.roleId))return;const d=ensureData(latest);d.generation[ctx.roleId]={status:'failed',stage:'adjustment',error:String(error?.message||error),updatedAt:Date.now()};},{messages:false});}catch(recordError){logger.error('Failed to record schedule adjustment error:',recordError);}}
        };
        queue.busy=true;
        const task=Promise.resolve(queue.running).catch(()=>{}).then(()=>{
          if(!isLatest()||!hasRole(scope.read(),ctx.roleId))return;
          return ctx.runBackground?ctx.runBackground(work,{key:'schedule-adjust:'+ctx.roleId,roleId:ctx.roleId}):work();
        }).finally(()=>{scope.tasks.delete(task);if(queue.running===task)queue.busy=false;});
        task.catch(error=>{if(error.name!=='AbortError')logger.error('日程调整后台任务失败',error);});
        queue.running=task;scope.tasks.add(task);
      },5000);
      timer.unref();
      scope.timers.set(ctx.roleId,timer);
    }
  },
  tools:[{
    definitions:(state,role,config,catalog)=>catalog||role&&roleSettings(state,role.id).enabled?[{type:'function',function:{name:'query_life_schedule',description:'只读查询当前好友在本应用内的日程、原计划与实际记录、长期事件、衣柜或生活档案。查自己的安排用此工具，无需连接外部日历。',parameters:{type:'object',properties:{day:{type:'string',description:'可选日期 YYYY-MM-DD，省略为当前业务日'},section:{type:'string',enum:['all','plan','events','wardrobe','profile','history'],description:'查询范围，默认all'}},additionalProperties:false}}}]:[],
    async execute(name,args,ctx){
      if(!S.obj(args)||Object.keys(args).some(k=>!['day','section'].includes(k)))S.fail('日程工具参数无效');const state=ctx.getState(),role=S.role(state,ctx.roleId);S.chatAllowed(role);
      const section=S.enumOf(args.section||'all',['all','plan','events','wardrobe','profile','history']);if(args.day)Calendar.calendarForDay(args.day);
      const result=view(state,ctx.roleId,typeof ctx.now==='function'?ctx.now():(ctx.now||Date.now()),{day:args.day,dataDir:ctx.dataDir}),brief=toolView(result);
      if(section==='all')return fitToolResult({day:args.day||result.today,plan:brief.plan,events:brief.events,wardrobe:brief.wardrobe,profile:brief.profile,promises:brief.promises,userEvents:brief.userEvents});
      return fitToolResult({[section]:brief[section]});
    }
  }],
  jobs:[{
    id:'schedule-daily',
    async run(ctx){
      const {getState,getMetadata,readChatContext,getActiveChatRoles,mutate,isBusy,now,dataDir,demoModel,onUsage,clock,modelApi=defaultModels,runBackground,backgroundRoleId,signal}=ctx;
      const tickStarted=Date.now(),liveNow=clock||(()=>now+(Date.now()-tickStarted));
      if(demoModel)return;
      const checkKey=dataDir||'mem',prevCheck=lastAutoChecks.get(checkKey)||0;
      if(!backgroundRoleId){if(now-prevCheck<60000)return;lastAutoChecks.set(checkKey,now);}
      const s=(getMetadata||getState)();
      const tz=s.settings?.timezone||T.DEFAULT_ZONE;let active;
      for(const role of s.roles||[]){
        if(backgroundRoleId&&role.id!==backgroundRoleId)continue;
        if(role.permissions?.blocked||isBusy(role.id))continue;
        const localSettings=roleSettings(s,role.id);if(!localSettings.enabled)continue;
        const records=[...Data.unboundPromises(s,role.id),...(s.engine?.data?.schedule?.userEvents?.[role.id]||[])];
        const expiredEvents=(s.engine?.data?.schedule?.events?.[role.id]||[]).filter(item=>item.status==='active'&&item.endDate<businessDay(s,role.id,now));
        if(expiredEvents.length||records.some(item=>Data.overdue(item,now,s)))mutate(st=>{const d=ensureData(st);refreshPromises(st,role.id,now);Data.expire(d.userEvents[role.id],now,st);for(const event of d.events[role.id]||[])if(expiredEvents.some(x=>x.id===event.id)){event.status='done';event.updatedAt=now;event.endedByDate=true;}});
        if(!defaultModels.hasReadyChatModel(s,{skipMock:true}))continue;
        const today=businessDay(s,role.id,now),generation=s.engine?.data?.schedule?.generation?.[role.id];
        if(generation?.status==='failed'&&generation.day===today&&(generation.terminal||generation.attempts>=3||now<generation.retryAt))continue;
        const plan=s.engine?.data?.schedule?.days?.[role.id];
        const expectedPlanDay=plan?.timelineVersion===2?today:T.dayKey(liveNow(),tz);
        const needsRecovery=generation?.status==='running'&&!inFlight.has(checkKey+':'+role.id)&&!inFlight.has('default:'+role.id);
        const needsGeneration=plan?.day!==expectedPlanDay&&localSettings.autoGenerate;
        const needsWeather=plan?.day===expectedPlanDay&&localSettings.weatherEnabled&&now-(plan.weatherCheckedAt??plan.updatedAt??0)>=3*3600000;
        const needsSurprise=plan?.day===expectedPlanDay&&(plan.surprises||[]).some(point=>!point.triggered&&(point.at??Timeline.stamp(plan.day,point.atHm,tz,plan.timelineVersion===2?(plan.boundary||'07:00'):'00:00'))<=liveNow());
        if(!needsRecovery&&!needsGeneration&&!needsWeather&&!needsSurprise)continue;
        active??=getActiveChatRoles?new Set(getActiveChatRoles(now)):activeChatRoles(getState(),now);
        if(!active.has(role.id))continue;
        if(runBackground){
          runBackground(child=>module.exports.jobs[0].run({...ctx,...child,runBackground:undefined,backgroundRoleId:role.id,now:liveNow(),clock:liveNow}),{key:'schedule-daily:'+role.id,roleId:role.id});
          continue;
        }
        const readRole=readChatContext?()=>readChatContext(role.id):getState;
        if(needsRecovery)mutate(st=>{const d=ensureData(st);d.generation[role.id]={...generation,status:d.days[role.id]?.day===today?'ready':'interrupted',updatedAt:now};});
        if(plan?.day!==expectedPlanDay){
          if(!localSettings.autoGenerate)continue;
          try{await generateForRole(readRole(),{getState:readRole,mutate,roleId:role.id,now:liveNow,scope:checkKey,dataDir:readRoleMedia(s,dataDir),getMessageSource:ctx.getMessageSource,onUsage,modelApi,signal});}catch{
            // The failed business day is terminal until an explicit regeneration.
          }
          continue;
        }else {
          if(localSettings.weatherEnabled&&now-(plan.weatherCheckedAt??plan.updatedAt??0)>=3*3600000){
            try{await refreshWeather(s,{getState:readRole,mutate,roleId:role.id,now:liveNow,onUsage,modelApi,force:false,signal,localMode:ctx.localMode});}
            catch(error){if(error.code!==STALE_WEATHER)try{mutate(st=>{if(!st.roles.some(r=>r.id===role.id))return;ensureData(st).generation[role.id]={status:'failed',stage:'weather-adjustment',error:error.message,updatedAt:now};});}catch{}}
          }
          if(!Array.isArray(plan.surprises))continue;
          const surpriseAt=sp=>sp.at??Timeline.stamp(plan.day,sp.atHm,tz,plan.timelineVersion===2?(plan.boundary||'07:00'):'00:00');
          const skipped=plan.surprises.filter(sp=>!sp.triggered&&liveNow()-surpriseAt(sp)>90000);
          if(skipped.length)mutate(st=>{const live=st.engine?.data?.schedule?.days?.[role.id];for(const point of live?.surprises||[])if(skipped.some(sp=>sp.id===point.id)){point.triggered=true;point.skipped=true;}});
          const dueSp=plan.surprises.find(sp=>!sp.triggered&&!skipped.some(x=>x.id===sp.id)&&surpriseAt(sp)<=liveNow()&&liveNow()-surpriseAt(sp)<=90000);
          if(dueSp){
            mutate(st=>{const cur=st.engine?.data?.schedule?.days?.[role.id]?.surprises?.find(x=>x.id===dueSp.id);if(cur)cur.triggered=true;});
            try{await applyScheduleChange({getState:readRole,mutate,roleId:role.id,reason:'日常小插曲',recentText:'',now:liveNow,onUsage,modelApi,signal,localMode:ctx.localMode});}catch(error){try{mutate(st=>{if(!st.roles.some(r=>r.id===role.id))return;const sp=ensureData(st).days[role.id]?.surprises.find(x=>x.id===dueSp.id);if(sp)sp.error=error.message;});}catch{}}
            continue;
          }
        }
      }
    }
  }],
  data:'schedule',
  page:'schedule',
  currentState,endedContext,onChatEnqueue,finishInterrupted,
  close,
  backgroundBusy,
  activeChatRoles,
  saveForRole,saveEditedPlan,
  generateForRole,
  isGenerating:(roleId,scope)=>inFlight.has((scope||'default')+':'+roleId),
  saveProfile,generateProfile,view,getDay,saveSettings,applyScheduleChange,refreshWeather,validateRestore,saveEvent,restoreProfileBackup,
  savePromise,saveUserEvent:(s,r,i,n,options)=>saveRecord(s,r,i,'userEvents',n,options),
  removeEvent:(s,r,id)=>Data.remove(s,r,id,'events'),
  addPromise:(s,r,i,n)=>Data.addRecord(s,r,i,'promises',n),
  addUserEvent:(s,r,i,n)=>Data.addRecord(s,r,i,'userEvents',n),
  removePromise:(s,r,id)=>Data.remove(s,r,id,'promises'),
  removeUserEvent:(s,r,id)=>Data.remove(s,r,id,'userEvents'),
  addWardrobeItem,
  importWardrobe,
  removeWardrobeItem,
  collectTodayOutfit,
  dueUserEvents,
  duePromises,
  markPromiseStatus,
  markUserEventStatus,
  removeRole(state,roleId){
    // Never cancel a timer by bare role ID across readers. The owning reader
    // prunes missing roles on its next busy check or before the timer runs.
    const d=state.engine?.data?.schedule;if(!d)return;
    delete d.days?.[roleId];delete d.profiles?.[roleId];delete d.wardrobes?.[roleId];
    for(const key of ['promises','userEvents','history','profileMeta','events','generation','roleSettings'])delete d[key]?.[roleId];
  }
};

function getStateMsgs(s,roleId,roleName,redact){
  return (s.messages||[]).filter(m=>m.roleId===roleId&&m.status==='sent'&&!m.meta?.photoFailed&&!m.meta?.reminderFailed).slice(-6).map(m=>{
    const transcript=redact(m.meta?.transcript||'',m.sender);
    const content=redact(m.content||'',m.sender);
    return (m.sender==='user'?'用户':roleName)+'：'+(transcript||content);
  }).join('\n');
}
