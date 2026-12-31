// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const logger=require('../log.cjs').forModule('engine/registry');
const {setImmediate:yieldToIO}=require('node:timers/promises');
const modules=['waiting','schedule','voice','selfie','outreach','life-moments','memory','segments','actions','compression','caption','scheduler'].map(name=>require('./modules/'+name+'.cjs'));
// Keep retired schemas for old backups only; their settings never register jobs or pages.
const retiredModules=['proactive','time-gaps','autonomy'].map(name=>require('./modules/'+name+'.cjs'));
const error=message=>{throw Object.assign(new Error(message),{status:400,code:'VALIDATION'});};
function get(id){const m=modules.find(m=>m.id===id);if(!m)error('功能不存在');return m;}
function list(){return modules.map(({id,name,description,settings,page,isolated})=>({id,name,description,settings:settings.filter(field=>!field.roleOnly),page,isolated:Boolean(isolated)}));}
function isEnabled(state,id){
  const m=modules.find(x=>x.id===id);if(!m)return false;
  const toggle=m.settings?.find(p=>p.key==='enabled'&&!p.roleOnly);if(!toggle)return true;
  const saved=state?.settings?.modules?.[id]?.enabled;
  return typeof saved==='boolean'?saved:toggle.default!==false;
}
function normalizeSegments(result,saved){
  if(saved&&!Object.hasOwn(saved,'splitMode')){
    // Earlier clients persisted these defaults whenever any option was saved.
    if(saved.intervalMode==='length'&&(saved.logBase??2.6)===2.6)result.intervalMode='random';
    if(saved.cleanupPattern==='。$')result.cleanupPattern='';
  }
  delete result.lengthJitterSeconds;
  delete result.wordsRespectLimit;
  delete result.cleanupScope;
}
function values(state,id,{localMode=false}={}){
  const defaults=Object.fromEntries(get(id).settings.map(p=>[p.key,p.default]));
  const saved=state.settings.modules?.[id],result={...defaults,...saved};
  if(id==='voice'&&state.settings.modules?.actions?.allowVoice===false)result.enabled=false;
  if(id==='waiting'){
    // Keep the previously effective legacy rhythm; raw backups retain their original values.
    if(saved?.maxWaitSeconds===30&&saved.idleSeconds===1.5)result.idleSeconds=1;
    result.maxWaitSeconds=Math.min(result.maxWaitSeconds,20);
    result.idleSeconds=Math.min(result.idleSeconds,result.maxWaitSeconds);
    for(const key of ['mode','sendThreshold','incompleteWaitSeconds','decisionTimeoutSeconds'])delete result[key];
  }
  if(id==='segments')normalizeSegments(result,saved);
  if(id==='selfie'){
    if(require('./photo-core.cjs').isDefaultStyle(result.stylePrompt))result.stylePrompt=defaults.stylePrompt;
    // Old versions accepted fractions but the shot planner always truncated them.
    result.maxGroupCount=Math.trunc(result.maxGroupCount);
  }
  return result;
}
function validate(id,input,old={},forBackup=false){
  if(!input||typeof input!=='object'||Array.isArray(input))error('功能参数须为对象');
  const m=forBackup?[...modules,...retiredModules].find(m=>m.id===id):get(id);
  if(!m)error('功能不存在');
  // Keep old backups readable after retiring judgment-model waiting options.
  const oldWaiting=forBackup&&id==='waiting';
  let settings=oldWaiting?m.settings.map(setting=>{
    if(setting.key==='maxWaitSeconds')return {...setting,max:300};
    if(setting.key==='idleSeconds')return {...setting,max:60};
    return setting;
  }):m.settings;
  if(forBackup&&id==='segments'){
    // Drop obsolete fields on import without registering them as options.
    input={...input};
    delete input.wordsRespectLimit;
    delete input.cleanupScope;
    const retired=[
      {key:'lengthJitterSeconds',label:'旧字数间隔增量',type:'number',min:0,max:10}
    ].filter(p=>Object.hasOwn(input,p.key));
    settings=[...settings,...retired];
  }
  if(forBackup&&m.legacySettings)settings=[...settings,...m.legacySettings.filter(p=>Object.hasOwn(input,p.key))];
  const known=new Map(settings.map(p=>[p.key,p]));
  if(Object.keys(input).some(key=>!known.has(key)))error('包含未知的功能参数');
  const result={...Object.fromEntries(m.settings.map(p=>[p.key,p.default])),...old,...input};
  if(id==='memory'&&Object.hasOwn(input,'detailPreset')&&!Object.hasOwn(input,'maxInjectCount')){
    result.maxInjectCount=m.limitsFor({detailPreset:input.detailPreset}).maxInjectCount;
  }
  for(const p of settings){
    const value=result[p.key];
    if(p.type==='boolean'&&typeof value!=='boolean')error(p.label+'须为开关值');
    if(p.type==='number'){
      if(!Number.isFinite(value)||value<p.min||value>p.max)error(p.label+'超出允许范围');
      // Preserve an old fractional cap on restore or an unrelated partial update only.
      const legacyCap=id==='selfie'&&p.key==='maxGroupCount'&&(forBackup||!Object.hasOwn(input,p.key));
      if(p.integer&&!Number.isSafeInteger(value)&&!legacyCap)error(p.label+(p.key==='maxGroupCount'?'须为整数':'超出允许范围'));
    }
    if(['text','textarea'].includes(p.type)&&(typeof value!=='string'||value.length>p.maxLength))error(p.label+'格式或长度无效');
    if(p.type==='select'&&!p.options.some(option=>(typeof option==='string'?option:option.value)===value))error(p.label+'选项无效');
    if(p.regex&&value){try{new RegExp(value,'gu');}catch{error(p.label+'的正则表达式无效');}}
  }
  if(id==='compression'&&result.maxTurns===0)error('最多保留轮数须为 -1 或正整数');
  if(id==='segments'&&result.minSeconds>result.maxSeconds)error('最短间隔不能大于最长间隔');
  if(forBackup&&id==='segments')normalizeSegments(result,input);
  if(id==='schedule'){
    if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(result.boundary))error('每日换日时间须为 HH:mm');
    // Optional global overrides are distinct from the inherited defaults in old plans and backups.
    for(const key of m.globalSettingKeys)if(!Object.hasOwn(input,key)&&!Object.hasOwn(old,key))delete result[key];
  }
  if(id==='waiting'&&result.idleSeconds>(oldWaiting?input.maxWaitSeconds??30:result.maxWaitSeconds))error('停止打字等待不能超过等待上限');
  if(id==='outreach'){
    if(!forBackup&&result.minIdleMinutes>result.maxIdleMinutes)error('最长联系间隔不能小于最短间隔');
    for(const key of ['quietStart','quietEnd'])if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(result[key]))error('免打扰时间格式须为 HH:mm');
  }
  return result;
}
function apply(state,id,input,now=Date.now()){
  state.settings.modules??={};
  const stored=state.settings.modules;
  const old=id==='waiting'?{...stored[id],...values(state,id)}:id==='segments'?values(state,id):stored[id];
  const result=validate(id,input,old);
  if(id==='voice'&&Object.hasOwn(input,'enabled')){
    if(result.enabled&&!get('voice').availability(state).modelReady)error('请先在模型设置中添加并选择语音合成模型');
    // The first save on the restored voice page replaces the older tool switch.
    if(stored.actions)delete stored.actions.allowVoice;
  }
  if(id==='outreach')get(id).saveGlobalSettings(state,result,now);
  else{
    if(id==='memory'&&((isEnabled(state,id)&&!result.enabled)||(values(state,id).autoExtract&&!result.autoExtract))){
      state.engine??={};state.engine.data??={};
      const data=state.engine.data.memory??={};data.settingsRevision=(data.settingsRevision||0)+1;
      if(isEnabled(state,id)&&!result.enabled)data.readRevision=(data.readRevision||0)+1;
    }
    stored[id]=result;
  }
  return result;
}
function defaults(state){
  state.settings.modules??={};
  state.engine??={};state.engine.summaries??={};state.engine.jobs??=[];state.engine.data??={};
  for(const m of modules)state.engine.data[m.data]??={};
  require('./execution.cjs').data(state);
  return state;
}
function contextSlots(){
  const items=[];
  return {
    add(owner,text){if(text)items.push({owner,text});},
    entries(){return items.map(item=>({...item}));},
    texts(){return items.map(item=>item.text);}
  };
}
function addContext(ctx,owner,text){
  if(ctx.slots)ctx.slots.add(owner,text);
  else if(text)ctx.turnNotes.push(text);
}
async function invokeModule(m,ctx,call,propagate=false){
  if(!m.isolated)return call();
  try{return await call();}
  catch(err){
    if(err?.name==='AbortError'||ctx.signal?.aborted)throw err;
    try{(ctx.mutateDiagnostic||ctx.mutate)?.(s=>{s.engine.data[m.data]??={};s.engine.data[m.data].lastError={message:String(err?.message||err).slice(0,500),at:Date.now()};});}
    catch(recordError){logger.error('无法记录模块错误',m.id,recordError.message);}
    if(propagate)throw err;
  }
}
async function hooks(name,ctx){
  for(const m of modules){
    const hook=m.hooks?.[name];if(!hook||ctx.getState&&!isEnabled(ctx.getState(),m.id))continue;
    await invokeModule(m,ctx,async()=>{
      if(name!=='afterAssemble'||!m.isolated||!ctx.slots)return hook(ctx);
      const slots=contextSlots(),turnNotes=[];
      let messageCopy;
      const local={...ctx,slots,turnNotes};
      // Most plugins contribute a slot without inspecting history. Clone a private
      // message view only if a hook actually reads or edits the legacy field.
      Object.defineProperty(local,'messages',{get:()=>messageCopy??=structuredClone(ctx.messages||[]),set:value=>{messageCopy=value;}});
      await hook(local);
      for(const item of slots.entries())ctx.slots.add(m.id,item.text);
      for(const text of turnNotes)ctx.slots.add(m.id,text);
    });
  }
}
// Retained only to interpret historical tool calls from older backups and transcripts.
const legacyToolFamilies=Object.assign(Object.create(null),{
  wallet_action:['send_redpacket','send_transfer','handle_payment'],
  life_action:['post_moment','like_moment','comment_moment','update_own_profile','future_task','query_life_schedule'],
  memory_action:['memorize_memory','recall_memory','forget_memory']
});
const toolOrder=[
  'comment_moment','forget_memory','future_task','handle_payment','like_moment',
  'memorize_memory','pat_user','pause_outreach','post_moment','query_life_schedule','recall_memory',
  'recall_message','reply_quote','search_stickers','select_message_targets','send_photo',
  'send_redpacket','send_sticker','send_transfer','send_voice','update_own_profile'
];
const internalOperations=new Set(['send_selfie','generate_image','send_image',...Object.keys(legacyToolFamilies)]);
function enabledDefinitions(state,role,config,localMode=false,context){
  const available=new Map();
  for(const module of modules){
    const enabled=isEnabled(state,module.id);
    for(const group of module.tools){
      if(!enabled&&!group.availableWhenDisabled)continue;
      for(const spec of group.definitions?group.definitions(state,role,config,false,localMode,context):[group]){
        if(!available.has(spec.function.name))available.set(spec.function.name,{spec,module,group});
      }
    }
  }
  const targetActions=['reply_quote','recall_message','send_photo'].filter(name=>available.has(name));
  available.delete('select_message_targets');
  if(targetActions.length){
    const actions=require('./actions.cjs'),spec=actions.messageTargetTool(targetActions);
    const group={execute:(_name,args,ctx)=>actions.readMessageTargets(spec,args,ctx)};
    available.set(spec.function.name,{spec,module:get('actions'),group});
  }
  return available;
}
function tools(state,role,config,context={}){
  const available=enabledDefinitions(state,role,config,context.localMode,context);
  return publicTools(available);
}
function publicTools(available){
  const result=[];
  for(const name of toolOrder){
    if(available.has(name))result.push(available.get(name).spec);
  }
  const custom=[...available.keys()].filter(name=>!internalOperations.has(name)&&!toolOrder.includes(name)).sort();
  for(const name of custom)result.push(available.get(name).spec);
  return result;
}
function resolveTool(name,args,state,role,config,context={}){
  if(internalOperations.has(name))error('这个角色动作当前不可用');
  const available=enabledDefinitions(state,role,config,context.localMode,context),entry=available.get(name);
  if(!entry)require('../state.cjs').fail('这个角色动作当前不可用',400,'TOOL_UNAVAILABLE');
  if(!toolOrder.includes(name)&&!publicTools(available).some(t=>t.function.name===name))error('这个角色动作当前不可用');
  if(!args||typeof args!=='object'||Array.isArray(args))require('../state.cjs').fail('工具参数必须为对象',400,'TOOL_ARGUMENT_INVALID');
  if(toolOrder.includes(name))args=require('./tool-input.cjs').validate(name,args,entry.spec.function.parameters,state);
  return {name,args,group:entry.group,module:entry.module};
}
function toolEffect(name,args={},outcome={}){
  const op=legacyToolFamilies[name]?args.operation:name;
  const recall=op==='recall_memory',forget=op==='forget_memory',memory=recall||forget||op==='memorize_memory';
  const photo=['send_photo','send_selfie','send_image','generate_image'].includes(op);
  const generate=photo&&op!=='send_image'&&args.mode!=='album_reuse'&&args.action!=='resend';
  const query=Boolean(outcome?.candidates)||outcome?.sent===false||['select_message_targets','query_life_schedule','search_stickers','recall_memory'].includes(op)||op==='future_task'&&args.action==='list';
  return {operation:op,kind:photo?'photo':op==='send_voice'?'voice':memory?'memory':query?'query':'action',query,forget,recall,generate,
    journal:!query,readScope:op==='reply_quote'?'reference':null,history:photo&&(args.mode==='edit'||!generate||Boolean(args.sourceMediaId||args.messageId||args.targetSnippet||args.target))||['reply_quote','recall_message','select_message_targets'].includes(op),imageInput:photo&&generate};
}
async function executeTool(name,args,ctx){
  const state=ctx.getState(),role=state.roles.find(r=>r.id===ctx.roleId),resolved=resolveTool(name,args,state,role,ctx.config,ctx);
  return invokeModule(resolved.module,ctx,()=>resolved.group.execute(resolved.name,resolved.args,ctx),true);
}
async function runJobs(ctx,{skip,skipJob}={}){
  for(const m of modules){
    if(m.id===skip||!m.jobs.length)continue;
    await yieldToIO();
    if(ctx.getState&&!isEnabled((ctx.getMetadata||ctx.getState)(),m.id))continue;
    for(const job of m.jobs)if(!skipJob||job.id!==skipJob)await invokeModule(m,ctx,()=>job.run(ctx));
  }
}
function removeRole(state,roleId){for(const m of modules)m.removeRole?.(state,roleId);}
module.exports={modules,retiredModules,list,get,isEnabled,values,validate,apply,defaults,ensure:defaults,toolOrder,contextSlots,addContext,hooks,tools,resolveTool,toolEffect,executeTool,runJobs,removeRole};
