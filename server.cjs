// SPDX-License-Identifier: MIT
'use strict';
const logger=require('./lib/log.cjs').forModule('server');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net');
const {
  promisify,isDeepStrictEqual
} =require('node:util'),{
  DatabaseSync
} =require('node:sqlite');
const S=require('./lib/state.cjs'),AI=require('./lib/providers.cjs'),Media=require('./lib/media-store.cjs');
const MediaThumbnails=require('./lib/media-thumbnails.cjs');
const Models=require('./lib/engine/models.cjs'),Registry=require('./lib/engine/registry.cjs'),Jobs=require('./lib/engine/scheduler.cjs'),Time=require('./lib/engine/time.cjs'),Runtime=require('./lib/engine/runtime.cjs');
const Stickers=require('./lib/engine/stickers.cjs');
const ModelImages=require('./lib/engine/model-images.cjs');
const {Readable}=require('node:stream'),{pipeline}=require('node:stream/promises');
const requestDeadline=Symbol('pipi.requestDeadline');
const {createUpdateService}=require('./lib/updates.cjs');
const {createAndroidUpdateService}=require('./lib/android-updates.cjs');
const JsonResponse=require('./lib/json-response.cjs');
const RequestLimits=require('./lib/request-limits.cjs');
const ClientSync=require('./lib/client-sync.cjs');
const MessageStore=require('./lib/message-store.cjs');
const {MEMORY_BATCH_SIZE}=require('./lib/engine/modules/memory.cjs');
const AndroidAssets=require('./lib/android-assets.cjs');
const Waterdrop=require('./lib/waterdrop-activation.cjs');
const Moon=require('./lib/moon-activation.cjs');
const Password=require('./lib/password-reset.cjs'),VERSION=require('./package.json').version;
// Server-only releases keep the cache key shipped in the current web and Android UI.
const ICON_VERSION='0.16.7';
const MAX_BACKUP_BYTES=88*1024*1024;
const zlib=require('node:zlib');
const compressibleStatic=new Set(['.html','.js','.css','.svg','.webmanifest']);
const brotliAsync=promisify(zlib.brotliCompress),gzipAsync=promisify(zlib.gzip);
const staticCompress=(bytes,encoding)=>encoding==='br'?brotliAsync(bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:4,[zlib.constants.BROTLI_PARAM_SIZE_HINT]:bytes.length}}):gzipAsync(bytes,{level:6});
// Actions listed here only change metadata. New actions compare message contents by default.
const metadataActions=new Set([
  'profile.save','settings.save','status.save','status.end','emoji.use',
  'conversation.read','conversation.unread','conversation.pin','conversation.mute','conversation.hide',
  'personaFolder.save','personaFolder.delete','role.save',
  'rolePersona.save','rolePersona.delete','rolePersona.bind','rolePersona.move',
  'sticker.add','sticker.delete','sticker.semantic.save','role.stickers.add',
  'message.favorite','image.favorite','favorite.save','favorite.delete','favorite.deleteMany','memory.save','memory.delete',
  'moment.create','moment.like','moment.comment','moment.comment.delete','moment.delete','moment.notifications.read',
  'ledger.save','ledger.delete',
  'worldbook.settings.save','worldbook.save','worldbook.delete','worldbook.toggle','worldbook.bind','worldbook.bindRole',
  'worldbook.entry.save','worldbook.entry.delete','worldbook.entry.toggle','worldbook.import'
]);
const UPDATE_MAINTENANCE_PHASES=new Set(['backing-up','installing','verifying','rolling-back']);
const safeEqual=(a,b)=>{
  const x=Buffer.from(String(a||'')),y=Buffer.from(String(b||''));
  return x.length===y.length&&crypto.timingSafeEqual(x,y);
};
const digest=x=>crypto.createHash('sha256').update(x).digest('hex');
// Limit concurrent scrypt operations to prevent DoS on low-memory systems
const scryptSemaphore={count:0,max:2,queue:[]};
function acquireScryptSlot(){
  return new Promise(resolve=>{
    if(scryptSemaphore.count<scryptSemaphore.max){scryptSemaphore.count++;resolve();}
    else scryptSemaphore.queue.push(resolve);
  });
}
function releaseScryptSlot(){
  scryptSemaphore.count--;
  const next=scryptSemaphore.queue.shift();
  if(next){scryptSemaphore.count++;next();}
}
function isDiskFull(e){return e?.code==='ENOSPC'||(e?.errcode&255)===13;}
function createApp(options={}){
  const localMode=options.localMode??process.env.PIPI_LOCAL_MODE==='1';
  const ProviderAddressContext=require('./lib/local-provider-address-context.cjs');
  const localGateSecret=options.localGateSecret;
  let phoneSync;
  const phoneVault=require('./lib/phone-vault.cjs').create(options.phoneProfile);
  function protectedState(state){
    if(!phoneVault)return state;
    const stored={...state,settings:structuredClone(state.settings)};
    phoneVault.seal(stored);return stored;
  }
  const sessionLifetime=30*86400000,sessionRenewAfter=86400000;
  const proxy=require('./lib/trusted-proxy.cjs').create(options.trustProxy??process.env.TRUST_PROXY??'');
  const updateDir=options.updates?.updateDir??process.env.PIPI_UPDATE_DIR;
  const updates=createUpdateService({
    repository:process.env.PIPI_UPDATE_REPOSITORY,
    currentVersion:VERSION,
    ...options.updates,
    updateDir
  });
  const androidUpdates=createAndroidUpdateService(options.androidUpdates);
  let publicRelease;
  const compressedFiles=new Map(),compressionInFlight=new Map();
  let compressedFileBytes=0;
  const updateMaintenance=()=>updateDir
    ? updates.status().then(status=>UPDATE_MAINTENANCE_PHASES.has(status.job?.phase),()=>false)
    : false;
  const sourceUrlValue=(process.env.SOURCE_URL||'').trim();
  let sourceUrl='';
  if(sourceUrlValue){
    const url=URL.parse(sourceUrlValue);
    if(!url||!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('SOURCE_URL 必须是有效的 HTTP(S) 源码地址，且不能包含用户名或密码');
    sourceUrl=url.href;
  }
  const dataDir=path.resolve(options.dataDir||process.env.DATA_DIR||path.join(__dirname,'data'));
  fs.mkdirSync(dataDir,{
    recursive:true,mode:0o700
  });
  const db=new DatabaseSync(path.join(dataDir,'pipi.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-16384; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_size_limit=67108864; CREATE TABLE IF NOT EXISTS app (id INTEGER PRIMARY KEY CHECK(id=1), json TEXT NOT NULL); CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY,csrf TEXT NOT NULL,expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, roleId TEXT NOT NULL, signature TEXT NOT NULL, messageId TEXT NOT NULL);');
  // Keep the existing bounded hot request log for compatibility. A compact
  // consumed-ID index survives housekeeping, edits and message deletion.
  db.exec(`CREATE TABLE IF NOT EXISTS chat_receipts(
    id TEXT PRIMARY KEY, roleId TEXT NOT NULL, signature TEXT, messageId TEXT NOT NULL,
    replacesId TEXT, invalid INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS draft_receipts(epoch TEXT,id TEXT,signature TEXT NOT NULL,result TEXT,PRIMARY KEY(epoch,id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS chat_receipts_role ON chat_receipts(roleId);
    CREATE TRIGGER IF NOT EXISTS chat_request_receipt AFTER INSERT ON requests BEGIN
      INSERT OR IGNORE INTO chat_receipts(id,roleId,signature,messageId) VALUES(new.id,new.roleId,new.signature,new.messageId);
    END;
    INSERT OR IGNORE INTO chat_receipts(id,roleId,signature,messageId) SELECT id,roleId,signature,messageId FROM requests;`);
  if(!db.prepare('PRAGMA table_info(draft_receipts)').all().some(column=>column.name==='result'))
    db.exec('ALTER TABLE draft_receipts ADD COLUMN result TEXT');
  const requestsRetentionLimit=Math.max(100,Number.isInteger(options.requestsRetentionLimit)?options.requestsRetentionLimit:5000);
  const defaultDbPrepare=db.prepare;
  const sessionExpiryStmt=db.prepare('SELECT expires FROM sessions WHERE hash=? AND expires>?');
  const overflowRequestStmt=db.prepare('SELECT rowid FROM requests ORDER BY rowid DESC LIMIT 1 OFFSET ?');
  const pruneRequestsStmt=db.prepare('DELETE FROM requests WHERE rowid<=?');
  const pruneSessionsStmt=db.prepare('DELETE FROM sessions WHERE expires<?');
  const getMeta=k=>db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value;
  const setMeta=(k,v)=>db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k,v);
  const nowBackup=options.backupClock||Date.now;
  function getLastBackupAt(){
    const value=Number(getMeta('lastBackupAt'));
    return Number.isSafeInteger(value)&&value>0?value:null;
  }
  function recordBackup(){
    try{setMeta('lastBackupAt',String(nowBackup()));}catch{/* The completed export is usable even if the timestamp could not be saved. */}
  }
  db.prepare('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)').run('installationId',crypto.randomUUID());
  const installationId=getMeta('installationId');
  // This marker belongs to the installation, never to an exported account.
  db.prepare('INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)').run('chatEpoch','i'+crypto.randomBytes(12).toString('hex'));
  const publicKeyInput=options.waterdropPublicKey||fs.readFileSync(path.join(__dirname,'lib','waterdrop-public.pem'));
  const waterdropPublicKey=publicKeyInput instanceof crypto.KeyObject?publicKeyInput:crypto.createPublicKey(publicKeyInput);
  if(waterdropPublicKey.asymmetricKeyType!=='ed25519')throw new Error('水滴激活公钥必须为 Ed25519');
  const presetKeyInput=options.presetMarketPublicKey||waterdropPublicKey;
  const presetMarketPublicKey=presetKeyInput instanceof crypto.KeyObject?presetKeyInput:crypto.createPublicKey(presetKeyInput);
  if(presetMarketPublicKey.asymmetricKeyType!=='ed25519')throw new Error('设定市场激活公钥必须为 Ed25519');
  const presetMarketUrl=String(options.presetMarketUrl??process.env.PIPI_PRESET_MARKET_URL??'').trim();
  const moonKeyInput=options.moonPublicKey||Moon.publicKey;
  const moonPublicKey=moonKeyInput instanceof crypto.KeyObject?moonKeyInput:moonKeyInput?crypto.createPublicKey(moonKeyInput):null;
  if(moonPublicKey&&(moonPublicKey.type!=='public'||moonPublicKey.asymmetricKeyType!=='ed25519'))throw new Error('月白激活公钥必须为 Ed25519');
  const appearance=()=>({installationId,moonAvailable:!!moonPublicKey,moonActivated:Moon.verifyCode(installationId,getMeta('moonCode'),moonPublicKey),waterdropActivated:Waterdrop.verifyCode(installationId,getMeta('waterdropCode'),waterdropPublicKey)});
  transaction(()=>{
    if(getMeta('retentionForeverV1'))return;
    if(db.prepare('SELECT id FROM app WHERE id=1').get()){
      db.exec(`UPDATE app SET json=json_set(json,'$.settings.mediaRetentionDays','forever',
        '$.revision',coalesce(json_extract(json,'$.revision'),0)+1) WHERE id=1`);
    }else{
      const initialState=options.initialState||S.initial;
      db.prepare('INSERT INTO app(id,json) VALUES(1,?)').run(JSON.stringify(initialState()));
    }
    setMeta('retentionForeverV1','1');
  });
  try{Password.migrate({dataDir,getMeta,setMeta,db,transaction});}
  catch(error){db.close();throw error;}
  // Older stored settings can predate timezone validation. Check once per changed value.
  let previousZone, storedZone;
  // Benchmark-only callback. Normal deployments do not read a clock or retain timing data.
  const probe=options.storageProbe;
  const tick=()=>probe?performance.now():0;
  const note=(name,start,kind)=>{if(probe)probe(name,performance.now()-start,kind);};
  const oldMessages=db.prepare("SELECT json_array_length(json,'$.messages') AS n,instr(json,'data:image/') OR instr(json,'data:audio/') AS inlineMedia FROM app WHERE id=1").get();
  if(oldMessages.n>=1000&&!oldMessages.inlineMedia){
    const started=performance.now();
    let result;
    if(localMode){
      try{result=require('./scripts/migrate-messages.cjs').migrate(dataDir);}catch(error){db.close();throw error;}
    }else{
      const child=require('node:child_process').spawnSync(process.execPath,[path.join(__dirname,'scripts','migrate-messages.cjs'),dataDir],{encoding:'utf8',windowsHide:true,maxBuffer:1024*1024});
      if(child.error){db.close();throw child.error;}
      if(child.status!==0){db.close();throw new Error('消息存储迁移失败：'+(child.stderr||'子进程退出 '+child.status));}
      result=JSON.parse(child.stdout);
    }
    if(result.migrated)probe?.('messages.migrate',result.milliseconds);
    probe?.('messages.migrate.total',performance.now()-started);
  }
  const messageStore=MessageStore.create({db});
  const usageStore=require('./lib/engine/usage-store.cjs').create(db);
  const normalizeState=state=>{
    const defaultsAt=tick();
    state.profile.cover??='';
    state.stickers??=[];
    state.emojiRecents??=[];
    for(const r of state.roles){
      r.muted??=false;
      r.tags??=[];
      r.description??='';
      r.phone??='';
    }
    const defaults=S.defaults(state);
    if(defaults.settings.timezone){
      const zone=defaults.settings.timezone;
      if(zone!==previousZone){
        try{storedZone=Time.validateTimezone(zone);}
        catch(error){if(error.code!=='VALIDATION')throw error;storedZone='UTC';}
        previousZone=zone;
      }
      defaults.settings.timezone=storedZone;
    }
    Object.defineProperty(defaults,Symbol.for('pipi.mediaDir'),{value:dataDir});
    if(options.lifePreview)Object.defineProperty(defaults,Symbol.for('pipi.lifePreview'),{value:true});
    note('defaults',defaultsAt);
    return usageStore.bind(defaults);
  };
  const parse=(json,beforeDefaults)=>{
    const started=tick(),state=JSON.parse(json);
    phoneVault?.open(state);
    note('parse',started);
    // Capture stored values before time-dependent defaults (for example status expiry) change them.
    beforeDefaults?.(state);
    return normalizeState(state);
  };
  const storedJson=()=>{
    const start=tick(),json=db.prepare('SELECT json FROM app WHERE id=1').get().json;
    note('select',start);return json;
  };
  const storageStamp=db.prepare('SELECT total_changes() AS local,data_version AS external FROM pragma_data_version');
  let cachedState,cachedFields,cachedMetaBytes,cachedStamp,cachedMessages,cacheExpires=0;
  const readMetadata = db.prepare("SELECT json_set(json,'$.messages',json('[]')) AS json FROM app WHERE id=1");
  const getRevision=()=>{const stamp=storageStamp.get();return stamp.local+':'+stamp.external;};
  const messageMembership=db.prepare('SELECT 1 FROM messages WHERE role_id=? AND lower(id)=?');
  const imageReferences=db.prepare(`SELECT json FROM messages
    WHERE role_id=? AND coalesce(nullif(json_extract(json,'$.image'),''),
      CASE WHEN type='image' THEN json_extract(json,'$.content') ELSE json_extract(json,'$.meta.image') END)
      IN (SELECT value FROM json_each(?)) ORDER BY seq`);
  function withMessageIds(state){
    if(!messageStore.normalized())return state;
    Object.defineProperty(state,Symbol.for('pipi.reusableImage'),{configurable:true,value:roleId=>
      Boolean(db.prepare("SELECT 1 FROM messages INDEXED BY idx_messages_role_image_seq WHERE role_id=? AND has_image=1 AND sender IN ('user','assistant') AND (status='sent' OR (status='pending' AND sender='user')) AND coalesce(json_extract(json,'$.meta.stickerId'),'')='' AND json_extract(json,'$.meta.kind') IS NOT 'recalled' AND coalesce(json_extract(json,'$.meta.recalledBy'),'') NOT IN ('assistant','user') AND coalesce(json_extract(json,'$.meta.expired.kind'),json_extract(json,'$.expired.kind'),'')<>'image' LIMIT 1").get(roleId))});
    Object.defineProperty(state,Symbol.for('pipi.imageReferences'),{configurable:true,value:(roleId,images)=>
      imageReferences.iterate(roleId,JSON.stringify(images)).map(row=>JSON.parse(row.json)).toArray()});
    Object.defineProperty(state,Symbol.for('pipi.messageIds'),{configurable:true,value:roleId=>{
      const extra=new Set(state.messages.filter(message=>message.roleId===roleId).map(message=>message.id.toLowerCase()));
      return {add(id){extra.add(id);return this;},has:id=>extra.has(id)||Boolean(messageMembership.get(roleId,id)),[Symbol.iterator]:()=>extra.values()};
    }});
    return state;
  }
  const messageSeq=db.prepare('SELECT seq FROM messages WHERE role_id=? AND id=?');
  function isolated(state,messages=[]){
    const copy=structuredClone(MessageStore.metadata(state));copy.messages=messages;
    const gap=state[Symbol.for('pipi.summaryGap')];
    if(gap)Object.defineProperty(copy,Symbol.for('pipi.summaryGap'),{value:gap});
    Object.defineProperty(copy,Symbol.for('pipi.messageSeq'),{value:(roleId,id)=>id?messageSeq.get(roleId,id)?.seq:undefined});
    Object.defineProperty(copy,Symbol.for('pipi.mediaDir'),{value:dataDir});
    if(options.lifePreview)Object.defineProperty(copy,Symbol.for('pipi.lifePreview'),{value:true});
    return usageStore.bind(copy);
  }
  function encodeFields(state,previous){
    const fields=new Map();let bytes=2;
    for(const [key,value] of Object.entries(state)){
      const old=previous?.get(key);
      let field=old;
      if(!old||!isDeepStrictEqual(old.value,value)){
        const json=JSON.stringify(key==='settings'&&phoneVault?protectedState(state).settings:value);
        if(json===undefined)continue;
        const entry=JSON.stringify(key)+':'+json;
        field={value,json,entry,bytes:Buffer.byteLength(entry)};
      }
      bytes+=field.bytes+(fields.size?1:0);
      fields.set(key,field);
    }
    return {fields,bytes};
  }
  function readMetadataSnapshot(){
    const started=tick(),json=readMetadata.get().json;
    note('select.metadata',started);
    let fields;
    const state=parse(json,stored=>{fields=encodeFields(structuredClone(stored)).fields;});
    return {state,fields,bytes:encodeFields(state,fields).bytes};
  }
  function cache({state,fields,bytes},stamp,messages=messageStore.peekMessages()){
    cachedState=state;cachedFields=fields;cachedMetaBytes=bytes;cachedMessages=messages;cachedStamp=stamp;
    cacheExpires=cachedState.profile.status?.expiresAt??Infinity;
  }
  function fresh(stamp){
    return cachedState&&stamp.local===cachedStamp.local&&stamp.external===cachedStamp.external&&Date.now()<cacheExpires;
  }
  const read=(includeMessages=true)=>{
    const start=tick(),stamp=storageStamp.get();
    if(db.isTransaction){
      const state=parse(readMetadata.get().json);
      state.messages=includeMessages?(messageStore.normalized()?Object.freeze(db.prepare('SELECT json FROM messages ORDER BY seq').iterate().map(row=>MessageStore.freeze(JSON.parse(row.json))).toArray()):Object.freeze(MessageStore.readState(db).messages.map(MessageStore.freeze))):[];
      note('read.total',start);return withMessageIds(state);
    }
    if(!fresh(stamp)){
      messageStore.invalidate();cache(readMetadataSnapshot(),stamp);
    }
    if(includeMessages&&!cachedMessages){
      db.exec('BEGIN');
      try{
        const snapshotStamp=storageStamp.get();
        if(snapshotStamp.local!==cachedStamp.local||snapshotStamp.external!==cachedStamp.external)messageStore.invalidate();
        const snapshot=fresh(snapshotStamp)?{state:cachedState,fields:cachedFields,bytes:cachedMetaBytes}:readMetadataSnapshot();
        const messages=messageStore.messages();db.exec('COMMIT');cache(snapshot,snapshotStamp,messages);
      }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}
    }
    const state=isolated(cachedState,includeMessages?cachedMessages:[]);note('read.total',start);return withMessageIds(state);
  };
  const readMeta=()=>read(false);
  const chatSnapshots=new Map();let chatSnapshotStamp;
  function roleSnapshot(roleId,select){
    const own=!db.isTransaction;if(own)db.exec('BEGIN');
    try{
      const state=readMeta();S.role(state,roleId);state.messages=Object.freeze(select(state).map(MessageStore.freeze));
      if(own)db.exec('COMMIT');return state;
    }catch(error){if(own)db.exec('ROLLBACK');throw error;}
  }
  function readRoleState(roleId){
    if(!messageStore.normalized()){const state=read();state.messages=Object.freeze(state.messages.filter(message=>message.roleId===roleId));return state;}
    return roleSnapshot(roleId,()=>db.prepare('SELECT json FROM messages WHERE role_id=? ORDER BY seq').iterate(roleId).map(row=>JSON.parse(row.json)).toArray());
  }
  db.function('pipi_memory_nonempty',{deterministic:true},(type,content,transcript)=>(type==='voice'?(transcript||content||''):(content||'')).trim()?1:0);
  function readMemoryContext(roleId,{automatic=false,at=Date.now()}={}){
    return roleSnapshot(roleId,meta=>{
      const lastAt=meta.engine.data.memory?.lastExtractedAt?.[roleId],lastCount=meta.engine.data.memory?.lastExtracted?.[roleId]||0;
      const eligible="role_id=? AND status='sent' AND type IN ('text','voice') AND sender IN ('user','assistant') AND pipi_memory_nonempty(type,json_extract(json,'$.content'),json_extract(json,'$.meta.transcript'))";
      const cursor=meta.engine.data.memory?.cursors?.[roleId];
      const retry=require('./lib/engine/modules/memory.cjs').retryRange(cursor,!automatic,at);
      Object.defineProperty(meta,Symbol.for('pipi.memoryRetry'),{value:retry||null});
      if(retry){
        const rows=db.prepare(`SELECT json FROM messages WHERE ${eligible} AND id IN (SELECT value FROM json_each(?)) ORDER BY seq LIMIT ?`).all(roleId,JSON.stringify(retry.ids),MEMORY_BATCH_SIZE);
        Object.defineProperty(meta,Symbol.for('pipi.memoryStats'),{value:{fresh:rows.length}});
        return rows.map(row=>JSON.parse(row.json));
      }
      const tail=cursor?.scan||cursor,anchor=tail?.messageId;
      const seq=anchor?(messageSeq.get(roleId,anchor)?.seq??tail.seq):undefined;
      const condition=seq!=null?'seq>?':Number.isFinite(lastAt)?'created_at>?':'1';
      const args=seq!=null?[seq]:Number.isFinite(lastAt)?[lastAt]:[],offset=args.length?0:lastCount;
      const stats=db.prepare(`SELECT count(*) AS count,sum(${condition}) AS pending,max(created_at) AS maxAt FROM messages WHERE ${eligible}`).get(...args,roleId);
      const pending=Math.max(0,stats.pending-offset);
      const rows=db.prepare(`SELECT seq,json FROM messages WHERE ${eligible} AND ${condition} ORDER BY seq LIMIT ? OFFSET ?`).all(roleId,...args,MEMORY_BATCH_SIZE,offset);
      Object.defineProperty(meta,Symbol.for('pipi.memoryStats'),{value:{count:stats.count,fresh:pending,maxCreatedAt:Math.max(lastAt||0,stats.maxAt||0)}});
      Object.defineProperty(meta,Symbol.for('pipi.memoryBatchSeq'),{value:rows.at(-1)?.seq});
      return rows.map(row=>JSON.parse(row.json));
    });
  }
  function readChatContext(roleId,targetId,retryContext='original'){
    const current=retryContext==='current'&&Boolean(targetId);
    if(!messageStore.normalized()){
      const snapshot=readRoleState(roleId);
      if(current){
        const target=S.find(snapshot.messages,targetId,'消息');
        snapshot.messages=Object.freeze([...snapshot.messages.filter(m=>m.id!==targetId&&m.status!=='pending'),target]);
      }
      return snapshot;
    }
    const transactional=db.isTransaction,stamp=getRevision(),key=roleId+'\n'+(targetId||'')+(current?'\ncurrent':'');
    if(!transactional&&stamp!==chatSnapshotStamp){chatSnapshots.clear();chatSnapshotStamp=stamp;}
    const previous=chatSnapshots.get(key);
    if(!db.isTransaction&&previous?.stamp===stamp&&Date.now()<previous.expires)return withMessageIds(isolated(previous.state,previous.state.messages));
    const state=roleSnapshot(roleId,meta=>{
      const compression=Registry.values(meta,'compression'),history=meta.engine.data.execution?.history||{},toolIds=Object.keys(history).filter(id=>history[id].blocks.length),toolSet=new Set(toolIds),historyJson=JSON.stringify(toolIds);
      const anchor=targetId?db.prepare('SELECT seq,json FROM messages WHERE id=? AND role_id=?').get(targetId,roleId):null;
      if(targetId&&!anchor)S.fail('消息不存在',404,'NOT_FOUND');
      const upper=current?Number.MAX_SAFE_INTEGER:anchor?.seq??Number.MAX_SAFE_INTEGER;
      const eligible="(status='sent' OR sender='user' AND (status='pending' OR status='error' AND id IN (SELECT value FROM json_each(?))))";
      const clauses=['role_id=?','seq<=?',eligible],params=[roleId,upper,historyJson];let marker;
      // Re-ask in the current window by projecting the existing target last.
      // Keep its ID (including the execution receipts), leave the DB order
      // untouched, and let the runtime handle newly queued input separately.
      if(current){clauses.push("id<>? AND status<>'pending'");params.push(targetId);}
      const summary=compression.strategy==='summary'&&require('./lib/engine/summary-history.cjs').readBoundary(meta.engine.summaries[roleId]);
      if(summary){
        const covered=summary.coveredMessageId&&db.prepare('SELECT seq,json,status,sender FROM messages WHERE id=? AND role_id=?').get(summary.coveredMessageId,roleId);
        if(covered&&covered.seq<=upper&&(covered.status==='sent'||covered.sender==='user'&&(covered.status==='pending'||covered.status==='error'&&toolSet.has(summary.coveredMessageId)))){
          marker=JSON.parse(covered.json);clauses.push('seq>?');params.push(covered.seq);
        }else{clauses.push('created_at>?');params.push(summary.coveredUntil);}
      }
      let start=0;
      if(compression.maxTurns!==-1){
        let cursor=upper+1,newer,boundaries=0;
        const events=db.prepare(`SELECT seq,id,sender FROM messages WHERE ${clauses.join(' AND ')} AND seq<? AND sender IN ('user','assistant') ORDER BY seq DESC LIMIT 256`);
        outer:for(;;){
          const rows=events.all(...params,cursor);if(!rows.length)break;
          for(const row of rows){
            if(newer?.sender==='user'&&(row.sender==='assistant'||toolSet.has(row.id))&&++boundaries===compression.maxTurns){start=newer.seq;break outer;}
            newer=row;
          }
          cursor=rows.at(-1).seq;
        }
      }
      let headEnd=0;
      if(start&&compression.strategy==='summary'){
        const batch=require('./lib/engine/summary-history.cjs').BATCH_TURNS;
        const events=db.prepare(`SELECT seq,id,sender FROM messages WHERE ${clauses.join(' AND ')} AND seq<? AND sender IN ('user','assistant') ORDER BY seq`);
        let replies=0,answered=false;headEnd=start;
        for(const row of events.iterate(...params,start)){
          if(row.sender==='user'&&answered){if(++replies>=batch){headEnd=row.seq;break;}answered=false;}
          if(row.sender==='assistant'||toolSet.has(row.id))answered=true;
        }
      }
      // Keep normal chat snapshots narrow. Only summary planning may
      // traverse the missing middle, and only in complete turn batches.
      if(headEnd&&headEnd<start){
        const range=db.prepare(`SELECT seq,json FROM messages WHERE ${clauses.join(' AND ')} AND seq>=? AND seq<? ORDER BY seq LIMIT 128`);
        Object.defineProperty(meta,Symbol.for('pipi.summaryGap'),{value:function*(){
          let pos=headEnd,group=[],answered=false,turns=0;
          for(;;){
            const rows=range.all(...params,pos,start);
            if(!rows.length)break;
            for(const row of rows){
              const m=JSON.parse(row.json);pos=row.seq+1;
              if(m.sender==='user'&&answered){
                if(++turns>=require('./lib/engine/summary-history.cjs').BATCH_TURNS){
                  yield group;group=[];turns=0;
                }
                answered=false;
              }
              if(m.sender==='assistant'||toolSet.has(m.id))answered=true;
              group.push(m);
            }
          }
          if(group.length)yield group;
        }});
      }
      const window=headEnd?'(seq>=? OR seq<?)':'seq>=?';
      const rows=db.prepare(`SELECT json FROM messages WHERE ${clauses.join(' AND ')} AND ${window} ORDER BY seq`).iterate(...params,start,...(headEnd?[headEnd]:[])).map(row=>JSON.parse(row.json)).toArray();
      if(marker)rows.unshift(marker);
      // records() resolves the target before filtering summarized or ineligible history.
      if(anchor&&rows.at(-1)?.id!==targetId)rows.push(JSON.parse(anchor.json));
      return rows;
    });
    if(!transactional){
      for(const old of chatSnapshots.keys())if(old.startsWith(roleId+'\n'))chatSnapshots.delete(old);
      chatSnapshots.set(key,{stamp,state,expires:state.profile.status?.expiresAt??Infinity});
      if(chatSnapshots.size>16)chatSnapshots.delete(chatSnapshots.keys().next().value);
    }
    return withMessageIds(isolated(state,state.messages));
  }
  const getPendingMessages=roleId=>db.prepare("SELECT json FROM messages WHERE role_id=? AND sender='user' AND status='pending' ORDER BY seq").all(roleId).map(row=>MessageStore.freeze(JSON.parse(row.json)));
  const getRoleMessage=(roleId,id)=>{
    if(!messageStore.normalized())return readRoleState(roleId).messages.find(m=>m.id===id);
    const row=db.prepare('SELECT json FROM messages WHERE role_id=? AND id=?').get(roleId,id);
    return row?MessageStore.freeze(JSON.parse(row.json)):undefined;
  };
  const getMessageRole=id=>db.prepare('SELECT role_id FROM messages WHERE id=?').get(id)?.role_id;
  const getMessageSourceStmt=db.prepare("SELECT role_id, CASE WHEN json_extract(json,'$.meta.recalledBy') IN ('user','assistant') THEN 'recalled' ELSE json_extract(json,'$.meta.kind') END kind, json_extract(json,'$.meta.forwardedFromRole') fwd FROM messages WHERE id=?");
  const getMessageSource=id=>getMessageSourceStmt.get(id);
  function getRecentRoleMessages(roleId,purpose,targetId){
    if(purpose==='reply-history'){
      // Never project this window into a model request. Read only delivered
      // text/transcripts, in database order, strictly before the current turn.
      if(!messageStore.normalized()){
        const rows=readRoleState(roleId).messages;
        return (targetId?rows.slice(0,Math.max(0,rows.findIndex(m=>m.id===targetId))):rows)
          .filter(m=>m.status==='sent'&&m.sender==='assistant'&&['text','voice'].includes(m.type)&&!require('./lib/engine/summary-history.cjs').isRecalled(m)).slice(-500);
      }
      return db.prepare(`SELECT id,role_id AS roleId,sender,status,type,
        CASE WHEN type='voice' THEN coalesce(nullif(json_extract(json,'$.meta.transcript'),''),json_extract(json,'$.content'))
          ELSE json_extract(json,'$.content') END AS content
        FROM messages WHERE role_id=? AND status='sent' AND sender='assistant' AND type IN ('text','voice')
          AND seq < (CASE WHEN ? IS NULL THEN 9223372036854775807 ELSE (SELECT seq FROM messages WHERE role_id=? AND id=?) END)
          AND coalesce(json_extract(json,'$.meta.kind'),'') NOT IN ('recalled','deleted','truncated')
          AND coalesce(json_extract(json,'$.meta.recalledBy'),'') NOT IN ('user','assistant')
        ORDER BY seq DESC LIMIT 500`).all(roleId,targetId||null,roleId,targetId||null).reverse();
    }
    // Public posts must be checked against actual private text, even when a
    // summary or turn limit has removed it from the model's chat context.
    if(purpose==='private-quotes'){
      if(!messageStore.normalized())return readRoleState(roleId).messages;
      return db.prepare(`SELECT json FROM messages WHERE role_id=? AND
        ((sender IN ('user','assistant') AND type IN ('text','voice')) OR json_extract(json,'$.meta.kind')='recalled'
          OR json_extract(json,'$.meta.recalledBy') IN ('user','assistant'))
        ORDER BY seq DESC LIMIT 500`).all(roleId).map(row=>JSON.parse(row.json));
    }
    if(!messageStore.normalized())return readRoleState(roleId).messages.slice(-30);
    return db.prepare('SELECT json FROM messages WHERE role_id=? ORDER BY seq DESC LIMIT 30').all(roleId).reverse().map(row=>MessageStore.freeze(JSON.parse(row.json)));
  }
  const getLastMessage=roleId=>{const row=db.prepare('SELECT json FROM messages WHERE role_id=? ORDER BY seq DESC LIMIT 1').get(roleId);return row?MessageStore.freeze(JSON.parse(row.json)):undefined;};
  const syncJournal=ClientSync.createJournal({revision:db.prepare("SELECT json_extract(json,'$.revision') AS revision FROM app WHERE id=1").get().revision,...options.clientSync});
  let clientSync,lastAppend;
  function includeMessageTail(sync){
    if(sync.mode!=='delta')return;
    const changes=sync.changes;
    if(!changes.upsertMessages.length||changes.upsertMessages.length>100)return;
    // Reuse the same proof for the sender's HTTP receipt or an SSE event.
    // Other deltas (edits, gap recovery) include a small tail only if safe.
    if(lastAppend?.revision===sync.revision&&lastAppend.fromRevision===sync.fromRevision&&!changes.deleteMessageIds.length){
      changes.appended=lastAppend.ids;
      return;
    }
    const roleId=changes.upsertMessages[0].roleId;
    if(changes.upsertMessages.some(row=>row.roleId!==roleId))return;
    try{
      const tail=clientSync.page({roleId,limit:8});
      if(tail.revision===sync.revision&&tail.epoch===sync.epoch&&Buffer.byteLength(JSON.stringify(tail))<=48000)changes.tail=tail;
    }catch{ /* Deleted conversations use the regular gap recovery path. */ }
  }
  function syncResponse(req,cursor){
    const sync=clientSync.view(cursor,{parts:req.headers['x-pipi-engine-parts']==='1'});
    if(req.headers['x-pipi-message-coverage']==='pages'){
      sync.messageCount=clientSync.messageCount(sync.revision);
      if(req.headers['x-pipi-inline-tail']==='1')includeMessageTail(sync);
      // Cached boots need the current, sanitized chat configuration before
      // replaying the outbox. Include it in that same authenticated delta.
      if(sync.mode==='delta'&&req.headers['x-pipi-chat-metadata']==='1'){
        sync.changes.replace.settings=S.publicState(readMeta()).settings;
      }
    }
    return sync;
  }
  const stateResponse=(req,state,extra={})=>req.headers['x-pipi-state-mode']==='delta'?{...extra,sync:syncResponse(req,req.headers['x-pipi-sync-cursor'])}:{...extra,state:S.publicState(typeof state==='function'?state():state)};
  const clients=new Set(),sseLastClosedAt=new Map();let runtime,stickerQueue;
  const devices=require('./lib/chat-devices.cjs').create(clients);
  const hasActiveSse=(hash,uiOnly=false)=>{for(const client of clients)if(client.hash===hash&&(!uiOnly||client.role!=='notify')&&!client.res.destroyed&&!client.res.writableEnded)return true;return false;};
  const lastSseClosedAt=hash=>sseLastClosedAt.get(hash)||0;
  // A console reset invalidates sessions outside this process, before the next heartbeat.
  function canSend(client){
    if(client.res.destroyed||client.res.writableEnded||!sessionExpiryStmt.get(client.hash,Date.now())){
      client.res.end();devices.remove(client);return false;
    }
    if((client.res.writableLength||0)>(client.role==='notify'?64*1024:2*1024*1024)){
      client.res.destroy();devices.remove(client);return false;
    }
    return true;
  }
  const generations=require('./lib/chat-generations.cjs').create({
    db,installationId,publish,getMessage:id=>messageStore.byId(id)
  });
  const webPush=require('./lib/web-push.cjs').create({
    db,getMeta,setMeta,getState:readMeta,
    sessionScope:androidSessionScope,incomingAfter:messageStore.incomingAfter,
    getMessage:id=>messageStore.byId(id),
    sessionValid:hash=>Boolean(sessionExpiryStmt.get(hash,Date.now())),
    hasActiveSse,lastSseClosedAt,localMode,
    activeDevices:()=>[...clients].filter(client=>client.role==='ui'&&client.userId===installationId&&canSend(client)),
    ...options.webPush,
  });
  const pushDispatcher=require('./lib/push-dispatcher.cjs').create({transports:{...options.pushTransports,fcm:require('./lib/android-fcm.cjs').create({
    credentialFile:process.env.PIPI_FCM_SERVICE_ACCOUNT_FILE,...options.fcm,getMeta,setMeta,getState:readMeta,
    getCursor:at=>{
      if(!messageStore.normalized())return require('./lib/android-notifications.cjs').view(read(),null,at).cursor;
      const ids=db.prepare("SELECT id FROM messages WHERE created_at=? AND status='sent' AND (sender='assistant' OR (sender='system' AND json_extract(json,'$.meta.kind')='pat' AND json_extract(json,'$.meta.author')=role_id))").all(at).map(r=>r.id);
      return Buffer.from(JSON.stringify({at,ids}),'utf8').toString('base64url');
    },
    incomingAfter:messageStore.incomingAfter,
    getMessage:id=>messageStore.byId(id),
    sessionValid:hash=>Boolean(sessionExpiryStmt.get(hash,Date.now())),
    sessionScope:androidSessionScope
  }),webPush}});
  const androidFcm=pushDispatcher.get('fcm');
  const providerUrls=options.providerUrlAllowlist&&new Set(options.providerUrlAllowlist);
  function checkProviderUrls(state){
    if(!providerUrls)return;
    for(const provider of Models.effectiveSources(state.settings.ai)){
      const url=provider.baseUrl;
      // Built-in presets without a credential cannot make provider requests.
      if(url&&(!provider.builtin||provider.key)&&!providerUrls.has(url))S.fail('本地演示仅允许连接当前本机模拟服务',422,'PROVIDER_LOCAL_ONLY');
    }
  }
  try{if(providerUrls)checkProviderUrls(readMeta());}catch(error){db.close();throw error;}
  // The chat model a background reply would use, in the same order as Models.resolveChat but without its network capacity lookup.
  function chatModel(state,role){
    const ai=Models.migrate(state),ids=ai.assign.chat?[...new Set([ai.assign.chat,...(ai.assign.chatFallbacks||[])])].filter(Boolean):[undefined];
    let last;
    for(const modelId of ids){
      try{return Models.resolve(state,'chat',{role,modelId});}
      catch(error){if(!['PROVIDER_UNCONFIGURED','PROVIDER_PROTOCOL_UNSUPPORTED'].includes(error.code))throw error;last=error;}
    }
    throw last;
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=fn();
      db.exec('COMMIT');
      return result;
    }
    catch(e){
      if(db.isTransaction)db.exec('ROLLBACK');
      throw e;
    }
  }
  function mutate(fn,{messages=true,historyImport=false}={}){
    const started=tick();
    if(probe)probe('mutate.start',0);
    let change,snapshot,committedStamp,beforeFields,appendKind,fromRevision;
    const result=require('./lib/engine/memory-store.cjs').withMutation(db,dataDir,()=>transaction(()=>{
      const stamp=storageStamp.get();
      const current=fresh(stamp)?{state:cachedState,fields:cachedFields,bytes:cachedMetaBytes}:readMetadataSnapshot();
      if(current.state!==cachedState)messageStore.invalidate();
      const before=isolated(current.state);
      beforeFields=current.fields;
      fromRevision=before.revision;
      const draftAt=tick();
      const draft=messageStore.draft(before,messages),state=withMessageIds(draft.state);
      usageStore.bind(state,true);
      note('mutate.draft',draftAt);
      note('mutate.prepare',started);
      Object.defineProperty(state,Symbol.for('pipi.messageCount'),{value:draft.count});
      let start=tick();
      S.limitBaseline(state,current.bytes);note('limit.baseline',start);
      Object.defineProperty(state,Symbol.for('pipi.limitBytes'),{value:()=>snapshot?.bytes??Buffer.byteLength(JSON.stringify(MessageStore.metadata(state)))});
      const scoped=messages===false?[]:draft.scoped;
      start=tick();const previous=Media.mediaSnapshot({...MessageStore.metadata(state),messages:scoped});note('media.snapshot',start);
      const count=probe&&messages!==false&&state.messages.length;
      start=tick();const value=fn(state);note('modify',start);
      if(probe&&messages!==false&&state.messages.length===count+1)appendKind=state.messages.at(-1).sender;
      change=messageStore.changes(draft);
      start=tick();Media.externalize(dataDir,{...MessageStore.metadata(state),messages:change.upsert.map(row=>row.message)},{previous});note('media.externalize',start);
      checkProviderUrls(state);
      change=messageStore.changes(draft);
      state.revision++;
      const persisted=isolated(state);
      snapshot={state:persisted,...encodeFields(persisted,beforeFields)};
      start=tick();S.limit(state);note('limit',start);
      const json='{'+[...snapshot.fields.values()].map(field=>field.entry).join(',')+'}';
      start=tick();messageStore.apply(change,json);phoneSync?.track?.(state,change);committedStamp=storageStamp.get();note('write',start);
      return {
        state,value
      };
    }));
    const cacheAt=tick();
    messageStore.accept(change);
    generations.reconcile(change);
    const current=normalizeState(structuredClone(snapshot.state));
    // The search index can flush on COMMIT. Keep the transaction's external version.
    committedStamp.local=storageStamp.get().local;
    cache({state:current,fields:snapshot.fields,bytes:encodeFields(current,snapshot.fields).bytes},committedStamp);
    note('mutate.cache',cacheAt);
    const fields=[...snapshot.fields].filter(([key,field])=>key!=='messages'&&key!=='revision'&&beforeFields.get(key)?.json!==field.json).map(([key])=>key);
    if(fields.includes('engine')){
      const parts=ClientSync.engineFields(beforeFields.get('engine')?.value,snapshot.state.engine);
      fields.splice(fields.indexOf('engine'),1,...parts);
    }
    lastAppend=!historyImport&&!change.reordered&&change.upsert.length<=100?
      {fromRevision,revision:result.state.revision,ids:change.upsert.filter(row=>!row.existing).map(row=>row.message.id)}:null;
    const live=[...clients].some(client=>client.updates);
    const previousCursor=live?syncJournal.describe(undefined,fromRevision).cursor:null;
    const journalAt=tick();syncJournal.commitChanges({fromRevision,revision:result.state.revision,upsert:change.upsert.map(row=>row.message.id),deleted:change.deleted,fields,reordered:change.reordered,removedFields:[...beforeFields.keys()].some(key=>!snapshot.fields.has(key))});note('journal.after',journalAt);
    let delta;
    if(previousCursor&&!historyImport&&!change.reordered&&change.upsert.length<=100){
      try{
        const description=syncJournal.describe(previousCursor,result.state.revision);
        if(description.mode==='delta'){
          const payload=clientSync.view(previousCursor,{parts:true});
          payload.messageCount=clientSync.messageCount(result.state.revision);
          // Only provable appends can extend a paged tail without fetching it.
          includeMessageTail(payload);
          const encoded=JSON.stringify({revision:result.state.revision,sync:payload});
          if(Buffer.byteLength(encoded)<=192*1024)delta='event: revision\ndata: '+encoded+'\n\n';
        }
      }catch(error){logger.warn('实时增量不可用，将按版本号补拉',error);}
    }
    publish('revision',{revision:result.state.revision},delta);
    if(!historyImport){
      pushDispatcher.publishChanges(result.state,change.upsert);
      if(change.upsert.length)phoneSync?.changed?.();
    }
    if(messages===false||change.sparse)Object.defineProperty(result.state,'messages',{enumerable:true,configurable:true,get:()=>messageStore.messages()});
    note('mutate.total',started,appendKind);
    return result;
  }
  const {migrateLegacy,diskSpace,prepareLargeLegacyBackup}=require('./lib/media-migration.cjs');
  const migrationKey='mediaMigration',retentionStartKey='mediaRetentionStartedAt';
  const readMigration=()=>JSON.parse(getMeta(migrationKey)||'null');
  const inlineMedia=db.prepare("SELECT instr(json,'data:image/') OR instr(json,'data:audio/') AS present FROM app WHERE id=1").get().present||messageStore.normalized()&&db.prepare("SELECT 1 FROM messages WHERE instr(json,'data:image/') OR instr(json,'data:audio/') LIMIT 1").get();
  const migrationState=inlineMedia?structuredClone(read()):parse(db.prepare("SELECT json_set(json,'$.messages',json('[]')) AS json FROM app WHERE id=1").get().json);
  const mediaMigration=migrateLegacy({
    dataDir,state:migrationState,previous:readMigration(),readSpace:options.mediaMigrationSpace,
    now:options.mediaMigrationClock,saveImage:Media.saveImage,saveAudio:Media.saveAudio,
    makeLargeBackup:state=>prepareLargeLegacyBackup(dataDir,backupPayload(state,true),VERSION),
    makeBackup(state){
      try{return buildLegacyBackup(state,true);}
      catch(error){
        if(error?.status===413)error.userMessage='旧格式升级备份超过大小限制，已保留原资料。';
        throw error;
      }
    },
    saveProgress:result=>setMeta(migrationKey,JSON.stringify(result)),
    complete(state,result,changed){
      transaction(()=>{
        if(changed){
          state.revision++;
          messageStore.replace(protectedState(state));
        }
        setMeta(migrationKey,JSON.stringify(result));
        if(!getMeta(retentionStartKey))setMeta(retentionStartKey,String(result.completedAt));
      });
    }
  });
  if(mediaMigration.status==='complete')messageStore.migrate(milliseconds=>probe?.('messages.migrate',milliseconds));
  // One atomic cutover. A rollback leaves the original rows and no
  // checkpoint. Retry imports a replacement, never increments a partial sum.
  if(!getMeta('usageLedgerV1'))transaction(()=>{
    const state=parse(storedJson());
    // Older repair tools may remove the marker alone. The committed daily
    // ledger and event index are already authoritative in that case.
    const migrated=state.engine?.usageDaily&&!state.engine.usageProcessed&&!state.engine.usage?.length&&
      db.prepare('SELECT 1 FROM usage_seen LIMIT 1').get();
    if(!migrated){
      usageStore.replace(state);
      db.prepare('UPDATE app SET json=? WHERE id=1').run(JSON.stringify(protectedState(state)));
    }
    setMeta('usageLedgerV1','1');
  });
  if(!getMeta('chatReceiptsV1'))transaction(()=>{
    if(!messageStore.normalized()){
      const put=db.prepare('INSERT OR IGNORE INTO chat_receipts(id,roleId,messageId) VALUES(?,?,?)');
      for(const m of read().messages)if(m.sender==='user'&&typeof m.clientRequestId==='string')put.run(m.clientRequestId,m.roleId,m.id);
    }else db.exec(`INSERT OR IGNORE INTO chat_receipts(id,roleId,messageId)
      SELECT json_extract(json,'$.clientRequestId'),role_id,id FROM messages
      WHERE sender='user' AND json_type(json,'$.clientRequestId')='text'`);
    setMeta('chatReceiptsV1','1');
  });
  clientSync=ClientSync.createReader({db,parse,state:S,journal:syncJournal});
  if(mediaMigration.status==='complete'){
    const migrated=messageStore.normalized()?readMeta():read();
    for(const favorite of migrated.favorites){
      if(favorite.messageId&&!favorite.roleId){
        const source=messageStore.byId(favorite.messageId);
        if(source)favorite.roleId=source.roleId;
      }
    }
    const migratedJson=JSON.stringify(protectedState(messageStore.normalized()?MessageStore.metadata(migrated):migrated));
    if(migratedJson!==storedJson())db.prepare('UPDATE app SET json=? WHERE id=1').run(migratedJson);
  }
  const Retention=require('./lib/media-retention.cjs'),mediaClock=options.mediaClock||Date.now;
  const mediaSpace=options.mediaDiskSpace||diskSpace;
  const cleanupKey='lastMediaCleanup';
  const lastCleanup=key=>JSON.parse(getMeta(key)||'null');
  const retentionStartedAt=()=>getMeta(retentionStartKey)===undefined?Infinity:Number(getMeta(retentionStartKey));
  let mediaTimer,storageOperation=null,storageUsage=null,usageAt=0,usageRevision=0,measuring=null;
  const invalidateStorageUsage=()=>{usageAt=-Infinity;usageRevision++;};
  const disk=()=>mediaSpace(dataDir);
  // Use the same free-space reserve as media writes. The warning is
  // advisory, while a new send always checks the current filesystem.
  let spaceCheckedAt=-Infinity,lowStorage=false;
  function chatStorageLow(writing=false){
    const now=Date.now();
    if(!writing&&now>=spaceCheckedAt&&now-spaceCheckedAt<30000)return lowStorage;
    let space;
    try{space=disk();}catch{return false;}
    spaceCheckedAt=now;
    lowStorage=space.available<space.reserve+256*1024*1024;
    if(writing&&space.available<=space.reserve)S.fail('存储空间不足，暂时无法保存新消息。请腾出空间后重试。',507,'DISK_SPACE');
    return lowStorage;
  }
  const memoryMedia=state=>require('./lib/engine/memory-store.cjs').exportBackup(dataDir,state);
  const mediaFile=ref=>{const name=Retention.storedFilename(ref);return name?Media.describeMediaFile(dataDir,name):null;};
  const mediaBytes=ref=>mediaFile(ref)?.size||0;
  function inspectImage(ref,checkBlack){
    const file=mediaFile(ref);
    if(!file)S.fail('图片原文件不可用，请重新上传',409,'MEDIA_UNAVAILABLE');
    return Media.imageInfo(file,{checkBlack});
  }
  function measureStorage(){
    if(measuring||(storageUsage&&mediaClock()-usageAt<30000))return;
    const revision=usageRevision;
    measuring=Retention.mediaUsage(dataDir).then(mediaBytes=>{
      if(closed||revision!==usageRevision)return;
      const space=disk(),textBytes=db.prepare(`SELECT length(CAST(json AS BLOB)) + CASE
        WHEN json_array_length(json,'$.messages') > 0 THEN 0
        ELSE (SELECT coalesce(sum(length(CAST(json AS BLOB))),0) + max(count(*)-1,0) FROM messages)
        END AS size FROM app WHERE id=1`).get().size;
      storageUsage={mediaBytes,textBytes,diskFreeBytes:space.available,diskTotalBytes:space.size};
      usageAt=mediaClock();
    }).catch(error=>logger.error('读取存储空间失败',error)).finally(()=>{measuring=null;});
  }
  function storageView(state=readMeta()){
    measureStorage();
    const {status,detail,startedAt,completedAt,beforeBytes,afterBytes,migratedCount,backupName}=readMigration()||{};
    return {
      retention:state.settings.mediaRetentionDays,usage:storageUsage,calculating:Boolean(measuring),
      lastCleanup:lastCleanup(cleanupKey),
      migration:{status,detail,startedAt,completedAt,beforeBytes,afterBytes,migratedCount,backupName}
    };
  }
  function scanOrphans(state,at){
    if(!reconciled||activeUploads||phoneSync?.transferring?.()||storageOperation==='restore')return {count:0,bytes:0};
    const staging=path.join(dataDir,'.streaming-backup');
    if(fs.existsSync(path.join(dataDir,'.phone-media.resume'))||
       fs.existsSync(staging)&&fs.readdirSync(staging).some(name=>name.startsWith('restore-')))return {count:0,bytes:0};
    const outbox=db.prepare("SELECT 1 FROM sqlite_master WHERE name='local_outbox'").get()
      ?db.prepare('SELECT json FROM local_outbox').all().map(row=>JSON.parse(row.json)):[];
    const removed=Retention.cleanOrphans(dataDir,messageStore.normalized()?Retention.mediaReferencesFromDb(db,state,memoryMedia(state),outbox):Retention.mediaReferences(state,memoryMedia(state),outbox),at);
    if(removed.count)invalidateStorageUsage();
    return removed;
  }
  function expireMedia(state,items,at){
    // Chat retention expires the attachments shown in the preview. Friend
    // albums and other references keep their own copies of the media.
    Retention.expire(state,items,at);
  }
  function recordCleanup(key,items,state,at){
    const affected=Retention.affected(items,mediaBytes),removed=scanOrphans(state,at);
    let previews={count:0,bytes:0};
    try{previews=engineRoutes.clearVoicePreviews(at-30*Retention.day);}
    catch(error){logger.warn('清理音色试听缓存失败',error.code);}
    setMeta(key,JSON.stringify({at,...affected,files:removed.count+previews.count,releasedBytes:removed.bytes+previews.bytes}));
    invalidateStorageUsage();
  }
  function requireMediaSpace(bytes){
    const enough=()=>{const space=disk();return space.available>=space.reserve+bytes;};
    if(enough())return;
    if(!storageOperation&&!db.isTransaction&&!closed){
      const at=mediaClock(),state=messageStore.normalized()?readMeta():read();
      scanOrphans(state,at);
      if(enough())return;
    }
    S.fail('空间不足，请前往设置里的存储空间查看并清理',507,'DISK_SPACE');
  }
  const removeSpaceCheck=Media.installSpaceCheck(dataDir,requireMediaSpace);
  db.exec('CREATE TABLE IF NOT EXISTS restore_results (operation TEXT PRIMARY KEY, directory TEXT UNIQUE, result TEXT NOT NULL)');
  let reconciled=false;
  if(mediaMigration.status==='complete'){
    try{Retention.reconcileStartup(db,dataDir,mediaClock());reconciled=true;}
    catch(error){logger.warn('两库对账未完成，保留媒体文件',error.message);}
  }
  const streamingBackup=require('./lib/streaming-backup.cjs').create({dataDir,version:VERSION,now:nowBackup,checkSpace:requireMediaSpace,
    // No restart can prove an uncommitted staging directory was abandoned.
    recoverStaging:name=>reconciled&&Boolean(db.prepare('SELECT 1 FROM restore_results WHERE directory=?').get(name)),
    committed:directory=>Boolean(db.prepare('SELECT 1 FROM restore_results WHERE directory=?').get(directory))});
  const transfers=new Set();
  function storageLock(kind){
    if(storageOperation)S.fail('资料正在备份或恢复，请稍后重试',409,'BUSY');
    const operation=kind==='restore'?'restore':Symbol(kind);storageOperation=operation;
    return ()=>{if(storageOperation===operation)storageOperation=null;};
  }
  function assertWritable(){
    if(closed)S.fail('服务器正在关闭，请稍后重试',503,'SERVER_CLOSING');
    if(storageOperation==='restore')S.fail('资料正在恢复，请稍后重试',409,'BUSY');
  }
  function restoreBusy(){
    return inFlight||activeUploads||runtime.active||runtime.backgroundBusy||runtime.typingState().length||Object.values(readMeta().stickerSemantics||{}).some(item=>['queued','analyzing'].includes(item.status));
  }
  async function transfer(req,res,operation,{idle=false}={}){
    const controller=new AbortController(),item={controller};transfers.add(item);
    const abort=message=>{if(!controller.signal.aborted)controller.abort(Object.assign(new Error(message),{status:408,code:'BACKUP_INTERRUPTED'}));};
    const canceled=()=>{if(!res.writableFinished)abort('备份传输已中断，请重试');},timeout=()=>abort('备份传输超过两分钟没有数据，请重试');
    const destroy=()=>{if(!req.readableEnded)req.destroy(controller.signal.reason);if(!res.destroyed)res.destroy(controller.signal.reason);};
    controller.signal.addEventListener('abort',destroy,{once:true});
    req.once('aborted',canceled);res.once('close',canceled);
    if(idle){req[requestDeadline]?.('streaming');req.socket.setTimeout(options.backupInactivityMs??120000,timeout);}
    item.done=(async()=>{
      try{return await operation(controller.signal);}
      catch(error){if(controller.signal.aborted)throw controller.signal.reason;throw error;}
      finally{req.off('aborted',canceled);res.off('close',canceled);controller.signal.removeEventListener('abort',destroy);if(idle){req.socket.off('timeout',timeout);req.socket.setTimeout(res.writableEnded?server.keepAliveTimeout:0);}transfers.delete(item);}
    })();
    return item.done;
  }

  function pruneMetadata(at=Date.now()){
    if(closed||storageOperation||db.isTransaction)return {changed:false,counts:{}};
    const pruner=require('./lib/state-pruner.cjs');
    if(!pruner.needsMetadataPrune(readMeta(),at))return {changed:false,counts:{}};
    return mutate(state=>pruner.pruneAppMetadata(state,at),{messages:false}).value;
  }
  function runHousekeeping(at=Date.now()){
    if(closed||storageOperation||db.isTransaction)return {prunedRequests:0,prunedSessions:0};
    let prunedRequests=0,prunedSessions=0;
    try{
      const overflow=overflowRequestStmt.get(requestsRetentionLimit);
      if(overflow)prunedRequests=Number(pruneRequestsStmt.run(overflow.rowid).changes||0);
      prunedSessions=Number(pruneSessionsStmt.run(at).changes||0);
      const currentEpoch=getMeta('chatEpoch');
      if(currentEpoch)db.prepare('DELETE FROM draft_receipts WHERE epoch<>?').run(currentEpoch);
      db.prepare("DELETE FROM chat_generations WHERE status<>'generating' AND rowid NOT IN (SELECT rowid FROM chat_generations WHERE status<>'generating' ORDER BY rowid DESC LIMIT 2000)").run();
      pushDispatcher.prune();
      db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();
      require('./lib/engine/memory-store.cjs').checkpointIfOpen(dataDir,'PASSIVE');
    }catch(error){logger.warn('定期资料库维护跳过：',error?.message||String(error));}
    return {prunedRequests,prunedSessions};
  }
  async function periodicMediaCleanup(){
    try{
      if(closed||storageOperation||await updateMaintenance()||closed||storageOperation)return;
      const meta=readMeta(),days=meta.settings.mediaRetentionDays,at=mediaClock();
      const needExpire=days!=='forever';
      const needDaily=at-(lastCleanup(cleanupKey)?.at||0)>=Retention.day;
      let items=[];
      if(needExpire){
        if(messageStore.normalized()){
          const iter=(function*(){for(const row of db.prepare('SELECT json FROM messages ORDER BY seq').iterate())yield JSON.parse(row.json);})();
          items=Retention.candidatesFromMessages(iter,{days,startedAt:retentionStartedAt(),now:at});
        }else{
          items=Retention.candidates(read(),{days,startedAt:retentionStartedAt(),now:at});
        }
      }
      const next=items.length?mutate(s=>expireMedia(s,items,at)).state:meta;
      if(items.length||needDaily){
        recordCleanup(cleanupKey,items,next,at);
        Media.cleanupAudioCache(dataDir);
        ModelImages.cleanupCache(dataDir,{now:at});
      }
      if(needDaily)pruneMetadata(at);
      runHousekeeping(at);
    }catch(error){logger.error('清理聊天媒体失败',error);}
    finally{if(!closed){mediaTimer=setTimeout(periodicMediaCleanup,3600000);mediaTimer.unref();}}
  }
  if(options.mediaTimers!==false){mediaTimer=setTimeout(periodicMediaCleanup,120000);mediaTimer.unref();}
  // An interrupted upstream call is recoverable rather than left permanently pending.
  // A failure here (for example a full data store) is logged and must not stop the service from starting.
  try{
    if(messageStore.normalized()){
      transaction(()=>{
        const raw=db.prepare('SELECT json FROM app WHERE id=1').get().json,state=parse(raw);
        // A chat may already be complete while an independent photo is still
        // running. Load its target to resume only the undelivered reply.
        const targets=Object.values(state.engine.data.execution?.runs||{}).filter(run=>run.targetId&&
          (run.status==='running'||run.momentJobs?.length||run.photoJobs?.some(photo=>photo.status==='pending'))).map(run=>run.targetId);
        for(const row of db.prepare("SELECT id FROM messages WHERE status='pending'").iterate())targets.push(row.id);
        const draft=messageStore.draft(state,{ids:targets});
        Object.defineProperty(state,Symbol.for('pipi.messageCount'),{value:draft.count});
        S.limitBaseline(state,Buffer.byteLength(raw));
        Jobs.recover(state);
        require('./lib/engine/execution.cjs').pruneHistory(state,Date.now(),getRoleMessage);
        for(const message of state.messages)if(message.status==='pending'){message.status='error';message.error='服务重启中断了请求，请重试';}
        const change=messageStore.changes(draft);
        if(change.upsert.length)state.revision++;
        const json=JSON.stringify(protectedState(MessageStore.metadata(state)));
        if(!change.upsert.length&&json===raw)return;
        Object.defineProperty(state,Symbol.for('pipi.limitBytes'),{value:()=>Buffer.byteLength(json)});
        S.limit(state);
        messageStore.apply(change,json);messageStore.invalidate();
        syncJournal.reset(state.revision);
      });
    }else{
      const state=readMeta(),execution=state.engine.data.execution,autonomy=state.engine.data.autonomy;
      const pending=db.prepare("SELECT 1 FROM json_each((SELECT json FROM app WHERE id=1),'$.messages') WHERE json_extract(value,'$.status')='pending' LIMIT 1").get();
      const running=state.engine.jobs.some(job=>job.status==='running')||Object.values(execution?.runs||{}).some(run=>run.status==='running'||run.momentJobs?.length||run.photoJobs?.some(photo=>photo.status==='pending'))||execution?.actions.some(action=>action.status==='running')||Object.values(autonomy?.attempts||{}).some(attempt=>attempt.status==='running')||Object.values(autonomy?.plans||{}).some(plan=>plan.entries.some(entry=>entry.status==='running'))||autonomy?.history.some(item=>item.status==='running');
      const prunable=require('./lib/engine/execution.cjs').pruneHistory(structuredClone(state),Date.now(),getRoleMessage);
      if(pending||running||prunable||require('./lib/engine/modules/life-moments.cjs').hasInterruptedPhoto(state))mutate(current=>{Jobs.recover(current);for(const message of current.messages)if(message.status==='pending'){message.status='error';message.error='服务重启中断了请求，请重试';}require('./lib/engine/execution.cjs').pruneHistory(current);});
    }
  }catch(error){logger.error('Unable to mark interrupted messages as failed during startup:',error?.stack||String(error));}
  const host=options.host||process.env.HOST||'127.0.0.1',port=options.port??Number(process.env.PORT||18766);
  const configuredHosts=String(options.allowedHosts??process.env.ALLOWED_HOSTS??'').split(',').map(name=>name.trim().toLowerCase()).filter(Boolean);
  const allowedHosts=new Set(['localhost','127.0.0.1','[::1]',host,...configuredHosts]);
  const limits=RequestLimits.create(),rate=limits.consume;
  let inFlight=0,backgroundInFlight=0,activeUploads=0,closed=false;
  runHousekeeping();
  function session(req,res){
    const cookie=String(req.headers.cookie||'');
    const match=cookie.match(/(?:^|;\s*)pipi_session=([a-f0-9]{64})(?:;|$)/);
    if(!match)return null;
    const hash=digest(match[1]);
    const at=Date.now(),row=db.prepare('SELECT * FROM sessions WHERE hash=? AND expires>?').get(hash,at);
    if(row&&res)renewSession(req,res,row,hash,match[1],at);
    return row?{
      ...row,hash
    }:null;
  }
  function renewSession(req,res,row,hash,token,at=Date.now()){
    if(!res.headersSent&&at-(row.expires-sessionLifetime)>=sessionRenewAfter){
      row.expires=at+sessionLifetime;
      db.prepare('UPDATE sessions SET expires=? WHERE hash=?').run(row.expires,hash);
      res.setHeader('Set-Cookie',`pipi_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${proxy.context(req).secure||process.env.COOKIE_SECURE==='1'?'; Secure':''}`);
      for(const client of clients)if(client.hash===hash)client.expires=row.expires;
    }
  }
  // Public HTML revalidates. Static asset responses set their own content-based caching policy.
  // Everything else (API responses, backups, the issuer page) carries private data and must never be cached.
  function cacheControl(pathname,method){
    if(method!=='GET'&&method!=='HEAD')return 'no-store';
    let decoded;
    try{decoded=decodeURIComponent(pathname);}catch{return 'no-store';}
    const file=decoded.endsWith('/')?decoded+'index.html':decoded;
    const ext=path.extname(file);
    if(ext&&ext!=='.html'&&ext!=='.webmanifest')return 'no-store';
    if(file!=='/index.html'&&file!=='/life-preview.html')return 'no-store';
    return 'public, max-age=0, must-revalidate';
  }
  function security(req,res){
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'"+(publicRelease?.scriptHashes.length?' '+publicRelease.scriptHashes.join(' '):'')+"; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control',cacheControl(String(req.url||'').split('?')[0],req.method));
    const raw=req.headers.host;
    if(typeof raw!=='string'||/[\s/@\\]/.test(raw))S.fail('无效 Host',400,'HOST');
    let u;
    try{
      u=new URL('http://'+raw);
    }
    catch{
      S.fail('无效 Host',400,'HOST');
    }
    const cleanHost=u.hostname.replace(/^\[|\]$/g,'');
    const ipAllowed=(host==='0.0.0.0'||host==='::')&&net.isIP(cleanHost)>0;
    if(u.pathname!=='/'||/[?#]/.test(raw))S.fail('无效 Host',400,'HOST');
    if(configuredHosts.length&&!allowedHosts.has(u.hostname)&&!ipAllowed)S.fail('Host 未在允许列表中',403,'HOST');
    if(req.headers.origin!==undefined){
      let origin;
      try{
        origin=new URL(req.headers.origin);
      }
      catch{
        S.fail('Origin 无效',403,'ORIGIN');
      }
      if(!['http:','https:'].includes(origin.protocol)||origin.host!==u.host||origin.pathname!=='/'||origin.search||origin.hash||origin.username||origin.password)S.fail('跨站请求已拒绝，请确认反向代理透传 Host 头',403,'ORIGIN');
    }
  }
  function json(res,status,value){
    if(res.destroyed||res.writableEnded)return;
    // A failure after streaming started cannot change the status; end the partial response instead of throwing again.
    if(res.headersSent){res.end();return;}
    if(/^\/api\/(?:status|setup|login|sync|state|restore|chat)(?:[/?]|$)/.test(res.req?.url||'')&&
       (value?.appSessionScope||!/^\/api\/(?:status|setup|login)(?:[/?]|$)/.test(res.req.url))&&status!==401){
      res.setHeader('X-Pipi-Chat-Epoch',getMeta('chatEpoch'));
      if(status<400&&chatStorageLow())res.setHeader('X-Pipi-Storage-Low','1');
    }
    const bytes=Buffer.from(JSON.stringify(value)),accepted=JsonResponse.negotiate(res.req?.headers['accept-encoding']);
    res.setHeader('Vary',JsonResponse.vary(res.getHeader('Vary')));
    const send=(payload,encoding)=>{
      if(res.destroyed||res.writableEnded)return;
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Content-Length':payload.length,...(encoding?{'Content-Encoding':encoding}:{})});
      res.end(payload);
    };
    if(bytes.length>1024&&accepted.encoding)return JsonResponse.compress(bytes,accepted.encoding).then(payload=>send(payload,accepted.encoding));
    if(!accepted.identityAllowed){res.writeHead(406,{'Content-Length':0});res.end();return;}
    return send(bytes);
  }
  function backupPayload(current,includeModelKeys,reader){
    const MemoryStore=require('./lib/engine/memory-store.cjs');
    const state=S.backupState(current);
    if(getMeta('usageLedgerV1'))usageStore.exportInto(state,reader);
    const payload={format:'pipi-phone',version:1,appVersion:VERSION,dataVersion:1,exportedAt:new Date().toISOString(),state,memory:MemoryStore.exportBackup(dataDir,current,reader)};
    if(includeModelKeys)payload.modelKeys=Models.backupKeys(current.settings.ai);
    return payload;
  }
  function buildLegacyBackup(current,includeModelKeys,{allowMissingMedia=false}={}){
    const payload=backupPayload(current,includeModelKeys);
    const remaining=MAX_BACKUP_BYTES-Buffer.byteLength(JSON.stringify({backup:payload,confirm:true}))-10;
    if(remaining<2)S.fail('备份资料超过大小限制',413);
    const missing=allowMissingMedia?[]:undefined;
    payload.media=Media.backupImages(dataDir,payload.state,remaining,undefined,missing,{skipCorrupt:allowMissingMedia});
    if(missing?.length)payload.unavailableMedia=missing;
    return payload;
  }
  async function withBackupSnapshot(includeKeys,send){
    // A separate WAL reader pins one revision across asynchronous compression and network writes.
    const reader=new DatabaseSync(path.join(dataDir,'pipi.sqlite'),{readOnly:true});
    try{
      require('./lib/engine/memory-store.cjs').attachBackup(reader,dataDir);
      reader.exec('PRAGMA cache_size=-4096; PRAGMA memory_backup.cache_size=-4096; BEGIN');
      reader.prepare('SELECT 1 FROM memory_backup.lm_memories LIMIT 1').get();
      const current=parse(reader.prepare('SELECT json FROM app WHERE id=1').get().json);
      const legacy=current.messages;
      current.messages=[];
      const version=reader.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value;
      const rows=version===MessageStore.VERSION?reader.prepare('SELECT json FROM messages ORDER BY seq'):null;
      function* messageRows(){
        if(rows){for(const row of rows.iterate())yield S.backupMessageJson(row.json);}
        else{for(const row of legacy)yield S.backupMessageJson(JSON.stringify(row));}
      }
      return await send(backupPayload(current,includeKeys,reader),messageRows);
    }finally{reader.close();}
  }
  async function downloadBackup(res,includeModelKeys=false){
    res.req?.[requestDeadline]?.('streaming');
    const unlock=storageLock('backup');
    try{return await withBackupSnapshot(includeModelKeys,async(payload,messageRows)=>{
      const refs=Media.backupReferences(payload.state);
      for(const json of messageRows()){
        // JSON escapes may encode a media URL in an older imported record.
        if(/\/api\/media\/|\\/i.test(json))for(const name of Media.backupReferences(JSON.parse(json)))refs.add(name);
      }
      const unavailable=[];
      payload.media=Media.backupImages(dataDir,payload.state,Number.MAX_SAFE_INTEGER,refs,unavailable,{skipCorrupt:true,stream:true});
      if(unavailable.length)payload.unavailableMedia=unavailable;
      const accepted=JsonResponse.negotiate(res.req.headers['accept-encoding']);
      res.setHeader('Vary',JsonResponse.vary(res.getHeader('Vary')));
      if(!accepted.encoding&&!accepted.identityAllowed){res.writeHead(406);res.end();return;}
      res.setHeader('Content-Disposition',`attachment; filename="pipi-backup-${payload.exportedAt.slice(0,10)}${unavailable.length?'-partial-'+unavailable.length:''}.json"`);
      res.writeHead(200,{'Content-Type':'application/json; charset=utf-8',...(accepted.encoding?{'Content-Encoding':accepted.encoding}:{})});
      const source=Readable.from(require('./lib/streaming-backup.cjs').jsonBytes(payload,messageRows));
      const compressor=accepted.encoding==='br'?zlib.createBrotliCompress({params:{[zlib.constants.BROTLI_PARAM_QUALITY]:3}}):accepted.encoding==='gzip'?zlib.createGzip({level:3}):null;
      try{await pipeline(...(compressor?[source,compressor,res]:[source,res]));recordBackup();}
      catch(error){if(error.code!=='ERR_STREAM_PREMATURE_CLOSE')throw error;}
    });}finally{unlock();}
  }
  async function rawBody(req,max=128*1024*1024){
    const ct=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
    if(ct&&!['application/json','text/csv','text/plain','application/octet-stream','application/vnd.ms-excel'].includes(ct))S.fail('不支持的上传文件格式',415);
    const n=Number(req.headers['content-length']||0);
    if(n>max)S.fail('上传文件过大（上限 128 MB）',413);
    let count=0;
    const chunks=[];
    for await(const chunk of req){
      count+=chunk.length;
      if(count>max)S.fail('上传文件过大（上限 128 MB）',413);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function body(req,max=20*1024*1024){
    if(!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))S.fail('需要 application/json 请求',415);
    const n=Number(req.headers['content-length']||0);
    if(n>max)S.fail('请求数据过大',413);
    let count=0;
    const chunks=[];
    for await(const chunk of req){
      count+=chunk.length;
      if(count>max)S.fail('请求数据过大',413);
      chunks.push(chunk);
    }
    let value;
    try{
      value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    catch{
      S.fail('JSON 格式无效');
    }
    if(!S.obj(value))S.fail('请求须为 JSON 对象');
    if(value.type==='worldbook.import'&&req.url.split('?')[0]==='/api/action')require('./lib/state/worldbooks.cjs').checkImportSize(count);
    return value;
  }
  async function beaconBody(req,max=64*1024){
    const ct=String(req.headers['content-type']||'').split(';')[0].trim().toLowerCase();
    if(ct&&ct!=='application/json'&&ct!=='text/plain')S.fail('需要 application/json 或 text/plain 请求',415);
    const n=Number(req.headers['content-length']||0);
    if(n>max)S.fail('请求数据过大',413);
    let count=0;
    const chunks=[];
    for await(const chunk of req){
      count+=chunk.length;
      if(count>max)S.fail('请求数据过大',413);
      chunks.push(chunk);
    }
    let value;
    try{value=JSON.parse(Buffer.concat(chunks).toString('utf8'));}
    catch{S.fail('JSON 格式无效');}
    if(!S.obj(value))S.fail('请求须为 JSON 对象');
    return value;
  }
  function authorizedBeacon(req,res){
    const auth=session(req);
    if(!auth)S.fail('请先登录',401,'AUTH_REQUIRED');
    if(!req.headers.origin)S.fail('写入请求必须携带同源 Origin',403,'ORIGIN');
    if(res)renewSession(req,res,auth,auth.hash,String(req.headers.cookie).match(/(?:^|;\s*)pipi_session=([a-f0-9]{64})(?:;|$)/)[1]);
    req[requestDeadline]?.('authenticated');
    return auth;
  }
  function authorized(req,mutating=false,res){
    const auth=session(req);
    if(!auth)S.fail('请先登录',401,'AUTH_REQUIRED');
    if(mutating){
      if(!req.headers.origin)S.fail('写入请求必须携带同源 Origin',403,'ORIGIN');
      if(!safeEqual(req.headers['x-csrf-token'],auth.csrf))S.fail('CSRF 校验失败，请刷新后重试',403,'CSRF');
    }
    if(res)renewSession(req,res,auth,auth.hash,String(req.headers.cookie).match(/(?:^|;\s*)pipi_session=([a-f0-9]{64})(?:;|$)/)[1]);
    req[requestDeadline]?.('authenticated');
    return auth;
  }
  async function passwordHash(password,salt){
    await acquireScryptSlot();
    try{
      return await Password.deriveHash(password,salt);
    }finally{releaseScryptSlot();}
  }
  function makeSession(req,res){
    const token=crypto.randomBytes(32).toString('hex'),csrf=crypto.randomBytes(24).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    db.prepare('INSERT INTO sessions(hash,csrf,expires) VALUES(?,?,?)').run(digest(token),csrf,Date.now()+sessionLifetime);
    res.setHeader('Set-Cookie',`pipi_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${proxy.context(req).secure||process.env.COOKIE_SECURE==='1'?'; Secure':''}`);
    return {csrfToken:csrf,appSessionScope:androidSessionScope(digest(token))};
  }
  function androidSessionScope(hash){return digest('pipi-android-cache-v1:'+hash);}
  function account(auth){
    const sessionCount=Number(db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE expires>?').get(Date.now()).count);
    return {sessionCount,otherSessionCount:sessionCount-(db.prepare('SELECT hash FROM sessions WHERE hash=? AND expires>?').get(auth.hash,Date.now())?1:0)};
  }
  function revokeOthers(auth){
    db.prepare('DELETE FROM sessions WHERE hash<>?').run(auth.hash);
    pushDispatcher.prune();
    for(const client of clients)if(client.hash!==auth.hash){client.res.end();devices.remove(client);}
  }
  function publish(event,data,delta){
    const frame=`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for(const client of [...clients]){
      if(!canSend(client)||client.userId!==installationId||client.role==='notify'&&event==='chat_snapshot')continue;
      try{client.res.write(client.updates&&delta||frame);}
      catch{try{client.res.destroy();}catch{}devices.remove(client);}
    }
  }
  function eventStream(req,res,auth,heartbeatValue=null,role=null,deviceId=null,updates=false){
    if(deviceId!==null&&!/^[a-zA-Z0-9_-]{1,100}$/.test(deviceId))S.fail('设备编号无效');
    if(heartbeatValue!==null&&(!/^\d+$/.test(heartbeatValue)||Number(heartbeatValue)<15||Number(heartbeatValue)>60))S.fail('实时心跳间隔应为15到60秒');
    req[requestDeadline]?.('streaming');
    const heartbeatMs=heartbeatValue===null?20000:Number(heartbeatValue)*1000;
    if(clients.size>=32)throw Object.assign(Error('实时连接过多，请关闭多余页面'),{status:429,code:'RATE_LIMIT',tier:'T3',retryAfter:30});
    req.socket?.setKeepAlive?.(true,30000);
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no','X-Pipi-Heartbeat-Seconds':String(heartbeatMs/1000)});
    const client={res,id:crypto.randomUUID(),hash:auth.hash,expires:auth.expires,role:role==='notify'?'notify':'ui',
      updates:updates&&role!=='notify',legacy:!deviceId,deviceId:deviceId||crypto.randomUUID(),userId:auth.user_id??installationId,
      nativeAndroid:/\bPipiPhoneAndroid\/1(?:\.|\b)/.test(req.headers['user-agent']||'')};
    devices.add(client);
    sseLastClosedAt.delete(auth.hash);
    const revision=clientSync.currentRevision(),{cursor}=syncJournal.describe(undefined,revision);
    res.write(`event: revision\ndata: ${JSON.stringify({revision,conn_id:client.id,cursor})}\n\n`);
    for(const value of runtime.typingState()){
      // The initial frame can race the foreground progress GET. Both must
      // carry the same baseline so a subsequent delta has a valid offset.
      const snapshot=value.run_id&&client.role==='ui'&&generations.resume(value.run_id,client.userId);
      res.write(`event: typing\ndata: ${JSON.stringify(snapshot?{...value,snapshot}:value)}\n\n`);
    }
    const heartbeat=setInterval(()=>{
      try{
        if(res.destroyed||res.writableEnded){res.end();return;}
        if((res.writableLength||0)>(client.role==='notify'?64*1024:2*1024*1024)){res.destroy();return;}
        const current=(db.prepare===defaultDbPrepare?sessionExpiryStmt:db.prepare('SELECT expires FROM sessions WHERE hash=? AND expires>?')).get(auth.hash,Date.now());
        if(!current){res.end();return;}
        client.expires=current.expires;
        res.write('event: ping\ndata: 1\n\n');
      }catch(error){logger.error('SSE heartbeat failed:',error?.stack||String(error));res.end();}
    },heartbeatMs);heartbeat.unref();
    res.on('close',()=>{
      clearInterval(heartbeat);devices.remove(client);
      if(!hasActiveSse(auth.hash)){
        sseLastClosedAt.set(auth.hash,Date.now());
        if(sseLastClosedAt.size>500)sseLastClosedAt.delete(sseLastClosedAt.keys().next().value);
      }
    });
  }
  const routeContext={
    phoneRead:(roleId,id)=>phoneSync?.read?.(roleId,id),
    phonePayment:payload=>phoneSync.handlePayment(payload),
    localMode,
    Readable,Retention,VERSION,account,androidFcm,androidSessionScope,androidUpdates,appearance,
    assertWritable,authorized,body,checkProviderUrls,cleanupKey,clients,dataDir,db,digest,usageStore,
    clearVoicePreviews:()=>engineRoutes.clearVoicePreviews(),invalidateStorageUsage,chatStorageLow,
    downloadBackup,eventStream,generations,expireMedia,getLastBackupAt,getMeta,getRoleMessage,getMessageRole,getMessageSource,inspectImage,
    installationId,json,limits,logger,makeSession,mediaBytes,mediaClock,messageStore,metadataActions,
    mutate,options,passwordHash,pipeline,providerUrls,proxy,publish,pushDispatcher,rate,rawBody,read,
    readChatContext,readMemoryContext,readMeta,recordBackup,recordCleanup,restoreBusy,retentionStartedAt,revokeOthers,
    safeEqual,session,setMeta,stateResponse,storageLock,storageView,streamingBackup,
    syncJournal,syncResponse,transaction,transfer,updates,waterdropPublicKey,moonPublicKey,presetMarketPublicKey,presetMarketUrl,webPush,withBackupSnapshot,
    get activeUploads(){return activeUploads;},
    set activeUploads(value){activeUploads=value;},
    get backgroundInFlight(){return backgroundInFlight;},
    set backgroundInFlight(value){backgroundInFlight=value;},
    get clientSync(){return clientSync;},
    get closed(){return closed;},
    get inFlight(){return inFlight;},
    set inFlight(value){inFlight=value;},
    get publicRelease(){return publicRelease;},
    get runtime(){return runtime;},
    get sourceUrl(){return sourceUrl;},
    get stickerQueue(){return stickerQueue;},
    get storageOperation(){return storageOperation;},
    set storageOperation(value){storageOperation=value;},
  };
  phoneSync=require('./lib/phone-sync.cjs').create(routeContext,{buildLegacyBackup,backupPayload,vault:phoneVault});
  const accountRoutes=require('./lib/routes/account.cjs').create(routeContext);
  const presetMarketRoutes=require('./lib/routes/preset-market.cjs').create(routeContext);
  const updatesRoutes=require('./lib/routes/updates.cjs').create(routeContext);
  const androidRoutes=require('./lib/routes/android.cjs').create(routeContext);
  const mediaRoutes=require('./lib/routes/media.cjs').create(routeContext);
  const backupRoutes=require('./lib/routes/backup.cjs').create(routeContext);
  const stateRoutes=require('./lib/routes/state.cjs').create(routeContext);
  const chatRoutes=require('./lib/routes/chat.cjs').create(routeContext);
  const engineRoutes=require('./lib/routes/engine.cjs').create(routeContext);
  const pushRoutes=require('./lib/routes/push.cjs').create(routeContext);
  const localOutbox=localMode&&localGateSecret&&require('./lib/local-outbox.cjs').create(routeContext);
  async function route(req,res){
    if(localMode&&localGateSecret){
      const gateHeader=safeEqual(req.headers['x-pipi-local-gate'],localGateSecret);
      const gateCookie=!gateHeader&&String(req.headers.cookie||'').split(';').some(part=>{
        const trimmed=part.trim();
        return trimmed.startsWith('pipi_local_gate=')&&safeEqual(trimmed.slice('pipi_local_gate='.length).trim(),localGateSecret);
      });
      if(!gateHeader&&!gateCookie){
        res.setHeader('Cache-Control','no-store');return json(res,403,{error:'本机访问凭证无效',code:'LOCAL_GATE'});
      }
    }
    security(req,res);
    const clientAddress=proxy.context(req).client;
    let u;
    try{
      u=new URL(req.url,'http://'+req.headers.host);
    }
    catch{
      S.fail('URL 无效');
    }
    const p=u.pathname;
    if(localMode&&localGateSecret&&req.method==='POST'){
      if(p.startsWith('/__local/')&&!safeEqual(req.headers['x-pipi-local-gate'],localGateSecret)){
        res.setHeader('Cache-Control','no-store');return json(res,403,{error:'本机访问凭证无效',code:'LOCAL_GATE'});
      }
      if(phoneVault&&p==='/__local/phone-status'){
        return json(res,200,phoneSync.status());
      }
      if(p==='/__local/checkpoint'){
        const nextWake=await runtime.nextLocalWake();
        return json(res,200,{main:db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get(),memory:require('./lib/engine/memory-store.cjs').checkpoint(dataDir),busy:runtime.roleBusyCount>0,nextAlarmAt:nextWake.at,exact:nextWake.exact});
      }
      if(p==='/__local/wake'){
        if(phoneVault)void phoneSync.sync();
        const waitMs=Math.max(0,Math.min(45000,Number(u.searchParams.get('waitMs'))||0));
        const woken=await runtime.wake({force:u.searchParams.get('force')==='1',waitMs});
        const nextWake=await runtime.nextLocalWake();
        return json(res,200,{ok:true,woken,at:Date.now(),busy:runtime.roleBusyCount>0,nextAlarmAt:nextWake.at,exact:nextWake.exact});
      }
      if(p==='/__local/trim'){
        try{db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get();}catch{}
        try{db.pragma('shrink_memory');}catch{}
        try{require('./lib/engine/memory-store.cjs').trim?.(dataDir);}catch{}
        try{require('./lib/engine/stickers.cjs').clearVectorCache?.();}catch{}
        return json(res,200,{ok:true,trimmed:true});
      }
      if(p==='/__local/shutdown'){
        res.setHeader('Connection','close');res.once('finish',()=>setImmediate(()=>app.close().catch(error=>logger.error('Local shutdown failed:',error))));
        return json(res,200,{stopping:true});
      }
    }
    if(!p.startsWith('/api/'))return staticFile(req,res,p,u.searchParams);
    if(req.method==='GET'&&p==='/api/android-shell-manifest')return androidRoutes.getAndroidShellManifest(res);
    if(req.method==='GET'&&p==='/api/status')return accountRoutes.getStatus(req,res);
    if(req.method==='POST'&&(p==='/api/setup'||p==='/api/login'))return accountRoutes.postSetup(req,res,clientAddress,p);
    if(req.method==='POST'&&p==='/api/push/visibility'){
      const beaconAuth=authorizedBeacon(req,res);
      require('./lib/local-mode-policy.cjs').assertRoute(localMode,'POST',p);
      rate('api:'+clientAddress,180,60000);
      const payload=await beaconBody(req,16*1024);
      if(!payload.hidden&&!payload.closed)devices.touch(beaconAuth.user_id??installationId,payload.deviceId,beaconAuth.hash);
      webPush.reportVisibility(beaconAuth.hash,payload.deviceId,payload.hidden,{tabId:payload.tabId,closed:payload.closed});
      res.writeHead(204);res.end();return;
    }
    const mutating=!['GET','HEAD'].includes(req.method),auth=authorized(req,mutating,res);
    // All sessions for the one account in this database share the same quotas.
    const userId=auth.user_id??installationId;
    if(mutating)devices.touch(userId,req.headers['x-pipi-device-id'],auth.hash);
    const tier=RequestLimits.tierFor(req.method,p,undefined,u.searchParams);
    // 0.16.3 fetches a separate sync envelope and message page after each
    // action. Do not count both against the newer inline-tail read budget.
    const separateSync=p==='/api/sync'&&req.method==='GET'&&req.headers['x-pipi-for-session']&&
      req.headers['x-pipi-message-coverage']==='pages'&&!req.headers['x-pipi-inline-tail'];
    if(separateSync)rate('paged-sync:'+userId,180,60000);
    else if(tier&&tier!=='T4')limits.consumeTier(userId,tier);
    // Delivery receipts gate outbox retries. These are not chat read markers.
    if(p==='/api/chat/receipts'&&mutating)rate('receipts:'+userId,180,60000);
    if(localOutbox&&req.method==='POST'&&p==='/api/chat/local-outbox'){
      const command=await body(req,64*1024*1024);
      authorized(req,true);assertWritable();
      return json(res,200,{result:localOutbox(auth,command)});
    }
    if(req.method==='GET'&&p==='/api/account')return accountRoutes.getAccount(res,auth);
    if(mutating&&p!=='/api/logout')assertWritable();
    if(req.method==='POST'&&(p==='/api/phone/chunk'||p==='/api/phone/snapshot'||p==='/api/phone/sync'))return phoneSync.remote(req,res,p,auth);
    if(phoneVault&&req.method==='POST'){
      if(p==='/api/logout')phoneSync.logout();
      if(p==='/api/restore'||p==='/api/restore/tar'||p==='/api/account/password')S.fail('请在独立单机模式恢复备份，账号密码请到服务器修改',409,'PHONE_PAIRED');
    }
    if(req.method==='GET'&&p==='/api/android-updates/latest')return androidRoutes.getAndroidUpdatesLatest(req,res,clientAddress);
    if(req.method==='GET'&&p.startsWith('/api/android-updates/apk/'))return androidRoutes.getAndroidUpdatesApk(req,res,clientAddress,p);
    if(req.method==='GET'&&p==='/api/updates/status')return updatesRoutes.getUpdatesStatus(res);
    if(req.method==='GET'&&p==='/api/updates/check')return updatesRoutes.getUpdatesCheck(res,clientAddress,u);
    if(req.method==='POST'&&p==='/api/updates/install')return updatesRoutes.postUpdatesInstall(req,res,clientAddress);
    if(mutating&&p!=='/api/logout'&&await updateMaintenance())S.fail('屁屁机正在更新，请稍后再试',503,'UPDATE_IN_PROGRESS');
    if(mutating&&p!=='/api/logout'&&storageOperation==='restore')S.fail('资料正在恢复，请稍后重试',409,'BUSY');
    if(req.method==='POST'&&['/api/android/fcm/register','/api/android/fcm/unregister'].includes(p))return androidRoutes.postAndroidFcmRegister(req,res,p,auth);
    if(req.method==='GET'&&p==='/api/appearance')return accountRoutes.getAppearance(res);
    if(req.method==='POST'&&p==='/api/appearance/moon')return accountRoutes.postAppearanceMoon(req,res);
    if(req.method==='POST'&&p==='/api/appearance/waterdrop')return accountRoutes.postAppearanceWaterdrop(req,res);
    if(req.method==='GET'&&p==='/api/preset-market')return presetMarketRoutes.getPresetMarket(req,res,u);
    if(req.method==='GET'&&p.startsWith('/api/preset-market/builtin/'))return presetMarketRoutes.getBuiltinPreset(res,p.slice('/api/preset-market/builtin/'.length));
    if(req.method==='POST'&&p==='/api/preset-market/builtin/import')return presetMarketRoutes.postBuiltinImport(req,res);
    if(req.method==='POST'&&p==='/api/preset-market/activate')return presetMarketRoutes.postPresetMarketActivate(req,res);
    if(req.method==='GET'&&p==='/api/backup/download')return backupRoutes.getBackupDownload(req,res,u,auth);
    if(req.method==='GET'&&p==='/api/restore/result')return backupRoutes.getRestoreResult(req,res,u,auth);
    if(req.method==='POST'&&(p==='/api/restore/tar'||p==='/api/restore')){
      rate('api:'+clientAddress,180,60000);
      return backupRoutes.postRestore(req,res,u,auth,p.endsWith('/tar'),Number.MAX_SAFE_INTEGER);
    }

    if(req.method==='GET'&&p==='/api/storage')return mediaRoutes.getStorage(res);
    if(req.method==='GET'&&p==='/api/android/notifications')return androidRoutes.getAndroidNotifications(res,u);
        if(req.method==='GET'&&p==='/api/android/fcm')return androidRoutes.getAndroidFcm(res,auth,u);
    if(req.method==='GET'&&p==='/api/push/vapid')return pushRoutes.getPushVapid(res,auth,u.searchParams.get('deviceId'));
    if(req.method==='GET'&&p==='/api/state')return stateRoutes.getState(res,u);
    if(req.method==='GET'&&p==='/api/sync')return stateRoutes.getSync(req,res,u,auth);
    if(req.method==='GET'&&p==='/api/messages/global-search')return chatRoutes.getMessagesGlobalSearch(res,u);
    if(req.method==='GET'&&['/api/messages','/api/messages/search','/api/messages/by-id','/api/messages/source','/api/messages/export'].includes(p))return chatRoutes.getMessages(res,u,p);
    const runRoute=/^\/api\/chat\/runs\/([\w-]{8,100})(\/cancel)?$/.exec(p);
    if(req.method==='GET'&&runRoute&&!runRoute[2])return json(res,200,generations.get(runRoute[1],userId));
    if(req.method==='GET'&&p==='/api/engine/chat-progress')return engineRoutes.getEngineChatProgress(res,u);
    if(req.method==='GET'&&p==='/api/engine/life')return engineRoutes.getEngineLife(res,u);
    if(req.method==='GET'&&['/api/engine/life/album','/api/engine/life/moments'].includes(p))return engineRoutes.getEngineLifeAlbum(res,u,p);
    if(req.method==='GET'&&(p==='/api/events'||p==='/api/sse'))return stateRoutes.getEvents(req,res,u,auth);
    if(req.method==='GET'&&p==='/api/sse/ping'){
      const id=u.searchParams.get('conn_id'),probe=u.searchParams.get('probe_id')||'';
      if(!/^[a-zA-Z0-9_-]{0,64}$/.test(probe))S.fail('探测编号无效');
      for(const client of clients){
        if(client.hash!==auth.hash||client.id!==id||!canSend(client))continue;
        devices.touch(userId,client.deviceId,auth.hash);
        client.res.write('event: pong\ndata: '+JSON.stringify({conn_id:id,probe_id:probe})+'\n\n');
        return json(res,200,{alive:true});
      }
      return json(res,200,{alive:false});
    }
    if(req.method==='GET'&&p==='/api/engine/usage')return engineRoutes.getEngineUsage(res,u);
    if(req.method==='GET'&&p==='/api/engine/schedule')return engineRoutes.getEngineSchedule(res,u);
    if(req.method==='GET'&&p==='/api/engine/config')return engineRoutes.getEngineConfig(res);
    const warehouse=p==='/api/engine/voice-warehouse';
    if(warehouse&&req.method==='GET')return engineRoutes.getVoiceWarehouse(res);
    const voiceRoute=/^\/api\/engine\/voice-warehouse\/([-\w]{1,100})$/.exec(p);
    if((warehouse&&req.method==='POST')||(voiceRoute&&['PATCH','DELETE'].includes(req.method))){
      const payload=req.method==='DELETE'?{}:await body(req,16*1024);
      authorized(req,true);assertWritable();
      rate('api:'+clientAddress,180,60000);
      return engineRoutes.writeVoiceWarehouse(res,req.method,payload,voiceRoute?.[1]);
    }
    if(req.method==='GET'&&p==='/api/engine/jobs')return engineRoutes.getEngineJobs(res,u);
    if(req.method==='GET'&&p==='/api/engine/jobs/overview')return engineRoutes.getEngineJobsOverview(res);
    if(['GET','HEAD'].includes(req.method)&&p.startsWith('/api/media/'))return mediaRoutes.getMedia(req,res,u,p,auth);
    if(req.method==='GET'&&p==='/api/engine/memory/state')return engineRoutes.getEngineMemoryState(res,u);
    if(req.method==='GET'&&p==='/api/engine/memory/export')return engineRoutes.getEngineMemoryExport(res,u);
    if(req.method==='GET'&&p==='/api/backup')return backupRoutes.getBackup(res);
    if(req.method==='POST'&&p==='/api/engine/memory/import')return engineRoutes.postEngineMemoryImport(req,res,clientAddress,u);
    if(req.method!=='POST')S.fail('接口不存在',404,'NOT_FOUND');
    if(p==='/api/media/upload'&&!String(req.headers['content-type']||'').toLowerCase().startsWith('application/json'))return mediaRoutes.uploadMediaUpload(req,res,()=>limits.consumeTier(userId,'T4'));
    if(p==='/api/chat/receipts'||p==='/api/chat/edit-retry'){
      const payload=await body(req,p.endsWith('receipts')?16384:128*1024);
      authorized(req,true);assertWritable();
      return p.endsWith('receipts')?chatRoutes.postReceipts(req,res,payload):chatRoutes.postEditRetry(req,res,clientAddress,payload);
    }
    const b=await body(req,(p==='/api/action'?64:32)*1024*1024);
    authorized(req,true);
    if(p!=='/api/logout')assertWritable();
    if(tier==='T4')limits.consumeTier(userId,tier);
    if(!tier){
      const actionTier=RequestLimits.tierFor(req.method,p,b.type);
      if(actionTier)limits.consumeTier(userId,actionTier);
      else rate('api:'+clientAddress,180,60000);
    }
    if(req.method==='POST'&&runRoute?.[2]){
      const run=generations.get(runRoute[1],userId);
      const cancelled=run.status==='generating'&&runtime.cancelGeneration(run.roleId,run.messageId);
      return json(res,200,stateResponse(req,read,{cancelled,run:generations.get(runRoute[1],userId)}));
    }
    const chatRequest=p==='/api/chat'||p==='/api/chat/send';
    const originalChatMedia=chatRequest?{image:b.image,audio:b.audio}:null;
    {
      const allowed=chatRequest?['thumb','modelImage']:p==='/api/chat/media/thumbnail'?['thumb']:[];
      const pending=[b];
      while(pending.length){
        const value=pending.pop();
        for(const [key,item] of Object.entries(value)){
          if(['thumb','modelImage'].includes(key)&&(value!==b||!allowed.includes(key)))S.fail('缩略图和模型副本只用于聊天图片');
          if(item&&typeof item==='object')pending.push(item);
        }
      }
    }
    Media.externalize(dataDir,b,{chatRequest,image:(value,field)=>S.image(value,false,field==='avatar'?'头像':field==='cover'?'朋友圈背景图':'')});
    switch(p){
      case '/api/account/password':return accountRoutes.postAccountPassword(req,res,clientAddress,auth,b);
      case '/api/account/sessions/revoke':
        return accountRoutes.postAccountSessionsRevoke(res,auth);
      case '/api/push/subscribe':return pushRoutes.postPushSubscribe(res,auth,b);
      case '/api/push/unsubscribe':return pushRoutes.postPushUnsubscribe(res,auth,b);
      case '/api/push/test':return pushRoutes.postPushTest(res,auth,b);
      case '/api/storage/retention':return mediaRoutes.postStorageRetention(req,res,auth,b);
      case '/api/backup/prepare':return backupRoutes.postBackupPrepare(req,res,auth,b);
      case '/api/backup':return backupRoutes.postBackup(res,b);
      case '/api/stickers/analyze':return mediaRoutes.postStickersAnalyze(req,res,b);
      case '/api/logout':return accountRoutes.postLogout(req,res,auth);
      case '/api/media/upload':return mediaRoutes.postMediaUpload(req,res,b);
      case '/api/action':return stateRoutes.postAction(req,res,b);
      case '/api/chat/media/thumbnail':return chatRoutes.postChatMediaThumbnail(req,res,b);
      case '/api/chat/send':
      case '/api/chat':return chatRoutes.postChat(req,res,clientAddress,b,originalChatMedia,auth,p==='/api/chat/send');
      case '/api/chat/retry':return chatRoutes.postChatRetry(req,res,clientAddress,b,auth);
      case '/api/moments/generate':return chatRoutes.postMomentsGenerate(req,res,clientAddress,b);
      case '/api/engine/worldbook/preview':return engineRoutes.postEngineWorldbookPreview(res,b);
      case '/api/engine/models':return engineRoutes.postEngineModels(req,res,b);
      case '/api/engine/models/card':return engineRoutes.postEngineModelsCard(req,res,b,clientAddress);
      case '/api/engine/models/assign':return engineRoutes.postEngineModelsAssign(req,res,b);
      case '/api/engine/models/station':return engineRoutes.postEngineModelsStation(req,res,clientAddress,b);
      case '/api/engine/models/source/delete':return engineRoutes.postEngineModelsSourceDelete(req,res,b);
      case '/api/engine/models/list':return engineRoutes.postEngineModelsList(res,clientAddress,b,req);
      case '/api/engine/models/metadata':return engineRoutes.postEngineModelsMetadata(res,b);
      case '/api/engine/models/test':return engineRoutes.postEngineModelsTest(res,clientAddress,b,req);
      case '/api/engine/modules':return engineRoutes.postEngineModules(req,res,b);
      case '/api/engine/voices':return engineRoutes.postEngineVoices(res,clientAddress,b);
      case '/api/engine/life':return engineRoutes.postEngineLife(res,clientAddress,b);
      case '/api/engine/schedule':return engineRoutes.postEngineSchedule(req,res,clientAddress,b);
      case '/api/engine/memory':return engineRoutes.postEngineMemory(req,res,b);
      case '/api/engine/memory/extract':return engineRoutes.postEngineMemoryExtract(req,res,clientAddress,b);
      case '/api/engine/timezone':return engineRoutes.postEngineTimezone(req,res,b);
      case '/api/engine/jobs/save':return engineRoutes.postEngineJobsSave(req,res,b);
      case '/api/engine/jobs/delete':return engineRoutes.postEngineJobsDelete(req,res,b);
      case '/api/engine/typing':return engineRoutes.postEngineTyping(res,b);
      case '/api/engine/chat-cancel':return engineRoutes.postEngineChatCancel(req,res,b);
      case '/api/providers/test':return engineRoutes.postProvidersTest(res,clientAddress,b);
      case '/api/providers/models':return engineRoutes.postProvidersModels(res,clientAddress,b);
      case '/api/ledger/recognize':return engineRoutes.postLedgerRecognize(res,clientAddress,b);
      case '/api/voice/transcribe':return chatRoutes.postVoiceTranscribe(req,res,clientAddress,b);
      case '/api/voice/heard':return chatRoutes.postVoiceHeard(res,b);
      case '/api/voice/speak':return chatRoutes.postVoiceSpeak(req,res,clientAddress,b);
      default:S.fail('接口不存在',404,'NOT_FOUND');
    }
  }
  function staticFile(req,res,pathname,searchParams){
    if(!['GET','HEAD'].includes(req.method))S.fail('页面不存在',404);
    let decoded;
    try{
      decoded=decodeURIComponent(pathname);
    }
    catch{
      S.fail('路径无效');
    }
    if(decoded.includes('\0')||decoded.includes('\\')||decoded.split('/').some(x=>x.startsWith('.')&&x!==''))S.fail('页面不存在',404);
    const file=decoded.endsWith('/')?decoded+'index.html':decoded;
    if(file==='/life-preview.html'&&!options.lifePreview)S.fail('独立验收页仅在隔离实例开放',404,'NOT_FOUND');
    const asset=publicRelease.files.get(file);
    if(!asset)S.fail('页面不存在',404);
    const types={
      '.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon','.webmanifest':'application/manifest+json','.woff2':'font/woff2'
    };
    // Only the generated, public license register is readable as JSON.
    const contentType=file==='/license-notices.json'?'application/json; charset=utf-8':types[path.extname(file)];
    if(!contentType)S.fail('文件类型不允许',404);
    const ext=path.extname(file),version=searchParams.get('v');
    if(file==='/index.html'&&publicRelease.bundled)res.setHeader('X-Pipi-Public-Shell',asset.version);
    const compressible=compressibleStatic.has(ext)||file==='/license-notices.json';
    const encoding=compressible&&asset.bytes.length>1024?JsonResponse.negotiate(req.headers['accept-encoding']).encoding:null;
    if(compressible)res.setHeader('Vary','Accept-Encoding');
    const representation=asset.encodings?.[encoding];
    const etag=`"${asset.version}${encoding?'-'+encoding:''}${representation?'-'+representation.version:''}"`;
    let cache='public, max-age=0, must-revalidate';
    if(ext!=='.html'&&version===asset.version)cache='public, max-age=31536000, immutable';
    else if(version===ICON_VERSION&&/^\/(?:icons\/ui|vendor\/native-icons)\/[^/]+\.svg$/.test(file))cache='public, max-age=604800, immutable';
    res.setHeader('Cache-Control',cache);
    res.setHeader('ETag',etag);
    if(req.headers['if-none-match']===etag){res.writeHead(304);res.end();return;}
    if(encoding)return compressedStatic(file,asset,encoding).then(payload=>{
      if(res.destroyed||res.writableEnded)return;
      res.writeHead(200,{'Content-Type':contentType,'Content-Length':payload.length,'Content-Encoding':encoding});
      res.end(req.method==='HEAD'?undefined:payload);
    });
    res.writeHead(200,{'Content-Type':contentType,'Content-Length':asset.bytes.length});
    res.end(req.method==='HEAD'?undefined:asset.bytes);
  }
  async function compressedStatic(file,asset,encoding){
    if(asset.encodings?.[encoding])return asset.encodings[encoding].bytes;
    const key=asset.version+'-'+encoding,cached=compressedFiles.get(key);
    if(cached){
      compressedFiles.delete(key);
      compressedFiles.set(key,cached);
      return cached;
    }
    if(compressionInFlight.has(key))return compressionInFlight.get(key);
    const pending=staticCompress(asset.bytes,encoding);
    compressionInFlight.set(key,pending);
    try{
      const payload=await pending;
      if((file==='/index.html'||file==='/app.js'||file==='/local-cache.js'||file.startsWith('/dist/'))&&payload.length<=1024*1024){
        compressedFiles.set(key,payload);
        compressedFileBytes+=payload.length;
        while(compressedFileBytes>1024*1024||compressedFiles.size>12){
          const oldest=compressedFiles.keys().next().value;
          compressedFileBytes-=compressedFiles.get(oldest).length;
          compressedFiles.delete(oldest);
        }
      }
      return payload;
    }finally{compressionInFlight.delete(key);}
  }
  const server=http.createServer((req,res)=>ProviderAddressContext.run({localMode,companion:Boolean(phoneVault)},()=>{
    let deadline;
    const clearDeadline=()=>clearTimeout(deadline);
    req[requestDeadline]=mode=>{clearDeadline();if(mode!=='streaming'&&!req.readableEnded&&!['GET','HEAD','OPTIONS'].includes(req.method)){deadline=setTimeout(()=>req.destroy(Object.assign(new Error('请求上传超时'),{status:408})),mode==='authenticated'?15*60*1000:60000);deadline.unref();}};
    req[requestDeadline]('anonymous');req.once('end',clearDeadline);req.once('close',clearDeadline);
    const requestId=crypto.randomUUID();res.setHeader('X-Request-Id',requestId);
    require('./lib/log.cjs').withRequest(requestId,()=>route(req,res).catch(e=>{
      if(res.destroyed&&(e?.name==='AbortError'||e?.code==='ABORT_ERR'))return;
      if(e?.tier)res.setHeader('X-Pipi-Rate-Tier',e.tier);
      if(e?.retryAfter)res.setHeader('Retry-After',String(e.retryAfter));
      // Expected failures carry a status; anything else is a server bug that must leave a trace in the log.
      if(e?.code==='MEMORY_MIGRATION_DEFERRED')return json(res,503,{error:e.message,code:e.code});
      if(e?.code==='MEMORY_DATABASE_UNSAFE'){
        logger.error('记忆库不可用',e);
        return json(res,503,{error:'记忆库暂时无法打开，请勿清除数据。请检查存储空间后重试。',code:e.code});
      }
      if(isDiskFull(e)){
        logger.error('服务器磁盘空间不足，写入失败');
        return json(res,507,{error:'服务器硬盘已满，请清理服务器空间后重试',code:'STORAGE_FULL'});
      }
      if(!e?.status)logger.error('Unexpected server error:',req.method,String(req.url||'').split('?')[0],e);
      if(['HOST','ORIGIN'].includes(e?.code)&&!String(req.url).startsWith('/api/')){
        res.writeHead(e.status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
        return res.end('<!doctype html><meta charset=utf-8><title>访问被拒绝</title><h1>访问被拒绝</h1><p>请核对服务器允许的域名，并确认反向代理透传 Host 头。</p>');
      }
      return json(res,e?.status||500,{
        ...(e?.code==='CHAT_MEDIA_MISSING'?{missingFields:e.missingFields}:{}),
        error:e?.status?e.message:'服务器处理失败',code:e?.code||'SERVER_ERROR',...(e?.retryAfter?{retryAfter:e.retryAfter}:{}),...(e?.keyRevisions?{keyRevisions:e.keyRevisions}:{}),...(e?.includeState&&!closed?{
          state:S.publicState(read())
        }:{})
      });
    }));
  }));
  // Large backups and memory imports can take minutes to upload; headersTimeout still limits slow request headers.
  server.requestTimeout=0;
  server.headersTimeout=70000;
  server.keepAliveTimeout=65000;
  runtime=ProviderAddressContext.run({localMode,companion:Boolean(phoneVault)},()=>Runtime.create({localMode,generations,companion:Boolean(phoneVault),getState:read,getMetadata:readMeta,getRevision,readChatContext,readRoleState,targetRows:messageStore.normalized()?messageStore.targetRows:null,readMemoryContext,getPendingMessages,getRoleMessage,getMessageRole,getMessageSource,getRecentRoleMessages,getLastMessage,getActiveChatRoles:at=>db.prepare("SELECT DISTINCT role_id FROM messages WHERE sender='user' AND status<>'demo' AND created_at>? AND created_at<=?").all(at-72*3600000,at).map(row=>row.role_id),getLastUserMessage:roleId=>db.prepare("SELECT id,created_at AS createdAt FROM messages WHERE role_id=? AND sender='user' ORDER BY seq DESC LIMIT 1").get(roleId)||null,mutate,publish,isInitialized:async()=>Boolean(getMeta('password'))&&(!phoneVault||phoneSync.active())&&storageOperation!=='restore'&&!await updateMaintenance()&&storageOperation!=='restore',externalBusy:()=>inFlight-backgroundInFlight,maxConcurrentChats:options.maxConcurrentChats,demoModel:options.demoModel,dataDir}));
  stickerQueue=ProviderAddressContext.run({localMode,companion:Boolean(phoneVault)},()=>Stickers.create({getState:readMeta,mutate:fn=>mutate(fn,{messages:false}),dataDir,onUsage:runtime.onUsage}));
  try{if(!phoneVault)ProviderAddressContext.run({localMode,companion:Boolean(phoneVault)},()=>stickerQueue.recover());}catch(error){logger.error('Unable to resume sticker analysis during startup:',error?.stack||String(error));}
  // The local demo may append its fixed samples through the ordinary write path.
  // This constructor callback is never exposed by production instances or HTTP.
  if(options.demoModel===true&&options.onDemoSamplesReady)options.onDemoSamplesReady((ids,build)=>{
    if(closed)S.fail('服务器正在关闭，请稍后重试',503,'SERVER_CLOSING');
    if(storageOperation)S.fail('资料正在备份或恢复，请稍后重试',409,'BUSY');
    if(restoreBusy())S.fail('后台任务进行中，请完成后再准备样本',409,'BUSY');
    if(ids.length!==9||new Set(ids).size!==9||ids.some(id=>typeof id!=='string'||!id.startsWith('demo046-')))throw new Error('演示样本编号无效');
    const role=readMeta().roles[0];if(!role)S.fail('请先添加一个演示角色');
    if(ids.some(id=>messageStore.byId(id)))return {roleName:role.remark||role.name,alreadyPrepared:true};
    return mutate(state=>{
      const current=S.role(state,role.id),roleName=current.remark||current.name;
      const rows=build(Object.freeze({roleId:current.id,roleName,profileName:state.profile.name}));
      if(rows.length!==ids.length||rows.some((row,index)=>row.id!==ids[index]||row.roleId!==current.id))throw new Error('演示样本内容无效');
      state.messages.push(...rows);return {roleName,alreadyPrepared:false};
    },{messages:{ids,append:true}}).value;
  });
  const app={
    server,db,dataDir,runHousekeeping,pruneMetadata,webPush,async listen(listenPort=port,listenHost=host){
      if(phoneVault)await phoneSync.start();
      publicRelease??=localMode?await AndroidAssets.localRelease(options.publicDir||path.join(__dirname,'phone')):await AndroidAssets.release(options.publicDir,{buildDir:options.assetBuildDir});
      return new Promise((resolve,reject)=>{
        server.once('error',reject);
        server.listen(listenPort,listenHost,()=>{
          server.removeListener('error',reject);
          resolve(server.address());
        });
      });
    },async close(){
      closed=true;
      engineRoutes.closeCatalog();
      await phoneSync.close?.();
      clearTimeout(mediaTimer);
      removeSpaceCheck();
      for(const item of transfers)item.controller.abort(Object.assign(new Error('服务器正在关闭'),{status:503}));
      await Promise.allSettled([...transfers].map(item=>item.done));
      await streamingBackup.close();
      await stickerQueue.close();
      for(const client of [...clients]){try{client.res.end();client.res.destroy();}catch{}devices.remove(client);}clients.clear();
      await runtime.close();
      await pushDispatcher.close();
      await androidUpdates.close();
      if(server.listening)await new Promise(resolve=>{
        let settled=false;
        const done=()=>{if(settled)return;settled=true;clearTimeout(forceTimer);resolve();};
        const forceTimer=setTimeout(()=>{server.closeAllConnections?.();done();},3000);
        forceTimer.unref();
        server.close(done);
        server.closeIdleConnections?.();
      });
      AI.destroyAgents();
      require('./lib/engine/memory-store.cjs').close(dataDir);
      await MediaThumbnails.close(dataDir);
      try{db.exec('PRAGMA wal_checkpoint(TRUNCATE)');}catch{}
      db.close();
      phoneVault?.close();
    }
  };
  return app;
}
module.exports={
  createApp
};
if(require.main===module){
  // A failed background task is logged; it must not take the whole service down.
  process.on('unhandledRejection',error=>logger.error('Unhandled background error:',error?.stack||String(error)));
  let app,closing=false,exitCode=0;
  function shutdown(code){
    exitCode=Math.max(exitCode,code);if(closing)return;closing=true;process.exitCode=exitCode;
    const deadline=setTimeout(()=>{logger.error('Shutdown timed out; exiting.');process.exit(1);},10000);deadline.unref();
    Promise.resolve().then(()=>app?.close()).catch(error=>{exitCode=1;logger.error('Unable to close Pipi Phone:',error?.stack||String(error));})
      .finally(()=>{clearTimeout(deadline);process.exit(exitCode);});
  }
  process.on('uncaughtException',error=>{logger.error('Fatal server error:',error?.stack||String(error));shutdown(1);});
  try{app=createApp();}
  catch(error){
    const corrupt=[11,26].includes(error.errcode&255)||/file is not a database|malformed/i.test(error.message);
    logger.error(corrupt?'资料库文件已损坏或不是有效的资料库（pipi.sqlite），请从备份恢复':'无法打开资料库，请检查数据目录权限与磁盘空间');
    process.exit(1);
  }
  app.listen().then(address=>logger.info(`Pipi Phone ${VERSION} listening on ${address.address}:${address.port}`)).catch(error=>{
    if(error?.code==='EADDRINUSE')logger.error(`Port ${error.port??''} is already in use by another program.`);
    else{logger.error('Unable to start Pipi Phone. Check port and data directory.');if(error)logger.error(String(error.message||error));}
    shutdown(1);
  });
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{
    shutdown(0);
  });
}
