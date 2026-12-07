// SPDX-License-Identifier: MIT
'use strict';
function create({
  bool,chatAllowed,cleanChatCopy,detachMessages,enumOf,fail,find,formatPatSuffix,forwardEntries,
  hasExpiredMedia,id,image,mediaMeta,message,quoteSnapshot,role,selectedRecords,text,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'conversation.pin':role(s,p.roleId).pinned=bool(p.pinned);
      break;
      case 'conversation.mute':role(s,p.roleId).muted=bool(p.muted);
      break;
      case 'conversation.hide':role(s,p.roleId).hidden=bool(p.hidden);
      break;
      case 'conversation.read':role(s,p.roleId).unread=0;
      break;
      case 'conversation.unread':role(s,p.roleId).unread=1;
      break;
      case 'conversation.delete':
      case 'conversation.clear':{
        const r=role(s,p.roleId);
        require('../engine/actions.cjs').returnPending(s,r.id,now);
        detachMessages(s,new Set(s.messages.filter(x=>x.roleId===r.id).map(x=>x.id)));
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
        if(type==='conversation.delete'){r.hidden=true;r.unread=0;}
        break;
      }
      case 'message.delete':find(s.messages,p.id);
      detachMessages(s,new Set([p.id]));
      break;
      case 'message.deleteMany':{
        const r=role(s,p.roleId),selected=selectedRecords(s.messages,p.ids);
        if(selected.some(m=>m.roleId!==r.id))fail('只能删除当前会话的消息');
        if(selected.some(m=>m.status==='pending'))fail('正在生成中，请稍后删除消息',409,'CHAT_BUSY');
        detachMessages(s,new Set(selected.map(m=>m.id)));
        break;
      }
      case 'message.recall':{
        const m=find(s.messages,text(p.id,100),'消息');
        const ownPat=m.sender==='system'&&m.meta?.kind==='pat'&&m.meta.author==='me';
        if(!(m.sender==='user'&&['text','image','voice','forward'].includes(m.type)&&m.status==='sent')&&!ownPat)fail('只能撤回本人已发送的消息或拍一拍');
        if(Date.now()-m.createdAt>120000)fail('本项目撤回窗口为发送后两分钟');
        const recalledText=m.sender==='user'&&m.type==='text'?m.content:undefined,recalledType=ownPat?'pat':m.type;
        for(const f of s.favorites)if(f.messageId===m.id)delete f.messageId;
        for(const item of s.messages)if(item.meta?.quote?.messageId===m.id){delete item.meta.quote.messageId;item.meta.quote.unavailable='recalled';}
        Object.assign(m,{sender:'system',type:'text',content:ownPat?'你撤回了一次拍一拍':'你撤回了一条消息',status:'sent',meta:{kind:'recalled',recalledType,recalledAt:Date.now(),...(recalledText!==undefined?{recalledText}:{})}});
        require('../engine/tool-history.cjs').remove(s,[m.id]);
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
        chatAllowed(target);
        const mode=enumOf(p.mode,['individual','separate','merged'],'individual');
        if(selected.some(m=>m.roleId!==sourceRoleId))fail('只能转发同一个会话的消息');
        if(selected.some(hasExpiredMedia))fail('图片或语音已过期，不能转发');
        if(selected.some(m=>!['user','assistant'].includes(m.sender)||!['text','image','voice','forward'].includes(m.type)||m.status!=='sent'))fail('只能转发已发送成功的文字、图片、语音或合并消息');
        const source=role(s,sourceRoleId);
        const messageIds=require('../engine/response.cjs').conversationMessageIds(s.messages,sourceRoleId);
        const ordered=structuredClone(selected).sort((a,b)=>a.createdAt-b.createdAt);
        for(const m of ordered)cleanChatCopy(m,messageIds);
        if(mode==='merged'){
          const entries=forwardEntries(ordered.map(m=>({senderName:m.sender==='user'?s.profile.name:(source.remark||source.name),type:m.type,content:m.content,...(m.meta?{meta:m.meta}:{})})));
          message(s,target,'user',`${s.profile.name}和${source.remark||source.name}的聊天记录`,'forward',{meta:{entries}});
          break;
        }
        for(const m of ordered){
          const meta={};
          for(const key of ['audio','durationMs','transcript','contentEmotion','voiceEmotion','image','thumb','modelImage','transcriptSource','stickerId','stickerSemantic','caption'])if(m.meta?.[key]!==undefined)meta[key]=m.meta[key];
          if(m.type==='forward')meta.entries=forwardEntries(m.meta.entries);
          if(m.meta?.quote){
            const {sender}=m.meta.quote,senderName=m.meta.quote.senderName||(sender==='user'?s.profile.name:sender==='assistant'?(source.remark||source.name):'系统消息');
            meta.quote={...quoteSnapshot(m.meta.quote),senderName};
          }
          message(s,target,'user',m.content,m.type,Object.keys(meta).length?{meta}:{});
        }
        break;
      }
      case 'message.favorite':{
        const m=find(s.messages,p.id);
        if(m.meta?.kind==='recalled')fail('已撤回消息不能收藏');
        if(hasExpiredMedia(m))fail('图片或语音已过期，不能收藏');
        if(!s.favorites.some(x=>x.messageId===m.id))s.favorites.push({
          id:id(),messageId:m.id,roleId:m.roleId,content:m.content,type:m.type,...(m.meta?{meta:mediaMeta(m.meta,m.type)}:{}),createdAt:Date.now()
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
module.exports={create};
