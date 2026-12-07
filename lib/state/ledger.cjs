// SPDX-License-Identifier: MIT
'use strict';
function create({
  find,ledger,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'ledger.save':{
        const old=p.id?find(s.ledger,p.id):null;
        const n=ledger(p,old||{});
        if(old)Object.assign(old,n);
        else s.ledger.push(n);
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
