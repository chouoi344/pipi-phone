// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {checkAbort}=require('../public/network-request.js');
const FixtureState=require('./fixtures/stored-state.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomUUID}=require('node:crypto'),{setTimeout:wait}=require('node:timers/promises');
const {createApp}=require('../scripts/sample-data.cjs');
const KEY='ENGINE_ISOLATED_HTTP_KEY',PASSWORD='Engine-isolated-password_2026!';
async function fixture(t,respond,{disableAutomaticSchedules=false}={}){
  const old=process.env.ALLOW_PRIVATE_PROVIDERS;process.env.ALLOW_PRIVATE_PROVIDERS='1';
  const requests=[],mock=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const raw=Buffer.concat(chunks),contentType=req.headers['content-type']||'';
    const multipart=contentType.startsWith('multipart/form-data');
    const body=raw.length&&!multipart?JSON.parse(raw):{};
    requests.push({url:req.url,body,...(multipart?{multipart:raw,contentType}:{})});
    res.setHeader('Content-Type','application/json');
    if(req.url.endsWith('/models')){res.end(JSON.stringify({data:[{id:'isolated-chat'}]}));return;}
    if(respond)return respond(body,res,requests);
    res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'第一句。\n第二句！'}}],usage:{prompt_tokens:10,completion_tokens:6}}));
  });
  await new Promise(resolve=>mock.listen(0,'127.0.0.1',resolve));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-engine-integration-'));
  let app=createApp({dataDir:dir,host:'127.0.0.1',port:0});await app.listen();
  let base='http://127.0.0.1:'+app.server.address().port,cookie='',csrf='';
  async function request(route,body,{anonymous=false,headers={}}={}){
    const response=await fetch(base+route,{method:body===undefined?'GET':'POST',headers:{...(anonymous?{}:{Cookie:cookie} ),...(body===undefined?{}:{Origin:base,'Content-Type':'application/json','X-CSRF-Token':csrf}),...headers},...(body===undefined?{}:{body:JSON.stringify(body)})});
    const value=await response.json();if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];if(value.csrfToken)csrf=value.csrfToken;
    return {status:response.status,body:value};
  }
  const setup=await request('/api/setup',{password:PASSWORD,displayName:'隔离引擎验收'});assert.equal(setup.status,200);
  const source='http://127.0.0.1:'+mock.address().port+'/v1',state=setup.body.state;
  if(disableAutomaticSchedules){
    for(const role of state.roles){
      const result=await request('/api/engine/schedule',{action:'saveSettings',roleId:role.id,settings:{autoGenerate:false}});
      assert.equal(result.status,200);
    }
  }
  const ai={...state.settings.ai,sources:[...state.settings.ai.sources,{id:'test',name:'隔离模拟',baseUrl:source,key:KEY,builtin:false}],models:[{id:'main',sourceId:'test',model:'isolated-chat',kind:'chat',capabilities:['text','tool_use'],maxContextTokens:0,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{},voice:'alloy'}],assign:{chat:'main',chatFallbacks:[],compress:'',caption:'',stt:'',tts:'',image:'',embedding:''}};
  assert.equal((await request('/api/engine/models',{ai})).status,200);
  // Dedicated cloud tests cover the extra classifier; these fixtures script business chat steps.
  assert.equal((await request('/api/engine/modules',{id:'waiting',values:{idleSeconds:0.05,maxWaitSeconds:1}})).status,200);
  assert.equal((await request('/api/engine/modules',{id:'segments',values:{intervalMode:'random',minSeconds:0,maxSeconds:0}})).status,200);
  const read=async()=>(await request('/api/state')).body;
  const f={request,read,requests,source,dataDir:dir,roleId:state.roles[0].id,get app(){return app;},get base(){return base;},get cookie(){return cookie;},async restart(){await app.close();app=createApp({dataDir:dir,host:'127.0.0.1',port:0});await app.listen();base='http://127.0.0.1:'+app.server.address().port;await request('/api/login',{password:PASSWORD});}};
  t.after(async()=>{await app.close();mock.closeAllConnections();await new Promise(resolve=>mock.close(resolve));assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep)&&path.basename(dir).startsWith('pipi-engine-integration-'));fs.rmSync(dir,{recursive:true,force:true});if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;});
  return f;
}
function dedicatedSource(ai,kind,baseUrl){
  const id='fixture-'+kind;
  ai.sources.push({id,name:'隔离'+kind,kind,baseUrl,key:KEY,builtin:false});
  return id;
}
async function until(fn,label){const deadline=Date.now()+7000;while(Date.now()<deadline){const result=await fn();if(result)return result;await wait(20);}throw new Error('等待超时：'+label);}

test('换绑后旧模型不能投递，原消息可以按新身份重试',async t=>{
  let release;
  const f=await fixture(t,(body,res)=>{
    if(body.messages[0].content.includes('只回答旧身份蓝')){
      release=()=>res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'我是蓝'}}]}));
    }else{
      assert.match(body.messages[0].content,/只回答新身份橙/);
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'我是橙'}}]}));
    }
  },{disableAutomaticSchedules:true});
  const action=async(type,payload)=>{
    const result=await f.request('/api/action',{type,payload});
    assert.equal(result.status,200);
    return result.body.state;
  };
  const add=async(name,prompt)=>(await action('rolePersona.save',{name,prompt})).rolePersonas.find(p=>p.name===name).id;
  const blue=await add('蓝','只回答旧身份蓝'),orange=await add('橙','只回答新身份橙');
  const bind=(id,expectedPersonaId)=>action('rolePersona.bind',{id,changes:[{roleId:f.roleId,selected:true,expectedPersonaId}]});
  await bind(blue,'');
  const sent=await f.request('/api/chat',{roleId:f.roleId,text:'现在是谁？',requestId:randomUUID()});
  await until(()=>release,'蓝的请求已开始');
  await bind(orange,blue);
  release();
  const id=sent.body.messageId;
  assert.match((await f.read()).messages.find(m=>m.id===id).error,/人设已更新/);
  assert.equal((await f.request('/api/chat/retry',{messageId:id})).status,200);
  await until(async()=>(await f.read()).messages.some(m=>m.content==='我是橙'),'新身份回复');
  assert.ok(!(await f.read()).messages.some(m=>m.content==='我是蓝'));
});

test('聊天HTTP按需选择引用和撤回，下一轮舍弃候选；只查询后续答为空提示手动重试',async t=>{
  const ask='明天下午三点面试',quoted='我记住你的时间了。';
  let phase='first',chosen=null;
  function tool(name,args,suffix){
    return {role:'assistant',content:null,tool_calls:[{id:phase+'-'+suffix,type:'function',function:{name,arguments:JSON.stringify(args)}}]};
  }
  const f=await fixture(t,(body,res)=>{
    const last=body.messages.at(-1);
    const say=content=>({role:'assistant',content});
    let message;
    if(phase==='first')message=say('好。');
    else if(last.tool_call_id===phase+'-pick'){
      if(phase==='lookup')message=say('');
      else{
        chosen=JSON.parse(last.content).messages?.[0];
        message=chosen
          ?phase==='quote'?tool('reply_quote',{messageId:chosen.messageId,text:'[消息ID：'+chosen.messageId+'] '+quoted},'act'):tool('recall_message',{messageId:chosen.messageId},'act')
          :say('没有匹配的消息。');
      }
    }else if(last.tool_call_id===phase+'-act')message=say(phase==='quote'?'':'已经撤回。');
    else message=tool('select_message_targets',phase==='recall'?{action:'recall_message',query:quoted}:{action:'reply_quote',query:ask},'pick');
    res.end(JSON.stringify({choices:[{message}]}));
  });
  async function send(nextPhase,text){
    phase=nextPhase;
    const start=f.requests.length;
    const sent=await f.request('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});
    assert.equal(sent.status,200);
    await until(()=>{
      const state=FixtureState.readState(f.app.db);
      const run=Object.values(state.engine.data.execution.runs).find(r=>r.targetId===sent.body.messageId);
      if(nextPhase==='lookup')return run?.status==='failed'||run?.status==='completed';
      if(run?.status==='failed')throw Error(run.error);
      return run?.status==='completed';
    },text);
    return {id:sent.body.messageId,state:await f.read(),calls:f.requests.slice(start).map(r=>r.body)};
  }
  // This upstream only simulates chat. Keep the appointment example out of the schedule worker.
  assert.equal((await f.request('/api/engine/modules',{id:'schedule',values:{chatChangeEnabled:false}})).status,200);
  const first=await send('first',ask);
  const quotedTurn=await send('quote','请引用我刚才说的面试时间。');
  const ordinary=quotedTurn.calls[0].messages.filter(m=>['user','assistant'].includes(m.role)).map(m=>m.content);
  assert.ok(ordinary.includes(ask));
  assert.ok(ordinary.includes('好。'));
  assert.ok(ordinary.every(content=>typeof content==='string'&&!content.includes(first.id)));
  assert.equal(chosen.messageId,first.id);
  const quote=quotedTurn.state.messages.find(m=>m.meta?.quote?.messageId===first.id);
  assert.ok(quote);assert.equal(quote.content,quoted);assert.equal(quote.meta.quote.content,ask);

  const recall=await send('recall','撤回你刚才那条引用回复。');
  assert.ok(!recall.calls[0].messages.some(m=>m.tool_call_id==='quote-pick'||m.tool_calls?.some(c=>c.function.name==='select_message_targets')));
  assert.equal(chosen.messageId,quote.id);
  assert.equal(recall.state.messages.find(m=>m.id===quote.id).meta.kind,'recalled');
  assert.equal(recall.state.messages.find(m=>m.id===first.id).content,ask);
  assert.equal(recall.state.messages.at(-1).content,'已经撤回。');

  const lookup=await send('lookup','之前那句话你找到了吗？');
  assert.ok(!lookup.calls[0].messages.some(m=>m.tool_call_id==='recall-pick'||m.tool_calls?.some(c=>c.function.name==='select_message_targets')));
  assert.equal(lookup.calls.length,2);
  assert.equal(lookup.calls.filter(body=>body.messages.at(-1).tool_call_id==='lookup-pick').length,1);
  const failed=lookup.state.messages.at(-1);
  assert.equal(failed.id,lookup.id);
  assert.equal(failed.status,'error');
  assert.match(failed.error,/手动重试/);
});

test('真实聊天遇到两条同名短句，模型拿到两个候选后只引用选中的一条',async t=>{
  let step=0,receipt,unexpected='';
  const tool=(id,args)=>({role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name:'reply_quote',arguments:JSON.stringify(args)}}]});
  const f=await fixture(t,(body,res)=>{
    step++;
    let message;
    if(step===1)message=tool('ambiguous',{targetSnippet:'下雨',text:'候选阶段不会发这句。'});
    else if(step===2){
      const last=body.messages.at(-1);
      try{receipt=JSON.parse(last.content);}catch{unexpected=last.content;}
      const chosen=receipt?.candidates?.find(m=>m.preview==='下雨去书店');
      message=chosen?tool('resolved',{messageId:chosen.messageId,text:'那就书店见。'}):{role:'assistant',content:'没有拿到候选。'};
    }else message={role:'assistant',content:''};
    res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  assert.equal((await f.request('/api/engine/modules',{id:'actions',values:{maxSteps:1}})).status,200);
  const stored=FixtureState.readState(f.app.db),role=stored.roles.find(r=>r.id===f.roleId),S=require('../lib/state.cjs');
  for(const text of ['下雨去书店','下雨去学校'])S.message(stored,role,'user',text);
  FixtureState.writeState(f.app.db,stored);
  const sent=await f.request('/api/chat',{roleId:f.roleId,text:'引用之前关于书店的约定',requestId:randomUUID()});
  await until(()=>Object.values(FixtureState.readState(f.app.db).engine.data.execution.runs).some(r=>r.targetId===sent.body.messageId&&['failed','completed'].includes(r.status)),'候选纠偏');
  assert.equal(unexpected,'');assert.deepEqual(receipt?.candidates?.map(x=>x.preview),['下雨去学校','下雨去书店']);
  const messages=(await f.read()).messages;
  assert.equal(messages.filter(m=>m.content==='候选阶段不会发这句。').length,0);
  const quote=messages.filter(m=>m.content==='那就书店见。');assert.equal(quote.length,1);assert.equal(quote[0].meta.quote.content,'下雨去书店');
  const schemas=f.requests.map(row=>JSON.stringify(row.body.tools));assert.equal(new Set(schemas).size,1);
});

test('聊天HTTP重启后重试旧分段只续发未送达正文，原来的消息关联保留',async t=>{
  const f=await fixture(t),S=require('../lib/state.cjs'),E=require('../lib/engine/execution.cjs');
  const isolated=FixtureState.readState(f.app.db);
  const friend=S.role(isolated,f.roleId);
  const user=S.message(isolated,friend,'user','继续刚才的话。','text',{status:'pending'});
  const first=S.message(isolated,friend,'assistant','我在。');
  const run=E.start(isolated,{id:'previous-build',roleId:f.roleId});
  Object.assign(run,{targetId:user.id,memoryRead:null,answer:'我在。\n'+user.id+' 慢慢说。',segments:['我在。',user.id+' 慢慢说。'],delivered:1});
  FixtureState.writeState(f.app.db,isolated);
  await f.restart();
  assert.equal((await f.read()).messages.find(m=>m.id===user.id).status,'error');
  const response=await f.request('/api/chat/retry',{messageId:user.id});
  assert.equal(response.status,200);
  const state=await until(async()=>{
    const state=await f.read();
    return state.messages.some(m=>m.roleId===f.roleId&&m.content.includes('慢慢说。'))&&state;
  },'恢复未送达的第二句');
  assert.deepEqual(state.messages.filter(m=>m.sender==='assistant'&&m.roleId===f.roleId&&m.status==='sent').map(m=>m.content),['我在。','慢慢说。']);
  assert.equal(state.messages.find(m=>m.id===first.id).content,'我在。');
  assert.equal(state.messages.find(m=>m.id===user.id).status,'sent');
  const saved=(await f.request('/api/backup')).body.state.messages;
  assert.equal(saved.find(m=>m.id===state.messages.at(-1).id).content,'慢慢说。');
  assert.equal(f.requests.length,0);
});

test('朋友圈 HTTP 使用双方引用原图，未引用时不提供旧图，重启保持发布结果',async t=>{
  const S=require('../lib/state.cjs'),Media=require('../lib/media-store.cjs');
  const offered=[];
  const f=await fixture(t,(body,res)=>{
    const schema=body.tools?.find(t=>t.function.name==='post_moment')?.function.parameters;
    const choice=schema?.properties.albumPhoto;
    const followUp=body.messages.at(-1).role==='tool';
    if(schema&&!followUp)offered.push(choice?.enum.length||0);
    const message=choice&&!followUp
      ?{role:'assistant',content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name:'post_moment',
        arguments:JSON.stringify({text:offered.length===1?'夕阳落下来了。':'夜色好看。',albumPhoto:choice.enum[0]})}}]}
      :{role:'assistant',content:followUp?'发好了。':'想用哪一张呀？'};
    res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  const state=FixtureState.readState(f.app.db),role=S.role(state,f.roleId);
  state.settings.modules.selfie={...state.settings.modules.selfie,enabled:true,autoMomentsPhoto:true};
  role.momentsAutoEnabled=false;
  const urls=['iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWP4z8AAAAMBAQCc479ZAAAAAElFTkSuQmCC',
    'iVBORw0KGgoAAAANSUhEUgAAAA0AAAAJCAIAAABmGDE9AAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFUlEQVQYlWP40pRCDGIYVfeFknABAJ4I2KPt3eXoAAAAAElFTkSuQmCC']
    .map(v=>Media.saveImage(f.dataDir,'data:image/png;base64,'+v));
  const ids=urls.map((url,i)=>S.message(state,role,i?'assistant':'user',url,'image',{status:'sent'}).id);
  const count=state.moments.length;
  FixtureState.writeState(f.app.db,state);
  for(const [index,text] of ['你就用这张图发个朋友圈吧','把这张照片发到朋友圈，配文你自己写。','发个朋友圈吧'].entries()){
    const result=await f.request('/api/chat',{roleId:role.id,requestId:randomUUID(),text,quoteId:ids[index]});
    assert.equal(result.status,200);
    await until(()=>{
      const latest=FixtureState.readState(f.app.db);
      const run=Object.values(latest.engine.data.execution.runs).find(row=>row.targetId===result.body.messageId);
      if(run?.status==='failed')throw Error(run.error);
      return run?.status==='completed';
    },text);
  }
  assert.deepEqual(offered,[1,1,0]);
  assert.ok(f.requests.every(r=>!r.url.includes('/images/')));
  await f.restart();
  const latest=FixtureState.readState(f.app.db);
  assert.deepEqual(latest.moments.slice(count).map(m=>m.image),urls);
  assert.equal(latest.messages.at(-1).content,'想用哪一张呀？');
});

test('image HTTP modes: plain drawing, exact quoted edits and wardrobe portraits reach the right upstream inputs',async t=>{
  const S=require('../lib/state.cjs');
  const {SELFIE_STYLE,LEGACY_SELFIE_STYLE}=require('../lib/engine/photo-core.cjs');
  const zlib=require('node:zlib');
  const crc32=buf=>{let c=0xffffffff;for(let i=0;i<buf.length;i++){c^=buf[i];for(let k=0;k<8;k++)c=(c>>>1)^(0xedb88320&-(c&1));}return (c^0xffffffff)>>>0;};
  const chunk=(type,data)=>{const t=Buffer.from(type),len=Buffer.alloc(4);len.writeUInt32BE(data.length,0);const c=Buffer.alloc(4);c.writeUInt32BE(crc32(Buffer.concat([t,data])),0);return Buffer.concat([len,t,data,c]);};
  const tinyPng=(r,g,b)=>{const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(1,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.from([0,r,g,b]))),chunk('IEND',Buffer.alloc(0))]).toString('base64');};
  const [quoteImage,latestImage,faceImage,outfitImage]=[tinyPng(240,60,60),tinyPng(60,200,80),tinyPng(60,120,240),tinyPng(240,200,50)];
  const png=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png')).toString('base64');
  let tool,toolReply;
  const f=await fixture(t,(body,res,requests)=>{
    if(requests.at(-1).url.includes('/images/')){res.end(JSON.stringify({data:[{b64_json:png}]}));return;}
    if(body.messages.at(-1).role==='tool')toolReply=JSON.parse(body.messages.at(-1).content);
    const message=body.messages.at(-1).role==='tool'
      ?{role:'assistant',content:toolReply.error?'请引用一下那张原图。':'给你。'}
      :{role:'assistant',content:null,tool_calls:tool.variants.map(args=>({id:randomUUID(),type:'function',function:{name:tool.name,arguments:JSON.stringify(args)}}))};
    res.end(JSON.stringify({choices:[{message}]}));
  });
  const ai=(await f.read()).settings.ai;
  ai.models.push({id:'test-image',sourceId:dedicatedSource(ai,'image',f.source),model:'isolated-image',kind:'image',capabilities:[],extraBody:{image:'预设图片',reference_images:['预设参考图'],mask:'预设蒙版',quality:'standard'}});
  ai.assign.image='test-image';
  assert.equal((await f.request('/api/engine/models',{ai})).status,200);
  const state=FixtureState.readState(f.app.db),role=S.role(state,f.roleId);
  const identityImages=[faceImage,quoteImage,latestImage];
  role.faceReferences=identityImages;
  const bodyImages=[tinyPng(5,10,25),tinyPng(20,30,50),tinyPng(220,70,35)];
  role.bodyReferences=bodyImages;
  state.settings.timezone='UTC';
  state.settings.modules.schedule={...state.settings.modules.schedule,enabled:true,autoGenerate:false};
  state.settings.modules.selfie={...state.settings.modules.selfie,enabled:true,stylePrompt:LEGACY_SELFIE_STYLE};
  state.engine.data.schedule.days={[role.id]:{day:new Date().toISOString().slice(0,10),outfits:{outdoor:{description:'验收灰外套',image:outfitImage}},slots:[{start:'00:00',end:'23:59',restType:'none',activity:'看窗外',scene:'验收窗边',outfitType:'outdoor'}]}};
  const quoted=S.message(state,role,'assistant',quoteImage,'image');
  S.message(state,role,'user',latestImage,'image');
  const unavailable=S.message(state,role,'assistant','/api/media/'+'d'.repeat(64)+'.png','image');
  FixtureState.writeState(f.app.db,state);
  assert.equal((await f.request('/api/engine/config')).body.settings.selfie.stylePrompt,SELFIE_STYLE);

  async function send(text,name,args,media={},duplicates=[]){
    const initial=f.requests.length;
    tool={name,variants:[args,...duplicates.map(extra=>({...args,...extra}))]};toolReply=null;
    const result=await f.request('/api/chat',{roleId:role.id,requestId:randomUUID(),text,...media});
    assert.equal(result.status,200);
    await until(()=>{
      const latest=FixtureState.readState(f.app.db);
      const run=Object.values(latest.engine.data.execution.runs).find(row=>row.targetId===result.body.messageId);
      if(run?.status==='failed')throw new Error(run.error);
      return run?.status==='completed'&&!(run.photoJobs||[]).some(photo=>photo.status==='pending');
    },text);
    return f.requests.slice(initial).filter(request=>request.url.includes('/images/'));
  }
  async function editParts(request){
    assert.equal(request.url,'/v1/images/edits');
    const form=await new Response(request.multipart,{headers:{'Content-Type':request.contentType}}).formData();
    assert.ok(!form.has('image')&&!form.has('reference_images')&&!form.has('mask'));
    assert.equal(form.get('quality'),'standard');
    return {prompt:form.get('prompt'),images:await Promise.all(form.getAll('image[]').map(async file=>'data:'+file.type+';base64,'+Buffer.from(await file.arrayBuffer()).toString('base64')))};
  }
  function assertSnapshotPrompt(prompt){
    assert.ok(prompt.includes(SELFIE_STYLE));
    assert.equal(prompt.split(SELFIE_STYLE).length,2);
    assert.equal(prompt.match(/^参考图[1-3]：角色身份/gm)?.length,3);
    assert.equal(prompt.match(/^参考图[4-6]：角色体态/gm)?.length,3);
    assert.match(prompt,/以脸部轮廓、下巴形状、双眼间距和口鼻位置识别角色/);
    assert.match(prompt,/参考图2、3只补主参考图看不到的脸部角度和遮挡细节/);
    assert.doesNotMatch(prompt,/延续主参考图的画风和质感|画风沿用原图|手机前置随手拍质感|棚拍柔光|磨皮拉满|电影感光效|45\s*[度°]|回眸/);
    const aiDetails=prompt.split('\n').filter(line=>line.startsWith('具体画面（模型补充）')||line.startsWith('本张具体拍摄方案')).join('\n');
    assert.doesNotMatch(aiDetails,/固定机位|固定姿势/);
  }
  const drawText='给我画个排风井，不要人物。';
  function workImages(originals){const Media=require('../lib/media-store.cjs'),Images=require('../lib/engine/model-images.cjs');return originals.map(original=>{const ref=Media.saveImage(f.dataDir,original),prepared=Images.cached(f.dataDir,original)||Images.cached(f.dataDir,ref);assert(prepared,'Each actually used reference has a server model copy');assert.deepEqual(Media.resolveImageBytes(f.dataDir,ref).buffer,Buffer.from(original.split(',')[1],'base64'));return Media.toDataUrl(f.dataDir,prepared.url);});}
  const delivered=()=>FixtureState.readState(f.app.db).messages.filter(m=>m.roleId===role.id&&m.sender==='assistant'&&m.type==='image').length;
  const beforeDraw=delivered();
  const draws=await send(drawText,'send_photo',{description:'通风设施的线稿',mode:'scene'},{quoteId:quoted.id},
    [{sourceMediaId:''},{messageId:''},{aspectRatio:''}]);
  assert.equal(draws.length,1);
  assert.equal(delivered()-beforeDraw,1);
  const [draw]=draws;
  assert.equal(draw.url,'/v1/images/generations');
  assert.match(draw.body.prompt,/通风设施的线稿/);
  assert.ok(!draw.body.prompt.includes(drawText));
  assert.doesNotMatch(draw.body.prompt,/验收窗边|验收灰外套/);
  assert.equal(draw.multipart,undefined);
  assert.ok(!Object.hasOwn(draw.body,'image')&&!Object.hasOwn(draw.body,'reference_images')&&!Object.hasOwn(draw.body,'mask'));
  assert.equal(draw.body.quality,'standard');

  const editText='把这张自拍的背景改蓝，只改背景。';
  const [quotedEdit]=await send(editText,'send_photo',{description:'换蓝色背景',mode:'edit'},{quoteId:quoted.id,image:latestImage});
  const edited=await editParts(quotedEdit);
  assert.deepEqual(edited.images,workImages([quoteImage]));
  assert.match(edited.prompt,/换蓝色背景/);
  assert.ok(!edited.prompt.includes(editText));
  assert.doesNotMatch(edited.prompt,/验收窗边|验收灰外套/);
  const [uploadEdit]=await send('把这张刚发的图改成黑白。','send_photo',{description:'黑白',mode:'edit'},{image:latestImage});
  assert.deepEqual((await editParts(uploadEdit)).images,workImages([latestImage]));
  assert.deepEqual(await send('改一下图片','send_photo',{description:'背景改红',mode:'edit'}),[]);
  assert(Array.isArray(toolReply.candidates));assert(toolReply.candidates.length<=5);
  const missingWaiting='我先找一下那张原图。';
  assert.deepEqual(await send('把这张图换背景','send_photo',{description:'背景改红',mode:'edit',waitText:missingWaiting},{quoteId:unavailable.id}),[]);
  assert.match(toolReply.error,/原文件暂时无法读取.*重新发送或引用/);
  assert.ok(!(await f.read()).messages.some(m=>m.content===missingWaiting));

  const selfieText='拍一张今天的穿搭，别露牙。';
  const [portrait]=await send(selfieText,'send_photo',{description:'在窗边拍，侧面，别露牙',mode:'outfit'});
  const selfie=await editParts(portrait);
  assert.deepEqual(selfie.images,workImages([...identityImages,...bodyImages,outfitImage]));
  assert.ok(!selfie.prompt.includes(selfieText));assert.match(selfie.prompt,/别露牙/);
  assert.match(selfie.prompt,/只参考衣服|仅参考.*服装/);
  assert.match(selfie.prompt,/侧面/);
  assert.doesNotMatch(selfie.prompt,/露齿大笑/);

  const singleText='私聊隔离标记，别用棚拍柔光，别磨皮拉满，不要电影感光效。拍一张你在窗边的自拍，随手拍就好。';
  const [single]=await send(singleText,'send_photo',{mode:'selfie',description:'坐在窗边，眼平，整理袖口'});
  const singleParts=await editParts(single);
  assertSnapshotPrompt(singleParts.prompt);
  assert.doesNotMatch(singleParts.prompt,/私聊隔离标记/);assert.ok(!singleParts.prompt.includes(singleText));
  assert.match(singleParts.prompt,/眼平/);
  assert.match(singleParts.prompt,/整理袖口/);
  assert.deepEqual(singleParts.images,workImages([...identityImages,...bodyImages,outfitImage]));

  const groupText='就现在随手拍两张自拍。';
  const checkGroup=async args=>{
    const sent=await send(groupText,'send_photo',{mode:'selfie',count:2,...args});
    assert.equal(sent.length,2);
    const group=await Promise.all(sent.map(editParts));
    for(const {prompt} of group){
      assertSnapshotPrompt(prompt);
      assert.ok(!prompt.includes(groupText));
      assert.match(prompt,/同一套衣服和同一个场景/);
    }
    assert.deepEqual(group[0].images,workImages([...identityImages,...bodyImages,outfitImage]));
    assert.deepEqual(group[1].images,workImages([...identityImages,...bodyImages,outfitImage,'data:image/png;base64,'+png]));
    return group;
  };
  await checkGroup({description:'坐在窗边随手拍'});
  const planned=await checkGroup({description:'坐在窗边，合上书，看向窗外'});
  for(const shot of planned)assert.match(shot.prompt,/合上书.*看向窗外/);

  const scenery=await send('给我两张你窗外现在的风景。','send_photo',{description:'拍给我看，窗外实景',mode:'scene',count:2});
  assert.deepEqual(scenery.map(request=>request.url),['/v1/images/generations','/v1/images/generations']);
  assert.ok(scenery.every(request=>request.body.prompt.includes('验收窗边')));
  const [vertical]=await send('拍一张 9:16 的窗外风景，不要人物。','send_photo',{description:'窗外实景',mode:'scene',aspectRatio:'9:16'});
  assert.equal(vertical.body.size,'1152x2048');
});

test('旧自主活动接口停用，日程、主动信息、自动发圈和提醒仍在功能配置中',async t=>{
  const f=await fixture(t);
  const before=JSON.stringify(FixtureState.readState(f.app.db));
  for(const path of ['autonomy','autonomy/preview','autonomy/policy']){
    assert.equal((await f.request('/api/engine/'+path,{roleId:f.roleId,routine:'午后休息',enabled:true})).status,404);
  }
  const config=await f.request('/api/engine/config');
  assert.equal(config.status,200);
  const modules=config.body.modules.map(m=>m.id);
  assert.ok(!modules.includes('autonomy'));
  assert.ok(!Object.hasOwn(config.body,'autonomy'));
  for(const moduleId of ['schedule','outreach','life-moments','scheduler'])assert.ok(modules.includes(moduleId));
  assert.equal(f.requests.length,0);
  assert.equal(JSON.stringify(FixtureState.readState(f.app.db)),before);
});

test('engine API: unsaved model discovery does not persist credentials; config/backup redact keys and modules validate',async t=>{
  const f=await fixture(t),before=JSON.stringify(FixtureState.readState(f.app.db));
  const listed=await f.request('/api/engine/models/list',{baseUrl:f.source,key:'TEMP_LOOKUP_ONLY'});assert.equal(listed.status,200);assert.equal(listed.body.models[0].id,'isolated-chat');
  assert.equal(JSON.stringify(FixtureState.readState(f.app.db)),before);
  for(const route of ['/api/engine/config','/api/state','/api/backup']){const response=await f.request(route);assert.equal(response.status,200);assert.ok(!JSON.stringify(response.body).includes(KEY));}
  assert.equal((await f.request('/api/engine/modules',{id:'waiting',values:{idleSeconds:31,maxWaitSeconds:2}})).status,400);
  assert.equal(JSON.stringify(FixtureState.readState(f.app.db)),before);
  const config=(await f.request('/api/engine/config')).body;assert.equal(config.timezone,require('../lib/engine/time.cjs').DEFAULT_ZONE);assert.equal(config.settings.waiting.idleSeconds,0.05);assert.ok(config.catalog['gpt-4o']);
  assert.equal((await f.request('/api/engine/timezone',{timezone:'Asia/Shanghai'})).status,200);
  assert.equal((await f.request('/api/engine/config')).body.timezone,'Asia/Shanghai');
});

test('engine HTTP: send returns before generation, burst combines, usage and backup survive restart',async t=>{
  const f=await fixture(t);const before=f.requests.length;
  assert.equal((await f.request('/api/engine/modules',{id:'waiting',values:{idleSeconds:1,maxWaitSeconds:6}})).status,200);
  const ids=[];
  for(const text of ['一','二','三']){
    const r=await f.request('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});assert.equal(r.status,200);assert.equal(r.body.accepted,true);ids.push(r.body.messageId);assert.equal(r.body.state.messages.find(m=>m.id===r.body.messageId).status,'pending');
  }
  const sent=await until(async()=>{const s=await f.read();return ids.every(id=>s.messages.find(m=>m.id===id).status==='sent')&&s.messages.some(m=>m.content==='第二句！')&&s;},'三条合并回复');
  assert.equal(f.requests.length-before,1);assert.equal(sent.messages.filter(m=>m.sender==='assistant'&&m.status==='sent').length,2);
  const payload=JSON.stringify(f.requests.at(-1).body);for(const text of ['一','二','三'])assert.ok(payload.includes(text));
  const projected=f.requests.at(-1).body.messages,latest=projected.at(-1);assert.equal(latest.role,'user');assert.match(latest.content,/^<turn_context>[\s\S]*<\/turn_context>\n一\n二\n三$/);assert.equal(projected.filter(message=>message.role==='system').length,1);
  assert.doesNotMatch(JSON.stringify(projected),/system_reminder|【回复要求】/);assert.doesNotMatch(projected[0].content,/当前时间：|<turn_context>/);
  assert.doesNotMatch(JSON.stringify(sent.messages),/turn_context|system_reminder|【回复要求】/);
  assert.doesNotMatch(JSON.stringify((await f.request('/api/backup')).body.state.messages),/turn_context|system_reminder|【回复要求】/);
  const usage=(await f.request('/api/engine/config')).body.usage;assert.equal(usage.length,1);assert.equal(usage[0].count,1);assert.equal(usage[0].inputTokens,10);
  await f.restart();assert.equal((await f.read()).messages.filter(m=>ids.includes(m.id)).length,3);assert.deepEqual((await f.request('/api/engine/config')).body.usage,usage);
});

test('engine HTTP: moments generation isolates private chats and removes voice tags without chat reminders',async t=>{
  const f=await fixture(t,(body,res)=>res.end(JSON.stringify({choices:[{message:{role:'assistant',content:body.messages[0].content.includes('公开的生活动态')?'[轻笑]【语音】花开了。[耳语]阳光正好。':'收到了，我们晚点聊。'}}]})),{disableAutomaticSchedules:true});
  const sent=await f.request('/api/chat',{roleId:f.roleId,text:'PRIVATE_CHAT_TOPIC',requestId:randomUUID()});
  assert.equal(sent.status,200);
  await until(async()=>(await f.read()).messages.find(m=>m.id===sent.body.messageId)?.status==='sent','私聊结束');
  assert.equal((await f.request('/api/engine/memory',{roleId:f.roleId,action:'add',content:'PRIVATE_CHAT_TOPIC PRIVATE_MEMORY_DETAIL'})).status,200);
  assert.equal((await f.request('/api/engine/memory',{roleId:f.roleId,action:'saveProfile',profile:{basic:{姓名:'PRIVATE_PROFILE_DETAIL'}}})).status,200);
  const before=(await f.read()).moments.length,requestCount=f.requests.length;
  assert.equal((await f.request('/api/moments/generate',{roleId:f.roleId})).status,200);
  const state=await until(async()=>{const state=await f.read();return state.moments.length>before&&state;},'朋友圈指令生成');
  const requests=f.requests.slice(requestCount).filter(request=>request.body.messages);
  assert.equal(requests.length,1);
  const messages=requests[0].body.messages;
  assert.equal(messages.length,2);assert.equal(messages[0].role,'system');
  assert.match(messages[0].content,/公开的生活动态/);assert.match(messages[0].content,/当前时间：/);
  assert.equal(messages[1].role,'user');assert.match(messages[1].content,/^沿用角色原文的身份、世界观和说话方式，写一条公开朋友圈动态/);
  assert.doesNotMatch(JSON.stringify(messages),/PRIVATE_|system_reminder|【回复要求】|【前情衔接】|用户画像/);
  assert.equal(state.moments.at(-1).content,'花开了。阳光正好。');
});

test('engine HTTP: manual post verifies actual private text without adding it to the public prompt',async t=>{
  const secret='橙色纽扣已经收进木头匣子里了';
  let answer='嗯，知道了。';
  const f=await fixture(t,(_body,res)=>res.end(JSON.stringify({choices:[{message:{role:'assistant',content:answer}}]})),{disableAutomaticSchedules:true});
  const sent=await f.request('/api/chat',{roleId:f.roleId,text:secret,requestId:randomUUID()});
  assert.equal(sent.status,200);
  await until(async()=>(await f.read()).messages.find(m=>m.id===sent.body.messageId)?.status==='sent','私聊结束');
  const before=(await f.read()).moments.length,count=f.requests.length;
  answer=secret;
  assert.equal((await f.request('/api/moments/generate',{roleId:f.roleId})).status,200);
  await until(()=>FixtureState.readState(f.app.db).settings.backgroundStatus?.lastError?.includes('私聊原话'),'发圈原文校验');
  assert.equal((await f.read()).moments.length,before);
  assert.ok(f.requests.length>count);
  assert.equal(JSON.stringify(f.requests.slice(count)).includes(secret),false);
});

test('engine events: login required, revisions and typing delivered, logout closes the stream',async t=>{
  const f=await fixture(t);
  assert.equal((await f.request('/api/events',undefined,{anonymous:true})).status,401);
  const controller=new AbortController(),response=await fetch(f.base+'/api/events',{headers:{Cookie:f.cookie},signal:controller.signal});
  assert.equal(response.headers.get('content-type'),'text/event-stream; charset=utf-8');
  const reader=response.body.getReader();let events='';
  const consume=(async()=>{for(;;){const {value,done}=await reader.read();if(done)break;events+=new TextDecoder().decode(value);}})();
  const r=await f.request('/api/chat',{roleId:f.roleId,text:'实时送达',requestId:randomUUID()});assert.equal(r.status,200);
  await until(()=>events.includes('"typing":true')&&events.includes('"typing":false'),'typing与revision');
  assert.ok(events.includes('event: revision'));assert.ok(events.includes('event: typing'));
  assert.equal((await f.request('/api/logout',{})).status,200);await consume;assert.equal((await f.request('/api/state')).status,401);
});

test('engine tools HTTP: received redpacket, pat and final reply persist without exposing intermediate calls',async t=>{
  const f=await fixture(t,(body,res)=>{
    const message=body.messages.some(m=>m.role==='tool')?{role:'assistant',content:'已经收到了，谢谢你！'}:{role:'assistant',content:null,tool_calls:[{id:'pay',type:'function',function:{name:'handle_payment',arguments:JSON.stringify({id:transactionId,action:'receive'})}},{id:'pat',type:'function',function:{name:'pat_user',arguments:'{}'}}]};
    res.end(JSON.stringify({choices:[{message}]}));
  });
  let transactionId;
  const sent=await f.request('/api/action',{type:'wallet.transfer',payload:{roleId:f.roleId,type:'redpacket',amountCents:100,note:'给你的',requestId:randomUUID()}});
  assert.equal(sent.status,200);transactionId=sent.body.state.wallet.transactions.at(-1).id;assert.equal(sent.body.state.wallet.transactions.at(-1).status,'pending');
  await f.request('/api/chat',{roleId:f.roleId,text:'收一下红包',requestId:randomUUID()});
  const state=await until(async()=>{const s=await f.read();return s.messages.some(m=>m.content==='已经收到了，谢谢你！')&&s;},'收红包工具');
  assert.equal(state.wallet.transactions.at(-1).status,'received');assert.equal(state.wallet.roleBalances[f.roleId],100100);assert.ok(state.messages.some(m=>m.meta?.kind==='pat'&&m.meta.author===f.roleId));assert.ok(!state.messages.some(m=>m.type==='tool'));
});

test('engine tools HTTP: permission gates reach provider, yuan payment executes, disabled and unsupported tools stay absent',async t=>{
  let phase='enabled';
  const f=await fixture(t,(body,res)=>{
    const message=phase==='enabled'&&!body.messages.some(m=>m.role==='tool')
      ?{role:'assistant',content:null,tool_calls:[{id:'yuan-payment',type:'function',function:{name:'send_redpacket',arguments:JSON.stringify({amountYuan:8.88,note:'八块八毛八'})}},{id:'permission-pat',type:'function',function:{name:'pat_user',arguments:'{}'}}]}
      :{role:'assistant',content:phase==='enabled'?'权限开启完成。':phase==='disabled'?'权限关闭完成。':'无工具能力完成。'};
    res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  // Only this fixture's temporary database is prepared; no production state or external providers.
  const edit=fn=>{const state=FixtureState.readState(f.app.db);fn(state);FixtureState.writeState(f.app.db,state);};
  edit(state=>{
    const role=state.roles.find(r=>r.id===f.roleId);role.permissions.onlyChat=false;role.voiceMode='only_tool';
    role.stickers=[{id:'isolated-sticker',name:'隔离表情',image:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0ZkAAAAASUVORK5CYII='}];
    const stickers=require('../lib/engine/stickers.cjs');
    stickers.ensure(state)[stickers.key(role.stickers[0].image)].status='ready';
    const template=state.settings.ai.models.find(m=>m.id==='main');
    state.settings.ai.models.push({...template,id:'isolated-tts',sourceId:dedicatedSource(state.settings.ai,'tts',f.source),kind:'tts',capabilities:[]},{...template,id:'isolated-image',sourceId:dedicatedSource(state.settings.ai,'image',f.source),kind:'image',capabilities:[]});
    state.settings.ai.assign.tts='isolated-tts';state.settings.ai.assign.image='isolated-image';
    state.settings.modules.voice={...state.settings.modules.voice,enabled:true};state.settings.modules.selfie={...state.settings.modules.selfie,enabled:true};
  });
  const gates=['allowImages','allowStickers','allowQuote','allowRecall','allowPat','allowMoments','allowProfile','allowPayments','allowReminders'];
  const expected=['send_voice','send_photo','reply_quote','recall_message','pat_user','select_message_targets','send_redpacket','send_transfer','handle_payment','post_moment','like_moment','comment_moment','update_own_profile','future_task'];
  const names=body=>(body.tools||[]).map(tool=>tool.function.name);
  const send=async(text,answer)=>{const result=await f.request('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});assert.equal(result.status,200);return until(async()=>{const state=await f.read();return state.messages.some(m=>m.sender==='assistant'&&m.content===answer)&&state;},answer);};
  assert.equal((await f.request('/api/engine/modules',{id:'actions',values:Object.fromEntries(gates.map(key=>[key,true]))})).status,200);
  const initial=f.requests.length;
  // Include an unrelated background request so the tool checks cannot depend on job timing.
  f.requests.push({url:'/v1/chat/completions',body:{messages:[{role:'user',content:'生成今天的日程'}]}});
  const state=await send('请给我8.88元红包并拍一拍','权限开启完成。');
  const enabled=f.requests.slice(initial).filter(({body})=>names(body).includes('send_redpacket'));
  assert.equal(enabled.length,2);assert.equal(JSON.stringify(enabled[0].body.tools),JSON.stringify(enabled[1].body.tools));
  for(const name of expected)assert.ok(names(enabled[0].body).includes(name),name);
  for(const retired of ['send_sticker','wallet_action','life_action','memory_action'])assert.ok(!names(enabled[0].body).includes(retired),retired);
  const payment=state.wallet.transactions.find(row=>row.note==='八块八毛八');assert.ok(payment,JSON.stringify(enabled[1].body.messages.filter(m=>m.role==='tool')));assert.equal(payment.amountCents,888);assert.equal(payment.direction,'in');
  const bubble=state.messages.find(m=>m.meta?.transactionId===payment.id);assert.equal(bubble.sender,'assistant');assert.equal(bubble.meta.amountCents,888);
  assert.ok(state.messages.some(m=>m.meta?.kind==='pat'&&m.meta.author===f.roleId));
  const paymentReply=enabled[1].body.messages.find(m=>m.role==='tool'&&m.tool_call_id==='yuan-payment');assert.ok(paymentReply);assert.equal(JSON.parse(paymentReply.content).amountYuan,8.88);
  phase='disabled';assert.equal((await f.request('/api/engine/modules',{id:'actions',values:Object.fromEntries(gates.map(key=>[key,false]))})).status,200);
  assert.equal((await f.request('/api/engine/modules',{id:'voice',values:{enabled:false}})).status,200);
  const disabledStart=f.requests.length;await send('只用文字回应','权限关闭完成。');for(const name of expected)assert.ok(!names(f.requests[disabledStart].body).includes(name),name);
  assert.ok(names(f.requests[disabledStart].body).every(name=>['query_life_schedule','memorize_memory','recall_memory','forget_memory'].includes(name)));
  phase='unsupported';assert.equal((await f.request('/api/engine/modules',{id:'actions',values:Object.fromEntries(gates.map(key=>[key,true]))})).status,200);
  edit(s=>{s.settings.ai.models.find(m=>m.id==='main').capabilities=['text'];});
  const unsupportedStart=f.requests.length;await send('没有工具能力也请回应','无工具能力完成。');assert.equal(f.requests[unsupportedStart].body.tools,undefined);
});

test('voice tool keeps distinct companion text before speech, honors tag model capabilities and delivers the full cleaned line before a single text-only failure response',async t=>{
  const say='今天下午三点（北京时间）再聊。';
  const middle='听我说。我今天想早点睡。';
  const long='这段约定要完整发出去。'.repeat(90)+'\n最后一句也保留。';
  const queuedVoiceCases=['offSame','offOnly','offDifferent'];
  let mode='text',releaseReply;
  const f=await fixture(t,(body,res,requests)=>{
    if(requests.at(-1).url.includes('/text-to-speech/')){
      if(mode==='failure'){res.statusCode=422;res.end('{}');return;}
      res.setHeader('Content-Type','audio/mpeg');
      const sendAudio=()=>res.end(fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/tone.mp3')));
      if(mode==='offDuringTts')releaseReply=sendAudio;else sendAudio();
      return;
    }
    if(body.messages?.at(-1)?.content?.startsWith?.('[发送结果]')){
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'没能发出语音，只能打字给你了。'}}]}));return;
    }
    const spoken=mode==='short'?say:mode==='long'?long:mode==='middle'?middle:mode==='singleWithText'?'周六我在书店等你。':mode==='offDuringTts'?'合成时关闭语音也能收到这句。':'我想念你（今天尤其想）。';
    const authored=mode==='middle'?'听我说。[耳语]我今天想早点睡。[轻笑]':'[轻笑][停顿][耳语]'+spoken;
    const tool=body.tools?.some(t=>t.function.name==='send_voice');
    const afterTool=body.messages.at(-1).role==='tool';
    const message=mode!=='text'&&tool&&!afterTool
      ?{role:'assistant',content:mode==='singleWithText'?'周日我在车站等你。':null,tool_calls:[{id:'voice',type:'function',function:{name:'send_voice',arguments:JSON.stringify({text:authored})}}]}
      :{role:'assistant',content:mode==='text'?'普通的文字回复。':spoken};
    // A second, read-only tool keeps these queued-voice tests in a live turn.
    if(message.tool_calls&&queuedVoiceCases.includes(mode)){
      message.tool_calls.push({id:'lookup',type:'function',function:{name:'select_message_targets',arguments:JSON.stringify({action:'reply_quote'})}});
    }
    if(afterTool&&queuedVoiceCases.includes(mode)){
      if(mode==='offOnly')message.content='';
      if(mode==='offDifferent')message.content='我明天再问你。';
      releaseReply=()=>res.end(JSON.stringify({choices:[{message}]}));
    }else res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  assert.equal((await f.request('/api/engine/modules',{id:'memory',values:{autoExtract:false}})).status,200);
  const panel=async()=>(await f.request('/api/engine/life?roleId='+f.roleId)).body;
  const available={modelReady:true,enabled:true,friendEnabled:true};
  assert.deepEqual((await panel()).voiceAvailability,{...available,modelReady:false,enabled:false});
  const setGlobal=enabled=>f.request('/api/engine/modules',{id:'voice',values:{enabled}});
  assert.equal((await setGlobal(true)).status,400);
  const config=(await f.request('/api/engine/config')).body;
  assert.deepEqual(config.modules.find(m=>m.id==='voice').settings.map(s=>s.key),['enabled']);
  assert.ok(!config.modules.find(m=>m.id==='actions').settings.some(s=>s.key==='allowVoice'));
  const ai=(await f.read()).settings.ai;
  ai.sources.push({id:'voice-provider',name:'隔离语音',baseUrl:f.source,key:KEY,template:'breezeblue'});
  ai.models.push({...ai.models[0],id:'voice-model',sourceId:'voice-provider',kind:'tts',model:'breeze-tts-2',capabilities:[],voice:'default-voice'});
  ai.models.push({...ai.models.at(-1),id:'voice-alternative',model:'isolated-speech-alternative'});
  ai.assign.tts='voice-model';
  assert.equal((await f.request('/api/engine/models',{ai})).status,200);
  assert.equal((await f.request('/api/action',{type:'role.save',payload:{id:f.roleId,voiceId:'friend-voice',voiceMode:'on'}})).status,200);
  assert.deepEqual((await panel()).voiceAvailability,available);
  const saveVoice=(tts,enabled)=>f.request('/api/engine/modules',{id:'voice',tts,values:{enabled}});
  assert.equal((await saveVoice('main',false)).status,200);
  assert.equal((await panel()).voiceAvailability.enabled,false);
  assert.equal((await saveVoice('',true)).status,200);
  assert.equal((await f.read()).settings.ai.assign.tts,'voice-model');
  assert.deepEqual((await panel()).voiceAvailability,available);
  assert.equal((await saveVoice('voice-alternative',true)).body.state.settings.ai.assign.tts,'voice-model');
  const assignSpeech=tts=>f.request('/api/engine/models/assign',{assign:{tts}});
  const switched=await assignSpeech('voice-alternative');
  assert.equal(switched.status,200);
  assert.equal(switched.body.state.settings.ai.assign.tts,'voice-alternative');
  assert.equal(switched.body.state.settings.ai.assign.chat,'main');
  assert.equal(switched.body.state.settings.ai.sources.find(source=>source.id==='voice-provider').keySet,true);
  const syntheses=()=>f.requests.filter(r=>r.url.includes('/text-to-speech/'));
  const waitCompleted=targetId=>until(()=>{
    const data=FixtureState.readState(f.app.db);
    return Object.values(data.engine.data.execution.runs).some(run=>run.targetId===targetId&&run.status==='completed');
  },'语音测试回合完成');
  const assertTextFallback=(requestFrom,message,failed=false)=>{
    assert.equal(message.type,'text');
    assert.ok(!message.meta?.audio);
    const calls=f.requests.slice(requestFrom).filter(r=>r.url.endsWith('/chat/completions'));
    assert.equal(calls.length,failed?2:1);
    assert.equal(calls[0].body.messages.at(-1).role,'user');
    if(failed){assert.ok(!calls[1].body.tools);assert.match(calls[1].body.messages.at(-1).content,/语音未能发出/);}
    assert.doesNotMatch(message.content,/轻笑|停顿|耳语/);
  };
  const send=async(phase,expected)=>{
    mode=phase;
    const before=(await f.read()).messages.filter(m=>m.sender==='assistant'&&m.status==='sent').length;
    const sent=await f.request('/api/chat',{roleId:f.roleId,text:'测试 '+phase,requestId:randomUUID()});
    assert.equal(sent.status,200);
    await waitCompleted(sent.body.messageId);
    if(phase==='failure')await until(()=>Object.values(FixtureState.readState(f.app.db).engine.data.execution.runs)
      .some(r=>r.targetId===sent.body.messageId&&r.feedbackFinished),'角色说出语音失败结果');
    const answer=(await f.read()).messages.filter(m=>m.sender==='assistant'&&m.status==='sent').slice(before);
    const contents=Array.isArray(expected)?expected:[expected];
    assert.deepEqual(answer.map(message=>message.content),contents);
    return Array.isArray(expected)?answer:answer[0];
  };
  assert.equal((await send('text','普通的文字回复。')).type,'text');
  assert.equal(syntheses().length,0);
  const voice=await send('short',say);
  assert.equal(voice.type,'voice');
  assert.equal(voice.meta.transcript,say);
  assert.match(syntheses()[0].url,/friend-voice/);
  assert.equal(syntheses()[0].body.model_id,'isolated-speech-alternative');
  assert.equal(syntheses()[0].body.text,say);
  assert.equal((await send('middle',middle)).type,'voice');
  assert.equal(syntheses()[1].body.text,middle);
  assert.equal((await assignSpeech('voice-model')).status,200);
  assert.equal((await send('middle',middle)).type,'voice');
  assert.equal(syntheses()[2].body.model_id,'breeze-tts-2');
  assert.equal(syntheses()[2].body.text,'听我说。[耳语]我今天想早点睡。[轻笑]');
  let requestFrom=f.requests.length;
  assertTextFallback(requestFrom,await send('long',long));
  assert.equal(syntheses().length,3);
  requestFrom=f.requests.length;
  assertTextFallback(requestFrom,(await send('failure',['我想念你（今天尤其想）。','没能发出语音，只能打字给你了。']))[0],true);
  assert.equal(syntheses().length,4);
  requestFrom=f.requests.length;
  const distinct=await send('singleWithText',['周日我在车站等你。','周六我在书店等你。']);
  assert.deepEqual(distinct.map(message=>message.type),['text','voice']);
  const singleVoiceRequests=f.requests.slice(requestFrom).filter(r=>r.body.messages?.[0]?.content?.startsWith('# 角色设定'));
  assert.equal(singleVoiceRequests.length,1);
  assert.equal(singleVoiceRequests[0].body.messages.at(-1).role,'user');
  assert.match(singleVoiceRequests[0].body.messages.at(-1).content,/^<turn_context>[\s\S]*<\/turn_context>\n/);
  assert.ok(!singleVoiceRequests.some(r=>r.body.messages.at(-1).role==='tool'&&r.body.messages.at(-1).tool_call_id==='voice'));
  for(const phase of [...queuedVoiceCases,'offDuringTts']){
    mode=phase;releaseReply=undefined;
    requestFrom=f.requests.length;
    const previous=(await f.read()).messages.length;
    const sent=await f.request('/api/chat',{roleId:f.roleId,text:'在途关闭 '+phase,requestId:randomUUID()});
    assert.equal(sent.status,200);
    await until(()=>releaseReply,'等待关闭语音的时机 '+phase);
    const beforeToggle=(await f.read()).messages.slice(previous).filter(m=>m.sender==='assistant');
    t.diagnostic('关闭语音前 '+phase+': '+JSON.stringify(beforeToggle.map(m=>({id:m.id,type:m.type,hasAudio:Boolean(m.meta?.audio)}))));
    if(phase==='offDuringTts')assert.deepEqual(beforeToggle,[],'synthesis is still blocked before the switch');
    else{assert.deepEqual(beforeToggle.map(m=>m.type),['voice']);assert.ok(beforeToggle[0].meta?.audio,'voice really arrived before the switch');}
    assert.equal((await setGlobal(false)).status,200);
    releaseReply();
    await waitCompleted(sent.body.messageId);
    const received=(await f.read()).messages.slice(previous).filter(m=>m.sender==='assistant');
    const texts=phase==='offDifferent'?['我想念你（今天尤其想）。','我明天再问你。']:phase==='offDuringTts'?['合成时关闭语音也能收到这句。']:['我想念你（今天尤其想）。'];
    assert.deepEqual(received.map(m=>m.content),texts,phase);
    if(phase==='offDuringTts'){
      assert.ok(received.every(m=>m.type==='text'&&!m.meta?.audio));
      assertTextFallback(requestFrom,received[0]);
    }else{
      assert.deepEqual(received.find(m=>m.id===beforeToggle[0].id),beforeToggle[0],'delivered audio is never rewritten after switching off');
      assert.equal(received.filter(m=>m.type==='voice').length,1);
      assert.ok(received.every(m=>m.id===beforeToggle[0].id||m.type==='text'&&!m.meta?.audio));
    }
    assert.equal((await setGlobal(true)).status,200);
  }
  assert.equal((await f.request('/api/action',{type:'role.save',payload:{id:f.roleId,voiceMode:'off'}})).status,200);
  assert.deepEqual((await panel()).voiceAvailability,{...available,friendEnabled:false});
  const before=f.requests.length;
  await send('text','普通的文字回复。');
  assert.ok(!f.requests[before].body.tools.some(t=>t.function.name==='send_voice'));
  await f.restart();
  const oldRole=(await panel()).role;
  assert.equal(oldRole.voiceId,'friend-voice');
  assert.equal(oldRole.voiceMode,'off');

  const db=f.app.db;
  const saved=FixtureState.readState(db);
  saved.settings.modules.voice={enabled:false,defaultMode:'often',stripBrackets:true};
  saved.settings.modules.actions={...saved.settings.modules.actions,allowVoice:false};
  saved.roles.find(r=>r.id===f.roleId).voiceMode='often';
  FixtureState.writeState(db,saved);
  assert.deepEqual((await panel()).voiceAvailability,{...available,enabled:false});
  const S=require('../lib/state.cjs');
  const backup={format:'pipi-phone',version:1,state:S.backupState(saved)};
  assert.equal(S.validateBackup(backup,saved).settings.modules.actions.allowVoice,false);
  assert.equal((await f.request('/api/action',{type:'role.save',payload:{id:f.roleId,voiceMode:'on'}})).status,200);
  assert.deepEqual((await panel()).voiceAvailability,{...available,enabled:false});
  const legacyOff=f.requests.length;
  await send('text','普通的文字回复。');
  assert.ok(!f.requests[legacyOff].body.tools.some(t=>t.function.name==='send_voice'));
  assert.equal((await setGlobal(true)).status,200);
  assert.deepEqual((await panel()).voiceAvailability,available);
  const reopened=f.requests.length;
  await send('text','普通的文字回复。');
  assert.ok(f.requests[reopened].body.tools.some(t=>t.function.name==='send_voice'));
  assert.equal((await setGlobal(false)).status,200);
  await f.restart();
  const disabled=await panel();
  assert.deepEqual(disabled.voiceAvailability,{...available,enabled:false});
  assert.equal(disabled.role.voiceId,'friend-voice');
  assert.equal(disabled.role.voiceMode,'on');
});

test('engine error: upstream failure is reported on the accepted message and retry succeeds',async t=>{
  const timers=require('node:timers/promises'),waits=[];
  t.mock.method(timers,'setTimeout',async(ms,value,options)=>{
    if(ms<1000||ms>=1250)return wait(ms,value,options);
    checkAbort(options?.signal);
    waits.push(ms);
  });
  let fail=true;const f=await fixture(t,(_,res)=>{if(fail){res.statusCode=503;res.end('{}');}else res.end(JSON.stringify({choices:[{message:{role:'assistant',content:'重试成功'}}]}));});
  const r=await f.request('/api/chat',{roleId:f.roleId,text:'失败后重试',requestId:randomUUID()});assert.equal(r.status,200);
  const failed=await until(async()=>{const m=(await f.read()).messages.find(x=>x.id===r.body.messageId);return m.status==='error'&&m;},'错误状态');assert.match(failed.error,/503/);
  assert.equal(waits.length,1);assert.ok(waits[0]>=1000&&waits[0]<1250);
  fail=false;assert.equal((await f.request('/api/chat/retry',{messageId:failed.id})).status,200);
  await until(async()=>(await f.read()).messages.some(m=>m.content==='重试成功'),'重试送达');
});

function addSameServiceFallback(f,{voice=false}={}){
  const state=FixtureState.readState(f.app.db),ai=state.settings.ai,main=ai.models.find(m=>m.id==='main');
  ai.models.push({...main,id:'fallback',model:'second-model'});
  ai.assign.chatFallbacks=['fallback'];
  if(voice){
    ai.models.push({...main,id:'test-tts',sourceId:dedicatedSource(ai,'tts',f.source),model:'speech',kind:'tts',capabilities:[]});
    ai.assign.tts='test-tts';
    state.settings.modules.voice={...state.settings.modules.voice,enabled:true};
    state.roles.find(r=>r.id===f.roleId).voiceMode='emotional';
  }
  FixtureState.writeState(f.app.db,state);
}

test('同服务换模型的 HTTP 续调、SQLite 记录和重启后历史只保留业务签名',async t=>{
  const draft='internal-reasoning-A',signature='internal-signature-A',bio='窗前有一盆水仙';
  const calls=[],toolId='change-profile';
  const f=await fixture(t,(body,res)=>{
    calls.push(body);
    if(calls.length===2){
      // Force a real fallback without retrying or executing the action twice.
      res.statusCode=400;res.end(JSON.stringify({error:{message:'tools are not supported'}}));return;
    }
    const message=calls.length===1?{
      role:'assistant',content:null,reasoning_content:draft,reasoning_details:[{type:'reasoning.text',text:draft,signature}],
      thoughtSignature:signature,tool_calls:[{id:toolId,type:'function',function:{name:'update_own_profile',
        arguments:JSON.stringify({signature:'[analysis]'+draft+'[/analysis]'+bio})},
        extra_content:{google:{thought_signature:signature}},provider_specific_fields:{signature}}]
    }:{role:'assistant',content:calls.length===3?'签名已经修改。':'下一轮来了。'};
    res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  addSameServiceFallback(f);
  assert.equal((await f.request('/api/engine/modules',{id:'actions',values:{allowProfile:true}})).status,200);
  const send=async(text,expected)=>{
    const sent=await f.request('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});
    assert.equal(sent.status,200);
    await until(()=>FixtureState.readState(f.app.db).messages.some(m=>m.sender==='assistant'&&m.content===expected),expected);
    return sent.body.messageId;
  };
  const id=await send('帮我修改一下你的签名','签名已经修改。');
  const step=body=>body.messages.find(m=>m.tool_calls?.some(c=>c.id===toolId));
  const same=step(calls[1]),fallback=step(calls[2]);
  assert.deepEqual(calls.map(b=>b.model),['isolated-chat','isolated-chat','second-model']);
  assert.equal(same.reasoning_content,draft);
  assert.equal(same.reasoning_details[0].signature,signature);
  assert.equal(same.thoughtSignature,signature);
  assert.equal(same.tool_calls[0].extra_content.google.thought_signature,signature);
  assert.equal(same.tool_calls[0].provider_specific_fields.signature,signature);
  assert.ok(calls[2].messages.some(m=>m.role==='tool'&&m.tool_call_id===toolId));
  const stored=FixtureState.readState(f.app.db);
  assert.equal(stored.roles.find(r=>r.id===f.roleId).bio,bio);
  const saved=stored.engine.data.execution.history[id].blocks[0].assistant;
  await f.restart();
  await send('继续聊聊','下一轮来了。');
  assert.equal(calls.length,4);
  for(const message of [same,fallback,saved,step(calls[3])]){
    assert.deepEqual(JSON.parse(message.tool_calls[0].function.arguments),{signature:bio});
  }
  for(const [where,record] of [['SQLite',stored],['重启后 SQLite',FixtureState.readState(f.app.db)],['普通历史',calls[3]],['同服务备用模型请求',calls[2]]]){
    for(const marker of [draft,signature])assert.equal(JSON.stringify(record).includes(marker),false,where+' 泄露 '+marker);
  }
});

test('HTTP 正式聊天单行【思考】全草稿即失败，配置备用模型与情绪语音仍不重试或朗读',async t=>{
  const draft='【思考】这里是不能出现在屏幕上的内部草稿';
  const f=await fixture(t,(_body,res)=>res.end(JSON.stringify({choices:[{message:{role:'assistant',content:draft},finish_reason:'stop'}]})),{disableAutomaticSchedules:true});
  addSameServiceFallback(f,{voice:true});
  const voice=require('../lib/engine/modules/voice.cjs'),state=FixtureState.readState(f.app.db),role=state.roles.find(r=>r.id===f.roleId);
  assert.equal(voice.effectiveMode(state,role),'emotional');
  assert.equal(voice.canSend(state,role),true);
  const sent=await f.request('/api/chat',{roleId:f.roleId,text:'发语音给我说晚安',requestId:randomUUID()});
  assert.equal(sent.status,200);
  const row=()=>FixtureState.readState(f.app.db).messages.find(m=>m.id===sent.body.messageId);
  await until(()=>row().status!=='pending','纯草稿返回后结束等待');
  assert.equal(row().status,'error');
  const chat=f.requests.filter(req=>req.url.endsWith('/chat/completions'));
  assert.deepEqual(chat.map(req=>req.body.model),['isolated-chat']);
  assert.equal(f.requests.filter(req=>req.url.endsWith('/audio/speech')).length,0);
  assert.ok(!JSON.stringify(FixtureState.readState(f.app.db)).includes(draft));
});

for(const [label,fields] of [
  ['analysis',{analysis:'隐私草稿'}],['thinking_blocks',{thinking_blocks:[{type:'thinking',thinking:'隐私草稿'}]}],
  ['reasoning_summary',{reasoning_summary:'隐私草稿'}],
  ['send_voice',{tool_calls:[{id:'emptyvoice',type:'function',function:{name:'send_voice',arguments:JSON.stringify({text:'【思考】隐私草稿'})}}]}]
])test('复审6 正式空正文不重试 '+label,async t=>{
  const f=await fixture(t,(_body,res,requests)=>{
    const message=requests.length===1?{role:'assistant',content:null,...fields}:{role:'assistant',content:'不该发生的续调'};
    res.end(JSON.stringify({choices:[{message,finish_reason:'stop'}]}));
  },{disableAutomaticSchedules:true});
  addSameServiceFallback(f,{voice:true});
  const read=()=>FixtureState.readState(f.app.db),state=read();
  state.roles.find(r=>r.id===f.roleId).voiceMode='only_tool';FixtureState.writeState(f.app.db,state);
  const sent=await f.request('/api/chat',{roleId:f.roleId,text:'发一条语音',requestId:randomUUID()});
  const row=()=>read().messages.find(m=>m.id===sent.body.messageId);
  await until(()=>row()?.status!=='pending','空回复结束');
  const chats=f.requests.filter(r=>r.url.endsWith('/chat/completions'));
  assert.ok(chats[0].body.tools.some(tool=>tool.function.name==='send_voice'));
  assert.deepEqual([chats.map(r=>r.body.model),f.requests.filter(r=>r.url.endsWith('/audio/speech')).length,row().status],[['isolated-chat'],0,'error']);
  assert.equal(JSON.stringify(read()).includes('隐私草稿'),false);
});

for(const mode of ['拒绝多余参数跨服务','拒绝多余参数同服务','普通签名块','流式签名块'])test('复审8-9 HTTP '+mode,async t=>{
  const reject=mode.startsWith('拒绝'),stream=mode==='流式签名块';
  const bio='阳台有两盆水仙',secret='only-for-model-A',signature='private-signed-data';
  const thought={type:'thinking',thinking:secret,signature},calls=[];
  if(stream){
    const providers=require('../lib/providers.cjs'),request=providers.request;
    t.mock.method(providers,'request',(config,url,opts)=>request(config,url,{...opts,chatStream:true}));
  }
  const f=await fixture(t,(body,res)=>{
    calls.push(body);
    if(calls.length===2){res.statusCode=400;res.end(JSON.stringify({error:{message:'tools are not supported'}}));return;}
    const args=reject?{signature:bio,reasoning_content:secret,thoughtSignature:signature}:{signature:bio};
    const message=calls.length===1?{role:'assistant',content:reject?null:[thought,{type:'text',text:'我想换个签名。'}],
      tool_calls:[{id:'change',type:'function',function:{name:'update_own_profile',arguments:JSON.stringify(args)}}]}:
      {role:'assistant',content:calls.length===3?'处理结束。':'继续聊吧。'};
    if(stream&&calls.length===1){
      res.setHeader('Content-Type','text/event-stream');
      res.end('data: '+JSON.stringify({choices:[{delta:message,finish_reason:'tool_calls'}]})+'\n\ndata: [DONE]\n\n');return;
    }
    res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  addSameServiceFallback(f);
  const read=()=>FixtureState.readState(f.app.db);
  if(mode.endsWith('跨服务')){
    const state=read(),ai=state.settings.ai;
    ai.sources.push({...ai.sources.find(s=>s.id==='test'),id:'another',baseUrl:f.source+'/second'});
    ai.models.find(m=>m.id==='fallback').sourceId='another';FixtureState.writeState(f.app.db,state);
  }
  await f.request('/api/engine/modules',{id:'actions',values:{allowProfile:true}});
  const send=async(text,reply)=>{
    const result=await f.request('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});
    await until(()=>read().messages.some(m=>m.sender==='assistant'&&m.content===reply),reply);
    return result.body.messageId;
  };
  const id=await send('换个签名吧','处理结束。'),stored=read();
  await send('然后呢','继续聊吧。');
  assert.equal(calls.length,4);
  assert.equal(stored.roles.find(r=>r.id===f.roleId).bio===bio,!reject);
  const step=body=>body.messages.find(m=>m.tool_calls?.some(c=>c.id==='change'));
  const saved=stored.engine.data.execution.history[id].blocks[0].assistant;
  if(!reject){
    assert.deepEqual(step(calls[1]).content.find?.(part=>part.type==='thinking'),thought);
    assert.ok(JSON.stringify(step(calls[1]).content).includes('我想换个签名。'));
  }
  if(mode.endsWith('跨服务'))assert.ok(f.requests.some(r=>r.url.includes('/second/')));
  for(const record of [saved,step(calls[2]),step(calls[3])])assert.deepEqual(JSON.parse(record.tool_calls[0].function.arguments),{signature:bio});
  for(const value of [stored,read(),calls[2],calls[3]])for(const marker of [secret,signature])assert.ok(!JSON.stringify(value).includes(marker));
});

for(const mode of ['同批','续调','独立发布'])test('复审3 HTTP 角色撤回后不能回流或公开 '+mode,async t=>{
  const secret='我把柠檬糖藏在抽屉最里面了',safe='今天窗外天气很好',requests=[];
  const tool=(name,args)=>({id:name,type:'function',function:{name,arguments:JSON.stringify(args)}});
  const f=await fixture(t,(body,res)=>{
    requests.push(body);
    const n=requests.length,post=tool('post_moment',{text:mode==='独立发布'?safe:secret});
    let message={content:'结束啦。'};
    if(n===1)message={content:secret};
    else if(n===2)message={content:null,tool_calls:mode==='独立发布'?[post]:[tool('select_message_targets',{action:'recall_message',query:'柠檬糖'})]};
    else if(n===3&&mode!=='独立发布'){
      const selected=JSON.parse(body.messages.at(-1).content).messages[0];
      message={content:null,reasoning_content:'撤回这一句'+secret,tool_calls:[tool('recall_message',{messageId:selected.messageId}),...(mode==='同批'?[post]:[])]};
    }else if(n===4&&mode==='续调')message={content:null,tool_calls:[post]};
    res.end(JSON.stringify({choices:[{message:{role:'assistant',...message}}]}));
  },{disableAutomaticSchedules:true});
  const read=()=>FixtureState.readState(f.app.db),before=read().moments.length;
  const send=async text=>{
    const sent=await f.request('/api/chat',{roleId:f.roleId,text,requestId:randomUUID()});
    await until(()=>Object.values(read().engine.data.execution.runs).some(r=>r.targetId===sent.body.messageId&&r.status==='completed'),text);
    return sent.body.messageId;
  };
  await send('聊一聊');const id=await send(mode==='独立发布'?'分享今天的天气':'把你那句撤回来');
  const state=read();
  if(mode==='独立发布'){assert.equal(state.moments.length,before+1);assert.equal(state.moments.at(-1).content,safe);return;}
  assert.ok(state.messages.some(m=>m.meta?.kind==='recalled'&&m.meta.author===f.roleId));
  assert.ok(JSON.stringify(requests[2]).includes(secret));
  assert.ok(requests.length>=4);
  assert.deepEqual([state.moments.length,JSON.stringify(requests.slice(3)).includes(secret),JSON.stringify(state.engine.data.execution.history?.[id]||{}).includes(secret)],[before,false,false]);
  assert.ok(!JSON.stringify(state.engine.data.execution).includes(secret));
  await send('继续聊');assert.ok(!JSON.stringify(requests.at(-1)).includes(secret));
});

test('复审2 HTTP 连发合并后记忆工具不能只绑定最后一句',async t=>{
  const secret='蓝色方块在第七层的抽屉里',next='请帮我记住刚才那件事',calls=[];
  const f=await fixture(t,(body,res)=>{
    calls.push(body);
    const message=calls.length===1?{role:'assistant',content:null,tool_calls:[{id:'remember',type:'function',function:{name:'memorize_memory',arguments:JSON.stringify({content:secret})}}]}:{role:'assistant',content:'好的，收到啦。'};
    res.end(JSON.stringify({choices:[{message}]}));
  },{disableAutomaticSchedules:true});
  const roleId=f.roleId,read=()=>FixtureState.readState(f.app.db),MS=require('../lib/engine/memory-store.cjs');
  await f.request('/api/engine/modules',{id:'waiting',values:{idleSeconds:0.5,maxWaitSeconds:2}});
  const send=async text=>(await f.request('/api/chat',{roleId,text,requestId:randomUUID()})).body.messageId;
  const a=await send(secret),b=await send(next);
  await until(()=>Object.values(read().engine.data.execution.runs).some(r=>r.targetId===b&&r.status==='completed'),'合并回复完成');
  assert.ok(JSON.stringify(calls[0]).includes(secret)&&JSON.stringify(calls[0]).includes(next));
  const card=MS.listCards(f.dataDir,read(),roleId).find(c=>c.content===secret);
  assert.ok(card);
  for(const [type,payload]of [['message.recall',{id:a}],['conversation.clear',require('./fixtures/action-drafts.cjs').conversation(read(),roleId)]])assert.equal((await f.request('/api/action',{type,payload})).status,200);
  await f.restart();
  assert.deepEqual([card.sourceMessageIds,MS.getCard(f.dataDir,read(),roleId,card.id),read().memories.some(c=>c.content===secret)],[[a,b],null,false]);
});

test('F-71 real selfie form, restart, backup and send_photo reach an isolated HTTP image provider',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:120000
},async t=>{
  const core=require('../lib/engine/photo-core.cjs');
  const png=fs.readFileSync(path.join(__dirname,'../scripts/demo-assets/receipt.png')).toString('base64');
  let count=1,description='坐在窗边，棚拍柔光，美颜磨皮，电影感调色';
  const f=await fixture(t,(body,res,requests)=>{
    if(requests.at(-1).url.includes('/images/'))return res.end(JSON.stringify({data:[{b64_json:png}]}));
    const message=body.messages.at(-1).role==='tool'?{role:'assistant',content:'拍好了。'}:
      {role:'assistant',content:null,tool_calls:[{id:randomUUID(),type:'function',function:{name:'send_photo',
        arguments:JSON.stringify({mode:'selfie',count,description})}}]};
    res.end(JSON.stringify({choices:[{message,finish_reason:'tool_calls'}]}));
  },{disableAutomaticSchedules:true});
  const ai=(await f.read()).settings.ai;
  ai.models.push({id:'camera',sourceId:dedicatedSource(ai,'image',f.source),model:'isolated-image',kind:'image',capabilities:[],extraBody:{}});
  ai.assign.image='camera';
  assert.equal((await f.request('/api/engine/models',{ai})).status,200);
  const state=FixtureState.readState(f.app.db);
  Object.assign(state.roles[0],{faceReferences:[],bodyReferences:[],appearancePrompt:''});
  FixtureState.writeState(f.app.db,state);
  const browser=await require(process.env.PIPI_PLAYWRIGHT_MODULE).chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
  t.after(()=>browser.close());
  async function form(value){
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
    page.setDefaultTimeout(8000);
    try{
      await page.route('**/*',route=>new URL(route.request().url()).origin===f.base?route.continue():route.abort());
      await page.context().addCookies([{name:f.cookie.split('=')[0],value:f.cookie.slice(f.cookie.indexOf('=')+1),url:f.base}]);
      await page.addInitScript(()=>localStorage.setItem('pipi.first-use-notice.seen','1'));
      await page.goto(f.base);
      await page.locator('#view[data-route=chats]').waitFor();
      await page.evaluate(()=>Pipi.showView('engine-module','selfie',false,true));
      const module=page.locator('#view #engine-module-form[data-module=selfie]');
      await module.locator('details summary').click();
      const field=module.locator('[name=stylePrompt]');
      assert.equal(await field.getAttribute('maxlength'),'2000');
      if(value!==undefined)await field.fill(value);
      const actual=await field.inputValue();
      const [response]=await Promise.all([
        page.waitForResponse(res=>res.url().endsWith('/api/engine/modules')),
        module.locator('[type=submit]').click()
      ]);
      assert.equal(response.status(),200);
      assert.equal(response.request().postDataJSON().values.stylePrompt,actual);
      return actual;
    }finally{await page.close();}
  }
  const config=async()=>(await f.request('/api/engine/config')).body.settings.selfie.stylePrompt;
  const update=values=>f.request('/api/engine/modules',{id:'selfie',values});
  async function shoot(instruction,n=1){
    count=n;
    const start=f.requests.length;
    const sent=await f.request('/api/chat',{roleId:f.roleId,requestId:randomUUID(),text:'私聊门牌红竹九号。\n'+instruction});
    assert.equal(sent.status,200);
    await until(()=>{
      const s=FixtureState.readState(f.app.db);
      const run=Object.values(s.engine.data.execution.runs).find(row=>row.targetId===sent.body.messageId);
      if(run?.status==='failed')throw Error(run.error);
      return run?.status==='completed'&&!(run.photoJobs||[]).some(photo=>photo.status==='pending');
    },instruction);
    const requests=f.requests.slice(start).filter(row=>row.url.includes('/images/'));
    assert.equal(requests.length,n);
    return Promise.all(requests.map(async row=>{
      const prompt=row.multipart?(await new Response(row.multipart,{headers:{'Content-Type':row.contentType}}).formData()).get('prompt'):row.body.prompt;
      assert.doesNotMatch(prompt,/红竹九号|私聊门牌|【出镜人物】|【人物核对】|再次强调|棚拍柔光/);
      return prompt;
    }));
  }
  const near='\n'+core.PREVIOUS_SELFIE_STYLE+'\n留白  ';
  const long='青色墨水\n'.padEnd(2000,'云');
  for(const value of ['',core.LEGACY_SELFIE_STYLE,core.PREVIOUS_SELFIE_STYLE,near,long]){
    assert.equal(await form(value),value);
    assert.equal((await update({useScheduleOutfit:false})).status,200);
    await f.restart();
    const expected=core.isDefaultStyle(value)?core.SELFIE_STYLE:value;
    assert.equal(await config(),expected);
    assert.equal(await form(),expected);
    const [prompt]=await shoot('给我拍张自拍。');
    assert.equal(prompt.split(expected||core.SELFIE_STYLE).length,2);
    if(value!==near)assert.doesNotMatch(prompt.replace(core.SELFIE_STYLE,''),/美颜磨皮/);
    if(value===near||value===long)assert.ok(!prompt.includes(core.SELFIE_STYLE));
  }
  assert.equal((await update({stylePrompt:long+'超'})).status,400);
  assert.equal(await config(),long);
  const saved='硬光、黑白、保留毛孔';
  assert.equal(await form(saved),saved);
  const exported=await f.request('/api/backup',{includeModelKeys:true});
  assert.equal(exported.status,200,exported.body.error);
  const backup=exported.body;
  assert.equal((await update({stylePrompt:'覆盖前的临时值'})).status,200);
  const restored=await require('./fixtures/restore-when-idle.cjs')(()=>f.request('/api/restore',{backup,confirm:true}));
  assert.equal(restored.status,200,restored.body.error);
  await f.restart();
  assert.equal(await config(),saved);
  const [first,second]=await shoot('拍两张自拍。第一张不要硬光，用自然光。第二张要彩色。',2);
  assert.match(first,/不要硬光/);
  assert.match(first,/拍摄质感与画风：黑白、保留毛孔/);
  assert.match(second,/拍摄质感与画风：硬光、保留毛孔/);
  assert.doesNotMatch(second,/自然光|黑白/);
  assert.equal(await config(),saved);

  const mixed='自然光不要黑白滤镜';
  const instruction='拍两张自拍，第一张用硬光，第二张要彩色。';
  // Without a face reference only the second shot carries an image. Then
  // exercise each wire format for both shots.
  description='窗边，使用黑白滤镜';
  for(const format of ['mixed','json','multipart']){
    if(format!=='mixed'){
      const state=FixtureState.readState(f.app.db);
      state.roles[0].faceReferences=[require('../lib/media-store.cjs').saveImage(f.dataDir,Buffer.from(png,'base64'))];
      FixtureState.writeState(f.app.db,state);
      const settings=(await f.read()).settings.ai;
      settings.models.find(m=>m.id==='camera').editFormat=format;
      assert.equal((await f.request('/api/engine/models',{ai:settings})).status,200);
    }
    for(const value of [mixed,(mixed+'\n').padEnd(2000,'云')]){
      await t.test('F-71 同句否定与逐张覆盖 '+value.length+' 字 '+format,async()=>{
        assert.equal(await form(value),value);
        assert.equal((await update({useScheduleOutfit:false})).status,200);
        await f.restart();
        assert.equal(await config(),value);
        const start=f.requests.length;
        const [hard,color]=await shoot(instruction,2);
        const types=f.requests.slice(start).filter(row=>row.url.includes('/images/')).map(row=>row.multipart?'multipart':'json');
        assert.deepEqual(types,format==='mixed'?['json','multipart']:[format,format]);
        assert.equal(await config(),value);
        const tail=value.slice(mixed.length);
        assert.ok(hard.includes('拍摄质感与画风：不要黑白滤镜'+tail+'\n'));
        assert.match(hard,/本张指定画风：硬光\n/);
        assert.match(color,/本张指定画风：彩色\n/);
        assert.ok(color.includes('拍摄质感与画风：自然光'+tail+'\n'));
        assert.doesNotMatch(hard,/自然光|彩色/);
        assert.doesNotMatch(color,/不要|硬光|黑白|滤镜/);
        for(const prompt of [hard,color]){
          if(format==='mixed')assert.doesNotMatch(prompt,/严格保持参考图|身份复核/);
          else{
            assert.match(prompt,/^严格保持参考图1对应人物的长相。/);
            assert.equal(prompt.split('身份复核：').length,2);
          }
          assert.match(prompt,/具体画面（模型补充）：窗边\n/);
          assert.doesNotMatch(prompt.replace('不要黑白滤镜',''),/黑白|滤镜/);
        }
      });
    }
  }
});
