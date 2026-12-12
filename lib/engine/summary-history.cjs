// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Both local actions and phone sync can recall a message. A full snapshot
// has the actual conversation order. Sparse mutations may omit the anchor.
function invalidateOnRecall(state,message){
  const summary=state.engine?.summaries?.[message.roleId];
  if(!summary)return;
  const anchor=state.messages.findIndex(m=>m.id===summary.coveredMessageId);
  if(anchor>=0){
    const index=state.messages.indexOf(message);
    if(index>anchor)return;
  }else if(message.createdAt>Math.max(summary.coveredUntil||0,summary.updatedAt||0))return;
  delete state.engine.summaries[message.roleId];
}

// A synced recall can land while the summary provider is still working.
// Cancel the stale turn instead of falling back to its original transcript.
function historyGuard(getState,roleId,summary,messages){
  const sourceIds=new Set(messages.filter(m=>m.meta?.kind!=='recalled').map(m=>m.id));
  return ()=>{
    const latest=getState();
    if((summary&&!latest.engine.summaries[roleId])||
      latest.messages.some(m=>m.roleId===roleId&&m.meta?.kind==='recalled'&&sourceIds.has(m.id))){
      require('../state.cjs').fail('整理期间有消息被撤回，请重新发送。',409,'CHAT_HISTORY_CHANGED');
    }
  };
}

// Read the oldest uncovered batch as well as the recent window. A long backlog
// stays in SQLite until the previous batch has a committed summary.
const BATCH_TURNS=12;
function splitHistory(turns,compression,outreach){
  const cap=compression.maxTurns;
  if(cap<1||turns.length<=cap)return {recent:turns,pending:[]};
  const recent=turns.slice(-cap);
  if(outreach||compression.strategy!=='summary')return {recent,pending:[]};
  const take=Math.min(BATCH_TURNS,Math.max(1,Math.ceil(cap/5)),turns.length-1);
  return {recent,pending:turns.slice(0,take)};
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
function preserveIdentifiers(text,rows,previous=''){
  const marker='原话中的约定：';
  if(!previous.includes(marker)&&!rows.some(row=>row.sender==='user'&&/[“「『"]/.test(row.content)))return text;
  const {isForgetRequest}=require('./modules/memory.cjs');
  const fields=new Map();
  const item=/(暗号|密语|暗语|代号|行李编号|档案编号|归档号|航班号|订单号|车次)(?:是|为|定为|定成|改成|改为|改回|[：:])?\s*[“「『"]([\p{L}\d_-]{2,48})[”」』"]/gu;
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
  const generated=line=>line.startsWith(marker)&&line.slice(marker.length).replace(item,'').replaceAll('（已遗忘）','').replaceAll('、','').trim()==='';
  for(const line of previous.split('\n'))if(generated(line))scan(line);
  for(const row of rows){
    if(row.sender!=='user'||row.type!=='text'||row.meta?.kind==='recalled'||row.meta?.forwardedFromRole)continue;
    for(const clause of String(row.content||'').split(/[，,。；;！\n]/u)){
      if(isForgetRequest(clause)||/(?:作废|不要记|别记|清除$)/u.test(clause)){
        const all=/全部|所有|一切/u.test(clause);
        const targets=[...fields].filter(([key,value])=>clause.includes(key)||clause.includes(value));
        if(!targets.length&&all)fields.clear();
        else for(const [key] of targets)fields.delete(key);
        continue;
      }
      if(!/(?:忘掉|忘记|删除|删掉|清除)/u.test(clause))scan(clause);
    }
  }
  const body=text.split('\n').filter(line=>!generated(line.trim())).join('\n').trim();
  const missing=[...fields].filter(([,v])=>!body.includes(v)).map(([k,v])=>k+'“'+v+'”');
  if(!missing.length)return body||'暂无其他约定。';
  const extra=marker+missing.join('、');
  return body.length+extra.length+1<=60000?(body?body+'\n':'')+extra:body;
}
// Only on an empty live lookup: point back to short matching sentences
// already in this conversation, never invent a memory card or a card ID.
function summaryMatches(text,query,seen){
  if(!text||typeof query!=='string'||seen.size>=2)return [];
  const {tokenize}=require('./memory-store.cjs');
  const words=[...tokenize(query.slice(0,128))].filter(word=>word.length>=2);
  if(!words.length)return [];
  const hits=[];
  const parts=text.split(/[\n。！？；]/u).flatMap(part=>part.startsWith('原话中的约定：')?part.slice('原话中的约定：'.length).split('、'):part);
  for(const part of parts){
    const sentence=part.trim();
    if(!sentence||sentence.length>240||seen.has(sentence))continue;
    const lower=sentence.toLowerCase();
    if(words.some(word=>lower.includes(word))){
      seen.add(sentence);hits.push(sentence);
      if(seen.size>=2)break;
    }
  }
  return hits;
}
module.exports={invalidateOnRecall,historyGuard,BATCH_TURNS,splitHistory,preserveIdentifiers,withoutForgotten,summaryMatches};
