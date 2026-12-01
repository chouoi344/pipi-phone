// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
async function main(){
  const output=path.resolve(process.env.PIPI_STEP3_MOMENTS_OUTPUT||path.join(__dirname,'../test-results/step3-moments'));
  await fs.mkdir(output,{recursive:true});const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-step3-moments-'));activation.seedInstallation(dataDir);
  const initial=S.initial();S.apply(initial,'role.save',{name:'分页测试好友'});
  initial.moments=Array.from({length:215},(_,i)=>({id:'paging-'+i,authorId:'me',content:'朋友圈分页验收 '+i,createdAt:Date.now()-i*600000,visibility:'all',likes:[],comments:[]}));
  initial.settings.modules.outreach={quietHoursEnabled:false};
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
  let browser;const results=[];
  try{
    await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({channel:'chrome'});
    for(const width of [390,1280])for(const skin of ['classic','waterdrop']){
      const context=await browser.newContext({viewport:{width,height:844},serviceWorkers:'block',reducedMotion:'reduce'}),page=await context.newPage(),errors=[];
      page.on('pageerror',error=>errors.push(error.message));await page.goto(origin);
      if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();
      if(await page.locator('[name=displayName]').count()){
        await page.locator('[name=displayName]').fill('分页验收');await page.locator('[name=password]').fill('Step3-Isolated-Moments-Only');await page.locator('[name=confirmPassword]').fill('Step3-Isolated-Moments-Only');
      }else await page.locator('[name=password]').fill('Step3-Isolated-Moments-Only');
      await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
      const status=await (await context.request.get(origin+'/api/status')).json();await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});
      await page.evaluate(skin=>{PipiSkins.configure({waterdropActivated:true});PipiSkins.select(skin);},skin);
      await page.locator('[data-nav=discover]').click();await page.locator('#view [data-action=moments]').click();await page.locator('#view[data-route=moments]').waitFor();
      assert.equal(await page.locator('.moment-list > .moment-card').count(),150);
      await page.evaluate(()=>window.firstMomentNode=document.querySelector('.moment-card'));
      await page.locator('[data-moment-more]').evaluate(button=>button.click());assert.equal(await page.locator('.moment-list > .moment-card').count(),200);
      assert.equal(await page.evaluate(()=>window.firstMomentNode===document.querySelector('.moment-card')),true,'paging must keep existing cards and listeners');
      await page.locator('.moments-content').hover();await page.mouse.wheel(0,30000);await page.waitForFunction(()=>document.querySelectorAll('.moment-list > .moment-card').length===215);
      assert.equal(await page.locator('[data-moment-more]').count(),0);
      await page.locator('.moments-content').evaluate(node=>node.scrollTop=0);
      const first=page.locator('.moment-list > .moment-card').first(),like=first.locator('[data-like]'),before=await like.getAttribute('aria-pressed');
      let fail;await page.route('**/api/action',route=>{if(route.request().postDataJSON().type==='moment.like')fail=()=>route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'隔离失败，用于验证回滚'})});else return route.continue();});
      await first.locator('summary').click();await like.click();await page.waitForFunction(()=>document.querySelector('.moment-list [data-like]').disabled);
      assert.equal(await like.getAttribute('aria-pressed'),String(before!=='true'),'the visible like changes while its request is still pending');
      await fail();await page.waitForFunction(()=>!document.querySelector('.moment-list [data-like]').disabled);assert.equal(await like.getAttribute('aria-pressed'),before,'rejected likes return to the actual saved state');await page.unroute('**/api/action');
      await page.evaluate(()=>Pipi.showView('moments',{roleId:'me'}));assert.equal(await page.locator('[data-album-moment]').count(),150);
      await page.locator('[data-moment-more]').evaluate(button=>button.click());assert.equal(await page.locator('[data-album-moment]').count(),200);
      await page.locator('[data-moment-more]').evaluate(button=>button.click());assert.equal(await page.locator('[data-album-moment]').count(),215);assert.equal(await page.locator('.moment-publish-tiles').count(),1);
      const days=await page.locator('[data-moment-day]').evaluateAll(nodes=>nodes.map(node=>node.dataset.momentDay));assert.equal(new Set(days).size,days.length,'append merges existing calendar groups');
      await page.screenshot({path:path.join(output,skin+'-'+width+'.png')});
      const pwa=await context.request.get(origin+'/manifest.webmanifest');assert.equal(pwa.status(),200);assert.match(pwa.headers()['content-type'],/application\/manifest\+json/);
      assert.equal(await page.evaluate(()=>PipiNativeHost.platform),'web');assert.deepEqual(errors,[]);results.push({skin,width,cards:215,ownTimeline:215,optimisticRollback:true,errors});await context.close();
    }
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify({passed:results.length,output}));
  }finally{await browser?.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
