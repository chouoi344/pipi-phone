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
  'POST /api/direct/visibility',
  'POST /api/direct/hello',
  'GET /api/direct/target',
  'POST /api/direct/alive',
  'POST /api/direct/result',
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
function assertModuleUpdate(){return;}
function assertRoleSave(){return;}
function assertLifeConfiguration(){return;}
module.exports={assertRoute,assertAction,assertLifeAction,assertFieldsUnchanged,assertModuleUpdate,assertRoleSave,assertLifeConfiguration};