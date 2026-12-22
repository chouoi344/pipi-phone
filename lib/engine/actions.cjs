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
  // A settled transaction is itself a durable receipt. Reserve only the
  // bounded ledger growth, never a 50,001st message or a deferred notice.
  const count=s[Symbol.for('pipi.messageCount')]?.()??s.messages.length;
  if(baseline){
    baseline.settlements=(baseline.settlements||0)+1;
    if(baseline.bytes+baseline.settlements*2048>=64*1024*1024)notice=null;
  }
  if(count>=50000)notice=null;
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
const STICKER_STOP_CHARS=new Set('我你他她它的了是在啊呀呢吧吗嘛哦嗯哈好有不没都就也很还个一人这那');
function matchingSticker(s,r,query,{now=Date.now(),dataDir=s[Symbol.for('pipi.mediaDir')]}={}){
  const normalized=query.toLocaleLowerCase().trim();if(!normalized)return null;
  const words=normalized.match(/[\p{Script=Han}]+|[a-z0-9]+/gu)||[];
  const tokens=[...new Set(words.flatMap(word=>/\p{Script=Han}/u.test(word)&&word.length>1?[word,...Array.from({length:word.length-1},(_,i)=>word.slice(i,i+2))]:[word]))].filter(token=>token.length>1||!STICKER_STOP_CHARS.has(token));
  if(!tokens.length)return null;
  const minScore=tokens.some(token=>token.length>1)?2:1;
  const semantics=require('./stickers.cjs');
  const recent=new Map();
  for(const m of s.messages)if(m.roleId===r.id&&m.sender==='assistant'&&m.meta?.stickerId)recent.set(m.meta.stickerId,m.createdAt);
  const opposed=[['开心|高兴|快乐|大笑|庆祝','难过|伤心|不开心|委屈|哭泣'],['生气|愤怒|发火','平静|安慰|温柔']];
  const negated=[...normalized.matchAll(/(?:不是|不要|没有|别|没|不)(?:再|那么|太)?(开心|高兴|快乐|哭泣?|生气|愤怒|笑|难过|伤心)/gu)].map(m=>m[1]);
  let best=null,bestScore=0,usedAt=Infinity;
  for(const sticker of r.stickers){
    const semantic=semantics.get(s,sticker.image);
    if(semantic?.status!=='ready')continue;
    const haystack=[sticker.name,semantic.meaning,...semantic.tags,semantic.usage,semantic.description,semantic.visibleText].join(' ').toLocaleLowerCase();
    const label=[sticker.name,semantic.meaning,...semantic.tags].join(' ').toLocaleLowerCase();
    if(negated.some(word=>label.replaceAll('不'+word,'').includes(word)))continue;
    if(!label.includes(normalized)&&opposed.some(pair=>pair.some((p,i)=>new RegExp(p).test(normalized)&&!negated.some(w=>new RegExp(p).test(w))&&new RegExp(pair[1-i]).test(label))))continue;
    const score=tokens.reduce((sum,token)=>sum+(haystack.includes(token)?token.length:0),0);
    const last=recent.get(sticker.id)||0;
    if(last&&now-last<60000||score<minScore||score<Math.min(4,normalized.length)&&!label.includes(normalized))continue;
    if(!require('./model-images.cjs').readable(dataDir,sticker.image))continue;
    if(score>=minScore&&(score>bestScore||score===bestScore&&last<usedAt)){best=sticker;bestScore=score;usedAt=last;}
  }
  return best;
}
const actionSettings={
  send_redpacket:'allowPayments',
  send_transfer:'allowPayments',
  handle_payment:'allowPayments',
  pat_user:'allowPat',
  reply_quote:'allowQuote',
  recall_message:'allowRecall',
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
  const {isInteraction,interactionAllowed}=registry.get('actions');
  const targetFields={messageId:string('更早历史查到的消息标识'),targetSnippet:string('原话或图片说明中的片段'),target:{type:'string',enum:['latest','latest_image','latest_voice']}};
  const list=[
    tool('send_redpacket','你主动从自己的虚拟零钱发红包给用户。只在你自己想给用户钱时用；用户发给你的红包不要用这个',{...paymentFields,stickerImage:string('红包表情图片 Data URL')},['amountYuan','note']),
    tool('send_transfer','你主动从自己的虚拟零钱转账给用户。红包和转账是两种东西，用户说转账就用转账，说红包就用红包',paymentFields),
    tool('handle_payment','收下或退还用户发给你的待处理红包或转账，要填聊天里那一笔的交易标识。用户给你钱时只用这个，不要自己再发一笔',{id:string('交易标识'),action:{type:'string',enum:['receive','return']}}),
    tool('pat_user','按人设拍一拍对方，系统自动显示动作，不在正文复述。若有话要说，写在同轮正文中。',{onlyPat:{type:'boolean',description:'对方明确只要拍一拍时设为 true 并留空正文，否则省略'}},[]),
    tool('reply_quote','直接引用对方的消息并回复。可指定原句片段、最近一条、最近图片或语音；更早历史可用 messageId。',{...targetFields,text:string('回复文字')},['text']),
    tool('recall_message','撤回自己两分钟内发的消息。仅有一条时无须参数，多条时可按原句或目标选择。',targetFields,[])
  ];
  if(catalog||permissions.allowMoments&&!r.permissions.onlyChat){
    const canShoot=catalog||ctx.liveChat&&require('./chat-moment-jobs.cjs').available(s,r,ctx.now?.()??Date.now());
    const photo=canShoot?{photo:{type:'string',enum:['selfie','selfie_required'],description:'selfie 按当前日程新拍一张自拍，失败可只发正文。明确要求配图或正文依赖照片时用 selfie_required，失败就不发。'}}:{};
    const help='发布自己的公开朋友圈，按人设写正文，不泄露私聊或个人资料。不引用旧照片、图片编号，不为发圈调用 send_photo。'+
      (canShoot?'纯文字省略 photo。只描述当下可核实的事。准备新自拍时继续聊天，不重复提交，不要说已经发出。':'当前只能发文字，明确要求配图时不要代发。');
    if(catalog||!r.deleted&&!r.permissions?.blocked&&!r.permissions?.hideTheirMoments)
      list.push(tool('post_moment',help,{text:string('公开朋友圈正文'),...photo,visibility:{type:'string',enum:['all']}},['text']));
    list.push(
      tool('like_moment','为自己可见的朋友圈点赞',{momentId:string('动态短编号（如 "1"、"2"）或动态标识')}),
      tool('comment_moment','评论自己可见的朋友圈',{momentId:string('动态短编号（如 "1"、"2"）或动态标识'),text:string('评论正文')}));
  }
  if(catalog)list.push(tool('send_sticker','偶尔按心情或场景发送一张表情包。',{mood_or_query:string('情绪、表情含义或适用场景')}));
  const voiceMod=registry.get('voice');
  if(catalog||voiceMod.canSend(s,r)&&voiceMod.effectiveMode(s,r)!=='emotional'){
    const sounds=!catalog&&voiceMod.usesBreezeTags(s)?'声音标签仅用于 send_voice 中的朗读效果。':'';
    list.push(tool('send_voice','按人设和当前对话决定是否发语音，优先遵循已设语气和说话方式。长短和语气由人设与当下的内容决定。写能直接念出口的话，不写括号、星号动作。请按此刻的真实情绪填写 emotion，如开心、温柔、难过、委屈、生气、惊讶、轻声。'+sounds+'只把需要朗读的内容写入 text。不要在文字正文里重复同一段语音。',{text:string('说给用户听的台词'),emotion:string('朗读情绪或语气，仅在模型支持时应用')},['text']));
  }
  const canImage=catalog||require('./modules/selfie.cjs').canGenerateImages(s,r);
  if(canImage){
    if(catalog||s.settings.ai.assign.image)list.push(tool('generate_image','普通静物/风景/插画用 mode=text。用户要求修改引用或本轮图片时用 mode=edit。只要画面中出现角色本人（自拍、穿搭、人物生活照），必须用 send_selfie 以锁定脸部参考图长相，不要用 generate_image。图片保存到相册。用户在当前聊天要求画图或改图时设 sendToChat=true，成图会直接发给用户。',{prompt:string('只写画面要求，不带私聊原话'),mode:{type:'string',enum:['text','edit'],description:'默认 text 普通画图；edit 修改用户引用或本轮图片'},waitingText:string('生成前按人设提供等待提示，图片发出前不要说已发'),sendToChat:{type:'boolean',description:'当前用户要求画图或改图时填 true，只存相册时留空'}},['prompt']));
    list.push(tool('send_image','发送自己生成的图片，或用 select_message_targets 选择本会话图片再发',{mediaId:string('自己的媒体标识'),messageId:string('选中的图片 messageId')},[]));
  }
  if(catalog||permissions.allowProfile)list.push(tool('update_own_profile','修改自己的展示资料，头像和封面只能引用自己的媒体标识',{name:string('名字'),avatar:string('头像媒体标识'),signature:string('个性签名'),patText:string('拍一拍内容'),cover:string('封面媒体标识')},[]));
  list.push(tool('future_task','安排未来要做的事，或查看、修改、删除自己的提醒。时间按当前配置时区',{action:{type:'string',enum:['create','edit','list','delete']},id:string('修改、删除或 list 查全文时的任务标识'),offset:{type:'integer',minimum:0,maximum:200,description:'列表下一页使用 nextOffset'},note:string('用户明确要求的提醒：到时原样发出的消息正文。自己安排的提醒：到时要做的事。'),userRequested:{type:'boolean',description:'仅用户明确要求安排时填 true，自己安排填 false'},schedule:{type:'object',properties:{type:{type:'string',enum:['once','daily','weekly','interval']},at:{anyOf:[{type:'string'},{type:'integer'}]},time:string('HH:mm'),weekdays:{type:'array',maxItems:7,items:{type:'integer',minimum:0,maximum:6}},intervalMs:{type:'integer',minimum:3600000}},required:['type'],description:'一次性 {type:once,at:ISO日期或毫秒}；每天 {type:daily,time:HH:mm}；每周 {type:weekly,weekdays:[0..6],time:HH:mm}；间隔 {type:interval,intervalMs:至少3600000}',additionalProperties:false}},['action']));
  for(const {function:spec} of list){
    if(isInteraction(spec.name))
      spec.description+='。工具可用不代表角色愿意或应该做，遵守角色设定和对方的意愿，不重复操作。';
  }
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
  const media=S.find(s.engine.data.actions.roleMedia||[],S.text(id,100),'图片媒体');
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
// Thinking the model mixed into a tool argument (a voice line, a moment)
// must not be spoken or posted either.
function argumentDraft(response,s,roleId){
  const said=[];for(let i=s.messages.length-1;i>=0&&said.length<4;i--){const m=s.messages[i];if(m.roleId!==roleId||m.sender!=='user'||m.meta?.recalled||!['text','voice'].includes(m.type))continue;const value=String(m.type==='voice'?m.meta?.transcript||'':m.content||'');if(value)said.unshift(value);}
  return {chatDraft:response.chatDraft(s.roles?.find(r=>r.id===roleId),said)};
}
function visibleActionText(s,ctx,text){
  const response=require('./response.cjs'),ids=response.internalIds(s,ctx.roleId);
  for(const id of ctx.messageIds||[])ids.add(id);
  return response.dialogueText(require('./modules/voice.cjs').displayText(text),ids,argumentDraft(response,s,ctx.roleId));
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
  // Only the visible post identifies a chat intent. Photo policy is fixed at acceptance.
  if(args.images!=null&&(!Array.isArray(args.images)||args.images.length))S.fail('旧图不可用，本次未发布');
  return {text:publicText(S.text(text,10000),10000)};
}
function taskPage(rows,{id,offset=0}){
  if(id){
    const row=rows.find(item=>item.id===id);
    if(!row)S.fail('提醒不存在');
    return {id,note:row.note,schedule:row.schedule,nextAt:row.nextAt};
  }
  const tasks=[];
  let size=0;
  for(const {id,note,schedule,nextAt} of rows.slice(offset,offset+8)){
    const item={id,note:note.length>160?note.slice(0,160)+'…':note,schedule,nextAt};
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
    if(spec.type==='string'&&typeof value!=='string'||spec.type==='boolean'&&typeof value!=='boolean'||spec.type==='number'&&!Number.isFinite(value)||spec.type==='object'&&!S.obj(value)||spec.type==='array'&&(!Array.isArray(value)||value.length>spec.maxItems||value.some(x=>typeof x!=='string')))S.fail('角色动作参数格式无效：'+key);
    if(spec.enum&&!spec.enum.includes(value))S.fail('角色动作参数选项无效：'+key);
  }
}
function reminderRequests(state,ctx){
  if(ctx.kind!=='chat'||!ctx.targetId)return [];
  const end=state.messages.findIndex(m=>m.roleId===ctx.roleId&&m.sender==='user'&&m.id===ctx.targetId);
  if(end<0)return [];
  return state.messages.slice(0,end+1).filter(m=>m.roleId===ctx.roleId&&m.sender==='user'&&
    (ctx.liveRequestIds?ctx.liveRequestIds.has(m.id):m.status==='pending'&&m.id===ctx.targetId)&&['text','voice'].includes(m.type)&&
    !m.meta?.forwardedFromRole&&!history.isRecalled(m))
    .map(m=>String(m.type==='voice'?m.meta?.transcript||'':m.content||'').trim());
}
function authorizeReminderDeletion(state,ctx,id){
  const jobs=ctx.scheduler.list(state,ctx.roleId);
  if(!jobs.some(job=>job.id===id))S.fail('提醒不存在');
  // Require one direct command naming one pending reminder. Never use a
  // model-supplied note, a list result, or a previous turn as permission.
  const text=reminderRequests(state,ctx).join('\n').trim().replace(/[ \t]/gu,'')
    .replace(/^(?:请你?|麻烦你?)?(?:帮我|给我|替我)?(?:把|将)?/u,'').replace(/[了吧。！!]+$/u,'');
  const match=/^(?:删除|删掉|取消|移除|删)(.+)$/u.exec(text)||/^(.+?)(?:删除|删掉|取消|移除|删)$/u.exec(text);
  if(match&&!/[?？\n]|不要|不用|别|不想|算了|如果|假如|转述|怎么|为何|为什么/u.test(text)){
    const noun=/^(?:提醒|闹钟)[：:]?(.+)$/u.exec(match[1])||/^(.+?)(?:的)?(?:这|那)?(?:一?[条个])?(?:提醒|闹钟)$/u.exec(match[1]);
    const subject=noun?.[1].replace(/^[“「『"](.+)[”」』"]$/u,'$1');
    const topic=value=>value.trim().replace(/^(?:提醒我|记得|准时|按时)/u,'').replace(/[。！!]+$/u,'');
    const matches=jobs.filter(job=>subject&&(subject===job.note||topic(job.note)===subject));
    if(matches.length===1&&matches[0].id===id)return;
  }
  S.fail('未删除提醒。请先向用户确认，本轮需要明确说出要删除的具体提醒。');
}
// Only a current message from this conversation can authorize the model's
// exception to quiet hours. Manual reminders bypass this model-only guard.
function explicitReminder(state,ctx,note){
  const messages=reminderRequests(state,ctx);
  const negated=/(?:不用|别再|不要(?!忘(?:了|记))|不需要|别(?!忘)|停止)/u;
  const sentences=text=>text.split(/[。！!；;\r\n]|(?<=[？?])/u);
  // A cancellation can revoke an earlier request in the burst. An unrelated
  // statement such as “今天不用上班” does not cancel a later reminder.
  if(messages.some(text=>sentences(text).some(line=>/取消|算了|忘了这事/u.test(line)||
    negated.test(line)&&/(?:提醒|闹钟|叫醒|叫我|喊我|催我|通知|打扰|发消息)|(?:不用|别再|不要|不需要|停止)[了吧啦嘛啊呀]*[，,？?\s]*$/u.test(line))))return false;
  const asks=/(?:提醒(?:一下)?我|(?:帮我|给我|请你?|麻烦你?|记得|到时|记着|别忘了).{0,12}提醒|设.{0,5}(?:提醒|闹钟)|叫(?:醒)?我|喊我|催我|通知我)/u;
  const clean=value=>String(value||'').toLowerCase().replace(/叫醒|起床|醒来/gu,'起床').replace(/提醒|时间|明天|今天|每天|早上|上午|中午|下午|晚上|凌晨|记得|一下|到时|时候|请你|帮我|给我|别忘了|不要忘了|通知|[点分时秒\d\s\p{P}]/gu,'');
  const topic=clean(note);
  // A separate sentence in the same burst cannot supply an unrelated topic.
  for(const message of messages){
    // Quoted topics are allowed, but a quoted command is never authorization.
    const direct=message.replace(/“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'/gu,quoted=>asks.test(quoted)?' ':quoted.slice(1,-1));
    if(/[“”‘’「」『』"']/u.test(direct))continue;
    for(const sentence of sentences(direct)){
      if(/如果|假如|要是|假设|比如|转述|原话|这句话|什么意思|我没说|不想|(?:他|她|别人|朋友|同事|对方|老师|妈妈|爸爸)(?:们)?(?:刚才|之前|曾经)?(?:说|问|让|喊)|[说问][：:]/u.test(sentence))continue;
      if(/为什么|为何|怎么|什么时候|有没有|是不是|是否|提醒过|提醒了|不(?:要|用)?提醒/u.test(sentence))continue;
      if(/[吗嘛呢][？?]?\s*$/u.test(sentence)&&!/(?:可以|好|行|成)[吗嘛][？?]?\s*$/u.test(sentence)&&!/(?:能|可以|方便).{0,10}提醒/u.test(sentence))continue;
      if(!asks.test(sentence))continue;
      const request=clean(sentence);
      for(let i=0;i+2<=topic.length;i++)if(request.includes(topic.slice(i,i+2)))return true;
    }
  }
  return false;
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
  if(!definition&&name==='send_sticker'){
    const perms=require('./registry.cjs').values(before,'actions',{localMode:ctx.localMode});
    if(perms.allowStickers!==false&&actor.stickers.some(sticker=>require('./stickers.cjs').get(before,sticker.image)?.status==='ready')){
      definition=tool('send_sticker','偶尔按心情或场景发送一张表情包。',{mood_or_query:string('情绪、表情含义或适用场景')});
    }
  }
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
  if(name==='future_task'&&args.action==='delete')authorizeReminderDeletion(before,ctx,args.id);
  if(name==='future_task'&&['create','edit'].includes(args.action)){
    const existing=args.action==='edit'?scheduler.list(before,roleId).find(job=>job.id===args.id):null;
    if((args.userRequested===true||existing?.userRequested)&&!explicitReminder(before,ctx,args.note??existing?.note)){
      if(existing?.userRequested)S.fail('修改用户指定的提醒前，请先确认要调整的内容');
      args.userRequested=false;
    }
  }
  if(name==='select_message_targets')return selectMessageTargets(before,roleId,args,ctx);
  let stickerId;
  if(name==='send_sticker'){
    stickerId=matchingSticker(before,actor,S.text(args.mood_or_query,300),{dataDir:ctx.dataDir})?.id;
    if(!stickerId)return {sent:false,reason:'未找到符合这个场景的表情'};
  }
  const socialText=['post_moment','comment_moment','reply_quote'].includes(name);
  if(socialText)args.text=visibleActionText(before,ctx,args.text);
  const textKeys=socialText?[]:['text','name','signature','patText','note','emotion','prompt'].filter(key=>args[key]!==undefined);
  if(textKeys.length){
    const response=require('./response.cjs'),messageIds=response.internalIds(before,roleId);
    for(const id of ctx.messageIds||[])messageIds.add(id);
    const draft=argumentDraft(response,before,roleId);
    for(const key of textKeys)args[key]=response.dialogueText(args[key],messageIds,['text','patText'].includes(key)?draft:undefined);
  }
  const publicAction=name==='post_moment'||name==='comment_moment';
  if(publicAction)require('./modules/life-moments.cjs').assertNoPrivateQuote(before,roleId,args.text,ctx.readPrivateMessages);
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
    let prompt=(instructions+'\n'+rawPrompt).slice(0,8000),protectedAsset=false;
    if(mode==='text'&&(actor.faceReferences?.length||actor.bodyReferences?.length)){
      const kind=require('./photo-actions.cjs').sceneKind(actor,userText+'\n'+rawPrompt);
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
    return mutate(s=>{
      const r=S.role(s,roleId);S.chatAllowed(r);
      if(!definitions(s,r).some(t=>t.function.name===name))S.fail('这个角色动作当前不可用');
      const media={id:S.id(),roleId,publicEligible:false,image,...pixels,prompt:rawPrompt.slice(0,200),createdAt:Date.now()};
      (s.engine.data.actions.roleMedia??=[]).push(media);
      if(!args.sendToChat)return {mediaId:media.id};
      const msg={id:S.id(),roleId,sender:'assistant',type:'image',content:image,...(pixels&&{meta:pixels}),createdAt:media.createdAt,status:'sent'};
      deliverBubble(s,r,msg,ctx);
      return {mediaId:media.id,messageId:msg.id,sentToChat:true};
    }).value;
  }
  if(name==='send_voice'){
    const voiceMod=require('./modules/voice.cjs');
    const {displayText,ttsText,tooLong}=voiceMod.prepareSpeech(S.text(args.text,100000),{model:voiceMod.speechModel(before)});
    const emotion=S.text(args.emotion,100).trim()||voiceMod.cueEmotion(args.text);
    if(!displayText)S.fail('语音文字不能为空');
    if(!voiceMod.canSend(before,actor,ctx))S.fail('主动语音已关闭');
    let audio='',error;
    const request=ctx.userText??before.messages.filter(m=>m.roleId===roleId&&m.sender==='user'&&
      (ctx.liveRequestIds?.has(m.id)||m.id===ctx.targetId)).map(m=>m.type==='voice'?m.meta?.transcript:m.type==='text'?m.content:'').join('\n');
    if(!tooLong&&ttsText&&voiceMod.allowReply(request)){
      try{
        audio=S.audio(await require('../providers.cjs').speak(before,ttsText,{signal,onUsage,voice:voiceMod.resolveVoice(before,actor),emotion,demoModel:Boolean(ctx.demoModel),dataDir:ctx.dataDir}));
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
        const companion=s.engine.data.execution?.runs?.[ctx.executionId]?.deliveryItems?.find(item=>
          !item.suppressed&&item.kind==='text'&&item.message.type==='text'&&
          !require('./delivery-text.cjs').uniqueText(content,[item.message.content]));
        if(companion)return {messageId:companion.id,delivered:'text',companion:true};
        const message={id:S.id(),roleId:r.id,sender:'assistant',type:'text',content,createdAt:Date.now(),status:'sent',meta:{degradedFromVoice:true}};
        deliverBubble(s,r,message,ctx,'text');
        return {messageId:message.id,delivered:'text',status:'已改发文字'};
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
    if(internalPost||name==='comment_moment')require('./modules/life-moments.cjs').assertNoPrivateQuote(s,roleId,args.text,ctx.readPrivateMessages);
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
        const usedText=(run?.deliveryItems||[]).filter(item=>item.kind==='text'&&!item.suppressed&&!['photo-wait','photo-error'].includes(item.source)).length;
        const maxSegments=Math.max(1,(segSettings.maxSegments??5)-usedText);
        const parts=segSettings.enabled?require('./delivery.cjs').split(content,{...segSettings,maxSegments}):[content];
        const {dialogueText,dialogueNames}=require('./response.cjs'),context={names:dialogueNames(s,roleId)};
        const chunks=(parts.length?parts:[content]).map(part=>dialogueText(part,undefined,context)).filter(Boolean);
        if(!chunks.length)S.fail('引用回复不能为空');
        const first=sent(chunks[0],'text',{quote:S.quote(s,roleId,target.id)},'text');
        for(const part of chunks.slice(1))sent(part,'text',undefined,'text');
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
          if(args.photo)return jobs.accept(s,ctx,content,args.photo);
          jobs.checkText(s,ctx,content);
        }
        if(!content&&!images.length)S.fail('朋友圈不能为空');
        return life.publishPost(s,roleId,content,images,ctx.clock?.()??(ctx.liveChat?ctx.now():Date.now()),ctx.opportunityKey);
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
        const sticker=S.find(r.stickers,stickerId,'表情'),semantic=require('./stickers.cjs').get(s,sticker.image);
        if(semantic?.status!=='ready')S.fail('这张表情还没有可用语义，请检索其他表情');
        const {meaning,tags,usage,description,visibleText}=semantic;
        return sent(sticker.image,'image',{stickerId:sticker.id,stickerSemantic:{meaning,tags:[...tags],usage,description,visibleText},caption:require('./stickers.cjs').describe(s,sticker.image)});
      }
      case 'future_task':{
        switch(S.enumOf(args.action,['create','edit','list','delete'])){
          case 'create':return scheduler.add(s,roleId,{note:args.note,userRequested:args.userRequested,schedule:args.schedule});
          case 'edit':return scheduler.edit(s,roleId,args.id,{note:args.note,userRequested:args.userRequested,schedule:args.schedule});
          case 'list':return taskPage(require('./modules/memory.cjs').maskedView(s,roleId,scheduler.list(s,roleId),ctx.dataDir),args);
          case 'delete':scheduler.remove(s,roleId,args.id);return {deleted:true};
        }
      }
    }
  }).value;
}
module.exports={targetFilter,creditRole,initializeWallet,transfer,settle,applyServerSettlements,returnPending,expirePayments,definitions,execute,deliverBubble,ownMedia,withMessageTargets,messageTargetTool,readMessageTargets,resolveMessageTarget,matchingSticker,socialReceiptArgs};
