// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs');
const Media=require('../lib/media-store.cjs'),AI=require('../lib/providers.cjs');
const {readState,writeState}=require('./fixtures/stored-state.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const wav=fs.readFileSync(path.join(__dirname,'../lib/engine/assets/model-test.wav'));
const png=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png'));
const expired={kind:'image',at:Date.UTC(2025,3,20)};

async function phone(t){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-a1-'));
  const app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false});
  t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});
  await app.listen();
  const base='http://127.0.0.1:'+app.server.address().port;
  let cookie='',csrf='';
  async function request(route,body){
    const post=body!==undefined,binary=Buffer.isBuffer(body);
    const headers={Cookie:cookie};
    if(post)Object.assign(headers,{Origin:base,'X-CSRF-Token':csrf,'Content-Type':binary?'application/x-tar':'application/json'});
    const response=await fetch(base+route,{method:post?'POST':'GET',headers,body:binary?body:JSON.stringify(body)});
    if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    const value=route.startsWith('/api/backup/download')&&response.ok?Buffer.from(await response.arrayBuffer()):await response.json();
    if(value.csrfToken)csrf=value.csrfToken;
    return {status:response.status,value};
  }
  async function api(route,body,expected=200){
    const send=()=>request(route,body);
    const {status,value}=route.startsWith('/api/restore')?await restoreWhenIdle(send):await send();
    assert.equal(status,expected,route+' '+(value.error||status));
    return value;
  }
  async function backup(format,includeMedia=true){
    if(format==='JSON')return api('/api/backup',{includeModelKeys:false});
    const {token}=await api('/api/backup/prepare',{includeKeys:false,includeMedia});
    return api('/api/backup/download?token='+token);
  }
  const restore=(file,status)=>Buffer.isBuffer(file)?api('/api/restore/tar',file,status):api('/api/restore',{backup:file,confirm:true},status);
  await api('/api/setup',{password:'Isolated-A1-test-only!',displayName:'隔离测试'});
  const state=readState(app.db);
  S.apply(state,'role.save',{name:'测试好友',outreachEnabled:false,momentsAutoEnabled:false});
  writeState(app.db,state);
  return {api,backup,restore,dataDir,roleId:state.roles[0].id,read:()=>readState(app.db),write:s=>writeState(app.db,s)};
}

function legacyText(source){
  const state=source.read(),thumb=Media.saveImage(source.dataDir,png);
  const message=S.message(state,state.roles[0],'assistant','老照片的说明','text',{meta:{expired,thumb,caption:'花园'}});
  source.write(state);
  return message;
}

test('只允许过期图文保留有效朗读，不放宽图片消息、引用快照或音频格式校验',()=>{
  const state=S.initial();
  S.apply(state,'role.save',{name:'旧好友'});
  const audio='/api/media/'+'c'.repeat(64)+'.wav';
  const row=S.message(state,state.roles[0],'assistant','旧文字','text');
  const validate=()=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(state)},S.initial());
  row.meta={expired,audio:'这不是音频'};
  assert.throws(validate,{status:400,code:'VALIDATION'});
  row.meta={quote:{type:'text',sender:'assistant',content:'旧文字',expired,audio}};
  assert.throws(validate,/已过期媒体不能保留原文件/);
  Object.assign(row,{type:'image',content:'',meta:{expired,audio}});
  assert.throws(validate,/已过期媒体不能保留原文件/);
});

for(const format of ['JSON','TAR']){
  test(format+' 历史图文朗读前后均可恢复到另一台设备，保留缩略图和可播放的朗读',async t=>{
    const source=await phone(t),target=await phone(t),message=legacyText(source);
    const speak=t.mock.method(AI,'speak',async(_state,_text,{dataDir})=>Media.saveAudio(dataDir,wav));
    await target.restore(await source.backup(format));
    assert.deepEqual(target.read().messages.find(m=>m.id===message.id),message);
    await source.api('/api/voice/speak',{messageId:message.id});
    const spoken=source.read().messages.find(m=>m.id===message.id);
    assert.deepEqual(spoken.meta.expired,expired);
    assert.ok(Media.isAudioMediaUrl(spoken.meta.audio));
    await target.restore(await source.backup(format));
    assert.deepEqual(target.read().messages.find(m=>m.id===message.id),spoken);
    assert.deepEqual(Media.resolveAudioBytes(target.dataDir,spoken.meta.audio).buffer,wav);
    assert.deepEqual(Media.resolveImageBytes(target.dataDir,spoken.meta.thumb).buffer,png);
    await target.api('/api/voice/speak',{messageId:message.id});
    assert.equal(speak.mock.callCount(),1);
  });

  test(format+' 旧图文的朗读文件缺失仍保留过期标记、引用和缩略图，可再次备份恢复',async t=>{
    const source=await phone(t),target=await phone(t),message=legacyText(source);
    const state=source.read(),role=state.roles[0];
    const missing='/api/media/'+'a'.repeat(64)+'.wav';
    state.messages[0].meta.audio=missing;
    const reply=S.message(state,role,'user','记得这张照片','text',{meta:{quote:S.quote(state,role.id,message.id)}});
    const entry={senderName:role.name,type:'text',content:message.content,meta:{...message.meta,audio:missing}};
    S.message(state,role,'user','合并转发','forward',{meta:{entries:[entry]}});
    source.write(state);
    await target.restore(await source.backup(format));
    await target.restore(await target.backup(format));
    const [restored,quoted,forward]=target.read().messages;
    assert.deepEqual(restored,message);
    assert.deepEqual(quoted,{...reply,meta:{...reply.meta,quote:{...reply.meta.quote,quoteSource:S.copyTag(message.id)}}});
    assert.deepEqual(forward.meta.entries[0].meta,message.meta);
  });

  test(format+' 日程城市 80、81、100 字保存后原样恢复，101 字保存和旧档恢复均拒绝',async t=>{
    const source=await phone(t),target=await phone(t);
    const save=(city,status)=>source.api('/api/engine/schedule',{roleId:source.roleId,action:'saveSettings',settings:{city}},status);
    for(const length of [80,81,100]){
      const city='城'.repeat(length-1)+'尾';
      await save(city,200);
      assert.equal(source.read().roles[0].city,city);
      await target.restore(await source.backup(format));
      assert.equal(target.read().roles[0].city,city);
    }
    const previous=target.read().roles[0],tooLong=previous.city+'多';
    await save(tooLong,400);
    assert.equal(source.read().roles[0].city,previous.city);
    const invalid=source.read();
    invalid.roles[0].city=tooLong;
    source.write(invalid);
    assert.match((await target.restore(await source.backup(format),400)).error,/100 字/);
    assert.deepEqual(target.read().roles[0],previous);
  });

  test(format+' 过期图文夹带原图、模型图或过期语音夹带音频均拒绝，保留目标历史',async t=>{
    const source=await phone(t),target=await phone(t),message=legacyText(source),previous=legacyText(target);
    const image=message.meta.thumb,audio=Media.saveAudio(source.dataDir,wav);
    for(const meta of [{expired,image,audio},{expired,modelImage:image,audio},{expired:{kind:'voice',at:expired.at},audio}]){
      const state=source.read();
      state.messages.find(m=>m.id===message.id).meta=meta;
      source.write(state);
      const error=await target.restore(await source.backup(format),400);
      assert.match(error.error,/已过期媒体不能保留原文件/);
      assert.deepEqual(target.read().messages,[previous]);
    }
  });
}

test('纯文字 TAR 在空设备不留下无效朗读或缩略图引用，仍能原样恢复文字和过期时间',async t=>{
  const source=await phone(t),target=await phone(t),message=legacyText(source);
  const state=source.read();
  state.messages[0].meta.audio=Media.saveAudio(source.dataDir,wav);
  source.write(state);
  await target.restore(await source.backup('TAR',false));
  const [restored]=target.read().messages;
  assert.equal(restored.content,message.content);
  assert.deepEqual(restored.meta,{expired,caption:message.meta.caption});
});
