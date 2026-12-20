// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {createHash}=require('node:crypto');
const S=require('../state.cjs');

// Both lookup and save run inside mutate's BEGIN IMMEDIATE. Keep only IDs and
// import counters in results, never a copy of a friend's data or a deleted card.
function receipt({db,getMeta},key,signature){
  const epoch=getMeta('chatEpoch'),id=JSON.stringify(key);
  const row=db.prepare('SELECT signature,result FROM draft_receipts WHERE epoch=? AND id=?').get(epoch,id);
  if(row&&row.signature!==signature)S.fail('这份草稿已提交过其他内容，请刷新后核对',409,'DRAFT_CHANGED');
  return {prior:row&&JSON.parse(row.result),save(result){
    db.prepare('INSERT INTO draft_receipts(epoch,id,signature,result) VALUES(?,?,?,?)').run(epoch,id,signature,JSON.stringify(result));
  }};
}
function draft(services,type,requestId,payload,roleId=''){
  if(requestId===undefined)return; // Old clients can still save, without retry protection.
  if(typeof requestId!=='string'||!/^[-\w]{8,100}$/.test(requestId))S.fail('提交编号无效');
  const signature=createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  return receipt(services,[type,roleId,requestId],signature);
}
function manualMemory(services,body){
  // The old form has no category, importance or lock fields. First write wins.
  return draft(services,'memory.save',body.requestId,S.text(body.content,12000).trim(),S.text(body.roleId,100));
}
// Object IDs are immutable. A successful removal, unlike a missing object,
// is proof that this exact deletion can be acknowledged again.
function removal(services,type,id){
  return receipt(services,['removed',type,id],'');
}
function checkOwner(owner,roleId,label){
  if(!owner)S.fail(label+'不存在，请刷新后核对',404,'NOT_FOUND');
  if(roleId!==undefined&&roleId!==owner)S.fail(label+'不属于当前好友，请刷新后核对',409,'ROLE_MISMATCH');
}
function deleteMemory(services,state,roleId,id){
  const MS=require('../engine/memory-store.cjs'),dir=services.dataDir;
  const deleted=removal(services,'memory',id);
  const owner=MS.cardOwner(dir,state,id);
  checkOwner(owner??deleted.prior?.roleId,roleId,'记忆');
  if(!owner)return {deleted:true,alreadyDeleted:true};
  if(!MS.deleteCard(dir,state,owner,id))S.fail('记忆不存在，请刷新后核对',404,'NOT_FOUND');
  if(!deleted.prior)deleted.save({roleId:owner});
  return {deleted:true};
}
module.exports={draft,manualMemory,removal,checkOwner,deleteMemory};
