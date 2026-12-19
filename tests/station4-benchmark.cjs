// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// node --expose-gc tests/station4-benchmark.cjs
// Same fixture on the pre-migration server and the indexed path. Time one
// history lookup, excluding generation, networking, external delivery. Photo measurements include availability rechecks.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const S=require('../lib/state.cjs'),U=require('../lib/engine/usage.cjs'),A=require('../lib/engine/actions.cjs');
const Photos=require('../lib/engine/photo-actions.cjs'),Runtime=require('../lib/engine/runtime.cjs'),{createApp}=require('../server.cjs');
async function run(){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'station4-perf-')),now=Date.now();
  const state=S.initial();S.apply(state,'role.save',{name:'隔离好友'});S.defaults(state);
  const roleId=state.roles[0].id;
  const ai=state.settings.ai;
  ai.sources.push({id:'test-image',name:'隔离',kind:'image',key:'synthetic',baseUrl:'http://127.0.0.1:1/v1'});
  ai.models.push({id:'test',kind:'image',sourceId:'test-image',model:'mock',capabilities:[]});
  ai.assign.image='test';
  const image=require('../lib/media-store.cjs').saveImage(dir,'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=');
  delete state.engine.usageTotals;
  state.engine.usage=Array.from({length:20000},(_,i)=>({at:now-i,modelId:'m',model:'x',purpose:'chat',inputTokens:1,outputTokens:2,success:true,estimated:false})).reverse();
  state.engine.data.memory.forgetMarkers={[roleId]:{secret:{content:'SENTINEL',term:'SENTINEL',active:true,version:1}}};
  let runtime,app;
  const create=Runtime.create;
  Runtime.create=options=>{runtime=options;return create(options);};
  try{
    app=createApp({dataDir:dir,mediaTimers:false,initialState:()=>state,host:'127.0.0.1',port:0,providerUrlAllowlist:['http://127.0.0.1:1/v1']});
    const {db}=app,origin='http://127.0.0.1:'+(await app.listen()).port;
    const setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({password:require('node:crypto').randomUUID(),displayName:'隔离'})});
    assert.equal(setup.status,200);await setup.json();
    const headers={Cookie:setup.headers.get('set-cookie').split(';')[0]};
    const sync=async cursor=>await (await fetch(origin+'/api/sync'+(cursor?'?cursor='+cursor:''),{headers:{...headers,'X-Pipi-Engine-Parts':'1'}})).json();
    const bytes=x=>Buffer.byteLength(JSON.stringify(x)),metrics={processors:os.availableParallelism()};
    let meta=runtime.getMetadata();
    const reset=await sync();
    metrics.publicBytes=bytes(S.publicState(meta));metrics.resetBytes=bytes(reset);
    runtime.mutate(s=>{s.engine.data.execution.testRevision=1;s.engine.data.memory.forgetRevisions={[roleId]:1};},{messages:false});
    const delta=await sync(reset.cursor);assert.equal(delta.mode,'delta');metrics.deltaBytes=bytes(delta);
    const times=[];
    const summaryTimes=[];
    if(runtime.targetRows)for(let i=0;i<5;i++){
      const at=performance.now(),report=U.report(meta,{now,range:'7',limit:0});
      summaryTimes.push(performance.now()-at);assert.equal(report.summary.count,20000);
    }
    if(summaryTimes.length)metrics.summaryMedianMs=+summaryTimes.sort((a,b)=>a-b)[2].toFixed(3);
    for(let i=0;i<5;i++){
      const at=performance.now(),report=U.report(meta,{now,range:'7'});
      times.push(performance.now()-at);assert.equal(report.summary.count,20000);
    }
    metrics.reportMedianMs=+times.sort((a,b)=>a-b)[2].toFixed(2);
    const insert=db.prepare('INSERT INTO messages(id,role_id,sender,type,status,created_at,has_image,json) VALUES(?,?,?,?,?,?,?,?)');
    db.exec('BEGIN');
    for(let i=0;i<100000;i++){
      const m={id:'m'+i,roleId,sender:'user',type:i===0?'image':'text',status:'sent',createdAt:now-100000+i,content:i===0?image:'普通消息'+i};
      insert.run(m.id,roleId,m.sender,m.type,m.status,m.createdAt,i===0?1:0,JSON.stringify(m));
    }
    db.exec('COMMIT');
    // Include a real message delta against the same 20k ledger.
    const head=await sync();
    runtime.mutate(s=>{
      s.engine.data.execution.testRevision=2;
      s.messages[0].content='最新消息';
    },{messages:{ids:['m99999']}});
    const chat=await sync(head.cursor);
    assert.equal(chat.changes.upsertMessages.length,1);metrics.chatBytes=bytes(chat);
    let queries=0,rows=0;
    const prepare=db.prepare.bind(db);
    // Count visited message records, including those rejected after the
    // index seek. Not a count of B-tree nodes, opcodes or metadata reads.
    db.function('visit_message',()=>{rows++;return 1;});
    db.prepare=sql=>{
      if(/\bFROM messages\b.*?\bWHERE\b/is.test(sql)&&!sql.includes('count(*)')){
        queries++;sql=sql.replace(/\bWHERE\b/i,'WHERE visit_message() AND');
      }
      return prepare(sql);
    };
    for(const name of ['select_message_targets','edit','album_reuse']){
      global.gc?.();const rss=process.memoryUsage().rss;
      rows=queries=0;const at=performance.now();
      const indexed=!!runtime.targetRows;
      const view=indexed?runtime.getMetadata():runtime.readRoleState(roleId);
      const ctx={roleId,dataDir:dir,getState:()=>view,targetRows:runtime.targetRows,getRoleMessage:runtime.getRoleMessage,
        startPhoto:()=>({pending:true}),mutate:fn=>({value:fn({...view,messages:[]})})};
      if(name==='select_message_targets'){
        const result=A.readMessageTargets(A.messageTargetTool(['reply_quote']),{action:'reply_quote'},ctx);
        assert.equal(result.messages.length,8);
      }else{
        const result=await Photos.execute({mode:name,messageId:'m0',description:'改成蓝色'},ctx);
        assert.equal(name==='edit'?result.pending:result.resent,true);
      }
      metrics[name]={queries,rows,ms:+(performance.now()-at).toFixed(2),rssDeltaMiB:+((process.memoryUsage().rss-rss)/1048576).toFixed(2),peakMiB:+(process.resourceUsage().maxRSS/1024).toFixed(2)};
      if(indexed){assert.ok(queries>0&&queries<=3);assert.equal(rows,name==='select_message_targets'?9:name==='edit'?2:3);}
    }
    console.log(JSON.stringify(metrics));
    if(runtime.targetRows){assert.ok(metrics.publicBytes<50000&&metrics.deltaBytes<2000&&metrics.chatBytes<2000);assert.doesNotMatch(JSON.stringify([reset,delta]),/SENTINEL/);}
  }finally{Runtime.create=create;await app?.close();fs.rmSync(dir,{recursive:true,force:true});}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
