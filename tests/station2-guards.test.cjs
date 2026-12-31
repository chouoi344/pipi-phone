// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const sendVoice=require('./helpers/role-speech.cjs');
const test=require('node:test'),assert=require('node:assert/strict');
const app=module=>require('../lib/'+module+'.cjs');
const S=app('state'),R=app('engine/registry'),E=app('engine/execution'),J=app('engine/scheduler');
const P=app('engine/pipeline'),H=app('engine/tool-history'),D=app('engine/delivery'),Runtime=app('engine/runtime');
const Providers=app('providers'),Native=app('provider-native'),Dialog=app('provider-dialogue');
const K=app('engine/stickers'),A=app('engine/actions'),Life=R.get('life-moments'),Voice=R.get('voice');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
const call=(name,args,id=name)=>({type:'function',id,function:{name,arguments:JSON.stringify(args)}});
const fixture=()=>{
  const s=S.initial();
  S.apply(s,'role.save',{name:'隔离好友',voiceMode:'on'});R.ensure(s);
  const role=s.roles[0],roleId=role.id;
  role.stickers=[{id:'stk-fixture',name:'开心',image:png}];
  s.stickerSemantics={[K.key(png)]:{status:'ready',meaning:'开心',tags:['开心'],usage:'开心',description:'笑脸',visibleText:''}};
  const ai=s.settings.ai;
  for(const kind of ['chat','image','tts']){
    ai.sources.push({id:kind,name:kind,kind,key:'SYNTHETIC',baseUrl:'https://isolated.invalid/v1'});
    ai.models.push({id:kind,kind,sourceId:kind,model:'mock-'+kind,capabilities:kind==='chat'?['text','tool_use','image']:[],maxContextTokens:128000});
    ai.assign[kind]=kind;
  }
  for(const id of ['schedule','selfie','actions','voice','memory'])s.settings.modules[id]={...R.values(s,id),enabled:true};
  s.settings.modules.waiting={enabled:false};s.settings.modules.segments={enabled:false};
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,kind:'chat',settings:R.values(s,'actions'),scheduler:J};
  return {s,role,roleId,ctx,config:ai.models.find(m=>m.id==='chat')};
};
const response=(protocol,args)=>{
  const name='future_task',id='bad';
  if(protocol==='anthropic-native')return {stop_reason:'tool_use',content:[{type:'tool_use',id,name,input:args}]};
  if(protocol==='gemini-native')return {candidates:[{content:{parts:[{functionCall:{id,name,args}}]},finishReason:'STOP'}]};
  if(protocol==='openai-responses')return {status:'completed',output:[{type:'function_call',call_id:id,name,arguments:JSON.stringify(args)}]};
  return {choices:[{message:{tool_calls:[call(name,args,id)]}}]};
};
for(const protocol of ['openai-compatible','openai-responses','anthropic-native','gemini-native']){
  test('B08 '+protocol+' rejects all malformed schedule variants before execution',async t=>{
    const {s,role,ctx,config}=fixture(),tools=R.tools(s,role,config);
    assert.deepEqual(tools.map(t=>t.function.name),R.toolOrder);
    const original=JSON.stringify(tools);
    let args,wire,executed=0;
    t.mock.method(Providers,'request',async(_c,_path,opts)=>{wire=opts.body;return response(protocol,args);});
    for(const schedule of [{type:'once'},{type:'once',at:0},{type:'once',at:'2030-01-02T24:00Z'},{type:'once',at:'2029-02-29T12:00'},{type:'daily',time:'25:01'},
      {type:'weekly',weekdays:[7],time:'09:00'},{type:'weekly',weekdays:[3]},
      {type:'interval',intervalMs:1},{type:'interval',intervalMs:3600000,foo:null}]){
      args={action:'create',note:'提醒',userRequested:false,schedule};
      const target=S.message(s,role,'user','检查提醒');
      let step=0;
      const modelApi={resolve:()=>config,call:async(_s,req)=>{
        const messages=await req.prepareMessages(config,req.messages);
        const message=step++?{content:'请给我一个有效时间。'}:(await Dialog.send({baseUrl:'https://isolated.invalid/v1',model:'mock',sourceProtocol:protocol},{model:'mock',stream:false,messages,tools:req.tools})).choices[0].message;
        return {message,model:config,modelId:'chat'};
      }};
      await P.run({...ctx,targetId:target.id,tools,modelApi,executeTool:async()=>{executed++;}});
      assert.equal(step,2);
    }
    assert.equal(executed,0);assert.deepEqual(s.engine.jobs,[]);assert.equal(JSON.stringify(tools),original);
    assert.equal((wire.tools[0].functionDeclarations||wire.tools).length,21);
    if(protocol==='openai-responses'){
      const fn=wire.tools.find(t=>t.name==='future_task');
      assert.equal(fn.strict,true);assert.deepEqual(fn.parameters.required,Object.keys(fn.parameters.properties));
      const nested=fn.parameters.properties.schedule.anyOf[0];assert.ok(nested.required.includes('weekdays'));
    }
    assert.throws(()=>R.resolveTool('unknown',{},s,role),{code:'TOOL_UNAVAILABLE'});
    assert.deepEqual(R.resolveTool('future_task',{action:'edit',id:'id',schedule:{type:'daily',time:'09:00',at:null,intervalMs:null,weekdays:null}},s,role).args.schedule,{type:'daily',time:'09:00'});
  });
}
test('B01 B09 masked candidates, caption and pages, task detail and schedule profile',async()=>{
  const {s,role,ctx,roleId}=fixture(),secret='暗号是紫色山茶七号';
  s.engine.data.memory.forgetMarkers={[roleId]:{key:{content:secret,term:'紫色山茶七号',active:true}}};
  for(let i=0;i<12;i++)S.message(s,role,'user','消息'+i);
  const hidden=S.message(s,role,'user',secret);
  S.message(s,role,'user',png,'image',{meta:{caption:secret}});
  S.message(s,role,'user','','voice',{meta:{transcript:secret}});
  const run=(name,args)=>R.executeTool(name,args,ctx);
  const page=await run('select_message_targets',{action:'reply_quote'});
  assert.equal(page.messages.length,8);
  const rest=await run('select_message_targets',{action:'reply_quote',before:page.nextBefore});
  assert.equal(rest.messages.length,4);
  assert.deepEqual((await run('select_message_targets',{action:'reply_quote',query:secret})).messages,[]);
  const candidates=await run('reply_quote',{text:'哪条？'});
  await assert.rejects(run('reply_quote',{messageId:hidden.id,text:'收到'}));
  s.engine.data.schedule.profiles={[roleId]:{work:secret}};
  const profile=await run('query_life_schedule',{section:'profile'});
  for(let i=0;i<9;i++)J.add(s,roleId,{note:'日'.repeat(3700),userRequested:false,schedule:{type:'once',at:Date.now()+60000+i}});
  const first=await run('future_task',{action:'list'});
  assert.ok(JSON.stringify(first).length<6200);assert.equal(first.tasks.length,8);
  const last=await run('future_task',{action:'list',offset:first.nextOffset});
  assert.equal(last.tasks.length,1);
  assert.equal((await run('future_task',{action:'list',id:last.tasks[0].id})).note.length,3700);
  s.engine.jobs[0].note=secret;
  const detail=await run('future_task',{action:'list',id:s.engine.jobs[0].id});
  assert.doesNotMatch(JSON.stringify([page,rest,candidates,profile,detail]),/紫色山茶七号/);
  assert.equal(s.engine.jobs[0].note,secret);
});
test('B02 B03 B10 B19 no upload after revocation, no chat dump or missing identity fallback',async t=>{
  const {s,ctx,role}=fixture(),photo=(args,extra)=>R.executeTool('send_photo',args,{...ctx,...extra});
  role.faceReferences=[png];let child,submitted=0,prompt='';
  t.mock.method(Providers,'request',async()=>{submitted++;throw Error('unexpected request');});
  await photo({mode:'selfie',description:'本人自拍'},{startPhoto:fn=>(child=fn,{pending:true})});
  s.settings.modules.selfie.enabled=false;
  await assert.rejects(child(ctx),/自拍已关闭/);
  await assert.rejects(photo({mode:'selfie',description:'本人自拍'}),/自拍已关闭|mode 选项无效/);
  const missing='/api/media/'+'0'.repeat(64)+'.png';
  s.settings.modules.selfie.enabled=true;role.faceReferences=[missing];
  await assert.rejects(photo({mode:'selfie',description:'窗边'}),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
  s.engine.data.actions.roleMedia=[{id:'gone',roleId:role.id,image:missing}];
  await assert.rejects(photo({mode:'album_reuse',sourceMediaId:'gone'}),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
  assert.equal(submitted,0);
  t.mock.method(Providers,'generateImage',async(_s,p,opts)=>{opts.beforeRequest();prompt=p;return png;});
  const made=await photo({mode:'scene',description:'湖边的鸟'},{imageRequest:{userText:'私聊秘密和录音全文\n请画一只鸟'}});
  assert.match(prompt,/湖边的鸟/);assert.doesNotMatch(prompt,/私聊秘密|录音全文/);
  await assert.rejects(R.executeTool('post_moment',{text:'鸟',images:[made.mediaId]},ctx),/旧图不可用/);
});
test('B04 allow ordinary overlap, guard confidential phrases and respect photo permission',async()=>{
  const {s,role,ctx}=fixture();S.message(s,role,'user','周末去海棠巷');
  await R.executeTool('post_moment',{text:'周末去海棠巷'},ctx);
  assert.equal(s.moments.at(-1).content,'周末去海棠巷');
  S.message(s,role,'user','请保密，今晚把蓝盒子放到小木桥下');
  for(const text of ['今晚把蓝盒子放到小木桥下','今晚把那个蓝盒子藏到小木桥下'])
    await assert.rejects(R.executeTool('post_moment',{text},ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  s.engine.data.actions.roleMedia=[{id:'public',roleId:role.id,image:png,publicEligible:true}];
  role.momentsPhotoMode='off';
  await assert.rejects(R.executeTool('post_moment',{text:'晨间',images:['public']},ctx),/旧图不可用/);
});
for(const [name,args] of [
  ['send_transfer',{amountYuan:1,note:'饭钱'}],['send_redpacket',{amountYuan:1,note:'你好'}],
  ['send_voice',{text:'（点头）明天见'}],['send_photo',{mode:'scene',description:'海边',count:3}],
  ['comment_moment',{momentId:'m',text:'朋友'}],['future_task',{action:'create',userRequested:false,note:'浇花',schedule:{type:'daily',time:'09:30'}}]
])test('B05 '+name+' concurrent IDs and serialized replay have one effect',async()=>{
  const {s,ctx,roleId}=fixture();
  const run=E.start(s,{id:'r',roleId});run.targetId='turn';
  if(name==='comment_moment'){
    // The journal resolves a readable target before it claims a comment.
    await assert.rejects(E.execute(name,args,{...ctx,executionId:run.id},()=>assert.fail('missing target')),{code:'NOT_FOUND'});
    S.apply(s,'moment.create',{content:'测试动态'});
    s.moments.at(-1).id=args.momentId;
  }
  let calls=0,unlock;
  const gate=new Promise(resolve=>{unlock=resolve;});
  const perform=async()=>{calls++;await gate;return {id:'done'};};
  const operation=(id,seq)=>E.execute(name,args,{...ctx,executionId:'r',callId:id,dedupeSeq:seq},perform);
  const first=operation('one',0);await assert.rejects(operation('two',1),{code:'ACTION_UNCERTAIN'});
  unlock();await first;
  const restored=JSON.parse(JSON.stringify(s));
  E.start(restored,{id:'r2',roleId}).targetId='turn';
  const result=await E.execute(name,args,{...ctx,executionId:'r2',getState:()=>restored,callId:'three'},perform);
  assert.equal(result.id,'done');assert.equal(calls,1);
});
test('B11 pending and queued shots share a slot, partial failure releases exactly unused slots',()=>{
  const {s,roleId}=fixture(),a=E.start(s,{id:'first',roleId}),b=E.start(s,{id:'second',roleId});
  a.outreach=b.outreach=true;
  s.settings.modules.outreach={dailyPhotoMax:1};
  a.photoJobs=[{status:'pending',reserved:1,queued:0}];
  assert.equal(E.photoCapacity(s,b,Date.now()),0);
  a.photoJobs[0].status='failed';assert.equal(E.photoCapacity(s,b,Date.now()),1);
  a.outreach=false;a.photoJobs=[{status:'pending',reserved:4,queued:1}];
  a.deliveryItems=[{message:{type:'image'},deliveryStatus:'delivered'}];
  assert.equal(E.photoCapacity(s,a,Date.now()),0);
  a.photoJobs[0].status='failed';assert.equal(E.photoCapacity(s,a,Date.now()),3);
});
test('B14 long visual chat retains latest, quoted and two preceding rounds only',async()=>{
  const {s,role,ctx,config}=fixture(),images=[];
  for(let i=0;i<12;i++){
    const unique='data:image/png;base64,'+Buffer.concat([Buffer.from(png.split(',')[1],'base64'),Buffer.from([i])]).toString('base64');
    const m=S.message(s,role,'user',unique,'image',{meta:{caption:'旧图注'+i}});
    images.push(m);S.message(s,role,'assistant','看见了'+i);
  }
  const target=S.message(s,role,'user',png,'image',{status:'pending',meta:{quote:S.quote(s,role.id,images[1].id)}});
  let seen;
  await P.run({...ctx,targetId:target.id,modelApi:{resolve:()=>config,call:async(_s,req)=>{
    seen=await req.prepareMessages(config,req.messages);return {model:config,modelId:'chat',message:{content:'看到了。'}};
  }}});
  assert.deepEqual(seen.flatMap(m=>m.content).filter(p=>p.type==='image_url').map(p=>p.image_url.url).sort(),
    [images[1],images[10],images[11],target].map(m=>m.content).sort());
  assert.match(JSON.stringify(seen),/旧图注5/);
});
test('B20 binary payload and long parameters never survive history or replay',()=>{
  const {s,role}=fixture(),target=S.message(s,role,'user','转账测试'),binary='data:image/png;base64,'+'A'.repeat(200000);
  const calls=[call('send_redpacket',{amountYuan:1,note:'祝福',stickerImage:binary}),call('send_photo',{mode:'scene',description:'甲'.repeat(9000)})];
  H.begin(s,role.id,target.id,'r',{tool_calls:calls,content:''});
  const history=JSON.stringify(E.data(s).history),replay=JSON.stringify(H.messages(s,target));
  for(const value of [history,replay]){assert.ok(value.length<3000);assert.doesNotMatch(value,/base64|AAAAA/);}
});

test('R1 B02 check converted attachment, its inline alias and protected originals before POST and retry',async t=>{
  const fs=require('node:fs'),path=require('node:path'),dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'r1-image-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  const {s,role,ctx}=fixture(),Media=app('media-store'),Images=app('engine/model-images');
  const original=Media.saveImage(dir,await require('sharp')({create:{width:2400,height:1800,channels:3,background:'#1b9853'}}).png().toBuffer());
  const copy=(await Images.prepare(dir,original)).url;
  assert.notEqual(copy,original);
  const source=S.message(s,role,'user',original,'image');
  const send=()=>R.executeTool('send_photo',{mode:'edit',messageId:source.id,description:'裁剪山景'},{...ctx,dataDir:dir});
  s.settings.modules.selfie.enabled=false;
  let posts=0,change=false;
  t.mock.method(Providers,'request',async()=>{
    posts++;
    if(change)role.faceReferences=[copy];
    if(posts===1)throw Object.assign(Error('503'),{upstreamStatus:503});
    return {data:[{b64_json:png.split(',')[1]}]};
  });
  for(const ref of [copy,Media.toDataUrl(dir,copy),original,Media.toDataUrl(dir,original)]){
    role.faceReferences=[ref];
    await assert.rejects(send(),{code:'SELFIE_DISABLED'});
    assert.equal(posts,0);
  }
  role.faceReferences=[copy];
  s.engine.data.actions.roleMedia=[{id:'album-original',roleId:role.id,image:original}];
  await assert.rejects(R.executeTool('send_photo',{mode:'edit',sourceMediaId:'album-original',description:'裁剪山景'},
    {...ctx,dataDir:dir}),{code:'SELFIE_DISABLED'});
  role.faceReferences=[];role.bodyReferences=[copy];
  await assert.rejects(send(),{code:'SELFIE_DISABLED'});
  role.bodyReferences=[];s.engine.data.schedule.wardrobes={[role.id]:[{image:copy}]};
  await assert.rejects(send(),{code:'SELFIE_DISABLED'});assert.equal(posts,0);
  s.engine.data.schedule.wardrobes={};change=true;
  await assert.rejects(send(),{code:'SELFIE_DISABLED'});assert.equal(posts,1);
  change=false;role.faceReferences=[png];
  assert.equal((await send()).sentToChat,true);assert.equal(posts,2);
});

test('R1 B05 optional blank fields and surrounding spaces do not change a write receipt',()=>{
  const {s}=fixture();
  for(const [name,args,extra] of [
    ['send_transfer',{amountYuan:1},{note:' '}],['send_redpacket',{amountYuan:1,note:'祝福'},{note:' 祝福 ',stickerImage:''}],
    ['send_voice',{text:'你好'},{emotion:'  '}],['comment_moment',{text:'你好',momentId:'1'},{text:' 你好 '}],
    ['post_moment',{text:'你好'},{images:[],visibility:'all'}],
    ['future_task',{action:'create',note:'放学',userRequested:false,schedule:{type:'daily',time:'16:00'}},{id:null,note:' 放学 '}],
    ['send_photo',{mode:'scene',description:'园林 小桥'},{description:' 园林   小桥 ',count:1,waitText:'稍等',aspectRatio:undefined,sourceMediaId:null}]
  ])assert.deepEqual(E.receiptArgs(name,args,s),E.receiptArgs(name,{...args,...extra},s),name);
});

test('R2 F-71 B03 actual image requests keep AI description verbatim and presets intact without leaking chat or hijacking ratio',async t=>{
  const {s,ctx}=fixture(),core=app('engine/photo-core'),requests=[];
  t.mock.method(Providers,'request',async(_config,_path,{body})=>{
    requests.push(body);return {data:[{b64_json:png.split(',')[1]}]};
  });
  const shoot=async(stylePrompt,instruction='给我看你今天的样子',aspectRatio)=>{
    R.apply(s,'selfie',{stylePrompt,useScheduleOutfit:false});
    const userText='私聊门禁青石七号\n语音转写海棠九号，昨晚看彩色电影\n'+instruction;
    await R.executeTool('send_photo',{mode:'selfie',description:'坐在窗边，棚拍柔光，电影感光效，美颜磨皮',...(aspectRatio?{aspectRatio}:{})},
      {...ctx,imageRequest:{userText}});
    const body=requests.at(-1);
    assert.doesNotMatch(JSON.stringify(body),/私聊门禁|青石七号|语音转写|海棠九号/);
    assert.match(body.prompt,/坐在窗边，棚拍柔光，电影感光效，美颜磨皮/);
    return body;
  };
  const plain=await shoot('');
  assert.equal(plain.prompt.split(core.SELFIE_STYLE).length,2);
  const saved='硬光、黑白、保留毛孔';
  const custom=await shoot(saved);
  assert.ok(custom.prompt.includes('默认画风与拍照质感：'+saved));
  assert.equal(custom.size,'1536x2048');
  const ignoreChatRatio=await shoot(saved,'给我一张16:9自然光彩色自拍，磨皮');
  assert.equal(ignoreChatRatio.size,'1536x2048');
  assert.ok(ignoreChatRatio.prompt.includes('默认画风与拍照质感：'+saved));
  const explicitRatio=await shoot(saved,'给我一张自拍','16:9');
  assert.equal(explicitRatio.size,'2048x1152');
  assert.equal(R.values(s,'selfie').stylePrompt,saved);
  assert.equal(requests.length,4);
});

for(const ratio of ['3:4','1:1'])test('R2 B05 implicit and explicit '+ratio+' share one receipt through restart',async t=>{
  const {s,ctx,roleId}=fixture(),sizes=[];
  R.apply(s,'selfie',{defaultSize:ratio+' 2K'});
  E.start(s,{id:'one',roleId}).targetId='same-turn';
  t.mock.method(Providers,'request',async(_config,_url,{body})=>{
    sizes.push(body.size);return {data:[{b64_json:png.split(',')[1]}]};
  });
  const send=(state,executionId,args)=>E.execute('send_photo',{mode:'scene',description:'河畔的花',...args},
    {...ctx,getState:()=>state,mutate:fn=>({value:fn(state)}),executionId,callId:S.id()},R.executeTool);
  const first=await send(s,'one',{});
  assert.equal((await send(s,'one',{aspectRatio:ratio})).messageId,first.messageId);
  const restored=JSON.parse(JSON.stringify(s));E.recover(restored);E.start(restored,{id:'two',roleId}).targetId='same-turn';
  assert.equal((await send(restored,'two',{aspectRatio:ratio})).messageId,first.messageId);
  const counts=()=>[sizes.length,restored.messages.filter(m=>m.type==='image').length,
    E.data(restored).actions.filter(a=>a.name==='send_photo'&&a.status==='completed').length];
  assert.deepEqual(counts(),[1,1,1]);
  await send(restored,'two',{aspectRatio:'16:9'});
  assert.deepEqual(counts(),[2,2,2]);assert.deepEqual(sizes,[ratio==='3:4'?'1536x2048':'2048x2048','2048x1152']);
  assert.equal((await send(restored,'two',{count:3})).count,3);
  assert.deepEqual(counts(),[5,5,3]);
});

test('R1 B05 equivalent photo requests through concurrent, fallback, restarted turns and explicit group counts',async t=>{
  const {s,ctx,roleId}=fixture(),base={mode:'scene',description:'林间小屋'};
  E.start(s,{id:'one',roleId}).targetId='same-turn';
  let posts=0,release;
  const gate=new Promise(resolve=>{release=resolve;});
  t.mock.method(Providers,'request',async()=>{posts++;if(posts===1)await gate;return {data:[{b64_json:png.split(',')[1]}]};});
  const run=(state,executionId,args)=>E.execute('send_photo',{...base,...args},{...ctx,getState:()=>state,mutate:fn=>({value:fn(state)}),
    executionId,callId:S.id(),dedupeSeq:posts},(name,input,opts)=>R.executeTool(name,input,opts));
  const first=run(s,'one',{});
  try{await assert.rejects(run(s,'one',{sourceMediaId:''}),{code:'ACTION_UNCERTAIN'});}finally{release();}
  const made=await first;
  for(const extra of [{messageId:''},{aspectRatio:''},{count:1,withUserImage:false,messageId:null,sourceMediaId:'   ',description:' 林间小屋 '}])
    assert.equal((await run(s,'one',extra)).messageId,made.messageId);
  const restored=JSON.parse(JSON.stringify(s));E.recover(restored);E.start(restored,{id:'two',roleId}).targetId='same-turn';
  assert.equal((await run(restored,'two',{aspectRatio:' ',messageId:''})).messageId,made.messageId);
  assert.equal(posts,1);assert.equal(restored.messages.filter(m=>m.type==='image').length,1);
  assert.equal((await run(restored,'two',{count:3})).count,3);
  assert.equal(posts,4);assert.equal(restored.messages.filter(m=>m.type==='image').length,4);
});

test('B01 the model never sees a forgotten search string in a continued tool call or a tool receipt',async()=>{
  const {s,role,ctx,roleId,config}=fixture(),secret='紫色山茶七号';
  s.engine.data.memory.forgetMarkers={[roleId]:{key:{content:secret,term:secret,active:true}}};
  S.message(s,role,'user',secret);
  const target=S.message(s,role,'user','请查之前的日程。');
  let step=0;
  await P.run({...ctx,targetId:target.id,tools:R.tools(s,role,config),
    executeTool:(name,args)=>R.executeTool(name,args,ctx),
    modelApi:{resolve:()=>config,call:async(_s,req)=>{
      const prepared=await req.prepareMessages(config,req.messages);
      assert.doesNotMatch(JSON.stringify(prepared),/紫色山茶七号/);
      return {model:config,modelId:'chat',message:step++?{content:'没查到。'}:{tool_calls:[
        call('select_message_targets',{action:'reply_quote',query:secret}),
        call('query_life_schedule',{section:'profile'}),call('future_task',{action:'list'})]}};
    }}});
  assert.equal(step,2);
});
test('B13 a failed voice understanding request falls back to STT with no invented emotion',async t=>{
  const {s}=fixture(),Models=app('engine/models'),Audio=app('provider-audio');
  s.settings.ai.assign.stt='stt';
  t.mock.method(Models,'resolveVoiceModel',()=>({id:'understand'}));
  t.mock.method(Models,'resolve',()=>({id:'stt'}));
  t.mock.method(Audio,'understand',async()=>{throw Object.assign(Error('bad JSON'),{code:'PROVIDER_RESPONSE'});});
  const calls=t.mock.method(Audio,'transcribe',async()=> '我回来了');
  assert.deepEqual(await Providers.understandVoice(s,'synthetic'),{text:'我回来了',voiceEmotion:'',contentEmotion:''});
  await assert.rejects(Providers.understandVoice(s,'synthetic',{requireEmotion:true}),/bad JSON/);
  assert.equal(calls.mock.callCount(),1);
  calls.mock.mockImplementation(async()=>{throw Error('STT failed');});
  await assert.rejects(Providers.understandVoice(s,'synthetic'),/STT failed/);
});
test('B22 audio response and storage agree at exactly 8 MiB and reject one more byte',()=>{
  const Media=app('media-store'),limit=8*1024*1024,buffer=Buffer.alloc(limit);
  buffer.write('RIFF');buffer.writeUInt32LE(limit-8,4);buffer.write('WAVEfmt ',8);
  buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);
  buffer.writeUInt32LE(16000,24);buffer.writeUInt32LE(32000,28);buffer.writeUInt16LE(2,32);
  buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(limit-44,40);
  const encoded=Native.audioData({contentType:'audio/wav',buffer});
  assert.equal(S.parseAudioData(encoded).bytes.length,limit);
  assert.equal(Media.decodeAudioInput(encoded).buffer.length,limit);
  assert.equal(Native.estimateAudioDurationMs(encoded),Math.round((limit-44)/32));
  const extra=Buffer.concat([buffer,Buffer.alloc(1)]);
  assert.throws(()=>Native.audioData({contentType:'audio/wav',buffer:extra}),{code:'PROVIDER_RESPONSE_LIMIT'});
  assert.throws(()=>Media.decodeAudioInput('data:audio/wav;base64,'+extra.toString('base64')));
});
test('B22 MP3 frame timing including variable bitrates and Xing metadata',()=>{
  const frame=(index,kbps)=>{const buf=Buffer.alloc(Math.floor(144000*kbps/44100));buf.set([255,251,index<<4,0]);return buf;};
  const duration=b=>Native.estimateAudioDurationMs('data:audio/mpeg;base64,'+b.toString('base64'));
  const a=frame(9,128),b=frame(5,64);
  assert.equal(duration(Buffer.concat([a,b,a,b])),Math.round(4*1152000/44100));
  a.write('Xing',36);a.writeUInt32BE(1,40);a.writeUInt32BE(97,44);
  assert.equal(duration(a),Math.round(97*1152000/44100));
});
test('B23 strip narration and fenced code without losing ordinary parentheses or math',()=>{
  const script=Voice.synthesisText('（轻轻点头）明天（12月8日）去杭州（西湖），算式 (1+2) ~~~js\nalert(123)\n~~~');
  assert.doesNotMatch(script,/点头|alert|~~~/);assert.match(script,/12月8日/);assert.match(script,/西湖/);assert.match(script,/1\+2/);
  assert.deepEqual(E.receiptArgs('send_voice',{text:'（点头）早安'}),E.receiptArgs('send_voice',{text:'早安'}));
});
test('B15 B24 proactive emotional voice disabled, sticker negation, cooldown and broken media',async t=>{
  const {s,role}=fixture();role.voiceMode='emotional';
  s.settings.modules.outreach={voiceEnabled:false};
  const calls=t.mock.method(Providers,'speak',async()=>{throw Error('not expected');});
  assert.equal(Voice.canSend(s,role,{outreach:true}),false);
  await assert.rejects(sendVoice(s,role,{text:'哈哈，太开心了！',outreach:true}),/关闭|不可用|不允许/);
  assert.equal(calls.mock.callCount(),0);
  for(const [name,query] of [['开心','不开心'],['哭','别哭'],['生气','不是生气']]){
    role.stickers=[{id:'test',name,image:png}];
    s.stickerSemantics={[K.key(png)]:{status:'ready',meaning:name,tags:[name],description:name,usage:name,visibleText:''}};
    assert.equal(A.matchingSticker(s,role,query),null);
    assert.equal(A.matchingSticker(s,role,name)?.id,'test');
  }
  S.message(s,role,'assistant',png,'image',{meta:{stickerId:'test'}});
  // 第 5 站：取消 60 秒冷却后，刚发过的表情仍可再次匹配；损坏文件仍拒发
  assert.equal(A.matchingSticker(s,role,'生气')?.id,'test');
  const gone='/api/media/'+'0'.repeat(64)+'.png';
  role.stickers[0].image=gone;s.stickerSemantics[K.key(gone)]=s.stickerSemantics[K.key(png)];
  assert.equal(A.matchingSticker(s,role,'生气'),null);
});
test('B26 draft lease suppresses outreach before first message, expires and clears on stop',async t=>{
  let at=Date.now();const {ctx,roleId}=fixture(),rt=Runtime.create({...ctx,demoModel:true,now:()=>at});
  t.after(()=>rt.close());rt.userTyping(roleId);assert.ok(rt.isBusy(roleId));
  rt.userStoppedTyping(roleId);assert.equal(rt.isBusy(roleId),false);
  rt.userTyping(roleId,{stamp:at+100});rt.userStoppedTyping(roleId,{stamp:at+50});
  assert.ok(rt.isBusy(roleId));at+=15001;assert.equal(rt.isBusy(roleId),false);
});
test('B27 C19 B28 explicit UTC stays distinct, empty timezone uses local business date, weather carries provenance',()=>{
  const {s}=fixture(),Time=app('engine/time'),Weather=app('engine/schedule-weather');
  const at=Date.parse('2026-12-23T16:00:00Z');
  assert.equal(s.settings.timezone,'Asia/Shanghai');assert.equal(Time.dayKey(at,''),'2026-12-24');
  assert.equal(Time.dayKey(at,'UTC'),'2026-12-23');
  const w=Weather.context({city:'杭州',observedAt:at,stale:true,source:'cache',temp:12});
  assert.deepEqual([w.city,w.observedAt,w.source,w.stale],['杭州',at,'cache',true]);
});
test('B29 C09 reconcile real posts and replies before retry, respect a skipped decision',async()=>{
  const {s,roleId,ctx}=fixture(),at=Date.now();
  Life.saveRoleSettings(s,roleId,{enabled:true,dailyMax:2});
  ctx.now=at;ctx.clock=()=>ctx.now;
  ctx.scheduleSnapshot=()=>({day:'2026-12-23',version:'v',phone:'free',mood:'平静',currentSlot:{activity:'阅读',startAt:at-60000,endAt:at+3600000}});
  let calls=0;
  ctx.modelApi={call:async()=>{
    calls++;
    if(calls===1||calls===3)throw Object.assign(Error('temporarily unavailable'),{upstreamStatus:503});
    return {message:{content:JSON.stringify({skip:false,text:calls===2?'今天在读书':'有空来聊聊吧'})}};
  }};
  await assert.rejects(Life.runNow(ctx),/temporarily unavailable/);
  const d=s.engine.data.lifeMoments,post=Object.values(d.records[roleId])[0];
  assert.equal(post.status,'pending');await Life.runNow(ctx);assert.equal(calls,1);
  ctx.now+=31000;await Life.runNow(ctx);assert.equal(s.moments.length,1);
  const m=s.moments[0];m.comments.push({id:'user',authorId:'me',content:'好看吗？'});
  await assert.rejects(Life.respondComments(ctx),/temporarily unavailable/);
  const comment=d.comments[roleId].user;assert.equal(comment.status,'pending');
  d.idleRounds[roleId].count=2;
  ctx.now+=31000;await Life.respondComments(ctx);assert.equal(m.comments.length,2);
  post.status='running';d.comments[roleId].user.status='running';
  d.comments[roleId].orphan={status:'running',attempts:1};d.comments[roleId].skipped={status:'skipped'};
  Life.recover(s);
  assert.equal(post.status,'published');assert.equal(d.comments[roleId].user.status,'replied');
  assert.equal(d.comments[roleId].orphan.status,'pending');assert.equal(d.comments[roleId].skipped.status,'skipped');
  await Life.runNow(ctx);assert.equal(calls,4);assert.equal(s.moments.length,1);assert.equal(m.comments.length,2);
});
test('C22 manual route preflight and generation can both resolve a role-only chat model',async t=>{
  const {s,role,ctx,roleId}=fixture(),Models=app('engine/models');
  role.personaModel=true;role.rolePersonaId='p';role.modelId='chat';
  s.settings.ai.assign.chat='';s.settings.ai.assign.chatSelections=[];
  t.mock.method(app('engine/model-catalog'),'publicDirectory',async()=>({ok:false}));
  const routes=app('routes/chat').create({rate(){},readMeta:()=>s,json:(_r,_code,b)=>b,stateResponse:(_q,_read,b)=>b,runtime:{initiate:id=>id===role.id}});
  assert.deepEqual(await routes.postMomentsGenerate({}, {},'local',{roleId}),{accepted:true});
  await Life.publishManualMoment({...ctx,clock:Date.now,modelApi:{call:async(st,q)=>{
    assert.equal((await Models.resolveChat(st,'chat',{role:q.role})).id,'chat');
    return {message:{content:JSON.stringify({skip:false,text:'今天读书。'})}};
  }},complete(){}});
  assert.equal(s.moments.length,1);
});

test('B02 the retry callback rechecks selfie permission after an explicit rejection',async t=>{
  const {s,role,ctx}=fixture();role.faceReferences=[png];
  let posts=0;
  t.mock.method(require('node:timers/promises'),'setTimeout',async()=>{s.settings.modules.selfie.enabled=false;});
  t.mock.method(Providers,'request',async()=>{posts++;throw Object.assign(Error('unavailable'),{upstreamStatus:503});});
  await assert.rejects(R.executeTool('send_photo',{mode:'selfie',description:'本人自拍'},ctx),{code:'SELFIE_DISABLED'});
  assert.equal(posts,1);
});
test('B10 a broken group subject or edit original blocks image submission even with a cached copy',async t=>{
  const {role,ctx}=fixture();role.faceReferences=[png];
  const source='/api/media/'+'f'.repeat(64)+'.png',options={...ctx,imageRequest:{userText:'一起拍合照',userImage:source,userModelImage:png}};
  let submissions=0;
  t.mock.method(Providers,'request',async()=>{submissions++;throw Error('unexpected submission');});
  for(const args of [{mode:'selfie',description:'一起合照',withUserImage:true},{mode:'edit',description:'改变背景'}]){
    await assert.rejects(R.executeTool('send_photo',args,options),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
  }
  assert.equal(submissions,0);
});
test('B27 C19 local one-time schedules use the configured timezone across midnight',()=>{
  const {s}=fixture(),settings=R.values(s,'scheduler');
  const input={type:'once',at:'2030-01-02T00:05:03'};
  assert.equal(J.schedule(input,settings,'').at,Date.parse('2030-01-01T16:05:03Z'));
  assert.equal(J.schedule(input,settings,'UTC').at,Date.parse('2030-01-02T00:05:03Z'));
});
test('B28 a missing forecast day never borrows another date or its cached temperatures',async()=>{
  const Weather=app('engine/schedule-weather'),day='2026-12-23',next='2026-12-24',now=Date.parse(day+'T02:00:00Z');
  const requestJson=async()=>Response.json({properties:{timeseries:[{time:new Date(now).toISOString(),data:{instant:{details:{air_temperature:8}},next_1_hours:{summary:{symbol_code:'clearsky_day'}}}}]}});
  const today=await Weather.resolveCityWeather('北京',day,{},'',{now,requestJson});
  assert.equal(today.temp,8);
  const tomorrow=await Weather.resolveCityWeather('北京',next,{[today.cacheEntry.key]:today.cacheEntry.entry},'',{now,requestJson});
  assert.equal(tomorrow.day,next);assert.equal(tomorrow.source,'seasonal');assert.notEqual(tomorrow.temp,today.temp);assert.equal(tomorrow.stale,false);
});
test('schedule current slot and query use live wardrobe, while the earlier slot retains its historical outfit',async()=>{
  const {s,roleId,ctx}=fixture(),at=Date.parse('2026-12-23T02:00:00Z'),d=s.engine.data.schedule;
  const old={id:'coat',description:'旧外套',image:'old',type:'outdoor'};
  d.wardrobes={[roleId]:[{id:'coat',description:'新外套',image:png}]};
  d.days={[roleId]:{day:'2026-12-23',outfit:'旧外套',outfits:{outdoor:old},slots:[
    {start:'00:00',end:'09:00',outfitSnapshot:old,activity:'早饭'},
    {start:'09:00',end:'23:59',outfitSnapshot:old,activity:'散步'}]}};
  const cur=R.get('schedule').currentState(s,roleId,at);
  assert.equal(cur.outfit,'新外套');assert.equal(cur.outfitImage,png);
  const result=await R.executeTool('query_life_schedule',{section:'plan'},{...ctx,now:at});
  assert.deepEqual(result.plan.slots.map(x=>x.outfit),['旧外套','新外套']);
  assert.equal(d.days[roleId].slots[1].outfitSnapshot.description,'旧外套');
});
