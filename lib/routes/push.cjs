// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const LocalModePolicy=require('../local-mode-policy.cjs');

function create(services){
  const {json,localMode,rate,webPush}=services;
  async function getPushVapid(res,auth,deviceId){
    LocalModePolicy.assertRoute(localMode,'GET','/api/push/vapid');
    return json(res,200,{publicKey:webPush.getPublicKey(),
      ...(deviceId?{subscribed:webPush.hasSubscription(auth,deviceId)}:{})});
  }
  async function postPushSubscribe(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/push/subscribe');
    return json(res,200,await webPush.subscribe(auth,b));
  }
  async function postPushUnsubscribe(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/push/unsubscribe');
    return json(res,200,webPush.unsubscribe(auth,b));
  }
  async function postPushTest(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/push/test');
    if(rate)rate('push-test:'+auth.hash,10,60000);
    return json(res,200,await webPush.sendTest(auth,b));
  }
  return {getPushVapid,postPushSubscribe,postPushUnsubscribe,postPushTest};
}

module.exports={create};
