// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs'),T=require('./time.cjs');
const PROFILE_FIELDS=['identity','living','routineWorkday','routineRestday','hobbiesPlaces','phoneHabits','weeklyFixed','periodic','vacations','socialCircle'];
function data(state){state.engine??={};state.engine.jobs??=[];state.engine.data??={};const d=state.engine.data.schedule??={};for(const key of ['days','profiles','profileMeta','wardrobes','promises','userEvents','weatherCache','history','events','generation','roleSettings'])d[key]??={};return d;}
function profile(input){if(!S.obj(input))S.fail('生活档案格式无效');const out={};for(const k of PROFILE_FIELDS)out[k]=S.text(String(input[k]||''),1000).trim();return out;}
function addRecord(state,roleId,input,type,now=Date.now(),{syncPromise=true,localMode=false}={}){
 S.role(state,roleId);const d=data(state),list=d[type][roleId]??=[];const content=S.text(String(input.content||''),500).trim();if(!content)S.fail('内容不能为空');
 const tz=state.settings?.timezone||T.DEFAULT_ZONE,date=input.date||input.dueDate||input.eventDate||'',hm=input.time||input.dueHm||input.eventHm||'';
 if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date))S.fail('日期无效');
 if(hm&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(hm))S.fail('时间无效');
 const dueAt=date?T.resolveLocal(date,hm||'23:59',tz):(input.dueAt??null);if(dueAt!==null&&!Number.isFinite(dueAt))S.fail('时间无效');
 const item={id:(type==='promises'?'pr-':'ue-')+S.id().slice(0,12),content,date,time:hm,dueAt,status:'pending',createdAt:now};
 if(type==='promises'){item.type=S.enumOf(input.type||'do',['tell','do','avoid']);item.dueHm=hm;}else{item.eventHm=hm;const hours=Number(input.followUpHours??2);if(!Number.isFinite(hours)||hours<1||hours>15)S.fail('回访间隔须为1至15小时');item.followUpHours=hours;item.followUpAt=dueAt===null?null:dueAt+hours*3600000;}
 list.push(item);
 try{
   if(type==='promises'&&syncPromise)require('./scheduler.cjs').syncPromise(state,roleId,item,now);
 }catch(error){list.pop();throw error;}
 return item;
}
function mark(state,roleId,id,status,type,note='',now=Date.now(),{localMode=false}={}){
 S.role(state,roleId);S.enumOf(status,['pending','done','completed','cancelled','missed','expired']);const item=data(state)[type][roleId]?.find(x=>x.id===id);if(!item)S.fail('记录不存在',404);if(status==='missed'&&!String(note).trim())S.fail('请填写实际失约原因');item.status=status==='completed'?'done':status;item.note=S.text(String(note),500);item.updatedAt=now;if(type==='promises')require('./scheduler.cjs').syncPromise(state,roleId,item,now);return item;
}
// Undated items expire after 7 days; dated ones once their tell window (30 min) or follow-up window (12 h) has passed.
function overdue(item,at,state){
  if(item?.status!=='pending')return false;
  if(!item.dueAt)return at-item.createdAt>=7*86400000;
  const care=Number.isFinite(item.followUpAt),due=care?item.followUpAt:item.dueAt;
  if(at<due)return false;
  // A do's clock is its start, not its end. Keep the promise addressable
  // through the remaining bound fragments, including during expiry sweeps.
  if(item.type==='do'&&item.id&&Object.values(state?.engine?.data?.schedule?.days||{}).some(plan=>
    plan?.slots?.some(slot=>slot.promiseId===item.id&&slot.endAt>at)))return false;
  const start=state&&(care||item.type==='tell')?require('./scheduler.cjs').globalQuietEnd(state,due):due;
  return at>=start+(care?12*3600000:30*60000);
}
function expire(list,at,state){let changed=false;for(const item of list||[])if(overdue(item,at,state)){item.status='expired';item.updatedAt=at;changed=true;}return changed;}
function unboundPromises(state,roleId){
 const bound=new Set((state.engine?.jobs||[]).filter(job=>job.roleId===roleId).flatMap(job=>job.promiseIds||[]));
 return (state.engine?.data?.schedule?.promises?.[roleId]||[]).filter(item=>!bound.has(item.id));
}
function remove(state,roleId,id,type){S.role(state,roleId);const d=data(state);if(type==='promises')require('./scheduler.cjs').removePromise(state,roleId,id);d[type][roleId]=(d[type][roleId]||[]).filter(x=>x.id!==id);return d[type][roleId];}
function snapshot(d,roleId,plan){const history=d.history[roleId]??=[];const at=history.findIndex(x=>x.day===plan.day);const copy=structuredClone(plan);if(at<0)history.push(copy);else history[at]=copy;d.history[roleId]=history.filter(h=>h.day>=T.addDays(plan.day,-29)).sort((a,b)=>a.day.localeCompare(b.day)).slice(-30);}
module.exports={PROFILE_FIELDS,data,profile,addRecord,mark,expire,overdue,unboundPromises,remove,snapshot};
