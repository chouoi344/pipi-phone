// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Run separately with the shared Playwright setup. No clipboard or third-party service is used.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {webkit,chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const {createApp}=require('../server.cjs'),{sampleState}=require('../scripts/sample-data.cjs');
const audio='/api/media/'+'a'.repeat(64)+'.wav';
const password='test-only-audit59';
async function fixture(t,{chrome=false,home=false,updates}={}){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'audit59-web-'));
  const app=createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,providerUrlAllowlist:[],updates,initialState:()=>{
    const state=sampleState(),message=state.messages[0];
    const voice={...message,id:'probe-voice',type:'voice',content:'[语音]',meta:{audio,durationMs:2000},createdAt:message.createdAt+1};
    state.messages.push(voice);
    state.favorites=[{...voice,id:'probe-favorite',messageId:voice.id}];
    return state;
  }});
  let browser;
  t.after(async()=>{await browser?.close();await app.close();await fs.rm(dir,{recursive:true,maxRetries:3});});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  browser=chrome?await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE}):await webkit.launch();
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'Asia/Shanghai'});
  page.setDefaultTimeout(12000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const post=async endpoint=>{
    const response=await page.request.post(origin+'/api/'+endpoint,{headers:{Origin:origin},data:{password,...(endpoint==='setup'?{displayName:'隔离'}:{})}});
    assert.equal(response.status(),200);
    return response.json();
  };
  await post('setup');
  if(home)await page.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
  const status=async()=> (await page.request.get(origin+'/api/status')).json();
  const ready=async()=>{await page.goto(origin);await page.waitForFunction(()=>window.Pipi?.getState()?.profile&&document.querySelector('#view[data-route]'));};
  const show=async(name,arg)=>{
    await page.evaluate(([name,arg])=>Pipi.showView(name,arg),[name,arg]);
    await page.locator('#view[data-route="'+name+'"]').waitFor();
  };
  return {page,errors,post,status,show,ready,origin};
}

for(const home of [false,true])test('31/32 WebKit trusted tap starts clipboard and playback during gesture, standalone='+home,async t=>{
  const {page,errors,show,ready}=await fixture(t,{home});
  await page.addInitScript(()=>{
    let tap,start;
    document.addEventListener('click',event=>{tap=event;start=performance.now();},true);
    window.samples=[];
    function probe(kind){
      const span=document.createElement('span');span.textContent='probe';document.body.append(span);
      getSelection().selectAllChildren(span);
      const gesture=document.queryCommandEnabled('copy');
      span.remove();
      samples.push({kind,gesture,sync:!!tap?.eventPhase,trusted:tap?.isTrusted,ms:Math.round(performance.now()-start)});
    }
    Object.defineProperty(navigator,'clipboard',{value:{
      async writeText(text){probe('writeText');window.copied=text;},
      async write([item]){probe('write');window.copied=await (await item.getType('text/plain')).text();}
    }});
    document.execCommand=()=>{probe('exec');return false;};
    window.Audio=function(){return document.createElement('audio');};
    HTMLMediaElement.prototype.play=async function(){probe('play');};
    const request=window.fetch;
    window.fetch=async(...args)=>{
      if(String(args[0]).startsWith('/api/engine/usage?range=all'))await new Promise(resolve=>setTimeout(resolve,window.delay));
      return request(...args);
    };
  });
  const results=[];
  for(const reducedMotion of ['no-preference','reduce']){
    await page.emulateMedia({reducedMotion});await ready();
    const role=await page.evaluate(()=>Pipi.getState().messages.find(m=>m.type==='voice').roleId);
    await show('chat',role);
    await page.waitForFunction(()=>Pipi.getState().messages.some(m=>m.type==='text'));
    const text=await page.evaluate(()=>Pipi.getState().messages.find(m=>m.type==='text').content);
    const voice=page.locator('[data-bubble="probe-voice"]');
    const capture=async(action,trigger)=>{
      await page.evaluate(()=>{window.copied=null;samples.length=0;});
      await trigger();await page.waitForFunction(()=>samples.length>0);
      const sample=await page.evaluate(()=>samples[0]);results.push(sample);
      console.log(reducedMotion,action,sample);
      if(sample.kind!=='play')await page.waitForFunction(()=>window.copied!==null);
      await page.evaluate(()=>Pipi.afterOverlayBack());
    };
    const menu=async(el,label)=>{
      await el.dispatchEvent('contextmenu');await page.locator('[data-bubble-action]').filter({hasText:label}).tap();
    };
    await capture('direct',()=>voice.tap());
    await menu(voice,'停止播放');await page.evaluate(()=>Pipi.afterOverlayBack());
    await capture('copy',()=>menu(page.locator('[data-bubble]').filter({hasText:text}),'复制'));
    assert.equal(await page.evaluate(()=>window.copied),text);
    await capture('voice',()=>menu(voice,'播放语音'));
    await show('about');
    await page.locator('[data-action="connection-diagnostics"]').tap();
    for(const delay of [0,1900]){
      await page.evaluate(value=>{window.delay=value;},delay);
      await capture('checkup '+delay,()=>page.locator('[data-copy-checkup]').tap());
      const copied=await page.evaluate(()=>window.copied);
      assert.match(copied,/屁屁机体检单/);assert.doesNotMatch(copied,/隔离|林见夏/);
    }
  }
  assert.deepEqual(errors,[]);
  assert.ok(results.every(x=>x.gesture&&x.sync&&x.trusted));
});

for(const mode of ['denied','quota','offline','switch','memory','revoked','normal-offline','chrome-quota'])test('01/02 session in '+mode,async t=>{
  const {page,errors,post,status,ready,show,origin}=await fixture(t,{chrome:mode.startsWith('chrome')});
  let attempts=0,offline=false;
  await page.route('**/api/logout',r=>{attempts++;return offline?r.abort():r.continue();});
  if(mode==='denied')await page.addInitScript(()=>{
    for(const key of ['localStorage','sessionStorage','indexedDB'])Object.defineProperty(window,key,{get(){throw new DOMException('storage denied','SecurityError');}});
  });
  t.after(async()=>console.log(mode,'logout attempts',attempts,'errors',errors));
  await ready();
  await show('settings');
  if(mode.endsWith('quota')){
    const size=await page.evaluate(()=>{
      let n=0;
      for(let size=1024*1024;size;size>>=1){
        const pad='x'.repeat(size);
        try{for(;;){localStorage.setItem('pad'+n,pad);n+=size;}}catch(e){if(e.name!=='QuotaExceededError')throw e;}
      }
      try{localStorage.setItem('pipi.logout-pending','x'.repeat(64));return 0;}catch{return n;}
    });
    console.log('quota filled',size);assert.ok(size);
  }else if(mode==='revoked'){
    await page.evaluate(()=>{
      for(const name of ['getItem','setItem','removeItem'])Storage.prototype[name]=()=>{throw new DOMException('revoked','SecurityError');};
    });
  }else if(mode!=='denied'&&mode!=='normal-offline'){
    await page.evaluate(blockBoth=>{
      const set=Storage.prototype.setItem;
      Storage.prototype.setItem=function(...args){
        if(this===localStorage||blockBoth)throw new DOMException('quota','QuotaExceededError');
        return set.apply(this,args);
      };
    },mode==='memory');
  }
  offline=['offline','switch','memory','normal-offline'].includes(mode);
  const initial=await status();
  await page.locator('[data-action="logout"]').tap();await page.locator('#alert-confirm').tap();
  await page.waitForFunction(()=>document.querySelector('#auth-form')||document.querySelector('#retry-boot')&&document.querySelector('.inline-note')?.textContent.includes('尚未'));
  assert.equal(attempts,1);
  assert.equal(await page.evaluate(()=>!!Pipi.getState()?.messages),false);
  await page.evaluate(()=>PipiPageState.clearPending());
  assert.equal(await page.evaluate(()=>PipiLocalCache.peekScope()),'');
  if(offline){
    assert.equal((await status()).authenticated,true);
    offline=false;
    if(mode==='switch'){
      const session=await post('login');assert.notEqual(session.appSessionScope,initial.appSessionScope);
      await page.reload();await page.waitForFunction(()=>window.Pipi?.getState()?.profile);
      assert.equal((await status()).appSessionScope,session.appSessionScope);assert.equal(attempts,1);
      return;
    }
    if(mode==='normal-offline')await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    else if(mode==='memory')await page.locator('#retry-boot').tap();
    else await page.reload();
    await page.locator('#auth-form').waitFor();assert.equal(attempts,2);
  }
  assert.equal((await status()).authenticated,false);
  await page.goto(origin);await page.locator('#auth-form').waitFor();
  assert.equal(await page.evaluate(()=>!!Pipi.getState()?.messages),false);assert.deepEqual(errors,[]);
  if(mode==='denied'){
    await page.locator('[name=password]').fill(password);await page.locator('#auth-form [type=submit]').tap();
    await page.waitForFunction(()=>window.Pipi?.getState()?.profile);
    assert.equal((await status()).authenticated,true);
  }
});

test('28 ledger rolls over with local month until manually filtered',async t=>{
  const {page,show,ready,errors}=await fixture(t);
  await page.clock.setFixedTime(new Date('2026-12-31T23:59:57+08:00'));await ready();
  await page.clock.setFixedTime(new Date('2027-01-01T00:00:03+08:00'));
  await show('ledger');await page.locator('#ledger-add').tap();
  await page.locator('[name=amount]').fill('12.34');await page.locator('#overlay .modal-submit').tap();
  await page.waitForFunction(()=>Pipi.getState().ledger.some(item=>item.date==='2027-01-01'&&item.amountCents===1234));
  await page.evaluate(()=>Pipi.afterOverlayBack());
  assert.equal(await page.locator('#ledger-month').inputValue(),'2027-01');
  await page.locator('.ledger-entry').filter({hasText:'12.34'}).waitFor();
  await page.locator('#ledger-month').evaluate(el=>{el.value='2026-11';el.dispatchEvent(new Event('change',{bubbles:true}));});
  await page.clock.setFixedTime(new Date('2027-02-02T00:00:03+08:00'));await show('chats');await show('ledger');
  assert.equal(await page.locator('#ledger-month').inputValue(),'2026-11');assert.deepEqual(errors,[]);
});

test('24 Chrome leaving favorites cancels playback after a delayed blob fallback',async t=>{
  const {page,show,ready,errors}=await fixture(t,{chrome:true});
  let requests=0;
  const wav=Buffer.alloc(32044);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(32000,40);
  await page.route('**'+audio,async r=>{
    if(++requests===1)return r.fulfill({status:503});
    await new Promise(resolve=>setTimeout(resolve,1200));
    await r.fulfill({contentType:'audio/wav',body:wav});
  });
  await page.addInitScript(()=>{
    window.plays=[];const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){
      plays.push([document.querySelector('#view').dataset.route,this.isConnected]);
      return play.call(this);
    };
  });
  await ready();await show('favorites');await page.locator('[data-favorite-audio]').tap();
  await page.waitForTimeout(350);assert.equal(requests,2);await show('chats');
  await page.waitForTimeout(1400);console.log('play attempts',await page.evaluate(()=>plays));
  assert.deepEqual(await page.evaluate(()=>plays),[['favorites',true]]);assert.deepEqual(errors,[]);
});

test('21 browser observes late acceptance after HTTP timeout and continues through progress',async t=>{
  const updateDir=await fs.mkdtemp(path.join(os.tmpdir(),'audit59-queue-'));
  t.after(()=>fs.rm(updateDir,{recursive:true,force:true}));
  const write=(file,value)=>fs.writeFile(path.join(updateDir,file),JSON.stringify(value));
  await write('worker-ready.json',{updatedAt:new Date().toISOString()});
  const repository='isolated/pipi-phone',version='1.2.3',image='ghcr.io/'+repository+'@sha256:'+'b'.repeat(64);
  const {page,show,ready,errors}=await fixture(t,{chrome:true,updates:{repository,updateDir,currentVersion:'1.2.2',fetchImpl:async url=>{
    if(url.includes('versions/v'))await new Promise(resolve=>setTimeout(resolve,1300));
    return Response.json(url.endsWith('update.json')?{version,image}:{version,image,publishedAt:new Date().toISOString(),notes:'test'});
  }}});
  let submissions=0;
  page.on('request',request=>{if(request.url().endsWith('/api/updates/install'))submissions++;});
  await page.addInitScript(()=>{
    const set=window.setTimeout;
    window.setTimeout=(fn,ms,...args)=>set(fn,ms===45000?450:ms,...args);
  });
  await ready();await show('about');await page.locator('[data-update-entry] > summary').tap();
  await page.locator('[data-update-install]').tap();await page.locator('#alert-confirm').tap();
  const line=async text=>page.locator('.software-update-status').filter({hasText:text}).waitFor();
  await line('正在核实');await line('已排队');
  const job=JSON.parse(await fs.readFile(path.join(updateDir,'request.json'),'utf8'));
  assert.equal(job.version,version);
  const phase=value=>write('status.json',{...job,phase:value,updatedAt:new Date().toISOString()});
  await phase('downloading');await line('正在下载');await phase('succeeded');await line('更新完成');
  assert.equal(submissions,1);assert.deepEqual(errors,[]);
});

test('22 real Chrome service worker tracks a late reload and preserves the complete offline shell',async t=>{
  const http=require('node:http'),sw=await fs.readFile(path.join(__dirname,'../public/sw.js'));
  const held=Promise.withResolvers();
  let release='a',delay=0,offline=false,hold=false;
  const files=['/dist/app.css','/local-cache.js','/dist/app.bundle.js'];
  const urls=id=>files.map(file=>file+'?v='+id.repeat(16));
  const server=http.createServer((req,res)=>{
    if(req.url==='/sw.js'){res.setHeader('Content-Type','application/javascript');return res.end(sw);}
    if(offline)return req.socket.destroy();
    if(req.url==='/'){
      const id=release;
      const send=()=>{
        res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'public, no-cache','X-Pipi-Public-Shell':id.repeat(16)});
        res.end('<body>'+id+'<!-- '+urls(id).join(' ')+' --></body>');
      };
      return hold?held.promise.then(send):setTimeout(send,delay);
    }
    res.writeHead(200,{'Content-Length':'4','Cache-Control':'public, max-age=31536000, immutable'});res.end('test');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  t.after(async()=>{await browser.close();server.closeAllConnections();server.close();});
  const page=await browser.newPage();
  await page.addInitScript(()=>navigator.serviceWorker.addEventListener('message',event=>{if(event.data?.type==='pipi-shell-update-ready')window.notified=true;}));
  await page.goto(origin);
  await page.evaluate(()=>navigator.serviceWorker.register('/sw.js'));
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  const publish=async id=>{
    await page.evaluate(urls=>navigator.serviceWorker.controller.postMessage({type:'pipi-programs',urls}),urls(id));
    await page.evaluate(async id=>{
      for(let n=0;n<120;n++){
        const cached=await caches.match('/');
        if(cached?.headers.get('X-Pipi-Public-Shell')===id.repeat(16)&&!await caches.match('/.pipi-shell-update'))return;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      throw Error('offline shell unavailable');
    },id);
  };
  await publish('a');release='b';hold=true;
  const first=await page.reload({timeout:20000});
  assert.ok(first.fromServiceWorker());assert.equal(await page.locator('body').innerText(),'a');
  hold=false;held.resolve();
  await page.waitForFunction(()=>window.notified,null,{timeout:10000});
  assert.equal(await page.evaluate(async()=>!!await caches.match('/.pipi-shell-update')),true);
  offline=true;await page.reload();assert.equal(await page.locator('body').innerText(),'a');
  offline=false;delay=6500;await page.reload();assert.equal(await page.locator('body').innerText(),'b');
  delay=0;await publish('b');
  offline=true;await page.reload();assert.equal(await page.locator('body').innerText(),'b');
});
