'use strict';
const {isDeepStrictEqual}=require('node:util');
const disabledRoutes=new Set([
  'GET /api/android/fcm',
  'POST /api/android/fcm/register',
  'POST /api/android/fcm/unregister',
  'GET /api/push/vapid',
  'POST /api/push/subscribe',
  'POST /api/push/unsubscribe',
  'POST /api/push/test',
  'POST /api/push/visibility',
  'GET /api/updates/status',
  'GET /api/updates/check',
  'POST /api/updates/install'
]);
const disabledActions=new Set();
const disabledLifeActions=new Set();
function deny(){throw Object.assign(new Error('该功能需要连接服务器后使用'),{status:403,code:'LOCAL_MODE_SERVER_ONLY'});}
function assertRoute(localMode,method,path){if(localMode&&disabledRoutes.has(method+' '+path))deny();}
function assertAction(localMode,type){if(localMode&&disabledActions.has(type))deny();}
function assertLifeAction(localMode,action){if(localMode&&disabledLifeActions.has(action))deny();}
function assertFieldsUnchanged(localMode,current,submitted,protectedFields=Object.keys(submitted||{})){
  if(!localMode||!submitted||typeof submitted!=='object'||Array.isArray(submitted))return;
  for(const key of protectedFields)if(Object.hasOwn(submitted,key)&&!isDeepStrictEqual(submitted[key],current?.[key]))deny();
}
function denyPairedOutreach(){
  throw Object.assign(new Error('配对主动信息仅可在服务器修改'),{status:403,code:'PHONE_PAIRED'});
}
function assertModuleUpdate(phoneProfile,id){
  if(phoneProfile&&id==='outreach')denyPairedOutreach();
}
function assertRoleSave(phoneProfile,state,payload){
  if(!phoneProfile||!Object.hasOwn(payload||{},'outreachEnabled'))return;
  const role=state.roles.find(r=>r.id===payload.id);
  if(payload.outreachEnabled!==(role?.outreachEnabled??true))denyPairedOutreach();
}
function assertLifeConfiguration(phoneProfile,body){
  if(!phoneProfile)return;
  if(['saveInteraction','clearHold','evaluateContact'].includes(body.action)||
    Object.hasOwn(body,'outreach')||['interaction','outreach'].some(key=>Object.hasOwn(body.sections||{},key)))denyPairedOutreach();
}
module.exports={assertRoute,assertAction,assertLifeAction,assertFieldsUnchanged,assertModuleUpdate,assertRoleSave,assertLifeConfiguration};