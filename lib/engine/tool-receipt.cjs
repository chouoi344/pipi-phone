// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const descriptions={
  send_redpacket:'已发出红包，已扣款。卡片显示情况未确认，请勿重复发送。',send_transfer:'已发出转账，已扣款。卡片显示情况未确认，请勿重复发送。',handle_payment:'已处理这笔款项。',
  pat_user:'已拍了拍对方。',reply_quote:'已发出引用回复，不要重复说刚才引用回复里已经说过的话。',recall_message:'已撤回消息。',
  post_moment:'已发表朋友圈。',like_moment:'已点赞。',comment_moment:'已发表评论。',search_stickers:'已查询表情。',
  send_sticker:'已发表情。',send_voice:'已发送语音。',send_selfie:'已发出照片。',generate_image:'图片已保存。',send_image:'已发送图片。',
  update_own_profile:'已修改展示资料。',future_task:'已处理提醒。',select_message_targets:'已查询聊天记录。',
  query_life_schedule:'已查阅日程。',recall_memory:'已查阅共同记忆。',memorize_memory:'已处理共同记忆。',forget_memory:'已处理共同记忆。'
};
function toolResultForModel(name,value,args={}){
  if(value?.candidates||value?.sent===false)return value;
  name=require('./registry.cjs').toolEffect(name,args,value).operation;
  if(name==='post_moment'){
    if(value?.pending)return {pending:true,photo:value.photo,result:'朋友圈正在准备配图，完成后会自动发布。还没发出，不重复提交。'};
    if(value?.momentId&&!value.duplicate&&!value.photo&&(args?.photo||args?.albumPhoto))
      return {ok:false,momentId:value.momentId,result:'此前已发纯文字，未附图。没有重新发帖，请勿重复提交。'};
    if(value?.status==='text')return {ok:true,status:'text',momentId:value.momentId,result:'已发纯文字，未附图。'};
    if(['unknown','cancelled','failed'].includes(value?.status))
      return {ok:false,status:value.status,result:value.status==='unknown'?'朋友圈提交结果未确认，请勿重试。':value.status==='cancelled'?'朋友圈已取消，未发布。':'配图未完成，朋友圈未发布。请勿重试。'};
  }
  if(value?.error||value?.ok===false||value?.delivered==='failed'){
    const error=value.error||'动作结果尚未确认';
    return {ok:false,error,...(value.code&&{code:value.code}),result:'用自然的话继续聊天，不提技术原因，不要声称成功。'};
  }
  if(value?.deliveryStatus==='queued')return {pending:true,result:'已保存，等待实际投递，请勿声称已发出。'};
  if(value?.deliveryStatus==='rejected')return {ok:false,error:'消息投递被拒绝，请勿声称已经发出'};
  if(name==='send_voice'&&value?.delivered==='text')return {ok:true,result:'已改成普通文字，不要再重复或声称发了语音。'};
  const result=descriptions[name],receipt={ok:true,result};
  if(name==='send_photo')return value?.pending?{pending:true,result:'照片正在准备，完成后会直接发出，不要重复拍摄。'}:{ok:true,result:'照片已发送。',count:value?.count};
  if(!result)return value;
  switch(name){
    case 'send_redpacket':case 'send_transfer':case 'handle_payment':
      return {...receipt,amountYuan:value?.amountYuan??(value?.amountCents===undefined?undefined:value.amountCents/100),note:value?.note};
    case 'post_moment':return value?.duplicate
      ?{ok:false,momentId:value.momentId,result:'此前已在朋友圈发表过相同内容或配图，本次没有重发。请勿再次尝试。'}
      :{...receipt,momentId:value?.momentId,...(value?.photo&&{photo:value.photo})};
    case 'generate_image':return {...receipt,result:value?.sentToChat||value?.result==='图片已保存并发送。'?'图片已保存并发送。':result};
    case 'send_selfie':return {...receipt,count:value?.count};
    case 'search_stickers':case 'select_message_targets':return value;
    case 'query_life_schedule':{
      const brief={...value};
      for(const key of ['events','promises','userEvents'])if(Array.isArray(brief[key]))brief[key]=brief[key].map(({status,...item})=>({...item,progress:status}));
      return brief;
    }
    case 'recall_memory':return {count:value?.count||0,memories:(value?.memories||[]).map(({id,type,content})=>({id,type,content}))};
    case 'memorize_memory':return {saved:value?.saved,memoryId:value?.memoryId,message:value?.message??(value?.saved===true?'这条记忆已保存成功。为保护隐私，回看时参数会显示为空，无需重写或删除。':undefined),duplicate:value?.duplicate,archived:value?.archived};
    case 'forget_memory':return {forgotten:value?.forgotten,message:value?.message,locked:value?.locked};
    case 'future_task':{
      const task=({id,note,schedule,nextAt})=>({id,note,schedule,nextAt});
      if(value?.tasks)return {...receipt,...value};
      if(Array.isArray(value))return {...receipt,tasks:value.map(task)};
      return value?.deleted?{...receipt,result:'已删除提醒。'}:{...receipt,...task(value||{})};
    }
    default:return receipt;
  }
}
function describe(name,value,args){
  if(value?.candidates)return '尚未选定消息，需要根据候选继续确认。';
  if(value?.sent===false)return '这项内容尚未发送。';
  const receipt=toolResultForModel(name,value,args);
  if(name==='post_moment'&&(receipt.pending||receipt.status||value?.duplicate))return receipt.result;
  return receipt?.ok===false?'动作结果尚未确认。不要声称成功，也不要自动重复操作。':receipt?.result||descriptions[name]||'已完成先前的动作。';
}
module.exports={toolResultForModel,describe};
