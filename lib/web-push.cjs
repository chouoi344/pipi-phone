// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const crypto=require('node:crypto');
const dns=require('node:dns').promises;
const net=require('node:net');
const logger=require('./log.cjs').forModule('web-push');
const S=require('./state.cjs');
const AI=require('./providers.cjs');
const Notifications=require('./android-notifications.cjs');
const Crypto=require('./web-push-crypto.cjs');

const VAPID_META_KEY='web_push_vapid';
const MAX_FAIL_COUNT=5;
const DEVICE_ID_RE=/^[-_A-Za-z0-9]{4,100}$/;

function isOfficialPushHost(hostname){
  const host=String(hostname||'').toLowerCase();
  if(!host)return false;
  return host.endsWith('.push.apple.com')
    ||host==='fcm.googleapis.com'
    ||host==='updates.push.services.mozilla.com'
    ||host.endsWith('.push.services.mozilla.com')
    ||host.endsWith('.notify.windows.com');
}

function snippetForMessage(message,role){
  if(!message)return '收到一条新消息';
  if(message.type==='image')return message.meta?.stickerId?'[表情]':'[图片]';
  if(message.type==='voice')return '[语音]';
  if(message.type==='redpacket')return '[红包]';
  if(message.type==='transfer')return '[转账]';
  if(message.type==='forward')return '[聊天记录]';
  let text=String(message.content||'');
  if(message.sender==='system'&&message.meta?.kind==='pat'&&role){
    const prefix=[role.remark,role.name].filter(Boolean).flatMap(name=>['“'+name+'”',name]).find(name=>text.startsWith(name+'拍了拍'));
    if(prefix)text=text.slice(prefix.length);
  }
  const clean=text.replace(/\s+/g,' ').trim();
  if(!clean)return '收到一条新消息';
  const chars=[...clean];
  return chars.length>60?chars.slice(0,60).join('')+'…':clean;
}

function formatPushBody({count,lastMessage,role,preview}){
  if(!preview)return count>1?`收到 ${count} 条新消息`:'收到一条新消息';
  const snippet=snippetForMessage(lastMessage,role);
  return count>1?`[${count}条] ${snippet}`:snippet;
}

function create({
  db,getMeta,setMeta,getState,getMessage,sessionValid,
  hasActiveSse=()=>false,lastSseClosedAt=()=>0,
  fetch:fetchImpl=globalThis.fetch,
  lookup=dns.lookup,
  clock=Date.now,
  coalesceMs=10000,
  foregroundGraceMs=10000,
  retryDelayMs=30000,
  allowedEndpointHosts=null,
  allowInsecureEndpoints=false,
  allowPrivateEndpoints=false,
  localMode=false,
  onError=error=>logger.warn('Web Push 投递失败：'+(error?.message||String(error))),
}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS web_push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      session_hash TEXT NOT NULL,
      device_id TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      preview INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      last_ok_at INTEGER,
      fail_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_web_push_session ON web_push_subscriptions(session_hash);
  `);

  const selectAllStmt=db.prepare('SELECT * FROM web_push_subscriptions');
  const selectByEndpointStmt=db.prepare('SELECT * FROM web_push_subscriptions WHERE endpoint=?');
  const upsertStmt=db.prepare(`
    INSERT INTO web_push_subscriptions(endpoint,session_hash,device_id,p256dh,auth,preview,created_at,last_ok_at,fail_count)
    VALUES(?,?,?,?,?,?,?,NULL,0)
    ON CONFLICT(endpoint) DO UPDATE SET
      session_hash=excluded.session_hash,
      device_id=excluded.device_id,
      p256dh=excluded.p256dh,
      auth=excluded.auth,
      preview=excluded.preview,
      fail_count=0
  `);
  const deleteByDeviceStmt=db.prepare('DELETE FROM web_push_subscriptions WHERE session_hash=? AND device_id=?');
  const deleteBySessionStmt=db.prepare('DELETE FROM web_push_subscriptions WHERE session_hash=?');
  const deleteByEndpointStmt=db.prepare('DELETE FROM web_push_subscriptions WHERE endpoint=?');
  const markOkStmt=db.prepare('UPDATE web_push_subscriptions SET last_ok_at=?, fail_count=0 WHERE endpoint=?');
  const markFailStmt=db.prepare('UPDATE web_push_subscriptions SET fail_count=fail_count+1 WHERE endpoint=?');

  const visibilityByDevice=new Map(); // `${sessionHash}\n${deviceId}` -> { hidden, updatedAt }
  const batches=new Map(); // `${endpoint}\n${roleId}` -> { endpoint, sessionHash, deviceId, roleId, count, lastMessage, lastMessageId, timer }
  const retryTimers=new Set();
  const pending=new Set();
  const controller=new AbortController();
  let closed=false;

  function ensureVapidKeys(){
    const saved=getMeta(VAPID_META_KEY);
    if(saved){
      try{
        const parsed=JSON.parse(saved);
        if(typeof parsed?.publicKey==='string'&&typeof parsed?.privateKey==='string'){
          return parsed;
        }
      }catch{}
    }
    const generated=Crypto.generateVapidKeys();
    setMeta(VAPID_META_KEY,JSON.stringify(generated));
    return generated;
  }

  function getPublicKey(){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    return ensureVapidKeys().publicKey;
  }

  async function validateEndpoint(rawEndpoint){
    const endpoint=S.text(rawEndpoint,2048).trim();
    if(!endpoint)S.fail('推送地址无效');
    let url;
    try{url=new URL(endpoint);}catch{S.fail('推送地址无效');}
    const protocolAllowed=url.protocol==='https:'||(allowInsecureEndpoints&&url.protocol==='http:');
    if(!protocolAllowed||url.username||url.password||url.hash)S.fail('推送地址无效');
    if(!allowInsecureEndpoints&&url.port&&url.port!=='443')S.fail('推送地址端口无效');
    const hostname=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
    const hostAllowed=Array.isArray(allowedEndpointHosts)
      ? allowedEndpointHosts.some(rule=>rule.startsWith('.')?hostname.endsWith(rule):hostname===rule)
      : isOfficialPushHost(hostname);
    if(!hostAllowed)S.fail('不支持的推送服务地址',422,'PUSH_ENDPOINT_UNSUPPORTED');
    if(!allowPrivateEndpoints){
      let addresses;
      try{
        addresses=net.isIP(hostname)?[{address:hostname,family:net.isIP(hostname)}]:await Promise.race([
          lookup(hostname,{all:true,verbatim:true}),
          new Promise((_,reject)=>{const t=setTimeout(()=>reject(new Error('DNS_TIMEOUT')),5000);t.unref();})
        ]);
      }catch{
        S.fail('无法解析推送服务地址',422,'PUSH_ENDPOINT_UNREACHABLE');
      }
      if(!addresses.length||addresses.some(({address})=>AI.privateAddress(address))){
        S.fail('推送地址指向私网或保留地址，已拒绝',422,'PUSH_ENDPOINT_PRIVATE');
      }
    }
    return url.href;
  }

  async function subscribe(auth,input){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    if(!S.obj(input))S.fail('推送订阅参数无效');
    const deviceId=S.text(input.deviceId,100);
    if(!DEVICE_ID_RE.test(deviceId))S.fail('设备标识无效');
    const preview=Boolean(input.preview);
    const sub=input.subscription;
    if(!S.obj(sub)||!S.obj(sub.keys))S.fail('订阅信息不完整');
    const endpoint=await validateEndpoint(sub.endpoint);
    const p256dh=S.text(sub.keys.p256dh,256).trim();
    const authKey=S.text(sub.keys.auth,128).trim();
    const p256dhBytes=Buffer.from(p256dh,'base64url');
    const authBytes=Buffer.from(authKey,'base64url');
    if(p256dhBytes.length!==65||p256dhBytes[0]!==0x04)S.fail('订阅公钥无效');
    if(authBytes.length!==16)S.fail('订阅密钥无效');
    try{
      crypto.createPublicKey({
        key:{kty:'EC',crv:'P-256',x:p256dhBytes.subarray(1,33).toString('base64url'),y:p256dhBytes.subarray(33,65).toString('base64url')},
        format:'jwk'
      });
    }catch{S.fail('订阅公钥曲线无效');}

    // Keep one active subscription per (session, device) while also honoring endpoint primary key.
    deleteByDeviceStmt.run(auth.hash,deviceId);
    upsertStmt.run(endpoint,auth.hash,deviceId,p256dhBytes.toString('base64url'),authBytes.toString('base64url'),preview?1:0,clock());
    ensureVapidKeys();
    return {subscribed:true,preview};
  }

  function unsubscribe(auth,input){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    const deviceId=S.text(input?.deviceId,100);
    if(!DEVICE_ID_RE.test(deviceId))S.fail('设备标识无效');
    deleteByDeviceStmt.run(auth.hash,deviceId);
    visibilityByDevice.delete(auth.hash+'\n'+deviceId);
    return {subscribed:false};
  }

  function reportVisibility(sessionHash,deviceId,hidden){
    if(!sessionHash||!DEVICE_ID_RE.test(String(deviceId||'')))return;
    visibilityByDevice.set(sessionHash+'\n'+deviceId,{hidden:Boolean(hidden),updatedAt:clock()});
    if(visibilityByDevice.size>500){
      const oldest=visibilityByDevice.keys().next().value;
      if(oldest)visibilityByDevice.delete(oldest);
    }
  }

  function isDeviceForeground(sessionHash,deviceId){
    const now=clock();
    const sseOpen=hasActiveSse(sessionHash);
    const vis=visibilityByDevice.get(sessionHash+'\n'+deviceId);
    if(vis){
      if(vis.hidden)return false;
      return sseOpen;
    }
    if(sseOpen)return true;
    const closedAt=lastSseClosedAt(sessionHash)||0;
    if(closedAt>0&&now-closedAt<=foregroundGraceMs)return true;
    return false;
  }

  function removeSession(hash){
    deleteBySessionStmt.run(hash);
    for(const key of visibilityByDevice.keys()){
      if(key.startsWith(hash+'\n'))visibilityByDevice.delete(key);
    }
    for(const [key,batch] of batches){
      if(batch.sessionHash===hash){
        clearTimeout(batch.timer);
        batches.delete(key);
      }
    }
  }

  function prune(){
    const rows=selectAllStmt.all();
    for(const row of rows){
      if(!sessionValid(row.session_hash))removeSession(row.session_hash);
    }
  }

  async function sendOnce(sub,payloadJson,isRetry){
    if(closed)return;
    let response;
    try{
      const vapidKeys=ensureVapidKeys();
      const encrypted=Crypto.encryptPayload(payloadJson,{p256dh:sub.p256dh,auth:sub.auth});
      const authz=Crypto.createVapidAuthorization(sub.endpoint,vapidKeys,{now:clock()});
      response=await fetchImpl(sub.endpoint,{
        method:'POST',
        redirect:'error',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),
        headers:{
          'Content-Type':'application/octet-stream',
          'Content-Encoding':'aes128gcm',
          'TTL':'86400',
          'Urgency':'high',
          'Authorization':authz.header,
        },
        body:encrypted.body,
      });
    }catch(error){
      if(closed||error?.name==='AbortError')return;
      recordFailure(sub,error);
      return;
    }
    try{await response.body?.cancel?.();}catch{}
    if(response.ok){
      markOkStmt.run(clock(),sub.endpoint);
      return;
    }
    if(response.status===404||response.status===410){
      deleteByEndpointStmt.run(sub.endpoint);
      return;
    }
    if(!isRetry&&(response.status===429||response.status>=500)){
      const timer=setTimeout(()=>{
        retryTimers.delete(timer);
        if(closed)return;
        const fresh=selectByEndpointStmt.get(sub.endpoint);
        if(!fresh||!sessionValid(fresh.session_hash))return;
        const task=sendOnce(fresh,payloadJson,true).catch(onError);
        pending.add(task);
        task.finally(()=>pending.delete(task));
      },retryDelayMs);
      timer.unref();
      retryTimers.add(timer);
      return;
    }
    recordFailure(sub,new Error('HTTP '+response.status));
  }

  function recordFailure(sub,error){
    onError(error);
    try{
      markFailStmt.run(sub.endpoint);
      const updated=selectByEndpointStmt.get(sub.endpoint);
      if(updated&&updated.fail_count>=MAX_FAIL_COUNT){
        deleteByEndpointStmt.run(sub.endpoint);
      }
    }catch{}
  }

  function flushBatch(key){
    const batch=batches.get(key);
    if(!batch)return;
    batches.delete(key);
    if(closed)return;
    const sub=selectByEndpointStmt.get(batch.endpoint);
    if(!sub||!sessionValid(sub.session_hash)){
      if(sub)removeSession(sub.session_hash);
      return;
    }
    if(isDeviceForeground(sub.session_hash,sub.device_id))return;
    const state=getState();
    const role=Notifications.conversationList(state).find(item=>item.id===batch.roleId);
    if(!role||role.muted||!(role.unread>0))return;
    const rawRole=(state.roles||[]).find(item=>item.id===batch.roleId)||role;
    const latestMessage=(getMessage&&batch.lastMessageId?getMessage(batch.lastMessageId):null)||batch.lastMessage;
    const payload=JSON.stringify({
      title:rawRole.remark||rawRole.name||'屁屁机',
      body:formatPushBody({count:batch.count,lastMessage:latestMessage,role:rawRole,preview:Boolean(sub.preview)}),
      roleId:role.id,
    });
    const task=sendOnce(sub,payload,false).catch(onError);
    pending.add(task);
    task.finally(()=>pending.delete(task));
  }

  function publishChanges(state,upsert){
    if(localMode||closed||!Array.isArray(upsert)||!upsert.length)return;
    const subs=selectAllStmt.all();
    if(!subs.length)return;
    const incoming=upsert
      .filter(row=>Notifications.isIncoming(row.message)&&(!row.previous||!Notifications.isIncoming(row.previous)))
      .map(row=>row.message);
    if(!incoming.length)return;

    const allowedRoles=new Map(
      Notifications.conversationList(state)
        .filter(role=>!role.muted&&role.unread>0)
        .map(role=>[role.id,role])
    );
    if(!allowedRoles.size)return;

    const perRole=new Map();
    for(const message of incoming){
      if(!allowedRoles.has(message.roleId))continue;
      const entry=perRole.get(message.roleId)||{count:0,lastMessage:null};
      entry.count++;
      entry.lastMessage=message;
      perRole.set(message.roleId,entry);
    }
    if(!perRole.size)return;

    for(const sub of subs){
      if(!sessionValid(sub.session_hash)){
        removeSession(sub.session_hash);
        continue;
      }
      if(isDeviceForeground(sub.session_hash,sub.device_id))continue;
      for(const [roleId,info] of perRole){
        const key=sub.endpoint+'\n'+roleId;
        const existing=batches.get(key);
        if(existing){
          existing.count+=info.count;
          existing.lastMessage=info.lastMessage;
          existing.lastMessageId=info.lastMessage.id;
        }else{
          const batch={
            endpoint:sub.endpoint,
            sessionHash:sub.session_hash,
            deviceId:sub.device_id,
            roleId,
            count:info.count,
            lastMessage:info.lastMessage,
            lastMessageId:info.lastMessage.id,
            timer:null,
          };
          batch.timer=setTimeout(()=>flushBatch(key),coalesceMs);
          batch.timer.unref();
          batches.set(key,batch);
        }
      }
    }
  }

  async function flush(){
    while(pending.size)await Promise.all([...pending]);
  }

  async function close(){
    closed=true;
    for(const batch of batches.values())clearTimeout(batch.timer);
    batches.clear();
    for(const timer of retryTimers)clearTimeout(timer);
    retryTimers.clear();
    controller.abort();
    await flush();
  }

  return {
    getPublicKey,
    subscribe,
    unsubscribe,
    reportVisibility,
    isDeviceForeground,
    publishChanges,
    removeSession,
    prune,
    flush,
    close,
  };
}

module.exports={create,isOfficialPushHost,formatPushBody,snippetForMessage};
