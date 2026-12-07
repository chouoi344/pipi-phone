// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {randomUUID}=require('node:crypto');
const MAX_TOOL_CALLS=8;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

function validArguments(value){
  if(typeof value!=='string')return false;
  try{JSON.parse(value);return true;}catch{return false;}
}
function normalize(calls){
  if(calls.length>MAX_TOOL_CALLS)
    throw Object.assign(new Error('单轮角色动作超过8次上限'),{status:502,code:'TOOL_LIMIT'});
  const ids=new Set();
  return calls.flatMap(call=>{
    if(!object(call)||!object(call.function)||typeof call.function.name!=='string'||!call.function.name.trim())return [];
    const type=call.type||'function',args=call.function.arguments;
    let id=call.id||'';
    if(typeof id!=='string'||type!=='function')
      throw Object.assign(new Error('模型服务返回动作格式无效'),{status:502,code:'PROVIDER_RESPONSE'});
    const text=object(args)?JSON.stringify(args):args===undefined||args===null||args===''?'{}':args;
    if(!validArguments(text))return [];
    if(!id||ids.has(id))id='call_'+randomUUID();
    ids.add(id);
    return [{...call,id,type,function:{...call.function,arguments:text}}];
  });
}
module.exports={normalize,validArguments,MAX_TOOL_CALLS};
