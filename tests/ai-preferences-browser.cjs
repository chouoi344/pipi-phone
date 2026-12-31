'use strict';
// Runs with Playwright on NODE_PATH against a fresh, local test profile.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {sampleState}=require('../scripts/sample-data.cjs'),activation=require('./fixtures/skin-activation.cjs');
const state=require('../lib/state.cjs'),{createApp}=require('../server.cjs');
const agents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
};
async function check(browser,kind,skin,width){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-ai-preferences-'));
  let app,context;
  try{
    activation.seedInstallation(dir);
    const initial=sampleState(),role=initial.roles[0];
    initial.messages=[];initial.emojiRecents=[];
    ['周末去看花吗？','好呀，几点出发？','下午三点吧。刚看了预报，记得带把伞。','好，我再带点吃的。','那我负责带饮料。'].forEach((t,i)=>state.message(initial,role,i%2===1?'user':'assistant',t));
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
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
    await page.locator('[name=displayName]').fill('好友记忆验收');
    for(const field of ['password','confirmPassword'])await page.locator('[name='+field+']').fill('Memory-Local-Only-2026');
    await click('#auth-form [type=submit]');await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const active=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(active.status(),200);
    await page.evaluate(v=>PipiSkins.configure(v),await active.json());
    await page.evaluate(id=>PipiSkins.select(id),skin);
    await page.evaluate(async()=>{await PipiEngine.refreshConfig();Pipi.showView('engine-module','memory');});
    const form='#view #engine-module-form[data-module=memory]',count=page.locator(form+' [name=maxInjectCount]');
    await page.locator(form).waitFor();
    const selected=page.locator(form+' [data-fn-preset][aria-pressed=true]');
    for(const [id,limit] of [['light',5],['deep',12],['balanced',8],['light',5]]){
      await click(form+' [data-fn-preset='+id+']');
      assert.equal(await count.inputValue(),String(limit));
      assert.equal(await selected.getAttribute('data-fn-preset'),id);
    }
    await click(form+' details summary');await count.fill('9');
    assert.equal(await selected.count(),0);assert.match(await page.locator(form+' [data-memory-count]').innerText(),/自定义.*9/);
    const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/engine/modules'&&r.request().method()==='POST');
    await click(form+' [type=submit]');assert.equal((await saved).status(),200);
    await page.getByText('设置已保存',{exact:true}).first().waitFor();
    await page.reload();await page.waitForFunction(()=>window.Pipi?.getState()?.roles?.length&&document.querySelector('#view[data-route]:not([data-route=auth])'));
    await page.evaluate(async()=>{await PipiEngine.refreshConfig();Pipi.showView('engine-module','memory');});
    await page.locator(form).waitFor();
    assert.equal(await count.inputValue(),'9');assert.equal(await selected.count(),0);
    assert.match(await page.locator(form+' [data-memory-count]').innerText(),/自定义.*9/);
    assert.ok(await page.locator(form).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.evaluate(id=>Pipi.showView('chat',id),role.id);
    await page.locator('#view #compose-text').waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
    const bar=page.locator('#view > .topbar'),idle=await bar.boundingBox();
    await page.evaluate(id=>PipiEngine.setChatProgress({roleId:id,canCancel:true,phase:'model',startedAt:Date.now()-9000}),role.id);
    const stop=bar.locator('[data-chat-cancel]');await stop.waitFor();
    assert.match(await stop.innerText(),/^停止生成\s*· \d+秒$/);
    assert.equal((await bar.boundingBox()).height,idle.height,'生成进度不应把聊天内容往下推');
    const checks=await bar.evaluate(el=>{
      const btn=el.querySelector('[data-chat-cancel]'),b=btn.getBoundingClientRect();
      const title=el.querySelector('[data-chat-title]'),label=el.querySelector('[data-chat-progress-text]'),clock=btn.querySelector('[data-chat-elapsed]');
      const center=r=>r.left+r.width/2,aligned=r=>Math.abs(center(r)-center(el.getBoundingClientRect()))<1;
      const caption=document.createRange();caption.selectNodeContents(title);
      const hits=[1,b.height/2,b.height-1].map(y=>document.elementFromPoint(b.x+b.width/2,b.y+y)?.closest('[data-chat-cancel]')===btn);
      return {tap:b.width>=44&&b.height>=44&&hits.every(Boolean),
        centered:aligned(b)&&aligned(title.getBoundingClientRect()),
        twoLines:caption.getBoundingClientRect().bottom<=clock.getBoundingClientRect().top+1,
        readable:btn.clientWidth>=btn.scrollWidth&&label.hidden&&!el.innerText.includes('正在生成回复')};
    });
    assert.deepEqual(checks,{tap:true,centered:true,twoLines:true,readable:true},JSON.stringify({kind,skin,width,checks,button:await stop.boundingBox()}));
    await page.evaluate(id=>PipiEngine.setChatProgress({roleId:id,canCancel:false,phase:'media',operation:'image',startedAt:Date.now()-9000}),role.id);
    assert.equal(await stop.isVisible(),false);
    assert.match(await bar.innerText(),/正在生成图片 · \d+秒/);
    assert.equal((await bar.boundingBox()).height,idle.height);
    await page.evaluate(id=>PipiEngine.setChatProgress({roleId:id,phase:null}),role.id);
    assert.equal(await stop.isVisible(),false);assert.equal((await bar.boundingBox()).height,idle.height);
    assert.deepEqual(sends,[]);assert.deepEqual(errors,[]);
    console.log('PASS',kind,skin,width);
  }finally{
    await context?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-ai-preferences-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
(async()=>{
  for(const kind of process.argv.length>2?process.argv.slice(2):Object.keys(agents)){
    const browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    try{for(const skin of ['classic','waterdrop','moon'])for(const width of [320,390])await check(browser,kind,skin,width);}
    finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
