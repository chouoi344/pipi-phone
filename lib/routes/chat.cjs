// SPDX-License-Identifier: MIT
'use strict';
const AI=require('../providers.cjs');
const Voice=require('../engine/modules/voice.cjs');
const Media=require('../media-store.cjs');
const ModelImages=require('../engine/model-images.cjs');
const Models=require('../engine/models.cjs');
const Time=require('../engine/time.cjs');
const S=require('../state.cjs');
const {checkOwner,retryable}=require('../state/messages.cjs');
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
    return json(res,200,services.clientSync.globalSearch({query,limit,beforeId,group:u.searchParams.get('group')==='role'}));
  }
  function searchSource(res,u){
    const s=readMeta(),kind=u.searchParams.get('kind'),id=S.text(u.searchParams.get('id'),100);
    if(kind==='memory'){
      const role=S.role(s,S.text(u.searchParams.get('roleId'),100));
      // Re-read owner-visible records. A model's recall mask does not grant
      // access to a revoked, hidden, archived or deleted source.
      const card=!role.hidden&&!role.deleted&&require('../engine/memory-store.cjs').getCard(dataDir,s,role.id,id);
      if(card?.status==='active')return json(res,200,{item:{id,content:card.content,name:role.remark||role.name}});
    }else if(kind==='moment'){
      const item=s.moments.find(row=>row.id===id);
      if(item){
        if(item.authorId!=='me'){
          const friend=S.role(s,item.authorId);
          if(friend.deleted||friend.permissions?.hideTheirMoments||!require('../../public/moment-visibility.js').allows(item.visibility,'me'))S.fail('这条朋友圈已无法查看',403);
          S.momentAllowed(friend);
        }
        return json(res,200,{item:S.publicState(s).moments.find(row=>row.id===id)});
      }
    }else if(kind==='favorite'){
      const item=s.favorites.find(row=>row.id===id);
      if(item)return json(res,200,{item});
    }
    S.fail('原内容已删除或不可查看',404,'NOT_FOUND');
  }
  function transcript(res,roleId,timeZone){
    const s=readMeta(),r=S.role(s,roleId);
    // Use the exporting device's zone at each message's date, including DST.
    const pad=n=>String(n).padStart(2,'0');
    const stamp=at=>{
      const {year,month,day,hour,minute,second}=Time.parts(at,timeZone);
      return year+'-'+pad(month)+'-'+pad(day)+' '+pad(hour)+':'+pad(minute)+':'+pad(second);
    };
    const name=sender=>sender==='user'?s.profile.name||'我':sender==='assistant'?r.remark||r.name:'系统';
    const line=row=>{
      if(row.meta?.kind==='recalled')return '[消息已撤回]';
      if(row.type==='voice')return '[语音] '+(row.meta?.transcript||'');
      if(row.type==='image')return '[图片]';
      return row.content;
    };
    // A new projection, never a serialization of state, meta or a quote.
    const parts=[];
    let beforeId;
    do{
      const page=services.clientSync.page({roleId,beforeId,limit:100});
      parts.push(page.messages.map(m=>{
        const q=m.meta?.quote,quote=q?(q.unavailable?'[引用不可用]':q.type==='voice'?q.transcript||'[语音]':q.type==='image'?'[图片]':q.content):'';
        return stamp(m.createdAt)+'  '+name(m.sender)+'\n'+(quote?'引用｜'+quote+'\n':'')+line(m);
      }).join('\n\n'));
      beforeId=page.nextBeforeId;
    }while(beforeId);
    return json(res,200,{text:parts.reverse().join('\n\n')});
  }
  async function getMessages(res,u,p){
    if(p==='/api/messages/source')return searchSource(res,u);
    const roleId=S.text(u.searchParams.get('roleId'),100);if(!roleId)S.fail('请选择会话');
    if(p==='/api/messages/export'){
      // Never silently broaden a date range submitted by an older page.
      if(u.searchParams.has('from')||u.searchParams.has('to'))S.fail('请刷新页面后导出这位好友的完整聊天记录');
      return transcript(res,roleId,Time.validateTimezone(u.searchParams.get('timeZone')??'UTC'));
    }
    if(p==='/api/messages/by-id'){
      const ids=(u.searchParams.get('ids')||'').split(',');
      if(ids.length>100||!ids.every(id=>id&&id.length<=100)||new Set(ids).size!==ids.length)S.fail('请选择 1 到 100 条不同的消息');
      return json(res,200,services.clientSync.byIds(roleId,ids));
    }
    const limit=S.integer(Number(u.searchParams.get('limit')??50),1,100),beforeId=S.text(u.searchParams.get('beforeId')??undefined,100),query=S.text(u.searchParams.get('q')??undefined,1000).trim(),type=S.enumOf(u.searchParams.get('type')??'all',['all','image','payment','voice','forward','link']);
    const timestamp=key=>{const value=u.searchParams.get(key);if(value===null)return undefined;return S.integer(Number(value),0,8640000000000000);},from=timestamp('from'),to=timestamp('to');if(from!==undefined&&to!==undefined&&from>=to)S.fail('筛选时间范围无效');
    const aroundId=S.text(u.searchParams.get('aroundId')??undefined,100),afterId=S.text(u.searchParams.get('afterId')??undefined,100);
    if((aroundId||afterId)&&p!=='/api/messages')S.fail('请从聊天记录中定位消息');
    return json(res,200,services.clientSync.page({roleId,limit,beforeId,aroundId,afterId,...(p==='/api/messages/search'?{query,type,from,to}:{})}));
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
    const message=messageById(messageId);
    checkOwner(message,b.roleId);
    const preview=target(message);
    if(preview.animated||preview.message.meta?.thumb)return json(res,200,stateResponse(req,read));
    const result=mutate(state=>{const {message,animated}=target(S.find(state.messages,messageId,'消息'));if(animated)return;message.meta??={};if(!message.meta.thumb)message.meta.thumb=thumb;},{messages:{ids:[messageId],append:true}});
    return json(res,200,stateResponse(req,result.state));
  }
  function requirePrimary(state,role){
    if(!options?.demoModel&&!Models.hasReadyChatModel(state,{role}))S.fail('请先配好聊天主模型',422,'PROVIDER_UNCONFIGURED');
  }
  const receipt=()=>db.prepare('SELECT * FROM chat_receipts WHERE id=?');
  function consumed(id){
    const row=receipt().get(id);
    if(row?.invalid)S.fail('会话已清空，请核对聊天记录。',409,'REQUEST_EXPIRED');
    return row;
  }
  function postReceipts(req,res,b){
    const roleId=S.text(b.roleId,100),ids=b.requestIds;
    S.chatAllowed(S.role(readMeta(),roleId));
    if(!Array.isArray(ids)||!ids.length||ids.length>100||new Set(ids).size!==ids.length||
      ids.some(id=>typeof id!=='string'||!/^[-\w]{8,100}$/.test(id)))S.fail('请选择 1 到 100 个不同的请求');
    const receipts=ids.map(requestId=>{
      try{checkChatEpoch(req,requestId);}
      catch(e){if(e.code!=='CHAT_RESTORED')throw e;return {requestId,expired:true};}
      const row=receipt().get(requestId);
      if(row?.roleId!==roleId)return {requestId,accepted:false};
      return row.invalid?{requestId,expired:true}:{requestId,accepted:true,messageId:row.messageId};
    });
    return json(res,200,{receipts});
  }
  function changed(){S.fail('消息状态已变化，请返回聊天查看。',409,'FAILURE_CHANGED');}
  function postEditRetry(req,res,clientAddress,b){
    const roleId=S.text(b.roleId,100),oldId=S.text(b.messageId,100),failure=S.text(b.expectedFailureId,100);
    const requestId=S.text(b.requestId,100),text=S.text(b.text,16000).trim();
    if(!/^[-\w]{8,100}$/.test(requestId)||!failure||!oldId||!roleId||
      typeof b.keepMedia!=='boolean'||typeof b.keepQuote!=='boolean')S.fail('编辑请求无效');
    const {keepMedia,keepQuote}=b;
    const signature=digest(JSON.stringify(['edit',roleId,oldId,failure,text,keepMedia,keepQuote]));
    if(!req.headers['x-pipi-chat-epoch'])changed();
    checkChatEpoch(req,requestId);
    const previous=consumed(requestId);
    if(previous){
      if(previous.roleId!==roleId||previous.signature!==signature)S.fail('requestId 已用于其他消息',409,'REQUEST_REUSED');
      return json(res,200,stateResponse(req,read,{accepted:true,messageId:previous.messageId}));
    }
    const quoteId=keepQuote&&services.messageStore.byId(oldId)?.meta?.quote?.messageId;
    const {value:messageId}=mutate(s=>{
      checkChatEpoch(req,requestId);
      const old=s.messages.find(m=>m.id===oldId);
      if(!retryable(old)||old.roleId!==roleId||(old.failureId||old.id)!==failure||
        !['text','image','voice'].includes(old.type)||consumed(requestId))changed();
      if((services.runtime.isReplying||services.runtime.isBusy)?.(roleId))S.fail('对方正在回复，请稍后重试。',409,'CHAT_BUSY');
      const r=S.role(s,roleId);S.chatAllowed(r);requirePrimary(s,r);
      const img=keepMedia&&old.type!=='voice'&&(old.type==='image'?old.content:old.meta?.image);
      const meta={};
      if(keepMedia&&old.type!=='voice'){
        if(!img||old.meta?.expired||![img,old.meta?.thumb,old.meta?.modelImage].filter(Boolean).every(ref=>{const source=Media.resolveImageBytes(dataDir,ref);return source&&Media.sniffImage(source.buffer);}))S.fail('原图不可用，可移除图片后发送文字。',409,'MEDIA_EXPIRED');
        for(const key of ['thumb','modelImage','width','height','stickerId','stickerSemantic','caption'])if(old.meta?.[key]!==undefined)meta[key]=old.meta[key];
        if(text)meta.image=img;
      }
      if(!text&&!img)S.fail('请填写消息或保留图片');
      if(keepQuote){
        if(!quoteId||quoteId===oldId||quoteId!==old.meta?.quote?.messageId)changed();
        meta.quote=S.quote(s,roleId,quoteId);
      }
      if(old.type!=='voice'&&text===(old.type==='text'?old.content:'')&&Boolean(img)===Boolean(old.type==='image'||old.meta?.image)&&Boolean(old.meta?.quote)===keepQuote)
        S.fail('内容未修改，请直接重新发送');
      S.apply(s,'message.delete',{id:oldId});
      const next=S.message(s,r,'user',text||img,text?'text':'image',{status:'pending',clientRequestId:requestId,...(Object.keys(meta).length?{meta}:{})});
      // Keep the execution identity used to hash tool effects. Discard every
      // generated fragment and resume flag before binding the edited target.
      const runs=require('../engine/execution.cjs').data(s).runs;
      const prior=Object.values(runs).findLast(row=>row.roleId===roleId&&row.kind==='chat'&&row.targetId===oldId&&!row.jobId);
      if(prior)runs[prior.id]={id:prior.id,kind:'chat',roleId,jobId:'',targetId:next.id,status:'interrupted',
        createdAt:prior.createdAt,updatedAt:Date.now(),delivered:0};
      db.prepare('INSERT INTO requests(id,roleId,signature,messageId) VALUES(?,?,?,?)').run(requestId,roleId,signature,next.id);
      db.prepare('UPDATE chat_receipts SET replacesId=? WHERE id=?').run(oldId,requestId);
      return next.id;
    },{messages:{ids:[oldId,...(quoteId?[quoteId]:[])],references:true,sparse:true}});
    services.runtime.cancelPhotosForMessages([oldId]);
    services.runtime.enqueue(roleId,messageId,{retryContext:'current'});
    if(services.localMode)services.runtime.ensureLocalSchedule(roleId);
    return json(res,200,stateResponse(req,read,{accepted:true,messageId}));
  }
  async function postChat(req,res,clientAddress,b,originalChatMedia,auth,asynchronous=false){
    if(b.client_msg_id!==undefined){
      if(typeof b.client_msg_id!=='string'||!/^[-\w]{8,100}$/.test(b.client_msg_id)||b.requestId!==undefined&&b.requestId!==b.client_msg_id)
        S.fail('消息编号无效或不一致');
      b.requestId=b.client_msg_id;
    }
    function accepted(id,replayed=false){
      const run=asynchronous?services.generations.lookup(id):null;
      const extra=run?{run_id:run.run_id,client_msg_id:run.client_msg_id,assistant:run}:{};
      return json(res,asynchronous?202:200,stateResponse(req,read,{...(!replayed||run?{accepted:true}:{}),messageId:id,...extra,...(replayed?{replayed}:{})}));
    }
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
    let existing=consumed(requestId);
    let modelImage,dimensions;
    if(img&&!existing){
      const cleared=services.getMeta('chatCleared:'+roleId);
      dimensions=await inspectImage(img,/^data:image\//.test(originalChatMedia.image));
      modelImage=await ModelImages.prepare(dataDir,img);
      authorized(req,true);assertWritable();
      if(epoch!==services.getMeta('chatEpoch'))S.fail('聊天资料已恢复，请先核对聊天记录，再确认是否补发。',409,'CHAT_RESTORED');
      if(cleared!==services.getMeta('chatCleared:'+roleId))S.fail('会话已清空，请核对聊天记录。',409,'REQUEST_EXPIRED');
      existing=consumed(requestId);
    }
    if(existing){
      // Older clients signed the media text before it was moved to a file.
      let matches=existing.signature===signature||existing.signature===null;
      if(!matches&&(originalChatMedia.image!==b.image||originalChatMedia.audio!==b.audio)){
        const original={...signatureBody,img:S.image(originalChatMedia.image),...(audio?{audio:S.audio(originalChatMedia.audio)}:{})};
        matches=existing.signature===digest(JSON.stringify(original));
      }
      if(existing.roleId!==roleId||!matches)S.fail('requestId 已用于其他消息',409,'REQUEST_REUSED');
      return accepted(existing.messageId,true);
    }
    services.chatStorageLow(true);
    let messageId;
    mutate(s=>{
      const r=S.role(s,roleId),meta={...variants,...dimensions};
      S.chatAllowed(r);
      requirePrimary(s,r);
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
      if(asynchronous)services.generations.start(m,requestId,auth?.user_id);
    },{messages:{roleId,ids:quoteId?[quoteId]:[],append:true}});
    services.runtime.enqueue(roleId,messageId);
    return accepted(messageId);
  }
  async function postChatRetry(req,res,clientAddress,b,auth){
    if(req.headers?.['x-pipi-chat-epoch'])checkChatEpoch(req);
    const meta=readMeta(),m=messageById(b.messageId);
    checkOwner(m,b.roleId);
    if(m.meta?.expired)S.fail('聊天媒体已过期，请重新发送',409,'MEDIA_EXPIRED');
    S.chatAllowed(S.role(meta,m.roleId));
    if(!retryable(m))S.fail('只有失败或停止的回复可以重试');
    const retryContext=b.retryContext===undefined?undefined:S.enumOf(b.retryContext,['original','current']);
    mutate(s=>{
      if((services.runtime.isReplying||services.runtime.isBusy)?.(m.roleId))S.fail('对方正在回复，请稍后重试。',409,'CHAT_BUSY');
      const live=S.find(s.messages,b.messageId);
      if(b.expectedFailureId!==undefined&&(live.failureId||live.id)!==b.expectedFailureId)changed();
      delete live.failureId;delete live.replyStopped;
      requirePrimary(s,S.role(s,live.roleId));
      live.status='pending';
      services.generations?.retry(live.id);
      delete live.error;
      if(s.engine.summaries[live.roleId]?.coveredUntil>=live.createdAt)delete s.engine.summaries[live.roleId];
    },{messages:{ids:[b.messageId],append:true}});
    services.runtime.enqueue(m.roleId,m.id,{retryContext:retryContext||'original'});
    return json(res,200,stateResponse(req,read,{accepted:true,messageId:m.id}));
  }
  function momentInvitation(req,roleId,requestId){
    if(requestId===undefined)return; // Older clients have no request ID.
    if(typeof requestId!=='string'||!/^[-\w]{8,100}$/.test(requestId))S.fail('提交编号无效');
    const epoch=checkChatEpoch(req),id='invite:'+requestId,signature=digest(roleId);
    function published(){
      const row=db.prepare('SELECT signature FROM draft_receipts WHERE epoch=? AND id=?').get(epoch,id);
      if(row&&row.signature!==signature)S.fail('提交编号已用于其他内容',409,'DRAFT_CHANGED');
      return Boolean(row);
    }
    return {id,published,claim(){
      // Called only in the transaction that saves the post. Rollback or
      // failed generation leaves this request available for another attempt.
      if(published())return false;
      db.prepare('INSERT INTO draft_receipts(epoch,id,signature) VALUES(?,?,?)').run(epoch,id,signature);
      return true;
    }};
  }
  async function postMomentsGenerate(req,res,clientAddress,b){
    LocalModePolicy.assertRoute(services.localMode,'POST','/api/moments/generate');
    rate('ai:'+clientAddress,40);const s=readMeta(),r=S.role(s,S.text(b.roleId,100));S.momentAllowed(r);
    // Reject here what the background run would reject, so the page is never told an impossible post was accepted.
    require('../engine/modules/life-moments.cjs').eligible(s,r.id);
    const invitation=momentInvitation(req,r.id,b.requestId);
    if(!invitation?.published())await Models.resolveChat(s,'chat',{role:r});
    if(!invitation?.published()&&!services.runtime.initiate(r.id,{kind:'moment',invitation,instruction:'沿用角色原文的身份、世界观和说话方式，写一条公开朋友圈动态，篇幅和排版按人设，保护私聊隐私。只输出正文，不用文字假装调用应用工具。'}))S.fail('该好友正在回复，请稍后再试',409,'CHAT_BUSY');
    return json(res,200,stateResponse(req,read,{accepted:true}));
  }
  function reserveVoice(clientAddress){
    rate('ai:'+clientAddress,40);
    if(services.inFlight-services.backgroundInFlight+services.runtime.active>=8)S.fail('模型服务正忙，请稍后再试',429,'PROVIDER_BUSY');
    services.inFlight++;
    return ()=>{services.inFlight--;};
  }
  async function postVoiceTranscribe(req,res,clientAddress,b){
    const signal=require('./request-signal.cjs').requestSignal(req,res);
    const s=readMeta();
    if(b.messageId===undefined){
      if(b.roleId!==undefined)S.chatAllowed(S.role(s,S.text(b.roleId,100)));
      const release=reserveVoice(clientAddress);
      try{
        return json(res,200,{text:await AI.transcribe(s,S.audio(b.audio),{signal,onUsage:services.runtime.onUsage,dataDir}),...(options.demoModel?{demo:true}:{})});
      }finally{release();}
    }
    if(b.audio!==undefined)S.fail('消息转文字不能另传音频');
    const m=messageById(S.text(b.messageId,100),'语音消息');
    checkOwner(m,b.roleId);
    S.chatAllowed(S.role(s,m.roleId));
    if(m.meta?.expired)S.fail('语音已过期，无法转文字',409,'MEDIA_EXPIRED');
    if(m.type!=='voice'||!m.meta?.audio||require('../engine/summary-history.cjs').isRecalled(m))S.fail('只有语音消息可以转文字');
    if(m.meta.transcript?.trim())return json(res,200,stateResponse(req,read,{text:m.meta.transcript,...(m.meta.transcriptSource==='demo'?{demo:true}:{})}));
    const transcript=await Voice.transcribeRecording(s,m,{mutate,signal,onUsage:services.runtime.onUsage,dataDir,demoModel:options.demoModel,onTranscript:services.runtime.observeChatIntent,onStart:()=>reserveVoice(clientAddress)});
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
  function postVoiceHeard(res,b){
    const id=S.text(b.messageId,100);
    mutate(s=>{
      const message=S.find(s.messages,id,'语音消息');
      checkOwner(message,S.text(b.roleId,100));
      if(message.type!=='voice'||message.sender!=='assistant'||!message.meta?.audio||message.meta.expired)S.fail('只有收到的有效语音可以标记为已听');
      delete message.meta.voiceUnread;
    },{messages:{ids:[id],sparse:true}});
    return json(res,200,{ok:true});
  }
  async function postVoiceSpeak(req,res,clientAddress,b){
    const s=readMeta(),m=messageById(S.text(b.messageId,100),'记录');
    checkOwner(m,b.roleId);
    if(m.meta?.expired?.kind==='voice')S.fail('语音已过期，无法播放',409,'MEDIA_EXPIRED');
    const r=S.role(s,m.roleId);
    S.chatAllowed(r);
    if(m.sender==='system'||require('../engine/summary-history.cjs').isRecalled(m))S.fail('系统提示不能朗读');
    if(m.type!=='text'||!m.content.trim())S.fail('只有文本消息可朗读');
    const raw=m.sender==='assistant'?require('../engine/response.cjs').withoutThoughtTags(m.content):m.content;
    const spokenText=Voice.cleanSpeechText(raw,()=>Voice.speechModel(s));
    if(hasStoredSpeech(m.meta?.audio)){
      Voice.assertSpeechLength(spokenText,()=>Voice.speechModel(s),{cached:true});
      return json(res,200,stateResponse(req,read,{audio:m.meta.audio}));
    }
    Voice.assertSpeechLength(spokenText,()=>AI.config(s,'tts'));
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
    getMessagesGlobalSearch,getMessages,postChatMediaThumbnail,postChat,postChatRetry,postEditRetry,postReceipts,
    postMomentsGenerate,postVoiceTranscribe,postVoiceSpeak,postVoiceHeard,
  };
}
module.exports={create};
