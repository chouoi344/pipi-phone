// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
// Only server startup supplies this context. Neither a request body nor a
// restored source can opt its process into standalone mode.
function run(mode,operation){
  return context.run({local:mode===true||mode?.localMode===true,companion:mode?.companion===true},operation);
}
const isCompanion=()=>context.getStore()?.companion===true;
const isLocalMode=()=>context.getStore()?.local===true&&!isCompanion();
function listed(url){
  if(isCompanion())return false;
  const target=url.hostname.toLowerCase()+':'+(url.port||(url.protocol==='https:'?'443':'80'));
  return (process.env.PIPI_PROVIDER_HOSTS||'').toLowerCase().split(/[,\s]+/).includes(target);
}
function noKeyReady(source){
  if(source.allowNoKey!==true||isCompanion())return false;
  try{
    const url=new URL(source.baseUrl);
    return listed(url)||isLocalMode()&&!source.localAccessPending;
  }catch{return false;}
}
function localOllama(url){
  return isLocalMode()&&['127.0.0.1','[::1]','localhost'].includes(url.hostname)&&url.port==='11434';
}
module.exports={run,isLocalMode,isCompanion,listed,noKeyReady,localOllama};
