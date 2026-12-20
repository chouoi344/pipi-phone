// SPDX-License-Identifier: MIT
'use strict';
const {createHash}=require('node:crypto');
const {fail}=require('../state.cjs');

// Local writes claim and finish inside mutate(). A provider request commits
// the claim before awaiting the network, so even a crash cannot resubmit it.
function claim(services,type,payload,scope=''){
  const {db}=services,requestId=payload?.requestId;
  if(typeof requestId!=='string'||!/^[-\w]{8,100}$/.test(requestId))fail('缺少有效的提交编号，请刷新页面后重试');
  const epoch=services.getMeta('chatEpoch'),id=scope+requestId;
  const signature=createHash('sha256').update(JSON.stringify([type,payload])).digest('hex');
  if(!db.prepare('INSERT OR IGNORE INTO draft_receipts(epoch,id,signature) VALUES(?,?,?)').run(epoch,id,signature).changes){
    const row=db.prepare('SELECT signature,result FROM draft_receipts WHERE epoch=? AND id=?').get(epoch,id);
    if(row.signature!==signature)fail('提交编号已用于其他内容',409,'DRAFT_CHANGED');
    return {replayed:true,result:JSON.parse(row.result)};
  }
  return {replayed:false,finish(result){
    db.prepare('UPDATE draft_receipts SET result=? WHERE epoch=? AND id=?').run(JSON.stringify(result),epoch,id);
  },rejectUnconfirmed(){
    db.prepare('DELETE FROM draft_receipts WHERE epoch=? AND id=? AND result IS NULL').run(epoch,id);
  }};
}
module.exports={claim};
