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
  return callPattern.test(line)||/[\[【]工具执行记录[\]】]|<\/?(?:tool_call|function_call|tool_result|invoke)\b|^\s*\{\s*"tool_calls"\s*:|^\s*\{\s*"name"\s*:.*"arguments"\s*:/i.test(line);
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
function filterDialogue(value,context){
  const raw=withoutThoughtTags(rawText(value)).replace(/<(system_reminder|turn_context)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');let toolEcho=false;
  const names=Array.isArray(context?.names)?context.names:[];
  const dropTool=line=>{if(!isToolLine(line))return false;toolEcho=true;return true;};
  const blocks=raw.replace(/\x60\x60\x60[^\n]*\n[\s\S]*?(?:\x60\x60\x60|$)/g,code=>dropTool(code)||code.split('\n').some(dropTool)?'[工具执行记录]':code)
    .replace(/<(tool_call|function_call|tool_result|invoke)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,block=>{toolEcho=true;return '[工具执行记录]';});
  const lines=blocks.split(/\r?\n/).filter(line=>!dropTool(line)&&!(/[\[【]系统(?:事实|记录)[\]】]|[（(]注：该条仅以普通文字发出，未发送语音[）)]|^\s*(?:内容情绪|声音情绪)[:：]/.test(line)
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
function rawText(value){
  const content=typeof value==='string'?value:value?.content;
  return Array.isArray(content)?content.filter(part=>part&&typeof part==='object'&&(part.type==='text'||part.type==='output_text')&&typeof part.text==='string'&&part.thought!==true&&part.thinking!==true).map(part=>part.text).join('\n'):typeof content==='string'?content:'';
}
const THOUGHT_NAMES='think(?:ing)?|thoughts?|reasoning|reflection|inner_thoughts?|scratchpad|cot';
const THOUGHT_TAG=new RegExp('<(?:'+THOUGHT_NAMES+')\\b[^>]*(?:>|$)|<\\/(?:'+THOUGHT_NAMES+')\\s*>','gi');
// Stream only phase changes to the phone. Keep at most one unfinished tag name,
// even if a reasoning model produces a very long monologue before the reply.
const thoughtPrefixes=['think','thinking','thought','thoughts','reasoning','reflection','inner_thought','inner_thoughts','scratchpad','cot'].flatMap(name=>['<'+name,'</'+name]);
function streamProgress(report){
  let tail='',depth=0,skipTag=false,phase='';
  function show(next){if(phase!==next&&phase!=='writing'){phase=next;report(next);}}
  return event=>{
    if(!event.text||phase==='writing')return;
    if(event.type==='reasoning'){show('reasoning');return;}
    let text=tail+event.text;tail='';
    while(text){
      if(skipTag){
        const end=text.indexOf('>');if(end<0)return;
        skipTag=false;text=text.slice(end+1);continue;
      }
      const at=text.indexOf('<'),plain=at<0?text:text.slice(0,at);
      if(!depth&&plain.trim()){show('writing');return;}
      if(at<0)return;
      text=text.slice(at);
      const marker=/^<(\/?)(?:thinking|think|thoughts|thought|reasoning|reflection|inner_thoughts|inner_thought|scratchpad|cot)(?=[\s/>])/i.exec(text);
      if(!marker){
        if(text.length<=16&&thoughtPrefixes.some(prefix=>prefix.startsWith(text.toLowerCase()))){tail=text;return;}
        if(!depth){show('writing');return;}
        text=text.slice(1);continue;
      }
      show('reasoning');depth=marker[1]?Math.max(0,depth-1):depth+1;
      skipTag=true;text=text.slice(marker[0].length);
    }
  };
}
const LEADING_FENCED_THOUGHT=/^\s*```(?:think(?:ing)?|thoughts?|reasoning|reflection|scratchpad|cot)\b[^\n]*\n[\s\S]*?(?:\n```[ \t]*(?:\r?\n|$)|$)/i;
function stripBracketThoughts(text){
  let out=text.replace(/<\|(?:think(?:ing)?|thoughts?)\|>[\s\S]*?(?:<\|\/(?:think(?:ing)?|thoughts?)\|>|$)/gi,'');
  out=out.replace(/\[(?:think(?:ing)?|thoughts?)\][\s\S]*?(?:\[\/(?:think(?:ing)?|thoughts?)\]|$)/gi,'');
  const orphanClose=/\[\/(?:think(?:ing)?|thoughts?)\]|<\|\/(?:think(?:ing)?|thoughts?)\|>/gi;
  let lastEnd=-1,m;
  while((m=orphanClose.exec(out)))lastEnd=m.index+m[0].length;
  return lastEnd>=0?out.slice(lastEnd):out;
}
function stripLeadingThoughtWrappers(text){
  let out=text.replace(/^\uFEFF/,'');
  for(let i=0;i<3;i++){
    const next=out.replace(LEADING_FENCED_THOUGHT,'');
    if(next===out)break;
    out=next;
  }
  return out;
}
function withoutThoughtTags(text){
  let visible='',depth=0,cursor=0;
  for(const match of text.matchAll(THOUGHT_TAG)){
    if(match[0].startsWith('</')){
      // An orphan closing tag means the upstream omitted the opening tag; discard leaked thinking before it.
      if(depth===0)visible='';
      else depth--;
    }else{
      if(depth===0)visible+=text.slice(cursor,match.index);
      depth++;
    }
    cursor=match.index+match[0].length;
  }
  if(depth===0)visible+=text.slice(cursor);
  // A response may stop while writing the opening tag itself.
  visible=visible.replace(/<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?$/i,'').replace(/<tho(?:u(?:g(?:h(?:t(?:s)?)?)?)?)?$/i,'');
  visible=stripBracketThoughts(visible);
  return stripLeadingThoughtWrappers(visible);
}
// Align with AstrBot: only strip explicit structured thought fields/tags; never guess plain-text prose.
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
  if(Array.isArray(content)&&content.some(part=>part&&typeof part==='object'&&(part.thought===true||part.thinking===true||part.type==='thinking'||part.type==='reasoning')))return true;
  const raw=rawText(message);
  return Boolean(raw.trim()&&!withoutThoughtTags(raw).trim());
}
// Only visible response content is inspected. Request metadata stays untouched.
function visibleText(value,messageIds){
  const text=withoutThoughtTags(rawText(value));
  return stripInternalMarkers(stripMessageNumbers(text.replace(new RegExp('<\\/(?:'+THOUGHT_NAMES+')\\s*>','gi'),''),messageIds)).trim();
}
module.exports={joinedSources,lastUserText,languageContext,englishDraftIndex,streamProgress,internalIds,dialogueNames,stripInlineMediaMarkers,filterDialogue,dialogueText,visibleText,hasThoughtOutput,leakedThought,leakedReasoning,beforeLeak,repeatsRecent,stripMessageNumbers,stripInternalMarkers,conversationMessageIds};
