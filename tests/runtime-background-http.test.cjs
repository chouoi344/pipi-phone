// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{setTimeout:wait}=require('node:timers/promises');
const {performance}=require('node:perf_hooks');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Models=require('../lib/engine/models.cjs'),Data=require('../lib/engine/schedule-data.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
async function until(check,label){const deadline=performance.now()+30000;for(;;){if(await check())return;if(performance.now()>=deadline)throw Error('isolated HTTP timeout: '+label);await wait(10);}}

test('two real background HTTP requests do not consume any of the eight private-chat slots',{timeout:120000},async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  let background=deferred();const foreground=deferred(),requests=[];let backgroundActive=0,foregroundActive=0,backgroundPeak=0,foregroundPeak=0,runtime,appClosed=false;
  const createRuntime=Runtime.create;t.mock.method(Runtime,'create',options=>{runtime=createRuntime(options);return runtime;});
  const provider=http.createServer(async(req,res)=>{
    try{
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));
      const serialized=JSON.stringify(body.messages),front=serialized.match(/foreground-run-(\d+)/),prompt=body.messages[0].content;
      const kind=front?'chat':prompt.includes('独立生活档案')?'profile':prompt.includes('长期记忆提炼器')?'memory':'moment';requests.push({kind,front:front?.[1]});
      if(front){foregroundActive++;foregroundPeak=Math.max(foregroundPeak,foregroundActive);await foreground.promise;foregroundActive--;}
      else{backgroundActive++;backgroundPeak=Math.max(backgroundPeak,backgroundActive);await background.promise;backgroundActive--;}
      const content=front?'foreground reply '+front[1]:kind==='profile'?JSON.stringify(Object.fromEntries(Data.PROFILE_FIELDS.map(key=>[key,'Synthetic '+key]))):kind==='memory'?'{"memories":["喜欢喝茶"],"profileUpdates":[]}':'今天读了一本书。';
      res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:8}}));
    }catch(error){if(!res.destroyed){res.writeHead(500,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:error.message}}));}}
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
  const source='http://127.0.0.1:'+provider.address().port+'/v1',initial=S.initial();
  for(const mod of R.modules)if(mod.settings.some(field=>field.key==='enabled'))R.apply(initial,mod.id,{enabled:false});
  R.apply(initial,'memory',{enabled:true,autoExtract:false,useEmbedding:false,enableDecay:false});
  for(let i=0;i<12;i++)S.apply(initial,'role.save',{name:'HTTP synthetic '+i,prompt:'Synthetic isolated role '+i,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  const ids=initial.roles.map(role=>role.id),memoryId=ids[10],momentId=ids[11];
  S.message(initial,S.role(initial,memoryId),'user','I prefer tea','text',{status:'sent'});S.message(initial,S.role(initial,memoryId),'assistant','Remembered.','text',{status:'sent'});
  Models.save(initial,{...initial.settings.ai,sources:[...initial.settings.ai.sources,{id:'fixture',name:'Loopback synthetic',baseUrl:source,key:'SYNTHETIC_ONLY',builtin:false}],models:[{id:'fixture',sourceId:'fixture',model:'fixture',kind:'chat',capabilities:['text'],timeoutSeconds:60,maxContextTokens:128000}],assign:{...initial.settings.ai.assign,chat:'fixture',background:''}});
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-e3-background-http-'));
  const app=require('../server.cjs').createApp({dataDir:directory,host:'127.0.0.1',port:0,maxConcurrentChats:8,initialState:()=>initial});
  t.after(async()=>{background.resolve();foreground.resolve();if(!appClosed)await app.close();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  await app.listen();const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function request(route,body){
    const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const value=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;return {status:response.status,body:value};
  }
  assert.equal((await request('/api/setup',{password:'Isolated-pool-2026!',displayName:'Synthetic pool'})).status,200);
  const profiles=ids.slice(0,2).map(roleId=>request('/api/engine/schedule',{roleId,action:'generateProfile'}));
  await until(()=>backgroundActive===2,'two held background profile requests');
  profiles.push(request('/api/engine/schedule',{roleId:ids[0],action:'generateProfile'}));
  const extracted=[request('/api/engine/memory/extract',{roleId:memoryId}),request('/api/engine/memory/extract',{roleId:memoryId})];
  assert.equal((await request('/api/moments/generate',{roleId:momentId})).status,200);
  const fronts=await Promise.all(ids.slice(2,10).map((roleId,i)=>request('/api/chat',{roleId,text:'foreground-run-'+i,requestId:randomUUID()})));
  assert(fronts.every(result=>result.status===200),JSON.stringify(fronts.filter(result=>result.status!==200)));
  await until(()=>foregroundActive===8,'eight upstream chats while two background requests remain held');
  assert.equal(backgroundActive,2);assert.equal(backgroundPeak,2);assert.equal(foregroundPeak,8);assert.equal(requests.filter(row=>row.kind!=='chat').length,2);
  foreground.resolve();
  let state;
  await until(async()=>{state=(await request('/api/state')).body;return ids.slice(2,10).every(id=>state.messages.some(message=>message.roleId===id&&message.sender==='assistant'));},'all eight chats delivered before background release');
  for(let i=0;i<8;i++)assert.equal(state.messages.find(message=>message.roleId===ids[i+2]&&message.sender==='assistant').content,'foreground reply '+i);
  assert.equal(backgroundActive,2);
  background.resolve();const savedProfiles=await Promise.all(profiles),savedMemory=await Promise.all(extracted);
  assert(savedProfiles.every(result=>result.status===200));assert(savedMemory.every(result=>result.status===200));
  assert.equal(requests.filter(row=>row.kind==='profile').length,2);assert.deepEqual(savedProfiles[0].body.result,savedProfiles[2].body.result);
  assert.equal(requests.filter(row=>row.kind==='memory').length,1);assert.equal(savedMemory[0].body.added.length,1,JSON.stringify(savedMemory));assert.equal(savedMemory[0].body.added[0].id,savedMemory[1].body.added[0].id);
  await until(async()=>{state=(await request('/api/state')).body;return state.moments.some(post=>post.authorId===momentId);},'queued manual moment publishes');
  assert.equal(state.moments.filter(post=>post.authorId===momentId).length,1);assert.equal(requests.filter(row=>row.kind==='moment').length,1);assert.equal(backgroundPeak,2);
  const result={backgroundPeak,foregroundPeak,foregroundDeliveredWhileTwoBackgroundHeld:8,profileRequests:2,duplicateProfileSharedResult:true,memoryRequests:1,duplicateExtractionSharedResult:true,momentRequests:1,completedFlowModelRequests:requests.length};
  background=deferred();const validationHolds=ids.slice(0,2).map(roleId=>request('/api/engine/schedule',{roleId,action:'generateProfile'}));
  await until(()=>backgroundActive===2,'two active requests before queued-role changes');
  const deleted=request('/api/engine/memory/extract',{roleId:memoryId}),blocked=request('/api/engine/schedule',{roleId:momentId,action:'generateProfile'});
  await until(()=>runtime.backgroundQueued===2,'manual extraction and profile wait before role changes');
  assert.equal((await request('/api/action',{type:'role.delete',payload:{id:memoryId}})).status,200);
  assert.equal((await request('/api/action',{type:'role.save',payload:{id:momentId,permissions:{blocked:true}}})).status,200);
  background.resolve();const invalid=await Promise.all([deleted,blocked]);await Promise.all(validationHolds);
  assert.equal(invalid[0].status,404);assert.equal(invalid[0].body.code,'NOT_FOUND');assert.equal(invalid[1].status,403);assert.equal(invalid[1].body.code,'CONTACT_BLOCKED');
  assert.equal(requests.length,14,'deleted or blocked queued work must not call the model');
  result.deletedQueuedStatus=invalid[0].status;result.blockedQueuedStatus=invalid[1].status;result.invalidQueuedUpstreamRequests=0;
  background=deferred();const stopping=ids.slice(0,2).map(roleId=>request('/api/engine/schedule',{roleId,action:'generateProfile'}));
  await until(()=>backgroundActive===2,'two active background requests before shutdown');
  const waiting=request('/api/engine/schedule',{roleId:ids[9],action:'generateProfile'});await until(()=>runtime.backgroundQueued===1,'one queued HTTP request before shutdown');
  const closing=app.close().then(()=>{appClosed=true;});const stopped=await waiting;
  assert.equal(stopped.status,503);assert.equal(stopped.body.code,'BACKGROUND_STOPPED');
  await Promise.all(stopping);background.resolve();await closing;
  assert.equal(requests.filter(row=>row.kind==='profile').length,6,'queued request must never reach upstream');
  result.shutdownQueuedStatus=stopped.status;result.shutdownQueuedCode=stopped.body.code;result.shutdownActiveRequests=2;result.shutdownQueuedUpstreamRequests=0;
  result.totalModelRequests=requests.length;
  fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(result,null,2));t.diagnostic(JSON.stringify(result));
});
