// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  // Shared with the server. A fallback is a retry target, never a primary.
  // Match model families at token boundaries, including vendor-prefixed IDs.
  // A vision-capable chat model is still chat. Input modalities alone never disqualify it.
  const NON_CHAT_RE=/(?:^|[-_./\s\\:：|@【】\[\]（）()])(?:(?:flux|midjourney|sdxl|stable[-_]diffusion|wanx|cogview|kolors|seedream|imagen|qwen[-_]image|gpt[-_]image|embedding)|(?:tts|stt|asr|audio-preview|transcribe|whisper|embed|moderation|guard|dall-?e|sora|veo\d*|cosyvoice|paraformer|sensevoice|realtime|image|imagegen|imagine|speech|video|music)(?:$|[-_./\s\\:：|@【】\[\]（）()\d]))|rerank/i;
  const validName=name=>typeof name==='string'&&name.trim()!==''&&name.length<=200&&!/[\x00-\x1f\x7f]/.test(name);
  function supportsKind(source,kind){
    if(!source)return false;
    if(source.builtin)return !source.kinds?.length||source.kinds.includes(kind);
    return (source.kind??source.kinds?.[0]??'chat')===kind;
  }
  function isChatModel(model,source){
    return model?.kind==='chat'&&(model.type===undefined||model.type==='chat')&&
      validName(model.model)&&!NON_CHAT_RE.test(model.model)&&supportsKind(source,'chat')&&source.template!=='breezeblue';
  }
  // Only an omitted field carries the legacy default. An explicit empty
  // capability list or a non-chat type must survive normalization.
  function withDefaults(model){
    if(!model||typeof model!=='object'||Array.isArray(model))return model;
    const {type='chat',kind=type}=model;
    if(model.kind===kind&&model.capabilities!==undefined)return model;
    return {...model,kind,capabilities:model.capabilities===undefined?(kind==='chat'?['text']:[]):model.capabilities};
  }
  const validKey=key=>typeof key==='string'&&/[^\s\u200B-\u200D\u2060\uFEFF]/.test(key)&&!/[\r\n]/.test(key);
  function status(ai,{server=false,skipMock=false}={}){
    const id=ai?.assign?.chat;
    if(!id)return {ready:false,reason:'missing',hint:ai?.assign?.chatFallbacks?.length?'目前只选了备用模型，请先选择聊天主模型。':'请先配置服务商密钥，再选择聊天主模型。'};
    const model=withDefaults(ai.models?.find(item=>item.id===id));
    if(model?.enabled!==undefined&&model.enabled!==true)return {ready:false,reason:'disabled',hint:'聊天主模型已停用，请在「发现 → 模型仓库」重新启用，或换一个主模型。'};
    const source=model&&ai.sources?.find(item=>item.id===model.sourceId);
    const invalid={ready:false,reason:'invalid',hint:'当前主模型不能用于聊天，请检查服务地址或换一个对话模型。'};
    if(!isChatModel(model,source)||!Array.isArray(model.capabilities)||!model.capabilities.includes('text')||
       model.protocol&&model.protocol!=='auto')return invalid;
    try{
      const url=new URL(source.baseUrl);
      if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||
        skipMock&&/^(isolated|mock)\./i.test(url.hostname))return invalid;
    }catch{return invalid;}
    if(!source.noKeyReady&&(server?!validKey(source.key):source.keySet!==true))
      return {ready:false,reason:'key',hint:'聊天主模型还缺密钥，请在「发现 → 模型仓库」填写「'+(source.name||'对应服务商')+'」的 API Key。'};
    if(source.chatKeyUnverified)return {ready:false,reason:'unverified',hint:'对话密钥尚未验证，请重试「屁屁自己的站」一键配置。'};
    if(source.unlistedChatModels?.includes(model.model))
      return {ready:false,reason:'unlisted',hint:'这把密钥的可用列表里没有当前主模型，请换一个对话型号或重新验证密钥。'};
    return {ready:true,model};
  }
  // Choose before sending audio. A provider error must never reroute a recording.
  function voiceModelId(ai,{server=false}={}){
    for(const id of [ai?.assign?.voiceUnderstanding,ai?.assign?.stt]){
      if(!id)continue;
      const model=ai.models?.find(item=>item.id===id);
      if(model?.kind!=='stt'||model.enabled===false||!model.model)continue;
      const source=ai.sources?.find(item=>item.id===model.sourceId);
      if(source?.baseUrl&&source.enabled!==false&&(source.noKeyReady===true||(server?validKey(source.key):source.keySet===true)))return id;
    }
    return '';
  }
  const api={supportsKind,isChatModel,status,validName,validKey,withDefaults,NON_CHAT_RE,voiceModelId};
  if(typeof module==='object')module.exports=api;
  else window.PipiChatReadiness=api;
})();
