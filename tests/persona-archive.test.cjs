// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),M=require('../lib/engine/models.cjs'),P=require('../lib/engine/pipeline.cjs');
const Media=require('../lib/media-store.cjs'),Photo=require('../lib/engine/photo-core.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const wrap=s=>({format:'pipi-phone',version:1,state:S.backupState(s)});
const images='abcd'.split('').map(c=>'/api/media/'+c.repeat(64)+'.png');
function fixture(){
  const s=sampleState(),ai=M.sanitize(s.settings.ai);
  for(const kind of ['chat','tts'])ai.sources.push({id:kind==='chat'?'isolated':'voice',kind,name:'隔离渠道',baseUrl:'https://isolated.example/v1',key:'mock-only'});
  for(const id of ['main','private','speech'])ai.models.push({id,sourceId:id==='speech'?'voice':'isolated',kind:id==='speech'?'tts':'chat',model:id+'-demo',capabilities:id==='speech'?[]:['text']});
  Object.assign(ai.assign,{chat:'main',chatSelections:['main'],tts:'speech'});
  M.save(s,ai);
  S.apply(s,'worldbook.save',{name:'码头',scope:'roles',roleIds:[]});
  S.apply(s,'worldbook.save',{name:'独立手工关联',scope:'roles',roleIds:[s.roles[0].id]});
  S.apply(s,'rolePersona.save',{name:'阿宁',prompt:'第一版正文',voiceId:'alloy',voiceName:'阿洛',city:'杭州',greeting:'你来啦！',
    avatar:images[0],triViews:images.slice(1),appearancePrompt:'灰眼睛',modelId:'private',worldbookIds:[s.worldbooks[0].id]});
  return s;
}
function bind(s,r,p){
  S.apply(s,'rolePersona.bind',{id:p.id,changes:[{roleId:r.id,expectedPersonaId:r.rolePersonaId,selected:true}]});
}
test('建好友、绑定、同步共用真实字段，保留手写正文、个人开关、记忆与手动世界书',async t=>{
  t.mock.method(globalThis,'fetch',async()=>({ok:false}));
  const s=fixture(),item=s.rolePersonas[0],existing=s.roles[0];
  const original=existing.prompt;
  Object.assign(existing,{momentsAutoEnabled:true,outreachEnabled:true,proactive:true,voiceMode:'off'});
  S.apply(s,'memory.save',{roleId:existing.id,content:'珍贵记忆'});
  const {messages,memories}=structuredClone(s);
  bind(s,existing,item);
  S.apply(s,'role.save',{rolePersonaId:item.id});
  const created=s.roles.at(-1);
  assert.equal(created.name,item.name);
  for(const r of [existing,created]){
    assert.equal(r.region,item.city);
    for(const key of ['voiceId','modelId','avatar','appearancePrompt','city','greeting'])assert.equal(r[key],item[key],key);
    assert.deepEqual(Photo.selectReferences(r).references,images.slice(1));
    assert.ok(s.worldbooks[0].roleIds.includes(r.id));
    assert.equal(M.resolve(s,'chat',{role:r}).id,'private');
    assert.equal(M.resolve(s,'compress',{role:r}).id,'main');
    assert.match(P.system(s,r).content,/第一版正文/);
  }
  assert.equal(existing.voiceMode,'off');
  for(const flag of ['proactive','momentsAutoEnabled','outreachEnabled']){assert.equal(created[flag],flag!=='proactive');assert.equal(existing[flag],true);}
  const seen=[];
  t.mock.method(require('../lib/providers.cjs'),'request',async(c,route,{body})=>{seen.push(body.model);return {choices:[{message:{content:'你好'}}]};});
  assert.equal((await M.call(s,{role:existing,messages:[{role:'user',content:'测试'}]})).modelId,'private');
  assert.deepEqual(seen,['private-demo']);
  const snapshot=structuredClone(s.roles);
  assert.throws(()=>S.apply(s,'rolePersona.save',{id:item.id,prompt:'禁止写入',syncFriends:false}),{status:409,message:/刷新页面/});
  assert.deepEqual(s.roles,snapshot);
  assert.equal(item.prompt,'第一版正文');
  bind(s,s.roles[1],item);
  existing.remark='自定义备注';
  S.apply(s,'rolePersona.save',{id:item.id,prompt:'第三版正文',userIdentity:'私人设定',name:'阿宁改名',avatar:'',triViews:['',images[2],''],city:'武汉',greeting:'早安',modelId:'',worldbookIds:[]});
  const restored=S.validateBackup(wrap(s),s);
  assert.deepEqual(restored.rolePersonas,s.rolePersonas);
  assert.equal(existing.remark,'自定义备注');
  for(const r of restored.roles){
    assert.equal(S.rolePrompt(restored,r),'第三版正文');
    assert.match(P.system(restored,r).content,/私人设定/);
  }
  assert.equal(item.promptVersions,undefined);
  assert.equal(existing.prompt,original);
  for(const r of s.roles){
    assert.equal(r.name,'阿宁改名');
    assert.equal(S.rolePrompt(s,r),'第三版正文');
    assert.deepEqual(r.faceReferences,[images[2]]);assert.deepEqual(r.bodyReferences,[]);
    assert.equal(r.avatar,'');assert.equal(r.greeting,'早安');assert.equal(r.city,'武汉');assert.equal(r.region,'武汉');
    assert.equal(M.resolve(s,'chat',{role:r}).id,'main');
  }
  assert.deepEqual(s.worldbooks[0].roleIds,[]);assert.deepEqual(s.worldbooks[1].roleIds,[existing.id]);
  assert.deepEqual(s.messages,messages);assert.deepEqual(s.memories,memories);
  for(const flag of ['proactive','momentsAutoEnabled','outreachEnabled'])assert.equal(existing[flag],true);
});
test('已有日程地区也补齐名片，空白地区保留手填值并可恢复',()=>{
  for(const action of ['role.save','rolePersona.bind']){
    const s=fixture(),r=s.roles[0],item=s.rolePersonas[0];
    Object.assign(r,{city:item.city,region:'旧地区'});
    if(action==='role.save')S.apply(s,action,{id:r.id,rolePersonaId:item.id});
    else bind(s,r,item);
    assert.equal(r.region,'杭州');
    S.apply(s,'role.save',{id:r.id,region:'手填地区'});
    S.apply(s,'rolePersona.save',{id:item.id,city:'  ',syncFriends:true});
    assert.equal(r.region,'手填地区');
    assert.equal(S.validateBackup(wrap(s),s).roles[0].region,'手填地区');
  }
});
test('两种换绑入口只替换人设添加的关联，保留手动关联的世界书',()=>{
  for(const action of ['role.save','rolePersona.bind']){
    const s=fixture(),r=s.roles[0];
    bind(s,r,s.rolePersonas[0]);
    S.apply(s,'rolePersona.save',{name:'另一位',prompt:'新的设定'});
    const next=s.rolePersonas.at(-1);
    if(action==='role.save')S.apply(s,action,{id:r.id,rolePersonaId:next.id});
    else bind(s,r,next);
    assert.equal(r.name,next.name);
    assert.deepEqual(s.worldbooks[0].roleIds,[]);
    assert.deepEqual(s.worldbooks[1].roleIds,[r.id]);
  }
});
test('备份、共享媒体、好友删除与无效字段校验，移除模型和世界书同时清理引用',()=>{
  const s=fixture(),p=s.rolePersonas[0],[first,second]=s.roles;
  const refs=()=>[...Media.backupReferences(s)].sort();
  const expected=images.map(url=>url.split('/').at(-1));
  assert.deepEqual(refs(),expected);
  for(const change of [{modelId:'speech'},{modelId:'missing'},{worldbookIds:['gone']},{triViews:['x','','']},{triViews:[]},{avatar:'https://invalid.example/a.png'},{syncFriends:1}]){
    const before=structuredClone(s);
    assert.throws(()=>S.apply(s,'rolePersona.save',{...change,id:p.id}));
    assert.deepEqual(s,before);
  }
  bind(s,first,p);bind(s,second,p);
  const restored=S.validateBackup(wrap(s),s);
  assert.deepEqual(restored.rolePersonas,[p]);
  assert.deepEqual(restored.roles[0].faceReferences,first.faceReferences);
  const fresh=S.publicState(S.validateBackup(wrap(s),S.initial()));
  assert.equal(fresh.settings.ai.sources.find(source=>source.id==='isolated').keySet,false);
  assert.equal(fresh.roles[0].modelId,'private');
  assert.equal(fresh.roles[0].personaModel,true);
  M.saveCard(s,{source:{id:'isolated'},kind:'chat',expectedExisting:true,assign:{},updates:[['private',null]]});
  assert.equal(p.modelId,'');assert.equal(first.modelId,'');assert.equal(M.resolve(s,'chat',{role:first}).id,'main');
  S.apply(s,'worldbook.delete',{id:s.worldbooks[0].id});assert.deepEqual(p.worldbookIds,[]);
  S.apply(s,'rolePersona.save',{id:p.id,prompt:'新模板'});
  assert.deepEqual(refs(),expected);
  S.apply(s,'role.delete',{id:second.id});
  S.apply(s,'rolePersona.delete',{id:p.id});assert.deepEqual(refs(),expected);
  assert.equal(first.rolePersonaId,'');assert.equal(S.rolePrompt(s,first),first.prompt);
  S.apply(s,'role.save',{id:first.id,avatar:'',faceReferences:[],bodyReferences:[]});assert.deepEqual(refs(),[]);
});
test('旧人设只改正文，保留老好友独立资料与已退役的 modelId',()=>{
  const s=fixture(),r=s.roles[0];
  S.apply(s,'role.save',{id:r.id,modelId:'private',avatar:images[0],city:'西安',voiceId:'test'});
  S.apply(s,'rolePersona.save',{name:'纯文字',prompt:'旧版正文'});
  const p=s.rolePersonas.at(-1),old=structuredClone(r);
  bind(s,r,p);
  assert.deepEqual(r,{...old,name:p.name,rolePersonaId:p.id,personaRevision:1});
  assert.equal(M.resolve(s,'chat',{role:r}).id,'main');
  assert.deepEqual(S.validateBackup(wrap(s),s).rolePersonas.at(-1),p);
});

test('旧三槽按位置迁移，空位不串组，六张图独立同步、解除绑定后保留',()=>{
  const s=fixture(),p=s.rolePersonas[0],r=s.roles[0];
  delete p.faceReferences;delete p.bodyReferences;
  p.triViews=['',images[1],images[2]];
  const backup=wrap(s);
  backup.state.rolePersonas[0]=structuredClone(p);
  const restored=S.validateBackup(backup,S.initial()).rolePersonas[0];
  for(const item of [restored,S.publicState(s).rolePersonas[0]]){
    assert.deepEqual(item.faceReferences,[images[1]]);
    assert.deepEqual(item.bodyReferences,[images[2]]);
  }
  bind(s,r,p);
  assert.deepEqual(r.faceReferences,[images[1]]);assert.deepEqual(r.bodyReferences,[images[2]]);
  const refs=[...'abcdef'].map(c=>'/api/media/'+c.repeat(64)+'.png');
  S.apply(s,'rolePersona.save',{id:p.id,faceReferences:refs.slice(0,3),bodyReferences:refs.slice(3),syncFriends:true});
  assert.equal('triViews' in p,false);
  assert.deepEqual(r.faceReferences,refs.slice(0,3));assert.deepEqual(r.bodyReferences,refs.slice(3));
  assert.notEqual(r.faceReferences,p.faceReferences);
  for(const key of ['faceReferences','bodyReferences']){
    assert.throws(()=>S.apply(s,'rolePersona.save',{id:p.id,[key]:refs}));
    assert.throws(()=>S.apply(s,'rolePersona.save',{id:p.id,[key]:['https://invalid.example/x.png']}));
  }
  S.apply(s,'rolePersona.save',{id:p.id,faceReferences:['',refs[2],refs[1]],syncFriends:true});
  assert.deepEqual(r.faceReferences,[refs[2],refs[1]]);
  assert.deepEqual(r.bodyReferences,refs.slice(3));
  S.apply(s,'rolePersona.bind',{id:p.id,changes:[{roleId:r.id,expectedPersonaId:p.id,selected:false}]});
  S.apply(s,'rolePersona.save',{id:p.id,faceReferences:[],bodyReferences:[],syncFriends:true});
  assert.deepEqual(r.faceReferences,[refs[2],refs[1]]);assert.deepEqual(r.bodyReferences,refs.slice(3));
});

test('单组新卡同步后不会沿用好友先前的另一组图片',()=>{
  const s=fixture(),r=s.roles[0];
  r.faceReferences=images.slice(0,2);
  S.apply(s,'rolePersona.save',{name:'只有体态',prompt:'示例',bodyReferences:[' ',images[2]]});
  bind(s,r,s.rolePersonas.at(-1));
  assert.deepEqual(r.faceReferences,[]);assert.deepEqual(r.bodyReferences,[images[2]]);
});

test('好友配置按绑定 ID 打开人设，档案隐藏旧身份且保存其他字段时保留它',async()=>{
  const fs=require('node:fs'),vm=require('node:vm');
  const s=fixture(),item=s.rolePersonas[0],r=s.roles[0];
  S.apply(s,'rolePersona.save',{id:item.id,userIdentity:'旧版已保存的身份'});
  bind(s,r,item);r.name='曾用名';r.remark='私下备注';
  const data=require('../lib/engine/life-panel.cjs').view(s,r.id),ui={data,draft:{}};
  assert.equal(data.role.rolePersonaName,item.name);
  const edit={},voice={},field={},buttons=['name','save'].map(rpAction=>({dataset:{rpAction}}));
  let route,submit,editPayload;
  const root={querySelector:key=>key==='[data-edit-persona]'?edit:key==='[data-basic-voice-toggle]'?voice:null};
  const sheet={classList:{add(){}},querySelector:()=>field};
  const view={querySelector:()=>null,querySelectorAll:key=>key==='[data-rp-action]'?buttons:[]};
  const document={querySelector:key=>key==='#view'?view:key==='#overlay > .page-editor'?sheet:null};
  const window={Pipi:{icons:{},getState:()=>({...s,voiceAvailability:data.voiceAvailability}),esc:String,
    showView:(...args)=>{route=args;},refresh(){},toast(){},
    openModal:(title,html,done)=>{assert.equal(title,'修改名字');assert.match(html,/maxlength="80"/);submit=done;},
    act:async(type,payload)=>{editPayload=payload;S.apply(s,type,payload);return {state:s};}}};
  for(const script of ['life-basic','personas'])vm.runInNewContext(fs.readFileSync(require.resolve('../public/'+script+'.js'),'utf8'),{window,document});
  const basic=window.PipiLifeBasic;
  assert.match(basic.render(ui,data.role),/当前人设卡：阿宁 ›/);
  basic.bind(root,ui,data.role);edit.onclick();
  assert.deepEqual(route,['role-persona-detail',item.id]);
  const editor=window.PipiPersonas;
  const archive=editor.render(...route);
  assert.match(archive,/核心人设[\s\S]+关联世界书/);
  assert.doesNotMatch(archive,/我的身份|旧版已保存的身份|data-rp-action="identity"/);
  editor.bind(...route);buttons[0].onclick();
  await submit({elements:{value:{value:'改名后的阿宁'}}});
  buttons[1].onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(editPayload.name,'改名后的阿宁');
  assert.equal('userIdentity' in editPayload,false);assert.equal('userIdentity' in editPayload.expectedFields,false);
  assert.equal(S.userIdentity(s,r),'旧版已保存的身份');assert.equal(r.remark,'私下备注');
});

test('好友专属聊天模型排除错误分类和非对话型号',()=>{
  const s=fixture(),ai=s.settings.ai;
  const model=ai.models.find(m=>m.id==='main');
  for(const patch of [{model:'gpt-image-1'},{sourceId:'voice'},{model:'whisper-1'}]){
    const old=structuredClone(model);Object.assign(model,patch);
    assert.throws(()=>S.apply(s,'rolePersona.save',{name:'测试',prompt:'正文',modelId:model.id}),/对话分组/);
    assert.equal(M.personaModelId(ai,'chat',{personaModel:true,rolePersonaId:'friend',modelId:model.id}),'');
    Object.assign(model,old);
  }
});
