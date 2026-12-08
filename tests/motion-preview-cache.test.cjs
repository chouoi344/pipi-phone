// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../src/web/core/view-stack.js'),'utf8');
class Element {
  constructor(){this.children=[];this.dataset={};this.attributes={};this.properties={};this.classes=new Set();this.style={removeProperty:key=>delete this.style[key]};this.classList={add:(...names)=>names.forEach(name=>this.classes.add(name)),remove:(...names)=>names.forEach(name=>this.classes.delete(name)),contains:name=>this.classes.has(name)};this.events={};this.scrollTop=0;}
  set className(value){this.classes=new Set(value.split(' '));}
  set id(value){this.attributes.id=value;}
  get id(){return this.attributes.id;}
  removeAttribute(name){delete this.attributes[name];}
  setAttribute(name,value){this.attributes[name]=value;}
  prepend(node){node.remove();node.parentElement=this;this.children.unshift(node);}
  after(node){node.remove();node.parentElement=this.parentElement;const list=this.parentElement.children;list.splice(list.indexOf(this)+1,0,node);}
  remove(){if(this.parentElement){const list=this.parentElement.children;list.splice(list.indexOf(this),1);this.parentElement=null;}}
  addEventListener(name,handler){this.events[name]=handler;}
  querySelectorAll(){return [];}
}
function fixture(){
  const shell=new Element(),view=new Element(),window={};shell.prepend(view);
  vm.runInNewContext(source,{window,document:{createElement:()=>new Element()},matchMedia:()=>({matches:true}),performance:{now:()=>100}});
  const api=window.PipiViewStack.create(view);let page={name:'chats',arg:null},stack=[],backs=0;
  api.connect({canBack:()=>stack.length>0,previous:()=>stack.at(-1),target:()=>api.element,back:()=>backs++});
  function navigate(next,fromBack=false){if(!fromBack)stack.push(page);else stack.pop();page=next;const entry=api.activate(next,stack,fromBack);entry.element.dataset.route=next.name;api.rendered(next);entry.play();return entry;}
  view.dataset.route='chats';api.rendered(page);
  return {api,view,shell,navigate,window,get backs(){return backs;}};
}
test('four primary tabs retain the same live nodes, handlers and reading position',()=>{
  const f=fixture(),nodes=[f.view];f.view.scrollTop=321;f.view.input='未发送';
  for(const name of ['contacts','discover','me']){const item=f.navigate({name,arg:null});nodes.push(item.element);item.element.scrollTop=123;}
  const returned=f.navigate({name:'chats',arg:null});assert.equal(returned.reused,true);assert.equal(returned.element,f.view);assert.equal(returned.element.scrollTop,321);assert.equal(returned.element.input,'未发送');
  for(let i=1;i<4;i++)assert.equal(f.navigate({name:['chats','contacts','discover','me'][i],arg:null}).element,nodes[i]);
});
test('edge progress reveals the actual previous page and follows the finger 1:1',()=>{
  const f=fixture();const chat=f.navigate({name:'chat',arg:'one'}).element;chat.input='正在写';
  assert.equal(f.api.back('start'),true);assert.equal(f.shell.children[1],f.view);assert.equal(f.shell.children[1].classes.has('view-stack-underlay'),true);
  f.api.back('progress',.4);assert.equal(chat.style.transform,'translate3d(40%,0,0)');assert.equal(f.view.style.transform,'translate3d(-15%,0,0)');
  f.api.back('cancel');assert.equal(f.shell.children.length,1);assert.equal(f.api.element,chat);assert.equal(chat.input,'正在写');
});
test('the ordinary return action activates the preserved previous page and reset forgets old accounts',()=>{
  const f=fixture();f.navigate({name:'chat',arg:'one'});f.api.back('commit');assert.equal(f.backs,1);
  assert.equal(f.navigate({name:'chats',arg:null},true).element,f.view);
  f.api.reset();f.navigate({name:'chat',arg:'two'});assert.notEqual(f.navigate({name:'chats',arg:null},true).element,f.view);
});
test('the view stack contains no cloned snapshots or mutation-driven preview cache',()=>{
  assert.doesNotMatch(source,/cloneNode|capturePreview|MutationObserver|navigation-snapshot/);
});
