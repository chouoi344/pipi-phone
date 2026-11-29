// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createDemo,PASSWORD}=require('../scripts/demo.cjs');
const fs=require('node:fs'),path=require('node:path');
test('demo samples exercise saved voice transcription and native-style quote snapshots through real APIs',async t=>{
  const demo=await createDemo({appPort:0,providerPort:0});t.after(()=>demo.close());
  const control=async(route,body,origin=demo.controlUrl)=>{const response=await fetch(demo.controlUrl+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,body:await response.json()};};
  const before=(await demo.request('/api/state')).body;
  const deltas=[],client=require('../public/state-sync.js').create({paged:true,request:async(route,{headers})=>{
    const response=await demo.request(route,undefined,headers);assert.equal(response.status,200,JSON.stringify(response.body));
    if(route.startsWith('/api/sync?cursor='))deltas.push(response.body);return response.body;
  }});
  await client.refresh();await client.paging.enter(before.roles[0].id);
  const login=await fetch(demo.appUrl+'/api/login',{method:'POST',headers:{Origin:demo.appUrl,'Content-Type':'application/json'},body:JSON.stringify({password:PASSWORD})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];let frames='';
  const feed=await new Promise((resolve,reject)=>{const request=require('node:http').get(demo.appUrl+'/api/events',{headers:{Cookie:cookie}},response=>{assert.equal(response.statusCode,200);response.on('data',chunk=>{frames+=chunk;});resolve(request);});request.on('error',reject);});t.after(()=>feed.destroy());
  assert.equal((await control('/demo/samples',undefined,'http://elsewhere.invalid')).status,403);
  let result=await control('/demo/samples');assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.alreadyPrepared,false);
  const prepared=(await demo.request('/api/state')).body;
  const announced='data: '+JSON.stringify({revision:prepared.revision});for(let attempt=0;attempt<100&&!frames.includes(announced);attempt++)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(frames.includes(announced),'the open SSE receives the actual committed sample revision');feed.destroy();
  const visible=await client.refresh();assert.deepEqual(visible.state.messages.filter(message=>message.id.startsWith('demo046-')),prepared.messages.filter(message=>message.id.startsWith('demo046-')));
  assert.ok(deltas.some(delta=>delta.mode==='delta'&&delta.changes?.upsertMessages?.filter(message=>message.id.startsWith('demo046-')).length===9),'an already-open paged client receives all nine messages as a real delta');
  assert.deepEqual(prepared.messages.slice(0,before.messages.length),before.messages);
  assert.equal(prepared.messages.length,before.messages.length+9);
  assert.equal(demo.provider.requests.length,0,'preparing samples must not pretend to generate model output');
  assert.equal((await control('/demo/samples')).body.alreadyPrepared,true);
  assert.equal((await demo.request('/api/state')).body.messages.length,prepared.messages.length);
  const sample=id=>prepared.messages.find(m=>m.id==='demo046-'+id);
  const audio=sample('voice-fresh').meta.audio;assert.match(audio,/^\/api\/media\/[a-f0-9]{64}\.mp3$/);
  assert.equal((await fetch(demo.appUrl+audio)).status,401,'sample audio still uses the ordinary authenticated media route');
  const media=await fetch(demo.appUrl+audio,{headers:{Cookie:cookie}});assert.equal(media.status,200);assert.equal(media.headers.get('content-type'),'audio/mpeg');
  assert.deepEqual(Buffer.from(await media.arrayBuffer()),fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/tone.mp3')));
  assert.equal(sample('voice-fresh').meta.transcript,undefined);
  assert.equal(sample('voice-cached').meta.transcriptSource,'demo');
  assert.equal(sample('reply-demo046-photo').meta.quote.image,sample('photo').content);
  assert.equal(sample('reply-demo046-link').meta.quote.senderName,prepared.profile.name);
  await control('/demo/mode',{mode:'http'});
  result=await demo.request('/api/voice/transcribe',{messageId:'demo046-voice-fresh'});assert.equal(result.status,502);
  assert.equal((await demo.request('/api/state')).body.messages.find(m=>m.id==='demo046-voice-fresh').meta.transcript,undefined);
  await control('/demo/mode',{mode:'success'});
  result=await demo.request('/api/voice/transcribe',{messageId:'demo046-voice-fresh'});assert.equal(result.status,200,JSON.stringify(result.body));
  const saved=(await demo.request('/api/state')).body.messages.find(m=>m.id==='demo046-voice-fresh');
  assert.equal(saved.meta.transcriptSource,'demo');assert.match(saved.meta.transcript,/固定文字/);
  assert.equal(demo.provider.requests.at(-1).multipart,true);
});

test('sample preparation waits for a real runtime tick and preserves concurrent changes without restoring a snapshot',async t=>{
  const R=require('../lib/engine/registry.cjs');let started,release,preparing,holding=true;
  const entered=new Promise(resolve=>started=resolve),held=new Promise(resolve=>release=resolve);
  t.mock.method(R,'runJobs',async()=>{if(holding){started();await held;}});
  const demo=await createDemo({appPort:0,providerPort:0});t.after(async()=>{holding=false;release();await preparing?.catch(()=>{});await demo.close();});
  await Promise.race([entered,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error('Real one-second runtime tick did not enter')),5000);timer.unref();})]);
  const backup=(await demo.request('/api/backup')).body;
  const control=async()=>{const response=await fetch(demo.controlUrl+'/demo/samples',{method:'POST',headers:{Origin:demo.controlUrl}});return {status:response.status,body:await response.json()};};
  preparing=Promise.all([control(),control()]);
  const busy=await demo.request('/api/restore',{backup,confirm:true});assert.equal(busy.status,409,JSON.stringify(busy.body));assert.equal(busy.body.code,'BUSY');
  const saved=await demo.request('/api/action',{type:'profile.save',payload:{name:'样本准备期间的新名字'}});assert.equal(saved.status,200,JSON.stringify(saved.body));
  const before=(await demo.request('/api/state')).body;
  assert.equal((await demo.request('/api/engine/modules',{id:'waiting',values:{mode:'timer',idleSeconds:0}})).status,200);
  assert.equal((await demo.request('/api/engine/modules',{id:'segments',values:{enabled:false}})).status,200);
  const sent=await demo.request('/api/chat',{roleId:before.roles[1].id,text:'样本准备期间的新消息',requestId:require('node:crypto').randomUUID()});assert.equal(sent.status,200,JSON.stringify(sent.body));const addedId=sent.body.messageId;
  await new Promise(resolve=>setTimeout(resolve,150));assert.equal((await demo.request('/api/state')).body.messages.some(message=>message.id.startsWith('demo046-')),false,'sample preparation does not bypass the active background gate');holding=false;release();const prepared=await preparing;t.diagnostic(JSON.stringify({productionRestore:busy,preparation:prepared}));
  for(const result of prepared)assert.equal(result.status,200,JSON.stringify(result.body));assert.deepEqual(prepared.map(result=>result.body.alreadyPrepared).sort(),[false,true]);
  const state=(await demo.request('/api/state')).body;assert.equal(state.profile.name,'样本准备期间的新名字');assert.equal(state.messages.filter(message=>message.id.startsWith('demo046-')).length,9);assert.equal(state.messages.find(message=>message.id===addedId)?.content,'样本准备期间的新消息');
});

test('ordinary app construction never receives or exposes the local demo writer',async()=>{
  const os=require('node:os'),directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-demo-option-'));let received=false;
  const app=require('../scripts/sample-data.cjs').createApp({dataDir:directory,mediaTimers:false,onDemoSamplesReady:()=>{received=true;}});
  try{assert.equal(received,false);assert.equal(app.prepareDemoSamples,undefined);assert.equal(app.onDemoSamplesReady,undefined);}
  finally{await app.close();assert.equal(path.dirname(directory),os.tmpdir());fs.rmSync(directory,{recursive:true,force:true});}
});
