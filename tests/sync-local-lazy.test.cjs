// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Sync=require('../public/state-sync.js');
const scope='a'.repeat(64);
const message=(roleId,index)=>({id:roleId+'-'+index,roleId,sender:'assistant',type:'text',content:roleId+' 消息 '+index,status:'sent',createdAt:index});
function fixture({loadRole,pageSize,saveCheckpoint}={}){
  const rows={a:Array.from({length:300},(_,index)=>message('a',index+1)),b:Array.from({length:300},(_,index)=>message('b',index+1))},calls=[],reads=[],saves=[];
  const record=id=>({roleId:id,rows:rows[id],head:rows[id].at(-1),loaded:true,hasMore:true,detached:false,visited:1,epoch:'E',revision:1});
  const checkpoint={schema:1,scope,at:Date.now(),paged:true,epoch:'E',cursor:'E-1',revision:1,count:600,active:null,state:{revision:1,roles:[{id:'a'},{id:'b'}],messages:[rows.a.at(-1),rows.b.at(-1)],settings:{}},pages:Object.keys(rows).map(id=>({...record(id),rows:[],loaded:false}))};
  const cache={available:true,async loadRole(value,id){reads.push([value,id]);return loadRole?loadRole(value,id,record):record(id);},async saveCheckpoint(value,data){saves.push(data);return saveCheckpoint?saveCheckpoint(value,data):true;}};
  const request=async path=>{
    calls.push(path);const url=new URL(path,'http://test');
    if(url.pathname==='/api/sync')return {schema:1,mode:'delta',epoch:'E',cursor:'E-1',revision:1,fromRevision:1,changes:{upsertMessages:[],deleteMessageIds:[],replace:{}}};
    assert.equal(url.pathname,'/api/messages');const id=url.searchParams.get('roleId'),limit=Number(url.searchParams.get('limit'));
    assert.ok(limit<=100);return {schema:1,roleId:id,epoch:'E',revision:1,messages:rows[id].slice(-limit),hasMore:rows[id].length>limit};
  };
  const client=Sync.create({paged:true,scope,cache,request,...(pageSize?{pageSize}:{})});
  return {client,checkpoint,rows,record,reads,calls,saves};
}

test('cold metadata restores only heads; offline entry reads just the selected role and retains all 300 local rows',async()=>{
  const f=fixture(),state=f.client.restore(f.checkpoint),paging=f.client.paging;
  assert.equal(state.messages.length,2);assert.deepEqual(f.reads,[]);assert.equal(paging.info('a').loaded,false);
  const chat=await paging.enter('a');assert.equal(chat.messages.length,301);assert.deepEqual(paging.rows('a'),f.rows.a);
  assert.deepEqual(f.reads,[[scope,'a']]);assert.equal(paging.info('b').loaded,false);assert.deepEqual(f.calls,[]);
  await paging.around('a','a-30');await paging.enter('a');assert.equal(f.reads.length,1);
  await assert.rejects(paging.older('a'),{code:'CACHE_MESSAGE_UNAVAILABLE'});
  await paging.enter('b');assert.deepEqual(f.reads,[[scope,'a'],[scope,'b']]);assert.equal(paging.rows('b').length,300);
});

test('a preview-only local row never becomes a loaded-history checkpoint',async()=>{
  const f=fixture({loadRole:(scope,id,record)=>({...record(id),rows:[record(id).head],loaded:false})});f.client.restore(f.checkpoint);
  await f.client.paging.enter('a');assert.equal(f.client.paging.rows('a').length,1);assert.equal(f.client.paging.info('a').loaded,false);assert.equal(f.client.checkpoint().pages.find(page=>page.roleId==='a').loaded,false);assert.deepEqual(f.calls,[]);
  f.client.confirm(scope);await f.client.paging.enter('a');assert.equal(f.client.paging.rows('a').length,80);assert.equal(f.client.checkpoint().pages.find(page=>page.roleId==='a').loaded,true);assert.equal(f.calls.length,1);
});

test('online entry repairs legacy loaded head-only records once and keeps all three messages for single and multiple roles',async()=>{
  for(const roleCount of [1,2]){
    const f=fixture({loadRole:(scope,id,record)=>({...record(id),rows:[record(id).head],loaded:true,hasMore:true})});f.rows.a=f.rows.a.slice(0,3);
    f.checkpoint.pages=f.checkpoint.pages.slice(0,roleCount).map(page=>({...page,head:f.rows[page.roleId].at(-1)}));f.checkpoint.state.roles=f.checkpoint.state.roles.slice(0,roleCount);f.checkpoint.state.messages=f.checkpoint.pages.map(page=>page.head);
    f.client.restore(f.checkpoint);await f.client.paging.enter('a');assert.equal(f.client.paging.rows('a').length,1);assert.equal(f.client.paging.info('a').hasMore,true);assert.deepEqual(f.calls,[],'Offline partial rows remain readable with no network request');
    f.client.confirm(scope);assert.equal(f.client.paging.needsInitialPage('a'),true);await f.client.paging.enter('a');assert.deepEqual(f.client.paging.rows('a'),f.rows.a);assert.equal(f.client.paging.info('a').hasMore,false);assert.equal(f.client.paging.needsInitialPage('a'),false);await f.client.paging.enter('a');assert.equal(f.calls.length,1,'One actual tail page repairs the legacy flag; repeated entry must not loop');assert.ok(f.reads.every(([,id])=>id==='a'));
  }
});

test('a complete short cached history stays local when online and does not force an initial page',async()=>{
  const f=fixture({loadRole:(scope,id,record)=>({...record(id),rows:record(id).rows.slice(0,3),head:record(id).rows[2],loaded:true,hasMore:false})});f.client.restore(f.checkpoint);await f.client.paging.enter('a');f.client.confirm(scope);
  assert.equal(f.client.paging.needsInitialPage('a'),false);await f.client.paging.enter('a');assert.deepEqual(f.calls,[]);assert.equal(f.client.paging.rows('a').length,3);
});

test('confirming a cold checkpoint uses its cursor; an online 80-row tail does not erase the other 220 cached rows',async()=>{
  const f=fixture();f.client.restore(f.checkpoint);await f.client.paging.enter('a');f.client.confirm(scope);
  await f.client.refresh();assert.deepEqual(f.calls,['/api/sync?cursor=E-1']);
  await f.client.paging.latest('a');const saved=f.client.checkpoint().pages.find(page=>page.roleId==='a');
  assert.equal(f.client.paging.rows('a').length,80);assert.deepEqual(saved.rows,f.rows.a);assert.equal(saved.rows.length,300);
  assert.equal(f.client.paging.info('b').loaded,false);assert.ok(f.calls.every(path=>!path.includes('/api/state')));
  assert.equal(new URL(f.calls.at(-1),'http://test').searchParams.get('limit'),'80');
});

test('overlapping cold reads and a queued chat send reuse the authenticated delta without marking full metadata ready',async()=>{
  const f=fixture(),client=f.client;
  client.restore(f.checkpoint);
  client.confirm(scope,{request:async path=>{
    f.calls.push(path);
    return {schema:1,mode:'delta',epoch:'E',cursor:'E-1',revision:1,fromRevision:1,
      changes:{upsertMessages:[],deleteMessageIds:[],replace:{settings:{ai:{assign:{chat:'test-model'}}}}}};
  }});
  const [,second,send]=await Promise.all([client.refresh(),client.refresh(),client.ensureMetadata({chatOnly:true})]);
  assert.deepEqual(f.calls,['/api/sync?cursor=E-1']);
  assert.equal(second.state.settings.ai.assign.chat,'test-model');
  assert.equal(send.state,second.state);assert.equal(client.needsMetadata(),true);
  await client.refresh();assert.equal(f.calls.length,2);
});

test('checkpoint row references stay stable across visits, empty deltas and unrelated role entry',async()=>{
  const f=fixture();f.client.restore(f.checkpoint);await f.client.paging.enter('a');
  const before=f.client.checkpoint().pages.find(page=>page.roleId==='a').rows;
  f.client.paging.setActive('a');f.client.paging.setActive(null);await f.client.paging.enter('b');f.client.confirm(scope);await f.client.refresh();
  assert.strictEqual(f.client.checkpoint().pages.find(page=>page.roleId==='a').rows,before);
});

test('a delayed local role read cannot repopulate a reset account or its newer metadata',async()=>{
  let finish,entered;const started=new Promise(resolve=>entered=resolve);
  const f=fixture({loadRole:async(value,id,record)=>{entered();await new Promise(resolve=>finish=resolve);return record(id);}});
  f.client.restore(f.checkpoint);const pending=f.client.paging.enter('a');await started;
  f.client.invalidate();const next=structuredClone(f.checkpoint);next.scope='b'.repeat(64);next.state.roles=[{id:'b'}];next.pages=next.pages.filter(page=>page.roleId==='b');
  f.client.restore(next);finish();await assert.rejects(pending,{stale:true});
  assert.equal(f.client.paging.rows('a').length,0);assert.equal(f.client.checkpoint().scope,next.scope);assert.deepEqual(f.calls,[]);
});

test('a role removed from the metadata is rejected before reading private cached messages',async()=>{
  const f=fixture(),value=structuredClone(f.checkpoint);value.state.roles=[{id:'b'}];value.pages=value.pages.filter(page=>page.roleId==='b');
  f.client.restore(value);await assert.rejects(f.client.paging.enter('a'),{code:'ROLE_NOT_FOUND'});assert.deepEqual(f.reads,[]);
});

test('external checkpoint revisions cannot be mixed with the old metadata or overwrite its drafts',async()=>{
  const f=fixture({loadRole:async(value,id,record)=>({...record(id),revision:2})});f.client.restore(f.checkpoint);
  const result=await f.client.paging.enter('a');assert.equal(result.messages.length,2);assert.equal(f.client.paging.rows('a').length,0);assert.equal(f.saves.length,0);
});

test('legacy callers asking for a local-size page are capped at the real HTTP limit',async()=>{
  const f=fixture({pageSize:300,loadRole:async()=>null});f.client.restore(f.checkpoint);f.client.confirm(scope);
  await f.client.paging.enter('a');assert.equal(new URL(f.calls[0],'http://test').searchParams.get('limit'),'100');
});

test('a declined checkpoint remains dirty and can retry; durable unchanged checkpoints do not write again',async()=>{
  let attempts=0;const f=fixture({saveCheckpoint:async()=>++attempts>1});f.client.restore(f.checkpoint);await f.client.paging.enter('a');f.client.confirm(scope);
  assert.equal(await f.client.persist(),false);assert.equal(await f.client.persist(),true);assert.equal(await f.client.persist(),true);assert.equal(attempts,2);
});
