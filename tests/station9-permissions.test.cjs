// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),J=require('../lib/engine/scheduler.cjs');
const Media=require('../lib/media-store.cjs'),Providers=require('../lib/providers.cjs');
const MemoryStore=require('../lib/engine/memory-store.cjs');
const MomentJobs=require('../lib/engine/chat-moment-jobs.cjs'),Actions=require('../lib/engine/actions.cjs');
const PhotoActions=require('../lib/engine/photo-actions.cjs');

const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC';
const AT=Date.parse('2032-03-15T12:00:00Z');

function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-s9-test-'));
  t.after(()=>{
    try{MemoryStore.close(dataDir);}catch{}
    fs.rmSync(dataDir,{recursive:true,force:true});
  });
  const s=S.initial();
  s.settings.timezone='Asia/Shanghai';
  S.apply(s,'role.save',{name:'小暖',outreachEnabled:true});
  S.apply(s,'role.save',{name:'阿明',outreachEnabled:true});
  s.settings.ai.sources.push({id:'img-src',name:'隔离图源',kind:'image',key:'k',baseUrl:'https://isolated.invalid/v1'});
  s.settings.ai.models.push({id:'img-mod',sourceId:'img-src',kind:'image',model:'mock-img'});
  s.settings.ai.assign.image='img-mod';
  const role=s.roles[0],other=s.roles[1];
  role.faceReferences=[Media.saveImage(dataDir,PNG)];
  const ctxFor=(ids,extra={})=>({
    kind:'chat',liveChat:true,targetId:ids.at(-1),liveRequestIds:new Set(ids),
    roleId:role.id,dataDir,now:()=>AT,scheduler:J,
    roleMessage:(rid,id)=>s.messages.find(m=>m.roleId===rid&&m.id===id),
    readPrivateMessages:rid=>s.messages.filter(m=>m.roleId===rid),
    getState:()=>s,mutate:fn=>({value:fn(s),state:s}),...extra
  });
  return {s,role,other,dataDir,ctxFor};
}

test('9.1 删除提醒不再用死句子拦截：自然口语、同名按 ID、语音与好友自建提醒均可按选定 ID 删除',async t=>{
  const cases=[
    ['刚吃过药了，那个不用提醒了','text',true],
    ['把吃药提醒删掉，谢谢！','text',true],
    ['删掉第一个吧','text',true],
    ['帮我把晚上那个取消掉','voice',true],
    ['我感冒已经完全好啦','text',false]
  ];
  for(const [text,type,userRequested] of cases){
    const f=fixture(t);
    const job=J.add(f.s,f.role.id,{note:userRequested?'准时吃药':'问问感冒好点没',userRequested,schedule:{type:'daily',time:'21:00'}},AT);
    const keep=J.add(f.s,f.role.id,{note:'准时吃药',userRequested:true,schedule:{type:'daily',time:'09:00'}},AT);
    const m=S.message(f.s,f.role,'user',type==='voice'?'':text,type,{status:'pending',createdAt:AT,...(type==='voice'&&{meta:{transcript:text}})});
    const res=await R.executeTool('future_task',{action:'delete',id:job.id},f.ctxFor([m.id]));
    assert.deepEqual(res,{deleted:true},text);
    assert.deepEqual(J.list(f.s,f.role.id).map(j=>j.id),[keep.id],text);
  }
  // 好友可在自身提醒轮删除自己安排的非用户提醒
  const f=fixture(t);
  const selfJob=J.add(f.s,f.role.id,{note:'问问晚饭吃了没',userRequested:false,schedule:{type:'daily',time:'19:00'}},AT);
  assert.deepEqual(await R.executeTool('future_task',{action:'delete',id:selfJob.id},f.ctxFor([],{kind:'reminder',liveChat:false,targetId:undefined,jobId:'other-job'})),{deleted:true});
});

test('9.1 删除提醒守住硬底线：后台/转发/撤回/纯图/空轮次/跨好友/关闭开关均禁止删除用户提醒',async t=>{
  for(const mode of ['reminder','outreach','outreachTicket','jobId','forwarded','recalled','emptyLive','imageOnly','crossRole','disabled']){
    const f=fixture(t);
    const owner=mode==='crossRole'?f.other.id:f.role.id;
    const job=J.add(f.s,owner,{note:'准时吃药',userRequested:true,schedule:{type:'daily',time:'12:30'}},AT);
    if(mode==='disabled')R.apply(f.s,'actions',{allowReminders:false});
    const meta=mode==='forwarded'?{forwardedFromRole:f.other.id}:mode==='recalled'?{kind:'recalled'}:undefined;
    const msgType=mode==='imageOnly'?'image':'text';
    const msg=S.message(f.s,f.role,'user',mode==='imageOnly'?PNG:'删除吃药提醒',msgType,{status:'pending',createdAt:AT,meta});
    const extra={
      ...(mode==='reminder'&&{kind:'reminder',liveChat:false,targetId:undefined,liveRequestIds:new Set()}),
      ...(mode==='outreach'&&{kind:'outreach',liveChat:false,outreach:{id:'o1'},targetId:undefined,liveRequestIds:new Set()}),
      ...(mode==='outreachTicket'&&{outreachTicket:{key:'k'}}),
      ...(mode==='jobId'&&{jobId:'j1'}),
      ...(mode==='emptyLive'&&{liveRequestIds:new Set()})
    };
    await assert.rejects(R.executeTool('future_task',{action:'delete',id:job.id},f.ctxFor([msg.id],extra)),/确认|不存在|不可用/,mode);
    assert.equal(J.list(f.s,owner).length,1,mode);
  }
});

test('9.2 私聊引用照片发朋友圈去掉死句子核对：任意自然说法放行引用原图，并允许改发纯文字或新拍图',async t=>{
  const f=fixture(t);
  const url=Media.saveImage(f.dataDir,PNG);
  const orig=S.message(f.s,f.role,'user',url,'image',{status:'sent',createdAt:AT-5000});
  const quote=S.quote(f.s,f.role.id,orig.id);
  for(const text of ['发吧！','别忘了把这张发朋友圈','不用修图直接发朋友圈吧','把这张猫猫照发朋友圈吧','发朋友圈的时候配这张图吧']){
    const msg=S.message(f.s,f.role,'user',text,'text',{status:'pending',createdAt:AT,meta:{quote}});
    const ctx=f.ctxFor([msg.id],{userText:text});
    const def=Actions.definitions(f.s,f.role,false,false,ctx).find(d=>d.function.name==='post_moment');
    const props=def.function.parameters.properties;
    assert.equal(props.albumPhoto?.enum?.length,1,text);
    assert.ok(props.photo,'引图同时仍保留可选新拍图');
    assert.deepEqual(def.function.parameters.required,['text'],'不强制要求必填 albumPhoto');
    assert.equal(MomentJobs.selection(f.s,f.role,ctx,{text:'晒图',albumPhoto:props.albumPhoto.enum[0]}).image,url,text);
    assert.deepEqual(MomentJobs.selection(f.s,f.role,ctx,{text:'改发纯文字'}),{},text);
    assert.deepEqual(MomentJobs.selection(f.s,f.role,ctx,{text:'改拍新图',photo:'scene',imagePrompt:'晚霞'}),{photo:'scene'},text);
    assert.throws(()=>MomentJobs.selection(f.s,f.role,ctx,{text:'冲突',albumPhoto:props.albumPhoto.enum[0],photo:'scene'}),/只能选择一种/);
  }
});

test('9.2 私聊引用照片守住硬底线：未引用/多图歧义/表情/转发/撤回/过期/伪造预览/跨好友/已遗忘/关闭配图均不暴露 albumPhoto',async t=>{
  for(const mode of ['unquoted','twoQuotes','sticker','forwardedSource','forwardedQuote','recalledSource','recalledQuote','expired','forgedPreview','otherRole','forgotten','photoOff','outreach']){
    const f=fixture(t);
    const url=Media.saveImage(f.dataDir,PNG);
    const otherUrl=Media.saveImage(f.dataDir,'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC');
    const origRole=mode==='otherRole'?f.other:f.role;
    const origMeta=mode==='sticker'?{stickerId:'s1'}:mode==='forwardedSource'?{forwardedFromRole:f.other.id}:mode==='forgotten'?{caption:'我喜欢紫桃冰沙'}:{};
    const orig=S.message(f.s,origRole,'user',url,'image',{status:'sent',createdAt:AT-5000,meta:origMeta});
    const orig2=S.message(f.s,f.role,'user',otherUrl,'image',{status:'sent',createdAt:AT-4000});
    let quote=mode==='unquoted'?undefined:mode==='otherRole'?{messageId:orig.id,sender:'user',type:'image',image:url}:S.quote(f.s,f.role.id,orig.id);
    if(mode==='forgedPreview')quote={...quote,image:otherUrl};
    if(mode==='recalledSource')orig.meta.kind='recalled';
    if(mode==='expired')orig.meta.expired={kind:'image'};
    if(mode==='photoOff')f.role.momentsPhotoMode='off';
    if(mode==='forgotten'){
      const seed=S.message(f.s,f.role,'user','我喜欢紫桃冰沙','text',{status:'sent',createdAt:AT-7000});
      const mem=await R.executeTool('memorize_memory',{memoryType:'PREFERENCE',content:'用户喜欢紫桃冰沙'},f.ctxFor([seed.id]));
      assert.equal(mem.saved,true);
      MemoryStore.setCardStatus(f.dataDir,f.s,f.role.id,mem.memoryId,{status:'forgotten'});
    }
    const msgMeta={...(quote&&{quote}),...(mode==='forwardedQuote'&&{forwardedFromRole:f.other.id}),...(mode==='recalledQuote'&&{kind:'recalled'})};
    const m1=S.message(f.s,f.role,'user','把这张照片发到朋友圈','text',{status:'pending',createdAt:AT,meta:msgMeta});
    const ids=[m1.id];
    if(mode==='twoQuotes'){
      const m2=S.message(f.s,f.role,'user','还有这张','text',{status:'pending',createdAt:AT+1000,meta:{quote:S.quote(f.s,f.role.id,orig2.id)}});
      ids.push(m2.id);
    }
    const ctx=f.ctxFor(ids,{userText:'把这张照片发到朋友圈',...(mode==='outreach'&&{liveChat:false,outreach:{id:'o1'}})});
    assert.equal(MomentJobs.quotedPhoto(f.s,f.role,ctx),undefined,mode);
    const def=Actions.definitions(f.s,f.role,false,false,ctx).find(d=>d.function.name==='post_moment');
    assert.equal(def?.function?.parameters?.properties?.albumPhoto,undefined,mode);
  }
});

test('9.3 用你的照片拍合影去掉死词表：问句、带“不/没/别”、加地点或简短答应均可正常合影',async t=>{
  const f=fixture(t);
  let calls=0;
  t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{calls++;opts.beforeRequest?.([]);return PNG;});
  const userImg=Media.saveImage(f.dataDir,PNG);
  for(const text of ['能不能用这张和我拍张合影呀？','好久没合照了，用这张拍一张呗','用我这张照片拍张我们在海边看日落的合影吧','这张不错，拿来跟你在咖啡馆合个影','别忘了把我画帅一点，我们拍个合照','好呀！']){
    const msg=S.message(f.s,f.role,'user',text,'text',{status:'pending',createdAt:AT,meta:{image:userImg}});
    const before=calls;
    await PhotoActions.execute({mode:'selfie',description:'海边合影',withUserImage:true},f.ctxFor([msg.id],{imageRequest:{userText:text,userImage:userImg,sourceMessageId:msg.id}}));
    assert.equal(calls,before+1,text);
  }
});

test('9.3 合影守住硬底线：缺图/过期/转发/表情/撤回/已遗忘/后台任务/关闭自拍均在排队前拦截且 0 次生图',async t=>{
  for(const mode of ['noImage','expired','forwarded','sticker','recalled','forgotten','outreach','selfieOff','midRecall']){
    const f=fixture(t);
    let calls=0,started=0;
    const userImg=Media.saveImage(f.dataDir,PNG);
    if(mode==='selfieOff')R.apply(f.s,'selfie',{enabled:false});
    const meta=mode==='forwarded'?{image:userImg,forwardedFromRole:f.other.id}
      :mode==='sticker'?{image:userImg,stickerId:'s1'}
      :mode==='recalled'?{kind:'recalled'}
      :mode==='expired'?{expired:{kind:'image'}}
      :mode==='forgotten'?{image:userImg,caption:'我喜欢紫桃冰沙'}
      :mode==='noImage'?undefined
      :{image:userImg};
    const msg=S.message(f.s,f.role,'user','一起拍张合影吧','text',{status:'pending',createdAt:AT,meta});
    if(mode==='forgotten'){
      const seed=S.message(f.s,f.role,'user','我喜欢紫桃冰沙','text',{status:'sent',createdAt:AT-7000});
      const mem=await R.executeTool('memorize_memory',{memoryType:'PREFERENCE',content:'用户喜欢紫桃冰沙'},f.ctxFor([seed.id]));
      assert.equal(mem.saved,true);
      MemoryStore.setCardStatus(f.dataDir,f.s,f.role.id,mem.memoryId,{status:'forgotten'});
    }
    t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{
      if(mode==='midRecall')msg.meta.kind='recalled';
      opts.beforeRequest?.([]);
      calls++;
      return PNG;
    });
    const imageRequest=mode==='noImage'?{userText:'一起拍张合影吧',userImage:'',sourceMessageId:''}
      :mode==='expired'?{userText:'一起拍张合影吧',userImage:'',imageExpired:true,sourceMessageId:msg.id}
      :{userText:'一起拍张合影吧',userImage:userImg,sourceMessageId:msg.id,forwarded:mode==='forwarded',sticker:mode==='sticker'};
    const startPhoto=mode==='midRecall'?undefined:()=>{started++;return {pending:true};};
    const ctx=f.ctxFor([msg.id],{imageRequest,startPhoto,...(mode==='outreach'&&{outreach:{id:'o1'},liveChat:false})});
    await assert.rejects(PhotoActions.execute({mode:'selfie',description:'一起拍合影',withUserImage:true},ctx),/图片|过期|表情包|转发|撤回|主动|自拍/,mode);
    assert.equal(calls,0,mode);
    if(mode!=='midRecall')assert.equal(started,0,mode);
  }
});

test('第 9 站复审回归：9.1 outreach 纵深拦截自建提醒 + 连发末条撤回仍保留前条有效授权',async t=>{
  const f=fixture(t);
  const selfJob=J.add(f.s,f.role.id,{note:'问问晚饭',userRequested:false,schedule:{type:'daily',time:'19:00'}},AT);
  const uJob=J.add(f.s,f.role.id,{note:'吃药',userRequested:true,schedule:{type:'daily',time:'20:00'}},AT);
  const m1=S.message(f.s,f.role,'user','把吃药提醒删了吧','text',{status:'pending',createdAt:AT});
  const m2=S.message(f.s,f.role,'user','哦对了','text',{status:'pending',createdAt:AT+1000});
  await assert.rejects(R.executeTool('future_task',{action:'delete',id:selfJob.id},f.ctxFor([m1.id],{outreach:{id:'o1'},outreachTicket:{key:'k'}})),{code:'TOOL_UNAVAILABLE'});
  assert.equal(J.list(f.s,f.role.id).length,2);
  // 末条 targetId 撤回变成 system，但同轮前条 m1 仍有效
  m2.sender='system';m2.meta={kind:'recalled'};
  assert.deepEqual(await R.executeTool('future_task',{action:'delete',id:uJob.id},f.ctxFor([m1.id,m2.id])),{deleted:true});
  assert.deepEqual(J.list(f.s,f.role.id).map(j=>j.id),[selfJob.id]);
});

test('第 9 站复审回归：9.2 空串 albumPhoto 拒绝 + postKey 命名空间隔离不撞车',async t=>{
  const f=fixture(t);
  const url=Media.saveImage(f.dataDir,PNG);
  const orig=S.message(f.s,f.role,'user',url,'image',{status:'sent',createdAt:AT-5000});
  const quote=S.quote(f.s,f.role.id,orig.id);
  const msg=S.message(f.s,f.role,'user','发两条圈','text',{status:'pending',createdAt:AT,meta:{quote}});
  const ctx=f.ctxFor([msg.id],{userText:'发两条圈'});
  assert.throws(()=>MomentJobs.selection(f.s,f.role,ctx,{text:'hi',albumPhoto:''}),/不可用/);
  const aid=MomentJobs.quotedPhoto(f.s,f.role,ctx).id;
  assert.ok(aid);
  // 同批中 text 恰好等于 albumPhoto ID 时，postPolicies 绝不污染 albumPhoto 调用
  const Pipeline=require('../lib/engine/pipeline.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');
  f.s.settings.ai.sources.push({id:'chat-src',name:'模拟对话',kind:'chat',key:'k',baseUrl:'https://isolated.invalid/v1'});
  f.s.settings.ai.models.push({id:'chat-mod',sourceId:'chat-src',kind:'chat',model:'mock-chat',capabilities:['text','tool_use'],maxContextTokens:128000});
  f.s.settings.ai.assign.chat='chat-mod';
  t.mock.method(Catalog,'resolveCapacity',async()=>({value:128000}));
  let step=0;
  t.mock.method(Providers,'request',async()=>{
    step++;
    if(step===1)return {choices:[{message:{role:'assistant',content:null,tool_calls:[
      {id:'c1',type:'function',function:{name:'post_moment',arguments:JSON.stringify({text:aid,albumPhoto:aid})}},
      {id:'c2',type:'function',function:{name:'post_moment',arguments:JSON.stringify({text:aid,photo:'scene',imagePrompt:'晚霞'})}}
    ]}}]};
    return {choices:[{message:{role:'assistant',content:'发好了'}}]};
  });
  const executed=[];
  await Pipeline.run({
    roleId:f.role.id,targetId:msg.id,liveChat:true,liveRequestIds:new Set([msg.id]),userText:'发两条圈',
    roleMessage:ctx.roleMessage,dataDir:f.dataDir,now:()=>AT,
    getState:()=>f.s,mutate:fn=>({value:fn(f.s),state:f.s}),
    tools:()=>Actions.definitions(f.s,f.role,false,false,ctx),
    executeTool:async(_name,args)=>{executed.push(args);return {ok:true,momentId:'m-'+executed.length};}
  });
  assert.equal(executed.length,2);
  assert.equal(executed[0].albumPhoto,aid);assert.equal(executed[0].photo,undefined);
  assert.equal(executed[1].photo,'scene');assert.equal(executed[1].albumPhoto,undefined);
});

test('第 9 站复审回归：9.3 非自拍模式拒 withUserImage、坏原文件排队前报错、跨角色与撤回引用句拦截',async t=>{
  const f=fixture(t);
  let calls=0,started=0;
  t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{opts.beforeRequest?.([]);calls++;return PNG;});
  const userImg=Media.saveImage(f.dataDir,PNG);
  const msg=S.message(f.s,f.role,'user','合影','text',{status:'pending',createdAt:AT,meta:{image:userImg}});
  const startPhoto=()=>{started++;return {pending:true};};
  for(const mode of ['scene','edit','album_reuse']){
    await assert.rejects(R.executeTool('send_photo',{mode,description:'海边合影',withUserImage:true},f.ctxFor([msg.id],{startPhoto,imageRequest:{userText:'合影',userImage:userImg,sourceMessageId:msg.id,requestMessageId:msg.id}})),{code:'TOOL_ARGUMENT_INVALID'},mode);
  }
  // 坏磁盘原文件必须在 startPhoto 之前报 422 IMAGE_REFERENCE_UNAVAILABLE
  const broken='/api/media/'+'f'.repeat(64)+'.png';
  await assert.rejects(PhotoActions.execute({mode:'selfie',description:'合影',withUserImage:true,waitText:'稍等'},f.ctxFor([msg.id],{startPhoto,imageRequest:{userText:'合影',userImage:broken,userModelImage:PNG}})),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
  // 宽松 getRoleMessage 返回跨角色消息时仍被拦在 startPhoto 之前
  const foreignMsg=S.message(f.s,f.other,'user',userImg,'image',{status:'sent',createdAt:AT-1000});
  await assert.rejects(PhotoActions.execute({mode:'selfie',description:'合影',withUserImage:true},f.ctxFor([msg.id],{startPhoto,getRoleMessage:(_rid,id)=>f.s.messages.find(m=>m.id===id),imageRequest:{userText:'合影',userImage:userImg,sourceMessageId:foreignMsg.id}})),{code:'MEDIA_EXPIRED'});
  assert.equal(started,0);assert.equal(calls,0);
  // 生成中途引用消息本身被撤回（即使原图消息仍在）也必须在提交前中止
  const orig=S.message(f.s,f.role,'user',userImg,'image',{status:'sent',createdAt:AT-5000});
  const quoteMsg=S.message(f.s,f.role,'user','拍合影','text',{status:'pending',createdAt:AT,meta:{quote:S.quote(f.s,f.role.id,orig.id)}});
  t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{
    quoteMsg.meta.kind='recalled';
    opts.beforeRequest?.([]);
    calls++;
    return PNG;
  });
  await assert.rejects(PhotoActions.execute({mode:'selfie',description:'合影',withUserImage:true},f.ctxFor([quoteMsg.id],{imageRequest:{userText:'拍合影',userImage:userImg,sourceMessageId:orig.id,requestMessageId:quoteMsg.id}})),{code:'MEDIA_EXPIRED'});
  assert.equal(calls,0);
});

for(const [name,setup,expectedCalls,check] of [
  ['自拍+尾随表情包选中自拍',(f,u1,u2)=>[
    S.message(f.s,f.role,'user',u1,'image',{status:'pending',createdAt:AT}),
    S.message(f.s,f.role,'user',u2,'image',{status:'pending',createdAt:AT+100,meta:{stickerId:'s1'}}),
    S.message(f.s,f.role,'user','用我刚发的自拍合影','text',{status:'pending',createdAt:AT+200})
  ],1,r=>assert.ok(r.lastRefs.includes(r.u1))],
  ['旧失效引用+新自拍以新自拍为准',(f,u1,u2)=>{
    const badOrig=S.message(f.s,f.role,'user',u2,'image',{status:'sent',createdAt:AT-5000,meta:{forwardedFromRole:f.other.id}});
    return [
      S.message(f.s,f.role,'user','旧图','text',{status:'pending',createdAt:AT,meta:{quote:S.quote(f.s,f.role.id,badOrig.id)}}),
      S.message(f.s,f.role,'user',u1,'image',{status:'pending',createdAt:AT+100}),
      S.message(f.s,f.role,'user','算了用这张新的合影','text',{status:'pending',createdAt:AT+200})
    ];
  },1,r=>assert.ok(r.lastRefs.includes(r.u1))],
  ['quote.type=image 省略 preview 仍解析原图',(f,u1)=>{
    const orig=S.message(f.s,f.role,'user',u1,'image',{status:'sent',createdAt:AT-5000});
    return [S.message(f.s,f.role,'user','用这张合影','text',{status:'pending',createdAt:AT,meta:{quote:{messageId:orig.id,sender:'user',type:'image'}}})];
  },1,r=>assert.ok(r.lastRefs.includes(r.u1))],
  ['伪造 quote.image 与原图不一致拒绝',(f,u1,u2)=>{
    const orig=S.message(f.s,f.role,'user',u1,'image',{status:'sent',createdAt:AT-5000});
    return [S.message(f.s,f.role,'user','用这张合影','text',{status:'pending',createdAt:AT,meta:{quote:{messageId:orig.id,sender:'user',type:'image',image:u2}}})];
  },0,r=>assert.ok(r.lastToolErr)],
  ['inline data URL 原图与外部化 /api/media 引用哈希一致时正常放行',(f,u1)=>{
    const orig=S.message(f.s,f.role,'user',PNG,'image',{status:'sent',createdAt:AT-5000});
    return [S.message(f.s,f.role,'user','用这张合影','text',{status:'pending',createdAt:AT,meta:{quote:{messageId:orig.id,sender:'user',type:'image',image:u1}}})];
  },1,r=>assert.ok(r.lastRefs.includes(PNG))]
])test('第 9 站复审回归：9.3 Runtime '+name,async t=>{
  const Runtime=require('../lib/engine/runtime.cjs'),Catalog=require('../lib/engine/model-catalog.cjs');
  const PNG2='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC';
  const f=fixture(t);
  R.apply(f.s,'waiting',{enabled:false});
  R.apply(f.s,'segments',{enabled:false});
  f.s.settings.ai.sources.push({id:'chat-src',name:'模拟对话',kind:'chat',key:'k',baseUrl:'https://isolated.invalid/v1'});
  f.s.settings.ai.models.push({id:'chat-mod',sourceId:'chat-src',kind:'chat',model:'mock-chat',capabilities:['text','image','tool_use'],maxContextTokens:128000});
  f.s.settings.ai.assign.chat='chat-mod';
  t.mock.method(Catalog,'resolveCapacity',async()=>({value:128000}));
  const u1=Media.saveImage(f.dataDir,PNG),u2=Media.saveImage(f.dataDir,PNG2);
  const msgs=setup(f,u1,u2);
  let step=0,genCalls=0,lastRefs=null,lastToolErr='';
  t.mock.method(Providers,'generateImage',async(_s,_p,opts)=>{genCalls++;lastRefs=opts.references;opts.beforeRequest?.([]);return PNG;});
  t.mock.method(Providers,'request',async(_c,_url,{body})=>{
    step++;
    if(step===1)return {choices:[{message:{role:'assistant',content:null,tool_calls:[{id:'p1',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'selfie',description:'合影',withUserImage:true})}}]}}]};
    const toolMsg=body.messages.findLast(m=>m.role==='tool');
    if(toolMsg){const parsed=JSON.parse(toolMsg.content);if(parsed.ok===false)lastToolErr=parsed.error||'';}
    return {choices:[{message:{role:'assistant',content:'好的'}}]};
  });
  const rt=Runtime.create({getState:()=>f.s,mutate:fn=>({value:fn(f.s),state:f.s}),dataDir:f.dataDir,now:()=>AT});
  try{
    for(const m of msgs)rt.enqueue(f.role.id,m.id);
    const last=msgs.at(-1);
    const deadline=Date.now()+4000;
    while((rt.isBusy(f.role.id)||f.s.messages.find(m=>m.id===last.id)?.status==='pending'||Object.values(f.s.engine.data.execution?.runs||{}).some(r=>(r.photoJobs||[]).some(j=>j.status==='pending')))&&Date.now()<deadline)await new Promise(r=>setTimeout(r,20));
    await new Promise(r=>setTimeout(r,50));
    assert.equal(genCalls,expectedCalls);
    check({genCalls,lastRefs,lastToolErr,u1,u2});
  }finally{await rt.close();}
});
