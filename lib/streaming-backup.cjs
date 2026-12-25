// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const logger=require('./log.cjs').forModule('streaming-backup');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {Readable,Transform}=require('node:stream'),{pipeline}=require('node:stream/promises');
const Media=require('./media-store.cjs'),Tar=require('./tar-stream.cjs');
const manifestLimit=512*1024*1024;
function fail(message,status=400,code='BACKUP_FORMAT'){throw Object.assign(new Error(message),{status,code});}
function object(value){return value!==null&&typeof value==='object'&&!Array.isArray(value);}
function digest(){return crypto.createHash('sha256');}
async function hashFile(filename,signal){const hash=digest();for await(const bytes of fs.createReadStream(filename,{signal}))hash.update(bytes);return hash.digest('hex');}
function* encode(value,messageArray,messageRows){
  if(value?.[Symbol.for('pipi.backupMedia')])yield* value[Symbol.for('pipi.backupMedia')]();
  else if(value?.[Symbol.for('pipi.backupRows')]){
    yield '[';let first=true;
    for(const row of value[Symbol.for('pipi.backupRows')]()){
      if(!first)yield ',';
      first=false;yield JSON.stringify(row);
    }
    yield ']';
  }
  else if(messageRows&&value===messageArray){
    yield '[';let first=true;
    for(const json of messageRows()){if(!first)yield ',';first=false;yield json;}
    yield ']';
  }
  else if(Array.isArray(value)){yield '[';for(let i=0;i<value.length;i++){if(i)yield ',';yield* encode(value[i]??null,messageArray,messageRows);}yield ']';}
  else if(object(value)){yield '{';let first=true;for(const [key,item] of Object.entries(value)){if(item===undefined)continue;if(!first)yield ',';first=false;yield JSON.stringify(key)+':';yield* encode(item,messageArray,messageRows);}yield '}';}
  else yield JSON.stringify(value);
}
async function* jsonBytes(value,messageRows){
  let parts=[],size=0;
  for(const part of encode(value,value.state?.messages,messageRows)){parts.push(part);size+=Buffer.byteLength(part);if(size>=65536){yield Buffer.from(parts.join(''));parts=[];size=0;}}
  if(parts.length)yield Buffer.from(parts.join(''));
}
function counter(limit,onBytes){let size=0;return new Transform({transform(chunk,encoding,done){size+=chunk.length;if(size>limit){done(Object.assign(new Error('备份中的资料文件过大'),{status:413,code:'BACKUP_FORMAT'}));return;}try{onBytes?.(size,chunk.length);done(null,chunk);}catch(error){done(error);}}});}
async function linkOrCopy(source,target,checkSpace){
  try{await fs.promises.link(source,target);}
  catch(error){if(!['EXDEV','EPERM','EACCES','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(error.code))throw error;checkSpace((await fs.promises.stat(source)).size);await fs.promises.copyFile(source,target,fs.constants.COPYFILE_EXCL);}
}
function stagingRoot(dataDir){const root=path.join(path.resolve(dataDir),'.streaming-backup');fs.mkdirSync(root,{recursive:true,mode:0o700});if(fs.lstatSync(root).isSymbolicLink())fail('备份临时目录无效');return root;}
async function stage(dataDir,prefix){return fs.promises.mkdtemp(path.join(stagingRoot(dataDir),prefix));}
async function dispose(directory){await fs.promises.rm(directory,{recursive:true,force:true});}
function inlineMedia(dataDir,root,checkSpace,onSaved){
  const pending=[root];
  while(pending.length){const row=pending.pop();for(const [key,value] of Object.entries(row)){
    if(value&&typeof value==='object')pending.push(value);
    else if(typeof value==='string'&&/^data:(image|audio)\/[^,]+;base64,/i.test(value)){
      checkSpace(Math.ceil(value.length*3/4));row[key]=/^data:image\//i.test(value)?Media.saveImage(dataDir,value):Media.saveAudio(dataDir,value);
      onSaved?.(row[key].split('/').at(-1));
    }
  }}
}
function mediaNames(payload){
  const names=Media.backupReferences(payload.state);
  for(const name of Media.backupReferences(require('./engine/memory-store.cjs').backupData(payload)||{}))names.add(name);
  return names;
}
function limitFor(name){return /\.(webm|ogg|mp3|m4a|mp4|wav|aac|flac)$/i.test(name)?Media.MAX_AUDIO_BYTES:/\.gif$/i.test(name)?Media.MAX_ANIMATED_BYTES:Media.MAX_IMAGE_BYTES;}
// The index belongs exclusively to the disposable staging directory. Keep
// only a small page cache, never a JS object, Map and TAR closure per file.
function mediaIndex(directory){
  const db=new (require('node:sqlite').DatabaseSync)(path.join(directory,'manifest.sqlite'));
  try{
    db.exec(`PRAGMA journal_mode=OFF; PRAGMA cache_size=-2048;
      CREATE TABLE files(name TEXT UNIQUE COLLATE NOCASE,size INTEGER,sha256 TEXT,seen INTEGER DEFAULT 0);
      BEGIN`);
    const reference=db.prepare('INSERT OR IGNORE INTO files(name) VALUES(?)');
    const exact=db.prepare('SELECT 1 FROM files WHERE name=? AND name=? COLLATE BINARY');
    const next=db.prepare('SELECT rowid,name FROM files WHERE rowid>? ORDER BY rowid LIMIT 512');
    const update=db.prepare('UPDATE files SET size=?,sha256=? WHERE name=?');
    const insert=db.prepare('INSERT OR IGNORE INTO files(name,size,sha256) VALUES(?,?,?)');
    const confirm=db.prepare('UPDATE files SET seen=1 WHERE name=? AND name=? COLLATE BINARY AND size=? AND sha256=? AND seen=0');
    const lookup=db.prepare('SELECT name,size,sha256,seen FROM files WHERE name=? AND name=? COLLATE BINARY AND size>0');
    const received=db.prepare('UPDATE files SET seen=1 WHERE name=?');
    return {
      close:()=>db.close(),
      add(name){
        if(!reference.run(name).changes&&!exact.get(name,name))
          fail('备份媒体名称存在大小写冲突');
      },
      *references(){
        let id=0;
        for(;;){
          const page=next.all(id);if(!page.length)return;
          for(const row of page){id=row.rowid;yield row.name;}
        }
      },
      describe:(name,size=0,sha256='')=>update.run(size,sha256,name),
      missingCount:includeMedia=>db.prepare(includeMedia?'SELECT count(*) AS n FROM files WHERE size=0':'SELECT count(*) AS n FROM files').get().n,
      incomplete:()=>!!db.prepare('SELECT 1 FROM files WHERE seen=0 AND size>0 LIMIT 1').get(),
      unchecked:()=>!!db.prepare('SELECT 1 FROM files WHERE seen=0 LIMIT 1').get(),
      array(missing){
        const select=db.prepare(missing?'SELECT name FROM files WHERE size=0 ORDER BY rowid':
          'SELECT name,size,sha256 FROM files WHERE size>0 ORDER BY rowid');
        return {[Symbol.for('pipi.backupMedia')]:function*(){
          yield '[';let first=true;
          for(const row of select.iterate()){
            if(!first)yield ',';
            first=false;yield JSON.stringify(missing?row.name:row);
          }
          yield ']';
        }};
      },
      verify(name,size,sha256,exporting){
        if(!(exporting?confirm.run(name,name,size,sha256):insert.run(name,size,sha256)).changes)fail('备份媒体清单重复或不匹配');
      },
      get(name){
        const row=lookup.get(name,name);
        if(row)return {...row,path:path.join(directory,'media',name)};
      },
      has:name=>!!lookup.get(name,name),
      received:name=>received.run(name),
      set:(name,file)=>insert.run(name,file.size,file.sha256)
    };
  }catch(error){db.close();throw error;}
}
function checkManifestSize(size){
  if(size>manifestLimit)fail('备份清单超过 512 MiB 上限',413);
}
async function readManifest(filename,size,files,signal,exporting=false){
  checkManifestSize(size);
  try{
    const value=await require('./backup-json-reader.cjs').readManifest(filename,size,signal);
    validateManifest(value,files,exporting);
    return value;
  }catch(error){if(error instanceof SyntaxError)fail('备份清单不是有效 JSON');throw error;}
}
function validateManifest(value,files,exporting){
  const iterable=v=>object(v)&&typeof v[Symbol.iterator]==='function';
  if(!object(value)||value.format!=='pipi-phone-tar'||value.version!==1||typeof value.includeKeys!=='boolean'||typeof value.includeMedia!=='boolean'||!iterable(value.media)||!object(value.state))fail('备份清单格式无效');
  const validFile=file=>object(file)&&Number.isSafeInteger(file.size)&&file.size>=0&&typeof file.sha256==='string'&&/^[a-f0-9]{64}$/.test(file.sha256);
  if(!validFile(value.state)||!Number.isSafeInteger(value.state.uncompressedBytes)||value.state.uncompressedBytes<2)fail('备份资料大小或校验值无效');
  for(const file of value.media){
    if(!value.includeMedia)fail('文字备份不能包含媒体文件');
    if(!validFile(file)||typeof file.name!=='string'||!Media.SAFE_MEDIA_FILE_RE.test(file.name)||file.size<1||file.size>limitFor(file.name))fail('备份媒体清单无效');
    if(file.name.split('.')[0].length===64&&file.name.split('.')[0].toLowerCase()!==file.sha256)fail('备份媒体文件名与校验值不符');
    files.verify(file.name,file.size,file.sha256,exporting);
  }
  if(value.unavailableMedia!==undefined&&!iterable(value.unavailableMedia))fail('备份缺失媒体清单无效');
  let missing=0;
  for(const name of value.unavailableMedia||[]){
    if(typeof name!=='string'||!Media.SAFE_MEDIA_FILE_RE.test(name))fail('备份缺失媒体清单无效');
    files.verify(name,0,'',exporting);missing++;
  }
  if(value.includeMedia&&value.missingMediaCount!==undefined&&value.missingMediaCount!==missing)fail('缺失媒体数量与清单不符');
  if(exporting&&value.includeMedia&&files.unchecked())fail('备份清单不完整');
}
async function writeEntry(filename,contents,{size,sha256},signal,checkSpace,scratch){
  const hash=digest();let received=0;
  const verify=new Transform({transform(chunk,encoding,done){received+=chunk.length;if(received>size){done(new Error('备份文件大小不符'));return;}try{checkSpace(chunk.length);hash.update(chunk);if(scratch)chunk.copy(scratch,received-chunk.length);done(null,chunk);}catch(error){done(error);}}});
  await pipeline(Readable.from(contents),verify,fs.createWriteStream(filename,{flags:'wx',mode:0o600}),{signal});
  if(received!==size||sha256&&hash.digest('hex')!==sha256)fail('备份文件大小或 SHA256 校验失败');
}
async function receive(readable,{dataDir,signal,checkSpace=()=>{}}){
  const directory=await stage(dataDir,'restore-');let manifest,files,scratch,stateReceived=false;
  const cleanup=async()=>{files?.close();files=null;await dispose(directory);};
  try{
    await fs.promises.mkdir(path.join(directory,'media'));
    files=mediaIndex(directory);
    await Tar.unpack(readable,async(entry,contents)=>{
      if(!manifest){
        if(entry.name!=='manifest.json')fail('备份清单必须位于文件开头');
        checkManifestSize(entry.size);
        const filename=path.join(directory,'manifest.json');await writeEntry(filename,contents,entry,signal,checkSpace);
        manifest=await readManifest(filename,entry.size,files,signal);
        return;
      }
      let expected,filename;
      if(entry.name==='state.json.gz'){
        if(stateReceived)fail('备份包含重复文件');
        stateReceived=true;expected=manifest.state;filename=path.join(directory,entry.name);
      }
      else if(entry.name.startsWith('media/')){
        const name=entry.name.slice(6);expected=files.get(name);
        if(!expected)fail('备份包含清单以外的媒体');
        if(expected.seen)fail('备份包含重复文件');
        files.received(name);filename=expected.path;
      }else fail('备份包含不支持的文件');
      if(entry.size!==expected.size)fail('备份文件大小与清单不符');
      const media=entry.name.startsWith('media/');
      if(media&&(!scratch||scratch.length<expected.size))scratch=Buffer.allocUnsafe(expected.size);
      await writeEntry(filename,contents,expected,signal,checkSpace,media?scratch:undefined);
      if(media){
        const name=entry.name.slice(6),bytes=scratch.subarray(0,expected.size);
        const parsed=Media.SAFE_FILE_RE.test(name)?Media.decodeImageInput(bytes):Media.decodeAudioInput(bytes);
        const extension=path.extname(name).slice(1).toLowerCase(),normalized=extension==='jpeg'?'jpg':extension==='mp4'?'m4a':extension;
        if(parsed.ext!==normalized)fail('备份媒体内容与文件格式不符');
      }
    });
    if(!manifest||!stateReceived||files.incomplete())fail('备份缺少清单中的文件');
    checkSpace(manifest.state.uncompressedBytes);
    const filename=path.join(directory,'payload.json');let uncompressed=0;
    await pipeline(fs.createReadStream(path.join(directory,'state.json.gz')),zlib.createGunzip(),counter(manifest.state.uncompressedBytes,(total,bytes)=>{uncompressed=total;checkSpace(bytes);}),fs.createWriteStream(filename,{flags:'wx',mode:0o600}),{signal});
    if(uncompressed!==manifest.state.uncompressedBytes)fail('备份资料解压大小与清单不符');
    let payload;
    try{payload=await require('./backup-json-reader.cjs').read(filename,uncompressed,signal,false,{stageMessages:true});}
    catch(error){if(error.status||error.name==='AbortError')throw error;fail('备份资料不是有效 JSON');}
    if(!object(payload)||payload.format!=='pipi-phone'||payload.version!==1||!object(payload.state)||payload.media!==undefined||!manifest.includeKeys&&payload.modelKeys!==undefined)fail('备份资料格式无效');
    if(manifest.dataVersion!==undefined&&manifest.dataVersion!==payload.dataVersion)fail('备份资料版本与清单不符');
    inlineMedia(directory,payload,checkSpace);
    for(const name of mediaNames(payload))if(!files.has(name)&&Media.describeMediaFile(directory,name))files.set(name,{name,path:path.join(directory,'media',name),size:Media.describeMediaFile(directory,name).size,sha256:await hashFile(path.join(directory,'media',name),signal)});
    function prepare(message){
      inlineMedia(directory,message,checkSpace,name=>{
        if(files.has(name))return;
        const file=Media.describeMediaFile(directory,name);
        files.set(name,{size:file.size,sha256:digest().update(fs.readFileSync(file.path)).digest('hex')});
      });
    }
    return {directory,manifest,payload,files,prepare,dispose:cleanup};
  }catch(error){await cleanup();if(error.status)throw error;if(error.name==='AbortError')throw error;logger.error('读取 TAR 备份失败',error);fail('备份文件无效或没有传输完整');}
}
async function receiveJson(readable,{dataDir,signal,checkSpace,limit}){
  const directory=await stage(dataDir,'restore-'),filename=path.join(directory,'legacy.json');
  try{
    let size=0;
    await pipeline(Readable.from(readable),counter(limit,(total,n)=>{checkSpace(n);size=total;}),fs.createWriteStream(filename,{flags:'wx',mode:0o600}),{signal});
    const body=await require('./backup-json-reader.cjs').read(filename,size,signal,true,{stageMessages:true});
    if(body?.confirm!==true)fail('恢复需要 confirm: true');
    const payload=body.backup,files=new Map();
    return {directory,payload,files,dispose:()=>dispose(directory),async stageMedia(state){
      const release=Media.installSpaceCheck(directory,checkSpace);
      try{
        const unavailable=payload.media===undefined?new Set():Media.restoreImages(directory,state,payload.media,payload.unavailableMedia);
        const legacy=new Set(unavailable);
        if(payload.media===undefined)for(const name of Media.backupReferences(state)){
          if(payload.dataVersion)fail('完整备份缺少已引用的媒体');
          if(Media.describeMediaFile(dataDir,name))legacy.add(name);
        }
        Media.externalize(directory,state,{unavailable:legacy});
        for(const name of Media.backupReferences(state)){
          const file=Media.describeMediaFile(directory,name);
          if(file)files.set(name,{name,path:file.path,size:file.size,sha256:await hashFile(file.path,signal)});
        }
        return unavailable;
      }finally{release();}
    }};
  }catch(error){await dispose(directory);if(error instanceof SyntaxError)fail('JSON 格式无效');throw error;}
}
// Persist the promotion intent before linking. An uncommitted restore owns
// only absent destinations. Recovery additionally verifies their contents.
function recover(directory,dataDir,committed){
  const marker=path.join(directory,'promote.json');
  if(!fs.existsSync(marker)||committed(path.basename(directory)))return;
  const media=path.join(dataDir,'media');
  if(fs.lstatSync(media,{throwIfNoEntry:false})?.isSymbolicLink())fail('媒体目录无效');
  for(const {name,sha256} of JSON.parse(fs.readFileSync(marker,'utf8'))){
    if(!Media.SAFE_MEDIA_FILE_RE.test(name))fail('恢复记录无效');
    const file=Media.describeMediaFile(dataDir,name);
    if(file&&digest().update(fs.readFileSync(file.path)).digest('hex')===sha256)fs.unlinkSync(file.path);
  }
}
async function merge(received,dataDir,payload,{checkSpace=()=>{}}={}){
  const selected=[...mediaNames(payload)].filter(name=>received.files.has(name)),created=[];
  checkSpace(0);
  const directory=path.join(path.resolve(dataDir),'media');await fs.promises.mkdir(directory,{recursive:true});if(fs.lstatSync(directory).isSymbolicLink())fail('媒体目录无效');
  const rollback=async()=>{for(const filename of created)await fs.promises.unlink(filename);};
  try{
    const pending=[];
    for(const name of selected){
      const file=received.files.get(name),target=path.join(directory,name),existing=fs.lstatSync(target,{throwIfNoEntry:false});
      if(existing){if(!existing.isFile()||existing.isSymbolicLink()||await hashFile(target)!==file.sha256)fail('现有同名媒体文件内容不符',409);continue;}
      pending.push({name,sha256:file.sha256});
    }
    if(received.directory&&pending.length){
      const marker=path.join(received.directory,'promote.json');
      await fs.promises.writeFile(marker+'.tmp',JSON.stringify(pending),{flag:'wx',mode:0o600,flush:true});
      await fs.promises.rename(marker+'.tmp',marker);
    }
    for(const {name} of pending){
      const target=path.join(directory,name);
      await linkOrCopy(received.files.get(name).path,target,checkSpace);created.push(target);
    }
    return rollback;
  }catch(error){await rollback();throw error;}
}
function missingMedia(state,available,at){
  const expired=new Map();
  function mark(row,flat=false){
    const meta=flat?row:(row.meta||{}),image=flat?(row.image||(row.type==='image'&&Media.isMediaUrl(row.content)?row.content:'')):row.type==='image'?row.content:meta.image;
    const kind=image&&!available(image)?'image':meta.audio&&!available(meta.audio)?'voice':'';
    if(kind){if(!flat)row.meta??={};const target=flat?row:row.meta;if(row.type==='image')row.content='';delete target.image;delete target.audio;delete target.modelImage;target.expired={kind,at};if(row.id&&!stage)expired.set(row.id,target.expired);}
    const target=flat?row:row.meta;if(target){for(const key of ['thumb','modelImage'])if(target[key]&&!available(target[key]))delete target[key];}
    if(row.type==='forward')for(const entry of meta.entries||[])mark(entry);
  }
  const stage=state.messages[Symbol.for('pipi.stagedMessages')];
  const visit=fn=>{if(stage)stage.editMedia(fn);else for(const row of state.messages)fn(row);};
  visit(row=>mark(row));
  visit(row=>{const q=row.meta?.quote;if(!q)return;mark(q,true);const missing=stage?stage.get(q.messageId)?.meta?.expired:expired.get(q.messageId);if(missing){q.expired=missing;if(q.type==='image')q.content='';delete q.image;delete q.audio;delete q.modelImage;}});
}
function create({dataDir,version,committed=()=>false,recoverStaging=()=>true,now=Date.now,checkSpace=()=>{}}){
  const root=stagingRoot(dataDir),tokens=new Map(),preparing=new Set();let closed=false;
  for(const name of fs.readdirSync(root))if(/^(prepare|restore)-[a-zA-Z\d]+$/.test(name)){
    const dir=path.join(root,name);
    if(!fs.lstatSync(dir).isDirectory()||!recoverStaging(name))continue;
    if(name.startsWith('restore-'))recover(dir,dataDir,committed);
    fs.rmSync(dir,{recursive:true,force:true});
  }
  async function purge(){for(const [token,item] of tokens)if(item.expires<=now()){tokens.delete(token);await item.dispose();}}
  const timer=setInterval(()=>purge().catch(error=>logger.error('清理备份临时文件失败',error)),30000);timer.unref();
  async function prepareSnapshot(payload,{session,includeKeys,includeMedia,signal,messageRows}){
    await purge();const directory=await stage(dataDir,'prepare-');
    let index;
    try{
      await fs.promises.mkdir(path.join(directory,'media'));
      index=mediaIndex(directory);
      inlineMedia(directory,payload,checkSpace);
      for(const name of mediaNames(payload))index.add(name);
      function* exportMessages(){
        for(const json of messageRows()){
          if(!/\/api\/media\/|data:(?:image|audio)\/|\\/i.test(json)){yield json;continue;}
          const message=JSON.parse(json);
          inlineMedia(directory,message,checkSpace);
          for(const name of Media.backupReferences(message))index.add(name);
          yield JSON.stringify(message);
        }
      }
      let uncompressedBytes=0;
      const statePath=path.join(directory,'state.json.gz');await pipeline(Readable.from(jsonBytes(payload,messageRows?exportMessages:undefined)),counter(Number.MAX_SAFE_INTEGER,size=>{uncompressedBytes=size;}),zlib.createGzip(),counter(Infinity,(size,bytes)=>checkSpace(bytes)),fs.createWriteStream(statePath,{flags:'wx',mode:0o600}),{signal});
      if(includeMedia)for(const name of index.references()){
        checkAbort(signal);let filename=path.join(directory,'media',name);
        if(!fs.existsSync(filename)){
          const file=Media.describeMediaFile(dataDir,name);
          if(!file){index.describe(name);continue;}
          checkSpace(0);await linkOrCopy(file.path,filename,checkSpace);
        }
        const size=(await fs.promises.stat(filename)).size;
        if(size>limitFor(name)){index.describe(name);continue;}
        try{
          const bytes=await fs.promises.readFile(filename,{signal});
          const sha256=Media.checkedImage(name,bytes);
          index.describe(name,size,sha256);
        }catch(error){
          if(error.code!=='BACKUP_MEDIA'&&error.code!=='ENOENT')throw error;
          index.describe(name);
        }
      }
      const missingMediaCount=index.missingCount(includeMedia);
      const manifest={format:'pipi-phone-tar',version:1,appVersion:version,dataVersion:payload.dataVersion,exportedAt:new Date(now()).toISOString(),
        includeKeys,includeMedia,missingMediaCount,unavailableMedia:index.array(true),media:index.array(false),
        state:{size:(await fs.promises.stat(statePath)).size,sha256:await hashFile(statePath,signal),uncompressedBytes}};
      const manifestPath=path.join(directory,'manifest.json');
      await pipeline(Readable.from(jsonBytes(manifest)),counter(Infinity,(size,bytes)=>{checkManifestSize(size);checkSpace(bytes);}),
        fs.createWriteStream(manifestPath,{flags:'wx',mode:0o600}),{signal});
      const manifestSize=(await fs.promises.stat(manifestPath)).size;
      // Reopen through the importer before issuing a token. The checked
      // on-disk rows also drive the archive, without retaining the index.
      const checked=await readManifest(manifestPath,manifestSize,index,signal,true);
      if(checked.includeMedia!==includeMedia||checked.includeKeys!==includeKeys||checked.dataVersion!==payload.dataVersion||
        checked.missingMediaCount!==missingMediaCount||checked.state.size!==manifest.state.size||
        checked.state.sha256!==manifest.state.sha256||checked.state.uncompressedBytes!==uncompressedBytes)fail('备份资料与清单不符');
      index.close();index=null;
      const entries={*[Symbol.iterator](){
        yield {name:'manifest.json',size:manifestSize,open:()=>fs.createReadStream(manifestPath)};
        yield {name:'state.json.gz',size:checked.state.size,open:()=>fs.createReadStream(statePath)};
        for(const {name,size} of checked.media)yield {name:'media/'+name,size,open:()=>fs.createReadStream(path.join(directory,'media',name))};
      }};
      if(closed)fail('服务器正在关闭，请稍后重试',503,'SERVER_CLOSING');
      const suffix=!includeMedia?'-text-only':missingMediaCount?'-partial-'+missingMediaCount:'';
      const token=crypto.randomBytes(32).toString('hex'),filename='pipi-backup-'+new Date(now()).toISOString().slice(0,10)+suffix+'.tar';
      const item={token,session,expires:now()+300000,filename,estimatedBytes:Tar.lengthOf(entries),entries,dispose:()=>dispose(directory)};tokens.set(token,item);
      return {token,estimatedBytes:item.estimatedBytes,filename,missingMediaCount};
    }catch(error){index?.close();await dispose(directory);throw error;}
  }
  async function prepare(payload,options){if(closed)fail('服务器正在关闭，请稍后重试',503);const task=prepareSnapshot(payload,options);preparing.add(task);try{return await task;}finally{preparing.delete(task);}}
  function take(token,session){const item=tokens.get(token);if(!item||item.session!==session)fail('备份下载链接无效或已使用',403,'BACKUP_TOKEN');if(item.expires<=now()){tokens.delete(token);item.dispose().catch(error=>logger.error('清理过期备份失败',error));fail('备份下载链接已过期，请重新准备',410,'BACKUP_TOKEN_EXPIRED');}tokens.delete(token);return item;}
  return {prepare,take,checkSpace,receiveJson:options=>receiveJson(options.readable,{...options,dataDir,checkSpace}),receive:options=>receive(options.readable,{...options,dataDir,checkSpace}),merge:(received,payload)=>merge(received,dataDir,payload,{checkSpace}),missingMedia,pack:Tar.pack,async close(){closed=true;clearInterval(timer);await Promise.allSettled([...preparing]);await Promise.all([...tokens.values()].map(item=>item.dispose()));tokens.clear();}};
}
module.exports={create,receive,merge,missingMedia,jsonBytes,manifestLimit};
