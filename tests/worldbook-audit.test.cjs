'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const WB=require('../lib/engine/worldbook.cjs'),S=require('../lib/state.cjs');

function fixture(entries,settings={}){
  const s=S.initial();
  S.apply(s,'role.save',{name:'林晚'});
  S.apply(s,'role.save',{name:'阿星'});
  const [a,b]=s.roles.map(r=>r.id);
  S.apply(s,'worldbook.settings.save',{tokenBudget:300,...settings});
  if(entries.length)S.apply(s,'worldbook.save',{name:'设定一',entries});
  const lookup=(text,cap)=>WB.resolveForRole(s,a,{messages:[{type:'text',content:text}],maxContextTokens:cap});
  return {s,a,b,lookup};
}
function preview(s,text,{readiness=true}={}){
  const input={value:text},output={},tokens={};
  const selectors={'[data-wb-test-input]':input,'[data-wb-test-out]':output,'[data-wb-tok]':tokens};
  const tester={dataset:{wbAction:'tester'}};
  const view={classList:{add(){}},querySelector:key=>selectors[key]||null,querySelectorAll:key=>key==='[data-wb-action]'?[tester]:[]};
  const window={PipiPicker:{select:()=>''},Pipi:{openModal(){},getState:()=>s,esc:String}};
  const ctx=vm.createContext({window,URL,document:{querySelector:()=>view}});
  const scripts=['chat-readiness','worldbook-patterns','worldbooks'];
  for(const name of scripts)if(readiness||name!=='chat-readiness')vm.runInContext(fs.readFileSync(require.resolve('../public/'+name+'.js'),'utf8'),ctx);
  window.PipiWorldbooks.bind('worldbooks');tester.onclick();input.oninput();
  return {html:output.innerHTML,tokens:tokens.textContent};
}
test('离线单句估算使用自动窗口和输入上限的较小值',()=>{
  const {s}=fixture([],{tokenBudget:1500});
  const model={id:'main',model:'fixture',kind:'chat',sourceId:'site',capabilities:['text'],maxContextTokens:0,discovery:{maxContextTokens:16000,maxInputTokens:2048}};
  s.settings.ai={assign:{chat:model.id},sources:[{id:'site',baseUrl:'https://test.invalid',keySet:true}],models:[model]};
  assert.match(preview(s,'').tokens,/约 0 \/ 512T/);
  model.maxContextTokens=4096;
  assert.match(preview(s,'').tokens,/约 0 \/ 1024T/);
  assert.match(preview(s,'',{readiness:false}).tokens,/约 0 \/ 1500T/);
  model.enabled=false;
  assert.match(preview(s,'').tokens,/约 0 \/ 1500T/);
});
test('空关键词的非常驻导入项保留为停用草稿，不污染私聊和公开朋友圈',()=>{
  const {s,a,lookup}=fixture([],{affectMoments:true});
  S.apply(s,'worldbook.import',{scope:'global',raw:{entries:[
    {comment:'漏填关键词',constant:false,key:[],content:'草稿不得公开'},
    {comment:'向量开关',vectorized:true,key:[],content:'向量未就绪'},
    {comment:'常驻词条',constant:true,key:[],content:'可以公开'}
  ]}});
  const book=s.worldbooks[0],draft=book.entries[0];
  assert.equal(book.entries.length,3);
  assert.equal(draft.constant,false);assert.equal(draft.enabled,false);
  assert.throws(()=>S.apply(s,'worldbook.entry.toggle',{bookId:book.id,entryId:draft.id,enabled:true}),/关键词/);
  assert.deepEqual(lookup('无关').matched.map(x=>x.entry.title),['常驻词条']);
  assert.doesNotMatch(WB.resolveForMoments(s,a),/草稿|向量/);
  S.apply(s,'worldbook.import',{scope:'global',raw:WB.exportBook(book)});
  assert.ok(s.worldbooks[1].entries.every(e=>e.constant===true||e.enabled===false));
  S.apply(s,'worldbook.entry.save',{bookId:book.id,id:draft.id,keys:['春风'],enabled:true});
  assert.match(lookup('春风').beforeRecent,/草稿不得公开/);
});
test('区分大小写的主辅词都不能因折叠丢失，编辑和两类导入同样处理',()=>{
  const entry={title:'笔名',keys:['Xia','xia'],caseSensitive:true,secondaryMode:'and_all',secondaryKeys:['Q','q'],content:'大小写专属'};
  const {s,lookup}=fixture([entry]);
  S.apply(s,'worldbook.import',{scope:'global',raw:WB.exportBook(s.worldbooks[0])});
  S.apply(s,'worldbook.import',{scope:'global',raw:{entries:[{...entry,keysecondary:entry.secondaryKeys,selectiveLogic:3}]}});
  for(const e of s.worldbooks.map(book=>book.entries[0])){
    assert.deepEqual(e.keys,['Xia','xia']);assert.deepEqual(e.secondaryKeys,['Q','q']);
  }
  assert.equal(lookup('xia Qq').matched.length,3);assert.equal(lookup('Xia Q').matched.length,0);
});
test('酒馆独立世界书的 /表达式/标志 在没有 use_regex 时仍会匹配',()=>{
  const {s,lookup}=fixture([]);
  S.apply(s,'worldbook.import',{scope:'global',raw:{entries:{0:{comment:'地名',key:['/东(门|桥)/gi'],content:'东郊有一家花店'}}}});
  assert.equal(lookup('东桥').matched.length,1);
  assert.equal(lookup('其他').matched.length,0);
});
test('超预算的父词条不联动，切换模型按容量重算两层联动，预览与实际一致',()=>{
  const entries=[
    {title:'城镇',keys:['海边'],content:'旧街'+'海'.repeat(1800)},
    {title:'餐厅',keys:['旧街'],content:'北楼的餐厅',order:400},
    {title:'菜品',keys:['北楼'],content:'今天有面包',order:600},
    {title:'第三跳',keys:['面包'],content:'不应出现'}
  ];
  const {s,a}=fixture(entries,{recursive:true,tokenBudget:2200});
  const plan=WB.planForRole(s,a,{messages:[{type:'text',content:'海边'}]});
  const titles=cap=>plan(cap).matched.map(hit=>hit.entry.title).sort();
  assert.deepEqual(titles(4096),[]);
  assert.deepEqual(titles(16384),['城镇','菜品','餐厅'].sort());
  assert.deepEqual(titles(4096),[]);
  s.settings.worldbook.tokenBudget=300;
  const info=preview(s,'海边').html;
  assert.doesNotMatch(info,/联动 · (餐厅|菜品)|未命中词条/);
  assert.match(info,/1 条超出预算未注入/);
});
test('联动辅助条件读取有效的聊天窗口，排除词不会因进入递归层而消失',()=>{
  const {lookup}=fixture([
    {title:'起点',content:'那座灯塔',keys:['海边']},
    {title:'结局',content:'核心秘密',keys:['灯塔'],secondaryMode:'not_any',secondaryKeys:['免剧透']},
    {title:'交通',content:'末班车',keys:['灯塔'],secondaryMode:'and_all',secondaryKeys:['路线','海边']}
  ],{recursive:true});
  const output=lookup('海边路线，免剧透').beforeRecent;
  assert.match(output,/末班车/);assert.doesNotMatch(output,/核心秘密/);
});
test('预算覆盖整段标题和分隔，聊天和朋友圈都不越界',()=>{
  const {s,a,lookup}=fixture([{title:'装满',constant:true,content:'山'.repeat(497)}],{affectMoments:true});
  const result=lookup('');
  assert.ok(WB.estimateTokens(result.afterChar)<=result.budget);
  assert.ok(WB.estimateTokens(WB.resolveForMoments(s,a))<=300);
  assert.doesNotMatch(preview(s,'').html,/常驻 · 装满/);
  assert.ok(lookup('无关',800).budget<=200);
});
test('同名词条号在不同书内独立，混入的其他好友和已撤回内容不触发关键词',()=>{
  const {s,a,b,lookup}=fixture([{title:'甲',keys:['星光'],content:'初见'}]);
  S.apply(s,'worldbook.save',{name:'设定二',scope:'roles',roleIds:[a],entries:[{title:'乙',keys:['星光'],content:'再见'}]});
  s.worldbooks[1].entries[0].id=s.worldbooks[0].entries[0].id;
  assert.deepEqual(lookup('星光').matched.map(x=>x.entry.title),['甲','乙']);
  const messages=[{type:'text',roleId:b,content:'星光'},{type:'text',roleId:a,content:'星光',meta:{kind:'recalled'}}];
  assert.equal(WB.resolveForRole(s,a,{messages}).matched.length,0);
  assert.equal(WB.resolveForRole(s,b,{messages}).matched.length,1);
  assert.match(preview(s,'星光').html,/命中 · 甲/);
  s.settings.worldbook.enabled=false;
  assert.deepEqual(lookup('星光').matched,[]);
  assert.match(preview(s,'星光').tokens,/约 0 /);
});
test('触发正则预算用尽前先检查高优先级项',()=>{
  const {lookup}=fixture([...Array.from({length:15},(_,i)=>({
    title:'低优先'+i,keys:Array.from({length:20},(_,j)=>'低'+i+'号'+j),matchMode:'regex',order:0,content:'无关'
  })),{title:'必查',keys:['热点'],matchMode:'regex',order:999,content:'应命中'}]);
  assert.match(lookup('热点').beforeRecent,/应命中/);
});

test('主动联系的内部示例不激活世界书，真实历史和常驻内容照常激活',async t=>{
  const f=require('./reply-chat-fixture.cjs').chat(t);
  S.apply(f.s,'worldbook.save',{name:'主动联系',entries:[
    {title:'内部字样',keys:['自拍'],content:'HIDDEN_EXAMPLE_HIT'},
    {title:'常驻',constant:true,content:'CONSTANT_HIT'},
    {title:'历史',keys:['桔梗'],content:'REAL_HISTORY_HIT'}
  ]});
  f.add('user','这边开了桔梗。');
  await f.run({outreach:true,instruction:'适合时可以发一张自拍'});
  const body=JSON.stringify(f.requests[0].messages);
  assert.match(body,/适合时可以发一张自拍/);
  assert.match(body,/REAL_HISTORY_HIT/);assert.match(body,/CONSTANT_HIT/);
  assert.doesNotMatch(body,/HIDDEN_EXAMPLE_HIT/);
});
test('自动提醒只由约定原文触发，不扫描系统包装，实际调度与模型请求一致',async t=>{
  const R=require('../lib/engine/registry.cjs'),J=require('../lib/engine/scheduler.cjs'),Runtime=require('../lib/engine/runtime.cjs');
  const {s,a}=fixture([
    {title:'提醒词',keys:['去码头'],content:'REAL_NOTE_HIT'},
    {title:'包装词',keys:['现在到了约定时间'],content:'HIDDEN_TASK_HIT'}
  ]);
  const at=Date.UTC(2026,11,11,12);
  R.ensure(s);R.apply(s,'waiting',{enabled:false});R.apply(s,'segments',{enabled:false});
  J.add(s,a,{note:'去码头',schedule:{type:'once',at},userRequested:false},at-1000);
  const config={id:'fake',kind:'chat',capabilities:['text'],maxContextTokens:64000};
  const seen=[];
  const app={getState:()=>s,getMetadata:()=>({...s,messages:[]}),readChatContext:id=>({...s,messages:s.messages.filter(m=>m.roleId===id)}),
    mutate:fn=>({value:fn(s),state:s}),now:()=>at,modelApi:{resolve:()=>config,call:async(_,req)=>{
      seen.push(JSON.stringify(await req.prepareMessages(config,req.messages)));
      return {model:config,message:{content:'该出门啦。'}};
    }}};
  const rt=Runtime.create(app);t.after(()=>rt.close());
  R.get('scheduler').jobs[0].run({...app,now:at,initiate:rt.initiate,isBusy:rt.isBusy});
  const timeout=Date.now()+6000;
  while(rt.isBusy(a)&&Date.now()<timeout)await new Promise(done=>setTimeout(done,5));
  assert.equal(seen.length,1);assert.match(seen[0],/REAL_NOTE_HIT/);assert.doesNotMatch(seen[0],/HIDDEN_TASK_HIT/);
});

test('卡片与手勾独立，重叠保留，解绑删卡和旧备份来源标记',()=>{
  for(const remove of ['unbind','delete','edit']){
    const {s,a,b}=fixture([]);
    S.apply(s,'worldbook.save',{name:'限定',scope:'roles'});
    const book=s.worldbooks[0];
    S.apply(s,'rolePersona.save',{name:'卡',prompt:'正文',worldbookIds:[book.id]});
    const id=s.rolePersonas[0].id;
    S.apply(s,'rolePersona.bind',{id,changes:[{roleId:b,expectedPersonaId:'',selected:true}]});
    S.apply(s,'worldbook.bind',{id:book.id,scope:'roles',manualRoleIds:[a]});
    assert.deepEqual(book.roleIds,[a,b]);
    const backup={format:'pipi-phone',version:1,state:S.backupState(s)};
    const next=S.validateBackup(backup,s);
    assert.deepEqual(next.worldbooks[0].manualRoleIds,[a]);
    if(remove==='unbind')for(const role of s.roles)S.apply(s,'role.save',{id:role.id,rolePersonaId:''});
    if(remove==='delete')S.apply(s,'rolePersona.delete',{id});
    if(remove==='edit')S.apply(s,'rolePersona.save',{id,worldbookIds:[]});
    assert.deepEqual(book.roleIds,[a]);
    delete backup.state.worldbooks[0].manualRoleIds;
    const old=S.validateBackup(backup,s);
    S.apply(old,'rolePersona.delete',{id});
    assert.deepEqual(old.worldbooks[0].legacyRoleIds,[a,b]);
    assert.deepEqual(old.worldbooks[0].roleIds,[a,b]);
  }
});

test('两张卡选同一本书，取消其中一位好友后，聊天、朋友圈和恢复都遵守最终名单',()=>{
  const {s,a,b}=fixture([],{affectMoments:true});
  S.apply(s,'worldbook.save',{name:'校庆',scope:'roles',roleIds:[a],entries:[{title:'时间',constant:true,content:'校庆在九月'}]});
  const book=s.worldbooks[0];
  S.apply(s,'rolePersona.save',{name:'同学',prompt:'同班',worldbookIds:[book.id]});
  const id=s.rolePersonas[0].id;
  S.apply(s,'rolePersona.save',{name:'同学乙',prompt:'同班',worldbookIds:[book.id]});
  for(const [index,roleId] of [a,b].entries())S.apply(s,'rolePersona.bind',{id:s.rolePersonas[index].id,changes:[{roleId,expectedPersonaId:'',selected:true}]});
  assert.deepEqual(book.roleIds,[a,b]);
  assert.equal(WB.resolveForRole(s,a).matched.length,1);
  const edit={id:book.id,scope:'roles',roleIds:[b],expectedFields:{scope:'roles',roleIds:[a,b]}};
  S.apply(s,'worldbook.save',edit);
  S.apply(s,'worldbook.save',edit);
  assert.deepEqual(book.manualRoleIds,[]);
  assert.deepEqual(book.roleIds,[b]);
  S.apply(s,'rolePersona.save',{id,prompt:'改过的正文'});
  S.apply(s,'worldbook.save',{id:book.id,name:'校历'});
  const copy=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);
  for(const state of [s,copy]){
    assert.deepEqual(state.worldbooks[0].roleIds,[b]);
    assert.equal(WB.resolveForRole(state,a).matched.length,0);
    assert.doesNotMatch(WB.resolveForMoments(state,a),/校庆在九月/);
    assert.match(WB.resolveForMoments(state,b),/校庆在九月/);
    S.apply(state,'worldbook.bindRole',{roleId:b,removeBookIds:[book.id]});
    assert.deepEqual(state.worldbooks[0].roleIds,[]);
    S.apply(state,'worldbook.bindRole',{roleId:b,addBookIds:[book.id]});
    assert.deepEqual(state.worldbooks[0].roleIds,[b]);
  }
  S.apply(s,'worldbook.bind',{id:book.id,scope:'roles',roleIds:[a,b]});
  assert.equal(WB.resolveForRole(s,a).matched.length,1);
  S.apply(s,'rolePersona.delete',{id});
  assert.deepEqual(new Set(book.roleIds),new Set([a,b]));
});

test('收窄全局范围尊重明确勾选，旧页面不能覆盖新绑定，未动的继承项仍随卡',()=>{
  const {s,a,b}=fixture([]);
  S.apply(s,'worldbook.save',{name:'校园',scope:'roles'});
  const book=s.worldbooks[0];
  S.apply(s,'rolePersona.save',{name:'同学',prompt:'同班',worldbookIds:[book.id]});
  const id=s.rolePersonas[0].id;
  const use=(roleId,rolePersonaId)=>S.apply(s,'role.save',{id:roleId,rolePersonaId});
  use(a,id);
  const stale={id:book.id,scope:'roles',roleIds:[],expectedFields:{scope:'roles',roleIds:[a]}};
  S.apply(s,'rolePersona.save',{name:'同学乙',prompt:'同班',worldbookIds:[book.id]});
  use(b,s.rolePersonas.at(-1).id);
  assert.throws(()=>S.apply(s,'worldbook.save',stale),{code:'EDIT_CONFLICT'});
  S.apply(s,'worldbook.save',{id:book.id,scope:'roles',roleIds:[a]});
  use(a,'');assert.deepEqual(book.roleIds,[]);
  use(a,id);assert.deepEqual(book.roleIds,[a]);
  S.apply(s,'worldbook.save',{id:book.id,scope:'global',roleIds:[]});
  S.apply(s,'worldbook.save',{id:book.id,scope:'roles',roleIds:[a]});
  assert.deepEqual(book.roleIds,[a]);
  use(a,'');assert.deepEqual(book.roleIds,[a]);
  S.apply(s,'role.delete',{id:b});
  assert.deepEqual(book.excludedRoleIds,[]);
});

test('20000 字、30000 T 与模型窗口保护，普通词顿号分隔而正则完整',()=>{
  const content='海'.repeat(20000);
  const {s,lookup}=fixture([{title:'甲',keys:'海、山，水',content},{title:'乙',matchMode:'regex',keys:'海、山',content:'正则'}],{tokenBudget:30000});
  const book=s.worldbooks[0];
  assert.deepEqual(book.entries.map(e=>e.keys),[['海','山','水'],['海、山']]);
  assert.equal(lookup('海、山').budget,30000);
  assert.equal(lookup('海、山',2000).budget,500);
  assert.throws(()=>S.apply(s,'worldbook.entry.save',{bookId:book.id,id:book.entries[0].id,content:content+'一'}),/20000/);
  assert.throws(()=>S.apply(s,'worldbook.settings.save',{tokenBudget:30001}),/30000/);
  assert.throws(()=>WB.parseImport({entries:[{content:content+'一'}]}),/20000/);
});

test('中文整本导入按 UTF-8 含外包装限制为 16 MiB，默认稍后指定朋友',()=>{
  const {s}=fixture([]);
  const data={entries:Array.from({length:200},()=>({key:'风、雪',content:'冬'.repeat(20000)}))};
  const raw=JSON.stringify(data);
  assert.ok(Buffer.byteLength(raw)>4*1024*1024);
  S.apply(s,'worldbook.import',{raw});
  const book=s.worldbooks[0];
  assert.equal(book.scope,'roles');assert.deepEqual(book.roleIds,[]);
  assert.equal(book.entries.length,200);assert.deepEqual(book.entries[0].keys,['风','雪']);
  const oversize=raw.padEnd(raw.length+16*1024*1024-Buffer.byteLength(raw),' ');
  assert.throws(()=>S.apply(s,'worldbook.import',{raw:oversize}),{status:413});
  assert.throws(()=>S.apply(s,'worldbook.import',{data:{...data,extra:'汉'.repeat(1800000)}}),{status:413});
});
