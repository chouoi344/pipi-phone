// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Real Chrome controls against fresh loopback-only application data. No image provider is configured.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const puppeteer=require(process.env.PIPI_BROWSER_DRIVER||'puppeteer-core');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const results=[];
async function scenario(browser,out,skin,width,height){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-image-switch-ui-')),state=S.initial();
 for(const momentsPhotoMode of ['global','on','off'])S.apply(state,'role.save',{name:'图片偏好 '+momentsPhotoMode,imageMode:'global',momentsPhotoMode,appearancePrompt:'初始外貌',momentsAutoEnabled:false,outreachEnabled:false});
 state.settings.modules.schedule={autoGenerate:false};
 activation.seedInstallation(directory);
 const app=createApp({host:'127.0.0.1',port:0,dataDir:directory,initialState:()=>state,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
 const context=await browser.createBrowserContext(),page=await context.newPage(),errors=[],posts=[];
 page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
 page.on('request',request=>{if(request.method()==='POST'&&new URL(request.url()).pathname==='/api/engine/life')posts.push(JSON.parse(request.postData()));});
 await page.setViewport({width,height,isMobile:width<650,hasTouch:width<650});
 const tag=skin+'-'+width;
 const snapshot=()=>page.evaluate(()=>({
  parents:[...document.querySelectorAll('[data-role-image-toggle]')].map(el=>({checked:el.checked,disabled:el.disabled})),
  children:[...document.querySelectorAll('[data-role-moments-photo-toggle]')].map(el=>({checked:el.checked,disabled:el.disabled}))
 }));
 const assertPermissions=async(parent,child)=>{
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin,'keep the requested skin after saves and reloads');
  assert.deepEqual(await snapshot(),{
   parents:[{checked:parent,disabled:false},{checked:parent,disabled:false}],
   children:[{checked:parent&&child,disabled:!parent},{checked:parent&&child,disabled:!parent}]
  });
 };
 const tap=async selector=>{
  await page.waitForFunction(()=>!document.querySelector('.navigation-snapshot'));
  await page.waitForSelector(selector,{visible:true});
  await page.$eval(selector,el=>el.scrollIntoView({block:'nearest'}));
  await page.waitForFunction(query=>{const el=document.querySelector(query),r=el?.getBoundingClientRect();return r&&el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));},{},selector);
  await page.click(selector);
 };
 const category=async name=>{
  await tap('[data-life-category='+name+']');await page.waitForSelector('[data-life-panel='+name+']:not([hidden])',{visible:true});
  if(name==='photo')await page.waitForFunction(()=>!document.querySelector('[data-life-panel=photo]')?.textContent.includes('正在读取相册'));
  if(name==='moments')await page.waitForFunction(()=>!document.querySelector('[data-life-panel=moments]')?.textContent.includes('正在读取朋友圈'));
 };
 const open=async id=>{
  await page.evaluate(roleId=>Pipi.showView('role-config',roleId),id);
  await page.waitForSelector('#view [data-life-action=saveAll]:enabled');await category('basic');
 };
 const save=async()=>{
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/engine/life'&&r.request().method()==='POST');
  await tap('[data-life-action=saveAll]');const saved=await response;
  assert.equal(saved.status(),200);await page.waitForSelector('[data-life-action=saveAll]:enabled');return saved.json();
 };
 try{
  await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;
  await page.goto(origin,{waitUntil:'domcontentloaded'});await tap('#dismiss-notice');
  await page.waitForSelector('#auth-form [name=displayName]');
  await page.evaluate(()=>{
   const form=document.querySelector('#auth-form');form.elements.displayName.value='图片开关本地验收';form.elements.password.value=form.elements.confirmPassword.value='Isolated-image-switch-2026!';form.requestSubmit();
  });await page.waitForSelector('#view[data-route=chats]');
  if(skin==='waterdrop')await page.evaluate(async code=>{const appearance=await Pipi.api('/api/appearance/waterdrop',{code});PipiSkins.configure(appearance);},activation.code);
  await page.evaluate(value=>PipiSkins.select(value),skin);
  const roles=await page.evaluate(()=>Pipi.getState().roles.map(({id,momentsPhotoMode})=>({id,momentsPhotoMode})));
  for(const [index,role]of roles.entries()){
   const preferred=role.momentsPhotoMode!=='off',appearance=`固定外貌 ${tag} ${role.momentsPhotoMode}：黑短发，右耳银耳钉`;
   await open(role.id);
   assert.equal(await page.evaluate(()=>!!document.querySelector('[data-life-panel=basic] [data-role-image-toggle]')),true,'基础配置保留允许生图开关');
   await assertPermissions(true,preferred);
   if(index===0){await page.$eval('[data-life-panel=basic] [data-role-image-toggle]',el=>el.scrollIntoView({block:'center'}));await page.screenshot({path:path.join(out,tag+'-basic.png')});}
   await tap('[data-life-panel=basic] [data-role-image-toggle]');await assertPermissions(false,preferred);
   await category('photo');await assertPermissions(false,preferred);
   await tap('[data-life-panel=photo] [data-role-image-toggle]');await assertPermissions(true,preferred);
   const first=await save();assert.equal(first.view.role.momentsPhotoMode,role.momentsPhotoMode);
   assert.equal(Object.hasOwn(posts.at(-1).sections.basic,'momentsPhotoMode'),false,'parent-only changes preserve the stored child preference');
   await category('moments');await assertPermissions(true,preferred);
   await tap('[data-life-panel=moments] [data-role-moments-photo-toggle]');await assertPermissions(true,!preferred);
   await category('photo');await assertPermissions(true,!preferred);
   await tap('[data-life-panel=photo] [data-role-image-toggle]');await assertPermissions(false,!preferred);
   if(index===0)await page.screenshot({path:path.join(out,tag+'-parent-off.png')});
   await tap('[data-life-panel=photo] [data-role-image-toggle]');await assertPermissions(true,!preferred);
   const appearanceSelector='[data-life-panel=photo] [data-life-field=appearancePrompt]';
   await tap(appearanceSelector);await page.keyboard.down('Control');await page.keyboard.press('KeyA');await page.keyboard.up('Control');await page.keyboard.press('Backspace');await page.type(appearanceSelector,appearance);
   const saved=await save();assert.equal(saved.view.role.appearancePrompt,appearance);assert.equal(saved.view.role.momentsPhotoMode,preferred?'off':'on');
   await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.Pipi?.getState());await open(role.id);await assertPermissions(true,!preferred);
   await category('photo');assert.equal(await page.$eval(appearanceSelector,el=>el.value),appearance);
   if(index===0)await page.screenshot({path:path.join(out,tag+'-photo-saved.png')});
   await category('moments');await assertPermissions(true,!preferred);
   if(index===0)await page.screenshot({path:path.join(out,tag+'-moments-saved.png')});
   results.push({skin,width,height,preference:role.momentsPhotoMode,preservedOnParentToggle:true,savedPreference:preferred?'off':'on',appearanceSaved:true});
   console.log('PASS',tag,'child='+role.momentsPhotoMode,'entry sync, parent cycle, save and reload');
  }
  assert.deepEqual(errors,[],'browser page errors');
  results.push({skin,width,pageErrors:errors.length,saves:posts.length,temporaryData:directory});
 }catch(error){await page.screenshot({path:path.join(out,tag+'-failure.png')}).catch(()=>{});throw error;}
 finally{await context.close();await app.close();}
}
(async()=>{
 const out=process.env.PIPI_LIFE_IMAGE_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'pipi-image-switch-evidence-'));
 await fs.mkdir(out,{recursive:true});
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||process.env.PIPI_BROWSER_EXECUTABLE,args:['--disable-background-networking','--disable-component-update','--no-proxy-server']});
 try{
  console.log('Browser',await browser.version());for(const skin of ['classic','waterdrop'])for(const [width,height]of [[390,844],[1280,900]])await scenario(browser,out,skin,width,height);
  await fs.writeFile(path.join(out,'result.json'),JSON.stringify({results},null,2));console.log(JSON.stringify({passed:results.filter(r=>r.appearanceSaved).length,out}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
