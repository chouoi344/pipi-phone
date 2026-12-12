// SPDX-License-Identifier: MIT
'use strict';
function create({
  fail,find,ledger,text,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'ledger.save':{
        const old=p.id?find(s.ledger,p.id):null;
        const n=ledger(p,old||{});
        if(old)Object.assign(old,n);
        else{
          // Reuse the draft identity after a lost receipt, including after backup restore.
          if(p.requestId!==undefined){
            const key=text(p.requestId,90);
            if(!/^[\w-]{8,90}$/.test(key))fail('账目提交编号无效');
            n.id='ledger-'+key;
            const existing=s.ledger.find(row=>row.id===n.id);
            if(existing){
              if(Object.keys(n).some(k=>existing[k]!==n[k]))fail('这笔账目已保存，请回到账本编辑',409,'LEDGER_ALREADY_SAVED');
              break;
            }
          }
          s.ledger.push(n);
        }
        break;
      }
      case 'ledger.delete':find(s.ledger,p.id);
      s.ledger=s.ledger.filter(x=>x.id!==p.id);
      break;
      default:return false;
    }
    return true;
  };
}
module.exports={create};
