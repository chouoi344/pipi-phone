// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
// Separate the fixture generator and HTTP client from the measured server's RSS.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {fork}=require('node:child_process'),{once}=require('node:events'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite'),{setTimeout:delay}=require('node:timers/promises');

async function serverProcess(directory,provider){
  let migrationMs=null,migrationTotalMs=null;
  const started=performance.now();
  const app=require('../server.cjs').createApp({dataDir:directory,port:0,host:'127.0.0.1',mediaTimers:false,providerUrlAllowlist:provider?[provider]:[],
    storageProbe(name,ms){if(name==='messages.migrate')migrationMs=ms;if(name==='messages.migrate.total')migrationTotalMs=ms;}});
  const {port}=await app.listen();
  process.send({port,migrationMs,migrationTotalMs,startupMs:performance.now()-started});
  process.on('message',async(command)=>{
    global.gc();await delay(100);global.gc();
    const memory=process.memoryUsage(),peak=process.resourceUsage().maxRSS*1024;
    process.send({residentMiB:memory.rss/1048576,peakMiB:peak/1048576,dataHeapMiB:memory.heapUsed/1048576,externalMiB:memory.external/1048576});
    if(command==='finish'){await app.close();process.disconnect();}
  });
}

async function measure(){
  const S=require('../lib/state.cjs');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-storage-50k-'));
  let service,model,provider,watch,treePeakKiB=0;
  try{
    const state=S.initial();S.apply(state,'role.save',{name:'本地性能样本'});const roleId=state.roles[0].id;
    const registry=require('../lib/engine/registry.cjs');
    for(const module of registry.modules)if(module.settings.some(s=>s.key==='enabled'))state.settings.modules[module.id]={...registry.values(state,module.id),enabled:false};
    if(process.argv.includes('--chat')){
      model=require('node:http').createServer((req,res)=>{
        req.resume();res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'本机模拟回复。'},finish_reason:'stop'}]}));
      });
      await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
      provider='http://127.0.0.1:'+model.address().port+'/v1';
      state.settings.ai.sources=[{id:'fixture',name:'本地',baseUrl:provider,key:'demo',builtin:false}];
      state.settings.ai.models=[{id:'fixture',sourceId:'fixture',model:'fixture',kind:'chat',capabilities:['text'],maxContextTokens:128000}];
      state.settings.ai.assign.chat='fixture';
    }
    state.messages=Array.from({length:50000},(_,i)=>({id:crypto.randomUUID(),roleId,sender:provider&&i%2?'assistant':'user',type:'text',content:'第'+i+'条消息 '+'x'.repeat(175),createdAt:1700000000000+i,status:'sent'}));
    const database=path.join(directory,'pipi.sqlite'),old=new DatabaseSync(database);
    old.exec('CREATE TABLE app(id INTEGER PRIMARY KEY, json TEXT NOT NULL)');
    old.prepare('INSERT INTO app VALUES(1,?)').run(JSON.stringify(state));old.close();
    service=fork(__filename,['serve',directory,...(provider?[provider]:[])],{execArgv:['--expose-gc'],env:{...process.env,ALLOW_PRIVATE_PROVIDERS:'1'},stdio:['ignore','inherit','inherit','ipc']});
    if(process.platform==='linux'){
      function rssKiB(pid){
        try{
          const rss=Number(fs.readFileSync('/proc/'+pid+'/status','utf8').match(/^VmRSS:\s+(\d+)/m)?.[1]||0);
          const children=fs.readFileSync('/proc/'+pid+'/task/'+pid+'/children','utf8').trim();
          return rss+(children?children.split(/\s+/).reduce((total,child)=>total+rssKiB(child),0):0);
        }catch(error){if(error.code==='ENOENT'||error.code==='ESRCH')return 0;throw error;}
      }
      watch=setInterval(()=>{treePeakKiB=Math.max(treePeakKiB,rssKiB(service.pid));},10);
    }
    const exited=once(service,'exit'),failed=exited.then(([code])=>{throw Error('server exited '+code);});
    const message=()=>Promise.race([once(service,'message').then(([data])=>data),failed]);
    const {port,...timings}=await message(),origin='http://127.0.0.1:'+port;
    async function sample(command='sample'){const received=message();service.send(command);return received;}
    const measurements={started:await sample()};
    const setup=await fetch(origin+'/api/setup',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Pipi-State-Mode':'delta'},body:JSON.stringify({password:'Isolated-benchmark-password-50k!'})});
    assert.equal(setup.status,200);const {csrfToken}=await setup.json();
    measurements.setup=await sample();
    const headers={Cookie:setup.headers.get('set-cookie').split(';')[0]};
    for(const route of ['/api/sync','/api/messages?roleId='+roleId+'&limit=50','/api/backup']){
      const response=await fetch(origin+route,{headers});assert.equal(response.status,200);
      const data=await response.json();
      if(route.endsWith('backup'))assert.deepEqual(data.state.messages,state.messages);
      measurements[route.split('?')[0]]=await sample();
    }
    const db=new DatabaseSync(database,{readOnly:true});
    let stored,n;
    try{
      stored=db.prepare("SELECT length(CAST(json AS BLOB)) AS metadataBytes,json_array_length(json,'$.messages') AS inlineCount FROM app").get();
      n=db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
    }finally{db.close();}
    assert.equal(n,50000);assert.equal(stored.inlineCount,0);
    if(provider){
      async function post(route,body){
        const response=await fetch(origin+route,{method:'POST',headers:{...headers,Origin:origin,'X-CSRF-Token':csrfToken,'Content-Type':'application/json','X-Pipi-State-Mode':'delta'},body:JSON.stringify(body)});
        const value=await response.json();assert.equal(response.status,200,value.error);return value;
      }
      await post('/api/action',{type:'message.deleteMany',payload:{roleId,ids:state.messages.slice(0,2).map(row=>row.id)}});
      measurements.deleteTwo=await sample();
      await post('/api/chat',{roleId,text:'本地压力测试',requestId:crypto.randomUUID()});
      const end=Date.now()+30000;
      for(;;){
        const page=await (await fetch(origin+'/api/messages?roleId='+roleId+'&limit=1',{headers})).json();
        if(page.messages[0]?.content==='本机模拟回复。')break;
        assert.ok(Date.now()<end,'本地模型没有返回消息');await delay(25);
      }
      measurements.chatReply=await sample();
      await post('/api/action',{type:'conversation.read',payload:{roleId}});
      measurements.chatAndRead=await sample();
    }
    const memory=await sample('finish');
    assert.equal((await exited)[0],0);
    console.log(JSON.stringify({node:process.version,platform:process.platform,...timings,...stored,messages:n,...memory,...(watch?{sampledServerAndMigrationPeakMiB:treePeakKiB/1024}:{}),measurements},null,2));
  }finally{
    clearInterval(watch);
    if(model){model.closeAllConnections();await new Promise(resolve=>model.close(resolve));}
    if(service&&service.exitCode===null&&service.signalCode===null){const stopped=once(service,'exit');service.kill();await stopped;}
    fs.rmSync(directory,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
}
(process.argv[2]==='serve'?serverProcess(process.argv[3],process.argv[4]):measure()).catch(error=>{console.error(error);process.exitCode=1;});
