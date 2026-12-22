// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../../../public/network-request.js');
const logger=require('../../log.cjs').forModule('engine/modules/voice');

const VOICE_TAGS=[
  '[笑]','[轻笑]','[咯咯笑]','[哭声]','[抽泣]','[呜咽]','[呻吟]','[哀号]','[叹气]',
  '[惊呼]','[吸气]','[呼气]','[喘息]','[耳语]','[喊叫]','[惨叫]','[唱歌]','[哼歌]',
  '[结巴]','[停顿]','[清嗓]','[咳嗽]','[吸鼻子]','[咂嘴]','[啧嘴]','[打哈欠]',
  '[打喷嚏]','[打嗝]','[打饱嗝]','[吞咽]','[干呕]','[闷哼]','[冷笑]','[哼鼻子]'
];

const VOICE_TAG_RE=new RegExp(VOICE_TAGS.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'g');
const LEGACY_VOICE_PREFIX_RE=/(?:[^\S\r\n]*【语音】)+[ \t]*/g;
const MEDIA_MARKER_RE=/^(?:\s*(?:[\[【(（]\s*(?:语音|照片|图片|表情包|表情|发来语音|发来\s*\d*\s*张照片|引用消息)\s*[\]】)）]))+[ \t]*/u;
const TRAILING_MEDIA_MARKER_RE=/[ \t]*(?:[\[【(（]\s*(?:语音|照片|图片|表情包|表情|自拍)\s*[\]】)）])+$/u;
const MAX_TTS_LENGTH=1000;
const COMPAT_SPEECH_LIMIT=8000;

// The usage callback is unique to each runtime and shared with its HTTP routes.
// A recording outlives a canceled generation when the user appends a message.
const recordingTasks=new WeakMap();
function cancelRecordings(onUsage,matches=()=>true){
  const tasks=recordingTasks.get(onUsage);
  if(!tasks)return;
  for(const [id,job] of tasks)if(matches(job)){
    tasks.delete(id);
    job.controller.abort();
  }
}

function listenRecording(job,signal){
  job.listeners++;
  if(!signal)return job.promise;
  return new Promise((resolve,reject)=>{
    const abort=()=>{
      if(--job.listeners===0)job.controller.abort();
      reject(signal.reason);
    };
    signal.addEventListener('abort',abort,{once:true});
    job.promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
  });
}
function transcribeRecording(state,message,{mutate,onUsage,dataDir,demoModel,onStart,onTranscript,signal:listener}){
  checkAbort(listener);
  const S=require('../../state.cjs');
  const owner=onUsage||mutate;
  let tasks=recordingTasks.get(owner);
  if(!tasks)recordingTasks.set(owner,tasks=new Map());
  const {id,roleId,createdAt,sender}=message,audio=message.meta.audio;
  const same=m=>m?.roleId===roleId&&m.createdAt===createdAt&&m.sender===sender&&m.meta?.audio===audio;
  const old=tasks.get(id);
  // Settings changes apply to the next recording. Finish this one only once.
  if(old&&!old.controller.signal.aborted&&same(old))return listenRecording(old,listener);
  const release=onStart?.();
  if(old)old.controller.abort();
  const controller=new AbortController(),{signal}=controller;
  const job={id,roleId,createdAt,sender,meta:{audio},controller,listeners:0};
  const pending=sender==='user'&&message.status==='pending';
  const writable=m=>same(m)&&m.type==='voice'&&!m.meta.expired&&!m.meta.transcript?.trim()&&!require('../summary-history.cjs').isRecalled(m);
  tasks.set(id,job);
  job.promise=(async()=>{
    const result=await require('../../providers.cjs').understandVoice(state,audio,{signal,onUsage,dataDir});
    checkAbort(signal);
    const transcript=result.text.trim();
    if(!transcript)S.fail('语音未识别出文字，请重试',502,'PROVIDER_RESPONSE');
    mutate(latest=>{
      S.chatAllowed(S.role(latest,roleId));
      const current=latest.messages.find(m=>m.id===id);
      if(!writable(current))S.fail('语音消息已更改，请重试',409,'CONFLICT');
      Object.assign(current.meta,{transcript,contentEmotion:result.contentEmotion,voiceEmotion:result.voiceEmotion,transcriptSource:demoModel?'demo':'provider'});
      if(sender==='user'&&current.status==='pending')current.content=transcript;
    },{messages:{ids:[id],append:true}});
    // The route and chat worker can share this recording job. Notify once,
    // after durable transcript assignment and before any waiter resumes.
    if(pending)onTranscript?.(roleId,id);
    return transcript;
  })().catch(error=>{
    if(signal.aborted)S.fail('语音识别已取消',409,'CONFLICT');
    // Record the failure even when the original generation has stepped aside.
    // Otherwise the next pending-message scan silently submits the audio again.
    if(pending)mutate(latest=>{
      const current=latest.messages.find(m=>m.id===id);
      if(current?.status!=='pending'||!writable(current))return;
      current.status='error';current.failureId=S.id();
      current.error=require('../../providers.cjs').formatDiagnostic(error);
    },{messages:{ids:[id],append:true}});
    throw error;
  }).finally(()=>{
    if(tasks.get(id)===job)tasks.delete(id);
    release?.();
  });
  return listenRecording(job,listener);
}

function assertSpeechLength(text,model){
  if(text.length<=600)return;
  const c=typeof model==='function'?model():model;
  if(c?.sourceTemplate==='qwen')require('../../state.cjs').fail('Qwen 单次朗读最多600字',422,'VOICE_TEXT_LIMIT');
  if(text.length<=COMPAT_SPEECH_LIMIT)return;
  if(c&&(require('../../provider-native.cjs').isBreezeProtocol(c)||['minimax','qwen'].includes(c.sourceTemplate)))return;
  require('../../state.cjs').fail('当前语音服务单次最多朗读 '+COMPAT_SPEECH_LIMIT+' 个字符，请缩短文字后再试',422,'VOICE_TEXT_LIMIT');
}

const ACTION_DESCRIPTIONS=new Set([
  ...VOICE_TAGS.map(t=>t.slice(1,-1)),
  '笑了笑','笑了一下','笑出声','轻笑一声','轻轻笑','轻轻地笑','咯咯地笑','叹了口气','叹了一口气','轻叹',
  '吸了吸鼻子','打了个哈欠','打了一个哈欠','清了清嗓子','咳了一声','哼了一声','低声','小声说','哭','哭泣',
  '看着手机','看着屏幕','拿起手机','低头看手机','点头','摇头','眨眼','轻轻抱住你','拱手','微笑','挥手','皱眉'
]);

function stripVoiceTags(text){
  if(typeof text!=='string')return String(text??'');
  return text.replace(VOICE_TAG_RE,'').replace(LEGACY_VOICE_PREFIX_RE,'').replace(/\n?（以上是你发的一条语音）/g,'');
}

function stripControlTags(text){return text.replace(VOICE_TAG_RE,'');}

// Only known voice controls are hidden. Ordinary prose and actions stay intact.
function displayText(text,{source='text'}={}){
  const raw=miniControls(stripControlTags(String(text??'')),false);
  if(source==='voice')return stripVoiceTags(raw);
  if(!raw.includes('【语音】')&&!raw.includes('（以上是你发的一条语音）'))return raw;
  // Old transcripts can be embedded between ordinary lines. A button name
  // quoted within a sentence does not turn that sentence into a voice script.
  const lines=raw.replace(/\r?\n（以上是你发的一条语音）/g,'（以上是你发的一条语音）').split('\n');
  return lines.map((line,i)=>{
    const plain=line.trim();
    if(plain.startsWith('【语音】')||plain.endsWith('【语音】')||plain.endsWith('（以上是你发的一条语音）'))return stripVoiceTags(line);
    if(!plain&&lines[i+1]?.trimStart().startsWith('【语音】'))return '';
    return line;
  }).join('\n');
}

function stripMediaMarkers(text){
  if(typeof text!=='string')return String(text??'');
  const withoutStickers=require('../stickers.cjs').stripStickerTags(displayText(text));
  return withoutStickers.replace(MEDIA_MARKER_RE,'').replace(TRAILING_MEDIA_MARKER_RE,'');
}

function publicText(text,options){return displayText(require('../stickers.cjs').stripStickerTags(require('../response.cjs').withoutThoughtTags(text)),options).trim();}

const tones=[
  [/小声|轻声|耳语|温柔|低声|压低声音|whisper/i,'温柔'],
  [/叹气|叹了.{0,2}口气|难过|委屈|哽咽|抽泣|哭|sigh|crying/i,'难过'],
  [/生气|恼火|凶|愤怒/,'生气'],
  [/惊讶|一愣|惊呼/,'惊讶'],
  [/笑|开心|窃喜|laughs|chuckle/i,'开心']
];
function cueEmotion(text){
  for(const [,cue] of String(text).matchAll(/(?:[（(【［\[]|(?!(?<=\d)\*\d)\*)([^（）()【】［］\[\]*\n]{1,256})[）)】］\]*]/gu)){
    if(!isActionCue(cue)&&!breaths.has('('+cue+')'))continue;
    const tone=tones.find(([pattern])=>pattern.test(cue));
    if(tone)return tone[1];
  }
  return '';
}

function isActionCue(inner){
  // Keep ordinary asides, dates, mathematical expressions and unknown labels.
  if(/^\s*(?:动作|神态|旁白|心理活动|内心独白|心想|心声|语气|音量|舞台说明|音效)\s*[:：]/u.test(inner))return true;
  if(inner.length>256)return false;
  const key=inner.trim().replace(/[。.!！]+$/u,'').trimEnd();
  return ACTION_DESCRIPTIONS.has(key)||
    /^(?:动作|神态|旁白|舞台说明|语气|音量|音效|whisper(?:ing)?|sigh|laugh|chuckles|coughs?|sniffs?|gasps?|sobs?|yawns?|breathing|inhale|exhale|pause)$/iu.test(key)||
    /^(?:轻轻|微微|缓缓|慢慢|悄悄)?地?(?:摸(?:摸|了摸)?(?:你(?:的)?)?(?:头发?|脑袋|脸)|揉揉头|抱抱你|低头笑|低头轻笑|小声|轻声|耳语|温柔|开心|窃喜|笑|难过|委屈|哽咽|生气|恼火|凶|惊讶|一愣|大声|轻笑|叹气|低声)(?:地|的|着|一声|了一下)?(?:说|道|问|回答|说道|笑了笑)?(?:[，、。].*)?$/u.test(key)||
    /^(?:轻轻|微微|缓缓|默默|慢慢|悄悄)?(?:地)?(?:抬手|伸手|靠近|抱住你|摸了摸你的头|揉了揉你的头发|轻笑|叹气|叹了口气|笑着说|压低声音|看着你|低声说|点了点头|摇了摇头|眨了眨眼|挥了挥手|抬起头|低下头|勾起嘴角|拱手行礼|冷笑一声|轻笑出声|点头|摇头|挥手|眨眼|皱眉|微笑|拱手)(?:[，、。].*)?$/u.test(key);
}

function stripActionCues(text){
  if(!/[（(\[【［*]/u.test(text))return text;
  // Match balanced wrappers without recursively reparsing arbitrary chat text.
  // Only literal protocol tags survive here; never promote prose to a control.
  const pairs={'(':')','（':'）','[':']','【':'】','［':'］'},stack=[];
  let out='';
  for(const ch of text){
    if(pairs[ch]){stack.push({prefix:out,open:ch});out='';}
    else if(stack.length&&pairs[stack.at(-1).open]===ch){
      const {prefix,open}=stack.pop(),raw=open+out+ch;
      const control=open==='['&&VOICE_TAGS.includes(raw);
      out=prefix+(control||!isActionCue(out)?raw:'');
    }else out+=ch;
  }
  return (stack.map(({prefix,open})=>prefix+open).join('')+out)
    .replace(/(?<!\*)(?!(?<=\d)\*\d)\*([^*\n]+)\*(?!\*)/g,(match,inner)=>isActionCue(inner)?'':match);
}

const breaths=new Set(['(laughs)','(chuckle)','(sighs)','(breath)','(emm)','(crying)']);
const controlPattern=/<#[^<>\n]*>|[（(](?:laughs|chuckle|sighs|breath|emm|crying)[）)]/gi;
function miniControls(text,allow){
  if(!allow)return text.replace(controlPattern,'');
  // Evaluate adjacent controls together so removing one cannot create stacked pauses.
  const parts=text.split(new RegExp('('+controlPattern.source+')','gi'));
  let out=parts[0];
  for(let i=1;i<parts.length;){
    let end=i;
    while(end+2<parts.length&&!parts[end+1].trim())end+=2;
    const pause=end===i&&/^<#(?:0\.[3-9]\d?|1(?:\.\d{1,2})?|2(?:\.0{1,2})?)#>$/.test(parts[i])&&
      /[\p{L}\p{N}]/u.test(parts[i-1])&&/[\p{L}\p{N}]/u.test(parts[i+1]);
    for(;i<=end;i+=2)out+=(pause||breaths.has(parts[i])?parts[i]:'')+parts[i+1];
  }
  return out;
}

function voiceScript(raw){
  return stripActionCues(raw
    .replace(/(?:\x60{3}|~{3})[\s\S]*?(?:\x60{3}|~{3}|$)/gu,' ')
    .replace(LEGACY_VOICE_PREFIX_RE,'').replace(/\n?（以上是你发的一条语音）/g,'')).replace(MEDIA_MARKER_RE,'');
}

function stripStars(text){
  // A multiplication sign must not become the opening delimiter of a later action.
  return text.replace(/(?<!\d)\*|\*(?!\d)/g,'');
}

function stripUrls(t){
  return t.replace(/https?:\/\/[^\s<>()（）【】\[\]，。！？、；：…]+|(?<![\w@.-])(?:[a-z0-9-]+\.)+[a-z]{2,63}(?![\w-])(?::\d+)?(?:[/?#][^\s<>()（）【】\[\]，。！？、；：…]*)?/gi,'');
}

// Direct protocol requests may contain literal markup (e.g. Azure escapes it).
// Share the script and control filters without interpreting HTML a second time.
function synthesisText(text,{allowVoiceTags=false,model}={}){
  const raw=voiceScript(String(text??''));
  const script=allowVoiceTags?raw:stripControlTags(raw);
  const mini=require('../../provider-native.cjs').supportsMiniControls(model);
  const result=miniControls(stripStars(stripUrls(script.replace(/!?\[([^\[\]]+)\]\([^\n)]*\)/g,'$1'))),mini).trim();
  return /[\p{L}\p{N}]/u.test(miniControls(stripControlTags(result),false))?result:'';
}

function stripEmojiAndSymbols(text){
  let out='';
  for(const ch of text){
    const cp=ch.codePointAt(0);
    if(
      (cp>=0x1F000&&cp<=0x1FAFF)||
      (cp>=0x2600&&cp<=0x27BF)||
      (cp>=0x2300&&cp<=0x23FF)||
      (cp>=0xFE00&&cp<=0xFE0F)||
      (cp>=0xE0020&&cp<=0xE007F)||
      cp===0x200D||cp===0x20E3||
      [0x00A9,0x00AE,0x203C,0x2049,0x2122,0x2139,0x3030,0x303D,0x3297,0x3299].includes(cp)
    )continue;
    out+=ch;
  }
  return out.replace(/\p{Cc}|\p{Cf}/gu,ch=>ch==='\n'||ch==='\t'?ch:'');
}

function prepareSpeech(text,{model,allowVoiceTags=!model||require('../../provider-native.cjs').supportsVoiceTags(model),openingTagOnly=false}={}){
  const raw=String(text??''),limit=model?.sourceTemplate==='qwen'?600:MAX_TTS_LENGTH;
  const mini=require('../../provider-native.cjs').supportsMiniControls(model);
  let t=voiceScript(require('../stickers.cjs').stripStickerTags(raw));
  const displayText=miniControls(stripVoiceTags(t),false).trim();
  if(!allowVoiceTags)t=stripVoiceTags(t);
  // Only suppress known speech/HTML controls. A pair of comparisons is not a tag.
  t=t.replace(/<(script|style)(?:\s[^<>]*)?>[\s\S]*?(?:<\/\1\s*>|$)/gi,'')
    .replace(/<\/?(?:speak|voice|prosody|break|emphasis|say-as|phoneme|sub|audio|mark|lang|s|p|br|b|i|strong|em|u|span|div|a|code|pre|img|ul|ol|li|h[1-6])(?:\s+[\w:.-]+\s*=\s*(?:"[^"<>]*"|'[^'<>]*'|[\w.-]+))*\s*\/?>/gi,'');
  t=t.replace(/!?\[([^\[\]]+)\]\([^\n)]*\)/g,'$1');
  t=t.replace(/```[^\n`]*\n?([\s\S]*?)```/g,'$1');
  t=t.replace(/(\*\*|__|~~)([\s\S]+?)\1/g,'$2');
  t=stripUrls(t);
  t=t.replace(/(?:[oO]?\([\^╥〒ಥT；;´｀><＞＜・ω▽﹏益Дд◕♥♡°￣_\s]+\)[oO]?|[:;=8xX][-^']?[)DdpP(/\\]|[>＞][_.﹏＿-][<＜]|[TtQq][_.＿-][TtQq]|\^{2,}|[囧ಠಥ]{1,3})/g,'');
  t=t.replace(/(?<![A-Za-z0-9_])(?:QAQ|QwQ|QvQ|TwT|TAT)(?![A-Za-z0-9_])|[=＝]?[￣＾^][ω▽﹏益Дд][￣＾^][=＝]?/g,'');
  t=stripEmojiAndSymbols(t);
  t=t.replace(/^\s*(?:#{1,6}\s*|>\s*|[-+*]\s+|\d+[.)]\s+)/gm,'');
  t=miniControls(stripStars(t),mini).replace(/<#[\d.]+#>|[\x60_#]/g,token=>token.length===1?'':token).replace(/~{2,}/g,'').replace(/～/g,'~').replace(/。{3,}/g,'……');
  t=t.replace(/\s+/g,' ').trim();

  const ttsText=t.replace(VOICE_TAG_RE,(match,offset)=>allowVoiceTags&&(!openingTagOnly||offset===0)?match:'').replace(/\s+/g,' ').trim();
  return {
    displayText,
    ttsText:/[\p{L}\p{N}]/u.test(miniControls(stripVoiceTags(ttsText),false))?ttsText:'',
    tooLong:displayText.length>limit||ttsText.length>limit
  };
}

function cleanSpeechText(text,model){
  const target=typeof model==='function'?(String(text).search(controlPattern)>=0?model():null):model;
  return prepareSpeech(text,{allowVoiceTags:false,model:target}).ttsText;
}

function speechModel(state){
  try{
    const model=require('../models.cjs').resolve(state,'tts');
    return model.kind==='tts'?model:null;
  }catch(error){
    if(['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED'].includes(error.code))return null;
    throw error;
  }
}

function availability(state){
  const modelReady=Boolean(speechModel(state));
  return {modelReady,enabled:modelReady&&require('../registry.cjs').values(state,'voice').enabled};
}

function effectiveMode(state,role){return role.voiceMode&&role.voiceMode!=='global'?role.voiceMode:state.settings.modules?.voice?.defaultMode||'on';}

function friendEnabled(state,role){return effectiveMode(state,role)!=='off';}

function canSend(state,role,{outreach=false,now=Date.now}={}){
  if(outreach&&!require('./outreach.cjs').effectiveSettings(state,role.id,require('./schedule.cjs').currentState(state,role.id,typeof now==='function'?now():now)).voiceEnabled)return false;
  if(!friendEnabled(state,role)||!require('../registry.cjs').values(state,'voice').enabled)return false;
  const model=speechModel(state);
  if(!model)return false;
  const needsVoice=require('../../provider-native.cjs').requiresVoice(model);
  return !needsVoice||Boolean(resolveVoice(state,role,false)||model.voice?.trim());
}

function usesBreezeTags(state){
  const model=speechModel(state);
  return Boolean(model&&require('../../provider-native.cjs').supportsVoiceTags(model));
}

function resolveVoice(state,role,diagnose=true){
  const voice=role?.voiceId?.trim(),sourceId=role?.voiceSourceId?.trim();
  if(!voice||!sourceId)return voice||undefined;
  const ai=state.settings.ai;
  const active=ai?.models.find(m=>m.id===ai.assign.tts&&m.kind==='tts');
  if(active?.sourceId&&active.sourceId!==sourceId){
    if(diagnose)logger.warn('voice_source_mismatch_fallback');
    // Let the provider apply its own default (including OpenAI's alloy).
    return active.voice?.trim()||undefined;
  }
  return voice;
}

async function previewVoice(state,role,{text,emotion,signal,onUsage,dataDir,demoModel=false}={}){
  const prepared=prepareSpeech(text,{model:speechModel(state)});
  if(!prepared.displayText)require('../../state.cjs').fail('语音文字不能为空');
  if(prepared.tooLong||!prepared.ttsText)require('../../state.cjs').fail('请输入适合朗读的短句');
  return synthesizePrepared(state,role,prepared,{emotion,signal,onUsage,dataDir,demoModel});
}

async function synthesizePrepared(state,role,prepared,{emotion,signal,onUsage,dataDir,demoModel}){
  const audio=await require('../../providers.cjs').speak(state,prepared.ttsText,{signal,onUsage,voice:resolveVoice(state,role),emotion,dataDir,demoModel});
  checkAbort(signal);
  return {audio,displayText:prepared.displayText,durationMs:require('../../provider-native.cjs').estimateAudioDurationMs(audio,prepared.displayText,{dataDir})};
}

function asksForVoice(text){
  return /语音(?:说|回复|聊)|(?:发|来|用|听)(?:一?[条个段])?语音|(?:说|念|读)给我听/.test(text);
}
// The other person's refusal is final. Being busy is not: the character already
// knows what it is doing and decides for itself.
function allowReply(userText=''){
  const text=userText.replace(/\s+/g,'');
  if(/(?:不要|别|不用|不想|不方便|不能|不许|禁止|没法|不宜|听不了|(?<!别|要|能)不(?=发|听|用))(?:再|给我|给|我|发|听|用|说|讲话|声音|的|一?[条个段])*语音|只(?:能|想|要|用|发|看)*(?:文字|打字)|语音(?:先)?(?:别发|不要发|不方便听|听不了)/.test(text))return false;
  // Check the whole turn before interpreting a substring such as “读给我听” as a request.
  if(/(?:不要|别|不用|不许|无需|不必)(?:再|给我|帮我|继续|大声|出声)*(?:朗读|念|读)(?!书|大学|研究生)|(?:不要|别|不用)说给我听/.test(text))return false;
  return true;
}
function busy(state,role,now=Date.now){
  const current=require('./schedule.cjs').currentState(state,role.id,typeof now==='function'?now():now);
  return Boolean(current)&&(['glance','offline'].includes(current.phone)||/开会|会议中|上课|听课|忙碌|正忙/.test(current.activity));
}
function emotionalContext(text,userText){
  if(/https?:\/\/|```|\n\s*\||(?:^|\n)\s*(?:const|function|import|def|class)\s/.test(text))return false;
  return asksForVoice(userText)||/(?:哈哈|嘿嘿|太好了|真开心|好开心|想你了|好想你|抱抱|晚安|早安|别怕|不怕|别难过|辛苦了|我在(?:呢|这儿|这里)|陪着你|慢慢说|别着急|亲亲|喜欢你|爱你|摸摸|恭喜|替你高兴)/.test(text)||/(?:难过|委屈|害怕|心情不好|想哭|睡不着|失眠|好想你|想你了|撒娇)/.test(userText);
}

async function emotionalReply(state,role,{text,userText='',signal,onUsage,dataDir,demoModel=false,mutate,outreach=false,now}={}){
  if(effectiveMode(state,role)!=='emotional'||!canSend(state,role,{outreach,now})||!allowReply(userText))return null;
  // This older mode lets the program turn a written reply into speech, so the
  // program must also keep it out of meetings.
  if(!asksForVoice(userText.replace(/\s+/g,''))&&busy(state,role,now))return null;
  text=require('../response.cjs').withoutThoughtTags(text);
  // This came from an ordinary chat reply, not the send_voice tool. Its
  // bracketed actions are never instructions, even for a tag-capable model.
  const model=speechModel(state),prepared=prepareSpeech(text,{allowVoiceTags:false,model});
  if(!prepared.ttsText||prepared.tooLong||!emotionalContext(prepared.displayText,userText))return null;
  const emotion=cueEmotion(text)||(/(?:哈哈|嘿嘿|开心|恭喜|太好了|高兴)/.test(prepared.displayText)?'happy':/(?:难过|委屈|哭)/.test(prepared.displayText+userText)?'gentle':'calm');
  try{
    const isSlowTts=require('../../provider-native.cjs').isBreezeProtocol(model);
    const timeoutMs=isSlowTts?Math.ceil((model.timeoutSeconds||45)*1000):12000;
    const speechSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]):AbortSignal.timeout(timeoutMs);
    const {audio,displayText,durationMs}=await synthesizePrepared(state,role,prepared,{emotion,signal:speechSignal,onUsage,dataDir,demoModel});
    return {type:'voice',content:displayText,meta:{audio,transcript:displayText,transcriptSource:'provider',durationMs}};
  }catch(error){
    if(signal?.aborted)throw error;
    if(mutate)mutate(s=>{s.engine.data.voice.lastError={message:String(error.message).slice(0,500),at:Date.now()};},{messages:false});
    else logger.error('情绪语音合成失败：'+error.message);
    return null;
  }
}

module.exports={
  transcribeRecording,cancelRecordings,assertSpeechLength,
  id:'voice',
  name:'发语音',
  isolated:true,
  settings:[{key:'enabled',label:'开启发语音功能',type:'boolean',default:true}],
  legacySettings:[
    {key:'defaultMode',label:'TA 平时多爱发语音',type:'select',default:'emotional',options:[
      {value:'often',label:'经常发语音'},
      {value:'emotional',label:'开心/撒娇/关心时发语音'},
      {value:'only_tool',label:'只在我要求或特别合适时发'},
      {value:'off',label:'暂时不发语音'}
    ]},
    {key:'stripBrackets',label:'朗读前自动去掉括号里的动作描写',type:'boolean',default:true,advanced:true}
  ],
  tools:[],
  jobs:[],
  data:'voice',
  page:null,
  speechModel,cueEmotion,allowReply,
  previewVoice,
  emotionalReply,
  VOICE_TAGS,
  stripVoiceTags,
  stripControlTags,
  stripMediaMarkers,
  displayText,
  publicText,
  synthesisText,
  prepareSpeech,
  cleanSpeechText,
  usesBreezeTags,
  resolveVoice,
  availability,
  effectiveMode,
  friendEnabled,
  canSend
};
