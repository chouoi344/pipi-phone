// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Isolated user, synthesized content. No model traffic.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {sampleState}=require('../scripts/sample-data.cjs'),{createApp}=require('../server.cjs');
const activation=require('./fixtures/waterdrop-activation.cjs'),S=require('../lib/state.cjs'),A=require('../lib/engine/actions.cjs'),R=require('../lib/engine/registry.cjs');
const output=process.env.PIPI_CROSS_SCREENSHOTS;
const png={name:'sample.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWMwCsj7DwADmAHwphbYCgAAAABJRU5ErkJggg==','base64')};
function gate(){let release;const wait=new Promise(resolve=>release=resolve);return {wait,release};}
async function run(browser,kind,skin){
  const dataDir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-feature-flow-'));
  activation.seedInstallation(dataDir);
  const s=sampleState(),r=s.roles[0];
  for(const mod of R.modules)if(mod.settings.some(field=>field.key==='enabled'))R.apply(s,mod.id,{enabled:false});
  const tx=A.transfer(s,r.id,{type:'redpacket',amountCents:101},'assistant',R.values(s,'actions'));
  S.apply(s,'message.delete',{id:s.messages.at(-1).id});
  const quote=S.message(s,r,'assistant','带上这句引用');
  const now=Date.now();
  s.moments=['a','b'].map((k,i)=>({id:'moment-'+k,authorId:r.id,content:'动态 '+k,createdAt:now-i*50000,comments:[],likes:[],visibility:'all',images:[],mentions:[]}));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
  const ai=gate(),uploads=gate(),comment=gate(),errors=[],calls=[];
  let context;
  try{
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    context=await browser.newContext({viewport:{width:390,height:844},userAgent:kind==='webkit'?'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1':undefined,hasTouch:kind==='webkit',isMobile:kind==='webkit',reducedMotion:'reduce',serviceWorkers:'block'});
    const p=await context.newPage();
    p.setDefaultTimeout(9000);
    p.on('pageerror',e=>errors.push(e.message));
    const loc=q=>p.locator(q).first(),click=q=>loc(q).click(),shot=async name=>{if(output)await p.screenshot({path:path.join(output,kind+'-'+skin+'-'+name+'.png')});};
    const settle=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))));
    let uploadCount=0;
    await p.route('**/api/media/upload',async route=>{if(!uploadCount++)await uploads.wait;await route.continue();});
    await p.route('**/api/chat',async route=>{
      const data=route.request().postDataJSON();calls.push(data);
      if(calls.length===1){await ai.wait;return route.fulfill({status:400,json:{error:'模拟回执中断'}});}
      return route.fulfill({json:{accepted:true}});
    });
    const ledgerCalls=[];
    await p.route('**/api/ledger/recognize',route=>route.fulfill({json:{drafts:[1,2,3].map(i=>({merchant:'早餐店'+i,amountCents:2300,type:'expense',category:'餐饮',date:'2026-12-11',note:''}))}}));
    let intercepted=false;
    await p.route('**/api/action',async route=>{
      const data=route.request().postDataJSON();
      if(data.type==='moment.comment'&&!intercepted){intercepted=true;await comment.wait;}
      if(data.type==='ledger.save'){
        ledgerCalls.push(data.payload);
        if(ledgerCalls.length===2){
          const committed=await route.fetch();assert.equal(committed.status(),200);
          return route.fulfill({status:409,json:{error:'模拟收据中断'}});
        }
      }
      return route.continue();
    });
    await p.goto(origin);await click('#dismiss-notice');await loc('[name=displayName]').fill('图片草稿验收');
    for(const name of ['password','confirmPassword'])await loc('[name='+name+']').fill('Draft-Only-2026-Example');
    await click('#auth-form [type=submit]');await loc('#view[data-route=chats]').waitFor();
    if(skin==='waterdrop')await p.evaluate(async code=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select('waterdrop');},activation.code);
    const model=()=>p.evaluate(()=>{Pipi.getState().settings.ai.assign.chat='mock-only';});
    await model();
    await click('[data-open-chat="'+r.id+'"]');await loc('#chat-messages[data-scroll-ready=true]').waitFor();
    const send='#compose-form [type=submit]',editor=loc('#compose-text'),picker=loc('#chat-image-file');
    await loc('[data-bubble="'+quote.id+'"]').dispatchEvent('contextmenu');
    await p.getByRole('menuitem',{name:'引用',exact:true}).click();await loc('.composer-quote').waitFor();
    await editor.fill('和图片一起发送');
    const uploadStart=p.waitForRequest(req=>req.url().endsWith('/api/media/upload'));
    await picker.setInputFiles(png);await uploadStart;
    await loc('.compose-image-preview[role=status]').waitFor();
    assert.ok(await loc(send).isDisabled());await editor.press('Enter');await settle();
    assert.equal(calls.length,0);
    uploads.release();await loc('.compose-image-preview:not([role])').waitFor();
    await editor.fill('');await settle();assert.equal(calls.length,0);
    await editor.fill('和图片一起发送');await model();await click(send);
    await loc('[data-pending-id]').waitFor();
    assert.equal(await loc('[data-pending-id] .message-quote').getAttribute('data-quote-message'),quote.id);
    await editor.fill('下一条还在写');
    ai.release();await loc('[data-failed-send]').waitFor();
    assert.equal(calls.length,1);assert.equal(calls[0].text,'和图片一起发送');assert.ok(calls[0].image);
    assert.equal(await editor.innerText(),'下一条还在写');
    async function checkFailedRow(){
      await settle();
      const status=await loc('[data-failed-send]').evaluate(async button=>{
        const row=button.closest('.message-row'),picture=row.querySelector('.message-image');
        await picture.decode();await document.fonts.ready;
        const bubble=row.querySelector('.message-bubble:not(.image-bubble)').getBoundingClientRect();
        const image=picture.getBoundingClientRect(),q=row.querySelector('.message-quote'),badge=button.getBoundingClientRect();
        return {
          dy:Math.abs(badge.top+badge.height/2-bubble.top-bubble.height/2),
          dx:Math.abs(badge.right-bubble.left),hit:Math.min(badge.width,badge.height),
          visible:document.elementFromPoint(badge.left+badge.width/2,badge.top+badge.height/2)===button,
          order:image.top>=bubble.bottom&&q.getBoundingClientRect().top>=image.bottom,
          size:Math.min(image.width,image.height),quote:q.dataset.quoteMessage
        };
      });
      assert.ok(status.dy<=.5&&status.dx<=.5&&status.hit>=44&&status.visible,JSON.stringify(status));
      assert.ok(status.order&&status.size>=44,JSON.stringify(status));
      assert.equal(status.quote,quote.id);
    }
    await checkFailedRow();await shot('failed');
    assert.equal(calls[0].quoteId,quote.id);
    const reload=async()=>{
      await p.evaluate(()=>PipiPageState.flush());
      await p.reload();
      await p.waitForFunction(()=>window.Pipi?.getState?.()?.roles?.length&&!Pipi.isReadOnly());
      await settle();
    };
    const failedRecovery=await p.evaluate(()=>sessionStorage.getItem('pipi.tab.failed'));
    assert.ok(failedRecovery);assert.ok(!/data:image|带上这句引用|csrfToken/.test(failedRecovery));
    await reload();
    await loc('[data-failed-send]').waitFor();assert.equal(await editor.innerText(),'下一条还在写');
    await checkFailedRow();
    await model();await click('[data-failed-send]');await p.getByRole('button',{name:'重试',exact:true}).click();
    await loc('[data-failed-send]').waitFor({state:'detached'});
    await loc('[data-pending-id]').waitFor({state:'detached'});await settle();
    assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(await editor.innerText(),'下一条还在写');
    assert.equal(await p.evaluate(()=>sessionStorage.getItem('pipi.tab.failed')),null);
    await picker.setInputFiles(png);await loc('.compose-image-preview:not([role])').waitFor();await click('[data-action=clear-image]');
    await loc('.compose-image-preview').waitFor({state:'detached'});assert.equal(calls.length,2);
    console.log('PASS',kind,skin,'photo, retry and new draft');
    if(kind==='chromium'){
      const transfer=(type,count=1)=>editor.evaluate((node,{type,count,png})=>{
        const transfer=new DataTransfer(),bytes=Uint8Array.from(atob(png),c=>c.charCodeAt(0));
        for(let i=0;i<count;i++)transfer.items.add(new File([bytes],'测试-'+i+'.png',{type:'image/png'}));
        const event=new Event(type,{bubbles:true,cancelable:true});
        Object.defineProperty(event,type==='paste'?'clipboardData':'dataTransfer',{value:transfer});
        node.dispatchEvent(event);
      },{type,count,png:png.buffer.toString('base64')});
      for(const type of ['paste','drop']){
        await transfer(type);
        await loc('.compose-image-preview:not([role])').waitFor();
        assert.equal(calls.length,2);
        assert.equal(await editor.innerText(),'下一条还在写');
        await click('[data-action=clear-image]');
        await loc('.compose-image-preview').waitFor({state:'detached'});
      }
      await transfer('drop',2);await loc('#alert-confirm').waitFor();assert.equal(calls.length,2);
      await click('#alert-confirm');await loc('#alert-confirm').waitFor({state:'detached'});
      assert.equal(calls.length,4);assert.notEqual(calls[2].requestId,calls[3].requestId);
      assert.ok(calls.slice(2).every(call=>call.image&&!call.text&&!call.quoteId));
      assert.equal(await editor.innerText(),'下一条还在写');
      console.log('PASS',kind,skin,'desktop paste, drop, and multi-file confirmation');
    }
    await p.evaluate(()=>Pipi.showView('moments'));
    const bar=loc('.moment-comment-bar textarea');
    async function openComment(k){
      const card=loc('[data-moment-id="moment-'+k+'"]');
      await card.locator('.moment-actions summary').click();await card.locator('[data-comment]:not([data-reply-to])').click();await bar.waitFor();
    }
    await openComment('a');await bar.fill('先提交第一条');await click('.moment-comment-bar [type=submit]');
    await openComment('b');await bar.fill('第二条没有提交');await bar.evaluate(el=>el.setSelectionRange(2,2));
    comment.release();await p.waitForFunction(()=>Pipi.getState().moments.find(m=>m.id==='moment-a').comments.length===1);await settle();
    assert.equal(await bar.inputValue(),'第二条没有提交');assert.equal(await bar.evaluate(el=>el.selectionStart),2);
    await bar.press('Escape');await openComment('b');assert.equal(await bar.inputValue(),'第二条没有提交');
    await bar.press('Escape');await openComment('a');assert.equal(await bar.inputValue(),'');await bar.press('Escape');
    await reload();
    await p.evaluate(async()=>{await Pipi.ensureMetadata();Pipi.showView('moments');});
    await openComment('b');assert.equal(await bar.inputValue(),'第二条没有提交');await bar.press('Escape');
    await openComment('a');assert.equal(await bar.inputValue(),'');await bar.press('Escape');
    console.log('PASS',kind,skin,'independent comments survive reload');
    await p.evaluate(id=>PipiFeatures.walletTransaction(id),tx.id);
    await loc('[data-payment-handle=return]').waitFor();await click('[data-payment-handle=receive]');
    await p.waitForFunction(id=>Pipi.getState().wallet.transactions.find(t=>t.id===id)?.status==='received',tx.id);
    await loc('[data-payment-handle=receive]').waitFor({state:'detached'});
    console.log('PASS',kind,skin,'settled from wallet after chat deletion');
    await p.evaluate(async()=>{Pipi.closeModal();await Pipi.afterOverlayBack();Pipi.showView('ledger');});
    await click('#ledger-recognize');await loc('#receipt-file').setInputFiles(png);
    await loc('[data-draft-index="2"]').waitFor();
    await click('.page-editor .modal-submit');await p.getByText('模拟收据中断').first().waitFor();
    assert.equal(ledgerCalls.length,2);
    await click('.page-editor .modal-submit');
    await p.waitForFunction(()=>Pipi.getState().ledger.length===3);
    assert.equal(ledgerCalls.length,4);
    assert.deepEqual(ledgerCalls[1],ledgerCalls[2]);
    assert.equal(new Set(ledgerCalls.map(c=>c.requestId)).size,3);
    const rows=(await (await context.request.get(origin+'/api/state')).json()).ledger;
    assert.deepEqual(rows.map(m=>m.merchant),['早餐店1','早餐店2','早餐店3']);
    console.log('PASS',kind,skin,'second receipt committed before lost response, retry produces three rows');
    const isolation=await p.evaluate(()=>{
      const key='pipi.tab.comments',before=sessionStorage.getItem(key);
      const changed={...JSON.parse(before),scope:'c'.repeat(64)};
      PipiFeatures.reset();const logoutCleared=!sessionStorage.getItem(key);
      sessionStorage.setItem(key,JSON.stringify(changed));
      PipiFeatures.restoreDrafts('d'.repeat(64),new Map());
      return Boolean(before&&logoutCleared&&!sessionStorage.getItem(key));
    });
    assert.ok(isolation);assert.deepEqual(errors,[]);
  }catch(e){console.error(kind,skin,errors);throw e;}
  finally{
    ai.release();uploads.release();comment.release();
    await context?.close();await app.close();
    assert.equal(path.dirname(dataDir),path.resolve(os.tmpdir()));assert.match(path.basename(dataDir),/^pipi-feature-flow-[a-z0-9]{6}$/i);
    await fs.rm(dataDir,{recursive:true,force:true,maxRetries:3});
  }
}
(async()=>{
  if(output)await fs.mkdir(output,{recursive:true});
  for(const [kind,engine] of Object.entries({chromium,webkit})){
    if(process.argv.length>2&&!process.argv.slice(2).includes(kind))continue;
    const browser=await engine.launch({headless:true,...(kind==='chromium'?{executablePath:process.env.PIPI_BROWSER_EXECUTABLE}:{})});
    try{for(const skin of ['classic','waterdrop'])await run(browser,kind,skin);}finally{await browser.close();}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
