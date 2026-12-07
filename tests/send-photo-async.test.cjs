// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),M=require('../lib/engine/models.cjs'),Runtime=require('../lib/engine/runtime.cjs'),E=require('../lib/engine/execution.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
async function until(check,label){const end=Date.now()+6000;while(Date.now()<end){if(check())return;await delay(5);}throw Error('Timed out: '+label);}
async function fixture(t,{count=1,partial=false,segmentsEnabled=false,content='这段话会先到。',waitText='我去拍一张。',reminder=false,followUp=false}={}){
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';let state=S.initial(),runtime,chatCalls=0,imageCalls=0;const pending=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(req.url==='/v1/images/generations'){
      imageCalls++;const finish=failed=>{if(res.destroyed)return;res.setHeader('Content-Type','application/json');if(failed){res.statusCode=400;res.end('{"error":{"message":"isolated image failure"}}');}else res.end(JSON.stringify({data:[{b64_json:png}]}));};
      if(partial&&imageCalls===1)finish(false);else pending.push(finish);return;
    }
    assert.equal(req.url,'/v1/chat/completions');chatCalls++;if(followUp&&chatCalls>1){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'这句先回复。'}}]}));return;}assert.equal(chatCalls,1,'A pending photo must not trigger an extra LLM request');
    assert(body.tools.some(tool=>tool.function.name==='send_photo'));assert(!body.tools.some(tool=>['send_selfie','generate_image','send_image'].includes(tool.function.name)));
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content,tool_calls:[{id:'async-photo',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'本机合成的小方块',waitText,count})}}]}}],usage:{prompt_tokens:10,completion_tokens:10}}));
  });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-send-photo-async-'));
  R.ensure(state);for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))state.settings.modules[module.id]={...R.values(state,module.id),enabled:false};
  state.settings.modules.actions={...R.values(state,'actions'),enabled:true};state.settings.modules.waiting={...R.values(state,'waiting'),enabled:false};state.settings.modules.segments={...R.values(state,'segments'),enabled:segmentsEnabled,minSeconds:0,maxSeconds:0};
  S.apply(state,'role.save',{name:'异步照片隔离角色',voiceMode:'off'});const roleId=state.roles[0].id,baseUrl='http://127.0.0.1:'+server.address().port+'/v1',ai=M.sanitize(state.settings.ai);
  const model=(id,kind)=>({id,sourceId:'fixture',model:id,kind,capabilities:kind==='chat'?['text','tool_use']:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}});
  M.save(state,{sources:[...ai.sources,{id:'fixture',name:'Loopback fixture',baseUrl,key:'NOT_A_REAL_KEY',builtin:false}],models:[model('chat','chat'),model('image','image')],assign:{...ai.assign,chat:'chat',image:'image'}});
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  const start=()=>runtime=Runtime.create({getState,mutate,dataDir});start();
  t.after(async()=>{await runtime.close();for(const finish of pending)finish(false);server.closeAllConnections();await new Promise(resolve=>server.close(resolve));require('../lib/engine/memory-store.cjs').close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  if(reminder){
    const job=mutate(s=>{
      const job=require('../lib/engine/scheduler.cjs').add(s,roleId,{note:'提醒我做记录',userRequested:true,schedule:{type:'once',at:Date.now()+60000}});
      job.status='running';return job;
    }).value;
    runtime.initiate(roleId,{instruction:job.note,jobId:job.id});
  }else{
    const message=mutate(s=>S.message(s,S.role(s,roleId),'user','拍给我看','text',{status:'pending'})).value;runtime.enqueue(roleId,message.id);
  }
  await until(()=>pending.length,'held image request');
  if(!reminder)await until(()=>!runtime.isBusy(roleId),'text round finishes independently');
  return {roleId,getState,mutate,pending,get runtime(){return runtime;},get chatCalls(){return chatCalls;},get imageCalls(){return imageCalls;},get photoBusy(){return Object.values(E.data(state).runs).some(run=>run.photoJobs?.some(job=>job.status==='pending'));},get replies(){return state.messages.filter(m=>m.roleId===roleId&&m.sender==='assistant');},async restart(snapshot){await runtime.close();state=snapshot;E.recover(state);E.validateRestore(state);start();}};
}

test('held real HTTP photo lets current text and wait arrive before the image, with only one LLM round',async t=>{
  const f=await fixture(t);assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.runtime.isBusy(f.roleId),false);
  assert.deepEqual(f.replies.filter(m=>m.type==='text').map(m=>m.content),['这段话会先到。','我去拍一张。']);assert.equal(f.replies.filter(m=>m.type==='image').length,0);
  f.pending[0](false);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'photo completes');assert.equal(f.chatCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,1);assert.equal(f.replies.at(-1).type,'image');
});

test('held photo failure produces one actual failure message and no extra model round or fake image',async t=>{
  const f=await fixture(t);f.pending[0](true);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'photo fails');assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,0);assert.equal(f.replies.at(-1).content,'刚才没拍成，改天我再补给你。');
});

test('定时提醒只发送拍照等待和失败气泡时，不记为实质交付',async t=>{
  const f=await fixture(t,{reminder:true,content:''});
  f.pending[0](true);
  await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'failed photo reminder settles');
  const state=f.getState(),run=Object.values(E.data(state).runs)[0];
  assert.deepEqual(f.replies.map(m=>m.content),['我去拍一张。','刚才没拍成，改天我再补给你。']);
  assert.equal(run.delivered,0);assert.equal(run.deliveryDelivered||0,0);
  assert.equal(run.status,'failed');assert.equal(state.engine.jobs[0].status,'failed');
  assert.equal(state.roles[0].unread,2);
});

test('multi-photo partial failure keeps the first completed image and reports the remaining failure without retrying',async t=>{
  const f=await fixture(t,{count:2,partial:true});assert.equal(f.imageCalls,2);assert.equal(f.replies.filter(m=>m.type==='image').length,1);
  f.pending[0](true);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'partial photo fails');assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,2);assert.equal(f.replies.filter(m=>m.type==='image').length,1);assert.equal(f.replies.at(-1).content,'还有照片没拍成，先把拍好的给你。');
});

test('cancellation of a held photo prevents any late image or failure-message delivery',async t=>{
  const f=await fixture(t);f.runtime.cancel(f.roleId);f.pending[0](false);await until(()=>f.runtime.active===0,'cancelled photo settles');assert.equal(f.chatCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,0);assert(!f.replies.some(m=>/没拍成/.test(m.content)));
});

test('crash checkpoint marks a pending photo interrupted and its action unknown; restart never generates or delivers it automatically',async t=>{
  const f=await fixture(t),snapshot=f.getState();assert(Object.values(snapshot.engine.data.execution.runs).some(run=>run.photoJobs?.some(job=>job.status==='pending')));
  await f.restart(snapshot);f.pending[0](false);await delay(30);const runs=Object.values(f.getState().engine.data.execution.runs);
  assert(runs.some(run=>run.photoJobs?.some(job=>job.status==='interrupted')));assert(f.getState().engine.data.execution.actions.some(action=>action.name==='send_photo'&&action.status==='unknown'));
  assert.equal(f.chatCalls,1);assert.equal(f.imageCalls,1);assert.equal(f.replies.filter(m=>m.type==='image').length,0);assert.equal(f.runtime.isBusy(f.roleId),false);
});

test('multi-sentence photo waitText splits into separate bubbles before the image when segments are enabled',async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'',waitText:'要求还挺多。等着。'});
  assert.deepEqual(f.replies.filter(m=>m.type==='text').map(m=>m.content),['要求还挺多。','等着。']);
  assert.equal(f.replies.filter(m=>m.type==='image').length,0);
  f.pending[0](false);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'segmented photo completes');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'image':m.content),['要求还挺多。','等着。','image']);
});

test('split step text matching multi-sentence photo waitText is not duplicated',async t=>{
  const f=await fixture(t,{segmentsEnabled:true,content:'要求还挺多。等着。',waitText:'要求还挺多。等着。'});
  assert.deepEqual(f.replies.filter(m=>m.type==='text').map(m=>m.content),['要求还挺多。','等着。']);
  f.pending[0](false);await until(()=>!f.photoBusy&&!f.runtime.isBusy(f.roleId),'deduped segmented photo completes');
  assert.deepEqual(f.replies.map(m=>m.type==='image'?'image':m.content),['要求还挺多。','等着。','image']);
});

test('拍照期间新消息先收到文字，照片最后到且只到一次',async t=>{
  const f=await fixture(t,{followUp:true});
  const msg=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','先回我这句话','text',{status:'pending'})).value;
  f.runtime.enqueue(f.roleId,msg.id);
  await until(()=>f.replies.some(m=>m.content==='这句先回复。'),'new text before photo');
  assert.equal(f.replies.filter(m=>m.type==='image').length,0);
  assert.equal(f.imageCalls,1);
  f.pending[0](false);
  await until(()=>f.replies.some(m=>m.type==='image'),'single late photo');
  assert.equal(f.replies.at(-1).type,'image');
  assert.equal(f.replies.filter(m=>m.type==='image').length,1);
});

test('两次重启后重试旧目标，未知照片不会重新生成',async t=>{
  const f=await fixture(t,{followUp:true}),first=f.getState();
  await f.restart(first);
  await f.restart(f.getState());
  const target=Object.values(E.data(f.getState()).runs)[0].targetId;
  f.mutate(s=>{const m=s.messages.find(m=>m.id===target);m.status='pending';});
  f.runtime.enqueue(f.roleId,target);
  await until(()=>!f.runtime.isBusy(f.roleId),'recovered reply');
  assert.equal(f.imageCalls,1);
  assert.equal(f.replies.filter(m=>m.type==='image').length,0);
});
