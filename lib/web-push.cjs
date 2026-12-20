// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const crypto=require('node:crypto');
const dns=require('node:dns').promises;
const http=require('node:http');
const https=require('node:https');
const net=require('node:net');
const logger=require('./log.cjs').forModule('web-push');
const S=require('./state.cjs');
const AI=require('./providers.cjs');
const Notifications=require('./android-notifications.cjs');
const Voice=require('./engine/modules/voice.cjs');


const VAPID_META_KEY='web_push_vapid';
const DEVICE_ID_RE=/^[-_A-Za-z0-9]{4,100}$/;
const TAB_ID_RE=/^[-_A-Za-z0-9]{1,100}$/;
const VISIBILITY_TTL_MS=90*1000;
const GRACE_BUFFER_MS=25;

// An agent can only reuse a connection for the same validated IP address.
class PinnedHttpAgent extends http.Agent{getName(options){return super.getName(options)+':'+options.pinnedAddress;}}
class PinnedHttpsAgent extends https.Agent{getName(options){return super.getName(options)+':'+options.pinnedAddress;}}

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
  if(message.type==='voice'){
    const spoken=Voice.publicText(message.meta?.transcript||message.content||'',{source:message.type}).replace(/\s+/g,' ').trim();
    if(!spoken)return '[语音]';
    const chars=[...spoken];
    return '[语音] '+(chars.length>80?chars.slice(0,80).join('')+'…':spoken);
  }
  if(message.type==='redpacket')return '[红包]';
  if(message.type==='transfer')return '[转账]';
  if(message.type==='forward')return '[聊天记录]';
  let text=Voice.publicText(String(message.content||''));
  if(message.sender==='system'&&message.meta?.kind==='pat'&&role){
    const prefix=[role.remark,role.name].filter(Boolean).flatMap(name=>['“'+name+'”',name]).find(name=>text.startsWith(name+'拍了拍'));
    if(prefix)text=text.slice(prefix.length);
  }
  const clean=text.replace(/\s+/g,' ').trim();
  if(!clean)return '收到一条新消息';
  const chars=[...clean];
  return chars.length>100?chars.slice(0,100).join('')+'…':clean;
}

function formatPushBody({count,lastMessage,role,preview}){
  if(!preview)return count>1?`收到 ${count} 条好友新消息`:'收到一条好友新消息';
  const snippet=Array.from(snippetForMessage(lastMessage,role)).slice(0,30).join('');
  return count>1?`[${count}条] ${snippet}`:snippet;
}

function totalVisibleUnread(state){
  return Notifications.conversationList(state).reduce((sum,item)=>item.muted?sum:Math.min(Number.MAX_SAFE_INTEGER,sum+item.unread),0);
}

function permissions(sub){
  const preview=sub.preview===1;
  // Older releases offered one explicit opt-in for both fields.
  return {preview,showName:sub.show_name===null?preview:sub.show_name===1};
}

function create({
  db,getMeta,setMeta,getState,getMessage,sessionValid,sessionScope,incomingAfter,
  hasActiveSse=()=>false,activeDevices,lastSseClosedAt=()=>0,
  fetch:fetchImpl,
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
      show_name INTEGER,
      created_at INTEGER NOT NULL,
      last_ok_at INTEGER,
      fail_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_web_push_session ON web_push_subscriptions(session_hash);
  `);
  if(!db.prepare('PRAGMA table_info(web_push_subscriptions)').all().some(column=>column.name==='show_name')){
    db.exec('ALTER TABLE web_push_subscriptions ADD COLUMN show_name INTEGER');
  }

  const selectAllStmt=db.prepare('SELECT * FROM web_push_subscriptions');
  const selectByEndpointStmt=db.prepare('SELECT * FROM web_push_subscriptions WHERE endpoint=?');
  const upsertStmt=db.prepare(`
    INSERT INTO web_push_subscriptions(endpoint,session_hash,device_id,p256dh,auth,preview,show_name,created_at,last_ok_at,fail_count)
    VALUES(?,?,?,?,?,?,?,?,NULL,0)
    ON CONFLICT(endpoint) DO UPDATE SET
      session_hash=excluded.session_hash,
      device_id=excluded.device_id,
      p256dh=excluded.p256dh,
      auth=excluded.auth,
      preview=excluded.preview,
      show_name=excluded.show_name,
      created_at=excluded.created_at,
      fail_count=0
  `);
  const deleteByDeviceStmt=db.prepare('DELETE FROM web_push_subscriptions WHERE session_hash=? AND device_id=?');
  const selectByDeviceStmt=db.prepare('SELECT * FROM web_push_subscriptions WHERE session_hash=? AND device_id=?');
  const restrictStmt=db.prepare('UPDATE web_push_subscriptions SET preview=?,show_name=? WHERE session_hash=? AND device_id=?');
  const deleteBySessionStmt=db.prepare('DELETE FROM web_push_subscriptions WHERE session_hash=?');
  const deleteByEndpointStmt=db.prepare('DELETE FROM web_push_subscriptions WHERE endpoint=?');
  const markOkStmt=db.prepare('UPDATE web_push_subscriptions SET last_ok_at=?, fail_count=0 WHERE endpoint=?');
  const markFailStmt=db.prepare('UPDATE web_push_subscriptions SET fail_count=fail_count+1 WHERE endpoint=?');

  const visibilityByDevice=new Map(); // `${sessionHash}\n${deviceId}` -> { tabs, updatedAt }
  const deviceWriteVersion=new Map();
  const batches=new Map(); // One set of message ids per endpoint and conversation, never cached plaintext.
  const retryTimers=new Map();
  const pending=new Set(),authorizations=new Map();
  const controller=new AbortController();
  const agentOptions={keepAlive:true,maxFreeSockets:8};
  const agents=fetchImpl?null:{http:new PinnedHttpAgent(agentOptions),https:new PinnedHttpsAgent(agentOptions)};
  let writeVersion=0;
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
    const generated=require('web-push').generateVAPIDKeys();
    setMeta(VAPID_META_KEY,JSON.stringify(generated));
    return generated;
  }

  function getPublicKey(){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    return ensureVapidKeys().publicKey;
  }
  function hasSubscription(auth,deviceId){
    return Boolean(auth?.hash&&DEVICE_ID_RE.test(deviceId)&&selectByDeviceStmt.get(auth.hash,deviceId));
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
    const family=net.isIP(hostname);
    let addresses=family?[{address:hostname,family}]:[];
    if(!family&&(!allowPrivateEndpoints||!fetchImpl)){
      let timer;
      try{
        addresses=await Promise.race([
          lookup(hostname,{all:true,verbatim:true}),
          new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('DNS_TIMEOUT')),5000);timer.unref();})
        ]);
      }catch{
        S.fail('无法解析推送服务地址',422,'PUSH_ENDPOINT_UNREACHABLE');
      }finally{
        clearTimeout(timer);
      }
      if(!addresses.length)S.fail('无法解析推送服务地址',422,'PUSH_ENDPOINT_UNREACHABLE');
    }
    if(!allowPrivateEndpoints&&addresses.some(({address})=>AI.privateAddress(address))){
      S.fail('推送地址指向私网或保留地址，已拒绝',422,'PUSH_ENDPOINT_PRIVATE');
    }
    return {href:url.href,url,addresses};
  }

  function nextDeviceSeq(key){
    const seq=++writeVersion;
    deviceWriteVersion.set(key,seq);
    return seq;
  }

  async function subscribe(auth,input){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    if(!S.obj(input))S.fail('推送订阅参数无效');
    const deviceId=S.text(input.deviceId,100);
    if(!DEVICE_ID_RE.test(deviceId))S.fail('设备标识无效');
    const key=auth.hash+'\n'+deviceId;
    deviceWriteVersion.delete(key); // Even an invalid replacement supersedes an older in-flight grant.
    const preview=input.preview===true;
    const legacy=!Object.hasOwn(input,'showName');
    const previous=selectByDeviceStmt.get(auth.hash,deviceId);
    if(previous){
      // Apply reductions before asynchronous endpoint validation, even when the
      // replacement is malformed or its DNS lookup fails. Expansions wait.
      const last=permissions(previous);
      const keepPreview=last.preview&&preview;
      const keepName=last.showName&&(legacy?preview:input.showName===true);
      if(keepPreview!==last.preview||keepName!==last.showName){
        restrictStmt.run(Number(keepPreview),legacy&&previous.show_name===null?null:Number(keepName),auth.hash,deviceId);
      }
    }
    const sub=input.subscription;
    if(!S.obj(sub)||!S.obj(sub.keys))S.fail('订阅信息不完整');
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

    const seq=nextDeviceSeq(key);
    try{
      const {href:endpoint}=await validateEndpoint(sub.endpoint);
      if(deviceWriteVersion.get(key)!==seq){
        const current=selectByDeviceStmt.get(auth.hash,deviceId);
        return current?{subscribed:true,...permissions(current)}:{subscribed:false};
      }
      // A still-open older tab may turn previews off, but its single toggle
      // must not undo an explicit decision made with the separate switches.
      const restricted=legacy&&previous?.show_name!=null;
      const allowPreview=preview&&(!restricted||previous.preview===1);
      const showName=legacy?(preview&&(!restricted||previous.show_name===1)):input.showName===true;
      // Keep one active subscription per (session, device) while also honoring endpoint primary key.
      deleteByDeviceStmt.run(auth.hash,deviceId);
      upsertStmt.run(endpoint,auth.hash,deviceId,p256dhBytes.toString('base64url'),authBytes.toString('base64url'),
        allowPreview?1:0,legacy&&!restricted?null:Number(showName),clock());
      ensureVapidKeys();
      return {subscribed:true,preview:allowPreview,showName};
    }finally{
      if(deviceWriteVersion.get(key)===seq)deviceWriteVersion.delete(key);
    }
  }

  function unsubscribe(auth,input){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    const deviceId=S.text(input?.deviceId,100);
    if(!DEVICE_ID_RE.test(deviceId))S.fail('设备标识无效');
    const key=auth.hash+'\n'+deviceId;
    nextDeviceSeq(key);
    deleteByDeviceStmt.run(auth.hash,deviceId);
    visibilityByDevice.delete(key);
    cancelQueuedPushes(auth.hash,deviceId);
    deviceWriteVersion.delete(key);
    return {subscribed:false};
  }

  async function sendTest(auth,input){
    if(localMode)S.fail('该功能需要连接服务器后使用',403,'LOCAL_MODE_SERVER_ONLY');
    const deviceId=S.text(input?.deviceId,100);
    if(!DEVICE_ID_RE.test(deviceId))S.fail('设备标识无效');
    const sub=selectByDeviceStmt.get(auth.hash,deviceId);
    if(!sub)S.fail('请先开启锁屏通知后再发送测试',409,'PUSH_NOT_SUBSCRIBED');
    let preview,badge;
    const result=await sendOnce(sub,fresh=>{
      preview=permissions(fresh).preview;
      badge=totalVisibleUnread(getState());
      return JSON.stringify({
        title:preview?'屁屁机 · 测试通知':'屁屁机',
        body:preview?'锁屏与横幅通知已生效，点击可直接回到聊天。':'收到一条测试通知（当前已开启隐私隐藏）',
        roleId:'',
        badge,
        revision:getState().revision,
        test:true,
        scope:sessionScope?.(fresh.session_hash),
      });
    },{allowRetry:false});
    if(result.gone)S.fail('当前设备的推送订阅已失效，请重新关闭再开启锁屏通知',409,'PUSH_SUBSCRIPTION_EXPIRED');
    if(!result.ok)S.fail('推送服务暂时繁忙，请稍后再试',502,'PUSH_TEST_FAILED');
    return {sent:true,preview,badge};
  }

  function getDeviceTabs(sessionHash,deviceId){
    const key=sessionHash+'\n'+deviceId;
    const entry=visibilityByDevice.get(key);
    if(!entry)return;
    const cutoff=clock()-VISIBILITY_TTL_MS;
    // One live stream may belong to a different, hidden tab. Expired tabs
    // do not suppress notifications. Keep the explicit empty set as evidence.
    for(const [tabId,tab] of entry.tabs){
      if(tab.updatedAt<cutoff)entry.tabs.delete(tabId);
    }
    return entry.tabs;
  }

  function reportVisibility(sessionHash,deviceId,hidden,{tabId,closed:tabClosed}={}){
    if(!sessionHash||typeof deviceId!=='string'||!DEVICE_ID_RE.test(deviceId))return;
    if(tabId===undefined&&tabClosed!==true)tabId='__default__';
    if(typeof tabId!=='string'||!TAB_ID_RE.test(tabId))return;
    const key=sessionHash+'\n'+deviceId;
    const tabs=getDeviceTabs(sessionHash,deviceId)||new Map();
    const now=clock();
    tabs.delete(tabId);
    if(tabClosed!==true){
      tabs.set(tabId,{hidden:Boolean(hidden),updatedAt:now});
      if(tabs.size>32)tabs.delete(tabs.keys().next().value);
    }
    visibilityByDevice.delete(key);
    visibilityByDevice.set(key,{tabs,updatedAt:now});
    if(visibilityByDevice.size>500){
      visibilityByDevice.delete(visibilityByDevice.keys().next().value);
    }
  }

  function hasVisibleTab(tabs){
    if(!tabs)return true;
    for(const tab of tabs.values())if(!tab.hidden)return true;
    return false;
  }

  function isActivelyForeground(sessionHash,deviceId){
    // A locked PWA can keep a stale HTTP socket. Count only visible UI
    // streams across this account, including another browser's login.
    if(activeDevices){
      for(const client of activeDevices()){
        if(hasVisibleTab(getDeviceTabs(client.hash,client.legacy?deviceId:client.deviceId)))return true;
      }
      return false;
    }
    return hasActiveSse(sessionHash)&&hasVisibleTab(getDeviceTabs(sessionHash,deviceId));
  }

  function graceRemainingMs(sessionHash,deviceId){
    if(hasActiveSse(sessionHash)||!hasVisibleTab(getDeviceTabs(sessionHash,deviceId)))return 0;
    const closedAt=lastSseClosedAt(sessionHash);
    return closedAt>0?Math.max(0,foregroundGraceMs-(clock()-closedAt)):0;
  }

  function isDeviceForeground(sessionHash,deviceId){
    return isActivelyForeground(sessionHash,deviceId)||graceRemainingMs(sessionHash,deviceId)>0;
  }

  function cancelQueuedPushes(sessionHash,deviceId){
    const matches=(hash,id)=>hash===sessionHash&&(deviceId===undefined||id===deviceId);
    for(const [key,batch] of batches){
      if(matches(batch.sessionHash,batch.deviceId)){
        clearTimeout(batch.timer);
        batches.delete(key);
      }
    }
    for(const [timer,sub] of retryTimers){
      if(matches(sub.session_hash,sub.device_id)){
        clearTimeout(timer);
        retryTimers.delete(timer);
      }
    }
  }

  function removeSession(hash){
    deleteBySessionStmt.run(hash);
    for(const key of visibilityByDevice.keys()){
      if(key.startsWith(hash+'\n'))visibilityByDevice.delete(key);
    }
    for(const key of deviceWriteVersion.keys()){
      if(key.startsWith(hash+'\n'))deviceWriteVersion.delete(key);
    }
    cancelQueuedPushes(hash);
  }

  function prune(){
    const rows=selectAllStmt.all();
    for(const row of rows){
      if(!sessionValid(row.session_hash))removeSession(row.session_hash);
    }
  }

  function currentSubscription(sub){
    const fresh=selectByEndpointStmt.get(sub.endpoint);
    return fresh?.session_hash===sub.session_hash&&fresh.device_id===sub.device_id?fresh:null;
  }

  function sameWrite(current,sub){
    return current?.created_at===sub.created_at&&current.p256dh===sub.p256dh&&current.auth===sub.auth
      &&current.preview===sub.preview&&current.show_name===sub.show_name;
  }

  function sendPinned({url,addresses},options){
    const secure=url.protocol==='https:';
    const targetAddress=addresses[0];
    const {body,headers,method,signal}=options;
    return new Promise((resolve,reject)=>{
      const req=(secure?https:http).request(url,{
        method,signal,headers:{...headers,'Content-Length':body.length},
        agent:secure?agents.https:agents.http,
        pinnedAddress:targetAddress.address,
        ...(secure&&!net.isIP(url.hostname.replace(/^\[|\]$/g,''))?{servername:url.hostname}:{}),
        lookup(hostname,options,callback){
          if(options.all)callback(null,[targetAddress]);
          else callback(null,targetAddress.address,targetAddress.family);
        },
      },res=>{
        const status=res.statusCode;
        res.on('error',reject);
        res.resume();
        if(status>=300&&status<400)reject(new Error('推送服务重定向已拒绝'));
        else resolve({ok:status>=200&&status<300,status,retryAfter:res.headers?.['retry-after']});
      });
      req.once('error',reject);
      req.end(body);
    });
  }

  function retryOnce(sub,buildOrPayload,retryAfter){
    if(closed||!currentSubscription(sub))return;
    // Retries re-run the payload builder, including privacy and read checks.
    let delay=retryDelayMs;
    if(retryAfter){
      const ms=/^\d+$/.test(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-clock();
      if(Number.isFinite(ms))delay=Math.max(delay,ms);
      if(delay>24*3600000)return;
    }
    const timer=setTimeout(()=>{
      retryTimers.delete(timer);
      if(closed)return;
      const fresh=currentSubscription(sub);
      if(!fresh||!sessionValid(fresh.session_hash)||isDeviceForeground(fresh.session_hash,fresh.device_id))return;
      const task=sendOnce(fresh,buildOrPayload,{allowRetry:false}).catch(onError);
      pending.add(task);
      task.finally(()=>pending.delete(task));
    },delay);
    timer.unref();
    retryTimers.set(timer,sub);
  }

  async function sendOnce(sub,buildOrPayload,{allowRetry=true}={}){
    const unsent={ok:false,status:0,gone:false};
    if(closed)return unsent;
    let target;
    try{
      target=await validateEndpoint(sub.endpoint);
    }catch(error){
      if(!closed&&currentSubscription(sub))recordFailure(sub,error);
      if(allowRetry&&error?.code==='PUSH_ENDPOINT_UNREACHABLE')retryOnce(sub,buildOrPayload);
      return unsent;
    }
    if(closed)return unsent;
    const fresh=currentSubscription(sub);
    if(!fresh||!sessionValid(fresh.session_hash))return unsent;
    const payloadJson=typeof buildOrPayload==='function'?buildOrPayload(fresh):buildOrPayload;
    if(payloadJson===null)return unsent;
    sub=fresh;

    let response;
    try{
      const vapidKeys=ensureVapidKeys();
      // Generate a standards-compliant request, then keep the validated
      // address pinned for the actual POST, including on retries.
      const {headers,body}=require('web-push').generateRequestDetails({
        endpoint:target.href,keys:{p256dh:sub.p256dh,auth:sub.auth}
      },payloadJson,{TTL:86400,urgency:'high',contentEncoding:'aes128gcm',
        vapidDetails:{subject:'mailto:noreply@example.com',...vapidKeys}});
      const cacheKey=target.url.origin+'\n'+vapidKeys.publicKey;
      const previous=authorizations.get(cacheKey),now=clock();
      if(previous&&now>=previous.created&&now-previous.created<3600000)headers.Authorization=previous.header;
      else{
        authorizations.set(cacheKey,{header:headers.Authorization,created:now});
        if(authorizations.size>64)authorizations.delete(authorizations.keys().next().value);
      }
      const request={method:'POST',redirect:'error',headers,body,
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])};
      response=await (fetchImpl?fetchImpl(target.href,request):sendPinned(target,request));
    }catch(error){
      if(!closed)recordFailure(sub,error);
      if(allowRetry)retryOnce(sub,buildOrPayload);
      return unsent;
    }
    try{await response.body?.cancel?.();}catch{}
    const status=response.status;
    const result={ok:response.ok,status,gone:status===404||status===410};
    if(closed)return result;
    const current=currentSubscription(sub);
    if(result.ok){
      if(sameWrite(current,sub))markOkStmt.run(clock(),sub.endpoint);
      return result;
    }
    if(result.gone){
      if(sameWrite(current,sub))deleteByEndpointStmt.run(sub.endpoint);
      return result;
    }
    if(allowRetry&&current&&(status===429||status>=500&&status<600)){
      retryOnce(sub,buildOrPayload,response.retryAfter??response.headers?.get?.('retry-after'));
    }else{
      recordFailure(sub,new Error('HTTP '+status));
    }
    return result;
  }

  function recordFailure(sub,error){
    onError(error);
    const current=currentSubscription(sub);
    if(!sameWrite(current,sub))return;
    markFailStmt.run(sub.endpoint);
    // Transient network and gateway outages do not invalidate the browser's
    // subscription. Only a confirmed 404/410 from the provider removes it.
  }

  function buildBatchPayload(batch,sub){
    if(isActivelyForeground(sub.session_hash,sub.device_id))return null;
    const state=getState();
    const role=Notifications.conversationList(state).find(item=>item.id===batch.roleId);
    if(!role||role.muted||!(role.unread>0))return null;
    const rawRole=(state.roles||[]).find(item=>item.id===batch.roleId)||role;
    let latestMessage,count=0;
    // This runs again after endpoint validation and before each retry. Never
    // substitute a removed, recalled, suppressed or read message from memory.
    for(const id of batch.ids){
      const message=getMessage?getMessage(id):state.messages?.find(item=>item.id===id);
      if(!message||message.roleId!==role.id||!Notifications.isIncoming(message))continue;
      if(incomingAfter&&incomingAfter(role.id,id,role.unread)>=role.unread)continue;
      latestMessage=message;
      count++;
    }
    if(!latestMessage)return null;
    const {preview,showName}=permissions(sub);
    const badge=totalVisibleUnread(state);
    return JSON.stringify({
      title:showName?(rawRole.remark||rawRole.name||'收到新消息'):'收到新消息',
      body:preview?formatPushBody({count:Math.min(count,role.unread),lastMessage:latestMessage,role:rawRole,preview}):showName?'收到新消息':'',
      ...(showName&&preview&&typeof rawRole.avatar==='string'&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp|gif)$/.test(rawRole.avatar)?{avatar:rawRole.avatar}:{}),
      preview,showName,scope:sessionScope?.(sub.session_hash),
      roleId:role.id,
      messageId:latestMessage.id,
      revision:state.revision,
      badge,
    });
  }

  function scheduleBatch(key,batch,delay){
    clearTimeout(batch.timer);
    batch.sendAt=clock()+delay;
    batch.timer=setTimeout(()=>flushBatch(key),delay);
    batch.timer.unref();
    batches.set(key,batch);
  }

  function flushBatch(key){
    const batch=batches.get(key);
    if(!batch)return;
    batches.delete(key);
    if(closed)return;
    const sub=selectByEndpointStmt.get(batch.endpoint);
    if(sub?.session_hash!==batch.sessionHash||sub.device_id!==batch.deviceId)return;
    if(!sessionValid(sub.session_hash)){
      removeSession(sub.session_hash);
      return;
    }
    if(isActivelyForeground(sub.session_hash,sub.device_id))return;
    const graceMs=graceRemainingMs(sub.session_hash,sub.device_id);
    if(graceMs>0){
      scheduleBatch(key,batch,graceMs+GRACE_BUFFER_MS);
      return;
    }
    const task=sendOnce(sub,fresh=>buildBatchPayload(batch,fresh)).catch(onError);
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
      const entry=perRole.get(message.roleId)||new Set();
      entry.add(message.id);
      perRole.set(message.roleId,entry);
    }
    if(!perRole.size)return;

    for(const sub of subs){
      if(!sessionValid(sub.session_hash)){
        removeSession(sub.session_hash);
        continue;
      }
      if(isActivelyForeground(sub.session_hash,sub.device_id))continue;
      const graceMs=graceRemainingMs(sub.session_hash,sub.device_id);
      const delay=graceMs>0?Math.max(coalesceMs,graceMs+GRACE_BUFFER_MS):coalesceMs;
      for(const [roleId,info] of perRole){
        const key=sub.endpoint+'\n'+roleId;
        const existing=batches.get(key);
        if(existing?.sessionHash===sub.session_hash&&existing.deviceId===sub.device_id){
          for(const id of info)existing.ids.add(id);
          if(graceMs>0&&existing.sendAt<clock()+graceMs+GRACE_BUFFER_MS)scheduleBatch(key,existing,delay);
        }else{
          clearTimeout(existing?.timer);
          const batch={
            endpoint:sub.endpoint,
            sessionHash:sub.session_hash,
            deviceId:sub.device_id,
            roleId,
            ids:new Set(info),
          };
          scheduleBatch(key,batch,delay);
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
    for(const timer of retryTimers.keys())clearTimeout(timer);
    retryTimers.clear();
    deviceWriteVersion.clear();
    controller.abort();
    if(agents)for(const agent of Object.values(agents))agent.destroy();
    await flush();
  }

  return {
    getPublicKey,
    hasSubscription,
    subscribe,
    unsubscribe,
    sendTest,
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
