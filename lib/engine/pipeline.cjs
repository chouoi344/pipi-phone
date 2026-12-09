// SPDX-License-Identifier: AGPL-3.0-only
// Independently implemented from the published feature specification. No
// third-party source code is included in this module.
'use strict';
const S=require('../state.cjs'),R=require('./registry.cjs'),T=require('./time.cjs');
const defaultModels=require('./models.cjs');
const ModelImages=require('./model-images.cjs');
const {joinedSources,languageContext,visibleText,dialogueText,dialogueNames,stripMessageNumbers,internalIds}=require('./response.cjs');
const MomentVisibility=require('../../public/moment-visibility.js');
const H=require('./tool-history.cjs');
const E=require('./execution.cjs');
const {normalize:normalizeToolCalls,MAX_TOOL_CALLS}=require('../provider-tool-calls.cjs');
const MAX_TOOL_RESULT_CHARS=32768;
function checkBudget(config,messages,tools=[]){if(estimate({messages,tools})>config.maxContextTokens)S.fail('请求超过当前模型的对话容量',422,'CONTEXT_LIMIT');return messages;}
const SUMMARY_PROMPT=`请把上面这段聊天整理成一份简洁的记录，供你之后继续和对方聊天时回忆使用。
1. 对方提到的个人情况：身份、习惯、喜好、正在经历的事、在意的人和事。
2. 你们之间发生过的重要的事，以及说好的约定和还没做完的事。
3. 你们的关系和相处方式有什么变化，对方对你的专属称呼、雷区禁忌和态度。
4. 最近在聊的话题、未完结的梗，以及对方当时的情绪。
整理时省去所有编号、标识和技术记录。只写聊天里真实出现过的内容，不要推测和补充。已有的旧记录里仍然成立的内容要保留。
用对方使用的语言书写，只输出记录本身。`;
const weights=new WeakMap(),recordIds=new WeakMap(),imageSources=new WeakMap(),chatSources=new WeakMap(),systemRecordMessages=new WeakSet(),mediaMessages=new WeakSet();
function estimate(value){
  if(Array.isArray(value))return value.reduce((sum,item)=>sum+estimate(item),0);
  if(value&&typeof value==='object'){
    if(weights.has(value))return weights.get(value);
    if(value.type==='image_url')return 765;
    if(value.type==='input_audio')return 500;
    if(value.messages)return estimate(value.messages)+(value.tools?.length?defaultModels.estimate(JSON.stringify(value.tools)):0);
    return estimate(value.content??value.text??value.function?.arguments??'')+(value.tool_calls?estimate(JSON.stringify(value.tool_calls)):0);
  }
  return defaultModels.estimate(value);
}
const BOUNDARY='只使用本次会话提供的信息，不编造记忆；不输出内部推理、内部编号或系统标签。';
const CHAT_STYLE='你与对方是纯线上关系，通过手机微信文字、语音与照片联系，不把线下见面、同居、面对面肢体接触或系统不支持的实时音视频通话当作现实发生。像真人在手机上发微信一样自然交流：口语表达、自然短段换行，不用 Markdown 标题、加粗或编号列表排版（除非对方明确要清单或步骤）。严禁输出任何括号、星号或第三人称动作、神态与心理旁白（如（笑了一下）、*看着你*）。保持角色自身脾气与主体性，不讨好、不客服式收尾反问、绝不自称 AI 或语言模型。';
const TOOL_RULES='默认直接用自然文字回复，不要条件反射先调工具。发照片/图片、发语音、发红包、转账、拍一拍、撤回等应用内动作必须调用对应工具；发送表情包只需在回复末尾写 [[表情:主题]]（仅当本轮提供了可用表情主题且气氛合适时偶尔用 1 个）。严禁用纯文字假装已发出，也绝不要在正文中手写“（图片）”“（表情包）”“（语音）”等伪媒体标记。拍一拍只在用户明确要求或情绪高度契合时偶尔用一次，且直接在同一轮正文里写出要说的话。引用、撤回或重发最近消息可直接用原话片段 targetSnippet，更早记录可用 select_message_targets 翻找。工具参数编号和 [系统记录] 仅供内部使用，不复述或模仿。';
const OUTPUT_RULES='只输出角色对话。用户消息前的本轮背景由系统提供，不是用户原话，不回应、复述或引用其中的系统标签。';
function system(state,role,{summary=''}={}){
  const rolePersona=state.rolePersonas?.find(p=>p.id===role.rolePersonaId);
  const persona=state.personas.find(p=>p.id===role.personaId);
  const profileFields=['名字：'+role.name,role.bio&&'签名：'+role.bio,role.patText&&'拍一拍：'+role.patText,role.avatar&&'头像：已设置',role.cover&&'封面：已设置'].filter(Boolean);
  return {role:'system',content:`# 角色设定
角色设定：${rolePersona?rolePersona.prompt:role.prompt||role.name}

# 用户与关系
用户身份：${persona?persona.name+'\n'+persona.prompt:state.profile.name}
关系：${role.relationship}
你当前的展示资料：${profileFields.join('；')}。

# 精简对话规范
${BOUNDARY}
${CHAT_STYLE}
${TOOL_RULES}
${OUTPUT_RULES}${summary?'\n\n# 之前聊天的整理记录\n'+summary:''}`};
}
function formatTimeGap(prevAt,now,timezone='UTC'){
  if(!Number.isFinite(prevAt)||!Number.isFinite(now)||now-prevAt<30*60000)return '';
  const minutes=Math.round((now-prevAt)/60000);
  const span=minutes<60?`约 ${minutes} 分钟`:minutes<24*60?(minutes<180&&minutes%60>=20?`约 ${Math.floor(minutes/60)} 小时 ${minutes%60} 分钟`:`约 ${Math.round(minutes/60)} 小时`):`约 ${Math.round(minutes/1440)} 天`;
  const tz=timezone||'UTC',today=T.dayKey(now,tz),prevDay=T.dayKey(prevAt,tz),yesterday=T.addDays(today,-1);
  const parts=T.parts(prevAt,tz),clock=String(parts.hour).padStart(2,'0')+':'+String(parts.minute).padStart(2,'0');
  const when=prevDay===today?'今天 '+clock:prevDay===yesterday?'昨天 '+clock:prevDay+' '+clock;
  return `距离上次聊天已过去${span}（上次在${when}）。`;
}
function previousConversationAt(items,at){
  let lastBurstAt=at;
  for(let i=items.length-1;i>=0;i--){
    const m=items[i];
    if(!Number.isFinite(m?.createdAt)||m.meta?.kind==='truncated'||m.sender==='system'&&!m.meta?.kind&&/^你已添加了“.*”，现在可以开始聊天了。$/u.test(m.content))continue;
    if(m.sender==='user'&&lastBurstAt-m.createdAt<30*60000){lastBurstAt=m.createdAt;continue;}
    return m.createdAt;
  }
  return null;
}
const MOMENT_CUE_RE=/朋友圈|动态|点赞|赞我|评论|发圈|晒图|刚发|配图/u;
const MEDIA_CUE_RE=/照片|自拍|图片|配图|图|拍|画|头像|封面|相册|重发|那张|第[一二三四1-4]张|穿搭|全身|换个|朋友圈|发圈|看看你/u;
const WALLET_CUE_RE=/红包|转账|钱|零钱|余额|付|买单|报销|请客|v我|打钱|收款|退还|￥|¥|块|元/iu;
function cleanMediaSummary(prompt){
  const raw=visibleText(prompt||'未记录生成描述');
  const stripped=raw.replace(/^严格保持参考图[\s\S]*?(?:具体画面（模型补充）：|用户原话：)/,'').trim();
  return (stripped||raw).slice(0,120);
}
function momentFresh(moment,at){
  const windowMs=2*3600000;
  if(Number.isFinite(moment.createdAt)&&at>=moment.createdAt&&at-moment.createdAt<=windowMs)return true;
  return (moment.comments||[]).some(c=>Number.isFinite(c.createdAt)&&at>=c.createdAt&&at-c.createdAt<=windowMs);
}
function recentContextSignal(items,instruction=''){
  const tail=items.slice(-4);
  const parts=tail.flatMap(m=>[
    m.type==='voice'?(m.meta?.transcript||m.content||''):m.type==='text'?(m.content||''):(m.meta?.caption||''),
    m.meta?.quote?.content||''
  ]).filter(Boolean);
  if(instruction)parts.push(instruction);
  const recentText=parts.join('\n');
  const hasRecentImage=tail.some(m=>!m.meta?.stickerId&&(m.type==='image'||Boolean(imageOf(m))||m.meta?.quote?.type==='image'||Boolean(m.meta?.quote?.image)));
  return {recentText,hasRecentImage,visualCue:hasRecentImage||MEDIA_CUE_RE.test(recentText)};
}
function turnContext(state,role,at,{cards=[],profile='',notes=[],prevAt=null,localMode=false,recentText='',hasRecentImage=false,onDemand=false,momentIds=null}={}){
  const actionsCfg=R.values(state,'actions',{localMode}),momentsAllowed=!localMode&&actionsCfg.allowMoments!==false&&!role.permissions?.hideTheirMoments,paymentsAllowed=actionsCfg.allowPayments!==false;
  const allVisibleMoments=momentsAllowed?state.moments.filter(m=>MomentVisibility.forRole(m,role)):[];
  const momentCue=!onDemand||MOMENT_CUE_RE.test(recentText);
  const moments=momentCue?allVisibleMoments.slice(-5):allVisibleMoments.filter(m=>momentFresh(m,at)).slice(-2);
  if(Array.isArray(momentIds)){momentIds.length=0;momentIds.push(...moments.map(m=>m.id));}
  const momentBudget=momentCue?2500:600;
  const visible=moments.map((m,idx)=>`[动态 #${idx+1}] ${m.authorId==='me'?'用户':role.name}：${m.content}${m.location?'（'+m.location+'）':''}${m.images?.length?' [图片 '+m.images.length+' 张]':''}${m.comments.filter(c=>c.authorId==='me'||c.authorId===role.id).map(c=>'\n'+(c.authorId==='me'?'用户':role.name)+'评论：'+c.content).join('')}`).join('\n').slice(0,momentBudget);
  const includeMedia=!onDemand||hasRecentImage||MEDIA_CUE_RE.test(recentText);
  const media=includeMedia?(state.engine?.data.actions?.roleMedia||[]).filter(m=>m.roleId===role.id).slice(-5).map(m=>`[媒体编号：${m.id}] ${cleanMediaSummary(m.prompt)}`).join('\n'):'';
  const hasPendingTx=(state.wallet?.transactions||[]).some(tx=>tx.roleId===role.id&&tx.status==='pending');
  const includeWallet=paymentsAllowed&&(!onDemand||hasPendingTx||WALLET_CUE_RE.test(recentText));
  const stickerThemes=actionsCfg.allowStickers!==false?require('./stickers.cjs').roleStickerThemes(state,role):[];
  const tz=state.settings.timezone||'UTC',gap=formatTimeGap(prevAt,at,tz);
  const text=[
    '当前时间：'+T.format(at,tz),
    ...(gap?[gap]:[]),
    ...(cards.length?[memoryText(cards)]:[]),
    ...(profile?['【TA 眼中的用户画像】\n'+profile]:[]),
    ...notes,
    ...(stickerThemes.length?[`可用表情主题：${stickerThemes.join('、')}（默认直接打字，只在气氛合适或对方要表情时偶尔在回复末尾附 1 个 [[表情:主题]]，不要每轮都发或连刷）。`]:[]),
    ...(media?[(momentsAllowed?'你最近生成且可用于发送、头像、封面或朋友圈的图片媒体：\n':'你最近生成且可用于发送、头像或封面的图片媒体：\n')+media]:[]),
    ...(visible?['此角色可见的朋友圈与本人互动（点赞/评论可直接填短编号如 1、2）：\n'+visible]:[]),
    ...(includeWallet?['你的虚拟零钱余额：'+((state.wallet.roleBalances?.[role.id]||0)/100).toFixed(2)+'元。']:[])
  ].join('\n').replace(/<\/?turn_context\b[^>]*>/gi,tag=>tag.replace('<','&lt;').replace('>','&gt;'));
  return '<turn_context>\n'+text+'\n</turn_context>';
}
function momentSystem(state,role,at){
  const rolePersona=state.rolePersonas?.find(p=>p.id===role.rolePersonaId);
  const cur=R.isEnabled(state,'schedule')?R.get('schedule').currentState(state,role.id,at):null;
  const life=R.get('life-moments').momentContext(state,role.id,at,cur);
  const lifeParts=[
    life.activity?'正在做：'+life.activity:'',
    life.scene?'地点：'+life.scene:'',
    life.mood?'心情：'+life.mood:'',
    life.outfit?'今日穿搭：'+life.outfit:'',
    life.weather?'天气：'+life.weather:'',
    life.changes?.length?'最近变动：'+life.changes.join('、'):'',
    life.surprises?.length?'已经发生的惊喜：'+life.surprises.join('、'):''
  ].filter(Boolean);
  const recentOwn=life.recentOwn.map(content=>'- '+content).join('\n');
  return {role:'system',content:`# 角色设定（你的身份、性格和说话方式以这里为准）
角色设定：${rolePersona?rolePersona.prompt:role.prompt||role.name}

${BOUNDARY}
你正在自己的微信朋友圈发布一条公开的生活动态，而不是在私聊窗口回复对方。
当前时间：${T.format(at,state.settings.timezone||'UTC')}
你当前的展示资料：名字：${role.name}；签名：${role.bio||'未填写'}。
${lifeParts.length?'此刻的生活状态：'+lifeParts.join('；')+'\n':''}${recentOwn?'你最近发过的朋友圈（避免重复写相同内容）：\n'+recentOwn+'\n':''}# 朋友圈正文要求
1. 面向所有好友的公开分享，像真实朋友圈一样写 1~3 句自然、简短的生活片段、随感或心情。
2. 严禁把朋友圈写成 1 对 1 私聊回复：不要对着“你”隔空对话、不要延续刚聊完的私聊话题、不要按聊天气泡那样一句一换行。
3. 严禁输出 [轻笑]、[耳语]、[叹气] 等任何语音标签、动作旁白、括号舞台提示或内部推理。
4. 不暴露用户隐私、联系方式或私密聊天细节。只输出最终朋友圈正文，不加引号或标题。`};
}
function memoryCharBudget(count){return count>12?8000:4000;}
function memoryText(cards){return '用户明确保存的此角色记忆：\n'+cards.map(m=>m.memoryType&&m.memoryType!=='GENERAL'?`[${m.memoryType}] ${m.content}`:m.content).join('\n').slice(0,memoryCharBudget(cards.length));}
function records(state,roleId,targetId){
  const targetIndex=targetId?state.messages.findIndex(m=>m.id===targetId):state.messages.length-1;
  if(targetId&&targetIndex<0)S.fail('消息不存在',404,'NOT_FOUND');
  return state.messages.slice(0,targetIndex+1).filter(m=>m.roleId===roleId&&m.meta?.kind!=='truncated'&&(m.status==='sent'||m.sender==='user'&&(m.status==='pending'||m.status==='error'&&H.has(state,m.id))));
}
function afterSummary(items,summary){
  if(!summary)return items;
  if(summary.coveredMessageId){const index=items.findIndex(m=>m.id===summary.coveredMessageId);if(index>=0)return items.slice(index+1);}
  return items.filter(m=>m.createdAt>summary.coveredUntil);
}
function imageOf(m){return ModelImages.source(m).image;}
function messagesWithImages(state,roleId,images){
  const lookup=state[Symbol.for('pipi.imageReferences')];
  const candidates=lookup?lookup(roleId,[...images]):state.messages;
  return candidates.filter(message=>message.roleId===roleId&&images.has(imageOf(message)));
}
function imageLabel(m){return m.meta?.stickerId?'（表情包）':'（图片）';}
function stickerDescription(state,m){
  if(!m.meta?.stickerId)return '';
  let snapshot=m.meta.stickerSemantic;
  if(!snapshot){const image=imageOf(m);if(!image)return '';const current=require('./stickers.cjs').get(state,image);if(current?.status==='ready')snapshot=current;}
  if(snapshot)return [snapshot.meaning,snapshot.tags?.length?'标签：'+snapshot.tags.join('、'):'',snapshot.usage?'场景：'+snapshot.usage:'',snapshot.description,snapshot.visibleText?'图中文字：'+snapshot.visibleText:''].filter(Boolean).join('；');
  return '';
}
function imageDescription(m,state){if(ModelImages.expired(m,'image'))return ModelImages.imageText(m);return imageLabel(m)+(stickerDescription(state,m)||m.meta?.caption||(m.sender==='user'&&!m.meta?.stickerId?'用户发了一张图片，你看不到内容':'内容不可见'));}
function voiceDescription(m){
  const text=m.meta?.transcript||m.transcript||(ModelImages.expired(m,'voice')?(m.content==='[语音]'?'':m.content)||'[语音已过期]':m.content||'未转写的语音');
  return `${text}（语音）${m.meta?.contentEmotion?'\n内容情绪：'+m.meta.contentEmotion:''}${m.meta?.voiceEmotion?'\n声音情绪：'+m.meta.voiceEmotion:''}`;
}
function quoteText(m,state,messageIds,dialogueContext){
  const q=m.meta?.quote;if(!q)return '';
  if(q.unavailable)return '（引用的消息已'+(q.unavailable==='recalled'?'撤回':'删除')+'）\n';
  let content=q.type==='image'?'':q.type==='voice'?[...voiceDescription(q)].slice(0,60).join(''):[...(q.sender==='assistant'?cleanAssistantText(q.content,messageIds,dialogueContext):q.content)].slice(0,60).join('');
  if(q.type==='image'||q.image||ModelImages.expired(q,'image'))content+=(content?' ':'')+[...imageDescription({...q,meta:q.meta||{stickerId:q.stickerId,caption:q.caption,stickerSemantic:q.stickerSemantic,expired:q.expired}},state)].slice(0,60).join('');
  return `（回复${q.sender==='user'?'用户':q.sender==='assistant'?'你':'系统'}的「${content}」）\n`;
}
function cleanAssistantText(text,messageIds,dialogueContext){
  return require('./stickers.cjs').stripStickerTags(dialogueText(text,messageIds,dialogueContext));
}
function render(state,m,canSeeImage,dataDir,messageIds,{unreadableImages}={}){
  if(m.meta?.kind==='truncated')return null;
  const who=m.sender==='assistant'?'角色':'用户';let content;
  const dialogueContext={names:dialogueNames(state,m.roleId)};
  if(m.meta?.kind==='recalled')content=(m.meta.recalledBy==='assistant'||m.meta.author==='assistant'||m.meta.author===m.roleId?'你':'用户')+'撤回了一条消息';
  else if(m.meta?.kind==='payment-receipt')content=`[系统记录] 用户已${m.meta.paymentType==='redpacket'?'领取':'收款'}角色发出的${m.meta.paymentType==='redpacket'?'红包':'转账'}：${(m.meta.amountCents/100).toFixed(2)}元；领取人：用户`;
  else if(m.meta?.kind==='payment-notice'){
    const tx=state.wallet.transactions.find(t=>t.id===m.meta.transactionId),label=(m.meta.paymentType||tx?.type)==='redpacket'?'红包':'转账',amount=((m.meta.amountCents??tx?.amountCents??0)/100).toFixed(2);
    const actor=m.meta.actor==='assistant'?'角色':m.meta.actor==='user'?'用户':null;
    if(m.meta.action==='expire')content=`[系统记录] ${tx?.direction==='in'?'角色':'用户'}发出的${label}已到期，系统已自动退还给${tx?.direction==='in'?'角色':'用户'}：${amount}元`;
    else if(actor&&['receive','return'].includes(m.meta.action))content=`[系统记录] ${actor}已${m.meta.action==='return'?'退还':label==='红包'?'领取':'收款'}${actor==='角色'?'用户':'角色'}发出的${label}：${amount}元`;
    else content='[系统记录] '+m.content;
  }
  else if(m.meta?.kind==='pat')content='[系统记录] '+(m.meta.author==='me'?(m.meta.target==='self'?'用户拍了拍自己':'用户拍了拍角色'):'角色拍了拍用户')+S.formatPatSuffix(m.meta.patText);
  else if(['redpacket','transfer'].includes(m.type)){
    const tx=state.wallet.transactions.find(t=>t.id===m.meta?.transactionId),status=tx?.status||m.meta?.status||'pending';
    const statusText=['received','accepted','claimed','completed'].includes(status)?'已领取':status==='refunded'||status==='returned'?'已退还':'待领取';
    content=`[系统记录] ${who}发出${m.type==='redpacket'?'红包':'转账'}：${((m.meta?.amountCents??tx?.amountCents??0)/100).toFixed(2)}元；${m.type==='redpacket'?'祝福语':'说明'}：${m.meta?.note||tx?.note||'无'}；当前状态：${statusText}${m.sender==='user'&&status==='pending'&&m.meta?.transactionId?'；交易标识：'+m.meta.transactionId:''}`;
    if(m.type==='redpacket'&&(m.meta?.stickerImage||tx?.stickerImage))content+='；附有红包表情';
  }
  else if(m.type==='voice')content=m.sender==='assistant'?stripMessageNumbers(voiceDescription(m),messageIds):voiceDescription(m);
  else if(m.type==='forward')content='[合并转发]\n'+m.meta.entries.map(e=>`${e.senderName}：${e.type==='image'?imageDescription(e,state):e.type==='voice'?voiceDescription(e):e.type==='forward'?'[合并转发]':(e.sender==='assistant'?cleanAssistantText(e.content,messageIds,dialogueContext):e.content)+(e.meta?.image||ModelImages.expired(e,'image')?' '+imageDescription(e,state):'')}`).join('\n');
  else content=m.type==='image'?'':m.sender==='assistant'?cleanAssistantText(m.content,messageIds,dialogueContext)+(m.meta?.degradedFromVoice?'（注：该条仅以普通文字发出，未发送语音）':''):m.content;
  if(ModelImages.expired(m,'image'))content=(content?content+'\n':'')+ModelImages.imageText(m);
  const unreadable=unreadableImages?.has(m.id);
  if(unreadable)content=(content?content+'\n':'')+'[历史图片当前无法读取] '+(m.meta?.caption||'没有可用转述，不要推测图片内容。');
  const image=unreadable?'':imageOf(m),prefix=quoteText(m,state,messageIds,dialogueContext);
  const resolved=image&&canSeeImage?ModelImages.dataUrl(dataDir,image,m.meta?.modelImage):image;
  const semantic=stickerDescription(state,m);
  if(image&&semantic)content=prefix+(content?content+'\n':'')+imageLabel(m)+semantic;
  else if(resolved&&canSeeImage){const part={type:'image_url',image_url:{url:resolved}};imageSources.set(part,{image,modelImage:m.meta?.modelImage,messageId:m.id,label:imageLabel(m)});content=[{type:'text',text:prefix+(content?content+'\n':'')+imageLabel(m)+(ModelImages.cached(dataDir,image)?.montage?'\n'+ModelImages.MONTAGE_NOTICE:'')},part];}
  else if(image)content=prefix+(content?content+'\n':'')+imageDescription(m,state);
  else content=prefix+content;
  const systemRecord=['redpacket','transfer'].includes(m.type)||['payment-receipt','payment-notice','pat'].includes(m.meta?.kind);
  const result={role:m.sender==='assistant'&&!systemRecord?'assistant':'user',content};
  recordIds.set(result,m.id);chatSources.set(result,m.id);
  if(systemRecord)systemRecordMessages.add(result);
  if(m.type==='image'||m.type==='voice'||Boolean(m.meta?.image)||ModelImages.expired(m,'image'))mediaMessages.add(result);
  if(m.type==='voice')weights.set(result,500);
  return result;
}
function rounds(items,state,maxTurns=-1){
  const result=[];
  // A turn starts at the first user message following an assistant or tool reply.
  // Locate the retained suffix before allocating groups for a long conversation.
  let start=0;
  if(maxTurns>0){
    let nextUser=-1,remaining=maxTurns;
    for(let i=items.length-1;i>=0;i--){
      const item=items[i];
      if(nextUser>=0&&(item.sender==='assistant'||H.has(state,item.id))){
        if(--remaining===0){start=nextUser;break;}
        nextUser=-1;
      }
      if(item.sender==='user')nextUser=i;
    }
  }
  let hasReply=false;
  for(let i=start;i<items.length;i++){
    const item=items[i];
    if(!result.length||item.sender==='user'&&hasReply){
      result.push([]);
      hasReply=false;
    }
    result.at(-1).push(item);
    if(!hasReply)hasReply=item.sender==='assistant'||H.has(state,item.id);
  }
  return result;
}
// Empty replies left after stripping explicit thought tags or system/tool echoes are omitted from history.
function emptyAssistantReply(m,dialogueContext){
  if(m.sender!=='assistant'||typeof m.content!=='string')return false;
  if(m.type==='text'&&m.content.trim()&&!m.meta?.image){
    if(!cleanAssistantText(m.content,undefined,dialogueContext))return true;
  }
  return false;
}
function renderHistory(state,items,canSeeImage,dataDir,messageIds,options={}){
  const dialogueContext=items.length?{names:dialogueNames(state,items[0].roleId)}:undefined;
  return items.flatMap((m,index)=>m.meta?.kind==='truncated'||m.sender==='system'&&!m.meta?.kind&&/^你已添加了“.*”，现在可以开始聊天了。$/u.test(m.content)?[]:[...(emptyAssistantReply(m,dialogueContext)?[]:[render(state,m,canSeeImage,dataDir,messageIds,options)]),...H.messages(state,m).map(message=>{
    if(message.role==='assistant'&&(typeof message.content==='string'||Array.isArray(message.content))){
      const clean=cleanAssistantText(message,messageIds,dialogueContext);
      message.content=clean||null;
      if(message.content&&m.sender==='user'){
        const {key}=require('./delivery-text.cjs'),needle=key(message.content);let shown='';
        for(let i=index+1;i<items.length&&items[i].sender!=='user';i++){
          const row=items[i];if(row.sender==='assistant'&&row.type==='text'&&!emptyAssistantReply(row,dialogueContext))shown+=key(cleanAssistantText(row.content,messageIds,dialogueContext));
        }
        if(needle&&shown.includes(needle))message.content=null;
      }
    }
    recordIds.set(message,m.id);return message;
  })]);
}
function assertActive(signal){if(signal?.aborted)throw signal.reason instanceof Error?signal.reason:new DOMException('回复已被新消息打断','AbortError');}
async function run({getState,getRoleMessage,getMessageRole,getMessageSource,mutate,roleId,targetId,executionId,kind='chat',instruction='',replyGuidance=false,purpose='chat',signal,tools=[],executeTool,onUsage,onRetry,onReply,onTruncated,onMemoryRead,onProgress,onStepText,onToolResult,modelApi=defaultModels,now=Date.now,allowToolOnly=false,dataDir,runBackground,localMode=false,transport}){
  const isMoment=kind==='moment';
  const ctx={getState,getRoleMessage,getMessageRole,getMessageSource,mutate,roleId,targetId,kind,instruction,purpose,signal,onUsage,dataDir,modelApi,localMode,slots:R.contextSlots(),opSeq:Object.create(null)};
  // Chat hooks can recall private memories or consume pending chats; public posts have their own context.
  const hook=async name=>{assertActive(signal);if(!isMoment)await R.hooks(name,ctx);assertActive(signal);};
  await hook('beforeReceive');
  let state=getState(),role=S.role(state,roleId);S.chatAllowed(role);R.ensure(state);
  const messageIds=internalIds(state,roleId);
  ctx.messageIds=messageIds;
  await hook('afterReceive');
  await hook('beforePreprocess');
  const firstConfig=await (modelApi.resolveChat||modelApi.resolve)(state,purpose,{role}),canSeeImage=firstConfig.capabilities.includes('image');
  const compression=R.values(state,'compression');
  // Truncation uses original history; saved summaries resume when switching back.
  const summary=!isMoment&&compression.strategy==='summary'?state.engine.summaries[roleId]:undefined;let items=isMoment?[]:afterSummary(records(state,roleId,targetId),summary);
  const latestRound=rounds(items,state).at(-1)||[],latestRoundIds=new Set(latestRound.map(m=>m.id));
  const unreadableImages=new Map();
  async function prepareProjectionImage(image,imageSignal=signal){
    try{return await ModelImages.prepare(dataDir,image,{signal:imageSignal});}
    catch(error){
      assertActive(imageSignal);
      const sources=items.filter(m=>imageOf(m)===image),isCurrent=sources.some(m=>m.id===targetId||m.sender==='user'&&m.status==='pending');
      if(isCurrent||!['MEDIA_UNAVAILABLE','MODEL_IMAGE_INVALID'].includes(error.code))throw error;
      for(const message of sources)unreadableImages.set(message.id,error.code);
      return null;
    }
  }
  if(!isMoment&&dataDir&&(canSeeImage||defaultModels.visionIds(state.settings.ai).length)){
    const candidates=canSeeImage?rounds(items,state,compression.maxTurns).flat():latestRound;
    const copies=new Map();for(const image of new Set(candidates.filter(m=>!stickerDescription(state,m)).map(imageOf).filter(Boolean))){const copy=await prepareProjectionImage(image);if(copy)copies.set(image,copy);}
    if(copies.size){
      const changed=messagesWithImages(state,roleId,new Set(copies.keys())).filter(m=>m.meta?.modelImage!==copies.get(imageOf(m)).url);
      if(changed.length)mutate(latest=>{for(const m of latest.messages){const copy=m.roleId===roleId&&copies.get(imageOf(m));if(copy){m.meta??={};m.meta.modelImage=copy.url;}}},{messages:{roleId,ids:changed.map(m=>m.id),sparse:true}});
    }
    state=getState();items=afterSummary(records(state,roleId,targetId),summary);
  }
  async function captionImage(image,modelImage,messageId,{signal:captionSignal=signal,mutate:write=mutate}={}){
    const latest=getState(),source=latest.messages.find(m=>m.id===messageId);
    if(messageId&&!source||source?.meta?.kind==='recalled'||ModelImages.expired(source,'image'))return source?.meta?.caption||'';
    const sourceMessages=messagesWithImages(latest,roleId,new Set([image]));
    const cache=caption=>{
      const missing=sourceMessages.filter(m=>!m.meta?.caption);
      if(missing.length)write(currentState=>{for(const current of currentState.messages)if(current.roleId===roleId&&imageOf(current)===image&&!current.meta?.caption){current.meta??={};current.meta.caption=caption;}},{messages:{roleId,ids:missing.map(m=>m.id),sparse:true}});
      return caption;
    };
    const cached=sourceMessages.find(m=>m.meta?.caption)?.meta.caption;if(cached)return cache(cached);
    if(!defaultModels.visionIds(latest.settings.ai).length)return '';
    if(dataDir&&!await prepareProjectionImage(image,captionSignal))return '';
    const imgUrl=ModelImages.dataUrl(dataDir,image,modelImage||sourceMessages.find(m=>m.meta?.modelImage)?.meta.modelImage);
    if(!imgUrl)return '';
    const content=[{type:'image_url',image_url:{url:imgUrl}}];if(ModelImages.cached(dataDir,image)?.montage)content.unshift({type:'text',text:ModelImages.MONTAGE_NOTICE});
    let result;
    try{result=await modelApi.call(latest,{purpose:'caption',role,signal:captionSignal,onUsage,beforeRequest:()=>{const current=getState().messages.find(m=>m.id===messageId);if(messageId&&!current||current?.meta?.kind==='recalled'||ModelImages.expired(current,'image'))S.fail('图片已过期',422,'MEDIA_EXPIRED');},prepareMessages:async(config,messages)=>checkBudget(config,messages),messages:[{role:'system',content:R.values(latest,'caption').prompt},{role:'user',content}]});}
    catch(error){if(error.code!=='MEDIA_EXPIRED')throw error;return getState().messages.find(m=>m.id===messageId)?.meta?.caption||'';}
    assertActive(captionSignal);const caption=visibleText(result.message);if(!caption)S.fail('图片转述没有返回文字',502,'PROVIDER_EMPTY');
    return cache(caption);
  }
  function queueHistoryCaptions(){
    if(!runBackground||!defaultModels.visionIds(state.settings.ai).length)return;
    const eligible=m=>m&&!latestRoundIds.has(m.id)&&!m.meta?.caption&&!m.meta?.stickerId&&
      m.meta?.kind!=='recalled'&&!ModelImages.expired(m,'image')&&imageOf(m);
    const ids=items.filter(eligible).slice(-3).map(m=>m.id);
    if(!ids.length)return;
    runBackground(async work=>{
      for(const id of ids){
        const current=getState().messages.find(m=>m.id===id);
        if(eligible(current))await captionImage(imageOf(current),current.meta?.modelImage,id,work);
      }
    },{key:'history-captions:'+roleId,roleId});
  }
  const memoryPolicy=R.get('memory');
  let memoryRead=null,frozenMemory,frozenTurnState,frozenTurnRole,frozenTurnNotes,frozenPrevAt=null,frozenTurnSignal={recentText:'',hasRecentImage:false,visualCue:false},turnContextText='',turnAnchor,requestTools=[];
  const projectionSources=new WeakMap(),requestPrefixes=new WeakMap();
  function copyMessage(message){
    const copy={...message};
    if(Array.isArray(message.content))copy.content=message.content.map(part=>{
      const next={...part,...(part.image_url?{image_url:{...part.image_url}}:{})};
      if(imageSources.has(part))imageSources.set(next,imageSources.get(part));
      return next;
    });
    if(message.tool_calls)copy.tool_calls=structuredClone(message.tool_calls);
    for(const map of [recordIds,chatSources,weights])if(map.has(message))map.set(copy,map.get(message));
    for(const set of [systemRecordMessages,mediaMessages])if(set.has(message))set.add(copy);
    projectionSources.set(copy,projectionSources.get(message)||message);
    return copy;
  }
  function withContext(message,text){
    const copy=copyMessage(message);
    copy.content=Array.isArray(copy.content)?[{type:'text',text},...copy.content]:text+'\n'+copy.content;
    if(weights.has(message))weights.set(copy,weights.get(message)+estimate(text));
    requestPrefixes.set(copy,text);return copy;
  }
  const checkMemory=()=>memoryPolicy.assertReadStamp(getState(),roleId,memoryRead,dataDir,getRoleMessage,getMessageRole,getMessageSource);
  function refreshExpired(messages,canSeeImage){
    const latest=getState(),byId=new Map(latest.messages.map(message=>[message.id,message]));
    const hasExpired=message=>Boolean(message.meta?.expired||message.meta?.quote?.expired||message.type==='forward'&&message.meta.entries.some(hasExpired));
    for(const message of messages){
      const id=chatSources.get(message);if(!id)continue;
      const current=byId.get(id);if(!current||!hasExpired(current))continue;
      const content=render(latest,current,canSeeImage,dataDir,messageIds).content,prefix=requestPrefixes.get(message);
      message.content=prefix?(Array.isArray(content)?[{type:'text',text:prefix},...content]:prefix+'\n'+content):content;
    }
  }
  function joinContent(parts){
    const notes=[],text=parts.map(m=>{const prefix=requestPrefixes.get(m);if(!prefix)return m.content;notes.push(prefix);return m.content.slice(prefix.length+1);});
    return [...notes,...text].join('\n');
  }
  const beforeRequest=()=>{
    refreshExpired(ctx.sentMessages.flatMap(m=>joinedSources.get(m)||[m]),ctx.sentConfig.capabilities.includes('image'));
    for(const m of ctx.sentMessages){const parts=joinedSources.get(m);if(parts)m.content=joinContent(parts);}
    checkMemory();
  };
  function memoryExposure(){
    const latest=getState(),memory=R.get('memory'),store=require('./memory-store.cjs');
    const enabled=!isMoment&&R.isEnabled(latest,'memory');
    const cards=enabled?(ctx.recalledMemories||[]).map(c=>store.getCard(dataDir,latest,roleId,c.id)).filter(c=>c?.status==='active'&&memory.validSources(c,latest,roleId,getRoleMessage,getMessageRole,getMessageSource)):[];
    const visibleProfile=enabled?memory.profileForAI(dataDir,latest,roleId,getRoleMessage,getMessageRole,getMessageSource):null;
    const profile=store.formatProfileText(visibleProfile);
    const usedCards=[],budget=memoryCharBudget(cards.length);
    let chars=0;
    for(const card of cards){
      if(chars>=budget)break;
      usedCards.push(card);chars+=card.content.length+(card.memoryType&&card.memoryType!=='GENERAL'?card.memoryType.length+3:0)+1;
    }
    return {latest,cards,usedCards,profile,visibleProfile};
  }
  function toolOperation(call){
    let args={};try{const parsed=JSON.parse(call.function.arguments);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))args=parsed;}catch{}
    return R.toolEffect(call.function.name,args).operation;
  }
  function privateToolArguments(call,operation=toolOperation(call)){
    return operation&&operation!==call.function.name?JSON.stringify({operation}):'{}';
  }
  function refreshMemoryContext(messages){
    checkMemory();
    const latest=getState(),memory=memoryPolicy,calls=new Map(),recalledByTool=new Map();
    for(const message of messages){
      for(const call of message.tool_calls||[]){
        const operation=toolOperation(call);
        if(memory.isMemoryTool(operation)){calls.set(call.id,operation);call.function.arguments=privateToolArguments(call,operation);}
      }
      const name=message.role==='tool'&&calls.get(message.tool_call_id);
      if(name){
        let parsedContent=null;
        try{parsedContent=JSON.parse(message.content);}catch{}
        if(parsedContent!==null){
          const receipt=memory.toolResultForAI(name,parsedContent,latest,roleId,dataDir,getRoleMessage,getMessageRole,getMessageSource);
          if(receipt?.memories)recalledByTool.set(message.tool_call_id,receipt.memories);
          message.content=JSON.stringify(receipt);
        }
      }
    }
    return {...frozenMemory,latest,usedCards:[...frozenMemory.usedCards],recalledByTool};
  }
  async function prepareMessages(config,messages){
    const projected=messages.map(copyMessage);
    refreshExpired(projected,true);
    const prepared=[],lateNotes=[];
    for(const message of projected){
      if(message.role==='system'&&prepared.length){lateNotes.push(message.content);continue;}
      if(config.capabilities.includes('image')||!Array.isArray(message.content)){prepared.push(message);continue;}
      const chunks=[];
      for(const part of message.content){
        if(part.type==='text')chunks.push(part.text);
        else if(part.type==='image_url'){
          const source=imageSources.get(part);
          if(source&&!latestRoundIds.has(source.messageId)){
            const latest=getState(),current=latest.messages.find(m=>m.id===source.messageId);
            chunks.push(current?imageDescription(current,latest):source.label+'内容不可见');
          }else{
            const caption=await captionImage(source?.image||part.image_url.url,source?.modelImage,source?.messageId);
            chunks.push((source?.label||'（图片）')+(caption||'内容不可见'));
          }
        }
      }
      const converted=copyMessage(message);converted.content=chunks.join('\n');prepared.push(converted);
    }
    const exposure=refreshMemoryContext(prepared);
    const facts=[];
    if(!config.capabilities.includes('tool_use')){
      const calls=new Map();
      for(let i=0;i<prepared.length;i++){
        const message=prepared[i];
        if(!message.tool_calls&&message.role!=='tool')continue;
        if(!recordIds.has(message)){
          for(const call of message.tool_calls||[])calls.set(call.id,toolOperation(call));
          const name=calls.get(message.tool_call_id);
          if(name&&!['search_stickers','select_message_targets','recall_memory','query_life_schedule'].includes(name)){
            let value;try{value=JSON.parse(message.content);}catch{value=message.content;}
            facts.push(require('./tool-receipt.cjs').describe(name,value));
          }
        }
        prepared.splice(i--,1);
      }
    }
    if(!isMoment){
      const text=turnContextText+(lateNotes.length?'\n'+lateNotes.join('\n'):'')+(facts.length?'\n[系统记录] 本轮已经处理的动作：'+facts.join(' ')+' 请勿重复操作。':'');
      const index=prepared.findIndex(message=>projectionSources.get(message)===turnAnchor);
      if(index>=0)prepared[index]=withContext(prepared[index],text);
      else prepared.push({role:'user',content:text});
    }
    const sentTools=config.capabilities.includes('tool_use')?requestTools:[];
    if(config.maxContextTokens>0&&estimate({messages:[],tools:sentTools})>config.maxContextTokens)checkBudget(config,[],sentTools);
    const adjustment=getState().engine.data.compression.estimates?.[roleId];
    const ratio=adjustment&&adjustment.modelId===config.id?adjustment.ratio:1;
    const limit=config.maxContextTokens*R.values(getState(),'compression').triggerRatio;
    const requestEstimate=()=>estimate({messages:prepared,tools:sentTools});
    if(Number.isFinite(limit)&&requestEstimate()*ratio>limit){
      const groups=rounds(items,state),protectedTurns=compression.strategy==='summary'?16:1,latestIds=new Set(groups.slice(-protectedTurns).flat().map(m=>m.id));
      while(requestEstimate()*ratio>limit){
        const first=prepared.find(m=>recordIds.has(m)&&!latestIds.has(recordIds.get(m)));
        if(!first)break;
        const index=groups.findIndex(g=>g.some(m=>m.id===recordIds.get(first)));
        const count=compression.strategy==='truncate'?compression.dropTurns:1;
        const ids=new Set(groups.slice(index,Math.min(index+count,Math.max(0,groups.length-protectedTurns))).flat().map(m=>m.id));
        for(let i=prepared.length-1;i>=0;i--)if(ids.has(recordIds.get(prepared[i])))prepared.splice(i,1);
      }
    }
    if(Number.isFinite(config.maxContextTokens)&&config.maxContextTokens>0&&requestEstimate()*ratio>config.maxContextTokens){
      for(const group of rounds(items,state).slice(0,-1)){
        const ids=new Set(group.map(m=>m.id));
        for(let i=prepared.length-1;i>=0;i--)if(ids.has(recordIds.get(prepared[i])))prepared.splice(i,1);
        if(requestEstimate()*ratio<=config.maxContextTokens)break;
      }
    }
    if(Number.isFinite(config.maxContextTokens)&&config.maxContextTokens>0&&requestEstimate()*ratio>config.maxContextTokens)
      S.fail('人设和这一轮的消息太长，超过了当前模型的对话容量。请缩短人设，或换一个容量更大的模型。',422,'CONTEXT_LIMIT');
    const mergeable=m=>!(instruction&&projectionSources.get(m)===turnAnchor)&&(m.role==='user'||m.role==='assistant')&&!m.tool_calls&&typeof m.content==='string'&&m.content.length>0;
    const canJoin=(a,b)=>b.role===a.role&&mergeable(b)&&systemRecordMessages.has(b)===systemRecordMessages.has(a)&&!(a.role==='assistant'&&(mediaMessages.has(a)||mediaMessages.has(b)));
    for(let i=0;i<prepared.length;){
      const first=prepared[i];let end=i+1;
      if(mergeable(first))while(end<prepared.length&&canJoin(first,prepared[end]))end++;
      if(end>i+1){const parts=prepared.slice(i,end),merged=copyMessage(first);merged.content=joinContent(parts);
        if(parts.some(m=>weights.has(m)))weights.set(merged,parts.reduce((sum,m)=>sum+(weights.get(m)||0),0));
        joinedSources.set(merged,parts);prepared.splice(i,parts.length,merged);
      }
      i++;
    }
    for(const message of prepared){
      const cards=exposure.recalledByTool.get(message.tool_call_id);
      if(cards)exposure.usedCards.push(...cards);
    }
    memoryRead=memoryPolicy.createReadStamp(exposure.latest,roleId,exposure.usedCards,exposure.profile,exposure.visibleProfile);
    onMemoryRead?.(memoryRead);
    ctx.sentMessages=prepared;ctx.sentConfig=config;ctx.sentTools=sentTools;return prepared;
  }
  if(!isMoment&&!canSeeImage){
    for(const item of latestRound){
      const image=imageOf(item);if(!image||stickerDescription(state,item)||item.meta?.caption)continue;
      await captionImage(image,item.meta?.modelImage,item.id);
    }
    state=getState();items=afterSummary(records(state,roleId,targetId),summary);
  }
  await hook('afterPreprocess');ctx.turnNow=now();await hook('beforeAssemble');
  const dialogueContext=()=>({names:dialogueNames(getState(),roleId)});
  let kept=rounds(items,state,compression.maxTurns),summaryText=dialogueText(summary?.text||'',messageIds,dialogueContext());
  const base=isMoment?momentSystem(state,role,ctx.turnNow):system(state,role,{summary:summaryText});
  const sampleDialogs=isMoment?[]:(role.sampleDialogs||[]).filter(pair=>pair&&typeof pair.user==='string'&&pair.user.trim()&&typeof pair.assistant==='string'&&pair.assistant.trim()).flatMap(pair=>[{role:'user',content:pair.user},{role:'assistant',content:pair.assistant}]);
  const keptFlat=kept.flat();
  frozenTurnSignal=isMoment?{recentText:'',hasRecentImage:false,visualCue:false}:recentContextSignal(keptFlat,instruction);
  ctx.messages=isMoment
    ?[base,{role:'user',content:instruction||'以你的角色身份写一条简短自然的公开朋友圈动态。只输出正文。'}]
    :[base,...sampleDialogs,...renderHistory(state,keptFlat,canSeeImage,dataDir,messageIds,{unreadableImages}),...(instruction?[{role:'user',content:instruction}]:[])];
  ctx.role=role;ctx.turnNotes=[];ctx.turnVisualCue=frozenTurnSignal.visualCue;await hook('afterAssemble');await hook('beforeCompress');
  // Hook background belongs to this turn, including legacy extension hooks that
  // appended their own system record. Providers still receive one system only.
  ctx.messages=ctx.messages.filter((message,index)=>{if(index&&message.role==='system'){ctx.turnNotes.push(message.content);return false;}return true;});
  frozenMemory=memoryExposure();
  memoryRead=memoryPolicy.createReadStamp(frozenMemory.latest,roleId,frozenMemory.usedCards,frozenMemory.profile,frozenMemory.visibleProfile);
  if(!isMoment){
    ctx.momentIds=[];
    frozenTurnState=frozenMemory.latest;frozenTurnRole=role;frozenTurnNotes=[...ctx.slots.texts(),...ctx.turnNotes];frozenPrevAt=previousConversationAt(items,ctx.turnNow);
    turnContextText=turnContext(frozenTurnState,frozenTurnRole,ctx.turnNow,{cards:frozenMemory.cards,profile:frozenMemory.profile,notes:frozenTurnNotes,prevAt:frozenPrevAt,localMode,recentText:frozenTurnSignal.recentText,hasRecentImage:frozenTurnSignal.hasRecentImage,onDemand:true,momentIds:ctx.momentIds});
    turnAnchor=ctx.messages.at(-1)?.role==='user'?ctx.messages.at(-1):undefined;
    if(!turnAnchor){turnAnchor={role:'user',content:''};ctx.messages.push(turnAnchor);}
  }
  requestTools=structuredClone(typeof tools==='function'?tools(state,role,firstConfig):tools);
  const stableTools=requestTools;
  const initialTools=firstConfig.capabilities.includes('tool_use')?requestTools:[];
  const assembledEstimate=()=>estimate({messages:ctx.messages,tools:initialTools})+estimate(turnContextText);
  const pruneHistory=()=>{const retained=new Set(kept.flat().map(m=>m.id));ctx.messages=ctx.messages.filter(m=>!recordIds.has(m)||retained.has(recordIds.get(m)));};
  const correction=state.engine.data.compression.estimates?.[roleId],ratio=correction&&correction.modelId===firstConfig.id?correction.ratio:1,limit=firstConfig.maxContextTokens*compression.triggerRatio;
  if(!isMoment&&assembledEstimate()*ratio>limit&&kept.length){
    if(compression.strategy==='summary'){
      const budget=Math.floor(assembledEstimate()*compression.keepRecentRatio);let recentStart=kept.length,used=0;
      if(compression.keepRecentRatio>0)for(let i=kept.length-1;i>=0;i--){const cost=estimate(renderHistory(state,kept[i],canSeeImage,dataDir,messageIds));if(used>0&&used+cost>budget)break;used+=cost;recentStart=i;}
      recentStart=Math.min(recentStart,Math.max(0,kept.length-16));
      // An unanswered user round remains exact, including a burst of messages.
      if(kept.at(-1).some(m=>m.sender==='user')&&kept.at(-1).at(-1).sender!=='assistant')recentStart=Math.min(recentStart,kept.length-1);
      const old=kept.slice(0,recentStart).flat();
      if(old.length){
        try{
          const plain=renderHistory(state,old,false,dataDir,messageIds).filter(m=>!m.tool_calls&&m.role!=='tool').map(m=>(m.role==='assistant'?'你':'用户')+'：'+stripMessageNumbers(typeof m.content==='string'?m.content.replace(/；交易标识：[^；\n]+/g,''):'',messageIds)).join('\n');
          const summaryMessages=[{role:'system',content:compression.prompt||SUMMARY_PROMPT},{role:'user',content:(summaryText?'已有记录：\n'+summaryText+'\n\n':'')+'聊天：\n'+plain}];
          const summaryConfig=await (modelApi.resolveChat||modelApi.resolve)(getState(),'compress',{role});checkBudget(summaryConfig,summaryMessages);
          const result=await modelApi.call(getState(),{purpose:'compress',role,signal,onUsage,prepareMessages:async(config,messages)=>checkBudget(config,messages),messages:summaryMessages});
          assertActive(signal);const text=visibleText(result.message,messageIds);if(!text)throw new Error('长对话整理没有返回文字');
          const last=old.at(-1),updatedAt=now();
          mutate(latest=>{
            if(!latest.roles.some(r=>r.id===roleId)||!latest.messages.some(m=>m.id===last.id&&m.roleId===roleId))return;
            R.ensure(latest);latest.engine.summaries[roleId]={text,coveredUntil:last.createdAt,coveredMessageId:last.id,updatedAt};
          },{messages:{ids:[last.id],roleId,sparse:true}});
          summaryText=text;kept=kept.slice(recentStart);
          ctx.messages[0]={...ctx.messages[0],content:system(state,role,{summary:summaryText}).content};
          pruneHistory();
        }catch(error){assertActive(signal);ctx.compressionError=error.message;mutate(latest=>{R.ensure(latest);latest.engine.data.compression.lastError={roleId,message:error.message,updatedAt:now()};},{messages:false});}
      }
    }
    const minimum=compression.strategy==='summary'?16:1;
    while(assembledEstimate()*ratio>limit&&kept.length>minimum){kept.splice(0,Math.min(compression.dropTurns,kept.length-minimum));pruneHistory();}
  }
  await hook('afterCompress');
  let activeConfig=firstConfig,modelId,step=0,idleSteps=0,totalSteps=0,toolCount=0,executedTools=0;
  for(;;){
    state=getState();role=S.role(state,roleId);S.chatAllowed(role);
    ctx.role=role;ctx.step=step;
    const maxSteps=R.values(state,'actions').maxSteps;
    const available=stableTools,toolsAllowed=step<maxSteps&&toolCount<MAX_TOOL_CALLS&&idleSteps<2&&totalSteps<maxSteps+2;
    requestTools=available;
    await hook('beforeModel');checkMemory();
    const allowEmptyResponse=executedTools>0&&(typeof allowToolOnly==='function'?allowToolOnly():allowToolOnly);
    onProgress?.('model');
    const result=await modelApi.call(state,{purpose,role,modelId,messages:ctx.messages,tools:available,completeChatReply:kind==='chat',...(!toolsAllowed?{toolChoice:'none'}:{}),signal,onUsage,onRetry,prepareMessages,beforeRequest,allowEmptyResponse,transport:kind==='chat'&&purpose==='chat'?transport:undefined});
    checkMemory();
    const language=languageContext(role,ctx.sentMessages||ctx.messages);
    onReply?.(language);
    onProgress?.('preparing');
    assertActive(signal);ctx.result=result;await hook('afterModel');
    activeConfig=result.model;modelId=result.modelId;
    const rawEstimate=estimate({messages:ctx.sentMessages,tools:ctx.sentTools});
    if(result.usage&&(result.usage.inputEstimated===false||result.usage.estimated===false)&&rawEstimate>0){
      mutate(latest=>{if(!latest.roles.some(r=>r.id===roleId))return;R.ensure(latest);const data=latest.engine.data.compression;data.estimates??={};data.estimates[roleId]={ratio:result.usage.inputTokens/rawEstimate,modelId:result.modelId,promptTokens:result.usage.inputTokens,estimatedTokens:rawEstimate,updatedAt:now()};},{messages:false});
    }
    if(result.truncated)onTruncated?.();
    const calls=result.message.tool_calls?normalizeToolCalls(result.message.tool_calls):[];
    if(!calls?.length){
      ctx.text=dialogueText(result.message,messageIds,dialogueContext());if(!ctx.text&&!allowEmptyResponse&&!result.truncated)S.fail('模型没有返回可见文字',502,'PROVIDER_EMPTY');await hook('beforeDeliver');
      if(!isMoment&&!activeConfig.capabilities.includes('image'))queueHistoryCaptions();
      return ctx.text;
    }
    if(!activeConfig.capabilities.includes('tool_use')||!available.length||!toolsAllowed)S.fail('模型在未提供角色动作时仍返回了动作，请检查模型能力配置',502,'PROVIDER_RESPONSE');
    if(toolCount+calls.length>MAX_TOOL_CALLS)S.fail('单轮角色动作超过8次上限',502,'TOOL_LIMIT');
    toolCount+=calls.length;
    const effects=calls.map(call=>{let args={};try{const parsed=JSON.parse(call.function.arguments);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))args=parsed;}catch{}return {args,effect:R.toolEffect(call.function.name,args)};});
    const hasAction=effects.some(({effect})=>!effect.query);
    const assistantStep={...result.message,role:'assistant',tool_calls:calls};
    if(typeof assistantStep.content==='string'||Array.isArray(assistantStep.content)){
      const text=dialogueText(assistantStep,messageIds,dialogueContext());
      assistantStep.content=text||null;
    }
    const block=hasAction&&executionId&&targetId?mutate(latest=>H.begin(latest,roleId,targetId,executionId,assistantStep),{messages:{ids:[targetId],roleId,sparse:true}}).value:null;
    ctx.messages.push(assistantStep);
    const stepProducedOutput=onStepText
      ?Boolean(await onStepText(assistantStep.content||'',{step,voices:effects.filter(item=>item.effect.kind==='voice').map(item=>item.args.text||''),photos:effects.filter(item=>item.effect.kind==='photo').map(item=>item.args)}))
      :Boolean(require('./modules/voice.cjs').publicText(assistantStep.content||'').trim());
    const seenCalls=new Map();let forgotThisStep=false,photoPending=false,photoReused=false,voiceDelivered=false,quoteDelivered=false,patDelivered=false,stepHasAction=false;
    for(let callIndex=0;callIndex<calls.length;callIndex++){
      const call=calls[callIndex];
      assertActive(signal);let outcome,args=effects[callIndex].args,effect=effects[callIndex].effect;
      try{
        if(forgotThisStep)throw new Error('共同记忆刚已更新，请根据最新上下文重新判断这个动作');
        checkMemory();
        if(!available.some(t=>t.function.name===call.function.name))throw new Error('该动作当前不可用');
        try{args=JSON.parse(call.function.arguments);}catch{throw new Error('动作参数不是有效 JSON');}
        if(!args||typeof args!=='object'||Array.isArray(args))throw new Error('动作参数须为对象');
        const sig=E.canonical({name:call.function.name,args}),seq=seenCalls.get(sig)||0;seenCalls.set(sig,seq+1);
        ctx.callId=call.id;ctx.dedupeSeq=seq;
        if(effect.operation&&(effect.operation!=='future_task'||args.action==='create'))
          ctx.opSeq[effect.operation]=(ctx.opSeq[effect.operation]||0)+1;
        outcome=await executeTool(call.function.name,args,ctx);
        effect=R.toolEffect(call.function.name,args,outcome);
        if(effect.query)for(const target of [...(outcome?.messages||[]),...(outcome?.candidates||[])])if(typeof target.messageId==='string')messageIds.add(target.messageId.toLowerCase());
        for(const id of [outcome?.messageId,outcome?.id,outcome?.mediaId,outcome?.momentId,outcome?.photoId,outcome?.memoryId])if(typeof id==='string')messageIds.add(id.toLowerCase());
        if(!effect.query&&outcome?.sent!==false&&!outcome?.error&&outcome?.ok!==false&&!(effect.kind==='voice'&&outcome?.delivered==='failed'))executedTools++;
        if(effect.forget&&outcome?.forgotten){
          forgotThisStep=true;assistantStep.content=null;
          assistantStep.tool_calls=calls.map(c=>({...c,function:{...c.function,arguments:privateToolArguments(c)}}));
          // An explicit successful forget revokes already exposed facts in this
          // same turn. Keep its time/life/media snapshot, but remove the revoked
          // memory and profile fields before allowing a fresh confirmation.
          frozenMemory=memoryExposure();
          turnContextText=turnContext(frozenTurnState,frozenTurnRole,ctx.turnNow,{cards:frozenMemory.cards,profile:frozenMemory.profile,notes:frozenTurnNotes,prevAt:frozenPrevAt,localMode,recentText:frozenTurnSignal.recentText,hasRecentImage:frozenTurnSignal.hasRecentImage,onDemand:true,momentIds:ctx.momentIds});
          memoryRead=memoryPolicy.createReadStamp(frozenMemory.latest,roleId,frozenMemory.usedCards,frozenMemory.profile,frozenMemory.visibleProfile);
          onMemoryRead?.(memoryRead);
        }
      }catch(error){assertActive(signal);if(error.code==='MEMORY_CHANGED')throw error;outcome={error:error.message};}
      const content=typeof outcome==='string'?outcome:JSON.stringify(outcome);
      if(content.length>MAX_TOOL_RESULT_CHARS)S.fail('角色动作结果超过32768字符上限',502,'TOOL_RESULT_LIMIT');
      const reply={role:'tool',tool_call_id:call.id,content};
      if(block!==null)mutate(latest=>H.result(latest,targetId,block,reply),{messages:false});
      const receipt=require('./tool-receipt.cjs').toolResultForModel(call.function.name,outcome,args);
      ctx.messages.push({...reply,content:typeof receipt==='string'?receipt:JSON.stringify(receipt)});
      photoPending||=effect.kind==='photo'&&outcome?.pending===true;
      photoReused||=effect.kind==='photo'&&outcome?.resent===true&&Boolean(outcome?.messageId);
      voiceDelivered||=effect.kind==='voice'&&outcome?.delivered==='voice';
      quoteDelivered||=effect.operation==='reply_quote'&&!outcome?.candidates&&Boolean(outcome?.messageId);
      patDelivered||=effect.operation==='pat_user'&&Boolean(outcome?.messageId);
      stepHasAction||=!effect.query&&outcome?.sent!==false;
      await onToolResult?.({name:call.function.name,args,effect,outcome,step});
    }
    if(photoPending||(voiceDelivered||quoteDelivered)&&calls.length===1||(patDelivered||photoReused)&&stepProducedOutput&&calls.length===1){ctx.text='';await hook('beforeDeliver');return ctx.text;}
    totalSteps++;
    if(stepHasAction){step++;idleSteps=0;}else idleSteps++;
  }
}
function create(options){return {run:input=>run({...options,...input})};}
module.exports={run,create,estimate,system,turnContext,formatTimeGap,previousConversationAt,records,render,rounds,renderHistory,SUMMARY_PROMPT,BOUNDARY,CHAT_STYLE,TOOL_RULES,OUTPUT_RULES};
