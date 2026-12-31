'use strict';
// Opt-in Chrome regression. Only temporary synthetic data, normal HTTP APIs
// and the same PipiPageState.openChat entry used by native notifications.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE||'playwright');
const project=path.resolve(__dirname,'..'),{createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const activation=require('./fixtures/skin-activation.cjs');
const roleId='11111111-1111-4111-8111-111111111111',ids=['notification-1','notification-2','notification-3'];
function seed(){const s=S.initial();for(const module of R.list())if(module.settings.some(field=>field.key==='enabled'))R.apply(s,module.id,{enabled:false});S.apply(s,'role.save',{name:'Synthetic notification friend'});const role=s.roles[0];role.id=roleId;role.unread=0;for(let i=0;i<3;i++){S.message(s,role,i===1?'user':'assistant','Synthetic notification message '+(i+1));const row=s.messages.at(-1);row.id=ids[i];row.createdAt=1795881600000+i;row.status='sent';}return s;}
async function main(){
  const output=path.resolve(process.env.PIPI_CHAT_BROWSER_OUTPUT||path.join(os.tmpdir(),'pipi-chat-page-recovery-evidence')),temp=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-chat-page-recovery-'));await fs.mkdir(output,{recursive:true});
  const variants=[...(process.env.PIPI_CHAT_BROWSER_BEFORE?[{name:'before',publicDir:path.resolve(process.env.PIPI_CHAT_BROWSER_BEFORE),expected:false}]:[]),{name:'after',publicDir:path.join(project,'public'),expected:true}],apps=[],results=[],errors=[];
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    for(const variant of variants){
      const dataDir=path.join(temp,variant.name);activation.seedInstallation(dataDir);let initialized=false;
      const app=createApp({host:'127.0.0.1',port:0,dataDir,publicDir:variant.publicDir,initialState:seed,mediaTimers:false,waterdropPublicKey:activation.publicKey,moonPublicKey:activation.moonPublicKey,fcm:{credentialFile:''}});apps.push(app);await app.listen();const base='http://127.0.0.1:'+app.server.address().port;
      const skins=variant.expected?['classic','waterdrop','moon']:['classic','waterdrop'];
      const kinds=['cached-before-confirmation','foreground-interruption','legacy-head-only','same-revision-projection'];
      if(variant.expected)kinds.push('cached-manual-entry');
      for(const skin of skins)for(const kind of kinds){
        const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),page=await context.newPage();const requests=[],messageResponses=[];
        page.on('pageerror',error=>errors.push({variant:variant.name,skin,kind,message:error.message}));page.on('request',request=>requests.push(new URL(request.url()).pathname));
        page.on('response',response=>{if(new URL(response.url()).pathname==='/api/messages')messageResponses.push(response.status());});
        await page.addInitScript(skin=>{localStorage.setItem('pipi.appearance.skin',skin);localStorage.setItem('pipi.first-use-notice.seen','1');},skin);
        try{
          const auth=await context.request.post(base+'/api/'+(!initialized?'setup':'login'),{headers:{Origin:base},data:{password:'Synthetic-Chat-Recovery-2026!',displayName:'Synthetic user'}});
          // Each backend is set up once; subsequent contexts use a new normal
          // login session. No persistent profile or user DB is touched.
          assert.equal(auth.status(),200);const session=await auth.json();
          if(!initialized){const enabled=await context.request.post(base+'/api/appearance/waterdrop',{headers:{Origin:base,'X-CSRF-Token':session.csrfToken},data:{code:activation.code}});assert.equal((await enabled.json()).waterdropActivated,true);initialized=true;}
          await page.goto(base,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
          assert.equal(await page.evaluate(()=>document.documentElement.dataset.skin),skin);
          const beforeRequests=requests.filter(url=>url==='/api/messages').length;let release;
          if(kind==='cached-before-confirmation'||kind==='cached-manual-entry'){
            await page.evaluate(async()=>{await PipiStateSync.client.persist();await PipiPageState.flush();});
            const gate=new Promise(resolve=>release=resolve);await page.route('**/api/status',async route=>{await gate;await route.continue();});
            await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.Pipi?.getState()&&PipiStateSync.client&&!PipiStateSync.client.confirmed);
            // A cached identity cannot authorize a cold notification until status confirms it.
            const deferred=variant.expected&&kind==='cached-before-confirmation';
            if(deferred){
              const cold=await page.evaluate(role=>{
                window.coldChatOpens=[];
                window.addEventListener('pipi:route-change',event=>{if(event.detail.name==='chat')window.coldChatOpens.push(event.detail.arg);});
                return {opened:PipiPageState.openChat(role),pending:PipiPageState.hasPendingChat()};
              },roleId);
              assert.deepEqual(cold,{opened:false,pending:true});
              assert.equal(await page.evaluate(()=>document.querySelector('#view')?.dataset.route==='chat'),false);
              assert.equal(requests.filter(url=>url==='/api/messages').length,beforeRequests);
            }else{
              // Manual entry must still recover a chat already on screen before confirmation.
              if(kind==='cached-manual-entry')await page.locator('[data-open-chat="'+roleId+'"]').click({timeout:5000});
              else assert.equal(await page.evaluate(role=>PipiPageState.openChat(role),roleId),true);
              await page.waitForFunction(role=>document.querySelector('#view')?.dataset.chatRole===role,roleId);
            }
            assert.equal(await page.evaluate(role=>PipiStateSync.client.paging.info(role).loaded,roleId),false);
            release();
            if(deferred){
              await page.waitForFunction(role=>PipiStateSync.client?.confirmed&&!PipiPageState.hasPendingChat()&&document.querySelector('#view')?.dataset.chatRole===role,roleId,{timeout:12000});
            }
          }else if(kind==='legacy-head-only'){
            await page.evaluate(async role=>{
              await PipiStateSync.client.persist();await PipiPageState.flush();
              const scope=PipiLocalCache.peekScope(),db=await new Promise((resolve,reject)=>{const request=indexedDB.open('pipi-cache-'+scope);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
              try{await new Promise((resolve,reject)=>{const tx=db.transaction('meta','readwrite'),store=tx.objectStore('meta'),request=store.get('checkpoint');request.onsuccess=()=>{const checkpoint=request.result,page=checkpoint.pages.find(page=>page.roleId===role),head=checkpoint.heads.find(row=>row.roleId===role);page.loaded=true;page.hasMore=true;page.count=1;store.put(checkpoint,'checkpoint');store.put({roleId:role,ids:[head.id],version:page.version},'role:'+role);};tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});}finally{db.close();}
            },roleId);
            await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly()&&PipiStateSync.client?.confirmed);
            const stored=await page.evaluate(async role=>{const value=await PipiLocalCache.loadRole(PipiLocalCache.peekScope(),role);return {loaded:value.loaded,hasMore:value.hasMore,count:value.rows.length};},roleId);assert.deepEqual(stored,{loaded:true,hasMore:true,count:1});
            assert.equal(await page.evaluate(role=>PipiPageState.openChat(role),roleId),true);
          }else if(kind==='same-revision-projection'){
            await page.evaluate(()=>{
              const paging=PipiStateSync.client.paging,enter=paging.enter;
              window.entryProbe={calls:0};
              paging.enter=async(role,...args)=>{
                const next=await enter(role,...args);
                if(++entryProbe.calls===1){
                  // Capture the gap here. The immediate retry can close it before
                  // Playwright gets a chance to poll the next animation frame.
                  entryProbe.cached=paging.rows(role).length;
                  entryProbe.visible=Pipi.getState().messages.filter(row=>row.roleId===role).length;
                  throw Object.assign(Error('Controlled interruption after internal commit'),{stale:true});
                }
                return next;
              };
            });
            assert.equal(await page.evaluate(role=>PipiPageState.openChat(role),roleId),true);
            await page.waitForFunction(()=>entryProbe.calls>0);
            if(!variant.expected)await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
          }else{
            let entered;const seen=new Promise(resolve=>entered=resolve),gate=new Promise(resolve=>release=resolve);let first=true;
            await page.route('**/api/messages?*',async route=>{if(first){first=false;entered();await gate;if(route.request().failure())return;}await route.continue();});
            assert.equal(await page.evaluate(role=>PipiPageState.openChat(role),roleId),true);await seen;
            await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
          }
          let recovered=true;try{await page.waitForFunction(({role,ids})=>PipiStateSync.client?.confirmed&&PipiStateSync.client.paging.info(role).loaded&&ids.every(id=>document.querySelector('[data-message="'+id+'"]')),{role:roleId,ids},{timeout:variant.expected?12000:1500});}catch(error){if(!/Timeout/.test(error.message))throw error;recovered=false;}finally{release?.();}
          const info=await page.evaluate(role=>({route:document.querySelector('#view')?.dataset.route,roleMatch:document.querySelector('#view')?.dataset.chatRole===role,confirmed:PipiStateSync.client.confirmed,readonly:Pipi.isReadOnly(),info:PipiStateSync.client.paging.info(role),rows:PipiStateSync.client.paging.rows(role).map(row=>row.id),stateRows:Pipi.getState().messages.filter(row=>row.roleId===role).map(row=>row.id),dom:[...document.querySelectorAll('[data-message]')].map(node=>node.dataset.message),loading:document.body.textContent.includes('正在读取聊天记录')}),roleId);
          const entry={variant:variant.name,skin,kind,recovered,expectedRecovery:variant.expected,...info,newPageRequests:requests.filter(url=>url==='/api/messages').length-beforeRequests};results.push(entry);
          assert.equal(recovered,variant.expected,JSON.stringify(entry));if(recovered){assert.deepEqual(info.rows,ids);assert.ok(ids.every(id=>info.dom.includes(id)));assert.equal(info.loading,false);}else if(kind==='legacy-head-only'){assert.equal(info.info.loaded,true);assert.equal(info.info.hasMore,true);assert.equal(info.rows.length,1);}else if(kind==='same-revision-projection'){assert.equal(info.info.loaded,true);assert.equal(info.rows.length,3);assert.equal(info.stateRows.length,1);}else assert.equal(info.info.loaded,false);
          if(recovered){
            assert.equal(info.roleMatch,true);assert.equal(info.readonly,false);
            assert.deepEqual(info.stateRows,ids);assert.deepEqual(info.dom,ids);
            if(kind==='same-revision-projection'){
              entry.enter=await page.evaluate(()=>entryProbe);
              assert.deepEqual(entry.enter,{calls:2,cached:3,visible:1});
              // Rapid logins share one server's rate limit. A 429 before the
              // first page is committed is a transport retry, not a second read.
              // Count every request, including ones aborted after the commit.
              entry.pageResponses=messageResponses.slice(beforeRequests);
              assert.ok(entry.newPageRequests>0);
              assert.deepEqual(entry.pageResponses,[...Array(entry.newPageRequests-1).fill(429),200],'The retry must reuse the committed rows');
            }
            if(kind==='cached-before-confirmation'){
              entry.coldChatOpens=await page.evaluate(()=>window.coldChatOpens);
              assert.deepEqual(entry.coldChatOpens,[roleId],'Deferred notification must open exactly one chat');
            }
            await page.evaluate(async()=>{await PipiStateSync.client.persist();await PipiPageState.flush();});
            const saved=await page.evaluate(async role=>{const record=await PipiLocalCache.loadRole(PipiLocalCache.peekScope(),role);return {rows:record.rows.length,loaded:record.loaded,hasMore:record.hasMore};},roleId);assert.deepEqual(saved,{rows:3,loaded:true,hasMore:false});entry.saved=saved;
            const previous=requests.filter(url=>url==='/api/messages').length;await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(({role,ids})=>window.Pipi?.getState()&&PipiStateSync.client?.confirmed&&ids.every(id=>document.querySelector('[data-message="'+id+'"]')),{role:roleId,ids});entry.coldCompleteDom=3;entry.coldPageRequests=requests.filter(url=>url==='/api/messages').length-previous;assert.equal(entry.coldPageRequests,0,'A complete small local history must not request a new page on each cold start');
          }
          await page.screenshot({path:path.join(output,[variant.name,skin,kind].join('-')+'.png')});console.log('PASS',variant.name,skin,kind,'all three loaded=',recovered);
        }finally{await context.close();}
      }
    }
    assert.deepEqual(errors,[]);await fs.writeFile(path.join(output,'results.json'),JSON.stringify({browser:browser.version(),results,errors,temp,method:'normal synthetic login + native notification JS entry; Chrome functional regression, not real Android UI'},null,2)+'\n');
  }finally{await browser.close();for(const app of apps)await app.close();console.log('Evidence',output);}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
