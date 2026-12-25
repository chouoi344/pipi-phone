// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs'),M=require('./models.cjs'),R=require('./registry.cjs'),T=require('./time.cjs'),J=require('./scheduler.cjs');
function timestamp(value){return S.integer(value,0,8640000000000000);}
function json(value,depth=0){
  if(depth>50)S.fail('模块数据层级过深');
  if(value===null||typeof value==='string'||typeof value==='boolean')return value;
  if(typeof value==='number'&&Number.isFinite(value))return value;
  if(Array.isArray(value))return value.map(x=>json(x,depth+1));
  if(!S.obj(value))S.fail('模块数据必须为 JSON');
  const output={};
  for(const [key,item]of Object.entries(value)){
    if(['__proto__','constructor','prototype'].includes(key))S.fail('模块数据字段无效');
    output[key]=json(item,depth+1);
  }
  return output;
}
function restore(s,a,current,validId){
  const staged=s.messages[Symbol.for('pipi.stagedMessages')];
  s.settings.timezone=a.settings.timezone===undefined||a.settings.timezone===''?T.DEFAULT_ZONE:T.validateTimezone(a.settings.timezone);
  s.settings.modules={};
  if(a.settings.modules!==undefined){
    if(!S.obj(a.settings.modules))S.fail('功能参数备份格式错误');
    for(const [id,values]of Object.entries(a.settings.modules))s.settings.modules[id]=R.validate(id,values,{},true);
  }
  if(a.settings.ai!==undefined){
    if(!S.obj(a.settings.ai)||!Array.isArray(a.settings.ai.sources))S.fail('模型备份格式错误');
    M.checkModelCounts(a.settings.ai);
    const input=structuredClone(a.settings.ai),previous={settings:structuredClone(current.settings)};
    const builtins=M.sanitize(M.migrate(previous)).sources.filter(source=>source.builtin);
    input.sources=input.sources.map(source=>{
      if(!S.obj(source))S.fail('服务商备份格式错误');
      const {key,clearKey,keySet,...out}=source;
      const builtin=builtins.find(item=>item.id===source.id);
      return builtin?{...out,...builtin}:out;
    });
    // Only matching credentials and local access approvals survive a restore.
    // Old backups can omit selections, purposes and model-specific defaults.
    s.settings.ai={sources:previous.settings.ai.sources};
    M.normalizeStoredModels(input);
    input.assign.voiceUnderstanding??='';
    M.save(s,input,{autoAssignTo:()=>false,restoring:true});
    if(input.explicitPurposes?.compress&&s.settings.modules.memory)delete s.settings.modules.memory.summaryModelId;
    if(input.imageTimeoutDefault===undefined){
      delete s.settings.ai.imageTimeoutDefault;
      M.migrate(s);
    }
  }else{delete s.settings.ai;M.migrate(s);}
  for(let i=0;i<s.roles.length;i++){
    const selected=S.text(a.roles[i].modelId,100);
    s.roles[i].modelId=selected;
  }
  const input=a.engine;
  if(input!==undefined&&!S.obj(input))S.fail('角色引擎备份格式错误');
  s.engine={summaries:{},jobs:[],data:{},usage:[]};
  R.ensure(s);
  if(input?.summaries!==undefined){
    if(!S.obj(input.summaries))S.fail('长对话记录备份格式错误');
    const H=require('./summary-history.cjs');
    let positions;
    for(const [roleId,summary]of Object.entries(input.summaries)){
      S.role(s,roleId);
      if(!S.obj(summary))S.fail('长对话记录格式错误');
      if(typeof summary.text!=='string')S.fail('长对话记录文字无效');
      const item={text:S.text(summary.text,60000),coveredUntil:timestamp(summary.coveredUntil),updatedAt:timestamp(summary.updatedAt)};
      if(summary.coveredMessageId!==undefined){
        const key=S.text(summary.coveredMessageId,100),message=staged?staged.get(key):s.messages.find(m=>m.id===key);
        if(message&&message.roleId!==roleId)S.fail('长对话记录不能引用其他会话的消息');
        if(message)item.coveredMessageId=key;
      }
      if(summary.chapters!==undefined){
        if(!Array.isArray(summary.chapters)||summary.chapters.length>H.MAX_CHAPTERS)S.fail('长对话分段记录无效');
        positions??=staged?{get:id=>staged.position(id)}:new Map(s.messages.map((m,i)=>[m.id,i]));
        const end=positions.get(item.coveredMessageId);
        let previous=-1,size=0;
        item.chapters=summary.chapters.map((part,index)=>{
          if(!S.obj(part)||typeof part.text!=='string')S.fail('长对话分段文字无效');
          // Never import another database's sequence numbers.
          const entry={text:S.text(part.text,60000),coveredUntil:timestamp(part.coveredUntil),updatedAt:timestamp(part.updatedAt)};
          size+=entry.text.length;
          if(size>H.MAX_ARCHIVE_CHARS&&summary.chapters.length>1)S.fail('长对话分段记录过长');
          if(part.coveredMessageId!==undefined){
            const at=positions.get(part.coveredMessageId),message=staged?staged.get(part.coveredMessageId):s.messages[at];
            if(!message||message.roleId!==roleId||H.isRecalled(message)||at<=previous||end===undefined||at>=end)
              S.fail('长对话分段记录与原消息不一致');
            entry.coveredMessageId=message.id;
            previous=at;
          }else if(index!==0||entry.coveredUntil>item.coveredUntil)S.fail('长对话分段时间无效');
          return entry;
        });
      }
      if(summary.ready===true&&item.coveredMessageId)item.ready=true;
      s.engine.summaries[roleId]=item;
    }
  }
  if(input?.data!==undefined){
    if(!S.obj(input.data))S.fail('模块数据备份格式错误');
    const namespaces=new Set([...R.modules,...R.retiredModules].map(module=>module.data).concat('execution'));
    for(const [namespace,data]of Object.entries(input.data)){
      if(!namespaces.has(namespace)||!S.obj(data))S.fail('模块数据命名空间无效');
      s.engine.data[namespace]=json(data);
    }
    // Leftovers of deleted friends (a background task can finish after the delete) are dropped, not fatal.
    const roleIds=new Set((s.roles||[]).map(r=>r.id));
    const media=s.engine.data.actions.roleMedia;
    if(media!==undefined){
      if(!Array.isArray(media))S.fail('角色图片媒体备份无效');
      const seen=new Set();
      s.engine.data.actions.roleMedia=media.filter(item=>{
        if(!S.obj(item))S.fail('角色图片媒体备份无效');
        if(!roleIds.has(item.roleId))return false;
        const id=validId(item.id);
        if(seen.has(id))S.fail('角色图片媒体备份无效');
        seen.add(id);
        S.image(item.image,false);
        timestamp(item.createdAt);
        if(item.prompt!==undefined)S.text(item.prompt,8000);
        return true;
      });
    }
    if(input.data.autonomy){
      const Aut=require('./autonomy.cjs');Aut.ensure(s);Aut.validateRestore(s.engine.data.autonomy);
      for(const name of ['profiles','plans','attempts'])for(const roleId of Object.keys(s.engine.data.autonomy[name]))if(!roleIds.has(roleId))delete s.engine.data.autonomy[name][roleId];
      s.engine.data.autonomy.history=s.engine.data.autonomy.history.filter(row=>roleIds.has(row?.roleId));
    }
    if(input.data.lifeMoments)require('./modules/life-moments.cjs').recover(s,{imported:true});
    if(input.data.execution)require('./execution.cjs').validateRestore(s);
    if(input.data.execution)require('./tool-history.cjs').validate(s);
    if(input.data.schedule)require('./modules/schedule.cjs').validateRestore(s);
  }
  // Only a full archive can carry an explicit replacement. Absence on a
  // projected/older snapshot is never a request to forget the user's policy.
  if(!Object.hasOwn(input?.data?.memory||{},'forgetMarkers')){
    const previous=current?.engine?.data?.memory;
    for(const {id} of s.roles){
      if(!previous?.forgetMarkers?.[id])continue;
      for(const key of ['forgetMarkers','forgottenHashes','forgetRevisions']){
        if(previous[key]?.[id]!==undefined)(s.engine.data.memory[key]??={})[id]=structuredClone(previous[key][id]);
      }
    }
  }
  if(input?.jobs!==undefined){
    if(!Array.isArray(input.jobs)||!input.jobs.every(S.obj))S.fail('提醒备份格式错误');
    // Check against the hard limits, not the saved preferences: lowering a preference after
    // creating reminders must not make that backup unrestorable.
    const settings={...R.values(s,'scheduler'),maxJobs:200,minIntervalHours:1};
    const tellIds=new Map();
    for(const [roleId,items]of Object.entries(s.engine.data.schedule?.promises||{})){
      tellIds.set(roleId,new Set(items.filter(p=>p.type==='tell').map(p=>p.id)));
    }
    for(const raw of J.repairRetryPairs(input.jobs)){
      S.role(s,raw.roleId);
      if(typeof raw.userRequested!=='boolean')S.fail('提醒来源标记无效');
      const item={id:validId(raw.id),roleId:raw.roleId,note:S.text(raw.note,4000).trim(),userRequested:S.bool(raw.userRequested),schedule:J.schedule(raw.schedule,settings),nextAt:timestamp(raw.nextAt),status:S.enumOf(raw.status,['pending','running','completed','failed','expired','cancelled']),createdAt:timestamp(raw.createdAt)};
      if(!item.note)S.fail('提醒内容不能为空');
      for(const key of ['updatedAt','lastRunAt','completedAt','deferredUntil','lastFinishedAt'])if(raw[key]!==undefined)item[key]=timestamp(raw[key]);
      if(raw.lastStatus!==undefined)item.lastStatus=S.enumOf(raw.lastStatus,['completed','failed','expired']);
      if(raw.deferredByGlobalQuiet!==undefined)item.deferredByGlobalQuiet=S.bool(raw.deferredByGlobalQuiet);
      if(raw.lastError!==undefined)item.lastError=S.text(raw.lastError,1000);
      if(raw.promiseIds!==undefined){
        const ids=tellIds.get(item.roleId);
        if(!Array.isArray(raw.promiseIds)||!raw.promiseIds.length||raw.promiseIds.length>(ids?.size||0)||raw.promiseIds.some(id=>typeof id!=='string'||!ids.has(id))||new Set(raw.promiseIds).size!==raw.promiseIds.length)S.fail('约定提醒关联无效');
        item.promiseIds=[...raw.promiseIds];
      }
      if(raw.promiseOnly!==undefined){
        if(raw.promiseOnly!==true||!item.promiseIds||!item.userRequested||item.schedule.type!=='once')S.fail('用户约定提醒来源无效');
        item.promiseOnly=true;
      }
      if(raw.promiseGenerated!==undefined){
        if(raw.promiseGenerated!==true||!item.promiseIds||item.userRequested||item.schedule.type!=='once')S.fail('约定提醒来源无效');
        item.promiseGenerated=true;
      }
      if(raw.promiseWindowAt!==undefined){
        const start=timestamp(raw.promiseWindowAt);
        if(!item.promiseGenerated||start<item.schedule.at||!Number.isFinite(item.lastRunAt)||start>item.lastRunAt)S.fail('约定提醒顺延时间无效');
        item.promiseWindowAt=start;
      }
      if(raw.promiseAttempts!==undefined){
        item.promiseAttempts=raw.promiseAttempts;
        J.normalizeEditedRetry(item);
        if(item.promiseAttempts!==undefined){
          if(!item.promiseGenerated)S.fail('约定提醒尝试记录无效');
          item.promiseAttempts=S.integer(raw.promiseAttempts,0,2);
        }
      }
      s.engine.jobs.push(item);
    }
    for(const role of s.roles)J.checkRestoreQuota(s,role.id,settings.maxJobs);
    const boundPromises=new Set();
    for(const job of s.engine.jobs)for(const id of job.promiseIds||[]){const key=job.roleId+'\0'+id;if(boundPromises.has(key))S.fail('同一约定不能关联多个提醒');boundPromises.add(key);}
  }
  J.recover(s);
  if(input?.usage!==undefined){
    if(!Array.isArray(input.usage)||!input.usage.every(S.obj))S.fail('模型用量备份格式错误');
    for(const raw of input.usage){
      if(typeof raw.estimated!=='boolean'||typeof raw.success!=='boolean')S.fail('模型用量标记无效');
      const item={at:timestamp(raw.at),modelId:S.text(raw.modelId,100),model:S.text(raw.model,200),purpose:S.text(raw.purpose,100),inputTokens:S.integer(raw.inputTokens,0,Number.MAX_SAFE_INTEGER),outputTokens:S.integer(raw.outputTokens,0,Number.MAX_SAFE_INTEGER),estimated:S.bool(raw.estimated),success:S.bool(raw.success)};
      Object.assign(item,require('./usage.cjs').details(raw));
      if(raw.inputEstimated!==undefined)item.inputEstimated=S.bool(raw.inputEstimated);
      if(raw.durationMs!==undefined&&raw.durationMs!==null)item.durationMs=S.integer(raw.durationMs,0,Number.MAX_SAFE_INTEGER);
      if(raw.sourceName!==undefined)item.sourceName=S.text(raw.sourceName,100);
      if(raw.error!==undefined&&raw.error!==null)item.error=require('./usage.cjs').displayError(S.text(raw.error,200));
      if(raw.eventId!==undefined||raw.id!==undefined)item.eventId=S.text(raw.eventId??raw.id,128);
      if(raw.day!==undefined)item.day=S.date(raw.day);
      s.engine.usage.push(item);
    }
  }
  if(input?.usageTotals!==undefined){
    const raw=input.usageTotals;
    if(!S.obj(raw)||!S.obj(raw.summary)||!Array.isArray(raw.models)||!raw.models.every(S.obj))S.fail('累计用量备份格式错误');
    const aggregate=value=>Object.fromEntries(Object.keys(require('./usage.cjs').empty()).map(key=>[key,S.integer(value[key],0,Number.MAX_SAFE_INTEGER)]));
    s.engine.usageTotals={summary:aggregate(raw.summary),models:raw.models.map(row=>({modelId:S.text(row.modelId,100),model:S.text(row.model,200),...aggregate(row)})),source:'retained-records-baseline',since:raw.since===null?null:timestamp(raw.since)};
    if(input.usageDaily!==undefined){
      if(!S.obj(input.usageDaily)||!Array.isArray(input.usageProcessed??[]))S.fail('用量日账备份格式错误');
      s.engine.usageProcessed=(input.usageProcessed??[]).map(id=>S.text(id,128));
      s.engine.usageDaily={};
      for(const [date,rows] of Object.entries(input.usageDaily)){
        if(!Array.isArray(rows)||!rows.every(S.obj))S.fail('用量日账备份格式错误');
        s.engine.usageDaily[S.date(date)]=rows.map(row=>({modelId:S.text(row.modelId,100),model:S.text(row.model,200),purpose:S.text(row.purpose,100),...aggregate(row)}));
      }
    }
  }else require('./usage.cjs').ensure(s);
  if(a.wallet.initializedRoles!==undefined||a.wallet.credits!==undefined){
    if(!S.obj(a.wallet.initializedRoles)||!Array.isArray(a.wallet.credits)||!a.wallet.credits.every(S.obj))S.fail('好友零钱初始化记录格式错误');
    for(const [roleId,value]of Object.entries(a.wallet.initializedRoles)){
      S.role(s,roleId);if(value!==true)S.fail('好友零钱初始化标记无效');s.wallet.initializedRoles[roleId]=true;
    }
    for(const credit of a.wallet.credits){
      S.role(s,credit.roleId);
      s.wallet.credits.push({id:validId(credit.id),roleId:credit.roleId,amountCents:S.integer(credit.amountCents,0,Number.MAX_SAFE_INTEGER),source:S.text(credit.source,100),createdAt:timestamp(credit.createdAt)});
    }
  }
  const payments=new Map(s.wallet.transactions.map(t=>[t.id,t]));
  for(const message of staged?staged.payments():s.messages)if(message.meta?.transactionId){
    const transaction=payments.get(message.meta.transactionId);
    if(message.meta.kind==='payment-receipt'||message.meta.kind==='payment-notice'){
      const receipt=message.meta.kind==='payment-receipt',{actor,action}=message.meta;
      if(transaction&&(transaction.roleId!==message.roleId||transaction.type!==message.meta.paymentType||transaction.amountCents!==message.meta.amountCents||transaction.status!==(action==='receive'?'received':'returned')||(actor==='user'&&transaction.direction!=='in')||(actor==='assistant'&&transaction.direction!=='out')||(receipt&&transaction.direction!=='in')))S.fail('款项回执与交易不一致');
      if(!receipt&&(actor==='system')!==(action==='expire'))S.fail('款项系统通知的处理人无效');
      continue;
    }
    if(!transaction||transaction.roleId!==message.roleId||transaction.type!==message.type||transaction.amountCents!==message.meta.amountCents||(transaction.stickerImage||'')!==(message.meta.stickerImage||''))S.fail('红包或转账消息与交易不一致');
  }
  return s;
}
module.exports={restore};
