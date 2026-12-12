'use strict';
// Runs with Playwright on NODE_PATH against a fresh, local test profile.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {sampleState}=require('../scripts/sample-data.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const state=require('../lib/state.cjs'),{createApp}=require('../server.cjs');
const agents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
};
const output=process.env.PIPI_EMOJI_SCREENSHOTS;
const settle=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
async function verifyTargets(page,position=0){
  const scroll=page.locator('#view .emoji-scroll');
  if(position!==null)await scroll.evaluate((el,fraction)=>{el.scrollTop=fraction*(el.scrollHeight-el.clientHeight);},position);
  await settle(page);
  const info=await scroll.evaluate(el=>{
    const controls=document.querySelector('#view .emoji-controls'),viewport=el.getBoundingClientRect(),bar=controls.getBoundingClientRect();
    const failures=[],visible=[];
    for(const item of [...el.querySelectorAll('button'),...controls.querySelectorAll('button')]){
      const box=item.getBoundingClientRect(),x=box.x+box.width/2,y=box.y+box.height/2;
      const name=item.getAttribute('aria-label')||item.textContent;
      if(box.width<43.9||box.height<43.9)failures.push(name+' too small: '+[box.width,box.height]);
      if(el.contains(item)&&(y<viewport.top||y>=viewport.bottom))continue;
      if(!item.contains(document.elementFromPoint(x,y)))failures.push(name+' covered');
      if(item.dataset.emoji)visible.push(item.dataset.emoji);
    }
    return {separate:viewport.bottom<=bar.top+.1&&bar.bottom<=innerHeight+1&&bar.left>=-1&&bar.right<=innerWidth+1,
      failures,visible,overflow:controls.scrollWidth-controls.clientWidth};
  });
  assert.ok(info.separate,'action row must be outside the grid and inside the viewport');
  assert.ok(info.overflow<=1,'controls must fit in one row');
  assert.deepEqual(info.failures,[]);
  return info.visible;
}
async function check(browser,kind,skin,width){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-emoji-grid-'));
  let app,context;
  try{
    activation.seedInstallation(dir);
    const initial=sampleState(),role=initial.roles[0];
    initial.messages=[];initial.emojiRecents=[];
    ['周末去看花吗？','好呀，几点出发？','下午三点吧。刚看了预报，记得带把伞。','好，我再带点吃的。','那我负责带饮料。'].forEach((t,i)=>state.message(initial,role,i%2===1?'user':'assistant',t));
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    context=await browser.newContext({userAgent:agents[kind],viewport:{width,height:width===320?640:844},deviceScaleFactor:2,
      isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
    const page=await context.newPage(),errors=[],sends=[];
    page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{if(new URL(req.url()).pathname==='/api/chat')sends.push(req.method());});
    const click=q=>page.locator(q).first().click();
    await page.goto(origin);
    await click('#dismiss-notice');
    await page.locator('[name=displayName]').fill('表情验收');
    for(const field of ['password','confirmPassword'])await page.locator('[name='+field+']').fill('Emoji-Local-Only-2026');
    await click('#auth-form [type=submit]');await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const active=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(active.status(),200);
    await page.evaluate(v=>PipiSkins.configure(v),await active.json());
    await page.evaluate(id=>PipiSkins.select(id),skin);
    await click('[data-open-chat="'+role.id+'"]');await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
    const open=()=>click('#view [data-action=toggle-emoji]');
    const draft=page.locator('#view #compose-text'),send=page.locator('#view [data-action=emoji-send]');
    await open();assert.ok(await send.isDisabled());await verifyTargets(page);await open();
    const text='好，我带把伞。';
    await draft.fill(text);await open();assert.ok(await send.isEnabled());
    const initialVisible=await verifyTargets(page);
    assert.ok(initialVisible.includes('[咒骂]'),'fourth row including the old overlap must be available');
    if(output){
      await fs.mkdir(output,{recursive:true});
      await page.screenshot({path:path.join(output,kind+'-'+skin+'-'+width+'.png')});
    }
    const formerlyCovered=page.locator('#view [data-emoji="[咒骂]"]').first();
    const r=await formerlyCovered.boundingBox();
    await page.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);
    await draft.locator('[data-compose-token="[咒骂]"]').waitFor();
    await page.locator('#view [data-action=emoji-delete]').tap();
    await page.waitForFunction(()=>!document.querySelector('#view #compose-text [data-compose-token]'));
    assert.equal(await draft.innerText(),text);
    await page.waitForFunction(()=>Pipi.getState().emojiRecents[0]==='[咒骂]');
    await verifyTargets(page,.45);
    const last=page.locator('#view [data-emoji]').last();
    assert.ok((await verifyTargets(page,1)).includes(await last.getAttribute('data-emoji')));
    await click('#view [data-emoji-tab=search]');
    await page.locator('#emoji-search').fill('微笑');
    await page.waitForFunction(()=>document.querySelectorAll('#view [data-emoji]').length===1);
    assert.deepEqual(await verifyTargets(page,null),['[微笑]']);
    await click('#view [data-emoji-tab=favorites]');
    await verifyTargets(page,null);
    assert.ok(await page.locator('#view .add-sticker').isVisible());
    assert.equal(await send.count(),0);
    await click('#view [data-emoji-tab=all]');
    assert.ok((await verifyTargets(page,null))[0]==='[咒骂]');
    const board=page.locator('#view .emoji-board'),height=(await board.boundingBox()).height;
    await page.locator('#view .emoji-drag-handle').press('ArrowUp');
    await settle(page);
    const taller=await board.boundingBox();
    assert.ok(taller.height>height,JSON.stringify({height,taller,style:await board.getAttribute('style')}));
    await verifyTargets(page,.78);
    await last.focus();await settle(page);
    const box=await last.boundingBox(),scroll=await page.locator('#view .emoji-scroll').boundingBox();
    assert.ok(box.y>=scroll.y-1&&box.y+box.height<=scroll.y+scroll.height+1,'keyboard focus must remain above the controls');
    await verifyTargets(page,null);
    assert.deepEqual(sends,[]);assert.deepEqual(errors,[]);
    console.log('PASS',kind,skin,width,'first screen',initialVisible.length);
  }finally{
    await context?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-emoji-grid-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
(async()=>{
  for(const kind of process.argv.length>2?process.argv.slice(2):Object.keys(agents)){
    const browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    try{for(const skin of ['classic','waterdrop'])for(const width of [320,390])await check(browser,kind,skin,width);}
    finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
