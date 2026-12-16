// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const png={name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwCsj7DwADmAHwphbYCgAAAABJRU5ErkJggg==','base64')};

test('手机宽度下的转账、红包、拍照记账和自动发圈',async t=>{
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-b3-ui-'));
  let app,browser;
  t.after(async()=>{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-b3-ui-/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  t.mock.method(globalThis,'fetch',async()=>assert.fail('禁止外部请求'));
  const state=S.initial(),errors=[],calls=[];
  S.apply(state,'role.save',{name:'小雨',outreachEnabled:false,momentsAutoEnabled:false});
  const role=state.roles[0];
  S.message(state,role,'assistant','在的。');
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>state,mediaTimers:false,providerUrlAllowlist:[]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(2500);page.on('pageerror',e=>errors.push(e.message));
  const loc=s=>page.locator(s).first(),click=s=>loc(s).click();
  const shot=async name=>{
    if(process.env.PIPI_BATCH3_SHOTS)await page.screenshot({animations:'disabled',path:path.join(process.env.PIPI_BATCH3_SHOTS,name+'.png')});
  };
  const inView=async selector=>{
    // After resize the phone shell also follows the visual viewport on the next frame.
    await page.waitForFunction(selector=>{
      const el=document.querySelector(selector);
      if(!el)return false;
      const r=el.getBoundingClientRect();
      return r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&
        el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    },selector,{timeout:1200}).catch(async err=>{
      throw Error(selector+' 需要完全可见 '+JSON.stringify([page.viewportSize(),await loc(selector).boundingBox()]),{cause:err});
    });
  };
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Only-Fixture-2026'}});
  assert.equal(setup.status(),200);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  await page.goto(origin);await click('[data-open-chat]');
  await loc('#chat-messages[data-scroll-ready=true]').waitFor();
  const terms='虚拟余额 · 24 小时未领自动退回';
  for(const type of ['transfer','redpacket']){
    if(!await loc('[data-action=chat-'+type+']').isVisible())await click('[data-action=toggle-panel]');
    await click('[data-action=chat-'+type+']');
    const notice=loc('.wallet-payment-notice');
    await notice.waitFor();assert.equal(await notice.innerText(),terms);
    if(type==='redpacket')await click('[data-pay-focus]');
    await click('[data-pay-key="1"]');
    await shot(type);await inView('.wallet-payment-notice');await inView('.wallet-pay-confirm');
    for(const [width,height] of [[320,568],[1280,900],[390,844]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      if(width===320)await shot(type);
      await inView('.wallet-payment-notice');await inView('.wallet-pay-confirm');
    }
    // Exercise live configuration changes on the open form. No provider is installed.
    const update=async (modelReady,canReceive,refundHours=24)=>page.evaluate(paymentAvailability=>{
      Pipi.setState({...Pipi.getState(),paymentAvailability});
    },{modelReady,canReceive,refundHours});
    await update(true,true);assert.equal(await notice.innerText(),terms);
    await update(true,false,3);assert.equal(await notice.innerText(),'虚拟余额 · 3 小时未领自动退回');
    await update(false,false);assert.equal(await notice.innerText(),terms);
    if(type==='redpacket')await click('[data-pay-key=done]');
    await click('.wallet-pay-confirm');await loc('.page-editor').waitFor({state:'detached'});
    const card='#view .payment-'+type;
    await loc(card).waitFor();assert.equal(await loc(card+' .payment-terms').innerText(),terms);
    assert.ok((await loc(card).getAttribute('aria-label')).includes(terms));
    await inView(card+' .payment-terms');
  }
  await shot('cards');
  assert.deepEqual(await page.evaluate(()=>[Pipi.getState().wallet.balanceCents,Pipi.getState().ledger.length]),[99800,0]);

  await page.route('**/api/ledger/recognize',r=>r.fulfill({json:{drafts:Array.from({length:100},(_,i)=>({
    type:'expense',date:'2026-12-12',amountCents:100+i,category:'餐饮',merchant:'商店'+(i+1),note:''
  }))}}));
  await page.route('**/api/action',async r=>{
    const {type,payload}=r.request().postDataJSON();
    if(type==='ledger.save'){
      calls.push(payload);
      if(calls.length===100){
        assert.equal((await r.fetch()).status(),200);
        return r.fulfill({status:409,json:{error:'模拟回执丢失'}});
      }
    }
    await r.continue();
  });
  await page.evaluate(()=>Pipi.showView('ledger'));await click('#ledger-recognize');
  await loc('#receipt-file').setInputFiles(png);await loc('[data-draft-index="99"]').waitFor();
  assert.equal(await page.locator('.receipt-draft').count(),100);
  assert.match(await loc('#receipt-status').innerText(),/共识别到 100 笔/);
  await shot('ledger');await inView('#receipt-status');
  const selected=loc('[name=include-99]');
  await selected.uncheck();assert.equal(await loc('[name=note-99]').isDisabled(),true);
  await selected.check();
  assert.equal(await loc('[name=merchant-99]').inputValue(),'商店100');
  await loc('[name=note-99]').fill('核对末笔');await click('.modal-submit');
  await page.getByText('模拟回执丢失').first().waitFor({timeout:9000});
  await click('.modal-submit');await loc('.page-editor').waitFor({state:'detached'});
  assert.equal(calls.length,101);assert.deepEqual(calls[100],calls[99]);
  const saved=await (await page.request.get(origin+'/api/state')).json();
  assert.equal(saved.ledger.length,100);
  assert.equal(new Set(saved.ledger.map(x=>x.id)).size,100);
  assert.deepEqual(saved.ledger.map(x=>[x.merchant,x.note]),Array.from({length:100},(_,i)=>['商店'+(i+1),i===99?'核对末笔':'']));
  assert.equal(saved.wallet.balanceCents,99800);

  await page.evaluate(id=>Pipi.showView('role-config',id),role.id);
  await click('[data-life-category=moments]');await loc('#life-moment-schedule-note').waitFor();
  assert.match(await loc('#life-moment-schedule-note').innerText(),/今天的日程/);
  await shot('moments');await inView('#life-moment-schedule-note');
  const toggle=loc('[aria-label="开启自动发圈"]'),before=await toggle.isChecked();
  await click('.life-moment-settings .pt-switch-target');assert.equal(await toggle.isChecked(),!before);
  assert.deepEqual(errors,[]);
});
