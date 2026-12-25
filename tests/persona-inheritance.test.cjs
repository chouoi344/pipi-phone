// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const S=require('../lib/state.cjs');
const [a,b,c]=['a','b','c'].map(x=>'/api/media/'+x.repeat(64)+'.png');
const fields={avatar:a,voiceId:'旧音色',voiceSourceId:'原服务',faceReferences:[b,a],bodyReferences:[c],appearancePrompt:'短发',city:'南京',greeting:'早'};
function legacy(){
  const s=S.initial();
  S.apply(s,'role.save',{name:'阿禾',prompt:'喜欢读书',remark:'书友',chatBackground:b});
  const r=s.roles[0];
  S.message(s,r,'user','下午见');
  S.apply(s,'memory.save',{roleId:r.id,content:'周六借书'});
  Object.assign(r,structuredClone(fields),{personaId:'me'});
  s.personas=[{id:'me',name:'我',prompt:'老朋友'}];
  return s;
}
function from164(){
  const s=legacy(),r=s.roles[0];
  const id='migrated-'+createHash('sha256').update(JSON.stringify(['',r.id])).digest('hex');
  s.rolePersonas=[{id,name:r.name,prompt:r.prompt,folderId:'',userIdentity:'我\n老朋友',createdAt:1,voiceSourceId:''}];
  r.rolePersonaId=id;delete r.personaId;delete s.personas;
  return s;
}
const restored=s=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},S.initial(),{restore:true});
const check=(target,values)=>{for(const [key,value] of Object.entries(values))assert.deepEqual(target[key],value,key);};
test('旧身份直接升、已自动转卡后再升和导入旧档均保留资料、对话、记忆与图序',()=>{
  for(const make of [legacy,from164])for(const importFirst of [false,true]){
    const input=make(),before=structuredClone(input),first=importFirst?restored(input):S.defaults(input);
    for(const s of [first,restored(first)]){
      S.defaults(s);S.defaults(s);
      assert.equal(s.rolePersonas.length,1);
      const [card]=s.rolePersonas,[r]=s.roles;
      check(card,fields);check(r,fields);
      assert.notEqual(r.faceReferences,card.faceReferences);
      assert.equal(r.rolePersonaId,card.id);assert.equal(r.id,before.roles[0].id);
      assert.equal(r.remark,'书友');assert.equal(r.chatBackground,b);
      assert.deepEqual(s.messages,before.messages);assert.deepEqual(s.memories,before.memories);
      assert.equal(r.retiredPersonaFields,undefined);
    }
  }
});
test('从前只存正文的同一好友模板可以补齐。用户在仓库清空后重开、恢复都不回填',()=>{
  const old=from164();old.roles[0].rolePersonaId=old.rolePersonas[0].id='template';
  const s=S.defaults(old),card=s.rolePersonas[0];
  check(card,fields);
  const empty={avatar:'',voiceId:'',voiceSourceId:'',faceReferences:[],bodyReferences:[],appearancePrompt:'',city:'',greeting:''};
  S.apply(s,'rolePersona.save',{id:card.id,...empty});
  for(const reopened of [S.defaults(s),S.defaults(restored(s))]){
    check(reopened.roles[0],empty);check(reopened.rolePersonas[0],empty);
  }
});
test('仓库中已有选择、明确清空的字段、旧三视图优先，音色不能拼用旧服务',()=>{
  const s=from164(),card=s.rolePersonas[0];
  Object.assign(card,{avatar:'',city:'青岛',voiceId:'新音色',triViews:[a,b,c],appearancePrompt:''});
  S.defaults(s);
  check(s.roles[0],{avatar:'',city:'青岛',voiceId:'新音色',voiceSourceId:'',faceReferences:[a,b],bodyReferences:[c],appearancePrompt:''});
  assert.equal(card.faceReferences,undefined);
  const cleared=from164();
  Object.assign(cleared.rolePersonas[0],{voiceId:'',faceReferences:[],bodyReferences:[]});
  check(S.defaults(cleared).roles[0],{voiceId:'',voiceSourceId:'',faceReferences:[],bodyReferences:[]});
});
test('别人的自动卡、共用卡、不同人设和退役字段都不能拿来补资料',()=>{
  for(const mode of ['other','shared','different','archive']){
    const s=from164(),r=s.roles[0],card=s.rolePersonas[0];
    if(mode==='other')r.id='different-friend';
    if(mode==='shared')s.roles.push({...structuredClone(r),id:'second'});
    if(mode==='different'){r.rolePersonaId=card.id='manual';card.prompt='全新角色';}
    if(mode==='archive'){
      r.retiredPersonaFields=structuredClone(fields);
      for(const key of Object.keys(fields))delete r[key];
    }
    S.defaults(s);S.defaults(s);
    for(const friend of s.roles)check(friend,{avatar:'',faceReferences:[],voiceId:'',city:''});
    assert(!s.rolePersonas.some(x=>x.avatar||x.faceReferences?.length||x.voiceId||x.city),mode);
  }
});
test('原好友允许的长城市名经过转卡仍可完整导入',()=>{
  const old=legacy(),city='甲'.repeat(100);old.roles[0].city=city;
  const s=S.defaults(restored(old));
  assert.equal(s.rolePersonas[0].city,city);assert.equal(s.roles[0].city,city);
});
