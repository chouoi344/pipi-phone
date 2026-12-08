// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),M=require('../lib/engine/models.cjs'),Runtime=require('../lib/engine/runtime.cjs'),E=require('../lib/engine/execution.cjs'),AI=require('../lib/providers.cjs'),MemoryStore=require('../lib/engine/memory-store.cjs');

const PNG_B64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
const PNG_BYTES=Buffer.from(PNG_B64,'base64');

async function until(check,label,timeoutMs=6000){
  const end=Date.now()+timeoutMs;
  while(Date.now()<end){if(check())return;await delay(10);}
  throw new Error('Timed out: '+label);
}

test('detached send_photo with memory enabled defers memory-extract until photo finishes and delivers cleanly',async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  let state=S.initial(),chatCalls=0,extractCalls=0,imageCalls=0;
  const pendingImages=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw||'{}');
    if(req.url==='/v1/images/generations'){
      imageCalls++;
      pendingImages.push(()=>{
        if(res.destroyed||res.writableEnded)return;
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(JSON.stringify({data:[{b64_json:PNG_B64}]}));
      });
      return;
    }
    assert.equal(req.url,'/v1/chat/completions');
    const isExtract=Array.isArray(body.messages)&&typeof body.messages[0]?.content==='string'&&body.messages[0].content.includes('LivingMemory');
    if(isExtract){
      extractCalls++;
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({memories:[],profileUpdates:[{section:'basic',field:'职业',op:'set',value:'工程师'}]})}}]}));
      return;
    }
    chatCalls++;
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'',tool_calls:[{id:'photo-mem-1',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'selfie',description:'在咖啡店微笑自拍',waitText:'等我拍一下。'})}}]}}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-021-photo-mem-'));
  let runtime;
  t.after(async()=>{await runtime?.close();for(const fn of pendingImages)fn();server.closeAllConnections();await new Promise(r=>server.close(r));MemoryStore.close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  R.ensure(state);
  for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))state.settings.modules[mod.id]={...R.values(state,mod.id),enabled:false};
  state.settings.modules.actions={...R.values(state,'actions'),enabled:true};
  state.settings.modules.selfie={...R.values(state,'selfie'),enabled:true};
  state.settings.modules.memory={...R.values(state,'memory'),enabled:true,autoExtract:true,extractEveryRounds:1};
  state.settings.modules.waiting={...R.values(state,'waiting'),enabled:false};
  state.settings.modules.segments={...R.values(state,'segments'),enabled:false};
  S.apply(state,'role.save',{name:'自拍记忆角色',voiceMode:'off'});
  const roleId=state.roles[0].id;
  // Seed prior chat + memory card + profile field so memoryRead stamp is non-null.
  S.message(state,S.role(state,roleId),'user','我平时喜欢喝美式');
  S.message(state,S.role(state,roleId),'assistant','记下啦');
  MemoryStore.upsertCard(dataDir,state,roleId,{content:'用户平时喜欢喝美式',memoryType:'PREFERENCE',importance:0.8});
  MemoryStore.applyProfileUpdates(dataDir,state,roleId,[{section:'basic',field:'职业',op:'set',value:'设计师'}]);
  const baseUrl='http://127.0.0.1:'+server.address().port+'/v1',ai=M.sanitize(state.settings.ai);
  const model=(id,modelName,kind)=>({id,sourceId:'fixture',model:modelName,kind,capabilities:kind==='chat'?['text','tool_use']:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}});
  M.save(state,{sources:[...ai.sources,{id:'fixture',name:'Loopback',baseUrl,key:'TEST_KEY',builtin:false}],models:[model('chat','chat','chat'),model('img_sunburst','gpt-image-2.5-sunburst','image')],assign:{...ai.assign,chat:'chat',image:'img_sunburst'}});
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  runtime=Runtime.create({getState,mutate,dataDir});

  const userMsg=mutate(s=>S.message(s,S.role(s,roleId),'user','给我发一张自拍','text',{status:'pending'})).value;
  runtime.enqueue(roleId,userMsg.id);
  await until(()=>pendingImages.length===1,'image request started');
  await until(()=>!runtime.isBusy(roleId),'waiting text delivered');
  await delay(80);
  // While the photo is still generating, memory-extract must NOT have run yet.
  assert.equal(extractCalls,0,'memory-extract must wait until detached photo finishes');
  assert.equal(imageCalls,1);
  assert.equal(chatCalls,1);

  pendingImages[0]();
  await until(()=>state.messages.some(m=>m.roleId===roleId&&m.type==='image'),'selfie image delivered');
  await until(()=>!runtime.backgroundBusy,'background memory-extract finishes after photo');
  assert.equal(state.messages.filter(m=>m.roleId===roleId&&m.type==='image').length,1);
  assert.ok(extractCalls>=1,'memory-extract runs cleanly after photo delivery');
  const runs=Object.values(E.data(state).runs);
  assert.ok(runs.every(run=>(run.photoJobs||[]).every(job=>job.status==='completed')));
});

test('detached send_photo does not leave photoJob stuck pending or silent if memory is disabled mid-flight',async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  let state=S.initial();
  const pendingImages=[];
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    if(req.url==='/v1/images/generations'){
      pendingImages.push(()=>{if(res.destroyed||res.writableEnded)return;res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:[{b64_json:PNG_B64}]}));});
      return;
    }
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'',tool_calls:[{id:'photo-mem-2',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'窗外夜景',waitText:'等一下拍给你。'})}}]}}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-021-photo-memchg-'));
  R.ensure(state);
  for(const mod of R.modules)if(mod.settings.some(f=>f.key==='enabled'))state.settings.modules[mod.id]={...R.values(state,mod.id),enabled:false};
  state.settings.modules.actions={...R.values(state,'actions'),enabled:true};
  state.settings.modules.selfie={...R.values(state,'selfie'),enabled:true};
  state.settings.modules.memory={...R.values(state,'memory'),enabled:true,autoExtract:false};
  state.settings.modules.waiting={...R.values(state,'waiting'),enabled:false};
  state.settings.modules.segments={...R.values(state,'segments'),enabled:false};
  S.apply(state,'role.save',{name:'记忆变更角色',voiceMode:'off'});
  const roleId=state.roles[0].id;
  MemoryStore.upsertCard(dataDir,state,roleId,{content:'核心设定',memoryType:'FACT',importance:0.9});
  const baseUrl='http://127.0.0.1:'+server.address().port+'/v1',ai=M.sanitize(state.settings.ai);
  const model=(id,kind)=>({id,sourceId:'fixture',model:id,kind,capabilities:kind==='chat'?['text','tool_use']:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}});
  M.save(state,{sources:[...ai.sources,{id:'fixture',name:'Loopback',baseUrl,key:'TEST_KEY',builtin:false}],models:[model('chat','chat'),model('image','image')],assign:{...ai.assign,chat:'chat',image:'image'}});
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state:getState(),value};};
  const runtime=Runtime.create({getState,mutate,dataDir});
  t.after(async()=>{await runtime.close();for(const fn of pendingImages)fn();server.closeAllConnections();await new Promise(r=>server.close(r));MemoryStore.close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});

  const userMsg=mutate(s=>S.message(s,S.role(s,roleId),'user','拍张窗外照片','text',{status:'pending'})).value;
  runtime.enqueue(roleId,userMsg.id);
  await until(()=>pendingImages.length===1,'image request started');
  await until(()=>!runtime.isBusy(roleId),'waiting text delivered');

  // Explicitly disable memory while photo is generating -> invalidates memoryRead stamp.
  mutate(s=>R.apply(s,'memory',{enabled:false}));
  pendingImages[0]();
  await until(()=>!runtime.backgroundBusy&&Object.values(E.data(state).runs).every(run=>(run.photoJobs||[]).every(job=>job.status!=='pending')),'photo settles');
  const photoJobs=Object.values(E.data(state).runs).flatMap(run=>run.photoJobs||[]);
  assert.equal(photoJobs[0].status,'failed');
  assert.ok(state.messages.some(m=>m.roleId===roleId&&m.sender==='assistant'&&m.content.includes('刚才没拍成')));
});

test('providers.generateImage handles OneAPI empty b64_json+url, unpadded/URL-safe base64, data URL, and image/jpg',async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  let mode='empty-b64-with-url';
  const server=http.createServer(async(req,res)=>{
    for await(const _ of req){}
    if(req.url==='/img.jpg'){
      res.writeHead(200,{'Content-Type':'image/jpg'});
      res.end(PNG_BYTES);
      return;
    }
    if(req.url==='/img.bin'){
      res.writeHead(200,{'Content-Type':'binary/octet-stream'});
      res.end(PNG_BYTES);
      return;
    }
    const base='http://127.0.0.1:'+server.address().port;
    res.writeHead(200,{'Content-Type':'application/json'});
    if(mode==='empty-b64-with-url'){
      res.end(JSON.stringify({data:[{b64_json:'',url:base+'/img.jpg'}]}));
    }else if(mode==='binary-octet-url'){
      res.end(JSON.stringify({data:[{url:base+'/img.bin'}]}));
    }else if(mode==='unpadded-urlsafe-b64'){
      const unpadded=PNG_B64.replace(/=+$/,'').replace(/\+/g,'-').replace(/\//g,'_');
      res.end(JSON.stringify({data:[{b64_json:unpadded}]}));
    }else if(mode==='data-url-in-url-field'){
      res.end(JSON.stringify({data:[{url:'data:image/png;base64,'+PNG_B64}]}));
    }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-021-prov-img-'));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(dataDir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});

  const state=S.initial();
  const baseUrl='http://127.0.0.1:'+server.address().port+'/v1',ai=M.sanitize(state.settings.ai);
  M.save(state,{
    sources:[...ai.sources,{id:'fixture',name:'Relay',baseUrl,key:'KEY',builtin:false}],
    models:[{id:'img',sourceId:'fixture',model:'gpt-image-2.5-sunburst',kind:'image',capabilities:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}}],
    assign:{...ai.assign,image:'img'}
  });

  for(const nextMode of ['empty-b64-with-url','binary-octet-url','unpadded-urlsafe-b64','data-url-in-url-field']){
    mode=nextMode;
    const saved=await AI.generateImage(state,'测试图片',{dataDir});
    assert.match(saved,/^\/api\/media\/[a-f0-9]{64}\.png$/,`failed for mode=${nextMode}`);
  }
});

test('all 10 public tools expose valid schemas and localMode cleanly filters server-only life_action ops',()=>{
  const state=S.initial();
  R.ensure(state);
  state.settings.modules.actions={...R.values(state,'actions'),enabled:true};
  state.settings.modules.selfie={...R.values(state,'selfie'),enabled:true};
  state.settings.modules.memory={...R.values(state,'memory'),enabled:true};
  state.settings.modules.schedule={...R.values(state,'schedule'),enabled:true};
  state.settings.modules.voice={...R.values(state,'voice'),enabled:true};
  const ai=M.sanitize(state.settings.ai);
  M.save(state,{
    sources:[...ai.sources,{id:'s1',name:'S1',baseUrl:'https://example.invalid/v1',key:'KEY',builtin:false}],
    models:[
      {id:'m-chat',sourceId:'s1',model:'gpt-4o',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:30,extraBody:{}},
      {id:'m-img',sourceId:'s1',model:'gpt-image-2.5-sunburst',kind:'image',capabilities:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:120,extraBody:{}},
      {id:'m-tts',sourceId:'s1',model:'tts-1',kind:'tts',capabilities:[],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:20,extraBody:{},voice:'alloy'}
    ],
    assign:{...ai.assign,chat:'m-chat',image:'m-img',tts:'m-tts'}
  });
  S.apply(state,'role.save',{name:'全工具测试好友',voiceMode:'only_tool'});
  const role=state.roles[0];
  const Stickers=require('../lib/engine/stickers.cjs');
  const stickerImg='data:image/png;base64,'+PNG_B64;
  role.stickers=[{id:'stk-1',name:'开心',image:stickerImg}];
  state.stickerSemantics={[Stickers.key(stickerImg)]:{status:'ready',meaning:'开心笑',tags:['开心'],usage:'开心的时候发',description:'笑脸',visibleText:''}};

  const serverTools=R.tools(state,role,null,{localMode:false});
  assert.deepEqual(serverTools.map(t=>t.function.name),[
    'life_action','memory_action','pat_user','recall_message','reply_quote','select_message_targets','send_photo','send_sticker','send_voice','wallet_action'
  ]);
  const serverLifeOps=serverTools.find(t=>t.function.name==='life_action').function.parameters.properties.operation.enum;
  assert.deepEqual(serverLifeOps,['post_moment','like_moment','comment_moment','update_own_profile','future_task','query_life_schedule']);

  const localTools=R.tools(state,role,null,{localMode:true});
  assert.deepEqual(localTools.map(t=>t.function.name),[
    'life_action','memory_action','pat_user','recall_message','reply_quote','select_message_targets','send_photo','send_sticker','send_voice','wallet_action'
  ]);
  const localLifeOps=localTools.find(t=>t.function.name==='life_action').function.parameters.properties.operation.enum;
  assert.deepEqual(localLifeOps,['update_own_profile','query_life_schedule']);
});

test('frontend engine-ui watchPending keeps polling during media phase and syncs on media completion',()=>{
  const src=fs.readFileSync(path.join(__dirname,'..','public','engine-ui.js'),'utf8');
  assert.ok(src.includes('const roleProgress=new Map()'));
  assert.ok(src.includes("progress?.phase==='media'?150000:90000"));
  assert.ok(src.includes("if(prev?.phase==='media'&&!progress?.phase){if(syncRun)ui.resync=true;else sync();}"));
});
