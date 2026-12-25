// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const assert=require('node:assert/strict'),test=require('node:test');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createApp}=require('../server.cjs'),S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),{PROFILE_FIELDS}=require('../lib/engine/schedule-data.cjs');
async function waitFor(check,label){
  const end=Date.now()+25000;
  while(Date.now()<end){if(check())return;await new Promise(r=>setTimeout(r,25));}
  throw Error(label);
}
test('真实 HTTP：四位好友可同时回复，其余好友依次补位，后台档案等待聊天全部交付',async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const pending={foreground:[],background:[]},profile=JSON.stringify(Object.fromEntries(PROFILE_FIELDS.map(key=>[key,'合成生活资料'])));
  const model=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw),channel=body.messages?.[0]?.content?.includes('10个字段')?'background':'foreground';
    assert.equal(body.model,'foreground');assert.equal(body.stream,channel==='background');assert.equal(body.stream_options,undefined);
    if(!Object.hasOwn(pending,channel)){res.writeHead(400);res.end();return;}
    pending[channel].push(()=>{
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:channel==='background'?profile:'到车站了。'}}]}));
    });
  });
  await new Promise(r=>model.listen(0,'127.0.0.1',r));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-http-pools-')),modelUrl='http://127.0.0.1:'+model.address().port+'/v1';
  const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,providerUrlAllowlist:[modelUrl],initialState:()=>{
    const s=S.initial();R.ensure(s);
    for(const m of R.list())if(m.settings.some(f=>f.key==='enabled'))R.apply(s,m.id,{enabled:false});
    for(let i=0;i<12;i++){S.apply(s,'role.save',{name:'池测试'+i});const role=s.roles.find(r=>r.name==='池测试'+i);R.get('schedule').saveSettings(s,role.id,{autoGenerate:false,weatherEnabled:false});}
    const ai=s.settings.ai;
    ai.sources.push({id:'qa',name:'隔离测试',baseUrl:modelUrl,key:'synthetic',builtin:false});
    for(const id of ['foreground','background'])ai.models.push({id,sourceId:'qa',model:id,kind:'chat',capabilities:['text'],maxContextTokens:32000,timeoutSeconds:45});
    ai.assign.chat='foreground';ai.assign.background='background';return s;
  }});
  const profiles=[];
  t.after(async()=>{
    model.closeAllConnections();await app.close();await Promise.allSettled(profiles);await new Promise(r=>model.close(r));
    fs.rmSync(dir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;
  });
  await app.listen();const base='http://127.0.0.1:'+app.server.address().port;
  let cookie='',csrf='';
  async function post(route,body){
    const res=await fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Cookie:cookie,'X-CSRF-Token':csrf},body:JSON.stringify(body)});
    const result=await res.json();if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];if(result.csrfToken)csrf=result.csrfToken;
    assert.equal(res.status,200,JSON.stringify(result).slice(0,300));return result;
  }
  const {state}=await post('/api/setup',{password:'SyntheticPoolsOnly-2026!'}),roles=state.roles.map(r=>r.id);
  for(const roleId of roles.slice(0,3)){
    const task=post('/api/engine/schedule',{roleId,action:'generateProfile'});task.catch(()=>{});profiles.push(task);
  }
  await waitFor(()=>pending.background.length===2,'后台未同时收到两份生活档案');
  await Promise.all(roles.slice(3).map(roleId=>post('/api/chat',{roleId,text:'到哪了？',requestId:'slot-'+roleId})));
  await waitFor(()=>pending.foreground.length>=4,'四位好友未能在后台占满时同时回复');
  assert.equal(pending.foreground.length,4);assert.equal(pending.background.length,2);
  pending.foreground[0]();await waitFor(()=>pending.foreground.length>=5,'交付第一条后仍未轮到第五位好友');
  assert.equal(pending.foreground.length,5);
  assert.equal(pending.background.length,2);
  pending.background[0]();await profiles[0];
  assert.equal(pending.background.length,2,'前台聊天忙碌时，空出的后台名额应暂缓派发');
  for(let index=1;index<5;index++){
    pending.foreground[index]();
    await waitFor(()=>pending.foreground.length===index+5,'下一位好友未能补位');
  }
  for(const reply of pending.foreground.slice(5,8))reply();
  await waitFor(()=>app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='assistant'").get().n===8,'前八条回复没有完整落库');
  assert.equal(pending.background.length,2,'只剩最后一位好友回复时，后台仍应排队');
  pending.foreground[8]();
  await waitFor(()=>pending.background.length===3,'前台聊天全部结束后第三份后台档案未自动恢复');
  for(const finish of pending.background.slice(1))finish();
  const completed=await Promise.all(profiles);assert.ok(completed.every(result=>result.view.profile.identity==='合成生活资料'));
  await waitFor(()=>app.db.prepare("SELECT count(*) AS n FROM messages WHERE sender='assistant'").get().n===9,'九条回复没有完整落库');
});
