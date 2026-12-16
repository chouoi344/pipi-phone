// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs');
const StateRoutes=require('../lib/routes/state.cjs');

function fixture(mode){
  const s=S.initial(),enqueued=[];
  S.apply(s,'role.save',{name:'小雨'});
  S.apply(s,'ledger.save',{amountCents:278,type:'expense',category:'其他',merchant:'测试',date:'2026-12-12',note:''});
  if(mode!=='missing'){
    const ai=s.settings.ai;
    ai.sources.push({id:'fixture',name:'测试',baseUrl:'https://isolated.invalid/v1',key:'fixture-only',kinds:['chat']});
    ai.models.push({id:'main',sourceId:'fixture',model:'fixture',kind:'chat',enabled:true,capabilities:mode==='text'?['text']:['text','tool_use']});
    ai.assign.chat='main';
  }
  if(mode==='disabled')R.apply(s,'actions',{allowPayments:false});
  const routes=StateRoutes.create({
    read:()=>s,mutate:fn=>({value:fn(s),state:s}),metadataActions:new Set(),
    runtime:{enqueue:(...args)=>enqueued.push(args)},stateResponse:()=>S.publicState(s),
    json:(_res,status,result)=>{assert.equal(status,200);return result;}
  });
  const post=payload=>routes.postAction({},null,{type:'wallet.transfer',payload});
  const tick=now=>R.get('actions').jobs[0].run({getState:()=>s,mutate:fn=>fn(s),now});
  return {s,post,tick,enqueued};
}

for(const type of ['transfer','redpacket'])for(const mode of ['missing','disabled','text','ready']){
  test(type+' '+mode+' 发送前能力、请求重放、超时边界和独立记账',async()=>{
    const {s,post,tick,enqueued}=fixture(mode),before=s.wallet.balanceCents,ledger=structuredClone(s.ledger);
    const payload={type,roleId:s.roles[0].id,amountCents:321,note:'测试',requestId:'fixture-request'};
    const availability=S.publicState(s).paymentAvailability;
    assert.deepEqual(availability,{modelReady:mode!=='missing',canReceive:mode==='ready',refundHours:24});
    const tool=R.tools(s,s.roles[0]).some(t=>t.function.name==='handle_payment');
    assert.equal(tool,mode!=='disabled');
    assert.equal(s.wallet.transactions.length,0);
    await post(payload);await post(payload);
    assert.equal(s.wallet.balanceCents,before-321);
    assert.equal(s.wallet.transactions.length,1);assert.equal(s.messages.filter(m=>m.type===type).length,1);
    assert.equal(enqueued.length,mode==='missing'?0:1);
    await assert.rejects(post({...payload,amountCents:322}),{status:409});
    const tx=s.wallet.transactions[0],due=tx.createdAt+24*3600000;
    tick(due-1);assert.equal(tx.status,'pending');assert.equal(s.wallet.balanceCents,before-321);
    tick(due);tick(due+1);await post(payload);
    assert.equal(tx.status,'returned');assert.equal(tx.returnedAt,due);
    assert.equal(s.wallet.balanceCents,before);
    assert.equal(s.messages.filter(m=>m.meta?.action==='expire').length,1);
    assert.deepEqual(s.ledger,ledger);assert.equal(enqueued.length,mode==='missing'?0:1);
  });
}
test('收款能力跟随已启用的聊天主模型与实际退回时长，不推送任何凭据',async()=>{
  const {s,post,tick}=fixture('ready'),ai=s.settings.ai;
  const availability=()=>S.publicState(s).paymentAvailability;
  R.apply(s,'actions',{refundHours:3});
  ai.models.push({...ai.models[0],id:'fallback'});ai.assign.chatFallbacks=['fallback'];
  assert.deepEqual(availability(),{modelReady:true,canReceive:true,refundHours:3});
  ai.models[0].enabled=false;
  assert.deepEqual(availability(),{modelReady:false,canReceive:false,refundHours:3});
  const cached=require('../public/local-cache.js').displayState(S.publicState(s),[]);
  assert.deepEqual(cached.paymentAvailability,availability());
  assert.ok(!JSON.stringify(cached).includes('fixture-only'));
  ai.assign.chat='';assert.equal(availability().modelReady,false);
  ai.assign.chat='main';
  ai.models[1].enabled=false;assert.equal(availability().modelReady,false);
  ai.models[0].enabled=true;ai.sources.find(row=>row.id==='fixture').key='';
  assert.equal(availability().modelReady,false);
  await post({roleId:s.roles[0].id,type:'transfer',amountCents:300,requestId:'custom-hours'});
  const tx=s.wallet.transactions[0];tick(tx.createdAt+3*3600000);
  assert.equal(tx.status,'returned');
});
