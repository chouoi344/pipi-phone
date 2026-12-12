'use strict';
// Run with Playwright on NODE_PATH and PIPI_BROWSER_EXECUTABLE pointing to Chrome.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const sharp=require('sharp');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {sampleState}=require('../scripts/sample-data.cjs');
const {createApp}=require('../server.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');

function luminance(rgb){
  const [r,g,b]=rgb.map(channel=>channel/255).map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
  return 0.2126*r+0.7152*g+0.0722*b;
}
async function wallpaper(tone){
  const pixels=Buffer.alloc(32*32*3,tone==='light'?255:0);
  if(tone==='busy')for(let y=0;y<32;y++)for(let x=0;x<32;x++){
    const i=(32*y+x)*3;
    pixels.set(((x>>2)^(y>>2))&1?[255,254,214]:[19,24,67],i);
  }
  const bytes=await sharp(pixels,{raw:{width:32,height:32,channels:3}}).png().toBuffer();
  return 'data:image/png;base64,'+bytes.toString('base64');
}

// The glass surfaces show wallpaper pixels. Sample the composited background
// behind each label, with only the glyphs made transparent.
async function measure(page,selector){
  const labels=await page.locator(selector).evaluateAll(nodes=>nodes.map(node=>{
    const style=getComputedStyle(node);
    let alpha=1;
    for(let p=node;p;p=p.parentElement)alpha*=Number(getComputedStyle(p).opacity);
    const range=document.createRange();range.selectNodeContents(node);
    const rects=Array.from(range.getClientRects(),r=>({x:r.left,y:r.top,right:r.right,bottom:r.bottom}));
    const unopened=node.parentElement.matches('.compose-panel button[data-unopened]:disabled');
    const record={text:node.textContent,rects,color:style.color,fill:style.webkitTextFillColor,alpha,unopened};
    node.style.setProperty('color','transparent','important');
    node.style.setProperty('-webkit-text-fill-color','transparent','important');
    node.style.setProperty('text-shadow','none','important');
    return record;
  }));
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
  const screenshot=await page.screenshot();
  assert.ok(await page.locator(selector).evaluateAll(nodes=>nodes.every(node=>getComputedStyle(node).color==='rgba(0, 0, 0, 0)')),'page changed during measurement');
  await page.locator(selector).evaluateAll(nodes=>nodes.forEach(node=>{
    for(const prop of ['color','-webkit-text-fill-color','text-shadow'])node.style.removeProperty(prop);
  }));
  const {data,info}=await sharp(screenshot).removeAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(info.width,page.viewportSize().width);
  return labels.map(({text,color,fill,alpha,rects,unopened})=>{
    assert.equal(alpha,1,text);
    assert.equal(fill,color,text);
    const rgb=color.match(/[\d.]+/g).map(Number);
    assert.equal(rgb.length,3,text);
    const light=luminance(rgb),ratios=[];
    for(const rect of rects)for(let y=Math.ceil(rect.y);y<Math.floor(rect.bottom);y++)
      for(let x=Math.ceil(rect.x);x<Math.floor(rect.right);x++){
        assert.ok(x>=0&&y>=0&&x<info.width&&y<info.height,text+' outside viewport');
        const offset=3*(y*info.width+x);
        const bg=luminance([data[offset],data[offset+1],data[offset+2]]);
        ratios.push((Math.max(light,bg)+0.05)/(Math.min(light,bg)+0.05));
      }
    assert.ok(ratios.length>0,text);
    ratios.sort((a,b)=>a-b);
    return {text,color,unopened,min:ratios[0],mid:ratios[Math.floor(ratios.length/2)]};
  });
}

async function run(kind){
  const initial=sampleState(),roles=[['default',initial.roles[0].id]];
  for(const tone of ['light','dark','busy']){
    const id=require('node:crypto').randomUUID();
    initial.roles.push({...initial.roles[0],id,name:tone,wechatId:tone,chatBackground:await wallpaper(tone)});
    roles.push([tone,id]);
  }
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-labels-'));
  let app,browser;
  try{
    activation.seedInstallation(dir);
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,
      isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7000);
    await page.goto(origin);
    await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('标签验收');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Label-Only-Test-2026');
    await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const activationResult=await context.request.post(origin+'/api/appearance/waterdrop',{
      headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(activationResult.status(),200);
    await page.evaluate(settings=>PipiSkins.configure(settings),await activationResult.json());
    const results=[];
    for(const skin of ['classic','waterdrop'])for(const width of [320,390]){
      await page.setViewportSize({width,height:width===320?640:844});
      await page.evaluate(id=>PipiSkins.select(id),skin);
      const check=async(tag,selector)=>{
        await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        if(process.env.PIPI_LABELS_SHOTS&&['default-1','ledger'].includes(tag)){
          const target=tag==='ledger'?'#view .ledger-page':'#view .composer-extras';
          await page.locator(target).screenshot({path:path.join(process.env.PIPI_LABELS_SHOTS,[kind,skin,width,tag].join('-')+'.png')});
        }
        const rows=await measure(page,selector);
        const active=rows.filter(row=>!row.unopened),disabled=rows.filter(row=>row.unopened);
        assert.equal(new Set(active.map(row=>row.color)).size,1,tag);
        if(disabled.length){
          assert.equal(new Set(disabled.map(row=>row.color)).size,1,tag);
          assert.notEqual(disabled[0].color,active[0].color,tag);
          assert.equal(disabled[0].color,skin==='classic'?'rgb(138, 142, 148)':'rgb(59, 62, 67)',tag);
        }
        const min=Math.min(...rows.map(r=>r.min));
        console.log(kind,skin,width,tag,rows[0].color,'min',min.toFixed(2),'medians',rows.map(r=>r.mid.toFixed(2)).join(' '));
        results.push(...rows.map(row=>({...row,skin,width,tag})));
      };
      for(const [tone,id] of roles){
        await page.evaluate(id=>Pipi.showView('chat',id),id);
        await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
        if(skin==='waterdrop'&&tone!=='default')await page.locator('#view[data-wallpaper-tone='+tone+']').waitFor();
        if(skin==='waterdrop'){
          const field=page.locator('#view #compose-text');
          await field.fill('周末见');
          await page.locator('#view .classic-chat-send.has-draft').waitFor();
          await check(tone+'-draft','#view #compose-text');
          await check(tone+'-send','#view .classic-chat-send.has-draft');
          await field.fill('');
        }
        await page.locator('#view [data-action=toggle-panel]').click();
        for(const part of [1,2]){
          if(part===2)await page.locator('#view [data-action=more-next]').click();
          await page.locator(part===1?'#view [data-action=chat-redpacket]':'#view [data-action=coming-contact-card]').waitFor();
          const buttons=await page.locator('#view .compose-panel button').evaluateAll(nodes=>nodes.map(btn=>({
            text:btn.textContent,disabled:btn.disabled,unopened:btn.hasAttribute('data-unopened'),icon:getComputedStyle(btn.querySelector('.panel-icon .icon')).color,
            background:getComputedStyle(btn.querySelector('.panel-icon')).background
          })));
          assert.deepEqual(buttons.map(b=>b.text),part===1?['照片','拍摄','视频通话','位置','红包','语音转文字','转账','收藏']:['礼物','个人名片','文件','卡券','音乐']);
          assert.equal(buttons.filter(b=>b.disabled).length,part===1?3:4);
          for(const b of buttons){
            assert.equal(b.disabled,b.unopened,b.text);
            assert.equal(b.disabled,b.icon==='rgb(185, 190, 197)',b.text);
            assert.equal(b.background,buttons[0].background,b.text);
          }
          await check(tone+'-'+part,'#view .compose-panel button > span:last-child');
        }
        await page.evaluate(()=>Pipi.showView('chats'));
      }
      await page.evaluate(()=>Pipi.showView('ledger'));
      const selector='#view .ledger-page > .feature-bottom-note';
      await page.locator(selector).scrollIntoViewIfNeeded();
      await check('ledger',selector);
      assert.deepEqual(errors,[]);
    }
    assert.deepEqual(results.filter(r=>!r.unopened&&r.min<4.5),[],'active labels must clear 4.5:1 on their actual background');
    assert.deepEqual(results.filter(r=>r.unopened&&r.min<3),[],'disabled tool labels must remain readable against the wallpaper');
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-labels-[A-Za-z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{for(const kind of process.argv.length>2?process.argv.slice(2):['android','ios'])await run(kind);})()
  .catch(e=>{console.error(e);process.exitCode=1;});
