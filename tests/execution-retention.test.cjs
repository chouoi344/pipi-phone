'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs'),E=require('../lib/engine/execution.cjs'),H=require('../lib/engine/tool-history.cjs'),A=require('../lib/engine/actions.cjs'),R=require('../lib/engine/registry.cjs');
const now=Date.now(),day=86400000;
function fixture(){const s=S.initial();S.apply(s,'role.save',{name:'执行清理'});return {s,roleId:s.roles[0].id};}
function run(s,roleId,id,age=8*day,extra={}){return Object.assign(E.start(s,{id,roleId,now:now-age}),{status:'completed',...extra});}
test('pruning removes expired runs, actions and tool blocks and backup restores',()=>{
 const {s,roleId}=fixture(),m=S.message(s,S.role(s,roleId),'user','你好'),old=run(s,roleId,'old'),fresh=run(s,roleId,'fresh',day);old.targetId=fresh.targetId=m.id;
 for(const r of [old,fresh]){H.begin(s,roleId,m.id,r.id,{tool_calls:[{id:r.id,type:'function',function:{name:'send_transfer',arguments:'{"amountYuan":1}'}}]});E.data(s).actions.push({id:r.id,runId:r.id,roleId,name:'send_transfer',status:'completed',at:now,result:{ok:true}});}
 const wallet=structuredClone(s.wallet);E.pruneHistory(s,now);
 assert.deepEqual(Object.keys(E.data(s).runs),['fresh']);assert.deepEqual(E.data(s).actions.map(a=>a.id),['fresh']);assert.deepEqual(E.data(s).history[m.id].blocks.map(b=>b.runId),['fresh']);assert.deepEqual(s.wallet,wallet);
 assert.doesNotThrow(()=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s));
});
test('pruning protects delivery, photos, running and retryable targets',()=>{
 const {s,roleId}=fixture();
 const extras=[{status:'running'},{resumeDelivery:true},{deliveryItems:[{id:'todo'}],deliveryCursor:0},{pendingActionMessages:[{}]},{segments:['a'],delivered:0},{photoJobs:[{status:'pending'}]}];
 for(const [i,extra] of extras.entries())run(s,roleId,'keep'+i,8*day,extra);
 for(const status of ['error','pending']){const m=S.message(s,S.role(s,roleId),'user',status,'text',{status});run(s,roleId,status,8*day,{targetId:m.id});}
 const external=run(s,roleId,'external',8*day,{targetId:'db-message'});const seen=[];
 E.pruneHistory(s,now,(r,id)=>{seen.push([r,id]);return id==='db-message'?{status:'error'}:s.messages.find(m=>m.roleId===r&&m.id===id);});
 assert.equal(Object.keys(E.data(s).runs).length,9);assert.ok(seen.some(([r,id])=>r===roleId&&id===external.targetId));
});
test('pruning keeps newest 200 eligible runs within 7 days',()=>{const {s,roleId}=fixture();for(let i=0;i<201;i++)run(s,roleId,'run'+i,201-i);E.pruneHistory(s,now);assert.equal(Object.keys(E.data(s).runs).length,200);assert.equal(E.data(s).runs.run0,undefined);assert.ok(E.data(s).runs.run200);});
test('retry after pruning charges the virtual wallet once',async()=>{
 const {s,roleId}=fixture(),m=S.message(s,S.role(s,roleId),'user','给我转一元','text',{status:'error'});run(s,roleId,'retry',8*day,{status:'failed',targetId:m.id});
 const ctx={getState:()=>s,roleId,executionId:'retry',mutate:fn=>({value:fn(s)})},args={amountYuan:1};
 const perform=()=>ctx.mutate(state=>A.transfer(state,roleId,{amountCents:100,type:'transfer'},'assistant',R.values(state,'actions'))).value;
 const before=s.wallet.roleBalances[roleId];await E.execute('send_transfer',args,ctx,perform);E.pruneHistory(s,now);m.status='pending';await E.execute('send_transfer',args,ctx,perform);
 assert.equal(s.wallet.roleBalances[roleId],before-100);assert.equal(s.wallet.transactions.length,1);
});
test('server startup prunes expired runs persisted in metadata',async()=>{
 const {s,roleId}=fixture(),dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-execution-retention-'));run(s,roleId,'old');
 const app=require('../server.cjs').createApp({dataDir,initialState:()=>s});try{const stored=JSON.parse(app.db.prepare('SELECT json FROM app WHERE id=1').get().json);assert.equal(stored.engine.data.execution.runs.old,undefined);}finally{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});}
});
