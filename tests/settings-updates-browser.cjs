// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Only the About screen. Always exercise every bundled skin, even in a short run.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const native=fs.readFileSync(path.join(__dirname,'../android/app/src/main/res/raw/app_update_entry.js'),'utf8');
const output=process.env.PIPI_UPDATE_UI_OUTPUT;

async function scenario(browser,mode){
  const localMode=mode==='android-local',android=mode.startsWith('android');
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-about-'));
  let app,context;
  try{
    activation.seedInstallation(dataDir);
    const publicDir=localMode?path.join(dataDir,'phone'):undefined;
    if(localMode)await require('../scripts/build-assets.cjs').writeRelease(publicDir);
    app=createApp({host:'127.0.0.1',port:0,dataDir,localMode,publicDir,mediaTimers:false,providerUrlAllowlist:[],
      waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
    const origin='http://127.0.0.1:'+(await app.listen()).port;
    context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,
      serviceWorkers:'block',reducedMotion:'reduce',
      ...(android?{userAgent:'Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36 PipiPhoneAndroid/1.0 PipiPhoneUpdater/3'}:{})});
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(7000);
    page.on('pageerror',error=>errors.push(error.message));
    const checks=[];
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==origin)return r.abort();
      if(u.pathname==='/api/updates/check'){
        checks.push(u.pathname);
        const version=require('../package.json').version;
        return r.fulfill({json:{state:'ok',current:version,release:{version},canUpdate:false}});
      }
      return r.continue();
    });
    if(mode==='ios')await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
    const result=await context.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{password:crypto.randomUUID(),displayName:'验收'}});
    assert.equal(result.status(),200);
    await page.goto(origin);
    if(await page.locator('#dismiss-notice').isVisible())await page.locator('#dismiss-notice').click();
    await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    assert.equal(await page.evaluate(()=>Pipi.isLocalMode()),localMode);
    if(android)await page.evaluate(native);
    const skins=await page.evaluate(async code=>{
      PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));
      return PipiSkins.installed.map(item=>item.id);
    },activation.code);
    const wanted=[...(localMode?[]:['网页程序更新']),...(android?['安卓 App 更新']:[]),'连接诊断'];
    const q=s=>page.locator('#view '+s);
    await q('[data-nav=me]').click();
    await q('[data-action=settings]').click();
    for(const skin of skins){
      await page.evaluate(async id=>{await PipiSkins.select(id);Pipi.refresh();},skin);
      assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
      for(const width of [390,320]){
        await page.setViewportSize({width,height:width===390?844:640});
        await q('[data-action=about]').click();
        await q('.about-updates').waitFor();
        const inspect=async()=>{
          assert.deepEqual(await q('.about-updates .cell-title').allTextContents(),wanted);
          assert.equal(await q('[data-android-app-update]').count(),android?1:0);
          assert.equal(await q('[data-update-entry]').count(),localMode?0:1);
        };
        await inspect();
        await page.evaluate(()=>Pipi.refresh());
        await q('.about-updates').scrollIntoViewIfNeeded();
        await inspect();
        for(const cell of await q('.about-updates .cell').all()){
          const visible=await cell.evaluate(el=>{
            const b=el.getBoundingClientRect(),text=el.querySelector('.cell-title');
            return b.left>=-1&&b.right<=innerWidth+1&&b.height>=40&&text.scrollWidth<=text.clientWidth+1&&
              el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
          });
          assert.ok(visible,mode+' '+skin+' '+width+' '+await cell.innerText());
        }
        const shot=async suffix=>{
          if(output)await page.screenshot({path:path.join(output,[mode,skin,width,suffix].join('-')+'.png')});
        };
        await shot('entries');
        if(!localMode){
          await q('[data-update-entry] summary').click();
          await q('[data-update-check]:enabled').waitFor();
          await q('[data-update-check]').scrollIntoViewIfNeeded();
          await shot('expanded');
          await q('[data-update-entry] summary').click();
        }
        if(android){
          const link=q('[data-android-app-update] a');
          assert.equal(await link.getAttribute('href'),'/__android/update');
          await link.click({trial:true});
        }
        if(android) {
          await page.emulateMedia({reducedMotion:'no-preference'});
          await page.evaluate(()=>{
            const view=document.querySelector('#view'),group=view.querySelector('.about-updates');
            const read=()=>[...group.querySelectorAll(':scope > .section')].map(row=>{
              const style=getComputedStyle(row);
              // An unpainted row over a white card is visually the same as a white row.
              const color=style.backgroundColor==='rgba(0, 0, 0, 0)'?getComputedStyle(group).backgroundColor:style.backgroundColor;
              return [row.offsetWidth,style.marginLeft,style.marginBottom,color];
            });
            const before=read();
            const observer=new MutationObserver(()=>{
              if(view.id==='view')return;
              observer.disconnect();
              window.updateRowTransition={before,sliding:read()};
            });
            delete window.updateRowTransition;
            observer.observe(view,{attributes:true,attributeFilter:['id']});
          });
        }
        await q('[data-action=back]').click();
        await page.locator('#view[data-route=settings]').waitFor();
        if(android){
          const transition=await page.evaluate(()=>window.updateRowTransition);
          assert.ok(transition?.before.length,'no update row observed during back gesture');
          assert.deepEqual(transition.sliding,transition.before,mode+' '+skin+' '+width+' back transition');
          await page.waitForFunction(()=>!document.querySelector('.view-stack-sliding'));
          await page.emulateMedia({reducedMotion:'reduce'});
        }
        console.log('PASS',mode,skin,width,wanted.join(' / '));
      }
    }
    assert.deepEqual(errors,[]);
    if(localMode)assert.equal(checks.length,0);
    else assert.ok(checks.length>0);
  }finally{
    await context?.close();await app?.close();fs.rmSync(dataDir,{recursive:true,force:true});
  }
}
(async()=>{
  if(output)fs.mkdirSync(output,{recursive:true});
  const chrome=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  let safari;
  try{
    safari=await webkit.launch();
    const results=await Promise.allSettled(['android-local','android-server','ios','web'].map(mode=>scenario(mode==='ios'?safari:chrome,mode)));
    for(const r of results)if(r.status==='rejected'){console.error(r.reason);process.exitCode=1;}
  }finally{await chrome.close();await safari?.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
