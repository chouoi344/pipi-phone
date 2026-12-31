// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../public/network-request.js');
const S=require('../state.cjs');
const history=require('./summary-history.cjs');
const {dayKey,format}=require('./time.cjs');
const MomentVisibility=require('../../public/moment-visibility.js');

function creditRole(s,roleId,amountCents,source,now=Date.now()){
  const balance=(s.wallet.roleBalances[roleId]||0)+amountCents;
  S.integer(balance,0,Number.MAX_SAFE_INTEGER);
  s.wallet.roleBalances[roleId]=balance;
  s.wallet.credits.push({id:S.id(),roleId,amountCents,source,createdAt:now});
}
function initializeWallet(s,initialCents){
  s.wallet.initializedRoles??={};s.wallet.credits??=[];
  for(const r of s.roles)if(!s.wallet.initializedRoles[r.id]){
    creditRole(s,r.id,initialCents,'initial');s.wallet.initializedRoles[r.id]=true;
  }
  for(const t of s.wallet.transactions)t.status??='received';
}
function deliverBubble(s,r,m,ctx,kind='message'){
  const run=ctx?.deferChatActions&&ctx?.executionId&&s.engine?.data?.execution?.runs?.[ctx.executionId];
  if(run)return require('./execution.cjs').enqueue(s,run.id,m,{kind,step:ctx.step,protectedAsset:ctx.protectedAsset});
  if(m.type==='voice'&&m.sender==='assistant')m.meta.voiceUnread=true;
  s.messages.push(m);r.lastActiveAt=m.createdAt;r.hidden=false;
  if(m.sender==='assistant'||m.meta?.kind==='pat')require('../state/messages.cjs').incrementUnread(r);
  return m;
}
function transfer(s,roleId,{amountCents,note='',type,requestId,stickerImage,deferMessage=false,executionId=''},sender,settings,now=Date.now()){
  const r=S.role(s,roleId);S.chatAllowed(r);
  const amount=S.integer(amountCents,1,100000000),kind=S.enumOf(type,['redpacket','transfer']),memo=S.text(note,200);
  const sticker=S.redpacketSticker(stickerImage,kind);
  if(requestId){
    const previous=s.wallet.transactions.find(t=>t.requestId===requestId);
    if(previous){
      if(previous.roleId!==roleId||previous.amountCents!==amount||previous.type!==kind||previous.note!==memo||(previous.stickerImage||'')!==sticker||previous.direction!==(sender==='user'?'out':'in'))S.fail('requestId 已用于其他转账',409);
      return previous;
    }
  }
  if(sender==='assistant'){
    const limits=require('./registry.cjs').values(s,'actions');
    if(!limits.allowPayments||settings?.allowPayments===false)S.fail('红包和转账已关闭',403,'ACTION_DISABLED');
    for(const key of ['redpacketMaxCents','dailyRedpacketLimit','dailyTransferLimit']){
      if(settings?.[key]!=null)limits[key]=Math.min(limits[key],settings[key]);
    }
    settings=limits;
  }
  if(kind==='redpacket'&&amount>settings.redpacketMaxCents)S.fail('单个红包超过金额上限');
  if(sender==='assistant'){
    const today=dayKey(now,s.settings.timezone),count=s.wallet.transactions.filter(t=>t.roleId===roleId&&t.direction==='in'&&t.type===kind&&dayKey(t.createdAt,s.settings.timezone)===today).length;
    if(count>=(kind==='redpacket'?settings.dailyRedpacketLimit:settings.dailyTransferLimit))S.fail('今天的发送次数已用完');
  }
  const balance=sender==='user'?s.wallet.balanceCents:s.wallet.roleBalances[roleId];
  if(balance<amount)S.fail('余额不足');
  if(sender==='user')s.wallet.balanceCents-=amount;else s.wallet.roleBalances[roleId]-=amount;
  const t={id:S.id(),roleId,type:kind,amountCents:amount,note:memo,direction:sender==='user'?'out':'in',status:'pending',createdAt:now,...(sticker?{stickerImage:sticker}:{}),...(requestId?{requestId}:{})};
  s.wallet.transactions.push(t);
  deliverBubble(s,r,{id:S.id(),roleId:r.id,sender,type:kind,content:kind==='redpacket'?'发出虚拟红包':'发出虚拟转账',createdAt:now,status:'sent',meta:{transactionId:t.id,amountCents:amount,note:memo,...(sticker?{stickerImage:sticker}:{})}},{deferChatActions:deferMessage&&sender==='assistant',executionId});
  return t;
}
function settle(s,id,action,actor,roleId,now=Date.now(),ctx){
  const t=S.find(s.wallet.transactions,S.text(id,100),'红包或转账');
  if(t.serverOwned)S.fail('这笔交易需要由服务器确认',409,'PAYMENT_SERVER_ONLY');
  if(t.roleId!==roleId||t.direction!==(actor==='user'?'in':'out'))S.fail('只能处理发给自己的红包或转账');
  S.chatAllowed(S.role(s,roleId));S.enumOf(action,['receive','return']);
  if(actor==='user'&&action==='receive'&&t.status==='received'&&(t.receiptMessageId||t.updatedAt!==undefined))return t;
  if(t.status!=='pending')S.fail('这笔红包或转账已处理');
  if(now-t.createdAt>=require('./registry.cjs').values(s,'actions').refundHours*3600000)S.fail('这笔红包或转账已过期');
  finishPayment(s,t,action==='receive'?'received':'returned',now,{actor,action,ctx});
  return t;
}
// Apply only the server's decision, never a remote amount or balance. The
// pending check and both ledger changes commit in one local transaction.
function applyServerSettlements(s,decisions){
  const byId=new Map(s.wallet.transactions.filter(t=>t.serverOwned&&t.status==='pending').map(t=>[t.id,t]));
  for(const row of decisions){
    const t=byId.get(row.id);
    if(!t||t.status!=='pending')continue;
    if(!['received','returned'].includes(row.status)||!Number.isSafeInteger(row.updatedAt)||row.updatedAt<t.createdAt)
      S.fail('服务器交易回执无效',409,'PAYMENT_RECEIPT');
    const actor=t.direction==='in'?'user':'assistant',action=row.status==='received'?'receive':'return';
    const notice=row.expired&&row.status==='returned'?{actor:'system',action:'expire'}:{actor,action};
    finishPayment(s,t,row.status,row.updatedAt,notice);
    delete t.serverOwned;
  }
}
function finishPayment(s,t,status,now,notice){
  if(t.status!=='pending')return;
  const settledAt=Math.max(now,t.createdAt);
  const baseline=s[Symbol.for('pipi.limitBaseline')];
  // Settlement metadata must still fit when an existing wallet is full.
  if(baseline)baseline.settlements=(baseline.settlements||0)+1;
  const toUser=status==='received'?t.direction==='in':t.direction==='out';
  if(toUser)s.wallet.balanceCents=S.integer(s.wallet.balanceCents+t.amountCents,0,Number.MAX_SAFE_INTEGER);
  else creditRole(s,t.roleId,t.amountCents,status==='received'?'received_payment':'returned_payment',settledAt);
  t.status=status;t.updatedAt=settledAt;
  if(status==='returned')t.returnedAt=settledAt;
  if(notice){
    const {actor,action,ctx}=notice,r=S.role(s,t.roleId),label=t.type==='redpacket'?'红包':'转账',manualReceipt=actor==='user'&&action==='receive';
    let content;
    if(manualReceipt)content=t.type==='redpacket'?'你已领取红包':'你已收款';
    else if(action==='expire')content=`${label}已过期，已自动退还`;
    else if(actor==='assistant')content=action==='return'?`“${r.remark||r.name}”退还了你的${label}`:t.type==='redpacket'?`“${r.remark||r.name}”领取了你的红包`:`“${r.remark||r.name}”已收款`;
    else content=`你已退还${label}`;
    const message={id:S.id(),roleId:r.id,sender:'system',type:'text',content,createdAt:settledAt,status:'sent',meta:{kind:manualReceipt?'payment-receipt':'payment-notice',transactionId:t.id,paymentType:t.type,amountCents:t.amountCents,actor,action}};
    deliverBubble(s,r,message,ctx);t.receiptMessageId=message.id;
  }
}
function returnPending(s,roleId,now){
  const pending=s.wallet.transactions.filter(t=>t.roleId===roleId&&t.status==='pending'&&!t.serverOwned);
  let outgoing=0,incoming=0;
  for(const t of pending)if(t.direction==='out')outgoing+=t.amountCents;else incoming+=t.amountCents;
  S.integer(s.wallet.balanceCents+outgoing,0,Number.MAX_SAFE_INTEGER);
  S.integer((s.wallet.roleBalances[roleId]||0)+incoming,0,Number.MAX_SAFE_INTEGER);
  for(const t of pending)finishPayment(s,t,'returned',now);
}
function expirePayments(s,now=Date.now()){
  const lifetime=require('./registry.cjs').values(s,'actions').refundHours*3600000;
  for(const t of s.wallet.transactions)if(!t.serverOwned&&t.status==='pending'&&now-t.createdAt>=lifetime)finishPayment(s,t,'returned',now,{actor:'system',action:'expire'});
}

const string=description=>({type:'string',description});
const tool=(name,description,properties,required=Object.keys(properties||{}))=>({
  type:'function',function:{name,description,...(properties?{parameters:{type:'object',properties,required,additionalProperties:false}}:{})}
});
const paymentFields={amountYuan:{type:'number',minimum:0.01,maximum:1000000,description:'金额，单位为元，最多两位小数'},note:string('红包祝福或转账说明')};
function paymentToolResult({amountCents,stickerImage,...result}){
  return {...result,amountYuan:amountCents/100};
}
function matchingSticker(s,r,query,options={}){
  return require('./stickers.cjs').matchingSticker(s,r,query,options);
}
const actionSettings={
  send_redpacket:'allowPayments',
  send_transfer:'allowPayments',
  handle_payment:'allowPayments',
  pat_user:'allowPat',
  reply_quote:'allowQuote',
  recall_message:'allowRecall',
  search_stickers:'allowStickers',
  send_sticker:'allowStickers',
  future_task:'allowReminders'
};
function messageTargetTool(actions){
  return tool('select_message_targets','检索更早的聊天记录。最近 30 条可直接按原文引用、撤回或找图；更早的记录按页查询，再使用 messageId。',{
    action:{type:'string',enum:actions},query:string('可选，按原话片段或图片说明筛选'),before:string('可选，继续上一页的 nextBefore')
  },['action']);
}
function withMessageTargets(list){
  const base=list.filter(x=>x.function.name!=='select_message_targets');
  const actions=base.map(x=>x.function.name).filter(name=>['reply_quote','recall_message','send_image','send_photo'].includes(name));
  return actions.length?[...base,messageTargetTool(actions)]:base;
}
function readMessageTargets(spec,args,ctx){
  const state=ctx.getState();
  S.chatAllowed(S.role(state,ctx.roleId));validateArgs(spec,args);
  return selectMessageTargets(state,ctx.roleId,args,{...ctx,settings:require('./registry.cjs').values(state,'actions')});
}
function ownRecallable(message,roleId){
  return message.sender==='assistant'&&['text','image','voice','forward'].includes(message.type)||
    message.sender==='system'&&message.meta?.kind==='pat'&&message.meta.author===roleId;
}
function visibleTarget(message,ctx){
  return message.status==='sent'||message.status==='pending'&&message.sender==='user'&&
    (message.id===ctx.targetId||ctx.liveRequestIds?.has(message.id));
}
function targetAllowed(m,roleId,action,ctx,now){
  if(m.roleId!==roleId || !visibleTarget(m,ctx) || history.isRecalled(m))return false;
  if(action==='reply_quote')return m.sender==='user';
  if(action==='recall_message')return ownRecallable(m,roleId) && now-m.createdAt<=120000;
  if(action==='send_photo'||action==='send_image'){
    return (m.type==='image'||Boolean(m.meta?.image)) && ['user','assistant'].includes(m.sender)
      && !require('./model-images.cjs').expired(m,'image') && (!m.meta?.stickerId||ctx.settings?.allowStickers!==false);
  }
  return false;
}
function targetText(m,ids){
  const images=require('./model-images.cjs');
  const caption=[...new Set([m.meta?.caption,m.meta?.stickerSemantic?.meaning].filter(Boolean))].join(' ');
  if(m.type==='image')return images.expired(m,'image')?images.imageText(m):caption||(m.meta?.stickerId?'[表情]':'[图片]');
  let text=m.type==='voice'?(m.meta?.transcript||m.content||(images.expired(m,'voice')?'[语音已过期]':'[语音]')):m.content||'';
  if(m.sender==='assistant' && (m.type==='text'||m.type==='voice'))text=require('./response.cjs').visibleText(text,ids());
  return m.meta?.image?[text,caption||'[图片]'].filter(Boolean).join(' '):text;
}
function candidate(state,m,text,at=0){
  const start=Math.max(0,at-32);
  return {messageId:m.id,sender:m.sender,type:m.type,time:format(m.createdAt,state.settings.timezone),preview:(start?'…':'')+text.slice(start,start+120)+(text.length>start+120?'…':'')};
}
function targetFilter(state,roleId,ctx){
  const redact=require('./modules/memory.cjs').forgottenRedactor(state,roleId,ctx.dataDir);
  return message=>{
    const meta=message.meta||{};
    const fields=[message.type==='image'?'':message.content,meta.transcript,meta.caption,meta.stickerSemantic?.meaning,meta.quote?.content,meta.quote?.caption];
    return !fields.some(text=>typeof text==='string'&&redact(text,message.sender)!==text);
  };
}
function* targetHistory(state,roleId,options){
  if(options.ctx.targetRows){yield* options.ctx.targetRows(roleId,options);return;}
  const before=options.before?state.messages.findIndex(m=>m.roleId===roleId&&m.id===options.before):state.messages.length;
  if(before<0)S.fail('上一页定位的消息已不存在，请重新查询');
  for(let i=before-1;i>=0;i--)yield state.messages[i];
}
function selectMessageTargets(state,roleId,args,ctx){
  const query=S.text(args.query||'',300).trim().toLocaleLowerCase(),now=Date.now();
  const visible=targetFilter(state,roleId,ctx);
  let knownIds=ctx.messageIds;
  const ids=()=>knownIds??=require('./response.cjs').conversationMessageIds(state.messages,roleId);
  const messages=[];
  for(const m of targetHistory(state,roleId,{before:args.before,action:args.action,ctx,now,query})){
    if(!targetAllowed(m,roleId,args.action,ctx,now)||!visible(m))continue;
    const text=targetText(m,ids),at=text.toLocaleLowerCase().indexOf(query);
    if(at<0)continue;
    if(messages.length===8)return {messages,nextBefore:messages.at(-1).messageId};
    messages.push(candidate(state,m,text,at));
  }
  return {messages};
}
// Count matching Unicode characters, including their multiplicity, within a
// local window. Characters on opposite ends of a long message cannot combine.
function snippetOverlap(needle,text){
  const wanted=new Map(),counts=new Map(),chars=Array.from(text),width=Math.ceil(needle.length/0.6);
  for(const ch of needle)wanted.set(ch,(wanted.get(ch)||0)+1);
  let score=0,best=0;
  for(let i=0;i<chars.length;i++){
    const ch=chars[i];
    if(wanted.has(ch)){const n=counts.get(ch)||0;if(n<wanted.get(ch))score++;counts.set(ch,n+1);}
    if(i>=width){const old=chars[i-width];if(wanted.has(old)){const n=counts.get(old);if(n<=wanted.get(old))score--;counts.set(old,n-1);}}
    best=Math.max(best,score);
    if(best===needle.length)break;
  }
  return best/needle.length;
}
function resolveMessageTarget(state,roleId,args,{action,ctx={}}){
  const now=Date.now();
  const visible=targetFilter(state,roleId,ctx);
  let knownIds=ctx.messageIds;
  const ids=()=>knownIds??=require('./response.cjs').conversationMessageIds(state.messages,roleId);
  if(args.messageId){
    const selected=state.messages.find(m=>m.id===args.messageId && m.roleId===roleId)||(ctx.targetRows&&ctx.getRoleMessage?.(roleId,args.messageId));
    if(selected && visible(selected) && targetAllowed(selected,roleId,action,ctx,now))return {message:selected};
    S.fail(action==='recall_message'?'只能撤回自己两分钟内的消息':action==='reply_quote'?'只能引用同一会话中用户已发来的可见消息，不能跨会话':'未找到本会话中可用的原图');
  }
  if(action==='recall_message'&&!args.target&&!args.targetSnippet?.trim()){
    const eligible=[];
    for(const m of targetHistory(state,roleId,{action,ctx,now})){
      if(targetAllowed(m,roleId,action,ctx,now)&&visible(m))eligible.push(m);
      if(eligible.length===5)break;
    }
    return eligible.length===1?{message:eligible[0]}:{candidates:eligible.map(m=>candidate(state,m,targetText(m,ids)))};
  }
  const rows=[];
  // The window is the last 30 messages in this conversation, prior to filtering
  // by sender/type. Explicit IDs from the paginated history can reach further back.
  let seen=0;
  for(const m of targetHistory(state,roleId,{action,ctx,now,window:true})){
    if(m.roleId!==roleId||!visible(m))continue;
    seen++;
    if(targetAllowed(m,roleId,action,ctx,now)&&
      (args.target!=='latest_image'||m.type==='image'||m.meta?.image)&&
      (args.target!=='latest_voice'||m.type==='voice'))rows.push({message:m,text:targetText(m,ids)});
    if(seen===30)break;
  }
  const snippet=S.text(args.targetSnippet||'',300).trim().toLocaleLowerCase(),needle=Array.from(snippet);
  if(!snippet){
    if(rows.length && args.target)return {message:rows[0].message};
    return {candidates:rows.slice(0,5).map(x=>candidate(state,x.message,x.text))};
  }
  const exact=rows.filter(x=>x.text.toLocaleLowerCase().includes(snippet));
  if(exact.length===1)return {message:exact[0].message};
  // Similarity ranks suggestions only. It cannot distinguish opposite meanings.
  if(!exact.length)for(const x of rows)x.score=snippetOverlap(needle,x.text.toLocaleLowerCase());
  const matches=exact.length?exact:rows.filter(x=>x.score>=0.6).sort((a,b)=>b.score-a.score);
  return {candidates:(matches.length?matches:rows.sort((a,b)=>b.score-a.score)).slice(0,5).map(x=>candidate(state,x.message,x.text,Math.max(0,x.text.toLocaleLowerCase().indexOf(snippet))))};
}
function definitions(s,r,catalog=false,localMode=false,ctx={}){
  const registry=require('./registry.cjs');
  const permissions=catalog?{}:registry.values(s,'actions',{localMode});
  const {interactionAllowed}=registry.get('actions');
  const targetFields={messageId:string('更早历史查到的消息标识'),targetSnippet:string('原话或图片说明中的片段'),target:{type:'string',enum:['latest','latest_image','latest_voice']}};
  const list=[
    tool('send_redpacket','你主动从自己的虚拟零钱发红包给用户。只在你自己想给用户钱时用；用户发给你的红包不要用这个',{...paymentFields,stickerImage:string('可选，红包表情图片 Data URL；普通红包留空')},['amountYuan']),
    tool('send_transfer','你主动从自己的虚拟零钱转账给用户。红包和转账是两种东西，用户说转账就用转账，说红包就用红包',paymentFields,['amountYuan']),
    tool('handle_payment','收下或退还用户发给你的待处理红包或转账，要填聊天里那一笔的交易标识。用户给你钱时只用这个，不要自己再发一笔',{id:string('交易标识'),action:{type:'string',enum:['receive','return']}}),
    tool('pat_user','拍一拍对方，每次调用拍一下。',{onlyPat:{type:'boolean',description:'只想拍一下不说话时设为 true 并留空正文，否则省略'}},[]),
    tool('reply_quote','直接引用对方的消息并回复。可指定原句片段、最近一条、最近图片或语音；更早历史可用 messageId。',{...targetFields,text:string('回复文字')},['text']),
    tool('recall_message','撤回自己两分钟内发的消息。仅有一条时无须参数，多条时可按原句或目标选择。',targetFields,[])
  ];
  if(catalog||permissions.allowMoments&&!r.permissions.onlyChat){
    const jobs=require('./chat-moment-jobs.cjs');
    const quoted=catalog?null:jobs.quotedPhoto(s,r,ctx);
    const canShoot=catalog||ctx.liveChat&&jobs.available(s,r,ctx.now?.()??Date.now());
    const photo=canShoot?{
      photo:{type:'string',enum:['selfie','scene','food','outfit'],description:'本人出镜含合照选 selfie，本人穿搭选 outfit，仅拍他人或景物选 scene，美食选 food。配图失败不会改发纯文字。'},
      imagePrompt:string('新拍的公开画面描述，不包含敏感信息或内部编号。')
    }:{};
    if(catalog||quoted?.id)photo.albumPhoto={type:'string',...(quoted?.id?{enum:[quoted.id]}:{}),
      description:'可选：本轮用户引用的聊天气泡原图，仅限本次发布，不可与 photo 同时填写。'};
    const help='发表一条公开朋友圈（发私聊照片用 send_photo），尊重保密要求，不公开敏感信息。纯文字只填正文；'
      +(quoted?.id?'仅在用户明确希望公开分享本轮引用原图时才填 albumPhoto；':'')
      +(canShoot?'新拍配图会在后台生成，完成后自动发布。':'');
    if(catalog||!r.deleted&&!r.permissions?.blocked&&!r.permissions?.hideTheirMoments)
      list.push(tool('post_moment',help,{text:string('公开朋友圈正文'),...photo,visibility:{type:'string',enum:['all']}},['text']));
    list.push(
      tool('like_moment','为自己可见的朋友圈点赞',{momentId:string('动态短编号（如 "1"、"2"）或动态标识')}),
      tool('comment_moment','评论自己可见的朋友圈',{momentId:string('动态短编号（如 "1"、"2"）或动态标识'),text:string('评论正文')}));
  }
  if(catalog||permissions.allowStickers!==false&&(r?.stickers||[]).some(sticker=>require('./stickers.cjs').get(s,sticker.image)?.status==='ready')){
    list.push(
      tool('search_stickers','查找当前好友表情包库中的可用表情，返回候选编号、含义、语气标签、适用场景和图上文字。可按想表达的情绪、态度或场景搜索，留空则分页浏览。',{query:string('可选，想表达的情绪、态度、动作或画面；留空则浏览表情列表'),offset:{type:'integer',minimum:0,maximum:500,description:'可选，翻页起始位置，使用上次返回的 nextOffset'}},[]),
      tool('send_sticker','向当前聊天发送一张表情包。直接填 mood_or_query 按情绪或场景一步匹配发送（最快，无需先搜索）；同时想说话时直接在同一轮一起输出文字即可一趟发完；只想单独发表情不说话时把 onlySticker 设为 true；若之前已调用 search_stickers 查过列表，也可填 stickerId 精准发送。',{stickerId:string('可选，search_stickers 返回的候选表情编号，精准发送该张'),mood_or_query:string('可选，未指定 stickerId 时按情绪、表情含义或适用场景匹配发送'),onlySticker:{type:'boolean',description:'只想单独发一张表情包不说话时设为 true 并留空正文，否则省略'}},[])
    );
  }
  const voiceMod=registry.get('voice');
  if(catalog||voiceMod.canSend(s,r)){
    const breeze=!catalog&&voiceMod.usesBreezeTags(s);
    const sounds=breeze?'可用声音标签（仅填在 send_voice 的 text 里控制朗读效果，界面文字不会显示）：[笑]、[轻笑]、[咯咯笑]、[哭声]、[叹气]、[惊呼]、[吸气]、[呼气]、[耳语]、[唱歌]、[哼歌]、[结巴]、[停顿]、[清嗓]、[咳嗽]、[吸鼻子]、[打哈欠]、[闷哼]、[冷笑]、[哼鼻子]。':'';
    const tone=breeze
      ?'根据人设和刚才的聊天，用 100 字以内描述你在手机那头回这条语音的情境和说法，比如开口时的反应、停顿或语气的变化。只指导声音，不会念出来。无需特别引导时可省略。'
      :'朗读情绪或语气，仅在模型支持时应用';
    list.push(tool('send_voice','发送一条语音。'+sounds+'text 填要念出的台词，emotion 可选填语气说明。',{text:string('说给用户听的台词'),emotion:string(tone)},['text']));
  }
  const canImage=catalog||require('./modules/selfie.cjs').canGenerateImages(s,r);
  if(canImage){
    if(catalog||s.settings.ai.assign.image)list.push(tool('generate_image','普通静物/风景/插画用 mode=text。用户要求修改引用或本轮图片时用 mode=edit。只要画面中出现角色本人（自拍、穿搭、人物生活照），必须用 send_selfie 以锁定脸部参考图长相，不要用 generate_image。图片保存到相册。用户在当前聊天要求画图或改图时设 sendToChat=true，成图会直接发给用户。',{prompt:string('只写画面要求，不带私聊原话'),mode:{type:'string',enum:['text','edit'],description:'默认 text 普通画图；edit 修改用户引用或本轮图片'},waitingText:string('生成前可选的等待过渡语'),sendToChat:{type:'boolean',description:'当前用户要求画图或改图时填 true，只存相册时留空'}},['prompt']));
    list.push(tool('send_image','发送自己生成的图片，或用 select_message_targets 选择本会话图片再发',{mediaId:string('自己的媒体标识'),messageId:string('选中的图片 messageId')},[]));
  }
  if(catalog||permissions.allowProfile)list.push(tool('update_own_profile','修改自己的展示资料，头像和封面只能引用自己的媒体标识',{name:string('名字'),avatar:string('头像媒体标识'),signature:string('个性签名'),patText:string('拍一拍内容'),cover:string('封面媒体标识')},[]));
  list.push(tool('future_task','安排未来要做的事，或查看、修改、删除自己的提醒。时间按当前配置时区',{action:{type:'string',enum:['create','edit','list','delete']},id:string('修改、删除或 list 查全文时的任务标识'),offset:{type:'integer',minimum:0,maximum:200,description:'列表下一页使用 nextOffset'},note:string('用户明确要求的提醒：到时原样发出的消息正文。自己安排的提醒：到时要做的事。'),userRequested:{type:'boolean',description:'仅用户明确要求安排时填 true，自己安排填 false'},schedule:{type:'object',properties:{type:{type:'string',enum:['once','daily','weekly','interval']},at:{anyOf:[{type:'string'},{type:'integer'}]},time:string('HH:mm'),weekdays:{type:'array',maxItems:7,items:{type:'integer',minimum:0,maximum:6},description:'0=周日，1=周一，2=周二，3=周三，4=周四，5=周五，6=周六'},intervalMs:{type:'integer',minimum:3600000}},required:['type'],description:'一次性 {type:once,at:ISO日期或毫秒}；每天 {type:daily,time:HH:mm}；每周 {type:weekly,weekdays:[0..6]（0=周日，1=周一…6=周六）,time:HH:mm}；间隔 {type:interval,intervalMs:至少3600000}',additionalProperties:false}},['action']));
  return withMessageTargets(list.filter(t=>catalog||permissions[actionSettings[t.function.name]]!==false&&interactionAllowed(t.function.name,permissions,r)));
}
function readableMoment(s,r,id,ctx){
  S.momentAllowed(r);
  const raw=S.text(String(id??''),100).trim();
  const short=raw.replace(/^(?:动态\s*)?#\s*/,'');
  let m;
  if(/^\d+$/.test(short)){
    const idx=Number(short)-1;
    if(Array.isArray(ctx?.momentIds)){
      const targetId=ctx.momentIds[idx];
      m=targetId?s.moments.find(item=>item.id===targetId):null;
    }else{
      m=s.moments.filter(item=>MomentVisibility.forRole(item,r)).slice(-5)[idx]||null;
    }
    if(!m)S.fail('找不到编号为 '+short+' 的朋友圈动态');
  }else{
    m=S.find(s.moments,raw,'朋友圈');
  }
  if(!MomentVisibility.forRole(m,r))S.fail('这条朋友圈对你不可见');
  return m;
}
function ownedMediaRecord(s,roleId,id){
  const key=S.text(id,100),rows=s.engine.data.actions.roleMedia||[];
  const media=rows.find(x=>x.id===key)||rows.find(x=>x.photoId===key&&x.roleId===roleId)||S.find(rows,key,'图片媒体');
  if(media.roleId!==roleId)S.fail('不能使用其他好友的图片媒体');
  return media;
}
function ownMedia(s,roleId,id){return ownedMediaRecord(s,roleId,id).image;}
function postImages(s,role,ids=[]){
  // Check every reference, including aliases for a photo already in the list.
  const images=new Set();
  for(const id of ids){
    const media=ownedMediaRecord(s,role.id,id);
    if(media.publicEligible!==true)S.fail('该图片未获准公开分享',403,'MOMENT_PRIVATE_IMAGE');
    if(!require('./modules/selfie.cjs').canAttachMomentsPhoto(s,role))S.fail('配图已关闭',409,'MOMENT_PHOTO_DISABLED');
    images.add(media.image);
  }
  return [...images];
}
function visibleActionText(s,ctx,text){
  const response=require('./response.cjs'),ids=response.internalIds(s,ctx.roleId);
  for(const id of ctx.messageIds||[])ids.add(id);
  return response.dialogueText(require('./modules/voice.cjs').displayText(text),ids);
}
// The journal compares resolved effects. The write still checks the original
// references against the current transaction and enforces all permissions.
function socialReceiptArgs(name,args,s,ctx){
  if(name==='pat_user')return {};
  const role=S.role(s,ctx.roleId),text=visibleActionText(s,ctx,args.text);
  if(name==='reply_quote'){
    const {message}=resolveMessageTarget(s,role.id,args,{action:name,ctx});
    if(!message)return args;
    const response=require('./response.cjs'),content=require('./modules/voice.cjs').publicText(S.text(text,16000));
    return {messageId:message.id,text:response.dialogueText(content,undefined,{names:response.dialogueNames(s,role.id)})};
  }
  const {publicText}=require('./modules/life-moments.cjs');
  if(name==='comment_moment')return {momentId:readableMoment(s,role,args.momentId,ctx).id,text:publicText(S.text(text,2000))};
  // A retry with different wording cannot spend the same quote grant twice.
  if(args.images!=null&&(!Array.isArray(args.images)||args.images.length))S.fail('旧图不可用，本次未发布');
  if(args.albumPhoto)return {albumPhoto:args.albumPhoto};
  return {text:publicText(S.text(text,10000),10000)};
}
function withNextAtText(item,timezone){
  return item&&Number.isFinite(item.nextAt)&&item.nextAt>0&&item.nextAt<=8.64e15?{...item,nextAtText:format(item.nextAt,timezone)}:item;
}
function taskPage(rows,{id,offset=0},timezone){
  if(id){
    const row=rows.find(item=>item.id===id);
    if(!row)S.fail('提醒不存在');
    return withNextAtText({id,note:row.note,schedule:row.schedule,nextAt:row.nextAt},timezone);
  }
  const tasks=[];
  let size=0;
  for(const {id,note,schedule,nextAt} of rows.slice(offset,offset+8)){
    const item=withNextAtText({id,note:note.length>160?note.slice(0,160)+'…':note,schedule,nextAt},timezone);
    size+=JSON.stringify(item).length;
    if(size>6000)break;
    tasks.push(item);
  }
  const nextOffset=offset+tasks.length;
  return {tasks,total:rows.length,...(nextOffset<rows.length&&{nextOffset})};
}
function validateArgs(definition,args){
  const schema=definition.function.parameters||{properties:{},required:[]};
  if(Object.keys(args).some(key=>!Object.hasOwn(schema.properties,key)))S.fail('角色动作包含未知参数');
  if(schema.required.some(key=>args[key]===undefined))S.fail('角色动作缺少必填参数');
  for(const [key,value] of Object.entries(args)){
    const spec=schema.properties[key];
    if(spec.type==='string'&&typeof value!=='string'||spec.type==='boolean'&&typeof value!=='boolean'||spec.type==='integer'&&!Number.isSafeInteger(value)||spec.type==='number'&&!Number.isFinite(value)||spec.type==='object'&&!S.obj(value)||spec.type==='array'&&(!Array.isArray(value)||value.length>spec.maxItems||value.some(x=>typeof x!=='string')))S.fail('角色动作参数格式无效：'+key);
    if(spec.enum&&!spec.enum.includes(value))S.fail('角色动作参数选项无效：'+key);
  }
}
// Use the journal's per-operation position across all model responses.
// The first payment keeps its original key. A retry restarts at position one.
function requestPaymentKey(roleId,name,ctx){
  const id=ctx.paymentTurnId||ctx.targetId||ctx.executionId;
  if(!id)return;
  const parts=[roleId,name,id];
  if(ctx.opSeq?.[name]>1)parts.push(ctx.opSeq[name]);
  return 'requested:'+require('node:crypto').createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}
async function execute(name,args,ctx){
  const {getState,mutate,roleId,signal,onUsage,settings,scheduler}=ctx;
  if(!S.obj(args))S.fail('角色动作参数必须为对象');
  checkAbort(signal);
  const before=getState(),actor=S.role(before,roleId);S.chatAllowed(actor);
  let definition=definitions(before,actor,false,ctx.localMode,ctx).find(t=>t.function.name===name);
  // Trusted engine calls (automatic publication) stage their own media.
  // Registry calls always use the public schema, regardless of model arguments.
  const internalPost=name==='post_moment'&&!ctx.modelTool&&!ctx.liveChat;
  if(internalPost&&definition)definition=tool(name,'',{text:string('正文'),images:{type:'array',items:string('媒体'),maxItems:9},visibility:{type:'string',enum:['all']}},['text']);
  if(!definition)S.fail('这个角色动作当前不可用');
  const reqKeys=new Set(definition.function.parameters?.required||[]),cleanedArgs={};
  for(const [k,v]of Object.entries(args)){if((v===null||v===undefined)&&!reqKeys.has(k))continue;cleanedArgs[k]=v;}
  if(['like_moment','comment_moment'].includes(name)&&typeof cleanedArgs.momentId==='number'&&Number.isSafeInteger(cleanedArgs.momentId)){
    cleanedArgs.momentId=String(cleanedArgs.momentId);
  }
  if((name==='send_redpacket'||name==='send_transfer')&&!Object.hasOwn(cleanedArgs,'amountYuan')&&Object.hasOwn(cleanedArgs,'amountCents')){
    cleanedArgs.amountYuan=S.integer(cleanedArgs.amountCents,1,100000000)/100;
    delete cleanedArgs.amountCents;
  }
  validateArgs(definition,cleanedArgs);
  args=cleanedArgs;
  if(name==='future_task')require('./reminder-request.cjs').applyPermissions(before,ctx,args);
  if(name==='select_message_targets')return selectMessageTargets(before,roleId,args,ctx);
  if(name==='search_stickers'){
    const Stickers=require('./stickers.cjs');
    return Stickers.searchStickers(before,actor,{query:S.text(args.query||'',300),offset:args.offset||0,dataDir:ctx.dataDir,localMode:ctx.localMode,modelApi:ctx.modelApi,signal:ctx.signal,onUsage:ctx.onUsage});
  }
  let stickerId;
  if(name==='send_sticker'){
    const Stickers=require('./stickers.cjs'),Images=require('./model-images.cjs');
    const explicitId=typeof args.stickerId==='string'?S.text(args.stickerId,100).trim():'';
    const queryText=typeof args.mood_or_query==='string'?S.text(args.mood_or_query,300).trim():'';
    if(!explicitId&&!queryText)S.fail('请提供表情编号或情绪描述',400,'TOOL_ARGUMENT_INVALID');
    const themeOpts={dataDir:ctx.dataDir,checkReadable:true,localMode:ctx.localMode};
    if(explicitId){
      const found=actor.stickers.find(item=>item.id===explicitId);
      const semantic=found&&Stickers.get(before,found.image);
      if(!found||semantic?.status!=='ready'||!Images.readable(ctx.dataDir,found.image))
        return {sent:false,reason:'未找到该编号的可用表情',availableThemes:Stickers.roleStickerThemes(before,actor,themeOpts)};
      stickerId=found.id;
    }else{
      const hit=await Stickers.findBestSticker(before,actor,queryText,{dataDir:ctx.dataDir,localMode:ctx.localMode,modelApi:ctx.modelApi,signal:ctx.signal,onUsage:ctx.onUsage});
      if(!hit)return {sent:false,reason:'未找到符合这个场景的表情',availableThemes:Stickers.roleStickerThemes(before,actor,themeOpts)};
      stickerId=hit.sticker.id;
    }
  }
  const socialText=['post_moment','comment_moment','reply_quote'].includes(name);
  if(socialText)args.text=visibleActionText(before,ctx,args.text);
  const textKeys=socialText?[]:['text','name','signature','patText','note','emotion','prompt'].filter(key=>args[key]!==undefined);
  if(textKeys.length){
    const response=require('./response.cjs'),messageIds=response.internalIds(before,roleId);
    for(const id of ctx.messageIds||[])messageIds.add(id);
    for(const key of textKeys)args[key]=response.dialogueText(args[key],messageIds);
  }
  const publicAction=name==='post_moment'||name==='comment_moment';
  function checkPublicText(state){
    require('./modules/life-moments.cjs').assertNoPrivateQuote(state,roleId,args.text,ctx.readPrivateMessages,ctx.dataDir);
  }
  if(publicAction)checkPublicText(before);
  if(name==='generate_image'){
    const rawPrompt=S.text(args.prompt,8000).trim();if(!rawPrompt)S.fail('图片描述不能为空');
    if(args.sendToChat&&!ctx.allowDirectImageDelivery)S.fail('只在当前用户发起的聊天里支持直接发送新图');
    const mode=args.mode||'text',references=[],modelImages={};
    if(mode==='edit'){
      require('./model-images.cjs').assertRequest(before,ctx.imageRequest);
      const source=ctx.imageRequest?.userImage;
      if(!source)S.fail('请先发送或引用一张要修改的图片，再告诉我怎么改。');
      references.push(source);
      if(ctx.imageRequest.userModelImage)modelImages[source]=ctx.imageRequest.userModelImage;
    }
    const userText=ctx.imageRequest?.userText||'';
    const instructions=mode==='edit'?'用途：只修改本轮指定的原图，其余内容保持原样。':'用途：普通画图。';
    let prompt=(instructions+'\n\n模型补充（只补用户没指定的细节）：\n'+rawPrompt).slice(0,8000),protectedAsset=false;
    if(mode==='text'&&(actor.faceReferences?.length||actor.bodyReferences?.length)){
      const kind=require('./photo-actions.cjs').sceneKind(actor,rawPrompt,userText);
      if(kind!=='scene'){
        if(!require('./registry.cjs').isEnabled(before,'selfie'))S.fail('日常自拍已关闭');
        protectedAsset=true;
        const core=require('./photo-core.cjs');
        const outfitImage=require('./modules/schedule.cjs').currentState(before,roleId)?.outfitImage;
        const selected=core.selectReferences(actor,{kind,outfitImage});
        references.push(...selected.references);
        const appearance=actor.appearancePrompt?.trim()?'人物固定外貌特征：'+actor.appearancePrompt.trim():'';
        prompt=[core.describeReferences(selected.referenceRoles),appearance,prompt].filter(Boolean).join('\n');
        prompt=core.renderPrompt(prompt,selected.faceIndices,false);
      }
    }
    const checkCurrent=resolved=>{
      const live=getState(),role=S.role(live,roleId);S.chatAllowed(role);
      require('./model-images.cjs').assertAllowedReferences(live,role,ctx.dataDir,references,resolved||[]);
      if(!definitions(live,role).some(t=>t.function.name===name))S.fail('这个角色动作当前不可用');
      if(protectedAsset&&!require('./registry.cjs').isEnabled(live,'selfie'))S.fail('日常自拍已关闭');
      if(mode==='edit')require('./model-images.cjs').assertRequest(live,ctx.imageRequest);
    };
    const waitForImage=resolved=>{checkCurrent(resolved);return ctx.beforeImageGeneration?.(args.waitingText);};
    if(mode==='text')waitForImage();
    let pixels;
    const image=S.image(await require('../providers.cjs').generateImage(before,prompt,{signal,onUsage,references,modelImages,requiredReferences:mode==='edit'?references:references.filter(ref=>actor.faceReferences?.includes(ref)),onImageInfo:info=>{pixels=info;},requireReference:mode==='edit',beforeRequest:mode==='edit'?waitForImage:checkCurrent,allowSizeStepDown:require('./registry.cjs').isEnabled(before,'selfie'),dataDir:ctx.dataDir}),false);checkAbort(signal);
    let thumb='';
    if(args.sendToChat&&ctx.dataDir&&require('../media-store.cjs').isMediaUrl(image)){
      try{
        const file=await require('../media-thumbnails.cjs').get(ctx.dataDir,image,320);
        if(file?.filename)thumb='/api/media/'+file.filename;
      }catch{}
      checkAbort(signal);
    }
    return mutate(s=>{
      const r=S.role(s,roleId);S.chatAllowed(r);
      if(!definitions(s,r).some(t=>t.function.name===name))S.fail('这个角色动作当前不可用');
      const media={id:S.id(),roleId,publicEligible:false,image,...pixels,prompt:rawPrompt.slice(0,200),createdAt:Date.now()};
      (s.engine.data.actions.roleMedia??=[]).push(media);
      if(!args.sendToChat)return {mediaId:media.id};
      const photoMeta={...(pixels||{}),...(thumb?{thumb}:{})};
      const msg={id:S.id(),roleId,sender:'assistant',type:'image',content:image,...(Object.keys(photoMeta).length?{meta:photoMeta}:{}),createdAt:media.createdAt,status:'sent'};
      deliverBubble(s,r,msg,ctx);
      return {mediaId:media.id,messageId:msg.id,sentToChat:true};
    }).value;
  }
  if(name==='send_voice'){
    const voiceMod=require('./modules/voice.cjs');
    const model=voiceMod.speechModel(before);
    const {displayText,ttsText,tooLong}=voiceMod.prepareSpeech(S.text(args.text,100000),{model});
    const emotion=S.text(args.emotion,100).trim();
    if(!displayText)S.fail('语音文字不能为空',400,'TOOL_ARGUMENT_INVALID');
    if(!voiceMod.canSend(before,actor,ctx))S.fail('主动语音已关闭');
    let audio='',error;
    if(!tooLong&&ttsText){
      try{
        audio=S.audio(await require('../providers.cjs').speak(before,ttsText,{signal:voiceMod.replySignal(before,actor,signal),onUsage,voice:voiceMod.resolveVoice(before,actor),emotion,demoModel:Boolean(ctx.demoModel),dataDir:ctx.dataDir}));
      }catch(err){
        if(err.name==='AbortError'||signal?.aborted)throw err;
        error=err;
      }
    }
    checkAbort(signal);
    return mutate(s=>{
      const r=S.role(s,roleId);S.chatAllowed(r);
      const deliverAudio=Boolean(audio)&&voiceMod.canSend(s,r,ctx);
      if(error)s.engine.data.voice.lastError={message:error.message.slice(0,500),at:Date.now()};
      if(!deliverAudio){
        const content=voiceMod.publicText(displayText).slice(0,16000);
        if(!content)return {delivered:'failed',error:'没有可发送的文字'};
        // Intentional text delivery (length limit or a voice setting change)
        // is not a failed synthesis and needs no extra model response.
        const fallback={delivered:'text',...(error&&{speechFailed:true})};
        const message={id:S.id(),roleId:r.id,sender:'assistant',type:'text',content,createdAt:Date.now(),status:'sent',meta:{degradedFromVoice:true}};
        deliverBubble(s,r,message,ctx,'text');
        return {messageId:message.id,...fallback,status:'已改发文字'};
      }
      const meta={audio,transcript:displayText,transcriptSource:'provider',durationMs:require('../provider-native.cjs').estimateAudioDurationMs(audio,displayText,{dataDir:ctx.dataDir})};
      const m={id:S.id(),roleId:r.id,sender:'assistant',type:'voice',content:displayText,createdAt:Date.now(),status:'sent',meta};
      deliverBubble(s,r,m,ctx);
      return {messageId:m.id,delivered:'voice',status:'语音已发送'};
    }).value;
  }
  if(name==='update_own_profile'&&args.avatar&&ctx.dataDir){await require('../media-thumbnails.cjs').get(ctx.dataDir,ownMedia(before,roleId,args.avatar),128);checkAbort(signal);}
  return mutate(s=>{
    checkAbort(signal);const r=S.role(s,roleId);S.chatAllowed(r);
    const registry=require('./registry.cjs'),actions=registry.get('actions');
    if(actions.isInteraction(name)&&!actions.interactionAllowed(name,registry.values(s,'actions',{localMode:ctx.localMode}),r))
      S.fail('互动开关已关闭或发送额度为零',403,'ACTION_DISABLED');
    if(internalPost||name==='comment_moment')checkPublicText(s);
    const sent=(text,type='text',meta,kind='message')=>{const m={id:S.id(),roleId:r.id,sender:'assistant',type,content:text,createdAt:Date.now(),status:'sent',...(meta?{meta}:{})};deliverBubble(s,r,m,ctx,kind);return {messageId:m.id};};
    switch(name){
      case 'send_image':{
        if(Boolean(args.mediaId)===Boolean(args.messageId))S.fail('请选择一个媒体标识或图片消息标识');
        if(args.mediaId){
          const image=ownMedia(s,roleId,args.mediaId);
          const sentNow=s.engine.data.execution?.actions.find(row=>row.runId===ctx.executionId&&row.roleId===roleId&&row.name==='generate_image'&&row.status==='completed'&&row.result?.mediaId===args.mediaId&&row.result?.sentToChat);
          if(sentNow)return {messageId:sentNow.result.messageId};
          const meta=require('./model-images.cjs').metadata(s,roleId,image);
          return sent(image,'image',Object.keys(meta).length?meta:undefined);
        }
        const m=S.find(s.messages,S.text(args.messageId,100),'图片消息');
        if(m.roleId!==roleId||m.type!=='image'||!visibleTarget(m,ctx)||!['user','assistant'].includes(m.sender))S.fail('只能使用本会话可见的图片消息');
        if(require('./model-images.cjs').expired(m,'image'))S.fail('图片已过期，不能重发，请重新上传或从相册选择',422,'MEDIA_EXPIRED');
        const {stickerId,stickerSemantic,caption,modelImage,thumb}=m.meta||{};
        if(stickerId&&!settings.allowStickers)S.fail('发送表情已关闭');
        const meta=Object.fromEntries(Object.entries({modelImage,thumb,caption,...(stickerId?{stickerId,stickerSemantic}:{})}).filter(([,value])=>value!==undefined));
        return sent(S.image(m.content,false),'image',Object.keys(meta).length?meta:undefined);
      }
      case 'update_own_profile':{
        if(!definitions(s,r).some(tool=>tool.function.name===name))S.fail('这个角色动作当前不可用');
        if(!Object.keys(args).length)S.fail('请提供要修改的资料');
        const changes={};
        for(const [key,value] of Object.entries(args)){
          if(['avatar','cover'].includes(key))changes[key]=ownMedia(s,roleId,value);
          else {const content=S.text(value,key==='signature'?1000:key==='patText'?100:80).trim();if(key==='name'&&!content)S.fail('名字不能为空');changes[key==='signature'?'bio':key]=content;}
        }
        if(Object.entries(changes).every(([k,v])=>r[k]===v))return {updated:[],alreadyUpToDate:true};
        Object.assign(r,changes);return {updated:Object.keys(args)};
      }
      case 'send_redpacket':case 'send_transfer':{
        const {amountYuan,note,stickerImage}=args,amountCents=Math.round(amountYuan*100);
        if(amountCents<1||amountCents>100000000||amountCents/100!==amountYuan)S.fail('金额须在 0.01 至 1000000 元之间，最多两位小数');
        const type=name==='send_redpacket'?'redpacket':'transfer';
        return paymentToolResult(transfer(s,roleId,{amountCents,note,stickerImage,type,requestId:requestPaymentKey(roleId,name,ctx),deferMessage:Boolean(ctx.deferChatActions),executionId:ctx.executionId||''},'assistant',settings));
      }
      case 'handle_payment':{
        return paymentToolResult(settle(s,args.id,args.action,'assistant',roleId,Date.now(),ctx));
      }
      case 'pat_user':{const rawPat=s.profile.patText||'',suffix=S.formatPatSuffix(rawPat),patText=suffix.replace(/^的/,'');const m={id:S.id(),roleId:r.id,sender:'system',type:'text',content:`“${r.remark||r.name}”拍了拍我${suffix}`,createdAt:Date.now(),status:'sent',meta:{kind:'pat',author:roleId,target:'self',patText}};deliverBubble(s,r,m,ctx);return {messageId:m.id};}
      case 'reply_quote':{
        const content=require('./modules/voice.cjs').publicText(S.text(args.text,16000));
        if(!content)S.fail('引用回复不能为空');
        const resolved=resolveMessageTarget(s,roleId,args,{action:name,ctx});
        if(!resolved.message)return resolved;
        const target=resolved.message;
        const segSettings=require('./registry.cjs').values(s,'segments');
        const run=ctx?.executionId&&s.engine?.data?.execution?.runs?.[ctx.executionId];
        const parts=segSettings.enabled?require('./delivery.cjs').splitForTurn(content,segSettings,run):[content];
        const {dialogueText,dialogueNames}=require('./response.cjs'),context={names:dialogueNames(s,roleId)};
        const chunks=(parts.length?parts:[content]).map(part=>dialogueText(part,undefined,context)).filter(Boolean);
        if(!chunks.length)S.fail('引用回复不能为空');
        const first=sent(chunks[0],'text',{quote:S.quote(s,roleId,target.id)},'text');
        for(const part of chunks.slice(1)){
          const next=sent(part,'text',undefined,'text'),item=run?.deliveryItems?.at(-1);
          // Only the first bubble displays the quote, but all its parts need permission.
          if(item?.id===next.messageId)item.quoteHead=first.messageId;
        }
        return first;
      }
      case 'recall_message':{
        const resolved=resolveMessageTarget(s,roleId,args,{action:name,ctx});if(!resolved.message)return resolved;
        const m=S.find(s.messages,resolved.message.id,'待撤回消息');
        ctx.onRecalledText?.(m.meta?.transcript||m.content);
        for(const f of s.favorites)if(f.messageId===m.id)delete f.messageId;
        S.redactCopies(s,m);
        // Completed delivery queues and prior tool results can replay the same bubble.
        const execution=s.engine.data.execution;
        for(const run of Object.values(execution?.runs||{})){
          if(run.roleId!==roleId)continue;
          const delivered=run.deliveryItems?.find(item=>item.id===m.id);
          if(!delivered)continue;
          if(run.status==='completed'){delete run.answer;delete run.segments;}
          delivered.message={...m,content:'',type:'text',meta:{kind:'recalled'}};
          if(run.targetId)require('./tool-history.cjs').remove(s,[run.targetId]);
        }
        const ownPat=m.meta?.kind==='pat';
        Object.assign(m,{sender:'system',type:'text',content:`“${r.remark||r.name}”撤回了${ownPat?'一次拍一拍':'一条消息'}`,meta:{kind:'recalled',author:roleId,recalledType:ownPat?'pat':m.type,recalledAt:Date.now()}});
        history.invalidateOnRecall(s,m);
        return {messageId:m.id};
      }
      case 'post_moment':{
        S.momentAllowed(r);
        const life=require('./modules/life-moments.cjs');
        const content=life.publicText(S.text(args.text,10000),10000),images=internalPost?postImages(s,r,args.images):[];
        if(!internalPost){
          life.eligible(s,roleId);
          if(!content)S.fail('朋友圈不能为空');
          const jobs=require('./chat-moment-jobs.cjs');
          const selected=jobs.selection(s,r,ctx,args);
          if(selected.photo)return jobs.accept(s,ctx,content,selected.photo,args.imagePrompt);
          jobs.checkText(s,ctx,content);
          if(selected.image){
            const result=life.publishPost(s,roleId,content,[selected.image],ctx.now(),undefined,{reuse:true});
            return {...result,photo:'album'};
          }
        }
        if(!content&&!images.length)S.fail('朋友圈不能为空');
        // A new chat tool call is the decision to publish. Execution owns
        // retries; the wording of a private message is not a second switch.
        const fromChat=Boolean(ctx.liveChat&&ctx.postIntent);
        return life.publishPost(s,roleId,content,images,ctx.clock?.()??(ctx.liveChat?ctx.now():Date.now()),ctx.opportunityKey,{fromChat});
      }
      case 'like_moment':{
        const m=readableMoment(s,r,args.momentId,ctx);
        if(!m.likes.includes(roleId)){
          m.likes.push(roleId);
          S.notifications(s,{momentId:m.id,actorId:roleId,createdAt:Date.now()});
        }
        return {momentId:m.id};
      }
      case 'comment_moment':{const m=readableMoment(s,r,args.momentId,ctx),{publicText}=require('./modules/life-moments.cjs'),content=publicText(S.text(args.text,2000));if(!content)S.fail('评论不能为空');const c={id:S.id(),authorId:roleId,content,createdAt:Date.now()};
        if(ctx.momentReply){
          const target=m.comments.find(c=>c.id===ctx.momentReply.commentId);
          if(ctx.momentReply.momentId!==m.id||m.authorId!==roleId||target?.authorId!=='me'||!require('../../public/moment-visibility.js').allows(m.visibility,'me'))S.fail('评论回复机会已失效');
          c.replyTo=target.id;c.replyToAuthorId='me';
        }
        m.comments.push(c);S.notifications(s);return {commentId:c.id};}
      case 'send_sticker':{
        if(registry.values(s,'actions',{localMode:ctx.localMode}).allowStickers===false)S.fail('发送表情已关闭',403,'ACTION_DISABLED');
        const sticker=S.find(r.stickers,stickerId,'表情'),semantic=require('./stickers.cjs').get(s,sticker.image);
        if(semantic?.status!=='ready')S.fail('这张表情还没有可用语义，请检索其他表情');
        const {meaning,tags,usage,description,visibleText}=semantic;
        const delivered=sent(sticker.image,'image',{stickerId:sticker.id,stickerSemantic:{meaning,tags:[...(tags||[])],usage,description,visibleText},caption:require('./stickers.cjs').describe(s,sticker.image)});
        return {...delivered,stickerId:sticker.id,meaning};
      }
      case 'future_task':{
        const tz=s.settings?.timezone;
        switch(S.enumOf(args.action,['create','edit','list','delete'])){
          case 'create':return withNextAtText(scheduler.add(s,roleId,{note:args.note,userRequested:args.userRequested,schedule:args.schedule}),tz);
          case 'edit':return withNextAtText(scheduler.edit(s,roleId,args.id,{note:args.note,userRequested:args.userRequested,schedule:args.schedule}),tz);
          case 'list':return taskPage(require('./modules/memory.cjs').maskedView(s,roleId,scheduler.list(s,roleId),ctx.dataDir),args,tz);
          case 'delete':scheduler.remove(s,roleId,args.id);return {deleted:true};
        }
      }
    }
  }).value;
}
module.exports={targetFilter,creditRole,initializeWallet,transfer,settle,applyServerSettlements,returnPending,expirePayments,definitions,execute,deliverBubble,ownMedia,withMessageTargets,messageTargetTool,readMessageTargets,resolveMessageTarget,matchingSticker,socialReceiptArgs};
