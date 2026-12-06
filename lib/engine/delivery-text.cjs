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
function dropRepeats(text,messages){
  const user=messages.findLast(m=>m.role==='user')?.content;
  const input=(Array.isArray(user)?user.map(p=>p.text||'').join('\n'):user||'').replace(/<turn_context\b[^>]*>[\s\S]*?<\/turn_context>/gi,'');
  if(/歌词|副歌|主歌|唱|朗诵|背诵|绕口令|(?:重复|复述|再说|再讲|念).{0,8}(?:遍|次)|跟我(?:读|念)|(?:刚才|刚刚|之前|上次|你)(?:说|讲)(?:了)?(?:什么|啥)|没听清|没看清|重复一下/u.test(input)||/♪|【副歌】/.test(text))return text;
  const seen=new Set();
  function scan(value,history){
    let fenced=false;const quoted=[],pairs={'“':'”','‘':'’','「':'」','『':'』','"':'"',"'":"'",'`':'`'};
    return value.split(/(```)/).map(block=>{
      if(block==='```'){fenced=!fenced;return block;}
      if(fenced)return block;
      return block.replace(/[^。！？!?；;\r\n]+[。！？!?；;]*/gu,sentence=>{
        const inside=quoted.length>0,marks=sentence.match(/[“”「」『』‘’"'`]/gu);
        for(const c of marks||[]){if(quoted.at(-1)===c)quoted.pop();else if(pairs[c])quoted.push(pairs[c]);}
        if(inside||marks)return sentence;
        const k=key(sentence);if(k.length<20)return sentence;
        if(!history&&seen.has(k))return '';
        seen.add(k);return sentence;
      });
    }).join('');
  }
  let turns=0,inTurn=false;
  for(let i=messages.length-1;i>=0;i--){const m=messages[i];
    if(m.role==='user'){inTurn=false;continue;}
    if(m.role!=='assistant')continue;
    if(!inTurn&&++turns>5)break;inTurn=true;
    if(typeof m.content==='string')scan(m.content,true);
  }
  const result=scan(text,false);
  return result===text?text:result.replace(/(?:\r?\n[ \t]*){3,}/g,'\n\n').trim()||text;
}
module.exports={key,units,uniqueText,dropRepeats};
