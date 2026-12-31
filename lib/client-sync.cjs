// SPDX-License-Identifier: MIT
'use strict';
const {randomUUID,hash:sha256}=require('node:crypto');
const protocol=Object.freeze({name:'pipi-phone',version:1,features:Object.freeze(['state-v1','chat-progress-v1','sync-v1','messages-v1','messages-global-search-v1','messages-context-v1'])});
const hash=value=>sha256('sha256',JSON.stringify(value),'hex');
// The journal retains identifiers and field names, never copies of the application document.
function capture(state,{messages=true}={}){return {revision:state.revision,messages:messages?new Map(state.messages.map(message=>[message.id,hash(message)])):null,fields:new Map(Object.keys(state).filter(key=>!['messages','revision'].includes(key)).map(key=>[key,hash(state[key])]))};}
// Journal descriptors contain only public domain names. All values are
// re-read from one current snapshot, even after multiple missed revisions.
function engineFields(before,after){
  const {publicEngine}=require('./state.cjs'),a=publicEngine(before),b=publicEngine(after);
  const {isDeepStrictEqual:equal}=require('node:util');
  return ['jobs','usageSummary','schedule','memory'].filter(key=>
    !equal(a[key]??a.data[key],b[key]??b.data[key])).map(key=>'engine.'+key);
}
function createJournal({revision=0,maxEntries=256,maxBytes=2*1024*1024}={}){
  let epoch,latest,minimum,entries,bytes;
  function reset(current){epoch=randomUUID();latest=current;minimum=current;entries=[];bytes=0;}
  reset(revision);
  function ensure(current){if(current!==latest)reset(current);}
  function commit(before,state){
    if(before.revision!==latest||state.revision!==before.revision+1){reset(state.revision);return;}
    const existing=new Set(),upsert=[],deleted=[],fields=[];let previousIndex=-1,reordered=false,seenNew=false;
    if(before.messages){
      const positions=new Map([...before.messages.keys()].map((id,index)=>[id,index]));
      for(const message of state.messages){existing.add(message.id);if(before.messages.get(message.id)!==hash(message))upsert.push(message.id);const index=positions.get(message.id);if(index===undefined)seenNew=true;else{if(index<previousIndex||seenNew)reordered=true;previousIndex=index;}}
      for(const id of before.messages.keys())if(!existing.has(id))deleted.push(id);
    }
    for(const key of new Set([...before.fields.keys(),...Object.keys(state)]))if(!['messages','revision'].includes(key)&&before.fields.get(key)!==(Object.hasOwn(state,key)?hash(state[key]):undefined))fields.push(key);
    commitChanges({fromRevision:before.revision,revision:state.revision,upsert,deleted,fields,reordered,removedFields:[...before.fields.keys()].some(key=>!Object.hasOwn(state,key))});
  }
  function commitChanges({fromRevision,revision,upsert=[],deleted=[],fields=[],reordered=false,removedFields=false}){
    if(fromRevision!==latest||revision!==fromRevision+1||reordered||removedFields){reset(revision);return;}
    const entry={revision,upsert:[...new Set(upsert)],deleted:[...new Set(deleted)],fields:[...new Set(fields)]},serialized=JSON.stringify(entry),size=Buffer.byteLength(serialized);
    if(size>maxBytes){reset(revision);return;}
    latest=revision;entries.push({revision,body:Buffer.from(serialized)});bytes+=size;
    while(entries.length>maxEntries||bytes>maxBytes){const removed=entries.shift();bytes-=removed.body.length;minimum=removed.revision;}
  }
  function describe(cursor,current){
    ensure(current);let decoded,reason;
    if(!cursor)reason='initial';
    else{
      try{if(typeof cursor!=='string'||cursor.length>256||!/^[A-Za-z0-9_-]+$/.test(cursor))throw Error();decoded=JSON.parse(Buffer.from(cursor,'base64url').toString());if(!Array.isArray(decoded)||decoded.length!==2||typeof decoded[0]!=='string'||!Number.isSafeInteger(decoded[1])||decoded[1]<0)throw Error();}
      catch{reason='invalid';}
      if(!reason){if(decoded[0]!==epoch)reason='epoch';else if(decoded[1]>latest)reason='ahead';else if(decoded[1]<minimum)reason='expired';}
    }
    const base={schema:1,epoch,revision:latest,cursor:Buffer.from(JSON.stringify([epoch,latest])).toString('base64url')};
    if(reason)return {...base,mode:'reset',reason};
    const ids=new Set(),fields=new Set();for(const stored of entries)if(stored.revision>decoded[1]){const entry=JSON.parse(stored.body.toString('utf8'));for(const id of entry.upsert)ids.add(id);for(const id of entry.deleted)ids.add(id);for(const field of entry.fields)fields.add(field);}
    return {...base,mode:'delta',fromRevision:decoded[1],ids,fields};
  }
  const stats=()=>({entries:entries.length,descriptorBytes:bytes,maxEntries,maxDescriptorBytes:maxBytes,minimumRevision:minimum,revision:latest});
  return {capture,commit,commitChanges,reset,describe,stats};
}
// Normalized databases read indexed columns; json_each remains compatible with older standalone databases.
function createReader({db,parse,state:S,journal}){
  db.function('pipi_sync_index',{deterministic:true},json=>require('../public/chat-text.js')(JSON.parse(json)).toLowerCase());
  db.function('pipi_sync_link',{deterministic:true},value=>/(?:https?:\/\/|www\.)[^\s]+/i.test(value)?1:0);
  const normalized=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get()&&db.prepare("SELECT 1 FROM meta WHERE key='messagesStorageVersion' AND value='table-v1'").get());
  const source=normalized?'messages AS m':"json_each((SELECT json FROM app WHERE id=1),'$.messages') AS m";
  const indexes=normalized?new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row=>row.name)):new Set();
  const searchSource=normalized?(indexes.has('idx_messages_search_seq')?'messages AS m INDEXED BY idx_messages_search_seq':'messages AS m NOT INDEXED'):source;
  const trigram=normalized&&Boolean(db.prepare("SELECT 1 FROM meta WHERE key='messagesSearchVersion' AND value='trigram-v1'").get());
  // Count only enough postings to reject an unselective fragment; common trigrams may occur in every message.
  let termFrequency;
  if(trigram)try{termFrequency=db.prepare('SELECT count(*) AS doc FROM (SELECT rowid FROM messages_search WHERE messages_search MATCH ? LIMIT 2049)');}
  catch(error){if(!/^no such (?:module: fts5|tokenizer: trigram)$/.test(error.message))throw error;}
  const column=key=>normalized?({id:'m.id',roleId:'m.role_id',type:'m.type',createdAt:'m.created_at',status:'m.status'})[key]:`json_extract(m.value,'$.${key}')`;
  const value=normalized?'m.json':'m.value',position=normalized?'m.seq':'CAST(m.key AS INTEGER)';
  const select=`${value} AS value`,matchText=normalized?'instr(CAST(m.search_text AS BLOB),?)>0':'instr(pipi_sync_index(m.value),?)>0';
  function searchCandidates(needle){
    if(!termFrequency)return null;
    const text=needle.toString('utf8'),points=Array.from(text);
    if(points.length<3||text.includes('\0'))return null;
    const grams=[...new Set(points.slice(0,-2).map((_,index)=>points.slice(index,index+3).join('')))];
    const frequencies=[];
    for(const gram of grams){const doc=termFrequency.get('"'+gram.replaceAll('"','""')+'"').doc;frequencies.push({gram,doc});if(!doc)break;}
    frequencies.sort((a,b)=>a.doc-b.doc);
    if(frequencies[0].doc>2048)return null;
    const expression=frequencies.slice(0,3).map(({gram})=>'"'+gram.replaceAll('"','""')+'"').join(' AND ');
    return {sql:"m.seq IN (SELECT rowid FROM messages_search WHERE messages_search MATCH ? UNION SELECT seq FROM messages INDEXED BY idx_messages_search_nul WHERE instr(CAST(search_text AS BLOB),X'00')>0)",expression};
  }
  const revisionStatement=db.prepare("SELECT json_extract(json,'$.revision') AS revision FROM app WHERE id=1");
  const changeStatement=db.prepare('SELECT total_changes() AS local, data_version AS external FROM pragma_data_version');
  const countStatement=db.prepare(normalized?'SELECT count(*) AS n FROM messages':"SELECT json_array_length(json,'$.messages') AS n FROM app WHERE id=1");
  const metaStatement=db.prepare("SELECT json_set(json,'$.messages',json('[]')) AS json FROM app WHERE id=1");
  const roleStatement=db.prepare("SELECT 1 FROM json_each((SELECT json FROM app WHERE id=1),'$.roles') WHERE json_extract(value,'$.id')=? AND coalesce(json_extract(value,'$.deleted'),0)=0");
  let countedRevision=-1,countedStamp='',knownCount=0;
  const stamp=()=>{const next=changeStatement.get();return `${next.local}:${next.external}`;};
  function messageCount(revision){
    if(db.isTransaction)return countStatement.get().n;
    const currentStamp=stamp();
    if(countedRevision!==revision||countedStamp!==currentStamp){
      knownCount=countStatement.get().n;countedRevision=revision;countedStamp=currentStamp;
    }
    return knownCount;
  }
  const readMeta=()=>parse(metaStatement.get().json);
  let changes,revision;
  function currentRevision(){
    // Uncommitted values may be rolled back without increasing total_changes() again.
    if(db.isTransaction)return revisionStatement.get().revision;
    const next=changeStatement.get();
    if(!changes||changes.local!==next.local||changes.external!==next.external){
      revision=revisionStatement.get().revision;
      if(changes&&changes.external!==next.external)journal?.reset(revision);
      changes=next;
    }
    return revision;
  }
  function snapshot(read){
    if(db.isTransaction)return read();
    currentRevision();
    db.exec('BEGIN');
    try{const result=read();db.exec('COMMIT');return result;}
    catch(error){db.exec('ROLLBACK');throw error;}
  }
  function sanitize(rows){
    const messages=rows.map(row=>JSON.parse(row.value)),byRole=new Map(),candidates=new Map();
    for(const message of messages){
      const texts=[];if(message.sender==='assistant'&&['text','voice'].includes(message.type)){texts.push(message.content);if(message.meta?.transcript)texts.push(message.meta.transcript);}if(message.meta?.quote?.sender==='assistant')texts.push(message.meta.quote.content);
      const ids=candidates.get(message.roleId)||new Set();for(const text of texts)for(const match of text.matchAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi))ids.add(match[0].toLowerCase());candidates.set(message.roleId,ids);
    }
    // Most pages contain no leaked message IDs. Only query membership for actual candidates,
    // instead of allocating every historical ID for each small page or role preview.
    for(const [roleId,ids] of candidates)byRole.set(roleId,ids.size?new Set(db.prepare(`SELECT lower(${column('id')}) AS id FROM ${source} WHERE ${column('roleId')}=? AND lower(${column('id')}) IN (SELECT value FROM json_each(?))`).all(roleId,JSON.stringify([...ids])).map(row=>row.id)):new Set());
    return S.publicMessages(messages,byRole);
  }
  function view(cursor,{parts=true}={}){return snapshot(()=>{
    const {ids,fields,...envelope}=journal.describe(cursor,currentRevision());
    if(envelope.mode==='reset'){
      const meta=S.publicState(readMeta());
      const heads=normalized?meta.roles.filter(role=>!role.deleted).map(role=>db.prepare('SELECT json AS value,seq AS position FROM messages WHERE role_id=? ORDER BY seq DESC LIMIT 1').get(role.id)).filter(Boolean).sort((a,b)=>a.position-b.position):db.prepare(`SELECT value FROM (SELECT ${select},${position} AS position,row_number() OVER (PARTITION BY ${column('roleId')} ORDER BY ${position} DESC) AS rank FROM ${source}) WHERE rank=1 ORDER BY position`).all();
      meta.messages=sanitize(heads);return {...envelope,messageCoverage:'heads',state:meta};
    }
    const selected=ids.size?db.prepare(`SELECT ${select} FROM ${source} WHERE ${column('id')} IN (SELECT value FROM json_each(?)) ORDER BY ${position}`).all(JSON.stringify([...ids])):[],upsertMessages=sanitize(selected),present=new Set(upsertMessages.map(message=>message.id)),replace={};
    let engine;
    if(fields.size){
      const meta=S.publicState(readMeta());
      const keys=[...fields].filter(k=>k.startsWith('engine.')).map(k=>k.slice(7));
      if(keys.length){
        if(!parts)fields.add('engine');
        else engine=Object.fromEntries(keys.map(k=>[k,meta.engine[k]??meta.engine.data[k]??null]));
      }
      if(fields.has('settings')){fields.add('voiceAvailability');fields.add('imageAvailability');fields.add('paymentAvailability');}
      // Semantic labels are private storage fields projected onto public stickers.
      if(fields.has('stickerSemantics')){fields.add('stickers');fields.add('roles');}
      for(const field of fields)if(!['messages','revision'].includes(field)&&Object.hasOwn(meta,field))replace[field]=meta[field];
    }
    return {...envelope,changes:{...(engine?{engine}:{}),upsertMessages,deleteMessageIds:[...ids].filter(id=>!present.has(id)),replace}};
  });}
  function role(roleId){if(!roleStatement.get(roleId))S.fail('角色不存在',404,'NOT_FOUND');}
  function before(roleId,beforeId){if(!beforeId)return Infinity;const row=db.prepare(`SELECT ${position} AS position FROM ${source} WHERE ${column('id')}=? AND ${column('roleId')}=?`).get(beforeId,roleId);if(!row)S.fail('这条分页定位消息已删除，请重新载入最近消息',409,'MESSAGE_ANCHOR_GONE');return row.position;}
  // Resolve both sides against the same snapshot and storage order. Timestamps
  // can coincide or be out of sequence when messages have been imported.
  function contextPage(roleId,limit,aroundId,afterId){
    const anchor=before(roleId,aroundId||afterId),left=aroundId?Math.floor(limit/2):0,right=limit-left;
    const range=`FROM ${source} WHERE ${column('roleId')}=? AND ${position}`;
    const earlier=aroundId?db.prepare(`SELECT ${select} ${range}<? ORDER BY ${position} DESC LIMIT ?`).all(roleId,anchor,left+1):[];
    const later=db.prepare(`SELECT ${select} ${range}${aroundId?'>=':'>'}? ORDER BY ${position} ASC LIMIT ?`).all(roleId,anchor,right+1);
    const hasMore=!!afterId||earlier.length>left,hasNewer=later.length>right;
    const messages=sanitize(earlier.slice(0,left).reverse().concat(later.slice(0,right)));
    const revision=currentRevision();
    return {schema:1,epoch:journal.describe(undefined,revision).epoch,revision,roleId,messages,hasMore,hasNewer,
      nextBeforeId:hasMore&&messages.length?messages[0].id:null};
  }
  function page({roleId,limit,beforeId,aroundId,afterId,query='',type='all',from,to,status}){return snapshot(()=>{
    if(aroundId||afterId){
      if(beforeId||aroundId&&afterId||query||type!=='all'||from!==undefined||to!==undefined||status!==undefined)S.fail('聊天记录定位参数冲突');
      role(roleId);return contextPage(roleId,limit,aroundId,afterId);
    }
    role(roleId);const anchor=before(roleId,beforeId),params=[roleId],filters=[`${column('roleId')}=?`];
    if(Number.isFinite(anchor)){filters.push(`${position}<?`);params.push(anchor);}
    let candidates;
    if(query){const needle=normalized?Buffer.from(query.toLowerCase(),'utf8'):query.toLowerCase();filters.push(matchText);params.push(needle);if(normalized)candidates=searchCandidates(needle);if(candidates){filters.push(candidates.sql);params.push(candidates.expression);}}
    if(type==='image')filters.push(normalized?'m.has_image=1':`(${column('type')}='image' OR coalesce(json_extract(m.value,'$.meta.image'),'')<>'')`);
    else if(type==='payment')filters.push(`${column('type')} IN ('transfer','redpacket')`);
    else if(['voice','forward'].includes(type)){filters.push(`${column('type')}=?`);params.push(type);}
    else if(type==='link')filters.push(`${column('type')}='text' AND `+(normalized?'m.has_link=1':"pipi_sync_link(json_extract(m.value,'$.content'))"));
    let filterFrom=from!==undefined,filterTo=to!==undefined;
    if(normalized&&(filterFrom||filterTo)){
      // A range covering the whole conversation need not sort the date index before taking its latest page.
      const first=db.prepare('SELECT created_at FROM messages WHERE role_id=? ORDER BY created_at LIMIT 1').get(roleId);
      if(first){const last=db.prepare('SELECT created_at FROM messages WHERE role_id=? ORDER BY created_at DESC LIMIT 1').get(roleId);if(filterFrom&&from<=first.created_at)filterFrom=false;if(filterTo&&to>last.created_at)filterTo=false;}
    }
    if(filterFrom){filters.push(`${column('createdAt')}>=?`);params.push(from);}if(filterTo){filters.push(`${column('createdAt')}<?`);params.push(to);}
    if(status!==undefined){filters.push(`${column('status')}=?`);params.push(status);}
    // Select sequence numbers first so range queries sort small index entries, then load just this page's JSON.
    const pageIndex=normalized&&({image:'idx_messages_role_image_seq',link:'idx_messages_role_link_seq',payment:'idx_messages_role_type_seq'})[type];
    const pageSource=candidates?'messages AS m NOT INDEXED':pageIndex&&indexes.has(pageIndex)?`messages AS m INDEXED BY ${pageIndex}`:source;
    const total=!beforeId&&(query||type!=='all'||from!==undefined||to!==undefined)?db.prepare(`SELECT count(*) AS n FROM ${pageSource} WHERE ${filters.join(' AND ')}`).get(...params).n:undefined;
    const selection=`FROM ${pageSource} WHERE ${filters.join(' AND ')} ORDER BY ${position} DESC LIMIT ?`;
    const rows=db.prepare(normalized?`SELECT json AS value FROM messages WHERE seq IN (SELECT ${position} ${selection}) ORDER BY seq DESC`:`SELECT ${select} ${selection}`).all(...params,limit+1),hasMore=rows.length>limit;if(hasMore)rows.pop();rows.reverse();const messages=sanitize(rows);
    const revision=currentRevision();return {schema:1,epoch:journal.describe(undefined,revision).epoch,revision,roleId,messages,hasMore,nextBeforeId:hasMore?messages[0].id:null,...(total===undefined?{}:{total})};
  });}
  function byIds(roleId,ids){return snapshot(()=>{
    role(roleId);
    const rows=normalized?db.prepare('SELECT m.json AS value FROM json_each(?) AS requested CROSS JOIN messages AS m WHERE m.id=requested.value AND m.role_id=? ORDER BY m.seq').all(JSON.stringify([...new Set(ids)]),roleId):db.prepare(`SELECT ${select} FROM ${source} WHERE ${column('roleId')}=? AND ${column('id')} IN (SELECT value FROM json_each(?)) ORDER BY ${position}`).all(roleId,JSON.stringify(ids));
    const messages=sanitize(rows),present=new Set(messages.map(message=>message.id)),revision=currentRevision();
    return {schema:1,epoch:journal.describe(undefined,revision).epoch,revision,roleId,messages,missingIds:ids.filter(id=>!present.has(id))};
  });}
  function globalSearch({query,limit,beforeId,group=false}){return snapshot(()=>{
    const conditions=[matchText,`${column('roleId')} IN (SELECT json_extract(value,'$.id') FROM json_each((SELECT json FROM app WHERE id=1),'$.roles') WHERE coalesce(json_extract(value,'$.deleted'),0)=0)`],params=[normalized?Buffer.from(query.toLowerCase(),'utf8'):query.toLowerCase()];
    const candidates=normalized&&searchCandidates(params[0]);if(candidates){conditions.push(candidates.sql);params.push(candidates.expression);}
    if(group){
      // Apply the keyset cursor *after* grouping, so one busy conversation
      // cannot displace the next friend or reappear on subsequent pages.
      const anchor=beforeId?db.prepare(`SELECT ${position} AS pos FROM ${source} WHERE ${column('id')}=?`).get(beforeId):null;
      if(beforeId&&!anchor)S.fail('定位消息已删除，请重新搜索',409,'MESSAGE_ANCHOR_GONE');
      const rows=db.prepare(`WITH hits AS (
        SELECT ${column('roleId')} AS friend,count(*) AS n,max(${position}) AS latest
        FROM ${candidates?'messages AS m NOT INDEXED':searchSource} WHERE ${conditions.join(' AND ')}
        GROUP BY ${column('roleId')} ${anchor?'HAVING max('+position+')<?':''}
        ORDER BY latest DESC LIMIT ?
      ) SELECT hits.friend,hits.n,${select} FROM hits JOIN ${source} ON ${position}=hits.latest ORDER BY latest DESC`)
        .all(...params,...(anchor?[anchor.pos]:[]),limit+1);
      const hasMore=rows.length>limit;if(hasMore)rows.pop();
      const messages=sanitize(rows);
      return {grouped:true,messages,hasMore,nextBeforeId:hasMore?messages.at(-1).id:null,roleCounts:Object.fromEntries(rows.map(row=>[row.friend,row.n]))};
    }
    const roleCounts=beforeId?undefined:Object.fromEntries(db.prepare(`SELECT ${column('roleId')} AS roleId,count(*) AS n FROM ${candidates?'messages AS m NOT INDEXED':searchSource} WHERE ${conditions.join(' AND ')} GROUP BY ${column('roleId')}`).all(...params).map(row=>[row.roleId,row.n]));
    if(beforeId){
      const anchor=db.prepare(`SELECT ${position} AS position FROM ${source} WHERE ${column('id')}=?`).get(beforeId);
      if(!anchor)S.fail('定位消息已删除，请重新搜索',409,'MESSAGE_ANCHOR_GONE');
      conditions.push(`${position}<?`);params.push(anchor.position);
    }
    // The primary seq order can stop at LIMIT. A role index would collect and sort every matching contact first.
    const selection=`FROM ${candidates?'messages AS m NOT INDEXED':searchSource} WHERE ${conditions.join(' AND ')} ORDER BY ${position} DESC LIMIT ?`;
    const rows=db.prepare(normalized?`SELECT json AS value FROM messages WHERE seq IN (SELECT ${position} ${selection}) ORDER BY seq DESC`:`SELECT ${select} ${selection}`).all(...params,limit+1);
    const hasMore=rows.length>limit;if(hasMore)rows.pop();
    const messages=sanitize(rows);return {messages,hasMore,nextBeforeId:hasMore?messages.at(-1).id:null,...(roleCounts?{roleCounts}:{})};
  });}
  return {view,page,byIds,globalSearch,messageCount,currentRevision};
}
module.exports={engineFields,protocol,createJournal,createReader,capture};
