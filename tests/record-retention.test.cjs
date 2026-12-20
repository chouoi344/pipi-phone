'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),U=require('../lib/engine/usage.cjs'),Aut=require('../lib/engine/autonomy.cjs');
const now=Date.now(),day=86400000;
test('usage keeps newest 20000 details and all cumulative totals',()=>{
 const rows=Array.from({length:20000},(_,i)=>({at:now-20000+i,modelId:'m',inputTokens:1,outputTokens:2,success:true}));
 const s={engine:{usage:rows}};U.ensure(s);U.record(s,{at:now,modelId:'m',inputTokens:4,outputTokens:5,success:true},now);
 assert.equal(s.engine.usage.length,20000);assert.equal(s.engine.usage[0].at,now-19999);
 assert.equal(s.engine.usageTotals.summary.count,20001);assert.equal(s.engine.usageTotals.summary.totalTokens,60009);
 assert.equal(s.engine.usageTotals.models[0].totalTokens,60009);
});
test('status writes succeed with 10000 old history items and retain latest 2000',()=>{
 const s=S.initial();s.statusHistory=Array.from({length:10000},(_,i)=>({id:'old-'+i,preset:'happy',description:'',startedAt:now-20000+i,expiresAt:now+day,endedAt:now-10000+i}));
 s.profile.status={preset:'happy',description:'today',startedAt:now,expiresAt:now+day};
 S.apply(s,'status.end',{startedAt:now});assert.equal(s.statusHistory.length,2000);assert.equal(s.statusHistory.at(-1).description,'today');assert.equal(s.statusHistory[0].id,'old-8001');
});
test('moment notification recompute retains newest 2000 and existing read state',()=>{
 const s=S.initial();S.apply(s,'role.save',{name:'test'});const roleId=s.roles[0].id;
 s.moments=Array.from({length:2001},(_,i)=>({id:'m'+i,authorId:roleId,content:'hello',images:[],visibility:'all',comments:[],likes:[],mentions:['me'],createdAt:now-i}));
 s.momentNotifications=[{id:'mention:m0:'+roleId,createdAt:now,read:true}];S.apply(s,'profile.save',{name:'me'});
 assert.equal(s.momentNotifications.length,2000);assert.ok(!s.momentNotifications.some(n=>n.momentId==='m2000'));assert.equal(s.momentNotifications.find(n=>n.momentId==='m0').read,true);
});
test('legacy autonomy history retains recent 30 days and newest 2000 on loading',()=>{
 const s=S.initial(),data=Aut.ensure(s);data.history=[{at:now-31*day},...Array.from({length:2001},(_,i)=>({at:now-i}))];
 S.apply(s,'profile.save',{name:'me'});assert.equal(data.history.length,2000);assert.equal(Math.min(...data.history.map(x=>x.at)),now-1999);
 data.history=[{at:now-30*day-1},{at:now-30*day},{at:now}];Aut.pruneHistory(s,now);assert.deepEqual(data.history.map(x=>x.at),[now-30*day,now]);
});
