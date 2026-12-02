// SPDX-License-Identifier: MIT
'use strict';
function create({
  fail,find,text,
}){
  return function apply(s,type,p,now){
    switch(type){
      case 'wallet.transfer':{
        const requestId=text(p.requestId,100);
        if(!/^[\w-]{8,100}$/.test(requestId))fail('请提供有效 requestId');
        require('../engine/actions.cjs').transfer(s,p.roleId,{...p,requestId},'user',require('../engine/registry.cjs').values(s,'actions'));
        break;
      }
      case 'wallet.handle':{
        const transaction=find(s.wallet.transactions,text(p.id,100),'红包或转账');
        if(p.roleId!==undefined&&p.roleId!==transaction.roleId)fail('红包或转账不属于当前会话');
        require('../engine/actions.cjs').settle(s,transaction.id,p.action,'user',transaction.roleId);
        break;
      }
      default:return false;
    }
    return true;
  };
}
module.exports={create};
