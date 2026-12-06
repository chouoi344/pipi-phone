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
    const legacy=['send_selfie','generate_image','send_image','search_stickers'];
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
function filterDialogue(value,context){
  const raw=withoutThoughtTags(rawText(value)).replace(/<(system_reminder|turn_context)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'');let toolEcho=false;
  const names=Array.isArray(context?.names)?context.names:[];
  const dropTool=line=>{if(!isToolLine(line))return false;toolEcho=true;return true;};
  const blocks=raw.replace(/\x60\x60\x60[^\n]*\n[\s\S]*?(?:\x60\x60\x60|$)/g,code=>dropTool(code)||code.split('\n').some(dropTool)?'[工具执行记录]':code)
    .replace(/<(tool_call|function_call|tool_result|invoke)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,block=>{toolEcho=true;return '[工具执行记录]';});
  const lines=blocks.split(/\r?\n/).filter(line=>!dropTool(line)&&!(/[\[【]系统(?:事实|记录)[\]】]|[（(]注：该条仅以普通文字发出，未发送语音[）)]|^\s*(?:内容情绪|声音情绪)[:：]/.test(line)
    ||/(?:你|我|用户)发出(?:红包|转账)[:：]/.test(line)&&/当前状态|款项编号|祝福语|说明[:：]/.test(line)
    ||/^\s*(?:\[合并转发\]|（(?:图片|表情包|语音)）)\s*$/.test(line)
    ||/^\s*(?:[\[【［]\s*(?:发了一个红包|转账|语音)\s*[\]】］]\s*)+$/u.test(line)||isPatEchoLine(line,names)));
  return {text:lines.join('\n').replace(/[\[［]\s*语音\s*[\]］]/gu,'').trim(),toolEcho};
}
function dialogueText(value,ids,context){
  return leakedThought(value)?'':visibleText(filterDialogue(value,context).text,ids);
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
const LEADING_QUOTE_THOUGHT=/^\s*>\s*\*{0,2}(?:Thinking(?:\s+Process)?|Thought(?:\s+Process)?|Thoughts?|Reasoning|思考过程?|内心独白|推理过程)\*{0,2}[ \t]*[.:：…]*[ \t]*(?:\r?\n>[^\n]*)*(?:\r?\n[ \t]*\r?\n|$)/i;
const LEADING_THOUGHT_HEADER=/^(?:(?:#{1,4}[ \t]+)?\*{0,2}(?:_?thoughts?|thinking[ \t]+process|thought[ \t]+process|internal[ \t]+monologue|chain[ \t]+of[ \t]+thought|reasoning|思考过程|内心思考|内心独白|推理过程)\*{0,2}[ \t]*[:：]?[ \t]*(?:\r?\n|$)|【(?:思考过程|内心独白|推理过程)】[ \t]*(?:\r?\n|$)|_thought\b|(?:1\.\s*)?\*{0,2}Analyze the (?:User'?s? )?(?:Request|Input|Message|Prompt|Context)\*{0,2}[ \t]*[:：])/i;
const FINAL_REPLY_DIVIDER=/(?:^|\r?\n)[ \t]*(?:#{1,4}[ \t]+)?\*{0,2}(?:Final[ \t]+(?:Response|Reply|Answer|Output|Message)|Actual[ \t]+(?:Response|Reply)|Response|Reply|最终回复|正式回复|回复正文|直接回复)\*{0,2}[ \t]*[:：][ \t]*(?:\r?\n|$)/gi;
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
    const next=out.replace(LEADING_FENCED_THOUGHT,'').replace(LEADING_QUOTE_THOUGHT,'');
    if(next===out)break;
    out=next;
  }
  return out;
}
function extractAfterLeadingThought(text){
  const trimmed=text.trimStart();
  if(!LEADING_THOUGHT_HEADER.test(trimmed))return text;
  let cut=-1,m;
  FINAL_REPLY_DIVIDER.lastIndex=0;
  while((m=FINAL_REPLY_DIVIDER.exec(trimmed)))cut=m.index+m[0].length;
  if(cut>=0){
    const candidate=trimmed.slice(cut).trim();
    if(candidate&&!LEADING_THOUGHT_HEADER.test(candidate)&&!hasReasoningFingerprint(candidate,{allowForeign:true}))return candidate;
  }
  const hrMatches=[...trimmed.matchAll(/\r?\n[ \t]*(?:---+|___+|\*\*\*+)[ \t]*\r?\n/g)];
  if(hrMatches.length){
    const lastHr=hrMatches.at(-1),candidate=trimmed.slice(lastHr.index+lastHr[0].length).trim();
    if(candidate&&!LEADING_THOUGHT_HEADER.test(candidate)&&!hasReasoningFingerprint(candidate,{allowForeign:true}))return candidate;
  }
  return text;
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
  visible=stripLeadingThoughtWrappers(visible);
  return extractAfterLeadingThought(visible);
}
// Gemini sometimes returns its reasoning as plain content, starting with a bare "thought" or "Thinking Process:" block.
function leakedThought(value){
  const text=withoutThoughtTags(rawText(value)).replace(/^\uFEFF/,'').trimStart();
  return LEADING_THOUGHT_HEADER.test(text);
}
// Markers the engine injects into the prompt (media/moment/photo ids). They must never surface in a reply.
const INTERNAL_MARKER=/[\[［【][ \t]*(?:媒体|动态|照片)[ \t]*(?:编号|ID)[ \t]*[:：][^\]］】\r\n]*[\]］】]?/gi;
function stripInternalMarkers(text){return text.replace(INTERNAL_MARKER,'');}
// Fingerprints of reasoning that collapsed into visible content without a thought tag or leading marker.
// Each is something a role never says in chat: an injected id marker, the image-retry instruction, or tool-call syntax.
const REASONING_LEAK=[
  /[\[［【][ \t]*(?:媒体|动态|照片)[ \t]*(?:编号|ID)[ \t]*[:：]/i,
  /不要说已发出失败的照片|不要再次拍摄/,
  /(?:^|[^A-Za-z0-9_])(?:send_selfie|generate_image|send_image|send_photo|send_voice|send_sticker|select_message_targets)[ \t]*\(/,
  /(?:^|[^A-Za-z0-9_])action[ \t]*[:：][ \t]*["'“”']?(?:resend|continue|generate)(?![A-Za-z0-9_])/i,
  // Echoes of the injected instruction and drafting notes about one's own reply.
  /不要提到模型、接口|[（(]?工具要求[:：]|按你自己的人设/i,
  /(?:^|\n)[ \t]*(?:检查)?(?:句子设计|气泡断句|去 ?AI ?味)(?:[ \t]*[:：]|[ \t]*$)/im,
  // Parenthetical meta-auditing of persona or tool constraints leaked into dialogue.
  /[（(][^）)\r\n]{4,}(?:语音已发|不重复(?:内容|台词)|人设(?:是|不|要求)|贴合人设|违反了[“"「]|这轮必须|本轮(?:不|只|必须|无需)|只补一句|改个味儿)[^）)\r\n]*[）)]/,
  // Planning about the other person in the third person; in chat the role says 你.
  /不对[，,][ \t]*(?:她|他)(?:肯定|应该|其实)(?:想|要|会)(?=[^\n]*(?:这轮|系统|工具|人设|用户的输入))/,
  /下一?轮(?:她|他|对方|用户)(?:肯定|应该|会)(?=[^\n]*(?:这轮|系统|工具|人设|用户的输入))/,
  // Reasoning opens a line by naming "the user"; chat lines rarely start that way.
  /(?:^|\n)[ \t]*(?:用户(?:想要|希望|要求|让我|在问|问我|刚才)|the user (?:wants|asked|is asking|requested)\b)/i,
  // English/Chinese Gemini relay Chain-of-Thought headings and structured meta-planning.
  /(?:^|\n)[ \t]*(?:#{1,4}[ \t]+)?\*{0,2}(?:Thinking Process|Thought Process|Internal Monologue|Chain of Thought)\*{0,2}[ \t]*[:：]/i,
  /(?:^|\n)[ \t]*(?:\d+\.\s*)?\*{0,2}(?:Analyze the (?:User'?s? )?(?:Request|Input|Message|Prompt|Context)|Determine (?:Persona|Tone|Response|Strategy)|Persona(?:\/Tone)? (?:Check|Analysis)|Constraint(?:s)? Check|Tool(?: Use)? Check|Draft(?:ing)?(?: the)? Response|Formulate Response)\*{0,2}[ \t]*[:：]/i,
  /(?:^|\n)[ \t]*(?:Okay,?\s+)?let'?s\s+(?:respond|reply|draft\s+a\s+(?:natural|casual|brief)?\s*(?:response|reply))\s+(?:in character|as the character|following the persona|without breaking character)\b/i,
  /(?:^|\n)[ \t]*(?:思考过程|内心思考|内心独白|推理过程)[ \t]*[:：]/,
  /现在你要回复/,
  /注意当前上下文/,
  /规则里(?:说|写)了?[“"「](?:线上聊天|只使用本次会话提供的信息|不要复述|不能再次使用工具)/,
  // This timestamp is also perfectly ordinary dialogue. Only use it as a cut
  // point when the model follows it by an explicit instruction to compose a reply.
  /(?:^|\n)[ \t]*今天[（(]\d{4}-\d{2}-\d{2}[）)][^\n]*发来(?:了)?消息[:：][^\n]*\r?\n[ \t]*现在你要回复/,
  /\b(?:system_reminder|turn_context|character_life|life_rules)\b/i,
];
// High-confidence fragments in current and historical model transcripts. This
// list stays independent of prompt templates, including those in older backups.
const ruleEchoes=[
  '只使用本次会话提供的信息','不输出内部推理、分析或工具计划',
  '消息编号只用于调用工具','系统卡片或灰底提示会自动显示',
  '红包、转账、拍一拍必须调用对应动作','不要回应、复述或引用',
  '以 [系统记录] 开头的是系统事实','不要复述系统标签或内部编号',
  '不要在正文中模拟拍一拍或撤回通知'
];
function ruleEchoIndex(text){
  let first=-1;
  for(const phrase of ruleEchoes){
    const at=text.indexOf(phrase);
    if(at>=0 && (first<0 || at<first))first=at;
  }
  return first;
}
const foreignName='(?:英[语文]|日[语文]|法[语文]|德[语文]|西班牙[语文]|俄[语文]|韩[语文]|外[语文]|English|Japanese|French|Spanish|German|Korean|Russian)';
const foreignMode=new RegExp('(?:用|讲|说|学(?:习)?|练(?:习)?|翻译成|译成|改成|切换到|教(?:我)?)\\s*'+foreignName+'|'+foreignName+'\\s*(?:对话|交流|聊天|回复|回答|教学|口语|老师|故事)|\\b(?:speak|write|reply|respond|chat|learn|practice|translate)\\b[^.!?\\n]{0,32}\\b'+foreignName+'\\b','i');
const GERUND_HEAD=/^(?:#{1,4}[ \t]+)?\*\*\s*(?:Considering|Analy[sz]ing|Drafting|Crafting|Planning|Evaluating|Reflecting|Formulating|Composing|Examining|Assessing|Determining|Reviewing|Refining|Interpreting|Structuring|Deciding)\b[A-Za-z' \t-]{0,60}\*\*\s*$/;
const CUE=/\b(?:my (?:answer|reply|response)|(?:the|this) (?:response|reply) (?:should|must|needs? to)|(?:the|this) (?:character|persona|prompt|user(?:'s|’s)? (?:request|message))|(?:stay|staying|remain) (?:in character|consistent with)|(?:write|draft|craft|formulate|compose|generate|plan) (?:the|a|my|an) (?:\w+ ){0,2}(?:reply|answer|response)|(?:I|we) (?:need to|should|must|have to) (?:analy[sz]e|respond|reply|consider|determine|assess|phrase|address))\b/gi;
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
function englishDraftIndex(text,ctx){
  if(ctx?.allowForeign)return -1;
  let off=0,heading=-1,start=-1,count=0,words=0,cues=0;
  for(const line of text.split('\n')){
    const t=line.trim(),index=off+line.indexOf(t);off+=line.length+1;if(!t)continue;
    const n=(t.match(/[A-Za-z]+/g)||[]).length;
    if(!CJK.test(t)&&n>=6){
      if(heading>=0)return heading;
      if(!count)start=index;
      count++;words+=n;cues+=(t.match(CUE)||[]).length;
      if(count>=2&&words>=18&&cues>=2)return start;
    }else{count=words=cues=0;}
    heading=GERUND_HEAD.test(t)?index:-1;
  }
  return -1;
}
function hasReasoningFingerprint(text,ctx){
  return REASONING_LEAK.some(re=>re.test(text))||ruleEchoIndex(text)>=0||englishDraftIndex(text,ctx)>=0;
}
function leakedReasoning(value,ctx){
  const text=withoutThoughtTags(rawText(value));
  return hasReasoningFingerprint(text,ctx);
}
// Keep the clean dialogue that came before the first reasoning fingerprint.
// The cut moves back to the last line or sentence end so no half sentence is sent.
function beforeLeak(value,ctx){
  const text=withoutThoughtTags(rawText(value));let cut=ruleEchoIndex(text);
  const draft=englishDraftIndex(text,ctx);if(draft>=0&&(cut<0||draft<cut))cut=draft;
  for(const re of REASONING_LEAK){const m=re.exec(text);if(m&&(cut<0||m.index<cut))cut=m.index;}
  if(cut<0)return text;
  const head=text.slice(0,cut),end=Math.max(...['\n','。','！','？','!','?','~','～','…'].map(c=>head.lastIndexOf(c)));
  return end<0?'':head.slice(0,end+1).trim();
}
function repeatsRecent(text,messages){
  const parts=rawText(text).split(/[\r\n。！？!?~…]+/).map(part=>part.trim()).filter(Boolean);
  const recent=messages.filter(message=>message.role==='assistant').slice(-6).map(rawText).join('\n');
  return parts.length>0&&parts.every(part=>recent.includes(part));
}
// Only visible response content is inspected. Request metadata stays untouched.
function visibleText(value,messageIds){
  if(leakedThought(value))return '';
  const text=withoutThoughtTags(rawText(value));
  return stripInternalMarkers(stripMessageNumbers(text.replace(new RegExp('<\\/(?:'+THOUGHT_NAMES+')\\s*>','gi'),''),messageIds)).trim();
}
module.exports={joinedSources,lastUserText,languageContext,englishDraftIndex,streamProgress,internalIds,dialogueNames,filterDialogue,dialogueText,visibleText,leakedThought,leakedReasoning,beforeLeak,repeatsRecent,stripMessageNumbers,stripInternalMarkers,conversationMessageIds};
