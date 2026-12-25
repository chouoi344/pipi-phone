// SPDX-License-Identifier: MIT
'use strict';
// Independent cross-page checks. All HTTP/DOM fixture mutations target the
// harness's disposable account; controlled provider responses are explicit mocks.
async function personaDraft({assert,click,fill,wait,evaluate,key,snap}){
  await evaluate("Pipi.showView('me')");
  await wait('document.querySelector("#view").dataset.route==="me"');
  await click('[data-action=role-personas]');
  const action=name=>'#view [data-rp-action="'+name+'"]';
  await click(action('create-menu'));await click('#overlay [data-sheet="0"]');
  const field=async(name,value)=>{
    await click(action(name));await fill('.rp-sheet [name=value]',value);
    await click('.rp-sheet .modal-submit');await wait('!document.querySelector(".rp-sheet")');
  };
  const closeWriter=async()=>{
    await click('.rp-writer [data-close]');await wait('!document.querySelector(".rp-writer")');
  };
  await field('name','QA043 Persona');
  await click(action('write'));await fill('.rp-writer [name=prompt]','QA043 original persona');await closeWriter();
  await click(action('save'));
  const find='Pipi.getState().rolePersonas.find(p=>p.name==="QA043 Persona")';
  await wait('!!'+find);
  const original=await evaluate(find),id=original.id;
  assert.equal(original.prompt,'QA043 original persona');assert.equal(Object.hasOwn(original,'userIdentity'),false);
  assert.equal(await evaluate('!!document.querySelector(\'[data-rp-action="identity"]\')'),false);
  await click(action('city'));await click('#overlay [name=region][value=杭州]');
  await wait('!document.querySelector(".rp-city-sheet")');
  await click(action('write'));await fill('.rp-writer [name=prompt]','QA043 UNSAVED_PERSONA');
  await evaluate('window.__qa043Persona=document.querySelector(".rp-writer [name=prompt]")');
  for(const way of ['cancel','escape','history']){
    // The nested confirmation now belongs to replacing an existing draft
    // with TXT. Deletion moved to the library card menu.
    // Supply a synthetic file in the same click, before a headless browser
    // can dismiss the native chooser and remove the temporary file input.
    await evaluate('document.addEventListener("click",function pick(event){const input=event.target;if(!input.matches("input[type=file]"))return;document.removeEventListener("click",pick,true);event.preventDefault();const data=new DataTransfer();data.items.add(new File(["replacement"],"sample.txt",{type:"text/plain"}));input.files=data.files;input.dispatchEvent(new Event("change"));},true)');
    await click('#rp-upload');
    await wait('!!document.querySelector("#alert-confirm")');
    assert.equal(await evaluate('document.querySelector(".modal-parent-underlay[inert] [name=prompt]")===window.__qa043Persona'),true);
    for(let tab=0;tab<4;tab++){
      await key('Tab');assert.equal(await evaluate('!!document.activeElement.closest(".modal-parent-underlay")'),false);
    }
    if(way==='cancel')await click('.alert-actions [data-close]');
    if(way==='escape')await key('Escape');
    if(way==='history')await evaluate('history.back()');
    await wait('!!document.querySelector("#overlay > .rp-writer")&&!document.querySelector("#alert-confirm")');
    assert.equal(await evaluate('window.__qa043Persona===document.querySelector(".rp-writer [name=prompt]")'),true);
    assert.equal(await evaluate('window.__qa043Persona.value'),'QA043 UNSAVED_PERSONA');
    assert.deepEqual(await evaluate(find),original);
  }
  await snap('persona-restored-after-three-cancels');await closeWriter();
  await click('#view .back-btn');await wait('!!document.querySelector("#alert-confirm")');
  await click('.alert-actions [data-close]');await wait('!document.querySelector("#alert-confirm")');
  assert.deepEqual(await evaluate(find),original);
  assert.equal(await evaluate('document.querySelector(\'[data-rp-action="city"] .rp-value\').textContent'),'杭州');
  await click(action('save'));await wait(find+'.prompt==="QA043 UNSAVED_PERSONA"');
  assert.equal((await evaluate(find)).city,'杭州');
  assert.equal((await evaluate(find)).userIdentity,original.userIdentity);
  await click('#view .back-btn');
  const deletion=async()=>{
    await click('[data-rp-action=menu][data-id="'+id+'"]');await click('#overlay [data-sheet="2"]');
    await wait('!!document.querySelector("#alert-confirm")');
  };
  await deletion();await key('Escape');await wait('!document.querySelector("#alert-confirm")');
  assert.equal((await evaluate(find)).id,id);
  await deletion();await click('#alert-confirm');await wait('!'+find);
  assert.equal(await evaluate('!!document.querySelector(".page-editor")'),false);
}

// Direct execution exercises the archive editor in isolation. The combined
// headless suite supplies its own account and runs the same scenario below.
if(require.main===module)require('node:test')('rolePersonas draft, nested focus, cancellation, save and delete',async t=>{
  const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-persona-'));
  let app,browser;
  t.after(async()=>{
    try{await browser?.close();}
    finally{try{await app?.close();}finally{await fs.rm(dir,{recursive:true,force:true,maxRetries:3});}}
  });
  app=require('../scripts/sample-data.cjs').createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,providerUrlAllowlist:[]});
  const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
  browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright').chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  page.setDefaultTimeout(6000);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const setup=await page.request.post(origin+'/api/setup',{headers:{Origin:origin},data:{displayName:'隔离测试',password:'Persona-test-only-2026!'}});
  assert.equal(setup.status(),200);
  await page.goto(origin);
  const click=selector=>page.locator(selector).click();
  await click('[data-nav=discover]');
  await personaDraft({assert,click,fill:(s,v)=>page.locator(s).fill(v),evaluate:s=>page.evaluate(s),
    key:k=>page.keyboard.press(k),wait:async expression=>{
      const end=Date.now()+6000;
      while(!await page.evaluate(expression)){
        assert.ok(Date.now()<end,'等待超时 '+expression);
        await page.waitForTimeout(40);
      }
    },snap:async name=>{
      if(process.env.PIPI_VALIDATION_DIR)await page.screenshot({path:path.join(process.env.PIPI_VALIDATION_DIR,name+'.png')});
    }});
  assert.deepEqual(errors,[]);
});

module.exports=async function deep043Scenarios(t){
  const {assert,command,evaluate,wait,click,fill,capture,check,delay,metrics,deviceScaleFactor,onCDP,out}=t;
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor,mobile:true});
  await command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  const key=async key=>{await command('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,windowsVirtualKeyCode:key==='Escape'?27:key==='Enter'?13:key==='Tab'?9:0});await command('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:key==='Escape'?27:key==='Enter'?13:key==='Tab'?9:0});await delay(100);};
  const frames=()=>evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const stable=async()=>{await evaluate('Promise.all([...document.querySelectorAll(".page-editor")].flatMap(e=>e.getAnimations()).map(a=>a.finished.catch(()=>{})))');await frames();};
  const route=()=>evaluate('document.querySelector("#view").dataset.route');
  const root=async(tab='me')=>{if(await evaluate('!!document.querySelector("dialog[open] [data-note-cancel]")'))await click('dialog[open] [data-note-cancel]');for(let i=0;i<5&&await evaluate('!!document.querySelector("#overlay").children.length');i++)await key('Escape');for(let i=0;i<25&&!await evaluate('!!document.querySelector(".bottom-tabs")');i++){await click('[data-action=back]');await delay(100);}await click('[data-nav='+tab+']');};
  const back=async()=>{await click('[data-action=back]');await delay(120);};
  const close=async()=>{await click('.page-editor [data-close]');await delay(150);};
  const button=async(text)=>{const selector=await evaluate(`(()=>{const es=[...document.querySelectorAll('button')].filter(e=>e.getClientRects().length&&!e.closest('[inert]'));const e=es.find(e=>e.textContent.trim()===${JSON.stringify(text)});if(!e)throw Error('Missing button '+${JSON.stringify(text)});e.dataset.qa043='target';return '[data-qa043="target"]'})()`);try{await click(selector);}finally{await evaluate('document.querySelectorAll("[data-qa043]").forEach(e=>delete e.dataset.qa043)');}};
  const role=await evaluate('Pipi.getState().roles[0].id');
  const chat=async(id=role)=>{await root('chats');await click('[data-open-chat="'+id+'"]');await wait('!!document.querySelector("#compose-text")');await frames();};
  const settings=async()=>{await root();await click('[data-action=settings]');};
  const snap=async name=>{await stable();await capture('043-'+name);const clipped=await evaluate('(()=>{const h=document.querySelector(".page-editor .modal-header");if(!h)return [];const r=h.getBoundingClientRect();return [...h.querySelectorAll("button")].filter(e=>e.getClientRects().length).filter(e=>{const b=e.getBoundingClientRect();return b.top<r.top-1||b.bottom>r.bottom+1||e.scrollHeight>e.clientHeight+1||e.scrollWidth>e.clientWidth+1}).map(e=>e.textContent.trim());})()');assert.deepEqual(clipped,[],name+' header action must be fully visible');};
  const fixture=async js=>evaluate('(async()=>{const b=await Pipi.api("/api/backup");'+js+';const restored=await Pipi.api("/api/restore",{backup:b,confirm:true});Pipi.setState(restored.state);Pipi.refresh();})()');
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1cAAAAASUVORK5CYII=';
  const upload=async selector=>evaluate(`(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(png.split(',')[1])}),c=>c.charCodeAt(0)),d=new DataTransfer();d.items.add(new File([bytes],'qa043.png',{type:'image/png'}));const e=document.querySelector(${JSON.stringify(selector)});e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  let unsubscribe=null;
  const mock=async(pattern,handler)=>{unsubscribe=onCDP('Fetch.requestPaused',handler);await command('Fetch.enable',{patterns:[{urlPattern:pattern,requestStage:'Request'}]});};
  const fulfill=(id,status,obj)=>command('Fetch.fulfillRequest',{requestId:id,responseCode:status,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(obj)).toString('base64')});
  const unmock=async()=>{await command('Fetch.disable');unsubscribe?.();unsubscribe=null;};
  // Capture in catch, before fixture cleanup, so a broken modal is not erased.
  const guarded=async(label,task,cleanup=async()=>{})=>{try{await task();}catch(e){await snap(label+'-failure').catch(()=>{});throw e;}finally{await cleanup();}};

  await check('v043 favorite icon semantics are specific to Me, chat tools and orphan source',async()=>{
    await root();const me=await evaluate('document.querySelector("[data-action=favorites] .cell-icon").innerHTML');
    await chat();await click('[data-action=toggle-panel]');const toolbar=await evaluate('document.querySelector(".chat-panel [data-action=favorites],.tool-grid [data-action=favorites],.plus-panel [data-action=favorites],[data-action=favorites]").innerHTML');
    assert.notEqual(toolbar,me,'context artwork must not reuse the colored Me cube');
    assert.match(me,/icons\/favorites\.svg/,'Me uses its dedicated colored artwork');
    assert.doesNotMatch(toolbar,/icons\/favorites\.svg/,'chat toolbar may not reuse Me colored artwork');
    const artwork=await evaluate('(()=>{const e=document.querySelector("[data-action=favorites]");return {html:e.innerHTML,styles:[...e.querySelectorAll("*")].map(n=>({cls:n.className,background:getComputedStyle(n).backgroundImage,mask:getComputedStyle(n).maskImage}))}})()');
    assert.equal(artwork.styles.some(s=>/color-icons.*favorites|color\/favorites|colored.*favorites|colors\/favorites/.test(s.background)),false,'chat toolbar must use monochrome favorite art');
    metrics.push({kind:'043-favorite-context-art',me,toolbar:artwork});await snap('chat-favorite-art');await click('[data-action=favorites]');assert.equal(await route(),'favorites');await back();assert.equal(await route(),'chat');
  });

  await check('v043 favorites filter keyboard detail cancel delete and source back preserve context',async()=>guarded('favorites',async()=>{
    await fixture(`const s=b.state,r=s.roles[0],stamp=Date.now();s.messages.push({id:'qa043-source',roleId:r.id,sender:'assistant',type:'text',content:'QA043_SOURCE <b>literal</b>',status:'sent',createdAt:stamp});s.favorites=[{id:'qa043-text',messageId:'qa043-source',type:'text',content:'QA043_SOURCE <b>literal</b>',createdAt:stamp},{id:'qa043-orphan',messageId:null,type:'text',content:'QA043_ORPHAN',createdAt:stamp+1},{id:'qa043-image',messageId:null,type:'image',content:${JSON.stringify(png)},createdAt:stamp+2}];`);
    await root();await click('[data-action=favorites]');await snap('favorites-all');
    await fill('#favorite-search','qa043_source');assert.deepEqual(await evaluate('[...document.querySelectorAll(".favorite-card:not([hidden])")].map(e=>e.dataset.favoriteId)'),['qa043-text']);
    await click('[data-favorite-kind=image]');assert.equal(await evaluate('document.querySelector("#favorite-no-results").hidden'),false);await fill('#favorite-search','');assert.deepEqual(await evaluate('[...document.querySelectorAll(".favorite-card:not([hidden])")].map(e=>e.dataset.favoriteId)'),['qa043-image']);
    await click('[data-favorite-kind=text]');await fill('#favorite-search','source');await evaluate('document.querySelector("[data-favorite-id=qa043-text]").focus()');await key('Enter');await wait('!!document.querySelector(".favorite-detail")');assert.equal(await evaluate('document.querySelectorAll(".favorite-detail b").length'),0);await snap('favorite-detail');
    await click('#favorite-more');await button('取消');await wait('!!document.querySelector(".favorite-detail")');assert.equal(await route(),'favorites','cancel more returns to same detail');
    await click('#favorite-more');await button('删除');await wait('!!document.querySelector("#alert-confirm")');await button('取消');await wait('!!document.querySelector(".favorite-detail")');assert.equal(await evaluate('Pipi.getState().favorites.length'),3);await snap('favorite-delete-cancelled');
    await click('#favorite-more');await button('查看来源');await wait('document.querySelector("#view").dataset.route==="chat"');assert.ok(await evaluate('document.querySelector("#view").textContent.includes("QA043_SOURCE")'));await back();assert.equal(await route(),'favorites');assert.equal(await evaluate('document.querySelector("#favorite-search").value'),'source');
    await click('[data-favorite-id=qa043-text]');await click('#favorite-more');await button('删除');await click('#alert-confirm');await wait('!Pipi.getState().favorites.some(f=>f.id==="qa043-text")');assert.equal(await evaluate('Pipi.getState().messages.some(m=>m.id==="qa043-source")'),true);assert.equal(await route(),'favorites');assert.equal(await evaluate('!!document.querySelector(".favorite-detail")'),false);
    await fill('#favorite-search','');await click('[data-favorite-id=qa043-orphan]');await click('#favorite-more');await button('查看来源');await wait('document.querySelector("#toast").textContent.includes("原消息")');assert.equal(await route(),'favorites');await wait('!!document.querySelector(".favorite-detail")');await close();await snap('favorites-after-delete');
  }));

  await check('v043 profile subpages save cancel literal text and browser back one layer',async()=>guarded('profile',async()=>{
    await root();await click('[data-nav=profile]');
    for(const [action,name,value] of [['profile-name','name','QA043 Profile'],['profile-wechatId','wechatId','qa043_wechat']]){const before=await evaluate('Pipi.getState().profile['+JSON.stringify(name)+']');await click('[data-action='+action+']');await fill('[name='+name+']',value);await key('Escape');assert.equal(await evaluate('Pipi.getState().profile['+JSON.stringify(name)+']'),before);await click('[data-action='+action+']');await fill('[name='+name+']',value);await click('.modal-submit');await wait('!document.querySelector(".page-editor")');assert.equal(await evaluate('Pipi.getState().profile['+JSON.stringify(name)+']'),value);}
    await click('[data-action=profile-more]');assert.equal(await route(),'profile-more');for(const [name,value] of [['region','QA region'],['bio','<img src=x onerror=globalThis.__qa043Xss=1>']]){await click('[data-action=profile-'+name+']');await fill('[name='+name+']',value);await click('.modal-submit');await wait('!document.querySelector(".page-editor")');assert.equal(await evaluate('Pipi.getState().profile['+JSON.stringify(name)+']'),value);}
    assert.equal(await evaluate('globalThis.__qa043Xss'),undefined);await snap('profile-more');await back();assert.equal(await route(),'profile');
    await click('[data-action=profile-name]');await fill('[name=name]','BACK_DISCARDED');await evaluate('history.back()');await wait('!document.querySelector(".page-editor")');assert.equal(await route(),'profile');assert.equal(await evaluate('Pipi.getState().profile.name'),'QA043 Profile');await back();assert.equal(await route(),'me');
  }));

  await check('v043 settings routes and unavailable controls retain navigation and give honest feedback',async()=>guarded('settings',async()=>{
    await settings();for(const [action,destination] of [['providers','providers'],['personas','personas'],['role-manager','role-manager'],['backup','backup'],['about','about']]){await click('[data-action='+action+']');assert.equal(await route(),destination);await snap('settings-'+destination);await back();assert.equal(await route(),'settings');}
    await root();await click('[data-nav=profile]');for(const action of ['coming-profile-pat','coming-profile-qr','coming-beans','coming-address']){await click('[data-action='+action+']');await wait('document.querySelector("#toast").classList.contains("visible")');assert.match(await evaluate('document.querySelector("#toast").textContent'),/暂未|尚未/);assert.equal(await route(),'profile');}
    await chat();await click('[data-action=toggle-panel]');
    const tools=()=>evaluate('[...document.querySelectorAll(".compose-panel button:enabled")].map(e=>e.dataset.action)');
    assert.deepEqual(await tools(),['upload-chat-image','chat-redpacket','dictation','chat-transfer','favorites']);
    await snap('chat-tools');
    await click('[data-action=more-next]');await wait('!!document.querySelector(".compose-panel [data-action=coming-contact-card]")');
    assert.deepEqual(await tools(),['coming-contact-card']);
    await click('[data-action=coming-contact-card]');await wait('!!document.querySelector("[data-entry-friend]")');
    await click('[data-entry-friend]');await wait('!!document.querySelector("[data-entry-copy]")');
    assert.equal(await route(),'chat');await close();await close();
  }));

  await check('v043 provider tabs retain separate unsaved drafts and late model list stays with origin',async()=>guarded('providers',async()=>{
    await settings();await click('[data-action=providers]');await click('[data-capability=chat]');await fill('#provider-form [name=mode]','custom');await fill('#provider-form [name=baseUrl]','https://qa043.invalid/v1');await fill('#provider-form [name=model]','QA043_CHAT_DRAFT');await fill('#provider-form [name=key]','QA043_FAKE_DRAFT_KEY');await click('[data-capability=vision]');await fill('#provider-form [name=model]','QA043_VISION_DRAFT');await click('[data-capability=chat]');assert.equal(await evaluate('document.querySelector("#provider-form [name=model]").value'),'QA043_CHAT_DRAFT');assert.equal(await evaluate('document.querySelector("#provider-form [name=key]").value'),'QA043_FAKE_DRAFT_KEY');
    let pending;await mock('*/api/providers/models',p=>{pending=p.requestId;});await click('[data-action=list-models]');await wait('document.querySelector("#provider-result").textContent.includes("正在")');for(let i=0;i<50&&!pending;i++)await delay(30);assert.ok(pending);await click('[data-capability=vision]');await fulfill(pending,200,{models:['LATE_CHAT_MODEL']});await delay(200);assert.equal(await evaluate('document.querySelector("#provider-form [name=model]").value'),'QA043_VISION_DRAFT');assert.equal(await evaluate('document.querySelector("#provider-result").textContent.includes("LATE_CHAT_MODEL")'),false);await snap('provider-isolated-drafts');
  },unmock));

  await check('v043 sending in one chat cannot erase another role draft or reopen its panel',async()=>guarded('chat-race',async()=>{
    await fixture(`b.state.roles[1].hidden=false;`);const peer=await evaluate('Pipi.getState().roles[1].id');await chat(peer);await fill('#compose-text','QA043_PEER_DRAFT');await chat(role);await fill('#compose-text','QA043_DELAYED_SEND');let pending;await mock('*/api/chat',p=>{pending=p.requestId;});await click('#compose-form [type=submit]');for(let i=0;i<50&&!pending;i++)await delay(30);assert.ok(pending);await back();await click('[data-open-chat="'+peer+'"]');assert.equal(await evaluate('document.querySelector("#compose-text").value'),'QA043_PEER_DRAFT');await fill('#compose-text','QA043_PEER_CHANGED_WHILE_SENDING');await command('Fetch.continueRequest',{requestId:pending});await wait('Pipi.getState().messages.some(m=>m.content==="QA043_DELAYED_SEND"&&m.status==="error")');await delay(120);assert.equal(await evaluate('document.querySelector("#compose-text").value'),'QA043_PEER_CHANGED_WHILE_SENDING');assert.equal(await evaluate('!!document.querySelector(".emoji-board")'),false);await snap('chat-async-peer-draft');await back();await click('[data-open-chat="'+peer+'"]');assert.equal(await evaluate('document.querySelector("#compose-text").value'),'QA043_PEER_CHANGED_WHILE_SENDING');
  },unmock));

  await check('v043 wallet recipient selection form note cancel and back follow one level',async()=>guarded('wallet-stack',async()=>{
    await root();await click('[data-action=services]');await click('[data-feature-view=wallet]');await wait('!!document.querySelector("#wallet-balance")');await click('#wallet-balance');await button('转账');await wait('!!document.querySelector(".wallet-recipients")');await snap('wallet-recipient-picker');await click('[data-wallet-person="'+role+'"]');await fill('[name=amount]','1.23');await click('#transfer-note-editor');await fill('#transfer-note-draft','DISCARD_NOTE');await key('Escape');assert.equal(await evaluate('document.querySelector("[name=amount]").value'),'1.23');assert.equal(await evaluate('document.querySelector("[name=note]").value'),'');await close();await wait('!!document.querySelector(".wallet-recipients")');await snap('wallet-form-return-picker');await close();await wait('!!document.querySelector(".wallet-balance-page")');await close();assert.equal(await route(),'wallet');
  }));

  await check('v043 receipt partial save retry commits each chosen draft exactly once',async()=>guarded('receipt-partial',async()=>{
    await root();await click('[data-action=services]');await click('[data-feature-view=ledger]');await click('[data-action=ledger-recognize],#ledger-recognize');let saves=0;const requests=[];await mock('*/api/*',async p=>{const u=new URL(p.request.url);if(u.pathname==='/api/ledger/recognize')return fulfill(p.requestId,200,{drafts:[{amountCents:101,type:'expense',category:'餐饮',date:'2026-11-14',merchant:'QA043_FIRST',note:''},{amountCents:202,type:'expense',category:'交通',date:'2026-11-14',merchant:'QA043_SECOND',note:''}]});if(u.pathname==='/api/action'){const data=JSON.parse(p.request.postData||'{}');if(data.type==='ledger.save'){requests.push(data.payload);if(++saves===2)return fulfill(p.requestId,503,{error:'QA043_SECOND_TRANSIENT_FAILURE'});}}return command('Fetch.continueRequest',{requestId:p.requestId});});await upload('#receipt-file');await wait('document.querySelectorAll(".receipt-draft").length===2');await snap('receipt-review');await click('.modal-submit');await wait('!!document.querySelector(".receipt-saved")&&document.querySelector(".modal-error").textContent.includes("QA043_SECOND")');assert.equal(await evaluate('Pipi.getState().ledger.filter(x=>x.merchant==="QA043_FIRST").length'),1);assert.equal(await evaluate('Pipi.getState().ledger.filter(x=>x.merchant==="QA043_SECOND").length'),0);await snap('receipt-partial-failure');await click('.modal-submit');await wait('!document.querySelector(".page-editor")');assert.equal(await evaluate('Pipi.getState().ledger.filter(x=>x.merchant==="QA043_FIRST").length'),1);assert.equal(await evaluate('Pipi.getState().ledger.filter(x=>x.merchant==="QA043_SECOND").length'),1);assert.deepEqual(requests.map(x=>x.merchant),['QA043_FIRST','QA043_SECOND','QA043_SECOND']);metrics.push({kind:'043-receipt-protocol-mock',recognition:'two explicit drafts',actions:requests.map(x=>x.merchant),oneTransientFailure:true});
  },unmock));

  await check('v043 cancelled receipt recognition cannot populate a later editor',async()=>guarded('receipt-late',async()=>{
    await root();await click('[data-action=services]');await click('[data-feature-view=ledger]');await click('[data-action=ledger-recognize],#ledger-recognize');let pending;await mock('*/api/ledger/recognize',p=>{pending=p.requestId;});await upload('#receipt-file');for(let i=0;i<50&&!pending;i++)await delay(30);assert.ok(pending);await close();await click('[data-action=ledger-recognize],#ledger-recognize');await fulfill(pending,200,{drafts:[{amountCents:999,type:'expense',category:'其他',date:'2026-11-14',merchant:'QA043_STALE',note:''}]});await delay(300);assert.equal(await evaluate('document.querySelectorAll(".receipt-draft").length'),0);assert.equal(await evaluate('document.querySelector("#receipt-status").textContent'),'');await snap('receipt-late-discarded');await close();
  },unmock));

  await check('v043 moment image preview returns to draft and partial audience validation persists selection',async()=>guarded('moment-compose',async()=>{
    await root('discover');await click('[data-action=moments]');await click('[data-action=compose-moment]');await fill('[name=content]','QA043_MOMENT_LITERAL <script>globalThis.__qa043Xss=2</script>');await fill('#moment-visibility','some');await click('.modal-submit');await wait('document.querySelector(".modal-error").textContent.includes("至少")');await click('#moment-audience [name=audience][value="'+role+'"]');await upload('#moment-image-input');await wait('!document.querySelector("#moment-preview-photo").hidden');await click('#moment-preview-photo');await wait('!!document.querySelector(".lightbox")');await key('Escape');await wait('!!document.querySelector("#moment-image-input")');assert.equal(await evaluate('document.querySelector("[name=content]").value.startsWith("QA043_MOMENT")'),true);assert.equal(await evaluate('document.querySelector('+JSON.stringify('#moment-audience [value="'+role+'"]')+').checked'),true);await snap('moment-audience-image-draft');await click('.modal-submit');await wait('!document.querySelector(".page-editor")');const item=await evaluate('Pipi.getState().moments.find(m=>m.content.startsWith("QA043_MOMENT"))');assert.deepEqual(item.visibility,[role]);assert.equal(item.image,png);assert.equal(await evaluate('globalThis.__qa043Xss'),undefined);await snap('moment-published-literal');
  }));

  await check('v043 comment browser back removes editor and never submits discarded text',async()=>guarded('moment-comment-back',async()=>{
    await root('discover');await click('[data-action=moments]');const id=await evaluate('Pipi.getState().moments[0].id');await click('[data-moment-id="'+id+'"] .moment-actions summary');await click('[data-comment="'+id+'"]');await fill('.moment-comment-bar [name=content]','QA043_DISCARDED_COMMENT');await evaluate('history.back()');await wait('document.querySelector("#view").dataset.route!=="moments"');assert.equal(await evaluate('!!document.querySelector(".moment-comment-bar")'),false);assert.equal(await evaluate('Pipi.getState().moments.some(m=>m.comments.some(c=>c.content==="QA043_DISCARDED_COMMENT"))'),false);await snap('moment-comment-back');
  }));
  await check('v043 rolePersona draft survives nested cancel Escape and Back with focus isolation',async()=>guarded('persona-stack',async()=>{
    await root('discover');
    await personaDraft({assert,click,fill,wait,evaluate,key,snap});
  }));

  await check('v043 receipt unchecked invalid draft does not block valid selected entry',async()=>guarded('receipt-excluded',async()=>{
    await root();await click('[data-action=services]');await click('[data-feature-view=ledger]');await click('#ledger-recognize');await mock('*/api/ledger/recognize',p=>fulfill(p.requestId,200,{drafts:[{amountCents:303,type:'expense',date:'2026-11-14',category:'其他',merchant:'QA043_INCLUDED'}, {amountCents:0,type:'expense',date:'2026-11-14',category:'其他',merchant:'QA043_EXCLUDED'}]}));await upload('#receipt-file');await wait('document.querySelectorAll(".receipt-draft").length===2');await click('[name=include-1]');await snap('receipt-excluded-invalid');await click('.modal-submit');await wait('!document.querySelector(".page-editor")');assert.equal(await evaluate('Pipi.getState().ledger.filter(x=>x.merchant==="QA043_INCLUDED").length'),1);assert.equal(await evaluate('Pipi.getState().ledger.some(x=>x.merchant==="QA043_EXCLUDED")'),false);
  },unmock));

  await check('v043 ledger delete confirmation restores unsaved edit and cancel makes no mutation',async()=>guarded('ledger-stack',async()=>{
    await root();await click('[data-action=services]');await click('[data-feature-view=ledger]');await click('#ledger-add');await fill('[name=amount]','4.56');await fill('[name=merchant]','QA043_LEDGER_EDIT');await click('.modal-submit');await wait('!document.querySelector(".page-editor")');const id=await evaluate('Pipi.getState().ledger.find(x=>x.merchant==="QA043_LEDGER_EDIT").id');await click('[data-ledger="'+id+'"]');await fill('[name=merchant]','UNSAVED_LEDGER_EDIT');await click('#ledger-delete');await key('Escape');await wait('!!document.querySelector("#ledger-delete")');assert.equal(await evaluate('document.querySelector("[name=merchant]").value'),'UNSAVED_LEDGER_EDIT');assert.equal(await evaluate('Pipi.getState().ledger.find(x=>x.id==='+JSON.stringify(id)+').merchant'),'QA043_LEDGER_EDIT');await snap('ledger-delete-cancel');await close();await click('[data-ledger="'+id+'"]');await click('#ledger-delete');await click('#alert-confirm');await wait('!Pipi.getState().ledger.some(x=>x.id==='+JSON.stringify(id)+')');assert.equal(await evaluate('!!document.querySelector(".page-editor")'),false);
  }));

  await check('v043 favorite audio plays by explicit click and stops when leaving media context',async()=>guarded('favorite-audio',async()=>{
    const pcm=Buffer.alloc(44+8000*2*12);pcm.write('RIFF',0);pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(1,22);pcm.writeUInt32LE(8000,24);pcm.writeUInt32LE(16000,28);pcm.writeUInt16LE(2,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40);const audio='data:audio/wav;base64,'+pcm.toString('base64');
    await fixture(`b.state.favorites.push({id:'qa043-voice',messageId:null,type:'voice',content:'QA043_AUDIO',createdAt:Date.now(),meta:{audio:${JSON.stringify(audio)},durationMs:12000,transcript:'QA043_AUDIO'}});`);await root();await click('[data-action=favorites]');await fill('#favorite-search','');await click('[data-favorite-kind=voice]');await click('[data-favorite-id=qa043-voice] [data-favorite-audio]');await wait('document.querySelector("[data-favorite-id=qa043-voice] [data-favorite-audio]").getAttribute("aria-pressed")==="true"');await evaluate('window.__qa043Audio=document.querySelector("[data-favorite-id=qa043-voice] audio")');await click('[data-favorite-id=qa043-voice] .favorite-source');await wait('!!document.querySelector(".favorite-detail")');assert.equal(await evaluate('window.__qa043Audio.paused'),true);await click('.favorite-detail [data-favorite-audio]');await wait('document.querySelector(".favorite-detail [data-favorite-audio]").getAttribute("aria-pressed")==="true"');await evaluate('window.__qa043DetailAudio=document.querySelector(".favorite-detail audio")');await click('#favorite-more');assert.equal(await evaluate('window.__qa043DetailAudio.paused'),true);await key('Escape');await wait('!!document.querySelector(".favorite-detail")');await snap('favorite-audio-return-from-more');await click('.favorite-detail [data-favorite-audio]');await wait('!document.querySelector(".favorite-detail audio").paused');await close();assert.equal(await evaluate('window.__qa043DetailAudio.paused'),true);await back();assert.equal(await route(),'me');
  }));

  await check('v043 role configuration memory lifecycle and binding cancellation retain hierarchy',async()=>guarded('role-config',async()=>{
    await settings();await click('[data-action=role-manager]');await click('[data-nav=role-config][data-arg="'+role+'"]');assert.equal(await route(),'role-config');await click('[data-action=bind-persona]');await snap('role-bind-persona');await close();assert.equal(await route(),'role-config');await click('[data-action=proactive]');await snap('role-proactive-settings');await close();await click('[data-action=memories]');assert.equal(await route(),'memories');await click('[data-action=add-memory]');await fill('[name=content]','QA043 <b>literal memory</b>');await click('.modal-submit');await wait('!document.querySelector(".page-editor")');const id=await evaluate('Pipi.getState().memories.find(m=>m.content.startsWith("QA043 ")).id');await click('[data-edit-memory="'+id+'"]');await fill('[name=content]','QA043 edited memory');await click('.modal-submit');await wait('!document.querySelector(".page-editor")');await click('[data-delete-memory="'+id+'"]');await key('Escape');assert.equal(await evaluate('Pipi.getState().memories.some(m=>m.id==='+JSON.stringify(id)+')'),true);await snap('role-memory-delete-cancel');await click('[data-delete-memory="'+id+'"]');await click('#alert-confirm');await wait('!Pipi.getState().memories.some(m=>m.id==='+JSON.stringify(id)+')');await back();assert.equal(await route(),'role-config');await back();assert.equal(await route(),'role-manager');await back();assert.equal(await route(),'settings');
  }));
  await check('v043 provider save keeps later edits and cannot overwrite another capability form',async()=>guarded('provider-save-race',async()=>{
    await settings();await click('[data-action=providers]');await click('[data-capability=chat]');await fill('#provider-form [name=mode]','custom');await fill('#provider-form [name=baseUrl]','https://qa043.invalid/v1');await fill('#provider-form [name=model]','QA043_SAVED_CHAT');await fill('#provider-form [name=key]','');let pending;await mock('*/api/action',p=>{const data=JSON.parse(p.request.postData||'{}');if(data.type==='settings.save')pending=p.requestId;else return command('Fetch.continueRequest',{requestId:p.requestId});});await click('#provider-form [type=submit]');for(let i=0;i<50&&!pending;i++)await delay(30);assert.ok(pending);await fill('#provider-form [name=model]','QA043_NEW_UNSAVED_AFTER_SUBMIT');await click('[data-capability=vision]');await fill('#provider-form [name=model]','QA043_VISION_DURING_SAVE');await command('Fetch.continueRequest',{requestId:pending});await wait('Pipi.getState().settings.providers.chat.model==="QA043_SAVED_CHAT"');assert.equal(await evaluate('document.querySelector("#provider-form [name=model]").value'),'QA043_VISION_DURING_SAVE');await click('[data-capability=chat]');assert.equal(await evaluate('document.querySelector("#provider-form [name=model]").value'),'QA043_NEW_UNSAVED_AFTER_SUBMIT');await snap('provider-save-keeps-newer-draft');
  },unmock));

  await check('v043 cancelled profile save completion cannot close a newer editor',async()=>guarded('profile-save-race',async()=>{
    await root();await click('[data-nav=profile]');await click('[data-action=profile-name]');await fill('[name=name]','QA043_SAVED_BEFORE_CANCEL');let pending;await mock('*/api/action',p=>{const data=JSON.parse(p.request.postData||'{}');if(data.type==='profile.save')pending=p.requestId;else return command('Fetch.continueRequest',{requestId:p.requestId});});await click('.modal-submit');for(let i=0;i<50&&!pending;i++)await delay(30);assert.ok(pending);await close();await click('[data-action=profile-name]');await fill('[name=name]','QA043_NEW_EDITOR_DRAFT');await command('Fetch.continueRequest',{requestId:pending});await wait('Pipi.getState().profile.name==="QA043_SAVED_BEFORE_CANCEL"');await delay(150);assert.equal(await evaluate('document.querySelector("[name=name]")?.value'),'QA043_NEW_EDITOR_DRAFT');await snap('profile-new-editor-after-old-save');await close();
  },unmock));
  await check('v043 backup actual download invalid JSON cancel confirmation and isolated restore',async()=>guarded('backup-ui',async()=>{
    const fs=require('node:fs/promises'),path=require('node:path');const downloads=path.join(out,'downloads');await fs.mkdir(downloads,{recursive:true});await command('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,eventsEnabled:true},null);await settings();await click('[data-action=backup]');await click('[data-action=download-backup]');let files=[];for(let i=0;i<100;i++){files=(await fs.readdir(downloads)).filter(n=>n.endsWith('.json'));if(files.length)break;await delay(50);}assert.equal(files.length,1,'actual browser download creates one JSON backup');const backup=JSON.parse(await fs.readFile(path.join(downloads,files[0]),'utf8'));assert.ok(backup.state.roles.length);assert.equal(JSON.stringify(backup).includes('Headless-only-password_2026!'),false);assert.equal(JSON.stringify(backup).includes('QA043_FAKE_DRAFT_KEY'),false);
    await evaluate('window.__qa043InputClick=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==="file"){window.__qa043FileInput=this;return;}return window.__qa043InputClick.call(this)}');
    const pick=async text=>{await click('[data-action=restore-backup]');await evaluate('(()=>{const d=new DataTransfer();d.items.add(new File(['+JSON.stringify(text)+'],"qa043-backup.json",{type:"application/json"}));window.__qa043FileInput.files=d.files;window.__qa043FileInput.dispatchEvent(new Event("change",{bubbles:true}));})()');};
    await pick('{invalid-json');await wait('document.querySelector("#toast").textContent.includes("JSON")');assert.equal(await evaluate('!!document.querySelector(".page-editor")'),false);const oldName=await evaluate('Pipi.getState().profile.name');backup.state.profile.name='QA043_RESTORED_UI';await pick(JSON.stringify(backup));await click('.modal-submit');assert.equal(await evaluate('Pipi.getState().profile.name'),oldName,'unchecked confirmation never restores');await close();assert.equal(await evaluate('Pipi.getState().profile.name'),oldName,'cancel never restores');
    await pick(JSON.stringify({...backup,version:999}));await click('[name=confirmed]');await click('.modal-submit');await wait('!!document.querySelector(".modal-error").textContent');assert.equal(await evaluate('Pipi.getState().profile.name'),oldName);await snap('backup-rejected');await close();await pick(JSON.stringify(backup));await click('[name=confirmed]');await snap('backup-confirmed-before-restore');await click('.modal-submit');await wait('document.querySelector("#view").dataset.route==="chats"&&Pipi.getState().profile.name==="QA043_RESTORED_UI"');await command('Page.reload');await wait('!!document.querySelector(".bottom-tabs")');assert.equal(await evaluate('Pipi.getState().profile.name'),'QA043_RESTORED_UI');metrics.push({kind:'043-backup-ui',actualDownloadedFile:files[0],inputSelection:'isolated synthetic File through actual reader/change handler',invalidJSON:true,invalidSchema:true,cancel:true,restoreReload:true});
  },async()=>{await evaluate('if(window.__qa043InputClick){HTMLInputElement.prototype.click=window.__qa043InputClick;delete window.__qa043InputClick;delete window.__qa043FileInput;}');}));

  await check('v043 logout cancellation wrong login and successful login keep server data',async()=>guarded('auth-ui',async()=>{
    const before=await evaluate('({name:Pipi.getState().profile.name,roles:Pipi.getState().roles.length,messages:Pipi.getState().messages.length})');await settings();await click('[data-action=logout]');await key('Escape');assert.equal(await route(),'settings');await click('[data-action=logout]');await click('#alert-confirm');await wait('!!document.querySelector("#auth-form")');await fill('[name=password]','WRONG_QA043_PASSWORD');await click('#auth-form [type=submit]');await wait('!!document.querySelector(".auth-error").textContent');await snap('login-wrong-password');await fill('[name=password]','Headless-only-password_2026!');await click('#auth-form [type=submit]');await wait('!!document.querySelector(".bottom-tabs")');assert.deepEqual(await evaluate('({name:Pipi.getState().profile.name,roles:Pipi.getState().roles.length,messages:Pipi.getState().messages.length})'),before);assert.equal(await evaluate('document.querySelector("#overlay").children.length'),0);await snap('login-restores-server-state');
  }));
  await check('v043 narrow modal actions remain one line and audience avatars remain square',async()=>guarded('narrow-modals',async()=>{
    const inspect=async label=>{await stable();const result=await evaluate('(()=>{const header=document.querySelector(".page-editor .modal-header"),h=header.getBoundingClientRect();return [...header.querySelectorAll("button")].filter(e=>e.getClientRects().length).map(e=>{const b=e.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(e);const text=range.getBoundingClientRect();return {label:e.textContent.trim(),x:b.x,right:b.right,y:b.y,bottom:b.bottom,header:{x:h.x,right:h.right,y:h.y,bottom:h.bottom},textHeight:text.height,font:parseFloat(getComputedStyle(e).fontSize)}})})()');for(const b of result){assert.ok(b.x>=b.header.x-1&&b.right<=b.header.right+1&&b.y>=b.header.y-1&&b.bottom<=b.header.bottom+1,label+' button bounds '+JSON.stringify(b));if(b.label)assert.ok(b.textHeight<=b.font*1.6,label+' button label wraps '+JSON.stringify(b));}metrics.push({kind:'043-modal-header-geometry',label,result});await snap(label);};
    for(const width of [320,390]){await command('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor,mobile:true});await root();await click('[data-action=services]');await click('[data-feature-view=ledger]');await click('#ledger-recognize');await inspect('modal-receipt-'+width);await close();await click('#ledger-add');await inspect('modal-ledger-'+width);await close();await root('discover');await click('[data-action=moments]');await click('[data-action=compose-moment]');await fill('#moment-visibility','some');const avatars=await evaluate('[...document.querySelectorAll("#moment-audience .avatar")].map(e=>{const r=e.getBoundingClientRect();return {width:r.width,height:r.height}})');assert.ok(avatars.length>=2);assert.ok(avatars.every(a=>a.width===32&&a.height===32),'audience avatars may not flex-grow '+JSON.stringify(avatars));await inspect('modal-moment-audience-'+width);await close();}
  },async()=>{await command('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor,mobile:true});}));
  await check('v043 startup error retry and expired-session response clear old modal state',async()=>guarded('connection-auth-error',async()=>{
    await mock('*/api/status',p=>fulfill(p.requestId,503,{error:'QA043_OFFLINE_STATUS'}));await command('Page.reload');await wait('!!document.querySelector("#retry-boot")');assert.match(await evaluate('document.querySelector("#view").textContent'),/无法连接/);await snap('startup-offline');await unmock();await click('#retry-boot');await wait('!!document.querySelector(".bottom-tabs")');await root();await click('[data-nav=profile]');await click('[data-action=profile-name]');await fill('[name=name]','QA043_MUST_NOT_SAVE_401');await mock('*/api/action',p=>fulfill(p.requestId,401,{error:'QA043_SESSION_EXPIRED'}));await click('.modal-submit');await wait('!!document.querySelector("#auth-form")');assert.equal(await evaluate('document.querySelector("#overlay").children.length'),0);assert.equal(await evaluate('Pipi.getState()'),null);await unmock();await fill('[name=password]','Headless-only-password_2026!');await click('#auth-form [type=submit]');await wait('!!document.querySelector(".bottom-tabs")');assert.notEqual(await evaluate('Pipi.getState().profile.name'),'QA043_MUST_NOT_SAVE_401');await snap('expired-session-recovered');
  },unmock));
  await root('chats');
};
