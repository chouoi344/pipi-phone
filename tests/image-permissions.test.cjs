// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sampleState}=require('../scripts/sample-data.cjs');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs');
const Photo=require('../lib/engine/modules/selfie.cjs'),Moments=require('../lib/engine/modules/life-moments.cjs');
const Outreach=require('../lib/engine/modules/outreach.cjs'),Panel=require('../lib/engine/life-panel.cjs');
const Providers=require('../lib/providers.cjs');
const Runtime=require('../lib/engine/runtime.cjs');
const {setTimeout:delay}=require('node:timers/promises');
const at=Date.parse('2026-11-17T10:00:00Z'),modes=['global','on','off'];
const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=','base64');
const image='data:image/png;base64,'+imageBytes.toString('base64');
const faces=[1,2,3].map(v=>'data:image/png;base64,'+Buffer.concat([imageBytes,Buffer.from([v])]).toString('base64'));
function fixture(){
 let state=sampleState();state.messages=[];state.moments=[];state.settings.timezone='UTC';
 state.settings.ai.assign.image='synthetic-image';state.settings.ai.sources.push({id:'moment-fixture',name:'隔离测试',baseUrl:'https://isolated.invalid',key:'fixture'});state.settings.ai.models.push({id:'synthetic-caption',sourceId:'moment-fixture',model:'synthetic-caption',kind:'chat',capabilities:['text','image']},{id:'synthetic-image',sourceId:'moment-fixture',model:'synthetic-image',kind:'image',capabilities:[]});state.engine.data.selfie={photos:{}};
 const roleId=state.roles[0].id;
 return {roleId,preview:true,getState:()=>state,mutate:fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state,value};},runtime:{onUsage:()=>{}},settings:R.values(state,'actions')};
}
function momentContext(ctx,extra={}){
 return {...ctx,now:at,clock:()=>at,scheduleSnapshot:()=>({day:'2026-11-17',version:'stable',phone:'free',outfit:'蓝色衬衫',currentSlot:{startAt:at-60000,endAt:at+3600000,activity:'公园散步',restType:'none'}}),
  modelApi:{call:async(_s,q)=>({message:{content:JSON.stringify(q.purpose==='caption'?{skip:false,text:'照片里的日常'}:{skip:false,text:'今天的日常',imagePrompt:'人物站在公园'})}})},...extra};
}

test('全局图片、自拍、配图、模型和联系人三态组合的144种权限保持一致',()=>{
 let combinations=0;
 for(const allowImages of [false,true])for(const enabled of [false,true])for(const autoMomentsPhoto of [false,true])for(const modelReady of [false,true])for(const imageMode of modes)for(const momentsPhotoMode of modes){
  const ctx=fixture(),s=ctx.getState(),r=s.roles[0];Object.assign(r,{imageMode,momentsPhotoMode});
  s.settings.ai.assign.caption='synthetic-caption';s.settings.modules.actions={allowImages};s.settings.modules.selfie={enabled,autoMomentsPhoto};s.settings.ai.assign.image=modelReady?'synthetic-image':'';
  const label=JSON.stringify({allowImages,enabled,autoMomentsPhoto,modelReady,imageMode,momentsPhotoMode});
  const imageAllowed=allowImages&&imageMode!=='off',momentAllowed=imageAllowed&&enabled&&autoMomentsPhoto&&momentsPhotoMode!=='off';
  assert.equal(Photo.canGenerateImages(s,r),imageAllowed,label);
  assert.equal(Photo.friendImageEnabled(s,r),imageAllowed,label);
  assert.equal(Photo.friendMomentsPhotoEnabled(s,r),momentAllowed,label);
  assert.equal(Photo.canAttachMomentsPhoto(s,r),momentAllowed,label);
  const names=R.tools(s,r).map(t=>t.function.name);
  assert.equal(names.includes('send_photo'),imageAllowed&&modelReady,label);
  for(const retired of ['generate_image','send_selfie','send_image'])assert.equal(names.includes(retired),false,label);
  const view=Panel.view(s,r.id);
  assert.equal(view.imageAvailability.friendEnabled,imageAllowed,label);
  assert.equal(view.imageAvailability.friendMomentsPhotoEnabled,momentAllowed,label);
  assert.equal(S.publicState(s).imageAvailability.modelReady,modelReady,label);
  combinations++;
 }
 assert.equal(combinations,144);
});

test('朋友圈漏填或误填图片类型仍锁脸，静物、食物和明确无人图保持原类型',()=>{
 const r={name:'桃狸',remark:'小桃',faceReferences:faces,appearancePrompt:'黑短发'};
 const rows=[
  [{imagePrompt:'我在窗边自拍'},'selfie'],[{kind:'scene',imagePrompt:'人物站在窗边'},'selfie'],
  [{kind:'scene',imagePrompt:'角色坐在公园长椅'},'selfie'],[{kind:'scene',imagePrompt:'桃狸在窗边看书'},'selfie'],
  [{kind:'food',imagePrompt:'小桃捧着一碗牛肉面微笑'},'selfie'],[{kind:'scene',imagePrompt:'今日全身穿搭'},'outfit'],
  [{imagePrompt:'对镜拍今天的穿搭'},'outfit'],[{kind:'selfie',imagePrompt:'近景自拍'},'selfie'],
  [{kind:'outfit',imagePrompt:'全身穿搭'},'outfit'],[{kind:'selfie',imagePrompt:'不要人物，只拍窗外'},'scene'],[{imagePrompt:'拍一朵花'},'scene'],
  [{kind:'food',imagePrompt:'一碗牛肉面'},'food'],[{kind:'scene',imagePrompt:'不要人物，只拍窗外'},'scene'],
  [{kind:'food',imagePrompt:'不要人物，一碗牛肉面'},'food'],[{kind:'scene',imagePrompt:'无人场景，镜子里的花瓶'},'scene']
 ];
 for(const [decision,kind]of rows)assert.equal(Moments.resolveMomentPhotoKind(decision,r),kind,JSON.stringify(decision));
 assert.equal(Moments.resolveMomentPhotoKind({kind:'scene',imagePrompt:'人物坐在窗边'},{appearancePrompt:'黑短发'}),'selfie');
});

test('普通生图误选自拍时附加脸部参考图和锁脸指令，画猫或明确无人时不带人物图',async t=>{
 const seen=[];t.mock.method(Providers,'generateImage',async(_s,prompt,opts)=>{seen.push({prompt,...opts});return image;});
 for(const prompt of ['我在窗边自拍','画一只猫','不要人物，拍窗边的花']){
  const ctx=fixture();Object.assign(ctx.getState().roles[0],{faceReferences:faces,appearancePrompt:'黑短发微卷'});
  await R.executeTool('send_photo',{mode:'scene',description:prompt},ctx);
 }
 assert.deepEqual(seen[0].references,faces);assert.match(seen[0].prompt,/提供角色的脸型、五官比例和相对位置/);assert.match(seen[0].prompt,/黑短发微卷/);
 assert.deepEqual(seen[1].references,[]);assert.deepEqual(seen[2].references,[]);
});

test('关闭日常自拍模块后禁止本人照片，称呼好友画静物始终不附私人参考',async t=>{
 const seen=[];t.mock.method(Providers,'generateImage',async(_s,prompt,opts)=>{opts.beforeRequest?.();seen.push({prompt,references:opts.references});return image;});
 for(const enabled of [false,true])for(const kind of ['self','cat','food','no-person','favorite-cat','stranger']){
  const ctx=fixture(),s=ctx.getState(),r=s.roles[0];r.faceReferences=faces;
  s.roles[1].faceReferences=[image];s.settings.modules.selfie={enabled};
  const prompt=kind==='self'?`${r.name}坐在窗边的本人照片`:kind==='cat'?`${r.name}，画一只猫`:kind==='food'?'一碗牛肉面':kind==='no-person'?'不要人物，画窗边的花':kind==='favorite-cat'?'画你喜欢的一只猫':'画一位陌生人的肖像';
  const count=seen.length;
  const request=R.executeTool('send_photo',{mode:'scene',description:prompt},{...ctx,imageRequest:{userText:prompt}});
  if(!enabled&&kind==='self'){
    await assert.rejects(request,/自拍已关闭/);assert.equal(seen.length,count);continue;
  }
  await request;
  const actual=seen.at(-1);
  assert.deepEqual(actual.references,kind==='self'?faces:[],`${enabled}/${kind}`);
  assert.equal(actual.references.includes(image),false,'不能混用另一位联系人的参考图');
 }
});

test('关闭联系人或全局生图后聊天工具拒绝执行，独立照片面板返回403且无模型调用',async t=>{
 let requests=0;t.mock.method(Providers,'generateImage',async()=>{requests++;return image;});
 for(const scope of ['friend','global']){
  const ctx=fixture();Object.assign(ctx.getState().roles[0],{imageMode:scope==='friend'?'off':'on',faceReferences:faces});
  ctx.getState().settings.modules.actions={allowImages:scope!=='global'};
  await assert.rejects(R.executeTool('send_photo',{mode:'scene',description:'我在窗边自拍'},ctx),/当前不可用/);
  await assert.rejects(R.executeTool('send_photo',{mode:'selfie',description:'窗边自拍'},ctx),/当前不可用/);
  await assert.rejects(R.executeTool('send_photo',{mode:'album_reuse',description:'',sourceMediaId:'does-not-matter'},ctx),/当前不可用/);
  await assert.rejects(Panel.act({roleId:ctx.roleId,action:'generatePhoto',prompt:'窗边自拍'},ctx),{status:403});
  assert.equal(ctx.getState().messages.length,0);assert.equal(Panel.album(ctx.getState(),ctx.roleId).total,0);
 }
 assert.equal(requests,0);
});

test('联系人只关闭朋友圈配图时，聊天普通生图和自拍仍能发送',async t=>{
 const seen=[];t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{opts.beforeRequest?.();seen.push(opts);return image;});
 const ctx=fixture();Object.assign(ctx.getState().roles[0],{imageMode:'on',momentsPhotoMode:'off',faceReferences:faces});
 await R.executeTool('send_photo',{mode:'scene',description:'画一只猫'},ctx);
 await R.executeTool('send_photo',{mode:'selfie',description:'窗边自拍'},ctx);
 assert.equal(seen.length,2);assert.deepEqual(seen[0].references,[]);assert.deepEqual(seen[1].references,faces);
 assert.equal(ctx.getState().messages.filter(m=>m.type==='image').length,2);
});

test('发圈自动配图按全局和联系人开关执行，关闭时自动发布纯文字',async t=>{
 let requests=0;t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{opts.beforeRequest?.();requests++;assert.deepEqual(opts.references,faces);return image;});
 for(const allowImages of [false,true])for(const enabled of [false,true])for(const autoMomentsPhoto of [false,true])for(const imageMode of modes)for(const momentsPhotoMode of modes){
  const ctx=fixture(),s=ctx.getState();Object.assign(s.roles[0],{imageMode,momentsPhotoMode,faceReferences:faces});
  s.settings.ai.assign.caption='synthetic-caption';s.settings.modules.actions={allowImages};s.settings.modules.selfie={enabled,autoMomentsPhoto};
  const allowed=allowImages&&enabled&&autoMomentsPhoto&&imageMode!=='off'&&momentsPhotoMode!=='off',before=requests;
  const result=await Moments.runNow(momentContext(ctx));assert.equal(result.status,'published');
  assert.equal(requests-before,allowed?1:0);assert.deepEqual(ctx.getState().moments[0].images,allowed?[image]:[]);
  assert.equal(ctx.getState().moments[0].content,allowed?'照片里的日常':'今天的日常');
  assert.equal(Panel.album(ctx.getState(),ctx.roleId).total,allowed?1:0);
 }
});

test('主动联系照片提示受联系人、全局、自拍、模型及每日额度共同约束',async()=>{
 const rows=[{}, {imageMode:'off'}, {allowImages:false}, {enabled:false}, {modelReady:false}, {photoEnabled:false}, {photos:1}];
 for(const row of rows){
  const ctx=fixture(),s=ctx.getState(),r=s.roles[0];r.outreachEnabled=true;r.imageMode=row.imageMode||'on';
  s.settings.modules.actions={allowImages:row.allowImages??true};s.settings.modules.selfie={enabled:row.enabled??true};
  s.settings.modules.outreach={mode:'custom',quietHoursEnabled:false,photoEnabled:row.photoEnabled??true,dailyPhotoMax:1};
  s.settings.ai.assign.image=row.modelReady===false?'':'synthetic-image';
  s.engine.data.outreach={records:{[r.id]:{day:'2026-11-17',count:0,photos:row.photos||0,unanswered:0,firedKeys:[],nextDueAt:at-1}}};
  let entry;await Outreach.jobs[0].run({...ctx,now:at,isBusy:()=>false,initiate:(_id,args)=>{entry=args;return true;}});
  assert.ok(entry,JSON.stringify(row));assert.equal(entry.instruction.includes('调用 send_photo'),Object.keys(row).length===0,JSON.stringify(row));
 }
});

test('主动联系实际运行时隐藏图片工具，模型强行调用也不能绕过联系人关闭开关',async t=>{
 let imageRequests=0;t.mock.method(Providers,'generateImage',async()=>{imageRequests++;return image;});
 for(const photoMode of ['selfie','album_reuse']){
  const ctx=fixture(),s=ctx.getState(),r=s.roles[0];Object.assign(r,{outreachEnabled:true,imageMode:'off'});
  s.settings.modules.outreach={mode:'custom',quietHoursEnabled:false,photoEnabled:true,dailyPhotoMax:1};
  s.settings.modules.segments={enabled:false};s.settings.modules.voice={enabled:false};
  s.engine.data.outreach={records:{[r.id]:{day:'2026-11-17',count:0,photos:0,unanswered:0,firedKeys:[],nextDueAt:at-1}}};
  s.engine.data.actions.roleMedia=[{id:'old-photo',roleId:r.id,image,createdAt:at-60000}];
  const config={id:'synthetic',capabilities:['text','tool_use'],maxContextTokens:128000};let calls=0;
  const modelApi={resolve:()=>config,call:async(_s,q)=>{
   assert.equal(q.tools.some(tool=>['send_photo','send_selfie','send_image','generate_image'].includes(tool.function.name)),false);
   return {model:config,modelId:config.id,message:++calls===1?{content:null,tool_calls:[{id:'denied-photo',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:photoMode,description:'窗边自拍',...(photoMode==='album_reuse'?{sourceMediaId:'old-photo'}:{})})}}]}:{content:'刚读完一章书，挺有意思。'}};
  }};
  const runtime=Runtime.create({...ctx,modelApi,demoModel:true,now:()=>at});
  try{
   await Outreach.jobs[0].run({...ctx,now:at,isBusy:runtime.isBusy,initiate:runtime.initiate});
   const until=Date.now()+2500;while(runtime.isBusy(ctx.roleId)){if(Date.now()>until)throw Error('本地主动联系模拟超时');await delay(5);}
   assert.equal(calls,2);assert.equal(ctx.getState().messages.filter(m=>m.type==='image').length,0);
   assert.equal(Outreach.view(ctx.getState(),ctx.roleId,at).photos,0);
  }finally{await runtime.close();}
 }
 assert.equal(imageRequests,0);
});

test('发圈起草、请求、生图、配文或发布中途关闭联系人图片权限，均回退纯文字',async t=>{
 for(const field of ['imageMode','momentsPhotoMode'])for(const stage of ['decision','request','image','caption','publish']){
  const ctx=fixture();Object.assign(ctx.getState().roles[0],{imageMode:'on',momentsPhotoMode:'on',faceReferences:faces});
  ctx.getState().settings.ai.assign.caption='synthetic-caption';
  const disable=()=>ctx.mutate(s=>{s.roles[0][field]='off';});let requests=0,captions=0;
  const mock=t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{if(stage==='request')disable();opts.beforeRequest?.();requests++;if(stage==='image')disable();return image;});
  try{
   await Moments.runNow(momentContext(ctx,{
    modelApi:{call:async(_s,q)=>{if(q.purpose==='caption'){captions++;if(stage==='caption')disable();}else if(stage==='decision')disable();return {message:{content:JSON.stringify(q.purpose==='caption'?{skip:false,text:'图片文案'}:{skip:false,text:'文字日常',imagePrompt:'窗边自拍'})}};}},
    executeAction:(name,args,c)=>{if(stage==='publish'&&args.images.length)disable();return A.execute(name,args,c);}
   }));
   const s=ctx.getState(),label=`${field}/${stage}`;
   assert.equal(s.moments.length,1,label);assert.equal(s.moments[0].content,'文字日常',label);assert.deepEqual(s.moments[0].images,[],label);
   assert.equal(Panel.album(s,ctx.roleId).total,0,label);assert.equal(s.engine.data.actions.roleMedia?.length||0,0,label);
   assert.equal(requests,['decision','request'].includes(stage)?0:1,label);assert.equal(captions,['caption','publish'].includes(stage)?1:0,label);
  }finally{mock.mock.restore();}
 }
});

test('联系人图片三态与固定外貌经过配置保存和备份导入后保持不变，旧备份沿用全局',async()=>{
 for(const imageMode of modes)for(const momentsPhotoMode of modes){
  const ctx=fixture(),appearancePrompt='黑短发微卷，右耳银耳钉';ctx.getState().settings.ai.assign.image='';
  S.apply(ctx.getState(),'role.save',{id:ctx.roleId,appearancePrompt});
  await Panel.act({roleId:ctx.roleId,action:'saveConfiguration',sections:{basic:{imageMode,momentsPhotoMode}}},ctx);
  const restored=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(ctx.getState())},S.initial());
  assert.equal(restored.roles[0].imageMode,imageMode);assert.equal(restored.roles[0].momentsPhotoMode,momentsPhotoMode);assert.equal(restored.roles[0].appearancePrompt,appearancePrompt);
 }
 const ctx=fixture();ctx.getState().settings.ai.assign.image='';
 const backup=S.backupState(ctx.getState());delete backup.roles[0].imageMode;delete backup.roles[0].momentsPhotoMode;
 const restored=S.validateBackup({format:'pipi-phone',version:1,state:backup},S.initial());
 assert.equal(restored.roles[0].imageMode,'global');assert.equal(restored.roles[0].momentsPhotoMode,'global');
});

test('普通生图在发出请求前重新检查联系人权限，撤销后不触发图片请求',async t=>{
 const ctx=fixture();let requests=0;
 t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{ctx.mutate(s=>{s.roles[0].imageMode='off';});opts.beforeRequest?.();requests++;return image;});
 await assert.rejects(R.executeTool('send_photo',{mode:'scene',description:'画一只猫'},ctx),/当前不可用/);
 assert.equal(requests,0);assert.equal(Panel.album(ctx.getState(),ctx.roleId).total,0);
});

for(const path of ['chat','panel'])test(`${path}连拍完成第一张后关闭联系人生图，第二张不再发出请求`,async t=>{
 const ctx=fixture();let requests=0;
 t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{opts.beforeRequest?.();requests++;return image;});
 const mutate=ctx.mutate;ctx.mutate=fn=>{
  const result=mutate(fn);
  if(Panel.album(ctx.getState(),ctx.roleId).total===1)mutate(s=>{s.roles[0].imageMode='off';});
  return result;
 };
 const task=path==='chat'?R.executeTool('send_photo',{mode:'selfie',description:'窗边自拍',count:2},ctx):Panel.act({roleId:ctx.roleId,action:'generatePhoto',prompt:'窗边自拍',count:2},ctx);
 await assert.rejects(task,/当前不可用|关闭图片/);
 assert.equal(requests,1);assert.equal(Panel.album(ctx.getState(),ctx.roleId).total,1);
});

test('两组参考图 0–3 张的所有组合按实际编号分工，空值和重复图片不占位',()=>{
 const Core=require('../lib/engine/photo-core.cjs');
 assert.equal(Core.applyFaceLock("自拍",[undefined,0]),"自拍");
 for(let f=0;f<=3;f++)for(let b=0;b<=3;b++){
  const face=faces.slice(0,f),body=['body1','body2','body3'].slice(0,b);
  const role={faceReferences:['',null,...face],bodyReferences:[' ',...body,'']};
  for(const kind of ['selfie','outfit']){
   const [shot]=Core.buildShotPrompts({role,kind,rawPrompt:kind==='outfit'?'全身穿搭':'近景自拍'});
   assert.deepEqual(shot.references,[...face,...body]);
   assert.deepEqual(shot.faceIndices,face.map((_,i)=>i+1));
   assert.equal(shot.referenceRoles.length,f+b);
   assert.equal(shot.prompt.includes('【出镜人物】参考图1'),!!f);
   assert.equal(shot.prompt.includes('正面特征与面部比例'),!!f);
   assert.doesNotMatch(shot.prompt,/undefined|null|参考图0/);
   shot.referenceRoles.forEach((text,i)=>{
    assert.ok(text.startsWith(i<f?'角色身份':'角色体态'));
    assert.ok(shot.prompt.includes('参考图'+(i+1)+'：'+text));
   });
  }
  const [continued]=Core.buildShotPrompts({role,mode:'edit',sourceImage:'source',userImage:'guest',userText:'一起拍'});
  assert.deepEqual(continued.references,[...face,...body,'source','guest']);
  if(!f)assert.doesNotMatch(continued.prompt,/原始身份|【人物核对】|【出镜人物】/);
 }
 const [same]=Core.buildShotPrompts({role:{faceReferences:['','a','a'],bodyReferences:['b','a']},userText:'一起拍',userImage:'b'});
 assert.deepEqual(same.references,['a','b']);assert.doesNotMatch(same.prompt,/同伴对应/);
});
test('只有身材图的普通画图、自拍和朋友圈保留体态且不锁脸，满配连拍不会追加第九张图',async t=>{
 const calls=[];
 t.mock.method(Providers,'generateImage',async(_s,prompt,opts)=>{calls.push({prompt,refs:opts.references});return image;});
 const ctx=fixture(),r=ctx.getState().roles[0];
 Object.assign(r,{faceReferences:[],bodyReferences:['',...faces]});
 assert.equal(Moments.resolveMomentPhotoKind({kind:'scene',imagePrompt:'全身穿搭'},r),'outfit');
 await A.execute('generate_image',{prompt:'拍你的全身照'},ctx);
 await R.executeTool('send_photo',{mode:'selfie',description:'对镜自拍'},ctx);
 assert.equal(calls.length,2);
 for(const call of calls){
  assert.deepEqual(call.refs,faces);assert.match(call.prompt,/参考图1：角色体态/);
  assert.doesNotMatch(call.prompt,/【人物核对】|【出镜人物】|正面特征与面部比例/);
 }
 const role={...r,faceReferences:faces,bodyReferences:['b1','b2','b3']};
 const shots=require('../lib/engine/photo-core.cjs').buildShotPrompts({role,kind:'outfit',rawPrompt:'合照',count:2,outfitImage:'outfit',userImage:'guest'});
 await Photo.generateRolePhoto(ctx.getState(),role,{plan:{shots,modelImages:{}}});
 assert.equal(calls.length,4);
 for(const call of calls.slice(-2)){
  assert.deepEqual(call.refs,[...faces,'b1','b2','b3','outfit','guest']);
  assert.match(call.prompt,/同伴对应参考图8/);assert.doesNotMatch(call.prompt,/本组首张成片/);
 }
});
