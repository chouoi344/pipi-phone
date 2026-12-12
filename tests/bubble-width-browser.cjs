// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Playwright with mobile emulation. Pass android or ios to select one engine.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs');
const S=require('../lib/state.cjs'),registry=require('../lib/engine/registry.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs');

const cases=[
  '一','你好，今天天气真不错。','来喝下午茶吗？今天有空可以一起散步呀。',
  'https://example.test/a.html?q=qP3344535900gHhh99003800000101000','1234567890'.repeat(8),
  '上面是数字，下面是中文。\n“缩进与折行。”','[微笑][微笑][微笑]','快到啦🌼❤️❤️','收到👌'
];
const sizes=[[320,640],[360,780],[390,844],[430,932]];
const userAgents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
};
function fixture(){
  const state=S.initial();
  for(const mod of registry.modules)if(mod.settings.some(field=>field.key==='enabled'))registry.apply(state,mod.id,{enabled:false});
  S.apply(state,'role.save',{name:'小夏',outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  const role=state.roles[0];
  const rows=cases.map((text,i)=>S.message(state,role,i%2?'user':'assistant',text));
  S.message(state,role,'user','再读一遍这个数字，别漏了最后两位。','text',{
    meta:{quote:{messageId:rows[4].id,sender:'assistant',type:'text',content:cases[4]}}
  });
  S.message(state,role,'assistant','第一段有数字 666 和中文。\n第二段有🌼和[微笑]。\n'.repeat(8)+'尾声');
  return state;
}

// Read visible line fragments, including inline links and images. Compare
// line breaks to the browser's natural wrapping in this same font and skin.
function measure(){
  const bubbles=[...document.querySelectorAll('#chat-messages .message-bubble, #chat-messages .message-quote')];
  const range=document.createRange();
  function inspect(el){
    const style=getComputedStyle(el),box=el.getBoundingClientRect(),lh=parseFloat(style.lineHeight);
    range.selectNodeContents(el);
    const rects=[...range.getClientRects()].filter(r=>r.width>.5&&r.height>.5);
    const left=Math.min(...rects.map(r=>r.left))-box.left-parseFloat(style.borderLeftWidth);
    const right=box.right-Math.max(...rects.map(r=>r.right))-parseFloat(style.borderRightWidth);
    const height=Math.max(...rects.map(r=>r.bottom))-Math.min(...rects.map(r=>r.top));
    const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT),starts=[];
    let nodeIndex=0,lastY;
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      let offset=0;
      for(const char of node.data){
        range.setStart(node,offset);offset+=char.length;range.setEnd(node,offset);
        const r=range.getBoundingClientRect(),y=r.top+r.height/2;
        if(r.width>0&&(lastY===undefined||Math.abs(y-lastY)>lh/2)){
          starts.push([nodeIndex,offset]);lastY=y;
        }
      }
      nodeIndex++;
    }
    return {left,right,delta:Math.abs(left-right),multiline:height>lh*1.35,starts,height:box.height,
      hanging:style.hangingPunctuation==='allow-end'&&right<left-4,
      overflow:el.scrollWidth-el.clientWidth,quote:el.classList.contains('message-quote')};
  }
  const adjusted=bubbles.map(inspect),widths=bubbles.map(el=>el.style.width);
  bubbles.forEach(el=>{el.style.width='';});
  const natural=bubbles.map(inspect);
  bubbles.forEach((el,i)=>{el.style.width=widths[i];});
  return adjusted.map(({starts,...item},i)=>({...item,
    // An outgoing bubble's tail extends beyond the box even at natural width.
    extraOverflow:item.overflow-natural[i].overflow,
    // WebKit may hang final Chinese punctuation into the right padding.
    // Only accept that when its extent matches the unadjusted layout.
    sameHanging:item.hanging&&natural[i].hanging&&Math.abs(item.right-natural[i].right)<.02,
    rewrapped:JSON.stringify(starts)!==JSON.stringify(natural[i].starts),
    grew:item.height>natural[i].height+.5
  }));
}

async function run(kind){
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'pipi-bubble-width-'));
  let app,browser;
  try{
    activation.seedInstallation(dir);
    const initial=fixture();
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,
      providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:userAgents[kind],
      serviceWorkers:'block',reducedMotion:'reduce'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(8000);
    await page.goto(origin);
    await page.locator('#dismiss-notice').click();
    await page.locator('[name=displayName]').fill('气泡验收');
    for(const field of ['password','confirmPassword'])await page.locator('[name='+field+']').fill('Chat-Bubble-Offline-2026');
    await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const status=await (await context.request.get(origin+'/api/status')).json();
    const skinData=await context.request.post(origin+'/api/appearance/waterdrop',{
      headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});
    assert.equal(skinData.status(),200);
    await page.evaluate(settings=>PipiSkins.configure(settings),await skinData.json());
    const failures=[];
    for(const skin of ['classic','waterdrop']){
      await page.evaluate(id=>PipiSkins.select(id),skin);
      await page.evaluate(id=>Pipi.showView('chat',id),initial.roles[0].id);
      await page.locator('#chat-messages[data-scroll-ready=true]').waitFor();
      await page.locator('#compose-text').fill('还没有发出去');
      await page.locator('#compose-text').evaluate(el=>window.getSelection().collapse(el.firstChild,3));
      for(const [width,height] of sizes){
        await page.setViewportSize({width,height});
        await page.waitForFunction(([width,skin])=>{
          const list=document.querySelector('#chat-messages');
          const all=[...document.querySelectorAll('#chat-messages .message-bubble')];
          return list?.clientWidth===width&&all.length&&all.every(el=>el.dataset.shrinkKey===width+'|'+skin);
        },[width,skin]);
        await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
        const metrics=await page.evaluate(measure),group=kind+' '+skin+' '+width;
        assert.equal(metrics.filter(m=>m.quote).length,1,group+' quote');
        const regular=metrics.filter(m=>!m.quote);
        assert.equal(regular.length,cases.length+2,group+' bubbles');
        const lines=regular.slice(0,cases.length).filter(m=>m.multiline);
        console.log(group,'multiline',lines.length,'spread',lines.map(m=>m.delta.toFixed(2)+(m.sameHanging?' (hanging)':'')).join(', '));
        metrics.forEach((m,i)=>{
          if(m.rewrapped||m.grew||m.extraOverflow>1||m.left<0||m.right<0||(!m.quote&&m.multiline&&!m.sameHanging&&!(m.delta<=4)))failures.push({group,i,...m});
        });
        assert.equal(await page.locator('#compose-text').innerText(),'还没有发出去');
        assert.equal(await page.locator('#compose-text').evaluate(el=>{
          const selection=window.getSelection();
          return el.contains(selection.anchorNode)?selection.anchorOffset:-1;
        }),3,group+' draft caret');
      }
      await page.evaluate(()=>Pipi.showView('chats'));
    }
    assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^pipi-bubble-width-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{for(const kind of process.argv.length>2?process.argv.slice(2):['android','ios'])await run(kind);})()
  .catch(error=>{console.error(error);process.exitCode=1;});
