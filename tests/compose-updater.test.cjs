// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {readConfig,validateRequest,createUpdater,readPullProgress,platformLayers,supportsAnonymousPull}=require('../scripts/compose-updater.cjs');
const OLD='sha256:'+'a'.repeat(64),NEW='ghcr.io/example/pipi-phone@sha256:'+'b'.repeat(64),CID='c'.repeat(64);
const BEFORE={sqlite:'original database',media:'original photo',session:'original login'};

test('Docker pull progress counts only unique verified layers and reports bytes for a single active download',async()=>{
  const layers=['a'.repeat(64),'b'.repeat(64)],id=layers[0].slice(0,12),other=layers[1].slice(0,12);
  const events=[{id:'d'.repeat(12),status:'Already exists'},{id,status:'Pulling fs layer'},
    {id,status:'Downloading',progressDetail:{current:7,total:19}},{id:other,status:'Downloading',progressDetail:{current:13,total:41}},
    {id,status:'Download complete'},{id,status:'Pull complete'},{id,status:'Pull complete'},{id:other,status:'Layer already exists'}];
  const {Readable}=require('node:stream'),output=[];
  const raw=events.map(e=>JSON.stringify(e)).join('\r\n');
  await readPullProgress(Readable.from([raw.slice(0,90),raw.slice(90)]),layers,p=>output.push(p));
  assert.deepEqual(output,[{completedLayers:0,totalLayers:2},{completedLayers:0,totalLayers:2,layerBytes:7,layerTotalBytes:19},
    {completedLayers:0,totalLayers:2,layerBytes:13,layerTotalBytes:41},{completedLayers:1,totalLayers:2,layerBytes:13,layerTotalBytes:41},{completedLayers:2,totalLayers:2}]);
  const unknown=[];
  await readPullProgress(Readable.from([raw]),undefined,p=>unknown.push(p));
  assert.ok(unknown.every(p=>!('totalLayers' in p)));assert.equal(unknown.at(-1).completedLayers,2);
  await assert.rejects(readPullProgress(Readable.from([JSON.stringify({errorDetail:{message:'registry timeout'}})]),layers,()=>{}),/registry timeout/);
});

test('an ACR layer count must come from the exact pinned platform manifest',async()=>{
  const layer='b'.repeat(64),raw=JSON.stringify({schemaVersion:2,mediaType:'application/vnd.oci.image.manifest.v1+json',layers:[{digest:'sha256:'+layer}]});
  const digest='sha256:'+crypto.createHash('sha256').update(raw).digest('hex');
  assert.deepEqual(await platformLayers(digest,async url=>{assert.ok(url.endsWith('/manifests/'+digest));return new Response(raw);}),[layer]);
  await assert.rejects(platformLayers(digest,async()=>new Response(raw+' ')),/指纹/);
});

test('the local pull path preserves relevant Docker context, credentials, headers and platform settings',()=>{
  const host='ghcr.io';
  assert.equal(supportsAnonymousPull(host,{DOCKER_BUILDKIT:'1'},{currentContext:'default',auths:{'other.example':{}}}),true);
  for(const [env,config] of [[{DOCKER_HOST:'ssh://remote'},{}],[{DOCKER_CONTEXT:'remote'},{}],[{DOCKER_DEFAULT_PLATFORM:'linux/arm64'},{}],
    [{},{auths:{'https://ghcr.io/v1/':{}}}],[{},{credHelpers:{'ghcr.io':'secretservice'}}],[{},{credsStore:'pass'}],[{},{HttpHeaders:{header:'value'}}]]){
    assert.equal(supportsAnonymousPull(host,env,config),false);
  }
});

async function fixture(t,options={}){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pipi-compose-updater-'));
  t.after(async()=>{assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));assert.ok(path.basename(dir).startsWith('pipi-compose-updater-'));await fs.rm(dir,{recursive:true,force:true});});
  const composeFile=path.join(dir,'compose.yaml'),featureFile=path.join(dir,'compose.updates.yaml');
  await fs.writeFile(composeFile,'services: {}\n');await fs.writeFile(featureFile,'services: {}\n');
  const config=readConfig({PIPI_UPDATE_DIR:path.join(dir,'shared'),PIPI_UPDATE_COMPOSE_FILE:composeFile,PIPI_UPDATE_REPOSITORY:options.repository||'example/pipi-phone',PIPI_UPDATE_COMPOSE_PROJECT:'pipi-isolated-updater-test',PIPI_UPDATE_HEALTH_TIMEOUT_MS:'31000'});
  const releaseImage='ghcr.io/'+config.repository+'@sha256:'+'b'.repeat(64);
  const request={id:'test-update-job',version:'0.12.1',previousVersion:'0.12.0',...(options.pinned?{expectedImage:releaseImage}:{})};
  const volumes=new Map([['existing-real-data',{Name:'existing-real-data',Labels:{},data:structuredClone(BEFORE)}]]),helpers=new Map(),commands=[],logs=[];
  let clock=Date.now(),helperIndex=1;
  const dockerRoot=path.join(dir,'docker-root');
  const running={Id:CID,Image:OLD,State:{Running:true},Mounts:[{Type:'volume',Name:'existing-real-data',Destination:'/app/data'}],Config:{Labels:{'com.docker.compose.project':config.project,'com.docker.compose.service':'pipi-phone'}}};
  const valueAfter=(args,key)=>args[args.indexOf(key)+1];
  const labels=args=>Object.fromEntries(args.flatMap((value,i)=>value==='--label'?[args[i+1].split('=')]:[]));
  async function docker(args){
    commands.push([...args]);
    if(options.onCommand)await options.onCommand(args);
    if(args[0]==='info'){
      assert.deepEqual(args,['info','--format','{{.DockerRootDir}}']);
      return dockerRoot;
    }
    if(args[0]==='version'){
      assert.deepEqual(args,['version','--format','{{.Server.Arch}}']);
      return options.architecture;
    }
    if(args[0]==='compose'){
      assert.equal(valueAfter(args,'--project-name'),config.project);
      assert.equal(args.at(-1),'pipi-phone');
      assert.ok(args.includes(config.composeFile));assert.ok(args.includes(config.featureFile));
      if(args.includes('ps'))return CID;
      if(args.includes('stop')){running.State={Running:false};return '';}
      if(args.includes('up')){
        assert.ok(args.includes('--no-build'));assert.ok(args.includes('--no-deps'));
        const override=JSON.parse(await fs.readFile(path.join(config.stateDir,'active-compose.json'),'utf8'));
        const image=override.services['pipi-phone'].image,volume=override.volumes['pipi-update-data'].name;
        running.Image=image;running.Mounts[0].Name=volume;running.State={Running:true};running.RestartCount=0;
        if(image===NEW){volumes.get(volume).data.sqlite='new version migration';if(options.unhealthy)running.State.Health={Status:'unhealthy'};}
        if(options.onUp)await options.onUp({image,volume,running,volumes});
        return '';
      }
      throw new Error('Unexpected Compose operation: '+args.join(' '));
    }
    if(args[0]==='pull'){if(options.pullFailure)throw new Error('registry temporarily offline');return '';}
    if(args[0]==='inspect'){
      const id=args.at(-1),item=id===CID?running:[...helpers.values()].find(helper=>helper.Id===id);
      assert.ok(item,'inspect identifies only the explicit service or an owned copy helper');return JSON.stringify([item]);
    }
    if(args[0]==='volume'&&args[1]==='create'){
      const name=args.at(-1);if(!volumes.has(name))volumes.set(name,{Name:name,Labels:labels(args),data:{}});return name;
    }
    if(args[0]==='volume'&&args[1]==='ls'){
      assert.ok(args.includes('label=io.pipi.updater.project='+config.project));
      return [...volumes.values()].filter(v=>v.Labels['io.pipi.updater.project']===config.project).map(v=>v.Name).join('\n');
    }
    if(args[0]==='volume'&&args[1]==='rm'){
      assert.equal(args.length,3);assert.ok(volumes.delete(args[2]));return args[2];
    }
    if(args[0]==='volume'&&args[1]==='inspect')return JSON.stringify([volumes.get(args.at(-1))]);
    if(args[0]==='ps'){
      const name=valueAfter(args,'--filter').slice('name=^/'.length,-1);
      return helpers.get(name)?.Id||'';
    }
    if(args[0]==='run'&&args.includes('--rm')){
      if(valueAfter(args,'--entrypoint')!=='du')return options.imageVersion||request.version;
      assert.equal(valueAfter(args,'--mount'),'type=volume,src='+running.Mounts[0].Name+',dst=/source,readonly');
      assert.equal(valueAfter(args,'--network'),'none');assert.ok(args.includes('--read-only'));
      assert.deepEqual(args.slice(-3),[OLD,'-sb','/source']);
      return '1073741824\t/source';
    }
    if(args[0]==='run'){
      assert.equal(valueAfter(args,'--entrypoint'),'/bin/sh');assert.ok(args.includes('--read-only'));assert.equal(valueAfter(args,'--network'),'none');assert.ok(args.includes(OLD));
      const mounts=args.flatMap((value,i)=>value==='--mount'?[args[i+1]]:[]),source=/src=([^,]+)/.exec(mounts[0])[1],target=/src=([^,]+)/.exec(mounts[1])[1];
      assert.ok(mounts[0].endsWith(',readonly'));assert.notEqual(source,target);
      volumes.get(target).data=structuredClone(volumes.get(source).data);
      const helper={Id:(helperIndex++).toString(16).padStart(64,'0'),Config:{Labels:labels(args)},State:{Running:false,ExitCode:options.copyFailure?1:0}};
      helpers.set(valueAfter(args,'--name'),helper);
      if(options.copyFailure)throw new Error('snapshot copy failed');return '';
    }
    if(args[0]==='wait'){const helper=[...helpers.values()].find(item=>item.Id===args[1]);helper.State.Running=false;return String(helper.State.ExitCode);}
    if(args[0]==='rm'){const entry=[...helpers].find(([,helper])=>helper.Id===args[1]);assert.ok(entry);helpers.delete(entry[0]);return args[1];}
    throw new Error('Unexpected Docker operation: '+args.join(' '));
  }
  async function fetchImpl(url,init){
    assert.equal(url,'http://127.0.0.1:18766/api/status');assert.equal(init.redirect,'error');
    if(!running.State.Running)throw new Error('connection refused');
    const version=running.Image===OLD?'0.12.0':options.runtimeVersion||'0.12.1';
    return {status:200,json:async()=>{
      if(running.Image===NEW)options.onNewStatus?.(running,clock);
      return {version};
    }};
  }
  const statfs=async(root,optionsPassed)=>{
    assert.equal(root,dockerRoot);assert.deepEqual(optionsPassed,{bigint:true});
    return {bsize:4096n,bavail:options.freeBlocks??2097152n};
  };
  const deps={docker,fetchImpl,statfs,getRelease:async input=>{assert.deepEqual(input,{repository:config.repository,version:request.version,...(request.expectedImage?{expectedImage:request.expectedImage}:{})});if(options.releaseFetch)return require('../lib/updates.cjs').getRelease({...input,fetchImpl:options.releaseFetch});return options.releaseMissing?null:{version:request.version,image:releaseImage,platformDigests:options.platformDigests};},now:()=>clock,sleep:async ms=>{clock+=ms;},log:error=>logs.push(error)};
  const make=()=>createUpdater(config,{...deps,...(options.pullImage?{pullImage:options.pullImage}:{})});
  async function submit(value=request){await fs.mkdir(config.updateDir,{recursive:true});await fs.writeFile(path.join(config.updateDir,'request.json'),JSON.stringify(value));}
  async function journal(){return JSON.parse(await fs.readFile(path.join(config.stateDir,'current.json'),'utf8'));}
  async function status(){return JSON.parse(await fs.readFile(path.join(config.updateDir,'status.json'),'utf8'));}
  async function interrupted(stage,{snapshotComplete=false,rollbackCopyComplete=false}={}){
    await fs.mkdir(path.join(config.stateDir,'jobs'),{recursive:true});
    const now=new Date(clock).toISOString(),job={schema:1,stage,status:{...request,phase:'installing',startedAt:now,updatedAt:now,message:'interrupted'},oldImage:OLD,targetImage:NEW,originalVolume:'existing-real-data',snapshotVolume:'test-snapshot-data',rollbackVolume:'test-rollback-data',snapshotComplete,rollbackCopyComplete};
    volumes.set(job.snapshotVolume,{Name:job.snapshotVolume,Labels:{'io.pipi.updater.project':config.project,'io.pipi.updater.job':request.id,'io.pipi.updater.role':'snapshot'},data:structuredClone(BEFORE)});
    await fs.writeFile(path.join(config.stateDir,'current.json'),JSON.stringify(job));
    await fs.writeFile(path.join(config.stateDir,'active-compose.json'),JSON.stringify({services:{'pipi-phone':{image:NEW}},volumes:{'pipi-update-data':{name:job.originalVolume}}}));
    return job;
  }
  return {dir,config,request,volumes,helpers,running,commands,logs,make,submit,journal,status,interrupted,options};
}

test('Compose updater: healthy update retains the original named data volume and a stopped consistent snapshot',async t=>{
  const checks=[],f=await fixture(t,{onNewStatus:(_running,clock)=>checks.push(clock)});
  await f.submit();await f.make().run({once:true});
  const status=await f.status(),job=await f.journal();
  assert.equal(status.phase,'succeeded');
  assert.equal(checks.length,2);assert.equal(checks[1]-checks[0],10000);
  assert.equal(status.id,f.request.id);assert.ok(Number.isFinite(Date.parse(status.startedAt)));assert.ok(Number.isFinite(Date.parse(status.updatedAt)));
  assert.equal(f.running.Image,NEW);assert.equal(f.running.Mounts[0].Name,'existing-real-data');
  assert.deepEqual(f.volumes.get(job.snapshotVolume).data,BEFORE);assert.equal(f.volumes.get('existing-real-data').data.sqlite,'new version migration');
  const stop=f.commands.findIndex(args=>args[0]==='compose'&&args.includes('stop')),copy=f.commands.findIndex(args=>args[0]==='run'&&args.includes('/bin/sh')),start=f.commands.findIndex(args=>args[0]==='compose'&&args.includes('up'));
  assert.ok(stop<copy&&copy<start);assert.equal(f.helpers.size,0);
  assert.ok(!f.commands.some(args=>args.includes('down')||args.includes('prune')));
});

for(const [name,onNewStatus] of [
  ['exits after its first successful status',running=>{running.State.Running=false;}],
  ['keeps restarting between successful statuses',running=>{running.RestartCount++;}]
])test('Compose updater rolls back and preserves data when the new version '+name,async t=>{
  const f=await fixture(t,{onNewStatus});await f.submit();await f.make().run({once:true});
  const status=await f.status(),job=await f.journal();
  assert.equal(status.phase,'rolled-back',status.message);
  assert.equal(f.running.Image,OLD);assert.equal(f.running.Mounts[0].Name,job.rollbackVolume);
  assert.deepEqual(f.volumes.get(job.rollbackVolume).data,BEFORE);
});

test('Compose updater cancels before stopping the old version when disk space is insufficient',async t=>{
  const f=await fixture(t,{freeBlocks:131072n});await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'failed');
  assert.equal((await f.status()).message,'服务器硬盘剩余空间不足（需要约 3.0 GB，当前 0.5 GB），已取消更新，屁屁机未受影响');
  assert.ok(!f.commands.some(args=>args[0]==='compose'&&(args.includes('stop')||args.includes('up'))));
  assert.deepEqual(f.volumes.get('existing-real-data').data,BEFORE);
  assert.equal(f.running.Image,OLD);assert.equal(f.running.State.Running,true);
});

test('Compose updater clears only older finished backups after saving success',async t=>{
  const f=await fixture(t);
  const jobsDir=path.join(f.config.stateDir,'jobs');await fs.mkdir(jobsDir,{recursive:true});
  async function older(id,stage,project=f.config.project){
    const saved={schema:1,stage,status:{...f.request,id,phase:stage==='done'?'rolled-back':'failed',startedAt:'2000-01-01T00:00:00.000Z'}};
    for(const [key,role] of [['snapshotVolume','snapshot'],['rollbackVolume','rollback']]){
      const name=id+'-'+role;saved[key]=name;
      f.volumes.set(name,{Name:name,Labels:{'io.pipi.updater.project':project,'io.pipi.updater.job':id,'io.pipi.updater.role':role},data:structuredClone(BEFORE)});
    }
    await fs.writeFile(path.join(jobsDir,id+'.json'),JSON.stringify(saved));
  }
  await older('previous','done');await older('needs-help','recovery-needed');await older('foreign','done','another-project');
  f.volumes.set('unknown-snapshot',{Name:'unknown-snapshot',Labels:{'io.pipi.updater.project':f.config.project,'io.pipi.updater.job':'unknown','io.pipi.updater.role':'snapshot'},data:structuredClone(BEFORE)});
  f.options.onCommand=async args=>{if(args[0]==='volume'&&args[1]==='rm')assert.equal((await f.journal()).status.phase,'succeeded');};
  await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).message,'已更新到 0.12.1，已清理更早的更新备份');
  assert.deepEqual(f.commands.filter(args=>args[0]==='volume'&&args[1]==='rm').map(args=>args[2]).sort(),['previous-rollback','previous-snapshot']);
  const job=await f.journal();
  for(const volume of [job.snapshotVolume,job.originalVolume,'needs-help-snapshot','needs-help-rollback','foreign-snapshot','foreign-rollback','unknown-snapshot'])assert.ok(f.volumes.has(volume),volume);
  assert.ok(!f.commands.some(args=>args[0]==='image'&&args[1]==='rm'));
});

test('download progress is published live and reset between registries and phases',async t=>{
  const repository='chouoi344/pipi-phone',options={repository,architecture:'amd64',platformDigests:{amd64:'sha256:'+'c'.repeat(64)}};
  const f=await fixture(t,options);
  options.pullImage=async(image,report)=>{
    const initial=await f.status();
    assert.equal(initial.phase,'downloading');assert.equal(initial.downloadProgress,undefined);
    const progress={completedLayers:1,totalLayers:2,layerBytes:128,layerTotalBytes:512};
    await report(progress);assert.deepEqual((await f.status()).downloadProgress,progress);
    if(!image.startsWith('ghcr.io/'))throw new Error('registry network failure');
  };
  await f.submit();await f.make().run({once:true});
  const final=await f.status();assert.equal(final.phase,'succeeded');assert.equal(final.downloadProgress,undefined);
});

for(const unhealthy of [false,true])test('FCM read-only mount survives '+(unhealthy?'rollback':'upgrade'),async t=>{
  const f=await fixture(t,{unhealthy});
  const overlay=path.join(f.dir,'compose.fcm.yaml');
  await fs.copyFile(path.join(__dirname,'../compose.fcm.yaml'),overlay);
  const target='/run/secrets/pipi_fcm_service_account';
  f.config.fcmCredential=path.join(f.dir,'fake-service.json');
  await fs.writeFile(f.config.fcmCredential,'{}');
  f.running.Mounts.push({Type:'bind',Source:f.config.fcmCredential,Destination:target,RW:false});
  f.running.Config.Env=['PIPI_FCM_SERVICE_ACCOUNT_FILE='+target];
  await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,unhealthy?'rolled-back':'succeeded');
  const commands=f.commands.filter(args=>args[0]==='compose');
  assert.ok(commands.some(args=>args.includes('up')));
  for(const args of commands){
    assert.equal(args[args.indexOf(overlay)-1],'-f');
    assert.ok(args.indexOf(overlay)>args.indexOf(f.config.composeFile));
    assert.ok(args.indexOf(overlay)<args.indexOf(f.config.featureFile));
    assert.ok(!args.includes(f.config.fcmCredential));
  }
});
test('an unrecognized FCM mount stops the upgrade before stopping the working app',async t=>{
  const f=await fixture(t);
  f.running.Mounts.push({Type:'bind',Destination:'/run/secrets/pipi_fcm_service_account',RW:false});
  await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'failed');
  assert.ok(f.running.State.Running);
  assert.ok(!f.commands.some(args=>args.includes('stop')));
});
test('HTTPS installs preserve the loopback binding and proxy network during update and rollback',async t=>{
  const f=await fixture(t,{unhealthy:true});
  const httpsFile=path.join(f.dir,'compose.https.yaml');
  await fs.copyFile(path.join(__dirname,'../compose.https.yaml'),httpsFile);
  try{await fs.symlink('compose.https.yaml',path.join(f.dir,'compose.override.yaml'),'file');}
  catch(error){if(process.platform==='win32'&&error.code==='EPERM')return t.skip('The Ubuntu installer uses a POSIX symlink');throw error;}
  await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'rolled-back');
  const commands=f.commands.filter(args=>args[0]==='compose');
  assert.ok(commands.some(args=>args.includes('up')));
  for(const args of commands){
    assert.equal(args[args.indexOf(httpsFile)-1],'-f');
    assert.ok(args.indexOf(httpsFile)>args.indexOf(f.config.composeFile));
    assert.ok(args.indexOf(httpsFile)<args.indexOf(f.config.featureFile));
  }
});

test('Compose updater: failed migrated version runs the old image on a snapshot clone, preserving both original and snapshot',async t=>{
  const f=await fixture(t,{unhealthy:true});await f.submit();await f.make().run({once:true});
  const status=await f.status(),job=await f.journal();
  assert.equal(status.phase,'rolled-back');assert.equal(f.running.Image,OLD);assert.equal(f.running.Mounts[0].Name,job.rollbackVolume);
  assert.deepEqual(f.volumes.get(job.snapshotVolume).data,BEFORE);assert.deepEqual(f.volumes.get(job.rollbackVolume).data,BEFORE);
  assert.equal(f.volumes.get(job.originalVolume).data.sqlite,'new version migration');assert.equal(f.volumes.size,3);
});

test('Compose updater: runtime version mismatch rolls back before reporting success',async t=>{
  const f=await fixture(t,{runtimeVersion:'0.12.2'});await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'rolled-back');assert.match((await f.status()).message,/0\.12\.2/);assert.equal(f.running.Image,OLD);
});

test('Compose updater: a pull failure does not stop the working service or create data volumes',async t=>{
  const f=await fixture(t,{pullFailure:true});await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'failed');assert.equal(f.running.Image,OLD);assert.equal(f.running.State.Running,true);assert.equal(f.volumes.size,1);
  assert.ok(!f.commands.some(args=>args[0]==='compose'&&(args.includes('stop')||args.includes('up'))));
});

test('official updates select a verified platform digest and fall back to the pinned GHCR index',async t=>{
  const repository='chouoi344/pipi-phone';
  const mirror='crpi-7a803jqeqt4g8l32.cn-hangzhou.personal.cr.aliyuncs.com/'+repository+'@';
  const upstream='ghcr.io/'+repository+'@sha256:'+'b'.repeat(64);
  const digests={amd64:'sha256:'+'c'.repeat(64),arm64:'sha256:'+'d'.repeat(64)};
  const cases=[
    {architecture:'amd64',platformDigests:digests,pulls:[mirror+digests.amd64]},
    {architecture:'arm64',platformDigests:digests,pulls:[mirror+digests.arm64]},
    {architecture:'amd64',platformDigests:digests,mirrorFails:true,pulls:[mirror+digests.amd64,upstream]},
    {architecture:'s390x',platformDigests:digests,pulls:[upstream]},
    {architecture:'amd64',pulls:[upstream]},
  ];
  for(const {architecture,platformDigests,mirrorFails,pulls} of cases){
    const downloadMessages=[];
    const f=await fixture(t,{repository,pinned:true,architecture,platformDigests,onCommand:async args=>{
      if(args[0]==='pull'){
        downloadMessages.push((await f.status()).message);
        if(args[1].startsWith(mirror) && mirrorFails)throw new Error('mirror unavailable');
      }
    }});
    await f.submit();await f.make().run({once:true});
    const selected=pulls.at(-1);
    assert.equal((await f.status()).phase,'succeeded');
    assert.equal((await f.journal()).targetImage,selected);
    assert.equal(f.running.Image,selected);
    assert.deepEqual(f.commands.filter(args=>args[0]==='pull').map(args=>args[1]),pulls);
    if(pulls[0].startsWith(mirror))assert.match(downloadMessages[0],new RegExp('阿里云.*'+architecture));
    assert.equal(f.commands.some(args=>args[0]==='version'),Boolean(platformDigests));
    if(mirrorFails)assert.match(downloadMessages[1],/GitHub/);
    assert.ok(f.commands.some(args=>args[0]==='run'&&args.includes('--rm')&&args.includes(selected)));
  }
});

test('Compose updater: unexpected image package version and withdrawn release leave the running service untouched',async t=>{
  for(const options of [{imageVersion:'99.0.0'},{releaseMissing:true}]){
    const f=await fixture(t,options);await f.submit();await f.make().run({once:true});
    assert.equal((await f.status()).phase,'failed');assert.equal(f.running.Image,OLD);assert.equal(f.running.State.Running,true);assert.equal(f.volumes.size,1);
    assert.ok(!f.commands.some(args=>args[0]==='compose'&&args.includes('stop')));
  }
});

test('Compose updater: queued pinned jobs independently verify their fixed channel record and attachment without Latest or API calls',async t=>{
  const calls=[],record={version:'0.12.1',image:NEW,publishedAt:new Date().toISOString(),notes:'isolated stable release'};
  const f=await fixture(t,{pinned:true,releaseFetch:async url=>{
    calls.push(url);
    if(url==='https://raw.githubusercontent.com/example/pipi-phone/update-channel/versions/v0.12.1.json')return Response.json(record);
    assert.equal(url,'https://github.com/example/pipi-phone/releases/download/v0.12.1/update.json');return Response.json({version:record.version,image:NEW});
  }});
  await f.submit();await f.make().run({once:true});assert.equal((await f.status()).phase,'succeeded');assert.equal(calls.length,2);
  assert.equal((await f.journal()).targetImage,NEW);
});

test('Compose updater: withdrawn records and changed pinned images fail before any Docker command with a readable reason',async t=>{
  for(const withdrawn of [false,true]){
    const f=await fixture(t,{pinned:true,releaseFetch:async url=>{
      if(url.endsWith('/channel.json'))return Response.json({schema:1});
      assert.equal(url,'https://raw.githubusercontent.com/example/pipi-phone/update-channel/versions/v0.12.1.json');
      return withdrawn?new Response('',{status:404}):Response.json({version:'0.12.1',image:'ghcr.io/example/pipi-phone@sha256:'+'d'.repeat(64),publishedAt:new Date().toISOString(),notes:''});
    }});
    await f.submit();await f.make().run({once:true});assert.equal((await f.status()).phase,'failed');assert.equal(f.commands.length,0);
    assert.match((await f.status()).message,withdrawn?/撤回/:/已变化/);
  }
});

test('Compose updater: old jobs without an image pin still independently verify the fixed official release',async t=>{
  const calls=[];
  const f=await fixture(t,{releaseFetch:async url=>{
    calls.push(url);
    if(url.startsWith('https://raw.githubusercontent.com/'))return Response.json({version:'0.12.1',image:NEW,publishedAt:new Date().toISOString(),notes:''});
    assert.equal(url,'https://github.com/example/pipi-phone/releases/download/v0.12.1/update.json');return Response.json({version:'0.12.1',image:NEW});
  }});
  await f.submit();await f.make().run({once:true});assert.equal((await f.status()).phase,'succeeded');assert.equal(calls.length,2);
  assert(!calls.some(url=>url.includes('/latest')||url.includes('api.github.com')));
});

test('Compose updater: checking failures keep their stage and rate-limit reason visible',async t=>{
  const f=await fixture(t,{pinned:true,releaseFetch:async()=>new Response('',{status:429})});
  await f.submit();await f.make().run({once:true});const status=await f.status();
  assert.equal(status.phase,'failed');assert.match(status.message,/核对所选正式版本.*限制.*429/);assert.equal(f.commands.length,0);
});

test('Compose updater: failed snapshot copy restores the old image on the untouched original volume',async t=>{
  const f=await fixture(t,{copyFailure:true});await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'failed');assert.equal(f.running.Image,OLD);assert.equal(f.running.State.Running,true);assert.equal(f.running.Mounts[0].Name,'existing-real-data');
  assert.deepEqual(f.volumes.get('existing-real-data').data,BEFORE);assert.equal(f.volumes.size,2);assert.equal(f.helpers.size,0);
});

test('Compose updater: restarting after switching restores the old version and original data from the durable snapshot',async t=>{
  const f=await fixture(t);await f.submit();const job=await f.interrupted('verifying',{snapshotComplete:true});
  f.running.Image=NEW;f.volumes.get(job.originalVolume).data.sqlite='incompatible migration';
  await f.make().run({once:true});
  assert.equal((await f.status()).phase,'rolled-back');assert.equal(f.running.Image,OLD);assert.deepEqual(f.volumes.get(f.running.Mounts[0].Name).data,BEFORE);
  assert.equal(f.volumes.get(job.originalVolume).data.sqlite,'incompatible migration');assert.deepEqual(f.volumes.get(job.snapshotVolume).data,BEFORE);
});

test('Compose updater: restarting before switching starts the original data volume without applying a new image',async t=>{
  const f=await fixture(t);await f.submit();await f.interrupted('snapshotting');f.running.State.Running=false;
  await f.make().run({once:true});
  assert.equal((await f.status()).phase,'failed');assert.equal(f.running.Image,OLD);assert.equal(f.running.Mounts[0].Name,'existing-real-data');assert.deepEqual(f.volumes.get('existing-real-data').data,BEFORE);
  assert.ok(!f.commands.some(args=>args[0]==='pull'));
});

test('Compose updater: a copy helper surviving a worker crash finishes before the rollback image starts',async t=>{
  const f=await fixture(t);await f.submit();const job=await f.interrupted('rollback-copying',{snapshotComplete:true});
  f.running.Image=NEW;f.volumes.get(job.originalVolume).data.sqlite='incompatible migration';
  const labels={'io.pipi.updater.project':f.config.project,'io.pipi.updater.job':f.request.id,'io.pipi.updater.role':'rollback'};
  f.volumes.set(job.rollbackVolume,{Name:job.rollbackVolume,Labels:labels,data:structuredClone(BEFORE)});
  const name='pipi-update-'+crypto.createHash('sha256').update(f.config.project+'\n'+f.request.id).digest('hex').slice(0,24)+'-rollback';
  f.helpers.set(name,{Id:'d'.repeat(64),Config:{Labels:labels},State:{Running:true,ExitCode:0}});
  await f.make().run({once:true});
  assert.equal((await f.status()).phase,'rolled-back');assert.equal(f.running.Image,OLD);assert.deepEqual(f.volumes.get(job.rollbackVolume).data,BEFORE);
  assert.ok(f.commands.some(args=>args[0]==='wait'));assert.ok(!f.commands.some(args=>args[0]==='run'&&args.includes('/bin/sh')));assert.equal(f.helpers.size,0);
});

test('Compose updater: a failed recovery remains durable and is retried safely on the next worker start',async t=>{
  const f=await fixture(t);await f.submit();const job=await f.interrupted('verifying',{snapshotComplete:true});f.running.Image=NEW;
  let unavailable=true;f.options.onCommand=async args=>{if(unavailable&&args[0]==='compose'&&args.includes('stop'))throw new Error('Docker daemon offline');};
  await assert.rejects(f.make().run({once:true}),/Docker daemon offline/);assert.equal((await f.journal()).stage,'recovery-needed');
  unavailable=false;await f.make().run({once:true});
  assert.equal((await f.status()).phase,'rolled-back');assert.equal(f.running.Image,OLD);assert.deepEqual(f.volumes.get(job.snapshotVolume).data,BEFORE);
});

test('Compose updater: completed job IDs never run again across worker restarts',async t=>{
  const f=await fixture(t);await f.submit();await f.make().run({once:true});const count=f.commands.length;
  await f.make().run({once:true});assert.equal(f.commands.length,count);assert.equal((await f.status()).phase,'succeeded');
  await f.submit({...f.request,version:'0.12.2'});await assert.rejects(f.make().run({once:true}),/任务编号已被另一个版本使用/);assert.equal(f.commands.length,count);
});

test('Compose updater: stop requests finish the active transaction before the worker exits',async t=>{
  const f=await fixture(t);await f.submit();const worker=f.make();f.options.onUp=async()=>worker.stop();
  await worker.run();assert.equal((await f.status()).phase,'succeeded');assert.equal(f.running.Image,NEW);
});

test('Compose updater: a lost heartbeat finishes the job but signals failure to the service manager',async t=>{
  const f=await fixture(t);await f.submit();
  const failed=Object.assign(new Error('temporary heartbeat failure'),{code:'EIO'});
  const rename=fs.rename,ready=path.join(f.config.updateDir,'worker-ready.json');
  let fire,failNext=false;
  t.mock.method(global,'setInterval',fn=>{fire=fn;return {unref(){}};});
  t.mock.method(fs,'rename',async(src,dst)=>{
    if(dst===ready&&failNext){failNext=false;throw failed;}
    return rename(src,dst);
  });
  f.options.onUp=async()=>{failNext=true;fire();};
  await assert.rejects(f.make().run({once:true}),err=>err===failed);
  assert.equal((await f.status()).phase,'succeeded');
  assert.equal(Date.parse(JSON.parse(await fs.readFile(ready,'utf8')).updatedAt),0);
  const count=f.commands.length;
  await f.make().run({once:true});
  assert.equal(f.commands.length,count,'a restarted worker must not reinstall a finished job');
});

test('Compose updater: a completed request repairs missing status without rewriting it on every poll',async t=>{
  const f=await fixture(t);await f.submit();await f.make().run({once:true});
  const status=await f.status(),file=path.join(f.config.updateDir,'status.json');
  const rename=fs.rename;
  let writes=0;
  t.mock.method(fs,'rename',async(src,dst)=>{if(dst===file)writes++;return rename(src,dst);});
  await f.make().run({once:true});assert.equal(writes,0);
  await fs.unlink(file);
  await f.make().run({once:true});assert.equal(writes,1);assert.deepEqual(await f.status(),status);
  await fs.writeFile(file,JSON.stringify({...status,phase:'verifying'}));
  await f.make().run({once:true});assert.equal(writes,2);assert.deepEqual(await f.status(),status);
});

test('Compose updater: a second worker refuses a live owner without touching any container',async t=>{
  const f=await fixture(t),first=f.make(),second=f.make();await first.initialize();
  t.after(()=>first.close());await assert.rejects(second.run({once:true}),/另一个更新工作进程/);assert.equal(f.commands.length,0);
  const ready=JSON.parse(await fs.readFile(path.join(f.config.updateDir,'worker-ready.json'),'utf8'));assert.notEqual(ready.updatedAt,new Date(0).toISOString());assert.equal(ready.requestSchema,2);
});

test('Compose updater: a stale worker PID is recovered without sending any termination signal',async t=>{
  const f=await fixture(t);assert.throws(()=>process.kill(2147483647,0),{code:'ESRCH'});
  await fs.mkdir(f.config.stateDir,{recursive:true});await fs.writeFile(path.join(f.config.stateDir,'worker.lock'),JSON.stringify({pid:2147483647,token:'old-crashed-worker'}));
  await f.make().run({once:true});assert.equal(f.commands.length,0);
  await assert.rejects(fs.stat(path.join(f.config.stateDir,'worker.lock')),{code:'ENOENT'});
});

test('Compose updater: inputs cannot select another service, remote health endpoint, local command or host state files',async t=>{
  const f=await fixture(t),base={PIPI_UPDATE_DIR:f.config.updateDir,PIPI_UPDATE_COMPOSE_FILE:f.config.composeFile,PIPI_UPDATE_REPOSITORY:'example/pipi-phone',PIPI_UPDATE_COMPOSE_PROJECT:f.config.project};
  for(const extra of [{PIPI_UPDATE_COMPOSE_SERVICE:'database'},{PIPI_UPDATE_HEALTH_ORIGIN:'https://example.com'},{PIPI_UPDATE_HEALTH_ORIGIN:'http://user:pass@127.0.0.1:18766'},{PIPI_UPDATE_STATE_DIR:path.join(f.config.updateDir,'private')},{PIPI_UPDATE_COMPOSE_PROJECT:'another; shutdown'}])assert.throws(()=>readConfig({...base,...extra}));
  for(const request of [{...f.request,id:'../../escape'},{...f.request,image:'other-image'},{...f.request,command:'docker rm -f user-container'},{...f.request,version:'0.12.0'}])assert.throws(()=>validateRequest(request));
  await f.submit({...f.request,id:'../../escape'});await assert.rejects(f.make().run({once:true}),/请求格式无效/);assert.equal(f.commands.length,0);
});

test('Compose updater: untrusted Docker errors stay in host logs and never enter browser-readable status',async t=>{
  const secret='fake-private-token-DO-NOT-SHARE';
  const f=await fixture(t,{onCommand:async args=>{if(args[0]==='pull')throw new Error('unexpected stderr '+secret);}});
  await f.submit();await f.make().run({once:true});
  assert.equal((await f.status()).phase,'failed');assert.ok(!JSON.stringify(await f.status()).includes(secret));assert.ok(f.logs.some(error=>error.message.includes(secret)));
});

test('Compose updater: oversized requests are rejected without Docker operations',async t=>{
  const f=await fixture(t);await fs.mkdir(f.config.updateDir,{recursive:true});
  await fs.writeFile(path.join(f.config.updateDir,'request.json'),'x'.repeat(16385));
  await assert.rejects(f.make().run({once:true}),/普通文件/);assert.equal(f.commands.length,0);
});

test('Compose updater: request symlinks are rejected without Docker operations',async t=>{
  const f=await fixture(t);await fs.mkdir(f.config.updateDir,{recursive:true});
  const outside=path.join(f.dir,'outside-request.json');await fs.writeFile(outside,JSON.stringify(f.request));
  try{await fs.symlink(outside,path.join(f.config.updateDir,'request.json'));}
  catch(error){if(error.code==='EPERM'){t.skip('Windows symlink permission is unavailable');return;}throw error;}
  await assert.rejects(f.make().run({once:true}),/普通文件/);assert.equal(f.commands.length,0);
});

test('Compose updater: a leftover startup guard is not stolen by competing recovery workers',async t=>{
  const f=await fixture(t);await fs.mkdir(f.config.stateDir,{recursive:true});await fs.writeFile(path.join(f.config.stateDir,'worker-start.lock'),'interrupted startup');
  await assert.rejects(f.make().run({once:true}),/worker-start\.lock/);assert.equal(f.commands.length,0);
});

test('Compose updater: state directory links cannot bypass the separation from the web-writable shared directory',async t=>{
  const f=await fixture(t);await fs.mkdir(f.config.updateDir,{recursive:true});
  const linked=path.join(f.dir,'state-link');
  try{await fs.symlink(f.config.updateDir,linked,process.platform==='win32'?'junction':'dir');}
  catch(error){if(error.code==='EPERM'){t.skip('Directory link permission is unavailable');return;}throw error;}
  f.config.stateDir=linked;await assert.rejects(f.make().run({once:true}),/真实路径不能重叠/);assert.equal(f.commands.length,0);
});
