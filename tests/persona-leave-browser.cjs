'use strict';
// Run with Playwright on NODE_PATH. Pass android or ios to select just one engine.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const state=require('../lib/state.cjs');

const draft='书店在街角，喜欢晴天。\n'.repeat(110);
const agents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
};

// Enlarge text only. A whole-page zoom would enlarge the controls as well.
async function checkEditorLabels(editor,selected){
  const results=await editor.evaluate(root=>{
    const fields=[...root.querySelectorAll('.modal-header button,.modal-header h3,.pipi-picker-trigger .cell-title,.pipi-picker-trigger .cell-value')].filter(el=>el.getClientRects().length);
    const original=fields.map(el=>[el.getAttribute('style'),parseFloat(getComputedStyle(el).fontSize)]);
    try{
      return [1,1.3].map(scale=>{
        fields.forEach((el,i)=>{
          el.style.setProperty('transition','none','important');
          el.style.setProperty('font-size',original[i][1]*scale+'px','important');
        });
        return fields.map(el=>{
          const range=document.createRange();range.selectNodeContents(el);
          const text=range.getBoundingClientRect(),box=el.getBoundingClientRect();
          const fits=text.left>=box.left-1&&text.right<=box.right+1&&text.height<parseFloat(getComputedStyle(el).fontSize)*1.6;
          return fits?el.textContent:'clipped or wrapped: '+el.textContent;
        });
      });
    }finally{
      fields.forEach((el,i)=>original[i][0]===null?el.removeAttribute('style'):el.setAttribute('style',original[i][0]));
    }
  });
  assert.equal(await editor.locator('.modal-close:visible').count(),0);
  for(const labels of results)assert.deepEqual(labels,['角色人设','保存','设定仓库',selected]);
}

async function checkEditor(page,role,otherId,persona,skin,width){
  await page.setViewportSize({width,height:width===320?640:844});
  await page.evaluate(skin=>PipiSkins.select(skin),skin);
  await page.evaluate(id=>Pipi.showView('role-config',id),role.id);
  await page.locator('#view [data-life-category=basic]').click();
  const editor=page.locator('#overlay > .page-editor');
  const prompt=editor.locator('[name=prompt]'),binding=editor.locator('[name=rolePersonaId]');
  const alert=page.locator('#overlay > [role=alertdialog]');
  const resume=alert.locator('[data-close]'),discard=alert.locator('#alert-confirm');
  const cancel=()=>page.evaluate(()=>Pipi.goBack());
  const escape=()=>page.keyboard.press('Escape');
  const back=()=>page.goBack();
  // Drive the same back gesture and notification adapters as the phone shell.
  const swipe=()=>page.evaluate(()=>{
    PipiPageState.back('start');PipiPageState.back('progress',0.7);PipiPageState.back('commit');
  });
  const openNotice=()=>page.evaluate(id=>PipiPageState.openChat(id),otherId);
  const backdrop=async()=>{
    const box=await editor.boundingBox();
    assert.ok(box.y>0,'test needs a visible backdrop');
    await page.touchscreen.tap(box.x+box.width/2,box.y/2);
  };
  async function historyDepth(depth){
    await page.evaluate(()=>Pipi.afterOverlayBack());
    const entry=await page.evaluate(()=>[document.querySelector('#view').dataset.route,history.state.route.arg,history.state.overlayDepth||0]);
    assert.deepEqual(entry,['role-config',role.id,depth]);
  }
  async function open(){
    // Exercise the legacy editor in isolation. The friend panel has no shortcut.
    assert.equal(await page.locator('#view [data-basic-persona]').count(),0);
    await page.evaluate(id=>PipiPersonas.editRolePrompt(id),role.id);
    await editor.waitFor();
    await historyDepth(1);
  }
  async function closed(){
    await page.locator('#overlay > *').first().waitFor({state:'detached'});
    await historyDepth(0);
    assert.ok(await page.locator('#view [data-life-field=name]').isVisible());
  }
  async function checkAlert(label='放弃修改'){
    await alert.waitFor();
    await historyDepth(2);
    assert.equal(await resume.innerText(),'继续编辑');
    assert.equal(await discard.innerText(),label);
    assert.ok(await resume.evaluate(el=>el===document.activeElement),'default choice must preserve the draft');
  }
  async function choose(name){
    await editor.locator('.pipi-picker-trigger').click();
    await page.getByRole('option',{name,exact:true}).click();
    await editor.waitFor();
    await historyDepth(1);
  }
  const saves=[];
  const log=req=>{
    if(req.method()!=='POST'||new URL(req.url()).pathname!=='/api/action')return;
    const data=req.postDataJSON();
    if(data.type==='role.save')saves.push(data.payload);
  };
  page.on('request',log);
  await open();
  await checkEditorLabels(editor,'使用手写人设');
  const original=await prompt.inputValue();
  await cancel();await closed();
  await open();
  await prompt.fill('改回前');await prompt.fill(original);
  await escape();await closed();

  await open();
  await prompt.fill(draft);
  const selection=await prompt.evaluate(el=>{
    el.setSelectionRange(105,110);
    el.scrollTop=80;
    return [el.selectionStart,el.selectionEnd,el.scrollTop];
  });
  for(const [leave,stay] of [[escape,back],[cancel,escape],[back,()=>resume.click()],[swipe,()=>resume.click()],[backdrop,()=>resume.click()]]){
    const position=await editor.boundingBox();
    await leave();await checkAlert();
    const behind=page.locator('#overlay > .modal-parent-underlay > .page-editor');
    assert.deepEqual(await behind.boundingBox(),position,'the editor should stay in place behind the prompt');
    assert.equal(await behind.locator('[name=prompt]').evaluate(el=>el.scrollTop),selection[2]);
    await stay();await editor.waitFor();await historyDepth(1);
    assert.equal(await prompt.inputValue(),draft);
    assert.deepEqual(await prompt.evaluate(el=>[el.selectionStart,el.selectionEnd,el.scrollTop]),selection);
  }
  await page.evaluate(()=>{Pipi.goBack();Pipi.goBack();});
  await historyDepth(1);
  assert.equal(await prompt.inputValue(),draft,'double back must not abandon the draft');
  await openNotice();await checkAlert('放弃并查看消息');
  await resume.click();await historyDepth(1);assert.equal(await prompt.inputValue(),draft);
  await back();await checkAlert();
  assert.equal(await openNotice(),false,'a notification cannot replace the open discard prompt');
  await checkAlert();await discard.click();await closed();
  // A single Back must leave the configuration page, with no stale editor entry.
  await back();await page.locator('#view[data-route=chats]').waitFor();
  await page.evaluate(id=>Pipi.showView('role-config',id),role.id);
  await page.locator('#view [data-life-category=basic]').click();
  await open();assert.equal(await prompt.inputValue(),original);
  await choose(persona.name);assert.ok(await prompt.isHidden());
  await checkEditorLabels(editor,persona.name);
  await back();await checkAlert();await resume.click();await historyDepth(1);
  assert.equal(await binding.inputValue(),persona.id);
  await choose('使用手写人设');await cancel();await closed();
  assert.deepEqual(saves,[],'continuing, discarding and reverting must not save');

  await open();
  const text=skin+' '+width+' 仅此好友的手写设定';
  await prompt.fill(text);
  let release;
  const hold=new Promise(resolve=>{release=resolve;});
  await page.route('**/api/action',async route=>{
    await hold;await route.fulfill({status:400,json:{error:'模拟保存失败'}});
  },{times:1});
  try{
    await editor.locator('.modal-submit').click();
    await editor.locator('[aria-busy=true]').waitFor();
    assert.ok(await editor.locator('.modal-close').isDisabled());
    await back();await historyDepth(1);
    assert.equal(await prompt.inputValue(),text);
  }finally{release();}
  await editor.locator('.modal-error:not(:empty)').waitFor();
  await cancel();await checkAlert();await resume.click();await historyDepth(1);
  assert.equal(await prompt.inputValue(),text);
  await editor.locator('.modal-submit').click();await closed();
  assert.equal(saves.length,2,'only the failed attempt and explicit retry may submit');
  await open();assert.equal(await prompt.inputValue(),text);
  await prompt.fill(draft);
  await choose(persona.name);
  await choose('使用手写人设');
  assert.equal(await prompt.inputValue(),draft,'switching presets keeps the manual draft');
  await openNotice();await checkAlert('放弃并查看消息');await discard.click();
  await page.locator('#view[data-route=chat]').waitFor();
  assert.equal(await page.evaluate(()=>history.state.route.arg),otherId);
  assert.equal(saves.length,2,'opening a different chat must not write a draft to either role');
  await back();await page.locator('#view[data-route=role-config]').waitFor();
  await page.locator('#view [data-life-category=basic]').click();
  await open();assert.equal(await prompt.inputValue(),text,'discard must preserve the saved version');
  await back();await closed();
  await back();await page.locator('#view[data-route=chats]').waitFor();
  page.off('request',log);
}

async function run(kind){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-persona-leave-'));
  let app,browser;
  try{
    const initial=sampleState(),role=initial.roles[0];role.prompt='';
    state.apply(initial,'rolePersona.save',{name:'仓库里的设定',prompt:'来自仓库'});
    const persona=initial.rolePersonas.at(-1);
    activation.seedInstallation(dir);
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({userAgent:agents[kind],viewport:{width:390,height:844},
      isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6000);
    await page.goto(origin);
    await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('角色人设验收');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Persona-Leave-Only-2026');
    await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const skinData=await context.request.post(origin+'/api/appearance/waterdrop',{
      headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(skinData.status(),200);
    await page.evaluate(settings=>PipiSkins.configure(settings),await skinData.json());
    for(const skin of ['classic','waterdrop'])for(const width of [320,390]){
      await checkEditor(page,role,initial.roles[1].id,persona,skin,width);
      assert.deepEqual(errors,[]);
      console.log('PASS',kind,skin,width);
    }
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-persona-leave-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{for(const kind of process.argv.length>2?process.argv.slice(2):Object.keys(agents))await run(kind);})()
  .catch(e=>{console.error(e);process.exitCode=1;});
