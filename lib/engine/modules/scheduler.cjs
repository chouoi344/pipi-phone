// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('../../state.cjs');
module.exports={id:'scheduler',name:'定时提醒',description:'保存好友安排的未来事项，按统一时区触发。',settings:[
  {key:'maxJobs',label:'每位好友最多未完成提醒',type:'number',default:20,min:1,max:200,integer:true},
  {key:'minIntervalHours',label:'重复提醒最短间隔（小时）',type:'number',default:1,min:1,max:8760},
  {key:'lateGraceHours',label:'停机后允许补发（小时）',type:'number',default:1,min:0,max:24,step:0.1,advanced:true}
],hooks:{},tools:[],jobs:[{id:'reminders',run({getState,getMetadata,mutate,isBusy,initiate,now,onlineSince,maxConcurrentChats}){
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
  const burstCap=Math.max(1,Number(maxConcurrentChats)||4);
  let started=0;
  for(const job of automatic){
    if(started<burstCap&&initiate(job.roleId,{instruction:'[系统触发] 现在到了之前约定的时间：'+job.note+(job.promiseGenerated?'\n按你的人设自然告知对方；如果现在还不方便兑现，直接回复 [NO_ACTION] 即可。':''),kind:'reminder',jobId:job.id,allowNoAction:Boolean(job.promiseGenerated)})){
      started++;
    }else{
      mutate(s=>{const waiting=s.engine.jobs.find(j=>j.id===job.id);if(waiting?.status==='running'&&waiting.lastRunAt===job.lastRunAt)waiting.status='pending';});
    }
  }
}}],data:'scheduler',page:null};
