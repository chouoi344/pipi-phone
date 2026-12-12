// SPDX-License-Identifier: MIT
'use strict';
const AI=require('../providers.cjs');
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
    const meta=readMeta(),m=messageById(b.messageId);
    if(m.meta?.expired)S.fail('聊天媒体已过期，请重新发送',409,'MEDIA_EXPIRED');
    S.chatAllowed(S.role(meta,m.roleId));
    if(m.sender!=='user'||m.status!=='error')S.fail('只有失败的用户消息可以重试');
    mutate(s=>{
      const m=S.find(s.messages,b.messageId);
      m.status='pending';
      delete m.error;
      if(s.engine.summaries[m.roleId]?.coveredUntil>=m.createdAt)delete s.engine.summaries[m.roleId];
    },{messages:{ids:[b.messageId],append:true}});
    services.runtime.enqueue(m.roleId,m.id,{sessionHash:auth?.hash});
    return json(res,200,stateResponse(req,read,{accepted:true,messageId:m.id}));
  }
  async function postMomentsGenerate(req,res,clientAddress,b){
    LocalModePolicy.assertRoute(services.localMode,'POST','/api/moments/generate');
    rate('ai:'+clientAddress,40);const s=readMeta(),r=S.role(s,S.text(b.roleId,100));S.momentAllowed(r);
    // Reject here what the background run would reject, so the page is never told an impossible post was accepted.
    require('../engine/modules/life-moments.cjs').eligible(s,r.id);await Models.resolveChat(s,'chat');
    if(!services.runtime.initiate(r.id,{kind:'moment',instruction:'沿用角色原文的身份、世界观和说话方式，写一条简短自然的公开朋友圈动态（不是私聊回复，不要对着“你”对话，不要使用 [轻笑]/[耳语] 等语音或动作标签）。只输出正文，不用文字假装调用应用工具。'}))S.fail('该好友正在回复，请稍后再试',409,'CHAT_BUSY');
    return json(res,200,stateResponse(req,read,{accepted:true}));
  }
  // Share only the inference and atomic write. Each caller keeps its own
  // response format and sync cursor. Failed work never blocks a later retry.
  const transcribing=new Map();
  async function transcribeMessage(s,m){
    const understanding=await AI.understandVoice(s,m.meta.audio,{onUsage:services.runtime.onUsage,dataDir});
    const transcript=understanding.text.trim();
    if(!transcript)S.fail('语音未识别出文字，请重试',502,'PROVIDER_RESPONSE');
    mutate(latest=>{
      S.chatAllowed(S.role(latest,m.roleId));
      const current=S.find(latest.messages,m.id,'语音消息');
      if(current.roleId!==m.roleId||current.type!=='voice'||current.meta?.audio!==m.meta.audio)S.fail('语音消息已更改，请重试',409,'CONFLICT');
      Object.assign(current.meta,{transcript,contentEmotion:understanding.contentEmotion,voiceEmotion:understanding.voiceEmotion});
      current.meta.transcriptSource=options.demoModel?'demo':'provider';
    },{messages:{ids:[m.id],append:true}});
    return transcript;
  }
  async function postVoiceTranscribe(req,res,clientAddress,b){
    rate('ai:'+clientAddress,40);
    if(services.inFlight-services.backgroundInFlight+services.runtime.active>=8)S.fail('模型服务正忙，请稍后再试',429,'PROVIDER_BUSY');
    services.inFlight++;
    try{
    const s=readMeta();
    if(b.messageId===undefined){
      if(b.roleId!==undefined)S.chatAllowed(S.role(s,S.text(b.roleId,100)));
      return json(res,200,{text:await AI.transcribe(s,S.audio(b.audio),{onUsage:services.runtime.onUsage,dataDir}),...(options.demoModel?{demo:true}:{})});
    }
    if(b.audio!==undefined)S.fail('消息转文字不能另传音频');
    const m=messageById(S.text(b.messageId,100),'语音消息');
    S.chatAllowed(S.role(s,m.roleId));
    if(m.meta?.expired)S.fail('语音已过期，无法转文字',409,'MEDIA_EXPIRED');
    if(m.type!=='voice'||!m.meta?.audio)S.fail('只有语音消息可以转文字');
    if(m.meta.transcript?.trim())return json(res,200,stateResponse(req,read,{text:m.meta.transcript,...(m.meta.transcriptSource==='demo'?{demo:true}:{})}));
    let task=transcribing.get(m.id);
    if(!task){
      task=transcribeMessage(s,m).finally(()=>transcribing.delete(m.id));
      transcribing.set(m.id,task);
    }
    const transcript=await task;
    return json(res,200,stateResponse(req,read,{text:transcript,...(options.demoModel?{demo:true}:{})}));
    }finally{services.inFlight--;}
  }
  async function postVoiceSpeak(req,res,clientAddress,b){
    rate('ai:'+clientAddress,40);
    if(services.inFlight-services.backgroundInFlight+services.runtime.active>=8)S.fail('模型服务正忙，请稍后再试',429,'PROVIDER_BUSY');
    services.inFlight++;
    try{
    const s=readMeta(),m=messageById(b.messageId,'记录'),r=S.role(s,m.roleId);
    S.chatAllowed(r);
    if(m.meta?.expired?.kind==='voice')S.fail('语音已过期，无法播放',409,'MEDIA_EXPIRED');
    if(m.sender==='system')S.fail('系统提示不能朗读');
    if(m.type!=='text'||!m.content.trim())S.fail('只有文本消息可朗读');
    const voiceMod=require('../engine/modules/voice.cjs');
    const spokenText=voiceMod.cleanSpeechText(m.content);
    const audio=await AI.speak(s,spokenText,{onUsage:services.runtime.onUsage,voice:m.sender==='assistant'?voiceMod.resolveVoice(s,r):undefined,demoModel:options.demoModel,dataDir});
    const result=mutate(latest=>{
      S.chatAllowed(S.role(latest,m.roleId));
      const message=latest.messages.find(x=>x.id===m.id);
      // Recall can change only the sender when the original text matches the system notice.
      if(!message||message.roleId!==m.roleId||message.sender!==m.sender||message.content!==m.content||message.type!==m.type)S.fail('消息在朗读期间已更改或删除',409,'CONFLICT');
      if(message.meta?.expired?.kind==='voice')S.fail('语音已过期，无法播放',409,'MEDIA_EXPIRED');
      message.meta={...(message.meta||{}),audio};
    },{messages:{ids:[m.id],append:true}});
    return json(res,200,stateResponse(req,result.state,{audio}));
    }finally{services.inFlight--;}
  }
  return {
    getMessagesGlobalSearch,getMessages,postChatMediaThumbnail,postChat,postChatRetry,
    postMomentsGenerate,postVoiceTranscribe,postVoiceSpeak,
  };
}
module.exports={create};
