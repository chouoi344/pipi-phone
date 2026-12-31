// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Opt-in real IndexedDB test; all data stays in a fresh browser context on a temporary loopback origin.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),http=require('node:http'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const scope='a'.repeat(64),dbName='pipi-cache-'+scope;
function fixture(revision=7){
  const make=(roleId,length)=>Array.from({length},(_,n)=>({id:roleId+'-'+(n+1),roleId,sender:n%2?'user':'assistant',type:'text',content:roleId+' 消息 '+(n+1),createdAt:1700000000000,status:'sent'}));
  const a=make('a',470),b=make('b',350);
  return {schema:1,scope,at:Date.now(),paged:true,epoch:'E',cursor:'C'+revision,revision,count:820,active:'a',state:{revision,profile:{name:'自己'},roles:['a','b'].map(id=>({id,name:'好友 '+id,prompt:'PRIVATE-PROMPT',permissions:{blocked:false,onlyChat:false,hideMyMoments:false,hideTheirMoments:false}})),personas:[{id:'p',name:'PRIVATE-LEGACY'}],
    rolePersonas:[{id:'rp',name:'人格名字',avatar:'/api/media/avatar.png',prompt:'PRIVATE-PERSONA'}],
    engine:{usage:[{error:'PRIVATE-LOG'}],usageSummary:{count:3,totalTokens:6,note:'PRIVATE-NOTE'},
      data:{memory:{forgetRevisions:{a:9},forgetMarkers:{a:{term:'PRIVATE-MARKER'}}},schedule:{days:{a:{outfit:'PRIVATE-OUTFIT'}}}}},
    settings:{preset:{key:'PRIVATE-KEY'},providers:{chat:{token:'PRIVATE-TOKEN'}}},csrfToken:'PRIVATE-CSRF'},pages:[a,b].map(rows=>({roleId:rows[0].roleId,rows,head:rows.at(-1),loaded:true,hasMore:false,visited:1}))};
}
const ui=drafts=>({route:{name:'chats'},drafts,chats:[],stack:[],mediaThumbnails:true});
async function rows(page){return page.evaluate(async name=>{const db=await new Promise((resolve,reject)=>{const req=indexedDB.open(name);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});try{return await new Promise((resolve,reject)=>{const tx=db.transaction(['meta','messages','drafts']),out={};for(const name of tx.objectStoreNames){const req=tx.objectStore(name).getAll();req.onsuccess=()=>out[name]=req.result;}tx.oncomplete=()=>resolve(out);tx.onabort=()=>reject(tx.error);});}finally{db.close();}},dbName);}
async function main(){
  const source=await fs.readFile(path.join(__dirname,'../public/local-cache.js'),'utf8'),output=process.env.PIPI_CACHE_BROWSER_OUTPUT||await fs.mkdtemp(path.join(os.tmpdir(),'pipi-idb-evidence-'));
  await fs.mkdir(output,{recursive:true});
  const factory='globalThis.module={exports:{}};\n'+source+'\nglobalThis.Factory=module.exports;delete globalThis.module;globalThis.cache=Factory.create({indexedDB,storage:localStorage,eventTarget:globalThis,BroadcastChannel});globalThis.cacheEvents=[];addEventListener("pipi-cache-saved",event=>cacheEvents.push(event.detail));globalThis.idbWrites=[];globalThis.idbReads=[];globalThis.idbTransactions=[];const originalTransaction=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(names,mode,...rest){idbTransactions.push({stores:typeof names==="string"?[names]:Array.from(names),mode:mode||"readonly"});return originalTransaction.call(this,names,mode,...rest);};for(const constructor of [IDBObjectStore,IDBIndex])for(const method of ["get","getAll","openCursor"]){const original=constructor.prototype[method];constructor.prototype[method]=function(...args){const result=Reflect.apply(original,this,args),entry={store:this.objectStore?.name||this.name,index:this.objectStore?this.name:null,method};idbReads.push(entry);result.addEventListener("success",()=>{entry.rows=Array.isArray(result.result)?result.result.length:result.result?1:0;});return result;};}for(const method of ["put","delete","clear"]){const original=IDBObjectStore.prototype[method];IDBObjectStore.prototype[method]=function(...args){idbWrites.push({store:this.name,method});return Reflect.apply(original,this,args);};}';
  // HTML normalizes CRLF before checking the inline script CSP digest.
  const hash="'sha256-"+createHash('sha256').update(source.replace(/\r\n?/g,'\n')).digest('base64')+"'";let statusRequests=0;
  const server=http.createServer((req,res)=>{
    if(req.url==='/factory.js'){res.setHeader('Content-Type','application/javascript');res.end(factory);}
    else if(req.url==='/early'||req.url==='/early-native'){res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' "+hash+"; style-src 'self'; connect-src 'self'");res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+(req.url==='/early-native'?'<meta name="pipi-offline-scope" content="'+'b'.repeat(64)+'">':'')+'<script>'+source+'</script><link rel="stylesheet" href="/slow.css"></head><body>本地启动探针</body></html>');}
    else if(req.url==='/slow.css'){setTimeout(()=>{res.setHeader('Content-Type','text/css');res.end('body{color:#123}');},180);}
    else if(req.url==='/api/status'){statusRequests++;setTimeout(()=>{res.setHeader('Content-Type','application/json');res.end('{"authenticated":false}');},100);}
    else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><script src="/factory.js"></script>');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
  const browser=await chromium.launch({channel:'chrome',headless:true}),context=await browser.newContext(),errors=[],results=[];let page,other,staleTab;
  const open=async()=>{const tab=await context.newPage();tab.on('pageerror',error=>errors.push(error.message));await tab.goto(origin);return tab;};
  const run=async(name,work)=>{const begin=performance.now(),value=await work();results.push({name,passed:true,ms:performance.now()-begin,...value});console.log('PASS',name);};
  try{
    page=await open();other=await open();
    await run('real three-store checkpoint keeps exact seq/latest 300 and no credentials',async()=>{
      await page.evaluate(async({scope,value})=>{await cache.bind(scope,cache.ticket());await cache.saveCheckpoint(scope,value);},{scope,value:fixture()});
      const result=await page.evaluate(async scope=>{const loaded=await cache.loadRole(scope,'a'),db=await new Promise(resolve=>{const req=indexedDB.open('pipi-cache-'+scope);req.onsuccess=()=>resolve(req.result);});const index=await new Promise(resolve=>{const req=db.transaction('messages').objectStore('messages').index('byRole').count('a');req.onsuccess=()=>resolve(req.result);});db.close();return {ids:loaded.rows.map(row=>row.id),index};},scope),raw=await rows(page);
      assert.deepEqual(result.ids,Array.from({length:300},(_,i)=>'a-'+(i+171)));assert.equal(result.index,300);assert.equal(raw.messages.length,600);assert.ok(!JSON.stringify(raw).includes('PRIVATE-'));
      const stored=raw.meta[0].state;
      assert.equal(Object.hasOwn(stored,'personas'),false);
      assert.equal(stored.rolePersonas[0].avatar,'/api/media/avatar.png');
      assert.deepEqual(stored.engine,{jobs:[],usageSummary:{count:3,totalTokens:6},
        data:{memory:{forgetRevisions:{a:9}},schedule:{days:{a:{outfit:true}}}}});
      assert.equal(await page.evaluate(()=>cacheEvents.length),1);
      return {messages:raw.messages.length,perRole:300};
    });
    await run('unchanged and UI-only saves do not rewrite the message store',async()=>{
      await page.evaluate(async({scope,value,display})=>{idbWrites.length=0;await cache.saveCheckpoint(scope,value);await cache.saveUi(scope,display);},{scope,value:fixture(),display:ui([{roleId:'a',text:'原草稿'}])});
      assert.equal(await page.evaluate(()=>idbWrites.filter(write=>write.store==='messages').length),0);assert.equal(await page.evaluate(()=>cacheEvents.length),2);
      return {messageWrites:0};
    });
    await run('head-only same cursor retains loaded rows; covered edits and deletes converge atomically',async()=>{
      const partial=fixture();partial.pages=partial.pages.map(page=>({...page,rows:[],loaded:false}));
      await page.evaluate(async({scope,value})=>cache.saveCheckpoint(scope,value),{scope,value:partial});assert.equal((await page.evaluate(scope=>cache.loadRole(scope,'a'),scope)).rows.length,300);
      const changed=structuredClone(partial);changed.revision=8;changed.state.revision=8;changed.cursor='C8';changed.at=Date.now();changed.changes={fromRevision:7,revision:8,upsertMessages:[{...fixture().pages[0].rows[209],content:'更正后的历史文字'}],deleteMessageIds:['a-211']};
      assert.equal(await page.evaluate(async({scope,value})=>cache.saveCheckpoint(scope,value),{scope,value:changed}),true);
      const loaded=await page.evaluate(scope=>cache.load(scope),scope),a=(await page.evaluate(scope=>cache.loadRole(scope,'a'),scope)).rows;assert.equal(a.length,299);assert.equal(a.find(row=>row.id==='a-210').content,'更正后的历史文字');assert.ok(!a.some(row=>row.id==='a-211'));assert.equal(loaded.checkpoint.cursor,'C8');
      assert.equal(await page.evaluate(async({scope,value})=>cache.saveCheckpoint(scope,value),{scope,value:fixture(7)}),false);
      return {revision:8,retainedRows:a.length};
    });
    await run('two tabs merge separate roles; clearing a sent draft prevents stale resurrection',async()=>{
      await page.evaluate(async({scope,display})=>cache.saveUi(scope,display),{scope,display:ui([])});await other.evaluate(scope=>cache.load(scope),scope);
      assert.equal(await page.evaluate(async({scope,display})=>cache.saveUi(scope,display),{scope,display:ui([{roleId:'a',text:'甲好友草稿'}])}),true);
      assert.equal(await other.evaluate(async({scope,display})=>cache.saveUi(scope,display),{scope,display:ui([{roleId:'b',text:'乙好友草稿'}])}),true);
      let loaded=await page.evaluate(scope=>cache.load(scope),scope);assert.deepEqual(loaded.ui.drafts.map(row=>row.text).sort(),['乙好友草稿','甲好友草稿'].sort());
      staleTab=await open();await staleTab.evaluate(scope=>cache.load(scope),scope);
      assert.equal(await page.evaluate(async({scope,display})=>cache.saveUi(scope,display),{scope,display:ui([])}),true);
      const conflict=await staleTab.evaluate(async({scope,display})=>cache.saveUi(scope,display),{scope,display:ui([{roleId:'a',text:'过期标签继续打字'},{roleId:'b',text:'乙好友草稿'}])});assert.equal(conflict,false);
      assert.equal(await other.evaluate(async({scope,display})=>cache.saveUi(scope,display),{scope,display:ui([{roleId:'b',text:'乙好友后续草稿'}])}),true);
      loaded=await page.evaluate(scope=>cache.load(scope),scope);assert.deepEqual(loaded.ui.drafts.map(row=>[row.roleId,row.text]),[['b','乙好友后续草稿']]);
      return {mergedDifferentRoles:true,staleConflictRejected:true};
    });
    await run('a bubble edits only its own draft and reading position, leaving the main view intact',async()=>{
      const main={...ui([{roleId:'b',text:'主窗口草稿'}]),route:{name:'chat',arg:'b'},chats:[{roleId:'b',bottom:true}]};
      // The preceding case deliberately left 'page' older than the owner of b.
      assert.equal(await other.evaluate(({scope,main})=>cache.saveUi(scope,main),{scope,main}),true);
      const bubble=await open();
      await bubble.evaluate(scope=>cache.load(scope),scope);
      const chat={...ui([{roleId:'a',text:'小窗草稿'},{roleId:'b',text:'过时的主窗口草稿'}]),route:{name:'chat',arg:'a'},chats:[{roleId:'a',bottom:true}]};
      const save=display=>bubble.evaluate(({scope,display})=>cache.saveUi(scope,display,'a'),{scope,display});
      assert.equal(await save(chat),true);
      const read=()=>page.evaluate(async scope=>(await cache.load(scope)).ui,scope);
      const saved=await read();
      assert.equal(saved.route.arg,'b');
      assert.deepEqual(saved.chats.map(c=>c.roleId).sort(),['a','b']);
      assert.deepEqual(Object.fromEntries(saved.drafts.map(d=>[d.roleId,d.text])),{a:'小窗草稿',b:'主窗口草稿'});
      assert.equal(await save({...chat,drafts:[]}),true);
      const after=await read();
      assert.equal(after.route.arg,'b');
      assert.deepEqual(after.drafts.map(d=>d.text),['主窗口草稿']);
      await bubble.close();
      return {isolated:true};
    });
    await run('reload can preserve a pending quote without storing text or overwriting a newer draft',async()=>{
      const tab=await open();
      try{
        const result=await tab.evaluate(async scope=>{
          const key='pipi.draft-transition.v1',read=async()=>(await cache.load(scope)).ui;
          const initial=await read(),draft=initial.drafts.find(row=>row.roleId==='b');
          const edit=quote=>({...initial,drafts:[{...draft,quote}]});
          const writing=cache.saveUi(scope,edit('b-1'),'b',true);
          dispatchEvent(new PageTransitionEvent('pagehide'));
          const pending=sessionStorage.getItem(key);
          sessionStorage.removeItem(key);
          await writing;
          const current=await read();
          await cache.saveUi(scope,{...current,drafts:[{...draft,text:'另一窗口的修改',quote:''}]},'b');
          const replay=async change=>{
            sessionStorage.setItem(key,JSON.stringify(change));
            return (await read()).drafts.find(row=>row.roleId==='b');
          };
          const stale=await replay(JSON.parse(pending));
          const version=await new Promise((resolve,reject)=>{
            const req=indexedDB.open('pipi-cache-'+scope);
            req.onerror=()=>reject(req.error);req.onsuccess=()=>{
              const db=req.result,row=db.transaction('drafts').objectStore('drafts').get('draft:b');
              row.onsuccess=()=>{resolve(row.result.version);db.close();};row.onerror=()=>reject(row.error);
            };
          });
          const matching={...JSON.parse(pending),version};
          const expired=await replay({...matching,at:Date.now()-60000});
          const wrong=await replay({...matching,stamp:'previous-session'});
          const restored=await replay(matching);
          return {pending,stale,wrong,expired,restored,consumed:sessionStorage.getItem(key)===null};
        },scope);
        assert.ok(result.pending);assert.doesNotMatch(result.pending,/主窗口草稿|另一窗口|"text"|message|attachment/i);
        for(const row of [result.stale,result.wrong,result.expired]){assert.equal(row.text,'另一窗口的修改');assert.equal(row.quote,'');}
        assert.equal(result.restored.text,'另一窗口的修改');assert.equal(result.restored.quote,'b-1');assert.ok(result.consumed);
        return {recovered:true,newerDraftPreserved:true,expiredAndOtherSessionsIgnored:true};
      }finally{await tab.close();}
    });
    await run('logout revokes both tabs immediately and interrupted physical clearing replays on next head',async()=>{
      const oldTicket=await page.evaluate(()=>cache.ticket());
      await other.evaluate(async scope=>{globalThis.delayedClear=Factory.create({indexedDB,storage:localStorage,eventTarget:new EventTarget()});await delayedClear.load(scope);},scope);
      await other.evaluate(async name=>{const db=await new Promise(resolve=>{const req=indexedDB.open(name);req.onsuccess=()=>resolve(req.result);});globalThis.releaseBlocker=false;globalThis.blockerStarted=new Promise(resolve=>{const tx=db.transaction('meta','readwrite'),store=tx.objectStore('meta');let first=true;function hold(){const req=store.get('checkpoint');req.onsuccess=()=>{if(first){first=false;resolve();}if(!releaseBlocker)hold();};}hold();tx.oncomplete=()=>db.close();});await blockerStarted;},dbName);
      const state=await page.evaluate(scope=>{globalThis.clearSettled=false;const actual=cache.clear(scope);globalThis.clearing=actual.then(()=>clearSettled=true);return {scope:cache.peekScope(),pending:!!localStorage.getItem('pipi.local-cache.pending.'+scope),shared:actual===cache.whenCleared(scope)&&actual===cache.clear(scope)};},scope);
      assert.equal(state.scope,'');assert.equal(state.pending,true);assert.equal(state.shared,true);assert.equal(await page.evaluate(()=>clearSettled),false);await other.waitForFunction(()=>cache.peekScope()===''&&cache.scope==='');
      const late=await other.evaluate(async({scope,value})=>{try{await cache.saveCheckpoint(scope,value);return false;}catch(error){return !!error.stale;}},{scope,value:fixture(9)});assert.equal(late,true);
      await page.close();await other.evaluate(()=>releaseBlocker=true);page=await open();await page.evaluate(scope=>cache.whenCleared(scope),scope);
      const raw=await rows(page);for(const values of Object.values(raw))assert.equal(values.length,0);assert.equal(await page.evaluate(scope=>localStorage.getItem('pipi.local-cache.pending.'+scope),scope),null);
      await page.evaluate(scope=>cache.bind(scope,cache.ticket()),scope);
      assert.equal(await page.evaluate(async({scope,oldTicket})=>{try{await cache.bind(scope,oldTicket);return false;}catch(error){return !!error.stale;}},{scope,oldTicket}),true);
      assert.equal(await other.evaluate(async({scope,display})=>{try{await delayedClear.saveUi(scope,display);return false;}catch(error){return !!error.stale;}finally{delayedClear.close();}},{scope,display:ui([{roleId:'b',text:'通知迟到的旧草稿'}])}),true);
      return {immediateRevocation:true,sharedCompletion:true,physicalStoresEmpty:true,interruptedCleanupReplayed:true,lateBindRejected:true,delayedUiLeaseRejected:true};
    });
    await run('expired or missing-row checkpoints are discarded without losing unsent drafts',async()=>{
      await page.evaluate(async({scope,value,display,name})=>{await cache.saveCheckpoint(scope,value);await cache.saveUi(scope,display);const db=await new Promise(resolve=>{const req=indexedDB.open(name);req.onsuccess=()=>resolve(req.result);});await new Promise(resolve=>{const tx=db.transaction('meta','readwrite'),store=tx.objectStore('meta'),req=store.get('checkpoint');req.onsuccess=()=>{const value=req.result;value.at=Date.now()-Factory.maxAge-1;store.put(value,'checkpoint');};tx.oncomplete=resolve;});db.close();},{scope,value:fixture(9),display:ui([{roleId:'a',text:'过期后仍保住的未发送草稿'}]),name:dbName});
      let loaded=await page.evaluate(scope=>cache.load(scope),scope);assert.equal(loaded.checkpoint,null);assert.equal(loaded.ui.drafts[0].text,'过期后仍保住的未发送草稿');assert.equal((await rows(page)).messages.length,0);
      await page.evaluate(async({scope,value,name})=>{await cache.saveCheckpoint(scope,value);const db=await new Promise(resolve=>{const req=indexedDB.open(name);req.onsuccess=()=>resolve(req.result);});await new Promise(resolve=>{const tx=db.transaction('messages','readwrite');tx.objectStore('messages').delete('a-200');tx.oncomplete=resolve;});db.close();},{scope,value:fixture(9),name:dbName});
      await page.evaluate(scope=>cache.loadRole(scope,'a'),scope);loaded=await page.evaluate(scope=>cache.load(scope),scope);assert.equal(loaded.checkpoint,null);assert.equal((await rows(page)).messages.length,0);return {expiredDiscarded:true,brokenSequenceDiscarded:true,draftPreserved:true};
    });
    await run('transient open and quota failure expose errors, roll back and allow an explicit retry',async()=>{
      const result=await page.evaluate(async({scope,value})=>{
        let once=true;const retry=Factory.create({indexedDB:{open(...args){if(once){once=false;throw new DOMException('fixture open failure','AbortError');}return indexedDB.open(...args);}},storage:localStorage,eventTarget:globalThis});
        let openError=false;try{await retry.preload();}catch(error){openError=error.name==='AbortError';}await retry.preload();retry.close();
        const original=IDBObjectStore.prototype.put;let fail=true;IDBObjectStore.prototype.put=function(...args){if(fail&&this.name==='messages'){fail=false;throw new DOMException('fixture quota failure','QuotaExceededError');}return Reflect.apply(original,this,args);};
        let quota=false;try{await cache.saveCheckpoint(scope,value);}catch(error){quota=error.name==='QuotaExceededError';}finally{IDBObjectStore.prototype.put=original;}
        const afterFailure=await cache.load(scope),saved=await cache.saveCheckpoint(scope,value);return {openError,quota,afterFailure:afterFailure?.checkpoint?.revision??null,saved};
      },{scope,value:fixture(10)});
      assert.deepEqual(result,{openError:true,quota:true,afterFailure:null,saved:true});return result;
    });
    await run('normal cold load opens only meta readonly and each chat reads exactly one byRole index',async()=>{
      const value=await page.evaluate(async scope=>{idbReads.length=idbTransactions.length=0;const loaded=await cache.load(scope),cold={reads:idbReads.slice(),transactions:idbTransactions.slice(),heads:loaded.checkpoint.state.messages.length,history:loaded.checkpoint.pages.reduce((n,page)=>n+page.rows.length,0),mediaThumbnails:loaded.ui.mediaThumbnails};idbReads.length=idbTransactions.length=0;const role=await cache.loadRole(scope,'a');return {cold,roleRows:role.rows.length,roleReads:idbReads.slice(),roleTransactions:idbTransactions.slice()};},scope);
      assert.deepEqual(value.cold.transactions,[{stores:['meta'],mode:'readonly'}]);assert(value.cold.reads.every(read=>read.store==='meta'&&read.method==='get'));assert.equal(value.cold.heads,2);assert.equal(value.cold.history,0);assert.equal(value.cold.mediaThumbnails,true);assert.equal(value.roleRows,300);
      const reads=value.roleReads.filter(read=>read.store==='messages');assert.deepEqual(reads.map(read=>[read.index,read.method,read.rows]),[['byRole','getAll',300]]);return value;
    });
    await run('8000 total and 300 per role retain every head; one hot delta reads and writes only changed rows',async()=>{
      const value=await page.evaluate(async scope=>{
        const base=await cache.load(scope),large=base.checkpoint;large.epoch='large';large.revision=40;large.state.revision=40;large.cursor='L40';large.at=Date.now();large.active='r0';large.state.roles=Array.from({length:30},(_,n)=>({id:'r'+n,name:'Synthetic '+n,permissions:{}}));
        large.pages=large.state.roles.map((role,n)=>{const rows=Array.from({length:300},(_,i)=>({id:role.id+'-'+(i+1),roleId:role.id,sender:'user',type:'text',content:'Synthetic '+i,createdAt:i,status:'sent'}));return {roleId:role.id,rows,head:rows[299],loaded:true,hasMore:false,visited:30-n};});globalThis.hotFixture=large;
        await cache.saveCheckpoint(scope,large);idbReads.length=idbTransactions.length=0;const cold=await cache.load(scope),coldReads=idbReads.slice();
        idbReads.length=idbWrites.length=0;
        const page=large.pages[0],head={...page.head,id:'r0-301',content:'New head',createdAt:301},edit={...page.rows[49],content:'Edited old row'};
        large.pages[0]={...page,rows:[...page.rows.slice(-79),head],head,hasMore:true};large.revision=large.state.revision=41;large.cursor='L41';large.at=Date.now();large.changes={fromRevision:40,revision:41,upsertMessages:[edit,head],deleteMessageIds:['r0-60']};
        await cache.saveCheckpoint(scope,large);const hot={reads:idbReads.filter(read=>read.store==='messages'),writes:idbWrites.filter(write=>write.store==='messages')};const loaded=await cache.loadRole(scope,'r0'),other=await cache.loadRole(scope,'r1');
        const counts=await new Promise(resolve=>{const request=indexedDB.open('pipi-cache-'+scope);request.onsuccess=()=>{const db=request.result,tx=db.transaction('messages'),count=tx.objectStore('messages').count();count.onsuccess=()=>resolve(count.result);tx.oncomplete=()=>db.close();};});
        return {stored:counts,heads:cold.checkpoint.state.messages.length,coldReads,hot,edited:loaded.rows.find(row=>row.id==='r0-50')?.content,deleted:loaded.rows.some(row=>row.id==='r0-60'),head:loaded.head.id,rows:loaded.rows.length,otherRows:other.rows.length};
      },scope);
      assert.equal(value.stored,8000);assert.equal(value.heads,30);assert(value.coldReads.every(read=>read.store==='meta'));assert.equal(value.rows,300);assert.equal(value.otherRows,300);assert.equal(value.edited,'Edited old row');assert.equal(value.deleted,false);assert.equal(value.head,'r0-301');
      assert(!value.hot.reads.some(read=>read.method==='getAll'||read.method==='openCursor'));assert(value.hot.reads.reduce((n,read)=>n+read.rows,0)<=3,JSON.stringify(value.hot));assert.equal(value.hot.writes.filter(write=>write.method==='put').length,2);assert.equal(value.hot.writes.filter(write=>write.method==='delete').length,1);return value;
    });
    await run('persistent revision rejects stale writes without BroadcastChannel and external deletes cannot resurrect',async()=>{
      await page.evaluate(async scope=>{globalThis.noBroadcast=Factory.create({indexedDB,storage:localStorage,eventTarget:new EventTarget()});await noBroadcast.bind(scope,noBroadcast.ticket());globalThis.staleFixture=(await noBroadcast.load(scope)).checkpoint;},scope);
      const updated=await other.evaluate(async scope=>{
        await cache.bind(scope,cache.ticket());const value=(await cache.load(scope)).checkpoint,role=await cache.loadRole(scope,'r1');value.revision=value.state.revision=42;value.cursor='L42';value.at=Date.now();const edited={...role.rows[49],content:'Recalled externally',meta:{kind:'recalled'}};value.pages=value.pages.map(page=>page.roleId==='r1'?{...page,...role,rows:role.rows.map(row=>row.id===edited.id?edited:row)}:page);value.changes={fromRevision:41,revision:42,upsertMessages:[edited],deleteMessageIds:[]};await cache.saveCheckpoint(scope,value);return value;
      },scope);
      const stale=await page.evaluate(async scope=>noBroadcast.saveCheckpoint(scope,staleFixture),scope);assert.equal(stale,false);
      const recalled=await page.evaluate(async scope=>(await noBroadcast.loadRole(scope,'r1')).rows.find(row=>row.id==='r1-50'),scope);assert.equal(recalled.meta.kind,'recalled');
      await other.evaluate(async({scope,value})=>{value.revision=value.state.revision=43;value.cursor='L43';value.at=Date.now();value.state.roles=value.state.roles.filter(role=>role.id!=='r1');value.pages=value.pages.filter(page=>page.roleId!=='r1');value.changes={fromRevision:42,revision:43,upsertMessages:[],deleteMessageIds:[]};await cache.saveCheckpoint(scope,value);},{scope,value:updated});
      assert.equal(await page.evaluate(async scope=>noBroadcast.loadRole(scope,'r1'),scope),null);assert.equal(await page.evaluate(async scope=>noBroadcast.saveCheckpoint(scope,staleFixture),scope),false);await page.evaluate(()=>noBroadcast.close());return {staleRevisionRejected:true,recalledRowCurrent:true,deletedRoleNotResurrected:true};
    });
    await run('simultaneous tabs fill different roles at the same server revision without losing either window',async()=>{
      const prepare=async(tab,roleId,visited)=>tab.evaluate(async({scope,roleId,visited})=>{const input=(await cache.load(scope)).checkpoint,rows=Array.from({length:300},(_,i)=>({id:roleId+'-'+(i+1),roleId,sender:'user',type:'text',content:'Synthetic '+i,createdAt:i,status:'sent'}));input.pages=input.pages.map(page=>page.roleId===roleId?{...page,rows,head:rows[299],loaded:true,visited}:page);input.active=roleId;input.at=Date.now();globalThis.simultaneous=input;},{scope,roleId,visited});
      const delayed=await open();
      await delayed.evaluate(scope=>cache.bind(scope,cache.ticket()),scope);
      await prepare(delayed,'r29',1001);
      await delayed.evaluate(()=>{simultaneous.at-=500;simultaneous.state.roles[0].name='stale contact';});
      await prepare(page,'r27',999);await prepare(other,'r28',1000);
      const saved=await Promise.all([page.evaluate(scope=>cache.saveCheckpoint(scope,simultaneous),scope),other.evaluate(scope=>cache.saveCheckpoint(scope,simultaneous),scope)]);assert(saved.every(Boolean));
      const value=await page.evaluate(async scope=>{const a=await cache.loadRole(scope,'r27'),b=await cache.loadRole(scope,'r28'),loaded=await cache.load(scope);return {a:a.rows.length,b:b.rows.length,heads:loaded.checkpoint.state.messages.length,revision:loaded.checkpoint.revision};},scope);
      assert.deepEqual(value,{a:300,b:300,heads:29,revision:43});
      const earlier=await page.evaluate(async scope=>(await cache.load(scope)).checkpoint,scope);
      assert.equal(await delayed.evaluate(scope=>cache.saveCheckpoint(scope,simultaneous),scope),true);
      const after=await page.evaluate(async scope=>{
        const {checkpoint:current}=await cache.load(scope);
        return {lengths:await Promise.all(['r27','r28','r29'].map(async id=>(await cache.loadRole(scope,id)).rows.length)),
          at:current.at,active:current.active,name:current.state.roles[0].name};
      },scope);
      assert.deepEqual(after,{lengths:[300,300,300],at:earlier.at,active:earlier.active,name:earlier.state.roles[0].name});
      await delayed.close();
      return {...value,after};
    });
    await run('v1 database upgrades heads and UI once; later cold reads are meta only and accounts remain isolated',async()=>{
      const legacyScope='b'.repeat(64),legacy=fixture(9);legacy.scope=legacyScope;legacy.pages=[{...legacy.pages[0],rows:legacy.pages[0].rows.slice(-80)}];legacy.state.roles=legacy.state.roles.slice(0,1);
      const value=await page.evaluate(async({legacyScope,legacy,oldScope})=>{
        const name='pipi-cache-'+legacyScope,clean=Factory.checkpoint(legacy,Date.now());delete clean.rows;
        const db=await new Promise((resolve,reject)=>{const request=indexedDB.open(name,1);request.onupgradeneeded=()=>{const db=request.result;db.createObjectStore('meta');db.createObjectStore('messages',{keyPath:'id'}).createIndex('roleId','roleId');db.createObjectStore('drafts');};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
        await new Promise(resolve=>{const tx=db.transaction(['meta','messages','drafts'],'readwrite');tx.objectStore('meta').put(clean,'checkpoint');for(const row of legacy.pages[0].rows)tx.objectStore('messages').put(Factory.message(row));tx.objectStore('drafts').put({kind:'draft',roleId:'a',version:3,value:{roleId:'a',text:'v1 unsent draft',quote:''}},'draft:a');tx.objectStore('drafts').put({kind:'draft',roleId:'gone',version:2,value:null,deleted:true},'draft:gone');tx.oncomplete=resolve;});db.close();
        idbReads.length=idbTransactions.length=0;const loaded=await cache.bind(legacyScope,cache.ticket()),migration=idbReads.slice();idbReads.length=idbTransactions.length=0;const again=await cache.load(legacyScope),cold={reads:idbReads.slice(),transactions:idbTransactions.slice()};const role=await cache.loadRole(legacyScope,'a');
        return {migration,cold,heads:loaded.checkpoint.state.messages.length,draft:again.ui.drafts[0].text,rows:role.rows.length,oldAccount:await cache.load(oldScope)};
      },{legacyScope,legacy,oldScope:scope});
      assert.equal(value.heads,1);assert.equal(value.draft,'v1 unsent draft');assert.equal(value.rows,80);assert.equal(value.oldAccount,null);assert(value.cold.reads.every(read=>read.store==='meta'));assert.equal(value.cold.reads[1].rows,1,'v1 orphan tombstone is removed during migration');assert.deepEqual(value.cold.transactions,[{stores:['meta'],mode:'readonly'}]);assert(!value.migration.some(read=>read.store==='messages'&&read.method==='getAll'));return value;
    });
    await run('deleted friends do not accumulate UI tombstones and normal UI saves never scan drafts',async()=>{
      const value=await page.evaluate(async()=>{
        const scope='b'.repeat(64),input=(await cache.load(scope)).checkpoint,a=input.state.roles[0];let revision=input.revision;idbReads.length=0;
        async function checkpoint(roles){const previous=revision;input.revision=input.state.revision=++revision;input.state.roles=roles;input.cursor='C'+revision;input.at=Date.now();input.changes={fromRevision:previous,revision,upsertMessages:[],deleteMessageIds:[]};await cache.saveCheckpoint(scope,input);}
        for(let round=0;round<5;round++){const added=Array.from({length:20},(_,i)=>({id:'retired-'+round+'-'+i,name:'Synthetic'}));await checkpoint([a,...added]);await cache.saveUi(scope,{route:{name:'chats'},drafts:[{roleId:'a',text:'v1 unsent draft'},...added.map(role=>({roleId:role.id,text:'Temporary draft'}))]});await cache.saveUi(scope,{route:{name:'chats'},drafts:[{roleId:'a',text:'v1 unsent draft'}]});}
        await checkpoint([a]);await cache.saveUi(scope,{route:{name:'chats'},drafts:[{roleId:'a',text:'v1 unsent draft'}]});const scans=idbReads.filter(read=>read.store==='drafts'&&read.method==='getAll').length;
        const db=await new Promise(resolve=>{const request=indexedDB.open('pipi-cache-'+scope);request.onsuccess=()=>resolve(request.result);});const records=await new Promise(resolve=>{const r=db.transaction('drafts').objectStore('drafts').getAll();r.onsuccess=()=>resolve(r.result);});db.close();
        return {historicalDeletedFriends:100,currentFriends:1,uiRecords:records.length,tombstones:records.filter(row=>row.deleted).length,liveDraft:records.find(row=>row.kind==='draft'&&row.roleId==='a').value.text,draftScans:scans};
      });assert.equal(value.tombstones,0);assert.equal(value.uiRecords,3);assert.equal(value.liveDraft,'v1 unsent draft');assert.equal(value.draftScans,0);return value;
    });
    await run('native cold head repairs stale localStorage using its authorized IDB without reading or clearing the other account',async()=>{
      const isolated=await browser.newContext({userAgent:'Mozilla/5.0 (Linux; Android 15; wv) Chrome/124.0 PipiPhoneAndroid/1.0'});
      await isolated.addInitScript(()=>{globalThis.nativeTransactions=[];globalThis.nativeWrites=[];const transaction=IDBDatabase.prototype.transaction;IDBDatabase.prototype.transaction=function(stores,mode,...rest){nativeTransactions.push({database:this.name,stores:Array.from(typeof stores==='string'?[stores]:stores),mode:mode||'readonly'});return transaction.call(this,stores,mode,...rest);};for(const method of ['put','delete','clear']){const original=IDBObjectStore.prototype[method];IDBObjectStore.prototype[method]=function(...args){nativeWrites.push({database:this.transaction.db.name,store:this.name,method});return Reflect.apply(original,this,args);};}});
      const tab=await isolated.newPage();tab.on('pageerror',error=>errors.push(error.message));await tab.goto(origin);
      const second='b'.repeat(64),value=fixture();
      await tab.evaluate(async({scope,second,value})=>{
        await cache.bind(scope);await cache.saveCheckpoint(scope,value);cache.close();
        // Preserve A's physical data while simulating the earlier cold-login
        // boundary. The test's only rollback is localStorage's pointer.
        localStorage.removeItem('pipi.local-cache.scope.v1');
        const writer=Factory.create({indexedDB,storage:localStorage,eventTarget:globalThis});
        const next={...value,scope:second,state:{...value.state,profile:{name:'native current identity'}},epoch:'native-epoch',cursor:'native-cursor'};
        await writer.bind(second);await writer.saveCheckpoint(second,next);
        await writer.saveUi(second,{route:{name:'chat',arg:'a'},drafts:[{roleId:'a',text:'new scope draft'}],skin:{id:'waterdrop',waterdropActivated:true}});
        writer.close();
        localStorage.setItem('pipi.local-cache.scope.v1',JSON.stringify({scope,ticket:localStorage.getItem('pipi.local-cache.epoch.v1')||'0'}));
      },{scope,second,value});
      await tab.goto(origin+'/early-native');
      const recovered=await tab.evaluate(async()=>{const loaded=await PipiLocalCache.preload();return {scope:PipiLocalCache.peekScope(),authorized:document.querySelector('meta[name=pipi-offline-scope]').content,profile:loaded.checkpoint.state.profile.name,draft:loaded.ui.drafts[0].text,skin:loaded.ui.skin,transactions:nativeTransactions.slice(),writes:nativeWrites.slice(),confirmedScope:PipiLocalCache.scope};});
      assert.equal(recovered.scope,second);assert.equal(recovered.authorized,second);assert.equal(recovered.profile,'native current identity');assert.equal(recovered.draft,'new scope draft');assert.equal(recovered.skin.id,'waterdrop');assert.equal(recovered.confirmedScope,'');
      assert.equal(recovered.writes.length,0);assert.ok(recovered.transactions.length>=2);assert.ok(recovered.transactions.every(tx=>tx.database==='pipi-cache-'+second&&tx.mode==='readonly'&&tx.stores.length===1&&tx.stores[0]==='meta'));
      const retained=await tab.evaluate(async({scope,second})=>{const local=await PipiLocalCache.loadRole(second,'a'),saved=await PipiLocalCache.load(second);const db=await new Promise(resolve=>{const request=indexedDB.open('pipi-cache-'+scope);request.onsuccess=()=>resolve(request.result);});const count=await new Promise(resolve=>{const request=db.transaction('messages').objectStore('messages').count();request.onsuccess=()=>resolve(request.result);});db.close();await PipiLocalCache.takeStatus();return {oldAccountRows:count,currentRoleRows:local.rows.length,draftRetained:saved.ui.drafts.some(row=>row.text==='new scope draft')};},{scope,second});
      assert.equal(retained.oldAccountRows,600);assert.equal(retained.currentRoleRows,300);assert.equal(retained.draftRetained,true);await isolated.close();return {stalePointerRepaired:true,readonlyAuthorizedDatabase:true,...retained};
    });
    await run('head starts IDB and one status request before blocking CSS completes at phone and desktop widths',async()=>{
      const measured=[];for(const width of [390,1280]){const isolated=await browser.newContext({viewport:{width,height:844}}),tab=await isolated.newPage();tab.on('pageerror',error=>errors.push(error.message));await tab.goto(origin);await tab.evaluate(async({scope,value})=>{await cache.bind(scope,cache.ticket());await cache.saveCheckpoint(scope,value);},{scope,value:fixture()});const before=statusRequests;await tab.goto(origin+'/early');
        const timing=await tab.evaluate(async()=>{const cached=await PipiLocalCache.preload();await PipiLocalCache.takeStatus();const second=PipiLocalCache.takeStatus(),entry=performance.getEntriesByType('resource').find(entry=>new URL(entry.name).pathname==='/api/status'),css=performance.getEntriesByType('resource').find(entry=>new URL(entry.name).pathname==='/slow.css');return {startedAt:PipiLocalCache.startedAt,issuedAt:PipiLocalCache.statusStartedAt,requestAt:entry.startTime,cssAt:css.startTime,cssEnd:css.responseEnd,cachedRows:cached.checkpoint.state.messages.length,second:second===null};});assert.equal(timing.second,true);assert.equal(timing.cachedRows,2);assert.equal(statusRequests-before,1);assert.ok(timing.requestAt-timing.startedAt<50,JSON.stringify(timing));assert.ok(timing.requestAt<timing.cssEnd,JSON.stringify(timing));measured.push({width,...timing});await isolated.close();}
      return {measured};
    });
    assert.deepEqual(errors,[]);await fs.writeFile(path.join(output,'results.json'),JSON.stringify({browser:browser.version(),sourceHash:createHash('sha256').update(source).digest('hex'),database:dbName,results,errors},null,2));
  }finally{await context.close();await browser.close();await new Promise(resolve=>server.close(resolve));console.log('Evidence:',output);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
