// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const crypto=require('node:crypto');

const RECORD_SIZE=4096;
const AUTH_INFO=Buffer.from('WebPush: info\0','utf8');
const CEK_INFO=Buffer.from('Content-Encoding: aes128gcm\0','utf8');
const NONCE_INFO=Buffer.from('Content-Encoding: nonce\0','utf8');

function hmacSha256(key,data){
  return crypto.createHmac('sha256',key).update(data).digest();
}

function generateVapidKeys(){
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ec',{namedCurve:'P-256'});
  const jwk=privateKey.export({format:'jwk'});
  const rawPublic=Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(jwk.x,'base64url'),
    Buffer.from(jwk.y,'base64url')
  ]);
  const rawPrivate=Buffer.from(jwk.d,'base64url');
  if(rawPublic.length!==65||rawPrivate.length!==32)throw new Error('生成 VAPID P-256 密钥长度异常');
  return {
    publicKey:rawPublic.toString('base64url'),
    privateKey:rawPrivate.toString('base64url'),
  };
}

function vapidPrivateKeyObject(vapidKeys){
  const pub=Buffer.from(String(vapidKeys?.publicKey||''),'base64url');
  const priv=Buffer.from(String(vapidKeys?.privateKey||''),'base64url');
  if(pub.length!==65||pub[0]!==0x04||priv.length!==32)throw new Error('VAPID 密钥格式无效');
  return crypto.createPrivateKey({
    key:{
      kty:'EC',
      crv:'P-256',
      x:pub.subarray(1,33).toString('base64url'),
      y:pub.subarray(33,65).toString('base64url'),
      d:priv.toString('base64url'),
    },
    format:'jwk',
  });
}

function vapidPublicKeyObject(publicKeyBase64Url){
  const pub=Buffer.from(String(publicKeyBase64Url||''),'base64url');
  if(pub.length!==65||pub[0]!==0x04)throw new Error('VAPID 公钥格式无效');
  return crypto.createPublicKey({
    key:{
      kty:'EC',
      crv:'P-256',
      x:pub.subarray(1,33).toString('base64url'),
      y:pub.subarray(33,65).toString('base64url'),
    },
    format:'jwk',
  });
}

function createVapidAuthorization(endpoint,vapidKeys,{subject='mailto:noreply@example.com',now=Date.now(),ttlSeconds=12*3600}={}){
  const aud=new URL(endpoint).origin;
  const exp=Math.floor(now/1000)+Math.max(60,Math.min(24*3600,ttlSeconds));
  const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned=encode({typ:'JWT',alg:'ES256'})+'.'+encode({aud,exp,sub:subject});
  const signature=crypto.sign('sha256',Buffer.from(unsigned,'utf8'),{
    key:vapidPrivateKeyObject(vapidKeys),
    dsaEncoding:'ieee-p1363',
  }).toString('base64url');
  const jwt=unsigned+'.'+signature;
  return {
    jwt,
    publicKey:vapidKeys.publicKey,
    header:`vapid t=${jwt}, k=${vapidKeys.publicKey}`,
  };
}

function verifyVapidJwt(jwt,publicKeyBase64Url){
  const parts=String(jwt||'').split('.');
  if(parts.length!==3)return null;
  const [head,body,sig]=parts;
  const ok=crypto.verify('sha256',Buffer.from(head+'.'+body,'utf8'),{
    key:vapidPublicKeyObject(publicKeyBase64Url),
    dsaEncoding:'ieee-p1363',
  },Buffer.from(sig,'base64url'));
  if(!ok)return null;
  return {
    header:JSON.parse(Buffer.from(head,'base64url').toString('utf8')),
    payload:JSON.parse(Buffer.from(body,'base64url').toString('utf8')),
  };
}

function deriveAes128GcmKeys({ecdhSecret,authSecret,uaPublic,asPublic,salt}){
  const prkKey=hmacSha256(authSecret,ecdhSecret);
  const keyInfo=Buffer.concat([AUTH_INFO,uaPublic,asPublic,Buffer.from([0x01])]);
  const ikm=hmacSha256(prkKey,keyInfo);
  const prk=hmacSha256(salt,ikm);
  const cek=hmacSha256(prk,Buffer.concat([CEK_INFO,Buffer.from([0x01])])).subarray(0,16);
  const nonce=hmacSha256(prk,Buffer.concat([NONCE_INFO,Buffer.from([0x01])])).subarray(0,12);
  return {ikm,cek,nonce};
}

function encryptPayload(plaintext,{p256dh,auth},{salt,asPublic,asPrivate}={}){
  const uaPublic=Buffer.isBuffer(p256dh)?p256dh:Buffer.from(String(p256dh||''),'base64url');
  const authSecret=Buffer.isBuffer(auth)?auth:Buffer.from(String(auth||''),'base64url');
  if(uaPublic.length!==65||uaPublic[0]!==0x04)throw new Error('订阅公钥 p256dh 无效');
  if(authSecret.length!==16)throw new Error('订阅密钥 auth 无效');
  const data=Buffer.isBuffer(plaintext)?plaintext:Buffer.from(String(plaintext),'utf8');
  if(data.length>RECORD_SIZE-18)throw new Error('推送内容过长');

  const ecdh=crypto.createECDH('prime256v1');
  let serverPublic;
  if(asPrivate){
    const rawPriv=Buffer.isBuffer(asPrivate)?asPrivate:Buffer.from(String(asPrivate),'base64url');
    ecdh.setPrivateKey(rawPriv);
    serverPublic=asPublic?(Buffer.isBuffer(asPublic)?asPublic:Buffer.from(String(asPublic),'base64url')):ecdh.getPublicKey();
  }else{
    serverPublic=ecdh.generateKeys();
  }
  if(serverPublic.length!==65||serverPublic[0]!==0x04)throw new Error('临时公钥无效');
  const ecdhSecret=ecdh.computeSecret(uaPublic);
  const usedSalt=salt?(Buffer.isBuffer(salt)?salt:Buffer.from(String(salt),'base64url')):crypto.randomBytes(16);
  if(usedSalt.length!==16)throw new Error('盐值长度无效');

  const {ikm,cek,nonce}=deriveAes128GcmKeys({ecdhSecret,authSecret,uaPublic,asPublic:serverPublic,salt:usedSalt});
  const padded=Buffer.concat([data,Buffer.from([0x02])]);
  const cipher=crypto.createCipheriv('aes-128-gcm',cek,nonce);
  const ciphertext=Buffer.concat([cipher.update(padded),cipher.final(),cipher.getAuthTag()]);

  const header=Buffer.alloc(86);
  usedSalt.copy(header,0);
  header.writeUInt32BE(RECORD_SIZE,16);
  header.writeUInt8(65,20);
  serverPublic.copy(header,21);

  return {
    body:Buffer.concat([header,ciphertext]),
    header,
    ciphertext,
    salt:usedSalt,
    asPublic:serverPublic,
    ecdhSecret,
    ikm,
    cek,
    nonce,
  };
}

function decryptPayload(body,{uaPublic,uaPrivate,auth}){
  const raw=Buffer.isBuffer(body)?body:Buffer.from(body);
  if(raw.length<86+17)throw new Error('密文过短');
  const salt=raw.subarray(0,16);
  const recordSize=raw.readUInt32BE(16);
  const idLen=raw.readUInt8(20);
  if(idLen!==65||recordSize<18)throw new Error('密文头无效');
  const asPublic=raw.subarray(21,86);
  const encrypted=raw.subarray(86);
  const ciphertext=encrypted.subarray(0,encrypted.length-16);
  const authTag=encrypted.subarray(encrypted.length-16);

  const rawUaPublic=Buffer.isBuffer(uaPublic)?uaPublic:Buffer.from(String(uaPublic),'base64url');
  const rawUaPrivate=Buffer.isBuffer(uaPrivate)?uaPrivate:Buffer.from(String(uaPrivate),'base64url');
  const authSecret=Buffer.isBuffer(auth)?auth:Buffer.from(String(auth),'base64url');

  const ecdh=crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(rawUaPrivate);
  const ecdhSecret=ecdh.computeSecret(asPublic);
  const {cek,nonce}=deriveAes128GcmKeys({ecdhSecret,authSecret,uaPublic:rawUaPublic,asPublic,salt});
  const decipher=crypto.createDecipheriv('aes-128-gcm',cek,nonce);
  decipher.setAuthTag(authTag);
  const padded=Buffer.concat([decipher.update(ciphertext),decipher.final()]);
  let end=padded.length-1;
  while(end>=0&&padded[end]===0x00)end--;
  if(end<0||padded[end]!==0x02)throw new Error('填充分隔符无效');
  return padded.subarray(0,end);
}

module.exports={
  RECORD_SIZE,
  generateVapidKeys,
  createVapidAuthorization,
  verifyVapidJwt,
  encryptPayload,
  decryptPayload,
};
