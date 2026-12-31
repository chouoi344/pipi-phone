// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {sampleState}=require('../scripts/sample-data.cjs');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),E=require('../lib/engine/execution.cjs'),H=require('../lib/engine/tool-history.cjs'),P=require('../lib/engine/pipeline.cjs'),Runtime=require('../lib/engine/runtime.cjs'),Models=require('../lib/engine/models.cjs'),Providers=require('../lib/providers.cjs'),Text=require('../lib/engine/delivery-text.cjs');
const audio='data:audio/wav;base64,UklGRg==',image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){const end=Date.now()+2500;while(!check()){if(Date.now()>end)throw Error('isolated E2 delivery timeout');await wait(2);}}
const tool=(name,args={},id=name)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
function fixture(t,{mode='on',readers={}}={}){
  let state=sampleState();state.messages=[];state.settings.timezone='UTC';state.settings.modules.memory={enabled:false};
  const roleId=state.roles[0].id;state.roles[0].voiceMode=mode;
  const config={id:'isolated',capabilities:['text','tool_use'],maxContextTokens:128000};
  state.settings.ai.sources=[{id:'local',name:'isolated',baseUrl:'http://isolated.invalid/v1',key:'synthetic',builtin:false}];
  state.settings.ai.models=[{...config,sourceId:'local',kind:'chat',model:'isolated-chat'},{id:'tts',sourceId:'local',kind:'tts',model:'test-tts'}];
  state.settings.ai.assign={chat:'isolated',chatFallbacks:[],tts:'tts',image:'',caption:'',stt:'',compress:'',embedding:''};
  R.apply(state,'waiting',{idleSeconds:.001,maxWaitSeconds:1});R.apply(state,'segments',{minSeconds:0,maxSeconds:0});
  const requests=[],writes=[],getState=()=>structuredClone(state),mutate=(fn,options)=>{const next=structuredClone(state),value=fn(next);state=next;writes.push(options);return {value,state:getState()};};
  const api={resolve:()=>config,async call(s,request){const messages=await request.prepareMessages(config,request.messages);request.beforeRequest?.();requests.push({messages:structuredClone(messages),tools:structuredClone(request.tools),toolChoice:request.toolChoice});return {message:{content:'默认回复。'},model:config,modelId:config.id};}};
  const makeRuntime=()=>Runtime.create({getState,mutate,modelApi:api,demoModel:true,...readers});
  let runtime=makeRuntime();t.after(()=>runtime.close());
  const send=text=>{const message=mutate(s=>S.message(s,S.role(s,roleId),'user',text,'text',{status:'pending'})).value;runtime.enqueue(roleId,message.id);return message;};
  const responses=messages=>{let index=0;api.call=async(s,request)=>{const prepared=await request.prepareMessages(config,request.messages);request.beforeRequest?.();requests.push({messages:structuredClone(prepared),tools:structuredClone(request.tools),toolChoice:request.toolChoice,allowEmptyResponse:request.allowEmptyResponse});assert.ok(index<messages.length,'unexpected extra model request');return {message:messages[index++],model:config,modelId:config.id};};};
  return {roleId,config,api,getState,mutate,writes,requests,send,responses,state:()=>state,get runtime(){return runtime;},async restart(){await runtime.close();mutate(E.recover);runtime=makeRuntime();},retry(id){mutate(s=>{const message=S.find(s.messages,id);message.status='pending';delete message.error;});runtime.enqueue(roleId,id);}};
}
const shown=f=>f.state().messages.filter(message=>message.sender==='assistant'||message.meta?.kind==='pat');
function sticker(f){f.mutate(s=>{S.role(s,f.roleId).stickers=[{id:'smile',name:'笑',image}];s.stickerSemantics={[require('../lib/engine/stickers.cjs').key(image)]:{status:'ready',meaning:'微笑',tags:['笑'],description:'微笑',usage:'开心',visibleText:''}};});}

test('step text, pat, next-step text, formal sticker tool and final text are delivered in generated order with a stable schema',async t=>{
  const f=fixture(t);sticker(f);
  f.responses([
    {content:'第一句。',tool_calls:[tool('pat_user'),tool('select_message_targets',{action:'reply_quote'})]},
    {content:'第二句。',tool_calls:[tool('send_sticker',{stickerId:'smile'}),tool('send_sticker',{mood_or_query:'笑'},'stk2')]}
  ]);
  f.send('按顺序聊聊');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>message.meta?.kind==='pat'?'pat':message.meta?.stickerId?'sticker':message.content),['第一句。','pat','第二句。','sticker','sticker']);
  assert.equal(new Set(f.requests.map(request=>JSON.stringify(request.tools))).size,1);
  const run=Object.values(E.data(f.state()).runs)[0];assert.equal(run.deliveryCursor,run.deliveryItems.length);assert.equal(run.pendingActionMessages,undefined);assert.equal(run.finalQueued,true);
  assert.ok(f.writes.some(options=>options?.messages?.append));
});

test('第 3 站：同轮文字与语音不再互相剪句，一轮请求内按顺序全部原样送达',async t=>{
  const f=fixture(t);t.mock.method(Providers,'speak',async()=>audio);
  f.responses([{content:'我在这里。\n另外一句。',tool_calls:[tool('send_voice',{text:'[轻笑]我在这儿啊。'})]}]);
  f.send('说点话');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','我在这里。'],['text','另外一句。'],['voice','我在这儿啊。']]);
  assert.equal(f.requests.length,1);assert.equal(E.data(f.state()).runs[Object.keys(E.data(f.state()).runs)[0]].status,'completed');
});

test('第 3 站：语音合成失败时先按原序送达正文，再把失败语音降级为文字并允许接话',async t=>{
  const f=fixture(t);t.mock.method(Providers,'speak',async()=>{throw Error('isolated TTS unavailable');});
  f.responses([{content:'我在这里。\n另外一句。',tool_calls:[tool('send_voice',{text:'我在这儿啊。'})]},{content:'这次得打字了。'}]);
  f.send('说点话');await until(()=>!f.runtime.isBusy(f.roleId));
  await until(()=>!f.runtime.backgroundBusy);
  assert.deepEqual(shown(f).map(message=>message.content),['我在这里。','另外一句。','我在这儿啊。','这次得打字了。']);assert.equal(shown(f).some(message=>message.type==='voice'),false);assert.equal(f.requests.length,2);
});

test('第 3 站：uniqueText 仅清理语音标签，不再做近义词或重叠裁剪',()=>{
  for(const text of ['第一段。\n\n第二段。','他说：“我在这里。”\n\n然后走开。','```text\n我在这里。\n```','我在这里。\n别担心。\n不同一句。','晚安，早点睡哦。'])
    assert.equal(Text.uniqueText(text,['我在这儿啊。','不用担心。','晚安，早点睡哦。']),text);
  for(const [text,voice]of [['我不想你。','我想你。'],['给你100元。','给你10元。'],['我今天想喝热绿茶。','我今天想喝热红茶。']])
    assert.equal(Text.uniqueText(text,[voice]),text);
});

test('旧情绪模式也只由角色选语音，文字中的情绪词和用户索要都不触发合成',async t=>{
  const f=fixture(t,{mode:'emotional'}),speak=t.mock.method(Providers,'speak',async()=>audio);
  f.responses([{content:'晚安，抱抱你。'},{content:'今天想打字。'}]);
  for(const text of ['我想你了，睡不着','发条语音吧']){f.send(text);await until(()=>!f.runtime.isBusy(f.roleId));}
  assert.equal(speak.mock.callCount(),0);
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),[['text','晚安，抱抱你。'],['text','今天想打字。']]);
  assert.equal(f.requests.length,2);
  for(const req of f.requests){
    const def=req.tools.find(t=>t.function.name==='send_voice')?.function;
    assert.ok(def);assert.doesNotMatch(def.description,/开心|撒娇|开会|晚安|安慰|忙碌|难过|温柔|做饭|亲密/);
  }
});

test('老设置收到角色的语音选择直接发送原话，没有预告、追问或额外聊天请求',async t=>{
  const f=fixture(t,{mode:'emotional'}),speak=t.mock.method(Providers,'speak',async()=>audio);
  f.responses([{content:null,tool_calls:[tool('send_voice',{text:'十三号站台。',emotion:'平静'})]}]);
  f.send('在哪儿？');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),[['voice','十三号站台。']]);
  assert.equal(f.requests.length,1);assert.equal(speak.mock.callCount(),1);
  assert.equal(speak.mock.calls[0].arguments[2].emotion,'平静');
});

test('ordinary technical content in emotional mode remains text without requesting TTS',async t=>{
  const f=fixture(t,{mode:'emotional'});t.mock.method(Providers,'speak',async()=>assert.fail('technical text must not trigger speech'));
  f.responses([{content:'配置保存在设置页面。'}]);f.send('如何配置 API 模型？');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','配置保存在设置页面。']]);
});

test('cancelled in-flight voice cannot deliver late while earlier text already landed cleanly',async t=>{
  const f=fixture(t);let release,speeches=0;
  t.mock.method(Providers,'speak',async(_state,_text,{signal})=>{speeches++;return new Promise((resolve,reject)=>{release=()=>resolve(audio);signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});});
  f.responses([{content:'缓存正文。',tool_calls:[tool('send_voice',{text:'缓存正文。'})]}]);
  f.send('说点话');await until(()=>release);
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','缓存正文。']]);
  f.runtime.cancel(f.roleId);release();await until(()=>f.runtime.active===0);
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','缓存正文。']]);
  assert.equal(speeches,1);assert.equal(f.requests.length,1);
});

test('candidate/unsent receipts are private to the current turn and are removed from the action ledger and only their history calls',async t=>{
  const f=fixture(t),s=f.state(),user=S.message(s,S.role(s,f.roleId),'user','找一条旧消息'),run=E.start(s,{id:'candidate-run',roleId:f.roleId});
  const candidate=tool('reply_quote',{targetSnippet:'短句',text:'引用'},'candidate'),pat=tool('pat_user',{},'real-action');
  const index=H.begin(s,f.roleId,user.id,run.id,{role:'assistant',content:null,tool_calls:[candidate,pat]});
  const result={candidates:[{messageId:'private-history-id',preview:'PRIVATE_OLD_SNIPPET'}]};
  assert.deepEqual(await E.execute('reply_quote',{targetSnippet:'短句',text:'引用'},{getState:()=>s,mutate:fn=>({value:fn(s)}),roleId:f.roleId,executionId:run.id,callId:candidate.id},async()=>result),result);
  H.result(s,user.id,index,{role:'tool',tool_call_id:candidate.id,content:JSON.stringify(result)});H.result(s,user.id,index,{role:'tool',tool_call_id:pat.id,content:'{"ok":true}'});
  assert.equal(E.data(s).actions.length,0);assert.doesNotMatch(JSON.stringify(E.data(s).history),/PRIVATE_OLD_SNIPPET|private-history-id/);assert.deepEqual(E.data(s).history[user.id].blocks[0].assistant.tool_calls,[pat]);
  assert.deepEqual(require('../lib/engine/tool-receipt.cjs').toolResultForModel('send_photo',result),result);
  const unsent={sent:false,reason:'没有合适表情'};assert.deepEqual(require('../lib/engine/tool-receipt.cjs').toolResultForModel('send_sticker',unsent),unsent);
});

test('one-step limit rechecks permissions on correction, keeps body.tools byte-stable, then removes declarations',async t=>{
  const f=fixture(t),s=f.state();R.apply(s,'actions',{maxSteps:1});const user=S.message(s,S.role(s,f.roleId),'user','撤回短句');
  const bodies=[];t.mock.method(Providers,'request',async(_config,_route,{body})=>{bodies.push(structuredClone(body));return {choices:[{message:bodies.length<3?{content:null,tool_calls:[tool('recall_message',bodies.length===1?{targetSnippet:'短句'}:{messageId:user.id},'q'+bodies.length)]}:{content:'好了。'}}]};});
  let definitions=0,attempts=0;const tools=R.tools(s,S.role(s,f.roleId),f.config).filter(item=>item.function.name==='recall_message');
  const text=await P.run({getState:f.getState,mutate:f.mutate,roleId:f.roleId,targetId:user.id,modelApi:Models,tools:()=>{definitions++;return tools;},executeTool:async()=>++attempts===1?{candidates:[{messageId:user.id,preview:'短句'}]}:{recalled:true,messageId:user.id}});
  assert.equal(text,'好了。');assert.equal(attempts,2);assert.equal(definitions,2);assert.equal(bodies.length,3);assert.ok(bodies[0].tools.length);assert.deepEqual(bodies[1].tools,bodies[0].tools);assert.equal(bodies[2].tools,undefined);assert.deepEqual(bodies.map(body=>body.tool_choice),[undefined,undefined,undefined]);
});

test('isolated context writers cannot overwrite stable messages, erase other slots or commit notes after throwing',async t=>{
  const f=fixture(t),modules=[
    {id:'e2-good',isolated:true,hooks:{afterAssemble:ctx=>ctx.slots.add('fake-owner','GOOD_SLOT')}},
    {id:'e2-bad',isolated:true,hooks:{afterAssemble(ctx){ctx.messages[0].content='EVIL_SYSTEM';ctx.turnNotes.push('EVIL_NOTE');ctx.slots.add('fake-owner','EVIL_SLOT');throw Error('isolated hook fault');}}},
    {id:'e2-next',isolated:true,hooks:{afterAssemble(ctx){assert.deepEqual(ctx.slots.entries(),[]);assert.ok(ctx.messages[0].content.startsWith('# 角色设定'));ctx.slots.add('next','NEXT_SLOT');}}}
  ].map(module=>({...module,name:module.id,description:'',settings:[],tools:[],jobs:[],data:module.id}));
  R.modules.push(...modules);t.after(()=>{for(const module of modules)R.modules.splice(R.modules.indexOf(module),1);});
  f.responses([{content:'正常回复。'}]);f.send('你好');await until(()=>!f.runtime.isBusy(f.roleId));
  const sent=JSON.stringify(f.requests[0].messages);assert.match(sent,/GOOD_SLOT/);assert.match(sent,/NEXT_SLOT/);assert.doesNotMatch(sent,/EVIL_/);assert.match(f.state().engine.data['e2-bad'].lastError.message,/isolated hook fault/);
});

test('new queue restore validates owner, unique message IDs, cursor and deferred flags',t=>{
  const f=fixture(t),s=f.state(),run=E.start(s,{id:'restore-run',roleId:f.roleId});
  E.enqueue(s,run.id,{id:S.id(),roleId:f.roleId,sender:'assistant',type:'text',content:'完整缓存',createdAt:Date.now(),status:'sent'},{kind:'text'});
  E.validateRestore(s);
  for(const breakQueue of [value=>{value.deliveryItems[0].message.roleId='another-role';},value=>{value.deliveryItems.push(structuredClone(value.deliveryItems[0]));},value=>{value.deliveryCursor=2;},value=>{value.deliveryItems[0].deferredVoice='true';}]){
    const broken=structuredClone(s);breakQueue(E.data(broken).runs[run.id]);assert.throws(()=>E.validateRestore(broken),/有序交付/);
  }
});

test('multi-sentence reply_quote splits into sequential bubbles with quote attached only to the first bubble',async t=>{
  const f=fixture(t);
  const old=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','你又不睡觉。')).value;
  f.responses([{content:'',tool_calls:[tool('reply_quote',{messageId:old.id,text:'谁说AI不休眠？找我有事直说。'})]},{content:''}]);
  f.send('回我一下');await until(()=>!f.runtime.isBusy(f.roleId));
  const replies=shown(f);
  assert.deepEqual(replies.map(m=>m.content),['谁说AI不休眠？','找我有事直说。']);
  assert.equal(replies[0].meta?.quote?.messageId,old.id);
  assert.equal(replies[1].meta?.quote,undefined);
});

for(const cancelOnNewMessage of [true,false])test('分泡间顶栏持续输入、无取消，插话按重组开关处理剩余正文 '+cancelOnNewMessage,async t=>{
  const f=fixture(t);
  f.mutate(s=>{
    R.apply(s,'waiting',{enabled:false,cancelOnNewMessage});
    R.apply(s,'segments',{enabled:true,minSeconds:.16,maxSeconds:.16});
  });
  f.responses([{content:'第一泡。尚未发出的尾句。'},{content:'听到了。'}]);
  f.send('先说一段');await until(()=>shown(f).length===1);
  const status=f.runtime.chatProgress(f.roleId);
  assert.equal(status.typing,true);assert.equal(status.phase,'delivering');assert.equal(status.canCancel,false);
  f.send('我来插话');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(m=>m.content),cancelOnNewMessage?['第一泡。','听到了。']:['第一泡。','尚未发出的尾句。','听到了。']);
  assert.equal(f.requests.length,2);
  if(cancelOnNewMessage)assert.doesNotMatch(JSON.stringify(f.requests[1].messages),/尚未发出的尾句/);
  assert.equal(f.runtime.chatProgress(f.roleId).typing,false);
});

test('第 3 站：普通文字按原样送达不触发强行重说，语音失败仅发出清理后的原话一次',async t=>{
  const f=fixture(t);t.mock.method(Providers,'speak',async()=>{throw Error('isolated voice unavailable');});
  f.responses([{content:'照片已发。语音已发。改好了。'}]);
  f.send('情况怎么样');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(m=>m.content),['照片已发。','语音已发。','改好了。']);
  assert.equal(f.requests.length,1);
  assert.equal(E.data(f.state()).actions.length,0);
  const before=shown(f).length;
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:'[轻笑]（点头）明天见！'})]},{content:'音频没发成。'}]);
  f.send('说晚安');await until(()=>!f.runtime.isBusy(f.roleId));
  await until(()=>!f.runtime.backgroundBusy);
  assert.deepEqual(shown(f).slice(before).map(m=>[m.type,m.content]),[['text','明天见！'],['text','音频没发成。']]);
  assert.equal(f.requests.length,3);
});
test('B24 第 5 站：否定情绪搜/发表情不会错选开心表情，模型收到未找到结果后可自然接话',async t=>{
  const f=fixture(t);sticker(f);
  f.responses([
    {content:null,tool_calls:[tool('send_sticker',{mood_or_query:'不开心'})]},
    {content:'我也有点闷。'}
  ]);
  const user=f.send('今天心情低落');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),[['text','我也有点闷。']]);
  assert.equal(JSON.parse(f.requests[1].messages.at(-1).content).sent,false);
  assert.equal(f.state().messages.find(m=>m.id===user.id).error,undefined);
});

test('角色自己的话照原样发出，不被当成虚假的发图或发语音声明',async t=>{
  for(const [ask,said] of [['车修好了吗','修好了。'],['报告改完了吗','改完了。\n你自己来取。'],['我刚发了条语音','你发了语音我知道，等会儿听。'],['案子怎么样','照片发给了苏格兰场。']]){
    const f=fixture(t);f.responses([{content:said}]);f.send(ask);await until(()=>!f.runtime.isBusy(f.roleId));
    assert.equal(shown(f).map(m=>m.content).join('\n').replace(/\s/g,''),said.replace(/\s/g,''),ask);assert.equal(f.requests.length,1);
  }
});
test('第 5 站：误写孤立行内表情标签直接清理并报空回复，不触发额外强迫重说',async t=>{
  const f=fixture(t);f.responses([{content:'[[表情:不存在]]'}]);
  const user=f.send('在吗');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f),[]);assert.equal(f.requests.length,1);
  assert.equal(f.state().messages.find(m=>m.id===user.id).status,'error');
});

test('第 5 站复审回归：send_sticker 未命中不漂移 opSeq、重启重放复用首张且允许第二张、自主提醒支持表情、半途关开关拦截投递',async t=>{
  // 1) miss -> hit -> crash -> replay: opSeq stays aligned so replay reuses 1st sticker & sends intentional 2nd
  const f=fixture(t);sticker(f);
  let attempt=0,step=0;
  f.api.call=async(_s,request)=>{
    const prepared=await request.prepareMessages(f.config,request.messages);request.beforeRequest?.();
    f.requests.push({messages:structuredClone(prepared),tools:structuredClone(request.tools)});
    step++;
    if(attempt===0){
      if(step===1)return {message:{content:null,tool_calls:[tool('send_sticker',{stickerId:'bad-id'},'miss-1')]},model:f.config,modelId:f.config.id};
      if(step===2)return {message:{content:null,tool_calls:[tool('send_sticker',{stickerId:'smile'},'hit-1')]},model:f.config,modelId:f.config.id};
      throw Object.assign(new Error('network drop'),{code:'PROVIDER_NETWORK',status:502,manualRetry:true});
    }
    if(step===1)return {message:{content:null,tool_calls:[tool('send_sticker',{stickerId:'smile'},'replay-1')]},model:f.config,modelId:f.config.id};
    if(step===2)return {message:{content:null,tool_calls:[tool('send_sticker',{stickerId:'smile'},'second-2')]},model:f.config,modelId:f.config.id};
    return {message:{content:'连发两张啦。'},model:f.config,modelId:f.config.id};
  };
  const target=f.send('斗图呀');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(shown(f).filter(m=>m.meta?.stickerId==='smile').length,1);
  attempt=1;step=0;f.retry(target.id);await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(shown(f).filter(m=>m.meta?.stickerId==='smile').length,2);
  assert.equal(shown(f).at(-1).content,'连发两张啦。');

  // 2) Autonomous reminder includes search_stickers + send_sticker when enabled, hides when disabled
  const f2=fixture(t);sticker(f2);
  const jobId='rem-auto';
  f2.mutate(s=>{
    const role=S.role(s,f2.roleId);role.quietStart='';role.quietEnd='';
    s.engine.jobs.push({id:jobId,roleId:f2.roleId,note:'记得喝水',userRequested:false,status:'running',nextAt:Date.now(),schedule:{type:'once',at:Date.now()}});
  });
  f2.responses([{content:'喝水啦。'}]);
  f2.runtime.initiate(f2.roleId,{kind:'reminder',jobId,instruction:'约定提醒：记得喝水'});
  await until(()=>!f2.runtime.isBusy(f2.roleId));
  const remTools=f2.requests[0].tools.map(x=>x.function.name);
  assert.ok(remTools.includes('search_stickers'));assert.ok(remTools.includes('send_sticker'));

  // 3) Mid-turn allowStickers:false revocation drops sticker delivery & removes tools on next step
  const f3=fixture(t);sticker(f3);
  const enqueue=E.enqueue;
  t.mock.method(E,'enqueue',(s,id,message,opts)=>{
    const res=enqueue(s,id,message,opts);
    if(message.meta?.stickerId)R.apply(s,'actions',{allowStickers:false});
    return res;
  });
  f3.responses([
    {content:null,tool_calls:[tool('send_sticker',{stickerId:'smile'},'revoked-stk')]},
    {content:'那我直接打字啦。'}
  ]);
  f3.send('发个表情吧');await until(()=>!f3.runtime.isBusy(f3.roleId));
  assert.equal(shown(f3).filter(m=>m.meta?.stickerId).length,0);
  assert.equal(JSON.parse(f3.requests[1].messages.at(-1).content).ok,false);
  assert.ok(!f3.requests[1].tools.some(x=>['search_stickers','send_sticker'].includes(x.function.name)));
});

test('B07 revoking photos after album enqueue rejects delivery and never records success',async t=>{
  const f=fixture(t);
  f.mutate(s=>{
    s.engine.data.actions.roleMedia=[{id:'pic',roleId:f.roleId,image}];
    s.settings.modules.actions={...R.values(s,'actions'),allowImages:true};
  });
  const enqueue=E.enqueue;
  t.mock.method(E,'enqueue',(s,id,message,opts)=>{
    const result=enqueue(s,id,message,opts);
    if(message.type==='image')s.settings.modules.actions.allowImages=false;
    return result;
  });
  f.responses([{content:'照片已发。',tool_calls:[tool('send_photo',{mode:'album_reuse',sourceMediaId:'pic'})]},{content:'照片已发。'}]);
  const target=f.send('再发一次相册照片');await until(()=>!f.runtime.isBusy(f.roleId));
  const action=E.data(f.state()).actions.find(row=>row.name==='send_photo');
  assert.equal(action.result.deliveryStatus,'rejected');
  assert.ok(!shown(f).some(m=>m.type==='image'));
  const receipt=H.messages(f.state(),target).find(row=>row.role==='tool');
  assert.equal(JSON.parse(receipt.content).ok,false);
});

for(const claim of ['发了。','给你发过去了。','照片已发。','照片发过去了，收到没？','修好了呀，拧紧螺丝其实挺稳的。'])test('第 3 站：私聊不拦AI自然说法且不伪造动作记录 '+claim,async t=>{
  const f=fixture(t);
  f.responses([{content:claim}]);
  f.send('给我发一张照片。');await until(()=>!f.runtime.backgroundBusy&&!f.runtime.isBusy(f.roleId));
  assert.equal(f.requests.length,1);
  assert.equal(shown(f).map(m=>m.content).join(''),claim);
  assert.equal(E.data(f.state()).actions.length,0);
});
test('第 3 站：引用回复原样发出，不被媒体核对拦截',async t=>{
  const f=fixture(t);
  const old=f.mutate(s=>S.message(s,S.role(s,f.roleId),'user','你说的那一张。')).value;
  f.responses([{content:'',tool_calls:[tool('reply_quote',{messageId:old.id,text:'照片发过去了，收到没？'})]}]);
  f.send('给我发张照片。');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(f.requests.length,1);
  assert.deepEqual(shown(f).map(m=>m.content),['照片发过去了，收到没？']);
  assert.equal(shown(f)[0].meta?.quote?.messageId,old.id);
});
test('A8 普通引用、文件、问句和否定不触发额外生成',async t=>{
  for(const [ask,answer] of [['怎么汇报？','可以说“发了”。'],['给我发语音吧','没发呢。'],['照片呢？','你是说已经发了？'],['上次邮件怎么样','发了。'],['给我发张照片。','我先给同事发了文件。']]){
    const f=fixture(t);f.responses([{content:answer}]);f.send(ask);await until(()=>!f.runtime.isBusy(f.roleId));
    assert.equal(f.requests.length,1);assert.equal(shown(f).map(m=>m.content).join(''),answer);
  }
});
test('A8 语音合成失败保留原文，另一次只让角色说结果，不允许工具或者重复合成',async t=>{
  const f=fixture(t);const speak=t.mock.method(Providers,'speak',async()=>{throw Error('private detail');});
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:'晚安。'})]},{content:'<think>不要显示</think>这回只好打字啦。'}]);
  f.send('给我发个语音。');await until(()=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy);
  assert.deepEqual(shown(f).map(m=>m.content),['晚安。','这回只好打字啦。']);assert.equal(speak.mock.callCount(),1);
  assert.equal(f.requests.length,2);assert.deepEqual(f.requests[1].tools,[]);assert.equal(f.requests[1].toolChoice,'none');
  assert.match(f.requests[1].messages.at(-1).content,/语音.*文字/);assert.doesNotMatch(JSON.stringify(f.requests[1]),/private detail/);
});
for(const text of ['[轻笑]照片已发。','[轻笑]照片发过去了，收到没？'])test('第 3 站：语音工具不再因台词含照片/发送字眼而拒发 '+text,async t=>{
  const f=fixture(t);
  const voice=t.mock.method(Providers,'speak',async()=>audio);
  f.responses([{content:'',tool_calls:[tool('send_voice',{text})]}]);
  f.send('给我发张照片。');await until(()=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy);
  assert.equal(voice.mock.callCount(),1);
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),[['voice',text.replace('[轻笑]','')]]);
  assert.equal(f.requests.length,1);
});
test('第 3 站：同轮文字、语音与查询按生成顺序原样送达，语音只合成一次',async t=>{
  const f=fixture(t);
  const voice=t.mock.method(Providers,'speak',async()=>audio);
  const claim='语音发过去了，你听到了吗？';
  f.responses([{content:claim,tool_calls:[tool('send_voice',{text:'晚安。'}),tool('select_message_targets',{action:'reply_quote'})]},{content:claim}]);
  f.send('发条语音吧。');await until(()=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy);
  assert.equal(voice.mock.callCount(),1);assert.equal(f.requests.length,2);
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),[['text',claim],['voice','晚安。'],['text',claim]]);
});
test('A8 语音失败同轮还有查询，直接复用已有回复，不再追加第三次请求',async t=>{
  const f=fixture(t);
  t.mock.method(Providers,'speak',async()=>{throw Error('音频故障模拟');});
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:'早安。'}),tool('select_message_targets',{action:'reply_quote'})]},
    {content:'刚才语音没能发出去，先打字啦。'}]);
  f.send('给我发语音。');await until(()=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy);
  assert.equal(f.requests.length,2);assert.match(JSON.stringify(f.requests[1].messages),/已改成普通文字/);
  assert.deepEqual(shown(f).map(m=>m.content),['早安。','刚才语音没能发出去，先打字啦。']);
});

const voiceLine='到家了。外面风很大。',voiceReply='刚才没录好。你那边听得清吗？';
const voiceParts=['到家了。','外面风很大。'],replyParts=['刚才没录好。','你那边听得清吗？'];
const finished=f=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy;
test('查询下一页后仍可引用，重复相同查询仍有上限',async t=>{
  for(const next of [true,false]){
    const f=fixture(t),ids=[];
    f.mutate(s=>{for(let i=1;i<=20;i++)ids.push(S.message(s,S.role(s,f.roleId),'user','第'+i+'条散步记录。').id);});
    const list=before=>({content:null,tool_calls:[tool('select_message_targets',{action:'reply_quote',query:'散步记录',before},before||'first')]});
    f.responses([list(),list(next?ids[12]:undefined),next?{content:null,tool_calls:[tool('reply_quote',{messageId:ids[11],text:'原来是这一条呀。'})]}:{content:'我再想想。'}]);
    f.send('翻翻之前的记录吧。');await until(()=>!f.runtime.isBusy(f.roleId));
    assert.equal(f.requests.length,3);
    assert.equal(f.requests[2].tools.some(spec=>spec.function.name==='reply_quote'),next);
    if(next)assert.equal(shown(f)[0].meta.quote.messageId,ids[11]);
  }
});
for(const disabled of [false,true])test('同批语音、引用及转账回执以最终投递为准，关闭引用='+disabled,async t=>{
  const f=fixture(t);
  f.mutate(s=>{R.apply(s,'actions',{allowPayments:true,allowQuote:true});s.wallet.roleBalances[f.roleId]=1000;});
  t.mock.method(Providers,'speak',async()=>{
    if(disabled)f.mutate(s=>R.apply(s,'actions',{allowQuote:false}));
    return audio;
  });
  f.responses([{content:'今天出门了。',tool_calls:[
    tool('reply_quote',{target:'latest',text:'公园。河边。小桥。'}),
    tool('send_voice',{text:'问你件事。'}),tool('send_transfer',{amountYuan:1,note:'车票'})]},{content:'回头聊。'}]);
  f.send('今天去散步了。');await until(()=>!f.runtime.isBusy(f.roleId));
  const second=f.requests[1],receipts=Object.fromEntries(second.messages.filter(m=>m.role==='tool').map(m=>[m.tool_call_id,JSON.parse(m.content)]));
  assert.equal(receipts.send_voice.ok,true);assert.equal(receipts.send_voice.pending,undefined);
  assert.equal(receipts.send_transfer.ok,true);
  assert.equal(receipts.reply_quote.ok,!disabled);
  assert.equal(second.tools.some(spec=>spec.function.name==='reply_quote'),!disabled);
  assert.equal(second.tools.find(spec=>spec.function.name==='select_message_targets').function.parameters.properties.action.enum.includes('reply_quote'),!disabled);
  assert.deepEqual(shown(f).filter(m=>['公园。','河边。','小桥。'].includes(m.content)).map(m=>m.content),disabled?[]:['公园。','河边。','小桥。']);
  assert.deepEqual(shown(f).filter(m=>m.type!=='text').map(m=>m.type),['voice','transfer']);
  E.validateRestore(f.getState());
});
test('语音参数失败后角色仍可修正，合成只执行一次',async t=>{
  const f=fixture(t),speak=t.mock.method(Providers,'speak',async()=>audio);
  f.responses([{content:null,tool_calls:[tool('send_voice',{text:'  '},'bad')]},
    {content:null,tool_calls:[tool('send_voice',{text:'听得到吗？'},'good')]}]);
  f.send('我想听听你的声音。');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(f.requests.length,2);
  assert.equal(JSON.parse(f.requests[1].messages.at(-1).content).code,'TOOL_ARGUMENT_INVALID');
  assert.ok(f.requests[1].tools.some(t=>t.function.name==='send_voice'));
  assert.equal(speak.mock.callCount(),1);assert.deepEqual(shown(f).map(row=>row.type),['voice']);
});
for(const line of ['',Array.from({length:65},(_,i)=>'这是第'+(i+1)+'个小故事').join('，')+'。'])test('语音失败后由角色决定是否补充和长度 '+line.length,async t=>{
  const f=fixture(t);f.mutate(s=>R.apply(s,'segments',{enabled:false}));
  t.mock.method(Providers,'speak',async()=>{throw Error('模拟故障');});
  f.responses([{content:null,tool_calls:[tool('send_voice',{text:'我回来了。'})]},{content:line}]);
  f.send('发段语音吧。');await until(()=>finished(f));
  assert.equal(f.requests.length,2);assert.equal(f.requests[1].allowEmptyResponse,true);
  assert.deepEqual(f.requests[1].tools,[]);
  assert.match(f.requests[1].messages.at(-1).content,/自行决定是否接话/);
  assert.deepEqual(shown(f).map(m=>m.content),['我回来了。',...(line?[line]:[])]);
});
for(const [label,settings,expected] of [
  ['普通断句',{},[...voiceParts,...replyParts]],
  ['分段关闭',{enabled:false},[voiceLine,voiceReply]],
  ['自定义分段词',{splitMode:'words',splitWords:'。'},['到家了','外面风很大','刚才没录好','你那边听得清吗？']],
  ['清理标点',{cleanupPattern:'。？'},['到家了','外面风很大','刚才没录好','你那边听得清吗']],
  ['剩余条数',{maxSegments:3},[...voiceParts,voiceReply]],
  ['不拆分',{maxSegments:1},[voiceLine,voiceReply]]
])test('语音失败的原话与补充回复共用分段设置 '+label,async t=>{
  const f=fixture(t),speak=t.mock.method(Providers,'speak',async()=>{throw Error('模拟合成失败');});
  f.mutate(s=>R.apply(s,'segments',settings));
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:voiceLine})]},{content:voiceReply}]);
  f.send('发条语音吧');await until(()=>finished(f));
  const rows=shown(f),run=Object.values(E.data(f.state()).runs)[0];
  assert.deepEqual(rows.map(m=>m.content),expected);
  assert.ok(rows.every(m=>m.type==='text'));assert.equal(new Set(rows.map(m=>m.id)).size,rows.length);
  assert.equal(run.deliveryCursor,run.deliveryItems.length);assert.ok(run.feedbackFinished);
  assert.equal(speak.mock.callCount(),1);assert.equal(f.requests.length,2);assert.deepEqual(f.requests[1].tools,[]);
  E.validateRestore(f.getState());
});
for(const lateDisable of [false,true])test('语音发送前'+(lateDisable?'关闭语音时原话分段':'保持开启只发一个音频'),async t=>{
  const f=fixture(t),speak=t.mock.method(Providers,'speak',async()=>{
    if(lateDisable)f.mutate(s=>{S.role(s,f.roleId).voiceMode='off';});
    return audio;
  });
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:voiceLine})]}]);
  f.send('发条语音吧');await until(()=>finished(f));
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),lateDisable?voiceParts.map(x=>['text',x]):[['voice',voiceLine]]);
  assert.equal(speak.mock.callCount(),1);assert.equal(f.requests.length,1);
});
test('第 3 站：语音失败后正文、降级文字与补充回复均原样送达，单句与分段行为一致',async t=>{
  for(const [enabled,line,expected] of [
    [true,voiceLine,[...voiceParts,...voiceParts,voiceLine+voiceReply]],
    [false,'晚安。',['晚安。','晚安。','刚才没录好。']]
  ]){
    const f=fixture(t),speak=t.mock.method(Providers,'speak',async()=>{throw Error('模拟合成失败');});
    f.mutate(s=>R.apply(s,'segments',{enabled}));
    f.responses([{content:line,tool_calls:[tool('send_voice',{text:line})]},{content:enabled?voiceLine+voiceReply:'刚才没录好。'}]);
    f.send('发条语音吧');await until(()=>finished(f));
    assert.deepEqual(shown(f).map(m=>m.content),expected);
    assert.equal(speak.mock.callCount(),1);assert.equal(f.requests.length,2);
  }
});
test('语音改文字后第一条已发时重启，重试只续发剩余文字，不再合成或调用模型',async t=>{
  const f=fixture(t),speak=t.mock.method(Providers,'speak',async()=>{throw Error('模拟合成失败');});
  f.mutate(s=>R.apply(s,'segments',{minSeconds:.2,maxSeconds:.2}));
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:voiceLine})]}]);
  const user=f.send('发条语音吧');await until(()=>shown(f).length===1);
  const saved=f.getState(),run=Object.values(E.data(saved).runs)[0];E.validateRestore(saved);
  assert.equal(run.deliveryCursor,1);assert.deepEqual(run.deliveryItems.map(item=>item.message.content),voiceParts);
  await f.restart();f.retry(user.id);await until(()=>finished(f));
  assert.deepEqual(shown(f).map(m=>m.id),run.deliveryItems.map(item=>item.id));
  assert.deepEqual(shown(f).map(m=>m.content),voiceParts);
  assert.equal(speak.mock.callCount(),1);assert.equal(f.requests.length,1);
});
