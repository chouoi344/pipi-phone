// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(()=>{
  const protocols=['openai-compatible','anthropic-native','gemini-native','openai-responses'];
  const httpVoices=['fish-audio','volcengine-tts','gpt-sovits','elevenlabs','azure-tts','custom-http'];
  const ttsProtocols=['auto','openai-speech','breezeblue','minimax','qwen-tts','qwen',...httpVoices];
  const sttProtocols=['auto','transcription','mimo-asr','qwen-omni','audio-chat'];
  const imageProtocols=['auto','openai-images','chat-image','gemini-native-image','async-task'];
  const kinds=['chat','image','tts','stt','embedding','rerank'];
  const templates=[
    ['compatible','OpenAI 兼容','',kinds],
    ['pipi','屁屁自己的站','https://choupi.tech/v1',kinds,{builtin:true}],
    ['choupi','屁屁云站','https://choupi.tech/v1',kinds],
    ['deepseek','DeepSeek','https://api.deepseek.com/v1'],
    ['openai','OpenAI','https://api.openai.com/v1',kinds.slice(0,5),{protocols:[protocols[0],protocols[3]]}],
    ['gemini','Gemini','https://generativelanguage.googleapis.com/v1beta/openai',['chat','embedding','stt'],{sttProtocol:'audio-chat'}],
    ['groq','Groq','https://api.groq.com/openai/v1',['chat','stt'],{sttProtocol:'transcription'}],
    ['gemini-native','Google Gemini','https://generativelanguage.googleapis.com/v1beta',['chat','image'],{protocol:protocols[2]}],
    ['qwen','通义千问','https://dashscope.aliyuncs.com/compatible-mode/v1',['chat','tts','stt','embedding'],{bases:{tts:'https://dashscope.aliyuncs.com/api/v1'}}],
    ['wanx','通义万相','https://dashscope.aliyuncs.com/api/v1',['image'],{imageProtocol:'async-task'}],
    ['silicon','硅基流动','https://api.siliconflow.cn/v1',kinds],
    ['anthropic','Anthropic Claude','https://api.anthropic.com/v1',['chat'],{protocol:protocols[1]}],
    ['ark','火山方舟（豆包）','https://ark.cn-beijing.volces.com/api/v3',['chat','image','embedding']],
    ['glm','智谱 GLM','https://open.bigmodel.cn/api/paas/v4',['chat','image','embedding']],
    ['moonshot','Moonshot Kimi','https://api.moonshot.cn/v1'],
    ['minimax','MiniMax','https://api.minimax.cn/v1',['chat','tts']],
    ['openrouter','OpenRouter','https://openrouter.ai/api/v1',['chat','image','embedding'],{imageProtocol:'chat-image'}],
    ['gitee','Gitee AI（模力方舟）','https://ai.gitee.com/v1',['chat','image','embedding','rerank']],
    ['ollama','Ollama','http://127.0.0.1:11434/v1',['chat','embedding'],{allowNoKey:true}],
    ['mimo','小米 MiMo','https://api.xiaomimimo.com/v1',['stt']],
    ['breezeblue','BreezeBlue','https://api.breeze.blue/v1',['tts']],
    ['fish-audio','Fish Audio','https://api.fish.audio/v1',['tts']],
    ['volcengine-tts','火山引擎语音','https://openspeech.bytedance.com/api/v1',['tts'],{description:'在额外参数中填写 app.appid 和 app.cluster，API Key 填访问令牌。'}],
    ['gpt-sovits','GPT-SoVITS','http://127.0.0.1:9880',['tts'],{allowNoKey:true,description:'音色 ID 填服务端参考音频路径。免密需运行端授权。'}],
    ['elevenlabs','ElevenLabs','https://api.elevenlabs.io/v1',['tts']],
    ['azure-tts','Azure 语音','https://eastasia.tts.speech.microsoft.com',['tts'],{description:'按资源所在区域修改地址。若使用自建兼容 Edge 语音网关请选 OpenAI 兼容或自定义 HTTP。'}],
    ['custom-http','自定义 HTTP','',['tts'],{description:'通过额外参数 path 指定相对路径，fields 映射文字、音色和模型字段。'}],
    ['rerank-api','自定义重排序','',['rerank']]
  ].map(([id,name,base,kinds=['chat'],extra])=>({id,name,base,kinds,protocol:protocols[0],...(httpVoices.includes(id)&&{ttsProtocol:id}),...extra}));
  // The full registry remains available to existing channels and backups.
  const newTemplates={
    chat:['compatible','deepseek','openai','gemini','gemini-native','qwen','silicon','ark','glm','moonshot','minimax','ollama'],
    image:['compatible','openai','gemini-native','wanx'],
    tts:['compatible','minimax','breezeblue','elevenlabs'],
    stt:['compatible','qwen','silicon','mimo'],
    embedding:['compatible','silicon'],
    rerank:['compatible','silicon']
  };
  function selectImage({imageProtocol='auto',template,protocol}){
    if(!imageProtocols.includes(imageProtocol))throw new Error('生图协议无效');
    if(imageProtocol!=='auto')return imageProtocol;
    if(protocol==='gemini-native')return 'gemini-native-image';
    return template==='wanx'?'async-task':'openai-images';
  }
  function speechProtocol(c){
    if(c.protocol&&c.protocol!=='auto')return c.protocol;
    if(/^mimo.*asr/i.test(c.model))return 'mimo-asr';
    if(/^qwen.*omni/i.test(c.model))return 'qwen-omni';
    if(c.kind==='stt'){
      const name=c.model.replace(/^(?:openai|google|models)\//i,'');
      const gptAudio=/^gpt-(?:audio(?:-\d+(?:\.\d+)?)?(?:-mini)?|4o(?:-mini)?-audio-preview)(?:-\d{4}-\d{2}-\d{2})?$/i;
      const geminiAudio=/^gemini-[234](?:\.\d+)?-(?:pro|flash(?:-lite)?)(?:-preview)?(?:-\d+(?:-\d+)*)?(?:-按次)?$/i;
      if(c.sourceTemplate==='gemini'||gptAudio.test(name)||geminiAudio.test(name))return 'audio-chat';
    }
    return c.sourceTemplate==='qwen'?'qwen-asr':'transcription';
  }
  function ttsTemplate(model,source){
    if(httpVoices.includes(model.protocol))return model.protocol;
    if((!model.protocol||model.protocol==='auto')&&httpVoices.includes(source.template))return source.template;
    return ({'openai-speech':'compatible',breezeblue:'breezeblue',minimax:'minimax','qwen-tts':'qwen',qwen:'qwen'})[model.protocol]
      || (/^breeze-tts/i.test(model.model)?'breezeblue':source.template);
  }
  function audioPath({kind,model='',template,voice='',voiceProtocol,baseUrl='',extraBody={}}){
    const config={kind,model,protocol:voiceProtocol,sourceTemplate:template};
    if(kind==='stt')return speechProtocol(config)==='transcription'?'/audio/transcriptions':'/chat/completions';
    const method=ttsTemplate(config,{template});
    const base=baseUrl.replace(/\/+$/,'');
    const v1=/\/v1$/i.test(base)?'':'/v1';
    if(method==='fish-audio')return v1+'/tts';
    if(method==='gpt-sovits')return '/tts';
    if(method==='volcengine-tts')return (/\/api\/v1$/i.test(base)?'':/\/api$/i.test(base)?'/v1':'/api/v1')+'/tts';
    if(method==='azure-tts')return (/\/cognitiveservices$/i.test(base)?'':'/cognitiveservices')+'/v1';
    if(method==='custom-http'){
      const path=extraBody.path??'/tts';
      if(typeof path!=='string'||path.length>512||!/^\/?[\w.~:-]+(?:\/[\w.~:-]+)*$/.test(path)||path.includes(':')||path.split('/').some(s=>s==='.'||s==='..'))throw new Error('自定义语音仅支持相对路径');
      return '/'+path.replace(/^\//,'');
    }
    if((method==='elevenlabs'||method==='breezeblue')&&['.','..'].includes(voice))throw new Error('音色 ID 无效');
    if(method==='elevenlabs')return v1+'/text-to-speech/'+encodeURIComponent(voice);
    if(method==='minimax')return '/t2a_v2';
    if(method==='qwen')return '/services/aigc/multimodal-generation/generation';
    if(method==='breezeblue')return '/text-to-speech/'+encodeURIComponent(voice)+'?output_format=mp3&delivery=sync';
    return '/audio/speech';
  }
  const endpoint=/\/(?:chat\/completions|messages|images\/(?:generations|edits)|embeddings|rerank|audio\/(?:speech|transcriptions)|responses|models(?:\/[^/]+:(?:streamGenerateContent|generateContent))?)$/i;
  function listTimeout(models,sourceId){
    let seconds=0;
    for(const model of models||[]){
      if(model.sourceId!==sourceId)continue;
      const timeout=Number(model.timeoutSeconds??(model.kind==='image'?120:0));
      if(Number.isFinite(timeout)&&timeout>seconds)seconds=Math.min(600,timeout);
    }
    return seconds||45;
  }
  function preview(options){
    const {protocol='openai-compatible',kind='chat',stream=options.extraBody?.stream!==false,template,model='',edit=false}=options;
    const baseUrl=String(options.baseUrl).trim().replace(/\/+$/,'');
    const url=new URL(baseUrl);
    if(!/^https?:$/.test(url.protocol)||url.username||url.password||/[?#\\\s]/.test(baseUrl)||!protocols.includes(protocol))throw new Error('服务地址或协议无效');
    const suggestedBaseUrl=endpoint.test(url.pathname)?baseUrl.replace(endpoint,''):'';
    const version=protocol==='anthropic-native'&&!/\/v1$/i.test(url.pathname)?'/v1':'';
    const gemini=sse=>{
      const id=model.replace(/^models\//,'');
      if(!id||/^(?:\.|\.\.)$|[\\/?#\x00-\x1f]/.test(id))throw new Error('Gemini 模型名无效');
      return (url.pathname==='/'?'/v1beta':'')+'/models/'+encodeURIComponent(id)+(sse?':streamGenerateContent?alt=sse':':generateContent');
    };
    let path,imageProtocol;
    if(kind==='models')path=(protocol==='gemini-native'&&url.pathname==='/'?'/v1beta':version)+'/models';
    else if(kind==='chat')path=protocol==='gemini-native'?gemini(stream):protocol==='anthropic-native'?version+'/messages':protocol==='openai-responses'?'/responses':'/chat/completions';
    else if(kind==='image'){
      imageProtocol=selectImage(options);
      if(imageProtocol==='gemini-native-image')path=gemini(false);
      else if(imageProtocol==='chat-image')path='/chat/completions';
      else if(imageProtocol==='async-task'&&template==='wanx')path='/services/aigc/text2image/image-synthesis';
      else path=edit?'/images/edits':'/images/generations';
    }else if(kind==='tts'||kind==='stt')path=audioPath(options);
    else if(kind==='embedding')path='/embeddings';
    else if(kind==='rerank')path='/rerank';
    else throw new Error('模型用途无效');
    return {baseUrl,path,url:baseUrl+path,suggestedBaseUrl,...(imageProtocol&&{imageProtocol})};
  }
  function freeze(object){
    for(const item of Object.values(object))if(item&&typeof item==='object')freeze(item);
    return Object.freeze(object);
  }
  const api=freeze({protocols,ttsProtocols,sttProtocols,httpVoices,imageProtocols,kinds,templates,newTemplates,preview,listTimeout,selectImage,speechProtocol,ttsTemplate,audioPath});
  if(typeof module==='object')module.exports=api;
  else window.PipiModelProtocols=api;
})();
