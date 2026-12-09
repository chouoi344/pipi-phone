// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const registry=require('./registry.cjs');
function withoutPhotoPlaceholders(text){
  return text.split(/\r?\n/).filter(line=>!/^\s*[（(\[【]\s*(?:图片|照片)\s*[）)\]】][。！？!?]?\s*$/u.test(line)).join('\n').trim();
}
function photoReplyText(text,{photoDelivered=false,waitingText=''}={}){
  const {stripInlineMediaMarkers}=require('./response.cjs');
  const prepared=stripInlineMediaMarkers(text);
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
  const {stripVoiceTags,stripMediaMarkers}=require('./modules/voice.cjs');
  const text=stripVoiceTags(stripMediaMarkers(withoutPhotoPlaceholders(require('./response.cjs').dialogueText(value,messageIds)))).trim().slice(0,120);
  const sent=/发(?:过来|过去|给你)(?:了|啦|喽)|已经(?:发|传)|拍好(?:了|啦)|图(?:到|来)了/u;
  return text&&!sent.test(text)?text:'等我一下，这就拍给你。';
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

const quotePairs={'“':'”','「':'」','『':'』','"':'"'};
const listLine=/^[ \t]*(?:[-*•·][ \t]+|\d{1,2}(?:[、)）]|[.．](?!\d))[ \t]*|[（(]\d{1,2}[)）][ \t]*)\S/u;
function mergeToMaxSegments(items,maxSegments){
  const cap=Math.max(1,Math.trunc(Number(maxSegments)||5));
  if(items.length<=cap)return items.map(item=>item.text);
  const list=items.map(item=>({...item,len:[...item.text].length}));
  while(list.length>cap){
    let best=0,bestCost=Infinity;
    for(let i=0;i<list.length-1;i++){
      const cost=list[i].len+list[i+1].len+(list[i+1].breakBefore?20:0);
      if(cost<bestCost){bestCost=cost;best=i;}
    }
    const left=list[best],right=list[best+1];
    const sep=right.breakBefore?'\n':/[A-Za-z0-9]$/.test(left.text)&&/^[A-Za-z0-9]/.test(right.text)?' ':'';
    const text=left.text+sep+right.text;
    list.splice(best,2,{text,breakBefore:left.breakBefore,len:[...text].length});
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
      if(/[。？！~…]/u.test(text[i-1])&&!/^[这那](?:一?[句段]|[几两][句话字]|个[词字]|种说法)/u.test(text.slice(i+1,i+7)))mask[i]='。';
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
function split(text,settings={}){
  const defaults=Object.fromEntries(registry.get('segments').settings.map(x=>[x.key,x.default]));
  const p={...defaults,...settings};
  const {stripVoiceTags}=require('./modules/voice.cjs');
  const {stripStickerTags}=require('./stickers.cjs');
  const original=stripVoiceTags(stripStickerTags(text)).trim();
  if(!original)return [];
  if(!p.enabled)return [original];

  const words=p.splitMode==='words'?p.splitWords.split(/\r?\n/).map(word=>word.trim()).filter(Boolean).sort((a,b)=>b.length-a.length):[];
  if(p.splitMode==='words'&&!words.length)return [original];
  const cleanup=p.cleanupPattern && new RegExp(/^[，。！？、；：…—～“”‘’「」『』（）【】《》〈〉〔〕［］｛｝·]+$/u.test(p.cleanupPattern)?'['+p.cleanupPattern+']':p.cleanupPattern,'gu');
  // Match AstrBot segmented_reply: when the whole reply exceeds words_count_threshold, send it intact as one bubble.
  if(!words.length&&[...original].length>p.noSplitAbove){
    const whole=(cleanup?original.replace(cleanup,''):original).trim();
    return whole?[whole]:[];
  }
  const separators=words.map(word=>word.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const pattern=words.length?new RegExp('.*?(?:'+separators+')|.+$','gsu'):new RegExp(p.sentencePattern,'gmsu');
  const natural=!words.length && p.sentencePattern===defaults.sentencePattern;
  const items=[];
  for(const paragraph of original.split(/\r?\n[ \t]*\r?\n+/)){
    const rawChunks=natural?naturalChunks(paragraph,pattern,p.noSplitAbove):paragraph.match(pattern);
    if(!rawChunks){
      const fallback=paragraph.trim();
      if(fallback)items.push({text:fallback,breakBefore:items.length>0});
      continue;
    }
    let chunks=rawChunks;
    if(words.length){
      chunks=chunks.map(part=>{
        const suffix=words.find(word=>part.endsWith(word));
        return suffix?part.slice(0,-suffix.length):part;
      });
    }
    let firstInParagraph=true;
    for(const part of chunks){
      const cleaned=(cleanup?part.replace(cleanup,''):part).trim();
      if(!cleaned)continue;
      items.push({text:cleaned,breakBefore:firstInParagraph&&items.length>0});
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
module.exports={split,delay,readyAt,withoutPhotoPlaceholders,photoWaitingText,photoReplyText};
