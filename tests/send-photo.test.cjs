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

test('私聊只说来一张全身照时，角色未重复景别也能按主脸出图且不转发私聊',async t=>{
  const calls=[];
  t.mock.method(Providers,'generateImage',async(_s,prompt,options)=>{options.beforeRequest();calls.push({prompt,...options});return image;});
  const f=fixture();
  await run(f,{mode:'selfie',description:'窗边端着咖啡'},{imageRequest:{userText:'今天提到的秘密。来一张全身照'}});
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].references,faces);
  assert.match(calls[0].prompt,/严格保持参考图1对应人物的长相/);
  assert.match(calls[0].prompt,/"framing":"全身"/);
  assert.doesNotMatch(calls[0].prompt,/今天提到的秘密|来一张全身照/);
});

test('selfie/outfit preserve three-view identity, multi-shot continuity, explicit user instructions and aspect ratio',async t=>{
  const calls=[];t.mock.method(Providers,'generateImage',async(state,prompt,options)=>{options.beforeRequest();calls.push({prompt,...options});return image;});
  for(const mode of ['selfie','outfit']){
    const f=fixture(),userText='拍两张3:4的照片，别微笑，第二张全身';
    const result=await run(f,{mode,description:'窗边生活照片',count:2,mood:'平静',aspectRatio:'3:4'},{imageRequest:{userText}});
    assert.equal(result.count,2);assert.equal(result.sentToChat,true);
    const recent=calls.splice(0);
    assert.equal(recent.length,2);
    assert.deepEqual(recent[0].references,faces);
    assert.deepEqual(recent[1].references,[...faces,image]);
    assert.match(recent[1].prompt,/最后一张.*首张成片.*衣服.*环境/);
    for(const [index,{prompt,size}] of recent.entries()){
      assertIdentity(prompt);
      assert.ok(!prompt.includes(userText));
      assert.match(prompt,/窗边生活照片/);
      assert.equal(size,'1536x2048');
      const plan=prompt.match(/^本张具体拍摄方案：(.+)$/m);
      assert.ok(plan,'each photo must carry its own shot plan');
      const shot=JSON.parse(plan[1]);
      assert.match(shot.expression,/不微笑/);
      if(index===1)assert.equal(shot.framing,'全身');
      else assert.notEqual(shot.framing,'全身');
    }
    const state=f.getState();assert.equal(state.messages.filter(m=>m.type==='image').length,2);assert.equal(state.engine.data.selfie.photos[f.roleId].length,2);assert.equal(state.engine.data.actions.roleMedia.length,2);
  }
});

test('scene has no private identity references for objects, food, strangers or a no-person request; mistaken own portrait still locks faces',async t=>{
  const seen=[];t.mock.method(Providers,'generateImage',async(state,prompt,options)=>{options.beforeRequest();seen.push({prompt,references:options.references});return image;});
  for(const description of ['画一只猫','一碗牛肉面','画一位陌生人的肖像','不要人物，拍窗边的花','照片角色，画你喜欢的猫','照片角色坐在窗边的本人照片']){
    const f=fixture();await run(f,{mode:'scene',description});
    const own=description.includes('本人照片'),{references,prompt}=seen.at(-1);
    assert.deepEqual(references,own?faces:[]);
    if(own)assertIdentity(prompt);
    else assert.doesNotMatch(prompt,/黑短发|本机测试|人物固定外貌|角色身份|参考图\d|身份复核/);
  }
});

test('私聊自拍、发圈和现拍发圈共用出镜判断，旁人不入镜仍保留本人',async t=>{
  const life=require('../lib/engine/modules/life-moments.cjs'),seen=[];
  t.mock.method(Providers,'generateImage',async(_,prompt,opts)=>{seen.push({prompt,...opts});return image;});
  for(const [kind,description,expectRole] of [
    ['scene','窗前穿深绿毛衣的我端着白色马克杯，头微微偏向左边。',true],
    ['scene','我端着咖啡靠在窗边，穿深绿色毛衣，清晨客厅的自然光',true],
    ['scene','A photo of me holding coffee in my kitchen.',true],
    ['selfie','我在窗前手拿咖啡，只有我一个人，其他人不要入镜',true],
    ['selfie','一个人的照片，路人别入镜',true],
    ['selfie','只有我，别让其他人入镜',true],
    ['selfie','窗边自拍，旁人不要入镜，别拍路人',true],
    ['outfit','本人倚在摩托车旁，身后是荒无人烟的公路，正面全身照。',true],
    ['scene','我站在无人的街道上，手拿咖啡。',true],
    ['outfit','本人骑车到无人区，靠在摩托车旁，全身照。',true],
    ['selfie','本人站在窗前，窗外没有人。',true],
    ['selfie','我站在路边，身后有一辆无人驾驶汽车。',true],
    ['selfie','本人自拍，背景里没有人。',true],
    ['selfie','我站在无人区的公路上，背景不要人。',true],
    ['selfie','我站在天台，背景里不要任何人。',true],
    ['selfie','本人在窗边，背景是没有人经过的街道。',true],
    ['selfie','只有我一个人，拍一张自拍，身后不要有人。',true],
    ['selfie','我站在无人的天台上，周围一个人都没有。',true],
    ['selfie','只拍无人的公路',false],
    ['selfie','不要自拍，拍一张无人的街道',false],
    ['selfie','不要自拍，拍一张荒无人烟的荒野',false],
    ['outfit','无人区的公路，画面里一个人都没有。',false],
    ['outfit','我不入镜，只拍无人区里的朋友。',false],
    ['scene','荒无人烟的公路，空镜。',false],
    ['scene','我和朋友同框，身后有路人',true],
    ['scene','公园里远处一名陌生男生在拍照，树下有一只猫',false],
    ['scene','我在楼下拍下穿着蓝衣服的路人',false],
    ['scene','小猫趴在落地镜旁边睡着了',false],
    ['scene','桌上的穿搭杂志和一朵花',false],
    ['scene','只拍衣服，我的新穿搭摆放在桌上',false],
    ['selfie','只拍同事的正脸，穿着西装，站在窗前',false],
    ['selfie','我不入镜，拍一位陌生人的肖像',false],
    ['scene','我拍下的街边小猫',false],
    ['selfie','窗外的树和无人空镜',false]
  ]){
    const f=fixture(),role=f.getState().roles[0];
    const auto=life.resolveMomentPhotoKind({kind,imagePrompt:description},role);
    assert.equal(['selfie','outfit'].includes(auto),expectRole,description);
    await run(f,{mode:kind,description});
    await Photo.generateRolePhoto(f.getState(),role,{kind:auto,prompt:description});
    await Photo.generateRolePhoto(f.getState(),role,{kind,prompt:description,source:'chat-moment'});
    for(const shot of seen.splice(0)){
      assert.deepEqual(shot.references,expectRole?faces:[],description);
      if(expectRole){
        assertIdentity(shot.prompt);
        assert.doesNotMatch(shot.prompt,/人物不入镜。/);
        assert.match(shot.prompt,/脸部轮廓、下巴形状、双眼间距和口鼻位置/);
        assert.deepEqual(shot.requiredReferences,faces);
      }else assert.doesNotMatch(shot.prompt,/人物固定外貌|参考图\d|身份复核/);
    }
  }
});

test('私聊对背景的要求不覆盖本人出镜，空镜和只拍他人的要求仍优先',async t=>{
  const calls=[];
  t.mock.method(Providers,'generateImage',async(_,prompt,opts)=>{calls.push({prompt,refs:opts.references});return image;});
  for(const [userText,expected] of [
    ['发一张你的自拍，背景不要有人',true],
    ['拍你站在无人的公路边的全身照',true],
    ['你站在没有人的小巷里，背景不要有人',true],
    ['不要自拍，拍一张无人的街道',false],
    ['只拍无人的公路',false],
    ['不要人物，只拍背景',false],
    ['背景没有人，只拍朋友，你不要入镜',false],
    ['你站在荒无人烟的公路上这张不要了，改拍空镜',false]
  ]){
    await run(fixture(),{mode:'outfit',description:'本人靠在摩托车旁，背景里没有人。'},
      {imageRequest:{userText:'暗号海盐。'+userText}});
    const sent=calls.pop();
    assert.deepEqual(sent.refs,expected?faces:[],userText);
    assert.doesNotMatch(sent.prompt,/暗号海盐/);
    if(expected)assertIdentity(sent.prompt);
  }
});

test('每张独立判断是否出镜，不把同组首张陌生人照片当作本人的连续照',async t=>{
  const f=fixture(),seen=[];
  t.mock.method(Providers,'generateImage',async(_,prompt,opts)=>{seen.push({prompt,refs:opts.references});return image;});
  await Photo.generateRolePhoto(f.getState(),f.getState().roles[0],{source:'chat',count:3,kind:'selfie',
    userText:'第一张只拍路人，第二张你自己，其他人不要入镜，第三张空镜',prompt:'傍晚的公园'});
  assert.deepEqual(seen.map(item=>item.refs),[[],faces,[]]);
  assert.doesNotMatch(seen[0].prompt,/人物不入镜|人物固定外貌/);
  assert.doesNotMatch(seen[1].prompt,/组照衔接/);
  assert.match(seen[2].prompt,/人物不入镜/);
});

test('主脸文件缺失时不以身材图、头像或其他脸图替代，也不发无参考请求',async t=>{
  const f=fixture(),role=f.getState().roles[0];
  role.avatar=image;role.faceReferences=['/api/media/'+'a'.repeat(64)+'.png',faces[1]];role.bodyReferences=[faces[2]];
  let delivered=0,calls=0;
  t.mock.method(Providers,'request',async()=>{calls++;throw new Error('unexpected provider request');});
  await assert.rejects(Photo.generateRolePhoto(f.getState(),role,{kind:'scene',prompt:'我的照片，窗边喝咖啡',onPhoto:()=>delivered++}),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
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
