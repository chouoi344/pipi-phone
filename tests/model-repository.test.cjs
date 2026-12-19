// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Models=require('../lib/engine/models.cjs');
const S=require('../lib/state.cjs');
const groups=['pipi','pipi-voice','pipi-image','pipi-auxiliary'];
const revisions=s=>Object.fromEntries(Models.sanitize(s.settings.ai).sources.map(source=>[source.id,source.keyRevision]));
function seed(){
  const s=S.initial();
  const keys=Object.fromEntries(groups.map(id=>[id,'mock-only-'+id]));
  Models.configureStation(s,keys,{expectedKeyRevisions:revisions(s),lists:{'pipi-voice':['breeze-tts-2'],'pipi-image':['gpt-image-2.5-sunburst'],'pipi-auxiliary':['mimo-v2.5-asr','qwen3.8-omni-flash','Qwen/Qwen3-VL-Embedding-8B','Qwen/Qwen3-VL-Reranker-8B']}});
  const ai=Models.sanitize(s.settings.ai);
  ai.models.push({id:'primary',sourceId:'pipi',kind:'chat',model:'demo-chat',capabilities:['text','image']});
  Object.assign(ai.assign,{chat:'primary',caption:'primary',compress:'primary',chatFallbacks:['primary'],chatSelections:['primary']});
  Models.save(s,ai);
  return s;
}
test('原有四组密钥保留六类用途及独立语音理解，选择器只提交目标槽位',()=>{
  const s=seed(),before=structuredClone(s.settings.ai.assign),rev=revisions(s);
  const ai=Models.sanitize(Models.migrate(s));
  assert.deepEqual(ai.sources.find(source=>source.id==='pipi-auxiliary').kinds,['stt','embedding','rerank']);
  assert.notEqual(before.voiceUnderstanding,before.stt);
  for(const purpose of ['chat','caption','tts','image','stt','embedding','rerank']){
    assert.ok(before[purpose],purpose);
    Models.saveAssignments(s,{[purpose]:''});
    assert.deepEqual(s.settings.ai.assign,{...before,[purpose]:''});
    Models.saveAssignments(s,{[purpose]:before[purpose]});
    assert.deepEqual(s.settings.ai.assign,before);
  }
  assert.throws(()=>Models.saveAssignments(s,{rerank:before.embedding}),/能力不符/);
  assert.throws(()=>Models.saveAssignments(s,{decision:before.chat}),/格式无效/);
  assert.deepEqual(revisions(s),rev);
  assert.ok(groups.every(id=>s.settings.ai.sources.find(x=>x.id===id).key==='mock-only-'+id));
  assert.doesNotMatch(JSON.stringify(Models.sanitize(s.settings.ai)),/mock-only-/);
  assert.throws(()=>Models.removeSource(s,'pipi-auxiliary',{expectedKeyRevisions:{'pipi-auxiliary':'stale'}}),{code:'PROVIDER_KEY_CHANGED'});
  assert.deepEqual(revisions(s),rev);
});
test('旧仓库开页携带空值或过期岗位时保留六类分配与语音条理解',()=>{
  const s=seed(),before=structuredClone(s.settings.ai.assign);
  for(const kind of ['chat','tts','image','stt','embedding','rerank']){
    const source=s.settings.ai.models.find(model=>model.id===before[kind]).sourceId;
    for(const value of ['',null,'old-model']){
      Models.saveCard(s,{source:{id:source},kind,expectedExisting:true,updates:[],
        expectedChat:'stale',assign:{[kind]:value,...(kind==='stt'?{voiceUnderstanding:value}:{})}});
      assert.deepEqual(s.settings.ai.assign,before);
    }
  }
});
test('删除模型与渠道时按编号清除角色、人设、记忆与用途，失败不丢旧选择',()=>{
  for(const viaCard of [true,false]){
    const s=seed(),rev=revisions(s),before=structuredClone(s.settings.ai.assign);
    s.roles=[{modelId:'primary'},{modelId:'preserve'}];s.rolePersonas=[{modelId:'primary'},{modelId:''}];
    s.settings.modules.memory={summaryModelId:'primary'};
    if(viaCard){
      const request={source:{id:'pipi'},kind:'chat',expectedExisting:true,assign:{},updates:[['primary',null]]};
      assert.throws(()=>Models.saveCard(s,{...request,expectedModels:[['primary',null]]}),{code:'PROVIDER_CONFIG_CHANGED'});
      assert.equal(s.roles[0].modelId,'primary');assert.deepEqual(s.settings.ai.assign,before);
      Models.saveCard(s,request);
    }else Models.removeSource(s,'pipi',{expectedKeyRevisions:rev});
    assert.deepEqual(s.settings.ai.assign,{...before,chat:'',caption:'',compress:'',chatFallbacks:[],chatSelections:[]});
    assert.deepEqual(s.roles.map(r=>r.modelId),['','preserve']);
    assert.equal(s.rolePersonas[0].modelId,'');assert.equal(s.settings.modules.memory.summaryModelId,'');
    Models.removeSource(s,'pipi-auxiliary',{expectedKeyRevisions:rev});
    for(const purpose of ['stt','voiceUnderstanding','embedding','rerank'])assert.equal(s.settings.ai.assign[purpose],'');
    assert.equal(s.settings.ai.assign.tts,before.tts);
  }
});
test('一次保存里删旧加新时不把被删除的检索用途自动转给新型号',()=>{
  const s=seed(),sourceId='pipi-auxiliary',assign=s.settings.ai.assign;
  Models.saveCard(s,{source:{id:sourceId},kind:'embedding',expectedExisting:true,assign:{},
    updates:[[assign.embedding,null],['new',{id:'new',sourceId,kind:'embedding',model:'new-embedding',capabilities:[]}]]});
  assert.equal(s.settings.ai.assign.embedding,'');
  assert.equal(s.settings.ai.assign.rerank,assign.rerank);
});
