'use strict';
// Runs the real server with isolated profiles and intercepts one search page to simulate a lost connection.
const assert=require('node:assert/strict'),path=require('node:path'),os=require('node:os'),fs=require('node:fs/promises');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),{sampleState}=require('../scripts/sample-data.cjs'),MS=require('../lib/engine/memory-store.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
async function verify(browser,skin){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-favorite-search-'));
  let app,context;
  try{
    activation.seedInstallation(dir);
    const initial=sampleState(),role=initial.roles[0];
    role.name='小夏';role.remark='';
    for(let i=0;i<85;i++)MS.upsertCard(dir,initial,role.id,{id:'card-'+i,content:'小溪'+i,locked:true},{skipMirrorSync:true});
    initial.favorites=Array.from({length:5000},(_,i)=>({id:'f'+i,type:'text',content:(i<48?'白云':'星空')+'第'+i+'张',createdAt:Date.now()-5000+i}));
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
    const page=await context.newPage(),errors=[],calls=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
    const click=q=>page.locator(q).first().click();
    await page.goto(origin);
    await click('#dismiss-notice');
    await page.locator('[name=displayName]').fill('仅用于本机验证');
    for(const field of ['password','confirmPassword'])await page.locator('[name='+field+']').fill('Favorite-Local-Only-2026');
    await click('#auth-form [type=submit]');await page.locator('#view[data-route=chats]').waitFor();
    if(skin==='waterdrop')await page.evaluate(async code=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select('waterdrop');},activation.code);
    await page.setViewportSize({width:320,height:640});
    await page.evaluate(id=>Pipi.showView('role-schedule',id),role.id);
    const tabs=page.locator('#view .schedule-tabs');
    await tabs.waitFor();
    // Let WebKit commit the narrower viewport and the active skin before measuring.
    await page.waitForFunction(()=>{
      const el=document.querySelector('#view .schedule-tabs');
      return innerWidth===320&&el?.children.length===6&&el.clientWidth>=284&&el.scrollWidth<=el.clientWidth&&
        [...el.children].every(b=>b.offsetHeight>=44&&b.offsetWidth>=44);
    });
    assert.ok(await tabs.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.children.length===6&&
      [...el.children].every(b=>b.offsetWidth>=44&&b.offsetHeight>=44&&b.scrollWidth<=b.clientWidth+1)));
    assert.ok(await page.locator('#view .topbar h2').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await click('#view [data-schedule-tab=settings]');
    await page.locator('#view [data-schedule-tab=settings][aria-selected=true]').waitFor();
    await page.setViewportSize({width:390,height:844});
    const favorites=page.locator('#view .favorite-card'),scroll=page.locator('#view .feature-content');
    await page.evaluate(()=>Pipi.showView('favorites'));await favorites.first().waitFor();
    assert.equal(await favorites.count(),20);
    assert.match(await favorites.first().textContent(),/星空第4999张/);
    const down=async()=>{const before=await favorites.count();await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight;});await page.waitForFunction(n=>document.querySelectorAll('#view .favorite-card').length>n,before);};
    await down();assert.equal(await favorites.count(),40);
    const search=page.locator('#view #favorite-search');
    await search.fill('白云');assert.match(await favorites.first().textContent(),/白云第47张/);
    assert.equal(await page.locator('#view .favorites-heading>span').textContent(),'搜索结果 · 48 条');
    await click('#favorite-select');await page.locator('#favorite-select-all').waitFor();
    await click('#favorite-select-all');
    assert.match(await page.locator('#favorite-selected-count').textContent(),/48/);
    assert.equal(await page.locator('#favorite-select-all').textContent(),'取消全选');
    for(let i=0;i<2&&await favorites.count()<48;i++)await down();
    assert.equal(await favorites.count(),48);
    assert.equal(await page.locator('#view .favorite-card[aria-checked=true]').count(),48);
    await favorites.last().click();
    assert.match(await page.locator('#favorite-selected-count').textContent(),/47/);
    await click('#view .back-btn');
    await page.locator('#favorite-select').waitFor({state:'attached'});
    await page.waitForFunction(()=>document.querySelector('#view .feature-content').scrollTop>0);
    assert.equal(await search.inputValue(),'白云');
    await search.fill('白云第0张');assert.equal(await favorites.count(),1);
    await click('#view .favorite-card');await page.locator('.favorite-detail').waitFor();
    await page.keyboard.press('Escape');await page.locator('.favorite-detail').waitFor({state:'hidden'});
    let fail=true;
    await page.route('**/api/engine/memory/state?**',route=>{
      const params=new URL(route.request().url()).searchParams;
      calls.push(params.get('offset'));
      if(fail&&params.get('offset')==='40'){fail=false;return route.fulfill({status:503,json:{error:'模拟临时故障'}});}
      return route.continue();
    });
    await page.evaluate(()=>Pipi.showView('global-search'));
    const input=page.locator('#view #list-search'),memory=page.locator('#view [aria-label=记忆]'),hits=memory.locator('p.cell');
    await input.fill('小溪');
    await hits.first().waitFor();assert.equal(await hits.count(),40);assert.deepEqual(calls,['0']);
    await memory.getByText('查看更多记忆').click();await memory.getByText(/重试/).waitFor();
    assert.equal(await hits.count(),40);
    await memory.getByText(/重试/).click();await hits.nth(79).waitFor();await memory.getByText('查看更多记忆').click();await hits.nth(84).waitFor();
    assert.equal(new Set(await hits.allTextContents()).size,85);
    assert.deepEqual(calls,['0','40','40','80']);
    const latest=page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='小溪41'&&r.url().includes('memory/state'));
    await input.fill('小溪8');await input.fill('小溪41');await latest;
    await page.waitForFunction(()=>document.querySelectorAll('#view [aria-label=记忆] p.cell').length===1);
    await memory.getByText(/小溪41/).waitFor();
    assert.equal(await hits.count(),1);
    assert.deepEqual(errors,[]);
    console.log('PASS',skin,'5000 favorites, 48 selected across pages, 85 results with failed page retried');
  }finally{
    await context?.close();await app?.close();MS.close(dir);
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-favorite-search-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
(async()=>{for(const skin of ['classic','waterdrop']){
  const browser=skin==='classic'?await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE}):await webkit.launch();
  try{await verify(browser,skin);}finally{await browser.close();}
}})().catch(e=>{console.error(e);process.exitCode=1;});
