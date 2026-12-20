// SPDX-License-Identifier: AGPL-3.0-only
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const S=require('../lib/state.cjs');

function seed(){
  const s=S.initial();
  S.apply(s,'rolePersona.save',{name:'旧名',prompt:'人设原文',voiceId:'保留音色'});
  S.apply(s,'role.save',{name:'测试好友',outreachEnabled:false,momentsAutoEnabled:false});
  S.apply(s,'worldbook.save',{name:'设定集'});
  S.apply(s,'worldbook.entry.save',{bookId:s.worldbooks[0].id,title:'旧标题',content:'词条原文',
    constant:true,keys:['花园'],secondaryMode:'not_any',secondaryKeys:['冬天'],scanDepth:5,excludeRecursion:true});
  return s;
}

const [red,green,blue,other]='abcd'.split('').map(c=>'/api/media/'+c.repeat(64)+'.png');
const conflict=e=>e.status===409&&e.code==='EDIT_CONFLICT';

test('B2 F-02 reject retired template-only edit, synchronize bound friends, conflict and legacy saves',()=>{
  const s=seed(),p=s.rolePersonas[0],r=s.roles[0],id=p.id;
  S.apply(s,'rolePersona.bind',{id,changes:[{roleId:r.id,expectedPersonaId:'',selected:true}]});
  assert.throws(()=>S.apply(s,'rolePersona.save',{id,prompt:'仅模板',expectedFields:{prompt:'人设原文'},syncFriends:false}),{code:'PERSONA_SAVE_RELOAD'});
  assert.equal(S.rolePrompt(s,r),'人设原文');assert.equal(p.prompt,'人设原文');
  S.apply(s,'rolePersona.save',{id,prompt:'同步正文',expectedFields:{prompt:'人设原文'}});
  assert.equal(S.rolePrompt(s,r),'同步正文');
  S.apply(s,'message.pat',{roleId:r.id});
  const before=structuredClone(s);
  assert.throws(()=>S.apply(s,'rolePersona.save',{id,prompt:'冲突',name:'不能只写一半',
    expectedFields:{prompt:'人设原文',name:'旧名'},syncFriends:true}),conflict);
  assert.deepEqual(s,before);
  S.apply(s,'rolePersona.save',{id,name:'新名',expectedFields:{name:'旧名'},syncFriends:true});
  assert.deepEqual([r.name,S.rolePrompt(s,r),r.voiceId,s.messages.length],['新名','同步正文','保留音色',1]);
  assert.equal(p.promptVersions,undefined);
  S.apply(s,'rolePersona.save',{id,name:'旧客户端',prompt:'旧写法的正文'});
  assert.equal(S.rolePrompt(s,r),'旧写法的正文');assert.equal(p.voiceId,'保留音色');
  assert.equal('expectedFields' in p,false);
});

test('B2 F-02 immutable image preconditions include legacy three-view cards, optional fields and arrays',()=>{
  const s=seed(),p=s.rolePersonas[0],id=p.id;
  p.triViews=[red,green,blue];
  const patch={id,expectedFields:{faceReferences:[red,green],city:null},faceReferences:[green,red],city:'上海'};
  S.apply(s,'rolePersona.save',patch);
  S.apply(s,'rolePersona.save',patch); // Retry after the response was lost.
  assert.deepEqual([p.faceReferences,p.bodyReferences,p.city],[[green,red],[blue],'上海']);
  assert.throws(()=>S.apply(s,'rolePersona.save',{...patch,city:'杭州'}),conflict);
  assert.throws(()=>S.apply(s,'rolePersona.save',{...patch,faceReferences:[other]}),conflict);
  assert.throws(()=>S.apply(s,'rolePersona.save',{id,name:'丢失编辑起点',expectedFields:{}}),/编辑起点/);
  assert.deepEqual(p.faceReferences,[green,red]);
});

test('B2 F-02 another entry, enable toggle and message do not block a patch, but competing content does',()=>{
  const s=seed(),book=s.worldbooks[0],e=book.entries[0],bookId=book.id,id=e.id;
  S.apply(s,'worldbook.entry.save',{bookId,title:'另一个词条',content:'无关正文',constant:true});
  S.apply(s,'worldbook.entry.toggle',{bookId,entryId:id,enabled:false});
  S.apply(s,'message.pat',{roleId:s.roles[0].id});
  const patch={bookId,id,content:'保留\n正文',expectedFields:{content:'词条原文'}};
  S.apply(s,'worldbook.entry.save',patch);S.apply(s,'worldbook.entry.save',patch);
  assert.equal(e.enabled,false);assert.equal(e.content,patch.content);assert.equal(e.excludeRecursion,true);
  const before=structuredClone(book);
  assert.throws(()=>S.apply(s,'worldbook.entry.save',{...patch,title:'不能改',content:'旧稿',
    expectedFields:{content:'词条原文',title:e.title}}),conflict);
  assert.deepEqual(book,before);
  S.apply(s,'worldbook.entry.save',{bookId,id,title:'旧端',constant:false,keys:['触发']});
  assert.deepEqual([e.title,e.content,e.keys,e.secondaryKeys],['旧端',patch.content,['触发'],['冬天']]);
  assert.equal('expectedFields' in e,false);
});

test('B2 F-02 reference operations use the current group, deduplicate, cap at three and never resurrect a removed URL',()=>{
  const s=seed(),r=s.roles[0];
  S.apply(s,'role.save',{name:'另一位好友',faceReferences:[other]});
  const save=(action,url,key='faceReferences')=>S.apply(s,'role.save',{id:r.id,[key]:{action,url}});
  S.apply(s,'role.save',{id:r.id,faceReferences:[red,red],bodyReferences:[blue]});
  save('add',green);save('add',blue);save('add',red);
  assert.deepEqual(r.faceReferences,[red,green,blue]);
  assert.throws(()=>save('add',other),e=>e.status===409&&e.code==='REFERENCE_FULL');
  assert.throws(()=>save('bad',other),/操作无效/);
  assert.throws(()=>save('add','not-an-image'),/图片/);
  assert.deepEqual(r.faceReferences,[red,green,blue]);
  save('primary',blue);save('remove',green);save('remove',green);
  assert.throws(()=>save('primary',green),e=>e.status===409&&e.code==='REFERENCE_REMOVED');
  assert.deepEqual(r.faceReferences,[blue,red]);assert.deepEqual(r.bodyReferences,[blue]);
  assert.deepEqual(s.roles[1].faceReferences,[other]);
  save('add',other,'bodyReferences');save('add',other);
  assert.deepEqual(r.bodyReferences,[blue,other]);assert.deepEqual(r.faceReferences,[blue,red,other]);
});

test('B2 F-02 gallery queues survive redraws and rejection, stay per friend and group, and drop stale sessions',async()=>{
  const vm=require('node:vm'),source=fs.readFileSync(path.join(__dirname,'../public/engine-ui.js'),'utf8');
  const s=seed();S.apply(s,'role.save',{name:'好友二'});
  const [a,b]=s.roles,reads=[],writes=[],first=Promise.withResolvers(),last=Promise.withResolvers();
  const client={
    readImage:async file=>{reads.push(file);return file;},
    uploadMedia:async file=>file===red?first.promise:file===other?last.promise:file,
    act:async(type,payload)=>{writes.push(payload.id);S.apply(s,type,payload);},toast(){},refresh(){}
  };
  const scope=vm.createContext({P:()=>client,task:work=>work(),state:()=>s,PipiStateSync:{client:{}}});
  vm.runInContext(source.slice(source.indexOf('  const referenceQueues='),source.indexOf('  function bindMemoryResults(')),scope);
  const select=(role,file,field='faceReferences')=>{
    const input={files:[file],click(){}},btn={dataset:{refUpload:field+':0'}};
    scope.bindReferences(role.id,{querySelector:()=>input,querySelectorAll:key=>key==='[data-ref-upload]'?[btn]:[]});
    btn.onclick();return input.onchange();
  };
  const failed=assert.rejects(select(a,red),/上传中断/),queued=select(a,green);
  await Promise.all([select(a,blue,'bodyReferences'),select(b,green)]);
  assert.deepEqual(reads,[red,blue,green]);assert.deepEqual(a.faceReferences,[]);
  assert.deepEqual(a.bodyReferences,[blue]);assert.deepEqual(b.faceReferences,[green]);
  first.reject(new Error('上传中断'));await Promise.all([failed,queued]);
  assert.deepEqual(a.faceReferences,[green]);assert.equal(writes.length,3);
  const stale=select(a,other);
  await new Promise(resolve=>setImmediate(resolve));
  scope.PipiStateSync.client={};last.resolve(other);
  await assert.rejects(stale,/登录状态/);assert.equal(writes.length,3);
  a.faceReferences=[red,green,blue];
  const count=reads.length;
  await assert.rejects(select(a,other),/已满/);assert.equal(reads.length,count);assert.equal(writes.length,3);
});

// Two live editors with separate DOMs. Only transport timing and failures are injected.
test('B2 F-02 two editors, actual media uploads and SQLite restart',{
  skip:!process.env.PIPI_PLAYWRIGHT_MODULE,timeout:90000
},async t=>{
  const {createApp}=require('../server.cjs'),{chromium}=require(process.env.PIPI_PLAYWRIGHT_MODULE);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pipi-b2-')),initial=seed();
  const personaId=initial.rolePersonas[0].id,bookId=initial.worldbooks[0].id,roleId=initial.roles[0].id;
  let app,browser;
  t.after(async()=>{
    await browser?.close();await app?.close();
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));assert.match(path.basename(dir),/^pipi-b2-\w{6}$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});
  });
  const start=async port=>{
    app=createApp({dataDir:dir,host:'127.0.0.1',port,initialState:()=>structuredClone(initial),mediaTimers:false});
    return (await app.listen()).port;
  };
  const port=await start(0),base='http://127.0.0.1:'+port;
  browser=await chromium.launch({executablePath:process.env.PIPI_BROWSER_EXECUTABLE,headless:true});
  const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
  const setup=await ctx.request.post(base+'/api/setup',{headers:{origin:base},data:{password:crypto.randomUUID(),displayName:'隔离测试'}});
  assert.equal(setup.status(),200);
  const read=async()=>{
    const r=await ctx.request.get(base+'/api/state');assert.equal(r.status(),200);return r.json();
  };
  const pages=[await ctx.newPage(),await ctx.newPage()], [a,b]=pages,errors=[];
  const show=async(page,name,id)=>{
    await page.evaluate(([name,id])=>Pipi.showView(name,id),[name,id]);
    await page.locator('#view[data-route="'+name+'"]').waitFor();
  };
  const visit=async(page,name,id)=>{
    await page.goto(base);await page.waitForFunction(()=>window.Pipi?.getState()&&!Pipi.isReadOnly());
    await page.evaluate(()=>Pipi.ensureMetadata());await show(page,name,id);
  };
  for(const page of pages){
    page.setDefaultTimeout(7000);page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      if(location.protocol==='http:'){
        localStorage.setItem('pipi.first-use-notice.seen','1');localStorage.setItem('pipi.appearance.skin','classic');
      }
    });
  }
  const shot=async(page,name)=>{
    if(process.env.PIPI_B2_SHOTS)await page.screenshot({path:path.join(process.env.PIPI_B2_SHOTS,name+'.png'),animations:'disabled'});
  };
  const action=(page,type)=>page.waitForResponse(r=>r.url()===base+'/api/action'&&r.request().postDataJSON().type===type);
  const save=async(page,kind,status=200)=>{
    const persona=kind==='rolePersona.save',pending=action(page,kind);
    await page.locator(persona?'.rp-save':'#overlay .modal-submit').click();
    const r=await pending;assert.equal(r.status(),status);
    if(!persona&&status===200)await page.locator('#overlay .modal-form').waitFor({state:'detached'});
    return r.request().postDataJSON().payload;
  };
  const editPersona=async(page,field,value)=>{
    const name=field==='name';
    await page.locator('[data-rp-action='+(name?'name':'write')+']').click();
    await page.locator(name?'#overlay input[name=value]':'#overlay textarea[name=prompt]').fill(value);
    await page.locator(name?'#overlay .modal-submit':'#overlay .modal-close').click();
    await page.locator('#overlay .modal-form').waitFor({state:'detached'});
    await page.evaluate(()=>Pipi.afterOverlayBack());
  };
  const editEntry=async(page,field,value)=>{
    await page.locator('[data-wb-action=edit-entry]').click();
    await page.locator('#overlay [name='+field+']').fill(value);
  };
  await t.test('different persona fields merge across an unrelated message',async()=>{
    for(const p of pages)await visit(p,'role-persona-detail',personaId);
    await editPersona(a,'prompt','人设新正文');await editPersona(b,'name','新名');
    await save(a,'rolePersona.save');
    await a.evaluate(roleId=>Pipi.act('message.pat',{requestId:crypto.randomUUID(),roleId}),roleId);
    const data=await save(b,'rolePersona.save'),s=await read();
    assert.deepEqual([s.rolePersonas[0].name,s.rolePersonas[0].prompt],['新名','人设新正文']);
    assert.equal(s.messages.length,1);assert.equal('prompt' in data,false);
    await b.locator('[data-rp-action=write]').filter({hasText:'人设新正文'}).waitFor();
  });
  await t.test('different entry fields merge and preserve hidden triggers',async()=>{
    for(const p of pages)await visit(p,'worldbook-detail',bookId);
    await editEntry(a,'content','词条新正文');await editEntry(b,'title','新标题');
    await save(a,'worldbook.entry.save');
    const data=await save(b,'worldbook.entry.save'),entry=(await read()).worldbooks[0].entries[0];
    assert.deepEqual([entry.title,entry.content],['新标题','词条新正文']);
    assert.equal('content' in data,false);assert.equal('keys' in data,false);
    assert.deepEqual([entry.keys,entry.secondaryKeys,entry.secondaryMode,entry.scanDepth,entry.excludeRecursion],
      [['花园'],['冬天'],'not_any',5,true]);
  });
  await t.test('conflicting core text stays editable and repeated saves never bypass a conflict',async()=>{
    for(const p of pages)await visit(p,'role-persona-detail',personaId);
    await editPersona(a,'prompt','先保存的人设');await editPersona(b,'prompt','未提交的人设草稿');
    await save(a,'rolePersona.save');
    await save(b,'rolePersona.save',409);
    await b.locator('#toast').filter({hasText:'未覆盖'}).waitFor();
    await shot(b,'persona-conflict');
    await save(b,'rolePersona.save',409);
    await b.locator('[data-rp-action=write]').click();
    assert.equal(await b.locator('#overlay [name=prompt]').inputValue(),'未提交的人设草稿');
    assert.equal((await read()).rolePersonas[0].prompt,'先保存的人设');
  });
  await t.test('conflicting entry stays open, draft remains editable and stored text is untouched',async()=>{
    for(const p of pages)await visit(p,'worldbook-detail',bookId);
    await editEntry(a,'content','先保存的词条');await editEntry(b,'content','未提交的词条草稿');
    await save(a,'worldbook.entry.save');await save(b,'worldbook.entry.save',409);
    await b.locator('.modal-error').filter({hasText:'未覆盖'}).waitFor();
    await shot(b,'entry-conflict');
    const draft=b.locator('#overlay [name=content]');
    assert.equal(await draft.inputValue(),'未提交的词条草稿');assert.equal(await draft.isEditable(),true);
    assert.equal((await read()).worldbooks[0].entries[0].content,'先保存的词条');
  });
  const pick=async(page,color,field='faceReferences')=>{
    const buffer=await require('sharp')({create:{width:8,height:8,channels:3,background:color}}).png().toBuffer();
    const chooser=page.waitForEvent('filechooser');
    await page.locator('[data-ref-upload^="'+field+':"]').first().click();
    await (await chooser).setFiles({name:color+'.png',mimeType:'image/png',buffer});
  };
  const delayWrite=async page=>{
    const release=Promise.withResolvers();
    const arrived=page.waitForRequest(r=>r.url()===base+'/api/action'&&r.postDataJSON().type==='role.save');
    await page.route('**/api/action',async route=>{
      await release.promise;await route.continue();
    },{times:1});
    return {arrived,release:release.resolve};
  };
  await t.test('rapid selection commits both distinct uploads in selection order',async()=>{
    await visit(a,'role-references',roleId);
    const {release,arrived}=await delayWrite(a),uploads=[],saves=[];
    const record=r=>{
      if(r.url()===base+'/api/media/upload'&&r.ok())uploads.push(r.json().then(x=>x.url));
      if(r.url()===base+'/api/action'&&r.request().postDataJSON().type==='role.save')saves.push(r.status());
    };
    a.on('response',record);
    try{
      await pick(a,'red');await arrived;await pick(a,'green');
      // Give an unqueued second write a chance to overtake the blocked first request.
      await a.waitForResponse(r=>r.url()===base+'/api/action',{timeout:650}).catch(error=>{
        if(error.name!=='TimeoutError')throw error;
      });
    }finally{release();}
    await a.waitForFunction(()=>Pipi.getState().roles[0].faceReferences.length===2);
    a.off('response',record);
    const urls=await Promise.all(uploads);
    assert.equal(urls.length,2);assert.equal(new Set(urls).size,2);
    assert.deepEqual((await read()).roles[0].faceReferences,urls);assert.deepEqual(saves,[200,200]);
    await shot(a,'references');
  });
  await t.test('a second device fills the last slot before a delayed save, and a stale confirmation removes the right photo',async()=>{
    await visit(b,'role-references',roleId);
    const before=(await read()).roles[0].faceReferences;
    const {arrived,release}=await delayWrite(a);
    const late=action(a,'role.save');
    try{
      await pick(a,'orange');await arrived;
      const first=action(b,'role.save');await pick(b,'blue');assert.equal((await first).status(),200);
    }finally{release();}
    assert.equal((await late).status(),409);
    await a.locator('#toast').filter({hasText:'已满'}).waitFor();
    const full=(await read()).roles[0].faceReferences;
    assert.equal(full.length,3);assert.deepEqual(full.slice(0,2),before);
    await visit(a,'role-references',roleId);
    await a.locator('[data-ref-remove="faceReferences:0"]').click();
    await a.locator('#alert-confirm').waitFor();
    const primary=action(b,'role.save');
    await b.locator('[data-ref-primary="faceReferences:2"]').click();
    assert.equal((await primary).status(),200);
    const removal=action(a,'role.save');await a.locator('#alert-confirm').click();
    assert.equal((await removal).status(),200);
    assert.deepEqual((await read()).roles[0].faceReferences,[full[2],full[1]]);
  });
  await t.test('a lost acknowledgement does not poison the queue or duplicate the retried upload',async()=>{
    await a.route('**/api/action',async route=>{
      const response=await route.fetch();
      assert.equal(response.status(),200);
      await route.fulfill({status:503,json:{error:'模拟回执丢失'}});
    },{times:1});
    const send=async()=>{
      const pending=action(a,'role.save');await pick(a,'purple','bodyReferences');return (await pending).status();
    };
    assert.equal(await send(),503);
    await a.locator('#toast').filter({hasText:'模拟回执丢失'}).waitFor();
    const saved=(await read()).roles[0].bodyReferences;
    assert.equal(saved.length,1);
    assert.equal(await send(),200);
    assert.deepEqual((await read()).roles[0].bodyReferences,saved);
    await a.locator('[data-ref-remove="bodyReferences:0"]').waitFor();
    await shot(a,'after-retry');
  });
  await t.test('restart reads the saved edits, both galleries, original image bytes and unrelated message',async()=>{
    const before=await read();
    const cookies=await ctx.cookies(base);
    await ctx.close();
    // Drop the isolated browser's pooled HTTP and event-stream sockets before
    // reopening the same port. No pending write is allowed past this point.
    app.server.closeAllConnections();
    await app.close();app=null;await start(port);
    const reopened=await browser.newContext({serviceWorkers:'block'});
    await reopened.addCookies(cookies);
    const response=await reopened.request.get(base+'/api/state');
    assert.equal(response.status(),200);
    const after=await response.json();
    assert.deepEqual(after.rolePersonas,before.rolePersonas);assert.deepEqual(after.worldbooks,before.worldbooks);
    assert.deepEqual(after.messages,before.messages);
    for(const key of ['faceReferences','bodyReferences']){
      assert.deepEqual(after.roles[0][key],before.roles[0][key]);
      for(const url of after.roles[0][key]){
        const response=await reopened.request.get(base+url);assert.equal(response.status(),200);
        assert.equal((await require('sharp')(await response.body()).metadata()).width,8);
      }
    }
  });
  assert.deepEqual(errors,[]);
});
