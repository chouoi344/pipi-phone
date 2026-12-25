// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),{createApp}=require('../server.cjs');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check,label){const end=Date.now()+20000;while(Date.now()<end){const result=await check();if(result)return result;await sleep(10);}throw Error(label);}
test('私聊覆盖模型的流式参数，错标 SSE 断开不落半句，重试完整回复才入库且重启不重复工具',async t=>{
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';let app;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-e3-stream-chat-')),sockets=new Set(),attempts=[];
  let mode='broken',release,roleId;
  const upstream=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));attempts.push({mode,stream:body.stream,streamOptions:body.stream_options});assert.equal(body.stream,false);assert.equal(body.stream_options,undefined);assert.equal(req.headers.accept,undefined);res.writeHead(200,{'Content-Type':'application/json'});
    if(mode==='broken'){
      res.write('data: '+JSON.stringify({choices:[{delta:{content:'未完成的纸飞机',tool_calls:[{index:0,id:'incomplete-transfer',type:'function',function:{name:'send_transfer',arguments:'{"amountYuan":9'}}]}}]})+'\n\n');
      if(attempts.length===1){release=()=>res.destroy();return;}
      res.end();return;
    }
    if(mode==='contaminated'){
      res.end(JSON.stringify({choices:[{message:{content:'<think>内部思考步骤\n现在你要回复用户</think>上二楼，门口等。'},finish_reason:'stop'}]}));return;
    }
    res.end(JSON.stringify({choices:[{message:{content:'不会被保留的推理</think>我们在图书馆见。'},finish_reason:'stop'}]}));
  });upstream.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});await new Promise(r=>upstream.listen(0,'127.0.0.1',r));
  t.after(async()=>{for(const socket of sockets)socket.destroy();if(app)await app.close();await new Promise(r=>upstream.close(r));if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;fs.rmSync(dir,{recursive:true,force:true});});
  const opts={dataDir:dir,port:0,host:'127.0.0.1',mediaTimers:false,initialState:()=>{
    const s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'流式检查',voiceMode:'off'});roleId=s.roles[0].id;
    for(const m of R.list())if(m.settings.some(f=>f.key==='enabled'))R.apply(s,m.id,{enabled:false});
    R.get('schedule').saveSettings(s,roleId,{enabled:false});
    const ai=s.settings.ai;ai.sources.push({id:'loop',name:'本机',baseUrl:'http://127.0.0.1:'+upstream.address().port+'/v1',key:'synthetic-only',builtin:false});
    ai.models.push({id:'loop-chat',sourceId:'loop',model:'loop-chat',kind:'chat',extraBody:{stream:true,stream_options:{include_usage:true}},capabilities:['text','tool_use'],maxContextTokens:32000,timeoutSeconds:3});ai.assign.chat='loop-chat';return s;
  }};
  app=createApp(opts);await app.listen();let cookie='',csrf='';
  async function api(route,body){
    const base='http://127.0.0.1:'+app.server.address().port;
    const res=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Origin:base,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const result=await res.json();if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];if(result.csrfToken)csrf=result.csrfToken;assert.equal(res.status,200,JSON.stringify(result).slice(0,300));return result;
  }
  const password='Synthetic-stream-chat-2026!';await api('/api/setup',{password,displayName:'验证'});
  const sent=await api('/api/chat',{roleId,text:'不完整的回答请重新说',requestId:'stream-break-test'});
  const assistantRows=()=>app.db.prepare("SELECT json FROM messages WHERE role_id=? AND sender='assistant' ORDER BY seq").all(roleId).map(r=>JSON.parse(r.json));
  await until(()=>release,'第一包没有到达');
  await until(async()=>(await api('/api/engine/chat-progress?roleId='+roleId)).phase==='model','等待完整JSON期间应保持模型处理状态');
  assert.deepEqual(assistantRows(),[]);assert.ok(!app.db.prepare('SELECT json FROM app WHERE id=1').get().json.includes('未完成的纸飞机'));
  release();await until(()=>app.db.prepare('SELECT status FROM messages WHERE id=?').get(sent.messageId)?.status==='error','断流没有明确标错');
  assert.equal(assistantRows().length,0);assert.equal((await api('/api/state')).wallet.transactions.length,0);
  assert.equal(attempts.length,1);
  const usage=await api('/api/engine/usage?range=all');
  assert.equal(usage.summary.count,1);assert.equal(usage.logs.items.length,1);
  assert.match(usage.logs.items[0].error,/未收到完整结果/);
  mode='success';await api('/api/chat/retry',{messageId:sent.messageId});
  await until(()=>assistantRows().length,'显式重试没有送达');
  assert.deepEqual(assistantRows().map(row=>row.content),['我们在图书馆见。']);assert.ok(attempts.every(attempt=>attempt.stream===false&&attempt.streamOptions===undefined));
  mode='contaminated';await api('/api/chat',{roleId,text:'再告诉我在哪里等你',requestId:'stream-leak-test'});
  await until(()=>assistantRows().length>=2,'显式思考标签剥离后没有送达');
  assert.equal(attempts.filter(row=>row.mode==='contaminated').length,1);
  const expected=['我们在图书馆见。','上二楼，门口等。'];
  assert.deepEqual(assistantRows().map(row=>row.content),expected);
  await app.close();app=createApp(opts);await app.listen();cookie='';csrf='';await api('/api/login',{password});
  const final=(await api('/api/state'));
  assert.deepEqual(final.messages.filter(m=>m.sender==='assistant').map(m=>m.content),expected);assert.deepEqual(final.wallet.transactions,[]);
  assert.ok(!JSON.stringify(final.messages).includes('未完成的纸飞机'));assert.ok(!JSON.stringify(final.messages).includes('不会被保留的推理'));
});
test('v2.1 私聊首轮与工具续答均使用非流式请求，收到 JSON null 工具响应发红包，签名和单次账务完整',async t=>{
 const previous=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';const requests=[],signature='SYNTHETIC_GOOGLE_THOUGHT_SIGNATURE';
 const upstream=http.createServer(async(req,res)=>{let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);requests.push({body,headers:req.headers});res.setHeader('Content-Type','application/json');
  if(requests.length===1)res.end(JSON.stringify({choices:[{message:{role:'assistant',content:null,tool_calls:[{id:null,type:null,function:{name:'send_redpacket',arguments:JSON.stringify({amountYuan:3.33,note:'本地合成红包'})},extra_content:{google:{thought_signature:signature}}}]},finish_reason:'tool_calls'}]}));
  else res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'小红包收好。'},finish_reason:'stop'}]}));
 });await new Promise(r=>upstream.listen(0,'127.0.0.1',r));const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-v21-null-wallet-'));let roleId;
 const app=createApp({dataDir:dir,host:'127.0.0.1',port:0,mediaTimers:false,initialState:()=>{const s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'合成红包好友',voiceMode:'off',outreachEnabled:false,momentsAutoEnabled:false});roleId=s.roles[0].id;for(const m of R.list())if(m.settings.some(f=>f.key==='enabled'))R.apply(s,m.id,{enabled:false});R.get('schedule').saveSettings(s,roleId,{enabled:false});s.wallet.roleBalances[roleId]=10000;const ai=s.settings.ai;ai.sources.push({id:'local',name:'合成JSON中转',baseUrl:'http://127.0.0.1:'+upstream.address().port+'/v1',key:'SYNTHETIC_ONLY',builtin:false});ai.models.push({id:'json-chat',sourceId:'local',model:'json-chat',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:128000,timeoutSeconds:2});ai.assign.chat='json-chat';return s;}});
 t.after(async()=>{await app.close();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;fs.rmSync(dir,{recursive:true,force:true});});await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
 async function api(route,body){const response=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),value=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;assert.equal(response.status,200,JSON.stringify(value));return value;}
 await api('/api/setup',{password:'Synthetic-null-wallet-only!'});await api('/api/chat',{roleId,text:'发一个小红包',requestId:'null-tool-wallet'});let state;await until(async()=>{state=await api('/api/state');return state.messages.some(m=>m.content==='小红包收好。');},'JSON空字段红包未完成');
 assert.equal(requests.length,2);for(const {body,headers}of requests){assert.equal(body.stream,false);assert.equal(body.stream_options,undefined);assert.equal(headers.accept,undefined);}
 const call=requests[1].body.messages.flatMap(m=>m.tool_calls||[])[0];assert.match(call.id,/^call_[a-f0-9-]{36}$/);assert.equal(call.type,'function');assert.equal(call.extra_content.google.thought_signature,signature);
 assert.equal(state.wallet.transactions.length,1);assert.equal(state.wallet.transactions[0].amountCents,333);assert.equal(state.wallet.transactions[0].type,'redpacket');assert.equal(state.wallet.roleBalances[roleId],9667);assert.equal(state.messages.filter(m=>m.type==='redpacket'&&m.sender==='assistant').length,1);
});
