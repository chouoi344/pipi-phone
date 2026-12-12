// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Playwright mobile profiles. Pass android or ios to select a single engine.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const agents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
};

async function portrait(page,width,height){
  await page.setViewportSize({width,height});
  await page.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h&&
    Math.abs(document.querySelector('.phone-shell').clientHeight-h)<2,[width,height]);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
}
async function checkLayout(form,amount,note){
  const result=await form.evaluate(node=>{
    const find=selector=>node.querySelector(selector);
    const body=find('.modal-body'),bounds=body.getBoundingClientRect();
    const visible=el=>{
      const r=el.getBoundingClientRect();
      return r.top>=bounds.top-1&&r.bottom<=bounds.bottom+1&&r.left>=bounds.left-1&&r.right<=bounds.right+1;
    };
    const keys=[...node.querySelectorAll('.pay-key')];
    const missed=keys.filter(key=>{
      const r=key.getBoundingClientRect();
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return !visible(key)||r.width<44||r.height<44||!key.contains(hit);
    }).map(key=>key.getAttribute('aria-label')||key.innerText);
    const row=find('.pay-amount'),pad=find('.pay-keypad').getBoundingClientRect();
    const recipient=find('.transfer-head').getBoundingClientRect(),amountBox=row.getBoundingClientRect();
    return {
      overflow:Math.max(body.scrollHeight-body.clientHeight,body.scrollWidth-body.clientWidth,body.scrollTop),
      controlsVisible:['.transfer-to strong','.transfer-to span','.pay-amount','#transfer-note-editor'].every(q=>visible(find(q))),
      stacked:pad.top>=amountBox.bottom&&pad.top>=recipient.bottom,
      fits:row.scrollWidth<=row.clientWidth+1&&row.scrollHeight<=row.clientHeight+1,
      amount:find('.pay-amount-text').textContent,note:node.elements.note.value,
      keys:keys.length,missed
    };
  });
  assert.deepEqual(result,{overflow:0,controlsVisible:true,stacked:true,
    fits:true,amount,note,keys:13,missed:[]});
}
async function testSkin(page,role,skin){
  await page.evaluate(id=>PipiSkins.select(id),skin);
  await portrait(page,320,640);
  await page.evaluate(()=>PipiFeatures.transfer('transfer'));
  const people=page.locator('#overlay [data-wallet-person]');
  await people.first().waitFor();
  assert.equal(await people.count(),2);
  await people.filter({hasText:role.name}).tap();
  const form=page.locator('#overlay [data-payment-form=transfer]');
  await form.waitFor();
  const press=key=>form.locator('[data-pay-key="'+key+'"]').tap();
  const submit=form.locator('.wallet-pay-confirm');
  assert.ok(await submit.isDisabled());
  assert.ok((await form.locator('.transfer-to strong').textContent()).includes(role.name));
  await checkLayout(form,'','');
  for(const key of '52.00')await press(key);
  assert.ok(await submit.isEnabled());
  await checkLayout(form,'52.00','');

  const note='一起看电影';
  await form.locator('#transfer-note-editor').tap();
  await form.locator('#transfer-note-draft').fill(note);
  await portrait(page,390,844);
  assert.equal(await form.locator('#transfer-note-draft').inputValue(),note);
  await form.locator('#transfer-note-save').tap();
  await page.evaluate(()=>Pipi.afterOverlayBack());
  await checkLayout(form,'52.00',note);
  await portrait(page,320,640);
  await checkLayout(form,'52.00',note);
  for(let i=0;i<5;i++)await press('back');
  for(const key of '9999999.99')await press(key);
  await checkLayout(form,'9999999.99',note);
  await portrait(page,412,915);
  await checkLayout(form,'9999999.99',note);

  const fullNote='周末的车票和电影票'.repeat(10);
  await form.locator('#transfer-note-editor').tap();
  await form.locator('#transfer-note-draft').fill(fullNote);
  await form.locator('#transfer-note-save').tap();
  await page.evaluate(()=>Pipi.afterOverlayBack());
  await checkLayout(form,'9999999.99',fullNote);
  await form.locator('.modal-back').tap();
  await form.waitFor({state:'detached'});
  await page.evaluate(()=>Pipi.afterOverlayBack());
  await people.first().waitFor();
  await page.locator('#overlay .modal-back').tap();
  await people.first().waitFor({state:'detached'});
  await page.evaluate(()=>Pipi.afterOverlayBack());
  assert.equal(await page.evaluate(()=>Pipi.getState().wallet.transactions.length),0);
}
async function run(kind){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-transfer-layout-'));
  let app,browser;
  try{
    const initial=sampleState();
    activation.seedInstallation(dir);
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({userAgent:agents[kind],viewport:{width:390,height:844},
      isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
    const setup=await context.request.post(origin+'/api/setup',{headers:{Origin:origin},
      data:{displayName:'竖屏转账验收',password:'Transfer-Only-2026'}});
    assert.equal(setup.status(),200);
    const session=await (await context.request.get(origin+'/api/status')).json();
    const settings=await context.request.post(origin+'/api/appearance/waterdrop',{
      headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(settings.status(),200);
    await page.goto(origin);
    await page.locator('[data-open-chat]').first().click();
    await page.evaluate(data=>PipiSkins.configure(data),await settings.json());
    for(const skin of ['classic','waterdrop']){
      await testSkin(page,initial.roles[0],skin);
      assert.deepEqual(errors,[]);
      console.log('PASS',kind,skin);
    }
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-transfer-layout-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{for(const kind of process.argv.length>2?process.argv.slice(2):Object.keys(agents))await run(kind);})()
  .catch(e=>{console.error(e);process.exitCode=1;});
