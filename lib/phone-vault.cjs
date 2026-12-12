// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const crypto=require('node:crypto');
const prefix='phone-v1:';
// Only the paired Android profile has this vault. Its wrapping secret comes
// from Android Keystore, never from a page or a remote response.
function create(profile){
  if(!profile)return;
  if(!/^[a-f0-9]{64}$/.test(profile.key))throw Error('无法打开手机资料');
  const key=Buffer.from(profile.key,'hex');
  const recent=new Map();
  function encode(value,aad){
    const cached=recent.get(aad);
    if(cached?.value===value)return cached.encrypted;
    const nonce=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,nonce);
    cipher.setAAD(Buffer.from(aad));
    const data=Buffer.concat([nonce,cipher.update(value,'utf8'),cipher.final(),cipher.getAuthTag()]);
    const encrypted=prefix+data.toString('base64');
    recent.set(aad,{value,encrypted});return encrypted;
  }
  function decode(value,aad){
    if(!value.startsWith(prefix))throw Error('本机模型配置未加密，已停止加载');
    const cached=recent.get(aad);
    if(cached?.encrypted===value)return cached.value;
    const data=Buffer.from(value.slice(prefix.length),'base64');
    const decipher=crypto.createDecipheriv('aes-256-gcm',key,data.subarray(0,12));
    decipher.setAAD(Buffer.from(aad));decipher.setAuthTag(data.subarray(-16));
    const plain=Buffer.concat([decipher.update(data.subarray(12,-16)),decipher.final()]).toString();
    recent.set(aad,{value:plain,encrypted:value});return plain;
  }
  function transform(state,apply){
    for(const source of state.settings?.ai?.sources||[]){
      if(source.key)source.key=apply(source.key,JSON.stringify([profile.installationId,source.id,source.baseUrl,'source']));
      if(source.overrideKey?.key)source.overrideKey.key=apply(source.overrideKey.key,JSON.stringify([profile.installationId,source.id,source.overrideKey.destination,'override']));
    }
  }
  return {seal:state=>transform(state,encode),open:state=>transform(state,decode),close(){recent.clear();key.fill(0);}};
}
module.exports={create};
