// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');

async function exercise(browser,width,skin){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-memory-filter-'));
  activation.seedInstallation(dir);
  const state=S.initial();
  S.apply(state,'role.save',{name:'记忆验收',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const roleId=state.roles[0].id;
  const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:()=>state,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
  const context=await browser.newContext({viewport:{width,height:width===320?640:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(6000);
  const at=selector=>page.locator('#view '+selector).first(),tap=selector=>at(selector).tap();
  const shown=text=>page.getByText(text,{exact:true}).first().waitFor();
  let pending;
  try{
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(origin);await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('记忆测试');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Memory-test-fixture-2026');
    await page.locator('#auth-form [type=submit]').click();await at('[data-open-chat]').waitFor();
    await page.evaluate(async({skin,code})=>{
      PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);
    },{skin,code:activation.code});
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    const memoryRequest=(status,query)=>u=>u.pathname==='/api/engine/memory/state'&&u.searchParams.get('roleId')===roleId&&
      u.searchParams.get('status')===status&&u.searchParams.get('q')===query;
    // Delay only the matching request. The server and its response are real.
    async function delayed(status,query,trigger){
      const pattern=memoryRequest(status,query),match=request=>pattern(new URL(request.url()));
      pending=Promise.withResolvers();
      const hold=pending;
      await page.route(pattern,async route=>{await hold.promise;await route.continue();},{times:1});
      const started=page.waitForRequest(match);await trigger();await started;
      return async()=>{
        const received=page.waitForResponse(match);hold.resolve();await (await received).finished();
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      };
    }
    for(const inline of [true,false]){
      if(inline){
        await tap('[data-open-chat="'+roleId+'"]');await tap('[data-action=chat-details]');await tap('[data-action=open-role-config]');
        await at('[data-life-field=name]').waitFor();await tap('[data-life-category=memory]');
      }else await page.evaluate(id=>Pipi.showView('memories',id),roleId);
      await shown('还没有共同记忆');
      const input=at('#lm-search-input');
      await input.fill('未提交');
      const release=await delayed('archived','',()=>tap('[data-mem-status=archived]'));
      assert.equal(await input.inputValue(),'未提交');
      await input.fill('隔离草稿');await input.evaluate(el=>el.setSelectionRange(1,3));
      await release();await shown('暂无已归档的记忆');
      assert.equal(await at('[data-mem-status=archived]').getAttribute('aria-pressed'),'true');
      assert.deepEqual(await input.evaluate(el=>[el.value,document.activeElement===el,el.selectionStart,el.selectionEnd]),['隔离草稿',true,1,3]);
      const match=memoryRequest('archived','隔离草稿');
      const submitted=page.waitForRequest(request=>match(new URL(request.url())));
      await tap('#lm-search-form button');await submitted;await shown('没有找到相关记忆');
      await input.fill('');await tap('#lm-search-form button');await shown('暂无已归档的记忆');
    }
    const release=await delayed('active','',()=>tap('[data-mem-status=active]'));
    await tap('[data-mem-tab=recall]');
    const recall=at('#lm-recall-form [name=query]');
    await recall.fill('保留测试语句');await release();
    assert.equal(await recall.inputValue(),'保留测试语句');
    assert.ok(await recall.evaluate(el=>document.activeElement===el));
    await tap('[data-mem-tab=cards]');await shown('还没有共同记忆');
    assert.deepEqual(errors,[]);
    console.log('PASS memory filters, search, clear and late response',width,skin);
  }finally{
    pending?.resolve();await context.close();await app.close();await fs.rm(dir,{recursive:true,force:true});
  }
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  try{for(const width of [320,390])for(const skin of ['classic','waterdrop'])await exercise(browser,width,skin);}
  finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
