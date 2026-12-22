// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
// Transfer completed chat as history. Only pending payments in the initial
// snapshot follow server settlement receipts. Later local payments stay local.
const crypto=require('node:crypto');
const S=require('./state.cjs');
const Media=require('./media-store.cjs');
const Attachments=require('./phone-media.cjs');
const Memory=require('./engine/memory-store.cjs');
const Models=require('./engine/models.cjs');
const Chunks=require('./phone-chunks.cjs');
const batch=24;
function mapSticker(state,m){
  for(const item of m.meta?.entries||[])mapSticker(state,item);
  const quote=m.meta?.quote;
  if(quote?.stickerId&&quote.image)mapSticker(state,{type:'image',roleId:m.roleId,content:quote.image,meta:quote});
  if(!m.meta?.stickerId)return;
  if(m.meta.stickerSemantic)m.meta.stickerSemantic=S.stickerSemantic(m.meta.stickerSemantic);
  const ref=m.type==='image'?m.content:m.meta.image;
  if(!ref)return;
  const hash=S.stickerImageKey(ref),role=state.roles.find(r=>r.id===m.roleId);
  const sticker=[...(state.stickers||[]),...(role?.stickers||[])].find(x=>S.stickerImageKey(x.image)===hash);
  m.meta.stickerId=sticker?.id||'sticker_'+hash;
}
const hex=/^[0-9a-f]{64}$/;
const uid=/^[a-zA-Z0-9_-]{8,100}$/;
const cursor=n=>Number.isSafeInteger(n)&&n>=0;
function invalid(){S.fail('聊天同步资料不匹配，原记录已保留',409,'PHONE_MISMATCH');}
function eligible(m){
  return m.type==='text'&&m.status==='sent'&&['user','assistant'].includes(m.sender)&&
    !m.meta?.image&&!m.meta?.expired&&!m.meta?.kind&&m.content?.trim()&&m.content.length<=100000&&uid.test(m.id);
}
function journal(db){
  // The original may be deleted locally before its peer's recall arrives.
  // Keep only the fields needed for the same sender, role and 2-minute checks.
  db.exec("CREATE TABLE IF NOT EXISTS phone_deleted(id TEXT PRIMARY KEY,role_id TEXT,sender TEXT,type TEXT,created_at INTEGER,recalled INTEGER DEFAULT 0);"+
    "CREATE TRIGGER IF NOT EXISTS phone_deleted_source AFTER DELETE ON messages WHEN old.status='sent' AND old.sender IN ('user','assistant') AND old.type IN ('text','image','voice') BEGIN "+
    "INSERT OR REPLACE INTO phone_deleted(id,role_id,sender,type,created_at) VALUES(old.id,old.role_id,old.sender,old.type,old.created_at); END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_reinsert AFTER INSERT ON messages BEGIN DELETE FROM phone_deleted WHERE id=new.id; END;");
  // A unique tombstone survives deletion and subsequent replay after a lost
  // response. The journal contains identifiers, never another copy of text.
  db.exec("CREATE TABLE IF NOT EXISTS phone_log(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,received INTEGER NOT NULL DEFAULT 0);"+
    "CREATE TRIGGER IF NOT EXISTS phone_append AFTER INSERT ON messages WHEN new.type='text' AND new.sender IN ('user','assistant') BEGIN "+
    "INSERT OR IGNORE INTO phone_log(id) VALUES (new.id); END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_recall AFTER UPDATE OF sender ON messages WHEN old.sender='user' AND old.type='text' AND new.sender='system' AND json_extract(new.json,'$.meta.kind')='recalled' BEGIN "+
    "DELETE FROM phone_log WHERE id=new.id; INSERT INTO phone_log(id) VALUES(new.id); END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_assistant_recall AFTER UPDATE OF sender ON messages WHEN old.sender='assistant' AND old.type IN ('text','image','voice') AND new.sender='system' AND json_extract(new.json,'$.meta.kind')='recalled' AND json_extract(new.json,'$.meta.author')=old.role_id BEGIN "+
    "DELETE FROM phone_log WHERE id=new.id; INSERT INTO phone_log(id) VALUES(new.id); END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_media_append AFTER INSERT ON messages WHEN new.type IN ('image','voice') AND new.sender IN ('user','assistant') BEGIN "+
    "INSERT OR IGNORE INTO phone_log(id) VALUES (new.id); END;"+
    // Keep the original journal row (including notification ownership). The colon
    // cannot occur in a wire message ID. A receipt gets its own ordered cursor.
    "CREATE TRIGGER IF NOT EXISTS phone_voice_heard AFTER UPDATE OF json ON messages "+
    "WHEN old.type='voice' AND new.type='voice' AND new.sender='assistant' AND new.status='sent' "+
    "AND json_extract(old.json,'$.meta.voiceUnread')=1 AND json_extract(new.json,'$.meta.voiceUnread') IS NOT 1 "+
    "AND json_extract(new.json,'$.meta.expired') IS NULL BEGIN "+
    "INSERT OR IGNORE INTO phone_log(id,received) VALUES('heard:'||new.id,-4); END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_voice_cleanup AFTER DELETE ON messages WHEN old.type='voice' BEGIN "+
    "DELETE FROM phone_log WHERE id='heard:'||old.id; END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_media_recall AFTER UPDATE OF sender ON messages WHEN old.sender='user' AND old.type IN ('image','voice') AND new.sender='system' AND json_extract(new.json,'$.meta.kind')='recalled' BEGIN "+
    "DELETE FROM phone_log WHERE id=new.id; INSERT INTO phone_log(id) VALUES(new.id); END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_error AFTER UPDATE OF status ON messages WHEN new.status='error' AND old.status='pending' BEGIN "+
    "DELETE FROM phone_log WHERE id=new.id AND received=0; END;"+
    "CREATE TRIGGER IF NOT EXISTS phone_retry AFTER UPDATE OF status ON messages WHEN new.status='pending' AND old.status='error' BEGIN "+
    "INSERT OR IGNORE INTO phone_log(id) VALUES (new.id); END;");
}
function end(db){return db.prepare('SELECT coalesce(max(seq),0) AS last FROM phone_log').get().last;}
function page(s,after,shared,mediaFrom=null,mediaRecall=false,fallback=false,chunked=false){
  const {db}=s;
  const rows=db.prepare(`SELECT l.seq,l.received,m.json FROM phone_log l
    LEFT JOIN messages m ON m.id=CASE WHEN l.received=-4 THEN substr(l.id,7) ELSE l.id END
    WHERE l.seq>? AND l.received IN (0,-2,-4) ORDER BY l.seq LIMIT ?`).all(after,batch+1);
  const messages=[],voiceHeard=[];
  let next=after,unavailable=0;
  const result=more=>({messages,next,more,...(voiceHeard.length?{voiceHeard}:{}),...(unavailable?{unavailable}:{})});
  for(const row of rows.slice(0,batch)){
    const m=row.json&&JSON.parse(row.json);
    if(!m||shared&&!shared.has(m.roleId)){next=row.seq;continue;}
    const media=mediaFrom!==null&&row.seq>mediaFrom;
    if(row.received===-4){
      if(media&&m.type==='voice'&&m.sender==='assistant'&&uid.test(m.id)&&!m.meta?.expired&&m.meta?.voiceUnread!==true){
        voiceHeard.push({id:m.id,roleId:m.roleId});
      }
      next=row.seq;continue;
    }
    if(!media&&Attachments.supported(m)){next=row.seq;continue;}
    if(m.status==='pending')return result(false);
    if(m.meta?.kind==='recalled'&&uid.test(m.id)){
      const recalledType=m.meta.recalledType,byRole=m.meta.author===m.roleId;
      if(byRole&&!mediaRecall){next=row.seq;continue;}
      if(recalledType==='text'||mediaRecall&&['image','voice'].includes(recalledType)){
        messages.push({id:m.id,roleId:m.roleId,recalledAt:m.meta.recalledAt,...(byRole?{recalledBy:'assistant'}:{}),...(recalledType==='text'?{}:{recalledType})});
      }
    }else if(eligible(m)||media&&Attachments.supported(m)&&m.status==='sent'&&!m.meta?.kind&&['user','assistant'].includes(m.sender)&&uid.test(m.id)){
      const {id,roleId,sender,createdAt}=m;
      const wire={id,roleId,sender,createdAt,content:m.type==='image'?'':m.content};
      if(hex.test(m.meta?.copySource))wire.copySource=m.meta.copySource;
      if(sender==='user'&&m.meta?.forwardedFromRole&&m.meta.forwardedFromRole!==roleId)wire.forwardedFromRole=true;
      const quote=m.meta?.quote;
      if(quote?.messageId&&!quote.unavailable&&uid.test(quote.messageId))wire.quoteId=quote.messageId;
      if(Attachments.supported(m)){
        if(messages.length)return result(true);
        const {attachment,reason}=Attachments.encode(s.dataDir,m,chunked);
        if(reason){
          unavailable++;
          if(!fallback){next=row.seq;continue;}
          wire.mediaStub=Attachments.stub(m,reason);
        }else wire.attachment=attachment;
        messages.push(wire);next=row.seq;
        return result(row.seq!==rows.at(-1).seq);
      }
      messages.push(wire);
    }
    next=row.seq;
  }
  return result(rows.length>batch);
}
// On a phone the journal records 0 for outgoing, -1 for history, -3 for
// silent unread, -4 for a voice receipt and a timestamp for a newly delivered notification.
// On the server -2 is phone-generated history. Relay it to other clients,
// but don't let it displace a real server unread in the merged timeline.
function serverIncomingAfter(s,roleId,id,limit){
  return s.db.prepare(`SELECT count(*) AS n FROM (
    SELECT 1 FROM messages m WHERE m.role_id=? AND m.seq>(SELECT seq FROM messages WHERE role_id=? AND id=?)
    AND m.status='sent' AND (m.sender='assistant' OR (m.sender='system' AND json_extract(m.json,'$.meta.kind')='pat'
      AND json_extract(m.json,'$.meta.author')=m.role_id))
    AND NOT EXISTS(SELECT 1 FROM phone_log l WHERE l.id=m.id AND l.received=-2) LIMIT ?)`).get(roleId,roleId,id,limit).n;
}
function recordBoundary(db,roleId,through){
  if(through===null)return;
  const anchor=through===undefined?db.prepare('SELECT max(seq) AS seq FROM messages WHERE role_id=?').get(roleId):
    db.prepare('SELECT seq FROM messages WHERE role_id=? AND id=?').get(roleId,through);
  if(anchor?.seq)db.prepare('INSERT INTO phone_boundaries(role_id,seq) VALUES(?,?) ON CONFLICT(role_id) DO UPDATE SET seq=max(seq,excluded.seq)').run(roleId,anchor.seq);
}
function confirmedReads(s,items,allowed){
  if(!Array.isArray(items)||items.length>batch)invalid();
  const read=s.db.prepare(`SELECT 1 FROM messages m JOIN phone_boundaries b ON b.role_id=m.role_id
    LEFT JOIN phone_log l ON l.id=m.id WHERE m.id=? AND m.role_id=? AND m.seq<=b.seq AND m.sender='assistant'
    AND m.status='sent' AND coalesce(l.received,0)<>-2`);
  const friends=s.readMeta().roles;
  return items.flatMap(item=>{
    if(typeof item?.id!=='string'||!uid.test(item.id)||typeof item.roleId!=='string'||!allowed?.has(item.roleId))invalid();
    const role=friends.find(r=>r.id===item.roleId);
    return role&&!role.deleted&&!role.permissions?.blocked&&!role.manualUnread&&read.get(item.id,role.id)?[{roleId:role.id,id:item.id}]:[];
  });
}
function sharedMarkers(s,roles){
  const state=s.readMeta(),markers=state.engine.data.memory?.forgetMarkers;
  const out=[];
  for(const role of state.roles){
    if(role.deleted||role.permissions?.blocked||!roles?.has(role.id))continue;
    // Older installations only kept hashes plus a recoverable card.
    // Plain deletion digests must never turn into peer forget requests.
    if(state.engine.data.memory?.forgottenHashes?.[role.id]){
      for(const card of Memory.listCards(s.dataDir,state,role.id,{status:'forgotten',limit:null})){
        const key=Memory.factHash(card.content);
        if(!markers?.[role.id]?.[key]&&state.engine.data.memory.forgottenHashes[role.id][key])
          out.push({roleId:role.id,content:card.content,active:true,version:1});
      }
    }
    for(const marker of Object.values(markers?.[role.id]||{}))
      out.push({roleId:role.id,content:marker.content,term:marker.term,active:marker.active,version:marker.version});
  }
  return out;
}
// Voice receipts apply to one message only. They never advance conversation.read,
// change an existing notification's ownership, or recreate missing messages.
function heardChanges(s,items=[],allowed){
  if(!Array.isArray(items)||items.length>batch)invalid();
  const ids=new Set();
  for(const item of items){
    if(typeof item?.id!=='string'||!uid.test(item.id)||typeof item.roleId!=='string'||!allowed?.has(item.roleId))invalid();
    const m=s.messageStore.byId(item.id);
    if(m?.roleId===item.roleId&&m.type==='voice'&&m.sender==='assistant'&&m.status==='sent'&&
      m.meta?.voiceUnread===true&&!m.meta.expired)ids.add(m.id);
  }
  return ids;
}
function merge(s,rows,finish,readThrough=[],media=false,mediaRecall=false,fallback=false,confirmed=[],markers=[],heard=new Set()){
  let skipped=0;
  if(!Array.isArray(rows)||rows.length>batch)invalid();
  const quoted=new Map();
  const known=s.db.prepare('SELECT 1 FROM phone_log WHERE id=?');
  const roles=new Set(s.readMeta().roles.filter(r=>!r.deleted&&!r.permissions?.blocked).map(r=>r.id));
  if(!Array.isArray(markers))invalid();
  const existing=s.readMeta().engine.data.memory?.forgetMarkers;
  const updates=markers.filter(m=>{
    if(!m||typeof m.roleId!=='string'||typeof m.content!=='string'||!m.content.trim()||m.content.length>12000||
      m.term!==undefined&&(typeof m.term!=='string'||m.term.length>12000)||!Number.isSafeInteger(m.version)||m.version<1||typeof m.active!=='boolean')invalid();
    return roles.has(m.roleId)&&Memory.newerMarker(existing?.[m.roleId]?.[Memory.factHash(m.content)],m);
  });
  const seen=new Set(),incoming=[],recalls=new Map(),deleted=new Set(),absent=[],delivered=new Map(),receipts=new Map();
  if(!Array.isArray(readThrough)||readThrough.length>batch)invalid();
  if(readThrough.length){
    const friends=s.readMeta().roles;
    for(const receipt of readThrough){
      if(!receipt||typeof receipt.id!=='string'||!uid.test(receipt.id)||typeof receipt.roleId!=='string')invalid();
      const role=friends.find(r=>r.id===receipt.roleId),message=s.messageStore.byId(receipt.id);
      if(!role?.unread||role.manualUnread||message?.roleId!==role.id||message.sender!=='assistant')continue;
      if(s.db.prepare('SELECT 1 FROM phone_log WHERE id=? AND received=-2').get(receipt.id))continue;
      const left=serverIncomingAfter(s,role.id,receipt.id,role.unread);
      if(left<(receipts.get(role.id)?.left??role.unread))receipts.set(role.id,{left,id:receipt.id});
    }
  }
  for(const item of rows){
    if(!item||typeof item.id!=='string'||!uid.test(item.id)||seen.has(item.id)||typeof item.roleId!=='string'||
       item.roleId.length>100)invalid();
    seen.add(item.id);
    if(item.mediaStub!==undefined&&(!fallback||!media||rows.length!==1||item.attachment!==undefined||item.recalledAt!==undefined))invalid();
    if(item.attachment!==undefined&&(!media||rows.length!==1||item.recalledAt!==undefined))invalid();
    // A recall can arrive well after its two-minute window. Verify the time
    // of the original operation; never transmit or restore its editable text.
    if(item.recalledAt!==undefined){
      if(!cursor(item.recalledAt)||item.content!==undefined)invalid();
      const live=s.messageStore.byId(item.id);
      const original=live||s.db.prepare("SELECT role_id roleId,sender,type,created_at createdAt,'sent' status FROM phone_deleted WHERE id=?").get(item.id);
      if(!original){if(!known.get(item.id))absent.push(item.id);continue;}
      if(original.roleId!==item.roleId)invalid();
      if(original.meta?.kind==='recalled')continue;
      const recalledType=item.recalledType??'text';
      if(recalledType!=='text'&&(!mediaRecall||!['image','voice'].includes(recalledType)))invalid();
      const sender=mediaRecall&&item.recalledBy==='assistant'?'assistant':'user';
      if(original.sender!==sender||original.type!==recalledType||original.status!=='sent'||
         Math.abs(item.recalledAt-original.createdAt)>120000)invalid();
      if(!live)deleted.add(item.id);
      recalls.set(item.id,item.recalledAt);continue;
    }
    if(!['user','assistant'].includes(item.sender)||!cursor(item.createdAt)||item.createdAt>8640000000000000||
       typeof item.content!=='string'||(!item.content.trim()&&item.attachment===undefined&&item.mediaStub===undefined)||item.content.length>100000)invalid();
    const {id,roleId,sender,createdAt,content}=item;
    if(known.get(id)||s.messageStore.byId(id))continue;
    if(!roles.has(roleId)){skipped++;continue;}
    if(s.localMode&&sender==='assistant'&&item.unread===true)delivered.set(id,item.silent===true);
    const forwarded=sender==='user'&&item.forwardedFromRole===true;
    const message={id,roleId,sender,createdAt,content,type:'text',status:'sent',...(forwarded?{meta:{forwardedFromRole:true}}:{})};
    if(item.mediaStub!==undefined)Attachments.decodeStub(message,item.mediaStub,invalid);
    if(item.attachment!==undefined)Attachments.decode(message,item.attachment,invalid);
    if(item.copySource!==undefined){
      if(typeof item.copySource!=='string'||!hex.test(item.copySource))invalid();
      message.meta={...message.meta,copySource:item.copySource};
    }
    if(item.quoteId&&typeof item.quoteId==='string'&&uid.test(item.quoteId)&&id!==item.quoteId)quoted.set(id,item.quoteId);
    incoming.push(message);
  }
  const remember=()=>{
    for(const id of absent)s.db.prepare('INSERT OR IGNORE INTO phone_log(id,received) VALUES(?,1)').run(id);
    finish?.(skipped);
  };
  if(!heard.size&&!updates.length&&!incoming.length&&!recalls.size&&!receipts.size&&!confirmed.length){if(finish||absent.length)s.transaction(remember);return skipped;}
  s.mutate(state=>{
    if(heard.size)for(const m of state.messages){
      if(!heard.has(m.id)||!roles.has(m.roleId))continue;
      // A downloaded receipt should not echo back. The server journals uploads
      // normally so another paired phone can also receive the same change.
      if(s.localMode)s.db.prepare("INSERT OR IGNORE INTO phone_log(id,received) VALUES(?,1)").run('heard:'+m.id);
      delete m.meta.voiceUnread;
    }
    for(const {roleId,content,active,version,term} of updates)Memory.mergeMarker(s.dataDir,state,roleId,{content,active,version,...(term?{term}:{})});
    for(const [id,{left,id:anchor}] of receipts){
      S.role(state,id).unread=left;recordBoundary(s.db,id,anchor);
    }
    if(s.localMode){
      const remove=s.db.prepare('DELETE FROM phone_unread WHERE id=? AND role_id=? AND remote=1');
      for(const item of [...confirmed,...[...recalls.keys()].map(id=>s.messageStore.byId(id))]){
        if(!item)continue;
        if(remove.run(item.id,item.roleId).changes){
          const role=S.role(state,item.roleId);
          if(!role.manualUnread)role.unread=Math.max(0,role.unread-1);
        }
      }
    }
    if(recalls.size){
      for(const id of deleted){
        S.redactCopies(state,{id});
        s.db.prepare('UPDATE phone_deleted SET recalled=1 WHERE id=?').run(id);
      }
      for(const m of state.messages){
        if(recalls.has(m.id)){
          S.redactCopies(state,m);
          const author=m.sender==='assistant'?S.role(state,m.roleId):null;
          const content=author?'“'+(author.remark||author.name)+'”撤回了一条消息':'你撤回了一条消息';
          Object.assign(m,{sender:'system',type:'text',content,meta:{kind:'recalled',...(author?{author:m.roleId}:{}),recalledType:m.type,recalledAt:recalls.get(m.id)}});
          delete m.error;require('./engine/summary-history.cjs').invalidateOnRecall(state,m);
        }else if(recalls.has(m.meta?.quote?.messageId)){
          m.meta.quote={sender:m.meta.quote.sender,type:'text',content:'',unavailable:'recalled'};
        }
      }
      for(const favorite of state.favorites)if(recalls.has(favorite.messageId))delete favorite.messageId;
      require('./engine/tool-history.cjs').remove(state,[...recalls.keys()]);
    }
    // A copy may be in the same page as its recall, or arrive later from
    // an offline peer. Never match unrelated messages by their text.
    if(incoming.some(m=>m.meta?.copySource)){
      const tags=new Set([...recalls.keys(),...absent].map(S.copyTag));
      for(const row of s.db.prepare('SELECT id FROM phone_deleted WHERE recalled=1').iterate())tags.add(S.copyTag(row.id));
      for(const row of s.db.prepare("SELECT id FROM messages WHERE sender='system' AND json_extract(json,'$.meta.kind')='recalled'").iterate())
        tags.add(S.copyTag(row.id));
      for(const m of incoming)if(tags.has(m.meta?.copySource)){
        m.type='text';m.content='[消息已撤回]';delete m.meta;quoted.delete(m.id);
      }
    }
    for(const message of incoming){
      const role=S.role(state,message.roleId);
      mapSticker(state,message);
      // Rebuild from a local, same-chat original only. Never relay a private
      // quote snapshot, especially one whose original is absent or recalled.
      const source=quoted.get(message.id);
      if(source){
        const target=state.messages.find(m=>m.id===source)||s.messageStore.byId(source);
        if(target&&target.roleId===role.id&&!recalls.has(source)&&!target.meta?.kind&&
          (eligible(target)||media&&Attachments.supported(target))){
          const quote=S.quote({roles:[role],profile:state.profile,messages:[target]},role.id,source);
          // A removed or expired thumbnail must not poison every later page.
          for(const k of ['thumb','modelImage','image']){
            if(quote[k]&&(!Media.isMediaUrl(quote[k])||!Media.describeMediaFile(s.dataDir,quote[k].slice('/api/media/'.length))))delete quote[k];
          }
          if(!target.meta?.image&&target.type!=='image'||quote.image||quote.expired)message.meta={...message.meta,quote};
        }
      }
      // A pull is already a server message; don't put it back into the outbox.
      if(s.localMode){
        const unread=delivered.has(message.id);
        s.db.prepare('INSERT INTO phone_log(id,received) VALUES(?,?)').run(message.id,unread?(delivered.get(message.id)?-3:Date.now()):-1);
        if(unread){
          require('./state/messages.cjs').incrementUnread(role);
          s.db.prepare('INSERT OR IGNORE INTO phone_unread(id,role_id,remote) VALUES(?,?,1)').run(message.id,role.id);
        }
      }else if(message.sender==='assistant'){
        s.db.prepare('INSERT INTO phone_log(id,received) VALUES(?,-2)').run(message.id);
      }
      state.messages.push(message);
      role.lastActiveAt=Math.max(role.lastActiveAt||0,message.createdAt);
      role.hidden=false;
    }
    remember();
  },{messages:{ids:[...recalls.keys(),...heard],references:true,append:true},historyImport:true});
  return skipped;
}
function paymentDecisions(s,ids){
  if(!Array.isArray(ids)||ids.length>20000||ids.some(id=>typeof id!=='string'||!id||id.length>100))invalid();
  const selected=new Set(ids);
  return s.readMeta().wallet.transactions.filter(t=>selected.has(t.id)&&t.status!=='pending')
    .map(({id,status,updatedAt,receiptMessageId})=>({id,status,updatedAt,
      ...(status==='returned'&&receiptMessageId&&s.messageStore.byId(receiptMessageId)?.meta?.action==='expire'?{expired:true}:{})}));
}
function create(s,{buildLegacyBackup,backupPayload,vault}){
  const chunks=Chunks.create(s.dataDir);
  const {db,getMeta,setMeta,localMode,options}=s,profile=options.phoneProfile;
  db.exec('CREATE TABLE IF NOT EXISTS phone_boundaries(role_id TEXT PRIMARY KEY,seq INTEGER NOT NULL)');
  let shared;
  // When support first appears capture both journal ends, never scan earlier attachments.
  function mediaWindow(local,remote){
    setMeta('phoneMediaFrom',remote!==undefined?JSON.stringify({local,remote}):'');
    setMeta('phoneMediaUnavailable','0');
  }
  function windowForMedia(){
    const w=JSON.parse(getMeta('phoneMediaFrom')||'null');
    return w&&cursor(w.local)&&cursor(w.remote)?w:null;
  }
  let ready=false,started=false,stopped=false,timer,work,controller,lastSync=0,dirty=false,paused=false,failures=0;
  function ensureJournal(){
    if(!s.messageStore.normalized())S.fail('请等待旧数据整理完成',409,'BUSY');
    if(!ready){journal(db);if(!localMode)s.messageStore.usePhoneJournal?.();ready=true;}
  }
  async function remote(req,res,path,auth){
    if(localMode)S.fail('请连接个人服务器',403,'PHONE_LOCAL');
    const data=await s.body(req,16*1024*1024);
    s.authorized(req,true);s.assertWritable();
    if(data.installationId!==s.installationId||data.dataVersion!==(getMeta('phoneDataVersion')||s.installationId)||
       data.session!==s.androidSessionScope(auth.hash))invalid();
    ensureJournal();
    res.setHeader('Cache-Control','private, no-store');
    if(path==='/api/phone/chunk'){
      s.rate('phone-chunk:'+auth.hash,600,60000);
      return s.json(res,200,{installationId:s.installationId,next:0,...chunks.handle(auth.hash,data)});
    }
    if(path==='/api/phone/snapshot'){
      s.rate('phone-snapshot:'+auth.hash,5,60000);
      if(s.runtime.active||db.prepare("SELECT 1 FROM messages WHERE status='pending' LIMIT 1").get())S.fail('请等当前回复完成后再准备',409,'BUSY');
      // This synchronous snapshot and the journal boundary represent one cut.
      const current=s.read();
      // A pairing shares a transcript, never the private sticker collections.
      const source={...current,stickers:[],stickerSemantics:{},roles:current.roles.map(r=>({...r,stickers:[]}))};
      const backup=data.chunked===1?backupPayload(source,true):buildLegacyBackup(source,true,{allowMissingMedia:true});
      for(const message of backup.state.messages){
        mapSticker(source,message);
        if(message.meta?.kind==='recalled')delete message.meta.recalledText;
        if(message.meta?.quote?.unavailable==='recalled')message.meta.quote={sender:message.meta.quote.sender,type:'text',content:'',unavailable:'recalled'};
      }
      const next=end(db);
      return s.json(res,200,{installationId:s.installationId,next,...(data.chunked===1?{snapshot:chunks.snapshot(auth.hash,backup,next)}:{backup})});
    }
    if(!cursor(data.after))invalid();
    if(data.payment!==undefined){
      const {id,roleId,action}=data.payment||{};
      if(!id||!roleId||!['receive','return'].includes(action))invalid();
      const prior=paymentDecisions(s,[id]);
      if(!prior.length)s.mutate(state=>S.apply(state,'wallet.handle',{id,roleId,action}),{messages:{append:true}});
      return s.json(res,200,{installationId:s.installationId,next:data.after,settlements:paymentDecisions(s,[id])});
    }
    if(data.mediaStart===true)return s.json(res,200,{installationId:s.installationId,next:end(db)});
    const media=data.mediaFrom!==undefined;
    if(media&&!cursor(data.mediaFrom))invalid();
    if((media||data.roles!==undefined)&&(!Array.isArray(data.roles)||data.roles.some(id=>typeof id!=='string'||!id||id.length>100)))invalid();
    const mediaRecall=data.mediaRecall===true;
    const fallback=data.phoneMediaFallback===1;
    const upload=data.messages?.[0]?.attachment;
    if(upload?.upload){
      if(data.chunked!==1||!media||data.messages.length!==1)invalid();
      upload[Chunks.verified]=chunks.consume(auth.hash,upload.upload);
    }
    const allowed=data.roles?new Set(data.roles):null;
    const heard=heardChanges(s,data.voiceHeard,media?allowed:null);
    const skipped=merge(s,data.messages,null,data.readThrough,media,mediaRecall,fallback,[],data.forgetMarkers,heard);
    const result=page(s,data.after,allowed,media?data.mediaFrom:null,mediaRecall,fallback,data.chunked===1);
    const download=result.messages[0]?.attachment;
    if(download?.part)download.ticket=chunks.offer(auth.hash,download.part);
    if(data.forgetMarkers)result.forgetMarkers=sharedMarkers(s,allowed);
    if(data.promiseOwners===1){
      const promises=s.readMeta().engine.data.schedule?.promises||{};
      result.promiseOwners=Object.fromEntries(Object.entries(promises).filter(([id])=>allowed?.has(id))
        .map(([id,rows])=>[id,rows.map(row=>row.id)]));
    }
    if(data.paymentIds!==undefined)result.settlements=paymentDecisions(s,data.paymentIds);
    if(data.phoneReadSync===1)result.confirmedReads=confirmedReads(s,data.checkReads,allowed);
    if(skipped)result.skipped=skipped;
    // Only fresh unread items can ring. A historic assistant line that is
    // still readable in the transcript is not automatically an unread event.
    const friends=new Map(s.readMeta().roles.map(r=>[r.id,r]));
    for(const row of result.messages){
      if(row.sender!=='assistant'||db.prepare('SELECT 1 FROM phone_log WHERE id=? AND received=-2').get(row.id))continue;
      const r=friends.get(row.roleId);
      if(r?.unread&&!r.manualUnread&&(!r.muted||mediaRecall)&&!r.deleted&&!r.permissions?.blocked&&
         serverIncomingAfter(s,r.id,row.id,r.unread)<r.unread){
        row.unread=true;
        if(r.muted)row.silent=true;
      }
    }
    return s.json(res,200,{installationId:s.installationId,...result});
  }
  if(!profile){
    if(!localMode&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='phone_log'").get()){
      // Install receipt tracking on an existing pair before the next sync request.
      if(s.messageStore.normalized())ensureJournal();
      else s.messageStore.usePhoneJournal?.();
    }
    return {remote,transferring:chunks.active,close:chunks.close,read:(roleId,id)=>recordBoundary(db,roleId,id)};
  }
  if(!localMode||!options.localGateSecret||!hex.test(profile.localToken)||!hex.test(profile.session)||
    !uid.test(profile.installationId)||!uid.test(profile.dataVersion)||!/^pipi_session=[a-f0-9]{64}$/.test(profile.cookie))invalid();
  const url=new URL(profile.origin);
  if(url.origin!==profile.origin||url.protocol!=='https:'&&!(options.phoneLoopbackTest===true&&url.protocol==='http:'&&url.hostname==='127.0.0.1'))invalid();
  const identifier=s.digest(profile.origin+'\n'+profile.installationId+'\n'+profile.dataVersion);
  const tokenHash=s.digest(profile.localToken);
  const owner=s.digest(identifier+'\n'+profile.key);
  function live(){return !stopped&&db.prepare('SELECT 1 FROM sessions WHERE hash=? AND expires>?').get(tokenHash,Date.now());}
  async function request(path,body,signal){
    // Let fetch manage the connection. On Node 24, forcing a close can end
    // the socket while the parser is paused on a large compressed media reply.
    const res=await fetch(profile.origin+path,{signal,redirect:'error',cache:'no-store',
      method:body?'POST':'GET',headers:{Cookie:profile.cookie,Accept:'application/json',...(body?{
        Origin:profile.origin,'Content-Type':'application/json','X-CSRF-Token':body.csrf}: {})},
      body:body?JSON.stringify({...body,csrf:undefined,installationId:profile.installationId,dataVersion:profile.dataVersion,session:profile.session}):undefined});
    if(!res.ok){
      await res.body?.cancel();
      if(res.status===413&&path==='/api/phone/snapshot')S.fail('请升级服务器后重新配对大份资料',413,'PHONE_LEGACY_LIMIT');
      throw Object.assign(Error('无法同步聊天记录'),{status:res.status});
    }
    const limit=path==='/api/phone/snapshot'?128*1024*1024:16*1024*1024;
    const chunks=[];let size=0;
    for await(const chunk of res.body){
      if((size+=chunk.byteLength)>limit)throw Error('本机资料过大');
      chunks.push(chunk);
    }
    const value=JSON.parse(Buffer.concat(chunks).toString());
    if(!body){
      if(value.authenticated===false||value.phoneSync===1&&value.phoneDataVersion!==profile.dataVersion)throw Object.assign(Error('服务器登录或资料版本已变化'),{status:401});
      if(!value.authenticated||value.appearance?.installationId!==profile.installationId||
        value.appSessionScope!==profile.session||!value.csrfToken||value.phoneSync!==1)invalid();
    }else if(value.installationId!==profile.installationId||!cursor(value.next))invalid();
    return value;
  }
  function authorize(){
    db.exec('DELETE FROM sessions');
    db.prepare('INSERT INTO sessions(hash,csrf,expires) VALUES(?,?,?)').run(tokenHash,crypto.randomBytes(32).toString('hex'),Date.now()+30*86400000);
    setMeta('phoneActivation',tokenHash);setMeta('phoneOwner',owner);
  }
  async function provision(){
    const prior=getMeta('phoneProfile');
    if(getMeta('phoneOwner')&&getMeta('phoneOwner')!==owner)invalid();
    if(prior&&prior!==identifier||!prior&&(getMeta('password')||s.readMeta().roles.length||db.prepare('SELECT 1 FROM messages LIMIT 1').get()))invalid();
    // A previously activated phone must also start without network access.
    // The first successful exchange negotiates any missing media window.
    if(prior&&getMeta('phoneActivation')===tokenHash){
      if(profile.syncMedia===false&&!getMeta('phoneMediaV2'))mediaWindow(0);
      setMeta('phoneMediaV2','1');return;
    }
    const signal=AbortSignal.timeout(prior?20000:300000);
    const {csrfToken:csrf,phoneChunks,phoneMediaSync,phoneMediaFallback,phoneReadSync}=await request('/api/status',null,signal);
    const supportsMedia=phoneMediaSync===1&&phoneMediaFallback===1;
    if(prior){
      const enable=supportsMedia&&!windowForMedia();
      const boundary=enable?await request('/api/phone/sync',{after:0,csrf,mediaStart:true,messages:[]},signal):null;
      s.transaction(()=>{
        if(enable||!supportsMedia)mediaWindow(end(db),boundary?.next);
        setMeta('phoneMediaV2','1');
        authorize();
      });
      return;
    }
    const chunked=phoneChunks===1;
    const seed=await request('/api/phone/snapshot',{csrf,...(chunked?{chunked:1}:{})},signal);
    const next=seed.next;
    const transfer=Chunks.client(s.dataDir,data=>request('/api/phone/chunk',{...data,csrf},signal),signal,profile.session);
    const {backup,missing}=chunked?await transfer.snapshot(seed.snapshot,next):seed;
    const state=S.validateBackup(backup,s.read(),{restore:true});
    // Existing reminders continue on the server. Do not replay them here.
    state.engine.jobs=[];
    for(const rows of Object.values(state.engine.data.schedule?.promises||{})){
      for(const item of rows)item.executionOwner='server';
    }
    for(const t of state.wallet.transactions)if(t.status==='pending')t.serverOwned=true;
    const {skippedModelKeys}=Models.restoreBackupKeys(state.settings.ai,backup.modelKeys);
    if(skippedModelKeys)invalid();
    s.checkProviderUrls(state);
    const living=Memory.validateBackup(Memory.backupData(backup),state,{replace:true});
    const unavailable=chunked?missing:backup.media===undefined?null:Media.restoreImages(s.dataDir,state,backup.media,backup.unavailableMedia);
    if(unavailable?.size)s.streamingBackup.missingMedia(state,ref=>!ref.startsWith('/api/media/')||Boolean(Media.describeMediaFile(s.dataDir,ref.slice('/api/media/'.length))),s.mediaClock());
    Media.externalize(s.dataDir,state,{unavailable});
    Object.defineProperty(state,Symbol.for('pipi.mediaDir'),{value:s.dataDir});
    S.limit(state,undefined,{restore:true});
    // This private profile signs in with a device secret. Never copy the remote
    // account password or allow a fresh /setup to take over a seeded profile.
    const salt=crypto.randomBytes(24).toString('hex'),hash=await s.passwordHash(crypto.randomBytes(32).toString('hex'),salt);
    checkAbort(signal);
    if(stopped||getMeta('phoneProfile')||getMeta('password'))invalid();
    const commit=()=>s.transaction(()=>{
      if(living)Memory.restoreAttached(db,living,state);
      vault.seal(state);
      s.usageStore.replace(state);
      s.messageStore.replace(state);
      db.exec('UPDATE phone_log SET received=1');
      mediaWindow(end(db),supportsMedia?next:undefined);setMeta('phoneMediaV2','1');
      if(unavailable?.size)setMeta('phoneMediaUnavailable',String(unavailable.size));
      setMeta('phonePromiseOwners','1');
      setMeta('phoneRoles',JSON.stringify(state.roles.map(r=>r.id)));
      setMeta('phoneProfile',identifier);setMeta('phoneRead',String(next));setMeta('phoneSent',String(end(db)));
      setMeta('password',JSON.stringify({salt,hash}));setMeta('accountInitialized','1');authorize();
    });
    if(living)Memory.withRestoreJournal(db,s.dataDir,commit);else commit();
    s.syncJournal.reset(state.revision);
  }
  // Older phone snapshots kept the promises but dropped only their timers.
  // Generated timers may already have been rebuilt on either device. Confirm
  // ownership by ID, not device clocks or matching text. Never export local IDs.
  function migratePromises(){
    if(getMeta('phonePromiseOwners'))return;
    s.mutate(state=>{
      for(const id of shared)for(const item of state.engine.data.schedule?.promises?.[id]||[]){
        if(item.executionOwner)continue;
        const timer=state.engine.jobs.find(j=>j.roleId===id&&j.promiseIds?.includes(item.id));
        if(!timer?.promiseOnly)item.executionOwner='unverified';
      }
      require('./engine/scheduler.cjs').syncPromises(state);
      setMeta('phonePromiseOwners','1');
    },{messages:false});
  }
  function confirmPromises(owners){
    if(!S.obj(owners)||Object.values(owners).some(ids=>!Array.isArray(ids)||ids.some(id=>typeof id!=='string')))invalid();
    s.mutate(state=>{
      for(const id of shared){
        const serverIds=new Set(owners[id]||[]);
        for(const item of state.engine.data.schedule?.promises?.[id]||[]){
          if(item.executionOwner!=='unverified')continue;
          if(serverIds.has(item.id))item.executionOwner='server';
          else delete item.executionOwner;
        }
      }
      require('./engine/scheduler.cjs').syncPromises(state);
    },{messages:false});
  }
  function schedule(ms){
    if(!started||stopped||paused)return;
    if(work){dirty=true;return;}
    clearTimeout(timer);timer=setTimeout(()=>{void sync();},ms);timer.unref();
  }
  function applyDecisions(rows,ids){
    if(!Array.isArray(rows)||rows.length>ids.length)invalid();
    if(!rows.length)return;
    const requested=new Set(ids);
    if(rows.some(row=>!requested.has(row?.id)))invalid();
    s.mutate(state=>require('./engine/actions.cjs').applyServerSettlements(state,rows),{messages:{append:true}});
  }
  async function handlePayment(payload){
    const state=s.readMeta(),t=S.find(state.wallet.transactions,S.text(payload.id,100),'红包或转账');
    if(!t.serverOwned||t.direction!=='in'||payload.roleId!==undefined&&payload.roleId!==t.roleId)S.fail('只能处理发给自己的红包或转账');
    S.chatAllowed(S.role(state,t.roleId));
    const payment={id:t.id,roleId:t.roleId,action:S.enumOf(payload.action,['receive','return'])};
    let reply;
    try{
      const signal=AbortSignal.timeout(15000);
      const {csrfToken:csrf}=await request('/api/status',null,signal);
      if(!live()||s.storageOperation)invalid();
      reply=await request('/api/phone/sync',{csrf,after:0,messages:[],payment},signal);
    }catch{
      schedule(250);
      S.fail('尚未收到服务器确认，请联网同步后查看',409,'PAYMENT_SERVER_ONLY');
    }
    if(!live()||s.storageOperation||!reply.settlements?.length)S.fail('请联网同步交易状态',409,'PAYMENT_SERVER_ONLY');
    applyDecisions(reply.settlements,[t.id]);
    if(reply.settlements[0].status!==(payment.action==='receive'?'received':'returned'))
      S.fail('这笔红包或转账已处理',409,'PAYMENT_SETTLED');
  }
  async function exchange(){
    if(!live()||s.storageOperation)return;
    controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(180000)]);
    const {csrfToken:csrf,phoneChunks,phoneMediaSync,phoneMediaFallback,phoneReadSync}=await request('/api/status',null,signal);
    if(!live()||s.storageOperation)return;
    const supportsMedia=phoneMediaSync===1&&phoneMediaFallback===1;
    if(!supportsMedia&&windowForMedia())mediaWindow(0);
    if(supportsMedia&&!windowForMedia()){
      const local=end(db),boundary=await request('/api/phone/sync',{after:0,csrf,mediaStart:true,messages:[]},signal);
      if(!live()||s.storageOperation)return;
      mediaWindow(local,boundary.next);
    }
    const window=windowForMedia();
    const readSync=phoneReadSync===1,chunked=phoneChunks===1;
    const transfer=Chunks.client(s.dataDir,data=>request('/api/phone/chunk',{...data,csrf},signal),signal,profile.session);
    // Resume by rowid so removing confirmed IDs cannot shift the next page.
    // A probe backlog is sampled once per normal interval, never hot-polled.
    const rounds=8,capacity=rounds*batch;
    const probes=readSync?db.prepare(`SELECT rowid AS pos,role_id AS roleId,id FROM phone_unread
      WHERE remote=1 AND rowid>? AND role_id IN (SELECT value FROM json_each(?))
      ORDER BY rowid LIMIT ?`).all(Number(getMeta('phoneProbeRow')||0),JSON.stringify([...shared]),capacity+1):[];
    for(let i=0;i<rounds;i++){
      const after=Number(getMeta('phoneRead')),sent=Number(getMeta('phoneSent'));
      if(!cursor(after)||!cursor(sent))invalid();
      const mediaRecall=phoneMediaSync===1;
      const out=page(s,sent,shared,window?.local??null,mediaRecall,!!window,chunked);
      if(out.messages[0]?.attachment?.part)await transfer.send(out.messages[0].attachment);
      if(!live()||s.storageOperation)return;
      const pageReads=probes.splice(0,batch),checkReads=pageReads.map(({roleId,id})=>({roleId,id}));
      const readThrough=db.prepare('SELECT role_id AS roleId,id FROM phone_read ORDER BY role_id LIMIT ?').all(batch);
      const paymentIds=i===0?s.readMeta().wallet.transactions.filter(t=>t.serverOwned&&t.status==='pending').map(t=>t.id):[];
      const checking=i===0&&Object.values(s.readMeta().engine.data.schedule?.promises||{}).some(rows=>rows.some(p=>p.executionOwner==='unverified'));
      const reply=await request('/api/phone/sync',{after,csrf,...(checking?{promiseOwners:1}:{}),...(paymentIds.length?{paymentIds}:{}),...(chunked?{chunked:1}:{}),forgetMarkers:sharedMarkers(s,shared),messages:out.messages,voiceHeard:out.voiceHeard,readThrough,mediaRecall,...(checking||mediaRecall||readSync?{roles:[...shared]}:{}),...(readSync?{phoneReadSync:1,checkReads}:{}),...(window?{mediaFrom:window.remote,phoneMediaFallback:1}:{})},signal);
      if(!live()||s.storageOperation)return;
      if(reply.next<after||reply.unavailable!==undefined&&(!cursor(reply.unavailable)||reply.unavailable>batch))invalid();
      if(reply.skipped!==undefined&&(!cursor(reply.skipped)||reply.skipped>out.messages.length))invalid();
      const confirmed=readSync?reply.confirmedReads??[]:[];
      if(!Array.isArray(confirmed)||confirmed.length>checkReads.length||confirmed.some(item=>!checkReads.some(q=>q.id===item?.id&&q.roleId===item?.roleId)))invalid();
      if(chunked)await transfer.receive(reply.messages?.[0]?.attachment);
      if(!live()||s.storageOperation)return;
      if(checking&&reply.promiseOwners!==undefined)confirmPromises(reply.promiseOwners);
      if(reply.settlements!==undefined)applyDecisions(reply.settlements,paymentIds);
      merge(s,reply.messages,skipped=>{
        if(readSync)setMeta('phoneProbeRow',String(probes.length?pageReads.at(-1).pos:0));
        skipped+=reply.skipped||0;
        if(skipped)setMeta('phoneSkipped',String(Number(getMeta('phoneSkipped')||0)+skipped));
        for(const item of readThrough)db.prepare('DELETE FROM phone_read WHERE role_id=? AND id=?').run(item.roleId,item.id);
        setMeta('phoneRead',String(reply.next));
        setMeta('phoneSent',String(out.next));
        setMeta('phoneLastSync',String(Date.now()));
        const missing=(out.unavailable||0)+(reply.unavailable||0);
        if(missing)setMeta('phoneMediaUnavailable',String(Number(getMeta('phoneMediaUnavailable')||0)+missing));
      },[],!!window,mediaRecall,!!window,confirmed,reply.forgetMarkers,heardChanges(s,reply.voiceHeard,window?shared:null));
      lastSync=Date.now();failures=0;
      const more=out.more||reply.more||readThrough.length===batch&&!!db.prepare('SELECT 1 FROM phone_read LIMIT 1').get();
      if(!more&&(!probes.length||i===rounds-1))return;
    }
    return true;
  }
  function sync(){
    if(work){dirty=true;return work;}
    if(!started||stopped||paused||!live())return Promise.resolve();
    clearTimeout(timer);
    work=exchange().catch(error=>{
      if(stopped)return;
      failures++;
      if(error.status===401){
        db.prepare('DELETE FROM sessions WHERE hash=?').run(tokenHash);
        for(const client of s.clients)if(client.hash===tokenHash){client.res.end();s.clients.delete(client);}
      }
      if(error.status===401||error.status===403||error.code==='PHONE_MISMATCH')paused=true;
    }).then(more=>{
      const again=dirty;
      dirty=false;work=null;controller=null;
      if(!stopped&&live())schedule(failures?Math.min(60000,2000*(2**Math.min(failures,5))):(more||again)?250:60000);
    });
    return work;
  }
  function track(state,changes){
    if(!started)return;
    const remove=db.prepare('DELETE FROM phone_unread WHERE id=?');
    for(const id of changes.deleted)remove.run(id);
    const add=db.prepare('INSERT OR IGNORE INTO phone_unread(id,role_id,remote) VALUES(?,?,0)');
    for(const {message:m,previous} of changes.upsert){
      if(!require('./android-notifications.cjs').isIncoming(m)){if(previous)remove.run(m.id);continue;}
      if(!previous&&!db.prepare('SELECT 1 FROM phone_log WHERE id=? AND received<>0').get(m.id)&&state.roles.find(r=>r.id===m.roleId)?.unread)add.run(m.id,m.roleId);
    }
  }
  return {
    track,remote,sync,handlePayment,transferring:()=>Boolean(work)||chunks.active(),active:()=>started&&live(),
    async start(){
      if(started)return;
      ensureJournal();
      db.exec('CREATE TABLE IF NOT EXISTS phone_read(role_id TEXT PRIMARY KEY,id TEXT NOT NULL)');
      await provision();
      shared=new Set(JSON.parse(getMeta('phoneRoles')||'[]'));
      migratePromises();
      s.transaction(()=>{
        db.exec('CREATE TABLE IF NOT EXISTS phone_unread(id TEXT PRIMARY KEY,role_id TEXT NOT NULL,remote INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS phone_unread_role ON phone_unread(role_id)');
        if(!getMeta('phoneUnreadV1')){
          const seed=db.prepare(`INSERT OR IGNORE INTO phone_unread(id,role_id,remote)
            SELECT m.id,m.role_id,CASE WHEN l.received>0 OR l.received=-3 THEN 1 ELSE 0 END
            FROM messages m LEFT JOIN phone_log l ON l.id=m.id WHERE m.role_id=? AND m.status='sent'
            AND (m.sender='assistant' OR (m.sender='system' AND json_extract(m.json,'$.meta.kind')='pat' AND json_extract(m.json,'$.meta.author')=m.role_id))
            AND coalesce(l.received,0)<>-1 ORDER BY m.seq DESC LIMIT ?`);
          for(const role of s.readMeta().roles)if(role.unread&&!role.manualUnread)seed.run(role.id,role.unread);
          setMeta('phoneUnreadV1','1');
        }
      });
      s.messageStore.useUnreadIndex?.();
      lastSync=Number(getMeta('phoneLastSync')||0);started=true;schedule(250);
    },
    read(roleId,through){
      if(!started||!live())return;
      if(through===undefined)through=db.prepare('SELECT id FROM messages WHERE role_id=? ORDER BY seq DESC LIMIT 1').get(roleId)?.id;
      if(typeof through!=='string')return;
      db.prepare('DELETE FROM phone_unread WHERE role_id=? AND id IN (SELECT id FROM messages WHERE role_id=? AND seq<=(SELECT seq FROM messages WHERE role_id=? AND id=?))').run(roleId,roleId,roleId,through);
      if(!shared.has(roleId))return;
      // Anchor receipts ONLY to received server messages. A phone-only ID
      // could land after an unseen newer reply when the outbox is replayed.
      const row=db.prepare("SELECT m.id FROM messages m JOIN phone_log l ON l.id=m.id WHERE m.role_id=? AND m.sender='assistant' AND (l.received>0 OR l.received=-3) AND m.seq<=(SELECT seq FROM messages WHERE role_id=? AND id=?) ORDER BY m.seq DESC LIMIT 1").get(roleId,roleId,through);
      if(!row||!uid.test(row.id))return;
      db.prepare('INSERT INTO phone_read(role_id,id) VALUES(?,?) ON CONFLICT(role_id) DO UPDATE SET id=excluded.id').run(roleId,row.id);
      if(!failures)schedule(1200);
    },
    changed(){if(!failures)schedule(1200);},
    status(){
      const window=windowForMedia();
      const pending=db.prepare(`SELECT count(*) AS count FROM phone_log l JOIN messages m ON m.id=l.id
        WHERE l.received=0 AND l.seq>? AND m.role_id IN (SELECT value FROM json_each(?)) AND m.status='sent'
        AND (json_extract(m.json,'$.meta.kind') IS NULL OR json_extract(m.json,'$.meta.kind')='recalled')
        AND ((m.type='text' AND json_extract(m.json,'$.meta.image') IS NULL
          AND coalesce(json_extract(m.json,'$.meta.recalledType'),'text') IN ('text','image','voice')) OR l.seq>?)`)
        .get(Number(getMeta('phoneSent')||0),getMeta('phoneRoles'),window?.local??Number.MAX_SAFE_INTEGER).count;
      return {paired:true,lastSync,paused:paused||!live(),offline:failures>0,pending,
        syncMedia:!!window,skipped:Number(getMeta('phoneSkipped')||0),unavailable:Number(getMeta('phoneMediaUnavailable')||0)};
    },
    // Explicit sign-out drops pending drafts. A lost server session or
    // switching profiles merely locks them until this owner pairs again.
    logout(){db.exec('DELETE FROM local_outbox');paused=true;clearTimeout(timer);controller?.abort();},
    async close(){stopped=true;clearTimeout(timer);controller?.abort();await work;}
  };
}
module.exports={create};
