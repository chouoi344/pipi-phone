// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Loopback only. The app-private SQLite store survives a random port change.
// The parent route has already verified the local gate, session and CSRF.
const S=require('./state.cjs');
function create(services){
  const {db,installationId,getMeta,androidSessionScope,transaction}=services;
  db.exec('CREATE TABLE IF NOT EXISTS local_outbox(scope TEXT,role TEXT,id TEXT,stamp TEXT NOT NULL,json TEXT NOT NULL, PRIMARY KEY(scope,role,id)) WITHOUT ROWID');
  return (auth,command)=>{
    const mode=services.options.phoneProfile?'paired':'local';
    const scope=JSON.stringify([mode,installationId,getMeta('phoneProfile')||'',androidSessionScope(auth.hash),getMeta('chatEpoch')]);
    if(command.namespace!==scope)S.fail('本机资料已变化，请重新打开聊天。',409,'SESSION_CHANGED');
    const {op,roleId,id,previous,stamp,row}=command;
    if(['review','recover','discard'].includes(op)){
      const profile=getMeta('phoneProfile'),epoch=getMeta('chatEpoch');
      if(op==='review'&&!getMeta('phoneOwner'))return [];
      if(mode!=='paired'||!profile||!epoch||auth.hash!==getMeta('phoneActivation')||
         getMeta('phoneOwner')!==services.digest(profile+'\n'+services.options.phoneProfile.key))
        S.fail('请重新核验配对资料',403,'PHONE_MISMATCH');
      return transaction(()=>{
        const roles=new Set(services.readMeta().roles.filter(r=>!r.deleted&&!r.permissions?.blocked).map(r=>r.id));
        const rows=db.prepare(`SELECT scope,role,id,stamp,json_extract(json,'$.text') AS text,
          json_type(json,'$.image') AS image,json_type(json,'$.audio') AS audio FROM local_outbox
          WHERE scope<>? AND json_extract(scope,'$[0]')='paired' AND json_extract(scope,'$[1]')=?
            AND json_extract(scope,'$[2]')=? AND json_extract(scope,'$[4]')=?
            AND NOT EXISTS(SELECT 1 FROM chat_receipts c WHERE c.id=local_outbox.id)`)
          .all(scope,installationId,profile,epoch).filter(r=>roles.has(r.role));
        if(op==='review')return rows.map(r=>({roleId:r.role,id:r.id,stamp:r.stamp,text:r.text||'',
          media:r.audio?'语音':r.image?'图片':''}));
        const source=rows.find(r=>r.id===id&&r.role===roleId&&r.stamp===stamp);
        if(!source)S.fail('草稿或会话已变化',409,'SESSION_CHANGED');
        if(op==='discard')return !!db.prepare('DELETE FROM local_outbox WHERE scope=? AND role=? AND id=? AND stamp=?').run(source.scope,roleId,id,stamp).changes;
        return !!db.prepare(`UPDATE OR IGNORE local_outbox SET scope=?,json=json_set(json,'$.phase','unknown','$.error','已恢复，请核对后手动发送')
          WHERE scope=? AND role=? AND id=? AND stamp=?`).run(scope,source.scope,roleId,id,stamp).changes;
      });
    }
    if(op==='list')return db.prepare('SELECT json FROM local_outbox WHERE scope=?').all(scope).map(r=>JSON.parse(r.json));
    if(typeof roleId!=='string'||!roleId||roleId.length>100)S.fail('请求无效');
    if(op==='clear'){db.prepare('DELETE FROM local_outbox WHERE scope=? AND role=?').run(scope,roleId);return true;}
    if(typeof id!=='string'||!/^[-\w]{8,100}$/.test(id))S.fail('请求无效');
    const remove=db.prepare('DELETE FROM local_outbox WHERE scope=? AND role=? AND id=?');
    if(op==='remove')return !!remove.run(scope,roleId,id).changes;
    if(id.startsWith('p2_')&&!id.startsWith('p2_'+getMeta('chatEpoch')+'_'))S.fail('本机资料已变化，请核对消息。',409,'CHAT_RESTORED');
    if(op!=='put'||!row||row.roleId!==roleId||row.requestId!==id||typeof row.stamp!=='string'||row.stamp.length>100)S.fail('请求无效');
    S.role(services.readMeta(),roleId);
    const safe={};
    for(const key of ['roleId','requestId','client_msg_id','text','image','quote','stickerId','audio','durationMs','order','stamp','phase','automatic','retryCount','retryAt','error','uploadedImage','uploadedAudio','uploadedThumb','uploadedModel','editId','failureId','keepMedia','keepQuote']){
      if(['string','number','boolean'].includes(typeof row[key]))safe[key]=row[key];
    }
    if(row.imageMeta)safe.imageMeta=Object.fromEntries(['thumb','modelImage'].filter(k=>typeof row.imageMeta[k]==='string').map(k=>[k,row.imageMeta[k]]));
    return transaction(()=>{
      const current=db.prepare('SELECT stamp FROM local_outbox WHERE scope=? AND role=? AND id=?').get(scope,roleId,previous||id);
      if((current?.stamp||'')!==(stamp||'')||previous&&!current)return false;
      if(current)remove.run(scope,roleId,previous||id);
      db.prepare('INSERT INTO local_outbox VALUES(?,?,?,?,?)').run(scope,roleId,id,row.stamp,JSON.stringify(safe));
      return true;
    });
  };
}
module.exports={create};
