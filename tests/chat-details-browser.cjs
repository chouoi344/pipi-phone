// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs'),activation=require('./fixtures/skin-activation.cjs');
const output=process.env.PIPI_CHAT_DETAILS_OUTPUT||path.resolve(__dirname,'../test-results/chat-details');
async function run(browser,width,skin){
 const dataDir=await fs.mkdtemp(path.join(output,'data-')),initial=S.initial();activation.seedInstallation(dataDir);for(const module of Registry.modules)if(module.settings.some(field=>field.key==='enabled'))initial.settings.modules[module.id]={...Registry.values(initial,module.id),enabled:false};
 for(let i=0;i<24;i++)S.apply(initial,'role.save',{name:'细节好友'+i});const [a,b]=initial.roles,base=Date.now(),row=(role,content,at,sender='assistant')=>({id:randomUUID(),roleId:role.id,sender,type:'text',status:'sent',content,createdAt:at});
 for(let i=0;i<80;i++)initial.messages.push(row(a,'needle '+i+' <img src=x onerror=window.__searchXss=1>',base-500000+i));for(let i=0;i<80;i++)initial.messages.push(row(a,'长聊滚动段落 '+i+'。这是一段本机隔离文字，用于检查保持滚动位置和回到最新。',base-400000+i));for(let i=0;i<3;i++)initial.messages.push(row(b,'needle beta '+i,base-300000+i));const own=row(a,'撤回后重新编辑的文字',base-1000,'user');initial.messages.push(own);
 const app=createApp({dataDir,host:'127.0.0.1',port:0,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey});await app.listen();const origin='http://127.0.0.1:'+app.server.address().port,errors=[];
 let simulatedTyping=false;
 const context=await browser.newContext({viewport:{width,height:844},hasTouch:width===390,reducedMotion:'reduce'}),p=await context.newPage();p.on('pageerror',error=>errors.push(error.message));
 try{
  await p.route('**/api/engine/chat-progress?*',route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({roleId:a.id,typing:simulatedTyping,slow:false,phase:simulatedTyping?'writing':null,startedAt:simulatedTyping?Date.now():null})}));
  await p.goto(origin);await p.locator('#dismiss-notice').click();await p.locator('[name=displayName]').fill('聊天细节验收');await p.locator('[name=password]').fill('Isolated-Chat-Details');await p.locator('[name=confirmPassword]').fill('Isolated-Chat-Details');await p.locator('#auth-form [type=submit]').click();await p.locator('#view[data-route=chats]').waitFor();
  const status=await(await context.request.get(origin+'/api/status')).json(),activated=await context.request.post(origin+'/api/appearance/waterdrop',{headers:{Origin:origin,'X-CSRF-Token':status.csrfToken},data:{code:activation.code}});const appearance=await activated.json();await p.evaluate(async({appearance,skin})=>{PipiSkins.configure(appearance);await PipiSkins.select(skin);},{appearance,skin});
  await p.evaluate(id=>Pipi.showView('chat',id),a.id);await p.locator('#compose-text').fill('<b>未发送草稿</b>');await p.locator('#view [data-action=back]').click();await p.locator('#view[data-route=chats]').waitFor();const conversation=p.locator('[data-open-chat="'+a.id+'"]'),preview=conversation.locator('.conversation-preview');assert.match(await preview.innerText(),/\[草稿\].*<b>未发送草稿<\/b>/);assert.equal(await preview.locator('b').count(),0);assert.equal(await preview.locator('.preview-draft').evaluate(node=>getComputedStyle(node).color),skin==='classic'?'rgb(250, 81, 81)':skin==='moon'?'rgb(128, 62, 51)':'rgb(196, 54, 66)');
  simulatedTyping=true;await p.evaluate(id=>PipiEngine.setChatProgress({roleId:id,typing:true,slow:false,phase:'writing',startedAt:Date.now()}),a.id);assert.match(await preview.innerText(),/草稿/);await conversation.click();await p.locator('#chat-messages[data-scroll-ready=true]').waitFor();assert.equal(await p.locator('#view .topbar h2 [data-chat-title]').innerText(),'对方正在输入…');await p.locator('#compose-text').fill('');await p.locator('#view [data-action=back]').click();await p.locator('#view[data-route=chats]').waitFor();assert.equal(await preview.locator('.preview-typing').innerText(),'对方正在输入…');simulatedTyping=false;await p.evaluate(id=>PipiEngine.setChatProgress({roleId:id,typing:false,slow:false,phase:null}),a.id);assert.equal(await preview.locator('.preview-typing').count(),0);
  await conversation.scrollIntoViewIfNeeded();const cdp=await context.newCDPSession(p),box=await conversation.boundingBox(),gesture=await conversation.evaluate(node=>({width:node.parentElement.querySelector('.conversation-actions').offsetWidth,scale:node.getBoundingClientRect().width/node.offsetWidth})),x=box.x+box.width-25,y=box.y+box.height/2;
  const touch=(type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'||type==='touchCancel'?[]:[{x,y}]});await touch('touchStart',x,y);await touch('touchMove',x-80,y);await p.evaluate(()=>new Promise(requestAnimationFrame));let shifted=await conversation.boundingBox();assert.ok(Math.abs(box.x-shifted.x-80)<=1,'row follows the first 80 physical pixels');const maximum=gesture.width*gesture.scale;await touch('touchMove',x-maximum-80,y);await p.evaluate(()=>new Promise(requestAnimationFrame));shifted=await conversation.boundingBox();assert.ok(Math.abs(box.x-shifted.x-maximum-20)<=1,'overshoot uses one-quarter resistance '+JSON.stringify({box,shifted,gesture,maximum,style:await conversation.getAttribute('style')}));await touch('touchEnd');assert.equal(await conversation.evaluate(node=>node.classList.contains('swiped')),true);await conversation.click({position:{x:box.width-15,y:box.height/2}});assert.equal(await p.locator('#view').getAttribute('data-route'),'chats');assert.equal(await conversation.evaluate(node=>node.classList.contains('swiped')),false);
  const reset=await conversation.boundingBox();await touch('touchStart',reset.x+reset.width-25,y);await touch('touchMove',reset.x+reset.width-120,y);await touch('touchCancel');assert.equal(await conversation.evaluate(node=>node.classList.contains('swiped')),false);await cdp.detach();await p.screenshot({path:path.join(output,skin+'-'+width+'-list.png')});
  await p.evaluate(id=>Pipi.showView('chat-search',id),a.id);
  await p.locator('#view [data-chat-search-filter=payment]').click();
  await p.locator('#view #chat-search-date').evaluate(e=>{e.value='2022-01-01';e.dispatchEvent(new Event('change',{bubbles:true}));});
  await p.evaluate(()=>Pipi.showView('global-search'));await p.locator('#view #list-search').fill('Needle');
  const group=p.locator('#view [data-global-message][data-search-role="'+a.id+'"]'),matches=p.locator('#view [data-search-message]');
  await group.waitFor();
  assert.equal(await p.locator('#view [data-global-message]').count(),2);
  assert.equal(await group.locator('p').innerText(),'80 条相关聊天记录');
  assert.equal(await p.locator('#view [data-global-message][data-search-role="'+b.id+'"] p').innerText(),'3 条相关聊天记录');
  assert.equal(await p.locator('#view [data-history-more]').count(),0,'both friends are already represented');
  await group.click();await matches.first().waitFor();
  assert.equal(await p.locator('#view #chat-search').inputValue(),'Needle');
  assert.equal(await p.locator('#view #chat-search-date').inputValue(),'');
  assert.equal(await p.locator('#view [data-chat-search-filter][aria-pressed=true]').count(),0);
  assert.equal(await matches.count(),50);
  assert.equal(await matches.first().locator('.search-count').innerText(),'80 条相关');
  assert.ok(await matches.locator('p .search-hl').count()>0);
  assert.equal(await matches.locator('p img').count(),0);assert.equal(await p.evaluate(()=>window.__searchXss),undefined);
  await p.locator('#view [data-history-more]').click();await matches.nth(79).waitFor();
  assert.equal(new Set(await matches.evaluateAll(rows=>rows.map(r=>r.dataset.searchMessage))).size,80);
  assert.equal(await p.locator('#view [data-history-more]').count(),0);
  await p.screenshot({path:path.join(output,skin+'-'+width+'-search.png')});
  await p.locator('#view [data-action=back]').click();await group.waitFor();
  assert.equal(await p.locator('#view #list-search').inputValue(),'Needle');
  await p.locator('#view #list-search').fill('needle 22 ');
  const single=p.locator('#view [data-global-message]:not([data-search-group])');await single.waitFor();
  const singleId=await single.getAttribute('data-global-message');
  await single.click();await p.locator('#view[data-route=chat] [data-message="'+singleId+'"]').waitFor();
  await p.locator('#view .chat-new-messages').click();
  await p.locator('#view #chat-messages[data-scroll-ready=true] [data-message="'+own.id+'"]').waitFor();
  await p.evaluate(id=>Pipi.act('message.recall',{id}),own.id);await p.locator('[data-reedit="'+own.id+'"]').click();assert.equal(await p.locator('#compose-text').innerText(),'撤回后重新编辑的文字');assert.equal(await p.locator('#compose-text').evaluate(node=>node===document.activeElement),true);
  await p.locator('#chat-messages').evaluate(node=>node.scrollTop=Math.max(0,node.scrollHeight-node.clientHeight-500));await p.locator('.chat-new-messages').waitFor({state:'visible'});assert.equal(await p.locator('.chat-new-messages').innerText(),'↓ 回到最新消息');
  await p.evaluate(id=>{const next=structuredClone(Pipi.getState());next.revision++;next.messages.push({id:'simulated-ui-arrival',roleId:id,sender:'assistant',type:'text',status:'sent',content:'隔离页面模拟的新消息',createdAt:Date.now()});Pipi.receiveState(next);},a.id);await p.waitForFunction(()=>document.querySelector('.chat-new-messages')?.textContent==='↓ 1 条新消息');await p.screenshot({path:path.join(output,skin+'-'+width+'-latest.png')});await p.locator('.chat-new-messages').click();await p.locator('.chat-new-messages').waitFor({state:'hidden'});assert.equal(await p.locator('#compose-text').innerText(),'撤回后重新编辑的文字');
  assert.deepEqual(errors,[]);console.log('PASS chat details',JSON.stringify({width,skin,draftPriority:true,typing:true,swipePixelMatch:true,swipeResistance:true,cancelledSwipe:true,truthful80Of50:true,safeHighlight:true,reedit:true,latestPill:true,errors}));
 }finally{await context.close();await app.close();}
}
(async()=>{await fs.mkdir(output,{recursive:true});const browser=await chromium.launch({channel:'chrome'});try{for(const width of [390,1280])for(const skin of ['classic','waterdrop','moon'])await run(browser,width,skin);}finally{await browser.close();}})().catch(error=>{console.error(error);process.exitCode=1;});
