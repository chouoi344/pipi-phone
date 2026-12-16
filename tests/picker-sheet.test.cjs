// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {install}=require('./fixtures/picker-runtime.cjs');
function fixture(){const context=vm.createContext({window:{},document:{addEventListener(){}}});install(context);return context.window.PipiPicker;}
test('select keeps the original form name/id and escapes labels, options and allowed data attributes',()=>{
  const picker=fixture(),html=picker.select([['a"<','第一项 <script>']],'a"<',{id:'original-id',name:'original-name',label:'字段 "标题"',attrs:{'data-wardrobe-category':'"<','onclick':'unsafe'}});
  assert.match(html,/type="hidden"[^>]+id="original-id"[^>]+name="original-name"[^>]+value="a&quot;&lt;"/);assert.match(html,/第一项 &lt;script&gt;/);assert.match(html,/data-wardrobe-category="&quot;&lt;"/);assert.doesNotMatch(html,/onclick=|<script>/);
});
test('month/date/time keep hidden values, required and original bounds across each trigger variant',()=>{
  const picker=fixture();
  for(const [kind,value,variant]of [['month','2026-11','filter'],['date','2026-11-30','plain'],['time','13:45','row']]){const html=picker.date(kind,value,{id:'original',name:'original',label:'日期时间',variant,required:true,min:value,max:value});assert.match(html,new RegExp('pipi-picker-'+variant));assert.ok(html.includes('value="'+value+'"'));assert.ok(html.includes('min="'+value+'" max="'+value+'" required'));assert.doesNotMatch(html,/type="(?:month|date|time)"/);}
});
test('programmatic setters update the original hidden input and displayed value without dispatching changes',()=>{
  const picker=fixture(),display={textContent:''},input={value:'a',dataset:{pickerKind:'select',pickerOptions:JSON.stringify([['a','第一项'],['b','第二项']]),pickerPlaceholder:'请选择'},closest:()=>({querySelector:()=>display}),dispatchEvent(){throw Error('programmatic updates must remain silent');}};
  picker.set(input,'b');assert.equal(input.value,'b');assert.equal(display.textContent,'第二项');picker.setOptions(input,[['c','新第三项'],['d','新第四项']],'d');assert.equal(input.value,'d');assert.equal(display.textContent,'新第四项');
  picker.setOptions(input,[['c','新第三项']]);assert.equal(input.value,'c');assert.equal(display.textContent,'新第三项');
});
test('required validation targets visible enabled empty pickers and skips hidden repeat fields',()=>{
  const picker=fixture();let visible=true,disabled=false;
  const input={value:'',dataset:{pickerLabel:'提醒日期'},closest:()=>({querySelector:()=>({getClientRects:()=>visible?[{}]:[]})}),matches:()=>disabled},form={querySelectorAll:()=>[input]};
  assert.throws(()=>picker.validate(form),/请选择提醒日期/);visible=false;assert.doesNotThrow(()=>picker.validate(form));visible=true;disabled=true;assert.doesNotThrow(()=>picker.validate(form));disabled=false;input.value='2026-11-30';assert.doesNotThrow(()=>picker.validate(form));
});

test('time picker replaces invalid hours or minutes with a valid clock and tolerates a detached selection',()=>{
  for(const value of ['25:99','NaN:30','12:60','bad','09:05']){
    let click,html;
    const input={value,dataset:{pickerKind:'time',pickerLabel:'免打扰开始时间'},getAttribute:()=>''};
    const confirm={},emptyColumn={querySelector:()=>null};
    const sheet={querySelector:()=>confirm,querySelectorAll:selector=>selector==='.pipi-picker-time-column'?[emptyColumn,emptyColumn]:[]};
    const context=vm.createContext({Date:class{getHours(){return 17;}getMinutes(){return 45;}},queueMicrotask:callback=>callback(),window:{Pipi:{openPickerSheet(_title,body,mount){html=body;mount(sheet);}}},document:{addEventListener(_event,handler){click=handler;}}});
    install(context);
    const trigger={disabled:false,closest:()=>({querySelector:()=>input})};
    assert.doesNotThrow(()=>click({target:{closest:()=>trigger}}));
    const [hour,minute]=value==='09:05'?[9,5]:[17,45];
    assert.match(html,new RegExp('data-picker-hour="'+hour+'" aria-selected="true"'));
    assert.match(html,new RegExp('data-picker-minute="'+minute+'" aria-selected="true"'));
    assert.doesNotMatch(html,/NaN/);
  }
});
test('按好友试聊在关闭选项重绘前记录新值，普通表单继续在返回后收到 change',async()=>{
  for(const repaint of [true,false]){
    const list={scrollHeight:510,clientHeight:220,querySelector:()=>({offsetTop:396,offsetHeight:50})};
    const events=[],option={dataset:{pickerOption:'1'}},display={};
    const input={value:'',isConnected:true,dataset:{pickerKind:'select',pickerOptions:JSON.stringify([['','通用'],['actor','好友']])},
      closest:selector=>selector==='.pipi-picker-field'?{querySelector:()=>display}:null,dispatchEvent:e=>events.push(e.type+'-'+input.value)};
    const trigger={closest:()=>({querySelector:()=>input})};
    let click;
    const context=vm.createContext({Event,document:{addEventListener(_name,fn){click=fn;}},window:{Pipi:{
      openPickerSheet(title,html,bind){bind({classList:{add:name=>assert.equal(name,'pipi-picker-select')},querySelector:selector=>{assert.equal(selector,'.pipi-picker-options');return list;},querySelectorAll:()=>[option],closePicker(){events.push('close');if(repaint)input.isConnected=false;}});},
      async afterOverlayBack(){events.push('back');}
    }}});
    install(context);click({target:{closest:()=>trigger}});assert.equal(list.scrollTop,311);await option.onclick();
    assert.equal(display.textContent,'好友');
    assert.deepEqual(events,repaint?['input-actor','close','back']:['input-actor','close','back','change-actor']);
    events.length=0;input.isConnected=true;await option.onclick();assert.deepEqual(events,['close','back']);
  }
});
test('页面筛选在关闭后、返回重绘前只通知一次，重选同一月份不触发变更',async()=>{
  const events=[],display={},view={},calendar={querySelector:()=>({}),querySelectorAll:()=>[month]};
  const month={dataset:{pickerValue:'2026-11'}};
  let click,activeMonth='2026-12',field;
  const context=vm.createContext({Event,document:{addEventListener(_name,fn){click=fn;}},window:{Pipi:{
    uiIcon:()=>'',openPickerSheet(_title,_body,bind){
      bind({querySelector:()=>calendar,closePicker(){events.push('close');queueMicrotask(()=>{field.isConnected=false;events.push('redraw');});}});
    },
    async afterOverlayBack(){await Promise.resolve();}
  }}});
  install(context);
  async function pick(){
    field={value:activeMonth,isConnected:true,dataset:{pickerKind:'month'},getAttribute:()=>'',
      closest:selector=>selector==='#view'?view:{querySelector:()=>display},
      dispatchEvent(e){events.push(e.type);if(e.type==='change'){assert.equal(e.bubbles,true);activeMonth=field.value;}}};
    const trigger={closest:()=>({querySelector:()=>field})};
    click({target:{closest:()=>trigger}});await month.onclick();
  }
  await pick();
  assert.deepEqual(events,['input','close','change','redraw']);
  assert.equal(activeMonth,'2026-11');assert.equal(display.textContent,'2026年11月');
  events.length=0;await pick();assert.deepEqual(events,['close','redraw']);
});
