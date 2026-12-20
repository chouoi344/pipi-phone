/* SPDX-License-Identifier: AGPL-3.0-only */
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../public',name),'utf8');
const clone=value=>JSON.parse(JSON.stringify(value));
function lifeFixture(){
  const view={role:{id:'r',name:'小甲',avatar:'/api/media/'+ 'a'.repeat(32)+'.png',cover:'',voiceId:'voice-a',voiceMode:'global',imageMode:'global',momentsPhotoMode:'global'},voiceAvailability:{friendEnabled:true},imageAvailability:{friendEnabled:true},schedule:{settings:{enabled:true,weatherEnabled:false,sleepProfile:'day_normal'},city:'北京',profile:{identity:'原档案'}},interaction:{settings:{enabled:true,mode:'schedule',minIdleMinutes:60}},moments:{settings:{enabled:true,dailyMax:2,useChat:true,useMemory:false}}};
  const calls=[],confirmations=[],P={setState(){},refresh(){},toast:message=>calls.push({toast:message}),confirmDialog:(title,description,callback,label,options)=>confirmations.push({title,description,callback,label,options}),api:async(url,payload)=>{calls.push({url,payload});return handler(url,payload);}};
  let handler=()=>clone(view);
  const scope={window:{Pipi:P,addEventListener(){}},document:{querySelector:()=>null},sessionStorage:{getItem:()=>null,get length(){return 0;}},Object,Map,Set};
  const source=read('life-ui.js').replace('window.PipiLife={','window.PipiLife={__session:session,__baseline:configurationValues,__load:load,__save:saveAll,__perform:perform,');
  vm.runInNewContext(source,scope);
  const api=scope.window.PipiLife,ui=api.__session('r');ui.data=clone(view);ui.baseline=api.__baseline(ui.data);
  return {api,ui,view,calls,confirmations,reply:fn=>handler=fn,dirty:()=>api.hasUnsavedDraft('r')};
}
test('基础配置中拍一拍与语音、天气分别按原作用域保存',async()=>{
  for(const sections of [{basic:{voiceMode:'off'}},{schedule:{weatherEnabled:true}},
    {basic:{voiceMode:'off',patText:'肩膀'},schedule:{weatherEnabled:true}}]){
    const f=lifeFixture();
    for(const [scope,fields] of Object.entries(sections)){
      for(const [key,value] of Object.entries(fields))f.ui.draft[scope+'.'+key]=value;
    }
    assert.equal(f.dirty(),true);
    f.reply(()=>({view:clone(f.view),state:{revision:1}}));
    await f.api.__save('r');
    assert.deepEqual(clone(f.calls[0].payload.sections),sections);
    assert.equal(f.dirty(),false);
  }
});
test('life workbench: opening, browsing and reverting real field edits do not leave false dirty state',()=>{
  const f=lifeFixture();assert.equal(f.dirty(),false);assert.equal(f.api.hasUnsavedDraft('other'),false);
  f.ui.category='photo';f.ui.open.add('profile');f.ui.scroll=500;assert.equal(f.dirty(),false);
  for(const [key,original,edited]of [['basic.name','小甲','新名字'],['schedule.weatherEnabled',false,true],['schedule.enabled',true,false],['schedule.sleepProfile','day_normal','night_owl'],['profile.identity','原档案','新档案'],['interaction.mode','schedule','custom'],['interaction.minIdleMinutes',60,70],['moments.dailyMax',2,3],['moments.useMemory',false,true],['comment.post','','评论']]){
    f.ui.draft={[key]:edited};assert.equal(f.dirty(),true,key+' edited');
    f.ui.draft[key]=original;assert.equal(f.dirty(),false,key+' reverted');
  }
});
test('life workbench: images, inherited toggles and pending image reading are tracked',()=>{
  const f=lifeFixture();
  for(const [key,original,edited]of [['basic.avatar',f.view.role.avatar,'/api/media/'+'b'.repeat(32)+'.png'],['basic.cover','','/api/media/'+'c'.repeat(32)+'.png']]){
    f.ui.draft={[key]:edited};assert.equal(f.dirty(),true,key);f.ui.draft[key]=original;assert.equal(f.dirty(),false,key+' restored');
  }
  for(const key of ['voiceMode','imageMode','momentsPhotoMode']){
    f.ui.draft={['basic.'+key]:'off'};assert.equal(f.dirty(),true,key+' off');f.ui.draft['basic.'+key]='on';assert.equal(f.dirty(),false,key+' back on');
  }
  f.ui.draft={};f.ui.readingImages.add('avatar');assert.equal(f.dirty(),true);f.ui.readingImages.clear();assert.equal(f.dirty(),false);
});
test('life workbench: a clean background reload rebases saved values without reviving reverted fields',async()=>{
  const f=lifeFixture();f.ui.draft['basic.name']='小甲';
  f.reply(()=>({...clone(f.view),role:{...f.view.role,name:'另一窗口的新名字'}}));
  await f.api.__load('r');assert.equal(f.dirty(),false);assert.deepEqual(Object.keys(f.ui.draft),[]);
  f.ui.draft['basic.name']='本页编辑';await f.api.__load('r');assert.equal(f.dirty(),true);
  f.ui.draft['basic.name']='另一窗口的新名字';assert.equal(f.dirty(),false);
});
test('life workbench: save sends actual changes, preserves newer edits and updates the baseline only after success',async()=>{
  const f=lifeFixture();let release;
  f.ui.draft={'basic.name':'提交名字','schedule.weatherEnabled':false,'basic.imageMode':'on'};
  f.reply((_url,payload)=>new Promise(resolve=>{release=()=>resolve({view:{...clone(f.view),role:{...f.view.role,name:payload.sections.basic.name}},state:{revision:1}});}));
  const saving=f.api.__save('r');assert.equal(f.ui.saving,true);assert.deepEqual(clone(f.calls[0].payload.sections),{basic:{name:'提交名字'}});
  f.ui.draft['basic.name']='提交后又编辑';release();await saving;
  assert.equal(f.ui.saving,false);assert.equal(f.dirty(),true);assert.equal(f.ui.draft['basic.name'],'提交后又编辑');
  f.ui.draft['basic.name']='提交名字';assert.equal(f.dirty(),false);
  f.ui.draft['basic.name']='失败草稿';f.reply(()=>Promise.reject(new Error('离线')));
  await assert.rejects(f.api.__save('r'),/离线/);assert.equal(f.ui.saving,false);assert.equal(f.dirty(),true);
});
test('life workbench: save excludes persona fields even if an old draft contains empty values',async()=>{
  const f=lifeFixture();
  f.ui.draft={'basic.rolePersonaId':'','basic.prompt':null,'basic.voiceId':'','basic.voice':null,
    'basic.region':'','schedule.city':'','basic.appearancePrompt':'','basic.faceReferences':[],'basic.bodyReferences':[]};
  assert.equal(f.dirty(),false);
  Object.assign(f.ui.draft,{'basic.voiceMode':'off','basic.imageMode':'off','schedule.weatherEnabled':true});
  f.reply(()=>({view:clone(f.view),state:{revision:1}}));
  await f.api.__save('r');
  assert.deepEqual(clone(f.calls[0].payload),{roleId:'r',action:'saveConfiguration',
    sections:{basic:{voiceMode:'off',imageMode:'off'},schedule:{weatherEnabled:true}}});
  assert.equal(f.dirty(),false);
});
test('life workbench: profile generation is a neutral confirmation and restoring existing data remains destructive',async()=>{
  const f=lifeFixture();await f.api.__perform('r','generateProfile',{dataset:{}});await f.api.__perform('r','restoreProfileBackup',{dataset:{index:'0'}});
  assert.equal(f.confirmations[0].options.destructive,false);assert.equal(f.confirmations[0].label,'生成');
  assert.equal(f.confirmations[1].options.destructive,true);assert.equal(f.confirmations[1].label,'恢复');assert.equal(f.calls.length,0,'opening/canceling a confirmation does not invoke a model');
});
function modelFixture(){
  const config={ai:{sources:[{id:'s',name:'服务商',baseUrl:'https://example.test/v1',keySet:true}],models:[{id:'m',sourceId:'s',kind:'chat',model:'one',enabled:true,capabilities:['text'],maxContextTokens:1000},{id:'n',sourceId:'s',kind:'chat',model:'two',enabled:true,capabilities:['text'],maxContextTokens:2000}],assign:{chat:'m',chatFallbacks:['m','n']}}};
  const form={},root={innerHTML:'',closest:()=>form,querySelectorAll(selector){
    if(selector==='[data-fallback-choice]')return [...this.innerHTML.matchAll(/data-fallback-choice="([^"]+)"([^>]*)>/g)].map(match=>({dataset:{fallbackChoice:match[1]},checked:match[2].includes('checked')}));
    if(selector==='[data-fallback-move]')return [...this.innerHTML.matchAll(/data-fallback-move="(\d+)" data-direction="(-?1)"/g)].map(match=>({dataset:{fallbackMove:match[1],direction:match[2]}}));
    return [];
  }};
  let choices=[],moves=[];
  const query=root.querySelectorAll.bind(root);root.querySelectorAll=selector=>{const result=query(selector);if(selector==='[data-fallback-choice]')choices=result;else if(selector==='[data-fallback-move]')moves=result;return result;};
  const P={icons:{back:'',more:'',chevron:''},esc:String,openModal(){},getState:()=>({settings:config}),refresh(){},toast(){}};
  const scope={window:{Pipi:P,PipiEngine:{},PipiChatReadiness:require('../public/chat-readiness.js')},document:{querySelector:selector=>selector==='#model-fallback-choices'?root:{classList:{add(){}}}},sessionStorage:{removeItem(){}},crypto:{randomUUID:()=> 'new'}};
  vm.runInNewContext(read('model-settings.js').replace('  window.PipiModels=','  window.__drafts={draftFor,chooseFallbacks,setConfig:value=>{config=value;}};window.PipiModels='),scope);
  scope.window.__drafts.setConfig(config);
  return {api:scope.window.PipiModels,helpers:scope.window.__drafts,config,form,get choices(){return choices;},get moves(){return moves;},dirty:()=>scope.window.PipiModels.hasUnsavedDraft()};
}
test('models: querying/expanding is clean; source/key edits, new cards and reverts are classified by actual values',()=>{
  const f=modelFixture(),d=f.helpers.draftFor(f.config.ai.sources[0]);assert.equal(f.dirty(),false);
  Object.assign(d,{query:'find',catalog:[],status:'已读取',advanced:true});d.pages.available=2;assert.equal(f.dirty(),false);
  for(const [key,original,edited]of [['name','服务商','新名称'],['baseUrl','https://example.test/v1','https://other.test/v1'],['key','','PRIVATE_TEST_KEY'],['clearKey',false,true]]){
    d.fields={[key]:edited};assert.equal(f.dirty(),true,key);d.fields[key]=original;assert.equal(f.dirty(),false,key+' restored');
  }
  d.fields={};d.needsKey=true;assert.equal(f.dirty(),true);d.needsKey=false;
  const blank=f.helpers.draftFor({id:'blank',name:'',baseUrl:''});assert.equal(f.dirty(),false);blank.fields.name='新服务商';assert.equal(f.dirty(),true);blank.fields.name='';assert.equal(f.dirty(),false);
  f.helpers.draftFor({id:'preset',name:'选中的服务商',baseUrl:'https://example.test'});assert.equal(f.dirty(),true);f.api.reset();assert.equal(f.dirty(),false);
});
test('models: the repository keeps only connection drafts, never secrets or unsaved models in session storage',()=>{
  const f=modelFixture(),d=f.helpers.draftFor(f.config.ai.sources[0]);
  d.fields.key='PRIVATE_TEST_KEY';
  const saved=f.api.captureDrafts();
  assert.doesNotMatch(JSON.stringify(saved),/PRIVATE_TEST_KEY|expectedModels|updates/);
  assert.equal(saved[0].needsKey,true);
  f.api.reset();f.api.restoreDrafts(saved);
  assert.equal(f.dirty(),true);
  f.config.ai.assign.chat='n';
  assert.equal(Object.hasOwn(f.helpers.draftFor(f.config.ai.sources[0]),'assign'),false);
  assert.equal(f.config.ai.assign.chat,'n');
});
test('fallback model sheet: its own form tracks reordered/removed selections and becomes clean on the original order',()=>{
  const f=modelFixture();f.helpers.chooseFallbacks();assert.equal(f.form.hasUnsavedDraft(),false);
  f.moves.find(button=>button.dataset.fallbackMove==='0'&&button.dataset.direction==='1').onclick();assert.equal(f.form.hasUnsavedDraft(),true);
  f.moves.find(button=>button.dataset.fallbackMove==='0'&&button.dataset.direction==='1').onclick();assert.equal(f.form.hasUnsavedDraft(),false);
  const first=f.choices.find(input=>input.dataset.fallbackChoice==='m');first.checked=false;first.onchange();assert.equal(f.form.hasUnsavedDraft(),true);
  const restore=f.choices.find(input=>input.dataset.fallbackChoice==='m');restore.checked=true;restore.onchange();assert.equal(f.form.hasUnsavedDraft(),true,'same selection in another order remains an edit');
  f.moves.find(button=>button.dataset.fallbackMove==='0'&&button.dataset.direction==='1').onclick();assert.equal(f.form.hasUnsavedDraft(),false);
});
test('stage1 icon sources preserve action attributes while using existing vector icons and semantic usage classes',()=>{
  for(const name of ['usage-ui.js','personas.js','model-settings.js','features.js','stickers.js','engine-ui.js']){
    const source=read(name);
    // The multiplication sign between measured dimensions is text, not an icon.
    const dimensions={'usage-ui.js':'${r.imageWidth} × ${r.imageHeight} 像素','model-settings.js':'${result.width} × ${result.height} 像素'};
    const icons=dimensions[name]?source.replace(dimensions[name],''):source;
    assert.deepEqual(icons.match(/[×‹›]|···/g)||[],name==='personas.js'?['×']:[],name);
    if(name==='personas.js')assert.match(source,/<div class="rp-city-search">\s*<input [^>]*>\s*<button type="button" aria-label="清空搜索" hidden>×<\/button>/);
  }
  assert.match(read('usage-ui.js'),/class="usage-bar-primary"/);assert.match(read('usage-ui.js'),/class="usage-bar-secondary"/);assert.doesNotMatch(read('usage-ui.js'),/fill="#(?:07c160|aadfc0)"/);
});

test('v2.1 life workbench: failed save is visible as both the inline error and existing toast',async()=>{const f=lifeFixture();f.ui.draft['basic.name']='编辑过';f.reply(()=>Promise.reject(Error('示例两侧都需要填写')));const button={dataset:{},disabled:false};await f.api.__perform('r','saveAll',button);assert.equal(f.ui.error,'示例两侧都需要填写');assert.ok(f.calls.some(call=>call.toast==='示例两侧都需要填写'));assert.equal(button.disabled,false);});
