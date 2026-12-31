// SPDX-License-Identifier: MIT
'use strict';
const {
  randomUUID
} =require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const id=()=>randomUUID();
const Stickers=require('./engine/stickers.cjs');
const Worldbook=require('./engine/worldbook.cjs');
const Media=require('./media-store.cjs');
// Read the same static JSON tokens used by the picker; never evaluate browser code.
const emojiData=require('node:fs').readFileSync(require('node:path').join(__dirname,'../public/emoji.js'),'utf8').match(/window\.PipiEmoji\s*=\s*Object\.freeze\((\[[\s\S]*?\])\);/);
if(!emojiData)throw new Error('Emoji token data is missing');
const emojiTokens=new Set(JSON.parse(emojiData[1]).map(entry=>entry.token));
const fail=(message,status=400,code='VALIDATION')=>{
  const e=new Error(message);
  e.status=status;
  e.code=code;
  throw e;
};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function text(x,max=200,def=''){
  if(x===undefined)return def;
  if(typeof x!=='string'||x.length>max)fail(`文本须在 ${max} 字以内`);
  return x;
}
// Historical backups may contain dialogue examples. Validate them only for
// archive round-trips. Current roles, client responses and prompts omit them.
function legacyDialogs(value){
  if(value===undefined)return [];
  if(!Array.isArray(value)||value.length>3||!value.every(obj))fail('备份中的旧对话示例格式无效');
  return value.flatMap((pair,index)=>{
    const user=text(pair.user,300),assistant=text(pair.assistant,300);
    if(!user.trim()&&!assistant.trim())return [];
    if(!user.trim()||!assistant.trim())fail(`备份中第 ${index+1} 组旧对话示例不完整`);
    return [{user,assistant}];
  });
}
function formatPatSuffix(raw){
  const clean=String(raw||'').trim();
  if(!clean)return '';
  return /^(?:的|并|说|一下|两下|轻轻|用力|[，,。！!？?：:（(「“"'])/.test(clean)?clean:'的'+clean;
}
function checkWechatId(value,previous){
  if(typeof value==='string'&&value!==previous&&/\p{Script=Han}/u.test(value))fail('屁屁机号不能包含中文');
}
function integer(x,min=0,max=1000000000){
  if(!Number.isSafeInteger(x)||x<min||x>max)fail('数值超出允许范围');
  return x;
}
function bool(x,def=false){
  if(x===undefined)return def;
  if(typeof x!=='boolean')fail('布尔值格式错误');
  return x;
}
function enumOf(x,values,def){
  if(x===undefined&&def!==undefined)return def;
  if(!values.includes(x))fail('选项无效');
  return x;
}
function tags(x,def=[]){
  if(x===undefined)return [...def];
  if(!Array.isArray(x)||x.length>10||!x.every(value=>typeof value==='string'))fail('标签必须是最多 10 项的文字列表');
  return [...new Set(x.map(value=>text(value,30).trim()).filter(Boolean))];
}
function emojiToken(x){
  const token=text(x,50);
  if(!emojiTokens.has(token))fail('表情不在支持列表中');
  return token;
}
function emojiRecents(x){
  if(x===undefined)return [];
  if(!Array.isArray(x)||x.length>24)fail('最近表情列表最多 24 项');
  return [...new Set(x.map(emojiToken))];
}
function dataBytes(value,pattern,maxBytes,label){
  const match=value.match(pattern);
  if(!match)fail(label+'格式无效');
  const encoded=match[2],bytes=Buffer.from(encoded,'base64');
  if(!bytes.length||bytes.length>maxBytes||bytes.toString('base64')!==encoded)fail(label+'内容为空、过大或 Base64 无效');
  return {mime:match[1],bytes};
}
function image(x,empty=true,profileField=''){
  x=text(x,4*Math.ceil(Media.MAX_IMAGE_BYTES/3)+128);
  if(!x&&empty)return '';
  if(Media.isMediaUrl(x))return x.trim();
  const {mime,bytes:b}=dataBytes(x,/^data:image\/(png|x-png|jpeg|jpg|pjpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i,profileField?Media.MAX_PROFILE_IMAGE_BYTES:Media.MAX_IMAGE_BYTES,profileField||'图片');
  const rawMime=mime.toLowerCase();
  let bytes=b;
  if(b[0]===255&&b[1]===216&&b[2]===255&&!(b[b.length-2]===255&&b[b.length-1]===217)){
    const end=b.lastIndexOf(Buffer.from([255,217]));
    if(end>=2&&end+2<b.length)bytes=b.subarray(0,end+2);
  }
  const actual=Media.sniffImage(bytes);
  if(!actual)fail(profileField?`${profileField}无法读取（提交格式 ${rawMime.toUpperCase()}），请重新选图`:'图片内容与格式不符');
  return actual===rawMime&&bytes===b?x:`data:image/${actual};base64,${bytes.toString('base64')}`;
}
function imageRefs(x,old=[],max=3){
  if(x===undefined)return [...(old||[])];
  if(!Array.isArray(x)||x.length>max)fail(`参考图最多 ${max} 张`);
  return x.map(v=>image(v,false));
}
function redpacketSticker(value,type){
  if(value===undefined)return '';
  if(type!=='redpacket')fail('只有红包支持添加表情');
  return image(value);
}
function audio(x){
  x=text(x,12*1024*1024);
  if(Media.isAudioMediaUrl(x))return x.trim();
  parseAudioData(x);
  return x;
}
function parseAudioData(x){
  const {mime,bytes}=dataBytes(text(x,12*1024*1024),/^data:audio\/(webm|wav|mpeg|mp3|ogg|m4a|x-m4a|mp4|x-wav|aac|flac|x-flac)(?:\s*;\s*codecs\s*=\s*"?[a-z\d.,-][a-z\d., \t-]{0,127}"?)?\s*;\s*base64,([A-Za-z0-9+/]+={0,2})$/i,8*1024*1024,'音频');
  return {mime:'audio/'+mime.toLowerCase(),bytes};
}
function voiceMeta(input,{required=false,expired=false}={}){
  if(!obj(input))fail('语音元数据无效');
  const result={};
  if(input.audio!==undefined&&!(expired&&input.audio===''))result.audio=audio(input.audio);
  if(input.durationMs!==undefined)result.durationMs=integer(input.durationMs,1,600000);
  if(input.transcript!==undefined)result.transcript=text(input.transcript,100000);
  for(const key of ['contentEmotion','voiceEmotion'])if(input[key]!==undefined)result[key]=text(input[key],200);
  if(required&&!result.audio&&!expired)fail('语音消息缺少音频');
  return result;
}
function expiredMedia(input,type,{content,snapshot=false}={}){
  if(input?.expired===undefined)return;
  const marker=input.expired;
  if(!obj(marker))fail('媒体过期标记无效');
  const kind=enumOf(marker.kind,['image','voice']),at=integer(marker.at,0,8640000000000000);
  if(kind==='image'&&!['image','text'].includes(type)||kind==='voice'&&!['voice','text'].includes(type))fail('媒体过期类型与消息不符');
  // A text message can acquire fresh speech after its attached image expired.
  // Quote snapshots do not store speech. voiceMeta still validates the audio.
  const allowsSpeech=kind==='image'&&type==='text'&&!snapshot;
  const originalInContent=type==='image'&&content&&(!snapshot||Media.isMediaUrl(content)||/^data:image\//i.test(content));
  if(input.image||input.modelImage||originalInContent||(input.audio&&!allowsSpeech))fail('已过期媒体不能保留原文件');
  if(kind==='voice'&&input.thumb!==undefined)fail('过期语音不能带图片缩略图');
  return {kind,at,...(marker.reason===undefined?{}:{reason:enumOf(marker.reason,['tooLarge','missing','corrupt'])})};
}
function hasExpiredMedia(message){
  const pending=[message];
  while(pending.length){const row=pending.pop();if(row.meta?.expired)return true;if(row.type==='forward')pending.push(...row.meta.entries);}
  return false;
}
function imageVariants(input,hasImage,{stored=false}={}){
  const result={};
  for(const key of ['thumb','modelImage'])if(input[key]!==undefined){
    if(!hasImage)fail('只有聊天图片可以附带缩略图和模型副本');
    result[key]=image(input[key],false);
  }
  if(stored&&hasImage&&input.width!==undefined&&input.height!==undefined){
    result.width=integer(input.width,1,Number.MAX_SAFE_INTEGER);
    result.height=integer(input.height,1,Number.MAX_SAFE_INTEGER);
  }
  return result;
}
function mediaMeta(input,type){
  const expired=expiredMedia(input,type);
  const result={...voiceMeta(input,{expired:expired?.kind==='voice'}),...imageVariants(input,type==='image'||type==='text'&&Boolean(input.image)||expired?.kind==='image',{stored:true}),...(expired?{expired}:{})};
  if(input.image!==undefined)result.image=image(input.image);
  if(input.amountCents!==undefined)result.amountCents=integer(input.amountCents,1,100000000);
  if(input.transactionId!==undefined)result.transactionId=text(input.transactionId,100);
  if(input.note!==undefined)result.note=text(input.note,200);
  if(input.entries!==undefined)result.entries=forwardEntries(input.entries);
  if(/^[a-f0-9]{64}$/.test(input.copySource))result.copySource=input.copySource;
  if(input.quote!==undefined)result.quote=quoteSnapshot(input.quote);
  if(input.transcriptSource!==undefined)result.transcriptSource=enumOf(input.transcriptSource,['demo','provider']);
  if(input.caption!==undefined)result.caption=text(input.caption,60000);
  if(input.stickerId!==undefined)result.stickerId=text(input.stickerId,100);
  if(input.stickerSemantic!==undefined)result.stickerSemantic=stickerSemantic(input.stickerSemantic);
  const sticker=redpacketSticker(input.stickerImage,type);
  if(sticker)result.stickerImage=sticker;
  return result;
}
function images(input,legacy){
  if(input===undefined)return legacy?[image(legacy,false)]:[];
  if(!Array.isArray(input)||input.length>9)fail('图片最多 9 张');
  return input.map(value=>image(value,false));
}
function permissions(input={},old={}){
  if(!obj(input)||Object.keys(input).some(key=>!['blocked','onlyChat','hideMyMoments','hideTheirMoments'].includes(key)))fail('朋友权限格式无效');
  return Object.fromEntries(['blocked','onlyChat','hideMyMoments','hideTheirMoments'].map(key=>[key,bool(input[key],old[key]||false)]));
}
function chatAllowed(r){
  if(r.permissions?.blocked)fail('该朋友已加入黑名单，请先移出后再聊天',403,'CONTACT_BLOCKED');
}
function momentAllowed(r){
  chatAllowed(r);
  if(r.permissions?.onlyChat)fail('该朋友设为仅聊天，不能生成朋友圈',403,'MOMENTS_RESTRICTED');
}
function momentInteractionAllowed(s,m){
  if(m.authorId==='me')return;
  const r=role(s,m.authorId);
  momentAllowed(r);
  if(r.permissions?.hideTheirMoments)fail('已设置不看该朋友的朋友圈',403,'MOMENTS_RESTRICTED');
}
function stickerImageKey(value){
  const media=value.match(/^\/api\/media\/([a-f0-9]{64})\./i);
  return media?media[1].toLowerCase():value.startsWith('data:image/')?require('node:crypto').createHash('sha256').update(Buffer.from(value.slice(value.indexOf(',')+1),'base64')).digest('hex'):value;
}
function stickerSemantic(value){
  if(!obj(value)||typeof value.meaning!=='string'||!value.meaning.trim()||value.meaning.length>1000||typeof value.usage!=='string'||value.usage.length>1000||!Array.isArray(value.tags)||value.tags.length>20||value.tags.some(tag=>typeof tag!=='string'||!tag.trim()||tag.length>50))fail('表情语义快照格式无效');
  const result={meaning:value.meaning,tags:[...value.tags],usage:value.usage};
  for(const field of ['description','visibleText'])if(value[field]!==undefined)result[field]=text(value[field],2000);
  return result;
}
function stickerBytes(stickers,dataDir,stagedMedia){
  return stickers.reduce((total,{image})=>{
    if(image.startsWith('data:image/'))return total+Buffer.byteLength(image.slice(image.indexOf(',')+1),'base64');
    if(!dataDir||!Media.isMediaUrl(image))return total+Buffer.byteLength(image);
    const name=image.slice('/api/media/'.length);
    return total+(stagedMedia?.get(name)?.size??Media.describeMediaFile(dataDir,name)?.size??0);
  },0);
}
function addRoleStickers(s,r,selected){
  const additions=[];
  for(const sticker of selected)if(![...r.stickers,...additions].some(x=>stickerImageKey(x.image)===stickerImageKey(sticker.image))){
    additions.push({id:id(),name:sticker.name||`表情 ${s.stickers.indexOf(sticker)+1}`,image:sticker.image});
  }
  if(r.stickers.length+additions.length>200||stickerBytes([...r.stickers,...additions],s[Symbol.for('pipi.mediaDir')])>16*1024*1024)fail('好友表情库最多 200 张，总大小不能超过 16 MB',413,'LIMIT');
  r.stickers.push(...additions);
}
function copyTag(id){return require('node:crypto').createHash('sha256').update(id).digest('hex');}
function redactCopies(state,original){
  const tag=copyTag(original.id);
  function visit(item){
    if(item===original)return;
    const meta=item.meta,q=meta?.quote;
    if(meta?.copySource===tag){
      Object.assign(item,{type:'text',content:'[消息已撤回]'});delete item.meta;
      return;
    }
    if(q&&(q.messageId===original.id||q.quoteSource===tag))
      meta.quote={sender:q.sender,type:'text',content:'',unavailable:'recalled'};
    for(const entry of meta?.entries||[])visit(entry);
  }
  for(const item of state.messages)visit(item);
  for(const item of state.favorites)visit(item);
}
function forwardEntries(input,depth=1,budget={count:0}){
  if(depth>3||!Array.isArray(input)||!input.length||input.length>100)fail('合并转发最多 3 层、100 条消息');
  return input.map(entry=>{
    if(!obj(entry)||++budget.count>100)fail('合并转发最多 100 条消息');
    const type=enumOf(entry.type,['text','image','voice','forward']);
    const expired=expiredMedia(entry.meta,type,{content:entry.content});
    const result={senderName:text(entry.senderName,100),type,content:type==='image'?image(entry.content,expired?.kind==='image'):text(entry.content,100000)};
    if(entry.meta!==undefined){
      if(!obj(entry.meta))fail('转发消息元数据无效');
      if(type==='forward')result.meta={entries:forwardEntries(entry.meta.entries,depth+1,budget)};
      else{
        result.meta={...voiceMeta(entry.meta,{required:type==='voice',expired:expired?.kind==='voice'}),...(expired?{expired}:{})};
        if(entry.meta.transcriptSource!==undefined)result.meta.transcriptSource=enumOf(entry.meta.transcriptSource,['demo','provider']);
        if(entry.meta.image!==undefined)result.meta.image=image(entry.meta.image,false);
        Object.assign(result.meta,imageVariants(entry.meta,type==='image'||type==='text'&&Boolean(result.meta.image)||expired?.kind==='image',{stored:true}));
        if(entry.meta.caption!==undefined)result.meta.caption=text(entry.meta.caption,60000);
        if(entry.meta.stickerId!==undefined)result.meta.stickerId=text(entry.meta.stickerId,100);
        if(entry.meta.stickerSemantic!==undefined)result.meta.stickerSemantic=stickerSemantic(entry.meta.stickerSemantic);
        if(entry.meta.quote!==undefined)result.meta.quote=quoteSnapshot(entry.meta.quote);
      }
    }
    if(/^[a-f0-9]{64}$/.test(entry.meta?.copySource))result.meta={...result.meta,copySource:entry.meta.copySource};
    if(type==='forward'&&!result.meta?.entries)fail('合并转发缺少消息');
    if(type==='voice'&&(!result.meta?.audio&&expired?.kind!=='voice'||result.meta.durationMs===undefined))fail('转发语音缺少音频');
    return result;
  });
}
function quoteSnapshot(input){
  if(!obj(input))fail('引用消息格式无效');
  const expired=expiredMedia(input,input.type,{snapshot:true,content:input.content});
  const result={sender:enumOf(input.sender,['user','assistant','system']),type:enumOf(input.type,['text','image','voice','forward','transfer','redpacket']),content:text(input.content,100000)};
  if(expired)result.expired=expired;
  if(input.transcript!==undefined)result.transcript=text(input.transcript,100000);
  if(input.durationMs!==undefined)result.durationMs=integer(input.durationMs,1,600000);
  if(input.senderName!==undefined)result.senderName=text(input.senderName,100);
  if(input.stickerId!==undefined)result.stickerId=text(input.stickerId,100);
  if(input.stickerSemantic!==undefined)result.stickerSemantic=stickerSemantic(input.stickerSemantic);
  if(input.caption!==undefined)result.caption=text(input.caption,60000);
  if(input.image!==undefined)result.image=image(input.image,expired?.kind==='image');
  Object.assign(result,imageVariants(input,Boolean(result.image)||expired?.kind==='image',{stored:true}));
  if(/^[a-f0-9]{64}$/.test(input.quoteSource))result.quoteSource=input.quoteSource;
  else if(input.messageId)result.quoteSource=copyTag(input.messageId);
  if(input.unavailable!==undefined)result.unavailable=enumOf(input.unavailable,['deleted','recalled']);
  return result;
}
function notifications(s,newLike){
  const retained=new Map(s.momentNotifications.map(n=>[n.id,n])),list=[];
  function add(moment,type,actorId,eventId,createdAt,content=''){
    if(actorId==='me')return;
    role(s,actorId);
    const key=`${type}:${moment.id}:${eventId}`,old=retained.get(key);
    list.push({id:key,momentId:moment.id,type,actorId,content,createdAt:old?.createdAt??createdAt,read:old?.read??false});
  }
  for(const moment of s.moments){
    if(moment.authorId==='me')for(const actorId of moment.likes){
      const at=newLike?.momentId===moment.id&&newLike.actorId===actorId?newLike.createdAt:moment.createdAt;
      add(moment,'like',actorId,actorId,at);
    }
    for(const comment of moment.comments)if(moment.authorId==='me'||comment.replyToAuthorId==='me')add(moment,'comment',comment.authorId,comment.id,comment.createdAt,comment.content);
    if(moment.authorId!=='me'&&moment.mentions.includes('me'))add(moment,'mention',moment.authorId,moment.authorId,moment.createdAt,moment.content);
  }
  s.momentNotifications=list.sort((a,b)=>a.createdAt-b.createdAt).slice(-2000);
}
function archiveStatus(s,endedAt=Date.now()){
  const current=s.profile.status;
  if(!current)return;
  s.statusHistory.push({id:'status-'+current.startedAt,...current,endedAt:Math.max(current.startedAt,Math.min(endedAt,current.expiresAt))});
  s.statusHistory=s.statusHistory.sort((a,b)=>a.endedAt-b.endedAt).slice(-2000);
  s.profile.status=null;
}
function defaults(s){
  Stickers.ensure(s);
  s.rolePersonas??=[];
  s.voiceWarehouse??=[];
  s.personaFolders??=[];
  s.worldbooks??=[];
  normalizePersonas(s);
  for(const list of [s.rolePersonas,s.roles])for(const item of list){
    item.voiceSourceId=voiceSource(item,item.voiceId);
    if(!item.voiceId?.trim()&&item.voiceName!==undefined)item.voiceName='';
  }
  Worldbook.refreshBindings(s);
  s.settings.worldbook=Worldbook.normalizeSettings(s.settings.worldbook);
  s.profile.gender??='unset';
  s.profile.status??=null;
  s.statusHistory??=[];
  s.statusHistory=s.statusHistory.sort((a,b)=>a.endedAt-b.endedAt).slice(-2000);
  s.momentNotifications??=[];
  for(const r of s.roles){r.rolePersonaId??='';r.patText??='';r.permissions??=permissions();r.modelId??='';r.stickers??=[];r.cover??='';r.voiceId??='';r.voiceMode??='global';r.imageMode??='global';r.momentsPhotoMode??='global';r.appearancePrompt??='';r.faceReferences??=[];r.bodyReferences??=[];r.schedulePrompt??='';r.city??='';r.outreachEnabled??=true;r.momentsAutoEnabled??=true;}
  require('./engine/models.cjs').migrate(s);
  require('./engine/registry.cjs').ensure(s);
  // Older saves materialized the card on the friend. Reconcile that cache
  // before any chat, photo or voice request can read another card's values.
  if(s.rolePersonas.length){
    const byId=new Map(s.rolePersonas.map(item=>[item.id,item]));
    for(const friend of s.roles){
      const card=friend.rolePersonaId&&byId.get(friend.rolePersonaId);
      if(card)applyPersona(s,friend,card,undefined,true);
    }
  }
  const revoked=s.engine.data.memory?.revokedCards;
  if(revoked&&s.memories?.length)s.memories=s.memories.filter(card=>revoked[card.roleId]?.[card.id]!==true);
  require('./engine/autonomy.cjs').pruneHistory(s);
  require('./engine/scheduler.cjs').syncPromises(s);
  if(!s.settings.timezone)s.settings.timezone=require('./engine/time.cjs').DEFAULT_ZONE;
  s.settings.mediaRetentionDays??='forever';
  s.engine.usage??=[];
  require('./engine/usage.cjs').ensure(s);
  require('./engine/actions.cjs').initializeWallet(s,require('./engine/registry.cjs').values(s,'actions').initialBalanceCents);
  for(const moment of s.moments){moment.images??=moment.image?[moment.image]:[];moment.location??='';moment.mentions??=[];}
  notifications(s);
  if(s.profile.status&&s.profile.status.expiresAt<=Date.now())archiveStatus(s,s.profile.status.expiresAt);
  return s;
}
function detachMessages(s,deleted){
  for(const f of s.favorites)if(deleted.has(f.messageId))delete f.messageId;
  for(const m of s.messages)if(m.meta?.quote&&deleted.has(m.meta.quote.messageId)){delete m.meta.quote.messageId;m.meta.quote.unavailable='deleted';}
  s.messages=s.messages.filter(x=>!deleted.has(x.id));
  require('./engine/tool-history.cjs').remove(s,deleted);
}
function quote(s,roleId,messageId){
  let m=find(s.messages,text(messageId,100),'引用消息');
  if(m.roleId!==roleId)fail('不能跨会话引用消息');
  if(require('./engine/summary-history.cjs').isRecalled(m))fail('不能引用已撤回消息');
  if(m.sender==='assistant'&&(m.type==='text'||m.type==='voice')){
    const {withoutThoughtTags}=require('./engine/response.cjs');
    m={...m,content:withoutThoughtTags(m.content)};
    if(m.meta?.transcript)m.meta={...m.meta,transcript:withoutThoughtTags(m.meta.transcript)};
  }
  const source=role(s,roleId),img=m.type==='image'?m.content:m.meta?.image;
  return {messageId:m.id,...(m.meta?.copySource?{quoteSource:m.meta.copySource}:{}),sender:m.sender,senderName:m.sender==='user'?s.profile.name:m.sender==='assistant'?(source.remark||source.name):'系统消息',type:m.type,content:m.type==='image'?'[图片]':m.type==='voice'?'[语音]':m.content.slice(0,100000),...(img?{image:img}:{}),...imageVariants(m.meta||{},Boolean(img)||m.meta?.expired?.kind==='image',{stored:true}),...(m.meta?.expired?{expired:{...m.meta.expired}}:{}),...(m.type==='voice'&&m.meta?.transcript!==undefined?{transcript:m.meta.transcript}:{}),...(m.type==='voice'&&m.meta?.durationMs!==undefined?{durationMs:m.meta.durationMs}:{}),...(m.meta?.stickerId?{stickerId:m.meta.stickerId}:{}),...(m.meta?.caption?{caption:m.meta.caption}:{}),...(m.meta?.stickerSemantic?{stickerSemantic:structuredClone(m.meta.stickerSemantic)}:{})};
}
function date(x){
  x=text(x,10);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x+'T00:00:00Z'))||new Date(x+'T00:00:00Z').toISOString().slice(0,10)!==x)fail('日期无效');
  return x;
}
function find(list,key,description='记录'){
  const item=list.find(x=>x.id===key);
  if(!item)fail(`${description}不存在`,404,'NOT_FOUND');
  return item;
}
function selectedRecords(list,ids){
  if(!Array.isArray(ids)||ids.length<1||ids.length>100||!ids.every(x=>typeof x==='string'&&x.length>0&&x.length<=100))fail('请选择 1 到 100 条记录');
  const selected=new Set(ids);
  if(selected.size!==ids.length)fail('不能重复选择同一条记录');
  const records=list.filter(item=>selected.has(item.id));
  if(records.length!==ids.length)fail('选择的记录不存在',404,'NOT_FOUND');
  return records;
}
function role(s,key){
  return find(s.roles,key,'角色');
}
function time(x,def){
  x=text(x,5,def);
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(x))fail('时间格式须为 HH:mm');
  return x;
}
function timestamp(x){
  if(typeof x!=='number'||!Number.isSafeInteger(x)||x<0||x>8640000000000000)fail('时间戳无效');
  return x;
}
// Product choices, not a version-specific copy of WeChat's changing status catalog.
const statusPresets=['happy','daze','busy','focus','fish','work','travel','exercise','coffee','rest','music','game','sleep','other'];
const statusLifetimeMs=24*60*60*1000;
function statusDescription(x){
  const value=text(x,120).trim();
  if([...value].length>60||/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(value)||/[\uD800-\uDFFF]/u.test(value))fail('状态说明最多 60 字，不能包含控制字符');
  return value;
}
function savedStatus(input){
  if(input===undefined||input===null)return null;
  if(!obj(input))fail('状态格式无效');
  const preset=enumOf(input.preset,statusPresets),description=statusDescription(input.description);
  const startedAt=timestamp(input.startedAt),expiresAt=timestamp(input.expiresAt);
  if(expiresAt-startedAt!==statusLifetimeMs)fail('状态有效期无效');
  return {preset,description,startedAt,expiresAt};
}
function provider(input={},old={}){
  if(!obj(input))fail('服务配置无效');
  const p={
    mode:enumOf(input.mode,['preset','custom'],old.mode||'custom'),baseUrl:text(input.baseUrl,2048,old.baseUrl||''),model:text(input.model,200,old.model||''),voice:text(input.voice,100,old.voice||'alloy'),key:old.key||''
  };
  if(p.baseUrl){
    let u;
    try{
      u=new URL(p.baseUrl);
    }
    catch{
      fail('服务地址无效');
    }
    if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.search||u.hash)fail('服务地址须为无凭据的 HTTP(S) 地址');
    p.baseUrl=p.baseUrl.replace(/\/+$/,'');
  }
  if(input.clearKey!==undefined&&bool(input.clearKey))p.key='';
  if(input.key!==undefined){
    const k=text(input.key,4096);
    if(/[\r\n]/.test(k))fail('密钥格式无效');
    if(k)p.key=k;
  }
  return p;
}
function initial(){
  return defaults({
    revision:0,profile:{
      name:'我',wechatId:'pipi_me',avatar:'',cover:'',bio:'',region:'',status:null
    },rolePersonas:[],personaFolders:[],worldbooks:[],roles:[],messages:[],memories:[],moments:[],ledger:[],wallet:{
      balanceCents:100000,roleBalances:{},transactions:[]
    },favorites:[],stickers:[],emojiRecents:[],settings:{
      preset:{
        label:'我的模型服务商',baseUrl:'',model:''
      },providers:Object.fromEntries(['chat','vision','tts','stt'].map(c=>[c,provider({
        mode:'preset'
      })])),momentsAuto:false,momentsMinutes:360,momentsLastAttemptAt:Date.now(),mediaRetentionDays:'forever',worldbook:Worldbook.defaultSettings()
    }
  });
}
// Work on a display or forward copy. Stored messages and backup snapshots retain the originals.
function cleanChatCopy(message,messageIds){
  const {stripMessageNumbers,stripInternalMarkers,withoutThoughtTags}=require('./engine/response.cjs');
  const clean=text=>stripInternalMarkers(stripMessageNumbers(withoutThoughtTags(text),messageIds));
  const {displayText}=require('./engine/modules/voice.cjs');
  if(message.sender==='assistant'&&(message.type==='text'||message.type==='voice')){
    message.content=displayText(message.content,{source:message.type});
    if(message.meta?.transcript)message.meta.transcript=displayText(message.meta.transcript,{source:message.type});
  }
  if(message.sender==='assistant'&&(message.type==='text'||message.type==='voice')){
    message.content=clean(message.content);
    if(message.meta?.transcript)message.meta.transcript=clean(message.meta.transcript);
  }
  const quoted=message.meta?.quote;
  if(quoted?.unavailable){
    // A backup keeps the snapshot until its media expires. Display and
    // forward copies only carry a tombstone, including inside merged chats.
    message.meta.quote={sender:quoted.sender,type:'text',content:'',unavailable:quoted.unavailable};
  }else if(quoted){
    if(quoted.sender==='assistant'&&(quoted.type==='text'||quoted.type==='voice')){
      quoted.content=displayText(quoted.content,{source:quoted.type});
      if(quoted.transcript)quoted.transcript=clean(displayText(quoted.transcript,{source:quoted.type}));
    }
    if(quoted.sender==='assistant')quoted.content=clean(quoted.content);
  }
  if(message.type==='forward')for(const entry of message.meta?.entries||[])cleanChatCopy(entry,messageIds);
}
function publicMessages(messages,messageIdsByRole){
  const out=structuredClone(messages);
  for(const message of out)cleanChatCopy(message,messageIdsByRole.get(message.roleId));
  return out;
}
// Only these engine fields are read by the ordinary UI and its offline
// cache. Select before cloning so even a legacy 20k log is never copied.
function publicEngine(engine){
  const data=engine?.data,days={};
  for(const [id,day] of Object.entries(data?.schedule?.days||{})){
    if(day?.outfit)days[id]={outfit:true};
  }
  return {jobs:engine?.jobs||[],data:{schedule:{days},memory:{forgetRevisions:data?.memory?.forgetRevisions||{}}},
    usageSummary:engine?.usageTotals?.summary||null};
}
function publicState(s,{runtimeModels=true}={}){
  const projected=publicEngine(s.engine);
  const source=runtimeModels?{...s,engine:projected}:s;
  const out=defaults(structuredClone(source));
  if(runtimeModels){
    const revoked=s.engine?.data?.memory?.revokedCards;
    if(revoked)out.memories=out.memories.filter(card=>revoked[card.roleId]?.[card.id]!==true);
  }
  for(const item of out.rolePersonas){
    if(runtimeModels)delete item.userIdentity;
    if(item.triViews===undefined)continue;
    Object.assign(item,personaReferences(item));
    delete item.triViews;
  }
  // Keep obsolete data in old databases private without rewriting stored accounts.
  delete out.farm;
  const legacyFavorites=out.favorites.filter(f=>f.messageId&&!f.roleId);
  if(legacyFavorites.length){
    const sources=new Map(out.messages.map(m=>[m.id,m.roleId]));
    for(const favorite of legacyFavorites)if(sources.has(favorite.messageId))favorite.roleId=sources.get(favorite.messageId);
  }
  if(runtimeModels){
    const {conversationMessageIds}=require('./engine/response.cjs');
    for(const [roleId,messages] of Map.groupBy(out.messages,m=>m.roleId)){
      const ids=conversationMessageIds(messages,roleId);
      for(const message of messages)cleanChatCopy(message,ids);
    }
    const {displayText}=require('./engine/modules/voice.cjs');
    const {visibleText}=require('./engine/response.cjs');
    for(const moment of out.moments)for(const item of [moment,...moment.comments]){
      if(item.authorId!=='me')item.content=visibleText(displayText(item.content));
    }
    for(const notice of out.momentNotifications)if(notice.content)notice.content=visibleText(displayText(notice.content));
  }
  out.profile.cover??='';
  out.profile.patText??='';
  out.profile.status??=null;
  if(out.profile.status&&out.profile.status.expiresAt<=Date.now())out.profile.status=null;
  out.stickers??=[];
  for(const sticker of out.stickers)sticker.semantic=Stickers.publicSemantic(Stickers.get(out,sticker.image));
  if(runtimeModels)for(const role of out.roles)if(role.stickers.length){
    role.stickerReadyCount=role.stickers.filter(sticker=>Stickers.get(out,sticker.image)?.status==='ready').length;
  }
  delete out.stickerSemantics;
  out.emojiRecents??=[];
  const models=require('./engine/models.cjs');
  let globalReady;
  for(const r of out.roles){
    delete r.sampleDialogs;
    if(runtimeModels)delete r.retiredPersonaFields;
    // Hide retired choices from cached clients without rewriting stored roles.
    delete r.actionPermissions;
    // A fresh restore can have valid model IDs but no provider keys. Keep
    // the choice visible unless it is stale or a global fallback is ready.
    if(runtimeModels&&r.personaModel&&!models.personaModelId(out.settings.ai,'chat',r)&&
       (!hasPersonaModel(out,r.modelId)||(globalReady??=models.hasReadyChatModel(out)))){
      delete r.personaModel;r.modelId='';
    }
    r.muted??=false;
    r.tags??=[];
    r.description??='';
    r.phone??='';
    r.starred??=false;
    r.chatBackground??='';
  }
  for(const p of Object.values(out.settings.providers)){
    p.keySet=Boolean(p.key);
    delete p.key;
  }
  if(runtimeModels){
    out.voiceAvailability=require('./engine/modules/voice.cjs').availability(out);
    out.imageAvailability=require('./engine/modules/selfie.cjs').imageAvailability(out);
    out.paymentAvailability=require('./engine/modules/actions.cjs').paymentAvailability(out);
  }
  out.settings.ai=models.sanitize(out.settings.ai,{runtime:runtimeModels});
  delete out.engine.summaries;
  delete out.engine.data.execution;
  delete out.engine.data.actions.roleMedia;
  if(out.engine.data.memory){
    delete out.engine.data.memory.vectors;
    delete out.engine.data.memory.forgetMarkers;
  }
  if(runtimeModels)out.engine=structuredClone(projected);
  return out;
}
function backupMessage(message){
  // Delivery acknowledgements only apply to the installation that accepted the send.
  if(Object.hasOwn(message,'clientRequestId')){
    const {clientRequestId,...snapshot}=message;
    message=snapshot;
  }
  if(message.meta?.kind!=='payment-notice')return message;
  const {kind,transactionId,paymentType,actor,action,...meta}=message.meta;
  return {...message,meta,pipiCompatibility:{version:1,meta:message.meta}};
}
function backupMessageJson(json){
  return json.includes('"payment-notice"')||json.includes('"clientRequestId"')?JSON.stringify(backupMessage(JSON.parse(json))):json;
}
function restoreBackupMessage(message){
  const compatibility=message.pipiCompatibility;
  if(compatibility===undefined)return message;
  if(!obj(compatibility)||compatibility.version!==1||!obj(compatibility.meta)||compatibility.meta.kind!=='payment-notice')fail('消息备份兼容信息无效');
  return {...message,meta:compatibility.meta};
}
function restoreBackupCompatibility(input){
  const compatibility=input.pipiCompatibility;
  if(compatibility===undefined)return input;
  if(!obj(compatibility)||compatibility.version!==1)fail('备份兼容信息无效');
  let out=input;
  if(compatibility.backgroundModel!==undefined){
    const background=compatibility.backgroundModel;
    if(!obj(background)||typeof background.id!=='string'||typeof background.compress!=='string'||background.memory!==null&&!obj(background.memory)||!obj(out.settings.ai)||!obj(out.settings.ai.assign)||!obj(out.settings.modules))fail('后台辅助模型备份兼容信息无效');
    if(out.settings.ai.explicitPurposes?.compress!==true){
      const modules={...out.settings.modules};if(background.memory===null)delete modules.memory;else modules.memory=background.memory;
      out={...out,settings:{...out.settings,modules,ai:{...out.settings.ai,assign:{...out.settings.ai.assign,background:background.id,compress:background.compress}}}};
    }
  }
  if(compatibility.promiseJobs!==undefined){
    if(!Array.isArray(compatibility.promiseJobs)||!obj(out.engine))fail('约定提醒备份兼容信息无效');
    out={...out,engine:{...out.engine,jobs:compatibility.promiseJobs}};
  }
  if(compatibility.keepRecentRatio!==undefined){
    if(!obj(input.settings.modules)||!obj(input.settings.modules.compression))fail('备份缺少上下文设置');
    out={...out,settings:{...out.settings,modules:{...out.settings.modules,compression:{...out.settings.modules.compression,keepRecentRatio:compatibility.keepRecentRatio}}}};
  }
  if(compatibility.followPersona!==undefined){
    if(!obj(compatibility.followPersona))fail('作息备份兼容信息无效');
    const {global,roles}=compatibility.followPersona;
    if(typeof global!=='boolean'||!Array.isArray(roles)||roles.length>200||!roles.every(id=>typeof id==='string')||new Set(roles).size!==roles.length)fail('作息备份兼容信息无效');
    if(global){
      if(!obj(out.settings.modules)||!obj(out.settings.modules.schedule))fail('备份缺少日程设置');
      out={...out,settings:{...out.settings,modules:{...out.settings.modules,schedule:{...out.settings.modules.schedule,sleepProfile:'follow_persona'}}}};
    }
    if(roles.length){
      const schedule=out.engine?.data?.schedule,settings=schedule?.roleSettings,ids=new Set(out.roles.map(role=>role.id));
      if(!obj(settings)||roles.some(id=>!ids.has(id)||!Object.hasOwn(settings,id)||!obj(settings[id])))fail('好友作息备份兼容信息无效');
      const roleSettings={...settings};for(const id of roles)roleSettings[id]={...settings[id],sleepProfile:'follow_persona'};
      out={...out,engine:{...out.engine,data:{...out.engine.data,schedule:{...schedule,roleSettings}}}};
    }
  }
  return require('./engine/backup-execution.cjs').restore(out,compatibility);
}
function backupState(s){
  const out=publicState(s,{runtimeModels:false});
  for(const role of out.roles)role.personaRevision??=0;
  out.stickerSemantics=structuredClone(Stickers.ensure(s));
  out.engine.summaries=structuredClone(s.engine?.summaries||{});
  out.engine.data=structuredClone(s.engine.data);
  if(out.engine.data.memory)out.engine.data.memory.forgetMarkers??={};
  const compatibility={version:1},compression=out.settings.modules.compression,schedule=out.settings.modules.schedule;
  // Keep legacy text recoverable without making it active on older clients.
  const archived=s.roles.filter(role=>role.sampleDialogs?.length);
  if(archived.length)compatibility.retiredDialogs=Object.fromEntries(archived.map(role=>[role.id,structuredClone(role.sampleDialogs)]));
  const previewAssignment=s.settings.ai?.assign?.background;
  if(typeof previewAssignment==='string')compatibility.backgroundModel={id:previewAssignment,compress:out.settings.ai.assign.compress||'',memory:out.settings.modules.memory??null};
  delete out.settings.ai.assign.background;
  if(compression?.keepRecentRatio>0.3){compatibility.keepRecentRatio=compression.keepRecentRatio;compression.keepRecentRatio=0.3;}
  const global=schedule?.sleepProfile==='follow_persona',roles=[];
  if(global)delete schedule.sleepProfile;
  const roleIds=new Set(out.roles.map(role=>role.id));
  for(const [id,settings]of Object.entries(out.engine.data.schedule?.roleSettings||{}))if(settings.sleepProfile==='follow_persona'){
    if(roleIds.has(id))roles.push(id);
    delete settings.sleepProfile;
  }
  if(global||roles.length)compatibility.followPersona={global,roles};
  if(out.engine.jobs.some(job=>job.promiseIds?.length&&!job.userRequested)){
    compatibility.promiseJobs=out.engine.jobs;
    out.engine.jobs=out.engine.jobs.filter(job=>!job.promiseIds?.length||job.userRequested);
  }
  require('./engine/backup-execution.cjs').project(out.engine.data.execution,compatibility,backupMessage);
  if(Object.keys(compatibility).length>1)out.pipiCompatibility=compatibility;
  for(let index=0;index<out.messages.length;index++)out.messages[index]=backupMessage(out.messages[index]);
  return out;
}
const countLimits={
  roles:[200,'好友'],rolePersonas:[100,'好友人设'],personaFolders:[100,'人设文件夹'],worldbooks:[50,'世界书'],memories:[3000,'记忆'],moments:[3000,'朋友圈动态'],ledger:[20000,'账本记录'],favorites:[5000,'收藏'],stickers:[200,'收藏表情'],emojiRecents:[24,'最近使用的表情'],statusHistory:[10000,'状态记录'],momentNotifications:[20000,'朋友圈通知']
};
const baselineKey=Symbol.for('pipi.limitBaseline');
// Message rows live in their own table. Only the in-memory metadata document
// is subject to the document byte budget, including during a restore.
const MAX_RESTORE_BYTES=128*1024*1024;
const metadataBytes=s=>Buffer.byteLength(JSON.stringify(require("./message-store.cjs").metadata(s)));
// A write that starts from a stored document only fails a limit when it grows past it, so a full state can still shrink or record errors.
function limitBaseline(s,bytes){
  Object.defineProperty(s,baselineKey,{value:{bytes,stickerBytes:stickerBytes(s.stickers||[],s[Symbol.for('pipi.mediaDir')]),counts:Object.fromEntries(Object.keys(countLimits).map(key=>[key,s[key]?.length||0])),transactions:s.wallet.transactions.length},configurable:true});
  return s;
}
function limit(s,before=s[baselineKey],{restore=false,stagedMedia}={}){
  s.stickers??=[];
  s.emojiRecents??=[];
  s.worldbooks??=[];
  const grows=(value,old)=>!before||value>old();
  const stickerTotal=stickerBytes(s.stickers,s[Symbol.for('pipi.mediaDir')],stagedMedia);
  if(stickerTotal>16*1024*1024&&grows(stickerTotal,()=>before.stickerBytes))fail('收藏表情总大小不能超过 16 MB',413,'LIMIT');
  for(const [key,[max,label]] of Object.entries(countLimits)){
    const count=s[key].length;
    const maximum=key==='rolePersonas'&&s.personaMigration?.overflow?100+s.personaMigration.overflow:max;
    if(count>maximum&&(restore||grows(count,()=>before.counts[key])))fail(`${label}已达数量上限`,413,'LIMIT');
  }
  if(s.wallet.transactions.length>20000&&grows(s.wallet.transactions.length,()=>before.transactions))fail('记录数量已达上限',413,'LIMIT');
  if(s[Symbol.for('pipi.mediaDir')])for(const r of s.roles)if(stickerBytes(r.stickers,s[Symbol.for('pipi.mediaDir')],stagedMedia)>16*1024*1024)fail('好友表情库总大小不能超过 16 MB',413,'LIMIT');
  const bytes=s[Symbol.for('pipi.limitBytes')]?.()??metadataBytes(s);
  if(restore?bytes>MAX_RESTORE_BYTES:bytes>64*1024*1024&&grows(bytes,()=>before.bytes+(before.settlements||0)*512))fail(restore?'备份资料超过恢复上限（128 MB）':'数据总量超过 64 MB',413,'LIMIT');
}
function saveProfile(p,old){
  return {
    name:text(p.name,80,old.name),wechatId:text(p.wechatId,80,old.wechatId),avatar:p.avatar===undefined?(old.avatar||''):image(p.avatar,true,'头像'),cover:p.cover===undefined?(old.cover||''):image(p.cover,true,'朋友圈背景图'),bio:text(p.bio,1000,old.bio),region:text(p.region,100,old.region),gender:enumOf(p.gender,['unset','male','female'],old.gender||'unset'),patText:text(p.patText,100,old.patText||''),status:old.status||null
  };
}
function bookIds(values){
  if(!Array.isArray(values)||values.length>Worldbook.MAX_BOOKS)fail('世界书选择列表无效');
  return [...new Set(values.map(value=>text(value,100)))];
}
function hasPersonaModel(s,id,options){
  const {isPersonaChatModel}=require('./engine/models.cjs');
  return s.settings.ai?.models?.some(m=>m.id===id&&isPersonaChatModel(m,s.settings.ai,options));
}
// Split legacy slots before removing gaps. A back view is never a face.
function personaReferences(item){
  if(item.faceReferences!==undefined||item.bodyReferences!==undefined||item.triViews===undefined)return item;
  if(!Array.isArray(item.triViews)||item.triViews.length!==3)fail('请按正面、侧面、背面提供三视图');
  return {faceReferences:item.triViews.slice(0,2).filter(Boolean),bodyReferences:item.triViews.slice(2,3).filter(Boolean)};
}
// Compare only the fields the editor changed, inside the same mutation as the
// write. Older clients do not send preconditions. Null also means "absent".
function checkEditFields(p,old,control,group){
  const expected=p.expectedFields;
  if(expected===undefined)return;
  const keys=Object.keys(p).filter(key=>key!=='id'&&key!=='expectedFields'&&key!==control);
  // Retrying an already committed selection is safe only if the entire tuple
  // matches. Per-field comparisons would also accept a mixture of two edits.
  if(old&&obj(expected)&&group?.some(key=>Object.hasOwn(p,key)||Object.hasOwn(expected,key))){
    const matches=values=>group.every(key=>(old[key]??null)===values[key]);
    if(!group.every(key=>Object.hasOwn(p,key)&&Object.hasOwn(expected,key))||(!matches(expected)&&!matches(p))){
      fail('音色已在别处修改或编辑信息不完整，请重新打开人设后再选择。',409,'EDIT_CONFLICT');
    }
  }
  if(!old||!obj(expected)||Object.keys(expected).length!==keys.length||keys.some(key=>!Object.hasOwn(expected,key))){
    fail('编辑起点无效，请重新打开后再试');
  }
  for(const key of keys){
    const current=old[key]??null;
    if(!isDeepStrictEqual(current,expected[key])&&!isDeepStrictEqual(current,p[key])){
      fail('同一项已在别处修改，未覆盖。请先复制草稿，再重新打开核对。',409,'EDIT_CONFLICT');
    }
  }
}
function voiceSource(p,voiceId,old={}){
  if(!voiceId?.trim())return '';
  // A different, manually entered ID must not inherit the previous selection's source.
  const previous=voiceId===old.voiceId?old.voiceSourceId||'':'';
  const source=p.voiceSourceId===undefined?previous:p.voiceSourceId;
  return text(typeof source==='string'?source.trim():source,120);
}
function saveRolePersona(s,p,old={},restore=false){
  const name=text(p.name,80,old.name||''),prompt=text(p.prompt,100000,old.prompt||''),folderId=text(p.folderId,100,old.folderId||'');
  if(!name.trim()||!prompt.trim())fail('人设名称和正文不能为空');
  if(folderId)find(s.personaFolders,folderId,'文件夹');
  const next={id:old.id||id(),name,prompt,folderId,createdAt:old.createdAt||Date.now()};
  // Keep old identities only for lossless backup/restore. Card edits never write them.
  if(restore&&p.userIdentity!==undefined)next.userIdentity=text(p.userIdentity,100000);
  // Omitted fields in an edit keep this card's own values.
  for(const [key,max] of Object.entries({greeting:4000,city:100,voiceId:200,voiceName:200,modelId:100,appearancePrompt:4000})){
    if(p[key]!==undefined||old[key]!==undefined)next[key]=text(p[key],max,old[key]);
  }
  next.voiceSourceId=voiceSource(p,next.voiceId,old);
  // Legacy clients may set an unscoped manual ID. Never apply a standalone
  // source or label to whatever ID happens to be stored at write time.
  if(old.id&&p.voiceId===undefined&&(p.voiceSourceId!==undefined||p.voiceName!==undefined)){
    fail('请重新打开人设后再选择音色。',409,'EDIT_CONFLICT');
  }
  const changedVoice=next.voiceId!==old.voiceId||next.voiceSourceId!==(old.voiceSourceId||'');
  if(next.voiceId!==undefined&&(!next.voiceId.trim()||p.voiceName===undefined&&changedVoice))next.voiceName='';
  if(next.modelId&&!restore&&!hasPersonaModel(s,next.modelId,{allowDisabled:next.modelId===old.modelId})){
    if(next.modelId!==old.modelId)fail('请重新选择对话分组的可用模型');
    next.modelId='';
  }
  if(p.avatar!==undefined||old.avatar!==undefined)next.avatar=p.avatar===undefined?old.avatar:image(p.avatar,true,'头像');
  const previous=personaReferences(old),incoming=personaReferences(p);
  const groups=['faceReferences','bodyReferences'];
  if(groups.some(key=>incoming[key]!==undefined||previous[key]!==undefined))for(const key of groups){
    const refs=incoming[key]===undefined?previous[key]:incoming[key];
    next[key]=imageRefs(Array.isArray(refs)?refs.filter(value=>typeof value==='string'?value.trim():value!=null):refs);
  }
  if(p.worldbookIds!==undefined||old.worldbookIds!==undefined){
    next.worldbookIds=bookIds(p.worldbookIds===undefined?old.worldbookIds:p.worldbookIds);
    if(!restore)for(const key of next.worldbookIds)find(s.worldbooks,key,'世界书');
  }
  return next;
}
function rolePrompt(s,r){
  const item=r.rolePersonaId&&s.rolePersonas?.find(p=>p.id===r.rolePersonaId);
  if(!item)return r.prompt;
  return item.prompt;
}

function migratedCardId(previousId,roleId){
  return 'migrated-'+require('node:crypto').createHash('sha256').update(JSON.stringify([previousId,roleId])).digest('hex');
}
// Old identity-only cards omitted the friend's display and media settings.
// Fill only absent fields, before the card becomes authoritative. Never read
// retired values, infer ownership from a display name alone or merge on bind.
function inheritLegacyPersona(card,r){
  const fields=['avatar','appearancePrompt','city','greeting','voiceId','faceReferences','bodyReferences'];
  if(!fields.some(key=>card[key]===undefined&&r[key]?.length))return;
  if(typeof card.id!=='string')return;
  if(card.id.startsWith('migrated-')){
    // Older saves used either an empty string or a missing binding.
    if(card.id!==migratedCardId('',r.id)&&card.id!==migratedCardId(undefined,r.id))return;
  }else if(card.userIdentity===undefined||r.personaRevision||typeof r.prompt!=='string'||!r.prompt.trim()||
           card.name!==r.name||card.prompt!==r.prompt)return;
  for(const key of ['avatar','appearancePrompt','city','greeting']){
    if(card[key]===undefined&&r[key]?.length)card[key]=r[key];
  }
  if(card.voiceId===undefined&&typeof r.voiceId==='string'&&r.voiceId.trim()){
    card.voiceId=r.voiceId;
    card.voiceSourceId=r.voiceSourceId||'';
  }
  const refs=personaReferences(card);
  for(const key of ['faceReferences','bodyReferences']){
    if(refs[key]===undefined&&Array.isArray(r[key])&&r[key].length)card[key]=[...r[key]];
  }
}
// The same legacy JSON may be read repeatedly before its first write. Derive
// stable IDs so an edit made against the first projection still finds its card.
function normalizePersonas(s){
  const cards=s.rolePersonas;
  if(s.personas!==undefined||s.roles.some(r=>r.personaId!==undefined)||cards.some(c=>c.promptVersions!==undefined)){
    const legacy=new Map();
    if(s.personas!==undefined&&!Array.isArray(s.personas))fail('旧身份数据无效');
    for(const p of s.personas||[]){
      if(!obj(p)||!p.id||legacy.has(p.id))fail('旧身份标识无效或重复');
      legacy.set(p.id,p);
    }
    const identity=r=>{
      const p=legacy.get(r.personaId);
      if(!p)fail('好友缺少对应的旧身份');
      return [text(p.name,80),text(p.prompt,16000)].filter(v=>v.trim()).join('\n');
    };
    const used=new Set(cards.map(c=>c.id));
    function newId(r){
      const key=migratedCardId(r.rolePersonaId,r.id);
      if(used.has(key))fail('旧人设拆分标识冲突');
      used.add(key);
      return key;
    }
    for(const card of [...cards]){
      card.userIdentity??='';
      const friends=s.roles.filter(r=>r.rolePersonaId===card.id);
      const remaining=new Set(friends.map(r=>r.id)),prompts=new Map();
      if(card.promptVersions!==undefined){
        if(!Array.isArray(card.promptVersions))fail('人设历史版本无效');
        for(const row of card.promptVersions){
          if(!obj(row)||!Array.isArray(row.roleIds)||!row.roleIds.length||!text(row.prompt,100000).trim())fail('人设历史版本无效');
          for(const rid of row.roleIds){
            if(!remaining.delete(rid))fail('人设历史版本无效');
            prompts.set(rid,row.prompt);
          }
        }
        delete card.promptVersions;
      }
      const groups=new Map();
      for(const r of friends){
        const prompt=prompts.get(r.id)??card.prompt,userIdentity=r.personaId?identity(r):card.userIdentity;
        const key=JSON.stringify([prompt,userIdentity]);
        if(!groups.has(key))groups.set(key,{prompt,userIdentity,roles:[]});
        groups.get(key).roles.push(r);
      }
      // A shared card may have a newer template that none of its friends
      // used. Keep that draft visible too, instead of overwriting it.
      const base=friends.length===1?groups.values().next().value:groups.get(JSON.stringify([card.prompt,card.userIdentity]));
      if(base)Object.assign(card,{prompt:base.prompt,userIdentity:base.userIdentity});
      for(const group of groups.values())if(group!==base){
        const id=newId(group.roles[0]);
        cards.push({...card,id,prompt:group.prompt,userIdentity:group.userIdentity});
        for(const r of group.roles)r.rolePersonaId=id;
      }
    }
    for(const r of s.roles){
      if(!r.rolePersonaId&&r.personaId){
        const id=newId(r);
        const name=text(r.name,80).trim()||'新朋友',prompt=text(r.prompt,16000);
        cards.push({id,name,prompt:prompt.trim()?prompt:name,userIdentity:identity(r),createdAt:r.lastActiveAt||1,folderId:''});
        r.rolePersonaId=id;
      }
      delete r.personaId;
    }
    delete s.personas;
    if(cards.length>100&&cards.length<=300)s.personaMigration={overflow:cards.length-100};
  }
  // Only fork cards, never friends. Stable IDs are required even on reads
  // before the first database write and when re-importing the same old data.
  const available=new Map(cards.map(item=>[item.id,item])),owners=new Map();
  for(const r of s.roles){
    delete r.personaBookIds;
    const card=r.rolePersonaId&&available.get(r.rolePersonaId);
    if(!card)continue;
    if(!owners.has(card.id)){owners.set(card.id,r);continue;}
    owners.set(card.id,null);
    const id='friend-'+require('node:crypto').createHash('sha256').update(JSON.stringify([card.id,r.id])).digest('hex');
    if(available.has(id)||owners.has(id))fail('旧人设拆分标识冲突');
    owners.set(id,null);
    cards.push({...structuredClone(card),id});
    r.rolePersonaId=id;
  }
  for(const [id,owner] of owners)if(owner)inheritLegacyPersona(available.get(id),owner);
  if(cards.length<=100)delete s.personaMigration;
  else if(cards.length>available.size)s.personaMigration={overflow:cards.length-100};
}
function detachPersona(r){
  delete r.personaModel;
}
function assertPersonaFree(s,cardId,roleId){
  if(cardId&&s.roles.some(r=>r.rolePersonaId===cardId&&r.id!==roleId)){
    fail('这份人设已绑定其他好友，请选择未绑定的设定或复制一份。',409,'PERSONA_IN_USE');
  }
}
function applyPersona(s,r,item,now,reconcile=false){
  // Resolve an entire identity, not a patch over the previous identity.
  // Keep mismatched legacy values for lossless export only, never as input.
  const refs=personaReferences(item);
  const city=(item.city||'').trim();
  const assign=(key,value)=>{
    const old=r[key];
    if(old===value||Array.isArray(value)&&Array.isArray(old)&&old.length===value.length&&old.every((x,i)=>x===value[i]))return;
    if(reconcile&&key!=='name'&&old?.length){
      r.retiredPersonaFields??={};
      r.retiredPersonaFields[key]??=old;
    }
    if(key==='city'){
      if(!city&&r.region===old)r.region='';
      require('./engine/modules/schedule.cjs').saveSettings(s,r.id,{city},now);
    }else r[key]=value;
  };
  assign('name',item.name);
  for(const key of ['avatar','voiceId','voiceSourceId','appearancePrompt'])assign(key,item[key]||'');
  // Pre-card model IDs are archival and cannot select a live model.
  if(!reconcile||item.modelId||r.personaModel)assign('modelId',item.modelId||'');
  if(item.greeting!==undefined||r.greeting!==undefined)assign('greeting',item.greeting||'');
  if(item.modelId)r.personaModel=true;
  else delete r.personaModel;
  const changed=city!==r.city;
  assign('city',city);
  if(city&&(changed||!reconcile))r.region=city;
  for(const key of ['faceReferences','bodyReferences']){
    if(refs[key]?.length||r[key]?.length)assign(key,(refs[key]||[]).filter(Boolean).slice(0,3));
  }
}
function restoredPersonaFields(fields){
  if(!obj(fields))fail('旧好友资料格式无效');
  const result={};
  for(const [key,max] of Object.entries({voiceId:200,voiceSourceId:120,appearancePrompt:4000,city:100,modelId:100,greeting:4000})){
    if(fields[key]!==undefined)result[key]=text(fields[key],max);
  }
  if(fields.avatar!==undefined)result.avatar=image(fields.avatar,true,'头像');
  for(const key of ['faceReferences','bodyReferences'])if(fields[key]!==undefined)result[key]=imageRefs(fields[key]);
  return result;
}
function saveRole(s,p,old={}){
  const rolePersonaId=text(p.rolePersonaId,100,old.rolePersonaId||'');
  const voiceId=text(p.voiceId,200,old.voiceId||'');
  if(rolePersonaId)find(s.rolePersonas,rolePersonaId,'好友人设');
  const modelId=text(p.modelId,100,old.modelId||'');
  let stickers=old.stickers||[];
  if(p.stickers!==undefined){
    if(!Array.isArray(p.stickers)||p.stickers.length>200||!p.stickers.every(obj))fail('好友表情库最多 200 张');
    const ids=new Set();
    stickers=p.stickers.map(sticker=>{
      const key=text(sticker.id,100),name=text(sticker.name,100).trim();
      if(!key||['__proto__','constructor','prototype'].includes(key)||ids.has(key)||!name)fail('好友表情标识重复或名称为空');
      ids.add(key);return {id:key,name,image:image(sticker.image,false)};
    });
    if(stickerBytes(stickers,s[Symbol.for('pipi.mediaDir')])>16*1024*1024)fail('好友表情库总大小不能超过 16 MB',413,'LIMIT');
  }
  return {
    ...(p.region!==undefined?{region:text(p.region,100)}:{}),
    rolePersonaId,patText:text(p.patText,100,old.patText||''),modelId,stickers,cover:p.cover===undefined?(old.cover||''):image(p.cover,true,'朋友圈背景图'),
    voiceId,voiceSourceId:voiceSource(p,voiceId,old),voiceMode:enumOf(p.voiceMode,['on','off','global','often','emotional','only_tool'],old.voiceMode||'global'),imageMode:enumOf(p.imageMode,['on','off','global'],old.imageMode||'global'),momentsPhotoMode:enumOf(p.momentsPhotoMode,['on','off','global'],old.momentsPhotoMode||'global'),appearancePrompt:text(p.appearancePrompt,4000,old.appearancePrompt||''),faceReferences:imageRefs(p.faceReferences,old.faceReferences,3),bodyReferences:imageRefs(p.bodyReferences,old.bodyReferences,3),schedulePrompt:text(p.schedulePrompt,4000,old.schedulePrompt||''),
    // Match the city already accepted by schedule.saveSettings, including old backups.
    city:text(p.city,100,old.city||''),outreachEnabled:bool(p.outreachEnabled,old.outreachEnabled??true),momentsAutoEnabled:bool(p.momentsAutoEnabled,old.momentsAutoEnabled??true),
    permissions:permissions(p.permissions,old.permissions),
    tags:tags(p.tags,old.tags||[]),description:text(p.description,500,old.description||''),phone:text(p.phone,80,old.phone||''),starred:bool(p.starred,old.starred||false),chatBackground:p.chatBackground===undefined?(old.chatBackground||''):image(p.chatBackground),
    id:old.id||id(),name:text(p.name,80,old.name||'新朋友'),remark:text(p.remark,80,old.remark||''),wechatId:text(p.wechatId,80,old.wechatId||''),avatar:p.avatar===undefined?(old.avatar||''):image(p.avatar,true,'头像'),bio:text(p.bio,1000,old.bio||''),prompt:text(p.prompt,16000,old.prompt||''),relationship:text(p.relationship,100,old.relationship||'朋友'),pinned:bool(p.pinned,old.pinned||false),hidden:bool(p.hidden,old.hidden||false),muted:bool(p.muted,old.muted||false),unread:old.unread||0,proactive:bool(p.proactive,old.proactive||false),proactiveMinutes:p.proactiveMinutes===undefined?(old.proactiveMinutes||60):integer(p.proactiveMinutes,5,10080),quietStart:time(p.quietStart,old.quietStart||'22:00'),quietEnd:time(p.quietEnd,old.quietEnd||'08:00'),lastActiveAt:old.lastActiveAt||Date.now()
  };
}
function ledger(p,old={}){
  return {
    id:old.id||id(),amountCents:integer(p.amountCents,1,100000000000),type:enumOf(p.type,['expense','income']),category:text(p.category,100),merchant:text(p.merchant,300),date:date(p.date),note:text(p.note,2000)
  };
}
function momentPeople(s,v){
  if(!Array.isArray(v)||v.length>200)fail('可见范围无效');
  return [...new Set(v.map(x=>role(s,x).id))];
}
function visibility(s,v){
  if(v===undefined||v==='all')return 'all';
  if(obj(v)&&Object.hasOwn(v,'exclude')&&Object.keys(v).length===1)return {exclude:momentPeople(s,v.exclude)};
  return momentPeople(s,v);
}
function message(s,r,sender,content,type='text',extra={}){
  const m={
    id:id(),roleId:r.id,sender,type,content,createdAt:Date.now(),status:'sent',...extra
  };
  if(m.sender==='assistant'&&m.type==='text')m.content=require('./engine/modules/voice.cjs').displayText(m.content,{source:m.type});
  s.messages.push(m);
  r.lastActiveAt=Date.now();
  r.hidden=false;
  return m;
}
const actionGroups=[
  require('./state/profiles.cjs').create({
    archiveStatus,bool,checkEditFields,checkWechatId,enumOf,fail,find,id,integer,isDeepStrictEqual,obj,personaReferences,provider,
    saveProfile,saveRolePersona,applyPersona,detachPersona,assertPersonaFree,statusDescription,statusLifetimeMs,statusPresets,text,
  }),
  require('./state/friends.cjs').create({
    checkWechatId,detachMessages,fail,find,id,image,obj,role,saveRole,applyPersona,detachPersona,assertPersonaFree,text,
  }),
  require('./state/messages.cjs').create({
    bool,chatAllowed,cleanChatCopy,detachMessages,enumOf,fail,find,formatPatSuffix,forwardEntries,
    hasExpiredMedia,id,image,mediaMeta,message,quoteSnapshot,role,selectedRecords,text,
  }),
  require('./state/moments.cjs').create({
    fail,find,id,images,momentInteractionAllowed,momentPeople,selectedRecords,text,visibility,
  }),
  require('./state/wallet.cjs').create({
    fail,find,text,
  }),
  require('./state/ledger.cjs').create({
    fail,find,ledger,text,
  }),
  require('./state/favorites.cjs').create({
    Stickers,addRoleStickers,bool,emojiRecents,emojiToken,fail,find,id,image,images,obj,role,
    selectedRecords,stickerImageKey,text,
  }),
  require('./state/worldbooks.cjs').create({
    checkEditFields,fail,find,id,obj,role,text,
  }),
];
function apply(s,type,p,now=Date.now()){
  defaults(s);
  s.stickers??=[];
  s.emojiRecents??=[];
  if(!obj(p))fail('操作数据须为对象');
  if(type==='wallet.handle'&&!s[baselineKey])limitBaseline(s,metadataBytes(s));
  if(!actionGroups.some(applyGroup=>applyGroup(s,type,p,now)))fail('未知操作',400,'UNKNOWN_ACTION');
  if(type.startsWith('rolePersona.')||type==='role.save'||type==='role.delete'||type.startsWith('worldbook.'))Worldbook.refreshBindings(s,now);
  if(s.rolePersonas.length<=100)delete s.personaMigration;
  else if(s.personaMigration)s.personaMigration.overflow=s.rolePersonas.length-100;
  if(type==='role.save'||type==='role.delete'||type==='conversation.mute'){
    const roles=new Map(s.roles.map(r=>[r.id,r]));
    for(const post of s.moments)if(post.pendingMentions){
      post.pendingMentions=post.pendingMentions.filter(id=>{
        const r=roles.get(id);
        return r&&!r.deleted&&!r.muted&&require('../public/moment-visibility.js').forRole(post,r);
      });
      if(!post.pendingMentions.length)delete post.pendingMentions;
    }
  }
  notifications(s);
  limit(s);
  return s;
}
// Backups are rebuilt field by field. Unknown properties (including secrets and SQL) never enter state.
function validateBackup(input,current,options){
  return rebuildBackup(input,current,options).next().value;
}
async function validateStagedBackup(input,current,stage,signal){
  const steps=rebuildBackup(input,current,{restore:true,consume:true,stage});
  try{
    for(;;){
      require('../public/network-request.js').checkAbort(signal);
      const step=steps.next();
      if(step.done)return step.value;
      await new Promise(resolve=>setImmediate(resolve));
    }
  }finally{steps.return();}
}
function* rebuildBackup(input,current,{restore=false,consume=false,stage}={}){
  if(!obj(input)||input.format!=='pipi-phone'||input.version!==1||!obj(input.state))fail('备份格式或版本无效');
  // Version 0 predates the one-time retention change, including first phone snapshots.
  const version=input.dataVersion===undefined?0:input.dataVersion;
  if(!Number.isSafeInteger(version)||version<0||version>1)fail('备份数据版本不受支持');
  if(input.appVersion!==undefined&&(typeof input.appVersion!=='string'||!/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(input.appVersion)))fail('备份应用版本无效');
  let a=input.state;const s=initial();
  if(restore&&metadataBytes(a)>MAX_RESTORE_BYTES)fail('备份附加资料超过 128 MB',413,'LIMIT');
  s.emojiRecents=emojiRecents(a.emojiRecents);
  const source=a.messages?.[Symbol.for('pipi.restoreMessages')];
  if(source&&!stage)throw new Error('分批恢复需要临时消息索引');
  const arrays=['roles','messages','memories','moments','ledger','favorites'];
  if(a.stickers!==undefined&&(!Array.isArray(a.stickers)||!a.stickers.every(obj)))fail('收藏表情备份格式无效');
  for(const k of arrays){
    if(!Array.isArray(a[k]))fail(`备份缺少 ${k}`);
    if(!a[k].every(obj))fail(`备份 ${k} 含有无效记录`);
  }
  if(!obj(a.profile)||!obj(a.wallet)||!obj(a.settings))fail('备份结构不完整');
  a=restoreBackupCompatibility(a);
  s.revision=current.revision;
  s.profile=saveProfile(a.profile,s.profile);
  s.profile.status=savedStatus(a.profile.status);
  s.statusHistory=[];
  s.roles=[];
  s.messages=[];
  s.memories=[];
  s.moments=[];
  s.ledger=[];
  s.favorites=[];
  const seen=new Set();
  function validId(x,history=false){
    x=text(x,100);
    if(!x||['__proto__','constructor','prototype'].includes(x)||!history&&stage?.has(x))fail('备份中记录标识缺失或重复');
    if(seen.has(x))fail('备份中记录标识缺失或重复');
    if(!stage||!history)seen.add(x);
    return x;
  }
  s.voiceWarehouse=require('./engine/voice-warehouse.cjs').restore(a.voiceWarehouse,validId);
  if(a.statusHistory!==undefined){
    if(!Array.isArray(a.statusHistory)||!a.statusHistory.every(obj))fail('状态历史格式无效');
    for(const item of a.statusHistory){
      const status=savedStatus(item),endedAt=timestamp(item.endedAt);
      if(endedAt<status.startedAt||endedAt>status.expiresAt)fail('状态结束时间无效');
      s.statusHistory.push({id:validId(item.id),...status,endedAt});
    }
    if(s.profile.status&&s.statusHistory.some(item=>item.startedAt===s.profile.status.startedAt))fail('当前状态不能同时出现在历史中');
  }
  for(const sticker of a.stickers||[]){
    s.stickers.push({id:validId(sticker.id),image:image(sticker.image,false),createdAt:timestamp(sticker.createdAt),...(sticker.name===undefined?{}:{name:text(sticker.name,100).trim()})});
  }
  for(const key of ['personaFolders','rolePersonas'])if(a[key]!==undefined&&(!Array.isArray(a[key])||!a[key].every(obj)))fail('好友人设备份格式无效');
  // Resolve old references before saveRole and saveRolePersona discard legacy keys.
  a={...a,roles:a.roles.map(r=>({...r})),rolePersonas:(a.rolePersonas||[]).map(c=>({...c}))};
  if(a.roles.length>200)fail('好友已达数量上限',413,'LIMIT');
  // A legacy migration could already have created 200 cards on top of a
  // full warehouse. Reopening a shared card can add up to 199 more copies.
  const overflow=a.rolePersonas.length-100;
  const migratedLimit=300+countLimits.roles[0]-1;
  if(overflow>0&&(a.rolePersonas.length>migratedLimit||a.personaMigration?.overflow!==overflow))fail('好友人设已达数量上限',413,'LIMIT');
  normalizePersonas(a);
  if(a.rolePersonas.length>migratedLimit)fail('旧人设迁移超过安全上限',413,'LIMIT');
  if(a.rolePersonas.length>100)s.personaMigration={overflow:a.rolePersonas.length-100};
  for(const folder of a.personaFolders||[]){
    const name=text(folder.name,40).trim();
    if(!name||s.personaFolders.some(item=>item.name===name))fail('文件夹名称为空或重复');
    s.personaFolders.push({id:validId(folder.id),name});
  }
  for(const item of a.rolePersonas||[])s.rolePersonas.push({...saveRolePersona(s,item,{},true),id:validId(item.id),createdAt:timestamp(item.createdAt)});
  const archived=a.pipiCompatibility?.retiredDialogs;
  if(archived!==undefined){
    const ids=new Set(a.roles.map(role=>role.id));
    if(!obj(archived)||Object.keys(archived).some(id=>!ids.has(id)))fail('旧对话示例备份缺少对应好友');
  }
  for(const r of a.roles){
    if(!obj(r))fail('角色数据无效');
    const id=validId(r.id);
    const hasArchive=archived&&Object.hasOwn(archived,id);
    if(hasArchive&&r.sampleDialogs!==undefined)fail('旧对话示例备份重复');
    const retired=legacyDialogs(hasArchive?archived[r.id]:r.sampleDialogs);
    s.roles.push({
      ...(retired.length?{sampleDialogs:retired}:{}),
      ...(r.retiredPersonaFields!==undefined?{retiredPersonaFields:restoredPersonaFields(r.retiredPersonaFields)}:{}),
      ...(r.greeting!==undefined?{greeting:text(r.greeting,4000)}:{}),
      ...(r.personaModel!==undefined&&bool(r.personaModel)&&r.rolePersonaId?{personaModel:true}:{}),
      ...saveRole(s,{...r,modelId:'',outreachEnabled:r.outreachEnabled??true,momentsAutoEnabled:r.momentsAutoEnabled??true}),id,personaRevision:integer(r.personaRevision??0,0,Number.MAX_SAFE_INTEGER),unread:integer(r.unread,0,100000),lastActiveAt:timestamp(r.lastActiveAt)
    });
  }
  if(a.worldbooks!==undefined){
    if(!Array.isArray(a.worldbooks)||!a.worldbooks.every(obj))fail('世界书备份格式无效');
    if(a.worldbooks.length>Worldbook.MAX_BOOKS)fail('世界书已达数量上限',413,'LIMIT');
    for(const wb of a.worldbooks){
      const restored=Worldbook.normalizeBook(s,wb,{},{id,now:Date.now(),preserveId:validId(wb.id),preserveIds:true,allowRoleDrop:true});
      if(wb.createdAt!==undefined)restored.createdAt=timestamp(wb.createdAt);
      if(wb.updatedAt!==undefined)restored.updatedAt=timestamp(wb.updatedAt);
      s.worldbooks.push(restored);
    }
  }
  const quoted=[],messageLookup=stage||new Map();
  if(stage)Object.defineProperty(s.messages,Symbol.for('pipi.stagedMessages'),{value:stage});
  let processed=0;
  for(let m of source?source():a.messages){
    if(!obj(m))fail('备份 messages 含有无效记录');
    if(stage){if(++processed%1024===0)yield;stage.prepare?.(m);}
    m=restoreBackupMessage(m);
    if(!obj(m))fail('消息数据无效');
    role(s,m.roleId);
    const type=enumOf(m.type,['text','image','voice','forward','transfer','redpacket']);
    const expired=expiredMedia(m.meta,type,{content:m.content});
    const n={
      id:validId(m.id,true),roleId:m.roleId,sender:enumOf(m.sender,['user','assistant','system']),type,content:type==='image'?image(m.content,expired?.kind==='image'):text(m.content,100000),createdAt:timestamp(m.createdAt),status:enumOf(m.status,['sent','error','pending','demo'])
    };
    if(n.status==='pending'){
      n.status='error';
      n.error='恢复的待发送消息，请重试';
    }
    if(n.status==='error'&&n.sender==='user')n.failureId=n.id;
    if(m.replyStopped===true&&n.status==='sent'&&n.sender==='user'&&['text','image','voice','forward'].includes(type)){
      n.replyStopped=true;n.failureId=n.id;
    }
    if(m.error)n.error=text(m.error,1000);
    if(m.meta!==undefined){
      if(!obj(m.meta))fail('消息元数据格式错误');
      n.meta=expired?{expired}:{};
      if(type==='text'&&n.sender==='assistant'&&m.meta.replyClassified===true)n.meta.replyClassified=true;
      if(/^[a-f0-9]{64}$/.test(m.meta.copySource))n.meta.copySource=m.meta.copySource;
      const from=m.meta.forwardedFromRole;
      if((type==='text'||type==='voice')&&(from===true||typeof from==='string'&&from&&from!==n.roleId))n.meta.forwardedFromRole=true;
      if(m.meta.amountCents!==undefined)n.meta.amountCents=integer(m.meta.amountCents,1,100000000);
      if(type==='voice'&&n.sender==='assistant'&&!expired&&m.meta.voiceUnread===true)n.meta.voiceUnread=true;
      Object.assign(n.meta,voiceMeta(m.meta,{expired:expired?.kind==='voice'}));
      if(m.meta.image!==undefined)n.meta.image=image(m.meta.image);
      Object.assign(n.meta,imageVariants(m.meta,type==='image'||type==='text'&&Boolean(n.meta.image)||expired?.kind==='image',{stored:true}));
      if(m.meta.transactionId!==undefined)n.meta.transactionId=text(m.meta.transactionId,100);
      if(m.meta.note!==undefined)n.meta.note=text(m.meta.note,200);
      if(m.meta.transcriptSource!==undefined)n.meta.transcriptSource=enumOf(m.meta.transcriptSource,['demo','provider']);
      if(m.meta.entries!==undefined)n.meta.entries=forwardEntries(m.meta.entries);
      if(m.meta.caption!==undefined)n.meta.caption=text(m.meta.caption,60000);
      if(m.meta.stickerId!==undefined)n.meta.stickerId=text(m.meta.stickerId,100);
      if(m.meta.stickerSemantic!==undefined)n.meta.stickerSemantic=stickerSemantic(m.meta.stickerSemantic);
      const sticker=redpacketSticker(m.meta.stickerImage,type);
      if(sticker){
        if(!n.meta.transactionId)fail('红包表情缺少对应交易');
        n.meta.stickerImage=sticker;
      }
      if(n.sender==='system'&&type==='text'&&['all','partial'].includes(m.meta.photoFailed))n.meta.photoFailed=m.meta.photoFailed;
      if(n.sender==='system'&&type==='text'&&m.meta.reminderFailed===true)n.meta.reminderFailed=true;
      if(m.meta.kind!==undefined){
        n.meta.kind=enumOf(m.meta.kind,['pat','recalled','payment-receipt','payment-notice','truncated']);
        if(n.sender!=='system'||type!=='text'||n.status!=='sent')fail('系统事件消息格式无效');
        if(n.meta.kind==='pat'){
          if(m.meta.patText!==undefined)n.meta.patText=text(m.meta.patText,100);
          n.meta.author=enumOf(m.meta.author,['me',n.roleId]);
          n.meta.target=enumOf(m.meta.target,['self','contact']);
          if(n.meta.author!=='me'&&n.meta.target!=='self')fail('好友拍一拍的对象无效');
        }else if(n.meta.kind==='payment-receipt'||n.meta.kind==='payment-notice'){
          if(!n.meta.transactionId||n.meta.amountCents===undefined)fail('款项回执缺少交易信息');
          n.meta.paymentType=enumOf(m.meta.paymentType,['redpacket','transfer']);
          n.meta.actor=enumOf(m.meta.actor,n.meta.kind==='payment-receipt'?['user']:['user','assistant','system']);
          n.meta.action=enumOf(m.meta.action,n.meta.kind==='payment-receipt'?['receive']:['receive','return','expire']);
        }else if(n.meta.kind==='recalled'){
          if(m.meta.author!==undefined)n.meta.author=enumOf(m.meta.author,['me',n.roleId]);
          n.meta.recalledType=enumOf(m.meta.recalledType,['text','image','voice','forward','pat']);
          n.meta.recalledAt=timestamp(m.meta.recalledAt);
          if(m.meta.recalledText!==undefined){
            if(n.meta.recalledType!=='text'||n.meta.author&&n.meta.author!=='me')fail('只有用户文字撤回可以保留再编辑正文');
            n.meta.recalledText=text(m.meta.recalledText,100000);
          }
        }
      }
    }
    if(type==='voice'&&(!n.meta?.audio&&expired?.kind!=='voice'||n.meta.durationMs===undefined))fail('语音消息缺少音频');
    if(type==='forward'&&!n.meta?.entries)fail('合并转发缺少消息');
    if(stage){stage.add(n,m.meta?.quote);continue;}
    if(m.meta?.quote!==undefined)quoted.push([n,m.meta.quote]);
    if(consume)a.messages[s.messages.length]=null;
    s.messages.push(n);
  }
  if(!stage&&(quoted.length||a.favorites.some(f=>f.messageId)))for(const row of s.messages)messageLookup.set(row.id,row);
  for(const [n,q] of stage?stage.quotes():quoted){
    if(stage&&++processed%1024===0)yield;
    const snapshot=quoteSnapshot(q);
    if(q.messageId!==undefined){
      const target=messageLookup.get(text(q.messageId,100));
      if(!target)fail('引用消息不存在',404,'NOT_FOUND');
      if(target.roleId!==n.roleId||target.id===n.id||target.meta?.kind==='recalled')fail('引用消息不属于当前会话或已撤回');
      snapshot.messageId=target.id;
    }
    n.meta={...(n.meta||{}),quote:snapshot};
  }
  for(const m of a.memories){
    role(s,m.roleId);
    s.memories.push({
      id:validId(m.id),roleId:m.roleId,content:text(m.content,12000),createdAt:timestamp(m.createdAt)
    });
  }
  for(const m of a.moments){
    if(m.authorId!=='me')role(s,m.authorId);
    // Creation is governed by the aggregate state byte limit. Old posts with
    // more than 2,000 replies must still survive a full restore.
    if(!Array.isArray(m.likes)||!Array.isArray(m.comments)||!m.comments.every(obj))fail('动态互动数据无效');
    const likes=[...new Set(m.likes.map(x=>x==='me'?'me':role(s,x).id))];
    const comments=m.comments.map(c=>({
      id:validId(c.id),authorId:c.authorId==='me'?'me':role(s,c.authorId).id,content:text(c.content,2000),createdAt:timestamp(c.createdAt)
    }));
    const byCommentId=new Map(comments.map(comment=>[comment.id,comment]));
    for(let i=0;i<m.comments.length;i++){
      const original=m.comments[i],comment=comments[i];
      if(original.replyTo!==undefined){
        const target=byCommentId.get(text(original.replyTo,100));
        if(!target)fail('被回复评论不存在',404,'NOT_FOUND');
        if(target.id===comment.id)fail('评论不能回复自身');
        if(original.replyToAuthorId!==undefined&&original.replyToAuthorId!==target.authorId)fail('被回复作者与原评论不符');
        comment.replyTo=target.id;
        comment.replyToAuthorId=target.authorId;
      }else if(original.replyToAuthorId!==undefined)fail('缺少被回复评论');
    }
    const photos=images(m.images,m.image),location=text(m.location,200);
    if(/[\r\n\u0000-\u001f]/u.test(location))fail('位置只能是单行文字');
    if(m.mentions!==undefined&&(!Array.isArray(m.mentions)||m.mentions.length>200))fail('提醒对象格式无效');
    const mentions=[...new Set((m.mentions||[]).map(key=>key==='me'?'me':role(s,key).id))];
    const pendingMentions=m.authorId==='me'&&Array.isArray(m.pendingMentions)?mentions.filter(key=>m.pendingMentions.includes(key)):[];
    s.moments.push({...(pendingMentions.length?{pendingMentions}:{}),id:validId(m.id),authorId:m.authorId,content:text(m.content,10000),image:photos[0]||'',images:photos,location,mentions,visibility:visibility(s,m.visibility),likes,comments,createdAt:timestamp(m.createdAt)});
  }
  for(const l of a.ledger)s.ledger.push({
    ...ledger(l),id:validId(l.id)
  });
  s.wallet={
    balanceCents:integer(a.wallet.balanceCents,0,Number.MAX_SAFE_INTEGER),roleBalances:{},transactions:[],credits:[],initializedRoles:{}
  };
  if(!obj(a.wallet.roleBalances)||!Array.isArray(a.wallet.transactions)||!a.wallet.transactions.every(obj))fail('钱包备份格式错误');
  for(const [k,v]of Object.entries(a.wallet.roleBalances)){
    if(k==='__proto__'||k==='constructor'||k==='prototype')fail('钱包角色标识无效');
    role(s,k);
    s.wallet.roleBalances[k]=integer(v,0,Number.MAX_SAFE_INTEGER);
  }
  const requests=new Set();
  for(const t of a.wallet.transactions){
    const roleId=text(t.roleId,100),roleDeleted=bool(t.roleDeleted,false),status=enumOf(t.status,['pending','received','returned'],'received');
    const roleName=text(t.roleName,100);
    if(roleDeleted){
      if(!roleId||!roleName.trim()||status==='pending'||s.roles.some(row=>row.id===roleId))fail('已删除好友的交易记录无效');
    }else role(s,roleId);
    const req=text(t.requestId,100);
    if(req&&requests.has(req))fail('转账防重标识重复');
    if(req)requests.add(req);
    const type=enumOf(t.type,['transfer','redpacket']),sticker=redpacketSticker(t.stickerImage,type);
    s.wallet.transactions.push({
      id:validId(t.id),roleId,type,amountCents:integer(t.amountCents,1,100000000),direction:enumOf(t.direction,['out','in']),status,createdAt:timestamp(t.createdAt),
      ...(t.updatedAt===undefined?{}:{updatedAt:timestamp(t.updatedAt)}),...(status==='returned'?{returnedAt:timestamp(t.returnedAt??t.updatedAt??t.createdAt)}:{}),
      ...(t.receiptMessageId===undefined?{}:{receiptMessageId:text(t.receiptMessageId,100)}),
      ...(roleDeleted?{roleName,roleDeleted:true}:{}),note:text(t.note,200),...(sticker?{stickerImage:sticker}:{}),...(req?{
        requestId:req
      }:{})
    });
  }
  for(const f of a.favorites){
    const source=f.messageId?messageLookup.get(f.messageId):null;
    if(f.messageId&&!source)fail('收藏引用消息不存在',404,'NOT_FOUND');
    const type=enumOf(f.type,['text','image','voice','forward','note','transfer','redpacket']);
    let meta=f.meta===undefined?undefined:mediaMeta(f.meta,type);
    if(type==='note'){
      if(f.messageId||!obj(f.meta)||!Array.isArray(f.meta.todos)||f.meta.todos.length>100||!f.meta.todos.every(obj))fail('笔记备份格式无效');
      const todoIds=new Set();
      meta={images:images(f.meta.images),todos:f.meta.todos.map(todo=>{
        const key=text(todo.id,100),value=text(todo.text,1000).trim();
        if(!key||todoIds.has(key)||!value)fail('笔记待办标识重复或文字为空');
        todoIds.add(key);return {id:key,text:value,done:bool(todo.done)};
      })};
      if(!text(f.content,100000).trim()&&!meta.images.length&&!meta.todos.length)fail('笔记不能为空');
    }
    if(type==='forward'&&!meta?.entries)fail('合并转发收藏缺少消息');
    s.favorites.push({
      ...(meta?{meta}:{}),id:validId(f.id),...(source||f.roleId?{roleId:source?.roleId||text(f.roleId,100)}:{}),...(f.messageId?{
        messageId:text(f.messageId,100)
      }:{}),content:type==='image'?image(f.content,false):text(f.content,100000),type,createdAt:timestamp(f.createdAt),...(f.updatedAt===undefined?{}:{updatedAt:timestamp(f.updatedAt)})
    });
  }
  s.settings=structuredClone(current.settings);
  if(a.settings.preset!==undefined){
    if(!obj(a.settings.preset))fail('备份预设服务格式错误');
    const p=a.settings.preset;
    s.settings.preset={
      label:text(p.label,100),baseUrl:provider({
        baseUrl:p.baseUrl
      }).baseUrl,model:text(p.model,200)
    };
  }
  if(a.settings.providers!==undefined){
    if(!obj(a.settings.providers))fail('备份服务配置格式错误');
    for(const k of ['chat','vision','tts','stt'])if(a.settings.providers[k]!==undefined){
      const p=a.settings.providers[k];
      if(!obj(p))fail('备份能力配置格式错误');
      s.settings.providers[k]=provider({
        mode:p.mode,baseUrl:p.baseUrl,model:p.model,voice:p.voice
      },{
        key:current.settings.providers[k].key
      });
    }
  }
  for(const k of ['chat','vision','tts','stt']){
    const before=current.settings.providers[k],after=s.settings.providers[k];
    const oldUrl=before.mode==='preset'?current.settings.preset.baseUrl:before.baseUrl;
    const newUrl=after.mode==='preset'?s.settings.preset.baseUrl:after.baseUrl;
    if(oldUrl!==newUrl)after.key='';
  }
  s.settings.mediaRetentionDays=version===0?'forever':enumOf(a.settings.mediaRetentionDays,[7,30,90,'forever'],'forever');
  s.settings.worldbook=a.settings.worldbook===undefined?Worldbook.defaultSettings():Worldbook.normalizeSettings(a.settings.worldbook);
  s.settings.momentsAuto=bool(a.settings.momentsAuto,false);
  s.settings.momentsMinutes=a.settings.momentsMinutes===undefined?360:integer(a.settings.momentsMinutes,30,10080);
  s.settings.momentsLastAttemptAt=a.settings.momentsLastAttemptAt===undefined?Date.now():timestamp(a.settings.momentsLastAttemptAt);
  require('./engine/state.cjs').restore(s,a,current,validId);
  // Preserve the grouping of already migrated counters even after the
  // underlying detail has expired. Copy only known flags onto validated rows.
  if(a.engine?.usageTotals?.groupedByModel===true){
    s.engine.usageTotals.groupedByModel=true;
    s.engine.usageTotals.models.forEach((row,i)=>{
      if(a.engine.usageTotals.models[i].legacy===true)row.legacy=true;
    });
  }
  const Usage=require('./engine/usage.cjs');
  Usage.prepare(s);
  Usage.retain(s.engine,Date.now());
  for(const item of s.rolePersonas){
    if(item.modelId&&!hasPersonaModel(s,item.modelId,{allowDisabled:true}))item.modelId='';
    if(item.worldbookIds)item.worldbookIds=item.worldbookIds.filter(id=>s.worldbooks.some(book=>book.id===id));
  }
  for(const r of s.roles)if(r.personaModel&&!hasPersonaModel(s,r.modelId,{allowDisabled:true})){delete r.personaModel;r.modelId='';}
  Stickers.validateBackup(s,a.stickerSemantics);
  s.momentNotifications=[];
  if(a.momentNotifications!==undefined){
    if(!Array.isArray(a.momentNotifications)||!a.momentNotifications.every(obj))fail('朋友圈通知格式无效');
    const notificationIds=new Set();
    for(const n of a.momentNotifications){
      const key=text(n.id,100);
      if(notificationIds.has(key))fail('朋友圈通知重复');
      notificationIds.add(key);
      s.momentNotifications.push({id:key,createdAt:timestamp(n.createdAt),read:bool(n.read)});
    }
  }
  defaults(s);
  if(a.momentNotifications?.some(n=>!s.momentNotifications.some(saved=>saved.id===n.id)))fail('朋友圈通知没有对应互动');
  limit(s,undefined,{restore});
  return s;
}
module.exports={
  validateStagedBackup,
  rolePrompt,
  MAX_RESTORE_BYTES,stickerSemantic,stickerImageKey,redactCopies,copyTag,notifications,addRoleStickers,id,fail,obj,text,formatPatSuffix,integer,bool,enumOf,image,redpacketSticker,audio,parseAudioData,date,find,role,initial,publicState,publicEngine,publicMessages,backupState,backupMessageJson,apply,limit,limitBaseline,imageVariants,message,validateBackup,ledger,quote,defaults,chatAllowed,momentAllowed
};
