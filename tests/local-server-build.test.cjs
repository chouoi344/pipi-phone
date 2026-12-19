// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto'),{execFileSync}=require('node:child_process');
const {build}=require('../scripts/build-local-server.cjs'),{verifyMergedAssets}=require('./helpers/android-merged-assets.cjs');
const root=path.resolve(__dirname,'..');
async function fixture(t){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-local-server-build-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const phone=path.join(directory,'phone');await fs.mkdir(phone);
  const bytes=Buffer.from('<!doctype html><title>Build fixture</title>\n'),hash=createHash('sha256').update(bytes).digest('hex');
  const bundle={sha256:createHash('sha256').update('index.html\n').update(bytes).update('\n').digest('hex'),assets:{'/index.html':hash.slice(0,16)}};
  await fs.writeFile(path.join(phone,'index.html'),bytes);await fs.writeFile(path.join(phone,'bundle.json'),JSON.stringify(bundle)+'\n');
  return {directory,phone,bundle};
}
test('local-server CLI writes the selected default/FCM asset directories and binds their actual Web bytes',async t=>{
  const {directory,phone}=await fixture(t),results=[];
  for(const mode of ['build','build-fcm']){
    const assets=path.join(directory,mode,'generated/localAssets'),output=path.join(assets,'local-server');
    execFileSync(process.execPath,[path.join(root,'scripts/build-local-server.cjs'),'--out',output,'--phone',phone],{stdio:'pipe'});
    await fs.cp(phone,path.join(assets,'phone'),{recursive:true});
    results.push(verifyMergedAssets(assets));
    for(const name of ['lib/provider-speech.cjs','lib/routes/request-signal.cjs','public/network-request.js','public/chat-readiness.js','lib/provider-dialogue.cjs','lib/provider-image.cjs','lib/image-receipt.cjs','public/model-protocols.js']){
      assert.deepEqual(await fs.readFile(path.join(output,name)),await fs.readFile(path.join(root,name)));
    }
    const models=require(path.join(output,'lib/engine/models.cjs'));
    assert.equal(models.hasReadyChatModel({settings:{ai:{sources:[],models:[],assign:{chat:''}}}}),false);
  }
  assert.equal(results[0].webSha256,results[1].webSha256);assert.equal(results[0].runtimeSha256,results[1].runtimeSha256);
  const check=execFileSync(process.execPath,[path.join(root,'tests/android-fcm-build.cjs'),'--check-assets',path.join(directory,'build/generated/localAssets'),path.join(directory,'build-fcm/generated/localAssets')],{encoding:'utf8'});
  assert.match(check,/PASS default and FCM merged assets/);
  const assets=path.join(directory,'build-fcm/generated/localAssets');
  await fs.appendFile(path.join(assets,'phone/index.html'),'changed');
  assert.throws(()=>verifyMergedAssets(assets),/Merged phone asset version/);
  await fs.copyFile(path.join(phone,'index.html'),path.join(assets,'phone/index.html'));
  await fs.appendFile(path.join(assets,'local-server/server.cjs'),'\n// changed runtime');
  assert.throws(()=>verifyMergedAssets(assets),/Merged runtime bytes/);
});
test('local-server rebuild retires only stale manifest-owned files and keeps unowned files',async t=>{
  const {directory,phone}=await fixture(t),output=path.join(directory,'local-server');
  await build(output,phone);
  const manifest=JSON.parse(await fs.readFile(path.join(output,'manifest.json'),'utf8'));
  manifest.files.push('lib/retired-runtime.cjs');await fs.writeFile(path.join(output,'lib/retired-runtime.cjs'),'old generated file');
  await fs.writeFile(path.join(output,'notes.txt'),'user file');await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify(manifest));
  await build(output,phone);
  await assert.rejects(fs.access(path.join(output,'lib/retired-runtime.cjs')),{code:'ENOENT'});
  assert.equal(await fs.readFile(path.join(output,'notes.txt'),'utf8'),'user file');
});
test('local-server cleanup rejects traversal and source/phone output targets before deleting files',async t=>{
  const {directory,phone}=await fixture(t),output=path.join(directory,'local-server'),outside=path.join(directory,'keep.txt');
  await fs.mkdir(output);await fs.writeFile(outside,'keep');await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify({files:['../keep.txt']}));
  await assert.rejects(build(output,phone),/Invalid generated runtime path/);assert.equal(await fs.readFile(outside,'utf8'),'keep');
  for(const target of [root,path.join(root,'lib'),phone,directory])await assert.rejects(build(target,phone),/must be separate/);
});
test('local-server cleanup rejects a generated subdirectory linked outside the output',async t=>{
  const {directory,phone}=await fixture(t),output=path.join(directory,'local-server'),outside=path.join(directory,'outside');
  await fs.mkdir(output);await fs.mkdir(outside);await fs.writeFile(path.join(outside,'keep.cjs'),'keep');
  const linked=path.join(output,'linked');
  try{await fs.symlink(outside,linked,process.platform==='win32'?'junction':'dir');}
  catch(error){
    if(process.platform!=='win32'||error.code!=='EPERM')throw error;
    t.diagnostic('Junction creation unavailable. Simulating the link metadata, keeping the real filesystem cleanup assertions.');
    await fs.mkdir(linked);
    await fs.writeFile(path.join(linked,'keep.cjs'),'keep');
    const lstat=fs.lstat,canonical=await fs.realpath(linked);
    t.mock.method(fs,'lstat',async (file,...args)=>{
      const info=await lstat(file,...args);
      if(file===canonical)info.isSymbolicLink=()=>true;
      return info;
    });
  }
  await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify({files:['linked/keep.cjs']}));
  await assert.rejects(build(output,phone),/must not use a symbolic link/);assert.equal(await fs.readFile(path.join(outside,'keep.cjs'),'utf8'),'keep');
  assert.equal(await fs.readFile(path.join(linked,'keep.cjs'),'utf8'),'keep');
});
test('Gradle syncLocalServer passes the active build directory and phone directory explicitly',async()=>{
  const gradle=await fs.readFile(path.join(root,'android/app/build.gradle'),'utf8');
  assert.match(gradle,/commandLine 'node', new File\(phoneRoot,'scripts\/build-local-server\.cjs'\), '--out', new File\(localAssets\.get\(\)\.asFile, 'local-server'\)\.absolutePath, '--phone', new File\(packagedWeb, 'phone'\)\.absolutePath/);
  assert.match(gradle,/Missing local server[\s\S]*?--out[\s\S]*?localAssets\.get\(\)\.asFile[\s\S]*?--phone/);
});
