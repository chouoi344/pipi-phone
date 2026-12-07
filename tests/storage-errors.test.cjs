'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process'),{createApp}=require('../server.cjs'),Log=require('../lib/log.cjs');
test('disk full responses preserve original failure after automatic rollback and recover',async t=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-storage-errors-')),app=createApp({dataDir,host:'127.0.0.1',port:0,mediaTimers:false});
 t.after(async()=>{await app.close();fs.rmSync(dataDir,{recursive:true,force:true});});await app.listen();
 const base='http://127.0.0.1:'+app.server.address().port;let cookie='',csrf='';
 const request=async(route,body)=>{const res=await fetch(base+route,{method:'POST',headers:{Cookie:cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});const value=await res.json();if(res.headers.get('set-cookie'))cookie=res.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;return {status:res.status,value};};
 assert.equal((await request('/api/setup',{password:'Storage-Errors-Test_2026!'})).status,200);
 t.mock.method(console,'error',()=>{});const exec=app.db.exec.bind(app.db);let failure;
 t.mock.method(app.db,'exec',sql=>{if(sql==='COMMIT'&&failure){const error=failure;failure=null;exec('ROLLBACK');throw error;}return exec(sql);});
 for(const detail of [{code:'ERR_SQLITE_ERROR',errcode:13},{code:'ENOSPC'},{code:'ERR_SQLITE_ERROR',errcode:269}]){
   failure=Object.assign(new Error('synthetic disk full'),detail);const bad=await request('/api/action',{type:'profile.save',payload:{name:'failed'}});
   assert.equal(bad.status,507,JSON.stringify(bad));assert.equal(bad.value.code,'STORAGE_FULL');assert.equal(bad.value.error,'服务器硬盘已满，请清理服务器空间后重试');
   assert.equal(Log.recent().at(-1).message,'服务器磁盘空间不足，写入失败');
   const good=await request('/api/action',{type:'profile.save',payload:{name:'recovered'}});assert.equal(good.status,200,JSON.stringify(good));assert.equal(good.value.state.profile.name,'recovered');
 }
});
test('corrupt and inaccessible database startup errors are actionable Chinese messages',t=>{
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-corrupt-db-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));
 for(const kind of ['corrupt','directory']){
   const db=path.join(dataDir,'pipi.sqlite');if(kind==='corrupt')fs.writeFileSync(db,'this is not a database');else{fs.unlinkSync(db);fs.mkdirSync(db);}
   const result=spawnSync(process.execPath,[path.join(__dirname,'../server.cjs')],{env:{...process.env,DATA_DIR:dataDir},encoding:'utf8',timeout:10000});
   assert.equal(result.status,1,result.stderr);assert.ok(result.stderr.includes(kind==='corrupt'?'资料库文件已损坏或不是有效的资料库（pipi.sqlite），请从备份恢复':'无法打开资料库，请检查数据目录权限与磁盘空间'),result.stderr);
 }
});
