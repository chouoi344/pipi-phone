// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const registry=require('./registry.cjs');
// Pass through model dialogue and tool calls without rewriting or dropping
// sentences based on history-repeat or media-claim heuristics.
function cleanStep(text,calls){
  return {text,calls,repeated:false,blockedQuote:false};
}
function withoutPhotoPlaceholders(text){
  return text.split(/\r?\n/).filter(line=>!/^\s*[（(\[【]\s*(?:图片|照片)\s*[）)\]】][。！？!?]?\s*$/u.test(line)).join('\n').trim();
}
// Leave out words such as 地图 and 图书馆 that merely contain the character 图.
const pictureWord=/照片|相片|图片|截图|合照|自拍|这张|(?<![地蓝版企意试贪力构])图(?![书纸案表谱层钉腾谋])|照(?:已|发|来|到)/u;
function mediaRequest(text){
  const request=String(text||'').replace(/“[^”]*”|「[^」]*」/gu,'');
  return {photoRequest:pictureWord.test(request)||/拍(?:个|一|两|几)?张|拍照|来张|发张/u.test(request),
    voiceRequest:/语音|录音|音频/u.test(request)};
}
function verifiedMediaText(text){
  return String(text||'').trim();
}
function photoReplyText(text){
  const {stripInlineMediaMarkers}=require('./response.cjs');
  return stripInlineMediaMarkers(text);
}
function photoWaitingText(value,messageIds){
  const Voice=require('./modules/voice.cjs');
  const text=Voice.stripMediaMarkers(withoutPhotoPlaceholders(require('./response.cjs').dialogueText(Voice.displayText(value),messageIds)));
  return photoReplyText(text).slice(0,120);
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
// Model text shares a turn's bubble limit, including replies after a tool.
// A speech fallback replaces an existing slot, so don't count it twice.
function splitForTurn(text,settings,run,replacing){
  const used=(run?.deliveryItems||[]).filter(item=>item!==replacing&&item.kind==='text'&&!item.suppressed&&
    item.source!=='photo-wait'&&item.source!=='photo-error').length;
  return split(text,{...settings,maxSegments:Math.max(1,(settings.maxSegments??5)-used)});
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
module.exports={mediaRequest,verifiedMediaText,split,splitForTurn,delay,readyAt,withoutPhotoPlaceholders,photoWaitingText,photoFailureMessage,photoReplyText,cleanStep};
