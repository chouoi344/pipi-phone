// SPDX-License-Identifier: MIT
'use strict';
function create(services){
  const {
    assertWritable,authorized,body,json,rate,updates,
  }=services;
  async function getUpdatesStatus(res){
    return json(res,200,await updates.status());
  }
  async function getUpdatesCheck(res,clientAddress,u){
    rate('update-check:'+clientAddress,15);
    return json(res,200,await updates.check({force:u.searchParams.get('refresh')==='1'}));
  }
  async function postUpdatesInstall(req,res,clientAddress){
    rate('update-install:'+clientAddress,6);
    const input=await body(req,4096);authorized(req,true);assertWritable();
    return json(res,202,await updates.request(input));
  }
  return {
    getUpdatesStatus,getUpdatesCheck,postUpdatesInstall,
  };
}
module.exports={create};
