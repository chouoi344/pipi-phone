'use strict';
const T=require('./time.cjs'),Data=require('./schedule-data.cjs'),Core=require('./schedule-core.cjs');

// Keep unprojected records out of the update map, including when only a note is private.
function projection(state,id,dir=state[Symbol.for('pipi.mediaDir')]){
  const marks=state.engine?.data?.memory;
  if(!marks?.forgetMarkers?.[id]&&!marks?.forgottenHashes?.[id]){
    const identity=value=>value;
    return {clean:identity,visible:()=>true,rows:list=>list||[],redact:identity};
  }
  const memory=require('./modules/memory.cjs');
  const redact=memory.forgottenRedactor(state,id,dir);
  const mask=text=>redact(redact(text,'user'),'assistant');
  const hiddenPromises=new Set();
  function clean(value){
    if(typeof value==='string')return /^(?:data:image\/|\/api\/media\/)/.test(value)?value:mask(value);
    if(Array.isArray(value))return value.map(clean);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key,v])=>key!=='promiseId'||!hiddenPromises.has(v)).map(([key,v])=>[key,clean(v)]));
    return value;
  }
  const visible=item=>typeof item==='string'?clean(item)===item:
    !item||typeof item!=='object'||Object.values(item).every(visible);
  for(const item of state.engine?.data?.schedule?.promises?.[id]||[])if(!visible(item))hiddenPromises.add(item.id);
  const rows=list=>(list||[]).filter(visible);
  return {clean,visible,rows,redact};
}
function cleanProfile(profile,redact){
  for(const field of Data.PROFILE_FIELDS){
    if(!profile?.[field])continue;
    const text=profile[field],clean=redact(redact(text,'user'),'assistant');
    if(text!==clean)profile[field]=clean.replace(/（已遗忘）[，,；;。]?/gu,'').replace(/^[，,；;。\s]+|[，,；;\s]+$/gu,'');
  }
  return profile;
}
function forgetProfile(state,id,redact){
  const d=state.engine.data.schedule;
  if(!d)return;
  cleanProfile(d.profiles?.[id],redact);
  const meta=(d.profileMeta??={})[id]??={};
  for(const row of meta.backups||[])cleanProfile(row.profile,redact);
  meta.revision=(meta.revision||0)+1;
  meta.forgetRevision=state.engine.data.memory.forgetRevisions[id];
}
function promisesForDay(items,state,at,day){
  const pending=items.filter(p=>p.status==='pending'&&!Data.overdue(p,at,state));
  const due=p=>p.type==='do'&&p.date===day;
  return [...pending.filter(p=>!due(p)),...pending.filter(due)].slice(-20);
}
function recentLeisure(history,today,profile,appointments){
  const fixed=[profile.weeklyFixed,profile.identity,...appointments.map(p=>p.content)].join('\n');
  const start=T.addDays(today,-3),seen=new Set();
  for(const plan of history){
    if(plan.day<start||plan.day>=today)continue;
    for(const {activity,scene,restType} of plan.actualSlots||[]){
      if(!activity||restType&&restType!=='none'||/工作|值班|开会|上课|上班|通勤|固定|睡觉|起床/.test(activity)||fixed.includes(activity))continue;
      if(/书店|书屋|书城/.test(fixed)&&/书店|书架|书屋|书城|新书|读者/.test(activity+(scene||''))&&
        /理货|整理|盘点|上架|下架|收银|开店|闭店|接待|值守|轮班|进货|补货|陈列|打烊|营业|店务|排班|看店|备货/.test(activity))continue;
      const place=scene&&!fixed.includes(scene)&&!/家中|卧室|客厅|办公室|公司|学校|工作室/.test(scene)?scene:'';
      seen.add(activity+(place?' · '+place:''));
    }
  }
  return [...seen].slice(-45);
}
function anniversaries(state,id,day,dataDir,getMessageSource){
  if(!require('./registry.cjs').isEnabled(state,'memory'))return [];
  const memory=require('./modules/memory.cjs'),facts=require('./memory-facts.cjs');
  const latest=new Map(),sources=new Map();
  for(const card of memory.listMergedCards(state,id,{dataDir})){
    if(card.status!=='active')continue;
    const f=facts.fact(card.content);
    if(f.slot==='生日'?f.owner!=='用户':f.slot!=='纪念日'||!/^(?:用户|我们|双方|两人|用户与角色|用户和角色)(?:的)?(?:重要|恋爱|结婚|相识|相遇|相恋|交往|在一起)?$/.test(f.owner))continue;
    if(!memory.validSources(card,state,id,null,null,getMessageSource,sources))continue;
    if(card.sourceMessageIds?.some(mid=>getMessageSource?!sources.get(mid):!state.messages?.some(m=>m.id===mid)))continue;
    const [year,month,date]=f.value.split('-').map(Number);
    const stamp=new Date(Date.UTC(year||2000,month-1,date));
    if(stamp.getUTCMonth()!==month-1||stamp.getUTCDate()!==date||year>Number(day.slice(0,4)))continue;
    const time=card.updatedAt||card.createdAt||0;
    if((latest.get(f.field)?.time??-1)<time)latest.set(f.field,{time,month,date,label:f.owner+f.slot});
  }
  return [...latest.values()].filter(x=>x.month===Number(day.slice(5,7))&&x.date===Number(day.slice(8))).map(x=>x.label);
}
function addLongEvents(state,id,items,at,today,words,roleName=''){
  if(!Array.isArray(items))return;
  const save=require('./modules/schedule.cjs').saveEvent;
  for(const row of items.slice(0,3)){
    if(!row||row.roleId&&row.roleId!==id||[row.owner,row.subject].some(v=>v&&!['role','角色',id].includes(v)))continue;
    const {startDate:start,endDate:end,content}=row;
    if(typeof content!=='string'||!content.trim()||/用户|对方|我的朋友/.test(content)||Core.containsForbidden(content))continue;
    // Determine the traveller inside each clause. “你要好好吃饭” does
    // not change the subject of “我出差” in the preceding clause.
    const activities=/出差|休养|度假|住院|旅行|培训|请假|养病|休假/gu;
    const actions=content.match(activities)||[];
    const mentioned=String(words||'').split(/[，。！？；,;!\n]/u).filter(x=>!actions.length||actions.some(action=>x.includes(action)));
    const own=clause=>/我(?!们)(?!说你|觉得你|建议你|让你|想让你|希望你).{0,24}(?:出差|休养|度假|住院|旅行|培训|请假|养病|休假)/u.test(clause);
    const cleanRole=String(roleName||'').trim();
    const hasRoleName=clause=>cleanRole.length>=2&&!/^(?:今天|明天|后天|今晚|今早|明早|明晚|下周|周末|出差|休养|度假|住院|旅行|培训|请假|养病|休假)$/u.test(cleanRole)&&!/我/u.test(cleanRole)&&clause.includes(cleanRole);
    if(mentioned.some(own)&&!mentioned.some(x=>!own(x)&&(/你|角色/.test(x)||hasRoleName(x))))continue;
    if(![start,end].every(v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v))continue;
    if(end<today||end<=start||end>T.addDays(start,6))continue;
    if((state.engine.data.schedule.events[id]||[]).some(e=>e.startDate===start&&e.endDate===end&&e.content===content.trim()))continue;
    try{save(state,id,{content,startDate:start,endDate:end,source:'ai'},at);}catch(error){if(error.status!==400)throw error;}
  }
}
module.exports={projection,cleanProfile,forgetProfile,promisesForDay,recentLeisure,anniversaries,addLongEvents};
