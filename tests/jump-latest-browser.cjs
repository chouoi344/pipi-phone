// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Run with Playwright on NODE_PATH and PIPI_BROWSER_EXECUTABLE set to Chrome.
// Optionally set PIPI_JUMP_SHOTS to an output directory for phone screenshots.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),{sampleState}=require('../scripts/sample-data.cjs');
const activation=require('./fixtures/skin-activation.cjs');

const shots=process.env.PIPI_JUMP_SHOTS;
const agents={
  android:'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
  ios:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
};
const render=page=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
async function inspect(button){
  return button.evaluate(el=>{
    const box=el.getBoundingClientRect(),footer=document.querySelector('#view .chat-composer').getBoundingClientRect();
    const overlap=rect=>rect.top<box.bottom&&rect.bottom>box.top&&rect.left<box.right&&rect.right>box.left;
    const range=document.createRange();
    let touched=0,blocked=0;
    for(const node of document.querySelectorAll('#chat-messages .message-bubble')){
      const b=node.getBoundingClientRect();
      if(b.bottom<=box.top||b.top>=box.bottom)continue;
      range.selectNodeContents(node);
      for(const line of range.getClientRects()){
        if(line.bottom<=box.top||line.top>=box.bottom)continue;
        touched++;
        if(overlap(line))blocked++;
      }
    }
    const count=getComputedStyle(el,'::after').content;
    return {width:box.width,height:box.height,inside:box.right<=innerWidth&&box.bottom<=footer.top,blocked,touched,
      count,label:el.getAttribute('aria-label'),background:getComputedStyle(el).backgroundColor,
      hit:el.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))};
  });
}
async function verify(page,roleId,skin,width,kind){
  await page.setViewportSize({width,height:width===320?640:844});
  await page.evaluate(s=>PipiSkins.select(s),skin);
  await page.evaluate(id=>Pipi.showView('chat',id),roleId);
  const list=page.locator('#chat-messages[data-scroll-ready=true]'),button=page.locator('#view .chat-new-messages');
  const take=async stage=>{
    if(shots&&kind==='android'&&width===320){
      await fs.mkdir(shots,{recursive:true});
      await page.screenshot({path:path.join(shots,skin+'-'+stage+'.png')});
    }
  };
  await list.waitFor();
  await page.locator('#compose-text').fill('刚才写到这里');
  await page.locator('#compose-text').blur();
  // Let WebKit finish restoring focus and the viewport before scrolling up.
  if(kind==='ios')await page.waitForTimeout(550);
  await render(page);
  await list.evaluate(el=>el.scrollTop=el.scrollHeight);
  await button.waitFor({state:'hidden'});
  let lines=0;
  for(const offset of [580,612,733,817,930,1004,1100,1250]){
    await list.evaluate((el,n)=>el.scrollTop=el.scrollHeight-el.clientHeight-n,offset);
    await button.waitFor({state:'visible'});await render(page);
    const info=await inspect(button);
    lines+=info.touched;
    if(offset===580)await take('history');
    assert.equal(info.blocked,0,JSON.stringify(info));
    if(skin==='moon')assert.equal(info.background,'rgba(250, 249, 242, 0.92)',JSON.stringify(info));
    else assert.match(info.background,/^rgb\(/,JSON.stringify(info));
    assert.ok(info.width===44&&info.height===44&&info.hit&&info.inside,JSON.stringify(info));
  }
  assert.ok(lines>3,'fixture must exercise text lines under the original control');
  assert.equal(await button.innerText(),'↓ 回到最新消息');
  const simulate=async n=>{
    await page.evaluate(({id,n})=>{
      const next=structuredClone(Pipi.getState());next.revision++;
      for(let i=0;i<n;i++)next.messages.push({id:crypto.randomUUID(),roleId:id,sender:'assistant',type:'text',status:'sent',content:'你在看哪一页？',createdAt:Date.now()+i});
      Pipi.receiveState(next);
    },{id:roleId,n});
    await render(page);
  };
  await simulate(2);
  await page.waitForFunction(()=>document.querySelector('#view .chat-new-messages').textContent==='↓ 2 条新消息');
  await take('unread');
  let info=await inspect(button);
  assert.match(info.label,/回到最新消息.*2 条新消息/);
  assert.equal(info.count,'"2"');assert.equal(info.blocked,0);
  await page.locator('#view [data-action=toggle-emoji]').tap();
  await page.locator('#view .emoji-board').waitFor();await render(page);
  await take('emoji');
  info=await inspect(button);
  assert.ok(info.hit&&info.inside&&!info.blocked,JSON.stringify(info));
  if(skin==='waterdrop'&&width===390){
    await simulate(98);
    await page.waitForFunction(()=>document.querySelector('#view .chat-new-messages').textContent==='↓ 100 条新消息');
    info=await inspect(button);
    assert.equal(info.count,'"99+"');
    assert.match(info.label,/回到最新消息.*100 条新消息/);
  }
  await list.evaluate(el=>el.scrollTop=el.scrollHeight-el.clientHeight-200);await render(page);
  assert.ok(await button.isVisible(),'an unread count must not disappear while the user is still reading history');
  await button.tap();await button.waitFor({state:'hidden'});
  assert.ok(await list.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<2));
  assert.equal(await button.getAttribute('data-count'),null);
  assert.equal(await page.locator('#compose-text').innerText(),'刚才写到这里');
  await page.evaluate(()=>Pipi.showView('chats'));await page.locator('#view[data-route=chats]').waitFor();
  console.log('PASS',kind,skin,width,{lines});
}
async function run(kind){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-jump-review-'));
  let app,browser;
  try{
    const initial=sampleState(),role=initial.roles[0];role.name='阿宁';role.remark='';initial.messages=[];
    const texts=[
      '我找到一张以前夹在书里的车票。上面印着从厦门到福州，日期是四月二十七。你还记得那天吗？',
      '记得呀。明明说好只逛一小会儿，结果在书店一待就是一下午。',
      '我还留了当时的书单，等下发给你。链接在这里 https://example.test/books/spring/0427/old-bookshop',
      '你说的那册我查到了，书号是 978755001960097875500196009787550019600。'
    ];
    for(let i=0;i<52;i++)S.message(initial,role,i%2?'user':'assistant',texts[i%texts.length]);
    activation.seedInstallation(dir);
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=kind==='ios'?await webkit.launch():await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    const context=await browser.newContext({userAgent:agents[kind],viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(7000);
    await page.goto(origin);
    await page.locator('#dismiss-notice').click();await page.locator('[name=displayName]').fill('返回最新验收');
    for(const name of ['password','confirmPassword'])await page.locator('[name='+name+']').fill('Jump-Latest-Only-2026');
    await page.locator('#auth-form [type=submit]').click();await page.locator('#view[data-route=chats]').waitFor();
    const session=await (await context.request.get(origin+'/api/status')).json();
    const skinData=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});
    assert.equal(skinData.status(),200);await page.evaluate(settings=>PipiSkins.configure(settings),await skinData.json());
    for(const skin of ['classic','waterdrop','moon'])for(const width of [320,390]){
      await verify(page,role.id,skin,width,kind);
      assert.deepEqual(errors,[]);
    }
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-jump-review-[a-zA-Z0-9]{6}$/);
    await fs.rm(dir,{recursive:true,maxRetries:3});
  }
}
(async()=>{for(const kind of process.argv.length>2?process.argv.slice(2):Object.keys(agents))await run(kind);})()
  .catch(e=>{console.error(e);process.exitCode=1;});
