'use strict';
const {isDeepStrictEqual}=require('node:util');
const disabledRoutes=new Set([
  'POST /api/moments/generate',
  'GET /api/engine/life/moments',
  'GET /api/engine/jobs',
  'GET /api/engine/jobs/overview',
  'POST /api/engine/jobs/save',
  'POST /api/engine/jobs/delete',
  'GET /api/android/notifications',
  'GET /api/android/fcm',
  'POST /api/android/fcm/register',
  'POST /api/android/fcm/unregister',
  'GET /api/push/vapid',
  'POST /api/push/subscribe',
  'POST /api/push/unsubscribe',
  'POST /api/direct/visibility',
  'POST /api/direct/hello',
  'GET /api/direct/target',
  'POST /api/direct/alive',
  'POST /api/direct/result',
  'GET /api/updates/status',
  'GET /api/updates/check',
  'POST /api/updates/install'
]);
const disabledActions=new Set([
  'moment.create','moment.like','moment.comment','moment.comment.delete','moment.delete','moment.notifications.read'
]);
const disabledLifeActions=new Set(['saveInteraction','evaluateContact','clearHold','saveMoments','evaluateMoments']);
function deny(){throw Object.assign(new Error('该功能需要连接服务器后使用'),{status:403,code:'LOCAL_MODE_SERVER_ONLY'});}
function assertRoute(localMode,method,path){if(localMode&&disabledRoutes.has(method+' '+path))deny();}
function assertAction(localMode,type){if(localMode&&disabledActions.has(type))deny();}
function assertLifeAction(localMode,action){if(localMode&&disabledLifeActions.has(action))deny();}
function assertFieldsUnchanged(localMode,current,submitted,protectedFields=Object.keys(submitted||{})){
  if(!localMode||!submitted||typeof submitted!=='object'||Array.isArray(submitted))return;
  for(const key of protectedFields)if(Object.hasOwn(submitted,key)&&!isDeepStrictEqual(submitted[key],current?.[key]))deny();
}
function assertModuleUpdate(localMode,state,id,values){
  if(!localMode)return;
  if(id==='outreach'||id==='scheduler')deny();
  const Registry=require('./engine/registry.cjs');
  if(id==='actions')assertFieldsUnchanged(true,Registry.values(state,'actions'),values,['allowMoments','allowReminders']);
  if(id==='selfie')assertFieldsUnchanged(true,Registry.values(state,'selfie'),values,['autoMomentsPhoto']);
}
function assertRoleSave(localMode,state,payload){
  if(!localMode||!payload||typeof payload!=='object')return;
  const role=payload.id&&state.roles.find(item=>item.id===payload.id);
  const savedMoments=role?.momentsAutoEnabled??Boolean(role?.id);
  const savedPhotoMode=role?.momentsPhotoMode??'global';
  const savedOutreach=role?.outreachEnabled??false;
  if(Object.hasOwn(payload,'momentsAutoEnabled')&&!isDeepStrictEqual(payload.momentsAutoEnabled,savedMoments))deny();
  if(Object.hasOwn(payload,'momentsPhotoMode')&&!isDeepStrictEqual(payload.momentsPhotoMode,savedPhotoMode))deny();
  if(Object.hasOwn(payload,'outreachEnabled')&&!isDeepStrictEqual(payload.outreachEnabled,savedOutreach))deny();
  if(payload.permissions&&typeof payload.permissions==='object'&&!Array.isArray(payload.permissions)){
    const savedPerms=role?.permissions||{};
    for(const key of ['onlyChat','hideMyMoments','hideTheirMoments']){
      if(Object.hasOwn(payload.permissions,key)&&Boolean(payload.permissions[key])!==Boolean(savedPerms[key]))deny();
    }
  }
}
function assertLifeConfiguration(localMode,state,roleId,sections){
  if(!localMode||!sections||typeof sections!=='object'||Array.isArray(sections))return;
  const role=state.roles.find(item=>item.id===roleId);
  assertFieldsUnchanged(true,{momentsPhotoMode:role?.momentsPhotoMode??'global'},sections.basic,['momentsPhotoMode']);
  if(sections.interaction){
    const current=require('./engine/modules/outreach.cjs').view(state,roleId).settings;
    assertFieldsUnchanged(true,current,sections.interaction);
  }
  if(sections.moments){
    const current=require('./engine/modules/life-moments.cjs').view(state,roleId).settings;
    assertFieldsUnchanged(true,current,sections.moments);
  }
}
module.exports={assertRoute,assertAction,assertLifeAction,assertFieldsUnchanged,assertModuleUpdate,assertRoleSave,assertLifeConfiguration};