'use strict';
// Run with Playwright on NODE_PATH. Specify android, ios, app or pc to narrow the run.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const {message}=require('../lib/state.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');

const agents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
  app:'Mozilla/5.0 (Linux; Android 10; wv) AppleWebKit/537.36 Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 PipiPhoneAndroid/1.0 PipiPhoneUpdater/3 PipiPhoneApp/0.1.28',
  pc:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
};
const output=path.resolve(__dirname,'../artifacts/audit-local/portrait-review');
const portrait={width:390,height:844},landscape={width:844,height:390},desktop={width:1280,height:720};
const render=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));

async function verifyBlocked(page){
  const notice=page.locator('#portrait-notice');
  await notice.waitFor();
  assert.match(await notice.innerText(),/请竖屏使用/);
  const blocked=await notice.evaluate(el=>{
    const {left,top,right,bottom}=el.getBoundingClientRect(),w=innerWidth,h=innerHeight;
    const covers=left<=1&&top<=1&&right>=w-1&&bottom>=h-1;
    const points=[[12,12],[w-12,12],[w/2,h/2],[12,h-12],[w-12,h-12]];
    return {covers,shielded:points.every(([x,y])=>!document.elementFromPoint(x,y)?.closest('.phone-shell'))};
  });
  assert.deepEqual(blocked,{covers:true,shielded:true},'landscape must not expose the controls underneath');
  await page.touchscreen.tap(page.viewportSize().width-32,32);
  await render(page);assert.ok(await notice.isVisible(),'tapping cannot dismiss the portrait notice');
  await page.keyboard.press('Escape');
  await render(page);assert.ok(await notice.isVisible(),'Esc cannot dismiss the portrait notice');
}
async function resize(page,size,blocked=false){
  await page.setViewportSize(size);await render(page);
  if(blocked)return verifyBlocked(page);
  await page.locator('#portrait-notice').waitFor({state:'hidden'});
  assert.ok(await page.locator('.phone-shell').isVisible());
}
async function verifyDesktop(page){
  const {x,y,width,height}=await page.locator('.phone-shell').boundingBox();
  assert.ok(!await page.locator('#portrait-notice').isVisible());
  assert.ok(width<=406&&width>=320&&height>width&&height<=desktop.height);
  assert.ok(Math.abs(2*x+width-desktop.width)<2&&Math.abs(2*y+height-desktop.height)<2,'keep desktop phone centered');
}
async function run(kind){
  const phone=kind!=='pc',base=await fs.realpath(os.tmpdir());
  const dataDir=await fs.mkdtemp(path.join(base,'pipi-portrait-'));
  let browser,app;
  try{
    activation.seedInstallation(dataDir);
    const initial=sampleState(),role=initial.roles[0];initial.messages=[];
    message(initial,role,'assistant','窗边那本书给你留着，明天来拿吗？');
    app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({viewport:phone?landscape:desktop,userAgent:agents[kind],
      isMobile:phone,hasTouch:phone,reducedMotion:'reduce',serviceWorkers:'block'});
    const page=await context.newPage(),errors=[],sends=[];
    page.setDefaultTimeout(8000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',request=>{
      const url=new URL(request.url());
      if(request.method()!=='POST'||url.origin!==origin)return;
      if(url.pathname==='/api/chat'||(url.pathname==='/api/action'&&request.postDataJSON()?.type==='role.save'))sends.push(url.pathname);
    });
    const shot=async tag=>{await render(page);await page.screenshot({path:path.join(output,kind+'-'+tag+'.png')});};
    const click=selector=>page.locator(selector).click();
    await page.goto(origin);await render(page);
    if(phone){
      await page.locator('#dismiss-notice').waitFor({state:'attached'});
      await verifyBlocked(page);await shot('cold-landscape');
      assert.equal(await page.evaluate(()=>localStorage.getItem('pipi.first-use-notice.seen')),null);
      await resize(page,portrait);
      await page.locator('#dismiss-notice').waitFor();
      assert.equal(await page.evaluate(()=>localStorage.getItem('pipi.first-use-notice.seen')),'1');
      await shot('cold-restored');
      await resize(page,landscape,true);
      await resize(page,portrait);
    }else await verifyDesktop(page);
    await click('#dismiss-notice');
    await page.locator('[name=displayName]').fill('竖屏验收');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Portrait-Local-Only-2026');
    await click('#auth-form [type=submit]');await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const skinData=await context.request.post(origin+'/api/appearance/waterdrop',{
      headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(skinData.status(),200);
    await page.evaluate(settings=>PipiSkins.configure(settings),await skinData.json());
    for(const skin of ['classic','waterdrop']){
      await page.evaluate(id=>PipiSkins.select(id),skin);
      await click('#view [data-open-chat="'+role.id+'"]');await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
      assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
      const draft='好呀，明天下午见。',input=page.locator('#view #compose-text');
      await input.fill(draft);
      if(phone){
        // An open keyboard shrinks height without rotating the device.
        assert.ok(await input.evaluate(el=>el===document.activeElement));
        await resize(page,{width:390,height:305});
        assert.equal(await input.innerText(),draft);
        assert.ok(await input.evaluate(el=>el===document.activeElement),'keyboard resize must retain focus');
        await shot(skin+'-keyboard');
        await resize(page,portrait);
      }
      await click('#view [data-action=toggle-emoji]');
      const panel=page.locator('#view .emoji-board');
      await panel.waitFor();await render(page);
      if(phone){
        await shot(skin+'-before');
        await resize(page,landscape,true);await shot(skin+'-landscape');
        await resize(page,portrait);
      }else await verifyDesktop(page);
      // WebKit may restore visibility on descendants a few frames after
      // the top-layer dialog closes. Wait on the actual editing surfaces.
      await input.waitFor({timeout:1500});
      await panel.waitFor({timeout:1500});
      const first=panel.locator('[data-emoji]').first();
      await first.waitFor({timeout:1500});
      assert.ok(await first.evaluate(el=>{
        const box=el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
      }),'the restored panel must let users tap an emoji');
      assert.equal(await input.innerText(),draft);
      assert.ok(await panel.isVisible(),'emoji panel stays open');
      await shot(skin+(phone?'-restored':'-chat'));
      await click('#view [data-action=toggle-emoji]');await input.fill('');
      if(phone){
        await page.evaluate(id=>Pipi.showView('role-config',id),role.id);
        await click('#view [data-life-category=basic]');await click('#view [data-basic-persona]');
        const prompt=page.locator('#overlay textarea[name=prompt]'),pending='你在旧书店工作。\n你喜欢收集书签。';
        await prompt.fill(pending);
        await resize(page,{width:640,height:320},true);
        await resize(page,portrait);
        await prompt.waitFor({timeout:1500});
        assert.equal(await prompt.inputValue(),pending);
        assert.ok(await prompt.isVisible());
        await shot(skin+'-editor');
        await click('#overlay .modal-header [data-close]');
        await click('#overlay #alert-confirm');
        await page.evaluate(()=>Pipi.afterOverlayBack());
      }
      await page.evaluate(()=>Pipi.showView('chats'));
      assert.deepEqual(errors,[]);assert.deepEqual(sends,[],'rotation must not send messages or save edits');
      console.log('PASS',kind,skin);
    }
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dataDir),base);assert.match(path.basename(dataDir),/^pipi-portrait-[A-Za-z0-9]{6}$/);
    await fs.rm(dataDir,{recursive:true,maxRetries:3});
  }
}
(async()=>{
  await fs.mkdir(output,{recursive:true});
  for(const kind of process.argv.length>2?process.argv.slice(2):Object.keys(agents)){
    assert.ok(Object.hasOwn(agents,kind));await run(kind);
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
