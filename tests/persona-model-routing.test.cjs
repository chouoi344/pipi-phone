// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {setTimeout:delay}=require('node:timers/promises');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),M=require('../lib/engine/models.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),Data=require('../lib/engine/schedule-data.cjs');
const {readState}=require('./fixtures/stored-state.cjs');

async function fixture(t){
  const root=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(root,'persona-routing-'));
  const original=process.env.ALLOW_PRIVATE_PROVIDERS,servers=[],requests=[];
  let app,failPlan=false;
  t.after(async()=>{
    try{await app?.close();}
    finally{
      for(const server of servers){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
      if(original===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=original;
      assert.equal(path.dirname(dir),root);assert.match(path.basename(dir),/^persona-routing-\w{6}$/);
      await fs.rm(dir,{recursive:true,maxRetries:3});
      await assert.rejects(fs.access(dir),{code:'ENOENT'});console.log('Removed',dir);
    }
  });
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const localFetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',(url,options)=>new URL(url.url||url).hostname==='127.0.0.1'?localFetch(url,options):Promise.resolve({ok:false}));
  const sources=[];
  for(const id of ['global','personal']){
    const server=http.createServer(async(req,res)=>{
      let raw='';for await(const chunk of req)raw+=chunk;
      const {model,messages}=JSON.parse(raw),system=messages[0].content;
      requests.push({id,model,raw});
      const profile=Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,'模拟生活资料']));
      const plan={outfit:'夹克',mood:'平静',daySummary:'日常',slots:Array.from({length:12},(_,i)=>({
        start:String(2*i).padStart(2,'0')+':00',end:i===11?'23:59':String(2*i+2).padStart(2,'0')+':00',activity:'阅读'+i
      }))};
      const content=system.includes('10个字段')?JSON.stringify(profile):system.includes('日常生活策划助手')?
        (failPlan?'invalid':JSON.stringify(plan)):system.includes('生活动态判断助手')?'{}':'收到你的消息了。';
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content}}],usage:{prompt_tokens:10,completion_tokens:10}}));
    });
    servers.push(server);
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    sources.push({id,name:id,baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'local-test-only',kinds:['chat']});
  }
  app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:S.initial,mediaTimers:false,
    resetPassword:false,fcm:{credentialFile:''},updates:{updateDir:''},providerUrlAllowlist:sources.map(s=>s.baseUrl)});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  let cookie='',csrf='';
  async function api(url,body,status=200){
    const response=await fetch(origin+url,{method:body?'POST':'GET',headers:{Cookie:cookie,Origin:origin,
      'Content-Type':'application/json','X-CSRF-Token':csrf},body:body&&JSON.stringify(body)});
    const result=await response.json();
    assert.equal(response.status,status,url+' '+(result.error||''));
    if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];
    if(result.csrfToken)csrf=result.csrfToken;
    return result;
  }
  const {state}=await api('/api/setup',{displayName:'本机测试',password:'Fixture-only-test-2026!'});
  const ai=state.settings.ai;
  ai.sources.push(...sources);
  ai.models=sources.map(({id})=>({id,sourceId:id,model:id+'-chat',kind:'chat',capabilities:['text'],maxContextTokens:128000}));
  Object.assign(ai.assign,{chat:'global',chatSelections:['global'],chatFallbacks:[]});
  await api('/api/engine/models',{ai});
  const action=(type,payload,status)=>api('/api/action',{type,payload},status);
  const {createdId:id}=await action('rolePersona.save',{name:'小许',prompt:'喜欢看书',modelId:'personal'});
  const {createdId:roleId}=await action('role.save',{rolePersonaId:id,momentsAutoEnabled:false,outreachEnabled:false});
  const schedule=(action,extra={},status)=>api('/api/engine/schedule',{roleId,action,...extra},status);
  await schedule('saveSettings',{settings:{autoGenerate:false,weatherEnabled:false,chatChangeEnabled:false,surpriseProbability:0}});
  const read=()=>readState(app.db);
  async function chat(requestId){
    const {messageId}=await api('/api/chat',{roleId,text:'晚上好呀',requestId});
    const deadline=Date.now()+10000;
    while(Date.now()<deadline){
      const messages=read().messages,index=messages.findIndex(m=>m.id===messageId);
      assert.ok(index>=0);assert.notEqual(messages[index].status,'error',messages[index].error);
      if(messages.slice(index+1).some(m=>m.roleId===roleId&&m.sender==='assistant'&&m.content.includes('收到你的消息')))return;
      await delay(40);
    }
    assert.fail('未收到模拟渠道回复');
  }
  return {id,roleId,read,requests,api,action,chat,schedule,write:state=>require('./fixtures/stored-state.cjs').writeState(app.db,state),failPlan:()=>{failPlan=true;}};
}

test('P1 日程生成和调整只把我的事项交给全局渠道，私聊仍用专属渠道',async t=>{
  const {roleId,read,requests,api,chat,schedule,failPlan}=await fixture(t);
  const secret='事项仅供日程使用-3914';
  await schedule('saveUserEvent',{event:{content:secret}});
  await schedule('generate');
  const s=read(),friend=S.role(s,roleId);
  assert.equal(friend.momentsAutoEnabled,false);assert.equal(friend.outreachEnabled,false);
  await Schedule.applyScheduleChange({getState:()=>s,mutate:fn=>fn(s),roleId,reason:'模拟日程变化'});
  const withEvent=requests.filter(r=>r.raw.includes(secret));
  assert.deepEqual(withEvent.map(r=>r.id),['global','global']);
  assert.ok(requests.every(r=>r.id==='global'));
  await chat('private-chat-ok');
  assert.ok(requests.some(r=>r.id==='personal'&&r.raw.includes('晚上好呀')));
  const ai=(await api('/api/state')).settings.ai;
  ai.models.push({...ai.models.find(m=>m.id==='personal'),id:'same-source',model:'another-chat'});
  ai.assign.chatFallbacks=['personal','same-source'];
  await api('/api/engine/models',{ai});
  failPlan();await schedule('generate',{},502);
  assert.ok(!requests.some(r=>r.id==='personal'&&r.raw.includes(secret)));
});

test('P1 全量保存删专属模型后清理好友和人设，私聊和普通编辑兼容历史死引用',async t=>{
  const {id,roleId,read,requests,api,action,chat}=await fixture(t);
  const ai=(await api('/api/state')).settings.ai;
  const original=ai.models.find(m=>m.id==='personal');
  ai.models=ai.models.filter(m=>m.id!=='personal');
  const {state}=await api('/api/engine/models',{ai});
  for(const s of [state,read()]){
    assert.equal(S.role(s,roleId).modelId,'');assert.equal(S.role(s,roleId).personaModel,undefined);
    assert.equal(s.rolePersonas.find(p=>p.id===id).modelId,'');
  }
  await chat('fallback-after-remove');
  assert.ok(requests.some(r=>r.id==='global'&&r.raw.includes('晚上好呀')));
  assert.ok(!requests.some(r=>r.id==='personal'));
  await action('rolePersona.save',{id,name:'普通编辑',syncFriends:true});
  await action('rolePersona.save',{id,modelId:'new-invalid'},400);
  for(const invalid of ['missing','wrong-kind']){
    const s=read(),friend=S.role(s,roleId),item=s.rolePersonas.find(p=>p.id===id);
    if(invalid==='wrong-kind')s.settings.ai.models.push({...ai.models[0],id:'old',sourceId:'pipi-voice',model:'old-chat',
      enabled:true,kind:'tts'});
    friend.personaModel=true;friend.modelId=item.modelId='old';
    const shown=S.role(S.publicState(s),roleId);
    assert.equal(shown.modelId,'');assert.equal(shown.personaModel,undefined);
    assert.equal(friend.modelId,'old');
    assert.equal(M.resolve(s,'chat',{role:friend}).id,'global');
    assert.equal((await M.resolveChat(s,'chat',{role:friend,primaryOnly:true})).id,'global');
    assert.equal((await M.call(s,{role:friend,messages:[{role:'user',content:'旧引用'}]})).modelId,'global');
    S.apply(s,'rolePersona.save',{id,name:'兼容编辑',...(invalid==='missing'?{}:{modelId:'old'}),syncFriends:true});
    assert.equal(item.modelId,'');assert.equal(friend.modelId,'');assert.equal(friend.personaModel,undefined);
  }
  {
    const config=structuredClone(ai);
    config.models.push({...original});
    await api('/api/engine/models',{ai:config});
    await action('rolePersona.save',{id,modelId:'personal',syncFriends:true});
    assert.equal(S.role(read(),roleId).personaModel,true);
    Object.assign(config.models.at(-1),{kind:'tts',capabilities:[]});
    // A direct category change on a chat source is rejected before editing any references.
    await api('/api/engine/models',{ai:config},400);
    assert.equal(S.role(read(),roleId).modelId,'personal');
    config.models.at(-1).sourceId='pipi-voice';
    await api('/api/engine/models',{ai:config});
    const saved=read();
    assert.equal(S.role(saved,roleId).modelId,'');assert.equal(S.role(saved,roleId).personaModel,undefined);
    assert.equal(saved.rolePersonas.find(p=>p.id===id).modelId,'');
  }
});

test('仓库停用专属模型时私聊暂用全局，改人设不丢绑定，重新启用后自动恢复',async t=>{
  const {roleId,id,read,requests,api,action,chat}=await fixture(t);
  async function toggle(enabled){
    const model=read().settings.ai.models.find(m=>m.id==='personal');
    await api('/api/engine/models/card',{source:{id:'personal'},kind:'chat',expectedExisting:true,
      updates:[['personal',{...model,enabled}]],expectedModels:[['personal',model]]});
    const saved=read(),view=await api('/api/state');
    assert.equal(saved.rolePersonas.find(p=>p.id===id).modelId,'personal');
    assert.equal(S.role(saved,roleId).modelId,'personal');
    assert.equal(S.role(saved,roleId).personaModel,true);
    assert.equal(view.rolePersonas.find(p=>p.id===id).modelId,'personal');
    assert.equal(S.role(view,roleId).modelId,enabled?'personal':'');
  }
  await toggle(false);
  await action('rolePersona.save',{id,name:'小许改名',syncFriends:true});
  await chat('personal-paused');
  await toggle(true);
  await chat('personal-resumed');
  assert.deepEqual(requests.filter(r=>r.raw.includes('晚上好呀')).map(r=>r.id),['global','personal']);
});

test('无全局主模型时允许好友专属，停用后只认原 requestId，不借备用接收新消息',async t=>{
  const {roleId,read,requests,api,chat,write}=await fixture(t);
  await api('/api/engine/models/assign',{assign:{chat:'',chatFallbacks:['global']}});
  await chat('accepted-with-personal');
  const ai=(await api('/api/state')).settings.ai;
  ai.models.find(m=>m.id==='personal').enabled=false;
  await api('/api/engine/models',{ai});
  const count=read().messages.length,calls=requests.length;
  const body={roleId,text:'晚上好呀',requestId:'accepted-with-personal'};
  await api('/api/chat',body);
  const refusal=await api('/api/chat',{...body,requestId:'new-without-primary'},422);
  assert.equal(refusal.code,'PROVIDER_UNCONFIGURED');
  assert.equal(read().messages.length,count);
  const snapshot=read(),failed=S.message(snapshot,S.role(snapshot,roleId),'user','待重试','text',{status:'error',error:'隔离测试'});
  write(snapshot);
  const retry=await api('/api/chat/retry',{messageId:failed.id},422);
  assert.equal(retry.code,'PROVIDER_UNCONFIGURED');
  assert.equal(read().messages.find(m=>m.id===failed.id).status,'error');
  assert.equal(requests.length,calls);
  assert.equal(S.role(read(),roleId).modelId,'personal');
  ai.models.find(m=>m.id==='personal').enabled=true;
  await api('/api/engine/models',{ai});
  await chat('recovered-with-personal');
  assert.deepEqual(requests.slice(calls).map(r=>r.id),['personal']);
});
