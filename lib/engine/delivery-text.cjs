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
  const original=Voice.displayText(text).trim();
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
function requestedRepeat(input){
  const request=String(input??'').replace(/\s+/gu,'');
  // Resending an attachment is not a request to recite the conversation.
  if(/照片|图片|自拍|相片|语音|音频|视频|表情包|动图|文件/u.test(request)&&/发|传|给我|再来/u.test(request)&&
    !/复述|原话|原文|句(?!语音)|文字|台词|文案|段话|对白|朗读|重说|再说|再讲|引用|翻译/u.test(request))return false;
  if(/(?:原样|原封不动|一字不差|一字不改|一字不落)(?:地|的)?(?:再|重新)?(?:给我)?(?:发(?:送)?(?:给我|我|来|过来|出来|一遍|一次|一下|一份|[吧呀。！？?!]|$)|说|讲|念|读|写|贴)/u.test(request))return true;
  return /复述|重复|原话|原文|重说|重发|再发|再说|再讲|再念|再读|再来一遍|回顾|续写|台词|背诵|歌词|副歌|主歌|唱|绕口令|朗诵|引用|聊天记录|照抄|翻译|译文|逐字|跟我(?:读|念)|(?:刚才|刚刚|之前|上次|你)(?:说|讲)(?:了)?(?:什么|啥)|没听清|没看清|\b(?:recite|repeat|resend|recap|quote|quoting|verbatim|transcript|translate|translation|lyrics|sing|say (?:it |that )?again)\b/iu.test(input);
}
function priorAnswers(messages){
  const R=require('./response.cjs'),prior=[];
  for(const m of messages){
    if(m.role!=='assistant'||m.tool_calls?.length)continue;
    for(const part of R.joinedSources.get(m)||[m])prior.push(R.visibleText(part));
  }
  return prior.filter(Boolean);
}
function comparisonView(input){
  // One offset for each UTF-16 unit, including both halves of surrogate
  // pairs. Voice control tags are inaudible and may wrap copied dialogue.
  let flat='';
  const ends=[0];
  for(let i=0;i<input.length;){
    if(/\s/u.test(input[i])){i++;continue;}
    if(input[i]==='['||input[i]==='【'){
      const tag=Voice.VOICE_TAGS.find(tag=>input.startsWith(tag,i))||(input.startsWith('【语音】',i)&&'【语音】');
      if(tag){i+=tag.length;continue;}
    }
    flat+=input[i++];ends.push(i);
  }
  return {flat,ends};
}
// Whitespace between bubbles is arbitrary. Within an identifier or number,
// inserting/removing a space changes the fact being quoted.
const codeSpaces=value=>value.replace(/\s+/gu,(ws,i)=>/[a-z0-9]/i.test(value[i-1]||'')&&/[a-z0-9]/i.test(value[i+ws.length]||'')?' ':'');
const quotePairs={'“':'”','‘':'’','「':'」','『':'』','"':'"',"'":"'"};
// Match only a contiguous run of complete bubbles. Windowing and merging the
// provider transcript must not influence the order of this local comparison.
function stripHistoryPrefix(text,messages,prior,names=[],raw=Boolean(prior)){
  if(!text||text.length<24)return text;
  if(!prior){
    if(requestedRepeat(require('./response.cjs').lastUserText(messages)))return text;
    prior=priorAnswers(messages);
  }
  if(prior.length<2)return text;
  const input=text.trimStart(),starts=[0],{flat,ends}=comparisonView(input);
  const speaker=input.match(/^([^\r\n:：]{1,80})[：:]\s*/u);
  if(speaker&&(names.includes(speaker[1].trim())||/^(?:角色名?|助手|AI|assistant)$/iu.test(speaker[1].trim())))starts.push(comparisonView(speaker[0]).flat.length);
  // Compare inside an enclosing quote as well, but only discard a whole
  // quotation. A partial match must not leave an orphaned closing mark.
  const close=flat.length-(/[。！？!?]$/u.test(flat)?2:1);
  const quoted=starts.filter(start=>quotePairs[flat[start]]&&quotePairs[flat[start]]===flat[close]).map(start=>start+1);
  starts.push(...quoted);
  const phrases=prior.map(value=>value.replace(/\s+/gu,''));
  let best=0;
  for(const start of starts){
    for(let i=0;i<phrases.length-1;i++){
      if(!phrases[i]||!flat.startsWith(phrases[i],start))continue;
      let offset=start,longest=0;
      const distinct=new Set();
      for(let j=i;j<phrases.length;j++){
        const phrase=phrases[j];
        if(!phrase||!flat.startsWith(phrase,offset))break;
        let end=ends[offset+phrase.length];
        if(/[a-z0-9]/i.test(phrase)&&codeSpaces(prior[j])!==codeSpaces(Voice.stripVoiceTags(input.slice(ends[offset],end))))break;
        offset+=phrase.length;
        // Check every bubble against the original separators, before counting
        // it. The whitespace-free projection alone cannot prove a sentence end.
        if(offset<flat.length&&!/[。！？.!?…；;][”’」』"']*$/u.test(phrase)){
          const gap=input.slice(end,ends[offset+1]-1);
          if(!/\s/u.test(gap)){
            if(!/\p{P}/u.test(flat[offset]))break;
            while(/[，。、！？；：,.!?;:…—]/u.test(input[end]))end=ends[++offset];
          }
        }
        distinct.add(phrase);longest=Math.max(longest,phrase.length);
        // A single bubble, or a run of the same short greetings, is weak evidence.
        const enough=longest>=10||distinct.size>=4&&longest>=7||distinct.size>=6;
        if(offset-start<24||distinct.size<2||!enough)continue;
        if(quoted.includes(start)){
          // With merged provider history alone, a single inline quotation
          // of two sentences is ambiguous without a visible separator.
          if(offset===close&&(raw||j-i>=2||/\s/u.test(input.slice(ends[start],end))))return '';
          continue;
        }
        best=Math.max(best,end);
      }
    }
  }
  if(!best)return text;
  const suffix=input.slice(best).trimStart();
  return Voice.stripVoiceTags(suffix).trim()?suffix:'';
}
function dropRepeats(text,messages,{readPrior,names=[],userText}={}){
  if(!text||text.length<20||requestedRepeat(userText??require('./response.cjs').lastUserText(messages)))return text;
  const prior=readPrior?readPrior():priorAnswers(messages);
  const stripped=stripHistoryPrefix(text,messages,prior,names,Boolean(readPrior));
  if(stripped!==text)return stripped;
  if(/♪|【副歌】|[\x60“”‘’「」『』"]|(?:^|\n)[ \t]*(?:>|~~~)|(?:^|\s)'/u.test(text))return text;
  // One historical sentence is weak evidence. Only trim an entire long
  // opening line, or immediately repeated long lines within this reply.
  const lines=text.split(/\r?\n/),kept=[];
  let last='',changed=false;
  for(const line of lines){
    const value=line.trim();
    if(value.length>=20&&/[。！？.!?…]$/u.test(value)&&
        (value===last||!readPrior&&!last&&prior.includes(value))){
      changed=true;continue;
    }
    if(value)last=value;
    kept.push(line);
  }
  return changed?kept.join('\n').trim()||text:text;
}
// Local to one generation. Keep the unmerged source rows out of both the
// provider payload and the persisted tool transcript.
function replyGuard({role,userText,rows,targetId,getRecentRoleMessages}){
  let previous;
  const recalled=new Set(),end=targetId?rows.findIndex(m=>m.id===targetId):rows.length;
  const names=[role.name,role.remark].filter(Boolean);
  const readPrior=()=>{
    if(!previous){
      const source=getRecentRoleMessages?getRecentRoleMessages(role.id,'reply-history',targetId):rows.slice(0,Math.max(0,end));
      const {isRecalled}=require('./summary-history.cjs');
      previous=source.filter(m=>m.roleId===role.id&&m.sender==='assistant'&&m.status==='sent'&&
        ['text','voice'].includes(m.type)&&!isRecalled(m)&&!['deleted','truncated'].includes(m.meta?.kind))
        .slice(-500).map(m=>({id:m.id,text:m.type==='voice'?m.meta?.transcript||m.content:m.content})).filter(m=>m.text?.trim());
    }
    return previous.filter(m=>!recalled.has(m.id)).map(m=>m.text);
  };
  // Proactive turns have no user-row SQL boundary. Freeze their source
  // before a tool can append its own visible message to this conversation.
  if(!targetId&&getRecentRoleMessages)readPrior();
  return {
    clean:text=>dropRepeats(text,[],{readPrior,names,userText}),
    recall(id){recalled.add(id);}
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
