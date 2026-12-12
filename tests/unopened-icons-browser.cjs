'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {sampleState}=require('../scripts/sample-data.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const {createApp}=require('../server.cjs');
// Set PIPI_ENTRY_SHOTS to capture the label and icon checks in both themes.
const out=process.env.PIPI_ENTRY_SHOTS;
const entries=[
  ['me','.me-status-friends', '[data-action="open-status"]','朋友的状态'],
  ['role','.role-call','[data-nav="chat"]','音视频通话'],
  ['chat-info','[aria-label="添加聊天成员"]','[data-nav="role"]','添加聊天成员'],
  ['add-friend','[aria-label="我的二维码"]','[data-action="add-role"]','我的二维码']
];
const ink=locator=>locator.evaluate(el=>getComputedStyle(el).color);
const gray=skin=>skin==='classic'?'rgb(138, 142, 148)':'rgb(100, 107, 115)';
async function checkExplanations(p,roleId,kind,skin,width){
  const open=async name=>{
    await p.evaluate(([name,id])=>Pipi.showView(name,id,false,true),[name,roleId]);
    await p.waitForFunction(name=>document.querySelector('#view').dataset.route===name&&!PipiViewStack.active().isTransitioning(),name);
  };
  const shot=async name=>{if(out)await p.screenshot({path:path.join(out,[kind,skin,width,name].join('-')+'.png')});};
  const close=async()=>{
    await p.locator('#overlay .page-editor [data-close]').first().click();
    await p.waitForFunction(()=>!document.querySelector('#overlay .page-editor')&&!history.state?.overlay);
  };
  const explain=async(action,title,peer)=>{
    const item=p.locator('#view [data-action="'+action+'"]');
    const alert=action==='coming-strong-alert';
    const label=alert?item.locator('.cell-title'):item;
    const expected=alert&&skin==='waterdrop'?'rgb(59, 62, 67)':gray(skin);
    assert.equal(await ink(label),expected,title);
    assert.notEqual(await ink(p.locator('#view '+peer)),expected,title);
    assert.ok(await item.isEnabled());
    await item.tap();
    const note=p.locator('#overlay .classic-entry-note');
    await note.waitFor();assert.equal(await note.textContent(),title+'暂未开放。');
    await close();
    assert.equal(await item.getAttribute(alert?'aria-checked':'aria-pressed'),'false');
  };
  await open('chat-info');
  await explain('coming-strong-alert','强提醒','[data-action=toggle-pin] .cell-title');
  await p.locator('#view [data-action=chat-search]').tap();
  await p.locator('#view .chat-search-grid').waitFor();
  await shot('chat-search');
  await explain('coming-search-file','文件','[data-chat-search-filter=image]');
  await explain('coming-search-mini','小程序','[data-chat-search-filter=link]');
  await open('chat');
  await p.locator('#chat-messages[data-scroll-ready=true]').waitFor();
  const configure=p.locator('#view [data-action=configure-chat-model]');
  assert.ok(await configure.isEnabled());assert.notEqual(await ink(configure),gray(skin));
  await p.locator('#view [data-action=toggle-panel]').tap();
  await p.locator('#view [data-action=chat-redpacket]').tap();
  const cover=p.locator('#redpacket-cover');
  await cover.scrollIntoViewIfNeeded();await shot('redpacket');
  assert.equal(await ink(cover.locator('span').first()),gray(skin));
  assert.notEqual(await ink(p.locator('.redpacket-amount-row > span').first()),gray(skin));
  await cover.tap();
  const toast=p.locator('#toast.visible');
  await toast.waitFor();assert.match(await toast.textContent(),/自定义封面暂未开放/);
  await close();
  await p.locator('#toast.visible').waitFor({state:'detached'});
}
// Use a short portrait viewport so the real page scrolls, without inserting filler rows.
async function checkTouchScroll(page,session,button,name){
  await page.setViewportSize({width:320,height:445});
  try{
    await button.scrollIntoViewIfNeeded();
    const {x,y,top,direction}=await button.evaluate(el=>{
      const scroller=el.closest('.content'),r=el.getBoundingClientRect();
      const top=scroller.scrollTop,bottom=scroller.scrollHeight-scroller.clientHeight-top;
      return {x:r.left+r.width/2,y:r.top+r.height/2,top,direction:bottom>20?-1:top>20?1:0};
    });
    assert.notEqual(direction,0,name+' fixture must allow scrolling');
    const drag=(type,dy=0)=>session.send('Input.dispatchTouchEvent',{
      type,touchPoints:type==='touchEnd'?[]:[{x,y:y+dy,id:1}]
    });
    await drag('touchStart');
    for(let i=1;i<=6;i++)await drag('touchMove',i*11*direction);
    await drag('touchEnd');
    await page.waitForFunction(([name,top])=>{
      const content=document.querySelector('#view[data-route="'+name+'"] .content');
      return content && Math.abs(content.scrollTop-top)>5;
    },[name,top]);
  }finally{await page.setViewportSize({width:320,height:640});}
}
async function check(browser,kind){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-inactive-entry-'));
  let app,context;
  try{
    activation.seedInstallation(dir);
    const initial=sampleState(),role=initial.roles[0];
    initial.messages=[];initial.emojiRecents=[];role.name='小夏';role.remark='';role.wechatId='xiaoxia';role.region='福建';role.bio='';
    for(const r of initial.roles) {r.outreachEnabled=false;r.momentsAutoEnabled=false}
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
    const p=await context.newPage(),errors=[];
    const touch=kind==='android'?await context.newCDPSession(p):null;
    p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!==origin)return route.abort();if(u.pathname==='/api/events')return route.fulfill({status:204});return route.continue()});
    const click=q=>p.locator(q).first().click();
    await p.goto(origin);await click('#dismiss-notice');
    await p.locator('[name=displayName]').fill('小林');
    for(const field of ['password','confirmPassword'])await p.locator('[name='+field+']').fill('Entry-Local-Only-2026');
    await click('#auth-form [type=submit]');await p.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const active=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(active.status(),200);
    await p.evaluate(v=>PipiSkins.configure(v),await active.json());
    if(out)await fs.mkdir(out,{recursive:true});
    for(const skin of ['classic','waterdrop'])for(const width of [390,320]){
      await p.setViewportSize({width,height:width===320?640:844});
      await p.evaluate(id=>PipiSkins.select(id),skin);
      await p.waitForFunction(([s,w])=>document.documentElement.dataset.skin===s&&innerWidth===w,[skin,width]);
      for(const [name,q,peer,label] of entries) {
        await p.evaluate(([n,arg])=>{Pipi.closeModal(false,true);Pipi.showView(n,arg,false,true)},[name,['chat-info','role'].includes(name)?role.id:null]);
        const b=p.locator('#view[data-route="'+name+'"] '+q);await b.waitFor();
        await b.scrollIntoViewIfNeeded();
        await p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))});
        const row=await b.evaluate(el=>{
          const icon=el.querySelector('.icon'),css=getComputedStyle(el),ic=icon?getComputedStyle(icon):getComputedStyle(el,'::after');
          const box=el.getBoundingClientRect();
          return {x:box.x+box.width/2,y:box.y+box.height/2,opacity:css.opacity,iconColor:ic.color,
            disabled:el.disabled,action:el.dataset.action,pointerEvents:css.pointerEvents};
        });
        assert.equal(row.disabled,true,name);
        assert.equal(row.action,undefined,name);
        assert.equal(row.opacity,'1',name);
        assert.equal(row.iconColor,'rgb(185, 190, 197)',name);
        assert.equal(row.pointerEvents,'none',name);
        assert.equal(await p.locator('#view').getByRole('button',{name:label,exact:true,disabled:true}).count(),1,name);
        assert.ok(await p.locator('#view '+peer).first().isEnabled());
        if(name==='role'){
          assert.equal(await ink(b),gray(skin));
          assert.notEqual(await ink(p.locator('#view '+peer).first()),gray(skin));
        }else{
          assert.equal((await b.textContent()).trim(),'','icon-only controls should not mute adjacent text');
          const neighbor={me:'.me-status-button','chat-info':'.chat-members [data-nav=role] > span:last-child','add-friend':'.my-wechat-id'}[name];
          assert.notEqual(await ink(p.locator('#view '+neighbor)),gray(skin));
        }
        if(out)await p.screenshot({path:path.join(out,kind+'-'+skin+'-'+width+'-'+name+'.png')});
        await p.touchscreen.tap(row.x,row.y);
        await b.evaluate(el=>el.click());
        if(touch&&width===320&&name!=='add-friend')await checkTouchScroll(p,touch,b,name);
        assert.equal(await p.locator('#overlay > .page-editor:visible,#overlay > .alert-dialog:visible,#toast.visible').count(),0,name);
        assert.equal(await p.locator('#view').getAttribute('data-route'),name);
      }
      await checkExplanations(p,role.id,kind,skin,width);
      console.log('PASS',kind,skin,width);
    }
    assert.deepEqual(errors,[]);
  }finally{
    await context?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-inactive-entry-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
(async()=>{
  for(const kind of ['android','ios']){
    const browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    try{await check(browser,kind);}finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
