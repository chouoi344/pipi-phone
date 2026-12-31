// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
function fresh(){const path=require.resolve('../lib/engine/model-catalog.cjs');delete require.cache[path];return require(path);}
const response=data=>({ok:true,json:async()=>data});
const directory={example:{models:{image:{id:'example-vision',modalities:{input:['text','image']},tool_call:true,limit:{context:32000}},audio:{id:'example-audio',modalities:{input:['audio']},tool_call:false,limit:{context:0}}}}};

test('local catalog and relay evidence work offline and keep legacy APIs unchanged',async()=>{
  const M=fresh();let fetches=0;const offline=()=>{fetches++;throw new Error('must stay offline');};
  assert.equal((await M.metadata('gpt-4o',{fetchImpl:offline})).source,'local-catalog');
  assert.equal(fetches,0,'exact local catalog must never touch network');
  const relay=await M.metadata('gemini-3.8-flash-按次',{baseUrl:'https://choupi.tech/v1/',fetchImpl:offline});
  assert.deepEqual(relay.capabilities,['text','image','audio','tool_use']);assert.equal(relay.maxContextTokens,1048576);
  assert.deepEqual((await M.metadata('gemini-4-hydrogen-按次',{baseUrl:'https://choupi.tech/v1',fetchImpl:offline})).capabilities,['text','image','tool_use']);
  relay.capabilities.length=0;
  assert.equal((await M.metadata('gemini-3.8-flash-按次',{baseUrl:'https://choupi.tech/v1',fetchImpl:offline})).capabilities.length,4);
  assert.deepEqual(M.lookup('gemini-9.9-flash-按次'),{capabilities:['text'],maxContextTokens:0});
  assert.deepEqual(M.lookup('gemini-3.8-flash-按次','https://choupi.tech/v1'),{capabilities:['text','image','audio','tool_use'],maxContextTokens:1048576});
  assert.equal(M.capacity({model:'unknown',maxContextTokens:0}),128000);
});

test('builtin mainstream model families resolve offline in 0ms without remote fetch and avoid false matches',async()=>{
  const M=fresh();let fetches=0;const offline=()=>{fetches++;throw new Error('must stay offline');};
  const cases=[
    ['deepseek-chat',128000,['text','tool_use']],
    ['deepseek/deepseek-reasoner',128000,['text','tool_use']],
    ['deepseek-v3-0324',128000,['text','tool_use']],
    ['deepseek-r1-0528',128000,['text','tool_use']],
    ['deepseek-r1-0528-qwen3-8b',128000,['text','tool_use']],
    ['google/gemini-2.5-flash-lite-preview-06-17',1048576,['text','image','audio','tool_use']],
    ['gemini-2.0-flash-001',1048576,['text','image','audio','tool_use']],
    ['gemini-2.5-flash-001',1048576,['text','image','audio','tool_use']],
    ['gemini-2.5-flash-thinking',1048576,['text','image','audio','tool_use']],
    ['gemini-3.1-flash-按次',1048576,['text','image','audio','tool_use']],
    ['openai/gpt-4.1-nano-2025-04-14',1047576,['text','image','tool_use']],
    ['gpt-5-2025-08-07',400000,['text','image','tool_use']],
    ['gpt-5.2-codex',400000,['text','image','tool_use']],
    ['gpt-5-chat-latest',128000,['text','image']],
    ['o1-preview',128000,['text']],
    ['o1-mini',128000,['text']],
    ['o4-mini',200000,['text','image','tool_use']],
    ['o3-mini',200000,['text','tool_use']],
    ['anthropic/claude-sonnet-4-5-20250929',200000,['text','image','tool_use']],
    ['claude-sonnet-4-5-thinking',200000,['text','image','tool_use']],
    ['claude-3-7-sonnet-thinking',200000,['text','image','tool_use']],
    ['claude-opus-4-1-20250805',200000,['text','image','tool_use']],
    ['claude-sonnet-4-0',200000,['text','image','tool_use']],
    ['claude-3-haiku-20240307',200000,['text','image','tool_use']],
    ['qwen-plus-latest',131072,['text','tool_use']],
    ['qwen-long',1000000,['text','tool_use']],
    ['qwen3-vl-plus',131072,['text','image','tool_use']],
    ['qwen2.5-vl-72b-instruct',131072,['text','image','tool_use']],
    ['qwen3-omni-flash',131072,['text','image','audio','tool_use']],
    ['glm-4.5',128000,['text','tool_use']],
    ['glm-4.5-air',128000,['text','tool_use']],
    ['glm-4-long',1000000,['text','tool_use']],
    ['glm-4-vision',128000,['text','image','tool_use']],
    ['glm-4.5-v',128000,['text','image','tool_use']],
    ['kimi-k2',128000,['text','tool_use']],
    ['grok-3-beta',131072,['text','tool_use']],
    ['grok-4-fast-reasoning',256000,['text','image','tool_use']]
  ];
  for(const [name,context,caps] of cases){
    const info=await M.metadata(name,{fetchImpl:offline});
    assert.equal(info.source,'local-catalog',name);
    assert.equal(info.capacity.value,context,name);
    assert.equal(info.capacity.recognized,true,name);
    assert.deepEqual(info.capabilities,caps,name);
    assert.equal(M.capacity({model:name,maxContextTokens:0}),context,name);
  }
  assert.equal(fetches,0,'builtin family matches must not trigger network');
  for(const excluded of ['glm-4-voice','qwen2.5-audio-7b-instruct','qwen3-tts-flash','qwen3-asr-flash','Qwen/Qwen3-VL-Embedding-8B','Qwen/Qwen3-VL-Reranker-8B','gpt-4o-audio-preview','gpt-4o-mini-tts','gemini-2.5-flash-image-preview']){
    assert.equal(M.lookup(excluded).maxContextTokens,0,excluded+' must not false-match builtin chat rules');
  }
});

test('routing wrappers preserve real variants and cannot force a match for an unrelated ID',async()=>{
  const M=fresh();
  for(const name of ['AS-gpt-4.1-mini','自营：GPT_4.1_MINI【按次】','river/gpt-4.1-mini-AS','gpt-4.1-mini-premium']){
    assert.equal(M.lookup(name).maxContextTokens,1047576,name);
  }
  for(const name of ['unrelatedgpt-4.1','gpt-4.1-lite-AS','gpt-4o-preview','deepseek-v4-pro-1017','gpt-4o-语音版','gpt-4o-mini-image']){
    assert.equal(M.lookup(name).maxContextTokens,0,name);
  }
  const models={base:{id:'gemini-3.8-flash',limit:{context:25000}},lite:{id:'gemini-3.8-flash-lite',limit:{context:20000}},
    dated:{id:'deepseek-v4.1-flash-1017',limit:{context:16000}},regular:{id:'deepseek-v4.1-flash',limit:{context:24000}}};
  await M.warmPublicCatalog(async()=>response({test:{models}}));
  for(const [name,expected] of [['AS|Gemini 3.8 Flash (Lite) / 按次',20000],['Gemini-3.8-flash-AS',25000],['【自有】deepseek-v4.1-flash-1017-按次',16000],['deepseek-v4.1-flash-as',24000]]){
    assert.equal((await M.metadata(name)).capacity.value,expected,name);
  }
  for(const name of ['gemini-3.8-flash-mini','gemini-3.8-flash-preview-AS','deepseek-v4.1-flash-1018','mydeepseek-v4.1-flash']){
    assert.equal((await M.metadata(name)).capacity.source,'fallback',name);
  }
});
test('longer public variants outrank truncated local aliases on a cold or warm catalog',async()=>{
  const M=fresh(),card=(id,context)=>({id,tool_call:false,modalities:{input:['text']},limit:{context}});
  const models={spark:card('gpt-5.3-codex-spark',128000),base:card('gpt-5.3-codex',400000),
    prism:card('gpt-4o-prism',64000),direct:card('gpt-4o',8000),other:card('gpt-5.3-codex-slate',32000)};
  let requests=0;
  const fetchImpl=async()=>{requests++;return response({openai:{models}});};
  for(const [name,card] of [['gpt-5.3-codex-spark',models.spark],['AS-gpt-5.3-codex-spark-大杯',models.spark],
    ['AS-gpt-4o-prism-大杯',models.prism],['AS-gpt-5.3-codex-slate-按次',models.other],['gpt-5.3-codex-slate',models.other]]){
    M.resetCache();requests=0;
    for(const waitForRemote of [true,false]){
      const info=await M.metadata(name,{fetchImpl,waitForRemote,entry:{id:name}});
      assert.equal(info.discovery.model,name);assert.equal(info.matchedModel,card.id,name);
      assert.equal(info.source,'public-catalog');assert.equal(info.capacity.value,card.limit.context);
      assert.deepEqual(info.capabilities,['text']);
    }
    assert.equal(requests,1);
  }
  assert.equal((await M.metadata('gpt-4o',{fetchImpl})).source,'local-catalog');
  M.resetCache();
  const task=M.warmPublicCatalog(fetchImpl);
  const pending=await M.metadata('AS-gpt-4o-prism-大杯',{fetchImpl});
  assert.equal(pending.catalogPending,true);await task;
  assert.equal((await M.metadata('AS-gpt-4o-prism-大杯',{fetchImpl})).matchedModel,'gpt-4o-prism');
});
test('non-chat routes cannot inherit a chat base, and spark cannot fall back to codex',async()=>{
  const M=fresh(),fetchImpl=async()=>response({openai:{models:{base:{id:'gpt-5.3-codex',tool_call:true,limit:{context:400000}},
    vision:{id:'gpt-4o',tool_call:true,modalities:{input:['text','image']},limit:{context:128000}}}}});
  await M.warmPublicCatalog(fetchImpl);
  for(const name of ['embedding/gpt-4o','【embedding】gpt-4o','rerank:gpt-4o','AS-tts-gpt-5.3-codex-按次']){
    assert.equal(M.lookup(name).maxContextTokens,0,name);
    assert.deepEqual(M.initialDiscovery(name,'').capabilities,['text']);
    const info=await M.metadata(name,{entry:{id:name,base_model:'gpt-4o'},fetchImpl});
    assert.equal(info.nonChat,true);assert.deepEqual(info.capabilities,[]);assert.equal(info.capacity.source,'fallback');
  }
  for(const name of ['gpt-5.3-codex-spark','AS-gpt-5.3-codex-spark-大杯']){
    assert.equal(M.lookup(name).maxContextTokens,0,name);
    assert.equal((await M.metadata(name,{fetchImpl})).known,false);
  }
});
test('equally ranked conflicting records use estimates until the provider supplies a real limit',async()=>{
  const M=fresh(),entry=context=>({models:{card:{id:'private-ambiguous',limit:{context}}}});
  await M.warmPublicCatalog(async()=>response({a:entry(4096),b:entry(32768),z:entry(4096)}));
  assert.equal((await M.metadata('private-ambiguous')).capacity.source,'fallback');
  const exact=await M.metadata('private-ambiguous',{entry:{context_length:16000}});
  assert.equal(exact.capacity.value,16000);assert.equal(exact.discovery.contextSource,'provider');
});
test('warm public catalog exact entry overrides broad builtin regex and survives stale refresh failure',async()=>{
  const M=fresh(),realNow=Date.now;let now=100000,calls=0,failNext=false;
  Date.now=()=>now;
  try{
    const dir={xai:{models:{g4:{id:'grok-4-fast-reasoning',modalities:{input:['text','image']},tool_call:true,limit:{context:2000000}}}},example:{models:{custom:{id:'custom-32k',modalities:{input:['text']},tool_call:true,limit:{context:32000}}}}};
    const fetchImpl=async()=>{calls++;if(failNext)throw new Error('offline');return response(dir);};
    await M.warmPublicCatalog(fetchImpl);
    assert.equal(calls,1);
    const exact=await M.metadata('grok-4-fast-reasoning',{fetchImpl});
    assert.equal(exact.source,'public-catalog');assert.equal(exact.capacity.value,2000000);
    // Advance past 24h TTL: non-blocking lookup serves stale valid cache while background refresh fails without clobbering it.
    now+=24*60*60*1000+1;failNext=true;
    const stale=await M.metadata('custom-32k',{fetchImpl});
    assert.equal(stale.source,'public-catalog');assert.equal(stale.capacity.value,32000);
    await M.warmPublicCatalog(fetchImpl);
    const afterFail=await M.metadata('custom-32k',{fetchImpl});
    assert.equal(afterFail.source,'public-catalog');assert.equal(afterFail.capacity.value,32000);
    const beforeCooldown=calls;
    await M.metadata('custom-32k',{fetchImpl});
    assert.equal(calls,beforeCooldown,'6h failure cooldown must hold while serving preserved cache');
  }finally{Date.now=realNow;}
});

test('unknown models never block chat or metadata on hanging overseas catalogs and warm quietly in background',async()=>{
  const M=fresh();let release,fetches=0;
  const hangingFetch=(_url,opts)=>{
    fetches++;
    return new Promise((resolve,reject)=>{
      opts?.signal?.addEventListener('abort',()=>reject(new Error('aborted')),{once:true});
      release=()=>resolve(response(directory));
    });
  };
  const started=Date.now();
  const cap=await M.resolveCapacity({model:'example-vision',maxContextTokens:0},{fetchImpl:hangingFetch});
  const meta=await M.metadata('example-vision',{fetchImpl:hangingFetch});
  assert.ok(Date.now()-started<200,'must return immediately without waiting for remote fetch');
  assert.deepEqual(cap,{value:128000,source:'fallback',recognized:false});
  assert.equal(meta.known,false);assert.equal(meta.warning,undefined);
  assert.equal(fetches,1,'concurrent background warms deduplicate');
  release();
  await M.warmPublicCatalog(hangingFetch);
  const warmed=await M.resolveCapacity({model:'example-vision',maxContextTokens:0},{fetchImpl:hangingFetch});
  assert.deepEqual(warmed,{value:32000,source:'metadata',recognized:true});
  assert.equal(fetches,1,'warm cache serves subsequent lookups with zero network');
});

test('public metadata matches full IDs, shares concurrent downloads and never sends user configuration',async()=>{
  const M=fresh(),requests=[];
  const fetchImpl=async(url,options)=>{requests.push({url,options});return response(directory);};
  const [image,audio,unknown]=await Promise.all([M.metadata('example-vision',{baseUrl:'https://private.example/v1',fetchImpl,waitForRemote:true}),M.metadata('example-audio',{fetchImpl,waitForRemote:true}),M.metadata('example-vision-suffix',{fetchImpl,waitForRemote:true})]);
  assert.equal(requests.length,1);assert.equal(requests[0].url,'https://models.dev/api.json');
  assert.deepEqual(Object.keys(requests[0].options),['signal']);
  assert.deepEqual(image,{known:true,capabilities:['text','image','tool_use'],maxContextTokens:32000,source:'public-catalog',matchedModel:'example-vision',capacity:{value:32000,source:'metadata',recognized:true}});
  assert.deepEqual(audio.capabilities,['text','audio']);assert.equal(audio.maxContextTokens,0);
  assert.deepEqual(unknown,{known:false,capabilities:['text'],maxContextTokens:0,source:'unknown',capacity:{value:128000,source:'fallback',recognized:false}});
  image.capabilities.length=0;assert.equal((await M.metadata('example-vision',{fetchImpl})).capabilities.length,3);
  assert.equal((await M.metadata('gemini-9.9-flash-按次',{baseUrl:'https://another.example/v1',fetchImpl})).known,false);
  assert.equal(requests.length,1);
});

test('public directory falls back to the second fixed endpoint',async()=>{
  const M=fresh(),urls=[];
  const result=await M.metadata('example-vision',{fetchImpl:async url=>{urls.push(url);return urls.length===1?{ok:false}:response(directory);},waitForRemote:true});
  assert.equal(result.known,true);assert.deepEqual(urls,['https://models.dev/api.json','https://models.opencode.ai/api.json']);
});

test('unavailable or invalid directories cache failures for 6 hours and only warn when remote wait is explicit',async()=>{
  const M=fresh();let calls=0;
  const fetchImpl=async()=>{calls++;return response([]);};
  const result=await M.metadata('unknown',{fetchImpl,waitForRemote:true});assert.equal(result.known,false);assert.match(result.warning,/无法读取/);
  await M.metadata('another-unknown',{fetchImpl,waitForRemote:true});assert.equal(calls,2);
});

test('successful metadata expires after 24 hours and failed requests cool down for 6 hours',async()=>{
  const M=fresh(),realNow=Date.now;let now=100000,calls=0,available=false;
  Date.now=()=>now;
  try{
    const fetchImpl=async()=>{calls++;if(!available)throw new Error('offline');return response(directory);};
    await M.metadata('example-vision',{fetchImpl,waitForRemote:true});assert.equal(calls,2);
    now+=60*1000;await M.metadata('example-vision',{fetchImpl,waitForRemote:true});assert.equal(calls,2,'must not retry after 1 minute');
    now+=6*60*60*1000-60*1000-1;await M.metadata('example-vision',{fetchImpl,waitForRemote:true});assert.equal(calls,2);
    now++;available=true;assert.equal((await M.metadata('example-vision',{fetchImpl,waitForRemote:true})).known,true);assert.equal(calls,3);
    now+=24*60*60*1000-1;await M.metadata('example-vision',{fetchImpl,waitForRemote:true});assert.equal(calls,3);
    now++;await M.metadata('example-vision',{fetchImpl,waitForRemote:true});assert.equal(calls,4);
  }finally{Date.now=realNow;}
});

test('capacity zero resolves public metadata when warmed while a manual value takes precedence without a download',async()=>{
  const M=fresh(),requests=[],fetchImpl=async url=>{requests.push(url);return response(directory);};
  assert.deepEqual(await M.resolveCapacity({model:'example-vision',maxContextTokens:64000},{fetchImpl}),{value:64000,source:'manual',recognized:false});
  assert.equal(requests.length,0);
  assert.deepEqual(await M.resolveCapacity({model:'example-vision',maxContextTokens:0},{fetchImpl,waitForRemote:true}),{value:32000,source:'metadata',recognized:true});
  assert.deepEqual(await M.resolveCapacity({model:'missing',maxContextTokens:0},{fetchImpl}),{value:128000,source:'fallback',recognized:false});
  assert.deepEqual(await M.resolveCapacity({model:'example-audio',maxContextTokens:0},{fetchImpl}),{value:128000,source:'fallback',recognized:false});
  assert.equal(requests.length,1);
  assert.deepEqual((await M.metadata('example-vision',{maxContextTokens:70000,fetchImpl})).capacity,{value:70000,source:'manual',recognized:false});
});

test('verified relay capabilities do not claim an unknown context limit or hide an exact public match',async()=>{
  const M=fresh(),name='gemini-9.9-hydrogen-按次',fetchImpl=async()=>response({relay:{models:{exact:{id:name,modalities:{input:['audio']},limit:{context:64000}}}}});
  const result=await M.metadata(name,{baseUrl:'https://choupi.tech/v1',fetchImpl,waitForRemote:true});
  assert.deepEqual(result.capabilities,['text','audio']);
  assert.deepEqual(result.capacity,{value:64000,source:'metadata',recognized:true});
  const unknown=await M.metadata('gemini-9.9-flash-按次',{baseUrl:'https://choupi.tech/v1',fetchImpl});
  assert.equal(unknown.known,false);assert.deepEqual(unknown.capacity,{value:128000,source:'fallback',recognized:false});
});

test('relay presets only supply capabilities and keep verified directory limits offline for the original endpoint',async()=>{
  const M=fresh(),name='gemini-9.9-hydrogen-按次',baseUrl='https://choupi.tech/v1';
  const cached=await M.metadata(name,{baseUrl,entry:{id:name},waitForRemote:true,fetchImpl:async()=>response({google:{models:{card:{id:'gemini-9.9-hydrogen',limit:{context:65536,output:8192}}}}})});
  assert.equal(cached.discovery.contextSource,'public-catalog');
  M.resetCache();
  const offline={baseUrl,discovery:cached.discovery,fetchImpl:async()=>{throw Error('offline');}};
  const after=await M.metadata(name,offline);
  assert.equal(after.capacity.value,65536);assert.equal(after.capacity.maxOutputTokens,8192);
  assert.equal(after.discovery.contextSource,'public-catalog');
  assert.equal((await M.metadata(name,{...offline,baseUrl:'https://elsewhere.invalid/v1'})).capacity.source,'fallback');
});
test('capacity and capabilities share flexible matching and prefer original vendor records over relay duplicates',async()=>{
  const M=fresh(),entry=(id,context,input=['text','image','audio'],tool_call=true)=>({id,limit:{context},modalities:{input},tool_call});
  const models={flash:entry('gemini-3.5-flash',1048576),lite:entry('gemini-3.5-flash-lite',1048576,['text','image'],false),other:entry('gemini-3.8-flash',1048576),hydrogen:entry('gemini-4-hydrogen',1048576)};
  const fetchImpl=async()=>response({aaa:{models:{flash:entry('gemini-3.5-flash',200000)}},google:{models},zzz:{models:{flash:entry('gemini-3.5-flash',1000000)}}});
  await M.warmPublicCatalog(fetchImpl);
  for(const [name,matched] of [['gemini-3.5-flash-按次','gemini-3.5-flash'],['XXX Gemini 3.5 Flash','gemini-3.5-flash'],['GEMINI_3.5_FLASH_LITE-按次','gemini-3.5-flash-lite'],['Gemini 3.5 Flash (Lite)','gemini-3.5-flash-lite'],['XXX Gemini 3.5 Flash（Lite）-按次','gemini-3.5-flash-lite'],['gemini-3.8-flash-按次','gemini-3.8-flash'],['gemini-4-hydrogen-按次','gemini-4-hydrogen']]){
    const result=await M.metadata(name,{baseUrl:'https://choupi.tech/v1',fetchImpl});
    assert.equal(result.matchedModel,matched);assert.equal(result.capacity.value,1048576);assert.equal(result.capacity.recognized,true);
    if(matched.endsWith('lite'))assert.deepEqual(result.capabilities,['text','image']);
    if(matched.endsWith('hydrogen'))assert.deepEqual(result.capabilities,['text','image','tool_use']);
  }
  const abbreviated=await M.metadata('xxx Gemini3.5',{fetchImpl});
  assert.equal(abbreviated.known,false);assert.equal(abbreviated.needsChoice,true);assert.deepEqual(abbreviated.candidates,['gemini-3.5-flash','gemini-3.5-flash-lite']);assert.equal(abbreviated.capacity.recognized,false);
  const pro=await M.metadata('gemini-9.9-pro',{fetchImpl});assert.equal(pro.known,false);assert.equal(pro.matchedModel,undefined);
  const unknownLite=await M.metadata('gemini-9.9-flash-lite',{fetchImpl});assert.equal(unknownLite.known,false);assert.equal(unknownLite.matchedModel,undefined);
  for(const name of ['gemini-3.5-flash.preview','Gemini 3.5 Flash (Preview)','XXX Gemini 3.8 Flash（Lite）-按次']){
    const result=await M.metadata(name,{fetchImpl});
    if(name.includes('Preview')||name.includes('.preview')){assert.equal(result.known,false,name);assert.equal(result.matchedModel,undefined,name);assert.equal(result.capacity.recognized,false,name);}
  }
});
