'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Core=require('../lib/engine/schedule-core.cjs'),Schedule=require('../lib/engine/modules/schedule.cjs'),Data=require('../lib/engine/schedule-data.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
test('四种作息都保留角色故事背景，同时保留朋友活动和否定句',()=>{
 for(const profile of Object.keys(Core.SLEEP_PROFILES)){
  for(const text of ['今晚来我家','去你家','同居很开心','夜间线下见面','给你打电话','和你见面'])assert.equal(Core.containsForbidden(text,[],profile),false,profile+':'+text);
  for(const text of ['和朋友一起吃饭','不去见面'])assert.equal(Core.containsForbidden(text,[],profile),false,text);
 }
});
test('生活档案四种风格都带指定的线上互动规则',async()=>{
 const s=sampleState(),id=s.roles[0].id;let prompt;
 for(const sleepProfile of Object.keys(Core.SLEEP_PROFILES)){
  Schedule.saveSettings(s,id,{sleepProfile});
  await Schedule.generateProfile(s,{roleId:id,mutate:fn=>fn(s),modelApi:{call:async(_s,r)=>{prompt=r.messages[0].content;return {message:{content:JSON.stringify(Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,'自由生活'])))}};}}});
  assert.match(prompt,/通过手机线上交流.*居住地点.*按角色设定.*不得.*现实操作/);
  assert.doesNotMatch(prompt,/同居和线下活动/);
 }
});
