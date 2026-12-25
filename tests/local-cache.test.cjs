// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Cache=require('../public/local-cache.js'),Pages=require('../public/message-pages.js'),Sync=require('../public/state-sync.js');
const scope='a'.repeat(64),at=1800000000000;
test('the early status deadline covers its response body even when IndexedDB is unavailable',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('../public/local-cache.js'),'utf8');
  let expire,cleared=false,started;
  const reading=new Promise(resolve=>{started=resolve;});
  const context={performance,AbortController,console,navigator:{userAgent:'Chrome'},localStorage:{getItem:()=>null,length:0},
    addEventListener(){},removeEventListener(){},setTimeout:(fn,ms)=>{assert.equal(ms,6000);expire=fn;return 1;},clearTimeout:()=>{cleared=true;},
    fetch:async(url,{signal})=>({ok:true,status:200,text:()=>new Promise((_,reject)=>{started();signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})})};
  require('node:vm').runInNewContext(source,context);
  const status=context.PipiLocalCache.takeStatus();assert.ok(status);
  await reading;assert.equal(cleared,false);expire();await assert.rejects(status,{code:'NETWORK_TIMEOUT'});assert.equal(cleared,true);
});
test('a fresh browser reuses the first authenticated sync only for its original session and cache ticket',async()=>{
  const source=require('node:fs').readFileSync(require.resolve('../public/local-cache.js'),'utf8');
  async function run({userAgent='Chrome',pending=false,authenticated=true,capable=true,revoked=false,expired=false,canceled=false,consumer=scope,ok=true}={}){
    const storage=new Map(pending?[['pipi.logout-pending',scope]]:[]),requests=[];
    let elapsed=0;
    const context={performance,Date:class extends Date{static now(){return Date.now()+elapsed;}},AbortController,setTimeout,clearTimeout,console,indexedDB:{},navigator:{userAgent},
      localStorage:{getItem:key=>storage.get(key)||null,length:0},addEventListener(){},removeEventListener(){},
      fetch:async(url,options)=>{
        requests.push({url,options});
        if(url==='/api/status')return Response.json({authenticated,scopedStartupSync:capable,appSessionScope:scope});
        assert.equal(options.headers['X-Pipi-For-Session'],scope);
        if(revoked)storage.set('pipi.local-cache.epoch.v1','changed');
        if(expired)elapsed=16000;
        return Response.json({mode:'reset'},{status:ok?200:409});
      }};
    require('node:vm').runInNewContext(source,context);
    const cache=context.PipiLocalCache;
    assert.equal((await (await cache.takeStatus()).json()).authenticated,authenticated);
    const controller=new AbortController();if(canceled)controller.abort();
    const value=await cache.takeStartupSync?.(consumer,controller.signal);
    assert.equal(await cache.takeStartupSync?.(consumer)??null,null);
    return {value:value?.mode??null,calls:requests.map(request=>request.url)};
  }
  assert.deepEqual(await run(),{value:'reset',calls:['/api/status','/api/sync']});
  for(const options of [{consumer:'b'.repeat(64)},{revoked:true},{ok:false},{expired:true},{canceled:true}])assert.equal((await run(options)).value,null);
  for(const options of [{userAgent:'PipiPhoneAndroid/1.0'},{pending:true},{authenticated:false},{capable:false}])
    assert.deepEqual(await run(options),{value:null,calls:['/api/status']});
});
const row=(roleId,n)=>({id:roleId+'-'+n,roleId,sender:n%2?'user':'assistant',type:'text',content:'消息 '+n,createdAt:1700000000000,status:'sent'});
function fixture(){
  const rows=Array.from({length:470},(_,i)=>row('a',i+1));
  const state={revision:7,profile:{name:'自己',avatar:'/api/media/self.png',status:{preset:'busy',description:'忙碌中',startedAt:at-1000,expiresAt:at+1000}},roles:[{id:'a',name:'好友',avatar:'/api/media/a.png',prompt:'ROLE-PROMPT-PRIVATE',permissions:{blocked:true,onlyChat:false,hideMyMoments:true,hideTheirMoments:false}}],personas:[{id:'p',name:'我的人格',avatar:'/api/media/p.png',prompt:'PERSONA-PROMPT-PRIVATE'}],rolePersonas:[{id:'rp',name:'好友人格',avatar:'/api/media/rp.png',prompt:'ROLE-PERSONA-PROMPT-PRIVATE'}],personaFolders:[{id:'f',name:'分组'}],settings:{timezone:'Asia/Shanghai',preset:{key:'MODEL-SECRET'},ai:{sources:[{key:'MODEL-SECRET'}]},appearance:{waterdrop:{license:'LICENSE-SECRET'}}},engine:{jobs:[],data:{key:'ENGINE-SECRET'}},csrfToken:'CSRF-SECRET',messages:rows};
  return {schema:1,scope,at,paged:true,epoch:'E',cursor:'C7',revision:7,count:470,active:'a',state,pages:[{roleId:'a',rows,head:rows.at(-1),loaded:true,hasMore:false,visited:1}]};
}
function restored(input=fixture()){
  const clean=Cache.checkpoint(input,at),byId=new Map(clean.rows.map(row=>[row.id,row]));
  return {...clean,state:{...clean.state,messages:clean.rows},pages:clean.pages.map(page=>({...page,rows:page.ids.map(id=>byId.get(id)),head:byId.get(page.headId)||null}))};
}

test('cached chat readiness survives a second checkpoint without storing a model or its ID',()=>{
  for(const chat of ['private-model-id','']){
    const input=fixture();
    input.state.settings.ai={assign:{chat},sources:[{id:'site',baseUrl:'https://test.invalid',keySet:true,key:'private-key'}],models:[{id:chat,sourceId:'site',kind:'chat',model:'private-model-id',capabilities:['text']}]};
    const cached=restored(input);
    for(const snapshot of [cached,Cache.checkpoint(cached,at)]){
      assert.deepEqual(snapshot.state.settings.ai,{sources:[],models:[],assign:{},cachedChatReady:Boolean(chat)});
      assert.doesNotMatch(JSON.stringify(snapshot),/private-model-id|private-key/);
    }
  }
});

test('A5 刷新后保留本次重试编号和停止状态，不缓存服务错误或请求信息',()=>{
  const input=fixture(),rows=input.pages[0].rows;
  const failed=rows.at(-2),stopped=rows.at(-4),ordinary=rows.at(-6);
  const a=crypto.randomUUID(),b=crypto.randomUUID();
  Object.assign(failed,{status:'error',failureId:a,error:'错误详情',clientRequestId:'请求信息'});
  Object.assign(stopped,{replyStopped:true,failureId:b});
  ordinary.failureId=a;
  const clean=restored(input),again=restored(clean);
  for(const snapshot of [clean,again]){
    const byId=id=>snapshot.state.messages.find(m=>m.id===id);
    assert.equal(byId(failed.id).failureId,a);
    assert.equal(byId(stopped.id).failureId,b);assert.equal(byId(stopped.id).replyStopped,true);
    assert.equal(byId(ordinary.id).failureId,undefined);
    assert.doesNotMatch(JSON.stringify(snapshot),/错误详情|请求信息/);
  }
});
test('display checkpoint keeps the latest 300 in server order, persona identity and permissions without credentials or prompts',()=>{
  const input=fixture();input.pages[0].rows[469].meta={transcript:'语音原文',toolHistory:[{token:'TOOL-SECRET'}],providerPrompt:'PROVIDER-SECRET',quote:{content:'引用文字',key:'QUOTE-SECRET'}};
  input.state.settings.modules={outreach:{quietHoursEnabled:true,quietStart:'23:00',quietEnd:'07:00',instruction:'QUIET-SECRET'},voice:{defaultMode:'off'}};
  const saved=Cache.checkpoint(input,at),serialized=JSON.stringify(saved);
  assert.equal(saved.rows.length,300);assert.deepEqual(saved.rows.map(row=>row.id),input.state.messages.slice(-300).map(row=>row.id));
  assert.equal(saved.pages[0].hasMore,true);assert.equal(saved.pages[0].headId,'a-470');
  for(const secret of ['MODEL-SECRET','CSRF-SECRET','ENGINE-SECRET','LICENSE-SECRET','ROLE-PROMPT-PRIVATE','PERSONA-PROMPT-PRIVATE','ROLE-PERSONA-PROMPT-PRIVATE','TOOL-SECRET','PROVIDER-SECRET','QUOTE-SECRET','QUIET-SECRET'])assert.ok(!serialized.includes(secret),secret);
  assert.equal(Object.hasOwn(saved.state,'personas'),false);assert.equal(saved.state.rolePersonas[0].avatar,'/api/media/rp.png');assert.equal(saved.state.rolePersonas[0].name,'好友人格');assert.deepEqual(saved.state.roles[0].permissions,input.state.roles[0].permissions);
  assert.deepEqual(saved.state.profile.status,input.state.profile.status);assert.equal(saved.rows.at(-1).meta.quote.content,'引用文字');
  assert.deepEqual(saved.state.settings.modules,{outreach:{quietHoursEnabled:true,quietStart:'23:00',quietEnd:'07:00'},voice:{defaultMode:'off'}});
});

test('expired, future, cross-role, duplicate and detached old windows are rejected before storage',()=>{
  const input=fixture();
  for(const changed of [{...input,at:at-Cache.maxAge-1},{...input,at:at+60001},{...input,scope:'wrong'},{...input,revision:8}])assert.throws(()=>Cache.checkpoint(changed,at));
  assert.throws(()=>Cache.checkpoint({...input,pages:[{...input.pages[0],head:row('b',170)}]},at));
  assert.throws(()=>Cache.checkpoint({...input,pages:[input.pages[0],input.pages[0]]},at));
  assert.throws(()=>Cache.checkpoint({...input,pages:[{...input.pages[0],rows:input.state.messages.slice(0,80)}]},at),/会话末尾/);
  assert.equal(Cache.checkpoint(input,at+1001).state.profile.status,null);
});

test('300 per role and 8000 total always retain every conversation head and prioritize the active role',()=>{
  const input=fixture();input.state.roles=Array.from({length:30},(_,i)=>({id:'r'+i,name:'好友 '+i}));input.active='r29';
  input.pages=input.state.roles.map((role,index)=>{const rows=Array.from({length:350},(_,i)=>row(role.id,i));return {roleId:role.id,rows,head:rows.at(-1),loaded:true,visited:index};});
  const clean=Cache.checkpoint(input,at);assert.equal(Cache.limit,300);assert.equal(Cache.budget,8000);assert.equal(clean.rows.length,8000);assert.equal(clean.pages.length,30);assert(clean.pages.every(page=>page.headId&&page.ids.length<=300));assert.equal(clean.pages.find(page=>page.roleId==='r29').ids.length,300);
});

test('deep reading does not replace the latest 80 checkpoint; total saved windows remain bounded',()=>{
  const rows=fixture().state.messages,pages=Pages.create({pageSize:80});pages.heads([rows.at(-1)]);pages.latest('a',{messages:rows.slice(-80),hasMore:true});
  pages.around('a',{messages:rows.slice(0,9),hasMore:false},rows[9]);pages.setActive('a');
  assert.equal(pages.rows('a').at(-1).id,'a-10');assert.deepEqual(pages.checkpoint()[0].rows.map(row=>row.id),rows.slice(-80).map(row=>row.id));
  for(let r=0;r<50;r++){const items=Array.from({length:80},(_,i)=>row('role-'+r,i));pages.latest('role-'+r,{messages:items,hasMore:true});}
  pages.setActive('a');const cached=pages.checkpoint(),count=new Set(cached.flatMap(page=>[...page.rows.map(row=>row.id),page.head?.id].filter(Boolean))).size;
  assert.ok(count<=8000);assert.equal(cached.find(page=>page.roleId==='a').rows.length,80);
});

test('cached startup is offline read only, confirms with one cursor delta and loads full editing metadata only on demand',async()=>{
  const calls=[],raw=fixture(),cached=restored(raw);let writes=0;
  const request=async path=>{
    calls.push(path);
    if(path==='/api/sync?cursor=C7')return {schema:1,mode:'delta',epoch:'E',cursor:'C7',revision:7,fromRevision:7,messageCount:470,changes:{upsertMessages:[],deleteMessageIds:[],replace:{}}};
    assert.equal(path,'/api/sync');return {schema:1,mode:'reset',epoch:'E',cursor:'C7',revision:7,messageCount:470,messageCoverage:'heads',state:{...raw.state,messages:[raw.state.messages.at(-1)]}};
  };
  const state=Sync.restoreCached(cached,{request,cache:{available:true,saveCheckpoint:async()=>{writes++;return true;}}});
  try{
    assert.equal(state.messages.length,300);assert.equal(Sync.client.confirmed,false);await Sync.client.paging.enter('a');assert.deepEqual(calls,[]);
    await assert.rejects(Sync.client.refresh(),{code:'OFFLINE_READONLY'});await assert.rejects(Sync.client.paging.around('a','a-1'),{code:'CACHE_MESSAGE_UNAVAILABLE'});await assert.rejects(Sync.ensureMetadata(),{code:'OFFLINE_READONLY'});
    Sync.configure({authenticated:true,appSessionScope:scope,clientProtocol:{features:['sync-v1','messages-v1']}},{request});
    const current=await Sync.client.refresh();assert.equal(current.state.messages.length,300);assert.equal(Sync.needsMetadata(),true);assert.deepEqual(calls,['/api/sync?cursor=C7']);assert.equal(writes,0);
    const edit=await Sync.ensureMetadata();assert.equal(edit.state.roles[0].prompt,'ROLE-PROMPT-PRIVATE');assert.equal(edit.state.messages.length,300);assert.equal(Sync.needsMetadata(),false);assert.deepEqual(calls,['/api/sync?cursor=C7','/api/sync']);
    await Sync.ensureMetadata();assert.equal(calls.length,2);
  }finally{Sync.reset();}
});

test('logout invalidates captured clients and unauthenticated or legacy status cannot confirm cached data',async()=>{
  Sync.restoreCached(restored(),{request:async()=>{throw Error('must not request');}});const old=Sync.client;
  Sync.reset();assert.equal(Sync.client,null);assert.equal(old.confirmed,false);await assert.rejects(old.refresh(),{code:'OFFLINE_READONLY'});assert.equal(old.checkpoint(),null);
  Sync.configure({authenticated:false,appSessionScope:scope,clientProtocol:{features:['sync-v1','messages-v1']}},{});assert.equal(Sync.client,null);
  Sync.restoreCached(restored());Sync.configure({authenticated:true,appSessionScope:scope,clientProtocol:{features:[]}},{});assert.equal(Sync.client,null);
});

test('a failed tail request cannot persist uncommitted delta rows under the old cursor',async()=>{
  const cached=restored(),raw=fixture();let fail=true;
  const client=Sync.create({paged:true,scope,cache:{available:false},request:async path=>{
    if(path.startsWith('/api/sync'))return {schema:1,mode:'delta',epoch:'E',cursor:'C8',revision:8,fromRevision:7,messageCount:470,changes:{upsertMessages:[{...raw.state.messages[0],content:'服务端待接收的历史更正'}],deleteMessageIds:[],replace:{}}};
    if(fail)throw Error('tail offline');
    return {schema:1,roleId:'a',epoch:'E',cursor:'C8',revision:8,messages:raw.state.messages.slice(-80),hasMore:true};
  }});
  client.restore(cached);client.confirm(scope);
  await assert.rejects(client.refresh(),/tail offline/);assert.equal(client.checkpoint().revision,7);assert.equal(client.checkpoint().changes,undefined);
  fail=false;await client.refresh();assert.equal(client.checkpoint().revision,8);assert.equal(client.checkpoint().changes.upsertMessages[0].content,'服务端待接收的历史更正');
});

test('a downgraded server replaces a higher cached revision once with its authoritative legacy state',async()=>{
  const raw=fixture(),legacy={...raw.state,revision:1,messages:[row('a',1)]};
  for(const features of [[],['sync-v1']]){
    Sync.restoreCached(restored());
    Sync.configure({authenticated:true,appSessionScope:scope,clientProtocol:{features}},{request:async path=>{
      if(path==='/api/state')return {state:legacy};
      const common={schema:1,epoch:'old-server',revision:1,cursor:'L1'};
      return path==='/api/sync'?{...common,mode:'reset',state:legacy,messageCoverage:'heads'}:{...common,mode:'delta',fromRevision:1,changes:{upsertMessages:[],deleteMessageIds:[],replace:{}}};
    }});
    const fresh=Sync.client?(await Sync.client.refresh()).state:legacy;
    assert.equal(fresh.revision,1);assert.equal(Sync.replaces(fresh),true);Sync.observe(fresh);assert.equal(Sync.replaces(fresh),false);Sync.reset();
  }
});

test('UI sanitizer retains selected skin, draft selection and deep anchor without license or message bodies',()=>{
  const value=Cache.ui({route:{name:'settings'},drafts:[{roleId:'a',text:'草稿',quote:'a-1',selection:{start:1,end:2},scroll:{input:3,emoji:4},token:'DRAFT-SECRET'}],chats:[{roleId:'a',anchor:'a-1',offset:23,messages:[{content:'HISTORY-SECRET'}]}],skin:{id:'waterdrop',waterdropActivated:true,license:'LICENSE-SECRET'},mediaThumbnails:true});
  assert.equal(value.route.name,'chats');assert.deepEqual(value.skin,{id:'waterdrop',waterdropActivated:true});assert.equal(value.mediaThumbnails,true);assert.equal(Cache.ui({mediaThumbnails:'true'}).mediaThumbnails,undefined);assert.deepEqual(value.drafts[0].selection,{start:1,end:2});assert.equal(value.chats[0].anchor,'a-1');assert.ok(!JSON.stringify(value).includes('SECRET'));
});
