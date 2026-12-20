// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {appSource,appFunction,installChatFixture}=require('./fixtures/app-source.cjs');
const failedKey='pipi.tab.failed',commentsKey='pipi.tab.comments',scope='a'.repeat(64);
const draft=requestId=>({roleId:'alice',requestId,text:'文字'+requestId});
const comment=JSON.stringify(['post','']);
function section(source,start,end){
  const from=source.indexOf(start),to=source.indexOf(end,from);
  assert.ok(from>=0&&to>from,start);
  return source.slice(from,to);
}
function recovery(storage=new Map(),session=scope){
  const failed=new Map(),comments=new Map(),notices=[];
  const page=vm.createContext({
    failed,commentDrafts:comments,window:{Pipi:{toast:text=>notices.push(text)}},
    sessionStorage:{
      getItem:key=>storage.get(key),removeItem:key=>storage.delete(key),
      setItem(key,value){
        if(page.fault)throw Object.assign(new Error('storage'),{name:page.fault});
        storage.set(key,value);
      }
    }
  });
  const source=fs.readFileSync(require.resolve('../public/features.js'),'utf8');
  vm.runInContext(section(source,'  const recoveryKeys=','  let closeComment')+';globalThis.reset=resetDrafts;',page);
  page.restoreDrafts(session,failed);
  return {page,failed,comments,storage,notices};
}
for(const fault of ['QuotaExceededError','SecurityError'])test('A4 F-05 '+fault+' preserves only the last saved same-session messages and comments',()=>{
  const f=recovery();
  f.failed.set('one',draft('one'));f.comments.set(comment,{text:'旧评论'});
  f.page.saveDrafts('failed');f.page.saveDrafts('comments');
  const saved=[...f.storage];
  f.page.fault=fault;
  f.failed.set('two',draft('two'));f.comments.get(comment).text='新评论';
  f.page.saveDrafts('failed');f.page.saveDrafts('comments');f.page.saveDrafts('comments');
  assert.equal(f.failed.size,2);assert.deepEqual([...f.storage],saved);
  assert.equal(f.notices.filter(text=>text.includes('评论')).length,1,'do not toast on every keystroke');
  const next=recovery(f.storage);
  assert.deepEqual([...next.failed.keys()],['one']);assert.equal(next.comments.get(comment).text,'旧评论');
  f.page.restoreDrafts('b'.repeat(64),f.failed);
  assert.equal(f.failed.size+f.comments.size+f.storage.size,0);
});
test('A4 F-05 removal and logout still clear saved rows during quota failure',()=>{
  const f=recovery();
  f.failed.set('one',draft('one'));f.comments.set(comment,{text:'评论'});
  f.page.saveDrafts('failed');f.page.saveDrafts('comments');
  f.page.fault='QuotaExceededError';
  f.failed.set('two',draft('two'));f.failed.delete('one');f.page.saveDrafts('failed');
  assert.equal(f.storage.has(failedKey),false);assert.equal(f.storage.has(commentsKey),true);
  f.page.reset();assert.equal(f.storage.size+f.comments.size+f.failed.size,0);
});
test('A4 F-05 when the larger snapshot cannot fit, a receipt removes only its own saved row',()=>{
  const f=recovery();
  for(const id of ['one','two'])f.failed.set(id,draft(id));
  f.page.saveDrafts('failed');
  const limit=f.storage.get(failedKey).length;
  f.page.sessionStorage.setItem=(key,value)=>{
    if(value.length>limit)throw Object.assign(Error('full'),{name:'QuotaExceededError'});
    f.storage.set(key,value);
  };
  f.failed.set('three',{...draft('three'),text:'长'.repeat(500)});
  f.page.saveDrafts('failed');f.failed.delete('one');f.page.saveDrafts('failed');
  assert.deepEqual([...recovery(f.storage).failed.keys()],['two']);
  f.page.restoreDrafts('',f.failed);assert.equal(f.storage.size+f.failed.size,0);
});
test('A4 F-05 old snapshots recover valid rows only, with no foreign images or damaged records',()=>{
  const storage=new Map([[failedKey,JSON.stringify({scope,rows:[draft('ok'),{...draft('bad'),image:'https://invalid.example/a.png'},null]})],
    [commentsKey,JSON.stringify({scope,rows:[['not-json','坏行'],[comment,'旧评论']]})]]);
  const f=recovery(storage);
  assert.deepEqual([...f.failed.keys()],['ok']);assert.equal(f.comments.get(comment)?.text,'旧评论');
  storage.set(failedKey,'{');storage.set(commentsKey,JSON.stringify({scope:'b'.repeat(64),rows:[[comment,'他人']]}));
  const next=recovery(storage);assert.equal(next.failed.size+next.comments.size+storage.size,0);
});

function coldChat(){
  const requests=[],notices=[],load=Promise.withResolvers();
  let reads=0;
  const c=vm.createContext({
    state:null,window:{},authEpoch:1,sessionScope:scope,sessionWritable:()=>true,route:{name:'chat',arg:'alice'},
    overlay:{querySelector:()=>null},view:{querySelector:()=>null},document:{activeElement:null},toastEl:{},
    toast:text=>notices.push(text),explainMissingModel:()=>notices.push('缺配置'),refresh(){},updateComposer(){},
    roleById:id=>c.state.roles.find(r=>r.id===id),quotedMessage:()=>null,api:async(url,body)=>{requests.push({url,body});return {};},
    receiveState:next=>{if(next)c.state=next;},actionSheet:(_,actions)=>c.menu=actions,
    composeText:'保留草稿',composeImage:'',composeImageMeta:null,composeStickerId:'',quoteId:'',chatImageSequence:1,
    panel:'',composeComposing:false,recordingSession:null,processingImage:null,imageVariants:true,
    pendingSends:new Map(),pendingStickers:new Set(),failedSends:new Map(),chatScrolls:new Map(),drafts:new Map(),
    composerHistories:new Map(),crypto:require('node:crypto').webcrypto,uploadImageData:async value=>value
  });
  installChatFixture(c);
  c.outbox=require('./fixtures/app-source.cjs').installOutboxFixture(c);
  const state={...c.state,roles:[{id:'alice'},{id:'bob'}],stickers:[{id:'sticker',image:'/api/media/'+'e'.repeat(32)+'.png'}]};
  c.state={...state,settings:{ai:{assign:{},cachedChatReady:true}}};
  c.window.PipiStateSync={needsMetadata:()=>!c.state?.settings?.ai?.assign?.chat,ensureMetadata:()=>{reads++;return load.promise;}};
  vm.runInContext(['needsChatModel','canSendComposerDraft'].map(n=>appFunction(n,'app')).join('\n')+
    section(appSource(),'  function showPendingSend(','  async function retryMessage('),c);
  return {c,requests,notices,state,load,reads:()=>reads};
}
test('A4 F-20 concurrent cold retries load once and preserve the original request ID and independent draft',async()=>{
  const f=coldChat(),{c}=f;
  c.failedSends.set('one',draft('one'));c.outbox.set('one',c.failedSends.get('one'));c.openFailedSend('one');
  const first=c.menu[0].run(),second=c.menu[0].run();
  assert.equal(c.failedSends.size,1);assert.equal(f.requests.length,0);
  f.load.resolve({state:f.state});await Promise.all([first,second]);
  assert.equal(f.reads(),1);assert.deepEqual(f.requests.map(r=>r.body.requestId),['one']);
  assert.equal(c.composeText,'保留草稿');assert.equal(c.failedSends.size,0);assert.deepEqual(f.notices,[]);
});
test('A4 F-20 cold send rejects changed accounts, friends, draft, media selection and stale failed rows',async()=>{
  for(const mutation of ['account','scope','friend','text','image','sequence','receipt','sticker','offline','lookup']){
    const f=coldChat(),{c}=f;
    c.failedSends.set('one',draft('one'));c.outbox.set('one',c.failedSends.get('one'));c.openFailedSend('one');
    const task=mutation==='receipt'?c.menu[0].run():mutation==='sticker'?c.sendSticker(f.state.stickers[0]):c.sendMessage();
    assert.equal(f.reads(),1,mutation);
    if(mutation==='account')c.authEpoch++;
    if(mutation==='scope')c.sessionScope='b'.repeat(64);
    if(mutation==='friend')c.route={name:'chat',arg:'bob'};
    if(mutation==='text')c.composeText='新草稿';
    if(mutation==='image')c.composeImage='new.png';
    if(mutation==='sequence')c.chatImageSequence++;
    if(mutation==='receipt')c.failedSends.clear();
    if(mutation==='sticker')f.state.stickers=[];
    if(mutation==='offline')c.sessionWritable=()=>false;
    if(mutation==='lookup')f.load.reject(Error('读取失败'));else f.load.resolve({state:f.state});
    await task;
    assert.equal(f.requests.length,0,mutation);assert.equal(c.composeText,mutation==='text'?'新草稿':'保留草稿');
    assert.deepEqual(f.notices,mutation==='lookup'?['读取失败']:[],mutation);
  }
});
test('A4 F-20 cold sticker double-tap sends only the selected sticker and keeps composer text',async()=>{
  const f=coldChat(),{c}=f;
  const tasks=[c.sendSticker(f.state.stickers[0]),c.sendSticker(f.state.stickers[0])];
  f.load.resolve({state:f.state});await Promise.all(tasks);
  assert.equal(f.reads(),1);assert.deepEqual(f.requests.map(r=>[r.body.text,r.body.stickerId]),[['','sticker']]);
  assert.equal(c.composeText,'保留草稿');
});
test('A4 F-22 media expiring after confirmation opened blocks retry without discarding text',async()=>{
  const f=coldChat(),{c}=f;c.state=f.state;c.retryingMessages=new Set();c.CSS={escape:id=>id};
  vm.runInContext(appFunction('retryMessage','app'),c);
  for(const type of ['text','image','voice']){
    const m={id:'one',roleId:'alice',sender:'user',status:'error',type,content:type==='text'?'原文':'',meta:{expired:{kind:type==='voice'?'voice':'image'}}};
    c.state.messages=[m];await c.retryMessage(m.id);
    assert.equal(f.requests.length,0,type);assert.match(f.notices.at(-1),/过期/);
    if(type==='text')assert.equal(m.content,'原文');
  }
});
test('A4 F-20 missing confirmation code cannot trigger a retry or silently succeed',()=>{
  const errors=[],sent=[],button={dataset:{retry:'one'}};
  const context=vm.createContext({
    root:{querySelectorAll:()=>[button]},console:{error:value=>errors.push(value)},
    retryMessage:id=>sent.push(id)
  });
  vm.runInContext(section(appSource('chat-actions'),"    root.querySelectorAll('[data-retry]')","    root.querySelectorAll('[data-expired-send]')"),context);
  button.onclick();
  assert.deepEqual(sent,[]);assert.match(errors[0],/确认/);
});

test('A4 F-20 multi-image confirmation checks the selection before upload and never consumes the composer',async()=>{
  for(const change of ['none','friend','account','selection','cancel','unconfigured']){
    const {c,load,state,requests,reads,notices}=coldChat();
    const uploads=[],files=[{name:'a'},{name:'b'}];
    let confirm,open=true;
    c.deps=c;c.confirmDialog=(_,__,callback)=>confirm=callback;
    c.prepareChatImage=async file=>{uploads.push(file.name);return {image:file.name};};
    vm.runInContext(section(appSource('media-upload'),'  let sendingDesktopImages=','  function currentMediaMessage('),c);
    await c.sendDesktopImages(files,'alice',1);
    const first=confirm(()=>open),second=confirm(()=>open);
    assert.equal(reads(),1);assert.equal(uploads.length,0);
    if(change==='friend')c.route={name:'chat',arg:'bob'};
    if(change==='account')c.authEpoch++;
    if(change==='selection')files[1]={name:'new'};
    if(change==='cancel')open=false;
    if(change==='unconfigured')state.settings.ai.assign.chat='';
    load.resolve({state});await Promise.all([first,second]);
    assert.deepEqual(uploads,change==='none'?['a','b']:[],change);
    assert.equal(new Set(requests.map(r=>r.body.requestId)).size,uploads.length);
    assert.deepEqual(requests.map(r=>r.body.image),uploads);assert.equal(c.composeText,'保留草稿');
    assert.deepEqual(notices,change==='unconfigured'?['缺配置']:[]);
  }
});

// Use the project's existing browser environment. The app, HTTP routes,
// image uploads, storage and restart are real. Only provider output and
// the two intentionally lost chat submissions are simulated.
test('A4 F-05/F-20/F-22 browser recovery, cold retries, reselecting images and restart',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:90000
},async t=>{
  // Advance only the limiter clock between independent user sessions. This
  // keeps the real burst limits within a session and avoids wall-clock sleeps.
  const limits=require('../lib/request-limits.cjs'),createLimits=limits.create;
  let elapsed=0;
  t.mock.method(limits,'create',()=>createLimits({now:()=>Date.now()+elapsed}));
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
  const R=require('../lib/engine/registry.cjs'),Models=require('../lib/engine/models.cjs');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-a4-'));
  let app,browser;
  t.after(async()=>{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-a4-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const s=S.initial(),baseUrl='https://isolated.invalid/v1';
  for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(s,mod.id,{enabled:false});
  for(const name of ['小甲','小乙'])S.apply(s,'role.save',{name,outreachEnabled:false,momentsAutoEnabled:false});
  const [a,b]=s.roles,failed={status:'error',error:'暂时无法回复'};
  s.moments=[{id:'post',authorId:a.id,content:'评论测试',createdAt:Date.now(),comments:[],likes:[],visibility:'all',images:[],mentions:[]}];
  Object.assign(s.settings.ai,{
    sources:[{id:'sim',template:'custom',name:'隔离模型',key:crypto.randomUUID(),baseUrl}],
    models:[{id:'x',model:'synthetic-chat',kind:'chat',capabilities:['text','image'],sourceId:'sim',maxContextTokens:32000,extraBody:{}}],
    assign:{...s.settings.ai.assign,chat:'x'}
  });
  Models.migrate(s);
  const text=S.message(s,a,'user','旧文字','text',failed),expired={kind:'image',at:Date.now()};
  const mixed=S.message(s,a,'user','过期图片的原文','text',{...failed,meta:{expired}});
  const picture=S.message(s,a,'user','','image',{...failed,meta:{expired}});
  const provider=t.mock.method(require('../lib/providers.cjs'),'request',async()=>({choices:[{message:{content:'收到'}}]}));
  const start=async port=>{
    app=createApp({dataDir:dir,port,host:'127.0.0.1',initialState:()=>s,mediaTimers:false,providerUrlAllowlist:[baseUrl]});
    return (await app.listen()).port;
  };
  const port=await start(0),base='http://127.0.0.1:'+port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  const setup=await ctx.request.post(base+'/api/setup',{headers:{origin:base},data:{password:crypto.randomUUID(),displayName:'隔离测试'}});
  assert.equal(setup.status(),200);
  const page=await ctx.newPage(),errors=[],calls=[],uploads=[],retries=[];
  page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    if(location.protocol!=='http:')return;
    localStorage.setItem('pipi.first-use-notice.seen','1');
    localStorage.setItem('pipi.appearance.skin','classic');
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(...args){
      if(window.quota&&this.name==='outbox')throw new DOMException('test','QuotaExceededError');
      return add.apply(this,args);
    };
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(window.quota===key)throw new DOMException('test','QuotaExceededError');
      return set.call(this,key,value);
    };
  });
  await page.route('**/api/chat/send',route=>{
    calls.push(route.request().postDataJSON());
    if(calls.length===1)return route.fulfill({status:400,json:{error:'模拟发送失败'}});
    return route.continue();
  });
  page.on('request',r=>{
    if(r.method()!=='POST')return;
    if(r.url()===base+'/api/chat/retry')retries.push(r.postDataJSON().messageId);
    if(r.url()===base+'/api/media/upload')uploads.push(r.method());
  });
  const loc=sel=>page.locator(sel).first(),input=loc('#compose-text'),send=loc('#compose-form button[type=submit]');
  const shot=async name=>{if(process.env.PIPI_A4_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_A4_SHOTS,name+'.png')});};
  const open=async()=>{
    await page.goto(base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(id=>Pipi.showView('chat',id),a.id);
    await loc('#chat-messages[data-scroll-ready=true]').waitFor();
  };
  const reload=async()=>{
    elapsed+=61000;
    await page.evaluate(async()=>{PipiPageState.flush();await PipiStateSync.client.persist();});
    await open();assert.equal(await page.evaluate(()=>PipiStateSync.needsMetadata()),true);
  };
  const double=locator=>locator.evaluate(el=>{el.click();el.click();});
  const menu=async id=>loc('[data-bubble="'+id+'"]').dispatchEvent('contextmenu');
  const waitMessage=id=>page.waitForFunction(id=>Pipi.getState().messages.some(m=>m.clientRequestId===id&&m.status==='sent'),id);
  await open();
  await input.fill('旧草稿');await send.click();await loc('[data-failed-send]').waitFor();
  await page.evaluate(key=>{window.quota=key;},failedKey);
  await input.fill('新草稿');await send.click();await page.getByText(/本机存储不可用或空间不足/).waitFor();
  assert.equal(await input.innerText(),'新草稿');assert.equal(calls.length,1);await shot('quota');
  await reload();
  assert.equal(await page.locator('[data-failed-send]').count(),1);
  await loc('[data-failed-send="'+calls[0].requestId+'"]').click();
  await page.getByRole('button',{name:'重试',exact:true}).click();
  await waitMessage(calls[0].requestId);
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),failedKey),null);
  await reload();
  for(const row of [mixed,picture]){
    assert.equal(await page.locator('[data-retry="'+row.id+'"]').count(),0);
    await loc('[data-expired-send="'+row.id+'"]').click();
    await loc('[data-sheet="0"]').click();await page.getByText(/图片已过期，请重新选图发送/).waitFor();
    await menu(row.id);
    assert.equal(await page.getByRole('menuitem',{name:'重试回复'}).count(),0);
    if(row===mixed){await page.getByRole('menuitem',{name:'复制'}).waitFor();await shot('expired');}
    await loc('.menu-dismiss').click({position:{x:5,y:5}});
  }
  assert.equal(calls.length,2);assert.equal(retries.length,0);
  const badge=loc('[data-retry="'+text.id+'"]');
  // Exercise a server that does not yet inline chat metadata on a cold resume.
  const legacySync=route=>route.continue({headers:{...route.request().headers(),'x-pipi-chat-metadata':'0'}});
  await page.route('**/api/sync*',legacySync);
  await reload();
  await page.unroute('**/api/sync*',legacySync);
  assert.equal(await page.evaluate(()=>typeof Pipi.getState().settings?.ai?.assign?.chat),'undefined');
  const gate=Promise.withResolvers(),waiting=Promise.withResolvers();
  await page.route(base+'/api/sync',async route=>{waiting.resolve();await gate.promise;await route.continue();},{times:1});
  await badge.click();await loc('[data-sheet="0"]').click();
  const watchdog=setTimeout(()=>waiting.reject(Error('metadata unavailable '+JSON.stringify({calls,retries,errors}))),6000);
  try{await waiting.promise;}finally{clearTimeout(watchdog);}
  await page.evaluate(id=>Pipi.showView('chat',id),b.id);gate.resolve();
  await page.waitForFunction(id=>document.querySelector('#view').dataset.chatRole===id&&!PipiStateSync.needsMetadata(),b.id);
  assert.equal(await page.locator('#alert-confirm').count(),0);
  assert.equal(retries.length,0);
  await reload();await menu(text.id);await page.getByRole('menuitem',{name:'重试回复'}).click();
  await page.getByRole('button',{name:'重试回复',exact:true}).waitFor();
  assert.deepEqual(retries,[],'the menu does not submit');
  await loc('.overlay-mask').click({position:{x:5,y:5}});
  await reload();await badge.click();await loc('[data-sheet="0"]').waitFor();
  assert.deepEqual(await page.locator('.sheet-action').allInnerTexts(),['重试回复','编辑','删除']);
  assert.deepEqual(retries,[]);await shot('retry');await double(loc('[data-sheet="0"]'));
  await page.waitForFunction(id=>Pipi.getState().messages.some(m=>m.id===id&&m.status==='sent'),text.id);
  assert.deepEqual(retries,[text.id]);
  await reload();await page.setViewportSize({width:1280,height:900});
  await input.fill('独立草稿');
  const png=fs.readFileSync(path.join(__dirname,'../public/icons/pipi-192.png'));
  await input.evaluate((node,data)=>{
    const dt=new DataTransfer(),bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
    for(const name of ['a.png','b.png'])dt.items.add(new File([bytes],name,{type:'image/png'}));
    node.dispatchEvent(new DragEvent('drop',{dataTransfer:dt,bubbles:true,cancelable:true}));
  },png.toString('base64'));
  await loc('#alert-confirm').waitFor();assert.equal(uploads.length,0);
  // Several sequential media uploads can wait for the upload rate limit.
  await double(loc('#alert-confirm'));await loc('#alert-confirm').waitFor({state:'detached',timeout:30000});
  assert.equal(calls.length,4);assert.notEqual(calls[2].requestId,calls[3].requestId);
  assert.ok(calls.slice(2).every(r=>r.roleId===a.id&&r.image&&r.thumb&&!r.text));
  assert.equal(await input.innerText(),'独立草稿');await shot('multi');
  elapsed+=61000;
  await input.fill(mixed.content);
  await loc('#chat-image-file').setInputFiles({name:'new.png',mimeType:'image/png',buffer:png});
  await loc('.compose-image-preview:not([role])').waitFor();await send.click();
  await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.content==='过期图片的原文'&&m.meta?.image&&m.status==='sent'),null,{timeout:30000});
  assert.equal(calls.length,5);assert.equal(calls[4].text,mixed.content);assert.ok(calls[4].image);
  assert.ok(provider.mock.callCount()>0);
  await page.goto('about:blank');await app.close();app=null;
  await start(port);await open();
  elapsed+=61000; // The independent audit request has its own time window.
  // Display checkpoints deliberately omit clientRequestId. Verify receipts
  // on the restarted server, then match each corresponding UI message ID.
  const response=await ctx.request.get(base+'/api/messages?roleId='+a.id);
  assert.equal(response.status(),200);
  const rows=(await response.json()).messages.filter(m=>m.sender==='user');
  for(const r of calls.slice(1))assert.equal(rows.filter(m=>m.clientRequestId===r.requestId).length,1);
  await page.waitForFunction(ids=>ids.every(id=>Pipi.getState().messages.some(m=>m.id===id)),rows.map(m=>m.id));
  assert.equal(rows.find(m=>m.id===mixed.id).content,mixed.content);
  assert.ok(rows.find(m=>m.id===mixed.id).meta.expired);
  assert.equal(rows.find(m=>m.id===text.id).status,'sent');
  assert.equal(await page.locator('[data-failed-send]').count(),0);
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(async roleId=>{
    await Pipi.ensureMetadata();
    await Pipi.act('memory.save',{roleId,content:'隔离测试记忆'});
    Pipi.showView('memories',roleId);
  },a.id);
  const checkDelete=async(selector,name,description)=>{
    await loc(selector).click();
    assert.equal(await loc('#alert-title').innerText(),'删除这条记忆？');
    assert.equal(await loc('#alert-description').innerText(),description);
    await shot(name);await loc('.alert-actions [data-close]').click();
    await page.getByText('隔离测试记忆',{exact:true}).first().waitFor();
  };
  await checkDelete('[data-lm-delete]','delete-memory','删除后 TA 将不再从共同记忆里读取这条记录。');
  // Exercise app.js's fallback renderer in the absence of the engine page.
  await page.evaluate(()=>{
    const render=PipiEngine.render;
    try{PipiEngine.render=()=>null;Pipi.refresh();}finally{PipiEngine.render=render;}
  });
  await checkDelete('[data-delete-memory]','delete-memory-legacy','删除后将不再向角色提供这条记忆。');
  const bar=loc('.moment-comment-bar textarea');
  const commentEditor=async()=>{
    await page.evaluate(()=>Pipi.showView('moments'));
    await loc('[data-moment-id="post"] .moment-actions summary').click();
    await loc('[data-comment="post"]:not([data-reply-to])').click();
    await bar.waitFor();
  };
  await commentEditor();await bar.fill('已保存评论');
  await page.evaluate(key=>{window.quota=key;},commentsKey);
  await bar.fill('写满后的新评论');await page.getByText(/浏览器存储空间不足，评论/).waitFor();
  await open();await commentEditor();assert.equal(await bar.inputValue(),'已保存评论');
  await loc('.moment-comment-bar [type=submit]').click();await bar.waitFor({state:'detached'});
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),commentsKey),null);
  await commentEditor();await bar.fill('退出时清理');await bar.press('Escape');
  await page.evaluate(()=>Pipi.showView('settings'));
  await loc('[data-action=logout]').click();await loc('#alert-confirm').click();await loc('#auth-form').waitFor();
  assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),commentsKey),null);
  assert.deepEqual(errors,[]);
});
