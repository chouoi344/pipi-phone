// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Wire formats only. Connections, address policy and credentials stay in providers.
const {randomUUID}=require('node:crypto');
const {fail}=require('./state.cjs');
const {audioPath}=require('../public/model-protocols.js');
const bad=message=>fail(message,502,'PROVIDER_RESPONSE');
const xml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
function customBody(extra,text,voice,model){
  const {path,fields={},...body}=extra;
  if(!fields||typeof fields!=='object'||Array.isArray(fields))fail('自定义语音 fields 须为对象');
  const used=new Set();
  for(const [name,value] of Object.entries({text,voice,model})){
    const key=fields[name]??name;
    if(typeof key!=='string'||!/^[a-zA-Z_][\w-]{0,63}$/.test(key)||Object.hasOwn(Object.prototype,key)||used.has(key))
      fail('自定义语音字段名称无效或重复');
    used.add(key);body[key]=value;
  }
  return body;
}
function encode(c,text){
  const {sourceTemplate:protocol,voice,model,extraBody:extra={}}=c;
  switch(protocol){
    case 'fish-audio':
      if(!/^[\x21-\x7e]{1,200}$/.test(model))fail('Fish Audio 模型名须为可用的 HTTP 标头值');
      return {headers:{model},body:{format:'mp3',...extra,text,reference_id:voice}};
    case 'volcengine-tts':{
      const appid=String(extra.app?.appid??extra.appid??'').trim();
      if(!appid)fail('请填写火山语音 app.appid',422,'PROVIDER_UNCONFIGURED');
      return {body:{app:{appid,token:c.key,cluster:extra.app?.cluster||extra.cluster||'volcano_tts'},
        user:{uid:'pipi',...extra.user},audio:{encoding:'mp3',...extra.audio,voice_type:voice},
        request:{...extra.request,reqid:randomUUID(),text,text_type:'plain',operation:'query'}}};
    }
    case 'gpt-sovits':
      return {body:{text_lang:'zh',prompt_lang:'zh',...extra,text,ref_audio_path:voice,media_type:'wav',streaming_mode:false}};
    case 'elevenlabs':
      return {body:{...extra,text,model_id:model}};
    case 'azure-tts':{
      const lang=extra.lang||voice.match(/^[a-z]{2,3}-[a-z]{2}(?=-)/i)?.[0]||'zh-CN';
      const ssml='<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="'+xml(lang)+'"><voice name="'+xml(voice)+'">'+xml(text)+'</voice></speak>';
      return {headers:{'X-Microsoft-OutputFormat':'audio-24khz-48kbitrate-mono-mp3','User-Agent':'PipiPhone'},
        body:Buffer.from(ssml),contentType:'application/ssml+xml'};
    }
    case 'custom-http':return {body:customBody(extra,text,voice,model)};
    default:fail('未支持的语音协议',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
  }
}
async function synthesize(c,text,{signal}={}){
  const protocol=c.sourceTemplate,provider=require('./providers.cjs'),native=require('./provider-native.cjs');
  let path;
  try{path=audioPath({kind:'tts',voiceProtocol:protocol,voice:c.voice,baseUrl:c.baseUrl,extraBody:c.extraBody});}
  catch(error){fail(error.message);}
  const response=await provider.request({...c,authProtocol:protocol},path,{...encode(c,text),signal,binary:true,maxBytes:['volcengine-tts','custom-http'].includes(protocol)?12*1024*1024:8*1024*1024});
  if(!Buffer.isBuffer(response?.buffer))bad('语音服务返回内容无效');
  if(!/^\s*\{/.test(response.buffer.subarray(0,128).toString()))return native.audioData(response);
  let json;
  try{json=JSON.parse(response.buffer.toString().replace(/^\uFEFF/,''));}catch{bad('语音服务返回 JSON 无效');}
  if(protocol==='volcengine-tts'){
    if(String(json.code)!=='3000'||json.error)bad('火山语音合成失败，请检查应用、音色和额度');
  }else{
    provider.checkResponse(json,c.key);
    if(protocol!=='custom-http')bad('语音服务未返回二进制音频');
    const url=json.audio_url??json.url??json.data?.url??json.data?.audio_url??json.data?.audio?.url??json.audio?.url;
    if(url!=null)return native.audioData(await native.download(url,{signal,timeoutSeconds:c.timeoutSeconds}));
  }
  const raw=json.audio_base64??json.base64??json.data?.audio_base64??json.data?.base64??json.data?.audio?.data??json.data?.audio??json.audio?.data??json.audio??json.data;
  if(typeof raw!=='string')bad('语音服务没有返回音频');
  if(protocol==='custom-http'&&/^https?:\/\//i.test(raw))return native.audioData(await native.download(raw,{signal,timeoutSeconds:c.timeoutSeconds}));
  const encoded=raw.replace(/^data:audio\/[\w+-]+;base64,/i,'');
  const buffer=Buffer.from(encoded,'base64');
  if(!encoded||buffer.toString('base64')!==encoded)bad('语音 Base64 无效');
  return native.audioData({buffer,contentType:'application/octet-stream'});
}
module.exports={synthesize};
