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
  const {settings}=context.state;
  context.state=null;
  vm.runInContext([
    block(app,'  const sessionWritable=','  let bootRetryTimer'),
    omitGuard?'':appFunction('needsChatModel','app'),
    block(features,'  const recoveryKeys=','  function resetDrafts('),
    "window.PipiFeatures={restoreDrafts,saveFailedDrafts:()=>saveDrafts('failed')};",
    block(app,'  function setState(','  function onStateChange('),
    block(app,'  async function submitOutgoing(','  function openFailedSend('),
  ].join('\n'),context);
  const deliver=(revision,...messages)=>context.setState({revision,messages,settings,roles:[{id:'alice'},{id:'bob'}]});
  const fail=async id=>{
    const sending=context.submitOutgoing(draft(id));
    requests.at(-1).reject(new Error('未收到回执'));
    assert.equal(await sending,false);
  };
  return {context,storage,requests,removed,notices,deliver,fail};
}
test('late delivery removes only the corresponding unconfirmed row and persists the other failure',async()=>{
  const f=page(),first='first-send',second='other-send';
  f.deliver(1);await f.fail(first);await f.fail(second);
  assert.equal(f.context.failedSends.size,2);
  f.deliver(2,receipt(first,{roleId:'bob'}),receipt(first,{sender:'assistant'}),receipt('unrelated'),receipt('legacy',{clientRequestId:undefined}));
  f.deliver(1,receipt(first));
  assert.equal(f.context.failedSends.size,2);
  assert.deepEqual(f.removed,[]);
  f.deliver(3,receipt(first,{status:'pending'}));
  f.deliver(4,receipt(first,{status:'sent'}));
  assert.deepEqual([...f.context.failedSends.keys()],[second]);
  assert.deepEqual(JSON.parse(f.storage.get(key)).rows.map(row=>row.requestId),[second]);
  assert.deepEqual(f.removed,['[data-chat-key="failed:first-send"]']);
  assert.equal(f.context.composeText,'下一条还在写');
  assert.deepEqual(f.context.composerSelection,{start:1,end:2});
  assert.equal(f.requests.length,2);
});
test('sync while sending never guesses from the text, and an exact receipt suppresses a later transport failure',async()=>{
  const f=page(),id='this-send';
  f.deliver(1);
  const sending=f.context.submitOutgoing(draft(id));
  f.deliver(2,receipt('same-text'),receipt(id,{roleId:'bob'}),receipt('legacy',{clientRequestId:undefined}));
  assert.equal(f.context.pendingSends.get(id).observed,undefined);
  f.deliver(3,receipt(id));
  assert.equal(f.context.pendingSends.get(id).observed,true);
  f.requests[0].reject(new Error('未收到回执'));
  assert.equal(await sending,true);
  assert.deepEqual(f.removed,['[data-pending-id="this-send"]']);
  assert.deepEqual(f.notices,[]);assert.equal(f.context.failedSends.size,0);assert.equal(f.storage.has(key),false);
});
test('reload first restores the signed-in tab, then removes acknowledged drafts even when the model reply failed',async()=>{
  const f=page(),id='once-on-reload';
  f.deliver(1);await f.fail(id);
  assert.equal(f.storage.has(key),true);
  const next=page(f.storage);
  next.context.sessionConfirmed=false;
  next.deliver(1,receipt(id));
  assert.equal(next.context.failedSends.size,0);assert.equal(f.storage.has(key),true);
  next.context.sessionConfirmed=true;
  next.deliver(2,receipt(id,{status:'error'}));
  assert.equal(next.context.failedSends.size,0);assert.equal(f.storage.has(key),false);
  assert.equal(next.context.state.messages[0].status,'error');
  assert.equal(next.requests.length,0);
  assert.equal(next.context.composeText,'下一条还在写');
});
test('a missing send guard, readiness script or status method cannot start a send or change the draft',async()=>{
  for(const missing of ['guard','script','status']){
    const f=page(new Map(),{omitGuard:missing==='guard'}),c=f.context;
    f.deliver(1);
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
