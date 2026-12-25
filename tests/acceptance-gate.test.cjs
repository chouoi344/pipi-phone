// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {order,validateCell,validateNav,expected,compare,jobs}=require('./acceptance-gate.cjs');
const plan=require('./fixtures/ui-review-plan.json');
test('验收计划覆盖所有设备组合，新增或变更入口必须复核',()=>{
  const cells=expected(plan);
  assert.equal(new Set(cells.map(c=>[c.engine,c.dir,c.key].join('/'))).size,cells.length);
  for(const label of ['market-mine','market-detail','market-empty']){
    assert.equal(cells.filter(c=>c.label===label).length,plan.skins.length*3*2);
  }
  for(const engine of ['chromium','webkit'])for(const skin of plan.skins)for(const width of [320,390]){
    const cases=cells.filter(c=>c.width===width&&c.engine===engine&&c.skin===skin);
    for(const label of ['providers','role-config-wardrobe','unsaved','callback-error','retry','tag-contacts','role-persona-detail'])assert.ok(cases.some(x=>x.label===label));
  }
  for(const script of ['page-draft-leave','dialog-states','model-discovery','ui-page-audit'])assert.equal(jobs(plan).filter(j=>j.script===script).length,2);
  assert.throws(()=>compare({...plan,signatures:{...plan.signatures,newUI:'button'}},plan));
});
test('关于页保留源码和许可入口，拒绝旧列表、缺失声明或未核对的下载',()=>{
  const cell={key:'classic-320-about',skin:'classic',width:320,label:'about',dir:'pages',engine:'webkit'};
  const about={source:true,footer:true,inlineCredits:false,download:'pipi-phone-licenses.txt',notices:39};
  const fields=['源代码 项目仓库','下载随包许可'].map(label=>({tag:'a',label,reasons:[],w:54,h:44,hit:true}));
  const data={...cell,about,fields,route:'about',issues:[],bars:[],images:[],seams:[]};
  validateCell(cell,data);
  for(const bad of [{inlineCredits:true},{notices:38},{download:''},{source:false},{footer:false}]){
    assert.throws(()=>validateCell(cell,{...data,about:{...about,...bad}}));
  }
  assert.throws(()=>validateCell(cell,{...data,fields:[fields[0]]}),/随包许可不可见/);
  assert.throws(()=>validateCell(cell,{...data,fields:[fields[1]]}),/源代码不可见/);
  assert.throws(()=>validateCell(cell,{...data,fields:[...fields,{...fields[0],tag:'select'}]}),/旧许可下拉框/);
});
test('白带、错皮肤、空控件、错误层级不能靠通过标记放行',()=>{
  const c={key:'waterdrop-390-unsaved',skin:'waterdrop',width:390,label:'unsaved',dir:'dialogs',engine:'webkit'};
  const d={...c,title:'有未保存的修改',settings:true,fields:[{id:'ok',reasons:[],w:100,h:44}],buttons:[['继续编辑',100,44,true],['放弃并离开',100,44,true]],height:0,whiteRun:0,reasons:[],seams:[],bars:[],images:[],route:'providers'};
  validateCell(c,d);
  for(const bad of [{skin:'classic'},{fields:[]},{whiteRun:11},{height:12},{buttons:[]},{route:'engine-home'},{seams:[{height:2}]}]){
    assert.throws(()=>validateCell(c,{...d,...bad}));
  }
  const report={engine:'webkit',passed:true,steps:[],writes:[],errors:[]};
  const add=(step,route='providers',expanded='')=>report.steps.push({step,actual:{route,history:route,expanded,dirty:!!expanded,depth:0},expected:{route}});
  assert.throws(()=>validateNav(report,'webkit'));
  for(const key of order.filter(x=>!x.startsWith('edgeSwipe-'))){
    const parent=key.endsWith('-parent')||key==='root'||key==='list-discard';
    const chat=key==='chat-return'||key==='chat-guide-completed';
    add(key,parent?'discover':chat?'chat':'providers',key.endsWith('-resume')?'ds':'');
    const step=report.steps.at(-1);
    step.actual.stack=parent?[]:chat?['chats']:['discover'];
    if(key.endsWith('-prompt'))Object.assign(step.actual,{depth:1,prompt:'有未保存的修改',dirty:true});
    if(key==='chat-discard')step.actual.stack=['chats','chat'];
  }
  validateNav(report,'webkit');
  assert.throws(()=>validateNav({...report,steps:report.steps.filter(x=>x.step!=='header-prompt')},'webkit'));
  for(const [key,stack] of [['list',['discover','engine-home']],['header-parent',['discover']],['chat-discard',['discover']],['chat-return',[]]]){
    const bad=structuredClone(report);
    bad.steps.find(x=>x.step===key).actual.stack=stack;
    assert.throws(()=>validateNav(bad,'webkit'),/返回栈错误/);
  }
  const first=report.steps.find(x=>x.step==='header-parent');
  first.expected.route=first.actual.route=first.actual.history='engine-home';
  assert.throws(()=>validateNav(report,'webkit'),/跳级/);
});
test('当前源码、组件登记和已核对计划完全一致',()=>{
  const inventory=require('./acceptance-gate.cjs').inventory();
  compare(inventory.plan,plan);
  const keys=require('../lib/engine/registry.cjs').modules.flatMap(m=>m.settings.map(s=>m.id+':'+s.key));
  assert.deepEqual(inventory.catalog.schemaSettings.map(s=>s.moduleId+':'+s.key).sort(),keys.sort());
  const switches=inventory.catalog.records.filter(r=>r.helper==='check');
  assert.ok(switches.some(r=>r.file==='public/schedule-ui.js'&&r.arguments[1]==='enabled'));
  assert.ok(switches.every(r=>r.arguments.length>=2),'后台检查不能当成页面开关');
});
test('同一上级页面中分区未切换或实际表单错误时不能放行',()=>{
  for(const [route,label,detail] of [['role-config','role-config-photo',{panels:['photo'],selected:['photo']}],
    ['engine-module','engine-module-voice',{moduleId:['voice','voice'],moduleForms:1,moduleSaves:1,moduleFields:true}]]){
    const cell={key:'classic-320-'+label,engine:'chromium',dir:'pages',skin:'classic',width:320,label};
    const record={...cell,route,...detail,fields:[{id:'ok',reasons:[],w:44,h:44}],issues:[],bars:[],seams:[],images:[]};
    validateCell(cell,record);
    assert.throws(()=>validateCell(cell,{...record,panels:['memory'],moduleId:['voice','selfie']}));
  }
});
test('可编辑模块必须有本模块的字段和保存表单，空模块不应显示保存',()=>{
  for(const [id,editable] of [['voice',true],['schedule',true],['life-moments',false]]){
    const label='engine-module-'+id,cell={key:'classic-320-'+label,engine:'chromium',dir:'pages',skin:'classic',width:320,label};
    const record={...cell,route:'engine-module',moduleId:[id,editable?id:null],moduleFields:editable,moduleForms:+editable,moduleSaves:+editable,
      fields:[{id:'back',reasons:[],w:44,h:44}],issues:[],bars:[],seams:[],images:[]};
    validateCell(cell,record);
    for(const bad of [{moduleId:[id,editable?null:id]},{moduleForms:+!editable},{moduleSaves:+!editable},{moduleFields:!editable}]){
      assert.throws(()=>validateCell(cell,{...record,...bad}));
    }
  }
});

test('Android 10 WebView 74 的图标与资料按钮兼容分支随普通包交付',()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const app=fs.readFileSync('public/app.js','utf8');
  const css=fs.readFileSync('public/global-ui.css','utf8');
  const setup=app.slice(app.indexOf('const legacySkinLayout'),app.indexOf('const assetIcon'));
  for(const [agent,legacy] of [['Android 10; wv) Chrome/74.0.3729.185',true],['Android 10; wv) Chrome/120.0',false],['Android 15; wv) Chrome/130.0',false],['iPhone; Mobile Safari/605',false]]){
    const dataset={};
    vm.runInNewContext(setup,{document:{documentElement:{dataset}},navigator:{userAgent:agent}});
    assert.equal(!!dataset.legacySkinLayout,legacy);
  }
  assert.match(css,/html\[data-legacy-skin-layout\] body \.icon\.mask-icon[^{]+\{[^}]*-webkit-mask:none!important;[^}]*var\(--icon-url\)/);
  assert.ok(app.includes('legacySkinLayout?\'<button data-nav="profile"'));
});
