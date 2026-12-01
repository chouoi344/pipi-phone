// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {probeStation}=require('../lib/engine/station-probe.cjs');
const sources=['pipi','pipi-voice','pipi-image','pipi-auxiliary'].map(id=>({id,baseUrl:'https://station.invalid/v1',key:'fixture-'+id,template:'pipi'}));
const models={pipi:'gemini-3.8-flash-按次','pipi-voice':'breeze-tts-2','pipi-image':'gpt-image-2.5-sunburst','pipi-auxiliary':'Qwen/Qwen3-VL-Embedding-8B'};

test('station probes all groups concurrently through free read-only model lists',async()=>{
  const calls=[],releases=[];
  const pending=probeStation(sources,{request:(config,path,options)=>{
    calls.push({config,path,options});return new Promise(resolve=>releases.push(()=>resolve({data:[{id:models[config.id]}]})));
  }});
  assert.equal(calls.length,4);
  for(const call of calls){assert.equal(call.path,'/models');assert.equal(call.options.method,'GET');assert.equal(call.options.timeoutSeconds,6);assert.equal(call.options.body,undefined);assert.equal(call.options.signal.aborted,false);}
  releases.forEach(resolve=>resolve());
  const result=await pending;assert.deepEqual(result.map(item=>item.status),['ok','ok','ok','ok']);assert.doesNotMatch(JSON.stringify(result),/fixture-/);
});

test('station rejects invalid, forbidden and wrong-group keys without exposing upstream secrets',async()=>{
  const result=await probeStation(sources,{request:async config=>{
    if(config.id==='pipi')throw Object.assign(new Error(config.key),{upstreamStatus:401});
    if(config.id==='pipi-voice')throw Object.assign(new Error(config.key),{upstreamStatus:403});
    return {data:[{id:'gemini-chat'}]};
  }});
  assert.deepEqual(result.map(item=>item.status),['error','error','error','error']);
  assert.deepEqual(result.map(item=>item.code),['INVALID_KEY','GROUP_FORBIDDEN','WRONG_GROUP','WRONG_GROUP']);
  assert.match(result[1].message,/语音模型/);assert.doesNotMatch(JSON.stringify(result),/fixture-/);
});

test('station reports temporary upstream failures and one total timeout as warnings',async()=>{
  let timedOutSignal;
  const result=await probeStation(sources,{timeoutMs:20,request:async(config,_path,options)=>{
    if(config.id==='pipi'){timedOutSignal=options.signal;return new Promise(()=>{});}
    if(config.id==='pipi-voice')throw Object.assign(new Error(config.key),{upstreamStatus:503});
    if(config.id==='pipi-image')throw new TypeError(config.key);
    return {unexpected:'shape'};
  }});
  assert.equal(timedOutSignal.aborted,true);assert.ok(result.every(item=>item.status==='warning'));assert.doesNotMatch(JSON.stringify(result),/fixture-/);
});

test('station accepts every auxiliary model family and image model alias',async()=>{
  for(const model of ['mimo-v2.5-asr','qwen3.8-omni-flash','jev-latest','Qwen3-VL-Embedding','Qwen/Qwen3-VL-Embedding-8B']){
    const [result]=await probeStation([sources[3]],{request:async()=>({data:[{id:model}]})});assert.equal(result.status,'ok',model);
  }
  const [image]=await probeStation([sources[2]],{request:async()=>({data:[{id:'chatgpt-image-latest'}]})});assert.equal(image.status,'ok');
});
