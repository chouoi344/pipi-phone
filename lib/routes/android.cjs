// SPDX-License-Identifier: MIT
'use strict';
const ClientSync=require('../client-sync.cjs');
const LocalModePolicy=require('../local-mode-policy.cjs');
function create(services){
  const {
    androidFcm,androidSessionScope,androidUpdates,assertWritable,authorized,body,db,json,pipeline,proxy,
    rate,
  }=services;
  async function getAndroidShellManifest(res){
    return json(res,200,{...services.publicRelease.android,...(services.localMode?{localMode:true}:{}),clientProtocol:ClientSync.protocol});
  }
  async function getAndroidUpdatesLatest(req,res,clientAddress){
    rate('android-update-check:'+clientAddress,15);
    const release=await androidUpdates.latest();authorized(req);
    return json(res,200,release);
  }
  async function getAndroidUpdatesApk(req,res,clientAddress,p){
    rate('android-update-download:'+clientAddress,6);
    const asset=await androidUpdates.open(p.slice('/api/android-updates/apk/'.length));
    try{
      authorized(req);
      if(res.destroyed)return;
      res.writeHead(200,{'Content-Type':'application/vnd.android.package-archive','Content-Length':asset.release.size,'Content-Disposition':'attachment; filename="'+asset.release.name+'"'});
      try{await pipeline(asset.stream,res);}
      catch(error){if(error.code==='ERR_STREAM_PREMATURE_CLOSE'&&(res.destroyed||services.closed))return;throw error;}
    }finally{asset.stream.destroy();}
    return;
  }
  async function postAndroidFcmRegister(req,res,p,auth){
    LocalModePolicy.assertRoute(services.localMode,'POST',p);
    rate('android-fcm:'+auth.hash,60,60000);
    const input=await body(req,8192),currentAuth=authorized(req,true);assertWritable();
    const origin=new URL(req.headers.origin||`${proxy.context(req).secure?'https':'http'}://${req.headers.host}`).origin;
    return json(res,200,p.endsWith('/register')?androidFcm.register(currentAuth,input,origin):androidFcm.unregister(currentAuth,input));
  }
  async function getAndroidNotifications(res,u){
    LocalModePolicy.assertRoute(services.localMode,'GET','/api/android/notifications');
    const name=u.searchParams.get('name');
    return json(res,200,require('../android-notifications.cjs').read(db,u.searchParams.get('cursor'),Date.now(),{
      paired:Boolean(services.localMode&&services.options?.phoneProfile),
      preview:u.searchParams.get('preview')==='1',
      stack:u.searchParams.get('stack')==='1',
      name:name===null?undefined:name==='1',
    }));
  }
  async function getAndroidFcm(res,auth,u){
    LocalModePolicy.assertRoute(services.localMode,'GET','/api/android/fcm');
    return json(res,200,{...androidFcm.status(auth,u?.searchParams.get('installationId')),appSessionScope:androidSessionScope(auth.hash),csrfToken:auth.csrf});
  }
  return {
    getAndroidShellManifest,getAndroidUpdatesLatest,getAndroidUpdatesApk,postAndroidFcmRegister,
    getAndroidNotifications,getAndroidFcm,
  };
}
module.exports={create};
