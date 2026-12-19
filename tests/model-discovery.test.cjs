// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Catalog=require('../lib/engine/model-catalog.cjs');
const Models=require('../lib/engine/models.cjs');
const Providers=require('../lib/providers.cjs');
const baseUrl='https://relay.invalid/compat/v1',key='TEST_ONLY_PRIVATE_KEY';
test.beforeEach(t=>{
  Catalog.resetCache();
  t.mock.method(Catalog,'publicDirectory',async (url,options)=>{
    assert.ok(['https://models.dev/api.json','https://models.opencode.ai/api.json'].includes(url));
    assert.deepEqual(Object.keys(options),['signal']);
    return {ok:true,json:async()=>({test:{models:{only:{id:'catalog-only',tool_call:true,modalities:{input:['text','image']},limit:{context:65536,input:60000,output:16384}}}}})};
  });
});
async function list(t,data){
  const request=t.mock.method(Providers,'request',async()=>({data}));
  const models=await Models.list({settings:{}},{baseUrl,key,kind:'chat'});
  assert.equal(request.mock.calls.length,1);
  const [config,path,options]=request.mock.calls[0].arguments;
  assert.equal(config.key,key);assert.equal(path,'/models');assert.equal(options.method,'GET');
  assert.doesNotMatch(JSON.stringify(models),/PRIVATE_KEY|secret-debug|private-token/);
  return models;
}
function saved(item,patch={}){
  const state={settings:{}};
  const ai=Models.sanitize(Models.migrate(state));
  ai.sources.push({id:'custom',name:'隔离服务',baseUrl,key});
  ai.models.push({id:'selected',sourceId:'custom',model:item.model,kind:'chat',capabilities:item.capabilities,discovery:item.discovery,maxContextTokens:0,maxTokens:null,...patch});
  ai.assign.chat='selected';
  Models.save(state,ai);
  return state;
}
test('provider overrides catalog field by field, without leaking metadata or mistaking output for input',async t=>{
  const [model]=await list(t,[{id:'gpt-4o',context_length:65536,top_provider:{context_length:32768,max_completion_tokens:4096},supported_parameters:['max_tokens'],architecture:{input_modalities:['text','audio'],output_modalities:['text','image']},debug:'secret-debug',api_key:key}]);
  assert.deepEqual(model.capabilities,['text','audio']);
  assert.equal(model.capacity.value,32768);assert.equal(model.capacity.maxOutputTokens,4096);
  assert.equal(model.source,'provider');assert.notEqual(model.discovery.toolMode,'auto');
  const state=saved(model),stored=state.settings.ai.models[0];
  assert.equal(stored.maxContextTokens,0);assert.equal(stored.maxTokens,null);
  assert.equal(Models.resolve(state).maxContextTokens,32768);
  const config=await Models.resolveChat(JSON.parse(JSON.stringify(state)));
  assert.equal(config.capacity.value,32768);assert.equal(config.capacity.maxOutputTokens,4096);
  assert.deepEqual(config.capabilities,['text','audio']);
});
test('manual overrides survive another save, and provider limits are bound to the URL and the exact model ID',async t=>{
  const [item]=await list(t,[{id:'private-alias',max_model_len:'24576',supports_vision:true,supports_function_calling:true,max_output_tokens:8192}]);
  assert.deepEqual(item.capabilities,['text','image','tool_use']);
  const state=saved(item,{maxContextTokens:12345,maxTokens:256,capabilities:['text'],discovery:{...item.discovery,debug:'secret-debug'}});
  Models.saveAssignments(state,{chat:'selected'});
  const model=state.settings.ai.models[0],manual=await Models.resolveChat(state);
  assert.doesNotMatch(JSON.stringify(model),/secret-debug/);
  assert.deepEqual(manual.capabilities,['text']);assert.equal(manual.capacity.value,12345);
  assert.equal(manual.capacity.source,'manual');assert.equal(manual.maxTokens,256);
  model.maxContextTokens=0;
  assert.equal((await Models.resolveChat(state)).capacity.value,24576);
  assert.equal((await Catalog.resolveCapacity({...model,model:'another-alias'},{baseUrl})).source,'fallback');
  assert.equal((await Catalog.resolveCapacity(model,{baseUrl:baseUrl+'-different'})).source,'fallback');
  const ai=Models.sanitize(state.settings.ai);
  ai.sources.find(s=>s.id==='custom').baseUrl+='-different';Models.save(state,ai);
  const changed=state.settings.ai.models[0];
  assert.notEqual(changed.discovery.endpoint,item.discovery.endpoint);
  assert.equal(changed.discovery.source,'unknown');assert.equal(changed.discovery.maxContextTokens,undefined);
  assert.equal(changed.discovery.manualCapabilities,undefined);assert.deepEqual(changed.capabilities,['text','tool_use']);
});
test('distinguishes input-only caps, explicit false, absent capabilities, invalid limits and ID-only lists',async t=>{
  const [a,b,c,d,e]=await list(t,[
    {name:'models/hidden-vision',inputTokenLimit:30000,outputTokenLimit:1000,capabilities:{tools:true,input:['text','image']}},
    {id:'deepseek-chat',supports_tools:false,supports_vision:true},
    {id:'opaque',max_context_tokens:-1,max_tokens:4096,max_output_tokens:1e25,supports_vision:'true',unsupported:'private-token'},
    'plain-string',{id:'stable',capabilities:['text','vision','tool_use']},{id:'stable'}
  ]);
  assert.equal(a.model,'hidden-vision');assert.equal(a.capacity.inputOnly,true);
  assert.equal(a.capacity.value,30000);assert.equal(a.capacity.maxInputTokens,30000);
  assert.equal(a.capacity.maxOutputTokens,1000);assert.deepEqual(a.capabilities,['text','image','tool_use']);
  assert.deepEqual(b.capabilities,['text','image']);assert.equal(b.capacity.value,128000);
  for(const item of [c,d]){
    assert.equal(item.known,false);assert.equal(item.capacity.source,'fallback');assert.equal(item.capacity.maxOutputTokens,undefined);
    assert.deepEqual(item.capabilities,['text','tool_use']);assert.equal(item.discovery.toolMode,'auto');
    assert.equal((await Models.resolveChat(saved(item))).discovery.toolMode,'auto');
    assert.notEqual((await Models.resolveChat(saved(item,{capabilities:['text']}))).discovery?.toolMode,'auto');
  }
  assert.deepEqual(e.capabilities,['text','image','tool_use']);
});
test('chat listing starts a shared directory load before the provider responds and does not wait for it',async t=>{
  const directory=Promise.withResolvers(),provider=Promise.withResolvers();
  const requests=t.mock.method(Catalog,'publicDirectory',()=>directory.promise);
  const relay=t.mock.method(Providers,'request',()=>provider.promise);
  const listing=Models.list({settings:{}},{baseUrl,key,kind:'chat'});
  assert.equal(requests.mock.calls.length,1);assert.equal(relay.mock.calls.length,1);
  provider.resolve({data:[{id:'late-model'}]});
  const [item]=await listing;
  assert.equal(item.catalogPending,true);assert.equal(item.capacity.source,'fallback');
  const late=Catalog.metadata(item.model,{baseUrl,discovery:item.discovery,waitForRemote:true});
  directory.resolve({ok:true,json:async()=>({owner:{models:{card:{id:item.model,limit:{context:32768},tool_call:true,modalities:{input:['text','image']}}}}})});
  const ready=await late;
  assert.equal(ready.catalogPending,undefined);assert.equal(ready.capacity.value,32768);
  assert.deepEqual(ready.capabilities,['text','image','tool_use']);
  assert.equal(requests.mock.calls.length,1);
});
test('late directory capabilities reach normal chat without changing stored selections or manual overrides',async t=>{
  const waiting=Promise.withResolvers(),name='late-private-model';
  t.mock.method(Catalog,'publicDirectory',()=>waiting.promise);
  const [item]=await list(t,[name]);
  const auto=saved(item),manual=saved(item,{capabilities:['text','audio'],discovery:{...item.discovery,manualCapabilities:true}}),manualLimit=saved(item,{maxContextTokens:7000});
  assert.deepEqual(item.capabilities,['text','tool_use']);
  const before=structuredClone(auto.settings.ai.models);
  waiting.resolve({ok:true,json:async()=>({owner:{models:{card:{id:name,limit:{context:16384,output:640},tool_call:false,modalities:{input:['text','image']}}}}})});
  await Catalog.warmPublicCatalog();
  const tools=[{type:'function',function:{name:'weather',parameters:{type:'object',properties:{}}}}],sent=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(config,path,{body})=>{
    sent.push(body);return {choices:[{message:{role:'assistant',content:'你好。'}}]};
  });
  await Models.call(auto,{messages:[{role:'user',content:'天气'}],tools});
  const runtime=await Models.resolveChat(auto);
  assert.deepEqual(runtime.capabilities,['text','image']);assert.equal(runtime.maxContextTokens,16384);
  assert.equal(runtime.discovery.toolMode,undefined);
  assert.equal(sent.length,1);assert.equal(sent[0].tools,undefined);assert.equal(sent[0].max_tokens,640);
  assert.deepEqual((await Models.resolveChat(manual)).capabilities,['text','audio']);
  const bounded=await Models.resolveChat(manualLimit);
  assert.deepEqual(bounded.capabilities,['text','image']);assert.equal(bounded.maxContextTokens,7000);
  assert.deepEqual(auto.settings.ai.models,before);
});
test('a single pinned capability survives delayed metadata, reload and save without freezing other capabilities',async t=>{
  const pending=Promise.withResolvers();
  t.mock.method(Catalog,'publicDirectory',()=>pending.promise);
  const [item]=await list(t,[{id:'selective-chat',context_length:44000}]);
  const select=(capabilityOverrides,capabilities)=>saved(item,{capabilities,discovery:{...item.discovery,manualCapabilities:true,capabilityOverrides}});
  const states=[
    [select({audio:true},['text','audio','tool_use']),['text','image','audio']],
    [select({image:false},['text','tool_use']),['text']],
    [select({tool_use:true},['text','tool_use']),['text','image','tool_use']],
    [select({tool_use:false},['text']),['text','image']],
    [select({audio:true,image:false},['text','audio','tool_use']),['text','audio']]
  ];
  pending.resolve({ok:true,json:async()=>({owner:{models:{card:{id:item.model,modalities:{input:['text','image']},tool_call:false,limit:{context:2048,output:1024}}}}})});
  await Catalog.warmPublicCatalog();
  for(const [state,expected] of states){
    const pins=structuredClone(state.settings.ai.models[0].discovery.capabilityOverrides);
    const reloaded=JSON.parse(JSON.stringify(state));Models.save(reloaded,Models.sanitize(reloaded.settings.ai));
    const cfg=await Models.resolveChat(reloaded);
    assert.deepEqual(cfg.capabilities,expected);
    assert.equal(cfg.capacity.value,44000);
    assert.equal(cfg.capacity.maxOutputTokens,1024);
    assert.deepEqual(cfg.discovery.capabilityOverrides,pins);
    assert.deepEqual(reloaded.settings.ai.models[0].discovery.capabilityOverrides,pins);
  }
});
test('routing labels are preserved on the wire and saved automatic flags are isolated by address',async t=>{
  const id='AS/deepseek-v4-pro-按次';
  const [item]=await list(t,[{id,supports_tools:false}]);
  const state=saved(item,{capabilities:['text','image'],discovery:{...item.discovery,capabilityOverrides:{image:true}}});
  const sent=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(_config,_route,{body})=>{
    sent.push(body);return {choices:[{message:{role:'assistant',content:'早。'}}]};
  });
  await Models.call(state,{messages:[{role:'user',content:'早'}]});
  assert.equal(sent[0].model,id);assert.equal(item.capacity.value,1048576);
  const ai=Models.sanitize(state.settings.ai);Object.assign(ai.sources.find(s=>s.id==='custom'),{baseUrl:baseUrl+'-new',key:'TEST_ONLY_NEW_KEY'});
  Models.save(state,ai);
  const config=await Models.resolveChat(state);
  assert.equal(config.discovery.manualCapabilities,undefined);
  assert.deepEqual(config.capabilities,['text','tool_use']);
});
test('only the existing caption assignment is retired when its model loses vision',async t=>{
  const [item]=await list(t,[{id:'camera',supports_vision:true}]);
  for(const changedAddress of [false,true]){
    const state=saved(item),selection=Models.sanitize(state.settings.ai);
    selection.assign.caption='selected';Models.save(state,selection);
    const unrelated=Models.sanitize(state.settings.ai);unrelated.models[0].temperature=0.4;Models.save(state,unrelated);
    assert.equal(state.settings.ai.assign.caption,'selected');
    const disable=Models.sanitize(state.settings.ai);
    if(changedAddress)Object.assign(disable.sources.find(s=>s.id==='custom'),{baseUrl:baseUrl+'-new',key:'TEST_ONLY_NEW_KEY'});
    else disable.models[0].capabilities=['text'];
    Models.save(state,disable);
    assert.equal(state.settings.ai.assign.caption,'');assert.equal(state.settings.ai.assign.chat,'selected');
    const invalid=Models.sanitize(state.settings.ai);invalid.assign.caption='selected';
    assert.throws(()=>Models.save(state,invalid),/能力不符/);
  }
});
test('public exact limits survive a cold restart, and unknown model prefixes are not substring matches',async t=>{
  await Catalog.warmPublicCatalog();
  const [item,wrong]=await list(t,[{id:'catalog-only'},{id:'notcatalog-only'}]);
  assert.equal(item.capacity.maxInputTokens,60000);assert.equal(item.capacity.maxOutputTokens,16384);
  assert.equal(wrong.known,false);
  const state=saved(item);Catalog.resetCache();
  assert.equal(Models.resolve(state).maxContextTokens,65536);
  const config=await Models.resolveChat(state);
  assert.equal(config.capacity.value,65536);assert.equal(config.capacity.maxInputTokens,60000);
  assert.equal(config.capacity.maxOutputTokens,16384);
});
test('legacy unknown chat migrates conservatively, explicit vision is preserved and saved models are untouched',()=>{
  const state={settings:{providers:{chat:{baseUrl,key,model:'opaque'},vision:{baseUrl,key,model:'opaque-v'}}}};
  const ai=Models.migrate(state),chat=ai.models.find(m=>m.id===ai.assign.chat),vision=ai.models.find(m=>m.id===ai.assign.caption);
  assert.deepEqual(chat.capabilities,['text','tool_use']);assert.equal(chat.discovery.toolMode,'auto');
  assert.deepEqual(vision.capabilities,['text','image']);
  chat.capabilities=['text','audio'];delete chat.discovery;
  const before=structuredClone(ai.models);Models.migrate(state);assert.deepEqual(state.settings.ai.models,before);
});
test('recognized channel decoration keeps the exact wire ID, nested capabilities and component limits',async t=>{
  const [decorated,ambiguous,merged]=await list(t,[
    {id:'【官方】openai/gpt-4o-mini-按次'},
    {id:'mygpt-4o-mini'},
    {id:'custom-with-card',model_info:{max_input_tokens:12000,max_output_tokens:512,supports_function_calling:true,supports_vision:true,api_key:key}}
  ]);
  assert.equal(decorated.model,'【官方】openai/gpt-4o-mini-按次');
  assert.equal(decorated.capacity.maxOutputTokens,16384);assert.deepEqual(decorated.capabilities,['text','image','tool_use']);
  assert.equal(ambiguous.known,false);assert.ok(!ambiguous.capabilities.includes('image'));
  assert.equal(merged.capacity.value,12000);assert.equal(merged.capacity.maxOutputTokens,512);
  assert.deepEqual(merged.capabilities,['text','image','tool_use']);assert.notEqual(merged.discovery.toolMode,'auto');
});
test('list selection reaches normal chat with the original ID, tools and a bounded reply',async t=>{
  const [item]=await list(t,[{id:'private-wire-alias',max_model_len:8192,supports_tools:true,max_output_tokens:512}]);
  const state=saved(item);
  const sent=[],tools=[{type:'function',function:{name:'read_weather',parameters:{type:'object',properties:{}}}}];
  const transport=async(c,path,{body})=>{
    sent.push(body);
    return {choices:[{message:{role:'assistant',content:'OK'}}]};
  };
  t.mock.method(require('../lib/providers.cjs'),'request',transport);
  await Models.call(state,{messages:[{role:'user',content:'天气'}],tools});
  assert.equal(sent.length,1);assert.equal(sent[0].model,'private-wire-alias');
  assert.deepEqual(sent[0].tools,tools);assert.equal(sent[0].max_tokens,512);
  assert.equal(sent[0].discovery,undefined);assert.equal(sent[0].capabilities,undefined);
});
test('provider limits override built-in limits, unknown aliases can declare an underlying model',async t=>{
  const [a,b,c]=await list(t,[{id:'private-4',base_model:'openai/gpt-4.1',context_window:32000},{id:'gemini-2.5-flash',inputTokenLimit:4096,outputTokenLimit:256},{id:'gpt-4o-mini'}]);
  assert.deepEqual(a.capabilities,['text','image','tool_use']);assert.equal(a.capacity.value,32000);
  assert.equal(a.model,'private-4');assert.equal(a.capacity.maxOutputTokens,32768);
  assert.equal(b.capacity.value,4096);assert.equal(b.capacity.inputOnly,true);assert.equal(b.capacity.maxOutputTokens,256);
  assert.equal(c.capacity.maxOutputTokens,16384);
});

test('音频对话名称和明确文本输出的对话声明贯穿发现、保存与重载，不能给专用模型越权',async t=>{
  const declaration={supports_chat:true,output_modalities:['audio','text'],input_modalities:['text','audio']};
  const valid=['gpt-4o-audio-preview','openai/gpt-4o-mini-audio-preview-2024-12-17','vendor/realtime-preview','relay/audio-preview'];
  const entries=[valid[0],{id:valid[1],type:'audio'},...valid.slice(2).map(id=>({id,type:'audio',...declaration})),
    {id:'deny-audio-preview',supports_chat:true,output_modalities:['audio']},{id:'x-realtime',supports_chat:false,output_modalities:['text']},
    {id:'gpt-4o-mini-audio-preview',kind:'stt',...declaration},
    ...['whisper-1','FunAudioLLM/SenseVoiceSmall','eleven_multilingual_v2','tts-1','BAAI/bge-m3','gpt-image-1'].map(id=>({id,...declaration}))];
  const rows=await list(t,entries);
  assert.deepEqual(rows.map(x=>x.model),valid);
  for(const item of rows){
    const state=saved(item),snapshot=structuredClone(state);
    assert.equal(Models.resolve(snapshot).model,item.model);
    assert.equal((await Models.resolveChat(snapshot)).model,item.model);
    Models.save(snapshot,Models.sanitize(snapshot.settings.ai));
    assert.equal(Models.isPersonaChatModel(snapshot.settings.ai.models[0],snapshot.settings.ai),true);
  }
  assert.throws(()=>saved(rows[2],{model:'alias/realtime'}),/不能用于对话/);
  assert.throws(()=>saved(rows[2],{model:'eleven_multilingual_v2'}),/不能用于对话/);
});
