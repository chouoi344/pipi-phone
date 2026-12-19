// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),M=require('../lib/engine/models.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),Providers=require('../lib/providers.cjs');
const old=process.env.ALLOW_PRIVATE_PROVIDERS;
process.env.ALLOW_PRIVATE_PROVIDERS='1';
test.after(()=>{if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
function send(res,content,tool_calls){
  res.end(JSON.stringify({choices:[{message:{role:'assistant',content,tool_calls}}],usage:{prompt_tokens:17,completion_tokens:4}}));
}
const packet=(args='{"amountYuan":1.23,"note":"隔离"}')=>({id:'packet',type:'function',function:{name:'send_redpacket',arguments:args}});
function interrupt(res,status=200){
  res.writeHead(status);res.write('{"fragment":');setTimeout(()=>res.destroy(),20);
}
async function until(fn){
  const end=Date.now()+8500;
  while(!fn()){if(Date.now()>end)throw Error('isolated action timeout');await delay(10);}
}
async function setup(t,handler){
  const requests=[],started=Date.now();
  const server=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw),n=requests.length;
    const row={model:body.model,receipt:body.messages.some(m=>m.role==='tool'),at:Date.now()-started};
    requests.push(row);res.setHeader('Content-Type','application/json');
    handler({res,row,n,body});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/v1';
  t.after(async()=>{
    t.diagnostic(JSON.stringify({elapsedMs:Date.now()-started,networkCalls:requests.length,route:requests.map(r=>r.model),atMs:requests.map(r=>r.at),receipts:requests.filter(r=>r.receipt).length}));
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  });
  let s=S.initial();
  S.apply(s,'role.save',{name:'隔离角色',voiceMode:'off',momentsAutoEnabled:false,outreachEnabled:false});
  const roleId=s.roles[0].id;s.wallet.roleBalances[roleId]=10000;R.ensure(s);
  for(const m of R.modules)if(m.settings.some(f=>f.key==='enabled'))s.settings.modules[m.id]={...R.values(s,m.id),enabled:false};
  s.settings.modules.actions={...R.values(s,'actions'),allowPayments:true,allowImages:false,allowMoments:false,maxSteps:3};
  const models=['primary','backup'].map(id=>({id,model:id,sourceId:'loopback',kind:'chat',capabilities:['text','tool_use'],timeoutSeconds:2,maxContextTokens:128000,extraBody:{}}));
  M.save(s,{sources:[...M.sanitize(s.settings.ai).sources,{id:'loopback',name:'隔离源',key:'SYNTHETIC',baseUrl:url,builtin:false}],models,assign:{chat:'primary',chatFallbacks:['backup']}});
  const getState=()=>structuredClone(s),mutate=fn=>{const n=structuredClone(s);const value=fn(n);s=n;return {state:getState(),value};};
  const runtime=Runtime.create({getState,mutate});runtime.deferTick(60000);
  t.after(()=>runtime.close());
  const enqueue=text=>{const m=mutate(n=>S.message(n,n.roles[0],'user',text,'text',{status:'pending'})).value;runtime.enqueue(roleId,m.id);return m;};
  const finish=async()=>{await until(()=>!runtime.isBusy(roleId)&&runtime.active===0);return s.messages.filter(m=>m.sender==='assistant').map(m=>m.type==='text'?m.content:m.type);};
  const chat=(more={})=>M.call(s,{messages:[{role:'user',content:'本地隔离验证'}],...more});
  return {getState,mutate,chat,requests,runtime,enqueue,finish,url,roleId};
}
test('HTTP 正常回复只调用主模型一次',async t=>{
  const f=await setup(t,({res})=>send(res,'收到。'));
  f.enqueue('在吗？');assert.deepEqual(await f.finish(),['收到。']);
  assert.deepEqual(f.requests.map(r=>r.model),['primary']);
});
test('HTTP 已发出后等待超时只请求一次，保留用户原文',async t=>{
  const f=await setup(t,({res,row})=>{if(row.model==='backup')send(res,'我在。');});
  f.mutate(s=>{s.settings.ai.models.find(m=>m.id==='primary').timeoutSeconds=.12;});
  const user=f.enqueue('在吗？');assert.deepEqual(await f.finish(),[]);
  assert.deepEqual(f.requests.map(r=>r.model),['primary']);
  const original=f.getState().messages.find(m=>m.id===user.id);
  assert.equal(original.status,'error');assert.equal(original.content,'在吗？');
  assert.equal(f.getState().engine.usage.length,1);
});
test('HTTP 红包后断流不重试续轮，保留回执，只有一张卡和一条流水',async t=>{
  const f=await setup(t,({res,n,row})=>{
    if(!n)return send(res,null,[packet()]);
    if(row.model==='primary')return interrupt(res);
    send(res,row.receipt?'收到回执。':'缺回执。');
  });
  f.enqueue('发一次一元二角三分。');assert.deepEqual(await f.finish(),['redpacket']);
  assert.ok(f.requests.slice(1).every(r=>r.receipt));
  assert.deepEqual(f.requests.map(r=>r.model),['primary','primary']);
  assert.equal(f.getState().engine.usage.length,2);
  assert.equal(f.getState().wallet.transactions.length,1);assert.equal(f.getState().wallet.roleBalances[f.roleId],9877);
});
test('用户在已有红包的后续请求中插话，服务重给相同动作也不再次扣款',async t=>{
  let waiting;
  const f=await setup(t,({res,n})=>{
    if(n===0||n===2)return send(res,null,[packet()]);
    if(n===1){waiting=res;return;}
    send(res,'新消息收到。');
  });
  f.enqueue('请发红包。');await until(()=>waiting);f.enqueue('我又来了。');
  assert.deepEqual(await f.finish(),['redpacket','新消息收到。']);
  assert.equal(f.getState().wallet.transactions.length,1);assert.equal(f.getState().wallet.roleBalances[f.roleId],9877);
  assert.ok(waiting.destroyed);assert.deepEqual(f.requests.map(r=>r.model),Array(4).fill('primary'));
});
test('用户在 503 退避期间插话，不会再发旧请求或调用备用',async t=>{
  const f=await setup(t,({res,n})=>{if(!n){res.writeHead(503);res.end('{}');return;}send(res,'只回这一句。');});
  f.enqueue('先问一个。');await until(()=>f.requests.length===1);await delay(60);f.enqueue('改问别的。');
  assert.deepEqual(await f.finish(),['只回这一句。']);await delay(1250);
  assert.deepEqual(f.requests.map(r=>r.model),['primary','primary']);
});
test('拿到 HTTP 401 后响应断流不能再发送原请求或转给备用',async t=>{
  const f=await setup(t,({res,row})=>row.model==='primary'?interrupt(res,401):send(res,'多余的请求'));
  await assert.rejects(f.chat(),e=>e.upstreamStatus===401&&e.code==='PROVIDER_ERROR');
  assert.equal(f.requests.length,1);
});
test('HTTP 200 的明确认证错误不冒充空回复，不重试也不切换备用',async t=>{
  const f=await setup(t,({res,row})=>row.model==='primary'?res.end(JSON.stringify({error:{code:'invalid_api_key',message:'SYNTHETIC_ERROR_TEXT'}})):send(res,'多余的请求'));
  await assert.rejects(f.chat(),e=>e.upstreamStatus===401&&e.code==='PROVIDER_ERROR'&&!e.message.includes('SYNTHETIC_ERROR_TEXT'));
  assert.equal(f.requests.length,1);
});
test('HTTP 动作参数损坏时，不能把未执行的红包声明当成功正文',async t=>{
  const f=await setup(t,({res,row})=>row.model==='primary'?send(res,'红包已经发好了。',[packet('{"amountYuan":1')]):send(res,'刚才没发成。'));
  f.enqueue('只发一个红包。');assert.deepEqual(await f.finish(),[]);
  assert.equal(f.getState().wallet.transactions.length,0);
  assert.deepEqual(f.requests.map(r=>r.model),['primary']);
  assert.deepEqual(f.getState().engine.usage.map(row=>row.success),[false]);
});
test('DNS 延迟占用模型请求超时预算，超时后不能继续发出请求',async t=>{
  const f=await setup(t,({res})=>send(res,'迟到的回复。'));
  t.mock.method(require('node:dns').promises,'lookup',async()=>{await delay(220);return [{address:'127.0.0.1',family:4}];});
  const c={baseUrl:f.url.replace('127.0.0.1','synthetic.invalid'),key:'SYNTHETIC',timeoutSeconds:.06};
  await assert.rejects(Providers.request(c,'/chat/completions',{body:{model:'primary',messages:[]}}),{code:'PROVIDER_TIMEOUT'});
  await delay(260);assert.equal(f.requests.length,0);
});

test('HTTP 403 在错误正文卡住时保留拒绝状态，HTTP 413 断流仍能诊断请求体大小',async t=>{
  let denied=true;
  const f=await setup(t,({res})=>{
    if(!denied)return interrupt(res,413);
    res.writeHead(403);res.write('{"error":');
  });
  f.mutate(s=>{s.settings.ai.models.find(m=>m.id==='primary').timeoutSeconds=.12;});
  await assert.rejects(f.chat(),e=>e.upstreamStatus===403&&e.code==='PROVIDER_ERROR');
  denied=false;
  await assert.rejects(f.chat(),e=>e.upstreamStatus===413&&e.code==='PROVIDER_REQUEST_TOO_LARGE'&&e.requestBytes>0);
  assert.deepEqual(f.requests.map(r=>r.model),['primary','primary']);
});
test('HTTP 损坏的工具参数与有效动作并存时，整包不执行、不切备用、不交付旧文案',async t=>{
  const f=await setup(t,({res,n})=>n===0?send(res,'红包和转账都发好了。',[packet(),{id:'other',type:'function',function:{name:'send_transfer',arguments:'{'}}]):send(res,'只发了一笔。'));
  f.enqueue('请发一笔。');
  assert.deepEqual(await f.finish(),[]);
  assert.equal(f.getState().wallet.transactions.length,0);
  assert.deepEqual(f.requests.map(r=>r.model),['primary']);
  assert.deepEqual(f.getState().engine.usage.map(row=>row.success),[false]);
});
test('工具完成后主服务明确拒绝，纯文字备用读到结果且不暴露原工具参数，不重复扣款',async t=>{
  let projection;
  const f=await setup(t,({res,n,row,body})=>{
    if(!n)return send(res,null,[packet()]);
    if(row.model==='primary'){res.writeHead(503);res.end('{}');return;}
    projection={tools:body.tools,protocol:body.messages.some(m=>m.role==='tool'||m.tool_calls),success:JSON.stringify(body.messages).includes('已发出红包')};
    send(res,'祝你开心。');
  });
  f.mutate(s=>{s.settings.ai.models.find(m=>m.id==='backup').capabilities=['text'];});
  f.enqueue('发一次红包。');assert.deepEqual(await f.finish(),['redpacket','祝你开心。']);
  assert.deepEqual(projection,{tools:undefined,protocol:false,success:true});
  assert.equal(f.getState().wallet.transactions.length,1);
  assert.deepEqual(f.requests.map(r=>r.model),['primary','primary','primary','backup']);
});
test('SSE 工具参数损坏时附带的成功声明同样不应显示',async t=>{
  const f=await setup(t,({res})=>{
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    const delta={role:'assistant',content:'红包已经发好了。',tool_calls:[{...packet('{'),index:0}]};
    res.end('data: '+JSON.stringify({choices:[{index:0,delta,finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');
  });
  const result=await Providers.request(M.resolve(f.getState()),'/chat/completions',{body:{model:'primary',messages:[]},chatStream:true});
  assert.equal(result.choices[0].message.content,null);assert.deepEqual(result.choices[0].message.tool_calls,[]);
});
test('连续 12 次回环 HTTP 请求按次计数，不偷偷重复或额外切换',async t=>{
  const f=await setup(t,({res})=>send(res,'正常。')),times=[];
  for(let i=0;i<12;i++){
    const start=performance.now();const out=await f.chat();times.push(+(performance.now()-start).toFixed(2));
    assert.equal(out.modelId,'primary');
  }
  assert.equal(f.requests.length,12);times.sort((a,b)=>a-b);
  t.diagnostic(JSON.stringify({unit:'milliseconds',loopbackCalls:12,p50:times[5],p95:times[11],times}));
});
