// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const messageNumber=/(?:([\[［【])[ \t]*)?((?:消息|款项|交易|媒体|朋友圈|动态|任务|提醒|表情|照片|记忆)[ \t]*(?:编号|标识|ID)[ \t]*[:：][ \t]*)?(?<![a-z0-9_-])([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![a-z0-9_-])(?:[ \t]*([\]］】]))?([^\S\r\n]*)/gi;
function conversationMessageIds(messages,roleId){
  const ids=new Set();
  for(const m of messages)if(m.roleId===roleId)ids.add(m.id.toLowerCase());
  return ids;
}
function internalIds(state,roleId){
  const ids=state[Symbol.for('pipi.messageIds')]?.(roleId)||conversationMessageIds(state.messages,roleId);
  const add=id=>{if(typeof id==='string')ids.add(id.toLowerCase());};
  const role=state.roles?.find(r=>r.id===roleId);
  for(const row of state.wallet?.transactions||[])if(row.roleId===roleId)add(row.id);
  for(const row of state.engine?.data?.actions?.roleMedia||[])if(row.roleId===roleId){add(row.id);add(row.photoId);}
  for(const row of state.engine?.jobs||[])if(row.roleId===roleId)add(row.id);
  for(const row of role?.stickers||[])add(row.id);
  for(const row of state.moments||[])if(role&&require('../../public/moment-visibility.js').forRole(row,role)){add(row.id);for(const comment of row.comments||[])add(comment.id);}
  return ids;
}
let callPattern;
function isToolLine(line){
  if(!callPattern){
    const registry=require('./registry.cjs');
    const legacy=['send_selfie','generate_image','send_image','search_stickers','life_action','wallet_action','memory_action'];
    const names=registry.toolOrder.concat(legacy,registry.modules.flatMap(m=>m.tools.flatMap(group=>group.definitions?group.definitions(null,null,null,true):[group])).map(t=>t.function.name));
    const name='(?:'+names.join('|')+')';
    callPattern=new RegExp('(?:\\b'+name+'\\s*[({]|调用\\s*'+name+'\\b|["\\x27]name["\\x27]\\s*:\\s*["\\x27]'+name+'["\\x27])','i');
  }
  return callPattern.test(line)||/[\[【]工具执行记录[\]】]|<\/?(?:tool_call|function_call|tool_result|invoke)\b|^\s*\{\s*"(?:tool_calls|function_call)"\s*:|^\s*\{\s*"name"\s*:.*"arguments"\s*:/i.test(line);
}
function escapeRegex(value){
  return String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}
function dialogueNames(state,roleId){
  if(!state)return [];
  const role=state.roles?.find(r=>r.id===roleId);
  const persona=role?.personaId?state.personas?.find(p=>p.id===role.personaId):null;
  const seen=new Set();
  for(const raw of [state.profile?.name,persona?.name,role?.name,role?.remark]){
    const clean=String(raw||'').trim();
    if(clean&&clean.length<=24)seen.add(clean);
  }
  return [...seen].sort((a,b)=>b.length-a.length);
}
function isPatEchoLine(line,names=[]){
  const trimmed=String(line||'').trim().replace(/[。.!！]+$/u,'');
  if(!trimmed)return false;
  if(/^(?:用户拍了拍(?:你|自己)|你拍了拍用户)(?:的.+)?$/.test(trimmed))return true;
  if(/^[“"「][^”"」\r\n]{1,24}[”"」]撤回了一条消息$/.test(trimmed))return true;
  if(/^(?:我|你|用户|角色|TA|他|她)撤回了一条消息$/.test(trimmed))return true;
  if(/[？?。]|(?:干嘛|干什么|干啥|怎么了|为什么|为啥|吗|么|呢)\s*[！!.~～]*$/.test(trimmed))return false;
  if(/^[“"「][^”"」\r\n]{1,24}[”"」]拍了拍(?:我|你|自己|[“"「][^”"」\r\n]{1,24}[”"」])(?:$|的[^\r\n]{1,48}|(?:并|说|一下|两下|轻轻|用力)[^\r\n]{1,48})$/.test(trimmed))return true;
  if(/^(?:我|你|用户)拍了拍[“"「][^”"」\r\n]{1,24}[”"」](?:$|的[^\r\n]{1,48}|(?:并|说|一下|两下|轻轻|用力)[^\r\n]{1,48})$/.test(trimmed))return true;
  if(/^(?:我|你)拍了拍(?:我|你|自己)(?:$|的[^，,。？?\r\n]{1,40})$/.test(trimmed))return true;
  if(names.length){
    const nameGroup=names.map(escapeRegex).join('|');
    const actor='(?:我|你|用户|角色|TA|他|她|(?:'+nameGroup+'))';
    const target='(?:我|你|自己|用户|角色|TA|他|她|(?:'+nameGroup+'))';
    if(new RegExp('^'+actor+'撤回了一条消息$').test(trimmed))return true;
    if(new RegExp('^'+actor+'拍了拍'+target+'(?:$|的[^，,。？?\\r\\n]{1,48}|(?:并|说|一下|两下|轻轻|用力)[^，,。？?\\r\\n]{1,48})$').test(trimmed))return true;
  }
  if(/^(?:我|你|用户)拍了拍[^\s，,。！？!?：:“"”]{1,12}的[^，,。？?\r\n]{1,40}$/.test(trimmed))return true;
  return false;
}
const LITERAL_MEDIA_LABEL=/(?:这个词|这几个字|两个字|三个字|字样|字眼|标签|标记|占位符|字符串|界面|提示词|文案|括号|举例|示例|引用|原文|原句|写作|读作|代表什么|什么意思|别删|不要删)/u;
function quoteRanges(value){
  return [...value.matchAll(/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|‘[^’]*(?:’|$)|"(?:\\.|[^"\\])*(?:"|$)|(?<![\p{L}\p{N}])'(?:\\.|[^'\\])*(?:'|$)|`[^`]*(?:`|$)/gu)].map(match=>[match.index,match.index+match[0].length]);
}
function overlapsRanges(ranges,start,end){return ranges.some(([from,to])=>start<to&&end>from);}
function stripInlineMediaMarkers(text){
  const prepared=String(text||'').replace(/\r\n/g,'\n'),ranges=quoteRanges(prepared);
  let offset=0;
  return prepared.split('\n').map(line=>{
    const start=offset;offset+=line.length+1;
    let out=line.replace(/(^[ \t]*|[。！？!?][ \t]*)(?:[（(\[【［]\s*(?:图片|照片|表情包|表情|语音|自拍)\s*[）)\]】］][ \t]*)+/gu,(match,lead,index)=>{
      const marker=start+index+lead.length,rest=line.slice(index+match.length);
      if(overlapsRanges(ranges,marker,start+index+match.length)||LITERAL_MEDIA_LABEL.test(rest.split(/[。！？!?]/u,1)[0]))return match;
      return lead;
    });
    out=out.replace(/[ \t]*[（(\[【［]\s*(?:图片|照片|表情包|语音)\s*[）)\]】］]([。！？!?]?[ \t]*)$/u,(match,trail,index)=>{
      if(overlapsRanges(ranges,start+index,start+index+match.length)||LITERAL_MEDIA_LABEL.test(line))return match;
      return trail;
    });
    if(out!==line&&!out.trim())return null;
    return out;
  }).filter(line=>line!==null).join('\n').trim();
}
// A relay can serialize a tool call as pretty-printed JSON instead of returning
// tool_calls. Dropping only the "name" line would leave the arguments visible.
function stripToolObjects(text,dropTool){
  if(!text.includes('\n')||!/"(?:tool_calls|arguments|function_call)"\s*:/.test(text))return text;
  let start=-1,depth=0,quoted=false;
  const lines=text.split('\n');
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    if(start<0){
      if(!/^\s*(?:\{|\[)/.test(line))continue;
      start=i;
    }
    for(let j=0;j<line.length;j++){
      const c=line[j];
      if(quoted&&c==='\\'){j++;continue;}
      if(c==='"')quoted=!quoted;
      if(quoted)continue;
      if(c==='{'||c==='[')depth++;
      if(c==='}'||c===']')depth--;
    }
    if(depth>0&&i<lines.length-1)continue;
    if(i>start){
      const block=lines.slice(start,i+1).join('\n');
      if(/"(?:tool_calls|arguments|function_call)"\s*:/.test(block)&&dropTool(block))lines.fill(null,start,i+1);
    }
    start=-1;depth=0;quoted=false;
  }
  return lines.filter(line=>line!==null).join('\n');
}
function filterDialogue(value,context){
  const raw=withoutThoughtTags(rawText(value)).replace(/<(system_reminder|turn_context)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');let toolEcho=false;
  const names=Array.isArray(context?.names)?context.names:[];
  const dropTool=line=>{if(!isToolLine(line))return false;toolEcho=true;return true;};
  const blocks=raw.replace(/\x60\x60\x60[^\n]*\n[\s\S]*?(?:\x60\x60\x60|$)/g,code=>dropTool(code)||code.split('\n').some(dropTool)?'[工具执行记录]':code)
    .replace(/<(tool_call|function_call|tool_result|invoke)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,(block,tag,offset,source)=>{
      toolEcho=true;
      const start=source.lastIndexOf('\n',offset)+1,end=offset+block.length;
      return !source.slice(start,offset).trim()&&/^[ \t]*(?:\r?\n|$)/.test(source.slice(end))?'[工具执行记录]':'';
    });
  const lines=stripToolObjects(blocks,dropTool).split(/\r?\n/).filter(line=>!dropTool(line)&&!(/[\[【]系统(?:事实|记录)[\]】]|[（(]注：该条仅以普通文字发出，未发送语音[）)]|^\s*(?:内容情绪|声音情绪)[:：]/.test(line)
    ||/(?:你|我|用户)发出(?:红包|转账)[:：]/.test(line)&&/当前状态|款项编号|祝福语|说明[:：]/.test(line)
    ||/^\s*(?:\[合并转发\]|[（(\[【［]\s*(?:图片|照片|表情包|表情|语音)\s*[）)\]】］])\s*$/.test(line)
    ||/^\s*(?:[\[【［]\s*(?:发了一个红包|转账|语音)\s*[\]】］]\s*)+$/u.test(line)||isPatEchoLine(line,names)));
  return {text:stripInlineMediaMarkers(lines.join('\n').replace(/[\[［]\s*语音\s*[\]］]/gu,'')),toolEcho};
}
function dialogueText(value,ids,context){
  return visibleText(filterDialogue(value,context).text,ids);
}
function stripMessageNumbers(text,messageIds){
  return text.replace(messageNumber,(match,open,label,id,close,trailing)=>{
    // The original, explicitly bracketed marker can also occur in old or imported chats.
    const legacy=open&&close&&label?.startsWith('消息编号');
    if(!legacy&&!messageIds?.has(id.toLowerCase()))return match;
    return (open&&!close?open:'')+(close&&!open?close+trailing:'');
  });
}
const thoughtTypes=new Set(['thinking','reasoning','thought','analysis','reasoning_content','reasoning.text','reasoning_summary_text','redacted_thinking']);
function isThoughtPart(part){
  return Boolean(part&&(part.thought===true||part.thinking===true||part.reasoning===true||thoughtTypes.has(part.type)));
}
function rawText(value){
  const content=typeof value==='string'?value:value?.content;
  if(!Array.isArray(content))return typeof content==='string'?content:'';
  const parts=content.filter(part=>part&&(part.type==='text'||part.type==='output_text')&&typeof part.text==='string'&&!isThoughtPart(part)).map(part=>part.text);
  // Some providers break a control token itself between text blocks. Keep
  // normal paragraph boundaries, but never invent a newline inside a token.
  if(parts.length>1&&parts.some(s=>/[<\[【][^>\]】\n]{0,64}$|[\x60]{1,3}\w{0,24}$/.test(s))){
    const joined=parts.join('');
    if(hasExplicitThoughtMarkup(joined))return joined;
  }
  return parts.join('\n');
}
const thoughtNames=['think','thinking','thought','thoughts','reasoning','reasoning_content','analysis','reflection','inner_thought','inner_thoughts','internal_thought','internal_thoughts','scratchpad','cot','seed:think','antthinking'];
const THOUGHT_NAMES=thoughtNames.join('|');
const BRACKET_THOUGHT_NAMES='think(?:ing)?|thoughts?|reasoning';
const UNIFIED_THOUGHT_TAG=new RegExp('<(?:'+THOUGHT_NAMES+')(?=[\\s/>]|$)[^>]*(?:>|$)|<\\/(?:'+THOUGHT_NAMES+')\\s*>|\\[(?:'+BRACKET_THOUGHT_NAMES+')\\](?!\\()|\\[\\/(?:'+BRACKET_THOUGHT_NAMES+')\\]|【/?思维链】','gi');
const literalPairs={'“':'”','‘':'’','「':'」','『':'』','"':'"',"'":"'",'\x60':'\x60'};
function quotedToken(text,match){
  const closing=literalPairs[text[match.index-1]];
  return Boolean(closing&&text[match.index+match[0].length]===closing);
}
const DEEPSEEK_THOUGHT_BLOCK=/<[|｜](?:begin[_▁]of[_▁](?:thinking|thought)|think(?:ing)?|thoughts?)[|｜]>[\s\S]*?(?:<[|｜](?:end[_▁]of[_▁](?:thinking|thought)|\/(?:think(?:ing)?|thoughts?))[|｜]>|$)/gi;
const DEEPSEEK_ORPHAN_CLOSE=/<[|｜](?:end[_▁]of[_▁](?:thinking|thought)|\/(?:think(?:ing)?|thoughts?))[|｜]>/gi;
const DEEPSEEK_SOLUTION_WRAP=/<[|｜](?:begin|end)[_▁]of[_▁]solution[|｜]>/gi;
const GEMMA_THOUGHT_BLOCK=/(?:<unused94>|<\|channel>)\s*thought\b[\s\S]*?(?:<unused95>|<channel\|>|$)/gi;
const HARMONY_ANALYSIS_BLOCK=/(?:<\|start\|>assistant)?<\|channel\|>analysis(?:<\|message\|>)?[\s\S]*?(?:<\|end\|>|(?=<\|channel\|>final)|$)/gi;
const HARMONY_CONTROL_WRAP=/<\|start\|>assistant|<\|channel\|>final|<\|message\|>|<\|end\|>|<\|return\|>/gi;
// Stream only phase changes to the phone. Keep at most one unfinished tag name,
// even if a reasoning model produces a very long monologue before the reply.
const thoughtPrefixes=thoughtNames.flatMap(name=>['<'+name,'</'+name]);
const streamMarker=new RegExp('^<(/?)(?:'+THOUGHT_NAMES+')(?=[\\s/>])','i');
const maxThoughtPrefix=Math.max(...thoughtPrefixes.map(prefix=>prefix.length));
function streamProgress(report){
  let tail='',depth=0,skipTag='',tagLastChar='',phase='';
  function show(next){if(phase!==next&&phase!=='writing'){phase=next;report(next);}}
  return event=>{
    if(!event.text||phase==='writing')return;
    if(event.type==='reasoning'){show('reasoning');return;}
    let text=tail+event.text;tail='';
    while(text){
      if(skipTag){
        const end=text.indexOf('>');
        if(end<0){if(text)tagLastChar=text.at(-1);return;}
        const beforeClose=end>0?text[end-1]:tagLastChar;
        if(skipTag==='open'&&beforeClose==='/')depth=Math.max(0,depth-1);
        skipTag='';tagLastChar='';text=text.slice(end+1);continue;
      }
      const at=text.indexOf('<'),plain=at<0?text:text.slice(0,at);
      if(!depth&&plain.trim()){show('writing');return;}
      if(at<0)return;
      text=text.slice(at);
      const marker=streamMarker.exec(text);
      if(!marker){
        if(text.length<=maxThoughtPrefix&&thoughtPrefixes.some(prefix=>prefix.startsWith(text.toLowerCase()))){tail=text;return;}
        if(!depth){show('writing');return;}
        text=text.slice(1);continue;
      }
      show('reasoning');depth=marker[1]?Math.max(0,depth-1):depth+1;
      skipTag=marker[1]?'close':'open';tagLastChar='';text=text.slice(marker[0].length);
    }
  };
}
const FENCED_THOUGHT=/^[ \t]*\x60{3}(?:think(?:ing)?|thoughts?|reasoning(?:_content)?|analysis|reflection|inner_thoughts?|internal_thoughts?|scratchpad|cot)\b[^\n]*\n[\s\S]*?(?:^[ \t]*\x60{3}[ \t]*(?:\r?\n|$)|(?![\s\S]))/gim;
function stripVendorThoughts(text){
  let out=text.replace(DEEPSEEK_THOUGHT_BLOCK,'');
  let lastEnd=-1,m;
  DEEPSEEK_ORPHAN_CLOSE.lastIndex=0;
  while((m=DEEPSEEK_ORPHAN_CLOSE.exec(out)))lastEnd=m.index+m[0].length;
  if(lastEnd>=0)out=out.slice(lastEnd);
  out=out.replace(DEEPSEEK_SOLUTION_WRAP,'');
  out=out.replace(GEMMA_THOUGHT_BLOCK,'');
  if(out.includes('<|channel|>')){
    out=out.replace(HARMONY_ANALYSIS_BLOCK,'').replace(HARMONY_CONTROL_WRAP,'');
  }
  if(out.includes('【/思考】'))out=out.replace(/【思考】[\s\S]*?【\/思考】/g,'');
  return out;
}
// Only explicit protocol markers can separate thought content from dialogue.
function withoutThoughtTags(text){
  const source=stripVendorThoughts(String(text||''));
  let visible='',depth=0,cursor=0;
  UNIFIED_THOUGHT_TAG.lastIndex=0;
  for(const match of source.matchAll(UNIFIED_THOUGHT_TAG)){
    if(!depth&&quotedToken(source,match))continue;
    const token=match[0],isClose=token[1]==='/';
    if(!isClose&&token.startsWith('<')&&/\/>$/.test(token)){
      if(depth===0)visible+=source.slice(cursor,match.index);
      cursor=match.index+token.length;continue;
    }
    if(isClose){
      // An orphan closing tag means the upstream omitted the opening tag; discard leaked thinking before it.
      if(depth===0)visible='';
      else depth--;
    }else{
      if(depth===0)visible+=source.slice(cursor,match.index);
      depth++;
    }
    cursor=match.index+token.length;
  }
  if(depth===0)visible+=source.slice(cursor);
  // A response may stop while writing the opening tag itself.
  visible=visible.replace(/<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?$/i,'').replace(/<tho(?:u(?:g(?:h(?:t(?:s)?)?)?)?)?$/i,'');
  return visible.replace(/^\uFEFF/,'').replace(FENCED_THOUGHT,'');
}
function hasExplicitThoughtMarkup(text){
  const raw=String(text||'');
  if(!raw.trim())return false;
  for(const token of raw.matchAll(UNIFIED_THOUGHT_TAG))if(!quotedToken(raw,token))return true;
  if(raw.search(DEEPSEEK_THOUGHT_BLOCK)>=0)return true;
  if(raw.search(DEEPSEEK_ORPHAN_CLOSE)>=0)return true;
  if(raw.search(GEMMA_THOUGHT_BLOCK)>=0)return true;
  if(raw.includes('<|channel|>')&&raw.search(HARMONY_ANALYSIS_BLOCK)>=0)return true;
  if(raw.includes('【/思考】')&&/【思考】[\s\S]*?【\/思考】/.test(raw))return true;
  return raw.replace(/^\uFEFF/,'').search(FENCED_THOUGHT)>=0;
}
// Legacy prose classifiers remain disabled. Only the structured filters above apply.
function leakedThought(){return false;}
// Markers the engine injects into the prompt (media/moment/photo ids). They must never surface in a reply.
const INTERNAL_MARKER=/[\[［【][ \t]*(?:(?:媒体|动态|照片)[ \t]*(?:编号|ID)[ \t]*[:：][^\]］】\r\n]*|动态[ \t]*#\d+)[\]］】]?/gi;
function stripInternalMarkers(text){return text.replace(INTERNAL_MARKER,'');}
const foreignName='(?:英[语文]|日[语文]|法[语文]|德[语文]|西班牙[语文]|俄[语文]|韩[语文]|外[语文]|English|Japanese|French|Spanish|German|Korean|Russian)';
const foreignMode=new RegExp('(?:用|讲|说|学(?:习)?|练(?:习)?|翻译成|译成|改成|切换到|教(?:我)?)\\s*'+foreignName+'|'+foreignName+'\\s*(?:对话|交流|聊天|回复|回答|教学|口语|老师|故事)|\\b(?:speak|write|reply|respond|chat|learn|practice|translate)\\b[^.!?\\n]{0,32}\\b'+foreignName+'\\b','i');
const CJK=/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u;
// Local projection metadata: the provider receives only the joined string.
const joinedSources=new WeakMap();
function lastUserText(messages){
  const user=messages.findLast(m=>m.role==='user');
  return rawText(joinedSources.get(user)?.at(-1)||user).replace(/<turn_context\b[^>]*>[\s\S]*?<\/turn_context>/gi,'');
}
function languageContext(role,messages){
  const users=messages.filter(m=>m.role==='user').map(m=>rawText(m).replace(/<turn_context\b[^>]*>[\s\S]*?<\/turn_context>/gi,''));
  const last=lastUserText(messages);
  return {allowForeign:foreignMode.test(role?.prompt||'')||users.some(t=>foreignMode.test(t))||(!CJK.test(last)&&(last.match(/[a-z]+/gi)||[]).length>=3)||/[\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff]/u.test(last)};
}
function englishDraftIndex(){return -1;}
function leakedReasoning(){return false;}
function beforeLeak(value){return withoutThoughtTags(rawText(value));}
function repeatsRecent(text,messages){
  const parts=rawText(text).split(/[\r\n。！？!?~…]+/).map(part=>part.trim()).filter(Boolean);
  const recent=messages.filter(message=>message.role==='assistant').slice(-6).map(rawText).join('\n');
  return parts.length>0&&parts.every(part=>recent.includes(part));
}
function hasThoughtOutput(message){
  if(!message||typeof message!=='object')return false;
  if(message.reasoning_content||message.reasoning||message.thinking||message.thought||message.reasoning_details)return true;
  const content=message.content;
  if(Array.isArray(content)&&content.some(isThoughtPart))return true;
  const raw=rawText(message);
  return hasExplicitThoughtMarkup(raw);
}
// Only visible response content is inspected. Request metadata stays untouched.
function visibleText(value,messageIds){
  const text=withoutThoughtTags(rawText(value));
  return stripInternalMarkers(stripMessageNumbers(text,messageIds)).trim();
}
module.exports={isThoughtPart,joinedSources,lastUserText,languageContext,englishDraftIndex,streamProgress,internalIds,dialogueNames,stripInlineMediaMarkers,filterDialogue,dialogueText,visibleText,withoutThoughtTags,hasThoughtOutput,leakedThought,leakedReasoning,beforeLeak,repeatsRecent,stripMessageNumbers,stripInternalMarkers,conversationMessageIds};
