// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),{createApp}=require('../server.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
async function main(){
 const output=path.resolve(process.env.PIPI_STEP6_NATIVE_MEDIA_OUTPUT||path.join(__dirname,'../test-results/step6-native-media'));await fs.mkdir(output,{recursive:true});const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-step6-native-media-'));activation.seedInstallation(dataDir);
 const app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});let browser;const results=[];
 try{await app.listen();const base='http://127.0.0.1:'+app.server.address().port;browser=await chromium.launch({channel:'chrome'});
  for(const width of [390,1280])for(const skin of ['classic','waterdrop']){
   const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block',reducedMotion:'reduce'}),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
   await context.addInitScript(()=>{
    const events=new Map(),emit=(type,value)=>{for(const callback of events.get(type)||[])callback(value);};
    let size=1572864;
    const capabilities={haptics:false,keyboardInsets:false,edgeSwipe:false,voiceCapture:false,audioRoute:false,mediaCompress:false,notifications:false};
    window.nativeMediaTest={requests:0,clears:0,negotiate(){capabilities.mediaCompress=true;emit('capabilities',capabilities);},revoke(){capabilities.mediaCompress=false;emit('capabilities',capabilities);}};
    window.PipiNativeHost={version:1,platform:'android',capabilities,on(type,callback){if(!events.has(type))events.set(type,new Set());events.get(type).add(callback);return()=>events.get(type).delete(callback);},haptic:()=>false,requestMediaCache(){nativeMediaTest.requests++;setTimeout(()=>emit('media-cache',{bytes:size,limit:524288000}),50);return true;},clearMediaCache(){nativeMediaTest.clears++;setTimeout(()=>{size=0;emit('media-cache',{bytes:0,limit:524288000});},80);return true;}};
   });
   await page.goto(base);if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();if(await page.locator('[name=displayName]').count()){await page.locator('[name=displayName]').fill('原生缓存协商验收');await page.locator('[name=confirmPassword]').fill('Step6-Native-Media-Only');}await page.locator('[name=password]').fill('Step6-Native-Media-Only');await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
   const status=await(await context.request.get(base+'/api/status')).json();await context.request.post(base+'/api/appearance/waterdrop',{headers:{Origin:base,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true});PipiSkins.select(skin);Pipi.showView('storage');},skin);await page.locator('[data-storage-choose]').waitFor();assert.equal(await page.locator('.storage-native-cache').count(),0);assert.equal(await page.evaluate(()=>nativeMediaTest.requests),0);
   await page.evaluate(()=>nativeMediaTest.negotiate());await page.waitForFunction(()=>document.querySelector('.storage-native-cache')?.textContent.includes('1.5 MB'));assert.match(await page.locator('.storage-native-cache').textContent(),/500 MB/);await page.screenshot({path:path.join(output,skin+'-'+width+'.png')});
   await page.locator('[data-native-cache-clear]').click();await page.locator('.alert-actions [data-close]').click();assert.equal(await page.evaluate(()=>nativeMediaTest.clears),0);
   await page.locator('[data-native-cache-clear]').click();await page.locator('#alert-confirm').click();await page.waitForFunction(()=>document.querySelector('.storage-native-cache .storage-stat strong')?.textContent==='0 MB');assert.equal(await page.evaluate(()=>nativeMediaTest.clears),1);assert.equal(await page.locator('[data-native-cache-clear]').isDisabled(),true);
   await page.evaluate(()=>nativeMediaTest.revoke());await page.locator('.storage-native-cache').waitFor({state:'detached'});assert.deepEqual(errors,[]);results.push({width,skin,nativeBridge:'simulated negotiated events',androidDevice:false,usage:true,cancel:true,clear:true,revocation:true,errors});await context.close();
  }
  await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({passed:results.length,output}));
 }finally{await browser?.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
