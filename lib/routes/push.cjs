// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const LocalModePolicy=require('../local-mode-policy.cjs');

function create(services){
  const {json,localMode,webPush}=services;
  async function getPushVapid(res){
    LocalModePolicy.assertRoute(localMode,'GET','/api/push/vapid');
    return json(res,200,{publicKey:webPush.getPublicKey()});
  }
  async function postPushSubscribe(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/push/subscribe');
    return json(res,200,await webPush.subscribe(auth,b));
  }
  async function postPushUnsubscribe(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/push/unsubscribe');
    return json(res,200,webPush.unsubscribe(auth,b));
  }
  return {getPushVapid,postPushSubscribe,postPushUnsubscribe};
}

module.exports={create};
