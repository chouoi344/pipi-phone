'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Schedule=require('../lib/engine/modules/schedule.cjs'),Data=require('../lib/engine/schedule-data.cjs'),{sampleState}=require('../scripts/sample-data.cjs');
const at=Date.now();
function fixture(){const s=sampleState();s.settings.timezone='UTC';s.settings.modules.schedule={...s.settings.modules.schedule,enabled:true,chatChangeEnabled:true};const roleId=s.roles[0].id;Schedule.saveForRole(s,roleId,{slots:[{start:'00:00',end:'23:59',activity:'日常活动'}]},at);Data.data(s).promises[roleId]=[{id:'missed-1',content:'昨天的约定',type:'do',status:'missed',note:'当时临时有事',createdAt:at-86400000}];return {s,roleId};}
async function judge(s,roleId,replyText,update){let userPrompt='';await Schedule.applyScheduleChange({getState:()=>s,mutate:fn=>fn(s),roleId,reason:'普通聊天',fromChat:true,replyText,now:()=>at,modelApi:{call:async(_state,{messages})=>{userPrompt=messages[1].content;return {message:{content:JSON.stringify({promiseUpdates:[update]})}};}}});return userPrompt;}
test('missed promise is shown once and only explained with an exact sentence from role reply',async()=>{
 const {s,roleId}=fixture(),reply='抱歉。昨天我临时有事，没能赴约。',item=Data.data(s).promises[roleId][0];
 const prompt=await judge(s,roleId,reply,{id:item.id,status:'explained',note:'昨天我临时有事，没能赴约。'});
 assert.match(prompt,/昨天的约定/);assert.equal(item.status,'missed');assert.equal(item.note,'已解释：昨天我临时有事，没能赴约。');
 const nextPrompt=await judge(s,roleId,'继续聊今天的安排',{id:item.id,status:'explained',note:'昨天我临时有事，没能赴约。'});assert.doesNotMatch(nextPrompt,/昨天的约定/);assert.equal(item.note,'已解释：昨天我临时有事，没能赴约。');
});
test('missed promise explanation not present verbatim in reply is ignored',async()=>{
 const {s,roleId}=fixture(),item=Data.data(s).promises[roleId][0];
 await judge(s,roleId,'我最近很忙。',{id:item.id,status:'explained',note:'昨天我临时有事，没能赴约。'});
 assert.equal(item.status,'missed');assert.equal(item.note,'当时临时有事');
});

test('未解释的失约不会让普通寒暄反复请求判断，角色实际解释后仍可核对',async t=>{
 const {s,roleId}=fixture();s.messages=[{roleId,sender:'user',status:'sent',createdAt:Date.now(),content:'你好'}];s.settings.ai.sources=[{id:'fixture',name:'fixture',baseUrl:'https://fixture.invalid/v1',key:'fixture-key',builtin:false}];s.settings.ai.models=[{id:'fixture-model',sourceId:'fixture',model:'fixture',kind:'chat',capabilities:['text'],maxContextTokens:128000}];s.settings.ai.assign.chat='fixture-model';let judged=0;t.mock.method(global,'setTimeout',(fn)=>{queueMicrotask(fn);return {unref(){}};});
 const getState=()=>s;
 const deliver=async text=>{
  Schedule.hooks.afterDeliver({kind:'chat',text,roleId,getState,now:()=>at,mutate:fn=>fn(s),runBackground:async work=>work({}),modelApi:{call:async()=>{judged++;return {message:{content:'{}'}};}}});
  await new Promise(resolve=>setImmediate(resolve));
 };
 await deliver('我今天还不错。');await deliver('早呀。');assert.equal(judged,0);
 await deliver('昨天临时有事，没能赴约。');await Schedule.close(getState);assert.equal(judged,1);
});
