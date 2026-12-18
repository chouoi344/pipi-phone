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
    for(const key of ['roleId','requestId','text','image','quote','stickerId','audio','durationMs','order','stamp','phase','error','uploadedImage','uploadedAudio','uploadedThumb','uploadedModel','editId','failureId','keepMedia','keepQuote']){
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
