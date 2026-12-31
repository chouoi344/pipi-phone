// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const sharp=require('sharp');
let chromium=null;
try{({chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'));}catch{}

const S=require('../lib/state.cjs');
const R=require('../lib/engine/registry.cjs');
const Media=require('../lib/media-store.cjs');
const ImageProcessor=require('../lib/image-processor.cjs');
const ProviderImage=require('../lib/provider-image.cjs');
const PhotoActions=require('../lib/engine/photo-actions.cjs');
const Providers=require('../lib/providers.cjs');
const {createApp}=require('../server.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');

async function noisyPng({width=960,height=1280,alpha=false,transparentCorner=false}={}){
  const channels=alpha?4:3;
  const raw=Buffer.alloc(width*height*channels);
  let seed=0x9e3779b9;
  for(let y=0;y<height;y++){
    for(let x=0;x<width;x++){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const i=(y*width+x)*channels;
      raw[i]=(x*3+(seed>>>24))&255;
      raw[i+1]=(y*2+((seed>>>16)&255))&255;
      raw[i+2]=((x^y)+(seed>>>8))&255;
      if(alpha)raw[i+3]=transparentCorner&&x<120&&y<120?0:255;
    }
  }
  return sharp(raw,{raw:{width,height,channels}}).png({compressionLevel:0}).toBuffer();
}

test('compression defaults use 50% triggerRatio and 50 maxTurns without altering strategy or keepRecentRatio',()=>{
  const s=S.initial();
  R.ensure(s);
  const cfg=R.values(s,'compression');
  assert.equal(cfg.strategy,'summary');
  assert.equal(cfg.triggerRatio,0.5);
  assert.equal(cfg.maxTurns,50);
  assert.equal(cfg.keepRecentRatio,0.3);
});

test('optimizeGeneratedPhoto converts large opaque RGB/RGBA PNGs to smaller progressive JPEG and preserves transparent/small PNGs',async()=>{
  const opaqueRgb=await noisyPng({width:640,height:800,alpha:false});
  assert.ok(opaqueRgb.length>512*1024,'expected >512KB RGB PNG');
  const optRgb=await ImageProcessor.optimizeGeneratedPhoto(opaqueRgb);
  assert.equal(Media.sniffImage(optRgb),'jpeg');
  assert.ok(optRgb.length<opaqueRgb.length*0.5,`expected much smaller JPEG (${optRgb.length} vs ${opaqueRgb.length})`);
  const rgbMeta=await sharp(optRgb).metadata();
  assert.equal(rgbMeta.width,640);
  assert.equal(rgbMeta.height,800);
  assert.equal(rgbMeta.isProgressive,true);

  const opaqueRgba=await noisyPng({width:640,height:800,alpha:true,transparentCorner:false});
  assert.ok(opaqueRgba.length>512*1024,'expected >512KB opaque RGBA PNG');
  const optRgba=await ImageProcessor.optimizeGeneratedPhoto(opaqueRgba);
  assert.equal(Media.sniffImage(optRgba),'jpeg');
  assert.ok(optRgba.length<opaqueRgba.length*0.5);
  const rgbaMeta=await sharp(optRgba).metadata();
  assert.equal(rgbaMeta.width,640);
  assert.equal(rgbaMeta.height,800);
  assert.equal(rgbaMeta.isProgressive,true);

  const transparentPng=await noisyPng({width:640,height:800,alpha:true,transparentCorner:true});
  assert.ok(transparentPng.length>512*1024,'expected >512KB transparent PNG');
  const optTrans=await ImageProcessor.optimizeGeneratedPhoto(transparentPng);
  assert.equal(optTrans,transparentPng);
  assert.equal(Media.sniffImage(optTrans),'png');

  const smallPng=await sharp({create:{width:128,height:128,channels:3,background:'#3388cc'}}).png().toBuffer();
  assert.ok(smallPng.length<=512*1024);
  const optSmall=await ImageProcessor.optimizeGeneratedPhoto(smallPng);
  assert.equal(optSmall,smallPng);

  // Build a >512KB PNG with an acTL chunk (APNG) and ensure optimizeGeneratedPhoto leaves it untouched.
  const apngActl=Buffer.alloc(20);
  apngActl.writeUInt32BE(8,0);apngActl.write('acTL',4);apngActl.writeUInt32BE(2,8);apngActl.writeUInt32BE(0,12);
  const apng=Buffer.concat([opaqueRgb.subarray(0,33),apngActl,opaqueRgb.subarray(33)]);
  const optApng=await ImageProcessor.optimizeGeneratedPhoto(apng);
  assert.equal(optApng,apng,'animated PNG (acTL) must never be flattened to static JPEG');
});

test('ProviderImage.collect stores large opaque AI PNG as JPEG file on disk',async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-photo-opt-'));
  try{
    const png=await noisyPng({width:640,height:800,alpha:false});
    assert.ok(png.length>512*1024);
    let reportedInfo;
    const saved=await ProviderImage.collect(
      {timeoutSeconds:15},
      {buffer:png},
      {dataDir:dir,onImageInfo:info=>{reportedInfo=info;}}
    );
    assert.match(saved,/^\/api\/media\/[a-f0-9]{64}\.jpg$/);
    assert.equal(reportedInfo.width,640);
    assert.equal(reportedInfo.height,800);
    const file=Media.describeMediaFile(dir,saved.slice('/api/media/'.length));
    assert.ok(file&&file.mime==='image/jpeg'&&file.size<png.length*0.5);
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('send_photo attaches server-generated WebP meta.thumb to delivered chat image message',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-photo-thumb-'));
  try{
    const state=S.initial();
    R.ensure(state);
    state.settings.ai.sources=[{id:'src',name:'Test',baseUrl:'https://example.com',key:'k',protocol:'openai-compatible'}];
    state.settings.ai.models=[{id:'img1',sourceId:'src',model:'mock-img',kind:'image',capabilities:[]}];
    state.settings.ai.assign.image='img1';
    S.apply(state,'role.save',{name:'拍照好友',momentsAutoEnabled:false});
    const roleId=state.roles[0].id;
    const png=await noisyPng({width:640,height:800,alpha:false});
    const savedOriginal=Media.saveImage(dir,png);
    t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{
      opts.onImageInfo?.({width:640,height:800});
      return savedOriginal;
    });
    const ctx={
      getState:()=>state,
      mutate:fn=>({value:fn(state)}),
      roleId,
      dataDir:dir,
      now:()=>Date.now()
    };
    const result=await PhotoActions.execute({mode:'scene',description:'窗边一杯热咖啡'},ctx);
    const msg=state.messages.find(m=>m.id===result.messageId);
    assert.ok(msg,'delivered image message missing');
    assert.equal(msg.type,'image');
    assert.equal(msg.content,savedOriginal);
    assert.equal(msg.meta.width,640);
    assert.equal(msg.meta.height,800);
    assert.match(msg.meta.thumb,/^\/api\/media\/[a-f0-9]{64}\.webp$/);
    const thumbFile=Media.describeMediaFile(dir,msg.meta.thumb.slice('/api/media/'.length));
    assert.ok(thumbFile&&thumbFile.mime==='image/webp'&&thumbFile.size<50*1024);
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
});

test('browser chat bubble uses server thumbnail without fetching raw PNG, lightbox previews immediately and reveals decoded original',{skip:!chromium,timeout:30000},async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-photo-browser-'));
  let app,browser,context,releaseOriginal=()=>{};
  try{
    activation.seedInstallation(dir);
    const largePng=await noisyPng({width:768,height:1024,alpha:false});
    assert.ok(largePng.length>1024*1024,'expected >1MB PNG fixture');
    const url=Media.saveImage(dir,largePng);
    const initial=S.initial();
    R.ensure(initial);
    S.apply(initial,'role.save',{name:'秒开图好友',momentsAutoEnabled:false});
    const roleId=initial.roles[0].id;
    const msg=S.message(initial,initial.roles[0],'assistant',url,'image',{meta:{width:768,height:1024}});

    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    await app.listen();
    const origin='http://127.0.0.1:'+app.server.address().port;

    browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,serviceWorkers:'block'});
    const page=await context.newPage();
    page.setDefaultTimeout(12000);
    const errors=[],originalGets=[],thumbGets=[];
    const originalHold=new Promise(resolve=>{releaseOriginal=resolve;});
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**'+url+'*',async route=>{
      const reqUrl=new URL(route.request().url());
      if(reqUrl.pathname!==url)return route.continue();
      if(reqUrl.searchParams.has('thumb')){
        thumbGets.push(reqUrl.pathname+reqUrl.search);
        return route.continue();
      }
      originalGets.push(reqUrl.pathname);
      await originalHold;
      return route.continue();
    });

    await page.goto(origin);
    await page.locator('#dismiss-notice').click();
    await page.locator('.first-notice').waitFor({state:'detached'});
    await page.locator('[name=displayName]').fill('图片验收');
    await page.locator('[name=password]').fill('Photo-Fast-2026');
    await page.locator('[name=confirmPassword]').fill('Photo-Fast-2026');
    await page.locator('#auth-form [type=submit]').click();
    await page.locator('#view[data-route=chats]').waitFor();
    console.log('STEP: auth done');

    // Open chat and wait for bubble thumbnail decode.
    await page.evaluate(id=>window.Pipi.showView('chat',id),roleId);
    const photo=page.locator('#view [data-bubble="'+msg.id+'"] img.chat-photo');
    await photo.waitFor();
    console.log('STEP: photo element visible', await photo.getAttribute('src'));
    await photo.evaluate(img=>img.complete&&img.naturalWidth?img.decode():new Promise((res,rej)=>{img.onload=()=>img.decode().then(res,rej);img.onerror=()=>rej(new Error('thumb load failed'));}));
    console.log('STEP: thumb decoded', {thumbGets,originalGets});
    assert.ok(thumbGets.length>=1,'expected thumbnail fetch for legacy image without meta.thumb');
    assert.ok(thumbGets.every(p=>p.includes('?thumb=320')||p.includes('?thumb=640')));
    assert.equal(originalGets.length,0,'chat bubble must not fetch raw >1MB PNG');

    // Open lightbox while original response is held open -> preview layer must appear immediately without loading label!
    await page.locator('#view [data-bubble="'+msg.id+'"]').click();
    await page.locator('#overlay > .image-viewer').waitFor();
    console.log('STEP: lightbox opened');
    const stateBefore=await page.evaluate(()=>{
      const preview=document.querySelector('.image-stage-preview');
      const full=document.querySelector('.image-stage > img');
      const label=document.querySelector('.image-loading-label');
      return {previewHidden:preview.hidden,previewBg:preview.style.backgroundImage,fullHidden:full.hidden,labelHidden:label.hidden};
    });
    assert.equal(stateBefore.previewHidden,false,'preview layer must be visible immediately');
    console.log('STEP: lightbox stateBefore', {previewBg:stateBefore.previewBg});
    assert.ok(stateBefore.previewBg.includes(url+'?thumb=640'),'2x DPR lightbox preview must reuse cached ?thumb=640 variant');
    // Confirm legacy server-thumbnailed bubble did NOT trigger redundant client backfill upload/state mutation!
    const savedThumbAfter=await page.evaluate(id=>window.Pipi.getState().messages.find(m=>m.id===id)?.meta?.thumb||'',msg.id);
    assert.equal(savedThumbAfter,'','server-thumbnailed legacy image must not be re-encoded and backfilled by client');
    assert.equal(stateBefore.fullHidden,true,'full image stays hidden until decoded');
    assert.equal(stateBefore.labelHidden,true,'loading text stays hidden when preview is shown');

    // Release delayed original -> full decoded image reveals atomically and preview clears!
    releaseOriginal();
    await page.waitForFunction(()=>{
      const full=document.querySelector('.image-stage > img');
      const preview=document.querySelector('.image-stage-preview');
      return full&&!full.hidden&&full.complete&&full.naturalWidth===768&&preview.hidden;
    });
    const downloadPromise=page.waitForEvent('download');
    await page.locator('.opt-lb-pill .image-save').click();
    const download=await downloadPromise;
    const downloaded=await fs.readFile(await download.path());
    assert.deepEqual(downloaded,largePng,'保存原图 must still download the exact original PNG bytes');
    assert.deepEqual(errors,[]);
  }finally{
    releaseOriginal?.();
    await context?.close();
    await browser?.close();
    await app?.close();
    await fs.rm(dir,{recursive:true,force:true});
  }
});
