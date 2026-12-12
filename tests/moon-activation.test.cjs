// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {createApp}=require('../server.cjs');
const Moon=require('../lib/moon-activation.cjs');
const fixture=require('./fixtures/moon-activation.json'),water=require('./fixtures/waterdrop-activation.cjs');

test('Moon only verifies the exact product, public key, encoding and installation',()=>{
 const {code,installationId:id,publicKey}=fixture;
 assert.equal(crypto.createPublicKey(Moon.publicKey).asymmetricKeyType,'ed25519');
 assert.equal(Moon.verifyCode(id,code,Moon.publicKey),false);
 assert.equal(Moon.verifyCode(id.toUpperCase(),code,publicKey),true);
 for(const value of [code+'=',code.replace('-M1-','-W1-'),water.code,'DEMO-M1-'+code.slice(8),'',null]){
   assert.equal(Moon.verifyCode(id,value,publicKey),false);
 }
 assert.equal(Moon.verifyCode(water.otherInstallationId,code,publicKey),false);
 assert.equal(Moon.verifyCode(id,water.code.replace('-W1-','-M1-'),water.publicKey),false);
 assert.equal(Moon.verifyCode(id,code,water.publicKey),false);
});
for(const localMode of [false,true])test('Moon delivery, restart and activation isolation in '+(localMode?'local':'server')+' mode',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-moon-test-'));
 water.seedInstallation(dir,fixture.installationId);
 const publicDir=localMode?path.join(dir,'phone'):undefined;
 let app,origin,cookie='',csrf='';
 t.after(async()=>{await app?.close();fs.rmSync(dir,{recursive:true,force:true});});
 if(localMode)await require('../scripts/build-assets.cjs').writeRelease(publicDir);
 async function launch(){
   app=createApp({host:'127.0.0.1',port:0,localMode,publicDir,dataDir:dir,mediaTimers:false,moonPublicKey:fixture.publicKey,waterdropPublicKey:water.publicKey});
   const address=await app.listen();origin='http://127.0.0.1:'+address.port;
 }
 async function api(p,body,expected=200,token=csrf){
   const r=await fetch(origin+'/api/'+p,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':token},body:body?JSON.stringify(body):undefined});
   const data=await r.json();assert.equal(r.status,expected,p+' '+(data.error||''));
   if(r.headers.has('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
   if(data.csrfToken)csrf=data.csrfToken;
   return data;
 }
 const password=crypto.randomUUID(),body={code:fixture.code};
 await launch();
 {
   await api('appearance/moon',body,401);
   await api('setup',{password});
 }
 const initial=await api('appearance');
 assert.equal(initial.moonActivated,false);
 if(!localMode)await api('appearance/moon',body,403,'invalid');
 await api('appearance/moon',{code:water.code},400);
 await api('appearance/moon',{code:'PIPI-M1-'+'A'.repeat(86)},400);
 await api('appearance/waterdrop',body,400);
 const activated=await api('appearance/moon',body);
 assert.deepEqual(activated,{...initial,moonActivated:true});
 assert.deepEqual(await api('appearance/moon',body),activated);
 assert.equal((await api('appearance/waterdrop',{code:water.code})).moonActivated,true);
 assert.equal(JSON.stringify(await api('backup')).includes(body.code),false);
 await app.close();app=null;cookie=csrf='';
 await launch();
 await api('login',{password});
 assert.deepEqual(await api('appearance'),{...activated,waterdropActivated:true});
});
