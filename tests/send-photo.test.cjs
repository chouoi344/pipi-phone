'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),Photo=require('../lib/engine/modules/selfie.cjs'),Tools=require('../lib/engine/photo-actions.cjs'),Providers=require('../lib/providers.cjs');
const base=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=','base64'),image='data:image/png;base64,'+base.toString('base64');
const faces=[1,2,3].map(n=>'data:image/png;base64,'+Buffer.concat([base,Buffer.from([n])]).toString('base64'));
function fixture(){
  let state=S.initial();S.apply(state,'role.save',{name:'照片角色',prompt:'本机测试'});S.apply(state,'role.save',{name:'其他角色'});const roleId=state.roles[0].id;
  R.ensure(state);for(const id of ['actions','selfie'])state.settings.modules[id]=R.values(state,id);state.engine.data.selfie={photos:{}};state.roles[0].faceReferences=faces;state.roles[0].appearancePrompt='黑短发';state.settings.ai.sources.push({id:'img-src',name:'隔离图源',baseUrl:'https://isolated.invalid/v1',key:'fixture',builtin:false});state.settings.ai.models.push({id:'fixed-image',sourceId:'img-src',kind:'image',model:'fixed-image'});state.settings.ai.assign.image='fixed-image';
  return {roleId,getState:()=>state,mutate:fn=>{const next=structuredClone(state),value=fn(next);state=next;return {state,value};},getRoleMessage:(role,id)=>state.messages.find(m=>m.roleId===role&&m.id===id)};
}
const run=(f,args,extra={})=>Tools.execute(args,{...f,...extra});
function assertIdentity(prompt){
  const labels=[...prompt.matchAll(/^参考图(\d+)：角色身份：(.+)$/gm)];
  assert.deepEqual(labels.map(m=>Number(m[1])),[1,2,3]);
  assert.match(labels[0][2],/主脸锚点，权重最高.*五官比例/);
  for(const side of labels.slice(1))assert.match(side[2],/补充脸部角度.*五官比例/);
  assert.match(prompt,/参考图1.*脸型.*五官比例/);
  assert.match(prompt,/参考图2、3只补.*脸部角度和遮挡/);
  assert.match(prompt,/人物固定外貌特征：黑短发/);
}

test('canonical photo definition has all five modes and the module advertises only send_photo',()=>{
  const f=fixture(),state=f.getState(),role=state.roles[0];
  assert.deepEqual(Tools.definition.function.parameters.properties.mode.enum,['selfie','outfit','scene','edit','album_reuse']);
  assert.deepEqual(Photo.tools[0].definitions(state,role).map(d=>d.function.name),['send_photo']);assert.equal(Photo.tools[0].availableWhenDisabled,true);
  assert.deepEqual(R.tools(state,role).filter(d=>['send_photo','send_selfie','generate_image','send_image'].includes(d.function.name)).map(d=>d.function.name),['send_photo']);
  const stable=JSON.stringify(R.tools(state,role));state.engine.data.selfie.photos[f.roleId]=[{id:'photo',image}];state.engine.data.actions.roleMedia=[{id:'media',roleId:f.roleId,image}];assert.equal(JSON.stringify(R.tools(state,role)),stable);
  state.settings.modules.actions.allowImages=false;assert.equal(Photo.tools[0].definitions(state,role).length,0);
});

test('私聊拍照按好友选定的画面与比例出图，不转发私聊也不受闲聊词干扰',async t=>{
  const calls=[];
  t.mock.method(Providers,'generateImage',async(_s,prompt,options)=>{options.beforeRequest();calls.push({prompt,...options});return image;});
  const f=fixture();
  await run(f,{mode:'selfie',description:'窗边端着咖啡，全身照，逆光暖色调，复古胶片质感，轻轻回眸',aspectRatio:'3:4'},{imageRequest:{userText:'今天提到的秘密。昨天看了同学的16:9壁纸。来一张自拍'}});
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].references,faces);
  assert.equal(calls[0].size,'1536x2048');
  assert.match(calls[0].prompt,/严格保持参考图1对应人物的长相/);
  assert.match(calls[0].prompt,/窗边端着咖啡，全身照，逆光暖色调，复古胶片质感，轻轻回眸/);
  assert.doesNotMatch(calls[0].prompt,/今天提到的秘密|16:9|同学/);
});

test('selfie/outfit preserve three-view identity, multi-shot continuity, AI instructions and aspect ratio',async t=>{
  const calls=[];t.mock.method(Providers,'generateImage',async(state,prompt,options)=>{options.beforeRequest();calls.push({prompt,...options});return image;});
  for(const mode of ['selfie','outfit']){
    const f=fixture(),userText='私聊暗号蓝莓。拍两张16:9的照片，别微笑，第二张全身';
    const result=await run(f,{mode,description:'窗边生活照片，自然平静不微笑',count:2,mood:'平静',aspectRatio:'3:4',shotPlan:[{framing:'半身',expression:'平静不微笑'},{framing:'全身',expression:'平静不微笑'}]},{imageRequest:{userText}});
    assert.equal(result.count,2);assert.equal(result.sentToChat,true);
    const recent=calls.splice(0);
    assert.equal(recent.length,2);
    assert.deepEqual(recent[0].references,faces);
    assert.deepEqual(recent[1].references,[...faces,image]);
    assert.match(recent[1].prompt,/最后一张.*首张成片.*衣服.*环境/);
    for(const [index,{prompt,size}] of recent.entries()){
      assertIdentity(prompt);
      assert.ok(!prompt.includes('私聊暗号蓝莓'));
      assert.match(prompt,/窗边生活照片，自然平静不微笑/);
      assert.equal(size,'1536x2048');
      const plan=prompt.match(/^本张具体拍摄方案：(.+)$/m);
      assert.ok(plan,'each photo must carry its own shot plan');
      const shot=JSON.parse(plan[1]);
      assert.equal(shot.expression,'平静不微笑');
      if(index===1)assert.equal(shot.framing,'全身');
      else assert.equal(shot.framing,'半身');
    }
    const state=f.getState();assert.equal(state.messages.filter(m=>m.type==='image').length,2);assert.equal(state.engine.data.selfie.photos[f.roleId].length,2);assert.equal(state.engine.data.actions.roleMedia.length,2);
  }
});

test('scene 始终走纯文生图不附私人参考，不受闲聊自拍词或比例词改写',async t=>{
  const seen=[];t.mock.method(Providers,'generateImage',async(state,prompt,options)=>{options.beforeRequest();seen.push({prompt,references:options.references,size:options.size});return image;});
  for(const [description,userText,aspectRatio,expectedSize] of [
    ['画一只猫','昨天看了同学的自拍，给我画一只猫',undefined,'1536x2048'],
    ['一碗红烧肉，色泽红亮、热气腾腾，油光明显','拍张午餐',undefined,'1536x2048'],
    ['盛开着玫瑰花的花园','我以前的照片都是16:9。给我画一张花园。','1:1','2048x2048'],
    ['河畔垂柳，水边有石头','我自拍总拍糊。给我看看河边的树吧。',undefined,'1536x2048'],
    ['照片角色坐在窗边的本人照片','普通画图测试',undefined,'1536x2048']
  ]){
    const f=fixture();await run(f,{mode:'scene',description,...(aspectRatio?{aspectRatio}:{})},{imageRequest:{userText}});
    const {references,prompt,size}=seen.at(-1);
    assert.deepEqual(references,[],description);
    assert.equal(size,expectedSize,description);
    assert.ok(prompt.includes(description),description);
    assert.doesNotMatch(prompt,/黑短发|本机测试|人物固定外貌|角色身份|参考图\d|身份复核|原本的色泽|微微冒热气/);
  }
});

test('selfie/outfit 始终保留本人锁脸与今日穿搭图，不被闲聊转述、路人或衣物词剥离',async t=>{
  const seen=[];
  t.mock.method(Providers,'generateImage',async(_,prompt,opts)=>{seen.push({prompt,...opts});return image;});
  const outfitImg='data:image/png;base64,'+Buffer.concat([base,Buffer.from([9])]).toString('base64');
  for(const [mode,description,userText] of [
    ['selfie','公园长椅旁微笑站着，远处有个路人经过','拍一张你在公园里散步的照片'],
    ['selfie','我站在河边，柳树旁边微笑。','同学上次说“只拍猫”，但我想看你的自拍。'],
    ['selfie','我站在河边，柳树旁边微笑。','上一张只拍风景。这回记得把你拍进去。'],
    ['outfit','穿着今天的白衬衫坐在咖啡馆，45度轻轻回眸，开心地笑着','暗号海盐。拍张今天穿搭给我看']
  ]){
    const f=fixture(),s=f.getState();
    s.settings.timezone='UTC';
    s.settings.modules.schedule={enabled:true};
    s.settings.modules.selfie.useScheduleOutfit=true;
    s.engine.data.schedule={days:{[f.roleId]:{day:new Date().toISOString().slice(0,10),outfits:{outdoor:{description:'白衬衫和牛仔裤',image:outfitImg}},slots:[{start:'00:00',end:'23:59',restType:'none',activity:'喝咖啡',scene:'咖啡馆',mood:'轻松',outfitType:'outdoor'}]}}};
    await run(f,{mode,description},{imageRequest:{userText}});
    const shot=seen.pop();
    assert.deepEqual(shot.references,[...faces,outfitImg],description);
    assertIdentity(shot.prompt);
    assert.ok(shot.prompt.includes(description),description);
    assert.doesNotMatch(shot.prompt,/暗号海盐|只拍猫|不夸张咧嘴或露齿/);
  }
});

test('第 8 站：发圈出镜类型完全按好友选定执行，不再按画面词强行改判',async t=>{
  const life=require('../lib/engine/modules/life-moments.cjs');
  const f=fixture(),role=f.getState().roles[0];
  for(const [kind,description,expected] of [
    ['scene','窗前穿深绿毛衣的我端着白色马克杯，头微微偏向左边。','scene'],
    ['scene','我端着咖啡靠在窗边，穿深绿色毛衣，清晨客厅的自然光','scene'],
    ['food','我捧着刚出炉的可颂笑得很开心','food'],
    ['selfie','我在窗前手拿咖啡，只有我一个人，其他人不要入镜','selfie'],
    ['outfit','本人倚在摩托车旁，身后是荒无人烟的公路，正面全身照。','outfit'],
    ['outfit','今天拍的公园空镜，没有人物','outfit'],
    ['selfie','只拍无人的公路','selfie'],
    [undefined,'荒无人烟的公路，空镜。','scene']
  ]){
    const auto=life.resolveMomentPhotoKind({kind,imagePrompt:description},role);
    assert.equal(auto,expected,description);
  }
});

test('重发旧照不因闲聊里出现“不要第一张”而拦截好友选中的第二张',async t=>{
  t.mock.method(Providers,'generateImage',()=>assert.fail('reuse must not generate'));
  const f=fixture(),s=f.getState();
  const img1='data:image/png;base64,'+Buffer.concat([base,Buffer.from([11])]).toString('base64');
  const img2='data:image/png;base64,'+Buffer.concat([base,Buffer.from([12])]).toString('base64');
  s.engine.data.selfie.photos[f.roleId]=[
    {id:'photo-1',image:img1,groupId:'group-a',photoIndex:1,groupCount:2},
    {id:'photo-2',image:img2,groupId:'group-a',photoIndex:2,groupCount:2}
  ];
  const userText='刚才那组照片里，不要第一张，把第二张再发给我吧。';
  for(const args of [
    {mode:'album_reuse',groupId:'group-a',photoIndex:2},
    {mode:'album_reuse',photoIndex:2},
    {mode:'album_reuse',sourceMediaId:'photo-2'}
  ]){
    const result=await run(f,args,{imageRequest:{userText}});
    assert.equal(result.resent,true);
    assert.equal(result.photoId,'photo-2');
    assert.equal(f.getState().messages.at(-1).content,img2);
  }
});

test('主脸文件缺失时不以身材图、头像或其他脸图替代，也不发无参考请求',async t=>{
  const f=fixture(),role=f.getState().roles[0];
  role.avatar=image;role.faceReferences=['/api/media/'+'a'.repeat(64)+'.png',faces[1]];role.bodyReferences=[faces[2]];
  let delivered=0,calls=0;
  t.mock.method(Providers,'request',async()=>{calls++;throw new Error('unexpected provider request');});
  await assert.rejects(Photo.generateRolePhoto(f.getState(),role,{kind:'selfie',prompt:'我的照片，窗边喝咖啡',onPhoto:()=>delivered++}),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
  assert.equal(delivered,0);assert.equal(calls,0);
  role.faceReferences=[];
  const [shot]=Photo.buildPhotoPlan(f.getState(),role,{kind:'selfie',prompt:'近景'}).shots;
  assert.deepEqual(shot.references,[faces[2]]);
  assert.doesNotMatch(shot.prompt,/严格保持参考图|身份复核/);
});

test('edit uses only its selected original, requires a real reference, supports uploaded images, album media and snippets',async t=>{
  const seen=[];t.mock.method(Providers,'generateImage',async(state,prompt,options)=>{options.beforeRequest();seen.push({prompt,...options});return image;});
  const original=n=>'data:image/png;base64,'+Buffer.concat([base,Buffer.from([n])]).toString('base64');
  const sources={upload:image,media:original(4),snippet:original(5),group:original(6)};
  for(const [source,expected] of Object.entries(sources)){
    const f=fixture(),s=f.getState();
    S.message(s,s.roles[0],'user',sources.snippet,'image',{status:'sent',meta:{caption:'蓝色背景里的小猫'}});
    const message=S.message(s,s.roles[0],'user',image,'image',{status:'pending',meta:{caption:'刚上传的照片'}});
    s.engine.data.actions.roleMedia=[{id:'own-media',roleId:f.roleId,image:sources.media,prompt:'旧画面'}];
    s.engine.data.selfie.photos[f.roleId]=[1,2].map(n=>({id:'old-photo-'+n,groupId:'old-group',photoIndex:n,image:n===1?original(7):sources.group}));
    const imageRequest={userText:'只把猫背后的蓝色改成红色',userImage:image,sourceMessageId:message.id};
    const args={mode:'edit',description:'背景改红色',...(source==='media'?{sourceMediaId:'own-media'}:source==='snippet'?{targetSnippet:'蓝色背景里的小猫'}:source==='group'?{groupId:'old-group',photoIndex:2}:{})};
    const result=await run(f,args,{imageRequest,targetId:message.id});assert.equal(result.count,1);
    const call=seen.at(-1);
    assert.equal(call.requireReference,true);
    assert.deepEqual(call.references,[expected],source);
    assert.match(call.prompt,/^参考图1：.*来源.*保留未要求调整的主体与细节/m);
    assert.match(call.prompt,/以参考图1为改图来源，仅按本次要求调整，保留未要求改变的主体与细节/);
    assert.match(call.prompt,/背景改红色/);
    assert.doesNotMatch(call.prompt,/参考图2|黑短发|角色身份|身份复核/);
  }
});

test('album reuse sends role album media, photo IDs, old group ordinal and current conversation images without generation',async t=>{
  t.mock.method(Providers,'generateImage',()=>assert.fail('reuse must not generate'));
  for(const source of ['media','photo','group','message','selected-message']){
    const f=fixture(),s=f.getState();s.settings.ai.assign.image='';s.engine.data.actions.roleMedia=[{id:'album',roleId:f.roleId,image,prompt:'旧画面'}];s.engine.data.selfie.photos[f.roleId]=[1,2].map(n=>({id:'photo-'+n,image,groupId:'group',photoIndex:n,groupCount:2}));
    const message=S.message(s,s.roles[0],'user',image,'image',{status:'sent',meta:{caption:'收藏的蓝猫',thumb:image}});
    const args={mode:'album_reuse',target:null,...(source==='photo'?{description:null}:{}),...(source==='media'?{sourceMediaId:'album'}:source==='photo'?{sourceMediaId:'photo-1'}:source==='group'?{groupId:'group',photoIndex:2}:source==='selected-message'?{sourceMediaId:message.id}:{messageId:message.id})};
    const result=await run(f,args);assert.equal(result.resent,true);assert.equal(result.count,1);assert.equal(f.getState().messages.at(-1).content,image);if(source==='group')assert.equal(result.photoId,'photo-2');if(source==='message')assert.equal(f.getState().messages.at(-1).meta.caption,'收藏的蓝猫');
  }
});

test('ambiguous or absent snippet returns candidates before waiting or generation; foreign, expired and deleted sources are rejected',async t=>{
  t.mock.method(Providers,'generateImage',()=>assert.fail('invalid source must not generate'));
  const f=fixture(),s=f.getState();for(let i=0;i<2;i++)S.message(s,s.roles[0],'user',image,'image',{status:'sent',meta:{caption:'猫'}});
  const result=await run(f,{mode:'edit',description:'改背景',targetSnippet:'猫'},{startPhoto:()=>assert.fail('candidates must not queue')});assert.equal(result.candidates.length,2);
  assert.deepEqual(await run(f,{mode:'edit',description:'改背景',targetSnippet:'没有这张图'},{startPhoto:()=>assert.fail('missing source must not queue')}),{candidates:result.candidates});
  s.engine.data.actions.roleMedia=[{id:'foreign',roleId:s.roles[1].id,image}];await assert.rejects(run(f,{mode:'edit',description:'改图',sourceMediaId:'foreign'}),/当前好友/);
  const foreign=S.message(s,s.roles[1],'user',image,'image',{status:'sent'});await assert.rejects(run(f,{mode:'edit',description:'改图',messageId:foreign.id}),/本会话/);
  s.messages[0].meta.expired={kind:'image'};await assert.rejects(run(f,{mode:'edit',description:'改图',messageId:s.messages[0].id}),{code:'MEDIA_EXPIRED'});
  await assert.rejects(run(f,{mode:'edit',description:'改图'},{imageRequest:{imageExpired:true,userImage:''},startPhoto:()=>assert.fail('expired explicit quote must not select another image')}),{code:'MEDIA_EXPIRED'});
  await assert.rejects(run(f,{mode:'edit',description:'改图'},{imageRequest:{userImage:image,sourceMessageId:'deleted'}}),/不可用/);
});

test('startPhoto returns pending before generation and its child later delivers a real photo without a second tool or waiting write',async t=>{
  const f=fixture();let perform,options,calls=0;
  t.mock.method(Providers,'generateImage',async(state,prompt,opts)=>{opts.beforeRequest();calls++;return image;});
  const result=await run(f,{mode:'selfie',description:'窗边自拍',waitText:'等我拍给你。'},{startPhoto:(worker,settings)=>{perform=worker;options=settings;return {pending:true,photoJobId:'job'};},beforeImageGeneration:()=>assert.fail('canonical must use runtime job waiting delivery')});
  assert.deepEqual(result,{pending:true,photoJobId:'job'});assert.deepEqual(options,{waitText:'等我拍给你。',kind:'selfie',protectedAsset:true,count:1});assert.equal(calls,0);assert.equal(f.getState().messages.length,0);
  const completed=await perform(f);assert.equal(completed.count,1);assert.equal(calls,1);assert.equal(f.getState().messages.at(-1).type,'image');
});

test('partial failures keep the first real photo, cancellation prevents late writes, and permission revocation blocks delivery',async t=>{
  let calls=0;t.mock.method(Providers,'generateImage',async(state,prompt,opts)=>{opts.beforeRequest();if(++calls===2)throw Error('second image failed');return image;});
  const partial=fixture();await assert.rejects(run(partial,{mode:'selfie',description:'两张照片',count:2}),error=>error.message==='second image failed'&&error.photoCount===1);assert.equal(partial.getState().messages.filter(m=>m.type==='image').length,1);
  for(const reason of ['abort','friend','global','source']){
    const f=fixture(),controller=new AbortController(),source=S.message(f.getState(),f.getState().roles[0],'user',image,'image',{status:'sent'});
    t.mock.method(Providers,'generateImage',async(state,prompt,opts)=>{opts.beforeRequest();if(reason==='abort')controller.abort();else f.mutate(s=>{if(reason==='friend')s.roles[0].imageMode='off';if(reason==='global')s.settings.modules.actions.allowImages=false;if(reason==='source')s.messages=s.messages.filter(m=>m.id!==source.id);});return image;});
    await assert.rejects(run(f,{mode:'edit',description:'改背景',messageId:source.id},{signal:controller.signal}));assert.equal(f.getState().messages.filter(m=>m.sender==='assistant').length,0);assert.equal(f.getState().engine.data.actions.roleMedia?.length||0,0);
  }
});

test('disabled daily selfie still allows scene, edit and reuse, while image permissions block every canonical mode',async t=>{
  t.mock.method(Providers,'generateImage',async(state,prompt,opts)=>{opts.beforeRequest();return image;});
  const f=fixture();f.getState().settings.modules.selfie.enabled=false;
  await assert.rejects(run(f,{mode:'selfie',description:'自拍'}),/自拍已关闭/);await assert.rejects(run(f,{mode:'outfit',description:'穿搭'}),/自拍已关闭/);
  await run(f,{mode:'scene',description:'画一只猫'});await run(f,{mode:'edit',description:'改背景',target:'latest_image'});await run(f,{mode:'album_reuse',description:''});
  for(const mode of modesForTest())for(const scope of ['friend','global']){const blocked=fixture();if(scope==='friend')blocked.getState().roles[0].imageMode='off';else blocked.getState().settings.modules.actions.allowImages=false;await assert.rejects(run(blocked,{mode,description:'画面'}),/当前不可用/);}
});
test('send_photo hides hollow button when no image model and no reusable photos, and exposes slim schema otherwise',()=>{
  for(const enabled of [false,true])for(const modelReady of [false,true]){
    const f=fixture(),state=f.getState(),role=state.roles[0];state.settings.modules.selfie.enabled=enabled;state.settings.ai.assign.image=modelReady?'fixed-image':'';
    const tools=Photo.tools[0].definitions(state,role);
    if(!modelReady){
      assert.equal(tools.length,0,'hollow send_photo button must be hidden when no model and no photos');
      state.engine.data.selfie.photos[f.roleId]=[{id:'new-photo',image}];
      const reuseTools=Photo.tools[0].definitions(state,role);
      assert.equal(reuseTools.length,1);
      assert.deepEqual(reuseTools[0].function.parameters.properties.mode.enum,['album_reuse']);
      assert.deepEqual(Object.keys(reuseTools[0].function.parameters.properties).sort(),['messageId','mode','sourceMediaId','targetSnippet']);
      const before=JSON.stringify(R.tools(state,role));
      state.engine.data.actions.roleMedia=[{id:'new-media',roleId:f.roleId,image}];
      assert.equal(JSON.stringify(R.tools(state,role)),before);
    }else{
      const expected=enabled?['selfie','outfit','scene','edit','album_reuse']:['scene','edit','album_reuse'];
      assert.deepEqual(tools[0].function.parameters.properties.mode.enum,expected);
      for(const removed of ['shotPlan','mood','groupId','photoIndex','target'])assert.equal(tools[0].function.parameters.properties[removed],undefined);
      const before=JSON.stringify(R.tools(state,role));
      state.engine.data.selfie.photos[f.roleId]=[{id:'new-photo',image}];state.engine.data.actions.roleMedia=[{id:'new-media',roleId:f.roleId,image}];assert.equal(JSON.stringify(R.tools(state,role)),before);
    }
  }
});

test('an older chat image selected by ID is resolved through the exact role reader and keeps its thumbnail',async t=>{
  t.mock.method(Providers,'generateImage',()=>assert.fail('history reuse must not generate'));
  const f=fixture(),state=f.getState(),original=S.message(state,state.roles[0],'user',image,'image',{status:'sent',meta:{caption:'更早的原图',thumb:image}});let reads=0;
  for(let i=0;i<40;i++)S.message(state,state.roles[0],'user','后续聊天 '+i);
  const result=await run(f,{mode:'album_reuse',description:'',sourceMediaId:original.id},{getState:()=>({...f.getState(),messages:[]}),getRoleMessage:(roleId,id)=>{reads++;assert.equal(roleId,f.roleId);return f.getRoleMessage(roleId,id);}});
  const sent=f.getState().messages.find(m=>m.id===result.messageId);assert.equal(sent.content,image);assert.equal(sent.meta.thumb,image);assert.equal(sent.meta.caption,'更早的原图');assert(reads>0);
});

test('a requested group photo uses this turn\'s user image and rejects its removal before an async worker starts',async t=>{
  const f=fixture(),state=f.getState(),original=S.message(state,state.roles[0],'user',image,'image',{status:'pending'});let perform,received;
  t.mock.method(Providers,'generateImage',async(s,prompt,options)=>{received=options;options.beforeRequest();return image;});
  const args={mode:'selfie',description:'两个人一起拍合影',withUserImage:true},extra={targetId:original.id,imageRequest:{userText:'用我这张图一起拍合照',userImage:image,sourceMessageId:original.id}};
  await run(f,args,extra);assert.deepEqual(received.references.slice(0,3),faces);assert(received.references.includes(image));
  await run(f,args,{...extra,startPhoto:worker=>{perform=worker;return {pending:true,photoJobId:'hold'};}});
  f.mutate(s=>{s.messages=s.messages.filter(m=>m.id!==original.id);});await assert.rejects(perform({...f,...extra}),{code:'MEDIA_EXPIRED'});
});
function modesForTest(){return Tools.definition.function.parameters.properties.mode.enum;}

test('本人入镜统一带脸、身材和穿搭，自拍和全身照参考图顺序相同',()=>{
  const core=require('../lib/engine/photo-core.cjs'),role={name:'角色',faceReferences:['face'],bodyReferences:['body']};
  for(const kind of ['selfie','outfit']){
    const [shot]=core.buildShotPrompts({role,kind,rawPrompt:'窗边照片',userText:'照片',count:1,stitchSchedule:true,outfitImage:'outfit',userImage:'user'});
    assert.deepEqual(shot.references,['face','body','outfit','user']);
    assert.equal(shot.referenceRoles.length,4);
  }
});

test('旧自拍入口通过异步照片队列立即返回',async t=>{
  const f=fixture();
  let queued;
  const result=await Photo.tools[0].execute('send_selfie',{kind:'selfie',prompt:'窗边自拍'},{...f,startPhoto:(operation,options)=>{queued={operation,options};return {pending:true};}});
  assert.deepEqual(result,{pending:true});assert.equal(queued.options.kind,'selfie');
  assert.equal(f.getState().messages.length,0);
});
