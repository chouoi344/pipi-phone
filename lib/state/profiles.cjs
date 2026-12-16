// SPDX-License-Identifier: MIT
'use strict';
function create({
  archiveStatus,bool,checkEditFields,checkWechatId,enumOf,fail,find,id,integer,isDeepStrictEqual,obj,personaReferences,provider,
  savePersona,saveProfile,saveRolePersona,applyPersona,detachPersona,statusDescription,statusLifetimeMs,statusPresets,text,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'status.save':{
        const preset=enumOf(p.preset,statusPresets),description=statusDescription(p.description),startedAt=Math.max(Date.now(),(s.profile.status?.startedAt||0)+1,(s.statusHistory.at(-1)?.startedAt||0)+1);
        const current=s.profile.status;
        if(current?.preset===preset&&Date.now()<current.expiresAt){
          current.description=description;
          break;
        }
        archiveStatus(s);
        s.profile.status={preset,description,startedAt,expiresAt:startedAt+statusLifetimeMs};
        break;
      }
      case 'status.end':archiveStatus(s);
      break;
      case 'profile.save':checkWechatId(p.wechatId,s.profile.wechatId);s.profile=saveProfile(p,s.profile);
      break;
      case 'persona.save':{
        const old=p.id?find(s.personas,p.id,'身份'):null;
        const n=savePersona(p,old||{});
        if(old)Object.assign(old,n);
        else s.personas.push(n);
        break;
      }
      case 'persona.delete':find(s.personas,p.id);
      s.personas=s.personas.filter(x=>x.id!==p.id);
      for(const r of s.roles)if(r.personaId===p.id)r.personaId='';
      break;
      case 'personaFolder.save':{
        const name=text(p.name,40).trim();
        if(!name)fail('文件夹名称不能为空');
        if(s.personaFolders.some(folder=>folder.name===name))fail('文件夹名称重复');
        if(s.personaFolders.length>=100)fail('文件夹已达数量上限',413,'LIMIT');
        s.personaFolders.push({id:id(),name});break;
      }
      case 'personaFolder.delete':{
        const folder=find(s.personaFolders,text(p.id,100),'文件夹');
        s.personaFolders=s.personaFolders.filter(item=>item.id!==folder.id);
        for(const item of s.rolePersonas)if(item.folderId===folder.id)item.folderId='';
        break;
      }
      case 'rolePersona.save':{
        const old=p.id?find(s.rolePersonas,text(p.id,100),'好友人设'):null;
        checkEditFields(p,old&&{...old,...personaReferences(old)},'syncFriends');
        const next=saveRolePersona(s,p,old||{});
        if(!old&&s.rolePersonas.length>=100)fail('好友人设已达数量上限',413,'LIMIT');
        const sync=bool(p.syncFriends,true);
        if(old){
          const bound=s.roles.filter(friend=>friend.rolePersonaId===old.id);
          if(!sync&&old.prompt!==next.prompt){
            // Each changed text is retained once, even when many friends share it.
            const pinned=new Set((old.promptVersions||[]).flatMap(row=>row.roleIds));
            const roleIds=bound.map(friend=>friend.id).filter(id=>!pinned.has(id));
            if(roleIds.length)(old.promptVersions??=[]).push({prompt:old.prompt,roleIds});
          }
          if(sync){
            for(const friend of bound){
              if(p.syncFriends===true){
                friend.name=next.name;
                applyPersona(s,friend,next,now);
              }
              if(p.syncFriends===true||old.prompt!==next.prompt||old.promptVersions)friend.personaRevision=(friend.personaRevision||0)+1;
            }
            delete old.promptVersions;
          }
        }
        if(old){delete old.triViews;Object.assign(old,next);}else s.rolePersonas.push(next);
        break;
      }
      case 'rolePersona.delete':{
        const item=find(s.rolePersonas,text(p.id,100),'好友人设');
        s.rolePersonas=s.rolePersonas.filter(value=>value.id!==item.id);
        for(const r of s.roles)if(r.rolePersonaId===item.id){detachPersona(s,r);r.rolePersonaId='';r.personaRevision=(r.personaRevision||0)+1;}
        break;
      }
      case 'rolePersona.bind':{
        if(p.roleIds!==undefined)fail('绑定方式已更新，请刷新页面后重试',409,'PERSONA_BINDING_RELOAD');
        const item=find(s.rolePersonas,text(p.id,100),'好友人设');
        if(!Array.isArray(p.changes)||p.changes.length>200)fail('好友绑定变更无效');
        const updates=new Map();
        for(const change of p.changes){
          if(!obj(change)||typeof change.expectedPersonaId!=='string'||typeof change.selected!=='boolean')fail('好友绑定变更无效');
          const roleId=text(change.roleId,100),expected=text(change.expectedPersonaId,100);
          if(!roleId||(!change.selected&&expected!==item.id))fail('好友绑定变更无效');
          const friend=s.roles.find(r=>r.id===roleId),next=change.selected?item.id:'';
          if(!friend||(friend.rolePersonaId!==expected&&friend.rolePersonaId!==next))fail('好友资料或绑定已变更，请关闭后重新打开绑定窗口',409,'PERSONA_BINDING_CHANGED');
          if(updates.has(friend))fail('好友列表重复');
          updates.set(friend,next);
        }
        for(const [friend,next] of updates)if(friend.rolePersonaId!==next){
          detachPersona(s,friend,next&&item);
          friend.rolePersonaId=next;friend.personaRevision=(friend.personaRevision||0)+1;
          if(next)applyPersona(s,friend,item,now);
        }
        break;
      }
      case 'rolePersona.move':{
        const item=find(s.rolePersonas,text(p.id,100),'好友人设'),folderId=text(p.folderId,100);
        if(folderId)find(s.personaFolders,folderId,'文件夹');
        item.folderId=folderId;break;
      }
      case 'settings.save':{
        let preset=s.settings.preset,providers=s.settings.providers;
        if(p.preset!==undefined){
          if(!obj(p.preset))fail('预设格式错误');
          preset={
            label:text(p.preset.label,100,s.settings.preset.label),baseUrl:text(p.preset.baseUrl,2048,s.settings.preset.baseUrl),model:text(p.preset.model,200,s.settings.preset.model)
          };
          provider({baseUrl:preset.baseUrl});
        }
        if(p.providers!==undefined){
          if(!obj(p.providers)||Object.keys(p.providers).some(k=>!['chat','vision','tts','stt'].includes(k)))fail('能力配置无效');
          providers={...providers};
          for(const [k,v]of Object.entries(p.providers))providers[k]=provider(v,providers[k]);
        }
        if(p.preset!==undefined||p.providers!==undefined){
          const {migrate,retainKeyRevisions}=require('../engine/models.cjs');
          const legacy=prefs=>{
            const draft={settings:prefs};
            migrate(draft);
            return migrate(draft);
          };
          const before=legacy({preset:s.settings.preset,providers:s.settings.providers}),after=legacy({preset,providers});
          const ai=s.settings.ai;
          const legacyChanged=!isDeepStrictEqual(after,before);
          if(ai)retainKeyRevisions(ai.sources,before.sources);
          if(!ai||isDeepStrictEqual(ai,before)){
            retainKeyRevisions(before.sources,after.sources);
            s.settings.ai=after;
          }else if(legacyChanged)fail('旧版页面不能覆盖已配置的模型，请刷新后在模型页面修改',409,'PROVIDER_CONFIG_CHANGED');
          s.settings.preset=preset;
          s.settings.providers=providers;
        }
        if(p.momentsAuto!==undefined){
          const enabled=bool(p.momentsAuto);
          if(enabled&&!s.settings.momentsAuto)s.settings.momentsLastAttemptAt=Date.now();
          s.settings.momentsAuto=enabled;
        }
        if(p.momentsMinutes!==undefined)s.settings.momentsMinutes=integer(p.momentsMinutes,30,10080);
        break;
      }
      default:return false;
    }
    return true;
  };
}
module.exports={create};
