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
function uniqueText(text){
  return Voice.displayText(text).trim();
}
function stripHistoryPrefix(text){
  return String(text??'');
}
function dropRepeats(text){
  return String(text??'');
}
function replyGuard(){
  return {
    clean:text=>String(text??''),
    recall(){}
  };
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
module.exports={key,units,uniqueText,dropRepeats,stripHistoryPrefix,replaceText,replyGuard};
