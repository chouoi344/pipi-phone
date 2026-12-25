// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const {AsyncLocalStorage}=require('node:async_hooks');
const scope=new AsyncLocalStorage();
const aborted=()=>Object.assign(new Error('后台任务已停止'),{name:'AbortError',status:503,code:'BACKGROUND_STOPPED'});
function create({canDispatch=()=>true}={}){
  const queue=[],running=new Set(),keys=new Map(),roles=new Set();let closing=false;
  function finish(item){
    running.delete(item);if(item.roleId)roles.delete(item.roleId);if(item.key&&keys.get(item.key)===item)keys.delete(item.key);
    item.signal?.removeEventListener('abort',item.abort);pump();
  }
  function pump(){
    if(closing||!canDispatch())return;
    while(running.size<2){
      // Summaries, fact extraction and indexing may share one upstream quota.
      // Let other kinds of job use the second slot, even across different friends.
      const maintaining=[...running].some(item=>item.maintenance);
      const index=queue.findIndex(item=>(!maintaining||!item.maintenance)&&(!item.roleId||!roles.has(item.roleId)));
      if(index<0)return;
      const item=queue.splice(index,1)[0];running.add(item);if(item.roleId)roles.add(item.roleId);
      const signal=item.signal?AbortSignal.any([item.signal,item.controller.signal]):item.controller.signal;
      scope.run({pool:api,signal},()=>Promise.resolve().then(()=>{checkAbort(signal);return item.job(signal);})).then(value=>{finish(item);item.resolve(value);},error=>{finish(item);item.reject(error);});
    }
  }
  const api={
    pump,
    run(job,{key,roleId,signal,maintenance=false}={}){
      if(closing||signal?.aborted)return Promise.reject(signal?.reason||aborted());
      // Nested preparation (e.g. daily schedule -> profile) already owns a slot.
      const parent=scope.getStore();
      if(parent?.pool===api)return Promise.resolve().then(()=>{const nested=signal?AbortSignal.any([parent.signal,signal]):parent.signal;checkAbort(nested);return job(nested);});
      if(key&&keys.has(key))return keys.get(key).promise;
      let resolve,reject;const promise=new Promise((ok,no)=>{resolve=ok;reject=no;});
      const item={job,key,roleId,signal,maintenance,promise,resolve,reject,controller:new AbortController()};
      item.abort=()=>{const index=queue.indexOf(item);if(index>=0){queue.splice(index,1);if(key&&keys.get(key)===item)keys.delete(key);reject(signal.reason||aborted());}else item.controller.abort(signal.reason);};
      signal?.addEventListener('abort',item.abort,{once:true});if(key)keys.set(key,item);queue.push(item);pump();return promise;
    },
    get active(){return running.size;},get queued(){return queue.length;},
    async close(){
      closing=true;for(const item of queue.splice(0)){item.signal?.removeEventListener('abort',item.abort);if(item.key)keys.delete(item.key);item.reject(aborted());}
      for(const item of running)item.controller.abort(aborted());await Promise.allSettled([...running].map(item=>item.promise));
    }
  };return api;
}
module.exports={create};
