// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {createRequire}=require('node:module');
const S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs');
const Schedule=require('../lib/engine/modules/schedule.cjs'),Wardrobe=require('../lib/engine/schedule-wardrobe.cjs');
const root=path.resolve(__dirname,'..');
const read=name=>fs.readFile(path.join(root,name),'utf8');

test('E4 启动失败时释放已打开的数据库，测试仍报告原始错误',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-e4-failure-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true,maxRetries:3}));
  const preload=path.join(dir,'fail.cjs');
  await fs.writeFile(preload,`
    const sample=require(process.cwd()+'/scripts/sample-data.cjs'),create=sample.createApp;
    sample.createApp=options=>{
      const app=create(options),close=app.close;
      app.listen=async()=>{throw Object.assign(new Error('controlled failure'),{code:'E4_LISTEN_FAILURE'});};
      app.close=async()=>{await close.call(app);require('node:fs').writeFileSync(__dirname+'/closed','ok');};
      return app;
    };
  `);
  const execFile=require('node:util').promisify(require('node:child_process').execFile);
  const args=['--require',preload,'--test','--test-reporter=tap','--test-name-pattern=emoji recents: exact','tests/adversarial.test.cjs'];
  const env={...process.env,TMP:dir,TEMP:dir,TMPDIR:dir};
  delete env.NODE_TEST_CONTEXT; // Run a stand-alone test runner, not another worker of this suite.
  await assert.rejects(execFile(process.execPath,args,{cwd:root,env}),
    error=>error.code===1&&error.stdout.includes('E4_LISTEN_FAILURE')&&!error.stdout.includes('EBUSY'));
  assert.equal(await fs.readFile(path.join(dir,'closed'),'utf8'),'ok');
  assert.ok(!(await fs.readdir(dir)).some(name=>name.startsWith('pipi-adversarial-')));
});

test('E4 取消一个在途回复再删好友，迟到结果不能写到同名新好友',async t=>{
  const s=S.initial();
  Registry.ensure(s);
  for(const mod of Registry.list())if(mod.settings.some(f=>f.key==='enabled'))Registry.apply(s,mod.id,{enabled:false});
  const snapshot=()=>structuredClone(s);
  const runtime=require('../lib/engine/runtime.cjs').create({
    getState:snapshot,readChatContext:snapshot,mutate:fn=>({value:fn(s),state:s})
  });
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  t.after(async()=>{release.resolve();await runtime.close();});
  t.mock.method(require('../lib/engine/pipeline.cjs'),'run',async ctx=>{
    started.resolve(ctx);
    await release.promise;
    return '迟到的旧结果';
  });
  const add=()=>{S.apply(s,'role.save',{name:'测试好友',outreachEnabled:false,momentsAutoEnabled:false});return s.roles[0];};
  const first=add(),message=S.message(s,first,'user','上一条','text',{status:'pending'});
  runtime.enqueue(first.id,message.id);
  const ctx=await started.promise;
  assert.equal(ctx.roleId,first.id);
  runtime.cancel(first.id);
  assert.equal(ctx.signal.aborted,true);
  S.apply(s,'role.delete',{id:first.id});
  const next=add();
  assert.notEqual(next.id,first.id);
  const own=S.message(s,next,'user','新的内容','text',{status:'sent'});
  release.resolve();
  await t.waitFor(()=>runtime.active===0);
  assert.deepEqual(s.messages.map(m=>[m.id,m.roleId,m.content]),[[own.id,next.id,'新的内容']]);
});

test('E4 日程按实际穿过的描述避重，同一套换编号或标点后仍避重，未用的计划不占名额',()=>{
  const recent=Wardrobe.recentActualOutfits([
    {day:'2026-12-10',actual:[{outfitSnapshot:{id:'old',description:'白色，衬衫'}}],
      outfits:{outdoor:{id:'spare',description:'蓝色衬衫'}}},
    {day:'2026-12-01',actual:[{outfitId:'spare'}]}
  ],'2026-12-11',3);
  const items=[{id:'copy',description:'白色 衬衫'},{id:'old',description:'改过描述'},{id:'spare',description:'蓝色衬衫'}]
    .map(item=>({...item,category:'外出',seasons:['冬']}));
  const choose=avoid=>Wardrobe.selectWardrobeOutfits(items,{},avoid,'2026-12-11',()=>0).outdoor.id;
  assert.equal(choose(recent),'spare');
  assert.equal(choose(new Set(['copy','old'])),'spare','older ID-only callers still work');
  assert.equal(choose(new Set()),'copy');
});

// Inspect the actual legacy browser defaults without requiring a live server.
async function browserTable(file,name){
  const source=await read(file);
  const declaration=new RegExp('const\\s+'+name+'\\s*=');
  assert.match(source,declaration);
  const context={window:{}};
  vm.runInNewContext(source.replace(declaration,'const '+name+'=window.table='),context,{filename:file});
  return structuredClone(context.window.table);
}

test('E4 旧网页缺设置时的世界书默认值和日程可编辑字段与服务端一致',async()=>{
  const settings=await browserTable('public/worldbooks.js','DEFAULT_SETTINGS');
  const books=require('../lib/engine/worldbook.cjs');
  assert.deepEqual(settings,books.defaultSettings());
  assert.deepEqual(books.normalizeSettings({}),settings);
  const fields=await browserTable('public/engine-ui.js','scheduleFields');
  assert.deepEqual(fields.map(f=>f.key).sort(),[...Schedule.globalSettingKeys].sort());
  const values=Registry.values(S.initial(),'schedule');
  for(const {key} of fields)assert.notEqual(values[key],undefined,key);
});

test('E4 图标缓存标记在服务、网页和安卓入口一致，独立于软件版本',async()=>{
  const version=(await read('server.cjs')).match(/const\s+ICON_VERSION\s*=\s*['"]([^'"]+)/)?.[1];
  assert.ok(version);
  assert.equal((await read('public/app.js')).match(/const\s+iconVersion\s*=\s*['"]([^'"]+)/)?.[1],version);
  for(const file of ['public/features.js','public/index.html','android/app/src/main/res/raw/app_update_entry.js']){
    const markers=[...(await read(file)).matchAll(/\/icons\/ui\/[^'"\s]+\.svg\?v=([\w.-]+)/g)].map(m=>m[1]);
    assert.ok(markers.length,file);
    for(const marker of markers)assert.equal(marker,version,file);
  }
});

async function captureRequest(t,load){
  const Models=load('./lib/engine/models.cjs'),api=load('./lib/providers.cjs');
  const s=load('./lib/state.cjs').initial(),ai=Models.migrate(s);
  ai.sources.push({id:'local',baseUrl:'https://isolated.invalid/v1',name:'模拟渠道',key:'fixture-only'});
  ai.models.push({id:'text',sourceId:'local',model:'fixture-chat',kind:'chat',maxContextTokens:8192,capabilities:['text'],extraBody:{}});
  ai.assign.chat='text';
  const payloads=[];
  t.mock.method(api,'request',async(_config,route,{body})=>{
    payloads.push(Buffer.from(JSON.stringify({route,body})));
    return {choices:[{message:{role:'assistant',content:'收到。'}}]};
  });
  const messages=[{role:'system',content:'只回复正文。'},{role:'user',content:'换行\n引号"、汉字和🙂'}];
  await Models.call(s,{messages,retry:false});
  assert.equal(payloads.length,1);
  assert.equal(JSON.parse(payloads[0]).body.messages.at(-1).content,messages.at(-1).content);
  return payloads[0];
}

test('E4 离线运行包包含实际共享依赖，启动后同输入的模型请求字节与源码一致',async t=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-e4-package-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true,maxRetries:3}));
  const phone=path.join(temp,'phone'),local=path.join(temp,'local-server');
  await require('../scripts/build-assets.cjs').writeRelease(phone);
  const manifest=await require('../scripts/build-local-server.cjs').build(local,phone);
  const gradle=await read('android/app/build.gradle');
  const shared=new Set();
  for(const file of manifest.files.filter(name=>name.endsWith('.cjs'))){
    const source=await fs.readFile(path.join(local,file),'utf8');
    for(const [,target] of source.matchAll(/require\(\s*['"](\.[^'"]+\/public\/[^'"]+)['"]\s*\)/g)){
      const relative=path.posix.normalize(path.posix.join(path.posix.dirname(file),target));
      if(relative.startsWith('public/'))shared.add(relative);
    }
  }
  assert.ok(shared.size);
  for(const file of shared){
    assert.ok(manifest.files.includes(file),file);
    assert.ok(gradle.includes("'"+file+"'"),file);
    assert.deepEqual(await fs.readFile(path.join(local,file)),await fs.readFile(path.join(root,file)),file);
  }
  const packaged=createRequire(path.join(local,'server.cjs'));
  const assets=await packaged('./lib/android-assets.cjs').localRelease(phone);
  assert.equal(manifest.webSha256,assets.android.sha256);
  assert.deepEqual(manifest.web.slice().sort(),['bundle.json',...assets.files.keys()].map(x=>x.replace(/^\//,'')).sort());
  const app=packaged('./server.cjs').createApp({host:'127.0.0.1',port:0,dataDir:path.join(temp,'data'),localMode:true,publicDir:phone,mediaTimers:false,providerUrlAllowlist:[]});
  try{
    const {port}=await app.listen();
    const home=await fetch('http://127.0.0.1:'+port+'/');
    assert.equal(home.status,200);
    assert.deepEqual(Buffer.from(await home.arrayBuffer()),assets.files.get('/index.html').bytes);
    const source=createRequire(path.join(root,'server.cjs'));
    assert.deepEqual(await captureRequest(t,packaged),await captureRequest(t,source));
  }finally{await app.close();}
});
