// SPDX-License-Identifier: MIT
'use strict';
const crypto=require('node:crypto');
const PREFIX='PIPI-P1-';
function normalizeInstallationId(value){
  if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))return null;
  return value.toLowerCase();
}
function normalizePresetId(value){
  if(typeof value!=='string')return null;
  const trimmed=value.trim();
  if(!/^[a-zA-Z0-9._-]{1,64}$/.test(trimmed))return null;
  return trimmed;
}
function message(installationId,presetId){
  return Buffer.from('pipi-phone:preset:v1:'+presetId+':'+installationId);
}
function verifyCode(installationId,presetId,code,publicKey){
  const id=normalizeInstallationId(installationId);
  const pid=normalizePresetId(presetId);
  if(!id||!pid||typeof code!=='string'||!/^PIPI-P1-[A-Za-z0-9_-]{86}$/.test(code))return false;
  const encoded=code.slice(PREFIX.length),signature=Buffer.from(encoded,'base64url');
  if(signature.length!==64||signature.toString('base64url')!==encoded)return false;
  return crypto.verify(null,message(id,pid),publicKey,signature);
}
function signCode(installationId,presetId,privateKey){
  const id=normalizeInstallationId(installationId);
  const pid=normalizePresetId(presetId);
  if(!id)throw new Error('无效的本机设备码');
  if(!pid)throw new Error('无效的设定编号');
  const signature=crypto.sign(null,message(id,pid),privateKey);
  return PREFIX+signature.toString('base64url');
}
module.exports={PREFIX,normalizeInstallationId,normalizePresetId,verifyCode,signCode};
