// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),{pathToFileURL,fileURLToPath}=require('node:url');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const out=process.argv[2]; if(out)fs.mkdirSync(out,{recursive:true});
(async()=>{
  const br=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  try{
  for(const width of [1280,390,320]){
    const p=await br.newPage({viewport:{width,height:850},acceptDownloads:true,deviceScaleFactor:width>1000?.85:1});
    p.setDefaultTimeout(6000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('requestfailed',r=>{if(r.failure().errorText!=='net::ERR_ABORTED')errors.push(r.url())});
    const check=async(name,all=false)=>{
      const stats=await p.evaluate(async all=>{
        await document.fonts.ready;
        const imgs=Array.from(document.images);
        if(all)await Promise.all(imgs.map(async i=>{i.loading='eager';try{await i.decode()}catch{}}));
        return {wide:document.documentElement.scrollWidth-innerWidth,dialog:document.querySelector('dialog[open]')?.scrollWidth-document.querySelector('dialog')?.clientWidth||0,broken:all?imgs.filter(i=>!i.naturalWidth).map(i=>i.src.slice(0,100)):[],paths:[...document.links].filter(a=>a.protocol==='file:').map(a=>a.href)};
      },all);
      assert.ok(stats.wide<=1&&stats.dialog<=1,name+' overflow '+JSON.stringify([stats.wide,stats.dialog]));
      assert.deepEqual(stats.broken,[],name);
      for(const url of stats.paths)assert.ok(fs.existsSync(fileURLToPath(url)),'unresolved '+url);
      if(out&&name)await p.screenshot({path:path.join(out,name+'-'+width+'.png')});
    };
    await p.goto(pathToFileURL(path.join(__dirname,'index.html')).href);
    const click=sel=>p.locator(sel).first().click();
    await p.locator('#results').waitFor();
    assert.ok(await p.locator('[data-open]').count()>=44);
    await check('components',true);
    await p.selectOption('#sampleSkin','moon');await check('moon',true);
    await p.selectOption('#sampleSkin','classic');await check('',true);
    await p.fill('#search','新建 笔记');await click('[data-open]');
    await p.locator('dialog[open]').waitFor();
    assert.match(await p.locator('#detail').innerText(),/favorite-note-editor/);
    await check('detail',true);await click('dialog [data-lookup]');
    assert.ok(await p.locator('[data-open]').count());
    await click('[data-mode="1"]');await check('icons',true);
    await click('[data-sub="2"]');assert.equal(await p.locator('[data-open]').count(),40);
    await p.fill('#search','红包');await click('[data-open]');
    assert.match(await p.locator('#detail').innerText(),/--wd-symbol-pos/);
    await check('sprite',true);await p.keyboard.press('Escape');
    await click('[data-sub="3"]');await p.fill('#search','');await click('#more');await check('',true);
    await click('[data-sub="1"]');await click('#more');await check('',true);
    await click('[data-mode="2"]');await check('variables');
    await p.fill('#search','--accent-btn');await click('[data-open]');await check('token');await p.keyboard.press('Escape');
    await click('[data-mode="3"]');await p.fill('#search','通讯录');await click('[data-open]');await click('dialog [data-route]');
    assert.equal(await p.locator('#scope').inputValue(),'contacts');await check('source');
    await click('[data-sub="1"]');await click('[data-open]');await check('native');await p.keyboard.press('Escape');
    await click('#start');await p.fill('[data-field=id]','waterdrop');assert.equal(await p.locator('#save').count(),0);
    await p.fill('[data-field=id]','new-theme');await p.fill('[data-field=accent]','#465872');
    const [fetch]=await Promise.all([p.waitForEvent('download'),click('#save')]);
    assert.equal(fetch.suggestedFilename(),'new-theme.css');
    const css=fs.readFileSync(await fetch.path(),'utf8');
    assert.ok(css.includes('--accent: #465872;')&&css.includes('html[data-skin="new-theme"]')&&!css.includes('waterdrop'));
    await check('starter');
    assert.deepEqual(errors,[]);
    await p.close(); console.log(width,'OK');
  }
  } finally {await br.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
