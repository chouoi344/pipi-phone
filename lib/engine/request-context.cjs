// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../state.cjs'),History=require('./summary-history.cjs');
const {createHash}=require('node:crypto');

function forgetVersion(state,id){return state.engine?.data?.memory?.forgetRevisions?.[id]||0;}
function bookVersion(state,id){
  const books=require('./worldbook.cjs');
  return createHash('sha256').update(JSON.stringify([state.settings.worldbook,books.activeBooksForRole(state,id)])).digest('hex');
}

// Capture the versions belonging to the actual projection. The same checks run
// immediately before transport (including retries) and before deferred writes.
function capture(state,roleId,{worldbook=false}={}){
  const stamp={history:History.revision(state,roleId),forget:forgetVersion(state,roleId)};
  if(worldbook)stamp.books=bookVersion(state,roleId);
  function conversation(latest){
    if(History.revision(latest,roleId)!==stamp.history)S.fail('聊天记录已变更，请重新发送。',409,'CHAT_HISTORY_CHANGED');
    if(forgetVersion(latest,roleId)!==stamp.forget)S.fail('共同记忆已变更，请重新发送。',409,'MEMORY_CHANGED');
  }
  const changed=latest=>worldbook&&stamp.books!==bookVersion(latest,roleId);
  function check(latest){
    conversation(latest);
    if(changed(latest))S.fail('世界书已变更，请重新发送',409,'WORLDBOOK_CHANGED');
  }
  return {stamp,conversation,changed,check};
}
module.exports={capture,forgetVersion,bookVersion};
