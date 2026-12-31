'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),Sync=require('../public/state-sync.js');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const engineSource=fs.readFileSync(require.resolve('../public/engine-ui.js'),'utf8');
const engineSync=engineSource.slice(engineSource.indexOf('  function setReconnecting('),engineSource.indexOf('  function connectionHealthy('));
const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8').replace(/\r\n/g,'\n'),scope='a'.repeat(64);
function section(start,end){const at=source.indexOf(start),to=source.indexOf(end,at);assert.ok(at>=0&&to>at);return source.slice(at,to);}
const pageCode=['requestChatPage','chatPageNeedsLoad','activateChatPages'].map(name=>appFunction(name,'chat-actions')).join('')+section('  async function resumeStateSync(','  window.addEventListener(\'online\'');
const bootCode=section('      if(localUiRestored){\n','      paintConnectionMode();');
const receiveCode=section('  function receiveState(','  // A revision gap');
const rows=[1,2,3].map(n=>({id:'a'+n,roleId:'a',sender:n===2?'user':'assistant',type:'text',status:'sent',content:'actual message '+n,createdAt:n}));
function fixture({confirmed=false,hold=false,holdLocal=false}={}){
  const calls=[],toasts=[];let entered,release,first=true;const started=new Promise(resolve=>entered=resolve);
  const env={window:{PipiNetwork:{abortSync(){env.networkAborts++;}},PipiPageState:{ready(){},setFeedHealthy(){}}},networkAborts:0,document:{hidden:false},route:{name:'chat',arg:'a'},view:{dataset:{chatRole:'a'}},state:{revision:1,roles:[{id:'a'}],messages:[rows[2]]},authEpoch:0,writable:confirmed,localUiRestored:true,chatPageTask:null,chatJump:null,deferredReadings:new Map(),androidReadings:new Map(),chatHistoryWindows:new Map(),chatScrolls:new Map(),newChatMessageIds:new Set(),forceBottomRole:'',chatHistoryPageSize:120,sessionWritable:()=>env.writable,refresh(){},setState:value=>env.state=value,receiveState:value=>env.state=value,flushRender(){},paintConnectionMode(){},toast:value=>toasts.push(value),shiftPagedWindow(){},restoreAndroidAnchor(){},restoreBrowserPage(){throw Error('Cached path must not restart browser navigation');},focusChatMessage(){},console};
  const client=Sync.create({paged:true,scope,getEpoch:()=>env.authEpoch,cache:{available:true,loadRole:async()=>{
    if(holdLocal&&first){first=false;entered();await new Promise(resolve=>release=resolve);}
    return {roleId:'a',rows:[],head:rows[2],loaded:false,hasMore:false,epoch:'E',revision:1};
  },saveCheckpoint:async()=>true},request:async(path,{signal}={})=>{
    calls.push(path);
    if(path.startsWith('/api/sync'))return {schema:1,mode:'delta',epoch:'E',revision:1,fromRevision:1,cursor:'C1',messageCount:3,changes:{upsertMessages:[],deleteMessageIds:[],replace:{}}};
    assert.match(path,/^\/api\/messages\?roleId=a&limit=80$/);
    if(hold&&first){first=false;entered();await new Promise((resolve,reject)=>{release=resolve;signal.addEventListener('abort',()=>reject(new DOMException('interrupted by foreground sync','AbortError')),{once:true});});}
    return {schema:1,roleId:'a',epoch:'E',revision:1,messages:rows,hasMore:false};
  }});
  client.restore({schema:1,scope,paged:true,epoch:'E',cursor:'C1',revision:1,count:3,active:'a',state:env.state,pages:[{roleId:'a',rows:[],head:rows[2],loaded:false,hasMore:false,visited:0}]});if(confirmed)client.confirm(scope);
  env.pendingRender=false;env.window.PipiStateSync={client,replaces:state=>env.window.PipiStateSync.client.replaces?.(state)===true,isCurrent:state=>env.window.PipiStateSync.client.isCurrent?.(state)===true};env.P=()=>({getState:()=>env.state,receiveState:next=>env.receiveState(next),api:()=>client.refresh(env.state.revision)});linkAppDependencies(vm.createContext(env));vm.runInContext("let feedWanted=true,feedGeneration=0,syncRun=null;const ui={};function watchPending(){}function connectionHealthy(){return true;}"+engineSync+"window.PipiEngine={syncState:sync};"+receiveCode+pageCode+'\nasync function finishCachedBoot(){'+bootCode+'}',env);
  return {env,client,calls,toasts,started,release:()=>release?.()};
}

test('notification opens cached heads before online confirmation, then loads every small-chat row after confirmation',async()=>{
  const f=fixture();await f.env.activateChatPages();assert.equal(f.client.paging.info('a').loaded,false);assert.equal(f.calls.length,0);assert.equal(f.env.state.messages.length,1);
  f.client.confirm(scope);f.env.writable=true;await f.client.refresh();await f.env.finishCachedBoot();
  assert.equal(f.client.paging.info('a').loaded,true);assert.deepEqual(f.client.paging.rows('a').map(row=>row.id),['a1','a2','a3']);assert.deepEqual(f.env.state.messages.map(row=>row.id),['a1','a2','a3']);assert.equal(f.env.chatPageTask,null);assert.equal(f.calls.filter(path=>path.startsWith('/api/messages')).length,1);
});

test('a deliberate search beats a deferred reading position only for the selected friend',async()=>{
  const {env}=fixture({confirmed:true});
  const a={roleId:'a',anchor:'a1',endId:'a2'},b={roleId:'b',anchor:'b3'};
  env.deferredReadings.set('a',a);env.deferredReadings.set('b',b);
  env.chatJump={roleId:'a',messageId:'a3'};
  const actions=[];
  env.jumpToMessage=(...args)=>actions.push(args);
  env.requestChatPage=(...args)=>actions.push(args);
  await env.activateChatPages();
  assert.deepEqual(actions,[['a','a3']]);assert.equal(env.chatJump,null);
  assert.equal(env.deferredReadings.has('a'),false);assert.equal(env.deferredReadings.get('b'),b);
  env.route={name:'chat',arg:'b'};await env.activateChatPages();
  assert.deepEqual(actions[1],['restore','b','b3',b]);
});

test('foreground resume interrupts an old enter and automatically replaces it with a complete fresh page',async()=>{
  const f=fixture({confirmed:true,hold:true}),old=f.env.requestChatPage('enter','a');await f.started;
  await f.env.resumeStateSync({fresh:true});await old;f.release();assert.equal(f.env.networkAborts,1);
  assert.equal(f.calls.filter(path=>path.startsWith('/api/messages')).length,2);assert.equal(f.client.paging.info('a').loaded,true);assert.equal(f.env.chatPageTask,null);assert.deepEqual(f.env.state.messages.map(row=>row.id),['a1','a2','a3']);assert.deepEqual(f.toasts,[]);
});

test('通知打开的旧本地读取晚于切回同步结束，仍能自动读到完整聊天',async()=>{
  const f=fixture({confirmed:true,holdLocal:true}),enter=f.env.requestChatPage('enter','a');
  await f.started;
  const waking=f.env.resumeStateSync({fresh:true,grace:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.calls,['/api/sync?since_seq=C1']);
  assert.ok(f.env.chatPageTask);
  f.release();await Promise.all([enter,waking]);
  assert.equal(f.calls.filter(path=>path.startsWith('/api/messages')).length,1);
  assert.equal(f.client.paging.info('a').loaded,true);
  assert.equal(f.env.chatPageTask,null);
  assert.deepEqual(f.env.state.messages.map(m=>m.id),['a1','a2','a3']);
  assert.deepEqual(f.toasts,[]);
});

test('首次加载中断只续读同一账号同一好友，再次中断可手动重试',async()=>{
  for(const mode of ['twice','other','account','offline','replaced']){
    const f=fixture({confirmed:true}),{env,client}=f;
    let calls=0,paintedRetry=false;
    env.refresh=()=>{if(env.chatPageTask?.error)paintedRetry=true;};
    client.paging.enter=async(id,guard)=>{
      assert.equal(id,'a');calls++;
      if(calls===1){
        if(mode==='other')env.route={name:'chat',arg:'b'};
        if(mode==='account')env.authEpoch++;
        if(mode==='offline')env.writable=false;
        if(mode==='replaced')env.window.PipiStateSync.client={};
        throw Object.assign(Error('stale'),{stale:true});
      }
      if(calls===2){assert.equal(guard(),true);throw new DOMException('again','AbortError');}
      return {revision:2,roles:[{id:'a'}],messages:rows};
    };
    await env.requestChatPage('enter','a');
    assert.equal(calls,mode==='twice'?2:1,mode);
    assert.equal(paintedRetry,mode==='twice',mode);
    assert.equal(env.state.messages.length,1);
    if(mode==='twice'){
      assert.equal(env.chatPageTask.error,true);
      await env.requestChatPage('enter','a');
      assert.equal(calls,3);
      assert.equal(env.state.messages.length,3);
    }
    assert.equal(env.chatPageTask,null);
    assert.deepEqual(f.toasts,[]);
  }
});

test('an interrupted entry loads the complete page without a second tap',async()=>{
  const f=fixture({confirmed:true});let attempt=0;f.client.paging.enter=async()=>{if(!attempt++)throw Object.assign(Error('old client interrupted'),{stale:true});return {revision:2,roles:[{id:'a'}],messages:rows};};
  await f.env.requestChatPage('enter','a');assert.equal(f.env.chatPageTask,null);
  assert.equal(attempt,2);assert.equal(f.env.state.messages.length,3);assert.deepEqual(f.toasts,[]);
});

test('翻页被切回同步打断时仅续读原位置一次，再次打断须恢复原按钮',async()=>{
  for(const mode of ['same','twice','other','moved','offline','account']){
    const f=fixture({confirmed:true}),{env,client}=f;
    let calls=0,renders=0,first='a2',shifted=0;
    env.refresh=()=>{renders++;};
    env.shiftPagedWindow=()=>{shifted++;};
    env.view.querySelector=()=>({dataset:{message:first}});
    client.paging.info=()=>({loaded:true,firstId:'a2',hasMore:true});
    client.paging.older=async(id,guard)=>{
      assert.equal(id,'a');calls++;
      if(calls===1){
        if(mode==='other')env.route={name:'chat',arg:'b'};
        if(mode==='moved')first='a3';
        if(mode==='offline')env.writable=false;
        if(mode==='account')env.authEpoch++;
        throw new DOMException('interrupted','AbortError');
      }
      assert.equal(guard(),true);
      if(mode==='twice')throw Object.assign(Error('stale'),{stale:true});
      return {revision:1,roles:[{id:'a'}],messages:rows};
    };
    await env.requestChatPage('older','a','a2');
    assert.equal(calls,mode==='same'||mode==='twice'?2:1,mode);
    assert.equal(shifted,mode==='same'?1:0,mode);
    if(!['other','account'].includes(mode))assert.ok(renders>=2,mode);
    assert.equal(env.chatPageTask,null);
    assert.deepEqual(f.toasts,[]);
  }
});

test('late page completion after account or client replacement cannot overwrite its new chat or task',async()=>{
  const f=fixture({confirmed:true});let release;f.client.paging.enter=()=>new Promise(resolve=>release=resolve);const old=f.env.requestChatPage('enter','a');
  f.env.authEpoch++;const replacement={paging:{enter:async()=>({revision:1,roles:[{id:'a'}],messages:[{id:'new-account',roleId:'a'}]})}};f.env.window.PipiStateSync.client=replacement;
  await f.env.requestChatPage('enter','a');release({revision:999,messages:[{id:'old-account'}]});await old;
  assert.equal(f.env.state.messages[0].id,'new-account');assert.equal(f.env.chatPageTask,null);assert.deepEqual(f.toasts,[]);
});

test('ordinary read errors remain visible and retryable while an already loaded foreground chat adds no page read',async()=>{
  const f=fixture({confirmed:true});let attempts=0;f.client.paging.enter=async()=>{if(!attempts++)throw Error('network read failed');return {revision:1,messages:rows};};await f.env.requestChatPage('enter','a');assert.equal(f.env.chatPageTask.error,true);assert.deepEqual(f.toasts,['network read failed']);await f.env.requestChatPage('enter','a');assert.equal(attempts,2);assert.equal(f.env.chatPageTask,null);
  const ready=fixture({confirmed:true});await ready.env.requestChatPage('enter','a');const before=ready.calls.length;await ready.env.resumeStateSync();assert.equal(ready.calls.slice(before).filter(path=>path.startsWith('/api/messages')).length,0);
});

test('same-revision foreground resume commits the current three-row history projection without another page request',async()=>{
  const f=fixture({confirmed:true}),old=f.env.state;
  await f.client.paging.enter('a');assert.equal(f.client.checkpoint().state.messages.length,3);assert.equal(f.env.state.messages.length,1,'Simulate interruption after the client committed but before the App received its page');
  const before=f.calls.length;await f.env.resumeStateSync();assert.deepEqual(f.env.state.messages.map(row=>row.id),['a1','a2','a3']);assert.equal(f.env.state.revision,old.revision);assert.equal(f.calls.slice(before).filter(path=>path.startsWith('/api/messages')).length,0);
  const accepted=f.env.state;f.env.receiveState({...accepted,messages:[{id:'late-same-revision'}]});assert.equal(f.env.state,accepted,'Same revision alone cannot authorize a stale result');
});

test('a previous account current-state object is not accepted after client replacement at the same revision',async()=>{
  const f=fixture({confirmed:true});await f.client.paging.enter('a');const old=f.client.checkpoint().state;
  const replacement={revision:1,roles:[{id:'a'}],messages:[{id:'replacement'}]};f.env.state=replacement;f.env.window.PipiStateSync.client={isCurrent:state=>state===replacement};f.env.receiveState(old);assert.equal(f.env.state,replacement);
});

test('reconnect accepts verified chat settings without a message change only from the active sync client',async()=>{
  for(const chat of ['current-model','']){
    const {env,client}=fixture();
    const cached=await client.paging.enter('a');
    env.state={...cached,settings:{ai:{assign:{},cachedChatReady:true}}};
    client.confirm(scope,{request:async()=>({
      schema:1,mode:'delta',epoch:'E',revision:1,fromRevision:1,cursor:'C1',messageCount:3,
      changes:{upsertMessages:[],deleteMessageIds:[],replace:{settings:{ai:{assign:{chat}}}}}
    })});
    await client.refresh(env.state.revision);
    const {state:verified}=await client.ensureMetadata({chatOnly:true});
    assert.equal(verified.messages,env.state.messages);
    assert.equal(verified.revision,env.state.revision);
    env.receiveState({...verified});
    assert.equal(env.state.settings.ai.assign.chat,undefined,'ignore an unrelated result at the same revision');
    env.receiveState(verified);
    assert.equal(env.state.settings.ai.assign.chat,chat,'honor the server even if it removed the model');
    assert.equal(env.state.messages,cached.messages);
    env.pendingRender=false;
    env.receiveState(verified);
    assert.equal(env.pendingRender,false,'a repeated snapshot must not redraw the page');
  }
});
