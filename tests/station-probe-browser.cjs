// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const catalog={pipi:'gemini-3.8-flash-按次','pipi-voice':'breeze-tts-2','pipi-image':'gpt-image-2.5-sunburst','pipi-auxiliary':'mimo-v2.5-asr'};
async function run(){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-station-browser-'));
  const app=createApp({dataDir:directory,host:'127.0.0.1',port:0,stationProbeRequest:async config=>{
    if(config.key.includes('BAD'))throw Object.assign(Error('isolated denied'),{upstreamStatus:403});
    if(config.key.includes('TEMP'))throw Object.assign(Error('isolated unavailable'),{upstreamStatus:503});
    return {data:[{id:catalog[config.id]}]};
  }});
  await app.listen();
  const browser=await chromium.launch({headless:true,ignoreDefaultArgs:['--hide-scrollbars'],...(process.env.PIPI_BROWSER_EXECUTABLE?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{})});
  if(process.env.PIPI_SCREENSHOTS_DIR)await fs.mkdir(process.env.PIPI_SCREENSHOTS_DIR,{recursive:true});
  const errors=[];
  try{
    const page=await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'}),base='http://127.0.0.1:'+app.server.address().port;
    page.on('pageerror',error=>errors.push(error.message));
    const auth=await page.context().request.post(base+'/api/setup',{headers:{Origin:base},data:{displayName:'分组验证测试',password:'Isolated-Station-Browser-2026!'}});
    assert.equal(auth.status(),200);
    await page.goto(base);await page.waitForFunction(()=>Boolean(window.Pipi?.getState()));
    const notice=page.locator('#dismiss-notice');if(await notice.isVisible())await notice.click();
    for(const skin of ['classic','waterdrop','moon'])for(const width of [390,1280]){
      await page.setViewportSize({width,height:844});
      await page.evaluate(async skin=>{PipiSkins.configure({waterdropActivated:true,moonActivated:true});await PipiSkins.select(skin);PipiEngine.openSettings('providers');},skin);
      await page.locator('#model-relay').click();
      const editor=page.locator('#overlay > .page-editor');
      for(const label of ['对话模型','语音模型','GPT画图模型','辅助模型'])assert.equal(await editor.locator('.relay-group-badge').filter({hasText:label}).count(),1);
      for(const id of Object.keys(catalog))await editor.locator('[name="'+id+'"]').fill(id==='pipi-voice'?'BAD-VOICE':'GOOD-'+id);
      const submit=editor.locator('#relay-auto');await submit.click();
      const voice=editor.locator('[data-relay-probe="pipi-voice"]');await voice.waitFor({state:'visible'});
      await page.waitForFunction(()=>document.querySelector('[data-relay-probe="pipi-voice"]').dataset.status==='error');
      assert.match(await voice.innerText(),/语音模型/);assert.equal(await editor.locator('[data-relay-save-unverified]').isVisible(),false);
      assert.equal(await editor.locator('[name="pipi-voice"]').inputValue(),'BAD-VOICE');
      await editor.locator('[name="pipi-voice"]').fill('TEMP-VOICE');await submit.click();
      const saveAnyway=editor.locator('[data-relay-save-unverified]');await saveAnyway.waitFor({state:'visible'});
      assert.equal(await voice.getAttribute('data-status'),'warning');
      const bounds=await editor.evaluate(element=>({width:element.getBoundingClientRect().width,scrollWidth:element.scrollWidth,clientWidth:element.clientWidth}));
      assert.ok(bounds.width<=width+1&&bounds.scrollWidth<=bounds.clientWidth+1,skin+' '+width+' no horizontal overflow');
      const body=editor.locator('.modal-body');
      const scroll=await body.evaluate(element=>{
        const style=getComputedStyle(element);
        element.scrollTop=element.scrollHeight;
        return {gutter:element.offsetWidth-element.clientWidth-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth),
          top:element.scrollTop,range:element.scrollHeight-element.clientHeight,overflow:style.overflowY};
      });
      assert.ok(scroll.gutter<=1,skin+' native scrollbar must not consume phone width');
      assert.match(scroll.overflow,/auto|scroll/);
      assert.ok(scroll.range<1||scroll.top>0,skin+' last action reachable');
      if(process.env.PIPI_SCREENSHOTS_DIR)await page.screenshot({path:path.join(process.env.PIPI_SCREENSHOTS_DIR,skin+'-'+width+'.png'),fullPage:true});
      await saveAnyway.click();await editor.waitFor({state:'detached'});
      const stored=JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json).settings.ai;
      assert.ok(stored.sources.filter(source=>source.builtin).every(source=>source.key));
      console.log(skin+' '+width+'px: real group labels, red refusal, yellow explicit save and retained key input passed');
    }
    assert.deepEqual(errors,[]);
  }finally{await browser.close();await app.close();await fs.rm(directory,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
