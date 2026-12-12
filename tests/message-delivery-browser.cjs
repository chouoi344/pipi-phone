// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Check actual hit targets in the browser, with a temporary account and no model traffic.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');
const registry=require('../lib/engine/registry.cjs');

async function fixture(){
  const s=S.initial();
  for(const m of registry.modules)if(m.settings.some(x=>x.key==='enabled'))registry.apply(s,m.id,{enabled:false});
  S.apply(s,'role.save',{name:'小夏',outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  const role=s.roles[0],ids=[];
  const photo='data:image/png;base64,'+(await fs.readFile(path.join(__dirname,'../public/icons/pipi-192.png'))).toString('base64');
  const q=S.message(s,role,'assistant','周末如果天气好，一起去公园散步吗？');
  const quote={messageId:q.id,type:q.type,sender:q.sender,content:q.content};
  function failed(text,type='text',meta={}){
    const m=S.message(s,role,'user',text,type,{meta,status:'error',error:'测试发送中断'});
    ids.push(m.id);
  }
  failed('晚安');
  failed('很长的文字，窄屏也要能点。'.repeat(4));
  failed('可以呀','text',{quote});
  failed('看这张','text',{image:photo,width:192,height:192,quote});
  failed(photo,'image',{width:192,height:192});
  failed(photo,'image',{stickerId:'fixture-sticker'});
  failed('语音','voice',{durationMs:2300,transcript:'这是一条稍长的转写内容。',quote});
  return {s,ids};
}

async function measure(ids){
  const list=document.querySelector('#chat-messages');
  await document.fonts.ready;
  await Promise.allSettled([...list.querySelectorAll('img')].map(i=>i.decode()));
  const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  await frame();
  const results=[];
  for(const id of ids){
    const row=list.querySelector('[data-message="'+id+'"]');
    const badge=row.querySelector('[data-retry]'),target=row.querySelector('.message-bubble');
    // A viewport resize briefly re-pins a chat to its newest message.
    // Wait until this particular message is actually in view before hit testing.
    for(let attempt=0;attempt<12;attempt++){
      badge.scrollIntoView({block:'center',behavior:'instant'});await frame();
      const pos=badge.getBoundingClientRect(),outer=list.getBoundingClientRect();
      if(pos.top>=outer.top&&pos.bottom<=outer.bottom)break;
    }
    const a=badge.getBoundingClientRect(),b=target.getBoundingClientRect(),l=list.getBoundingClientRect();
    const cx=a.left+a.width/2,cy=a.top+a.height/2;
    const missed=[[-16,0],[16,0],[0,-16],[0,16],[0,0]].flatMap(([x,y])=>{
      const hit=document.elementFromPoint(cx+x,cy+y);
      return hit?.closest('button')===badge?[]:[{x:cx+x,y:cy+y,hit:hit?.className}];
    });
    const quote=row.querySelector('.message-quote'),image=row.querySelector('.image-bubble');
    results.push({
      id,dy:Math.abs(cy-b.top-b.height/2),gap:b.left-a.right,missed,w:a.width,h:a.height,
      offscreen:Math.max(l.left-a.left,b.right-l.right,list.scrollWidth-list.clientWidth),
      overlaps:(quote&&quote.getBoundingClientRect().top<b.bottom-0.5)||
        (image&&image!==target&&image.getBoundingClientRect().top<b.bottom-0.5)||false
    });
  }
  return results;
}

async function run(engine,kind){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-delivery-'));
  let browser,app;
  try{
    activation.seedInstallation(dir);
    const {s,ids}=await fixture();
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=await engine.launch({headless:true,...(kind==='chromium'?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{})});
    const c=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
    await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const page=await c.newPage(),errors=[],failures=[];
    page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin);await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('测试');
    for(const field of ['password','confirmPassword'])await page.locator('[name='+field+']').fill('Layout-check-local-2026');
    await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(async code=>PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})),activation.code);
    for(const skin of ['classic','waterdrop']){
      await page.evaluate(id=>PipiSkins.select(id),skin);
      await page.evaluate(id=>Pipi.showView('chat',id),s.roles[0].id);
      await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
      await page.locator('[data-message="'+ids.at(-1)+'"]').waitFor({state:'attached'});
      assert.equal(await page.locator('#chat-messages [data-retry]').count(),ids.length);
      assert.equal(await page.locator('#chat-messages .message-quote').count(),3);
      for(const [width,height] of [[320,640],[360,780],[390,844],[430,932]]){
        await page.setViewportSize({width,height});
        await page.waitForFunction(w=>document.querySelector('#chat-messages').clientWidth===w,width);
        const rows=await page.evaluate(measure,ids);
        for(const [i,row] of rows.entries()){
          if(row.dy>.5||Math.abs(row.gap)>.5||row.w<44||row.h<44||row.offscreen>.5||row.overlaps||row.missed.length){failures.push({skin,width,i,...row});console.error(kind,skin,width,i,JSON.stringify(row));}
        }
        console.log(kind,skin,width,rows.length,'targets, max Y error',Math.max(...rows.map(r=>r.dy)));
      }
      await page.evaluate(()=>Pipi.showView('chats'));
    }
    assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-delivery-[a-z0-9]{6}$/i);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
(async()=>{for(const [kind,engine] of Object.entries({chromium,webkit}))await run(engine,kind);})().catch(e=>{console.error(e);process.exitCode=1;});
