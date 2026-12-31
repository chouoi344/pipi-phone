// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const descriptions={
  send_redpacket:'已发出红包，已扣款，卡片显示情况未确认。',send_transfer:'已发出转账，已扣款，卡片显示情况未确认。',handle_payment:'已处理这笔款项。',
  pat_user:'已拍了拍对方。',pause_outreach:'已暂停主动联系。',reply_quote:'已发出引用回复。',recall_message:'已撤回消息。',
  post_moment:'已发表朋友圈。',like_moment:'已点赞。',comment_moment:'已发表评论。',search_stickers:'已查询表情。',
  send_sticker:'已发表情。',send_voice:'已发送语音。',send_selfie:'已发出照片。',generate_image:'图片已保存。',send_image:'已发送图片。',
  update_own_profile:'已修改展示资料。',future_task:'已处理提醒。',select_message_targets:'已查询聊天记录。',
  query_life_schedule:'已查阅日程。',recall_memory:'已查阅共同记忆。',memorize_memory:'已处理共同记忆。',forget_memory:'已处理共同记忆。'
};
function toolResultForModel(name,value,args={},reused=false,options={}){
  const receipt=projectResult(name,value,args,options);
  if(!reused)return receipt;
  if(receipt.pending||receipt.ok===false)return {...receipt,reused:true};
  if(name==='pat_user')return {reused:true,result:'这次拍一拍已处理过，本次没有再拍。'};
  // Preserve the original facts without acknowledging a second write.
  const {ok,result,...facts}=receipt;
  return {...facts,reused:true,result:'本次未重复执行。'+(result?'上次结果为“'+result+'”':'沿用上次结果。')};
}
function projectResult(name,value,args,options={}){
  if(value?.candidates||value?.sent===false)return value;
  name=require('./registry.cjs').toolEffect(name,args,value).operation;
  if(name==='post_moment'){
    if(value?.pending)return {pending:true,photo:value.photo,result:'朋友圈正在准备配图，完成后会自动发布，目前还没发出。'};
    if(value?.momentId&&!value.duplicate&&!value.photo&&(args?.photo||args?.albumPhoto))
      return {ok:false,momentId:value.momentId,result:'此前已发纯文字，未附图，本次未重新发帖。'};
    if(value?.status==='text')return {ok:true,status:'text',momentId:value.momentId,result:'已发纯文字，未附图。'};
    if(['unknown','cancelled','failed'].includes(value?.status))
      return {ok:false,status:value.status,result:value.status==='unknown'?'朋友圈提交结果尚未确认。':value.status==='cancelled'?'朋友圈已取消，未发布。':'配图未完成，朋友圈未发布。'};
  }
  if(value?.error||value?.ok===false||value?.delivered==='failed'){
    const error=value.error||'动作结果尚未确认';
    const failed={ok:false,error,...(value.code&&{code:value.code})};
    if(name==='future_task'&&value.saved===false)
      return {...failed,saved:false,result:'这次没有创建提醒，到时不会唤醒你，也没有安排任何消息。仅凭这次聊天，你无法在约定时间主动提醒对方。'};
    return {...failed,result:'操作未成功。'};
  }
  if(value?.deliveryStatus==='queued')return {pending:true,result:'已保存，等待投递。'};
  if(value?.deliveryStatus==='rejected')return {ok:false,error:'消息投递被拒绝，未发出。'};
  if(name==='send_voice'&&value?.delivered==='text')return {ok:true,result:'已改成普通文字发送。'};
  const result=descriptions[name],receipt={ok:true,result};
  if(name==='send_photo')return value?.pending?{pending:true,result:'照片正在准备，完成后会自动发到聊天。'}:{ok:true,result:'照片已发送。',count:value?.count};
  if(!result)return value;
  switch(name){
    case 'send_redpacket':case 'send_transfer':{
      const delivered=value?.deliveryStatus==='delivered';
      const msg=name==='send_redpacket'?(delivered?'已发出红包，已扣款。':result):(delivered?'已发出转账，已扣款。':result);
      return {...receipt,result:msg,amountYuan:value?.amountYuan??(value?.amountCents===undefined?undefined:value.amountCents/100),note:value?.note};
    }
    case 'handle_payment':{
      const label=value?.type==='redpacket'?'红包':value?.type==='transfer'?'转账':'款项';
      const msg=value?.status==='received'?(value?.type==='redpacket'?'已领取红包。':'已收下'+label+'。'):value?.status==='returned'?'已退还'+label+'。':result;
      return {...receipt,result:msg,amountYuan:value?.amountYuan??(value?.amountCents===undefined?undefined:value.amountCents/100),note:value?.note};
    }
    case 'post_moment':return value?.duplicate
      ?{ok:false,momentId:value.momentId,result:'此前已在朋友圈发表过相同内容或配图，本次未重发。'}
      :{...receipt,momentId:value?.momentId,...(value?.photo&&{photo:value.photo})};
    case 'generate_image':return {...receipt,result:value?.sentToChat||value?.result==='图片已保存并发送。'?'图片已保存并发送。':result};
    case 'send_sticker':return {...receipt,...(value?.stickerId&&{stickerId:value.stickerId}),...(value?.meaning&&{meaning:value.meaning})};
    case 'send_selfie':return {...receipt,count:value?.count};
    case 'search_stickers':case 'select_message_targets':return value;
    case 'query_life_schedule':{
      const brief={...value};
      for(const key of ['events','promises','userEvents'])if(Array.isArray(brief[key]))brief[key]=brief[key].map(({status,...item})=>({...item,progress:status}));
      return brief;
    }
    case 'recall_memory':return {count:value?.count||0,memories:(value?.memories||[]).map(({id,type,content,recordedAt})=>({id,type,content,...(recordedAt?{recordedAt}:{})}))};
    case 'memorize_memory':return {saved:value?.saved,memoryId:value?.memoryId,message:value?.message??(value?.saved===true?'这条记忆已保存成功。为保护隐私，回看时参数会显示为空，无需重写或删除。':undefined),duplicate:value?.duplicate,archived:value?.archived};
    case 'forget_memory':return {forgotten:value?.forgotten,message:value?.message,locked:value?.locked,needsConfirmation:value?.needsConfirmation};
    case 'pause_outreach':{
      const untilText=Number.isFinite(value?.until)&&value.until>0&&value.until<=8.64e15&&(options.timezone||!value?.untilText)
        ?require('./time.cjs').format(value.until,options.timezone)
        :value?.untilText;
      return {...receipt,...(value?.minutes!==undefined?{minutes:value.minutes}:{}),...(untilText?{untilText}:{})};
    }
    case 'future_task':{
      const task=({id,note,schedule,nextAt,nextAtText})=>{
        const readable=Number.isFinite(nextAt)&&nextAt>0&&nextAt<=8.64e15&&(options.timezone||!nextAtText)
          ?require('./time.cjs').format(nextAt,options.timezone)
          :nextAtText;
        return {id,note,schedule,nextAt,...(readable?{nextAtText:readable}:{})};
      };
      if(value?.tasks)return {...receipt,...value,tasks:value.tasks.map(task)};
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
  if(name==='future_task'&&receipt?.saved===false)return receipt.result;
  if(name==='post_moment'&&(receipt.pending||receipt.status||value?.duplicate))return receipt.result;
  if(name==='forget_memory'&&typeof receipt?.forgotten==='boolean')
    return receipt.forgotten?'已遗忘指定记忆。':receipt.message||'记忆未变更。';
  return receipt?.ok===false?'动作未成功或结果尚未确认。':receipt?.result||descriptions[name]||'已完成先前的动作。';
}
module.exports={toolResultForModel,describe};
