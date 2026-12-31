// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs'),history=require('./summary-history.cjs');

// Only the current friend's live turn can supply a user request. Creating,
// editing or deleting a reminder checks message origin, never its wording.
function currentUserMessages(state,ctx){
  if(ctx.kind!=='chat'||!ctx.targetId||ctx.outreach||ctx.outreachTicket||ctx.jobId)return [];
  // This turn is normally at the end of the chat. Do not copy or scan all
  // previous messages for every proposed reminder.
  const end=state.messages.findLastIndex(m=>m.roleId===ctx.roleId&&m.id===ctx.targetId);
  const messages=[];
  let remaining=ctx.liveRequestIds?.size??1;
  for(let i=end;i>=0&&remaining;i--){
    const m=state.messages[i];
    if(ctx.liveRequestIds?!ctx.liveRequestIds.has(m.id):i!==end)continue;
    remaining--;
    if(m.roleId!==ctx.roleId||m.sender!=='user'||!ctx.liveRequestIds&&m.status!=='pending')continue;
    if(!['text','voice'].includes(m.type)||m.meta?.forwardedFromRole||history.isRecalled(m))continue;
    messages.push(m);
  }
  return messages.reverse();
}
function authorizeReminderDeletion(state,ctx,id){
  const job=ctx.scheduler.list(state,ctx.roleId).find(item=>item.id===id);
  if(!job)S.fail('提醒不存在');
  if(!job.userRequested)return;
  if(currentUserMessages(state,ctx).length)return;
  S.fail('删除用户指定的提醒前，请先确认要删除的内容');
}

// The model supplies the task, schedule and source. The scheduler validates
// the proposed values. Background activity cannot claim a user request.
function applyPermissions(state,ctx,args){
  if(ctx.outreach||ctx.outreachTicket)S.fail('主动联系期间该提醒操作不可用',403,'TOOL_UNAVAILABLE');
  if(args.action==='delete')return authorizeReminderDeletion(state,ctx,args.id);
  if(args.action!=='create'&&args.action!=='edit')return;
  const editsUserTask=args.action==='edit'&&state.engine.jobs.some(job=>
    job.roleId===ctx.roleId&&job.id===args.id&&job.userRequested);
  if(!editsUserTask&&args.userRequested!==true)return;
  if(currentUserMessages(state,ctx).length)return;
  if(editsUserTask)S.fail('修改用户指定的提醒前，请先确认要调整的内容');
  args.userRequested=false;
}
module.exports={applyPermissions};
