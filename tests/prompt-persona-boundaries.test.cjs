// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),A=require('../lib/engine/actions.cjs');
const Scheduler=require('../lib/engine/schedule-core.cjs');
function create(prompt=''){
  const s=S.initial();
  S.apply(s,'role.save',{name:'阿杭',prompt});
  return {s,r:s.roles[0]};
}
test('有角色设定时不把自动填入的朋友当成既定关系，保留空白卡和手填的其他关系',()=>{
  const {s,r}=create();
  const sys=()=>P.system(s,r).content;
  assert.match(sys(),/\n关系：朋友\n/);
  r.prompt='你是我的恋人。';
  assert.doesNotMatch(sys(),/关系：朋友/);
  assert.equal(r.relationship,'朋友');
  r.relationship='青梅竹马';
  assert.match(sys(),/\n关系：青梅竹马\n/);
  r.prompt='';r.relationship='朋友';
  s.rolePersonas=[{id:'shared',prompt:'你是我的学长。'}];r.rolePersonaId='shared';
  assert.match(sys(),/你是我的学长/);
  assert.doesNotMatch(sys(),/关系：朋友/);
});
test('身份和标点服从角色卡，保留线上边界、按人设描写动作和不展示推理的规则',()=>{
  const {s,r}=create('你是航天站的 AI，以（灯亮）开头。');
  const sys=P.system(s,r).content;
  assert.ok(sys.includes(r.prompt));
  assert.doesNotMatch(sys,/绝不自称 AI|严禁输出任何括号/);
  assert.match(sys,/通过手机线上交流/);
  assert.match(sys,/不输出内部推理/);
  assert.doesNotMatch(sys,/默认.*旁白/);assert.match(sys,/动作描写和特殊格式按设定保留/);
  assert.doesNotMatch(sys,/篇幅和内容范围优先于平时习惯/);
  assert.doesNotMatch(Scheduler.buildOnlineRules(),/恋爱|网恋|情侣/);
});
test('第 4 站：只提示实际提供的能力与防露馅底线，不再硬塞说话禁令',()=>{
  const {s,r}=create('讲英文。');
  const sys=P.system(s,r).content;
  assert.doesNotMatch(sys,/红包、转账|照片、语音|未成功时不声称|不得谎称|不重演或拼接/);
  assert.match(sys,/本轮提供/);
  assert.match(sys,/实际结果以工具返回为准/);
  assert.match(sys,/不输出到对话里/);
});
test('第 4 站：单拍选择可选，拍一拍工具说明不再限制正文内容',()=>{
  const {s,r}=create('前同事');
  const tool=A.definitions(s,r,true).find(t=>t.function.name==='pat_user').function;
  assert.equal(tool.parameters?.properties?.onlyPat?.type,'boolean');
  assert.deepEqual(tool.parameters.required,[]);
  assert.match(tool.description,/拍一拍对方/);
  assert.doesNotMatch(tool.description,/正文不复述|有话写在同轮正文中/);
});
test('只能重发旧图或关闭自拍时，工具描述与实际可选模式一致',()=>{
  const Photo=require('../lib/engine/photo-actions.cjs'),R=require('../lib/engine/registry.cjs');
  const {s,r}=create();
  R.ensure(s);
  s.engine.data.actions.roleMedia=[{id:'self',roleId:r.id,image:'image'}];
  const spec=()=>Photo.definitionFor(s,r)[0].function;
  assert.deepEqual(spec().parameters.properties.mode.enum,['album_reuse']);
  assert.match(spec().description,/只填一项/);
  assert.doesNotMatch(spec().description,/自拍|selfie=|outfit=|edit=|scene=|waitText/);
  s.settings.ai.sources.push({id:'local',baseUrl:'https://isolated.invalid/v1',key:'synthetic'});
  s.settings.ai.models.push({id:'isolated-image',sourceId:'local',kind:'image',enabled:true});
  s.settings.ai.assign.image='isolated-image';
  assert.deepEqual(spec().parameters.properties.mode.enum,['album_reuse']);
  s.settings.ai.models.find(m=>m.id==='isolated-image').model='fixture-image';
  R.apply(s,'selfie',{enabled:false});
  assert.deepEqual(spec().parameters.properties.mode.enum,['scene','edit','album_reuse']);
  assert.doesNotMatch(spec().description,/selfie=|outfit=/);
  assert.match(spec().description,/scene=/);
  R.apply(s,'selfie',{enabled:true});
  assert.match(spec().description,/selfie=/);
  assert.match(spec().description,/只填一项/);
});

test('聊天、主动指令和世界书只读正文，旧身份仅保留在存档中',()=>{
  const {s,r}=create(),outreach=require('../lib/engine/modules/outreach.cjs'),wb=require('../lib/engine/worldbook.cjs');
  Object.assign(s.profile,{name:'全局名称',gender:'female',region:'私密地区',bio:'私密签名'});
  S.apply(s,'rolePersona.save',{name:'小舟',prompt:'核心内容',userIdentity:'  \n '});
  S.apply(s,'role.save',{id:r.id,rolePersonaId:s.rolePersonas[0].id});
  S.apply(s,'worldbook.save',{name:'测试',entries:[{title:'常驻',constant:true,content:'称呼【{{user}}】'}]});
  const lore=()=>wb.resolveForRole(s,r.id,{messages:[]}).afterChar;
  const proactive=()=>outreach.instruction(s,r,{}, {reason:'测试'}, {});
  for(const line of [P.system(s,r).content,proactive(),lore()])assert.doesNotMatch(line,/全局名称|female|私密地区|私密签名|用户身份|我的身份/);
  assert.match(lore(),/称呼【用户】/);
  assert.equal(Object.hasOwn(s.rolePersonas[0],'userIdentity'),false);
  s.rolePersonas[0].userIdentity='小青\n共同经历';
  S.apply(s,'rolePersona.save',{id:r.rolePersonaId,prompt:'用户是恋人小雨',userIdentity:'其他名字'});
  assert.match(P.system(s,r).content,/用户是恋人小雨/);
  for(const line of [P.system(s,r).content,proactive(),lore(),JSON.stringify(S.publicState(s))])
    assert.doesNotMatch(line,/小青|共同经历|其他名字|userIdentity/);
  const copy=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);
  assert.equal(copy.rolePersonas[0].userIdentity,'小青\n共同经历');
  assert.doesNotMatch(P.system(copy,copy.roles.find(x=>x.id===r.id)).content,/小青|共同经历/);
});
