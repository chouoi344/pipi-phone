// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');

test('WebKit file menu actions keep the tap, dispose inputs and wait for history before showing the next layer',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'picker-webkit-'));
  const app=createApp({dataDir:dir,initialState:sampleState,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[]});
  let browser;
  t.after(async()=>{await browser?.close();await app.close();await fs.rm(dir,{recursive:true,maxRetries:3});});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await webkit.launch();
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844},serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  assert.equal((await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离',password:'test-only-picker'}})).status(),200);
  await page.addInitScript(()=>{
    // A Playwright filechooser event alone fires even if WebKit has lost the gesture.
    const probe=()=>{
      const span=document.createElement('span');
      span.textContent='probe';document.body.append(span);
      getSelection().selectAllChildren(span);
      const active=document.queryCommandEnabled('copy');
      span.remove();return active;
    };
    let tap,started;
    document.addEventListener('click',event=>{
      if(event.target.closest('[data-sheet]')){tap=event;started=performance.now();}
    },true);
    const click=HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click=function(){
      if(this.type==='file')window.pickerResult={connected:this.isConnected,sync:!!tap?.eventPhase,trusted:tap?.isTrusted,
        gesture:probe(),accept:this.accept,multiple:this.multiple,capture:this.getAttribute('capture'),delay:Math.round(performance.now()-started)};
      return click.call(this);
    };
    window.checkGesture=probe;
  });
  const png={name:'photo.png',mimeType:'image/png',buffer:await require('sharp')({create:{width:140,height:140,channels:3,background:'#3976bc'}}).png().toBuffer()};
  const txt={name:'南枝.txt',mimeType:'text/plain',buffer:Buffer.from('保留正文')};
  const tap=selector=>page.locator(selector).first().tap();
  const wait=selector=>page.locator(selector).first().waitFor();
  const closed=()=>page.evaluate(()=>Pipi.afterOverlayBack());
  const show=async(name,arg)=>{await page.evaluate(([name,arg])=>Pipi.showView(name,arg),[name,arg]);await wait('#view[data-route="'+name+'"]');};
  async function pick(trigger,label,accept,file,{multiple=false,capture=null}={}){
    await tap(trigger);
    const option=page.locator('#overlay [data-sheet]').filter({hasText:label});
    const [chooser]=await Promise.all([page.waitForEvent('filechooser'),option.tap()]);
    const {delay,...result}=await page.evaluate(()=>window.pickerResult);
    assert.deepEqual(result,{connected:true,sync:true,trusted:true,gesture:true,accept,multiple,capture},label);
    console.log(label,delay+'ms',file?'change':'cancel');
    if(file)await chooser.setFiles(file);
    else await chooser.element().evaluate(el=>el.dispatchEvent(new Event('cancel')));
    await closed();
    assert.equal(await page.locator('body > input[type=file]').count(),0);
  }
  for(const reducedMotion of ['no-preference','reduce']){
    await page.emulateMedia({reducedMotion});
    await page.goto(origin);await page.waitForFunction(()=>window.Pipi?.getState()?.profile&&document.querySelector('#view[data-route]'));
    assert.equal(await page.evaluate(()=>new Promise(resolve=>{
      const animation=document.body.animate([{opacity:1},{opacity:1}],180);
      animation.onfinish=()=>resolve(window.checkGesture());
    })),false);
    await show('role-personas');
    await pick('[data-rp-action=create-menu]','导入 TXT 人设','.txt,text/plain',txt);
    await wait('#view .rp-archive');
    for(const file of [null,png])await pick('[data-rp-action=avatar]','上传头像','image/png,image/jpeg,image/webp,image/gif',file);
    await wait('.rp-portrait img');
    assert.equal(await page.locator('.rp-name').innerText(),'南枝');
    await tap('[data-rp-action=save]');
    await page.waitForFunction(()=>!PipiPersonas.busy()&&document.querySelector('.rp-save')?.disabled);
    await show('moments');
    await pick('[data-action=compose-moment]','拍摄','image/*',null,{capture:'environment'});
    await pick('[data-action=compose-moment]','从手机相册中选择','image/*',[png,png],{multiple:true});
    await wait('#moment-photo-items .compose-photo-item:nth-child(2)');
    await page.keyboard.press('Escape');await closed();
    if(await page.locator('#alert-confirm').count()){await tap('#alert-confirm');await closed();}
    await page.waitForFunction(()=>!document.querySelector('#overlay').childElementCount);
    await show('me');await show('moments',{roleId:'me'});
    await pick('#moment-own-more','更换朋友圈封面','image/*',png);
    await wait('[data-crop-cancel]');await tap('[data-crop-cancel]');await closed();
    await wait('#moment-cover-change');
    await page.keyboard.press('Escape');await closed();
    await wait('#moment-own-more');
  }
  assert.deepEqual(errors,[]);
});
