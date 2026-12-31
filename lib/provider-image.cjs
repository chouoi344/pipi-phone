// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const {preview}=require('../public/model-protocols.js');
const {fail}=require('./state.cjs');
const imageLimit=24*1024*1024,maxBytes=4*Math.ceil(imageLimit/3)+64*1024;
const invalid=message=>fail(message,502,'PROVIDER_RESPONSE');
function sizeToAspectRatio(size){
  const m=/^(\d+)x(\d+)$/.exec(String(size||''));
  if(!m)return '';
  const w=Number(m[1]),h=Number(m[2]);if(!w||!h)return '';
  const r=w/h;
  const presets=[['1:1',1],['3:4',3/4],['4:3',4/3],['9:16',9/16],['16:9',16/9],['2:3',2/3],['3:2',3/2]];
  let best='',diff=Infinity;
  for(const [label,val] of presets){const d=Math.abs(r-val);if(d<diff){diff=d;best=label;}}
  return diff<0.12?best:'';
}
function submission(c,prompt,refs,size,multipart){
  const template=c.sourceTemplate;
  const route=preview({kind:'image',template,protocol:c.sourceProtocol,model:c.model,baseUrl:c.baseUrl,imageProtocol:c.imageProtocol,edit:refs.length>0});
  const protocol=route.imageProtocol;
  const extra=Object.fromEntries(Object.entries(c.extraBody||{}).filter(([key])=>!['image','image[]','images','reference_images','mask'].includes(key)));
  const base={...extra,model:c.model};
  const ratio=sizeToAspectRatio(size);
  const options={maxBytes,acceptImageBinary:true,freshConnection:true};
  if(protocol==='gemini-native-image'){
    const imgCfg=ratio?{...(extra.generationConfig?.imageConfig||{}),aspectRatio:extra.generationConfig?.imageConfig?.aspectRatio||ratio}:extra.generationConfig?.imageConfig;
    options.body={...extra,contents:[{role:'user',parts:[{text:prompt},...refs.map(ref=>({inlineData:{mimeType:ref.mime,data:ref.buffer.toString('base64')}}))]}],
      generationConfig:{...extra.generationConfig,responseModalities:['IMAGE','TEXT'],...(imgCfg?{imageConfig:imgCfg}:{})}};
  }else if(protocol==='chat-image'){
    options.body={...base,stream:false,...(ratio&&extra.aspect_ratio===undefined?{aspect_ratio:ratio}:{}),messages:[{role:'user',content:refs.length?[{type:'text',text:prompt},...refs.map(r=>({type:'image_url',image_url:{url:r.dataUrl}}))]:prompt}]};
    if(template==='openrouter')options.body.modalities??=['image','text'];
  }else if(protocol==='async-task'&&template==='wanx'){
    if(refs.length)fail('当前万相文生图模板不支持参考图，请选用支持改图的协议',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
    options.headers={'X-DashScope-Async':'enable'};
    options.body={...base,input:{...extra.input,prompt},parameters:{...extra.parameters,n:1,...(size&&{size:size.replace('x','*')})}};
  }else{
    const gpt=/(?:^|\/)(?:gpt-image-|chatgpt-image-)/i.test(c.model);
    const omitFormat=gpt||extra.response_format===null;
    if(gpt)extra.quality??='high';
    if(refs.length&&c.editFormat!=='json'){
      if(c.editFormat==='single'&&refs.length!==1)fail('当前改图格式只接受一张参考图');
      Object.assign(options,multipart({model:c.model,prompt,size,includeResponseFormat:!omitFormat,responseFormatValue:extra.response_format||'b64_json',extraBody:extra,refs,single:c.editFormat==='single'}));
    }else{
      const body={response_format:'b64_json',...extra,model:c.model,prompt,n:1,...(size&&{size})};
      if(omitFormat)delete body.response_format;
      if(!size)delete body.size;
      if(refs.length)body.image=refs.length===1?refs[0].dataUrl:refs.map(r=>r.dataUrl);
      options.body=body;
    }
  }
  return {path:route.path,protocol,config:{...c,authProtocol:protocol==='gemini-native-image'?'gemini-native':'openai-compatible'},options};
}
function taskId(value){
  if(typeof value!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(value))invalid('图片任务编号无效');
  return value;
}
function task(data){
  return taskId(data?.output?.task_id??data?.task_id??data?.taskId??data?.data?.task_id??data?.data?.id??data?.id);
}
function validatePollLink(c,data,id){
  // A provider may return a URL for other clients. It never becomes our target.
  for(const field of [data,data.output,data.data]){
    const link=field?.poll_url??field?.pollUrl??field?.status_url??field?.statusUrl;
    if(link==null)continue;
    const expected=new URL(c.baseUrl.replace(/\/+$/,'')+'/tasks/'+id);
    if(typeof link!=='string'||![expected.href,expected.pathname].includes(link))invalid('图片服务返回的轮询地址不可信');
  }
}
async function poll(c,id,signal){
  const path='/tasks/'+taskId(id),provider=require('./providers.cjs');
  for(let attempt=0;;attempt++){
    checkAbort(signal);
    if(attempt)await require('node:timers/promises').setTimeout(Math.min(1000*attempt,5000),undefined,{signal});
    const data=await provider.request(c,path,{method:'GET',signal,maxBytes});
    provider.checkResponse(data,c.key);
    validatePollLink(c,data,id);
    const item=data.output??data.data??data;
    const status=String(item.task_status??item.status??data.status??'').toUpperCase();
    if(['SUCCEEDED','SUCCESS','COMPLETED','DONE','FINISHED'].includes(status))return data;
    if(!['PENDING','QUEUED','RUNNING','PROCESSING','IN_PROGRESS','SUBMITTED','WAITING'].includes(status))invalid('图片任务失败、已取消或状态未知');
  }
}
function fromText(text){
  if(typeof text!=='string')return;
  const link=/!\[[^\]\n]*\]\(\s*<?((?:https?:\/\/|data:image\/)[^)\s>]+)[^)]*\)/i.exec(text)?.[1]||
    /data:image\/[\w.+-]+;base64,[\w+/=-]+/i.exec(text)?.[0]||/^https?:\/\/[^\s<>]+$/i.exec(text.trim())?.[0];
  return link&&{url:link};
}
function media(data,protocol){
  if(Buffer.isBuffer(data?.binaryImage))return {buffer:data.binaryImage};
  const message=data?.choices?.[0]?.message;
  const candidates=data?.candidates?.[0]?.content?.parts;
  const output=data?.output??data?.data??data;
  const items=protocol==='gemini-native-image'?candidates:protocol==='chat-image'?
    [...(Array.isArray(message?.images)?message.images:[]),...(Array.isArray(message?.content)?message.content:[message?.content])]:
    [data?.data?.[0],data?.images?.[0],output?.results?.[0],output?.images?.[0],output?.result?.images?.[0],output?.result,output?.output?.[0],output?.image_url,output?.url];
  for(const item of Array.isArray(items)?items:[]){
    if(!item)continue;
    const inline=item.inlineData??item.inline_data;
    const b64=item.b64_json||item.b64||inline?.data||(item.type==='image'&&item.source?.data);
    if(typeof b64==='string'&&b64.trim())return {b64};
    const url=item.url||item.image_url?.url||item.image_url;
    if(typeof url==='string'&&url.trim())return {url:url.trim()};
    const parsed=fromText(typeof item==='string'?item:item.text);
    if(parsed)return parsed;
  }
  invalid('图片服务没有返回图片');
}
function decode(raw){
  let b64=raw.replace(/^data:image\/[^;]+;base64,/i,'').replace(/\s+/g,'').replace(/-/g,'+').replace(/_/g,'/');
  const rem=b64.length%4;
  if(!b64||rem===1)invalid('图片服务返回 Base64 无效');
  if(rem)b64+='='.repeat(4-rem);
  if(b64.length>4*Math.ceil(imageLimit/3))fail('图片服务返回图片超过24MB保存限制',502,'PROVIDER_RESPONSE_LIMIT');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(b64))invalid('图片服务返回 Base64 无效');
  const bytes=Buffer.from(b64,'base64');
  if(!bytes.length||bytes.toString('base64')!==b64)invalid('图片服务返回 Base64 无效');
  return bytes;
}
async function collect(c,record,{signal,dataDir,onImageInfo,checkpoint}){
  const store=require('./media-store.cjs');
  checkAbort(signal);
  if(record.taskId){
    const result=await poll(c,record.taskId,signal);
    record=media(result,'async-task');
  }
  let buffer=record.buffer;
  if(record.b64||/^data:image\//i.test(record.url))buffer=decode(record.b64||record.url);
  else if(record.url){
    await checkpoint?.({phase:'download',url:record.url});
    const file=await require('./provider-native.cjs').download(record.url,{signal,timeoutSeconds:c.timeoutSeconds,maxBytes:imageLimit});
    if(!/^(?:image\/(?:png|x-png|jpeg|jpg|pjpeg|webp|gif)|(?:application|binary)\/octet-stream)(?:;|$)/i.test(file.contentType))invalid('图片服务未返回图片');
    buffer=file.buffer;
  }
  if(!Buffer.isBuffer(buffer))invalid('图片服务没有返回图片');
  if(buffer.length>imageLimit)fail('图片服务返回图片超过24MB保存限制',502,'PROVIDER_RESPONSE_LIMIT');
  let mime=store.sniffImage(buffer);
  if(!mime)invalid('图片服务返回的图片内容与格式不符');
  const info=await store.imageInfo(buffer,{checkBlack:true});
  checkAbort(signal);
  if(mime==='png'&&buffer.length>512*1024){
    buffer=await require('./image-processor.cjs').optimizeGeneratedPhoto(buffer);
    checkAbort(signal);
    mime=store.sniffImage(buffer)||mime;
  }
  onImageInfo?.(info);
  let image;
  try{
    image=dataDir?store.saveImage(dataDir,buffer,{maxBytes:imageLimit}):require('./state.cjs').image('data:image/'+mime+';base64,'+buffer.toString('base64'),false);
  }catch(error){
    if(error.code!=='VALIDATION')throw error;
    invalid('图片服务返回的'+error.message);
  }
  await checkpoint?.({phase:'saved',image,...info});
  return image;
}
async function timed(c,signal,run){
  const timer=AbortSignal.timeout(Math.max(1,Math.ceil(c.timeoutSeconds*1000)));
  try{return await run(signal?AbortSignal.any([signal,timer]):timer);}
  catch(error){
    checkAbort(signal);
    if(timer.aborted)fail('模型服务请求超时，请稍后重试',504,'PROVIDER_TIMEOUT');
    throw error;
  }
}
module.exports={submission,task,validatePollLink,media,collect,timed};
