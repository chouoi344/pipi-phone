// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const Models=require('./models.cjs');
const AI=require('../providers.cjs');
const groups={
  pipi:{label:'对话模型'},
  'pipi-voice':{label:'语音模型',matches:name=>/^(?:breeze-tts(?:-|$)|speech-2\.8-hd)/i.test(name)},
  'pipi-image':{label:'GPT画图模型',matches:name=>/^(?:gpt-image-|chatgpt-image-)/i.test(name)},
  'pipi-auxiliary':{label:'辅助模型',matches:name=>/^(?:mimo-v2\.5-asr|qwen3\.8-omni-flash|jev-latest)$|(?:^|\/)Qwen3-VL-(?:Embedding|Reranker)(?:-|$)/i.test(name)}
};
async function probeStation(sources,{request=(...args)=>require('../providers.cjs').request(...args),timeoutMs=6000,onChatList,onList,signal}={}){
  checkAbort(signal);
  const settled=await Promise.allSettled(sources.map(async source=>{
    const group=groups[source.id],base={id:source.id,label:group.label},controller=new AbortController();
    let timer;
    try{
      const active=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
      const timedOut=new Promise((_,reject)=>{
        active.addEventListener('abort',()=>reject(active.reason),{once:true});
        timer=setTimeout(()=>{
          const error=Object.assign(new Error('分组验证超时'),{code:'STATION_PROBE_TIMEOUT'});
          controller.abort(error);
        },timeoutMs);
      });
      const list=await Promise.race([Models.directory({...source,sourceTemplate:source.template,timeoutSeconds:timeoutMs/1000},
        active,{request,maxBytes:1024*1024}),timedOut]);
      checkAbort(signal);
      if(source.id==='pipi'){
        if(!list.length)return {...base,status:'error',code:'EMPTY_LIST',message:'对话模型列表为空，请确认密钥分组和可用额度，再重试。'};
        const choices=await Models.describeList(list,{kind:'chat',url:source.baseUrl,builtin:source,template:source.template,fetchImpl:null});
        if(!choices.length)return {...base,status:'error',code:'WRONG_GROUP',message:'未找到可用的聊天型号，请换用「对话模型」分组的密钥再重试。'};
        onChatList?.(choices);
        return {...base,status:'ok',code:'VERIFIED',message:'分组验证通过'};
      }
      onList?.(source.id,list);
      base.purposes=Models.stationPurposes(source,list);
      if(!base.purposes.some(row=>row.model)&&!list.some(item=>group.matches(Models.directoryId(item)||'')))return {
        ...base,status:'error',code:'WRONG_GROUP',message:`这把密钥没有「${group.label}」的模型。请到 choupi.tech 复制这个分组的密钥。`
      };
      return {...base,status:'ok',code:'VERIFIED',message:'分组验证通过'};
    }catch(error){
      checkAbort(signal);
      if(source.id!=='pipi')base.purposes=Models.stationPurposes(source);
      const status=error.upstreamStatus??error.status;
      if(error.upstreamStatus||status===401||status===403){
        const reason=AI.friendlyUpstreamReason(error.upstreamStatus?error:{code:error.code,upstreamStatus:status},source.key);
        const denied=status===401||status===403;
        return {...base,status:denied?'error':'warning',code:denied?(status===401?'INVALID_KEY':'GROUP_FORBIDDEN'):'UNVERIFIED',
          message:group.label+'分组 · '+reason};
      }
      const reason=error.code==='STATION_PROBE_TIMEOUT'||error.code==='PROVIDER_TIMEOUT'||error.name==='TimeoutError'?'获取模型列表超时，请稍后重试':
        error.code==='PROVIDER_NETWORK'&&error.networkDetail?.phase==='dns'?'无法解析模型服务地址，请检查域名或网络':
        /^PROVIDER_/.test(error.code||'')?AI.friendlyUpstreamReason(error,source.key):'无法连接中转站，请检查网络或稍后重试';
      return {...base,status:'warning',code:'UNVERIFIED',message:group.label+'分组 · '+reason};
    }finally{clearTimeout(timer);}
  }));
  return settled.map(result=>{
    if(result.status==='rejected')throw result.reason;
    return result.value;
  });
}
module.exports={probeStation};
