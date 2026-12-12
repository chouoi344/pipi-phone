// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Local app and synthetic data. Exercise both visual-only and layout viewport resizes.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const output=path.resolve(process.env.PIPI_MOMENT_SHOTS||path.join(__dirname,'../test-results/moment-keyboard'));
const longDraft='第一行\n第二行\n第三行\n第四行\n最后一行，保留这段草稿。';
const results=[];

function fixture(){
  const state=S.initial(),now=Date.now();
  for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(state,mod.id,{enabled:false});
  S.apply(state,'role.save',{name:'小禾',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const authorId=state.roles[0].id;
  state.moments=Array.from({length:8},(_,i)=>({
    id:'post-'+i,authorId:i===6?'me':authorId,content:'动态 '+i+'，用来核对评论框和原动态之间的距离。',
    createdAt:now-i*1000,visibility:'all',images:[],likes:[],mentions:[],
    comments:i===6?Array.from({length:15},(_,j)=>({
      id:'reply-'+j,authorId,createdAt:now+j,
      content:j===7?'这条留言比屏幕高。\n'.repeat(25):'第 '+(j+1)+' 条留言，记得带上雨伞。'
    })):[]
  }));
  return state;
}

async function run(browser,kind,skin,width){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-comment-'));
  activation.seedInstallation(dataDir);
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:fixture,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
  const height=width===320?640:844,compact=width===320?300:360,visual=width===320?350:460;
  const userAgent=kind==='webkit'?'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1':'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/129.0.0.0 Mobile Safari/537.36';
  const id=[kind,skin,width].join('-'),errors=[];
  let context,p;
  try{
    const {port}=await app.listen();
    // A service worker can bypass the request gate used to simulate the late receipt.
    context=await browser.newContext({viewport:{width,height},screen:{width,height},userAgent,isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
    p=await context.newPage();p.setDefaultTimeout(6000);
    p.on('pageerror',error=>errors.push(error.message));
    const input=p.locator('.moment-comment-bar textarea');
    const frames=()=>p.evaluate(()=>new Promise(resolve=>{
      let n=6;function tick(){if(--n)requestAnimationFrame(tick);else resolve();}requestAnimationFrame(tick);
    }));
    const setVisual=async h=>{
      await p.evaluate(h=>{
        const v=window.visualViewport;
        if(h)Object.defineProperty(v,'height',{configurable:true,value:h});else delete v.height;
        v.dispatchEvent(new Event('resize'));
      },h);
      await frames();
    };
    const checkMore=async card=>{
      const trigger=card.locator('.moment-actions summary');
      const visual=await trigger.evaluate(node=>{
        const rect=node.getBoundingClientRect(),face=getComputedStyle(node,'::before');
        return {size:[rect.width,rect.height],fill:face.backgroundImage,edge:face.boxShadow};
      });
      assert.ok(visual.size.every(v=>v>=44),id+' more button hit area');
      if(skin==='waterdrop'){
        assert.match(visual.fill,/linear-gradient/);
        assert.notEqual(visual.edge,'none');
      }else assert.equal(visual.fill,'none');
      return visual;
    };
    const openComment=async card=>{
      const summary=card.locator('.moment-actions summary');
      await summary.evaluate(el=>el.scrollIntoView({block:'center'}));await frames();
      await summary.click();await card.locator('.moment-action-menu [data-comment]').click();
      await input.waitFor();
    };
    const check=async (name,target,draft,expectedHeight)=>{
      await frames();
      const row=await target.evaluate(el=>{
        const bar=document.querySelector('.moment-comment-bar'),field=bar.querySelector('textarea'),send=bar.querySelector('button');
        const rect=el.getBoundingClientRect(),b=bar.getBoundingClientRect(),s=send.getBoundingClientRect();
        const area=el.closest('.content,.modal-body');
        const top=Math.max(area.getBoundingClientRect().top,area.parentElement.querySelector('.moments-topbar')?.getBoundingClientRect().bottom||0);
        return {top:rect.top,bottom:rect.bottom,visibleTop:top,barTop:b.top,barBottom:b.bottom,gap:b.top-rect.bottom,
          draft:field.value,keyboard:document.documentElement.dataset.pipiSoftKeyboard==='true',
          blocked:document.querySelector('#portrait-notice').hasAttribute('open'),
          canSend:!send.disabled&&send.contains(document.elementFromPoint(s.x+s.width/2,s.y+s.height/2))};
      });
      const ok=row.gap>=10&&row.top>=row.visibleTop-1&&Math.abs(row.barBottom-expectedHeight)<=1&&
        row.keyboard===(expectedHeight<height)&&row.draft===draft&&!row.blocked&&row.canSend;
      results.push({id,name,...row,ok});
      console.log(ok?'PASS':'FAIL',id,name,JSON.stringify(row));
      await p.screenshot({path:path.join(output,id+'-'+name+'.png')});
    };
    await p.goto('http://127.0.0.1:'+port);
    await p.locator('#dismiss-notice').click();
    await p.locator('[name=displayName]').fill('评论验收');
    for(const field of ['password','confirmPassword'])await p.locator('[name='+field+']').fill('Moment-local-sample-2026');
    await p.locator('#auth-form [type=submit]').click();await p.locator('[data-open-chat]').first().waitFor();
    await p.evaluate(async({skin,code})=>{
      PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);
      Pipi.showView('moments');
    },{skin,code:activation.code});
    const middle=p.locator('#view [data-moment-id="post-2"]'),last=p.locator('#view [data-moment-id="post-7"]');
    const feedMore=await checkMore(middle);
    await openComment(middle);
    const send=p.locator('.moment-comment-bar button');
    assert.ok(await send.isDisabled());
    await input.fill('正在评论第三条动态');
    assert.ok(await send.isEnabled());
    if(skin==='waterdrop')assert.match(await send.evaluate(el=>getComputedStyle(el).backgroundImage),/linear-gradient/);
    // Simulate the shell committing its new size after the viewport event, with no second resize.
    const shell=p.locator('.phone-shell');
    await shell.evaluate(el=>el.style.setProperty('height',el.offsetHeight+'px','important'));
    await setVisual(visual);
    await shell.evaluate(el=>el.style.removeProperty('height'));
    await check('late-resize',middle,'正在评论第三条动态',visual);
    await setVisual(null);await input.press('Escape');
    await openComment(last);await input.fill(longDraft);
    await setVisual(visual);await check('last',last,longDraft,visual);
    await setVisual(null);await check('dismiss',last,longDraft,height);
    await input.press('Escape');await openComment(last);
    assert.equal(await input.inputValue(),longDraft);
    // The layout and visual viewport now shrink together, even below the portrait width.
    await p.setViewportSize({width,height:compact});
    // At 320 × 300 a whole card is taller than the space between the header and editor.
    await check('reopen',width===320?last.locator('.moment-actions summary'):last,longDraft,compact);
    await p.setViewportSize({width,height});await frames();
    await input.press('Escape');await p.evaluate(()=>Pipi.showView('moments',{roleId:'me'}));
    await p.locator('[data-album-moment="post-6"]').click();
    const detail=p.locator('#overlay .moment-detail'),reply=j=>detail.locator('[data-reply-to="reply-'+j+'"]');
    assert.deepEqual(await checkMore(detail),feedMore,id+' feed and detail controls');
    const more=detail.locator('.moment-actions summary');
    await more.tap({position:{x:6,y:22}});
    await detail.locator('.moment-actions[open] .moment-action-menu').waitFor();
    await frames();
    if(skin==='waterdrop')assert.notEqual(await more.evaluate(el=>getComputedStyle(el,'::before').boxShadow),feedMore.edge);
    await more.tap();
    await detail.locator('.moment-action-menu').waitFor({state:'hidden'});
    const checkAlignment=async()=>{
      const layout=await detail.evaluate(el=>{
        const box=selector=>el.querySelector(selector).getBoundingClientRect();
        const avatar=box('.moment-card > .avatar'),body=box('.moment-main'),reactions=box('.moment-reactions');
        const name=box('.moment-comment > strong'),button=box('.moment-comment');
        return {nameOffset:name.left-avatar.left,left:avatar.left-reactions.left,right:reactions.right-body.right,
          height:button.height,overflow:el.scrollWidth-el.clientWidth};
      });
      assert.ok(Math.abs(layout.nameOffset)<=1&&Math.abs(layout.left-layout.right)<=1&&
        layout.height>=44&&layout.overflow<=1,id+' detail comment alignment '+JSON.stringify(layout));
    };
    if(skin==='waterdrop')await checkAlignment();
    for(const j of [0,14]){
      // Tap under the avatar, outside the original post's text column.
      if(skin==='waterdrop'&&j===0)await reply(j).tap({position:{x:16,y:22}});
      else await reply(j).click();
      assert.equal(await input.getAttribute('aria-label'),'回复小禾');
      assert.equal(await p.locator('.moment-reply-target .moment-comment-name').textContent(),'小禾');
      assert.equal(await p.locator('.moment-reply-target > span').textContent(),'第 '+(j+1)+' 条留言，记得带上雨伞。');
      assert.equal(await input.inputValue(),'');
      await input.fill(longDraft);await setVisual(visual);
      await check('detail-reply-'+j,reply(j),longDraft,visual);
      await setVisual(null);await input.press('Escape');
    }
    await reply(7).click();await setVisual(visual);
    await reply(7).evaluate(el=>el.scrollIntoView({block:'center'}));await frames();
    const scrolls=[await detail.evaluate(el=>el.closest('.modal-body').scrollTop)];
    for(const text of ['一','一二','一二三']){
      await input.fill(text);await frames();
      scrolls.push(await detail.evaluate(el=>el.closest('.modal-body').scrollTop));
    }
    console.log('Oversized reply',id,scrolls);
    assert.ok(Math.max(...scrolls)-Math.min(...scrolls)<=1,'typing moved a tall reply: '+scrolls);
    await setVisual(null);await input.press('Escape');
    await reply(0).click();assert.equal(await input.inputValue(),longDraft);
    await input.fill('回复第一条留言');await setVisual(visual);
    // A previous response can replace the thread while the next reply is being written.
    let release,held=false;
    const gate=new Promise(resolve=>{release=resolve;});
    await p.route('**/api/action',async route=>{
      if(route.request().postDataJSON().type==='moment.comment'){held=true;await gate;}
      await route.continue();
    });
    try{
      const pending=p.waitForRequest(req=>req.url().endsWith('/api/action')&&req.postDataJSON()?.type==='moment.comment');
      await p.locator('.moment-comment-bar button').click();await pending;
      await input.press('Escape');await setVisual(null);
      await reply(1).click();await input.fill('下一条回复');
      assert.ok(held,'the earlier reply must still be in flight when the recipient changes');
    }finally{release();}
    await detail.locator('.moment-comment').filter({hasText:'回复第一条留言'}).waitFor();
    assert.equal(await detail.locator('.moment-comment').count(),16);
    if(skin==='waterdrop')await checkAlignment();
    assert.equal(await p.evaluate(()=>Pipi.getState().moments.find(m=>m.id==='post-6').comments.at(-1).replyTo),'reply-0');
    await setVisual(visual);await check('late-receipt',reply(1),'下一条回复',visual);
    assert.equal(await p.locator('.moment-reply-target > span').textContent(),'第 2 条留言，记得带上雨伞。');
    await input.press('Escape');await setVisual(null);
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.replyTo),'reply-1');
    await reply(0).click();assert.equal(await input.inputValue(),'');
    assert.deepEqual(errors,[]);
  }catch(error){
    if(p)await p.screenshot({path:path.join(output,id+'-error.png')}).catch(()=>{});
    throw error;
  }finally{
    await context?.close();await app.close();
    assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));
    assert.match(path.basename(dataDir),/^pipi-comment-[a-z0-9]{6}$/i);
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
    await fs.writeFile(path.join(output,'results.json'),JSON.stringify(results,null,2));
  }
}

(async()=>{
  await fs.mkdir(output,{recursive:true});
  for(const [kind,engine] of Object.entries({chromium,webkit})){
    const browser=await engine.launch({headless:true,...(kind==='chromium'?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{})});
    try{
      for(const width of [390,320])for(const skin of ['classic','waterdrop','moon'])await run(browser,kind,skin,width);
    }finally{await browser.close();}
  }
  assert.deepEqual(results.filter(row=>!row.ok).map(row=>row.id+' '+row.name),[]);
})().catch(error=>{console.error(error);process.exitCode=1;});
