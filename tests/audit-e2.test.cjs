// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const S=require('../lib/state.cjs'),R=require('../lib/engine/registry.cjs'),E=require('../lib/engine/execution.cjs');
const D=require('../lib/engine/delivery.cjs'),DeliveryText=require('../lib/engine/delivery-text.cjs');
const Photo=require('../lib/engine/modules/selfie.cjs'),Core=require('../lib/engine/photo-core.cjs');
const failed='图片生成失败',partial='部分图片生成失败';
const downgradedText='图片生成中断，未自动重试';
function fixture(){
  const state=S.initial();
  R.ensure(state);
  for(const mod of R.modules)if(mod.settings.some(field=>field.key==='enabled'))R.apply(state,mod.id,{enabled:false});
  R.apply(state,'actions',{allowImages:true});
  R.apply(state,'selfie',{enabled:true});
  S.apply(state,'role.save',{name:'照片隔离测试',outreachEnabled:false,momentsAutoEnabled:false,voiceMode:'off'});
  return {state,role:state.roles[0]};
}

test('F-70 缺等待词、空标签和提前宣称成功时不补台词，保留实际过渡语',()=>{
  for(const text of [undefined,'','   ','（图片）','【照片】','我拍完了。','照片发给你了！','图片已经传过去啦','照片已发。','图来了','这一张拍好了。（图片）发过去啦！']){
    assert.equal(D.photoWaitingText(text),'',text);
  }
  for(const text of ['臣少候。','[轻笑]稍等。','等我拍好了再给你。','我还没拍好呢。','你拍好了吗？','“照片发给你了”是你的原话。','红包已经发给你了。']){
    assert.equal(D.photoWaitingText(text),text.replace('[轻笑]',''));
  }
  assert.equal(D.photoReplyText('先说另一件事。这一张拍好了。（图片）发过去啦！',{photoDelivered:true,photoPending:true}),'先说另一件事。');
  assert.equal(D.photoReplyText('照片发给你了。',{photoDelivered:true}),'照片发给你了。');
});
test('E3 普通文字分段、去重和等待词都清理语音标签，保留普通动作',()=>{
  const text='[冷笑]还早呢。[轻笑]慢些。';
  assert.deepEqual(D.split(text,{enabled:false}),['还早呢。慢些。']);
  assert.deepEqual(D.split(text,{enabled:true,splitMode:'sentence'}),['还早呢。','慢些。']);
  assert.deepEqual(D.split('[冷笑]（轻笑）还早呢。*笑了一声*慢些。'),['（轻笑）还早呢。','*笑了一声*慢些。']);
  assert.equal(DeliveryText.uniqueText(text,['还早呢。']),'慢些。');
  assert.equal(D.photoWaitingText('[轻笑]【语音】慢些。[耳语]'),'慢些。');
});

function checkpoint(){
  const {state,role}=fixture(),user=S.message(state,role,'user','拍两张吧'),wait=S.message(state,role,'assistant','请稍等。');
  const run=E.start(state,{id:'photo-run',roleId:role.id});
  Object.assign(run,{status:'completed',targetId:user.id,deliveryVersion:1,answer:'',finalQueued:true,updatedAt:Date.now(),memoryRead:null,personaRevision:role.personaRevision||0});
  E.enqueue(state,run.id,structuredClone(wait),{kind:'text'});
  run.deliveryItems[0].source='photo-wait';run.deliveryCursor=1;
  run.photoJobs=[{id:'in-flight',status:'pending'}];
  E.data(state).actions.push({id:'sent-once',name:'send_photo',runId:run.id,roleId:role.id,status:'completed',at:Date.now(),result:{pending:true,photoJobId:'in-flight'}});
  return {state,role,run,user};
}
const statuses=state=>state.messages.filter(m=>m.sender==='system').map(m=>m.content);
const restore=state=>S.validateBackup({format:'pipi-phone',version:1,state},S.initial(),{restore:true});
test('F-70 下一轮不把拍照状态拼成用户要求，同文用户原话和其他系统记录仍保留',async()=>{
  const P=require('../lib/engine/pipeline.cjs'),M=require('../lib/engine/models.cjs');
  const {state,role}=fixture(),ai=M.sanitize(state.settings.ai);
  const model={id:'mock',sourceId:'fake',model:'m',kind:'chat',capabilities:['text','tool_use'],
    maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:5,extraBody:{}};
  M.save(state,{sources:[...ai.sources,{id:'fake',name:'本机模拟',baseUrl:'https://example.invalid/v1',key:'fixture',builtin:false}],
    models:[model],assign:{...ai.assign,chat:'mock'}});
  const labels=['图片生成失败','部分图片生成失败','图片生成中断，未自动重试'];
  S.message(state,role,'user','给我看一张照片');
  const notices=labels.map(text=>S.message(state,role,'system',text));
  const other=S.message(state,role,'system','图片生成失败的历史说明');
  const same=labels.map(text=>S.message(state,role,'user',text));
  const target=S.message(state,role,'user','喝水了吗？','text',{status:'pending'});
  const ids=P.records(state,role.id,target.id).map(m=>m.id);
  assert.ok(notices.every(m=>!ids.includes(m.id)));
  assert.ok([...same,other,target].every(m=>ids.includes(m.id)));
  assert.deepEqual(P.renderHistory(state,notices,false,undefined,new Set()),[]);
  let sent;
  await P.run({purpose:'chat',getState:()=>state,mutate:fn=>({value:fn(state),state}),roleId:role.id,
    targetId:target.id,currentIds:[target.id],kind:'chat',signal:new AbortController().signal,tools:()=>[],
    modelApi:{resolve:()=>model,call:async(_,request)=>{
      sent=await request.prepareMessages(model,request.messages);
      return {model,modelId:model.id,message:{content:'喝了。'}};
    }}});
  const lines=sent.filter(m=>m.role==='user').flatMap(m=>m.content.split('\n'));
  for(const label of labels)assert.equal(lines.filter(line=>line===label).length,1);
  assert.ok(lines.includes(target.content));
  assert.deepEqual(statuses(state),[...labels,other.content]);
});

test('F-70 两次恢复只排队一次灰色失败提示，不重发等待词，不重试已经开始的照片',async()=>{
  const {state,run,role,user}=checkpoint();
  E.recover(state);E.recover(state);E.validateRestore(state);
  assert.deepEqual(statuses(state),[]);
  assert.deepEqual(state.messages.filter(m=>m.sender==='assistant').map(m=>m.content),['请稍等。']);
  assert.equal(user.status,'error');assert.equal(run.resumeDelivery,true);assert.ok(E.pendingDelivery(run));
  assert.deepEqual(run.deliveryItems.slice(run.deliveryCursor).map(i=>[i.source,i.message.sender,i.message.content]),[['photo-error','system',failed]]);
  assert.equal(run.photoJobs[0].status,'interrupted');
  assert.equal(E.data(state).actions[0].status,'unknown');
  await assert.rejects(E.execute('send_photo',{mode:'selfie'},{executionId:run.id,roleId:role.id,getState:()=>state},
    ()=>assert.fail('不能再次拍照')),e=>e.code==='ACTION_UNCERTAIN');
});
test('F-70 首图已送达后重启，只补剩余照片的失败提示',()=>{
  const {state,run,role}=checkpoint();
  const photo=S.message(state,role,'assistant','data:image/png;base64,AA==','image');
  E.enqueue(state,run.id,photo);run.deliveryCursor++;
  E.recover(state);E.recover(state);
  assert.deepEqual(run.deliveryItems.slice(run.deliveryCursor).map(i=>[i.source,i.message.content]),[['photo-error',partial]]);
  assert.deepEqual(state.messages.filter(m=>m.type==='image'),[photo]);
  assert.equal(E.data(state).actions[0].status,'unknown');
});
test('F-70 升级前排队的失败话术仍由角色发送，不能改写已发文字或重复发出',()=>{
  const {state,run,role}=checkpoint();
  run.photoJobs[0].status='failed';
  const legacy='刚才没拍成，改天我再补给你。';
  const item={id:S.id(),roleId:role.id,sender:'assistant',content:legacy,type:'text',createdAt:Date.now(),status:'sent'};
  E.enqueue(state,run.id,item,{kind:'text'});run.deliveryItems[1].source='photo-error';
  const downgraded=S.backupState(state).engine.data.execution.runs[run.id].pendingActionMessages;
  assert.deepEqual(downgraded.map(m=>[m.sender,m.content]),[['assistant',legacy]]);
  assert.equal(item.content,legacy);
  E.migrateDelivery(state,run);E.migrateDelivery(state,run);E.validateRestore(state);
  assert.equal(run.deliveryCursor,1);assert.equal(run.deliveryItems.length,2);
  assert.equal(run.deliveryItems[0].message.content,'请稍等。');
  assert.equal(item.sender,'assistant');assert.equal(item.content,legacy);
});
test('F-70 降级备份和新版恢复保留灰色提示和已有内容，拒收越界进度',()=>{
  const {state,run,role}=checkpoint();
  const stale={id:S.id(),roleId:role.id,sender:'assistant',content:'下一张稍等。',type:'text',createdAt:Date.now(),status:'sent'};
  E.enqueue(state,run.id,stale,{kind:'text'});run.deliveryItems[1].source='photo-wait';
  const backup=S.backupState(state),projected=backup.engine.data.execution.runs[run.id];
  assert.deepEqual(projected.pendingActionMessages.map(m=>[m.sender,m.content]),[['system',downgradedText]]);
  const legacy=structuredClone(backup);delete legacy.pipiCompatibility;
  const downgraded=restore(legacy),oldRun=E.data(downgraded).runs[run.id];
  E.migrateDelivery(downgraded,oldRun);
  assert.deepEqual(oldRun.deliveryItems.map(item=>[item.message.sender,item.message.content]),[['system',downgradedText]]);
  const restored=restore(backup);
  for(const saved of [restored,restore(S.backupState(restored))]){
    const current=E.data(saved).runs[run.id];
    assert.deepEqual(statuses(saved),[]);
    assert.deepEqual(current.deliveryItems.slice(current.deliveryCursor).map(i=>[i.message.sender,i.message.content]),[['system',failed]]);
  }
  assert.deepEqual(restored.messages.filter(m=>m.sender==='assistant').map(m=>m.content),['请稍等。']);
  const corrupt=structuredClone(backup);corrupt.pipiCompatibility.executionRuns[0].fields.deliveryCursor=9999;
  assert.throws(()=>restore(corrupt),/有序交付/);
});

test('F-71 配置棚拍和电影感时不反向指示，清空和历史默认均只补一次自拍风格',()=>{
  const {state,role}=fixture(),custom='偏好棚拍打光、电影感调色';
  const plan=()=>Photo.buildPhotoPlan(state,role,{userText:'给我看你今天的样子',prompt:'坐在窗边，棚拍柔光，电影感光效'});
  // The image model never sees the persona, so the default may only point at what the shot itself describes.
  assert.match(Core.SELFIE_STYLE,/^像聊天时临时拿起手机随手拍一张/);
  assert.doesNotMatch(Core.SELFIE_STYLE,/人设/);
  R.apply(state,'selfie',{stylePrompt:custom});
  assert.ok(plan().prompt.includes(custom));
  assert.doesNotMatch(plan().prompt,/随手拍|用现场已有的光线|避免棚拍/);
  for(const value of ['',Core.LEGACY_SELFIE_STYLE,Core.SELFIE_STYLE]){
    R.apply(state,'selfie',{stylePrompt:value});
    assert.equal(plan().prompt.split(Core.SELFIE_STYLE).length,2);
    assert.doesNotMatch(plan().prompt,/棚拍柔光|电影感光效/);
  }
});
test('F-71 用户逐张指定画风时只覆盖冲突维度，照片仍绑定角色、合影对象和衣服',()=>{
  const role={faceReferences:['face','side'],bodyReferences:['body'],appearancePrompt:'左眉有痣'};
  const [first,second]=Core.buildShotPrompts({role,userImage:'guest',outfitImage:'coat',count:2,
    userText:'我们合影。第一张不要棚拍，用自然光。第二张黑白。',stylePrompt:'棚拍打光、电影感调色、美颜磨皮',rawPrompt:'棚拍柔光，电影级调色'});
  assert.match(first.prompt,/拍摄质感与画风：电影感调色、美颜磨皮/);
  assert.doesNotMatch(first.prompt,/棚拍柔光|棚拍打光/);
  assert.match(second.prompt,/拍摄质感与画风：棚拍打光、美颜磨皮/);
  assert.doesNotMatch(second.prompt,/电影感调色|电影级调色/);
  for(const shot of [first,second]){
    assert.equal(shot.prompt.includes(Core.SELFIE_STYLE),false);
    assert.deepEqual(shot.references,['face','side','body','coat','guest']);
    assert.match(shot.prompt,/同框的另一人按参考图5识别/);
    assert.match(shot.prompt,/左眉有痣/);
  }
});
test('F-71 显式画风、角色画风和风景不强加自拍质感，改图只改指定部分',()=>{
  const role={faceReferences:['identity']};
  for(const userText of ['要棚拍打光和电影感调色','来一张水墨风格自拍','不要手机随手拍','Studio lighting, cinematic color']){
    const [shot]=Core.buildShotPrompts({role,userText,stylePrompt:Core.SELFIE_STYLE});
    assert.ok(shot.prompt.includes(userText));assert.ok(!shot.prompt.includes(Core.SELFIE_STYLE));
    assert.deepEqual(shot.references,['identity']);
  }
  const [art]=Core.buildShotPrompts({role:{...role,appearancePrompt:'银发，水彩插画'},userText:'拍张照'});
  assert.match(art.prompt,/水彩插画/);assert.doesNotMatch(art.prompt,/随手拍/);
  for(const kind of ['scene','food']){
    const [landscape]=Core.buildShotPrompts({role,kind,stylePrompt:Core.SELFIE_STYLE,userText:'拍一下窗外'});
    assert.deepEqual(landscape.references,[]);assert.doesNotMatch(landscape.prompt,/手机前置|随手拍|皮肤纹理/);
    const [custom]=Core.buildShotPrompts({role,kind,stylePrompt:'版画',userText:'拍一下窗外'});
    assert.match(custom.prompt,/拍摄质感与画风：版画/);
  }
  const [edit]=Core.buildShotPrompts({role,kind:'edit',mode:'edit',sourceImage:'source',stylePrompt:'棚拍打光',userText:'只改背景'});
  assert.deepEqual(edit.references,['source']);assert.doesNotMatch(edit.prompt,/随手拍|棚拍打光/);
  assert.match(edit.prompt,/仅按本次要求调整/);
});

test('F-70 旧自拍入口组照失败保留首图，返回实际成功数且不重拍',async t=>{
  const {state,role}=fixture(),calls=[];
  state.settings.ai.assign.image='fake-photo';
  const source='data:image/png;base64,'+require('node:fs').readFileSync(require.resolve('../scripts/demo-assets/receipt.png')).toString('base64');
  t.mock.method(require('../lib/providers.cjs'),'generateImage',async(s,prompt)=>{
    calls.push(prompt);if(calls.length===2)throw new Error('fixture');
    return source;
  });
  await assert.rejects(Photo.tools[0].execute('send_selfie',{count:3,prompt:'窗边'},{
    roleId:role.id,getState:()=>state,mutate:fn=>({value:fn(state)})
  }),error=>error.message==='fixture'&&error.photoCount===1);
  assert.equal(calls.length,2);assert.deepEqual(state.messages.map(m=>m.type),['image']);
});

test('F-70/F-71 浏览器实发，部分成功由角色回应，重启后重试不额外请求模型',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:60000
},async()=>{
  const {chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const {createApp}=require('../server.cjs'),{readState}=require('./fixtures/stored-state.cjs');
  const {randomUUID}=require('node:crypto'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
  const {state,role}=fixture(),models=require('../lib/engine/models.cjs');
  const png=(await require('sharp')({create:{width:12,height:12,channels:3,background:'#8373aa'}}).png().toBuffer()).toString('base64');
  const prompts=[],errors=[],password=randomUUID(),old=process.env.ALLOW_PRIVATE_PROVIDERS;
  const style='棚拍打光、电影感调色';
  const feedback=[],reply='只发出来一张，另一张没发成。';
  let app,browser,context,page,chatCalls=0,failImage;
  const provider=require('node:http').createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    res.setHeader('Content-Type','application/json');
    if(req.url==='/v1/images/generations'||req.url==='/v1/images/edits'){
      prompts.push(req.url.endsWith('/edits')?body:JSON.parse(body).prompt);
      if(prompts.length===1)res.end(JSON.stringify({data:[{b64_json:png}]}));
      else failImage=()=>{res.statusCode=400;res.end('{"error":{"message":"fixture image failed"}}');};
      return;
    }
    if(req.url!=='/v1/chat/completions'){errors.push(req.url);res.statusCode=400;res.end('{}');return;}
    const request=JSON.parse(body);
    if(request.messages.at(-1).content?.startsWith?.('[发送结果]')){
      feedback.push(request);
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:reply},finish_reason:'stop'}]}));return;
    }
    const first=++chatCalls===1;
    const args={mode:'selfie',description:'窗边',count:first?2:1,waitText:first?'我拍完了。':''};
    const message={role:'assistant',content:first?'[轻笑]在窗边。照片已经发给你了。':'',
      tool_calls:[{id:'photo-'+chatCalls,type:'function',function:{name:'send_photo',arguments:JSON.stringify(args)}}]};
    res.end(JSON.stringify({choices:[{message,finish_reason:'tool_calls'}]}));
  });
  const base=await fs.realpath(os.tmpdir()),dir=await fs.mkdtemp(path.join(base,'pipi-e2-'));
  async function open(first){
    app=createApp({host:'127.0.0.1',port:0,dataDir:dir,mediaTimers:false,...(first?{initialState:()=>state}:{})});
    const {port}=await app.listen(),origin='http://127.0.0.1:'+port;
    context=await browser.newContext({baseURL:origin,viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
    const response=await context.request.post(first?'/api/setup':'/api/login',{headers:{Origin:origin},data:{password}});
    assert.equal(response.status(),200);
    page=await context.newPage();page.setDefaultTimeout(9000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('/');await page.locator('#view[data-route=chats]').waitFor();
    await page.evaluate(id=>Pipi.showView('chat',id),role.id);
    await page.locator('#compose-text').waitFor();
  }
  async function send(text,count){
    await page.locator('#compose-text').fill(text);
    await page.locator('#compose-form [type=submit]').click();
    await page.locator('#view [data-chat-progress-text]').filter({hasText:'正在生成图片'}).waitFor();
    const deadline=Date.now()+10000;
    const ready=()=>prompts.length>=count&&readState(app.db).messages.findLast(m=>m.sender==='user')?.status==='sent';
    while(!ready()&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
    assert.ok(ready(),'图片仍在请求中，聊天回合已完成');
    assert.equal(prompts.length,count);
  }
  async function restart(){
    await context.close();await app.close();app=null;await open(false);
  }
  try{
    process.env.ALLOW_PRIVATE_PROVIDERS='1';
    await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
    const ai=models.sanitize(state.settings.ai),baseUrl='http://127.0.0.1:'+provider.address().port+'/v1';
    const model=kind=>({id:kind,kind,model:kind,sourceId:kind,capabilities:kind==='chat'?['text','tool_use']:[],
      maxContextTokens:128000,temperature:null,maxTokens:null,timeoutSeconds:30,extraBody:{}});
    models.save(state,{sources:[...ai.sources,...['chat','image'].map(kind=>({id:kind,kind,name:'本机模拟',baseUrl,key:randomUUID(),builtin:false}))],
      models:[model('chat'),model('image')],assign:{...ai.assign,chat:'chat',image:'image'}});
    R.apply(state,'selfie',{stylePrompt:style});
    browser=await chromium.launch({headless:true,executablePath:process.env.PIPI_BROWSER_EXECUTABLE});
    await open(true);
    await send('请在窗边拍两张自拍',2);
    const photo=page.locator('#view img.message-image');
    await photo.waitFor();
    assert.equal(await photo.evaluate(async img=>{await img.decode();return img.naturalWidth;}),12);
    assert.ok(prompts.every(p=>p.includes(style)&&!p.includes('默认避免棚拍')));
    failImage();
    // A confirmed partial result is spoken by the character. An interrupted photo is not replayed.
    const notice=text=>page.locator('#view .system-message').filter({hasText:new RegExp('^'+text+'$')});
    const shown=list=>list.filter(m=>m.sender!=='user').map(m=>m.type==='image'?'image':m.sender==='system'?'灰字：'+m.content:m.content);
    await page.locator('#view [data-bubble]').filter({hasText:reply}).waitFor();
    const messages=readState(app.db).messages;
    assert.deepEqual(shown(messages),['在窗边。','image',reply]);
    assert.equal(chatCalls,1);assert.equal(feedback.length,1);assert.ok(!feedback[0].tools);
    assert.match(feedback[0].messages.at(-1).content,/计划2张，实际发出1张/);
    if(process.env.PIPI_E2_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_E2_SHOTS,'photo-feedback.png'),animations:'disabled'});
    await send('再拍一张自拍',3);
    await restart();
    const target=readState(app.db).messages.findLast(m=>m.sender==='user');
    assert.equal(target.status,'error');
    await page.locator('[data-retry="'+target.id+'"]').click();
    const retry=page.waitForRequest(req=>req.url().endsWith('/api/chat/retry'));
    await page.locator('[data-sheet="0"]').click();
    assert.deepEqual((await retry).postDataJSON(),{messageId:target.id,roleId:role.id,expectedFailureId:target.failureId||target.id,retryContext:'original'});
    await notice(failed).waitFor();
    await restart();
    await notice(failed).waitFor();
    const db=readState(app.db);
    assert.deepEqual(statuses(db),[failed]);
    assert.deepEqual(shown(db.messages),['在窗边。','image',reply,'灰字：'+failed]);
    assert.equal(feedback.length,1);
    assert.deepEqual(db.messages.filter(m=>m.sender==='user').map(m=>m.status),['sent','sent']);
    await page.locator('#view img.message-image').waitFor();
    assert.equal(await page.locator('#view img.message-image').count(),1);
    assert.equal(await page.locator('#view img.message-image').evaluate(async img=>{await img.decode();return img.naturalWidth;}),12);
    assert.equal(await notice(failed).count(),1);assert.equal(await page.locator('#view [data-bubble]').filter({hasText:'图片生成失败'}).count(),0);
    if(process.env.PIPI_E2_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_E2_SHOTS,'photo-recovery.png'),animations:'disabled'});
    assert.equal(chatCalls,2);assert.equal(prompts.length,3);assert.deepEqual(errors,[]);
  }finally{
    await browser?.close();await app?.close();
    provider.closeAllConnections();await new Promise(resolve=>provider.close(resolve));
    if(old===undefined)delete process.env.ALLOW_PRIVATE_PROVIDERS;else process.env.ALLOW_PRIVATE_PROVIDERS=old;
    assert.equal(path.dirname(dir),base);assert.match(path.basename(dir),/^pipi-e2-[a-z0-9]{6}$/i);
    await fs.rm(dir,{recursive:true,force:true,maxRetries:3});
  }
});
