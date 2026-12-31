// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../public/engine-ui.js'),'utf8');
const modelSettings=fs.readFileSync(path.join(__dirname,'../public/model-settings.js'),'utf8');
const caption=require('../lib/engine/modules/caption.cjs');
const compression=require('../lib/engine/modules/compression.cjs');
const app=fs.readFileSync(path.join(__dirname,'../public/app.js'),'utf8');
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const turn=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(overrides={},timers={}) {
  const calls=[],nodes=new Map(),groups=new Map(),events=[],toasts=[];
  const ai={sources:[{id:'pipi',name:'屁屁自己的站',baseUrl:'',builtin:true,keySet:false},{id:'custom',name:'我的服务',baseUrl:'https://saved.invalid/v1',keySet:true}],models:[],assign:{chat:'',chatFallbacks:[],compress:'',caption:'',stt:'',tts:'',image:'',embedding:''}};
  const config={ai,builtinModels:{},catalog:{},modules:[caption,compression],settings:{caption:{prompt:caption.settings[0].default},compression:Object.fromEntries(compression.settings.map(setting=>[setting.key,setting.default]))},timezone:'Asia/Shanghai',usage:[],...overrides};
  let state={revision:1,settings:{ai:config.ai,timezone:config.timezone},roles:[{id:'alice',name:'小甲',stickers:[]}],messages:[]},refreshes=0;
  const document={querySelector:selector=>nodes.get(selector)||null,querySelectorAll:selector=>groups.get(selector)||[]};
  nodes.set('#view',{dataset:{route:'providers'},querySelector:document.querySelector,querySelectorAll:document.querySelectorAll});
  class Events {constructor(url){this.url=url;this.readyState=0;this.listeners=new Map();events.push(this);}addEventListener(name,callback){this.listeners.set(name,callback);}close(){this.closed=true;this.readyState=2;}emit(name,data){if(name==='open')this.readyState=1;this.listeners.get(name)?.({data:JSON.stringify(data)});}}
  const P={uiIcon:name=>`<span data-test-icon="${name}"></span>`,esc:escape,getState:()=>state,icons:{back:'←',chevron:'›',add:'+'},toast:text=>toasts.push(text),refresh:()=>refreshes++,setState:next=>{state=next;},receiveState:next=>{state=next;},updateTyping:id=>calls.push({typing:id}),showView:(name,arg)=>calls.push({view:name,arg}),
    api:async(route,body)=>{calls.push({route,body});if(route==='/api/engine/config'){
        const custom=config.ai.sources.find(source=>source.id==='custom');
        if(custom&&!custom.kinds)custom.kind=config.ai.models.find(m=>m.sourceId===custom.id)?.kind||'chat';
        return structuredClone(config);
      }if(route==='/api/engine/models/metadata'){const info=config.catalog?.[body.model]||{known:false,capabilities:['text','image','audio','tool_use'],maxContextTokens:0};return {timeoutSeconds:120,...info,capacity:{value:body.maxContextTokens||info.maxContextTokens||128000,source:body.maxContextTokens?'manual':info.maxContextTokens?'metadata':'fallback',recognized:!body.maxContextTokens&&!!info.maxContextTokens}};}if(route==='/api/engine/models/list')return {models:[{id:'unknown-chat',model:'unknown-chat',capabilities:['text'],maxContextTokens:0},{id:'gpt-4.1',model:'gpt-4.1',capabilities:['text','image','tool_use'],maxContextTokens:1047576,recommended:true}]};if(route==='/api/engine/models')config.ai=structuredClone(body.ai);
      if(route==='/api/engine/models/card'){
        const next=structuredClone(config.ai),index=next.sources.findIndex(source=>source.id===body.source.id);
        if(index<0)next.sources.push(structuredClone(body.source));else Object.assign(next.sources[index],structuredClone(body.source));
        const models=new Map(next.models.map(model=>[model.id,model]));
        for(const [id,model] of body.updates)if(model)models.set(id,structuredClone(model));else models.delete(id);
        next.models=[...models.values()];Object.assign(next.assign,structuredClone(body.assign));config.ai=next;
      }
      if(route==='/api/engine/models/assign')config.ai={...config.ai,assign:{...config.ai.assign,...structuredClone(body.assign)}};
      if(route.startsWith('/api/engine/models')&&route!=='/api/engine/models/metadata')state={...state,revision:state.revision+1,settings:{...state.settings,ai:config.ai}};
      if(route==='/api/engine/modules')config.settings[body.id]={...config.settings[body.id],...structuredClone(body.values)};return {state};}};
  let clock=10000;class Clock extends Date {static now(){return clock;}}
  const session=new Map(),sessionStorage={getItem:key=>session.get(key)??null,setItem:(key,value)=>session.set(key,value),removeItem:key=>session.delete(key)};
  const window={Pipi:P,PipiChatReadiness:require('../public/chat-readiness.js'),PipiModelProtocols:require('../public/model-protocols.js'),EventSource:Events},context=vm.createContext({window,document,URL,AbortController,sessionStorage,EventSource:Events,console,Intl,Date:Clock,performance:{now:()=>clock},CSS:{escape:value=>value},crypto:require('node:crypto').webcrypto,setTimeout,clearTimeout,...timers,FormData:class{constructor(form){this.entries=Object.entries(form.values||{});}*[Symbol.iterator](){yield* this.entries;}getAll(key){return this.entries.filter(([name])=>name===key).flatMap(([,value])=>value);}}});
  require('./fixtures/picker-runtime.cjs').install(context);
  vm.runInContext(modelSettings,context);vm.runInContext(source,context);await window.PipiEngine.refreshConfig();
  return {engine:window.PipiEngine,models:window.PipiModels,P,config,calls,nodes,groups,events,toasts,document,window,advance:ms=>clock+=ms,get state(){return state;},get refreshes(){return refreshes;}};
}
function editorHarness(f){
  const nodes=new Map([['#model-capacity-status',{}],['[name="model"]',{value:''}],['[name="timeoutSeconds"]',{}]]),groups=new Map();
  const root={isConnected:true,classList:{add(){}},querySelector:selector=>nodes.get(selector)||null,querySelectorAll:selector=>groups.get(selector)||[]};
  f.nodes.set('#overlay > .page-editor',root);f.nodes.set('.page-editor',root);
  let current,closed=0;
  f.P.openPage=f.P.openModal=f.P.openNestedPage=(title,html,save,label)=>{current={title,html,save,label};};
  f.P.closePage=()=>closed++;
  return {root,nodes,groups,get current(){return current;},get closed(){return closed;}};
}
function modelEntry(id,overrides={}){return {id,sourceId:'custom',model:id,kind:'chat',capabilities:['text'],maxContextTokens:32000,temperature:.7,maxTokens:800,timeoutSeconds:60,extraBody:{seed:9},voice:'',...overrides};}


function chatModelEditor(f){
  const editor=editorHarness(f);
  editor.nodes.set('[name="model"]',{value:'edited'});
  editor.nodes.set('[name="maxContextTokens"]',{value:'0'});
  editor.nodes.set('.modal-error',{before(){}});
  f.nodes.set('#overlay',{});
  f.document.createElement=()=>({append(){}});
  return editor;
}
function chatModelForm(overrides={}){
  return {isConnected:true,values:{model:'edited',maxContextTokens:'0',temperature:'',maxTokens:'',timeoutSeconds:'',extraBody:'{}',...overrides},querySelectorAll:()=>[{value:'text'}]};
}
test('model confirmation validates numeric ranges and JSON size before updating the draft',async()=>{
  const f=await fixture(),editor=chatModelEditor(f),confirmed=[];
  f.engine.editModel('edited',{draftModel:modelEntry('edited'),onConfirm:model=>confirmed.push(model)});
  const invalid=[
    [{temperature:'2.01'},/温度/],
    [{maxTokens:'1.5'},/最大回复长度/],
    [{maxTokens:'10000001'},/最大回复长度/],
    [{maxContextTokens:'-1'},/上下文容量/],
    [{maxContextTokens:'100000001'},/上下文容量/],
    [{timeoutSeconds:'601'},/超时/],
    [{extraBody:'[]'},/JSON 对象/],
    [{extraBody:JSON.stringify({long:'a'.repeat(32768)})},/32768 字符/]
  ];
  for(const [values,expected] of invalid)await assert.rejects(editor.current.save(chatModelForm(values)),expected);
  assert.equal(confirmed.length,0);assert.equal(editor.closed,0);
  await editor.current.save(chatModelForm({maxContextTokens:''}));
  assert.equal(confirmed.length,1);assert.equal(editor.closed,1);
  assert.equal(confirmed[0].maxContextTokens,0);assert.equal(confirmed[0].temperature,null);
  assert.equal(confirmed[0].maxTokens,null);assert.equal(confirmed[0].timeoutSeconds,null);
});
test('model confirmation discards the old submit after cancel or opening a different modal during metadata lookup',async()=>{
  for(const cancel of [true,false]){
    const f=await fixture(),editor=chatModelEditor(f),confirmed=[];
    let resolveMetadata;
    f.P.api=()=>new Promise(resolve=>{resolveMetadata=resolve;});
    f.engine.editModel('edited',{draftModel:modelEntry('edited'),onConfirm:model=>confirmed.push(model)});
    const form=chatModelForm(),pending=editor.current.save(form);
    if(cancel){form.isConnected=false;editor.root.isConnected=false;}
    else f.nodes.set('#overlay > .page-editor',{isConnected:true});
    resolveMetadata({timeoutSeconds:120,capabilities:['text'],capacity:{value:128000,source:'fallback',recognized:false}});
    await pending;
    assert.equal(confirmed.length,0);assert.equal(editor.closed,0);assert.equal(f.refreshes,0);
  }
});
test('model saves accept sanitized settings from the response without a second read',async()=>{
  const f=await fixture(),next=structuredClone(f.config.ai);
  next.models.push(modelEntry('saved'));
  f.calls.length=0;
  const updated=await f.engine.saveModels(next);
  assert.deepEqual(f.calls.map(call=>call.route),['/api/engine/models']);
  assert.equal(updated.ai.models[0].id,'saved');
  assert.equal(f.engine.serviceReady('tts'),false);
  const setting=structuredClone(f.state);
  setting.settings.ai.models[0].kind='tts';setting.settings.ai.assign.tts='saved';
  assert.equal(f.engine.acceptConfig({state:setting}).ai.assign.tts,'saved');
  assert.equal(f.engine.serviceReady('tts'),true);
  setting.settings.ai.models[0].enabled=false;
  assert.equal(f.engine.serviceReady('tts'),false);
  setting.settings.ai.models[0].enabled=true;setting.settings.ai.sources[1].baseUrl='';
  assert.equal(f.engine.serviceReady('tts'),false);
  setting.settings.ai.sources[1].baseUrl='https://saved.invalid/v1';setting.settings.ai.sources[1].keySet=false;
  assert.equal(f.engine.serviceReady('tts'),false);
});
test('a configuration read started before saving cannot replace the accepted model settings',async()=>{
  const f=await fixture(),previous=structuredClone(f.config),next=structuredClone(f.config.ai),api=f.P.api;
  let completeRead;
  f.P.api=(route,body)=>route==='/api/engine/config'?new Promise(resolve=>{completeRead=resolve;}):api(route,body);
  const pending=f.engine.refreshConfig();
  next.models.push(modelEntry('new-speech',{kind:'tts'}));next.assign.tts='new-speech';
  await f.engine.saveModels(next);
  completeRead(previous);
  const updated=await pending;
  assert.equal(updated.ai.assign.tts,'new-speech');
  assert.equal(f.engine.serviceReady('tts'),true);
});
test('settings navigation reuses the loaded configuration and models reflect synchronized changes immediately',async()=>{
  const f=await fixture();
  f.calls.length=0;
  f.engine.openSettings('engine-home');
  assert.match(f.engine.render('engine-home'),/默认模型/);
  assert.doesNotMatch(f.engine.render('engine-home'),/data-engine-action="models"/);
  f.engine.openSettings('engine-functions');
  assert.doesNotMatch(f.engine.render('engine-functions'),/data-config-loading/);
  const latest=structuredClone(f.state);
  latest.revision++;
  latest.settings.ai.sources[1].name='另一台设备改的名字';
  f.P.receiveState(latest);
  f.engine.openSettings('providers');
  assert.match(f.engine.render('providers'),/另一台设备改的名字/);
  assert.deepEqual(f.calls.map(call=>call.view),['engine-home','engine-functions','providers']);
  f.engine.openSettings('engine-home');
  assert.match(f.engine.render('engine-home'),/data-config-loading/);
});
function providerControls(f){
  for(const selector of ['[data-provider-add]','#model-relay'])f.nodes.set(selector,{});
}
function providerCardHarness(f,kind='chat',sourceId='custom'){
  const editor=chatModelEditor(f),controls=new Map(),body={innerHTML:'',querySelector:()=>null};
  const header={querySelector:selector=>controls.get(selector)},form={elements:{name:{},baseUrl:{},key:{},clearKey:{}},dataset:{providerForm:sourceId},isConnected:true,previousElementSibling:header,querySelector:selector=>controls.get(selector)||null};
  for(const selector of ['.source-copy strong','.source-copy small','[data-provider-menu]','[data-provider-status]','[data-provider-fetch]','[data-provider-error]','[data-provider-reset]','[data-provider-key-note]','[data-provider-manual]','.inline-provider-options','fieldset'])controls.set(selector,{parentElement:{},addEventListener(){},setAttribute(){}});
  controls.set('[data-provider-preview]',{});controls.set('[data-provider-query]',{value:''});controls.set('[data-provider-models-body]',body);
  const categories=['chat','stt','tts','image','embedding','rerank'].map(modelCategory=>({dataset:{modelCategory}}));
  f.groups.set('[data-model-category]',categories);providerControls(f);
  let html='';
  function render(){
    html=f.engine.render('providers');
    f.groups.set('[data-provider-toggle]',[...html.matchAll(/data-provider-toggle="([^"]+)"/g)].map(([,providerToggle])=>({dataset:{providerToggle}})));
    const id=html.match(/data-provider-form="([^"]+)"/)?.[1];
    if(id){form.dataset.providerForm=id;f.nodes.set('[data-provider-form]',form);}else f.nodes.delete('[data-provider-form]');
    f.engine.bind('providers');return html;
  }
  f.P.refresh=render;render();categories.find(tab=>tab.dataset.modelCategory===kind).onclick();
  function toggle(id){f.groups.get('[data-provider-toggle]').find(button=>button.dataset.providerToggle===id).onclick();}
  toggle(sourceId);
  return {editor,body,form,controls,render,toggle,get html(){return html;},
    input(name,value,type='text'){form.oninput({target:{name,value,type}});},
    action(dataset){return body.onclick({target:{closest:()=>({dataset})}});},
    fetch:()=>controls.get('[data-provider-fetch]').onclick(),
    change:name=>form.onchange({target:{name}}),
    addCandidate(name){return this.action({providerCandidate:name});}
  };
}
function stationEditor(f){
  const editor=editorHarness(f);
  editor.nodes.set('.modal-submit',{classList:{add(){}}});
  editor.nodes.set('[data-relay-save-unverified]',{hidden:true});
  for(const id of ['pipi','pipi-voice','pipi-image','pipi-auxiliary'])editor.nodes.set(`[data-relay-probe="${id}"]`,{hidden:true,dataset:{},insertAdjacentHTML(_position,markup){this.icon=markup;}});
  editor.nodes.set('.relay-submit',{append(){}});editor.nodes.set('.modal-header',{append(){}});
  f.document.createElement=()=>({});providerControls(f);f.engine.render('providers');f.engine.bind('providers');
  editor.open=()=>f.nodes.get('#model-relay').onclick();return editor;
}





test('engine UI memory: read failure remains visible and retry loads cards',async()=>{
  const f=await fixture();let fail=true,reads=0;
  f.P.api=async()=>{reads++;if(fail)throw new Error('记忆读取失败');return {cards:[{id:'one',content:'喜欢喝热茶',memoryType:'PREFERENCE',locked:true}],profile:{basic:{nickname:'保留的画像'}}};};
  assert.match(f.engine.render('memories','alice'),/正在读取记忆/);await turn();
  assert.match(f.engine.render('memories','alice'),/记忆读取失败/);await turn();assert.equal(reads,1);
  const retry={};f.nodes.set('#lm-retry',retry);f.engine.bind('memories','alice');fail=false;retry.onclick();
  f.engine.render('memories','alice');await turn();assert.match(f.engine.render('memories','alice'),/喜欢喝热茶/);assert.equal(reads,2);
});

test('engine UI memory: recall results and query belong to each friend',async()=>{
  const f=await fixture();f.state.roles.push({id:'bob',name:'小乙'});
  f.P.api=async()=>({cards:[{id:'tea',content:'小甲记得喝茶的约定',memoryType:'PLAN'}]});
  const tab={dataset:{memTab:'recall'}},form={elements:{query:{value:'还记得喝茶吗'}}};
  f.groups.set('[data-mem-tab]',[tab]);f.nodes.set('#lm-recall-form',form);f.engine.bind('memories','alice');tab.onclick();
  form.onsubmit({preventDefault(){}});await turn();
  assert.match(f.engine.render('memories','alice'),/小甲记得喝茶的约定/);
  assert.doesNotMatch(f.engine.render('memories','bob'),/小甲记得喝茶的约定|value="还记得喝茶吗"/);
  assert.match(f.engine.render('memories','alice'),/value="还记得喝茶吗"/);
});
test('model settings remain accessible and cannot report chat ready without the readiness module',async()=>{
  const f=await fixture();
  f.config.ai.models=[modelEntry('qa-chat')];f.config.ai.assign.chat='qa-chat';
  await f.engine.refreshConfig();
  assert.equal(f.engine.serviceReady('chat'),true);
  const before=f.calls.length;
  for(const module of [undefined,{}]){
    f.window.PipiChatReadiness=module;
    assert.equal(f.engine.serviceReady('chat'),false);
    assert.match(f.engine.render('engine-home'),/暂时无法确认聊天模型/);
    assert.equal(f.calls.length,before);
  }
});
test('engine UI models: provider categories and home preferences expose one settings entry per purpose',async()=>{
  const f=await fixture(),html=f.engine.render('providers');providerControls(f);f.engine.bind('providers');
  assert.match(html,/屁屁自己的站/);assert.match(html,/语音转文字/);assert.match(html,/重排序/);assert.equal((html.match(/data-model-category=/g)||[]).length,6);assert.doesNotMatch(html,/data-model-category="decision"|name="temperature"/);
  assert.doesNotMatch(html,/id="engine-model-extras"|id="model-advanced"|name="chat"|name="stt"|name="tts"/);
  const home=f.engine.render('engine-home');
  for(const key of ['chat','fallbacks','caption','strategy','triggerRatio','keepRecentRatio','maxTurns','prompt'])assert.equal((home.match(new RegExp('data-model-pref="'+key+'"','g'))||[]).length,1,key);
  assert.doesNotMatch(home,/data-model-pref="dropTurns"/);
  f.config.settings.compression.strategy='truncate';await f.engine.refreshConfig();
  const truncate=f.engine.render('engine-home');
  assert.equal((truncate.match(/data-model-pref="dropTurns"/g)||[]).length,1);
  assert.match(home,/data-model-pref="compress"/);assert.doesNotMatch(home,/data-model-pref="background"|后台辅助模型/);
  assert.doesNotMatch(home,/主动消息|朋友圈|更多设置|NaN/);assert.doesNotMatch(f.engine.render('engine-functions'),/长对话整理/);
});
test('图片转述要求在模型选择下方编辑，旧入口显示同一设置页',async()=>{
  const f=await fixture(),home=f.engine.render('engine-home');
  assert.match(home,/data-model-pref="caption"[\s\S]*?<\/button>\s*<form id="caption-preferences-form"/);
  assert.equal(f.engine.render('engine-module','caption'),home);
  assert.doesNotMatch(f.engine.render('engine-functions'),/data-module="caption"/);
  const prompt={value:'只转述图片文字',focus(){}},button={disabled:true},details={open:false},summary={},preview={classList:{toggle(name,active){preview.empty=active;}}};
  const form={elements:{prompt},querySelector:selector=>({'[type="submit"]':button,details,summary,'.caption-prompt-preview':preview})[selector]};
  f.nodes.set('#caption-preferences-form details[open]',details);
  f.nodes.set('#caption-preferences-form',form);
  f.engine.bind('engine-home');summary.onclick({preventDefault(){}});prompt.oninput();
  assert.equal(details.open,true);
  assert.equal(preview.textContent,prompt.value);assert.equal(preview.empty,false);
  assert.equal(button.disabled,false);
  await form.onsubmit({preventDefault(){}});
  assert.equal(details.open,false);
  assert.equal(f.config.settings.caption.prompt,prompt.value);
  assert.match(f.engine.render('engine-home'),/只转述图片文字<\/textarea>/);
  assert.equal(f.calls.filter(call=>call.route==='/api/engine/modules').length,1);
});
test('engine UI models: adding provider edits an inline draft and sends the actual values only on card save',async()=>{
  const f=await fixture(),card=providerCardHarness(f),editor=card.editor;
  const choice={dataset:{template:'compatible'}},search={};editor.nodes.set('#model-provider-search',search);editor.groups.set('[data-template]',[choice]);
  f.nodes.get('[data-provider-add]').onclick();assert.equal(editor.current.title,'添加渠道');
  assert.equal(f.calls.some(c=>c.route==='/api/engine/models/card'),false);
  f.P.closePage();assert.equal(f.config.ai.sources.length,2);
  f.nodes.get('[data-provider-add]').onclick();choice.onclick();
  assert.match(card.html,/data-provider-form=/);assert.match(card.html,/name="key" type="password"/);
  assert.equal(f.calls.some(c=>c.route==='/api/engine/models/card'),false);
  card.input('name','另一服务');card.input('baseUrl','https://new.invalid/v1');card.input('key','ISOLATED_KEY');
  assert.match(card.render(),/另一服务/);await card.change('key');
  const saved=f.calls.find(c=>c.route==='/api/engine/models/card').body;
  assert.equal(saved.source.name,'另一服务');assert.equal(saved.source.template,'compatible');assert.equal(saved.source.key,'ISOLATED_KEY');
  assert.equal(saved.expectedExisting,false);assert.equal(f.config.ai.sources[1].baseUrl,'https://saved.invalid/v1');assert.equal(f.config.ai.sources.length,3);
});

test('engine UI models: adding candidates directly preserves existing parameters and fallbacks when autosaved',async()=>{
  const f=await fixture(),old=modelEntry('old');f.config.ai.models=[old];f.config.ai.assign={...f.config.ai.assign,chat:'old',chatSelections:['old'],chatFallbacks:['old']};await f.engine.refreshConfig();
  const card=providerCardHarness(f);await card.fetch();
  assert.equal(f.calls.find(c=>c.route==='/api/engine/models/list').body.sourceId,'custom');
  assert.doesNotMatch(card.body.innerHTML,/data-provider-candidate="old"/);await card.addCandidate('gpt-4.1');
  assert.equal(card.editor.current,undefined);assert.match(card.body.innerHTML,/data-configured-info=/);
  assert.equal(f.calls.filter(c=>c.route==='/api/engine/models/card').length,1);
  const saved=f.config.ai;
  assert.deepEqual(saved.models[0],old);assert.equal(saved.models.length,2);assert.deepEqual(saved.assign.chatFallbacks,['old']);assert.equal(saved.assign.chatSelections.length,1);
  assert.equal(saved.assign.chat,'old');assert.equal(saved.models[1].model,'gpt-4.1');assert.deepEqual(saved.models[1].capabilities,['text','image','tool_use']);assert.equal(saved.sources[1].keySet,true);
});

test('engine UI models: home primary and caption choices preserve other assignments and saved providers',async()=>{
  const f=await fixture();f.config.ai.models=['one','two','three','four','five'].map(id=>modelEntry(id));
  f.config.ai.models[4].capabilities=['text','image'];f.config.ai.sources[1].key='ISOLATED_KEY';
  f.config.ai.models.push(modelEntry('paused',{enabled:false}));
  f.config.ai.assign={...f.config.ai.assign,chat:'one',chatSelections:['one','two','three','four'],chatFallbacks:['two'],compress:'three',voiceUnderstanding:'voice'};await f.engine.refreshConfig();
  const original=structuredClone(f.config.ai),editor=editorHarness(f),control={dataset:{modelPref:'chat'}};
  f.groups.set('[data-model-pref]',[control]);f.engine.render('engine-home');f.engine.bind('engine-home');control.onclick();
  assert.match(editor.current.html,/name="preference-model" value="four"/);assert.match(editor.current.html,/value="five"/);assert.doesNotMatch(editor.current.html,/type="checkbox"|value="paused"/);
  assert.equal(f.calls.some(call=>call.route==='/api/engine/models'),false);
  const choice=value=>({isConnected:true,querySelector:selector=>selector==='[name="preference-model"]:checked'?{value}:null});
  await editor.current.save(choice('two'));
  assert.deepEqual(structuredClone(f.config.ai),{...original,assign:{...original.assign,chat:'two'}});
  f.engine.render('engine-home');control.dataset.modelPref='caption';f.engine.bind('engine-home');control.onclick();
  assert.match(editor.current.html,/value="five"/);assert.doesNotMatch(editor.current.html,/value="one"/);await editor.current.save(choice('five'));
  assert.deepEqual(structuredClone(f.config.ai),{...original,assign:{...original.assign,chat:'two',caption:'five'}});
  assert.equal(editor.closed,2);assert.equal(f.calls.some(call=>call.route==='/api/engine/models/test'),false);
});

test('home primary shows fallback-only, missing key and disabled guidance without finishing the chat guide',async()=>{
  const f=await fixture(),editor=editorHarness(f),control={dataset:{modelPref:'chat'}};
  f.config.ai.sources[1].keySet=false;
  f.config.ai.models=[modelEntry('manual'),modelEntry('backup')];f.config.ai.assign.chatFallbacks=['backup'];
  f.P.finishChatModelGuide=()=>assert.fail('not ready');
  await f.engine.refreshConfig();f.groups.set('[data-model-pref]',[control]);
  assert.match(f.engine.render('engine-home'),/只选了备用模型/);f.engine.bind('engine-home');control.onclick();
  await editor.current.save({isConnected:true,querySelector:()=>({value:'manual'})});
  assert.match(f.toasts.at(-1),/缺密钥.*我的服务/);assert.doesNotMatch(f.toasts.join(''),/可以去聊天/);
  f.config.ai.models[0].enabled=false;await f.engine.refreshConfig();
  assert.match(f.engine.render('engine-home'),/聊天主模型已停用/);
});

test('engine UI models: fallback edits stay local on cancel and save in the chosen order',async()=>{
  const f=await fixture(),editor=editorHarness(f),control={dataset:{modelPref:'fallbacks'}};
  f.config.ai.models=['one','two','three'].map(id=>modelEntry(id));f.config.ai.assign.chat='one';f.config.ai.assign.chatFallbacks=['two','one'];await f.engine.refreshConfig();
  const before=structuredClone(f.config.ai),checks=f.config.ai.models.map(model=>({checked:false,dataset:{fallbackChoice:model.id}}));
  const form={isConnected:true},move={dataset:{fallbackMove:'1',direction:'-1'}},root={innerHTML:'',closest:selector=>selector==='form'?form:null,querySelectorAll:selector=>selector==='[data-fallback-choice]'?checks:selector==='[data-fallback-move]'?[move]:[]};
  f.nodes.set('#model-fallback-choices',root);f.groups.set('[data-model-pref]',[control]);f.engine.render('engine-home');f.engine.bind('engine-home');control.onclick();
  assert.equal(form.hasUnsavedDraft(),false);
  checks[2].checked=true;checks[2].onchange();move.onclick();assert.deepEqual(f.config.ai,before);assert.equal(f.calls.some(call=>call.route==='/api/engine/models'),false);
  assert.equal(form.hasUnsavedDraft(),true);
  // Closing the sheet discards its local selection; opening it again starts from saved values.
  f.P.closePage();control.onclick();assert.doesNotMatch(root.innerHTML,/3\. three/);
  assert.equal(form.hasUnsavedDraft(),false);
  checks[2].checked=true;checks[2].onchange();move.onclick();checks[1].checked=false;checks[1].onchange();await editor.current.save({isConnected:true});
  assert.deepEqual(structuredClone(f.config.ai),{...before,assign:{...before.assign,chatFallbacks:['one','three']}});
});

test('engine UI models: context strategy and parameters save only the selected field',async()=>{
  const f=await fixture(),editor=editorHarness(f),control={dataset:{modelPref:'strategy'}};
  f.config.settings.memory={enabled:false};f.config.settings.compression.prompt='原整理要求';await f.engine.refreshConfig();
  const before=structuredClone(f.config.settings),aiBefore=structuredClone(f.config.ai);
  f.groups.set('[data-model-pref]',[control]);f.engine.render('engine-home');f.engine.bind('engine-home');control.onclick();
  assert.match(editor.current.html,/value="summary" checked/);assert.match(editor.current.html,/value="truncate"/);
  assert.equal(f.calls.some(call=>call.route==='/api/engine/modules'),false);
  await editor.current.save({querySelector:selector=>selector==='[name="strategy"]:checked'?{value:'truncate'}:null});
  assert.deepEqual(structuredClone(f.calls.find(call=>call.route==='/api/engine/modules').body),{id:'compression',values:{strategy:'truncate'}});
  assert.deepEqual(f.config.settings,{...before,compression:{...before.compression,strategy:'truncate'}});
  const cropped=f.engine.render('engine-home');assert.match(cropped,/按轮次裁剪/);assert.match(cropped,/data-model-pref="compress"/);assert.doesNotMatch(cropped,/data-model-pref="keepRecentRatio"|data-model-pref="prompt"/);
  for(const [key,input,value]of [['triggerRatio','90',.9],['maxTurns','12',12],['dropTurns','2',2]]){
    control.dataset.modelPref=key;f.engine.bind('engine-home');control.onclick();await editor.current.save({elements:{value:{value:input}}});
    assert.deepEqual(structuredClone(f.calls.filter(call=>call.route==='/api/engine/modules').at(-1).body),{id:'compression',values:{[key]:value}});
  }
  control.dataset.modelPref='strategy';f.engine.bind('engine-home');control.onclick();await editor.current.save({querySelector:()=>({value:'summary'})});
  for(const [key,input,value]of [['keepRecentRatio','20',.2],['prompt','新的整理要求','新的整理要求']]){
    control.dataset.modelPref=key;f.engine.bind('engine-home');control.onclick();await editor.current.save({elements:{value:{value:input}}});
    assert.deepEqual(structuredClone(f.calls.filter(call=>call.route==='/api/engine/modules').at(-1).body),{id:'compression',values:{[key]:value}});
  }
  assert.deepEqual(f.config.settings,{...before,compression:{...before.compression,strategy:'summary',triggerRatio:.9,maxTurns:12,dropTurns:2,keepRecentRatio:.2,prompt:'新的整理要求'}});
  assert.deepEqual(f.config.ai,aiBefore);assert.equal(f.calls.some(call=>call.route==='/api/engine/models'),false);
});

test('engine UI models: expanded rows open multi-mode test sheet and parameter editor across all six kinds',async()=>{
  const defaultMode={chat:'basic',stt:'transcribe',tts:'synthesize',image:'list',embedding:'basic',rerank:'basic'};
  for(const kind of ['chat','stt','tts','image','embedding','rerank']){
    const f=await fixture(),model=modelEntry('saved-'+kind,{kind});f.config.ai.models=[model];f.config.ai.assign[kind]=model.id;await f.engine.refreshConfig();
    const card=providerCardHarness(f,kind);assert.match(card.html,new RegExp('data-card-model-edit="'+model.id+'"'));
    const runBtn={disabled:false},cancelBtn={hidden:true},resultBox={hidden:true,dataset:{},children:[],appendChild(c){this.children.push(c);}};
    card.editor.nodes.set('[data-test-run]',runBtn);
    card.editor.nodes.set('[data-test-cancel]',cancelBtn);
    card.editor.nodes.set('[data-test-result]',resultBox);
    f.nodes.set('#overlay > .model-sheet',card.editor.root);
    f.document.createElement=tag=>({tag,className:'',textContent:'',children:[],appendChild(c){this.children.push(c);}});
    if(kind==='image'){
      assert.doesNotMatch(card.html,/data-card-model-test=/);assert.match(card.html,/data-image-list-test=/);
      card.action({imageListTest:model.id});await turn();
      assert.equal(card.editor.current.title,'连接测试');
      assert.match(card.editor.current.html,/免费检查列表/);assert.match(card.editor.current.html,/真画 1 张测试/);
      assert.equal(f.calls.some(c=>c.route==='/api/engine/models/test'),false);
      runBtn.onclick();await turn();
      const {requestId,...payload}=structuredClone(f.calls.find(c=>c.route==='/api/engine/models/test').body);
      assert.match(requestId,/^[-\w]{8,100}$/);
      assert.deepEqual(payload,{modelId:model.id,testMode:'list'});
      continue;
    }
    assert.match(card.html,new RegExp('data-card-model-test="'+model.id+'"'));assert.equal(f.calls.some(c=>c.route==='/api/engine/models/test'),false);
    card.action({cardModelTest:model.id});await turn();
    assert.equal(card.editor.current.title,'连接测试');
    if(kind==='chat'){assert.match(card.editor.current.html,/基础对话/);assert.match(card.editor.current.html,/识图测试/);assert.match(card.editor.current.html,/工具调用测试/);}
    if(kind==='stt'){assert.match(card.editor.current.html,/语音转文字/);assert.match(card.editor.current.html,/语音条情绪理解/);}
    runBtn.onclick();await turn();
    const request=f.calls.find(c=>c.route==='/api/engine/models/test').body;
    const {requestId,...payload}=structuredClone(request);
    assert.match(requestId,/^[-\w]{8,100}$/);
    assert.deepEqual(payload,{modelId:model.id,testMode:defaultMode[kind]});
    assert.equal(resultBox.dataset.tone,'ok');
    let edited;f.engine.editModel=(id,options)=>edited={id,model:options.draftModel};await card.action({cardModelEdit:model.id});assert.equal(edited.id,model.id);assert.deepEqual(edited.model,model);
  }
});

test('engine UI models: adding the first chat model leaves the primary for the user to choose',async()=>{
  const f=await fixture(),editor=editorHarness(f);f.config.ai.assign.chatSelections=[];await f.engine.refreshConfig();
  const capabilities=['text','image','audio','tool_use'].map(value=>({value,checked:value==='text'}));
  editor.nodes.set('[name="capabilities"][value="tool_use"]',capabilities[3]);editor.nodes.set('[name="maxContextTokens"]',{});editor.nodes.set('#engine-tool-hint',{});
  f.engine.editModel();
  await editor.current.save({isConnected:true,values:{sourceId:'custom',model:'new-chat',kind:'chat',maxContextTokens:'0',temperature:'',maxTokens:'',timeoutSeconds:'45',extraBody:'{}',voice:''},querySelectorAll:()=>capabilities.filter(input=>input.checked)});
  const saved=f.calls.find(c=>c.route==='/api/engine/models').body.ai;
  assert.equal(saved.models[0].sourceId,'pipi');assert.equal(saved.models[0].kind,'chat');assert.equal(saved.models[0].model,'new-chat');assert.equal(saved.assign.chat,'');assert.deepEqual([...saved.assign.chatSelections],[]);assert.deepEqual(saved.assign.chatFallbacks,[]);
});

test('engine UI models: ownstation submits four key groups once and accepts the server result without fetching a catalog',async()=>{
  const f=await fixture(),kindGroups={pipi:['chat'],'pipi-voice':['tts'],'pipi-image':['image'],'pipi-auxiliary':['stt','decision','embedding','rerank']};
  f.config.ai.sources=[...Object.entries(kindGroups).map(([id,kinds])=>({id,name:id,kinds,template:'pipi',builtin:true,baseUrl:'https://'+id+'.invalid/v1',keySet:false,keyRevision:'revision-'+id})),f.config.ai.sources[1]];
  const old=modelEntry('old');f.config.ai.models=[old];f.config.ai.assign={...f.config.ai.assign,chat:old.id,chatFallbacks:[old.id]};await f.engine.refreshConfig();
  const editor=stationEditor(f);editor.open();
  for(const id of Object.keys(kindGroups))assert.match(editor.current.html,new RegExp('name="'+id+'" type="password"'));
  assert.equal(editor.current.label,'一键配置');assert.equal(f.calls.some(c=>c.route==='/api/engine/models/station'),false);
  const form={isConnected:true,elements:Object.fromEntries(Object.keys(kindGroups).map((id,index)=>[id,{value:' ISOLATED_GROUP_'+index+' '}]))};
  await editor.current.save(form);
  const request=f.calls.find(c=>c.route==='/api/engine/models/station').body;
  assert.equal(request.probe,true);assert.equal(request.allowUnverified,false);
  for(const [index,id]of Object.keys(kindGroups).entries()){assert.equal(request.keys[id],'ISOLATED_GROUP_'+index);assert.equal(request.expectedKeyRevisions[id],'revision-'+id);}
  assert.deepEqual(f.config.ai.models,[old]);assert.equal(f.config.ai.assign.chat,old.id);assert.deepEqual(f.config.ai.assign.chatFallbacks,[old.id]);
  assert.equal(f.calls.filter(c=>c.route==='/api/engine/models/list').length,0);assert.equal(f.calls.filter(c=>c.route==='/api/engine/models/station').length,1);assert.equal(editor.closed,1);
});

test('长对话保存时同步先于请求返回，当前表单与重进页面都显示新值',async()=>{
  const f=await fixture(),render=()=>f.engine.render('engine-module','compression');
  assert.match(render(),/name="triggerRatio"[^>]*value="0\.5"/);
  const form={dataset:{module:'compression'},elements:{triggerRatio:{value:'0.8'}}};
  f.nodes.set('#engine-module-form',form);
  f.engine.bind('engine-module','compression');
  const api=f.P.api;
  let current;
  f.P.api=async(route,body)=>{
    const result=await api(route,body);
    if(route==='/api/engine/modules'){
      const next={...f.state,revision:f.state.revision+1,settings:{...f.state.settings,modules:structuredClone(f.config.settings)}};
      f.P.receiveState(next);
      current=render();
      return {state:next};
    }
    return result;
  };
  f.P.refresh=()=>{current=render();};
  form.onsubmit({preventDefault(){}});
  await turn();
  assert.deepEqual(f.toasts,['设置已保存']);
  assert.match(current,/name="triggerRatio"[^>]*value="0\.8"/);
  assert.match(render(),/name="triggerRatio"[^>]*value="0\.8"/);
});

test('engine UI: a declared module renders and saves typed controls while the functions list keeps its fixed entries',async()=>{
  const declaration={id:'example',name:'声明示例',description:'只用声明生成。',settings:[{key:'enabled',label:'启用',type:'boolean',default:true},{key:'limit',label:'条数',type:'number',default:4,min:1,max:8,integer:true},{key:'mode',label:'模式',type:'select',default:'daily',options:[{value:'daily',label:'每天'}]},{key:'prompt',label:'内容',type:'textarea',default:'',advanced:true}]};
  const f=await fixture({modules:[declaration],settings:{example:{limit:6}}});
  assert.doesNotMatch(f.engine.render('engine-functions'),/声明示例/);const html=f.engine.render('engine-module','example');assert.match(html,/name="enabled" checked/);assert.match(html,/name="limit"[^>]*value="6"[^>]*min="1"[^>]*max="8"/);assert.match(html,/<details/);assert.match(html,/<textarea name="prompt"/);
  const form={dataset:{module:'example'},elements:{enabled:{checked:false},limit:{value:'7'},mode:{value:'daily'},prompt:{value:'晚安'}}};f.nodes.set('#engine-module-form',form);f.engine.bind('engine-module','example');form.onsubmit({preventDefault(){}});await turn();const values=f.calls.find(item=>item.route==='/api/engine/modules').body.values;assert.equal(values.enabled,false);assert.equal(values.limit,7);assert.equal(values.mode,'daily');assert.equal(values.prompt,'晚安');
});
test('engine UI: collapsed providers show only the overview and expanded cards show saved models with their capabilities',async()=>{
  const f=await fixture();f.config.ai.models=[{id:'chat',sourceId:'custom',model:'text-only',kind:'chat',capabilities:['text']},{id:'tts',sourceId:'custom',model:'speech',kind:'tts',capabilities:[]}];f.state.settings.ai=f.config.ai;f.config.ai.assign.chat='chat';await f.engine.refreshConfig();
  const collapsed=f.engine.render('providers');
  assert.match(collapsed,/已入库对话模型 · 1[\s\S]*text-only/);
  assert.doesNotMatch(collapsed,/data-provider-form=|data-card-model-remove=/);const card=providerCardHarness(f);
  assert.match(card.html,/text-only/);assert.match(card.html,/当前使用/);assert.match(card.html,/文本/);assert.doesNotMatch(card.html,/speech|data-card-model-use=/);
});

test('engine UI: input activity is throttled per role and never uploads the draft; typing events are independent of revisions',async()=>{
  const f=await fixture();f.engine.activity('alice');f.engine.activity('alice');f.engine.activity('bob');f.advance(2000);f.engine.activity('alice');
  f.engine.resetActivity('alice');f.engine.activity('alice');
  const reports=f.calls.filter(item=>item.route==='/api/engine/typing');assert.equal(reports.length,4);for(const [index,report] of reports.entries()){
    assert.deepEqual(Object.keys(report.body),['roleId','active','stamp','waitingId']);
    assert.equal(report.body.active,true);assert.equal(report.body.waitingId,null);
    assert.ok(Number.isSafeInteger(report.body.stamp)&&(!index||report.body.stamp>reports[index-1].body.stamp));
  }
  f.engine.start();await turn();assert.equal(f.events.length,1);assert.equal(f.events[0].url,'/api/events?role=ui');f.events[0].emit('typing',{roleId:'alice',typing:true});assert.equal(f.engine.isTyping('alice'),true);f.events[0].emit('typing',{roleId:'alice',typing:false});assert.equal(f.engine.isTyping('alice'),false);f.engine.stop();assert.equal(f.events[0].closed,true);
});
test('好友标题区分慢重试与准备发送，断线和重连采用当前发送状态',async()=>{
  const f=await fixture(),updates=[];
  f.P.updateTyping=(roleId,slow)=>updates.push({roleId,slow});
  f.engine.start();await turn();
  try{
    const stream=f.events[0];
    stream.emit('typing',{roleId:'alice',typing:false,slow:true});
    assert.equal(f.engine.isTyping('alice'),false);
    assert.deepEqual(updates.at(-1),{roleId:'alice',slow:true});
    stream.emit('typing',{roleId:'alice',typing:true,slow:false});
    assert.equal(f.engine.isTyping('alice'),true);
    stream.emit('error');assert.equal(f.engine.isTyping('alice'),false);
    stream.emit('open');stream.emit('typing',{roleId:'alice',typing:true,slow:false});
    assert.equal(f.engine.isTyping('alice'),true);
    stream.emit('typing',{roleId:'alice',typing:false,slow:false});assert.equal(f.engine.isTyping('alice'),false);
  }finally{f.engine.stop();}
});
test('engine UI: timezone defaults to the browser once and preserves a saved selection',async()=>{
  const f=await fixture({timezone:''});f.engine.start();await turn();const calls=f.calls.filter(item=>item.route==='/api/engine/timezone');assert.equal(calls.length,1);assert.equal(calls[0].body.timezone,Intl.DateTimeFormat().resolvedOptions().timeZone);f.engine.start();await turn();assert.equal(f.calls.filter(item=>item.route==='/api/engine/timezone').length,1);
  const saved=await fixture({timezone:'Asia/Tokyo'});saved.engine.start();await turn();assert.equal(saved.calls.filter(item=>item.route==='/api/engine/timezone').length,0);assert.equal(saved.engine.timezoneLabel(saved.config.timezone),'日本（东京）');assert.doesNotMatch(saved.engine.render('engine-home'),/data-engine-action="timezone"/);
});
test('engine UI: timezone opens directly, saves on selection and leaves the existing choice unchanged on cancel',async()=>{
  const f=await fixture(),control={dataset:{engineAction:'timezone'}};let choices;
  f.P.actionSheet=(caption,actions)=>{assert.equal(caption,'选择时区');choices=actions;};
  f.nodes.set('#overlay > .sheet-actions',{classList:{add(){}},setAttribute(){},querySelectorAll:()=>[],querySelector:()=>({after(){}})});f.document.createElement=()=>({});
  f.groups.set('[data-engine-action]',[control]);f.engine.bind('engine-home');await control.onclick();
  assert.equal(choices.length,10);assert.equal(f.calls.some(call=>call.view),false);assert.equal(f.calls.some(call=>call.route==='/api/engine/timezone'),false);
  await choices.find(item=>item.label==='中国（北京时间）').run();assert.equal(f.calls.some(call=>call.route==='/api/engine/timezone'),false);
  const request=f.P.api;f.P.api=(route,body)=>{if(route==='/api/engine/timezone')f.config.timezone=body.timezone;return request(route,body);};
  await choices.find(item=>item.label==='日本（东京）').run();assert.equal(f.calls.find(call=>call.route==='/api/engine/timezone').body.timezone,'Asia/Tokyo');assert.equal(f.engine.timezoneLabel(f.config.timezone),'日本（东京）');assert.equal(f.refreshes,1);
  f.config.timezone='Asia/Kolkata';await f.engine.refreshConfig();await control.onclick();assert.equal(choices.length,11);assert.ok(choices.some(item=>item.label.includes('印度')));
});
function productFunction(name){const match=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(app);assert.ok(match,name);const end=/\n  (?:async )?function /.exec(app.slice(match.index+match[0].length));return app.slice(match.index,match.index+match[0].length+end.index);}
test('engine UI: three sends can be accepted concurrently while the composer keeps the new unsent draft',async()=>{
  const pending=[],requests=[],activityResets=[];
  const context=vm.createContext({authEpoch:1,sessionWritable:()=>true,crypto:require('node:crypto').webcrypto,console,pending,requests,window:{PipiEngine:{resetActivity:id=>activityResets.push(id),stopActivity:()=>assert.fail('发送正文不另报停止输入')}}});
  require('./fixtures/app-source.cjs').installChatFixture(context);
  require('./fixtures/app-source.cjs').installOutboxFixture(context);
  vm.runInContext(`let imageVariants=false,composeImageMeta=null,composeComposing=false,recordingSession=null,composeText='第一条',composeImage='',composeStickerId='',quoteId='',route={name:'chat',arg:'alice'},panel='',forceBottomRole='',composerSelection={};const drafts=new Map(),composerHistories=new Map(),failedSends=new Map(),chatScrolls=new Map();function roleById(id){return {id};}function updateComposer(){}function receiveState(){}function toast(){}function refresh(){}function api(path,body){requests.push({path,body});return new Promise(resolve=>pending.push(()=>resolve({state:{revision:requests.length}})));}
    const sending=false,pendingSends=new Map(),view={querySelector:()=>null};function showPendingSend(){}function removePendingSend(){}
    ${productFunction('needsChatModel')}
    ${productFunction('canSendComposerDraft')}
    ${productFunction('quotedMessage')}
    ${app.slice(app.indexOf('  function outboxBinding('),app.indexOf('  function openFailedSend('))}
    ${productFunction('sendMessage')}
    globalThis.ui={sendMessage,text:value=>composeText=value,get:()=>composeText};`,context);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));const first=context.ui.sendMessage();assert.equal(context.ui.get(),'第一条');await flush();assert.equal(context.ui.get(),'');context.ui.text('第二条');const second=context.ui.sendMessage();await flush();context.ui.text('第三条');const third=context.ui.sendMessage();await flush();assert.equal(requests.length,3);assert.deepEqual(requests.map(item=>item.body.text),['第一条','第二条','第三条']);assert.deepEqual(activityResets,['alice','alice','alice']);context.ui.text('还没有发出的草稿');pending.forEach(resolve=>resolve());await Promise.all([first,second,third]);assert.equal(context.ui.get(),'还没有发出的草稿');
  assert.equal(vm.runInContext('failedSends.size',context),0);
});
test('engine UI: incoming pending payments show receive and return controls and update their status after handling',async()=>{
  const featureSource=fs.readFileSync(path.join(__dirname,'../public/features.js'),'utf8'),transactions=[{id:'tx',roleId:'alice',direction:'in',type:'transfer',status:'pending',amountCents:3200,note:'买杯奶茶',createdAt:Date.now()}],calls=[],controls=[{dataset:{paymentHandle:'receive'},isConnected:true,listeners:{},addEventListener(name,handler){this.listeners[name]=handler;}},{dataset:{paymentHandle:'return'},isConnected:true,listeners:{},addEventListener(name,handler){this.listeners[name]=handler;}}];let html='';
  const listeners=new Set();
  const P={onStateChange(fn){listeners.add(fn);return ()=>listeners.delete(fn);},getState:()=>({profile:{name:'我'},roles:[{id:'alice',name:'小甲'}],wallet:{transactions}}),esc:escape,icons:{transfer:'',chevron:''},avatar:()=>'',openPage:(title,body)=>html=body,refresh(){},preserveChatLayout(callback){callback();},toast:message=>{throw new Error(message);},act:async(type,payload)=>{calls.push({type,payload});transactions[0].status=payload.action==='receive'?'received':'returned';}};
  const pageClasses=new Set(),editor={classList:{add:(...items)=>items.forEach(item=>pageClasses.add(item))}};
  const detail={isConnected:true,closest:()=>null},overlay={};
  const window={Pipi:P},document={getElementById:id=>id==='overlay'?overlay:null,querySelectorAll:selector=>selector==='[data-payment-handle]'?controls:[],querySelector:selector=>selector==='#overlay > .page-editor'?editor:selector.endsWith('.wallet-transaction-detail')?detail:null};
  class MutationObserver{observe(root){assert.equal(root,overlay);}disconnect(){}}
  vm.runInNewContext(featureSource,{window,document,console,setTimeout,clearTimeout,MutationObserver,Date});
  window.PipiFeatures.walletTransaction('tx',undefined,{fromChat:true});assert.match(html,/待领取/);assert.match(html,/data-payment-handle="receive"/);assert.match(html,/data-payment-handle="return"/);await controls[0].listeners.click({currentTarget:controls[0]});assert.equal(calls[0].type,'wallet.handle');assert.equal(calls[0].payload.id,'tx');assert.equal(calls[0].payload.action,'receive');assert.match(html,/已收款/);assert.doesNotMatch(html,/data-payment-handle=/);
  transactions[0].status='returned';assert.equal(listeners.size,1);for(const notify of [...listeners])notify();assert.match(html,/已退还/);assert.doesNotMatch(html,/data-payment-handle=/);
});
test('engine UI: payment chat cards use persisted transaction state and resolved styling',()=>{
  const scope=vm.createContext({Sync:require('../public/state-sync.js'),window:{PipiEngine:{isTyping:()=>false}}});
  vm.runInContext(`const state={profile:{},roles:[{id:'alice',name:'小甲'}],messages:[{id:'m',roleId:'alice',type:'transfer',sender:'assistant',createdAt:0,content:'转账',meta:{amountCents:1000,transactionId:'tx'}}],wallet:{transactions:[{id:'tx',status:'pending'}]}};const route={arg:'alice'},chatHistoryPageSize=120,chatHistoryWindows=new Map(),chatScrolls=new Map();let focusMessageId='',forceBottomRole='',chatSelection=null,pendingSends=new Map(),failedSends=new Map(),renderPendingSend=()=>"",slowReplyRole='';const esc=value=>String(value??''),richText=esc,safeImage=()=>false,header=title=>title,roleName=r=>r.name,roleById=id=>state.roles.find(r=>r.id===id),shortTime=()=>'',avatar=()=>'',icons={},transferCardMark='',redpacketCardMark='',iconButton=()=>'',renderComposer=()=>'';const displayMessages=rows=>rows;const runtimeIndex=Sync.createIndex(),messagesForRole=id=>runtimeIndex.read(state).messagesByRole.get(id)||[],messageById=id=>runtimeIndex.read(state).messagesById.get(id),transactionById=id=>runtimeIndex.read(state).transactionsById.get(id),chatRowHTML=new Map(),transcriptViews=new Map(),chatImageSizes=new Map(),chatPreviewStatus=new Map(),retryingMessages=new Set();${productFunction('needsChatModel')}${productFunction('modelGuide')}${productFunction('renderChat')}globalThis.ui={renderChat,setStatus:status=>state.wallet.transactions[0].status=status};`,scope);
  assert.match(scope.ui.renderChat(),/请收款/);assert.doesNotMatch(scope.ui.renderChat(),/payment-resolved/);scope.ui.setStatus('received');assert.match(scope.ui.renderChat(),/已收款/);assert.match(scope.ui.renderChat(),/payment-resolved/);scope.ui.setStatus('returned');assert.match(scope.ui.renderChat(),/已退还/);
});

test('SSE health follows visible heartbeats, 25-second silence, HTTP sync failures, reconnect and logout',async()=>{
  const f=await fixture();f.engine.start();const events=f.events[0];assert.equal(f.engine.connectionHealthy(),false);
  events.readyState=1;events.emit('open');await turn();assert.equal(f.engine.connectionHealthy(),true);
  const reads=()=>f.calls.filter(call=>call.route?.startsWith('/api/state')).length,opened=reads();
  f.advance(24999);events.emit('heartbeat',{at:Date.now()});assert.equal(reads(),opened);assert.equal(f.engine.connectionHealthy(),true);
  f.advance(25001);assert.equal(f.engine.connectionHealthy(),false);events.emit('heartbeat',{});assert.equal(f.engine.connectionHealthy(),true);
  const request=f.P.api;f.P.api=async(route,body)=>{if(route.startsWith('/api/state'))throw Error('isolated sync failure');return request(route,body);};
  events.emit('revision',{revision:f.state.revision+1});await turn();assert.equal(f.engine.connectionHealthy(),false);
  f.engine.synced();assert.equal(f.engine.connectionHealthy(),true);
  events.readyState=0;events.emit('error');assert.equal(f.engine.connectionHealthy(),false);
  f.P.api=request;events.readyState=1;events.emit('open');await turn();assert.equal(f.engine.connectionHealthy(),true);
  f.engine.stop();assert.equal(events.closed,true);events.emit('heartbeat',{});assert.equal(f.engine.connectionHealthy(),false);
});
test('engine UI metadata: carries provider limits through edits and keeps tool attempts separate from manual choices',async()=>{
  const f=await fixture(),editor=chatModelEditor(f);
  const discovery={model:'edited',endpoint:'isolated',source:'provider',maxContextTokens:24576,maxOutputTokens:4096,toolMode:'auto'};
  const inputs=['text','image','audio','tool_use'].map(value=>({value,checked:value==='text'||value==='tool_use'}));
  editor.groups.set('[name="capabilities"]',inputs);
  const requests=[],confirmed=[];
  f.P.api=async(_,body)=>{
    requests.push(body);
    return {known:true,source:'provider',discovery,timeoutSeconds:120,capabilities:['text','tool_use'],capacity:{recognized:true,source:'metadata',value:24576,maxOutputTokens:4096}};
  };
  const model=f.engine.newModel('custom','edited',{kind:'chat',known:true,discovery,capabilities:['text','tool_use']});
  f.engine.editModel(undefined,{draftModel:model,fixedName:true,initialKnown:true,onConfirm:m=>confirmed.push(m)});
  await turn();
  assert.deepEqual(requests[0].discovery,discovery);
  const status=editor.nodes.get('#model-capacity-status').textContent;
  assert.match(status,/24,576/);assert.match(status,/4,096/);assert.match(status,/自动尝试/);
  const form=chatModelForm();form.querySelectorAll=()=>inputs.filter(i=>i.checked);
  await editor.current.save(form);
  assert.equal(confirmed[0].maxContextTokens,0);assert.equal(confirmed[0].maxTokens,null);
  assert.equal(confirmed[0].discovery.toolMode,'auto');
  f.engine.editModel(model.id,{draftModel:confirmed[0],initialKnown:true,onConfirm:m=>confirmed.push(m)});
  await turn();inputs[3].checked=false;inputs[3].onchange();
  await editor.current.save(form);
  assert.ok(!confirmed[1].capabilities.includes('tool_use'));assert.notEqual(confirmed[1].discovery.toolMode,'auto');
  assert.equal(confirmed[1].discovery.maxOutputTokens,4096);assert.equal(confirmed[1].discovery.manualCapabilities,true);
});
test('engine UI metadata: text is mandatory and an image override never pins audio or tools on reopen',async()=>{
  const f=await fixture(),editor=chatModelEditor(f),confirmed=[];
  const inputs=['text','image','audio','tool_use'].map(value=>({value,checked:false}));
  editor.groups.set('[name="capabilities"]',inputs);
  const discovery={model:'edited',endpoint:'endpoint-1',source:'provider',image:true,tools:true};
  let caps=['text','image','tool_use'];
  f.P.api=async()=>({known:true,timeoutSeconds:120,discovery,capabilities:caps,capacity:{value:10000,recognized:true}});
  const edit=async(id,draftModel)=>{f.engine.editModel(id,{draftModel,onConfirm:m=>confirmed.push(m)});await turn();};
  await edit(undefined,modelEntry('edited',{capabilities:caps,discovery}));
  assert.match(editor.current.html,/value="text" checked disabled/);
  inputs[1].checked=false;inputs[1].onchange();
  const save=()=>editor.current.save({...chatModelForm(),querySelectorAll:()=>inputs.filter(i=>i.checked)});
  await save();assert.deepEqual({...confirmed[0].discovery.capabilityOverrides},{image:false});
  caps=['text','image','audio'];await edit('edited',confirmed[0]);
  assert.deepEqual(inputs.filter(i=>i.checked).map(i=>i.value),['text','audio']);
  await save();assert.deepEqual({...confirmed[1].discovery.capabilityOverrides},{image:false});
  discovery.endpoint='endpoint-2';await edit('edited',confirmed[1]);
  assert.deepEqual(inputs.filter(i=>i.checked).map(i=>i.value),['text','image','audio']);
});
test('engine UI metadata: aliases select capabilities while zero stays automatic and existing settings stay intact',async()=>{
  const f=await fixture(),editor=editorHarness(f),inputs=['text','image','audio','tool_use'].map(value=>({value,checked:true})),name={value:''},capacity={value:0};
  editor.nodes.set('[name="model"]',name);editor.nodes.set('[name="maxContextTokens"]',capacity);editor.groups.set('[name="capabilities"]',inputs);
  f.P.api=async(route,body)=>({timeoutSeconds:120,capabilities:body.model==='known-alias'?['text','image','tool_use']:['text','image','audio','tool_use'],matchedModel:body.model==='known-alias'?'known-model':'',capacity:{value:body.maxContextTokens||256000,source:body.maxContextTokens?'manual':'metadata',recognized:!body.maxContextTokens}});
  f.engine.editModel();assert.doesNotMatch(editor.current.html,/角色动作|不支持角色动作|name="sourceId"|name="kind"/);assert.match(editor.current.html,/工具使用/);
  name.value='known-alias';await name.onchange();assert.equal(capacity.value,0);assert.deepEqual(inputs.filter(input=>input.checked).map(input=>input.value),['text','image','tool_use']);assert.match(editor.nodes.get('#model-capacity-status').textContent,/known-model.*256,000/);
  assert.equal(editor.nodes.get('[name="timeoutSeconds"]').placeholder,'默认 120 秒');
  capacity.value=9000;await capacity.oninput();assert.equal(capacity.value,9000);assert.match(editor.nodes.get('#model-capacity-status').textContent,/9,000.*手动/);
});

test('engine UI metadata: reverting a temporary unknown name restores provider or manual choices through save',async()=>{
  for(const manual of [false,true]){
    const f=await fixture(),editor=chatModelEditor(f),name=editor.nodes.get('[name="model"]');
    const initial=manual?['text','audio']:['text','image'],inputs=['text','image','audio','tool_use'].map(value=>({value,checked:initial.includes(value)}));
    editor.groups.set('[name="capabilities"]',inputs);
    const discovery={model:'edited',source:'provider',image:true,tools:false,manualCapabilities:manual};
    const draftModel=modelEntry('edited',{capabilities:initial,discovery}),confirmed=[];
    f.P.api=async(_,body)=>body.model==='edited'?
      {timeoutSeconds:120,known:true,discovery,capabilities:['text','image'],capacity:{value:28100,source:'metadata',recognized:true}}:
      {timeoutSeconds:120,known:false,discovery:{model:body.model,source:'unknown',toolMode:'auto'},capabilities:['text','tool_use'],capacity:{value:128000,source:'fallback',recognized:false}};
    f.engine.editModel('edited',{draftModel,onConfirm:m=>confirmed.push(m)});await turn();
    const selected=()=>inputs.filter(i=>i.checked);
    name.value='temporary';await name.onchange();assert.deepEqual(selected().map(i=>i.value),['text','tool_use']);
    name.value='edited';await name.onchange();assert.deepEqual(selected().map(i=>i.value),initial);
    const form=chatModelForm();form.querySelectorAll=selected;await editor.current.save(form);
    assert.deepEqual([...confirmed[0].capabilities],initial);
  }
});
test('engine UI metadata: pending metadata respects manual capabilities and cannot replace a newer model or capacity',async()=>{
  const f=await fixture(),editor=editorHarness(f),inputs=['text','image','audio','tool_use'].map(value=>({value,checked:true})),name={value:''},capacity={value:0};
  editor.nodes.set('[name="model"]',name);editor.nodes.set('[name="maxContextTokens"]',capacity);editor.groups.set('[name="capabilities"]',inputs);
  const resolvers=[],api=f.P.api;f.P.api=(route,body)=>body.model?new Promise(resolve=>resolvers.push(resolve)):api(route,body);f.engine.editModel();
  name.value='first';const first=name.onchange();name.value='second';const second=name.onchange();
  inputs[3].checked=false;inputs[3].onchange();capacity.value=999;const manual=capacity.oninput();
  resolvers[2]({timeoutSeconds:120,capabilities:['text','image','audio','tool_use'],capacity:{value:999,source:'manual',recognized:false}});await manual;
  for(const resolve of resolvers.slice(0,2))resolve({timeoutSeconds:120,capabilities:['text'],capacity:{value:200,source:'metadata',recognized:true}});await first;await second;
  assert.deepEqual(inputs.filter(input=>input.checked).map(input=>input.value),['text','image','audio']);assert.equal(capacity.value,999);assert.match(editor.nodes.get('#model-capacity-status').textContent,/999.*手动/);
});
test('engine UI metadata: capacity input during lookup still applies the new model capabilities',async()=>{
  const f=await fixture(),editor=editorHarness(f),inputs=['text','image','audio','tool_use'].map(value=>({value,checked:true})),name={value:''},capacity={value:0};
  editor.nodes.set('[name="model"]',name);editor.nodes.set('[name="maxContextTokens"]',capacity);editor.groups.set('[name="capabilities"]',inputs);
  const resolvers=[],api=f.P.api;f.P.api=(route,body)=>body.model?new Promise(resolve=>resolvers.push(resolve)):api(route,body);f.engine.editModel();
  name.value='new-model';const first=name.onchange();capacity.value=10000;const second=capacity.oninput();
  resolvers[1]({timeoutSeconds:120,capabilities:['text'],capacity:{value:10000,source:'manual',recognized:false}});await second;
  resolvers[0]({timeoutSeconds:120,capabilities:['text'],capacity:{value:256000,source:'metadata',recognized:true}});await first;
  assert.deepEqual(inputs.filter(input=>input.checked).map(input=>input.value),['text']);assert.equal(capacity.value,10000);
});
test('engine UI metadata: pending directory refreshes the open model once without blocking confirmation or overriding edits',async()=>{
  for(const scenario of ['open','save','manual','switch','close','replaced','failure']){
    const f=await fixture(),editor=chatModelEditor(f),ready=Promise.withResolvers(),calls=[],confirmed=[];
    const name=editor.nodes.get('[name="model"]'),capacity=editor.nodes.get('[name="maxContextTokens"]');
    const inputs=['text','image','audio','tool_use'].map(value=>({value,checked:false}));
    const selected=()=>inputs.filter(i=>i.checked).map(i=>i.value);
    editor.groups.set('[name="capabilities"]',inputs);
    const fallback={known:true,catalogPending:true,timeoutSeconds:90,capabilities:['text','tool_use'],capacity:{value:128000,source:'fallback'}};
    const found={known:true,timeoutSeconds:90,capabilities:['text','image'],capacity:{value:1048576,source:'metadata',recognized:true}};
    let warm=false;
    f.P.api=async(route,body)=>{
      calls.push(body);
      if(body.waitForCatalog)return ready.promise;
      if(!warm)return fallback;
      if(body.model==='new-model')return {...found,capabilities:['text','audio']};
      return body.maxContextTokens?{...found,capacity:{source:'manual',value:body.maxContextTokens}}:found;
    };
    f.engine.editModel(undefined,{draftModel:modelEntry('edited'),fixedName:false,onConfirm:m=>confirmed.push(m)});
    await turn();
    const status=editor.nodes.get('#model-capacity-status');
    assert.deepEqual(selected(),['text','tool_use']);assert.match(status.textContent,/128,000/);
    if(scenario==='save'){
      await editor.current.save({...chatModelForm(),querySelectorAll:()=>inputs.filter(i=>i.checked)});
      assert.deepEqual([...confirmed[0].capabilities],['text','tool_use']);editor.root.isConnected=false;
    }
    if(scenario==='manual'){
      inputs[2].checked=true;inputs[2].onchange();
      capacity.value=7900;await capacity.oninput();
    }
    if(scenario==='switch'){name.value='new-model';await name.onchange();}
    if(scenario==='close')editor.root.isConnected=false;
    if(scenario==='replaced')f.nodes.set('#overlay > .page-editor',{isConnected:true});
    warm=true;
    if(scenario==='failure')ready.reject(new Error('offline'));else ready.resolve(found);
    await turn();
    assert.equal(calls.filter(q=>q.waitForCatalog).length,1);
    // Only audio was edited. Image and tools both follow the newly loaded metadata.
    if(scenario==='manual'){assert.deepEqual(selected(),['text','image','audio']);assert.match(status.textContent,/7,900.*手动/);}
    else if(scenario==='switch'){assert.deepEqual(selected(),['text','audio']);assert.match(status.textContent,/1,048,576/);}
    else if(scenario==='open'){assert.deepEqual(selected(),['text','image']);assert.match(status.textContent,/1,048,576/);assert.equal(calls.length,2);}
    else {assert.deepEqual(selected(),['text','tool_use']);assert.match(status.textContent,/128,000/);}
  }
});
test('engine UI metadata: cold-cache candidate refreshes capabilities once catalog warms without overriding saved models or manual edits',async()=>{
  const f=await fixture(),editor=chatModelEditor(f),inputs=['text','image','audio','tool_use'].map(value=>({value,checked:true})),name={value:'llama-3.3-70b-instruct'},capacity={value:0};
  editor.nodes.set('[name="model"]',name);editor.nodes.set('[name="maxContextTokens"]',capacity);editor.groups.set('[name="capabilities"]',inputs);
  let warm=false,metaCalls=0;
  f.P.api=async(route)=>{
    if(route!=='/api/engine/models/metadata')return {};
    metaCalls++;
    return warm?{known:true,timeoutSeconds:120,capabilities:['text','tool_use'],matchedModel:'llama-3.3-70b-instruct',capacity:{value:131072,source:'metadata',recognized:true}}:{known:false,timeoutSeconds:120,capabilities:['text','image','audio','tool_use'],capacity:{value:128000,source:'fallback',recognized:false}};
  };
  const confirmed=[],sourceId=f.config.ai.sources[0].id;
  const coldDraft=f.engine.newModel(sourceId,'llama-3.3-70b-instruct',{kind:'chat',capabilities:['text','image','audio','tool_use']});
  f.engine.editModel(undefined,{draftModel:coldDraft,fixedName:true,initialKnown:false,onConfirm:m=>confirmed.push(m)});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(inputs.filter(i=>i.checked).map(i=>i.value),['text']);
  // Catalog warms before user clicks confirm: save re-checks and updates unchecked fallback caps.
  warm=true;
  await editor.current.save({isConnected:true,values:{model:'llama-3.3-70b-instruct',maxContextTokens:'0',temperature:'',maxTokens:'',timeoutSeconds:'',extraBody:'{}'},querySelectorAll:()=>inputs.filter(i=>i.checked)});
  assert.equal(metaCalls,2);assert.deepEqual([...confirmed[0].capabilities],['text','tool_use']);
  // Manual edit on a cold-cache model is preserved even when catalog warms before save.
  warm=false;
  const manualInputs=['text','image','audio','tool_use'].map(value=>({value,checked:true}));
  editor.groups.set('[name="capabilities"]',manualInputs);
  f.engine.editModel(undefined,{draftModel:{...coldDraft,id:'manual-1'},fixedName:true,initialKnown:false,onConfirm:m=>confirmed.push(m)});
  await new Promise(resolve=>setTimeout(resolve,0));
  manualInputs[1].checked=false;manualInputs[1].onchange();
  for(const i of [2,3]){manualInputs[i].checked=true;manualInputs[i].onchange();}
  warm=true;
  await editor.current.save({isConnected:true,values:{model:'llama-3.3-70b-instruct',maxContextTokens:'0',temperature:'',maxTokens:'',timeoutSeconds:'',extraBody:'{}'},querySelectorAll:()=>manualInputs.filter(i=>i.checked)});
  assert.deepEqual([...confirmed[1].capabilities],['text','audio','tool_use']);
  // Already-saved model keeps custom checkboxes even when warm metadata differs.
  const savedInputs=['text','image','audio','tool_use'].map(value=>({value,checked:value==='text'||value==='image'}));
  editor.groups.set('[name="capabilities"]',savedInputs);
  f.engine.editModel('saved-1',{draftModel:{...coldDraft,id:'saved-1',capabilities:['text','image']},initialKnown:true,onConfirm:m=>confirmed.push(m)});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.deepEqual(savedInputs.filter(i=>i.checked).map(i=>i.value),['text','image']);
});

// SPDX-License-Identifier: AGPL-3.0-only

test('engine UI: role stickers are selected from the global library and saved together',async()=>{
  const f=await fixture(),control={dataset:{engineAction:'add-role-sticker'}},submit={};
  const form={isConnected:true,values:{stickerIds:['mine1','mine2']},querySelector:()=>submit,querySelectorAll:()=>['mine1','mine2'],addEventListener(){}};
  const onePixel='data:image/png;base64,AAAA';
  f.state.stickers=[{id:'mine1',name:'开心',image:onePixel},{id:'mine2',name:'抱抱',image:'data:image/gif;base64,AAAA'}];
  f.groups.set('[data-engine-action]',[control]);f.nodes.set('#overlay .modal-form',form);
  let editor,closed=0;
  f.P.openPage=(title,html,save,label)=>{editor={title,html,save,label};};
  f.P.closePage=()=>closed++;
  f.P.act=async(type,payload)=>f.calls.push({type,payload});
  f.engine.bind('role-stickers','alice');
  assert.match(f.engine.render('role-stickers','alice'),/从我的表情包库添加/);
  await control.onclick();
  assert.equal(editor.label,'添加');assert.match(editor.html,/开心/);assert.match(editor.html,/抱抱/);
  assert.equal(f.calls.some(c=>c.type==='role.stickers.add'),false);
  await editor.save(form);
  const saved=f.calls.find(c=>c.type==='role.stickers.add');
  assert.equal(saved.payload.roleId,'alice');assert.deepEqual(Array.from(saved.payload.stickerIds),['mine1','mine2']);assert.equal(closed,1);
});

test('engine UI models: repository only displays transcription and voice understanding assignments',async()=>{
  const f=await fixture();f.config.ai.models=[modelEntry('mimo',{kind:'stt',model:'mimo-v2.5-asr'}),modelEntry('omni',{kind:'stt',model:'qwen3.8-omni-flash'})];
  f.config.ai.assign.stt='mimo';f.config.ai.assign.voiceUnderstanding='omni';await f.engine.refreshConfig();
  const card=providerCardHarness(f,'stt');
  assert.match(card.html,/录完后转文字/);assert.match(card.html,/语音条理解/);
  assert.doesNotMatch(card.html,/设为使用|data-card-model-use/);
  assert.equal(f.config.ai.assign.stt,'mimo');assert.equal(f.config.ai.assign.voiceUnderstanding,'omni');
});

test('engine UI models: audio candidates are added in place and preserve both purpose assignments on save',async()=>{
  const f=await fixture(),old=modelEntry('streaming',{kind:'stt'});f.config.ai.models=[old];f.config.ai.assign.stt=old.id;await f.engine.refreshConfig();
  const assignment=structuredClone(f.config.ai.assign),card=providerCardHarness(f,'stt'),names=['mimo-v2.5-asr','qwen3.8-omni-flash','third'],api=f.P.api;
  f.P.api=(route,body)=>route==='/api/engine/models/list'?Promise.resolve({models:names.map(model=>({model,kind:'stt',capabilities:[]}))}):api(route,body);
  await card.fetch();assert.doesNotMatch(card.body.innerHTML,/type="checkbox"|type="radio"/);
  await Promise.all(names.map(name=>card.addCandidate(name)));
  assert.equal(f.calls.filter(c=>c.route==='/api/engine/models/card').length,names.length);
  assert.deepEqual(f.config.ai.models.map(model=>model.model),['streaming',...names]);assert.deepEqual(f.config.ai.assign,assignment);
  for(const name of names)assert.doesNotMatch(card.body.innerHTML,new RegExp('data-provider-candidate="'+name+'"'));
  assert.deepEqual(f.config.ai.assign,assignment);assert.equal(f.config.ai.models.length,4);
});

test('engine UI models: failed and empty fetch clear stale candidates while preserving saved models',async()=>{
  const f=await fixture();f.config.ai.sources[1].template='breezeblue';f.config.ai.models=[modelEntry('saved-voice',{kind:'tts'})];f.config.ai.assign.tts='saved-voice';await f.engine.refreshConfig();
  const before=structuredClone(f.config.ai),card=providerCardHarness(f,'tts');await card.fetch();assert.match(card.body.innerHTML,/data-provider-candidate="gpt-4.1"/);
  f.P.api=async()=>{throw new Error('获取失败');};await card.fetch();assert.equal(card.controls.get('[data-provider-status]').textContent,'获取失败');
  assert.match(card.body.innerHTML,/saved-voice/);assert.doesNotMatch(card.body.innerHTML,/data-provider-candidate=/);assert.deepEqual(f.config.ai,before);
  f.P.api=async()=>({models:[]});await card.fetch();assert.match(card.body.innerHTML,/saved-voice/);assert.doesNotMatch(card.body.innerHTML,/data-provider-candidate=|breeze-tts-2/);assert.equal(card.controls.get('[data-provider-status]').textContent,'获取到 0 个模型');assert.deepEqual(f.config.ai,before);
});

for(const kind of ['chat','stt','tts','image','embedding','rerank'])test(`engine UI catalog: ${kind} adds multiple models directly without changing current assignments`,async()=>{
  const f=await fixture(),old=modelEntry('previous',{kind});f.config.ai.models=[old];f.config.ai.assign[kind]=old.id;if(kind==='chat')f.config.ai.assign.chatSelections=[old.id];await f.engine.refreshConfig();
  const assignment=structuredClone(f.config.ai.assign),card=providerCardHarness(f,kind),names=Array.from({length:5},(_,i)=>`candidate-${i}`),api=f.P.api;
  f.P.api=(route,body)=>route==='/api/engine/models/list'?Promise.resolve({models:names.map(model=>({model,kind,capabilities:kind==='chat'?['text']:[]}))}):api(route,body);
  await card.fetch();await Promise.all(names.map(name=>card.addCandidate(name)));
  assert.equal(f.calls.filter(c=>c.route==='/api/engine/models/card').length,names.length);
  assert.doesNotMatch(card.html,/data-main-chat|data-card-model-use|设为使用|保存后设为聊天主模型/);
  const cardBody=f.calls.find(c=>c.route==='/api/engine/models/card').body;
  assert.ok(!cardBody.assign||!Object.keys(cardBody.assign).length);
  assert.equal(f.config.ai.models.length,6);assert.deepEqual(f.config.ai.models[0],old);assert.deepEqual(f.config.ai.assign,assignment);
  for(const name of names)assert.doesNotMatch(card.body.innerHTML,new RegExp('data-provider-candidate="'+name+'"'));
  assert.equal(f.config.ai.models.length,6);assert.deepEqual(f.config.ai.assign,assignment);
});

test('engine UI models: model editor offers saved protocol overrides and new models default to auto',async()=>{
  const f=await fixture(),editor=editorHarness(f);
  f.config.ai.models=[modelEntry('speech',{kind:'stt',protocol:'mimo-asr'})];await f.engine.refreshConfig();
  editor.nodes.set('[name="capabilities"][value="tool_use"]',{});
  editor.nodes.set('[name="model"]',{value:'speech'});
  editor.nodes.set('[name="maxContextTokens"]',{});
  f.engine.editModel('speech');assert.match(editor.current.html,/调用方式/);assert.match(editor.current.html,/name="protocol"[^>]*value="mimo-asr"/);assert.match(editor.current.html,/qwen-omni/);
  assert.equal(f.engine.newModel('custom','mimo-v2.5-asr',{kind:'stt'}).protocol,'auto');
});


test('engine UI models: ownstation keeps blank groups blank and accepts missing-preset feedback from the server',async()=>{
  const f=await fixture(),groups=['pipi','pipi-voice','pipi-image','pipi-auxiliary'];
  f.config.ai.sources=groups.map(id=>({id,name:id,kinds:id==='pipi'?['chat']:['tts'],builtin:true,baseUrl:'https://'+id+'.invalid/v1',keySet:true,keyRevision:'saved-revision'}));
  const old=modelEntry('old-voice',{sourceId:'pipi-auxiliary',kind:'stt'});f.config.ai.models=[old];f.config.ai.assign.voiceUnderstanding=old.id;await f.engine.refreshConfig();
  const before=structuredClone(f.config.ai),editor=stationEditor(f),api=f.P.api;
  f.P.api=async(route,body)=>{const result=await api(route,body);return route==='/api/engine/models/station'?{...result,unconfiguredGroups:['pipi-auxiliary']}:result;};
  editor.open();await editor.current.save({isConnected:true,elements:Object.fromEntries(groups.map(id=>[id,{value:id==='pipi-auxiliary'?'NEW_AUX_KEY':''}]))});
  const request=f.calls.find(c=>c.route==='/api/engine/models/station').body;
  assert.deepEqual(structuredClone(request.keys),{pipi:'','pipi-voice':'','pipi-image':'','pipi-auxiliary':'NEW_AUX_KEY'});
  assert.deepEqual(f.config.ai,before);assert.match(f.toasts.at(-1),/辅助模型有模型需要手动配置/);assert.equal(f.calls.filter(c=>c.route==='/api/engine/models/list').length,0);
});

test('engine UI models: hidden fields retain saved values for every non-chat category while exposing tts default voice and image protocol',async()=>{
  for(const kind of ['stt','tts','image','embedding','rerank']){
    const f=await fixture(),editor=editorHarness(f),old=modelEntry('saved',{kind,capabilities:[],voice:'keep-voice',protocol:kind==='stt'?'mimo-asr':'auto',...(kind==='image'&&{imageProtocol:'chat-image'})});
    f.config.ai.models=[old];await f.engine.refreshConfig();f.engine.editModel(old.id);
    assert.doesNotMatch(editor.current.html,/name="sourceId"|name="kind"|name="capabilities"|name="temperature"|name="maxTokens"|name="maxContextTokens"/);
    if(kind==='tts'){assert.match(editor.current.html,/默认音色 ID（选填）/);assert.match(editor.current.html,/name="voice"/);assert.doesNotMatch(editor.current.html,/fish-audio|azure-tts|custom-http|qwen-tts|gpt-sovits|volcengine-tts/);}
    else assert.doesNotMatch(editor.current.html,/name="voice"/);
    if(kind==='image'){assert.match(editor.current.html,/出图方式/);assert.match(editor.current.html,/name="imageProtocol"/);}
    else assert.doesNotMatch(editor.current.html,/name="imageProtocol"/);
    assert.match(editor.current.html,/name="timeoutSeconds"/);
    assert.match(editor.current.html,/<details class="engine-details model-parameters"><summary>更多参数<\/summary>/);
    const values={model:old.model,extraBody:JSON.stringify(old.extraBody),timeoutSeconds:String(old.timeoutSeconds)};
    if(['stt','tts','decision'].includes(kind))values.protocol=old.protocol;
    if(kind==='tts')values.voice=old.voice;
    if(kind==='image')values.imageProtocol=old.imageProtocol;
    await editor.current.save({isConnected:true,values});const saved=f.calls.find(c=>c.route==='/api/engine/models').body.ai;
    assert.deepEqual(structuredClone(saved.models[0]),old);assert.deepEqual(structuredClone(saved.sources),f.config.ai.sources);
  }
});

test('TTS only retains the saved legacy protocol in addition to the current choices',async()=>{
  const old=['qwen','qwen-tts','fish-audio','azure-tts','custom-http','gpt-sovits','volcengine-tts'];
  for(const protocol of old){
    const f=await fixture(),editor=editorHarness(f);
    f.config.ai.models=[modelEntry('saved',{kind:'tts',protocol,voice:'keep'})];
    await f.engine.refreshConfig();f.engine.editModel('saved');
    const html=editor.current.html;
    assert.match(html,new RegExp('value="'+protocol+'"'));
    for(const other of old)if(other!==protocol)assert.ok(!html.includes('value="'+other+'"'));
    assert.match(html,/自动识别（推荐）/);
  }
});

 test('engine UI models: new catalog entries keep automatic capacity despite recognized metadata',async()=>{
  const f=await fixture(),entry=f.engine.newModel('custom','model-name',{kind:'chat',maxContextTokens:1000000,capabilities:['text','image']});
  assert.equal(entry.maxContextTokens,0);assert.deepEqual([...entry.capabilities],['text','image']);
});
test('判断模型与后台辅助入口均已从界面移除，旧数据恢复不报错',async()=>{
 const f=await fixture();f.config.ai.models.push({id:'selected-score',sourceId:'custom',model:'score-a',kind:'decision',capabilities:[],enabled:true});f.config.ai.assign.decision='selected-score';f.config.ai.assign.background='retired';
 await f.engine.refreshConfig();f.models.restoreCategory('decision','custom');const html=f.engine.render('providers');assert.equal(f.models.getCategory(),'chat');assert.doesNotMatch(html,/data-model-category="decision"|score-a/);assert.doesNotMatch(f.engine.render('engine-home'),/后台辅助模型|data-model-pref="background"/);
});
function reconnectTimers(){
 let next=0;const pending=new Map();return {setTimeout:(fn,delay)=>{const id=++next;pending.set(id,{fn,delay});return id;},clearTimeout:id=>pending.delete(id),pending,
  fire(){const item=pending.entries().next().value;assert.ok(item,'expected a reconnect timer');pending.delete(item[0]);item[1].fn();return item[1].delay;}};
}
test('CLOSED SSE reconnects at 1/2/4/8/16/30s while CONNECTING keeps native recovery and start cannot bypass backoff',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.engine.start();await turn();assert.equal(f.engine.sseReadyState(),0);const first=f.events[0];first.emit('error');assert.equal(f.engine.reconnecting(),true);assert.equal(timers.pending.size,0);assert.equal(f.events.length,1);const configReads=f.calls.filter(c=>c.route==='/api/engine/config').length;
 for(const delay of [1000,2000,4000,8000,16000,30000,30000]){const peer=f.events.at(-1);peer.readyState=2;peer.emit('error');assert.equal(f.engine.sseReadyState(),2);assert.equal(timers.pending.size,1);f.engine.start();const count=f.events.length;peer.emit('typing',{roleId:'alice',typing:true});assert.equal(f.engine.isTyping('alice'),false);const actual=timers.fire();assert.ok(actual>=.75*delay&&actual<=Math.min(30000,1.25*delay));assert.equal(f.events.length,count+1);assert.equal(f.engine.sseReadyState(),0);}
 assert.equal(f.calls.filter(c=>c.route==='/api/engine/config').length,configReads);f.events.at(-1).emit('open');assert.equal(f.engine.reconnecting(),false);await turn();assert.equal(f.engine.connectionHealthy(),true);f.events.at(-1).readyState=2;f.events.at(-1).emit('error');assert.ok(Math.abs(timers.pending.values().next().value.delay-1000)<=250);f.engine.stop();assert.equal(timers.pending.size,0);
});
for(const method of ['pause','stop'])test('SSE '+method+' cancels queued reconstruction and rejects old peer events',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.engine.start();await turn();const peer=f.events[0];peer.readyState=2;peer.emit('error');const cancelled=timers.pending.values().next().value.fn;f.engine[method]();assert.equal(timers.pending.size,0);assert.equal(f.engine.sseReadyState(),null);cancelled();assert.equal(f.events.length,1);peer.emit('open');peer.emit('typing',{roleId:'alice',typing:true});assert.equal(f.engine.isTyping('alice'),false);assert.equal(f.engine.connectionHealthy(),false);
 f.engine.start();await turn();assert.equal(f.events.length,2);f.events[1].emit('open');await turn();assert.equal(f.engine.connectionHealthy(),true);peer.emit('error');assert.equal(timers.pending.size,0);f.engine.stop();
});
test('a closed SSE retry cannot reopen while read-only and can start cleanly after confirmation',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);let readOnly=false;f.P.isReadOnly=()=>readOnly;f.engine.start();await turn();f.events[0].readyState=2;f.events[0].emit('error');readOnly=true;timers.fire();assert.equal(f.events.length,1);assert.equal(f.engine.sseReadyState(),null);readOnly=false;f.engine.start();await turn();assert.equal(f.events.length,2);f.engine.stop();
});
test('old SSE sync completion after logout cannot overwrite a new session or its healthy feed',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers),request=f.P.api;let release,first=true;
 f.P.api=(route,body)=>{if(route.startsWith('/api/state')&&first){first=false;return new Promise(resolve=>{release=resolve;});}return request(route,body);};
 f.engine.start();f.events[0].emit('open');await turn();assert.equal(typeof release,'function');f.engine.stop();f.P.setState({...f.state,revision:50,roles:[{id:'new-account',name:'新会话'}]});f.engine.start();await turn();f.events[1].emit('open');await turn();assert.equal(f.engine.connectionHealthy(),true);
 release({state:{revision:999,roles:[{id:'old-account',name:'旧会话'}]}});await turn();assert.equal(f.state.revision,50);assert.equal(f.state.roles[0].id,'new-account');assert.equal(f.engine.connectionHealthy(),true);f.engine.stop();assert.equal(timers.pending.size,0);
});
test('foreground health checks replace one silent OPEN feed after 25s and reject every old peer frame',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.engine.start();await turn();const old=f.events[0];old.emit('open');await turn();
 const configReads=f.calls.filter(call=>call.route==='/api/engine/config').length;
 f.advance(15000);assert.equal(f.engine.recoverStaleFeed(),false);old.emit('heartbeat',{});
 f.advance(25000);assert.equal(f.engine.recoverStaleFeed(),false);assert.equal(f.engine.connectionHealthy(),true);
 f.advance(1);old.emit('typing',{roleId:'alice',typing:true});f.advance(25001);
 assert.equal(f.engine.recoverStaleFeed(),true);assert.equal(old.closed,true);assert.equal(f.events.length,2);assert.equal(f.engine.sseReadyState(),0);assert.equal(f.engine.isTyping('alice'),false);assert.equal(f.engine.connectionHealthy(),false);
 assert.equal(timers.pending.size,0);assert.equal(f.engine.recoverStaleFeed(),false);f.engine.start();assert.equal(f.events.length,2);
 const calls=f.calls.length;old.emit('open');old.emit('heartbeat',{});old.emit('revision',{revision:999});old.emit('typing',{roleId:'old-account',typing:true});old.emit('error');await turn();
 assert.equal(f.calls.length,calls);assert.equal(f.engine.isTyping('old-account'),false);assert.equal(f.engine.connectionHealthy(),false);assert.equal(timers.pending.size,0);
 const next=f.events[1];next.emit('open');next.emit('typing',{roleId:'alice',typing:true});await turn();assert.equal(f.engine.connectionHealthy(),true);assert.equal(f.engine.isTyping('alice'),true);assert.equal(f.engine.recoverStaleFeed(),false);
 assert.equal(f.calls.filter(call=>call.route==='/api/engine/config').length,configReads);f.engine.stop();
});
test('light foreground start recovers a silent OPEN feed without reloading configuration',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.engine.start();await turn();f.events[0].emit('open');await turn();const reads=f.calls.filter(call=>call.route==='/api/engine/config').length;
 f.engine.start();assert.equal(f.events.length,1);f.advance(25001);f.document.hidden=true;f.engine.start();assert.equal(f.events.length,1);
 f.document.hidden=false;f.engine.start();assert.equal(f.events.length,2);assert.equal(f.events[0].closed,true);assert.equal(f.calls.filter(call=>call.route==='/api/engine/config').length,reads);f.engine.stop();assert.equal(timers.pending.size,0);
});
test('silent feed recovery respects hidden, read-only, pause, stop and CLOSED backoff',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);let readOnly=false;f.P.isReadOnly=()=>readOnly;f.engine.start();await turn();f.events[0].emit('open');await turn();f.advance(25001);
 f.document.hidden=true;assert.equal(f.engine.recoverStaleFeed(),false);f.document.hidden=false;readOnly=true;assert.equal(f.engine.recoverStaleFeed(),false);readOnly=false;
 f.events[0].readyState=2;f.events[0].emit('error');assert.equal(f.engine.recoverStaleFeed(),false);assert.equal(timers.pending.size,1);assert.ok(Math.abs(timers.pending.values().next().value.delay-1000)<=250);
 f.engine.pause();assert.equal(f.engine.recoverStaleFeed(),false);assert.equal(timers.pending.size,0);assert.equal(f.events.length,1);
 f.engine.start();await turn();f.events[1].emit('open');await turn();f.advance(25001);f.engine.stop();assert.equal(f.engine.recoverStaleFeed(),false);assert.equal(f.events.length,2);assert.equal(timers.pending.size,0);
});
test('a silent feed replacement abandons its old in-flight sync before querying the new subscription',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers),request=f.P.api;let release,reads=0;
 f.P.api=(route,body)=>{if(route.startsWith('/api/state')){reads++;if(reads===1)return new Promise(resolve=>{release=resolve;});return Promise.resolve({state:{...f.state,revision:2}});}return request(route,body);};
 f.engine.start();f.events[0].emit('open');await turn();f.advance(25001);assert.equal(f.engine.recoverStaleFeed(),true);f.events[1].emit('open');await turn();assert.equal(reads,2);assert.equal(f.state.revision,2);
 release({state:{revision:999,roles:[{id:'stale-peer'}]}});await turn();assert.equal(f.state.revision,2);assert.equal(f.state.roles[0].id,'alice');assert.equal(f.engine.connectionHealthy(),true);f.engine.stop();
});


test('station editor labels real groups and keeps a rejected key visible without saving',async()=>{
  const f=await fixture(),ids=['pipi','pipi-voice','pipi-image','pipi-auxiliary'];
  f.config.ai.sources=ids.map(id=>({id,name:id,builtin:true,keySet:false,keyRevision:'initial'}));await f.engine.refreshConfig();
  const editor=stationEditor(f);editor.open();
  for(const label of ['对话模型','语音模型','GPT画图模型','辅助模型'])assert.match(editor.current.html,new RegExp(label));
  const form={isConnected:true,elements:Object.fromEntries(ids.map(id=>[id,{value:'KEY-'+id}]))};
  f.P.api=async()=>{throw Object.assign(Error('请检查标红的分组密钥'),{code:'STATION_PROBE_FAILED',probeResults:[{id:'pipi',status:'ok',message:'分组验证通过'},{id:'pipi-voice',status:'error',message:'请复制语音模型分组密钥'}]});};
  await editor.current.save(form);
  const voice=editor.nodes.get('[data-relay-probe="pipi-voice"]');assert.equal(voice.hidden,false);assert.equal(voice.dataset.status,'error');assert.match(voice.textContent,/语音模型/);
  const success=editor.nodes.get('[data-relay-probe="pipi"]');assert.equal(success.textContent,'分组验证通过');assert.match(success.icon,/data-test-icon="check"/);
  assert.equal(editor.nodes.get('[data-relay-save-unverified]').hidden,true);assert.equal(editor.closed,0);assert.equal(form.elements['pipi-voice'].value,'KEY-pipi-voice');
});

test('对话模型卡片保存时保留分组探测原因，不显示笼统警告',async()=>{
  const f=await fixture(),reason='对话模型分组 · 获取模型列表超时，请稍后重试';
  Object.assign(f.config.ai.sources[0],{kinds:['chat'],baseUrl:'https://mock.invalid/v1',keySet:true,keyRevision:'first'});
  await f.engine.refreshConfig();
  const card=providerCardHarness(f,'chat','pipi'),api=f.P.api;
  f.P.api=async(route,body)=>{
    if(route!=='/api/engine/models/card')return api(route,body);
    throw Object.assign(Error('有分组暂时无法验证'),{code:'STATION_PROBE_WARNING',status:409,
      probeResults:[{id:'pipi',message:reason,status:'warning'}]});
  };
  card.input('key','MOCK_KEY');await card.change('key');
  assert.equal(card.controls.get('[data-provider-error]').textContent,reason);
  assert.equal(f.toasts.at(-1),reason);
});

test('station editor saves unverified groups only after an explicit click and clears acknowledgement on input',async()=>{
  const f=await fixture(),ids=['pipi','pipi-voice','pipi-image','pipi-auxiliary'];
  f.config.ai.sources=ids.map(id=>({id,name:id,builtin:true,keySet:false,keyRevision:'initial'}));await f.engine.refreshConfig();
  const editor=stationEditor(f);editor.open();const requests=[],api=f.P.api;
  f.P.api=async(route,body)=>{requests.push(body);if(body.allowUnverified)return {...await api(route,body),probeResults:[{id:'pipi',label:'对话模型',status:'warning',message:'对话模型分组 · 网络连接失败'}]};throw Object.assign(Error('有分组暂时无法验证'),{code:'STATION_PROBE_WARNING',probeResults:[{id:'pipi',status:'warning',message:'暂时无法验证，可以仍要保存'}]});};
  let saving;const form={isConnected:true,elements:Object.fromEntries(ids.map(id=>[id,{value:id==='pipi'?'FIXTURE_KEY':''}])),requestSubmit:()=>{saving=editor.current.save(form);}};
  editor.nodes.set('form',form);
  await editor.current.save(form);
  const warning=editor.nodes.get('[data-relay-save-unverified]');assert.equal(warning.hidden,false);assert.equal(editor.closed,0);assert.equal(editor.nodes.get('[data-relay-probe="pipi"]').dataset.status,'warning');
  editor.root.oninput();assert.equal(warning.hidden,true);assert.equal(editor.nodes.get('[data-relay-probe="pipi"]').hidden,true);
  await editor.current.save(form);assert.equal(requests.at(-1).allowUnverified,false);
  let nextStep;f.P.actionSheet=(title,entries)=>{nextStep={title,entries};};
  warning.onclick();await saving;assert.match(nextStep.title,/对话尚未验证/);assert.equal(nextStep.entries[0].label,'重新验证密钥');assert.equal(requests.at(-1).allowUnverified,true);assert.equal(requests.at(-1).probe,true);assert.equal(editor.closed,1);
  assert.match(nextStep.title,/对话模型分组 · 网络连接失败/);
});


test('pending chat watchdog starts at 3s, shares an in-flight sync, and repeats at 2.5s until the reply lands',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers),view=f.nodes.get('#view');view.dataset={route:'chat',chatRole:'alice'};
 f.P.setState({...f.state,messages:[{id:'waiting',roleId:'alice',sender:'user',status:'pending'}]});f.engine.start();f.events[0].emit('open');await turn();
 const reads=()=>f.calls.filter(call=>call.route?.startsWith('/api/state')).length,initial=reads();assert.equal(timers.pending.size,1);assert.equal(timers.pending.values().next().value.delay,3000);
 f.advance(3000);timers.fire();await turn();assert.equal(reads(),initial+1);assert.equal(timers.pending.values().next().value.delay,2500);
 let release;const api=f.P.api;f.P.api=(route,body)=>route.startsWith('/api/state')?new Promise(resolve=>{f.calls.push({route,body});release=resolve;}):api(route,body);
 const active=f.engine.syncState();f.advance(2500);timers.fire();await turn();assert.equal(reads(),initial+2);assert.equal(timers.pending.size,0);
 assert.equal(f.engine.syncState(),active);release({state:{...f.state,messages:[{...f.state.messages[0],status:'sent'},{id:'answer',roleId:'alice',sender:'assistant',status:'sent'}]}});await active;await turn();assert.equal(timers.pending.size,0);f.engine.stop();
});

test('pending fast checks stop at 90 seconds without restarting for the same pending message',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.nodes.get('#view').dataset={route:'chat',chatRole:'alice'};f.P.setState({...f.state,messages:[{id:'long-wait',roleId:'alice',sender:'user',status:'pending'}]});
 f.engine.start();f.events[0].emit('open');await turn();let elapsed=0;
 while(timers.pending.size){const delay=timers.pending.values().next().value.delay;elapsed+=delay;f.advance(delay);timers.fire();await turn();assert.ok(elapsed<=90000);}
 assert.equal(elapsed,90000);const reads=f.calls.filter(call=>call.route?.startsWith('/api/state')).length;assert.equal(reads,36);f.engine.watchPending();assert.equal(timers.pending.size,0);f.engine.stop();
});

for(const leave of ['hidden','route','readonly','pause'])test('pending fast checks cancel immediately on '+leave,async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.nodes.get('#view').dataset={route:'chat',chatRole:'alice'};f.P.setState({...f.state,messages:[{id:'wait',roleId:'alice',sender:'user',status:'pending'}]});f.engine.start();await turn();assert.equal(timers.pending.size,1);
 if(leave==='hidden')f.document.hidden=true;else if(leave==='route')f.nodes.get('#view').dataset={route:'chat',chatRole:'bob'};else if(leave==='readonly')f.P.isReadOnly=()=>true;else f.engine.pause();
 f.engine.watchPending();assert.equal(timers.pending.size,0);f.engine.stop();
});

test('pending watchdog waits for 3 seconds of SSE silence before its next fast check',async()=>{
 const timers=reconnectTimers(),f=await fixture({},timers);f.nodes.get('#view').dataset={route:'chat',chatRole:'alice'};f.P.setState({...f.state,messages:[{id:'wait',roleId:'alice',sender:'user',status:'pending'}]});f.engine.start();f.events[0].emit('open');await turn();
 const reads=()=>f.calls.filter(call=>call.route?.startsWith('/api/state')).length,initial=reads();f.advance(2000);f.events[0].emit('heartbeat',{});f.advance(1000);timers.fire();await turn();assert.equal(reads(),initial);
 f.advance(2500);timers.fire();await turn();assert.equal(reads(),initial+1);f.engine.stop();
});

test('fresh foreground sync interrupts old network work and rejects its late result',async()=>{
 const f=await fixture(),api=f.P.api;let release;f.P.api=(route,body)=>route.startsWith('/api/state')?new Promise(resolve=>{release=resolve;}):api(route,body);
 f.engine.start();f.events[0].emit('open');await turn();let aborts=0,resumes=0;
 f.window.PipiNetwork={abortSync:()=>aborts++};f.window.PipiStateSync={client:{resume:async revision=>{resumes++;assert.equal(revision,f.state.revision);return {state:{...f.state,revision:5}};}}};
 const fresh=f.engine.syncState({fresh:true});await fresh;assert.equal(aborts,1);assert.equal(resumes,1);assert.equal(f.state.revision,5);release({state:{...f.state,revision:999}});await turn();assert.equal(f.state.revision,5);f.engine.stop();
});

function trackProviderUrl(f){
  const protocols=f.window.PipiModelProtocols;
  let url;
  f.window.PipiModelProtocols={...protocols,preview(options){
    const result=protocols.preview(options);
    url=result.url;
    return result;
  }};
  return ()=>url;
}
for(const [kind,source,options,expected] of [
  ['image',{template:'openrouter'},{model:'provider/picture',imageProtocol:'chat-image'},'/chat/completions'],
  ['tts',{template:'custom-http'},{model:'voice-model',protocol:'custom-http',voice:'demo',extraBody:{path:'voice/read'}},'/voice/read'],
  ['chat',{protocol:'gemini-native'},{model:'gemini-test-real',extraBody:{stream:false}},'/models/gemini-test-real:generateContent']
])test('地址计算匹配本机 HTTP，仓库不展示实际请求 '+kind,async t=>{
  const paths=[],server=require('node:http').createServer((req,res)=>{
    paths.push(req.url);req.resume();
    if(kind==='tts'){res.setHeader('Content-Type','audio/wav');return res.end(fs.readFileSync(path.join(__dirname,'../lib/engine/assets/model-test.wav')));}
    res.end(JSON.stringify(kind==='image'?{choices:[{message:{images:[{url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC'}]}}]}:
      {candidates:[{content:{parts:[{text:'好。'}]},finishReason:'STOP'}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const old=process.env.PIPI_PROVIDER_HOSTS,host='127.0.0.1:'+server.address().port,baseUrl='http://'+host+'/v1';
  process.env.PIPI_PROVIDER_HOSTS=host;
  t.after(()=>{server.closeAllConnections();server.close();if(old==null)delete process.env.PIPI_PROVIDER_HOSTS;else process.env.PIPI_PROVIDER_HOSTS=old;});
  const f=await fixture(),ai=f.config.ai;
  Object.assign(ai.sources[1],source,{baseUrl,kind});
  ai.models=[modelEntry('current',{kind,...options})];ai.assign[kind]='current';
  await f.engine.refreshConfig();
  const preview=trackProviderUrl(f),card=providerCardHarness(f,kind);
  const state=require('../lib/state.cjs').initial(),M=require('../lib/engine/models.cjs'),providers=require('../lib/providers.cjs');
  const draft=M.sanitize(M.migrate(state));draft.sources.push({...ai.sources[1],key:'fixture'});
  draft.models=ai.models;draft.assign[kind]='current';if(kind==='chat')draft.assign.chatSelections=['current'];
  M.save(state,draft);
  if(kind==='image')await providers.generateImage(state,'测试');
  else if(kind==='tts')await providers.speak(state,'测试');
  else{
    t.mock.method(require('../lib/engine/model-catalog.cjs'),'resolveCapacity',async()=>({value:8192,source:'metadata'}));
    await M.call(state,{messages:[{role:'user',content:'测试'}]});
  }
  assert.deepEqual(paths,['/v1'+expected]);
  assert.equal(preview(),'http://'+host+paths[0]);
  assert.doesNotMatch(card.html,/实际请求|provider-url-preview/);
});
test('编辑、新增、停用时地址检查仍按当前型号计算，目录前后端同用最长超时',async()=>{
  const f=await fixture(),ai=f.config.ai;
  ai.sources[1].protocol='gemini-native';
  ai.models=[modelEntry('first'),modelEntry('later'),modelEntry('voice',{kind:'tts',timeoutSeconds:600})];
  await f.engine.refreshConfig();
  let options;
  const api=f.P.api;
  f.P.api=(route,body,...rest)=>{if(route.endsWith('/list'))options=rest.at(-1);return api(route,body,...rest);};
  const preview=trackProviderUrl(f),card=providerCardHarness(f);
  await card.action({cardModelEdit:'later'});
  await card.editor.current.save(chatModelForm({model:'edited',extraBody:'{"stream":false}'}));
  assert.match(preview(),/edited:generateContent/);
  await card.action({cardModelEnabled:'later'});assert.match(preview(),/first:streamGenerateContent/);
  await card.fetch();assert.equal(options.timeoutSeconds,600);
  assert.equal(f.calls.find(c=>c.route.endsWith('/list')).body.timeoutSeconds,600);
  await card.addCandidate('gpt-4.1');assert.match(preview(),/gpt-4\.1:streamGenerateContent/);
  assert.ok(card.controls.get('[data-provider-preview]').hidden);
  card.input('baseUrl','https://another.invalid/v1');assert.equal(card.form.elements.key.placeholder,'请填入新地址的 API Key');
  card.input('baseUrl','https://saved.invalid/v1');assert.equal(card.form.elements.key.placeholder,'已保存，留空保留');
});
