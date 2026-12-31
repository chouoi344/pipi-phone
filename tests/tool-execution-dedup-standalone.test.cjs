// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const FixtureState=require('./fixtures/stored-state.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{setTimeout:wait}=require('node:timers/promises');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),E=require('../lib/engine/execution.cjs');
const {createApp}=require('../server.cjs');
const PASSWORD='Synthetic-dedup-only_2026!';
const first='{"amountYuan":1,"note":"同一收款对象的明确两笔"}';
const reordered='{"note":"同一收款对象的明确两笔","amountYuan":1}';
function transfer(id,args=first){return {id,type:'function',function:{name:'send_transfer',arguments:args}};}
function tools(...calls){return {role:'assistant',content:null,tool_calls:calls};}
function answer(){return {role:'assistant',content:'固定协议测试结束。'};}
async function until(check,label){
  const deadline=Date.now()+8000;
  while(Date.now()<deadline){const value=check();if(value)return value;await wait(10);}
  throw new Error('等待隔离产品路径超时：'+label);
}
async function fixture(t,respond,configure){
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const requests=[];
  const upstream=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const body=JSON.parse(Buffer.concat(chunks));requests.push(body);
    const message=respond(body,requests.length,res);
    if(message!==undefined){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message}],usage:{prompt_tokens:10,completion_tokens:5}}));}
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-tool-dedup-'));
  const initialState=()=>{
    const state=S.initial();R.ensure(state);S.apply(state,'role.save',{name:'隔离转账角色'});
    for(const module of R.list())if(module.settings.some(setting=>setting.key==='enabled'))R.apply(state,module.id,{enabled:false});
    R.apply(state,'waiting',{enabled:false,idleSeconds:0,maxWaitSeconds:1});
    R.apply(state,'segments',{enabled:false,minSeconds:0,maxSeconds:0});
    state.settings.ai.sources=[{id:'fixture',name:'本机固定协议',baseUrl:'http://127.0.0.1:'+upstream.address().port+'/v1',key:'synthetic-loopback-key',builtin:false}];
    state.settings.ai.models=[{id:'fixture',sourceId:'fixture',model:'fixture',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:128000,timeoutSeconds:2,temperature:null,maxTokens:null,extraBody:{}}];
    state.settings.ai.assign={chat:'fixture',chatFallbacks:[],compress:'',caption:'',stt:'',tts:'',image:'',embedding:''};
    configure?.(state);
    return state;
  };
  const app=createApp({dataDir,initialState,host:'127.0.0.1',port:0});await app.listen();
  t.after(async()=>{
    await app.close();upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve));
    assert.ok(path.dirname(dataDir)===os.tmpdir()&&path.basename(dataDir).startsWith('pipi-tool-dedup-'));
    fs.rmSync(dataDir,{recursive:true,force:true});
    if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;
  });
  const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function request(route,body){
    const response=await fetch(base+route,{method:'POST',headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});
    const value=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;
    assert.equal(response.status,200,JSON.stringify(value));return value;
  }
  await request('/api/setup',{password:PASSWORD,displayName:'隔离工具测试'});
  const state=()=>FixtureState.readState(app.db),roleId=state().roles[0].id;
  const runFor=id=>Object.values(state().engine.data.execution?.runs||{}).find(run=>run.targetId===id);
  async function send(text='请按固定协议执行虚拟转账'){return (await request('/api/chat',{roleId,text,requestId:randomUUID()})).messageId;}
  async function finish(id,status='completed'){return until(()=>{const run=runFor(id);if(run?.status==='failed'&&status!=='failed')throw new Error(run.error);return run?.status===status&&state();},status);}
  return {request,state,requests,roleId,send,finish,runFor};
}
function observations(state){return {transactions:state.wallet.transactions.map(row=>({id:row.id,amountCents:row.amountCents,roleId:row.roleId})),actions:state.engine.data.execution.actions.map(row=>({id:row.id,callId:row.callId,status:row.status,resultId:row.result?.id}))};}

const call=(id,name,args)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const dinner=call('meal','send_transfer',{amountYuan:3,note:'晚饭'});
const breakfast=call('breakfast','send_transfer',{amountYuan:6,note:'早餐'});
const receipts=f=>f.requests.at(-1).messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));
function withMedia(state){
  state.roles[0].voiceMode='only_tool';
  const ai=state.settings.ai;
  for(const kind of ['tts','image']){
    ai.models.push({...ai.models[0],id:kind,kind,capabilities:[],voice:'test'});
    ai.assign[kind]=kind;
  }
  for(const id of ['voice','selfie'])R.apply(state,id,{enabled:true});
}
const voice=call('voice','send_voice',{text:'你在听吗？'});
const photo=call('photo','send_photo',{mode:'scene',description:'蓝天下的花园'});
function holdMedia(t){
  const P=require('../lib/providers.cjs'),gate=Promise.withResolvers();
  const speak=t.mock.method(P,'speak',async()=>{await gate.promise;return 'data:audio/wav;base64,AQID';});
  const image=t.mock.method(P,'generateImage',async(_s,_p,options)=>{
    options.beforeRequest?.();await gate.promise;
    return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  });
  return {speak,image,release:gate.resolve};
}
for(const newIds of [false,true])test('转账后拍照和语音尚未完成，插话后同一笔钱和同一张图都只发一次，换编号='+newIds,async t=>{
  const media=holdMedia(t);
  const again=[dinner,photo].map(tool=>newIds?{...tool,id:tool.id+'-again'}:tool);
  const f=await fixture(t,(_,round)=>round===1?tools(dinner,photo,voice):round===2?tools(...again):answer(),withMedia);
  try{
    await f.send('给我发一笔饭钱，再拍一张花园吧。');
    await until(()=>media.speak.mock.callCount()&&media.image.mock.callCount(),'等待语音和照片');
    const id=await f.send('谢谢你啦。');
    await until(()=>f.requests.length>=2,'重组回复');
    media.release();
    await f.finish(id);
    await until(()=>!Object.values(E.data(f.state()).runs).some(r=>r.photoJobs?.some(j=>j.status==='pending')),'照片完成');
    const s=f.state();
    assert.deepEqual([s.wallet.roleBalances[f.roleId],s.wallet.transactions.length,s.messages.filter(m=>m.type==='transfer').length,
      media.image.mock.callCount(),s.messages.filter(m=>m.type==='image').length],[99700,1,1,1,1]);
    const actions=E.data(s).actions;
    const shot=actions.find(a=>a.name==='send_photo');
    assert.equal(shot.result.deliveryStatus,'delivered');
    assert.equal(E.data(s).runs[shot.runId].photoJobs[0].result.deliveryStatus,'delivered');
    assert.equal(actions.find(a=>a.name==='send_transfer').result.deliveryStatus,'delivered');
    const history=replayFor(s,id).map(m=>JSON.parse(m.content));
    const reused=history.filter(x=>x.reused);
    assert.equal(reused.length,2);
    assert.ok(reused.some(x=>x.amountYuan===3));
    assert.ok(reused.some(x=>x.count===1&&!x.pending));
    assert.doesNotMatch(JSON.stringify(history),/photoJobId|replayOf|messageId/);
    // Simulate a later continuation failure on an isolated SQLite snapshot.
    // Both receipts must stay available as long as this target can retry.
    s.messages.find(m=>m.id===id).status='error';
    const run=Object.values(E.data(s).runs).find(r=>r.targetId===id);
    run.status='failed';
    E.pruneHistory(s,Date.now()+8*86400000);
    const ctx={getState:()=>s,roleId:f.roleId,executionId:run.id,mutate:fn=>({value:fn(s)})};
    for(const {function:fn} of again){
      await E.execute(fn.name,JSON.parse(fn.arguments),ctx,()=>assert.fail('重试不应重新执行 '+fn.name));
    }
  }finally{media.release();}
});

for(const replay of [false,true])test('语音阻塞时插话，已扣款的卡片及时显示且不重复扣款，重复转账='+replay,async t=>{
  const media=holdMedia(t);
  const f=await fixture(t,(_,round)=>round===1?{...tools(dinner,voice),content:'给你转过去啦。'}:round===2&&replay?tools(dinner):answer(),withMedia);
  try{
    const id=await f.send('给我发一笔饭钱。');
    await until(()=>media.speak.mock.callCount(),'等待语音');
    const mid=f.state(),tx=mid.wallet.transactions[0];
    assert.equal(tx.amountCents,300);
    assert.equal(mid.messages.filter(m=>m.type==='transfer').length,1);
    const queuedSnap=structuredClone(mid);
    const queuedAction=E.data(queuedSnap).actions.find(a=>a.result?.id===tx.id);
    delete queuedAction.result.deliveryStatus;
    const queuedNote=E.recoveryNote(queuedSnap,Object.values(E.data(queuedSnap).runs)[0].id);
    assert.match(queuedNote,/卡片显示情况未确认/);
    assert.doesNotMatch(queuedNote,/卡片已显示/);
    const next=await f.send('谢谢你啦。');
    media.release();
    const s=await f.finish(next);
    assert.deepEqual(s.messages.filter(m=>m.type==='transfer').map(m=>m.meta.transactionId),[tx.id]);
    assert.equal(E.data(s).actions.find(a=>a.result?.id===tx.id).result.deliveryStatus,'delivered');
    assert.equal(s.wallet.roleBalances[f.roleId],99700);
  }finally{media.release();}
});

for(const retry of [false,true])test('支付跨步复用编号或失败重试时换金额，不能拿到旧成功回执，重试='+retry,async t=>{
  const f=await fixture(t,(_,round,res)=>{
    if(round===1)return tools(dinner);
    if(round===2&&retry){res.writeHead(400);res.end('{}');return;}
    if(round===(retry?3:2))return tools(retry?breakfast:{...breakfast,id:dinner.id});
    return answer();
  });
  const messageId=await f.send('发一笔晚饭钱。');
  if(retry){await f.finish(messageId,'failed');await f.request('/api/chat/retry',{messageId});}
  const s=await f.finish(messageId),result=receipts(f).at(-1);
  assert.deepEqual(s.wallet.transactions.map(row=>row.amountCents),[300]);
  assert.equal(result.ok,false,JSON.stringify(result));
  assert.equal(result.code,'TOOL_CONFLICT');
  assert.match(result.error,/已完成.*未执行/);
});

for(const changed of ['id','action'])test('处理来款复用调用编号，变更交易或收退方向不能假报成功 '+changed,async t=>{
  const ids=[];
  const f=await fixture(t,(_,round)=>round<=2?tools(call('settle','handle_payment',{
    id:ids[round===2&&changed==='id'?1:0],action:round===2&&changed==='action'?'return':'receive'
  })):answer(),s=>{
    s.wallet.balanceCents=1000;
    for(const note of ['午饭','晚饭'])ids.push(require('../lib/engine/actions.cjs').transfer(s,s.roles[0].id,
      {type:'transfer',amountCents:300,note},'user',R.values(s,'actions')).id);
  });
  const s=await f.finish(await f.send('请收午饭钱。'));
  assert.deepEqual(s.wallet.transactions.map(row=>row.status),['received','pending']);
  assert.deepEqual(receipts(f).map(row=>row.ok),[true,false]);
});

test('重放旧转账用过的新编号也不能再拿来换金额扣款',async t=>{
  const f=await fixture(t,(_,round)=>round===1?tools(dinner,{...dinner,id:breakfast.id}):round===2?tools(breakfast):answer());
  const s=await f.finish(await f.send('只发一笔晚饭钱。'));
  assert.deepEqual(s.wallet.transactions.map(row=>row.amountCents),[300]);
  assert.equal(receipts(f).at(-1).code,'TOOL_CONFLICT');
});

test('用户要求分两笔转账，两步各扣一次，各有自己的卡片和回执',async t=>{
  const f=await fixture(t,(_,round)=>round===1?tools(dinner):round===2?tools(breakfast):answer());
  const s=await f.finish(await f.send('请分两笔转，晚饭三元，早餐六元。'));
  assert.deepEqual(s.wallet.transactions.map(row=>row.amountCents),[300,600]);
  assert.equal(new Set(s.wallet.transactions.map(row=>row.requestId)).size,2);
  assert.equal(s.wallet.roleBalances[f.roleId],99100);
  assert.deepEqual(s.messages.filter(m=>m.type==='transfer').map(m=>m.meta.transactionId),s.wallet.transactions.map(row=>row.id));
  assert.deepEqual(receipts(f).map(row=>[row.ok,row.amountYuan]),[[true,3],[true,6]]);
});

test('同批两笔等额转账，下一步换编号和备注重放时不追加扣款',async t=>{
  const f=await fixture(t,(_,round)=>round<=2?tools(...['午饭','晚饭'].map(note=>
    call(note+round,'send_transfer',{amountYuan:5,note:note+round}))):answer());
  const s=await f.finish(await f.send('午饭和晚饭各转五元。'));
  assert.deepEqual(s.wallet.transactions.map(t=>t.note),['午饭1','晚饭1']);
  assert.equal(s.wallet.roleBalances[f.roleId],99000);
  assert.equal(s.messages.filter(m=>m.type==='transfer').length,2);
});

test('真实产品路径：同批不同callId、参数键序不同的相同转账只执行一次',async t=>{
  const f=await fixture(t,(_,round)=>round===1?tools(transfer('intent-one'),transfer('intent-two',reordered)):answer());
  const state=await f.finish(await f.send());t.diagnostic(JSON.stringify(observations(state)));
  assert.equal(state.wallet.transactions.length,1,'换键序不能重复扣钱');
  assert.equal(new Set(state.wallet.transactions.map(row=>row.id)).size,1);
  assert.deepEqual(state.engine.data.execution.actions.map(row=>row.callId),['intent-one']);
  assert.equal(state.wallet.roleBalances[f.roleId],99900);
  const [original,replay]=receipts(f);
  assert.equal(original.ok,true);assert.equal(original.reused,undefined);
  assert.equal(replay.reused,true);assert.equal(replay.amountYuan,1);
  assert.match(replay.result,/本次未|没有再/);
});

test('真实产品路径：同批不同callId、相同键序的相同转账只执行一次',async t=>{
  const f=await fixture(t,(_,round)=>round===1?tools(transfer('same-one'),transfer('same-two')):answer());
  const state=await f.finish(await f.send());
  assert.equal(state.wallet.transactions.length,1);assert.equal(state.wallet.roleBalances[f.roleId],99900);
  assert.deepEqual(state.engine.data.execution.actions.map(row=>row.callId),['same-one']);
});

test('真实产品路径：下一轮以新callId和不同键序重复同一转账只复用原结果',async t=>{
  const f=await fixture(t,(_,round)=>round===1?tools(transfer('round-one')):round===2?tools(transfer('round-two',reordered)):answer());
  const state=await f.finish(await f.send());
  assert.equal(state.wallet.transactions.length,1);assert.equal(state.wallet.roleBalances[f.roleId],99900);
  const results=f.requests.at(-1).messages.filter(row=>row.role==='tool').map(row=>JSON.parse(row.content));
  assert.equal(results.length,2);assert.equal(results[0].ok,true);
  assert.equal(results[1].reused,true);assert.equal(results[1].amountYuan,results[0].amountYuan);
});

function batch(at,alternate=false,text='看云'){
  const call=(name,args)=>({id:name+(alternate?'-next':'-first'),type:'function',function:{name,arguments:JSON.stringify(args)}});
  return tools(
    call('send_transfer',alternate?{amountCents:100,note:'饭钱'}:{amountYuan:1,note:'饭钱'}),
    call('post_moment',alternate?{text,images:[],visibility:'all'}:{text}),
    call('future_task',{action:'create',note:'浇花',userRequested:false,schedule:{type:'once',at:alternate?new Date(at).toISOString():at}})
  );
}
function stats(s){
  return {transactions:s.wallet.transactions.length,posts:s.moments.length,jobs:s.engine.jobs.length};
}

test('同一请求下一步只换等价格式，转账、发帖、日程各执行一次，下条独立消息仍各可执行',async t=>{
  const at=Date.now()+3600000;
  // A second independent reminder needs its own time while the first is pending.
  const f=await fixture(t,(_,round)=>round===1?batch(at):round===2?batch(at,true):round===4?batch(at+60000):answer());
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:1,posts:1,jobs:1});
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:2,posts:2,jobs:2});
});

test('等价重放只执行一次，独立消息能再转账和发帖，同一提醒仅在时间不同时新增',async t=>{
  const at=Date.now()+3600000;
  const f=await fixture(t,(_,round)=>round===1||round===4?batch(at):round===2?batch(at,true):round===6?batch(at+60000):answer());
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:1,posts:1,jobs:1});
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:2,posts:2,jobs:1});
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:3,posts:3,jobs:2});
});

test('同批等价参数只产生一笔交易和一条任务，保留原有发帖顺序',async t=>{
  const at=Date.now()+3600000;
  const f=await fixture(t,(_,round)=>round===1?tools(...batch(at).tool_calls,...batch(at,true,'看海').tool_calls):answer());
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:1,posts:2,jobs:1});
  assert.deepEqual(f.state().moments.map(m=>m.content),['看云','看海']);
});

test('同批等价参数只产生一笔交易、一条动态和一条任务',async t=>{
  const at=Date.now()+3600000;
  const f=await fixture(t,(_,round)=>round===1?tools(...batch(at).tool_calls,...batch(at,true).tool_calls):answer());
  assert.deepEqual(stats(await f.finish(await f.send())),{transactions:1,posts:1,jobs:1});
});

const post=(id,text,images)=>call(id,'post_moment',{text,images});
const scene='树影落在鞋尖。';
test('照片仍在生成时插话，新队列复用同一轮的动态和付款，保留另一条不同的动态',async t=>{
  const media=holdMedia(t);
  const f=await fixture(t,(_,round)=>round===1?tools(dinner,post('post',scene),photo,voice):
    round===2?tools(post('again','[轻笑]'+scene),{...dinner,id:'again-meal'},post('second','湖边起风了。')):answer(),withMedia);
  try{
    await f.send('转饭钱，发一条朋友圈，再拍一张花园。');
    await until(()=>media.speak.mock.callCount()&&media.image.mock.callCount(),'等待语音和照片');
    const id=await f.send('再发一条不同的朋友圈。');
    await until(()=>f.requests.length>=2,'重组回复');
    media.release();
    const s=await f.finish(id),run=f.runFor(id);
    assert.ok(run.actionTurnId&&run.actionTurnId!==id);
    assert.deepEqual(s.moments.map(m=>m.content),[scene,'湖边起风了。']);
    assert.deepEqual(s.wallet.transactions.map(row=>row.amountCents),[300]);
    assert.equal(s.messages.filter(m=>m.type==='transfer').length,1);
    assert.equal(media.image.mock.callCount(),1);
  }finally{media.release();}
});

test('错误类型的语音情绪、图片描述和评论正文不妨碍同批转账和发帖',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(
    dinner,call('v','send_voice',{text:'测试',emotion:5}),
    call('p','send_photo',{mode:'scene',description:5}),
    call('c','comment_moment',{momentId:'1',text:5}),post('ok',scene)
  ):answer(),withMedia);
  const s=await f.finish(await f.send('转账并发一条朋友圈。'));
  assert.deepEqual(s.wallet.transactions.map(row=>row.amountCents),[300]);
  assert.deepEqual(s.moments.map(m=>m.content),[scene]);
  assert.deepEqual(receipts(f).map(r=>r.ok),[true,false,false,false,true]);
});

for(const [label,first,second,crossStep] of [
  ['不同编号',post('a',scene),post('b',scene)],
  ['缺少编号',post(undefined,scene),post(undefined,scene)],
  ['清洗后同文',post('a',scene),post('b',' [轻笑]'+scene)],
  ['跨步清洗后同文',post('a',scene),post('b','[轻笑]'+scene),true],
])test('发帖只写一条并复用原收据 '+label,async t=>{
  const f=await fixture(t,(_,n)=>n===1?(crossStep?tools(first):tools(first,second)):n===2&&crossStep?tools(second):answer());
  const s=await f.finish(await f.send('发一条朋友圈吧。'));
  assert.deepEqual(s.moments.map(m=>m.content),[scene]);
  assert.equal(E.data(s).actions.length,1);
  assert.deepEqual(receipts(f).map(r=>r.momentId),[s.moments[0].id,s.moments[0].id]);
  assert.deepEqual(receipts(f).map(r=>r.reused),[undefined,true]);
});

test('发帖调用编号相同仍保留两条不同的动态',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(post('same',scene),post('same','遇到了一只猫。')):answer());
  const s=await f.finish(await f.send('发两条朋友圈吧。'));
  assert.deepEqual(s.moments.map(m=>m.content),[scene,'遇到了一只猫。']);
});

const imageA='/api/media/'+'a'.repeat(64)+'.png',imageB='/api/media/'+'b'.repeat(64)+'.png';
function publicPhotos(s){
  R.apply(s,'selfie',{enabled:true,autoMomentsPhoto:true});
  s.engine.data.actions.roleMedia=['first','alias','next'].map(id=>({
    id,roleId:s.roles[0].id,publicEligible:true,image:id==='next'?imageB:imageA,prompt:'树影',createdAt:Date.now()
  }));
}
test('聊天发帖拒绝旧公开图及其别名，不改成纯文字',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(post('1',scene,['first']),post('2',scene,['alias']),post('3',scene,['next'])):answer(),publicPhotos);
  const s=await f.finish(await f.send('发朋友圈，带上照片。'));
  assert.equal(s.moments.length,0);assert.equal(E.data(s).actions.length,0);
  assert.deepEqual(receipts(f).map(r=>r.ok),[false,false,false]);
});
test('聊天发帖拒绝多图和重复编号',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(post('1',scene,['next','first','first','alias'])):answer(),publicPhotos);
  const s=await f.finish(await f.send('发朋友圈，带上照片。'));
  assert.equal(s.moments.length,0);assert.match(receipts(f)[0].error,/旧图不可用/);
});

test('邀请发圈回执丢失后同请求不再调用模型，下一次新邀请正常',async t=>{
  const Runtime=require('../lib/engine/runtime.cjs'),create=Runtime.create;
  let runtime;
  t.mock.method(Runtime,'create',options=>runtime=create(options));
  const f=await fixture(t,(_,n)=>({role:'assistant',content:'公园见闻第'+n+'篇。'}));
  const invite=async requestId=>{
    await f.request('/api/moments/generate',{roleId:f.roleId,requestId});
    await until(()=>!runtime.isBusy(f.roleId),'邀请完成');
  };
  const id=randomUUID();
  await invite(id);
  await invite(id);
  assert.equal(f.requests.length,1);
  assert.equal(f.state().moments.length,1);
  await invite(randomUUID());
  assert.equal(f.requests.length,2);
  assert.deepEqual(f.state().moments.map(m=>m.content),['公园见闻第1篇。','公园见闻第2篇。']);
});

test('邀请仍在生成时重试复用该请求，生成失败后可用原编号再试',async t=>{
  const Runtime=require('../lib/engine/runtime.cjs'),create=Runtime.create;
  let runtime,held;
  t.mock.method(Runtime,'create',options=>runtime=create(options));
  const f=await fixture(t,(_,n,res)=>{
    if(n===1){held=res;return;}
    return {role:'assistant',content:'云散了。'};
  });
  const requestId=randomUUID(),invite=()=>f.request('/api/moments/generate',{roleId:f.roleId,requestId});
  await invite();await until(()=>held,'邀请进入生成');
  try{await invite();assert.equal(f.requests.length,1);}
  finally{held.writeHead(400);held.end('{}');}
  await until(()=>!runtime.isBusy(f.roleId),'邀请失败');
  assert.equal(f.state().moments.length,0);
  await invite();await until(()=>!runtime.isBusy(f.roleId),'重试成功');
  assert.deepEqual(f.state().moments.map(m=>m.content),['云散了。']);
});

const comment=(id,momentId,text='水面好平静。')=>call(id,'comment_moment',{momentId,text});
const quote=(id,target,text='好呀，明天见。')=>call(id,'reply_quote',{...target,text});
const pat=id=>call(id,'pat_user',{onlyPat:true});
const posts=s=>{for(const content of ['湖边','江边'])S.apply(s,'moment.create',{content});};
test('同批评论按调用编号执行，不合并不同编号的相同正文',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(comment('a',1),comment('a',1),comment('b','#1'),comment('c','动态 #1','[轻笑]水面好平静。'),
    comment('d','2'),comment('e','1','风也停了。')):answer(),posts);
  const s=await f.finish(await f.send('评论一下我的朋友圈。'));
  assert.deepEqual(s.moments.map(m=>m.comments.map(c=>c.content)),[['水面好平静。','水面好平静。','水面好平静。','风也停了。'],['水面好平静。']]);
  assert.equal(E.data(s).actions.length,5);
});
test('同批引用按调用编号执行，不合并不同编号的相同回复',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(quote('a',{target:'latest'}),quote('a',{target:'latest'}),quote('b',{target:'latest'}),
    quote('c',{targetSnippet:'今天约好了'}),quote('d',{targetSnippet:'上周约好了'})):answer(),
  s=>S.message(s,s.roles[0],'user','上周约好了'));
  const id=await f.send('今天约好了，请引用回复。'),s=await f.finish(id);
  assert.deepEqual(s.messages.filter(m=>m.meta?.quote).map(m=>m.meta.quote.messageId),[id,id,id,s.messages[0].id]);
});
const tap=id=>call(id,'pat_user',{});
const patRows=s=>s.messages.filter(m=>m.meta?.kind==='pat');
const replayFor=(s,id)=>require('../lib/engine/tool-history.cjs').messages(s,s.messages.find(m=>m.id===id)).filter(m=>m.role==='tool');
for(const text of ['拍一拍我。','请拍我两下','先拍我，再拍我','别拍两下，只拍一下'])test('拍一拍只看有效调用，不从用户发言推断次数 '+text,async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(pat('a')):tools(pat('a'),pat('b'),pat('b')));
  assert.equal(patRows(await f.finish(await f.send(text))).length,1);
  const id=await f.send(text),s=await f.finish(id);
  assert.equal(patRows(s).length,3);
  assert.equal(f.requests.length,2,'只拍一拍不另要回复');
  const spec=f.requests[0].tools.find(t=>t.function.name==='pat_user').function.parameters;
  assert.deepEqual(Object.keys(spec.properties),['onlyPat']);
  assert.deepEqual(replayFor(s,id).map(x=>x.tool_call_id),['a','b']);
});
test('同批两次拍一拍分别执行，各有一份回执，下一轮历史一致',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(tap('p1'),tap('p2')):answer());
  const id=await f.send('拍一拍我。'),s=await f.finish(id);
  assert.equal(patRows(s).length,2);
  assert.equal(new Set(patRows(s).map(m=>m.id)).size,2);
  const live=f.requests[1].messages.filter(m=>m.role==='tool');
  assert.deepEqual(live.map(m=>m.tool_call_id),['p1','p2']);
  assert.deepEqual(live.map(m=>JSON.parse(m.content).ok),[true,true]);
  assert.deepEqual(replayFor(s,id),live);
  assert.doesNotMatch(JSON.stringify(live),/messageId|replayOf|actionId/);
  await f.finish(await f.send('刚才发生了什么？'));
  assert.deepEqual(f.requests.at(-1).messages.filter(m=>m.role==='tool'),live);
});
test('跨步骤重放同一调用沿用旧结果，换一个独立编号可再拍，历史不改写原结果',async t=>{
  const f=await fixture(t,(_,n)=>n<=3?tools(tap(n<=2?'first':'second')):answer());
  const id=await f.send('拍一拍我。'),s=await f.finish(id);
  assert.equal(patRows(s).length,2);
  const rows=receipts(f);
  assert.deepEqual(rows.map(x=>[x.ok,x.reused]),[[true,undefined],[undefined,true],[true,undefined]]);
  assert.match(rows[1].result,/没有再拍/);
  assert.deepEqual(replayFor(s,id).map(m=>JSON.parse(m.content)),rows);
  assert.ok(E.data(s).actions.every(a=>!a.result.reused));
  const copy=S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s);
  assert.deepEqual(replayFor(copy,id),replayFor(s,id));
  const invalid=S.backupState(s);
  invalid.engine.data.execution.history[id].blocks[1].results[0].replayOf={};
  assert.throws(()=>S.validateBackup({format:'pipi-phone',version:1,state:invalid},s),/工具历史结果无效/);
});
test('同一批拍一拍仍受原有八次工具上限约束，不能靠额外参数放大动作',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(...Array.from({length:8},(_,i)=>pat('pat-'+i))):answer());
  const id=await f.send('跟我打个招呼。'),s=await f.finish(id);
  assert.equal(patRows(s).length,8);
  assert.equal(replayFor(s,id).length,8);
  assert.equal(f.requests.length,1);
});
test('次数参数不可用，错误调用不会影响同批有效调用',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(call('bad','pat_user',{count:4}),tap('a'),tap('a')):answer());
  const id=await f.send('请拍四下。'),s=await f.finish(id);
  assert.equal(patRows(s).length,1);
  assert.deepEqual(receipts(f).map(r=>[r.ok,r.code]),[[false,'TOOL_ARGUMENT_INVALID'],[true,undefined]]);
});
test('拍完续答被拒，手动重试换编号仍然不重复拍，历史区分原结果与复用',async t=>{
  const f=await fixture(t,(_,n,res)=>{
    if(n===2){res.writeHead(400);res.end('{}');return;}
    return n===1||n===3?tools(tap('pat-'+n),tap('next-'+n)):answer();
  });
  const id=await f.send('先拍我，再拍我。');
  assert.equal(patRows(await f.finish(id,'failed')).length,2);
  await f.request('/api/chat/retry',{messageId:id});
  const s=await f.finish(id);assert.equal(patRows(s).length,2);
  assert.deepEqual(receipts(f).slice(-2).map(x=>x.reused),[true,true]);
  assert.deepEqual(replayFor(s,id).map(m=>!!JSON.parse(m.content).reused),[false,false,true,true]);
});
test('原话中的次数不覆盖模型实际发出的评论和引用调用',async t=>{
  const f=await fixture(t,(_,n)=>n===1?tools(comment('a',1),comment('b','#1'),comment('c',1),
    quote('d',{target:'latest'}),quote('e',{target:'latest'}),quote('f',{target:'latest'})):answer(),posts);
  const s=await f.finish(await f.send('请评论两次朋友圈，再引用回复两次。'));
  assert.equal(s.moments[0].comments.length,3);
  assert.equal(s.messages.filter(m=>m.meta?.quote).length,3);
});

test('两次独立评论后同一编号重放，仍然只有两条',async t=>{
  const f=await fixture(t,(_,n)=>n<=3?tools(comment('step'+Math.min(n,2),n===1?1:'#1')):answer(),posts);
  const s=await f.finish(await f.send('请在第一条朋友圈发两条评论。'));
  assert.equal(s.moments[0].comments.length,2);
  assert.equal(E.data(s).actions.length,2);
});

test('提交转账、发帖、日程后用户插话，重组回复不重复执行',async t=>{
  const at=Date.now()+3600000;
  const f=await fixture(t,(_,round)=>round===1?batch(at):round===2?undefined:round===3?batch(at,true):answer());
  await f.send();await until(()=>f.requests.length===2,'held follow-up');
  assert.deepEqual(stats(f.state()),{transactions:1,posts:1,jobs:1});
  const state=await f.finish(await f.send());
  assert.deepEqual(stats(state),{transactions:1,posts:1,jobs:1});
  assert.equal(state.messages.filter(m=>m.sender==='user'&&m.status==='sent').length,2);
});

test('真实产品路径：动作已提交后模型失败，用户显式重试不再次扣款',async t=>{
  const f=await fixture(t,(_,round,res)=>{
    if(round===1)return tools(transfer('before-failure'));
    if(round===2){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{message:'synthetic nonretryable failure'}}));return;}
    return round===3?tools(transfer('after-user-retry',reordered)):answer();
  });
  const messageId=await f.send();const failed=await f.finish(messageId,'failed'),runId=f.runFor(messageId).id;
  assert.equal(failed.wallet.transactions.length,1);
  await f.request('/api/chat/retry',{messageId});const state=await f.finish(messageId);
  assert.equal(f.runFor(messageId).id,runId);assert.equal(state.wallet.transactions.length,1);
  assert.equal(state.wallet.roleBalances[f.roleId],99900);
});

test('执行账本：重启留下unknown的动作阻止重放，且不假报成功',async()=>{
  let state=S.initial();R.ensure(state);S.apply(state,'role.save',{name:'隔离未知动作'});
  const roleId=state.roles[0].id,executionId='synthetic-unknown';E.start(state,{id:executionId,roleId});
  const getState=()=>structuredClone(state),mutate=fn=>{const next=structuredClone(state),value=fn(next);state=next;return {value};};
  const ctx={getState,mutate,roleId,executionId,callId:'before-restart',dedupeSeq:0};
  let release;const pending=E.execute('send_transfer',JSON.parse(first),ctx,()=>new Promise(resolve=>{release=resolve;}));
  assert.equal(E.data(state).actions[0].status,'running');E.recover(state);
  let repeated=0;
  await assert.rejects(E.execute('send_transfer',JSON.parse(reordered),{...ctx,callId:'after-restart'},()=>{repeated++;}),{code:'ACTION_UNCERTAIN'});
  assert.equal(repeated,0);assert.equal(E.data(state).actions[0].status,'unknown');
  release({ok:true});await pending;
});

for(const restored of [false,true])test('重试转账时改备注或旧金额格式仍只扣一次：'+restored,async t=>{
  const f=await fixture(t,(_,round,res)=>{
    if(round===1)return tools(transfer('first-payment',restored?'{"amountCents":500,"note":"第一次"}':'{"amountYuan":5,"note":"第一次"}'));
    if(round===2){res.writeHead(400);res.end('{}');return;}
    if(round===3||round===5)return tools(transfer('after-retry','{"amountYuan":5,"note":"第一次呀"}'));
    return answer();
  });
  const messageId=await f.send(),failed=await f.finish(messageId,'failed');
  assert.equal(failed.wallet.transactions.length,1);
  if(restored){
    const backup=await f.request('/api/backup',{includeModelKeys:true});
    await f.request('/api/restore',{backup,confirm:true});
  }
  await f.request('/api/chat/retry',{messageId});
  const retried=await f.finish(messageId);
  assert.equal(retried.wallet.transactions.length,1);
  assert.equal(retried.wallet.roleBalances[f.roleId],99500);
  const next=await f.finish(await f.send());
  assert.equal(next.wallet.transactions.length,2);
  assert.equal(next.wallet.roleBalances[f.roleId],99000);
});

test('余额不足的同一笔转账可以在充值后执行',async()=>{
  const s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'甲'});
  const roleId=s.roles[0].id,executionId='retry-wallet',args={amountYuan:5,note:'同一笔'};
  E.start(s,{id:executionId,roleId});
  s.wallet.roleBalances[roleId]=0;
  const A=require('../lib/engine/actions.cjs');
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,executionId,settings:R.values(s,'actions'),opSeq:{send_transfer:1}};
  await assert.rejects(E.execute('send_transfer',args,ctx,A.execute),/余额不足/);
  A.creditRole(s,roleId,1000,'received_payment');
  await E.execute('send_transfer',args,ctx,A.execute);
  assert.equal(s.wallet.transactions.length,1);
  assert.equal(s.wallet.roleBalances[roleId],500);
});

test('朋友圈改字重试不会重复发布，新消息仍然能发布',async t=>{
  const post=(id,text)=>({id,type:'function',function:{name:'post_moment',arguments:JSON.stringify({text})}});
  const f=await fixture(t,(_,round,res)=>{
    if(round===1)return tools(post('post-first','晒晒今天的好天气'));
    if(round===2){res.writeHead(400);res.end('{}');return;}
    if(round===3||round===5)return tools(post('post-next','晒晒今天的好天气呀'));
    return answer();
  });
  const id=await f.send();
  assert.equal((await f.finish(id,'failed')).moments.length,1);
  await f.request('/api/chat/retry',{messageId:id});
  assert.equal((await f.finish(id)).moments.length,1);
  assert.equal((await f.finish(await f.send())).moments.length,2);
});

test('拍一拍、语音和表情的动作收据按同一轮的调用次序复用',async()=>{
  const s=S.initial();R.ensure(s);S.apply(s,'role.save',{name:'甲'});
  const roleId=s.roles[0].id,executionId='retry-action';
  E.start(s,{id:executionId,roleId});
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,executionId};
  for(const name of ['pat_user','send_voice','send_sticker']){
    const perform=async(_name,args)=>args;
    await E.execute(name,{text:'原来这一句'},{...ctx,opSeq:{[name]:1}},perform);
    assert.deepEqual(await E.execute(name,{text:'新的一句'},{...ctx,opSeq:{[name]:1}},perform),{text:'原来这一句'});
    assert.equal(E.data(s).actions.filter(a=>a.name===name).length,1);
  }
});

test('同轮未知拍照按动作名拦截，改参数也不再生图',async()=>{
  const state=S.initial();R.ensure(state);S.apply(state,'role.save',{name:'甲'});
  const roleId=state.roles[0].id,executionId='unknown-photo';E.start(state,{id:executionId,roleId});
  E.data(state).actions.push({id:'old',runId:executionId,roleId,name:'send_photo',status:'unknown',at:Date.now()});
  let count=0;
  await assert.rejects(E.execute('send_photo',{description:'完全不同的描述'},{getState:()=>state,mutate:fn=>({value:fn(state)}),roleId,executionId,opSeq:{send_photo:2}},async()=>{count++;}),{code:'ACTION_UNCERTAIN'});
  assert.equal(count,0);
});

test('同一支付编号的推理标签和备注变化不会再扣款，冲突的金额拒绝整批',async t=>{
  const normalized=require('../lib/provider-tool-calls.cjs').normalize;
  assert.throws(()=>normalized([transfer('x'),transfer('x','{"amountYuan":2}')]),{code:'TOOL_CONFLICT'});
  const f=await fixture(t,(_,round)=>round===1?tools(transfer('pay',first.replace('同一','<think>a</think>同一')),transfer('pay')):
    round===2?tools(transfer('pay','{"amountYuan":1,"note":"第二次生成的文案"}')):answer());
  const state=await f.finish(await f.send());
  assert.equal(state.wallet.transactions.length,1);assert.equal(state.wallet.roleBalances[f.roleId],99900);
});
