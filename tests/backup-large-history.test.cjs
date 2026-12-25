// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const {Readable}=require('node:stream'),{pipeline}=require('node:stream/promises');
const S=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs'),{createApp}=require('../server.cjs');
const Stored=require('./fixtures/stored-state.cjs'),restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBHoAAAAASUVORK5CYII=','base64');
const evidence=process.env.PIPI_MASTER_STORAGE_EVIDENCE;

test('large histories are independent of the metadata budget, record validation remains mandatory',()=>{
  const state=seed();state.messages=Array.from({length:200001},()=>({}));
  assert.doesNotThrow(()=>S.limit(state));
  assert.doesNotThrow(()=>S.limit(state,undefined,{restore:true}));
  const bytes=seed();Object.defineProperty(bytes,Symbol.for('pipi.limitBytes'),{value:()=>S.MAX_RESTORE_BYTES+1});
  assert.throws(()=>S.limit(bytes,undefined,{restore:true}),error=>error.status===413&&error.code==='LIMIT'&&/128 MB/.test(error.message));
  const invalid={format:'pipi-phone',version:1,state:S.backupState(seed())};
  invalid.state.messages=[{id:'invalid',roleId:invalid.state.roles[0].id,sender:'user',type:'voice',content:'',createdAt:1,status:'sent'}];
  assert.throws(()=>S.validateBackup(invalid,S.initial(),{restore:true}),/语音消息缺少音频/);
});
function seed(){
  const state=S.initial();
  S.apply(state,'role.save',{name:'存量恢复验收好友',outreachEnabled:false,momentsAutoEnabled:false});
  for(const module of require('../lib/engine/registry.cjs').modules){
    if(module.settings.some(field=>field.key==='enabled'))state.settings.modules[module.id]={enabled:false};
  }
  state.settings.modules.schedule={enabled:false,autoGenerate:false};
  return state;
}
function digestMessages(app){
  const hash=crypto.createHash('sha256');let count=0;
  for(const {json} of app.db.prepare('SELECT json FROM messages ORDER BY seq').iterate()){
    const message=JSON.parse(json);
    // Property order is incidental; every stored field and value remains covered.
    const ordered=Object.fromEntries(Object.entries(message).sort(([a],[b])=>a.localeCompare(b)));
    hash.update(JSON.stringify(ordered)+'\n');count++;
  }
  return {count,sha256:hash.digest('hex')};
}
async function launch(t,directory,name,options={}){
  const dataDir=path.join(directory,name),app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,demoModel:true,initialState:seed,providerUrlAllowlist:[],...options});
  t.after(()=>app.close());
  await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function raw(route,body,type='application/json'){
    const stream=body instanceof Readable;
    const response=await new Promise((resolve,reject)=>{
      const paged=route.startsWith('/api/restore')||route.startsWith('/api/chat');
      const request=http.request(origin+route,{method:body===undefined?'GET':'POST',agent:false,headers:{Cookie:cookie,...(paged?{'X-Pipi-State-Mode':'delta','X-Pipi-Message-Coverage':'pages'}:{}),...(body===undefined?{}:{Origin:origin,'Content-Type':type,'X-CSRF-Token':csrf})}},resolve);
      request.on('error',reject);
      if(stream)body.on('error',error=>request.destroy(error)).pipe(request);
      else request.end(body===undefined?undefined:Buffer.isBuffer(body)?body:JSON.stringify(body));
    });
    if(response.headers['set-cookie'])cookie=response.headers['set-cookie'][0].split(';')[0];
    return {status:response.statusCode,body:response,async json(){const chunks=[];for await(const chunk of response)chunks.push(chunk);return JSON.parse(Buffer.concat(chunks));}};
  }
  async function json(route,body){const response=await raw(route,body),value=await response.json();if(value.csrfToken)csrf=value.csrfToken;return {status:response.status,value};}
  const setup=await json('/api/setup',{password:'Large-history-isolated-2026!',displayName:name});
  assert.equal(setup.status,200,JSON.stringify(setup.value));
  return {app,dataDir,raw,json};
}
async function drain(response){let bytes=0;for await(const chunk of response.body)bytes+=chunk.length;return bytes;}

test('two friends keep independent histories when their combined count crosses 50000',async t=>{
  const f=await launch(t,fs.mkdtempSync(path.join(os.tmpdir(),'pipi-history-total-')),'combined');
  const s=Stored.readState(f.app.db);
  S.apply(s,'role.save',{name:'第二位验收好友',outreachEnabled:false,momentsAutoEnabled:false});
  assert.equal(s.roles.length,2);
  s.messages=Array.from({length:50000},(_,i)=>({id:'combined-'+i,roleId:s.roles[i%2].id,sender:'user',type:'text',content:'旧消息'+i,createdAt:1700000000000+i,status:'sent'}));
  Stored.writeState(f.app.db,s);
  for(const role of s.roles){
    const sent=await f.json('/api/chat',{roleId:role.id,text:'继续和'+role.name+'聊',requestId:crypto.randomUUID()});
    assert.equal(sent.status,200);
  }
  for(const [i,role] of s.roles.entries()){
    const page='/api/messages?roleId='+role.id+'&limit=10';
    const latest=(await f.json(page)).value.messages;
    assert.equal(latest.at(-1).content,'继续和'+role.name+'聊');
    assert.ok(latest.every(m=>m.roleId===role.id));
    assert.equal((await f.json(page+'&beforeId=combined-'+(i+20))).value.messages[0].id,'combined-'+i);
    assert.equal(f.app.db.prepare('SELECT count(*) AS n FROM messages WHERE role_id=?').get(role.id).n,25001);
  }
});

test('low disk warns, preserves accepted retries and original messages, and resumes after space is freed',async t=>{
  const mib=1024**2,space={size:10*1024*mib,reserve:512*mib,available:640*mib};
  const f=await launch(t,fs.mkdtempSync(path.join(os.tmpdir(),'pipi-history-space-')),'space',{mediaDiskSpace:()=>space});
  const status=await f.json('/api/status');
  assert.equal(status.value.messageLimit,null);assert.equal(status.value.storageLow,true);
  const roleId=Stored.readState(f.app.db).roles[0].id,body={roleId,text:'保留原消息',requestId:crypto.randomUUID()};
  const first=await f.raw('/api/chat',body);assert.equal(first.status,200);assert.equal(first.body.headers['x-pipi-storage-low'],'1');await drain(first);
  const before=digestMessages(f.app);
  space.available=space.reserve;
  assert.equal((await f.json('/api/chat',body)).status,200);
  const more={...body,text:'恢复后重试',requestId:crypto.randomUUID()};
  const rejected=await f.json('/api/chat/send',more);assert.equal(rejected.status,507);assert.equal(rejected.value.code,'DISK_SPACE');
  assert.deepEqual(digestMessages(f.app),before);
  space.available=2048*mib;
  const retry=await f.raw('/api/chat',more);assert.equal(retry.status,200);assert.equal(retry.body.headers['x-pipi-storage-low'],undefined);await drain(retry);
  assert.equal(digestMessages(f.app).count,before.count+1);
});

test('late invalid batches and bad references leave the old history intact, valid forward quotes restore',async t=>{
  const f=await launch(t,fs.mkdtempSync(path.join(os.tmpdir(),'pipi-history-rollback-')),'rollback');
  const s=Stored.readState(f.app.db),roleId=s.roles[0].id;
  const image=Media.saveImage(f.dataDir,png);
  s.messages=[{id:'preserve',roleId,sender:'user',type:'image',content:image,status:'sent',createdAt:1000}];
  Stored.writeState(f.app.db,s);
  const before=digestMessages(f.app),backup={format:'pipi-phone',version:1,state:S.backupState(s)};
  const rows=backup.state.messages=Array.from({length:2500},(_,i)=>({id:'batch-'+i,roleId,sender:'user',type:'text',content:'测试'.repeat(60),createdAt:i+2000,status:'sent'}));
  const quote={messageId:'batch-2499',sender:'user',type:'text',content:rows.at(-1).content};
  rows[0].meta={quote};
  const restore=()=>restoreWhenIdle(()=>f.json('/api/restore',{backup,confirm:true}));
  const intact=()=>{
    assert.deepEqual(digestMessages(f.app),before);
    assert.deepEqual(Media.resolveImageBytes(f.dataDir,image).buffer,png);
    assert.deepEqual(fs.readdirSync(path.join(f.dataDir,'.streaming-backup')),[]);
  };
  rows.at(-1).id=rows[0].id;
  const duplicate=await restore();assert.equal(duplicate.status,400);assert.match(JSON.stringify(duplicate.value),/重复/);intact();
  rows.at(-1).id='batch-2499';quote.messageId='absent';
  assert.equal((await restore()).status,404);intact();
  quote.messageId='batch-2499';
  const broken=JSON.stringify({backup,confirm:true}).replace('"id":"batch-2499"','"id":,"batch-2499"');
  const malformed=await restoreWhenIdle(()=>f.json('/api/restore',Buffer.from(broken)));
  assert.equal(malformed.status,400);intact();
  const success=await restore();assert.equal(success.status,200,JSON.stringify(success.value).slice(0,160));
  assert.equal(digestMessages(f.app).count,rows.length);
  assert.equal(JSON.parse(f.app.db.prepare('SELECT json FROM messages WHERE id=?').get(rows[0].id).json).meta.quote.messageId,rows.at(-1).id);
});

const sizes=process.env.PIPI_RESTORE_500K==='1'?[500000]:process.env.PIPI_RESTORE_200K==='1'?[200000]:[50000,50001,100000];
for(const count of sizes)test(count+' stored messages export, restore and continue chatting with JSON and TAR',{timeout:600000},async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-master-storage-'));
  const source=await launch(t,directory,'source'),state=Stored.readState(source.app.db),role=state.roles[0];
  const image=Media.saveImage(source.dataDir,png);
  const content=count===500000?'历史消息完整保留'.repeat(5):count===100000&&process.env.PIPI_MASTER_STORAGE_LARGE==='1'?'x'.repeat(520):'历史消息完整保留';
  state.messages=Array.from({length:count},(_,index)=>({id:'stored-history-'+index,roleId:role.id,sender:index%2?'assistant':'user',type:'text',content:index+'|'+content,createdAt:1700000000000+index,status:'sent'}));
  state.messages[0].type='image';state.messages[0].content=image;
  state.messages[1].meta={image};
  state.messages[100].meta={quote:{sender:"assistant",type:"text",content:state.messages[1].content,quoteSource:S.copyTag(state.messages[1].id),messageId:state.messages[1].id}};
  state.engine.summaries={[role.id]:{text:"旧对话摘要",coveredUntil:state.messages[100].createdAt,updatedAt:Date.now(),coveredMessageId:state.messages[100].id}};
  Stored.writeState(source.app.db,state);
  const expected=digestMessages(source.app),stateBytes=Buffer.byteLength(JSON.stringify(state));
  assert.equal(expected.count,count);
  if(count===500000)assert.ok(stateBytes>128*1024*1024);
  state.messages=[];
  if(count===100000&&process.env.PIPI_MASTER_STORAGE_LARGE==='1')assert.ok(stateBytes>64*1024*1024,'large acceptance really exceeds the ordinary 64 MiB limit');
  const output=evidence&&count===100000?path.resolve(evidence):directory;
  fs.mkdirSync(output,{recursive:true});
  const jsonFile=path.join(output,'history-'+count+'.json'),tarFile=path.join(output,'history-'+count+'.tar');
  const jsonExport=await source.raw('/api/backup');assert.equal(jsonExport.status,200);
  await pipeline(jsonExport.body,fs.createWriteStream(jsonFile));
  const prepared=await source.json('/api/backup/prepare',{includeKeys:false,includeMedia:true});assert.equal(prepared.status,200,JSON.stringify(prepared.value));
  const tarExport=await source.raw('/api/backup/download?token='+prepared.value.token);assert.equal(tarExport.status,200);
  await pipeline(tarExport.body,fs.createWriteStream(tarFile));
  assert.equal(fs.statSync(tarFile).size,prepared.value.estimatedBytes);
  const results=[];
  for(const format of ['json','tar']){
    const target=await launch(t,directory,'target-'+format);
    async function restore(){
      const upload=format==='tar'?fs.createReadStream(tarFile):Readable.from((async function*(){yield '{"confirm":true,"backup":';yield* fs.createReadStream(jsonFile);yield '}';})());
      const response=await target.raw('/api/restore'+(format==='tar'?'/tar':''),upload,format==='tar'?'application/x-tar':'application/json');
      if(response.status!==200)return {status:response.status,value:await response.json()};
      return {status:200,value:{responseBytes:await drain(response)}};
    }
    const restored=await restoreWhenIdle(restore);assert.equal(restored.status,200,JSON.stringify(restored.value));
    assert.ok(restored.value.responseBytes<100000,'paged restores must not return the entire message history');
    assert.deepEqual(digestMessages(target.app),expected,'all '+count+' '+format+' records match field by field');
    assert.deepEqual(Media.resolveImageBytes(target.dataDir,image).buffer,png,'referenced media restored independently');
    const retained=target.app.db.prepare('SELECT json FROM messages WHERE id=?').get('stored-history-1');
    assert.equal(JSON.parse(retained.json).meta.image,image);
    const summary=JSON.parse(target.app.db.prepare('SELECT json FROM app WHERE id=1').get().json).engine.summaries[role.id];
    assert.equal(summary.coveredMessageId,'stored-history-100');
    const page='/api/messages?roleId='+role.id+'&limit=20';
    const tail=await target.json(page);assert.equal(tail.status,200);assert.equal(tail.value.messages.at(-1).id,'stored-history-'+(count-1));
    const previous=await target.json(page+'&beforeId='+tail.value.nextBeforeId);assert.equal(previous.value.messages.at(-1).id,'stored-history-'+(count-21));
    const first=await target.json(page+'&beforeId=stored-history-20');assert.equal(first.value.messages[0].id,'stored-history-0');
    const append=await target.json('/api/chat',{roleId:role.id,text:'接着聊',requestId:crypto.randomUUID()});
    assert.equal(append.status,200,JSON.stringify(append.value).slice(0,300));
    assert.equal(target.app.db.prepare('SELECT count(*) AS n FROM messages').get().n,count+1);
    assert.equal(JSON.parse(target.app.db.prepare('SELECT json FROM messages ORDER BY seq DESC LIMIT 1').get().json).content,'接着聊');
    results.push({format,...expected,stateBytes,archiveBytes:fs.statSync(format==='json'?jsonFile:tarFile).size,responseBytes:restored.value.responseBytes,mediaSha256:crypto.createHash('sha256').update(png).digest('hex'),ordinaryAppendStatus:append.status,rowsAfterAppend:count+1});
  }
  if(evidence&&count===100000)fs.writeFileSync(path.join(output,'large-history-results.json'),JSON.stringify({count,results},null,2)+'\n');
  t.diagnostic(JSON.stringify({count,results,peakRssKB:process.resourceUsage().maxRSS}));
  // The temporary databases remain isolated from all user data and are closed by t.after.
});
