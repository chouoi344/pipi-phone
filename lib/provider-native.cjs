// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const logger=require('./log.cjs').forModule('provider-native');
const crypto=require('node:crypto');
const {audioPath,httpVoices}=require('../public/model-protocols.js');
const {fail,audio}=require('./state.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const MediaStore=require('./media-store.cjs');
const sharedSynthesis=require('./synthesis-queue.cjs').createSynthesisQueue(2);
async function request(c,...args){
  const providers=require('./providers.cjs'),data=await providers.request(c,...args);
  providers.checkResponse(data,c.key);
  return data;
}

function isBreezeProtocol(c){
  return c?.sourceTemplate==='breezeblue'||(c?.sourceTemplate==='pipi'&&/^breeze-tts/i.test(c?.model||''));
}

function requiresVoice(c){return isBreezeProtocol(c)||['minimax','qwen',...httpVoices].includes(c.sourceTemplate);}

function isBreeze2(c){return isBreezeProtocol(c)&&/^breeze-tts-2(?:$|[-_])/i.test(String(c?.model||''));}
const supportsVoiceTags=isBreeze2;

function supportsMiniControls(c){
  return c?.sourceTemplate==='minimax'&&/^speech-2\.8-(?:hd|turbo)(?:-preview)?$/.test(c.model);
}

function emotionBody(c,emotion){
  const extra=c.extraBody||{};
  emotion=String(emotion??'').trim();
  if(!emotion)return {};
  // This object is merged over extraBody. A configured direction wins verbatim,
  // including when a tool call or the emotional mode suggested another one.
  const fixed=value=>typeof value==='string'&&value.trim();
  // Breeze 2 takes a complete direction, separate from the spoken line.
  if(isBreeze2(c))return {instructions:fixed(extra.instructions)?extra.instructions:emotion};
  const style='用'+emotion+'的语气自然朗读。';
  // Only models with documented instruction control receive an instruction field.
  if(/^gpt-4o-mini-tts(?:-\d{4}-\d{2}-\d{2})?$/.test(c.model))return {instructions:fixed(extra.instructions)?extra.instructions:style};
  if(c.sourceTemplate==='qwen'&&/^qwen3-tts-instruct-flash(?:-\d{4}-\d{2}-\d{2})?$/.test(c.model))return {input:{...extra.input,instructions:fixed(extra.input?.instructions)?extra.input.instructions:style}};
  if(c.sourceTemplate!=='minimax'||!/^speech-(?:0[12]|2\.[568])-(?:hd|turbo)(?:-preview)?$/.test(c.model))return {};
  if(fixed(extra.voice_setting?.emotion))return {voice_setting:{...extra.voice_setting}};
  const aliases={委屈:'sad',轻声:'calm',小声:'calm',开心:'happy',高兴:'happy',excited:'happy',cheerful:'happy',难过:'sad',悲伤:'sad',生气:'angry',愤怒:'angry',害怕:'fearful',恐惧:'fearful',厌恶:'disgusted',惊讶:'surprised',平静:'calm',温柔:'calm',gentle:'calm',neutral:'calm',耳语:'whisper',低语:'whisper'};
  let value=aliases[emotion]||emotion;
  if(['fluent','whisper'].includes(value)){if(!/^speech-2\.6-/.test(c.model))return {};}
  else if(!['happy','sad','angry','fearful','disgusted','surprised','calm'].includes(value))return {};
  if(value==='calm'&&/^speech-2\.5-/.test(c.model))value='neutral';
  return {voice_setting:{...extra.voice_setting,emotion:value}};
}

// Download through the same DNS pinning, address checks, limits and redirect refusal.
// Never forward a provider key to a generated media URL.
async function download(url,{signal,timeoutSeconds,maxBytes=8*1024*1024}={}){
  if(typeof url!=='string'||!/^https?:\/\//i.test(url))fail('模型返回媒体地址无效',502,'PROVIDER_RESPONSE');
  let lastError;
  for(let attempt=0;attempt<2;attempt++){
    checkAbort(signal);
    try{
      return await request({baseUrl:url,timeoutSeconds},'',{method:'GET',binary:true,anonymous:true,signal,maxBytes,freshConnection:attempt>0});
    }catch(error){
      lastError=error;
      const retryable=error?.name!=='AbortError'&&!signal?.aborted&&(error?.code==='PROVIDER_NETWORK'||error?.upstreamStatus===429||(error?.upstreamStatus>=500&&error?.upstreamStatus<=599));
      if(!retryable||attempt>=1){
        // Never propagate a signed URL echoed in an upstream failure body.
        if(error.upstreamStatus>=400)throw Object.assign(new Error('媒体下载失败（HTTP '+error.upstreamStatus+'）'),{code:error.code,status:502,upstreamStatus:error.upstreamStatus});
        throw error;
      }
      await delay(500,undefined,{signal});
    }
  }
  throw lastError;
}

function isMp3Buffer(b){
  if(!Buffer.isBuffer(b)||b.length<4)return false;
  let offset=0;
  if(b.toString('ascii',0,3)==='ID3'){
    if(b.length<10||![2,3,4].includes(b[3])||[...b.subarray(6,10)].some(v=>v&128))return false;
    offset=10+(((b[6]&127)<<21)|((b[7]&127)<<14)|((b[8]&127)<<7)|(b[9]&127));
    if(b[3]===4&&(b[5]&16))offset+=10;
  }
  if(b.length<offset+4)return false;
  const [first,second,third]=b.subarray(offset,offset+3),version=(second>>3)&3,bitrate=third>>4,rate=(third>>2)&3;
  if(first!==255||(second&224)!==224||version===1||((second>>1)&3)!==1||bitrate===0||bitrate===15||rate===3)return false;
  const rates=version===3?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
  const sample=[44100,48000,32000][rate]/{3:1,2:2,0:4}[version];
  const size=Math.floor((version===3?144000:72000)*rates[bitrate]/sample)+((third>>1)&1);
  return b.length>=offset+size;
}

function audioData(data,{demoModel=false}={}){
  const rawMime=String(data?.contentType||'').split(';')[0].trim().toLowerCase();
  const b=data?.buffer;
  if(!Buffer.isBuffer(b)||!b.length)fail('朗读服务未返回支持的音频',502,'PROVIDER_RESPONSE');
  if(b.length>8*1024*1024)fail('朗读音频超过 8 MB',502,'PROVIDER_RESPONSE_LIMIT');
  let mime=rawMime;
  if(['application/octet-stream','binary/octet-stream',''].includes(rawMime)){
    if(isMp3Buffer(b))mime='audio/mpeg';
    else if(b.toString('latin1',0,4)==='RIFF')mime='audio/wav';
    else if(b.toString('latin1',0,4)==='OggS')mime='audio/ogg';
    else if(b.length>=4&&b.readUInt32BE(0)===0x1a45dfa3)mime='audio/webm';
    else if(b.toString('latin1',4,8)==='ftyp')mime='audio/mp4';
  }
  if(!['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/ogg','audio/webm','audio/mp4'].includes(mime))fail('朗读服务未返回支持的音频',502,'PROVIDER_RESPONSE');
  const valid=demoModel?b[0]!==123&&b[0]!==91:['audio/mpeg','audio/mp3'].includes(mime)?isMp3Buffer(b):['audio/wav','audio/x-wav'].includes(mime)?b.length>=44&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WAVE':mime==='audio/ogg'?b.length>=27&&b.toString('ascii',0,4)==='OggS':mime==='audio/webm'?b.length>=4&&b.readUInt32BE(0)===0x1a45dfa3:b.length>=12&&b.toString('ascii',4,8)==='ftyp';
  if(!valid)fail('朗读服务返回的音频内容与格式不符',502,'PROVIDER_RESPONSE');
  return audio(`data:${mime};base64,${b.toString('base64')}`);
}

function estimateAudioDurationMs(audioDataUrl,text='',{dataDir}={}){
  if(MediaStore.isAudioMediaUrl(audioDataUrl)){
    audioDataUrl=MediaStore.toAudioDataUrl(dataDir,audioDataUrl);
    if(!audioDataUrl)fail('语音原文件无法读取，请重新发送或上传',422,'AUDIO_UNAVAILABLE');
  }
  const fallback=Math.max(1000,Math.min(600000,[...String(text||'')].length*250));
  const m=typeof audioDataUrl==='string'&&audioDataUrl.match(/^data:audio\/([^;]+);base64,(.+)$/);
  if(!m)return fallback;
  try{
    const bytes=Buffer.from(m[2],'base64');
    let ms=0;
    if(bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WAVE'){
      let rate=0,size=0;
      for(let pos=12;pos+8<=bytes.length;){
        const kind=bytes.toString('ascii',pos,pos+4),length=bytes.readUInt32LE(pos+4);
        if(kind==='fmt '&&length>=16)rate=bytes.readUInt32LE(pos+16);
        if(kind==='data')size+=Math.min(length,bytes.length-pos-8);
        pos+=8+length+(length&1);
      }
      if(rate)ms=size*1000/rate;
    }else if(isMp3Buffer(bytes)){
      let pos=0;
      if(bytes.toString('ascii',0,3)==='ID3'){
        pos=10+(bytes[6]<<21)+(bytes[7]<<14)+(bytes[8]<<7)+bytes[9]+(bytes[3]===4&&(bytes[5]&16)?10:0);
      }
      const start=pos;
      while(pos+4<=bytes.length){
        const b=bytes[pos+1],c=bytes[pos+2],version=(b>>3)&3;
        if(bytes[pos]!==255||(b&230)!==226||version===1)break;
        const v1=version===3;
        const kbps=(v1?[0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]:[0,8,16,24,32,40,48,56,64,80,96,112,128,144,160])[c>>4];
        const sample=[44100,48000,32000][(c>>2)&3]/{3:1,2:2,0:4}[version];
        if(!kbps||!sample)break;
        const length=Math.floor((v1?144000:72000)*kbps/sample)+((c>>1)&1);
        if(pos+length>bytes.length)break;
        const frameMs=(v1?1152:576)*1000/sample;
        if(pos===start){
          const mono=(bytes[pos+3]>>6)===3;
          const tag=pos+4+(b&1?0:2)+(v1?(mono?17:32):(mono?9:17));
          const xing=bytes.toString('ascii',tag,tag+4);
          if((xing==='Info'||xing==='Xing')&&(bytes.readUInt32BE(tag+4)&1)){
            ms=bytes.readUInt32BE(tag+8)*frameMs;break;
          }
          if(bytes.toString('ascii',pos+36,pos+40)==='VBRI'){ms=bytes.readUInt32BE(pos+50)*frameMs;break;}
          if(pos+length*2<=bytes.length&&bytes[pos+length]!==255){ms=(bytes.length-pos)*8/kbps;break;}
        }
        ms+=frameMs;pos+=length;
      }
    }
    if(ms>0&&ms<=600000)return Math.max(1,Math.round(ms));
  }catch{}
  return fallback;
}

function retryWaitMs(err,attempt){
  const headerVal=err?.resHeaders?.['retry-after'];
  const sec=Number(headerVal);
  if(Number.isFinite(sec)&&sec>=0)return Math.min(15000,Math.max(200,sec*1000));
  return Math.min(15000,1000*Math.pow(2,attempt));
}

async function recoverBreezeHistory(c,historyId,{signal}){
  const path='/history/'+encodeURIComponent(historyId)+'/audio';
  for(let attempt=0;attempt<=3;attempt++){
    try{
      return await request(c,path,{method:'GET',binary:true,maxBytes:MediaStore.MAX_AUDIO_BYTES,signal});
    }catch(err){
      if(err?.name==='AbortError'||signal?.aborted||err?.wrapped)throw err;
      if([425,429,503].includes(err?.upstreamStatus)&&attempt<3){
        await delay(retryWaitMs(err,attempt),undefined,{signal});
        continue;
      }
      throw err;
    }
  }
}

async function speakBreeze(c,content,{signal,demoModel=false,dataDir,account}={}){
  const key=crypto.createHash('sha256').update(JSON.stringify({baseUrl:c.baseUrl,key:c.key,voice:c.voice,model:c.model,timeoutSeconds:c.timeoutSeconds,extra:c.extraBody,content,dataDir,demoModel})).digest('hex');
  return sharedSynthesis(key,()=>synthesizeBreeze(c,content,{demoModel,dataDir,account}),{signal,onBackgroundError:error=>logger.error('共享语音后台任务失败，调用者均已取消：'+require('./engine/usage.cjs').safeError(error,c.key))});
}

async function synthesizeBreeze(c,content,{signal,demoModel=false,dataDir,account,retry=true}={}){
  if(content.length>2000)fail('BreezeBlue 单次朗读最多2000字，普通账户上限1000字');
  const extra=c.extraBody||{};
  const plainForLang=content.replace(/\[[^\]]{1,12}\]/g,'');
  const han=(plainForLang.match(/[\u4e00-\u9fff]/g)||[]).length;
  const kana=(plainForLang.match(/[\u3040-\u30ff]/g)||[]).length;
  const hangul=(plainForLang.match(/[\uac00-\ud7af]/g)||[]).length;
  const latin=(plainForLang.match(/[A-Za-z]/g)||[]).length;
  const detectedLang=kana>0&&kana>=han&&kana>=hangul?'ja':hangul>0&&hangul>=han?'ko':han>0?'zh':latin>0?'en':'zh';
  const body={
    model_id:c.model||'breeze-tts-2',
    language_code:detectedLang,
    ...extra,
    text:content,
    voice_settings:{
      speed:1.0,
      guidance_scale:2.0,
      volume:1.0,
      use_speaker_boost:false,
      ...(extra.voice_settings||{})
    }
  };
  let cacheKey='';
  if(dataDir){
    const keyHash=crypto.createHash('sha256').update(String(c.key||'')).digest('hex');
    cacheKey=crypto.createHash('sha256').update(JSON.stringify({baseUrl:c.baseUrl,keyHash,voice:c.voice,body})).digest('hex');
    const cached=MediaStore.audioCacheGet(dataDir,cacheKey);
    if(cached&&isMp3Buffer(Buffer.from(cached.split(',')[1],'base64')))return audio(cached);
  }
  const path=audioPath({kind:'tts',voiceProtocol:'breezeblue',voice:c.voice});
  const generate=async()=>{
  for(let attempt=0;attempt<=2;attempt++){
    try{
      const res=await request(c,path,{body,signal,binary:true,maxBytes:MediaStore.MAX_AUDIO_BYTES});
      const encoded=audioData(res,{demoModel});
      if(dataDir&&cacheKey&&isMp3Buffer(res.buffer)){
        MediaStore.audioCachePut(dataDir,cacheKey,res.buffer);
        MediaStore.cleanupAudioCache(dataDir);
      }
      return encoded;
    }catch(err){
      if(err?.name==='AbortError'||signal?.aborted||err?.wrapped)throw err;
      const historyId=String(err?.resHeaders?.['history-item-id']||'').trim();
      if([503,504].includes(err?.upstreamStatus)&&historyId){
        const recovered=await recoverBreezeHistory(c,historyId,{signal});
        const encoded=audioData(recovered,{demoModel});
        if(dataDir&&cacheKey&&isMp3Buffer(recovered.buffer)){
          MediaStore.audioCachePut(dataDir,cacheKey,recovered.buffer);
        }
        return encoded;
      }
      const bodyStr=String(err?.rawBody||'');
      const capacityBusy=err?.upstreamStatus===429||(err?.upstreamStatus===503&&/(?:GENERATION_CAPACITY_EXCEEDED|GENERATION_CONCURRENCY_EXCEEDED)/.test(bodyStr));
      if(retry&&capacityBusy&&attempt<2){
        await delay(retryWaitMs(err,attempt),undefined,{signal});
        continue;
      }
      throw err;
    }
  }
  };
  return account?account(generate):generate();
}

async function speak(c,content,{signal,demoModel=false,dataDir,account,emotion,retry=true}={}){
  if(!c.voice)fail('请先填写默认音色 ID',422,'PROVIDER_UNCONFIGURED');
  const extra={...c.extraBody,...emotionBody(c,emotion)};
  content=require('./engine/modules/voice.cjs').synthesisText(content,{allowVoiceTags:supportsVoiceTags(c),model:c});
  if(!content)fail('语音文字不能为空');
  if(httpVoices.includes(c.sourceTemplate))return require('./provider-speech.cjs').synthesize(c,content,{signal});
  if(c.sourceTemplate==='minimax'){
    if(content.length>=10000)fail('MiniMax 单次朗读须少于10000字');
    const data=await request(c,audioPath({kind:'tts',voiceProtocol:'minimax'}),{body:{...extra,model:c.model,text:content,stream:false,output_format:'hex',voice_setting:{...extra.voice_setting,voice_id:c.voice},audio_setting:{...extra.audio_setting,format:'mp3'}},maxBytes:2*MediaStore.MAX_AUDIO_BYTES+65536,signal});
    if(data?.base_resp?.status_code!==0)fail('MiniMax 语音服务返回失败，请检查配置与额度',502,'PROVIDER_ERROR');
    if(typeof data?.data?.audio!=='string'||data.data.audio.length%2!==0||!/^[\da-f]+$/i.test(data.data.audio))fail('MiniMax 没有返回有效音频',502,'PROVIDER_RESPONSE');
    return audioData({buffer:Buffer.from(data.data.audio,'hex'),contentType:'audio/mpeg'},{demoModel});
  }
  if(isBreezeProtocol(c)){
    // Include the direction before shared synthesis and the audio cache key are computed.
    c={...c,extraBody:extra};
    // A connection probe has its own cancellation lifetime. Never attach it
    // to a paid message synthesis that other listeners may still need.
    if(!retry)return synthesizeBreeze(c,content,{signal,account,retry:false});
    return speakBreeze(c,content,{signal,demoModel,dataDir,account});
  }
  if(content.length>600)fail('Qwen 单次朗读最多600字');
  const data=await request(c,audioPath({kind:'tts',voiceProtocol:'qwen-tts'}),{body:{...extra,model:c.model,input:{...extra.input,text:content,voice:c.voice}},signal});
  if(data.code||data.status_code&&data.status_code!==200)fail('Qwen 语音服务返回失败，请检查配置与额度',502,'PROVIDER_ERROR');
  const result=data?.output?.audio;
  if(typeof result?.data==='string'&&result.data){
    const bytes=Buffer.from(result.data,'base64');
    if(bytes.toString('base64')!==result.data)fail('Qwen 音频 Base64 无效',502,'PROVIDER_RESPONSE');
    return audioData({buffer:bytes,contentType:'audio/wav'},{demoModel});
  }
  return audioData(await download(result?.url,{signal,timeoutSeconds:c.timeoutSeconds}),{demoModel});
}

function voiceRows(data){
  if(Array.isArray(data))return data;
  for(const key of ['voices','data','results','list','items'])if(Array.isArray(data?.[key]))return data[key];
  return [];
}
async function listVoices(c,{voiceType='all',search='',signal}={}){
  if(!c?.baseUrl||!c?.key)fail('请先配置语音服务地址与密钥',422,'PROVIDER_UNCONFIGURED');
  const seenTokens=new Set();
  const byId=new Map();
  let page=1,nextToken='';
  for(let guard=0;guard<10;guard++){
    const params=new URLSearchParams({voice_type:voiceType,page:String(page),page_size:'100'});
    if(search.trim())params.set('search',search.trim());
    if(nextToken)params.set('next_page_token',nextToken);
    const data=await request(c,'/voices?'+params.toString(),{method:'GET',maxBytes:2*1024*1024,signal});
    const list=voiceRows(data);
    for(const entry of list){
      const v=typeof entry==='string'?{voice_id:entry}:entry;
      if(!v||typeof v!=='object')continue;
      const id=String(v.voice_id||v.id||v.voice||v.name||v.voice_name||'').trim();
      if(!id||id.length>200)continue;
      const preview=v.preview_url||v.previewUrl;
      byId.set(id,{
        voice_id:id,
        name:String(v.name||v.voice_name||v.customName||v.label||id).slice(0,120),
        category:String(v.category||v.type||voiceType||'').slice(0,40),
        description:String(v.description||v.desc||'').slice(0,240),
        preview_url:typeof preview==='string'?preview:''
      });
    }
    const token=typeof data?.next_page_token==='string'?data.next_page_token.trim():'';
    if(!data?.has_more||!list.length||(token&&seenTokens.has(token)))break;
    if(token){seenTokens.add(token);nextToken=token;}
    page++;
  }
  return [...byId.values()].sort((a,b)=>a.name.localeCompare(b.name,'zh-Hans-CN'));
}

async function transcribe(c,src,{signal,dataDir}={}){
  if(MediaStore.isAudioMediaUrl(src)){
    src=MediaStore.toAudioDataUrl(dataDir,src);
    if(!src)fail('语音原文件无法读取，请重新发送或上传',422,'AUDIO_UNAVAILABLE');
  }
  audio(src);
  const data=await request(c,audioPath({kind:'stt',voiceProtocol:'audio-chat'}),{body:{...c.extraBody,model:c.model,messages:[{role:'user',content:[{type:'input_audio',input_audio:{data:src}}]}],stream:false},signal});
  const text=data?.choices?.[0]?.message?.content;
  if(typeof text!=='string'||!text.trim()||text.length>60000)fail('Qwen 没有返回转写文本',502,'PROVIDER_RESPONSE');
  return text;
}

module.exports={requiresVoice,isBreezeProtocol,supportsVoiceTags,supportsMiniControls,emotionBody,speak,listVoices,transcribe,download,audioData,estimateAudioDurationMs};
