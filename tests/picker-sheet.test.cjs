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
