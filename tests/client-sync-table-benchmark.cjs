// SPDX-License-Identifier: MIT
'use strict';
// Opt-in 50k read benchmark against an isolated real HTTP server; no model credentials or provider calls.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{performance}=require('node:perf_hooks');
const S=require('../lib/state.cjs'),Registry=require('../lib/engine/registry.cjs'),{createApp}=require('../server.cjs');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-sync-table-bench-')),results={},samples=Number(process.env.PIPI_READ_BENCH_SAMPLES||20);
assert.ok(Number.isInteger(samples)&&samples>0&&samples<=100);
const initial=S.initial();for(const module of Registry.modules)if(module.settings.some(field=>field.key==='enabled'))initial.settings.modules[module.id]={...Registry.values(initial,module.id),enabled:false};
S.apply(initial,'role.save',{name:'Synthetic Alpha',outreachEnabled:false,momentsAutoEnabled:false});S.apply(initial,'role.save',{name:'Synthetic Beta',outreachEnabled:false,momentsAutoEnabled:false});
initial.messages=Array.from({length:50000},(_,i)=>({id:randomUUID(),roleId:initial.roles[i%2].id,sender:'user',type:'text',content:'ÉCOLE needle '+i+' '+'.'.repeat(190),createdAt:1700000000000,status:i%7?'sent':'pending'}));
const app=createApp({host:'127.0.0.1',port:0,dataDir:path.join(directory,'data'),initialState:()=>initial,mediaTimers:false,providerUrlAllowlist:[],updates:{updateDir:''},fcm:{credentialFile:''}});
let origin,cookie='',csrf='';
function request(route,body){return new Promise((resolve,reject)=>{
 const started=performance.now(),payload=body===undefined?undefined:Buffer.from(JSON.stringify(body));
 const req=http.request(origin+route,{method:payload?'POST':'GET',headers:{Connection:'close',Cookie:cookie,'X-Pipi-State-Mode':'delta','X-Pipi-Message-Coverage':'pages',...(payload?{Origin:origin,'Content-Type':'application/json','Content-Length':payload.length,'X-CSRF-Token':csrf}:{})}},res=>{
  const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.once('error',reject);res.once('end',()=>{
   const bytes=Buffer.concat(chunks),value=JSON.parse(bytes);if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0];if(value.csrfToken)csrf=value.csrfToken;
   if(res.statusCode!==200){reject(Error('HTTP '+res.statusCode+' '+JSON.stringify(value)));return;}
   resolve({ms:performance.now()-started,bytes:bytes.length,value});
  });
 });req.once('error',reject);req.end(payload);
});}
(async()=>{
 try{
  await app.listen();origin='http://127.0.0.1:'+app.server.address().port;
  await request('/api/setup',{password:'Synthetic-read-benchmark-only-2026!'});
  const reset=(await request('/api/sync')).value,roleId=initial.roles[0].id,base='/api/messages/search?roleId='+roleId+'&limit=50';
  assert.equal(reset.messageCount,50000);assert.equal(reset.state.messages.length,2);
  const cases={
   page:['/api/messages?roleId='+roleId+'&limit=50',50],search:[base+'&q=%C3%A9cole',50],date:[base+'&from=1700000000000&to=1700086400000',50],
   imageMiss:[base+'&type=image',0],linkMiss:[base+'&type=link',0],paymentMiss:[base+'&type=payment',0],voiceMiss:[base+'&type=voice',0],
   byIds:['/api/messages/by-id?roleId='+roleId+'&ids='+[0,100,2000,49998].map(index=>initial.messages[index].id).join(','),4],
   global:['/api/messages/global-search?query=needle&limit=50',50],globalOldest:[sample=>'/api/messages/global-search?query='+encodeURIComponent('needle '+sample+' .')+'&limit=50',1],globalMiss:[sample=>'/api/messages/global-search?query=missing-keyword-'+sample+'&limit=50',0],
   reset:['/api/sync',2],unchanged:['/api/sync?cursor='+encodeURIComponent(reset.cursor),0]
  };
  for(const [name,[route,expected]]of Object.entries(cases)){
   await request(typeof route==='function'?route(samples):route);const times=[],sizes=[];
   for(let i=0;i<samples;i++){
    const result=await request(typeof route==='function'?route(i):route);times.push(result.ms);sizes.push(result.bytes);
    const messages=name==='reset'?result.value.state.messages:name==='unchanged'?result.value.changes.upsertMessages:result.value.messages;
    assert.equal(messages.length,expected,name);if(name==='unchanged')assert.equal(result.value.mode,'delta');
   }
   times.sort((a,b)=>a-b);results[name]={samples,p50Ms:times[Math.ceil(samples*.5)-1],p95Ms:times[Math.ceil(samples*.95)-1],bytes:{min:Math.min(...sizes),max:Math.max(...sizes)}};console.log(JSON.stringify({name,...results[name]}));
  }
  const report={date:new Date().toISOString(),node:process.version,sqlite:app.db.prepare('SELECT sqlite_version() AS version').get().version,messages:50000,cacheSize:app.db.prepare('PRAGMA cache_size').get().cache_size,hashes:Object.fromEntries(['lib/client-sync.cjs','lib/message-store.cjs','server.cjs'].map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(__dirname,'..',file))).digest('hex')])),transport:'Native HTTP loopback, Connection: close; one warmup excluded per query. Global oldest/miss use a different parameter for every sample. No model calls.',results};
  fs.writeFileSync(path.join(directory,'metrics.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output:path.join(directory,'metrics.json')}));
 }finally{await app.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
