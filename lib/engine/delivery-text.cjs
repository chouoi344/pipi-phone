// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const Voice=require('./registry.cjs').get('voice');
// Normalize only known equivalent colloquial spellings. A fuzzy edit-distance
// threshold would silently drop different names, amounts or negated statements.
function key(text){
  return Voice.stripVoiceTags(text).normalize('NFKC').toLowerCase()
    .replace(/这儿/g,'这里').replace(/那儿/g,'那里').replace(/(?:不用|不要)担心/g,'别担心')
    .replace(/没关系的?/g,'没关系').replace(/在你身边/g,'在你旁边')
    .replace(/[\p{P}\p{Z}\s]/gu,'').replace(/[啊呀呢啦哦嘛呐哟]+$/u,'');
}
function units(text){return Voice.stripVoiceTags(text).match(/[^。！？!?；;\r\n]+[。！？!?；;]*/gu)?.map(part=>part.trim()).filter(Boolean)||[];}
function uniqueText(text,spoken=[]){
  const original=Voice.stripVoiceTags(text).trim();
  const heard=new Set(spoken.flatMap(value=>[...Voice.stripVoiceTags(value).matchAll(/[^。！？!?；;\r\n]+[。！？!?；;]*/gu)].filter(match=>!/[“”「」『』‘’"'`]/u.test(match[0])&&(Voice.stripVoiceTags(value).slice(0,match.index).match(/```/g)||[]).length%2===0).map(match=>key(match[0]))).filter(Boolean));
  if(!heard.size)return original;
  const removed=[];
  for(const match of original.matchAll(/[^。！？!?；;\r\n]+[。！？!?；;]*/gu)){
    if(!heard.has(key(match[0])))continue;
    const prefix=original.slice(0,match.index);
    if((prefix.match(/```/g)||[]).length%2||/[“”「」『』‘’"'`]/u.test(match[0]))continue;
    removed.push([match.index,match.index+match[0].length]);
  }
  if(!removed.length)return original;
  let result=original;for(const [start,end]of removed.reverse())result=result.slice(0,start)+result.slice(end);
  return result.trim();
}
// Repetition is part of a quote, translation or recitation. In ambiguous
// formatting prefer the original text to swallowing a legitimate line.
function keepOriginal(text,messages){
  const input=require('./response.cjs').lastUserText(messages);
  return /复述|重复|原话|原文|重说|再说|再讲|再念|再读|再来一遍|台词|背诵|歌词|副歌|主歌|唱|绕口令|朗诵|引用|聊天记录|照抄|翻译|译文|逐字|跟我(?:读|念)|(?:刚才|刚刚|之前|上次|你)(?:说|讲)(?:了)?(?:什么|啥)|没听清|没看清|\b(?:recite|repeat|quote|quoting|verbatim|transcript|translate|translation|lyrics|sing|say (?:it |that )?again)\b/iu.test(input)||
    /♪|【副歌】|[\x60“”‘’「」『』"]|(?:^|\n)[ \t]*(?:>|~~~)|(?:^|\s)'/u.test(text);
}
function priorAnswers(messages){
  const R=require('./response.cjs'),prior=[];
  for(let i=messages.length-1;i>=0&&prior.length<12;i--){
    const m=messages[i];
    if(m.role!=='assistant'||m.tool_calls?.length)continue;
    const value=R.visibleText(m);
    if(value&&value.length<=4000)prior.push(value);
  }
  return prior.reverse();
}
// Compare whole replies in original order. Remove wrapping line breaks only,
// preserving punctuation, case, numbers and spaces inside words or codes.
function stripHistoryPrefix(text,messages,prior){
  if(!prior){
    if(!text||keepOriginal(text,messages))return text;
    prior=priorAnswers(messages);
  }
  if(text.length<24||prior.length<2)return text;
  const unwrap=s=>s.replace(/\r?\n[ \t]*/g,'');
  const flat=unwrap(text.trimStart()),distinct=new Set();
  let offset=0,matched=0,longest=0;
  for(const old of prior){
    const phrase=unwrap(old);
    if(phrase.length<4||!/[。！？.!?…]$/u.test(phrase)||!flat.startsWith(phrase,offset))continue;
    distinct.add(phrase);longest=Math.max(longest,phrase.length);
    matched+=phrase.length;
    offset+=phrase.length;
    while(offset<flat.length&&/\s/u.test(flat[offset]))offset++;
  }
  if(distinct.size<2||longest<10||matched<24)return text;
  const input=text.trimStart();
  let end=offset;
  for(const m of input.matchAll(/\r?\n[ \t]*/g)){
    if(m.index>=end)break;
    end+=m[0].length;
  }
  return input.slice(end).trimStart();
}
function dropRepeats(text,messages){
  if(!text||text.length<20||keepOriginal(text,messages))return text;
  const prior=priorAnswers(messages);
  const stripped=stripHistoryPrefix(text,messages,prior);
  if(stripped!==text)return stripped;
  // One historical sentence is weak evidence. Only trim an entire long
  // opening line, or immediately repeated long lines within this reply.
  const lines=text.split(/\r?\n/),kept=[];
  let last='',changed=false;
  for(const line of lines){
    const value=line.trim();
    if(value.length>=20&&/[。！？.!?…]$/u.test(value)&&
        (value===last||!last&&prior.includes(value))){
      changed=true;continue;
    }
    if(value)last=value;
    kept.push(line);
  }
  return changed?kept.join('\n').trim()||text:text;
}
// Retain native reasoning blocks and signatures for the next tool step.
function replaceText(parts,reply){
  const {isThoughtPart}=require('./response.cjs');
  let remaining=reply;
  return parts.map(part=>{
    if(!part||!['text','output_text'].includes(part.type)||typeof part.text!=='string'||isThoughtPart(part))return part;
    const text=remaining;remaining='';
    return {...part,text};
  });
}
module.exports={key,units,uniqueText,dropRepeats,stripHistoryPrefix,replaceText};
