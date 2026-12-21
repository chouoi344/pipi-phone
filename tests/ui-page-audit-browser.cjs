// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Broad layout guard. Actual sending, scrolling, dialogs and badge alignment
// are tested by separate flows in the same UI suite.
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const engine=process.env.PIPI_TEST_ENGINE||'chromium';
const driver=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright')[engine];
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const registry=require('../lib/engine/registry.cjs');
const {capture}=require('./fixtures/skin-controls.cjs');

function fixture(){
  const s=S.initial();
  for(const m of registry.modules)if(m.settings.some(x=>x.key==='enabled'))registry.apply(s,m.id,{enabled:false});
  for(const name of ['小夏','留白','比较长的聊天对象名字一二三四五六七八九十']){
    S.apply(s,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  }
  const r=s.roles[0];r.starred=true;r.tags=['读书'];
  S.apply(s,'rolePersona.save',{name:'样例设定',prompt:'雨天喜欢读书。'});
  const examples=['一','下午好','今晚有空一起去散步吗？','https://example.test/'+('a'.repeat(65)),
    '1234567890'.repeat(8),'上面是数字，下面是中文。\n“缩进与折行。”','[微笑][微笑][微笑]','快到啦🌼❤️❤️','收到👌'];
  for(const [i,text] of examples.entries())S.message(s,r,i%2?'user':'assistant',text,'text',{createdAt:Date.now()-500000+20000*i});
  s.wallet.balanceCents=123456;
  for(const type of ['redpacket','transfer']){
    const id='sample-'+type;
    s.wallet.transactions.push({id,roleId:r.id,type,direction:'in',status:'pending',amountCents:123,createdAt:Date.now()});
    S.message(s,r,'assistant','待领取',type,{meta:{transactionId:id,amountCents:123}});
  }
  S.apply(s,'worldbook.save',{name:'样例测试',scope:'global'});
  return s;
}

async function inspect(replaced=0){
  const view=document.querySelector('#view'),outer=document.querySelector('.phone-shell').getBoundingClientRect();
  for(const panel of view.querySelectorAll('details'))panel.open=true;
  await document.fonts.ready;await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
  // The initial chat ResizeObserver pins the list to the last message after
  // animation callbacks. Start the scroll check in the next input task.
  if(view.dataset.route==='chat')await new Promise(done=>setTimeout(done,0));
  const problems=[],obscured=[];
  function blocker(el){
    const r=el.getBoundingClientRect();
    const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    if(el.contains(hit)||[...el.labels||[]].some(l=>l.contains(hit)))return null;
    return hit?.className||hit?.tagName||'outside';
  }
  if(view.scrollWidth>view.clientWidth+1)problems.push(['page width',view.scrollWidth,view.clientWidth]);
  if(document.documentElement.dataset.skin==='waterdrop'){
    // A raised card must not touch the header or accumulate a second page gutter.
    const side=parseFloat(getComputedStyle(view).getPropertyValue('--ui-side'));
    const cards='.account-content > .section,.pt-basic-root .life-navigation,.pt-basic-root [data-life-panel] > .section,.pt-basic-root .pt-settings-group,.pt-basic-root .life-card,.pt-basic-root .life-memory-toolbar,.pt-basic-root .life-memory-browse,.pt-basic-root .life-stickers';
    for(const card of view.querySelectorAll(cards)){
      const r=card.getBoundingClientRect();
      if(!r.width||card.closest('[hidden]'))continue;
      if(Math.abs(r.left-outer.left-side)>1||Math.abs(outer.right-r.right-side)>1)problems.push(['card inset',card.className,r.left-outer.left,outer.right-r.right,side]);
    }
    const first=view.querySelector('.page-content > .section:first-child,.page-content > .chat-members:first-child,.storage-content > .storage-group:first-child,.pt-basic-root > .life-navigation:first-child');
    const bar=view.querySelector('.topbar');
    if(first&&bar&&first.parentElement.scrollTop===0&&first.getBoundingClientRect().top<=bar.getBoundingClientRect().bottom)problems.push(['header gap',first.className]);
  }
  const empty=view.querySelector('[data-life-panel="memory"]:not([hidden]) .life-memory-empty');
  const save=view.querySelector('.pt-settings-save .life-save');
  if(empty&&save&&empty.getBoundingClientRect().bottom>save.getBoundingClientRect().top)problems.push(['empty memory under save']);
  for(const el of view.querySelectorAll('button,input,textarea,select,[role=switch],[role=button],summary')){
    const r=el.getBoundingClientRect();
    if(r.top<outer.top||r.bottom>outer.bottom||!r.width||!r.height||el.closest('[hidden],[aria-hidden=true]'))continue;
    const label=(el.getAttribute('aria-label')||el.innerText||el.name||el.className||el.tagName).trim().slice(0,32);
    if(r.left<outer.left-1||r.right>outer.right+1)problems.push(['outside',label,r.left,r.right]);
    if(Math.min(r.width,r.height)<24&&Math.min(r.width,r.height)>4)problems.push(['small',label,r.width,r.height]);
    if(el.matches(':disabled,[aria-disabled=true]')||getComputedStyle(el).pointerEvents==='none')continue;
    if(blocker(el))obscured.push({el,label});
  }
  // A list item can be behind a fixed header or footer. Check that a real
  // scroll can reveal its touch target rather than mistaking it for a modal.
  for(const {el,label} of obscured){
    if(!el.isConnected||!blocker(el))continue;
    el.scrollIntoView({block:'center',behavior:'instant'});
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    // A late schedule response can replace the entire form during the scroll.
    // Retest its replacement instead of hit-testing a detached rect at (0,0).
    if(!el.isConnected){
      if(replaced>=2)throw Error('Controls repeatedly replaced during scroll check: '+label);
      return inspect(replaced+1);
    }
    const hit=blocker(el);
    if(hit)problems.push(['covered',label,hit]);
  }
  return problems;
}

async function run(){
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-ui-pages-'));
  let app,browser;
  try{
    const output=process.env.PIPI_SKIN_AUDIT_OUT;
    if(output)await fs.mkdir(output,{recursive:true});
    const s=fixture(),rid=s.roles[0].id;
    activation.seedInstallation(dir);
    app=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    browser=await driver.launch(engine==='chromium'?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE,ignoreDefaultArgs:['--hide-scrollbars']}:{});
    const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'});
    await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(8000);
    await p.goto(origin);await p.locator('#dismiss-notice').click();await p.locator('[name=displayName]').fill('测试访客');
    for(const field of ['password','confirmPassword'])await p.locator('[name='+field+']').fill('Fixture-layout-test-2026');
    await p.locator('#auth-form [type=submit]').click();await p.locator('#view[data-route=chats]').waitFor();
    await p.evaluate(async code=>PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code})),activation.code);
    const globalPages=['chats','contacts','discover','me','global-search','settings','skins','profile','profile-more','about','backup','new-friends','add-friend','blacklist','contact-tags','status','status-picker','status-history','status-editor','moments','moment-album','ledger','wallet','favorites','services','stickers','web-notifications','storage','account-security','friend-permissions','engine-home','providers','engine-usage','engine-functions','worldbooks','role-personas','voice-warehouse'];
    const rolePages=['chat','role','role-config','contact-more','friend-profile','chat-search','chat-info','contact-settings','contact-permissions','role-stickers','role-reminders','role-references','role-schedule','memories','life-workbench'];
    const routes=[...globalPages.map(n=>[n]),...rolePages.map(n=>[n,rid]),['worldbook-detail',s.worldbooks[0].id],
      ['tag-contacts','读书'],['role-persona-detail',s.rolePersonas[0].id],
      ...registry.modules.filter(m=>m.id!=='caption').map(m=>['engine-module',m.id])];
    // A route added without a fixture must be visible at review time.
    const special=new Set(['first-use-notice','auth','android-keepalive','/__android/settings','/life-preview.html']);
    const inventory=require('../docs/skin-coverage/UI_SKIN_COVERAGE_REGISTRY.json');
    assert.deepEqual(inventory.routes.map(r=>r.name).filter(name=>!special.has(name)&&!routes.some(([n])=>n===name)),[]);
    for(const skin of ['classic','waterdrop','moon'])for(const width of [320,390]){
      await p.setViewportSize({width,height:width===320?640:844});
      await p.evaluate(id=>PipiSkins.select(id),skin);
      await p.waitForFunction(([w,k])=>innerWidth===w&&document.documentElement.dataset.skin===k,[width,skin]);
      let count=0;
      async function check(label){
        // The shell can finish scrolling before its asynchronous records arrive.
        if(label==='chat')await p.waitForFunction(()=>document.querySelectorAll('#view #chat-messages .message-bubble').length===11);
        let about;
        if(label==='about'){
          const page=p.locator('#view .about-page'),footer=page.locator('.about-legal');
          const source=page.locator('.about-links > a');
          assert.match(await source.getAttribute('href'),/^https?:\/\//);
          assert.match(await source.innerText(),/源代码/);
          assert.equal(await page.locator('.about-disclosure,[data-credit-panel],.about-credits,[name=credit-group],dl,select,pre:not(.software-update-notes)').count(),0);
          assert.doesNotMatch(await page.textContent(),/开源与第三方声明|木有知|life_scheduler|muyouzhi6|fake-world|WeUI|Lucide Icons|Javet|libvips/);
          assert.match(await footer.innerText(),/© 2026 Pipi Phone contributors · AGPL-3\.0-only · 不提供担保/);
          const link=footer.getByRole('link',{name:'下载随包许可'});
          assert.equal(await link.getAttribute('href'),'/license-notices.json');
          assert.ok(await footer.evaluate(el=>{
            const line=document.createRange();line.selectNodeContents(el.firstChild);
            const text=line.getBoundingClientRect(),link=el.querySelector('a').getBoundingClientRect();
            return el.scrollWidth<=el.clientWidth+1&&text.height<=parseFloat(getComputedStyle(el).lineHeight)+1&&
              Math.abs(text.top+text.height/2-link.top-link.height/2)<4;
          }),'页脚文字与随包许可应在同一行且不溢出');
          const [download]=await Promise.all([p.waitForEvent('download'),link.tap()]);
          const {notices}=JSON.parse(require('../scripts/build-license-notices.cjs').generate());
          const expected=Buffer.from('\uFEFF'+notices.map(n=>n.name+'\n'+n.text+'\n\n').join(''));
          assert.equal(download.suggestedFilename(),'pipi-phone-licenses.txt');
          assert.ok((await fs.readFile(await download.path())).equals(expected),'许可下载内容不完整');
          about={source:true,footer:true,inlineCredits:false,download:download.suggestedFilename(),notices:notices.length};
          await download.delete();
        }
        const issues=await p.evaluate(inspect);count++;
        if(output){
          const file=path.join(output,[skin,width,label].join('-'));
          const data=await p.evaluate(capture);
          if(about)data.about=about;
          if(label.startsWith('role-config-')){
            data.selected=await p.locator('#view [data-life-category][aria-pressed="true"]').evaluateAll(ns=>ns.map(n=>n.dataset.lifeCategory));
            data.panels=await p.locator('#view [data-life-panel]:visible').evaluateAll(ns=>ns.map(n=>n.dataset.lifePanel));
          }
          if(label.startsWith('engine-module-'))Object.assign(data,await p.locator('#view').evaluate(root=>{
            const form=root.querySelector('#schedule-parameters-form,#engine-module-form');
            const saves=[...root.querySelectorAll('button')].filter(b=>b.getClientRects().length&&/保存/.test(b.innerText));
            return {
              moduleId:[history.state?.route?.arg,form?.id==='schedule-parameters-form'?'schedule':form?.dataset.module??null],
              moduleForms:root.querySelectorAll('form').length,
              moduleFields:!!(form||root).querySelector('input[name],textarea[name],select[name]'),
              moduleSaves:saves.every(b=>form&&b.form===form&&b.type==='submit')?saves.length:-1
            };
          }));
          if(data.seams.length)issues.push(['painted empty strip',data.seams]);
          await p.screenshot({path:file+'.png',animations:'disabled'});
          await fs.writeFile(file+'.json',JSON.stringify({skin,width,label,issues,...data},null,2));
        }
        for(const item of issues){const line=JSON.stringify([skin,width,label,...item]);console.error(line);errors.push(line);}
      }
      for(const [name,arg] of routes){
        await p.evaluate(([n,a])=>{Pipi.closeModal(false,true);Pipi.showView(n,a,false,true);},[name,arg]);
        await p.waitForFunction(n=>document.querySelector('#view').dataset.route===n&&!document.querySelector('#view [data-config-loading]'),name);
        if(name==='chat')await p.locator('#view #chat-messages[data-scroll-ready=true]').waitFor();
        await check(name==='engine-module'?name+'-'+arg:name);
        if(name==='role-config'){
          const ids=await p.locator('#view [data-life-category]').evaluateAll(items=>items.map(x=>x.dataset.lifeCategory));
          for(const id of ids){
            await p.locator('#view [data-life-category="'+id+'"]').tap();
            await p.locator('#view [data-life-category="'+id+'"][aria-pressed="true"]').waitFor();
            await p.locator('#view [data-life-panel="'+id+'"]:not([hidden])').waitFor();
            await check('role-config-'+id);
          }
        }
      }
      console.log(skin,width,count,'pages and states');assert.ok(count>=routes.length+8,'expected all routes and eight role configuration tabs');
    }
    assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-ui-pages-[a-z0-9]{6}$/i);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}
module.exports={fixture,inspect};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1;});
