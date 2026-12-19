// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
(() => {
  // Shared with the server. A fallback is a retry target, never a primary.
  // Dedicated families override conflicting directory flags. Some identifiers
  // append a variant directly, e.g. SenseVoiceSmall, VoxCPM and FluxDev.
  const separator=/[-_./\s\\:：|@【】\[\]（）()]/.source;
  const family=/flux|midjourney|sdxl|stable[-_]?diffusion|wanx|cogview|kolors|seedream|imagen|qwen[-_]?image|gpt[-_]?image|embedding|sense[-_]?voice|paraformer|cosy[-_]?voice|eleven[_-]|fishaudio|fish[-_]?speech|kokoro|chat[-_]?tts|f5[-_]?tts|vox(?:cpm|box|tts)|whisper|transcribe/;
  const token=/tts|stt|asr|embed|bge|bce|m3e|fish|vox|moderation|guard|dall[-_]?e|sora|veo\d*|image|imagegen|imagine|speech|video|music/;
  const NON_CHAT_RE=new RegExp('(?:^|'+separator+')(?:(?:'+family.source+')|(?:'+token.source+')(?:$|'+separator+'|\\d))|rerank','i');
  const ambiguousAudio=new RegExp('(?:^|'+separator+')(?:realtime|audio[-_]preview)(?:$|'+separator+'|\\d)','i');
  const audioChat=new RegExp('(?:^|'+separator+')gpt[-_](?:4o(?:[-_]mini)?[-_]audio[-_]preview|audio(?:[-_]mini)?)(?:$|'+separator+')','i');
  function nonChat(name,discovery,declaredChat=false){
    if(NON_CHAT_RE.test(name))return true;
    if(!ambiguousAudio.test(name)||audioChat.test(name))return false;
    return !(declaredChat||discovery?.source==='provider'&&discovery.model===name&&discovery.chatText===true);
  }
  const validName=name=>typeof name==='string'&&name.trim()!==''&&name.length<=200&&!/[\x00-\x1f\x7f]/.test(name);
  function supportsKind(source,kind){
    if(!source)return false;
    if(source.builtin)return !source.kinds?.length||source.kinds.includes(kind);
    return (source.kind??source.kinds?.[0]??'chat')===kind;
  }
  function isChatModel(model,source){
    return model?.kind==='chat'&&(model.type===undefined||model.type==='chat')&&
      validName(model.model)&&!nonChat(model.model,model.discovery)&&supportsKind(source,'chat')&&source.template!=='breezeblue';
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
  const api={supportsKind,isChatModel,status,validName,validKey,withDefaults,nonChat,audioChat,NON_CHAT_RE,voiceModelId};
  if(typeof module==='object')module.exports=api;
  else window.PipiChatReadiness=api;
})();
