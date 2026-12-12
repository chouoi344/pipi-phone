// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const source=appFunction('editRoleOutreach','settings-pages');
const start=source.indexOf('  function editRoleOutreach('),end=source.length;
assert.ok(start>=0&&end>start,'current legacy outreach editor must exist');
function editor({imageMode='global',momentsPhotoMode='global',availability={}}={}){
 const nodes=new Map(),calls=[];let submit;
 const role={id:'synthetic-role',imageMode,momentsPhotoMode,outreachEnabled:true,momentsAutoEnabled:true};
 const state={imageAvailability:{allowImages:true,selfieEnabled:true,autoMomentsPhoto:true,...availability}};
 const scope=vm.createContext({state,role,field:()=>'',formValues:()=>({proactiveMinutes:'60',quietStart:'01:00',quietEnd:'07:00'}),
  openModal:(_title,html,save)=>{submit=save;for(const name of ['outreachEnabled','momentsAutoEnabled','imageEnabled','momentsPhotoEnabled']){
   const input=html.match(new RegExp('<input[^>]*name="'+name+'"[^>]*>'))[0];nodes.set(name,{checked:/\schecked(?:\s|>)/.test(input),disabled:/\sdisabled(?:\s|>)/.test(input)});
  }},overlay:{querySelector:selector=>nodes.get(selector.match(/\[name=(.*?)\]/)[1])},act:async(type,payload)=>calls.push({type,payload:structuredClone(payload)}),toast:()=>{}});
 scope.window={};require('./fixtures/picker-runtime.cjs').install(scope);
 linkAppDependencies(scope);vm.runInContext(source+'\neditRoleOutreach(role);',scope);
 return {nodes,calls,save:()=>submit({elements:Object.fromEntries(nodes),isConnected:false})};
}

test('旧日常联系页只打开保存，或只改主动联系，均保留 global 图片偏好',async()=>{
 for(const availability of [{},{allowImages:false},{selfieEnabled:false},{autoMomentsPhoto:false}])for(const changeOutreach of [false,true]){
  const f=editor({availability});if(changeOutreach)f.nodes.get('outreachEnabled').checked=false;await f.save();
  const {type,payload}=f.calls[0];assert.equal(type,'role.save');
  assert.equal(Object.hasOwn(payload,'imageMode'),false);assert.equal(Object.hasOwn(payload,'momentsPhotoMode'),false);
  assert.equal(payload.outreachEnabled,!changeOutreach);
 }
});

test('旧日常联系页关闭再开启父开关，保留原有朋友圈 global/on/off 子偏好',async()=>{
 for(const momentsPhotoMode of ['global','on','off']){
  const f=editor({momentsPhotoMode}),parent=f.nodes.get('imageEnabled'),child=f.nodes.get('momentsPhotoEnabled');
  parent.checked=false;parent.onchange();assert.equal(child.disabled,true);assert.equal(child.checked,false);
  parent.checked=true;parent.onchange();assert.equal(child.disabled,false);assert.equal(child.checked,momentsPhotoMode!=='off');
  await f.save();assert.equal(f.calls[0].payload.imageMode,'on');assert.equal(Object.hasOwn(f.calls[0].payload,'momentsPhotoMode'),false);
 }
});

test('旧日常联系页明确改变朋友圈配图时，只提交这一项图片改动',async()=>{
 const f=editor(),child=f.nodes.get('momentsPhotoEnabled');child.checked=false;child.onchange();await f.save();
 assert.equal(f.calls[0].payload.momentsPhotoMode,'off');assert.equal(Object.hasOwn(f.calls[0].payload,'imageMode'),false);
});
