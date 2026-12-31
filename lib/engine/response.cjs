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
    const legacy=['send_selfie','generate_image','send_image','life_action','wallet_action','memory_action'];
    const names=registry.toolOrder.concat(legacy,registry.modules.flatMap(m=>m.tools.flatMap(group=>group.definitions?group.definitions(null,null,null,true):[group])).map(t=>t.function.name));
    const name='(?:'+names.join('|')+')';
    callPattern=new RegExp('(?:\\b'+name+'\\s*[({]|调用\\s*'+name+'\\b|["\\x27]name["\\x27]\\s*:\\s*["\\x27]'+name+'["\\x27])','i');
  }
  const unquoted=line.replace(/[\[【]工具执行记录[\]】]|<\/?(?:tool_call|function_call|tool_result|invoke)>/gi,(token,i)=>isQuoted(line,i,token)?'':token);
  return callPattern.test(line)||/[\[【]工具执行记录[\]】]|<\/?(?:tool_call|function_call|tool_result|invoke)\b|^\s*\{\s*"(?:tool_calls|function_call)"\s*:|^\s*\{\s*"name"\s*:.*"arguments"\s*:/i.test(unquoted);
}
function escapeRegex(value){
  return String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}
function dialogueNames(state,roleId){
  if(!state)return [];
  const role=state.roles?.find(r=>r.id===roleId);
  const seen=new Set();
  for(const raw of [state.profile?.name,role?.name,role?.remark]){
    const clean=String(raw||'').trim();
    if(clean&&clean.length<=24)seen.add(clean);
  }
  return [...seen].sort((a,b)=>b.length-a.length);
}
function isPatEchoLine(line,names=[]){
  const raw=String(line||'').trim();
  if(!raw)return false;
  const hasBang=/[!！]$/.test(raw);
  const trimmed=raw.replace(/[。.!！]+$/u,'');
  if(!trimmed)return false;
  if(/^(?:用户拍了拍(?:你|自己)|你拍了拍用户)(?:的.+)?$/.test(trimmed))return true;
  if(/^[“"「][^”"」\r\n]{1,24}[”"」]撤回了一条消息$/.test(trimmed))return true;
  if(/^(?:我|你|用户|角色|TA|他|她)撤回了一条消息$/.test(trimmed))return true;
  if(/[？?。]|(?:干嘛|干什么|干啥|怎么了|为什么|为啥|吗|么|呢)\s*[！!.~～]*$/.test(trimmed))return false;
  if(/^[“"「][^”"」\r\n]{1,24}[”"」]拍了拍(?:我|你|自己|[“"「][^”"」\r\n]{1,24}[”"」])(?:$|的[^\r\n]{1,48}|(?:并|说|一下|两下|轻轻|用力)[^\r\n]{1,48})$/.test(trimmed))return true;
  if(/^(?:我|你|用户)拍了拍[“"「][^”"」\r\n]{1,24}[”"」](?:$|的[^\r\n]{1,48}|(?:并|说|一下|两下|轻轻|用力)[^\r\n]{1,48})$/.test(trimmed))return true;
  if(hasBang)return false;
  if(/^(?:我|你)拍了拍(?:我|你|自己)(?:$|的[^，,。？?\r\n]{1,40})$/.test(trimmed))return true;
  if(names.length){
    const nameGroup=names.map(escapeRegex).join('|');
    const actor='(?:我|你|用户|角色|TA|他|她|(?:'+nameGroup+'))';
    const target='(?:我|你|自己|用户|角色|TA|他|她|(?:'+nameGroup+'))';
    if(new RegExp('^'+actor+'撤回了一条消息$').test(trimmed))return true;
    if(new RegExp('^'+actor+'拍了拍'+target+'(?:$|的[^，,。？?\\r\\n]{1,48}|(?:并|说|一下|两下|轻轻|用力)[^，,。？?\\r\\n]{1,48})$').test(trimmed))return true;
  }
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
// The schedule is a nested slot, so a model can copy it without the outer
// turn_context. History has no live slots: require the generator's distinctive
// header there, never just a user mentioning the name or an old life_rules tag.
function stripPromptEchoes(text,context){
  for(const block of context?.internalBlocks||[]){
    if(block&&text.includes(block))text=text.replaceAll(block,'');
  }
  // A schedule echo is a completed provider response. Apply this new local
  // projection after the existing empty-response/retry check, never before it.
  return stripBlocks(text,context?.providerCheck?/<(\/?)(system_reminder|turn_context|message_time)\b[^>]*>/gi:
    /<(\/?)(system_reminder|turn_context|message_time|character_life)\b[^>]*>/gi);
}
function stripBlocks(text,pattern,onDrop){
  let output='',cursor=0,open='',start=0;
  for(const match of text.matchAll(pattern)){
    const [token,closing,name]=match,tag=name.toLowerCase();
    if(isQuoted(text,match.index,token))continue;
    if(open){
      if(closing&&tag===open){
        cursor=match.index+token.length;
        if(onDrop)output+=onDrop(start,cursor);
        open='';
      }
    }else if(!closing){
      if(tag==='character_life'&&!/^\s*【你此刻的状态（你自己的生活背景，非用户状态，勿生硬报日程）】/u.test(text.slice(match.index+token.length,match.index+token.length+100)))continue;
      open=tag;start=match.index;output+=text.slice(cursor,start);
    }
  }
  if(open)return output+(onDrop?onDrop(start,text.length):'');
  return output+text.slice(cursor);
}
// Restrict unpacking to a complete response envelope. Other structured
// outputs (moment decisions, memory, tool arguments) own their own schemas.
const privateKeys=['reasoning','reasoning_content','reasoning_details','thinking','thought','analysis','thinking_blocks','reasoning_summary','chain_of_thought'];
const publicKeys=['answer','final','final_answer','response','reply','content','text','output_text','message'];
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function envelope(value){
  if(typeof value==='string'){
    const fenced=/^\s*\x60{3}json[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}\s*$/i.exec(value);
    if(fenced)value=fenced[1];
    if(!/^\s*\{/.test(value)||!/"(?:reasoning(?:_content|_details|_summary)?|thinking(?:_blocks)?|thought|analysis|chain_of_thought)"\s*:/.test(value))return;
    try{value=JSON.parse(value);}catch{return;}
  }
  if(!isObject(value)||!privateKeys.some(key=>Object.hasOwn(value,key)))return;
  for(let depth=0;depth<5;depth++){
    const keys=publicKeys.filter(key=>Object.hasOwn(value,key));
    if(Object.keys(value).some(key=>!privateKeys.includes(key)&&!publicKeys.includes(key)&&!['role','type','id'].includes(key)))return;
    if(keys.length!==1)return '';
    value=value[keys[0]];
    if(Array.isArray(value))return rawText({content:value});
    if(typeof value==='string')return value;
    if(!isObject(value))return '';
  }
  return '';
}
function requestedExample(raw,request){
  if(!request||!raw.trim())return false;
  if(/原样|逐字|照抄|一字不改|复述|verbatim|repeat exactly/i.test(request)&&request.includes(raw.trim()))return true;
  return /^\s*(?:\{|\x60{3}json\b)/i.test(raw)&&/(?:示例|例子|样例|样本|调试|原样|example|sample)/i.test(request)&&/\bjson\b|对象|格式|字段/i.test(request);
}
const metaUser=/(?:用户|对方)(?:想要|希望|要求|需要|意图|刚才说|的请求|的意图|的需求)|\b(?:the )?user (?:wants?|asks?|needs?|is asking|requested)\b/i;
const metaSelf=/(?:我|模型)(?:现在|接下来)?(?:需要|应该|应当|必须|应|得|要先|会按照|会根据)|\bI (?:need to|should|must|have to|will)\b/i;
const metaRole=/(?:角色设定|人设|系统(?:角色|指令|提示)|扮演|分析用户|判断用户|用户意图|回复策略|保持.{0,8}语气|按.{0,12}口吻)|\b(?:stay in character|respond as|system (?:role|instructions?|prompt)|roleplay|persona)\b/i;
const metaReply=/(?:回复|回答|回应|答复|扮演|说话|语气)|\b(?:reply|respond|answer|roleplay)\b/i;
const draftLabel=/(?:内部(?:分析|推理|草稿)|思考过程|草稿标记|^草稿|^隐藏(?:推理|内容)|^分析用户(?:输入|意图)|^先分析用户|^reasoning\s*[:：])/i;
function obviousAnalysis(text){
  if(!metaSelf.test(text)||!metaReply.test(text))return false;
  if(metaUser.test(text)&&metaRole.test(text))return true;
  return /用户|人设|角色设定|系统指令|stay in character/i.test(text)&&metaRole.test(text)&&/(?:按|根据|遵守|遵循|保持).{0,18}(?:人设|角色设定|系统指令|口吻)|(?:人设|角色设定).{0,12}(?:回答|回复|说话)|\bstay in character\b/i.test(text);
}
// Long-term material has a stricter threshold than visible dialogue. This
// predicate does not remove ordinary speech or reinterpret a user's own row.
function suspectDraft(value){
  const text=String(value??'');
  return draftLabel.test(text)||obviousAnalysis(text)||envelope(text)!==undefined||
    /(?:我(?:应该|必须|需要|应当)|模型(?:必须|应该)).{0,18}(?:保持简短|[按以用].{0,8}(?:语气|口吻|风格)|遵循|回答用户|回复用户)|\bi (?:must|need to|should) (?:reply|respond|follow|stay in character)\b/i.test(text)||
    metaSelf.test(text)&&(metaRole.test(text)||/(?:回复用户|回应用户|给用户|回答用户|respond to the user)/i.test(text))||
    /(?:^|\n)\s*(?:【(?:分析|思考过程|推理)】|(?:analysis|reasoning|draft)\s*[:：])|(?:按|根据|遵循).{0,12}(?:人设|角色设定).{0,14}(?:回答|回复|说话)/i.test(text);
}
// A model's instruction about how to talk is not evidence of a user preference.
// Match styling against the cited user's own words, never an assistant echo.
function unsupportedMaterial(value,userTexts=[]){
  const text=String(value??'');
  if(suspectDraft(text))return true;
  const style=/(?:用户|对方)(?:明确)?(?:要求|希望|想要|偏好|喜欢)|(?:始终|一直|必须|务必|应该|以后)(?:用|以|保持|按|都要)/;
  for(const line of text.split(/[。！？\n]/u)){
    if(!style.test(line)||!/(?:语气|风格|口吻|人设|回复|回答|说话|称呼)/u.test(line))continue;
    const key=line.replace(/(?:用户|对方|角色|明确|要求|希望|想要|偏好|喜欢|始终|一直|必须|务必|应该|以后|都要|语气|风格|口吻|人设|回复|回答|说话|称呼|使用|[我你以按用的])/gu,'').trim();
    if(!userTexts.some(source=>{
      if(!/(?:请|希望|想要|要求|喜欢|以后|记住|叫我|喊我|称呼|偏好|超爱|爱吃|爱喝|最爱|习惯|不要|别用|别太|对我|用.{1,20}(?:说话|回复|回答|语气|口吻))/u.test(source))return false;
      for(let i=0;i+1<key.length;i++)if(source.includes(key.slice(i,i+2)))return true;
      return !key&&source.includes(line);
    }))return true;
  }
  return false;
}
// Only protocol boundaries can separate private text from a reply. A draft
// heading without a public boundary does not make the next line an answer.
const finalLabel=/^[ \t]*(?:\*\*)?(?:(?:最终|正式)(?:回复|回答|答复|答案)|(?:final|actual|formal)[ \t]+(?:reply|answer|response))(?:\*\*)?[ \t]*[:：](?:\*\*)?[ \t]*/gim;
const privateHeading=/(?:[（(【\[]内部(?:草稿|分析|推理)[）)】\]]|^[ \t]*内部(?:草稿|分析|推理)[ \t]*[:：]|【(?:思考过程|推理过程)】)/mu;
const publicHeading=new RegExp('【(?:最终|正式)(?:回复|回答|答复|答案)】|'+finalLabel.source,'im');
const pairedHeading=/【(?:分析|思考|推理)】|^\s*(?:\*\*)?(?:reasoning|analysis)(?:\*\*)?\s*[:：]/i;
const sectionStart=new RegExp(privateHeading.source+'|'+pairedHeading.source,'imu');
const pendingLabels=['内部草稿','内部分析','内部推理'].flatMap(name=>[
  '（'+name+'）','('+name+')','【'+name+'】','['+name+']',name+'：',name+':'
]).concat(['【分析】','【思考】','【推理】','【思考过程】','【推理过程】'],
  ['正式','最终'].flatMap(kind=>['回复','回答','答复','答案'].flatMap(noun=>['【'+kind+noun+'】',kind+noun+'：',kind+noun+':'])));
// A standalone instruction to produce an in-character answer is never a
// replacement for that answer. Hold the whole message until a real response
// boundary arrives. Do not remove individual sentences or infer a language.
function privateBrief(text){
  if(!text||/^\s*(?:[>{\[]|\x60)/u.test(text))return false;
  // Old relays also sent a role directive as a separate paragraph, or
  // introduced it as a statement of the user's intent. A mere mention
  // of a user or a role, dialogue and questions are not a directive.
  if(/^先分析用户(?:的)?意图[:：。]/u.test(text))return true;
  // A question on a later line does not turn a complete directive into a question.
  const brief=text.trimStart().slice(0,1024).split(/\r?\n(?=[^\n]*[?？])/u,1)[0];
  return (metaUser.test(brief)||/^用户在/.test(brief))&&metaSelf.test(brief)&&metaReply.test(brief)&&
    /(?:我(?:应该|需要|必须|应当|会|得)[^。！？\n]{0,20}(?:人设|角色(?:设定|的语气)|扮演)|\b(?:(?:reply|answer) in character|as the character|stay in character)\b)/i.test(brief)&&
    !/[?？]/u.test(brief);
}
function replySections(text,partial){
  if(!text||/^\s*(?:\{\s*"|\[\s*[\{"])/.test(text))return text;
  // Process each declared private section, even if a relay returned more
  // than one. Never split sentences or guess the language of the answer.
  const parts=[];
  let start;
  while((start=sectionStart.exec(text))){
    const rest=text.slice(start.index+start[0].length);
    const end=publicHeading.exec(rest);
    if(!end&&!partial&&!privateHeading.test(text))break;
    parts.push(text.slice(0,start.index).trimEnd());
    if(!end){text='';break;}
    text=rest.slice(end.index+end[0].length).trimStart();
  }
  text=parts.concat(text).filter(Boolean).join('\n');
  if(partial){
    const at=text.lastIndexOf('\n')+1,tail=text.slice(at).trimStart();
    if(tail&&pendingLabels.some(label=>label.startsWith(tail)))text=text.slice(0,at);
    // A wrapped heading may begin right after a piece of dialogue.
    text=text.replace(/[（(【\[][^\n）)】\]]{0,5}$/u,fragment=>pendingLabels.some(label=>label.startsWith(fragment))?'':fragment);
  }
  // A labelled final response after a model brief is a reliable boundary.
  // Keep legitimate titles inside ordinary conversations and quotations.
  const end=publicHeading.exec(text)||/[。！]\s*((?:正式|最终)(?:回复|回答|答案)[:：])/u.exec(text);
  if(end?.index&&(privateBrief(text.slice(0,end.index))||suspectDraft(text.slice(0,end.index))))text=text.slice(end.index+end[0].length);
  if(privateBrief(text))return '';
  text=text.replace(/^\s*(?:好的[，,]\s*)?根据(?:你的|以上|提供的)?(?:角色设定|人设)[，,]\s*我(?:会|将)[^。！？\n]{0,60}(?:回复|回答)(?:你)?[:：]\s*/u,'');
  // A literal prompt template echoed back by a provider is not dialogue.
  text=text.replace(/^\s*# 角色设定[ \t]*\r?\n[\s\S]*?\n# 用户与关系[ \t]*\r?\n[\s\S]*?\n# 精简对话规范[ \t]*\r?\n[^\n]*只输出角色对话[^\n]*(?:\n|$)/u,'');
  return text.replace(finalLabel,'');
}

// Replace only unambiguous literals while scanning. Markers are local to
// this projection and never leave it, including when the input contains PUA.
function protectLiterals(input){
  const parts=[];
  let marker='\uE000';
  if(input.includes(marker))marker+=require('node:crypto').randomUUID();
  const save=literal=>marker+(parts.push(literal)-1)+'\uE002';
  let text=input.replace(FENCED_THOUGHT,'');
  text=text.replace(/^[ \t]*(\x60{3,}|~{3,})([\w+-]*)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*(?=\r?$)/gm,(block,_,lang)=>{
    if(/^(?:think(?:ing)?|thoughts?|analysis|reasoning(?:_content)?|draft|cot)$/i.test(lang))return '';
    if(/"(?:tool_calls|function_call)"\s*:|<tool_result\b|\[工具执行记录\]/i.test(block)||lang==='json'&&block.split('\n').some(isToolLine))return block;
    return save(block);
  });
  // Preserve quoted speech, including multiline examples of analysis. A
  // complete hidden block still belongs to the protocol, even inside quotes.
  text=text.replace(/\x60[^\x60\n]+\x60|“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"(?:\\.|[^"\\])*"/gu,(literal,index,source)=>{
    if(literal.includes(marker)||!/[<\[【&\n\x60]|内部(?:草稿|分析|推理)|用户|人设|I (?:need|should|must)|\w+\(/i.test(literal))return literal;
    if(/(?:示例|例子|样例|标签|写法|代码|样本|引用|原文|复述|example|literal)/i.test(source.slice(Math.max(0,index-24),index+literal.length+24)))return save(literal);
    if(literal.startsWith('\x60')||!hasExplicitThoughtMarkup(literal))return save(literal);
    return literal;
  });
  text=text.replace(/(?:把|将)\s*<(think|analysis|reasoning)>\s*(?:和|与|到)\s*<\/\1>|(?:拼法为|写作|写成|结束标记是|标签为)\s*<\/(?:think|analysis|reasoning)>/gi,save);
  return {text,restore:value=>parts.length?value.replace(new RegExp(marker+'(\\d+)\\uE002','g'),(_,i)=>parts[i]):value};
}
function authoredText(value,context){
  const raw=rawText(value);
  if(requestedExample(raw,context?.request)&&!privateHeading.test(raw))return raw;
  // Never preview a partly received JSON envelope or a control token.
  if(context?.partial&&(/^\s*(?:\{|\[)/u.test(raw)||/(?:^|\n)\s*\x60{3}/u.test(raw)))return '';
  const unwrapped=envelope(raw);
  const text=withoutThoughtTags(unwrapped??raw,{...context,authored:true});
  // A reply envelope can follow a model-authored label, or be mixed
  // with business fields (for example a public post with a skip flag).
  if(/^[ \t\r\n]*[\[{]/.test(text)&&/"(?:reasoning|thinking|analysis|thought|chain_of_thought)/i.test(text)){
    const answer=envelope(text);
    return answer===undefined?cleanStructuredText(text):withoutThoughtTags(answer,{...context,authored:true});
  }
  return text;
}
// Auxiliary consumers validate their own JSON schemas. Drop private
// metadata before validation, including extensions nested in a result list.
function auxiliaryText(message,options){return cleanStructuredText(visibleText(message),options);}
function cleanStructuredText(text,{rejectDraft=false}={}){
  const fenced=/^\x60{3}(?:json)?\s*\n([\s\S]*?)\n\x60{3}$/i.exec(text);
  const body=fenced?fenced[1]:text;
  if(!/^\s*[\[{]/.test(body))return text;
  let changed=false,value;
  try{
    value=JSON.parse(body,(key,item)=>{
      if(privateKeys.includes(key)){changed=true;return undefined;}
      if(typeof item!=='string')return item;
      // An empty result advances the memory cursor. Reject a draft in a
      // candidate field instead of cleaning it into a successful empty list.
      if(rejectDraft&&suspectDraft(withoutThoughtTags(item)))
        throw Object.assign(new Error('记忆提炼包含疑似草稿，本次未保存。'),{status:502,code:'PROVIDER_RESPONSE',manualRetry:true});
      const clean=withoutThoughtTags(item,{authored:true});
      if(clean!==item)changed=true;
      return clean;
    });
  }catch(error){
    if(error.manualRetry)throw error;
    // A cut-off private envelope cannot safely fall back to literal text.
    if(/^\s*\{\s*"(?:reasoning(?:_content|_details|_summary)?|thinking(?:_blocks)?|thought|analysis|chain_of_thought)"\s*:/.test(body))return '';
    return text;
  }
  return changed?JSON.stringify(value):text;
}
function filterDialogue(value,context){
  return filterAuthored(authoredText(value,context),context);
}
const DIALOGUE_TEXT_KEYS=['text','content','reply','response','message','answer','final','final_answer','output_text'];
const DIALOGUE_META_KEYS=new Set(['medium','mode','channel','type','kind','format','modality','role','sender','emotion','tone','mood','id','action','voice','lang','language']);
const DIALOGUE_MEDIUM_VALUES=new Set(['text','message','chat','reply','plain','prose','voice','speech','assistant','say','send_text','send_message','none','normal','dialogue']);
const DIALOGUE_SINGLE_WRAPPER_KEYS=new Set(['reply','response','answer','final_answer','output_text']);
function extractDialogueObject(obj){
  if(!isObject(obj))return undefined;
  const keys=Object.keys(obj);
  if(!keys.length)return undefined;
  if(keys.some(k=>!DIALOGUE_TEXT_KEYS.includes(k)&&!DIALOGUE_META_KEYS.has(k)&&!privateKeys.includes(k)))return undefined;
  for(const mk of ['medium','mode','channel','type','kind','format','modality']){
    if(Object.hasOwn(obj,mk)&&typeof obj[mk]==='string'&&!DIALOGUE_MEDIUM_VALUES.has(obj[mk].trim().toLowerCase()))return undefined;
  }
  const hasMeta=keys.some(k=>DIALOGUE_META_KEYS.has(k)||privateKeys.includes(k));
  const textFields=DIALOGUE_TEXT_KEYS.filter(k=>Object.hasOwn(obj,k)&&typeof obj[k]==='string'&&obj[k].trim());
  if(textFields.length!==1)return undefined;
  if(!hasMeta&&!(keys.length===1&&DIALOGUE_SINGLE_WRAPPER_KEYS.has(textFields[0])))return undefined;
  return obj[textFields[0]];
}
function unwrapDialogueEnvelope(text,context){
  const raw=String(text??'');
  if(!raw.trim()||requestedExample(raw,context?.request))return raw;
  const trimmed=raw.trim();
  const fenced=/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(trimmed);
  const body=(fenced?fenced[1]:trimmed).trim();
  if(!/^[{\[]/.test(body))return raw;
  try{
    const parsed=JSON.parse(body);
    if(Array.isArray(parsed)){
      if(parsed.length<1||parsed.length>10)return raw;
      const parts=parsed.map(extractDialogueObject);
      if(parts.every(p=>typeof p==='string'&&p.trim()))return parts.join('\n');
      return raw;
    }
    const inner=extractDialogueObject(parsed);
    if(typeof inner==='string')return inner;
    return raw;
  }catch{
    const truncated=/^\{\s*"(?:medium|mode|channel|type)"\s*:\s*"(?:text|message|chat|reply)"\s*,\s*"(?:text|content|reply|message)"\s*:\s*"((?:\\.|[^"\\])+)"\s*\}?$/s.exec(body)
      ||/^\{\s*"(?:text|content|reply|message)"\s*:\s*"((?:\\.|[^"\\])+)"\s*,\s*"(?:medium|mode|channel|type)"\s*:\s*"(?:text|message|chat|reply)"\s*\}?$/s.exec(body);
    if(truncated){
      try{return JSON.parse('"'+truncated[1]+'"');}catch{}
    }
    return raw;
  }
}
const STICKER_META_INLINE=/([（(\[【［]\s*表情包\s*[）)\]】］][^\n]*[；;]\s*(?:标签|场景|图中文字)\s*[:：][\s\S]*)$/u;
const STICKER_LABEL_ONLY=/^[ \t]*[（(\[【［]\s*表情包\s*[）)\]】］][^\n]*$/u;
const STICKER_META_CONT=/^[ \t]*(?:标签|场景|图中文字)\s*[:：]/u;
const STICKER_VISIBLE_MARK=/(?:[；;]\s*|\n[ \t]*)图中文字\s*[:：]\s*/u;
function stripLeakedStickerMetadata(text,context){
  if(!text||!text.includes('表情包')||!/(?:标签|场景|图中文字)\s*[:：]/u.test(text))return text;
  const visibleTexts=Array.isArray(context?.stickerVisibleTexts)
    ?[...new Set(context.stickerVisibleTexts.map(v=>String(v||'').trim()).filter(Boolean))].sort((a,b)=>b.length-a.length)
    :[];
  const lines=text.split(/\r?\n/),out=[];
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    const inlineMatch=STICKER_META_INLINE.exec(line);
    const inQuotes=inlineMatch&&overlapsRanges(quoteRanges(line),inlineMatch.index,inlineMatch.index+inlineMatch[1].length);
    const nextIsMeta=STICKER_LABEL_ONLY.test(line)&&i+1<lines.length&&STICKER_META_CONT.test(lines[i+1]);
    if((!inlineMatch||inQuotes)&&!nextIsMeta){out.push(line);continue;}
    const leading=inlineMatch&&!inQuotes?line.slice(0,inlineMatch.index).trimEnd():'';
    let combined=inlineMatch&&!inQuotes?inlineMatch[1]:line;
    while(i+1<lines.length&&STICKER_META_CONT.test(lines[i+1])){combined+='\n'+lines[++i];}
    let trailing='';
    const mark=STICKER_VISIBLE_MARK.exec(combined);
    if(mark&&visibleTexts.length){
      const after=combined.slice(mark.index+mark[0].length);
      const hit=visibleTexts.find(v=>after.startsWith(v));
      if(hit){
        trailing=after.slice(hit.length).replace(/^[。；;]+/u,'').trim();
      }
    }
    const kept=[leading,trailing].filter(Boolean).join(leading&&trailing?' ':'');
    if(kept)out.push(kept);
  }
  return out.join('\n');
}
function filterAuthored(authored,context){
  const unwrapped=unwrapDialogueEnvelope(authored,context);
  const prepared=unwrapped!==authored?withoutThoughtTags(unwrapped,{...context,authored:true}):authored;
  const literals=protectLiterals(prepared);
  const raw=stripPromptEchoes(literals.text,context);let toolEcho=false;
  const names=Array.isArray(context?.names)?context.names:[];
  const dropTool=line=>{if(!context?.receipts?.has(line.trim())&&!isToolLine(line))return false;toolEcho=true;return true;};
  const source=raw.replace(/\x60\x60\x60[^\n]*\n[\s\S]*?(?:\x60\x60\x60|$)/g,code=>dropTool(code)||code.split('\n').some(dropTool)?'[工具执行记录]':code);
  const blocks=stripBlocks(source,/<(\/?)(tool_call|function_call|tool_result|invoke)\b[^>]*>/gi,(offset,end)=>{
    toolEcho=true;
    const start=source.lastIndexOf('\n',offset)+1;
    return !source.slice(start,offset).trim()&&/^[ \t]*(?:\r?\n|$)/.test(source.slice(end))?'[工具执行记录]':'';
  });
  const cleanedMeta=stripLeakedStickerMetadata(stripToolObjects(blocks,dropTool),context);
  const lines=cleanedMeta.split(/\r?\n/).filter(line=>!dropTool(line)&&!(/[\[【]系统(?:事实|记录)[\]】]|[（(]注：该条仅以普通文字发出，未发送语音[）)]|^\s*(?:内容情绪|声音情绪)[:：]/.test(line)
    ||/(?:你|我|用户)发出(?:红包|转账)[:：]/.test(line)&&/当前状态|款项编号|祝福语|说明[:：]/.test(line)
    ||/^\s*(?:\[合并转发\]|[（(\[【［]\s*(?:图片|照片|表情包|表情|语音)\s*[）)\]】］])\s*$/.test(line)
    ||/^\s*(?:[\[【［]\s*(?:发了一个红包|转账|语音)\s*[\]】］]\s*)+$/u.test(line)||isPatEchoLine(line,names)));
  return {authored,text:literals.restore(stripInlineMediaMarkers(lines.join('\n').replace(/[\[［]\s*语音\s*[\]］]/gu,''))),toolEcho};
}
// The transport has separated out reasoning. Apply only the conversation's
// own receipts, IDs and tool visibility rules to an already confirmed answer.
function confirmedDialogue(text,ids,context){
  return projectVisible(filterAuthored(text,context).text,ids);
}
function dialogueText(value,ids,context){
  return projectVisible(filterDialogue(value,context).text,ids);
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
// Compatible relays can mark a whole message, a streaming delta or an
// individual text part. A signature or a separate draft string is not a flag.
const marked=flag=>flag===true||flag===1||flag==='true';
function flaggedThought(item){
  if(!item||typeof item!=='object')return false;
  const extra=item.extra_content;
  return marked(item.thought)||marked(item.is_thought)||marked(item.is_reasoning)||
    marked(extra?.google?.thought)||marked(extra?.thought);
}
function isThoughtPart(part){
  return Boolean(part&&(thoughtTypes.has(part.type)||flaggedThought(part)||marked(part.thinking)||marked(part.reasoning)||marked(part.analysis)));
}
function rawText(value){
  if(flaggedThought(value))return '';
  const content=typeof value==='string'?value:value?.content;
  if(!Array.isArray(content))return typeof content==='string'?content:envelope(content)??'';
  const parts=content.filter(part=>part&&(part.type==='text'||part.type==='output_text')&&typeof part.text==='string'&&!isThoughtPart(part)).map(part=>part.text);
  // Some providers break a control token itself between text blocks. Keep
  // normal paragraph boundaries, but never invent a newline inside a token.
  if(parts.length>1){
    const joined=parts.join('');
    if(privateHeading.test(joined)||pairedHeading.test(joined)||normalizeMarkers(joined)!==joined||envelope(joined)!==undefined||
      joined.search(finalLabel)>=0&&parts.join('\n').search(finalLabel)<0||
      /<(?:character_life|system_reminder|turn_context|message_time)\b/i.test(joined)||
      joined.search(UNIFIED_THOUGHT_TAG)>=0&&parts.some(s=>/["'“‘「『\x60]$|^["'”’」』\x60]/u.test(s))||
      hasExplicitThoughtMarkup(joined)&&(!hasExplicitThoughtMarkup(parts.join('\n'))||
      /<\|channel\|>|&lt;/i.test(joined)||parts.some(s=>/[<\[【][^>\]】\n]{0,64}$|[\x60]{1,3}\w{0,24}$/.test(s))))return joined;
  }
  return parts.join('\n');
}
const thoughtNames=['think','thinking','thought','thoughts','reasoning','reasoning_content','analysis','reflection','inner_thought','inner_thoughts','internal_thought','internal_thoughts','scratchpad','cot','seed:think','antthinking','thinking_process','start_of_thought','internal','thinking_mode','thought_process','reasoning_process','chain_of_thought','planning','思考','思考过程','思维链','推理过程'];
const THOUGHT_NAMES=thoughtNames.join('|');
const BRACKET_THOUGHT_NAMES='思考|思考过程|思维链|推理过程|think(?:ing)?|thoughts?|reasoning|analysis';
const UNIFIED_THOUGHT_TAG=new RegExp('<(?:'+THOUGHT_NAMES+')(?=[\\s/>]|$)[^>]*(?:>|$)|<\\/(?:'+THOUGHT_NAMES+')\\s*>|\\[(?:'+BRACKET_THOUGHT_NAMES+')\\](?!\\()|\\[\\/(?:'+BRACKET_THOUGHT_NAMES+')\\]|【/?(?:思维链|思考过程|推理过程|分析过程|思考|推理|分析)】','gi');
const ESCAPED_THOUGHT=new RegExp('&lt;(/?(?:'+THOUGHT_NAMES+')\\s*/?)&gt;','gi');
// Both boundaries are required. A heading, an English paragraph or a
// mention of "最终回复" in the middle of conversation is not a draft.
const WORK_PREFACE=/^\s*(?:\*\*(?:Analyzing the (?:User )?Input|分析用户输入)[:：]?\*\*[:：]?|分析用户输入[:：])[\s\S]+?(?:(?:\*\*)?(?:(?:最终|正式)(?:回复|回答|答案)|Final (?:Reply|Answer|Response))(?:\*\*)?[ \t]*[:：](?:\*\*)?|\n[ \t]*\*\*(?:(?:最终|正式)(?:回复|回答|答案)|Final (?:Reply|Answer|Response))\*\*[ \t]*\r?\n)\s*/i;
const PLAIN_WORK_PREFACE=/^\s*Analyzing the (?:User )?Input[ \t]*[:：][ \t]*\r?\n[\s\S]+?\n[ \t]*Final (?:Reply|Answer)[ \t]*[:：]\s*/i;
const ANALYSIS_DEFINITION=/^[ \t]*(?:(?:表示|意思是|的意思是|意为|指的是|(?:可以|通常|一般)?译[为成作]|是)(?:英文|英语|中文|汉语)?(?:里|中)?(?:的)?[ \t]*[“「『"‘']?(?:分析|解析|剖析|名词|一个名词|一个英文单词)|(?:的)?复数(?:形式)?[是为][ \t]*[“「『"‘']?analyses\b|(?:means|stands for|is the English word for|is (?:a |an )?(?:(?:countable|uncountable|singular|common|abstract) )?noun)\b)/i;
const literalPairs={'“':'”','‘':'’','「':'」','『':'』','"':'"',"'":"'",'\x60':'\x60'};
function isQuoted(text,index,token){
  const closing=literalPairs[text[index-1]];
  return Boolean(closing&&text[index+token.length]===closing);
}
function quotedToken(text,match){
  const end=match.index+match[0].length;
  if(isQuoted(text,match.index,match[0]))return true;
  // Only an isolated, explicitly defined vocabulary term is literal.
  return /^\[analysis\]$/i.test(match[0])&&ANALYSIS_DEFINITION.test(text.slice(end,end+64))&&!/\[\/analysis\]/i.test(text.slice(end));
}
const DEEPSEEK_THOUGHT_BLOCK=/<[|｜](?:begin[_▁]of[_▁](?:thinking|thought)|think(?:ing)?|thoughts?)[|｜]>[\s\S]*?(?:<[|｜](?:end[_▁]of[_▁](?:thinking|thought)|\/(?:think(?:ing)?|thoughts?))[|｜]>|$)/gi;
const DEEPSEEK_ORPHAN_CLOSE=/<[|｜](?:end[_▁]of[_▁](?:thinking|thought)|\/(?:think(?:ing)?|thoughts?))[|｜]>/gi;
const DEEPSEEK_SOLUTION_WRAP=/<[|｜](?:begin|end)[_▁]of[_▁](?:solution|box)[|｜]>/gi;
// Collapsible reasoning panels some relays render into the reply itself.
const DETAILS_THOUGHT=/<details\b([^>]*)>\s*(?:<summary\b[^>]*>([\s\S]*?)<\/summary>)?[\s\S]*?(?:<\/details>\s*|$)/gi;
const THOUGHT_CAPTION=/思考|推理|思维链|\bthought\b|\bthinking\b|\breasoning\b/i;
// A status line, the thinking and a rule. All three are required.
const STATUS_THOUGHT=/^\s*[*_]{0,2}(?:Thinking|思考中)(?:\.{3}|…{1,2})[*_]{0,2}[ \t]*\r?\n[\s\S]+?\r?\n[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*(?:\r?\n|$)/i;
// Both labels are required. "思考：" alone is an ordinary way to speak.
const LABELLED_THOUGHT=/^\s*(?:\*\*)?(?:思考|思路|分析|思考过程|内心分析)(?:\*\*)?[:：][\s\S]+?\n[ \t]*(?:\*\*)?(?:回复|回答|正文|输出)(?:\*\*)?[:：](?:\*\*)?[ \t]*/;
const ANSWER_WRAP=/<(answer|response|final_answer|final_response|final|output|reply)>([\s\S]*?)(<\/\1>\s*)?$/i;
const GEMMA_THOUGHT_BLOCK=/(?:<unused94>|<\|channel\|?>)\s*thought\b[\s\S]*?(?:<unused95>|<channel\|>|<\|end\|>|$)/gi;
const HARMONY_ANALYSIS_BLOCK=/(?:<\|start\|>assistant)?<\|channel\|>analysis(?:<\|message\|>)?[\s\S]*?(?:<\|end\|>|(?=<\|channel\|>final)|$)/gi;
const HARMONY_CONTROL_WRAP=/<\|start\|>assistant|<\|channel\|>final|<\|message\|>|<\|end\|>|<\|return\|>/gi;
// Stream only phase changes to the phone. Keep at most one unfinished tag name,
// even if a reasoning model produces a very long monologue before the reply.
const thoughtPrefixes=thoughtNames.flatMap(name=>['<'+name,'</'+name]);
const streamMarker=new RegExp('^<(/?)('+THOUGHT_NAMES+')(?=[\\s/>])','i');
const bracketMarkers=['think','thinking','thought','thoughts','reasoning','analysis','思考','思考过程','思维链','推理过程'].flatMap(name=>['['+name+']','[/'+name+']'])
  .concat(['思考','思考过程','思维链','分析','分析过程','推理','推理过程'].flatMap(name=>['【'+name+'】','【/'+name+'】']));
const streamPrefixes=thoughtPrefixes.concat(bracketMarkers);
const maxThoughtPrefix=Math.max(...streamPrefixes.map(prefix=>prefix.length));
function streamProgress(report){
  const scope=thoughtScope();
  let tail='',tag=null,previous='',pending=null,phase='';
  function show(next){if(phase!==next&&phase!=='writing'){phase=next;report(next);}}
  function apply(marker){
    if(marker.close)scope.close(marker.key);
    else scope.open(marker.key);
  }
  function finish(marker){
    if(marker.quote)pending=marker;else apply(marker);
  }
  return event=>{
    if(!event.text||phase==='writing')return;
    if(event.type==='reasoning'){show('reasoning');return;}
    let text=tail+event.text;tail='';
    while(text){
      if(pending){
        if(text[0]!==pending.quote)apply(pending);
        pending=null;
      }
      if(tag){
        const end=text.indexOf('>');
        if(end<0){previous=text.at(-1);return;}
        if((end?text[end-1]:previous)!=='/')finish(tag);
        tag=null;previous='>';text=text.slice(end+1);continue;
      }
      const at=text.search(/[<\[【]/u),plain=at<0?text:text.slice(0,at);
      if(!scope.hidden&&plain.trim()){show('writing');return;}
      if(plain)previous=plain.at(-1);
      if(at<0)return;
      text=text.slice(at);
      const quote=literalPairs[previous],marker=streamMarker.exec(text);
      if(marker){
        show('reasoning');tag={key:'<'+marker[2].toLowerCase(),close:Boolean(marker[1]),quote};
        previous=marker[0].at(-1);text=text.slice(marker[0].length);continue;
      }
      const prefix=text.slice(0,maxThoughtPrefix).toLowerCase();
      const bracket=bracketMarkers.find(token=>prefix.startsWith(token));
      if(bracket){
        show('reasoning');finish({key:bracket.slice(0,-1).replace('/',''),close:bracket[1]==='/',quote});
        previous=bracket.at(-1);text=text.slice(bracket.length);continue;
      }
      if(text.length<=maxThoughtPrefix&&streamPrefixes.some(token=>token.startsWith(prefix))){tail=text;return;}
      if(!scope.hidden){show('writing');return;}
      previous=text[0];text=text.slice(1);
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
  if(/<details\b/i.test(out))out=out.replace(DETAILS_THOUGHT,(block,attributes,caption)=>
    /\btype\s*=\s*["']?reasoning\b/i.test(attributes)||THOUGHT_CAPTION.test(caption||'')?'':block);
  if(out.includes('<|channel|>')){
    out=out.replace(HARMONY_ANALYSIS_BLOCK,'').replace(HARMONY_CONTROL_WRAP,'');
  }
  return out;
}
// Pair by dialect AND name. A mismatched close cannot release hidden text;
// a real outer close subsumes stray inner markers such as a bare [analysis].
// Keep the previous index for repeated names so each frame is popped once.
function thoughtScope(){
  const stack=[],last=new Map();
  return {
    get hidden(){return stack.length>0;},
    open(key){stack.push({key,previous:last.get(key)});last.set(key,stack.length-1);},
    close(key){
      const index=last.get(key);if(index===undefined)return;
      while(stack.length>index){
        const frame=stack.pop();
        if(frame.previous===undefined)last.delete(frame.key);
        else last.set(frame.key,frame.previous);
      }
    }
  };
}
function normalizeMarkers(raw){
  let text=raw.replace(/&amp;lt;(\/?(?:think(?:ing)?|analysis|reasoning|thought))&amp;gt;/gi,'<$1>').replace(ESCAPED_THOUGHT,'<$1>')
    .replace(/＜(\/?(?:think(?:ing)?|analysis|reasoning|thought))＞/gi,'<$1>')
    .replace(/<end_of_thought>/gi,'</start_of_thought>')
    .replace(/◁(\/?)think(?:ing)?▷/gi,'<$1think>');
  // Some models put genuine stage directions in these wrappers. A paired
  // wrapper alone is insufficient to classify an in-character monologue.
  return text.replace(/<(plan|monologue|draft)>([\s\S]*?)<\/\1>|【内心独白】([\s\S]*?)【\/内心独白】/gi,
    (all,_tag,xml,cn)=>suspectDraft(xml??cn)?'':all);
}
function withoutThoughtTags(text,context){
  const literal=protectLiterals(String(text||''));
  const source=stripVendorThoughts(normalizeMarkers(literal.text));
  const scope=thoughtScope();
  let visible='',cursor=0;
  UNIFIED_THOUGHT_TAG.lastIndex=0;
  for(const match of source.matchAll(UNIFIED_THOUGHT_TAG)){
    if(quotedToken(source,match))continue;
    if(!scope.hidden&&/^(?:【(?:思考|推理|分析)(?:过程)?】|\[思考(?:过程)?\])$/.test(match[0])&&!source.includes(match[0][0]+'/'+match[0].slice(1),match.index)){
      const tail=source.slice(match.index+match[0].length).trim();
      // The heading form is closed by a reply label instead of a tag.
      if(context?.authored&&publicHeading.test(tail))continue;
      if(privateHeading.test(match[0])||context?.partial) {visible+=source.slice(cursor,match.index);cursor=source.length;break;}
      if(!draftLabel.test(tail)&&!suspectDraft(tail)&&!/^.{0,28}(?:草稿|隐藏|推理|模型|用户意图)/u.test(tail))continue;
    }
    const token=match[0],isClose=token[1]==='/';
    const key=token[0]+token.slice(isClose?2:1).split(/[\s/>\]】]/u,1)[0].toLowerCase();
    if(!isClose&&token.startsWith('<')&&/\/>$/.test(token)){
      if(!scope.hidden)visible+=source.slice(cursor,match.index);
      cursor=match.index+token.length;continue;
    }
    if(isClose){
      // An orphan closing tag means the upstream omitted the opening tag; discard leaked thinking before it.
      if(!scope.hidden)visible='';
      else scope.close(key);
    }else{
      if(!scope.hidden)visible+=source.slice(cursor,match.index);
      scope.open(key);
    }
    cursor=match.index+token.length;
  }
  if(!scope.hidden)visible+=source.slice(cursor);
  // A comparison, emoticon or literal '<' is not evidence of truncation.
  if(context?.truncated)visible=visible.replace(/<\/?[a-z_:]{2,}$/i,tail=>thoughtPrefixes.some(prefix=>prefix.startsWith(tail.toLowerCase()))?'':tail);
  visible=visible.replace(/^\uFEFF/,'').replace(WORK_PREFACE,'').replace(PLAIN_WORK_PREFACE,'')
    .replace(STATUS_THOUGHT,'').replace(LABELLED_THOUGHT,'');
  // The answer half of a think/answer template, with or without its opening half.
  const answer=ANSWER_WRAP.exec(visible);
  if(answer&&(!visible.slice(0,answer.index).trim()||answer[3]))visible=answer[2];
  if(context?.partial)visible=visible.replace(/<[^>]*$/u,'');
  return literal.restore(context?.authored||privateHeading.test(visible)?replySections(visible,context?.partial):visible);
}
function hasExplicitThoughtMarkup(text){
  const raw=normalizeMarkers(String(text||''));
  if(!raw.trim())return false;
  if(privateHeading.test(raw)||WORK_PREFACE.test(raw)||PLAIN_WORK_PREFACE.test(raw))return true;
  for(const token of raw.matchAll(UNIFIED_THOUGHT_TAG))if(!quotedToken(raw,token))return true;
  if(raw.search(DEEPSEEK_THOUGHT_BLOCK)>=0)return true;
  if(raw.search(DEEPSEEK_ORPHAN_CLOSE)>=0)return true;
  if(raw.search(GEMMA_THOUGHT_BLOCK)>=0)return true;
  if(raw.includes('<|channel|>')&&raw.search(HARMONY_ANALYSIS_BLOCK)>=0)return true;
  return raw.replace(/^\uFEFF/,'').search(FENCED_THOUGHT)>=0;
}
// Backwards compatibility for old, already stored runs of draft bubbles.
// These helpers must never decide what to send in a new role reply.
const DRAFT_SUBJECT=/\bthe user(?:['’]s (?:message|request|input|greeting|question|tone|last|latest|intent)\b|\s+(?:is|was|has|had|just|said|says|asked|asks|wants?|needs?|sent|sends|greet(?:s|ed)|seems?|wrote|mentioned|expects?|might|may|probably)\b)|\b(?:in|break(?:ing)?) character\b|\bthe (?:persona|character)(?:['’]s)?\b|\b(?:the )?system (?:prompt|instructions?)\b|\brole-?play(?:ing)?\b|^[ \t>]*[-*•][ \t]*\**(?:tone|language|persona)\**[ \t]*[:：]/im;
const DRAFT_PLAN=/\bI(?:['’](?:m|ll|ve)| am| need| should| must| will| have| want| can| think)\b|\blet me\b|\bmy (?:reply|response|focus)\b|\b(?:respond|reply)(?:ing)? (?:to|with|in|as)\b/i;
const DRAFT_TITLE=/^[ \t>]*\*\*[A-Z][a-z]+ing\b[^*\n]{2,80}\*\*[ \t]*(?:\n|$)/;
const DRAFT_USER_CN=/用户(?:在|正在|说|发|刚|想|问|希望|只是|似乎|可能|向|给|的(?:消息|话|问题|意思|意图|情绪|语气|输入|请求))/;
const DRAFT_ROLE_CN=/角色|人设|设定/;
function draftHead(text){
  const lines=text.split('\n');
  const spoken=line=>line.replace(/\uE000[^\uE002]*\uE002|"[^"\n]*"|“[^”\n]*”|「[^」\n]*」|(?<=[\s(])'[^'\n]{1,60}'(?=[\s.,!?)])/gu,value=>' '.repeat(value.length));
  let end=0,at=0;
  const english=()=>{
    end=at=0;
    let row=0;
    for(;row<lines.length;row++){
      const line=spoken(lines[row]),index=line.search(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af（「『《【，。！？～]/u);
      if(index>=0){
        // The last sentence of the draft can run straight into the reply.
        const lead=line.slice(0,index);
        if(/[.!?:)\]*][ \t]*$/.test(lead)&&(lead.match(/[a-z]/gi)||[]).length>=12)end=at+index;
        break;
      }
      at+=lines[row].length+1;end=at;
    }
    if(row===lines.length)return 0;
    let head=text.slice(0,end);
    // A short standalone line next to the reply can be part of it, not the draft.
    const last=/\n[ \t]*\n([^\n]{1,24})\n*$/.exec(head);
    if(last&&last[1].trim().split(/\s+/).length<=3&&!/[:*]/.test(last[1])){end=last.index+1;head=text.slice(0,end);}
    return DRAFT_PLAN.test(head)&&(DRAFT_SUBJECT.test(head)||DRAFT_TITLE.test(head))?end:0;
  };
  const chinese=()=>{
    end=0;let position=0,started=false;
    for(const line of lines.slice(0,-1)){
      const analysis=DRAFT_USER_CN.test(line)||DRAFT_ROLE_CN.test(line)&&/应该|应当|需要|要|会|根据|按照?|符合|保持|用|以/.test(line)||
        started&&(!line.trim()||/^[ \t>]*(?:\d+[.、)]|[-*•])/.test(line));
      if(!analysis)break;
      started=true;position+=line.length+1;end=position;
    }
    const head=text.slice(0,end);
    return DRAFT_USER_CN.test(head)&&DRAFT_ROLE_CN.test(head)&&
      (/回复|回应|回答|语气|口吻|说话|反应/.test(head)||/^\s*[（(]?(?:思考|分析)[:：]/.test(head))?end:0;
  };
  const cut=english()||chinese();
  return cut&&CJK.test(text.slice(cut))?cut:0;
}
// For a connection test, where the short English answer has no Chinese part.
function looksDrafted(text){return DRAFT_SUBJECT.test(text)||DRAFT_TITLE.test(text);}
// Unmarked cleanup is off whenever another language, or talk about personas
// and users, is part of the conversation itself. Pass the user's own recent
// words only: notes added by the app mention users and roles all the time.
function chatDraft(role,texts){
  const prompt=role?.prompt||'',last=texts.at(-1)||'';
  if(foreignMode.test(prompt)||!(texts.length?texts:[prompt]).some(text=>CJK.test(text)))return false;
  return (last.match(/[a-z]+/gi)||[]).length<3&&!texts.some(text=>draftTopic.test(text));
}
// Keep compatibility with callers of the retired language-only classifier.
function leakedThought(){return false;}
// Markers the engine injects into the prompt (media/moment/photo ids). They must never surface in a reply.
const INTERNAL_MARKER=/[\[［【][ \t]*(?:(?:媒体|动态|照片)[ \t]*(?:编号|ID)[ \t]*[:：][^\]］】\r\n]*|动态[ \t]*#\d+)[\]］】]?/gi;
function stripInternalMarkers(text){return text.replace(INTERNAL_MARKER,'');}
const foreignName='(?:英[语文]|日[语文]|法[语文]|德[语文]|西班牙[语文]|俄[语文]|韩[语文]|外[语文]|English|Japanese|French|Spanish|German|Korean|Russian)';
const foreignMode=new RegExp('(?:用|讲|说|学(?:习)?|练(?:习)?|翻译成|译成|改成|切换到|教(?:我)?)\\s*'+foreignName+'|'+foreignName+'\\s*(?:对话|交流|聊天|回复|回答|教学|口语|老师|故事)|\\b(?:speak|write|reply|respond|chat|learn|practice|translate)\\b[^.!?\\n]{0,32}\\b'+foreignName+'\\b','i');
const CJK=/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/u;
const draftTopic=new RegExp(foreignName+'|翻译|translat|用户|人设|角色|设定|提示词','i');
// Local projection metadata: the provider receives only the joined string.
const joinedSources=new WeakMap();
function stripPromptTags(text){
  return String(text||'').replace(/<turn_context\b[^>]*>[\s\S]*?<\/turn_context>/gi,'').replace(/<message_time>\d{4}-\d{2}-\d{2} \d{2}:\d{2}<\/message_time>/gi,'');
}
function lastUserText(messages){
  const user=messages.findLast(m=>m.role==='user');
  return stripPromptTags(rawText(joinedSources.get(user)?.at(-1)||user));
}
function languageContext(role,messages){
  const users=messages.filter(m=>m.role==='user').map(m=>stripPromptTags(rawText(m)));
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
  if(flaggedThought(message))return true;
  if(privateKeys.some(key=>{
    const value=message[key];
    return Array.isArray(value)?value.length>0:typeof value==='string'?Boolean(value.trim()):Boolean(value);
  }))return true;
  const content=message.content;
  if(Array.isArray(content)&&content.some(isThoughtPart))return true;
  const raw=rawText(message);
  return hasExplicitThoughtMarkup(raw)||privateBrief(raw)||envelope(raw)!==undefined||envelope(content)!==undefined||normalizeMarkers(raw)!==raw;
}
// Only visible response content is inspected. Request metadata stays untouched.
function projectVisible(text,messageIds){
  return stripInternalMarkers(stripMessageNumbers(text,messageIds)).trim();
}
function visibleText(value,messageIds,context){
  return projectVisible(authoredText(value,context),messageIds);
}
module.exports={projectVisible,confirmedDialogue,flaggedThought,draftHead,chatDraft,looksDrafted,auxiliaryText,suspectDraft,unsupportedMaterial,envelope,requestedExample,isThoughtPart,joinedSources,lastUserText,languageContext,englishDraftIndex,streamProgress,internalIds,dialogueNames,stripInlineMediaMarkers,filterDialogue,dialogueText,visibleText,withoutThoughtTags,hasThoughtOutput,leakedThought,leakedReasoning,beforeLeak,repeatsRecent,stripMessageNumbers,stripInternalMarkers,conversationMessageIds};
