// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),net=require('node:net'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),M=require('../lib/engine/models.cjs'),R=require('../lib/engine/registry.cjs'),One=require('../lib/engine/system-one.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),Memory=require('../lib/engine/modules/memory.cjs'),Moments=require('../lib/engine/modules/life-moments.cjs');
const persona='  月球夜班观测员\n保留原文和世界观  ';
function fixture(base='https://configured.invalid/v1'){
  const s=S.initial();s.settings.timezone='UTC';S.apply(s,'role.save',{name:'后台选择好友',prompt:persona,voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});
  for(const module of R.modules)if(module.settings.some(field=>field.key==='enabled'))R.apply(s,module.id,{enabled:false});
  R.apply(s,'memory',{enabled:true,autoExtract:false});s.settings.modules.memory.summaryModelId='old-memory';
  const ai=M.sanitize(s.settings.ai),models=['main','helper','old-compress','old-memory'].map(id=>({id,sourceId:'local',model:id,kind:'chat',capabilities:['text'],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{},voice:''}));
  models.push({id:'old-score',sourceId:'score',model:'jev-test',kind:'decision',protocol:'system-one',capabilities:[],maxContextTokens:0,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{},voice:''});
  M.save(s,{sources:[...ai.sources,...['chat','decision'].map(kind=>({kind,id:kind==='chat'?'local':'score',name:'本机合成模型',baseUrl:base,key:'NO_REAL_KEY',template:'compatible',builtin:false}))],models,assign:{...ai.assign,chat:'main',background:'helper',compress:'old-compress',decision:'old-score',chatSelections:['main'],chatFallbacks:[]}});
  return {s,r:s.roles[0]};
}
async function provider(t){
  const seen=[],server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks));seen.push({url:req.url,body});res.setHeader('Content-Type','application/json');
    if(req.url.endsWith('/systemone')){res.end(JSON.stringify({answers:{complete:{noul:0.93}}}));return;}
    const system=body.messages?.[0]?.content||'';let content='普通主聊天回复';
    if(system.includes('消息完整性分类器'))content=JSON.stringify({probability:0.93});
    else if(system.includes('长期记忆提炼器'))content=JSON.stringify({memories:[{content:'用户喜欢柚子茶',memoryType:'PREFERENCE',importance:0.8}],profileUpdates:[]});
    else if(system.includes('10个字段'))content=JSON.stringify(Object.fromEntries(require('../lib/engine/schedule-data.cjs').PROFILE_FIELDS.map(field=>[field,'月球观测站里的生活'])));
    else if(system.includes('角色日常生活策划助手'))content=JSON.stringify({mood:'平静',outfit:'观测制服',daySummary:'在观测站整理星图',slots:Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:'整理星图',scene:'观测站',phone:'free',restType:'none'}))});
    else if(system.includes('本次公开分享任务'))content=JSON.stringify({skip:false,text:'月色落在观测台边，今晚很安静。'});
    else if(system.includes('朋友圈正文要求'))content='月色落在观测台边，今晚很安静。';
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:5}}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const before=process.env.ALLOW_PRIVATE_PROVIDERS,connect=net.Socket.prototype.connect;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  net.Socket.prototype.connect=function(...args){let input=args[0];if(Array.isArray(input))input=input[0];if(input&&typeof input==='object'&&input.port!==undefined)assert.ok(['127.0.0.1','localhost','::1'].includes(input.host||'localhost'));return connect.apply(this,args);};
  t.after(async()=>{net.Socket.prototype.connect=connect;if(before===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=before;await new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});});
  return {seen,base:'http://127.0.0.1:'+server.address().port+'/v1'};
}
function directory(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-background-slot-'));t.after(()=>{require('../lib/engine/memory-store.cjs').close(dir);assert.equal(path.dirname(dir),os.tmpdir());assert.match(path.basename(dir),/^pipi-background-slot-/);fs.rmSync(dir,{recursive:true,force:true});});return dir;}
test('retired background data stays private and never overrides legacy compression or dedicated judgment',()=>{
  const {s}=fixture();assert.throws(()=>M.resolve(s,'background'),/模型用途无效/);assert.equal(M.resolve(s,'compress').id,'old-compress');assert.equal(M.resolve(s,'decision').id,'old-score');assert.equal(M.resolve(s,'decision',{modelId:'old-score'}).kind,'decision');
  assert.equal(s.settings.ai.assign.background,'helper');assert.equal(M.sanitize(s.settings.ai).assign.background,undefined);
  delete s.settings.ai.assign.background;M.migrate(s);assert.equal(s.settings.ai.assign.background,undefined);
  s.settings.ai.assign.compress='helper';M.migrate(s);assert.equal(s.settings.ai.assign.background,undefined);
  s.settings.ai.assign.compress='';assert.equal(M.resolve(s,'compress').id,'old-memory');
  M.saveAssignments(s,{compress:''});assert.equal(M.resolve(s,'compress').id,'main');
  assert.equal(s.settings.modules.memory.summaryModelId,undefined);
  assert.equal(s.settings.ai.assign.background,undefined);
  M.migrate(s);assert.equal(M.resolve(s,'compress').id,'main');assert.equal(s.settings.ai.assign.decision,'old-score');
});
test('old assignment writes are silently ignored and cannot configure a missing main model',()=>{
  const {s,r}=fixture();r.modelId='old-memory';
  for(const value of ['',null,'old-score'])M.saveAssignments(s,{background:value});
  assert.equal(s.settings.ai.assign.background,'helper');assert.equal(M.resolve(s,'chat',{role:r}).id,'main');assert.equal(M.resolve(s,'compress').id,'old-compress');assert.equal(M.resolve(s,'decision').id,'old-score');
  s.settings.ai.assign.chat='';assert.equal(M.hasReadyChatModel(s),false);assert.throws(()=>M.resolve(s,'chat'),{code:'PROVIDER_UNCONFIGURED'});assert.throws(()=>M.resolve(s,'background'),/模型用途无效/);
});
test('backup preserves true legacy selections and both new and projected v2.0 envelopes restore losslessly',()=>{
  const {s}=fixture(),backup={format:'pipi-phone',version:1,state:S.backupState(s)},before=JSON.stringify(backup);
  assert.equal(s.roles[0].personaRevision,undefined);assert.equal(backup.state.roles[0].personaRevision,0);
  assert.equal(backup.state.settings.ai.assign.background,undefined);assert.equal(backup.state.settings.ai.assign.compress,'old-compress');assert.equal(backup.state.settings.modules.memory.summaryModelId,'old-memory');assert.equal(backup.state.settings.ai.assign.decision,'old-score');
  const restored=S.validateBackup(backup,s);assert.equal(restored.settings.ai.assign.background,'helper');assert.equal(restored.settings.ai.assign.compress,'old-compress');assert.equal(restored.settings.modules.memory.summaryModelId,'old-memory');assert.equal(restored.settings.ai.assign.decision,'old-score');assert.deepEqual(S.backupState(restored),{...backup.state,engine:{...backup.state.engine,usageDaily:{},usageProcessed:[]}});assert.equal(JSON.stringify(backup),before);
  const projected=JSON.parse(JSON.stringify(backup));projected.state.settings.ai.assign.compress='helper';projected.state.settings.modules.memory.summaryModelId='helper';const original=S.validateBackup(projected,s);assert.equal(original.settings.ai.assign.background,'helper');assert.equal(original.settings.ai.assign.compress,'old-compress');assert.equal(original.settings.modules.memory.summaryModelId,'old-memory');
  const old=structuredClone(backup);delete old.state.pipiCompatibility.backgroundModel;const upgraded=S.validateBackup(old,S.initial());assert.equal(upgraded.settings.ai.assign.background,undefined);assert.equal(upgraded.settings.ai.assign.compress,'old-compress');
  const retired=structuredClone(backup);retired.state.pipiCompatibility.backgroundModel.id='old-score';assert.equal(M.resolve(S.validateBackup(retired,s),'compress').id,'old-compress');
});
test('real JSON calls keep compression and dedicated judgment separate; unassigned judgment makes no request',async t=>{
  const p=await provider(t),{s,r}=fixture(p.base),usage=[];
  assert.equal((await M.call(s,{purpose:'compress',role:r,messages:[{role:'user',content:'辅助任务'}],onUsage:item=>usage.push(item)})).modelId,'old-compress');
  assert.equal((await One.evaluateCompleteness(s,{text:'完整的问题',onUsage:item=>usage.push(item)})).complete,true);assert.deepEqual(p.seen.map(request=>request.body.model),['old-compress','jev-test']);assert.ok(p.seen.every(request=>request.body.tools===undefined));assert.deepEqual(usage.map(item=>item.modelId),['old-compress','old-score']);
  s.settings.ai.assign.decision='';assert.deepEqual(await One.evaluateCompleteness(s,{text:'完整的问题'}),{complete:true,probability:1,skipped:'unassigned'});assert.equal(p.seen.length,2);
  assert.equal((await One.evaluateCompleteness(s,{modelId:'old-score',text:'显式指定'})).complete,true);assert.equal(p.seen.length,3);
  t.mock.method(require('../lib/providers.cjs'),'request',async()=>({choices:[{message:{content:'不符合评分格式'}}]}));await assert.rejects(One.evaluateCompleteness(s,{modelId:'old-score',text:'原文'}),{code:'PROVIDER_RESPONSE'});
});
test('profile, schedule and public moments use chat; memory follows the same compression model',async t=>{
  const p=await provider(t),{s,r}=fixture(p.base),dataDir=directory(t),at=Date.now(),mutate=fn=>({state:s,value:fn(s)});
  Schedule.saveSettings(s,r.id,{enabled:true,autoGenerate:false,weatherEnabled:false,surpriseProbability:0});
  await Schedule.generateProfile(s,{roleId:r.id,mutate,now:()=>at});await Schedule.generateForRole(s,{roleId:r.id,mutate,now:()=>at,scope:'background-test'});
  S.message(s,r,'user','我喜欢柚子茶。');S.message(s,r,'assistant','我记住了。');await Memory.extractForRole({getState:()=>s,mutate,roleId:r.id,dataDir,manual:true,now:()=>at});
  assert.ok(Memory.listMergedCards(s,r.id,{dataDir}).some(card=>card.content==='用户喜欢柚子茶'));
  Moments.saveRoleSettings(s,r.id,{enabled:true,useChat:false,useMemory:false});
  const result=await Moments.runNow({getState:()=>s,mutate,roleId:r.id,dataDir,now:at,clock:()=>at,scheduleSnapshot:()=>({day:'fixed',version:'fixed',phone:'free',mood:'平静',currentSlot:{activity:'整理星图',restType:'none',startAt:at-1000,endAt:at+3600000}})});
  assert.equal(result.status,'published');assert.ok(p.seen.length>=4);assert.ok(p.seen.every(request=>['main','old-compress'].includes(request.body.model)&&request.body.stream===true));assert.equal(p.seen.find(request=>request.body.messages[0].content.includes('长期记忆提炼器')).body.model,'old-compress');
  const publicRequest=p.seen.find(request=>request.body.messages[0].content.includes('本次公开分享任务'));assert.equal(publicRequest.body.model,'main');assert.ok(publicRequest.body.messages[0].content.startsWith('# 角色设定\n'+persona+'\n'));assert.equal(publicRequest.body.messages.filter(message=>message.role==='system').length,1);
});
test('real manual Moments endpoint uses primary text chat and persists one isolated public post',async t=>{
  const p=await provider(t),{s,r}=fixture(p.base),dataDir=directory(t);
  const app=require('../server.cjs').createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[p.base],fcm:{credentialFile:''},updates:{updateDir:''},initialState:()=>s});await app.listen();
  try{
  const origin='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function request(route,body){const response=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,Connection:'close',...(body===undefined?{}:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':csrf})},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;assert.equal(response.status,200,JSON.stringify(value));return value;}
  await request('/api/setup',{password:'Background-local-only-2026!'});assert.equal((await request('/api/moments/generate',{roleId:r.id})).accepted,true);
  let visible;for(let i=0;i<300;i++){visible=await request('/api/state');if(visible.moments.length)break;await new Promise(resolve=>setTimeout(resolve,10));}
  assert.equal(visible.moments.length,1);assert.equal(visible.moments[0].content,'月色落在观测台边，今晚很安静。');assert.equal(visible.messages.length,0);assert.ok(p.seen.length);assert.ok(p.seen.every(request=>request.body.model==='main'&&request.body.stream===true&&request.body.tools===undefined));
  }finally{await app.close();}
});
