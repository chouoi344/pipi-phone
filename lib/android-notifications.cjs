// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('./state.cjs');
const Voice=require('./engine/modules/voice.cjs');
const lifetimeMs=60*60*1000;
const isIncoming=message=>message.status==='sent'&&(message.sender==='assistant'||message.sender==='system'&&message.meta?.kind==='pat'&&message.meta.author===message.roleId);

function safeUnread(value){
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>0?value:0;
}

function conversationList(state){
  return state.roles.map(role=>({id:role.id,name:role.remark||role.name,unread:role.manualUnread?0:safeUnread(role.unread),muted:Boolean(role.muted||role.permissions?.blocked||role.deleted)}));
}

// A cursor also remembers IDs at its timestamp: two messages committed in the
// same millisecond must not disappear or be shown twice after reconnecting.
function decodeCursor(encoded){
  let cursor;
  if(encoded!==null){
    if(encoded.length>65536||!/^[A-Za-z0-9_-]+$/.test(encoded))S.fail('通知游标无效');
    try{cursor=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8'));}
    catch{S.fail('通知游标无效');}
    if(!cursor||!Number.isSafeInteger(cursor.at)||cursor.at<0||!Array.isArray(cursor.ids)||cursor.ids.some(id=>typeof id!=='string'||id.length>100))S.fail('通知游标无效');
  }
  return cursor;
}
function previewText(message,role){
  const labels={image:'[图片]',sticker:'[表情]',voice:'[语音]',transfer:'[转账]',redpacket:'[红包]',forward:'[聊天记录]'};
  if(message.type==='image'&&message.meta?.stickerId)return '[表情]';
  if(labels[message.type])return labels[message.type];
  let raw=Voice.publicText(message.content,{source:message.type});
  if(message.sender==='system'&&message.meta?.kind==='pat'&&role){
    const prefix=[role.remark,role.name].filter(Boolean).flatMap(name=>['“'+name+'”',name]).find(name=>raw.startsWith(name+'拍了拍'));
    if(prefix)raw=raw.slice(prefix.length);
  }
  const text=raw.replace(/\s+/g,' ').trim();
  if(text.length<=160)return text||'你收到了一条新消息';
  let clipped=text.slice(0,159);if(/[\uD800-\uDBFF]$/.test(clipped))clipped=clipped.slice(0,-1);return clipped+'…';
}
function render(state,cursor,now,{preview=false,name,stack=false}={}){
  // Older clients always require a name, but only request avatars with previews.
  // New clients opt in to names and message text independently.
  const conversations=conversationList(state);
  for(const [index,role] of conversations.entries()){
    if(name===false){delete role.name;continue;}
    if(name!==true&&!preview)continue;
    const avatar=state.roles[index].avatar;
    if(typeof avatar==='string'&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp|gif)$/.test(avatar))role.avatar=avatar;
  }
  const roles=new Map(conversations.map(role=>[role.id,role]));
  const rawRoles=new Map(state.roles.map(role=>[role.id,role]));
  const seen=new Set(cursor?.ids);
  // Read receipts are in commit order. Apply the unread boundary BEFORE
  // testing timestamps, so a read message can't ride along with a newer one.
  const left=new Map(conversations.map(row=>[row.id,row.muted?0:row.unread]));
  const sameTime=[],messages=[];
  if(stack)for(const role of conversations)role.unreadIds=[];
  for(let i=state.messages.length-1;i>=0;i--){
    const message=state.messages[i];
    if(!isIncoming(message))continue;
    const {id,roleId,createdAt}=message;
    // A server reply can arrive after a poll even when its original time
    // precedes that poll. Never extend the original preview lifetime.
    const receivedAt=message[Symbol.for('pipi.receivedAt')]||createdAt;
    if(receivedAt===now)sameTime.push(id);
    const remaining=left.get(roleId);
    if(!remaining)continue;
    left.set(roleId,remaining-1);
    if(createdAt>now)continue;
    const role=roles.get(roleId);
    if(stack&&role.unreadIds.length<6)role.unreadIds.push(id);
    if(!cursor||receivedAt<cursor.at||receivedAt===cursor.at&&seen.has(id))continue;
    if(createdAt+lifetimeMs<=now){
      // Old messages never replay a preview or a ring. A new client may
      // restore just one generic silent card per still-unread conversation.
      if(stack&&role.unreadIds[0]===id)role.quietThrough=id;
      continue;
    }
    if(!stack||role.unreadIds.includes(id))
      messages.push({id,roleId,createdAt,expiresAt:createdAt+lifetimeMs,...(preview?{preview:previewText(message,rawRoles.get(roleId))}:{})});
  }
  messages.reverse();
  return {
    revision:state.revision,
    cursor:Buffer.from(JSON.stringify({at:now,ids:sameTime.reverse()})).toString('base64url'),
    conversations,messages
  };
}
function view(state,encoded,now=Date.now(),options){return render(state,decodeCursor(encoded),now,options);}
function read(db,encoded,now=Date.now(),options){
  const cursor=decodeCursor(encoded),nested=db.isTransaction;
  if(!nested)db.exec('BEGIN');
  try{
    const state=S.defaults(JSON.parse(db.prepare('SELECT json FROM app WHERE id=1').get().json));
    if(db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value==='table-v1'){
      const tracked=options?.paired&&db.prepare("SELECT value FROM meta WHERE key='phoneUnreadV1'").get();
      const serverJournal=!options?.paired&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='phone_log'").get();
      const rows=db.prepare(`SELECT json FROM messages WHERE role_id=? AND status='sent' AND
        (sender='assistant' OR (sender='system' AND json_extract(json,'$.meta.kind')='pat' AND json_extract(json,'$.meta.author')=role_id))
        ${serverJournal?'AND NOT EXISTS(SELECT 1 FROM phone_log l WHERE l.id=messages.id AND l.received=-2)':''}
        ${tracked?'AND EXISTS(SELECT 1 FROM phone_unread u WHERE u.id=messages.id)':''}
        ${options?.paired?"AND NOT EXISTS(SELECT 1 FROM phone_log l WHERE l.id=messages.id AND l.received IN (-1,-3))":''}
        ORDER BY seq DESC LIMIT ?`);
      const same=db.prepare("SELECT json FROM messages WHERE role_id=? AND created_at=? AND status='sent' AND sender IN ('assistant','system') ORDER BY seq");
      state.messages=[];
      const delivery=options?.paired?db.prepare('SELECT received FROM phone_log WHERE id=?'):null;
      for(const role of conversationList(state)){
        const limit=role.muted?0:options?.stack?Math.min(role.unread,6):cursor?role.unread:0;
        if(limit){
          for(const row of rows.all(role.id,limit).reverse()){
            const message=JSON.parse(row.json),at=delivery?.get(message.id)?.received;
            if(at>1)message[Symbol.for('pipi.receivedAt')]=at;
            state.messages.push(message);
          }
        }else{
          for(const row of same.all(role.id,now))state.messages.push(JSON.parse(row.json));
        }
      }
    }
    const result=render(state,cursor,now,options);if(!nested)db.exec('COMMIT');return result;
  }catch(error){if(!nested&&db.isTransaction)db.exec('ROLLBACK');throw error;}
}
module.exports={view,read,lifetimeMs,isIncoming,conversationList};
