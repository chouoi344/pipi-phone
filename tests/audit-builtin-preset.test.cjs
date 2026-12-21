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
const names=['avatar.jpg','face-01.jpg','face-02.png','face-03.png'];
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
    assert.deepEqual(manifest.files.filter(f=>f.includes('builtin-presets/')),['lib/builtin-presets/index.cjs']);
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
for(const local of [false,true])test((local?'打包本地服务':'网页')+'空目录拒绝旧 ID，已导入的人设与媒体仍可编辑和建好友',async t=>{
  const {request,raw,action,dataDir,imported,app}=await fixture(t,{local});
  const originals=await Promise.all(names.map((_,i)=>require('sharp')({
    create:{width:24,height:32,channels:3,background:{r:30,g:60*i,b:120}}
  }).png().toBuffer()));
  const [avatar,...faceReferences]=originals.map(buf=>Media.saveImage(dataDir,buf));
  const saved=await action('rolePersona.save',{name:'小禾',city:'春城',prompt:'喜欢读书。',avatar,faceReferences});
  const p=saved.state.rolePersonas[0];
  app.db.prepare('INSERT OR REPLACE INTO meta(key,value) VALUES(?,?)').run('builtinPreset:gege',p.id);
  const before=await request('/api/state'),files=mediaFiles(dataDir);
  for(const endpoint of [api,api+'?scope=builtin'])assert.deepEqual((await request(endpoint)).builtins,[]);
  for(const url of [detail,...names.map(name=>detail+'/'+name),detail+'/manifest.json'])
    assert.equal((await raw(url)).status,404);
  assert.equal((await raw(save,{presetId:'gege'},{'X-CSRF-Token':''})).status,403);
  const attempts=await Promise.all(['gege','unknown','gege'].map(presetId=>raw(save,{presetId})));
  assert.deepEqual(attempts.map(res=>res.status),[404,404,404]);
  assert.deepEqual(mediaFiles(dataDir),files);
  assert.equal(imported(),p.id);
  const after=await request('/api/state');
  assert.equal(after.revision,before.revision);
  assert.deepEqual(after.rolePersonas,before.rolePersonas);
  await action('rolePersona.save',{id:p.id,expectedFields:{prompt:p.prompt},prompt:'喜欢散步。'});
  const created=await action('role.save',{name:p.name,rolePersonaId:p.id,proactive:false});
  const {state}=created,r=state.roles[0];
  assert.equal(S.rolePrompt(state,r),'喜欢散步。');
  assert.deepEqual([r.outreachEnabled,r.momentsAutoEnabled,r.proactive],[true,true,false]);
  assert.deepEqual([r.city,r.region,r.modelId,r.voiceId,r.avatar],['春城','春城','','',p.avatar]);
  assert.ok(!r.personaModel);
  assert.deepEqual(Photo.selectReferences(r,{}).references,p.faceReferences);
  const js=fs.readFileSync(path.join(root,'public/app.js'),'utf8');
  const ctx={state,route:{name:'chat',arg:r.id},window:{PipiChatReadiness:require('../public/chat-readiness.js')}};
  vm.runInNewContext(js.slice(js.indexOf('  function needsChatModel('),js.indexOf('  function openChatModelGuide(')),ctx);
  assert.equal(ctx.needsChatModel(true),true);
  assert.match(ctx.modelGuide(),/去配置/);
  for(const [i,url] of refs(r).entries()){
    const originalBytes=originals[i];
    assert.ok(Media.resolveImageBytes(dataDir,url).buffer.equals(originalBytes));
    if(!local){
      const prepared=await Images.prepare(dataDir,url);
      const baseline=await Images.prepare(undefined,'data:image/png;base64,'+originalBytes.toString('base64'));
      assert.ok(Images.bytes(dataDir,url).buffer.equals(Media.decodeImageInput(baseline.url).buffer));
      assert.ok(Math.max(prepared.width,prepared.height)<=1280&&prepared.bytes<=512*1024);
    }
  }
});
