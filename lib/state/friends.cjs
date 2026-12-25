// SPDX-License-Identifier: MIT
'use strict';
function create({
  checkWechatId,detachMessages,fail,find,id,image,obj,role,saveRole,applyPersona,detachPersona,assertPersonaFree,text,
}){
  function changeReference(current,change){
    const {action}=change,url=image(change.url,false);
    const refs=[...new Set(current)];
    if(action==='remove')return refs.filter(item=>item!==url);
    if(action==='primary'){
      if(!refs.includes(url))fail('这张参考图已被移除，请重新选择',409,'REFERENCE_REMOVED');
      return [url,...refs.filter(item=>item!==url)];
    }
    if(action!=='add')fail('参考图操作无效');
    if(refs.includes(url))return refs;
    if(refs.length>=3)fail('这组参考图已满，最多 3 张，请先移除一张',409,'REFERENCE_FULL');
    return [...refs,url];
  }
  return function apply(s,type,p,now){
    switch(type){
      case 'role.save':{
        const old=p.id?role(s,p.id):null;
        const binding=text(p.rolePersonaId,100,old?.rolePersonaId||'');
        assertPersonaFree(s,binding,old?.id);
        if(old?.rolePersonaId&&binding===old.rolePersonaId){
          // Old clients can still send full contact forms. Keep switches,
          // remarks and chat preferences independent of the warehouse.
          for(const key of ['name','avatar','prompt','voiceId','voiceSourceId','modelId','city','appearancePrompt','faceReferences','bodyReferences']){
            if(p[key]!==undefined&&!require('node:util').isDeepStrictEqual(p[key],old[key])){
              fail('请在设定仓库编辑当前人设卡。',409,'PERSONA_MANAGED');
            }
          }
        }
        // Arrays still replace the group for legacy clients. Operations from
        // the gallery address one image in the latest list, never a slot.
        for(const key of ['faceReferences','bodyReferences']){
          if(old&&obj(p[key]))p={...p,[key]:changeReference(old[key],p[key])};
        }
        checkWechatId(p.wechatId,old?.wechatId);
        const n=saveRole(s,old?p:{voiceMode:'on',...p},old||{});
        if(old&&(old.rolePersonaId!==n.rolePersonaId||!n.rolePersonaId&&(old.prompt||old.name)!==(n.prompt||n.name)))old.personaRevision=(old.personaRevision||0)+1;
        if(old?.permissions?.blocked&&!n.permissions.blocked)require('../engine/scheduler.cjs').skipBlockedDue(s,old.id,now);
        const changed=old?.rolePersonaId!==n.rolePersonaId;
        const item=changed&&n.rolePersonaId&&find(s.rolePersonas,n.rolePersonaId,'好友人设');
        if(old&&changed)detachPersona(old);
        if(old)Object.assign(old,n);
        else s.roles.push(n);
        if(item)applyPersona(s,old||n,item,now);
        require('../engine/actions.cjs').initializeWallet(s,require('../engine/registry.cjs').values(s,'actions').initialBalanceCents);
        break;
      }
      case 'role.delete':{
        const removed=role(s,p.id);
        if(s.wallet.transactions.some(t=>t.roleId===p.id&&t.serverOwned&&t.status==='pending'))
          fail('请先在服务器处理待收款项并同步',409,'PAYMENT_SERVER_ONLY');
        detachPersona(removed);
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
