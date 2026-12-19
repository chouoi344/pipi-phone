// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Run against an isolated app with synthetic contacts. PIPI_REPLY_SHOTS enables evidence capture.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs/promises'),os=require('node:os');
const {chromium,webkit}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),activation=require('./fixtures/waterdrop-activation.cjs');
const output=process.env.PIPI_REPLY_SHOTS;
function fixture(){
 const state=S.initial(),now=Date.now();
 for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))R.apply(state,mod.id,{enabled:false});
 for(const name of ['林见夏','许知远'])S.apply(state,'role.save',{name,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
 state.profile.name='林夏';
 const a=state.roles.find(r=>r.name==='林见夏').id,b=state.roles.find(r=>r.name==='许知远').id;
 const comments=[];
 const add=(id,authorId,content,replyTo)=>{
  const target=comments.find(c=>c.id===replyTo);
  comments.push({id,authorId,content,createdAt:now-(9-comments.length)*60000,...(target?{replyTo,replyToAuthorId:target.authorId}:{})});
 };
 add('rain',a,'后来下雨了吗？');
 add('shelter','me','下了，在桥下躲了会儿。','rain');
 add('water',b,'桥边那家糖水铺还在吗？','shelter');
 add('shop','me','在呀，老板还送了我一枝花。','water');
 add('walk',a,'周末一起去吧。');
 add('meet',b,'好啊，老地方见？','walk');
 state.moments=[{id:'garden',authorId:'me',content:'赶在落雨之前去了河边。路边的栀子花都开了。',createdAt:now-21*60000,visibility:'all',images:[],likes:[a],mentions:[],comments}];
 S.notifications(state);return state;
}
async function run(browser,kind,skin,width){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-reply-review-'));
 activation.seedInstallation(dir);const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,initialState:fixture,mediaTimers:false,providerUrlAllowlist:[],waterdropPublicKey:activation.publicKey});
 const height=width===320?640:844,prefix=[kind,skin,width].join('-'),errors=[],checks=[];let context,p;
 try{
  const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
  context=await browser.newContext({viewport:{width,height},screen:{width,height},deviceScaleFactor:2,isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  p=await context.newPage();p.setDefaultTimeout(5600);p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
  const wait=()=>p.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))});
  const shot=async key=>{await wait();if(output)await p.screenshot({path:path.join(output,prefix+'-'+key+'.png')});};
  const input=p.locator('.moment-comment-bar textarea'),bar=p.locator('.moment-comment-bar'),feed=p.locator('#view .moment-card'),detail=p.locator('#overlay .moment-detail');
  const row=(area,id)=>area.locator('[data-reply-to="'+id+'"]');
  await p.goto(origin);await p.locator('#dismiss-notice').click();
  await p.locator('[name=displayName]').fill('林夏');
  for(const name of ['password','confirmPassword'])await p.locator('[name='+name+']').fill('Reply-Only-Local-2026');
  await p.locator('#auth-form [type=submit]').click();await p.locator('#view[data-route=chats]').waitFor();
  await p.evaluate(async({skin,code})=>{PipiSkins.configure(await Pipi.api('/api/appearance/waterdrop',{code}));await PipiSkins.select(skin);Pipi.showView('moments');},{skin,code:activation.code});
  await feed.waitFor();await p.waitForFunction(()=>!PipiViewStack.active().isTransitioning());
  await feed.evaluate(el=>el.scrollIntoView({block:'end'}));await shot('feed');
  const relations=async area=>area.locator('.moment-comment').evaluateAll(items=>items.map(el=>{
   const names=[...el.querySelectorAll('strong')],verb=el.querySelector('.moment-reply-verb');
   const gap=verb?[verb.getBoundingClientRect().left-names[0].getBoundingClientRect().right,names[1].getBoundingClientRect().left-verb.getBoundingClientRect().right]:null;
   return {id:el.dataset.replyTo,text:el.textContent,names:names.map(n=>n.textContent),colors:names.map(n=>getComputedStyle(n).color),verb:verb&&getComputedStyle(verb).color,gap};
  }));
  const verify=async(area,route)=>{
   const rows=await relations(area);checks.push({[route]:rows});
   assert.deepEqual(rows.map(row=>row.names),[['林见夏'],['林夏','林见夏'],['许知远','林夏'],['林夏','许知远'],['林见夏'],['许知远','林见夏']]);
   for(const row of rows){
    assert.equal(new Set(row.colors).size,1);
    if(row.names.length===1){assert.equal(row.verb,null);continue;}
    assert.notEqual(row.verb,row.colors[0]);assert.ok(row.gap?.every(n=>n>=4&&n<=8),JSON.stringify(row));
   }
   assert.ok(await area.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  };
  const recipient=async(name,quote)=>{
   await input.waitFor();const caption=bar.locator('.moment-reply-target');
   assert.equal(await caption.locator('strong').textContent(),name);
   assert.equal(await caption.locator('span').textContent(),quote);
   assert.equal(await input.getAttribute('aria-label'),'回复'+name);
   const visible=await bar.evaluate(el=>{
    const field=el.querySelector('textarea').getBoundingClientRect(),title=el.querySelector('.moment-reply-target').getBoundingClientRect();
    return title.height>0&&title.bottom<=field.top&&el.scrollWidth<=el.clientWidth+1;
   });
   assert.ok(visible);checks.push({name,quote,draft:await input.inputValue()});
  };
  await verify(feed,'feed');
  await row(feed,'walk').locator('strong').tap();await recipient('林见夏','周末一起去吧。');await input.press('Escape');
  await p.locator('#moment-unread-pill').tap();await p.locator('.moment-notification').first().waitFor();await shot('notices');
  const messages=await p.locator('.moment-notification').evaluateAll(items=>items.map(el=>[...el.querySelectorAll('.moment-notification-names strong')].map(n=>n.textContent)));
  checks.push({messages});assert.deepEqual(messages,[['许知远','林见夏'],['林见夏'],['许知远','林夏'],['林见夏'],['林见夏']]);
  await p.locator('.moment-notification').filter({hasText:'老地方'}).tap();
  await detail.waitFor();
  await detail.locator('.moment-comment.is-notification-target[data-reply-to=meet]').waitFor();
  assert.equal(await detail.locator('.is-notification-target').count(),1);
  await shot('detail');await verify(detail,'detail');
  // Both names on a reply belong to the same row. The whole tap area replies to that row's author.
  await row(detail,'meet').locator('strong').last().tap();await input.waitFor();
  await recipient('许知远','好啊，老地方见？');await shot('empty');await input.fill('好，还是下午四点吧。');await shot('typing');
  await recipient('许知远','好啊，老地方见？');
  await row(detail,'walk').locator('strong').first().tap();await input.fill('这次我记得带伞。');await shot('switch');
  await recipient('林见夏','周末一起去吧。');
  await row(detail,'rain').tap();assert.equal(await input.inputValue(),'');await recipient('林见夏','后来下雨了吗？');
  await row(detail,'walk').tap();assert.equal(await input.inputValue(),'这次我记得带伞。');
  await input.press('Escape');await row(detail,'shelter').tap();
  await p.locator('#overlay .sheet-action').filter({hasText:'回复'}).first().tap();
  await recipient('林夏','下了，在桥下躲了会儿。');await input.press('Escape');
  const send=async(content,target,names)=>{
   assert.equal(await input.inputValue(),content);
   const request=p.waitForRequest(req=>req.url().endsWith('/api/action')&&req.postDataJSON().type==='moment.comment');
   await bar.locator('button').tap();const {payload}=(await request).postDataJSON();
   assert.match(payload.requestId,/^[a-zA-Z0-9_-]{8,100}$/);
   assert.deepEqual(payload,{id:'garden',requestId:payload.requestId,content,...(target?{replyTo:target}:{})});
   await bar.waitFor({state:'detached'});
   const saved=await p.evaluate(()=>Pipi.getState().moments[0].comments.at(-1));
   assert.equal(saved.replyTo,target);assert.equal(saved.content,content);
   assert.equal(Boolean(saved.replyToAuthorId),Boolean(target));
   if(target)assert.ok(await p.evaluate(c=>Pipi.getState().moments[0].comments.find(x=>x.id===c.replyTo).authorId===c.replyToAuthorId,saved));
   for(const area of [feed,detail])assert.deepEqual(await row(area,saved.id).locator('strong').allTextContents(),names);
   checks.push({submitted:content,target:target||null,names});
  };
  await row(detail,'meet').locator('strong').first().tap();
  await send('好，还是下午四点吧。','meet',['林夏','许知远']);
  await row(detail,'walk').tap();await send('这次我记得带伞。','walk',['林夏','林见夏']);
  await row(detail,'rain').tap();await input.fill('还好没淋湿。');await send('还好没淋湿。','rain',['林夏','林见夏']);
  await detail.locator('.moment-actions summary').tap();await detail.locator('.moment-action-menu [data-comment]').tap();
  await input.waitFor();assert.equal(await bar.locator('.moment-reply-target').count(),0);
  assert.equal(await input.getAttribute('placeholder'),'评论');
  await input.fill('刚发现鞋底还沾着花瓣。');
  await send('刚发现鞋底还沾着花瓣。',undefined,['林夏']);
  await shot('posted');
  assert.deepEqual(errors,[]);console.log('PASS',prefix,'feed, notices, detail, recipient, drafts, own menu, 3 replies and 1 comment');
 }catch(error){if(p&&output)await p.screenshot({path:path.join(output,prefix+'-error.png')});throw error;}
 finally{
  if(output)await fs.writeFile(path.join(output,prefix+'.json'),JSON.stringify({checks,errors},null,2));
  await context?.close();await app.close();assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-reply-review-[a-z0-9]{6}$/i);await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
 }
}
(async()=>{
 if(output)await fs.mkdir(output,{recursive:true});
 for(const kind of process.argv.length>2?process.argv.slice(2):['chromium','webkit']){
  const browser=await (kind==='chromium'?chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE}):webkit.launch());
  try{for(const width of [390,320])for(const skin of ['waterdrop','classic'])await run(browser,kind,skin,width);}finally{await browser.close();}
 }
})().catch(err=>{console.error(err);process.exitCode=1;});
