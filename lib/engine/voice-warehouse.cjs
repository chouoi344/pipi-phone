// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs');
const Models=require('./models.cjs');
const {validKey,supportsKind}=require('../../public/chat-readiness.js');
const MAX_VOICES=200;
const notReady='请先在「模型仓库 → 发语音」为该渠道启用并配置至少一个语音模型后再试听';

function field(value,max,label,required=false){
  if(required&&value===undefined)S.fail(label+' 不能为空');
  if(typeof value!=='string'||/[\x00-\x1f\x7f-\x9f]/.test(value))S.fail(label+' 格式无效，不能包含控制字符');
  const text=value.trim();
  if(required&&!text)S.fail(label+' 不能为空');
  if(text.length>max)S.fail(label+' 不能超过 '+max+' 个字符');
  return text;
}
const sourceKey=value=>field(value,120,'发语音渠道 ID',true);
const voiceKey=value=>field(value,200,'音色 ID',true);
const shortName=value=>value.trim().slice(0,80).toWellFormed();
function checkCount(count){
  if(count>MAX_VOICES)S.fail('音色仓库最多可保存 200 条，请先删除不需要的音色',400,'VOICE_LIMIT');
}
function lookup(state,id){
  const item=state.voiceWarehouse.find(row=>row.id===id);
  if(!item)S.fail('未找到该仓库音色',404,'NOT_FOUND');
  return item;
}
function date(value){
  if(typeof value!=='string'||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)S.fail('音色时间格式无效');
  return value;
}
// Restore snapshots even after their source was removed. Only copy stored fields.
function restore(rows=[],validId){
  if(!Array.isArray(rows))S.fail('音色仓库备份格式无效');
  checkCount(rows.length);
  const seen=new Set();
  return rows.map(row=>{
    if(!S.obj(row)||typeof row.id!=='string'||!/^[-\w]{1,100}$/.test(row.id))S.fail('音色仓库记录无效');
    const sourceId=sourceKey(row.sourceId),voiceId=voiceKey(row.voiceId),pair=sourceId+'\0'+voiceId;
    if(seen.has(pair))S.fail('音色仓库备份中同一渠道的音色 ID 重复');
    seen.add(pair);
    return {id:validId(row.id),sourceId,sourceName:S.text(row.sourceName,80),voiceId,
      name:field(row.name===undefined?'':row.name,80,'音色备注')||shortName(voiceId),
      favorite:S.bool(row.favorite),createdAt:date(row.createdAt),updatedAt:date(row.updatedAt)};
  });
}

function save(state,body,id){
  const rows=state.voiceWarehouse,old=id?lookup(state,id):null;
  const sourceId=sourceKey(body.sourceId===undefined?old?.sourceId:body.sourceId);
  const voiceId=voiceKey(body.voiceId===undefined?old?.voiceId:body.voiceId);
  const source=state.settings.ai.sources.find(s=>supportsKind(s,'tts')&&s.id===sourceId);
  // Orphans can still be renamed, starred, deleted or moved to a live source.
  if(!source&&(!old||sourceId!==old.sourceId||voiceId!==old.voiceId))S.fail('请选择已有的发语音渠道');
  if(rows.some(row=>row!==old&&row.sourceId===sourceId&&row.voiceId===voiceId))
    S.fail('该渠道下已保存相同的音色 ID',409,'VOICE_DUPLICATE');
  if(!old)checkCount(rows.length+1);
  const name=body.name===undefined?old?.name:field(body.name,80,'音色备注');
  const now=new Date().toISOString();
  const item={id:old?.id||S.id(),sourceId,sourceName:source?shortName(source.name):old.sourceName,voiceId,
    name:name||shortName(voiceId),favorite:S.bool(body.favorite,old?.favorite),createdAt:old?.createdAt||now,updatedAt:now};
  if(old)Object.assign(old,item);
  else rows.push(item);
  return item.id;
}
function remove(state,id){
  const item=lookup(state,id);
  state.voiceWarehouse.splice(state.voiceWarehouse.indexOf(item),1);
}

// Build a small, public projection. No source object or credential leaves this function.
function channels(ai){
  const sources=new Map(),configured=new Set(),selected=new Map(),modelId=ai.assign.tts||'';
  const active=ai.models.find(m=>m.kind==='tts'&&m.id===modelId);
  let ready=false,sourceName='';
  for(const source of Models.effectiveSources(ai)){
    const {id,name,kind,template='',protocol=''}=source,hasKey=validKey(source.key);
    if(source.baseUrl&&(hasKey||source.noKeyReady))configured.add(id);
    if(active?.sourceId===id){
      sourceName=name;
      ready=Boolean(configured.has(id)&&active.enabled!==false&&active.model&&(kind==='tts'||source.builtin));
    }
    if(!supportsKind(source,'tts'))continue;
    sources.set(id,{id,name,template,protocol,hasKey,enabledModelCount:0,previewReady:false});
  }
  for(const model of ai.models){
    const id=model.sourceId,summary=sources.get(id);
    if(!summary||model.kind!=='tts'||model.enabled===false)continue;
    summary.enabledModelCount++;
    if(!configured.has(id)||!model.model)continue;
    if(!summary.previewReady||model.id===modelId)selected.set(id,model.id);
    summary.previewReady=true;
  }
  return {sources,selected,activeTts:{modelId,sourceId:active?.sourceId||'',sourceName,modelName:active?.model||'',ready}};
}
function list(state){
  const {sources,activeTts}=channels(state.settings.ai);
  const bindings=new Map();
  for(const persona of state.rolePersonas){
    if(!persona.voiceSourceId||!persona.voiceId)continue;
    const key=persona.voiceSourceId+'\0'+persona.voiceId.trim();
    if(!bindings.has(key))bindings.set(key,[]);
    bindings.get(key).push(persona);
  }
  const voices=state.voiceWarehouse.map(item=>{
    const source=sources.get(item.sourceId);
    const bound=bindings.get(item.sourceId+'\0'+item.voiceId)||[];
    return {...item,sourceName:source?shortName(source.name):item.sourceName,sourceExists:Boolean(source),
      matchesActiveTts:activeTts.sourceId===item.sourceId,previewReady:source?.previewReady||false,
      boundPersonaIds:bound.map(p=>p.id),boundPersonaNames:bound.map(p=>p.name)};
  }).sort((a,b)=>Number(b.favorite)-Number(a.favorite)||b.createdAt.localeCompare(a.createdAt));
  return {voices,ttsSources:[...sources.values()],activeTts};
}
function preview(state,body){
  const item=body.warehouseVoiceId===undefined?null:lookup(state,body.warehouseVoiceId);
  const sourceId=item?.sourceId||sourceKey(body.sourceId),voiceId=item?.voiceId||voiceKey(body.voiceId);
  const ai=state.settings.ai,modelId=channels(ai).selected.get(sourceId);
  if(body.modelId!==undefined&&(!body.modelId||body.modelId!==ai.assign.tts||body.modelId!==modelId))
    S.fail('语音模型已变化，请重新选择音色',409,'VOICE_MODEL_CHANGED');
  if(!modelId)S.fail(notReady,422,'PROVIDER_UNCONFIGURED');
  // Limit the assignment to this preview, including the model's speech tag policy.
  const settings={...state.settings,ai:{...ai,assign:{...ai.assign,tts:modelId}}};
  return {state:{...state,settings},voiceId};
}
module.exports={list,save,remove,restore,preview};
