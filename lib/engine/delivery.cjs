// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const registry=require('./registry.cjs');
// Sanitize before either journaling or executing a tool. A quote/voice with
// no new words must not start TTS, leave a dangling receipt or invite a retry.
function cleanStep(text,calls,guard){
  if(!guard)return {text,calls,repeated:false};
  const clean=guard.clean(text);
  let repeated=Boolean(text&&!clean);
  const filtered=[];
  for(const call of calls){
    const name=call.function.name;
    const field=name==='send_voice'||name==='reply_quote'?'text':name==='send_photo'?'waitText':name==='send_selfie'?'waitingText':null;
    let args;
    if(field)try{args=JSON.parse(call.function.arguments);}catch{/* Normal validation handles invalid arguments. */}
    const raw=args?.[field];
    if(typeof raw!=='string'){filtered.push(call);continue;}
    const value=guard.clean(raw);
    if(value===raw){filtered.push(call);continue;}
    if(!value&&field==='text'){repeated=true;continue;}
    args[field]=value;
    filtered.push({...call,function:{...call.function,arguments:JSON.stringify(args)}});
  }
  return {text:clean,calls:filtered,repeated};
}
function withoutPhotoPlaceholders(text){
  return text.split(/\r?\n/).filter(line=>!/^\s*[（(\[【]\s*(?:图片|照片)\s*[）)\]】][。！？!?]?\s*$/u.test(line)).join('\n').trim();
}
// "你发的照片到了" and "照片发给了苏格兰场" are the character's own words about
// someone else. Only a claim that the character sent media here can be false.
const objects=/(?:发|传|送|寄|交|拍|录|说|念|读|给|让|跟|对|向|为|帮|替|请|按|照)(?:你|您)|(?:你|您)(?:要|想要|想看|想听|点名|让我)[^，,。]{0,6}的/gu;
const others=/[你您她他它谁]|别人|对方|(?:我|咱)(?:妈|爸|哥|姐|弟|妹|娘|爹|师|徒|们家|家里?|朋友|同事|同学|老板|领导|助理|秘书)|(?:助理|秘书|同事|同学|老师|老板|客户|编辑|朋友)(?=.{0,12}[发传拍录修改])/u;
const elsewhere=/(?:发|传|交|寄|送)(?:送|到|去|回|往)?给(?:了)?(?!你|您|了?$|[，,。！!])|(?:发|传|交|寄|送)(?:到|去|回|往)(?!你|您|了|啦|$|[，,。！!])|(?:给|向|往)(?!你|您)[^，,。]{1,10}(?:发|传|寄|送)/u;
function aboutOthers(sentence){
  return others.test(sentence.replace(objects,''))||elsewhere.test(sentence);
}
// Leave out words such as 地图 and 图书馆 that merely contain the character 图.
const pictureWord=/照片|相片|图片|截图|合照|自拍|这张|(?<![地蓝版企意试贪力构])图(?![书纸案表谱层钉腾谋])|照(?:已|发|来|到)/u;
// A tool call is a request, not proof that a photo has arrived. Keep questions,
// negation and quotations, as well as unrelated sentences on the same step.
function prematurePhotoClaim(sentence){
  if(aboutOthers(sentence))return false;
  if(/[?？“”「」『』‘’"`]|没|未|等我|等到|如果|要是|一旦|等你|等它|等把|等照片|上次|昨天/u.test(sentence))return false;
  if(!/图|照|自拍|这张/u.test(sentence)&&/消息|红包|转账|语音|表情|邮件|朋友圈|文件/u.test(sentence))return false;
  return /(?:已经|已)(?:给你)?(?:发(?:送|出|给你|过去|来|了|啦|喽|$|[，。！!])|传(?:完|好|给你|过去|了)|拍(?:完|好|出|了))/u.test(sentence)
    ||/(?:发|传)(?:送|出|给你|你|过去|过来)(?:去|给你)?(?:了|啦|喽|咯)|拍(?:好|完|出来)(?:了|啦|喽|咯)/u.test(sentence)
    ||/(?:照片|图|自拍)(?:已经|已)?(?:发|到|来|出|传)(?:了|啦|喽|咯)|(?:照片|图片|自拍)(?:已)?(?:发送|生成|拍摄)(?:成功|完成)/u.test(sentence);
}
// Short answers like "发了" have no subject. Only apply the check to a
// media request in this turn, never to general conversation about sending.
function mediaRequest(text){
  const request=String(text||'').replace(/“[^”]*”|「[^」]*」/gu,'');
  return {photoRequest:pictureWord.test(request)||/拍(?:个|一|两|几)?张|拍照|来张|发张/u.test(request),
    voiceRequest:/语音|录音|音频/u.test(request)};
}
const shortClaim=/^\s*(?:(?:好|嗯|行)[的啊呀啦了]*[，, ]*)?(?:我|刚|已经|已|都|给你|这就|方才|重新|又|全部|成功|[一二两三四五六七八九十\d]+张){0,8}(?:发|传)(?:送|出|给你|你|过去|过来|完|好|成功|到|出去){0,4}(?:了|啦|咯|喽|完毕|成功)(?:啊|呀|哦|哟|呢|哈|吧|[~～ ])*(?:(?:你|您)?(?:看看|看一下|查收|瞧瞧))?(?:[。！!，,]|$)/u;
function verifiedMediaText(text,{photo=false,voice=false,edited=false,editing=false,photoRequest=false,voiceRequest=false}={}){
  // "修好了" is ordinary speech unless this conversation is about a picture.
  editing||=pictureWord.test(String(text||''));
  const value=String(text||'');
  const output=value.replace(/[^。！？!?\r\n]+[。！？!?]*/gu,part=>{
    if(/[?？“”「」『』‘’"\x60]|没|未|如果|要是|等我|上次|昨天|别说|不要说/u.test(part))return part;
    if((photoRequest&&!photo||voiceRequest&&!voice)&&shortClaim.test(part))return '';
    if(aboutOthers(part))return part;
    if(!voice&&/(?:语音|录音|音频).{0,6}(?:已发|已给你发|发(?:送|出|给你|过去)?(?:了|啦|好|成功))|(?:发了|已发|发给你了).{0,6}(?:语音|录音|音频)/u.test(part))return '';
    if(!photo&&pictureWord.test(part)&&(prematurePhotoClaim(part)||/已发|发好|发完|已送达/u.test(part)))return '';
    if(!edited&&editing&&/^(?:\s*(?:我|已经|已|给你|帮你|把|这张|照片|图片|图|都|刚刚|又|重新|已经帮你)*)[修改](?:完|好)(?:了|啦|喽|咯|$)/u.test(part))return '';
    return part;
  }).trim();
  if(output!==value.trim()&&/^(?:你|您)?(?:快|去|再)?(?:看看|看一下|查收|瞧瞧)[吧啊哦呀啦~～。！! ]*$/u.test(output))return '';
  return output;
}
function photoReplyText(text,{photoDelivered=false,photoPending=false,waitingText=''}={}){
  const {stripInlineMediaMarkers}=require('./response.cjs');
  let prepared=stripInlineMediaMarkers(text);
  if(photoPending)prepared=prepared.replace(/[^。！？!?\r\n]+[。！？!?]*/gu,part=>prematurePhotoClaim(part)?'':part).trim();
  if(!photoDelivered)return prepared;
  const quotes=value=>[...value.matchAll(/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|‘[^’]*(?:’|$)|"(?:\\.|[^"\\])*(?:"|$)|(?<![\p{L}\p{N}])'(?:\\.|[^'\\])*(?:'|$)|`[^`]*(?:`|$)/gu)].map(match=>[match.index,match.index+match[0].length]);
  const overlaps=(ranges,start,end)=>ranges.some(([from,to])=>start<to&&end>from);
  const units=[...new Set((waitingText.match(/[^。！？!?\r\n]+[。！？!?]*/gu)||[]).map(unit=>unit.trim().replace(/[。！？!?]+$/u,'')).filter(Boolean))];
  const patterns=units.map(unit=>new RegExp(unit.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:[。！？!?]+|$)','gu'));
  const ranges=quotes(prepared);let offset=0;
  return prepared.split('\n').map(line=>{
    const start=offset;offset+=line.length+1;const removed=[];
    for(const pattern of patterns)for(const match of line.matchAll(pattern)){
      const prefix=line.slice(0,match.index),previous=prefix.trimEnd().at(-1);
      if(previous&&!/[。！？!?，,；;]/u.test(previous))continue;
      if(overlaps(ranges,start+match.index,start+match.index+match[0].length))continue;
      if(/(?:你|我|他|她|对方)(?:刚才|刚刚|之前)?(?:说|写|提到)[，,；; \t]*$/u.test(prefix)||/(?:引用|复述|举例|原话|原句|这句话)[，,；; \t]*$/u.test(prefix))continue;
      removed.push([match.index,match.index+match[0].length]);
    }
    const merged=[];
    for(const span of removed.sort((a,b)=>a[0]-b[0])){const last=merged.at(-1);if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else merged.push(span);}
    for(const [from,to]of merged.reverse())line=line.slice(0,from)+line.slice(to);
    if(removed.length&&line.trim())line=line.replace(/[，,；;][ \t]*$/u,'。');
    return removed.length&&!line.trim()?null:line;
  }).filter(line=>line!==null).join('\n').trim();
}
function photoWaitingText(value,messageIds){
  const Voice=require('./modules/voice.cjs');
  const text=Voice.stripMediaMarkers(withoutPhotoPlaceholders(require('./response.cjs').dialogueText(Voice.displayText(value),messageIds)));
  return photoReplyText(text,{photoPending:true}).slice(0,120);
}
// The app reports its own failures in a grey notice. It never speaks for the character.
// meta.photoFailed lets the pipeline tell the model the photo never arrived. Older releases drop the
// unknown field and keep hiding the first two texts, so the stored message stays compatible.
const PHOTO_NOTICES={failed:'图片生成失败',partial:'部分图片生成失败',IMAGE_REFERENCE_UNAVAILABLE:'身份或编辑参考图缺失或损坏，请重新选择。',SELFIE_DISABLED:'日常自拍已关闭。'};
function photoFailureMessage({roleId,count=0,code='',at=Date.now()}){
  return {id:require('../state.cjs').id(),roleId,sender:'system',type:'text',content:Object.hasOwn(PHOTO_NOTICES,code)?PHOTO_NOTICES[code]:count?PHOTO_NOTICES.partial:PHOTO_NOTICES.failed,createdAt:at,status:'sent',meta:{photoFailed:count?'partial':'all'}};
}
function packSegments(parts, target) {
  const groups=[];
  let group='',length=0;
  for(const part of parts){
    const size=Array.from(part).length;
    if(group && length+size>target){
      groups.push(group);
      group='';length=0;
    }
    group+=part;length+=size;
  }
  if(group)groups.push(group);
  return groups;
}

const quotePairs={'“':'”','‘':'’','「':'」','『':'』','"':'"','（':'）','(':')'};
const listLine=/^[ \t]*(?:[-*•·][ \t]+|\d{1,2}(?:[、)）]|[.．](?!\d))[ \t]*|[（(]\d{1,2}[)）][ \t]*)\S/u;
function mergeToMaxSegments(items,maxSegments){
  const cap=Math.max(1,Math.trunc(Number(maxSegments)||5));
  const list=items.length<=cap?items:items.map(item=>({...item,len:[...item.text].length}));
  while(list.length>cap){
    let best=0,bestCost=Infinity;
    for(let i=0;i<list.length-1;i++){
      const cost=list[i].len+list[i+1].len+(list[i+1].breakBefore?20:0);
      if(cost<bestCost){bestCost=cost;best=i;}
    }
    const left=list[best],right=list[best+1];
    const sep=right.separator??(right.breakBefore?'\n':/[A-Za-z0-9]$/.test(left.text)&&/^[A-Za-z0-9]/.test(right.text)?' ':'');
    const text=left.text+sep+right.text;
    list.splice(best,2,{...left,text,len:[...text].length});
  }
  return list.map(item=>item.text);
}
function naturalChunks(text,pattern,target){
  const mask=text.split(''),stack=[];
  for(const m of text.matchAll(/(?:https?:\/\/|www\.)[^\s<>"'，。！？；：、（）【】《》]+/giu))mask.fill('x',m.index,m.index+m[0].length);
  for(let i=0;i<text.length;i++){
    const c=mask[i],start=stack.at(-1);
    if(start!==undefined&&quotePairs[text[start]]===c){
      stack.pop();if(stack.length||[...text.slice(start,i+1)].length>target)continue;
      for(let j=start;j<=i;j++)if(mask[j]!=='\n')mask[j]='x';
      // End the sentence after the entire closing cluster, including nested
      // quotes and any newline just before the closing parenthesis.
      if(/[。？！!?~…][\s）)”’」』"]*$/u.test(text.slice(start,i))&&!/^[这那](?:一?[句段]|[几两][句话字]|个[词字]|种说法)/u.test(text.slice(i+1,i+7)))mask[i]='。';
    }else if(quotePairs[c])stack.push(i);
  }
  function sentences(start,end){
    const chunks=Array.from(mask.slice(start,end).join('').matchAll(pattern),m=>text.slice(start+m.index,start+m.index+m[0].length));
    return chunks.flatMap(part=>[...part].length<=target?[part]:packSegments(part.match(/[^\s，,、；;]+[\s，,、；;]*|[\s，,、；;]+/gu)||[part],target));
  }
  const result=[],lines=text.match(/[^\n]*\n|[^\n]+$/g)||[];let start=0,offset=0;
  for(let i=0;i<lines.length;){
    if(!listLine.test(lines[i])||!lines[i+1]||!listLine.test(lines[i+1])){offset+=lines[i++].length;continue;}
    const before=sentences(start,offset),intro=/[：:][ \t]*\r?\n$/u.test(text.slice(start,offset))?before.pop()||'':'';
    result.push(...before);const items=[];let prefix=intro;
    do{const line=lines[i++];items.push(prefix+line);prefix='';offset+=line.length;}while(i<lines.length&&listLine.test(lines[i]));
    const pieces=items.flatMap(item=>packSegments(item.match(/[^\s，,、；;]+[\s，,、；;]*|[\s，,、；;]+/gu)||[item],target));
    result.push(...packSegments(pieces,target));start=offset;
  }
  return result.concat(sentences(start,text.length));
}
function customChunks(text,pattern){
  const chunks=[];let cursor=0;
  for(const match of text.matchAll(pattern)){
    // A rule may describe only some sentences. Never treat its gaps as
    // cleanup, and never generate an empty bubble for a zero-width match.
    if(!match[0])continue;
    if(match.index>cursor)chunks.push(text.slice(cursor,match.index));
    chunks.push(match[0]);cursor=match.index+match[0].length;
  }
  if(cursor&&cursor<text.length)chunks.push(text.slice(cursor));
  return chunks;
}
// Match delimiters only once. A punctuation delimiter at the end of a
// quotation consumes the delimiter, but carries the closing marks with it.
function wordParagraphs(text,pattern){
  const pairs={...quotePairs,"'":"'"};
  const stack=[],closings=new Set(),spans=[];
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='\\'){i++;continue;}
    if(c==="'"&&/[a-z]/i.test(text[i-1]||'')&&/[a-z]/i.test(text[i+1]||''))continue;
    if(stack.length&&pairs[text[stack.at(-1)]]===c){
      const start=stack.pop();
      closings.add(i);
      if(!stack.length)spans.push([start,i]);
    }else if(pairs[c])stack.push(i);
  }
  const groups=[[]];let cursor=0,range=0;
  for(const match of text.matchAll(pattern)){
    if(match.index<cursor)continue;
    const end=match.index+match[0].length;
    let next=end;
    while(range<spans.length&&spans[range][1]<match.index)range++;
    if(spans[range]?.[0]<match.index&&(match[1]||/^[\p{P}\p{S}]+$/u.test(match[0]))){
      if(match[1])continue;
      while(closings.has(next))next++;
      if(next<=spans[range][1])continue;
    }
    groups.at(-1).push(text.slice(cursor,match.index)+text.slice(end,next));
    if(match[1])groups.push([]);
    cursor=next;
  }
  groups.at(-1).push(text.slice(cursor));
  return groups;
}
function split(text,settings={}){
  const defaults=Object.fromEntries(registry.get('segments').settings.map(x=>[x.key,x.default]));
  const p={...defaults,...settings};
  const Voice=require('./modules/voice.cjs');
  const {stripStickerTags}=require('./stickers.cjs');
  const original=Voice.displayText(stripStickerTags(text)).trim();
  if(!original)return [];
  if(!p.enabled)return [original];

  const words=p.splitMode==='words'?p.splitWords.split(/\r?\n/).map(word=>word.trim()).filter(Boolean).sort((a,b)=>b.length-a.length):[];
  if(p.splitMode==='words'&&!words.length)return [original];
  const cleanup=p.cleanupPattern&&new RegExp(/^[，。！？、；：…—～“”‘’「」『』（）【】《》〈〉〔〕［］｛｝·]+$/u.test(p.cleanupPattern)?'['+p.cleanupPattern+']':p.cleanupPattern,'gu');
  // The length limit applies to sentence splitting only. As in 0.16.3,
  // an over-limit reply still gets the configured whole-text cleanup.
  if(!words.length&&[...original].length>p.noSplitAbove){
    const whole=(cleanup?original.replace(cleanup,''):original).trim();
    return whole?[whole]:[];
  }
  const separators=words.map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const pattern=words.length?new RegExp('(\\r?\\n[ \\t]*\\r?\\n+)|'+separators,'gu'):new RegExp(p.sentencePattern,'gmsu');
  const natural=!words.length && p.sentencePattern===defaults.sentencePattern;
  const custom=!natural&&!words.length;
  const items=[];
  // Isolate complete fences before paragraph and sentence scanning. Never
  // run the user's punctuation cleanup on the body of a code example.
  const paragraphs=natural?original.split(/(\x60{3}[\s\S]*?\x60{3})|\r?\n[ \t]*\r?\n+/)
    :custom?original.split(/(\r?\n[ \t]*\r?\n+)/):wordParagraphs(original,pattern);
  for(const paragraph of paragraphs){
    if(paragraph===undefined)continue;
    if(natural&&paragraph.startsWith('\x60\x60\x60')&&paragraph.endsWith('\x60\x60\x60')&&paragraph.length>=6){
      items.push({text:paragraph,breakBefore:items.length>0});
      continue;
    }
    if(custom&&!paragraph.trim()){
      if(items.length)items.at(-1).text+=paragraph;
      continue;
    }
    const chunks=natural?naturalChunks(paragraph,pattern,p.noSplitAbove):custom?customChunks(paragraph,pattern):paragraph;
    if(custom&&!chunks.length){
      // A rule that did not match leaves the paragraph completely untouched,
      // including the cleanup reserved for segmented replies.
      items.push({text:paragraph,breakBefore:items.length>0,separator:''});
      continue;
    }
    let firstInParagraph=true;
    for(const part of chunks){
      const raw=cleanup?part.replace(cleanup,''):part;
      if(!raw.trim()){
        if(custom&&items.length)items.at(-1).text+=raw;
        continue;
      }
      let cleaned=custom?raw:raw.trim();
      // A paragraph break or an unmatched opener can put the closing
      // punctuation outside the masked span. Keep it with its sentence.
      if(natural&&items.length&&/^[）)」』”’]/u.test(cleaned)){
        const closing=cleaned.match(/^[）)」』”’]+/u)[0];
        items.at(-1).text+=(firstInParagraph?'\n\n':'')+closing;
        cleaned=cleaned.slice(closing.length).trimStart();
      }
      if(!cleaned)continue;
      const item={text:cleaned,breakBefore:firstInParagraph&&items.length>0};
      if(custom)item.separator='';
      items.push(item);
      firstInParagraph=false;
    }
  }
  return mergeToMaxSegments(items,p.maxSegments);
}
function delay(text,settings={},random=Math.random){
  const p={...Object.fromEntries(registry.get('segments').settings.map(x=>[x.key,x.default])),...settings};
  if(p.intervalMode==='random')return Math.round(1000*(p.minSeconds+random()*(p.maxSeconds-p.minSeconds)));
  // AstrBot counts words for ASCII and only letters and numbers otherwise.
  const count=/^[\x00-\x7f]*$/.test(text)?text.trim().split(/\s+/).filter(Boolean).length:(text.match(/[\p{L}\p{N}]/gu)||[]).length;
  const seconds=Math.log(count+1)/Math.log(p.logBase)+random()*0.5;
  return Math.round(seconds*1000);
}
function readyAt({firstMessageAt,lastMessageAt,lastTypingAt,hasActiveDraft=false},settings){
  if(settings.enabled===false)return lastMessageAt;
  const idle=settings.idleSeconds??2.5;
  const cap=(firstMessageAt??lastMessageAt)+(settings.maxWaitSeconds??20)*1000;
  const hold=hasActiveDraft?Math.max(idle,settings.draftHoldSeconds??idle):idle;
  const quietUntil=Math.max(lastMessageAt,lastTypingAt??lastMessageAt)+hold*1000;
  return Math.min(cap,quietUntil);
}
module.exports={mediaRequest,verifiedMediaText,split,delay,readyAt,withoutPhotoPlaceholders,photoWaitingText,photoFailureMessage,photoReplyText,cleanStep};
