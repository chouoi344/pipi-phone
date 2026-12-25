// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs');
function invalid(field){S.fail('角色动作参数无效：'+field,400,'TOOL_ARGUMENT_INVALID');}
function parse(spec,value,field){
  if(spec.anyOf){
    const type=spec.anyOf.find(x=>x.type==='integer'?Number.isSafeInteger(value):typeof value===x.type);
    if(!type)invalid(field);
    return parse(type,value,field);
  }
  if(spec.type==='object'){
    if(!S.obj(value))invalid(field);
    const required=spec.required||[],out={};
    for(const k of required)if(!Object.hasOwn(value,k)||value[k]==null)invalid(field+'.'+k+' 缺少必填参数');
    for(const [k,v] of Object.entries(value)){
      if(!Object.hasOwn(spec.properties,k))invalid(field+' 包含未知参数');
      if(v!=null)out[k]=parse(spec.properties[k],v,field+'.'+k);
    }
    return out;
  }
  if(spec.type==='array'){
    if(!Array.isArray(value)||value.length>(spec.maxItems??100))invalid(field);
    return value.map(v=>parse(spec.items,v,field+'[]'));
  }
  if(spec.type==='integer'?!Number.isSafeInteger(value):spec.type==='number'?!Number.isFinite(value):typeof value!==spec.type)invalid(field);
  if(spec.enum&&!spec.enum.includes(value))invalid(field+' 选项无效');
  if(value<spec.minimum||value>spec.maximum)invalid(field);
  return value;
}
function validate(name,input,schema,state){
  if(!S.obj(input))invalid(name);
  const args={...input};
  if(name==='post_moment'){
    if(args.images==null||Array.isArray(args.images)&&!args.images.length)delete args.images;
    for(const key of ['photo','imagePrompt','albumPhoto'])if(args[key]==null)delete args[key];
    if(args.albumPhoto!==undefined&&args.photo!==undefined||args.imagePrompt!==undefined&&!args.photo)
      invalid('新拍和已有照片只能选择一种，画面描述仅用于新拍。');
    if(Object.keys(args).some(key=>!['text','photo','albumPhoto','imagePrompt','visibility'].includes(key)))
      invalid('旧图不可用，本次未发布。不要传图片编号或其他素材。');
    if(args.photo&&!schema.properties.photo)invalid('当前不能新拍配图，本次未发布。不要改发纯文字。');
  }
  if(['like_moment','comment_moment'].includes(name)&&Number.isSafeInteger(args.momentId))args.momentId=String(args.momentId);
  if(['send_transfer','send_redpacket'].includes(name)&&!Object.hasOwn(args,'amountYuan')&&Number.isSafeInteger(args.amountCents)){
    args.amountYuan=args.amountCents/100;
    delete args.amountCents;
  }
  // Older clients emit null placeholders even for the retired date/time fields.
  if(name==='query_life_schedule')for(const key of ['date','time'])if(args[key]==null)delete args[key];
  const out=parse(schema,args,name);
  if(name==='future_task'){
    const {action,id,schedule,note,userRequested}=out;
    if(action==='create'&&(!note?.trim()||!schedule||userRequested===undefined))invalid('创建提醒须提供内容、时间和是否由用户要求');
    if(['edit','delete'].includes(action)&&!id?.trim())invalid('提醒标识');
    if(action==='edit'&&note===undefined&&!schedule&&userRequested===undefined)invalid('修改内容');
    if(note!==undefined&&(!note.trim()||note.length>4000))invalid('提醒内容');
    if(schedule){
      const keys={once:['at'],daily:['time'],weekly:['weekdays','time'],interval:['intervalMs']}[schedule.type];
      if(!keys||keys.some(k=>schedule[k]===undefined)||Object.keys(schedule).length!==keys.length+1)invalid('schedule');
      try{
        const plan=require('./scheduler.cjs').schedule(schedule,require('./registry.cjs').values(state,'scheduler'),state.settings.timezone||require('./time.cjs').DEFAULT_ZONE);
        if(plan.type==='once'&&plan.at<=Date.now())throw Error('提醒时间必须在将来');
      }
      catch(err){invalid('schedule '+err.message);}
    }
  }
  return out;
}
// Project a copy. Strict object schemas require every key, with absent fields
// represented by null. Native Gemini uses nullable instead of JSON Schema null.
function project(spec,mode){
  const out={...spec};
  if(spec.anyOf)out.anyOf=spec.anyOf.map(x=>project(x,mode));
  if(spec.items)out.items=project(spec.items,mode);
  if(spec.properties){
    out.properties={};
    for(const [key,item] of Object.entries(spec.properties)){
      const child=project(item,mode);
      out.properties[key]=spec.required?.includes(key)?child:mode==='gemini'?{...child,nullable:true}:{anyOf:[child,{type:'null'}]};
    }
    if(mode==='gemini')delete out.additionalProperties;
    else if(mode==='strict'){out.required=Object.keys(out.properties);out.additionalProperties=false;}
  }
  return out;
}
module.exports={validate,project};
