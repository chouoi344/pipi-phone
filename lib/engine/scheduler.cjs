// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {randomUUID,createHash}=require('node:crypto'),T=require('./time.cjs'),R=require('./registry.cjs');
function fail(message){throw Object.assign(new Error(message),{status:400,code:'VALIDATION'});}
const normalizeNote=text=>text.normalize('NFKC').replace(/^[\s\p{P}]*(?:请)?(?:提醒|告诉)(?:我|用户|对方|你)?/u,'').replace(/[\p{P}\s]/gu,'');
function promiseRows(state,roleId){return state.engine?.data?.schedule?.promises?.[roleId]||[];}
function linkedPromises(state,job){return promiseRows(state,job.roleId).filter(item=>job.promiseIds?.includes(item.id));}
function sameTime(job,at){return job.schedule.type==='once'&&Math.floor(job.schedule.at/60000)===Math.floor(at/60000);}
function promiseStatus(state,job,status,at){
  for(const item of linkedPromises(state,job))if(item.status==='pending'){
    item.status=status;item.updatedAt=at;
    if(status==='done')item.note='约定已实际告知';
    if(status==='missed'&&job.lastError)item.note=job.lastError.slice(0,500);
  }
}
function syncPromise(state,roleId,item,now=Date.now()){
  const jobs=state.engine.jobs;
  let job=jobs.find(row=>row.roleId===roleId&&row.promiseIds?.includes(item.id));
  const precise=item.type==='tell'&&Number.isSafeInteger(item.dueAt)&&item.dueAt>0;
  if(item.status!=='pending'){
    if(job&&['pending','running'].includes(job.status)){
      job.status=['done','completed'].includes(item.status)?'completed':item.status==='missed'?'failed':item.status;
      job.completedAt=item.updatedAt||now;job.lastFinishedAt=job.completedAt;
      if(['completed','failed','expired'].includes(job.status))job.lastStatus=job.status;
      promiseStatus(state,job,item.status,job.completedAt);
    }
    return job;
  }
  if(!precise){
    if(job){job.promiseIds=job.promiseIds.filter(id=>id!==item.id);if(!job.promiseIds.length){if(job.promiseGenerated)state.engine.jobs=jobs.filter(row=>row!==job);else delete job.promiseIds;}}
    return;
  }
  if(job&&(!sameTime(job,item.dueAt)||normalizeNote(job.note)!==normalizeNote(item.content))){
    if(job.status==='running')fail('约定正在执行，请稍后再修改');
    job.promiseIds=job.promiseIds.filter(id=>id!==item.id);
    if(!job.promiseIds.length){if(job.promiseGenerated)state.engine.jobs=jobs.filter(row=>row!==job);else delete job.promiseIds;}
    job=null;
  }
  if(!job)job=state.engine.jobs.find(row=>row.roleId===roleId&&['pending','running','completed'].includes(row.status)&&sameTime(row,item.dueAt)&&normalizeNote(row.note)===normalizeNote(item.content));
  if(!job){
    job={id:'promise-'+createHash('sha256').update(roleId+'\0'+item.id).digest('hex').slice(0,32),roleId,note:item.content,userRequested:false,schedule:{type:'once',at:item.dueAt},nextAt:item.dueAt,status:'pending',createdAt:item.createdAt??now,promiseGenerated:true};
    state.engine.jobs.push(job);
  }
  job.promiseIds??=[];if(!job.promiseIds.includes(item.id))job.promiseIds.push(item.id);
  if(job.status==='completed')promiseStatus(state,job,'done',job.completedAt||now);
  else if(['failed','expired','cancelled'].includes(job.status))promiseStatus(state,job,job.status==='failed'?'missed':job.status,job.completedAt||now);
  return job;
}
function syncPromises(state,now=Date.now()){
  const bindings=new Map();
  for(const job of state.engine.jobs)for(const id of job.promiseIds||[])bindings.set(job.roleId+'\0'+id,job);
  for(const [roleId,list]of Object.entries(state.engine?.data?.schedule?.promises||{})){
    if(!state.roles.some(role=>role.id===roleId&&!role.deleted))continue;
    for(const item of list){
      const job=bindings.get(roleId+'\0'+item.id),status=job?.status==='failed'?'missed':job?.status==='completed'?'done':job?.status;
      if(job&&item.type==='tell'&&Number.isSafeInteger(item.dueAt)&&sameTime(job,item.dueAt)&&normalizeNote(job.note)===normalizeNote(item.content)&&(item.status===status||item.status==='pending'&&job.status==='running'))continue;
      if(!job&&(item.status!=='pending'||item.type!=='tell'||!Number.isSafeInteger(item.dueAt)||item.dueAt<=0))continue;
      syncPromise(state,roleId,item,now);
    }
  }
  // An old outreach ticket is never a second route after the exact reminder is migrated.
  for(const record of Object.values(state.engine?.data?.outreach?.records||{}))if(record.pending?.kind==='promise')delete record.pending;
}
function editLinkedPromises(state,job,now){
  const tz=state.settings.timezone||'UTC',parts=T.parts(job.nextAt,tz),hm=String(parts.hour).padStart(2,'0')+':'+String(parts.minute).padStart(2,'0');
  for(const item of linkedPromises(state,job))Object.assign(item,{content:job.note,date:T.dayKey(job.nextAt,tz),time:hm,dueHm:hm,dueAt:job.nextAt,updatedAt:now});
}
function schedule(input,settings,timezone='UTC'){
  if(!input||typeof input!=='object'||Array.isArray(input)||!['once','daily','weekly','interval'].includes(input.type))fail('提醒重复方式无效');
  if(input.type==='once'){
    let at=input.at;
    if(typeof at==='string'){
      const datePart=at.slice(0,10),dateValue=Date.parse(datePart+'T00:00:00Z');
      if(!Number.isFinite(dateValue)||new Date(dateValue).toISOString().slice(0,10)!==datePart)fail('提醒日期无效');
      const local=at.match(/^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d))?$/);
      if(local)at=T.resolveLocal(local[1],local[2],timezone||'UTC')+Number(local[3]||0)*1000;
      else if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(at))at=Date.parse(at);
      else fail('提醒时间无效，请使用具体日期与时间');
    }
    if(!Number.isSafeInteger(at)||at<0||at>8640000000000000)fail('提醒时间无效');
    return {type:'once',at};
  }
  if(input.type==='interval'){
    if(!Number.isSafeInteger(input.intervalMs)||input.intervalMs<settings.minIntervalHours*3600000||input.intervalMs>366*86400000)fail('重复提醒间隔过短或无效');
    return {type:'interval',intervalMs:input.intervalMs};
  }
  if(typeof input.time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))fail('提醒时间须为 HH:mm');
  if(input.type==='daily')return {type:'daily',time:input.time};
  if(!Array.isArray(input.weekdays)||!input.weekdays.length||input.weekdays.length>7||input.weekdays.some(v=>!Number.isSafeInteger(v)||v<0||v>6))fail('提醒星期无效');
  return {type:'weekly',time:input.time,weekdays:[...new Set(input.weekdays)].sort()};
}
function next(plan,after,timezone='UTC',anchor=after){
  if(plan.type==='once')return plan.at>after?plan.at:null;
  if(plan.type==='interval')return anchor+Math.max(1,Math.floor((after-anchor)/plan.intervalMs)+1)*plan.intervalMs;
  const day=T.dayKey(after,timezone);
  for(let i=0;i<=7;i++){
    const d=T.addDays(day,i),weekday=new Date(d+'T12:00:00Z').getUTCDay();
    if(plan.type==='weekly'&&!plan.weekdays.includes(weekday))continue;
    const candidate=T.resolveLocal(d,plan.time,timezone);
    if(candidate>after)return candidate;
  }
}
function add(state,roleId,input,now=Date.now()){
  R.ensure(state);
  if(!state.roles.some(r=>r.id===roleId))fail('好友不存在');
  const p=R.values(state,'scheduler');
  if(typeof input.note!=='string'||!input.note.trim()||input.note.length>4000)fail('提醒内容须在 1 到 4000 字以内');
  if(typeof input.userRequested!=='boolean')fail('请说明提醒是否由用户要求');
  const plan=schedule(input.schedule,p,state.settings.timezone||'UTC'),nextAt=next(plan,now,state.settings.timezone||'UTC',now);
  if(nextAt===null)fail('提醒时间必须在将来');
  const existing=state.engine.jobs.find(job=>job.roleId===roleId&&job.promiseIds?.length&&job.status==='pending'&&sameTime(job,nextAt)&&plan.type==='once'&&normalizeNote(job.note)===normalizeNote(input.note));
  if(existing){
    Object.assign(existing,{note:input.note.trim(),schedule:plan,nextAt,updatedAt:now,userRequested:existing.userRequested||input.userRequested});
    delete existing.promiseGenerated;delete existing.promiseAttempts;delete existing.deferredUntil;delete existing.deferredByGlobalQuiet;
    editLinkedPromises(state,existing,now);return existing;
  }
  if(list(state,roleId).length>=p.maxJobs)fail('这位好友的未完成提醒已达上限');
  const job={id:randomUUID(),roleId,note:input.note.trim(),userRequested:input.userRequested,schedule:plan,nextAt,status:'pending',createdAt:now};
  state.engine.jobs.push(job);return job;
}
const awaiting=job=>job.status==='pending'||job.status==='running';
function list(state,roleId,{includeHistory=false}={}){
  const jobs=(state.engine?.jobs||[]).filter(job=>job.roleId===roleId);
  const pending=jobs.filter(awaiting).sort((a,b)=>(a.deferredUntil||a.nextAt)-(b.deferredUntil||b.nextAt));
  if(!includeHistory)return pending;
  const recent=job=>job.completedAt??job.lastFinishedAt??job.lastRunAt??job.nextAt;
  return [...pending,...jobs.filter(job=>!awaiting(job)).sort((a,b)=>recent(b)-recent(a))];
}
function overview(state){
  const friends=new Map(state.roles.filter(role=>!role.deleted).map(role=>[role.id,{
    roleId:role.id,name:role.remark||role.name,pendingCount:0,totalCount:0,next:null
  }]));
  for(const job of state.engine.jobs){
    const friend=friends.get(job.roleId);
    if(!friend)continue;
    friend.totalCount++;
    if(!awaiting(job))continue;
    friend.pendingCount++;
    const at=job.deferredUntil??job.nextAt;
    if(!friend.next||at<friend.next.at)friend.next={note:job.note,at};
  }
  return [...friends.values()].filter(friend=>friend.totalCount).sort((a,b)=>
    (a.next?.at??Number.MAX_SAFE_INTEGER)-(b.next?.at??Number.MAX_SAFE_INTEGER));
}
function find(state,roleId,id){const j=state.engine.jobs.find(j=>j.id===id&&j.roleId===roleId);if(!j)fail('提醒不存在');return j;}
function edit(state,roleId,id,input,now=Date.now()){
  const job=find(state,roleId,id),old=structuredClone(job);
  if(job.status!=='pending')fail('只能修改尚未触发的提醒');
  const p=R.values(state,'scheduler'),plan=input.schedule===undefined?job.schedule:schedule(input.schedule,p,state.settings.timezone||'UTC');
  if(input.note!==undefined&&(typeof input.note!=='string'||!input.note.trim()||input.note.length>4000))fail('提醒内容须在 1 到 4000 字以内');
  if(input.userRequested!==undefined&&typeof input.userRequested!=='boolean')fail('请说明提醒是否由用户要求');
  const nextAt=input.schedule===undefined?job.nextAt:next(plan,now,state.settings.timezone||'UTC',now);
  if(nextAt===null)fail('提醒时间必须在将来');
  Object.assign(job,{note:input.note===undefined?old.note:input.note.trim(),userRequested:input.userRequested??old.userRequested,schedule:plan,nextAt,updatedAt:now});delete job.deferredUntil;delete job.deferredByGlobalQuiet;
  if(job.promiseIds?.length){
    delete job.promiseGenerated;
    if(plan.type==='once')editLinkedPromises(state,job,now);
    else{promiseStatus(state,job,'cancelled',now);delete job.promiseIds;}
  }
  return job;
}
function remove(state,roleId,id){const job=find(state,roleId,id);promiseStatus(state,job,'cancelled',Date.now());state.engine.jobs=state.engine.jobs.filter(j=>j!==job);return job;}
function removePromise(state,roleId,id){const job=state.engine.jobs.find(row=>row.roleId===roleId&&row.promiseIds?.includes(id));if(job)remove(state,roleId,job.id);}
function explicitDue(state,roleId,now){
  const grace=R.values(state,'scheduler').lateGraceHours*3600000;
  return (state.engine?.jobs||[]).some(job=>job.roleId===roleId&&job.userRequested&&job.status==='pending'&&job.nextAt<=now&&now-job.nextAt<=grace);
}
function matchesExplicit(state,roleId,content,at){
  if(!Number.isFinite(at))return false;
  const note=normalizeNote(content);
  if(!note)return false;
  const minute=Math.floor(at/60000);
  return (state.engine?.jobs||[]).some(job=>job.roleId===roleId&&job.userRequested&&['pending','running','completed'].includes(job.status)&&normalizeNote(job.note)===note&&
    (Math.floor(job.nextAt/60000)===minute||Math.floor(job.lastRunAt/60000)===minute));
}
function globalQuietEnd(state,at){
  const outreach=R.values(state,'outreach');
  return outreach.quietHoursEnabled?T.quietEnd(outreach,at,state.settings.timezone||'UTC'):at;
}
function skipBlocked(job,now,tz){
  const update=job.schedule.type==='once'
    ?{status:'expired',completedAt:now}
    :{nextAt:next(job.schedule,now,tz,job.nextAt)};
  return {...update,lastStatus:'expired',lastFinishedAt:now,lastError:'提醒到期时好友在黑名单中，已跳过本次提醒'};
}
function skipBlockedDue(state,roleId,now){
  // A sleeping phone may miss every tick between block and unblock.
  const changes=state.engine.jobs.filter(job=>job.roleId===roleId&&job.status==='pending'&&job.nextAt<=now)
    .map(job=>[job.id,skipBlocked(job,now,state.settings.timezone||'UTC')]);
  claimDue(state,changes);
}
function planDue(state,now,available=()=>true){
  const changes=[],p=R.values(state,'scheduler'),tz=state.settings.timezone||'UTC';
  const quietEnd=at=>globalQuietEnd(state,at);
  const quietUntil=quietEnd(now);
  for(const job of state.engine.jobs){
    if(job.status!=='pending'||job.nextAt>now)continue;
    const role=state.roles.find(r=>r.id===job.roleId);
    let update;
    if(!role||role.deleted)update={status:'cancelled',completedAt:now};
    else if(role.permissions?.blocked)update=skipBlocked(job,now,tz);
    else{
      // Ignore deferrals saved under the old per-friend rule.
      const saved=job.deferredByGlobalQuiet?job.deferredUntil:0;
      const deferred=saved&&quietEnd(saved-1)===saved&&(saved<=now||quietUntil===saved)?saved:0;
      const dueAt=job.userRequested||job.promiseGenerated?job.nextAt:Math.max(quietEnd(job.nextAt),deferred);
      const graceFrom=job.userRequested?dueAt:Math.max(dueAt,Math.min(saved,now));
      if(job.promiseGenerated?now>=job.schedule.at+30*60000:now-graceFrom>p.lateGraceHours*3600000){
        update=job.schedule.type==='once'
          ?{status:'expired',completedAt:now}
          :{nextAt:next(job.schedule,now,tz,job.nextAt)};
        update.lastStatus='expired';update.lastFinishedAt=now;
      }else if(!job.userRequested&&!job.promiseGenerated&&(dueAt>now||quietUntil>now)){
        const deferredUntil=Math.max(dueAt,quietUntil);
        if(deferredUntil!==saved)update={deferredUntil,deferredByGlobalQuiet:true};
      }else if(available(job)&&(!job.promiseGenerated||require('./modules/outreach.cjs').allowsPromise(state,job.roleId,now)))update={status:'running',lastRunAt:now};
      else if(job.deferredUntil&&saved!==dueAt)update={};
    }
    if(update)changes.push([job.id,update]);
  }
  return changes;
}
function claimDue(state,changes){
  const updates=new Map(changes),ready=[];
  for(const job of state.engine.jobs){
    const update=updates.get(job.id);
    if(!update)continue;
    delete job.deferredUntil;
    delete job.deferredByGlobalQuiet;
    if(update.lastStatus==='expired')delete job.lastError;
    Object.assign(job,update);
    if(job.status==='expired'||job.status==='cancelled')promiseStatus(state,job,job.status,job.completedAt||job.lastFinishedAt||Date.now());
    if(job.status==='running')ready.push(structuredClone(job));
  }
  return ready;
}
function due(state,now=Date.now()){
  R.ensure(state);
  return claimDue(state,planDue(state,now));
}
function finish(state,id,{now=Date.now(),error='',deliveredText}={}){
  const job=state.engine.jobs.find(j=>j.id===id);if(!job)return;
  if(job.promiseGenerated&&deliveredText===false&&!error)error='尚无可兑现约定的文字或语音';
  if(error)job.lastError=String(error).slice(0,1000);else delete job.lastError;
  job.lastStatus=error?'failed':'completed';job.lastFinishedAt=now;
  if(job.promiseGenerated&&error){
    job.promiseAttempts=(job.promiseAttempts||0)+1;
    if(job.promiseAttempts<2&&now+5*60000<job.schedule.at+30*60000){job.status='pending';job.nextAt=now+5*60000;return job;}
  }
  if(job.schedule.type==='once'){job.status=job.lastStatus;job.completedAt=now;}
  else{job.nextAt=next(job.schedule,now,state.settings.timezone||'UTC',job.nextAt);job.status='pending';}
  if(job.schedule.type==='once')promiseStatus(state,job,error?'missed':'done',now);
  return job;
}
function recover(state){
  syncPromises(state);
  const E=require('./execution.cjs');E.recover(state);require('./autonomy.cjs').recover(state);
  for(const job of state.engine?.jobs||[])if(job.status==='running'){
    const run=E.data(state).runs[`job:${job.id}:${job.nextAt}`];
    if(run)finish(state,job.id,{error:run.status==='completed'||run.delivered>0?'':'服务重启中断了提醒，未重复执行已开始的动作'});
    else job.status='pending';
  }
}
function rescheduleTimezone(state,now=Date.now()){
  for(const job of state.engine?.jobs||[])if(job.status==='pending'&&['daily','weekly'].includes(job.schedule.type)){job.nextAt=next(job.schedule,now,state.settings.timezone);delete job.deferredUntil;delete job.deferredByGlobalQuiet;}
}
module.exports={schedule,next,add,edit,list,overview,remove,removePromise,syncPromise,syncPromises,explicitDue,matchesExplicit,globalQuietEnd,due,planDue,claimDue,skipBlockedDue,finish,recover,rescheduleTimezone};
