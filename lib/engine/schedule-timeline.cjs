// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const T=require('./time.cjs'),C=require('./schedule-core.cjs');
function day(at,tz,boundary='07:00'){const key=T.dayKey(at,tz);return at<T.resolveLocal(key,boundary,tz)?T.addDays(key,-1):key;}
function stamp(key,hm,tz,boundary='07:00'){return T.resolveLocal(T.addDays(key,hm<boundary?1:0),hm,tz);}
function timeline(slots,key,tz,boundary='07:00'){
 return slots.map(s=>{const startAt=stamp(key,s.start,tz,boundary);let endAt=stamp(key,s.end,tz,boundary);if(s.end==='23:59')endAt=T.resolveLocal(T.addDays(T.dayKey(startAt,tz),1),'00:00',tz);else if(endAt<=startAt)endAt=T.resolveLocal(T.addDays(T.dayKey(endAt,tz),1),s.end,tz);return {...s,startAt,endAt};}).sort((a,b)=>a.startAt-b.startAt);
}
function normalize(raw,key,tz,boundary='07:00',name='TA',routine){
 const startAt=T.resolveLocal(key,boundary,tz),endAt=T.resolveLocal(T.addDays(key,1),boundary,tz);
 return normalizeWindow(raw,{startAt,endAt},tz,name,routine);
}
function clock(at,tz){const p=T.parts(at,tz);return String(p.hour).padStart(2,'0')+':'+String(p.minute).padStart(2,'0');}
function normalizeWindow(raw,{startAt,endAt},tz,name,routine){
  const repaired=C.repairSlots(raw,name,{routine,preserveSingleFullDay:false}),slots=[];
  const last=T.dayKey(endAt-1,tz);
  let covered=startAt;
  // Place the repaired wall-clock day on each real date, then clip the plan window.
  for(let key=T.dayKey(startAt,tz);key<=last;key=T.addDays(key,1)){
    const midnight=T.resolveLocal(T.addDays(key,1),'00:00',tz);
    for(const slot of repaired){
      const from=Math.max(covered,T.resolveLocal(key,slot.start,tz));
      const to=Math.min(endAt,slot.end==='23:59'?midnight:T.resolveLocal(key,slot.end,tz));
      if(to<=from)continue;
      slots.push({...slot,startAt:from,endAt:to,start:clock(from,tz),end:clock(to,tz)});
      covered=to;
    }
  }
  return slots;
}
function merge(slots,changes,at,key,tz,boundary='07:00',name='TA',window,routine){
 let out=slots.map(s=>({...s}));
 const replacements=[];
 const leadingDay=window&&at<T.resolveLocal(key,boundary,tz)?T.addDays(key,-1):null;
 for(const raw of changes){
  if(!String(raw?.activity||'').trim()||C.toMinutes(raw.start)===null||C.toMinutes(raw.end)===null||C.toMinutes(raw.start)===C.toMinutes(raw.end))continue;
  const requested=timeline([raw],key,tz,boundary)[0];if(!requested)continue;
  const earlier=leadingDay&&timeline([raw],leadingDay,tz,boundary)[0];
  const range=earlier?.endAt>at?earlier:requested;
  const safe=window?normalizeWindow([raw],window,tz,name,routine):normalize([raw],key,tz,boundary,name,routine);
  for(const segment of safe){const from=Math.max(segment.startAt,range.startAt),to=Math.min(segment.endAt,range.endAt);if(to>from)replacements.push({...segment,startAt:from,endAt:to,start:clock(from,tz),end:clock(to,tz)});}
 }
 for(const change of replacements){const from=Math.max(at,change.startAt),to=change.endAt;if(to<=from)continue;const next=[];for(const s of out){if(s.endAt<=from||s.startAt>=to){next.push(s);continue;}if(s.startAt<from)next.push({...s,endAt:from,end:clock(from,tz)});if(s.endAt>to)next.push({...s,startAt:to,start:clock(to,tz)});}next.push({...change,startAt:from,start:clock(from,tz)});out=next;}
 return out.sort((a,b)=>a.startAt-b.startAt);
}
// Apply an edit only to the overlapping future portion of each real interval.
function patch(slots,from,to,tz,edit){
 const out=[];
 for(const slot of slots){
   const a=Math.max(from,slot.startAt),b=Math.min(to,slot.endAt);
   if(!(a<b)){out.push(slot);continue;}
   const next=edit(slot);
   if(!next||Object.keys(next).every(key=>key==='outfitSnapshot'?JSON.stringify(next[key])===JSON.stringify(slot[key]):next[key]===slot[key])){out.push(slot);continue;}
   if(slot.startAt<a)out.push({...slot,endAt:a,end:clock(a,tz)});
   out.push({...slot,...next,startAt:a,endAt:b,start:clock(a,tz),end:clock(b,tz)});
   if(b<slot.endAt)out.push({...slot,startAt:b,start:clock(b,tz)});
 }
 return out;
}
// Resolve identity once, when a proposal lands. Clock and activity matching
// are for new/legacy slots only, never for expanding a bound interval.
function subject(text){
 return String(text||'').normalize('NFKC').replace(/\([^()]*\)/gu,'').replace(/[,。!?、\s]/gu,'')
   .replace(/^(?:和你|跟你|和我|跟我|我们|一起|去|陪我|陪你)+/u,'')
   .replace(/看(?:展览|展出)$/u,'看展').replace(/散散步$/u,'散步');
}
function sameActivity(activity,content){
 const name=subject(content),action=subject(activity);
 return Boolean(name&&action&&(name===action||name.length>=2&&action.endsWith(name)&&
   !/准备|资料|计划|取消|打算|讨论|预约|结束|回顾|不去/.test(action)));
}
function sameAppointment(a,b){
 return a.type===b.type&&(!a.date||!b.date||a.date===b.date)&&
   (!a.time||!b.time||a.time===b.time)&&(sameActivity(a.content,b.content)||sameActivity(b.content,a.content));
}
function dueTime(p,day,tz){
 const hm=p.time||p.dueHm;
 return hm?T.resolveLocal(p.date||day,hm,tz):null;
}
function bindAppointments(slots,appointments,day,tz,at,previous=[]){
 // A forced rebuild starts at the commit instant. If an appointment is
 // already under way, its start is in the immutable past. Carry its ID
 // through just the intersection that still describes the same activity.
 if(previous.length){
   const records=new Map(appointments.filter(p=>p.type==='do').map(p=>[p.id,p]));
   for(const old of previous){
     const p=records.get(old.promiseId);
     if(!p||old.endAt<=at||(dueTime(p,day,tz)??old.startAt)>=at)continue;
     slots=patch(slots,Math.max(at,old.startAt),old.endAt,tz,slot=>
       !slot.promiseId&&sameActivity(slot.activity,p.content)?{promiseId:p.id}:null);
   }
 }
 const linked=new Set(slots.filter(s=>s.promiseId&&s.endAt>at).map(s=>s.promiseId));
 const pending=appointments.filter(p=>p.id&&p.type==='do'&&(!p.date||p.date===day)&&!linked.has(p.id))
   .map(p=>({p,when:dueTime(p,day,tz)})).sort((a,b)=>(a.when??Infinity)-(b.when??Infinity));
 if(!pending.length)return slots;
 const out=[];
 for(const slot of slots){
   if(slot.promiseId||slot.endAt<=at){out.push(slot);continue;}
   const hits=pending.filter(({p,when})=>!linked.has(p.id)&&sameActivity(slot.activity,p.content)&&
     (when===null?T.dayKey(Math.max(at,slot.startAt),tz)===day:slot.startAt<=when&&when<slot.endAt));
   if(!hits.length){out.push(slot);continue;}
   // A model may have coalesced adjacent identical activities. Split at
   // the next appointment's start rather than absorbing its time.
   let start=slot.startAt;
   for(let i=0;i<hits.length;i++){
     const {p,when}=hits[i];
     if(i&&(when===null||when===hits[i-1].when))continue;
     const end=hits.find(x=>x.when!==null&&x.when>when)?.when??slot.endAt;
     if(start<at){out.push({...slot,endAt:at,end:clock(at,tz)});start=at;}
     if(start>=end)continue;
     out.push({...slot,promiseId:p.id,startAt:start,start:clock(start,tz),endAt:end,end:clock(end,tz)});
     linked.add(p.id);start=end;
   }
 }
 return out;
}
function removeAppointments(slots,cancelled,day,tz,at,baseline=[],visible=()=>true){
 if(!cancelled.length)return slots;
 const targets=cancelled.filter(p=>!p.date||p.date===day);
 const bound=bindAppointments(slots,targets,day,tz,at);
 const byId=new Map(targets.map(p=>[p.id,p]));
 const out=[];
 for(const slot of bound){
   const p=byId.get(slot.promiseId);
   if(!p||slot.endAt<=at||!visible(slot)){out.push(slot);continue;}
   const from=Math.max(at,slot.startAt),to=slot.endAt;
   if(slot.startAt<from)out.push({...slot,endAt:from,end:clock(from,tz)});
   let cursor=from;
   function restore(end,saved){
     if(cursor>=end)return;
     const next={...slot,startAt:cursor,start:clock(cursor,tz),endAt:end,end:clock(end,tz)};
     delete next.promiseId;
     if(!saved||!visible(saved)||saved.promiseId===p.id||sameActivity(saved.activity,p.content))
       Object.assign(next,{activity:'自由安排',scene:'',phone:'free',restType:'none'});
     else{
       for(const k of ['activity','scene','phone','restType','mood','outfitType','outfitSnapshot','outfitId'])next[k]=saved[k];
     }
     out.push(next);cursor=end;
   }
   for(const saved of baseline){
     if(!Number.isFinite(saved.startAt)||saved.endAt<=cursor||saved.startAt>=to)continue;
     restore(saved.startAt);
     restore(Math.min(to,saved.endAt),saved);
   }
   restore(to);
 }
 return out.length===slots.length&&out.every((x,i)=>x===slots[i])?slots:out;
}
function reserve(slots,appointments,day,tz,at,weeklyFixed=''){
 const due=appointments.filter(p=>p.type==='do'&&p.date===day&&p.content);
 slots=bindAppointments(slots,due,day,tz,at);
 for(const p of due){
   if(slots.some(s=>s.endAt>at&&s.promiseId===p.id))continue;
   const when=dueTime(p,day,tz);
   const slot=slots.find(s=>s.endAt>at&&s.restType==='none'&&!weeklyFixed.includes(s.activity)&&!s.promiseId&&(when===null?
     T.dayKey(s.startAt,tz)===day&&s.phone==='free'&&s.endAt-Math.max(at,s.startAt)>=1800000:
     s.startAt<=when&&when<s.endAt));
   if(!slot)continue;
   const from=Math.max(at,when??slot.startAt);
   slots=patch(slots,from,Math.min(slot.endAt,from+3600000),tz,()=>({activity:p.content.slice(0,200),promiseId:p.id}));
 }
 return slots;
}
module.exports={patch,reserve,bindAppointments,removeAppointments,sameActivity,sameAppointment,day,stamp,timeline,normalize,normalizeWindow,merge,clock};
