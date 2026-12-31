// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),Providers=require('../lib/providers.cjs'),Receipts=require('../lib/image-receipt.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),E=require('../lib/engine/execution.cjs'),R=require('../lib/engine/registry.cjs');
const H=require('../lib/engine/tool-history.cjs'),Receipt=require('../lib/engine/tool-receipt.cjs');
const at=Date.parse('2026-12-12T15:00:00+08:00'),text='今天有人比我更不想回家。';
const image=c=>'/api/media/'+c.repeat(64)+'.png';
const post=(args,id='post')=>({id,type:'function',function:{name:'post_moment',arguments:JSON.stringify(args)}});
const selfie={text,photo:'selfie'};
const jobs=s=>Object.values(E.data(s).runs).flatMap(r=>r.momentJobs||[]);
const actions=s=>E.data(s).actions.filter(a=>a.name==='post_moment');
const pick=tools=>tools.find(t=>t.function.name==='post_moment')?.function.parameters.properties;
async function wait(predicate){
  for(let i=0;i<1200;i++){if(predicate())return;await delay(5);}
  assert.fail('等待本机替身超时');
}
function fixture(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-chat-moment-'));
  let s=S.initial(),runtime,clock=at;
  R.ensure(s);s.settings.timezone='Asia/Shanghai';
  for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))s.settings.modules[m.id]={...R.values(s,m.id),enabled:false};
  for(const id of ['actions','selfie','schedule'])s.settings.modules[id]={...R.values(s,id),enabled:true};
  Object.assign(s.settings.modules.schedule,{injectIntoChat:false,chatChangeEnabled:false,autoGenerate:false});
  for(const name of ['阿禾','小雨'])S.apply(s,'role.save',{name,voiceMode:'off',momentsAutoEnabled:false});
  const roleId=s.roles[0].id,ai=s.settings.ai;
  s.roles[0].faceReferences=[image('e')];s.roles[1].faceReferences=[image('f')];
  ai.sources.push({id:'mock',name:'替身',baseUrl:'https://isolated.invalid/v1',key:'SYNTHETIC'});
  ai.models.push({id:'camera',kind:'image',model:'camera',sourceId:'mock'});ai.assign.image='camera';
  const slot={startAt:at-3600000,endAt:at+3600000,activity:'在公园牵狗散步',scene:'草地',phone:'free'};
  const plan={timelineVersion:2,day:'2026-12-12',outfit:'浅蓝夹克',slots:[
    {...slot,activity:'上午咖啡',startAt:at-7200000,endAt:slot.startAt},slot,
    {...slot,activity:'晚上回家',startAt:slot.endAt,endAt:at+7200000}
  ]};
  s.engine.data.schedule={days:{[roleId]:plan}};
  s.engine.data.actions.roleMedia=['auto','invite'].map((id,i)=>({id:'old-media-'+id,roleId,prompt:'旧咖啡摘要',image:image(i?'b':'a'),publicEligible:true}));
  s.engine.data.selfie={photos:{[roleId]:[{id:'old-photo',groupId:'old-group',brief:'旧咖啡摘要',image:image('a'),kind:'selfie'}]}};
  const responses=[],requests=[],shots=[],snapshots=new Map(),config={id:'mock',sourceId:'mock',model:'mock',maxContextTokens:128000,capabilities:['text','tool_use']};
  const getState=()=>structuredClone(s);
  const mutate=fn=>{
    const next=getState(),value=fn(next);
    const stage=jobs(next)[0]?.stage;
    if(stage&&!snapshots.has(stage))snapshots.set(stage,structuredClone(next));
    f.beforeCommit?.(next);s=next;f.afterCommit?.(next);return {value,state:getState()};
  };
  const modelApi={resolve:()=>config,call:async(_,r)=>{
    const messages=await r.prepareMessages(config,r.messages);r.beforeRequest?.();
    requests.push({messages,tools:r.tools,choice:r.toolChoice});
    const response=responses.shift()||{content:'说到哪儿啦？'};
    if(typeof response.tool_calls==='function')response.tool_calls=response.tool_calls(pick(r.tools));
    return {model:config,modelId:config.id,message:{role:'assistant',...response}};
  }};
  const f={roleId,getState,mutate,requests,shots,snapshots,dataDir,
    get state(){return s;},get runtime(){return runtime;},setTime:time=>clock=time,
    generate:async()=>image(shots.length===1?'c':'d'),
    async chat(calls,content='发条带图的朋友圈吧。',meta={},type='text'){
      if(calls)responses.push({content:'我已经发好了。',tool_calls:calls},{content:'等我一下呀。'});
      const target=mutate(st=>S.message(st,S.role(st,roleId),'user',content,type,{status:'pending',createdAt:clock,meta})).value;
      runtime.enqueue(roleId,target.id);await wait(()=>!runtime.isBusy(roleId));
      const run=Object.values(E.data(s).runs).find(r=>r.targetId===target.id);
      assert.equal(run?.status,'completed',run?.error);return target;
    },
    async settle(){await wait(()=>!runtime.backgroundBusy);},
    async restart(copy){await runtime.close();s=structuredClone(copy);E.recover(s);start();await runtime.tick();await f.settle();}
  };
  t.mock.method(Providers,'request',async()=>assert.fail('不能请求外部服务'));
  t.mock.method(Providers,'generateImage',async(_,prompt,opts)=>{
    opts.beforeRequest?.();shots.push({prompt,refs:opts.references});return f.generate(opts);
  });
  const start=()=>runtime=Runtime.create({getState,mutate,dataDir,modelApi,now:()=>clock});
  start();
  t.after(async()=>{await runtime.close();require('../lib/engine/memory-store.cjs').close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});});
  return f;
}
const priorText='早晨的咖啡刚刚好。';
function seedAutomaticPost(f,content=priorText){
  f.state.moments.push({id:'automatic',authorId:f.roleId,content,opportunityKey:'breakfast',
    visibility:'all',images:[],createdAt:at-3600000,likes:[],comments:[],mentions:[]});
}
// Fix the model's choice. A change of wording must not change whether
// a valid post_moment call runs. A request alone never creates a post.
for(const [request,meta] of [
  ['把上一条原文再发一遍。'],
  ['麻烦你把刚刚那条动态再贴一次，字别改。'],
  ['能把上一条动态原文再发一次吗？'],
  ['Please repost your last moment verbatim.'],
  ['把你上次发的这条朋友圈一字不改再发一次。'],
  ['重发一下刚才那条朋友圈吧。'],
  ['请把上一条动态按原文再发一遍。'],
  ['麻烦你把上次那条朋友圈再发一下。'],
  ['不要配图，把刚才的朋友圈原样再发一遍。'],
  ['那条朋友圈，按原文发。'],
  ['那条朋友圈原文是你上次发的。'],
  ['我没有让你重发那条朋友圈。'],
  ['我不希望你重发朋友圈。'],
  ['请把这条朋友圈再发一次给我看看。'],
  ['这是我昨天重发的朋友圈。'],
  ['我已经重发过朋友圈了。'],
  ['不重发朋友圈。'],
  ['我没说要重发朋友圈。'],
  ['她让我重发朋友圈。'],
  ['我在考虑重发朋友圈。'],
  ['明天我自己重发朋友圈。'],
  ['他昨天说要重发朋友圈。'],
  ['重发朋友圈的事明天再说。'],
  ['不重新发朋友圈了。'],
  ['你重发一下上一条朋友圈吧。'],
  ['请把那条动态原文再发一遍吧。'],
  ['重发那条朋友圈。'],
  ['请把原文再发一次到朋友圈。'],
  ['帮我重发一下昨天那条动态。'],
  ['你把今天那条朋友圈原封不动再发一遍。'],
  ['我想让你把刚才发的朋友圈原样再发一次。'],
  ['我说的是刚才朋友圈的原文，发给我。'],
  ['再发一条新的朋友圈吧。'],
  ['发条关于咖啡的朋友圈。'],
  ['如果把上次那条朋友圈再发一次呢？'],
  ['不要把刚才那条朋友圈原文再发一次。'],
  ['那条朋友圈再发一次。算了，不用了。'],
  ['那条朋友圈重发给我看看。'],
  ['她说“把那条朋友圈原文再发一次”。'],
  ['把你上次发的这条朋友圈一字不改再发一次。',{forwardedFromRole:'other'}],
  ['再发一次这条消息。',{quote:{content:'把朋友圈原文再发一次',type:'text',messageId:'old'}}]
])test('聊天中由模型选择重新发表文字，措辞不决定结果 '+request+(meta?'（带上下文）':''),async t=>{
  const f=fixture(t);seedAutomaticPost(f);
  await f.chat(null,request,meta);
  await f.settle();
  assert.deepEqual(f.state.moments.map(m=>m.content),[priorText]);
  assert.equal(actions(f.state).length,0);
  assert.ok(pick(f.requests[0].tools));
  await f.chat([post({text:priorText}),post({text:priorText},'again')],request,meta);
  await f.settle();
  assert.deepEqual(f.state.moments.map(m=>m.content),[priorText,priorText]);
  assert.equal(f.state.moments[0].id,'automatic');
  assert.equal(f.state.moments[0].opportunityKey,'breakfast');
  assert.equal(f.state.moments[1].opportunityKey,undefined);
  assert.equal(actions(f.state).length,1);
  assert.equal(actions(f.state)[0].result.momentId,f.state.moments[1].id);
  assert.equal(f.requests.length,3);assert.equal(f.shots.length,0);
});
test('聊天中同一动作不重复写入，下一轮新的工具调用可以发表相同文字',async t=>{
  const f=fixture(t);seedAutomaticPost(f);
  for(const [message,count] of [['请把之前那条朋友圈原样再发一遍。',2],['发一条朋友圈。',3],['上一条朋友圈再发一次。',4]]){
    await f.chat([post({text:priorText})],message);await f.settle();
    assert.equal(f.state.moments.length,count,message);
    assert.equal(new Set(f.state.moments.map(m=>m.id)).size,count);
  }
  assert.equal(f.shots.length,0);
});
test('同一轮模型选择发表两条不同正文，分别按动作执行',async t=>{
  const f=fixture(t),another='刚刚开始下雨了。';seedAutomaticPost(f);
  f.state.moments.push({...f.state.moments[0],id:'second',content:another,opportunityKey:'rain',createdAt:at-7200000});
  await f.chat([post({text:priorText}),post({text:another},'second')],'把早上那两条动态再贴一次。');
  await f.settle();
  assert.deepEqual(f.state.moments.map(m=>m.content),[priorText,another,priorText,another]);
  assert.deepEqual(actions(f.state).map(a=>a.result.momentId),f.state.moments.slice(2).map(m=>m.id));
});
test('语音转写的重发请求在重启、丢回执重试后只发布一次',async t=>{
  const f=fixture(t);seedAutomaticPost(f);
  await f.chat([post({text:priorText})],'[语音]',{transcript:'把上一条朋友圈再发一次。'},'voice');
  await f.settle();assert.equal(f.state.moments.length,2);
  const row=actions(f.state)[0];assert.equal(row.result.momentId,f.state.moments[1].id);
  await f.restart(f.state);
  const again=await E.execute('post_moment',{text:priorText},{roleId:f.roleId,executionId:row.runId,getState:f.getState,mutate:f.mutate,opSeq:{post_moment:1}},()=>assert.fail('不应重复提交'));
  assert.deepEqual(again,row.result);assert.equal(f.state.moments.length,2);
  assert.equal(f.requests.length,2);assert.equal(f.shots.length,0);
});
test('明确要求重发也不能跳过敏感信息保护',async t=>{
  const f=fixture(t),content='密码是 PipiTest42。';seedAutomaticPost(f,content);
  await f.chat([post({text:content})],'请把上条朋友圈原样再发一次。');await f.settle();
  assert.deepEqual(f.state.moments.map(m=>m.content),[content]);assert.equal(f.shots.length,0);
});
test('普通聊天没有发圈动作时，不读取公开分享的记忆检查材料，不增加请求',async t=>{
  const store=require('../lib/engine/memory-store.cjs'),f=fixture(t);
  const read=t.mock.method(store,'cardContents');
  await f.chat(null,'周末想去吃火锅。');
  await f.settle();
  assert.equal(read.mock.callCount(),0);
  assert.equal(f.requests.length,1);
  assert.equal(f.shots.length,0);
  assert.equal(f.state.moments.length,0);
  assert.equal(f.state.messages.filter(m=>m.sender==='assistant').length,1);
});
test('聊天要求配图发圈，正文和配图描述与普通私聊相同仍只生成和发布一次',async t=>{
  const f=fixture(t),body='今天下班去吃了火锅。',description='桌上的番茄火锅';
  await f.chat([post({text:body,photo:'food',imagePrompt:description})],body+description+'，帮我发条带图的朋友圈。');
  await f.settle();
  assert.equal(f.shots.length,1);
  assert.deepEqual(f.state.moments.map(m=>m.content),[body]);
  assert.equal(f.state.moments[0].images.length,1);
});
test('A 聊天继续，自拍只用当前活动，成片只发动态并入相册',async t=>{
  const f=fixture(t),gate=Promise.withResolvers();
  f.generate=()=>gate.promise;
  try{
    const target=await f.chat([post(selfie)]);
    assert.ok(pick(f.requests[0].tools).photo);
    assert.equal(f.requests[1].choice,'none');
    assert.match(JSON.stringify(f.requests[1]),/还没发出/);
    assert.equal(actions(f.state)[0].result.pending,true);
    await wait(()=>f.shots.length);
    assert.equal(f.state.moments.length,0);assert.equal(f.state.engine.data.selfie.photos[f.roleId].length,1);
    assert.match(f.shots[0].prompt,/公园牵狗散步/);assert.match(f.shots[0].prompt,/浅蓝夹克/);
    assert.doesNotMatch(f.shots[0].prompt,/上午咖啡|晚上回家|旧咖啡摘要|发条带图/);
    assert.deepEqual(f.shots[0].refs,[image('e')]);
    await f.chat(null,'聊点别的吧');
    assert.equal(f.state.messages.filter(m=>m.sender==='assistant').length,2);
    assert.ok(!f.state.messages.some(m=>m.content.includes('已经发好了')));
    gate.resolve(image('c'));await f.settle();
    assert.deepEqual(f.state.moments.map(m=>m.images),[[image('c')]]);
    assert.ok(!f.state.messages.some(m=>m.type==='image'));
    assert.equal(f.state.engine.data.selfie.photos[f.roleId].length,2);
    const media=f.state.engine.data.actions.roleMedia.at(-1);
    assert.equal(media.publicEligible,false);assert.equal(media.photoId,f.state.engine.data.selfie.photos[f.roleId].at(-1).id);
    assert.match(JSON.stringify(H.messages(f.state,target)),/已发表/);
  }finally{gate.resolve(image('c'));}
});
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC';
function publicPicture(f){
  const url=require('../lib/media-store.cjs').saveImage(f.dataDir,png);
  f.state.moments.push({id:'earlier',authorId:f.roleId,visibility:'all',content:'那年夏天',images:[url],image:url,createdAt:at-60000,likes:[],comments:[]});
  return url;
}
function chooseOld(properties){
  const albumPhoto=properties.albumPhoto?.enum[0]||'missing';
  return [post({text,albumPhoto})];
}
const otherPng='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC';
function quotedPicture(f,sender='assistant',type='image'){
  const url=require('../lib/media-store.cjs').saveImage(f.dataDir,otherPng);
  const source=S.message(f.state,f.state.roles[0],sender,type==='image'?url:'刚才拍的',type,
    {createdAt:at-1000,status:'sent',meta:type==='image'?{}:{image:url}});
  return {url,source,quote:S.quote(f.state,f.roleId,source.id)};
}
test('未引用时即使有旧动态，也不给旧照候选，不能沿用旧图号',async t=>{
  const f=fixture(t);publicPicture(f);
  for(const request of ['发条朋友圈吧','用以前的照片发朋友圈吧','再发条动态吧']){
    const start=f.requests.length;
    await f.chat(chooseOld,request);
    assert.equal(pick(f.requests[start].tools).albumPhoto,undefined);
  }
  assert.equal(f.state.moments.length,1);assert.equal(f.shots.length,0);
  await f.chat([post({text})],'发条朋友圈吧');
  assert.equal(f.state.moments.length,2);assert.deepEqual(f.state.moments[1].images,[]);
});
for(const [sender,request,type] of [
  ['assistant','把这张照片发到朋友圈'],['user','把这张照片发到朋友圈'],
  ['assistant','把这张照片发到朋友圈，配文你自己写。'],['user','你就用这张图发个朋友圈吧'],
  ['assistant','就用这张发圈'],['user','发一条朋友圈吧','text'],
  ['user','请把我发给你的这张照片发到朋友圈，文案随你。']
])test('只提供本轮引用原图 '+sender+' '+request,async t=>{
  const f=fixture(t),old=publicPicture(f),{url,quote}=quotedPicture(f,sender,type);
  f.state.settings.ai.assign.image='';
  f.state.settings.modules.selfie.useScheduleOutfit=false;
  await f.chat(chooseOld,request,{quote});
  const props=pick(f.requests[0].tools);
  assert.equal(props.albumPhoto.enum.length,1);
  assert.equal(props.photo,undefined);
  assert.doesNotMatch(JSON.stringify(props),/旧咖啡摘要|那年夏天|\/api\/media\/|old-media|data:image/);
  assert.deepEqual(f.state.moments.map(m=>m.image),[old,url]);
  assert.equal(f.shots.length,0);assert.equal(jobs(f.state).length,0);
  assert.equal(f.requests.length,2);
  assert.ok(!JSON.stringify(f.requests[1].messages).includes(props.albumPhoto.enum[0]));
  await f.chat([post({text:'换个说法',albumPhoto:props.albumPhoto.enum[0]})],'再发一条朋友圈吧');
  assert.equal(pick(f.requests[2].tools).albumPhoto,undefined);
  assert.equal(f.state.moments.length,2);
});
test('引用的那句与补充文案一起连发时只取当轮指定原图',t=>{
  const f=fixture(t),{url,quote}=quotedPicture(f),role=f.state.roles[0];
  const rows=['把这张照片发到朋友圈','文案你自己决定。'].map((content,i)=>S.message(f.state,role,'user',content,'text',{meta:i?{}:{quote}}));
  const ctx={userText:rows.map(row=>row.content).join('\n'),roleMessage:(rid,id)=>f.state.messages.find(m=>m.roleId===rid&&m.id===id),
    liveRequestIds:new Set(rows.map(m=>m.id)),dataDir:f.dataDir,liveChat:true};
  const jobs=require('../lib/engine/chat-moment-jobs.cjs');
  assert.equal(jobs.quotedPhoto(f.state,role,ctx).image,url);
  rows[0].meta.kind='recalled';
  assert.equal(jobs.quotedPhoto(f.state,role,ctx),undefined);
});

test('同一次引用换配文也只能发布一次，之后用户仍可明确引用',async t=>{
  const f=fixture(t),{url,quote}=quotedPicture(f);
  await f.chat(p=>[...chooseOld(p),post({text:'第二个文案',albumPhoto:p.albumPhoto.enum[0]},'second')],'用这张发圈吧',{quote});
  assert.deepEqual(f.state.moments.map(m=>m.image),[url]);
  await f.chat(p=>[post({text:'换个角度看落日。',albumPhoto:p.albumPhoto.enum[0]})],'再用这张发个朋友圈',{quote});
  assert.equal(f.state.moments.length,2);
});
for(const mode of ['他人转发','配图关闭','原图已删','原图失效','原图撤回','其他好友','伪造预览','新旧同时选'])test('引用无效时不代发 '+mode,async t=>{
  const f=fixture(t),old=publicPicture(f),{source,quote}=quotedPicture(f);
  if(mode==='其他好友')source.roleId=f.state.roles[1].id;
  if(mode==='配图关闭')f.state.roles[0].momentsPhotoMode='off';
  if(mode==='原图已删')f.state.messages=f.state.messages.filter(m=>m.id!==source.id);
  if(mode==='原图失效')source.meta.expired={kind:'image'};
  if(mode==='原图撤回')source.meta.kind='recalled';
  if(mode==='他人转发')source.meta.forwardedFromRole='someone';
  if(mode==='伪造预览')quote.image=old;
  const request='用这张图发朋友圈，配文你来写';
  await f.chat(p=>{
    if(mode==='新旧同时选')return [post({text,albumPhoto:p.albumPhoto.enum[0],photo:'selfie'})];
    return chooseOld(p);
  },request,{quote});
  await f.settle();
  assert.equal(f.state.moments.length,1);assert.equal(f.shots.length,0);
  if(mode!=='新旧同时选')assert.equal(pick(f.requests[0].tools).albumPhoto,undefined);
});
for(const request of ['发吧！','别忘了把这张发朋友圈','不用修图直接发朋友圈吧','把这张猫猫照发朋友圈吧'])test('第 9 站：引用有效图片后任意自然说法均可选用原图 '+request,async t=>{
  const f=fixture(t),{url,quote}=quotedPicture(f,'user');
  await f.chat(chooseOld,request,{quote});
  assert.equal(pick(f.requests[0].tools).albumPhoto?.enum?.length,1);
  assert.deepEqual(f.state.moments.map(m=>m.image),[url]);
});
test('第 9 站：引用图片时也允许好友改拍新图发圈',async t=>{
  const f=fixture(t),{quote}=quotedPicture(f,'user');
  await f.chat([post({text,photo:'scene',imagePrompt:'傍晚的晚霞'})],'别发这张了，你新拍一张晚霞发朋友圈吧',{quote});
  await f.settle();
  assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,1);
});
for(const request of ['这张真好看。请把上一条动态再发一次。','发一条不带图的朋友圈。','发条纯文字朋友圈。'])
  test('聊天里引用图片不应拦住好友选择的纯文字 '+request,async t=>{
    const f=fixture(t),{quote}=quotedPicture(f,'user');
    const before=f.state.moments.length;
    await f.chat([post({text})],request,{quote});
    await f.settle();
    const postTool=f.requests[0].tools.find(t=>t.function.name==='post_moment');
    assert.deepEqual(postTool.function.parameters.required,['text']);
    assert.equal(f.shots.length,0);
    assert.equal(f.state.moments.length,before+1);
    const published=f.state.moments.at(-1);
    assert.equal(published.content,text);
    assert.equal(published.images?.length||0,0);
    assert.ok(!published.image);
  });
test('未引用任何图片时，转述用旧照不拦截角色选择的纯文字',async t=>{
  const f=fixture(t);
  await f.chat([post({text})],'小明说发朋友圈用旧照，你发条新文字吧。');
  await f.settle();
  assert.equal(f.shots.length,0);assert.equal(f.state.moments.length,1);
  assert.equal(f.state.moments[0].content,text);
});
for(const request of ['同学说发朋友圈只发文字，但你今天拍张新图发吧。','姐姐说发朋友圈不要配图，我想看你新拍的图。'])
  test('无引用的发圈按角色选定的新图执行 '+request,async t=>{
    const f=fixture(t);
    await f.chat([post({text,photo:'scene_required',imagePrompt:'傍晚的草地'})],request);
    await f.settle();
    assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,1);
  });
test('公开配图不能复制私聊暗号，不能带出图片链接或单独传入描述',async t=>{
  const f=fixture(t);
  S.message(f.state,f.state.roles[0],'user','记住这串纸飞机的暗号','text',{createdAt:at-2000});
  await f.chat([post({text,photo:'scene',imagePrompt:'记住这串纸飞机的暗号'}),post({text:'第二张图',photo:'scene',imagePrompt:'https://example.invalid/private.png'}),post({text:'不传图片',imagePrompt:'花店'})]);
  await f.settle();
  assert.equal(f.state.moments.length,0);assert.equal(f.shots.length,0);
});

for(const [photo,imagePrompt,request,expected] of [
  ['scene','窗前穿深绿毛衣的我端着白色马克杯','发条朋友圈吧',false],
  ['selfie','只有我一个人，其他人不要入镜','发条朋友圈吧',true],
  ['outfit','本人倚着摩托车，全身照','发条朋友圈，配张你的全身照，背景是荒无人烟的公路',true],
  ['selfie','本人在窗前，窗外没有人','发条朋友圈，拍张自拍，背景里不要有人',true],
  ['scene','荒无人烟的公路','发条朋友圈，只拍无人的公路',false],
  ['scene','午后公园的大树下','只拍朋友，发条朋友圈',false],
  ['food','我捧着刚出炉的可颂','发条朋友圈吧',false]
])test('发圈配图按模型选定路线执行，选风景不锁脸、选本人自拍或穿搭锁脸，且不转发私聊内容 '+photo+' '+imagePrompt,async t=>{
  const f=fixture(t);
  await f.chat([post({text,photo,imagePrompt})],request+'，私聊暗号青橘。');
  await f.settle();
  assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,1);
  assert.deepEqual(f.shots[0].refs,expected?[image('e')]:[],photo+' '+imagePrompt);
  assert.doesNotMatch(f.shots[0].prompt,/私聊暗号|发条朋友圈/);
  assert.doesNotMatch(JSON.stringify(f.state.moments),/私聊暗号/);
  if(expected)assert.match(f.shots[0].prompt,/双眼间距和口鼻位置/);
});
for(const kind of ['food','scene','outfit'])test('新拍配图使用角色选定的画面 '+kind,async t=>{
  const f=fixture(t);
  await f.chat([post({text,photo:kind,imagePrompt:'海边的长桌，摆着烤面包'})],'发条朋友圈吧。');
  await f.settle();
  assert.equal(f.state.moments.length,1);
  assert.equal(f.shots.length,1);
  assert.match(f.shots[0].prompt,/海边的长桌/);
  assert.doesNotMatch(f.shots[0].prompt,/公园|牵狗|草地|单人自拍/);
  assert.deepEqual(f.shots[0].refs,kind==='outfit'?[image('e')]:[]);
  assert.doesNotMatch(JSON.stringify(f.requests[1].messages),/海边的长桌/);
});
test('转述别人的配图要求不会拦截角色选定的文字动态',async t=>{
  const f=fixture(t);
  await f.chat([post({text})],'朋友说发朋友圈必须配图，我觉得你发条纯文字就行。');
  await f.settle();
  assert.equal(f.shots.length,0);assert.equal(f.state.moments.length,1);
  assert.equal(f.state.moments[0].content,text);
});
for(const photo of ['scene_required','selfie_required'])test('角色选定必须带图时缺图不改发文字 '+photo,async t=>{
  const f=fixture(t);
  f.generate=async()=>{throw Object.assign(Error('rejected'),{upstreamStatus:400});};
  await f.chat([post({text,photo})],'请发一条带图的朋友圈。');
  await f.settle();
  assert.equal(f.shots.length,1);
  assert.equal(f.state.moments.length,0);
});
test('B 原始素材编号不给发帖，旧编号及伪造字段明确拒绝，续答和历史不带出原参数',async t=>{
  const f=fixture(t);
  await f.chat([{images:['old-media-auto']},{sourceMediaId:'old-photo'},{internal:true},{image:'https://invalid/?signature=OLD'}].map(x=>post({...x,text})));
  assert.equal(pick(f.requests[0].tools).images,undefined);
  assert.equal(f.state.moments.length,0);assert.equal(f.shots.length,0);
  assert.match(JSON.stringify(f.requests[1]),/旧图不可用.*未发布/);
  await f.chat(null,'自拍配图呢？');
  const toolHistory=f.requests.flatMap(r=>r.messages.filter(m=>m.role==='assistant'||m.role==='tool'));
  assert.doesNotMatch(JSON.stringify(toolHistory),/old-media-auto|signature=OLD|internal/);
  assert.doesNotMatch(JSON.stringify(f.requests),/signature=OLD/);
});
test('C 空占位兼容，纯文字立刻发，关闭发圈配图时隐藏 photo',async t=>{
  const f=fixture(t);f.state.roles[0].momentsPhotoMode='off';
  await f.chat([post({text,photo:null,images:[],visibility:null})],'发条纯文字朋友圈吧。');
  assert.equal(pick(f.requests[0].tools).photo,undefined);assert.equal(f.state.moments[0].content,text);
  assert.equal(f.shots.length,0);assert.equal(jobs(f.state).length,0);
});
test('D 同批不同正文各发一次，同文归并优先带图，独立新轮重拍',async t=>{
  const f=fixture(t);
  const target=await f.chat([post({text}),post(selfie),post({text:'[轻笑]'+text,photo:'selfie_required'}),post({text:'风吹过树梢'})],'发两条朋友圈吧。');
  await f.settle();
  assert.equal(actions(f.state).length,2);assert.equal(f.shots.length,1);
  assert.equal(f.state.moments.filter(m=>m.image).length,1);
  assert.equal(actions(f.state)[0].result.photo,'selfie');
  assert.doesNotMatch(JSON.stringify(H.messages(f.state,target)),/还没发出/);
  await f.chat([post(selfie)]);await f.settle();
  assert.equal(f.shots.length,2);assert.deepEqual(f.state.moments.filter(m=>m.image).map(m=>m.image),[image('c'),image('d')]);
});
for(const [photo,body] of [['selfie',text],['selfie_required',text],['selfie','看这张照片！']])test('E 明确拒绝不静默扔图发纯文字 '+photo+' '+body,async t=>{
  const f=fixture(t);f.generate=async()=>{throw Object.assign(Error('rejected'),{code:'PROVIDER_ERROR',upstreamStatus:400});};
  const target=await f.chat([post({photo,text:body})],'发条朋友圈吧，配图随意。');await f.settle();
  assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,0);
  for(const state of [f.state,S.backupState(f.state)])
    assert.match(JSON.stringify(H.messages(state,target)),/未发布/);
});
test('F 重启后排队可开拍，提交结果未知停下，轮询、下载、已存图只续取，落库不重发',async t=>{
  const f=fixture(t),resumed=[];
  f.generate=async opts=>{
    opts.checkpoint({phase:'poll',taskId:'private-handle'});
    opts.checkpoint({phase:'download',url:'https://invalid/?signature=PRIVATE'});
    opts.checkpoint({phase:'saved',image:image('c')});return image('c');
  };
  t.mock.method(Receipts,'resume',async(_,r)=>{resumed.push(r.phase);return {image:image('c')};});
  await f.chat([post(selfie)]);await f.settle();
  assert.equal(f.shots.length,1);
  const done=f.getState();
  for(const phase of ['submitting','poll','download','saved']){
    const copy=f.snapshots.get(phase);assert.ok(copy,phase);
    assert.doesNotMatch(JSON.stringify(copy),/private-handle|signature=PRIVATE/);
    await f.restart(copy);
    assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,phase==='submitting'?0:1);
    if(phase==='submitting')assert.equal(actions(f.state)[0].result.status,'unknown');
  }
  assert.deepEqual(resumed,['poll','download','saved']);
  await f.restart(done);assert.equal(f.state.moments.length,1);assert.equal(f.shots.length,1);
  const queued=f.snapshots.get('queued');assert.ok(actions(queued)[0].result.pending);
  await f.restart(queued);assert.equal(f.shots.length,2);assert.equal(f.state.moments.length,1);
});
test('G 第 5 站：私聊不再按关键词藏起近期相册目录，关闭图片与资料开关后才隐藏',async t=>{
  const f=fixture(t);
  for(const request of ['把上张照片再发给我','修改上次的图','用旧照片换头像和封面','拍张新自拍','再发张新自拍给我','发圈用一张自拍']){
    await f.chat(null,request);const raw=JSON.stringify(f.requests.at(-1));
    assert.match(raw,/old-photo/);assert.match(raw,/old-media/);
  }
  R.apply(f.state,'actions',{allowImages:false,allowProfile:false});
  await f.chat(null,'拍张新自拍');
  assert.doesNotMatch(JSON.stringify(f.requests.at(-1)),/old-photo|old-media/);
});
test('H 活动摘要和正文不泄露保密内容，导出、接口没有任务，导入不恢复',async t=>{
  const f=fixture(t),secret='柜子背后的蓝色纸片';
  f.state.messages.push({id:'secret',sender:'user',roleId:f.roleId,content:'请保密，'+secret,type:'text',createdAt:at-5000,status:'sent'});
  await f.chat([post({...selfie,text:secret})]);await f.settle();
  f.state.engine.data.schedule.days[f.roleId].slots[1].activity=secret;
  await f.chat([post(selfie)]);await f.settle();
  assert.equal(f.shots.length,0);assert.equal(f.state.moments.length,0);
  f.state.engine.data.schedule.days[f.roleId].slots[1].activity='散步';
  await f.chat([post(selfie)]);await f.settle();
  const copy=f.snapshots.get('submitting');assert.ok(copy);
  assert.doesNotMatch(JSON.stringify([S.backupState(copy),S.publicState(copy)]),/momentJobs|imageReceipt|momentJobId/);
  E.validateRestore(copy);assert.equal(jobs(copy).length,0);
  assert.ok(!actions(copy)[0].result.pending);
  assert.equal(Receipt.toolResultForModel('post_moment',{pending:true}).ok,undefined);
});

test('F 真实本机 HTTP 和 SQLite，提交一次，轮询和下载中重启续取，发布后重启不重发',async t=>{
  const http=require('node:http'),{createApp}=require('../server.cjs'),Store=require('./fixtures/stored-state.cjs');
  const prior=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-moment-http-')),password='SyntheticChatOnly_2026!';
  const png='iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC';
  const submitted=[],chats=[];let polls=0,downloads=0,app,base,cookie,csrf;
  const upstream=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    res.setHeader('Content-Type','application/json');
    if(req.url==='/v1/chat/completions'){
      chats.push(JSON.parse(raw));
      const message=chats.length===1?{content:null,tool_calls:[post(selfie)]}:{content:'先聊会儿。'};
      return res.end(JSON.stringify({choices:[{message}]}));
    }
    if(req.method==='GET'&&req.url==='/v1/tasks/test-private-task'){
      if(++polls===1)return; // Abort the open poll when the first app closes.
      return res.end(JSON.stringify({status:'SUCCEEDED',images:[{url:'http://127.0.0.1:'+upstream.address().port+'/result.png?signature=PRIVATE'}]}));
    }
    if(req.method==='GET'&&req.url==='/result.png?signature=PRIVATE'){
      if(++downloads===1)return;
      res.setHeader('Content-Type','image/png');return res.end(Buffer.from(png,'base64'));
    }
    submitted.push(JSON.parse(raw));res.end(JSON.stringify({task_id:'test-private-task'}));
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await app?.close();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));
    fs.rmSync(dataDir,{recursive:true,force:true});
    if(prior===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=prior;
  });
  const initialState=()=>{
    const s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'隔离测试',momentsAutoEnabled:false});
    for(const m of R.list())if(m.settings.some(f=>f.key==='enabled'))s.settings.modules[m.id]={...R.values(s,m.id),enabled:false};
    s.settings.modules.selfie.enabled=true;
    s.settings.modules.schedule={...R.values(s,'schedule'),enabled:true,autoGenerate:false,chatChangeEnabled:false,injectIntoChat:false};
    const tz=s.settings.timezone='Asia/Shanghai',id=s.roles[0].id,clock=Date.now();
    const day=require('../lib/engine/time.cjs').dayKey(clock,tz);
    s.engine.data.schedule={days:{[id]:{day,slots:[{start:'00:00',end:'23:59',activity:'公园散步',phone:'free'}]}}};
    const ai=s.settings.ai;
    ai.sources=[{id:'test',name:'隔离图源',baseUrl:'http://127.0.0.1:'+upstream.address().port+'/v1',key:'SYNTHETIC',builtin:false}];
    ai.models=['chat','image'].map(kind=>({kind,id:kind,model:kind,sourceId:'test',capabilities:kind==='chat'?['text','tool_use']:[],maxContextTokens:128000,timeoutSeconds:10,extraBody:{},...(kind==='image'&&{imageProtocol:'async-task'})}));
    ai.assign={...ai.assign,chat:'chat',image:'image'};return s;
  };
  async function api(route,body){
    const res=await fetch(base+route,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});
    const value=await res.json();cookie=res.headers.get('set-cookie')?.split(';')[0]||cookie;csrf=value.csrfToken||csrf;
    assert.equal(res.status,200,route);return value;
  }
  async function start(first=false){
    if(app)await app.close();
    app=createApp({dataDir,initialState,host:'127.0.0.1',port:0});await app.listen();
    base='http://127.0.0.1:'+app.server.address().port;cookie=csrf='';
    await api(first?'/api/setup':'/api/login',{password,displayName:'替身'});
  }
  const read=()=>Store.readState(app.db);
  await start(true);
  const roleId=read().roles[0].id;
  await api('/api/chat',{roleId,text:'发一条动态吧',requestId:S.id()});
  await wait(()=>polls===1);
  assert.equal(read().moments.length,0);assert.equal(jobs(read())[0].stage,'poll');
  assert.doesNotMatch(JSON.stringify([await api('/api/state'),await api('/api/backup')]),/test-private-task|momentJobs|momentJobId/);
  await start();
  await wait(()=>downloads===1);assert.equal(jobs(read())[0].stage,'download');
  assert.doesNotMatch(JSON.stringify([read(),await api('/api/state'),await api('/api/backup')]),/signature=PRIVATE/);
  await start();
  await wait(()=>read().moments.length===1);assert.equal(downloads,2);
  assert.equal(polls,2);assert.equal(submitted.length,1);assert.match(submitted[0].prompt,/公园散步/);
  assert.equal(read().engine.data.selfie.photos[roleId].length,1);
  assert.equal(read().messages.filter(m=>m.type==='image').length,0);
  assert.equal(chats.length,2);assert.deepEqual(fs.readdirSync(path.join(dataDir,'.image-receipts')),[]);
  await start();assert.equal(read().moments.length,1);assert.equal(jobs(read()).length,0);
});

test('A 跨午夜仍取当前业务日，改变未来计划不使当前自拍失效',async t=>{
  const f=fixture(t),midnight=Date.parse('2026-12-13T00:30:00+08:00');
  f.setTime(midnight);
  f.state.engine.data.schedule.days[f.roleId].slots=[{startAt:midnight-3600000,endAt:midnight+3600000,activity:'在阳台观星'}];
  f.generate=async()=>{
    f.mutate(s=>s.engine.data.schedule.days[f.roleId].slots.push({startAt:midnight+3600000,endAt:midnight+7200000,activity:'关灯'}));
    return image('c');
  };
  await f.chat([post(selfie)]);await f.settle();
  assert.match(f.shots[0].prompt,/阳台观星/);assert.equal(f.state.moments.length,1);
});
test('B 禁用自拍、关闭发圈配图或无图片模型时不接受配图；日程空档/午休/关闭穿搭仍可拍；非实时聊天无配图权限',t=>{
  const f=fixture(t);
  for(const change of [
    s=>{s.settings.ai.assign.image='';},
    s=>{s.settings.modules.selfie.enabled=false;},
    s=>{s.roles[0].momentsPhotoMode='off';}
  ]){
    const s=f.getState();change(s);
    assert.equal(pick(R.tools(s,s.roles[0],null,{now:()=>at,liveChat:true})).photo,undefined);
  }
  for(const change of [
    s=>{s.settings.modules.selfie.useScheduleOutfit=false;},
    s=>{s.engine.data.schedule.days[f.roleId]={day:'2026-12-12',slots:[{start:'16:00',end:'17:00',activity:'下一项'}]};},
    s=>{s.engine.data.schedule.days[f.roleId].slots[1].restType='nap';},
    s=>{s.engine.data.schedule.generation={[f.roleId]:{status:'running'}};}
  ]){
    const s=f.getState();change(s);
    assert.ok(pick(R.tools(s,s.roles[0],null,{now:()=>at,liveChat:true})).photo);
  }
  assert.equal(pick(R.tools(f.state,f.state.roles[0],null,{now:()=>at})).photo,undefined);
});
test('B 旧工具历史去掉图号、提示与相册组，保留原存档及配对',t=>{
  const f=fixture(t),target={roleId:f.roleId,id:'prior'};
  const calls=[
    post({text,images:['old-media']}),
    {id:'wrapped',function:{name:'life_action',arguments:JSON.stringify({operation:'post_moment',images:['old-media'],text})}},
    {id:'camera',function:{name:'send_selfie',arguments:JSON.stringify({groupId:'old-group',prompt:'旧咖啡摘要'})}}
  ];
  E.data(f.state).history={prior:{roleId:f.roleId,blocks:[{runId:'old-run',assistant:{tool_calls:calls},results:calls.map(c=>({
    tool_call_id:c.id,content:JSON.stringify({mediaId:'old-media',photoId:'old-photo',momentId:'posted'})
  }))}]}};
  const replay=H.messages(f.state,target);
  assert.equal(replay.length,4);assert.equal(replay[0].tool_calls.length,3);
  assert.doesNotMatch(JSON.stringify(replay),/old-media|old-photo|old-group|旧咖啡摘要/);
  assert.match(JSON.stringify(calls),/old-media/);
});
test('D 两个旧快照并发接单，同轮换 run 改字重试也复用原任务',async t=>{
  const f=fixture(t),{roleId}=f,s=f.state;
  const target=S.message(s,s.roles[0],'user','今天过得如何');
  for(const id of ['first','again'])Object.assign(E.start(s,{id,roleId}),{targetId:target.id,actionTurnId:'turn'});
  const stale=f.getState();
  const run=(executionId,getState,args)=>E.execute('post_moment',args,{
    executionId,roleId,getState,mutate:f.mutate,now:()=>at,liveChat:true,liveRequestIds:new Set([target.id]),opSeq:{post_moment:1},
    roleMessage:()=>target,readPrivateMessages:()=>[target]
  },R.executeTool);
  const [a,b]=await Promise.all([run('first',()=>stale,selfie),run('again',()=>stale,{text})]);
  assert.ok(a.pending);assert.deepEqual(a,b);assert.equal(jobs(f.state).length,1);
  assert.deepEqual(await run('again',f.getState,{text:'不同措辞'}),a);
  await f.runtime.tick();await f.settle();
  assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,1);
});
test('D 重复成片不降级、不存第二份，失败后重试读取终态',async t=>{
  const f=fixture(t);f.generate=async()=>image('c');
  await f.chat([post(selfie)]);await f.settle();
  await f.chat([post(selfie)]);await f.settle();
  assert.equal(f.shots.length,2);assert.equal(f.state.moments.length,1);
  assert.equal(f.state.engine.data.actions.roleMedia.length,3);assert.equal(f.state.engine.data.selfie.photos[f.roleId].length,2);
  const row=actions(f.state).at(-1);assert.equal(row.result.duplicate,true);
  const again=await E.execute('post_moment',{text},{roleId:f.roleId,executionId:row.runId,getState:f.getState,mutate:f.mutate},()=>assert.fail('不应重复提交'));
  assert.deepEqual(again,row.result);
});
test('F 提交超时未知不补发，取图超时只重取原任务',async t=>{
  const f=fixture(t),timeout=()=>{throw Object.assign(Error('https://invalid/?signature=PRIVATE'),{code:'PROVIDER_TIMEOUT'});};
  f.generate=timeout;await f.chat([post(selfie)]);await f.settle();
  assert.equal(actions(f.state)[0].result.status,'unknown');assert.equal(f.state.moments.length,0);
  f.generate=async opts=>{opts.checkpoint({phase:'download',url:'https://invalid/?signature=PRIVATE'});timeout();};
  let attempts=0;
  t.mock.method(Receipts,'resume',async(_,r)=>{assert.equal(r.phase,'download');if(++attempts===1)timeout();return {image:image('d')};});
  await f.chat([post(selfie)]);await f.settle();
  for(const [offset,expected] of [[29000,0],[30000,1],[89000,1],[90000,2]]){
    f.setTime(at+offset);await f.runtime.tick();await f.settle();assert.equal(attempts,expected);
  }
  assert.equal(f.shots.length,2);assert.equal(f.state.moments.length,1);
  assert.doesNotMatch(JSON.stringify(f.state),/signature=PRIVATE/);
});
for(const [name,change] of Object.entries({
  '权限关闭':s=>{s.settings.modules.actions.allowMoments=false;},
  '活动改变':(s,id)=>{s.engine.data.schedule.days[id].slots[1].activity='回家';},
  '换参考':s=>{s.roles[0].faceReferences=[];},
  '换人设':s=>{s.roles[0].personaRevision=1;},
  '删除来源':s=>{s.messages=s.messages.filter(m=>m.sender!=='user');},
  '撤回':s=>{s.messages.find(m=>m.sender==='user').meta={kind:'recalled'};},
  '遗忘':(s,id)=>{(s.engine.data.memory??={}).forgetRevisions={[id]:1};}
}))test('H 等待时'+name+'，取消且不降级',async t=>{
  const f=fixture(t);
  f.generate=async()=>{f.mutate(s=>change(s,f.roleId));return image('c');};
  await f.chat([post(selfie)]);await f.settle();
  assert.equal(f.shots.length,1);assert.equal(f.state.moments.length,0);assert.equal(jobs(f.state).length,0);
  assert.equal(actions(f.state)[0].result.status,'cancelled');assert.equal(f.state.engine.data.actions.roleMedia.length,2);
});
test('G 同时要求发私聊和发动态，生成与投递分开',async t=>{
  const f=fixture(t);
  await f.chat([{id:'private',function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'绿色茶杯',waitText:'我去拍一下。'})}},post(selfie)],'私聊拍杯子给我，另发一条带图的动态。');
  await f.settle();
  assert.equal(f.shots.length,2);
  assert.deepEqual(f.state.messages.filter(m=>m.type==='image').map(m=>m.content),[image('c')]);
  assert.deepEqual(f.state.moments.map(m=>m.image),[image('d')]);
});

for(const moment of ['beforeCommit','afterCommit'])test('F 发布事务回滚或成功后丢回执，重启只保留一帖 '+moment,async t=>{
  const f=fixture(t);let resumes=0,interrupted=false;
  f.generate=async opts=>{opts.checkpoint({phase:'saved',image:image('c')});return image('c');};
  t.mock.method(Receipts,'resume',async(_,r)=>{resumes++;return {image:r.image};});
  f[moment]=next=>{
    if(!interrupted&&next.moments.length){interrupted=true;throw Error('模拟存储中断');}
  };
  await f.chat([post(selfie)]);await f.settle();
  assert.ok(interrupted);assert.equal(f.state.moments.length,moment==='beforeCommit'?0:1);
  f.setTime(at+1500);await f.restart(f.getState());
  assert.equal(f.shots.length,1);assert.equal(resumes,moment==='beforeCommit'?1:0);
  assert.equal(f.state.moments.length,1);assert.equal(f.state.engine.data.actions.roleMedia.length,3);
  assert.equal(actions(f.state)[0].result.momentId,f.state.moments[0].id);
});
test('H 出站提示含明确保密的私聊原话时禁止提交，不能降级为文字',async t=>{
  const f=fixture(t),secret='墙上的时钟坏了两天';
  f.state.roles[0].appearancePrompt=secret;
  f.state.messages.push({id:'prior',roleId:f.roleId,sender:'user',type:'text',status:'sent',content:'请保密，'+secret,createdAt:at-10000});
  await f.chat([post(selfie)]);await f.settle();
  assert.equal(f.shots.length,0);assert.equal(f.state.moments.length,0);
  assert.equal(actions(f.state)[0].result.status,'cancelled');
});
