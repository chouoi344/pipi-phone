// SPDX-License-Identifier: MIT
'use strict';
function create({
  checkWechatId,detachMessages,fail,find,id,role,saveRole,text,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'role.save':{
        const old=p.id?role(s,p.id):null;
        checkWechatId(p.wechatId,old?.wechatId);
        const n=saveRole(s,old?p:{voiceMode:'on',...p},old||{});
        if(old&&(old.rolePersonaId!==n.rolePersonaId||!n.rolePersonaId&&(old.prompt||old.name)!==(n.prompt||n.name)))old.personaRevision=(old.personaRevision||0)+1;
        if(old?.permissions?.blocked&&!n.permissions.blocked)require('../engine/scheduler.cjs').skipBlockedDue(s,old.id,now);
        if(old)Object.assign(old,n);
        else s.roles.push(n);
        require('../engine/actions.cjs').initializeWallet(s,require('../engine/registry.cjs').values(s,'actions').initialBalanceCents);
        break;
      }
      case 'role.delete':{
        const removed=role(s,p.id);
        require('../engine/actions.cjs').returnPending(s,p.id,now);
        for(const t of s.wallet.transactions)if(t.roleId===p.id){
          t.roleName=removed.remark||removed.name;
          t.roleDeleted=true;
        }
        s.roles=s.roles.filter(x=>x.id!==p.id);
        detachMessages(s,new Set(s.messages.filter(x=>x.roleId===p.id).map(x=>x.id)));
        delete s.wallet.roleBalances[p.id];
        delete s.wallet.initializedRoles[p.id];
        s.wallet.credits=s.wallet.credits.filter(x=>x.roleId!==p.id);
        delete s.engine.summaries[p.id];
        s.engine.jobs=s.engine.jobs.filter(x=>x.roleId!==p.id);
        if(s.engine.data.compression?.estimates)delete s.engine.data.compression.estimates[p.id];
        require('../engine/execution.cjs').removeRole(s,p.id);
        require('../engine/registry.cjs').removeRole(s,p.id);
        if(s.engine.data.actions.roleMedia)s.engine.data.actions.roleMedia=s.engine.data.actions.roleMedia.filter(x=>x.roleId!==p.id);
        const autonomy=s.engine.data.autonomy;
        if(autonomy){delete autonomy.profiles?.[p.id];delete autonomy.plans?.[p.id];delete autonomy.attempts?.[p.id];if(autonomy.history)autonomy.history=autonomy.history.filter(x=>x.roleId!==p.id);}
        s.memories=s.memories.filter(x=>x.roleId!==p.id);
        s.moments=s.moments.filter(x=>x.authorId!==p.id);
        for(const m of s.moments){
          m.likes=m.likes.filter(x=>x!==p.id);
          m.comments=m.comments.filter(x=>x.authorId!==p.id);
          const retained=new Set(m.comments.map(c=>c.id));
          for(const c of m.comments)if(c.replyTo&&!retained.has(c.replyTo)){delete c.replyTo;delete c.replyToAuthorId;}
          if(Array.isArray(m.visibility))m.visibility=m.visibility.filter(x=>x!==p.id);
          else if(m.visibility?.exclude)m.visibility.exclude=m.visibility.exclude.filter(x=>x!==p.id);
          m.mentions=m.mentions.filter(x=>x!==p.id);
        }
        const momentIds=new Set(s.moments.map(m=>m.id));
        s.momentNotifications=s.momentNotifications.filter(n=>n.actorId!==p.id&&momentIds.has(n.momentId));
        for(const wb of s.worldbooks||[])if(Array.isArray(wb.roleIds)&&wb.roleIds.includes(p.id))wb.roleIds=wb.roleIds.filter(rid=>rid!==p.id);
        break;
      }
      case 'memory.save':{
        const r=role(s,p.roleId),old=p.id?find(s.memories,p.id):null;
        if(old&&old.roleId!==r.id)fail('不能跨角色移动记忆');
        const n={
          id:old?.id||id(),roleId:r.id,content:text(p.content,12000),createdAt:old?.createdAt||Date.now()
        };
        if(old)Object.assign(old,n);
        else s.memories.push(n);
        break;
      }
      case 'memory.delete':find(s.memories,p.id);
      s.memories=s.memories.filter(x=>x.id!==p.id);
      break;
      default:return false;
    }
    return true;
  };
}
module.exports={create};
