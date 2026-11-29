'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {createApp}=require('../scripts/sample-data.cjs'),Data=require('../lib/engine/schedule-data.cjs');

test('HTTP generation, manual save, backup import, life panel and service restart preserve persona schedules and timezone',async t=>{
  const prior=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const calls=[],rawSlots=Array.from({length:12},(_,i)=>({start:String(i*2).padStart(2,'0')+':00',end:i===11?'23:59':String(i*2+2).padStart(2,'0')+':00',activity:i===1?'同居后一起看电影':i===5?'白天睡觉':'浮空岛活动'+i,scene:i===1?'去你家':'浮空岛',restType:i===5?'night_sleep':'none',phone:i===5?'offline':'free'}));
  const provider=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);calls.push(body.messages);
    const value=body.messages[0].content.includes('10个字段')?Object.fromEntries(Data.PROFILE_FIELDS.map(k=>[k,k==='living'?'和用户同居':k==='routineWorkday'?'10点睡，15点起':'夜班浮空岛生活'])):{outfit:'线下见面的衣服',mood:'平静',daySummary:'夜班后一起看电影',slots:rawSlots};
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify(value)}}],usage:{prompt_tokens:10,completion_tokens:10}}));
  });
  await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));const modelBase='http://127.0.0.1:'+provider.address().port+'/v1';
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-persona-schedule-http-'));let app,base,cookie='',csrf='';
  async function start(){app=createApp({dataDir,host:'127.0.0.1',port:0,demoModel:true,providerUrlAllowlist:[modelBase]});await app.listen();base='http://127.0.0.1:'+app.server.address().port;}
  async function request(route,body){
    const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Cookie:cookie,...(body===undefined?{}:{Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const json=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(json.csrfToken)csrf=json.csrfToken;return {status:response.status,json};
  }
  async function ok(route,body){const result=await request(route,body);assert.equal(result.status,200,JSON.stringify(result.json));return result.json;}
  t.after(async()=>{await app?.close();provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));if(prior===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=prior;fs.rmSync(dataDir,{recursive:true,force:true});});
  await start();const setup=await ok('/api/setup',{password:'Persona-schedule-isolated-2026!',displayName:'作息隔离验收'}),roleId=setup.state.roles[0].id,endpoint='/api/engine/schedule';
  const action=(action,extra={})=>ok(endpoint,{roleId,action,...extra});
  assert.equal((await ok('/api/engine/life?roleId='+roleId)).schedule.settings.sleepProfile,'follow_persona');
  await ok('/api/action',{type:'role.save',payload:{id:roleId,prompt:'架空的浮空岛夜班角色，与用户同住，10点睡、15点醒。',schedulePrompt:'保留02:00一起看电影和白天睡眠'}});
  await ok('/api/engine/timezone',{timezone:'Pacific/Auckland'});
  const source={id:'persona-fixture',name:'本机作息夹具',baseUrl:modelBase,key:'NOT_A_REAL_KEY',builtin:false};
  await ok('/api/engine/models',{ai:{...setup.state.settings.ai,sources:[...setup.state.settings.ai.sources,source],models:[{id:'persona-model',sourceId:source.id,model:'persona-fixture',kind:'chat',capabilities:['text'],maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:2,extraBody:{}}],assign:{...setup.state.settings.ai.assign,chat:'persona-model',chatFallbacks:[],chatSelections:['persona-model']}}});
  await action('saveSettings',{settings:{sleepProfile:'follow_persona',weatherEnabled:false,autoGenerate:false,surpriseProbability:0,routineJitterMinutes:0,boundary:'05:30'}});
  const profile=await action('generateProfile');assert.equal(profile.view.profile.living,'和用户同居');
  const generated=await action('generate'),plan=generated.view.plan;
  assert.equal(calls.length,2);assert.match(calls[1][0].content,/作息规则：跟随人设/);assert.doesNotMatch(calls[1][0].content,/02:00[–-]06:00|纯线上异地恋爱边界/);assert.match(calls[1][1].content,/保留02:00一起看电影/);
  assert.equal(generated.view.settings.sleepProfile,'follow_persona');assert.equal(generated.view.timezone,'Pacific/Auckland');assert.equal(plan.boundary,'05:30');
  assert(plan.slots.some(slot=>slot.start==='02:00'&&slot.activity==='同居后一起看电影'&&slot.scene==='去你家'&&slot.restType==='none'));
  assert(plan.slots.some(slot=>slot.start==='10:00'&&slot.restType==='night_sleep'));assert.equal(plan.outfit,'线下见面的衣服');
  const backup=await ok('/api/backup');
  const manual=await action('save',{slots:rawSlots.map(slot=>slot.start==='02:00'?{...slot,activity:'手工同居电影安排'}:slot)});assert(manual.view.plan.slots.some(slot=>slot.activity==='手工同居电影安排'));
  await ok('/api/restore',{backup,confirm:true});const imported=await ok(endpoint+'?roleId='+roleId);assert.deepEqual(imported.view.plan,plan);assert.equal(imported.view.settings.sleepProfile,'follow_persona');
  const life=await ok('/api/engine/life?roleId='+roleId);assert(life.schedule.timeline.some(slot=>slot.activity==='同居后一起看电影'));assert.equal(life.schedule.timezone,'Pacific/Auckland');
  assert.equal((await request(endpoint,{roleId,action:'saveSettings',settings:{sleepProfile:'bad-profile'}})).status,400);
  await app.close();await start();cookie='';csrf='';await ok('/api/login',{password:'Persona-schedule-isolated-2026!'});
  const restarted=await ok(endpoint+'?roleId='+roleId);assert.deepEqual(restarted.view.plan,plan);assert.deepEqual(restarted.view.profile,profile.view.profile);assert.equal(restarted.view.settings.sleepProfile,'follow_persona');assert.equal(restarted.view.timezone,'Pacific/Auckland');assert.equal(calls.length,2);
});
