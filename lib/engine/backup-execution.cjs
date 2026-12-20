// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs');
// An old server resumes through answer/segments/pendingActionMessages. Keep only
// unsent bubbles in that view, so retrying a downgraded backup cannot replay the prefix.
const fields=['deliveryItems','deliveryCursor','deliveryVersion','deliveryDelivered','deliveryStep','finalQueued','photoJobs','pendingActionMessages','pendingMemoryReads','answer','segments','delivered','memoryRead'];
function project(execution,compatibility,backupMessage){
  if(!execution)return;
  require('./chat-moment-jobs.cjs').stripJobs(execution);
  const saved=[];
  for(const [id,run] of Object.entries(execution.runs||{})){
    if(!run.deliveryItems&&!run.photoJobs)continue;
    const original={};
    for(const key of fields)if(Object.hasOwn(run,key)){original[key]=run[key];delete run[key];}
    saved.push({id,fields:original});
    const interrupted=original.photoJobs?.some(job=>job.status==='pending');
    const pending=(original.deliveryItems||[]).slice(original.deliveryCursor||0)
      .filter(item=>!(item.source==='photo-wait'&&(interrupted||item.suppressed)));
    run.answer='';run.segments=[];run.delivered=0;run.memoryRead=original.memoryRead??null;
    run.pendingActionMessages=pending.map(item=>backupMessage(item.message));
    run.pendingMemoryReads=Object.fromEntries(pending.filter(item=>item.memoryRead).map(item=>[item.id,item.memoryRead]));
    if(interrupted){
      run.pendingActionMessages.push({id:S.id(),roleId:run.roleId,sender:'assistant',type:'text',content:'刚才的照片没拍完，要不要我再拍一次？',status:'sent',createdAt:run.updatedAt??run.createdAt});
    }
  }
  if(saved.length)compatibility.executionRuns=saved;
  // The old history reader suppresses private memory calls by their legacy name.
  // Retain the original wire representation for a byte-exact round trip in v2.
  const memoryCalls=[];
  for(const [targetId,turn] of Object.entries(execution.history||{})){
    for(const [b,block] of turn.blocks.entries())for(const [c,call] of block.assistant.tool_calls.entries()){
      if(call.function.name!=='memory_action')continue;
      memoryCalls.push({targetId,b,c,fn:call.function});
      // No assistant on the older server needs the parameters of this historical call.
      call.function={name:'recall_memory',arguments:'{}'};
    }
  }
  if(memoryCalls.length)compatibility.memoryCalls=memoryCalls;
}
function restore(input,compatibility){
  if(compatibility.executionRuns===undefined&&compatibility.memoryCalls===undefined)return input;
  const execution=input.engine?.data?.execution;
  if(!S.obj(execution))S.fail('备份缺少对应的执行记录');
  const copy={...execution},seen=new Set();
  if(compatibility.executionRuns!==undefined){
    if(!Array.isArray(compatibility.executionRuns))S.fail('待发送执行记录无效');
    copy.runs={...execution.runs};
    for(const item of compatibility.executionRuns){
      if(!S.obj(item)||typeof item.id!=='string'||!Object.hasOwn(copy.runs||{},item.id)||seen.has(item.id)||!S.obj(item.fields)||Object.keys(item.fields).some(key=>!fields.includes(key)))S.fail('待发送执行记录无效');
      seen.add(item.id);
      const run={...copy.runs[item.id]};for(const k of fields)delete run[k];
      copy.runs[item.id]=Object.assign(run,item.fields);
    }
  }
  if(compatibility.memoryCalls!==undefined){
    if(!Array.isArray(compatibility.memoryCalls))S.fail('记忆工具记录无效');
    copy.history={...execution.history};
    const copiedTurns=new Set();
    for(const row of compatibility.memoryCalls){
      if(!S.obj(row)||typeof row.targetId!=='string'||!Object.hasOwn(copy.history||{},row.targetId)||!Number.isSafeInteger(row.b)||!Number.isSafeInteger(row.c)||!S.obj(row.fn)||row.fn.name!=='memory_action'||typeof row.fn.arguments!=='string')S.fail('记忆工具记录无效');
      if(!copiedTurns.has(row.targetId)){copy.history[row.targetId]=structuredClone(copy.history[row.targetId]);copiedTurns.add(row.targetId);}
      const call=copy.history[row.targetId]?.blocks?.[row.b]?.assistant?.tool_calls?.[row.c];
      if(call?.function?.name!=='recall_memory')S.fail('记忆工具记录无效');
      call.function={name:row.fn.name,arguments:row.fn.arguments};
    }
  }
  return {...input,engine:{...input.engine,data:{...input.engine.data,execution:copy}}};
}
module.exports={project,restore};
