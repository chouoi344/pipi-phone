// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Exercise the real edit/leave route and separately test shared dialog states.
// Never invoke destructive callbacks harvested from source.
const path=require('node:path'),os=require('node:os'),fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const sharp=require('sharp');
const {initial}=require('../lib/state.cjs');
const {createApp}=require('../server.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const catalog=require('../docs/skin-coverage/UI_SKIN_COVERAGE_REGISTRY.json');
const engine=process.env.PIPI_TEST_ENGINE||'chromium';
const root=process.env.PIPI_SKIN_AUDIT_OUT;
const out=root&&path.join(root,engine,'dialogs');
const {capture}=require('./fixtures/skin-controls.cjs');
const skins=['classic','waterdrop',...(catalog.sourceManifest.some(x=>x.file==='public/moon-shell.css')?['moon']:[])];
const sources=catalog.records.filter(r=>r.kind==='surface-call'&&r.api==='confirmDialog');
function seed(){
 const state=initial();
 state.settings.ai.sources.push({id:'edge-source',name:'DeepSeek',baseUrl:'https://example.invalid/v1',key:'',template:'openai',kinds:['chat']});
 return state;
}
async function run(){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-overlay-'));
 const errors=[],rows=[];
 let app,browser;
 try{
  if(out)await fs.mkdir(out,{recursive:true});
  activation.seedInstallation(dir);
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:seed,mediaTimers:false,providerUrlAllowlist:['https://example.invalid/v1'],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright')[engine].launch(engine==='chromium'?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE,ignoreDefaultArgs:['--hide-scrollbars']}:{});
  const ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width:390,height:844},deviceScaleFactor:1,serviceWorkers:'block',reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(8500);
  p.on('pageerror',e=>errors.push(['exception',e.message]));
  const setup=await p.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'临时验收',password:'Local-Audit-2026-only'}});
  assert.equal(setup.status(),200);
  await p.goto(origin);await p.locator('#view[data-route=chats]').waitFor();
  await p.evaluate(async code=>PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})),activation.code);
  const dialog=p.locator('#overlay > .alert-dialog');
  const flush=()=>p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));});
  for(const skin of skins)for(const width of [390,320]){
   await p.setViewportSize({width,height:width===390?844:640});
   await p.evaluate(async id=>{await PipiSkins.select(id);Pipi.showView('engine-home',undefined,false,true)},skin);
   await p.locator('#view[data-route=engine-home]').waitFor();
   await p.evaluate(()=>PipiEngine.openSettings('providers'));
   const toggle=p.locator('[data-provider-toggle=edge-source]');
   await toggle.waitFor();
   if(await toggle.getAttribute('aria-expanded')!=='true')await toggle.click();
   const name=p.locator('[data-provider-form=edge-source] [name=name]');
   await name.fill('DeepSeek 测试');
   await p.locator('#view .topbar .back-btn').first().click();
   async function inspect(label){
    await dialog.waitFor();await flush();
    const key=skin+'-'+width+'-'+label;
    const data=await p.evaluate(capture);
    const m=await dialog.evaluate(el=>{
     const error=el.querySelector('.modal-error'),actions=el.querySelector('.alert-actions');
     const rect=el.getBoundingClientRect(),ar=actions.getBoundingClientRect(),er=error.getBoundingClientRect();
     return {skin:document.documentElement.dataset.skin,settings:el.classList.contains('pt-settings-sheet'),
       height:er.height,bg:getComputedStyle(error).backgroundColor,content:error.textContent,actionTop:ar.top,
       panel:[rect.left,rect.top,rect.width,rect.height],buttons:[...actions.children].map(b=>{
        const r=b.getBoundingClientRect();return [b.textContent,r.width,r.height,b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))];
       })};
    });
    const png=await p.screenshot({animations:'disabled'});
    const observed={...m,key,engine,width,skin,label};
    // Inspect the actual painted band above the button row, including pseudo-elements.
    const top=Math.floor(m.actionTop),left=Math.round(m.panel[0]+m.panel[2]*.15),wide=Math.floor(m.panel[2]*.7);
    if(top>=16&&top<=p.viewportSize().height){
     const buf=await sharp(png).removeAlpha().extract({left,top:top-16,width:wide,height:16}).raw().toBuffer();
     const white=Array.from({length:16},(_,y)=>{let count=0;for(let x=0;x<wide;x++){const i=(wide*y+x)*3;if(Math.min(buf[i],buf[i+1],buf[i+2])>251)count++;}return count/wide>.95});
     observed.whiteRun=Math.max(0,...(white.map(v=>v?1:0).join("").match(/1+/g)||[]).map(s=>s.length));
    }
    const reasons=[];
    if(m.skin!==skin)reasons.push('wrong skin');
    if(!m.content&&m.height>.5)reasons.push('empty error slot');
    if(m.content&&(!m.height||!m.content.includes('验收错误')))reasons.push('hidden error');
    if(skin!=='classic'&&observed.whiteRun>=3)reasons.push('white seam');
    if(m.buttons.length!==2||m.buttons.some(([,w,h,hit])=>w<40||h<40||!hit))reasons.push('button geometry');
    if(data.bars.length||data.images.length||data.fields.some(x=>x.reasons.includes('outside')))reasons.push('layout');
    if(label==='unsaved'&&(!m.settings||m.buttons[0][0]!=='继续编辑'||m.buttons[1][0]!=='放弃并离开'))reasons.push('wrong branch');
    if(out){await fs.writeFile(path.join(out,key+'.png'),png);await fs.writeFile(path.join(out,key+'.json'),JSON.stringify({...data,...observed,reasons},null,2));}
    rows.push({...observed,reasons});if(reasons.length)errors.push([key,...reasons]);
   }
   await inspect('unsaved');
   await dialog.locator('[data-close]').click();await dialog.waitFor({state:'detached'});
   assert.equal(await name.inputValue(),'DeepSeek 测试');
   await name.fill('DeepSeek');
   await p.evaluate(()=>Pipi.confirmDialog('删除服务商？','这项操作将移除该服务商的配置。',async()=>{throw new Error('验收错误，保存失败。'.repeat(5))},'删除'));
   await inspect('destructive');await dialog.locator('#alert-confirm').click();
   await inspect('callback-error');await dialog.locator('[data-close]').click();await dialog.waitFor({state:'detached'});
   await p.evaluate(()=>Pipi.showView('chats',undefined,false,true));
   await p.locator('#view[data-route=chats]').waitFor();
   await p.evaluate(()=>Pipi.confirmDialog('重新发送？','当前模型暂时不可用，请检查配置。',async()=>{},'重新发送',{destructive:false}));
   await inspect('retry');await dialog.locator('#alert-confirm').click();await dialog.waitFor({state:'detached'});
   if(process.env.PIPI_PROVE_AUDIT==='1'&&skin==='moon'&&width===390){
    const style=await p.addStyleTag({content:'html body #overlay .alert-dialog .modal-error:empty{display:block!important;height:12px!important;background:white!important}'});
    await p.evaluate(()=>Pipi.confirmDialog('验收探针','空提示区域不应绘制白条',async()=>{}));
    await inspect('injected');await style.evaluate(el=>el.remove());await dialog.locator('[data-close]').click();await dialog.waitFor({state:'detached'});
   }
   // One more fixture per source call checks the shared renderer with its title.
   // It is not evidence that its originating action was clicked.
   const failures=await p.evaluate(list=>{
    const broken=[];
    for(const {id,title} of list){
     Pipi.confirmDialog(title,'该操作需要确认。',async()=>{});
     const d=document.querySelector('#overlay > .alert-dialog');
     if(!d||d.querySelector('.modal-error').getBoundingClientRect().height>.5||d.scrollWidth>d.clientWidth+1||d.querySelectorAll('.alert-actions > button').length!==2)broken.push(id);
     Pipi.closeModal(false,true);
    }
    return broken;
   },sources.map(r=>({id:r.id,title:r.title||'确认操作'})));
   if(failures.length)errors.push([skin,width,'template',failures]);
   console.log(engine,skin,width,rows.length,'screens',errors.length,'issues');
  }
  assert.equal(rows.length,skins.length*8+(process.env.PIPI_PROVE_AUDIT==='1'&&skins.includes('moon')?1:0));
  assert.ok(sources.length);
  assert.equal(errors.length,0,JSON.stringify(errors.slice(0,8)));
 }finally{
  if(out)await fs.writeFile(path.join(out,'report.json'),JSON.stringify({engine,rows,errors,templateSites:sources.map(r=>r.id)},null,2));
  await browser?.close();await app?.close();
  assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-overlay-[a-z0-9]+$/i);
  await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
 }
}
run().catch(e=>{console.error(e);process.exitCode=1});
