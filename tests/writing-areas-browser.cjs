// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const automation=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require(path.resolve('server.cjs')),activation=require(path.resolve('tests/fixtures/waterdrop-activation.cjs'));
const out=path.resolve(process.env.PIPI_NOTE_OUTPUT||'.codex/validation/writing-areas');
const stage=process.argv[2]||'final',rows=[],eng=process.argv[3]||'chromium';
async function start(browser,width,height,skin){
 const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-note-qa-'));
 activation.seedInstallation(dataDir);
 const app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
 const address=await app.listen(),base='http://127.0.0.1:'+address.port;
 const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width,height},hasTouch:width<750,isMobile:width<750,reducedMotion:'reduce'});
 const page=await ctx.newPage(),errors=[],tag=stage+'-'+eng+'-'+skin+'-'+width;
 page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
 const tick=async(ms=84)=>page.waitForTimeout(ms);
 const snap=async name=>page.screenshot({path:path.join(out,tag+'-'+name+'.png')});
 const loc=q=>page.locator(q);
 const finish=async()=>{await ctx.close();await app.close();assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));assert.match(path.basename(dataDir),/^pipi-note-qa-[a-z0-9]{6}$/i);await fs.rm(dataDir,{recursive:true,maxRetries:3,force:true});};
 try{
  const password=randomUUID();await page.goto(base);
  await loc('#dismiss-notice').click();await loc('[name=displayName]').fill('笔记测试');
  await loc('[name=password]').fill(password);await loc('[name=confirmPassword]').fill(password);
  await loc('#auth-form [type=submit]').click();await loc('#view[data-route=chats]').waitFor();
  if(skin==='waterdrop')await page.evaluate(async code=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select('waterdrop')},activation.code);
  await tick(200);
  const report=async(name,shot=false)=>{
   await tick();const metrics=await page.evaluate(()=>{
    const one=q=>document.querySelector(q);
    const coords=el=>{if(!el)return;const r=el.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
    const form=one('#overlay>.page-editor .modal-form'),body=form.querySelector('.modal-body'),area=form.querySelector('textarea');
    return {skin:document.documentElement.dataset.skin,area:coords(area),card:coords(form.querySelector('.favorite-note-editor')),images:coords(form.querySelector('#note-images')),todo:coords(form.querySelector('#note-todos')),tools:coords(form.querySelector('.note-editor-tools')),btn:coords(form.querySelector('#note-add-todo')),body:coords(body),bodyTop:body.scrollTop,bodyOverflow:body.scrollWidth>body.clientWidth+1,textareaScroll:area.scrollHeight-area.clientHeight,lineHeight:getComputedStyle(area).lineHeight,height:innerHeight,immediate:area?.nextElementSibling?.className,active:document.activeElement?.getAttribute('aria-label')};
   }); rows.push({name,width,eng,skin,...metrics});if(shot)await snap(name);return metrics;
  };
  await test({page,ctx,loc,errors,tick,snap,tag,skin,width,height,report});
  assert.deepEqual(errors,[]);console.log('PASS',tag)
 }catch(e){console.error('Last observations',rows.slice(-1));await snap('issue').catch(()=>{});throw e}finally{await finish()}
}
async function main(){
 const browser=await automation[eng].launch({headless:true,...(eng==='chromium'&&process.env.PIPI_BROWSER_EXECUTABLE?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{})});
 try{await fs.mkdir(out,{recursive:true});for(const width of (process.argv[4]||'390').split(',').map(Number))for(const skin of ['waterdrop','classic'])await start(browser,width,width===320?640:width===1280?900:844,skin)}
 finally{await fs.writeFile(path.join(out,stage+'-'+eng+'.json'),JSON.stringify(rows,null,2));await browser.close()}
}
main().catch(err=>{console.error(err);process.exitCode=1});
async function test({page,loc,tick,skin,width,height,report}){
 const text=loc('#overlay>.page-editor .favorite-note-editor textarea'),submit=loc('#overlay>.page-editor .modal-submit');
 const images=loc('#note-image-input'),todo=loc('#note-add-todo'),task=loc('#note-todos [type=text]');
 const short='周六去花市看看白色郁金香。',medium=Array(6).fill('去河边散步').join('\n'),long=('把一路上遇到的花都记下来。').repeat(500);
 const photo=Buffer.from(await page.evaluate(()=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=130;const c=canvas.getContext('2d');c.fillStyle='#6b9184';c.fillRect(0,0,200,130);c.fillStyle='#d7ece4';c.beginPath();c.arc(135,45,23,0,Math.PI*2);c.fill();c.fillStyle='#326556';c.beginPath();c.moveTo(0,75);c.lineTo(80,53);c.lineTo(200,110);c.lineTo(200,130);c.lineTo(0,130);c.fill();return canvas.toDataURL().split(',')[1]}),'base64');
 const file=i=>({name:'image-'+i+'.png',mimeType:'image/png',buffer:photo});
 const fit=async(name,shot=false)=>{
  const m=await report(name,shot);
  assert.equal(m.bodyOverflow,false);
  assert.ok(m.btn.y>=m.area.y+m.area.h-1&&m.btn.h>=Math.min(44,44*m.body.w/338)-1);
  assert.ok(Math.abs((m.card.x-m.body.x)*2+m.card.w-m.body.w)<=2,'note card centered');
  return m;
 };
 const resize=async(h,w=width)=>{await page.setViewportSize({width:w,height:h});await tick(240)};
 await page.evaluate(()=>window.Pipi.showView('favorites'));await loc('#favorite-new').click();await tick(320);
 const first=await fit('empty',true);
 assert.ok(first.area.h>=42&&first.area.h<=70&&first.btn.y-first.area.y<=104&&first.card.h<=180);
 assert.equal(first.images.h,0);
 await submit.click();assert.ok((await loc('#overlay>.page-editor .modal-error').innerText()).includes('请添加'));
 await text.fill(medium);assert.equal(await loc('#overlay>.page-editor .modal-error').innerText(),'');const mid=await fit('six-lines');
 assert.ok(mid.area.h>=first.area.h+62&&mid.textareaScroll<=2);
 await text.fill(long);const many=await fit('long',true);
 assert.ok(many.area.h>mid.area.h&&many.textareaScroll>200);
 await text.press('Control+End');await page.keyboard.insertText('。');assert.equal(await text.inputValue(),long+'。');
 await resize(448);
 const low=await fit('keyboard',true);
 assert.ok(low.area.h<=192&&low.btn.y+low.btn.h<=low.body.y+low.body.h+1);
 await resize(height);
 await text.fill('');const reset=await fit('reset');assert.ok(Math.abs(reset.area.h-first.area.h)<=2);
 await text.fill(short);
 await images.setInputFiles(file(0));await loc('#note-images img').first().waitFor();
 await todo.click();await submit.click();assert.match(await loc('#overlay>.page-editor .modal-error').innerText(),/待办内容/);await task.fill('给花瓶换水');assert.equal(await loc('#overlay>.page-editor .modal-error').innerText(),'');await loc('#note-todos [type=checkbox]').click();
 await fit('media',true);
 await loc('[data-note-preview="0"]').click();await loc('.image-viewer .lightbox-close').click();await tick(260);
 assert.equal(await text.inputValue(),short);assert.equal(await task.inputValue(),'给花瓶换水');assert.ok(await loc('#note-todos [type=checkbox]').isChecked());
 await images.setInputFiles(Array.from({length:8},(_,i)=>file(i+1)));
 await loc('#note-images img').nth(8).waitFor();assert.equal(await images.isVisible(),false);
 await fit('nine-images',true);
 await loc('[data-note-remove="8"]').click();assert.equal(await images.isVisible(),true);
 for(let n=7;n>0;n--)await loc('[data-note-remove="'+n+'"]').click();
 await resize(448);
 // The desktop phone frame scales down with its window. Fill beyond its logical height too.
 const extra=width>750?8:4;
 for(let n=0;n<extra;n++){await todo.click();await task.last().fill('完成第 '+(n+1)+' 项')}
 const scrolled=await fit('many-todos',true);assert.ok(scrolled.bodyTop>0);
 assert.equal(await task.last().evaluate(el=>el===document.activeElement),true);
 const bounds=await task.last().boundingBox();assert.ok(bounds.y>=scrolled.body.y-1&&bounds.y+bounds.height<=scrolled.body.y+scrolled.body.h+1);
 await resize(height);
 for(let n=0;n<extra;n++)await loc('[data-remove-todo]').last().click();
 await text.fill(long);await submit.click();
 await loc('.favorite-card .favorite-content').waitFor();
 const snapshot=()=>page.evaluate(()=>window.Pipi.getState().favorites.at(-1));
 const saved=await snapshot();assert.equal(saved.content,long);assert.equal(saved.meta.images.length,1);assert.equal(saved.meta.todos[0].text,'给花瓶换水');assert.equal(saved.meta.todos[0].done,true);
 await loc('.favorite-card .favorite-content').click();await loc('#favorite-more').click();await loc('.sheet-action').filter({hasText:'编辑笔记'}).click();await text.waitFor();await tick(300);
 const edit=await fit('reopen',true);
 assert.ok(edit.textareaScroll>200&&Math.abs(edit.area.h-many.area.h)<=2);assert.equal(await text.inputValue(),long);assert.equal(await task.inputValue(),'给花瓶换水');
 await text.fill(short);await loc('[data-note-remove="0"]').click();await loc('[data-remove-todo]').click();
 const removed=await fit('clear-media');assert.ok(Math.abs(removed.card.h-first.card.h)<=3);await submit.click();
 await loc('.favorite-detail').waitFor();await tick(240);assert.equal((await snapshot()).content,short);assert.equal((await snapshot()).meta?.images?.length||0,0);
 await loc('#overlay>.page-editor [data-close]').click();await tick(260);
 await page.evaluate(()=>window.PipiFeatures.composeMoment());await tick(320);
 const empty=await report('moment',true);
 const box=await loc('.moment-compose').boundingBox();
 if(skin==='waterdrop'){assert.ok(box.height<=empty.body.h-50);assert.ok(Math.abs(box.x-first.card.x)<=2&&Math.abs(box.width-first.card.w)<=2)}
 await submit.click();assert.match(await loc('#overlay>.page-editor .modal-error').innerText(),/写点什么/);
 await loc('.moment-compose-text').fill(medium);assert.equal(await loc('#overlay>.page-editor .modal-error').innerText(),'');const grown=await report('moment-long');
 assert.ok(grown.area.h>empty.area.h+36&&grown.textareaScroll<=2);
 await loc('.moment-compose-text').fill(short);await loc('#moment-image-input').setInputFiles(file(1));
 await loc('#moment-photo-items img').first().waitFor();await report('moment-image',true);await submit.click();
 await page.waitForFunction(()=>window.Pipi.getState().moments.length===1);
 const post=await page.evaluate(()=>window.Pipi.getState().moments[0]);assert.equal(post.content,short);assert.equal(post.images.length,1);
}

