// SPDX-License-Identifier: MIT
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');

async function exercise(browser,width,skin){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-status-save-'));
  activation.seedInstallation(dataDir);
  const app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,waterdropPublicKey:activation.publicKey});
  const page=await browser.newPage({viewport:{width,height:844},reducedMotion:'reduce'});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  let release;
  try{
    await app.listen();
    await page.goto('http://127.0.0.1:'+app.server.address().port);
    await page.locator('#dismiss-notice').click();
    await page.locator('.first-notice').waitFor({state:'detached'});
    await page.locator('[name=displayName]').fill('状态测试');
    await page.locator('[name=password]').fill('Test-status-save-only!');
    await page.locator('[name=confirmPassword]').fill('Test-status-save-only!');
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('[data-nav=me]').waitFor();
    await page.evaluate(async({skin,code})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);},{skin,code:activation.code});
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    await page.locator('.bottom-tabs [data-nav=me]').click();
    await page.locator('[data-action=open-status]').click();
    await page.locator('[data-status-preset=happy]').click();
    const text=page.locator('#status-form [name=description]'),save=page.locator('.status-save');
    await text.fill('未保存的草稿');
    await page.goBack();await page.locator('#view[data-route=status-picker]').waitFor();
    await page.locator('[data-status-preset=daze]').click();
    assert.equal(await text.inputValue(),'未保存的草稿');
    await page.locator('[data-action=cancel-status]').click();
    await page.locator('#view[data-route=me]').waitFor();
    await page.locator('[data-action=open-status]').click();
    await page.locator('[data-status-preset=happy]').click();
    assert.equal(await text.inputValue(),'');
    await text.fill('换个状态');
    await page.locator('[data-action=choose-status]').click();
    await page.locator('[data-status-preset=busy]').click();
    assert.equal(await text.inputValue(),'换个状态');
    assert.equal(await page.locator('#status-form [name=preset]').inputValue(),'busy');
    assert.equal(await page.locator('.status-selected').innerText(),'忙');
    assert.deepEqual(errors,[]);
    for(const leave of [false,true]){
      if(leave){
        await page.locator('[data-action=open-status]').click();
        await page.locator('[data-action=edit-status]').click();
      }
      const description=leave?'保存途中返回':'林青 <雨天> & 晴';
      await text.fill(description);
      const started=Promise.withResolvers(),pending=Promise.withResolvers();release=pending.resolve;
      await page.route('**/api/action',async route=>{
        if(route.request().postDataJSON().type!=='status.save')return route.continue();
        started.resolve();await pending.promise;await route.continue();
      });
      await save.click();await started.promise;
      if(leave){
        await page.goBack();await page.locator('#view[data-route=status]').waitFor();
        await page.locator('[data-action=edit-status]').click();
        assert.equal(await text.inputValue(),'林青 <雨天> & 晴');
      }else{
        const replaced=await page.evaluate(()=>{
          const previous=document.querySelector('#status-form');Pipi.refresh();
          return !previous.isConnected&&Boolean(document.querySelector('#status-form'));
        });
        assert.equal(replaced,true);
      }
      release();
      await page.waitForFunction(value=>Pipi.getState().profile.status?.description===value,description);
      if(leave){
        await page.waitForFunction(()=>!document.querySelector('#status-form .status-save')?.disabled);
        assert.equal(await page.locator('#view').getAttribute('data-route'),'status-editor');
        assert.equal(await text.inputValue(),'林青 <雨天> & 晴');
        await text.fill('新草稿');
        assert.equal(await text.inputValue(),'新草稿');
      }else{
        await page.locator('#view[data-route=me]').waitFor();
        assert.equal(await page.locator('.me-status-description').textContent(),description);
        assert.equal(await page.evaluate(()=>Pipi.getState().profile.status.preset),'busy');
      }
      await page.unroute('**/api/action');
    }
    assert.deepEqual(errors,[]);
    console.log(width+'px '+skin+': a redrawn editor returned to Me; leaving and reopening retained the newer draft');
  }finally{release?.();await page.close();await app.close();await fs.rm(dataDir,{recursive:true,force:true});}
}

(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIPI_CHROME,headless:true});
  try{for(const width of [320,1280])for(const skin of ['classic','waterdrop'])await exercise(browser,width,skin);}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
