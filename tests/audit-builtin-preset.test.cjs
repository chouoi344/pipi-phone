// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const S=require('../lib/state.cjs');
const Media=require('../lib/media-store.cjs');
const Images=require('../lib/engine/model-images.cjs');
const Photo=require('../lib/engine/photo-core.cjs');
const root=path.resolve(__dirname,'..');
const source=path.join(root,'lib/builtin-presets/gege');
const original=require(path.join(source,'manifest.json'));
const names=['avatar.jpg','face-01.jpg','face-02.png','face-03.png'];
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const api='/api/preset-market',detail=api+'/builtin/gege',save=api+'/builtin/import';
const mediaFiles=dir=>fs.existsSync(path.join(dir,'media'))?fs.readdirSync(path.join(dir,'media')).sort():[];
const refs=p=>[p.avatar,...p.faceReferences];
async function fixture(t,{local=false,initialState}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-builtin-')),dataDir=path.join(dir,'data');
  let app;
  t.after(async()=>{await app?.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});});
  let home=root;
  const gate={};
  if(local){
    home=path.join(dir,'local-node-app');
    const phone=path.join(dir,'phone');
    await require('../scripts/build-assets.cjs').writeRelease(phone,{dev:false});
    const manifest=await require('../scripts/build-local-server.cjs').build(home,phone);
    for(const file of ['manifest.json',...names]){
      const item='lib/builtin-presets/gege/'+file;
      assert.ok(manifest.files.includes(item));
      assert.ok(fs.readFileSync(path.join(home,item)).equals(fs.readFileSync(path.join(root,item))));
    }
    for(const file of manifest.web){
      const dest=path.join(home,'phone',file);
      fs.mkdirSync(path.dirname(dest),{recursive:true});
      fs.copyFileSync(path.join(phone,file),dest);
    }
    gate['X-Pipi-Local-Gate']=crypto.randomBytes(32).toString('hex');
  }
  app=require(path.join(home,'server.cjs')).createApp({host:'127.0.0.1',port:0,dataDir,initialState,
    localMode:local,localGateSecret:gate['X-Pipi-Local-Gate'],presetMarketUrl:'',providerUrlAllowlist:[],mediaTimers:false,
    presetMarketFetch:()=>assert.fail('offline catalog must not fetch')});
  const origin='http://127.0.0.1:'+(await app.listen()).port;
  const headers={...gate,Origin:origin};
  const raw=(route,payload,extra)=>fetch(origin+route,{headers:{...headers,...extra},
    ...(payload?{method:'POST',body:JSON.stringify(payload)}:{})});
  const request=async(route,payload,extra)=>{
    const response=await raw(route,payload,extra);
    assert.equal(response.status,200,route);
    return response.json();
  };
  assert.equal((await raw(detail)).status,401);
  headers['Content-Type']='application/json';
  const setup=await raw('/api/setup',{displayName:'验收',password:crypto.randomUUID()});
  assert.equal(setup.status,200);
  headers.Cookie=setup.headers.get('set-cookie').split(';')[0];
  headers['X-CSRF-Token']=(await setup.json()).csrfToken;
  const action=(type,payload)=>request('/api/action',{type,payload});
  const imported=()=>app.db.prepare('SELECT value FROM meta WHERE key=?').get('builtinPreset:gege')?.value;
  return {dataDir,raw,request,imported,action,app,home};
}
function verifyPersona(p){
  assert.equal(p.name,'哥哥');
  assert.equal(p.city,'天行市');
  assert.equal(p.prompt.length,5915);
  assert.equal(sha(p.prompt),'e52e235af873d4be40e9c8320e388293f505c8b5acabb419028b497ca24a4b03');
  assert.equal(p.prompt,original.prompt);
  assert.deepEqual(p.bodyReferences,[]);
  assert.deepEqual(Object.keys(p).sort(),['id','name','city','prompt','folderId','createdAt','avatar','faceReferences','bodyReferences','userIdentity'].sort());
  assert.equal(p.userIdentity,'');
  assert.deepEqual(refs(p),names.map(n=>'/api/media/'+sha(fs.readFileSync(path.join(source,n)))+path.extname(n)));
}
test('original preset is read-only before import, with authenticated images and no media writes',async t=>{
  const {request,raw,dataDir,imported}=await fixture(t);
  const before=await request('/api/state'),files=mediaFiles(dataDir);
  const p=await request(detail);
  assert.equal(p.prompt,original.prompt);
  const paths=refs(p);
  assert.equal(paths.length,4);
  for(const [i,file] of names.entries()){
    const image=await raw(paths[i]);
    assert.equal(image.status,200);
    assert.equal(image.headers.get('content-type'),file.endsWith('.jpg')?'image/jpeg':'image/png');
    assert.ok(Buffer.from(await image.arrayBuffer()).equals(fs.readFileSync(path.join(source,file))));
  }
  assert.equal((await raw(detail+'/manifest.json')).status,404);
  assert.equal((await raw(save,{presetId:'unknown'})).status,404);
  assert.equal((await raw(save,{presetId:'gege'},{'X-CSRF-Token':''})).status,403);
  assert.deepEqual(mediaFiles(dataDir),files);
  assert.equal((await request('/api/state')).revision,before.revision);
  assert.equal(imported(),undefined);
});
test('concurrent imports return one id, respect edits and folders, then permit reimport after deletion',async t=>{
  const {request,action,imported}=await fixture(t);
  const before=await request('/api/sync');
  const make=()=>request(save,{presetId:'gege',name:'拒绝替换',modelId:'x',voiceId:'y'},{'X-Pipi-State-Mode':'delta','X-Pipi-Sync-Cursor':before.cursor});
  const replies=await Promise.all([make(),make()]);
  assert.equal(replies.filter(r=>r.created).length,1);
  const id=imported();
  for(const r of replies){
    assert.equal(r.personaId,id);
    assert.equal(r.sync.mode,'delta');
    assert.equal(r.sync.changes.replace.rolePersonas.length,1);
    verifyPersona(r.sync.changes.replace.rolePersonas[0]);
  }
  const folder=(await action('personaFolder.save',{name:'自定义'})).state.personaFolders[0];
  await action('rolePersona.save',{id,name:'改名',prompt:'只保留编辑内容',folderId:folder.id});
  const again=await request(save,{presetId:'gege'});
  assert.equal(again.created,false);
  const [edited]=again.state.rolePersonas;
  assert.deepEqual([edited.name,edited.prompt,edited.folderId],['改名','只保留编辑内容',folder.id]);
  const item=async()=>(await request(api+'?scope=builtin')).builtins[0];
  assert.equal((await item()).personaId,id);
  await action('rolePersona.delete',{id});
  assert.equal((await item()).personaId,'');
  const next=await request(save,{presetId:'gege'});
  assert.notEqual(next.personaId,id);
  assert.equal(next.personaId,imported());
  verifyPersona(next.state.rolePersonas[0]);
});
test('a self-created exact match is linked without replacing any user fields, a name alone is insufficient',async t=>{
  const {request,action,imported,dataDir}=await fixture(t);
  await action('rolePersona.save',{name:original.name,prompt:'不同正文'});
  assert.equal((await request(detail)).personaId,'');
  const user=await action('rolePersona.save',{name:original.name,prompt:original.prompt,city:'我的城市',greeting:'保留'});
  assert.equal((await request(detail)).personaId,user.createdId);
  const files=mediaFiles(dataDir);
  const result=await request(save,{presetId:'gege'});
  assert.equal(result.created,false);
  assert.equal(imported(),user.createdId);
  assert.deepEqual(result.state.rolePersonas,user.state.rolePersonas);
  assert.deepEqual(mediaFiles(dataDir),files);
});
test('a full library leaves the import link and media untouched',async t=>{
  const {raw,dataDir,imported}=await fixture(t,{initialState:()=>{
    const s=S.initial();
    for(let i=0;i<100;i++)S.apply(s,'rolePersona.save',{name:String(i),prompt:'设定'});
    return s;
  }});
  const before=mediaFiles(dataDir);
  assert.equal((await raw(save,{presetId:'gege'})).status,413);
  assert.equal(imported(),undefined);
  assert.deepEqual(mediaFiles(dataDir),before);
});
for(const local of [false,true])test((local?'extracted Android local server':'desktop')+' imports without a model, creates a friend and keeps all source images',async t=>{
  const {dataDir,request,raw,action}=await fixture(t,{local});
  assert.equal(Boolean((await request('/api/status')).localMode),local);
  if(local)assert.match(await (await raw('/')).text(),/\/dist\/app\.bundle\.js/);
  const listing=await request(api+'?scope=builtin');
  assert.equal(listing.configured,false);
  assert.equal(listing.builtins[0].name,'哥哥');
  const result=await request(save,{presetId:'gege'});
  assert.equal(result.state.roles.length,0);
  const p=result.state.rolePersonas[0];
  verifyPersona(p);
  const created=await action('role.save',{name:p.name,rolePersonaId:p.id,proactive:false});
  const {state}=created,r=state.roles[0];
  assert.equal(S.rolePrompt(state,r),p.prompt);
  assert.deepEqual([r.outreachEnabled,r.momentsAutoEnabled,r.proactive],[true,true,false]);
  assert.deepEqual([r.city,r.region,r.modelId,r.voiceId,r.avatar],['天行市','天行市','','',p.avatar]);
  assert.ok(!r.personaModel);
  assert.deepEqual(Photo.selectReferences(r,{}).references,p.faceReferences);
  const js=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
  const ctx={state,route:{name:'chat',arg:r.id},window:{PipiChatReadiness:require('../public/chat-readiness.js')}};
  vm.runInNewContext(js.slice(js.indexOf('  function needsChatModel('),js.indexOf('  function openChatModelGuide(')),ctx);
  assert.equal(ctx.needsChatModel(true),true);
  assert.match(ctx.modelGuide(),/去配置/);
  for(const [i,url] of refs(r).entries()){
    const originalBytes=fs.readFileSync(path.join(source,names[i]));
    assert.ok(Media.resolveImageBytes(dataDir,url).buffer.equals(originalBytes));
    if(!local){
      const prepared=await Images.prepare(dataDir,url);
      const baseline=await Images.prepare(undefined,'data:image/'+(names[i].endsWith('.jpg')?'jpeg':'png')+';base64,'+originalBytes.toString('base64'));
      assert.ok(Images.bytes(dataDir,url).buffer.equals(Media.decodeImageInput(baseline.url).buffer));
      assert.ok(Math.max(prepared.width,prepared.height)<=1280&&prepared.bytes<=512*1024);
    }
  }
});
