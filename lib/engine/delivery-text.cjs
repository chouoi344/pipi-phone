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
module.exports={key,units,uniqueText};
