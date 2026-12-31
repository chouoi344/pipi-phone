// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),P=require('../lib/engine/pipeline.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const {sampleState}=require('../scripts/sample-data.cjs');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){for(let i=0;i<500;i++){if(check())return;await wait(5);}throw Error('Role-scoped runtime did not finish');}

function fixture(t,{memory=false,now=Date.now}={}){
  let state=sampleState(),revision=0;
  state.messages=[];state.roles=state.roles.slice(0,2);state.settings.timezone='UTC';
  for(const role of state.roles){role.outreachEnabled=false;role.momentsAutoEnabled=false;}
  R.apply(state,'waiting',{idleSeconds:.01,maxWaitSeconds:1});R.apply(state,'segments',{enabled:false});
  R.apply(state,'schedule',{enabled:false});R.apply(state,'memory',{enabled:memory});
  state.settings.ai.sources.push({id:'context-test',name:'隔离测试',baseUrl:'https://example.invalid',key:'never-sent',builtin:false});
  state.settings.ai.models.push({id:'context-test',sourceId:'context-test',model:'isolated',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:128000});
  state.settings.ai.assign.chat='context-test';
  const roleId=state.roles[0].id,otherId=state.roles[1].id,reads=[],pointReads=[],writes=[],requests=[];
  const getMetadata=()=>structuredClone({...state,messages:[]});
  const readChatContext=(id,target)=>{
    reads.push({kind:'context',roleId:id,targetId:target});
    const result=getMetadata(),eligible=P.records(state,id,target);
    result.messages=Object.freeze(structuredClone(P.rounds(eligible,state,R.values(state,'compression').maxTurns).flat()).map(Object.freeze));
    return result;
  };
  const readRoleState=id=>{reads.push({kind:'history',roleId:id});const result=getMetadata();result.messages=Object.freeze(structuredClone(state.messages.filter(m=>m.roleId===id)).map(Object.freeze));return result;};
  const readMemoryContext=id=>{
    reads.push({kind:'memory',roleId:id});const result=getMetadata(),data=state.engine.data.memory;
    const rows=state.messages.filter(m=>m.roleId===id&&m.status==='sent'&&['text','voice'].includes(m.type)&&['user','assistant'].includes(m.sender)&&(m.type==='voice'?m.meta?.transcript||m.content||'':m.content||'').trim());
    const lastAt=data.lastExtractedAt?.[id],lastCount=data.lastExtracted?.[id]||0;
    const pending=Number.isFinite(lastAt)?rows.filter(m=>m.createdAt>lastAt):rows.slice(lastCount);
    Object.defineProperty(result,Symbol.for('pipi.memoryStats'),{value:{count:rows.length,fresh:pending.length,maxCreatedAt:rows.reduce((at,m)=>Math.max(at,m.createdAt),lastAt||0)}});
    result.messages=Object.freeze(structuredClone(pending.slice(0,24)).map(Object.freeze));return result;
  };
  const mutate=(fn,options)=>{
    writes.push(options);const scope=options?.messages,next=getMetadata();
    const selected=scope===false?[]:state.messages.filter(m=>scope?.ids?scope.ids.includes(m.id):scope?.append?false:!scope?.roleId||scope.roleId===m.roleId);
    next.messages=structuredClone(selected);const value=fn(next),changed=new Map(next.messages.map(m=>[m.id,m]));
    state={...next,messages:[...state.messages.map(m=>changed.get(m.id)||m),...next.messages.filter(m=>!state.messages.some(old=>old.id===m.id))]};
    revision++;return {value,state:next};
  };
  const config={id:'context-test',capabilities:['text','tool_use'],maxContextTokens:128000};
  const api={resolve:()=>config,call:async(s,req)=>{requests.push(req);return {message:{content:'已收到。'},model:config,modelId:config.id};}};
  const runtime=Runtime.create({getState:()=>{throw Error('Global history must remain cold');},getMetadata,getRevision:()=>revision,
    readChatContext,readRoleState,readMemoryContext,getPendingMessages:id=>structuredClone(state.messages.filter(m=>m.roleId===id&&m.sender==='user'&&m.status==='pending')),
    getRoleMessage:(id,messageId)=>{pointReads.push({roleId:id,messageId});return structuredClone(state.messages.find(m=>m.roleId===id&&m.id===messageId));},
    getLastMessage:id=>structuredClone(state.messages.findLast(m=>m.roleId===id)),getLastUserMessage:id=>state.messages.findLast(m=>m.roleId===id&&m.sender==='user')||null,
    mutate,modelApi:api,now});
  t.after(()=>runtime.close());
  let serial=0;
  const add=(sender,content,extra={})=>{const message={id:'context-'+(++serial),roleId,sender,type:'text',content,status:'sent',createdAt:serial,...extra};state.messages.push(message);revision++;return message;};
  const send=text=>{const message=add('user',text,{status:'pending'});runtime.enqueue(roleId,message.id);return message;};
  return {runtime,state:()=>state,roleId,otherId,reads,pointReads,writes,requests,api,config,add,send,getMetadata};
}

test('first real chat stays within one role and preserves a complete 50-turn window plus a consecutive user burst',async t=>{
  const f=fixture(t);
  for(let i=0;i<100;i++){f.add('user','旧问题-'+i);f.add('assistant','旧回答-'+i);f.add('user','别的好友私事',{roleId:f.otherId});}
  const burst=[];for(let i=0;i<90;i++)burst.push(f.add('user','连续消息-'+i,{status:'pending'}));
  for(const item of burst)f.runtime.enqueue(f.roleId,item.id);await until(()=>!f.runtime.isBusy(f.roleId));
  const text=JSON.stringify(f.requests[0].messages);
  assert.ok(!text.includes('别的好友私事'));assert.ok(!text.includes('旧问题-50\\n'));assert.ok(text.includes('旧问题-51'));
  for(let i=0;i<90;i++)assert.ok(text.includes('连续消息-'+i+'\\n<message_time>'));
  assert.ok(f.state().messages.filter(m=>burst.some(b=>b.id===m.id)).every(m=>m.status==='sent'));
  assert.equal(f.state().messages.at(-1).content,'已收到。');assert.ok(f.reads.every(read=>read.roleId===f.roleId&&read.kind==='context'));
  assert.ok(f.writes.every(options=>options?.messages===false||options?.messages?.ids||options?.messages?.append));
});

test('an explicit quote can read older history in the same role without a global snapshot',async t=>{
  const f=fixture(t),original=f.add('user','很早以前的黄铜钥匙');
  f.add('assistant','钥匙先收好');for(let i=0;i<80;i++){f.add('user','后来问题'+i);f.add('assistant','后来回答'+i);}
  let calls=0;
  f.api.call=async(s,req)=>{f.requests.push(req);if(++calls===1)return {message:{content:null,tool_calls:[{id:'old-quote',type:'function',function:{name:'reply_quote',arguments:JSON.stringify({messageId:original.id,text:'那把钥匙我记得。'})}}]},model:f.config,modelId:f.config.id};return {message:{content:''},model:f.config,modelId:f.config.id};};
  f.send('引用之前那把钥匙');await until(()=>!f.runtime.isBusy(f.roleId));
  const quoted=f.state().messages.find(m=>m.meta?.quote?.messageId===original.id);
  assert.ok(quoted);assert.equal(quoted.content,'那把钥匙我记得。');assert.ok(f.pointReads.some(read=>read.roleId===f.roleId&&read.messageId===original.id));assert.ok(f.reads.every(read=>read.kind!=='history'));
  assert.ok(f.reads.every(read=>read.roleId===f.roleId));
});

test('a short memory view and precise fresh counts skip reflection before its original message threshold',async t=>{
  const f=fixture(t,{memory:true});R.apply(f.state(),'memory',{extractEveryRounds:10,useEmbedding:false});
  for(let i=0;i<100;i++){f.add('user','积存对话'+i);f.add('assistant','积存回复'+i);}
  f.state().engine.data.memory.lastExtractedAt={[f.roleId]:f.state().messages.at(-1).createdAt};
  f.send('今天继续聊');await until(()=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy);
  assert.equal(f.requests.length,1);assert.ok(f.reads.every(read=>read.kind!=='history'));assert.ok(!f.reads.some(read=>read.kind==='memory'));assert.equal(f.state().engine.data.memory.cursors[f.roleId].roundsSinceExtract,1);
});

test('after idle the threshold reply reflects only the oldest 24 rows of a large backlog',async t=>{
  let at=Date.now();
  const f=fixture(t,{memory:true,now:()=>at});R.apply(f.state(),'memory',{extractEveryRounds:10,useEmbedding:false});
  for(let i=0;i<100;i++){f.add('user',i?'积存对话'+i:'我每天给阳台的茉莉浇水');f.add('assistant','积存回复'+i);}
  f.state().engine.data.memory.cursors={[f.roleId]:{roundsSinceExtract:9}};
  f.api.call=async(s,req)=>{f.requests.push(req);const reflecting=req.messages[0].content.includes('长期记忆提炼器');if(reflecting)assert.equal(s.messages.length,24);return {message:{content:reflecting?JSON.stringify({memories:['每天给阳台的茉莉浇水'],profileUpdates:[]}):'已收到。'},model:f.config,modelId:f.config.id};};
  f.send('今天继续聊');await until(()=>!f.runtime.isBusy(f.roleId)&&!f.runtime.backgroundBusy);
  assert.equal(f.requests.length,1);
  at+=29999;await f.runtime.tick();assert.ok(!f.reads.some(read=>read.kind==='memory'));
  at++;await f.runtime.tick();await until(()=>!f.runtime.backgroundBusy);
  assert.deepEqual(f.requests.map(req=>req.usagePurpose||req.purpose),['chat','compress','memory']);
  assert.ok(f.reads.every(read=>read.kind!=='history'));
  assert.match(f.requests[2].messages[1].content,/我每天给阳台的茉莉浇水/);
  assert.equal(f.state().engine.data.memory.lastExtracted[f.roleId],24);assert.equal(f.state().engine.data.memory.cursors[f.roleId].backlog,true);
  assert.ok(f.state().memories.some(card=>card.content==='每天给阳台的茉莉浇水'));
});
