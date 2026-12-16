// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../../state.cjs');
module.exports={id:'scheduler',name:'定时提醒',description:'保存好友安排的未来事项，按统一时区触发。',settings:[
  {key:'maxJobs',label:'每位好友最多未完成提醒',type:'number',default:20,min:1,max:200,integer:true},
  {key:'minIntervalHours',label:'重复提醒最短间隔（小时）',type:'number',default:1,min:1,max:8760},
  {key:'lateGraceHours',label:'停机后允许补发（小时）',type:'number',default:1,min:0,max:24,step:0.1,advanced:true}
],hooks:{},tools:[],jobs:[{id:'reminders',run({getState,getMetadata,mutate,isBusy,initiate,now,onlineSince}){
  const J=require('../scheduler.cjs'),state=(getMetadata||getState)();
  if(!state.engine.jobs.some(job=>job.status==='pending'&&job.nextAt<=now))return;
  const available=job=>job.userRequested||!isBusy(job.roleId);
  const changes=J.planDue(state,now,available,onlineSince);
  if(!changes.length)return;
  const automatic=mutate(s=>{
    const queued=[];
    for(const job of J.claimDue(s,changes)){
      if(!job.userRequested){queued.push(job);continue;}
      const role=S.role(s,job.roleId);
      S.message(s,role,'assistant',job.note,'text',{createdAt:now});
      role.lastActiveAt=now;
      require('../../state/messages.cjs').incrementUnread(role);
      J.finish(s,job.id,{now});
    }
    return queued;
  },{messages:{append:true}}).value;
  for(const job of automatic)if(!initiate(job.roleId,{instruction:'现在到了约定时间，完成这件事：'+job.note+(job.promiseGenerated?'\n本轮只实质告知约定事项和真实结果，不发泛泛问候；尚不能兑现时只回复 [NO_ACTION]，不要假装已经完成。':''),kind:'reminder',jobId:job.id,allowNoAction:Boolean(job.promiseGenerated)}))mutate(s=>{const waiting=s.engine.jobs.find(j=>j.id===job.id);if(waiting?.status==='running'&&waiting.lastRunAt===job.lastRunAt)waiting.status='pending';});
}}],data:'scheduler',page:null};
