// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');

test('创建好友后进入聊天，按钮、历史、安卓返回和跟手侧滑均回到包含该好友的消息页',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-created-chat-'));
  const initialState=()=>{
    const state=S.initial();
    for(const module of require('../lib/engine/registry.cjs').modules)
      if(module.settings.some(field=>field.key==='enabled'))state.settings.modules[module.id]={enabled:false};
    S.apply(state,'rolePersona.save',{name:'书店店员',prompt:'喜欢读书和养花。'});
    S.apply(state,'rolePersona.save',{name:'园艺师',prompt:'照看温室。'});
    return state;
  };
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}finally{
      try{await app?.close();}finally{await fs.rm(dir,{recursive:true,maxRetries:3});}
    }
  });
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  app=createApp({dataDir:dir,host:'127.0.0.1',port:0,presetMarketUrl:'',mediaTimers:false,initialState,providerUrlAllowlist:[]});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block'});
  const errors=[];
  page.setDefaultTimeout(6500);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Only-for-local-test-143'}});
  assert.ok(setup.ok());
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  const click=selector=>page.locator(selector).click();
  const cmd=action=>click('#view [data-rp-action="'+action+'"]');
  const tab=name=>click('#view .bottom-tabs [data-nav="'+name+'"]');
  const route=name=>page.locator('#view[data-route="'+name+'"]').waitFor();
  const settled=()=>page.waitForFunction(()=>!document.querySelector('.view-stack-sliding,.view-stack-dragging'));
  const shot=async name=>{
    if(process.env.PIPI_CREATED_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_CREATED_SHOTS,name+'.png')});
  };
  await page.goto(origin);await route('chats');
  const historyLength=await page.evaluate(()=>history.length);
  const create=async(source,back,skin)=>{
    await page.evaluate(async skin=>{
      PipiSkins.configure({moonActivated:true,waterdropActivated:true});await PipiSkins.select(skin);
    },skin);
    assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
    const before=await page.evaluate(()=>Pipi.getState().roles.map(r=>r.id));
    if(source==='add'){
      await tab('contacts');await click('#view [data-action=add-friend]');await click('#view [data-action=add-role]');
      await page.fill('#overlay [name=name]','通讯录新朋友');
      await click('#overlay .modal-submit');
    }else{
      // The current navigation places the library under Discover.
      await tab('me');await tab('discover');await click('#view [data-action=role-personas]');
      await route('role-personas');
      if(source==='card'){
        assert.equal(before.length,0);
        await cmd('tab-market');
        await page.locator('#view .rp-market-empty h3').waitFor();
        assert.equal(await page.locator('#view .rp-builtin').count(),0);
        await cmd('tab-mine');
        const card=page.locator('#view .rp-card').filter({hasText:'园艺师'});
        await card.locator('[data-rp-action=create-friend]').click();
      }else{
        if(source==='import'){
          await cmd('create-menu');
          const [chooser]=await Promise.all([page.waitForEvent('filechooser'),click('#overlay [data-sheet="1"]')]);
          await chooser.setFiles({name:'来信.txt',mimeType:'text/plain',buffer:Buffer.from('住在森林旁。')});
        }else await page.locator('#view [data-rp-action=detail]').filter({hasText:'书店店员'}).first().click();
        await route('role-persona-detail');await cmd('make-friend');
      }
      await click('#alert-confirm');
    }
    await route('chat');await settled();
    const id=await page.evaluate(()=>history.state.route.arg);
    assert.ok(id&&!before.includes(id));
    const stack=await page.evaluate(()=>history.state.stack.map(s=>s.name));
    const conversation='[data-open-chat="'+id+'"]';
    if(back==='button')await click('#view .back-btn');
    if(back==='browser')await page.goBack();
    if(back==='android')await page.evaluate(()=>PipiPageState.back('commit'));
    if(back==='swipe'){
      const cdp=await page.context().newCDPSession(page);
      const touch=(type,x)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:x?[{x,y:320,id:1}]:[]});
      await touch('touchStart',5);await touch('touchMove',90);await touch('touchMove',220);
      const under=page.locator('.view-stack-underlay');
      await under.waitFor();assert.equal(await under.getAttribute('data-route'),'chats');
      assert.equal(await under.locator(conversation).count(),1);
      assert.equal(await page.locator('.view-stack-layer[data-route^=role-persona]').count(),0);
      await shot('created-chat-swipe');await touch('touchEnd');await cdp.detach();
    }
    await page.waitForFunction(()=>document.querySelector('#view').dataset.route!=='chat');
    await settled();
    const result=await page.evaluate(()=>({route:history.state.route.name,stack:history.state.stack.map(s=>s.name),length:history.length}));
    console.log({source,back,skin,stack,result});
    assert.equal(result.route,'chats');assert.deepEqual(stack,['chats']);assert.deepEqual(result.stack,[]);
    assert.equal(result.length,historyLength+1);
    await page.locator('#view '+conversation).waitFor();
    if(back==='swipe')await shot('created-chat-list');
  };
  await create('card','button','classic');
  await page.locator('#view [data-filter=pinned]').evaluate(el=>el.click());
  await create('detail','browser','classic');
  await create('detail','button','moon');
  await create('import','swipe','waterdrop');
  await page.emulateMedia({reducedMotion:'reduce'});
  await create('add','android','classic');
  await tab('contacts');await page.locator('#view [data-nav=role]').first().click();
  await click('#view [data-nav=chat]');await route('chat');await page.goBack();await route('role');
  assert.deepEqual(errors,[]);
});
