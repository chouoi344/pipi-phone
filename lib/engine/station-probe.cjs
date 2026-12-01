// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {CHAT_PRESETS}=require('./builtin-source.cjs');
const groups={
  pipi:{label:'Gemini按次调用',matches:name=>Object.hasOwn(CHAT_PRESETS,name)||/^gemini-/i.test(name)},
  'pipi-voice':{label:'语音模型',matches:name=>/^(?:breeze-tts(?:-|$)|speech-2\.8-hd)/i.test(name)},
  'pipi-image':{label:'GPT画图模型',matches:name=>/^(?:gpt-image-|chatgpt-image-)/i.test(name)},
  'pipi-auxiliary':{label:'辅助模型',matches:name=>/^(?:mimo-v2\.5-asr|qwen3\.8-omni-flash|jev-latest)$|(?:^|\/)Qwen3-VL-(?:Embedding|Reranker)(?:-|$)/i.test(name)}
};
async function probeStation(sources,{request=(...args)=>require('../providers.cjs').request(...args),timeoutMs=6000}={}){
  const settled=await Promise.allSettled(sources.map(async source=>{
    const group=groups[source.id],base={id:source.id,label:group.label},controller=new AbortController();
    let timer;
    try{
      const timedOut=new Promise((_,reject)=>{timer=setTimeout(()=>{
        const error=Object.assign(new Error('分组验证超时'),{code:'STATION_PROBE_TIMEOUT'});
        controller.abort(error);reject(error);
      },timeoutMs);});
      const data=await Promise.race([request({...source,sourceTemplate:source.template,timeoutSeconds:timeoutMs/1000},'/models',{
        method:'GET',signal:controller.signal,timeoutSeconds:timeoutMs/1000,maxBytes:1024*1024
      }),timedOut]);
      const list=Array.isArray(data?.data)?data.data:Array.isArray(data?.models)?data.models:null;
      if(!list)return {...base,status:'warning',code:'UNVERIFIED',message:'中转站暂时没有返回模型列表，可以稍后重试或仍要保存。'};
      if(!list.some(item=>group.matches(typeof item==='string'?item:String(item?.id||item?.model||''))))return {
        ...base,status:'error',code:'WRONG_GROUP',message:`这把密钥没有「${group.label}」的模型。请到 choupi.tech 复制这个分组的密钥。`
      };
      return {...base,status:'ok',code:'VERIFIED',message:'分组验证通过'};
    }catch(error){
      const status=error.upstreamStatus??error.status;
      if(status===401||status===403)return {...base,status:'error',code:status===401?'INVALID_KEY':'GROUP_FORBIDDEN',message:status===401
        ?`密钥无效或已失效，请重新复制「${group.label}」分组的密钥。`
        :`这把密钥没有访问权限，请确认它属于「${group.label}」分组。`};
      return {...base,status:'warning',code:'UNVERIFIED',message:'中转站暂时无法验证这组密钥，可以稍后重试或仍要保存。'};
    }finally{clearTimeout(timer);}
  }));
  return settled.map(result=>{
    if(result.status==='rejected')throw result.reason;
    return result.value;
  });
}
module.exports={probeStation};
