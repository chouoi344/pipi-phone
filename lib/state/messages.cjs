// SPDX-License-Identifier: MIT
'use strict';
const history=require('../engine/summary-history.cjs');
function retryable(m){
  return m?.sender==='user'&&(m.status==='error'||m.status==='sent'&&m.replyStopped===true);
}
function checkOwner(record,roleId,label='消息'){
  if(roleId!==undefined&&record.roleId!==roleId)require('../state.cjs').fail(label+'不属于当前好友',409,'ROLE_MISMATCH');
}
// Chat order is commit order. Wall-clock times can collide or move backwards.
function incomingAfter(messages,roleId,id,limit){
  if(id===null)return messages.some(message=>message.roleId===roleId)?limit:0;
  const {isIncoming}=require('../android-notifications.cjs');
  let count=0;
  for(let i=messages.length-1;i>=0;i--){
    const message=messages[i];
    if(message.roleId!==roleId)continue;
    if(message.id===id)return count;
    if(isIncoming(message)&&++count>=limit)return limit;
  }
  return limit; // Deleted, unknown, or belongs to a different conversation.
}
function unreadAfter(state,friend,id){
  if(!friend.unread||id!==null&&(typeof id!=='string'||!id))return friend.unread;
  const lookup=state[Symbol.for('pipi.incomingAfter')];
  return lookup?lookup(friend.id,id,friend.unread):incomingAfter(state.messages,friend.id,id,friend.unread);
}
function removeUnread(state,friend,selected){
  if(!friend.unread||friend.manualUnread)return;
  const {isIncoming}=require('../android-notifications.cjs');
  // Compare every selected row with the original boundary, including bulk deletion.
  const candidate=state[Symbol.for('pipi.unreadCandidate')];
  const removed=selected.filter(m=>isIncoming(m)&&(!candidate||candidate(friend.id,m.id))&&unreadAfter(state,friend,m.id)<friend.unread);
  friend.unread=Math.max(0,friend.unread-removed.length);
}
function incrementUnread(friend){
  // A manually pinned reminder is not an extra incoming message.
  friend.unread=friend.manualUnread?1:Math.min(100000,(friend.unread||0)+1);
  delete friend.manualUnread;
}
function create({
  bool,chatAllowed,cleanChatCopy,detachMessages,enumOf,fail,find,formatPatSuffix,forwardEntries,
  hasExpiredMedia,id,image,mediaMeta,message,quoteSnapshot,role,selectedRecords,text,
}){
  function favoriteMeta(message){
    const copy=mediaMeta(message.meta,message.type);
    // Do not turn a previously hidden photo into a permanent favorite.
    // Only redact unavailable quotes on the new copy, including old forwards.
    function hidePhoto(meta){
      const quote=meta?.quote;
      if(quote?.unavailable&&(quote.type==='image'||quote.image||quote.modelImage||quote.thumb))cleanChatCopy({meta});
      for(const entry of meta?.entries||[])hidePhoto(entry.meta);
    }
    hidePhoto(copy);
    return copy;
  }
  const waiting=(s,m)=>m.status==='pending'&&s[Symbol.for('pipi.waitingIds')]?.has(m.id);
  return function apply(s,type,p,now){
    switch(type){
      case 'conversation.pin':role(s,p.roleId).pinned=bool(p.pinned);
      break;
      case 'conversation.mute':role(s,p.roleId).muted=bool(p.muted);
      break;
      case 'conversation.hide':role(s,p.roleId).hidden=bool(p.hidden);
      break;
      case 'conversation.read':{
        const r=role(s,p.roleId);
        // An explicit null clears a manual unread flag only if the chat is still
        // empty. Older clients omit this field and keep their original behavior.
        r.unread=Object.hasOwn(p,'throughMessageId')?unreadAfter(s,r,p.throughMessageId):0;
        if(!r.unread)delete r.manualUnread;
        break;
      }
      case 'conversation.unread':{
        const r=role(s,p.roleId);
        if(!r.unread){r.manualUnread=true;r.unread=1;}
        break;
      }
      case 'conversation.delete':
      case 'conversation.clear':{
        const r=role(s,p.roleId);
        const forget=type==='conversation.clear'&&p.forgetMemories!==undefined&&bool(p.forgetMemories);
        require('../engine/actions.cjs').returnPending(s,r.id,now);
        const rows=s.messages.filter(x=>x.roleId===r.id);
        history.invalidateSources(s,r.id,rows,{forget});
        detachMessages(s,new Set(rows.map(x=>x.id)));
        delete s.engine.summaries[r.id];
        // Reply drafts and action records describe the removed chat. A reminder run that will resume keeps its records so finished actions are not repeated.
        const execution=require('../engine/execution.cjs').data(s);
        for(const [key,run] of Object.entries(execution.runs))if(run.roleId===r.id&&!(run.jobId&&['running','interrupted'].includes(run.status)))delete execution.runs[key];
        execution.actions=execution.actions.filter(action=>action.roleId!==r.id||execution.runs[action.runId]);
        // Outreach notes about unanswered messages and a pending "talk later" follow-up also describe the removed chat.
        const outreach=s.engine.data?.outreach;
        if(outreach){const rec=outreach.records?.[r.id];if(rec){rec.unanswered=0;rec.unansweredMsgs=[];}delete outreach.replyFacts?.[r.id];delete outreach.holds?.[r.id];}
        const memory=s.engine.data?.memory;
        if(memory)for(const key of ['lastExtracted','lastExtractedAt','cursors'])delete memory[key]?.[r.id];
        if(forget){
          const sched=s.engine.data?.schedule;
          if(sched)for(const key of ['promises','userEvents','plans'])if(sched[key])delete sched[key][r.id];
          if(Array.isArray(s.engine.jobs))s.engine.jobs=s.engine.jobs.filter(j=>!(j.roleId===r.id&&j.promiseGenerated&&j.status==='pending'));
        }
        r.unread=0;
        delete r.manualUnread;
        if(type==='conversation.delete')r.hidden=true;
        break;
      }
      case 'message.delete':{
        const m=find(s.messages,p.id),friend=s.roles.find(item=>item.id===m.roleId);
        checkOwner(m,p.roleId);
        if(m.status==='pending'&&!waiting(s,m))fail('正在生成中，请稍后删除消息',409,'CHAT_BUSY');
        if(friend)removeUnread(s,friend,[m]);
        history.invalidateSources(s,m.roleId,[m]);
        history.invalidateCovered(s,m.roleId,[m]);
        detachMessages(s,new Set([p.id]));
        break;
      }
      case 'message.deleteMany':{
        const r=role(s,p.roleId),selected=selectedRecords(s.messages,p.ids);
        if(selected.some(m=>m.roleId!==r.id))fail('只能删除当前会话的消息');
        if(selected.some(m=>m.status==='pending'&&!waiting(s,m)))fail('正在生成中，请稍后删除消息',409,'CHAT_BUSY');
        removeUnread(s,r,selected);
        history.invalidateCovered(s,r.id,selected);
        history.invalidateSources(s,r.id,selected);
        detachMessages(s,new Set(selected.map(m=>m.id)));
        break;
      }
      case 'message.recall':{
        const m=find(s.messages,text(p.id,100),'消息');
        checkOwner(m,p.roleId);
        const ownPat=m.sender==='system'&&m.meta?.kind==='pat'&&m.meta.author==='me';
        if(!(m.sender==='user'&&['text','image','voice','forward'].includes(m.type)&&(m.status==='sent'||waiting(s,m)))&&!ownPat)fail('只能撤回本人已发送的消息或拍一拍');
        if(Date.now()-m.createdAt>120000)fail('本项目撤回窗口为发送后两分钟');
        const recalledText=m.sender==='user'&&m.type==='text'?m.content:undefined,recalledType=ownPat?'pat':m.type;
        delete m.replyStopped;delete m.failureId;
        for(const f of s.favorites)if(f.messageId===m.id)delete f.messageId;
        require('../state.cjs').redactCopies(s,m);
        Object.assign(m,{sender:'system',type:'text',content:ownPat?'你撤回了一次拍一拍':'你撤回了一条消息',status:'sent',meta:{kind:'recalled',recalledType,recalledAt:Date.now(),...(recalledText!==undefined?{recalledText}:{})}});
        require('../engine/tool-history.cjs').remove(s,[m.id]);
        history.invalidateOnRecall(s,m);
        delete m.error;
        break;
      }
      case 'image.forward':{
        const target=role(s,p.targetRoleId);chatAllowed(target);
        message(s,target,'user',image(p.image,false),'image');
        break;
      }
      case 'image.favorite':{
        const content=image(p.image,false);
        if(!s.favorites.some(item=>item.type==='image'&&item.content===content))s.favorites.push({id:id(),type:'image',content,createdAt:Date.now()});
        break;
      }
      case 'message.forward':{
        const target=role(s,p.targetRoleId),selected=selectedRecords(s.messages,p.ids),sourceRoleId=selected[0].roleId;
        checkOwner(selected[0],p.roleId);
        chatAllowed(target);
        const mode=enumOf(p.mode,['individual','separate','merged'],'individual');
        if(selected.some(m=>m.roleId!==sourceRoleId))fail('只能转发同一个会话的消息');
        if(selected.some(hasExpiredMedia))fail('图片或语音已过期，不能转发');
        if(selected.some(m=>!['user','assistant'].includes(m.sender)||!['text','image','voice','forward'].includes(m.type)||m.status!=='sent'))fail('只能转发已发送成功的文字、图片、语音或合并消息');
        const source=role(s,sourceRoleId);
        const messageIds=require('../engine/response.cjs').conversationMessageIds(s.messages,sourceRoleId);
        // selectedRecords already follows the source chat's commit order.
        const ordered=structuredClone(selected);
        for(const m of ordered){
          cleanChatCopy(m,messageIds);
          m.meta={...m.meta,copySource:m.meta?.copySource||require('../state.cjs').copyTag(m.id)};
        }
        if(mode==='merged'){
          const entries=forwardEntries(ordered.map(m=>({senderName:m.sender==='user'?s.profile.name:(source.remark||source.name),type:m.type,content:m.content,...(m.meta?{meta:m.meta}:{})})));
          message(s,target,'user',`${s.profile.name}和${source.remark||source.name}的聊天记录`,'forward',{meta:{entries}});
          break;
        }
        for(const m of ordered){
          const meta={copySource:m.meta.copySource};
          // An individually forwarded message still looks like a user bubble.
          // Keep only the cross-chat flag, never a reference to the other friend.
          if((m.type==='text'||m.type==='voice')&&(sourceRoleId!==target.id||m.meta?.forwardedFromRole&&m.meta.forwardedFromRole!==sourceRoleId))meta.forwardedFromRole=true;
          for(const key of ['audio','durationMs','transcript','contentEmotion','voiceEmotion','image','thumb','modelImage','transcriptSource','stickerId','stickerSemantic','caption'])if(m.meta?.[key]!==undefined)meta[key]=m.meta[key];
          if(m.type==='forward')meta.entries=forwardEntries(m.meta.entries);
          if(m.meta?.quote?.unavailable)meta.quote=quoteSnapshot(m.meta.quote);
          else if(m.meta?.quote){
            const {sender}=m.meta.quote,senderName=m.meta.quote.senderName||(sender==='user'?s.profile.name:sender==='assistant'?(source.remark||source.name):'系统消息');
            meta.quote={...quoteSnapshot(m.meta.quote),senderName};
          }
          message(s,target,'user',m.content,m.type,Object.keys(meta).length?{meta}:{});
        }
        break;
      }
      case 'message.favorite':{
        const m=find(s.messages,p.id);
        checkOwner(m,p.roleId);
        if(m.meta?.kind==='recalled')fail('已撤回消息不能收藏');
        if(hasExpiredMedia(m))fail('图片或语音已过期，不能收藏');
        if(!s.favorites.some(x=>x.messageId===m.id))s.favorites.push({
          id:id(),messageId:m.id,roleId:m.roleId,content:m.content,type:m.type,...(m.meta?{meta:favoriteMeta(m)}:{}),createdAt:Date.now()
        });
        break;
      }
      case 'message.pat':{
        const r=role(s,p.roleId),target=enumOf(p.target,['self','contact'],'contact');
        chatAllowed(r);
        const who=target==='self'?'自己':`“${r.remark||r.name}”`;
        const rawPat=String(target==='self'?(s.profile.patText||''):(r.patText||'')).trim();
        const patText=rawPat.replace(/^的/,'');
        message(s,r,'system',`我拍了拍${who}${formatPatSuffix(rawPat)}`,'text',{meta:{kind:'pat',author:'me',target,patText}});
        break;
      }
      default:return false;
    }
    return true;
  };
}
module.exports={create,incomingAfter,incrementUnread,checkOwner,retryable};
