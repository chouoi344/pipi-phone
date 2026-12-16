// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const FixtureState=require('./fixtures/stored-state.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),{incrementUnread}=require('../lib/state/messages.cjs');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),activationFixture=require('./fixtures/skin-activation.cjs');
const fingerprints=()=>{
 const io=require('node:fs'),root=path.join(__dirname,'..'),files=['public/app.js','public/features.js','public/android-page.js','public/state-sync.js','public/life-ui.js','public/android-page.css','public/global-ui.css','public/index.html','scripts/build-assets.cjs'];
 for(const name of io.readdirSync(path.join(root,'src/web'),{recursive:true}))if(/\.(css|js)$/.test(name))files.push('src/web/'+name.replaceAll('\\','/'));
 return Object.fromEntries(files.map(file=>[file,require('node:crypto').createHash('sha256').update(io.readFileSync(path.join(root,file))).digest('hex')]));
};
const output=path.resolve(process.env.PIPI_ANDROID_NOTICE_OUTPUT||path.join(__dirname,'../test-results/android-notice'));
function inputDiagnostics(){
 const identities=new WeakMap();let sequence=0;const id=node=>{node=node?.closest?.('button')||node;if(!node)return 0;if(!identities.has(node))identities.set(node,++sequence);return identities.get(node);};
 window.__allEvents=[];window.__noticeEvents=[];window.__walletBackClicks=0;window.__backReplacements=[];
 const back=()=>document.querySelector('#overlay .modal-close');let previous=id(back());
 new MutationObserver(()=>{const current=id(back());if(current!==previous){__backReplacements.push({at:performance.now(),from:previous,to:current});previous=current;}}).observe(document.querySelector('#overlay'),{childList:true,subtree:true});
 for(const type of ['pointerdown','pointermove','pointerup','pointercancel','touchstart','touchmove','touchend','click','keydown'])document.addEventListener(type,event=>{
  const node=event.target.closest?.('button')||event.target,point=event.changedTouches?.[0]||event,hit=Number.isFinite(point.clientX)?document.elementFromPoint(point.clientX,point.clientY):null;
  const record={type,at:performance.now(),isTrusted:event.isTrusted,pointerType:event.pointerType,key:event.key,node:id(node),connected:node.isConnected,defaultPrevented:event.defaultPrevented,hit:id(hit),back:id(back()),target:node.outerHTML.slice(0,180)};
  __allEvents.push(record);setTimeout(()=>{record.defaultPrevented=event.defaultPrevented;record.connectedAfter=node.isConnected;},0);
  if(event.target.closest?.('.android-chat-notice'))__noticeEvents.push(record);
  if(type==='click'&&event.target.closest?.('#overlay .modal-close'))__walletBackClicks++;
 },true);
}
async function run(browser,skin,width){
 const sourceBefore=fingerprints();
 const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=S.initial();activationFixture.seedInstallation(dataDir);
 for(const name of ['钱包收件人','横幅好友甲','横幅好友乙'])S.apply(initial,'role.save',{name});initial.settings.modules.outreach={quietHoursEnabled:false};initial.settings.ai.sources=[{id:'notice-source',name:'隔离服务商',baseUrl:'',key:'',builtin:false,kinds:['chat']}];initial.stickers=[{id:'notice-sticker',name:'隔离表情',image:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}];
 // Capture the isolated server's commit callback for synthetic arrivals. Direct
 // SQLite replacement invalidates the sync journal and clears live banners.
 const createRuntime=Runtime.create;
 let app,commit;
 try{
   Runtime.create=options=>{commit=options.mutate;return createRuntime(options);};
   app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activationFixture.publicKey,moonPublicKey:activationFixture.moonPublicKey});
 }finally{Runtime.create=createRuntime;}
 await app.listen();const base='http://127.0.0.1:'+app.server.address().port;
 const mobile=width<844,engine=mobile?'Chromium Android UA bridge':'Chromium desktop touch';
 const c=await browser.newContext({viewport:{width,height:844},deviceScaleFactor:2,serviceWorkers:'block',hasTouch:true,isMobile:mobile,reducedMotion:'reduce',userAgent:mobile?'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36 PipiPhoneAndroid/1.0':undefined}),p=await c.newPage(),cdp=await c.newCDPSession(p),rows=[],errors=[];p.setDefaultTimeout(6000);p.on('pageerror',e=>errors.push(e.message));
 await c.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
 // Each gesture case starts a fresh navigation; browser-position restore has its own suite.
 await p.addInitScript(()=>sessionStorage.removeItem('pipi.browser-position'));
 const auth=await(await c.request.post(base+'/api/setup',{headers:{Origin:base},data:{displayName:'横幅隔离验收',password:'Notice-Swipe-Local-Only'}})).json();assert.equal(auth.appearance.installationId,activationFixture.installationId);const activation=await c.request.post(base+'/api/appearance/waterdrop',{headers:{Origin:base,'X-CSRF-Token':auth.csrfToken},data:{code:activationFixture.code}});assert.equal((await activation.json()).waterdropActivated,true);
 const roles=auth.state.roles.map(r=>r.id);let emitted=0;
 function append(ids,copy){
   return commit(state=>ids.map(roleId=>{
     const role=state.roles.find(r=>r.id===roleId),m=S.message(state,role,'assistant',copy||'横幅回归消息 '+ ++emitted);
     incrementUnread(role);
     return {id:m.id,roleId,unread:role.unread};
   }));
 }
 async function receive(revision){
   await p.evaluate(()=>PipiEngine.syncState());
   await p.waitForFunction(r=>Pipi.getState().revision>=r,revision);
 }
 async function emit(roleId,copy){
   const {state,value}=append([roleId],copy);
   await receive(state.revision);
   return value[0];
 }
 async function wallet(reload=true){if(reload){await p.goto(base+'/?notice-case='+rows.length);await p.waitForFunction(()=>Pipi.getState()&&!Pipi.isReadOnly());await p.evaluate(async s=>{await PipiSkins.select(s);document.documentElement.style.setProperty('--pipi-system-top','24px');PipiPhoneFrame.refresh();},skin);await p.evaluate(inputDiagnostics);}await p.evaluate(async()=>{Pipi.closeModal(false);await Pipi.afterOverlayBack();Pipi.showView('wallet');await Pipi.afterOverlayBack();});await p.locator('#view[data-route=wallet]').waitFor();await p.evaluate(()=>new Promise(requestAnimationFrame));await p.evaluate(()=>PipiFeatures.transfer('transfer'));await p.locator('[data-wallet-person="'+roles[0]+'"]').tap();await p.locator('.wallet-pay-page.is-transfer').waitFor();await p.locator('[data-pay-key="1"]').tap();await p.locator('#overlay .modal-close').focus();assert.equal(await p.evaluate(()=>document.documentElement.dataset.skin),skin);await p.evaluate(()=>{__noticeEvents=[];window.__walletBackClicks=0;});}
 async function snapshot(){return p.evaluate(()=>({route:document.querySelector('#view').dataset.route,history:history.state.route,overlay:document.querySelector('#overlay').innerText,scroll:document.querySelector('#overlay .modal-body')?.scrollTop||0,backClicks:window.__walletBackClicks||0}));}
 async function points(){const notice=await p.locator('.android-chat-notice').boundingBox(),back=await p.locator('#overlay .modal-close').count()?await p.locator('#overlay .modal-close').boundingBox():null;if(!back)return {x:notice.x+notice.width/2,y:notice.y+notice.height/2,notice};const left=Math.max(notice.x,back.x),right=Math.min(notice.x+notice.width,back.x+back.width),top=Math.max(notice.y,back.y),bottom=Math.min(notice.y+notice.height,back.y+back.height);assert.ok(right>left&&bottom>top,'the notice actually covers part of wallet Back');return {x:(left+right)/2,y:notice.y+notice.height-7,endY:(top+bottom)/2,notice,back};}
 const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y,id:7,radiusX:3,radiusY:3,force:1}]});
 async function leaveWallet(){await p.evaluate(()=>Pipi.showView('chats'));await p.locator('#view[data-route=chats]').waitFor();}
 async function drag(dx,dy,cancel=false){const r=await points();await touch('touchStart',r.x,r.y);for(let i=1;i<=4;i++){await p.waitForTimeout(25);await touch('touchMove',r.x+dx*i/4,r.y+dy*i/4);}await touch(cancel?'touchCancel':'touchEnd');await p.waitForTimeout(100);return r;}
 async function check(name,task){const only=process.argv.find(a=>a.startsWith('--only='))?.slice(7);if(only&&!new RegExp(only).test(name))return;const r={name};try{await wallet();r.details=await task();r.status='passed';}catch(e){r.status='failed';r.error=e.stack;r.diagnostic=await snapshot();r.active=await p.evaluate(()=>({focus:document.activeElement.outerHTML,history:history.state,events:__allEvents,replacements:__backReplacements}));await p.screenshot({path:path.join(output,skin+'-'+width+'-'+rows.length+'-failed.png')});}r.events=await p.evaluate(()=>__noticeEvents);r.inputTrace=await p.evaluate(()=>({events:__allEvents,replacements:__backReplacements}));rows.push(r);console.log(r.status,skin,width,name);await fs.writeFile(path.join(output,skin+'-'+width+(process.argv.includes('--retest')?'-retest':'')+'.json'),JSON.stringify({skin,width,dataDir,realAndroid:false,engine,rows,errors},null,2));}
 try{
 await check('同批多人只显示一个摘要，打开未读列表不清除任何人的未读',async()=>{
   const before=await paymentValue(),{state}=append([roles[1],roles[2],roles[1]],'同批隔离消息');
   await receive(state.revision);
   const notice=p.locator('.android-chat-notice');
   await notice.waitFor();assert.equal(await notice.count(),1);
   assert.equal(await notice.getAttribute('data-friend-count'),'2');
   assert.equal(await notice.locator('strong').innerText(),'新消息提醒');
   assert.equal(await notice.locator('.android-notice-face .avatar').count(),2);
   assert.equal(await notice.locator('.android-notice-total').innerText(),'共 3 条');
   assert.match(await notice.innerText(),/横幅好友甲、横幅好友乙等 2 位好友发来新消息/);
   assert.doesNotMatch(await notice.innerText(),/隔离消息/);
   await notice.tap();
   await p.locator('#view[data-route=chats] [data-filter=unread][aria-pressed=true]').waitFor();
   for(const id of roles.slice(1)){
     await p.locator('#view [data-open-chat="'+id+'"]').waitFor();
     assert.equal(await p.evaluate(id=>Pipi.getState().roles.find(r=>r.id===id).unread,id),state.roles.find(r=>r.id===id).unread);
   }
   assert.equal(await notice.count(),0);
   await openPayment('transfer',roles[0]);assert.deepEqual(await paymentValue(),before);
   return {friends:2,unreadPreserved:true,paymentDraftRestored:true};
 });
 await check('进入乙的分页时甲再来信，横幅出现一次且两人分别已读',async()=>{
   const [a,b]=roles.slice(1),notice=p.locator('.android-chat-notice');
   const unread=()=>{const {roles}=FixtureState.readState(app.db);return [a,b].map(id=>roles.find(r=>r.id===id).unread);};
   const expectRead=async id=>{
     await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id&&Pipi.getState().roles.find(r=>r.id===id).unread===0,id);
     const index=id===a?0:1,deadline=Date.now()+4000;
     while(unread()[index]&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20));
     assert.equal(unread()[index],0);
   };
   const {state}=append([a,b],'两位好友来信');await receive(state.revision);
   const counts=unread();
   await notice.tap();await p.locator('#view [data-filter=unread][aria-pressed=true]').waitFor();
   assert.deepEqual(unread(),counts);
   await p.locator('#view [data-open-chat="'+a+'"]').tap();await expectRead(a);
   assert.deepEqual(unread(),[0,counts[1]]);
   await emit(b,'乙的新消息');
   let arrival;
   const interrupt=route=>{
     if(!arrival&&new URL(route.request().url()).searchParams.get('roleId')===b)arrival=append([a],'甲再次来信');
     return route.continue();
   };
   await p.route('**/api/messages?*',interrupt);
   try{
     await notice.tap();await expectRead(b);
     await notice.locator('.android-notice-body span').filter({hasText:'甲再次来信'}).waitFor();
     assert.ok(arrival);assert.equal(await notice.getAttribute('data-role-id'),a);
     assert.deepEqual(unread(),[1,0]);
     const displayed=await notice.elementHandle();
     await receive(arrival.state.revision);assert.equal(await notice.count(),1);
     assert.equal(await displayed.evaluate(node=>node.isConnected),true,'重复同步不应替换已显示的横幅');
     await notice.tap();await expectRead(a);
     assert.deepEqual(unread(),[0,0]);assert.equal(await notice.count(),0);
     return {summary:counts,whileReadingB:[1,0],afterReadingA:unread()};
   }finally{await p.unroute('**/api/messages?*',interrupt);}
 });
 await check('无消息横幅的顶部返回基线',async()=>{const back=await p.locator('#overlay .modal-close').boundingBox();await touch('touchStart',back.x+back.width/2,back.y+back.height/2);await p.waitForTimeout(60);await touch('touchEnd');await p.locator('.wallet-recipients').waitFor();return {normalBack:true};});
 await check('收到横幅Escape后顶部返回对照',async()=>{await emit(roles[1]);await p.locator('.android-chat-notice').focus();await p.keyboard.press('Escape');await p.locator('#overlay .modal-close').tap();await p.locator('.wallet-recipients').waitFor();return {back:true};});
 await check('可信触摸向上划走不进聊天不点穿，钱包草稿保持且顶部返回可点',async()=>{const before=await snapshot();await emit(roles[1]);const r=await points();await p.screenshot({path:path.join(output,skin+'-'+width+'-before.png')});await drag(0,Math.min(-40,r.endY-r.y));await p.locator('.android-chat-notice').waitFor({state:'detached'});assert.deepEqual(await snapshot(),before);await p.screenshot({path:path.join(output,skin+'-'+width+'-dismissed.png')});const events=await p.evaluate(()=>__noticeEvents);assert.ok(events.some(e=>e.type==='pointerdown'&&e.isTrusted&&e.pointerType==='touch'));const back=await p.locator('#overlay .modal-close').boundingBox();await touch('touchStart',back.x+back.width/2,back.y+back.height/2);await p.waitForTimeout(60);await touch('touchEnd');await p.locator('.wallet-recipients').waitFor();assert.match(await p.locator('#overlay').innerText(),/选择朋友/);assert.equal(await p.evaluate(()=>__walletBackClicks),1);return {preserved:before,gesture:'CDP可信touchStart/Move/End',backUnblocked:true,backClicks:1};});
 await check('轻点和小范围抖动仍打开横幅对应好友',async()=>{await leaveWallet();await emit(roles[1]);await drag(3,-3);await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);return {opened:roles[1]};});
 for(const [name,dx,dy,cancel]of [['短上划取消',0,-20,false],['横向触控不收起',70,-2,false],['斜向普通触控不收起',70,-35,false],['pointercancel取消',0,-20,true]])await check(name+'后保持钱包，下一次轻点打开消息',async()=>{const before=await snapshot();await emit(roles[1]);await drag(dx,dy,cancel);assert.equal(await p.locator('.android-chat-notice').count(),1);assert.deepEqual(await snapshot(),before);assert.equal(await p.locator('.android-chat-notice.android-notice-dragging').count(),0);await p.locator('.android-chat-notice').tap();await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);return {before,gestureDidNotOpen:true,nextTapOpened:roles[1]};});
 await check('鼠标可信指针上拖同样收起且无误点',async()=>{const before=await snapshot();await emit(roles[1]);const r=await points();await p.mouse.move(r.x,r.y);await p.mouse.down();await p.mouse.move(r.x,r.y-48,{steps:5});await p.mouse.up();await p.locator('.android-chat-notice').waitFor({state:'detached'});assert.deepEqual(await snapshot(),before);assert.ok((await p.evaluate(()=>__noticeEvents)).some(e=>e.type==='pointerup'&&e.isTrusted&&e.pointerType==='mouse'));return {preserved:true};});
 await check('横幅焦点Escape收起且保留钱包浮层并恢复返回按钮焦点',async()=>{const before=await snapshot();await emit(roles[1]);await p.locator('.android-chat-notice').focus();await p.keyboard.press('Escape');assert.equal(await p.locator('.android-chat-notice').count(),0);assert.deepEqual(await snapshot(),before);assert.equal(await p.evaluate(()=>document.activeElement.matches('#overlay .modal-close')),true);return {focusRestored:true};});
 await check('按住时另一好友消息保留聊天及未读，释放轻点仍进原好友',async()=>{await leaveWallet();const a=await emit(roles[1]),r=await points();await touch('touchStart',r.x,r.y);const b=await emit(roles[2]);assert.equal(await p.locator('.android-chat-notice').getAttribute('data-role-id'),roles[1]);await touch('touchEnd');await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);const data=await p.evaluate(({a,b})=>({both:Pipi.getState().messages.some(m=>m.id===a.id)&&Pipi.getState().messages.some(m=>m.id===b.id),unread:Pipi.getState().roles.find(r=>r.id===b.roleId).unread}),{a,b});assert.equal(data.both,true);assert.ok(data.unread>=b.unread);return {a,b,...data,opened:roles[1]};});
 await check('按住期间跳页移除横幅后新消息仍能显示',async()=>{await leaveWallet();await emit(roles[1]);const r=await points();await touch('touchStart',r.x,r.y);await p.evaluate(id=>PipiPageState.openChat(id),roles[1]);assert.equal(await p.locator('.android-chat-notice').count(),0);await touch('touchCancel');await wallet(false);const msg=await emit(roles[2]);await p.locator('.android-chat-notice').waitFor();assert.equal(await p.locator('.android-chat-notice').getAttribute('data-role-id'),roles[2]);return {removedHeldNotice:true,newBannerRole:roles[2],messageId:msg.id};});

 await check('横幅几何：安全区、双行截断、时间与头像，分页连发保留按钮及焦点',async()=>{
   await leaveWallet();
   const captures=[],notice=p.locator('.android-chat-notice');
   let original;
   for(const size of ['short','long']){
     const msg=await emit(roles[1],size==='short'?'在吗':'这是用于核对横幅宽度和省略显示的隔离长消息。'.repeat(12));
     await notice.waitFor();await p.waitForTimeout(350);
     if(size==='short'){original=await notice.elementHandle();await notice.focus();}
     else{
       assert.ok(await original.evaluate(el=>el.isConnected&&document.activeElement===el));
       assert.equal(await notice.locator('.android-notice-preview').getAttribute('data-count'),msg.unread+'条');
     }
     const measured=await notice.evaluate(el=>{
       const r=el.getBoundingClientRect(),phone=el.closest('.phone-shell'),shell=phone.getBoundingClientRect(),style=getComputedStyle(el);
       const face=el.querySelector('.android-notice-avatar'),avatar=face.getBoundingClientRect(),preview=el.querySelector('.android-notice-preview'),name=el.querySelector('strong');
       const time=el.querySelector('.android-notice-time'),line=parseFloat(getComputedStyle(preview).lineHeight);
       return {banner:r.toJSON(),gap:r.x-shell.x-phone.clientLeft,right:shell.right-phone.clientLeft-r.right,
         inset:r.top-shell.top-phone.clientTop,safe:parseFloat(getComputedStyle(phone).getPropertyValue('--safe-top')),
         radius:parseFloat(style.borderRadius),shellRadius:parseFloat(getComputedStyle(phone).borderRadius)-phone.clientLeft,
         blur:style.backdropFilter,nameSize:parseFloat(getComputedStyle(name).fontSize),
         lines:Math.round(preview.clientHeight/line),clamp:getComputedStyle(preview).webkitLineClamp,
         truncated:preview.scrollHeight>preview.clientHeight,overflow:el.scrollWidth>el.clientWidth,
         avatar:avatar.toJSON(),round:getComputedStyle(face.querySelector('.avatar')).borderRadius,
         time:time.textContent,aligned:getComputedStyle(name.parentElement).alignItems==='baseline'&&name.getBoundingClientRect().right<=time.getBoundingClientRect().left,
         handle:getComputedStyle(el,'::after').width,animation:style.animationName};
     });
     assert.ok(measured.gap>=11.5&&measured.gap<=14.5&&Math.abs(measured.right-measured.gap)<1,JSON.stringify(measured));
     if(mobile)assert.equal(measured.inset,measured.safe+12);
     else{
       assert.equal(measured.inset,12);
       assert.equal(measured.gap,measured.inset);
       assert.equal(measured.radius,22);
       assert.equal(measured.radius+measured.inset,measured.shellRadius);
     }
     assert.equal(measured.banner.height,size==='long'?87:skin==='moon'?68:74);
     assert.ok(measured.avatar.width>=38&&measured.avatar.width<=46);
     assert.equal(measured.avatar.width,measured.avatar.height);
     if(skin!=='classic')assert.equal(measured.round,'50%');
     assert.ok(measured.radius>=16&&measured.radius<=28&&measured.nameSize>=14&&measured.nameSize<=15);
     assert.match(measured.blur,/blur/);assert.equal(measured.handle,'28px');assert.equal(measured.animation,'none');
     assert.equal(measured.time,'现在');assert.ok(measured.aligned);assert.ok(!measured.overflow);
     assert.equal(measured.lines,size==='short'?1:2);assert.equal(measured.clamp,'2');assert.equal(measured.truncated,size==='long');
     const file=skin+'-'+width+'-'+size+'-banner.png';
     await p.screenshot({path:path.join(output,file),scale:'css'});captures.push({size,...measured,screenshot:file});
   }
   return captures;
 });
 if(skin==='waterdrop')await check('水滴横幅跟随聊天室壁纸明暗变化',async()=>{
   await leaveWallet();await p.evaluate(id=>Pipi.showView('chat',id),roles[0]);
   await p.locator('#view[data-route=chat]').waitFor();await emit(roles[1]);
   const notice=p.locator('.android-chat-notice');
   const read=()=>notice.evaluate(el=>({tone:el.dataset.wallpaperTone,color:getComputedStyle(el).color,glass:getComputedStyle(el).backgroundImage}));
   const light=await read();
   await p.evaluate(()=>document.querySelector('#view').dataset.wallpaperTone='dark');
   const dark=await read();assert.equal(dark.tone,'dark');assert.notEqual(dark.glass,light.glass);assert.notEqual(dark.color,light.color);
   await p.evaluate(()=>document.querySelector('#view').dataset.wallpaperTone='light');
   assert.deepEqual(await read(),light);return {light,dark};
 });
 await check('正常动效进入、按下、下拉阻尼、上滑渐隐及 Escape 退场',async()=>{
   const notice=p.locator('.android-chat-notice');
   await p.emulateMedia({reducedMotion:'no-preference'});
   try{
     await emit(roles[1]);await notice.waitFor();
     assert.equal(await notice.evaluate(el=>getComputedStyle(el).animationName),'android-notice-in');
     await p.waitForTimeout(380);
     const r=await points(),y=r.notice.y+r.notice.height-8;
     await p.mouse.move(r.x,y);await p.mouse.down();await p.mouse.move(r.x,y+32,{steps:3});
     const pull=await notice.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).m42);
     assert.ok(pull>0&&pull<10);
     await p.mouse.move(r.x,y-40,{steps:4});
     const alpha=await notice.evaluate(el=>Number(getComputedStyle(el).opacity));assert.ok(alpha<1&&alpha>0);
     await p.mouse.up();
     await p.locator('.android-notice-leaving').waitFor({state:'attached'});
     const shift=await notice.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).m42);
     assert.ok(shift<=-38,'release must not snap back');
     await notice.waitFor({state:'detached'});
     await emit(roles[1]);await p.waitForTimeout(360);await notice.focus();await p.keyboard.press('Escape');
     await p.locator('.android-notice-leaving').waitFor({state:'attached'});
     await notice.waitFor({state:'detached'});
     assert.equal(await p.evaluate(()=>__walletBackClicks),0);
     return {pull,alpha,shift};
   }finally{await p.emulateMedia({reducedMotion:'reduce'});}
 });
 async function openPayment(type,roleId){await p.evaluate(({type,roleId})=>{Pipi.showView('wallet');PipiFeatures.transfer(type,roleId);},{type,roleId});await p.locator('.wallet-pay-page').waitFor();}
 async function paymentValue(){return p.locator('#overlay > .page-editor form').evaluate(form=>({amount:form.elements.amount.value,note:form.elements.note.value,sticker:form.querySelector('.redpacket-selected-sticker:not([hidden]) img')?.getAttribute('src')||'',role:form.querySelector('.wallet-pay-page')?.getAttribute('aria-label')}));}
 await check('支付草稿：横幅直接打开聊天，同好友同类重进恢复说明与金额',async()=>{await p.locator('[data-pay-key="."]').tap();await p.locator('[data-pay-key="2"]').tap();await p.locator('[data-pay-key="3"]').tap();await p.locator('#transfer-note-editor').tap();await p.locator('#transfer-note-draft').fill('中断后恢复的转账说明');await p.locator('#transfer-note-save').tap();await p.evaluate(()=>Pipi.afterOverlayBack());const before=await paymentValue();await emit(roles[1]);await p.locator('.android-chat-notice').tap();await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);await openPayment('transfer',roles[0]);assert.deepEqual(await paymentValue(),before);await p.screenshot({path:path.join(output,skin+'-'+width+'-transfer-restored.png'),scale:'css'});return {before,restored:await paymentValue()};});
 await check('红包草稿：openChat走同策略，祝福语和已选表情按好友类型隔离',async()=>{await leaveWallet();await openPayment('redpacket',roles[0]);await p.locator('[data-pay-focus]').tap();await p.locator('[data-pay-key="1"]').tap();await p.locator('[data-pay-key="2"]').tap();await p.locator('[name=note]').fill('收到一份祝福');await p.locator('#redpacket-emoji').tap();await p.locator('[data-packet-sticker=notice-sticker]').tap();const before=await paymentValue();assert.ok(before.sticker);assert.equal(await p.evaluate(id=>PipiPageState.openChat(id),roles[1]),true);await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);await openPayment('redpacket',roles[0]);assert.deepEqual(await paymentValue(),before);await p.evaluate(()=>Pipi.showView('chats'));await p.waitForFunction(()=>document.querySelector('#view')?.dataset.route==='chats');await openPayment('redpacket',roles[2]);assert.equal((await paymentValue()).amount,'');assert.equal((await paymentValue()).note,'');await p.evaluate(()=>Pipi.showView('chats'));await p.waitForFunction(()=>document.querySelector('#view')?.dataset.route==='chats');await openPayment('transfer',roles[0]);assert.equal((await paymentValue()).amount,'');return {before,restored:true,otherRoleAndTypeEmpty:true};});
 await check('模型草稿：继续编辑保留输入未读，放弃后跳消息且草稿不复活',async()=>{await leaveWallet();await p.evaluate(()=>Pipi.showView('providers'));await p.locator('[data-provider-toggle=notice-source]').tap();const name=p.locator('[data-provider-form=notice-source] [name=name]');await name.fill('');const first=await emit(roles[1]);await p.locator('.android-chat-notice').tap();await p.locator('.alert-dialog').waitFor();assert.equal(await p.locator('.alert-actions [data-close]').innerText(),'继续编辑');assert.equal(await p.locator('#alert-confirm').innerText(),'放弃并查看消息');await p.locator('.alert-actions [data-close]').tap();await p.evaluate(()=>Pipi.afterOverlayBack());assert.equal(await name.inputValue(),'');assert.equal(await p.evaluate(id=>Pipi.getState().roles.find(r=>r.id===id).unread,roles[1]),first.unread);assert.equal(await p.locator('.android-chat-notice').count(),0);await emit(roles[1]);assert.equal(await p.evaluate(id=>PipiPageState.openChat(id),roles[1]),true);await p.locator('.alert-dialog').waitFor();await p.screenshot({path:path.join(output,skin+'-'+width+'-unsaved-confirm.png'),scale:'css'});await p.locator('#alert-confirm').tap();await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);assert.equal(await p.evaluate(()=>PipiModels.hasUnsavedDraft()),false);await p.evaluate(()=>Pipi.showView('providers'));await p.locator('[data-provider-toggle=notice-source]').tap();assert.equal(await p.locator('[data-provider-form=notice-source] [name=name]').inputValue(),'隔离服务商');return {cancelRetainedUnread:true,discardClearedDraft:true,pageEntryConfirmed:true};});
 await check('保存进行中：横幅保持且不跳，完成后可再次点击',async()=>{await leaveWallet();await p.evaluate(()=>Pipi.openModal('隔离保存中','<input name="note" value="原值">',()=>new Promise(resolve=>window.__noticeSaveDone=resolve),'保存',undefined,'cancel',{lockWhileSaving:true}));await p.locator('#overlay .modal-submit').tap();await p.locator('form[aria-busy=true]').waitFor();await emit(roles[1]);await p.locator('.android-chat-notice').tap();assert.equal(await p.locator('.android-chat-notice').count(),1);assert.equal(await p.locator('form[aria-busy=true]').count(),1);assert.notEqual(await p.locator('#view').getAttribute('data-route'),'chat');await p.evaluate(()=>__noticeSaveDone());await p.waitForFunction(()=>!document.querySelector('form[aria-busy=true]'));await p.locator('.android-chat-notice').tap();await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);return {busyKeptNotice:true,openedAfterSave:true};});
 await check('弹层返回看门狗：丢失popstate仍在一秒后打开排队消息',async()=>{await emit(roles[1]);await p.evaluate(()=>{window.__originalNoticeBack=history.back.bind(history);history.back=()=>{};});try{await p.locator('.android-chat-notice').tap();await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1],{timeout:2500});assert.equal(await p.locator('#overlay > .page-editor').count(),0);return {recovered:true};}finally{await p.evaluate(()=>{history.back=__originalNoticeBack;});}});


 for(const lostAck of [false,true])await check('支付发送：'+(lostAck?'首次已提交但回执丢失':'首次拒绝')+'，横幅中断后保留原请求并仅扣一笔',async()=>{
   const wallet=()=>FixtureState.readState(app.db).wallet;
   const sent=[],startBalance=wallet().balanceCents;
   const error=lostAck?'隔离回执丢失':'隔离首次拒绝';
   let committedStatus;
   const intercept=async route=>{
     const body=route.request().postDataJSON();
     if(body?.type!=='wallet.transfer')return route.continue();
     sent.push(body.payload);
     if(sent.length!==1)return route.continue();
     if(lostAck){
       // The local server has accepted this request, but the client sees a timeout.
       const response=await route.fetch({maxRedirects:0});
       committedStatus=response.status();
       await response.dispose();
     }
     return route.fulfill({status:lostAck?504:400,contentType:'application/json',body:JSON.stringify({error})});
   };
   await p.route(base+'/api/action',intercept);
   try{
     await p.locator('.wallet-pay-confirm').tap();
     await p.locator('#overlay .modal-error').filter({hasText:error}).waitFor();
     await p.waitForFunction(()=>!document.querySelector('.modal-body')?.inert);
     if(lostAck)assert.equal(committedStatus,200);
     assert.equal(wallet().balanceCents,startBalance-(lostAck?100:0));
     await emit(roles[1]);await p.locator('.android-chat-notice').tap();
     await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);
     await openPayment('transfer',roles[0]);assert.equal((await paymentValue()).amount,'1');
     await p.locator('.wallet-pay-confirm').tap();await p.locator('.wallet-pay-page').waitFor({state:'detached'});
     assert.equal(sent.length,2);assert.ok(sent[0].requestId);assert.deepEqual(sent[1],sent[0]);
     const transactions=wallet().transactions.filter(row=>row.requestId===sent[0].requestId);
     assert.equal(transactions.length,1);assert.equal(wallet().balanceCents,startBalance-100);
     await openPayment('transfer',roles[0]);assert.equal((await paymentValue()).amount,'');
     return {lostAck,requestIdRetained:true,realTransactions:transactions.length,debitedCents:startBalance-wallet().balanceCents,successCleared:true};
   }finally{await p.unroute(base+'/api/action',intercept);}
 });
 await check('支付草稿：10分钟到期与退出切号使用的reset均清空',async()=>{assert.equal(await p.evaluate(id=>PipiPageState.openChat(id),roles[1]),true);await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);await p.evaluate(()=>Pipi.showView('wallet'));await p.locator('#view[data-route=wallet]').waitFor();await p.evaluate(id=>{const now=Date.now;try{Date.now=()=>now()+600001;PipiFeatures.transfer('transfer',id);}finally{Date.now=now;}},roles[0]);assert.equal((await paymentValue()).amount,'');await p.locator('[data-pay-key="2"]').tap();assert.equal(await p.evaluate(id=>PipiPageState.openChat(id),roles[1]),true);await p.waitForFunction(id=>document.querySelector('#view')?.dataset.chatRole===id,roles[1]);await p.evaluate(()=>PipiFeatures.reset());await openPayment('transfer',roles[0]);assert.equal((await paymentValue()).amount,'');return {expiredAt600001ms:true,scopeResetCleared:true};});
 await check('横幅五秒自动收起，未读保持',async()=>{await leaveWallet();const emitted=await emit(roles[1],'在吗');await p.locator('.android-chat-notice').waitFor();await p.locator('.android-chat-notice').waitFor({state:'detached',timeout:6000});assert.equal(await p.evaluate(id=>Pipi.getState().roles.find(row=>row.id===id).unread,roles[1]),emitted.unread);return {autoDismissed:true,unreadRetained:true};});

 const sourceAfter=fingerprints();assert.deepEqual(sourceAfter,sourceBefore,'Product sources must remain frozen during this matrix');const scripts=await p.locator('script[src]').evaluateAll(nodes=>nodes.map(node=>new URL(node.src).pathname));assert.equal(scripts.some(src=>src==='/dist/app.bundle.js'),!process.env.PIPI_DEV_UNBUNDLED);assert.deepEqual(errors,[]);return {skin,width,rows,errors,dataDir,browserVersion:browser.version(),sourceBefore,sourceAfter,scripts};
 }finally{
   await c.close();await app.close();
   assert.equal(path.dirname(dataDir),output);assert.match(path.basename(dataDir),/^data-[\w-]{6}$/);
   await fs.rm(dataDir,{recursive:true,maxRetries:4});
 }
}
if(process.argv.includes('--check-tools'))console.log('PASS Android notice browser entry',JSON.stringify({output,chromiumAvailable:typeof chromium.launch==='function'}));
else (async()=>{await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({channel:'chrome'});try{const results=[];for(const width of (process.argv.includes('--390')?[390]:[390,1280]))for(const skin of ['classic','waterdrop','moon'])if(!process.argv.includes('--classic')||skin==='classic')results.push(await run(browser,skin,width));await fs.writeFile(path.join(output,process.argv.includes('--retest')?'results-retest.json':'results.json'),JSON.stringify(results,null,2));const failed=results.flatMap(r=>r.rows.filter(c=>c.status==='failed').map(c=>({skin:r.skin,width:r.width,...c})));console.log(JSON.stringify({cases:results.reduce((n,r)=>n+r.rows.length,0),failed:failed.map(({skin,width,name,error})=>({skin,width,name,error:error.split('\n')[0]}))}));if(failed.length)process.exitCode=1;}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
