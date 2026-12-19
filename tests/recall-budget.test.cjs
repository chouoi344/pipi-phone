// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const Models=require('../lib/engine/models.cjs'),Memory=require('../lib/engine/modules/memory.cjs');
const Store=require('../lib/engine/memory-store.cjs'),Registry=require('../lib/engine/registry.cjs'),Usage=require('../lib/engine/usage.cjs');

function fixture(baseUrl='http://127.0.0.1'){
  const state=require('../scripts/sample-data.cjs').sampleState(),role=state.roles[0].id,ai=Models.migrate(state);
  ai.sources.push({id:'local',name:'isolated',template:'compatible',key:'test-only',baseUrl});
  for(const kind of ['embedding','rerank']){
    ai.models.push({id:kind,kind,model:kind,name:kind,sourceId:'local',enabled:true,capabilities:[],protocol:'auto',extraBody:{}});
    ai.assign[kind]=kind;
  }
  Registry.apply(state,'memory',{enabled:true,useEmbedding:true,maxInjectCount:1});
  state.memories=[];
  for(let i=0;i<6;i++)Store.upsertCard(null,state,role,{id:'card'+i,content:'隔离记忆'+i,createdAt:i+1});
  Store.setCardVector(null,state,'card4',[1,0],Memory.embeddingIdentity(state),Store.getCard(null,state,role,'card4'));
  assert.notEqual(Memory.selectForPrompt(state,role,'测试')[0].id,'card4','lexical fallback would choose a different card');
  const onUsage=row=>Usage.record(state,row);
  return {state,role,ai,onUsage};
}

test('167 ms left after candidate assembly skips rerank and keeps vector order without counting a call',async t=>{
  const {state,role,onUsage}=fixture();
  let now=0,calls=0;
  t.mock.method(performance,'now',()=>now);
  const original=Store.getCard;
  t.mock.method(Store,'getCard',(...args)=>{if(now)now=3333;return original(...args);});
  const modelApi={embed:async()=>{now=1700;return [1,0];},rerank:async()=>{calls++;return []; }};
  const result=await Memory.recallForPrompt(state,role,'测试',{modelApi,onUsage});
  assert.equal(result.cards[0].id,'card4');
  assert.equal(calls,0);
  const report=Usage.report(state);
  assert.equal(report.logs.items[0].error,'检索时间不足，已跳过重排序');
  assert.equal(report.logs.items[0].durationMs,0);
  assert.equal(report.summary.count,0);
});

test('a shared deadline keeps vectors, an outer abort stops recall, and the provider logs actual reasons',async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(()=>{if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  let deadline,outer,mode;
  t.mock.method(AbortSignal,'timeout',ms=>{assert.equal(ms,3500);deadline=new AbortController();return deadline.signal;});
  const server=http.createServer((req,res)=>{
    req.resume();
    req.once('end',()=>{
      if(req.url==='/embeddings')return res.end('{"data":[{"embedding":[1,0]}]}');
      if(mode==='shared')deadline.abort(new DOMException('deadline','TimeoutError'));
      else if(mode==='http'){res.writeHead(429);res.end('{}');}
      else if(mode==='cancel')outer.abort();
      else if(mode!=='model')outer.abort(Object.assign(new DOMException('private','AbortError'),{abortSource:mode}));
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  for(const [source,reason] of [['shared','记忆检索超时'],['replaced','被新消息打断'],['cancel','请求已主动取消'],['stopped','服务已停止'],['http','模型限流，请稍后重试（HTTP 429）'],['model','模型请求超时']]){
    mode=source;outer=new AbortController();
    const {state,role,ai,onUsage}=fixture('http://127.0.0.1:'+server.address().port);
    ai.models.find(m=>m.id==='rerank').timeoutSeconds=1;
    const work=Memory.recallForPrompt(state,role,'测试',{onUsage,signal:outer.signal});
    if(['replaced','cancel','stopped'].includes(mode))await assert.rejects(work,{name:'AbortError'});
    else assert.equal((await work).cards[0].id,'card4');
    assert.equal(Usage.report(state).logs.items.find(item=>item.purpose==='rerank')?.error,reason);
  }
});
