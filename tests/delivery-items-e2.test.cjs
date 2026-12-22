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
  const responses=messages=>{let index=0;api.call=async(s,request)=>{const prepared=await request.prepareMessages(config,request.messages);request.beforeRequest?.();requests.push({messages:structuredClone(prepared),tools:structuredClone(request.tools),toolChoice:request.toolChoice});assert.ok(index<messages.length,'unexpected extra model request');return {message:messages[index++],model:config,modelId:config.id};};};
  return {roleId,config,api,getState,mutate,writes,requests,send,responses,state:()=>state,get runtime(){return runtime;},async restart(){await runtime.close();mutate(E.recover);runtime=makeRuntime();},retry(id){mutate(s=>{const message=S.find(s.messages,id);message.status='pending';delete message.error;});runtime.enqueue(roleId,id);}};
}
const shown=f=>f.state().messages.filter(message=>message.sender==='assistant'||message.meta?.kind==='pat');
function sticker(f){f.mutate(s=>{S.role(s,f.roleId).stickers=[{id:'smile',name:'笑',image}];s.stickerSemantics={[require('../lib/engine/stickers.cjs').key(image)]:{status:'ready',meaning:'微笑',tags:['笑'],description:'微笑',usage:'开心',visibleText:''}};});}

test('step text, pat, next-step text, inline sticker and final text are delivered in generated order with a stable schema',async t=>{
  const f=fixture(t);sticker(f);
  f.responses([
    {content:'第一句。',tool_calls:[tool('pat_user'),tool('select_message_targets',{action:'reply_quote'})]},
    {content:'第二句。[[表情:笑]]',tool_calls:[tool('select_message_targets',{action:'reply_quote'},'sel2')]},
    {content:'最后一句。'}
  ]);
  f.send('按顺序聊聊');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>message.meta?.kind==='pat'?'pat':message.meta?.stickerId?'sticker':message.content),['第一句。','pat','第二句。','sticker','最后一句。']);
  assert.equal(new Set(f.requests.map(request=>JSON.stringify(request.tools))).size,1);
  const run=Object.values(E.data(f.state()).runs)[0];assert.equal(run.deliveryCursor,run.deliveryItems.length);assert.equal(run.pendingActionMessages,undefined);assert.equal(run.finalQueued,true);
  assert.ok(f.writes.some(options=>options?.messages?.append));
});

test('single successful voice preserves different text, removes an equivalent sentence and stops after one model request',async t=>{
  const f=fixture(t);t.mock.method(Providers,'speak',async()=>audio);
  f.responses([{content:'我在这里。\n另外一句。',tool_calls:[tool('send_voice',{text:'[轻笑]我在这儿啊。'})]}]);
  f.send('说点话');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','另外一句。'],['voice','我在这儿啊。']]);
  assert.equal(f.requests.length,1);assert.equal(E.data(f.state()).runs[Object.keys(E.data(f.state()).runs)[0]].status,'completed');
});

test('failed voice unlocks the original text positions instead of moving the first sentence after the second',async t=>{
  const f=fixture(t);t.mock.method(Providers,'speak',async()=>{throw Error('isolated TTS unavailable');});
  f.responses([{content:'我在这里。\n另外一句。',tool_calls:[tool('send_voice',{text:'我在这儿啊。'})]},{content:'稍后再聊。'}]);
  f.send('说点话');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>message.content),['我在这里。','另外一句。']);assert.equal(shown(f).some(message=>message.type==='voice'),false);assert.equal(f.requests.length,1);
});

test('deduplication keeps paragraph/code/quotation bytes and never removes changed numbers, negation or different objects',()=>{
  for(const text of ['第一段。\n\n第二段。','他说：“我在这里。”\n\n然后走开。','```text\n我在这里。\n```'])assert.equal(Text.uniqueText(text,['我在这儿啊。']),text);
  assert.equal(Text.uniqueText('我在这里。\n别担心。\n不同一句。',['我在这儿啊。','不用担心。']),'不同一句。');
  for(const [text,voice]of [['我不想你。','我想你。'],['给你100元。','给你10元。'],['我今天想喝热绿茶。','我今天想喝热红茶。']])assert.equal(Text.uniqueText(text,[voice]),text);
});

test('emotional mode never exposes send_voice and synthesizes only after the full main reply, without a duplicate text bubble',async t=>{
  const f=fixture(t,{mode:'emotional'});let modelFinished=false,speeches=0;
  t.mock.method(Providers,'speak',async()=>{assert.equal(modelFinished,true);assert.equal(shown(f).length,0);speeches++;return audio;});
  f.api.call=async(_state,request)=>{assert.ok(!request.tools.some(item=>item.function.name==='send_voice'));await request.prepareMessages(f.config,request.messages);modelFinished=true;return {message:{content:'晚安，抱抱你。'},model:f.config,modelId:f.config.id};};
  f.send('我想你了，睡不着');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.equal(speeches,1);assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['voice','晚安，抱抱你。']]);
});

test('ordinary technical content in emotional mode remains text without requesting TTS',async t=>{
  const f=fixture(t,{mode:'emotional'});t.mock.method(Providers,'speak',async()=>assert.fail('technical text must not trigger speech'));
  f.responses([{content:'配置保存在设置页面。'}]);f.send('如何配置 API 模型？');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','配置保存在设置页面。']]);
});

test('cancelled in-flight voice cannot deliver late; explicit restart retry sends only the already cached clean text without another TTS/model call',async t=>{
  const f=fixture(t);let release,speeches=0;
  t.mock.method(Providers,'speak',async(_state,_text,{signal})=>{speeches++;return new Promise((resolve,reject)=>{release=()=>resolve(audio);signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});});
  f.responses([{content:'缓存正文。',tool_calls:[tool('send_voice',{text:'缓存正文。'})]}]);
  const user=f.send('说点话');await until(()=>release);assert.equal(shown(f).length,0);f.runtime.cancel(f.roleId);release();await until(()=>f.runtime.active===0);
  assert.equal(shown(f).length,0);await f.restart();f.retry(user.id);await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(message=>[message.type,message.content]),[['text','缓存正文。']]);assert.equal(speeches,1);assert.equal(f.requests.length,1);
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

test('one-step limit permits candidate correction, keeps actual body.tools byte-stable, then removes tool declarations',async t=>{
  const f=fixture(t),s=f.state();R.apply(s,'actions',{maxSteps:1});const user=S.message(s,S.role(s,f.roleId),'user','撤回短句');
  const bodies=[];t.mock.method(Providers,'request',async(_config,_route,{body})=>{bodies.push(structuredClone(body));return {choices:[{message:bodies.length<3?{content:null,tool_calls:[tool('recall_message',bodies.length===1?{targetSnippet:'短句'}:{messageId:user.id},'q'+bodies.length)]}:{content:'好了。'}}]};});
  let definitions=0,attempts=0;const tools=R.tools(s,S.role(s,f.roleId),f.config).filter(item=>item.function.name==='recall_message');
  const text=await P.run({getState:f.getState,mutate:f.mutate,roleId:f.roleId,targetId:user.id,modelApi:Models,tools:()=>{definitions++;return tools;},executeTool:async()=>++attempts===1?{candidates:[{messageId:user.id,preview:'短句'}]}:{recalled:true,messageId:user.id}});
  assert.equal(text,'好了。');assert.equal(attempts,2);assert.equal(definitions,1);assert.equal(bodies.length,3);assert.ok(bodies[0].tools.length);assert.deepEqual(bodies[1].tools,bodies[0].tools);assert.equal(bodies[2].tools,undefined);assert.deepEqual(bodies.map(body=>body.tool_choice),[undefined,undefined,undefined]);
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

test('B07 B12 missing receipts cannot claim delivery, failed speech emits only the cleaned script once',async t=>{
  const f=fixture(t);t.mock.method(Providers,'speak',async()=>{throw Error('isolated voice unavailable');});
  f.responses([{content:'照片已发。语音已发。改好了。'},{content:'还没弄，你先说要哪张。'}]);
  f.send('情况怎么样');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.doesNotMatch(JSON.stringify(shown(f)),/照片已发|语音已发|改好了|还没发出去/);
  assert.deepEqual(shown(f).map(m=>m.content),['还没弄，你先说要哪张。']);
  assert.match(JSON.stringify(f.requests[1].messages.at(-1)),/这句话没有发给对方/);
  assert.equal(E.data(f.state()).actions.length,0);
  const before=shown(f).length;
  f.responses([{content:'',tool_calls:[tool('send_voice',{text:'[轻笑]（点头）明天见！'})]}]);
  f.send('说晚安');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).slice(before).map(m=>[m.type,m.content]),[['text','明天见！']]);
  assert.equal(f.requests.length,3);
});
test('B24 a lone negative sticker tag does not select a happy sticker or produce an empty response',async t=>{
  const f=fixture(t);sticker(f);
  f.responses([{content:'[[表情:不开心]]'},{content:'我也有点闷。'}]);
  const user=f.send('今天心情低落');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f).map(m=>[m.type,m.content]),[['text','我也有点闷。']]);
  assert.equal(f.state().messages.find(m=>m.id===user.id).error,undefined);
});

test('角色自己的话照原样发出，不被当成虚假的发图或发语音声明',async t=>{
  for(const [ask,said] of [['车修好了吗','修好了。'],['报告改完了吗','改完了。\n你自己来取。'],['我刚发了条语音','你发了语音我知道，等会儿听。'],['案子怎么样','照片发给了苏格兰场。']]){
    const f=fixture(t);f.responses([{content:said}]);f.send(ask);await until(()=>!f.runtime.isBusy(f.roleId));
    assert.equal(shown(f).map(m=>m.content).join('\n').replace(/\s/g,''),said.replace(/\s/g,''),ask);assert.equal(f.requests.length,1);
  }
});
test('连续两次只有无效表情时提示重试，不由程序代说',async t=>{
  const f=fixture(t);f.responses([{content:'[[表情:不存在]]'},{content:'[[表情:不存在]]'}]);
  const user=f.send('在吗');await until(()=>!f.runtime.isBusy(f.roleId));
  assert.deepEqual(shown(f),[]);assert.equal(f.requests.length,2);
  assert.equal(f.state().messages.find(m=>m.id===user.id).status,'error');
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
  assert.ok(!shown(f).some(m=>m.type==='image'||m.content.includes('照片已发')));
  const receipt=H.messages(f.state(),target).find(row=>row.role==='tool');
  assert.equal(JSON.parse(receipt.content).ok,false);
});
