// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),os=require('node:os');
const {appFunction}=require('./fixtures/app-source.cjs');
const source=file=>fs.readFileSync(path.join(__dirname,'../public',file),'utf8');
const turn=()=>new Promise(resolve=>setImmediate(resolve));

test('01/02 storage denial skips private preload and an offline logout only targets its original session',async()=>{
  for(const mode of ['denied','full']){
    const calls=[],session=new Map(),accounts=['a'.repeat(64),'b'.repeat(64)];
    const denied=()=>{throw new DOMException('denied','SecurityError');};
    const scope=vm.createContext({logoutPendingKey:'pending',sessionScope:accounts[0],csrf:'first',
      localStorage:{getItem:mode==='denied'?denied:()=>null,setItem(){throw new DOMException('full','QuotaExceededError');}},
      sessionStorage:mode==='denied'?{getItem:denied,setItem:denied}:{getItem:k=>session.get(k),setItem:(k,v)=>session.set(k,v),removeItem:k=>session.delete(k)},
      renderAuth(){},scheduleConnectionRecovery(){},api:async(url,_body,_method,_internal,options)=>{
        calls.push([url,options.headers['X-CSRF-Token']]);throw new TypeError('offline');
      }});
    vm.runInContext(['pendingLogout','clearPendingLogout','logout','reconcilePendingLogout'].map(name=>appFunction(name,'app')).join('\n'),scope);
    assert.equal(scope.pendingLogout(),mode==='denied'?null:'');
    await scope.logout();assert.equal(scope.pendingLogout(),accounts[0]);
    const next={authenticated:true,appSessionScope:accounts[1],csrfToken:'next'};
    assert.equal(await scope.reconcilePendingLogout(next),next);
    assert.deepEqual(calls,[['/api/logout','first']]);assert.ok(!scope.pendingLogout());
  }
});

test('24 switching favorites cancels a late blob, and stopping a successful fallback releases its URL',async()=>{
  const pending=Promise.withResolvers(),requests=[],revoked=[],notices=[];
  const rows=['a','b'].map(id=>{
    const src='/api/media/'+id.repeat(64)+'.wav';
    const button={addEventListener(k,fn){this[k]=fn;},setAttribute(){},querySelector:()=>({})};
    const audio={paused:true,isConnected:true,dataset:{},src,previousElementSibling:button,plays:0,getAttribute:()=>src,
      addEventListener(){},pause(){this.paused=true;},async play(){this.plays++;if(this.src===src)throw new Error('503');this.paused=false;}};
    button.nextElementSibling=audio;
    return {audio,button,tap:()=>button.click({currentTarget:button})};
  });
  const document={querySelectorAll:selector=>selector==='[data-favorite-audio]'?rows.map(r=>r.button):selector==='.favorite-audio'?rows.map(r=>r.audio):[]};
  const window={Pipi:{toast:text=>notices.push(text)}};
  vm.runInNewContext(source('features.js').replace('window.PipiFeatures =','window.bindMedia=bindFavoriteMedia;window.PipiFeatures ='),{window,document,AbortController,
    fetch:async(_src,options)=>{requests.push(options.signal);return {ok:true,blob:()=>requests.length===1?pending.promise:Promise.resolve(new Blob(['second']))};},
    URL:{createObjectURL:()=> 'blob:test',revokeObjectURL:url=>revoked.push(url)}});
  window.bindMedia();
  const first=rows[0].tap();await turn();await rows[1].tap();
  assert.ok(requests[0].aborted);pending.resolve(new Blob(['first']));await first;
  assert.equal(rows[0].audio.plays,1);assert.equal(rows[1].audio.plays,2);
  await rows[1].tap();assert.deepEqual(revoked,['blob:test']);assert.deepEqual(notices,[]);
});

test('32 delayed clipboard data is discarded on session change and unsupported promised items fall back once',async()=>{
  for(const mode of ['reset','unsupported','ok']){
    const gate=Promise.withResolvers(),calls=[],texts=[];
    class ClipboardItem{
      constructor(data){if(mode==='unsupported')throw new TypeError();this.data=data;}
    }
    const navigator={clipboard:{async write([item]){
      calls.push('write');const blob=await item.data['text/plain'];texts.push(await blob.text());
    }}};
    const window={Pipi:{toast:()=>calls.push('toast'),copyText:value=>{calls.push('copyText');texts.push(value);},
      getState:()=>({roles:[]}),checkupEnvironment:()=>({online:true,state:'online'}),api:url=>url==='/api/status'?{version:'1.2.3'}:gate.promise}};
    vm.runInNewContext(source('usage-ui.js'),{window,ClipboardItem,navigator,Blob});
    const copy=window.PipiUsage.copyCheckup(true);
    assert.deepEqual(calls,mode==='unsupported'?[]:['write']);
    if(mode==='reset')window.PipiUsage.reset();
    gate.resolve({logs:{items:[]},rounds:[]});await copy;
    assert.deepEqual(calls,mode==='unsupported'?['copyText']:mode==='reset'?['write']:['write','toast']);
    if(mode==='reset')assert.deepEqual(texts,[]);
    else{assert.equal(texts.length,1);assert.match(texts[0],/版本 1\.2\.3/);assert.match(texts[0],/回复耗时/);}
  }
});

test('23 dictation failures never claim a released recording is saved, hold-to-text retains it',async()=>{
  const failures=[];
  for(const failure of [{code:'NETWORK_ERROR'},{code:'NETWORK_TIMEOUT'},{status:429},{status:503},null]){
    for(const hold of [true,false]){
      const session={mode:hold?'text':'dictation',durationMs:800,chunks:[new Blob(['audio'])],roleId:'friend'};
      const calls=[],notices=[],deps={recordingSession:session,composeText:'原草稿'};
      const context=vm.createContext({deps,Blob,AbortController,clearTimeout,
        window:{PipiEngine:{serviceReady:()=>true}},syncComposerControls(){},paintVoiceConfirm(){},
        openVoiceConfirm(s){s.card={isConnected:true};},recordingAudio:async()=>'/sample',
        api:async url=>{calls.push(url);if(failure)throw failure;return {text:' '};},toast:text=>notices.push(text)});
      vm.runInContext(['finishRecording','releaseRecordingSession','releaseMicrophone','recordingError'].map(name=>appFunction(name,'voice-session')).join('\n'),context);
      await context.finishRecording(session);
      assert.deepEqual(calls,['/api/voice/transcribe']);
      assert.equal(deps.composeText,'原草稿');
      if(hold){
        assert.equal(session.card.isConnected,true);assert.ok(session.blob instanceof Blob);
        assert.match(session.error,/保留/);
      }else{
        assert.equal(deps.recordingSession,null);assert.equal(session.blob,null);
        assert.equal(notices.length,1);if(/保留/.test(notices[0]))failures.push(notices[0]);
      }
    }
  }
  assert.deepEqual(failures,[]);
});

test('21 updates have time to fall back from the mirror and download a verified release',()=>{
  const {policy}=require('../public/network-request.js');
  for(const route of ['/api/updates/check?refresh=1','/api/updates/install'])assert.ok(policy(route).ms>22000,route);
  assert.equal(policy('/api/updates/status').ms,20000);
});
function updatePanel(statuses){
  const nodes=new Map(),timers=new Set(),calls=[];
  const node=key=>{
    if(!nodes.has(key))nodes.set(key,{isConnected:true,querySelector:node,closest:node,setAttribute(){},removeAttribute(){}});
    return nodes.get(key);
  };
  const version='1.2.3',old={id:'old',version,phase:'failed'};
  let submit;
  const Pipi={confirmDialog:(_title,_desc,action)=>{submit=action;},async api(url){
    calls.push(url);
    if(url==='/api/updates/check')return {state:'available',canUpdate:true,release:{version},job:old};
    if(url==='/api/updates/install')throw Object.assign(Error('网络超时，请重试'),{code:'NETWORK_TIMEOUT'});
    if(url==='/api/updates/status'){
      const result=statuses.shift();
      if(result instanceof Error)throw result;
      return {state:'ok',job:result};
    }
    assert.fail(url);
  }};
  const window={Pipi};
  vm.runInNewContext(source('updates.js'),{window,navigator:{userAgent:'test'},setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
  node('details').open=true;window.PipiUpdates.bindAbout(node('root'));
  return {node,calls,timers,async install(){await turn();node('[data-update-install]').onclick();await submit();await turn();},
    async tick(){const fn=timers.values().next().value;assert.ok(fn);timers.delete(fn);await fn();await turn();},
    line:()=>node('.software-update-status').textContent};
}
test('21 uncertain install checks status, ignores an old failure, then tracks the new job without resubmission',async()=>{
  const job={id:'new',version:'1.2.3'};
  const f=updatePanel([null,{...job,id:'old',phase:'failed'},Error('restarting'),{...job,phase:'queued'},{...job,phase:'downloading'},{...job,phase:'succeeded'}]);
  await f.install();assert.equal(f.node('[data-update-install]').hidden,true);
  for(let i=0;i<6&&!/已排队/.test(f.line());i++)await f.tick();
  assert.match(f.line(),/已排队/);
  await f.tick();assert.match(f.line(),/正在下载/);
  await f.tick();assert.match(f.line(),/更新完成/);
  assert.equal(f.node('[data-update-reload]').hidden,false);assert.equal(f.timers.size,0);
  assert.equal(f.calls.filter(url=>url.endsWith('/install')).length,1);
});
test('21 no matching task ends reconciliation without replay or false success',async()=>{
  const f=updatePanel(Array(30).fill({id:'other',version:'1.2.2',phase:'succeeded'}));
  await f.install();
  for(let i=0;i<30&&f.timers.size;i++)await f.tick();
  assert.equal(f.timers.size,0);assert.doesNotMatch(f.line(),/更新完成/);
  assert.equal(f.node('[data-update-check]').disabled,false);
  assert.equal(f.calls.filter(url=>url.endsWith('/install')).length,1);
});
test('21 the service cannot enqueue a release once the submission deadline has passed',async t=>{
  const {createUpdateService}=require('../lib/updates.cjs'),dir=fs.mkdtempSync(path.join(os.tmpdir(),'audit59-update-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let time=Date.parse('2026-01-01T00:00:00Z');
  const version='1.2.3',repository='example/pipi-phone',image='ghcr.io/'+repository+'@sha256:'+'a'.repeat(64);
  const heartbeat=()=>fs.writeFileSync(path.join(dir,'worker-ready.json'),JSON.stringify({updatedAt:new Date(time).toISOString()}));
  heartbeat();
  const service=createUpdateService({repository,updateDir:dir,currentVersion:'1.2.2',now:()=>time,fetchImpl:async url=>{
    if(url.endsWith('update.json')){time+=120000;heartbeat();return Response.json({version,image});}
    return Response.json({version,image,publishedAt:new Date(time).toISOString(),notes:''});
  }});
  await assert.rejects(service.request({version}),/超时/);
  assert.equal((await service.status()).job,undefined);assert.deepEqual(fs.readdirSync(dir),['worker-ready.json']);
});

test('22 a late public shell signals refresh without replacing the offline entry, even after manual reload',async()=>{
  for(const cacheMode of ['default','reload'])for(const policy of ['public','private']){
    const root='https://example.test/',notifications=[],tasks=[],handlers={},late=Promise.withResolvers();
    const html=(id,visibility='public')=>new Response(id,{headers:{'Content-Type':'text/html','Cache-Control':visibility,'X-Pipi-Public-Shell':id.repeat(16)}});
    const entries=new Map([[root,html('a')]]),cache={match:async key=>entries.get(key)?.clone(),put:async(key,value)=>entries.set(key,value)};
    const self={location:new URL(root),navigator:{onLine:true},addEventListener:(k,fn)=>handlers[k]=fn,
      clients:{matchAll:async()=>[{postMessage:data=>notifications.push(data.type)}]}};
    let finish,answer;
    vm.runInNewContext(source('sw.js'),{URL,Request,Response,self,console,caches:{open:async()=>cache},fetch:()=>late.promise,
      setTimeout:(fn,ms)=>{assert.equal(ms,6000);finish=fn;return 1;},clearTimeout(){}});
    handlers.fetch({request:{url:root,method:'GET',mode:'navigate',cache:cacheMode},respondWith:p=>{answer=p;},waitUntil:p=>tasks.push(p)});
    await turn();finish();assert.equal(await (await answer).text(),'a');
    late.resolve(html('b',policy));await Promise.all(tasks);
    assert.deepEqual(notifications,policy==='public'?['pipi-shell-update-ready']:[]);
    assert.equal(entries.has(root+'.pipi-shell-update'),policy==='public');
    assert.equal(await entries.get(root).clone().text(),'a');
  }
});
