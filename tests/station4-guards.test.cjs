// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const S=require('../lib/state.cjs'),U=require('../lib/engine/usage.cjs'),T=require('../lib/engine/time.cjs');
const Runtime=require('../lib/engine/runtime.cjs'),R=require('../lib/engine/registry.cjs'),Memory=require('../lib/engine/memory-store.cjs');
const {createApp}=require('../server.cjs'),Sync=require('../public/state-sync.js');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const vault='不得公开的紫色山茶七号',term='隐藏哨兵紫苑',day=86400000;
const row=(id,at)=>({eventId:'call-'+id,at,modelId:'one',model:'示例',purpose:'chat',success:true,inputTokens:1,outputTokens:2,estimated:false});
const clean=value=>assert.doesNotMatch(JSON.stringify(value),/紫色山茶七号|隐藏哨兵紫苑|forgetMarkers|usageDaily|usageProcessed|"usage":\[/);
function account(){
  const s=S.initial();S.apply(s,'role.save',{name:'隔离好友',momentsAutoEnabled:false,outreachEnabled:false});
  s.messages=[];return s;
}
function folder(t,stop){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'station4-'));
  t.after(async()=>{await stop?.();Memory.close(dir);assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  return dir;
}
async function fixture(t,state=account(),providerUrlAllowlist=[]){
  const dir=folder(t,()=>app?.close());
  let app,runtime,origin,cookie='',csrf='';
  const create=Runtime.create;
  t.mock.method(Runtime,'create',options=>{runtime=options;return create(options);});
  const call=async(route,body,headers={})=>{
    const binary=Buffer.isBuffer(body);
    const payload=binary?body:JSON.stringify(body);
    const request=async()=>{
      const res=await fetch(origin+route,{method:body===undefined?'GET':'POST',headers:{Origin:origin,Cookie:cookie,'X-CSRF-Token':csrf,
        'Content-Type':binary?'application/x-tar':'application/json',...headers},body:payload});
      if(res.headers.has('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];
      const value=route.includes('/download?')?Buffer.from(await res.arrayBuffer()):await res.json();
      if(value.csrfToken)csrf=value.csrfToken;
      return {status:res.status,value};
    };
    const {status,value}=route==='/api/restore'||route==='/api/restore/tar'?await restoreWhenIdle(request):await request();
    assert.equal(status,200,route+' '+value.error);return value;
  };
  async function start(){
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,initialState:()=>state,mediaTimers:false,providerUrlAllowlist});
    origin='http://127.0.0.1:'+(await app.listen()).port;
    if(!cookie)await call('/api/setup',{password:crypto.randomUUID(),displayName:'隔离'});
    await call('/api/status');
  }
  await start();
  return {dir,call,restart:async()=>{await app.close();await start();},get db(){return app.db;},get live(){return runtime;}};
}
test('C12 20050 distinct events across midnight, rollback, retry, JSON/TAR restore, restart and replay',async t=>{
  const s=account(),f=await fixture(t,s),today=T.dayKey(Date.now()),midnight=T.resolveLocal(today,'00:00','Asia/Shanghai');
  const add=(a,b,crash=false)=>f.live.mutate(st=>{
    for(let i=a;i<b;i++)U.record(st,row(i,midnight+i-10025),midnight+11000);
    if(crash)throw Error('injected rollback');
  },{messages:false});
  const count=table=>f.db.prepare('SELECT count(*) n FROM '+table).get().n;
  add(0,10000);
  assert.throws(()=>add(10000,10500,true),/injected rollback/);
  assert.equal(count('usage_seen'),10000);assert.equal(f.live.getMetadata().engine.usageTotals.summary.count,10000);
  await f.restart();
  add(0,20050);
  const check=async()=>{
    assert.equal(count('usage_seen'),20050);assert.equal(count('usage_log'),20000);
    const engine=f.live.getMetadata().engine;
    assert.deepEqual(engine.usage,[]);assert.equal(engine.usageProcessed,undefined);
    assert.deepEqual(Object.values(engine.usageDaily).map(a=>a[0].count),[10025,10025]);
    for(const range of ['all','1','7','15','30']){
      const report=await f.call('/api/engine/usage?range='+range+'&limit=0');
      assert.equal(report.summary.count,range==='1'?10025:20050);
      assert.equal(report.summary.totalTokens,report.summary.count*3);
      assert.equal(report.models[0].count,report.summary.count);
      assert.deepEqual(report.trend.map(x=>x.count),[0,0,0,0,0,10025,10025]);
      assert.deepEqual(report.logs,{items:[],limit:0});
    }
    const {logs}=await f.call('/api/engine/usage?limit=3&offset=2');
    assert.equal(logs.total,20000);assert.equal(logs.nextOffset,5);
    assert.deepEqual(logs.items.map(x=>x.at),[10022,10021,10020].map(n=>midnight+n));
  };
  await check();
  const json=await f.call('/api/backup');
  assert.equal(json.state.engine.usage.length,20000);assert.equal(json.state.engine.usageProcessed.length,20050);
  const {token}=await f.call('/api/backup/prepare',{includeKeys:false,includeMedia:true});
  const tar=await f.call('/api/backup/download?token='+token);
  for(const snapshot of [json,tar]){
    const restore=async()=>Buffer.isBuffer(snapshot)?f.call('/api/restore/tar',snapshot):f.call('/api/restore',{backup:snapshot,confirm:true});
    clean(await restore());await f.restart();clean(await restore());
    add(0,60);await check();
  }
});
test('C12 legacy rows with identical timestamps are distinct, existing totals are never projected onto lost dates',async t=>{
  const s=account(),now=Date.now(),one=row('same',now);
  delete one.eventId;
  s.engine.usage=[one,{...one},row(7,now),row(7,now)];
  delete s.engine.usageTotals;
  const legacy=S.backupState(s);delete legacy.engine.usageTotals;
  const f=await fixture(t);
  const upload=()=>f.call('/api/restore',{backup:{format:'pipi-phone',version:1,state:legacy},confirm:true});
  await upload();await f.restart();await upload();
  assert.equal((await f.call('/api/engine/usage')).summary.count,3);
  const archive=await f.call('/api/backup');
  delete archive.state.engine.usageDaily;delete archive.state.engine.usageProcessed;
  archive.state.engine.usage=archive.state.engine.usage.slice(-1);
  await f.call('/api/restore',{backup:archive,confirm:true});
  const report=await f.call('/api/engine/usage');
  assert.equal(report.summary.count,3);assert.equal(report.trend.at(-1).count,1);
  assert.equal(report.logs.total,1);
  f.db.prepare("DELETE FROM meta WHERE key='usageLedgerV1'").run();
  await f.restart();
  f.live.mutate(st=>U.record(st,row(7,now)),{messages:false});
  const replay=await f.call('/api/engine/usage');
  assert.equal(replay.summary.count,3);assert.equal(replay.logs.total,1);
});
test('C12 custom business zone keeps both repeated autumn hours and discards only expired details',async t=>{
  const s=account();s.settings.timezone='America/Los_Angeles';
  const f=await fixture(t,s),now=Date.parse('2026-11-01T10:30:00Z');
  const events=[now-91*day,Date.parse('2026-11-01T06:59:59Z'),Date.parse('2026-11-01T08:30Z'),Date.parse('2026-11-01T09:30Z')];
  for(let i=0;i<2;i++)f.live.mutate(st=>events.forEach((at,id)=>U.record(st,row(id,at),now)),{messages:false});
  const state=f.live.getMetadata(),report=U.report(state,{now,range:'1'});
  assert.equal(report.summary.count,2);assert.equal(report.logs.total,2);
  assert.deepEqual(report.trend.slice(-2).map(d=>d.count),[1,2]);
  const all=U.report(state,{now});
  assert.equal(all.summary.count,4);assert.equal(all.logs.total,3);
  assert.equal(f.db.prepare('SELECT count(*) n FROM usage_seen').get().n,4);
});
test('C13 private markers stay on management, full archive and pairing paths, omission preserves local policy',async t=>{
  const s=account(),id=s.roles[0].id,f=await fixture(t,s);
  const start=await f.call('/api/sync');
  f.live.mutate(st=>{
    Memory.upsertCard(f.dir,st,id,{id:'private-card',content:vault,origin:'auto'});
    Memory.mergeMarker(f.dir,st,id,{active:true,content:vault,term,version:2});
  },{messages:false});
  const current=f.live.getMetadata(),marker=st=>st.engine.data.memory.forgetMarkers[id][Memory.factHash(vault)];
  const publicState=S.publicState(current);clean(publicState);clean(await f.call('/api/state'));clean(await f.call('/api/sync'));
  const delta=await f.call('/api/sync?cursor='+start.cursor,undefined,{'X-Pipi-Engine-Parts':'1'});
  clean(delta);assert.equal(delta.mode,'delta');assert.equal(delta.changes.engine.memory.forgetRevisions[id],1);
  assert.equal(delta.changes.replace.engine,undefined);
  clean(await f.call('/api/action',{type:'role.save',payload:{id,remark:'普通保存'}},{'X-Pipi-State-Mode':'delta','X-Pipi-Sync-Cursor':delta.cursor}));
  const archive=await f.call('/api/backup');
  assert.equal(marker(archive.state).term,term);
  assert.equal((await f.call('/api/engine/memory/state?status=archived&roleId='+id)).cards[0].content,vault);
  const partial=structuredClone(archive);delete partial.state.engine.data.memory.forgetMarkers;
  assert.deepEqual(marker(S.validateBackup(partial,current)),marker(current));
  await f.call('/api/restore',{backup:archive,confirm:true});await f.restart();
  f.live.mutate(st=>Memory.mergeMarker(f.dir,st,id,{content:vault,active:false,version:2}),{messages:false});
  assert.deepEqual(marker(f.live.getMetadata()),marker(current));
});
test('C24 multi-revision domain journal, stale cursor recovery, cold reset and legacy reader agree',async t=>{
  const limits=require('../lib/request-limits.cjs'),createLimits=limits.create;
  let elapsed=0;
  t.mock.method(limits,'create',()=>createLimits({now:()=>elapsed}));
  const s=account(),id=s.roles[0].id,f=await fixture(t,s);
  let misalign=false;
  const client=Sync.create({paged:true,request:async(route,options)=>{
    const value=await f.call(route,undefined,options.headers);
    clean(value);
    if(misalign&&value.mode==='delta'){misalign=false;value.fromRevision++;}
    return value;
  }});
  await client.refresh();
  const cursor=client.headers()['X-Pipi-Sync-Cursor'];
  f.live.mutate(st=>{st.engine.data.memory.forgetRevisions={[id]:9};st.engine.data.execution.private='x'.repeat(100000);},{messages:false});
  f.live.mutate(st=>U.record(st,row(1,Date.now())),{messages:false});
  f.live.mutate(st=>{st.engine.data.schedule.days={[id]:{outfit:'春装'}};},{messages:false});
  const patch=await f.call('/api/sync?cursor='+cursor,undefined,client.headers());
  assert.deepEqual(Object.keys(patch.changes.engine).sort(),['memory','schedule','usageSummary']);
  assert.ok(JSON.stringify(patch).length<1500);
  const legacy=await f.call('/api/sync?cursor='+cursor);
  const expected=(await f.call('/api/state')).engine;
  assert.deepEqual(legacy.changes.replace.engine,expected);assert.deepEqual((await client.refresh()).state.engine,expected);
  f.live.mutate(st=>{delete st.engine.data.schedule.days;},{messages:false});
  elapsed+=3000; // Allow the extra T2 read for recovery from a stale cursor.
  misalign=true;assert.deepEqual((await client.resume()).state.engine,(await f.call('/api/state')).engine);
  await f.restart();assert.deepEqual((await client.resume()).state.engine,(await f.call('/api/state')).engine);
});
test('B18 B01 SQL permission checks, forgotten snippets, stable cursor, expired and cross-role images',async t=>{
  const s=account(),r=s.roles[0],id=r.id;
  S.apply(s,'role.save',{name:'不同会话'});
  const other=s.roles[1],at=Date.now(),png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWVQAAAAASUVORK5CYII=';
  const image=S.message(s,r,'user',png,'image',{meta:{caption:'旧图'}});
  for(let i=0;i<12;i++)S.message(s,r,'user','测试'+i,'text',{createdAt:at});
  for(let i=0;i<12;i++)S.message(s,r,'user',vault);
  S.message(s,r,'user','','voice',{meta:{transcript:vault}});
  S.message(s,r,'assistant','过期撤回','text',{createdAt:at-130000});
  const recall=S.message(s,r,'assistant','正常撤回');
  const secret=S.message(s,r,'user',png,'image',{meta:{caption:vault}});
  const outside=S.message(s,other,'user',png,'image');
  s.engine.data.memory.forgetMarkers={[id]:{key:{content:vault,active:true,term:vault,version:1}}};
  const f=await fixture(t,s),ctx={roleId:id,dataDir:f.dir,targetRows:f.live.targetRows,getRoleMessage:f.live.getRoleMessage,getState:f.live.getMetadata,
    mutate:fn=>f.live.mutate(fn,{messages:{append:true}})};
  const execute=(name,args)=>R.executeTool(name,args,ctx);
  const page=(args={})=>execute('select_message_targets',{action:'reply_quote',...args});
  const first=await page();assert.equal(first.messages.length,8);clean(first);
  const next=await page({before:first.nextBefore});assert.equal(next.messages.length,5);clean(next);
  assert.equal(new Set([...first.messages,...next.messages].map(m=>m.messageId)).size,13);
  assert.deepEqual((await page({query:vault})).messages,[]);
  assert.deepEqual((await page({action:'recall_message'})).messages.map(m=>m.messageId),[recall.id]);
  assert.deepEqual((await page({action:'send_photo'})).messages.map(m=>m.messageId),[image.id]);
  await assert.rejects(page({before:outside.id}),/定位/);
  const reuse=messageId=>execute('send_photo',{mode:'album_reuse',messageId});
  await assert.rejects(reuse(secret.id));await assert.rejects(reuse(outside.id));
  assert.equal((await reuse(image.id)).resent,true);
});
test('C23 startup replays both WALs, protects outbox, restore, receipt, partial upload, pairing and unknown files',async t=>{
  const dir=folder(t),media=path.join(dir,'media');
  const start=()=>createApp({dataDir:dir,mediaTimers:false,providerUrlAllowlist:[]});
  const initial=start();await initial.close();fs.mkdirSync(media,{recursive:true});
  const files={};
  for(const [i,key] of ['orphan','memory','receipt','outbox','restore','recent','linked','message','spool'].entries()){
    const name=String(i).repeat(64)+'.png',file=path.join(media,'.'+name+'.abcdef012345.tmp');
    files[key]=name;fs.writeFileSync(file,key);
    if(key!=='recent')fs.utimesSync(file,new Date(0),new Date(0));
    if(key==='linked')fs.linkSync(file,path.join(dir,'other-link'));
  }
  for(const name of ['.upload-'+'a'.repeat(24)+'.tmp','unidentified.tmp','a'.repeat(64)+'.png']){
    const file=path.join(media,name);fs.writeFileSync(file,'keep');fs.utimesSync(file,new Date(0),new Date(0));
  }
  fs.writeFileSync(path.join(dir,'.phone-media.resume'),'in flight');
  fs.mkdirSync(path.join(dir,'.image-receipts'));
  fs.writeFileSync(path.join(dir,'.image-receipts','f'.repeat(64)),'/api/media/'+files.spool);
  const restore=path.join(dir,'.streaming-backup','restore-partial');
  fs.mkdirSync(restore);fs.writeFileSync(path.join(restore,'promote.json'),JSON.stringify([{name:files.restore}]));
  const before=fs.readdirSync(media);
  const child=require('node:child_process').spawnSync(process.execPath,['-e',[
    "const {DatabaseSync}=require('node:sqlite'),db=new DatabaseSync('pipi.sqlite'),mem=new DatabaseSync('memory.sqlite'),f=JSON.parse(process.argv[1]);",
    "for(const d of [db,mem])d.exec('PRAGMA journal_mode=WAL;PRAGMA wal_autocheckpoint=0');",
    "db.prepare(\"UPDATE app SET json=json_set(json,'$.engine.data.imageReceipt',?)\").run(f.receipt);",
    "db.exec('CREATE TABLE IF NOT EXISTS local_outbox(scope TEXT,role TEXT,id TEXT,stamp TEXT,json TEXT,PRIMARY KEY(scope,role,id))');",
    "db.prepare('INSERT INTO local_outbox VALUES(?,?,?,?,?)').run('s','r','p','a',JSON.stringify({image:f.outbox}));",
    "db.prepare('INSERT INTO messages(id,role_id,sender,type,status,created_at,json) VALUES(?,?,?,?,?,?,?)').run('m','r','user','image','sent',1,JSON.stringify({content:f.message}));",
    "mem.prepare('INSERT INTO lm_profiles(role_id,basic_json,updated_at) VALUES(?,?,1)').run('r',JSON.stringify({name:f.memory}));process.exit(0);"
  ].join('\n'),JSON.stringify(files)],{cwd:dir,windowsHide:true});
  assert.equal(child.status,0,String(child.stderr));
  for(const db of ['pipi','memory'])assert.ok(fs.statSync(path.join(dir,db+'.sqlite-wal')).size>0);
  const app=start();try{
    assert.deepEqual(fs.readdirSync(media),before.filter(file=>!file.includes(files.orphan)));
    assert.ok(fs.existsSync(path.join(restore,'promote.json')));
    assert.ok(fs.existsSync(path.join(dir,'.phone-media.resume')));
    assert.equal(app.db.prepare('PRAGMA quick_check').get().quick_check,'ok');
    const memory=new DatabaseSync(path.join(dir,'memory.sqlite'));
    try{assert.equal(JSON.parse(memory.prepare('SELECT basic_json FROM lm_profiles').get().basic_json).name,files.memory);}finally{memory.close();}
  }finally{await app.close();}
});
test('C23 a pinned memory WAL leaves the stale candidate untouched until reconciliation succeeds',async t=>{
  const f=await fixture(t),dir=path.join(f.dir,'media');
  fs.mkdirSync(dir,{recursive:true});
  const candidate=path.join(dir,'.'+'d'.repeat(64)+'.png.123456789abc.tmp');
  fs.writeFileSync(candidate,'orphan');fs.utimesSync(candidate,new Date(0),new Date(0));
  const reconcile=()=>require('../lib/media-retention.cjs').reconcileStartup(f.db,f.dir,Date.now());
  const file=path.join(f.dir,'memory.sqlite'),pin=new DatabaseSync(file),writer=new DatabaseSync(file);
  try{
    pin.exec('BEGIN; SELECT * FROM lm_profiles');
    writer.prepare('INSERT INTO lm_profiles(role_id,basic_json,updated_at) VALUES(?,?,1)').run('mock','{}');
    assert.throws(reconcile,/检查点/);assert.ok(fs.existsSync(candidate));
  }finally{pin.close();writer.close();}
  reconcile();assert.equal(fs.existsSync(candidate),false);
});
test('C23 expired spool entries referenced by either chat or a Moments draft survive purge',t=>{
  const dir=folder(t),root=path.join(dir,'.image-receipts');
  fs.mkdirSync(root);
  const [chat,moment,expired]=['a','b','c'].map(ch=>ch.repeat(64));
  for(const id of [chat,moment,expired]){
    const file=path.join(root,id);fs.writeFileSync(file,'synthetic');fs.utimesSync(file,new Date(0),new Date(0));
  }
  require('../lib/image-receipt.cjs').purge(dir,{
    execution:{runs:{test:{photoJobs:[{shots:[{token:chat}]}]}}},
    lifeMoments:{records:{role:{draft:{imageReceipt:{token:moment}}}}}
  });
  assert.deepEqual(fs.readdirSync(root).sort(),[chat,moment]);
});

for(const prefix of ['提醒我','明天提醒我','提醒我明天'])test('R2 B01 SQLite second page, search, quote, task, replay and both model calls mask '+prefix,async t=>{
  const s=account(),r=s.roles[0],roleId=r.id,secret='用户喜欢青岚泡芙',note=prefix+secret;
  const config={id:'chat',kind:'chat',model:'test',capabilities:['text','tool_use'],maxContextTokens:128000};
  const original=S.message(s,r,'user',secret),prefixed=S.message(s,r,'user',note);
  for(let i=0;i<10;i++)S.message(s,r,'user','公开'+i);
  const target=S.message(s,r,'user','查看提醒');
  const scheduler=require('../lib/engine/scheduler.cjs');
  scheduler.add(s,roleId,{note,userRequested:false,schedule:{type:'once',at:Date.now()+3600000}});
  const history=require('../lib/engine/tool-history.cjs');
  const tool=(name,args,id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
  history.begin(s,roleId,prefixed.id,'earlier',{tool_calls:[tool('send_transfer',{amountYuan:1,note},'earlier')]});
  assert.match(JSON.stringify(history.messages(s,prefixed)),/青岚泡芙/);
  const f=await fixture(t,s);
  f.live.mutate(st=>{
    Memory.upsertCard(f.dir,st,roleId,{id:'pref-card',content:secret,origin:'manual'});
    Memory.setCardStatus(f.dir,st,roleId,'pref-card',{status:'forgotten',term:'青岚泡芙'});
  },{messages:false});
  const ctx={roleId,kind:'chat',targetId:target.id,dataDir:f.dir,targetRows:f.live.targetRows,getRoleMessage:f.live.getRoleMessage,
    getState:f.live.getState,scheduler,mutate:f.live.mutate};
  const run=(name,args)=>R.executeTool(name,args,ctx);
  const page=before=>run('select_message_targets',{action:'reply_quote',...(before?{before}:{})});
  const first=await page(),second=await page(first.nextBefore);
  const search=await run('select_message_targets',{action:'reply_quote',query:'青岚泡芙'});
  const list=await run('future_task',{action:'list'});
  const detail=await run('future_task',{action:'list',id:s.engine.jobs[0].id});
  const replay=history.messages(f.live.getState(),prefixed);
  const requests=[];
  await require('../lib/engine/pipeline.cjs').run({...ctx,tools:R.tools(f.live.getState(),r,config),executeTool:run,
    modelApi:{resolve:()=>config,call:async(_s,req)=>{
      requests.push(await req.prepareMessages(config,req.messages));
      const message=requests.length===1?{tool_calls:[tool('future_task',{action:'list'},'list'),
        tool('select_message_targets',{action:'reply_quote',query:note},'search')]}:{content:'已查看。'};
      return {model:config,modelId:'chat',message};
    }}});
  assert.equal(requests.length,2);assert.ok(first.nextBefore&&second.messages.length);
  for(const item of [second,search,list,detail,replay,...requests])assert.doesNotMatch(JSON.stringify(item),/青岚泡芙/);
  for(const {id,content} of [original,prefixed]){
    await assert.rejects(run('reply_quote',{messageId:id,text:'收到'}));
    assert.equal(f.live.getRoleMessage(roleId,id).content,content);
  }
  const redact=R.get('memory').forgottenRedactor(f.live.getState(),roleId,f.dir);
  for(const prefix of ['提醒我','请提醒我：','记得提醒我','麻烦你提醒我 ','下周五早上八点提醒我',
    '请提醒我今天下午3:30','一会儿帮我记一下','过会儿记得','到点提醒我','明早提醒我','提醒我2026年12月20日','今晚帮我记住']){
    assert.doesNotMatch(redact(prefix+secret,'user'),/青岚泡芙/);
    assert.equal(redact(prefix+'小明喜欢青岚泡芙','user'),prefix+'小明喜欢青岚泡芙');
  }
});

for(const whole of [false,true])for(const format of ['json','tar'])test((whole?'R2 C13 whole card ':'R1 C13 ')+format+' restore, restart and actual background embedding exclude forgotten cards',async t=>{
  const content=whole?'紫色山茶七号收在阁楼。风铃下藏着白鸽八号。':vault;
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  t.after(()=>{if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  const requests=[],mock=require('node:http').createServer(async(req,res)=>{
    const chunks=[];for await(const b of req)chunks.push(b);
    const body=JSON.parse(Buffer.concat(chunks));requests.push({url:req.url,body});
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(body.documents?{results:body.documents.map((_,index)=>({index,relevance_score:1}))}:
      {data:body.input.map((_,index)=>({index,embedding:[1,2]}))}));
  });
  await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));t.after(()=>mock.close());
  const baseUrl='http://127.0.0.1:'+mock.address().port+'/v1',s=account(),roleId=s.roles[0].id;
  R.apply(s,'memory',{enabled:true,useEmbedding:true,maxInjectCount:2});
  S.message(s,s.roles[0],'user',content);S.message(s,s.roles[0],'assistant','好的');S.message(s,s.roles[0],'user','记住咖啡馆');
  const f=await fixture(t,s,[baseUrl]);
  f.live.mutate(st=>{
    for(let i=0;i<(whole?1:8);i++)Memory.upsertCard(f.dir,st,roleId,{id:'hidden-'+i,content,origin:'manual'},{vector:i===0?[2,1]:null});
    for(let i=0;i<5;i++)Memory.upsertCard(f.dir,st,roleId,{id:'visible-'+i,content:'咖啡馆'+i,origin:'manual'});
  },{messages:false});
  // The older exporter emitted no forgetMarkers field in either container.
  const backupState=S.backupState;
  t.mock.method(S,'backupState',(...args)=>{
    const backup=backupState(...args);delete backup.engine.data.memory.forgetMarkers;return backup;
  });
  const archive=await f.call('/api/backup');
  assert.equal(Object.hasOwn(archive.state.engine.data.memory,'forgetMarkers'),false);
  const tar=format==='tar'?await f.call('/api/backup/download?token='+(await f.call('/api/backup/prepare',{includeKeys:false,includeMedia:true})).token):null;
  if(whole){
    const command='忘掉'+content.replaceAll('。','');
    const target=f.live.mutate(st=>S.message(st,st.roles[0],'user',command,'text',{status:'pending'})).value;
    const outcome=await R.executeTool('forget_memory',{keyword:content},{...f.live,roleId,dataDir:f.dir,kind:'chat',targetId:target.id});
    assert.equal(outcome.forgotten,true);
    const hidden=Memory.exportBackup(f.dir,f.live.getState()).cards.find(row=>row.id==='hidden-0');
    assert.equal(hidden.vector_json,'');assert.equal(hidden.vector_key,'');
  }else f.live.mutate(st=>Memory.mergeMarker(f.dir,st,roleId,{content,active:true,term,version:1}),{messages:false});
  if(tar)await f.call('/api/restore/tar',tar);else await f.call('/api/restore',{backup:archive,confirm:true});
  await f.restart();
  const ai=(await f.call('/api/state')).settings.ai;
  for(const kind of ['embedding','rerank']){
    ai.sources.push({id:kind,kind,name:kind,baseUrl,key:'test-only',builtin:false});
    ai.models.push({id:kind,sourceId:kind,kind,model:'mock-'+kind,capabilities:[],extraBody:{}});
    ai.assign[kind]=kind;
  }
  await f.call('/api/engine/models',{ai});
  await new Promise(resolve=>setTimeout(resolve,3200));
  const state=f.live.getState(),policy=R.get('memory');
  assert.ok(state.engine.data.memory.forgetMarkers[roleId][Memory.factHash(content)].active);
  assert.ok(requests.some(q=>q.url.endsWith('/embeddings')),JSON.stringify(requests));
  clean(requests);assert.match(JSON.stringify(requests),/咖啡馆/);
  const vectors=Memory.getVectors(f.dir,state,['hidden-0','visible-0'],policy.embeddingIdentity(state),2);
  assert.deepEqual(vectors,{'visible-0':[1,2]});
  const cards=Memory.exportBackup(f.dir,state).cards;
  assert.ok(cards.filter(row=>row.id.startsWith('hidden-')).every(row=>!row.vector_json&&!row.vector_key));
  assert.equal(cards.filter(row=>row.id.startsWith('visible-')&&row.vector_json).length,5);
  const recall=await policy.recallForPrompt(state,roleId,whole?'咖啡馆':vault+'。咖啡馆',{dataDir:f.dir});
  assert.ok(requests.some(q=>q.url.endsWith('/rerank')));assert.match(JSON.stringify(recall.cards),/咖啡馆/);
  if(whole){
    const second=await policy.recallForPrompt(state,roleId,content,{dataDir:f.dir});
    assert.match(JSON.stringify(second.cards),/咖啡馆/);clean(second.cards);
  }
  const ctx={...f.live,roleId,dataDir:f.dir};
  const result=await R.executeTool('recall_memory',{query:'咖啡馆'},ctx);
  assert.ok(result.count>0);
  const config={id:'chat',kind:'chat',model:'test',capabilities:['text','tool_use'],maxContextTokens:128000};
  const chats=[];
  await require('../lib/engine/pipeline.cjs').run({...ctx,kind:'chat',targetId:state.messages.at(-1).id,
    tools:R.tools(state,state.roles[0],config),executeTool:(name,args)=>R.executeTool(name,args,ctx),
    modelApi:{resolve:()=>config,call:async(_s,req)=>{
      chats.push(await req.prepareMessages(config,req.messages));
      const message=chats.length===1?{tool_calls:[{type:'function',id:'lookup',function:{name:'recall_memory',arguments:JSON.stringify({query:'咖啡馆'})}}]}:{content:'已经查看。'};
      return {model:config,modelId:'chat',message};
    }}});
  assert.equal(chats.length,2);
  const extraction=[];
  await policy.extractForRole({...ctx,manual:true,modelApi:{call:async(_s,req)=>{
    extraction.push(req.messages);return {parsed:{memories:[],profileUpdates:[]}};
  }}});
  assert.ok(extraction.length);clean([requests,recall.cards,result,extraction,chats]);
  if(whole){
    assert.doesNotMatch(JSON.stringify([requests,recall.cards,result,extraction,chats]),/白鸽八号/);
    assert.doesNotMatch(JSON.stringify(requests),/（已遗忘）/);
    // 第 7 站：纯被遗忘查询剥离占位符后不再浪费远端 embedding/rerank，且不向远端发送“（已遗忘）”
    assert.equal(requests.filter(q=>q.url.endsWith('/rerank')).length,1);
    const redact=policy.forgottenRedactor(state,roleId,f.dir);
    assert.equal(require('../lib/engine/summary-history.cjs').cleanSummary(content,redact),'');
    for(const text of [content,content.replaceAll('。',''),content.replace('。','。 \n')]){
      assert.equal(Memory.hiddenByMarker(state,roleId,text),true);
      assert.equal(Memory.hiddenByMarker(state,'other',text),false);
    }
    f.live.mutate(st=>Memory.mergeMarker(f.dir,st,roleId,{content,active:false,version:2}),{messages:false});
    const current=f.live.getState();
    assert.equal(Memory.hiddenByMarker(current,roleId,content),false);
    assert.equal(policy.forgottenRedactor(current,roleId,f.dir)(content,'user'),content);
    assert.ok(Memory.vectorCandidates(f.dir,current,roleId,policy.embeddingIdentity(current),2).some(c=>c.id==='hidden-0'));
  }
});
