// SPDX-License-Identifier: MIT
'use strict';

const searchable=require('../public/chat-text.js');
const VERSION='table-v1';
function freeze(value){
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const item of Object.values(value))freeze(item);
    Object.freeze(value);
  }
  return value;
}
function metadata(state){return Object.fromEntries(Object.keys(state).map(key=>[key,key==='messages'?[]:state[key]]));}
function readState(db){
  const state=JSON.parse(db.prepare('SELECT json FROM app WHERE id=1').get().json);
  if(db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value===VERSION&&!state.messages.length)state.messages=db.prepare('SELECT json FROM messages ORDER BY seq').all().map(row=>JSON.parse(row.json));
  return state;
}
function create({db}){
  db.exec(`CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,role_id TEXT NOT NULL,
    sender TEXT NOT NULL,type TEXT NOT NULL,status TEXT NOT NULL,created_at INTEGER NOT NULL,
    search_text TEXT NOT NULL DEFAULT '',has_image INTEGER NOT NULL DEFAULT 0,has_link INTEGER NOT NULL DEFAULT 0,json TEXT NOT NULL
  );`);
  const indexes=`CREATE INDEX IF NOT EXISTS idx_messages_role_seq ON messages(role_id,seq DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_user_seq ON messages(role_id,seq DESC) WHERE sender='user';
  CREATE INDEX IF NOT EXISTS idx_messages_role_type_seq ON messages(role_id,type,seq DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_role_created ON messages(role_id,created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_role_lower_id ON messages(role_id,lower(id));
  CREATE INDEX IF NOT EXISTS idx_messages_search_seq ON messages(seq DESC,search_text);
  CREATE INDEX IF NOT EXISTS idx_messages_role_image_seq ON messages(role_id,seq DESC) WHERE has_image=1;
  CREATE INDEX IF NOT EXISTS idx_messages_role_link_seq ON messages(role_id,seq DESC) WHERE has_link=1;
  CREATE INDEX IF NOT EXISTS idx_messages_status ON messages(status) WHERE status='pending';`;
  const searchTriggers=`
    CREATE TRIGGER IF NOT EXISTS messages_search_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_search(rowid,search_text) VALUES(new.seq,new.search_text);
    END;
    CREATE TRIGGER IF NOT EXISTS messages_search_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_search(messages_search,rowid,search_text) VALUES('delete',old.seq,old.search_text);
    END;
    CREATE TRIGGER IF NOT EXISTS messages_search_au AFTER UPDATE OF search_text,seq ON messages
    WHEN old.search_text IS NOT new.search_text OR old.seq<>new.seq BEGIN
      INSERT INTO messages_search(messages_search,rowid,search_text) VALUES('delete',old.seq,old.search_text);
      INSERT INTO messages_search(rowid,search_text) VALUES(new.seq,new.search_text);
    END;`;
  const dropSearchTriggers=()=>db.exec('DROP TRIGGER IF EXISTS messages_search_ai;DROP TRIGGER IF EXISTS messages_search_ad;DROP TRIGGER IF EXISTS messages_search_au');
  function createIndexes(rebuildSearch=false){
    db.exec(indexes);
    const ready=Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages_search'").get()&&db.prepare("SELECT 1 FROM meta WHERE key='messagesSearchVersion' AND value='trigram-v1'").get());
    db.exec("CREATE INDEX IF NOT EXISTS idx_messages_search_nul ON messages(seq) WHERE instr(CAST(search_text AS BLOB),X'00')>0");
    try{
      db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS messages_search USING fts5(search_text,content='messages',content_rowid='seq',tokenize='trigram case_sensitive 1',detail='none',columnsize=0)");
      // Opening an existing virtual table also checks this Node build's tokenizer support.
      db.prepare('SELECT rowid FROM messages_search WHERE messages_search MATCH ? LIMIT 1');
    }catch(error){
      if(!/^no such (?:module: fts5|tokenizer: trigram)$/.test(error.message))throw error;
      dropSearchTriggers();db.prepare("DELETE FROM meta WHERE key='messagesSearchVersion'").run();return;
    }
    if(rebuildSearch||!ready){db.exec("INSERT INTO messages_search(messages_search) VALUES('rebuild')");setMeta.run('messagesSearchVersion','trigram-v1');}
    db.exec(searchTriggers);
  }
  // An older SQLite build must disable unsupported FTS triggers before compiling message writes.
  const lazyWrite=sql=>{let statement;return {run:(...args)=>(statement??=db.prepare(sql)).run(...args)};};
  const insert=lazyWrite('INSERT INTO messages(id,role_id,sender,type,status,created_at,search_text,has_image,has_link,json) VALUES(?,?,?,?,?,?,?,?,?,?)');
  const update=lazyWrite('UPDATE messages SET role_id=?,sender=?,type=?,status=?,created_at=?,search_text=?,has_image=?,has_link=?,json=? WHERE id=?');
  const remove=lazyWrite('DELETE FROM messages WHERE id=?');
  const writeMetadata=db.prepare('UPDATE app SET json=? WHERE id=1');
  const setMeta=db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  db.function('pipi_message_index',{deterministic:true},json=>searchable(JSON.parse(json)).toLowerCase());
  db.function('pipi_message_link',{deterministic:true},value=>/(?:https?:\/\/|www\.)[^\s]+/i.test(value)?1:0);
  let jsonEach='jsonb_each',rowJson='json(value)';
  try{db.prepare("SELECT value FROM jsonb_each('[]')");}
  catch(error){if(!error.message.includes('no such table: jsonb_each'))throw error;jsonEach='json_each';rowJson='value';}
  let cached,byteLengths,positions,totalBytes=0,totalCount;
  const normalized=()=>db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value===VERSION;
  function columns(message,json){
    return [message.roleId,message.sender,message.type,message.status,message.createdAt,
      searchable(message).toLowerCase(),
      message.type==='image'||Boolean(message.meta?.image)?1:0,message.type==='text'&&/(?:https?:\/\/|www\.)[^\s]+/i.test(message.content)?1:0,json];
  }
  function insertMessage(message,json=JSON.stringify(message)){insert.run(message.id,...columns(message,json));}
  function invalidate(){cached=undefined;byteLengths=undefined;positions=undefined;totalCount=undefined;}
  function statistics(){
    if(totalCount===undefined){
      const row=normalized()?db.prepare('SELECT count(*) AS n,coalesce(sum(length(CAST(json AS BLOB))),0) AS bytes FROM messages').get():db.prepare("SELECT count(*) AS n,coalesce(sum(length(CAST(value AS BLOB))),0) AS bytes FROM json_each((SELECT json FROM app WHERE id=1),'$.messages')").get();
      totalCount=row.n;totalBytes=row.bytes;
    }
    return {count:totalCount,bytes:totalBytes};
  }
  function replace(state){
    dropSearchTriggers();
    db.exec('DELETE FROM messages');
    const staged=state.messages[Symbol.for('pipi.stagedMessages')];
    for(const message of staged?staged.rows():state.messages)insertMessage(message);
    writeMetadata.run(JSON.stringify(metadata(state)));
    setMeta.run('messageReadableIndex','2');setMeta.run('messagesStorageVersion',VERSION);
    createIndexes(true);
    invalidate();
  }
  function migrate(onMigrate){
    const started=performance.now();
    db.exec('BEGIN IMMEDIATE');
    try{
      const current=db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value;
      const count=db.prepare("SELECT json_array_length(json,'$.messages') AS n FROM app WHERE id=1").get().n;
      if(current===VERSION&&!count){
        const rebuild=!db.prepare("SELECT 1 FROM meta WHERE key='messageReadableIndex' AND value='2'").get();
        if(rebuild){
          dropSearchTriggers();
          db.exec(`UPDATE messages SET search_text=pipi_message_index(json) WHERE type IN ('image','redpacket','transfer','forward') OR instr(json,'"caption"') OR instr(json,'"recalled"')`);
          setMeta.run('messageReadableIndex','2');
        }
        createIndexes(rebuild);db.exec('COMMIT');return false;
      }
      dropSearchTriggers();
      const previousSequence=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='messages'").get()?.seq||0;
      db.exec('DELETE FROM messages');
      // The array position defines history order. Writing it directly avoids sorting all message bodies.
      db.prepare(`INSERT INTO messages(seq,id,role_id,sender,type,status,created_at,search_text,has_image,has_link,json)
        SELECT ? + CAST(key AS INTEGER) + 1,json_extract(value,'$.id'),json_extract(value,'$.roleId'),json_extract(value,'$.sender'),json_extract(value,'$.type'),json_extract(value,'$.status'),json_extract(value,'$.createdAt'),
          pipi_message_index(${rowJson}),
          CASE WHEN json_extract(value,'$.type')='image' OR coalesce(json_extract(value,'$.meta.image'),'')<>'' THEN 1 ELSE 0 END,
          CASE WHEN json_extract(value,'$.type')='text' THEN pipi_message_link(json_extract(value,'$.content')) ELSE 0 END,${rowJson}
        FROM ${jsonEach}((SELECT json FROM app WHERE id=1),'$.messages')`).run(previousSequence);
      db.exec("UPDATE app SET json=json_set(json,'$.messages',json('[]')) WHERE id=1");
      setMeta.run('messageReadableIndex','2');setMeta.run('messagesStorageVersion',VERSION);createIndexes(true);invalidate();db.exec('COMMIT');
    }
    catch(error){db.exec('ROLLBACK');throw error;}
    onMigrate?.(performance.now()-started);
    return true;
  }
  function messages(){
    if(!cached){
      const rows=normalized()?db.prepare('SELECT json FROM messages ORDER BY seq').iterate():JSON.parse(db.prepare('SELECT json FROM app WHERE id=1').get().json).messages.map(message=>({json:JSON.stringify(message)}));
      byteLengths=[];positions=new Map();totalBytes=0;cached=[];
      for(const row of rows){const message=freeze(JSON.parse(row.json)),bytes=Buffer.byteLength(row.json);positions.set(message.id,cached.length);byteLengths.push(bytes);totalBytes+=bytes;cached.push(message);}
      Object.freeze(cached);
      totalCount=cached.length;
    }
    return cached;
  }
  function draft(base,scope=true){
    if(scope===false){const stats=statistics();base.messages=Object.freeze([]);return {state:base,array:base.messages,scope,stats,count:()=>stats.count};}
    if(typeof scope==='object'&&normalized()){
      scope={...scope,sparse:true};
      const source=new Map(),stats=statistics();base.messages=[];
      const wholeRole=scope.roleId&&!scope.ids&&!scope.append;
      if(wholeRole||scope.ids?.length){
        const ids=JSON.stringify(scope.ids||[]);
        const query=wholeRole?'role_id=?':scope.references?"id IN (SELECT value FROM json_each(?)) OR json_extract(json,'$.meta.quote.messageId') IN (SELECT value FROM json_each(?)) OR type='forward' OR instr(json,'copySource') OR instr(json,'quoteSource')":"id IN (SELECT value FROM json_each(?))";
        const rows=db.prepare(`SELECT json FROM messages WHERE ${query} ORDER BY seq`).iterate(...(wholeRole?[scope.roleId]:scope.references?[ids,ids]:[ids]));
        for(const row of rows){const message=JSON.parse(row.json);source.set(message.id,{json:row.json});base.messages.push(message);}
      }
      return {state:base,source,stats,scope,scoped:base.messages,count:()=>stats.count+base.messages.length-source.size};
    }
    const source=messages();
    let selected;
    if(scope!==false){
      if(typeof scope==='object'){
        selected=new Set(scope.ids||[]);
        if(scope.references&&selected.size){
          const targets=new Set(selected);
          for(const message of source){
            if(targets.has(message.meta?.quote?.messageId)||message.type==='forward'||message.meta?.copySource||message.meta?.quote?.quoteSource)selected.add(message.id);
          }
        }
        if(scope.roleId&&!scope.ids&&!scope.append)for(const message of source)if(message.roleId===scope.roleId)selected.add(message.id);
      }
      base.messages=source.slice();
      if(selected)for(const id of selected){const index=positions.get(id);if(index!==undefined)base.messages[index]=structuredClone(source[index]);}
      else base.messages=structuredClone(source);
    }else base.messages=source;
    return {state:base,source,array:base.messages,scope,selected,count:()=>base.messages.length,scoped:selected?[...selected].flatMap(id=>{const index=positions.get(id);return index===undefined?[]:[base.messages[index]];}):base.messages};
  }
  function changes(draft){
    const {state,source,scope,selected}=draft;
    if(scope===false){if(state.messages!==draft.array)throw new Error('元数据事务不能替换聊天消息');return {upsert:[],deleted:[],reordered:false,bytes:draft.stats.bytes,count:draft.stats.count,state,metadataOnly:true};}
    if(scope.sparse&&source instanceof Map){
      const present=new Set(),upsert=[],deleted=[];let bytes=draft.stats.bytes;
      for(const message of state.messages){
        present.add(message.id);const previous=source.get(message.id),json=JSON.stringify(message);
        if(!previous||json!==previous.json){const original=previous&&(cached&&positions.has(message.id)&&JSON.stringify(cached[positions.get(message.id)])===previous.json?cached[positions.get(message.id)]:freeze(JSON.parse(previous.json)));upsert.push({message,json,existing:Boolean(previous),previous:original||undefined});bytes+=Buffer.byteLength(json)-(previous?Buffer.byteLength(previous.json):0);}
      }
      for(const [id,row]of source)if(!present.has(id)){deleted.push(id);bytes-=Buffer.byteLength(row.json);}
      return {upsert,deleted,reordered:false,bytes,count:draft.count(),state,sparse:true};
    }
    const upsert=[],deleted=[];let bytes=totalBytes,reordered=false;
    const fast=scope===false&&state.messages===source||typeof scope==='object'&&scope.append===true&&state.messages===draft.array&&state.messages.length>=source.length;
    const candidates=scope===false&&fast?[]:fast?[...[...(selected||[])].flatMap(id=>{const index=positions.get(id);return index===undefined?[]:[state.messages[index]];}),...state.messages.slice(source.length)]:state.messages;
    let present,lastPosition=-1,seenNew=false;
    if(!fast)present=new Set();
    for(const message of candidates){
      const index=positions.get(message.id),previous=index===undefined?undefined:source[index];
      if(!fast){present.add(message.id);if(index===undefined)seenNew=true;else{if(index<lastPosition||seenNew)reordered=true;lastPosition=index;}}
      if(index!==undefined&&message===source[index])continue;
      const json=JSON.stringify(message);
      if(previous===undefined||JSON.stringify(previous)!==json){upsert.push({message,json,existing:previous!==undefined,previous});bytes+=Buffer.byteLength(json)-(index===undefined?0:byteLengths[index]);}
    }
    if(!fast)for(const [id,index]of positions)if(!present.has(id)){deleted.push(id);bytes-=byteLengths[index];}
    return {upsert,deleted,reordered,bytes,state,fast,selected};
  }
  function apply(change,metadataJson=JSON.stringify(metadata(change.state))){
    if(!normalized()){
      if(change.metadataOnly)db.prepare("UPDATE app SET json=json_set(?,'$.messages',json_extract(json,'$.messages')) WHERE id=1").run(metadataJson);
      else writeMetadata.run(JSON.stringify(change.state));
      invalidate();return;
    }
    if(change.reordered){db.exec('DELETE FROM messages');for(const message of change.state.messages)insertMessage(message);}
    else{
      for(const id of change.deleted)remove.run(id);
      for(const row of change.upsert)if(row.existing)update.run(...columns(row.message,row.json),row.message.id);else insertMessage(row.message,row.json);
    }
    writeMetadata.run(metadataJson);
  }
  function accept(change){
    if(change.metadataOnly)return;
    if(change.sparse){
      for(const row of change.upsert)freeze(row.message);
      if(cached&&change.upsert.length&&!change.deleted.length){
        const next=cached.slice();
        for(const row of change.upsert){
          const id=row.message.id,index=positions.get(id)??next.length;
          next[index]=row.message;
          byteLengths[index]=Buffer.byteLength(row.json);
          positions.set(id,index);
        }
        cached=Object.freeze(next);
      }else if(cached&&change.deleted.length){
        const deleted=new Set(change.deleted),changed=new Map(change.upsert.map(row=>[row.message.id,row])),next=[],lengths=[];
        for(let index=0;index<cached.length;index++){
          const message=cached[index];if(deleted.has(message.id))continue;const row=changed.get(message.id);
          next.push(row?row.message:message);lengths.push(row?Buffer.byteLength(row.json):byteLengths[index]);changed.delete(message.id);
        }
        for(const row of changed.values()){next.push(row.message);lengths.push(Buffer.byteLength(row.json));}
        cached=Object.freeze(next);byteLengths=lengths;positions=new Map();for(let index=0;index<cached.length;index++)positions.set(cached[index].id,index);
      }
      totalBytes=change.bytes;totalCount=change.count;return;
    }
    if(!cached){change.state.messages=messages();return;}
    const changed=new Map(change.upsert.map(row=>[row.message.id,row]));
    for(const row of change.upsert)freeze(row.message);
    if(change.state.messages!==cached){
      const count=cached.length;
      const nextLengths=change.fast?byteLengths:[];
      const indexes=change.fast?[...[...(change.selected||[])].flatMap(id=>{const index=positions.get(id);return index===undefined?[]:[index];}),...Array.from({length:change.state.messages.length-count},(_,index)=>count+index)]:change.state.messages.keys();
      for(const index of indexes){
        const message=change.state.messages[index],previous=positions.get(message.id),row=changed.get(message.id);
        if(!row&&previous!==undefined)change.state.messages[index]=cached[previous];
        if(!change.fast||row)nextLengths[index]=row?Buffer.byteLength(row.json):byteLengths[previous];
      }
      cached=Object.freeze(change.state.messages);
      if(change.fast)for(let index=count;index<cached.length;index++)positions.set(cached[index].id,index);
      else positions=new Map(cached.map((message,index)=>[message.id,index]));
      byteLengths=nextLengths;
    }
    totalBytes=change.bytes;
    totalCount=change.state.messages.length;
  }
  function size(state,change,metadataBytes=Buffer.byteLength(JSON.stringify(metadata(state)))){return metadataBytes+(change?.bytes??statistics().bytes)+Math.max(0,(change?.count??state[Symbol.for('pipi.messageCount')]?.()??state.messages.length)-1);}
  function byId(id){
    if(!cached&&normalized()){const row=db.prepare('SELECT json FROM messages WHERE id=?').get(id);return row?freeze(JSON.parse(row.json)):undefined;}
    messages();const index=positions.get(id);return index===undefined?undefined:cached[index];
  }
  // A receipt needs only its row and newer incoming rows. In particular, don't
  // materialize the entire history for an otherwise metadata-only read action.
  const findSequence=db.prepare('SELECT seq FROM messages WHERE id=? AND role_id=?');
  const hasConversationMessages=db.prepare('SELECT 1 FROM messages WHERE role_id=? LIMIT 1');
  const countNewer=db.prepare(`SELECT count(*) AS n FROM (
    SELECT 1 FROM messages WHERE role_id=? AND seq>? AND status='sent' AND
      (sender='assistant' OR (sender='system' AND json_extract(json,'$.meta.kind')='pat' AND json_extract(json,'$.meta.author')=role_id))
    LIMIT ?
  )`);
  let tracked,serverNewer,unreadMember,fromPhone;
  function usePhoneJournal(){
    fromPhone=db.prepare('SELECT 1 FROM phone_log WHERE id=? AND received=-2');
    serverNewer=db.prepare(`SELECT count(*) AS n FROM (
      SELECT 1 FROM messages m WHERE m.role_id=? AND m.seq>? AND m.status='sent'
        AND (m.sender='assistant' OR (m.sender='system' AND json_extract(m.json,'$.meta.kind')='pat' AND json_extract(m.json,'$.meta.author')=m.role_id))
        AND NOT EXISTS (SELECT 1 FROM phone_log l WHERE l.id=m.id AND l.received=-2) LIMIT ?
    )`);
  }
  function useUnreadIndex(){
    unreadMember=db.prepare('SELECT 1 FROM phone_unread WHERE role_id=? AND id=?');
    tracked=db.prepare('SELECT count(*) AS n FROM phone_unread u JOIN messages m ON m.id=u.id WHERE u.role_id=? AND m.seq>?');
  }
  function unreadCandidate(roleId,id){
    if(unreadMember)return Boolean(unreadMember.get(roleId,id));
    return !fromPhone?.get(id);
  }
  function incomingAfter(roleId,id,limit){
    if(!normalized())return require('./state/messages.cjs').incomingAfter(messages(),roleId,id,limit);
    if(id===null)return hasConversationMessages.get(roleId)?limit:0;
    const anchor=findSequence.get(id,roleId);
    if(tracked&&anchor)return Math.min(limit,tracked.get(roleId,anchor.seq).n);
    return anchor?(serverNewer||countNewer).get(roleId,anchor.seq,limit).n:limit;
  }
  // History tools seek by the same sequence as chat. SQL supplies bounded
  // batches, not final pages: the caller still verifies current permissions,
  // redaction and exact display text before counting each candidate.
  function* targetRows(roleId,{before,action,ctx,now,query='',window=false}){
    let cursor=Number.MAX_SAFE_INTEGER;
    if(before){
      const anchor=db.prepare('SELECT seq FROM messages WHERE role_id=? AND id=?').get(roleId,before);
      if(!anchor)require('./state.cjs').fail('上一页定位的消息已不存在，请重新查询');
      cursor=anchor.seq;
    }
    const filters=['role_id=?','seq<?'],params=[];
    let index='idx_messages_role_seq';
    if(!window){
      const pending=[...new Set([ctx.targetId,...(ctx.liveRequestIds||[])].filter(Boolean))];
      if(pending.length){
        filters.push("(status='sent' OR (status='pending' AND sender='user' AND id IN (SELECT value FROM json_each(?))))");
        params.push(JSON.stringify(pending));
      }else filters.push("status='sent'");
      filters.push("json_extract(json,'$.meta.kind') IS NOT 'recalled'",
        "coalesce(json_extract(json,'$.meta.recalledBy'),'') NOT IN ('user','assistant')");
      if(action==='reply_quote'){
        index='idx_messages_user_seq';filters.push("sender='user'");
      }else if(action==='recall_message'){
        index='idx_messages_role_created';
        filters.push("created_at>=?","((sender='assistant' AND type IN ('text','image','voice','forward')) OR (sender='system' AND json_extract(json,'$.meta.kind')='pat' AND json_extract(json,'$.meta.author')=role_id))");
        params.push(now-120000);
      }else if(['send_photo','send_image'].includes(action)){
        index='idx_messages_role_image_seq';
        filters.push("has_image=1","sender IN ('user','assistant')","coalesce(json_extract(json,'$.meta.expired.kind'),json_extract(json,'$.expired.kind'),'')<>'image'");
        if(ctx.settings?.allowStickers===false)filters.push("coalesce(json_extract(json,'$.meta.stickerId'),'')=''");
      }else return;
      // The search column is exact for plain user text. Captions, voice,
      // sticker meanings and assistant text need the original projection.
      if(query){
        filters.push("(sender<>'user' OR type<>'text' OR has_image=1 OR instr(search_text,?)>0 OR json_extract(json,'$.meta.unavailable') OR json_extract(json,'$.meta.transcript') IS NOT NULL)");
        params.push(query);
      }
    }
    const limit=window?30:9;
    const statement=db.prepare('SELECT seq,json FROM messages INDEXED BY '+index+' WHERE '+filters.join(' AND ')+' ORDER BY seq DESC LIMIT ?');
    for(;;){
      const batch=statement.all(roleId,cursor,...params,limit);
      for(const row of batch)yield JSON.parse(row.json);
      if(batch.length<limit)return;
      cursor=batch.at(-1).seq;
    }
  }
  function updateRows(rows){for(const message of rows)update.run(...columns(message,JSON.stringify(message)),message.id);invalidate();}
  return {targetRows,migrate,replace,messages,byId,incomingAfter,unreadCandidate,useUnreadIndex,usePhoneJournal,draft,changes,apply,accept,size,invalidate,normalized,statistics,updateRows,peekMessages:()=>cached};
}
module.exports={VERSION,create,readState,metadata,freeze};
