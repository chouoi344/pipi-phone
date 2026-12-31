// SPDX-License-Identifier: AGPL-3.0-only
// Independently implemented from the published feature specification. No
// third-party source code is included in this module.
'use strict';
const S=require('../state.cjs'),R=require('./registry.cjs'),T=require('./time.cjs');
const defaultModels=require('./models.cjs');
const logger=require('../log.cjs').forModule('engine/pipeline');
const Budget=require('./context-budget.cjs');
const ModelImages=require('./model-images.cjs');
const {joinedSources,languageContext,suspectDraft,withoutThoughtTags,visibleText,dialogueText,confirmedDialogue,dialogueNames,stripMessageNumbers,internalIds,isThoughtPart,chatDraft,draftHead}=require('./response.cjs');
const MomentVisibility=require('../../public/moment-visibility.js');
const H=require('./tool-history.cjs');
const history=require('./summary-history.cjs');
const E=require('./execution.cjs');
const Voice=require('./modules/voice.cjs');
const Worldbook=require('./worldbook.cjs'),RequestContext=require('./request-context.cjs');
const {stickerDescription,stickerHistoryDescription,imageLabel}=Worldbook;
// Remove voice controls from visible text only. Preserve tool scripts for TTS.
function displayAssistant(value){
  if(typeof value==='string')return Voice.displayText(value);
  if(!value)return value;
  const raw=value.content;
  if(typeof raw==='string')return {...value,content:Voice.displayText(raw)};
  if(!Array.isArray(raw))return value;
  return {...value,content:raw.map(part=>typeof part?.text==='string'&&!isThoughtPart(part)
    ?{...part,text:Voice.displayText(part.text)}:part)};
}
function cleanAssistantText(value,ids,context){
  return Worldbook.cleanAssistantText(displayAssistant(value),ids,context);
}
const {normalize:normalizeToolCalls,MAX_TOOL_CALLS}=require('../provider-tool-calls.cjs');
const MAX_TOOL_RESULT_CHARS=32768;
const CONFIRM_WRITES=new Set(['send_redpacket','send_transfer','handle_payment','post_moment','comment_moment','like_moment','future_task','update_own_profile','pause_outreach']);
function checkBudget(config,messages,tools=[]){if(estimate({messages,tools})>Budget.plan(config).hard)S.fail('请求超过当前模型的对话容量',422,'CONTEXT_LIMIT');return messages;}
const SUMMARY_RULE='只输出简短的分点事实摘要，用自己的话归纳。禁止照抄原始聊天记录、逐句复述台词或拼接历史回复。';
const SUMMARY_PROMPT=`请把上面这段聊天整理成一份简洁的记录，供你之后继续和对方聊天时回忆使用。
1. 对方提到的个人情况：身份、习惯、喜好、正在经历的事、在意的人和事。
2. 你们之间发生过的重要的事，以及说好的约定和还没做完的事。
3. 你们的关系和相处方式有什么变化，对方对你的专属称呼、雷区禁忌和态度。
4. 最近在聊的话题、未完结的梗，以及对方当时的情绪。
原样保留双方约定的暗号、编号、日期和数字，只省略程序内部的消息标识和工具协议。只写这段聊天里真实出现过的内容，不要推测和补充。区分双方的经历与感受，保留后来更正或取消的事实。
用对方使用的语言书写。${SUMMARY_RULE}`;
const recordIds=new WeakMap(),imageSources=new WeakMap(),chatSources=new WeakMap(),systemRecordMessages=new WeakSet(),mediaMessages=new WeakSet();
function estimate(value){
  if(Array.isArray(value))return value.reduce((sum,item)=>sum+estimate(item),0);
  if(value&&typeof value==='object'){
    // Only wire media carries a fixed cost. A voice transcript is ordinary
    // text, including any quote, emotion cues and attached turn context.
    if(value.type==='image_url')return 765;
    if(value.type==='input_audio')return 500;
    if(value.messages)return estimate(value.messages)+(value.tools?.length?defaultModels.estimate(JSON.stringify(value.tools)):0);
    return estimate(value.content??value.text??value.function?.arguments??'')+(value.tool_calls?estimate(JSON.stringify(value.tool_calls)):0);
  }
  return defaultModels.estimate(value);
}
const BOUNDARY='只使用本次会话提供的信息，不编造记忆；不输出内部推理、内部编号或系统标签。';
const CHAT_STYLE='你们通过手机线上交流。关系、住处、世界观和作息按角色设定，设定未提及时不自行假定与对方的线下经历。语言（含外语）、文风、脾气与表达方式完全以「角色设定」为准，不被系统中文提示带偏。身份、称呼、动作描写和特殊格式按设定保留。';
const TOOL_RULES='只使用本轮提供的工具，是否调用按角色设定决定。应用内动作的实际结果以工具返回为准。不要手写伪媒体标记，工具内部编号和 [系统记录] 仅供内部参考，不输出到对话里。';
const OUTPUT_RULES='只输出角色对话，勿用 JSON 或协议外壳。本轮背景不是用户原话，不要复述其中的系统标签。';
function system(state,role,{summary='',worldbook=null}={}){
  const character=S.rolePrompt(state,role);
  // The editor stores 朋友 even when no relationship was entered.
  const relation=role.relationship==='朋友'&&character?.trim()?'以角色设定为准':role.relationship;
  const profileFields=['名字：'+role.name,role.bio&&'签名：'+role.bio,role.patText&&'拍一拍：'+role.patText,role.avatar&&'头像：已设置',role.cover&&'封面：已设置'].filter(Boolean);
  const wbBefore=worldbook?.beforeChar?worldbook.beforeChar+'\n\n':'';
  const wbAfter=worldbook?.afterChar?'\n\n'+worldbook.afterChar:'';
  return {role:'system',content:`${wbBefore}# 角色设定
角色设定：${character||role.name}${wbAfter}

# 用户与关系
关系：${relation}
你当前的展示资料：${profileFields.join('；')}。

# 精简对话规范
${BOUNDARY}
${CHAT_STYLE}
${TOOL_RULES}
${OUTPUT_RULES}${summary?'\n\n# 之前聊天的整理记录\n'+summary:''}`};
}
function formatMessageTime(at,timezone=T.DEFAULT_ZONE){
  if(!Number.isFinite(at)||at<=0||at>8.64e15)return '';
  const p=T.parts(at,timezone||T.DEFAULT_ZONE),pad=n=>String(n).padStart(2,'0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}
function cleanMediaSummary(prompt){
  const summary=require('./photo-core.cjs').mediaSummary(prompt||'未记录生成描述');
  return visibleText(summary).slice(0,120);
}
function turnContext(state,role,at,{cards=[],profile='',notes=[],worldbook='',localMode=false,momentIds=null,compact=false,showPhotoHistory}={}){
  const actionsCfg=R.values(state,'actions',{localMode}),momentsAllowed=actionsCfg.allowMoments!==false&&!role.permissions?.onlyChat,paymentsAllowed=actionsCfg.allowPayments!==false;
  const allVisibleMoments=momentsAllowed?state.moments.filter(m=>MomentVisibility.forRole(m,role)):[];
  const pending=!compact&&!role.muted&&allVisibleMoments.find(m=>m.pendingMentions?.includes(role.id));
  const reminded=pending&&require('./scheduler.cjs').globalQuietEnd(state,at)<=at&&
    (!role.quietStart||!role.quietEnd||!T.quiet(role,at,state.settings.timezone))?pending:null;
  const recent=allVisibleMoments.slice(-5);
  const moments=compact?[]:reminded?[reminded,...recent.filter(m=>m!==reminded)].slice(0,5):recent;
  if(Array.isArray(momentIds)){momentIds.length=0;momentIds.push(...moments.map(m=>m.id));}
  const momentText=item=>item.authorId==='me'?item.content:dialogueText(Voice.displayText(item.content));
  const visible=moments.map((m,idx)=>`[动态 #${idx+1}] ${m===reminded?'[提醒你看] ':''}${m.likes?.includes(role.id)?'[你已赞] ':''}${m.comments?.some(c=>c.authorId===role.id)?'[你已评] ':''}${m.authorId==='me'?'用户':role.name}：${momentText(m)}${m.location?'（'+m.location+'）':''}${m.images?.length?' [图片 '+m.images.length+' 张]':''}${m.comments.filter(c=>c.authorId==='me'||c.authorId===role.id).map(c=>'\n'+(c.authorId==='me'?'用户':role.name)+'评论：'+momentText(c)).join('')}`).join('\n').slice(0,2500);
  const allowPhotoHistory=showPhotoHistory??(actionsCfg.allowProfile!==false||R.get('selfie').canGenerateImages(state,role));
  const includeMedia=!compact&&allowPhotoHistory;
  const media=includeMedia?(state.engine?.data.actions?.roleMedia||[]).filter(m=>m.roleId===role.id).slice(-5).map(m=>`[媒体编号：${m.id}] ${cleanMediaSummary(m.prompt)}`).join('\n'):'';
  const includeWallet=paymentsAllowed&&(actionsCfg.dailyRedpacketLimit>0||actionsCfg.dailyTransferLimit>0);
  const Stickers=require('./stickers.cjs');
  const readyStickerCount=!compact&&actionsCfg.allowStickers!==false?Stickers.readyStickers(state,role,{checkReadable:false,localMode}).length:0;
  const stickerThemes=readyStickerCount?Stickers.roleStickerThemes(state,role,{checkReadable:false,localMode}):[];
  const tz=state.settings.timezone||T.DEFAULT_ZONE;
  const text=[
    '当前时间：'+T.format(at,tz),
    ...(cards.length?[memoryText(cards,tz)]:[]),
    ...(profile?['【TA 眼中的用户画像】\n'+profile]:[]),
    ...notes,
    ...(worldbook?[worldbook]:[]),
    ...(stickerThemes.length?[`可用表情主题参考：${stickerThemes.join('、')}${readyStickerCount>stickerThemes.length?` 等（共 ${readyStickerCount} 张）`:''}。`]:[]),
    ...(media?['历史照片，仅限指定私聊或资料操作：\n'+media]:[]),
    ...(visible?['此角色可见的朋友圈与本人互动（短编号仅供本轮可用工具定位动态）：\n'+visible]:[]),
    ...(includeWallet?['你的虚拟零钱余额：'+((state.wallet.roleBalances?.[role.id]||0)/100).toFixed(2)+'元。']:[])
  ].join('\n').replace(/<\/?turn_context\b[^>]*>/gi,tag=>tag.replace('<','&lt;').replace('>','&gt;'));
  return '<turn_context>\n'+text+'\n</turn_context>';
}
function momentSystem(state,role,at){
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
  const wbMoment=R.get('life-moments').publicWorldbook(state,role.id);
  const wbSection=wbMoment?'\n\n'+wbMoment:'';
  return {role:'system',content:`# 角色设定（你的身份、性格和说话方式以这里为准）
角色设定：${S.rolePrompt(state,role)||role.name}${wbSection}

${BOUNDARY}
你正在自己的朋友圈发布一条公开的生活动态，而不是在私聊窗口回复对方。
当前时间：${T.format(at,state.settings.timezone||T.DEFAULT_ZONE)}
你当前的展示资料：名字：${role.name}；签名：${role.bio||'未填写'}。
${lifeParts.length?'此刻的生活状态：'+lifeParts.join('；')+'\n':''}${recentOwn?'你最近发过的朋友圈（避免重复写相同内容）：\n'+recentOwn+'\n':''}# 朋友圈正文要求
1. 面向所有好友公开分享。语气、篇幅、分行、标题和动作描写均按角色设定。
2. 是否分享日常聊天和共同记忆由你按人设决定，尊重保密要求。
3. 只输出最终朋友圈正文，不公开联系方式、证件、密码等敏感信息。`};
}
function memoryCharBudget(count){return count>12?8000:4000;}
function memoryText(cards,timezone){
  const {memoryLine}=R.get('memory');
  return '过往记忆：\n'+cards.map(c=>memoryLine(c,timezone)).join('\n');
}
function fitCards(cards,timezone,accept=()=>true){
  const {memoryLine}=R.get('memory');
  const used=[],budget=memoryCharBudget(cards.length);
  let chars=0;
  for(const card of cards){
    const cost=memoryLine(card,timezone).length+(used.length?1:0);
    if(chars+cost>budget||!accept([...used,card]))continue;
    used.push(card);chars+=cost;
  }
  return used;
}
// Older snapshots can contain these system rows. Keep them out of user turns.
const imageStatus=new Set(['图片生成失败','部分图片生成失败','图片生成中断，未自动重试']);
function displayOnly(m){
  return m.meta?.kind==='truncated'||m.sender==='system'&&(m.meta?.reminderFailed||!m.meta?.kind&&!m.meta?.photoFailed&&imageStatus.has(m.content));
}
function records(state,roleId,targetId){
  const targetIndex=targetId?state.messages.findIndex(m=>m.id===targetId):state.messages.length-1;
  if(targetId&&targetIndex<0)S.fail('消息不存在',404,'NOT_FOUND');
  return state.messages.slice(0,targetIndex+1).filter(m=>m.roleId===roleId&&!displayOnly(m)&&(m.status==='sent'||m.sender==='user'&&(m.status==='pending'||m.status==='error'&&H.has(state,m.id))));
}
function afterSummary(items,summary){
  if(!summary)return items;
  if(summary.coveredMessageId){const index=items.findIndex(m=>m.id===summary.coveredMessageId);if(index>=0)return items.slice(index+1);}
  return items.filter(m=>m.createdAt>summary.coveredUntil);
}
function worldbookWindow(config){
  const limits=[config?.maxContextTokens,config?.capacity?.maxInputTokens].filter(n=>n>0);
  return limits.length?Math.min(...limits):0;
}
// Simulate one incoming message without mutating the conversation or invoking
// model, memory, transcription or other chat hooks.
async function previewWorldbook(state,roleId,text,dataDir){
  const role=roleId?S.role(state,roleId):undefined;
  let config;
  try{config=await defaultModels.resolveChat(state,'chat',{role,primaryOnly:true});}
  catch(error){if(!['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED'].includes(error.code))throw error;}
  const compression=R.values(state,'compression');
  const summary=role&&compression.strategy==='summary'?state.engine.summaries[roleId]:null;
  const all=role?records(state,roleId):[];
  let items=afterSummary(all,history.readBoundary(summary));
  const id=Symbol('preview');
  if(text)items.push({id,type:'text',roleId,sender:'user',content:text});
  if(summary?.ready&&compression.maxTurns>0&&rounds(items,state).length>compression.maxTurns)
    items=afterSummary(items,summary);
  // Match only what would be visible to this friend, including the proposed
  // line, quoted messages and voice transcripts. Never execute a preview.
  if(role&&hasForgottenFacts(state,roleId)){
    const redact=R.get('memory').forgottenRedactor(state,roleId,dataDir);
    items=items.map(row=>redactRow(row,redact));
  }
  const {recent}=history.splitHistory(rounds(items,state),compression,false);
  const maxContextTokens=worldbookWindow(config);
  const plan=Worldbook.resolveForRole(state,roleId,{messages:recent.flat(),currentIds:[id],maxContextTokens,messageIds:role?internalIds(state,roleId):undefined});
  return {...Worldbook.diagnostics(plan,roleId,Infinity),paused:!plan.enabled,model:config?.model||'',maxContextTokens,
    estimated:!config||config.capacity?.source==='fallback'};
}
function imageOf(m){return ModelImages.source(m).image;}
function messagesWithImages(state,roleId,images){
  const lookup=state[Symbol.for('pipi.imageReferences')];
  const candidates=lookup?lookup(roleId,[...images]):state.messages;
  return candidates.filter(message=>message.roleId===roleId&&images.has(imageOf(message)));
}
const unknownSticker='这张表情还未标注含义，图片内容不可见。';
function imageDescription(m,state){
  if(ModelImages.expired(m,'image'))return ModelImages.imageText(m);
  const fallback=m.sender!=='user'?'内容不可见':m.meta?.stickerId?unknownSticker:'用户发了一张图片，你看不到内容';
  const desc=stickerHistoryDescription(state,m,{assistant:m.sender==='assistant'})||(m.meta?.caption||m.caption||'');
  return imageLabel(m)+(desc||fallback);
}
function voiceDescription(m){
  const text=((m.meta?.expired||m.expired)?.reason&&(m.meta?.transcript||m.transcript))||Worldbook.voiceText(m)||(ModelImages.expired(m,'voice')?'[语音已过期]':m.content||'未转写的语音');
  const {contentEmotion,voiceEmotion}=m.meta||{};
  const cues=[contentEmotion&&'内容情绪：'+contentEmotion,voiceEmotion&&'声音情绪：'+voiceEmotion].filter(Boolean);
  return (m.sender==='assistant'?dialogueText(Voice.displayText(text,{source:m.type})):text)+'（语音）'+(cues.length?'\n[情绪识别仅供参考，可能误判，请以对方原话为准]\n'+cues.join('\n'):'');
}
function quoteText(m,state,messageIds,dialogueContext){
  const q=m.meta?.quote;if(!q)return '';
  if(q.unavailable||history.isRecalled(q))return '（引用的消息已'+(q.unavailable==='recalled'||history.isRecalled(q)?'撤回':'删除')+'）\n';
  let content=q.type==='image'?'':q.type==='voice'?[...voiceDescription(q)].slice(0,60).join(''):[...(q.sender==='assistant'?cleanAssistantText(q.content,messageIds,dialogueContext):q.content)].slice(0,60).join('');
  if(q.type==='image'||q.image||ModelImages.expired(q,'image'))content+=(content?' ':'')+[...imageDescription({...q,meta:q.meta||{stickerId:q.stickerId,caption:q.caption,stickerSemantic:q.stickerSemantic,expired:q.expired}},state)].slice(0,60).join('');
  return `（回复${q.sender==='user'?'用户':q.sender==='assistant'?'你':'系统'}的「${content}」）\n`;
}
function forwardDescription(state,m,messageIds,context){
  const lines=['[合并转发]'];
  for(const entry of Worldbook.forwardItems(m)){
    let text;
    if(entry.type==='image')text=imageDescription(entry,state);
    else if(entry.type==='voice')text=voiceDescription(entry);
    else{
      text=entry.sender==='assistant'?cleanAssistantText(entry.content,messageIds,context):entry.content;
      if(entry.meta?.image||entry.image||ModelImages.expired(entry,'image'))text+=' '+imageDescription(entry,state);
    }
    lines.push((entry.senderName||'')+'：'+quoteText(entry,state,messageIds,context)+text);
  }
  return lines.join('\n');
}
function render(state,m,canSeeImage,dataDir,messageIds,{unreadableImages,originalStickers,omitTime=false}={}){
  if(displayOnly(m))return null;
  const who=m.sender==='assistant'?'角色':'用户';let content;
  const dialogueContext={names:dialogueNames(state,m.roleId)};
  if(history.isRecalled(m))content=(m.meta.recalledBy==='assistant'||m.meta.author==='assistant'||m.meta.author===m.roleId?'你':'用户')+'撤回了一条消息';
  else if(m.meta?.kind==='payment-receipt')content=`[系统记录] 用户已${m.meta.paymentType==='redpacket'?'领取':'收款'}角色发出的${m.meta.paymentType==='redpacket'?'红包':'转账'}：${(m.meta.amountCents/100).toFixed(2)}元；领取人：用户`;
  else if(m.meta?.kind==='payment-notice'){
    const tx=state.wallet.transactions.find(t=>t.id===m.meta.transactionId),label=(m.meta.paymentType||tx?.type)==='redpacket'?'红包':'转账',amount=((m.meta.amountCents??tx?.amountCents??0)/100).toFixed(2);
    const actor=m.meta.actor==='assistant'?'角色':m.meta.actor==='user'?'用户':null;
    if(m.meta.action==='expire')content=`[系统记录] ${tx?.direction==='in'?'角色':'用户'}发出的${label}已到期，系统已自动退还给${tx?.direction==='in'?'角色':'用户'}：${amount}元`;
    else if(actor&&['receive','return'].includes(m.meta.action))content=`[系统记录] ${actor}已${m.meta.action==='return'?'退还':label==='红包'?'领取':'收款'}${actor==='角色'?'用户':'角色'}发出的${label}：${amount}元`;
    else content='[系统记录] '+m.content;
  }
  else if(m.sender==='system'&&m.meta?.photoFailed)content=m.meta.photoFailed==='partial'?'[系统记录] 角色刚才要发的照片只生成了一部分，其余没有生成，用户没有收到其余的。':'[系统记录] 角色刚才要发的照片没有生成，用户没有收到。';
  else if(m.meta?.kind==='pat')content='[系统记录] '+(m.meta.author==='me'?(m.meta.target==='self'?'用户拍了拍自己':'用户拍了拍角色'):'角色拍了拍用户')+S.formatPatSuffix(m.meta.patText);
  else if(['redpacket','transfer'].includes(m.type)){
    const tx=state.wallet.transactions.find(t=>t.id===m.meta?.transactionId),status=tx?.status||m.meta?.status||'pending';
    const statusText=['received','accepted','claimed','completed'].includes(status)?'已领取':status==='refunded'||status==='returned'?'已退还':'待领取';
    content=`[系统记录] ${who}发出${m.type==='redpacket'?'红包':'转账'}：${((m.meta?.amountCents??tx?.amountCents??0)/100).toFixed(2)}元；${m.type==='redpacket'?'祝福语':'说明'}：${m.meta?.note||tx?.note||'无'}；当前状态：${statusText}${m.sender==='user'&&status==='pending'&&m.meta?.transactionId?'；交易标识：'+m.meta.transactionId:''}`;
    if(m.type==='redpacket'&&(m.meta?.stickerImage||tx?.stickerImage))content+='；附有红包表情';
  }
  else if(m.type==='voice')content=m.sender==='assistant'?stripMessageNumbers(voiceDescription(m),messageIds):voiceDescription(m);
  else if(m.type==='forward')content=forwardDescription(state,m,messageIds,dialogueContext);
  else content=m.type==='image'?'':m.sender==='assistant'?cleanAssistantText(m.content,messageIds,dialogueContext)+(m.meta?.degradedFromVoice?'（注：该条仅以普通文字发出，未发送语音）':''):m.content;
  if(ModelImages.expired(m,'image'))content=(content?content+'\n':'')+ModelImages.imageText(m);
  const unreadable=unreadableImages?.has(m.id);
  if(unreadable)content=(content?content+'\n':'')+(m.meta?.stickerId?imageDescription(m,state):'[历史图片当前无法读取] '+(m.meta?.caption||'没有可用转述，不要推测图片内容。'));
  const image=unreadable?'':imageOf(m),prefix=quoteText(m,state,messageIds,dialogueContext);
  const hasSemantic=Boolean(stickerDescription(state,m));
  const semantic=hasSemantic?stickerHistoryDescription(state,m,{assistant:m.sender==='assistant'}):'';
  const resolved=image&&!hasSemantic&&canSeeImage?ModelImages.dataUrl(dataDir,image,m.meta?.modelImage,m.meta?.stickerId&&originalStickers?.has(image)):image;
  if(image&&hasSemantic)content=prefix+(content?content+'\n':'')+imageLabel(m)+semantic;
  else if(resolved&&canSeeImage){const part={type:'image_url',image_url:{url:resolved}};imageSources.set(part,{image,modelImage:m.meta?.modelImage,messageId:m.id,label:imageLabel(m)});content=[{type:'text',text:prefix+(content?content+'\n':'')+imageLabel(m)+(ModelImages.cached(dataDir,image)?.montage?'\n'+ModelImages.MONTAGE_NOTICE:'')},part];}
  else if(image)content=prefix+(content?content+'\n':'')+imageDescription(m,state);
  else content=prefix+content;
  const systemRecord=['redpacket','transfer'].includes(m.type)||['payment-receipt','payment-notice','pat'].includes(m.meta?.kind)||m.sender==='system'&&Boolean(m.meta?.photoFailed);
  const userTime=!omitTime&&m.sender==='user'&&!systemRecord&&!history.isRecalled(m)?formatMessageTime(m.createdAt,state.settings?.timezone):'';
  if(userTime){
    const tag=`<message_time>${userTime}</message_time>`;
    if(Array.isArray(content)){
      const textPart=content.find(part=>part?.type==='text');
      if(textPart)textPart.text=textPart.text?textPart.text+'\n'+tag:tag;
      else content.unshift({type:'text',text:tag});
    }else content=content?content+'\n'+tag:tag;
  }
  const result={role:m.sender==='assistant'&&!systemRecord?'assistant':'user',content};
  recordIds.set(result,m.id);chatSources.set(result,m.id);
  if(systemRecord)systemRecordMessages.add(result);
  if(m.type==='image'||m.type==='voice'||Boolean(m.meta?.image)||ModelImages.expired(m,'image'))mediaMessages.add(result);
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
const spokenText=m=>m.sender==='user'&&['text','voice'].includes(m.type)&&!history.isRecalled(m)?String(m.type==='voice'?m.meta?.transcript||'':m.content||''):'';
// Older versions stored unmarked thinking as ordinary bubbles. Sending them
// back teaches the model to keep doing it. The saved chat stays untouched.
function draftRows(state,items){
  const hidden=new Set(),users=[],role=state.roles?.find(r=>r.id===items[0]?.roleId);
  for(let i=0;i<items.length;i++){
    const m=items[i];
    const said=spokenText(m);if(said)users.push(said);
    const run=[];
    while(i<items.length&&items[i].sender==='assistant'&&items[i].type==='text'&&!items[i].meta?.replyClassified&&!history.isRecalled(items[i]))run.push(items[i++]);
    if(!run.length)continue;
    i--;
    if(run.length<2||!users.length||!chatDraft(role,users.slice(-4)))continue;
    const cut=draftHead(run.map(row=>String(row.content)).join('\n'));
    for(let end=0,n=0;cut&&n<run.length;n++){end+=String(run[n].content).length+1;if(end<=cut)hidden.add(run[n]);}
  }
  return hidden;
}
function renderHistory(state,items,canSeeImage,dataDir,messageIds,options={}){
  const drafts=draftRows(state,items);
  const dialogueContext=items.length?{names:dialogueNames(state,items[0].roleId)}:undefined;
  const roleId=items[0]?.roleId,memory=state.engine?.data?.memory;
  const redact=!options.omitTools&&(memory?.forgetMarkers?.[roleId]||memory?.forgottenHashes?.[roleId])
    ?options.redact||R.get('memory').forgottenRedactor(state,roleId,dataDir):undefined;
  return items.flatMap((m,index)=>displayOnly(m)||m.sender==='system'&&!m.meta?.kind&&/^你已添加了“.*”，现在可以开始聊天了。$/u.test(m.content)?[]:[...(drafts.has(m)||emptyAssistantReply(m,dialogueContext)?[]:[render(state,m,canSeeImage&&(!options.visualIds||options.visualIds.has(m.id)),dataDir,messageIds,options)]),...(options.omitTools?[]:H.messages(state,m,redact)).flatMap(message=>{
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
    if(message.role==='assistant'&&!message.content&&!message.tool_calls?.length)return [];
    recordIds.set(message,m.id);return message;
  })]);
}
function hasForgottenFacts(state,roleId){
  const memory=state.engine.data.memory;
  return memory?.forgetMarkers?.[roleId]||memory?.forgottenHashes?.[roleId];
}
// Redact only the model's copy. The transcript, quote and cursor IDs on
// disk remain untouched, including when summary mode is turned off.
function redactRow(m,redact,visualIds){
  const content=typeof m.content==='string'?redact(m.content,m.sender):m.content;
  const meta=m.meta;
  const transcript=m.transcript?redact(m.transcript,m.sender):m.transcript;
  if(!meta?.transcript&&!meta?.caption&&!meta?.quote&&!meta?.entries&&transcript===m.transcript)return content===m.content?m:{...m,content};
  const clean={...meta};
  if(meta?.caption){
    clean.caption=redact(meta.caption,m.sender);
    if(clean.caption!==meta.caption)visualIds?.delete(m.id);
  }
  if(meta?.transcript)clean.transcript=redact(meta.transcript,m.sender);
  if(meta?.quote)clean.quote=redactRow(meta.quote,redact,visualIds);
  if(Array.isArray(meta?.entries))clean.entries=meta.entries.map(row=>redactRow(row,redact,visualIds));
  return {...m,content,meta:clean,...(transcript?{transcript}:{})};
}
function summaryLines(state,rows,dataDir,messageIds,redact){
  const safe=rows.filter(m=>m.sender!=='assistant'||!suspectDraft(withoutThoughtTags(m.meta?.transcript||m.content)));
  return renderHistory(state,safe,false,dataDir,messageIds,{omitTools:true,omitTime:true})
    .filter(m=>!m.tool_calls&&m.role!=='tool')
    .map(m=>(m.role==='assistant'?'你':'用户')+'：'+redact(stripMessageNumbers(
      typeof m.content==='string'?m.content.replace(/；交易标识：[^；\n]+/g,''):'',messageIds),m.role));
}
function assertActive(signal){if(signal?.aborted)throw signal.reason instanceof Error?signal.reason:new DOMException('回复已被新消息打断','AbortError');}
async function run({getState,scheduleReader,getRoleMessage,getMessageRole,getMessageSource,mutate,roleId,targetId,ceilingId=targetId,currentIds,retryContext,executionId,kind='chat',outreach=false,instruction='',worldbookText,replyGuidance=false,purpose='chat',signal,tools=[],executeTool,onUsage,onRetry,onStreamEvent,onReply,onTruncated,onMemoryRead,onProgress,onStepText,onToolResult,onSummaryDue,onDeferredMedia,takeFeedback,textOnly=false,modelApi=defaultModels,now=Date.now,allowToolOnly=false,dataDir,runBackground,localMode=false}){
  const isMoment=kind==='moment';
  const ctx={getState,scheduleReader,getRoleMessage,getMessageRole,getMessageSource,mutate,roleId,targetId,kind,outreach,instruction,purpose,signal,onUsage,dataDir,modelApi,localMode,slots:R.contextSlots(),opSeq:Object.create(null)};
  // Chat hooks can recall private memories or consume pending chats; public posts have their own context.
  const hook=async name=>{assertActive(signal);if(!isMoment)await R.hooks(name,ctx);assertActive(signal);};
  await hook('beforeReceive');
  let state=getState(),role=S.role(state,roleId);S.chatAllowed(role);R.ensure(state);
  const memoryPolicy=R.get('memory');
  const context=RequestContext.capture(state,roleId,{worldbook:!isMoment});
  const dispatch=modelApi===defaultModels?{getState}:{};
  const chatDispatch=modelApi===defaultModels?{getState,checkRoute:defaultModels.routeGuard(state,{purpose,role}),needsRebuild:()=>context.changed(getState())}:{};
  let recalledThisTurn=false;
  const publicWrite=operation=>operation==='post_moment'||operation==='comment_moment';
  const checkConversation=(latest=getState())=>{if(!isMoment)context.conversation(latest);};
  const messageIds=internalIds(state,roleId);
  ctx.messageIds=messageIds;
  await hook('afterReceive');
  await hook('beforePreprocess');
  const firstConfig=await (modelApi.resolveChat||modelApi.resolve)(state,purpose,{role}),canSeeImage=firstConfig.capabilities.includes('image');
  const compression=R.values(state,'compression');
  // Truncation uses original history; saved summaries resume when switching back.
  const replay=retryContext==='current'||retryContext==='original';
  // A historical retry must not consume another pending request or advance
  // compression coverage over the temporarily reordered history.
  let summary=!isMoment&&retryContext!=='original'&&compression.strategy==='summary'?state.engine.summaries[roleId]:undefined;
  const historyItems=state=>{
    if(!replay)return afterSummary(records(state,roleId,ceilingId),summary);
    const rows=records(state,roleId,retryContext==='current'?undefined:targetId);
    const target=rows.find(m=>m.id===targetId);
    if(!target)S.fail('重试的消息不存在',404,'NOT_FOUND');
    return afterSummary(rows.filter(m=>m.id!==targetId&&m.status!=='pending'),summary).concat(target);
  };
  // The app supplies an idle scheduler. Standalone pipeline callers without
  // a scheduler keep the strict synchronous coverage contract.
  const scheduled=Boolean(onSummaryDue)&&!isMoment&&!replay&&!outreach&&compression.strategy==='summary';
  const staged=summary?.ready&&scheduled?summary:null;
  if(staged){
    // Continue sending the original lines until this request needs room.
    const full=afterSummary(records(state,roleId,ceilingId),history.readBoundary(staged));
    const cap=compression.maxTurns;
    if(cap<0||rounds(full,state,cap+1).length<=cap)summary=history.previousBatch(staged);
  }
  let items=isMoment?[]:historyItems(state);
  // A reminder or proactive turn can have an image in the last completed
  // conversation. It is historical and must never require live vision.
  const initialTurns=rounds(items,state),lastGroup=initialTurns.at(-1)||[];
  // An inexpensive hint for ranking already retrieved cards. The exact
  // per-model budget (including tools and media) is applied at dispatch.
  ctx.historyPressure=scheduled&&R.isEnabled(state,'memory')&&Boolean(staged||summary||
    compression.maxTurns>0&&initialTurns.length>compression.maxTurns||
    items.reduce((n,m)=>n+(m.content?.length||0),0)>Budget.plan(firstConfig).target);
  const liveIds=new Set(currentIds||[]);
  if(targetId)liveIds.add(targetId);
  ctx.liveRequestIds=liveIds;
  const latestRound=kind==='chat'&&!outreach?lastGroup.filter(m=>m.sender==='user'&&
    (liveIds.has(m.id)||m.status==='pending'||!liveIds.size&&lastGroup.at(-1)?.sender==='user')):[];
  const lastUser=latestRound.at(-1);
  const latestRoundIds=new Set(latestRound.map(m=>m.id));
  // Reserve the four positions in order of relevance. Keep quoted originals
  // addressable even when the archived message is outside the summary window.
  const quoted=latestRound.map(m=>m.meta?.quote?.messageId).filter(Boolean).map(id=>
    state.messages.find(m=>m.id===id&&m.roleId===roleId)||getRoleMessage?.(roleId,id))
    .filter(m=>m&&m.roleId===roleId&&m.status==='sent'&&!history.isRecalled(m)&&imageOf(m));
  const historyRounds=rounds(items,state);
  const older=latestRound.length?historyRounds.slice(0,-1):historyRounds;
  const priority=[...latestRound.slice().reverse(),...quoted,...older.slice(-2).flat().reverse()];
  const visualIds=new Set();
  let bytesLeft=2*1024*1024;
  const unreadableImages=new Map(),originalStickers=new Map();
  async function prepareProjectionImage(image,imageSignal=signal,sticker=false){
    try{
      if(sticker){
        const direct=originalStickers.get(image)||await ModelImages.originalSticker(dataDir,image);
        assertActive(imageSignal);
        if(direct){originalStickers.set(image,direct);return direct;}
      }
      return await ModelImages.prepare(dataDir,image,{signal:imageSignal});
    }
    catch(error){
      assertActive(imageSignal);
      const sources=items.filter(m=>imageOf(m)===image),isCurrent=sources.some(m=>m.id===targetId||m.sender==='user'&&m.status==='pending');
      if(!['MEDIA_UNAVAILABLE','MODEL_IMAGE_INVALID'].includes(error.code)||isCurrent&&!sticker)throw error;
      for(const message of sources)unreadableImages.set(message.id,error.code);
      return null;
    }
  }
  if(!isMoment&&dataDir&&(canSeeImage||defaultModels.visionIds(state.settings.ai).length)){
    const candidates=canSeeImage?priority.filter(m=>imageOf(m)&&!stickerDescription(state,m)).slice(0,4):latestRound;
    const copies=new Map();
    for(const m of candidates){
      const image=imageOf(m);
      if(!image||copies.has(image)||originalStickers.has(image)||stickerDescription(state,m)||!canSeeImage&&m.meta?.stickerId&&m.meta?.caption)continue;
      const copy=await prepareProjectionImage(image,signal,Boolean(m.meta?.stickerId));
      if(copy&&!originalStickers.has(image))copies.set(image,copy);
    }
    if(copies.size){
      const changed=messagesWithImages(state,roleId,new Set(copies.keys())).filter(m=>m.meta?.modelImage!==copies.get(imageOf(m)).url);
      if(changed.length)mutate(latest=>{for(const m of latest.messages){const copy=m.roleId===roleId&&copies.get(imageOf(m));if(copy){m.meta??={};m.meta.modelImage=copy.url;}}},{messages:{roleId,ids:changed.map(m=>m.id),sparse:true}});
    }
    state=getState();items=historyItems(state);
  }
  if(canSeeImage)for(const item of priority){
    if(visualIds.size>=4)break;
    const image=imageOf(item);
    if(!image||visualIds.has(item.id)||unreadableImages.has(item.id)||stickerDescription(state,item))continue;
    const prepared=originalStickers.get(image)||ModelImages.cached(dataDir,image);
    const bytes=prepared?.bytes??Math.ceil(image.length*0.75);
    if(bytes<=bytesLeft){visualIds.add(item.id);bytesLeft-=bytes;}
  }
  function requireVision(messageId,config){
    const current=getState(),item=current.messages.find(m=>m.id===messageId);
    if(!item||item.meta?.kind==='recalled'||!imageOf(item)||item.meta?.caption)return;
    if(item.sender==='user'&&item.meta?.stickerId)return unknownSticker;
    // The image editor can consume an original photo even if the dialogue
    // model cannot see it. Keep the explicit "image unavailable" description.
    const editor=item.type!=='image'&&item.content?.trim()&&config.capabilities.includes('tool_use')&&
      R.get('selfie').canGenerateImages(current,S.role(current,roleId));
    if(!editor)S.fail('当前模型无法读取这张图片，请换用识图模型或配置图片转述。',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
  }
  async function captionImage(image,modelImage,messageId,{signal:captionSignal=signal,mutate:write=mutate,onUsage:record=onUsage}={}){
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
    if(dataDir&&!await prepareProjectionImage(image,captionSignal,Boolean(source?.meta?.stickerId)))return '';
    const imgUrl=ModelImages.dataUrl(dataDir,image,modelImage||sourceMessages.find(m=>m.meta?.modelImage)?.meta.modelImage,source?.meta?.stickerId&&originalStickers.has(image));
    if(!imgUrl)return '';
    const content=[{type:'image_url',image_url:{url:imgUrl}}];if(ModelImages.cached(dataDir,image)?.montage)content.unshift({type:'text',text:ModelImages.MONTAGE_NOTICE});
    let result;
    try{result=await modelApi.call(latest,{...dispatch,purpose:'caption',stopOnDraft:true,role,signal:captionSignal,onUsage:record,beforeRequest:()=>{const current=getState().messages.find(m=>m.id===messageId);if(messageId&&!current||current?.meta?.kind==='recalled'||ModelImages.expired(current,'image'))S.fail('图片已过期',422,'MEDIA_EXPIRED');},prepareMessages:async(config,messages)=>checkBudget(config,messages),messages:[{role:'system',content:R.values(latest,'caption').prompt},{role:'user',content}]});}
    catch(error){
      assertActive(captionSignal);
      if(source?.meta?.stickerId&&error.code?.startsWith('PROVIDER_'))return '';
      if(error.code!=='MEDIA_EXPIRED')throw error;
      return getState().messages.find(m=>m.id===messageId)?.meta?.caption||'';
    }
    assertActive(captionSignal);const caption=visibleText(result.message);
    if(!caption&&source?.meta?.stickerId)return '';
    if(!caption)S.fail('图片转述没有返回文字',502,'PROVIDER_EMPTY');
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
  let mediaNote='';
  let memoryRead=null,frozenMemory,frozenTurnState,frozenTurnRole,frozenTurnNotes,compactTurnNotes=[],turnContextText='',turnAnchor,requestTools=[];
  const projectionSources=new WeakMap(),requestPrefixes=new WeakMap();
  function copyMessage(message,projection){
    const copy=projection??{...message};
    if(Array.isArray(copy.content))copy.content=copy.content.map(part=>{
      const next={...part,...(part.image_url?{image_url:{...part.image_url}}:{})};
      if(imageSources.has(part))imageSources.set(next,imageSources.get(part));
      return next;
    });
    if(!projection&&message.tool_calls)copy.tool_calls=structuredClone(message.tool_calls);
    for(const map of [recordIds,chatSources])if(map.has(message))map.set(copy,map.get(message));
    for(const set of [systemRecordMessages,mediaMessages])if(set.has(message))set.add(copy);
    projectionSources.set(copy,projectionSources.get(message)||message);
    return copy;
  }
  function withContext(message,text){
    const copy=copyMessage(message);
    copy.content=Array.isArray(copy.content)?[{type:'text',text},...copy.content]:text+'\n'+copy.content;
    requestPrefixes.set(copy,text);return copy;
  }
  const checkMemory=()=>{
    const latest=getState();
    memoryPolicy.assertReadStamp(latest,roleId,memoryRead,dataDir,getRoleMessage,getMessageRole,getMessageSource);
    checkConversation(latest);
  };
  function refreshExpired(messages,canSeeImage){
    const latest=getState(),byId=new Map(latest.messages.map(message=>[message.id,message]));
    const hasExpired=message=>Boolean(message.meta?.expired||message.meta?.quote?.expired||message.type==='forward'&&message.meta.entries.some(hasExpired));
    for(const message of messages){
      const id=chatSources.get(message);if(!id)continue;
      const current=byId.get(id);if(!current||!hasExpired(current))continue;
      const content=render(latest,forModel(current),canSeeImage&&visualIds.has(current.id),dataDir,messageIds,{originalStickers}).content,prefix=requestPrefixes.get(message);
      message.content=prefix?(Array.isArray(content)?[{type:'text',text:prefix},...content]:prefix+'\n'+content):content;
    }
  }
  function joinContent(parts){
    const notes=[],text=parts.map(m=>{const prefix=requestPrefixes.get(m);if(!prefix)return m.content;notes.push(prefix);return m.content.slice(prefix.length+1);});
    return [...notes,...text].join('\n');
  }
  const countedCards=new Set();
  const authorizedTools=(list,s)=>R.get('actions').filterTools(s,S.role(s,roleId),list,{localMode});
  function checkMentions(){
    if(!ctx.momentIds?.length)return;
    const live=getState(),friend=S.role(live,roleId);
    for(const id of ctx.momentIds){
      const post=live.moments.find(m=>m.id===id);
      if(!post||!MomentVisibility.forRole(post,friend)||friend.deleted||
        (frozenTurnState.moments.find(m=>m.id===id)?.pendingMentions?.includes(roleId)&&friend.muted))
        S.fail('朋友圈可见范围已改变',409,'ACTION_REVOKED');
    }
  }
  const beforeRequest=()=>{
    checkMentions();
    if(!isMoment)context.check(getState());
    if(authorizedTools(ctx.sentTools,getState()).length!==ctx.sentTools.length){
      logger.warn('互动开关、联系人限制或额度变化，本次请求未发送');
      S.fail('互动开关或额度已变化，请重新发送',409,'ACTION_REVOKED');
    }
    refreshExpired(ctx.sentMessages.flatMap(m=>joinedSources.get(m)||[m]),ctx.sentConfig.capabilities.includes('image'));
    for(const m of ctx.sentMessages){const parts=joinedSources.get(m);if(parts)m.content=joinContent(parts);}
    checkMemory();
    // The provider has accepted this projection for dispatch. Retries and
    // tool continuations may include cards already seen in the same turn.
    const ids=memoryRead?.cards.map(([id])=>id).filter(id=>!countedCards.has(id));
    if(ids?.length){
      mutate(st=>require('./memory-store.cjs').reinforceAccess(dataDir,st,ids),{messages:false});
      for(const id of ids)countedCards.add(id);
    }
  };
  function memoryExposure(){
    const latest=getState(),memory=R.get('memory'),store=require('./memory-store.cjs');
    const enabled=!isMoment&&R.isEnabled(latest,'memory');
    const cards=enabled?(ctx.recalledMemories||[]).map(c=>store.getCard(dataDir,latest,roleId,c.id)).filter(c=>c?.status==='active'&&memory.validSources(c,latest,roleId,getRoleMessage,getMessageRole,getMessageSource)):[];
    const visibleProfile=enabled?memory.profileForAI(dataDir,latest,roleId,getRoleMessage,getMessageRole,getMessageSource):null;
    const profile=store.formatProfileText(visibleProfile);
    return {latest,cards,usedCards:fitCards(cards,latest.settings.timezone),profile,visibleProfile};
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
    const lookups=new Map(),shared=new Set();
    for(const message of messages){
      for(const call of message.tool_calls||[]){
        const operation=toolOperation(call);
        if(operation==='recall_memory'&&summaryText&&!recordIds.has(message)){
          try{lookups.set(call.id,JSON.parse(call.function.arguments)?.query);}catch{}
        }
        if(memory.isMemoryTool(operation)){calls.set(call.id,operation);call.function.arguments=privateToolArguments(call,operation);}
      }
      const name=message.role==='tool'&&calls.get(message.tool_call_id);
      if(name){
        let parsedContent=null;
        try{parsedContent=JSON.parse(message.content);}catch{}
        if(parsedContent!==null){
          const receipt=memory.toolResultForAI(name,parsedContent,latest,roleId,dataDir,getRoleMessage,getMessageRole,getMessageSource);
          if(receipt?.memories)recalledByTool.set(message.tool_call_id,receipt.memories);
          // An empty lookup refers only to cards. Never persist a summary in a
          // tool receipt or reintroduce a forgotten value on a later replay.
          if(!recordIds.has(message)&&name==='recall_memory'&&receipt?.count===0&&summaryText){
            const excerpts=history.summaryMatches(summaryText,lookups.get(message.tool_call_id),shared);
            if(excerpts.length)receipt.chatSummary=excerpts;
            receipt.message='长期记忆卡无匹配，可结合之前聊天的整理记录和已有对话。';
          }
          message.content=JSON.stringify(receipt);
        }
      }
    }
    return {...frozenMemory,latest,usedCards:recalledThisTurn?[]:[...frozenMemory.usedCards],profile:recalledThisTurn?'':frozenMemory.profile,recalledByTool};
  }
  // Same-model continuations may require private provider replay fields.
  // Project a separate copy before trying a different provider or model.
  const stepOrigins=new WeakMap();
  // Keep provider continuation fields only while they don't contain a
  // withdrawn message or a fact just removed by this turn.
  function filterStepMetadata(message,contains,replacement){
    const origin=stepOrigins.get(message);
    if(!origin)return;
    for(const key of Object.keys(message)){
      if(['role','content','tool_calls'].includes(key)||!contains(message[key]))continue;
      if(key==='reasoning_content')message[key]=replacement;
      else delete message[key];
    }
    origin.thoughts=origin.thoughts.filter(part=>!contains(part));
  }
  let hasQueryReceipt=false;
  function modelOrigin(config){
    const {sourceId,id,model,baseUrl}=config;
    return {identity:JSON.stringify([sourceId,id,model,baseUrl,config.sourceProtocol]),sourceId,baseUrl};
  }
  async function prepareMessages(config,messages,planning=false){
    // A previous candidate may have committed another summary batch. Model
    // adapters still hold the original array, so project the current prefix.
    if(strictSummary)messages=ctx.messages;
    const latest=getState();
    if(context.changed(latest)){
      // A tool transcript can itself contain material derived from the old book.
      // Do not replay it or discard a completed action to rebuild that turn.
      if(recalledThisTurn||messages.at(-1)?.role==='tool')context.check(latest);
      context.conversation(latest);
      planWorldbook=planFor(latest);
      worldbook=planWorldbook(worldbookWindow(firstConfig));
      ctx.messages[0]=system(initialState,initialRole,{summary:summaryText,worldbook});
      messages=ctx.messages;
      turnContextText=buildTurnContext(worldbook);
      context.stamp.books=RequestContext.bookVersion(latest,roleId);
    }
    // A short confirmation can represent a completed write on a text-only
    // fallback. It cannot replace the data returned by a query.
    if(hasQueryReceipt&&!config.capabilities.includes('tool_use'))
      S.fail('备用模型无法接收本轮工具查询结果，请换用支持工具调用的模型。',422,'PROVIDER_PROTOCOL_UNSUPPORTED');
    const origin=modelOrigin(config);
    const projected=messages.map(message=>{
      const from=stepOrigins.get(message);
      if(!message.tool_calls)return copyMessage(message);
      if(from?.identity===origin.identity){
        const copy=copyMessage(message);
        if(from.thoughts?.length)copy.content=[...structuredClone(from.thoughts),...(copy.content?[{type:'text',text:copy.content}]:[])];
        return copy;
      }
      // Models.resolve requires a service endpoint. Only endpoint-free custom
      // adapters may interpret their own opaque metadata locally.
      if(!origin.baseUrl&&!from?.baseUrl&&from?.sourceId===origin.sourceId)
        return copyMessage(message,H.stripThinkingFields(message));
      return copyMessage(message,H.transcript(message));
    });
    let candidateContext=turnContextText,candidateWorldbook=recalledThisTurn?null:worldbook;
    if(!isMoment)ctx.momentIds=[...frozenMomentIds];
    if(!isMoment&&!recalledThisTurn&&worldbookWindow(config)!==worldbookWindow(firstConfig)&&worldbook.enabled){
      const adjusted=candidateWorldbook=planWorldbook(worldbookWindow(config));
      projected[0].content=system(initialState,initialRole,{summary:summaryText,worldbook:adjusted}).content;
      if(adjusted.beforeRecent!==worldbook.beforeRecent)candidateContext=buildTurnContext(adjusted);
    }
    if(!requestTools.length&&messages.at(-1)?.role==='tool'&&projected[0]?.role==='system')
      projected[0].content+='\n本轮工具调用已结束，以下直接输出文字回复。';
    refreshExpired(projected,true);
    const prepared=[],lateNotes=[];
    for(const message of projected){
      if(message.role==='system'&&prepared.length){lateNotes.push(message.content);continue;}
      if(message.tool_calls||config.capabilities.includes('image')||!Array.isArray(message.content)){prepared.push(message);continue;}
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
            const fallback=!caption&&source&&latestRoundIds.has(source.messageId)&&requireVision(source.messageId,config);
            chunks.push((source?.label||'（图片）')+(caption||fallback||'内容不可见'));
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
    if(!isMoment&&(exposure.latest.engine.data.memory?.forgetMarkers?.[roleId]||exposure.latest.engine.data.memory?.forgottenHashes?.[roleId])){
      const maskPayload=raw=>{
        try{
          const input=JSON.parse(raw),clean=memoryPolicy.maskedView(exposure.latest,roleId,input,dataDir,'assistant');
          return JSON.stringify(input)===JSON.stringify(clean)?raw:JSON.stringify(clean);
        }catch{return redact(raw);}
      };
      for(const message of prepared){
        for(const call of message.tool_calls||[]){
          const safe=maskPayload(call.function.arguments);
          if(safe!==call.function.arguments){call.function.arguments=safe;delete message.nativeContinuation;}
        }
        if(typeof message.content==='string')message.content=message.role==='tool'?maskPayload(message.content):redact(message.content,message.role);
        else if(Array.isArray(message.content))for(const part of message.content)if(part.type==='text')part.text=redact(part.text,message.role);
      }
    }
    const anchor=prepared.find(message=>projectionSources.get(message)===turnAnchor);
    const anchorIndex=anchor?prepared.indexOf(anchor):prepared.length;
    let attached;
    function attachContext(text){
      attached=text;
      const prefix=redact(text+(mediaNote?'\n'+mediaNote:'')+(lateNotes.length?'\n'+lateNotes.join('\n'):'')+(facts.length?'\n[系统记录] 本轮已经处理的动作：'+facts.join(' '):''));
      prepared[anchorIndex]=anchor?withContext(anchor,prefix):{role:'user',content:prefix};
    }
    if(!isMoment)attachContext(candidateContext);
    const sentTools=config.capabilities.includes('tool_use')?requestTools:[];
    const adjustment=getState().engine.data.compression.estimates?.[roleId];
    const {trigger,target,hard}=Budget.plan(config,compression.triggerRatio,adjustment);
    // Count the nullable properties actually sent to compatible providers.
    const projectedTools=!config.sourceProtocol||config.sourceProtocol==='openai-compatible'
      ?require('../provider-dialogue.cjs').compatibleTools(sentTools):sentTools;
    const toolCost=estimate({messages:[],tools:projectedTools});
    if(toolCost>hard)Budget.toolsTooLarge();
    // Measure each complete round once. A smaller candidate must never
    // destructively trim the source history for another candidate.
    const costs=kept.map(()=>0);
    let fixed=toolCost;
    for(const message of prepared){
      const group=groupById.get(recordIds.get(message));
      if(group===undefined||group===kept.length-1)fixed+=estimate(message);
      else costs[group]+=estimate(message);
    }
    const recentCost=costs.slice(-16).reduce((sum,n)=>sum+n,0);
    const compactFor=()=>fixed+(compression.strategy==='summary'?recentCost:0)>target;
    if(!isMoment&&compactFor()){
      const other=fixed-estimate(prepared[anchorIndex]);
      exposure.profile='';
      // A small window may not even hold 16 rounds without any memories.
      // Keep room for the last exchange and up to two short priority cards.
      const previous=costs.at(-2)||0;
      const priorityBudget=Math.min(240,target*.1);
      // Do not charge the entire legacy summary against a card if we can
      // shorten the projected summary below. Never shorten the card itself.
      const reclaim=scheduled&&summaryText?Math.max(0,estimate(summaryText)-priorityBudget):0;
      const timezone=frozenTurnState.settings.timezone;
      exposure.usedCards=fitCards(recalledThisTurn?[]:exposure.cards,timezone,trial=>{
        attachContext(buildTurnContext(candidateWorldbook,true,trial));
        const cost=other+estimate(prepared[anchorIndex]);
        if(cost+recentCost<=target)return true;
        const card=trial.at(-1);
        return scheduled&&trial.length<=2&&(card.locked||card.memoryType==='PLAN'||card.importance>=.8)&&
          estimate(memoryText(trial,timezone))<=priorityBudget&&cost+previous-reclaim<=target;
      });
      attachContext(buildTurnContext(candidateWorldbook,true,exposure.usedCards));
      fixed=other+estimate(prepared[anchorIndex]);
      if(compactFor()&&candidateWorldbook?.enabled){
        fixed-=estimate(prepared[0])+estimate(prepared[anchorIndex]);
        candidateWorldbook=Worldbook.skipForContext(candidateWorldbook);
        prepared[0].content=redact(system(initialState,initialRole,{summary:summaryText}).content);
        attachContext(buildTurnContext(null,true,exposure.usedCards));
        fixed+=estimate(prepared[0])+estimate(prepared[anchorIndex]);
      }
    }
    // A new message must never wait for a summary. Drop only the oldest
    // complete rounds from this projection; the saved cursor does not move.
    const total=fixed+costs.reduce((sum,n)=>sum+n,0);
    // In the foreground, trim only what cannot fit. The summarizer can
    // catch up in batches without forcing the prompt down to a ratio.
    const limits=scheduled?{trigger:Infinity,target}:{trigger,target};
    let covered=0,projectionSummary=summaryText;
    if(scheduled&&!recalledThisTurn&&total>=trigger){
      const last=staged&&staged!==summary?groupById.get(staged.coveredMessageId):undefined;
      if(total>target&&last!==undefined&&last<kept.length-1){
        const cached=promptSummary(staged);
        if(cached){
          const before=estimate(prepared[0]);
          projectionSummary=cached;
          prepared[0].content=redact(system(initialState,initialRole,{summary:cached,worldbook:candidateWorldbook}).content);
          fixed+=estimate(prepared[0])-before;
          covered=last+1;
          costs.fill(0,0,covered);
        }
      }
    }
    if(scheduled&&projectionSummary&&fixed+(costs.at(-2)||0)>target){
      const before=estimate(prepared[0]);
      const base=redact(system(initialState,initialRole,{worldbook:candidateWorldbook}).content);
      const free=target-(fixed-before)-estimate(base);
      const room=free-30; // Leave room for the section label.
      const reserve=Math.min(recentCost,Math.max(0,room-240));
      const compact=history.fitSummary(projectionSummary,historyQuery,room-reserve,estimate);
      prepared[0].content=compact?redact(system(initialState,initialRole,{summary:compact,worldbook:candidateWorldbook}).content):base;
      fixed+=estimate(prepared[0])-before;
    }
    if(fixed>hard){
      if(prepared.some(m=>m.role==='tool'&&!recordIds.has(m)))S.fail('本轮工具结果超出模型的对话容量，已执行的动作不会自动重做。请换用容量更大的模型。',422,'CONTEXT_LIMIT');
      if(fixed-toolCost<=hard)Budget.toolsTooLarge();
      if(prepared.some(m=>Array.isArray(m.content)&&latestRoundIds.has(recordIds.get(m))))S.fail('本轮图片和文字超过模型的对话容量，请减少附件或换用容量更大的模型。',422,'CONTEXT_LIMIT');
      if(summaryText)S.fail('聊天摘要和本轮内容超过了当前模型的对话容量，请换用容量更大的模型。',422,'CONTEXT_LIMIT');
      S.fail('人设和这一轮的消息太长，超过了当前模型的对话容量。请缩短人设，或换一个容量更大的模型。',422,'CONTEXT_LIMIT');
    }
    let start=Math.max(covered,Budget.historyStart(fixed,costs,compression,limits));
    if(scheduled&&!recalledThisTurn&&total>=trigger)onSummaryDue(1+start);
    if(planning)return start;
    if(strictSummary&&!recalledThisTurn){
      refill();
      if(!retainOnFailure&&(start||queue.length)){
        await compressFor(config,start);
        return prepareMessages(config,ctx.messages);
      }
      // A soft trigger may fail on the initial model while all originals
      // still fit. Never satisfy a smaller retry budget by dropping them.
      if(retainOnFailure&&(fixed+costs.reduce((sum,n)=>sum+n,0)>hard||
        start&&(config.retryInputTarget||config.id!==firstConfig.id||config.maxContextTokens!==firstConfig.maxContextTokens)))
        S.fail('整理旧聊天失败，无法在当前模型的对话容量内保留连续记录，请稍后重试或换用容量更大的模型。',422,'CONTEXT_LIMIT');
      start=0;
    }else if(!scheduled&&summaryText&&(start||turns.length>recent.length)){
      // Historical replays and outreach cannot advance the shared anchor.
      S.fail('当前模型的对话容量无法保留摘要后的完整聊天，请换用容量更大的模型。',422,'CONTEXT_LIMIT');
    }
    if(scheduled&&!recalledThisTurn&&anchor&&(turns.length>kept.length||start>covered)){
      const offset=turns.length-kept.length,end=offset+start;
      const excerpt=history.pendingExcerpt(turns,covered?offset+covered:0,end,roleId,historyQuery,redact,exposure.usedCards);
      if(excerpt&&!attached.includes(excerpt)&&!prepared[0].content.includes(excerpt)){
        const note='旧聊天中对方曾说过：'+JSON.stringify(stripMessageNumbers(excerpt,messageIds));
        const remaining=target-fixed-costs.slice(start).reduce((sum,n)=>sum+n,0);
        if(estimate(note+'\n')<=remaining)attachContext(attached.replace('</turn_context>',()=>note+'\n</turn_context>'));
      }
    }
    if(start){
      let write=0;
      for(const message of prepared)if(!(groupById.get(recordIds.get(message))<start))prepared[write++]=message;
      prepared.length=write;
    }
    const mergeable=m=>!(instruction&&projectionSources.get(m)===turnAnchor)&&(m.role==='user'||m.role==='assistant')&&!m.tool_calls&&typeof m.content==='string'&&m.content.length>0;
    const canJoin=(a,b)=>b.role===a.role&&mergeable(b)&&systemRecordMessages.has(b)===systemRecordMessages.has(a)&&!(a.role==='assistant'&&(mediaMessages.has(a)||mediaMessages.has(b)));
    for(let i=0;i<prepared.length;){
      const first=prepared[i];let end=i+1;
      if(mergeable(first))while(end<prepared.length&&canJoin(first,prepared[end]))end++;
      if(end>i+1){const parts=prepared.slice(i,end),merged=copyMessage(first);merged.content=joinContent(parts);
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
    // A detached result may use this same window plus newer dialogue. Keep
    // the boundary only, never a copy of the messages while the tool runs.
    const firstRow=kept[start]?.[0];
    ctx.sentHistoryStart=firstRow&&{id:firstRow.id,at:firstRow.createdAt};
    ctx.sentWorldbook=candidateWorldbook;
    ctx.sentMessages=prepared;ctx.sentConfig=config;ctx.sentTools=sentTools;ctx.projectedTools=projectedTools;return prepared;
  }
  if(!isMoment&&!canSeeImage){
    for(const item of latestRound){
      const image=imageOf(item);if(!image||unreadableImages.has(item.id)||stickerDescription(state,item)||item.meta?.caption)continue;
      const caption=await captionImage(image,item.meta?.modelImage,item.id);
      if(!caption)requireVision(item.id,firstConfig);
    }
    state=getState();items=historyItems(state);
  }
  await hook('afterPreprocess');ctx.turnNow=now();await hook('beforeAssemble');
  const dialogueContext=()=>({names:dialogueNames(getState(),roleId),request:!isMoment?lastUser?.meta?.transcript||lastUser?.content:''});
  checkConversation();
  let redact=memoryPolicy.forgottenRedactor(state,roleId,dataDir);
  function forModel(m){return redactRow(m,redact,visualIds);}
  if(!isMoment&&hasForgottenFacts(state,roleId))items=items.map(forModel);
  const turns=rounds(items,state);
  const historyQuery=scheduled?redact(latestRound.filter(m=>!m.meta?.forwardedFromRole&&!history.isRecalled(m))
    .map(m=>m.meta?.transcript||m.content).join(' ').slice(-400),'user'):'';
  if(scheduled&&turns.length>=history.leadTurns(compression.maxTurns))onSummaryDue?.(0);
  const {recent}=history.splitHistory(turns,compression,outreach);
  let kept=recent;
  const cleanBatch=text=>suspectDraft(text)?'':history.cleanSummary(dialogueText(text||'',messageIds,{names:dialogueContext().names}),redact);
  function promptSummary(batch,latest=cleanBatch(batch?.text)){
    const excerpts=historyQuery?history.relevantChapters(batch,historyQuery,redact):'';
    return [history.summaryForPrompt(latest),excerpts&&cleanBatch(excerpts)].filter(Boolean).join('\n');
  }
  let storedSummary=cleanBatch(summary?.text),summaryText=promptSummary(summary,storedSummary);
  const keptFlat=kept.flat();
  for(const item of quoted)if(visualIds.has(item.id)&&!keptFlat.some(m=>m.id===item.id))keptFlat.unshift(forModel(item));
  // Automation templates describe the task, not what a participant said.
  const triggerText=worldbookText??(outreach||replyGuidance?'':instruction);
  const planFor=latest=>Worldbook.planForRole(latest,roleId,{messages:keptFlat,instruction:triggerText,currentIds:latestRoundIds,messageIds});
  if(!isMoment)context.stamp.books=RequestContext.bookVersion(state,roleId);
  let planWorldbook=isMoment?null:planFor(state);
  let worldbook=planWorldbook?.(worldbookWindow(firstConfig));
  const buildTurnContext=(worldbook,compact=false,cards=compact?[]:frozenMemory.usedCards)=>turnContext(frozenTurnState,frozenTurnRole,ctx.turnNow,{compact,cards,profile:compact?'':frozenMemory.profile,notes:compact?compactTurnNotes:frozenTurnNotes,worldbook:worldbook?.beforeRecent||'',localMode,momentIds:ctx.momentIds,showPhotoHistory:ctx.showPhotoHistory});
  const initialState=state,initialRole=role;
  function refreshAfterForget(latest){
    redact=memoryPolicy.forgottenRedactor(latest,roleId,dataDir);
    ctx.messages=H.filterReplay(ctx.messages,redact,m=>recordIds.has(m));
    summaryText=history.cleanSummary(summaryText,redact);
    // A quote or transcript is part of a larger string after rendering. Mask
    // the original fields first, and update only rows still in this request.
    const changed=new Map();
    for(const [i,row] of keptFlat.entries()){
      const clean=forModel(row);
      if(clean!==row){keptFlat[i]=clean;changed.set(row.id,clean);}
    }
    const hidden=value=>history.containsForgotten(value,redact,'assistant');
    for(const message of ctx.messages){
      filterStepMetadata(message,hidden,'[已遗忘]');
      const row=changed.get(chatSources.get(message));
      if(row)message.content=render(latest,row,canSeeImage&&visualIds.has(row.id),dataDir,messageIds,{unreadableImages,originalStickers}).content;
    }
    frozenTurnState=latest;
    if(!recalledThisTurn&&!isMoment){
      planWorldbook=planFor(latest);
      worldbook=planWorldbook(worldbookWindow(firstConfig));
      ctx.messages[0]=system(initialState,initialRole,{summary:summaryText,worldbook});
    }
  }
  const base=isMoment?momentSystem(state,role,ctx.turnNow):system(state,role,{summary:summaryText,worldbook});
  ctx.messages=isMoment
    ?[base,{role:'user',content:instruction||'以你的角色身份写一条公开朋友圈动态。只输出正文。'}]
    :[base,...renderHistory(state,keptFlat,canSeeImage,dataDir,messageIds,{unreadableImages,originalStickers,visualIds,omitTools:outreach,redact}),...(instruction?[{role:'user',content:instruction}]:[])];
  ctx.showPhotoHistory=R.values(state,'actions',{localMode}).allowProfile!==false||R.get('selfie').canGenerateImages(state,role);
  ctx.role=role;ctx.turnNotes=[];await hook('afterAssemble');await hook('beforeCompress');
  // Hook background belongs to this turn, including legacy extension hooks that
  // appended their own system record. Providers still receive one system only.
  ctx.messages=ctx.messages.filter((message,index)=>{if(index&&message.role==='system'){ctx.turnNotes.push(message.content);return false;}return true;});
  frozenMemory=memoryExposure();
  memoryRead=memoryPolicy.createReadStamp(frozenMemory.latest,roleId,frozenMemory.usedCards,frozenMemory.profile,frozenMemory.visibleProfile);
  if(!isMoment){
    ctx.momentIds=[];
    frozenTurnState=frozenMemory.latest;frozenTurnRole=role;frozenTurnNotes=[...ctx.slots.texts(),...ctx.turnNotes];compactTurnNotes=[...ctx.slots.entries().filter(item=>item.owner!=='selfie').map(item=>item.text),...ctx.turnNotes];
    turnContextText=buildTurnContext(worldbook);
    turnAnchor=ctx.messages.at(-1)?.role==='user'?ctx.messages.at(-1):undefined;
    if(!turnAnchor){turnAnchor={role:'user',content:''};ctx.messages.push(turnAnchor);}
  }
  requestTools=structuredClone(authorizedTools(typeof tools==='function'?tools(state,role,firstConfig):tools,state));
  const stableTools=requestTools;
  const pruneHistory=()=>{const retained=new Set(kept.flat().map(m=>m.id));ctx.messages=ctx.messages.filter(m=>!recordIds.has(m)||retained.has(recordIds.get(m)));};
  const frozenMomentIds=ctx.momentIds||[],groupById=new Map();
  function indexHistory(){
    groupById.clear();
    kept.forEach((group,index)=>{for(const row of group)groupById.set(row.id,index);});
  }
  indexHistory();
  let retainOnFailure=false;
  const strictSummary=!onSummaryDue&&!isMoment&&!replay&&!outreach&&compression.strategy==='summary';
  // The SQL gap iterator belongs to the turn, not to a model candidate.
  // A primary that cannot even fit fixed costs leaves it for the fallback.
  const gap=strictSummary&&state[Symbol.for('pipi.summaryGap')]?.();
  const queue=strictSummary?turns.slice(0,turns.length-recent.length):[];
  function refill(){
    if(queue.length||!gap)return;
    while(!queue.length){
      const next=gap.next();if(next.done)return;
      queue.push(...rounds(records({...state,messages:next.value},roleId).map(forModel),state));
    }
  }
  async function compressFor(config,count){
    for(;;){
      refill();
      if(!queue.length&&!count)break;
      const batch=queue.length?queue.slice(0,history.BATCH_TURNS):kept.slice(0,Math.min(count,history.BATCH_TURNS));
      let old=batch.flat();
      const consumed=await summarize();
      if(!consumed){
        retainOnFailure=true;
        const uncommitted=queue.splice(0).flat();
        if(gap)for(const rows of gap)uncommitted.push(...records({...state,messages:rows},roleId).map(forModel));
        if(uncommitted.length){
          kept=rounds(uncommitted,state).concat(kept);
          const earlier=renderHistory(state,uncommitted,canSeeImage,dataDir,messageIds,{unreadableImages,originalStickers,visualIds,redact});
          ctx.messages=[ctx.messages[0],...earlier,...ctx.messages.slice(1)];
          indexHistory();
        }
        break;
      }
      if(queue.length)queue.splice(0,consumed);
      indexHistory();
      count=await prepareMessages(config,ctx.messages,true);
      async function summarize(){
        const checkHistory=history.historyGuard(getState,roleId,summary,[...old,...keptFlat]);
        let attempt;
        try{
          const summaryConfig=await (modelApi.resolveChat||modelApi.resolve)(getState(),'compress',{role});
          attempt=history.summaryAttempt(getState(),roleId,{summary,compression,model:summaryConfig,chat:config,old,turns,at:now()});
          if(!attempt)return;
          let summaryMessages,lines,size=batch.length;
          for(;;){
            lines=summaryLines(state,old,dataDir,messageIds,redact);
            summaryMessages=[{role:'system',content:compression.prompt?compression.prompt+'\n'+SUMMARY_RULE:SUMMARY_PROMPT+'\n已有的旧记录里仍然成立的内容要保留。'},{role:'user',content:(summaryText?'已有记录：\n'+summaryText+'\n\n':'')+'聊天：\n'+lines.join('\n')}];
            try{checkBudget(summaryConfig,summaryMessages);break;}
            catch(error){
              if(error.code!=='CONTEXT_LIMIT'||size===1)throw error;
              size=Math.ceil(size/2);old=batch.slice(0,size).flat();
            }
          }
          attempt.through=old.at(-1).id;
          checkConversation();checkHistory();assertActive(signal);
          const result=await modelApi.call(getState(),{...dispatch,purpose:'compress',stopOnDraft:true,role,signal,onUsage,beforeRequest:checkHistory,prepareMessages:async(config,messages)=>checkBudget(config,messages),messages:summaryMessages});
          assertActive(signal);checkHistory();
          if(result.truncated)S.fail('长对话整理未完成，本次未采用。',502,'BAD_SUMMARY');
          const response=visibleText(result.message,messageIds);
          const text=history.cleanSummary(compression.prompt?response:history.preserveIdentifiers(response,old,storedSummary,true),redact);
          if(!text.trim())S.fail('整理结果没有可用内容',502,'BAD_SUMMARY');
          history.validateSummary(response,lines,summaryText,text);
          const last=old.at(-1),updatedAt=now();
          let committed;
          mutate(latest=>{
            checkConversation(latest);
            if(!latest.roles.some(r=>r.id===roleId)||!latest.messages.some(m=>m.id===last.id&&m.roleId===roleId))return;
            R.ensure(latest);
            const previous=latest.engine.summaries[roleId];
            if(previous?.coveredMessageId!==summary?.coveredMessageId||previous?.updatedAt!==summary?.updatedAt)return;
            const seq=latest[Symbol.for('pipi.messageSeq')]?.(roleId,last.id);
            committed={text,coveredUntil:last.createdAt,coveredMessageId:last.id,updatedAt,...(seq!=null?{coveredSeq:seq}:{})};
            latest.engine.summaries[roleId]=committed;
            delete latest.engine.data.compression.rejections?.[roleId];
          },{messages:{ids:[last.id],roleId,sparse:true}});
          if(!committed)S.fail('整理期间聊天记录已变更，请重新发送。',409,'CHAT_HISTORY_CHANGED');
          summary=committed;storedSummary=text;
          const covered=new Set(old.map(m=>m.id));
          summaryText=history.summaryForPrompt(text);kept=kept.filter(group=>!covered.has(group[0].id));
          ctx.messages[0]={...ctx.messages[0],content:system(state,role,{summary:summaryText,worldbook}).content};
          pruneHistory();return size;
        }catch(error){
          assertActive(signal);checkHistory();
          if(require('../providers.cjs').noReplay(error)||error.code==='CHAT_HISTORY_CHANGED'||error.code==='MEMORY_CHANGED')throw error;
          ctx.compressionError=error.message;
          mutate(latest=>{
            checkConversation(latest);R.ensure(latest);
            const data=latest.engine.data.compression;
            data.lastError={roleId,message:error.message,updatedAt:now()};
            if(attempt&&['BAD_SUMMARY','PROVIDER_EMPTY','PROVIDER_RESPONSE'].includes(error.code))
              (data.rejections??={})[roleId]=attempt;
          },{messages:false});
        }
      }
    }
  }
  if(strictSummary&&kept.length){
    // Preserve the original hook order. Dispatch repeats the check using
    // the actual candidate, including retries and tool continuations.
    try{await compressFor(firstConfig,await prepareMessages(firstConfig,ctx.messages,true));}
    catch(error){
      if(error.code!=='CONTEXT_LIMIT')throw error;
      // Dispatch may choose a larger fallback model or report CONTEXT_LIMIT.
    }
  }
  await hook('afterCompress');
  const chatUsage=onUsage&&((row)=>{
    const plan=ctx.sentWorldbook;
    return onUsage(plan?.enabled&&(plan.matched.length||plan.skippedCount||plan.unmatched.length)
      ?{...row,worldbook:Worldbook.diagnostics(plan,roleId)}:row);
  });
  let activeConfig=firstConfig,modelId,step=0,idleSteps=0,totalSteps=0,toolCount=0,executedTools=0,finishPhotoTurn=false;
  const paymentSlots={send_transfer:[],send_redpacket:[]},postSlots=new Map();
  const callSlots=new Map(),seenQueries=new Set();
  let memoryWriteDone=false;
  for(;;){
    state=getState();role=S.role(state,roleId);S.chatAllowed(role);
    ctx.role=role;ctx.step=step;
    const maxSteps=R.values(state,'actions').maxSteps;
    const toolsAllowed=!textOnly&&!finishPhotoTurn&&step<maxSteps&&toolCount<MAX_TOOL_CALLS&&idleSteps<2&&totalSteps<maxSteps+2;
    // Permissions can change while an earlier batch is being delivered.
    // Recheck the original tool set without granting new tools mid-turn.
    let permitted=stableTools;
    if(toolsAllowed&&totalSteps&&typeof tools==='function'){
      const initial=new Set(stableTools.map(t=>t.function.name));
      permitted=tools(state,role,activeConfig).flatMap(spec=>{
        if(!initial.has(spec.function.name))return [];
        if(spec.function.name!=='select_message_targets')return [spec];
        const choices=spec.function.parameters.properties.action.enum.filter(name=>initial.has(name));
        return choices.length?[require('./actions.cjs').messageTargetTool(choices)]:[];
      });
    }
    const available=toolsAllowed?authorizedTools(permitted,state):[];
    requestTools=available;
    await hook('beforeModel');checkMemory();
    if(takeFeedback)mediaNote=[mediaNote,takeFeedback()].filter(Boolean).join('\n');
    const allowEmptyResponse=!finishPhotoTurn&&(executedTools>0||memoryWriteDone)&&(typeof allowToolOnly==='function'?allowToolOnly():allowToolOnly);
    onProgress?.('model');
    let result;
    try{
      // 私聊首轮、重试和工具续答均等完整结果，朋友圈沿用模型自身配置。
      result=await modelApi.call(state,{...chatDispatch,purpose,role,modelId,stream:isMoment?undefined:false,...((textOnly||finishPhotoTurn)&&{singleAttempt:true,retry:false}),messages:ctx.messages,tools:available,completeChatReply:!isMoment,stopOnDraft:true,...(!toolsAllowed?{toolChoice:'none'}:{}),signal,onUsage:chatUsage,onRetry,onStreamEvent,prepareMessages,beforeRequest,allowEmptyResponse});
    }catch(error){
      const provider=require('../providers.cjs');
      if(provider.noReplay(error))throw error;
      // Some gateways return an explicit empty_response error for intentional
      // silence. The confirmed memory write still stands. Keep the usage error.
      if(memoryWriteDone&&allowEmptyResponse&&provider.explicitEmptyResponse(error)){
        assertActive(signal);checkMemory();ctx.text='';await hook('beforeDeliver');return ctx.text;
      }
      throw error;
    }
    checkMemory();
    const mention=ctx.momentIds?.[0];
    if(mention&&frozenTurnState.moments.some(m=>m.id===mention&&m.pendingMentions?.includes(roleId))&&
      (ctx.sentMessages||ctx.messages).some(m=>JSON.stringify(m.content).includes('[动态 #1] [提醒你看]'))){
      checkMentions();
      mutate(latest=>{
        const post=latest.moments.find(m=>m.id===mention);
        if(!post?.pendingMentions)return;
        post.pendingMentions=post.pendingMentions.filter(id=>id!==roleId);
        if(!post.pendingMentions.length)delete post.pendingMentions;
      },{messages:false});
    }
    const language=languageContext(role,ctx.sentMessages||ctx.messages);
    onReply?.(language);
    onProgress?.('preparing');
    assertActive(signal);ctx.result=result;await hook('afterModel');
    activeConfig=result.model;modelId=result.modelId;
    const rawEstimate=estimate({messages:ctx.sentMessages,tools:ctx.projectedTools});
    if(result.usage&&(result.usage.inputEstimated===false||result.usage.estimated===false)&&rawEstimate>0&&Number.isSafeInteger(result.usage.inputTokens)&&result.usage.inputTokens>0){
      const measured=result.usage.inputTokens/rawEstimate;
      const sample={ratio:measured>=.5&&measured<=2?measured:1,modelId:result.modelId,model:activeConfig.model,sourceId:activeConfig.sourceId,promptTokens:result.usage.inputTokens,estimatedTokens:rawEstimate,updatedAt:now()};
      mutate(latest=>{if(!latest.roles.some(r=>r.id===roleId))return;R.ensure(latest);const data=latest.engine.data.compression;data.estimates??={};data.estimates[roleId]=sample;},{messages:false});
    }
    const normalized=result.message.tool_calls?normalizeToolCalls(result.message.tool_calls):[];
    // Register only engine-owned slots, never user-authored role/worldbook
    // text or conversations. The registry is local to this turn.
    const internalBlocks=ctx.slots.entries().filter(slot=>['schedule','selfie','outreach'].includes(slot.owner)).map(slot=>slot.text);
    const receipts=new Set((ctx.sentMessages||[]).filter(m=>m.role==='tool'&&typeof m.content==='string'&&/^\s*\{\s*"/u.test(m.content)).map(m=>m.content.trim()));
    const stickerVisibleTexts=[];
    const Stickers=require('./stickers.cjs');
    for(const sticker of role?.stickers||[]){
      const vt=Stickers.get(state,sticker.image)?.visibleText;
      if(vt&&String(vt).trim())stickerVisibleTexts.push(String(vt).trim());
    }
    for(const row of items){
      const vt=row?.meta?.stickerSemantic?.visibleText;
      if(vt&&String(vt).trim())stickerVisibleTexts.push(String(vt).trim());
    }
    const outputContext={...dialogueContext(),internalBlocks,receipts,stickerVisibleTexts:[...new Set(stickerVisibleTexts)],truncated:result.truncated};
    // Native protocol objects can contain private tool continuations. Use
    // the classified text, with a single projection for custom model APIs.
    const projected=typeof result.confirmedText==='string'
      ?confirmedDialogue(Voice.displayText(result.confirmedText),messageIds,outputContext)
      :dialogueText(displayAssistant(result.message),messageIds,outputContext);
    const text=projected,calls=normalized;
    if(result.truncated)onTruncated?.(result.usage?.replyLimit);
    if(!calls?.length){
      ctx.text=text;if(!ctx.text&&!allowEmptyResponse&&!result.truncated)S.fail('模型没有返回可见文字',502,'PROVIDER_EMPTY');await hook('beforeDeliver');
      if(!isMoment&&!activeConfig.capabilities.includes('image'))queueHistoryCaptions();
      return ctx.text;
    }
    if(textOnly||!activeConfig.capabilities.includes('tool_use')||!available.length||!toolsAllowed)S.fail('模型在未提供角色动作时仍返回了动作，请检查模型能力配置',502,'PROVIDER_RESPONSE');
    if(toolCount+calls.length>MAX_TOOL_CALLS)S.fail('单轮角色动作超过8次上限',502,'TOOL_LIMIT');
    toolCount+=calls.length;
    const effects=calls.map(call=>{let args={};try{const parsed=JSON.parse(call.function.arguments);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))args=parsed;}catch{}return {args,effect:R.toolEffect(call.function.name,args)};});
    const hasAction=effects.some(({effect})=>!effect.query);
    const postSchema=available.find(t=>t.function.name==='post_moment')?.function.parameters;
    const postPolicies=new Map();
    // Validate every original call before merging equivalent posts. An
    // invalid media reference cannot upgrade a valid sibling or inherit it.
    if(postSchema?.properties)for(const [index,item] of effects.entries()){
      if(calls[index].function.name!=='post_moment')continue;
      try{
        const args=require('./tool-input.cjs').validate('post_moment',item.args,postSchema,state);
        const {text,albumPhoto}=require('./actions.cjs').socialReceiptArgs('post_moment',args,state,ctx);
        if(albumPhoto){item.postKey='album:'+albumPhoto;continue;}
        if(!text)continue;
        item.postKey='text:'+text;
        const prior=postPolicies.get(item.postKey);
        if(args.photo&&!prior?.photo)
          postPolicies.set(item.postKey,{photo:args.photo,...(args.imagePrompt&&{imagePrompt:args.imagePrompt})});
      }catch{/* Report each invalid original call independently in the loop below. */}
    }
    // Tool history is recorded before execution. Keep recall target snippets
    // and any post based on the superseded context out of that copy.
    const recalling=effects.some(({effect})=>effect.operation==='recall_message');
    const safeCalls=calls.map((call,i)=>{
      const op=effects[i].effect.operation;
      if(op!=='recall_message'&&!(publicWrite(op)&&(recalling||recalledThisTurn))){
        const raw=call.function.arguments;
        if(raw.length<=1024&&!/data:/i.test(raw)&&!['post_moment','send_photo','send_image','send_selfie','generate_image','update_own_profile'].includes(op))return call;
        return {...call,function:{...call.function,arguments:require('../provider-tool-calls.cjs').transcriptArguments(call.function.name,raw)}};
      }
      return {...call,function:{...call.function,arguments:privateToolArguments(call,op)}};
    });
    const assistantStep={...result.message,role:'assistant',tool_calls:safeCalls};
    if(safeCalls.some((c,i)=>c.function.arguments!==calls[i].function.arguments))delete assistantStep.nativeContinuation;
    const thoughts=Array.isArray(assistantStep.content)?assistantStep.content.filter(isThoughtPart):[];
    stepOrigins.set(assistantStep,{...modelOrigin(activeConfig),thoughts});
    const keptBeforeRecall=new Set(keptFlat.map(m=>m.id));
    let transientRecalledText='';
    if(recalling)ctx.onRecalledText=text=>{
      // Inspect only the transient protocol before the source is erased.
      // Do not write the recalled text to a receipt or keep it for later use.
      if(!text)return;
      transientRecalledText=text;
      const fragment=JSON.stringify(text).slice(1,-1);
      filterStepMetadata(assistantStep,value=>JSON.stringify(value)?.includes(fragment),'[已撤回]');
    };
    // Never confirm an unoffered action. Other calls still get their receipts.
    const offered=new Set(available.map(tool=>tool.function.name));
    // An internal lookup or memory operation is an intermediate protocol
    // turn. Its final answer follows the receipt. Keep all live delivery
    // actions (voice, image, money, pat, etc.) on the existing mixed path.
    const internalOnly=effects.every(({effect})=>memoryPolicy.isMemoryTool(effect.operation)||effect.operation==='query_life_schedule');
    const quietPat=effects.length===1&&effects[0].effect.operation==='pat_user'&&effects[0].args.onlyPat===true;
    const quietSticker=effects.length===1&&effects[0].effect.operation==='send_sticker'&&effects[0].args.onlySticker===true;
    if(recalling||internalOnly||quietPat||quietSticker||calls.some(call=>!offered.has(call.function.name)))assistantStep.content=null;
    else if(typeof assistantStep.content==='string'||Array.isArray(assistantStep.content)){
      assistantStep.content=text||null;
    }
    // A model can announce a payment, public post or reminder before the write
    // has passed balance, privacy and argument checks. Hold it out of history.
    const stepText=assistantStep.content||'';
    const checked=effects.map(({effect})=>Boolean(stepText)&&!effect.query&&CONFIRM_WRITES.has(effect.operation));
    let confirmations=checked.filter(Boolean).length,writeFailed=false;
    if(confirmations)assistantStep.content=null;
    const block=hasAction&&executionId&&targetId?mutate(latest=>H.begin(latest,roleId,targetId,executionId,assistantStep),{messages:{ids:[targetId],roleId,sparse:true}}).value:null;
    ctx.messages.push(assistantStep);
    const stepProducedOutput=onStepText
      ?Boolean(await onStepText(stepText,{step,confirmations,photos:effects.filter(item=>item.effect.kind==='photo').map(item=>item.args)}))
      :Boolean(require('./modules/voice.cjs').publicText(assistantStep.content||'').trim());
    const failedWrites=[],batch=[];let failedMedia=false,hasQuery=false,freshQuery=false,invalidMedia=false;
    const seenCalls=new Map();let completedSaves=0,forgotThisStep=false,photoPending=false,momentPending=false,photoReused=false,voiceDelivered=false,voiceFallback=false,quoteDelivered=false,patDelivered=0,onlyPat=true,onlySticker=true,stepHasAction=false,needsReply=false;
    for(let callIndex=0;callIndex<calls.length;callIndex++){
      const call=calls[callIndex];
      assertActive(signal);let outcome,replayOf,allocatedSlot=null,args=effects[callIndex].args,effect=effects[callIndex].effect;
      try{
        if(forgotThisStep)throw new Error('共同记忆刚已更新，请根据最新上下文重新判断这个动作');
        if(recalledThisTurn&&publicWrite(effect.operation))throw new Error('本轮已撤回消息，已取消基于原聊天的公开分享');
        checkMemory();
        if(!offered.has(call.function.name)||!authorizedTools(available,getState()).some(t=>t.function.name===call.function.name))
          S.fail('该动作当前不可用',400,'TOOL_UNAVAILABLE');
        try{args=JSON.parse(call.function.arguments);}catch{S.fail('动作参数不是有效 JSON',400,'TOOL_ARGUMENT_INVALID');}
        if(!args||typeof args!=='object'||Array.isArray(args))S.fail('动作参数须为对象',400,'TOOL_ARGUMENT_INVALID');
        const definition=available.find(tool=>tool.function.name===call.function.name);
        if(definition?.function.parameters?.properties&&R.toolOrder.includes(call.function.name))
          args=require('./tool-input.cjs').validate(call.function.name,args,definition.function.parameters,getState());
        const policy=postPolicies.get(effects[callIndex].postKey);
        if(policy){
          delete args.photo;delete args.imagePrompt;
          Object.assign(args,policy);
        }
        const sig=E.canonical({name:call.function.name,args:E.receiptArgs(call.function.name,args,state)}),seq=seenCalls.get(sig)||0;seenCalls.set(sig,seq+1);
        ctx.callId=call.id;ctx.dedupeSeq=seq;
        ctx.onActionReuse=id=>{replayOf=id;};
        if(E.perCallActions.has(effect.operation)){
          // Keep an ID's position across model steps. Retrying the whole turn
          // starts at position one, even when the provider issues fresh IDs.
          const slots=callSlots.get(effect.operation)??new Map();
          callSlots.set(effect.operation,slots);
          if(!slots.has(call.id)){slots.set(call.id,slots.size+1);allocatedSlot={slots,id:call.id};}
          ctx.opSeq[effect.operation]=slots.get(call.id);
        }else if(effects[callIndex].postKey){
          // Equivalent calls share one position even if a retry changes the wording.
          const key=effects[callIndex].postKey;
          if(!postSlots.has(key))postSlots.set(key,postSlots.size+1);
          ctx.opSeq.post_moment=postSlots.get(key);
        }else if(Object.hasOwn(paymentSlots,effect.operation)){
          // A new amount needs its own position. Rewording a prior batch
          // must reuse its positions, including separate equal-value payments.
          const slots=paymentSlots[effect.operation];
          let index=slots.findIndex(slot=>slot.amount===args.amountYuan&&slot.step!==step);
          if(index<0)index=slots.length;
          slots[index]={amount:args.amountYuan,step};
          ctx.opSeq[effect.operation]=index+1;
        }else if(effect.operation&&(effect.operation!=='future_task'||args.action==='create'))
          ctx.opSeq[effect.operation]=(ctx.opSeq[effect.operation]||0)+1;
        outcome=await executeTool(call.function.name,args,ctx);
        if(allocatedSlot&&(outcome?.sent===false||outcome?.candidates))allocatedSlot.slots.delete(allocatedSlot.id);
        effect=R.toolEffect(call.function.name,args,outcome);
        // An acknowledged recall is this turn's own write. Any other
        // concurrent edit still invalidates the outstanding request.
        if(effect.operation==='recall_message'&&outcome?.messageId&&history.revision(getState(),roleId)===context.stamp.history+1){
          context.stamp.history++;recalledThisTurn=true;
          // Preserve non-recalled conversation context while strictly excluding
          // the recalled row, any quote referencing it, and any transient text echo.
          const latest=getState(),needle=transientRecalledText.length>=2?transientRecalledText:'';
          const matchesRecalled=value=>Boolean(needle&&typeof value==='string'&&value.includes(needle));
          const rows=latest.messages.filter(m=>{
            if(m.roleId!==roleId||history.isRecalled(m))return false;
            if(!keptBeforeRecall.has(m.id)&&!liveIds.has(m.id))return false;
            if(matchesRecalled(m.content)||matchesRecalled(m.meta?.transcript)||matchesRecalled(m.meta?.caption))return false;
            return true;
          }).map(m=>{
            const q=m.meta?.quote;
            if(!q)return m;
            if(q.messageId===outcome.messageId||matchesRecalled(q.content)||matchesRecalled(q.caption)){
              const nextMeta={...m.meta};delete nextMeta.quote;return {...m,meta:nextMeta};
            }
            return m;
          });
          const rendered=renderHistory(latest,rows,canSeeImage,dataDir,messageIds,{omitTools:true,redact});
          const live=[];
          for(const msg of rendered){
            const prev=live.at(-1);
            if(prev&&prev.role===msg.role&&typeof prev.content==='string'&&typeof msg.content==='string'&&!prev.tool_calls&&!msg.tool_calls)
              prev.content=prev.content+'\n'+msg.content;
            else live.push(msg);
          }
          turnAnchor=live.findLast(m=>m.role==='user')||{role:'user',content:''};
          const receipts=ctx.messages.slice(ctx.messages.indexOf(assistantStep)+1);
          const leading=live.length?live:[turnAnchor];
          if(leading[0].role!=='user')leading.unshift({role:'user',content:''});
          ctx.messages=[system(latest,role),...leading,assistantStep,...receipts];
          summaryText='';
          frozenTurnNotes=frozenTurnNotes.filter(note=>!matchesRecalled(note));
          compactTurnNotes=compactTurnNotes.filter(note=>!matchesRecalled(note));
          frozenMomentIds.length=0;frozenTurnState=latest;
          const mem=memoryExposure();
          const safeCards=needle?mem.usedCards.filter(c=>!matchesRecalled(c.content)):mem.usedCards;
          frozenMemory={...mem,usedCards:safeCards};
          turnContextText=buildTurnContext(null,false,safeCards);
          memoryRead=memoryPolicy.createReadStamp(latest,roleId,safeCards,frozenMemory.profile,frozenMemory.visibleProfile);
          onMemoryRead?.(memoryRead);
        }
        // Private recall is deliberately omitted for text-only fallbacks.
        // Other queries must retain the original tool response.
        if(effect.query&&!effect.recall)hasQueryReceipt=true;
        if(effect.query&&!outcome?.error&&outcome?.ok!==false&&!seenQueries.has(sig)){
          seenQueries.add(sig);freshQuery=true;
        }
        if(effect.query)for(const target of [...(outcome?.messages||[]),...(outcome?.candidates||[]),...(outcome?.stickers||[])]){
          if(typeof target.messageId==='string')messageIds.add(target.messageId.toLowerCase());
          if(typeof target.stickerId==='string')messageIds.add(target.stickerId.toLowerCase());
        }
        for(const id of [outcome?.messageId,outcome?.id,outcome?.mediaId,outcome?.momentId,outcome?.photoId,outcome?.memoryId,outcome?.stickerId])if(typeof id==='string')messageIds.add(id.toLowerCase());
        if(effect.forget&&outcome?.forgotten){
          forgotThisStep=true;assistantStep.content=null;
          const latest=getState();
          if(RequestContext.forgetVersion(latest,roleId)===context.stamp.forget+1)context.stamp.forget++;
          refreshAfterForget(latest);
          assistantStep.tool_calls=safeCalls.map(c=>({...c,function:{...c.function,arguments:privateToolArguments(c)}}));
        }
        if(effect.forget&&outcome?.forgotten||effect.operation==='memorize_memory'&&outcome?.memoryUpdated){
          // Re-read the active cards and profile after this turn's own writes.
          frozenMemory=memoryExposure();
          turnContextText=buildTurnContext(recalledThisTurn?null:worldbook,recalledThisTurn);
          memoryRead=memoryPolicy.createReadStamp(frozenMemory.latest,roleId,frozenMemory.usedCards,frozenMemory.profile,frozenMemory.visibleProfile);
          onMemoryRead?.(memoryRead);
        }
      }catch(error){
        if(allocatedSlot)allocatedSlot.slots.delete(allocatedSlot.id);
        assertActive(signal);if(error.code==='MEMORY_CHANGED')throw error;
        outcome={error:error.message,...(['TOOL_UNAVAILABLE','TOOL_ARGUMENT_INVALID','TOOL_CONFLICT','ACTION_UNCERTAIN'].includes(error.code)&&{code:error.code})};
        if(error.code==='TOOL_ARGUMENT_INVALID'&&(effect.kind==='photo'||effect.kind==='voice'))invalidMedia=true;
        // A missing receipt after interruption is not a confirmed rejection.
        if(effect.operation==='future_task'&&args?.action==='create'&&error.code!=='ACTION_UNCERTAIN')outcome.saved=false;
      }
      const media=effect.kind==='voice'||effect.kind==='photo';
      const content=typeof outcome==='string'?outcome:JSON.stringify(outcome);
      if(content.length>MAX_TOOL_RESULT_CHARS)S.fail('角色动作结果超过32768字符上限',502,'TOOL_RESULT_LIMIT');
      const reply={role:'tool',tool_call_id:call.id,content};
      const receipt=require('./tool-receipt.cjs').toolResultForModel(call.function.name,outcome,args,Boolean(replayOf),{timezone:state.settings?.timezone});
      if(R.get('actions').isInteraction(call.function.name)){
        const details={action:call.function.name,step};
        if(receipt?.reused)logger.info('互动动作沿用已有结果',details);
        else if(receipt?.ok)logger.info('互动动作已确认',details);
        else{
          const reason=!offered.has(call.function.name)?'本轮未提供该动作':
            outcome.error==='该动作当前不可用'?'互动开关、联系人限制或额度已变化':
            outcome.error==='requestId 已用于其他转账'?'同一笔虚拟交易参数变化，已阻止重复扣款':'执行条件或参数不符';
          logger.warn('互动动作未执行成功',{...details,reason});
        }
      }
      let confirmed,confirmedText;
      if(checked[callIndex]){
        confirmed=receipt?.ok===true&&!forgotThisStep;
        writeFailed||=!confirmed;
        if(--confirmations===0&&!writeFailed)confirmedText=assistantStep.content=stepText;
      }
      if(block!==null)mutate(latest=>H.result(latest,targetId,block,reply,confirmedText,replayOf),{messages:false});
      const feedback={...reply,content:typeof receipt==='string'?receipt:JSON.stringify(receipt)};
      ctx.messages.push(feedback);
      const memoryConfirmed=effect.kind==='memory'&&!outcome?.error&&outcome?.ok!==false&&!outcome?.archived&&(
        effect.operation==='memorize_memory'&&(outcome?.saved===true||outcome?.duplicate===true&&Boolean(outcome.memoryId))||
        effect.forget&&outcome?.forgotten===true);
      batch.push({name:call.function.name,args,effect,outcome,receipt,feedback,replayOf,media,memoryConfirmed});
      await onToolResult?.({name:call.function.name,args,effect,outcome,step,confirmed,memoryConfirmed});
    }
    // A sibling write may hold earlier bubbles in the delivery queue. Read
    // the completed batch once before the model sees any of those receipts.
    memoryWriteDone=kind==='chat'&&!outreach&&batch.every(b=>b.memoryConfirmed);
    const run=executionId&&batch.some(b=>b.outcome?.messageId||b.outcome?.id)&&getState().engine.data.execution?.runs?.[executionId];
    let quotesDelivered=0,stickersDelivered=0,paymentsConfirmed=0;
    for(let {name,args,effect,outcome,receipt,feedback,replayOf,media,memoryConfirmed} of batch){
      const item=run?.deliveryItems?.find(it=>outcome?.messageId?it.id===outcome.messageId:(outcome?.id&&it.message?.meta?.transactionId===outcome.id));
      if(item){
        const status=item.deliveryStatus||'queued';
        outcome={...outcome,deliveryStatus:status};
        if(status==='rejected')Object.assign(outcome,{error:'投递被拒绝',delivered:'failed'});
        if(status==='delivered'&&effect.kind==='voice'&&item.message.type==='text')outcome.delivered='text';
        receipt=require('./tool-receipt.cjs').toolResultForModel(name,outcome,args,Boolean(replayOf),{timezone:state.settings?.timezone});
        feedback.content=typeof receipt==='string'?receipt:JSON.stringify(receipt);
      }else if(!outcome?.messageId&&outcome?.id&&['send_redpacket','send_transfer'].includes(effect.operation)&&getState().messages.some(m=>m.roleId===roleId&&m.meta?.transactionId===outcome.id&&m.status==='sent')){
        outcome={...outcome,deliveryStatus:'delivered'};
        receipt=require('./tool-receipt.cjs').toolResultForModel(name,outcome,args,Boolean(replayOf),{timezone:state.settings?.timezone});
        feedback.content=typeof receipt==='string'?receipt:JSON.stringify(receipt);
      }
      if(!effect.query&&effect.kind!=='memory'&&outcome?.sent!==false&&!outcome?.error&&outcome?.ok!==false&&outcome?.saved!==false&&outcome?.forgotten!==false&&outcome?.delivered!=='failed')executedTools++;
      const unresolved=!memoryConfirmed&&(receipt?.ok===false||outcome?.sent===false||outcome?.saved===false||outcome?.forgotten===false);
      if(unresolved)failedWrites.push(effect.operation);
      if(media&&unresolved&&!outcome?.candidates)failedMedia=true;
      hasQuery||=effect.query;
      needsReply||=effect.query||unresolved;
      momentPending||=effect.operation==='post_moment'&&outcome?.pending===true;
      photoPending||=effect.kind==='photo'&&outcome?.pending===true;
      photoReused||=!unresolved&&effect.kind==='photo'&&outcome?.resent===true&&Boolean(outcome?.messageId);
      voiceDelivered||=effect.kind==='voice'&&['voice','text'].includes(outcome?.delivered);
      voiceFallback||=effect.kind==='voice'&&outcome?.speechFailed&&outcome.delivered==='text'&&outcome.deliveryStatus==='delivered';
      if(!unresolved&&effect.operation==='reply_quote'&&!outcome?.candidates&&Boolean(outcome?.messageId)){quoteDelivered=true;quotesDelivered++;}
      if(!unresolved&&effect.operation==='send_sticker'&&Boolean(outcome?.messageId)){stickersDelivered++;onlySticker&&=args.onlySticker===true;}
      if(!unresolved&&['send_redpacket','send_transfer','handle_payment'].includes(effect.operation)&&receipt?.ok===true)paymentsConfirmed++;
      if(effect.operation==='memorize_memory'&&memoryConfirmed)completedSaves++;
      if(!unresolved&&effect.operation==='pat_user'&&outcome?.messageId){patDelivered++;onlyPat&&=args.onlyPat===true;}
      stepHasAction||=!effect.query&&outcome?.sent!==false;
    }
    // Bundle known write failures with the pending photo feedback. Queries
    // still need the normal tool protocol and must not wait for an image.
    const continueTools=hasQuery||invalidMedia;
    const bundle=photoPending&&!momentPending&&!continueTools&&onDeferredMedia?.({voiceFallback,failedWrites});
    finishPhotoTurn=!continueTools&&(momentPending||!bundle&&(photoPending&&needsReply||failedMedia));
    // The model can finish with a pat and an optional completed memory save.
    const patComplete=patDelivered>0&&(onlyPat&&completedSaves+patDelivered===calls.length||stepProducedOutput&&patDelivered===calls.length);
    // A sequence of voice messages already is the response. Mixed actions and
    // unresolved requests still need their ordinary tool continuation.
    const voicesComplete=voiceDelivered&&!needsReply&&effects.every(({effect})=>effect.kind==='voice');
    const quotesComplete=quotesDelivered>0&&!needsReply&&quotesDelivered===calls.length;
    const stickerComplete=stickersDelivered>0&&!needsReply&&(onlySticker&&completedSaves+stickersDelivered===calls.length||stepProducedOutput&&stickersDelivered+completedSaves===calls.length);
    const paymentComplete=paymentsConfirmed>0&&!needsReply&&stepProducedOutput&&paymentsConfirmed===calls.length;
    const singleDelivery=quotesComplete||stickerComplete||paymentComplete||(calls.length===1&&photoReused&&stepProducedOutput);
    if(photoPending&&!finishPhotoTurn&&!continueTools||voicesComplete||singleDelivery||patComplete){
      // A regular continuation already receives the voice result as a tool receipt.
      if(!bundle&&voiceFallback)onDeferredMedia?.({voiceFallback,failedWrites:[]});
      ctx.text='';await hook('beforeDeliver');return ctx.text;
    }
    totalSteps++;
    // A different lookup (for example the next page) is progress. Keep the
    // existing call and step limits, and stop identical searches from looping.
    if(stepHasAction){step++;idleSteps=0;seenQueries.clear();}
    else idleSteps=freshQuery?1:idleSteps+1;
  }
}
function create(options){return {run:input=>run({...options,...input})};}
module.exports={run,create,redactRow,summaryLines,afterSummary,checkBudget,SUMMARY_RULE,estimate,system,turnContext,formatMessageTime,records,render,rounds,renderHistory,previewWorldbook,SUMMARY_PROMPT,BOUNDARY,CHAT_STYLE,TOOL_RULES,OUTPUT_RULES};
