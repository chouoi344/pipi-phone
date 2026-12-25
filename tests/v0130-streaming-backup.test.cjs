// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const FixtureState=require('./fixtures/stored-state.cjs');
const restoreWhenIdle=require('./fixtures/restore-when-idle.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const {Readable}=require('node:stream'),{createApp}=require('../server.cjs'),Tar=require('../lib/tar-stream.cjs'),Media=require('../lib/media-store.cjs'),S=require('../lib/state.cjs');
const png=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png')),password='Streaming-backup-isolated!';
function wav(){const b=Buffer.alloc(204);b.write('RIFF');b.writeUInt32LE(196,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(160,40);return b;}
async function fixture(t,options={},empty=false){
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-streaming-backup-'));let now=Date.now(),app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false,backupClock:()=>now,...options});
  t.after(async()=>{await app?.close();fs.rmSync(dataDir,{recursive:true,force:true});});await app.listen();const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
  async function raw(route,body,{anonymous=false,headers={}}={}){return fetch(base+route,{method:body===undefined?'GET':'POST',headers:{Connection:'close',...(anonymous?{}:{Cookie:cookie}),...(body===undefined?{}:{Origin:base,'X-CSRF-Token':csrf,'Content-Type':Buffer.isBuffer(body)?'application/x-tar':'application/json'}),...headers},...(body===undefined?{}:{body:Buffer.isBuffer(body)?body:JSON.stringify(body)})});}
  async function request(route,body,options){const response=await raw(route,body,options),value=await response.json();if(response.headers.has('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;return {status:response.status,value};}
  async function json(route,body){
    const send=()=>request(route,body);
    const r=route==='/api/restore'?await restoreWhenIdle(send):await send();
    assert.equal(r.status,200,JSON.stringify(r.value));return r.value;
  }
  async function restore(bytes){
    const r=await restoreWhenIdle(()=>request('/api/restore/tar',bytes));
    assert.equal(r.status,200,JSON.stringify(r.value));return r.value;
  }
  await json('/api/setup',{password,displayName:'备份前的名称'});
  if(empty)return {dataDir,restore,read:()=>JSON.stringify(FixtureState.readState(app.db))};
  const state=FixtureState.readState(app.db);S.apply(state,'role.save',{name:'旧好友',outreachEnabled:false});
  const image=Media.saveImage(dataDir,png),sound=Media.saveAudio(dataDir,wav());
  S.message(state,state.roles[0],'user',image,'image',{meta:{caption:'图片说明'}});S.message(state,state.roles[0],'user','语音正文','voice',{meta:{audio:sound,durationMs:30,transcript:'原语音转写'}});
  FixtureState.writeState(app.db,state);
  return {dataDir,app,base,raw,request,json,restore,image,sound,get cookie(){return cookie;},get csrf(){return csrf;},advance(ms){now+=ms;},read:()=>JSON.stringify(FixtureState.readState(app.db)),write:s=>FixtureState.writeState(app.db,s),async close(){await app.close();app=null;},async archive(includeKeys=true,includeMedia=true){const prepared=await json('/api/backup/prepare',{includeKeys,includeMedia}),response=await raw('/api/backup/download?token='+prepared.token);assert.equal(response.status,200);const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.length,prepared.estimatedBytes);assert.equal(response.headers.get('content-length'),String(bytes.length));return {prepared,bytes};}};
}
async function entries(bytes){const result=[];await Tar.unpack(Readable.from([bytes]),async(entry,contents)=>{const chunks=[];for await(const chunk of contents)chunks.push(chunk);result.push({...entry,bytes:Buffer.concat(chunks)});});return result;}
async function pack(list){const chunks=[];for await(const chunk of Tar.pack(list.map(entry=>({name:entry.name,size:entry.bytes.length,open:()=>Readable.from([entry.bytes])}))))chunks.push(chunk);return Buffer.concat(chunks);}
function pendingFiles(f){return fs.readdirSync(path.join(f.dataDir,'.streaming-backup'));}

test('storage counts voice previews and successful restore removes them in JSON and TAR paths',async t=>{
  const f=await fixture(t),directory=path.join(f.dataDir,'voice-previews'),file=path.join(directory,'a'.repeat(64)+'.json');
  const clip=JSON.stringify({key:'fixture',audio:'data:audio/wav;base64,'+wav().toString('base64')});
  fs.mkdirSync(directory);
  fs.writeFileSync(file,clip);
  const storage=await f.json('/api/storage');
  const measured=storage.usage||await (async()=>{
    for(let tries=0;tries<20;tries++){
      const {usage}=await f.json('/api/storage');
      if(usage)return usage;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.fail('storage did not finish measuring');
  })();
  assert.equal(measured.mediaBytes,png.length+wav().length+Buffer.byteLength(clip));
  const backup=await f.json('/api/backup');
  await f.json('/api/restore',{backup,confirm:true});
  assert.equal(fs.existsSync(file),false);
  const {bytes}=await f.archive();
  fs.writeFileSync(file,clip);
  await f.restore(bytes);
  assert.equal(fs.existsSync(file),false);
  assert.equal(Media.describeMediaFile(f.dataDir,f.image.split('/').at(-1)).size,png.length);
});

test('只有完整导出后更新备份时间，且不用修改业务状态',async t=>{
  const now=1_800_000_000_000,f=await fixture(t,{backupClock:()=>now}),before=f.read();
  assert.equal((await f.json('/api/status')).lastBackupAt,null);
  const prepared=await f.json('/api/backup/prepare',{includeKeys:false,includeMedia:false});
  assert.equal((await f.json('/api/status')).lastBackupAt,null);
  const tar=await f.raw('/api/backup/download?token='+prepared.token);
  assert.equal(tar.status,200);await tar.arrayBuffer();
  assert.equal((await f.json('/api/status')).lastBackupAt,now);
  assert.equal(Object.hasOwn((await f.request('/api/status',undefined,{anonymous:true})).value,'lastBackupAt'),false);
  assert.equal(f.read(),before);
  for(const body of [undefined,{includeModelKeys:false}]){
    f.app.db.prepare("DELETE FROM meta WHERE key='lastBackupAt'").run();
    const json=await f.raw('/api/backup',body);assert.equal(json.status,200);await json.arrayBuffer();
    assert.equal((await f.json('/api/status')).lastBackupAt,now);
    assert.equal(f.read(),before);
  }
});

test('streaming TAR includes manifest first, exact Content-Length and valid file checksums, and restores full media independently',async t=>{
  const source=await fixture(t),target=await fixture(t),{bytes}=await source.archive(),files=await entries(bytes),manifest=JSON.parse(files[0].bytes);
  assert.equal((await source.json('/api/status')).streamingBackup,true);assert.equal(files[0].name,'manifest.json');assert.equal(files[1].name,'state.json.gz');assert.equal(manifest.includeKeys,true);assert.equal(manifest.includeMedia,true);
  for(const row of manifest.media){const file=files.find(entry=>entry.name==='media/'+row.name);assert.equal(file.bytes.length,row.size);assert.equal(crypto.createHash('sha256').update(file.bytes).digest('hex'),row.sha256);}
  const restored=await target.restore(bytes);assert.equal(restored.state.profile.name,'备份前的名称');assert.deepEqual(Media.resolveImageBytes(target.dataDir,source.image).buffer,png);assert.deepEqual(Media.resolveAudioBytes(target.dataDir,source.sound).buffer,wav());
  assert.equal(typeof restored.clearedModelKeys,'boolean');assert.ok(Number.isInteger(restored.restoredModelKeys));assert.deepEqual(pendingFiles(target),[]);
});

test('backup snapshots pin files and state after preparation, without locking user writes during the token wait',async t=>{
  const f=await fixture(t),prepared=await f.json('/api/backup/prepare',{includeKeys:false,includeMedia:true});
  await f.json('/api/action',{type:'profile.save',payload:{name:'准备后改名'}});
  const state=JSON.parse(f.read());state.messages=[];f.write(state);fs.unlinkSync(path.join(f.dataDir,'media',f.image.split('/').at(-1)));
  const response=await f.raw('/api/backup/download?token='+prepared.token);assert.equal(response.status,200);const files=await entries(Buffer.from(await response.arrayBuffer()));
  const snapshot=JSON.parse(require('node:zlib').gunzipSync(files.find(row=>row.name==='state.json.gz').bytes));assert.equal(snapshot.state.profile.name,'备份前的名称');assert.equal(snapshot.modelKeys,undefined);
  assert.deepEqual(files.find(row=>row.name==='media/'+f.image.split('/').at(-1)).bytes,png);
});

test('download tokens require the same session, are single-use and expire after five minutes',async t=>{
  const f=await fixture(t),p=await f.json('/api/backup/prepare',{includeKeys:false,includeMedia:false}),originalCookie=f.cookie;
  assert.equal((await f.raw('/api/backup/download?token='+p.token,undefined,{anonymous:true})).status,401);
  await f.json('/api/login',{password});assert.equal((await f.raw('/api/backup/download?token='+p.token)).status,403);
  const valid=await f.raw('/api/backup/download?token='+p.token,undefined,{headers:{Cookie:originalCookie}});assert.equal(valid.status,200);await valid.arrayBuffer();
  assert.equal((await f.raw('/api/backup/download?token='+p.token,undefined,{headers:{Cookie:originalCookie}})).status,403);
  const expired=await f.json('/api/backup/prepare',{includeKeys:false,includeMedia:false});f.advance(300001);
  assert.equal((await f.raw('/api/backup/download?token='+expired.token)).status,410);
});

test('text-only TAR marks missing chat media expired and preserves permanent references and transcript text',async t=>{
  const source=await fixture(t),target=await fixture(t),s=JSON.parse(source.read());
  s.profile.avatar=source.image;S.apply(s,'message.favorite',{id:s.messages[0].id});source.write(s);
  const {bytes}=await source.archive(false,false),files=await entries(bytes);assert.equal(files.length,2);
  // Remove this independent fixture's own matching files so references really are unavailable.
  for(const file of fs.readdirSync(path.join(target.dataDir,'media')))fs.unlinkSync(path.join(target.dataDir,'media',file));
  const result=await target.restore(bytes),image=result.state.messages.find(row=>row.type==='image'),voice=result.state.messages.find(row=>row.type==='voice');
  assert.equal(image.content,'');assert.equal(image.meta.expired.kind,'image');assert.equal(voice.meta.expired.kind,'voice');assert.equal(voice.meta.transcript,'原语音转写');assert.equal(voice.content,'语音正文');
  assert.equal(result.state.profile.avatar,source.image);assert.equal(result.state.favorites[0].content,source.image);
  assert.equal((await target.request('/api/action',{type:'profile.save',payload:{bio:'恢复后仍可修改'}})).status,200);
});

test('corrupted, truncated and unsafe TAR uploads preserve current data and release their storage lock',async t=>{
  const source=await fixture(t),target=await fixture(t),{bytes}=await source.archive(),before=target.read(),list=await entries(bytes);
  const broken=list.map(row=>({...row,bytes:Buffer.from(row.bytes)}));broken.find(row=>row.name.startsWith('media/')).bytes[0]^=1;
  for(const upload of [await pack(broken),bytes.subarray(0,bytes.length/2),await pack([{name:'../outside',bytes:Buffer.from('x')}])]){
    const response=await restoreWhenIdle(()=>target.request('/api/restore/tar',upload));assert.equal(response.status,400);assert.equal(target.read(),before);assert.deepEqual(pendingFiles(target),[]);
    const probe=await target.json('/api/backup/prepare',{includeKeys:false,includeMedia:false});const download=await target.raw('/api/backup/download?token='+probe.token);await download.arrayBuffer();
  }
  assert.equal((await target.raw('/api/restore/tar',bytes,{headers:{'X-CSRF-Token':''}})).status,403);
});

test('inactivity interrupts an authenticated unfinished upload without changing data or retaining temporary files',async t=>{
  const f=await fixture(t,{backupInactivityMs:60}),before=f.read();
  await new Promise((resolve,reject)=>{
    const req=http.request(f.base+'/api/restore/tar',{method:'POST',headers:{Cookie:f.cookie,Origin:f.base,'X-CSRF-Token':f.csrf,'Content-Type':'application/x-tar','Content-Length':10000}},res=>{res.resume();res.once('end',resolve);});
    req.once('error',resolve);req.write(Buffer.alloc(64));
    const timer=setTimeout(()=>{req.destroy();reject(new Error('inactivity timeout did not run'));},1500);timer.unref();req.once('close',()=>clearTimeout(timer));
  });
  for(let i=0;i<20&&pendingFiles(f).length;i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(f.read(),before);assert.deepEqual(pendingFiles(f),[]);assert.equal((await f.request('/api/backup/prepare',{includeKeys:false,includeMedia:false})).status,200);
});

test('JSON and raw-memory requests opened before a restore cannot commit after its lock is acquired',async t=>{
  const source=await fixture(t),target=await fixture(t),{bytes}=await source.archive();
  function slow(route,body,type){
    let request;
    const result=new Promise((resolve,reject)=>{
      request=http.request(target.base+route,{method:'POST',headers:{Cookie:target.cookie,Origin:target.base,'X-CSRF-Token':target.csrf,'Content-Type':type,'Content-Length':Buffer.byteLength(body)}},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,value:JSON.parse(Buffer.concat(chunks))}));});request.on('error',reject);request.write(body.slice(0,2));
    });
    return {result,finish(){request.end(body.slice(2));}};
  }
  const oldAction=slow('/api/action',JSON.stringify({type:'profile.save',payload:{name:'不应写入'}}),'application/json');
  const oldMemory=slow('/api/engine/memory/import?mode=preview&format=json','[{"content":"迟到的记忆"}]','application/json');
  let upload;
  const restored=new Promise((resolve,reject)=>{upload=http.request(target.base+'/api/restore/tar',{method:'POST',headers:{Cookie:target.cookie,Origin:target.base,'X-CSRF-Token':target.csrf,'Content-Type':'application/x-tar','Content-Length':bytes.length}},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,value:JSON.parse(Buffer.concat(chunks))}));});upload.on('error',reject);upload.write(bytes.subarray(0,512));});
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal((await target.request('/api/action',{type:'profile.save',payload:{name:'新的写入'}})).status,409);
  oldAction.finish();oldMemory.finish();assert.equal((await oldAction.result).status,409);assert.equal((await oldMemory.result).status,409);
  upload.end(bytes.subarray(512));assert.equal((await restored).status,200);assert.equal(JSON.parse(target.read()).profile.name,'备份前的名称');
});

test('an in-progress binary media upload prevents restore from racing its canonical-file commit',async t=>{
  const source=await fixture(t),target=await fixture(t),{bytes}=await source.archive();let upload;
  const result=new Promise((resolve,reject)=>{upload=http.request(target.base+'/api/media/upload',{method:'POST',headers:{Cookie:target.cookie,Origin:target.base,'X-CSRF-Token':target.csrf,'Content-Type':'image/png','Content-Length':png.length}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});upload.on('error',reject);upload.write(png.subarray(0,8));});
  await new Promise(resolve=>setTimeout(resolve,20));assert.equal((await target.request('/api/restore/tar',bytes)).status,409);
  upload.end(png.subarray(8));assert.equal(await result,200);assert.equal((await target.request('/api/restore/tar',bytes)).status,200);
});

test('file promotion only reserves new space when a real copy is required',async t=>{
  const f=await fixture(t),Streaming=require('../lib/streaming-backup.cjs'),name=f.image.split('/').at(-1),temp=path.join(f.dataDir,'promotion-source.png');fs.writeFileSync(temp,png);
  const received={files:new Map([[name,{name,size:png.length,sha256:crypto.createHash('sha256').update(png).digest('hex'),path:temp}]])},payload={state:{profile:{avatar:f.image}}};
  fs.unlinkSync(path.join(f.dataDir,'media',name));const checks=[];
  let rollback=await Streaming.merge(received,f.dataDir,payload,{checkSpace:bytes=>checks.push(bytes)});assert.deepEqual(checks,[0]);await rollback();
  const link=fs.promises.link;fs.promises.link=async()=>{throw Object.assign(new Error('isolated cross-device copy'),{code:'EXDEV'});};
  try{checks.length=0;rollback=await Streaming.merge(received,f.dataDir,payload,{checkSpace:bytes=>checks.push(bytes)});assert.deepEqual(checks,[0,png.length]);assert.deepEqual(fs.readFileSync(path.join(f.dataDir,'media',name)),png);await rollback();}finally{fs.promises.link=link;}
});

test('matching size and hash do not allow a PNG disguised with a JPEG suffix',async t=>{
  const source=await fixture(t),target=await fixture(t),{bytes}=await source.archive(),list=await entries(bytes),manifest=JSON.parse(list[0].bytes),row=manifest.media.find(file=>file.name.endsWith('.png'));
  const old=row.name;row.name=old.replace(/\.png$/,'.jpg');list.find(file=>file.name==='media/'+old).name='media/'+row.name;
  list[0].bytes=Buffer.from(JSON.stringify(manifest));const before=target.read(),response=await target.request('/api/restore/tar',await pack(list));
  assert.equal(response.status,400);assert.equal(target.read(),before);assert.deepEqual(pendingFiles(target),[]);
});

test('TAR restores long-term memory and optional keys with both databases returned to WAL',async t=>{
  const source=await fixture(t),target=await fixture(t),Memory=require('../lib/engine/memory-store.cjs'),state=JSON.parse(source.read()),roleId=state.roles[0].id;
  state.settings.ai.sources.find(row=>row.id==='pipi').key='DUMMY_TAR_PRIVATE_KEY';
  const card=Memory.upsertCard(source.dataDir,state,roleId,{content:'完整保留的独立长期记忆'});Memory.saveProfile(source.dataDir,state,roleId,{preferences:{爱好:'陶艺'}});source.write(state);
  const noKeys=await source.archive(false,true),payload=JSON.parse(require('node:zlib').gunzipSync((await entries(noKeys.bytes)).find(row=>row.name==='state.json.gz').bytes));assert.equal(JSON.stringify(payload).includes('DUMMY_TAR_PRIVATE_KEY'),false);
  const {bytes}=await source.archive(true,true),result=await target.restore(bytes);assert.equal(result.restoredModelKeys,1);
  assert.equal(Memory.getCard(target.dataDir,JSON.parse(target.read()),roleId,card.id).content,'完整保留的独立长期记忆');assert.deepEqual(Memory.getProfile(target.dataDir,JSON.parse(target.read()),roleId).preferences.爱好,['陶艺']);
  assert.equal(target.app.db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');assert.equal(target.app.db.prepare('PRAGMA database_list').all().some(row=>row.name==='memory_backup'),false);
});

test('closing while a snapshot is preparing cancels it and removes its temporary directory',async t=>{
  const f=await fixture(t),link=fs.promises.link;let release,entered;
  const reached=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;});
  fs.promises.link=async(...args)=>{entered();await gate;return link(...args);};
  try{
    const request=f.raw('/api/backup/prepare',{includeKeys:false,includeMedia:true}).then(response=>response.arrayBuffer()).catch(()=>{});
    await reached;const closing=f.close();release();await closing;await request;
    assert.deepEqual(pendingFiles(f),[]);
  }finally{fs.promises.link=link;release?.();}
});

test('a text-only restore can be exported again with new photos, while old references stay explicitly unavailable',async t=>{
  const [a,b,c,d]=await Promise.all(Array.from({length:4},()=>fixture(t)));
  const s=JSON.parse(a.read());s.profile.avatar=a.image;
  S.apply(s,'message.favorite',{id:s.messages[0].id});a.write(s);
  const oldName=a.image.split('/').at(-1);
  for(const f of [b,c,d])fs.unlinkSync(path.join(f.dataDir,'media',oldName));
  await b.restore((await a.archive(false,false)).bytes);
  const extra=Media.saveImage(b.dataDir,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBHoAAAAASUVORK5CYII=','base64'));
  await b.json('/api/action',{type:'profile.save',payload:{cover:extra}});
  const {bytes,prepared}=await b.archive(false,true);
  assert.equal(prepared.missingMediaCount,1);assert.match(prepared.filename,/-partial-1/);
  const list=await entries(bytes),manifest=JSON.parse(list[0].bytes);
  assert.deepEqual(manifest.unavailableMedia,[oldName]);
  assert.ok(manifest.media.some(m=>m.name===extra.split('/').at(-1)));
  const json=await b.json('/api/backup');
  assert.deepEqual(json.unavailableMedia,[oldName]);
  await c.restore(bytes);await d.json('/api/restore',{confirm:true,backup:json});
  for(const f of [c,d]){
    const restored=JSON.parse(f.read());
    assert.equal(restored.profile.avatar,a.image);assert.equal(restored.favorites[0].content,a.image);
    assert.equal(restored.profile.cover,extra);assert.ok(Media.resolveImageBytes(f.dataDir,extra));
    Media.saveImage(f.dataDir,png);
    assert.equal((await f.archive()).prepared.missingMediaCount,0);
  }
  const before=c.read();
  const bad={...json,unavailableMedia:['../unrelated.png']};
  assert.equal((await restoreWhenIdle(()=>c.request('/api/restore',{backup:bad,confirm:true}))).status,400);
  assert.equal(c.read(),before);
});

test('old JSON replaces newer memory cards and profile, preserving only the legacy snapshot',async t=>{
  const f=await fixture(t),s=JSON.parse(f.read()),roleId=s.roles[0].id;
  s.memories=[{id:'old-a',content:'旧记录',createdAt:123,roleId}];f.write(s);
  const backup=await f.json('/api/backup');delete backup.memory;
  await f.json('/api/engine/memory',{roleId,action:'add',content:'恢复时应移除'});
  await f.json('/api/engine/memory',{roleId,action:'saveProfile',profile:{basic:{城市:'另一座城市'}}});
  await f.json('/api/restore',{backup,confirm:true});
  const page=await f.json('/api/engine/memory/state?roleId='+roleId);
  assert.deepEqual(page.cards.map(c=>c.content),['旧记录']);assert.deepEqual(page.profile.basic,{});
  const next=await f.json('/api/backup');
  assert.deepEqual(next.memory.cards.map(c=>c.content),['旧记录']);
});

test('ordinary mutation, import and delete roll back both stores on a main write error',async t=>{
  const f=await fixture(t),s=JSON.parse(f.read()),roleId=s.roles[0].id;
  const card=(await f.json('/api/engine/memory',{roleId,action:'add',content:'原有记忆'})).card;
  const before=await f.json('/api/backup');
  f.app.db.exec("CREATE TEMP TRIGGER reject_memory BEFORE UPDATE ON app BEGIN SELECT RAISE(ABORT,'synthetic main write fault'); END");
  for(const [url,payload] of [
    ['/api/engine/memory',{roleId,action:'add',content:'不会出现'}],
    ['/api/engine/memory',{roleId,action:'toggleLock',id:card.id,locked:true,expectedUpdatedAt:card.updatedAt}],
    ['/api/engine/memory',{roleId,action:'update',id:card.id,content:'不能改变'}],
    ['/api/engine/memory/import?roleId='+roleId+'&mode=execute',[{content:'a'},{content:'b'}]],
    ['/api/engine/memory',{roleId,action:'delete',id:card.id}],
  ]){
    assert.equal((await f.request(url,payload)).status,500);
    const after=await f.json('/api/backup');
    assert.deepEqual(after.memory,before.memory);assert.deepEqual(after.state.memories,before.state.memories);
    assert.equal(f.app.db.prepare('PRAGMA database_list').all().some(r=>r.name==='memory_live'),false);
  }
  f.app.db.exec('DROP TRIGGER reject_memory');
  await f.json('/api/engine/memory',{roleId,action:'add',content:'再次保存'});
  assert.equal((await f.json('/api/backup')).memory.cards.length,2);
});

test('both backup formats preserve reply relationships across 2000 comments and return just heads to paged clients',async t=>{
  const A=require('../lib/engine/actions.cjs'),R=require('../lib/engine/registry.cjs');
  const source=await fixture(t),target=await fixture(t),s=JSON.parse(source.read()),roleId=s.roles[0].id;
  S.apply(s,'moment.create',{content:'周末散步'});
  const m=s.moments.at(-1);
  m.comments=Array.from({length:1999},(_,i)=>({id:'comment-'+i,authorId:'me',content:'评论 '+i,createdAt:1700000000000+i}));
  const restoredCount=()=>S.validateBackup({format:'pipi-phone',version:1,state:S.backupState(s)},s,{restore:true}).moments.at(-1).comments.length;
  assert.equal(restoredCount(),1999);
  S.apply(s,'moment.comment',{id:m.id,content:'第二千条',replyTo:m.comments[0].id});
  assert.equal(restoredCount(),2000);
  await A.execute('comment_moment',{momentId:m.id,text:'刚刚看见'},{
    roleId,getState:()=>s,mutate:fn=>({value:fn(s)}),settings:R.values(s,'actions')
  });
  assert.equal(m.comments.length,2001);source.write(s);
  const headers={'X-Pipi-State-Mode':'delta','X-Pipi-Message-Coverage':'pages'};
  for(const tar of [false,true]){
    const body=tar?(await source.archive()).bytes:{backup:await source.json('/api/backup'),confirm:true};
    const response=await restoreWhenIdle(()=>target.request('/api/restore'+(tar?'/tar':''),body,{headers}));
    assert.equal(response.status,200,JSON.stringify(response.value.error));
    assert.equal(response.value.state,undefined);assert.equal(response.value.sync.mode,'reset');
    assert.equal(response.value.sync.state.messages.length,1);
    const restored=JSON.parse(target.read());
    assert.deepEqual(restored.moments.at(-1).comments,m.comments);
    assert.equal(restored.messages.length,s.messages.length);
    assert.equal(restored.wallet.balanceCents,s.wallet.balanceCents);
  }
});

test('memory storage failure rolls back earlier rows of the same import and leaves the main revision intact',async t=>{
  const {DatabaseSync}=require('node:sqlite'),MS=require('../lib/engine/memory-store.cjs');
  const f=await fixture(t),s=JSON.parse(f.read()),roleId=s.roles[0].id;
  MS.listCards(f.dataDir,s,roleId);
  const side=new DatabaseSync(path.join(f.dataDir,'memory.sqlite'));
  try{
    side.exec("CREATE TRIGGER reject_second BEFORE INSERT ON lm_memories WHEN NEW.content='第二条' BEGIN SELECT RAISE(ABORT,'synthetic side write fault'); END");
    const before=f.read();
    const response=await f.request('/api/engine/memory/import?mode=execute&roleId='+roleId,[{content:'第一条'},{content:'第二条'}]);
    assert.equal(response.status,500);
    assert.equal(f.read(),before);
    assert.equal(side.prepare('SELECT count(*) n FROM lm_memories').get().n,0);
    side.exec('DROP TRIGGER reject_second');
  }finally{side.close();}
  MS.close(f.dataDir);
  assert.equal(MS.listCards(f.dataDir,s,roleId).length,0);
});

test('staged TAR memory records and profiles are checked before switching to the new snapshot',async t=>{
  const MS=require('../lib/engine/memory-store.cjs'),source=await fixture(t),target=await fixture(t);
  const state=JSON.parse(source.read()),roleId=state.roles[0].id;
  const records=Array.from({length:850},(_,i)=>({content:'第'+i+'条 💬 \\]},[ '+('朋友'.repeat(150)),locked:i%2===1}));
  MS.executeImport(source.dataDir,state,{roleId,rawInput:JSON.stringify(records)});
  MS.saveProfile(source.dataDir,state,roleId,{basic:{城市:'苏州'}});
  source.write(state);
  const expected=MS.exportBackup(source.dataDir,state),{bytes}=await source.archive();
  const list=await entries(bytes),manifest=JSON.parse(list[0].bytes);
  assert.ok(manifest.state.uncompressedBytes>256*1024);
  await target.restore(bytes);
  assert.deepEqual(MS.exportBackup(target.dataDir,state),expected);
  const zlib=require('node:zlib'),payload=JSON.parse(zlib.gunzipSync(list[1].bytes));
  payload.memory.cards.at(-1).id=payload.memory.cards[0].id;
  const uncompressed=Buffer.from(JSON.stringify(payload));list[1].bytes=zlib.gzipSync(uncompressed);
  manifest.state={size:list[1].bytes.length,sha256:crypto.createHash('sha256').update(list[1].bytes).digest('hex'),uncompressedBytes:uncompressed.length};
  list[0].bytes=Buffer.from(JSON.stringify(manifest));
  const bad=await pack(list),before=target.read();
  const result=await restoreWhenIdle(()=>target.request('/api/restore/tar',bad));
  assert.equal(result.status,400);assert.equal(target.read(),before);
  assert.deepEqual(MS.exportBackup(target.dataDir,state),expected);assert.deepEqual(pendingFiles(target),[]);
});

test('仅人设引用的六张图通过过期清理，二进制备份恢复至空白实例后字节完全一致',async t=>{
  const source=await fixture(t),s=JSON.parse(source.read());
  const retention=require('../lib/media-retention.cjs');
  const buffers=await Promise.all([1,2,3,4,5,6,7].map(i=>require('sharp')({create:{width:12,height:16,channels:3,background:{r:i*30,g:120,b:160}}}).png().toBuffer()));
  const urls=buffers.map(b=>Media.saveImage(source.dataDir,b)),names=urls.map(url=>url.split('/').at(-1));
  S.apply(s,'rolePersona.save',{name:'仅人设持图',prompt:'没有绑定好友',faceReferences:urls.slice(0,3),bodyReferences:urls.slice(3,6)});
  source.write(s);
  const card=s.rolePersonas.at(-1),refs=Media.backupReferences(card);
  assert.deepEqual(refs,new Set(names.slice(0,6)));
  const now=Date.now()+retention.day*10;
  assert.equal(retention.cleanOrphans(source.dataDir,retention.mediaReferences(s),now).count,1);
  assert.equal(Media.describeMediaFile(source.dataDir,names[6]),null);
  const {bytes}=await source.archive(false,true);
  const tar=await entries(bytes);
  const target=await fixture(t,{},true);
  assert.equal(JSON.parse(target.read()).rolePersonas.length,0);
  for(const name of refs)assert.equal(Media.describeMediaFile(target.dataDir,name),null);
  await target.restore(bytes);
  assert.deepEqual(JSON.parse(target.read()).rolePersonas.at(-1),card);
  for(let i=0;i<6;i++){
    assert.deepEqual(tar.find(file=>file.name.endsWith('/'+names[i])).bytes,buffers[i]);
    assert.deepEqual(Media.readImageFile(target.dataDir,names[i]).buffer,buffers[i]);
  }
  await assert.rejects(require('../lib/providers.cjs').generateImage(s,'过期图',{dataDir:source.dataDir,references:['',urls[6]],requireReference:true}),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
});

async function restoredPortrait(t){
  const source=await fixture(t),target=await fixture(t,{},true),s=JSON.parse(source.read());
  const roleId=s.roles[0].id;
  S.apply(s,'rolePersona.save',{name:'测试人设',prompt:'张开手臂',bodyReferences:[source.image]});
  S.apply(s,'role.save',{id:roleId,rolePersonaId:s.rolePersonas.at(-1).id});
  source.write(s);
  await target.restore((await source.archive(false,false)).bytes);
  const state=JSON.parse(target.read()),dataDir=target.dataDir,calls=[];
  assert.deepEqual(state.roles[0].bodyReferences,[source.image]);
  assert.equal(Media.resolveImageBytes(dataDir,source.image),null);
  const previous=process.env.ALLOW_PRIVATE_PROVIDERS;
  process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const bytes=Buffer.concat(chunks);
    if(req.url.endsWith('/edits')){
      const form=await new Response(bytes,{headers:{'content-type':req.headers['content-type']}}).formData();
      calls.push({route:req.url,prompt:form.get('prompt'),images:await Promise.all(form.getAll('image[]').map(async file=>Buffer.from(await file.arrayBuffer())))});
    }else calls.push({route:req.url,prompt:JSON.parse(bytes).prompt});
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:[{b64_json:png.toString('base64')}]}));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
    if(previous===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=previous;
  });
  const ai=state.settings.ai;
  ai.sources.push({id:'local-image',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',key:'fixture'});
  ai.models.push({id:'local-image',kind:'image',model:'local-image',sourceId:'local-image',capabilities:[],extraBody:{}});
  ai.assign.image='local-image';
  const R=require('../lib/engine/registry.cjs');
  R.ensure(state);R.apply(state,'actions',{allowImages:true});R.apply(state,'selfie',{enabled:true});
  const ctx={getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId,dataDir,settings:R.values(state,'actions')};
  const draw=mode=>require('../lib/engine/actions.cjs').execute('generate_image',{mode,prompt:'拍你的全身照'},ctx);
  const corrupt=()=>{
    assert.equal(Media.saveImage(dataDir,png),source.image);
    fs.writeFileSync(Media.describeMediaFile(dataDir,path.basename(source.image)).path,'invalid image');
  };
  return {ctx,draw,corrupt,calls,missing:source.image,role:state.roles[0]};
}
for(const broken of [false,true]){
  const scenario=broken?'磁盘原图损坏':'纯文字 TAR 缺图';
  test('可选身材图降级：'+scenario+' 仍只生成一次',async t=>{
    const f=await restoredPortrait(t);
    if(broken)f.corrupt();
    await f.draw('text');
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0].route,'/v1/images/generations');
    assert.doesNotMatch(f.calls[0].prompt,/参考图|角色体态|身份复核/);
    assert.deepEqual(f.role.bodyReferences,[f.missing]);
  });
  test('必需改图保护：'+scenario+' 返回 422 且不发送请求',async t=>{
    const f=await restoredPortrait(t);
    if(broken)f.corrupt();
    f.ctx.imageRequest={userImage:f.missing};
    await assert.rejects(f.draw('edit'),{status:422,code:'IMAGE_REFERENCE_UNAVAILABLE'});
    assert.equal(f.calls.length,0);
  });
}
test('补充脸或主脸损坏时拒绝提交，修复后主脸、体态和合影顺序准确',async t=>{
  const f=await restoredPortrait(t),dir=f.ctx.dataDir;
  const refs=await Promise.all([1,2,3,4,5].map(async i=>Media.saveImage(dir,await require('sharp')({
    create:{width:24,height:32,channels:3,background:{r:40*i,g:70,b:20}}
  }).png().toBuffer())));
  assert.equal(Media.saveImage(dir,png),f.missing);
  await require('../lib/engine/model-images.cjs').prepare(dir,f.missing);
  f.corrupt();
  const [a,b,c,d,guest]=refs;
  f.role.faceReferences=[a,f.missing,b];f.role.bodyReferences=[c,d];
  const denied={status:422,code:'IMAGE_REFERENCE_UNAVAILABLE'};
  await assert.rejects(f.draw('text'),denied);
  f.role.faceReferences=[f.missing,a,b];
  f.ctx.imageRequest={userImage:guest,userText:'一起拍合照'};
  await assert.rejects(require('../lib/engine/photo-actions.cjs').execute({mode:'selfie',description:'一起拍合照',withUserImage:true},f.ctx),denied);
  assert.equal(f.calls.length,0);
  f.role.faceReferences=[a,b];
  await f.draw('text');
  await require('../lib/engine/photo-actions.cjs').execute({mode:'selfie',description:'一起拍合照',withUserImage:true},f.ctx);
  assert.equal(f.calls.length,2);
  for(const [i,{images,prompt}] of f.calls.entries()){
    const expected=refs.slice(0,4+i).map(ref=>Media.resolveImageBytes(dir,require('../lib/engine/model-images.cjs').cached(dir,ref).url).buffer);
    assert.deepEqual(images,expected);
    assert.match(prompt,/严格保持参考图1.*参考图2只补/);
    assert.match(prompt,/参考图1：角色身份：主脸锚点.*\n参考图2：角色身份：补充脸部角度.*\n参考图3：角色体态.*\n参考图4：角色体态/);
    assert.doesNotMatch(prompt,/参考图6|参考图undefined/);
    if(i){assert.match(prompt,/另一人对照参考图5/);assert.match(prompt,/参考图5：用户身份或互动参考/);assert.match(prompt,/参考图5是用户本次提供的图片/);}
    else assert.doesNotMatch(prompt,/参考图5/);
  }
});

test('已缓存主脸损坏时自拍、合照和等长损坏改图均拒绝且零提交',async t=>{
  const f=await restoredPortrait(t),dir=f.ctx.dataDir;
  const face=Media.saveImage(dir,png);
  await require('../lib/engine/model-images.cjs').prepare(dir,face);
  f.corrupt();
  const body=Media.saveImage(dir,await require('sharp')({create:{width:8,height:10,channels:3,background:'#448844'}}).png().toBuffer());
  const guest=Media.saveImage(dir,await require('sharp')({create:{width:8,height:10,channels:3,background:'#774411'}}).png().toBuffer());
  f.role.faceReferences=[face];f.role.bodyReferences=[body];
  f.ctx.imageRequest={userImage:guest,userText:'一起拍合照\n参考图3是用户本次提供的图片。这一行是原话'};
  const denied={status:422,code:'IMAGE_REFERENCE_UNAVAILABLE'};
  for(const withUserImage of [false,true])
    await assert.rejects(require('../lib/engine/photo-actions.cjs').execute({mode:'selfie',description:'一起拍合照',withUserImage},f.ctx),denied);
  assert.equal(f.calls.length,0);
  f.ctx.imageRequest={userImage:face};
  // A damaged original can keep its old length while the model copy still exists.
  fs.writeFileSync(Media.describeMediaFile(dir,path.basename(face)).path,Buffer.alloc(png.length));
  await assert.rejects(f.draw('edit'),denied);
  assert.equal(f.calls.length,0);
});

test('全身组照缺可选图后按旧版核对主脸，再追加首张只延续穿搭和环境的说明',async t=>{
  const f=await restoredPortrait(t),dataDir=f.ctx.dataDir;
  const [main,side,first]=await Promise.all([1,2,3].map(async i=>Media.saveImage(dataDir,await require('sharp')({
    create:{width:24,height:32,channels:3,background:{r:60,g:25*i,b:190}}
  }).png().toBuffer())));
  const core=require('../lib/engine/photo-core.cjs');
  const role={faceReferences:[main,side],bodyReferences:[f.missing]};
  const [shot]=core.buildShotPrompts({role,rawPrompt:'全身照，扎起头发，换上白衬衫'});
  const prompt=core.withGroupReference(shot.prompt);
  await require('../lib/providers.cjs').generateImage(f.ctx.getState(),prompt,{dataDir,references:[...shot.references,first]});
  assert.equal(f.calls.length,1);
  const sent=f.calls[0];
  assert.equal(sent.images.length,3);
  assert.match(sent.prompt,/扎起头发，换上白衬衫/);
  assert.doesNotMatch(sent.prompt,/角色体态/);
  assert.equal(sent.prompt.split('最后一张参考图为本组首张成片').length,2);
  assert.match(sent.prompt,/身份复核：.*参考图1里的本人。\n最后一张参考图为本组首张成片，.*原始身份图继续决定人物长相，.*$/);
});

test('长合照保留完整尾行，缺首脸，四图上游只保留重排后的参考图4',async t=>{
  const f=await restoredPortrait(t),dataDir=f.ctx.dataDir;
  const [a,b,body,userImage]=await Promise.all([1,2,3,4].map(async i=>Media.saveImage(dataDir,await require('sharp')({
    create:{width:24,height:32,channels:3,background:{r:20,g:40*i,b:120}}
  }).png().toBuffer())));
  const role={faceReferences:[f.missing,a,b],bodyReferences:[body]};
  const [shot]=require('../lib/engine/photo-core.cjs').buildShotPrompts({
    role,userImage,userText:'一起拍合照'.padEnd(7999,'好'),rawPrompt:'一起拍合照'
  });
  assert.equal(shot.prompt.length,8000);
  assert.match(shot.prompt,/身份复核：角色对照参考图1，另一人对照参考图5，各自应能单独认出。$/);
  await require('../lib/providers.cjs').generateImage(f.ctx.getState(),shot.prompt,{dataDir,references:shot.references});
  assert.equal(f.calls.length,1);
  const {prompt,images}=f.calls[0];
  assert.equal(images.length,4);
  assert.equal(prompt.includes('参考图5'),false);
  assert.deepEqual(prompt.match(/^身份复核.*$/gm),['身份复核：角色对照参考图1，另一人对照参考图4，各自应能单独认出。']);
});

for(const tar of [false,true])test((tar?'TAR':'JSON')+' restore rolls back files, messages and epochs at the last SQL write, then replays its receipt once',async t=>{
  const f=await fixture(t),source=await fixture(t),id=crypto.randomUUID(),query='?operationId='+id;
  const route=(tar?'/api/restore/tar':'/api/restore')+query;
  const orig=path.join(f.dataDir,'media',path.basename(f.image)),other=path.join(f.dataDir,'media',path.basename(f.sound));
  fs.unlinkSync(orig);
  const payload=tar?(await source.archive()).bytes:{confirm:true,backup:await source.json('/api/backup')};
  const before=f.read(),epochs=()=>f.app.db.prepare("SELECT * FROM meta WHERE key IN ('chatEpoch','phoneDataVersion') ORDER BY key").all(),old=epochs();
  const post=()=>restoreWhenIdle(()=>f.request(route,payload));
  f.app.db.exec("CREATE TRIGGER refuse_receipt BEFORE INSERT ON restore_results BEGIN SELECT RAISE(ABORT,'test receipt failure'); END");
  assert.equal((await post()).status,500);
  assert.equal(f.read(),before);assert.deepEqual(epochs(),old);
  assert.ok(!fs.existsSync(orig));assert.deepEqual(fs.readFileSync(other),wav());
  assert.deepEqual(pendingFiles(f),[]);
  assert.equal((await f.request('/api/restore/result'+query)).status,404);
  f.app.db.exec('DROP TRIGGER refuse_receipt');
  const success=await post();assert.equal(success.status,200,JSON.stringify(success.value));
  assert.equal(success.value.operationId,id);assert.equal(success.value.committed,true);
  assert.deepEqual(fs.readFileSync(orig),png);assert.notDeepEqual(epochs(),old);
  const after=f.read(),next=epochs(),receipt=await f.json('/api/restore/result'+query);
  assert.equal(receipt.revision,JSON.parse(before).revision+1);
  assert.equal((await post()).value.revision,receipt.revision);assert.equal(f.read(),after);assert.deepEqual(epochs(),next);
  await f.json('/api/login',{password});
  assert.equal((await f.request('/api/restore/result'+query)).status,404);
});

test('crash cleanup only unlinks additions of uncommitted restores matching the marker digest',async t=>{
  const f=await fixture(t),dir=f.dataDir;await f.close();
  function marker(name,ref,bytes){
    const dest=path.join(dir,'.streaming-backup','restore-'+name);fs.mkdirSync(dest);
    fs.writeFileSync(path.join(dest,'promote.json'),JSON.stringify([{name:path.basename(ref),sha256:crypto.createHash('sha256').update(bytes).digest('hex')}]));
  }
  marker('committed',f.image,png);marker('rollback',f.sound,wav());marker('changed',f.image,wav());
  const store=require('../lib/streaming-backup.cjs').create({dataDir:dir,committed:key=>key==='restore-committed'});
  await store.close();
  assert.deepEqual(fs.readFileSync(path.join(dir,'media',path.basename(f.image))),png);
  assert.ok(!fs.existsSync(path.join(dir,'media',path.basename(f.sound))));
  assert.deepEqual(pendingFiles(f),[]);
});
test('exports quarantine an image with a valid signature but a false content address',async t=>{
  const f=await fixture(t),name=path.basename(f.image),bad=Buffer.concat([png,Buffer.from('tampered')]);
  fs.writeFileSync(path.join(f.dataDir,'media',name),bad);
  const {prepared,bytes}=await f.archive();
  assert.equal(prepared.missingMediaCount,1);assert.match(prepared.filename,/-partial-1/);
  assert.ok(!(await entries(bytes)).some(e=>e.name==='media/'+name));
  const json=await f.json('/api/backup');assert.deepEqual(json.unavailableMedia,[name]);assert.ok(!json.media[name]);
});
test('new JSON backups cannot borrow local media or apply future migrations',async t=>{
  const f=await fixture(t),backup=await f.json('/api/backup'),before=f.read();
  assert.equal(backup.dataVersion,1);assert.ok(backup.appVersion);
  for(const patch of [{dataVersion:2},{version:2},{media:undefined},{media:{}}]){
    const r=await restoreWhenIdle(()=>f.request('/api/restore',{backup:{...backup,...patch},confirm:true}));
    assert.equal(r.status,400);assert.equal(f.read(),before);assert.deepEqual(pendingFiles(f),[]);
  }
});

test('v1 TAR 大清单按批读取，兼容老清单并可再次导出恢复',async t=>{
  const source=await fixture(t),target=await fixture(t),legacy=await fixture(t);
  const original=await source.archive(),list=await entries(original.bytes),manifest=JSON.parse(list[0].bytes);
  // The old writer placed media last. Test both orders, without depending
  // on a particular compression ratio or requiring 250,000 physical files.
  const {media,unavailableMedia,...metadata}=manifest;
  list[0].bytes=Buffer.from(JSON.stringify({...metadata,media}));
  await legacy.restore(await pack(list));
  const padded=media.map(row=>JSON.stringify(row));
  const extra=Array.from({length:130},(_,i)=>({name:i.toString(16).padStart(32,'0')+'.png',size:png.length,
    sha256:crypto.createHash('sha256').update(png).digest('hex')}));
  for(const row of extra){
    padded.push(' '.repeat(256*1024)+JSON.stringify(row));
    list.push({name:'media/'+row.name,bytes:png});
  }
  list[0].bytes=Buffer.from('{"media":['+padded.join(',')+'],'+JSON.stringify({...metadata,unavailableMedia}).slice(1));
  assert.ok(list[0].bytes.length>32*1024*1024);
  await target.restore(await pack(list));
  const again=await target.archive();await legacy.restore(again.bytes);
  for(const restored of [target,legacy]){
    assert.deepEqual(JSON.parse(restored.read()).messages,JSON.parse(source.read()).messages);
    assert.deepEqual(Media.readImageFile(restored.dataDir,path.basename(source.image)).buffer,png);
    assert.deepEqual(pendingFiles(restored),[]);
  }
});
test('清单超限单独报 413，清单回读失败时 prepare 不发令牌',async t=>{
  const source=await fixture(t),Streaming=require('../lib/streaming-backup.cjs');
  const tooLarge=Tar.header({name:'manifest.json',size:Streaming.manifestLimit+1});
  await assert.rejects(Streaming.receive(Readable.from([tooLarge]),{dataDir:source.dataDir}),e=>e.status===413&&/清单超过/.test(e.message));
  const reader=require('../lib/backup-json-reader.cjs'),read=reader.readManifest;
  let checked=0;
  t.mock.method(reader,'readManifest',async(file,size,signal)=>{
    // Keep the file length and JSON syntax intact, corrupt the last entry.
    const bytes=fs.readFileSync(file),at=bytes.lastIndexOf('"sha256":"',bytes.indexOf('"state":'))+10;
    bytes[at]=bytes[at]===97?98:97;fs.writeFileSync(file,bytes);checked++;
    return read(file,size,signal);
  });
  const result=await source.request('/api/backup/prepare',{includeMedia:true,includeKeys:false});
  assert.equal(checked,1);assert.equal(result.status,400);assert.equal(result.value.token,undefined);
  assert.deepEqual(pendingFiles(source),[]);
});
test('48 MiB V8 old space prepares and re-reads over 32 MiB of real v1 media rows',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-manifest-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true,maxRetries:3}));
  async function exercise(){
    const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
    const Streaming=require('./lib/streaming-backup.cjs'),store=Streaming.create({dataDir:process.env.DATA_DIR});
    // Virtualize only the physical copies of the same small legacy PNG.
    // Scan, serialize, hash, index, TAR sizing and import use production code.
    const png=fs.readFileSync('./scripts/demo-assets/receipt.png');
    const virtual=file=>/^[a-f0-9]{32}\.png$/.test(path.basename(file));
    const {existsSync}=fs,{readFile,stat}=fs.promises;
    fs.existsSync=file=>virtual(file)||existsSync(file);
    fs.promises.stat=async(file,...args)=>virtual(file)?{size:png.length}:stat(file,...args);
    fs.promises.readFile=async(file,...args)=>virtual(file)?png:readFile(file,...args);
    const url=i=>'/api/media/'+i.toString(16).padStart(32,'0')+'.png';
    function* messageRows(){
      for(let i=0;i<130000;i++)yield JSON.stringify({type:'image',content:url(i*2),meta:{thumb:url(i*2+1)}});
    }
    const result=await store.prepare({format:'pipi-phone',version:1,state:{messages:[]}},
      {session:'fixture',includeKeys:false,includeMedia:true,messageRows});
    const item=store.take(result.token,'fixture');
    try{
      const first=item.entries[Symbol.iterator]().next().value;
      assert.ok(first.size>32*1024*1024);
      let total=0,largest=0;
      for await(const chunk of first.open()){total+=chunk.length;largest=Math.max(largest,chunk.length);}
      assert.equal(total,first.size);assert.ok(largest<=65536);
      const partial=store.pack([first]);
      await assert.rejects(Streaming.receive(partial,{dataDir:process.env.DATA_DIR}),/缺少清单中的文件/);
      console.log(JSON.stringify({size:total,largest,peakKiB:process.resourceUsage().maxRSS}));
    }finally{await item.dispose();await store.close();}
  }
  const {stdout}=await require('node:util').promisify(require('node:child_process').execFile)(process.execPath,
    ['--max-old-space-size=48','-e','('+exercise.toString()+')()'],
    {cwd:path.resolve(__dirname,'..'),env:{...process.env,DATA_DIR:directory},timeout:100000,windowsHide:true});
  t.diagnostic(stdout.trim());
  assert.deepEqual(fs.readdirSync(path.join(directory,'.streaming-backup')),[]);
});

test('120 张卡旧键 TAR 不退回 50 张镜像，新键往返，冲突包拒绝且保留原库',async t=>{
  const MS=require('../lib/engine/memory-store.cjs'),zlib=require('node:zlib');
  const source=await fixture(t),target=await fixture(t);
  const state=JSON.parse(source.read()),roleId=state.roles[0].id;
  MS.executeImport(source.dataDir,state,{roleId,rawInput:JSON.stringify(Array.from({length:120},(_,i)=>({content:'长期记忆'+i})))});
  MS.saveProfile(source.dataDir,state,roleId,{basic:{居住地:'杭州'}});
  source.write(state);
  const expected=MS.exportBackup(source.dataDir,state);
  const list=await entries((await source.archive()).bytes),manifest=JSON.parse(list[0].bytes);
  const data=JSON.parse(zlib.gunzipSync(list[1].bytes));
  assert.equal(data.memory.cards.length,120);assert.equal(Object.hasOwn(data,'livingMemory'),false);
  assert.equal(data.state.memories.length,50);
  async function archive(){
    const plain=Buffer.from(JSON.stringify(data)),compressed=zlib.gzipSync(plain);
    list[1].bytes=compressed;
    manifest.state={size:compressed.length,sha256:crypto.createHash('sha256').update(compressed).digest('hex'),uncompressedBytes:plain.length};
    list[0].bytes=Buffer.from(JSON.stringify(manifest));
    return pack(list);
  }
  data.livingMemory=data.memory;delete data.memory;
  await target.restore(await archive());
  assert.deepEqual(MS.exportBackup(target.dataDir,state),expected);
  const next=await target.archive();
  const exported=JSON.parse(zlib.gunzipSync((await entries(next.bytes))[1].bytes));
  assert.equal(exported.memory.cards.length,120);assert.equal(Object.hasOwn(exported,'livingMemory'),false);
  await source.restore(next.bytes);assert.deepEqual(MS.exportBackup(source.dataDir,state),expected);
  data.memory={version:1,cards:[],profiles:[]};
  const conflict=await archive(),before=target.read();
  const response=await restoreWhenIdle(()=>target.request('/api/restore/tar',conflict));
  assert.equal(response.status,400);assert.equal(target.read(),before);
  assert.deepEqual(MS.exportBackup(target.dataDir,state),expected);
});
