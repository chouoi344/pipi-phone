// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),A=require('../lib/engine/actions.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');

function fixture(){
  const state=sampleState(),role=state.roles[0];
  state.messages=[];
  const ctx={roleId:role.id,getState:()=>state,mutate:fn=>({state,value:fn(state)}),settings:R.values(state,'actions'),scheduler:require('../lib/engine/scheduler.cjs')};
  return {state,role,ctx,send:(sender,text,type,extra)=>S.message(state,role,sender,text,type,extra)};
}
test('固定二十一个独立公开工具按字典顺序排列，聊天、余额与相册内容不能改变工具清单',async()=>{
  const {state,role,ctx,send}=fixture();
  role.voiceMode='only_tool';
  role.outreachEnabled=true;
  const K=require('../lib/engine/stickers.cjs'),img='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  role.stickers=[{id:'stk-1',name:'笑',image:img}];
  K.ensure(state);Object.assign(K.get(state,img),{status:'ready',meaning:'开心',tags:['笑'],usage:'开心'});
  const ai=state.settings.ai;
  ai.sources.push({id:'speaker',baseUrl:'https://isolated.example/v1',key:'fixture'});
  ai.models.push({id:'speech',sourceId:'speaker',kind:'tts',model:'speech'},{id:'image',sourceId:'speaker',kind:'image',model:'image'});
  ai.assign.tts='speech';ai.assign.image='image';
  const schema=()=>R.tools(state,role);
  assert.deepEqual(schema().map(t=>t.function.name),R.toolOrder.toSorted());
  assert.equal(schema().length,21);
  const postDesc=schema().find(t=>t.function.name==='post_moment').function.parameters.properties.text.description;
  const commentDesc=schema().find(t=>t.function.name==='comment_moment').function.parameters.properties.text.description;
  assert.notEqual(postDesc,commentDesc);
  const before=JSON.stringify(schema());
  ctx.targetId=send('user','今天一起去海边吧').id;state.wallet.balanceCents++;state.engine.data.actions.roleMedia=[{id:'test-media',roleId:role.id}];
  assert.equal(JSON.stringify(schema()),before);
  const tx=await R.executeTool('send_transfer',{amountYuan:1.23,note:'车票'},ctx);
  assert.equal(tx.amountYuan,1.23);
  const post=await R.executeTool('post_moment',{text:'到了海边'},ctx);
  assert.equal(state.moments.find(m=>m.id===post.momentId).content,'到了海边');
  await R.executeTool('memorize_memory',{content:'用户喜欢海边散步'},ctx);
  const recalls=await R.executeTool('recall_memory',{query:'海边'},ctx);
  assert.match(JSON.stringify(recalls),/海边/);
  R.apply(state,'actions',{allowPayments:false});
  for(const name of ['send_transfer','send_redpacket','handle_payment'])await assert.rejects(R.executeTool(name,{amountYuan:1,note:''},ctx),/不可用/);
  for(const name of ['life_action','wallet_action','memory_action','send_image','send_selfie','generate_image','constructor','toString'])await assert.rejects(R.executeTool(name,{},ctx),/不可用/);
});
test('引用先取精确原句，近似、歧义和未命中各给至多五项候选',async()=>{
  const {ctx,state,send}=fixture(),quote=args=>R.executeTool('reply_quote',{text:'收到',...args},ctx);
  const exact=send('user','甲乙丙丁戊'),near=send('user','甲乙丙子丑');
  let result=await quote({targetSnippet:'甲乙丙丁戊'});assert.equal(state.messages.find(m=>m.id===result.messageId).meta.quote.messageId,exact.id);
  result=await quote({targetSnippet:'子丑丙寅卯'});assert.equal(result.candidates[0].messageId,near.id);assert.equal(result.messageId,undefined);
  send('user','甲'+'远'.repeat(180)+'乙'+'远'.repeat(180)+'癸');
  for(let i=0;i<7;i++)send('user','散步'+i);
  for(const query of ['散步','甲乙癸乾坤']){
    const length=state.messages.length,out=await quote({targetSnippet:query});
    assert.equal(state.messages.length,length);assert.equal(out.candidates.length,5);
    assert.ok(out.candidates.every(c=>c.messageId&&c.sender==='user'&&c.time&&c.preview));
  }
  const marker=send('user','纸上写着 [12:30] 约好');
  result=await quote({targetSnippet:'[12:30]'});assert.equal(state.messages.find(m=>m.id===result.messageId).meta.quote.messageId,marker.id);
});
test('兼容工具声明，按实际操作过滤空字段，保留必填校验与记忆默认权重',async()=>{
  const {ctx,state,role}=fixture(),tools=R.tools(state,role);
  const pat=tools.find(t=>t.function.name==='pat_user').function.parameters;
  assert.deepEqual(pat.required,[]);assert.equal(pat.properties.onlyPat.type,'boolean');
  await R.executeTool('pat_user',{},ctx);
  const plan=tools.find(t=>t.function.name==='future_task').function.parameters.properties.schedule;
  assert.deepEqual(Object.keys(plan.properties).sort(),['at','intervalMs','time','type','weekdays']);
  const args={date:null,time:undefined};
  assert.deepEqual(R.resolveTool('query_life_schedule',args,state,role).args,{});
  await R.executeTool('query_life_schedule',args,ctx);
  const wallet={amountYuan:null,note:'说明'};
  await assert.rejects(R.executeTool('send_transfer',wallet,ctx));
  const {clampImportance}=require('../lib/engine/memory-store.cjs');
  for(const value of [null,undefined,''])assert.equal(clampImportance(value,0.8),0.8);
  assert.equal(clampImportance(0,0.8),0.05);
});
test('近似匹配按相似度排序，按准确编号引用时保留文字中的字面动作',async()=>{
  const {ctx,state,send}=fixture(),best=send('user','甲乙丙丁子');
  send('user','甲乙丙寅卯');
  const text='[轻笑]（点头）记住了';
  const {candidates}=await R.executeTool('reply_quote',{targetSnippet:'甲乙丙丁戊',text},ctx);
  assert.equal(candidates[0].messageId,best.id);assert.equal(state.messages.length,2);
  const reply=await R.executeTool('reply_quote',{messageId:candidates[0].messageId,text},ctx);
  const message=state.messages.find(m=>m.id===reply.messageId);
  assert.equal(message.meta.quote.messageId,best.id);assert.equal(message.content,'（点头）记住了');
});
test('最近三十条边界按会话计数，旧原话依然可翻页引用',async()=>{
  const {ctx,state,send}=fixture(),old=send('user','青山翠竹图');
  for(let i=0;i<30;i++)send('assistant','收到第'+i+'条');
  const args={targetSnippet:'青山翠竹图',text:'还记得'};
  assert.deepEqual(await R.executeTool('reply_quote',args,ctx),{candidates:[]});
  const selected=await R.executeTool('select_message_targets',{action:'reply_quote',query:args.targetSnippet},ctx);
  assert.equal(selected.messages[0].messageId,old.id);
  const reply=await R.executeTool('reply_quote',{messageId:old.id,text:args.text},ctx);
  assert.equal(state.messages.find(m=>m.id===reply.messageId).meta.quote.messageId,old.id);
});
test('能直接定位语音转写、表情语义和带图文字的说明，紧挨着的其他好友消息不参与',async()=>{
  const {state,ctx,send}=fixture(),voice=send('user','[语音]','voice',{meta:{transcript:'橘子汽水'}}),photo=send('user','IMAGE','image',{meta:{caption:'小猫举爪',stickerSemantic:{meaning:'欢迎回家'}}});
  const attachment=send('user','夏天','text',{meta:{image:'IMAGE',caption:'桥上晚霞'}});
  S.message(state,state.roles[1],'user','桥上晚霞');
  const select=args=>A.resolveMessageTarget(state,ctx.roleId,args,{action:'reply_quote',ctx}).message?.id;
  for(const [args,id]of [[{target:'latest_voice'},voice.id],[{targetSnippet:'橘子汽水'},voice.id],[{targetSnippet:'欢迎回家'},photo.id],[{targetSnippet:'小猫举爪'},photo.id],[{target:'latest_image'},attachment.id],[{targetSnippet:'桥上晚霞'},attachment.id]])assert.equal(select(args),id);
  const old=send('assistant','过去发的','text',{createdAt:Date.now()-120100}),only=send('assistant','刚才发的');
  await R.executeTool('recall_message',{},ctx);assert.equal(only.meta.kind,'recalled');assert.equal(old.content,'过去发的');
});
test('两分钟内唯一可撤回的气泡即使隔着三十条用户消息也能找到',async()=>{
  const {state,ctx,send}=fixture(),first=send('assistant','先发的');
  for(let i=0;i<31;i++)send('user','连发 '+i);
  const second=send('assistant','后发的');
  const ambiguous=await R.executeTool('recall_message',{},ctx);
  assert.deepEqual(ambiguous.candidates.map(m=>m.messageId),[second.id,first.id]);
  await R.executeTool('recall_message',{messageId:second.id},ctx);
  await R.executeTool('recall_message',{},ctx);
  assert.equal(state.messages.find(m=>m.id===first.id).meta.kind,'recalled');
});
test('隔离模块提交成功后才加入上下文；故障可查，后续模块继续，取消直接生效',async t=>{
  const {state,ctx}=fixture(),slots=R.contextSlots(),one=R.get('selfie'),two=R.get('outreach');
  const entered=[];
  t.mock.method(one.hooks,'afterAssemble',async c=>{entered.push(one.id);R.addContext(c,one.id,'部分写入');throw Error('fixture isolated error');});
  t.mock.method(two.hooks,'afterAssemble',async c=>{entered.push(two.id);R.addContext(c,two.id,'第二个模块的正文');});
  await R.hooks('afterAssemble',{...ctx,slots});
  assert.deepEqual(entered,[one.id,two.id]);assert.equal(slots.texts().includes('部分写入'),false);
  assert.ok(slots.entries().some(x=>x.owner===two.id&&x.text==='第二个模块的正文'));assert.equal(state.engine.data[one.data].lastError.message,'fixture isolated error');
  const cancel=new AbortController();cancel.abort();
  t.mock.method(one.hooks,'afterAssemble',async()=>checkAbort(cancel.signal));
  await assert.rejects(R.hooks('afterAssemble',{...ctx,slots,signal:cancel.signal}),{name:'AbortError'});
});

test('用户原话在引用和合并转发里保留手打表情，也能按原句定位',()=>{
  const {state,role,send}=fixture(),original=send('user','[轻笑]想吃（鱼片）🐟');
  const reply=send('assistant','今天去吧','text',{meta:{quote:S.quote(state,role.id,original.id)}});
  const nested={id:S.id(),roleId:role.id,type:'forward',meta:{entries:[{type:'text',content:original.content,meta:{quote:reply.meta.quote}}]}};
  const [display,forward]=S.publicMessages([reply,nested],new Map([[role.id,new Set()]]));
  assert.equal(display.meta.quote.content,original.content);assert.equal(forward.meta.entries[0].content,original.content);
  assert.equal(forward.meta.entries[0].meta.quote.content,original.content);
  assert.equal(original.content,'[轻笑]想吃（鱼片）🐟');assert.equal(reply.meta.quote.content,original.content);
  assert.equal(A.resolveMessageTarget(state,role.id,{targetSnippet:'[轻笑]想吃'},{action:'reply_quote'}).message.id,original.id);
});

test('新版恢复原交付顺序和游标，给旧版的待发列表只含尚未送达的气泡',()=>{
  const {state,role,send}=fixture(),E=require('../lib/engine/execution.cjs');
  const user=send('user','继续','text',{status:'pending'}),first=send('assistant','先发这句'),last={...first,id:S.id(),content:'再发这句'};
  const run=E.start(state,{id:S.id(),kind:'chat',roleId:role.id});run.targetId=user.id;run.deliveryVersion=1;
  E.enqueue(state,run.id,first,{kind:'text',step:0});E.enqueue(state,run.id,last,{kind:'text',step:1});run.deliveryCursor=1;
  const backup={format:'pipi-phone',version:1,state:S.backupState(state)};
  assert.deepEqual(backup.state.engine.data.execution.runs[run.id].pendingActionMessages.map(m=>m.id),[last.id]);
  const restored=S.validateBackup(structuredClone(backup),state),copy=E.data(restored).runs[run.id];
  assert.deepEqual(copy.deliveryItems,run.deliveryItems);assert.equal(copy.deliveryCursor,1);assert.equal(copy.resumeDelivery,true);
  const wrong=structuredClone(backup);wrong.state.pipiCompatibility.executionRuns[0].fields.deliveryCursor=3;
  assert.throws(()=>S.validateBackup(wrong,state),/交付/);
  const unrelated=structuredClone(backup);unrelated.state.pipiCompatibility.executionRuns[0].id='unknown';
  assert.throws(()=>S.validateBackup(unrelated,state),/执行记录/);
});
