// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const R=require('../lib/engine/registry.cjs'),S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs');
const E=require('../lib/engine/execution.cjs'),H=require('../lib/engine/tool-history.cjs');
const {filterDialogue,dialogueText,dialogueNames,internalIds}=require('../lib/engine/response.cjs');
const {toolResultForModel}=require('../lib/engine/tool-receipt.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const id='a4c97c51-6109-4d94-9235-d290f1751d17';
test('完整保留泄漏行前后的正常对白，每个实际工具的文字调用都被识别',()=>{
  const legacy=R.modules.flatMap(m=>m.tools.flatMap(g=>g.definitions?g.definitions(null,null,null,true):[g])).map(d=>d.function.name);
  const refs=new Set([...R.toolOrder,...legacy,'life_action','wallet_action','memory_action','generate_image','send_selfie','send_image']);
  assert.equal(R.toolOrder.length,21);assert.ok(refs.size>22);
  const lines=['你发出转账：1.00元；说明：最后的全部家当了；当前状态：已领取；款项编号：'+id,
    '[系统事实] 已收款','[系统记录] 已发出','[工具执行记录]','（注：该条仅以普通文字发出，未发送语音）','[合并转发]','（图片）','（表情包）','（语音）',
    '用户拍了拍你','用户拍了拍自己的头','你拍了拍用户','内容情绪：快乐','声音情绪：平静',
    '{"tool_calls":[{}]}','{"name":"anything","arguments":{}}',
    '<tool_call>\n{"arguments":{}}\n</tool_call>','<function_call>{}</function_call>','<tool_result>已发送</tool_result>',
    '<invoke name="send_voice">abc</invoke>','\x60\x60\x60json\n{"name":"pat_user","arguments":{}}\n\x60\x60\x60',
    ...Array.from(refs).flatMap(name=>[name+'(',name+' {}','调用 '+name,'{"name":"'+name+'"}'])];
  for(const raw of lines){
    assert.equal(dialogueText('今晚吃面\n'+raw+'\n明天出门'), '今晚吃面\n明天出门',raw);
  }
  for(const text of ['我刚给你转账了，记得收','你拍了拍我是想干嘛','这个功能要调用摄像头','\x60\x60\x60js\nconsole.log("hello")\n\x60\x60\x60']){
    assert.equal(dialogueText(text),text);
  }
  assert.equal(filterDialogue('pat_user()').toolEcho,true);
  assert.equal(filterDialogue('红包记得收').toolEcho,false);
});

test('拍一拍和撤回旁白含姓名及句末标点时剔除，真实对白完整保留',()=>{
  const state=sampleState(),role=state.roles[0];
  Object.assign(role,{name:'桃狸',remark:'老秦'});state.profile.name='小林';
  const context={names:dialogueNames(state,role.id)};
  for(const text of ['你拍了拍桃狸的小脑袋说“早安”','“老秦”拍了拍我','“老秦”拍了拍我。','“老秦”撤回了一条消息','老秦撤回了一条消息。','我撤回了一条消息']){
    assert.equal(dialogueText('先吃饭\n'+text+'\n晚点聊',undefined,context),'先吃饭\n晚点聊',text);
  }
  for(const text of ['你拍了拍我是想干嘛','你拍了拍我的头干嘛','刚才你拍了拍我的肩膀，吓我一跳','你拍了拍我的肩膀，吓我一跳。']){
    assert.equal(dialogueText(text,undefined,context),text);
  }
  const old=S.message(state,role,'assistant','先吃饭\n“老秦”拍了拍我。\n晚点聊');
  assert.equal(P.renderHistory(state,[old],false)[0].content,'先吃饭\n晚点聊');
  assert.match(old.content,/“老秦”拍了拍我。/);
});

test('拍一拍后缀在用户动作、角色动作和历史记录中一致且没有重复的',async()=>{
  const A=require('../lib/engine/actions.cjs');
  for(const [raw,suffix] of [['肩膀','的肩膀'],['的肩膀','的肩膀'],['的小脑袋说“早安”','的小脑袋说“早安”'],['并说“早安”','并说“早安”'],['','']]){
    assert.equal(S.formatPatSuffix(raw),suffix);
    const state=sampleState(),role=state.roles[0];state.messages=[];role.name='桃狸';
    state.profile.patText=raw;role.patText=raw;
    S.apply(state,'message.pat',{roleId:role.id});
    assert.equal(state.messages.at(-1).content,'我拍了拍“桃狸”'+suffix);
    assert.equal(P.render(state,state.messages.at(-1),false).content,'[系统记录] 用户拍了拍角色'+suffix);
    S.apply(state,'message.pat',{roleId:role.id,target:'self'});
    assert.equal(state.messages.at(-1).content,'我拍了拍自己'+suffix);
    const ctx={roleId:role.id,getState:()=>state,mutate:fn=>({value:fn(state)})};
    await A.execute('pat_user',{},ctx);
    const message=state.messages.at(-1);
    assert.equal(message.content,'“桃狸”拍了拍我'+suffix);
    assert.equal(P.render(state,message,false).content,'[系统记录] 角色拍了拍用户'+suffix);
  }
});
test('自有交易、媒体、动态、任务和表情的编号及其标签一同剔除',()=>{
  const state=sampleState(),role=state.roles[0];R.ensure(state);
  const tx=id,media=id.replace(/^a/,'b'),moment=id.replace(/^a/,'c'),task=id.replace(/^a/,'d'),sticker=id.replace(/^a/,'e');
  state.wallet.transactions.push({id:tx,roleId:role.id});
  (state.engine.data.actions.roleMedia??=[]).push({id:media,roleId:role.id});
  state.moments.push({id:moment,authorId:role.id,visibility:'all'});
  (state.engine.jobs??=[]).push({id:task,roleId:role.id});
  role.stickers.push({id:sticker});
  const ids=internalIds(state,role.id),external='b4c97c51-6109-4d94-9235-d290f1751d19';
  for(const [label,value] of [['款项编号',tx],['交易标识',tx],['媒体编号',media],['动态编号',moment],['任务编号',task],['表情标识',sticker]]){
    assert.equal(dialogueText('看看【'+label+'：'+value+'】吧',ids),'看看吧');
  }
  assert.equal(dialogueText(external,ids),external);
});
test('旧工具历史、重试和本轮回执使用相同事实，原始交易仍留在账本',()=>{
  const s=sampleState(),r=s.roles[0];R.ensure(s);const target=S.message(s,r,'user','红包呢？');
  const raw={id,amountYuan:1,note:'夜宵',direction:'out',status:'pending',createdAt:1,roleId:r.id,requestId:'request'};
  const receipt=toolResultForModel('send_redpacket',raw);
  assert.equal(receipt.amountYuan,1);assert.equal(receipt.note,'夜宵');assert.equal(receipt.ok,true);
  for(const key of ['id','direction','createdAt','roleId','requestId','status'])assert.ok(!Object.hasOwn(receipt,key));
  E.start(s,{id:'run',roleId:r.id});
  const call={id:'call',type:'function',function:{name:'send_redpacket',arguments:'{}'}};
  const index=H.begin(s,r.id,target.id,'run',{content:null,tool_calls:[call]});
  H.result(s,target.id,index,{role:'tool',tool_call_id:'call',content:JSON.stringify(raw)});
  const row={name:'send_redpacket',runId:'run',result:raw,status:'completed'};E.data(s).actions.push(row);
  assert.deepEqual(JSON.parse(H.messages(s,target)[1].content),receipt);
  assert.match(E.recoveryNote(s,'run'),/已发出红包/);assert.doesNotMatch(E.recoveryNote(s,'run'),/send_redpacket|pending|requestId|\{/);
  assert.deepEqual(row.result,raw);
  row.status='unknown';
  assert.match(E.recoveryNote(s,'run'),/动作结果尚未确认/);
  assert.doesNotMatch(E.recoveryNote(s,'run'),/不要声称成功|不要重复/);
  const msg=S.message(s,r,'assistant','红包','redpacket',{meta:{amountCents:100,note:'夜宵',transactionId:id,status:'pending'}});
  s.wallet.transactions.push({id,roleId:r.id,status:'refunded',note:'夜宵'});
  const rendered=P.render(s,msg,false);assert.notEqual(rendered.role,'assistant');
  assert.match(rendered.content,/已退还/);assert.doesNotMatch(rendered.content,/待领取|a4c97c51/);
  msg.sender='user';s.wallet.transactions.at(-1).status='pending';
  assert.match(P.render(s,msg,false).content,/交易标识：a4c97c51/);
});
test('文本供给历史前剔除旧回声，用户原记录仍完整',()=>{
  const s=sampleState(),r=s.roles[0];R.ensure(s);
  const m=S.message(s,r,'assistant','早点吃饭\n[系统记录] 我发了一张图片\n晚上见');
  const allEcho=S.message(s,r,'assistant','（图片）');
  assert.deepEqual(P.renderHistory(s,[m,allEcho],false).map(m=>m.content),['早点吃饭\n晚上见']);
  assert.match(m.content,/\[系统记录\]/);assert.equal(allEcho.content,'（图片）');
});

test('确认记忆写入不回显内容，未保存和归档结果也不误报成功',()=>{
  const hidden='仅这次操作可见的细节';
  const ok=toolResultForModel('memorize_memory',{saved:true,memoryId:id,content:hidden});
  assert.equal(ok.saved,true);assert.equal(ok.memoryId,id);assert.match(ok.message,/已保存/);
  assert.ok(!JSON.stringify(ok).includes(hidden));
  const skipped=toolResultForModel('memorize_memory',{saved:false,duplicate:true,archived:true,message:'已归档'});
  assert.equal(skipped.message,'已归档');assert.equal(skipped.saved,false);assert.equal(skipped.archived,true);
  assert.equal(toolResultForModel('memorize_memory',{saved:false}).message,undefined);
  assert.equal(toolResultForModel('memorize_memory',{error:'未保存'}).ok,false);
});

test('第 4 站：结果通知、工具说明、总规范与到点约定只报事实与能力，不夹带教好友怎么说话的禁令',async()=>{
  const s=sampleState(),r=s.roles[0];R.ensure(s);r.voiceMode='on';
  const MediaFeedback=require('../lib/engine/media-feedback.cjs');
  const PhotoActions=require('../lib/engine/photo-actions.cjs');
  const Actions=require('../lib/engine/actions.cjs');
  const ToolInput=require('../lib/engine/tool-input.cjs');
  const SchedulerMod=require('../lib/engine/modules/scheduler.cjs');
  const Outreach=R.get('outreach');
  const ban=/用自然的话|不提技术原因|不要声称|请勿声称|不能说全部发了|不要重复原话|不要重复说|请勿重复|不要重复拍摄|请勿重试|请勿再次尝试|不要再次操作|结合新消息用你的口吻|不要把结果当成|正文只写无关的话|无需预告|正文不复述|工具可用不代表|未完成时不说已发出|未成功时不声称|不得谎称|不重演或拼接|不发泛泛问候|不要假装已经完成|不要改发纯文字|无需重复查找/;
  let conflictMsg='',uncertainMsg='',noPhotoMsg='',schedInstruction='';
  const run=E.start(s,{id:'r4',roleId:r.id});
  E.data(s).actions.push({id:'pay1',name:'send_transfer',runId:run.id,roleId:r.id,callId:'c1',status:'completed',at:Date.now(),result:{amountYuan:5,note:'午饭'}});
  try{await E.execute('send_transfer',{amountYuan:10,note:'晚饭'},{getState:()=>s,mutate:fn=>({value:fn(s)}),roleId:r.id,executionId:run.id,callId:'c1'},async()=>({}));}catch(e){conflictMsg=e.message;}
  E.data(s).actions.push({id:'post1',name:'post_moment',runId:run.id,roleId:r.id,callId:'p1',status:'unknown',at:Date.now()});
  try{await E.execute('post_moment',{text:'same'},{getState:()=>s,mutate:fn=>({value:fn(s)}),roleId:r.id,executionId:run.id,callId:'p2',opSeq:{post_moment:1}},async(_n,_a,ctx)=>ctx.mutate(()=>({momentId:'m2'})));}catch(e){uncertainMsg=e.message;}
  try{ToolInput.validate('post_moment',{text:'hi',photo:'selfie'},{properties:{text:{type:'string'}}},s);}catch(e){noPhotoMsg=e.message;}
  r.outreachEnabled=true;
  R.apply(s,'outreach',{enabled:true,quietHoursEnabled:false});
  const dueAt=Date.UTC(2026,10,20,12,0);
  R.get('schedule').addPromise(s,r.id,{type:'tell',content:'记得吃药',dueAt},dueAt);
  SchedulerMod.jobs[0].run({getState:()=>s,mutate:fn=>({value:fn(s)}),isBusy:()=>false,now:dueAt,initiate:(_id,entry)=>{schedInstruction=entry.instruction;return true;}});
  const target=S.message(s,r,'user','拍照');
  const pCall={id:'ph1',type:'function',function:{name:'send_photo',arguments:JSON.stringify({mode:'scene',description:'天'})}};
  const blk=H.begin(s,r.id,target.id,run.id,{content:null,tool_calls:[pCall]});
  H.result(s,target.id,blk,{role:'tool',tool_call_id:'ph1',content:JSON.stringify({pending:true,photoJobId:'pj1'})});
  E.data(s).actions.push({id:'ph-act',name:'send_photo',runId:run.id,roleId:r.id,callId:'ph1',status:'failed',at:Date.now(),result:{photoJobId:'pj1',photoCount:1}});
  const historyPartial=H.messages(s,target)[1].content;
  const receipts=[
    toolResultForModel('send_transfer',{ok:false,error:'余额不足'}).result,
    toolResultForModel('send_voice',{delivered:'text'}).result,
    toolResultForModel('send_photo',{pending:true}).result,
    toolResultForModel('send_photo',{deliveryStatus:'queued'}).result,
    toolResultForModel('send_photo',{deliveryStatus:'rejected'}).error,
    toolResultForModel('reply_quote',{ok:true}).result,
    toolResultForModel('post_moment',{pending:true,photo:'selfie'}).result,
    toolResultForModel('post_moment',{duplicate:true,momentId:'m1'}).result,
    MediaFeedback.failureNote(['post_moment','send_transfer']),
    MediaFeedback.receipt({photoJobs:[{id:'j',reserved:2,status:'failed'}],deliveryItems:[{photoJobId:'j',deliveryStatus:'delivered',suppressed:false}]},true).facts,
    conflictMsg,uncertainMsg,noPhotoMsg,schedInstruction,historyPartial,
    PhotoActions.definition.function.description,
    ...Actions.definitions(s,r,true).map(t=>t.function.description),
    P.system(s,r).content,
    Outreach.instruction(s,r,{injectIntoChat:false},{kind:'promise',reason:'约定提醒'},{mode:'schedule',photoEnabled:false})
  ];
  assert.ok(conflictMsg&&uncertainMsg&&noPhotoMsg&&schedInstruction&&historyPartial);
  for(const text of receipts)assert.doesNotMatch(String(text||''),ban,String(text));
  const reminderFail=toolResultForModel('future_task',{ok:false,saved:false,error:'已达上限'});
  assert.match(reminderFail.result,/到时不会唤醒你/);
  assert.match(P.system(s,r).content,/只输出角色对话/);
  assert.match(P.system(s,r).content,/不要手写伪媒体标记/);
});
