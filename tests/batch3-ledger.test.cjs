// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const S=require('../lib/state.cjs'),Models=require('../lib/engine/models.cjs');
const Engine=require('../lib/routes/engine.cjs');
const features=fs.readFileSync(path.join(__dirname,'../public/features.js'),'utf8');
const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';

function receipt(t,count){
  const state=S.initial();
  const rows=Array.from({length:count},(_,i)=>({
    amountCents:1200+i,type:i%2?'income':'expense',category:'其他',merchant:'商店'+(i+1),date:'2026-12-12',note:'第'+(i+1)+'笔'
  }));
  t.mock.method(Models,'resolveCaptionOrImageChat',()=>({modelId:'mock'}));
  const vision=t.mock.method(Models,'call',async(_s,options)=>({
    parsed:options.validateResponse({content:JSON.stringify(rows)})
  }));
  const route=Engine.create({read:()=>state,rate(){},runtime:{},json:(_res,_code,value)=>value});
  return {state,rows,vision,recognize:body=>route.postLedgerRecognize(null,'mock',body)};
}

// Exercise the real feature bindings and picker fields, with form inputs in memory.
async function review({state,rows,recognize}){
  const status={},drafts={querySelectorAll:()=>[]},events={},requests=[],fields=new Map();
  const input={files:[image],closest:()=>form};
  const form={isConnected:true,querySelector:selector=>({
    '#receipt-status':status,'#receipt-drafts':drafts,'#receipt-file':input
  })[selector]};
  const document={querySelector:()=>null,querySelectorAll:selector=>[{
    addEventListener:(_type,callback)=>{events[selector]=callback;}
  }]};
  const Pipi={
    esc:String,uploadImage:file=>file,openModal:(_title,_body,submit)=>{events.submit=submit;},
    closeModal(){form.isConnected=false;},refresh(){},toast(){},
    api:(url,body)=>{assert.equal(url,'/api/ledger/recognize');return recognize(body);},
    act(type,payload){
      assert.equal(type,'ledger.save');
      requests.push(payload);
      S.apply(state,type,payload);
      // The server wrote the final row but its response was lost.
      if(requests.length===rows.length)throw Error('回执丢失');
    }
  };
  const context=vm.createContext({window:{Pipi},document,FormData:class {get(name){return fields.get(name);}}});
  require('./fixtures/picker-runtime.cjs').install(context);
  vm.runInContext(features,context);
  context.window.PipiFeatures.bind('ledger');
  events['#ledger-recognize']();
  await events['#receipt-file']({target:input});
  for(const [,name,value] of drafts.innerHTML.matchAll(/<input\b[^>]*?\bname="([^"]+)"[^>]*?\bvalue="([^"]*)"/g))fields.set(name,value);
  for(const [,name] of drafts.innerHTML.matchAll(/name="(include-\d+)" checked/g))fields.set(name,'on');
  return {status,drafts,fields,requests,submit:()=>events.submit(form)};
}

for(const count of [29,30,31,100])test('拍照记账完整核对 '+count+' 笔，最后一笔丢回执后重试不重复',async t=>{
  const fixture=receipt(t,count),{state,rows,vision}=fixture;
  const {status,drafts,fields,requests,submit}=await review(fixture);
  assert.equal(state.ledger.length,0);
  assert.equal((drafts.innerHTML.match(/class="receipt-draft"/g)||[]).length,count,status.textContent);
  assert.equal(fields.get('merchant-'+(count-1)),rows.at(-1).merchant);
  fields.set('note-'+(count-1),'末笔已核对');
  await assert.rejects(submit(),/回执丢失/);
  assert.equal(state.ledger.length,count);
  await submit();
  assert.equal(vision.mock.callCount(),1);
  assert.equal(requests.length,count+1);
  assert.equal(requests.at(-1).requestId,requests.at(-2).requestId);
  assert.equal(new Set(state.ledger.map(row=>row.id)).size,count);
  assert.deepEqual(state.ledger.map(({id,...row})=>row),rows.map((row,i)=>i===count-1?{...row,note:'末笔已核对'}:row));
  assert.ok(status.textContent.includes('共识别到 '+count+' 笔'),status.textContent);
});

test('拍照记账超过 100 笔时拒绝整批，不静默截断或自动入账',async t=>{
  const {recognize,state,vision}=receipt(t,101);
  await assert.rejects(recognize({image}),{code:'PROVIDER_RESPONSE'});
  assert.equal(vision.mock.callCount(),1);
  assert.equal(state.ledger.length,0);
});
