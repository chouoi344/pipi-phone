// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {suspectDraft,unsupportedMaterial}=require('./response.cjs');
function isRecalled(message){
  return message?.meta?.kind==='recalled'||['user','assistant'].includes(message?.meta?.recalledBy);
}
function revision(state,roleId){return state.engine?.data?.memory?.historyRevisions?.[roleId]||0;}
// Sparse writes do not include the whole conversation. A per-friend revision
// lets an outstanding summary, reflection or public post detect a lost source.
function invalidateSources(state,roleId,rows,{forget=false}={}){
  const data=state.engine.data.memory??={},versions=data.historyRevisions??={};
  // Only the runtime can identify pending sends behind the frozen prompt.
  // Removing those never changes that prompt. Still revoke their sources.
  const queued=state[Symbol.for('pipi.queuedIds')];
  if(!queued||!rows.length||!rows.every(row=>queued.has(row.id)))versions[roleId]=revision(state,roleId)+1;
  delete state.engine.data.compression?.rejections?.[roleId];
  require('./modules/outreach.cjs').detachMessages(state,roleId,rows);
  const recalled=new Set(rows.filter(isRecalled).map(m=>m.id));
  const memory=require('./memory-store.cjs');
  if(forget)memory.clearLearned(state,roleId);
  else memory.revokeSources(state,roleId,recalled);
}
function invalidateCovered(state,roleId,rows){
  const summary=state.engine?.summaries?.[roleId];
  if(!summary)return;
  const lookup=state[Symbol.for('pipi.messageSeq')];
  const order=id=>lookup?lookup(roleId,id):state.messages.findIndex(row=>row.roleId===roleId&&row.id===id);
  const end=summary.coveredMessageId?order(summary.coveredMessageId):summary.coveredSeq;
  if(end==null||end<0)return;
  if(rows.some(row=>{
    const seq=row.roleId===roleId?order(row.id):undefined;
    return seq>=0&&seq<=end;
  }))delete state.engine.summaries[roleId];
}
function invalidateOnRecall(state,message){
  invalidateCovered(state,message.roleId,[message]);
  invalidateSources(state,message.roleId,[message]);
}

// A synced recall can land while the summary provider is still working.
// Cancel the stale turn instead of falling back to its original transcript.
function historyGuard(getState,roleId,summary,messages){
  const state=getState(),start=revision(state,roleId);
  const forgotten=state.engine?.data?.memory?.forgetRevisions?.[roleId]||0;
  const sourceIds=new Set(messages.filter(m=>!isRecalled(m)).map(m=>m.id));
  return ()=>{
    const latest=getState();
    if((latest.engine?.data?.memory?.forgetRevisions?.[roleId]||0)!==forgotten){
      require('../state.cjs').fail('整理期间共同记忆已变更，请重新发送。',409,'MEMORY_CHANGED');
    }
    if(revision(latest,roleId)!==start||(summary&&!latest.engine.summaries[roleId])||
      latest.messages.some(m=>m.roleId===roleId&&isRecalled(m)&&sourceIds.has(m.id))){
      require('../state.cjs').fail('整理期间有消息被撤回，请重新发送。',409,'CHAT_HISTORY_CHANGED');
    }
  };
}

// Read the oldest uncovered batch as well as the recent window. A long backlog
// stays in SQLite until the previous batch has a committed summary.
const BATCH_TURNS=12;
// A staged summary must not hide its original messages from the SQL reader.
// Keep previous batches separate so the model never has to re-summarize them.
function readBoundary(summary){
  return summary?.ready?summary.chapters?.at(-1):summary;
}
function previousBatch(summary){
  const last=readBoundary(summary);
  return last&&{...last,chapters:summary.chapters.slice(0,-1)};
}
const MAX_ARCHIVE_CHARS=48000,MAX_CHAPTERS=256;
function appendBatch(summary,next){
  if(!summary?.text)return next;
  const {chapters=[],ready,...prior}=summary;
  const archive=[...chapters,prior];
  // Keep the engine metadata bounded even for unusually small turn windows.
  // This only evicts derived summaries. It never touches the transcript.
  let size=0,first=archive.length;
  while(first&&archive.length-first<MAX_CHAPTERS){
    size+=archive[first-1].text.length;
    if(size>MAX_ARCHIVE_CHARS&&first<archive.length)break;
    first--;
  }
  return {...next,chapters:archive.slice(first)};
}
function relevantChapters(summary,query,redact){
  if(!summary?.chapters?.length||!query)return '';
  const words=summaryWords(query),seen=new Set(),out=[];
  if(!words.length)return '';
  const newest=summary.chapters.map(chapter=>chapter.text).reverse();
  for(const text of rankedMatches(newest,words,seen,{newestFirst:true})){
    // Only clean matching batches. A long archive must not require hundreds
    // of redaction passes or additional model calls for a normal chat.
    if(seen.size>=2)break;
    if(suspectDraft(text))continue;
    out.push(...summaryMatches(summaryForPrompt(cleanSummary(text,redact)),query,seen,words));
  }
  return out.length?'较早的相关经历：'+out.join('。'):'';
}
function leadTurns(limit){
  return limit<0?Infinity:Math.max(2,limit-Math.min(10,Math.floor(limit/6)));
}
// Do not use the moving tail of a growing batch as its identity. Until the
// anchor advances, the same oldest uncovered turn must not be billed on every
// send. Only a digest, source boundaries and the retry schedule are persisted.
function summaryAttempt(state,roleId,{summary,compression,model,chat,old,turns,at}){
  const {id,sourceId,model:name,baseUrl,sourceTemplate,protocol,temperature,maxTokens,maxContextTokens,extraBody}=model;
  const fingerprint=require('node:crypto').createHash('sha256').update(JSON.stringify([
    summary?.coveredMessageId,summary?.coveredUntil,summary?.updatedAt,old[0].id,compression,
    id,sourceId,name,baseUrl,sourceTemplate,protocol,temperature,maxTokens,maxContextTokens,extraBody,
    chat.id,chat.sourceId,chat.model,chat.maxContextTokens
  ])).digest('hex');
  const last=state.engine.data.compression.rejections?.[roleId];
  const same=last?.fingerprint===fingerprint;
  if(same&&at<last.retryAt){
    // A retry of the same user row or another bubble in the same round
    // is not progress. A sparse SQL window may have dropped the marker,
    // in which case the time limit still guarantees recovery.
    const from=turns.findIndex(group=>group.some(m=>m.id===last.tailId));
    if(from<0||turns.length-1-from<last.waitTurns)return null;
  }
  const failures=same?Math.min(3,last.failures+1):1;
  const waitTurns=[2,4,BATCH_TURNS][failures-1],minutes=[30,120,360][failures-1];
  return {fingerprint,failures,through:old.at(-1).id,tailId:turns.at(-1).at(-1).id,waitTurns,retryAt:at+minutes*60000};
}
function validateSummary(text,lines,previous='',stored=text){
  const reject=message=>{throw Object.assign(new Error(message),{code:'BAD_SUMMARY'});};
  if(!text)reject('长对话整理没有返回文字');
  const users=lines.filter(line=>line.startsWith('用户：')).map(line=>line.slice(3));
  if(previous&&!suspectDraft(previous))users.push(previous);
  if(unsupportedMaterial(text,users)||suspectDraft(stored))reject('长对话整理含有疑似草稿或无来源的说话要求');
  const source=lines.join('\n');
  const limit=Math.min(2400,Math.max(512,previous.length+Math.ceil(source.length*.8)));
  if(text.length>limit||stored.length>2400)reject('长对话整理结果过长');
  const compact=value=>value.replace(/\s+/gu,'');
  const output=compact(text),dialogue=compact(source);
  const copied=()=>reject('长对话整理结果照抄了聊天原文');
  if(lines.length>1&&dialogue&&output.includes(dialogue))copied();
  const raw=lines.map(line=>compact(line.slice(line.indexOf('：')+1)));
  const answers=raw.filter((_,i)=>lines[i].startsWith('你：')).join('');
  const contents=raw.join('');
  // Probe from the bounded output even if one source message is enormous.
  // Include assistant-only runs and copies with the speaker labels removed.
  for(let i=0;i+48<=output.length;i+=16){
    const span=output.slice(i,i+48);
    if(dialogue.includes(span)||contents.includes(span)||answers.includes(span))copied();
  }
  const hits=new Set(raw.filter(value=>value.length>=6&&output.includes(value)));
  if(hits.size>=5||[...hits].join('').length>=(hits.size===1?48:36))copied();
}
function splitHistory(turns,compression,outreach){
  const cap=compression.maxTurns;
  if(cap<1||turns.length<=cap)return {recent:turns,pending:[]};
  const recent=turns.slice(-cap);
  if(outreach||compression.strategy!=='summary')return {recent,pending:[]};
  // Drain the oldest uncovered prefix faster than one new round per call,
  // even after shrinking the window. The SQL reader provides this same prefix.
  const take=Math.min(BATCH_TURNS,Math.max(turns.length-cap,Math.ceil(cap/5)),turns.length-1);
  return {recent,pending:turns.slice(0,take)};
}
// Only explicitly forgotten cards are available here. A plain deletion leaves
// a digest but no such card. Don't turn that into a wider history deletion.
function factRedactor(cards,marks){
  if(!cards.length&&!marks)return text=>text;
  const {fact,forgetKey,reminderFact}=require('./memory-facts.cjs');
  const {factHash}=require('./memory-store.cjs');
  // Match only the same owner's affirmative preference and the same whole
  // object. A shared substring, another person or a negation is insufficient.
  function preference(value,speaker){
    const f=fact(value,speaker);
    if(f.owner!=='用户'||!['喜欢','最喜欢','爱喝','爱吃','偏爱'].includes(f.slot))return '';
    return f.value.replace(/^(?:的.{1,12}?(?:是|叫)|喝|吃)/u,'');
  }
  const facts=cards.map(card=>fact(statement(card.content)));
  const terms=cards.map(c=>c.term).filter(term=>typeof term==='string'&&term.length>=2);
  const known=new Set(cards.map(card=>factHash(statement(card.content))));
  const whole=new Set(cards.map(card=>forgetKey(card.content)).filter(Boolean));
  const preferences=new Set(cards.map(card=>preference(statement(card.content))).filter(Boolean));
  function blocked(text,speaker){
    const key=factHash(text,speaker);
    return known.has(key)||marks?.[key]===true;
  }
  function statement(text){
    // A reminder is a wrapper, not the person who owns the fact. Strip it
    // before the different-owner guard, without changing stored fact hashes.
    return reminderFact(text.trim().replace(/^(?:[-*•]\s*)?(?:(?:用户|你|角色|助手)[：:]\s*)?/u,'')
      .replace(/（语音）$/u,''));
  }
  const stripParticles=s=>s.replace(/[吧啦啊呀哦呢嘛了]+$/u,'');
  function matches(text,speaker,{forgetCmd=false}={}){
    const value=statement(text);
    if(!value)return false;
    const normalized=value.normalize('NFKC').replace(/[“”「」『』‘’"]/gu,'');
    const trimmed=stripParticles(normalized);
    const probe=fact(value,speaker);
    const probeTrimmed=trimmed!==normalized?fact(trimmed,speaker):probe;
    const activeProbe=probe.field?probe:probeTrimmed;
    const sameFieldVal=(a,b)=>a.field===b.field&&(a.value===b.value||stripParticles(a.value)===b.value);
    if(terms.some(term=>normalized.includes(term))&&(!activeProbe.field||forgetCmd||facts.some(f=>sameFieldVal(activeProbe,f))))return true;
    for(const f of facts){
      if(f.text&&(normalized.includes(f.text)||trimmed.includes(f.text))&&(!activeProbe.field||!f.field||forgetCmd||sameFieldVal(activeProbe,f)))return true;
      if(!f.value||f.value.length<2||!normalized.includes(f.value))continue;
      if(!forgetCmd&&activeProbe.field&&activeProbe.field!==f.field&&stripParticles(activeProbe.value)===f.value)continue;
      if(f.slot==='暗号'&&activeProbe.field&&stripParticles(activeProbe.value)!==f.value)continue;
      if(!forgetCmd&&/不喜欢|不爱|讨厌/.test(value)&&!/不喜欢|不爱|讨厌/.test(f.text))continue;
      if(!activeProbe.field||stripParticles(activeProbe.value)===f.value||forgetCmd||normalized.includes('忘掉')||normalized.includes('再提')||/(?:别|不要)提/.test(normalized))return true;
    }
    if(blocked(value,speaker)||trimmed!==normalized&&blocked(trimmed,speaker)||preferences.size&&(preferences.has(preference(value,speaker))||trimmed!==normalized&&preferences.has(preference(trimmed,speaker))))return true;
    const first=speaker==='assistant'?'你':'我';
    if(value.startsWith(first)&&(blocked('用户'+value.slice(1))||trimmed.startsWith(first)&&blocked('用户'+trimmed.slice(1))))return true;
    // A past forget command can itself name the private value. Preserve
    // unrelated clauses, including facts from the very same source row.
    const order=trimmed.match(/^(?:请你?|麻烦你?|帮我|你)?(?:(?:彻底)?忘[掉记](.+)|(?:把|将)(.+)忘[掉记]|(?:别|不要)(?:再)?提(.+))$/u);
    return Boolean(order&&cards.some(card=>card.content.includes(order[1]||order[2]||order[3])));
  }
  // Resolve the subject next to the predicate, not the reporting voice at
  // the beginning of the sentence. Keep the stored fact keys unchanged.
  const subjects=/用户本人|用户|主人|对方|本人|角色|助手|TA|我|你|他|她|朋友|同事|室友|妹妹|别人/giu;
  function ownerOf(token,speaker){
    if(/^(主人|用户本人|对方)$/u.test(token))return '用户';
    if(/^ta$/iu.test(token))return speaker==='assistant'?'用户':'角色';
    return token;
  }
  function mask(clause,speaker,context){
    const value=statement(clause),words=value.normalize('NFKC').replace(/[“”「」『』‘’"\s]/gu,'');
    const cleanWords=stripParticles(words);
    const forgetCmd=/(?:忘[掉记]|(?:别|不要)(?:再)?提)/u.test(words);
    const verb=/(?:最|很|特别|非常)?(?:不喜欢|不爱|喜欢|喜爱|偏爱|讨厌|爱好|爱喝|爱吃)/u.exec(cleanWords);
    const prefix=verb?cleanWords.slice(0,verb.index):cleanWords;
    const prior=context.owner;
    const token=[...prefix.matchAll(subjects)].at(-1);
    if(token)context.owner=ownerOf(token[0],speaker);
    let subjectFact=value;
    if(verb){
      // Negating the whole proposition ("并非 ... 喜欢") must not fall
      // through to an unqualified term match.
      const object=cleanWords.slice(verb.index+verb[0].length);
      if(!forgetCmd&&(/(?:不是|并非|没有|不再|并不|否认|绝非|未必|从未|不)(?:很|太|那么|真的|特别|非常)?$/u.test(prefix)||
         /(?:不是|并非|绝非|否认)(?:用户|主人|对方|你|我|TA)$/iu.test(prefix)))return clause;
      const modifiers=/^(?:也|还|一直|都|就|却|更|比较|真的|挺|有点|很|最|特别|非常|现在|目前|如今|已经)*$/u;
      const owner=token&&modifiers.test(prefix.slice(token.index+token[0].length))?context.owner:
        modifiers.test(prefix)?prior||'用户':null;
      if(owner)subjectFact=owner+verb[0]+object;
    }else if(token){
      // Birthdays, addresses and identifiers use the existing fact parser
      // for their own predicate, with the same local subject boundary.
      const candidate=context.owner+cleanWords.slice(token.index+token[0].length);
      if(fact(candidate,speaker).field)subjectFact=candidate;
    }
    const probe=fact(subjectFact,speaker);
    const distinctThirdParty=token&&/^(?:他|她|朋友|同事|室友|妹妹|别人|角色|助手)$/u.test(token[0]);
    if(!forgetCmd&&probe.field&&facts.some(f=>f.slot===probe.slot&&f.owner!==probe.owner&&f.value===probe.value)&&!blocked(subjectFact,speaker))return clause;
    if(forgetCmd&&distinctThirdParty&&probe.field&&facts.some(f=>f.slot===probe.slot&&f.owner!==probe.owner&&f.value===probe.value))return clause;
    const clean=withoutForgotten(clause,marks);
    const target=subjectFact===value?clean:subjectFact;
    if(matches(target,speaker,{forgetCmd}))return '（已遗忘）';
    // A summary sentence may quote a user's forget command without a "用户："
    // prefix. Only when it is explicitly a forget command without a distinct
    // third-party subject, also check the alternate speaker perspective.
    if(forgetCmd&&!distinctThirdParty&&matches(target,speaker==='assistant'?'user':'assistant',{forgetCmd:true}))return '（已遗忘）';
    return clean;
  }
  return (text,speaker)=>{
    // A multi-sentence card may have no individually marked sentence.
    // Do not use a structured first clause to suppress unrelated siblings.
    if(whole.has(forgetKey(text))||(!fact(text,speaker).field&&blocked(text,speaker)))return '（已遗忘）';
    return text.replace(/[^。！？；;!\n]+/gu,sentence=>{
      const context={};
      // A colon introducing another statement is a clause boundary. Keep
      // literal field/value pairs and clock times together.
      return sentence.replace(/[^，,]+/gu,part=>{
        if(!/[：:]/u.test(part)||fact(part,speaker).slot&&!/喜欢|偏爱|爱喝|爱吃|讨厌/u.test(part))return mask(part,speaker,context);
        return part.replace(/[^：:]+/gu,clause=>mask(clause,speaker,context));
      });
    });
  };
}
function cleanSummary(text,redact){
  const speakerFor=s=>/^\s*用户[：:]/u.test(s)?'user':/^\s*(?:你|角色|助手)[：:]/u.test(s)?'assistant':undefined;
  const top=speakerFor(text);
  if((top?redact(text,top):redact(redact(text,'user'),'assistant'))==='（已遗忘）')return '';
  return text.split(/(?<=[。！？；;!\n])/u).map(sentence=>{
    const speaker=speakerFor(sentence);
    const clean=speaker?redact(sentence,speaker):redact(redact(sentence,'user'),'assistant');
    if(clean===sentence||sentence.startsWith('原话中的约定：'))return clean;
    return '';
  }).join('').trim();
}
function containsForgotten(value,redact,speaker){
  if(typeof value==='string')return redact(value,speaker)!==value;
  return Boolean(value&&typeof value==='object'&&Object.values(value).some(item=>containsForgotten(item,redact,speaker)));
}
// Mask only the exact field/value that was forgotten for this friend. Keep
// other facts, including other fields that happen to use the same number.
function withoutForgotten(text,marks){
  if(!text||!marks)return text;
  const {factHash}=require('./memory-store.cjs');
  return text.replace(/(暗号|口令|密语|暗语|代号|行李编号|档案编号|归档号|航班号|订单号|车次)(?:是|为|定为|定成|改成|改为|改回|[：:])?\s*(?:[“「『"]([\p{L}\d_-]{2,48})[”」』"]|([\p{L}\d_-]{2,48})(?=[\s，,。；;、！？.!?]|$))/gu,
    (full,key,quoted,plain)=>marks[factHash(key+'“'+(quoted||plain)+'”')]?'（已遗忘）':full);
}
// Preserve short, explicit identifiers verbatim when the summarizer leaves
// them out. Only user text can supply them. Never parse tool or system IDs.
const marker='原话中的约定：';
const item=/(暗号|密语|暗语|代号|行李编号|档案编号|归档号|航班号|订单号|车次)(?:是|为|定为|定成|改成|改为|改回|[：:])?\s*[“「『"]([\p{L}\d_-]{2,48})[”」』"]/gu;
const generated=line=>line.startsWith(marker)&&line.slice(marker.length).replace(item,'').replaceAll('（已遗忘）','').replaceAll('、','').trim()==='';
function summaryForPrompt(text){
  if(suspectDraft(text))return '';
  if(!text.includes(marker))return text;
  const lines=text.split('\n'),body=lines.filter(line=>!generated(line)).join('\n');
  return lines.map(line=>{
    if(!generated(line))return line;
    const missing=[...line.matchAll(item)].filter(([,key,value])=>!body.includes(value)||!body.includes(key));
    return missing.length?marker+missing.map(m=>m[0]).join('、'):'';
  }).join('\n').trim();
}
function preserveIdentifiers(text,rows,previous='',persist=false){
  if(!previous.includes(marker)&&!text.includes(marker)&&!rows.some(row=>row.sender==='user'&&/[“「『"]/.test(row.content)))return text;
  const fields=new Map();
  function scan(source){
    for(const line of source.matchAll(item)){
      const [,key,value]=line;
      const prefix=source.slice(Math.max(0,line.index-18),line.index);
      if(/(?:不是|如果|假设|例如|比如|取消)[^。！？\n]{0,15}$/u.test(prefix))continue;
      const end=line.index+line[0].length;
      if(/^[^。\n！？]{0,8}[?？]/.test(source.slice(end,end+9)))continue;
      fields.set(key,value);
    }
  }
  // Rebuild our own generated line, even when the summarizer echoes it.
  // Do not delete neighboring lines, or read new identifiers from the model.
  for(const line of previous.split('\n'))if(generated(line))scan(line);
  const inherited=new Map(fields);
  for(const row of rows){
    if(row.sender!=='user'||row.type!=='text'||isRecalled(row)||row.meta?.forwardedFromRole)continue;
    for(const clause of String(row.content||'').split(/[，,。；;！\n]/u)){
      // A request in chat never removes an inherited identifier. A completed
      // forget is applied via the stored markers when cleaning the summary.
      if(!/(?:忘掉|忘记|删除|删掉|清除|作废|不要记|别记)/u.test(clause))scan(clause);
    }
  }
  let body=text.split('\n').filter(line=>!generated(line.trim())).join('\n').trim();
  const removed={};
  for(const [key,value] of inherited)if(fields.get(key)!==value)
    removed[require('./memory-store.cjs').factHash(key+'“'+value+'”')]=true;
  if(Object.keys(removed).length)body=withoutForgotten(body,removed);
  // Keep the verified fields in storage even if the prose paraphrases them.
  // The request projection may suppress duplicates, never the next summary.
  const missing=[...fields].filter(([,v])=>persist||inherited.size||!body.includes(v)).map(([k,v])=>k+'“'+v+'”');
  if(!missing.length)return body||'暂无其他约定。';
  const extra=marker+missing.join('、');
  return body.length+extra.length+1<=60000?(body?body+'\n':'')+extra:body;
}
// Only on an empty live lookup: point back to short matching sentences
// already in this conversation, never invent a memory card or a card ID.
function searchWords(query){
  const {tokenize}=require('./memory-store.cjs');
  return [...tokenize(query.slice(0,128))].filter(word=>word.length>=2);
}
const recallFillers=new Set(['我们','之前','记得','还记','还记得','约好','约定','说好','上次','当时','那次','哪个']);
function relevance(query){
  const words=searchWords(query).filter(w=>!recallFillers.has(w));
  return text=>{
    const lower=text.toLowerCase();
    return words.reduce((n,w)=>n+(lower.includes(w)?w.length:0),0);
  };
}
// Bound work even when a single turn contains a very long burst.
function* recentUserLines(turns,first,end,roleId){
  let left=48;
  for(let i=end-1;i>=first&&left>0;i--){
    const rows=turns[i];
    for(let j=rows.length-1;j>=0&&left>0;j--,left--){
      const m=rows[j];
      if(m.roleId===roleId&&m.sender==='user'&&m.status==='sent'&&!isRecalled(m)&&!m.meta?.forwardedFromRole)yield m;
    }
  }
}
// Quote one short user message only from the already loaded idle batch.
// Do not open the SQL gap, advance coverage or turn a quote into a new fact.
function pendingExcerpt(turns,first,end,roleId,query,redact,cards){
  if(first>=end||!query||!/[?？]|记得|还记|之前|说好|约好|约定|上次|当时|那次/u.test(query))return '';
  const scoreText=relevance(query);
  if(cards.some(c=>(c.memoryType==='PLAN'||c.locked||c.importance>=.8)&&scoreText(c.content)))return '';
  const candidates=[];
  for(const m of recentUserLines(turns,first,Math.min(end,first+BATCH_TURNS),roleId)){
    if(m.type!=='text'||m.meta?.quote||m.meta?.expired||m.meta?.kind)continue;
    const text=m.content?.trim();
    if(!text||text.length>240||/[?？<>]|（已遗忘）/u.test(text))continue;
    candidates.push(text);
  }
  let best='';
  for(const text of rankedMatches(candidates,summaryWords(query),new Set(),{newestFirst:true})){
    if(suspectDraft(text)||redact(text,'user')!==text)continue;
    best=text;
    break;
  }
  if(!best)return '';
  // Skip only a duplicate. Two messages about the same place can concern different plans.
  for(const m of recentUserLines(turns,end,turns.length,roleId)){
    const text=m.meta?.transcript||m.content||'';
    if(text.includes(best))return '';
  }
  return best;
}
// Reserve space for matching sentences before filling the rest in original
// order. Count each sentence once rather than rescanning a growing string.
function fitSummary(text,query,room,estimate){
  if(room<=0)return '';
  const scoreText=relevance(query),lines=text.split(/(?<=[。！？；\n])/u);
  const chosen=new Set(),ranked=[],seen=new Set();
  for(let i=lines.length-1;i>=0;i--){
    const line=lines[i];
    if(seen.has(line))continue;
    seen.add(line);
    const cost=estimate(line);
    if(!cost||cost>room)continue;
    ranked.push({i,cost,score:scoreText(line)});
  }
  ranked.sort((a,b)=>b.score-a.score||(b.score?b.i-a.i:a.i-b.i));
  for(const {i,cost} of ranked)if(cost<=room){chosen.add(i);room-=cost;}
  return lines.filter((_,i)=>chosen.has(i)).join('');
}
// Split off the conversational lead-in before forming overlapping tokens.
// Otherwise “我们还记得” creates several matches even without a shared topic.
function summaryWords(query){
  const parts=query.slice(0,128).split(/你?还记得|我们|之前|记得|上次|当时|那次|说好|约好|哪个/u);
  return [...new Set(parts.filter(Boolean).flatMap(searchWords))];
}
function* rankedMatches(texts,words,seen,{newestFirst=false}={}){
  const ranked=[];
  let recent;
  for(const text of texts){
    const lower=text.toLowerCase();
    let longest=0,score=0;
    for(const word of words)if(lower.includes(word)){
      longest=Math.max(longest,word.length);
      score+=word.length;
    }
    if(!score)continue;
    const match={text,longest,score};
    ranked.push(match);
    if(newestFirst&&(!recent||longest>recent.longest))recent=match;
  }
  // Only dated batches and raw messages have a known order. Keep their
  // latest equally specific match, then rank by overlap, without guessing
  // from wording whether a different plan was changed.
  ranked.sort((a,b)=>b.longest-a.longest||(b===recent)-(a===recent)||b.score-a.score);
  // Once “银杏书店” was selected, a bare “书店” in another place is no
  // longer a reason to add it. Independent second topics can still match.
  let fragments;
  for(const {text,longest} of ranked){
    if(seen.size>=2)break;
    if(seen.size&&longest===2){
      if(!fragments){
        fragments=new Set();
        const selected=[...seen][0].toLowerCase();
        for(const w of words)if(w.length===3&&selected.includes(w)){
          fragments.add(w.slice(0,2));fragments.add(w.slice(1));
        }
      }
      const lower=text.toLowerCase();
      if(fragments.size&&!words.some(w=>!fragments.has(w)&&lower.includes(w)))continue;
    }
    yield text;
  }
}
function summaryMatches(text,query,seen,words){
  if(!text||typeof query!=='string'||seen.size>=2)return [];
  words??=summaryWords(query);
  if(!words.length)return [];
  const hits=[];
  const parts=text.split(/[\n。！？；]/u).flatMap(part=>part.startsWith('原话中的约定：')?part.slice('原话中的约定：'.length).split('、'):part);
  const candidates=parts.map(p=>p.trim()).filter(p=>p&&p.length<=240);
  for(const sentence of rankedMatches(candidates,words,seen)){
    if(seen.has(sentence))continue;
    seen.add(sentence);hits.push(sentence);
    if(seen.size>=2)break;
  }
  return hits;
}
module.exports={readBoundary,previousBatch,appendBatch,relevantChapters,pendingExcerpt,fitSummary,leadTurns,MAX_ARCHIVE_CHARS,MAX_CHAPTERS,isRecalled,revision,cleanSummary,containsForgotten,invalidateCovered,invalidateSources,invalidateOnRecall,historyGuard,BATCH_TURNS,summaryAttempt,validateSummary,splitHistory,preserveIdentifiers,summaryForPrompt,withoutForgotten,factRedactor,summaryMatches};
