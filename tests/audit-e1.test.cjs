// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),P=require('../lib/engine/pipeline.cjs'),R=require('../lib/engine/registry.cjs');
const A=require('../lib/engine/actions.cjs'),E=require('../lib/engine/execution.cjs');
const Core=require('../lib/engine/schedule-core.cjs'),Life=R.get('life-moments'),Outreach=R.get('outreach');
const {chat}=require('./reply-chat-fixture.cjs');
const actions=['send_redpacket','send_transfer','like_moment','comment_moment'];
const modes=value=>Object.fromEntries(actions.map(key=>[key,value]));
function setup(settings={},patch={}){
  const s=S.initial();s.settings.modules.actions=settings;
  S.apply(s,'role.save',{name:'故人',...patch});
  const role=s.roles[0],save=changes=>S.apply(s,'role.save',{id:role.id,actionPermissions:changes});
  const tools=(friend=role)=>R.tools(s,friend,{capabilities:['text','tool_use']}).map(x=>x.function.name).filter(key=>actions.includes(key));
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId:role.id,kind:'chat'};
  function ask(text,meta){
    S.message(s,role,'user',text);const m=s.messages.at(-1);m.status='pending';if(meta)m.meta=meta;
    ctx.targetId=m.id;ctx.liveRequestIds=new Set([m.id]);return m;
  }
  return {s,role,ctx,ask,save,tools};
}
test('E1 旧库字段仅保留在原数据，保存、读档、备份恢复都忽略旧选择和无效值',()=>{
  const {s,role,save,tools}=setup({allowMoments:false,dailyRedpacketLimit:0});
  assert.equal(Object.hasOwn(role,'actionPermissions'),false);
  save(modes('auto'));assert.equal(Object.hasOwn(role,'actionPermissions'),false);
  const original=modes('deny');role.actionPermissions=structuredClone(original);
  S.defaults(s);
  for(const value of [modes('auto'),modes('request'),{like_moment:true},{send_wallet:'auto'},null,[]]){
    save(value);assert.deepEqual(role.actionPermissions,original);
    const copy=S.backupState(s);assert.equal(Object.hasOwn(copy.roles[0],'actionPermissions'),false);
    copy.roles[0].actionPermissions=value;
    const restored=S.validateBackup({format:'pipi-phone',version:1,state:copy},s);
    assert.equal(Object.hasOwn(restored.roles[0],'actionPermissions'),false);
    assert.deepEqual(R.tools(restored,restored.roles[0],{}).map(x=>x.function.name).filter(k=>actions.includes(k)),['send_transfer']);
  }
  assert.equal(Object.hasOwn(S.publicState(s).roles[0],'actionPermissions'),false);
  S.apply(s,'role.save',{id:role.id,bio:'原有好友的签名'});
  assert.deepEqual(role.actionPermissions,original);assert.equal(role.bio,'原有好友的签名');
  assert.deepEqual(tools(),['send_transfer']);
  R.apply(s,'actions',{allowMoments:true,dailyRedpacketLimit:5});
  assert.deepEqual(tools().sort(),[...actions].sort());
});
test('第 4 站：设定影响模型判断，不按关键词拦截，工具说明不再重复拼接说教尾巴',async t=>{
  for(const prompt of ['身处异世，金钱无法跨界。','不发红包，也绝不会转账。']){
    const f=chat(t,()=>({message:{role:'assistant',content:'这里的钱带不过去。'}}));
    f.role.prompt=prompt;f.role.actionPermissions=modes('deny');
    const msg=f.add('user','能不能给我转五十块钱买奶茶？');msg.status='pending';
    await f.run({targetId:msg.id,tools:R.tools});
    const req=f.requests[0],specs=req.tools.map(t=>t.function).filter(t=>actions.includes(t.name));
    assert.deepEqual(specs.map(t=>t.name).sort(),[...actions].sort());
    for(const spec of specs)assert.doesNotMatch(spec.description,/工具可用不代表|不重复操作/);
    assert.ok(req.messages[0].content.includes(prompt));assert.match(req.messages[0].content,/是否调用按角色设定决定/);
    assert.equal(f.s.wallet.transactions.length,0);
  }
});
test('E1 日程保留故事、同伴和否定语义，不能凭空完成应用外操作',()=>{
  for(const profile of Object.keys(Core.SLEEP_PROFILES)){
    for(const phrase of ['住在同一个院子，一起看电影','去你家','同居在浮空岛','只在线上聊天，不去你家','和朋友一起吃饭','没有给你打电话']){
      assert.equal(Core.containsForbidden(phrase,[],profile),false,phrase);
    }
    assert.ok(Core.containsForbidden('已经通过本应用给你打电话',[],profile));
  }
});
test('第 4 站：实际发送的聊天提示保留语言、动作、世界、线上渠道和不露馅底线，去掉硬说话禁令',async t=>{
  for(const prompt of ['与用户同住一个院子。（挥手）','异世夜班，文言长信。','只在线上认识，冷淡寡言。','']){
    const f=chat(t,()=>({message:{role:'assistant',content:'（挥手）\n归矣。'}}));
    f.role.prompt=prompt;const m=f.add('user','晚上好');m.status='pending';
    await f.run({targetId:m.id});
    const first=f.requests[0].messages[0].content;
    assert.ok(first.includes(prompt||f.role.name));
    assert.match(first,/通过手机线上交流/);assert.match(first,/实际结果以工具返回为准/);assert.match(first,/只输出角色对话/);
    assert.doesNotMatch(first,/纯线上关系|不加动作|不用 Markdown|无需解释工具本身|未成功时不声称|不得谎称|不重演或拼接/);
  }
});

function post(s,authorId='me',content='午后花开',at=Date.now()){
  const row={id:S.id(),content,authorId,createdAt:at,visibility:'all',images:[],image:'',location:'',likes:[],comments:[],mentions:[]};
  s.moments.push(row);return row;
}
const payment={amountYuan:5,note:'点心'};
test('E1 两位好友共用总开关，关闭拦截伪造工具和旧别名，执行期间关闭也不写入',async()=>{
  const {s,role,ask,ctx,tools}=setup();
  role.actionPermissions=modes('auto');
  S.apply(s,'role.save',{name:'乙'});const other=s.roles[1];other.actionPermissions=modes('deny');
  const moment=post(s);ask('你好');
  const argsFor=name=>name.startsWith('send')?payment:{momentId:moment.id,...(name==='comment_moment'?{text:'花开了'}:{})};
  for(const allowPayments of [false,true])for(const allowMoments of [false,true]){
    R.apply(s,'actions',{allowPayments,allowMoments});
    const expected=actions.filter(name=>name.startsWith('send')?allowPayments:allowMoments).sort();
    for(const friend of [role,other]){
      assert.deepEqual(tools(friend).sort(),expected);
      for(const name of [...actions,'wallet_action','life_action'].filter(name=>!expected.includes(name)))
        await assert.rejects(R.executeTool(name,argsFor(name),{...ctx,roleId:friend.id}),/不可用/);
    }
  }
  for(const name of actions){
    R.apply(s,'actions',{allowPayments:true,allowMoments:true});
    await assert.rejects(R.executeTool(name,argsFor(name),{...ctx,mutate:fn=>{
      R.apply(s,'actions',{[name.startsWith('send')?'allowPayments':'allowMoments']:false});return ctx.mutate(fn);
    }}),{code:'ACTION_DISABLED'});
  }
  assert.equal(s.wallet.roleBalances[role.id],100000);assert.equal(s.wallet.transactions.length,0);
  assert.deepEqual(moment.likes,[]);assert.deepEqual(moment.comments,[]);
});
test('E1 总开关打开时，旧选择、问候和事先写过的人设都不再决定工具列表',async()=>{
  const {s,role,ask,ctx,tools}=setup();
  role.prompt='不主动发红包，不会为用户点赞。';
  for(const mode of ['deny','request','auto']){
    role.actionPermissions=modes(mode);
    for(const text of ['晚上好','给我转五块','别转账了','点赞会通知别人吗？']){
      ask(text);assert.deepEqual(tools().sort(),[...actions].sort());
    }
  }
  role.actionPermissions=modes('deny');ask('晚上好');
  const m=post(s);await R.executeTool('like_moment',{momentId:m.id},ctx);
  await R.executeTool('comment_moment',{momentId:m.id,text:'好看'},ctx);
  for(const name of ['send_transfer','send_redpacket'])await R.executeTool(name,payment,ctx);
  assert.deepEqual(m.likes,[role.id]);assert.equal(m.comments[0].content,'好看');
  assert.equal(s.wallet.transactions.length,2);assert.equal(s.wallet.roleBalances[role.id],99000);
});
test('E1 共用开关下红包和转账重放、改备注与恢复均不会二次扣款',async()=>{
  for(const name of ['send_transfer','send_redpacket']){
    const {s,role,ctx,ask,tools}=setup();
    ask(name==='send_transfer'?'请给我转五块钱':'给我发一个5元的红包');assert.deepEqual(tools().sort(),[...actions].sort());
    const runId=S.id();E.start(s,{id:runId,roleId:role.id});let live=s;
    const request={...ctx,getState:()=>live,mutate:fn=>({state:live,value:fn(live)}),executionId:runId,opSeq:{[name]:1}};
    const first=await E.execute(name,payment,{...request,callId:'first'},R.executeTool);
    live=structuredClone(s);E.recover(live);
    const replay=await E.execute(name,{...payment,note:'新备注'},{...request,callId:'retry'},R.executeTool);
    assert.equal(replay.id,first.id);
    const duplicate=await R.executeTool(name,payment,request);assert.equal(duplicate.id,first.id);
    await assert.rejects(R.executeTool(name,{...payment,note:'伪造的新备注'},request));
    assert.equal(live.wallet.transactions.length,1);assert.equal(live.wallet.roleBalances[role.id],99500);
    assert.equal(live.messages.filter(m=>m.sender==='assistant').length,1);
    const copy=S.backupState(live);copy.roles[0].actionPermissions=modes('deny');
    live=S.validateBackup({format:'pipi-phone',version:1,state:copy},live);
    const restored=await R.executeTool(name,payment,{...request,executionId:S.id()});
    assert.equal(restored.id,first.id);assert.equal(live.wallet.roleBalances[role.id],99500);
    assert.equal(live.wallet.transactions.length,1);
    live.settings.modules.actions.allowPayments=false;
    await assert.rejects(R.executeTool(name,payment,request));
  }
});
test('E1 新旧动态编号、隐私、仅聊天和黑名单继续生效',async()=>{
  const {s,role,ctx,ask,tools}=setup();role.actionPermissions=modes('request');
  const old=post(s,'me','旧的溪流',Date.now()-30*86400000),latest=post(s,'me','新发的烟花');
  ctx.momentIds=[old.id,latest.id];
  const first=ask('帮我给最新的朋友圈点个赞');assert.deepEqual(tools().sort(),[...actions].sort());
  await assert.rejects(R.executeTool('like_moment',{momentId:'3'},ctx));
  await R.executeTool('like_moment',{momentId:'2'},ctx);
  assert.deepEqual(old.likes,[]);assert.deepEqual(latest.likes,[role.id]);first.status='sent';
  ask('请评论我的朋友圈第1条');
  await R.executeTool('comment_moment',{momentId:'1',text:'[冷笑] 看到了。'},ctx);
  assert.equal(old.comments[0].content,'看到了。');
  role.permissions.hideMyMoments=true;
  await assert.rejects(R.executeTool('comment_moment',{momentId:'1',text:'啊'},ctx));
  role.permissions.onlyChat=true;assert.deepEqual(tools().sort(),['send_redpacket','send_transfer']);
  role.permissions.blocked=true;assert.deepEqual(tools(),[]);
  await assert.rejects(R.executeTool('send_transfer',payment,ctx));assert.equal(s.wallet.transactions.length,0);
});
test('E1 首次请求和执行之间关闭总开关，模型自造转账调用不会进入实际处理器',async t=>{
  let executed=0;
  const f=chat(t,(_body,n)=>{
    if(n!==1)return {message:{role:'assistant',content:'没有转账。'}};
    R.apply(f.s,'actions',{allowPayments:false});
    return {message:{role:'assistant',tool_calls:[{id:'x',type:'function',function:{name:'send_transfer',arguments:JSON.stringify(payment)}}]}};
  });
  const msg=f.add('user','请给我转账5元');msg.status='pending';
  await f.run({targetId:msg.id,tools:R.tools,executeTool:()=>{executed++;return {ok:true};}});
  assert.ok(f.requests[0].tools.some(t=>t.function.name==='send_transfer'));
  assert.ok(!f.requests[1].tools.some(t=>t.function.name==='send_transfer'));
  assert.equal(executed,0);assert.equal(f.s.wallet.transactions.length,0);
  const log=require('../lib/log.cjs').recent().findLast(row=>row.fields?.action==='send_transfer');
  assert.equal(log.message,'互动动作未执行成功');assert.doesNotMatch(JSON.stringify(log),/点心|amountYuan|请给我转账/);
});

test('E1 主动联系沿用固定开场、毒舌、黏人风格，不追问的硬要求已移除，关闭后不触发',async t=>{
  for(const [persona,answer] of [['寡言，永远只用在吗开头','在吗'],['说话毒舌','你这效率，蜗牛都到家了。'],['黏人，喜欢追问','为什么没回我呀？']]){
    const f=chat(t,()=>({message:{role:'assistant',content:answer}})),{s,role}=f;
    const now=Date.parse('2026-11-21T12:00:00Z');s.settings.timezone='UTC';role.prompt=persona;role.outreachEnabled=false;
    s.settings.modules.outreach={mode:'custom',quietHoursEnabled:false,minIdleMinutes:5,maxIdleMinutes:5};
    const entries=[],tick=at=>Outreach.jobs[0].run({...f.opts,now:at,isBusy:()=>false,initiate:(_,entry)=>{entries.push(entry);return true;}});
    await tick(now);await tick(now+300001);assert.equal(entries.length,0);
    role.outreachEnabled=true;await tick(now+360000);await tick(now+660001);assert.equal(entries.length,1);
    const entry=entries[0];assert.equal(entry.allowNoAction,false);
    assert.match(entry.instruction,/问候方式、是否追问、篇幅和排版均按角色设定/);
    assert.doesNotMatch(entry.instruction,/不要用在吗|不追问|想念|只挑一个/);
    assert.equal(await f.run({...entry,now:()=>now+660001}),answer);
    assert.ok(f.requests[0].messages[0].content.includes(persona));
    s.engine.data.outreach.replyFacts={[role.id]:['上条未回']};
    const notes=[];Outreach.hooks.afterAssemble({...f.opts,role,turnNotes:notes});
    assert.match(notes[0],/还没回复/);assert.doesNotMatch(notes[0],/不追问/);
  }
});
test('E1 非强制定时主动消息可以不行动，免打扰时不请求',async()=>{
  const {s,role,ctx}=setup();s.settings.timezone='UTC';role.outreachEnabled=true;
  const noon=Date.parse('2026-11-21T12:00:00Z');
  s.settings.modules.outreach={mode:'custom',quietHoursEnabled:true,quietStart:'22:00',quietEnd:'08:00',minIdleMinutes:5,maxIdleMinutes:5};
  const seen=[],tick=now=>Outreach.jobs[0].run({...ctx,now,isBusy:()=>false,initiate:(_,entry)=>{seen.push(entry);return true;}});
  await tick(noon-12*3600000);await tick(noon-11*3600000);assert.equal(seen.length,0);
  s.engine.data.outreach.holds[role.id]={createdAt:noon-60000,dueAt:noon,reason:'等我一会儿',attempts:0};
  await tick(noon);assert.equal(seen.length,1);assert.equal(seen[0].allowNoAction,true);
  assert.match(seen[0].instruction,/\[NO_ACTION\]/);assert.doesNotMatch(seen[0].instruction,/问一句忙完了吗/);
});
const prose='《月上》\n（推窗）[轻笑]\n'+['归来时雨刚停。','院子里的树发了新芽。','檐下还是老样子。','谁在门口留的伞？'].join('\n');
const shownProse=prose.replace('[轻笑]','');
function publicFixture(){
  const f=setup({},{prompt:'居于同一庭院。长篇分行，保留动作和标题。',momentsAutoEnabled:true});
  const {s,role,ctx}=f,requests=[],at=Date.now();
  const slot={activity:'推窗',scene:'庭院',startAt:at-60000,endAt:at+3600000,restType:'none'};
  const scheduleSnapshot=()=>({day:'2026-11-21',version:'v1',phone:'free',currentSlot:slot,mood:'平静'});
  const modelApi={call:async(_s,options)=>{requests.push(options.messages);options.beforeRequest?.();return {message:{content:JSON.stringify({skip:false,text:prose})}};}};
  Object.assign(ctx,{now:at,clock:()=>at,signal:new AbortController().signal,complete(){},scheduleSnapshot,modelApi});
  S.apply(s,'worldbook.save',{name:'故事',scope:'global'});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'常驻',content:'公开的岛屿',constant:true});
  Life.saveRoleSettings(s,role.id,{enabled:true,useMemory:false,useChat:false});
  return {...f,requests};
}
test('E1 手动文字、带配图决策、自动发圈和评论共用人设和公开世界书开关，保留长文分行与动作',async t=>{
  for(const affectMoments of [false,true]){
    const {s,role,ctx,requests}=publicFixture();
    S.apply(s,'worldbook.settings.save',{affectMoments});
    const f=chat(t,()=>({message:{role:'assistant',content:prose}}));
    s.settings.ai=f.s.settings.ai;
    const privateText='只有私聊中才出现的秘密内容';
    S.message(s,role,'user',privateText);
    assert.equal(await P.run({...ctx,kind:'moment',modelApi:undefined,now:ctx.clock}),shownProse);
    requests.push(f.requests[0].messages);
    // Use different days so both paths actually publish the long-form fixture.
    await Life.publishManualMoment({...ctx,clock:()=>ctx.now-86400000});assert.equal(s.moments.at(-1).content,shownProse);
    assert.equal((await Life.runNow(ctx)).status,'published');assert.equal(s.moments.at(-1).content,shownProse);
    const m=s.moments.at(-1);m.comments.push({id:S.id(),authorId:'me',content:'你看到了吗',createdAt:ctx.now});
    await Life.respondComments(ctx);assert.equal(m.comments[1].content,shownProse);
    assert.equal(requests.length,4);
    for(const messages of requests){
      const prompt=messages[0].content;
      assert.ok(prompt.includes(role.prompt));assert.equal(prompt.includes('公开的岛屿'),affectMoments);
      assert.ok(!JSON.stringify(messages).includes(privateText));
      assert.doesNotMatch(prompt,/1~3|简短|一句一换行|不要对着|不加引号|括号舞台|不使用 \[轻笑\]/);
    }
    await assert.rejects(A.execute('post_moment',{text:privateText.slice(0,5)+'[轻笑]'+privateText.slice(5)},ctx),{code:'MOMENT_PRIVATE_QUOTE'});
  }
});
test('E1 后台评论遵循总开关，旧选择不拦截，生成中关闭不落库',async()=>{
  for(const mode of ['disabled','revoked','enabled']){
    const {s,role,ctx,requests}=publicFixture();
    role.actionPermissions=modes('deny');R.apply(s,'actions',{allowMoments:mode!=='disabled'});
    const m=post(s,role.id);m.comments=[{id:S.id(),authorId:'me',content:'路过',createdAt:ctx.now}];
    if(mode==='revoked'){
      const call=ctx.modelApi.call;
      ctx.modelApi.call=async(...args)=>{const reply=await call(...args);R.apply(s,'actions',{allowMoments:false});return reply;};
      await assert.rejects(Life.respondComments(ctx),/不可发布可见朋友圈/);
    }else await Life.respondComments(ctx);
    assert.equal(requests.length,mode==='disabled'?0:1);assert.equal(m.comments.length,mode==='enabled'?2:1);
    if(mode==='enabled')assert.equal(m.comments[1].replyTo,m.comments[0].id);
  }
});
test('E1 旧语音外壳与纯文字动作在生成、存储、引用、转发、动态和评论上分流',async t=>{
  const legacy='【语音】[轻笑]花开了[耳语]',text='[冷笑]花开了';
  const f=chat(t,()=>({message:{role:'assistant',content:legacy}}));
  assert.equal(await f.run({targetId:f.add('user','你在干嘛？').id}),'花开了');
  const {s,role,ctx}=setup();
  const entries=[text,legacy].map(content=>({type:'text',sender:'assistant',content}));
  entries.push({sender:'assistant',type:'voice',content:text,meta:{transcript:text}});
  const forwarded={sender:'user',type:'forward',meta:{entries}};
  const quoted={sender:'user',type:'text',content:'嗯',meta:{quote:{sender:'assistant',type:'voice',content:text}}};
  const copies=S.publicMessages([forwarded,quoted].map(m=>({...m,id:S.id(),roleId:role.id})),new Map());
  assert.deepEqual(copies[0].meta.entries.map(x=>x.content),['花开了','花开了','花开了']);
  assert.equal(copies[1].meta.quote.content,'花开了');
  const msg=S.message(s,role,'user','今天天气');await A.execute('reply_quote',{messageId:msg.id,text:'【语音】[轻笑]雨停了[耳语]'},ctx);
  assert.equal(s.messages.at(-1).content,'雨停了');
  const weather=await A.execute('post_moment',{text:'[冷笑]雨停了'},ctx);
  assert.equal(s.moments.find(m=>m.id===weather.momentId).content,'雨停了');
  const posted=await A.execute('post_moment',{text},ctx);await A.execute('comment_moment',{momentId:posted.momentId,text:legacy},ctx);
  const visible=S.publicState(s).moments.find(m=>m.id===posted.momentId);assert.equal(visible.content,'花开了');assert.equal(visible.comments[0].content,'花开了');
});

test('E1 图片内部状态只在投影时排除，近似文本和用户同文继续发送',async t=>{
  const f=chat(t),hidden=['图片生成失败','部分图片生成失败','图片生成中断，未自动重试'];
  f.add('user','给我看张照片');
  for(const content of hidden)f.add('system',content);
  const target=f.add('user','喝水了吗？');target.status='pending';
  const before=structuredClone(f.s.messages);
  const projected=P.records(f.s,f.role.id,target.id);assert.equal(projected.length,2);
  assert.equal(P.renderHistory(f.s,f.s.messages,false,undefined,new Set()).length,2);
  assert.deepEqual(f.s.messages,before);
  await f.run({targetId:target.id});
  assert.doesNotMatch(JSON.stringify(f.requests[0].messages),/图片生成失败|图片生成中断/);
  const keep=[...hidden.map(content=>f.add('user',content)),f.add('system','图片生成失败。'),f.add('assistant',hidden[1])];
  const typed=f.add('system',hidden[0]);typed.meta={kind:'notice'};keep.push(typed);
  const ids=new Set(P.records(f.s,f.role.id).map(m=>m.id));
  for(const m of keep)assert.ok(ids.has(m.id));
  assert.equal(P.renderHistory(f.s,keep,false,undefined,new Set()).length,keep.length);
});
test('E1 照片失败的灰字作为事实告诉模型，不算用户或角色说的话，存档往返后仍有效',async t=>{
  const D=require('../lib/engine/delivery.cjs');
  for(const [count,fact] of [[0,/\[系统记录\] 角色刚才要发的照片没有生成，用户没有收到。/],[1,/\[系统记录\] 角色刚才要发的照片只生成了一部分/]]){
    const f=chat(t);
    f.add('user','拍给我看');f.add('assistant','我去拍一张。');
    f.s.messages.push(D.photoFailureMessage({roleId:f.role.id,count,at:Date.now()}));
    const restored=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(f.s)},f.s);
    assert.equal(restored.messages.at(-1).meta.photoFailed,count?'partial':'all');
    f.s.messages=restored.messages;
    const target=f.add('user','我没收到呀');target.status='pending';
    await f.run({targetId:target.id});
    const sent=JSON.stringify(f.requests[0].messages);
    assert.match(sent,fact);assert.doesNotMatch(sent,/图片生成失败/);
  }
});
test('E1 同一批可发两笔，后续换编号、改备注重试不会再扣虚拟余额',async t=>{
  for(const name of ['send_transfer','send_redpacket']){
    const call=(id,note)=>({id,type:'function',function:{name,arguments:JSON.stringify({...payment,note})}});
    const f=chat(t,(_body,n)=>({message:n<=2?{role:'assistant',tool_calls:[call('a'+n,'第一笔'+n),call('b'+n,'第二笔'+n)]}:{role:'assistant',content:'请查收。'}}));
    const msg=f.add('user','发两笔各五元');msg.status='pending';
    await f.run({targetId:msg.id,tools:R.tools,executeTool:R.executeTool});
    assert.equal(f.requests.length,3);
    assert.deepEqual(f.s.wallet.transactions.map(t=>t.note),['第一笔1','第二笔1']);
    assert.equal(f.s.wallet.roleBalances[f.role.id],99000);
    assert.equal(new Set(f.s.wallet.transactions.map(t=>t.requestId)).size,2);
  }
});
test('E1 长文不在两千字截断，超过存储上限或出现私人资料时拒发，配图失败不静默发纯文字',async t=>{
  const {s,role,ctx}=publicFixture(),long='[轻笑]\n'+('岛上月亮升起来了。\n'.repeat(255))+'（合上书）';
  s.settings.ai.sources.push({id:'img-src',name:'img',baseUrl:'https://isolated.invalid/v1',key:'k'});
  s.settings.ai.models.push({id:'img-m',sourceId:'img-src',kind:'image',model:'img',capabilities:[]});
  s.settings.ai.assign.image='img-m';
  let failPhoto=true;
  const spy=t.mock.method(R.get('selfie'),'generateRolePhoto',async()=>{
    if(failPhoto)throw Error('配图生成失败');
    return [{id:'p1',image:'/api/media/'+'a'.repeat(64)+'.png',prompt:'无人海滩'}];
  });
  t.mock.method(R.get('selfie'),'canAttachMomentsPhoto',()=>true);
  const send=text=>Life.publishManualMoment({...ctx,modelApi:{call:async()=>({message:{content:JSON.stringify({skip:false,text,imagePrompt:'无人海滩',kind:'scene'})}})}});
  await assert.rejects(send(long),/配图生成失败/);
  assert.equal(spy.mock.callCount(),1);assert.equal(s.moments.length,0);
  failPhoto=false;
  await send(long);assert.equal(spy.mock.callCount(),2);assert.equal(s.moments[0].content,long.replace('[轻笑]\n',''));assert.equal(s.moments[0].images.length,1);
  await assert.rejects(send('风'.repeat(10001)),err=>err.manualRetry===true);
  await assert.rejects(A.execute('post_moment',{text:'我的手机号是 13812345678'},ctx),/隐私/);
  assert.equal(s.moments.length,1);assert.equal(s.moments[0].authorId,role.id);
});

test('第 5 站：普通聊天默认可见零钱余额与最近五条可见朋友圈，权限撤销仍生效',async t=>{
  const f=chat(t,()=>({message:{role:'assistant',content:'傍晚了。'}}));
  f.role.prompt='不爱说话但会转账，不主动给人发红包。';
  f.role.actionPermissions=modes('request');
  post(f.s,'me','旧日烟花',Date.now()-90*86400000);post(f.s,'me','今晨海边');
  for(const [i,input] of ['你好','零钱余额是多少？','请给我转账5元','请给我的朋友圈点个赞'].entries()){
    const msg=f.add('user',input);msg.status='pending';
    await f.run({targetId:msg.id,tools:R.tools});msg.status='sent';
    const body=f.requests[i],prompt=JSON.stringify(body.messages);
    assert.deepEqual(body.tools.map(t=>t.function.name).filter(k=>actions.includes(k)),['comment_moment','like_moment','send_redpacket','send_transfer']);
    assert.ok(prompt.includes('你的虚拟零钱余额'));
    assert.ok(prompt.includes('旧日烟花'));
    assert.ok(prompt.includes('今晨海边'));
    f.add('assistant','傍晚了。');
  }
  const current=f.add('user','请给我转账5元');current.status='pending';
  const config={id:'mock',maxContextTokens:128000,capabilities:['text','tool_use']};
  let sent=false;
  const modelApi={resolve:()=>config,call:async(_state,req)=>{
    await req.prepareMessages(config,structuredClone(req.messages));
    R.apply(f.s,'actions',{allowPayments:false});req.beforeRequest();sent=true;
  }};
  await assert.rejects(f.run({targetId:current.id,tools:R.tools,modelApi}),{code:'ACTION_REVOKED'});
  assert.equal(sent,false);assert.equal(f.s.wallet.transactions.length,0);
});
test('E1 每日额度为零只关对应工具，写入时复查限额，直接转账不能绕过总开关',async()=>{
  const {s,role,tools,ctx}=setup();
  for(const [limit,name] of [['dailyRedpacketLimit','send_redpacket'],['dailyTransferLimit','send_transfer']]){
    R.apply(s,'actions',{[limit]:0});assert.deepEqual(tools().sort(),actions.filter(k=>k!==name).sort());
    R.apply(s,'actions',{[limit]:1});
    await assert.rejects(R.executeTool(name,payment,{...ctx,mutate:fn=>{
      R.apply(s,'actions',{[limit]:0});return ctx.mutate(fn);
    }}),{code:'ACTION_DISABLED'});
    R.apply(s,'actions',{[limit]:1});
  }
  const stale=R.values(s,'actions');R.apply(s,'actions',{allowPayments:false});
  assert.throws(()=>A.transfer(s,role.id,{type:'transfer',amountCents:5},'assistant',stale),{code:'ACTION_DISABLED'});
  assert.equal(s.wallet.transactions.length,0);assert.equal(s.wallet.roleBalances[role.id],100000);
});
