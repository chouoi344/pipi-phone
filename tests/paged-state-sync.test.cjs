// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Sync=require('../public/state-sync.js');
const msg=(role,n)=>({id:role+n,roleId:role,createdAt:n,content:'消息 '+n});
function fixture(length=130,options={}){
  let revision=1,epoch='A',changes={upsertMessages:[],deleteMessageIds:[],replace:{}},gate=null;
  const rows={a:Array.from({length},(_,i)=>msg('a',i+1)),b:Array.from({length:100},(_,i)=>msg('b',i+1))},calls=[];
  const cursor=()=>epoch+'-'+revision,meta=()=>({schema:1,epoch,revision,cursor:cursor(),...(options.old?{}:{messageCount:rows.a.length+rows.b.length})});
  function base(){return {revision,roles:Object.keys(rows).map(id=>({id})),messages:Object.values(rows).filter(r=>r.length).map(r=>r.at(-1))};}
  async function request(path,{headers}){
    calls.push(path);assert.equal(headers['X-Pipi-Message-Coverage'],'pages');
    const url=new URL(path,'http://test'),query=url.searchParams,id=query.get('roleId');
    if(path.startsWith('/api/sync')){
      const token=query.get('cursor');
      if(!token||!token.startsWith(epoch+'-'))return {...meta(),mode:'reset',state:base(),messageCoverage:'heads'};
      const fromRevision=Number(token.split('-')[1]);
      return {...meta(),mode:'delta',fromRevision,changes:fromRevision===revision?{upsertMessages:[],deleteMessageIds:[],replace:{}}:changes};
    }
    const r=rows[id];
    if(url.pathname==='/api/messages/by-id'){
      const messages=r.filter(row=>row.id===query.get('ids'));
      return {...meta(),roleId:id,messages,missingIds:messages.length?[]:[query.get('ids')]};
    }
    assert.equal(url.pathname,'/api/messages');
    const limit=Number(query.get('limit')),before=query.get('beforeId'),around=query.get('aroundId'),after=query.get('afterId');
    const key=before||around||after,edge=key?r.findIndex(m=>m.id===key):r.length;
    if(edge<0)throw Object.assign(Error('Message anchor was deleted'),{code:'MESSAGE_ANCHOR_GONE'});
    const left=around?Math.floor(limit/2):limit;
    const first=after?edge+1:Math.max(0,edge-left),end=after?first+limit:around?edge+limit-left:edge;
    const page={...meta(),roleId:id,messages:r.slice(first,end),hasMore:first>0,...(after||around?{hasNewer:end<r.length}:{})};
    if(gate){const hold=gate;gate=null;hold.start();await hold.wait;}
    return page;
  }
  const client=Sync.create({paged:true,request,...options});
  function change(upsertMessages=[],deleteMessageIds=[]){
    for(const [id,r] of Object.entries(rows))rows[id]=r.filter(m=>!deleteMessageIds.includes(m.id)).map(m=>upsertMessages.find(u=>u.id===m.id)||m);
    for(const m of upsertMessages)if(!rows[m.roleId].some(r=>r.id===m.id))rows[m.roleId].push(m);
    changes={upsertMessages,deleteMessageIds,replace:{}};revision++;
  }
  return {client,request,calls,rows,change,reboot(){epoch+='R';revision=0;},hold(){const done=Promise.withResolvers(),started=Promise.withResolvers();gate={wait:done.promise,start:started.resolve};return {release:done.resolve,started:started.promise};}};
}

test('first and cached searches show the next turn without delivering old messages as new',async()=>{
  const {client,calls,rows}=fixture(22,{contextPages:true}),p=client.paging;
  await client.refresh();p.setActive('a');
  const next=await p.around('a','a9');
  assert.deepEqual(p.rows('a'),rows.a);assert.equal(p.info('a').endId,'');
  assert.deepEqual(p.arrivals(next),[]);assert.ok(p.delta(next).history);
  assert.equal(calls.length,2);assert.match(calls[1],/aroundId=a9/);
  await p.around('a','a9');assert.equal(calls.length,2);
  await assert.rejects(p.around('a','b9'),{code:'MESSAGE_NOT_FOUND'});
  assert.deepEqual(p.rows('a'),rows.a);
});

test('walk both directions from a search hit and keep the live preview separate until the gap closes',async()=>{
  const {client,rows}=fixture(208,{contextPages:true,scope:'a'.repeat(64)}),p=client.paging;
  await client.refresh();p.setActive('a');await p.enter('a');await p.around('a','a93');
  assert.deepEqual(p.rows('a'),rows.a.slice(52,132));assert.equal(p.info('a').endId,'a132');
  assert.equal(p.needsContext('a','a131'),true);assert.equal(p.needsContext('a','a93'),false);
  assert.deepEqual(client.checkpoint().pages.find(r=>r.roleId==='a').rows,rows.a.slice(-80));
  await p.older('a');assert.deepEqual(p.rows('a'),rows.a.slice(0,132));
  const next=await p.newer('a');assert.equal(p.info('a').endId,'');assert.deepEqual(p.rows('a'),rows.a);
  assert.deepEqual(p.arrivals(next),[]);
});

test('a delayed newer page cannot move a reader who already left, and a manual send still returns to the tail',async()=>{
  const f=fixture(144,{contextPages:true}),p=f.client.paging;
  await f.client.refresh();p.setActive('a');await p.enter('a');await p.around('a','a13');
  let reading=true;const held=f.hold(),pending=p.newer('a',()=>reading);
  await held.started;reading=false;held.release();await assert.rejects(pending,{stale:true});
  assert.equal(p.info('a').endId,'a52');
  await p.followLatest('a');assert.deepEqual(p.rows('a'),f.rows.a.slice(-80));
});

for(const direction of ['older','newer'])test('live replies and sending do not wait for a slow '+direction+' search page',async()=>{
  const f=fixture(208,{contextPages:true}),p=f.client.paging;
  await f.client.refresh();p.setActive('a');await p.enter('a');await p.around('a','a93');
  let reading=true;const held=f.hold(),pending=p[direction]('a',()=>reading);
  await held.started;
  const reply=msg('a',209);f.change([reply]);
  const live=await f.client.refresh();
  assert.deepEqual(p.arrivals(live.state),[reply]);
  assert.equal(p.info('a').endId,'a132');
  reading=false;await p.followLatest('a');
  assert.equal(p.rows('a').at(-1).id,reply.id);
  held.release();await assert.rejects(pending,{stale:true});
  assert.equal(p.info('a').endId,'');assert.equal(p.rows('a').at(-1).id,reply.id);
});

test('sending before the search hit loads shows the reply immediately and discards the late result',async()=>{
  const f=fixture(208,{contextPages:true}),p=f.client.paging;
  await f.client.refresh();p.setActive('a');
  let reading=true;const gate=f.hold(),pending=p.around('a','a93',()=>reading);
  await gate.started;reading=false;await p.followLatest('a');
  assert.deepEqual(p.rows('a'),[f.rows.a.at(-1)]);assert.equal(p.info('a').loaded,true);
  const mine=msg('a',209),reply=msg('a',210);
  f.change([mine]);await f.client.refresh();f.change([reply]);await f.client.refresh();
  assert.deepEqual(p.rows('a').slice(-2),[mine,reply]);
  gate.release();await assert.rejects(pending,{stale:true});
  assert.deepEqual(p.rows('a').slice(-2),[mine,reply]);
  assert.equal(p.info('a').endId,'');
});

test('a direct jump uses a complete saved page without an extra history request',async()=>{
  let reads=0;
  const f=fixture(22,{contextPages:true,scope:'a'.repeat(64),cache:{available:true,loadRole:async()=>{
    reads++;
    return {roleId:'a',loaded:true,rows:f.rows.a,hasMore:false,head:f.rows.a.at(-1),epoch:'A',revision:1};
  },saveCheckpoint:async()=>true}});
  const p=f.client.paging;await f.client.refresh();p.setActive('a');
  const result=await p.around('a','a9',()=>true);
  assert.equal(reads,1);assert.equal(f.calls.length,1);
  assert.deepEqual(p.rows('a'),f.rows.a);assert.deepEqual(p.arrivals(result),[]);
});

test('sending from a search result rejoins the live tail without fetching or treating history as arrivals',async()=>{
  const {client,rows,calls,change}=fixture(22),p=client.paging;
  await client.refresh();p.setActive('a');await p.around('a','a9');
  assert.equal(p.info('a').endId,'a9');
  const count=calls.length,live=await p.followLatest('a');
  assert.equal(calls.length,count);assert.equal(p.info('a').endId,'');
  assert.deepEqual(p.rows('a'),[rows.a.at(-1)]);assert.equal(p.needsInitialPage('a'),true);
  assert.equal(p.delta(live).history,true);assert.deepEqual(p.arrivals(live),[]);
  const mine=msg('a',23),reply=msg('a',24);
  change([mine]);await client.refresh();change([reply]);await client.refresh();
  assert.deepEqual(p.rows('a').slice(-2),[mine,reply]);
  await p.enter('a');assert.deepEqual(p.rows('a'),rows.a);
});

test('reading history stays put for incoming messages and an explicit return uses the current cached tail',async()=>{
  const {client,rows,calls}=fixture(108),p=client.paging;
  await client.refresh();await p.enter('b');p.setActive('a');await p.enter('a');await p.around('a','a8');
  const fresh=msg('a',109);
  await client.acceptStream({schema:1,mode:'delta',epoch:'A',cursor:'A-2',revision:2,fromRevision:1,
    changes:{upsertMessages:[fresh],deleteMessageIds:[],replace:{},appended:[fresh.id]}});
  assert.equal(p.info('a').endId,'a8');
  const count=calls.length;
  const next=await p.followLatest('a');
  assert.equal(calls.length,count);assert.equal(p.info('a').endId,'');
  assert.deepEqual(p.rows('b'),rows.b.slice(-80));
  assert.deepEqual(p.arrivals(next),[fresh]);
  assert.deepEqual(p.rows('a'),[...rows.a.slice(-80),fresh]);
  assert.equal(p.needsInitialPage('a'),false);
  assert.equal(await p.fillLatest('a',()=>true),undefined);
  assert.equal(calls.length,count);
});

test('a first send after search fills just one screen after delivery and older messages remain reachable',async()=>{
  const {client,calls,rows}=fixture(37),p=client.paging;
  await client.refresh();p.setActive('a');await p.around('a','a9');await p.followLatest('a');
  const first=await p.fillLatest('a',()=>true);
  assert.equal(p.delta(first).history,true);
  assert.deepEqual(p.rows('a'),rows.a.slice(-12));assert.equal(p.info('a').hasMore,true);
  const count=calls.length;
  await p.fillLatest('a',()=>true);assert.equal(calls.length,count);
  await p.older('a');assert.deepEqual(p.rows('a'),rows.a);assert.equal(p.info('a').hasMore,false);
});

test('a slow background read cannot block a live reply or replace it with older data',async()=>{
  const f=fixture(37),p=f.client.paging;
  await f.client.refresh();p.setActive('a');await p.around('a','a9');await p.followLatest('a');
  const gate=f.hold(),fill=p.fillLatest('a',()=>true);await gate.started;
  const reply=msg('a',38);
  try{
    const live=await f.client.acceptStream({schema:1,mode:'delta',epoch:'A',cursor:'A-2',revision:2,fromRevision:1,
      changes:{upsertMessages:[reply],deleteMessageIds:[],replace:{},appended:[reply.id]}});
    assert.deepEqual(p.arrivals(live),[reply]);
    assert.equal(p.rows('a').at(-1).id,reply.id);
  }finally{gate.release();}
  assert.equal(await fill,undefined);assert.equal(p.rows('a').at(-1).id,reply.id);
});

test('leaving the chat during a background read leaves the next reading window alone',async()=>{
  const f=fixture(37),p=f.client.paging;
  await f.client.refresh();p.setActive('a');await p.around('a','a9');await p.followLatest('a');
  let here=true;
  const gate=f.hold(),fill=p.fillLatest('a',()=>here);await gate.started;
  here=false;p.setActive('b');await p.around('b','b8');
  gate.release();assert.equal(await fill,undefined);
  assert.equal(p.info('b').endId,'b8');assert.deepEqual(p.rows('a'),[f.rows.a.at(-1)]);
});

test('head-only bootstrap negotiates without a cursor, loads just the visited role and paginates v0.13.28 by-id targets',async()=>{
  const {client,rows,calls}=fixture(210,{old:true}),p=client.paging;
  assert.deepEqual(client.headers(),{'X-Pipi-Message-Coverage':'pages','X-Pipi-State-Mode':'delta'});
  const {state}=await client.refresh();assert.deepEqual(state.messages, [rows.a.at(-1),rows.b.at(-1)]);
  assert.deepEqual(calls,['/api/sync']);assert.equal(p.totalCount(),null);assert.equal(p.delta(state).history,true);
  p.setActive('a');const recent=await p.enter('a');assert.equal(recent.messages.length,81);assert.deepEqual(p.rows('a'),rows.a.slice(-80));
  const old=await p.older('a');assert.equal(p.info('a').firstId,'a51');assert.equal(p.delta(old).history,true);
  const jumped=await p.around('a','a3');assert.equal(p.info('a').endId,'a3');assert.deepEqual(p.rows('a'),rows.a.slice(0,3));
  assert.deepEqual(jumped.messages.filter(m=>m.roleId==='a').map(m=>m.id),['a1','a2','a3','a210']);
  await assert.rejects(p.around('a','deleted'),{code:'MESSAGE_NOT_FOUND'});
  await p.latest('a');assert.deepEqual(p.rows('a'),rows.a.slice(-80));
  assert.ok(!calls.includes('/api/state'));
});

test('unopened edits never replace the head or notify; deleting a head restores its actual predecessor',async()=>{
  const {client,change,rows}=fixture(),p=client.paging;
  await client.refresh();assert.equal(p.totalCount(),230);
  change([{...rows.b[5],content:'历史更正'}]);let result=(await client.refresh()).state;
  assert.equal(result.messages.find(m=>m.roleId==='b').id,'b100');assert.deepEqual(p.delta(result).fresh,[]);
  change([msg('b',101),msg('b',102)]);result=(await client.refresh()).state;
  assert.deepEqual(result.messages.filter(m=>m.roleId==='b').map(m=>m.id),['b102']);assert.deepEqual(p.delta(result).fresh.map(m=>m.id),['b102']);
  change([{...rows.b[100],content:'历史更正'}],['b102']);result=(await client.refresh()).state;
  assert.equal(result.messages.find(m=>m.roleId==='b').id,'b101');assert.deepEqual(p.delta(result).fresh,[]);assert.deepEqual(p.delta(result).deletedIds,['b102']);
});

test('entering a chat preserves another friend’s live arrival consumed by a page retry, exactly once',async()=>{
  const {client,change,rows}=fixture(),p=client.paging;
  await client.refresh();await p.enter('a');p.setActive('b');
  const incoming=msg('a',131);
  change([{...rows.a[3],content:'历史更正'},incoming]);
  const page=await p.enter('b');
  assert.equal(p.delta(page).history,true);
  assert.deepEqual(p.delta(page).fresh,[incoming]);
  assert.deepEqual(p.delta(await p.older('b')).fresh,[]);
  assert.deepEqual(p.delta((await client.refresh()).state).fresh,[]);
});

test('切走的记录页已读到另一好友的新消息，下一次页面接收时只提醒一次',async()=>{
  for(const outcome of ['leave','interrupt','error']){
    const f=fixture(),message=msg('a',131);
    let reads=0;
    const client=Sync.client=Sync.create({paged:true,request:(url,options)=>{
      if(url.startsWith('/api/messages?roleId=b')&&++reads===2&&outcome!=='leave')
        throw Object.assign(new Error('page interrupted'),outcome==='interrupt'?{name:'AbortError'}:{status:429});
      return f.request(url,options);
    }});
    try{
      const first=(await client.refresh()).state;
      Sync.observe(first);
      client.paging.setActive('b');
      f.change([message]);
      const loading=client.paging.enter('b');
      if(outcome==='leave')await loading;
      else await assert.rejects(loading,/page interrupted/);
      client.paging.setActive(null);
      const next=(await client.refresh(first.revision)).state;
      assert.deepEqual(Sync.newMessages(next),[message],outcome);
      Sync.observe(next);
      assert.deepEqual(Sync.newMessages(next),[]);
      assert.deepEqual(Sync.newMessages((await client.refresh()).state),[]);
      assert.deepEqual(Sync.newMessages(await client.paging.enter('a')),[]);
    }finally{Sync.reset();}
  }
});

test('迟到的旧页面不确认更新的消息，已删除、重新同步和换账号均不补旧提醒',async()=>{
  for(const outcome of ['edit','delete','reboot','reset']){
    const f=fixture(),client=Sync.client=f.client,a=msg('a',131),b=msg('b',101);
    try{
      const first=(await client.refresh()).state;
      Sync.observe(first);
      f.change([a]);const older=(await client.refresh()).state;
      f.change([b]);const newer=(await client.refresh()).state;
      assert.deepEqual(Sync.newMessages(older),[a]);
      Sync.observe(older);
      assert.deepEqual(Sync.newMessages(newer),[b]);
      const corrected={...b,content:'修正后的新消息'};
      if(outcome==='edit')f.change([corrected]);
      if(outcome==='delete')f.change([],[b.id]);
      if(outcome==='reboot')f.reboot();
      if(outcome==='reset')client.reset();
      const after=(await client.refresh()).state;
      if(outcome==='edit')Sync.observe(newer);
      assert.deepEqual(Sync.newMessages(after),outcome==='edit'?[corrected]:[]);
      assert.deepEqual(Sync.newMessages(newer),[]);
      Sync.observe(after);
      assert.deepEqual(Sync.newMessages((await client.refresh()).state),[]);
    }finally{Sync.reset();}
  }
});

test('a second page retry combines arrivals, keeps edits and drops deleted or pre-reset arrivals',async()=>{
  for(const update of ['edit','append','delete','reset']){
    const f=fixture(),incoming=msg('a',131),corrected={...incoming,content:'修改后'},another=msg('a',132);
    let reads=0;
    const client=Sync.create({paged:true,request:(path,options)=>{
      if(path.startsWith('/api/messages?')&&new URL(path,'http://test').searchParams.get('roleId')==='b'&&++reads===2){
        if(update==='reset')f.reboot();
        else if(update==='delete')f.change([],[incoming.id]);
        else f.change(update==='append'?[corrected,another]:[corrected]);
      }
      return f.request(path,options);
    }});
    await client.refresh();client.paging.setActive('b');f.change([incoming]);
    const page=await client.paging.enter('b');
    assert.ok(reads>=2);
    const expected={edit:[corrected],append:[corrected,another],delete:[],reset:[]};
    assert.deepEqual(client.paging.delta(page).fresh,expected[update]);
  }
});

test('loaded delta retains contiguous pages and exact new IDs across a burst; epoch reset discards all pages then reloads only the active chat',async()=>{
  const {client,change,rows,reboot,calls}=fixture(),p=client.paging;
  await client.refresh();await p.enter('b');await p.enter('a');p.setActive('a');await p.older('a');
  const inserted=Array.from({length:130},(_,i)=>msg('a',131+i));
  change([{...rows.a[1],content:'older edit'},...inserted],['a11']);
  let result=(await client.refresh()).state;
  assert.deepEqual(p.delta(result).fresh.map(m=>m.id),inserted.map(m=>m.id));assert.deepEqual(p.rows('a'),rows.a);
  reboot();result=(await client.refresh()).state;
  assert.equal(client.replaces(result),true);assert.equal(p.delta(result).reset,true);
  assert.equal(p.info('b').loaded,false);assert.deepEqual(p.rows('a'),rows.a.slice(-80));
  assert.equal(result.messages.length,81);assert.ok(!calls.includes('/api/state'));
});

test('scrolling through 8400 records never drops the preceding viewport or joins separate ranges, while loaded state stays below 8000',async()=>{
  const {client}=fixture(8400,{scope:'a'.repeat(64)}),p=client.paging;await client.refresh();await p.enter('b');p.setActive('a');await p.enter('a');
  let first=8401-80;
  while(p.info('a').hasMore){
    const anchor=p.rows('a')[0].id,state=await p.older('a'),window=p.rows('a'),ids=window.map(m=>Number(m.id.slice(1)));
    assert.ok(window.some(m=>m.id===anchor));
    first=Math.max(1,first-80);assert.equal(ids[0],first);
    assert.equal(ids.at(-1)-ids[0]+1,ids.length);assert.ok(state.messages.length<=8000);
    const cached=client.checkpoint().pages.flatMap(page=>page.rows);assert.ok(new Set([...state.messages,...cached].map(row=>row.id)).size<=8000);
  }
  assert.equal(first,1);assert.ok(p.info('a').endId);assert.equal(p.info('b').loaded,false);
  const current=await p.latest('a');assert.equal(p.info('a').endId,'');assert.equal(current.messages.filter(m=>m.roleId==='a').at(-1).id,'a8400');
});

test('old account page result cannot repopulate a reset client; failed reads leave the current window usable',async()=>{
  const f=fixture(),p=f.client.paging;await f.client.refresh();
  const hold=f.hold(),pending=p.enter('a');await hold.started;f.client.reset();hold.release();
  await assert.rejects(pending,{stale:true});assert.equal(p.info('a').loaded,false);assert.equal(p.totalCount(),null);
  await f.client.refresh();await p.enter('a');const old=p.rows('a');await assert.rejects(p.around('a','missing'),{code:'MESSAGE_NOT_FOUND'});assert.deepEqual(p.rows('a'),old);
});

test('a completely cached conversation under 300 records keeps its real oldest-page boundary',async()=>{
  const {client,rows}=fixture(130,{scope:'a'.repeat(64)});await client.refresh();await client.paging.enter('a');await client.paging.older('a');
  const saved=client.checkpoint().pages.find(page=>page.roleId==='a');assert.deepEqual(saved.rows,rows.a);assert.equal(saved.hasMore,false);
});

test('paging requires both features, a full reply from an older login becomes heads without a second full read',async()=>{
  const f=fixture(3,{old:true}),configure=features=>Sync.configure({authenticated:true,appSessionScope:'test',clientProtocol:{features}},{request:f.request});
  try{
    configure(['messages-v1']);assert.equal(Sync.client,null);
    configure(['sync-v1']);assert.equal(Sync.client.paging,null);assert.deepEqual(Sync.client.headers(),{});
    configure(['sync-v1','messages-v1']);assert.ok(Sync.client.paging);
    const result=await Sync.client.accept({csrfToken:'session',state:{revision:1,messages:[...f.rows.a,...f.rows.b]}});
    assert.equal(result.csrfToken,'session');assert.equal(result.state.messages.length,2);
    assert.deepEqual(f.calls,['/api/sync']);assert.ok(Sync.isHistory(result.state));assert.deepEqual(Sync.newMessages(result.state),[]);
  }finally{configure([]);}
});

test('update checks keep the new release alongside an older completed job without requesting chat data',async()=>{
  const response={
    currentVersion:'0.14.1',state:'available',release:{version:'0.14.2'},
    job:{phase:'succeeded',message:'已更新到 0.14.1，原资料继续保留'}
  };
  for(const paged of [true,false]){
    const {client,calls}=fixture(3,{paged});
    assert.strictEqual(await client.accept(response),response);
    assert.deepEqual(calls,[]);
  }
});

test('JSON backup remains complete when the browser has loaded only heads; restoring refreshes the paged state separately',async()=>{
  const f=fixture();await f.client.refresh();
  const archive={format:'pipi-phone',version:1,state:{messages:[...f.rows.a,...f.rows.b]}};
  const saved=await f.client.accept(archive);assert.equal(saved,archive);assert.equal(saved.state.messages.length,230);
  assert.deepEqual(f.calls,['/api/sync']);f.reboot();const result=await f.client.accept({state:archive.state,restoredModelKeys:0});
  assert.equal(result.state.messages.length,2);assert.equal(result.restoredModelKeys,0);assert.ok(f.client.replaces(result.state));
});
