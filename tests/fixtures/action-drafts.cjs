// SPDX-License-Identifier: MIT
'use strict';
const {randomUUID}=require('node:crypto');
function conversation(state,roleId){
  return {roleId,requestId:randomUUID(),
    throughMessageId:state.messages.findLast(m=>m.roleId===roleId)?.id??null,
    throughPaymentId:state.wallet.transactions.findLast(t=>t.roleId===roleId)?.id??null};
}
function receiptStore(t){
  const db=new (require('node:sqlite').DatabaseSync)(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE draft_receipts(epoch TEXT,id TEXT,signature TEXT,result TEXT,PRIMARY KEY(epoch,id))');
  return {db,getMeta:()=> 'test-epoch'};
}
module.exports={conversation,receiptStore};
