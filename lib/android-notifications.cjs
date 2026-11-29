// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const S=require('./state.cjs');
const Time=require('./engine/time.cjs');
const Voice=require('./engine/modules/voice.cjs');
const lifetimeMs=60*60*1000;
const isIncoming=message=>message.status==='sent'&&(message.sender==='assistant'||message.sender==='system'&&message.meta?.kind==='pat'&&message.meta.author===message.roleId);

function conversationList(state,now){
  const outreach=require('./engine/registry.cjs').values(state,'outreach');
  const quiet=outreach?.quietHoursEnabled&&Time.quiet(outreach,now,state.settings.timezone||'UTC');
  return state.roles.map(role=>({id:role.id,name:role.remark||role.name,unread:role.unread,muted:Boolean(role.muted||role.permissions?.blocked||role.deleted||quiet)}));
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
function previewText(message){
  const labels={image:'[图片]',sticker:'[表情]',transfer:'[转账]',redpacket:'[红包]'};
  if(message.type==='image'&&message.meta?.stickerId)return '[表情]';
  if(labels[message.type])return labels[message.type];
  const text=Voice.publicText(message.type==='voice'?(message.meta?.transcript||message.content||'语音消息'):message.content).replace(/\s+/g,' ');
  if(text.length<=160)return text||'收到一条消息';
  let clipped=text.slice(0,159);if(/[\uD800-\uDBFF]$/.test(clipped))clipped=clipped.slice(0,-1);return clipped+'…';
}
function render(state,cursor,now,preview){
  const conversations=conversationList(state,now);
  if(preview)for(const role of conversations){const avatar=state.roles.find(value=>value.id===role.id)?.avatar;if(typeof avatar==='string'&&/^\/api\/media\/[a-f0-9]{32,64}\.(?:png|jpe?g|webp|gif)$/.test(avatar))role.avatar=avatar;}
  const roles=new Map(conversations.map(role=>[role.id,role]));
  const seen=new Set(cursor?.ids);
  const inbound=state.messages.filter(isIncoming);
  const messages=cursor?inbound.filter(message=>{
    const role=roles.get(message.roleId);
    return role&&!role.muted&&role.unread>0&&message.createdAt+ lifetimeMs>now&&message.createdAt<=now&&
      (message.createdAt>cursor.at||message.createdAt===cursor.at&&!seen.has(message.id));
  }).map(message=>({id:message.id,roleId:message.roleId,createdAt:message.createdAt,expiresAt:message.createdAt+lifetimeMs,...(preview?{preview:previewText(message)}:{})})):[];
  return {
    revision:state.revision,
    cursor:Buffer.from(JSON.stringify({at:now,ids:inbound.filter(message=>message.createdAt===now).map(message=>message.id)})).toString('base64url'),
    conversations,messages
  };
}
function view(state,encoded,now=Date.now(),{preview=false}={}){return render(state,decodeCursor(encoded),now,preview);}
function read(db,encoded,now=Date.now(),{preview=false}={}){
  const cursor=decodeCursor(encoded),nested=db.isTransaction;
  if(!nested)db.exec('BEGIN');
  try{
    const state=S.defaults(JSON.parse(db.prepare('SELECT json FROM app WHERE id=1').get().json));
    if(db.prepare("SELECT value FROM meta WHERE key='messagesStorageVersion'").get()?.value==='table-v1'){
      const since=cursor?Math.max(cursor.at,now-lifetimeMs):now,rows=db.prepare("SELECT json FROM messages WHERE role_id=? AND created_at>=? AND created_at<=? AND status='sent' AND sender IN ('assistant','system') ORDER BY seq");
      state.messages=[];for(const role of state.roles)for(const row of rows.all(role.id,since,now))state.messages.push(JSON.parse(row.json));
    }
    const result=render(state,cursor,now,preview);if(!nested)db.exec('COMMIT');return result;
  }catch(error){if(!nested&&db.isTransaction)db.exec('ROLLBACK');throw error;}
}
module.exports={view,read,lifetimeMs,isIncoming,conversationList};
