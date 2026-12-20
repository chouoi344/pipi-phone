// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {randomUUID,createHash}=require('node:crypto'),T=require('./time.cjs'),R=require('./registry.cjs');
const {isDeepStrictEqual}=require('node:util');
function fail(message){throw Object.assign(new Error(message),{status:400,code:'VALIDATION'});}
const normalizeNote=text=>text.normalize('NFKC').replace(/^[\s\p{P}]*(?:请)?(?:提醒|告诉)(?:我|用户|对方|你)?/u,'').replace(/[\p{P}\s]/gu,'');
function promiseRows(state,roleId){return state.engine?.data?.schedule?.promises?.[roleId]||[];}
function linkedPromises(state,job){return promiseRows(state,job.roleId).filter(item=>job.promiseIds?.includes(item.id));}
function sameTime(job,at){return job.schedule.type==='once'&&Math.floor(job.schedule.at/60000)===Math.floor(at/60000);}
const promiseJobId=(roleId,id)=>'promise-'+createHash('sha256').update(roleId+'\0'+id).digest('hex').slice(0,32);
function promiseStatus(state,job,status,at){
  for(const item of linkedPromises(state,job))if(item.status==='pending'){
    item.status=status;item.updatedAt=at;
    if(status==='done')item.note='约定已实际告知';
    if(status==='missed'&&job.lastError)item.note=job.lastError.slice(0,500);
  }
}
function checkQuota(state,roleId){
  if(list(state,roleId).length>=R.values(state,'scheduler').maxJobs)fail('这位好友的未完成提醒已达上限');
}
function checkRestoreQuota(state,roleId,limit){
  const pending=list(state,roleId);
  if(pending.length<=limit)return;
  // Earlier tell jobs could exceed the hard limit. Editing one retains its ID
  // even when a recurring schedule cancels the original link.
  const originalIds=new Set(promiseRows(state,roleId).filter(p=>p.type==='tell').map(p=>promiseJobId(roleId,p.id)));
  const ordinary=pending.filter(job=>!originalIds.has(job.id)||(!job.promiseGenerated&&job.updatedAt===undefined));
  if(ordinary.length>limit)fail('好友未完成提醒超过数量上限');
}
function ownedByPromise(job,id){return job.promiseOnly||job.promiseGenerated||job.id===promiseJobId(job.roleId,id);}
function keepTimer(job){return job.promiseIds.length>1||job.userRequested&&!job.promiseOnly;}
function unlinkPromise(job,id){
  job.promiseIds=job.promiseIds.filter(link=>link!==id);
  if(!job.promiseIds.length)delete job.promiseIds;
}
function detachPromise(state,job,id){
  unlinkPromise(job,id);
  if(!job.promiseIds&&ownedByPromise(job,id))state.engine.jobs=state.engine.jobs.filter(row=>row!==job);
}
// A note-only edit during the first retry used to keep the original plan's
// time, while moving the linked promise to nextAt and dropping its source tag.
function editedRetry(job){
  return job.promiseGenerated===undefined&&job.promiseAttempts===1&&typeof job.id==='string'&&/^promise-[a-f0-9]{32}$/.test(job.id)&&
    Number.isSafeInteger(job.updatedAt)&&Number.isSafeInteger(job.lastRunAt)&&Number.isSafeInteger(job.lastFinishedAt)&&
    job.lastRunAt<=job.lastFinishedAt&&['failed','completed','expired'].includes(job.lastStatus);
}
function normalizeEditedRetry(job){
  if(!editedRetry(job)||(job.schedule.type==='once')!==Boolean(job.promiseIds?.length))return;
  if(job.schedule.type==='once'&&job.nextAt!==job.schedule.at){
    if(job.nextAt!==job.lastFinishedAt+5*60000||job.schedule.at>job.lastRunAt)return;
    job.schedule={type:'once',at:job.nextAt};
  }
  delete job.promiseAttempts;
}
// Old exports sometimes rebuilt the link as a second row with the very same ID.
// Fold only that exact retry + freshly synthesized link pair before ID validation.
function repairRetryPairs(jobs){
  const orphaned=jobs.filter(job=>job.promiseAttempts===1&&job.promiseIds===undefined&&editedRetry(job)&&
    job.schedule?.type==='once'&&job.status==='pending'&&job.lastStatus==='failed'&&
    job.nextAt===job.lastFinishedAt+5*60000&&Number.isSafeInteger(job.schedule.at)&&job.schedule.at<=job.lastRunAt);
  if(!orphaned.length)return jobs;
  const byId=new Map(orphaned.map(job=>[job.id,[]]));
  for(const job of jobs)byId.get(job.id)?.push(job);
  const replacements=new Map(),twins=new Set();
  for(const stale of orphaned){
    const matches=byId.get(stale.id);
    if(matches.length!==2)continue;
    const twin=matches.find(row=>row!==stale);
    if(twin?.promiseGenerated!==true||twin.status!=='pending'||twin.userRequested!==false||
       twin.roleId!==stale.roleId||twin.note!==stale.note||twin.createdAt!==stale.createdAt||
       twin.schedule?.type!=='once'||twin.schedule.at!==stale.nextAt||twin.nextAt!==stale.nextAt||
       !Array.isArray(twin.promiseIds)||typeof twin.roleId!=='string'||!twin.promiseIds.some(id=>typeof id==='string'&&promiseJobId(twin.roleId,id)===twin.id)||
       twin.lastRunAt!==undefined||twin.promiseAttempts!==undefined)continue;
    replacements.set(stale,{...stale,promiseIds:twin.promiseIds});
    twins.add(twin);
  }
  return twins.size?jobs.filter(job=>!twins.has(job)).map(job=>replacements.get(job)||job):jobs;
}
function syncPromise(state,roleId,item,now=Date.now(),migrating=false){
  const jobs=state.engine.jobs;
  let job=jobs.find(row=>row.roleId===roleId&&row.promiseIds?.includes(item.id));
  if(item.executionOwner==='server'||item.executionOwner==='unverified'){
    // An independent phone reminder may have been linked by older repair code.
    if(job){
      if(keepTimer(job))unlinkPromise(job,item.id);
      else detachPromise(state,job,item.id);
    }
    return;
  }
  const precise=item.type==='tell'&&Number.isSafeInteger(item.dueAt)&&item.dueAt>0;
  // A generated job can become a user's own timer while retaining its ID.
  // Ending the promise must only release its link, regardless of creation order.
  if(job&&awaiting(job)&&(!precise||item.status!=='pending')&&keepTimer(job)){
    unlinkPromise(job,item.id);return;
  }
  if(job&&item.type!=='tell'){detachPromise(state,job,item.id);return;}
  if(item.status!=='pending'){
    if(job&&awaiting(job)){
      job.status=['done','completed'].includes(item.status)?'completed':item.status==='missed'?'failed':item.status;
      job.completedAt=item.updatedAt||now;job.lastFinishedAt=job.completedAt;
      if(['completed','failed','expired'].includes(job.status))job.lastStatus=job.status;
      promiseStatus(state,job,item.status,job.completedAt);
    }
    return job;
  }
  if(!precise){
    if(job)detachPromise(state,job,item.id);
    return;
  }
  const matches=row=>sameTime(row,item.dueAt)&&normalizeNote(row.note)===normalizeNote(item.content);
  const previous=job;
  if(!job||!matches(job)){
    if(previous?.status==='running')fail('约定正在执行，请稍后再修改');
    job=jobs.find(row=>row.roleId===roleId&&['pending','running','completed'].includes(row.status)&&matches(row));
    // Check the net change before unlinking anything. Old databases may
    // already be over quota; rebuilding their links must remain lossless.
    const replacing=previous&&previous.promiseIds.length===1&&ownedByPromise(previous,item.id)&&awaiting(previous);
    if(!job&&!replacing&&!migrating)checkQuota(state,roleId);
    if(previous)detachPromise(state,previous,item.id);
  }
  if(!job){
    job={id:promiseJobId(roleId,item.id),roleId,note:item.content,userRequested:false,schedule:{type:'once',at:item.dueAt},nextAt:item.dueAt,status:'pending',createdAt:item.createdAt??now,promiseGenerated:true};
    // Splitting the first member of a shared reminder leaves its original ID in use.
    if(state.engine.jobs.some(row=>row.id===job.id))job.id='promise-'+randomUUID().replaceAll('-','');
    state.engine.jobs.push(job);
  }
  job.promiseIds??=[];if(!job.promiseIds.includes(item.id))job.promiseIds.push(item.id);
  if(job.status==='completed')promiseStatus(state,job,'done',job.completedAt||now);
  else if(['failed','expired','cancelled'].includes(job.status))promiseStatus(state,job,job.status==='failed'?'missed':job.status,job.completedAt||now);
  return job;
}
function syncPromises(state,now=Date.now()){
  state.engine.jobs=repairRetryPairs(state.engine.jobs);
  const bindings=new Map();
  for(const job of state.engine.jobs){
    normalizeEditedRetry(job);
    for(const id of job.promiseIds||[])bindings.set(job.roleId+'\0'+id,job);
  }
  for(const [roleId,list]of Object.entries(state.engine?.data?.schedule?.promises||{})){
    if(!state.roles.some(role=>role.id===roleId&&!role.deleted))continue;
    for(const item of list){
      const job=bindings.get(roleId+'\0'+item.id),status=job?.status==='failed'?'missed':job?.status==='completed'?'done':job?.status;
      if(!item.executionOwner&&job&&item.type==='tell'&&Number.isSafeInteger(item.dueAt)&&sameTime(job,item.dueAt)&&normalizeNote(job.note)===normalizeNote(item.content)&&(item.status===status||item.status==='pending'&&job.status==='running'))continue;
      if(!job&&(item.status!=='pending'||item.type!=='tell'||!Number.isSafeInteger(item.dueAt)||item.dueAt<=0))continue;
      syncPromise(state,roleId,item,now,true);
    }
  }
  // An old outreach ticket is never a second route after the exact reminder is migrated.
  for(const record of Object.values(state.engine?.data?.outreach?.records||{}))if(record.pending?.kind==='promise')delete record.pending;
}
function editLinkedPromises(state,job,now){
  const tz=state.settings.timezone||T.DEFAULT_ZONE,parts=T.parts(job.nextAt,tz),hm=String(parts.hour).padStart(2,'0')+':'+String(parts.minute).padStart(2,'0');
  for(const item of linkedPromises(state,job))Object.assign(item,{content:job.note,date:T.dayKey(job.nextAt,tz),time:hm,dueHm:hm,dueAt:job.nextAt,updatedAt:now});
}
function ordinaryReminder(job){
  delete job.promiseOnly;
  delete job.promiseGenerated;delete job.promiseAttempts;delete job.promiseWindowAt;
  delete job.deferredUntil;delete job.deferredByGlobalQuiet;
}
function schedule(input,settings,timezone=T.DEFAULT_ZONE){
  if(!input||typeof input!=='object'||Array.isArray(input)||!['once','daily','weekly','interval'].includes(input.type))fail('提醒重复方式无效');
  if(input.type==='once'){
    let at=input.at;
    if(typeof at==='string'){
      const datePart=at.slice(0,10),dateValue=Date.parse(datePart+'T00:00:00Z');
      if(!Number.isFinite(dateValue)||new Date(dateValue).toISOString().slice(0,10)!==datePart)fail('提醒日期无效');
      const local=at.match(/^(\d{4}-\d{2}-\d{2})[T ]((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d))?$/);
      if(local)at=T.resolveLocal(local[1],local[2],timezone||T.DEFAULT_ZONE)+Number(local[3]||0)*1000;
      else if(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(at))at=Date.parse(at);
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
function next(plan,after,timezone=T.DEFAULT_ZONE,anchor=after){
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
  const plan=schedule(input.schedule,p,state.settings.timezone||T.DEFAULT_ZONE),nextAt=next(plan,now,state.settings.timezone||T.DEFAULT_ZONE,now);
  if(nextAt===null)fail('提醒时间必须在将来');
  const note=input.note.trim();
  // schedule() has already resolved the timezone and sorted the weekdays.
  // A second create cannot downgrade a verified request or shift its time.
  // A manual tell uses direct delivery but isn't a separate reminder draft.
  // Let the first matching draft adopt it. Later drafts are independent.
  const existing=state.engine.jobs.find(job=>job.roleId===roleId&&job.status==='pending'&&!(input.requestId&&job.userRequested&&!job.promiseOnly)&&(
    job.note===note&&isDeepStrictEqual(job.schedule,plan)&&(plan.type!=='interval'||job.nextAt===nextAt)||
    job.promiseGenerated&&plan.type==='once'&&sameTime(job,nextAt)&&normalizeNote(job.note)===normalizeNote(note)));
  if(existing){
    if(input.userRequested)delete existing.promiseOnly;
    if(!existing.promiseGenerated&&(existing.userRequested||!input.userRequested))return existing;
    Object.assign(existing,{note,schedule:plan,nextAt,updatedAt:now,userRequested:input.userRequested});
    ordinaryReminder(existing);
    if(existing.promiseIds?.length)editLinkedPromises(state,existing,now);
    return existing;
  }
  checkQuota(state,roleId);
  const job={id:randomUUID(),roleId,note,userRequested:input.userRequested,schedule:plan,nextAt,status:'pending',createdAt:now};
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
  const p=R.values(state,'scheduler'),plan=input.schedule===undefined?job.schedule:schedule(input.schedule,p,state.settings.timezone||T.DEFAULT_ZONE);
  if(input.note!==undefined&&(typeof input.note!=='string'||!input.note.trim()||input.note.length>4000))fail('提醒内容须在 1 到 4000 字以内');
  if(input.userRequested!==undefined&&typeof input.userRequested!=='boolean')fail('请说明提醒是否由用户要求');
  const nextAt=input.schedule===undefined?job.nextAt:next(plan,now,state.settings.timezone||T.DEFAULT_ZONE,now);
  if(nextAt===null)fail('提醒时间必须在将来');
  // Only the human editor omits the source field and submits a changed time.
  // A model edit always carries the verified source from actions.cjs.
  const humanTime=input.schedule!==undefined&&!Object.hasOwn(input,'userRequested');
  Object.assign(job,{note:input.note===undefined?old.note:input.note.trim(),userRequested:input.userRequested??(humanTime||old.userRequested),schedule:plan,nextAt,updatedAt:now});delete job.deferredUntil;delete job.deferredByGlobalQuiet;
  if(job.promiseIds?.length){
    if(job.promiseGenerated&&job.promiseAttempts&&plan.type==='once'&&input.schedule===undefined)job.schedule={type:'once',at:nextAt};
    ordinaryReminder(job);
    if(plan.type==='once')editLinkedPromises(state,job,now);
    else{promiseStatus(state,job,'cancelled',now);delete job.promiseIds;}
  }
  return job;
}
function remove(state,roleId,id){const job=find(state,roleId,id);promiseStatus(state,job,'cancelled',Date.now());state.engine.jobs=state.engine.jobs.filter(j=>j!==job);return job;}
function removePromise(state,roleId,id){
  const job=state.engine.jobs.find(row=>row.roleId===roleId&&row.promiseIds?.includes(id));
  if(!job)return;
  if(keepTimer(job))unlinkPromise(job,id);
  else remove(state,roleId,job.id);
}
function explicitDue(state,roleId,now,onlineSince=now){
  const grace=R.values(state,'scheduler').lateGraceHours*3600000;
  return (state.engine?.jobs||[]).some(job=>job.roleId===roleId&&job.userRequested&&job.status==='pending'&&job.nextAt<=now&&(job.nextAt>=onlineSince||now-job.nextAt<=grace));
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
  return outreach.quietHoursEnabled?T.quietEnd(outreach,at,state.settings.timezone||T.DEFAULT_ZONE):at;
}
function promiseDeadline(job){return (job.promiseWindowAt??job.schedule.at)+30*60000;}
function skipBlocked(job,now,tz){
  const update=job.schedule.type==='once'
    ?{status:'expired',completedAt:now}
    :{nextAt:next(job.schedule,now,tz,job.nextAt)};
  return {...update,lastStatus:'expired',lastFinishedAt:now,lastError:'提醒到期时好友在黑名单中，已跳过本次提醒'};
}
function skipBlockedDue(state,roleId,now){
  // A sleeping phone may miss every tick between block and unblock.
  const changes=state.engine.jobs.filter(job=>job.roleId===roleId&&job.status==='pending'&&job.nextAt<=now)
    .map(job=>[job.id,skipBlocked(job,now,state.settings.timezone||T.DEFAULT_ZONE)]);
  claimDue(state,changes);
}
function planDue(state,now,available=()=>true,onlineSince=now){
  const changes=[],p=R.values(state,'scheduler'),tz=state.settings.timezone||T.DEFAULT_ZONE;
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
      const dueAt=job.userRequested?job.nextAt:Math.max(quietEnd(job.nextAt),deferred);
      const graceFrom=job.userRequested?dueAt:Math.max(dueAt,Math.min(saved,now));
      // Quiet time postpones the original 30-minute window. The five-minute
      // retry itself must never start a fresh window.
      const windowAt=job.promiseGenerated?Math.max(job.promiseWindowAt??quietEnd(job.schedule.at),
        dueAt>job.nextAt?dueAt:0,Math.min(saved,now)):0;
      if(job.promiseGenerated?now>=windowAt+30*60000:graceFrom<onlineSince&&now-graceFrom>p.lateGraceHours*3600000){
        update=job.schedule.type==='once'
          ?{status:'expired',completedAt:now}
          :{nextAt:next(job.schedule,now,tz,job.nextAt)};
        update.lastStatus='expired';update.lastFinishedAt=now;
      }else if(!job.userRequested&&(dueAt>now||quietUntil>now)){
        const deferredUntil=Math.max(dueAt,quietUntil);
        if(deferredUntil!==saved)update={deferredUntil,deferredByGlobalQuiet:true};
      }else if(available(job)&&(!job.promiseGenerated||require('./modules/outreach.cjs').allowsPromise(state,job.roleId,now))){
        update={status:'running',lastRunAt:now};
        if(job.promiseGenerated&&windowAt>job.schedule.at)update.promiseWindowAt=windowAt;
      }
      else if(job.deferredUntil&&saved!==dueAt)update={};
    }
    if(update)changes.push([job.id,update,job.nextAt,job.updatedAt,job.lastRunAt]);
  }
  return changes;
}
function claimDue(state,changes){
  const updates=new Map(changes.map(change=>[change[0],change])),ready=[];
  for(const job of state.engine.jobs){
    const change=updates.get(job.id);
    if(!change||job.status!=='pending'||job.finishedOccurrence===job.nextAt)continue;
    // The write transaction can already contain a newer occurrence or edit.
    const [,update,nextAt,updatedAt,lastRunAt]=change;
    if(nextAt!==undefined&&(job.nextAt!==nextAt||job.updatedAt!==updatedAt||job.lastRunAt!==lastRunAt))continue;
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
function finish(state,id,{now=Date.now(),error='',deliveredText,manualRetry=false}={}){
  const job=state.engine.jobs.find(j=>j.id===id);if(job?.status!=='running')return;
  if(job.promiseGenerated&&deliveredText===false&&!error)error='尚无可兑现约定的文字或语音';
  if(error)job.lastError=String(error).slice(0,1000);else delete job.lastError;
  job.lastStatus=error?'failed':'completed';job.lastFinishedAt=now;job.finishedOccurrence=job.nextAt;
  if(job.promiseGenerated&&error){
    job.promiseAttempts=(job.promiseAttempts||0)+1;
  }
  if(job.schedule.type==='once'){job.status=job.lastStatus;job.completedAt=now;}
  else{job.nextAt=next(job.schedule,now,state.settings.timezone||T.DEFAULT_ZONE,job.nextAt);job.status='pending';}
  if(job.schedule.type==='once')promiseStatus(state,job,error?'missed':'done',now);
  return job;
}
function deliveredWords(run){
  if(!run)return false;
  // Legacy runs only recorded a count into the original text segments.
  if(!run.deliveryItems?.length)return Boolean(run.delivered>0&&run.segments?.slice(0,run.delivered).some(text=>text.trim()));
  return run.deliveryItems.slice(0,run.deliveryCursor||0).some(item=>
    !item.suppressed&&(!item.deliveryStatus||item.deliveryStatus==='delivered')&&
    !['photo-wait','photo-error'].includes(item.source)&&item.message.sender==='assistant'&&
    ['text','voice'].includes(item.message.type)&&item.message.content.trim());
}
function recover(state){
  syncPromises(state);
  const E=require('./execution.cjs');E.recover(state);require('./autonomy.cjs').recover(state);
  require('./modules/life-moments.cjs').recover(state);
  for(const job of state.engine?.jobs||[])if(job.status==='running'){
    const run=E.data(state).runs[`job:${job.id}:${job.nextAt}`];
    if(run||job.finishedOccurrence===job.nextAt){
      const words=deliveredWords(run);
      finish(state,job.id,{deliveredText:words,error:words||!job.promiseGenerated&&run?.status==='completed'?'':'服务重启中断了提醒，未重复执行已开始的动作'});
    }
    else job.status='pending';
  }
}
function rescheduleTimezone(state,now=Date.now()){
  for(const job of state.engine?.jobs||[])if(job.status==='pending'&&['daily','weekly'].includes(job.schedule.type)){job.nextAt=next(job.schedule,now,state.settings.timezone);delete job.deferredUntil;delete job.deferredByGlobalQuiet;}
}
module.exports={deliveredWords,schedule,next,add,edit,list,overview,remove,removePromise,syncPromise,syncPromises,normalizeEditedRetry,repairRetryPairs,checkRestoreQuota,explicitDue,matchesExplicit,globalQuietEnd,promiseDeadline,due,planDue,claimDue,skipBlockedDue,finish,recover,rescheduleTimezone};
