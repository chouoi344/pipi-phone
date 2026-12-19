// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const driver=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const engine=process.env.PIPI_TEST_ENGINE||'chromium';
assert.ok(['chromium','webkit'].includes(engine),'PIPI_TEST_ENGINE must be chromium or webkit');
const {createApp}=require('../server.cjs');
const Catalog=require('../lib/engine/model-catalog.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const key='private-fixture-only',out=process.env.PIPI_DISCOVERY_SCREENSHOTS;
const vision='我的视觉中转',opaque='自定义别名';
async function run(){
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-discovery-'));
  const providerRequests=[],errors=[];
  let limit=24000;
  const provider=http.createServer((req,res)=>{
    providerRequests.push({path:req.url,method:req.method,auth:req.headers.authorization==='Bearer '+key});
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({data:[
      {id:vision,context_length:limit,top_provider:{max_completion_tokens:4000},architecture:{input_modalities:['text','image']},supported_parameters:['tools']},
      {id:'gpt-image-1'},{id:'flux-dev'},{id:'music-only',kind:'tts'},{id:'text-embedding-3-small'},
      {id:opaque},{id:'gpt-4o-mini',supports_vision:false,supports_tools:false,context_length:16384}
    ]}));
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  process.env.PIPI_PROVIDER_HOSTS='127.0.0.1:'+provider.address().port;
  const providerUrl='http://127.0.0.1:'+provider.address().port+'/v1';
  await Catalog.warmPublicCatalog(async()=>({ok:true,json:async()=>({isolated:{models:{offline:{id:'isolated-model'}}}})}));
  activation.seedInstallation(tmp);
  const app=createApp({host:'127.0.0.1',port:0,dataDir:tmp,providerUrlAllowlist:[providerUrl],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
  const browser=await driver[engine].launch(engine==='chromium'&&process.env.PIPI_BROWSER_EXECUTABLE?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{});
  let page;
  try{
    if(out)await fs.mkdir(out,{recursive:true});
    await app.listen();
    const base='http://127.0.0.1:'+app.server.address().port;
    page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    page.setDefaultTimeout(7000);
    page.on('pageerror',e=>errors.push(e.message));
    const request=page.context().request;
    const session=await (await request.post(base+'/api/setup',{headers:{Origin:base},data:{displayName:'隔离模型设置',password:'Fixture-only-145-sample'}})).json();
    const unlocked=await request.post(base+'/api/appearance/waterdrop',{headers:{Origin:base,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal((await unlocked.json()).waterdropActivated,true);
    await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
    async function open(){
      await page.goto(base);await page.waitForFunction(()=>Boolean(window.Pipi?.getState()));
      await page.evaluate(()=>window.PipiEngine.openSettings('providers'));
      await page.locator('#view [data-provider-add]').waitFor({state:'visible'});
    }
    const form=page.locator('#view [data-provider-form]'),sheet=page.locator('#overlay .provider-model-sheet');
    const check=cap=>sheet.locator('input[name="capabilities"][value="'+cap+'"]');
    const row=id=>form.locator('.configured-model-item').filter({hasText:id});
    const clickCandidate=async id=>{
      await form.locator('[data-provider-candidate="'+id+'"]').click();
      await row(id).locator('[data-card-model-edit]').click();
    };
    const confirm=async()=>{await sheet.locator('.modal-submit').click();await sheet.waitFor({state:'hidden'});};
    const status=expected=>sheet.locator('#model-capacity-status').filter({hasText:expected}).waitFor({state:'visible'});
    const snap=async id=>{if(out)await page.screenshot({animations:'disabled',path:path.join(out,id+'.png')});};
    async function readSaved(){
      await page.waitForFunction(()=>!window.PipiModels.hasUnsavedDraft()&&!document.querySelector('#alert-confirm'));
      assert.equal(await form.locator('button[type="submit"]').count(),0);
      const fresh=await request.get(base+'/api/engine/config');
      assert.equal(fresh.status(),200);const result=await fresh.json();
      assert.ok(!JSON.stringify(result).includes(key));return result.ai;
    }
    await open();
    await page.locator('#view [data-provider-add]').click();
    await page.locator('#overlay [data-template="compatible"]').click();
    await form.locator('[name="baseUrl"]').fill(providerUrl+'/');await form.locator('[name="key"]').fill(key);
    await form.locator('[data-provider-fetch]').click();
    await form.locator('[data-provider-candidate]').first().waitFor();
    assert.equal(await form.locator('[data-provider-candidate]').count(),3);
    assert.match(await form.innerText(),/24,000/);
    assert.match(await form.innerText(),/工具自动尝试/);
    await form.locator('[data-provider-candidate]').last().scrollIntoViewIfNeeded();await snap('01-list');
    await clickCandidate(vision);await status('4,000');
    assert.ok(await check('image').isChecked());assert.ok(await check('tool_use').isChecked());assert.ok(!await check('audio').isChecked());
    assert.equal(await sheet.locator('[name="maxContextTokens"]').inputValue(),'0');
    assert.equal(await sheet.locator('[name="maxTokens"]').inputValue(),'');
    await snap('02-vision');await confirm();
    assert.equal(await form.locator('[data-main-chat]').count(),0);
    await clickCandidate(opaque);await status('工具自动尝试');
    assert.ok(await check('tool_use').isChecked());assert.ok(!await check('image').isChecked());assert.ok(!await check('audio').isChecked());
    await snap('03-opaque');await confirm();
    await clickCandidate('gpt-4o-mini');await status('16,384');
    assert.ok(!await check('tool_use').isChecked());assert.ok(!await check('image').isChecked());
    await page.keyboard.press('Escape');
    await row('gpt-4o-mini').locator('[data-card-model-remove]').click();
    await page.locator('#alert-confirm').click();
    const ai=await readSaved();
    const primary=ai.models.find(m=>m.model===vision),other=ai.models.find(m=>m.model===opaque);
    assert.equal(ai.models.length,2);assert.equal(ai.assign.chat,'');
    assert.equal(primary.discovery.maxContextTokens,24000);assert.equal(primary.discovery.maxOutputTokens,4000);
    assert.equal(other.discovery.toolMode,'auto');
    const edit=id=>form.locator('[data-card-model-edit="'+id+'"]').click();
    const reopen=async()=>{
      await open();
      const toggle=page.locator('#view [data-provider-toggle="'+primary.sourceId+'"]');
      if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
    };
    await reopen();
    await form.locator('[data-provider-candidate="gpt-4o-mini"]').waitFor({state:'visible'});
    assert.match(await form.innerText(),/16,384/);
    const skins=await page.evaluate(()=>window.PipiSkins.installed.map(s=>s.id));
    for(const skin of skins)for(const width of [320,1280]){
      await page.setViewportSize({width,height:820});
      await page.evaluate(async s=>{await window.PipiSkins.select(s);window.Pipi.refresh();},skin);
      assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
      await edit(primary.id);await status('24,000');
      assert.equal(await check('image').isChecked(),true);
      assert.equal(await sheet.evaluate(node=>node.scrollWidth<=node.clientWidth+1),true);
      assert.ok(await sheet.locator('.modal-submit').isVisible());await snap('04-'+skin+'-'+width);
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({width:390,height:844});
    const rename=async(name,summary)=>{
      const field=sheet.locator('[name="model"]');await field.fill(name);await field.blur();await status(summary);
    };
    await edit(primary.id);await status('24,000');
    await rename('temporary-private-name','工具自动尝试');assert.ok(!await check('image').isChecked());
    await rename(vision,'24,000');assert.ok(await check('image').isChecked());
    await check('image').uncheck();
    await sheet.locator('[name="maxContextTokens"]').fill('9500');await status('手动');
    await sheet.locator('summary').click();await sheet.locator('[name="maxTokens"]').fill('800');await confirm();
    await edit(other.id);await status('工具自动尝试');await check('tool_use').uncheck();
    assert.doesNotMatch(await sheet.innerText(),/工具自动尝试/);await confirm();
    await readSaved();await reopen();limit=32000;
    await form.locator('[data-provider-fetch]').click();
    await form.locator('[data-provider-fetch]:enabled').waitFor({state:'visible'});
    await edit(primary.id);await status('手动');
    assert.ok(!await check('image').isChecked());assert.equal(await sheet.locator('[name="maxTokens"]').inputValue(),'800');
    await rename('temporary-private-name','工具自动尝试');
    await rename(vision,'输出上限 4,000');assert.ok(!await check('image').isChecked());
    await sheet.locator('[name="maxContextTokens"]').fill('0');await status('32,000');await snap('05-refreshed');await confirm();
    await edit(other.id);await status('128,000');assert.ok(!await check('tool_use').isChecked());await confirm();
    const updated=await readSaved(),model=updated.models.find(m=>m.model===vision),unknown=updated.models.find(m=>m.model===opaque);
    assert.equal(model.maxContextTokens,0);assert.equal(model.maxTokens,800);assert.equal(model.discovery.maxContextTokens,32000);
    assert.deepEqual(model.capabilities,['text','tool_use']);assert.deepEqual(unknown.capabilities,['text']);
    assert.notEqual(unknown.discovery.toolMode,'auto');
    assert.equal(providerRequests.length,2);assert.ok(providerRequests.every(r=>r.method==='GET'&&r.path==='/v1/models'&&r.auth));
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({engine,browser:browser.version(),skins,widths:[320,390,1280],providerRequests,manualOverrides:true,storedLimits:[model.discovery.maxContextTokens,model.discovery.maxOutputTokens],errors}));
  }catch(error){
    if(out&&page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});
    console.error(errors);throw error;
  }finally{
    await browser.close();await app.close();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));
    if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('pipi-discovery-'))await fs.rm(tmp,{force:true,recursive:true});
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
