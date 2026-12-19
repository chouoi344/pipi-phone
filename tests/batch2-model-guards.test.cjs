// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Catalog=require('../lib/engine/model-catalog.cjs');
const Models=require('../lib/engine/models.cjs');
const Providers=require('../lib/providers.cjs');
const baseUrl='https://isolated.invalid/v1';
const rows=[
  ['glm-5.4','zai',1000000,true],
  ['deepseek-v4-flash','deepseek',1048576,true],
  ['deepseek-v4-pro','deepseek',1048576,false],
  ['deepseek-v4.1-flash','deepseek',1048576,true,'deepseek-flash'],
  ['glm-5.3','zhipuai',1000000,false],
  ['glm-5.3-flash','zhipuai',1000000,true],
  ['kimi-k3','moonshotai',1048576,true],
  ['kimi-k3.1-pro','moonshotai-cn',1048576,true],
  ['minimax-m4','minimax-cn',1000000,true,'MiniMax-M4']
];
const card=(id,context,vision,tools=true)=>({id,limit:{context},modalities:{input:vision?['text','image']:['text']},tool_call:tools});
function directory(){
  const data={};
  for(const [id,provider,limit,vision,original=id] of rows){
    (data[provider]??={models:{}}).models[original]=card(original,limit,vision);
  }
  for(const id of ['qwen4-max','qwen4-lite','qwen4-plus']){
    const provider={'qwen4-max':'alibaba','qwen4-lite':'qwen','qwen4-plus':'alibaba-cn'}[id];
    data[provider]={models:{sample:card(id,65536,true)}};
  }
  data.minimax={models:{extra:card('MiniMax-M5',92160,true)}};
  data.alternate={models:[card('glm5.3-flash',32000,false,false)]};
  for(let n=0;n<32;n++){
    const ids=[...rows.map(([id])=>id),'qwen4-max','qwen4-lite','qwen4-plus','minimax-m5'];
    data['relay'+n]={models:ids.map(id=>card(id,999000+n,false,false))};
  }
  return data;
}
const response=data=>({ok:true,json:async()=>data});
test.beforeEach(t=>{
  Catalog.resetCache();
  t.mock.method(Catalog,'publicDirectory',async()=>response(directory()));
  t.after(()=>Catalog.resetCache());
});
test('nine displayed models prefer owners over conflicting relays, preserving casing and aliases in either directory order',async()=>{
  for(const [id,,limit,vision] of rows){
    const local=Catalog.lookup(id);
    assert.equal(local.maxContextTokens,limit,id);
    assert.equal(local.capabilities.includes('image'),vision,id);
  }
  for(const data of [directory(),Object.fromEntries(Object.entries(directory()).reverse())]){
    Catalog.resetCache();
    await Catalog.warmPublicCatalog(async()=>response(data));
    for(const [id,,limit,vision,original=id] of rows){
      const info=await Catalog.metadata(id,{entry:{id},baseUrl});
      assert.equal(info.matchedModel,original,id);
      assert.equal(info.source,'public-catalog',id);
      assert.equal(info.capacity.value,limit,id);
      assert.equal(info.capacityConflict,undefined,id);
      assert.deepEqual(info.capabilities,vision?['text','image','tool_use']:['text','tool_use'],id);
    }
    for(const id of ['qwen4-max','qwen4-lite','qwen4-plus','minimax-m5']){
      const item=await Catalog.metadata(id);
      assert.equal(item.capacity.value,id==='minimax-m5'?92160:65536);
      assert.deepEqual(item.capabilities,['text','image','tool_use']);
    }
  }
});
test('V4 Flash never borrows the V4.1 Flash alias, even when both upstream cards have different permissions',async()=>{
  const data=directory();
  data.deepseek.models['deepseek-v4-flash']=card('deepseek-v4-flash',32000,false,false);
  await Catalog.warmPublicCatalog(async()=>response(data));
  const old=await Catalog.metadata('deepseek/deepseek-v4-flash-按次');
  assert.equal(old.capacity.value,32000);assert.deepEqual(old.capabilities,['text']);
  const next=await Catalog.metadata('[按次]deepseek/deepseek-v4.1-flash-20261017');
  assert.equal(next.matchedModel,'deepseek-flash');assert.equal(next.capacity.value,1048576);
  assert.deepEqual(next.capabilities,['text','image','tool_use']);
});
test('an incomplete public mirror cannot erase a verified manufacturer record',async()=>{
  await Catalog.warmPublicCatalog(async()=>response({
    a:{models:[card('glm-5.4',997000,false,false),card('kimi-k3',1048576,false,false)]},
    b:{models:[card('glm-5.4',998000,false,false)]}
  }));
  for(const id of ['glm-5.4','kimi-k3']){
    const model=await Catalog.metadata(id,{entry:{},baseUrl});
    assert.equal(model.capacity.value,Catalog.lookup(id).maxContextTokens);
    assert.deepEqual(model.capabilities,['text','image','tool_use']);
  }
});
test('only routing wrappers come off, ambiguous labels never grant image or tool access',async()=>{
  const data=directory();
  data.ambiguous={models:[card('custom-id',8192,true),card('custom_id',4096,false)]};
  await Catalog.warmPublicCatalog(async()=>response(data));
  for(const [id,canonical] of [
    ['【高速】vip-zai/glm-5.3-flash-free','glm-5.3-flash'],
    ['openai/gpt-4o-mini-2026-10-17-按次','gpt-4o-mini'],
    ['minimax/MiniMax-M4-20261017-free','MiniMax-M4'],
    ['[按次]moonshotai-cn/kimi-k3.1-pro-按次','kimi-k3.1-pro']
  ]){
    const info=await Catalog.metadata(id,{entry:{id},baseUrl});
    assert.equal(info.matchedModel,canonical,id);assert.equal(info.discovery.model,id);
    assert.ok(info.capacity.recognized,id);
  }
  const labels=['flash','pro','mini','lite','thinking','preview','search','vl','omni','mystery'];
  for(const name of [...labels.map(v=>'vip-glm-5.4-'+v+'-按次'),'lite-glm-5.4','怪别名-glm-5.4','奇怪的名字','glm-5.4-未知']){
    const info=await Catalog.metadata(name);
    assert.equal(info.known,false,name);assert.equal(info.capacity.source,'fallback',name);
    assert.deepEqual(info.capabilities,['text'],name);
  }
  const collision=await Catalog.metadata('vip-custom-id-free',{entry:{},baseUrl});
  assert.equal(collision.needsChoice,true);assert.deepEqual(collision.capabilities,['text']);
  assert.equal(collision.capacity.source,'fallback');
});
test('manual pins override explicit relay false values, provider fields beat refreshed public data, max_tokens is never context',async()=>{
  await Catalog.warmPublicCatalog();
  const name='glm-5.4',entry={contextWindow:'128K',supportsVision:false,supportsTools:false,
    architecture:{input_modalities:['image','text']},supported_parameters:['tools','tool_choice']};
  const declared=await Catalog.metadata(name,{entry,baseUrl});
  assert.equal(declared.capacity.value,128000);assert.equal(declared.discovery.contextSource,'provider');
  assert.deepEqual(declared.capabilities,['text']);
  const discovery={...declared.discovery,manualCapabilities:true,capabilityOverrides:{image:true}};
  const manual=await Catalog.metadata(name,{discovery,baseUrl,maxContextTokens:7000});
  assert.deepEqual(manual.capabilities,['text','image']);assert.equal(manual.capacity.value,7000);
  assert.equal(manual.capacity.source,'manual');
  const automatic=await Catalog.metadata(name,{discovery:manual.discovery,baseUrl,maxContextTokens:0});
  assert.deepEqual(automatic.capabilities,['text','image']);assert.equal(automatic.capacity.value,128000);
  const other=await Catalog.metadata(name,{discovery,baseUrl:baseUrl+'-other'});
  assert.equal(other.capacity.value,1000000);assert.deepEqual(other.capabilities,['text','image','tool_use']);
  const routed=await Catalog.metadata('private-model',{entry:{contextLength:'32Ki',architecture:{input_modalities:['image','text']},supported_parameters:['tools']},baseUrl});
  assert.equal(routed.capacity.value,32768);assert.deepEqual(routed.capabilities,['text','image','tool_use']);
  for(const bad of [undefined,'128KB','128K/64K','-8K','0K','900M']){
    const item=await Catalog.metadata('opaque',{entry:{contextLength:bad,max_tokens:12000},baseUrl});
    assert.equal(item.capacity.source,'fallback');
  }
});
test('model listing makes zero inference calls and a subsequent normal turn uses the verbatim wire ID without freezing automatic limits',async t=>{
  const name='【高速】deepseek/deepseek-v4.1-flash-20261017-free';
  const request=t.mock.method(Providers,'request',async()=>({data:[{id:name}]}));
  const state={settings:{providers:{chat:{model:name,key:'isolated',baseUrl}}}};
  const ai=Models.migrate(state),model=ai.models.find(m=>m.id===ai.assign.chat);
  Models.migrate(state);
  const before=structuredClone(ai);
  assert.equal(model.maxContextTokens,0);
  await Catalog.warmPublicCatalog();
  const [listed]=await Models.list(state,{sourceId:model.sourceId,kind:'chat'});
  assert.equal(request.mock.calls.length,1);assert.equal(request.mock.calls[0].arguments[1],'/models');
  assert.equal(listed.model,name);assert.equal(listed.capacity.value,1048576);
  const sent=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(_config,_url,{body})=>{
    sent.push(body.model);return {choices:[{message:{role:'assistant',content:'模拟完成。'}}]};
  });
  await Models.call(state,{messages:[{role:'user',content:'模拟'}]});
  assert.deepEqual(sent,[name]);assert.deepEqual(ai,before);
  delete model.discovery;model.capabilities=['text'];model.maxContextTokens=4000;
  const older=structuredClone(ai),resolved=await Models.resolveChat(state);
  assert.deepEqual(resolved.capabilities,['text']);assert.equal(resolved.maxContextTokens,4000);
  assert.deepEqual(ai,older);
});
test('cache recovers a fresh public directory across module restarts without retaining private fields',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-b2-catalog-'));
  t.after(()=>{fs.rmSync(dir,{recursive:true,force:true});assert.equal(fs.existsSync(dir),false);});
  Catalog.configureCache(dir);
  const data=directory();
  data.example={models:[{...card('disk-only',9000,true),debug:'sample-private-value'}]};
  await Catalog.warmPublicCatalog(async()=>response(data));
  await Catalog.metadata('private-only',{baseUrl,entry:{contextLength:16000}});
  const files=fs.readdirSync(dir);assert.equal(files.length,1);
  const file=path.join(dir,files[0]);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private-only|sample-private-value|isolated\.invalid/);
  Catalog.resetCache();Catalog.configureCache(dir);Catalog.configureCache(dir);
  let requests=0;
  const options={fetchImpl:async()=>{requests++;throw Error('offline');},waitForRemote:true};
  assert.equal((await Catalog.metadata('disk-only',options)).capacity.value,9000);
  assert.equal((await Catalog.metadata('deepseek-v4.1-flash',options)).matchedModel,'deepseek-flash');
  assert.equal(requests,0);
  fs.writeFileSync(file,'invalid JSON');
  Catalog.resetCache();Catalog.configureCache(dir);
  assert.equal((await Catalog.metadata('disk-only',options)).capacity.source,'fallback');
  assert.equal(requests,2);
});

test('visible metadata batch preserves per-model manual values and explicit false without reading chat history',async t=>{
  const state={settings:{ai:{sources:[{id:'demo',name:'测试服务',baseUrl}],models:[]}}};
  const route=require('../lib/routes/engine.cjs').create({readMeta:()=>state,json:(_,code,data)=>{assert.equal(code,200);return data;}});
  const provider=t.mock.method(Providers,'request',()=>{throw Error('no relay call for metadata');});
  const model='glm-5.4',listed=await Catalog.metadata(model,{baseUrl,entry:{contextWindow:'16K',supportsTools:false,supportsVision:false}});
  const pins={...listed.discovery,manualCapabilities:true,capabilityOverrides:{image:true}};
  const models=[{model,discovery:pins,maxContextTokens:9182},{model,discovery:listed.discovery,maxContextTokens:0},{model:'kimi-k3',discovery:null}];
  const input={sourceId:'demo',waitForCatalog:true,models},before=structuredClone(input);
  const {models:rows}=await route.postEngineModelsMetadata(null,input);
  assert.deepEqual(rows.map(r=>r.capacity.value),[9182,16000,1048576]);
  assert.deepEqual(rows.map(r=>r.capabilities),[['text','image'],['text'],['text','image','tool_use']]);
  assert.equal(rows[0].capacity.source,'manual');assert.equal(rows[1].discovery.contextSource,'provider');
  assert.equal(rows[2].discovery.contextSource,'public-catalog');assert.deepEqual(input,before);
  await assert.rejects(route.postEngineModelsMetadata(null,{...input,models:Array(41).fill(models[0])}),{status:400});
  assert.equal(provider.mock.calls.length,0);
});
