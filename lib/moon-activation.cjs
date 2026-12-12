// SPDX-License-Identifier: MIT
'use strict';
const crypto=require('node:crypto');
const {normalizeInstallationId}=require('./waterdrop-activation.cjs');
const publicKey="-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAiS48462GBDEIauiX/beD1mHOMNkokQIK3UT8Pr/nLS8=\n-----END PUBLIC KEY-----\n";
function verifyCode(installationId,code,key){
  const id=normalizeInstallationId(installationId);
  if(!id||!key||typeof code!=='string'||!/^PIPI-M1-[A-Za-z0-9_-]{86}$/.test(code))return false;
  const encoded=code.slice(8),bytes=Buffer.from(encoded,'base64url');
  return bytes.length===64&&bytes.toString('base64url')===encoded&&
    crypto.verify(null,Buffer.from('pipi-phone:moon:v1:'+id),key,bytes);
}
module.exports={publicKey,verifyCode};
