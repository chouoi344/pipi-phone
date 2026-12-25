// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {createApp}=require('../server.cjs');
const S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs');
const Memory=require('../lib/engine/memory-store.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs');
const Media=require('../lib/media-store.cjs');
const {readState,writeState}=require('./fixtures/stored-state.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const [a,b,body]=['a','b','c'].map(x=>'/api/media/'+x.repeat(64)+'.png');
function seed(){
  const s=S.initial();
  for(const mod of Registry.list())if(mod.settings.some(f=>f.key==='enabled'))Registry.apply(s,mod.id,{enabled:false});
  for(const name of ['阿岚','小乔']){
    S.apply(s,'role.save',{name,remark:name,prompt:name+'原来的手写内容',outreachEnabled:false,momentsAutoEnabled:false});
    const r=s.roles.at(-1);
    S.message(s,r,'user',name+'，你在吗？');
    S.message(s,r,'assistant',name+'在这里。');
    S.apply(s,'memory.save',{roleId:r.id,content:name+'的手动记忆'});
  }
  S.apply(s,'rolePersona.save',{name:'共同的名字',prompt:'共享的正文'});
  return s;
}
const bind=(s,r,card)=>S.apply(s,'rolePersona.bind',{id:card.id,changes:[{roleId:r.id,selected:true,expectedPersonaId:r.rolePersonaId}]});
test('两种换卡入口都按新卡完整取值，旧图、音色、地区不再串到新卡',()=>{
  for(const entry of ['role.save','rolePersona.bind']){
    const s=seed(),r=s.roles[0],blank=s.rolePersonas[0];
    const {messages,memories}=structuredClone(s);
    S.apply(s,'rolePersona.save',{name:'旧卡',prompt:'旧正文',avatar:a,faceReferences:[a,b],bodyReferences:[body],appearancePrompt:'酒窝',voiceId:'甲',voiceSourceId:'服务A',city:'杭州'});
    const old=s.rolePersonas.at(-1);
    bind(s,r,old);
    for(const patch of [{faceReferences:{action:'primary',url:b}},{voiceId:'乙'},{city:'北京'},{avatar:b},{appearancePrompt:'错误'}]){
      assert.throws(()=>S.apply(s,'role.save',{id:r.id,...patch}),{code:'PERSONA_MANAGED'});
    }
    S.apply(s,'role.save',{id:r.id,voiceMode:'off',imageMode:'off',remark:'我的备注'});
    S.apply(s,'rolePersona.save',{id:old.id,prompt:'新正文'});
    assert.deepEqual(r.faceReferences,[a,b]);assert.equal(r.voiceId,'甲');
    if(entry==='role.save')S.apply(s,entry,{id:r.id,rolePersonaId:blank.id});else bind(s,r,blank);
    assert.deepEqual(r.faceReferences,[]);assert.deepEqual(r.bodyReferences,[]);
    for(const key of ['voiceId','voiceSourceId','avatar','appearancePrompt','modelId','city','region'])assert.equal(r[key],'',key);
    assert.equal(r.voiceMode,'off');assert.equal(r.imageMode,'off');assert.equal(r.remark,'我的备注');
    assert.equal(S.rolePrompt(s,r),blank.prompt);assert.deepEqual(old.faceReferences,[a,b]);
    assert.deepEqual(s.messages,messages);assert.deepEqual(s.memories,memories);
    S.apply(s,'rolePersona.save',{id:blank.id,faceReferences:[b],voiceId:'新音色'});
    assert.deepEqual(r.faceReferences,[b]);assert.equal(r.voiceId,'新音色');
    S.apply(s,'rolePersona.save',{id:blank.id,faceReferences:[],voiceId:''});
    assert.deepEqual(r.faceReferences,[]);assert.equal(r.voiceId,'');
  }
});

test('旧库共用同卡自动拆分。独立编号稳定、满仓可恢复、修改互不影响、原图仍被正确卡引用',()=>{
  const old=S.backupState(seed());
  const card=old.rolePersonas[0];
  Object.assign(card,{faceReferences:[a],bodyReferences:[body],voiceId:'正确音色'});
  for(const r of old.roles)Object.assign(r,{rolePersonaId:card.id,faceReferences:[b],voiceId:'旧音色',city:'旧城'});
  for(let i=1;i<100;i++)old.rolePersonas.push({...card,id:'extra'+i});
  const current=S.defaults(structuredClone(old)),payload={format:'pipi-phone',version:1,state:old};
  const imported=S.validateBackup(structuredClone(payload),S.initial(),{restore:true});
  const ids=current.roles.map(r=>r.rolePersonaId);
  assert.equal(ids[0],card.id);assert.notEqual(ids[1],ids[0]);
  assert.deepEqual(ids,imported.roles.map(r=>r.rolePersonaId));
  const again=S.validateBackup({...payload,state:S.backupState(imported)},S.initial(),{restore:true});
  for(const s of [current,imported,again]){
    S.defaults(s);S.defaults(s);
    assert.equal(s.rolePersonas.length,101);assert.equal(s.personaMigration.overflow,1);
    assert.deepEqual(s.roles.map(r=>r.id),old.roles.map(r=>r.id));
    assert.deepEqual(s.roles.map(r=>r.rolePersonaId),ids);
    assert.equal(s.roles[0].retiredPersonaFields.voiceId,'旧音色');
    assert.deepEqual(s.roles[0].retiredPersonaFields.faceReferences,[b]);
    assert.equal(S.publicState(s).roles[0].retiredPersonaFields,undefined);
    for(const r of s.roles){assert.deepEqual(r.faceReferences,[a]);assert.equal(r.voiceId,'正确音色');assert.equal(r.city,'');}
    S.apply(s,'rolePersona.save',{id:ids[1],prompt:'只改第二位',faceReferences:[b]});
    assert.equal(S.rolePrompt(s,s.roles[0]),card.prompt);assert.equal(S.rolePrompt(s,s.roles[1]),'只改第二位');
    assert.deepEqual(s.roles[0].faceReferences,[a]);assert.deepEqual(s.roles[1].faceReferences,[b]);
  }
});

test('旧迁移已存 300 张卡、200 位好友共用一张仍可完整恢复，不放开手动新建上限',()=>{
  const raw=S.backupState(seed()),card=raw.rolePersonas[0];
  for(let i=1;i<300;i++)raw.rolePersonas.push({...card,id:'prior-'+i});
  raw.personaMigration={overflow:200};
  for(let i=2;i<200;i++)raw.roles.push({...raw.roles[0],id:'extra-'+i,wechatId:'prior_'+i});
  for(const r of raw.roles)r.rolePersonaId=card.id;
  const restore=state=>S.validateBackup({format:'pipi-phone',version:1,state},S.initial(),{restore:true});
  const once=restore(raw),twice=restore(S.backupState(once));
  assert.equal(twice.rolePersonas.length,499);
  assert.equal(new Set(twice.roles.map(r=>r.rolePersonaId)).size,200);
  assert.deepEqual(twice.roles.map(r=>r.id),raw.roles.map(r=>r.id));
  assert.deepEqual(twice.messages,raw.messages);
  assert.deepEqual(twice.memories,raw.memories);
  assert.throws(()=>S.apply(twice,'rolePersona.save',{name:'超额',prompt:'超额'}),{code:'LIMIT'});
  delete raw.personaMigration;
  assert.throws(()=>restore(raw),{code:'LIMIT'});
});

test('实际 SQLite 旧档、两次重开和完整恢复保留双方的聊天、长期记忆、画像和来源，继续发送不串好友',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-single-card-')),password=randomUUID();
  let app,base,cookie,csrf;
  t.after(async()=>{await app?.close();Memory.close(dir);assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));await fs.rm(dir,{recursive:true,force:true,maxRetries:4});});
  async function request(route,body){
    const call=async()=>{
      const response=await fetch(base+route,{method:body?'POST':'GET',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':csrf},body:body?JSON.stringify(body):undefined});
      if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
      return {status:response.status,value:await response.json()};
    };
    const {status,value}=route==='/api/restore'?await restoreWhenIdle(call):await call();
    assert.equal(status,200,route+' '+(value.error||''));if(value.csrfToken)csrf=value.csrfToken;return value;
  }
  async function start(first=false){
    if(app)await app.close();
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:seed,mediaTimers:false,providerUrlAllowlist:[]});
    base='http://127.0.0.1:'+(await app.listen()).port;cookie=csrf='';
    if(first)await request('/api/setup',{displayName:'本地验收',password});else await request('/api/login',{password});
  }
  await start(true);
  const old=readState(app.db),card=old.rolePersonas[0];
  const png='iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC';
  const image=Media.saveImage(dir,'data:image/png;base64,'+png);
  card.faceReferences=[image];
  for(const r of old.roles){
    Schedule.saveProfile(old,r.id,{identity:r.remark+'的生活档案'});
    Schedule.saveUserEvent(old,r.id,{content:r.remark+'的面试',date:'2026-11-18',time:'10:00',followUpHours:3},Date.parse('2026-11-17T08:00:00Z'));
    (old.engine.data.actions.roleMedia??=[]).push({id:randomUUID(),roleId:r.id,image,prompt:r.remark+'的相册',createdAt:Date.now()});
    Memory.upsertCard(dir,old,r.id,{content:r.remark+'的长期记忆',locked:true,sourceMessageIds:old.messages.filter(m=>m.roleId===r.id).map(m=>m.id)});
    Memory.saveProfile(dir,old,r.id,{preferences:{饮食:[r.remark+'的偏好']}});
  }
  for(const r of old.roles)r.rolePersonaId=card.id;
  writeState(app.db,old);
  const memory=Memory.exportBackup(dir,old);
  assert.ok(memory.cards.length>=2);assert.equal(memory.profiles.length,2);
  for(const r of old.roles){
    const row=memory.cards.find(c=>c.role_id===r.id&&c.content===r.remark+'的长期记忆');
    assert.deepEqual(JSON.parse(row.source_json).map(item=>item.id),old.messages.filter(m=>m.roleId===r.id).map(m=>m.id));
  }
  const check=()=>{
    const live=readState(app.db);
    assert.deepEqual(live.roles.map(r=>r.id),old.roles.map(r=>r.id));
    assert.deepEqual(live.messages.slice(0,old.messages.length),old.messages);
    assert.deepEqual(live.memories,old.memories);
    assert.deepEqual(live.engine.data.schedule.profiles,old.engine.data.schedule.profiles);
    assert.deepEqual(live.engine.data.schedule.userEvents,old.engine.data.schedule.userEvents);
    assert.deepEqual(live.engine.data.actions.roleMedia,old.engine.data.actions.roleMedia);
    assert.deepEqual(Memory.exportBackup(dir,live),memory);
    assert.equal(app.db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  };
  await start();check();
  const migrated=await request('/api/state');
  const ids=migrated.roles.map(r=>r.rolePersonaId);
  assert.notEqual(ids[0],ids[1]);
  assert.equal(migrated.rolePersonas.length,2);
  await request('/api/action',{type:'rolePersona.save',payload:{id:ids[1],prompt:'第二位的新设定'}});
  await start();check();
  const exported=await request('/api/backup');
  assert.deepEqual(exported.state.rolePersonas.map(c=>c.faceReferences),[[image],[image]]);
  assert.deepEqual(Object.keys(exported.media),[image.split('/').at(-1)]);
  assert.deepEqual(exported.state.roles.map(r=>r.rolePersonaId),ids);
  assert.equal(exported.state.rolePersonas.find(c=>c.id===ids[0]).prompt,card.prompt);
  assert.equal(exported.state.rolePersonas.find(c=>c.id===ids[1]).prompt,'第二位的新设定');
  await request('/api/restore',{backup:exported,confirm:true});
  await start();check();
  const after=await request('/api/state');
  assert.deepEqual(after.roles.map(r=>r.rolePersonaId),ids);
  assert.equal(after.rolePersonas.length,2);
  await request('/api/action',{type:'message.pat',payload:{roleId:old.roles[1].id,requestId:randomUUID()}});
  check();const messages=readState(app.db).messages;
  assert.equal(messages.length,old.messages.length+1);assert.equal(messages.at(-1).roleId,old.roles[1].id);
  const {createdId}=await request('/api/action',{type:'rolePersona.save',payload:{name:'新卡',prompt:'独立人设'}});
  const race=await Promise.all(after.roles.map(async r=>{
    const body={type:'rolePersona.bind',payload:{id:createdId,changes:[{roleId:r.id,selected:true,expectedPersonaId:r.rolePersonaId}]}};
    const res=await fetch(base+'/api/action',{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':csrf},body:JSON.stringify(body)});
    return {status:res.status,value:await res.json()};
  }));
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  assert.equal(race.find(r=>r.status===409).value.code,'PERSONA_IN_USE');
  await start();check();
  const result=await request('/api/state');
  assert.deepEqual(result.roles.map(r=>r.rolePersonaId),ids.map((id,i)=>race[i].status===200?createdId:id));
  assert.deepEqual(readState(app.db).messages,messages);
});
