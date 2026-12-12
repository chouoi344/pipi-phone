'use strict';
// Run with PIPI_BROWSER_EXECUTABLE pointing at Chrome and Playwright on NODE_PATH.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const sample=require('../scripts/sample-data.cjs'), activation=require('./fixtures/skin-activation.cjs');
const state=require('../lib/state.cjs'),{createApp}=require('../server.cjs');
const out=process.env.PIPI_FRAME_SCREENSHOTS;
const win='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36';
const ios='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const android='Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36';
async function run(browser,kind){
  const parent=fs.realpathSync(os.tmpdir());
  const dataDir=fs.mkdtempSync(path.join(parent,'phone-shell-review-'));
  try {
    await verifyFrame(browser,kind,dataDir);
  } finally {
    const target=fs.realpathSync(dataDir);
    assert.equal(path.dirname(target),parent);
    assert.equal(target,dataDir);
    assert.match(path.basename(target),/^phone-shell-review-[A-Za-z0-9]{6}$/);
    await fs.promises.rm(target,{recursive:true,maxRetries:3});
  }
}
async function verifyFrame(browser,kind,dataDir){
  activation.seedInstallation(dataDir);
  const initial=sample.sampleState();
  const role=initial.roles[0];
  for(let i=0;i<55;i++) state.message(initial,role,i%3===1?'user':'assistant',['周末去看花吗？','好呀，几点出发？','三点吧。刚看了预报，记得带把伞。'][i%3]);
  const app=createApp({host:'127.0.0.1',port:0,dataDir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
  try{
    const addr=await app.listen(), origin='http://127.0.0.1:'+addr.port;
    const touch=kind!=='pc',ctx=await browser.newContext({hasTouch:touch,userAgent:kind==='ios'?ios:kind==='android'?android:win,viewport:{width:1280,height:900},serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await ctx.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(9000);
    const click=q=>page.locator(q).first().click();
    const render=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
    const shot=async name=>{if(out){fs.mkdirSync(out,{recursive:true});await page.screenshot({path:path.join(out,kind+'-'+name+'.png')})}};
    const sizes=kind==='pc'?[[1440,1000],[1280,720],[1024,640],[520,800],[480,740],[390,844],[1920,1080]]:kind==='hybrid'?[[1366,768],[640,320],[900,900]]:[[320,640],[390,844],[430,932],[844,390],[768,1024]];
    await page.setViewportSize({width:sizes[0][0],height:sizes[0][1]});
    await page.goto(origin);
    await page.locator('#dismiss-notice').waitFor();await render();
    await shot('notice');
    await click('#dismiss-notice');
    await page.locator('[name=displayName]').fill('桌面验收');
    for(const f of ['password','confirmPassword'])await page.locator('[name='+f+']').fill('Frame-Local-Only-2026');
    await click('#auth-form [type=submit]');await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await ctx.request.get(origin+'/api/status')).json();
    const activated=await ctx.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(activated.status(),200);
    await page.evaluate(a=>PipiSkins.configure(a),await activated.json());
    for(const skin of ['classic','waterdrop','moon']){
      await page.evaluate(id=>PipiSkins.select(id),skin);
      await click('[data-open-chat="'+role.id+'"]');await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
      for(const [width,height] of sizes){
        await page.setViewportSize({width,height});await render();
        if((kind==='android'||kind==='ios')&&width>height){
          await page.locator('#portrait-notice[open]').waitFor();
          assert.ok(await page.locator('.phone-shell').isHidden());
          continue;
        }
        await page.locator('#portrait-notice').waitFor({state:'hidden'});
        // WebKit commits the initial jump to the newest message asynchronously.
        await page.waitForFunction(()=>{
          const list=document.querySelector('#chat-messages');
          return list.querySelectorAll('[data-message]').length===56 &&
            list.scrollHeight>list.clientHeight && list.scrollHeight-list.scrollTop-list.clientHeight<2;
        });
        await render();
        const data=await page.evaluate(async()=>{
          const find=q=>document.querySelector(q),shell=find('.phone-shell'),s=shell.getBoundingClientRect();
          const inside=q=>{const r=find(q).getBoundingClientRect();return r.top>=s.top-1&&r.bottom<=s.bottom+1&&r.left>=s.left-1&&r.right<=s.right+1};
          const list=find('#chat-messages'),before=list.scrollTop;
          list.scrollTop=0;
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          const start=list.scrollTop;
          list.scrollTop=list.scrollHeight;
          await new Promise(requestAnimationFrame);
          await new Promise(requestAnimationFrame);
          return {width:s.width,height:s.height,x:s.left,y:s.top,border:shell.clientLeft,aligned:['#view','#compose-text','#compose-form','#chat-messages'].every(inside),overflow:shell.scrollWidth-shell.clientWidth,before,start,end:list.scrollTop,moved:list.scrollTop>start,range:list.scrollHeight-list.clientHeight,rows:list.querySelectorAll('[data-message]').length};
        });
        const framed=(kind==='pc'&&width>=481)||kind==='hybrid';
        assert.ok(data.height>=data.width,'always show a portrait phone');
        console.log(kind,skin,width,height,JSON.stringify(data));
        assert.equal(data.border,framed?8:0);
        assert.ok(Math.abs(data.width+2*data.x-width)<2 && Math.abs(data.height+2*data.y-height)<2);
        assert.ok(framed?(data.width<=406&&data.height<=860&&data.height<=height-39):data.width===width&&data.height===height);
        if(width===1440||width===390||width===1280||width===1366||width===320)await shot(skin+'-'+width);
        assert.ok(data.aligned&&data.overflow<=1&&data.moved);
        if(width===320||width===390||width===844||width===1440||height===320){
          await click('[data-action=toggle-panel]');
          await page.locator('.compose-panel').waitFor();await render();
          assert.equal(await page.locator('[data-action=toggle-panel]').getAttribute('aria-expanded'),'true');
          const pages=[['照片','拍摄','视频通话','位置','红包','语音转文字','转账','收藏'],['礼物','个人名片','文件','卡券','音乐']];
          const inactive=[['拍摄','视频通话','位置'],['礼物','文件','卡券','音乐']];
          const dots=page.locator('.panel-dots button');
          assert.equal(await dots.count(),2);
          for(const [index,labels] of pages.entries()){
            await page.locator('.compose-panel button').getByText(labels[0],{exact:true}).first().waitFor();
            await render();
            assert.equal(await dots.nth(index).getAttribute('aria-current'),'page');
            assert.ok(await dots.evaluateAll(items=>items.every(item=>{
              const r=item.getBoundingClientRect();
              return r.bottom<=innerHeight+1&&item.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
            })),JSON.stringify({kind,skin,width,height,index,problem:'pager clipped'}));
            const tools=await page.locator('.compose-panel button').evaluateAll(buttons=>buttons.map(b=>{
              const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
              const tile=b.querySelector('.panel-icon'),icon=tile.querySelector('.icon');
              return {label:b.textContent,x,y,hit:b.contains(document.elementFromPoint(x,y)),disabled:b.disabled,
                ink:getComputedStyle(icon).color,opacity:getComputedStyle(b).opacity,
                background:getComputedStyle(tile).background,caption:getComputedStyle(b.lastElementChild).color};
            }));
            assert.deepEqual(tools.map(t=>t.label),labels);
            assert.deepEqual(tools.filter(t=>t.disabled).map(t=>t.label),inactive[index]);
            assert.equal(new Set(tools.map(t=>t.x)).size,4);
            assert.equal(new Set(tools.map(t=>t.y)).size,2);
            assert.ok(tools.every(t=>t.disabled||t.hit),JSON.stringify({kind,skin,width,height,tools}));
            const active=tools.find(t=>!t.disabled);
            for(const t of tools.filter(t=>t.disabled)){
              assert.notEqual(t.ink,active.ink);
              assert.equal(t.ink,skin==='moon'?'rgb(128, 132, 121)':'rgb(185, 190, 197)');
              assert.equal(t.opacity,'1');
              assert.notEqual(t.caption,active.caption);
              assert.equal(t.caption,skin==='moon'?'rgb(128, 132, 121)':skin==='classic'?'rgb(138, 142, 148)':'rgb(59, 62, 67)');
              assert.equal(t.background,active.background);
            }
            const {x,y}=tools.find(t=>t.disabled);
            if(touch)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y);
            await render();
            assert.equal(await page.locator('#toast.visible, #overlay [role=dialog]:visible').count(),0);
            assert.equal(await dots.nth(index).getAttribute('aria-current'),'page');
            if(width===390&&!index){
              // A horizontal gesture can start on a disabled tile.
              await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x-70,y,{steps:6});await page.mouse.up();
            }else await dots.nth(1-index).click();
          }
          await page.locator('.compose-panel [data-action=upload-chat-image]').waitFor();
          await click('[data-action=toggle-panel]');
          await page.locator('.compose-panel').waitFor({state:'hidden'});await render();
          assert.equal(await page.locator('[data-action=toggle-panel]').getAttribute('aria-expanded'),'false');
        }
      }
      await page.locator('#compose-text').fill('下次再约');
      await click('[data-action=toggle-emoji]');await page.locator('.emoji-board').waitFor();await render();await shot(skin+'-emoji');
      await click('[data-action=toggle-emoji]');await page.locator('#compose-text').fill('');
      await click('#view [data-action=back]');await page.locator('#view[data-route=chats]').waitFor();
      await click('#view [data-action=new-menu]');await page.locator('#overlay .top-menu').waitFor();await render();await shot(skin+'-menu');
      const mask=await page.locator('#overlay .menu-dismiss').boundingBox(),shell=await page.locator('.phone-shell').boundingBox();
      assert.ok(mask.width<=shell.width+1&&mask.height<=shell.height+1);
      await page.mouse.click(mask.x+40,mask.y+mask.height*.6);await page.locator('#overlay .top-menu').waitFor({state:'hidden'});
    }
    assert.deepEqual(errors,[]);await ctx.close();console.log('PASS '+kind);
  }finally{await app.close()}
}
(async()=>{
 for(const kind of (process.argv.length>2?process.argv.slice(2):['pc','hybrid','android','ios'])){
  const browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  try{await run(browser,kind)}finally{await browser.close()}
 }
})().catch(e=>{console.error(e);process.exitCode=1});
