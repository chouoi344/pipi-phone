// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {appFunction,linkAppDependencies}=require('./fixtures/app-source.cjs');
const source="let systemFilePicker,route={},authEpoch=0;"+appFunction('pickFiles','app')+appFunction('downloadBackup','settings-pages')+appFunction('pickBackup','settings-pages');
function fixture({streaming=true,api=async()=>({token:'one/token',filename:'isolated.tar',estimatedBytes:2048}),raw=async()=>({state:{revision:2}})}={}){
 const modals=[],calls=[],rawCalls=[],toasts=[],received=[],links=[],blobs=[];let input,closed=0,dismissed=0,shown;
 const scope=vm.createContext({crypto,view:{querySelector:()=>null},dismissToast:()=>dismissed++,streamingBackup:streaming,Blob,JSON,Date,Array,SyntaxError,Error,encodeURIComponent,setTimeout(){},window:{},URL:{createObjectURL:blob=>{blobs.push(blob);return 'blob:isolated';},revokeObjectURL(){}},document:{body:{append(){}},createElement:tag=>{if(tag==='input'){input={type:'',accept:'',files:[],click(){},remove(){}};return input;}const link={click(){links.push({href:this.href,download:this.download});},remove(){}};return link;}},openModal:(...args)=>modals.push(args),overlay:{querySelector:()=>({classList:{add(){}}})},api:async(url,body)=>{calls.push({url,body});return api(url,body);},apiRaw:async(url,body)=>{rawCalls.push({url,body});return raw(url,body);},esc:value=>String(value),closeModal:()=>closed++,toast:(message)=>toasts.push(message),setState:value=>received.push(value),afterOverlayBack:async()=>{},showView:value=>shown=value});
 linkAppDependencies(scope);vm.runInContext(source,scope);return {scope,modals,calls,rawCalls,toasts,received,links,blobs,dismissed:()=>dismissed,closed:()=>closed,shown:()=>shown,async pick(file){scope.pickBackup();input.files=[file];await input.onchange();return input;}};
}
const form=()=>({isConnected:true});
test('one click exports both keys and media without a modal, double taps coalesce',async()=>{
  const f=fixture();
  await Promise.all([f.scope.downloadBackup(),f.scope.downloadBackup()]);
  assert.equal(f.modals.length,0);assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].url,'/api/backup/prepare');
  assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].body)),{includeKeys:true,includeMedia:true});
  assert.deepEqual(f.links,[{href:'/api/backup/download?token=one%2Ftoken',download:'isolated.tar'}]);
  assert.equal(f.blobs.length,0);assert.match(f.toasts[0],/浏览器下载列表/);
});
test('failure unlocks preparation and stale pages never download',async()=>{
  let n=0;
  const f=fixture({api:async()=>{if(!n++)throw new Error('隔离准备失败');return {token:'token',filename:'a.tar'};}});
  await f.scope.downloadBackup();assert.match(f.toasts[0],/隔离准备失败/);
  const work=f.scope.downloadBackup();vm.runInContext('authEpoch++',f.scope);await work;
  assert.equal(f.links.length,0);await f.scope.downloadBackup();assert.equal(f.links.length,1);
});
test('old backend explicitly exports JSON keys',async()=>{
  const f=fixture({streaming:false,api:async()=>({format:'pipi-phone',modelKeys:[{key:'isolated-key'}]})});
  await f.scope.downloadBackup();assert.equal(f.calls[0].url,'/api/backup');
  assert.equal(f.calls[0].body.includeModelKeys,true);assert.equal(f.blobs.length,1);
  assert.match(f.links[0].download,/with-model-keys\.json$/);
});
test('large tar restore waits for confirmation and sends the untouched File to apiRaw',async()=>{const f=fixture(),file={name:'isolated.tar',size:3*1024**3,text(){throw new Error('tar must not be parsed in the browser');}};const input=await f.pick(file);assert.match(input.accept,/\.tar/);assert.equal(f.rawCalls.length,0);assert.doesNotMatch(f.modals[0][1],/confirmed|checkbox/);await f.modals[0][2](form());assert.match(f.rawCalls[0].url,/^\/api\/restore\/tar\?operationId=[0-9a-f]{32}$/);assert.equal(f.rawCalls[0].body,file);assert.equal(f.calls.length,0);assert.equal(f.received[0].revision,2);await Promise.resolve();assert.equal(f.shown(),'chats');});
test('failed tar restore keeps the same confirmation and exposes the error',async()=>{const f=fixture({raw:async()=>{throw Object.assign(new Error('隔离校验失败'),{status:400});}});await f.pick({name:'isolated.tar',size:1024});await assert.rejects(f.modals[0][2](form()),/隔离校验失败/);assert.equal(f.closed(),0);assert.equal(f.received.length,0);assert.equal(f.toasts.length,0);assert.equal(f.modals.length,1);});
test('large JSON restore sends a file-backed envelope after confirmation',async()=>{const f=fixture({raw:async()=>({state:{revision:4}})}),file=new Blob([' '.repeat(5*1024**2),'{\"state\":{}}']);Object.defineProperties(file,{name:{value:'isolated.json'},text:{value:()=>{throw Error('should not read file')}}});await f.pick(file);assert.doesNotMatch(f.modals[0][1],/旧备份只有/);assert.match(f.modals[0][1],/覆盖现有记忆/);assert.equal(f.rawCalls.length,0);await f.modals[0][2](form());assert.match(f.rawCalls[0].url,/^\/api\/restore\?/);assert.deepEqual(JSON.parse(await f.rawCalls[0].body.text()),{backup:{state:{}},confirm:true});const old=fixture({streaming:false});await old.pick({name:'isolated.tar',size:1024});assert.match(old.toasts[0],/升级屁屁机服务/);assert.equal(old.modals.length,0);});
test('legacy JSON restores through its original endpoint and reports mismatched keys',async()=>{const f=fixture({api:async()=>({state:{revision:4},restoredModelKeys:1,skippedModelKeys:1})});await f.pick({name:'isolated.json',size:10,text:async()=>JSON.stringify({modelKeys:[{key:'isolated-key'}]})});assert.equal(f.dismissed(),1);assert.match(f.modals[0][1],/包含模型 API Key/);await f.modals[0][2](form());assert.match(f.calls[0].url,/^\/api\/restore\?operationId=/);assert.equal(f.calls[0].body.confirm,true);assert.equal(f.rawCalls.length,0);assert.match(f.toasts[0],/已恢复 1 个模型密钥.*1 个密钥地址不匹配.*请在「发现 → 模型仓库」检查密钥/);});
test('invalid JSON is rejected before the restore confirmation opens',async()=>{const f=fixture();await f.pick({name:'isolated.json',size:10,text:async()=>'{broken'});assert.equal(f.modals.length,0);assert.equal(f.toasts[0],'这不是有效的 JSON 备份文件');});
test('lost restore response looks up its operation without uploading twice',async()=>{
  const f=fixture({raw:async()=>{throw new Error('连接中断');},api:async()=>({state:{revision:9},committed:true})});
  await f.pick({name:'data.tar',size:1024});await f.modals[0][2](form());
  assert.equal(f.rawCalls.length,1);
  assert.equal(f.calls[0].url,f.rawCalls[0].url.replace('/tar?','/result?'));
  assert.equal(f.received[0].revision,9);
});
