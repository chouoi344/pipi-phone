'use strict';
const {AsyncLocalStorage}=require('node:async_hooks');
const context=new AsyncLocalStorage();
function run(localMode,operation){
  return context.run(localMode===true,operation);
}
function isLocalMode(){
  return context.getStore()===true;
}
module.exports={run,isLocalMode};
