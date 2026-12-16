// SPDX-License-Identifier: MIT
'use strict';
const AI=require('../providers.cjs');
const Voice=require('../engine/modules/voice.cjs');
const Media=require('../media-store.cjs');
const ModelImages=require('../engine/model-images.cjs');
const Models=require('../engine/models.cjs');
const S=require('../state.cjs');
const LocalModePolicy=require('../local-mode-policy.cjs');
const Stickers=require('../engine/stickers.cjs');
function create(services){
  const {
    assertWritable,authorized,dataDir,db,digest,inspectImage,json,mutate,options,rate,read,readMeta,
    stateResponse,
  }=services;
  // A single-message operation must not pull every other conversation into RAM.
  // Read metadata first to invalidate cached rows after external changes.
  function messageById(id,description='消息'){
    const item=typeof id==='string'&&services.messageStore.byId(id);
    if(!item||item.id!==id)S.fail(description+'不存在',404,'NOT_FOUND');
    return item;
  }
  function checkChatEpoch(req,requestId){
    const current=services.getMeta('chatEpoch'),expected=req.headers['x-pipi-chat-epoch'];
    const tagged=requestId&&/^p2_([ir][a-f0-9]{24})_/.exec(requestId);
    if((expected&&expected!==current)||(tagged&&tagged[1]!==current)||
      (requestId&&!tagged&&current.startsWith('r')&&db.prepare('SELECT 1 FROM retired_chat_requests WHERE fingerprint=?').get(digest(services.installationId+':'+requestId)))){
      S.fail('聊天资料已恢复，请先核对聊天记录，再确认是否补发。',409,'CHAT_RESTORED');
    }
    return current;
  }
  async function getMessagesGlobalSearch(res,u){
    const query=S.text(u.searchParams.get('query'),1000).trim(),limit=S.integer(Number(u.searchParams.get('limit')??50),1,100),beforeId=S.text(u.searchParams.get('beforeId')??undefined,100);
    if(!query)S.fail('请输入搜索内容');
    return json(res,200,services.clientSync.globalSearch({query,limit,beforeId}));
  }
  async function getMessages(res,u,p){
    const roleId=S.text(u.searchParams.get('roleId'),100);if(!roleId)S.fail('请选择会话');
    if(p==='/api/messages/by-id'){
      const ids=(u.searchParams.get('ids')||'').split(',');
      if(ids.length>100||!ids.every(id=>id&&id.length<=100)||new Set(ids).size!==ids.length)S.fail('请选择 1 到 100 条不同的消息');
      return json(res,200,services.clientSync.byIds(roleId,ids));
    }
    const limit=S.integer(Number(u.searchParams.get('limit')??50),1,100),beforeId=S.text(u.searchParams.get('beforeId')??undefined,100),query=S.text(u.searchParams.get('q')??undefined,1000).trim(),type=S.enumOf(u.searchParams.get('type')??'all',['all','image','payment','voice','forward','link']);
    const timestamp=key=>{const value=u.searchParams.get(key);if(value===null)return undefined;return S.integer(Number(value),0,8640000000000000);},from=timestamp('from'),to=timestamp('to');if(from!==undefined&&to!==undefined&&from>=to)S.fail('筛选时间范围无效');
    return json(res,200,services.clientSync.page({roleId,limit,beforeId,...(p==='/api/messages/search'?{query,type,from,to}:{})}));
  }
  async function postChatMediaThumbnail(req,res,b){
    const messageId=S.text(b.messageId,100),thumb=S.image(b.thumb,false);
    const expected=b.originalImage===undefined?undefined:S.image(b.originalImage,false);
    const target=message=>{
      const original=message.type==='image'?message.content:message.type==='text'?message.meta?.image:'';
      const source=original&&Media.resolveImageBytes(dataDir,original);
      if(!source)S.fail('原图已不可用，未补充缩略图',409,'IMAGE_UNAVAILABLE');
      if(expected!==undefined&&expected!==original)S.fail('原图已变更，未补充缩略图',409,'IMAGE_CHANGED');
      return {message,animated:Media.sniffImage(source.buffer)==='gif'};
    };
    readMeta();
    const preview=target(messageById(messageId));
    if(preview.animated||preview.message.meta?.thumb)return json(res,200,stateResponse(req,read));
    const result=mutate(state=>{const {message,animated}=target(S.find(state.messages,messageId,'消息'));if(animated)return;message.meta??={};if(!message.meta.thumb)message.meta.thumb=thumb;},{messages:{ids:[messageId],append:true}});
    return json(res,200,stateResponse(req,result.state));
  }
  async function postChat(req,res,clientAddress,b,originalChatMedia,auth){
    rate('ai:'+clientAddress,40);
    const roleId=S.text(b.roleId,100),text=S.text(b.text,16000),img=S.image(b.image);
    const variants=S.imageVariants(b,Boolean(img));
    S.chatAllowed(S.role(readMeta(),roleId));
    const audio=b.audio===undefined?'':S.audio(b.audio);
    if(audio&&(text||img))S.fail('语音不能与文字或图片同时发送');
    if(!audio&&b.durationMs!==undefined)S.fail('录音时长仅用于语音消息');
    const durationMs=audio?S.integer(b.durationMs,1,600000):undefined;
    if(!text.trim()&&!img&&!audio)S.fail('请输入文字、图片或语音');
    const quoteId=b.quoteId===undefined?'':S.text(b.quoteId,100);
    if(b.quoteId!==undefined&&!quoteId)S.fail('引用消息标识无效');
    const requestId=S.text(b.requestId,100);
    if(!/^[\w-]{8,100}$/.test(requestId))S.fail('请提供有效 requestId');
    const epoch=checkChatEpoch(req,requestId);
    const stickerId=b.stickerId===undefined?undefined:S.text(b.stickerId,100);
    if(stickerId!==undefined&&(!stickerId||!img||audio))S.fail('表情消息须提供有效表情和图片');
    const signatureBody={
      roleId,text,img,...(stickerId===undefined?{}:{stickerId}),...(audio?{audio,durationMs}:{}),...(quoteId?{quoteId}:{}),...variants
    },signature=digest(JSON.stringify(signatureBody));
    let existing=db.prepare('SELECT * FROM requests WHERE id=?').get(requestId);
    let modelImage,dimensions;
    if(img&&!existing){
      dimensions=await inspectImage(img,/^data:image\//.test(originalChatMedia.image));
      modelImage=await ModelImages.prepare(dataDir,img);
      authorized(req,true);assertWritable();
      if(epoch!==services.getMeta('chatEpoch'))S.fail('聊天资料已恢复，请先核对聊天记录，再确认是否补发。',409,'CHAT_RESTORED');
      existing=db.prepare('SELECT * FROM requests WHERE id=?').get(requestId);
    }
    if(existing){
      // Older clients signed the media text before it was moved to a file.
      let matches=existing.signature===signature;
      if(!matches&&(originalChatMedia.image!==b.image||originalChatMedia.audio!==b.audio)){
        const original={...signatureBody,img:S.image(originalChatMedia.image),...(audio?{audio:S.audio(originalChatMedia.audio)}:{})};
        matches=existing.signature===digest(JSON.stringify(original));
      }
      if(existing.roleId!==roleId||!matches)S.fail('requestId 已用于其他消息',409,'REQUEST_REUSED');
      return json(res,200,stateResponse(req,read));
    }
    let messageId;
    mutate(s=>{
      const r=S.role(s,roleId),meta={...variants,...dimensions};
      S.chatAllowed(r);
      if(modelImage)meta.modelImage=modelImage.url;
      if(stickerId!==undefined){
        const sticker=S.find(s.stickers,stickerId,'收藏表情');
        const media=require('../media-store.cjs');
        if(sticker.image!==img){
          const source=media.resolveImageBytes(dataDir,sticker.image),sent=media.resolveImageBytes(dataDir,img);
          if(!source||!sent||!source.buffer.equals(sent.buffer))S.fail('发送图片与收藏表情不一致');
        }
        meta.stickerId=stickerId;
        const semantic=Stickers.get(s,sticker.image);
        if(semantic?.status==='ready'){
          const {meaning,tags,usage}=semantic;
          meta.stickerSemantic={meaning,tags:[...tags],usage};
          for(const field of ['description','visibleText'])if(semantic[field]!==undefined)meta.stickerSemantic[field]=semantic[field];
          meta.caption=Stickers.describe(s,sticker.image);
        }
      }
      if(audio)Object.assign(meta,{audio,durationMs});
      if(img&&text)meta.image=img;
      if(quoteId)meta.quote=S.quote(s,roleId,quoteId);
      const m=S.message(s,r,'user',audio?'':img&&!text?img:text,audio?'voice':img&&!text?'image':'text',{
        status:'pending',clientRequestId:requestId,...(Object.keys(meta).length?{meta}:{})
      });
      messageId=m.id;
      db.prepare('INSERT INTO requests(id,roleId,signature,messageId) VALUES(?,?,?,?)').run(requestId,roleId,signature,m.id);
    },{messages:{roleId,ids:quoteId?[quoteId]:[],append:true}});
    services.runtime.enqueue(roleId,messageId,{sessionHash:auth?.hash});
    if(services.localMode)services.runtime.ensureLocalSchedule(roleId);
    return json(res,200,stateResponse(req,read,{accepted:true,messageId}));
  }
  async function postChatRetry(req,res,clientAddress,b,auth){
    rate('ai:'+clientAddress,40);
    if(req.headers?.['x-pipi-chat-epoch'])checkChatEpoch(req);
    const meta=readMeta(),m=messageById(b.messageId);
    if(m.meta?.expired)S.fail('聊天媒体已过期，请重新发送',409,'MEDIA_EXPIRED');
    S.chatAllowed(S.role(meta,m.roleId));
    if(m.sender!=='user'||m.status!=='error')S.fail('只有失败的用户消息可以重试');
    const retryContext=b.retryContext===undefined?undefined:S.enumOf(b.retryContext,['original','current']);
    if(services.runtime.isBusy?.(m.roleId))S.fail('对方正在回复，请稍后重试。',409,'CHAT_BUSY');
    mutate(s=>{
      const m=S.find(s.messages,b.messageId);
      m.status='pending';
      delete m.error;
      if(s.engine.summaries[m.roleId]?.coveredUntil>=m.createdAt)delete s.engine.summaries[m.roleId];
    },{messages:{ids:[b.messageId],append:true}});
    services.runtime.enqueue(m.roleId,m.id,{sessionHash:auth?.hash,retryContext:retryContext||'original'});
    return json(res,200,stateResponse(req,read,{accepted:true,messageId:m.id}));
  }
  async function postMomentsGenerate(req,res,clientAddress,b){
    LocalModePolicy.assertRoute(services.localMode,'POST','/api/moments/generate');
    rate('ai:'+clientAddress,40);const s=readMeta(),r=S.role(s,S.text(b.roleId,100));S.momentAllowed(r);
    // Reject here what the background run would reject, so the page is never told an impossible post was accepted.
    require('../engine/modules/life-moments.cjs').eligible(s,r.id);await Models.resolveChat(s,'chat');
    if(!services.runtime.initiate(r.id,{kind:'moment',instruction:'沿用角色原文的身份、世界观和说话方式，写一条公开朋友圈动态，篇幅和排版按人设，保护私聊隐私。只输出正文，不用文字假装调用应用工具。'}))S.fail('该好友正在回复，请稍后再试',409,'CHAT_BUSY');
    return json(res,200,stateResponse(req,read,{accepted:true}));
  }
  function reserveVoice(clientAddress){
    rate('ai:'+clientAddress,40);
    if(services.inFlight-services.backgroundInFlight+services.runtime.active>=8)S.fail('模型服务正忙，请稍后再试',429,'PROVIDER_BUSY');
    services.inFlight++;
    return ()=>{services.inFlight--;};
  }
  async function postVoiceTranscribe(req,res,clientAddress,b){
    const s=readMeta();
    if(b.messageId===undefined){
      if(b.roleId!==undefined)S.chatAllowed(S.role(s,S.text(b.roleId,100)));
      const release=reserveVoice(clientAddress);
      try{
        return json(res,200,{text:await AI.transcribe(s,S.audio(b.audio),{onUsage:services.runtime.onUsage,dataDir}),...(options.demoModel?{demo:true}:{})});
      }finally{release();}
    }
    if(b.audio!==undefined)S.fail('消息转文字不能另传音频');
    const m=messageById(S.text(b.messageId,100),'语音消息');
    S.chatAllowed(S.role(s,m.roleId));
    if(m.meta?.expired)S.fail('语音已过期，无法转文字',409,'MEDIA_EXPIRED');
    if(m.type!=='voice'||!m.meta?.audio||require('../engine/summary-history.cjs').isRecalled(m))S.fail('只有语音消息可以转文字');
    if(m.meta.transcript?.trim())return json(res,200,stateResponse(req,read,{text:m.meta.transcript,...(m.meta.transcriptSource==='demo'?{demo:true}:{})}));
    const transcript=await Voice.transcribeRecording(s,m,{mutate,onUsage:services.runtime.onUsage,dataDir,demoModel:options.demoModel,onStart:()=>reserveVoice(clientAddress)});
    return json(res,200,stateResponse(req,read,{text:transcript,...(options.demoModel?{demo:true}:{})}));
  }
  const speaking=new Map();
  function hasStoredSpeech(audio){
    if(!audio)return false;
    // An unmounted store cannot establish that an old recording was lost.
    if(Media.isAudioMediaUrl(audio)&&!dataDir)return true;
    const file=Media.resolveAudioBytes(dataDir,audio,{verifyMissing:true});
    if(file&&Media.sniffAudio(file.buffer))return true;
    if(!Media.isAudioMediaUrl(audio))S.fail('已存朗读音频无效',409,'INVALID_AUDIO');
    return false;
  }
  async function synthesizeMessage(s,m,r,spokenText){
    // The paid work belongs to the message, independent of any one HTTP connection.
    const audio=await AI.speak(s,spokenText,{onUsage:services.runtime.onUsage,voice:m.sender==='assistant'?Voice.resolveVoice(s,r):undefined,demoModel:options.demoModel,dataDir});
    mutate(latest=>{
      const message=latest.messages.find(x=>x.id===m.id);
      if(message?.meta?.expired?.kind==='voice')S.fail('语音已过期，无法播放',409,'MEDIA_EXPIRED');
      // Recall can change only the sender when the original text matches the system notice.
      if(!message||message.roleId!==m.roleId||message.sender!==m.sender||message.content!==m.content||message.type!==m.type||
        message.meta?.audio!==m.meta?.audio||require('../engine/summary-history.cjs').isRecalled(message))S.fail('消息在朗读期间已更改或删除',409,'CONFLICT');
      S.chatAllowed(S.role(latest,m.roleId));
      message.meta={...(message.meta||{}),audio};
    },{messages:{ids:[m.id],append:true}});
    return audio;
  }
  async function postVoiceSpeak(req,res,clientAddress,b){
    const s=readMeta(),m=messageById(S.text(b.messageId,100),'记录');
    if(m.meta?.expired?.kind==='voice')S.fail('语音已过期，无法播放',409,'MEDIA_EXPIRED');
    const r=S.role(s,m.roleId);
    S.chatAllowed(r);
    if(m.sender==='system'||require('../engine/summary-history.cjs').isRecalled(m))S.fail('系统提示不能朗读');
    if(m.type!=='text'||!m.content.trim())S.fail('只有文本消息可朗读');
    const spokenText=Voice.cleanSpeechText(m.sender==='assistant'?require('../engine/response.cjs').withoutThoughtTags(m.content):m.content);
    Voice.assertSpeechLength(spokenText,()=>AI.config(s,'tts'));
    if(hasStoredSpeech(m.meta?.audio))return json(res,200,stateResponse(req,read,{audio:m.meta.audio}));
    if(!spokenText)S.fail('语音文字不能为空');
    if(b.repairAudio!==undefined&&(!Media.isAudioMediaUrl(b.repairAudio)||b.repairAudio!==m.meta?.audio))S.fail('朗读音频已更改',409,'CONFLICT');
    let task=speaking.get(m.id);
    if(!task){
      const release=reserveVoice(clientAddress);
      task=synthesizeMessage(s,m,r,spokenText).finally(()=>{speaking.delete(m.id);release();});
      speaking.set(m.id,task);
    }
    const audio=await task;
    return json(res,200,stateResponse(req,read,{audio}));
  }
  return {
    getMessagesGlobalSearch,getMessages,postChatMediaThumbnail,postChat,postChatRetry,
    postMomentsGenerate,postVoiceTranscribe,postVoiceSpeak,
  };
}
module.exports={create};
