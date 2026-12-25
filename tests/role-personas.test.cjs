'use strict';
const {sampleState}=require('../scripts/sample-data.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict'),S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),Providers=require('../lib/providers.cjs');
const archived=(s,r)=>s.rolePersonas.find(p=>p.id===r.rolePersonaId)?.userIdentity;
function fixture(){const s=sampleState();S.defaults(s);return s;}
function save(s,name='人设',prompt='  原文\n第二行  '){S.apply(s,'rolePersona.save',{name,prompt});return s.rolePersonas.at(-1);}
function change(roleId,expectedPersonaId='',selected=true){return {roleId,expectedPersonaId,selected};}

test('删除文件夹保留人设正文与好友绑定，其他目录不变',()=>{
 const s=fixture(),a=save(s),b=save(s,'其他人设','其他正文');
 S.apply(s,'personaFolder.save',{name:'待删除'});S.apply(s,'personaFolder.save',{name:'保留目录'});
 const [removed,kept]=s.personaFolders;
 S.apply(s,'rolePersona.move',{id:a.id,folderId:removed.id});S.apply(s,'rolePersona.move',{id:b.id,folderId:kept.id});
 S.apply(s,'rolePersona.bind',{id:a.id,changes:[change(s.roles[0].id)]});
 const before=structuredClone(s);
 S.apply(s,'personaFolder.delete',{id:removed.id});
 assert.deepEqual(s.personaFolders,[kept]);assert.deepEqual(s.rolePersonas,before.rolePersonas.map(p=>p.id===a.id?{...p,folderId:''}:p));
 assert.deepEqual(s.roles,before.roles);assert.equal(P.system(s,s.roles[0]).content.includes(a.prompt),true);
 S.apply(s,'personaFolder.save',{name:'空文件夹'});const empty=s.personaFolders.at(-1);
 S.apply(s,'personaFolder.delete',{id:empty.id});assert.deepEqual(s.personaFolders,[kept]);
});
test('手写正文保留，旧身份不参与对话，换卡后彼此隔离',()=>{
 const s=fixture(),r=s.roles[0],other=s.roles[1];r.relationship='老同学';const old=structuredClone(r);assert.deepEqual(s.rolePersonas,[]);assert.deepEqual(s.personaFolders,[]);
 const a=save(s),b=save(s,'其他','其他人设秘密');S.apply(s,'rolePersona.bind',{id:a.id,changes:[change(r.id)]});
 a.userIdentity='独立用户身份\n用户身份秘密';
 assert.equal(r.rolePersonaId,a.id);assert.equal(other.rolePersonaId,'');assert.equal(r.prompt,old.prompt);assert.equal(a.prompt,'  原文\n第二行  ');
 S.apply(s,'rolePersona.bind',{id:b.id,changes:[change(other.id)]});const context=P.system(s,r).content;assert.ok(context.includes(a.prompt));assert.doesNotMatch(context,/用户身份秘密|独立用户身份/);assert.ok(!context.includes(old.prompt));assert.ok(context.includes('关系：'+old.relationship));assert.ok(!context.includes('其他人设秘密'));const legacy=Providers.context(s,r)[0].content;assert.ok(legacy.includes(a.prompt));assert.doesNotMatch(legacy,/用户身份秘密|独立用户身份/);assert.ok(!legacy.includes(old.prompt));assert.ok(legacy.includes('关系：'+old.relationship));assert.ok(!legacy.includes('其他人设秘密'));
 S.apply(s,'role.save',{id:r.id,remark:'新备注'});assert.equal(r.rolePersonaId,a.id);
 S.apply(s,'rolePersona.delete',{id:a.id});assert.equal(r.rolePersonaId,'');assert.equal(r.prompt,old.prompt);assert.ok(P.system(s,r).content.includes(old.prompt));assert.doesNotMatch(Providers.context(s,r)[0].content,/用户身份/);assert.equal(r.relationship,old.relationship);
});
test('文件夹移动及非法输入不部分更新绑定或人设',()=>{
 const s=fixture(),a=save(s);S.apply(s,'personaFolder.save',{name:'分类'});const f=s.personaFolders[0];S.apply(s,'rolePersona.move',{id:a.id,folderId:f.id});assert.equal(a.folderId,f.id);
 const roleId=s.roles[0].id;
 for(const [action,payload]of [['rolePersona.bind',{id:a.id,changes:[change(roleId),change('不存在')]}],['rolePersona.bind',{id:a.id,changes:[change(roleId),change(roleId)]}],['rolePersona.bind',{id:a.id,changes:[{roleId,selected:true}]}],['rolePersona.bind',{id:a.id,changes:[change(roleId,'',false)]}],['rolePersona.save',{id:a.id,name:'改名',prompt:' '}],['rolePersona.move',{id:a.id,folderId:'不存在'}],['role.save',{id:s.roles[0].id,rolePersonaId:'不存在'}],['role.save',{id:s.roles[0].id,patText:'一'.repeat(101)}],['personaFolder.save',{name:'分类'}]]){const before=structuredClone(s);assert.throws(()=>S.apply(s,action,payload));assert.deepEqual(s,before);}
 S.apply(s,'rolePersona.move',{id:a.id,folderId:''});assert.equal(a.folderId,'');
});
test('两个页面抢同一张卡只允许一位，重复提交同一目标无副作用，解除后再绑定',()=>{
 const s=fixture(),a=save(s),[first,second]=s.roles;
 const bind=role=>S.apply(s,'rolePersona.bind',{id:a.id,changes:[change(role.id)]});
 assert.throws(()=>S.apply(s,'rolePersona.bind',{id:a.id,changes:[change(first.id),change(second.id)]}),{code:'PERSONA_BINDING_RELOAD'});
 bind(second);
 const original=structuredClone(s);
 assert.throws(()=>bind(first),{code:'PERSONA_IN_USE'});
 assert.throws(()=>S.apply(s,'role.save',{rolePersonaId:a.id}),{code:'PERSONA_IN_USE'});
 assert.throws(()=>S.apply(s,'role.save',{id:first.id,rolePersonaId:a.id}),{code:'PERSONA_IN_USE'});
 bind(second);assert.deepEqual(s,original);
 const unbind={id:a.id,changes:[change(second.id,a.id,false)]};
 S.apply(s,'rolePersona.bind',unbind);
 S.apply(s,'rolePersona.bind',unbind);
 bind(first);
 assert.equal(first.rolePersonaId,a.id);assert.equal(second.rolePersonaId,'');
 assert.deepEqual(s.messages,original.messages);assert.deepEqual(s.memories,original.memories);
});
test('双端同时修改同一好友时拒绝旧提交，整批和旧版全量请求均不改动',()=>{
 const s=fixture(),a=save(s),b=save(s,'新绑定','其他正文'),[first,second]=s.roles;
 S.apply(s,'rolePersona.bind',{id:a.id,changes:[change(second.id)]});
 const staleRemove={id:a.id,changes:[change(first.id,a.id,false),change(second.id,a.id,false)]};
 S.apply(s,'rolePersona.bind',{id:b.id,changes:[change(second.id,a.id)]});
 const before=structuredClone(s);
 assert.throws(()=>S.apply(s,'rolePersona.bind',staleRemove),{status:409,code:'PERSONA_BINDING_CHANGED',message:/重新打开/});
 assert.throws(()=>S.apply(s,'rolePersona.bind',{id:a.id,roleIds:[first.id]}),{status:409,code:'PERSONA_BINDING_RELOAD',message:/刷新页面/});
 assert.deepEqual(s,before);
});
test('备份完整往返、旧备份缺字段兼容及非法引用拒绝',()=>{
 const s=fixture(),a=save(s);S.apply(s,'personaFolder.save',{name:'分类'});S.apply(s,'rolePersona.move',{id:a.id,folderId:s.personaFolders[0].id});S.apply(s,'role.save',{id:s.roles[0].id,rolePersonaId:a.id,patText:'肩膀'});
 const backup={format:'pipi-phone',version:1,state:S.backupState(s)},restored=S.validateBackup(backup,s);assert.deepEqual(restored.rolePersonas,s.rolePersonas);assert.deepEqual(restored.personaFolders,s.personaFolders);assert.equal(restored.roles[0].rolePersonaId,a.id);assert.equal(restored.roles[0].patText,'肩膀');assert.deepEqual(S.publicState(s).rolePersonas,s.rolePersonas);
 const invalid=structuredClone(backup);invalid.state.roles[0].rolePersonaId='坏引用';assert.throws(()=>S.validateBackup(invalid,s));invalid.state=structuredClone(backup.state);invalid.state.rolePersonas.push({...a});assert.throws(()=>S.validateBackup(invalid,s));
 delete backup.state.rolePersonas;delete backup.state.personaFolders;for(const r of backup.state.roles){delete r.rolePersonaId;delete r.patText;}const old=S.validateBackup(backup,s);assert.deepEqual(old.rolePersonas,[]);assert.equal(old.roles[0].rolePersonaId,'');assert.equal(old.roles[0].patText,'');
});
test('拍一拍显示好友内容，模型和备份保留事件发生时文字',()=>{
 const s=fixture(),r=s.roles[0];S.apply(s,'role.save',{id:r.id,patText:'肩膀'});S.apply(s,'message.pat',{roleId:r.id});const m=s.messages.at(-1);assert.ok(m.content.endsWith('的肩膀'));assert.equal(m.meta.patText,'肩膀');assert.equal(P.render(s,m,false).content,'[系统记录] 用户拍了拍角色的肩膀');
 S.apply(s,'role.save',{id:r.id,patText:'脑袋'});assert.ok(P.render(s,m,false).content.includes('肩膀'));const restored=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);assert.equal(restored.messages.at(-1).meta.patText,'肩膀');assert.equal(restored.messages.at(-1).content,m.content);assert.equal(P.render(restored,restored.messages.at(-1),false).content,'[系统记录] 用户拍了拍角色的肩膀');
});
test('人设上限及正文长度在入口拒绝，正文允许10万字符',()=>{
 const s=fixture();save(s,'长正文','文'.repeat(100000));assert.throws(()=>save(s,'过长','文'.repeat(100001)));assert.throws(()=>save(s,'名'.repeat(81)));for(let i=s.rolePersonas.length;i<100;i++)save(s,'人设'+i);const before=structuredClone(s);assert.throws(()=>save(s,'第101份'));assert.deepEqual(s,before);
});

test('历史共享卡按实际正文和身份拆分，备份与日常读入一致，孤立身份不会注入',()=>{
 const s=fixture(),card=save(s),[a,b]=s.roles;
 const backup={format:'pipi-phone',version:1,state:S.backupState(s)};
 const old=backup.state;
 for(const r of old.roles)r.rolePersonaId=card.id;
 old.personas=[{id:'one',name:'小梨',prompt:'仅甲知道'},{id:'orphan',name:'孤立内容',prompt:'不能使用'}];
 old.roles[0].personaId='one';
 old.rolePersonas[0].promptVersions=[{prompt:'历史正文',roleIds:[a.id]}];
 for(let i=1;i<100;i++)old.rolePersonas.push({...card,id:'extra'+i});
 const current=S.defaults(structuredClone(old));
 const restored=S.validateBackup(backup,s,{restore:true});
 assert.deepEqual(restored.rolePersonas,current.rolePersonas);
 for(const state of [current,restored]){
   const [first,second]=state.roles;
   assert.notEqual(first.rolePersonaId,second.rolePersonaId);
   assert.equal(second.id,b.id);
   assert.equal(state.rolePersonas.length,101);
   assert.equal(state.personaMigration.overflow,1);
   assert.equal(S.rolePrompt(state,first),'历史正文');
   assert.equal(archived(state,first),'小梨\n仅甲知道');
   assert.equal(archived(state,second),'');
   assert.doesNotMatch(P.system(state,first).content,/小梨|仅甲知道/);
   assert.doesNotMatch(P.system(state,second).content,/小梨|仅甲知道|历史正文/);
   assert.doesNotMatch(JSON.stringify(state),/孤立内容|promptVersions|"personas"|"personaId"/);
   assert.throws(()=>save(state),/数量上限/);
   assert.equal(S.validateBackup({...backup,state:S.backupState(state)},s,{restore:true}).rolePersonas.length,101);
 }
 old.roles[1].rolePersonaId='';
 const one=S.validateBackup(backup,s);
 assert.equal(one.roles[0].rolePersonaId,card.id);
 assert.equal(one.rolePersonas[0].prompt,'历史正文');
 assert.equal(one.rolePersonas[0].userIdentity,'小梨\n仅甲知道');
});

test('旧手写好友的身份单独转卡，不同身份不能因正文相同而合并',()=>{
  const s=fixture(),card=save(s),[a,b]=s.roles;
  const old=S.backupState(s);
  for(const r of old.roles)r.rolePersonaId=card.id;
  old.personas=[{id:'id1',name:'小白',prompt:'白色'},{id:'id2',name:'小黑',prompt:'黑色'}];
  old.roles[0].personaId='id1';old.roles[1].personaId='id2';
  const converted=S.validateBackup({format:'pipi-phone',version:1,state:old},s);
  const [x,y]=converted.roles;
  assert.notEqual(x.rolePersonaId,y.rolePersonaId);
  assert.equal(archived(converted,x),'小白\n白色');
  assert.equal(archived(converted,y),'小黑\n黑色');
  assert.equal(converted.rolePersonas.find(p=>p.id===card.id).userIdentity,'');
  old.roles[0].rolePersonaId='';
  const manual=S.validateBackup({format:'pipi-phone',version:1,state:old},s);
  assert.equal(S.rolePrompt(manual,manual.roles[0]),a.prompt);
  assert.equal(archived(manual,manual.roles[0]),'小白\n白色');
  assert.throws(()=>S.apply(manual,'persona.save',{name:'无效'}),{code:'UNKNOWN_ACTION'});
  assert.throws(()=>S.apply(manual,'persona.delete',{id:'id1'}),{code:'UNKNOWN_ACTION'});
});
