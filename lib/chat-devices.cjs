// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Shared across login sessions. Native notification transport and its WebView
// share a device slot but must not disconnect one another.
function create(clients){
  const accounts=new Map();
  function remove(client){
    clients.delete(client);
    const devices=accounts.get(client.userId),slot=devices?.get(client.deviceId);
    if(slot?.[client.role]!==client)return;
    delete slot[client.role];
    if(!slot.ui&&!slot.notify)devices.delete(client.deviceId);
    if(!devices.size)accounts.delete(client.userId);
  }
  function retire(client,event){
    if(!client)return;
    if(!client.res.destroyed&&!client.res.writableEnded)
      client.res.end('event: '+event+'\ndata: {}\n\n');
    remove(client);
  }
  function touch(userId,deviceId,hash){
    const devices=accounts.get(userId),slot=devices?.get(deviceId);
    if(!slot||slot.ui?.hash!==hash&&slot.notify?.hash!==hash)return;
    devices.delete(deviceId);devices.set(deviceId,slot);
  }
  function add(client){
    const {userId,deviceId,role}=client;
    const devices=accounts.get(userId)||new Map();
    for(const slot of [...devices.values()])for(const item of Object.values(slot)){
      if(item.res.destroyed||item.res.writableEnded)remove(item);
    }
    const slot=devices.get(deviceId)||{};
    if(!devices.has(deviceId)&&devices.size>=8){
      const oldest=devices.values().next().value;
      for(const item of Object.values(oldest))retire(item,'kicked');
    }
    retire(slot[role],'replaced');
    slot[role]=client;
    accounts.set(userId,devices);devices.set(deviceId,slot);
    clients.add(client);touch(userId,deviceId,client.hash);
  }
  return {add,remove,touch};
}
module.exports={create};
