// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Behavior adapted from astrbot_plugin_life 43003a97 components/chat/proactive.
const {randomUUID}=require('node:crypto'),T=require('../time.cjs');
const MIN=60000,HOUR=60*MIN;
const outreachCursor=new WeakMap();
const schema=[
 {key:'enabled',label:'主动消息',type:'boolean',default:true,advanced:true,roleOnly:true},
 {key:'mode',label:'主动消息方式',type:'select',default:'schedule',options:[{value:'schedule',label:'跟随日程'},{value:'custom',label:'自己配置'}],advanced:true},
 {key:'quietHoursEnabled',label:'启用免打扰时段',type:'boolean',default:true,globalOnly:true},
 {key:'quietStart',label:'免打扰开始时间',type:'text',default:'01:00',maxLength:5,globalOnly:true},
 {key:'quietEnd',label:'免打扰结束时间',type:'text',default:'07:00',maxLength:5,globalOnly:true},
 {key:'minIdleMinutes',label:'主动联系最短间隔（分钟）',type:'number',default:60,min:1,max:1440,integer:true},
 {key:'maxIdleMinutes',label:'主动联系最长间隔（分钟）',type:'number',default:90,min:1,max:1440,integer:true},
 {key:'holdMinutes',label:'等我忙完后多久问一句（分钟）',type:'number',default:60,min:30,max:360,integer:true},
 {key:'maxUnanswered',label:'最多未回轮数（0表示不限）',type:'number',default:4,min:0,max:100,integer:true},
 {key:'dailyMaxPerRole',label:'每日主动联系上限',type:'number',default:5,min:0,max:100,integer:true},
 {key:'dailyPhotoMax',label:'每日主动照片上限',type:'number',default:1,min:0,max:20,integer:true},
 {key:'voiceEnabled',label:'允许主动语音',type:'boolean',default:true},
 {key:'photoEnabled',label:'允许主动照片',type:'boolean',default:true},
 {key:'historyCount',label:'参考近期消息条数',type:'number',default:20,min:0,max:200,integer:true},
 {key:'customPrompt',label:'主动联系补充提示词',type:'textarea',default:'',maxLength:12000},
 {key:'frequencyPreset',label:'旧联系频率',type:'select',default:'normal',options:['quiet','normal','lively'],advanced:true},
 {key:'cooldownMinutes',label:'旧冷却时间',type:'number',default:45,min:1,max:1440,integer:true,advanced:true}
];
const defaults=Object.fromEntries(schema.map(x=>[x.key,x.default]));
const globalOnlyKeys=schema.filter(field=>field.globalOnly).map(field=>field.key);
function data(s){s.engine??={};s.engine.data??={};const d=s.engine.data.outreach??={};for(const k of ['settings','records','holds','replyFacts'])d[k]??={};return d;}
function role(s,id){return require('../../state.cjs').role(s,id);}
function globalSettings(s){return {...defaults,...s.settings.modules?.outreach};}
function savedSettings(s,id){
 const r=role(s,id),global=globalSettings(s);
 const saved={...global,enabled:r.outreachEnabled??defaults.enabled,...s.engine?.data?.outreach?.settings?.[id]};
 for(const key of globalOnlyKeys)saved[key]=global[key];
 return saved;
}
function settingsFor(s,id){const saved=savedSettings(s,id);return saved.mode==='custom'?saved:{...globalSettings(s),enabled:saved.enabled,mode:saved.mode};}
function effectiveSettings(s,id,cur){
 const settings=settingsFor(s,id);
 // A distinct timer mode also invalidates old no-plan deadlines based on hidden overrides.
 return settings.mode==='schedule'&&!cur?.currentSlot?{...settings,mode:'fallback'}:settings;
}
function enabled(s,id){return savedSettings(s,id).enabled;}
function updateDeadlines(s,id,previous,settings,now,modeChanged){
 const bucket=s.engine?.data?.outreach,rec=bucket?.records?.[id],hold=bucket?.holds?.[id];
 if(rec&&(modeChanged||settings.minIdleMinutes!==previous.minIdleMinutes||settings.maxIdleMinutes!==previous.maxIdleMinutes)){
  const lastContact=Math.max(rec.lastUserAt||0,rec.lastAt||0,lastUserMessage(s,id)?.createdAt||0);
  const oldFixedStart=previous.minIdleMinutes===previous.maxIdleMinutes&&rec.nextDueAt?rec.nextDueAt-idleMinutes(previous.minIdleMinutes,rec.unanswered,previous.mode)*MIN:0;
  const start=modeChanged?now:rec.waitStartedAt||lastContact||oldFixedStart||now;
  setNextDue(rec,start,settings);
  delete rec.retryAt;endSilence(rec);
  if(!rec.pending?.committed)delete rec.pending;
 }
 if(hold&&!hold.durationMinutes&&(modeChanged||settings.holdMinutes!==previous.holdMinutes)){
  hold.dueAt=hold.createdAt+settings.holdMinutes*MIN;delete hold.retryAt;
 }
}
function saveGlobalSettings(s,settings,now=Date.now()){
 const old=globalSettings(s);
 if(['minIdleMinutes','maxIdleMinutes','holdMinutes','mode'].every(key=>settings[key]===old[key])){s.settings.modules.outreach=settings;return;}
 const bucket=s.engine?.data?.outreach,waiting=(s.roles||[]).filter(r=>bucket?.records?.[r.id]||bucket?.holds?.[r.id]);
 const before=waiting.map(r=>{
  const cur=current(s,r.id,now);
  return {id:r.id,cur,previous:effectiveSettings(s,r.id,cur),mode:savedSettings(s,r.id).mode};
 });
 s.settings.modules.outreach=settings;
 for(const {id,cur,previous,mode} of before)updateDeadlines(s,id,previous,effectiveSettings(s,id,cur),now,mode!==savedSettings(s,id).mode);
}
function saveRoleSettings(s,id,input,now=Date.now()){
 const S=require('../../state.cjs');
 if(!S.obj(input))S.fail('功能参数须为对象');
 const previous=savedSettings(s,id);
 const changedKeys=Object.keys(input).filter(key=>!globalOnlyKeys.includes(key));
 if(!changedKeys.length)return previous;
 const changes=Object.fromEntries(changedKeys.map(key=>[key,input[key]]));
 const clean=require('../registry.cjs').validate('outreach',changes,previous);
 // Keep a mode inherited until the friend explicitly chooses one. Store interval bounds together.
 if('minIdleMinutes'in changes||'maxIdleMinutes'in changes){
  changes.minIdleMinutes=clean.minIdleMinutes;
  changes.maxIdleMinutes=clean.maxIdleMinutes;
 }
 const cur=current(s,id,now),before=effectiveSettings(s,id,cur);
 const d=data(s);d.settings[id]={...d.settings[id],...changes};
 const modeChanged=clean.mode!==previous.mode;
 const effective=effectiveSettings(s,id,cur);
 updateDeadlines(s,id,before,effective,now,modeChanged);
 if(!previous.enabled&&clean.enabled){const rec=record(s,id,now);setNextDue(rec,now,effective);delete rec.retryAt;endSilence(rec);delete rec.pending;}
 return clean;
}
function limitsFor(s){return {dailyMax:s.dailyMaxPerRole??5,minIdle:s.minIdleMinutes??60,maxIdle:s.maxIdleMinutes??90,holdMinutes:s.holdMinutes??defaults.holdMinutes,maxUnanswered:s.maxUnanswered??defaults.maxUnanswered,dailyPhotoMax:s.dailyPhotoMax??1};}
// When following the schedule, gradually space out repeated decisions to
// stay silent. An explicit user interval already specifies when to ask again.
function keepSilent(rec,ticket,now,settings){
 const base=Math.max(30,settings.minIdleMinutes);
 rec.silentUntil=now+Math.max(base,Math.min(8*60,base*2**(rec.silences||0)))*MIN;
 rec.silences=(rec.silences||0)+1;
 rec.declined=[...(rec.declined||[]),ticket.key].slice(-20);
}
function endSilence(rec){delete rec.silences;delete rec.silentUntil;delete rec.declined;}
function record(s,id,now){
 const d=data(s),today=T.dayKey(now,s.settings.timezone||T.DEFAULT_ZONE),r=d.records[id]??={};
 r.unanswered??=0;r.unansweredMsgs??=[];r.firedKeys??=[];
 if(r.day!==today){
  r.day=today;r.count=0;r.photos=0;r.missYou=0;r.promiseFailures={};delete r.silences;
  // The daily quota resets at midnight, but a 30-minute scene may span both days.
  r.firedKeys=r.firedKeys.filter(key=>typeof key==='string'&&key.startsWith('miss:')&&Number(key.slice(5))+30*MIN>now);
 }
 r.photos??=0;r.missYou??=0;return r;
}
function idleMinutes(minutes,unanswered,mode){
 if(mode==='custom')return minutes;
 return Math.min(1440,minutes*(unanswered>=2?2.5:unanswered>=1?1.8:1));
}
function nextDue(now,settings,random=Math.random,unanswered=0){
 const min=idleMinutes(settings.minIdleMinutes,unanswered,settings.mode),max=idleMinutes(settings.maxIdleMinutes,unanswered,settings.mode);
 return now+(min+random()*(max-min))*MIN;
}
function setNextDue(rec,start,settings){
 delete rec.stagger;
 rec.timingMode=settings.mode;rec.waitStartedAt=start;rec.nextDueAt=nextDue(start,settings,Math.random,rec.unanswered);
}
function requiresMessage(settings,trigger){
 return settings.mode==='custom'&&trigger.kind==='timed';
}
// Assign each colliding opportunity one slot in the same ten-minute window.
// Keep only its key and time, never a generated message or a stale chat snapshot.
function staggerBatch(s,batch,now){
 const width=10*MIN/batch.length;
 for(let i=1;i<batch.length;i++){
  const {r,trigger}=batch[i];
  const at=now+Math.floor((i+Math.random())*width);
  data(s).records[r.id].stagger={key:trigger.key,at};
 }
}
function lastChatMessage(s,id){
 return s.messages?.findLast(m=>m.roleId===id&&(m.sender==='user'||m.sender==='assistant'&&m.status==='sent'));
}
function current(s,id,now){return require('./schedule.cjs').currentState(s,id,now);}
function sleeping(cur){return cur?.restType==='night_sleep'||cur?.restType==='nap';}
function canContact(settings,cur){
 return !sleeping(cur)&&(settings.mode!=='schedule'||!!cur?.currentSlot&&cur.phone!=='offline'&&cur.restType==='none');
}
function lastUserMessage(s,id){return (s.messages||[]).findLast(m=>m.roleId===id&&m.sender==='user');}
function slotStamp(cur){return JSON.stringify(cur?.currentSlot||null);}
function personaStamp(s,r){return JSON.stringify([r.rolePersonaId,r.prompt,require('../../state.cjs').rolePrompt(s,r)]);}
function quiet(s,settings,now){return settings.quietHoursEnabled&&T.quiet(settings,now,s.settings.timezone||T.DEFAULT_ZONE);}
function allowsAutomatic(s,id,now){
 if(!enabled(s,id)||s.engine?.data?.outreach?.holds?.[id]?.dueAt>now)return false;
 const cur=current(s,id,now),settings=effectiveSettings(s,id,cur);
 return canContact(settings,cur)&&!quiet(s,settings,now);
}
function allowsPromise(s,id,now){
 if(!enabled(s,id))return false;
 const cur=current(s,id,now),settings=effectiveSettings(s,id,cur);
 // A timed promise is a scheduled job. Keep the friend's availability rules.
 return canContact(settings,cur);
}
const everydayActivities=new Set(['起床','醒来','上班','下班','工作','办公','休息','自由活动','空闲','回家','洗漱']);
function isRoutine(slot){
 return everydayActivities.has(String(slot.activity||'').replace(/(?:中|时间)$/,''));
}
function pickTrigger(s,r,settings,cur,rec,day,now,user,last){
 const trigger=eligibleTrigger(s,r,settings,cur,rec,day,now,user,last);
 if(!trigger||rec.finishedOpportunity===trigger.key)return null;
 if(rec.stagger?.key===trigger.key&&now<rec.stagger.at)return null;
 return trigger;
}
function eligibleTrigger(s,r,settings,cur,rec,day,now,user,last){
 if(rec.retryAt>now)return null;
 const reminders=require('../scheduler.cjs');
 if(!canContact(settings,cur)||reminders.explicitDue(s,r.id,now))return null;
 const silent=key=>rec.silentUntil>now&&(!key||rec.declined?.includes(key));
 const d=s.engine?.data?.schedule||{},fired=new Set(rec.day===day?rec.firedKeys||[]:[]);
 const limits=limitsFor(settings);
 if(quiet(s,settings,now)||rec.count>=limits.dailyMax||(limits.maxUnanswered>0&&rec.unanswered>=limits.maxUnanswered))return null;
 const minIdle=idleMinutes(settings.minIdleMinutes,rec.unanswered,settings.mode);
 const lastOutreachGap=(rec.unanswered?minIdle:Math.min(minIdle,30))*MIN;
 if(rec.lastAt&&now-rec.lastAt<lastOutreachGap)return null;
 const hold=s.engine?.data?.outreach?.holds?.[r.id];
 if(hold?.dueAt>now)return null;
 const lastUserAt=Math.max((user===undefined?lastUserMessage(s,r.id):user)?.createdAt||0,rec.lastUserAt||0);
 const latest=last??lastChatMessage(s,r.id);
 const shortHoldDue=Boolean(hold&&!hold.notified&&hold.dueAt<=now&&hold.durationMinutes>0&&hold.durationMinutes<15);
 const recentReply=!shortHoldDue&&latest?.sender==='assistant'&&now-latest.createdAt<15*MIN;
 if(recentReply&&(settings.mode!=='custom'||now-latest.createdAt<minIdle*MIN))return null;
 if(!recentReply&&(!lastUserAt||now-lastUserAt>=15*MIN)&&d.userEvents?.[r.id]?.length){
  let projection;
  for(const e of [...d.userEvents[r.id]].sort((a,b)=>a.followUpAt-b.followUpAt)){
    if(e.status!=='pending'||!Number.isFinite(e.followUpAt)||e.followUpAt>now||fired.has('care:'+e.id)||silent('care:'+e.id))continue;
    projection??=require('../schedule-context.cjs').projection(s,r.id);
    if(!projection.visible(e))continue;
    const start=reminders.globalQuietEnd(s,e.followUpAt);
    if(start<=now&&now<start+12*HOUR)return {kind:'care',key:'care:'+e.id,refId:e.id,reason:'对方提过的事情到了预定的回访时间，结果未知：'+e.content,expiresAt:start+12*HOUR,counted:true};
  }
 }
 const holdAnchor=hold?Math.max(hold.dueAt,reminders.globalQuietEnd(s,hold.dueAt)):0;
 if(hold&&!hold.notified&&now<holdAnchor+6*HOUR&&(hold.attempts||0)<3){
  if(now>=(hold.retryAt||0)){
   const quote=Boolean(hold.reason)&&settings.historyCount>0&&require('../schedule-context.cjs').projection(s,r.id).visible(hold.reason);
   const reason=quote?'对方说过「'+hold.reason+'」，约好的等待时间已经过去':
    '之前对方请你先等一等，已等待'+Math.floor((now-hold.createdAt)/MIN)+'分钟，现在等待时间已到。';
   return {kind:'hold',key:'hold:'+hold.createdAt,reason,expiresAt:holdAnchor+6*HOUR,counted:true};
  }
  return null;
 }
 if(silent())return null;
 const recent=Math.max(lastUserAt,rec.lastAt||0);
 if(now-recent<minIdle*MIN)return null;
 const previous=cur?.previousSlot,end=previous?.endAt,slot=cur?.currentSlot;
 const bedtime=cur?.nextSlot?.restType==='night_sleep'&&now>=cur.nextSlot.startAt-30*MIN;
 const ended=previous&&previous.restType!=='night_sleep'&&!isRoutine(previous)&&end<=now&&now<end+30*MIN;
 const scene=slot&&!isRoutine(slot)&&slot.startAt<=now&&now<slot.startAt+30*MIN;
 if(settings.mode==='schedule'&&(!hold||hold.notified)&&!rec.missYou&&(ended||scene||bedtime)){
  const point=ended?end:bedtime?cur.nextSlot.startAt:slot.startAt,key='miss:'+point;
  const expiresAt=bedtime?Math.min(cur.nextSlot.startAt,point+30*MIN):point+30*MIN;
  if(!fired.has(key)){
   const share=cur.injectIntoChat!==false;
   const reason=!share?'此刻有机会联系对方':ended?'你刚结束「'+previous.activity+'」':bedtime?'你即将进入睡眠时段':'你正在「'+slot.activity+'」';
   const endedSlot=share&&ended?require('./schedule.cjs').endedContext(s,r.id,previous):undefined;
   return {kind:'miss_you',key,reason,endedSlot,expiresAt,counted:true};
  }
 }
 if(rec.nextDueAt&&now>=rec.nextDueAt)return {kind:'timed',key:'timed:'+rec.nextDueAt,reason:'已到联系时间',expiresAt:now+15*MIN,counted:true};
 return null;
}
// Restrict raw text before hooks, image captioning, worldbook scans and reference
// lookup. An embedded quote must not bring back an older, out-of-window message.
function historyWindow(s,id,count){
 const recent=count>0?s.messages.filter(m=>m.roleId===id&&m.status==='sent'&&['user','assistant'].includes(m.sender)&&m.meta?.kind!=='recalled'&&m.meta?.kind!=='truncated').slice(-count):[];
 const selected=new Set(recent.map(m=>m.id));
 const messages=recent.map(m=>{
  if(!m.meta?.quote||selected.has(m.meta.quote.messageId))return m;
  const meta={...m.meta};delete meta.quote;return {...m,meta};
 });
 return {...s,messages};
}
function formatLifeFacts(obj){
 if(!obj||typeof obj!=='object')return '';
 const labels=[['activity','活动'],['scene','地点'],['outfitType','穿搭类型'],['outfit','穿搭'],['mood','心情'],['weather','天气'],['phone','手机状态']];
 const parts=[];
 for(const [key,label] of labels){
  const val=obj[key];
  if(val===undefined||val===null||val==='')continue;
  if(key==='weather'&&typeof val==='object'){
   if(val.source==='unavailable'||!val.summary)continue;
   const text=[val.city,val.summary].filter(Boolean).join(' ');
   if(text)parts.push(label+'：'+text);
   continue;
  }
  parts.push(label+'：'+(typeof val==='object'?Object.values(val).filter(Boolean).join(' '):String(val)));
 }
 return parts.join('；');
}
function instruction(s,r,cur,ticket,settings){
 cur??={};
 const required=requiresMessage(settings,ticket);
 const decision=required?'到了用户设置的联系时间。按当前人设联系对方，直接输出正文或调用发送工具。':'按当前人设和双方关系，判断此刻是否想主动开口。决定不发时只回复 [NO_ACTION]。';
 const lines=['本次主动联系沿用当前角色原文和双方关系；生活信息只作事实背景，不改变身份、世界观和说话方式。',decision+'问候方式、是否追问、篇幅和排版均按角色设定。',ticket.reason];
 if(cur.injectIntoChat!==false){
  if(ticket.endedSlot){
   const facts=formatLifeFacts(ticket.endedSlot);
   if(facts)lines.push('刚结束的活动（当时的地点、心情和穿搭）：'+facts);
  }else{
   const facts=formatLifeFacts({activity:cur.activity,scene:cur.scene,outfitType:cur.outfitType,outfit:cur.outfit,mood:cur.mood,weather:cur.weather&&require('../schedule-weather.cjs').context(cur.weather),phone:cur.phone});
   if(facts)lines.push('当前生活事实：'+facts);
  }
 }
 const unanswered=s.engine?.data?.outreach?.records?.[r.id]?.unanswered;
 if(unanswered>0)lines.push('你之前主动联系过对方'+(unanswered>1?'，已连续 '+unanswered+' 次':'')+'，对方还没有回复。');

 if(ticket.kind==='promise')lines.push('现在到了之前约定的时间，按你的人设自然告知对方；如果现在还不方便兑现，直接回复 [NO_ACTION] 即可。');
 if(settings.photoEnabled&&require('./selfie.cjs').canGenerateImages(s,r)&&require('../registry.cjs').isEnabled(s,'selfie')&&require('../photo-actions.cjs').hasImageModel(s)&&remainingPhotos(s,r.id,ticket.createdAt)>0)lines.push('话题适合时可附一张自拍或眼前照片，调用 send_photo，自拍用 mode=selfie，眼前景物用 mode=scene。');
 if(settings.customPrompt)lines.push(settings.customPrompt);
 return lines.join('\n');
}
function remainingPhotos(s,id,now=Date.now()){const rec=s.engine?.data?.outreach?.records?.[id],today=T.dayKey(now,s.settings.timezone||T.DEFAULT_ZONE);return Math.max(0,effectiveSettings(s,id,current(s,id,now)).dailyPhotoMax-(rec?.day===today?rec.photos||0:0));}
function validate(s,id,ticket,now=Date.now(),user){
 const r=s.roles.find(x=>x.id===id),rec=s.engine?.data?.outreach?.records?.[id];
 if(!r||r.deleted||r.permissions?.blocked||!ticket||ticket.kind==='promise'||ticket.roleId!==id||rec?.pending?.id!==ticket.id||now>=ticket.expiresAt)return false;
 const cur=current(s,id,now),settings=effectiveSettings(s,id,cur),reminders=require('../scheduler.cjs');
 if(!enabled(s,id)||JSON.stringify(settings)!==ticket.settingsStamp||personaStamp(s,r)!==ticket.personaStamp||((user===undefined?lastUserMessage(s,id):user)?.id||'')!==ticket.userMessageId||!canContact(settings,cur)||reminders.explicitDue(s,id,now))return false;
 if(ticket.scheduleHidden!==(cur?.injectIntoChat===false)||settings.mode==='schedule'&&slotStamp(cur)!==ticket.slotStamp)return false;
 if(quiet(s,settings,now)||s.engine?.data?.outreach?.holds?.[id]?.dueAt>now)return false;
 const limits=limitsFor(settings),today=T.dayKey(now,s.settings.timezone||T.DEFAULT_ZONE);
 if(!rec.pending.committed&&((rec.day===today&&rec.count>=limits.dailyMax)||(limits.maxUnanswered>0&&rec.unanswered>=limits.maxUnanswered)))return false;
 if(ticket.kind==='care'&&!(s.engine?.data?.schedule?.userEvents?.[id]||[]).some(e=>e.id===ticket.refId&&(e.status==='pending'&&require('../schedule-context.cjs').projection(s,id).visible(e)||rec.pending.committed&&e.status==='done')))return false;
 return true;
}
function commit(s,id,ticket,{now=Date.now(),text='',messages,photoCount=0,delivered=false,skipped=false}={}){
 const parts=messages?.filter(m=>m.type!=='image').map(m=>({ticketId:ticket.id,messageId:m.id,text:m.meta?.transcript||m.content})).filter(part=>part.text?.trim());
 if(parts)text=parts.map(m=>m.text).join('\n');
 const rec=record(s,id,now);if(rec.pending?.id!==ticket.id)return false;
 if(!skipped&&!delivered&&!text.trim()&&!photoCount)return false;
 const first=!rec.pending.committed;
 if(skipped){
  if(first){
   const settings=effectiveSettings(s,id,current(s,id,now));
   if(requiresMessage(settings,ticket)){
    setNextDue(rec,now,settings);endSilence(rec);delete rec.retryAt;
   }else{
    rec.retryAt=now+30*MIN;
    if(ticket.kind!=='promise')keepSilent(rec,ticket,now,settings);
   }
   const hold=data(s).holds[id];
   if(ticket.kind==='hold'&&hold&&ticket.key==='hold:'+hold.createdAt)hold.retryAt=rec.silentUntil;
   delete rec.pending;
  }
  return first;
 }
 // Keep the actual delivery timestamp without moving other friends' deadlines.
 data(s).lastSentAt=now;
 if(first){
  rec.pending.committed=true;rec.lastAt=now;endSilence(rec);
  if(ticket.counted){rec.count++;rec.unanswered++;}
  setNextDue(rec,now,effectiveSettings(s,id,current(s,id,now)));
  rec.firedKeys.push(ticket.key);rec.firedKeys=rec.firedKeys.slice(-100);
  if(ticket.kind==='miss_you')rec.missYou++;
  if(ticket.kind==='hold'&&data(s).holds[id])data(s).holds[id].notified=true;
  if(ticket.kind==='care')require('./schedule.cjs').markUserEventStatus(s,id,ticket.refId,'done','主动联系已实际发出',now);
 }
 if(!parts)rec.pending.text=text||rec.pending.text||'';
 if(ticket.counted&&text.trim()){
  const list=rec.unansweredMsgs.filter(x=>x?.ticketId!==ticket.id);
  rec.unansweredMsgs=[...list,...(parts||[{ticketId:ticket.id,text}])].slice(-5);
 }
 const newPhotos=Math.max(0,photoCount-(rec.pending.photos||0));rec.photos+=newPhotos;rec.pending.photos=Math.max(photoCount,rec.pending.photos||0);
 if(ticket.kind==='promise'&&text.trim()&&!rec.pending.promiseDone){require('./schedule.cjs').markPromiseStatus(s,id,ticket.refId,'done','实际告知：'+text.slice(0,300),now);rec.pending.promiseDone=true;}
 return first;
}
// Legacy notes have no link. Only match their text when no ID is available.
function detachMessages(s,id,rows){
 const d=s.engine?.data?.outreach;if(!d)return;
 const rec=d.records?.[id],ids=new Set(rows.map(m=>m.id));
 const texts=rows.map(m=>m.meta?.transcript||m.meta?.recalledText||m.content).filter(Boolean);
 const stale=(key,text)=>key?ids.has(key):texts.some(value=>text?.includes?.(value));
 if(rec?.unansweredMsgs){
  const previous=rec.unansweredMsgs;
  rec.unansweredMsgs=previous.filter(x=>!stale(x?.messageId,x?.text??x));
  // One ticket can span several bubbles. Older strings have no ticket.
  const ticket=x=>x?.ticketId??x;
  const remaining=new Set(rec.unansweredMsgs.map(ticket));
  const removed=new Set(previous.map(ticket).filter(key=>!remaining.has(key)));
  rec.unanswered=Math.max(0,(rec.unanswered||0)-removed.size);
 }
 if(stale(null,rec?.pending?.text))delete rec.pending.text;
 const facts=d.replyFacts?.[id];
 if(Array.isArray(facts)){
  const filtered=facts.filter(x=>!stale(x?.messageId,x?.text??x));
  if(filtered.length)d.replyFacts[id]=filtered;else delete d.replyFacts[id];
 }
 if(stale(d.holds?.[id]?.messageId,d.holds?.[id]?.reason))delete d.holds[id];
}
function errorRelease(s,id,ticket,{now=Date.now(),error='',manualRetry=false}={}){
 const rec=s.engine?.data?.outreach?.records?.[id];if(!ticket||rec?.pending?.id!==ticket.id)return false;
 const sent=!!rec.pending.committed;delete rec.pending;
 if(!sent){
  const cur=current(s,id,now),settings=effectiveSettings(s,id,cur);
  if(ticket.kind==='miss_you'){rec.firedKeys.push(ticket.key);rec.firedKeys=rec.firedKeys.slice(-100);}
  if(!error&&!manualRetry&&ticket.kind==='timed'&&ticket.mode!=='schedule'&&sleeping(cur))return true;
  setNextDue(rec,now,settings);
  if(error||manualRetry){
   rec.finishedOpportunity=ticket.key;
   // End this opportunity without recording a delivery or delaying the next
   // regular contact. A newer request to wait belongs to a different ticket.
   delete rec.retryAt;
   const hold=data(s).holds[id];
   if(ticket.kind==='hold'&&hold&&ticket.key==='hold:'+hold.createdAt)delete data(s).holds[id];
   if(ticket.kind==='care'&&s.engine.data.schedule?.userEvents?.[id]?.some(e=>e.id===ticket.refId&&e.status==='pending'))
    require('./schedule.cjs').markUserEventStatus(s,id,ticket.refId,'missed',String(error?.message||error||'没有可发送的正文').slice(0,500),now);
   if(ticket.kind==='promise'){rec.firedKeys.push(ticket.key);rec.firedKeys=rec.firedKeys.slice(-100);}
  }else{
   rec.retryAt=now+(ticket.kind==='promise'?5:Math.min(120,Math.max(30,settings.minIdleMinutes)))*MIN;
   // A promised message is tried at most twice, instead of calling the model every minute for its whole window.
   if(ticket.kind==='promise'){const failures=rec.promiseFailures??={};failures[ticket.key]=(failures[ticket.key]||0)+1;if(failures[ticket.key]>=2){rec.firedKeys.push(ticket.key);rec.firedKeys=rec.firedKeys.slice(-100);delete failures[ticket.key];}}
  }
 }
 if(error)rec.lastError={message:String(error?.message||error).slice(0,500),at:now};return true;
}
function view(s,id,now=Date.now()){
 const d=s.engine?.data?.outreach||{},r=d.records?.[id]||{},today=T.dayKey(now,s.settings.timezone||T.DEFAULT_ZONE);
 return {settings:savedSettings(s,id),inheritedMode:!Object.hasOwn(d.settings?.[id]||{},'mode'),defaultMode:globalSettings(s).mode,
  today,count:r.day===today?r.count||0:0,photos:r.day===today?r.photos||0:0,
  unanswered:r.unanswered||0,nextDueAt:r.nextDueAt||null,lastAt:r.lastAt||null,hold:d.holds?.[id]||null,pending:r.pending||null,lastError:r.lastError||null};
}
const pauseOutreachTool={
 type:'function',
 function:{
  name:'pause_outreach',
  description:'当对方明确表示现在忙、要离开一会儿或请你过段时间再找时，暂停自动主动联系。到期后才会视情况再问候；对方发来新消息会自动解除等待。',
  parameters:{
   type:'object',
   properties:{
    minutes:{type:'integer',minimum:1,maximum:1440,description:'可选，对方提到的等待分钟数（1~1440）；未明确时间时省略，自动使用设置中的等待分钟数'},
    reason:{type:'string',description:'可选，简短记录暂停原因（如开会、忙完再聊）'}
   },
   required:[],
   additionalProperties:false
  }
 }
};
function recover(s){
 const records=s.engine?.data?.outreach?.records;
 if(!records)return;
 for(const rec of Object.values(records)){
  if(rec?.pending&&!rec.pending.committed)delete rec.pending;
 }
}
module.exports={
 id:'outreach',name:'主动信息',isolated:true,description:'按角色日程、约定与近期聊天自然联系，允许保持安静。',settings:schema,data:'outreach',page:null,
 recover,instruction,idleMinutes,settingsFor,effectiveSettings,historyWindow,enabled,allowsAutomatic,allowsPromise,saveRoleSettings,saveGlobalSettings,view,validate,commit,detachMessages,errorRelease,remainingPhotos,limitsFor,pickTrigger,nextDue,
 hooks:{
  afterReceive(ctx){
   const s=ctx.getState(),pending=s.messages.filter(m=>m.roleId===ctx.roleId&&m.sender==='user'&&m.status==='pending');if(!pending.length)return;
   const latest=pending.at(-1),now=typeof ctx.now==='function'?ctx.now():ctx.now??Date.now();
   ctx.mutate(st=>{const d=data(st),rec=record(st,ctx.roleId,now);if(rec.receivedId===latest.id)return;
    const incomingAt=latest.createdAt||now;
    if(incomingAt<(rec.lastUserAt||0))return;
    const actual=rec.unansweredMsgs?.map(x=>x?.messageId?x:x?.text??x).filter(x=>typeof x==='string'?x.trim():x?.messageId)||[];if(actual.length)d.replyFacts[ctx.roleId]=actual.slice(-3);
    const settings=effectiveSettings(st,ctx.roleId,current(st,ctx.roleId,now));
    endSilence(rec);
    rec.receivedId=latest.id;rec.lastUserAt=incomingAt;rec.unanswered=0;rec.unansweredMsgs=[];delete rec.pending;setNextDue(rec,now,settings);
    if(d.holds[ctx.roleId]?.messageId!==latest.id)delete d.holds[ctx.roleId];
   },{messages:false});
  },
  afterAssemble(ctx){
   if(ctx.kind==='moment'||ctx.outreach)return;
   const facts=ctx.getState().engine?.data?.outreach?.replyFacts?.[ctx.role?.id];
   if(facts?.length)require('../registry.cjs').addContext(ctx,'outreach','【前情衔接】你之前主动发过消息，对方当时还没回复。');
  },
  afterDeliver(ctx){if(ctx.roleId&&ctx.finalTurn!==false)ctx.mutate(s=>{if(s.engine?.data?.outreach?.replyFacts)delete s.engine.data.outreach.replyFacts[ctx.roleId];},{messages:false});}
 },
 tools:[{
  definitions(state,role,_config,catalog,_localMode,context){
   if(catalog)return [pauseOutreachTool];
   if(!role||role.deleted||role.permissions?.blocked||!enabled(state,role.id)||(context&&Object.hasOwn(context,'liveChat')&&!context.liveChat)||context?.outreach||context?.jobId||(context?.kind&&context.kind!=='chat'))return [];
   return [pauseOutreachTool];
  },
  execute(name,args,ctx){
   const S=require('../../state.cjs');
   if(name!=='pause_outreach')S.fail('未知的主动联系工具');
   if(ctx.outreachTicket||ctx.outreach||ctx.jobId||(ctx.kind&&ctx.kind!=='chat')||(Object.hasOwn(ctx,'liveChat')&&!ctx.liveChat))S.fail('仅支持在实时聊天中暂停主动联系',403,'TOOL_UNAVAILABLE');
   const now=typeof ctx.now==='function'?ctx.now():ctx.now??Date.now();
   return ctx.mutate(st=>{
    const r=S.role(st,ctx.roleId);S.chatAllowed(r);
    if(!require('../registry.cjs').isEnabled(st,'outreach')||!enabled(st,ctx.roleId))S.fail('主动信息已关闭',403,'ACTION_DISABLED');
    const settings=effectiveSettings(st,ctx.roleId,current(st,ctx.roleId,now));
    const durationMinutes=args?.minutes!==undefined?args.minutes:undefined;
    const effectiveMinutes=durationMinutes??settings.holdMinutes;
    const cleanReason=require('../response.cjs').dialogueText(S.text(args?.reason??'',200),ctx.messageIds).trim();
    const messageId=ctx.targetId||(ctx.liveRequestIds?[...ctx.liveRequestIds].at(-1):'')||lastUserMessage(st,ctx.roleId)?.id||'';
    const dueAt=now+effectiveMinutes*MIN;
    data(st).holds[ctx.roleId]={
     ...(durationMinutes!==undefined?{durationMinutes}:{}),
     reason:cleanReason,
     ...(messageId?{messageId}:{}),
     createdAt:now,
     dueAt,
     attempts:0
    };
    return {paused:true,minutes:effectiveMinutes,until:dueAt,untilText:T.format(dueAt,st.settings?.timezone)};
   },{messages:false}).value;
  }
 }],jobs:[{id:'outreach-tick',async run({getState,getMetadata,readChatContext,getLastUserMessage,getLastMessage,mutate,isBusy,initiate,now}){
  const read=getMetadata||getState,snapshot=read(),roles=snapshot.roles;
  if(!roles.length)return;
  const start=((outreachCursor.get(initiate)??-1)+1)%roles.length;
  const candidates=[];
  let pending=false;
  for(const [index,r] of roles.entries()){
   const rec=snapshot.engine?.data?.outreach?.records?.[r.id];
   if(rec?.pending&&now>=rec.pending.expiresAt&&!isBusy(r.id))mutate(st=>errorRelease(st,r.id,rec.pending,{now,error:'联系机会已过期'}));
   else if(rec?.pending){
    pending=true;
    continue;
   }
   if(!enabled(snapshot,r.id)||r.deleted||r.permissions?.blocked||isBusy(r.id))continue;
   const current=rec?.pending?read().engine?.data?.outreach?.records?.[r.id]:rec;
   candidates.push({r,index,last:Math.max(current?.lastAt||0,current?.lastError?.at||0)});
  }
  // The reservation lasts through all segments, until completion or interruption.
  if(pending)return;
  candidates.sort((a,b)=>a.last-b.last||(a.index-start+roles.length)%roles.length-(b.index-start+roles.length)%roles.length);
  const batch=[];
  let direct,waiting;
  for(const {r,index} of candidates){
   const s=read();
   const cur=current(s,r.id,now),settings=effectiveSettings(s,r.id,cur),day=T.dayKey(now,s.settings.timezone||T.DEFAULT_ZONE);
   let rec=s.engine?.data?.outreach?.records?.[r.id];
   // Repair pre-upgrade waits outside the user's chosen range, once, from the original start.
   const extended=settings.mode==='custom'&&rec?.timingMode==='custom'&&rec.unanswered>0&&
    Number.isFinite(rec.waitStartedAt)&&rec.nextDueAt>rec.waitStartedAt+settings.maxIdleMinutes*MIN;
   if(!rec?.nextDueAt||rec.day!==day||rec.timingMode&&rec.timingMode!==settings.mode||extended)mutate(st=>{
    const row=record(st,r.id,now);
    if(extended)setNextDue(row,row.waitStartedAt,settings);
    else if(!row.nextDueAt||row.timingMode&&row.timingMode!==settings.mode){
     const start=settings.mode==='fallback'&&row.timingMode==='custom'?row.waitStartedAt||now:now;
     setNextDue(row,start,settings);
    }
   });
   rec=read().engine.data.outreach.records[r.id];if(rec.retryAt>now)continue;
   const user=getLastUserMessage?getLastUserMessage(r.id):lastUserMessage(getState(),r.id);
   const trigger=pickTrigger(read(),r,settings,cur,rec,day,now,user,getLastMessage?.(r.id));if(!trigger)continue;
   const choice={r,index,trigger,settings,cur,user};
   if(requiresMessage(settings,trigger)||trigger.kind==='care'||trigger.kind==='hold'){direct=choice;break;}
   if(rec.stagger?.key===trigger.key)waiting??=choice;
   else batch.push(choice);
  }
  const chosen=direct||waiting||batch[0];
  if(!chosen)return;
  const {r,index,trigger,settings,cur,user}=chosen;
  const ticket={...trigger,id:randomUUID(),roleId:r.id,mode:settings.mode,settingsStamp:JSON.stringify(settings),createdAt:now,expiresAt:Math.min(trigger.expiresAt,now+15*MIN),userMessageId:user?.id||'',personaStamp:personaStamp(read(),r),scheduleHidden:cur?.injectIntoChat===false,slotStamp:slotStamp(cur)};
  mutate(st=>{
   if(chosen===batch[0]&&batch.length>1)staggerBatch(st,batch,now);
   const row=record(st,r.id,now);delete row.stagger;row.pending=ticket;
   const hold=data(st).holds[r.id];
   if(ticket.kind==='hold'&&hold){hold.attempts++;hold.retryAt=now+Math.min(120,Math.max(30,settings.minIdleMinutes))*MIN;}
  });
  const started=initiate(r.id,{kind:'chat',allowNoAction:!requiresMessage(settings,ticket),instruction:instruction(readChatContext?readChatContext(r.id):getState(),r,cur,ticket,settings),outreach:ticket});
  outreachCursor.set(initiate,index);
  if(started===false)mutate(st=>errorRelease(st,r.id,ticket,{now}));
 }}],
 removeRole(s,id){const d=s.engine?.data?.outreach;if(d)for(const k of ['settings','records','holds','replyFacts','momentRuns'])if(d[k])delete d[k][id];}
};
