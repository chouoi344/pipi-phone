'use strict';
// Run with node --test tests/schedule-upgrade-browser.cjs. All HTTP and model traffic stays on ephemeral loopback ports.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict');
const local=file=>require(path.join(process.cwd(),file));
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright'),sharp=require('sharp');
const S=local('lib/state.cjs'),D=local('lib/engine/modules/schedule.cjs'),Data=local('lib/engine/schedule-data.cjs'),Panel=local('lib/engine/life-panel.cjs');
const qa=path.resolve(process.env.PIPI_VALIDATION_DIR||'artifacts/audit-local/current/schedule');
fs.mkdirSync(qa,{recursive:true});
const out=process.env.PIPI_SHOTS||path.join(qa,'after-shots');fs.mkdirSync(out,{recursive:true});
const dataDir=fs.mkdtempSync(path.join(qa,'schedule-browser-'));
// Keep the simulated clock on the actual business day, including before 07:00 UTC.
const anchor=Date.parse(new Date(Date.now()-7*3600000).toISOString().slice(0,10)+'T20:30:00Z');
let statusOverride;
let browser,app,provider,base,cookie='',csrf='',calls=0,fail=false,phase=0,offset=0;
const pref={identity:'书店店员',living:'住在离书店两站路的小公寓',routineWorkday:'七点半起床，十点到店',routineRestday:'自然醒，下午逛街',weeklyFixed:'周日下午整理书架',periodic:'每月一次读书会',vacations:'周二休息',socialCircle:'几个读书会的老朋友',hobbiesPlaces:'书店、咖啡馆和公园',phoneHabits:'忙完会看消息'};
const hours=[0,7,8,9,10,11,12,13,14,15,16,17,18,20,24],acts=['熟睡','洗漱','吃早餐','骑车去书店','整理新书','接待读者','和同事吃午饭','午后小憩','翻看新到的画册','和读者聊新书','整理书架','骑车回家','做晚饭','在沙发上读小说'];
const plan={mood:'轻松',daySummary:'在店里忙碌又充实的一天',temporaryOutfits:{outdoor:'白色棉衬衫配浅蓝色牛仔裤',home:'灰色针织开衫'},slots:acts.map((activity,i)=>({activity,start:String(hours[i]).padStart(2,'0')+':00',end:i===13?'23:59':String(hours[i+1]).padStart(2,'0')+':00',scene:i>=3&&i<11?'书店':'家中',outfitType:i>=3&&i<11?'outdoor':'home',phone:i===10?'glance':'free'}))};
async function post(route,body){
 const response=await fetch(base+route,{method:'POST',headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});
 const result=await response.json();
 if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
 if(result.csrfToken)csrf=result.csrfToken;
 assert.equal(response.status,200,result.error);return result;
}
async function main(){
 process.env.ALLOW_PRIVATE_PROVIDERS='1';
 provider=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  calls++;res.setHeader('Content-Type','application/json');
  await new Promise(r=>setTimeout(r,540));
  res.end(JSON.stringify({choices:[{message:{role:'assistant',content:fail?'invalid':JSON.stringify(plan)}}]}));
 });
 await new Promise(r=>provider.listen(0,'127.0.0.1',r));
 const source='http://127.0.0.1:'+provider.address().port+'/v1';
 const view=Panel.view;
 Panel.view=(s,id,o)=>{const p=s.engine.data.schedule?.days?.[id],at=p?.slots?.[12]?.endAt;
   const result=view(s,id,{...o,now:phase===1&&at?at-1500:phase===2&&at?at+1000:phase===3&&p?p.endAt+1:anchor});
   if(statusOverride)result.schedule.generation={stage:statusOverride==='other'?'profile':'daily',status:'failed',day:statusOverride==='old'?'2020-01-01':result.schedule.today};return result;};
 app=local('server.cjs').createApp({demoModel:true,host:'127.0.0.1',dataDir,port:0,mediaTimers:false,initialState:()=>{
  const s=local('scripts/sample-data.cjs').sampleState();s.settings.timezone='UTC';s.messages=[];
  S.apply(s,'role.save',{name:'陈小禾',prompt:'书店店员'});
  for(const role of s.roles){D.saveSettings(s,role.id,{enabled:true,weatherEnabled:false,autoGenerate:false,surpriseProbability:0});D.saveProfile(s,role.id,pref);
   S.message(s,role,'user','今天店里忙吗？');S.message(s,role,'assistant','刚把新到的书摆好，终于能坐一会儿了。');S.message(s,role,'user','有看到喜欢的吗');S.message(s,role,'assistant','有本画册，里面那片海和你上次说的很像。');
  }return s;
 }});
 await app.listen();base='http://127.0.0.1:'+app.server.address().port;
 const {state}=await post('/api/setup',{password:require('crypto').randomUUID(),displayName:'小雨'});
 const ai=state.settings.ai;ai.sources.push({id:'mock',name:'隔离日程',baseUrl:source,key:'QA_ONLY',builtin:false});ai.models=[{id:'plan',sourceId:'mock',kind:'chat',model:'schedule-test',capabilities:['text'],extraBody:{}}];ai.assign.chat='plan';await post('/api/engine/models',{ai});
 browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
 console.log('Chrome',browser.version());
 // Two clients, one idle focused field. One pass uses the natural 30s empty-plan timer.
 for(const [i,refresh] of ['pageshow','timer'].entries()){
  const id=state.roles[i].id,other='另一端已改成作家',page=await browser.newPage({viewport:{width:430,height:932},serviceWorkers:'block'});
  const save=identity=>post('/api/engine/life',{action:'saveConfiguration',roleId:id,sections:{profile:{identity}}});
  try{
   await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
   await page.context().addCookies([{name:cookie.split('=')[0],value:cookie.slice(cookie.indexOf('=')+1),url:base}]);
   await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
   await page.goto(base);await page.locator('#view[data-route=chats]').waitFor();
   await page.evaluate(id=>Pipi.showView('role-config',id,false,true),id);
   await page.locator('[data-life-category=schedule]').click();
   const field=page.locator('textarea[data-life-field=identity]');
   await field.waitFor({state:'attached'});await page.waitForTimeout(800);
   await field.evaluate(el=>{el.closest('details').open=true;el.focus();el.setSelectionRange(1,3);});
   assert.equal(await field.inputValue(),pref.identity);
   const read=page.waitForResponse(r=>r.url().includes('/api/engine/life?'),{timeout:40000});
   await save(other);
   if(refresh==='pageshow')await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
   await read;await page.waitForTimeout(240);
   console.log(refresh,await field.evaluate(el=>[el.value,el.closest('details').open,document.activeElement===el,el.selectionStart,el.selectionEnd]));
   assert.deepEqual(await field.evaluate(el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,1,3]);
   await field.press('End');await field.press('1');
   const result=page.waitForResponse(r=>r.url().endsWith('/api/engine/life')&&r.request().method()==='POST');
   await page.locator('[data-life-action=saveAll]').click();
   const response=await result,body=await response.json();
   const value=local('tests/fixtures/stored-state.cjs').readState(app.db).engine.data.schedule.profiles[id].identity;
   console.log('02',refresh,response.status(),value);
   if(response.status()===409){assert.equal(body.code,'PROFILE_CHANGED');assert.equal(value,other);}
   else{assert.equal(response.status(),200);assert.equal(value,other+'1');}
  }finally{await page.close();await save(pref.identity);}
 }
 for(const [i,skin] of ['classic','moon','waterdrop'].entries()){
  const id=state.roles[i].id,page=await browser.newPage({viewport:{width:430,height:932},deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
  const errors=[];let posts=0,reads=0;
  page.setDefaultTimeout(7500);page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().includes('/api/engine/schedule')&&r.method()==='POST')posts++;if(r.url().includes('/api/engine/life?'))reads++});
  await page.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  await page.context().addCookies([{name:cookie.split('=')[0],value:cookie.slice(cookie.indexOf('=')+1),url:base}]);
  await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
  async function shot(label){
    await page.waitForTimeout(320);
    const file=path.join(out,'after-'+skin+'-'+label+'.png');
    await page.screenshot({path:file,animations:'disabled'});const {info}=await sharp(file).raw().toBuffer({resolveWithObject:true});assert.deepEqual([info.width,info.height],[860,1864]);console.log(file,fs.statSync(file).size);
  }
  try{
   await page.goto(base);await page.locator('#view[data-route=chats]').waitFor();
   await page.evaluate(({id,skin})=>{PipiSkins.configure({moonActivated:true,waterdropActivated:true});PipiSkins.select(skin);Pipi.showView('role-config',id,false,true);},{id,skin});
   const generate=page.locator('[data-life-action=generateToday]'),timeline=page.locator('[data-life-action=viewTimeline]'),toggle=page.locator('[aria-label=开启日程]');
   await page.locator('[data-life-category=schedule]').click();await generate.waitFor();await page.waitForTimeout(450);
   assert.equal(await page.locator('html').getAttribute('data-skin'),skin);
   const check=async name=>{
    const overflow=[];
    for(const width of [320,360,390,430]){
     await page.setViewportSize({width,height:932});await page.waitForTimeout(100);
     const n=await page.evaluate(()=>Math.max(...[document.documentElement,document.body,...document.querySelectorAll('#view,[data-life-root],[data-life-panel=schedule],.life-schedule-overview,.life-generate-today,.life-timeline-scroll')].map(e=>e.scrollWidth-e.clientWidth)));
     overflow.push(n);assert.equal(n,0,name+width+' overflow '+n);
    }console.log(skin,name,overflow);
   };
   await check('empty');await shot('empty');
   await page.evaluate(()=>{window.origPaired=Pipi.isPaired;Pipi.isPaired=()=>true;Pipi.refresh();});assert.equal(await generate.count(),0);
   await page.evaluate(()=>{Pipi.isPaired=window.origPaired;Pipi.refresh();});await generate.waitFor();
   fail=true;await generate.evaluate(e=>{e.click();e.click()});assert.equal(await generate.isDisabled(),true);
   await page.waitForFunction(()=>document.querySelector('[data-life-action=generateToday]')?.disabled===false,null,{timeout:18000});assert.equal(posts,1);
   fail=false;await generate.click();await generate.waitFor({state:'detached',timeout:15000});assert.equal(posts,2);
   await check('normal');await page.waitForTimeout(2000);
   if(!i)await shot('normal');
   const reload=async()=>{const done=page.waitForResponse(r=>r.url().includes('/api/engine/life?'));await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await done;await page.waitForTimeout(160);};
   for(const status of ['old','other','today',null]){
     statusOverride=status;await reload();assert.equal(await generate.count(),status==='today'?1:0);
   }
   const draft=page.locator('textarea[data-life-field=identity]');
   const position=await draft.evaluate(el=>{el.closest('details').open=true;el.focus({preventScroll:true});el.value='未提交测试文本';el.dispatchEvent(new Event('input'));el.setSelectionRange(2,3);const root=el.closest('[data-life-root]');root.scrollTop=84;return root.scrollTop;});
   await reload();assert.deepEqual(await draft.evaluate(el=>[el.value,document.activeElement===el,el.selectionStart,el.selectionEnd,el.closest('[data-life-root]').scrollTop]),['未提交测试文本',true,2,3,position]);console.log(skin,'focus/caret/scroll',position);
   await draft.evaluate(el=>{el.value='书店店员';el.dispatchEvent(new Event('input'));el.blur();el.closest('details').open=false;el.closest('[data-life-root]').scrollTop=0});
   phase=1;await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await page.waitForTimeout(350);
   await timeline.click();const current=page.locator('.life-timeline-row[aria-current=time]');
   assert.equal(await page.locator('.life-timeline-row').count(),14);assert.equal(await current.count(),1);
   const before=await current.innerText();const scroll=await page.locator('.life-timeline-scroll').evaluate(el=>{el.scrollTop=225;return el.scrollTop;});phase=2;
   await page.waitForFunction(text=>document.querySelector('.life-timeline-row[aria-current=time]')?.innerText!==text,before);
   assert.equal(await current.count(),1);assert((await current.innerText()).includes(await page.locator('.life-now-activity dd').innerText()));console.log(skin,'boundary',before,await current.innerText());
   assert.equal(await page.locator('.life-timeline-scroll').evaluate(el=>el.scrollTop),scroll);console.log(skin,'dialog scroll',scroll);
   await check('timeline');
   await toggle.evaluate(el=>el.click());await current.waitFor({state:'detached'});assert.equal(await timeline.count(),0);
   await check('off');if(!i)await shot('off');
   await toggle.evaluate(el=>el.click());await timeline.waitFor();phase=3;await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await generate.waitFor();
   await page.evaluate(id=>Pipi.showView('chat',id,false,true),id);await page.locator('#view[data-route=chat]').waitFor();await page.waitForTimeout(500);const n=reads;
   await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await page.waitForTimeout(330);assert.equal(reads,n);
   if(!i)await shot('chat');
   await page.evaluate(id=>Pipi.showView('role-config',id,false,true),id);
   await page.locator('[data-life-category=schedule]').click();await generate.waitFor();assert.equal(await generate.count(),1);
   const nextId=state.roles[(i+1)%state.roles.length].id;
   const held=Promise.withResolvers(),ready=Promise.withResolvers();
   await page.route('**/api/engine/life?roleId='+id,async route=>{const response=await route.fetch();ready.resolve();await held.promise;await route.fulfill({response});},{times:1});
   await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));await ready.promise;
   try{
    await page.evaluate(id=>Pipi.showView('role-config',id,false,true),nextId);
    await page.locator('[data-life-category=schedule]').click();await page.waitForFunction(id=>document.querySelector('[data-life-root]')?.dataset.lifeRoot===id,nextId);
   }finally{held.resolve();}
   await page.waitForTimeout(300);assert.equal(await page.locator('[data-life-root]').getAttribute('data-life-root'),nextId);phase=0;
   console.log({skin,posts,reads,calls,errors});assert.deepEqual(errors,[]);
  }catch(error){console.log('PAGE',errors,(await page.locator('body').innerText()).slice(-700));throw error;}finally{await page.close();}
 }
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{await browser?.close();await app?.close();provider?.closeAllConnections();provider?.close();if(path.dirname(dataDir)===qa&&path.basename(dataDir).startsWith('schedule-browser-'))fs.rmSync(dataDir,{recursive:true,force:true,maxRetries:3});});
