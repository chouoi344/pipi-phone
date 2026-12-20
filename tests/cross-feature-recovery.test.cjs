// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs'),J=require('../lib/engine/scheduler.cjs'),W=require('../lib/engine/worldbook.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
function fresh(){
  const s=sampleState();s.messages=[];s.settings.timezone='Asia/Shanghai';return s;
}
const restore=s=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s,{restore:true});
for(const action of ['message.recall','message.delete','message.deleteMany']){
  test('F01 '+action+' keeps independent archives, but no content travels via quotes or worldbooks',()=>{
    const s=fresh(),[a,b]=s.roles,secret='唯一触发词蓝色岩石';
    S.apply(s,'worldbook.save',{name:'测试',scope:'global'});s.settings.worldbook.enabled=true;
    S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'测试关键词',content:'不会自动带出',constant:false,keys:[secret],position:'before_char'});
    const source=S.message(s,a,'user',secret),reply=S.message(s,a,'assistant','好','text',{meta:{quote:S.quote(s,a.id,source.id)}});
    S.apply(s,'message.favorite',{id:source.id});
    assert.equal(W.resolveForRole(s,a.id,{messages:[reply]}).matched.length,1);
    S.apply(s,action,{id:source.id,ids:[source.id],roleId:a.id});
    assert.equal(W.resolveForRole(s,a.id,{messages:[reply]}).matched.length,0);
    assert.equal(S.backupState(s).messages.at(-1).meta.quote.content,action==='message.recall'?'':secret);
    assert.equal(s.favorites[0].content,secret);
    const recovered=restore(s),status=action==='message.recall'?'recalled':'deleted';
    const snapshot=S.publicState(recovered).messages.at(-1).meta.quote;
    assert.deepEqual(snapshot,{sender:'user',type:'text',content:'',unavailable:status});
    for(const mode of ['individual','merged']){
      S.apply(recovered,'message.forward',{targetRoleId:b.id,ids:[reply.id],mode});
      const forwarded=recovered.messages.at(-1);
      assert.ok(!JSON.stringify(forwarded).includes(secret));
      assert.deepEqual(mode==='individual'?forwarded.meta.quote:forwarded.meta.entries[0].meta.quote,snapshot);
    }
    const raw={sender:'assistant',type:'voice',content:'文字',durationMs:3600,transcript:'转写',image:'图片',thumb:'缩略图',modelImage:'模型图',unavailable:status};
    const row={roleId:a.id,sender:'user',type:'forward',content:'合并',meta:{entries:[{type:'text',content:'好',meta:{quote:raw}}]}};
    assert.deepEqual(S.publicMessages([row],new Map())[0].meta.entries[0].meta.quote,{sender:'assistant',type:'text',content:'',unavailable:status});
    assert.equal(raw.transcript,'转写');
  });
}
for(const sleep of [false,true])test('F05 blocked occurrences skipped without cancelling series, sleep='+sleep,()=>{
  let s=fresh();
  const start=Date.parse('2026-11-16T00:50Z'),id=s.roles[0].id,hour=3600000;
  const make=schedule=>J.add(s,id,{note:'记得喝水',userRequested:true,schedule},start);
  const day=make({type:'daily',time:'09:00'}),week=make({type:'weekly',time:'09:00',weekdays:[1]}),once=make({type:'once',at:day.nextAt}),interval=make({type:'interval',intervalMs:hour});
  S.apply(s,'role.save',{id,permissions:{blocked:true}},start+1);
  const unblock=start+hour+100;
  if(!sleep)assert.deepEqual(J.due(s,unblock-1),[]);
  s=restore(s);
  S.apply(s,'role.save',{id,permissions:{blocked:false}},unblock);
  const read=job=>s.engine.jobs.find(x=>x.id===job.id);
  assert.equal(read(day).nextAt,Date.parse('2026-11-17T01:00Z'));
  assert.equal(read(week).nextAt,Date.parse('2026-11-23T01:00Z'));
  assert.equal(read(interval).nextAt,start+hour*2);
  assert.equal(read(once).status,'expired');assert.match(read(once).lastError,/黑名单/);
  assert.deepEqual(J.due(s,unblock),[]);
  assert.deepEqual(J.due(s,start+hour*2).map(x=>x.id),[interval.id]);
  assert.deepEqual(J.due(s,start+hour*2),[]);
  J.finish(s,interval.id,{now:start+hour*2});
  assert.deepEqual(J.due(s,read(day).nextAt).map(x=>x.id),[day.id]);
});
for(const type of ['transfer','redpacket'])for(const action of ['message.delete','message.deleteMany','conversation.clear']){
  test('F07 '+type+' '+action+' settles exactly once and clear refunds',()=>{
    const s=fresh(),r=s.roles[0],old=s.wallet.balanceCents,balance=s.wallet.roleBalances[r.id],tx=A.transfer(s,r.id,{amountCents:101,type},'assistant',R.values(s,'actions'));
    const id=s.messages.at(-1).id;
    S.apply(s,action,{roleId:r.id,id,ids:[id]});
    assert.equal(s.messages.length,0);
    if(action==='conversation.clear'){
      assert.equal(tx.status,'returned');assert.equal(s.wallet.roleBalances[r.id],balance);
      assert.throws(()=>S.apply(s,'wallet.handle',{id:tx.id,action:'receive'}),/已处理/);return;
    }
    assert.equal(tx.status,'pending');
    for(let i=0;i<2;i++)S.apply(s,'wallet.handle',{id:tx.id,action:'receive'});
    assert.equal(tx.status,'received');assert.equal(s.wallet.balanceCents,old+101);
    assert.equal(s.messages.length,1);
  });
}
test('F08 three receipt rows survive retry and restore without duplicating a confirmed row',()=>{
  const s=fresh(),rows=Array.from({length:3},(_,i)=>({type:'expense',amountCents:2300,date:'2026-12-11',merchant:'同一家店',note:'',category:'餐饮',requestId:'receipt-row-'+i}));
  for(const row of rows.slice(0,2))S.apply(s,'ledger.save',row);
  const recovered=restore(s);
  for(const row of rows.slice(1))S.apply(recovered,'ledger.save',row);
  assert.equal(recovered.ledger.length,3);assert.equal(new Set(recovered.ledger.map(row=>row.id)).size,3);
  assert.throws(()=>S.apply(recovered,'ledger.save',{...rows[1],amountCents:99}),/已保存/);
  assert.equal(recovered.ledger[1].amountCents,2300);
  assert.equal(recovered.wallet.balanceCents,s.wallet.balanceCents);
});
test('F10 a fresh like on an old post stays at the top, does not reset read flags and survives rebuild',async()=>{
  const s=fresh(),r=s.roles[0],now=Date.now(),m={id:S.id(),authorId:'me',content:'旧记录',images:[],image:'',visibility:'all',mentions:[],createdAt:now-90*86400000,comments:[],likes:[]};
  s.moments=[m];
  for(let i=0;i<2000;i++)m.comments.push({id:S.id(),authorId:r.id,createdAt:now-100000+i,content:'早先留言'});
  S.defaults(s);
  const like=()=>A.execute('like_moment',{momentId:m.id},{roleId:r.id,getState:()=>s,mutate:fn=>({state:s,value:fn(s)}),settings:R.values(s,'actions'),scheduler:J});
  await like();
  const last=s.momentNotifications.at(-1);
  assert.equal(last.type,'like');assert.ok(last.createdAt>=now);assert.equal(s.momentNotifications.length,2000);
  last.read=true;await like();S.notifications(s);
  assert.deepEqual(s.momentNotifications.at(-1),last);
  m.likes=[];S.notifications(s);assert.ok(!s.momentNotifications.some(n=>n.type==='like'));
  await like();assert.equal(s.momentNotifications.at(-1).read,false);
  assert.deepEqual(restore(s).momentNotifications.at(-1),s.momentNotifications.at(-1));
});
