// SPDX-License-Identifier: MIT
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const {Readable}=require('node:stream'),{pipeline}=require('node:stream/promises');
const S=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs'),{createApp}=require('../server.cjs');
const Stored=require('./fixtures/stored-state.cjs'),restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBHoAAAAASUVORK5CYII=','base64');
const evidence=process.env.PIPI_MASTER_STORAGE_EVIDENCE;

test('restore compatibility keeps message and byte caps bounded and preserves record validation',()=>{
  const state=seed(),backup={format:'pipi-phone',version:1,state:S.backupState(state)};
  backup.state.messages=Array.from({length:S.MAX_RESTORE_MESSAGES+1},()=>({}));
  assert.throws(()=>S.validateBackup(backup,S.initial(),{restore:true}),error=>error.status===413&&error.code==='LIMIT'&&/200,000/.test(error.message));
  const boundary=seed();boundary.messages=Array.from({length:S.MAX_RESTORE_MESSAGES},()=>({}));
  Object.defineProperty(boundary,Symbol.for('pipi.limitBytes'),{value:()=>S.MAX_RESTORE_BYTES});
  assert.doesNotThrow(()=>S.limit(boundary,undefined,{restore:true}));
  assert.throws(()=>S.limit(boundary),error=>error.status===413&&/50,000/.test(error.message));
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
async function launch(t,directory,name){
  const dataDir=path.join(directory,name),app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,demoModel:true,initialState:seed,providerUrlAllowlist:[]});
  t.after(()=>app.close());
  await app.listen();const origin='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function raw(route,body,type='application/json'){
    const stream=body instanceof Readable;
    const response=await new Promise((resolve,reject)=>{
      const paged=process.env.PIPI_RESTORE_200K==='1'&&route.startsWith('/api/restore');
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

for(const count of process.env.PIPI_RESTORE_200K==='1'?[200000]:[50000,50001,100000])test(count+' stored messages export and restore through JSON and TAR without growing the normal limit',{timeout:240000},async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-master-storage-'));
  const source=await launch(t,directory,'source'),state=Stored.readState(source.app.db),role=state.roles[0];
  const image=Media.saveImage(source.dataDir,png);
  const content=count===100000&&process.env.PIPI_MASTER_STORAGE_LARGE==='1'?'x'.repeat(520):'历史消息完整保留';
  state.messages=Array.from({length:count},(_,index)=>({id:'stored-history-'+index,roleId:role.id,sender:index%2?'assistant':'user',type:'text',content:index+'|'+content,createdAt:1700000000000+index,status:'sent'}));
  state.messages[0].type='image';state.messages[0].content=image;
  state.messages[1].meta={image};
  Stored.writeState(source.app.db,state);
  const expected=digestMessages(source.app),stateBytes=Buffer.byteLength(JSON.stringify(state));
  assert.equal(expected.count,count);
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
    if(count===200000)assert.ok(restored.value.responseBytes<100000,'paged restores must not return the entire message history');
    assert.deepEqual(digestMessages(target.app),expected,'all '+count+' '+format+' records match field by field');
    assert.deepEqual(Media.resolveImageBytes(target.dataDir,image).buffer,png,'referenced media restored independently');
    const retained=target.app.db.prepare('SELECT json FROM messages WHERE id=?').get('stored-history-1');
    assert.equal(JSON.parse(retained.json).meta.image,image);
    const before=target.app.db.prepare('SELECT json FROM app WHERE id=1').get().json;
    const rejected=await target.json('/api/chat',{roleId:role.id,text:'上限后的普通新增',requestId:crypto.randomUUID()});
    assert.equal(rejected.status,413,JSON.stringify(rejected.value));assert.equal(rejected.value.code,'LIMIT');assert.match(rejected.value.error,/50,000/);
    assert.deepEqual(digestMessages(target.app),expected,'rejected writes do not drop or append records');
    assert.equal(target.app.db.prepare('SELECT json FROM app WHERE id=1').get().json,before);
    results.push({format,...expected,stateBytes,archiveBytes:fs.statSync(format==='json'?jsonFile:tarFile).size,responseBytes:restored.value.responseBytes,mediaSha256:crypto.createHash('sha256').update(png).digest('hex'),ordinaryAppendStatus:rejected.status});
  }
  if(evidence&&count===100000)fs.writeFileSync(path.join(output,'large-history-results.json'),JSON.stringify({count,results},null,2)+'\n');
  t.diagnostic(JSON.stringify({count,results,peakRssKB:process.resourceUsage().maxRSS}));
  // The temporary databases remain isolated from all user data and are closed by t.after.
});
