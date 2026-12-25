// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Actions=require('../../lib/engine/actions.cjs');

// Exercise the same explicit choice the role makes in a chat, including
// permission checks, the selected service and text fallback on failure.
module.exports=async function sendVoice(state,role,{text,emotion,...options}){
  const result=await Actions.execute('send_voice',{text,...(emotion&&{emotion})},{
    ...options,roleId:role.id,getState:()=>state,mutate:fn=>({value:fn(state)})
  });
  return state.messages.find(m=>m.id===result.messageId);
};
