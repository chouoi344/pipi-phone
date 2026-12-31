// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');const S=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs'),{createApp}=require('../server.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const out=process.env.PIPI_VARIANTS_OUTPUT||path.resolve(__dirname,'../../codex-handoff-v2/verification/stage3/image-variants0130'),results=[],scenarioErrors=[];let browser,sourceHashes;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function seedChatImages(page, dataDir, initial) {
 const samples=await page.evaluate(()=>{
  function picture(background, mime='image/png', right=''){
   const canvas=document.createElement('canvas');canvas.width=64;canvas.height=32;
   const ctx=canvas.getContext('2d');
   if(background){ctx.fillStyle=background;ctx.fillRect(0,0,64,32);}
   if(right){ctx.fillStyle=right;ctx.fillRect(32,0,32,32);}
   return canvas.toDataURL(mime).split(',')[1];
  }
  return {transparentColor:picture('', 'image/png', '#00cc66'),black:picture('#000','image/jpeg'),
   transparent:picture('','image/webp'),good:picture('#1580af','image/jpeg'),
   red:picture('#dd2020'),orange:picture('#ef8020'),purple:picture('#c02da3'),blue:picture('#2252b2')};
 });
 const urls=Object.fromEntries(Object.entries(samples).map(([key,base64])=>[key,Media.saveImage(dataDir,Buffer.from(base64,'base64'))]));
 const old=S.message(initial,initial.roles[0],'assistant',urls.transparentColor,'image');
 const previews={};
 const missing='/api/media/'+'3'.repeat(64)+'.jpg';
 for(const [kind,thumb,original] of [['black',urls.black,urls.red],['transparent',urls.transparent,urls.orange],['missing',missing,urls.purple],['good',urls.good,urls.blue]]){
  const message=S.message(initial,initial.roles[1],'assistant',original,'image',{meta:{thumb}});
  previews[kind]={id:message.id,thumb,original};
 }
 return {old,previews};
}
async function run(width,height,mode='new',skin='classic'){
 const temp=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-variants-0130-')),dataDir=path.join(temp,'data'),initial=S.initial();S.apply(initial,'role.save',{name:'图片隔离甲',momentsAutoEnabled:false});S.apply(initial,'role.save',{name:'图片隔离乙',momentsAutoEnabled:false});
 initial.settings.ai.sources=[{id:'src',name:'Mock',baseUrl:'https://example.invalid/v1',key:'mock-key',protocol:'openai-compatible'}];
 initial.settings.ai.models=[{id:'m1',sourceId:'src',model:'mock-chat',kind:'chat',capabilities:['text','image']}];
 initial.settings.ai.assign.chat='m1';
 const roleId=initial.roles[0].id,otherId=initial.roles[1].id;
 activation.seedInstallation(dataDir);
 const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block'}),page=await context.newPage();
 const {old,previews}=await seedChatImages(page,dataDir,initial);
 const oldGif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'),oldUrl=old.content;
 const app=createApp({host:'127.0.0.1',port:0,dataDir,waterdropPublicKey:activation.publicKey,initialState:()=>initial});await app.listen();const base='http://127.0.0.1:'+app.server.address().port,errors=[],uploads=[],backfills=[],sends=[],mediaGets=[];
 page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));page.on('request',req=>{const p=new URL(req.url()).pathname;if(req.method()==='GET'&&p.startsWith('/api/media/'))mediaGets.push(p+(new URL(req.url()).search||''));if(p==='/api/media/upload')uploads.push(req.headers()['content-type']);if(p==='/api/chat/media/thumbnail')backfills.push(req.postDataJSON());if(p==='/api/chat/send')sends.push(req.postDataJSON());});
 const check=async(name,fn)=>{const start=performance.now(),evidence=await fn();results.push({width,height,mode,skin,name,passed:true,ms:performance.now()-start,...evidence});console.log('PASS '+width+' '+skin+' '+mode+' '+name);};
 const imageInfo=src=>page.evaluate(async src=>{const image=new Image();image.src=src;await image.decode();const c=document.createElement('canvas');c.width=image.naturalWidth;c.height=image.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(image,0,0);return {width:c.width,height:c.height,pixel:[...ctx.getImageData(0,0,1,1).data],right:[...ctx.getImageData(Math.floor(c.width*.75),0,1,1).data]};},src);
 const draftText=()=>page.locator('#compose-text').evaluate(el=>el.innerText.replace(/\n$/,''));
 try{
 if(mode!=='new')await page.route('**/api/status',async route=>{const response=await route.fetch(),json=await response.json();delete json.imageVariants;delete json.mediaThumbnails;if(mode==='legacy')delete json.binaryMedia;await route.fulfill({response,json});});
 await page.goto(base);
 await page.locator('#dismiss-notice').click();
 await page.locator('.first-notice').waitFor({state:'detached'});
 await page.locator('[name=displayName]').fill('图片副本隔离');
 await page.locator('[name=password]').fill('Isolated-Variants-0130');
 await page.locator('[name=confirmPassword]').fill('Isolated-Variants-0130');
 await page.locator('#auth-form [type=submit]').click();
 await page.locator('#view[data-route=chats]').waitFor();
 await page.evaluate(async({code,skin})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);},{code:activation.code,skin});
 const encoded=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=3200;c.height=1000;const x=c.getContext('2d');x.fillStyle='#1d7650';x.fillRect(0,0,c.width,c.height);return c.toDataURL('image/png').split(',')[1];}),bytes=Buffer.from(encoded,'base64'),file={name:'wide-original.png',mimeType:'image/png',buffer:bytes};
 await page.evaluate(id=>window.Pipi.showView('chat',id),roleId);await page.locator('#compose-text').fill('保留大图草稿');
 if(mode!=='new'){
 await check('older capability keeps the original image path and omits derivative fields',async()=>{await page.locator('#chat-image-file').setInputFiles(file);await page.locator('.compose-image-preview img').waitFor();const sent=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/chat/send');await page.locator('#compose-form [type=submit]').click();await sent;await page.waitForFunction(()=>document.querySelector('.compose-image-preview')===null);assert.equal(sends.length,1);assert.equal(sends[0].thumb,undefined);assert.equal(sends[0].modelImage,undefined);assert.equal(backfills.length,0);assert.equal(uploads.length,mode==='legacy'?0:1);assert.match(sends[0].image,mode==='legacy'?/^data:image\/png;base64,/:/^\/api\/media\//);});return;
 }
 await check('server thumbnail serves legacy AI photo with transparency intact and no client backfill',async()=>{
  const photo=page.locator('#view [data-bubble="'+old.id+'"] img.chat-photo');
  await photo.waitFor();
  await page.waitForFunction(({id,expected})=>{const img=document.querySelector('#view [data-bubble="'+id+'"] .chat-photo');return img?.getAttribute('src')===expected&&img.complete&&img.naturalWidth>0;},{id:old.id,expected:oldUrl+'?thumb=320'});
  assert.equal(mediaGets.includes(oldUrl),false,'legacy AI bubble must not download raw original');
  const info=await imageInfo(oldUrl+'?thumb=320');
  assert.ok(info.width<=320&&info.height<=320);assert.equal(info.pixel[3],0,'transparent pixels became opaque');
  assert.ok(info.right[1]>160&&info.right[0]<40&&info.right[3]===255,'green region was lost');
  for(let i=0;i<3;i++)await page.evaluate(()=>window.Pipi.refresh());
  assert.equal(backfills.length,0,'server-thumbnailed legacy image must not trigger client backfill');
 });
 await check('old black, empty and missing previews show the original; a good preview never fetches the original',async()=>{
  await page.evaluate(id=>window.Pipi.showView('chat',id),otherId);
  for(const [kind,item] of Object.entries(previews)){
   const src=kind==='good'?item.thumb:item.original;
   const photo=page.locator('#view [data-bubble="'+item.id+'"] img.chat-photo');
   await photo.scrollIntoViewIfNeeded();
   await page.waitForFunction(({id,src})=>{const img=document.querySelector('#view [data-bubble="'+id+'"] .chat-photo');return img?.getAttribute('src')===src&&img.complete&&img.naturalWidth>0;},{id:item.id,src});
   const visible=await photo.evaluate(img=>{const c=document.createElement('canvas'),ctx=c.getContext('2d');ctx.drawImage(img,0,0);return [...ctx.getImageData(0,0,1,1).data];});
   assert.ok(visible[3]===255&&Math.max(...visible.slice(0,3))>100,kind+' produced a blank bubble');
  }
  assert.equal(mediaGets.includes(previews.good.original),false);
  const urlsAfterRedraw=await page.evaluate(items=>{
   window.Pipi.refresh();
   return Object.fromEntries(Object.entries(items).map(([kind,item])=>[kind,document.querySelector('#view [data-bubble="'+item.id+'"] .chat-photo')?.getAttribute('src')]));
  },previews);
  for(const [kind,item] of Object.entries(previews))assert.equal(urlsAfterRedraw[kind],kind==='good'?item.thumb:item.original,kind+' flashed back to its previous source');
  assert.equal(mediaGets.includes(previews.good.original),false);
  await page.evaluate(id=>window.Pipi.showView('chat',id),roleId);
 });
 await check('selection stays local across chat switches; send uploads binary derivatives and retry reuses them',async()=>{
  await page.locator('#chat-image-file').setInputFiles(file);
  await page.waitForFunction(()=>document.querySelector('.compose-image-preview img')?.getAttribute('src')?.startsWith('data:image/'));
  assert.equal(uploads.length,0,'selecting a photo must not upload before send');
  await page.evaluate(({a,b})=>{window.Pipi.showView('chat',b);window.Pipi.showView('chat',a);},{a:roleId,b:otherId});
  await page.waitForFunction(()=>document.querySelector('.compose-image-preview img')?.getAttribute('src')?.startsWith('data:image/'));
  assert.equal(await draftText(),'保留大图草稿');
  await page.route('**/api/chat/send',route=>route.abort());
  await page.locator('#compose-form [type=submit]').click();
  await page.waitForFunction(()=>document.querySelector('.chat-messages [data-bubble]')!==null);
  await page.waitForTimeout(300);
  assert.equal(sends.length>=1,true,'expected first send attempt');
  const first=sends[0],original=first.image;
  assert.match(original,/^\/api\/media\/.+\.png$/);
  assert.match(first.thumb,/^\/api\/media\/.+\.jpg$/);assert.match(first.modelImage,/^\/api\/media\/.+\.jpg$/);
  const thumb=await imageInfo(first.thumb),model=await imageInfo(first.modelImage);
  assert.equal(Math.max(thumb.width,thumb.height),320);assert.equal(Math.max(model.width,model.height),2048);
  const response=await context.request.get(base+original);
  assert.equal(createHash('sha256').update(await response.body()).digest('hex'),createHash('sha256').update(bytes).digest('hex'));
  assert.ok(uploads.length>=3&&uploads.every(t=>t==='application/octet-stream'));
  await page.unroute('**/api/chat/send');
  await page.evaluate(()=>Pipi.reconnect());
  await page.waitForFunction(()=>!Pipi.isReadOnly());
  await page.waitForFunction(id=>window.Pipi.getState().messages.some(m=>m.sender==='user'&&(m.type==='text'&&m.meta?.image===id||m.type==='image'&&m.content===id)),original);
  assert.equal(sends.length>=2,true,'expected automatic or manual retry after reconnect');
  assert.ok(sends.slice(1).every(row=>row.requestId===first.requestId&&row.thumb===first.thumb&&row.modelImage===first.modelImage),'every retry must reuse requestId, thumb and modelImage');
  await page.waitForTimeout(200);await page.screenshot({path:path.join(out,'original-'+skin+'-'+width+'.png')});
  return {requestId:first.requestId,retryRequestId:sends[1].requestId,original,originalSha256:hash(bytes),storedOriginalSha256:hash(await response.body()),thumb:{url:first.thumb,width:thumb.width,height:thumb.height},modelImage:{url:first.modelImage,width:model.width,height:model.height},reconnectedBeforeRetry:true};
 });
 await check('fully transparent GIF stays available without a black thumbnail',async()=>{
  await page.locator('#compose-text').fill('透明 GIF');
  await page.locator('#chat-image-file').setInputFiles({name:'transparent.gif',mimeType:'image/gif',buffer:oldGif});
  await page.locator('.compose-image-preview img').waitFor();
  const sent=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/chat/send');
  await page.locator('#compose-form [type=submit]').click();const body=(await sent).request().postDataJSON();
  assert.equal(body.thumb,undefined);assert.equal((await imageInfo(body.image)).pixel[3],0);
  const response=await context.request.get(base+body.image);assert.deepEqual(await response.body(),oldGif);
  await page.waitForFunction(()=>document.querySelector('.compose-image-preview')===null);
 });
 await check('animated GIF retains its original bytes without freezing a client model copy',async()=>{
  const first=Buffer.from(oldGif);first[22]=0;first[23]=50;const second=Buffer.from(first.subarray(27,first.length-1));second[second.length-2]=0x4c;const gif=Buffer.alloc(4*1024*1024+1);Buffer.concat([first.subarray(0,first.length-1),second,Buffer.from([0x3b])]).copy(gif);
  await page.locator('#compose-text').fill('GIF原图');
  await page.locator('#chat-image-file').setInputFiles({name:'two-frames.gif',mimeType:'image/gif',buffer:gif});
  await page.locator('.compose-image-preview img').waitFor();
  const sent=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/chat/send');
  await page.locator('#compose-form [type=submit]').click();const body=(await sent).request().postDataJSON();
  assert.match(body.image,/\.gif$/);assert.equal(body.thumb,undefined);assert.equal(body.modelImage,undefined);
  const response=await context.request.get(base+body.image);assert.deepEqual(await response.body(),gif);
  await page.waitForFunction(()=>document.querySelector('.compose-image-preview')===null);
 });
 await check('failed derivative decoding still sends the untouched selected original',async()=>{
  await page.evaluate(()=>{window.__nativeBitmap=window.createImageBitmap;window.createImageBitmap=async()=>{throw new Error('isolated decoder failure');};});
  await page.locator('#compose-text').fill('副本失败保留原图');
  await page.locator('#chat-image-file').setInputFiles(file);
  await page.locator('.compose-image-preview img').waitFor();
  const sent=page.waitForResponse(res=>new URL(res.url()).pathname==='/api/chat/send');
  await page.locator('#compose-form [type=submit]').click();const body=(await sent).request().postDataJSON();
  assert.match(body.image,/^\/api\/media\//);assert.equal(body.thumb,undefined);assert.equal(body.modelImage,undefined);
  const response=await context.request.get(base+body.image);
  assert.equal(hash(await response.body()),hash(bytes));
  await page.evaluate(()=>window.createImageBitmap=window.__nativeBitmap);
  await page.waitForFunction(()=>document.querySelector('.compose-image-preview')===null);
 });
 assert.deepEqual(errors,[]);
 }catch(error){await page.screenshot({path:path.join(out,'failure-'+skin+'-'+width+'-'+mode+'.png')});console.error((await page.locator('body').innerText()).slice(-800));throw error;}finally{scenarioErrors.push({width,height,mode,skin,errors});await context.close();await app.close();await fs.writeFile(path.join(out,'results.json'),JSON.stringify({browser:browser.version(),sourceHashes,results,scenarioErrors,errors:scenarioErrors.flatMap(scenario=>scenario.errors)},null,2));}}
(async()=>{await fs.mkdir(out,{recursive:true});sourceHashes=Object.fromEntries(await Promise.all(['app.js','local-cache.js','skins.js'].map(async file=>[file,hash(await fs.readFile(path.join(__dirname,'../public',file)))])));browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});for(const size of [[390,844],[1280,900]])for(const skin of ['classic','waterdrop'])await run(...size,'new',skin);await run(390,844,'legacy');await run(1280,900,'binary-only');assert.deepEqual(scenarioErrors.flatMap(scenario=>scenario.errors),[]);console.log(JSON.stringify({passed:results.length,out}));})().catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{await browser?.close();});
