// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {appFunction,installChatFixture}=require('./fixtures/app-source.cjs');
const source=name=>fs.readFileSync(path.join(__dirname,'..','public',name),'utf8');
const app=source('app.js'),features=source('features.js');
function block(source,start,end){
  const from=source.indexOf(start),to=source.indexOf(end,from+start.length);
  assert.ok(from>=0&&to>from,start);
  return source.slice(from,to);
}
const key='pipi.tab.failed',scope='a'.repeat(64);
const turn=()=>new Promise(r=>setImmediate(r));
const tagged=id=>'p2_i'+'a'.repeat(24)+'_'+id;
const draft=requestId=>({roleId:'alice',text:'好',requestId});
const receipt=(id,overrides={})=>({id:'m-'+id,roleId:'alice',sender:'user',clientRequestId:id,type:'text',content:'好',status:'sent',...overrides});
function page(storage=new Map(),{omitGuard=false}={}){
  const removed=[],requests=[],notices=[];
  const context=vm.createContext({
    state:null,pendingSends:new Map(),failedSends:new Map(),authEpoch:1,sessionConfirmed:true,sessionScope:scope,
    imageVariants:true,window:{},localMode:'online',syncVisibleChatRead(){},commentDrafts:new Map(),
    view:{querySelector:selector=>({remove:()=>removed.push(selector)})},
    route:{name:'chat',arg:'alice'},composeText:'下一条还在写',composerSelection:{start:1,end:2},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    api:(url,body)=>new Promise((resolve,reject)=>requests.push({url,body,resolve,reject})),
    toast:t=>notices.push(t),refresh(){},trackNewChatMessages(){},scheduleRender(){},
    showPendingSend:item=>context.pendingSends.set(item.requestId,item),
    removePendingSend:id=>context.pendingSends.delete(id),
  });
  installChatFixture(context);
  require('./fixtures/app-source.cjs').installOutboxFixture(context,storage);
  context.roleById=id=>context.state.roles.find(r=>r.id===id);
  context.recordConnectionIssue=(_key,error)=>{throw error;};
  context.receiveState=()=>{};
  const {settings}=context.state;
  context.state=null;
  vm.runInContext([
    block(app,'  const sessionWritable=','  let bootRetryTimer'),
    omitGuard?'':appFunction('needsChatModel','app'),
    block(features,'  const recoveryKeys=','  function resetDrafts('),
    "window.PipiFeatures={restoreDrafts};",
    block(app,'  function setState(','  function onStateChange('),
    block(app,'  let cachedBinding=','  function openFailedSend('),
  ].join('\n'),context);
  const deliver=(revision,...messages)=>context.setState({revision,messages,settings,roles:[{id:'alice'},{id:'bob'}]});
  const fail=async id=>{
    const sending=context.submitOutgoing(draft(id));await turn();
    requests.at(-1).reject(new Error('未收到回执'));
    assert.equal(await sending,false);
  };
  return {context,storage,requests,removed,notices,deliver,fail};
}
test('a deliberate send leaves search after local storage, without waiting for the history view',async()=>{
  const f=page(),c=f.context,events=[],view=Promise.withResolvers();
  f.deliver(1);
  c.chatHistoryWindows=new Map();c.chatPageTask=null;
  c.window.PipiStateSync={client:{paging:{
    info:()=>({endId:'old'}),async fillLatest(id,wanted){if(wanted())events.push('fill '+id);}
  }}};
  c.requestChatPage=(kind,id)=>{events.push(kind+' '+id);return view.promise;};
  const sending=c.submitOutgoing(draft('history-send'),()=>events.push('stored'));
  await turn();
  assert.deepEqual(events,['stored','followLatest alice']);
  assert.deepEqual(f.requests.map(r=>r.url),['/api/chat/send']);
  view.resolve();f.requests[0].resolve({});
  assert.equal(await sending,true);assert.deepEqual(events,['stored','followLatest alice','fill alice']);
});
test('automatic delivery, a normal send and switching friends during storage never leave the current reading position',async()=>{
  for(const mode of ['automatic','normal','switched']){
    const f=page(),c=f.context,events=[];
    f.deliver(1);
    c.chatHistoryWindows=new Map();c.chatPageTask=null;
    c.window.PipiStateSync={client:{paging:{info:()=>({endId:mode==='normal'?'':'old'}),async fillLatest(){events.push('fill');}}}};
    c.requestChatPage=kind=>events.push(kind);
    const stored=()=>{if(mode==='switched')c.route={name:'chat',arg:'bob'};};
    const sending=c.submitOutgoing(draft('send-'+mode),stored,undefined,false,mode==='automatic');
    await turn();assert.equal(f.requests.length,1,mode);f.requests[0].resolve({});
    assert.equal(await sending,true,mode);assert.deepEqual(events,[],mode);
  }
});
test('late delivery removes only the corresponding unconfirmed row and persists the other failure',async()=>{
  const f=page(),first=tagged('first-send'),second=tagged('other-send');
  f.deliver(1);await f.fail(first);await f.fail(second);
  assert.equal(f.context.failedSends.size,2);
  f.deliver(2,receipt(first,{roleId:'bob'}),receipt(first,{sender:'assistant'}),receipt('unrelated'),receipt('legacy',{clientRequestId:undefined}));
  f.deliver(1,receipt(first));
  assert.equal(f.context.failedSends.size,2);
  assert.deepEqual(f.removed,[]);
  f.deliver(3,receipt(first,{status:'pending'}));
  f.deliver(4,receipt(first,{status:'sent'}));
  assert.deepEqual([...f.context.failedSends.keys()],[second]);
  assert.deepEqual([...f.storage.keys()],[second]);
  assert.deepEqual(f.removed,['[data-chat-key="failed:'+first+'"]']);
  assert.equal(f.context.composeText,'下一条还在写');
  assert.deepEqual(f.context.composerSelection,{start:1,end:2});
  assert.equal(f.requests.length,2);
});
test('sync while sending never guesses from the text, and an exact receipt suppresses a later transport failure',async()=>{
  const f=page(),id=tagged('this-send');
  f.deliver(1);
  const sending=f.context.submitOutgoing(draft(id));await turn();
  f.deliver(2,receipt('same-text'),receipt(id,{roleId:'bob'}),receipt('legacy',{clientRequestId:undefined}));
  assert.equal(f.context.pendingSends.get(id).observed,undefined);
  f.deliver(3,receipt(id));
  assert.equal(f.context.pendingSends.get(id).observed,true);
  f.requests[0].reject(new Error('未收到回执'));
  assert.equal(await sending,true);
  assert.deepEqual(f.removed,['[data-pending-id="'+id+'"]']);
  assert.deepEqual(f.notices,[]);assert.equal(f.context.failedSends.size,0);assert.equal(f.storage.has(id),false);
});
test('reload first restores the signed-in tab, then removes acknowledged drafts even when the model reply failed',async()=>{
  const f=page(),id=tagged('once-on-reload');
  f.deliver(1);await f.fail(id);
  assert.equal(f.storage.has(id),true);
  const next=page(f.storage);
  next.context.sessionConfirmed=false;
  next.deliver(1,receipt(id));
  assert.equal(next.context.failedSends.size,0);assert.equal(f.storage.has(id),true);
  next.context.sessionConfirmed=true;
  next.deliver(2,receipt(id,{status:'error'}));await turn();
  next.deliver(3,receipt(id,{status:'error'}));await turn();
  assert.equal(next.context.failedSends.size,0);assert.equal(f.storage.has(id),false);
  assert.equal(next.context.state.messages[0].status,'error');
  assert.equal(next.requests.length,0);
  assert.equal(next.context.composeText,'下一条还在写');
});
test('a missing send guard, readiness script or status method cannot start a send or change the draft',async()=>{
  for(const missing of ['guard','script','status']){
    const f=page(new Map(),{omitGuard:missing==='guard'}),c=f.context;
    f.deliver(1);await turn();
    if(missing==='script')delete c.window.PipiChatReadiness;
    if(missing==='status')delete c.window.PipiChatReadiness.status;
    c.failedSends.set('earlier',draft('earlier'));
    const sending=c.submitOutgoing(draft('blocked'));
    assert.equal(f.requests.length,0,missing);
    assert.equal(await sending,false);
    assert.equal(c.pendingSends.size,0);
    assert.deepEqual([...c.failedSends.keys()],['earlier']);
    assert.equal(c.composeText,'下一条还在写');
    assert.deepEqual(c.composerSelection,{start:1,end:2});
  }
});

test('1C durable voice and offline submission survive without writing credentials or contacting the model',async()=>{
  const f=page(),c=f.context;
  f.deliver(1);await turn();c.navigator={onLine:false};
  const id=tagged('voice-offline'),audio='data:audio/wav;base64,UklGRg==';
  let cleared=false;
  const saved=await c.submitOutgoing({roleId:'alice',requestId:id,text:'',audio,durationMs:1400,quote:'voice-quote'},()=>{
    assert.equal(f.storage.get(id).audio,audio);assert.equal(f.storage.get(id).phase,'queued');cleared=true;
  });
  assert.equal(saved,false);assert.equal(cleared,true);assert.equal(f.requests.length,0);
  const after=page(f.storage);after.context.navigator={onLine:false};after.deliver(1);await turn();
  assert.equal(after.requests.length,0);
  const row=after.context.failedSends.get(id);
  assert.deepEqual([row.phase,row.audio,row.durationMs,row.quote],['queued',audio,1400,'voice-quote']);
  assert.doesNotMatch(JSON.stringify(row),/cookie|apiKey|authorization/i);
});
test('1C storage failure never calls the draft clearing callback and never posts',async()=>{
  const f=page(),c=f.context;f.deliver(1);await turn();
  c.window.PipiLocalCache.outbox=async()=>{throw Object.assign(Error('quota'),{name:'QuotaExceededError'});};
  let cleared=false;assert.equal(await c.submitOutgoing(draft('quota-test'),()=>{cleared=true;}),false);
  assert.equal(cleared,false);assert.equal(f.requests.length,0);assert.equal(f.storage.size,0);
  assert.match(f.notices.at(-1),/空间不足/);
});
