// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const logger=require('../log.cjs').forModule('engine/memory-store');
const {memoryPath,openMemoryDatabase}=require('./memory-database.cjs');
const path=require('node:path');
const crypto=require('node:crypto');
const Facts=require('./memory-facts.cjs');

const connections=new Map();
const openStatuses=new Map();
function memoryStatus(dataDir){
  return dataDir&&openStatuses.get(path.resolve(dataDir))||{};
}
function memoryUnavailable(dataDir){
  return !!memoryStatus(dataDir).memoryUnavailable;
}
// State mutations are synchronous. Only attach the memory file on first use
// during a mutation, before its first write. COMMIT / ROLLBACK then covers
// both connections' tables, including quota checks and import failures.
const mutations=new Map();
function withMutation(main,dataDir,commit){
  const key=path.resolve(dataDir);
  if(mutations.has(key))throw new Error('记忆事务不能重复进入');
  const context={main,attached:false};
  mutations.set(key,context);
  try{return commit();}
  finally{
    mutations.delete(key);
    if(context.attached){
      try{main.exec('DETACH DATABASE memory_live');}
      catch(error){logger.error('写入后无法分离记忆资料库',error);}
    }
  }
}
const MAX_IMPORT_ENTRIES=20000;
const MAX_MEMORY_CONTENT=12000;
const TRANSFER_FIELD_LENGTH=1024*1024;
function transferError(message){throw Object.assign(new Error(message),{status:400,code:'VALIDATION'});}
function validateTransferFields(card,prefix=''){
  if(card.content?.length>MAX_MEMORY_CONTENT)transferError(prefix+'记忆正文超过 '+MAX_MEMORY_CONTENT+' 字，请缩短后重试');
  for(const [field,value] of [['情感说明',card.sentiment],['记忆类型',card.memoryType],['主题',JSON.stringify(card.topics)],['关键信息',JSON.stringify(card.keyFacts)]]){
    if(value?.length>TRANSFER_FIELD_LENGTH)transferError(prefix+field+'太长，请缩短后重试');
  }
}
const PROFILE_SECTIONS=['basic','preferences','status','relationship'];
const LIST_SECTIONS=new Set(['preferences','relationship']);
const STOP_WORDS=new Set(['的','了','是','在','我','你','他','她','它','们','和','与','就','也','都','很','还','又','不','没','没有','有','这','那','这个','那个','什么','怎么','为什么','可以','因为','所以','如果','虽然','但是','还是','或者','以及','一个','一下','一些','一样','一直','已经','然后','现在','时候','感觉','觉得','东西','事情','今天','昨天','明天']);

function dbFor(dataDir){
  if(!dataDir)return null;
  const resolved=path.resolve(dataDir);
  const context=mutations.get(resolved);
  if(!context)return openStore(resolved);
  if(!context.attached){
    context.main.prepare('ATTACH DATABASE ? AS memory_live').run(ensureMemoryPath(resolved));
    context.attached=true;
  }
  return context.main;
}
function openStore(resolved){
  if(connections.has(resolved))return connections.get(resolved);
  let db;
  try{db=openMemoryDatabase(resolved,initializeStore,status=>openStatuses.set(resolved,status));}
  catch(error){
    openStatuses.set(resolved,error.code==='MEMORY_MIGRATION_DEFERRED'?{memoryMigrationDeferred:true}:{memoryUnavailable:true});
    throw error;
  }
  connections.set(resolved,db);
  return db;
}
// ATTACH can create a database when its path is missing. Never hand it
// a bare filename before the guarded open, even on a cached connection.
function ensureMemoryPath(dataDir){
  openStore(path.resolve(dataDir));
  const file=memoryPath(dataDir);
  if(!require('node:fs').statSync(file).size)throw Error('无法挂接空的记忆库文件');
  return file;
}
function initializeStore(db){
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16384;
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_size_limit = 67108864;
  `);
  ensureSchema(db);
  db.function('lm_matches',{deterministic:true},(content,topics,facts,q)=>
    content.toLowerCase().includes(q)||[...safeJsonParse(topics,[]),...safeJsonParse(facts,[])].some(word=>word.toLowerCase().includes(q))?1:0);
}
function ensureSchema(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS lm_memories (
      id TEXT PRIMARY KEY,
      role_id TEXT NOT NULL,
      content TEXT NOT NULL,
      summary TEXT NOT NULL,
      key_facts TEXT NOT NULL DEFAULT '[]',
      topics TEXT NOT NULL DEFAULT '[]',
      sentiment TEXT NOT NULL DEFAULT 'neutral',
      memory_type TEXT NOT NULL DEFAULT 'GENERAL',
      status TEXT NOT NULL DEFAULT 'active',
      importance REAL NOT NULL DEFAULT 0.5,
      locked INTEGER NOT NULL DEFAULT 0,
      access_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_accessed_at INTEGER NOT NULL DEFAULT 0,
      source_excerpt TEXT NOT NULL DEFAULT '',
      source_json TEXT NOT NULL DEFAULT '[]',
      vector_json TEXT NOT NULL DEFAULT '',
      origin TEXT NOT NULL DEFAULT 'auto'
    );
    CREATE INDEX IF NOT EXISTS idx_lm_role_status ON lm_memories(role_id, status, importance DESC, updated_at DESC);
    CREATE TABLE IF NOT EXISTS lm_profiles (
      role_id TEXT PRIMARY KEY,
      basic_json TEXT NOT NULL DEFAULT '{}',
      preferences_json TEXT NOT NULL DEFAULT '{}',
      status_json TEXT NOT NULL DEFAULT '{}',
      relationship_json TEXT NOT NULL DEFAULT '{}',
      version INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
  `);
  for(const [table,column,definition] of [
    ['lm_memories','lock_source',"TEXT NOT NULL DEFAULT 'legacy'"],['lm_memories','vector_key',"TEXT NOT NULL DEFAULT ''"],
    ['lm_memories','last_mentioned_at','INTEGER NOT NULL DEFAULT 0'],['lm_profiles','sources_json',"TEXT NOT NULL DEFAULT '[]'"],
    // Older imports stored the import date when the file had no timestamp.
    // Leave their precision unknown. No guessing or rewriting old dates.
    ['lm_memories','import_time_precision',"TEXT NOT NULL DEFAULT ''"]
  ]){
    if(!db.prepare('PRAGMA table_info('+table+')').all().some(row=>row.name===column))db.exec('ALTER TABLE '+table+' ADD COLUMN '+column+' '+definition);
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_lm_month ON lm_memories(role_id,status,created_at DESC,id,last_mentioned_at);
    CREATE INDEX IF NOT EXISTS idx_lm_list ON lm_memories(role_id,status,locked DESC,importance DESC,updated_at DESC,id);
  `);
}

function checkpoint(dataDir){return dbFor(dataDir).prepare('PRAGMA wal_checkpoint(PASSIVE)').get();}

function checkpointIfOpen(dataDir,mode='PASSIVE'){
  if(!dataDir)return null;
  const resolved=path.resolve(dataDir),db=connections.get(resolved);
  if(!db)return null;
  const safeMode=mode==='TRUNCATE'?'TRUNCATE':'PASSIVE';
  try{return db.prepare(`PRAGMA wal_checkpoint(${safeMode})`).get();}catch{return null;}
}

function trim(dataDir){
  if(!dataDir)return false;
  const resolved=path.resolve(dataDir),db=connections.get(resolved);
  if(!db)return false;
  try{db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();db.pragma('shrink_memory');return true;}catch{return false;}
}

function close(dataDir){
  if(!dataDir){
    openStatuses.clear();
    for(const [k,db]of connections){try{db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}catch{}try{db.close();}catch{}connections.delete(k);}
    return;
  }
  const resolved=path.resolve(dataDir);
  openStatuses.delete(resolved);
  const db=connections.get(resolved);
  if(db){try{db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}catch{}try{db.close();}catch{}connections.delete(resolved);}
}

function emptyProfile(){
  return {basic:{},preferences:{},status:{},relationship:{},sources:[],version:1,updatedAt:0};
}

function safeJsonParse(str,fallback){
  if(typeof str!=='string'||!str)return fallback;
  try{return JSON.parse(str);}catch{return fallback;}
}

function tokenize(text){
  const clean=String(text||'').toLowerCase(),tokens=new Set();
  for(const word of clean.match(/[a-z0-9_]{2,}/g)||[])if(!STOP_WORDS.has(word))tokens.add(word);
  const cjk=(clean.match(/[\p{Script=Han}]/gu)||[]).join('');
  for(let i=0;i<cjk.length;i++){
    if(!STOP_WORDS.has(cjk[i]))tokens.add(cjk[i]);
    if(i+1<cjk.length){
      const bg=cjk.slice(i,i+2);
      if(!STOP_WORDS.has(bg))tokens.add(bg);
    }
    if(i+2<cjk.length)tokens.add(cjk.slice(i,i+3));
  }
  return tokens;
}

function jaccard(a,b){
  if(!a.size||!b.size)return 0;
  let hits=0;
  for(const x of a)if(b.has(x))hits++;
  return hits/(a.size+b.size-hits);
}

function cosine(a,b){
  const isVec=v=>Array.isArray(v)||v instanceof Float32Array;
  if(!isVec(a)||!isVec(b)||a.length!==b.length||!a.length)return 0;
  let dot=0,na=0,nb=0;
  for(let i=0;i<a.length;i++){dot+=a[i]*b[i];na+=a[i]*a[i];nb+=b[i]*b[i];}
  const denom=Math.sqrt(na)*Math.sqrt(nb);
  return denom>0?dot/denom:0;
}

function clampImportance(v,def=0.5){
  if(v==null||v==='')return def;
  const n=Number(v);
  if(!Number.isFinite(n))return def;
  const normalized=n>1&&n<=10?n/10:n;
  return Math.max(0.05,Math.min(1,Math.round(normalized*1000)/1000));
}

// Old backups sometimes encoded a single source object instead of a list.
// Unknown shapes must not be interpreted as independent handwritten facts.
function parseSources(json){
  const value=safeJsonParse(json,null);
  if(Array.isArray(value))return value;
  return typeof value?.id==='string'&&value.id?[{id:value.id}]:null;
}
function jointLinks(sources){
  const entries=sources?.filter(row=>row?.id&&row.joint).map(row=>[row.id,row.joint]);
  return entries?.length?{jointSources:Object.fromEntries(entries)}:{};
}
function sourceRecords(card){
  return card.sourceMessageIds.map(id=>card.jointSources?.[id]?{id,joint:card.jointSources[id]}:{id});
}
// These cards exist independently of any later matching chat messages.
function independentOrigin(origin){return origin==='manual'||origin==='livingmemory_import';}
function provenance(value){return ['manual','auto'].includes(value)?value:'legacy';}
function rowToCard(row){
  const sources=parseSources(row.source_json);
  return {
    id:row.id,
    roleId:row.role_id,
    content:row.content,
    summary:row.summary||row.content,
    keyFacts:safeJsonParse(row.key_facts,[]),
    topics:safeJsonParse(row.topics,[]),
    sentiment:row.sentiment||'neutral',
    memoryType:row.memory_type||'GENERAL',
    status:row.status||'active',
    importance:Number(row.importance??0.5),
    locked:Boolean(row.locked),lockSource:row.locked?provenance(row.lock_source):null,
    accessCount:Number(row.access_count||0),
    createdAt:Number(row.created_at||0),
    updatedAt:Number(row.updated_at||0),
    lastAccessedAt:Number(row.last_accessed_at||0),
    lastMentionedAt:Number(row.last_mentioned_at||0),
    sourceMessageIds:sources?.map(item=>item?.id).filter(Boolean)||[],
    ...jointLinks(sources),...(!sources&&!independentOrigin(row.origin)?{invalidSources:true}:{}),
    sourceExcerpt:row.source_excerpt||'',
    origin:row.origin||'auto',
    ...(row.import_time_precision?{importTimePrecision:row.import_time_precision}:{})
  };
}

function revokedCard(state,roleId,id){
  return id!=null&&state?.engine?.data?.memory?.revokedCards?.[roleId]?.[id]===true;
}
function ensureMemoryBucket(state){
  state.engine??={};state.engine.data??={};
  const d=state.engine.data.memory??={};
  d.lastExtracted??={};
  d.vectors??={};
  d.profiles??={};
  d.meta??={};
  return d;
}

function getProfile(dataDir,state,roleId){
  const db=dbFor(dataDir);
  if(db){
    const row=db.prepare('SELECT * FROM lm_profiles WHERE role_id=?').get(roleId);
    if(!row)return structuredClone({...emptyProfile(),...state?.engine?.data?.memory?.profiles?.[roleId]});
    return {
      basic:safeJsonParse(row.basic_json,{}),
      preferences:safeJsonParse(row.preferences_json,{}),
      status:safeJsonParse(row.status_json,{}),
      relationship:safeJsonParse(row.relationship_json,{}),
      sources:safeJsonParse(row.sources_json,[]),
      version:Number(row.version||1),
      updatedAt:Number(row.updated_at||0)
    };
  }
  const d=state.engine?.data?.memory;
  return structuredClone({...emptyProfile(),...d?.profiles?.[roleId]});
}

function saveProfile(dataDir,state,roleId,profile,now=Date.now(),manual=false){
  const clean=emptyProfile();
  for(const sec of PROFILE_SECTIONS){
    const raw=profile?.[sec];
    if(!raw||typeof raw!=='object')continue;
    for(const [k,v]of Object.entries(raw)){
      const field=String(k||'').replace(/\s+/g,' ').trim().slice(0,40);
      if(!field)continue;
      if(LIST_SECTIONS.has(sec)){
        const items=(Array.isArray(v)?v:[v]).map(x=>String(x||'').replace(/\s+/g,' ').trim().slice(0,200)).filter(Boolean);
        if(items.length)clean[sec][field]=[...new Set(items)].slice(0,30);
      }else{
        const val=String(v||'').replace(/\s+/g,' ').trim().slice(0,200);
        if(val)clean[sec][field]=val;
      }
    }
  }
  const prior=manual?getProfile(dataDir,state,roleId):profile;
  clean.sources=cleanProfileSources(prior.sources??[],clean);
  for(const section of PROFILE_SECTIONS)for(const [field,values] of Object.entries(clean[section])){
    for(const value of [].concat(values)){
      if(clean.sources.some(item=>item.section===section&&item.field===field&&item.value===value))continue;
      const edited=manual&&![].concat(prior[section]?.[field]??[]).includes(value);
      clean.sources.push({section,field,value,origin:edited?'manual':'legacy',memoryIds:[],messageIds:[]});
    }
  }
  clean.version=Math.max(1,(Number(prior?.version)||0)+1);
  clean.updatedAt=now;
  const db=dbFor(dataDir);
  if(db){
    db.prepare(`
      INSERT INTO lm_profiles(role_id,basic_json,preferences_json,status_json,relationship_json,version,updated_at,sources_json)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(role_id) DO UPDATE SET
        basic_json=excluded.basic_json,
        preferences_json=excluded.preferences_json,
        status_json=excluded.status_json,
        relationship_json=excluded.relationship_json,
        version=excluded.version,
        updated_at=excluded.updated_at,sources_json=excluded.sources_json
    `).run(roleId,JSON.stringify(clean.basic),JSON.stringify(clean.preferences),JSON.stringify(clean.status),JSON.stringify(clean.relationship),clean.version,now,JSON.stringify(clean.sources));
  }else if(state){
    ensureMemoryBucket(state).profiles[roleId]=clean;
  }
  return clean;
}

function cleanProfileSources(sources,profile){
  const result=[];
  for(const item of sources){
    if(!PROFILE_SECTIONS.includes(item.section)||![].concat(profile[item.section][item.field]||[]).includes(item.value))continue;
    const ids=key=>[...new Set((item[key]||[]).filter(id=>typeof id==='string'&&id.length<=100))].slice(-24);
    result.push({origin:provenance(item.origin),section:item.section,field:item.field,value:item.value,memoryIds:ids('memoryIds'),messageIds:ids('messageIds'),...(item.joint?{joint:true}:{})});
  }
  return result;
}

function applyProfileUpdates(dataDir,state,roleId,updates,now=Date.now(),expectedVersion){
  if(!Array.isArray(updates)||!updates.length)return getProfile(dataDir,state,roleId);
  const current=getProfile(dataDir,state,roleId);current.sources??=[];
  let changed=false;
  for(const item of updates){
    if(!item||typeof item!=='object')continue;
    const section=String(item.section||'').toLowerCase().trim();
    if(!PROFILE_SECTIONS.includes(section))continue;
    const confidence=Number(item.confidence??0.7);
    if(Number.isFinite(confidence)&&confidence<0.6)continue;
    const op=String(item.operation||item.op||'set').toLowerCase().trim();
    const field=String(item.field||'').replace(/\s+/g,' ').trim().slice(0,40);
    const value=String(item.value||'').replace(/\s+/g,' ').trim().slice(0,200);
    if(!field||!value)continue;
    const same=current.sources.find(s=>s.section===section&&s.field===field&&s.value===value);
    if(same&&same.origin!=='auto')continue;
    if(op==='remove'&&(same?.origin!=='auto'||current.version!==expectedVersion||!item.messageIds?.length))continue;
    const protectedValues=current.sources.filter(s=>s.section===section&&s.field===field&&s.origin==='manual').map(s=>s.value);
    if(protectedValues.length&&!LIST_SECTIONS.has(section))continue;
    if(op!=='remove'){
      current.sources=current.sources.filter(source=>source.section!==section||source.field!==field||source.value!==value);
      current.sources.push({origin:'auto',section,field,value,memoryIds:item.memoryIds||[],messageIds:item.messageIds||[],...(item.joint?{joint:true}:{})});changed=true;
    }
    if(LIST_SECTIONS.has(section)){
      const arr=Array.isArray(current[section][field])?[...current[section][field]]:[];
      if(op==='remove'){
        const next=arr.filter(x=>x!==value);
        if(next.length!==arr.length){if(next.length)current[section][field]=next;else delete current[section][field];changed=true;}
      }else if(op==='set'){
        current[section][field]=[...protectedValues,value];changed=true;
      }else if(!arr.includes(value)){
        arr.push(value);current[section][field]=arr.slice(-30);changed=true;
      }
    }else{
      if(op==='remove'){
        if(current[section][field]===value){delete current[section][field];changed=true;}
      }else if(current[section][field]!==value){
        current[section][field]=value;changed=true;
      }
    }
  }
  return changed?saveProfile(dataDir,state,roleId,current,now):current;
}

function formatProfileText(profile,maxChars=320){
  if(!profile)return '';
  const labels={basic:'基本情况',preferences:'喜好习惯',status:'近期状态',relationship:'相处点滴'};
  const lines=[];
  for(const sec of PROFILE_SECTIONS){
    const obj=profile[sec];
    if(!obj||typeof obj!=='object')continue;
    const pairs=[];
    for(const [k,v]of Object.entries(obj)){
      const txt=Array.isArray(v)?v.join('、'):String(v||'');
      if(txt)pairs.push(`${k}：${txt}`);
    }
    if(pairs.length)lines.push(`${labels[sec]}：${pairs.join('；')}`);
  }
  return lines.join('\n').slice(0,maxChars);
}

// Search results intentionally exclude profiles, provenance and archived cards.
// Only the server's current friend list can grant access to this aggregate.
function searchVisible(dataDir,state,query,{limit=40,offset=0}={}){
  const q=query.trim().toLowerCase();
  const visible=new Set(state.roles.filter(role=>!role.hidden&&!role.deleted).map(role=>role.id));
  const cards=[];
  let skipped=0,partial=false;
  const result=more=>({cards,partial,nextOffset:more?offset+cards.length:null});
  if(!q||!visible.size)return result(false);
  const db=dbFor(dataDir);
  const add=(id,roleId,content,topics,facts)=>{
    if(revokedCard(state,roleId,id))return false;
    if(![content,...topics,...facts].some(v=>typeof v==='string'&&v.toLowerCase().includes(q)))return false;
    if(skipped<offset){skipped++;return false;}
    if(cards.length===limit)return true;
    cards.push({id,roleId,content});return false;
  };
  if(db){
    // Narrow candidates in SQLite. JSON quotes and Unicode case folding need
    // the same exact matching as single-friend search, so verify in JS.
    const args=[JSON.stringify([...visible])];
    let sql=`SELECT id,role_id,content,topics,key_facts FROM lm_memories
      WHERE status='active' AND role_id IN (SELECT value FROM json_each(?))`;
    if(q.toUpperCase().toLowerCase()===q&&!/[\u0000-\u001f"\\]/.test(q)&&
        !Array.from(q).some(c=>c.charCodeAt(0)>127&&c.toUpperCase()!==c)){
      sql+=' AND (instr(lower(content),?) OR instr(lower(topics),?) OR instr(lower(key_facts),?))';
      args.push(q,q,q);
    }
    for(const row of db.prepare(sql+' ORDER BY rowid DESC').iterate(...args)){
      let topics,facts;
      try{topics=JSON.parse(row.topics);facts=JSON.parse(row.key_facts);}
      catch{partial=true;continue;}
      if(!Array.isArray(topics)||!Array.isArray(facts)){partial=true;continue;}
      if(add(row.id,row.role_id,row.content,topics,facts))return result(true);
    }
  }
  // Old backups can have legacy-only entries. A mirrored copy must never
  // revive a stored card that was subsequently archived or forgotten.
  const legacy=(state.memories||[]).filter(m=>visible.has(m.roleId)&&!revokedCard(state,m.roleId,m.id));
  const stored=db&&legacy.length?new Set(db.prepare('SELECT id FROM lm_memories WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(legacy.map(m=>m.id))).map(row=>row.id)):new Set();
  const metadata=state.engine?.data?.memory?.meta||{};
  for(const item of legacy){
    const meta=metadata[item.id]||{};
    if(stored.has(item.id)||(meta.status&&meta.status!=='active'))continue;
    if(add(item.id,item.roleId,item.content,Array.isArray(meta.topics)?meta.topics:[],Array.isArray(meta.keyFacts)?meta.keyFacts:[]))return result(true);
  }
  return result(false);
}
function storedIds(dataDir,roleId){
  return new Set(dbFor(dataDir).prepare('SELECT id FROM lm_memories WHERE role_id=?').all(roleId).map(m=>m.id));
}
// For local privacy checks only. Read just the text, without materializing
// every card or its metadata. The database supersedes any older mirror.
function* cardContents(dataDir,state,roleId){
  const legacy=new Map();
  for(const card of state?.memories||[]){
    if(card.roleId===roleId&&!revokedCard(state,roleId,card.id))legacy.set(card.id??card,card.content);
  }
  const db=dbFor(dataDir);
  if(db){
    for(const row of db.prepare('SELECT id,content FROM lm_memories WHERE role_id=?').iterate(roleId)){
      legacy.delete(row.id);
      yield row.content;
    }
  }
  yield* legacy.values();
}
function syncMirrorMemories(dataDir,state,roleId){
  const db=dbFor(dataDir);
  if(!db||!state?.memories)return;
  const top=db.prepare('SELECT id,role_id,content,created_at FROM lm_memories WHERE role_id=? AND status=? ORDER BY locked DESC, importance DESC, updated_at DESC LIMIT 50').all(roleId,'active');
  const stored=storedIds(dataDir,roleId);
  const others=state.memories.filter(m=>m.roleId!==roleId||(!stored.has(m.id)&&!revokedCard(state,roleId,m.id)));
  const mirrored=top.map(r=>({id:r.id,roleId:r.role_id,content:r.content,createdAt:Number(r.created_at)||Date.now()}));
  const merged=[...others,...mirrored];
  if(merged.length<=2800){state.memories=merged;return;}
  // Only SQLite-backed copies are disposable; legacy records may have no other copy.
  const persisted=new Set(db.prepare('SELECT id FROM lm_memories').all().map(row=>row.id));
  const legacy=merged.filter(m=>!persisted.has(m.id));
  const room=Math.max(0,2800-legacy.length);
  state.memories=legacy.concat(room?merged.filter(m=>persisted.has(m.id)).slice(-room):[]);
}

// Keep the replacement link alongside the other per-role state. The card
// itself stays in the normal, recoverable archive, including its old sources.
function withReplacement(card,state,roleId){
  const replacement=state?.engine?.data?.memory?.supersededBy?.[roleId]?.[card.id];
  if(card.status==='archived'&&replacement)card.supersededBy=replacement;
  return card;
}

function listCards(dataDir,state,roleId,{status='active',query='',limit=200}={}){
  const db=dbFor(dataDir);
  let rows;
  if(db){
    const args=[roleId];
    let sql='SELECT id,role_id,content,summary,key_facts,topics,sentiment,memory_type,status,importance,locked,access_count,created_at,updated_at,last_accessed_at,last_mentioned_at,source_excerpt,source_json,origin,lock_source,import_time_precision FROM lm_memories WHERE role_id=?';
    if(status==='archived')sql+=" AND status IN ('archived','forgotten')";
    else if(status!=='all'){sql+=' AND status=?';args.push(status);}
    sql+=' ORDER BY locked DESC, importance DESC, updated_at DESC,id ASC';
    if(limit!==null&&!query){sql+=' LIMIT ?';args.push(limit);}
    rows=db.prepare(sql).all(...args).map(rowToCard);
  }else{
    const d=state?.engine?.data?.memory?.meta||{};
    rows=(state?.memories||[]).filter(m=>m.roleId===roleId&&!revokedCard(state,roleId,m.id)).map(m=>{
      const mMeta=d[m.id]||{};
      return {
        id:m.id,roleId:m.roleId,content:m.content,summary:mMeta.summary||m.content,
        keyFacts:mMeta.keyFacts||[],topics:mMeta.topics||[],sentiment:mMeta.sentiment||'neutral',
        memoryType:mMeta.memoryType||'GENERAL',status:mMeta.status||'active',
        importance:clampImportance(mMeta.importance,0.6),locked:Boolean(mMeta.locked),lockSource:mMeta.locked?provenance(mMeta.lockSource):null,
        accessCount:Number(mMeta.accessCount||0),createdAt:Number(m.createdAt||0),
        updatedAt:Number(mMeta.updatedAt||m.createdAt||0),lastAccessedAt:Number(mMeta.lastAccessedAt||0),lastMentionedAt:Number(mMeta.lastMentionedAt||0),sourceMessageIds:mMeta.sourceMessageIds||[],
        sourceExcerpt:mMeta.sourceExcerpt||'',origin:mMeta.origin||'manual',...(mMeta.jointSources?{jointSources:mMeta.jointSources}:{}),
        ...(mMeta.importTimePrecision?{importTimePrecision:mMeta.importTimePrecision}:{})
      };
    }).filter(c=>status==='all'||c.status===status||(status==='archived'&&c.status==='forgotten'));
  }
  const q=String(query||'').trim().toLowerCase();
  if(q){
    rows=rows.filter(c=>c.content.toLowerCase().includes(q)||c.topics.some(t=>t.toLowerCase().includes(q))||c.keyFacts.some(f=>f.toLowerCase().includes(q)));
  }
  if(state?.engine?.data?.memory?.supersededBy?.[roleId])for(const card of rows)withReplacement(card,state,roleId);
  return limit===null?rows:rows.slice(0,limit);
}

function cardOwner(dataDir,state,id){
  const owner=dbFor(dataDir)?.prepare('SELECT role_id FROM lm_memories WHERE id=?').get(id)?.role_id
    ??state.memories.find(card=>card.id===id)?.roleId;
  return revokedCard(state,owner,id)?undefined:owner;
}
function getCard(dataDir,state,roleId,id){
  if(revokedCard(state,roleId,id))return null;
  const db=dbFor(dataDir),row=db?.prepare('SELECT * FROM lm_memories WHERE role_id=? AND id=?').get(roleId,id);
  if(row)return withReplacement(rowToCard(row),state,roleId);
  const legacy=state?.memories?.find(m=>m.roleId===roleId&&m.id===id);
  return legacy?listCards(null,{engine:state.engine,memories:[legacy]},roleId,{status:'all',limit:1})[0]:null;
}

function legacyCards(db,state,roleId,status){
  const mirrors=listCards(null,state,roleId,{status,limit:null});
  if(!db||!mirrors.length)return mirrors;
  const ids=db.prepare('SELECT id FROM lm_memories WHERE role_id=? AND id IN (SELECT value FROM json_each(?))')
    .all(roleId,JSON.stringify(mirrors.map(m=>m.id)));
  const stored=new Set(ids.map(row=>row.id));
  return mirrors.filter(card=>!stored.has(card.id));
}

// Cache the narrow (id, date) index only, never bodies, sources or embeddings.
// data_version sees commits via the main app connection, total_changes sees
// direct changes made here. A restore creates a fresh database handle.
const monthIndexes=new WeakMap();
function pageCards(dataDir,state,roleId,{status='active',query='',grouped=false,requestedMonth='',limit=20,offset=0}={}){
  const db=dbFor(dataDir),q=query.trim().toLowerCase(),archived=status==='archived';
  const where='role_id=?'+(archived?" AND status IN ('archived','forgotten')":status==='all'?'':" AND status='active'");
  const filter=q?' AND lm_matches(content,topics,key_facts,?)':'',args=q?[roleId,q]:[roleId];
  const legacy=legacyCards(db,state,roleId,status),legacyById=new Map(legacy.map(c=>[c.id,c]));
  const matches=card=>!q||[card.content,...card.topics,...card.keyFacts].some(value=>value.toLowerCase().includes(q));
  const size=limit??300;
  let rows,total,months,month;
  if(!grouped&&!archived){
    const stored=db.prepare('SELECT count(*) n FROM lm_memories WHERE '+where+filter).get(...args).n;
    const extras=legacy.filter(matches);
    rows=db.prepare('SELECT id FROM lm_memories WHERE '+where+filter+' ORDER BY locked DESC,importance DESC,updated_at DESC,id LIMIT ? OFFSET ?')
      .all(...args,size,offset);
    if(rows.length<size){const start=Math.max(0,offset-stored);rows.push(...extras.slice(start,start+size-rows.length));}
    total=stored+extras.length;
  }else{
    const timezone=state.settings.timezone||require('./time.cjs').DEFAULT_ZONE;
    const version=db.prepare('SELECT total_changes() changes, (SELECT data_version FROM pragma_data_version) version').get();
    const key=JSON.stringify([roleId,status,timezone,version.changes,version.version]);
    let indexes=monthIndexes.get(db);
    if(!indexes)monthIndexes.set(db,indexes=new Map());
    const monthKey=card=>{
      if(archived&&card.lastMentionedAt>0)return 'recent';
      if(!(card.createdAt>0&&card.createdAt<=8.64e15))return 'unknown';
      const date=new Date(card.createdAt);
      // Only a date at a month boundary can change month on conversion.
      if(date.getUTCDate()===1||date.getUTCDate()>=28)return require('./time.cjs').dayKey(card.createdAt,timezone).slice(0,7);
      return date.toISOString().slice(0,7);
    };
    const compare=(a,b)=>(archived?b.lastMentionedAt-a.lastMentionedAt:0)||b.createdAt-a.createdAt||a.id.localeCompare(b.id);
    if(!indexes.has(key)){
      const index=db.prepare('SELECT id,created_at createdAt,last_mentioned_at lastMentionedAt FROM lm_memories WHERE '+where).all(roleId);
      for(const item of index)item.month=monthKey(item);
      if(indexes.size>=4)indexes.delete(indexes.keys().next().value);
      indexes.set(key,index.sort(compare));
    }
    const index=indexes.get(key),combined=legacy.length?index.concat(legacy.map(c=>({...c,month:monthKey(c)}))).sort(compare):index;
    if(grouped){
      const counts=new Map();
      for(const item of combined)counts.set(item.month,(counts.get(item.month)||0)+1);
      months=[...counts].sort(([a],[b])=>a==='recent'?-1:b==='recent'?1:a==='unknown'?1:b==='unknown'?-1:b.localeCompare(a))
        .map(([month,count])=>({month,count,...(month==='recent'?{label:'最近聊到过'}:{})}));
      month=q?null:counts.has(requestedMonth)?requestedMonth:months[0]?.month||null;
    }
    let selected=combined;
    if(q){
      const hits=new Set(db.prepare('SELECT id FROM lm_memories WHERE '+where+filter).all(...args).map(r=>r.id));
      selected=combined.filter(c=>legacyById.has(c.id)?matches(c):hits.has(c.id));
    }else if(grouped)selected=combined.filter(c=>c.month===month);
    total=selected.length;
    rows=selected.slice(offset,offset+size);
  }
  const cardsById=new Map(db.prepare('SELECT * FROM lm_memories WHERE role_id=? AND id IN (SELECT value FROM json_each(?))')
    .all(roleId,JSON.stringify(rows.map(row=>row.id))).map(row=>[row.id,rowToCard(row)]));
  const cards=rows.map(row=>withReplacement(cardsById.get(row.id)||legacyById.get(row.id),state,roleId));
  return {cards,total,nextOffset:offset+cards.length<total?offset+cards.length:null,...(grouped?{months,month}:{})};
}

function vectorKey(model,dimension,content){
  return model+':'+dimension+':'+crypto.createHash('sha256').update(content).digest('hex');
}
// Older snapshots can restore an active card while retaining a newer local
// forget policy. Apply that policy independently of the stored card status.
const markerFilters=new WeakMap();
function hiddenByMarker(state,roleId,content){
  const data=state?.engine?.data?.memory,markers=data?.forgetMarkers?.[roleId];
  if(!markers||!content)return false;
  if(markers[factHash(content)]?.active)return true;
  const version=data.forgetRevisions?.[roleId];
  let cached=markerFilters.get(markers);
  if(!cached||cached.version!==version){
    const active=Object.values(markers).filter(m=>m?.active&&typeof m.content==='string');
    cached={version,redact:require('./summary-history.cjs').factRedactor(active)};
    markerFilters.set(markers,cached);
  }
  return cached.redact(content)!==content;
}
function vectorCandidates(dir,state,roleId,model,dimension,select=card=>card){
  const db=dbFor(dir),batch=[];
  let chars=0;
  function add(card,key){
    if(hiddenByMarker(state,roleId,card.content))return true;
    if(dimension&&key===vectorKey(model,dimension,card.content))return true;
    if(chars+card.content.length>12000)return false;
    const candidate=select(card);if(!candidate)return true;
    chars+=card.content.length;batch.push(candidate);
    return batch.length<8;
  }
  if(db){
    // Updated bodies invalidate vector_key in the same SQL write. Skip
    // current rows without deserializing their large numeric payloads.
    // Apply the batch limit after filtering, so hidden rows cannot starve
    // the next visible card. Iterate lazily and stop at the existing cap.
    const rows=db.prepare("SELECT id,role_id,content,vector_key FROM lm_memories WHERE role_id=? AND status='active' AND (vector_json='' OR vector_key NOT LIKE ?) ORDER BY id");
    for(const row of rows.iterate(roleId,model+':'+dimension+':%')){
      if(!add({roleId,id:row.id,content:row.content},row.vector_key))return batch;
    }
  }
  for(const c of legacyCards(db,state,roleId,'active'))if(!add(c,state.engine.data.memory?.vectorKeys?.[c.id]))break;
  return batch;
}
function getVectors(dataDir,state,ids,model,dimension){
  const out={};
  const db=dbFor(dataDir);
  if(db&&ids.length){
    for(let i=0;i<ids.length;i+=500){
      const batch=ids.slice(i,i+500);
      const rows=db.prepare("SELECT id,role_id,vector_json,vector_key,content FROM lm_memories WHERE vector_json!='' AND id IN ("+batch.map(()=>'?').join(',')+")").all(...batch);
      for(const row of rows){
        if(hiddenByMarker(state,row.role_id,row.content))continue;
        const vector=safeJsonParse(row.vector_json,null);
        if(vector&&(!model||vector.length===dimension&&row.vector_key===vectorKey(model,dimension,row.content)))out[row.id]=vector;
      }
    }
    return out;
  }
  const vectors=state?.engine?.data?.memory?.vectors||{};
  for(const id of ids)if(vectors[id]){
    const card=state.memories.find(c=>c.id===id);
    if(hiddenByMarker(state,card?.roleId,card?.content))continue;
    if(!model||state.engine.data.memory.vectorKeys?.[id]===vectorKey(model,dimension,card?.content||''))out[id]=vectors[id];
  }
  return out;
}

function upsertCard(dataDir,state,roleId,card,{vector=null,sourceMessages=null,skipMirrorSync=false}={}){
  const now=Date.now();
  const id=card.id||crypto.randomUUID();
  const revoked=state?.engine?.data?.memory?.revokedSources?.[roleId];
  const sourceMessageIds=Array.isArray(sourceMessages)?sourceMessages.map(item=>item?.id).filter(Boolean):card.sourceMessageIds||[];
  const links=Array.isArray(sourceMessages)?jointLinks(sourceMessages):card.jointSources?{jointSources:card.jointSources}:{};
  if(revokedCard(state,roleId,id)||revoked&&sourceMessageIds.some(source=>revoked[source]===true))return null;
  const content=String(card.content||card.summary||'').trim().slice(0,MAX_MEMORY_CONTENT);
  if(!content)return null;
  if(vector&&hiddenByMarker(state,roleId,content))vector=null;
  const summary=String(card.summary||content).trim().slice(0,2000);
  const keyFacts=Array.isArray(card.keyFacts)?card.keyFacts.map(x=>String(x).trim()).filter(Boolean).slice(0,8):[];
  const topics=Array.isArray(card.topics)?card.topics.map(x=>String(x).trim()).filter(Boolean).slice(0,8):[];
  const importance=clampImportance(card.importance,0.6);
  const locked=card.locked?1:0;
  const status=['active','archived','forgotten'].includes(card.status)?card.status:'active';
  const createdAt=Number.isFinite(Number(card.createdAt))&&Number(card.createdAt)>0?Math.trunc(Number(card.createdAt)):now;
  const updatedAt=Number.isFinite(Number(card.updatedAt))&&Number(card.updatedAt)>0?Math.trunc(Number(card.updatedAt)):now;
  const sourceExcerpt=String(card.sourceExcerpt||'').trim().slice(0,1200);
  const origin=String(card.origin||(sourceMessageIds.length||sourceMessages?.length?'auto':'manual')).slice(0,40);
  const previous=card.id&&state?getCard(dataDir,state,roleId,id):null;
  const precision=previous?previous.importTimePrecision:card.importTimePrecision;
  const importedTime=origin==='livingmemory_import'&&['day','time'].includes(precision)?{importTimePrecision:precision}:{};
  const lockSource=locked?provenance(card.lockSource??previous?.lockSource):'';
  // Edits with no new sources keep the original SQL rows, including any
  // group links. An ID-only new card must also survive a round trip.
  const records=Array.isArray(sourceMessages)?sourceMessages:!previous&&sourceMessageIds.length?sourceRecords(card):[];
  const srcJson=JSON.stringify(origin==='manual'?records:records.slice(-24));
  if(srcJson.length>TRANSFER_FIELD_LENGTH)transferError('记忆原文太长，请缩短后重试');
  validateTransferFields({topics,keyFacts,sentiment:String(card.sentiment||'neutral'),memoryType:String(card.memoryType||'GENERAL').toUpperCase()});
  const lastMentionedAt=Number(card.lastMentionedAt||0);
  const db=dbFor(dataDir);
  if(db){
    db.prepare(`
      INSERT INTO lm_memories(id,role_id,content,summary,key_facts,topics,sentiment,memory_type,status,importance,locked,access_count,created_at,updated_at,last_accessed_at,source_excerpt,source_json,vector_json,origin,last_mentioned_at,lock_source,import_time_precision)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        content=excluded.content,summary=excluded.summary,key_facts=excluded.key_facts,topics=excluded.topics,
        sentiment=excluded.sentiment,memory_type=excluded.memory_type,status=excluded.status,importance=excluded.importance,
        locked=excluded.locked,lock_source=excluded.lock_source,updated_at=excluded.updated_at,
        source_excerpt=CASE WHEN excluded.source_excerpt!='' THEN excluded.source_excerpt ELSE lm_memories.source_excerpt END,
        source_json=CASE WHEN excluded.source_json!='[]' THEN excluded.source_json ELSE lm_memories.source_json END,
        vector_json=CASE WHEN excluded.vector_json!='' OR lm_memories.content!=excluded.content THEN excluded.vector_json ELSE lm_memories.vector_json END,
        vector_key=CASE WHEN excluded.vector_json!='' OR lm_memories.content!=excluded.content THEN '' ELSE lm_memories.vector_key END
      WHERE lm_memories.role_id=excluded.role_id
    `).run(id,roleId,content,summary,JSON.stringify(keyFacts),JSON.stringify(topics),String(card.sentiment||'neutral'),String(card.memoryType||'GENERAL').toUpperCase(),status,importance,locked,Number(card.accessCount||0),createdAt,updatedAt,Number(card.lastAccessedAt||0),sourceExcerpt,srcJson,vector?JSON.stringify(vector):'',origin,lastMentionedAt,lockSource,importedTime.importTimePrecision||'');
    if(!skipMirrorSync)syncMirrorMemories(dataDir,state,roleId);
  }else if(state){
    state.memories??=[];
    const existing=state.memories.find(m=>m.id===id);
    if(existing){
      if(existing.content!==content)delete ensureMemoryBucket(state).vectors[id];
      existing.content=content;
    }
    else state.memories.push({id,roleId,content,createdAt});
    const meta=ensureMemoryBucket(state).meta;
    meta[id]={summary,keyFacts,topics,sentiment:String(card.sentiment||'neutral'),memoryType:String(card.memoryType||'GENERAL').toUpperCase(),status,importance,locked:Boolean(locked),lockSource:lockSource||null,accessCount:Number(card.accessCount||0),updatedAt,lastAccessedAt:Number(card.lastAccessedAt||0),lastMentionedAt,sourceMessageIds,sourceExcerpt,origin,...importedTime,...links};
    if(vector)ensureMemoryBucket(state).vectors[id]=vector;
  }
  if(previous&&previous.content!==content)removeProfileForCard(dataDir,state,roleId,previous,content);
  return {id,roleId,content,summary,keyFacts,topics,importance,locked:Boolean(locked),lockSource:lockSource||null,status,createdAt,updatedAt,lastMentionedAt,sourceMessageIds,sourceExcerpt,origin,...importedTime,...links};
}

// Freeze the narrow ordering before merging. Offset pagination over a
// shrinking result would skip the first card on the following page.
function* consolidationPages(dir,state,roleId){
  const db=dbFor(dir),legacy=legacyCards(db,state,roleId,'active');
  const order=db?db.prepare("SELECT id,locked,importance,updated_at AS updatedAt FROM lm_memories WHERE role_id=? AND status='active'").all(roleId):[];
  order.push(...legacy);
  order.sort((a,b)=>Number(b.locked)-Number(a.locked)||b.importance-a.importance||b.updatedAt-a.updatedAt||a.id.localeCompare(b.id));
  const read=db?.prepare("SELECT id,role_id,content,origin,importance,locked,access_count,created_at,last_accessed_at FROM lm_memories WHERE role_id=? AND id IN (SELECT value FROM json_each(?))");
  for(let i=0;i<order.length;i+=128){
    const page=order.slice(i,i+128);
    const rows=new Map(read?.all(roleId,JSON.stringify(page.map(c=>c.id))).map(row=>[row.id,rowToCard(row)]));
    for(const c of page)yield rows.get(c.id)||c;
  }
}

function mergeManual(dir,state,roleId,target,duplicate){
  const db=dbFor(dir),data=ensureMemoryBucket(state);
  const sources=new Map();
  for(const card of [target,duplicate]){
    const records=db?readSource(dir,card.id):[];
    for(const record of records.length?records:sourceRecords(card)){
      const key=record.id||JSON.stringify(record);
      if(!sources.has(key))sources.set(key,record);
    }
  }
  const lockSource=['manual','legacy','auto'].find(source=>[target,duplicate].some(c=>c.locked&&c.lockSource===source));
  const combined={...target,locked:Boolean(lockSource),lockSource,
    importance:Math.max(target.importance,duplicate.importance),
    sourceExcerpt:[...new Set([target.sourceExcerpt,duplicate.sourceExcerpt].filter(Boolean))].join(' / '),
    topics:[...new Set([...target.topics,...duplicate.topics])],keyFacts:[...new Set([...target.keyFacts,...duplicate.keyFacts])]};
  // Preserve both originals if the transfer format cannot hold the union.
  if(combined.sourceExcerpt.length>1200||combined.topics.length>8||combined.keyFacts.length>8||JSON.stringify([...sources.values()]).length>TRANSFER_FIELD_LENGTH)return;
  const saved=upsertCard(dir,state,roleId,combined,{sourceMessages:[...sources.values()],skipMirrorSync:true});
  if(!saved)return;
  Object.assign(target,saved);
  const profile=getProfile(dir,state,roleId);
  if(profile.sources.some(s=>s.memoryIds.includes(duplicate.id))){
    for(const s of profile.sources)s.memoryIds=s.memoryIds.map(id=>id===duplicate.id?target.id:id);
    saveProfile(dir,state,roleId,profile);
  }
  if(db)db.prepare('DELETE FROM lm_memories WHERE role_id=? AND id=?').run(roleId,duplicate.id);
  state.memories=state.memories.filter(row=>row.id!==duplicate.id);
  delete data.meta[duplicate.id];delete data.vectors[duplicate.id];
  delete data.vectorKeys?.[duplicate.id];
  return true;
}

function setCardVector(dataDir,state,id,vector,model,card){
  if(!Array.isArray(vector)||!vector.length||!vector.every(Number.isFinite))return;
  const db=dbFor(dataDir);
  if(state?.engine?.data?.memory?.forgetMarkers){
    const target=card||state.memories.find(c=>c.id===id)||db?.prepare('SELECT role_id AS roleId,content FROM lm_memories WHERE id=?').get(id);
    if(hiddenByMarker(state,target?.roleId,target?.content))return;
  }
  const key=model?vectorKey(model,vector.length,card.content):'';
  if(db){
    if(card&&!db.prepare('SELECT 1 FROM lm_memories WHERE id=?').get(id)){
      const legacy=getCard(null,state,card.roleId,id);
      if(legacy?.status!=='active'||legacy.content!==card.content)return;
      upsertCard(dataDir,state,card.roleId,legacy);
    }
    db.prepare("UPDATE lm_memories SET vector_json=?,vector_key=? WHERE id=? AND status='active'").run(JSON.stringify(vector),key,id);
  }else if(state){
    const data=ensureMemoryBucket(state);data.vectors[id]=vector;(data.vectorKeys??={})[id]=key;
  }
  if(model&&state)(ensureMemoryBucket(state).dimensions??={})[model]=vector.length;
}

function removeProfileForCard(dataDir,state,roleId,card,replacement,{cardOnly=false}={}){
  const profile=getProfile(dataDir,state,roleId),sources=profile.sources||[];let changed=false;
  // A shared message can contain independent facts. A known card link
  // takes precedence, including when a different card supports the value.
  let sibling;
  for(const section of PROFILE_SECTIONS)for(const [field,raw] of Object.entries(profile[section])){
    const values=[].concat(raw),keep=values.filter(value=>{
      const source=sources.find(item=>item.section===section&&item.field===field&&item.value===value);
      // Editing a card should only invalidate a value that depends on that
      // card alone. Leave independently specified profile fields untouched.
      if(replacement!==undefined)return source?.memoryIds.length!==1||source.memoryIds[0]!==card.id||replacement.includes(value);
      if(cardOnly){
        // A shared message or a matching word is not a dependency on this card.
        if(!source?.memoryIds.includes(card.id))return true;
        source.memoryIds=source.memoryIds.filter(id=>id!==card.id);
        changed=true;
        return source.memoryIds.length>0;
      }
      if(source?.memoryIds.length)return !source.memoryIds.includes(card.id)||source.memoryIds.some(id=>id!==card.id&&getCard(dataDir,state,roleId,id)?.status==='active');
      const related=Facts.profileMatch(card.content,value,field);
      if(source?.messageIds.length){
        if(!source.messageIds.some(id=>card.sourceMessageIds?.includes(id)))return true;
        if(related)return false;
        sibling??=listCards(dataDir,state,roleId,{limit:null}).filter(c=>c.id!==card.id);
        // With multiple facts from one message, that message alone cannot
        // identify an unrelated value. Keep it unless this card matched.
        return sibling.some(c=>c.sourceMessageIds.some(id=>source.messageIds.includes(id)));
      }
      return !related;
    });
    if(keep.length===values.length)continue;
    // Reflection can emit only a profile update, without the matching card.
    // Keep a field-scoped digest for values actually removed with this card.
    if(state&&replacement===undefined){
      const hashes=ensureMemoryBucket(state).forgottenHashes??={};
      const marks=hashes[roleId]??={};
      for(const value of values)if(!keep.includes(value))marks[profileHash(section,field,value)]=true;
    }
    changed=true;if(!keep.length)delete profile[section][field];else profile[section][field]=Array.isArray(raw)?keep:keep[0];
  }
  if(changed)saveProfile(dataDir,state,roleId,profile);
}

function markMentioned(dataDir,state,roleId,ids,now=Date.now()){
  const db=dbFor(dataDir);
  if(db){
    for(const id of ids){
      const card=getCard(dataDir,state,roleId,id);if(!card||card.status==='active')continue;
      if(!db.prepare('SELECT id FROM lm_memories WHERE id=? AND role_id=?').get(id,roleId))upsertCard(dataDir,state,roleId,card,{skipMirrorSync:true});
      db.prepare('UPDATE lm_memories SET last_mentioned_at=? WHERE id=? AND role_id=?').run(now,id,roleId);
    }
  }else for(const id of ids){const card=getCard(null,state,roleId,id);if(card&&card.status!=='active')ensureMemoryBucket(state).meta[id].lastMentionedAt=now;}
}

function contentHash(content){
  const normalized=content.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]+/gu,'');
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

function profileHash(section,field,value){
  return crypto.createHash('sha256').update('memory-profile:'+JSON.stringify([String(section).trim().toLowerCase(),String(field).trim(),contentHash(value)])).digest('hex');
}

function factHash(content,speaker){
  const fact=Facts.fact(content,speaker);
  // Preserve punctuation, case and field boundaries in codes (A-B vs AB).
  if(!fact.field)return contentHash(content);
  const key=JSON.stringify([fact.field,fact.value]);
  return crypto.createHash('sha256').update('memory-fact:'+key).digest('hex');
}

// A deleted card must not be re-created by reflection. Keep its digest in a
// distinct namespace so that it never masks an agreement in chat history.
function deletedCardHash(content){
  return crypto.createHash('sha256').update('deleted-card:'+factHash(content)).digest('hex');
}
// Per-fact monotonic versions make replay idempotent. A concurrent forget
// wins a tie with restore. Destructive local cleanup never emits a marker.
function recordMarker(state,roleId,content,active,incoming,term){
  const data=ensureMemoryBucket(state),key=factHash(content);
  const markers=(data.forgetMarkers??={})[roleId]??={},prior=markers[key];
  const marker=incoming||{content,active,...(term?{term}:{}),version:(prior?.version||0)+1};
  markers[key]=marker;
  const hashes=(data.forgottenHashes??={})[roleId]??={};
  if(active)hashes[key]=true;
  else{delete hashes[key];delete hashes[contentHash(content)];}
  (data.forgetRevisions??={})[roleId]=(data.forgetRevisions[roleId]||0)+1;
  if(!active)return;
  const history=require('./summary-history.cjs'),summary=state.engine.summaries?.[roleId];
  require('./schedule-context.cjs').forgetProfile(state,roleId,history.factRedactor([marker],hashes));
  if(summary?.text){
    const redact=history.factRedactor([marker],hashes);
    summary.text=history.cleanSummary(summary.text,redact);
    for(const part of summary.chapters||[])part.text=history.cleanSummary(part.text,redact);
    if(!summary.text)delete state.engine.summaries[roleId];
  }
  for(const draft of Object.values(state.engine.data.lifeMoments?.records?.[roleId]||{})){
    if(['published','skipped','cancelled'].includes(draft.status))continue;
    for(const field of ['decision','caption','image','pendingPhoto','imageReceipt','imageDetails','memoryStamp','chatStamp','retryAt'])delete draft[field];
    Object.assign(draft,{stage:'done',status:'cancelled'});
  }
}
function newerMarker(current,next){
  return !current||next.version>current.version||next.version===current.version&&next.active&&!current.active;
}
function mergeMarker(dir,state,roleId,marker){
  const key=factHash(marker.content);
  if(!newerMarker(state.engine.data.memory?.forgetMarkers?.[roleId]?.[key],marker))return;
  recordMarker(state,roleId,marker.content,marker.active,marker);
  const db=dbFor(dir);
  const from=marker.active?'active':'forgotten';
  const cards=[...listCards(dir,state,roleId,{status:from,limit:null}),...(db?legacyCards(db,state,roleId,from):[])];
  for(const c of cards)if(factHash(c.content)===key)
    setCardStatus(dir,state,roleId,c.id,{status:marker.active?'forgotten':'active',synced:true});
}
function markRemoved(state,roleId,content,{forget=false,term}={}){
  const data=ensureMemoryBucket(state);
  const marks=data.forgottenHashes??={};
  const role=marks[roleId]??={};
  // factHash uses the legacy digest for free text. Do not also mask
  // differently punctuated codes that intentionally share the same digits.
  role[forget?factHash(content):deletedCardHash(content)]=true;
  if(forget)return recordMarker(state,roleId,content,true,undefined,term);
  (data.forgetRevisions??={})[roleId]=(data.forgetRevisions[roleId]||0)+1;
}

function setCardStatus(dataDir,state,roleId,id,{status,locked,supersededBy,decayed=false,synced=false,term,skipMirrorSync=false}={}){
  const db=dbFor(dataDir);
  const now=Date.now();
  if(status==='forgotten'||status==='archived'&&!supersededBy)delete state?.engine?.data?.memory?.supersededBy?.[roleId]?.[id];
  if(status!==undefined&&!(status==='archived'&&decayed))delete state?.engine?.data?.memory?.decayedCards?.[roleId]?.[id];
  if(status==='forgotten'||status==='active'||supersededBy||decayed){
    const card=getCard(dataDir,state,roleId,id);
    if(!card)return null;
    const data=state&&ensureMemoryBucket(state);
    if(status==='forgotten'){
      delete data?.vectors?.[id];delete data?.vectorKeys?.[id];
      db?.prepare("UPDATE lm_memories SET vector_json='',vector_key='' WHERE role_id=? AND id=?").run(roleId,id);
      if(card.status==='forgotten')return card;
      removeProfileForCard(dataDir,state,roleId,card);
      if(data&&!synced)markRemoved(state,roleId,card.content,{forget:true,term});
    }
    if(data&&status==='archived'&&supersededBy){
      const refs=data.supersededBy??={};
      (refs[roleId]??={})[id]=supersededBy;
    }
    if(data&&status==='archived'&&decayed){
      const refs=data.decayedCards??={};
      (refs[roleId]??={})[id]=true;
    }
    if(data&&status==='active'){
      delete data.supersededBy?.[roleId]?.[id];
      delete data.decayedCards?.[roleId]?.[id];
      if(card.status==='forgotten'&&!synced)recordMarker(state,roleId,card.content,false);
    }
  }
  if(db){
    let cur=db.prepare('SELECT * FROM lm_memories WHERE id=? AND role_id=?').get(id,roleId);
    if(!cur){const legacy=getCard(null,state,roleId,id);if(legacy){upsertCard(dataDir,state,roleId,legacy,{skipMirrorSync:true});cur=db.prepare('SELECT * FROM lm_memories WHERE id=? AND role_id=?').get(id,roleId);}}
    if(!cur)return null;
    const nextStatus=status??cur.status,nextLocked=locked===undefined?cur.locked:(locked?1:0);
    const updatedAt=locked===undefined?now:Math.max(now,cur.updated_at+1);
    const lock_source=locked===undefined?cur.lock_source:locked?'manual':'';
    db.prepare('UPDATE lm_memories SET status=?, locked=?, lock_source=?, updated_at=? WHERE id=?').run(nextStatus,nextLocked,lock_source,updatedAt,id);
    if(!skipMirrorSync)syncMirrorMemories(dataDir,state,roleId);
    return rowToCard({...cur,lock_source,status:nextStatus,locked:nextLocked,updated_at:updatedAt});
  }
  const m=state?.memories?.find(x=>x.id===id&&x.roleId===roleId);
  if(!m)return null;
  const meta=ensureMemoryBucket(state).meta;
  meta[id]??={importance:0.6,status:'active',locked:false};
  if(status!==undefined)meta[id].status=status;
  if(locked!==undefined)Object.assign(meta[id],{locked:Boolean(locked),lockSource:locked?'manual':null});
  meta[id].updatedAt=now;
  return {...m,...meta[id]};
}

function deleteCard(dataDir,state,roleId,id){
  const card=getCard(dataDir,state,roleId,id);if(!card)return false;
  removeProfileForCard(dataDir,state,roleId,card,undefined,{cardOnly:true});
  if(state)markRemoved(state,roleId,card.content);
  const db=dbFor(dataDir);
  if(db)db.prepare('DELETE FROM lm_memories WHERE id=? AND role_id=?').run(id,roleId);
  if(state?.memories)state.memories=state.memories.filter(m=>!(m.id===id&&m.roleId===roleId));
  delete state?.engine?.data?.memory?.supersededBy?.[roleId]?.[id];
  delete state?.engine?.data?.memory?.decayedCards?.[roleId]?.[id];
  if(state?.engine?.data?.memory?.meta)delete state.engine.data.memory.meta[id];
  if(state?.engine?.data?.memory?.vectors)delete state.engine.data.memory.vectors[id];
  return true;
}

// Remove only the withdrawn evidence, in the same transaction as the message
// change. An archive is recoverable, so unsupported cards must be deleted.
function revokeSources(state,roleId,ids,forgotten){
  if(!ids.size&&!forgotten?.size)return;
  const memory=ensureMemoryBucket(state),dataDir=state[Symbol.for('pipi.mediaDir')],db=dbFor(dataDir);
  const revoked=(memory.revokedSources??={})[roleId]??={};
  for(const id of ids)revoked[id]=true;
  // Only recalls need permanent markers. A full clear can involve years of
  // messages, and its revision already prevents stale asynchronous writes.
  const unavailable=id=>revoked[id]===true||forgotten?.has(id);
  // A batch without individual citations is one piece of evidence. Losing
  // any member invalidates that batch, not a later, independent citation.
  function retain(sources,origin){
    if(!sources)return [];
    const stale=sources.filter(source=>unavailable(source?.id));
    if(!stale.length)return null;
    const groups=new Set(stale.map(row=>row.joint).filter(Boolean));
    return sources.filter(source=>source?.id?!unavailable(source.id)&&!groups.has(source.joint):
      origin==='livingmemory_import'&&typeof source?.content==='string');
  }
  const removed=new Set();
  if(db){
    const rows=db.prepare("SELECT id,source_json,origin FROM lm_memories WHERE role_id=? AND source_json!='[]'").all(roleId);
    const update=db.prepare("UPDATE lm_memories SET source_json=?,source_excerpt='' WHERE role_id=? AND id=?");
    const drop=db.prepare('DELETE FROM lm_memories WHERE role_id=? AND id=?');
    for(const row of rows){
      const keep=retain(parseSources(row.source_json),row.origin);
      if(!keep)continue;
      if(keep.length||independentOrigin(row.origin))update.run(JSON.stringify(keep),roleId,row.id);
      else{drop.run(roleId,row.id);removed.add(row.id);}
    }
  }
  // Legacy cards use the state's metadata instead of source_json.
  for(const card of state.memories||[]){
    if(card.roleId!==roleId)continue;
    const meta=memory.meta[card.id],sources=meta?.sourceMessageIds;
    if(!sources)continue;
    const keep=retain(Array.isArray(sources)?sourceRecords(meta):null);
    if(!keep)continue;
    meta.sourceMessageIds=keep.map(row=>row.id);
    delete meta.jointSources;Object.assign(meta,jointLinks(keep));
    meta.sourceExcerpt='';
    if(!meta.sourceMessageIds.length&&!independentOrigin(meta.origin))removed.add(card.id);
  }
  // SQLite mirror rows have no source IDs. Once a card loses its last
  // source, the ID alone must prevent an old mirror becoming a manual card.
  if(removed.size){
    const revokedCards=(memory.revokedCards??={})[roleId]??={};
    for(const id of removed){
      revokedCards[id]=true;
      delete memory.meta[id];delete memory.vectors[id];
      delete memory.supersededBy?.[roleId]?.[id];
      delete memory.decayedCards?.[roleId]?.[id];
    }
    state.memories=state.memories.filter(card=>card.roleId!==roleId||!removed.has(card.id));
    if(db)syncMirrorMemories(dataDir,state,roleId);
  }
  const profile=getProfile(dataDir,state,roleId);
  let changed=false;
  for(const source of profile.sources){
    if(!source.messageIds.some(unavailable)&&!source.memoryIds.some(id=>removed.has(id)))continue;
    changed=true;
    source.messageIds=source.joint?[]:source.messageIds.filter(id=>!unavailable(id));
    source.memoryIds=source.memoryIds.filter(id=>!removed.has(id));
    if(source.messageIds.length||source.memoryIds.length)continue;
    const {section,field,value}=source,old=profile[section][field];
    if(Array.isArray(old))profile[section][field]=old.filter(term=>term!==value);
    else if(old===value)delete profile[section][field];
  }
  if(changed)saveProfile(dataDir,state,roleId,profile);
}

// This is a local purge, never a paired forget operation. No message IDs are
// required: users can opt in after the transcript was already cleared.
function clearLearned(state,roleId){
  const dir=state[Symbol.for('pipi.mediaDir')],db=dbFor(dir),data=ensureMemoryBucket(state);
  const keep=card=>independentOrigin(card.origin)||card.locked&&card.lockSource!=='auto';
  const removed=new Set(),stored=new Set();
  if(db){
    const drop=db.prepare('DELETE FROM lm_memories WHERE role_id=? AND id=?');
    const detach=db.prepare("UPDATE lm_memories SET source_json='[]',source_excerpt='' WHERE role_id=? AND id=?");
    const external=db.prepare("UPDATE lm_memories SET source_json=?,source_excerpt='' WHERE role_id=? AND id=?");
    for(const row of db.prepare('SELECT id,locked,lock_source,origin FROM lm_memories WHERE role_id=?').all(roleId)){
      stored.add(row.id);
      if(row.origin==='livingmemory_import'){
        // Imported excerpts have no local message id. Retain the original
        // file evidence while severing subsequent local citations.
        const records=readSource(dir,row.id).filter(r=>r&&!r.id&&typeof r.content==='string');
        external.run(JSON.stringify(records),roleId,row.id);
      }else if(keep({origin:row.origin,locked:row.locked,lockSource:row.lock_source}))detach.run(roleId,row.id);
      else{drop.run(roleId,row.id);removed.add(row.id);}
    }
  }
  for(const card of listCards(null,state,roleId,{status:'all',limit:null})){
    if(!stored.has(card.id)&&!keep(card))removed.add(card.id);
    const meta=data.meta[card.id];
    if(meta){meta.sourceMessageIds=[];meta.sourceExcerpt='';delete meta.jointSources;}
  }
  for(const id of removed){
    delete data.meta[id];delete data.vectors[id];delete data.vectorKeys?.[id];
    delete data.supersededBy?.[roleId]?.[id];
    delete data.decayedCards?.[roleId]?.[id];
  }
  state.memories=state.memories.filter(c=>c.roleId!==roleId||!removed.has(c.id));
  if(db)syncMirrorMemories(dir,state,roleId);
  const profile=getProfile(dir,state,roleId);
  for(const source of profile.sources){
    source.messageIds=[];source.memoryIds=[];delete source.joint;
    if(source.origin!=='auto')continue;
    const {section,field,value}=source,old=profile[section][field];
    if(Array.isArray(old))profile[section][field]=old.filter(term=>term!==value);
    else if(old===value)delete profile[section][field];
  }
  saveProfile(dir,state,roleId,profile);
  if(db)delete data.profiles[roleId];
  if(data.lastError?.roleId===roleId)delete data.lastError;
  delete data.vectors['query:'+roleId];
}

function removeRole(dataDir,state,roleId){
  const db=dbFor(dataDir);
  if(db){
    db.prepare('DELETE FROM lm_memories WHERE role_id=?').run(roleId);
    db.prepare('DELETE FROM lm_profiles WHERE role_id=?').run(roleId);
  }
  if(state?.engine?.data?.memory){
    const d=state.engine.data.memory;
    delete d.lastExtracted?.[roleId];
    delete d.lastExtractedAt?.[roleId];
    delete d.forgetRevisions?.[roleId];
    delete d.revokedSources?.[roleId];
    delete d.revokedCards?.[roleId];
    delete d.historyRevisions?.[roleId];
    delete d.forgetMarkers?.[roleId];
    delete d.forgottenHashes?.[roleId];
    delete d.supersededBy?.[roleId];
    delete d.decayedCards?.[roleId];
    delete d.profiles?.[roleId];
    delete d.cursors?.[roleId];
    delete d.lastLifecycleDay?.[roleId];
    delete d.vectors?.['query:'+roleId];
  }
}

function reinforceAccess(dataDir,state,ids,now=Date.now()){
  if(!ids.length)return;
  const db=dbFor(dataDir);
  if(db){
    const stmt=db.prepare('UPDATE lm_memories SET access_count=access_count+1, last_accessed_at=? WHERE id=?');
    // Older states can have cards only in the application snapshot. A
    // successful SQL update is authoritative and must not also hit the mirror.
    ids=ids.filter(id=>!stmt.run(now,id).changes&&state?.memories?.some(card=>card.id===id));
    if(!ids.length)return;
  }
  const meta=state&&ensureMemoryBucket(state).meta;
  if(!meta)return;
  for(const id of ids){
    meta[id]??={importance:0.5,accessCount:0};
    meta[id].accessCount=(meta[id].accessCount||0)+1;
    meta[id].lastAccessedAt=now;
  }
}

function readSource(dataDir,id){
  const db=dbFor(dataDir);
  if(!db)return [];
  const row=db.prepare('SELECT source_json, source_excerpt FROM lm_memories WHERE id=?').get(id);
  if(!row)return [];
  const parsed=parseSources(row.source_json);
  return Array.isArray(parsed)&&parsed.length?parsed:(row.source_excerpt?[row.source_excerpt]:[]);
}

function parseCsvRows(rawText){
  const text=String(rawText||'').replace(/^\uFEFF/,'');
  const rows=[];let row=[],field='',inQuote=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i],next=text[i+1];
    if(inQuote){
      if(ch==='"'&&next==='"'){field+='"';i++;}
      else if(ch==='"')inQuote=false;
      else field+=ch;
    }else if(ch==='"'){inQuote=true;}
    else if(ch===','){row.push(field);field='';}
    else if(ch==='\r'||ch==='\n'){
      if(ch==='\r'&&next==='\n')i++;
      row.push(field);field='';
      if(row.some(c=>c!==''))rows.push(row);
      row=[];
    }else field+=ch;
  }
  if(field!==''||row.length){row.push(field);if(row.some(c=>c!==''))rows.push(row);}
  if(rows.length<2)return [];
  const headers=rows[0].map(h=>h.trim());
  const unescapeFormula=v=>typeof v==='string'&&v.length>=2&&v[0]==="'"&&'=+-@\t\r'.includes(v[1])?v.slice(1):v;
  return rows.slice(1).map(cols=>{
    const obj={};
    headers.forEach((h,idx)=>{if(h)obj[h]=unescapeFormula(cols[idx]??'');});
    return obj;
  });
}

// Keep the existing creation-date fallback for sorting and decay, but only
// provide the model with the precision actually supplied by the file.
function transferTime(rawTime,precision){
  let createdAt=Date.now(),importTimePrecision='';
  const value=typeof rawTime==='string'?rawTime.trim():rawTime;
  if(typeof value==='number'&&Number.isFinite(value)&&value>0||
      typeof value==='string'&&/^\d{10,13}(?:\.\d+)?$/.test(value)&&Number(value)>0){
    const n=Number(value);
    createdAt=Math.round(n<1e12?n*1000:n);
    importTimePrecision=precision==='day'?'day':'time';
  }else if(typeof value==='string'&&value){
    const time=Date.parse(value);
    if(Number.isFinite(time)){
      createdAt=time;
      const day=value.slice(0,10),date=Date.parse(day);
      if(/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(date)&&new Date(date).toISOString().startsWith(day)){
        if(value===day)importTimePrecision='day';
        else if(/^[T ]\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/i.test(value.slice(10)))importTimePrecision='time';
      }
    }
  }
  if(precision==='unknown'||createdAt<=0)importTimePrecision='';
  return {createdAt,importTimePrecision};
}

function normalizeTransferEntry(raw){
  if(typeof raw==='string')return raw.trim()?{content:raw,importance:0.5,topics:[],keyFacts:[],sentiment:'neutral',memoryType:'GENERAL',status:'active',sessionId:'',personaId:'',createdAt:Date.now(),sourceExcerpt:'',sourceMessages:[]}:null;
  if(!raw||typeof raw!=='object')return null;
  const meta=typeof raw.metadata==='string'?safeJsonParse(raw.metadata,{}):(raw.metadata&&typeof raw.metadata==='object'?raw.metadata:{});
  const contentKey=['content','text','summary','memory','value'].find(k=>typeof raw[k]==='string'&&raw[k].trim());
  let content=contentKey?raw[contentKey]:'';
  const rawSources=raw.source_messages||raw.messages||raw.conversation||raw.dialogue;
  const parsedSources=typeof rawSources==='string'?safeJsonParse(rawSources,[]):rawSources;
  const sourceMessages=Array.isArray(parsedSources)?parsedSources.slice(0,24).flatMap(m=>{
    if(typeof m==='string'&&m)return [{role:'user',content:m.slice(0,1200),timestamp:0}];
    if(!m||typeof m!=='object'||!(m.content||m.text))return [];
    return [{role:String(m.role||m.sender||'user').slice(0,40),content:String(m.content||m.text).slice(0,800),timestamp:Number.isFinite(Number(m.timestamp))?Number(m.timestamp):0}];
  }):[];
  if(!content&&sourceMessages.length){
    content=sourceMessages.map(m=>`${m.role==='assistant'?'角色':'用户'}：${m.content}`).join('；').slice(0,400);
  }
  if(!content)return null;
  const parseList=v=>{
    const x=typeof v==='string'?safeJsonParse(v,v.split(/[,，\n]/)):v;
    return Array.isArray(x)?x.map(i=>String(i||'').trim()).filter(Boolean).slice(0,8):[];
  };
  const topics=parseList(raw.topics??meta.topics);
  const keyFacts=parseList(raw.key_facts??raw.keyFacts??meta.key_facts);
  const rawTime=raw.created_at??meta.create_time??meta.created_at;
  const when=transferTime(rawTime,meta.create_time_precision);
  const sessionId=String(raw.session_id??raw.session??meta.session_id??'').trim();
  const personaId=String(raw.persona_id??raw.persona??meta.persona_id??'').trim();
  const statusRaw=String(raw.status??meta.status??'active').toLowerCase();
  const status=['active','archived','forgotten'].includes(statusRaw)?statusRaw:'active';
  const rawLock=raw.locked??meta.locked;
  const locked=rawLock===undefined||rawLock===''?undefined:[true,'true',1,'1'].includes(rawLock);
  const sourceExcerpt=sourceMessages.slice(0,3).map(m=>`${m.role==='assistant'?'TA':'我'}：${m.content.slice(0,120)}`).join('\n');
  return {
    content,
    summary:String(meta.persona_summary||content).trim().slice(0,2000),
    importance:clampImportance(raw.importance??meta.importance,0.5),
    topics,keyFacts,
    sentiment:String(raw.sentiment||meta.sentiment||'neutral'),
    memoryType:String(raw.memory_type||raw.type||meta.memory_type||'GENERAL').toUpperCase(),
    status,locked,sessionId,personaId,...when,sourceExcerpt,sourceMessages
  };
}

function parseLivingMemoryTransfer(rawInput,format='json'){
  const text=Buffer.isBuffer(rawInput)?rawInput.toString('utf8'):String(rawInput||'');
  if(!text.trim())throw Object.assign(new Error('导入文件内容不能为空'),{status:400,code:'VALIDATION'});
  const fmt=String(format||'json').toLowerCase().trim();
  let rawEntries=[],ownExport=false;
  if(fmt==='csv'){
    rawEntries=parseCsvRows(text);
  }else{
    let payload;
    try{payload=JSON.parse(text.replace(/^\uFEFF/,''));}
    catch{throw Object.assign(new Error('JSON 文件解析失败，请确认这是有效的记忆导出文件'),{status:400,code:'VALIDATION'});}
    if(Array.isArray(payload))rawEntries=payload;
    else if(payload&&typeof payload==='object'){
      ownExport=payload.format==='livingmemory'&&payload.schema_version===1&&Array.isArray(payload.memories)&&payload.memories.length===payload.memory_count;
      const col=['memories','long_term_memories','longTermMemories','data'].find(k=>Array.isArray(payload[k]));
      if(col)rawEntries=payload[col];
      else if(payload.memories&&typeof payload.memories==='object')rawEntries=Object.values(payload.memories);
      else rawEntries=[payload];
    }
  }
  if(!ownExport&&rawEntries.length>MAX_IMPORT_ENTRIES)throw Object.assign(new Error(`单次最多导入 ${MAX_IMPORT_ENTRIES} 条记忆`),{status:413,code:'LIMIT'});
  const entries=[];
  let skippedInvalid=0;
  for(const [index,raw] of rawEntries.entries()){
    const item=normalizeTransferEntry(raw);
    if(item){
      const line='第 '+(index+(fmt==='csv'?2:1))+' 条记录的';
      validateTransferFields(item,line);
      item.content=item.content.trim();
      if(!Number.isSafeInteger(item.createdAt)||item.createdAt<0||item.createdAt>8.64e15)transferError(line+'时间无效');
    }
    if(item)entries.push(item);else skippedInvalid++;
  }
  return {entries,skippedInvalid};
}

function scopeKeyOf(entry){
  // A reversible pair, with no "::" so old selections remain distinguishable.
  return Buffer.from(JSON.stringify([entry.personaId,entry.sessionId])).toString('base64url');
}

function importGroups(entries){
  const groupMap=new Map();
  for(const entry of entries){
    const key=scopeKeyOf(entry);
    let g=groupMap.get(key);
    if(!g){
      g={scopeKey:key,personaId:entry.personaId||'默认人设',sessionId:entry.sessionId||'默认会话',count:0,activeCount:0,sample:entry.content.slice(0,80)};
      groupMap.set(key,g);
    }
    g.count++;
    if(entry.status==='active')g.activeCount++;
  }
  return [...groupMap.values()].sort((a,b)=>b.count-a.count);
}

function previewImport(rawInput,format='json'){
  const {entries,skippedInvalid}=parseLivingMemoryTransfer(rawInput,format);
  return {
    total:entries.length+skippedInvalid,
    validCount:entries.length,
    invalidCount:skippedInvalid,
    groups:importGroups(entries)
  };
}

function importScopeSet(entries,selectedScopes,scopeMask){
  if(scopeMask!==undefined){
    const groups=importGroups(entries);
    if(scopeMask.length!==groups.length||/[^01]/.test(scopeMask)||!scopeMask.includes('1'))transferError('分组选择无效，请重新选择文件');
    return new Set(groups.filter((_,i)=>scopeMask[i]==='1').map(g=>g.scopeKey));
  }
  if(selectedScopes===null)return null;
  if(!Array.isArray(selectedScopes)||!selectedScopes.length||selectedScopes.some(key=>typeof key!=='string'))transferError('分组选择无效，请重新选择文件');
  const keys=new Set(selectedScopes);
  if(selectedScopes.some(key=>key.includes('::'))){
    const legacy=new Map();
    for(const group of importGroups(entries)){
      const key=group.personaId+'::'+group.sessionId;
      if(!keys.has(key))continue;
      if(legacy.has(key))transferError('分组名称有歧义，请重新选择文件');
      legacy.set(key,group.scopeKey);
    }
    for(const key of legacy.values())keys.add(key);
  }
  return keys;
}

function dedupeKey(content){
  // Keep the set bounded per card without losing punctuation, case or endings.
  return crypto.createHash('sha256').update(String(content||'').trim()).digest('base64');
}

function executeImport(dataDir,state,{roleId,rawInput,format='json',selectedScopes=null,scopeMask,includeArchived=false,duplicateStrategy='skip'}){
  const {entries,skippedInvalid}=parseLivingMemoryTransfer(rawInput,format);
  const scopeSet=importScopeSet(entries,selectedScopes,scopeMask);
  const db=dbFor(dataDir);
  const existing=legacyCards(db,state,roleId,'all');
  const seen=new Set(existing.map(c=>dedupeKey(c.content)));
  if(db&&duplicateStrategy==='skip')for(const row of db.prepare('SELECT content FROM lm_memories WHERE role_id=?').iterate(roleId))seen.add(dedupeKey(row.content));
  let importedCount=0,skippedDuplicateCount=0,skippedFilterCount=0;
  // Keep the original creation time, but start the gentle-forgetting clock at import time.
  const importedAt=Date.now();
  const ownsTransaction=db&&!db.isTransaction;
  if(ownsTransaction)db.exec('BEGIN IMMEDIATE');
  try{
    for(const entry of entries){
      if(scopeSet&&!scopeSet.has(scopeKeyOf(entry))){skippedFilterCount++;continue;}
      if(!includeArchived&&entry.status!=='active'){skippedFilterCount++;continue;}
      const dk=dedupeKey(entry.content);
      if(duplicateStrategy==='skip'&&seen.has(dk)){skippedDuplicateCount++;continue;}
      seen.add(dk);
      upsertCard(dataDir,state,roleId,{
        content:entry.content,summary:entry.summary,keyFacts:entry.keyFacts,topics:entry.topics,
        sentiment:entry.sentiment,memoryType:entry.memoryType,status:entry.status,
        importance:entry.importance,lockSource:entry.locked?'manual':'auto',locked:entry.locked??(entry.importance>=0.85),createdAt:entry.createdAt,
        updatedAt:entry.createdAt,lastAccessedAt:importedAt,sourceExcerpt:entry.sourceExcerpt,origin:'livingmemory_import',
        importTimePrecision:entry.importTimePrecision
      },{sourceMessages:entry.sourceMessages,skipMirrorSync:true});
      importedCount++;
    }
    if(ownsTransaction)db.exec('COMMIT');
  }catch(e){
    if(ownsTransaction)try{db.exec('ROLLBACK');}catch{}
    throw e;
  }
  if(db)syncMirrorMemories(dataDir,state,roleId);
  return {importedCount,skippedDuplicateCount,skippedFilterCount,invalidCount:skippedInvalid};
}

function exportLivingMemoryJson(dataDir,state,roleId,roleName=''){
  const db=dbFor(dataDir);
  const records=[];
  const redact=require('./modules/memory.cjs').forgottenRedactor(state,roleId,dataDir);
  const hidden=value=>require('./summary-history.cjs').containsForgotten(value,redact);
  const append=(c,sources)=>{
    if(c.status==='forgotten'||hidden([c.content,c.summary,c.keyFacts,c.topics,c.sentiment,c.memoryType]))return;
    sources=sources.filter(source=>!hidden(source));
    records.push({
    original_id:c.id,
    content:c.content,
    importance:c.importance,
    session_id:`pipi:${roleId}`,
    persona_id:roleName||roleId,
    metadata:{
      memory_type:c.memoryType,
      locked:c.locked,
      status:c.status,
      topics:c.topics,
      key_facts:c.keyFacts,
      sentiment:c.sentiment,
      create_time:c.createdAt/1000,
      ...(c.origin==='livingmemory_import'&&c.importTimePrecision!=='time'?{create_time_precision:c.importTimePrecision||'unknown'}:{}),
      persona_summary:c.summary
    },
    source_messages:sources.length?sources:c.sourceExcerpt&&!hidden(c.sourceExcerpt)?[c.sourceExcerpt]:[]
    });
  };
  if(db)for(const row of db.prepare('SELECT * FROM lm_memories WHERE role_id=? ORDER BY locked DESC,importance DESC,updated_at DESC,id').iterate(roleId)){
    const sources=safeJsonParse(row.source_json,[]);
    append(rowToCard(row),Array.isArray(sources)?sources:[]);
  }
  for(const card of legacyCards(db,state,roleId,'all'))append(card,[]);
  return {
    format:'livingmemory',
    schema_version:1,
    exported_at:new Date().toISOString(),
    memory_count:records.length,
    memories:records
  };
}

const backupCardColumns=[
  'id','role_id','content','summary','key_facts','topics','sentiment','memory_type','status','importance','locked',
  'access_count','created_at','updated_at','last_accessed_at','source_excerpt','source_json','vector_json','origin','last_mentioned_at','lock_source','vector_key','import_time_precision'
];
const backupProfileColumns=['role_id','basic_json','preferences_json','status_json','relationship_json','version','updated_at','sources_json'];

function backupData(payload){
  const current=Object.hasOwn(payload,'memory'),legacy=Object.hasOwn(payload,'livingMemory');
  if(current&&legacy)require('../state.cjs').fail('备份同时包含新旧记忆数据，无法确认来源');
  return current?payload.memory:payload.livingMemory;
}

function exportBackup(dataDir,state,reader){
  const db=reader||dbFor(dataDir),roles=new Set(state.roles.map(role=>role.id));
  const prefix=reader?'memory_backup.':'';
  // The snapshot reader holds both WAL snapshots until compression finishes.
  // SQLite steps one row at a time. Only synchronous legacy consumers need arrays.
  function read(table,columns,order){
    const select=db.prepare('SELECT '+columns.join(',')+' FROM '+prefix+table+' ORDER BY '+order);
    function* rows(){
      for(const row of select.iterate())if(roles.has(row.role_id))yield row;
    }
    if(!reader)return [...rows()];
    return {[Symbol.for('pipi.backupRows')]:rows};
  }
  return {version:1,cards:read('lm_memories',backupCardColumns,'id'),profiles:read('lm_profiles',backupProfileColumns,'role_id')};
}

function legacySnapshot(state){
  // Older archives only had the main mirror. Build solely from that snapshot
  // and validate it like a modern export, even if no memories were present.
  const cards=[],profiles=[];
  for(const role of state.roles){
    for(const c of listCards(null,state,role.id,{status:'all',limit:null})){
      if(!c.content.trim())continue;
      cards.push({
        id:c.id,role_id:role.id,content:c.content,summary:c.summary,
        key_facts:JSON.stringify(c.keyFacts),topics:JSON.stringify(c.topics),sentiment:c.sentiment,memory_type:c.memoryType,
        status:c.status,importance:c.importance,locked:Number(c.locked),access_count:c.accessCount,created_at:c.createdAt,
        updated_at:c.updatedAt,last_accessed_at:c.lastAccessedAt,last_mentioned_at:c.lastMentionedAt,
        source_excerpt:c.sourceExcerpt,source_json:JSON.stringify(sourceRecords(c)),
        origin:c.origin,lock_source:c.lockSource||'',vector_json:'',vector_key:'',import_time_precision:c.importTimePrecision||''
      });
    }
    const p=state.engine?.data?.memory?.profiles?.[role.id];
    if(p){
      const profile=saveProfile(null,{},role.id,p,p.updatedAt||0);
      profiles.push({role_id:role.id,version:Math.max(1,profile.version-1),updated_at:profile.updatedAt,
        ...Object.fromEntries([...PROFILE_SECTIONS,'sources'].map(key=>[key+'_json',JSON.stringify(profile[key])]))});
    }
  }
  return {version:1,cards,profiles};
}

function validateBackup(input,state,{replace=false}={}){
  if(input===undefined&&!replace)return null;
  if(input===undefined)input=legacySnapshot(state);
  const {fail,obj}=require('../state.cjs');
  const invalid=()=>fail('长期记忆备份格式无效');
  if(!obj(input)||input.version!==1||!Array.isArray(input.cards)||!Array.isArray(input.profiles))invalid();
  const roles=new Set(state.roles.map(role=>role.id)),mirrorRoles=new Map(state.memories.map(item=>[item.id,item.roleId]));
  const ids=new Set(),profiles=new Set();
  const string=(value,max,required=false)=>{
    if(typeof value!=='string'||value.length>max||required&&!value.trim())invalid();
    return value;
  };
  const whole=(value,min=0)=>{
    if(!Number.isSafeInteger(value)||value<min)invalid();
    return value;
  };
  const serialized=(value,predicate)=>{
    const raw=string(value,1024*1024,true);
    if(!predicate(safeJsonParse(raw,null)))invalid();
    return raw;
  };
  const strings=value=>Array.isArray(value)&&value.every(item=>typeof item==='string');
  const checkCard=row=>{
    if(!obj(row)||!roles.has(row.role_id)||ids.has(row.id)||!['active','archived','forgotten'].includes(row.status))invalid();
    const id=string(row.id,100,true),mirrorRole=mirrorRoles.get(id);
    if(['__proto__','constructor','prototype'].includes(id))invalid();
    if(mirrorRole!==undefined&&mirrorRole!==row.role_id)invalid();
    ids.add(id);
    if(![0,1].includes(row.locked)||typeof row.importance!=='number'||!Number.isFinite(row.importance)||row.importance<0||row.importance>1)invalid();
    return {
      id,role_id:row.role_id,content:string(row.content,MAX_MEMORY_CONTENT,true),summary:string(row.summary,12000),
      key_facts:serialized(row.key_facts,strings),topics:serialized(row.topics,strings),
      sentiment:string(row.sentiment,TRANSFER_FIELD_LENGTH),memory_type:string(row.memory_type,TRANSFER_FIELD_LENGTH),status:row.status,importance:row.importance,locked:row.locked,
      access_count:whole(row.access_count),created_at:whole(row.created_at),updated_at:whole(row.updated_at),last_accessed_at:whole(row.last_accessed_at),last_mentioned_at:whole(row.last_mentioned_at??0),
      source_excerpt:string(row.source_excerpt,1200),source_json:string(row.source_json,TRANSFER_FIELD_LENGTH),
      vector_json:row.vector_json===''?'':serialized(row.vector_json,value=>Array.isArray(value)&&value.every(n=>typeof n==='number'&&Number.isFinite(n))),
      origin:string(row.origin,40),lock_source:row.locked?provenance(row.lock_source):'',vector_key:string(row.vector_key??'',256),
      import_time_precision:['day','time'].includes(row.import_time_precision)?row.import_time_precision:''
    };
  };
  const checkProfile=row=>{
    if(!obj(row)||!roles.has(row.role_id)||profiles.has(row.role_id))invalid();
    profiles.add(row.role_id);
    const profile={role_id:row.role_id,version:whole(row.version,1),updated_at:whole(row.updated_at)};
    for(const section of PROFILE_SECTIONS){
      const key=section+'_json',items=LIST_SECTIONS.has(section)?strings:value=>typeof value==='string';
      profile[key]=serialized(row[key],value=>obj(value)&&Object.values(value).every(items));
    }
    profile.sources_json=row.sources_json===undefined?'[]':serialized(row.sources_json,value=>Array.isArray(value)&&value.every(item=>obj(item)&&PROFILE_SECTIONS.includes(item.section)&&typeof item.field==='string'&&typeof item.value==='string'&&strings(item.memoryIds)&&strings(item.messageIds)));
    return profile;
  };
  function validated(rows,staged,check,seen){
    if(!staged)return rows.map(check);
    function* iterate(){
      seen.clear();
      try{for(const row of staged())yield check(row);}
      catch(error){if(error instanceof SyntaxError)invalid();throw error;}
      finally{seen.clear();}
    }
    // Reject malformed batches before merging files or switching journals.
    // Revalidate on insert, so no mutable external row is ever trusted.
    for(const row of iterate())void row;
    return {[Symbol.iterator]:iterate};
  }
  return {
    cards:validated(input.cards,input[Symbol.for('pipi.restoreCards')],checkCard,ids),
    profiles:validated(input.profiles,input[Symbol.for('pipi.restoreProfiles')],checkProfile,profiles)
  };
}

function attachBackup(db,dataDir){
  db.prepare('ATTACH DATABASE ? AS memory_backup').run(ensureMemoryPath(dataDir));
  return ()=>db.exec('DETACH DATABASE memory_backup');
}


// commit must synchronously finish its transaction. Journal cleanup never changes a committed result.
function withRestoreJournal(db,dataDir,commit){
  const detach=attachBackup(db,dataDir);
  close(dataDir);
  try{
    for(const schema of ['main','memory_backup']){
      const checkpoint=db.prepare(`PRAGMA ${schema}.wal_checkpoint(TRUNCATE)`).get();
      if(checkpoint.busy)throw new Error('恢复前无法完成资料库检查点：'+schema);
      const mode=db.prepare(`PRAGMA ${schema}.journal_mode=DELETE`).get().journal_mode;
      if(mode!=='delete')throw new Error('恢复前无法启用原子事务：'+schema);
    }
    return commit();
  }finally{
    for(const schema of ['main','memory_backup']){
      try{
        const mode=db.prepare(`PRAGMA ${schema}.journal_mode=WAL`).get().journal_mode;
        if(mode!=='wal')throw new Error('资料库仍处于 '+mode+' 模式');
      }catch(error){logger.error('恢复后无法复位资料库 WAL：'+schema,error);}
    }
    try{detach();}catch(error){logger.error('恢复后无法分离记忆资料库',error);}
  }
}

function restoreAttached(db,snapshot,state){
  const replace=(table,columns,rows)=>{
    db.exec(`DELETE FROM memory_backup.${table}`);
    const insert=db.prepare(`INSERT INTO memory_backup.${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
    for(const row of rows)insert.run(...columns.map(column=>row[column]));
  };
  function* cards(){
    for(const row of snapshot.cards)yield (row.vector_json||row.vector_key)&&hiddenByMarker(state,row.role_id,row.content)
      ?{...row,vector_json:'',vector_key:''}:row;
  }
  replace('lm_memories',backupCardColumns,cards());
  replace('lm_profiles',backupProfileColumns,snapshot.profiles);
  const sideIds=new Set(db.prepare('SELECT id FROM memory_backup.lm_memories WHERE id IN (SELECT value FROM json_each(?))')
    .all(JSON.stringify(state.memories.map(m=>m.id))).map(row=>row.id));
  const mirrored=db.prepare("SELECT id,role_id,content,created_at FROM memory_backup.lm_memories WHERE role_id=? AND status='active' ORDER BY locked DESC, importance DESC, updated_at DESC, id LIMIT 50");
  const retained=state.memories.filter(item=>!sideIds.has(item.id));
  const copies=[];
  for(const role of state.roles)for(const row of mirrored.all(role.id))copies.push({id:row.id,roleId:row.role_id,content:row.content,createdAt:row.created_at});
  const room=Math.max(0,2800-retained.length);
  state.memories=retained.concat(room?copies.slice(-room):[]);
}

module.exports={
  memoryUnavailable,memoryStatus,
  hiddenByMarker,
  searchVisible,consolidationPages,syncMirrorMemories,newerMarker,mergeMarker,mergeManual,clearLearned,revokeSources,revokedCard,independentOrigin,
  MAX_IMPORT_ENTRIES,PROFILE_SECTIONS,checkpoint,checkpointIfOpen,trim,close,emptyProfile,tokenize,jaccard,cosine,clampImportance,
  getProfile,saveProfile,applyProfileUpdates,formatProfileText,listCards,pageCards,getCard,cardOwner,vectorCandidates,getVectors,storedIds,cardContents,upsertCard,
  contentHash,factHash,deletedCardHash,profileHash,setCardVector,setCardStatus,deleteCard,removeRole,reinforceAccess,markMentioned,readSource,
  parseLivingMemoryTransfer,previewImport,executeImport,exportLivingMemoryJson,
  ensureMemoryPath,backupData,exportBackup,validateBackup,attachBackup,withRestoreJournal,restoreAttached,withMutation
};
