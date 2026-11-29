// SPDX-License-Identifier: MIT
'use strict';
// Run: node tests/headless-ui-clear043.cjs --out=<isolated-artifacts>
module.exports=async function clear043(t){
 const {assert,evaluate,wait,click,capture,check,command,delay,metrics}=t;
 await check('clear043 confirmed conversation clear preserves role memory and unrelated messages through reload',async()=>{
  let id;
  try{
   await evaluate("Pipi.act('role.save',{name:'CLEAR043 disposable fixture',prompt:'No provider calls'})");
   id=await evaluate("Pipi.getState().roles.find(r=>r.name==='CLEAR043 disposable fixture').id");
   await evaluate('(async()=>{const b=await Pipi.api("/api/backup");b.state.messages.push({id:"clear043-message",roleId:'+JSON.stringify(id)+',sender:"assistant",type:"text",content:"CLEAR043 visible sentinel",status:"sent",createdAt:Date.now()});const r=await Pipi.api("/api/restore",{backup:b,confirm:true});Pipi.setState(r.state);await Pipi.act("memory.save",{roleId:'+JSON.stringify(id)+',content:"CLEAR043 memory must survive"});})()');
   const snapshot = () => evaluate(`(async()=>{const {state}=await Pipi.api("/api/backup");const roleId=${JSON.stringify(id)};return {role:state.roles.find(r=>r.id===roleId),memory:state.memories.filter(r=>r.roleId===roleId),unrelated:state.messages.filter(r=>r.roleId!==roleId),target:state.messages.filter(r=>r.roleId===roleId).length};})()`);
   const before=await snapshot();assert.equal(before.target,1);
   assert.ok(before.memory.length>0);await click('[data-nav=chats]');await click('[data-open-chat="'+id+'"]');await wait('document.querySelector("#chat-messages").textContent.includes("CLEAR043 visible sentinel")');await click('[data-action=chat-details]');await click('[data-action=clear-conversation]');await wait('!!document.querySelector("#alert-confirm")');await capture('clear043-before-confirm');await click('#alert-confirm');await wait('!Pipi.getState().messages.some(m=>m.roleId==='+JSON.stringify(id)+')');await wait('!document.querySelector("#alert-confirm")');
   const expected={...before,target:0};assert.deepEqual(await snapshot(),expected);
   await command('Page.reload');await wait('performance.getEntriesByType("navigation")[0].type==="reload" && !!window.Pipi?.getState()?.roles?.length');await evaluate('Pipi.showView("chats")');await wait('!!document.querySelector(".bottom-tabs")');assert.deepEqual(await snapshot(),expected);assert.equal(await evaluate('Pipi.getState().messages.filter(m=>m.roleId==='+JSON.stringify(id)+').length'),0);await click('[data-nav=chats]');await click('[data-open-chat="'+id+'"]');assert.equal(await evaluate('document.querySelectorAll("[data-bubble]").length'),0);await capture('clear043-after-reload');metrics.push({kind:'clear043-confirm',actualVisibleConfirmation:true,messagesAfter:0,roleExactRetained:true,memoryExactRetained:true,unrelatedMessagesExactRetained:true,reload:true});
  }catch(error){await capture('clear043-failure').catch(()=>{});throw error;}finally{if(id)await evaluate('Pipi.act("role.delete",{id:'+JSON.stringify(id)+'})');}
 });
};
