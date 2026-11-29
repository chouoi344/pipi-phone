// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Fresh real Chrome + loopback application. No provider/model is configured.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const puppeteer=require(process.env.PIPI_BROWSER_DRIVER||'puppeteer-core'),sharp=require('sharp');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const results=[],turn=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
async function scenario(browser,out,skin,width,height){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-incremental-ui-')),initial=S.initial();
 for(const module of Registry.modules)if(module.settings.some(field=>field.key==='enabled'))initial.settings.modules[module.id]={...Registry.values(initial,module.id),enabled:false};
 const image='data:image/png;base64,'+(await sharp({create:{width:80,height:64,channels:3,background:'#849ac3'}}).png().toBuffer()).toString('base64');
 for(let i=0;i<45;i++)S.apply(initial,'role.save',{name:'本地好友 '+i,avatar:image,outreachEnabled:false,momentsAutoEnabled:false});
 const [friend]=initial.roles;initial.profile.avatar=image;
 for(const role of initial.roles)S.message(initial,role,'assistant','列表预览 '+role.name);
 for(let i=0;i<135;i++)S.message(initial,friend,i%2?'user':'assistant','聊天 '+i+' '+('一段真实布局测试。'.repeat(i%5+1)));
 S.message(initial,friend,'assistant','语音','voice',{meta:{transcript:'保存的转写',durationMs:4000}});
 S.message(initial,friend,'user',image,'image',{meta:{thumb:image}});
 for(let i=0;i<8;i++)S.apply(initial,'moment.create',{content:i===7?'很长的动态。'.repeat(45):'本地动态 '+i,images:[image],visibility:'all'});
 activation.seedInstallation(directory);
 const app=createApp({host:'127.0.0.1',port:0,dataDir:directory,initialState:()=>initial,mediaTimers:false,waterdropPublicKey:activation.publicKey,providerUrlAllowlist:[]});
 const context=await browser.createBrowserContext(),page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(12000);
 await page.setViewport({width,height,isMobile:width<650,hasTouch:width<650});const tag=skin+'-'+width;
 try{
  await app.listen();await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});
  await page.click('#dismiss-notice');await page.waitForSelector('#auth-form [name=displayName]');
  await page.evaluate(()=>{const form=document.querySelector('#auth-form');form.elements.displayName.value='局部刷新验收';form.elements.password.value=form.elements.confirmPassword.value='Isolated-incremental-ui-2026!';form.requestSubmit();});
  await page.waitForSelector('#view[data-route=chats] [data-open-chat]');
  if(skin==='waterdrop')await page.evaluate(async code=>{const appearance=await Pipi.api('/api/appearance/waterdrop',{code});PipiSkins.configure(appearance);},activation.code);
  await page.evaluate(value=>PipiSkins.select(value),skin);await turn(page);
  await page.evaluate(()=>{window.oldChats={content:document.querySelector('#view > .content'),bar:document.querySelector('.classic-chat-filters'),tabs:document.querySelector('.bottom-tabs'),rows:new Map([...document.querySelectorAll('.conversation-wrap')].map(row=>[row.querySelector('[data-open-chat]').dataset.openChat,{row,image:row.querySelector('img')}]))};oldChats.content.scrollTop=350;oldChats.top=oldChats.content.scrollTop;});
  const target=initial.roles[20].id;
  await page.evaluate(async id=>{await Pipi.act('conversation.unread',{roleId:id});Pipi.refresh();},target);await turn(page);
  const preserved=await page.evaluate(id=>({content:oldChats.content===document.querySelector('#view > .content'),bar:oldChats.bar===document.querySelector('.classic-chat-filters'),tabs:oldChats.tabs===document.querySelector('.bottom-tabs'),rows:[...oldChats.rows].every(([id,old])=>{const row=document.querySelector('[data-open-chat="'+CSS.escape(id)+'"]')?.closest('.conversation-wrap');return row===old.row&&row.querySelector('img')===old.image;}),scrollDelta:oldChats.content.scrollTop-oldChats.top,unread:document.querySelector('[data-open-chat="'+CSS.escape(id)+'"] .unread-badge')?.textContent}),target);
  assert.equal(preserved.content,true);assert.equal(preserved.bar,true);assert.equal(preserved.tabs,true);assert.equal(preserved.rows,true);assert.ok(Math.abs(preserved.scrollDelta)<=1,JSON.stringify(preserved));assert.equal(preserved.unread,'1');
  await page.evaluate(async id=>{await Pipi.act('conversation.pin',{roleId:id,pinned:true});Pipi.refresh();},target);await turn(page);
  assert.equal(await page.$eval('.conversation-wrap [data-open-chat]',node=>node.dataset.openChat),target);
  assert.equal(await page.$$eval('.classic-chat-filters',nodes=>nodes.length),1);
  await page.click('.classic-chat-filters [data-filter=unread]');
  assert.deepEqual(await page.$$eval('.conversation-wrap:not([hidden]) [data-open-chat]',nodes=>nodes.map(node=>node.dataset.openChat)),[target]);
  await page.click('.classic-chat-filters [data-filter=all]');await turn(page);
  const geometry=await page.evaluate(async()=>{
   const content=document.querySelector('#view > .content'),rows=[...content.querySelectorAll('.conversation-wrap')];
   const saved=rows.map(row=>row.style.contentVisibility);for(const row of rows)row.style.contentVisibility='visible';await new Promise(requestAnimationFrame);
   const before={height:content.scrollHeight,rects:rows.slice(0,5).map(row=>{const r=row.getBoundingClientRect();return [r.x,r.y,r.width,r.height];})};
   rows.forEach((row,index)=>row.style.contentVisibility=saved[index]);await new Promise(requestAnimationFrame);
   return {supports:CSS.supports('content-visibility','auto'),heightDelta:content.scrollHeight-before.height,rectDeltas:rows.slice(0,5).map((row,i)=>{const r=row.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map((v,j)=>v-before.rects[i][j]);})};
  });assert.ok(Math.abs(geometry.heightDelta)<=1,JSON.stringify(geometry));assert.ok(geometry.rectDeltas.flat().every(delta=>Math.abs(delta)<1),JSON.stringify(geometry));
  await page.screenshot({path:path.join(out,tag+'-chats.png')});
  await page.evaluate(()=>Pipi.showView('moments'));await page.waitForSelector('.moment-card .moment-photo');await page.waitForFunction(()=>!document.querySelector('.navigation-snapshot'));await turn(page);
  await page.evaluate(()=>{const content=document.querySelector('.moments-content'),card=document.querySelector('.moment-expand').closest('.moment-card');window.oldMoment={content,card,image:card.querySelector('.moment-photo'),cover:document.querySelector('.moments-cover')};card.querySelector('.moment-expand').click();card.querySelector('.moment-meta').scrollIntoView({block:'center'});});await turn(page);
  await page.evaluate(()=>{oldMoment.top=oldMoment.content.scrollTop;oldMoment.card.querySelector('.moment-actions').open=true;});
  await page.evaluate(()=>oldMoment.card.querySelector('[data-like]').click());await page.waitForFunction(()=>document.querySelector('[data-moment-id="'+CSS.escape(oldMoment.card.dataset.momentId)+'"] [data-like]').getAttribute('aria-pressed')==='true');await turn(page);
  let moment=await page.evaluate(()=>({card:oldMoment.card===document.querySelector('[data-moment-id="'+CSS.escape(oldMoment.card.dataset.momentId)+'"]'),image:oldMoment.image===oldMoment.card.querySelector('.moment-photo')&&oldMoment.image.isConnected,cover:oldMoment.cover===document.querySelector('.moments-cover'),content:oldMoment.content===document.querySelector('.moments-content'),expanded:oldMoment.card.querySelector('.moment-expand')?.getAttribute('aria-expanded'),scrollDelta:oldMoment.content.scrollTop-oldMoment.top}));
  assert.equal(moment.card,true);assert.equal(moment.image,true);assert.equal(moment.cover,true);assert.equal(moment.content,true);assert.equal(moment.expanded,'true');assert.ok(Math.abs(moment.scrollDelta)<=1,JSON.stringify(moment));
  await page.evaluate(()=>{oldMoment.card.querySelector('.moment-actions').open=true;oldMoment.card.querySelector('.moment-action-menu [data-comment]').click();});await page.waitForSelector('.moment-comment-bar textarea');await page.type('.moment-comment-bar textarea','局部评论：图片不重建');await page.click('.moment-comment-bar button[type=submit]');
  await page.waitForFunction(()=>oldMoment.card.querySelector('.moment-comments')?.textContent.includes('局部评论'));await turn(page);
  assert.equal(await page.evaluate(()=>oldMoment.image===oldMoment.card.querySelector('.moment-photo')&&oldMoment.card.isConnected&&oldMoment.image.isConnected),true);
  await page.screenshot({path:path.join(out,tag+'-moments.png')});
  await page.evaluate(id=>Pipi.showView('chat',id),friend.id);await page.waitForSelector('#chat-messages [data-message]');await page.waitForFunction(()=>!document.querySelector('.navigation-snapshot')&&!document.querySelector('.chat-history-more[aria-busy]')&&[...document.querySelectorAll('#chat-messages .message-image')].every(image=>image.complete));await turn(page);
  await page.evaluate(()=>{PipiEngine.stop();const list=document.querySelector('#chat-messages');list.scrollTop=Math.max(0,list.scrollHeight-list.clientHeight-250);list.dataset.pinned='false';window.oldChat={list,input:document.querySelector('#compose-text'),rows:new Map([...list.querySelectorAll('[data-message]')].map(row=>[row.dataset.message,row])),top:list.scrollTop};});
  await page.evaluate(()=>{
   const current=Pipi.getState(),roleId=document.querySelector('#view').dataset.chatRole,id=crypto.randomUUID();
   Pipi.receiveState({...current,revision:current.revision+1,messages:[...current.messages,{id,roleId,sender:'assistant',type:'text',status:'sent',createdAt:Date.now(),content:'新到的一条消息'}]});
  });await turn(page);
  const chat=await page.evaluate(()=>({list:oldChat.list===document.querySelector('#chat-messages'),input:oldChat.input===document.querySelector('#compose-text'),rows:[...oldChat.rows].filter(([id])=>document.querySelector('[data-message="'+CSS.escape(id)+'"]')).every(([id,row])=>row===document.querySelector('[data-message="'+CSS.escape(id)+'"]')),changed:[...oldChat.rows].filter(([id,row])=>document.querySelector('[data-message="'+CSS.escape(id)+'"]')&&row!==document.querySelector('[data-message="'+CSS.escape(id)+'"]')).map(([id,row])=>({id,text:row.textContent.slice(0,35)})),scrollDelta:document.querySelector('#chat-messages').scrollTop-oldChat.top,newText:document.querySelector('#chat-messages').textContent.includes('新到的一条消息')}));
  assert.equal(chat.list,true,JSON.stringify(chat));assert.equal(chat.input,true,JSON.stringify(chat));assert.equal(chat.rows,true,JSON.stringify(chat));assert.equal(chat.newText,true,JSON.stringify(chat));assert.ok(Math.abs(chat.scrollDelta)<=1,JSON.stringify(chat));
  await page.evaluate(()=>{for(const animation of document.getAnimations())if(animation.effect?.target?.closest?.('#view'))animation.finish();});await turn(page);
  const clip=await page.$eval('#chat-messages',list=>{const r=list.getBoundingClientRect();return {x:Math.ceil(r.left),y:Math.ceil(r.top)+8,width:Math.floor(r.width),height:Math.floor(r.height)-16};});
  const skippedRows=await page.evaluate(()=>{window.originalContainment=new Map([...document.querySelectorAll('#chat-messages .message-row')].map(row=>[row,row.style.contentVisibility]));for(const row of originalContainment.keys())row.style.contentVisibility='visible';return [...originalContainment.values()].filter(value=>value==='auto').length;});await turn(page);
  const shape=()=>page.evaluate(()=>{const list=document.querySelector('#chat-messages'),box=node=>{const r=node.getBoundingClientRect();return [r.x,r.y,r.width,r.height];};return {top:list.scrollTop,height:list.scrollHeight,rows:[...list.querySelectorAll('.message-row')].filter(row=>{const r=row.getBoundingClientRect();return r.bottom>list.getBoundingClientRect().top&&r.top<list.getBoundingClientRect().bottom;}).map(row=>{const bubble=row.querySelector('.message-bubble'),range=document.createRange();range.selectNodeContents(bubble);return {id:row.dataset.message,row:box(row),bubble:box(bubble),text:[...range.getClientRects()].map(r=>[r.x,r.y,r.width,r.height]),contain:row.style.containIntrinsicSize};})};});
  const beforePaint=await shape(),visible=await page.screenshot({clip});await page.evaluate(()=>{for(const [row,value]of originalContainment)row.style.contentVisibility=value;});await turn(page);
  const contained=await page.screenshot({clip}),a=await sharp(visible).removeAlpha().raw().toBuffer(),b=await sharp(contained).removeAlpha().raw().toBuffer();let changedPixels=0,maxDifference=0;
  for(let i=0;i<a.length;i+=3){const difference=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));maxDifference=Math.max(maxDifference,difference);if(difference>3)changedPixels++;}
  const paint={changedPixels,maxDifference,totalPixels:a.length/3,skippedRows};await fs.writeFile(path.join(out,tag+'-paint-geometry.json'),JSON.stringify({beforePaint,afterPaint:await shape()},null,2));await fs.writeFile(path.join(out,tag+'-chat-visible.png'),visible);await fs.writeFile(path.join(out,tag+'-chat-contained.png'),contained);
  assert.equal(changedPixels,0,'content-visibility must preserve bubble paint: '+JSON.stringify(paint));
  await page.screenshot({path:path.join(out,tag+'-chat.png')});assert.deepEqual(errors,[],'browser page errors');
  results.push({skin,width,height,chatList:preserved,containment:geometry,paint,moments:moment,chat,pageErrors:errors});console.log('PASS',tag,'row/avatar/input identity, reactions, scroll and containment geometry/paint');
 }catch(error){console.error(tag,'pageErrors:',errors,'evidence:',out);await page.screenshot({path:path.join(out,tag+'-failure.png')}).catch(()=>{});throw error;}
 finally{await context.close();await app.close();}
}
async function sseScenario(browser,out){
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-sse-ui-')),initial=S.initial();initial.settings.timezone='Asia/Shanghai';
 for(const module of Registry.modules)if(module.settings.some(field=>field.key==='enabled'))initial.settings.modules[module.id]={...Registry.values(initial,module.id),enabled:false};
 S.apply(initial,'role.save',{name:'实时连接测试',outreachEnabled:false,momentsAutoEnabled:false});
 const app=createApp({host:'127.0.0.1',port:0,dataDir:directory,initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[]}),context=await browser.createBrowserContext(),page=await context.newPage(),reads=[],errors=[];
 page.on('request',request=>{const route=new URL(request.url()).pathname;if(request.method()==='GET'&&['/api/sync','/api/state'].includes(route))reads.push({at:Date.now(),route});});page.on('pageerror',error=>errors.push(error.message));
 await page.evaluateOnNewDocument(()=>{
  const Native=EventSource;window.sseEvidence={sources:[],beats:[]};window.EventSource=class extends Native{constructor(...args){super(...args);sseEvidence.sources.push(this);this.addEventListener('heartbeat',event=>sseEvidence.beats.push({at:Date.now(),data:JSON.parse(event.data)}));}};
 });
 try{
  await app.listen();await page.goto('http://127.0.0.1:'+app.server.address().port,{waitUntil:'domcontentloaded'});await page.click('#dismiss-notice');await page.waitForSelector('#auth-form [name=displayName]');
  await page.evaluate(()=>{const form=document.querySelector('#auth-form');form.elements.displayName.value='实时连接验收';form.elements.password.value=form.elements.confirmPassword.value='Isolated-sse-ui-2026!';form.requestSubmit();});
  await page.waitForFunction(()=>PipiEngine.connectionHealthy());await new Promise(resolve=>setTimeout(resolve,1000));
  await page.evaluate(()=>{void(async()=>{const controller=new AbortController();try{const response=await fetch('/api/events',{signal:controller.signal}),reader=response.body.getReader(),decoder=new TextDecoder();let text='';while(!text.includes('event: heartbeat')){const {value,done}=await reader.read();if(done)break;text+=decoder.decode(value,{stream:true});}sseEvidence.rawHeartbeat=text;controller.abort();}catch(error){if(error.name!=='AbortError')sseEvidence.error=error.message;}})();});
  const start=Date.now();await new Promise(resolve=>setTimeout(resolve,36000));
  const online=reads.filter(read=>read.at>=start),wire=await page.evaluate(()=>({beats:sseEvidence.beats,raw:sseEvidence.rawHeartbeat,error:sseEvidence.error,healthy:PipiEngine.connectionHealthy()}));
  assert.equal(online.length,0,JSON.stringify(online));assert.equal(wire.healthy,true);assert.ok(wire.beats.length>=2,JSON.stringify(wire));assert.match(wire.raw,/: heartbeat\n\nevent: heartbeat\ndata:/);assert.equal(wire.error,undefined);
  console.log('PASS SSE healthy for 36s: zero polling; native heartbeat and legacy comment both observed');
  const firstRequest=page.waitForRequest(request=>request.method()==='GET'&&['/api/sync','/api/state'].includes(new URL(request.url()).pathname),{timeout:17000});
  const disconnected=Date.now();await page.evaluate(()=>sseEvidence.sources[0].close());await firstRequest;
  const first=reads.at(-1).at;assert.ok(first-disconnected<=16000);
  const nextRequest=page.waitForRequest(request=>request.method()==='GET'&&['/api/sync','/api/state'].includes(new URL(request.url()).pathname),{timeout:17000});await nextRequest;const second=reads.at(-1).at;
  assert.ok(second-first>=14000&&second-first<=16500,String(second-first));assert.deepEqual(errors,[]);
  const result={onlineWindowMs:Date.now()-start,zeroPollingWindowMs:36000,onlineReads:online.length,heartbeatCount:wire.beats.length,legacyCommentPresent:true,disconnectToFallbackMs:first-disconnected,fallbackIntervalMs:second-first,pageErrors:errors};
  await fs.writeFile(path.join(out,'sse.json'),JSON.stringify(result,null,2));console.log('PASS SSE disconnect fallback',JSON.stringify(result));return result;
 }finally{await context.close();await app.close();}
}
(async()=>{
 const out=process.env.PIPI_INCREMENTAL_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'pipi-incremental-evidence-'));await fs.mkdir(out,{recursive:true});
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking','--disable-component-update','--no-proxy-server']});
 try{for(const skin of ['classic','waterdrop'])for(const [width,height]of [[390,844],[1280,900]])await scenario(browser,out,skin,width,height);const sse=process.env.PIPI_SKIP_SSE_BROWSER?null:await sseScenario(browser,out);await fs.writeFile(path.join(out,'result.json'),JSON.stringify({results,sse},null,2));console.log(JSON.stringify({out,passed:results.length}));}finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
