// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs');
const {validArguments,transcriptArguments}=require('../provider-tool-calls.cjs');
const {dialogueText}=require('./response.cjs');
const {isRecalled}=require('./summary-history.cjs');
function effect(call){let args={};try{args=JSON.parse(call.function.arguments)||{};}catch{}return require('./registry.cjs').toolEffect(call.function.name,args);}
const UNKNOWN='动作被中断，结果尚未确认。不要声称成功，也不要自动重复操作。';
const THINKING_FIELDS=['reasoning_content','reasoning','reasoning_details','thinking','thought','analysis','thinking_blocks','reasoning_summary'];
// A provider may put its signatures in arbitrary extensions. Keep only the
// transcript fields when leaving the originating model or persisting a turn.
// The arguments are application data (e.g. update_own_profile.signature).
function transcript(message,calls=message.tool_calls){
  return {role:'assistant',content:dialogueText(message)||null,tool_calls:calls.map(({id,type,function:fn})=>({
    id,type,function:{name:fn.name,arguments:transcriptArguments(fn.name,fn.arguments)}
  }))};
}
function stripThinkingFields(message,{crossProvider=false}={}){
  if(!message||typeof message!=='object')return message;
  const copy=structuredClone(message);
  function cleanMetadata(item){
    if(!item||typeof item!=='object')return;
    for(const key of THINKING_FIELDS)delete item[key];
    if(crossProvider){
      delete item.thought_signature;
      delete item.thoughtSignature;
    }
  }
  function cleanRecord(item){
    if(!item||typeof item!=='object')return;
    cleanMetadata(item);
    for(const child of Object.values(item))cleanRecord(child);
  }
  cleanRecord(copy);
  if(copy.content)copy.content=dialogueText(copy)||null;
  for(const call of copy.tool_calls||[]){
    call.function.arguments=transcriptArguments(call.function.name,call.function.arguments);
  }
  return copy;
}

function begin(state,roleId,targetId,runId,assistant,options){
  const execution=state.engine.data.execution;
  // A deleted or recalled message must not be reintroduced by an in-flight task.
  if(!state.messages.some(m=>m.id===targetId&&m.roleId===roleId&&m.sender==='user'&&!isRecalled(m)))return null;
  const calls=assistant.tool_calls.filter(call=>validArguments(call.function.arguments)&&!effect(call).query);
  if(!calls.length)return null;
  execution.history??={};
  const turn=execution.history[targetId]??={roleId,blocks:[]};
  // Persist only the ordinary tool transcript. Providerless custom tools
  // retain their own opaque metadata for backwards compatibility.
  const builtIn=calls.some(call=>{
    const {operation,kind}=effect(call);
    return kind==='photo'||require('./registry.cjs').toolOrder.includes(operation);
  });
  const saved=options?.provider||builtIn?transcript(assistant,calls):stripThinkingFields({...assistant,tool_calls:calls});
  turn.blocks.push({runId,at:Date.now(),assistant:saved,results:[]});
  return turn.blocks.length-1;
}
function result(state,targetId,index,message,confirmedText){
  const history=state.engine.data.execution.history,turn=history?.[targetId],block=turn?.blocks[index];
  if(!block?.assistant.tool_calls.some(call=>call.id===message.tool_call_id))return;
  let value;try{value=JSON.parse(message.content);}catch{}
  if(value?.candidates||value?.sent===false){
    block.assistant.tool_calls=block.assistant.tool_calls.filter(call=>call.id!==message.tool_call_id);
    block.results=block.results.filter(reply=>reply.tool_call_id!==message.tool_call_id);
    if(!block.assistant.tool_calls.length)turn.blocks.splice(index,1);
    if(!turn.blocks.length)delete history[targetId];
    return;
  }
  if(confirmedText)block.assistant.content=confirmedText;
  block.results.push(structuredClone(message));
}
function has(state,id){return Boolean(state?.engine?.data?.execution?.history?.[id]?.blocks.length);}
function historyResult(value){
  return JSON.stringify(value,(key,item)=>key==='messageId'||key==='messageIds'?undefined:item);
}
function messages(state,item){
  const execution=state.engine?.data?.execution,turn=execution?.history?.[item.id];
  if(!turn||turn.roleId!==item.roleId||isRecalled(item))return [];
  return turn.blocks.flatMap(block=>{
    // Current memories are retrieved for this turn. Old tool snapshots can contain forgotten facts.
    const calls=block.assistant.tool_calls.filter(call=>{
      if(!validArguments(call.function.arguments))return false;
      const info=effect(call),fn=call.function;
      const saved=block.results.find(result=>result.tool_call_id===call.id);let value;try{value=JSON.parse(saved?.content);}catch{}
      return !value?.candidates&&info.kind!=='memory'&&!(info.history&&info.kind!=='photo')&&!(info.kind==='photo'&&!info.generate&&fn.arguments.includes('"messageId"'));
    });
    if(!calls.length)return [];
    return [stripThinkingFields({...block.assistant,role:'assistant',tool_calls:calls}),
    ...calls.map(call=>{
      const saved=block.results.find(r=>r.tool_call_id===call.id);
      const operation=effect(call).operation;
      const action=execution.actions.findLast(a=>a.runId===block.runId&&a.callId===call.id&&(a.name===call.function.name||a.name===operation)&&a.at>=block.at);
      let value;
      if(saved){
        try{value=JSON.parse(saved.content);}catch(error){if(!(error instanceof SyntaxError))throw error;value=saved.content;}
      }else value=action?.status==='completed'?action.result??{ok:true}:{error:action?.error||UNKNOWN};
      if(value?.pending&&value.photoJobId&&action){
        if(action.status==='completed'&&!action.result?.pending)value=action.result;
        else if(['failed','unknown'].includes(action.status))value={error:'照片未完成，不要声称已经发出，也不要自动重拍。'};
      }
      let args={};try{args=JSON.parse(call.function.arguments)||{};}catch{}
      const receipt=require('./tool-receipt.cjs').toolResultForModel(call.function.name,value,args);
      let content=typeof receipt==='string'?receipt:historyResult(receipt);
      if(content.length>32768)content=JSON.stringify({error:'动作已执行，但结果过长，未载入完整结果。不要重复执行。'});
      return {role:'tool',tool_call_id:call.id,content};
    })];
  });
}
function remove(state,ids){
  const history=state.engine?.data?.execution?.history;
  if(history)for(const id of ids)delete history[id];
}
function validate(state){
  const execution=state.engine.data.execution,history=execution.history;
  if(history===undefined)return;
  if(!S.obj(history))S.fail('工具历史备份无效');
  for(const [id,turn]of Object.entries(history)){
    if(!S.obj(turn)||!state.messages.some(m=>m.id===id&&m.roleId===turn.roleId&&m.sender==='user')||!Array.isArray(turn.blocks))S.fail('工具历史所属会话无效');
    for(const block of turn.blocks){
      const message=block?.assistant,calls=message?.tool_calls;
      if(!S.obj(block)||execution.runs[block.runId]?.roleId!==turn.roleId||!Number.isFinite(block.at)||!S.obj(message)||!Array.isArray(calls)||!calls.length||calls.length>8||!Array.isArray(block.results))S.fail('工具历史记录无效');
      const ids=new Set();
      for(const call of calls){
        if(!S.obj(call)||typeof call.id!=='string'||!call.id||ids.has(call.id)||call.type!=='function'||!S.obj(call.function)||typeof call.function.name!=='string'||typeof call.function.arguments!=='string')S.fail('工具历史调用无效');
        ids.add(call.id);
      }
      const results=new Set();
      for(const reply of block.results){
        if(!S.obj(reply)||reply.role!=='tool'||!ids.has(reply.tool_call_id)||results.has(reply.tool_call_id)||typeof reply.content!=='string'||reply.content.length>32768)S.fail('工具历史结果无效');
        results.add(reply.tool_call_id);
      }
    }
  }
}
module.exports={begin,result,has,messages,remove,validate,historyResult,stripThinkingFields,transcript};
