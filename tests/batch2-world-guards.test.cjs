'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),WB=require('../lib/engine/worldbook.cjs');
const Pipeline=require('../lib/engine/pipeline.cjs'),Models=require('../lib/engine/models.cjs');
const Usage=require('../lib/engine/usage.cjs'),Registry=require('../lib/engine/registry.cjs');
const Routes=require('../lib/routes/engine.cjs');

function fixture(entries){
  const state=S.initial();
  S.apply(state,'role.save',{name:'测试好友'});
  S.apply(state,'worldbook.settings.save',{tokenBudget:5000,recursive:true});
  S.apply(state,'worldbook.save',{name:'测试世界',scope:'global',entries});
  Registry.ensure(state);
  return {state,role:state.roles[0]};
}

test('优先短常驻、当前消息、近期消息和联动，同档遵守权重，大条跳过后仍可放短条',()=>{
  const {state,role}=fixture([
    {title:'长常驻',constant:true,order:999,content:'甲'.repeat(150)},
    {title:'近期',keys:['昨天'],order:900,content:'老街'},
    {title:'当前低',keys:['今天'],order:10,content:'茶馆'},
    {title:'当前高',keys:['今天'],order:20,content:'天气'},
    {title:'联动',keys:['茶馆'],order:999,content:'窗边'},
    {title:'短常驻',constant:true,order:1,content:'南方'},
    {title:'过长',keys:['今天'],order:980,content:'大桥'+'甲'.repeat(300)},
    {title:'不该联动',keys:['大桥'],content:'没有上游'}
  ]);
  const messages=['昨天','今天'].map(content=>({type:'text',content}));
  const plan=WB.planForRole(state,role.id,{messages});
  const small=plan(400),titles=items=>items.map(item=>item.entry.title);
  assert.equal(small.budget,100);
  assert.deepEqual(titles(small.matched),['短常驻','当前高','当前低','近期','联动']);
  assert.deepEqual(titles(small.skippedItems),['过长','长常驻']);
  assert.deepEqual(titles(small.unmatched),['不该联动']);
  assert.ok(small.usedTokens<=small.budget);
  assert.ok(titles(plan(4000).matched).includes('不该联动'));
  assert.deepEqual(titles(plan(400).matched),titles(small.matched));
});

test('大段常驻不抢当前话题的联动空间，宽裕时仍能触发自己的两层联动',()=>{
  const {state,role}=fixture([
    {title:'长背景',constant:true,order:999,content:'码头'+'镇'.repeat(118)},
    {title:'短背景',constant:true,content:'沿海'},
    {title:'当前',keys:['初夏'],content:'渡口'},
    {title:'话题联动',keys:['渡口'],content:'河'.repeat(30)},
    {title:'背景联动',keys:['码头'],content:'渔船'},
    {title:'二层',keys:['渔船'],content:'航线'},
    {title:'三层',keys:['航线'],content:'不应进入'}
  ]);
  const plan=WB.planForRole(state,role.id,{messages:[{type:'text',content:'初夏'}]});
  const titles=cap=>plan(cap).matched.map(row=>row.entry.title);
  assert.deepEqual(titles(400),['短背景','当前','话题联动']);
  assert.deepEqual(titles(800),['短背景','当前','话题联动','长背景','背景联动','二层']);
});

test('同一主模型预览、实发和用量日志使用同一窗口，近期命中和当前命中分档，预览零推理',async t=>{
  const {state,role}=fixture([
    {title:'备注甲',keys:['旧地名'],order:990,content:'历史设定'},
    {title:'备注乙',keys:['本轮文字'],order:1,content:'当前设定'},
    {title:'备注丙',keys:['本轮文字'],order:999,content:'放不下'+'甲'.repeat(3700)},
    {title:'备注丁',keys:['无此词'],content:'未触发内容'}
  ]);
  S.message(state,role,'user','旧地名');S.message(state,role,'assistant','好。');
  const config={id:'fake',model:'test-main',kind:'chat',capabilities:['text'],maxContextTokens:16384,capacity:{maxInputTokens:8192}};
  t.mock.method(Models,'resolveChat',async()=>config);
  const route=Routes.create({readChatContext:id=>{assert.equal(id,role.id);return state;},json:(_,status,json)=>{assert.equal(status,200);return json;}});
  const request={roleId:role.id,text:'本轮文字',includeRecent:true};
  const before=await route.postEngineWorldbookPreview(null,request);
  assert.equal(before.budget,2048);assert.equal(before.maxContextTokens,8192);
  assert.deepEqual(before.selected.map(x=>x.reason),['keyword','recent']);
  assert.deepEqual(before.counts,{selected:2,skipped:1,unmatched:1});
  assert.equal(state.messages.length,2);assert.deepEqual(before.recent,[]);
  const target=S.message(state,role,'user',request.text);
  let calls=0;
  const modelApi={resolveChat:Models.resolveChat,call:async(_,req)=>{
    calls++;
    const body=JSON.stringify(await req.prepareMessages(config,req.messages));
    assert.match(body,/当前设定/);assert.match(body,/历史设定/);assert.doesNotMatch(body,/放不下|未触发内容|备注甲/);
    req.onUsage({at:Date.now(),purpose:'chat',model:config.model,modelId:config.id,success:true});
    return {model:config,message:{content:'知道啦。'}};
  }};
  await Pipeline.run({getState:()=>state,mutate:fn=>({state,value:fn(state)}),roleId:role.id,targetId:target.id,modelApi,onUsage:row=>Usage.record(state,row)});
  assert.equal(calls,1);
  const log=Usage.report(state).logs.items[0].worldbook;
  for(const key of ['budget','usedTokens','counts','selected','skipped','unmatched'])assert.deepEqual(log[key],before[key]);
  assert.doesNotMatch(JSON.stringify(log),/旧地名|本轮文字|备注|设定|测试好友/);
  assert.deepEqual((await route.postEngineWorldbookPreview(null,request)).recent[0].worldbook,log);
});

test('整轮空间不足时，实际用量记为跳过，不丢掉未匹配项，也不影响换大模型重试',async t=>{
  const {state,role}=fixture([
    {title:'灯光',constant:true,position:'before_char',content:'凌晨亮灯'},
    {title:'门铃',keys:['书店'],position:'after_char',content:'门口挂着铜铃'},
    {title:'猫',keys:['书店'],position:'before_recent',content:'窗边有只白猫'},
    {title:'沿革',keys:['书店'],content:'旧址'+'甲'.repeat(10000)},
    {title:'其他',keys:['码头'],content:'停着小船'}
  ]);
  for(let i=0;i<15;i++){
    S.message(state,role,'user','旅行第'+i+'天。'+'我在海边看日出。'.repeat(30));
    S.message(state,role,'assistant','下次一起去散步。'.repeat(30));
  }
  const small={id:'small',model:'small',kind:'chat',capabilities:['text'],maxContextTokens:4096};
  const large={...small,id:'large',model:'large',maxContextTokens:32768};
  t.mock.method(Models,'resolveChat',async()=>small);
  const text='今天去书店吧。',preview=await Pipeline.previewWorldbook(state,role.id,text);
  assert.deepEqual(preview.counts,{selected:3,skipped:1,unmatched:1});
  const target=S.message(state,role,'user',text),logs=[],bodies=[];
  const modelApi={resolveChat:Models.resolveChat,call:async(_,req)=>{
    for(const config of [small,large]){
      bodies.push(JSON.stringify(await req.prepareMessages(config,req.messages)));
      req.onUsage({at:Date.now(),purpose:'chat',model:config.model,modelId:config.id,success:config===large});
    }
    return {model:large,message:{content:'好呀。'}};
  }};
  await Pipeline.run({getState:()=>state,mutate:fn=>({state,value:fn(state)}),roleId:role.id,targetId:target.id,modelApi,
    onSummaryDue:()=>{},onUsage:row=>logs.push(Usage.details(row).worldbook)});
  assert.match(bodies[0],/今天去书店吧/);
  assert.doesNotMatch(bodies[0],/凌晨亮灯|门口挂着铜铃|窗边有只白猫|旧址|小船/);
  for(const phrase of ['凌晨亮灯','门口挂着铜铃','窗边有只白猫'])assert.ok(bodies[1].includes(phrase));
  assert.deepEqual(logs[0]?.counts,{selected:0,skipped:4,unmatched:1});
  assert.equal(logs[0].usedTokens,0);
  assert.deepEqual(logs[0].skipped,[...preview.selected,...preview.skipped]);
  assert.deepEqual(logs[0].unmatched,preview.unmatched);
  assert.deepEqual(logs[1].counts,preview.counts);
  assert.deepEqual(logs[1].selected,preview.selected);
  assert.doesNotMatch(JSON.stringify(logs),/书店|灯光|白猫|铜铃|旧址/);
});

test('试聊排除已整理、已撤回和其他好友消息，按最近轮数裁剪，保留输入空格',async t=>{
  const {state,role}=fixture([
    {title:'旧记录',keys:['裁掉','已撤','外人','已整理'],content:'不能带入'},
    {title:'保留空格',matchMode:'regex',keys:['/^ 测试$/'],content:'可以带入'}
  ]);
  t.mock.method(Models,'resolveChat',async()=>({model:'估算',maxContextTokens:4096}));
  S.apply(state,'role.save',{name:'其他好友'});
  S.message(state,state.roles.find(r=>r.id!==role.id),'user','外人');
  const anchor=S.message(state,role,'user','已整理');
  state.engine.summaries[role.id]={coveredMessageId:anchor.id,coveredUntil:anchor.createdAt};
  S.message(state,role,'user','已撤','text',{meta:{recalledBy:'user'}});
  const first=await Pipeline.previewWorldbook(state,role.id,' 测试');
  assert.equal(first.budget,1024);assert.equal(first.selected.length,1);
  S.message(state,role,'user','裁掉');S.message(state,role,'assistant','回复');
  Registry.apply(state,'compression',{strategy:'truncate',maxTurns:1});
  const next=await Pipeline.previewWorldbook(state,role.id,'测试');
  assert.equal(next.selected.length,0);
});
