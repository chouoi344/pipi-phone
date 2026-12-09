// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
module.exports={
  id:'waiting',
  name:'消息防抖',
  isolated:true,
  description:'感知你是否还在打字，自动把连续发的消息合并后再一起回复。',
  legacySettings:[
    {key:'mode',label:'旧等待方式',type:'select',options:[{value:'cloud',label:'智能识别'},{value:'timer',label:'固定停顿'}]},
    {key:'sendThreshold',label:'旧完整度判定阈值',type:'number',min:0.1,max:0.99},
    {key:'incompleteWaitSeconds',label:'旧半句话等待（秒）',type:'number',min:1,max:300},
    {key:'decisionTimeoutSeconds',label:'旧云端判断超时时间（秒）',type:'number',min:1,max:30}
  ],
  settings:[
    {key:'enabled',label:'开启消息防抖与连发合并',type:'boolean',default:true},
    {key:'cancelOnNewMessage',label:'回复中途收到你的新消息时重新组织回答',type:'boolean',default:true},
    {key:'idleSeconds',label:'停顿缓冲（秒）',type:'number',default:2.5,min:0,max:20,step:0.5,hint:'从最近一条消息重新计时，期间有新消息就合并；安静后开始回复。',advanced:true},
    {key:'draftHoldSeconds',label:'输入框留字停手自动解锁（秒）',type:'number',default:3.5,min:0,max:60,step:0.5,hint:'框里打了字但停手没发，超过此秒数自动解锁回复前文，避免干等卡住。',advanced:true},
    {key:'maxWaitSeconds',label:'最长等待上限（秒）',type:'number',default:20,min:1,max:20,hint:'从这一轮第一条消息算起；到点直接回复已发内容。',advanced:true}
  ],
  hooks:{},
  tools:[],
  jobs:[],
  data:'waiting',
  page:null
};
