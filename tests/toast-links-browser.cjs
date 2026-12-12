// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Run with Playwright on NODE_PATH. Set PIPI_BROWSER_EXECUTABLE for desktop Chrome.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const sharp=require('sharp');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const state=require('../lib/state.cjs');
const ticks=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));

// Use the background pixels behind each line, including translucent backgrounds.
// Hiding only the glyphs keeps the bubble's line breaks and backdrop filters intact.
async function measureLinks(page,scores,tone){
  const links=page.locator('#chat-messages .message-link');
  const boxes=await links.evaluateAll(nodes=>nodes.map(el=>{
    const css=getComputedStyle(el),bounds=el.closest('.message-bubble').getBoundingClientRect();
    const lines=[...el.getClientRects()].map(r=>[r.left,r.top,r.right,r.bottom]);
    return {color:css.color,underline:css.textDecorationLine,mine:!!el.closest('.mine'),lines,
      overflows:lines.some(([left,,right])=>left<bounds.left-1||right>bounds.right+1)};
  }));
  assert.equal(boxes.length,2);
  const mine=boxes.find(box=>box.mine);
  assert.ok(mine.lines.length>1,'long URL must wrap');
  for(const box of boxes){
    assert.ok(!box.overflows);
    assert.match(box.underline,/underline/);
  }
  await links.evaluateAll(nodes=>nodes.forEach(node=>node.style.visibility='hidden'));
  await ticks(page);
  const bytes=await page.screenshot({scale:'css'});
  assert.ok(await links.evaluateAll(nodes=>nodes.length===2&&nodes.every(node=>getComputedStyle(node).visibility==='hidden')));
  await links.evaluateAll(nodes=>nodes.forEach(node=>node.style.removeProperty('visibility')));
  const {data,info}=await sharp(bytes).removeAlpha().raw().toBuffer({resolveWithObject:true});
  for(const box of boxes){
    let min=Infinity;
    for(const [left,top,right,bottom] of box.lines){
      assert.ok(top>=0&&bottom<=info.height&&left>=0&&right<=info.width);
      for(let y=Math.ceil(top);y<Math.floor(bottom);y++)for(let x=Math.ceil(left);x<Math.floor(right);x++){
        const p=(y*info.width+x)*3;
        min=Math.min(min,ratio(box.color,data.subarray(p,p+3)));
      }
    }
    assert.ok(Number.isFinite(min));
    scores[tone+(box.mine?'Sent':'Received')]=min;
  }
}
const rgba=value=>value.match(/[\d.]+/g).map(Number);
const blend=([r,g,b,a=1],base)=>[r,g,b].map((v,i)=>v*a+base[i]*(1-a));
const luminance=rgb=>Array.from(rgb,v=>v/255).reduce((sum,v,i)=>sum+[.2126,.7152,.0722][i]*(v<=.04045?v/12.92:((v+.055)/1.055)**2.4),0);
function ratio(text,base){
  const a=luminance(blend(rgba(text),base)),b=luminance(base);
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
}
async function check(page,skin,width,roles){
  const scores={};
  await page.setViewportSize({width,height:width===320?640:844});
  await page.evaluate(skin=>PipiSkins.select(skin),skin);
  const shot=async name=>{
    if(process.env.PIPI_CONTRAST_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_CONTRAST_SHOTS,skin+'-'+width+'-'+name+'.png')});
  };
  for(const [tone,id] of roles){
    await page.evaluate(id=>Pipi.showView('chat',id),id);
    await page.locator('#chat-messages[data-scroll-ready=true] .mine .message-link').waitFor();
    if(skin==='waterdrop'&&tone!=='default')await page.locator('#view[data-wallpaper-tone='+tone+']').waitFor();
    await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(320);
    await shot(tone==='default'?'links':tone);
    await measureLinks(page,scores,tone);
  }
  assert.equal(await page.locator('#chat-messages .message-quote').count(),1);
  assert.equal(await page.locator('#chat-messages .message-quote .message-link').count(),0);
  const bubble=page.locator('#chat-messages .mine .message-bubble');
  await bubble.dispatchEvent('contextmenu');
  await page.locator('.bubble-menu button').filter({hasText:'多选'}).click();
  await page.locator('#view [aria-label="取消多选"]').waitFor();
  assert.equal(await page.locator('#chat-messages .message-link').count(),0);
  await page.locator('#view [aria-label="取消多选"]').click();
  await page.locator('#chat-messages .mine .message-link').waitFor();
  const toast=page.locator('#toast.visible');
  async function checkToast(name){
    await toast.waitFor();await ticks(page);
    const style=await toast.evaluate(el=>{
      const css=getComputedStyle(el);return {bg:css.backgroundColor,fg:css.color,opacity:Number(css.opacity)};
    });
    assert.equal(style.opacity,1);
    // Both themes use a dark surface. A white backdrop is its lightest possible result.
    scores[name]=ratio(style.fg,blend(rgba(style.bg),[255,255,255]));
  }
  for(const kind of ['normal','subtle','success','error']){
    await page.evaluate(kind=>Pipi.toast('操作提示',kind==='subtle',kind),kind);
    await checkToast(kind);
  }
  await toast.click();
  await page.locator('#view [data-action=toggle-panel]').click();
  await page.locator('#view [data-action=chat-redpacket]').click();
  await page.locator('#redpacket-cover').click();
  await checkToast('cover');
  assert.match(await toast.textContent(),/红包封面/);await shot('cover');await toast.click();
  await page.evaluate(()=>Pipi.showView('chats'));
  await page.locator('#view[data-route=chats]').waitFor();
  console.log(skin,width,Object.fromEntries(Object.entries(scores).map(([key,n])=>[key,n.toFixed(2)])));
  return Object.entries(scores).filter(([,n])=>n<4.5).map(([key,n])=>[skin,width,key,n]);
}
async function run(engine){
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-toast-link-'));
  let app,browser;
  try{
    const initial=sampleState(),roles=[];initial.messages=[];
    for(const tone of ['light','dark','busy','default']){
      let role=initial.roles[0];
      if(tone!=='default'){
        const raw=Buffer.alloc(32*32,tone==='light'?255:0);
        if(tone==='busy')for(let i=0;i<raw.length;i++)raw[i]=((i>>2)^(i>>7))&1?255:0;
        const png=await sharp(raw,{raw:{width:32,height:32,channels:1}}).png().toBuffer();
        role={...role,id:state.id(),name:tone,wechatId:tone,chatBackground:'data:image/png;base64,'+png.toString('base64')};
        initial.roles.push(role);
      }
      roles.push([tone,role.id]);
      const msg=state.message(initial,role,'assistant','你说的是 https://example.org 吗？');
      state.message(initial,role,'user','看这篇 https://example.org/articles/a-very-long-web-address-to-test-wrapping-on-narrow-screens','text',
        {meta:{quote:{messageId:msg.id,sender:msg.sender,type:msg.type,content:msg.content}}});
    }
    activation.seedInstallation(dir);
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=engine==='webkit'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[],failures=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(6500);
    await page.goto(origin);await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('颜色验收');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Contrast-Local-Only-2026');
    await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const result=await context.request.post(origin+'/api/appearance/waterdrop',{
      headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(result.status(),200);await page.evaluate(settings=>PipiSkins.configure(settings),await result.json());
    for(const skin of ['classic','waterdrop'])for(const width of [320,390])failures.push(...await check(page,skin,width,roles));
    assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);console.log('PASS',engine);
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-toast-link-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{for(const kind of process.argv.length>2?process.argv.slice(2):['chromium','webkit'])await run(kind);})()
  .catch(e=>{console.error(e);process.exitCode=1;});
