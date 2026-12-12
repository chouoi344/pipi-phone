// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Isolated, opt-in UI check for a page boundary inside one multi-photo post.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const sharp = require('sharp');
const {chromium} = require(process.env.PIPI_PLAYWRIGHT_MODULE || 'playwright');
const {createApp} = require('../server.cjs'), S = require('../lib/state.cjs');
const media = require('../lib/media-store.cjs'), activation = require('./fixtures/waterdrop-activation.cjs');
const output = path.resolve(process.env.PIPI_ALBUM_OUTPUT || path.join(__dirname,'../test-results/moment-album-paging'));
async function verify(browser, origin, images, width, skin) {
  const context = await browser.newContext({viewport:{width,height:844},hasTouch:width<600,serviceWorkers:'block',reducedMotion:'reduce'});
  try {
    const page = await context.newPage(), errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(8000);
    await page.goto(origin);
    if(await page.locator('#dismiss-notice').count())await page.locator('#dismiss-notice').click();
    if(await page.locator('[name=displayName]').count()){
      await page.locator('[name=displayName]').fill('相册分页验收');
      await page.locator('[name=confirmPassword]').fill('Isolated-Album-Paging-Only');
    }
    await page.locator('[name=password]').fill('Isolated-Album-Paging-Only');
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('#view[data-route=chats]').waitFor();
    if(skin==='waterdrop')await page.evaluate(async code=>{
      PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));
      await PipiSkins.select('waterdrop');
    },activation.code);
    // Only the first image of page two has this URL. Its original is available.
    let failedThumbs = 0;
    await page.route(url=>url.pathname===images[2]&&url.searchParams.has('thumb'),route=>{
      failedThumbs++;
      return route.fulfill({status:503,body:'thumbnail unavailable'});
    });
    await page.evaluate(()=>Pipi.showView('moment-album'));
    const root = page.locator('#view .feature-content'), photos = root.locator('[data-album-photo]');
    await photos.first().waitFor();
    assert.equal(await photos.count(),72);
    await page.evaluate(()=>{window.firstTile=document.querySelector('#view [data-album-photo]');});
    await photos.first().locator('img').evaluate(img=>img.decode());
    await page.screenshot({path:path.join(output,skin+'-'+width+'.png')});
    await root.locator('[data-album-more]').evaluate(button=>button.click());
    assert.equal(await photos.count(),144);
    assert.equal(await page.evaluate(()=>window.firstTile===document.querySelector('#view [data-album-photo]')),true);
    const third = photos.nth(72);
    assert.equal(await third.getAttribute('data-album-index'),'2');
    const tile = third.locator('img');
    assert.equal(await tile.getAttribute('data-image-original'),images[2]);
    await tile.scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>document.querySelectorAll('#view [data-album-photo] img')[72]?.complete);
    assert.ok(failedThumbs>0,'second page requested the thumbnail');
    assert.ok(await tile.evaluate(img=>img.naturalWidth>0),'failed thumbnail on appended page must use the original image');
    assert.equal(await tile.getAttribute('src'),images[2]);
    await tile.click();
    const current = page.locator('.image-stage > img');
    await current.evaluate(img=>img.decode());
    assert.equal(await current.getAttribute('src'),images[2]);
    assert.equal(await page.locator('.image-counter').textContent(),'3 / 5');
    await page.locator('.lightbox-close').click();
    await page.locator('.image-viewer').waitFor({state:'detached'});
    await page.waitForFunction(()=>document.querySelector('#view .feature-content').scrollTop>0);
    await page.evaluate(()=>Pipi.refresh());
    await page.waitForFunction(()=>document.querySelector('#view .feature-content').scrollTop>0);
    assert.ok(await photos.count()>=144);
    await page.setViewportSize({width:1024,height:720});
    await page.waitForFunction(()=>document.querySelector('#view .moment-media-grid').scrollWidth<=document.querySelector('#view .feature-content').clientWidth+1);
    await page.setViewportSize({width,height:844});
    for(const target of [216,225]){
      if(await photos.count()>=target)continue;
      await root.evaluate(el=>{el.scrollTop=el.scrollHeight;});
      await page.waitForFunction(n=>document.querySelectorAll('#view [data-album-photo]').length>=n,target);
    }
    assert.equal(await root.locator('[data-album-more]').count(),0);
    const observed = await photos.evaluateAll(nodes=>nodes.map(n=>n.dataset.albumPhoto+':'+n.dataset.albumIndex));
    assert.deepEqual(observed,Array.from({length:225},(_,k)=>'mine-'+(44-Math.floor(k/5))+':'+k%5));
    await page.locator('#view [data-album-tab=status]').click();
    await root.locator('.moment-status-album').waitFor();
    await page.locator('#view [data-album-tab=photos]').click();
    await photos.first().waitFor();
    assert.equal(await photos.count(),72);
    await root.locator('#moment-album-timeline').evaluate(button=>button.click());
    await page.locator('#view .own-album-page').waitFor();
    assert.equal(await page.locator('#view [data-album-moment]').count(),46);
    await page.locator('#view #moment-own-search').click();
    const query=page.locator('#moment-own-query'),rows=page.locator('#moment-own-results [data-own-result]');
    await query.waitFor();
    assert.equal(await rows.count(),40);
    await query.fill('第0项');
    assert.equal(await rows.count(),1);
    assert.equal(await rows.first().getAttribute('data-own-result'),'mine-0');
    await query.fill('找不到');
    assert.equal(await rows.count(),0);
    await query.fill('测试动态');
    assert.equal(await rows.count(),40);
    await page.locator('#moment-own-results').evaluate(el=>{const scroll=el.closest('.modal-body');scroll.scrollTop=scroll.scrollHeight;});
    await rows.nth(45).waitFor();
    assert.equal(await rows.count(),46);
    await rows.last().click();
    await page.locator('.moment-detail[data-detail-moment="mine-0"]').waitFor();
    assert.deepEqual(errors,[]);
    return {width,skin,photos:observed.length,preservedPreview:true,timeline:46,thumbnailFallback:true,errors};
  } finally {await context.close();}
}
async function main() {
  await fs.mkdir(output,{recursive:true});
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-album-check-'));
  let app,browser;
  try {
    activation.seedInstallation(dataDir);
    const images=[];
    for(const background of ['#7ea196','#8cb7c7','#e4d4b3','#b6b4d7','#dfbbae']){
      const buffer=await sharp({create:{width:320,height:420,channels:3,background}}).png().toBuffer();
      images.push(media.saveImage(dataDir,buffer));
    }
    const s=S.initial(),now=Date.now();
    S.apply(s,'role.save',{name:'隔离测试好友',outreachEnabled:false,momentsAutoEnabled:false});
    const post={authorId:'me',content:'测试动态',visibility:'all',images,comments:[],likes:[]};
    s.moments=Array.from({length:45},(_,i)=>({...post,id:'mine-'+i,content:'测试动态第'+i+'项',createdAt:now-(46-i)*60000}));
    const boundaryImages=images.slice();
    boundaryImages[2]=media.saveImage(dataDir,await sharp({create:{width:400,height:320,channels:3,background:'#699490'}}).png().toBuffer());
    s.moments[30].images=boundaryImages;
    s.moments.push({...post,id:'friend',authorId:s.roles[0].id,createdAt:now-5000},{...post,id:'text-only',images:[],createdAt:now});
    app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen();
    browser=await chromium.launch(process.env.PIPI_BROWSER_EXECUTABLE?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{channel:'chrome'});
    const results=[];
    for(const width of [390,320,1280])for(const skin of ['classic','waterdrop']){
      results.push(await verify(browser,'http://127.0.0.1:'+port,boundaryImages,width,skin));
      await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
    }
    console.log(results);
  } finally {
    await browser?.close();
    await app?.close();
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
