// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const AI=require('../providers.cjs');
const Models=require('../engine/models.cjs');
const LocalModePolicy=require('../local-mode-policy.cjs');
const DirectRelay=require('../direct-relay.cjs');
const S=require('../state.cjs');

function create(services){
  const {directRelay,json,localMode,readMeta}=services;

  async function postDirectHello(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/direct/hello');
    return json(res,200,directRelay.register(auth.hash,b));
  }

  async function getDirectTarget(res,enabled){
    LocalModePolicy.assertRoute(localMode,'GET','/api/direct/target');
    if(!enabled)return json(res,200,{eligible:false,reason:'server-default'});
    const state=readMeta();
    const ai=Models.migrate(state);
    if(!Models.hasReadyChatModel(state))S.fail('请先选择对话模型',422,'PROVIDER_UNCONFIGURED');
    let config;
    try{config=Models.resolve(state,'chat',{modelId:ai.assign.chat});}
    catch(error){
      if(error.code==='PROVIDER_UNCONFIGURED')S.fail('请先选择对话模型',422,'PROVIDER_UNCONFIGURED');
      throw error;
    }
    if(DirectRelay.isNativeChatSource(config)){
      return json(res,200,{eligible:false,reason:'native-protocol'});
    }
    const {url}=await AI.destination(config.baseUrl,'/models');
    return json(res,200,{
      eligible:true,
      url:url.href,
      headers:{Authorization:`Bearer ${config.key}`},
      sourceId:config.sourceId,
      modelId:config.id,
    });
  }

  async function postDirectAlive(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/direct/alive');
    directRelay.handleAlive(auth.hash,b?.id);
    res.writeHead(204);res.end();
  }

  async function postDirectResult(res,auth,b){
    LocalModePolicy.assertRoute(localMode,'POST','/api/direct/result');
    directRelay.handleResult(auth.hash,b);
    res.writeHead(204);res.end();
  }

  return {postDirectHello,getDirectTarget,postDirectAlive,postDirectResult};
}

module.exports={create};
