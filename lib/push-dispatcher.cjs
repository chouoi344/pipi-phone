// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const logger=require('./log.cjs').forModule('push-dispatcher');
// A transport owns its credentials and delivery queue. Chat commits publish only
// their precise changes; optional transports never become a chat dependency.
function create({transports,onError=(name,error)=>logger.warn('推送通道 '+name+' 失败：'+error.message)}){
  const entries=Object.entries(transports),pending=new Set();
  for(const [name,transport]of entries)for(const method of ['publishChanges','removeSession','prune','close'])if(typeof transport[method]!=='function')throw Error('推送通道 '+name+' 缺少 '+method);
  function invoke(method,args){
    for(const [name,transport]of entries){
      try{const result=transport[method](...args);if(result?.then){const task=Promise.resolve(result).catch(error=>onError(name,error)).finally(()=>pending.delete(task));pending.add(task);}}
      catch(error){onError(name,error);}
    }
  }
  return {get:name=>transports[name],publishChanges:(state,changes)=>invoke('publishChanges',[state,changes]),removeSession:hash=>invoke('removeSession',[hash]),prune:()=>invoke('prune',[]),async close(){invoke('close',[]);while(pending.size)await Promise.all([...pending]);}};
}
module.exports={create};
