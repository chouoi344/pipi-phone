// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const S=require('../lib/state.cjs'),P=require('../lib/providers.cjs'),M=require('../lib/engine/models.cjs');
const Photo=require('../lib/engine/modules/selfie.cjs'),R=require('../lib/engine/registry.cjs'),E=require('../lib/engine/execution.cjs');
const Receipt=require('../lib/image-receipt.cjs'),Runtime=require('../lib/engine/runtime.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC',ref='data:image/png;base64,'+png;
const url='https://cdn.invalid/tmp.png?signature=HIDDEN-URL';
const file={contentType:'image/png',buffer:Buffer.from(png,'base64')};
function fixture(t,{protocol='openai-compatible',imageProtocol='auto',template='compatible',editFormat,timeoutSeconds=5}={}){
  const s=S.initial();R.ensure(s);
  for(const module of R.list())if(module.settings.some(x=>x.key==='enabled'))R.apply(s,module.id,{enabled:false});
  S.apply(s,'role.save',{name:'隔离角色'});
  const ai=M.sanitize(M.migrate(s));
  ai.sources.push({id:'src',name:'隔离',template,protocol,baseUrl:'https://mock.invalid/v1',key:'DUMMY',kinds:['image']});
  ai.models.push({kind:'image',id:'pic',sourceId:'src',model:'gpt-image-1',capabilities:[],extraBody:{quality:'low'},imageProtocol,editFormat,timeoutSeconds});
  ai.assign.image='pic';M.save(s,ai);
  const requests=[],f={s,requests,respond:()=>({data:[{b64_json:png}]})};
  t.mock.method(P,'request',async(c,path,options)=>{
    requests.push({c,path,...options});
    return f.respond(requests.at(-1),requests.length);
  });
  f.generate=options=>P.generateImage(s,'离线测试',options);
  return f;
}
const shot=i=>({kind:'selfie',shotIndex:i,roleInFrame:true,prompt:'测试画面',references:[],size:'1024x1024'});
for(const mode of ['generate','edit','selfie','group'])test('F1 '+mode+' 临时 URL 两次 503 仅提交一次，失败不泄露签名',async t=>{
  const f=fixture(t),rows=[];
  f.respond=({method})=>{
    if(method!=='GET')return {data:[{url}]};
    throw Object.assign(Error(url),{upstreamStatus:503,code:'PROVIDER_ERROR'});
  };
  const options={onUsage:u=>rows.push(u)};
  const run=['selfie','group'].includes(mode)?Photo.generateRolePhoto(f.s,f.s.roles[0],{...options,plan:{shots:mode==='group'?[shot(0),shot(1)]:[shot(0)]}}):
    f.generate({...options,mode,references:mode==='edit'?[ref]:[]});
  await assert.rejects(run,e=>e.upstreamStatus===503&&!e.message.includes('HIDDEN-URL'));
  assert.equal(f.requests.filter(r=>r.method!=='GET').length,1);
  assert.equal(f.requests.filter(r=>r.method==='GET').length,2);
  assert.equal(f.requests[0].path,mode==='edit'?'/images/edits':'/images/generations');
  assert.equal(rows.length,1);assert.equal(rows[0].success,false);
  assert.doesNotMatch(JSON.stringify(rows),/DUMMY|HIDDEN-URL/);
});
test('取图失败后同一轮改写描述或重试聊天也不重投，新一轮可正常生成',async t=>{
  const f=fixture(t),s=f.s,roleId=s.roles[0].id,executionId=S.id(),photoJobId=S.id();
  E.start(s,{id:executionId,roleId});
  const ctx={getState:()=>s,mutate:fn=>({value:fn(s),state:s}),roleId,executionId,opSeq:{send_photo:1}};
  await E.execute('send_photo',{description:'花园'},ctx,()=>({pending:true,photoJobId}));
  const action=E.data(s).actions.at(-1);
  Object.assign(action,{status:'failed',result:{photoJobId,pending:false,failed:true}});
  for(const description of ['花园','花园里有花'])await assert.rejects(
    E.execute('send_photo',{description},ctx,()=>f.generate()),{code:'ACTION_UNCERTAIN'});
  assert.equal(f.requests.length,0);
  const next=S.id();E.start(s,{id:next,roleId});
  await E.execute('send_photo',{description:'花园'},{...ctx,executionId:next},()=>f.generate());
  assert.equal(f.requests.length,1);
});
test('GPT 生成、改图保留 low，实际像素独立于请求尺寸，兼容 images 数组和二进制',async t=>{
  const f=fixture(t),infos=[],rows=[];
  for(const [i,data] of [{images:[{b64_json:png}]},{binaryImage:file.buffer},{images:[{url:ref}]}].entries()){
    f.respond=()=>data;
    assert.equal(await f.generate({references:i===1?[ref]:[],onUsage:u=>rows.push(u),onImageInfo:v=>infos.push(v)}),ref);
  }
  assert.deepEqual(infos,Array(3).fill({width:13,height:9}));
  assert.deepEqual(rows.map(r=>[r.imageWidth,r.imageHeight]),Array(3).fill([13,9]));
  assert.equal(f.requests[0].body.quality,'low');
  assert.match(f.requests[1].body.toString(),/name="quality"\r\n\r\nlow/);
  assert.match(f.requests[1].body.toString(),/name="image\[\]"/);
});
test('显式 edit 没有原件不提交，单图 multipart 和 JSON 参考图格式',async t=>{
  const f=fixture(t,{editFormat:'single'});
  await assert.rejects(f.generate({mode:'edit'}),{code:'IMAGE_REFERENCE_UNAVAILABLE'});
  await assert.rejects(f.generate({mode:'edit',references:['/api/media/missing.png']}));
  assert.equal(f.requests.length,0);
  await f.generate({mode:'edit',references:[ref]});
  assert.match(f.requests[0].body.toString(),/name="image";/);
  f.s.settings.ai.models[0].editFormat='json';await f.generate({references:[ref]});
  assert.equal(f.requests[1].body.image,ref);assert.equal(f.requests[1].path,'/images/edits');
});
test('组照成功的照片不重投，后续单张只取图，首张作下一张参考',async t=>{
  const f=fixture(t),photos=[],records=[];
  f.respond=({method},i)=>i===1?{data:[{b64_json:png}]}:method==='GET'?file:{images:[{url}]};
  await Photo.generateRolePhoto(f.s,f.s.roles[0],{plan:{shots:[shot(0),shot(1)]},onPhoto:p=>photos.push(p),checkpoint:(i,r)=>records.push([i,r.phase])});
  assert.deepEqual(f.requests.map(x=>x.path),['/images/generations','/images/edits','']);
  assert.equal(photos[1].width,13);assert.equal(photos[1].height,9);
  assert.deepEqual(records,[[0,'saved'],[1,'download'],[1,'saved']]);
});
test('chat-image 图片内容块、Markdown 和 data URI，下载只使用匿名 GET',async t=>{
  const f=fixture(t,{imageProtocol:'chat-image'});
  for(const content of ['![图]('+url+')',[{type:'image_url',image_url:{url:ref}}],[{inlineData:{data:png}}],ref]){
    f.respond=({method})=>method==='GET'?file:{choices:[{message:{content}}]};
    assert.equal(await f.generate({references:[ref]}),ref);
  }
  const [first,download]=f.requests;
  assert.equal(first.path,'/chat/completions');assert.equal(first.body.messages[0].content[1].image_url.url,ref);
  assert.equal(download.anonymous,true);assert.equal(download.headers,undefined);assert.equal(download.c.key,undefined);assert.equal(download.c.baseUrl,url);
});
test('Markdown 指向私网时真实出站门拦截，auto 失败不轮换接口',async t=>{
  const request=P.request,f=fixture(t,{imageProtocol:'chat-image'});
  f.respond=({method,c,path,...opts})=>method==='GET'?request(c,path,{method,...opts}):{choices:[{message:{content:'![图](http://169.254.169.254/x)'}}]};
  await assert.rejects(f.generate(),{code:'PROVIDER_SSRF'});
  assert.equal(f.requests.length,2);
  f.s.settings.ai.models[0].imageProtocol='auto';f.respond=()=>({choices:[{message:{content:ref}}]});
  await assert.rejects(f.generate(),{code:'PROVIDER_RESPONSE'});assert.equal(f.requests.length,3);
  assert.equal(f.requests.at(-1).path,'/images/generations');
});
test('Gemini 原生渠道 auto 静态选路，参考图和 responseModalities',async t=>{
  const f=fixture(t,{protocol:'gemini-native'});
  f.respond=()=>({candidates:[{content:{parts:[{text:'ok'},{inlineData:{data:png}}]}}]});
  assert.equal(await f.generate({references:[ref]}),ref);
  const [r]=f.requests;assert.equal(r.path,'/models/gpt-image-1:generateContent');
  assert.equal(r.c.authProtocol,'gemini-native');assert.deepEqual(r.body.generationConfig.responseModalities,['IMAGE','TEXT']);
  assert.equal(r.body.contents[0].parts[1].inlineData.data,png);
});
test('万相提交一次、同基址轮询到成功再匿名下载',async t=>{
  const f=fixture(t,{template:'wanx'});
  f.respond=(_,i)=>[{output:{task_id:'safe-id'}},{output:{task_status:'RUNNING'}},{output:{task_status:'SUCCEEDED',results:[{url}]}},file][i-1];
  assert.equal(await f.generate(),ref);
  assert.deepEqual(f.requests.map(x=>x.path),['/services/aigc/text2image/image-synthesis','/tasks/safe-id','/tasks/safe-id','']);
  assert.equal(f.requests[0].headers['X-DashScope-Async'],'enable');
  assert.equal(f.requests[1].method,'GET');assert.equal(f.requests[1].c.baseUrl,f.requests[0].c.baseUrl);
  assert.equal(f.requests[3].anonymous,true);
});
test('异步任务仅接受安全编号，拒绝内网轮询地址和恶意路径',async t=>{
  const f=fixture(t,{imageProtocol:'async-task'});
  for(const data of [{taskId:'../secrets'},{task_id:'abc',poll_url:'http://127.0.0.1:9/admin'},{taskId:'%2fadmin'}]){
    f.respond=()=>data;
    await assert.rejects(f.generate(),{code:'PROVIDER_RESPONSE'});
  }
  assert.deepEqual(f.requests.map(x=>x.path),Array(3).fill('/images/generations'));
});
test('异步任务取消立即停轮询，总超时不重投',async t=>{
  const f=fixture(t,{imageProtocol:'async-task',timeoutSeconds:1}),controller=new AbortController();
  f.respond=(_,n)=>{
    if(n===1||n===3)return {task_id:'job'};
    if(n===2)controller.abort();
    return {status:'RUNNING'};
  };
  await assert.rejects(f.generate({signal:controller.signal}),{name:'AbortError'});
  assert.equal(f.requests.length,2);
  await assert.rejects(f.generate(),{code:'PROVIDER_TIMEOUT'});assert.equal(f.requests.length,4);
});
test('生成结果未知、非法结果或落盘失败不重投',async t=>{
  const f=fixture(t);
  f.respond=()=>{throw Object.assign(Error('断线'),{resultUnknown:true,upstreamStatus:503});};
  await assert.rejects(f.generate(),{resultUnknown:true});
  f.respond=()=>({data:[{b64_json:'bad!'}]});await assert.rejects(f.generate());
  f.respond=()=>({data:[{b64_json:png}]});
  t.mock.method(require('../lib/media-store.cjs'),'saveImage',()=>{throw Object.assign(Error('disk'),{upstreamStatus:503});});
  await assert.rejects(f.generate({dataDir:'unused'}),/disk/);assert.equal(f.requests.length,3);
});
for(const phase of ['poll','download','saved'])test('重启后只续取 '+phase+'，不提交第二次且仅交付一次',async t=>{
  const f=fixture(t,{imageProtocol:'async-task'}),s=f.s,role=s.roles[0];
  const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'w1-image-'));
  const target=S.message(s,role,'user','测试照片'),run=E.start(s,{id:S.id(),roleId:role.id});
  Object.assign(run,{targetId:target.id,status:'completed'});
  const saved=phase==='saved'?{phase,image:require('../lib/media-store.cjs').saveImage(dataDir,file.buffer),width:13,height:9}:null;
  const receipt=Receipt.remember(dataDir,M.resolve(s,'image'),saved||(phase==='poll'?{phase,taskId:'job'}:{phase,url}));
  assert.doesNotMatch(JSON.stringify(receipt),/HIDDEN-URL|DUMMY/);
  const job={id:S.id(),kind:'scene',status:'pending',shots:[receipt]};run.photoJobs=[job];
  E.recover(s);assert.equal(job.resumeImage,true);
  const imported=structuredClone(s);
  E.validateRestore(imported);E.recover(imported);
  const restored=E.data(imported).runs[run.id].photoJobs[0];
  assert.equal(restored.resumeImage,undefined);assert.equal(restored.shots,undefined);
  f.respond=({path})=>path?{status:'completed',images:[{url}]}:file;
  const runtime=Runtime.create({getState:()=>s,mutate:fn=>({value:fn(s),state:s}),dataDir});
  t.after(async()=>{await runtime.close();require('../lib/engine/memory-store.cjs').close(dataDir);fs.rmSync(dataDir,{recursive:true,force:true});});
  await runtime.tick();
  for(let i=0;i<100&&job.status==='pending';i++)await delay(10);
  assert.equal(job.status,'completed');await runtime.tick();
  assert.equal(f.requests.length,phase==='poll'?2:saved?0:1);assert.ok(f.requests.every(r=>r.method==='GET'));
  const photos=s.messages.filter(m=>m.type==='image');
  assert.equal(photos.length,1);assert.equal(photos[0].meta.width,13);
  assert.doesNotMatch(JSON.stringify(run),/HIDDEN-URL|DUMMY/);
});
