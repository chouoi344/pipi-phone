// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {Readable}=require('node:stream');
const Streaming=require('../lib/streaming-backup.cjs'),Media=require('../lib/media-store.cjs');
const {appSource}=require('./fixtures/app-source.cjs');

test('A-01 Android denied links use exclusive copies both ways and failed merge rolls back only new files',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'audit59-backup-')),target=path.join(root,'new');
  const sizes=[],source=Streaming.create({dataDir:root,checkSpace:n=>sizes.push(n)});
  t.after(async()=>{await source.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:3});});
  const png=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png'));
  const wav=Buffer.alloc(204);wav.write('RIFF');wav.writeUInt32LE(196,4);wav.write('WAVEfmt ',8);
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);
  wav.writeUInt32LE(16000,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(160,40);
  const image=Media.saveImage(root,png),audio=Media.saveAudio(root,wav);
  const payload={format:'pipi-phone',version:1,state:{messages:[{type:'image',content:image},{type:'voice',meta:{audio}}]}};
  t.mock.method(fs.promises,'link',async()=>{throw Object.assign(Error('denied'),{code:'EACCES'});});
  const copy=fs.promises.copyFile;
  t.mock.method(fs.promises,'copyFile',async(from,to,flags)=>{assert.equal(flags,fs.constants.COPYFILE_EXCL);return copy(from,to,flags);});
  const prepared=await source.prepare(payload,{session:'test',includeKeys:false,includeMedia:true});
  assert.equal(prepared.missingMediaCount,0);assert.ok(sizes.includes(png.length)&&sizes.includes(wav.length));
  const snapshot=source.take(prepared.token,'test');
  const received=await Streaming.receive(Readable.from(source.pack(snapshot.entries)),{dataDir:target});
  await snapshot.dispose();
  const files=path.join(target,'media'),read=(dir,ref)=>fs.readFileSync(path.join(dir,'media',path.basename(ref)));
  const existing=Media.saveImage(target,Buffer.concat([png,Buffer.from('untouched')]));
  let copies=0;
  await assert.rejects(Streaming.merge(received,target,received.payload,{checkSpace:n=>{
    if(n&&++copies===2)throw Object.assign(Error('full'),{code:'ENOSPC'});
  }}),{code:'ENOSPC'});
  assert.deepEqual(fs.readdirSync(files),[path.basename(existing)]);
  assert.deepEqual(read(root,image),png);assert.deepEqual(read(root,audio),wav);
  await Streaming.merge(received,target,received.payload);
  assert.deepEqual(read(target,image),png);assert.deepEqual(read(target,audio),wav);
  const rollback=await Streaming.merge(received,target,received.payload);
  await rollback();assert.deepEqual(read(target,image),png);assert.deepEqual(read(target,audio),wav);
  fs.writeFileSync(path.join(files,path.basename(image)),'conflict');
  await assert.rejects(Streaming.merge(received,target,received.payload),{status:409});
  assert.equal(read(target,image).toString(),'conflict');
  await received.dispose();
});

test('A-03 Android completion refreshes a still open backup page with server time after the picker returns',async()=>{
  const window=new EventTarget(),note={innerHTML:''};
  window.Pipi={isLocalMode:()=>false};
  vm.runInNewContext(appSource('settings-pages'),{window});
  let lastBackupAt=null,calls=0;
  const deps={routes:new Map(),route:{name:'backup'},view:{querySelector:()=>note},sessionWritable:()=>true,
    api:async route=>{assert.equal(route,'/api/status');calls++;return {lastBackupAt};}};
  window.PipiAppModules.settingsPages(deps);
  const event=new Event('pipi:route-change');event.detail=deps.route;
  window.dispatchEvent(event);await new Promise(setImmediate);
  assert.match(note.innerHTML,/尚未导出/);
  lastBackupAt=Date.now();
  window.dispatchEvent(new Event('pipi:backup-saved'));await new Promise(setImmediate);
  assert.equal(deps.lastBackupAt,lastBackupAt);assert.match(note.innerHTML,/上次导出备份：今天/);
  deps.route={name:'chats'};
  window.dispatchEvent(new Event('pipi:backup-saved'));await new Promise(setImmediate);
  assert.equal(calls,2);
});

test('A-02 only a single image with capture requests a camera output grant; gallery stays read-only',()=>{
  const root=path.resolve(__dirname,'../android/app/src/main'),java=path.join(root,'java/com/pipiphone/app');
  const activity=fs.readFileSync(path.join(java,'MainActivity.java'),'utf8');
  const manifest=fs.readFileSync(path.join(root,'AndroidManifest.xml'),'utf8');
  const gallery=fs.readFileSync(path.join(java,'PickedImageProvider.java'),'utf8');
  assert.ok(activity.includes('params.isCaptureEnabled()'));
  assert.match(activity,/params\.getMode\(\)\s*==\s*(?:WebChromeClient\.)?FileChooserParams\.MODE_OPEN\b/);
  assert.ok(activity.includes('MediaStore.ACTION_IMAGE_CAPTURE')&&activity.includes('MediaStore.EXTRA_OUTPUT'));
  assert.ok(activity.includes('revokeUriPermission('));
  assert.match(manifest,/android:name="\.MainActivity\$CameraOutputProvider"[^>]*android:exported="false"[^>]*android:grantUriPermissions="true"/);
  assert.doesNotMatch(manifest,/android\.permission\.CAMERA/);
  assert.match(gallery,/!"r"\.equals\(mode\)/);assert.doesNotMatch(gallery,/MODE_WRITE_ONLY|MODE_READ_WRITE/);
});
